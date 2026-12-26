#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""单文件版验收：把 EXE 单独放进空目录（不放 frontend/），跑 --self-check 确认可独立启动。"""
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
        cmd = [str(exe), '--self-check', '--self-check-out', str(out)]
        flags = dict(cwd=tmp, creationflags=subprocess.CREATE_NO_WINDOW) if sys.platform == 'win32' else dict(cwd=tmp)
        proc = subprocess.run(cmd, **flags, timeout=120)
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
        if (tmp / 'frontend').exists():
            print('[FAIL] 单文件版不应在 EXE 旁生成 frontend 目录', file=sys.stderr)
            return 1
        print('PASS 单文件版独立启动：', report)
        return 0
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == '__main__':
    sys.exit(main())
