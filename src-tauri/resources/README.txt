这里放随程序分发的内置工具（不提交二进制到源码树）。

云端构建时 tools/fetch_ffmpeg.py 会把 FFmpeg essentials 的
ffmpeg.exe、ffprobe.exe 和许可证文本下载到本目录，随后：
- Tauri 安装包（MSI / NSIS）通过 tauri.conf.json 的 resources 带进安装目录；
- 便携版由 tools/ci_windows.py 复制到 摸工坊.exe 同级目录。

本地源码构建没有这两个 exe 也能编译（会退回系统 PATH / 常见安装位置），
要测试内置编码可执行：
  python -B tools/fetch_ffmpeg.py --dest src-tauri/resources
