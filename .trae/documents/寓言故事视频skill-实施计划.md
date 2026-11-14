# 寓言故事视频 Skill（竖屏 75 秒）实施计划

## Summary

在当前仓库内新建一个自包含的姊妹 skill：`fable-story-video/`。它沿用现有 `vibe-knowledge-video` 的逐帧渲染引擎与质检方法，但把视觉世界、叙事骨架、字幕文体、脚本参数全部换成「暖色插画寓言 + 仅中文 + 纯 BGM + 1080×1920 竖屏 + 75 秒」。

原 skill 的所有文件保持不动；新 skill 完成并通过样片验证后，再新建 git 分支并把新目录提交过去。

## Current State Analysis

- 根 `SKILL.md` 定义了七步流程，但风格 DNA 是 1920×1080 横屏、深蓝黑、双语字幕、2:00–2:45，不适合故事片。
- `assets/template.html` 是横屏 1920×1080 的五区模板，字幕强制中文主句 + 英文斜体（`#subtitle-en`），标题卡为「VIBE知识大赏」。
- `scripts/render_frames.py` 第 137 行把浏览器 viewport 写死为 `1920×1080`；`make_sheet()` 第 27 行按 `1080/1920` 计算缩略图高度，竖屏会变形。
- `scripts/qa_check.py` 第 71 行要求 `1920×1080`、第 72 行要求 110–175 秒、第 106 行按「深色背景占比」评分，均需改为竖屏 / 75 秒 / 暖色画面。
- `scripts/synth_bgm.py` 默认 77 BPM、小调、纪录片织体；暖色故事需要更慢、更暖的大调/中古调式，且没有现成 `build_video` 的 Python 跨平台版本（当前 Windows 环境无可用 bash）。
- `references/alternate-worlds.md` 已给出「插画寓言世界」的设计起点（大色块、剪影主角、三层视差），可直接作为新视觉世界的依据。
- `examples/birthday-paradox/` 证明逐帧渲染 + 合成 + 质检链路可跑通，但它呈现的是「讲解型」画面，不能直接当故事片模板。
- `~/.trae-cn/skills/vibe-knowledge-video/` 是现有 skill 的安装副本；本次不直接改用户目录，完成后可手动复制安装。

## Proposed Changes

全部改动只新增 `fable-story-video/` 目录，不修改任何现有文件。

### 目录结构

```
fable-story-video/
├── SKILL.md
├── references/
│   ├── style-guide.md
│   ├── story-bible.md
│   ├── beat-scaffold.md
│   ├── copywriting-rules.md
│   ├── visual-grammar.md
│   ├── render-craft.md
│   ├── quality-gate.md
│   └── image-prompts.md
├── assets/
│   └── template.html
├── scripts/
│   ├── render_frames.py
│   ├── synth_bgm.py
│   ├── build_video.py
│   └── qa_check.py
└── docs/
    └── common-mistakes.md
```

### 1. `fable-story-video/SKILL.md`

新 skill 入口。必须包含：

- frontmatter：`name: fable-story-video`，description 写明「暖色寓言 / 哲思故事 / 竖屏 75 秒 / 仅中文字幕 / 纯 BGM / 代码动画」。
- 「何时使用 / 何时不用」：用于单条寓言故事、哲思小故事、账号系列片；不用于知识讲解、配音口播、实拍剪辑。
- 风格 DNA 表：1080×1920、30fps、72–78 秒、无配音、仅中文字幕、暖色插画世界、片名卡 8–12 秒处、固定水印 / 片尾签名。
- 七步流程：故事立意 → `script.md` → `storyboard.md` → 用户确认 → 代码实现 → 渲染合成 → 人工质检交付。明确「不确认剧本不写代码」。
- 技术契约：`window.render(t)`、`window.__RENDER_MODE__`、字体加载、Canvas 手动换行、固定种子、画面只由 `t` 决定。
- 命令块（Windows 可直接复制）：
  - `python scripts/render_frames.py index.html out_frames/ --fps 30 --duration 75`
  - `python scripts/synth_bgm.py bgm.wav --bpm 60 --duration 75 --sections "..."`
  - `python scripts/build_video.py out_frames/ bgm.wav final.mp4`
  - `python scripts/qa_check.py final.mp4`
  - 看图模式 `--sheet / --stills / --motion` 用法。
- 故事账号「厂牌」三件套：固定片名卡版式、固定字幕样式、固定片尾签名；跨片不换。
- 铁律：一屏一个动作；全片一个核心物件；结尾不解释寓意；字幕不进入底部 12% 平台 UI 区；每 2–4 秒必须有可见变化。

### 2. `references/style-guide.md`（暖色插画寓言世界）

内容要点：

- 技术规格：1080×1920、30fps、72–78 秒（目标 75）、H.264 + AAC、-14 LUFS。
- 竖向五区布局：
  - 顶部 0–6%：左下水印、顶中场景标签。
  - 画面区 6%–68%：主场景 / 角色 / 关键物件。
  - 注释带 69%–72%：小字标注，可留空。
  - 字幕带 74%–87%：仅中文，单行 46–52px，最多两行。
  - 底部 88%–100%：平台 UI 安全区，禁止放任何内容；片尾卡例外时上移。
- 色板与颜色语义：
  - 米白 `#F6E8D2`、暖沙 `#E9C9A4`、墨褐 `#2A211B`、暮蓝 `#3E5A6B`、苔绿 `#7C8B6E`、灯黄 `#E8B86D`、陶土红 `#C96F4A`。
  - 陶土红全片只表示「被珍惜的物件 / 关键动作」，不破例。
- 字体：标题 `Noto Serif SC 900`；字幕 `Noto Serif SC 600`；注释 `Noto Sans SC 400`。不出现英文行。
- 角色规范：剪影或半剪影，不画五官；身高不低于画面高度 25%；只做 7 种可读动作（站、坐、走、伸手、放、等、抬头）。
- 场景规范：每场三层（远景 / 中景 / 前景），大色块、柔和渐变、纸纹颗粒、暗角；辉光只开一档。
- 片名卡：8–12 秒出现，停留 3–4 秒；系列标 + 中文片名 + 一句中文副题，无英文。
- 常驻元素：左上水印、片名卡、片尾签名；不设常驻读数。
- 动效与转场：从内容里长出来（灯焰→月亮、雨线→帘、纸船→月牙等），禁止默认淡入淡出。

### 3. `references/story-bible.md`（寓言与哲思的故事方法）

内容要点：

- 选题四问：有没有一个能贯穿全片的 concrete object？有没有一次「意义反转」而不是情节反转？结尾能不能不解释？观众能不能用一句话复述？
- 反例：解释寓意、金句说教、没有物件只有情绪、情节靠巧合。
- 75 秒叙事弧：钩子画面 0–8s → 片名卡 8–12s → 建立日常与愿望 12–36s → 反转 / 代价 36–56s → 余波与空镜 56–68s → 哲思落点 68–75s。
- 十条故事定律（示例）：
  1. 先给画面，再给句子。
  2. 一个物件管到底。
  3. 反转要改写物件的含义。
  4. 不写「他终于明白」。
  5. 情绪用动作，不用形容词。
  6. 每 8–10 秒必须有一次状态变化。
  7. 留一处 2–4 秒静默。
  8. 结尾回到开头的物件，但不回到开头的意思。
  9. 末句是片名的回声。
  10. 不承诺道理，只留下余味。
- 12 个故事种子：留灯、慢一秒的钟、给树写信、最后一班车、修伞的人、借出去的椅子、会等门的猫、没寄出的糖、多摆的一副碗筷、留在墙上的影子、替陌生人扫雪、旧唱片店最后一位客人。
- 每个种子的「核心物件 / 反转 / 末句方向」三列示例。

### 4. `references/beat-scaffold.md`（75 秒逐拍骨架）

- 约 22–24 拍，每拍一行；表头：`拍 / 秒段 / 功能 / 写法公式 / 屏上动作 / 字幕字数 / 声音`。
- 功能位置：
  - b01–b03 钩子（0–8）：一个具体动作 + 一个反常细节 + 一句短问句。
  - b04 片名卡（8–12，无字幕）。
  - b05–b12 建立（12–36）：地点、日常、愿望、第一次尝试、差一点、第二次尝试、代价、温柔细节。
  - b13–b18 反转（36–56）：意外、误以为、真相、静默、用动作代替解释、选择。
  - b19–b21 余波（56–68）：结果、空镜、回扣物件。
  - b22–b24 落点（68–75）：哲思句、片名回声、片尾签名（无字幕）。
- 明确允许 ±3 拍浮动，但每个功能位置必须有人接；无字幕拍至少占 1/5。

### 5. `references/copywriting-rules.md`（仅中文字幕稿）

- 量：75 秒 ≈ 20–24 句；每句 8–16 字，上限 18 字；每句停留 2.8–3.6 秒。
- 无字幕时间 ≥ 20%：片名卡、静默镜头、纯动作镜头、片尾。
- 句式工具箱（故事版）：动作句、物件句、时间句、留白句、回声句；每四到六句一个短问句。
- 禁用清单：解释寓意（「原来……」「这告诉我们……」）、总结腔、形容词堆叠、英文对照、网络流行语、强行金句。
- 「说人话」示例：
  - 坏：「真正的陪伴，是无声的等待。」
  - 好：「他把第二副碗筷，收进了柜子。」
- 结尾规则：末句只回扣片名和开头物件，不总结道理；最多 12 字。
- 定稿格式：`起-止(s) / 字幕 / 所属拍 / 屏上动作` 四列表。

### 6. `references/visual-grammar.md`（竖向画面语法）

- 常见故事句 → 演法对照表：等待、离开、回来、失去、发现、选择、时间流逝、距离。
- 一屏一个动作的纪律：同一时刻只有一个主体在动；背景只做微动（光、雨、雾、叶）。
- 角色动作库：`stand / sit / walk / reach / place / wait / lookUp` 七种，附 Canvas 姿态插值写法。
- 十种内容转场：光匹配、物件匹配、剪影走过、门窗擦除、雨线变帘、纸变天空、影子拉长、颜色匹配、跟随镜头、同构图换景。
- 竖向构图：低地平线、留白在上、角色在下三分之一、关键物件特写占画面宽 50% 以上。
- 动效手感：无匀速、无弹跳、无粒子爆炸；每 2 秒至少一个可见变化；镜头推拉走对数空间。

### 7. `references/render-craft.md`（竖屏工程手册）

- 画布常量 `W=1080, H=1920`；安全区常量；五区坐标。
- `render(t)` 纯函数、固定种子、`seg(t,a,b)`、缓动函数、`hash01` 噪声。
- 场景三层与视差：`drawScene(t)` 内按 `cam(t)` 变换，远景 / 中景 / 前景不同系数。
- 角色剪影装置：头部、躯干、四肢用圆角矩形与圆；`pose(t)` 关键帧插值；阴影随光向。
- 暖光管线：径向渐变代替大 `shadowBlur`；辉光只给光源；暗角与纸纹颗粒用确定性噪声。
- 字幕绘制：`wrapText(ctx, text, maxWidth)` 手动换行；最多两行；底部安全区断言。
- 转场实现：`mix(t, a, b)`、遮罩擦除、光匹配。
- 性能：2250 帧、避免 WebGL、每帧只重绘必要层、预生成渐变与噪声贴图。
- 常见装置代码片段：窗户、灯、雨、路、树、纸船、猫、房间。

### 8. `references/quality-gate.md`（竖屏人工质检）

- 竖向毛病表：主体太小、字幕落入平台 UI 区、字幕压在角色脸上、暖色发灰、亮部过曝、颗粒糊成噪点、角色动作像漂移、转场说不清、片名卡太晚、结尾说教。
- 字幕门槛：46–52px；单行 ≤18 字；最多两行；字幕带 74%–87%；文字与背景对比足够。
- 角色门槛：剪影高度 ≥ 画面 25%；动作能用一个动词命名；无面部细节依赖。
- 色温门槛：全片暖色一致；陶土红只出现在关键物件；没有突然的冷白大块。
- 节奏门槛：每 2–4 秒有变化；至少一处 2–4 秒静默；片名卡在 8–12 秒。
- 两轮修复流程：`--sheet 12` 总览 → `--stills` 细节 → `--motion` 转场 → 修 → 重截同刻 → 确认没改坏别处。
- 终检三遍：遮字幕看画面、只读字幕看故事、对照门槛逐条过。
- 数字纪律：故事里若出现年份 / 数量 / 真实人物，必须查证；纯虚构物件标注「故事设定」。

### 9. `references/image-prompts.md`（可选 AI 场景底图）

- 定位：纯代码为主；需要更细腻的场景插画时，可选 AI 出图，但必须分层。
- 9:16 竖版；风格后缀：`warm flat illustration, soft gouache texture, limited earthy palette, diffused light, no text, no border, no photorealistic faces`。
- 六条规则：统一色板、统一光源方向、分层输出（远景 / 中景 / 前景）、角色与背景分开、避免文字、每场只出一张主场景。
- 一致性补救：同一 episode 用同一组关键词；色板写死；出图后按 `style-guide.md` 校色。

### 10. `assets/template.html`（18 秒风格样片 + 可复用模板）

- 1080×1920 单页，双层 Canvas + overlay；`window.render(t)` 纯时间函数；预览 rAF 检测 `window.__RENDER_MODE__`。
- 暖色常量、五区布局、仅中文字幕（无 `subtitle-en`）、中文片名卡、片尾签名。
- 内置 18 秒样片《留灯》用于验证引擎：
  - 0–6s：黄昏房间，老人剪影点亮窗台灯；字幕「他每天黄昏，点亮同一盏灯。」
  - 6–9s：片名卡《留灯》+ 副题「有些灯，是留给自己的。」
  - 9–15s：雨夜空路，镜头缓慢推近；字幕「路尽头，没有人回来。」
  - 15–18s：灯的特写，暖光；字幕「他还是把灯，留着。」
- 场景装置：黄昏天空、房间、窗、灯、雨、路、树、老人剪影；三层视差；纸纹颗粒；暗角。
- 代码注释明确：正式片把 `CFG.duration` 改为 75，替换 `SUBTITLES` / `SECTIONS` / `TITLE_CARD`，在 `drawScene` 里按分镜实现。
- 全片只用固定种子；同一 `t` 渲染两遍结果一致。

### 11. `scripts/render_frames.py`

从现有脚本复制后修改：

- 新增 `--width`（默认 1080）、`--height`（默认 1920）。
- `page.new_page(viewport={"width": args.width, "height": args.height})`。
- `make_sheet(..., cell_w=270, aspect=args.height/args.width)`，竖屏总览不变形。
- 保留 `--stills / --sheet / --motion / --pipe / --jobs / --resume / --jpeg` 全部能力。
- 帮助文本与默认示例改为竖屏 75 秒。

### 12. `scripts/synth_bgm.py`

从现有脚本复制后改造成「暖色故事配乐」：

- 默认 `--bpm 60`，允许 56–66。
- 新增大调 / 中古调式进行：`C`（C–Am–F–G）、`F`（F–Dm–Bb–C）、`G`（G–Em–C–D）。
- 织体：`pad`（铺底）、`piano`（软钢琴）、`musicbox`（高音音乐盒）、`full`（钢琴 + 轻弦 + 极轻脉冲）、`outro`（回落）。
- 去掉强 kick / shaker；打击只保留极轻低频脉冲，避免纪录片感。
- 钢琴包络更软（更长衰减、低通），pad 微失谐保持温暖。
- 固定随机种子；输出 44.1kHz 16bit 立体声；峰值 -1dB；段落对齐分镜。

### 13. `scripts/build_video.py`（新增，Windows 可用）

- 替代 bash 版合成脚本，纯 Python + `subprocess` 调 ffmpeg。
- 参数：帧目录、BGM、输出、`--fps 30`、`--crf 18`。
- 步骤：帧序列 → 无声 MP4（libx264 / yuv420p / faststart）→ BGM 响度归一 `-14 LUFS`、峰值 -1dB、末尾 2.5 秒淡出 → 混流 AAC 192k → `ffprobe` 打印规格。
- 校验帧目录、BGM 存在；缺帧时报错退出。

### 14. `scripts/qa_check.py`

从现有脚本复制后改为竖屏寓言版：

- 期望画幅 `1080×1920`；时长 70–80 秒（偏离提示但不直接失败）。
- 字幕带检测改为画面高度 74%–88%，并额外检查 88%–100% 是否干净。
- 背景评分从「深色占比」改为「暖色一致性」：计算平均 `R-B`、过曝比例、平均亮度；暖色故事允许明亮场景。
- 保留抽帧变化率、静止段检测、音频峰值 / RMS / 削波检测。
- OCR 仍用 `chi_sim`；只验证中文字幕，不要求英文。
- 输出问题清单与人工六维评分建议（前 3 秒抓人 / 竖屏可读 / 动作自然 / 画面新鲜度 / 构图 / 声画对位）。

### 15. `docs/common-mistakes.md`

竖屏故事版症状表，覆盖：

- 渲染：竖屏总览变形、字幕区被平台 UI 遮挡、预览循环覆盖 `render(t)`、字体未加载、同帧两次不一致。
- 故事：把寓意直接说出来、没有核心物件、反转只是情节巧合、结尾强行金句、句子像旁白解说。
- 画面：角色太小、动作像平移、暖色发灰、光源方向乱、转场靠淡入淡出、颗粒过重。
- 声音：BPM 太快像知识片、BGM 抢戏、段落切换对不上、爆音。
- 规格：横屏模板残留、英文行残留、时长超 80 秒、底部安全区被占。

## Assumptions & Decisions

- 用户已确认：暖色插画寓言；仅中文字幕；当前分支先建目录，完成后再新建分支并迁移。
- 目标规格固定为 1080×1920 / 30fps / 75 秒；70–80 秒可接受。
- 无配音、无音效、纯 BGM；不做 TTS。
- 纯代码绘制为主；AI 场景底图是可选增强，不作为默认依赖。
- 本次不制作完整 75 秒成片，只做 18 秒风格样片验证引擎与文档；正式故事由后续选题流程产出。
- 新 skill 自包含，不引用根目录文件；原 skill 完全不动。
- 不直接写入 `~/.trae-cn/skills/`；完成后由用户手动复制安装或另行授权。
- Git：在当前分支完成开发与验证；验证通过后新建 `feat/fable-story-video` 分支，只提交 `fable-story-video/` 新目录；`main` 不留提交。

## Verification

1. **语法与依赖**
   - `python -m py_compile fable-story-video/scripts/*.py`
   - 确认 `playwright / pillow / numpy` 可导入，`ffmpeg` 可用。

2. **样片静帧与总览**
   - `python fable-story-video/scripts/render_frames.py fable-story-video/assets/template.html fable-story-video/review --duration 18 --stills 1 4 8.5 12 16`
   - `python fable-story-video/scripts/render_frames.py fable-story-video/assets/template.html fable-story-video/review --duration 18 --sheet 12`
   - 用 Read 查看静帧与总览：检查竖屏不变形、字幕在 74%–87%、片名卡 8–12 秒、角色可辨、暖色一致、底部 12% 干净。

3. **转场检查**
   - `python fable-story-video/scripts/render_frames.py fable-story-video/assets/template.html fable-story-video/review --duration 18 --motion 8 9`
   - 确认片名卡进场与退场不是默认淡入淡出。

4. **确定性**
   - 同一时刻渲染到两个目录，比较 PNG 的 SHA256，必须一致。

5. **音乐与成片**
   - `python fable-story-video/scripts/synth_bgm.py fable-story-video/review/bgm.wav --bpm 60 --duration 18 --sections "0,6,pad;6,9,piano;9,15,full;15,18,outro"`
   - `python fable-story-video/scripts/build_video.py fable-story-video/review/final.mp4` 前先渲染 18 秒帧序列。
   - `python fable-story-video/scripts/qa_check.py fable-story-video/review/final.mp4`
   - `ffprobe` 确认为 1080×1920、30fps、约 18 秒、有音轨。

6. **人工质检**
   - 按 `quality-gate.md` 至少修一轮：列出最严重 3 个问题（带时间点）→ 修 → 重截同刻 → 确认没改坏别处。

7. **Git 迁移**
   - `git checkout -b feat/fable-story-video`
   - `git add fable-story-video`
   - `git commit -m "feat: 新增寓言故事视频 skill（竖屏 75 秒 / 暖色插画 / 仅中文）"`
   - 确认 `main` 无新提交、原 skill 文件无改动。

8. **交付说明**
   - 输出新 skill 路径、样片截图 / MP4 路径、验证结果与未覆盖项（例如未做完整 75 秒成片）。
