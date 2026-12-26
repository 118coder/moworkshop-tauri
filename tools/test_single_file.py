#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""单文件版验收：空目录独立启动（无 frontend/、无外部 FFmpeg），并验证内置工具真实可用。"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

try:
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    sys.stderr.reconfigure(encoding='utf-8', errors='replace')
except Exception:
    pass


def minimal_env():
    """移除任何外部 FFmpeg 提示，仅保留系统目录，确保验证的是内嵌工具。"""
    env = dict(os.environ)
    env.pop('MW_FFMPEG', None)
    env.pop('MW_FFPROBE', None)
    if os.name == 'nt':
        root = os.environ.get('SystemRoot', r'C:\Windows')
        env['PATH'] = os.pathsep.join([root + r'\System32', root])
    return env


def run_tool(exe, args, timeout=90):
    p = subprocess.run([str(exe)] + args, capture_output=True, timeout=timeout, env=minimal_env())
    if p.returncode != 0:
        raise AssertionError(f'{exe.name} {args} 失败：{(p.stderr or p.stdout)[-400:]!r}')
    return (p.stdout or p.stderr).decode('utf-8', 'replace')


def main():
    if len(sys.argv) < 2:
        print('用法: python -B tools/test_single_file.py <单文件EXE路径>', file=sys.stderr)
        return 2
    src = Path(sys.argv[1]).resolve()
    if not src.is_file():
        print(f'[FAIL] 找不到 {src}', file=sys.stderr)
        return 2
    tmp = Path(tempfile.mkdtemp(prefix='mw-single-'))
    try:
        exe = tmp / '摸工坊.exe'
        shutil.copy2(src, exe)
        out = tmp / 'window-check.txt'
        app_env = dict(os.environ)
        app_env.pop('MW_FFMPEG', None)
        app_env.pop('MW_FFPROBE', None)
        cmd = [str(exe), '--self-check', '--self-check-out', str(out)]
        flags = dict(cwd=tmp, creationflags=subprocess.CREATE_NO_WINDOW) if sys.platform == 'win32' else dict(cwd=tmp)
        proc = subprocess.run(cmd, **flags, timeout=180, env=app_env)
        if proc.returncode != 0:
            print(f'[FAIL] 单文件版自检退出码 {proc.returncode}', file=sys.stderr)
            return 1
        if not out.is_file():
            print('[FAIL] 未生成 window-check.txt', file=sys.stderr)
            return 1
        report = out.read_text(encoding='utf-8').strip()
        if not report.startswith('MW_UI_READY | windows=1 | port='):
            print(f'[FAIL] 单文件版自检失败：{report}', file=sys.stderr)
            return 1
        for name in ('frontend', 'ffmpeg.exe', 'ffprobe.exe'):
            if (tmp / name).exists():
                print(f'[FAIL] 单文件版不应在 EXE 旁生成 {name}', file=sys.stderr)
                return 1
        parts = dict(p.split('=', 1) for p in report.split(' | ')[1:] if '=' in p)
        ffmpeg = Path(parts.get('ffmpeg', ''))
        ffprobe = Path(parts.get('ffprobe', ''))
        if not ffmpeg.is_file() or not ffprobe.is_file():
            print(f'[FAIL] 内嵌 FFmpeg/ffprobe 未释放：{report}', file=sys.stderr)
            return 1
        if tmp in ffmpeg.parents or tmp in ffprobe.parents:
            print(f'[FAIL] 内嵌工具应释放到本机缓存而非 EXE 目录：{ffmpeg} / {ffprobe}', file=sys.stderr)
            return 1
        assert 'tools-' in ffmpeg.as_posix(), ffmpeg
        assert 'tools-' in ffprobe.as_posix(), ffprobe

        v = run_tool(ffmpeg, ['-version'])
        assert 'ffmpeg version' in v, v[:200]
        p = run_tool(ffprobe, ['-version'])
        assert 'ffprobe version' in p, p[:200]
        print('PASS 内置 FFmpeg/ffprobe 在精简 PATH 下可执行：', ffmpeg, ffprobe)

        # 真实编码 + 探测：验证内嵌工具不是残缺拷贝，玩家可直接离线出片
        movie = tmp / 'verify.mp4'
        run_tool(ffmpeg, ['-y', '-f', 'lavfi', '-i', 'testsrc=size=160x90:rate=10',
                          '-t', '1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', str(movie)], timeout=120)
        assert movie.is_file() and movie.stat().st_size > 1000, movie
        probe = run_tool(ffprobe, ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name',
                                   '-of', 'json', str(movie)])
        streams = json.loads(probe).get('streams', [])
        assert any(s.get('codec_type') == 'video' and s.get('codec_name') == 'h264' for s in streams), streams
        print('PASS 内置 FFmpeg 真实编码 H.264 MP4 且 ffprobe 读取正常：', movie.stat().st_size, '字节')
        print('PASS 单文件版独立启动：', report)
        return 0
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == '__main__':
    sys.exit(main())
