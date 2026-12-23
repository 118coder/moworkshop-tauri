/* Layer: domain
 * Responsibility: Plain-Chinese documentation registry for Tab completion commands, settings keys, effects, and dynamic contexts (no DOM, no app state).
 * Exposes: MW.CommandDocs = { COMMAND_DOCS, docForItem }.
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});

  const COMMAND_DOCS = {
    // 一级指令
    '对话行': { desc: '让角色或旁白说出一段台词，可继续在 [ ] 内选角色与差分，句尾挂 {音效}。', ex: '[角色.差分]:台词内容{音效}', next: 'Tab 选角色' },
    '停顿': { desc: '让画面静止等待指定帧数（30 帧 = 1 秒），不切换立绘或背景。', ex: '<等待>:30', next: 'Tab 选帧数' },
    '切换背景': { desc: '更换当前场景背景图；可先在标签内插切换效果（如交叉溶解、黑场）。', ex: '<背景>:背景名', next: 'Tab 选背景' },
    'AVG 分段': { desc: '标记一个新的 AVG 片段起点，便于按片段预览、定位和编排镜头。', ex: '# mw-fragment 片段名' },
    '常驻立绘': { desc: '在固定位置长期显示立绘（最多 8 个槽位 AmS1–AmS8），不随说话自动避让；选 NA 清空。', ex: '<立绘>:(立绘名) 或 NA', next: 'Tab 选立绘' },
    '常驻气泡': { desc: '在固定位置显示常驻气泡或聊天窗（最多 8 个槽位 BbS1–BbS8）；选 NA 清空。', ex: '<气泡>:气泡名("头","正文")', next: 'Tab 选气泡' },
    '背景音乐': { desc: '播放或切换当前 BGM（选 stop 停止播放），可配合全局淡入淡出。', ex: '<背景音乐>:曲目名 / 停止播放', next: 'Tab 选音乐' },
    '设置': { desc: '修改此行之后的默认播放参数（切换效果、时长、语速、动画曲线、互动规则等）。', ex: '<设置:参数名>:取值', next: 'Tab 选参数' },
    '修改角色表': { desc: '在剧本运行到这里时动态修改某角色某差分的自定义列内容（如好感度、SAN 值）。', ex: '<角色表:角色.差分.列名>:新值', next: 'Tab 选角色' },
    '移动媒体': { desc: '把某个自由位置、立绘、气泡或背景平移到新坐标或点网格位置。', ex: '<移动:对象名>:目标位置', next: 'Tab 选对象' },
    '清空聊天窗': { desc: '清空指定聊天窗（ChatWindow）内已堆积的历史对话条目。', ex: '<清空聊天窗>:聊天窗名', next: 'Tab 选聊天窗' },
    '血量动画': { desc: '播放 TRPG 血条/理智值变化动画：(标签,上限,起始值,结束值)。', ex: '<血量>:(HP,10,10,5)' },
    '骰子动画': { desc: '播放 TRPG 骰子检定动画：(检定名,面数,目标值,掷出结果)，支持连续多枚。', ex: '<骰子>:(侦查,100,50,75)' },
    '互动': { desc: '开启、关闭或配置双人/多人交替站位、主角模式与立绘镜像翻转。', ex: '<互动:双人交替>:开启', next: 'Tab 选子命令' },
    '全局变声': { desc: '从此行起对后续台词语音应用声音魔术预设（如机器人、电话音、混响）。', ex: '<全局:音效魔术=预设名>', next: 'Tab 选预设' },
    '自定义音效预设': { desc: '定义一个可复用的自定义变声预设名称与参数，之后可在全局或单句中调用。', ex: '<音效预设:名称=基底 强度=75 音高=-3 回声=20>' },
    '节奏音': { desc: '从此行起为台词启用打字/节奏音效，支持单音或最多 5 个音效的随机打字音池。', ex: '<全局:节奏音=预设名>', next: 'Tab 选节奏音' },
    '特效': { desc: '插入统一特效动作（滤镜、闪白、震屏、镜头、粒子、转场、幕布、视频、道具等）。', ex: '<特效:动作=目标>:时间=(0,24),强度=(1,1)', next: 'Tab 选分类' },
    '演出段': { desc: '包裹一段可独立管理与预览的演出区块（开始/结束/停止）。', ex: '<演出段>:start', next: 'Tab 选动作' },
    '定时': { desc: '控制紧随其后那一行指令的时间区间、持续时长或所在轨道号（规范参数，不再使用 hold）。', ex: '<定时>:时间=(0,30),轨道=1 或 时长=30', next: 'Tab 选时间/时长' },
    '演出模板': { desc: '引用在演出台制作并保存的复合演出模板（JSON 结构）。', ex: '<演出模板>:{...}' },
    '注释': { desc: '写入不会在成片中显示的备注文字，适合记录导演说明或分镜提示。', ex: '# 这里写备注' },

    // 设置项
    'am_method_default': { desc: '设置立绘出现或切换时的默认过渡效果。', ex: '直接替换 / 交叉溶解 / 淡入淡出' },
    'bb_method_default': { desc: '设置对话框气泡出现或切换时的默认过渡效果。', ex: '直接替换 / 交叉溶解 / 淡入淡出' },
    'bg_method_default': { desc: '设置切换背景图片时的默认转场效果。', ex: '直接替换 / 交叉溶解 / 黑场 / 白场' },
    'tx_method_default': { desc: '设置台词文本的默认出现方式。', ex: '全部 / 逐字 / 逐行 / 滚动' },
    'speech_speed': { desc: '无配音句子的自动朗读速度（每分钟字数，越大越快；默认 220）。', ex: '220 / 300 / 600' },
    'asterisk_pause': { desc: '每句台词结束后的默认停顿帧数（30 帧 = 1 秒；默认 20）。', ex: '20（约 0.67 秒）' },
    'inline_method_apply': { desc: '指定写在台词 [角色]<效果>: 里的行内切换效果作用在谁身上。', ex: '全部 / 立绘 / 气泡 / 禁用' },
    'method_protocol': { desc: '什么情况下跳过默认切换效果，避免同一角色连说时反复闪烁。', ex: '完全一致 / 同一角色 / 同一差分名 / 禁用' },
    'secondary_alpha': { desc: '非当前发言角色的立绘不透明度（0–100，默认 60）。', ex: '60（略微变淡突出发言人）' },
    'secondary_brightness': { desc: '非当前发言角色的立绘亮度（0–100，默认 100 不变暗）。', ex: '100（保持原亮度）' },
    'am_dur_default': { desc: '默认立绘切换动画持续帧数（默认 10）。' },
    'bb_dur_default': { desc: '默认气泡切换动画持续帧数（默认 10）。' },
    'bg_dur_default': { desc: '默认背景转场持续帧数（默认 10）。' },
    'tx_dur_default': { desc: '默认文字逐字/逐行显示节奏参数（默认 5）。' },
    'formula': { desc: '全局运动与渐变插值使用的缓动动画曲线。', ex: '线性 / 二次 / 正S形 / 正弦' },
    'dialog_mode': { desc: '切换普通对话或双人交替/主角互动模式。', ex: 'normal / turn / host / off' },
    'interactive_mode': { desc: '同 dialog_mode，用于开启或退出互动站位系统。', ex: 'normal / turn / host / off' },
    'mirror_left': { desc: '开启后自动水平镜像翻转位于屏幕左侧的角色立绘。', ex: 'on / off' },
    'mirror_right': { desc: '开启后自动水平镜像翻转位于屏幕右侧的角色立绘。', ex: 'on / off' },
    'major_side': { desc: '互动模式下首位角色或主角默认站立在左席还是右席。', ex: 'left / right' },
    'host_char': { desc: '指定主角互动模式下的固定主角角色名。' },
    'interactive_host': { desc: '同 host_char，指定互动模式固定主角角色。' },
    'weaken_type': { desc: '互动模式下非发言角色采用的弱化表现方式。', ex: '变暗 / 半透明 / 模糊 / 退场 / 保持' },
    'interactive_weaken': { desc: '同 weaken_type，设置非发言角色弱化方式。' },
    'weaken_rate': { desc: '互动弱化过渡的响应速度百分比（默认 65）。' },
    'portrait_in': { desc: '互动模式下角色入场滑入动画持续帧数（默认 15）。' },
    'portrait_out': { desc: '互动模式下角色退场动画持续帧数（默认 15）。' },
    'portrait_dist': { desc: '互动模式下角色入场/退场滑动的像素距离（默认 64）。' },
    'interactive_exit_method_default': { desc: '设置互动模式角色退场的全局预设（与“默认立绘切换”同一套 <方法=帧数> 语法）。没有单独指定退场效果时自动使用这里；未写帧数沿用退场时长。', ex: '<slidefade> / <fade=12> / <slide> / <replace>' },
    'seat_system': { desc: '同场席位制：single 单席切换，double 双席同屏对称站位。', ex: 'single / double' },

    // 曲线 / 作用对象 / 协议
    'linear': { desc: '匀速变化，无加速或减速，回声工坊默认曲线。' },
    'quadratic': { desc: '先慢后快（二次加速），适合蓄力冲出或退场。' },
    'quadraticR': { desc: '先快后慢（二次减速），适合自然刹停与入场落位。' },
    'sigmoid': { desc: '两头慢、中间快的对称 S 形平滑缓动。' },
    'right': { desc: '偏向末尾减速的右 S 形曲线。' },
    'left': { desc: '偏向开头加速的左 S 形曲线。' },
    'sincurve': { desc: '柔和自然的正弦往复平滑曲线。' },
    'both': { desc: '行内效果同时作用于立绘和气泡。' },
    'animation': { desc: '行内效果只作用于角色立绘，不影响气泡。' },
    'bubble': { desc: '行内效果只作用于气泡，不影响立绘。' },
    'none': { desc: '禁用此项默认行为。' },
    'identical': { desc: '仅当角色与差分名完全一致时跳过默认切换效果。' },
    'charactor': { desc: '同一角色连续发言（哪怕换了表情差分）时不触发切换动画。' },
    'subtype': { desc: '同一差分名连续出现时不触发切换动画。' },

    // 文字 / 背景 / 立绘切换方法
    '<all=>': { desc: '整句文字立刻全部显示出来。' },
    '<w2w=>': { desc: '逐字打字机效果，填入每字间隔帧数（如 2）。', next: 'Tab 选间隔帧' },
    '<l2l=>': { desc: '逐行依次浮现，填入每行间隔帧数。', next: 'Tab 选间隔帧' },
    '<run=>': { desc: '文字滚动推进显示。', next: 'Tab 选帧数' },
    '<replace=>': { desc: '无过渡直接替换（可填延迟帧数，0 = 立即）。' },
    '<delay=>': { desc: '等待指定帧数后再直接切换。' },
    '<cross=>': { desc: '前后画面交叉溶解淡入淡出。' },
    '<black=>': { desc: '先渐暗至黑场再渐亮进入新画面。' },
    '<white=>': { desc: '先渐亮至白场再进入新画面，适合闪回或转场。' },
    '<push=>': { desc: '新画面把旧画面推出屏幕。' },
    '<cover=>': { desc: '新画面直接滑动覆盖在旧画面上方。' },
    '<black_pass_left_minor=>': { desc: '立绘/气泡从左侧淡入滑入，离开时向右淡出。' },
    '<black_leap_down_minor=>': { desc: '立绘/气泡从上方轻跃入场并淡出。' },
    '<shake_in_minor=45>': { desc: '带轻微抖动震颤的入场强调效果。' },

    // 富文本标签
    'b': { desc: '开启粗体显示，配合 [/b] 结束。' },
    'i': { desc: '开启斜体显示，配合 [/i] 结束。' },
    'u': { desc: '开启下划线，配合 [/u] 结束。' },
    'x': { desc: '开启删除线，配合 [/x] 结束。' },
    'fg:': { desc: '设置后续文字前景色（十六进制色值如 #FF0000），配合 [/fg] 结束。', next: 'Tab 选颜色' },
    'bg:': { desc: '设置后续文字底纹背景色，配合 [/bg] 结束。', next: 'Tab 选颜色' },
    'fs:': { desc: '临时改变后续文字字号（像素），配合 [/fs] 结束。', next: 'Tab 选字号' },
    '#': { desc: '在气泡正文里强制换行。' },
    '/b': { desc: '结束粗体。' }, '/i': { desc: '结束斜体。' }, '/u': { desc: '结束下划线。' },
    '/x': { desc: '结束删除线。' }, '/fg': { desc: '恢复默认文字颜色。' },
    '/bg': { desc: '清除文字底纹色。' }, '/fs': { desc: '恢复默认字号。' },
    '.': { desc: '继续指定该角色的表情差分名。', next: 'Tab 选差分' },
    ',': { desc: '在同一句里继续添加另一位同屏发言角色（最多 10 人）。', next: 'Tab 选角色' },

    // 互动子命令
    'host': { desc: '主角模式：固定一位主角在主位，其余角色按顺序轮换到对面席位。' },
    'mirror': { desc: '立即翻转指定方位或角色的立绘朝向。' },
    'clear': { desc: '让指定角色或一侧席位的立绘从互动舞台退场。' },
    'settings': { desc: '统一配置互动站位席位制（单席 / 双席）。' },
    'off': { desc: '退出互动模式，恢复普通默认站位。' },
    'on': { desc: '开启该互动子模式，从此行起生效。' },
    'single': { desc: '同场单席制：同一时间只保留 1 个主席位。' },
    'double': { desc: '同场双席制：左右双席对称站位，支持自动镜像。' },
  };

  function docForItem(ctx, it) {
    if (!it || it.header || it.seponly) return null;
    if (it.desc) return { desc: it.desc, ex: it.ex || '', next: it.next || '' };
    if (it.group) return { desc: `展开「${it.label.replace(/\s*›$/, '')}」分类查看具体可选项。`, ex: '', next: 'Enter / 点击展开' };
    if (it.back) return { desc: '返回上一级分组列表。', ex: '', next: 'Enter / 点击返回' };
    if (it.act === 'done') return { desc: '结束当前指令的参数补全并关闭菜单。', ex: '', next: 'Enter / Esc 结束' };
    if (it.act === 'customAb') return { desc: '手动输入自定义的切换效果名称，自动包裹为 <效果名=>。' };
    if (it.act === 'customExit') return { desc: '手动输入互动退场方法或方法=帧数（如 fade=12），自动包裹为 <…>。' };
    if (it.act === 'importSE') return { desc: '填入外部音效文件完整路径，插入 {路径} 到句尾。' };
    if (it.act === 'importBGM') return { desc: '填入外部背景音乐文件完整路径。' };
    if (it.act === 'colorPicker') return { desc: '弹出调色板选择任意 RGB 颜色并插入十六进制色值。' };

    const key = String(it.snippet || '').trim();
    if (COMMAND_DOCS[it.label]) return COMMAND_DOCS[it.label];
    if (COMMAND_DOCS[key]) return COMMAND_DOCS[key];

    switch (ctx?.type) {
      case 'charactor': return { desc: `选择角色「${it.label}」；可继续按 Tab 选表情差分或添加同屏角色。`, next: 'Tab 选差分 / 下一人' };
      case 'subtype': return { desc: `使用该角色名为「${it.label}」的表情差分。` };
      case 'background':
        if (key === 'black') return { desc: '将背景切为纯黑底色（常用于黑场转场或序幕）。' };
        if (key === 'white') return { desc: '将背景切为纯白底色（常用于闪回或结尾）。' };
        return { desc: `切换到工程背景媒体「${it.label}」。` };
      case 'animation':
        if (key.endsWith(':NA')) return { desc: '清除并隐藏当前常驻立绘层全部立绘。' };
        return { desc: `在常驻立绘层显示媒体「${it.label}」。` };
      case 'bubble':
        if (key.endsWith(':NA')) return { desc: '清除并隐藏当前常驻气泡。' };
        return { desc: `使用气泡/聊天窗「${it.label}」，插入后光标停在引号内填写标题或正文。` };
      case 'bgm':
        if (key === 'stop') return { desc: '停止当前正在播放的背景音乐（若有全局淡出会平滑淡出）。' };
        return { desc: `播放工程背景音乐「${it.label}」。` };
      case 'audio':
      case 'audio|tx_met':
        if (key === '{*}') return { desc: '标记该句需要 AI 语音合成配音（播放时按合成音频时长推进）。' };
        if (key === '{NA}') return { desc: '显式声明本句不播放音效。' };
        return { desc: `将工程音效「${it.label}」挂到本句末尾播放。` };
      case 'chatwindow': return { desc: `清空聊天窗「${it.label}」中的历史消息记录。` };
      case 'at_time':
        if (key.includes('duration=')) return { desc: '按持续帧数定时（规范参数 duration=），下一步按 Tab 选择常用帧数。', ex: '<定时>:duration=30', next: 'Tab 选时长帧数' };
        return { desc: '设定相对于上一锚点的时间范围 (开始帧,结束帧)；30 帧 ≈ 1 秒。', ex: '<定时>:' + key.replace(/^,/, ''), next: 'Tab 可继续设轨道' };
      case 'at_extra':
        if (key.includes('track=')) return { desc: '把这一行放到指定并行轨道（0 = 主线，1/2/3… = 并行轨，不阻塞主线）。', next: 'Tab 选轨道号' };
        return { desc: '设定该指令持续的帧数（规范参数 duration=，不生成旧 hold=）。', next: 'Tab 选帧数' };
      case 'at_value':
        return ctx.key === 'track'
          ? { desc: it.label.startsWith('0') ? '放在主线轨道（按顺序推进剧情时间）。' : `放在并行轨道 ${it.label}（与主线同时运行，不推进主线时间）。` }
          : { desc: `持续 ${it.label} 帧（约 ${(Number(it.label) / 30).toFixed(1)} 秒，按 30fps 估算）。` };
      case 'fx_kind': return { desc: `插入「${it.label}」特效；若支持目标可继续选作用对象，再填时间与强度。`, next: 'Tab 继续补全参数' };
      case 'show_target':
        if (key === '>:') return { desc: '对整个画面生效，不限定单一角色或背景。', next: 'Tab 选时间范围' };
        if (key === '=background>:') return { desc: '只震动背景层，立绘与气泡保持稳定。', next: 'Tab 选时间范围' };
        return { desc: `仅对角色「${it.label}」的立绘生效。`, next: 'Tab 选时间范围' };
      case 'show_time': return { desc: '设定特效开始与结束帧 (开始,结束)；选 (0,0) 表示持续生效。', next: 'Tab 选主参数强度' };
      case 'show_value': return { desc: '填写 (起始值,结束值) 区间；两端相同表示恒定强度，不同则自动平滑过渡。', next: 'Tab 可继续加参数' };
      case 'show_extra': return { desc: `添加可选参数「${it.label}」进一步微调该特效的表现。`, next: 'Tab 选参数取值' };
      case 'show_extra_value': return { desc: `将参数「${ctx.key}」设为「${it.label}」。`, next: 'Tab 继续加参数或 Esc 结束' };
      case 'interactive':
        if (/^turn\d*$/.test(key)) return { desc: `${it.label}：多人轮流发言自动进出与切换席位。`, next: 'Tab 选开/关/设置' };
        return null;
      case 'interactive_params':
      case 'interactive_next': return { desc: `设置互动参数「${it.label.replace(/^[，,]|=$/g, '')}」。`, next: 'Tab 选择参数值' };
      case 'interactive_value': return { desc: `将该互动参数设为「${it.label}」。`, next: 'Tab 可继续添加其他参数' };
      case 'sound_fx':
        return key.startsWith('关闭') ? { desc: '关闭声音魔术变声，恢复角色原本声音。' } : { desc: `应用「${it.label}」变声预设，选后可继续按 Tab 调强度/音高/回声/句数。`, next: 'Tab 可微调参数' };
      case 'sound_beat':
        if (key.startsWith('随机打字音')) return { desc: '最多挑 5 个音效组成音池，每句按行稳定随机播放一个。', next: 'Tab 添加音效' };
        if (key.startsWith('关闭')) return { desc: '关闭节奏音/打字音，恢复纯对白或原声。' };
        return { desc: `使用「${it.label}」作为台词节奏音。`, next: 'Tab 可设频率/音量/模式' };
      case 'sound_pool': return { desc: `把「${it.label}」加入随机打字音池（最多 5 个）。` };
      case 'sound_fx_next': return { desc: `继续微调变声参数「${it.label.replace(/=$/, '')}」。`, next: 'Tab 选数值' };
      case 'sound_beat_next': return { desc: `继续调整节奏音参数「${it.label.replace(/=$/, '')}」。`, next: 'Tab 选数值' };
      case 'sound_fx_value': return { desc: `将「${ctx.key}」设为 ${it.label}。` };
      case 'sound_beat_value': return { desc: `将「${ctx.key}」设为 ${it.label}。` };
      case 'ext_kind': return { desc: `选择演出段控制动作「${it.label}」。`, next: 'Tab 继续选参数' };
      case 'ext_param':
      case 'ext_next': return { desc: `添加参数「${it.label.replace(/^[，,]|=$/g, '')}」。`, next: 'Tab 选取值' };
      case 'ext_value': return { desc: `将该参数设为「${it.label}」。` };
      case 'move': return { desc: `选择要移动的媒体对象「${it.label}」。`, next: 'Tab 选 +/- 偏移' };
      case 'operator': return { desc: key === '+' ? '在原坐标基础上加上偏移量。' : '在原坐标基础上减去偏移量。', next: 'Tab 选目标位置' };
      case 'posexp': return { desc: `移动到位置/网格/坐标「${it.label}」。` };
      case 'columns': return { desc: `修改角色表自定义列「${it.label}」的值。` };
      case 'color': return { desc: `插入颜色值「${it.label}」(${key})。` };
      case 'fontsize': return { desc: `将字号临时改为 ${it.label}px。` };
      case 'am_dur': return { desc: `设置时长/帧数为 ${it.label} 帧（30 帧 = 1 秒）。` };
      case 'tx_dur': return { desc: `设置文字逐字/逐行节奏为 ${it.label} 帧。` };
      case 'speed': return { desc: `设置无语音台词速度为 ${it.label} 字/分钟。` };
      case 'set_mode': return { desc: `设置对话互动模式为「${it.label}」。` };
      case 'set_bool': return { desc: `将该开关设为「${it.label}」。` };
      case 'set_side': return { desc: `设为「${it.label}」侧席位。` };
      case 'set_weaken': return { desc: `非发言角色采用「${it.label}」弱化方式。` };
      case 'set_seat': return { desc: `切换席位制为「${it.label}」。` };
      case 'set_num': return { desc: `将该参数设为 ${it.label}。` };
      case 'set_char': return { desc: `指定主角为「${it.label}」。` };
      case 'dialogHeader':
        if (key.startsWith('<音效魔术=')) return { desc: '仅对这一句台词生效的变声预设，不影响后续句子。' };
        if (key.startsWith('<节奏音=')) return { desc: '仅对这一句台词生效的节奏音音效。' };
        return { desc: `仅对这一句说话角色应用「${it.label}」入场/切换效果。` };
      case 'exit_met': return { desc: `设定互动退场方式为「${it.label}」；未写帧数时沿用退场时长。`, next: 'Tab 可继续输入 =帧数' };
      default: return null;
    }
  }

  MW.CommandDocs = { COMMAND_DOCS, docForItem };
})();
