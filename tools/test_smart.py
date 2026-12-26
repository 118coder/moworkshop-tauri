"""Smart-project integration; no browser, desktop, HTTP or persistent workspace."""
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import json, subprocess, sys, tempfile, hashlib
root=Path(__file__).resolve().parents[1]; exe=Path(sys.argv[1]).resolve();base=root/'.build-tmp';base.mkdir(exist_ok=True)
dumps=lambda x: json.dumps(x,ensure_ascii=False,separators=(',',':'))
def run(*argv,stdin='',fail=False):
    p=subprocess.run([exe,*argv],cwd=d,encoding='utf8',capture_output=True,input=stdin,timeout=90)
    assert p.returncode==(2 if fail else 0),(argv,p.returncode,p.stderr[:750]);return p.stderr if fail else p.stdout
def smart(opt=None,file='稿件.txt',extra=(),fail=False):
    out=run('smart',file,'--projects','成品','--args',dumps(opt or {}),*extra,fail=fail)
    return out if fail else json.loads(out)
def source(text):(d/'稿件.txt').write_bytes(text.encode('utf8'))
def make(text,opt,extra=()):
    source(text);p=smart(opt,extra=extra);assert not p['generated'] and not p['exists'] and not p['path'] and not Path(p['target']).exists()
    args=dict(opt,generate=True,planId=p['planId']);obj=smart(args,extra=extra);f=Path(p['target']);assert obj['generated'] and f.is_file() and Path(obj['path'])==f
    return f,json.loads(f.read_bytes()),obj
def read(f,ep):
    a=[f,'--episode',ep];state=json.loads(run('state',*a));assert state['errors']==0 and state['totalFrames']>0
    tl=json.loads(run('compile',*a,'--json'));assert tl['ok']
    text=run('export',*a,'--format','rgl');return [s for s in text.splitlines() if s.startswith('[')],tl['timeline']
with tempfile.TemporaryDirectory(dir=base,prefix='smart-') as scratch:
    d=Path(scratch)
    cases={'qqexport':'2023-06-20 15:50:30 甲(1)\n一\n2023-06-20 15:51:30 乙<2>\n二',
      'qqchannel':'甲 2023-06-20 15:50:30\n一\n乙 2023-06-20 15:51:30\n二','qqcopy':'【群主】甲 2023/06/20 15:50:30\n一\n乙 15:51:30\n二',
      'sealdice':'甲(1) 2023/06/20 15:50:30\n一\n乙(2) 2023/06/20 15:51:30\n二','fvtt':'[2023/06/20, 3:50:30 PM] 甲\n一\n[2023/06/20, 3:51:30 PM] 乙\n二',
      'rgloid':'# 说明\n<background>:黑\n[甲.笑,乙]<cross=12>:一<w2w=3>{音;1}\n[乙]:二','rendered':'2023/06/20 15:50:30 <甲(1)>:一\n<乙>二','dialogue':'甲：一\n乙:二','plain':'一\n二'}
    for key,text in cases.items():
        source('\ufeff'+text.replace('\n','\r\n'));v=smart();assert v['format']==key and v['lines']==2,(key,v)
        expected=['[旁白]:一','[旁白]:二'] if key=='plain' else ['[甲]:一','[乙]:二']
        assert [v['episodes'][0][k] for k in ('first','last')]==expected,(key,v)
        assert smart(dict(format=key))['episodes']==v['episodes'];assert run('import-log','稿件.txt').rstrip().splitlines()[1:]==expected
    assert not (d/'成品').exists();print('9 formats x auto + explicit + import-log, BOM, CRLF and no writes: PASS')
    raw='2023-06-20 15:50:30 甲(01)\n你好\n第二行\n2023-06-20 15:50:31 甲(02)\n换人\n2023-06-20 15:50:32 新名<01>\n<wait>:9{语音;0}[b]^#\n2023-06-20 15:50:33 空(03)'
    f,rootdoc,p=make(raw,dict(name='同名',perEpisode=0,keepSource=True));assert rootdoc['moworkshopSource']['text']==raw
    assert [s['name'] for s in p['speakers']]==['甲','甲_2'] and len(p['warnings'])>=4
    assert [r['content'] for r in rootdoc['logfile']['第001集'].values() if r['type']=='dialog']==['你好^第二行','换人','＜wait＞:9｛语音;0｝［b］＾＃']
    assert len(p['episodes'])==1 and len(read(f,'第001集')[0])==3
    print('ID aliases, duplicate names, literal tokens, empty messages, optional source: PASS')
    cases=[f'{"阿澄" if i%2 else "小满"}：第{i:04}号船票。' for i in range(1,2004)]
    f,doc,p=make('\n'.join(cases),dict(name='长稿',perEpisode=200,template='street',cover='插图.jpg'))
    assert 'moworkshopSource' not in doc and doc['config']['Cover']=='插图.jpg';eps=json.loads(run('episodes',f));assert eps['default']=='第001集' and len(eps['episodes'])==11
    act=[]
    for ep,info in zip(eps['episodes'],p['episodes'],strict=True):
        assert ep==info['name'] and info['start']==len(act)+1
        rows,tl=read(f,ep);act+=rows;assert len(act)==info['end'] and tl['totalFrames']==info['frames']
        assert {s['portrait'] for seg in tl['segments'] for s in seg['scene']['sprites']}=={'bai-normal','hei-normal'}
        assert all(seg['scene']['bubbles'] for seg in tl['segments'] if seg.get('dialogue'))
    assert act==['['+s.replace('：',']:') for s in cases],act[:3]
    print('2003 utterances / 11 episodes, compile, cast, bubbles and exact export order: PASS',hashlib.sha256(f.read_bytes()).hexdigest())
    test='甲：我来了。\n乙：你好。\n骰子：三。'; count=0
    for k in ['basic_template','film_memory']:
        t=root/'回声工坊源码参考/intel'/k/'main.rgint'
        if not t.exists():continue
        count+=1;f,doc,p=make(test,dict(name=k,perEpisode=2),['--template-file',t]);orig=json.loads(t.read_bytes());assert not any('编译' in s for s in p['warnings']),p
        assert doc['chartab']['骰子.default']['Bubble']==orig['charactor']['static']['骰子']['Bubble'] and doc['chartab']['乙.default']['显示名']=='乙'
        assert all(x['Voice']=='NA' and x['PitchRate']==0 for x in doc['chartab'].values());assert all(doc['logfile'][e]['0']==orig['preset']['0'] for e in doc['logfile'])
        _,tl=read(f,'第001集');b=[x for s in tl['segments'] for x in s['scene']['bubbles'] if not x['persistent']][-1]
        assert Path(b['image']).is_file(),b
        if k=='film_memory':
            cw=tl['chatWindows'][b['chatHistory']]
            assert b['media']=='胶片:黄' and cw['window']=='胶片' and cw['x']==1000 and cw['y']==0,b
            assert cw['contentX']==1147 and cw['contentY']==99 and cw['messages'][-1]['bubble']['text']=='你好。',cw
            assert any(x['persistent'] for s in tl['segments'] for x in s['scene']['bubbles'])
    print('local reference templates checked:',count,'(only when present)')
    t={'config':{'Width':1280,'Height':720,'frame_rate':24},'media':{'static':{}},'charactor':{'static':{},'dynamic':{'0':{'Animation':'NA','Bubble':'NA','组别':'旅客'}},'header':'姓名','custom':['姓名','组别']},'example':{'0':{'type':'comment','content':'仅示例'}}}
    _,doc,_=make(test,dict(name='模板',template='rgint',rgint=dumps(t),includeExample=True));assert doc['chartab']['甲.default']['组别']=='旅客' and doc['logfile']['示例剧本']==t['example']
    for bad in ['../外部','..','\\bad','C:foo','CON.txt','a|b','NUL','a.','foo ','COM2','']:
        smart(dict(name=bad),fail=True)
    for bad in [dict(perEpisode=-1),dict(perEpisode=1.3),dict(format='bad'),dict(format='fvtt'),dict(generate=True),dict(template='rgint'),dict(template='rgint',rgint='[]'),dict(unknown=1),dict(ifRevision='bad')]:smart(bad,fail=True)
    source('甲：新稿');plan=smart();source('甲：改动');assert 'E_CONFLICT' in smart(dict(planId=plan['planId'],generate=True),fail=True)
    source(' ');smart(fail=True);source('甲：'+'文'*8193);smart(fail=True);source('甲：一\n'*501);smart(dict(perEpisode=1),fail=True)
    source('甲：新稿');opt=dict(planId=plan['planId'],generate=True)
    def race(_):return subprocess.run([exe,'smart','稿件.txt','--projects','成品','--args',dumps(opt)],cwd=d,capture_output=True,timeout=30).returncode
    with ThreadPoolExecutor(max_workers=2) as pool:assert sorted(pool.map(race,[1,2]))==[0,2]
    data=Path(plan['target']).read_bytes();assert 'E_SMART' in smart(opt,fail=True) and Path(plan['target']).read_bytes()==data and not list((d/'成品').glob('*.tmp'))
    print('custom columns, sample, invalid name/args, stale plan, concurrent publish and no overwrite: PASS')
    def rpc(i,key,args):return dumps(dict(jsonrpc='2.0',id=i,method='tools/call',params=dict(name='moworkshop_'+key,arguments=args)))
    opts=dict(name='接口',text='甲：小船靠岸了。',template='caption');source(opts['text']);plan=smart(dict(name='接口',template='caption'))
    rows=run('mcp','--projects','成品',stdin='\n'.join([rpc(1,'state',{}),rpc(2,'smart_project',dict(**opts,planId=plan['planId'],generate=True)),rpc(3,'state',{})])+'\n');a,b,c=[json.loads(r)['result']['structuredContent'] for r in rows.splitlines()];assert a==c and b['generated']
    assert not any(seg['scene']['sprites'] for seg in read(b['path'],'第001集')[1]['segments']);print('CLI plan -> stdio generation, snapshot unchanged, caption only: PASS')

    def library(**args):return json.loads(run('call','project_library','--projects','成品','--args',dumps(args)))
    v=library(limit=1);assert v['next']==1 and len(v['items'])==1 and v['total']>=4
    assert library(offset=1,limit=1)['items'][0]['file']!=v['items'][0]['file']
    q=library(file='长稿.rgpj');assert len(q['episodes'])==11 and not q['doc']
    assert '第2003号船票' in library(file='长稿.rgpj',episode='第011集',readDoc=True)['doc']['rgl']
    for obj in [dict(file='../长稿.rgpj'),dict(file='长稿.rgpj',episode='不存在'),dict(readDoc=True)]:assert 'E_LIBRARY' in run('call','project_library','--projects','成品','--args',dumps(obj),fail=True)
    print('library pagination, explicit read, exact episode, out-of-root and missing episode refusal: PASS')
