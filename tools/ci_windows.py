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
    cmd = [exe, '--self-check']
    flags = dict(cwd=temp, creationflags=subprocess.CREATE_NO_WINDOW)
    with subprocess.Popen(cmd, **flags) as p:
        try:
            for _ in range(60):
                time.sleep(.10)
                if p.poll() is not None:
                    break
                with socket.socket() as s:
                    if not s.connect_ex(('127.0.0.1', 18786)):
                        subprocess.run(cmd, **flags, timeout=18, check=True)
                        print('第二实例已退出。')
                        break
            if p.wait(timeout=45):
                raise RuntimeError('桌面程序异常退出')
        finally:
            if p.poll() is None:
                p.terminate()
                p.wait(timeout=10)
    report = (temp/'window-check.txt').read_text('utf-8')
    if not report.startswith('MW_UI_READY | windows=1 | port='):
        raise RuntimeError('单窗自检失败：' + report)
    print(report)


def main():
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument('--app', type=Path, default=ROOT/'src-tauri/target/release/moworkshop-app.exe')
    args.add_argument('--server', type=Path, default=ROOT/'target/release/moworkshop-server.exe')
    args.add_argument('--dest', type=Path, default=ROOT/'portable')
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
        '打开回声工程：点左上角工程名，打开 .rgpj，粘贴工程完整路径后按回车，点剧集名。\n'
        '普通、专业、AVG、演出台共用一份剧本。新演出先在草稿里试，应用后才进入剧本。\n'
        '剧本只带指令，不带本机媒体文件。跨电脑交付请选择工程包，并检查离线彩排。\n'
        '设置 → 回声偏好：可预览并迁移 15 项本机设置，不会迁移路径或云授权。\n'
        '导出 → 视频：整集或选段 MP4、单帧 PNG、10 秒快速录制。离线出片需本地 Edge / Chrome，MP4 另需 FFmpeg。\n'
        '成片保存在工程库的「成片」文件夹。只混入实际音频，不录系统朗读。请勿在导出中退出应用。\n'
        '专业 → 场景：插入骰子检定、血量变化，右侧填数值。用检定与血量轨或搜索定位。\n'
        '设置 → 播放 → 配音台：先选句生成 WAV，再试听和回填。原声与整集禁读受保护。\n'
        '素材缺失：普通模式左侧文件夹「找回素材」，也可按 Ctrl+K 搜索。每行粘贴一个目录；重名手选，预览后确认。\n'
        '普通模式 → 角色配置 → 总表：拖动框选、Shift 连选，先预览再批改。Ctrl+Z 撤销。\n'
        '演出台 → 图层时间轴 → 角色避让：按出场站位分开角色。交叉、对碰时可切换为自由叠放。\n'
        '普通模式在素材分类底部选「多选导入」，右键素材类型也能批量新增。\n'
        '回声不认识的指令会在回声版变成标记注释。请保留注释，以便重新导入。', 'utf-8-sig')
    shutil.copy2(o.app, dest/'摸工坊.exe')
    shutil.copy2(o.server.with_name('moworkshop.exe'),dest/'moworkshop.exe')
    shutil.copy2(o.server, dest/'moworkshop-server.exe')
    shutil.copytree(ROOT/'frontend', dest/'frontend')
    print('单窗便携目录：', dest)


if __name__ == '__main__':
    main()
