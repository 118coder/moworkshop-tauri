"""晴窗 Windows 云构建。默认只在本机列出范围；显式 --publish 才用已登录的 gh 建新分支。
不接受口令参数，不读 .git/config、原工程、试映文案、参考图、旧同步脚本或项目存档，不写当前工作树。
"""
import argparse
import base64
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
from datetime import datetime, timezone

ROOT = Path(__file__).resolve().parents[1]
REPO = '118coder/moworkshop-tauri'
BASE = 'tauri2'
FILES = '''Cargo.toml Cargo.lock .github/workflows/codex-windows.yml
src-tauri/Cargo.toml src-tauri/Cargo.lock src-tauri/build.rs src-tauri/capabilities/default.json
src-tauri/tauri.conf.json src-tauri/src/main.rs frontend/index.html frontend/assets/impact.webm
frontend/assets/Lucide-LICENSE.txt tools/ci_windows.py tools/test_command_zh.mjs tools/script_roundtrip.py
crates/kernel/tests/snippets_context.rs'''.split()
# 原示例图和图标必须已在基线；不把任何用户本机图片当作新增文件上传。
BUILTIN = ['src-tauri/icons/icon.ico'] + ['frontend/assets/portraits/'+k+'.png' for k in
           'cui-angry cui-cold cui-happy cui-normal cui-think liu-angry liu-normal liu-relieved'.split()]


def source_files():
    paths = {ROOT/k for k in FILES}
    for crate in ('kernel', 'server', 'desktop', 'cli'):
        path = ROOT/'crates'/crate
        paths.add(path/'Cargo.toml')
        paths.update((path/'src').glob('*.rs'))
    for folder, allowed in [('js', {'.js'}), ('css', {'.css'}), ('skins', {'.js', '.json', '.css', '.svg'})]:
        paths.update(p for p in (ROOT/'frontend'/folder).rglob('*') if p.suffix in allowed)
    files = {}
    for p in sorted(paths):
        k = p.relative_to(ROOT).as_posix()
        if p != p.resolve() or not p.is_file() or any(i.startswith('.') and i!='.github' for i in p.relative_to(ROOT).parts):
            raise ValueError('拒绝链接、隐藏文件或未找到：'+k)
        data = p.read_bytes()
        if k == 'crates/kernel/src/rgpj.rs':
            # 只替换 cfg(test) 下本机对拍数据的路径；云端根本不带私人用例。
            text = data.decode('utf-8')
            text = re.sub(r'(?m)^    const PROJ: &str = "[^"\r\n]+";',
                          '    const PROJ: &str = "../../private-fixtures/echo";', text)
            data = text.encode('utf-8')
        if len(data)>2_000_000:
            raise ValueError('文件过大，请单独复核：'+k)
        files[k]=data
    return files


def blob_id(data):
    return hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest()


def api(path, body=None):
    cmd = ['gh','api','--hostname','github.com','repos/'+REPO+'/'+path]
    if body is not None:
        cmd += ['--method','POST','--input','-']
    p = subprocess.run(cmd, input=json.dumps(body, ensure_ascii=False).encode('utf-8') if body else None,
                       stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=120)
    if p.returncode:
        raise SystemExit('GitHub API 请求失败：'+path.split('?')[0]+'。请确认 gh 登录、仓库访问与工作流写入授权。')
    return json.loads(p.stdout)


def publish(files, digest):
    if not shutil.which('gh'):
        raise SystemExit('未发现已登录的 GitHub CLI；未上传。请使用 gh auth login 后重试。')
    base=api('git/ref/heads/'+BASE)['object']['sha']
    tree=api('git/commits/'+base)['tree']['sha']
    listing=api('git/trees/'+tree+'?recursive=1')
    if listing.get('truncated'):
        raise SystemExit('基线目录不全，取消。')
    remote={e['path']:e['sha'] for e in listing['tree'] if e['type']=='blob'}
    if not set(BUILTIN)<=remote.keys():
        raise SystemExit('远端基线缺少既有的演示图或图标，未上传任何内容。')
    changed={k:d for k,d in files.items() if blob_id(d)!=remote.get(k)}
    if not changed:
        raise SystemExit('远端基线已经相同，无需创建分支。')
    # 文字放入同一棵 Git 树。二进制只允许程序内置的原创演示片段。
    entries=[]
    for k,data in changed.items():
        node={'path':k,'mode':'100644','type':'blob'}
        if k=='frontend/assets/impact.webm':
            sha=api('git/blobs',{'encoding':'base64','content':base64.b64encode(data).decode()})['sha']
            if sha!=blob_id(data):
                raise SystemExit('内置片段校验失败，未建分支。')
            node['sha']=sha
        else:
            node['content']=data.decode('utf-8')
        entries.append(node)
    new=api('git/trees',{'base_tree':tree,'tree':entries})
    check={e['path']:e['sha'] for e in api('git/trees/'+new['sha']+'?recursive=1')['tree']}
    if not all(check.get(k)==blob_id(v) for k,v in files.items()):
        raise SystemExit('远端文件逐项校验失败，未建分支。')
    commit=api('git/commits',{'message':'晴窗工作台：容器、关键帧、双向剧本与单窗便携构建',
                              'tree':new['sha'],'parents':[base]})
    branch='codex/daybreak-'+datetime.now(timezone.utc).strftime('%Y%m%d-%H%M%S')+'-'+digest[:7]
    # 只创建新引用；绝不修改已有分支、强推或自动合并。
    ref=api('git/refs',{'ref':'refs/heads/'+branch,'sha':commit['sha']})
    print(ref['ref'], ref['object']['sha'])
    print('https://github.com/'+REPO+'/actions?query=branch%3A'+branch)


def main():
    arg=argparse.ArgumentParser(description=__doc__)
    arg.add_argument('--publish',action='store_true',help='已有 GitHub CLI 授权后才可创建远程新分支')
    arg.add_argument('--list',action='store_true',help='列出全部候选路径')
    opts=arg.parse_args()
    files=source_files()
    digest=hashlib.sha256(''.join(k+':'+blob_id(d)+'\n' for k,d in files.items()).encode()).hexdigest()
    print(f'候选文件 {len(files)}，{sum(len(b) for b in files.values())} 字节，指纹 {digest}')
    if opts.list:
        for k in files:print(k)
    if not opts.publish:
        print('仅预检；未发起网络请求，未创建提交或分支。')
        return
    publish(files,digest)


if __name__ == '__main__':main()
