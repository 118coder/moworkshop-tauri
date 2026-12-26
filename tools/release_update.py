#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""构建后发布 GitHub Release + 更新清单（供客户端检查更新）。

流程：
  1. 读 src-tauri/tauri.conf.json 的版本号（如 0.0.1）
  2. 把绿色版（portable exe + frontend）打成 zip
  3. 计算各资产 sha256，生成 update-manifest.json
  4. 通过 GitHub API 创建/更新 tag=v{version} 的 Release，上传/覆盖全部资产

用法：
  GITHUB_TOKEN=xxx python -B tools/release_update.py --artifacts-dir artifacts
环境变量 GITHUB_TOKEN 必填（CI 里由 actions 提供）。
"""
import argparse
import hashlib
import json
import os
import sys
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path

# Windows CI 控制台默认 cp1252，print 中文会抛 charmap 编码错误。
try:
    sys.stdout.reconfigure(encoding='utf-8')
    sys.stderr.reconfigure(encoding='utf-8')
except Exception:
    pass

REPO = '118coder/moworkshop-tauri'
API = 'https://api.github.com'
UPLOADS = 'https://uploads.github.com'


def api(path, token, method='GET', body=None, raw=False, content_type='application/json'):
    data = None
    if body is not None:
        data = body if raw else json.dumps(body).encode('utf-8')
    req = urllib.request.Request(API + path, data=data, method=method, headers={
        'Authorization': 'token ' + token,
        'Accept': 'application/vnd.github+json',
        'User-Agent': 'moworkshop-release',
        'Content-Type': content_type,
    })
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            payload = r.read()
            return json.loads(payload) if payload else {}
    except urllib.error.HTTPError as e:
        detail = e.read().decode('utf-8', 'ignore')[:500]
        raise RuntimeError(f'HTTP {e.code} {method} {path}: {detail}')


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def package_portable(artifacts: Path, version: str) -> Path:
    """把 artifacts 里的 portable exe + frontend + 内置 FFmpeg 打成绿色版 zip。"""
    exe = artifacts / 'MoWorkshop-portable.exe'
    frontend = artifacts / 'frontend'
    if not exe.is_file():
        raise RuntimeError('缺少 MoWorkshop-portable.exe')
    if not frontend.is_dir():
        raise RuntimeError('缺少 frontend 目录')
    tools = [artifacts / name for name in ('ffmpeg.exe', 'ffprobe.exe')]
    missing = [p.name for p in tools if not p.is_file()]
    if missing:
        raise RuntimeError('绿色版缺少内置 FFmpeg：' + '、'.join(missing))
    license_file = artifacts / 'FFMPEG-LICENSE.txt'
    zpath = artifacts / f'MoWorkshop-{version}-portable.zip'
    with zipfile.ZipFile(zpath, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as z:
        z.write(exe, 'MoWorkshop-portable.exe')
        for p in tools:
            z.write(p, p.name)
        if license_file.is_file():
            z.write(license_file, license_file.name)
        for p in sorted(frontend.rglob('*')):
            if p.is_file():
                z.write(p, 'frontend/' + p.relative_to(frontend).as_posix())
    return zpath


def ensure_release(tag: str, version: str, token: str) -> dict:
    """标签存在则复用，否则创建。"""
    try:
        return api(f'/repos/{REPO}/releases/tags/{tag}', token)
    except RuntimeError:
        pass
    return api(f'/repos/{REPO}/releases', token, 'POST', {
        'tag_name': tag,
        'name': f'摸工坊 {version}',
        'body': f'摸工坊 {version} 自动发行包。\n\n- 绿色版：下载 portable zip，解压后双击运行\n- 安装包：MSI / NSIS 任选',
        'draft': False,
        'prerelease': False,
    })


def upload_asset(release_id: int, path: Path, token: str) -> dict:
    """同名资产先删再传，保证覆盖为最新构建。"""
    assets = api(f'/repos/{REPO}/releases/{release_id}/assets', token)
    for a in assets:
        if a.get('name') == path.name:
            api(f'/repos/{REPO}/releases/assets/{a["id"]}', token, 'DELETE')
    url = f'{UPLOADS}/repos/{REPO}/releases/{release_id}/assets?name={urllib.parse.quote(path.name)}'
    req = urllib.request.Request(url, data=path.read_bytes(), method='POST', headers={
        'Authorization': 'token ' + token,
        'Accept': 'application/vnd.github+json',
        'User-Agent': 'moworkshop-release',
        'Content-Type': 'application/octet-stream',
    })
    with urllib.request.urlopen(req, timeout=300) as r:
        return json.loads(r.read())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--artifacts-dir', required=True)
    ap.add_argument('--conf', default='src-tauri/tauri.conf.json')
    ap.add_argument('--notes', default='')
    args = ap.parse_args()

    token = os.environ.get('GITHUB_TOKEN', '').strip()
    if not token:
        print('[FAIL] GITHUB_TOKEN 未设置', file=sys.stderr)
        return 1

    version = json.loads(Path(args.conf).read_text(encoding='utf-8'))['version']
    artifacts = Path(args.artifacts_dir)
    tag = 'v' + version

    # 1) 绿色版 zip
    portable = package_portable(artifacts, version)

    # 2) 安装包资产：MSI + NSIS exe（取构建产物里现有的）
    installers = [p for p in sorted(artifacts.glob('*.msi'))] + [p for p in sorted(artifacts.glob('*-setup.exe'))]
    single = artifacts / 'MoWorkshop-single-file.exe'
    # 客户端 installer 用 NSIS exe（静默 /S）；msi 也一并发供手动下载
    manifest_assets = [{
        'kind': 'portable',
        'name': portable.name,
        'url': f'https://github.com/{REPO}/releases/download/{tag}/{portable.name}',
        'sha256': sha256(portable),
        'size': portable.stat().st_size,
    }]
    for p in installers:
        kind = 'installer' if p.suffix.lower() == '.exe' else 'msi'
        manifest_assets.append({
            'kind': kind,
            'name': p.name,
            'url': f'https://github.com/{REPO}/releases/download/{tag}/{p.name}',
            'sha256': sha256(p),
            'size': p.stat().st_size,
        })

    if single.is_file():
        manifest_assets.append({
            'kind': 'single',
            'name': single.name,
            'url': f'https://github.com/{REPO}/releases/download/{tag}/{single.name}',
            'sha256': sha256(single),
            'size': single.stat().st_size,
        })

    manifest = {'version': version, 'notes': args.notes, 'assets': manifest_assets}
    mpath = artifacts / 'update-manifest.json'
    mpath.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print('清单：', json.dumps({k: manifest[k] for k in ('version', 'notes')}, ensure_ascii=False))
    for a in manifest_assets:
        print('  ', a['kind'], a['name'], a['size'], 'B')

    # 3) 发布 Release 并上传
    release = ensure_release(tag, version, token)
    rid = release['id']
    uploads = [portable] + installers + ([single] if single.is_file() else []) + [mpath]
    for p in uploads:
        asset = upload_asset(rid, p, token)
        print('已上传:', asset.get('name'))
    print(f'[OK] 发行包已发布: {release.get("html_url", "")}')
    return 0


if __name__ == '__main__':
    try:
        sys.exit(main())
    except Exception as e:
        print(f'[FAIL] {e}', file=sys.stderr)
        sys.exit(1)
