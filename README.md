# FFmpeg 极简编辑风视频工作台

> 把 **FFmpeg（LGPL-2.1）** 迁移到 **Dopame OS** 的桌面级音视频工作台：媒体信息探测、格式转换（实时进度）、波形时间轴剪切、MP3 提取、CRF 压缩缩放、GIF 与 PNG 截图、一键静音、实时命令预览、持久化历史产物对比与批量转码队列，并对外提供 **15 条可供总管 / AI Agent 调用的 actions**。前端零外部 CDN，后端为纯 Bun（`Bun.serve` + `bun:sqlite` + `Bun.spawn`），随包自带 Linux x86-64 版 `ffmpeg`/`ffprobe` 与 11 个共享库。

![License](https://img.shields.io/badge/license-LGPL--2.1-blue)
![acdev](https://img.shields.io/badge/acdev-1.2.3-green)
![Bun](https://img.shields.io/badge/Bun-1.4.5-black)
![Platform](https://img.shields.io/badge/platform-Dopame%20OS%20%2F%20Linux%20x86--64-purple)
![Actions](https://img.shields.io/badge/actions-15-orange)

## 目录

- [界面预览](#界面预览)
- [原项目](#原项目)
- [改了什么](#改了什么)
- [服务](#服务)
- [核心功能怎么验](#核心功能怎么验)
- [新功能](#新功能)
- [总管](#总管)
- [AI 工具](#ai-工具)

## 界面预览

极简编辑风 **双栏工作台**：左侧视频舞台 + 播放控制 + 波形裁剪时间轴，右侧媒体信息卡 + 6 个功能 Tab + 预计输出/体积变化 + 历史产物列表；顶栏提供「命令 / 默认设置 / 更换视频」，弹窗为页内磨砂对话框；格式转换下方另有「批量转码」队列。（截图为 1440×870 实机、已裁去系统标题栏）

![总览：格式转换工作台](docs/screenshots/overview.png)

| 视频剪切：波形时间轴 + 入出点手柄 | 压缩缩放：分辨率 + CRF 刻度 + 体积预估 |
| --- | --- |
| ![视频剪切：波形时间轴 + 入出点手柄](docs/screenshots/trim-timeline.png) | ![压缩缩放：分辨率 + CRF 刻度 + 体积预估](docs/screenshots/compress.png) |

| 批量转码队列：多选媒体顺序处理与逐条进度 | 默认设置弹窗 |
| --- | --- |
| ![批量转码队列：多选媒体顺序处理与逐条进度](docs/screenshots/batch-queue.png) | ![默认设置弹窗](docs/screenshots/settings-dialog.png) |

## 原项目

| 项目 | 说明 |
| --- | --- |
| 仓库地址 | `https://github.com/FFmpeg/FFmpeg` |
| 固定版本 | `n7.1.5`（commit `3a0867c2bfda4a4d4309ca1a8cbdc6175e67f587`，位于 `upstream/` 子模块） |
| 许可证 | `LGPL-2.1`（见根目录 `LICENSE`） |

## 改了什么

**上游源码零修改**（见 `patches/README.md`），仅通过新增编译脚本与全栈适配层迁移至 Dopame OS：

| 文件 | 职责 |
| --- | --- |
| `scripts/build-ffmpeg-linux-x64.sh` | 以严格纯 LGPL-2.1 参数（`--disable-gpl --disable-nonfree --disable-version3`）在 Linux x86_64 构建精简共享版 `ffmpeg`/`ffprobe`，并重写 `$ORIGIN` RPATH 实现零宿主机库依赖。 |
| `src/store.ts` | 使用 `bun:sqlite`（WAL 模式）将默认设置、媒体元数据与历史产物持久化至 `$ACDE_APP_DATA/app.db`；上传与产物分别写入 `$ACDE_APP_DATA/uploads`、`$ACDE_APP_DATA/outputs`。 |
| `src/ffmpeg.ts` | Linux 下按落盘位置解析随包二进制（开发态 `public/bin/linux-x64/`、打包态 `web/bin/linux-x64/`）并注入 `LD_LIBRARY_PATH`；封装 `ffprobe` 元数据解析、`ffmpeg -progress pipe:1` 实时进度解析、子进程取消与退出清理，支持极速无损 `copy`、关键帧极速拷贝剪切、MP3 采样率（48kHz / 44.1kHz）、CRF 18–32 压缩缩放、调色板 GIF 与 PNG 截图、保留原容器静音。 |
| `src/server.ts` | 纯 Bun 后端服务：媒体流式上传、任务执行、SSE 进度推送、历史清理，以及支持 `HTTP Range 206` 的音视频流式播放与下载。 |
| `index.html`、`src/styles.css`、`src/main.js` | 零外部 CDN、内联 SVG 图标的极简编辑风双栏桌面工作台（源视频播放器、带波形与可拖拽入/出点手柄的时间轴、磨砂页内对话框「默认设置」「实时命令」「确认删除」，全部按钮/表单无障碍语义）。 |
| `acde.config.jsonc` & `src/actions.js` | 声明应用配置与 15 条 `actions` 处理器。 |

## 服务

### 随包程序

| 组件 | 说明 |
| --- | --- |
| `ffmpeg` / `ffprobe` | 版本 `n7.1.5`，纯 LGPL-2.1，Linux x86_64 ELF；源码位于 `public/bin/linux-x64/bin/`，构建后随包落盘至 `.acde/web/bin/linux-x64/bin/`。 |
| 随包共享库 | 11 个零软链 SONAME 常规文件，位于 `public/bin/linux-x64/lib/`：`libavcodec.so.61`、`libavdevice.so.61`、`libavfilter.so.10`、`libavformat.so.61`、`libavutil.so.59`、`libswresample.so.5`、`libswscale.so.8`、`libmp3lame.so.0`、`libopenh264.so.7`、`libopus.so.0`、`libvpx.so.9`。 |
| 通信方式 | Bun 后端通过 `Bun.spawn` 直接拉起子进程，经标准输出管道（`-progress pipe:1`）通信，不额外监听主机端口。 |

### 后端服务

- `src/server.ts` 由 Dopame OS 内置 **Bun** 运行，监听端口 `38421`（由运行时预加载自动代理至 `$ACDE_APP_SOCKETS/38421.sock`）。
- 所有持久化数据、配置、上传媒体与输出产物均写入 `$ACDE_APP_DATA`，严禁写入应用安装目录。

### 质量保障

- `acdev test` 端到端自测（`e2e/ffmpeg-pipeline.e2e.ts`，15 处断言）通过：隔离会话中导入 → `probe_media` → `transcode_video` → `trim_video` → `extract_mp3`，断言产物尺寸与历史记录。
- 随包 Linux x86-64 ELF 由独立 GitHub Actions 冒烟（`.github/workflows/linux-binary-smoke.yml`）在真实 Ubuntu 上验证可执行并真实产出转码 / 剪切 / MP3 / GIF / PNG。

### 现场安装

无——随包自包含，开箱即用。

## 核心功能怎么验

### 1. 查看视频时长、分辨率、编码
- **操作步骤**：启动应用后点击「选择视频文件」，或将视频文件拖放至左侧舞台导入本地视频。
- **预期结果**：顶栏显示文件名与体积，左侧进入视频播放器舞台，右侧检查器顶部 4 栏卡片立即展示准确的「时长」「分辨率」「视频编码」「音频编码」。

### 2. 格式转换（实时进度 + 完成后播放）
- **操作步骤**：在右侧选择「格式转换」标签页，选择「目标格式」（`MP4` / `WebM` / `MOV` / `MKV`）与「画质预设」（`高画质` / `均衡` / `体积优先` / `极速无损`），点击底部「开始转换」。
- **预期结果**：底部胶囊按钮内出现橄榄绿实时进度条并显示 `处理中 XX%` 直至完成；完成后右侧「历史产物」新增记录，点击该记录右侧预览按钮（眼睛图标），左侧舞台立即加载输出视频并出现对比横条，可播放画面与声音，也可点下载按钮保存。

### 3. 按起止时间剪切
- **操作步骤**：切换到「视频剪切」标签页，拖拽裁剪时间轴入/出点手柄（或用「设入点」「设出点」按钮、或在右侧「开始时间」「结束时间」框输入时间码如 `00:00.50` → `00:02.50`），选择「剪切方式」（精确重编码 / 关键帧极速拷贝），点击「开始剪切」。
- **预期结果**：完成后右侧「历史产物」出现剪切片段，点击预览可在舞台播放，总时长与设定起止差值一致。

### 4. 抽取音轨存为 MP3
- **操作步骤**：切换到「提取 MP3」标签页，选择「音频码率」（`320` / `192` / `128` kbps）与「采样率」（`48 kHz` / `44.1 kHz`），点击「提取 MP3」。
- **预期结果**：完成后「历史产物」新增 `.mp3` 文件；点击预览可在舞台通过 `<audio>` 播放器试听，点击下载按钮可保存 MP3 文件。

### 5. 退出重启数据与设置不丢
- **操作步骤**：点击顶栏「默认设置」，修改「默认输出格式」与「默认画质预设」后点「保存」；完全退出应用后重新打开。
- **预期结果**：先前导入的视频、历史产物列表以及修改后的默认设置均完整保留。

## 新功能

| 功能 | 用途 | 验证步骤 |
| --- | --- | --- |
| **视频压缩与分辨率缩放** | 按目标分辨率（保持原画 / 1080p / 720p / 480p）与压缩强度（CRF 18–32 带刻度滑块）压小体积，实时预估输出大小，并在历史产物与对比栏显示体积变化百分比。 | 切到「压缩缩放」标签页，选 `480p` 与 CRF 滑块，点「开始压缩」；完成后在「历史产物」查看压缩后大小与体积变化百分比，点预览可正常播放。 |
| **GIF 动图导出与 PNG 截图** | 按时间轴区间导出高画质调色板优化 GIF（可选 10/15/24 fps 与 480/640/800 px 宽度），或经播控栏「截取当前帧」由后端 FFmpeg 无损提取 PNG 封面。 | 切到「GIF 与截图」标签页生成 GIF，或点播控栏「截取当前帧」；完成后在「历史产物」点预览，左侧舞台直接显示 GIF 动图或 PNG 截图并支持下载。 |
| **一键静音（去除音轨）** | 快速剔除视频音频流（支持「保持原格式（零损快速）」或「封装为 MP4」），舞台自动呈现「已移除音轨预览」静音提示。 | 切到「去除音轨」标签页，点「去除音轨」；完成后点预览或下载，验证输出视频已无音轨。 |
| **实时命令预览与历史产物对比** | 顶栏「命令」按钮打开磨砂弹窗实时查看当前参数对应的 FFmpeg CLI 命令并一键复制；历史产物持久保留历次输出，支持逐条「对比预览 / 返回原视频」、真实下载、单条删除与「清空」（页内确认弹窗）。 | 点顶栏「命令」查看并复制命令；在「历史产物」点预览进入产物对比态，点「返回原视频」切回；点删除或清空弹出页内确认对话框执行清理。 |
| **批量转码队列** | 多选已导入媒体，按队列顺序逐个转码，逐条显示真实进度（处理中 / 完成 / 失败 / 已取消），支持中途取消并下载各条产物。 | 展开「批量转码」区块 → 勾选或全选媒体 → 选目标格式与画质 → 点「开始批量转码」→ 观察队列逐条 处理中 / 完成 / 失败 / 已取消，可下载完成项；中途点「取消批量转码」停止当前与剩余。 |

## 总管

### 总管能操作（无障碍语义树）

全界面采用原生语义元素（`<button>`、`<select>`、`<input>`、`<label for>`），并补齐 `role` 与可读中文名称：

| 区域 | 可读名称 |
| --- | --- |
| 顶栏 | `切换已导入视频`、`移除当前视频`、`查看 FFmpeg 命令`、`默认设置`、`更换视频` |
| 主舞台 | `拖放视频文件到此处`、`选择视频文件`、`视频播放器`、`音频输出预览`、`产物对比预览栏`、`返回原视频`、`播放或暂停`、`视频播放进度`、`截取当前帧` |
| 裁剪时间轴 | `设为入点`、`设为出点`、`重置裁剪区间`、`裁剪入点滑块`、`裁剪出点滑块` |
| 功能选项卡（`role="tablist"`） | `格式转换`、`视频剪切`、`提取 MP3`、`压缩缩放`、`GIF 与截图`、`去除音轨` |
| 任务执行与历史 | `执行处理任务`、`处理进度`（`role="progressbar"` + `aria-valuenow`）、`清空历史产物`、`历史产物列表`（每项含 `对比预览 <文件名>`、`下载 <文件名>`、`删除 <文件名>`） |
| 页内弹窗（`role="dialog"`, `aria-modal="true"`） | `默认设置`、`实时生成的执行命令`、`确认删除` |

### 总管能调用（`actions` 声明与处理器）

在 `acde.config.jsonc` 声明并在 `src/actions.js` 通过 `acde:actions` 注册了 **15 条 `actions`**（4 条核心 + 11 条扩展）。

**核心 4 条：**

| Action | 类型 | 入参 | 返回 |
| --- | --- | --- | --- |
| `probe_media` | 只读 | `mediaId?`（缺省用当前选中） | `mediaId`、`name`、`duration`、`width`、`height`、`videoCodec`、`audioCodec`、`formatName` |
| `transcode_video` | 长耗时 | `format`（mp4/webm/mov/mkv，必填）、`quality?`（high/medium/low）、`mediaId?` | `jobId`、`outputName`、`outputSize`、`outputMime` |
| `trim_video` | 长耗时 | `startSec`、`endSec`（必填）、`mediaId?` | `jobId`、`outputName`、`outputSize` |
| `extract_mp3` | 长耗时 | `bitrateKbps?`（128/192/320）、`mediaId?` | `jobId`、`outputName`、`outputSize` |

**扩展 11 条（各一句用途）：**

| Action | 用途 |
| --- | --- |
| `compress_video` | 按分辨率缩放 + CRF / 质量预设压缩视频 |
| `extract_frame` | 在指定时间截取一张 PNG 画面 |
| `make_gif` | 按时间区间导出调色板优化 GIF |
| `mute_video` | 去除音轨（保持原容器或封装 MP4） |
| `list_history` | 列出历史产物（名称 / 大小 / 类型 / 状态） |
| `delete_artifact` | 按 job id 或产物名删除单条历史产物 |
| `clear_history` | 清空全部历史产物 |
| `get_settings` | 读取默认设置 |
| `set_settings` | 修改默认输出格式 / 画质 |
| `cancel_job` | 取消正在运行的任务 |
| `batch_transcode` | 顺序批量转码多个媒体并返回各产物 |

完整的入参 schema 与请求 / 响应示例见 [docs/actions.md](docs/actions.md)。

### AI Agent 调用速查

> 所有 `mediaId` 均可省略——缺省时作用于「当前选中」的媒体文件。长耗时 action 会持续向 stderr 打印 `pending` / `progress` 行。

#### `probe_media` — 读取媒体信息
```bash
acdev action ffmpeg probe_media '{}'
```
请求：
```json
{}
```
响应（示例）：
```json
{
  "ok": true,
  "output": {
    "mediaId": "31182827-9635-472b-a4b0-a102b0a9618b",
    "name": "sample.mp4",
    "duration": 3,
    "width": 1280,
    "height": 720,
    "videoCodec": "h264",
    "audioCodec": "aac",
    "formatName": "mov,mp4,m4a,3gp,3g2,mj2"
  }
}
```

#### `transcode_video` — 转码
```bash
acdev action ffmpeg transcode_video '{"format":"mp4","quality":"high"}'
```
请求：
```json
{ "format": "mp4", "quality": "high" }
```
响应（示例）：
```json
{ "ok": true, "output": { "jobId": "a17e4e1d-…", "outputName": "sample_transcode_a17e4e.mp4", "outputSize": 1380288, "outputMime": "video/mp4" } }
```

#### `trim_video` — 按起止秒剪切
```bash
acdev action ffmpeg trim_video '{"startSec":0.5,"endSec":2.5}'
```
请求：
```json
{ "startSec": 0.5, "endSec": 2.5 }
```
响应（示例）：
```json
{ "ok": true, "output": { "jobId": "9704f26e-…", "outputName": "sample_trim_9704f2.mp4", "outputSize": 636154 } }
```

#### `extract_mp3` — 抽取 MP3
```bash
acdev action ffmpeg extract_mp3 '{"bitrateKbps":192}'
```
请求：
```json
{ "bitrateKbps": 192 }
```
响应（示例）：
```json
{ "ok": true, "output": { "jobId": "9f7aa11b-…", "outputName": "sample_extract_audio_9f7aa1.mp3", "outputSize": 73497 } }
```

> 完整 15 条 action 与 schema 见 [docs/actions.md](docs/actions.md)。

## AI 工具

- Google Antigravity
