"""Only test backups/writes on an ephemeral server sample, never an input project."""
from pathlib import Path
import json, socket, subprocess, tempfile, time, sys
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

root = Path(__file__).resolve().parents[1]
app = Path(sys.argv[1]).resolve()
base = root / '.build-tmp'
base.mkdir(exist_ok=True)
with socket.socket() as sock:
    sock.bind(('127.0.0.1', 0))
    port = str(sock.getsockname()[1])


def api(route, **payload):
    data = json.dumps(payload).encode() if payload else None
    req = Request('http://127.0.0.1:' + port + '/api/' + route, data, {'Content-Type': 'application/json'})
    with urlopen(req, timeout=10) as r:
        value = json.load(r)
    assert value.get('ok'), route
    return value


with tempfile.TemporaryDirectory(dir=base, prefix='rgpj-copy-') as temp:
    path = Path(temp) / '留白 测试.rgpj'
    for boot in (False, True):
        args = [app / 'moworkshop-server.exe', '--port', port, '--projects', temp, '--frontend', app / 'frontend']
        if boot:
            args.extend(['--open', path])
        with subprocess.Popen(args, cwd=temp, stdout=subprocess.DEVNULL, creationflags=subprocess.CREATE_NO_WINDOW) as server:
            try:
                for _ in range(80):
                    try:
                        api('health')
                        break
                    except URLError:
                        time.sleep(.1)
                assert server.poll() is None
                if boot:
                    source = api('bootstrap')['source']
                    assert set(source['episodes']) == {'原集', '新集'} and Path(source['path']) == path
                    print('--open 含空格路径，重启后返回正确来源和两集')
                    continue
                doc = api('sample')['doc']
                doc['rgl'] = '[甲]:这里是原集。'
                before = api('export', doc=doc, format='rgpj', episode='原集')['content'].encode()
                path.write_bytes(before)
                draft = api('rgpj/open', path=str(path), episode='原集')['doc']
                draft['rgl'] = '[甲]:这里是新集。'
                kwargs = dict(path=str(path), doc=draft, episode='新集', createOnly=True)
                saved = api('rgpj/save', **kwargs)
                assert Path(saved['backup']).read_bytes() == before
                after = path.read_bytes()
                assert json.loads(after)['logfile']['原集'] == json.loads(before)['logfile']['原集']
                assert '这里是新集' in api('rgpj/open', path=str(path), episode='新集')['doc']['rgl']
                print('新集落盘、原集不变、备份逐字节相同、重开新集正确')
                try:
                    api('rgpj/save', **kwargs)
                    raise AssertionError('重复创建未被拒绝')
                except HTTPError as err:
                    assert err.code == 409 and json.load(err)['error']['code'] == 'E_EPISODE_EXISTS'
                assert path.read_bytes() == after
                print('同名新增返回 409 E_EPISODE_EXISTS，文件不变')
            finally:
                if server.poll() is None:
                    server.terminate()
                    server.wait(timeout=10)
