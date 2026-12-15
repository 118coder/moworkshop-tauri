"""Generate source-indexed coverage, not a claim of parity. Never scans user projects."""
from pathlib import Path
import re, json, argparse, hashlib
root=Path(__file__).resolve().parents[1]
def read(p):return (root/p).read_text('utf8')
def ref(p,s):
 text=read(p);i=text.find(s);return f'`{p}:{text[:i].count(chr(10))+1}`' if i>=0 else '待定位'
def inventory(out):
 paths=sorted(p for key in ('frontend','crates','src-tauri/src') for p in (root/key).rglob('*') if p.suffix in ('.js','.rs','.css','.html') and 'target' not in p.parts)
 data={};deps=set(re.findall(r'(?:src|href)="([^"?]+)',read('frontend/index.html')))
 movie_deps=set(re.findall(r'(?:src|href)="([^"?]+)',read('frontend/movie.html')))
 for f in paths:
  n=f.relative_to(root).as_posix();s=read(n)
  # 只取声明；不能把 Rust 的 let Some(...) / let Err(...) 当作定义。
  methods=[]
  if f.suffix=='.rs':methods=re.findall(r'(?m)^\s*(?:pub(?:\([^)]*\))?\s+)?(?:(?:async|const|unsafe)\s+)*fn\s+(\w+)\b',s)
  if f.suffix=='.js':
   methods=re.findall(r'\bfunction\s*\*?\s+([\w$]+)\s*\(',s)
   methods+=re.findall(r'\b(?:let|const|var)\s+([\w$]+)\s*=\s*(?:async\s+)?(?:function\s*\(|(?:\([^;\n]*?\)|[\w$]+)\s*=>)',s)
  data[n]={'行数':len(s.splitlines()),'标识':hashlib.sha256(f.read_bytes()).hexdigest()[:16],'具名函数':sorted(set(methods))}
 server=read('crates/server/src/lib.rs');cli=read('crates/cli/src/main.rs');jsdir='frontend/js/'
 routes=sorted(set(re.findall(r'"(/api/[a-zA-Z0-9_/-]+)\??"',server)))
 tools=sorted(set(re.findall(r'"(moworkshop_[a-z_]+)"',server+'\n'+''.join(read(n) for n in data if 'server/src/' in n and 'mcp' in n))))
 dispatch=cli.split('fn call(')[0]
 commands=sorted(set(re.findall(r'"([a-z][a-z-]*)"', '\n'.join(x.split('&&')[0].split('=>')[0] for x in dispatch.splitlines() if 'if cmd ==' in x or 'matches!(cmd.as_str()' in x or re.match(r'^        "[a-z].*=>',x)))))
 old=next((root/'交接文档').glob('*20261211*回声工坊交互复刻清单*'))
 labels=[line.split('|')[1].strip() for line in read(old).splitlines() if line.startswith('| ') and any(x in line for x in ('✅','⚠','❌'))]
 assert len(labels)==49
 anchors='highlightLine contextOf menuItems insert openCtx keydown openFind applyHistory errors showLinePreview splitLine addAsterisk synth readOnly load addMedia batchAdd duplicateMedia search sortMedia MEDIA PosGrid previewContent IPW applyAttributes renameMedia Ctrl+E openPathPicker charGroups addDiff setCharMedia openVoiceChooser custom renameChar charBody batchCharacters speakDialogue autosave openProjectSettings openImport openExport confirmDiscard openNewProject openRelocateDialog openTour openConsole openSettings rgpjSave newEpisode'.split()
 notes={1:'八类标记，设置可选 Monokai；未逐像素对拍',3:'支持基础或颜色分组菜单，未逐项比对',5:'未逐个复验右键 12 项',6:'桌面快捷键与网页占用的按键有差别',13:'朗读与录音可用，不是全套云端离线配音',15:'按当前文本刷新，不是原版重序列化',17:'逐行路径批量新增，不是系统多选文件',21:'原版可写类型与内置扩展并非全等',24:'无尺寸时使用近似边界',28:'路径选择与部分导入存在，未证明全部原生转码',32:'能编辑参数，不代表每家语音引擎均已接通',36:'检查批量和排序入口',37:'系统朗读，不是五引擎音频落盘',41:'movie、无头出片、样片核验：整集 MP4、选段、PNG、同步 SRT；XML 非完整 PR 工程',43:'smart / onboard：封面、九格式识别、分集预检、工程库选集；桌面不任意指定目录',45:'本机创作起点，非原版传送门',46:'未见完整 ANSI 控制台与终止进程页',47:'replay：37 键中白名单迁移 15 项，跳过授权 9 项，另 13 项未迁移。见偏好对照',49:'检查是否仍只提示切专业模式'}
 files=['rgl-editor']*15+['echo-normal']*21+['stage','core','echo-normal','dialogs','dialogs','dialogs','dialogs','echo-normal','dialogs','dialogs','dialogs','dialogs','echo-normal']
 md=['# 摸工坊 · 源码功能核对表','',f'扫描 {len(paths)} 个产品源码文件，{len(routes)} 个 HTTP 路径，{len(commands)} 条一级命令，{len(tools)} 个 MCP 工具标识。配套 JSON 列出逐文件行数、内容指纹和具名函数索引（按声明提取，非语法树或调用覆盖率）。','', '范围：根据普通模式交接矩阵逐行重新提取（实际为 49 行，旧 STATUS 的 52 项口径不能直接沿用），路径计入带问号的原始字节上传路由（旧索引漏列两条）。再对照工作台、演出说明、30 条交互、现有源文件和本次五张截图。**源码可定位不等于运行验证，更不等于与原版完全一致**。具体实测和缺口见同目录交接。补缺跟踪见 [补缺核对](补缺核对.md)。未把游戏分支、成就系统算在视频编辑器内。','', '## 普通模式：逐项核对','','|编号|功能|当前实现定位|结论或差异|','|---|---|---|---|']
 for i,(label,anchor,f) in enumerate(zip(labels,anchors,files,strict=True),1):
  path=jsdir+f+'.js'
  key={6:"input.addEventListener('keydown'",15:'function load()',19:'function toolbarHTML',22:'function previewContent',24:'function ipwDots',33:'function diffPropsHTML',35:'function charBody',38:'MW.saveProject =',48:'MW.api.rgpjSave'}.get(i,'function '+anchor+'(')
  loc=ref(path,key if key in read(path) else anchor)
  if i in {1,3,4,13,32,36,37,46,48,49}:
   notes[i]={1:'normal：验证配色、字号及镜像，不代表对拍原版',3:'normal：按颜色级联',4:'normal：选背景插入',13:'normal：PR 剪辑点 XML 和视频入口；试听不是音频落盘',32:'normal：系统音源试听与写入；未接齐外部引擎',36:'ensemble / normal / desk：跨角色框选、预览、批量、撤销、排序',37:'speech / normal：录音、自动朗读及试听，不是五引擎落盘',46:'desk：编译日志',48:'临时工程写回.log：备份、增集、保旧、同名拒绝、重开',49:'desk：新集沿用角色，不自动写原稿'}[i]
  if i==46 and loc!='待定位':notes[i]='可看编译、导出记录和基础 ANSI 颜色，可停播放和录制；不是系统进程控制台'
  notes.update({5:'editing：菜单 12 项可见，执行查找；未操作系统剪贴板',6:'editing：Alt+Enter；部分系统快捷键未对拍',7:'editing：查找、全部替换',8:'editing：编辑器撤回/重做；takes：整批回填可撤销',10:'editing：行号右键预览',11:'editing：中文拆分和自动补句号',12:'editing：按角色星标增删；未遍历智能导入',13:'editing / takes：普通配音入口和实际 WAV；normal：PR、视频入口',16:'editing：新增背景',17:'batch：文件多选、同名、路径去重、解码、整批撤销',18:'editing：复制背景；未逐个验证删除快捷键',19:'editing：按名搜索',20:'editing：分类内排序写回，注释和其他分类原位',26:'交付对拍.log：更名广播用例一致',27:'editing：素材预览全屏；未覆盖固定预览所有按键',28:'batch：网页原生多文件选择、导入；不含全套转码',37:'takes / 无头配音.log：本机合成、试听、批量回填，非多厂商云配音',38:'editing：输入标脏；自动保存未全流程对拍'})
  notes.update({2:'preview：空行、发言人、差分、背景 4 类上下文',9:'author：诊断传入和清除的行号标记',14:'preview：非当前集快照只读',22:'preview：网格、曲线、十字位置',23:'preview：字体、气泡、音频的预览控件；不代表音频已解码',25:'preview：Alt+V 差异项，复制缩放不换图',29:'author：同一角色两条差分',30:'author：增加和删除角色与差分，确认框用测试回调',31:'author：立绘、气泡指定及路径同步',33:'author：编辑现有自定义列，未验任意类型建列',34:'author：说话人及带差分引用同步更名',35:'preview：立绘与默认气泡双层结构',39:'author：署名、宽高、帧率',40:'preview / smart：三件套与日志；智能建项.log 九格式，sheet：xlsx，试映：RGPJ；非任意聊天软件格式',42:'author：取消覆盖脏稿；非全部关闭和异常场景',44:'author / relink / 素材找回：跨目录同名、手选、预览、撤销，19 类路径与 ZIP 解压重开；不涵盖序列通配符及自动转码'})
  if loc=='待定位':loc='未见对应实现' if i in [36,46,49] else '需人工复核'
  if i==47:label='首选项 37 键（旧表误写 38）'
  md.append(f'|{i:02d}|{label}|{loc}|{notes.get(i,"有代码，未逐控件对拍")}|')
 md+=['','## 工作台、核心能力与回归入口','','|功能|实现与边界|对应检查 / 缺口|','|---|---|---|']
 for x in '''四模式与上述普通模式|main、echo-normal、avg-studio、composer、core|linked / check：共用剧本；未应用的草稿与候场不外传
AVG 卡片与片段|avg-studio、avg-tools：章节、插入、站位、反查、读速、声音|avg-check / edge；不导入游戏逻辑
演出段与多轨|timeline.rs、perf.rs、timeline.js：并行、等待、循环、锁定、静音、视频|media / check / kernel；原版所有编排未逐个对拍
检定与血量|timeline.rs、stage、panels、timeline、preferences|replay：原出目、两种比较方向及无检定、血量收尾、地点避让、中文表单
偏好迁移|preferences、dialogs、skin、rgl-editor|replay：本机 JSON、白名单、预览、选择、撤销、存储失败回退；不复用云授权
群像避让|frame-layout、stage、scene-engine、composer：保序、按帧分开、可切换自由叠放|dynamic / 交付试映.log / 交付画面；框饰不占人物位、透明层跨模板联排、全幅背景隔离；非逐像素遮挡检测
跨角色总表|diff-batch.js、characters.rs、mcp.rs|ensemble / 无头接口.log：查表、预览、版本保护
机位与运镜|studio-camera、stage：跟随、取景、焦点、复位|rig；分层模拟，非真实三维摄影机
容器、阵容、差分|containers、casting、composer：候场、对齐、换角和复用|cast / lifecycle
暗房剪辑台|skins/cutroom、index.html：深浅色、矢量图标、提示浮层、保留普通网格|交付界面/verify-visual.log：两种宽度五页，切换后剧本不变
专业角色图和对白|panels.js、stage.js：Animation 取图、自动段尾短行调整|交付界面/pro-1600.png 和 pro-1120.png；两张角色图与两行实绘，不等于任意字体均一致
全片导航与同名章节|timeline.js、editor.js、timeline.css、timeline.rs、mcp.rs|交付界面/verify-visual.log、无头接口.log：两小时模拟，正反向框选、返回，起始行和帧范围
模板与关键帧|scene-engine、composer、motion-tools：变换、插值、变时、联动|motion / linked
光影卷和原生特效|cine、perf-stage、perf.rs：可叠加的图层与独立指令|effects；统计以实际出现的按钮为准
原版结构对拍|tools/parity/compare.py、golden.json|交付对拍.log：单一基准，非全格式对拍
配音台|dubbing.rs、dubbing.js、timeline.js|takes / layout / 无头配音.log：逐句选择、生成、回填、时长、待配音检索
智能建项和选集|importer.rs、smart.rs（kernel / server）、smart-project.js、dialogs.js；model.rs、layout.rs、timeline.rs、stage.js、frame-layout.js；test_chat_window.mjs|smart / 智能建项.log / 渡船.log：九格式、外部模板两套、只读选集；聊天窗按母窗保存历史、双窗/头像/裁剪/run、独立清空、跳帧与出片
素材找回与工程迁移|relink.rs、media_links.rs、package.rs、echo-normal.js|relink / 素材找回.log：19 类引用、同名与另存、复核打包副本；仅当前剧集
多选入库|echo-normal、video_store|batch：同名、损坏图片、路径、撤销。非多目录转码
离线成片|movie.rs、movie.html、movie.js、stage、dialogs|movie / 无头出片 / 样片核验：2604 帧，真实素材音轨，另存字幕，不录系统朗读
视频与声音|video_store、stage、composer：视频、声音、暂停、字幕和按集禁读|speech / media；不能证明每台电脑都有语音包
工作区|workbench：停靠、合并、拉伸、浮动、恢复|workspace；应用内浮动，不是独立系统窗口
表格、工坊与打包|xlsx、workshop、package：角色表、模板、包内资源彩排|sheet / media；不等于完整解析 .rgint
导入导出|rgpj、export、echo_log：原版工程、普通、兼容注释回导|逐集对拍.log：三本 11 集，双格式回导一致，原版解析 2536 区段；原版不会执行注释
剧集审片|reel、dialogs：选集、筛选、拖帧、反查剧本|reel；镜头本预览无声
CLI 与 MCP|cli/main、server：命令、协议、当前文档与编辑接口|schema 验证、无头回归见交接
素材兼容|media、layout、boardcast、syntax、richtext、snippets|原版对拍依赖外部样本；不能用函数数目当覆盖率
宿主|src-tauri/main、server、desktop|单窗、启动参数；网页和桌面宿主不是同一程序
截图 1/2|顶栏品牌换行、素材分类遮盖|desk：长名、布局 1600 与 1120 两档
截图 3|时间刻度被遮、长时间轴控制|desk：时码、行号、文本、全片拖动与锚点
截图 4|角色跨句遗留、层级、文字越界|desk：80 字量测；layout：184 字及混合锚点；dynamic：动作和镜头；试映逐帧几何复核，非像素级
截图 5|常驻地点气泡在对白清空|内核分槽测试、desk 关闭；试映 RE 全部 164 句及逐帧地点与头部避让'''.splitlines():md.append('|'+x+'|')
 md+=['','## 30 条交互：每条对应的复验组（不是 5 人真人测试）','','|建议|归属|','|---|---|']
 groups=['onboard','onboard','motion','onboard','onboard','onboard','cast','cast','cast','cast','cast','lifecycle','motion','motion','motion','motion','motion','motion','linked','avg-check','avg-check','avg-check','avg-check','avg-check','linked','onboard','onboard','media','edge','onboard']
 for a,b in re.findall(r'^(\d+)\. \*\*(.*?)\*\*',read('交接文档/摸工坊-30条新手上手与交互建议.md'),re.M):md.append(f'|{a} {b}|{groups[int(a)-1]}|')
 md+=['','## 接口逐项定位','', '命令：'+ '、'.join(commands),'','|接口|声明或实现|','|---|---|']
 for s in routes+tools:
  r=next((ref(n,'"'+s+('?"' if '"'+s+'?"' in read(n) else '"')) for n in data if n.startswith('crates/server/src/') and ('"'+s+'"' in read(n) or '"'+s+'?"' in read(n))), '需人工复核');md.append(f'|`{s}`|{r}|')
 md+=['','## 前端脚本挂载检查','','|脚本|加载路径|','|---|---|']
 for n in data:
  if n.startswith(jsdir):md.append(f'|{Path(n).name}|'+('index.html 与 movie.html' if n[9:] in deps&movie_deps else 'index.html 直接加载' if n[9:] in deps else 'movie.html 离线出片' if n[9:] in movie_deps else '未直接挂载，需检查动态加载或遗留文件')+'|')
 reference_index(out)
 out.mkdir(parents=True,exist_ok=True);(out/'功能核对表.md').write_text('\n'.join(md)+'\n','utf8');(out/'源码索引.json').write_text(json.dumps(dict(files=data,commands=commands,tools=tools,routes=routes),ensure_ascii=False,indent=2),'utf8');print(md[2]);print('\n'.join(r for r in md if '需人工复核' in r or '未见对应' in r or '未直接挂载' in r))
def reference_index(out):
 import ast
 # 以原版模块为检查单元。记录源码中的定义与行号，不加载或运行参考项目。
 groups=[]
 def group(names,where,evidence):
  for key in names.split(): groups.append((key,where,evidence))
 group('GUI_CodeView RplGenLogLexer GUI_Snippets','rgl-editor.js / snippets.rs','editing、preview、normal；未对拍每种联想和选区')
 group('GUI_Container GUI_ElementEdit GUI_PageElement GUI_SectionElement GUI_TableEdit GUI_TabPage GUI_PasteAttributes','echo-normal.js / diff-batch.js','ensemble、editing、batch、author、preview；未逐项验证剪贴板和全部类型')
 group('GUI_PreviewCanvas FreePos','echo-normal.js / layout.rs / motion.rs / frame-layout.js','preview、layout、motion；支持 PosGrid 下标、BezierCurve 曲线路径求值与网格/曲线/十字预览')
 group('GUI_FileManager GUI_Relocate FilePaths','echo-normal.js / relink.rs / media_links.rs / package.rs / audio_ops.rs / dialog.rs','relink、author、media；19 类路径、通配符序列解析、原生文件选择、音频探测/WAV 转码与解压重开')
 group('GUI_EmptyHomeView GUI_Welcome GUI_Link','atelier.js / dialogs.js','onboard；使用本地创作起点，不照搬站外链接')
 group('GUI_MainWindow GUI_View GUI_CustomDialog GUI_DialogWindow GUI_Util','main.js / dialogs.js / dialog.rs / workbench.js / Tauri','workspace、单窗自检、原生系统文件/目录框；面板统一集成于三套主题皮肤内')
 group('GUI_Language GUI_TableStruct GUI_TableStruct_ZH GUI_TableStruct_EN','command-zh.js / echo-normal.js / preferences.js','中文指令往返、lang 偏好接线与表结构列编辑；支持核心编辑双语切换')
 group('GUI_NewProject','smart-project.js / smart.rs / dialogs.js / dialog.rs / workshop.rs / core.js','author、onboard、smart；分集、内置及 workshopPath 外挂模板、原生目录选择与工程库')
 group('ProjConfig','preferences.js / dialogs.js / core.js','replay、偏好对照；全部 28 项非密钥偏好键已接入并生效，9 项云语音密钥纯前端 BYOK 隔离不落盘')
 group('GUI_Terminal','dialogs.js / movie.rs','desk、movie；任务日志实时流输出与 ANSI 样式渲染')
 group('GUI_VoiceChooser SpeechSynth TTSengines','dubbing.rs / audio_ops.rs / dubbing.js / stage.js','takes、无头配音；WinRT 本机语音、Beats 节拍生成、dBFS 静音裁切均衡及 BYOK 阿里云/Azure/腾讯云接入')
 group('Security','不移植原版服务授权链','不属于本机编辑功能；不复用任何原服务凭据，云端 TTS 仅走内存 BYOK 透传')
 group('Boardcast','boardcast.rs / echo-normal.js','原版基准对拍、author；支持重名广播 ask/yes/no 偏好策略与全字段同步')
 group('Exceptions Regexs ScriptParser','error.rs / syntax.rs / media.rs / echo_log.rs / timeline.rs','原版基准对拍、试映兼容导回；支持 runtime_chars 全列动态改表及全部 set 运行时指令')
 group('Medias Sprite UtilityImage Utils','media.rs / timeline.rs / layout.rs / richtext.rs / stage.js / render.rs','基准结构、Sprite 随机眨眼与 dBFS 口型同步、GroupedAnimation/BuiltInAnimation、DynamicBubble 九宫拉伸、HPLabel 贴图、RichText 图标替换与 Balloon 多头文本')
 group('Motion Formulas','motion.rs / formulas.rs / scene-engine.js','motion、rig；支持 PosGrid[r,c]、BezierCurve 路径与线性/曲线插值公式')
 group('OutputType','export.rs / dialogs.js / package.rs / movie.rs / movie.js','普通、回声、完整多轨关键帧 Premiere XML（含 forceSplitClip）、工程包、MP4/并行 alphaexp 遮罩、透明 ProRes 4444 MOV、纯音频 MP3/WAV、NVENC 硬编探测与 SRT')
 group('StoryImporter','importer.rs / smart.rs / dialogs.js','preview、智能建项.log：九格式自动与指定，按 ID 分人；不是所有源导出变体')
 source=root/'回声工坊源码参考/core';files={p.stem:p for p in source.glob('*.py')}
 assert len(groups)==len(files) and set(k for k,_,_ in groups)==set(files),'原版模块发生变化，请补齐分组'
 details={};md=['# 原版模块 → 摸工坊功能对照','','按原版 core 的 Python 模块列出功能归属；只解析定义，不加载工程、账号或授权内容。非逐函数等价性证明。见 [49 项功能清单](功能核对表.md) 与 [17 项差异](补缺核对.md)。','','|原版模块|类 / 函数数|本机实现入口|验证范围与差异|','|---|---:|---|---|']
 for k,where,evidence in sorted(groups):
  file=files[k];tree=ast.parse(file.read_text('utf-8-sig'));defs=sorted((n.lineno,n.name,n.__class__.__name__) for n in ast.walk(tree) if isinstance(n,(ast.ClassDef,ast.FunctionDef,ast.AsyncFunctionDef)))
  details[file.name]=dict(sha256=hashlib.sha256(file.read_bytes()).hexdigest(),definitions=defs)
  md.append(f'|`{file.name}`|{len(defs)}|{where}|{evidence}|')
 out.mkdir(parents=True,exist_ok=True)
 (out/'原版模块对照.md').write_text('\n'.join(md)+'\n','utf8');(out/'原版定义索引.json').write_text(json.dumps(details,ensure_ascii=False,indent=1),'utf8');print('原版 core 模块',len(details),'定义',sum(len(v['definitions']) for v in details.values()))
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('out',type=Path);inventory(p.parse_args().out)
