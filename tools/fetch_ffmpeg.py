#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""云端构建用：下载 FFmpeg essentials 并提取 ffmpeg.exe / ffprobe.exe 到资源目录。

默认只应在云端 CI（或明确要内置 FFmpeg 的打包环境）运行，避免把大文件拉进本机 C 盘。
源码树不入库二进制；只有这里的下载步骤会在构建机上生成文件。

用法：
  python -B tools/fetch_ffmpeg.py --dest src-tauri/resources
  python -B tools/fetch_ffmpeg.py --dest src-tauri/resources --from-dir "C:/Program Files/FFmpeg/bin"
"""
import argparse
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import zipfile

# Windows CI 控制台默认 cp1252，中文日志需强制 UTF-8 输出。
try:
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    sys.stderr.reconfigure(encoding='utf-8', errors='replace')
except Exception:
    pass

# 固定 FFmpeg 6.0（nv-codec-headers 12.0）：NVENC API 12.0 兼容老显卡与旧驱动（522.25+，涵盖 GTX 9xx/10xx/16xx 与 RTX 20/30/40/50 系），
# 并向后兼容 55x/56x/57x/610+ 新驱动；避免 FFmpeg 7.1.1+（实测要求 NVENC API 13.0 / 570+）及 9.x（13.1 / 610+）导致显卡用户误判硬件不可用。
URL = 'https://github.com/GyanD/codexffmpeg/releases/download/6.0/ffmpeg-6.0-essentials_build.zip'
# 回退源同样锁定在 6.1.1（NVENC API 12.1 / 531+），禁止回退到滚动 release 造成驱动兼容门槛飙升。
FALLBACK_URL = 'https://github.com/GyanD/codexffmpeg/releases/download/6.1.1/ffmpeg-6.1.1-essentials_build.zip'
FILES = ('ffmpeg.exe', 'ffprobe.exe')
LICENSE_NAME = 'FFMPEG-LICENSE.txt'
LICENSE_CANDIDATES = ('license', 'license.txt', 'copying', 'copying.txt')


def log(*args):
    print(*args, flush=True)


def sha256(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def download(url, target):
    """流式下载并打印大致进度；失败时不留下半截目标文件。"""
    log('下载 FFmpeg：', url)
    tmp = target.with_suffix(target.suffix + '.part')
    req = urllib.request.Request(url, headers={'User-Agent': 'moworkshop-build/1.0'})
    with urllib.request.urlopen(req, timeout=180) as r, open(tmp, 'wb') as f:
        total = int(r.headers.get('Content-Length') or 0)
        done = 0
        last = 0
        while True:
            chunk = r.read(1 << 20)
            if not chunk:
                break
            f.write(chunk)
            done += len(chunk)
            if done - last >= 16 << 20:
                last = done
                if total:
                    log(f'  已下载 {done / 1048576:.1f} / {total / 1048576:.1f} MB')
                else:
                    log(f'  已下载 {done / 1048576:.1f} MB')
    os.replace(tmp, target)
    log(f'下载完成 {target.stat().st_size} 字节 sha256={sha256(target)}')


def _safe_member(name):
    """只接受相对、无 ..、无盘符的 zip 成员路径。"""
    norm = name.replace('\\', '/')
    if norm.startswith('/') or ':' in norm or '..' in norm.split('/'):
        return None
    return norm


def extract_archive(zip_path, dest):
    """从官方 zip 中只提取 ffmpeg.exe / ffprobe.exe / 许可证，不整包解压。"""
    dest = Path(dest)
    dest.mkdir(parents=True, exist_ok=True)
    found = {}
    license_text = None
    with zipfile.ZipFile(zip_path) as z:
        candidates = []
        for info in z.infolist():
            if info.is_dir():
                continue
            norm = _safe_member(info.filename)
            if norm is None:
                continue
            base = norm.rsplit('/', 1)[-1].lower()
            if base in FILES:
                candidates.append((info, base))
            elif base in LICENSE_CANDIDATES:
                candidates.append((info, '__license__'))
        # 同名文件只在顶层 build/bin 出现一次；若出现多份则以路径更短者优先并报错避免误选。
        picked = {}
        for info, base in sorted(candidates, key=lambda x: len(x[0].filename)):
            picked.setdefault(base, info)
        for name in FILES:
            if name not in picked:
                raise RuntimeError(f'压缩包内缺少 {name}')
        for key, info in picked.items():
            if key == '__license__':
                license_text = z.read(info).decode('utf-8', 'replace')
                continue
            target = dest / key
            tmp = target.with_suffix(target.suffix + '.part')
            with z.open(info) as src, open(tmp, 'wb') as out:
                shutil.copyfileobj(src, out, 1 << 20)
            os.replace(tmp, target)
            found[key] = target
    if license_text:
        (dest / LICENSE_NAME).write_text(license_text, encoding='utf-8')
    return found


def from_local_dir(source, dest):
    """离线/打包用：从已有 FFmpeg bin 目录复制，不联网。"""
    source = Path(source)
    dest = Path(dest)
    dest.mkdir(parents=True, exist_ok=True)
    copied = []
    for name in FILES:
        src = source / name
        if not src.is_file():
            raise FileNotFoundError(f'缺少 {src}')
        shutil.copy2(src, dest / name)
        copied.append(dest / name)
    for lic in ('FFMPEG-LICENSE.txt', 'LICENSE', 'LICENSE.txt'):
        src = source / lic
        if src.is_file():
            shutil.copy2(src, dest / LICENSE_NAME)
            break
    return copied


def verify_tool(exe):
    p = subprocess.run([str(exe), '-version'], capture_output=True, timeout=60)
    if p.returncode != 0:
        raise RuntimeError(f'{exe} 无法运行：{p.stderr.decode("utf-8", "replace")[:300]}')
    first = p.stdout.decode('utf-8', 'replace').splitlines()[0] if p.stdout else ''
    log('  ', Path(exe).name, first[:120])
    if Path(exe).name.lower() == 'ffmpeg.exe':
        ep = subprocess.run([str(exe), '-hide_banner', '-encoders'], capture_output=True, timeout=60)
        enc_text = ep.stdout.decode('utf-8', 'replace') if ep.returncode == 0 else ''
        for required in ('libx264', 'prores_ks', 'aac', 'libmp3lame'):
            if f' {required} ' not in enc_text:
                raise RuntimeError(f'{exe} 缺少必要编码器：{required}')
        hw = [name for name in ('h264_nvenc', 'hevc_nvenc', 'h264_qsv', 'hevc_qsv', 'h264_amf', 'hevc_amf') if f' {name} ' in enc_text]
        log('   硬件编码接口：', ', '.join(hw) if hw else '（无）')


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--dest', type=Path, default=Path('src-tauri/resources'))
    ap.add_argument('--url', default=None, help='自定义 FFmpeg zip 下载地址（默认锁定 6.0 / NVENC 12.0，失败回退 6.1.1 / NVENC 12.1）')
    ap.add_argument('--from-dir', type=Path, help='不下载，直接从本机 FFmpeg bin 目录复制')
    ap.add_argument('--keep-zip', type=Path, help='把下载的官方 zip 另存到此路径')
    ap.add_argument('--no-verify', action='store_true')
    args = ap.parse_args()
    dest = args.dest.resolve()
    if args.from_dir:
        files = from_local_dir(args.from_dir.resolve(), dest)
    else:
        with tempfile.TemporaryDirectory(prefix='mw-ffmpeg-') as tmp:
            zpath = Path(tmp) / 'ffmpeg-essentials.zip'
            if args.url:
                download(args.url, zpath)
            else:
                try:
                    download(URL, zpath)
                except Exception as exc:
                    log(f'主源下载失败（{exc}），尝试回退：{FALLBACK_URL}')
                    download(FALLBACK_URL, zpath)
            if args.keep_zip:
                shutil.copy2(zpath, args.keep_zip)
            extracted = extract_archive(zpath, dest)
            files = list(extracted.values())
    log('已写入：', ', '.join(str(p) for p in files))
    if not args.no_verify:
        for name in FILES:
            verify_tool(dest / name)
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Exception as exc:
        print(f'[FAIL] {exc}', file=sys.stderr)
        sys.exit(1)
