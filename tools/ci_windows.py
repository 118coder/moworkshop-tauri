"""用已有 Windows 产物运行隔离自检并创建全新便携目录。此脚本不编译、不推送。"""
import argparse
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import time
from urllib.request import urlopen
import uuid

# Windows CI 控制台默认 cp1252，中文日志需强制 UTF-8 输出。
try:
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    sys.stderr.reconfigure(encoding='utf-8', errors='replace')
except Exception:
    pass

ROOT = Path(__file__).resolve().parents[1]


def check_service(exe, temp):
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = str(sock.getsockname()[1])
    cmd = [exe, '--port', port, '--frontend', ROOT/'frontend', '--projects', temp/'service-projects']
    with subprocess.Popen(cmd, cwd=temp, creationflags=subprocess.CREATE_NO_WINDOW) as child:
        try:
            for _ in range(60):
                if child.poll() is not None:
                    raise RuntimeError('测试服务提前退出')
                try:
                    with urlopen(f'http://127.0.0.1:{port}/api/health', timeout=1) as r:
                        if json.load(r).get('ok'):
                            break
                except OSError:
                    time.sleep(.16)
            else:
                raise RuntimeError('测试服务未能就绪')
            subprocess.run(['node', 'tools/test_command_zh.mjs', port], cwd=ROOT, check=True, timeout=90)
            subprocess.run([sys.executable, '-B', 'tools/script_roundtrip.py', '--port', port], cwd=ROOT, check=True, timeout=90)
        finally:
            if child.poll() is None:
                child.terminate()
                child.wait(timeout=10)


def check_window(app, temp):
    with socket.socket() as s:
        if not s.connect_ex(('127.0.0.1', 18786)):
            raise RuntimeError('当前另有桌面实例正在使用 18786，未干预。请退出该实例后重试。')
    exe = temp/'摸工坊.exe'
    shutil.copy2(app, exe)
    shutil.copytree(ROOT/'frontend', temp/'frontend')
    cmd1 = [exe, '--self-check']
    check2 = temp/'window-check-2.txt'
    cmd2 = [exe, '--self-check', '--self-check-out', check2]
    flags = dict(cwd=temp, creationflags=subprocess.CREATE_NO_WINDOW)
    p2 = None
    with subprocess.Popen(cmd1, **flags) as p:
        try:
            for _ in range(80):
                time.sleep(.10)
                if p.poll() is not None:
                    break
                with socket.socket() as s:
                    if not s.connect_ex(('127.0.0.1', 18786)):
                        # 验证多开：首个实例仍在运行时拉起第二个独立实例，应分配不同端口并独立就绪。
                        p2 = subprocess.Popen(cmd2, **flags)
                        break
            if p.wait(timeout=45):
                raise RuntimeError('首个桌面实例异常退出')
            if p2 is not None and p2.wait(timeout=45):
                raise RuntimeError('第二个桌面实例异常退出')
        finally:
            for proc in (p2, p):
                if proc is not None and proc.poll() is None:
                    proc.terminate()
                    proc.wait(timeout=10)
    report = (temp/'window-check.txt').read_text('utf-8')
    if not report.startswith('MW_UI_READY | windows=1 | port='):
        raise RuntimeError('单窗自检失败：' + report)
    if not check2.is_file():
        raise RuntimeError('多开自检失败：第二实例未写出 window-check-2.txt')
    report2 = check2.read_text('utf-8')
    if not report2.startswith('MW_UI_READY | windows=1 | port='):
        raise RuntimeError('多开第二实例自检失败：' + report2)
    port1 = report.split('port=')[-1].strip()
    port2 = report2.split('port=')[-1].strip()
    if port1 == port2:
        raise RuntimeError(f'多开端口未隔离：{port1} == {port2}')
    print(f'多开自检通过：实例1={report} | 实例2={report2}')


def copy_bundled_ffmpeg(dest, source, required=False):
    """把内置 FFmpeg（ffmpeg.exe / ffprobe.exe / 许可证）复制到便携目录根。"""
    source = source.resolve()
    copied = []
    for name in ('ffmpeg.exe', 'ffprobe.exe'):
        src = source / name
        if src.is_file():
            shutil.copy2(src, dest / name)
            copied.append(name)
    for lic in ('FFMPEG-LICENSE.txt', 'LICENSE', 'LICENSE.txt'):
        src = source / lic
        if src.is_file():
            shutil.copy2(src, dest / 'FFMPEG-LICENSE.txt')
            copied.append('FFMPEG-LICENSE.txt')
            break
    if 'ffmpeg.exe' not in copied or 'ffprobe.exe' not in copied:
        missing = [n for n in ('ffmpeg.exe', 'ffprobe.exe') if n not in copied]
        if required:
            raise FileNotFoundError(f'内置 FFmpeg 不完整，缺少：{"、".join(missing)}（查找目录 {source}）')
        print('提示：未找到内置 FFmpeg，便携目录将退回系统 PATH：', '、'.join(missing))
    else:
        print('已内置 FFmpeg：', '、'.join(copied))
    return copied


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument('--app', type=Path, default=ROOT/'src-tauri/target/release/moworkshop-app.exe')
    args.add_argument('--server', type=Path, default=ROOT/'target/release/moworkshop-server.exe')
    args.add_argument('--dest', type=Path, default=ROOT/'portable')
    args.add_argument('--ffmpeg-dir', type=Path, default=ROOT/'src-tauri/resources',
                      help='内置 ffmpeg.exe / ffprobe.exe 所在目录')
    args.add_argument('--require-ffmpeg', action='store_true',
                      help='缺少内置 FFmpeg 时直接失败（云端发布包使用）')
    o = args.parse_args()
    dest = o.dest.resolve()
    if dest.exists():
        raise FileExistsError(f'不覆盖现有目录：{dest}')
    if not o.app.is_file() or not o.server.is_file():
        raise FileNotFoundError('请指定现有桌面宿主与服务文件。')
    tmp_root = (ROOT/'.build-tmp').resolve()
    if tmp_root.parent != ROOT:
        raise RuntimeError('自检目录应位于工作区内')
    temp = tmp_root/('window-ci-' + uuid.uuid4().hex)
    temp.mkdir(parents=True)
    try:
        check_service(o.server.resolve(), temp)
        check_window(o.app.resolve(), temp)
    finally:
        # 仅清除本次创建的随机自检目录，绝不使用传入的成品路径做清理目标。
        if temp.resolve() == temp and temp.parent == tmp_root and temp.name.startswith('window-ci-'):
            for n in range(12):
                try:
                    shutil.rmtree(temp)
                    break
                except OSError:
                    if n == 11:
                        raise
                    time.sleep(.4)
    dest.mkdir(parents=True)
    (dest/'projects').mkdir()
    (dest/'projects/说明.txt').write_text('这里存放本机工程和导入素材。备份工程时请一并备份此目录。', 'utf-8-sig')
    (dest/'先读我.txt').write_text('请解压整个目录，再双击「摸工坊.exe」。不要单独启动服务。需要系统有 WebView2 运行时。\n'
        '设置 → 外观 → 暗房 · 剪辑台：深浅色可切换。旧设置会保留，首次使用默认深色。\n'
        '创作起点 → 从稿件新建：读入 UTF-8 文字，预览分集、生成新工程、选集打开。下次点工程名 → 多集工程。外部模板链接原图，不复制。\n'
        '想看两人对碰？在创作起点打开练习稿，换两张立绘，播放预览，保存模板。\n'
        '打开工程：点左上角工程名 → 打开工程文件，摸工坊 .emprojects 与回声工坊 .rgpj 都支持；也可把工程文件直接拖进窗口，确认后自动识别打开。\n'
        '运行日志：设置 → 关于 → 运行日志与导出日志，或 Ctrl+Shift+P 搜索；日志保存在 projects/.moworkshop/logs/，可一键复制日志或导出诊断日志。\n'
        '普通、专业、AVG、演出台共用一份剧本。新演出先在草稿里试，应用后才进入剧本。\n'
        '剧本只带指令，不带本机媒体文件。跨电脑交付请选择工程包，并检查离线彩排。\n'
        '设置 → 回声偏好：可预览并迁移 15 项本机设置，不会迁移路径或云授权。\n'
        '导出 → 视频：可多选剧本批量导出整集或选段 MP4、原视频+黑白蒙版双导出、Alpha 蒙版、单帧 PNG、音频与 10 秒快速录制；可选回声原生或 Voukoder 风格专业编码，可勾选 GPU 高速渲染，导出路径默认工程项目本目录并可自定义。每个剧本自动放入独立子文件夹，文件名为「项目名-剧本名-年月日-时分秒」。已内置 FFmpeg（同目录 ffmpeg.exe / ffprobe.exe），默认直接调用；离线出片另需系统自带的 Edge / Chrome。\n'
        '成片默认保存在工程项目本目录下的「项目名-剧本名-时间」子文件夹（可在导出面板自定义根目录）。只混入实际音频，不录系统朗读。请勿在导出中退出应用。\n'
        '专业 → 场景：插入骰子检定、血量变化，右侧填数值。用检定与血量轨或搜索定位。\n'
        '素材缺失：普通模式左侧文件夹「找回素材」，也可按 Ctrl+Shift+P 搜索。每行粘贴一个目录；重名手选，预览后确认。\n'
        '普通模式 → 角色配置 → 总表：拖动框选、Shift 连选，先预览再批改。Ctrl+Z 撤销。\n'
        '演出台 → 图层时间轴 → 角色避让：按出场站位分开角色。交叉、对碰时可切换为自由叠放。\n'
        '普通模式在素材分类底部选「多选导入」，右键素材类型也能批量新增。\n'
        '回声不认识的指令会在回声版变成标记注释。请保留注释，以便重新导入。', 'utf-8-sig')
    shutil.copy2(o.app, dest/'摸工坊.exe')
    shutil.copy2(o.server.with_name('moworkshop.exe'),dest/'moworkshop.exe')
    shutil.copy2(o.server, dest/'moworkshop-server.exe')
    shutil.copytree(ROOT/'frontend', dest/'frontend')
    copy_bundled_ffmpeg(dest, o.ffmpeg_dir, required=o.require_ffmpeg)
    print('单窗便携目录：', dest)


if __name__ == '__main__':
    main()
