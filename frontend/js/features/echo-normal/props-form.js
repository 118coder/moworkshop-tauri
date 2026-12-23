/* Layer: feature (echo-normal)
 * Responsibility: Property panel HTML form controls (rows/selects/paths/colors), text mix-options editor, character diff property panel, and inline value editing for the normal workspace.
 * Depends on: injected { MW, S, esc, render, activeTab, patchMedia, setCharCell, audioMagicFor, renameMedia, charsRows, diffsOf, portraitOf, animMediaOf, charField, charTableHead } from echo-normal controller.
 * Exposes: MW.Features.EchoNormal.createPropsForm(ctx) -> { group, row, btn, labelColorRow, selectRow, boolRow, refRow, listRow, normalizePropertyPath, pathRow, iconListRow, colorRow, posRow, fxRgba, fxHex, fxStrokesOf, mixOptionsHTML, propsHTML, diffPropsHTML, INLINE_VALUE_ACT, applyInlineValue, startInlineValueEdit, numRow, fmtPos, fmtColor }.
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.EchoNormal = MW.Features.EchoNormal || {};

  function createPropsForm(ctx = {}) {
    const MW = ctx.MW || window.MW;
    const S = ctx.S || {};
    const esc = typeof ctx.esc === 'function' ? ctx.esc : (s) => String(s == null ? '' : s);
    const render = (...args) => { if (typeof ctx.render === 'function') return ctx.render(...args); };
    const activeTab = (...args) => (typeof ctx.activeTab === 'function' ? ctx.activeTab(...args) : null);
    const patchMedia = (...args) => { if (typeof ctx.patchMedia === 'function') return ctx.patchMedia(...args); };
    const setCharCell = (...args) => { if (typeof ctx.setCharCell === 'function') return ctx.setCharCell(...args); };
    const audioMagicFor = (...args) => (typeof ctx.audioMagicFor === 'function' ? ctx.audioMagicFor(...args) : { mode: 'none', fx: '机器人' });
    const renameMedia = (...args) => { if (typeof ctx.renameMedia === 'function') return ctx.renameMedia(...args); };
    const charsRows = (...args) => (typeof ctx.charsRows === 'function' ? ctx.charsRows(...args) : []);
    const diffsOf = (...args) => (typeof ctx.diffsOf === 'function' ? ctx.diffsOf(...args) : []);
    const portraitOf = (...args) => (typeof ctx.portraitOf === 'function' ? ctx.portraitOf(...args) : '');
    const animMediaOf = (...args) => (typeof ctx.animMediaOf === 'function' ? ctx.animMediaOf(...args) : null);
    const charField = (...args) => (typeof ctx.charField === 'function' ? ctx.charField(...args) : '');
    const charTableHead = (...args) => (typeof ctx.charTableHead === 'function' ? ctx.charTableHead(...args) : []);
  /* ===== 官方字段控件（GUI_ElementEdit：数值/下拉/色块/文件/复选） ===== */
  const LABEL_COLORS = MW.EchoLabels?.keys ? MW.EchoLabels.keys() : ['Violet', 'Iris', 'Caribbean', 'Lavender', 'Cerulean', 'Forest', 'Rose', 'Mango', 'Purple', 'Blue', 'Teal', 'Magenta', 'Tan', 'Green', 'Brown', 'Yellow'];
  function labelColorRow(value) {
    const hit = MW.EchoLabels?.resolve ? MW.EchoLabels.resolve(value) : null;
    const shown = hit || (MW.EchoLabels?.resolve ? MW.EchoLabels.resolve('Lavender') : null);
    const cur = shown ? shown.key : (value || 'Lavender');
    const opts = MW.EchoLabels?.options ? MW.EchoLabels.options() : LABEL_COLORS.map((k) => ({ v: k, t: k }));
    const dotStyle = shown ? `background:${shown.hex}` : '';
    const dotTitle = shown ? `${shown.zh}（${shown.key}）${hit ? '' : ' · 默认'}` : cur;
    return `<div class="en-row"><label>标色</label>
      <div class="en-lbl-wrap"><i class="en-lbl-dot" style="${dotStyle}" title="${esc(dotTitle)}"></i>
      <select class="en-select" data-set="label_color" data-kind="str" title="选择回声工坊 16 色标签，整条卡片标题会同步着色">
        ${opts.map((o) => `<option value="${esc(o.v)}" ${String(o.v) === String(cur) ? 'selected' : ''}>${esc(o.t)}</option>`).join('')}
      </select></div></div>`;
  }
  function selectRow(label, key, value, options, kind) {
    const cur = value == null ? '' : String(value);
    return `<div class="en-row"><label>${esc(label)}</label>
      <select class="en-select" data-set="${esc(key)}" data-kind="${esc(kind || 'str')}">
        ${options.map((o) => {
          const v = typeof o === 'object' ? o.v : o;
          const t = typeof o === 'object' ? o.t : o;
          return `<option value="${esc(v)}" ${String(v) === cur ? 'selected' : ''}>${esc(t)}</option>`;
        }).join('')}
      </select></div>`;
  }
  function boolRow(label, key, value) {
    return selectRow(label, key, value === true ? 'true' : 'false', [{ v: 'true', t: '是' }, { v: 'false', t: '否' }], 'bool');
  }
  function refRow(label, key, value, type, allowNone) {
    const opts = [];
    if (allowNone) opts.push({ v: '', t: '（无）' });
    S.media.filter((m) => !type || m.type === type).forEach((m) => opts.push({ v: '$' + m.name, t: m.name }));
    return selectRow(label, key, value == null ? '' : String(value), opts, 'ref');
  }
  function listRow(label, key, value) {
    const n = Array.isArray(value) ? value.length : 0;
    const txt = Array.isArray(value) ? `[${value.map((x) => Array.isArray(x) ? '(' + x.join(',') + ')' : (x === null ? 'None' : x)).join(', ')}]` : String(value == null ? '（无）' : value);
    return row(label, n ? `${n} 项 · ${txt}` : '（空）', [btn('编辑', `editList:${key}`)]);
  }
  function normalizePropertyPath(raw) {
    let v = MW.cleanPath ? MW.cleanPath(raw) : String(raw == null ? '' : raw).trim();
    v = v.replace(/^["'“”]+|["'“”]+$/g, '').trim();
    return v.replace(/\\/g, '/');
  }
  function pathRow(label, key, value) {
    const v = value ? String(value) : '';
    // 路径值本身可点击 inline 编辑（支持直接粘贴带引号的 Windows 路径）；「选择」按钮直接弹资源管理器。
    return `<div class="en-row"><label>${esc(label)}</label>
      <div class="val" data-val-act="path:${esc(key)}" data-copy-val="${esc(v)}" title="${esc(v || '（无）')}（点击修改 · Alt+点击复制）">${esc(v || '（无）')}</div>
      ${btn('选择', `pickFile:${key}`)}</div>`;
  }
  function iconListRow(label, key, value) {
    const arr = Array.isArray(value) ? value : [];
    const txt = arr.length ? `${arr.length} 个文件 · ${arr.map(String).join('，')}` : '（空）';
    return `<div class="en-row"><label>${esc(label)}</label>
      <div class="val" data-copy-val="${esc(txt)}" title="${esc(txt)}（点击复制）">${esc(txt)}</div>
      <button class="mini" data-edit="pickIconFiles:${esc(key)}">选择</button></div>`;
  }
  function colorRow(label, key, value) {
    return row(label, fmtColor(value), [btn('选择', `pickRGBA:${key}`)]);
  }
  function posRow(label, key, value) {
    return row(label, fmtPos(value), [btn('选择', `pickPos:${key}`)]);
  }

  /* ---------------- 文字混合选项（对齐 Photoshop 图层样式：多重描边 / 投影 / 外发光 / 混合模式） ---------------- */
  const FX_BLENDS = [
    ['source-over', '正常'], ['multiply', '正片叠底'], ['screen', '滤色'], ['overlay', '叠加'],
    ['darken', '变暗'], ['lighten', '变亮'], ['color-dodge', '颜色减淡'], ['color-burn', '颜色加深'],
    ['hard-light', '强光'], ['soft-light', '柔光'], ['difference', '差值'], ['exclusion', '排除'],
    ['hue', '色相'], ['saturation', '饱和度'], ['color', '颜色'], ['luminosity', '明度'], ['lighter', '相加'],
  ];
  const FX_PROJ = [['C', '居中'], ['E', '东'], ['W', '西'], ['N', '北'], ['S', '南'], ['NE', '东北'], ['NW', '西北'], ['SE', '东南'], ['SW', '西南']];
  function fxRgba(v, fb) {
    if (Array.isArray(v) && v.length >= 3) return [Number(v[0]) || 0, Number(v[1]) || 0, Number(v[2]) || 0, v[3] == null ? 255 : Number(v[3])];
    return fb.slice();
  }
  function fxHex(rgba) {
    return '#' + rgba.slice(0, 3).map((x) => Math.max(0, Math.min(255, Math.round(Number(x) || 0))).toString(16).padStart(2, '0')).join('');
  }
  function fxStrokesOf(a) {
    const raw = Array.isArray(a.fx_strokes) ? a.fx_strokes : [];
    return raw.map((s) => Array.isArray(s) ? [fxRgba(s[0], [255, 255, 255, 255]), Math.max(0, Number(s[1]) || 0), String(s[2] || 'C'), s[3] == null ? 100 : Math.max(0, Math.min(100, Number(s[3]) || 0))] : null).filter(Boolean);
  }
  function mixOptionsHTML(m) {
    const a = m.args || {};
    const strokes = fxStrokesOf(a);
    const shadow = Array.isArray(a.fx_shadow) ? a.fx_shadow : null;
    const glow = Array.isArray(a.fx_glow) ? a.fx_glow : null;
    // 默认展示「完整混合选项」：之前按已有效果自动聚焦子面板，用户看不到其余选项。
    const panel = S.mixPanel[m.name] || 'all';
    const show = (k) => panel === 'all' || panel === k;
    const rows = [];
    rows.push(`<div class="en-row"><label>混合选项</label><select class="en-select" data-mix-panel title="选择要编辑的混合效果">
      ${[['all', '完整混合选项'], ['stroke', '多重描边'], ['shadow', '投影'], ['glow', '外发光'], ['blend', '混合模式与不透明度']].map(([v, t]) => `<option value="${v}" ${panel === v ? 'selected' : ''}>${t}</option>`).join('')}
    </select></div>`);
    if (show('stroke')) {
      rows.push('<div class="en-mix-sec"><div class="en-mix-title">多重描边 <span class="en-mix-hint">从外圈到内圈依次绘制，最多 8 层</span></div>');
      if (!strokes.length) rows.push('<div class="form-note">还没有额外描边；点下方「添加描边」可叠加多层描边（例如外层黑边 + 内层白边）。</div>');
      strokes.forEach((st, i) => {
        rows.push(`<div class="en-mix-card en-mix-stroke" data-mix-stroke="${i}">
          <div class="en-mix-card-head"><b>描边 ${i + 1}</b><button class="mini" data-mix-stroke-del="${i}" title="删除这一层描边">删除</button></div>
          <div class="en-mix-grid">
            <label class="en-mix-field"><span>颜色</span><input type="color" class="en-mix-color" data-mix-stroke-color="${i}" value="${fxHex(st[0])}" title="描边颜色"></label>
            <label class="en-mix-field"><span>宽度 px</span><input type="number" class="en-input en-mix-num" data-mix-stroke-width="${i}" value="${st[1]}" min="0" max="128" step="0.5" title="描边宽度"></label>
            <label class="en-mix-field"><span>方向</span><select class="en-select en-mix-sel" data-mix-stroke-proj="${i}" title="投影方向">${FX_PROJ.map(([v, t]) => `<option value="${v}" ${st[2] === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
            <label class="en-mix-field"><span>不透明 %</span><input type="number" class="en-input en-mix-num" data-mix-stroke-opacity="${i}" value="${st[3]}" min="0" max="100" step="1" title="不透明度 %"></label>
          </div>
        </div>`);
      });
      rows.push(`<div class="en-row en-mix-actions"><label></label><button class="mini primary" data-mix-stroke-add ${strokes.length >= 8 ? 'disabled' : ''}>＋ 添加描边</button></div></div>`);
    }
    if (show('shadow')) {
      const sh = shadow ? [fxRgba(shadow[0], [0, 0, 0, 180]), Number(shadow[1]) || 0, Number(shadow[2]) || 0, shadow[3] == null ? 6 : Number(shadow[3]), shadow[4] == null ? 100 : Number(shadow[4])] : null;
      rows.push(`<div class="en-mix-sec"><div class="en-mix-title">投影 <span class="en-mix-hint">按文字和描边的整体轮廓投影</span></div>
        <label class="en-check"><input type="checkbox" data-mix-shadow-toggle ${sh ? 'checked' : ''}> 启用投影</label>`);
      if (sh) rows.push(`<div class="en-mix-grid">
        <label class="en-mix-field"><span>颜色</span><input type="color" class="en-mix-color" data-mix-shadow-color value="${fxHex(sh[0])}" title="投影颜色"></label>
        <label class="en-mix-field"><span>不透明 %</span><input type="number" class="en-input en-mix-num" data-mix-shadow="4" value="${sh[4]}" min="0" max="100" step="1" title="不透明度 %"></label>
        <label class="en-mix-field"><span>水平偏移 px</span><input type="number" class="en-input en-mix-num" data-mix-shadow="1" value="${sh[1]}" step="1" title="水平偏移"></label>
        <label class="en-mix-field"><span>垂直偏移 px</span><input type="number" class="en-input en-mix-num" data-mix-shadow="2" value="${sh[2]}" step="1" title="垂直偏移"></label>
        <label class="en-mix-field"><span>模糊 px</span><input type="number" class="en-input en-mix-num" data-mix-shadow="3" value="${sh[3]}" min="0" max="128" step="1" title="模糊"></label>
      </div>`);
      rows.push('</div>');
    }
    if (show('glow')) {
      const gl = glow ? [fxRgba(glow[0], [255, 255, 255, 200]), glow[1] == null ? 8 : Number(glow[1]), glow[2] == null ? 100 : Number(glow[2])] : null;
      rows.push(`<div class="en-mix-sec"><div class="en-mix-title">外发光 <span class="en-mix-hint">沿文字外轮廓向四周扩散</span></div>
        <label class="en-check"><input type="checkbox" data-mix-glow-toggle ${gl ? 'checked' : ''}> 启用外发光</label>`);
      if (gl) rows.push(`<div class="en-mix-grid">
        <label class="en-mix-field"><span>颜色</span><input type="color" class="en-mix-color" data-mix-glow-color value="${fxHex(gl[0])}" title="发光颜色"></label>
        <label class="en-mix-field"><span>大小 px</span><input type="number" class="en-input en-mix-num" data-mix-glow="1" value="${gl[1]}" min="0" max="128" step="1" title="大小"></label>
        <label class="en-mix-field"><span>不透明 %</span><input type="number" class="en-input en-mix-num" data-mix-glow="2" value="${gl[2]}" min="0" max="100" step="1" title="不透明度 %"></label>
      </div>`);
      rows.push('</div>');
    }
    if (show('blend')) {
      const blend = FX_BLENDS.some(([v]) => v === a.fx_blend) ? a.fx_blend : 'source-over';
      const op = a.fx_opacity == null ? 100 : Math.max(0, Math.min(100, Number(a.fx_opacity) || 0));
      rows.push(`<div class="en-mix-sec"><div class="en-mix-title">混合模式与不透明度</div>
        <div class="en-mix-grid">
          <label class="en-mix-field en-mix-field-wide"><span>混合模式</span><select class="en-select" data-mix-blend>${FX_BLENDS.map(([v, t]) => `<option value="${v}" ${blend === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>
          <label class="en-mix-field"><span>不透明 %</span><input class="en-input en-mix-num" type="number" data-mix-opacity value="${op}" min="0" max="100" step="1"></label>
        </div></div>`);
    }
    rows.push(`<div class="en-row en-mix-actions"><label>操作</label><button class="mini" data-mix-reset title="清除这个文字素材的全部混合效果">重置混合选项</button></div>`);
    return group('混合选项', rows);
  }

  /** 互动模式定位微调（保存在媒体定义参数里，随工程文本持久化；仅互动模式生效）。 */
  function interactiveRows(a) {
    return group('互动定位微调', [
      '<div class="form-note">互动模式自动按透明可见边界裁剪并以底部中心归一化；这里可按工程像素微调位置和缩放（默认 0 / 0 / 1，只影响互动座位）。</div>',
      numRow('水平偏移 X', a.interactive_dx ?? 0, 'interactive_dx', 10),
      numRow('垂直偏移 Y', a.interactive_dy ?? 0, 'interactive_dy', 10),
      numRow('缩放倍率', a.interactive_scale ?? 1, 'interactive_scale', 0.05),
    ]);
  }

  function propsHTML(t) {
    if (t && t.kind === 'char') return diffPropsHTML(t);
    if (!S.sel) {
      return group('基本信息', [
        '<div class="en-row"><label>提示</label><div class="val plain">从中间选一个材料</div></div>',
      ]);
    }
    const m = S.sel;
    const a = m.args || {};
    const ty = m.type;
    const groups = [];
    groups.push(group('基本信息', [
      row('类型', `'${ty}'`, [btn('帮助', `help:${ty}`)]),
      row('媒体名', m.name, [btn('输入', 'rename')]),
      labelColorRow(a.label_color),
    ]));

    // 官方各类型字段（ScriptParser.type_keyword_position）
    if (ty === 'Pos' || ty === 'FreePos') {
      groups.push(group('坐标', [posRow('位置', 'pos', a.pos)]));
      return groups.join('');
    }
    if (ty === 'PosGrid') {
      groups.push(group('点网格', [
        posRow('起点', 'pos', a.pos), posRow('终点', 'end', a.end),
        numRow('X 步长', a.x_step, 'x_step', 1), numRow('Y 步长', a.y_step, 'y_step', 1),
      ]));
      return groups.join('');
    }
    if (ty === 'BezierCurve') {
      groups.push(group('贝塞尔曲线', [
        posRow('起点', 'pos', a.pos),
        listRow('左控制点', 'control_left', a.control_left),
        listRow('右控制点', 'control_right', a.control_right),
        listRow('锚点', 'anchor', a.anchor),
        listRow('帧点', 'frame_point', a.frame_point),
        listRow('速度公式', 'speed_formula', a.speed_formula),
      ]));
      return groups.join('');
    }
    if (['Text', 'StrokeText', 'RichText', 'HPLabel'].includes(ty)) {
      groups.push(group('字体', [
        pathRow('字体路径', 'fontfile', a.fontfile),
        numRow('字号', a.fontsize, 'fontsize', 1),
        colorRow('颜色', 'color', a.color),
        numRow('单行字数', a.line_limit, 'line_limit', 1),
      ]));
      if (ty !== 'HPLabel') groups.push(mixOptionsHTML(m));
      if (ty === 'StrokeText' || ty === 'RichText') {
        groups.push(group('描边', [
          colorRow('描边颜色', 'edge_color', a.edge_color ?? [255,255,255,255]),
          numRow('描边宽度', a.edge_width ?? (ty==='StrokeText'?1:0), 'edge_width', 1),
          selectRow('投影方向', 'projection', a.projection || 'C', ['C', 'E', 'W', 'N', 'S', 'NE', 'NW', 'SE', 'SW']),
        ]));
      }
      if (ty === 'RichText') {
        groups.push(group('富文本图标', [
          numRow('图标缩放', a.scale, 'scale', 0.1),
          listRow('图标键', 'sub_key', a.sub_key),
          iconListRow('图标文件', 'sub_icon', a.sub_icon),
        ]));
      }
      if (ty === 'HPLabel') {
        groups.push(group('血条', [
          row('标记格式', a.marker || 'A/B', [btn('输入', 'edit:marker')]),
          pathRow('前景图', 'fg_path', a.fg_path),
          pathRow('背景图', 'bg_path', a.bg_path),
          selectRow('对齐', 'align', a.align || 'left', ['left', 'center', 'right']),
          numRow('宽度', a.width, 'width', 1),
          numRow('重复', a.repeat, 'repeat', 1),
        ]));
      }
      return groups.join('');
    }
    if (['Bubble', 'Balloon', 'DynamicBubble', 'ChatWindow'].includes(ty)) {
      const boxTitle = ty === 'ChatWindow' ? '聊天窗' : ty === 'Balloon' ? '气球' : ty === 'DynamicBubble' ? '动态气泡' : '气泡';
      groups.push(group(boxTitle, [
        pathRow('底图', 'filepath', a.filepath),
        numRow('缩放', a.scale, 'scale', 0.01),
        posRow('位置', 'pos', a.pos),
      ]));
      if (ty !== 'ChatWindow') {
        const mainRows = [
          refRow('字体', 'Main_Text', a.Main_Text, 'Text', true),
          posRow('位置', 'mt_pos', a.mt_pos),
        ];
        if (ty === 'DynamicBubble') {
          mainRows.push(posRow('终点', 'mt_end', a.mt_end));
          mainRows.push(selectRow('填充方式', 'fill_mode', a.fill_mode || 'stretch', [{ v: 'stretch', t: '拉伸' }, { v: 'collage', t: '拼贴' }]));
          mainRows.push(selectRow('适配轴', 'fit_axis', a.fit_axis || 'free', [{ v: 'free', t: '自由' }, { v: 'vertical', t: '垂直' }, { v: 'horizontal', t: '水平' }]));
        } else {
          mainRows.push(numRow('旋转', a.mt_rotate, 'mt_rotate', 1));
        }
        mainRows.push(selectRow('水平对齐', 'align', a.align || 'left', ['left', 'center', 'right']));
        mainRows.push(selectRow('垂直对齐', 'vertical_align', a.vertical_align || 'top', ['top', 'center', 'bottom']));
        mainRows.push(numRow('行距', a.line_distance, 'line_distance', 0.1));
        mainRows.push(numRow('行数', a.line_num_est, 'line_num_est', 1));
        groups.push(group('主文本', mainRows));

        const headRows = ty === 'Balloon'
          ? [
              listRow('字体', 'Header_Text', a.Header_Text),
              listRow('位置', 'ht_pos', a.ht_pos),
              listRow('旋转', 'ht_rotate', a.ht_rotate),
              listRow('目标', 'ht_target', a.ht_target),
              listRow('对齐', 'head_align', a.head_align),
            ]
          : [
              refRow('字体', 'Header_Text', a.Header_Text, 'Text', true),
              posRow('位置', 'ht_pos', a.ht_pos),
              numRow('旋转', a.ht_rotate, 'ht_rotate', 1),
              selectRow('目标', 'ht_target', a.ht_target || 'Name', [{ v: 'Name', t: 'Name' }, { v: '显示名', t: '显示名' }]),
              selectRow('对齐', 'head_align', a.head_align || 'left', ['left', 'center', 'right']),
            ];
        groups.push(group('头文本', headRows));
      } else {
        groups.push(group('子气泡', [
          listRow('子气泡键', 'sub_key', a.sub_key),
          listRow('子气泡', 'sub_Bubble', a.sub_Bubble),
          listRow('子立绘', 'sub_Anime', a.sub_Anime),
          listRow('子对齐', 'sub_align', a.sub_align),
        ]));
        groups.push(group('滚动边界', [
          posRow('滚动起点', 'sub_pos', a.sub_pos),
          posRow('滚动终点', 'sub_end', a.sub_end),
          numRow('左边界', a.am_left, 'am_left', 1),
          numRow('右边界', a.am_right, 'am_right', 1),
          numRow('子项间距', a.sub_distance, 'sub_distance', 1),
        ]));
      }
      return groups.join('');
    }
    if (ty === 'Background') {
      groups.push(group('图像', [
        pathRow('图片路径', 'filepath', a.filepath),
        numRow('缩放', a.scale, 'scale', 0.01),
        posRow('位置', 'pos', a.pos),
      ]));
      return groups.join('');
    }
    if (ty === 'GroupedAnimation') {
      groups.push(group('组合立绘', [posRow('整体位置', 'pos', a.pos)]));
      groups.push(group('子立绘', [
        listRow('子立绘列表', 'subanimation_list', a.subanimation_list),
        listRow('子立绘坐标', 'subanimation_current_pos', a.subanimation_current_pos),
      ]));
      return groups.join('');
    }
    if (ty === 'BuiltInAnimation') {
      groups.push(group('内置动画', [
        pathRow('动画资源/预设', 'filepath', a.filepath),
        numRow('缩放', a.scale, 'scale', 0.01),
        posRow('位置', 'pos', a.pos),
        numRow('拍率', a.tick, 'tick', 1),
        boolRow('循环播放', 'loop', a.loop !== false),
      ]));
      return groups.join('');
    }
    if (ty === 'Animation') {
      groups.push(group('立绘', [
        pathRow('图片路径', 'filepath', a.filepath),
        numRow('缩放', a.scale, 'scale', 0.01),
        posRow('位置', 'pos', a.pos),
        numRow('拍率', a.tick, 'tick', 1),
        boolRow('循环播放', 'loop', a.loop !== false),
      ]));
      groups.push(interactiveRows(a));
      return groups.join('');
    }
    if (ty === 'Sprite') {
      groups.push(group('简易精灵立绘', [
        pathRow('图片路径', 'filepath', a.filepath),
        numRow('缩放', a.scale, 'scale', 0.01),
        posRow('位置', 'pos', a.pos),
      ]));
      groups.push(interactiveRows(a));
      groups.push(group('眨眼与口型', [
        pathRow('眼睛图层', 'eyepath', a.eyepath),
        pathRow('嘴部图层', 'mouthpath', a.mouthpath),
        numRow('拍率', a.tick, 'tick', 1),
        numRow('眨眼均值', a.blink_mean, 'blink_mean', 0.1),
        numRow('眨眼方差', a.blink_std, 'blink_std', 0.1),
      ]));
      return groups.join('');
    }
    if (ty === 'Audio' || ty === 'BGM') {
      const rows = [
        pathRow('音频路径', 'filepath', a.filepath),
        numRow('音量', a.volume, 'volume', 5),
      ];
      if (ty === 'BGM') rows.push(boolRow('循环', 'loop', a.loop !== false));
      groups.push(group('音频', rows));
      if (ty === 'Audio') {
        const am = audioMagicFor(m.name);
        const presets = Object.keys(MW.SoundMagic?.presets || {}).filter((n) => n !== '原声');
        const magicRows = [
          `<div class="en-row"><label>用途</label><select class="en-select" data-audio-magic="mode">
            <option value="none" ${am.mode === 'none' ? 'selected' : ''}>不定义</option>
            <option value="beat" ${am.mode === 'beat' ? 'selected' : ''}>定义为节奏音</option>
            <option value="magic" ${am.mode === 'magic' ? 'selected' : ''}>作为音效魔术</option>
          </select></div>`,
        ];
        if (am.mode === 'magic') {
          magicRows.push(`<div class="en-row"><label>变声预设</label><select class="en-select" data-audio-magic="fx">
            ${presets.map((n) => `<option value="${esc(n)}" ${am.fx === n ? 'selected' : ''}>${esc(n)}</option>`).join('')}
          </select></div>`);
        }
        const opText = am.mode === 'magic' ? '把本段音频作为节奏音并套用变声预设'
          : am.mode === 'beat' ? '把本段音频作为节奏音，在对白句首触发'
            : '不定义用途；需要时再选节奏音或音效魔术';
        magicRows.push(`<div class="en-row"><label>操作</label><div class="val plain">${opText}</div>
          <button class="mini" data-act="openAudioMagic">打开音效魔术师</button></div>`);
        magicRows.push(`<div class="form-note">在音效魔术师里选好对白范围和节奏后写入剧本；会生成 &lt;全局:节奏音=本段音频 每几轮播放一次节奏音=3 从第几句开始=3 模式=替换&gt; 这类指令。</div>`);
        groups.push(group('音效魔术师', magicRows));
      }
      return groups.join('');
    }
    // 兜底：仍显示通用图像字段
    groups.push(group('图像', [
      pathRow('图片路径', 'filepath', a.filepath),
      numRow('缩放', a.scale, 'scale', 0.01),
      posRow('位置', 'pos', a.pos),
    ]));
    return groups.join('');
  }
  function diffPropsHTML(t) {
    const name = t.name;
    const d = S.selDiff && S.selDiff.name === name ? S.selDiff.diff : (diffsOf(name)[0] || 'default');
    const r = charsRows().find((x) => x.Name === name && (x.Subtype || 'default') === d) || {};
    const p = portraitOf(name, d);
    const m = animMediaOf(name, d);
    const animOptions = [{ v: 'NA', t: '（无）' }].concat(S.media.filter((x) => x.type === 'Animation' || x.type === 'Sprite').map((x) => ({ v: x.name, t: x.name })));
    const bubbleOptions = [{ v: 'NA', t: '（无）' }];
    S.media.filter((x) => ['Bubble', 'Balloon', 'DynamicBubble'].includes(x.type))
      .forEach((x) => bubbleOptions.push({ v: x.name, t: x.name }));
    S.media.filter((x) => x.type === 'ChatWindow').forEach((x) => {
      const keys = Array.isArray(x.args.sub_key) ? x.args.sub_key : [];
      keys.forEach((key) => bubbleOptions.push({
        v: `${x.name}:${key}`,
        t: `${x.name} · ${key}`,
      }));
    });
    const currentBubble = r.Bubble || 'NA';
    if (!bubbleOptions.some((x) => x.v === currentBubble)) {
      bubbleOptions.push({ v: currentBubble, t: `${currentBubble}（当前）` });
    }
    const custom = charTableHead().filter((h) => ['Name', 'Subtype', 'Animation', 'Bubble', 'Voice', 'SpeechRate', 'PitchRate'].indexOf(h) < 0);
    const rate = r.SpeechRate == null || r.SpeechRate === '' ? '0' : String(r.SpeechRate);
    const pitch = r.PitchRate == null || r.PitchRate === '' ? '0' : String(r.PitchRate);
    // 对齐回声工坊角色属性：角色 / 媒体 / 语音 / 自定义（自定义列可添加+删除-）。
    return `${group('角色', [
      row('名字', name, [btn('重命名', 'renameChar')]),
      row('差分', d, [d === 'default' ? '<button class="mini" disabled title="default 是初始立绘，不能重命名">重命名</button>' : btn('重命名', 'renameDiff'), btn('切换', 'pickDiff')]),
    ])}
    ${group('媒体', [
      selectRow('立绘', 'Animation', r.Animation || 'NA', animOptions, 'charmedia'),
      selectRow('气泡', 'Bubble', currentBubble, bubbleOptions, 'charmedia'),
    ])}
    ${group('语音', [
      row('音源', r.Voice || 'NA', [btn('选择', 'voice')]),
      row('语速', rate, [btn('选择', 'voice')]),
      row('语调', pitch, [btn('选择', 'voice')]),
    ])}
    ${group('自定义', custom.map((c) => row(c, r[c] == null ? '' : r[c], [btn('输入', `charcol:${c}`)])), `${btn('删除-', 'delCharCol')}${btn('添加+', 'addCharCol')}`)}`;
  }

  function group(title, rows, actions = '') {
    const folded = !!S.groupFold[title];
    const acts = actions ? `<span class="en-group-acts">${actions}</span>` : '';
    return `<div class="en-group${folded ? ' folded' : ''}"><div class="en-group-headbar"><button type="button" class="en-group-head" data-gfold="${esc(title)}" aria-expanded="${!folded}">${esc(title)}</button>${acts}</div>${folded ? '' : rows.filter(Boolean).join('')}</div>`;
  }
  function row(label, value, actions) {
    const acts = (actions || []).filter(Boolean).join('');
    const m = acts.match(/data-edit="([^"]+)"/);
    const attr = m
      ? `data-val-act="${m[1]}" data-copy-val="${esc(value)}" title="${esc(value)}（点击修改 · Alt+点击复制）"`
      : `data-copy-val="${esc(value)}" title="${esc(value)}（点击复制）"`;
    return `<div class="en-row"><label>${esc(label)}</label>
      <div class="val" ${attr}>${esc(value)}</div>${acts}</div>`;
  }
  const INLINE_VALUE_ACT = (a) => /^(?:num:|charcol:|path:)/.test(a) || a === 'rename' || a === 'edit:marker';
  async function applyInlineValue(action, raw) {
    const m = S.sel, tc = activeTab();
    const text = String(raw == null ? '' : raw).trim();
    if (action.startsWith('num:')) {
      const key = action.slice(4);
      const num = Number(text);
      if (!text || Number.isNaN(num)) { MW.toast('请输入数字', 'warn'); return; }
      if (tc && tc.kind === 'char' && ['SpeechRate', 'PitchRate'].includes(key)) {
        const d = S.selDiff ? S.selDiff.diff : 'default';
        const v = Math.max(-500, Math.min(500, num));
        setCharCell(tc.name, d, key, String(v));
        render();
        return;
      }
      if (!m) return;
      const val = key === 'interactive_scale' ? Math.max(0.02, num) : num;
      patchMedia(m.name, { [key]: val }, '设置' + key);
      render();
      return;
    }
    if (action.startsWith('path:')) {
      if (!m) return;
      const key = action.slice(5);
      const v = normalizePropertyPath(text);
      if (!v) { MW.toast('路径不能为空', 'warn'); return; }
      if (v === String(m.args[key] || '')) return;
      patchMedia(m.name, { [key]: v }, '设置' + key);
      render();
      return;
    }
    if (action.startsWith('charcol:')) {
      if (!tc || tc.kind !== 'char') return;
      const key = action.slice(8);
      const d = S.selDiff ? S.selDiff.diff : 'default';
      if (text === (charField(tc.name, d, key) || '')) return;
      setCharCell(tc.name, d, key, text);
      render();
      return;
    }
    if (action === 'rename') {
      if (!m || !text || text === m.name) return;
      void renameMedia(m.name, text);
      return;
    }
    if (action === 'edit:marker') {
      if (!m || !text) return;
      patchMedia(m.name, { marker: text }, '设置标记格式');
      render();
      return;
    }
  }
  function startInlineValueEdit(vEl, action) {
    if (!vEl || vEl.querySelector('.val-inline-input')) return;
    const old = vEl.innerHTML;
    const raw = vEl.dataset.copyVal != null ? vEl.dataset.copyVal : vEl.textContent;
    const cur = String(raw === '（未设置）' ? '' : raw);
    const inp = document.createElement('input');
    inp.className = 'val-inline-input';
    if (action.startsWith('num:')) { inp.type = 'number'; inp.inputMode = 'decimal'; }
    inp.value = cur;
    vEl.textContent = '';
    vEl.appendChild(inp);
    inp.focus(); inp.select();
    let done = false;
    const restore = () => { if (done) return; done = true; vEl.innerHTML = old; };
    const commit = async () => {
      if (done) return; done = true;
      const text = inp.value;
      try { await applyInlineValue(action, text); }
      finally { if (vEl.isConnected) vEl.innerHTML = old; }
    };
    inp.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); void commit(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); restore(); }
    });
    inp.addEventListener('click', (e) => e.stopPropagation());
    inp.addEventListener('blur', () => { if (!done) void commit(); });
  }
  function btn(text, act) {
    return `<button class="mini" data-edit="${esc(act)}">${esc(text)}</button>`;
  }
  function numRow(label, value, key, step) {
    const v = value == null ? '' : value;
    return `<div class="en-row"><label>${esc(label)}</label>
      <div class="val num" data-val-act="num:${esc(key)}" data-copy-val="${esc(v)}" title="${esc(v)}（点击修改 · Alt+点击复制）">${esc(v === '' ? '（未设置）' : v)}</div>
      <span class="en-step">
        <button data-step="${esc(key)}" data-dir="1" data-by="${step}">▲</button>
        <button data-step="${esc(key)}" data-dir="-1" data-by="${step}">▼</button>
      </span>
      <button class="mini" data-edit="num:${esc(key)}">数值</button></div>`;
  }
  function fmtPos(p) { return Array.isArray(p) ? `(${p[0]},${p[1]})` : '（未设置）'; }
  function fmtColor(c) { return Array.isArray(c) ? `(${c.join(',')})` : (c || '（未设置）'); }
    return {
      group, row, btn, labelColorRow, selectRow, boolRow, refRow, listRow, normalizePropertyPath, pathRow, iconListRow, colorRow, posRow,
      fxRgba, fxHex, fxStrokesOf, mixOptionsHTML, propsHTML, diffPropsHTML, INLINE_VALUE_ACT, applyInlineValue, startInlineValueEdit,
      numRow, fmtPos, fmtColor,
    };
  }

  MW.Features.EchoNormal.createPropsForm = createPropsForm;
})();
