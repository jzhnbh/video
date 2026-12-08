# Tasks

- [x] Task 1: 搭建本地服务骨架与静态托管
  - [x] SubTask 1.1: 新建 `book-shelf/` 目录，`serve.py` 使用 `ThreadingHTTPServer`，默认绑定 `127.0.0.1:8780`，支持 `--port`/`--no-browser`，启动后自动打开浏览器（沿用 `tts-reader/serve.py` 的体验）
  - [x] SubTask 1.2: 实现静态文件托管（`web/`、`vendor/`），默认 `data/` 目录自动创建；未知路径回落到 `web/index.html`
  - [x] SubTask 1.3: 统一 JSON 错误响应与 404/400 处理，加入 `../` 路径穿越防护；`python book-shelf/serve.py` 可启动且首页可访问

- [x] Task 2: 书籍导入、元数据解析与持久化 API
  - [x] SubTask 2.1: 实现 `POST /api/books`：请求体为 EPUB 原始字节，文件名放 `X-Filename`（URL 编码），限制单文件 ≤ 200MB；按内容 SHA-256 前 16 位生成 bookId，已存在则返回“已存在”且不改动原记录
  - [x] SubTask 2.2: 用 `zipfile` + `xml.etree` 解析 `META-INF/container.xml` → OPF，提取 `dc:title`/`dc:creator`/`dc:language`；封面优先取 manifest 中 `properties="cover-image"`，其次 `meta[name=cover]` 指向项，复制为 `data/books/<id>/cover.<ext>`
  - [x] SubTask 2.3: 落盘 `data/books/<id>/book.epub` 与 `state.json`，并维护索引 `data/library.json`（字段：id/title/author/language/cover/importedAt/lastOpenedAt/progress/readSeconds）
  - [x] SubTask 2.4: 实现 `GET /api/books`、`GET /api/books/<id>/file`（`application/epub+zip`）、`DELETE /api/books/<id>`（连同目录删除）；对损坏 EPUB 返回明确错误且不留下半成品目录

- [x] Task 3: 书架前端
  - [x] SubTask 3.1: `web/index.html` + `styles.css` 实现书架页：封面网格卡片（封面/标题/作者/进度条/累计时长/最近阅读）、空态引导、导入按钮
  - [x] SubTask 3.2: 支持文件选择与整页拖拽批量导入，逐个调用上传接口并显示进度与失败原因汇总
  - [x] SubTask 3.3: 实现删除书籍（二次确认）与“最近阅读优先”排序；导入/删除后局部刷新列表

- [x] Task 4: 阅读器核心（epub.js 本地化）
  - [x] SubTask 4.1: 将 `epubjs@0.3.93` 的 `epub.min.js` 与 `jszip@3.10.1` 的 `jszip.min.js` 放入 `book-shelf/vendor/`（CDN 不可达时依次尝试 jsdelivr；仍失败则上报阻塞，不擅自更换架构）
  - [x] SubTask 4.2: 阅读器视图：加载 `/api/books/<id>/file`，生成 locations 并显示加载态；恢复上次 CFI，翻页（左右点击区、←/→/空格）与进度条跳转
  - [x] SubTask 4.3: 目录抽屉（多级 toc、当前章节高亮）；顶部栏返回书架、书名与百分比
  - [x] SubTask 4.4: 阅读设置：字号（3–4 档）、行距、主题（浅色/米色/深色，含界面配色联动），设置存 localStorage
  - [x] SubTask 4.5: 位置与进度持久化（翻页防抖 1s 保存，离开页面/切后台时立即保存）写入 `state.json` 并同步 `library.json`

- [x] Task 5: 书签与笔记
  - [x] SubTask 5.1: 后端 `PUT /api/books/<id>/state` 支持合并保存 `bookmarks`（id/cfi/percent/chapter/note/createdAt）与阅读位置
  - [x] SubTask 5.2: 前端“添加书签”弹层（可选填笔记），书签列表显示章节名、相对位置、笔记摘要与时间，支持跳转和删除
  - [x] SubTask 5.3: 书签按位置排序、重复位置提示；数据刷新后仍存在

- [x] Task 6: 当前章节 TTS 朗读
  - [x] SubTask 6.1: 后端 `POST /api/tts`：接收 `{text, voice}`，复用 `tts-reader/serve.py` 的 edge-tts 合成思路，返回 `audio/mpeg`；文本上限 10000 字符并截断提示；`edge_tts` 未安装时返回 503 与安装指引
  - [x] SubTask 6.2: 前端从当前章节文档提取纯文本，提供播放/暂停/停止与加载状态；失败时展示服务端返回的可读信息

- [x] Task 7: 阅读统计
  - [x] SubTask 7.1: 阅读器可见时每 15s 心跳累计 `readSeconds`，页面隐藏或 2 分钟无操作暂停计时，随位置保存一并提交
  - [x] SubTask 7.2: 书架卡片与阅读器顶部展示进度百分比、累计时长（小时/分钟格式化）；最近阅读时间用于排序

- [x] Task 8: 联调与验收
  - [x] SubTask 8.1: 准备 2–3 本结构不同的测试 EPUB（含/不含封面、多级目录、中文书名）放在临时目录（不入库），逐个验证导入、阅读、书签、统计
  - [x] SubTask 8.2: 用浏览器实测关键路径：导入→打开→翻页→加书签→朗读→退出重进→进度恢复；修复发现的问题
  - [x] SubTask 8.3: 检查安全边界（外网不可访问、`../` 被拒）与异常路径（损坏文件、超大文件、TTS 无依赖），补齐错误提示

# Task Dependencies
- Task 2 依赖 Task 1
- Task 3 依赖 Task 2
- Task 4 依赖 Task 2
- Task 5、Task 6、Task 7 依赖 Task 4
- Task 8 依赖 Task 3、Task 5、Task 6、Task 7
