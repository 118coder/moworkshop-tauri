"""Offline contract regression: no browser, HTTP, desktop, or test server."""
import gzip, json, re, struct, subprocess, sys, tempfile, hashlib
from pathlib import Path
exe=Path(sys.argv[1]).resolve()
root=Path(__file__).resolve().parents[1]
base=root/'.build-tmp';base.mkdir(exist_ok=True)
def run(*args,stdin='',code=0):
 p=subprocess.run([exe,*args],cwd=tmp,encoding='utf8',capture_output=True,input=stdin,timeout=45)
 assert p.returncode==code,(args,p.returncode,p.stderr[:500]);return p.stdout

def emproject(path):
    import zlib
    raw=Path(path).read_bytes()
    if raw.startswith(b'EMPROJ3\n'):
        flags,hlen,hcrc,pcrc,rlen=struct.unpack('<IIIIQ',raw[8:32])
        head=raw[32:32+hlen];body=raw[32+hlen:]
        assert (zlib.crc32(head)&0xffffffff)==hcrc and (zlib.crc32(body)&0xffffffff)==pcrc
        data=gzip.decompress(body) if (flags&1) else body
        assert len(data)==rlen
        return json.loads(data.decode('utf8'))
    assert raw.startswith(b'EMPROJ2\n'),raw[:8]
    n=struct.unpack('<I',raw[8:12])[0]
    return json.loads(gzip.decompress(raw[12+n:]).decode('utf8'))
def rpc(i,method,**params):return dict(jsonrpc='2.0',id=i,method=method,params=params)
def tool(i,key,**args):return rpc(i,'tools/call',name='moworkshop_'+key,arguments=args)
def repeat():
 tools=json.loads(run('tools'))['tools'];schema={v['name']:v for v in tools};assert len(schema)==len(tools)
 doc={'rgl':'<bubble>:地点气泡("","清晨")\n[甲]:早\n# mw-pos:2 dist=near pos=left\n# 机位:2 {}\n[乙]:好\n<bubble>:NA\n<fx:particle.snow_m>:time=(0,60),amount=(0.5,0.5)','chars':'Name\tSubtype\tAnimation\tBubble\n甲\tdefault\tA\tB\n乙\tdefault\tC\tB','media':'A = Animation()\nB = Bubble()\nC = Animation()'}
 doc['chars']='Name\tSubtype\tAnimation\tBubble\tSpeechRate\t身份\r\n甲\tdefault\tA\tB\t0\t店员\r\n\r\n乙\tdefault\tC\tB\t0\t店员\r\n乙\t笑\tC\tB\t0\t店员\r\n'
 doc['media']+="\n肖像 = Animation(filepath='bai',pos=(41,29),scale=0.5)"
 Path(tmp,'source.json').write_text(json.dumps({'doc':doc}),'utf8')
 assert json.loads(run('call','get_script','--project','source.json'))['text']==doc['rgl']
 snap=json.loads(run('state','source.json'))
 Path(tmp,'chapters.rgl').write_text('#s 码头\n<wait>:10\n#s 码头\n<wait>:12\n#e\n<wait>:3\n#s 终章\n<wait>:8','utf8')
 for key in ['state','compile','validate']:
  fields=schema['moworkshop_'+key]['outputSchema']['properties']['chapters']['items']
  assert set(fields['required'])=={'title','line','start','end'}
  chapters=json.loads(run('call',key,'--project','chapters.rgl'))['chapters']
  assert [(v['title'],v['line'],v['start'],v['end']) for v in chapters]==[('码头',1,0,10),('码头',3,10,22),('终章',7,25,33)]
 print('state / compile / validate: duplicate chapter names, opening lines, exact ranges OK')
 requests=[
  rpc(1,'initialize',protocolVersion='2025-11-25'),
  {'jsonrpc':'2.0','method':'notifications/initialized'},
  rpc(2,'tools/list'),
  rpc(3,'resources/read',uri='moworkshop://script'),
  rpc(4,'prompts/get',name='fix_all'),
  rpc(5,'unknown'),
  rpc(6,'ping'),
  tool(7,'state'),
  tool(8,'get_script',line=2,limit=1),
  tool(9,'compile'),
  tool(10,'validate'),
  tool(11,'frame',frame=0),
  tool(12,'timeline',line=2,limit=2),
  tool(13,'list_media'),
  tool(14,'list_characters'),
  tool(15,'list_diagnostics'),
  tool(16,'catalog'),
  tool(17,'set_override',line=2,override={'alpha':0},ifRevision=snap['revision']),
  tool(18,'insert_line',afterLine=0,text='# start'),
  tool(19,'add_fx',line=3,kind='rain'),
  tool(20,'get_project'),
  tool(21,'replace_line',line=1,text='# edit'),
  tool(22,'delete_line',line=1),
  tool(23,'get_project'),
  tool(24,'save_project',name='copy'),
  tool(25,'save_project',name='copy'),
  tool(26,'export',format='rgl-echo'),
  tool(27,'restore_script',text=run('export','--format','rgl-echo','source.json').rstrip('\r\n')),
  tool(28,'replace_line',line=2,text='X',ifRevision=snap['revision']),
  tool(29,'delete_line',line=500),
  tool(30,'insert_line',text='a\nb'),
  tool(31,'export',format='bad'),
  tool(32,'add_fx',kind='bad',line=1),
  tool(33,'compile',doc={}),
  tool(34,'state',oops=1),
  tool(35,'set_override',line=1,override={'alpha':101}),
  tool(36,'set_project',doc=doc),
  tool(37,'get_project'),
  tool(38,'frame',frame=10**9),
  tool(39,'does_not_exist'),
  rpc(40,'resources/list'),
  rpc(41,'prompts/list'),
  tool(50,'find',query=':',limit=1),
  tool(51,'find',query=':',line=2,limit=1),
  tool(52,'find',query=''),
  tool(53,'set_override',line=1,override={'camera':{'missing':2}}),
  tool(42,'voices'),
  tool(43,'voice_plan',line=1,limit=3),
  tool(44,'synthesize',line=2),
  tool(45,'synthesize',line=2,apply=True),
  tool(46,'synthesize',line=2,rate=3),
  tool(47,'synthesize',line=1),
  tool(48,'synthesize',line=2,doc={'rgl':'# [本集不自动朗读]\n[甲]:测试'}),
  tool(49,'synthesize',line=1,doc={'rgl':"[甲]:一天。{'@/voice/old.wav';*2}"}),
  tool(54,'character_rows',limit=1),
  tool(55,'character_rows',query='乙',row=4),
  tool(56,'batch_characters',rows=[2,4],field='身份',value='乘客'),
  tool(57,'batch_characters',rows=[],field='身份',value='乘客'),
  tool(58,'batch_characters',rows=[2,2],field='身份',value='乘客'),
  tool(59,'batch_characters',rows=[2,4],field='身份',value='乘客',apply=True),
  tool(60,'batch_characters',rows=[2,3],field='Animation',value='肖像',apply=True,ifRevision=snap['revision']),
  tool(61,'batch_characters',rows=[2],field='Name',value='乘客'),
  tool(62,'batch_characters',rows=[4],field='SpeechRate',value='501'),
  tool(63,'batch_characters',rows=[4],field='Bubble',value='肖像'),
  tool(64,'get_project'),
  tool(65,'batch_characters',rows=[2,4],field='Animation',value='肖像',apply=True,ifRevision=snap['revision']),
  tool(66,'batch_characters',rows=[2],field='身份',value='乘客',apply=True,ifRevision=snap['revision']),
  tool(67,'get_project'),
  tool(68,'save_project',name='cast-copy'),
  tool(69,'batch_characters',rows=[0],field='身份',value='乘客'),
  tool(71,'compile',doc={'rgl':'<dice>:(低,100,50,17),(高,20,10,20),(空,6,NA,4)\n<hitpoint>:(甲,12,11,7)\n<wait>:5','config':{'frameRate':24}}),
  tool(72,'frame',doc={'rgl':'<dice>:(高,20,12,20)'},frame=60,diceMode='DND'),
  tool(73,'frame',doc={'rgl':'<dice>:(高,20,12,20)'},frame=61,diceMode='ruleless'),
  tool(74,'frame',doc={'rgl':'<dice>:(低,100,50,17)'},frame=7,diceThreshold=.2),
  tool(75,'frame',frame=0,diceMode='invalid'),
  tool(76,'compile',diceThreshold=.51),
  tool(77,'validate',doc={'rgl':'<dice>:(越界,6,3,8)\n<hitpoint>:(甲,10,9,11)\n<dice>:'}),
  tool(78,'get_project'),
  tool(79,'voice_plan',doc={'rgl':'[甲]:早～！\n[甲]:～！'},maskedSymbols='～！'),
  tool(80,'synthesize',line=1,doc={'rgl':'[甲]:早～！'},maskedSymbols='～！'),
  tool(81,'voice_plan',maskedSymbols='！'*129),
  tool(83,'render',format='png',start=0,width=640,doc={'rgl':'<wait>:6'}),
  tool(84,'render',width=159),
  tool(85,'render',format='mp4',start=5,end=5),
  tool(86,'render',format='png',start=0,end=2),
  tool(87,'render',generate=True,ifRevision='forgotten'),
  tool(88,'render',crf=52),
  tool(89,'get_project'),
  tool(95,'project_library'),
  tool(94,'smart_project',name='临时演示',text='甲：天亮了。\n乙：出发。',perEpisode=1),
  tool(90,'relink_media'),
  tool(91,'relink_media',choices=[{'id':'bad'}]),
  tool(92,'relink_media',apply=True),
  tool(93,'relink_media',directories=['@/'],ifRevision='expired'),
  tool(82,'compile',doc={'rgl':'','config':{'frameRate':0}}),
  tool(70,'batch_characters',rows=list(range(2,2003)),field='身份',value='乘客'),
  tool(97,'media_semantics',imageSizes={'肖像':[300,200]}),
  tool(98,'export',format='xml',tracks=['bg']),
  tool(99,'export',format='xml',tracks=[]),
  tool(96,'frame',frame=0,doc={
    'rgl':'<bubble>:窗("白#主持","第一句")\n<bubble>:窗("白#主持","第二句")',
    'media':"窗 = ChatWindow(sub_key=['白'],sub_Bubble=[$泡],pos=(0,0),sub_pos=(10,20),sub_end=(210,820))\n泡 = DynamicBubble(pos=(0,0),mt_pos=(10,10),ht_pos=(10,10))"
  }),
 ]
 raw=run('mcp','--project','source.json','--projects','copies',stdin='{\n'+'\n'.join(map(json.dumps,requests))+'\n');rows=[json.loads(s) for s in raw.splitlines()];assert len(rows)==len(requests) and rows[0]['error']['code']==-32700
 r={row['id']:row for row in rows};assert r[2]['result']['tools']==tools and r[3]['result']['contents'][0]['mimeType']=='text/plain' and r[4]['result']['messages'] and r[5]['error']['code']==-32601
 covered=set();data={}
 for req in requests:
  if req['method']!='tools/call':continue
  i=req['id'];name=req['params']['name'];resp=r[i]
  if i in (31,32,33,34,35,39,46,52,53,57,58,69,70,75,76,81,82,84,88,91,99):assert resp['error']['code']==-32602;continue
  assert 'result' in resp,(name,resp)
  v=resp['result']
  if i in (25,28,29,30,38,45,47,48,49,59,60,61,62,63,66,85,86,87,92,93):assert v['isError'] and v['_meta']['code'];continue
  assert not v['isError'],v;d=data[i]=v['structuredContent'];out=schema[name]['outputSchema'];covered.add(name)
  for k,sub in out['properties'].items():
   if 'items' in sub:
    if sub['items']['type']=='string':
     assert all(isinstance(t,str) for t in d[k]);continue
    for item in d[k]:
     for key in sub['items']['required']:
      assert type(item[key]) is {'string':str,'integer':int,'boolean':bool,'object':dict,'array':list}[sub['items']['properties'][key]['type']],(name,k,key)
  for k in out['required']:
   assert k in d and type(d[k]) is {'array':list,'integer':int,'boolean':bool,'object':dict,'string':str,'number':float}[out['properties'][k]['type']],(name,k,type(d.get(k)))
 tl=data[71]['timeline'];assert tl['fps']==24 and tl['totalFrames']==221 and data[71]['ok']
 assert [v['roll'] for v in tl['segments'][0]['scene']['dice']['items']]==[17,20,4]
 assert tl['segments'][1]['scene']['hp']['甲']==dict(max=12,current=11,begin=11,finish=7,delta=-4,start=120,end=216) and not tl['segments'][2]['scene']['hp']
 assert [data[i]['segment']['scene']['dice']['items'][0]['level'] for i in (72,73,74)]==['大成功','无检定','大成功']
 assert sorted(e['code'] for e in data[77]['diagnostics']['errors'])==['E_DICE','E_DICE','E_HITPOINT']
 assert data[79]['items'][0]['text']==data[80]['text']=='早' and data[79]['items'][1]['reason']=='正文为空'
 assert data[83]['frames']==1 and data[83]['width']==640 and not data[83]['generated'] and not data[83]['path'] and data[89]['doc']==data[78]['doc']
 assert not data[90]['missing'] and not data[90]['applied'] and data[90]['revision']==data[89]['revision'] and r[92]['result']['_meta']['code']=='E_RELINK' and r[93]['result']['_meta']['code']=='E_CONFLICT'
 assert data[94]['lines']==2 and len(data[94]['episodes'])==2 and not data[94]['generated'] and data[94]['revision']==data[89]['revision']
 assert data[78]['doc']==data[67]['doc']
 assert data[54]['nextRow']==4 and '身份' in data[54]['editable'] and data[55]['nextRow']==0
 assert [(x['row'],x['name'],x['subtype']) for x in data[55]['items']]==[(4,'乙','default'),(5,'乙','笑')]
 assert not data[56]['applied'] and data[56]['revision']==data[64]['revision']==snap['revision'] and data[64]['doc']['chars']==doc['chars'] and not data[64]['doc']['portraits']
 assert [x['after'] for x in data[56]['changes']]==['乘客','乘客']
 assert [r[i]['result']['_meta']['code'] for i in (59,60,61,62,63,66)]==['E_CHARACTER','E_RANGE','E_CHARACTER','E_CHARACTER','E_CHARACTER','E_CONFLICT']
 new=data[67]['doc'];assert data[65]['applied'] and data[65]['revision']==data[67]['revision']!=snap['revision']
 assert new['chars']==doc['chars'].replace('default\tA','default\t肖像').replace('default\tC','default\t肖像') and new['portraits']=={'甲':{'default':'bai'},'乙':{'default':'bai'}}
 saved_cast=emproject(Path(tmp,'copies/cast-copy.emprojects'))
 assert saved_cast['format']=='emprojects' and saved_cast['version']==3 and {**saved_cast['project'],**saved_cast['doc']}==new
 assert not Path(tmp,'copies/cast-copy').exists(),'单文件工程不应再创建同名文件夹'
 assert json.loads(run('call','character_rows','--project','copies/cast-copy.emprojects','--args','{"query":"肖像"}'))['items'][1]['row']==4
 assert data[50]['nextLine']==data[51]['matches'][0]['line']==2 and data[7]['totalLines']==7 and not data[7]['quiet']
 assert data[43]['nextLine']==4 and len(data[43]['items'])==1 and data[44]['text']=='早' and not data[44]['generated'] and not data[44]['path']
 geometry=data[97]['media']['肖像']
 assert geometry['class']=='Animation' and geometry['pos']==[41,29] and geometry['size']==[150,100] and geometry['scale']==0.5,geometry
 assert covered==schema.keys(),set(schema)-covered
 assert data[7]==snap and data[8]['text']=='[甲]:早' and len(data[12]['stmts'])==2
 assert data[11]['segment']['scene']['bubbles'][0]['persistent'];assert data[20]['doc']['overrides']['lines']['3']['alpha']==0 and '机位:3' in data[20]['doc']['rgl'] and 'mw-pos:3' in data[20]['doc']['rgl']
 assert len(data[96]['chatWindows'])==2 and [len(x['messages']) for x in data[96]['chatWindows']]==[1,2]
 assert data[96]['segment']['scene']['bubbles'][0]['chatHistory']==0
 assert data[23]['doc']['rgl']==doc['rgl']==data[27]['text']==data[37]['doc']['rgl'] and data[27]['restored']>0 and data[23]['revision']!=snap['revision']
 saved_copy=emproject(Path(tmp,'copies/copy.emprojects'))
 assert saved_copy.get('format')=='emprojects' and {**saved_copy['project'],**saved_copy['doc']}==data[23]['doc'] and not Path(tmp,'copies/copy').exists()
 assert json.loads(run('call','state','--project','copies/copy.emprojects'))['revision']==data[23]['revision']
 full_xml=run('export','source.json','--format','xml')
 bg_xml=run('export','source.json','--format','xml','--tracks','bg')
 assert 'BbS1_tx_' in full_xml and 'BbS1_tx_' not in bg_xml and '<track TL.SQTrackAudio' not in bg_xml
 assert 'BbS1_tx_' not in data[98]['content'] and '<track TL.SQTrackAudio' not in data[98]['content']
 run('export','source.json','--format','no',code=2);run('validate','missing',code=2)
 print('tools',len(covered),'responses',len(rows),'requests incl. notification + parse error',len(requests)+1,'saved and reopened; errors and revision guards OK')
 # 临时工程和出片预检目录需要规范化（同时在 text 和 structuredContent 中）。
 assert Path(data[83]['directory']).parent==Path(tmp)
 assert re.search(r'-当前剧本-\d{8}-\d{6}$', data[83]['baseName'] or '')
 assert Path(data[94]['target'])==Path(tmp,'copies/临时演示.rgpj') and len(data[94]['planId'])==16
 normalized=raw.replace(Path(tmp).name,'$TEMP').replace(data[94]['planId'],'$PLAN_BOUND_TO_TEMP')
 return re.sub(r'\d{8}-\d{6}', '$STAMP', normalized)
results=[]
for _ in range(2):
 with tempfile.TemporaryDirectory(dir=base) as tmp:results.append(repeat())
assert results[0]==results[1];print('byte-equivalent normalized stdio transcripts:',hashlib.sha256(results[0].encode()).hexdigest())

