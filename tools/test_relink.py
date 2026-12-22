"""素材找回回归。只在临时目录生成测试工程；无需窗口或联网。参数：CLI 路径。"""
import gzip, json, os, shutil, socket, struct, subprocess as sp, sys, tempfile, time, wave
from pathlib import Path
from urllib.request import Request,urlopen
from urllib.error import HTTPError
root=Path(__file__).resolve().parents[1]
exe=Path(sys.argv[1]).resolve();base=root/'.build-tmp';base.mkdir(exist_ok=True)
front=exe.parent/'frontend'
if not front.is_dir():front=root/'frontend'
img=front/'assets/portraits/liu-normal.png'
def sound(p):
    with wave.open(str(p),'wb') as w:
        w.setparams((1,2,16000,0,'NONE',''));w.writeframes(b'\x10\x20'*16000)
def run(*args,ok=True):
    p=sp.run([exe,*args],cwd=d,capture_output=True,timeout=30)
    assert (not p.returncode)==ok,(args,p.stderr.decode('utf8'))
    return json.loads(p.stdout if ok else p.stderr)
def rpc(i,tool,**args):return {'jsonrpc':'2.0','id':i,'method':'tools/call','params':{'name':'moworkshop_'+tool,'arguments':args}}
def post(action,payload,origin=None):
    req=Request(baseurl+action,json.dumps(payload).encode(),{'Content-Type':'application/json',**({'Origin':origin} if origin else {})});
    try:
        with urlopen(req,timeout=10) as r:return json.load(r)
    except HTTPError as e:return json.load(e)
with tempfile.TemporaryDirectory(dir=base,prefix='relocate-test-') as tmp:
    d=Path(tmp);project=d/'移后工程';src=project/'project.json';a=d/'甲 素材';b=d/'乙 素材';copies=d/'副本';
    for sub in [a/'立绘',b/'角色',project/'声音']:sub.mkdir(parents=True)
    for fn in [a/'立绘'/'笑.PNG',b/'角色'/'笑.png',a/'眼,睛.png',b/'表情=1.png',a/'图标.png',b/'血条.png',a/'只一份.png',a/'不相关.png',project/'在用.png']:shutil.copyfile(img,fn)
    sound(a/'短句.wav');sound(project/'声音/仍在.wav');(b/'字形.ttf').write_bytes(b'font-path-only')
    media='\ufeff# 不改 @/旧/笑.png\r\n主角 = Sprite( \'@/旧/笑.png\', "@/眼,睛.png", mouthpath=\'@/表情=1.png\', scale=1)\r\n\n字 = RichText(fontfile=\'./字形.ttf\',sub_icon=[\'@/图标.png\',\'@/在用.png\'])\n血 = HPLabel(fg_path=\'@/血条.png\',bg_path=None)\n甲 = Background(\'@/一/只一份.png\')\n乙 = Background(\'@/二/只一份.png\')\n底 = Background(filepath=\'black\')\n'
    script="[甲]:正文不要改 @/短句.wav。{'@/短句.wav';*1.0}{'@/声音/仍在.wav';10}\r\n# [乙]:注释{'@/短句.wav'}\r\n[乙]:台词。{*指定发言}\r\n"
    orig={'rgl':script,'media':media,'chars':'Name\tSubtype\tAnimation\r\n甲\tdefault\t主角\r\n乙\t笑\t主角\r\n','portraits':{'甲':{'default':str(project/'旧/笑.png')},'乙':{'笑':'手工映射'}}}
    data=json.dumps(orig,ensure_ascii=False).encode();src.write_bytes(data)
    auth=['--media-root',a,'--media-root',b];dirs=[str(a),str(b)];opts={'directories':dirs}
    def cli(obj,ok=True,extra=()):return run('relink',src,*auth,'--projects',copies,'--args',json.dumps(obj),*extra,ok=ok)
    x=cli({});assert x['checked']==11 and len(x['missing'])==9 and not x['scanned'],x
    plan=cli(opts);assert plan['unique']==6 and plan['conflicts']==3 and plan['complete'] and not copies.exists(),plan
    assert plan['candidates']==cli({'directories':dirs[::-1]})['candidates']
    assert [r['line'] for r in plan['missing'] if r['field']=='sound']==[1]
    assert all(x['status']=='choose' for x in plan['missing'] if x['file']=='只一份.png')
    assert len(plan['candidates']['笑.png'])==2 and '不相关.png' not in plan['candidates']
    print('初检 11 处，9 处脱机；跨目录同名 2 选 1、不同原目录同名仅 1 候选仍要求确认。顺序交换一致。')
    picks=[dict(id=i['id'],path=next(x for x in plan['candidates'][i['group']] if i['group']!='笑.png' or '/乙 素材/' in x)) for i in plan['missing']];rev=plan['revision'];preview=dict(**opts,choices=picks,ifRevision=rev);apply=dict(**preview,apply=True)
    assert not cli(preview)['applied'] and not copies.exists()
    assert 'error' in cli(apply,False)
    assert run('relink',src,'--args',json.dumps(opts),ok=False)['error']['code']=='E_RELINK'
    assert cli(dict(**opts,choices=picks+picks[:1]),False)['error']['code']=='E_RELINK'
    with sp.Popen([exe,'mcp','--project',src,*auth,'--projects',copies],cwd=d,stdin=sp.PIPE,stdout=sp.PIPE,text=True,encoding='utf8') as p:
        def ask(i,tool='relink_media',err='',**args):
            p.stdin.write(json.dumps(rpc(i,tool,**args))+'\n');p.stdin.flush();o=json.loads(p.stdout.readline())['result'];assert o['isError']==bool(err),o
            if err:assert o['_meta']['code']==err,o;return
            return o['structuredContent']
        assert ask(1,**opts)==plan
        ask(2,err='E_CONFLICT',**dict(apply,ifRevision='旧版本'))
        ask(3,err='E_RELINK',**dict(apply,choices=picks[:-1]+[dict(picks[-1],path=str(a/'不相关.png'))]))
        (a/'短句.wav').rename(a/'移走.wav');ask(4,err='E_RELINK',**apply);(a/'移走.wav').rename(a/'短句.wav')
        assert ask(5,'get_project')['doc']['media']==media and ask(6)['revision']==rev
        assert ask(7,**apply)['applied'];changed=ask(8,'get_project')['doc'];assert not ask(9)['missing']
        assert changed['rgl']==script.replace("'@/短句.wav'","'"+(a/'短句.wav').as_posix()+"'",1)
        assert changed['portraits']=={'甲':{'default':(b/'角色/笑.png').as_posix()},'乙':{'笑':'手工映射'}},changed['portraits']
        expected=media
        for row,pick in zip(plan['missing'],picks):
            if row['field']!='sound':expected=expected.replace("'"+row['path']+"'","'"+pick['path']+"'").replace('"'+row['path']+'"','"'+pick['path']+'"')
        assert changed['media']==expected and changed['chars']==orig['chars']
        saved=ask(10,'save_project',name='按版本保存',linkMedia=True);assert not run('relink',saved['path'])['missing']
        assert saved['path'].endswith('按版本保存.emprojects') and Path(saved['path']).is_file() and not Path(saved['path'][:-len('.emprojects')]).exists()
        p.stdin.close();assert p.wait(timeout=20)==0
    print('MCP：未授权目录、未列入候选、版本冲突、重复条目、文件移走均拒绝；整批无半改。保留 BOM、混合换行、引号、星标时长、未选同名文本与手工立绘。')
    cp=cli(apply,extra=['--copy','CLI 另存']);assert not run('relink',cp['copy'])['missing']
    assert cp['copy'].endswith('CLI-另存.emprojects') and Path(cp['copy']).is_file() and not (copies/'CLI-另存').exists()
    import zlib
    raw=Path(cp['copy']).read_bytes();assert raw.startswith(b'EMPROJ3\n')
    flags,hlen,hcrc,pcrc,rlen=struct.unpack('<IIIIQ',raw[8:32])
    hdr=raw[32:32+hlen];body=raw[32+hlen:]
    assert (zlib.crc32(hdr)&0xffffffff)==hcrc and (zlib.crc32(body)&0xffffffff)==pcrc
    data_raw=gzip.decompress(body) if (flags&1) else body
    assert len(data_raw)==rlen
    envelope=json.loads(data_raw.decode('utf8'));assert envelope.get('format')=='emprojects' and envelope.get('version')==3
    reopened={**envelope['project'],**envelope['doc']};assert (project/'声音/仍在.wav').as_posix() in reopened['rgl'] and (project/'在用.png').as_posix() in reopened['media']
    assert cli(apply,False,['--copy','CLI 另存'])['error']['code']=='E_SAVE' and src.read_bytes()==data
    print('CLI 和 MCP 另存重开：新找回的 9 处与原有的 2 处均在线；重复副本被拒绝，源文件逐字节一致。')
    with socket.socket() as sock:sock.bind(('127.0.0.1',0));port=str(sock.getsockname()[1])
    baseurl='http://127.0.0.1:'+port+'/api/'
    with sp.Popen([exe.with_name('moworkshop-server.exe'),'--port',port,'--frontend',front,'--projects',d/'projects'],cwd=d,creationflags=sp.CREATE_NO_WINDOW,stdout=sp.DEVNULL) as server:
        try:
            for _ in range(70):
                try:
                    with urlopen(baseurl+'health',timeout=1) as r:break
                except OSError:time.sleep(.16)
            for n in ['第一份','第二份']:
                folder=d/'projects'/n;folder.mkdir(parents=True);(folder/'project.json').write_bytes(data)
                if n=='第一份':shutil.copy(img,folder/'在用.png')
                from urllib.parse import quote
                with urlopen(baseurl+'project/load?name='+quote(n)) as r:doc=json.load(r)['doc']
                res=post('media/relink',dict(doc=doc,options=opts));assert res['root']==folder.as_posix(),res
                assert any(x['file']=='在用.png' for x in res['missing'])==(n=='第二份')
            assert post('media/relink',dict(doc=doc,options=opts),'https://example.org')['error']['code']=='E_ORIGIN'
            assert post('media/relink',dict(doc=doc,options=dict(apply,ifRevision='stale')))['error']['code']=='E_CONFLICT'
            new=post('media/relink',dict(doc=doc,options=dict(apply,ifRevision=res['revision'])))
            assert new['updated']['media']==expected and new['updated']['rgl']==changed['rgl'],new
            print('HTTP：两个目录连续打开，以第二个工程为准；不同来源和过期版本拒绝；桌面预览提交与无头结果相同。')
            # 真实图片、WebM 和 WAV。字体只验证文件寻址，不模拟解码。
            import zipfile
            shutil.copy(front/'assets/impact.webm',a/'切入.webm')
            for name in ['身体','眼睛','嘴巴','生命','底图','标志','闪光','替身','独立']:
                shutil.copy(img,a/(name+'.png'))
            body={'版本':1,'帧率':30,'图层':[
                {'编号':1,'类型':'角色','名称':'主角','素材':'@/身体.png','差分':[['@/替身.png','@/身体.png']],'关键帧':[[0,100,50,1,0,1,'linear']]},
                {'编号':2,'类型':'文字','素材':'@/身体.png','参数':{'tex':'@/闪光.png','text':'@/身体.png'},'关键帧':[[0,50,50,1,0,1,'linear']]}]}
            raw=json.dumps(body,ensure_ascii=False,separators=(', ', ' : ')).replace('"@/身体.png"','"@\\/身体.png"',1)
            scene='\r\n'.join(['# <fx:video.play>:time=(0,10),src=@/切入.webm',"<bgm>:'@/短句.wav'",'<fx:video.insert>:time=(0,20),src=@/切入.webm','<fx:particle.snow_m>:time=(0,0),tex=@/闪光.png,amount=(2,2)','<compose>:name=片头,time=(0,30),data='+raw,"[甲]:@/身体.png{'@/短句.wav';*1.0}"])
            lib="\ufeff# 不改 '@/身体.png'\r\n主角 = Sprite('@/身体.png',eyepath='@/眼睛.png',mouthpath='@/嘴巴.png')\n血条 = HPLabel(fg_path='@/生命.png',bg_path='@/底图.png')\n行文 = RichText(fontfile='@/字形.ttf',sub_icon=['@/标志.png'])\n旧命名 = Sprite(eye_path='@/眼睛.png',mouth_path='@/嘴巴.png',font_file='@/字形.ttf')"
            stage=dict(doc,media=lib,rgl=scene,overrides={'lines':{'6':{'music':'@/短句.wav'}}},portraits={'甲':{'default':'@/身体.png'},'乙':{'笑':'@/独立.png'}})
            plan=post('media/relink',dict(doc=stage,options=opts));assert plan['checked']==19 and plan['unique']==19,plan
            assert {v['field'] for v in plan['missing']}=={'filepath','eyepath','mouthpath','eye_path','mouth_path','fontfile','font_file','sub_icon','fg_path','bg_path','bgm','video','texture','layer','variant','layer_tex','sound','music_override','portrait'}
            chosen=[dict(id=v['id'],path=plan['candidates'][v['group']][0]) for v in plan['missing']]
            patched=post('media/relink',dict(doc=stage,options=dict(**opts,choices=chosen,apply=True,ifRevision=plan['revision'])))
            assert patched['applied'],patched
            updated=dict(stage,**patched['updated']);assert not post('media/relink',dict(doc=updated,options={}))['missing']
            def check_unrelated(proj):
                assert proj['media'].startswith("\ufeff# 不改 '@/身体.png'\r\n") and proj['rgl'].startswith('# <fx:video.play>:time=(0,10),src=@/切入.webm\r\n') and '[甲]:@/身体.png{' in proj['rgl']
                fragment=proj['rgl'].split(',data=',1)[1].split('\r')[0];layers=json.loads(fragment)['图层'];assert '"编号" : 1' in fragment
                assert layers[0]['差分'][0][1]==layers[1]['素材']==layers[1]['参数']['text']=='@/身体.png'
                assert layers[0]['素材']!='@/身体.png' and layers[1]['参数']['tex']!='@/闪光.png'
                assert proj['portraits']['甲']['default']==layers[0]['素材']
            check_unrelated(updated)
            packed=post('project/pack',dict(doc=updated));assert packed['files']==12 and not packed['skipped'] and packed['rehearsal']['passed'],packed
            with zipfile.ZipFile(packed['path']) as archive:
                assert archive.testzip() is None
                index=json.loads(archive.read('media-index.json'));assert all(x['name'] and archive.read(x['packed']) for x in index['media'])
                portable=json.loads(archive.read('project/project.json'));check_unrelated(portable)
                assert d.as_posix() not in str(portable) and portable['overrides']['lines']['6']['music'].startswith('@/media/声音/')
                assert portable['portraits']['乙']['笑'].startswith('@/media/图片/')
                offline=d/'只带ZIP';archive.extractall(offline)
            assert not run('relink',offline/'project')['missing']
            # 另存到另一个本机项目目录，重开再查，旧工程不能被更改。
            assert post('project/save',dict(doc=portable,name='变更来源',mediaSource=str(d/'project.json')))['error']['code']=='E_CONFLICT'
            restored=d/'projects'/'解压后';shutil.copytree(offline/'project',restored)
            with urlopen(baseurl+'project/load?name='+quote('解压后')) as r: loaded=json.load(r)
            snap=(restored/'project.json').read_bytes();copied=post('project/save',dict(doc=loaded['doc'],name='再另存',mediaSource=loaded['mediaSource']))
            assert copied['ok'] and not run('relink',copied['path'])['missing'] and snap==(restored/'project.json').read_bytes(),copied
            assert copied['path'].endswith('再另存.emprojects') and Path(copied['path']).is_file() and not (d/'projects'/'再另存').exists()
            print('桌面接口：先加载解压工程，再另存到新目录，独立重读无缺失；旧工程字节未变、错误来源拒绝。')
            print('19 类引用 → 12 个去重素材 → 实际打包、隔离解压、CLI 重开无缺失；文字图层、普通台词、备注、差分名称及 JSON 空格未改变。')
        finally:server.terminate();server.wait(timeout=10)
print('临时测试项目已清理')
