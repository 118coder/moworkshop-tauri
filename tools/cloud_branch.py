"""晴窗 Windows 云构建。默认只在本机列出范围；显式 --publish 才用已登录的 GitHub 凭据建新分支。
不接受口令参数，不读 .git/config、原工程、试映文案、参考图、交接文档、旧同步脚本或项目存档，不写当前工作树。
令牌只从环境变量 GITHUB_TOKEN/GH_TOKEN 或 git credential fill 进程内取得，不打印、不落盘。
维护技能包（skills/**/*.md）与仓库文档（docs/**/*.md、README）随源码进同一棵树；--only 可只补传其中一部分。
"""
import argparse
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone

ROOT = Path(__file__).resolve().parents[1]
REPO = '118coder/moworkshop-tauri'
BASE = 'tauri2'
FILES = '''Cargo.toml Cargo.lock .gitignore README.md .github/workflows/codex-windows.yml .github/workflows/ci.yml .github/workflows/build-tauri.yml
src-tauri/Cargo.toml src-tauri/Cargo.lock src-tauri/build.rs src-tauri/capabilities/default.json
src-tauri/tauri.conf.json src-tauri/src/main.rs src-tauri/src/updater.rs src-tauri/icons/icon.ico src-tauri/icons/icon-moworkshop.ico src-tauri/resources/README.txt frontend/index.html frontend/assets/impact.webm frontend/assets/moworkshop-rules.wasm frontend/assets/moworkshop-echo-m.svg frontend/assets/moworkshop-echo-m-small.svg frontend/assets/moworkshop-echo-m.png
frontend/assets/echo/icons/save.png frontend/assets/echo/icons/setting.png frontend/assets/echo/icons/template.png frontend/assets/echo/icons/import.png frontend/assets/echo/icons/export.png frontend/assets/echo/icons/close.png frontend/assets/echo/icons/script.png frontend/assets/echo/icons/display.png frontend/assets/echo/icons/project.png frontend/assets/echo/icons/open.png
frontend/js/vendor/.gitattributes frontend/js/vendor/spine-runtimes.json frontend/assets/Spine-LICENSE.txt frontend/assets/PurismCore-LICENSE.txt frontend/assets/Lucide-LICENSE.txt tools/ci_windows.py tools/fetch_ffmpeg.py tools/test_ffmpeg_bundle.py tools/release_update.py tools/test_command_zh.mjs tools/script_roundtrip.py
crates/kernel/tests/snippets_context.rs tools/build_rules.py tools/test_kernel_rules.mjs tools/rules_harness.mjs tools/test_richtext_rules_ui.py tools/test_coordinate_contract.mjs tools/test_scene_roundtrip.mjs tools/test_scene_flip.mjs tools/test_stage_coordinates.py tools/test_bubble_echo_parity.py tools/fixtures/ascent-test.ttf tools/fixtures/easing_contract.json tests/frontend/test_frontend_domain.mjs frontend/movie.html tools/contract_review.py tools/test_scene_ui.py tools/test_movie.py tools/test_editor_enhancements.py tools/test_editor_ux.py tools/test_echo_layer_order.py tools/release_paths.py tools/test_release_paths.py tools/sync_skill.py tools/README.md tools/check.py tools/test_editor_fixes.py tools/test_system_containers.py tools/test_editor_polish.py tools/test_editor_scroll_gap.py tools/test_editor_round8.py tools/test_editor_round9.py tools/test_editor_round10.py tools/test_round30.py tools/test_round31.py tools/test_round34.py tools/test_fixed_preview.py tools/test_echo_scale_and_ipw.py tools/test_long_text_ui.py tools/test_media_kind_badges.py tools/test_gif_continuous.py tools/test_spine.py tools/test_spine_compat.py tools/test_editor_round11.py tools/test_editor_round12.py tools/test_editor_round13.py tools/test_editor_round14.py tools/test_editor_round15.py tools/test_editor_round16.py tools/test_editor_round17.py tools/test_round45_ui_ae.py tools/test_round46_ui_interactive.py tools/test_round47_stage_ae.py tools/test_round56_stage_ae_cleanup.py tools/test_round57_stage_ae.py tools/test_round58_stage_home.py tools/test_round60_stage_ae_complete.py tools/test_demo020_smoke.py tools/test_round62_stage_station_ae_entry.py
tools/cloud_branch.py tools/cloud_regression.py tools/test_smart.py tools/test_preview_realtime.py tools/ui_skin/ui_live.mjs tools/ui_skin/ui_a11y.py tools/ui_skin/skin_lint.py tools/test_stage_editing.py tools/test_free_workspace.py tools/test_drag_gpu.py tools/test_workspace_views.py tools/test_parity_text_prefs.py tools/test_headless.py tools/test_relink.py tools/test_dubbing.py tools/ui_skin/ui_audit.py tools/ui_skin/skin_registry.py'''.split()
# 原创示例立绘与品牌图标一并校验上传；旧第三方立绘列入 REMOVED 从远端基线树删除。
PORTRAITS = ['frontend/assets/portraits/'+k+'.png' for k in
             'bai-angry bai-happy bai-normal bai-relieved bai-scared bai-think hei-angry hei-cold hei-happy hei-normal hei-scared hei-think'.split()]
OLD_PORTRAITS = {'frontend/assets/portraits/'+k+'.png' for k in
                 'cui-angry cui-cold cui-happy cui-normal cui-think liu-angry liu-normal liu-relieved'.split()}
FILES = FILES + PORTRAITS
BUILTIN = ['src-tauri/icons/icon.ico']
TEXT_SUFFIXES = {'.rs', '.toml', '.md', '.txt', '.js', '.mjs', '.css', '.html', '.json', '.svg', '.yml', '.yaml'}
BINARY = {'tools/fixtures/ascent-test.ttf', 'frontend/assets/impact.webm', 'frontend/assets/moworkshop-rules.wasm', 'src-tauri/icons/icon.ico', 'src-tauri/icons/icon-moworkshop.ico', 'frontend/assets/moworkshop-echo-m.png', 'frontend/assets/echo/icons/save.png', 'frontend/assets/echo/icons/setting.png', 'frontend/assets/echo/icons/template.png', 'frontend/assets/echo/icons/import.png', 'frontend/assets/echo/icons/export.png', 'frontend/assets/echo/icons/close.png', 'frontend/assets/echo/icons/script.png', 'frontend/assets/echo/icons/display.png', 'frontend/assets/echo/icons/project.png', 'frontend/assets/echo/icons/open.png'} | set(PORTRAITS)
# 明确退役并需从远端基线树删除的旧文件（仅在 publish 时对 base_tree 中仍存在的项发 sha=null）
REMOVED = {'frontend/js/dubbing.js'} | OLD_PORTRAITS
_token = None


def source_files(only=None):
    paths = {ROOT/k for k in FILES}
    for crate in ('kernel', 'server', 'desktop', 'cli', 'rules-wasm'):
        path = ROOT/'crates'/crate
        paths.add(path/'Cargo.toml')
        paths.update((path/'src').rglob('*.rs'))
    for folder, allowed in [('js', {'.js'}), ('css', {'.css'}), ('skins', {'.js', '.json', '.css', '.svg'})]:
        paths.update(p for p in (ROOT/'frontend'/folder).rglob('*') if p.suffix in allowed)
    # 维护技能包和仓库文档只收 Markdown：技能正文与它指向的模块文档必须和源码同一棵树，
    # 否则云端只剩 tools/sync_skill.py 而没有可同步的 skills/。交接文档、截图、参考素材仍不进候选。
    for folder in ('skills', 'docs'):
        paths.update(p for p in (ROOT/folder).rglob('*.md') if p.is_file())
    files = {}
    for p in sorted(paths):
        k = p.relative_to(ROOT).as_posix()
        if p != p.resolve() or not p.is_file() or (k != 'frontend/js/vendor/.gitattributes' and any(i.startswith('.') and i not in ('.github', '.gitignore') for i in p.relative_to(ROOT).parts)):
            raise ValueError('拒绝链接、隐藏文件或未找到：'+k)
        data = p.read_bytes()
        if k in ('crates/kernel/src/rgpj.rs', 'crates/kernel/src/features/rgpj/tests.rs'):
            # 只替换 cfg(test) 下本机对拍数据的路径；云端根本不带私人用例。
            text = data.decode('utf-8')
            text = re.sub(r'(?m)^(\s*)const PROJ: &str = "[^"\r\n]+";',
                          r'\1const PROJ: &str = "../../private-fixtures/echo";', text)
            data = text.encode('utf-8')
        if k not in BINARY and not k.startswith(('frontend/js/vendor/spine-webgl', 'frontend/js/vendor/purismcore')) and (k == '.gitignore' or p.suffix.lower() in TEXT_SUFFIXES or p.suffix.lower() in {'.lock'}):
            # 统一以 LF 提交，避免仅换行不同的文件被当成改动；本地工作树保持原样。
            data = data.replace(b'\r\n', b'\n')
        if len(data) > 4_000_000:
            raise ValueError('文件过大，请单独复核：'+k)
        files[k] = data
    if only:
        # 补传：只保留命中前缀的文件，避免把工作树里其他未完成改动一并带上。
        keys = tuple(o.rstrip('/') for o in only)
        files = {k: v for k, v in files.items() if any(k == x or k.startswith(x + '/') for x in keys)}
        if not files:
            raise ValueError('--only 没有匹配到任何候选文件：' + ' '.join(only))
    return files


def blob_id(data):
    return hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest()


def _credential():
    global _token
    if _token:
        return _token
    for name in ('GITHUB_TOKEN', 'GH_TOKEN', 'GITHUB_API_TOKEN'):
        if os.environ.get(name):
            _token = os.environ[name]
            return _token
    p = subprocess.run(['git', 'credential', 'fill'],
                       input=('url=https://118coder@github.com/'+REPO+'.git\n\n').encode(),
                       stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=30, cwd=ROOT)
    if p.returncode == 0:
        vals = dict(line.split('=', 1) for line in p.stdout.decode('utf-8', 'ignore').splitlines() if '=' in line)
        if vals.get('password'):
            _token = vals['password']
            return _token
    raise SystemExit('缺少 GitHub 授权：请设置 GITHUB_TOKEN/GH_TOKEN，或先登录 Git 凭据管理器。')


def api(path, body=None):
    data = None if body is None else json.dumps(body, ensure_ascii=False).encode('utf-8')
    headers = {'Accept': 'application/vnd.github+json', 'Authorization': 'Bearer '+_credential(),
               'User-Agent': 'moworkshop-build'}
    if data is not None:
        headers['Content-Type'] = 'application/json'
    req = urllib.request.Request('https://api.github.com/repos/'+REPO+'/'+path, data=data, headers=headers,
                                method='POST' if data is not None else 'GET')
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            raw = r.read()
            return json.loads(raw.decode('utf-8')) if raw else None
    except urllib.error.HTTPError as e:
        detail = e.read().decode('utf-8', 'ignore')[:240]
        raise SystemExit(f'GitHub API 请求失败：{path.split("?")[0]} HTTP {e.code} {detail}')
    except OSError as e:
        raise SystemExit(f'GitHub API 网络失败：{path.split("?")[0]} {type(e).__name__}')


def publish(files, digest, message, branch_prefix='codex/daybreak-'):
    if not re.fullmatch(r'[A-Za-z0-9._/-]*', branch_prefix):
        raise ValueError('分支名前缀只能含字母、数字、. _ - /：'+branch_prefix)
    base = api('git/ref/heads/'+BASE)['object']['sha']
    tree = api('git/commits/'+base)['tree']['sha']
    listing = api('git/trees/'+tree+'?recursive=1')
    if listing.get('truncated'):
        raise SystemExit('基线目录不全，取消。')
    remote = {e['path']: e['sha'] for e in listing['tree'] if e['type'] == 'blob'}
    if not set(BUILTIN) <= remote.keys():
        raise SystemExit('远端基线缺少既有的演示图或图标，未上传任何内容。')
    changed = {k: d for k, d in files.items() if blob_id(d) != remote.get(k)}
    to_remove = sorted(k for k in REMOVED if k in remote and k not in files)
    if not changed and not to_remove:
        raise SystemExit('远端基线已经相同，无需创建分支。')
    # 文字放入同一棵 Git 树。二进制只允许程序内置的原创演示片段、规则包与品牌图标。
    entries = []
    for k in to_remove:
        entries.append({'path': k, 'mode': '100644', 'type': 'blob', 'sha': None})
    for k, data in changed.items():
        node = {'path': k, 'mode': '100644', 'type': 'blob'}
        if k in BINARY:
            sha = api('git/blobs', {'encoding': 'base64', 'content': base64.b64encode(data).decode()})['sha']
            if sha != blob_id(data):
                raise SystemExit('内置二进制校验失败，未建分支。')
            node['sha'] = sha
        elif k.endswith('.ico'):
            raise SystemExit('未允许的二进制文件：'+k)
        else:
            node['content'] = data.decode('utf-8')
        entries.append(node)
    tree_now = tree
    for i in range(0, len(entries), 20):
        tree_now = api('git/trees', {'base_tree': tree_now, 'tree': entries[i:i+20]})['sha']
    check = {e['path']: e['sha'] for e in api('git/trees/'+tree_now+'?recursive=1')['tree']}
    if not all(check.get(k) == blob_id(v) for k, v in files.items()) or any(k in check for k in to_remove):
        raise SystemExit('远端文件逐项校验失败，未建分支。')
    commit = api('git/commits', {'message': message, 'tree': tree_now, 'parents': [base]})
    branch = branch_prefix+datetime.now(timezone.utc).strftime('%Y%m%d-%H%M%S')+'-'+digest[:7]
    # 只创建新引用；绝不修改已有分支、强推或自动合并。
    ref = api('git/refs', {'ref': 'refs/heads/'+branch, 'sha': commit['sha']})
    print(ref['ref'], ref['object']['sha'])
    print('https://github.com/'+REPO+'/actions?query=branch%3A'+branch)


def main():
    arg = argparse.ArgumentParser(description=__doc__)
    arg.add_argument('--publish', action='store_true', help='已有 GitHub 授权后才可创建远程新分支')
    arg.add_argument('--list', action='store_true', help='列出全部候选路径')
    arg.add_argument('--message', default='摸工坊：同步工作树源码', help='新分支上的提交说明')
    arg.add_argument('--only', action='append', default=[], metavar='前缀',
                     help='只发布这些文件或目录前缀（可重复）；补传时避免带上工作树里其他未完成改动')
    arg.add_argument('--branch-prefix', default='codex/daybreak-',
                     help='新分支名前缀；codex/** 会触发云端全量构建，纯文档补传可用 docs/')
    opts = arg.parse_args()
    files = source_files(opts.only or None)
    digest = hashlib.sha256(''.join(k+':'+blob_id(d)+'\n' for k, d in files.items()).encode()).hexdigest()
    print(f'候选文件 {len(files)}，{sum(len(b) for b in files.values())} 字节，指纹 {digest}')
    if opts.list:
        for k in files:
            print(k)
    if not opts.publish:
        print('仅预检；未发起网络请求，未创建提交或分支。')
        return
    publish(files, digest, opts.message, opts.branch_prefix)


if __name__ == '__main__':
    main()
