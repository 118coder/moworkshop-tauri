"""离线出片回归。参数：CLI 可执行文件 [frontend]。自制素材，临时目录，零窗口。"""
import array, hashlib, json, os, subprocess, sys, tempfile, time
from pathlib import Path

root = Path(__file__).resolve().parents[1]
exe = Path(sys.argv[1]).resolve()
front = Path(sys.argv[2]).resolve() if len(sys.argv)>2 else exe.parent/'frontend'
base = root/'.build-tmp'
base.mkdir(exist_ok=True)


def run(*args, stdin=b'', ok=True):
    p = subprocess.run(args, input=stdin, capture_output=True, cwd=tmp, timeout=180,
                       env=dict(os.environ,TEMP=str(tmp),TMP=str(tmp)))
    assert (p.returncode==0)==ok, (args,p.stderr.decode(errors='replace'))
    return p.stdout if ok else p.stderr


def render(**opts):
    data=json.loads(run(exe,'render',source,'--projects',tmp,'--frontend',front,'--args',json.dumps(opts)))
    assert data['ok'] and data['ready'] and not data['warnings'],data
    if opts.get('generate'):
        p=Path(data['path']);assert p.parent==tmp/'成片' and p.is_file() and data['generated']
    return data


def rgb(file):
    return run('ffmpeg','-v','error','-i',file,'-an','-vf','scale=32:18','-pix_fmt','rgb24','-f','rawvideo','-')


def pcm(file):
    return array.array('h',run('ffmpeg','-v','error','-i',file,'-vn','-ar','16000','-ac','1','-f','s16le','-'))


def probe(file):
    return json.loads(run('ffprobe','-v','error','-show_entries','stream=codec_name,width,height,duration,nb_frames,sample_rate','-of','json',file))['streams']


with tempfile.TemporaryDirectory(dir=base,prefix='movie-ci-') as name:
    tmp=Path(name);source=tmp/'片段.json'
    run('ffmpeg','-v','error','-f','lavfi','-i','sine=frequency=580:duration=1.6','tone.wav')
    run('ffmpeg','-v','error','-f','lavfi','-i','testsrc2=size=320x180:rate=10:duration=1.6','-i','tone.wav','-c:v','libx264','-c:a','aac','test.mp4')
    doc=json.loads(run(exe,'call','get_project'))['doc'];doc['config']['frameRate']=10
    doc['rgl']="[柳在宽,崔允]:第一句测试。{'@/tone.wav';*2}\n[崔允,柳在宽]:延迟。{'@/tone.wav';5}\n<wait>:105"
    source.write_text(json.dumps(doc),'utf8');original=source.read_bytes()
    plan=render();assert not plan['generated'] and not (tmp/'成片').exists() and plan['fps']==10
    print('预检无写入',plan['frames'],'帧',flush=True)
    still=dict(format='png',start=16,width=640,generate=True)
    img=Path(render(**still)['path'])
    req=dict(jsonrpc='2.0',id=9,method='tools/call',params=dict(name='moworkshop_render',arguments=still))
    mcp=json.loads(run(exe,'mcp','--project',source,'--projects',tmp,'--frontend',front,stdin=(json.dumps(req)+'\n').encode()))['result']
    assert not mcp['isError'],mcp
    other=Path(mcp['structuredContent']['path']);assert other!=img and other.read_bytes()==img.read_bytes() and len(set(rgb(img)))>80
    print('CLI / MCP 单帧同图、不同文件',hashlib.sha256(img.read_bytes()).hexdigest(),flush=True)
    tl=json.loads(run(exe,'compile',source))['timeline'];lines=[s for s in tl['segments'] if s.get('dialogue')];delay=(lines[1]['start']+5-3)*1600
    out=render(start=3,end=111,generate=True,srt=True,width=320);v,a=probe(out['path']);samples=pcm(out['path'])
    assert v['codec_name']=='h264' and int(v['nb_frames'])==108 and a['codec_name']=='aac' and int(a['sample_rate'])==48000
    assert abs(float(v['duration'])-10.8)<.001 and abs(float(a['duration'])-10.8)<.002
    assert max(samples[:10000])>1000 and max(samples[delay-5000:delay-200])<200 and max(samples[delay+200:delay+5000])>1000
    assert Path(out['subtitle']).read_text('utf8').startswith('1\n00:00:00,000 -->')
    print('10.8 秒选段、108 帧、截入对白、延迟音效、同名 SRT 归零通过',flush=True)
    vd={'config':{'frameRate':10},'rgl':'<video>:@/test.mp4,dur=15'}
    mov=render(doc=vd,generate=True,start=2,end=12,width=320);frames=rgb(mov['path']);assert len(set(frames[i:i+1728] for i in range(0,len(frames),1728)))>=8 and max(pcm(mov['path']))>800
    assert len(probe(render(doc=vd,generate=True,start=1,end=4,width=320,audio=False)['path']))==1
    print('视频定位、画面变化、内嵌音轨、静音 MP4 通过',flush=True)
    # 内置 WebM 走静态目录而非上传接口。单帧冷启动与连续导出都不能卡在 0 秒。
    builtin={'config':{'frameRate':30},'rgl':'<video>:@builtin/impact.webm,dur=21,volume=0'}
    first=rgb(render(doc=builtin,generate=True,format='png',start=0,width=320)['path'])
    later=rgb(render(doc=builtin,generate=True,format='png',start=9,width=320)['path'])
    assert first!=later
    seq=rgb(render(doc=builtin,generate=True,start=0,end=21,width=320,audio=False)['path'])
    assert len(seq)==21*1728 and len(set(seq[i:i+1728] for i in range(0,len(seq),1728)))>=12
    print('内置冲击光片：首帧、中段冷启动和完整 21 帧视频通过',flush=True)
    before=set((tmp/'成片').iterdir())
    for args in [dict(start=3,end=3),dict(doc={'rgl':'<video>:@/不存在.mp4,dur=10'}),dict(doc={'rgl':"[柳在宽]:试音。{'@/丢失.wav';*1}",'chars':doc['chars'],'media':doc['media']},end=1)]:
        error=json.loads(run(exe,'render',source,'--projects',tmp,'--frontend',front,'--args',json.dumps(dict(args,generate=True)),ok=False))['error']
        assert error['code']==('E_RANGE' if 'start' in args else 'E_RENDER') and error['message'],error
        print('错误保护',error['message'][:90])
    assert source.read_bytes()==original and set((tmp/'成片').iterdir())==before and not list(tmp.rglob('.tmp-*'))
    print('未覆盖原件、无半成品、已清理临时工作区')
