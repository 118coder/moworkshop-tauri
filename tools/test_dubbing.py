"""Local integration, no browser, server or network. Needs Windows Chinese or English speech."""
import array
import gzip
import json
import struct
from pathlib import Path
import subprocess
import sys
import tempfile
import wave

exe = Path(sys.argv[1]).resolve()
base = Path(__file__).resolve().parents[1] / '.build-tmp'
base.mkdir(exist_ok=True)


def run(*args, cwd, stdin=''):
    res = subprocess.run([exe, *args], input=stdin, capture_output=True, encoding='utf8', timeout=90, cwd=cwd)
    assert res.returncode == 0, res.stderr
    return res.stdout


def verify(tmp):
    def cli(*args, stdin=''):
        return run(*args, cwd=tmp, stdin=stdin)
    info = json.loads(cli('call', 'voices'))
    assert info['available'], info['reason']
    voice = next((v for v in info['voices'] if v['language'].startswith('zh')), info['voices'][0])
    zh = voice['language'].startswith('zh')
    sample = '下一站，星光广场。' if zh else 'The next stop is the town square.'
    raw = '[甲.笑,乙]:[b]测试[/b]<w2w=3>{门铃;8}{*'+sample+'}{雨声;22}'
    script = raw+'\r\n[乙]:结束。\r\n'
    doc = dict(rgl=script, chars='Name\tSubtype\tVoice\tSpeechRate\tPitchRate\n甲\t笑\tSystem::'+voice['name']+'\t-50\t10\n乙\tdefault\tNA\t0\t0')
    source = tmp / '内存测试.json'
    source.write_bytes(json.dumps(doc).encode())
    revision = json.loads(cli('state', source))['revision']
    def call(i, method, **kw):
        return json.dumps(dict(jsonrpc='2.0', id=i, method='tools/call', params=dict(name='moworkshop_'+method, arguments=kw)))
    requests = [call(1,'voice_plan'),call(2,'synthesize',line=1,apply=True,generate=True,ifRevision=revision),
                call(3,'synthesize',line=1,apply=True,generate=True),call(4,'get_project'),call(5,'compile'),
                call(6,'save_project',name='配音副本'),call(7,'synthesize',line=2,generate=True,voice='无此音源'),
                call(8,'synthesize',line=2,generate=True,ifRevision=revision),call(9,'synthesize',line=2,generate=True,doc={'rgl':'# [本集不自动朗读]\n[甲]:不能生成。'})]
    rows = [json.loads(r)['result'] for r in cli('mcp','--project',source,'--projects','库',stdin='\n'.join(requests)+'\n').splitlines()]
    assert len(rows)==len(requests)
    result = rows[1];assert not result['isError'],result
    take = result['structuredContent']
    assert take['generated'] and take['applied'] and take['text']==sample and take['rate']==.9 and take['pitch']==1.1
    path = Path(take['path']); assert path.is_relative_to(tmp) and len(list(tmp.rglob('*.wav')))==1
    with wave.open(str(path),'rb') as wav:
        secs = wav.getnframes()/wav.getframerate()
        samples = array.array('h',wav.readframes(wav.getnframes()))
        assert wav.getsampwidth()==2 and max(map(abs,samples))>500 and .2<secs<=take['seconds']<secs+.0011
        print('PCM', wav.getframerate(), 'Hz;', len(samples),'samples;',round(secs,3),'seconds; peak',max(map(abs,samples)))
    out = rows[3]['structuredContent']['doc']['rgl']
    assert out == script.replace('{*'+sample+'}',"{'"+take['path']+"';*"+str(take['seconds']).removesuffix('.0')+'}')
    assert rows[2]['_meta']['code']==rows[6]['_meta']['code']==rows[8]['_meta']['code']=='E_VOICE'
    assert rows[7]['_meta']['code']=='E_CONFLICT' and rows[5]['structuredContent']['ok']
    assert rows[4]['structuredContent']['timeline']['segments'][0]['frames']>=int(secs*30)
    assert json.loads(cli('call','get_script','--project',tmp/'库'/'配音副本.emprojects'))['text']==out
    import zlib
    raw=(tmp/'库'/'配音副本.emprojects').read_bytes()
    assert raw.startswith(b'EMPROJ3\n')
    flags,hlen,hcrc,pcrc,rlen=struct.unpack('<IIIIQ',raw[8:32])
    hdr=raw[32:32+hlen];body=raw[32+hlen:]
    assert (zlib.crc32(hdr)&0xffffffff)==hcrc and (zlib.crc32(body)&0xffffffff)==pcrc
    data_raw=gzip.decompress(body) if (flags&1) else body
    assert len(data_raw)==rlen
    assert json.loads(data_raw.decode('utf8'))['doc']['rgl']==out
    assert not (tmp/'库'/'配音副本').exists(), '单文件工程不应再生成同名文件夹'
    assert json.loads(source.read_bytes()) == doc
    print('Windows',voice['language'],'real voice, specified speech, timing, effects, CRLF, save/reopen, duplicate, unknown voice, conflict and quiet guards: OK')


for _ in range(2):
    with tempfile.TemporaryDirectory(dir=base,prefix='offline-voice-') as temp:
        verify(Path(temp))
