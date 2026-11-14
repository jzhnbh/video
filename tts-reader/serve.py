#!/usr/bin/env python3
"""本地读书声音生成服务。

粘贴/上传文本 -> 调用 edge-tts 在线合成朗读音频 -> 浏览器内试听并下载 mp3。
仅监听 127.0.0.1，不对外暴露。

用法：
    python tts-reader/serve.py            # 默认 http://127.0.0.1:8770
    python tts-reader/serve.py --port 9000
"""

import argparse
import asyncio
import json
import re
import sys
import threading
import time
import uuid
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import edge_tts

ROOT = Path(__file__).resolve().parent
MAX_TEXT = 200_000      # 单次提交文本上限（字符）
SEGMENT_CHARS = 1200    # 每段送 TTS 的字符数，过长易被服务端截断
JOB_TTL = 2 * 3600      # 任务保留时长（秒）
MAX_JOBS = 20           # 同时保留的任务数

# 中文读书常用音色（edge-tts 内置，名称→说明）
VOICES = [
    {"id": "zh-CN-XiaoxiaoNeural", "name": "晓晓", "desc": "温柔女声 · 通用朗读"},
    {"id": "zh-CN-XiaoyiNeural", "name": "晓伊", "desc": "清亮女声 · 轻快叙述"},
    {"id": "zh-CN-YunxiNeural", "name": "云希", "desc": "青年男声 · 松弛讲述"},
    {"id": "zh-CN-YunjianNeural", "name": "云健", "desc": "沉稳男声 · 有声书"},
    {"id": "zh-CN-YunyangNeural", "name": "云扬", "desc": "播报男声 · 字正腔圆"},
    {"id": "zh-CN-YunxiaNeural", "name": "云夏", "desc": "少年男声 · 轻松"},
    {"id": "zh-CN-liaoning-XiaobeiNeural", "name": "晓北", "desc": "东北女声 · 带口音"},
    {"id": "zh-TW-HsiaoChenNeural", "name": "曉臻", "desc": "台湾女声 · 柔和"},
    {"id": "zh-HK-HiuMaanNeural", "name": "曉曼", "desc": "粤语女声"},
    {"id": "en-US-AriaNeural", "name": "Aria", "desc": "English, female"},
]

JOBS = {}
JOBS_LOCK = threading.Lock()


# ---------- 文本分段 ----------

_SENT_END = re.compile(r"(?<=[。！？!?；;…])|\n+")


def split_text(text: str, limit: int = SEGMENT_CHARS) -> list[str]:
    """按句末标点切句，再拼成不超过 limit 字的段，避免切断句子。"""
    pieces = [p.strip() for p in _SENT_END.split(text) if p and p.strip()]
    chunks, buf = [], ""
    for piece in pieces:
        if len(piece) > limit:
            if buf:
                chunks.append(buf)
                buf = ""
            for i in range(0, len(piece), limit):
                chunks.append(piece[i:i + limit])
            continue
        if len(buf) + len(piece) > limit:
            chunks.append(buf)
            buf = piece
        else:
            buf += piece
    if buf:
        chunks.append(buf)
    return chunks


# ---------- 合成 ----------

async def _synth_once(text: str, voice: str, rate: str, pitch: str) -> bytes:
    communicate = edge_tts.Communicate(text, voice, rate=rate, pitch=pitch)
    audio = bytearray()
    async for chunk in communicate.stream():
        if chunk["type"] == "audio":
            audio += chunk["data"]
    return bytes(audio)


async def _synth_with_retry(text: str, voice: str, rate: str, pitch: str) -> bytes:
    last_error = None
    for _ in range(3):
        try:
            data = await _synth_once(text, voice, rate, pitch)
            if data:
                return data
            last_error = RuntimeError("服务返回空音频")
        except Exception as exc:  # 网络抖动时重试
            last_error = exc
            await asyncio.sleep(1)
    raise last_error


async def _run_job(job_id: str, text: str, voice: str, rate: str, pitch: str):
    chunks = split_text(text)
    if not chunks:
        raise ValueError("文本为空")
    with JOBS_LOCK:
        JOBS[job_id]["total"] = len(chunks)

    mp3 = bytearray()
    for index, chunk in enumerate(chunks):
        mp3 += await _synth_with_retry(chunk, voice, rate, pitch)
        with JOBS_LOCK:
            JOBS[job_id]["done"] = index + 1

    return bytes(mp3)


def _job_worker(job_id: str, text: str, voice: str, rate: str, pitch: str):
    try:
        audio = asyncio.run(_run_job(job_id, text, voice, rate, pitch))
        with JOBS_LOCK:
            JOBS[job_id].update(status="done", audio=audio, finished_at=time.time())
    except Exception as exc:
        with JOBS_LOCK:
            JOBS[job_id].update(status="error", error=str(exc), finished_at=time.time())


def _cleanup_jobs():
    now = time.time()
    with JOBS_LOCK:
        stale = [k for k, v in JOBS.items()
                 if now - v.get("created_at", now) > JOB_TTL and v["status"] != "running"]
        for k in stale:
            JOBS.pop(k, None)
        # 数量超限时丢弃最旧的已完成任务
        finished = sorted((k for k, v in JOBS.items() if v["status"] != "running"),
                          key=lambda k: JOBS[k].get("created_at", 0))
        while len(JOBS) > MAX_JOBS and finished:
            JOBS.pop(finished.pop(0), None)


# ---------- HTTP ----------

class Handler(BaseHTTPRequestHandler):
    server_version = "TTSReader/1.0"

    def log_message(self, fmt, *args):  # 安静一点，只留错误
        if args and str(args[1]).startswith(("4", "5")):
            sys.stdout.write("[%s] %s\n" % (self.log_date_time_string(), fmt % args))

    def _send(self, code: int, body: bytes, content_type: str, extra_headers=None):
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for key, value in (extra_headers or {}).items():
            self.send_header(key, value)
        self.end_headers()
        self.wfile.write(body)

    def _json(self, code: int, payload: dict):
        self._send(code, json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                   "application/json; charset=utf-8")

    def do_GET(self):
        _cleanup_jobs()
        path = self.path.split("?")[0]

        if path in ("/", "/index.html"):
            html = (ROOT / "index.html").read_bytes()
            self._send(200, html, "text/html; charset=utf-8")
            return

        if path == "/api/voices":
            self._json(200, {"voices": VOICES})
            return

        if path.startswith("/api/progress/"):
            job_id = path.rsplit("/", 1)[-1]
            with JOBS_LOCK:
                job = JOBS.get(job_id)
                if not job:
                    self._json(404, {"error": "任务不存在或已过期"})
                    return
                payload = {k: job[k] for k in ("status", "done", "total", "error") if k in job}
            self._json(200, payload)
            return

        if path.startswith("/api/audio/"):
            job_id = path.rsplit("/", 1)[-1]
            with JOBS_LOCK:
                job = JOBS.get(job_id)
                audio = job and job.get("audio")
            if not job or not audio:
                self._json(404, {"error": "音频尚未生成完成"})
                return
            filename = "reading-%s.mp3" % time.strftime("%Y%m%d-%H%M%S")
            self._send(200, audio, "audio/mpeg", {
                "Content-Disposition": 'attachment; filename="%s"' % filename,
            })
            return

        self._json(404, {"error": "not found"})

    def do_POST(self):
        path = self.path.split("?")[0]
        if path != "/api/tts":
            self._json(404, {"error": "not found"})
            return

        try:
            length = int(self.headers.get("Content-Length", "0"))
            payload = json.loads(self.rfile.read(length) or b"{}")
        except (ValueError, json.JSONDecodeError):
            self._json(400, {"error": "请求体不是合法 JSON"})
            return

        text = (payload.get("text") or "").strip()
        voice = payload.get("voice") or VOICES[0]["id"]
        rate = payload.get("rate") or "+0%"
        pitch = payload.get("pitch") or "+0Hz"

        if not text:
            self._json(400, {"error": "请先输入文本"})
            return
        if len(text) > MAX_TEXT:
            self._json(400, {"error": "文本超过 %d 字，请分段提交" % MAX_TEXT})
            return
        if voice not in {v["id"] for v in VOICES}:
            self._json(400, {"error": "未知音色：%s" % voice})
            return
        if not re.fullmatch(r"[+-]\d{1,3}%", rate):
            self._json(400, {"error": "语速格式应为 +10% 这类"})
            return
        if not re.fullmatch(r"[+-]\d{1,3}Hz", pitch):
            self._json(400, {"error": "音调格式应为 +0Hz 这类"})
            return

        job_id = uuid.uuid4().hex[:12]
        with JOBS_LOCK:
            JOBS[job_id] = {"status": "running", "done": 0, "total": 0,
                            "created_at": time.time(), "chars": len(text)}
        threading.Thread(target=_job_worker, args=(job_id, text, voice, rate, pitch),
                         daemon=True).start()
        self._json(200, {"job_id": job_id})


def main():
    parser = argparse.ArgumentParser(description="本地读书声音生成服务")
    parser.add_argument("--port", type=int, default=8770)
    parser.add_argument("--open", action="store_true", help="启动后自动打开浏览器")
    args = parser.parse_args()

    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")

    url = "http://127.0.0.1:%d/" % args.port
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print("读书声音服务已启动：%s" % url)
    print("按 Ctrl+C 停止。")
    if args.open:
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止。")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
