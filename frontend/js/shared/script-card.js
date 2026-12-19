/* Layer: shared
 * Responsibility: 剧本卡片（专业模式 / AVG）共用的类型标签、角色名、模型与卡片头。
 * Depends on: window.MW (parseLine / CommandZh / esc 在调用时取，不要求加载顺序)。
 * Exposes: MW.ScriptCard = { KIND_LABEL, speakerNames, speakerLabel, speakerField, normalizeSpeakers, kindOf, model, headerHTML }.
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});

  const KIND_LABEL = Object.freeze({
    dialog: '对白',
    narration: '旁白',
    scene: '场景',
    perf: '演出',
    logic: '逻辑',
    note: '备注',
    extend: '扩展',
    raw: '原文',
  });
  const ICO = {
    background: 'image', animation: 'user', bubble: 'bubble', music: 'music',
    set: 'settings', move: 'arrow-up', table: 'note', wait: 'clock', dice: 'dice',
    hitpoint: 'heart', clear: 'eraser', comment: 'note', raw: 'text',
    fx: 'wand', camera: 'camera', weather: 'weather', prop: 'wand', title: 'text',
  };
  const NARRATION = /^(?:旁白|narrator|KP)$/i;

  function escHtml(v) {
    if (typeof MW.esc === 'function') return MW.esc(v);
    return String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  /** 解析结果或原文 → 角色名数组（保持出现顺序，去掉空名） */
  function speakerNames(p) {
    let obj = p;
    if (typeof p === 'string') obj = typeof MW.parseLine === 'function' ? MW.parseLine(p) : null;
    const list = Array.isArray(p) ? p : Array.isArray(obj && obj.speakers) ? obj.speakers : [];
    return list
      .map((s) => (typeof s === 'string' ? s : s && s.name))
      .map((s) => String(s == null ? '' : s).trim())
      .filter(Boolean);
  }

  /** 多个角色名用中文逗号连接；单个角色原样返回 */
  function speakerLabel(names) {
    if (names == null) return '';
    if (!Array.isArray(names) && typeof names === 'object' && names.speakers) {
      names = speakerNames(names);
    }
    const list = Array.isArray(names) ? names : [names];
    return list
      .map((n) => (typeof n === 'string' ? n : n && n.name))
      .map((s) => String(s == null ? '' : s).trim())
      .filter(Boolean)
      .join('，');
  }

  /** AVG 检查器角色输入框显示值（含 (透明度).差分，角色间用中文逗号） */
  function speakerField(p) {
    const list = p && Array.isArray(p.speakers) ? p.speakers : [];
    return list
      .map((s) => {
        if (typeof s === 'string') return s;
        if (!s || !s.name) return '';
        return String(s.name)
          + (s.alpha != null ? `(${s.alpha})` : '')
          + (s.subtype && s.subtype !== 'default' ? `.${s.subtype}` : '');
      })
      .filter(Boolean)
      .join('，');
  }

  /** 把检查器里输入的全角逗号 / 顿号规范成内核能拆分的 ASCII 逗号 */
  function normalizeSpeakers(value) {
    return String(value == null ? '' : value)
      .split(/[，、,]/)
      .map((s) => s.trim())
      .filter(Boolean)
      .join(',');
  }

  function firstOf(p) {
    const list = p && p.type === 'dialog' && Array.isArray(p.speakers) ? p.speakers.filter((s) => s && s.name) : [];
    if (list.length) return list[0];
    return p && p.type === 'dialog' ? { name: '旁白', subtype: 'default' } : null;
  }

  function normalizeInput(rawOrInput, parsed, seg) {
    if (rawOrInput && typeof rawOrInput === 'object' && !Array.isArray(rawOrInput)) {
      const i = rawOrInput;
      const raw = String(i.raw == null ? '' : i.raw);
      const p = i.parsed || (typeof MW.parseLine === 'function' ? MW.parseLine(raw) : { type: 'blank' });
      const s = i.seg || null;
      const fps = Number(i.fps) || (MW.S && MW.S.tl && MW.S.tl.fps) || 30;
      return {
        line: Number(i.line) || (s && Number(s.line)) || 0,
        raw, parsed: p, seg: s, ov: i.ov || {}, fps, label: i.label || '',
      };
    }
    const raw = String(rawOrInput == null ? '' : rawOrInput);
    const p = parsed || (typeof MW.parseLine === 'function' ? MW.parseLine(raw) : { type: 'blank' });
    const s = seg || null;
    const fps = (MW.S && MW.S.tl && MW.S.tl.fps) || 30;
    return {
      line: Number(s && s.line) || 0,
      raw, parsed: p, seg: s, ov: {}, fps, label: '',
    };
  }

  function kindOfInput(i) {
    const p = i.parsed || {};
    const raw = i.raw || '';
    if (p.type === 'dialog') {
      const first = firstOf(p);
      return NARRATION.test(first ? first.name : '') ? 'narration' : 'dialog';
    }
    if (/^<(background|bubble)>/i.test(raw)) return 'scene';
    if (p.cmd === 'compose') return 'perf';
    if (p.cmd && String(p.cmd).toLowerCase() === 'bgm') return 'perf';
    if (/^<(fx|camera|weather|animation|act|title|curtain|transition|particle|video|perf|at)>/i.test(raw)) return 'perf';
    if (/^<(set|dice|hitpoint|table|move|title|prop|clear|wait)(?:>|:)/i.test(raw)) return 'logic';
    if (p.type === 'comment' || (i.seg && i.seg.kind === 'comment')) return 'note';
    if (p.type === 'command' && /^(at|perf|particle|transition|curtain|video)$/i.test(p.cmd || '')) return 'perf';
    if (!raw.trim()) return 'note';
    if (p.type === 'raw' && raw.trim()) return 'raw';
    return 'extend';
  }

  /** 统一从 raw + parsed + seg 推导卡片 kind（旁白/对白仍按第一人判断） */
  function kindOf(rawOrInput, parsed, seg) {
    return kindOfInput(normalizeInput(rawOrInput, parsed, seg));
  }

  function commandInfo(i) {
    const p = i.parsed || {};
    const raw = i.raw || '';
    const tag = (raw.match(/^<([A-Za-z]+)/) || [])[1] || '';
    const CZ = MW.CommandZh || {};
    const zhTag = typeof CZ.tag === 'function' ? (s) => CZ.tag(s) : (s) => s;
    const zhBody = typeof CZ.body === 'function' ? (t, s, target) => CZ.body(t, s, target) : (t, s) => s;
    const zhShow = typeof CZ.show === 'function' ? (s) => CZ.show(s) : (s) => s;
    const zhTarget = typeof CZ.target === 'function' ? (t, s) => CZ.target(t, s) : (t, s) => s;
    let title = '扩展', text = '', arg = '', icon = 'settings';
    if (p.type === 'place') {
      if (p.what === 'background') { title = '切换背景'; icon = ICO.background; }
      else if (p.what === 'animation') { title = '放置立绘'; icon = ICO.animation; }
      else { title = '放置气泡'; icon = ICO.bubble; }
      text = p.target || '';
      arg = p.target || '';
    } else if (p.type === 'command') {
      const cmd = p.cmd || '';
      if (cmd === 'compose') {
        title = '演出模板'; text = String(p.body || '').split('|', 1)[0]; icon = 'settings';
      } else if (String(cmd).toLowerCase() === 'bgm') {
        title = '背景音乐'; text = p.body || ''; icon = ICO.music;
      } else {
        const map = { set: '设置', move: '移动', table: '表格', BGM: '背景音乐', bgm: '背景音乐', clear: '清除', wait: '等待' };
        title = map[cmd] || zhTag(cmd) || cmd;
        icon = ICO[cmd] || (cmd === 'compose' ? 'settings' : 'settings');
        text = p.body || '';
      }
      const body = cmd === 'compose' ? String(p.body || '').split('|', 1)[0] : zhBody(cmd, p.body || '', p.target || '');
      arg = p.target ? `${zhTarget(cmd, p.target)} = ${body}` : body;
    } else if (p.type === 'fx') {
      const map = { fx: '特效', camera: '镜头', weather: '天气', prop: '道具', title: '标题' };
      title = map[p.kind] || p.kind || '特效';
      text = p.body || '';
      arg = zhBody(p.kind || '', p.body || '');
      icon = ICO[p.kind] || 'wand';
    } else if (p.type === 'dice') {
      title = '骰子检定'; text = p.body || '';
      arg = String(p.body || '').replace(/[()]/g, ' ').trim(); icon = 'dice';
    } else if (p.type === 'hitpoint') {
      title = '血量变化'; text = p.body || ''; arg = p.body || ''; icon = 'heart';
    } else if (p.type === 'raw') {
      title = '原文'; text = String(raw).trim(); arg = p.text != null ? p.text : text; icon = 'warning';
    } else if (p.type === 'comment') {
      title = '备注'; text = p.text || '';
      arg = /^mw-fragment\b/.test(p.text || '') ? zhShow(raw) : (p.text || '');
      icon = 'note';
    } else if (!raw.trim()) {
      title = '空行'; text = ''; arg = '';
    } else if (p.type === 'command' && /^(at|perf|particle|transition|curtain|video)$/i.test(p.cmd || '')) {
      title = '演出'; text = p.body || raw; arg = p.body || raw; icon = ICO[p.cmd] || 'settings';
    } else if (tag && p.type === 'raw') {
      title = KIND_LABEL.raw || '原文';
    }
    return { title, text, arg, icon };
  }

  /**
   * 统一卡片模型。
   * 支持 model({ line, raw, parsed, seg, ov, fps }) 或 model(raw, parsed, seg)。
   * 返回字段：line/raw/parsed/seg/ov, type, kind, kindLabel, isDialog, isNarration,
   * speakers/names/speaker/speakerLabel/first, title/text/arg/icon,
   * start/frames/fps/duration/durationLabel/ovDuration/hasDuration。
   */
  function model(input, parsed, seg) {
    const i = normalizeInput(input, parsed, seg);
    const p = i.parsed || {};
    const kind = kindOfInput(i);
    const isDialog = p.type === 'dialog';
    const speakers = isDialog
      ? (Array.isArray(p.speakers) && p.speakers.filter((s) => s && s.name).length
        ? p.speakers.filter((s) => s && s.name)
        : [{ name: '旁白', subtype: 'default' }])
      : [];
    const first = speakers[0] || null;
    const names = speakers.map((s) => s.name);
    const speaker = first ? first.name : '';
    const label = speakerLabel(names);
    let title = KIND_LABEL[kind] || kind;
    let text = '';
    let arg = '';
    let icon = '';
    if (isDialog) {
      title = label || '对白';
      text = p.text || '';
    } else if (!String(i.raw || '').trim()) {
      title = '空行';
    } else {
      const info = commandInfo(i);
      title = info.title;
      text = info.text;
      arg = info.arg;
      icon = info.icon;
      if (kind === 'extend' && i.label) title = i.label;
    }
    const segStart = i.seg && Number.isFinite(Number(i.seg.start)) ? Number(i.seg.start) : null;
    const frames = i.seg && Number.isFinite(Number(i.seg.frames)) ? Number(i.seg.frames) : 0;
    const ovDuration = Number(i.ov && i.ov.duration) || 0;
    const fps = i.fps || 30;
    const durFrames = ovDuration || frames;
    return {
      line: i.line,
      raw: i.raw,
      parsed: p,
      seg: i.seg,
      ov: i.ov || {},
      type: p.type || '',
      kind,
      kindLabel: KIND_LABEL[kind] || kind,
      isDialog,
      isNarration: kind === 'narration',
      speakers,
      names,
      speaker,
      speakerLabel: label,
      first,
      title,
      text,
      arg,
      icon,
      start: segStart,
      frames,
      fps,
      duration: durFrames / fps,
      durationLabel: durFrames > 0 ? `${(durFrames / fps).toFixed(1)}s` : '',
      ovDuration,
      hasDuration: durFrames > 0,
    };
  }

  /**
   * 统一卡片头：类型徽标 .kind.srow-kind + 标题 <b> + 分隔 + meta（标签 / 时长 / 时间 / #行号）。
   * opts: headClass / titleClass / titleStyle / title / kindLabel / sub / arg / tags(HTML 数组或字符串)
   *       time / duration / line(false 可隐藏) / beforeMeta / afterMeta
   */
  function headerHTML(m, opts) {
    const o = opts || {};
    const card = m && m.kind ? m : model(m || {});
    const label = o.kindLabel != null ? o.kindLabel : (card.kindLabel || KIND_LABEL[card.kind] || card.kind || '');
    const title = o.title != null ? o.title : (card.title || '');
    const sub = o.sub ? `<span class="sub">${escHtml(o.sub)}</span>` : '';
    const arg = o.arg != null && o.arg !== '' ? `<span class="cmd-arg">${escHtml(o.arg)}</span>` : '';
    const tags = o.tags ? (Array.isArray(o.tags) ? o.tags.join('') : String(o.tags)) : '';
    const duration = o.duration ? `<span class="tag mw-card-duration">${escHtml(o.duration)}</span>` : '';
    const time = o.time ? `<span class="mw-card-time">${escHtml(o.time)}</span>` : '';
    const line = o.line === false ? '' : `<span class="srow-line">#${escHtml(String(card.line == null ? '' : card.line))}</span>`;
    const headClass = ['hd', 'mw-card-head', o.headClass || ''].filter(Boolean).join(' ');
    const titleClass = ['mw-card-title', o.titleClass || ''].filter(Boolean).join(' ');
    const titleStyle = o.titleStyle ? ` style="${o.titleStyle}"` : '';
    const before = o.beforeMeta || '';
    const after = o.afterMeta || '';
    return `<div class="${headClass}"><span class="kind srow-kind">${escHtml(label)}</span><b class="${titleClass}"${titleStyle}>${escHtml(title)}</b>${sub}${arg}<span class="sp"></span>${before}<span class="meta">${tags}${duration}${time}${line}</span>${after}</div>`;
  }

  MW.ScriptCard = {
    KIND_LABEL,
    speakerNames,
    speakerLabel,
    speakerField,
    normalizeSpeakers,
    kindOf,
    model,
    headerHTML,
  };
})();
