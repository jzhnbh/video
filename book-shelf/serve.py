#!/usr/bin/env python3
"""本地个人图书（EPUB 书架）后端服务。

浏览器上传 EPUB -> 本地书架 -> 阅读进度/书签持久化 -> 可选 edge-tts 朗读。
仅监听 127.0.0.1，数据全部保存在 data/ 目录。

用法：
    python book-shelf/serve.py                             # http://127.0.0.1:8780
    python book-shelf/serve.py --port 8799 --data book-shelf/data --no-browser
"""

import argparse
import asyncio
import datetime
import hashlib
import json
import os
import posixpath
import re
import shutil
import sys
import tempfile
import threading
import urllib.parse
import urllib.request
import uuid
import webbrowser
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from xml.etree import ElementTree as ET

try:
    import edge_tts
except ImportError:  # 可选依赖：未安装时 TTS 端点返回 503
    edge_tts = None

# 打包成 exe 后，__file__ 位于临时解压目录；数据目录要跟着 exe 走
FROZEN = bool(getattr(sys, "frozen", False))
if FROZEN:
    ROOT = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent))
    DATA_ROOT = Path(sys.executable).resolve().parent
else:
    ROOT = Path(__file__).resolve().parent
    DATA_ROOT = ROOT

WEB_DIR = ROOT / "web"
VENDOR_DIR = ROOT / "vendor"

# 数据目录默认值，main() 里会按 --data 重新配置
DATA_DIR = DATA_ROOT / "data"
BOOKS_DIR = DATA_DIR / "books"
TMP_DIR = DATA_DIR / "tmp"
STATES_DIR = DATA_DIR / "states"
LIBRARY_PATH = DATA_DIR / "library.json"

MAX_UPLOAD = 200 * 1024 * 1024   # 单本 EPUB 上限 200MB
MAX_TTS_CHARS = 10000           # 单次合成文本上限
MAX_READ_SECONDS = 10 ** 7      # 阅读时长上限（秒）
MAX_BOOKMARKS = 500             # 单本书签数量上限
DEFAULT_VOICE = "zh-CN-YunjianNeural"
CHUNK = 1024 * 1024             # 流式读写块大小

BOOK_ID_RE = re.compile(r"^[a-f0-9]{16}$")
VOICE_RE = re.compile(r"^[A-Za-z0-9-]+$")
COVER_EXTS = ("jpg", "jpeg", "png", "gif", "webp", "svg")

LIBRARY_LOCK = threading.Lock()
# 状态文件按“读-改-写”串行化：Windows 上并发 os.replace 会抛 WinError 5
STATE_LOCK = threading.RLock()

STATIC_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".htm": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".map": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".woff": "font/woff",
    ".woff2": "font/woff2",
    ".ttf": "font/ttf",
    ".otf": "font/otf",
    ".wasm": "application/wasm",
}

COVER_TYPES = {
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "png": "image/png",
    "gif": "image/gif",
    "webp": "image/webp",
    "svg": "image/svg+xml",
}


class EpubError(Exception):
    """EPUB 解析失败（对应 400 响应）。"""


# ---------- 通用工具 ----------

def now_iso() -> str:
    """本地时间的 ISO8601 字符串（秒级）。"""
    return datetime.datetime.now().astimezone().isoformat(timespec="seconds")


def default_state() -> dict:
    return {
        "cfi": None,
        "percent": 0.0,
        "lastOpenedAt": None,
        "readSeconds": 0,
        "bookmarks": [],
    }


def atomic_write_json(path: Path, payload: dict):
    """同目录临时文件 + os.replace，避免写一半。"""
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=path.name + ".", suffix=".tmp", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(payload, fh, ensure_ascii=False, indent=2)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp_name, path)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


# ---------- 书架数据 ----------

def load_library() -> dict:
    """读取 library.json；不存在或损坏时按空书架处理（调用方需持锁）。"""
    if not LIBRARY_PATH.is_file():
        return {"books": []}
    try:
        data = json.loads(LIBRARY_PATH.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        sys.stderr.write("[warn] library.json 无法解析，按空书架处理\n")
        return {"books": []}
    if not isinstance(data, dict) or not isinstance(data.get("books"), list):
        return {"books": []}
    return data


def save_library(library: dict):
    atomic_write_json(LIBRARY_PATH, {"books": library.get("books", [])})


def find_record(library: dict, book_id: str):
    for book in library.get("books", []):
        if isinstance(book, dict) and book.get("id") == book_id:
            return book
    return None


def load_state(book_dir: Path) -> dict:
    state = default_state()
    path = book_dir / "state.json"
    if not path.is_file():
        return state
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return state
    if isinstance(data, dict):
        state.update(data)
    return state


def save_state(book_dir: Path, state: dict):
    with STATE_LOCK:
        atomic_write_json(book_dir / "state.json", state)


# 删除书籍时把阅读状态（书签/进度/时长）按内容哈希存档，重新导入同文件可恢复
def archive_state(book_id: str, book_dir: Path):
    path = book_dir / "state.json"
    if not path.is_file():
        return
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return
    if not isinstance(data, dict):
        return
    with STATE_LOCK:
        atomic_write_json(STATES_DIR / (book_id + ".json"), data)


def restore_archived_state(book_id: str, book_dir: Path) -> bool:
    archived = STATES_DIR / (book_id + ".json")
    if not archived.is_file():
        return False
    try:
        data = json.loads(archived.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        data = None
    if not isinstance(data, dict):
        try:
            archived.unlink()
        except OSError:
            pass
        return False

    state = default_state()
    state.update(data)
    with STATE_LOCK:
        atomic_write_json(book_dir / "state.json", state)
    try:
        archived.unlink()
    except OSError:
        pass
    return True


# ---------- EPUB 解析 ----------

def _local(tag: str) -> str:
    """取标签名的本地部分（忽略命名空间）。"""
    return tag.rsplit("}", 1)[-1]


def _zip_read(zf: zipfile.ZipFile, name: str):
    """按名字读取 zip 条目，找不到时做一次大小写不敏感的回退。"""
    try:
        return zf.read(name)
    except KeyError:
        pass
    lower = name.lower()
    for entry in zf.namelist():
        if entry.lower() == lower:
            return zf.read(entry)
    return None


def _resolve_href(base_dir: str, href: str) -> str:
    """把 OPF 内相对 href 解析成 zip 内的路径。"""
    href = urllib.parse.unquote(href).split("#")[0].split("?")[0].replace("\\", "/")
    href = href.lstrip("/")
    joined = posixpath.join(base_dir, href) if base_dir else href
    return posixpath.normpath(joined)


def _find_rootfile(container_xml: bytes) -> str:
    try:
        root = ET.fromstring(container_xml)
    except ET.ParseError as exc:
        raise EpubError("container.xml 解析失败") from exc
    for elem in root.iter():
        if _local(elem.tag) == "rootfile" and elem.get("full-path"):
            return elem.get("full-path")
    raise EpubError("container.xml 中没有 OPF 路径（full-path）")


def _first_text(metadata, name: str) -> str:
    if metadata is None:
        return ""
    for elem in metadata.iter():
        if _local(elem.tag) == name:
            text = "".join(elem.itertext()).strip()
            if text:
                return text
    return ""


def _find_cover_item(manifest_items, metadata):
    # 1) EPUB3：manifest properties 含 cover-image
    for item in manifest_items:
        props = (item.get("properties") or "").split()
        if "cover-image" in props:
            return item
    # 2) EPUB2：<meta name="cover" content="item-id">
    if metadata is not None:
        for elem in metadata.iter():
            if _local(elem.tag) == "meta" and (elem.get("name") or "").lower() == "cover":
                cover_id = elem.get("content")
                if cover_id:
                    for item in manifest_items:
                        if item.get("id") == cover_id:
                            return item
    # 3) 兜底：名为 cover 的图片 item
    for item in manifest_items:
        media_type = (item.get("media-type") or "").lower()
        if not media_type.startswith("image/"):
            continue
        href = item.get("href") or ""
        stem = posixpath.basename(href).rsplit(".", 1)[0].lower()
        if (item.get("id") or "").lower() == "cover" or stem == "cover":
            return item
    return None


def _sniff_cover_ext(data: bytes):
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png"
    if data.startswith(b"\xff\xd8\xff"):
        return "jpg"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return "gif"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp"
    head = data[:4096].lstrip()
    if head.startswith(b"<svg") or (head.startswith(b"<?xml") and b"<svg" in head):
        return "svg"
    return None


def parse_epub(path: Path, fallback_title: str) -> dict:
    """解析 EPUB 元信息与封面，失败抛 EpubError。"""
    try:
        with zipfile.ZipFile(path) as zf:
            return _parse_epub_zip(zf, fallback_title)
    except (zipfile.BadZipFile, zipfile.LargeZipFile, RuntimeError, OSError) as exc:
        raise EpubError("文件不是合法的 zip / EPUB") from exc


def _parse_epub_zip(zf: zipfile.ZipFile, fallback_title: str) -> dict:
    container = _zip_read(zf, "META-INF/container.xml")
    if container is None:
        raise EpubError("EPUB 缺少 META-INF/container.xml")

    opf_full = _find_rootfile(container)
    opf_path = _resolve_href("", opf_full)
    opf_data = _zip_read(zf, opf_path)
    if opf_data is None:
        raise EpubError("OPF 文件不存在：%s" % opf_path)

    try:
        opf_root = ET.fromstring(opf_data)
    except ET.ParseError as exc:
        raise EpubError("OPF 文件解析失败") from exc

    metadata = next((e for e in opf_root.iter() if _local(e.tag) == "metadata"), None)
    manifest = next((e for e in opf_root.iter() if _local(e.tag) == "manifest"), None)

    manifest_items = []
    if manifest is not None:
        manifest_items = [e for e in manifest.iter() if _local(e.tag) == "item"]

    title = _first_text(metadata, "title") or fallback_title
    author = _first_text(metadata, "creator")
    language = _first_text(metadata, "language")

    cover = None
    item = _find_cover_item(manifest_items, metadata)
    if item is not None and item.get("href"):
        opf_dir = posixpath.dirname(opf_path)
        href = item.get("href")
        cover_path = _resolve_href(opf_dir, href)
        data = _zip_read(zf, cover_path)
        if data:
            cover = {"href": href, "data": data}

    return {
        "title": title,
        "author": author,
        "language": language,
        "cover": cover,
    }


# ---------- 数值/书签清洗 ----------

def _clamp_float(value, low: float, high: float):
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if number != number:  # NaN
        return None
    return min(high, max(low, number))


def _clamp_int(value, low: int, high: int):
    number = _clamp_float(value, float(low), float(high))
    return None if number is None else int(number)


def _clean_text(value, limit: int, default: str = "") -> str:
    if not isinstance(value, str):
        return default
    return value[:limit]


def _clean_bookmarks(value) -> list:
    if not isinstance(value, list):
        return []
    cleaned = []
    for item in value[:MAX_BOOKMARKS]:
        if not isinstance(item, dict):
            continue
        bookmark_id = item.get("id")
        if not isinstance(bookmark_id, str) or not bookmark_id:
            bookmark_id = uuid.uuid4().hex[:16]
        percent = _clamp_float(item.get("percent"), 0.0, 100.0)
        created = item.get("createdAt")
        cleaned.append({
            "id": _clean_text(bookmark_id, 64),
            "cfi": _clean_text(item.get("cfi"), 512),
            "percent": 0.0 if percent is None else percent,
            "chapter": _clean_text(item.get("chapter"), 200),
            "note": _clean_text(item.get("note"), 5000),
            "createdAt": created[:64] if isinstance(created, str) else now_iso(),
        })
    return cleaned


# ---------- 路径安全 ----------

def _safe_join(base: Path, rel: str):
    """把 URL 相对路径安全地拼到 base 下；越界返回 None。"""
    if "\x00" in rel:
        return None
    rel = rel.replace("\\", "/")
    if rel.startswith("/") or re.match(r"^[A-Za-z]:", rel):
        return None
    parts = [p for p in rel.split("/") if p and p != "."]
    if ".." in parts:
        return None
    candidate = (base / "/".join(parts)).resolve()
    try:
        candidate.relative_to(base.resolve())
    except ValueError:
        return None
    return candidate


# ---------- TTS ----------

def synth_speech(text: str, voice: str) -> bytes:
    """调用 edge-tts 合成 mp3，返回原始字节。"""

    async def _run(target: str):
        communicate = edge_tts.Communicate(text, voice)
        await communicate.save(target)

    fd, tmp_path = tempfile.mkstemp(prefix="tts-", suffix=".mp3")
    os.close(fd)
    try:
        asyncio.run(_run(tmp_path))
        return Path(tmp_path).read_bytes()
    finally:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass


# ---------- HTTP ----------

class Handler(BaseHTTPRequestHandler):
    server_version = "BookShelf/1.0"
    protocol_version = "HTTP/1.1"

    # --- 响应基础 ---

    def log_message(self, fmt, *args):
        # 只记录 4xx/5xx，保持终端安静
        try:
            code = str(args[1])
        except (IndexError, TypeError):
            code = ""
        if code.startswith(("4", "5")):
            sys.stderr.write("[%s] %s\n" % (self.log_date_time_string(), fmt % args))

    def _send(self, code: int, body: bytes, content_type: str, extra_headers=None):
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for key, value in (extra_headers or {}).items():
            self.send_header(key, value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _json(self, code: int, payload: dict, extra_headers=None):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self._send(code, body, "application/json; charset=utf-8", extra_headers)

    def _fail(self, code: int, message: str, close: bool = False):
        if close:
            self.close_connection = True
        self._json(code, {"error": message})

    def _send_file(self, path: Path):
        try:
            size = path.stat().st_size
        except OSError:
            self._fail(404, "文件不存在")
            return
        content_type = STATIC_TYPES.get(path.suffix.lower(), "application/octet-stream")
        self.send_response(200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(size))
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Accept-Ranges", "none")
        self.end_headers()
        if self.command == "HEAD":
            return
        with open(path, "rb") as fh:
            while True:
                chunk = fh.read(CHUNK)
                if not chunk:
                    break
                self.wfile.write(chunk)

    # --- 请求体 ---

    def _read_body(self, limit: int):
        """读取定长请求体；返回 (bytes|None, (错误码|None, 错误信息))。"""
        header = self.headers.get("Content-Length")
        if not header:
            return None, (411, "缺少 Content-Length")
        try:
            length = int(header)
        except ValueError:
            return None, (400, "Content-Length 不是合法整数")
        if length < 0:
            return None, (400, "Content-Length 非法")
        if length > limit:
            return None, (413, "请求体超过 %d 字节限制" % limit)
        return self.rfile.read(length), None

    def _read_json(self, limit: int):
        data, error = self._read_body(limit)
        if error:
            code, message = error
            self._fail(code, message, close=True)
            return None
        try:
            payload = json.loads(data.decode("utf-8") or "{}")
        except (UnicodeDecodeError, ValueError):
            self._fail(400, "请求体不是合法 JSON")
            return None
        if not isinstance(payload, dict):
            self._fail(400, "请求体必须是 JSON 对象")
            return None
        return payload

    # --- 路由 ---

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        try:
            self._route_get()
        except ConnectionError:
            self.close_connection = True
        except Exception as exc:
            self._safe_internal_error(exc)

    def do_POST(self):
        try:
            self._route_post()
        except ConnectionError:
            self.close_connection = True
        except Exception as exc:
            self._safe_internal_error(exc)

    def do_PUT(self):
        try:
            self._route_put()
        except ConnectionError:
            self.close_connection = True
        except Exception as exc:
            self._safe_internal_error(exc)

    def do_DELETE(self):
        try:
            self._route_delete()
        except ConnectionError:
            self.close_connection = True
        except Exception as exc:
            self._safe_internal_error(exc)

    def _safe_internal_error(self, exc):
        try:
            self._json(500, {"error": "服务器内部错误：%s" % exc})
        except Exception:
            self.close_connection = True

    # --- GET ---

    def _route_get(self):
        path = urllib.parse.urlsplit(self.path).path

        if path.startswith("/api/"):
            if path == "/api/books":
                self._get_books()
                return
            match = re.fullmatch(r"/api/books/([^/]+)/(file|cover|state)", path)
            if match:
                book_id, action = match.group(1), match.group(2)
                if not BOOK_ID_RE.fullmatch(book_id):
                    self._fail(404, "书籍不存在")
                    return
                if action == "file":
                    self._get_book_file(book_id)
                elif action == "cover":
                    self._get_book_cover(book_id)
                else:
                    self._get_book_state(book_id)
                return
            self._fail(404, "接口不存在")
            return

        self._serve_static(path)

    def _get_books(self):
        with LIBRARY_LOCK:
            library = load_library()
        self._json(200, {"books": library.get("books", [])})

    def _get_book_file(self, book_id: str):
        epub_path = BOOKS_DIR / book_id / "book.epub"
        if not epub_path.is_file():
            self._fail(404, "书籍不存在")
            return
        try:
            size = epub_path.stat().st_size
        except OSError:
            self._fail(404, "书籍文件不可读")
            return
        self.send_response(200)
        self.send_header("Content-Type", "application/epub+zip")
        self.send_header("Content-Length", str(size))
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Accept-Ranges", "none")
        self.end_headers()
        if self.command == "HEAD":
            return
        with open(epub_path, "rb") as fh:
            while True:
                chunk = fh.read(CHUNK)
                if not chunk:
                    break
                self.wfile.write(chunk)

    def _get_book_cover(self, book_id: str):
        book_dir = BOOKS_DIR / book_id
        if not book_dir.is_dir():
            self._fail(404, "书籍不存在")
            return
        for ext in COVER_EXTS:
            cover = book_dir / ("cover." + ext)
            if cover.is_file():
                try:
                    data = cover.read_bytes()
                except OSError:
                    self._fail(404, "封面不可读")
                    return
                self._send(200, data, COVER_TYPES.get(ext, "application/octet-stream"))
                return
        self._fail(404, "该书没有封面")

    def _get_book_state(self, book_id: str):
        book_dir = BOOKS_DIR / book_id
        if not book_dir.is_dir():
            self._fail(404, "书籍不存在")
            return
        self._json(200, load_state(book_dir))

    def _serve_static(self, path: str):
        if path in ("/", "/index.html"):
            self._serve_index()
            return
        if path.startswith("/vendor/"):
            rel = path[len("/vendor/"):]
            self._serve_from(VENDOR_DIR, rel, fallback_index=False)
            return
        rel = path.lstrip("/")
        self._serve_from(WEB_DIR, rel, fallback_index=True)

    def _serve_index(self):
        index = WEB_DIR / "index.html"
        if not index.is_file():
            self._fail(404, "前端文件缺失：web/index.html")
            return
        self._send_file(index)

    def _serve_from(self, base: Path, rel: str, fallback_index: bool):
        target = _safe_join(base, urllib.parse.unquote(rel))
        if target is None:
            self._fail(400, "非法路径")
            return
        if not target.is_file():
            if fallback_index:
                self._serve_index()
            else:
                self._fail(404, "文件不存在")
            return
        self._send_file(target)

    # --- POST ---

    def _route_post(self):
        path = urllib.parse.urlsplit(self.path).path
        if path == "/api/books":
            self._upload_book()
            return
        if path == "/api/tts":
            self._tts()
            return
        self._fail(404, "接口不存在", close=True)

    def _upload_book(self):
        header = self.headers.get("Content-Length")
        if not header:
            self._fail(411, "缺少 Content-Length", close=True)
            return
        try:
            length = int(header)
        except ValueError:
            self._fail(400, "Content-Length 不是合法整数", close=True)
            return
        if length <= 0:
            self._fail(400, "EPUB 文件为空", close=True)
            return
        if length > MAX_UPLOAD:
            self._fail(413, "EPUB 超过 200MB 上限", close=True)
            return

        raw_name = urllib.parse.unquote(self.headers.get("X-Filename", ""))
        name = posixpath.basename(raw_name.replace("\\", "/")).strip()
        fallback_title = posixpath.splitext(name)[0] if name else "未命名书籍"

        TMP_DIR.mkdir(parents=True, exist_ok=True)
        staging = Path(tempfile.mkdtemp(prefix="upload-", dir=str(TMP_DIR)))
        finished = False
        try:
            epub_path = staging / "book.epub"
            hasher = hashlib.sha256()
            total = 0
            with open(epub_path, "wb") as fh:
                while total < length:
                    chunk = self.rfile.read(min(CHUNK, length - total))
                    if not chunk:
                        self._fail(400, "上传中断，未收到完整文件", close=True)
                        return
                    total += len(chunk)
                    if total > MAX_UPLOAD:
                        self._fail(413, "EPUB 超过 200MB 上限", close=True)
                        return
                    hasher.update(chunk)
                    fh.write(chunk)

            book_id = hasher.hexdigest()[:16]
            target = BOOKS_DIR / book_id

            # 已存在：直接返回原记录，不碰原有 state / bookmarks
            if target.is_dir():
                with LIBRARY_LOCK:
                    library = load_library()
                    record = find_record(library, book_id)
                    if record is None:
                        try:
                            meta = parse_epub(epub_path, fallback_title)
                        except EpubError as exc:
                            shutil.rmtree(staging, ignore_errors=True)
                            self._fail(400, str(exc))
                            return
                        has_cover = any((target / ("cover." + ext)).is_file()
                                        for ext in COVER_EXTS)
                        record = self._build_record(book_id, meta, total, has_cover=has_cover)
                        library["books"].append(record)
                        save_library(library)
                shutil.rmtree(staging, ignore_errors=True)
                self._json(200, {"book": record, "existed": True})
                return

            # 新书：解析失败直接 400，先清理临时目录再响应
            try:
                meta = parse_epub(epub_path, fallback_title)
            except EpubError as exc:
                shutil.rmtree(staging, ignore_errors=True)
                self._fail(400, str(exc))
                return

            has_cover = self._save_cover(staging, meta)
            save_state(staging, default_state())

            try:
                os.replace(staging, target)
            except OSError:
                # 并发导入同一本书，对方已经落地
                with LIBRARY_LOCK:
                    library = load_library()
                    record = find_record(library, book_id)
                    if record is None:
                        has_cover = any((target / ("cover." + ext)).is_file()
                                        for ext in COVER_EXTS)
                        record = self._build_record(book_id, meta, total, has_cover=has_cover)
                        library["books"].append(record)
                        save_library(library)
                shutil.rmtree(staging, ignore_errors=True)
                self._json(200, {"book": record, "existed": True})
                return

            # 若是之前删除过的同一本书，恢复存档的书签与进度
            restored = restore_archived_state(book_id, target)

            record = self._build_record(book_id, meta, total, has_cover=has_cover)
            if restored:
                state = load_state(target)
                record["progress"] = state.get("percent", 0.0)
                record["readSeconds"] = state.get("readSeconds", 0)
                record["lastOpenedAt"] = state.get("lastOpenedAt")
            with LIBRARY_LOCK:
                library = load_library()
                library["books"].append(record)
                save_library(library)
            finished = True
            self._json(201, {"book": record, "existed": False})
        finally:
            if not finished:
                shutil.rmtree(staging, ignore_errors=True)

    def _build_record(self, book_id: str, meta: dict, size: int, has_cover: bool = False) -> dict:
        return {
            "id": book_id,
            "title": meta.get("title") or "未命名书籍",
            "author": meta.get("author") or "",
            "language": meta.get("language") or "",
            "hasCover": bool(has_cover),
            "sizeBytes": size,
            "importedAt": now_iso(),
            "lastOpenedAt": None,
            "progress": 0.0,
            "readSeconds": 0,
        }

    def _save_cover(self, staging: Path, meta: dict) -> bool:
        cover = meta.get("cover")
        if not cover:
            return False
        data = cover["data"]
        href = cover.get("href") or ""
        ext = posixpath.splitext(href)[1].lower().lstrip(".")
        if ext not in COVER_EXTS:
            ext = _sniff_cover_ext(data)
        if not ext:
            return False
        try:
            (staging / ("cover." + ext)).write_bytes(data)
        except OSError:
            return False
        return True

    def _tts(self):
        payload = self._read_json(1024 * 1024)
        if payload is None:
            return

        text = payload.get("text")
        if not isinstance(text, str) or not text.strip():
            self._fail(400, "请先输入要朗读的文本")
            return
        text = text.strip()
        truncated = len(text) > MAX_TTS_CHARS
        if truncated:
            text = text[:MAX_TTS_CHARS]

        voice = payload.get("voice")
        if not isinstance(voice, str) or not VOICE_RE.fullmatch(voice):
            voice = DEFAULT_VOICE

        if edge_tts is None:
            self._json(503, {"error": "未安装 edge-tts，请先执行 pip install edge-tts"})
            return

        try:
            audio = synth_speech(text, voice)
        except Exception as exc:
            self._fail(502, "语音合成失败：%s" % exc)
            return
        if not audio:
            self._fail(502, "语音合成返回空音频")
            return

        extra = {"X-Truncated": "true"} if truncated else None
        self._send(200, audio, "audio/mpeg", extra)

    # --- PUT ---

    def _route_put(self):
        path = urllib.parse.urlsplit(self.path).path
        match = re.fullmatch(r"/api/books/([^/]+)/state", path)
        if not match:
            self._fail(404, "接口不存在", close=True)
            return
        book_id = match.group(1)
        if not BOOK_ID_RE.fullmatch(book_id):
            self._fail(404, "书籍不存在")
            return
        self._put_book_state(book_id)

    def _put_book_state(self, book_id: str):
        book_dir = BOOKS_DIR / book_id
        if not book_dir.is_dir():
            self._fail(404, "书籍不存在")
            return

        payload = self._read_json(8 * 1024 * 1024)
        if payload is None:
            return

        with STATE_LOCK:
            state = load_state(book_dir)

            if "cfi" in payload:
                cfi = payload["cfi"]
                if cfi is None or isinstance(cfi, str):
                    state["cfi"] = cfi[:4096] if isinstance(cfi, str) else None

            if "percent" in payload:
                percent = _clamp_float(payload["percent"], 0.0, 100.0)
                if percent is not None:
                    state["percent"] = percent

            if "lastOpenedAt" in payload:
                opened = payload["lastOpenedAt"]
                if opened is None or isinstance(opened, str):
                    state["lastOpenedAt"] = opened[:64] if isinstance(opened, str) else None

            if "readSeconds" in payload:
                seconds = _clamp_int(payload["readSeconds"], 0, MAX_READ_SECONDS)
                if seconds is not None:
                    state["readSeconds"] = seconds

            if "bookmarks" in payload:
                state["bookmarks"] = _clean_bookmarks(payload["bookmarks"])

            save_state(book_dir, state)

        with LIBRARY_LOCK:
            library = load_library()
            record = find_record(library, book_id)
            if record is not None:
                record["progress"] = state.get("percent", 0.0)
                record["readSeconds"] = state.get("readSeconds", 0)
                record["lastOpenedAt"] = state.get("lastOpenedAt")
                save_library(library)

        self._json(200, {"ok": True})

    # --- DELETE ---

    def _route_delete(self):
        path = urllib.parse.urlsplit(self.path).path
        match = re.fullmatch(r"/api/books/([^/]+)", path)
        if not match:
            self._fail(404, "接口不存在", close=True)
            return
        book_id = match.group(1)
        if not BOOK_ID_RE.fullmatch(book_id):
            self._fail(404, "书籍不存在")
            return
        self._delete_book(book_id)

    def _delete_book(self, book_id: str):
        book_dir = BOOKS_DIR / book_id
        with LIBRARY_LOCK:
            library = load_library()
            record = find_record(library, book_id)
            existed = book_dir.is_dir() or record is not None
            if record is not None:
                library["books"] = [b for b in library.get("books", [])
                                    if not (isinstance(b, dict) and b.get("id") == book_id)]
                save_library(library)
        if not existed:
            self._fail(404, "书籍不存在")
            return
        if book_dir.is_dir():
            archive_state(book_id, book_dir)
        shutil.rmtree(book_dir, ignore_errors=True)
        self._json(200, {"ok": True})


# ---------- 启动 ----------

def configure_data_dir(data_dir: Path):
    global DATA_DIR, BOOKS_DIR, TMP_DIR, STATES_DIR, LIBRARY_PATH
    DATA_DIR = data_dir
    BOOKS_DIR = DATA_DIR / "books"
    TMP_DIR = DATA_DIR / "tmp"
    STATES_DIR = DATA_DIR / "states"
    LIBRARY_PATH = DATA_DIR / "library.json"

    for folder in (DATA_DIR, BOOKS_DIR, TMP_DIR, STATES_DIR):
        folder.mkdir(parents=True, exist_ok=True)

    # 清理上次异常退出残留的上传临时目录
    for leftover in TMP_DIR.glob("upload-*"):
        shutil.rmtree(leftover, ignore_errors=True)


def _server_alive(url: str) -> bool:
    """探测本地服务是否已经在运行。"""
    try:
        with urllib.request.urlopen(url, timeout=0.6) as resp:
            return resp.status == 200
    except Exception:
        return False


def main():
    parser = argparse.ArgumentParser(description="本地个人图书（EPUB 书架）服务")
    parser.add_argument("--port", type=int, default=8780)
    parser.add_argument("--data", default=None, help="数据目录，默认 book-shelf/data")
    parser.add_argument("--no-browser", action="store_true", help="启动后不自动打开浏览器")
    args = parser.parse_args()

    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    if hasattr(sys.stderr, "reconfigure"):
        sys.stderr.reconfigure(encoding="utf-8")

    data_dir = Path(args.data).expanduser().resolve() if args.data else (DATA_ROOT / "data")
    configure_data_dir(data_dir)

    url = "http://127.0.0.1:%d/" % args.port
    if _server_alive(url + "api/books"):
        # 服务已在运行：只打开浏览器，避免端口冲突
        if not args.no_browser:
            webbrowser.open(url)
        return

    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print("图书书架服务已启动：%s" % url)
    print("数据目录：%s" % data_dir)
    print("按 Ctrl+C 停止。")
    if not args.no_browser:
        threading.Timer(0.5, lambda: webbrowser.open(url)).start()

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止。")
    finally:
        server.server_close()


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:  # 打包成 exe 后没有控制台，用弹窗报错
        if FROZEN:
            import ctypes

            ctypes.windll.user32.MessageBoxW(0, "启动失败：%s" % exc, "我的书房", 0x10)
        raise
