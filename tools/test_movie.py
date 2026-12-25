"""离线出片回归。参数：CLI 可执行文件 [frontend]。自制素材，临时目录，零窗口。"""
import array, hashlib, json, math, os, subprocess, sys, tempfile, time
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
        expected=Path(opts['outDir']) if opts.get('outDir') else tmp
        p=Path(data['path']);assert p.parent.parent==expected and p.is_file() and data['generated'], (p, expected)
    return data


def check_sound_magic(doc, prepare=None):
    # 真正调用成片混音，检查分块、任意裁切、录音变声、工程素材与内置音效。
    sample=dict(doc,media=doc['media']+"\n试音 = Audio(filepath='@/tone.wav')",
        rgl="""<全局:节奏音=森林语 每=3 首=3 模式=替换>
[柳在宽]:这里安静
# 过场
<wait>:5
[柳在宽]:还在安静
[柳在宽]:你好呀，我们在这里等了你很久很久。
[柳在宽]:静音
[柳在宽]:静音
[柳在宽]:你好呀，我们在这里等了你很久很久。
# 节奏音:关闭
<音效预设:夜巡=机器人 强度=90 音高=0 回声=8>
[柳在宽]<音效魔术=夜巡>:原音对比测试句子{'@/tone.wav';*2}
[柳在宽]:原音对比测试句子{'@/tone.wav';*2}
# 节奏音:音效/音效_门 每=2 首=2 模式=替换
[柳在宽]:跳过。
[柳在宽]:敲门。
# 节奏音:音效/试音 模式=叠加
[柳在宽]:素材。""")
    if prepare is not None: sample=prepare(sample)  # 旧服务兼容验证使用同一份前端转换
    fixture=tmp/'声音专项.json';fixture.write_text(json.dumps(sample),'utf8')
    tl=json.loads(run(exe,'compile',fixture))['timeline']
    lines=[s for s in tl['segments'] if s.get('dialogue') and s['frames']]
    assert len(lines)==11 and not any('音效魔术' in str(s['dialogue']) for s in lines)
    def track(**kwargs):
        path=render(doc=sample,generate=True,format='audio',audioFormat='wav',width=320,**kwargs)['path']
        return array.array('h',run('ffmpeg','-v','error','-i',path,'-ac','1','-ar','48000','-f','s16le','-'))
    whole=track();rows=[whole[s['start']*4800:s['end']*4800] for s in lines]
    peaks=[max(map(abs,x)) for x in rows]
    assert [p>200 for p in peaks]==[False,False,True,False,False,True,True,True,False,True,True],peaks
    assert rows[2]==rows[5] and rows[6]!=rows[7]
    begin=lines[2]['start']+3;end=lines[7]['start'];cut=track(start=begin,end=end)
    expected=whole[begin*4800:end*4800];assert len(cut)==len(expected)
    delta=max(abs(a-b) for a,b in zip(cut,expected));assert delta<=1,delta
    print('PASS 音效魔术 WAV 逐句峰值',peaks,'整段和裁切最大采样差',delta,flush=True)


def check_builtin_audio(doc):
    # 示例工程的内置配乐/音效不是磁盘文件：实时、试听与离线出片共用生成的 PCM，不能拼成肖像图 404。
    media="音乐_雪夜 = BGM(filepath='bgm:snow',volume=0.5)\n音效_门 = Audio(filepath='sfx:door')"
    def peak(rgl):
        d=dict(doc,media=media,rgl=rgl,config=dict(doc.get('config') or {'frameRate':30,'width':320,'height':180}))
        d['config'].update(frameRate=30,width=320,height=180)
        out=render(doc=d,generate=True,format='audio',audioFormat='wav',width=320)
        return max(map(abs,pcm(out['path'])))
    bgm=peak("<background>:bg:street\n<BGM>:音乐_雪夜\n[柳在宽]:第一句测试。\n[柳在宽]:第二句测试。\n<wait>:30")
    sfx=peak("<background>:bg:street\n[柳在宽]:敲门。{音效_门;10}\n<wait>:20")
    assert bgm>60 and sfx>250,(bgm,sfx)
    print('PASS 内置 BGM/SFX 离线混合峰值（非零、无缺失警告）',bgm,sfx,flush=True)


def check_bgm_fade(doc):
    # 背景音乐淡入淡出：新特效 fx.bgm.fade 的 in/out 在离线混音里按时间轴包络生效。
    media="BGM1 = BGM(filepath='@/tone.wav',volume=1,loop=True)"
    d=dict(doc,media=media,config=dict(doc.get('config') or {'frameRate':10,'width':320,'height':180}))
    d['config'].update(frameRate=10,width=320,height=180)
    nl=chr(10)
    d['rgl']=nl.join([
        '<BGM>:BGM1',
        '<fx:fx.bgm.fade>:time=(0,10),mode=in',
        '[柳在宽]:第一句测试。',
        '<fx:fx.bgm.fade>:time=(0,10),mode=out',
        '<BGM>:stop',
        '[柳在宽]:第二句测试。',
    ])
    fixture=tmp/'背景音乐淡入淡出.json';fixture.write_text(json.dumps(d,ensure_ascii=False),'utf8')
    tl=json.loads(run(exe,'compile',fixture))['timeline']
    cues=[c for c in tl['cues'] if c['id']=='fx.bgm.fade']
    assert len(cues)==2 and cues[0]['frames']==10 and cues[1]['frames']==10,cues
    out=render(doc=d,generate=True,format='audio',audioFormat='wav',width=320)
    wave=array.array('h',run('ffmpeg','-v','error','-i',out['path'],'-ac','1','-ar','48000','-f','s16le','-'))
    def peak(a,b):
        part=wave[int(a*4800):int(b*4800)]
        return max(map(abs,part)) if part else 0
    start=peak(0,1);in_mid=peak(4,5);after=peak(12,14)
    out_cue=cues[1]['start'];out_late=peak(out_cue+8,out_cue+10)
    after_stop=peak(tl['totalFrames']-2,tl['totalFrames'])
    assert start < in_mid < after and out_late < after and after_stop < 50,(start,in_mid,after,out_late,after_stop)
    print('背景音乐淡入淡出离线混音通过',start,in_mid,after,out_late,after_stop,flush=True)


def check_bgm_crossfade(doc):
    # 全局淡入淡出开启时，音乐1→音乐2在离线混音里也交叉淡化：切点前旧曲、切点中两首同时可听、切点后新曲。
    run('ffmpeg','-v','error','-f','lavfi','-i','sine=frequency=880:duration=1.6','tone2.wav')
    media="BGM1 = BGM(filepath='@/tone.wav',volume=0.5,loop=True)\nBGM2 = BGM(filepath='@/tone2.wav',volume=0.5,loop=True)"
    d=dict(doc,media=media,config=dict(doc.get('config') or {'frameRate':10,'width':320,'height':180}))
    d['config'].update(frameRate=10,width=320,height=180)
    nl=chr(10)
    d['rgl']=nl.join([
        '<BGM>:BGM1',
        '<fx:fx.bgm.fade>:time=(0,10),mode=in',
        '[柳在宽]:第一句测试。',
        '<BGM>:BGM2',
        '[柳在宽]:第二句测试。',
        '<wait>:30',
    ])
    fixture=tmp/'背景音乐交叉淡化.json';fixture.write_text(json.dumps(d,ensure_ascii=False),'utf8')
    tl=json.loads(run(exe,'compile',fixture))['timeline']
    bgm=[a for a in (tl.get('audio') or []) if a.get('kind')=='bgm']
    assert len(bgm)==2 and bgm[0]['name']=='BGM1' and bgm[1]['name']=='BGM2',bgm
    switch=bgm[1]['frame'];fps=tl['fps']
    out=render(doc=d,generate=True,format='audio',audioFormat='wav',width=320)
    wave=array.array('h',run('ffmpeg','-v','error','-i',out['path'],'-ac','1','-ar','48000','-f','s16le','-'))
    rate=48000;spf=rate//fps;n=spf*2
    def tone_amp(freq,frame0):
        start=int(frame0)*spf;seg=wave[start:start+n]
        re=im=0.0
        for i,v in enumerate(seg):
            ang=2*math.pi*freq*i/rate
            re+=v*math.cos(ang);im+=v*math.sin(ang)
        return 2*math.hypot(re,im)/max(1,len(seg))
    before=(tone_amp(580,switch-10),tone_amp(880,switch-10))
    mid=(tone_amp(580,switch+4),tone_amp(880,switch+4))
    after=(tone_amp(580,switch+15),tone_amp(880,switch+15))
    assert before[0]>1000 and before[1]<80,before
    assert mid[0]>500 and mid[1]>500,mid
    assert after[0]<80 and after[1]>1000,after
    print('背景音乐交叉淡化离线混音通过',round(before[0]),round(before[1]),round(mid[0]),round(mid[1]),round(after[0]),round(after[1]),flush=True)


def rgb(file):
    return run('ffmpeg','-v','error','-i',file,'-an','-vf','scale=32:18','-pix_fmt','rgb24','-f','rawvideo','-')


def pcm(file):
    return array.array('h',run('ffmpeg','-v','error','-i',file,'-vn','-ar','16000','-ac','1','-f','s16le','-'))


def rgba(file, w, h):
    return run('ffmpeg','-v','error','-i',file,'-frames:v','1','-vf',f'scale={w}:{h}','-pix_fmt','rgba','-f','rawvideo','-')


def probe(file):
    return json.loads(run('ffprobe','-v','error','-show_entries','stream=codec_name,width,height,duration,nb_frames,sample_rate,pix_fmt','-of','json',file))['streams']


with tempfile.TemporaryDirectory(dir=base,prefix='movie-ci-') as name:
    tmp=Path(name);source=tmp/'片段.json'
    run('ffmpeg','-v','error','-f','lavfi','-i','sine=frequency=580:duration=1.6','tone.wav')
    run('ffmpeg','-v','error','-f','lavfi','-i','testsrc2=size=320x180:rate=10:duration=1.6','-i','tone.wav','-c:v','libx264','-c:a','aac','test.mp4')
    doc=json.loads(run(exe,'call','get_project'))['doc'];doc['config']['frameRate']=10
    doc['rgl']="[柳在宽,崔允]:第一句测试。{'@/tone.wav';*2}\n[崔允,柳在宽]:延迟。{'@/tone.wav';5}\n<wait>:105"
    source.write_text(json.dumps(doc),'utf8');original=source.read_bytes()
    plan=render();assert not plan['generated'] and not (tmp/'成片').exists() and Path(plan['directory']).parent==tmp and not Path(plan['directory']).exists() and plan['fps']==10
    print('预检无写入',plan['frames'],'帧',flush=True)
    still=dict(format='png',start=16,width=640,generate=True)
    img=Path(render(**still)['path'])
    req=dict(jsonrpc='2.0',id=9,method='tools/call',params=dict(name='moworkshop_render',arguments=still))
    mcp=json.loads(run(exe,'mcp','--project',source,'--projects',tmp,'--frontend',front,stdin=(json.dumps(req)+'\n').encode()))['result']
    assert not mcp['isError'],mcp
    other=Path(mcp['structuredContent']['path']);assert other!=img and other.read_bytes()==img.read_bytes() and len(set(rgb(img)))>80
    print('CLI / MCP 单帧同图、不同文件',hashlib.sha256(img.read_bytes()).hexdigest(),flush=True)
    tl=json.loads(run(exe,'compile',source))['timeline'];lines=[s for s in tl['segments'] if s.get('dialogue')]
    audio=tl.get('audio') or []
    assert len(audio)>=2 and audio[0].get('kind')=='voice' and audio[1].get('kind')=='voice' and audio[0]['frame']==lines[0]['start']+10 and audio[1]['frame']==lines[1]['start']+5,audio
    delay0=(audio[0]['frame']-3)*1600;delay=(audio[1]['frame']-3)*1600
    out=render(start=3,end=111,generate=True,srt=True,width=320);v,a=probe(out['path']);samples=pcm(out['path'])
    assert v['codec_name']=='h264' and int(v['nb_frames'])==108 and a['codec_name']=='aac' and int(a['sample_rate'])==48000
    assert abs(float(v['duration'])-10.8)<.001 and abs(float(a['duration'])-10.8)<.002
    assert max(samples[:delay0-300])<200 and max(samples[delay0+200:delay0+3000])>1000 and max(samples[delay-5000:delay-200])<200 and max(samples[delay+200:delay+5000])>1000
    assert Path(out['subtitle']).read_text('utf8').startswith('1\n00:00:00,000 -->')
    print('10.8 秒选段、108 帧、截入对白、延迟音效、同名 SRT 归零通过',flush=True)
    check_sound_magic(doc)
    check_builtin_audio(doc)
    check_bgm_fade(doc)
    check_bgm_crossfade(doc)
    vd={'config':{'frameRate':10},'rgl':'<fx:video.play>:time=(0,15),src=@/test.mp4'}
    mov=render(doc=vd,generate=True,start=2,end=12,width=320);frames=rgb(mov['path']);assert len(set(frames[i:i+1728] for i in range(0,len(frames),1728)))>=8 and max(pcm(mov['path']))>800
    assert len(probe(render(doc=vd,generate=True,start=1,end=4,width=320,audio=False)['path']))==1
    print('视频定位、画面变化、内嵌音轨、静音 MP4 通过',flush=True)
    # 内置 WebM 走静态目录而非上传接口。单帧冷启动与连续导出都不能卡在 0 秒。
    builtin={'config':{'frameRate':30},'rgl':'<fx:video.play>:time=(0,21),src=@builtin/impact.webm,volume=0'}
    first=rgb(render(doc=builtin,generate=True,format='png',start=0,width=320)['path'])
    later=rgb(render(doc=builtin,generate=True,format='png',start=9,width=320)['path'])
    assert first!=later
    seq=rgb(render(doc=builtin,generate=True,start=0,end=21,width=320,audio=False)['path'])
    assert len(seq)==21*1728 and len(set(seq[i:i+1728] for i in range(0,len(seq),1728)))>=12
    print('内置冲击光片：首帧、中段冷启动和完整 21 帧视频通过',flush=True)
    # 组合内纯白背景：曝光从 100% 变到 25%，组合整体缩放到中心。
    layers=[{'类型':'组合','编号':1,'关键帧':[[0,960,540,50,0,100,'匀速']]},
            {'类型':'场景','编号':2,'所属组合':1,'素材':'white','关键帧':[[0,960,540]]},
            {'类型':'效果','编号':3,'预设':'color.exposure','对象':2,'参数':{'value':0},
             '关键帧':[[0,960,540,100,0,100,'匀速',{'value':0}],[9,960,540,100,0,100,'匀速',{'value':-2}]]}]
    scene={'config':{'frameRate':10},'rgl':'<compose>:name=组合调色,time=(0,10),data='+json.dumps({'版本':2,'帧率':10,'图层':layers},ensure_ascii=False,separators=(',',':'))}
    frames=rgb(render(doc=scene,generate=True,start=0,end=10,width=320,audio=False,crf=10)['path'])
    centers=[frames[i*1728+912] for i in range(10)]
    assert len(frames)==10*1728 and centers[0]>245 and 54<=centers[-1]<=74 and all(x>y for x,y in zip(centers,centers[1:])),centers
    image=rgb(render(doc=scene,generate=True,format='png',start=9,width=320)['path'])
    assert abs(image[912]-centers[-1])<=5,(image[912],centers)
    print('组合容器曝光动画，MP4 与 PNG 中心采样一致',centers,flush=True)
    # 两份剧本共享音乐、视频和全局字幕。选段在第一条剧本内部开始，在第二条剧本内部结束。
    def meta(tag,**data):return '# mw-'+tag+':'+json.dumps(data,ensure_ascii=False,separators=(',',':'))
    track=[meta('global',id='bg',kind='music',start=0,frames=20,value='@/tone.wav',volume=85,fadeIn=5,fadeOut=5),
           meta('global',id='text',kind='subtitle',start=4,frames=13,value='跨剧本字幕'),
           meta('global',id='clip',kind='video',start=3,frames=12,value='@/test.mp4',volume=0),
           meta('sequence',id='first',name='主剧本',mode='natural'),'<wait>:10',
           meta('sequence',id='second',name='场外',mode='fit',frames=10),'<wait>:15']
    work={'config':{'frameRate':10},'rgl':'\n'.join(track)}
    mix=render(doc=work,generate=True,start=5,end=19,width=320,srt=True)
    assert '00:00:00,000 --> 00:00:01,200\n跨剧本字幕' in Path(mix['subtitle']).read_text('utf8')
    assert max(pcm(mix['path']))>600 and len(set(rgb(mix['path'])))>100
    wave=pcm(render(doc=work,generate=True,format='audio',audioFormat='wav')['path'])
    assert len(wave)==32000 and max(wave[:800])<max(wave[9000:18000])*.2 and max(wave[-800:])<max(wave[9000:18000])*.2
    print('跨剧本视频、音乐、纯音轨、淡入淡出、字幕裁切通过',flush=True)
    # MP4 黑白蒙版按图层/逐槽位过滤：背景默认不勾选时黑底白剪影，只保留所选层；背景勾选则整幅白。
    run('ffmpeg','-v','error','-f','lavfi','-i','color=c=red:s=160x160','-frames:v','1','sprite.png')
    alpha_doc={'config':{'frameRate':10,'width':320,'height':180},
               'media':"AnimS = Animation(filepath='@/sprite.png',pos=(0,0),scale=8)\nAnimS2 = Animation(filepath='@/sprite.png',pos=(1000,0),scale=8)",
               'chars':'Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\n旁白\tdefault\tNA\tNA\tNA\t0\t0',
               'rgl':'<background>:white\n<animation>:AnimS\n<animation>:AnimS2\n[旁白]:蒙版图层'}
    off=dict(bg=False,am=True,ams=True,bb=False,bbs=False,subtitle=False,fx=False)
    def px(buf,x,y):
        i=(y*320+x)*4
        return tuple(buf[i:i+4])
    def white(pxv):
        return min(pxv[:3])>200 and pxv[3]==255
    def black(pxv):
        return max(pxv[:3])<30 and pxv[3]==255
    def render_matte(**layers):
        opts=dict(doc=alpha_doc,generate=True,format='matte',start=1,end=2,width=320,audio=False)
        opts['layers']=layers
        out=render(**opts)
        assert Path(out['path']).suffix=='.mp4' and not Path(out['path']).with_suffix('.mov').exists(), out
        assert out.get('colorPath') and Path(out['colorPath']).is_file() and Path(out['colorPath'])!=Path(out['path']), out
        return out, rgba(out['path'],320,180), rgba(out['colorPath'],320,180)
    only_out,only_sprite,only_color=render_matte(**off,ams1=True,ams2=False)
    assert black(px(only_sprite,300,150)), ('未勾选背景时蒙版外围应为黑色',px(only_sprite,300,150))
    assert white(px(only_sprite,80,80)), ('常驻立绘 AmS1 应为白色剪影',px(only_sprite,80,80))
    assert black(px(only_sprite,250,80)), ('未勾选 AmS2 时该槽位应为黑色',px(only_sprite,250,80))
    assert px(only_color,80,80)[0]>150 and px(only_color,80,80)[1]<90 and px(only_color,250,80)[0]>150, ('原视频应保留完整场景与红立绘',px(only_color,80,80),px(only_color,250,80))
    assert len(probe(only_out['colorPath']))==1 and len(probe(only_out['path']))==1
    both_out,both,both_color=render_matte(**off,ams1=True,ams2=True)
    assert white(px(both,80,80)) and white(px(both,250,80)), ('两个常驻槽位应同时为白色',px(both,80,80),px(both,250,80))
    assert px(both_color,250,80)[0]>150 and px(both_color,250,80)[1]<90, ('原视频应包含两个立绘',px(both_color,250,80))
    bg_out,bg_only,bg_color=render_matte(**{**off,'bg':True,'ams':False})
    assert white(px(bg_only,300,150)) and white(px(bg_only,80,80)), ('勾选背景应整幅白色',px(bg_only,300,150))
    assert px(bg_color,80,80)[0]>150, ('原视频不受蒙版图层过滤影响',px(bg_color,80,80))
    empty_out,empty,empty_color=render_matte(**{k:False for k in off},ams1=False,ams2=False)
    assert all(black(px(empty,x,y)) for x,y in [(10,10),(80,80),(250,80),(300,150)]), '全部图层关闭应输出全黑'
    assert px(empty_color,80,80)[0]>150 and px(empty_color,80,80)[1]<90 and px(empty_color,250,80)[0]>150, '原视频始终保留完整画面'
    default_doc={'config':{'frameRate':10,'width':320,'height':180},
                 'media':"AnimS = Animation(filepath='@/sprite.png',pos=(0,0),scale=8)",
                 'chars':alpha_doc['chars'],
                 'rgl':'<background>:white\n<animation>:AnimS\n[旁白]:缺省背景关闭'}
    default_out=render(doc=default_doc,generate=True,format='matte',start=0,end=1,width=320,audio=False)
    default_matte=rgba(default_out['path'],320,180)
    assert black(px(default_matte,300,150)) and white(px(default_matte,80,80)), ('缺省蒙版应默认不画背景',px(default_matte,300,150),px(default_matte,80,80))
    assert Path(default_out['colorPath']).is_file() and Path(default_out['colorPath'])!=Path(default_out['path'])
    dual_audio=render(doc=default_doc,generate=True,format='matte',start=0,end=3,width=320)
    assert all(any(s.get('codec_name')=='aac' for s in probe(p)) for p in (dual_audio['path'],dual_audio['colorPath']))
    print('MP4 黑白蒙版图层/逐槽位过滤 + 原视频/蒙版双导出 + 双轨混音：默认黑底 / 常驻槽位单选 / 仅背景 / 全关 / 缺省背景关闭通过',flush=True)
    # 导出路径：默认工程目录已验证；自定义绝对目录与相对路径拒绝。
    custom_dir=tmp/'自定义导出'
    custom=render(start=0,end=2,width=320,generate=True,audio=False,outDir=str(custom_dir))
    assert Path(custom['path']).parent.parent==custom_dir and Path(custom['path']).is_file()
    bad=json.loads(run(exe,'render',source,'--projects',tmp,'--frontend',front,'--args',json.dumps(dict(format='mp4',start=0,end=1,width=320,generate=True,audio=False,outDir='相对目录/导出')),ok=False))['error']
    assert bad['code']=='E_RENDER' and '绝对路径' in bad['message'], bad
    # 导出名称统一为 项目名-剧本名-YYYYMMDD-HHMMSS，每个任务独立子文件夹；原视频/黑白蒙版/Alpha/字幕同基名。
    fixed='20261222-013500'
    named=render(start=0,end=2,width=320,generate=True,audio=False,projectName='测试项目',episodeName='第一集',stamp=fixed)
    nb=f'测试项目-第一集-{fixed}'
    np=Path(named['path'])
    assert np.name==f'{nb}.mp4' and np.parent.name==nb and np.parent.parent==tmp, (np,named)
    assert named.get('baseName')==nb and Path(named['directory'])==np.parent, named
    matte_named=render(doc=alpha_doc,generate=True,format='matte',start=0,end=1,width=320,audio=False,srt=True,projectName='测试项目',episodeName='第二集',stamp=fixed)
    mb=f'测试项目-第二集-{fixed}';mp=Path(matte_named['path']);mc=Path(matte_named['colorPath'])
    assert mp.name==f'{mb}-黑白蒙版.mp4' and mc.name==f'{mb}.mp4' and mp.parent==mc.parent and mp.parent.name==mb, (mp,mc,matte_named)
    assert Path(matte_named['subtitle']).name==f'{mb}.srt' and Path(matte_named['subtitle']).parent==mp.parent, matte_named
    alpha_named=render(doc=alpha_doc,generate=True,start=0,end=1,width=320,audio=False,alphaexp=True,projectName='测试项目',episodeName='第三集',stamp=fixed)
    ab=f'测试项目-第三集-{fixed}';ap=Path(alpha_named['path']);aa=Path(alpha_named['alphaPath'])
    assert ap.name==f'{ab}.mp4' and aa.name==f'{ab}.alpha.mp4' and aa.parent==ap.parent and ap.parent.name==ab, (ap,aa,alpha_named)
    log_files=list((tmp/'.moworkshop'/'logs').glob('runtime-*.log'))
    assert log_files and any('出片完成' in f.read_text(encoding='utf-8') for f in log_files), log_files
    print('PASS 导出路径与命名：自定义根目录 / 相对路径拒绝 / 项目-剧本-时间子文件夹 / 蒙版与Alpha同基名 / 导出日志落盘',flush=True)
    # 渲染算法：回声原生 / Voukoder 风格专业编码（H.264 预设、HEVC 10bit）+ GPU 高速渲染探测/回退。
    vk_h264=render(doc=alpha_doc,generate=True,start=0,end=2,width=320,audio=False,renderer='voukoder',vkCodec='h264',vkPreset='fast')
    vh=probe(vk_h264['path'])[0]
    assert vh['codec_name']=='h264' and vh['pix_fmt'] in ('yuv420p','yuvj420p'),vh
    assert px(rgba(vk_h264['path'],320,180),80,80)[0]>150
    vk_hevc=render(doc=alpha_doc,generate=True,start=0,end=2,width=320,audio=False,renderer='voukoder',vkCodec='hevc',vkPreset='general10')
    ve=probe(vk_hevc['path'])[0]
    assert ve['codec_name']=='hevc' and '10' in str(ve.get('pix_fmt')),ve
    assert px(rgba(vk_hevc['path'],320,180),80,80)[0]>150
    vk_dual=render(doc=alpha_doc,generate=True,format='matte',start=0,end=2,width=320,audio=False,renderer='voukoder',vkCodec='h264',vkPreset='fast',layers={**off,'ams1':True,'ams2':False})
    assert Path(vk_dual['colorPath']).is_file() and Path(vk_dual['path']).is_file()
    assert probe(vk_dual['colorPath'])[0]['codec_name']=='h264' and probe(vk_dual['path'])[0]['codec_name']=='h264'
    gpu_out=render(doc=alpha_doc,generate=True,start=0,end=2,width=320,audio=False,hwaccels=True)
    gpu_logs=chr(10).join(gpu_out.get('logs') or [])
    assert '[Encoder]' in gpu_logs and ('GPU 硬件编码' in gpu_logs or 'WebCodecs' in gpu_logs or '自动回退软编码' in gpu_logs), gpu_logs
    assert probe(gpu_out['path'])[0]['codec_name']=='h264'
    gpu_matte=render(doc=alpha_doc,generate=True,format='matte',start=0,end=2,width=320,audio=False,hwaccels=True,layers={**off,'ams1':True,'ams2':False})
    import re as _re
    gm_logs=_re.sub(r'\x1b\[[0-9;]*m','',chr(10).join(gpu_matte.get('logs') or []))
    assert '[Encoder] 黑白蒙版' in gm_logs and ('GPU 硬件编码' in gm_logs or 'WebCodecs' in gm_logs or '自动回退软编码' in gm_logs), gm_logs
    assert Path(gpu_matte['colorPath']).is_file() and Path(gpu_matte['path']).is_file()
    assert probe(gpu_matte['colorPath'])[0]['codec_name']=='h264' and probe(gpu_matte['path'])[0]['codec_name']=='h264'
    vk_alpha=render(doc=alpha_doc,generate=True,start=0,end=2,width=320,audio=False,alphaexp=True,renderer='voukoder',vkCodec='h264',vkPreset='fast')
    assert Path(vk_alpha['path']).is_file() and Path(vk_alpha['alphaPath']).is_file()
    assert probe(vk_alpha['path'])[0]['codec_name']=='h264' and probe(vk_alpha['alphaPath'])[0]['codec_name']=='h264'
    print('PASS 渲染算法：回声原生 / Voukoder H.264 / Voukoder HEVC 10bit / Voukoder+Alpha / 蒙版双导出 / GPU 蒙版与探测回退日志',flush=True)
    # 同一个工程字体、同一个时间点，解码真实 PNG 和 H.264，比较文字墨迹而非文件哈希。
    (tmp/'title.ttf').write_bytes((Path(os.environ['WINDIR'])/'Fonts'/'arial.ttf').read_bytes())
    title=dict(config={'frameRate':10,'width':1920,'height':1080},chars=alpha_doc['chars'],
               media="TitleText = Text(fontfile='@/title.ttf',fontsize=64,line_limit=16,color=(245,0,145,255))\nTitle = Bubble(filepath='empty',Main_Text='$TitleText',pos=(0,0),mt_pos=(448,40),align='center',line_distance=1.5,line_num_est=1)",
               rgl='<background>:white\n<bubble>:Title("","MW 012345")\n[旁白]:标题标尺测试对白')
    def title_box(path):
        pixels=rgba(path,960,540)
        ink=[(i%960,i//960) for i in range(960*90) if pixels[i*4]>165 and pixels[i*4+1]<100 and pixels[i*4+2]>65 and pixels[i*4+3]>120]
        assert len(ink)>300,len(ink)
        xs,ys=zip(*ink);return min(xs),min(ys),max(xs),max(ys)
    png_box=title_box(render(doc=title,generate=True,format='png',start=4,width=960)['path'])
    mp4_box=title_box(render(doc=title,generate=True,start=4,end=7,width=960,audio=False)['path'])
    # Arial hhea 上伸部 0.905em（SDL_ttf/FreeType 基线，不随 line_distance 变化）：64px 基线=40+ceil(57.9→58)，半宽后墨迹中心约 37。
    assert abs(sum(png_box[::2])/2-480)<5 and abs(sum(png_box[1::2])/2-37)<6,png_box
    assert max(abs(a-b) for a,b in zip(png_box,mp4_box))<=3,(png_box,mp4_box)
    print('PASS 工程字体 PNG 与 MP4 解码边界',png_box,mp4_box,flush=True)
    before=set(tmp.iterdir())
    for args in [dict(start=3,end=3),dict(doc={'rgl':'<fx:video.play>:time=(0,10),src=@/不存在.mp4'}),dict(doc={'rgl':"[柳在宽]:试音。{'@/丢失.wav';*1}",'chars':doc['chars'],'media':doc['media']},end=20)]:
        error=json.loads(run(exe,'render',source,'--projects',tmp,'--frontend',front,'--args',json.dumps(dict(args,generate=True)),ok=False))['error']
        assert error['code']==('E_RANGE' if 'start' in args else 'E_RENDER') and error['message'],error
        print('错误保护',error['message'][:90])
    assert source.read_bytes()==original and set(tmp.iterdir())==before and not list(tmp.rglob('.tmp-*'))
    print('未覆盖原件、无半成品、已清理临时工作区')
