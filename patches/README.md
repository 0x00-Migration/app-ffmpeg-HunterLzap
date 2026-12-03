# Patches & Integration Notes

本应用基于 FFmpeg 上游发布版本 `n7.1.5`（见 `upstream/` 子模块，许可证为 `LGPL-2.1`）。

- 对 FFmpeg 上游 C 源码**无侵入补丁（0 patch）**：直接按原版协议和命令行接口调用。
- 面向 Dopame OS（Linux x86_64）的纯 LGPL-2.1 精简动态编译与 `$ORIGIN` RPATH 适配脚本见 `scripts/build-ffmpeg-linux-x64.sh`（禁用 GPL/nonfree/version3，启用 `libopenh264`、`aac`、`libmp3lame`、`libvpx`、`libopus`）。
- 随包程序与运行时数据目录、进度解析、流式播放及前端工作台全部位于 `src/` 与 `public/bin/linux-x64/`。
