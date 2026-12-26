#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""内置 FFmpeg 回归。

默认（无参数）：不联网的小测试 —— 校验 fetch_ffmpeg 的 zip 提取/防目录穿越、
ci_windows 复制内置工具、release_update 绿色版打包包含 ffmpeg/ffprobe。

--portable DIR：验证真实便携目录：ffmpeg.exe/ffprobe.exe 可执行、服务端
/api/ffmpeg 优先解析到便携目录内置路径；加 --export 再跑一次最小 MP4 出片，
并把 PATH 精简到系统目录，确保不依赖外部 FFmpeg。
"""
import argparse
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parents[1]
TOOLS = Path(__file__).resolve().parent
sys.path.insert(0, str(TOOLS))


def log(*args):
    print(*args, flush=True)


def test_fetch_extract():
    import fetch_ffmpeg as ff

    base = ROOT / '.build-tmp'
    base.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='mw-ffmpeg-unit-', dir=base) as name:
        tmp = Path(name)
        good = tmp / 'good.zip'
        with zipfile.ZipFile(good, 'w') as z:
            z.writestr('ffmpeg-9.1-essentials_build/bin/ffmpeg.exe', b'FAKE-FFMPEG')
            z.writestr('ffmpeg-9.1-essentials_build/bin/ffprobe.exe', b'FAKE-FFPROBE')
            z.writestr('ffmpeg-9.1-essentials_build/LICENSE', 'GPL-3.0 license text')
            z.writestr('ffmpeg-9.1-essentials_build/README.txt', 'readme')
        dest = tmp / 'out'
        found = ff.extract_archive(good, dest)
        assert (dest / 'ffmpeg.exe').read_bytes() == b'FAKE-FFMPEG'
        assert (dest / 'ffprobe.exe').read_bytes() == b'FAKE-FFPROBE'
        assert (dest / 'FFMPEG-LICENSE.txt').read_text('utf-8').startswith('GPL-3.0')
        assert set(found) == {'ffmpeg.exe', 'ffprobe.exe'}

        bad = tmp / 'bad.zip'
        with zipfile.ZipFile(bad, 'w') as z:
            z.writestr('../ffmpeg.exe', b'EVIL')
            z.writestr('C:/ffmpeg.exe', b'EVIL2')
            z.writestr('ffmpeg-9.1-essentials_build/bin/ffprobe.exe', b'FAKE-FFPROBE')
        dest2 = tmp / 'out2'
        try:
            ff.extract_archive(bad, dest2)
            raise AssertionError('含目录穿越/盘符的压缩包不应提取成功')
        except RuntimeError as exc:
            assert 'ffmpeg.exe' in str(exc)
        assert not (tmp / 'ffmpeg.exe').exists() and not (dest2 / 'ffmpeg.exe').exists()

        # 离线复制模式
        src = tmp / 'local-bin'
        src.mkdir()
        (src / 'ffmpeg.exe').write_bytes(b'LOCAL-FFMPEG')
        (src / 'ffprobe.exe').write_bytes(b'LOCAL-FFPROBE')
        (src / 'LICENSE').write_text('local license', 'utf-8')
        dest3 = tmp / 'out3'
        ff.from_local_dir(src, dest3)
        assert (dest3 / 'ffmpeg.exe').read_bytes() == b'LOCAL-FFMPEG'
        assert (dest3 / 'FFMPEG-LICENSE.txt').read_text('utf-8') == 'local license'
    log('PASS fetch_ffmpeg：zip 只提取 ffmpeg/ffprobe/许可证、拒绝目录穿越、离线复制')


def test_ci_copy():
    import ci_windows as ci

    base = ROOT / '.build-tmp'
    base.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='mw-ffmpeg-ci-', dir=base) as name:
        tmp = Path(name)
        src = tmp / 'resources'
        src.mkdir()
        (src / 'ffmpeg.exe').write_bytes(b'A')
        (src / 'ffprobe.exe').write_bytes(b'B')
        (src / 'FFMPEG-LICENSE.txt').write_text('license', 'utf-8')
        dest = tmp / 'portable'
        dest.mkdir()
        copied = ci.copy_bundled_ffmpeg(dest, src, required=True)
        assert (dest / 'ffmpeg.exe').read_bytes() == b'A'
        assert (dest / 'ffprobe.exe').read_bytes() == b'B'
        assert (dest / 'FFMPEG-LICENSE.txt').is_file()
        assert 'ffmpeg.exe' in copied and 'ffprobe.exe' in copied

        empty = tmp / 'empty'
        empty.mkdir()
        dest2 = tmp / 'portable2'
        dest2.mkdir()
        try:
            ci.copy_bundled_ffmpeg(dest2, empty, required=True)
            raise AssertionError('require_ffmpeg 缺文件应失败')
        except FileNotFoundError as exc:
            assert 'ffmpeg.exe' in str(exc)
    log('PASS ci_windows：便携包复制内置 FFmpeg、缺失时按开关失败')


def test_release_zip():
    import release_update as ru

    base = ROOT / '.build-tmp'
    base.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='mw-ffmpeg-release-', dir=base) as name:
        tmp = Path(name)
        art = tmp / 'artifacts'
        art.mkdir()
        (art / 'MoWorkshop-portable.exe').write_bytes(b'APP')
        (art / 'ffmpeg.exe').write_bytes(b'FFMPEG')
        (art / 'ffprobe.exe').write_bytes(b'FFPROBE')
        (art / 'FFMPEG-LICENSE.txt').write_text('license', 'utf-8')
        fe = art / 'frontend'
        fe.mkdir()
        (fe / 'index.html').write_text('ok', 'utf-8')
        zpath = ru.package_portable(art, '0.0.1')
        with zipfile.ZipFile(zpath) as z:
            names = set(z.namelist())
        assert {'MoWorkshop-portable.exe', 'ffmpeg.exe', 'ffprobe.exe',
                'FFMPEG-LICENSE.txt', 'frontend/index.html'} <= names, names
        (art / 'ffprobe.exe').unlink()
        try:
            ru.package_portable(art, '0.0.1')
            raise AssertionError('绿色版缺 ffprobe 应报错')
        except RuntimeError as exc:
            assert 'ffprobe.exe' in str(exc)
    log('PASS release_update：绿色版 zip 包含 ffmpeg/ffprobe/许可证，缺失会报错')


def free_port():
    with socket.socket() as s:
        s.bind(('127.0.0.1', 0))
        return s.getsockname()[1]


def minimal_env():
    env = dict(os.environ)
    env.pop('MW_FFMPEG', None)
    env.pop('MW_FFPROBE', None)
    if os.name == 'nt':
        # 仅保留系统目录，确保不会意外用到 PATH 里的外部 ffmpeg。
        env['PATH'] = os.pathsep.join([os.environ.get('SystemRoot', r'C:\Windows') + r'\System32',
                                       os.environ.get('SystemRoot', r'C:\Windows')])
    return env


def test_portable(portable, do_export):
    portable = portable.resolve()
    ffmpeg = portable / 'ffmpeg.exe'
    ffprobe = portable / 'ffprobe.exe'
    for exe in (ffmpeg, ffprobe):
        assert exe.is_file() and exe.stat().st_size > 100_000, f'缺少内置工具：{exe}'
        p = subprocess.run([str(exe), '-version'], capture_output=True, timeout=60,
                           env=minimal_env())
        assert p.returncode == 0, p.stderr[:300]
    log('内置 FFmpeg/ffprobe 可执行：', ffmpeg, ffprobe)

    server = portable / 'moworkshop-server.exe'
    assert server.is_file(), server
    env = minimal_env()
    base = ROOT / '.build-tmp'
    base.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='mw-ffmpeg-portable-', dir=base) as name:
        tmp = Path(name)
        port = str(free_port())
        cmd = [str(server), '--port', port, '--frontend', str(portable / 'frontend'),
               '--projects', str(tmp / 'projects')]
        child = subprocess.Popen(cmd, cwd=str(portable), env=env,
                                 stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            info = None
            for _ in range(80):
                if child.poll() is not None:
                    raise RuntimeError('便携服务提前退出')
                try:
                    with urllib.request.urlopen(f'http://127.0.0.1:{port}/api/ffmpeg', timeout=1) as r:
                        info = json.load(r)
                        break
                except OSError:
                    time.sleep(.15)
            assert info and info.get('available'), info
            got = Path(info['path']).resolve()
            assert got == ffmpeg, f'/api/ffmpeg 应优先返回内置路径 {ffmpeg}，实际 {got}'
            log('PASS /api/ffmpeg 优先解析内置路径：', got)
        finally:
            if child.poll() is None:
                child.terminate()
                try:
                    child.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    child.kill()

        if do_export:
            cli = portable / 'moworkshop.exe'
            assert cli.is_file(), cli
            p = subprocess.run([str(cli), 'call', 'get_project'], cwd=str(tmp), env=env,
                               capture_output=True, timeout=60)
            assert p.returncode == 0, p.stderr[:300]
            doc = json.loads(p.stdout)['doc']
            doc['config'] = dict(doc.get('config') or {}, frameRate=10, width=320, height=180)
            doc['rgl'] = '[小白]:内置 FFmpeg 默认出片测试。\n<wait>:5'
            src = tmp / '内置ffmpeg测试.json'
            src.write_text(json.dumps(doc, ensure_ascii=False), 'utf-8')
            args = dict(format='mp4', generate=True, width=320, audio=False, start=0, end=5)
            p = subprocess.run([str(cli), 'render', str(src), '--projects', str(tmp / 'out'),
                                '--frontend', str(portable / 'frontend'),
                                '--args', json.dumps(args, ensure_ascii=False)],
                               cwd=str(portable), env=env, capture_output=True, timeout=240)
            assert p.returncode == 0, (p.stdout[-500:], p.stderr[-500:])
            out = json.loads(p.stdout)
            assert out.get('ok') and out.get('generated') and out.get('ready'), out
            movie = Path(out['path'])
            assert movie.is_file() and movie.stat().st_size > 1000, movie
            log('PASS 精简 PATH 下内置 FFmpeg 默认 MP4 出片：', movie, movie.stat().st_size, '字节')


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--portable', type=Path, help='便携目录（含 摸工坊.exe / moworkshop-server.exe / ffmpeg.exe）')
    ap.add_argument('--export', action='store_true', help='额外跑一次最小 MP4 出片（需要 Edge/Chrome）')
    args = ap.parse_args()
    if args.portable:
        test_portable(args.portable, args.export)
        return 0
    test_fetch_extract()
    test_ci_copy()
    test_release_zip()
    log('全部内置 FFmpeg 单元检查通过')
    return 0


if __name__ == '__main__':
    sys.exit(main())
