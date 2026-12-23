/* Layer: feature (editor)
 * Responsibility: 官方 Snippets 数据、项目角色/媒体查询与 Tab 补全候选菜单构建（互动/特效/定时/声音/角色/媒体等全部上下文分支）。
 * Depends on: 注入 { MW }；调用时读取 MW.S.doc / MW.SoundMagic / MW.ShowSyntax / MW.S.perfCatalog / MW.CommandZh（不要求加载顺序）。
 * Exposes: MW.Features.Editor.createRglCompletion(ctx) -> { SNIPPETS, charRows, charNames, subTypes, customCols, mediaDefs, mediaNames, menuItems }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Editor = MW.Features.Editor || {};

  function createRglCompletion(ctx = {}) {
    const root = ctx.MW || MW;

    /* ============ 官方 Snippets 数据（GUI_Snippets.py:25-159 逐条移植，取 zh）
     * 第 4 个元素 'sep' 表示“这一项后面跟一条分隔线”（官方字典里的 sepN 键），
     * 不是“这一项本身是分隔线”。 */
    const S = {
      command: [
        ['对话行', '[]:', 1], ['停顿', '<wait>:', 7, 'sep'],
        ['切换背景', '<background>:', 13], ['AVG 分段', '# mw-fragment', 13], ['常驻立绘', '<animation>:()', 13],
        ['常驻气泡', '<bubble>:', 9], ['背景音乐', '<BGM>:', 6, 'sep'],
        ['设置', '<set:>:', 5], ['修改角色表', '<table:>:', 7],
        ['移动媒体', '<move:>:', 6], ['清空聊天窗', '<clear>:', 8, 'sep'],
        ['血量动画', '<hitpoint>:(描述,10,10,5)', 14],
        ['骰子动画', '<dice>:(描述,100,50,75),(描述,100,50,25)', 10, 'sep'],
        ['互动', '<interactive:>:', 13, 'sep'],
        ['全局变声', '<全局:音效魔术=>', 9],
        ['自定义音效预设', '<音效预设:夜巡=机器人 强度=75 音高=-3 回声=20>', 8],
        ['节奏音', '<全局:节奏音=>', 8],
        ['特效', '<fx:', 4, 'sep'],
        ['演出段', '<perf>:', 7],
        ['定时', '<at>:', 5], ['演出模板', '<compose>:', 10],
        ['注释', '# ', 2],
      ],
      set: [
        ['默认切换效果-立绘', 'am_method_default', 19], ['默认切换效果-气泡', 'bb_method_default', 19],
        ['默认切换效果-背景', 'bg_method_default', 19], ['默认文字效果', 'tx_method_default', 19, 'sep'],
        ['无语音句子的播放速度', 'speech_speed', 14], ['句子的间隔时间', 'asterisk_pause', 16],
        ['对话行中效果的作用对象', 'inline_method_apply', 21], ['停用默认切换效果的条件', 'method_protocol', 17, 'sep'],
        ['非发言角色的立绘透明度', 'secondary_alpha', 17], ['非发言角色的立绘亮度', 'secondary_brightness', 22, 'sep'],
        ['默认切换时间-立绘', 'am_dur_default', 16], ['默认切换时间-气泡', 'bb_dur_default', 16],
        ['默认切换时间-背景', 'bg_dur_default', 16], ['默认文字效果时间', 'tx_dur_default', 16, 'sep'],
        ['动画曲线', 'formula', 9, 'sep'],
        ['对话模式', 'dialog_mode', 13], ['互动模式', 'interactive_mode', 18],
        ['左侧镜像', 'mirror_left', 13], ['右侧镜像', 'mirror_right', 14], ['主角侧', 'major_side', 12],
        ['主角角色', 'host_char', 11], ['互动主角', 'interactive_host', 18],
        ['弱化方式', 'weaken_type', 13], ['互动弱化', 'interactive_weaken', 20], ['弱化速度', 'weaken_rate', 13],
        ['入场时长', 'portrait_in', 13], ['退场时长', 'portrait_out', 14], ['入场距离', 'portrait_dist', 15],
        ['默认互动退场', 'interactive_exit_method_default', 33],
        ['同场席位制', 'seat_system', 13],
      ],
      am_dur: [['0', '0', 1], ['10', '10', 2], ['20', '20', 2], ['30', '30', 2], ['60', '60', 2], ['100', '100', 3]],
      tx_dur: [['1', '1', 1], ['2', '2', 1], ['3', '3', 1], ['10', '10', 2], ['30', '30', 2]],
      speed: [['220', '220', 3], ['300', '300', 3], ['600', '600', 3], ['900', '900', 3], ['1800', '1800', 4]],
      formula: [['线性', 'linear', 6], ['二次', 'quadratic', 9], ['反二次', 'quadraticR', 10], ['正S形', 'sigmoid', 7], ['右S形', 'right', 5], ['左S形', 'left', 4], ['正弦', 'sincurve', 8]],
      inline: [['全部', 'both', 4], ['立绘', 'animation', 9], ['气泡', 'bubble', 6], ['禁用', 'none', 4]],
      protocol: [['完全一致', 'identical', 9], ['同一角色', 'charactor', 9], ['同一差分名', 'subtype', 7], ['禁用', 'none', 4]],
      tx_met: [['全部', '<all=>', 5], ['逐字', '<w2w=>', 5], ['逐行', '<l2l=>', 5], ['滚动', '<run=>', 5]],
      bg_met: [['直接替换', '<replace=>', 9], ['延迟替换', '<delay=>', 7], ['交叉溶解', '<cross=>', 7], ['黑场', '<black=>', 7], ['白场', '<white=>', 7], ['推入', '<push=>', 6], ['覆盖', '<cover=>', 7]],
      ab_met: [['直接替换', '<replace=>', 9], ['交叉溶解', '<cross=>', 7], ['淡入淡出', '<black=>', 7], ['左进右出', '<black_pass_left_minor=>', 23], ['上进上出', '<black_leap_down_minor=>', 23], ['震动*', '<shake_in_minor=45>', 19]],
      exit_met: [['滑出淡出（默认）', '<slidefade=>', 11], ['原地淡出', '<fade=>', 6], ['滑出', '<slide=>', 7], ['直接替换', '<replace=>', 9], ['跟随全局预设', '<default=>', 9]],
      rich: [['加粗', 'b', 2], ['斜体', 'i', 2], ['下划线', 'u', 2], ['删除线', 'x', 2, 'sep'], ['字体颜色', 'fg:', 3], ['底纹颜色', 'bg:', 3], ['字号', 'fs:', 3, 'sep'], ['换行', '#', 2]],
      unrich: [['加粗', '/b', 3], ['斜体', '/i', 3], ['下划线', '/u', 3], ['删除线', '/x', 3, 'sep'], ['字体颜色', '/fg', 4], ['底纹颜色', '/bg', 4], ['字号', '/fs', 4]],
      dot: [['.(差分)', '.', 1], [',(下一个)', ',', 1]],
    };

    /* ============ 项目数据查询（对齐官方 ref_char / ref_media） ============
     * S.doc.chars / S.doc.media 都是纯文本：chars 为 TSV，media 为 "名字 = Type(...)" 行。 */
    const CH_HEAD = ['Name', 'Subtype', 'Animation', 'Bubble', 'PitchRate', 'SpeechRate', 'Voice'];
    function doc() { return root.S && root.S.doc; }
    function charsText() { return (doc() && doc().chars) || ''; }
    function charRows() {
      const all = String(charsText()).split('\n').map((l) => l.replace(/\r$/, '').split('\t'));
      if (!all.length) return [];
      const head = all.shift().map((h) => h.trim());
      return all.filter((r) => r.length > 1).map((r) => {
        const o = {};
        head.forEach((h, i) => { o[h] = (r[i] == null ? '' : String(r[i])).trim(); });
        return o;
      });
    }
    function charNames() {
      const out = [];
      charRows().forEach((r) => { if (r.Name && out.indexOf(r.Name) < 0) out.push(r.Name); });
      return out;
    }
    function subTypes(name) {
      const out = [];
      charRows().forEach((r) => { if (r.Name === name && r.Subtype && out.indexOf(r.Subtype) < 0) out.push(r.Subtype); });
      return out;
    }
    function charHeader() {
      const first = String(charsText()).split('\n')[0] || '';
      return first.split('\t').map((h) => h.trim()).filter(Boolean);
    }
    function customCols() {
      return charHeader().filter((c) => CH_HEAD.indexOf(c) < 0);
    }
    function charField(name, subtype, field) {
      const rows = charRows();
      const hit = rows.find((r) => r.Name === name && r.Subtype === (subtype || 'default')) || rows.find((r) => r.Name === name);
      return hit ? hit[field] : '';
    }
    function mediaDefs() {
      const out = [];
      String((doc() && doc().media) || '').split('\n').forEach((raw) => {
        const line = raw.trim();
        if (!line || line.charAt(0) === '#') return;
        const m = line.match(/^([^=]+?)\s*=\s*([A-Za-z_]\w*)\s*\((.*)\)\s*$/);
        if (m) out.push({ name: m[1].trim(), type: m[2], color:m[3].match(/\blabel_color\s*=\s*['"]([^'"]+)['"]/)?.[1]||'未标色' });
      });
      return out;
    }
    function mediaNames(kind) {
      const map = {
        anime: ['Animation', 'Sprite'], bubble: ['Bubble', 'Balloon', 'DynamicBubble'],
        text: ['Text', 'StrokeText', 'RichText', 'HPLabel'], pos: ['Pos', 'FreePos'],
        bezier: ['Pos', 'FreePos', 'BezierCurve'], posgrid: ['PosGrid'], freepos: ['FreePos'],
        background: ['Background'], audio: ['Audio'], bgm: ['BGM'], chatwindow: ['ChatWindow'],
      };
      const types = map[kind] || [kind];
      return mediaDefs().filter((m) => types.indexOf(m.type) >= 0).map((m) => m.name).sort();
    }
    function posCoords() {
      const set = [];
      mediaDefs().forEach((m) => {
        const raw = String((doc() && doc().media) || '');
        const line = raw.split('\n').find((l) => l.trim().indexOf(m.name + ' = ') === 0);
        if (!line) return;
        const mm = line.match(/pos\s*=\s*\(([-\d.\s]+),([-\d.\s]+)\)/);
        if (mm) { const c = `(${Math.round(+mm[1])},${Math.round(+mm[2])})`; if (set.indexOf(c) < 0) set.push(c); }
      });
      return set.sort();
    }

    /* ============ 互动指令：键 → 值 → 下一个键，一路 Tab 写出整句 ============ */
    // Tab 二级菜单里的交替人数；六人以上内核同样支持（turn6 … turn10），可从演出台的系统容器写入。
    const IV_TURNS = [['双人交替', 'turn'], ['三人交替', 'turn3'], ['四人交替', 'turn4'], ['五人交替', 'turn5'],
      ['六人交替', 'turn6'], ['七人交替', 'turn7'], ['八人交替', 'turn8'], ['九人交替', 'turn9'], ['十人交替', 'turn10']];
    // 数值参数的候选：第一项是系统默认值，后两档是常用值。
    const IV_NUM = { rate: [65, 45, 85], dur: [15, 8, 24], back: [45, 25, 70], down: [30, 15, 50], in_dur: [15, 8, 24], out_dur: [15, 8, 24], dist: [64, 40, 100] };
    // 每种互动指令能接的参数 [显示名, 内核键名]，顺序即菜单顺序。
    function ivKeys(mode) {
      if (mode === 'mirror' || mode === 'flip') return [['方位', 'side'], ['翻转', 'flip'], ['目标角色', 'target'], ['左侧镜像', 'mirror_left'], ['右侧镜像', 'mirror_right']];
      if (mode === 'clear' || mode === 'exit') return [['目标角色', 'target'], ['方位', 'side']];
      if (mode === 'off' || mode === 'normal') return [];
      return (mode === 'host' ? [['主角角色', 'host']] : []).concat([
        [mode === 'host' ? '主角侧' : '首位站位', 'major'], ['弱化', 'weaken'], ['弱化速度', 'rate'], ['切换时长', 'dur'],
        ['后退距离', 'back'], ['下沉距离', 'down'], ['入场时长', 'in_dur'], ['退场时长', 'out_dur'], ['滑入距离', 'dist'],
        ['退场效果', 'exit'],
        ['模式', 'mode'], ['左侧镜像', 'mirror_left'], ['右侧镜像', 'mirror_right'],
      ]);
    }
    // 某个参数能填的值 [显示名, 内核值]：枚举给全部选项，数值给默认值和常用值，角色给角色表里的名字。
    function ivValues(key) {
      if (key === 'host' || key === 'target') return charNames().filter((n) => !['旁白', 'KP', 'Narrator'].includes(n)).map((n) => [n, n]);
      if (key === 'major') return [['左', 'left'], ['右', 'right']];
      if (key === 'side') return [['左', 'left'], ['右', 'right'], ['双侧', 'both']];
      if (key === 'weaken') return [['变暗', 'dim'], ['半透明', 'opacity'], ['模糊', 'blur'], ['退场', 'exit'], ['保持', 'none']];
      if (key === 'flip') return [['开启', '1'], ['关闭', '0'], ['切换', 'toggle']];
      if (key === 'mirror_left' || key === 'mirror_right') return [['开启', 'on'], ['关闭', 'off']];
      if (key === 'mode') return [['普通', 'normal'], ['双人交替', 'turn'], ['主角模式', 'host'], ['退出互动模式', 'off']];
      if (key === 'exit') return [['跟随全局预设', 'default'], ['原地淡出', 'fade'], ['滑出', 'slide'], ['滑出淡出', 'slidefade'], ['直接替换', 'replace']];
      return (IV_NUM[key] || []).map((v, i) => [String(v) + (i === 0 ? '（默认）' : ''), String(v)]);
    }

    /* ============ 菜单项构建（对齐官方 init_snippets_options / bulid_menu_from_dict） ============ */
    function fxEffects() {
      const list = root.S?.perfCatalog?.effects || [];
      return list.filter((e) => e && e.tag === 'fx' && e.kind && e.kind !== 'stop' && e.kind !== 'clear');
    }
    function extFields(tag, kind) {
      const e = (root.S?.perfCatalog?.effects || []).find((x) => x && x.tag === tag && (x.kind || '') === kind);
      if (!e) return [];
      return [...(e.macroParams || []), ...(e.params || [])].filter((p) => p && p.key);
    }
    function fxFields(kind) {
      const e = fxEffects().find((x) => x.kind === kind);
      if (!e) return [];
      return [...(e.macroParams || []), ...(e.params || [])].filter((p) => p && p.key);
    }
    function menuItems(ctx) {
      const fixed = (key) => (S[key] || []).map((it) => ({ label: it[0], snippet: it[1], cpos: it[2], sep: it[3] === 'sep' }));
      const dyn = (labels, textFn, backFn) => labels.map((n) => ({ label: n, snippet: textFn(n), cpos: backFn(n) }));
      const head = (t) => ({ header: t });
      switch (ctx.type) {
        case 'command': {
          // Keep double Tab for dialogue and Down + Enter for a pause.
          const commands=fixed('command');
          return [...commands.slice(0,2),head('可视化搭建'),
            {label:'演出组合模板…',act:'showTemplates'},{label:'多人对话编排…',act:'showDialogue'},
            head('剧本指令'),...commands.slice(2)];
        }
        case 'dialogHeader': {
          const m=root.SoundMagic;
          // [角色] 后只列当前剧本/工程里真正定义过的声音，不再把内置合成音或未定义名称混进来。
          const defs=m?.definitions? [...m.definitions(root.S.doc?.rgl||'').keys()] : [];
          const audio=[...new Set(mediaNames('audio'))];
          const extra=[
            ['右滑入','<cross_pass_right_major=>'],['左滑入','<cross_pass_left_major=>'],
            ['上滑入','<cross_pass_up_major=>'],['下滑入','<cross_pass_down_major=>'],
            ['黑场推上','<black_pass_up_major=>'],['黑场推下','<black_pass_down_major=>'],
            ['跃入','<cross_leap_down_major=>'],['旋转进入','<cross_circular_major=>'],
            ['震屏','<shake8=>'],
          ].map(([label,snippet])=>({label,snippet,cpos:snippet.length-1}));
          const base=ctx.visual?menuItems({type:'ab_met'}):[];
          return [
            ...(ctx.visual?[head('切换效果'),...base.filter(it=>!it.act),head('更多切换效果'),...extra,...base.filter(it=>it.act)]:[]),
            head('仅本句 · 已定义变声预设'),
            ...defs.map(name=>({label:'音效魔术 · '+name,snippet:`<音效魔术=${name}>`})),
            {label:'音效魔术 · 关闭',snippet:'<音效魔术=关闭>'},
            ...(audio.length?[head('仅本句 · 工程内已定义音效（节奏音）'),...audio.map(name=>({label:'节奏音 · '+name,snippet:`<节奏音=${m?.quote?m.quote(name):name}>`}))]:[]),
          ];
        }
        case 'set': return fixed('set');
        case 'interactive': return IV_TURNS.map(([label, snippet]) => ({ label, snippet, cpos: snippet.length + 2 })).concat([
          { label: '主角模式', snippet: 'host', cpos: 6 },
          { label: '镜像翻转', snippet: 'mirror', cpos: 8 },
          { label: '立绘退场', snippet: 'clear', cpos: 7 },
          { label: '互动设置', snippet: 'settings', cpos: 10 },
          { label: '退出互动模式', snippet: 'off', cpos: 5 },
        ]);
        // 选完互动子命令后：开 / 关 / 设置（设置会把整行改成 <interactive:子命令:settings>:）。
        case 'interactive_actions':
          return [
            { label: '开', snippet: 'on', cpos: 2 },
            { label: '关', snippet: 'off', cpos: 3 },
            { label: '设置…', snippet: `<interactive:${ctx.mode}:settings>:`, cpos: 0, force: true },
          ];
        case 'interactive_system':
          return [['同场单席制', 'single'], ['同场双席制', 'double']].map(([label, snippet]) => ({ label, snippet, cpos: snippet.length }));
        // 三步都只给「键=」：选完再按 Tab 出值，填完值再按 Tab 出下一个键，直到写完整句。
        case 'interactive_params':
          return ivKeys(ctx.mode).map(([name, key]) => ({ label: name + '=', snippet: key + '=', cpos: key.length + 1 }));
        case 'interactive_value':
          return ivValues(ctx.key).map(([label, value]) => ({ label, snippet: value, cpos: value.length }));
        case 'interactive_next':
          return ivKeys(ctx.mode).filter(([, key]) => !ctx.used.includes(key))
            .map(([name, key]) => ({ label: '，' + name + '=', snippet: ',' + key + '=', cpos: key.length + 2 }));
        case 'ext_kind': {
          const map = new Map();
          for (const e of root.S?.perfCatalog?.effects || []) if (e && e.tag === ctx.tag && e.kind) map.set(e.kind, e.name || e.kind);
          return [...map].map(([kind, label]) => ({ label, snippet: kind, cpos: kind.length }));
        }
        case 'ext_param': {
          const used = ctx.used || [];
          return extFields(ctx.tag, ctx.kind).filter((p) => !used.includes(p.key)).map((p) => {
            const snip = (ctx.leadComma ? ',' : '') + p.key + '=';
            return { label: (p.name || p.key) + '=', snippet: snip, cpos: snip.length };
          });
        }
        case 'ext_value': {
          const f = extFields(ctx.tag, ctx.kind).find((p) => p.key === ctx.key);
          let opts = [];
          if (f?.options?.length) opts = f.options.map((o) => [String(o.label ?? o.value), String(o.value)]);
          else {
            const presets = { amount: ['1', '0.8', '1.3'], strength: ['16', '14', '20'], dur: ['24', '30', '20'], speed: ['1', '1.5', '0.8'], frames: ['24', '30', '40'], target: [''], mode: ['in', 'out'] };
            const list = [...(presets[ctx.key] || [])];
            if (f?.default != null && f.default !== '') list.unshift(String(f.default));
            opts = [...new Set(list)].map((v) => [v, v]);
          }
          return opts.map(([label, value]) => ({ label, snippet: value, cpos: value.length }));
        }
        case 'ext_next': {
          const used = ctx.used || [];
          return extFields(ctx.tag, ctx.kind).filter((p) => !used.includes(p.key)).map((p) => {
            const snip = ',' + p.key + '=';
            return { label: '，' + (p.name || p.key) + '=', snippet: snip, cpos: snip.length };
          });
        }
        case 'at_time': {
          const lead = ctx.prefixComma ? ',' : '';
          const out = [head('定时：时间=(开始帧,结束帧)，或 时长=帧数；例如 时间=(0,30) 表示 30 帧后开始、持续 30 帧')];
          for (const v of [30, 60, 90, 120]) {
            const snip = `${lead}time=(0,${v})`;
            out.push({ label: (v === 30 ? '默认 ' : '') + `时间=(0,${v})`, snippet: snip, cpos: snip.length });
          }
          const dsnip = `${lead}duration=`;
          out.push({ label: '时长=', snippet: dsnip, cpos: dsnip.length });
          return out;
        }
        case 'at_extra': {
          const used = ctx.used || [];
          const hasKey = (aliases) => used.some((k) => aliases.includes(k));
          const out = [head('继续添加参数（可留空）')];
          if (!ctx.hasTime && !hasKey(['duration', '时长', '持续帧数', 'hold'])) out.push({ label: '时长=', snippet: ',duration=', cpos: 10 });
          if (!hasKey(['track', '轨道'])) out.push({ label: '轨道=', snippet: ',track=', cpos: 7 });
          out.push({ label: '完成（结束这一行）', act: 'done' });
          return out;
        }
        case 'at_value': {
          const vals = ctx.key === 'track' ? ['0（主线）', '1', '2', '3'] : ['30', '60', '90', '120'];
          return vals.map((label) => { const v = label.split('（')[0]; return { label, snippet: v, cpos: v.length }; });
        }
        case 'fx_kind': {
          const S = root.ShowSyntax;
          if (!S) return [];
          const list = S.effects();
          const groups = root.S?.perfCatalog?.groups || [];
          const order = ['lens', 'flash', 'mood', 'camera', 'particle', 'curtain', 'transition', 'act', 'text', 'video', 'misc'];
          const out = [head('选择特效（Tab 自动补：动作 → 目标 → 时间 → 强度 → 其他参数）')];
          for (const gid of order) {
            const items = list.filter((e) => e.group === gid).map((e) => {
              const base = S.displayName(e, 'zh-CN') || e.name || e.kind;
              const snippet = e.id + (S.supportsTarget(e) ? '' : '>:');
              return { label: base, snippet, cpos: snippet.length };
            });
            if (!items.length) continue;
            const g = groups.find((x) => x.id === gid);
            out.push({ label: (g?.name || S.groupLabel({ group: gid })) + ' · ' + items.length + ' 项 ›', group: items });
          }
          return out;
        }
        case 'show_target': {
          const S = root.ShowSyntax, def = S?.find(ctx.defId);
          if (!def) return [];
          const out = [{ label: '整屏（不指定目标）', snippet: '>:', cpos: 2 }];
          if (def.id === 'fx.shake') {
            const snip = '=background>:';
            out.push({ label: '只震背景', snippet: snip, cpos: snip.length });
          } else if (S.supportsTarget(def)) {
            for (const name of charNames()) {
              const snip = '=' + name + '>:';
              out.push({ label: name, snippet: snip, cpos: snip.length });
            }
          }
          return out;
        }
        case 'show_time': {
          const def = root.ShowSyntax?.find(ctx.defId);
          if (!def) return [];
          const seen = new Set(), out = [];
          const lead = ctx.prefixComma ? ',' : '';
          const add = (v, label) => {
            v = Math.max(0, Math.round(Number(v) || 0));
            if (seen.has(v)) return; seen.add(v);
            const snip = `${lead}time=(0,${v})`;
            out.push({ label: label || `时间=(0,${v})`, snippet: snip, cpos: snip.length });
          };
          const d = Number(def.defaultDur) || 0;
          add(d, d === 0 ? '默认 时间=(0,0) · 一直持续' : `默认 时间=(0,${d})`);
          for (const v of [12, 24, 30, 45, 60, 90, 120]) add(v);
          return [head('时间范围：时间=(开始帧,结束帧)，选默认后可继续手改')].concat(out);
        }
        case 'show_value': {
          const S = root.ShowSyntax, def = S?.find(ctx.defId), p = S?.primary(def);
          if (!p) return [];
          const base = String(p.default === '' ? '1' : p.default);
          const presets = {
            amount: ['0.5', '0.8', '1'], strength: ['1', '8', '16'], size: ['1', '40', '72'],
            volume: ['50', '80', '100'], opacity: ['0.5', '1'], speed: ['0.5', '1', '1.5'],
            scale: ['0.5', '1'], x: ['960'], y: ['540'], angle: ['-6', '0', '6'],
          }[p.key] || [];
          const vals = [...new Set([base, ...presets])];
          const lead = ctx.prefixComma ? ',' : '';
          return [head(`${p.name}：${p.key}=(起始值,结束值)，两个相同就是恒定值`)].concat(vals.map((v) => {
            const tup = `(${v},${v})`, snip = lead + p.key + '=' + tup;
            return { label: (v === base ? '默认 ' : '') + `${p.name}=${tup}`, snippet: snip, cpos: snip.length };
          }));
        }
        case 'show_extra': {
          const S = root.ShowSyntax, def = S?.find(ctx.defId);
          if (!def) return [];
          const used = ctx.used || [], lead = ctx.prefixComma ? ',' : '';
          const out = [head('继续添加参数（Tab 选参数，Esc 结束）')];
          for (const p of S.extraFields(def, used)) {
            const snip = lead + p.key + '=';
            const label = (p.name || p.key) + (p.default !== '' ? `（默认 ${p.default}）` : '');
            out.push({ label, snippet: snip, cpos: snip.length });
          }
          out.push({ label: '完成（结束这一行）', act: 'done' });
          return out;
        }
        case 'show_extra_value': {
          const S = root.ShowSyntax, def = S?.find(ctx.defId);
          const field = S?.fields(def).find((p) => p.key === ctx.key);
          if (!field) return [];
          const out = [];
          if (field.options?.length) {
            for (const o of field.options) {
              const val = String(o.value);
              out.push({ label: o.label ?? val, snippet: val, cpos: val.length });
            }
          } else if (field.type === 'target') {
            for (const n of charNames()) out.push({ label: n, snippet: n, cpos: n.length });
          } else if (field.type === 'coords') {
            for (const v of ['(960,540)', '(1268,612)', '(0,0)']) out.push({ label: v, snippet: v, cpos: v.length });
          } else if (field.type === 'color') {
            for (const v of ['#fff8ea', '#ff0000', '#00ff00', '#0000ff', '#000000', '#ffffff']) {
              out.push({ label: v, snippet: v, cpos: v.length });
            }
          } else if (field.type === 'int' || field.type === 'float') {
            const base = field.default !== '' ? field.default : '1';
            const presets = { strength: ['16', '14', '20'], dur: ['24', '30', '20'], amount: ['0.8', '0.5', '1'], frames: ['24', '30', '40'] }[field.key] || [];
            for (const v of [...new Set([base, ...presets])]) out.push({ label: v, snippet: v, cpos: v.length });
          } else {
            out.push({ label: '（直接输入文字，然后按 Tab 继续）', act: 'done' });
          }
          return out;
        }
        case 'sound_fx': {
          const sm = root.SoundMagic, defs = sm?.definitions ? sm.definitions(root.S.doc?.rgl || '') : new Map();
          const names = [...new Set([...Object.keys(sm?.presets || {}).filter((n) => n !== '原声'), ...defs.keys(), ...(sm?.combos ? sm.combos.keys() : [])])];
          const q = (n) => (sm?.quote ? sm.quote(n) : n);
          const suffix = ctx.close ? '>' : '';
          return [head('选择变声预设（可继续按 Tab 设 强度/音高/回声/句数）'),
            ...names.map((n) => { const snippet = q(n); return { label: n, snippet: snippet + suffix, cpos: snippet.length }; }),
            { label: '关闭变声', snippet: '关闭' + suffix, cpos: 2 }];
        }
        case 'sound_fx_next': {
          const keys = [
            ['强度', '变声强度 0~100'],
            ['音高', '变声偏移半音 -12~12'],
            ['回声', '回声 0~90'],
            ['句数', '生效句数，0=一直生效'],
          ];
          const suffix = ctx.close ? '>' : '';
          return [head('继续设置（可留空）：强度=变声强度；音高=偏移半音；回声=回声；句数=生效多少句'),
            ...keys.filter(([k]) => !(ctx.used || []).includes(k)).map(([k]) => {
              const base = ' ' + k + '=';
              return { label: k + '=', snippet: base + suffix, cpos: base.length };
            })];
        }
        case 'sound_fx_value': {
          const vals = {
            强度: ['90', '70', '50', '100'],
            音高: ['0', '-3', '3', '-7', '7'],
            回声: ['8', '20', '40', '0'],
            句数: ['3', '5', '10', '0'],
          }[ctx.key] || [];
          const help = {
            强度: '强度：变声强度 0~100',
            音高: '音高：偏移半音 -12~12，负数更低沉',
            回声: '回声：0~90',
            句数: '句数：生效多少句，0=一直生效',
          }[ctx.key];
          const suffix = ctx.close ? '>' : '';
          return (help ? [head(help)] : []).concat(vals.map((v) => ({ label: v, snippet: v + suffix, cpos: v.length })));
        }
        case 'sound_beat': {
          const sm = root.SoundMagic;
          const beats = sm?.beatNames ? sm.beatNames() : (sm?.beats || []).filter((n) => n !== '关闭');
          const q = (n) => (sm?.quote ? sm.quote(n) : n);
          const combo = '哒哒哒 每几轮播放一次节奏音=3 从第几句开始=3 模式=替换';
          const suffix = ctx.close ? '>' : '';
          const randomSnip = '随机打字音()' + suffix;
          return [head('选择节奏音；下一步可设 每几轮播放一次节奏音=几句一轮，从第几句开始=每轮第几句响（1=第1、1+周期…句，2=第2、2+周期…句），模式=遇到原录音时怎么办'),
            { label: '随机打字音（最多5个音效随机播放）', snippet: randomSnip, cpos: '随机打字音('.length },
            ...beats.map((n) => { const snippet = q(n); return { label: n, snippet: snippet + suffix, cpos: snippet.length }; }),
            { label: '示例：哒哒哒 每 3 句一轮、第 3 句响', snippet: combo + suffix, cpos: combo.length },
            { label: '关闭节奏音', snippet: '关闭' + suffix, cpos: 2 }];
        }
        case 'sound_pool': {
          const sm = root.SoundMagic;
          const chosen = ctx.names || [];
          const q = (n) => (sm?.quote ? sm.quote(n) : n);
          const all = sm?.beatNames ? sm.beatNames() : (sm?.beats || []).filter((n) => n !== '关闭');
          const out = [head(`随机打字音 · 已选 ${chosen.length}/5（每句按台词行稳定随机选一个播放）`)];
          if (chosen.length) out.push({ header: '已选：' + chosen.join('、') });
          if (chosen.length < 5) {
            for (const n of all.filter((n) => !chosen.includes(n))) {
              const base = (chosen.length ? ',' : '') + q(n);
              const snippet = base + (chosen.length === 0 && ctx.close ? ')>' : '');
              out.push({ label: n, snippet, cpos: base.length });
            }
          }
          if (chosen.length) out.push({ label: '完成（继续设置节奏参数）', snippet: ctx.close ? ')>' : '', cpos: 1 });
          return out;
        }
        case 'sound_beat_value': {
          const keyName = ctx.key === '每' ? '每几轮播放一次节奏音' : ctx.key === '首' ? '从第几句开始' : ctx.key;
          const every = Math.max(1, Math.min(999, Number((/(?:^|\s)(?:每几轮播放一次节奏音|每)\s*[=＝]\s*(\d+)/u.exec(ctx.inside || '') || [])[1]) || 3));
          const vals = {
            '每几轮播放一次节奏音': ['3', '2', '1', '4'],
            '从第几句开始': [...new Set([Math.min(3, every), 1, 2, every])].filter((v) => v >= 1 && v <= every).map(String),
            模式: ['替换', '叠加', '空白'],
            间距: ['102', '80', '120', '160', '200'],
            音高: ['0', '-3', '3', '-6', '6'],
            音量: ['62', '40', '80', '100'],
            句数: ['3', '5', '10', '0'],
          }[keyName] || [];
          const help = {
            '每几轮播放一次节奏音': '每几轮播放一次节奏音：每隔几句有效对白响一次（1=每句都响，3=隔 2 句响 1 次；也就是以这几句为一轮）',
            '从第几句开始': '从第几句开始：每一轮从第几句开始响（1=第1、1+每…句；2=第2、2+每…句；不能大于「每几轮播放一次节奏音」，省略时默认等于它）',
            模式: '模式：遇到原有录音时——替换=只播节奏并静音原录音；叠加=保留原录音再叠加节奏；空白=保留原录音，只给没录音的句子补节奏',
            间距: '间距：相邻字音的间隔毫秒（45~380）',
            音高: '音高：偏移半音，负数更低沉（-12~12）',
            音量: '音量：节奏音音量 0~100',
            句数: '句数：生效多少句，0=一直生效',
          }[keyName];
          const suffix = ctx.close ? '>' : '';
          return (help ? [head(help)] : []).concat(vals.map((v) => ({ label: v, snippet: v + suffix, cpos: v.length })));
        }
        case 'sound_beat_next': {
          const keys = ['每几轮播放一次节奏音', '从第几句开始', '模式', '间距', '音高', '音量', '句数'];
          const used = (ctx.used || []).map((k) => k === '每' ? '每几轮播放一次节奏音' : k === '首' ? '从第几句开始' : k);
          const suffix = ctx.close ? '>' : '';
          return [head('继续设置（可留空）：每几轮播放一次节奏音=几句一轮（每隔几句响一次）；从第几句开始=每轮第几句响（省略=周期）；模式=遇到原录音时怎么办（替换=静音原音只留节奏 / 叠加=原音+节奏 / 空白=只补无录音句）'),
            ...keys.filter((k) => !used.includes(k)).map((k) => {
              const base = ' ' + k + '=';
              return { label: k + '=', snippet: base + suffix, cpos: base.length };
            })];
        }
        case 'set_mode': return [['普通','normal'],['交替','turn'],['主角','host'],['关闭','off']].map(([label,snippet])=>({label,snippet,cpos:snippet.length}));
        case 'set_bool': return [['开启','on'],['关闭','off']].map(([label,snippet])=>({label,snippet,cpos:snippet.length}));
        case 'set_side': return [['左','left'],['右','right']].map(([label,snippet])=>({label,snippet,cpos:snippet.length}));
        case 'set_weaken': return [['变暗','dim'],['半透明','opacity'],['模糊','blur'],['退场','exit'],['保持','none']].map(([label,snippet])=>({label,snippet,cpos:snippet.length}));
        case 'set_seat': return [['同场单席制','single'],['同场双席制','double']].map(([label,snippet])=>({label,snippet,cpos:snippet.length}));
        case 'set_num': {
          const presets={weaken_rate:['65','45','85'],portrait_in:['15','8','24'],portrait_out:['15','8','24'],portrait_dist:['64','40','100']};
          return (presets[ctx.key]||[]).map(v=>({label:v,snippet:v,cpos:v.length}));
        }
        case 'set_char': return dyn(charNames().filter((n)=>!['旁白','KP','Narrator'].includes(n)),(n)=>n,(n)=>n.length);
        case 'am_dur': case 'tx_dur': case 'speed': case 'formula': case 'inline': case 'protocol':
        case 'bg_met': case 'tx_met': return fixed(ctx.type);
        case 'ab_met': return fixed('ab_met').concat([{ label: '（自定义）', act: 'customAb' }]);
        case 'exit_met': return fixed('exit_met').concat([{ label: '（自定义：例如 fade=12）', act: 'customExit' }]);
        case 'rich': return [head('启用效果')].concat(fixed('rich'), [head('取消效果')], fixed('unrich'));
        case 'charactor': return dyn(charNames(), (n) => ctx.dot ? n + '.' : n, (n) => ctx.dot ? n.length + 1 : n.length);
        case 'subtype': {
          const out = dyn(subTypes(ctx.name), (n) => ctx.dot ? n + '.' : n, (n) => ctx.dot ? n.length + 1 : n.length);
          if (ctx.dot) {
            const cols = customCols();
            if (cols.length) out.push(head('（全部差分·自定义列）'), ...dyn(cols, (n) => n, (n) => n.length + 2));
          }
          return out;
        }
        case 'dot': return (S.dot || []).filter((d) => (d[0].indexOf('差分') >= 0 ? ctx.dot : ctx.comma)).map((d) => ({ label: d[0], snippet: d[1], cpos: d[2] }));
        case 'background': return [{ label: '（黑）', snippet: 'black', cpos: 5 }, { label: '（白）', snippet: 'white', cpos: 5 }]
          .concat(dyn(mediaNames('background'), (n) => n, (n) => n.length));
        case 'animation': return [{ label: '（无）', snippet: '<animation>:NA', cpos: 15, force: true }]
          .concat([{ label: '——', seponly: true }])
          .concat(dyn(mediaNames('anime'), (n) => n, (n) => n.length));
        case 'bubble': return [{ label: '（无）', snippet: '<bubble>:NA', cpos: 11, force: true }]
          .concat([{ label: '——', seponly: true }])
          .concat(dyn(mediaNames('bubble'), (n) => n + '("","")', (n) => n.length + 4))
          .concat(dyn(mediaNames('chatwindow'), (n) => n + '("","")', (n) => n.length + 4));
        case 'bgm': return [{ label: '（停止）', snippet: 'stop', cpos: 4 }, { label: '——', seponly: true }]
          .concat(dyn(mediaNames('bgm'), (n) => n, (n) => n.length))
          .concat([{ label: '——', seponly: true }, { label: '（导入文件）', act: 'importBGM' }]);
        case 'audio': return [
          { label: '（语音合成）', snippet: '{*}', cpos: 3, disabled: !ctx.asterisk },
          { label: '（导入文件）', act: 'importSE' }, { label: '——', seponly: true },
          { label: '（无）', snippet: '{NA}', cpos: 4 }, { label: '——', seponly: true },
        ].concat(dyn(mediaNames('audio'), (n) => '{' + n + '}', (n) => n.length + 1));
        case 'audio|tx_met': return [
          { label: '（语音合成）', snippet: '{*}', cpos: 3 }, { label: '（导入文件）', act: 'importSE' },
          { label: '——', seponly: true }, head('文字效果'),
        ].concat(fixed('tx_met'), [head('音效'), { label: '（无）', snippet: '{NA}', cpos: 4 }, { label: '——', seponly: true }])
          .concat(dyn(mediaNames('audio'), (n) => '{' + n + '}', (n) => n.length + 1));
        case 'chatwindow': return dyn(mediaNames('chatwindow'), (n) => n, (n) => n.length);
        case 'move': {
          const out = [head('自由位置')];
          out.push(...dyn(mediaNames('freepos'), (n) => n, (n) => n.length + 2));
          out.push(head('立绘'));
          out.push(...dyn(mediaNames('anime'), (n) => n, (n) => n.length + 2));
          out.push(head('气泡'));
          out.push(...dyn(mediaNames('bubble').concat(mediaNames('chatwindow')), (n) => n, (n) => n.length + 2));
          out.push(head('背景'));
          out.push(...dyn(mediaNames('background'), (n) => n, (n) => n.length + 2));
          return out;
        }
        case 'operator': return [{ label: '+', snippet: '+', cpos: 1 }, { label: '-', snippet: '-', cpos: 1 }];
        case 'posexp': {
          const out = [head('位置点')];
          out.push(...dyn(mediaNames('bezier'), (n) => n, (n) => n.length));
          out.push(head('点网格'));
          out.push(...dyn(mediaNames('posgrid'), (n) => n + '[0,0]', (n) => n.length + 5));
          const coords = posCoords();
          if (coords.length) { out.push(head('（坐标）')); out.push(...dyn(coords, (n) => n, (n) => n.length)); }
          return out;
        }
        case 'columns': return dyn(customCols(), (n) => n, (n) => n.length + 2);
        case 'color': return [{ label: '黑', snippet: '#000000', cpos: 8 }, { label: '白', snippet: '#ffffff', cpos: 8 }, { label: '——', seponly: true }, { label: '（选择颜色）', act: 'colorPicker' }];
        case 'fontsize': {
          const out = [];
          for (let i = 10; i <= 100; i += 10) out.push({ label: String(i), snippet: String(i), cpos: String(i).length + 1 });
          return out;
        }
        default: return [];
      }
    }

    return { SNIPPETS: S, charRows, charNames, subTypes, customCols, mediaDefs, mediaNames, menuItems };
  }

  MW.Features.Editor.createRglCompletion = createRglCompletion;
})();
