/* 摸工坊 · 角色表情管理 + 对白站位（参考 LetGal Studio）
 * - 表情：来自工程角色表的 Subtype（default/生气/释然…），缩略网格管理。
 * - 站位：语义化的「距离 × 位置」，按行存进剧本注释 # mw-pos:<行> dist=<..> pos=<..>。
 *   注释跟回声扩展语法同一套：内核当注释保留，跨模式/导出/导入都同步。
 */
(function () {
  'use strict';
  const MW = window.MW;
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const esc = MW.esc;

  const DIST = [['far', '远'], ['mid', '中'], ['near', '近']];
  const POS = [['left', '左'], ['cleft', '中左'], ['center', '中'], ['cright', '中右'], ['right', '右']];
  const distName = (k) => (DIST.find((d) => d[0] === k) || [])[1] || '';
  const posName = (k) => (POS.find((p) => p[0] === k) || [])[1] || '';

  /* ---------------- 站位状态（按真实剧本行号） ----------------
   * 所有站位都以「媒体库中该角色绑定的立绘坐标/缩放」为基准：
   * - dist 远/中/近 → 相对倍率缩放 + 轻微纵向偏移；
   * - pos 左/中左/中/中右/右 → 相对基准 x 的横向偏移；
   * - dx/dy/scale 可选微调覆写（由检查器统一设置栏显式写入）。
   * 与内核 crates/kernel/src/features/timeline/plan.rs 的 STATION 常量保持一致。
   */
  const STATION = {
    pos: { left: -192, cleft: -96, center: 0, cright: 96, right: 192 },
    dist: {
      far: { scale: 0.86, dy: -40 },
      mid: { scale: 1, dy: 0 },
      near: { scale: 1.18, dy: 0 },
    },
    headroom: 24,
  };
  const MARK = /^\s*#\s*mw-pos:(\d+)\b(.*)$/i;
  const round2 = (n) => Math.round(n * 100) / 100;
  const fmtN = (n) => String(round2(n));
  const numTok = (body, key) => {
    const m = String(body || '').match(new RegExp('\\b' + key + '=(-?\\d+(?:\\.\\d+)?)'));
    return m ? Number(m[1]) : null;
  };
  const markText = (line, s) => {
    const d = s.dist || '', p = s.pos || '';
    const hasDx = Number.isFinite(s.dx), hasDy = Number.isFinite(s.dy), hasSc = Number.isFinite(s.scale) && s.scale > 0;
    if (!d && !p && !hasDx && !hasDy && !hasSc) return '';
    const parts = [`# mw-pos:${line}`, `dist=${d || '-'}`, `pos=${p || '-'}`];
    if (hasDx) parts.push(`dx=${fmtN(s.dx)}`);
    if (hasDy) parts.push(`dy=${fmtN(s.dy)}`);
    if (hasSc) parts.push(`scale=${round2(s.scale)}`);
    return parts.join(' ');
  };
  const PosState = (MW.PosState = {
    read() {
      const map = {};
      (MW.lines() || []).forEach((raw, i) => {
        const m = String(raw).match(MARK);
        if (!m) return;
        const body = m[2] || '';
        const dRaw = (body.match(/\bdist=([\w-]+)/) || [])[1] || '';
        const pRaw = (body.match(/\bpos=([\w-]+)/) || [])[1] || '';
        const dist = /^[\w]+$/.test(dRaw) && dRaw !== '-' ? dRaw : '';
        const pos = posName(pRaw) ? pRaw : '';
        map[Number(m[1])] = { dist, pos, dx: numTok(body, 'dx'), dy: numTok(body, 'dy'), scale: numTok(body, 'scale'), line: i + 1 };
      });
      return map;
    },
    get(line) { return this.read()[line] || { dist: '', pos: '', dx: null, dy: null, scale: null, line: 0 }; },
    _write(line, cur, existingLine, label) {
      const text = markText(line, cur);
      if (!existingLine && !text) return Promise.resolve();
      return MW.mutateScript(a => {
        if (existingLine) a[existingLine - 1] = text;
        else if (text) a.push(text);
      }, label);
    },
    /** 点站位格：一次写入 dist+pos（一条撤销），清掉显式微调；再点同一个格=取消该格 */
    setBoth(line, dist, pos) {
      const state = this.read();
      const cur = Object.assign({ dist: '', pos: '', dx: null, dy: null, scale: null }, state[line] || {});
      const same = (dist === null || dist === cur.dist) && (pos === null || pos === cur.pos);
      if (dist !== null) cur.dist = same ? '' : dist;
      if (pos !== null) cur.pos = same ? '' : pos;
      cur.dx = cur.dy = cur.scale = null;
      return this._write(line, cur, cur.line, `设置第 ${line} 行站位`);
    },
    set(line, key, val) { return this.setBoth(line, key === 'dist' ? val : null, key === 'pos' ? val : null); },
    /** 统一设置栏：显式写入 dx/dy/scale 或切换远近层级（null=清除该覆写） */
    setTune(line, patch = {}) {
      const state = this.read();
      const cur = Object.assign({ dist: '', pos: '', dx: null, dy: null, scale: null }, state[line] || {});
      if ('dist' in patch) cur.dist = patch.dist === null || patch.dist === undefined ? '' : String(patch.dist);
      if ('pos' in patch) cur.pos = patch.pos === null || patch.pos === undefined ? '' : String(patch.pos);
      for (const k of ['dx', 'dy', 'scale']) {
        if (k in patch) cur[k] = patch[k] == null || patch[k] === '' ? null : (Number.isFinite(Number(patch[k])) ? Number(patch[k]) : null);
      }
      return this._write(line, cur, cur.line, `调整第 ${line} 行站位`);
    },
    clear(line) {
      const cur = this.read()[line];
      if (!cur || !cur.line) return Promise.resolve();
      return this._write(line, { dist: '', pos: '', dx: null, dy: null, scale: null }, cur.line, `恢复第 ${line} 行站位基准`);
    },
  });

  /** 读取媒体库中该行说话角色的立绘基准几何（与内核 layout::sprite_geom 回退规则一致） */
  function mediaBase(line) {
    const base = { x: 470, y: 1080, height: 1000, scale: 1, anchor: 'bottom', mode: 'height', anim: '', name: '', found: false };
    let parsed = null;
    try { parsed = MW.parseLine ? MW.parseLine(MW.getLine(line) || '') : null; } catch (_) {}
    const sp = parsed?.speakers?.[0];
    if (!sp) return base;
    base.name = sp.name || '';
    let info = null;
    try { info = MW.charInfo?.(sp.name, sp.subtype); } catch (_) {}
    const anim = info?.animation && info.animation !== 'NA' ? String(info.animation).trim() : '';
    base.anim = anim;
    if (!anim || !MW.S?.doc?.media || !MW.MediaCodec?.parseMediaText) return base;
    const media = (MW.MediaCodec.parseMediaText(MW.S.doc.media) || []).find((m) => m.name === anim);
    if (!media) return base;
    base.found = true;
    const args = media.args || {};
    if (media.type === 'GroupedAnimation') {
      base.x = 0; base.y = 0; base.mode = 'natural'; base.scale = 1;
      return base;
    }
    let pos = args.pos ?? args.position;
    if (Array.isArray(pos) && pos.length >= 2 && Number.isFinite(Number(pos[0])) && Number.isFinite(Number(pos[1]))) {
      base.x = Number(pos[0]); base.y = Number(pos[1]);
    } else if (pos && typeof pos === 'object' && !Array.isArray(pos)) {
      const px = Number(pos.x ?? pos[0]), py = Number(pos.y ?? pos[1]);
      if (Number.isFinite(px) && Number.isFinite(py)) { base.x = px; base.y = py; }
    }
    if (Number.isFinite(Number(args.scale))) base.scale = Number(args.scale);
    base.mode = args.height != null ? 'height' : 'natural';
    if (Number.isFinite(Number(args.height))) base.height = Number(args.height);
    else if (Number.isFinite(Number(args.size))) base.height = Number(args.size);
    if (typeof args.anchor === 'string' && args.anchor) base.anchor = args.anchor;
    return base;
  }

  /** 由基准几何 + 站位标记求最终坐标/缩放（与内核 apply_station_mark 一致） */
  function stationSolve(mark, base) {
    const m = mark || {};
    const tier = STATION.dist[m.dist] || { scale: 1, dy: 0 };
    const hasDx = Number.isFinite(m.dx), hasDy = Number.isFinite(m.dy), hasScale = Number.isFinite(m.scale) && m.scale > 0;
    const dx = hasDx ? m.dx : (Object.prototype.hasOwnProperty.call(STATION.pos, m.pos) ? STATION.pos[m.pos] : 0);
    const dy0 = hasDy ? m.dy : tier.dy;
    const factor = hasScale ? m.scale : tier.scale;
    let x = base.x + dx;
    let y = base.y + dy0;
    // 高度模式 + 底部锚点：放大时让画框裁腿不裁头（显式 dy 时不改动）
    if (!hasDy && base.mode !== 'natural' && base.anchor === 'bottom' && factor > 1) {
      y = Math.max(y, base.height * base.scale * factor + STATION.headroom);
    }
    return { dx, dy: y - base.y, rawDy: dy0, factor, x, y, scale: base.scale * factor, hasDy, hasScale };
  }

  /** 检查器统一设置栏的输入处理（avg/pro 共用）；返回是否写入 */
  function applyStationInput(line, key, raw) {
    if (!line) return false;
    const value = String(raw == null ? '' : raw).trim();
    const base = mediaBase(line);
    const patch = {};
    if (key === 'dist') {
      patch.dist = value;
      patch.dy = null;
      patch.scale = null;
    } else if (key === 'pos') {
      patch.pos = value;
      patch.dx = null;
    } else if (key === 'dx') {
      patch.dx = value === '' || !Number.isFinite(Number(value)) ? null : round2(Number(value));
    } else if (key === 'x') {
      if (value === '' || !Number.isFinite(Number(value))) return false;
      patch.dx = round2(Number(value) - base.x);
    } else if (key === 'y') {
      if (value === '' || !Number.isFinite(Number(value))) return false;
      patch.dy = round2(Number(value) - base.y);
    } else if (key === 'zoom') {
      const pct = Number(value);
      if (value === '' || !Number.isFinite(pct) || pct <= 0) return false;
      patch.scale = round2(Math.max(0.1, Math.min(5, pct / 100)));
    } else return false;
    PosState.setTune(line, patch);
    return true;
  }

  /** 检查器「说话人」区下方的站位设置面板（AVG / 专业模式共用） */
  function posSectionHTML(line) {
    const cur = PosState.get(line);
    const base = mediaBase(line);
    const v = stationSolve(cur, base);
    const rowCells = (dk, dn) => POS.map(([pk, pn]) =>
      `<button type="button" class="pos-cell ${cur.dist === dk && cur.pos === pk ? 'on' : ''}" data-pos-dist="${dk}" data-pos-key="${pk}" title="${dn} · ${pn}（相对媒体基准偏移 ${STATION.pos[pk] >= 0 ? '+' : ''}${STATION.pos[pk]}px）" aria-label="站位 ${dn} ${pn}" aria-pressed="${cur.dist === dk && cur.pos === pk}">${pn}</button>`).join('');
    const rows = DIST.map(([dk, dn]) => `<div class="pos-row">
      <span class="pos-dlabel">${dn}</span>
      <div class="pos-cells">${rowCells(dk, dn)}</div>
    </div>`).join('');
    const summary = cur.dist || cur.pos ? `${distName(cur.dist)}${cur.pos ? ' · ' + posName(cur.pos) : ''}` : '媒体基准';
    const baseLabel = base.found ? `${base.name || '角色'} · ${base.anim}` : (base.name ? `${base.name} · 默认基准` : '默认基准');
    const basePct = Math.round(base.scale * 1000) / 10;
    const zoomPct = Math.round(v.factor * 100);
    const distOpts = [['', '跟随基准'], ['far', '远'], ['mid', '中'], ['near', '近']]
      .map(([val, label]) => `<option value="${val}"${(cur.dist || '') === val ? ' selected' : ''}>${label}</option>`).join('');
    return `<div class="insp-sec pos-sec" data-pos-line="${line}"><div class="insp-sec-head"><span class="t">角色站位</span><span class="tiny pos-summary">${esc(summary)}</span></div>
      <div class="pos-base" title="以媒体库中该角色绑定立绘的坐标与缩放为基准">
        <div class="pos-base-main"><span class="pos-base-k">媒体基准</span><b>${esc(baseLabel)}</b></div>
        <div class="pos-base-vals"><span>X <b>${fmtN(base.x)}</b></span><span>Y <b>${fmtN(base.y)}</b></span><span>缩放 <b>${basePct}%</b></span><span class="pos-base-mode">${base.mode === 'height' ? '底边锚点' : '原图左上角'}</span></div>
        <button type="button" class="pos-reset" data-pos-reset="${line}" title="清除本行站位，恢复媒体库配置"${!(cur.line || cur.dist || cur.pos || cur.dx != null || cur.dy != null || cur.scale != null) ? ' disabled' : ''}>恢复基准</button>
      </div>
      <div class="pos-grid" role="group" aria-label="远近层级与左右偏移">${rows}</div>
      <div class="pos-tune" role="group" aria-label="统一设置站位">
        <label class="pos-f pos-f-dist"><span>远近层级</span><select class="select" data-pos-tune="dist" aria-label="远近层级">${distOpts}</select></label>
        <label class="pos-f"><span>左右偏移</span><span class="pos-num"><input class="input" type="number" step="4" data-pos-tune="dx" value="${fmtN(v.dx)}" aria-label="左右偏移"><em>px</em></span></label>
        <label class="pos-f"><span>缩放大小</span><span class="pos-num"><input class="input" type="number" step="1" min="10" max="500" data-pos-tune="zoom" value="${zoomPct}" aria-label="缩放大小"><em>%</em></span></label>
        <label class="pos-f"><span>位置 X</span><span class="pos-num"><input class="input" type="number" step="1" data-pos-tune="x" value="${fmtN(v.x)}" aria-label="位置 X"><em>px</em></span></label>
        <label class="pos-f"><span>位置 Y</span><span class="pos-num"><input class="input" type="number" step="1" data-pos-tune="y" value="${fmtN(v.y)}" aria-label="位置 Y"><em>px</em></span></label>
      </div>
      <div class="pos-now" data-pos-now>当前：X <b>${fmtN(v.x)}</b> · Y <b>${fmtN(v.y)}</b> · 缩放 <b>${zoomPct}%</b>${!v.hasDy && base.mode !== 'natural' && base.anchor === 'bottom' && v.factor > 1 ? ' <i>· 放大自动护头</i>' : ''}</div>
      <div class="pos-hint">以媒体库立绘坐标/缩放为基准；远近层级与左右格按相对偏移换算，也可直接改坐标或缩放（100% = 媒体基准）。导出时注释保留。</div>
    </div>`;
  }

  /* ---------------- 角色表情管理弹窗 ---------------- */
  function allChars() {
    const names = MW.uniqueCharNames ? MW.uniqueCharNames() : [];
    return names.map((name) => ({ name, variants: MW.variantsOf ? MW.variantsOf(name) : ['default'] }));
  }

  function openCharStudio(preselect) {
    const line=MW.S.selection.line;
    let name=preselect || MW.parseLine(MW.getLine(line)).speakers?.[0]?.name || allChars()[0]?.name || '';
    let variant=MW.parseLine(MW.getLine(line)).speakers?.find(s=>s.name===name)?.subtype || 'default';
    const draw=()=>{
      const chars=allChars(), variants=MW.variantsOf(name), assets=MW.S.summary?.mediaByType?.Animation || [];
      // 表情差分的视觉差异来自 Sprite 的眼睛图层（eyepath），身体（filepath）各差分相同。
      // 从完整 media 定义解析出每个差分 animation 的 filepath + eyepath，叠加显示真实表情。
      const defMap={};
      (window.MWEcho?.debug?.parseMediaText ? MWEcho.debug.parseMediaText(MW.S.doc?.media||'') : []).forEach(m=>{ defMap[m.name]=m; });
      const faceOf=(v)=>{
        const info=MW.charInfo(name,v);
        const anim=info?.animation;
        const def=(anim && anim!=='NA') ? defMap[anim] : null;
        // 分层图规则统一走 MW.spriteFaceSpec（与内核 sprite_anim_meta/sprite_geom 对齐），
        // 不再在本页重复写 usable 判定：差分表情来自 Sprite 的 eye/mouth 叠层。
        const spec=MW.spriteFaceSpec(def?.args || {});
        const body=spec.body || info?.portraitKey || MW.S.summary?.mediaAssets?.[anim] || '';
        const eye=spec.eye, mouth=spec.mouth;
        const bodyImg=(body && !MW.isBuiltinMedia?.(body))
          ? MW.imgAttrs(body,'',`alt="${esc(v)}"`)
          : (info?.portraitPath ? `<img src="${esc(info.portraitPath)}" alt="${esc(v)}">` : '');
        const layered=spec.layered && bodyImg;
        const layers=layered
          ? `${bodyImg}${eye?MW.imgAttrs(eye,'overlay eye','draggable="false"'):''}${mouth?MW.imgAttrs(mouth,'overlay mouth','draggable="false"'):''}`
          : '';
        if (layers) return { html:`<span class="mw-face">${layers}</span>`, hasFace:true, anim, body, eye, mouth };
        return { html:bodyImg || '<span>无立绘</span>', hasFace:false, anim, body, eye:'', mouth:'' };
      };
      const image=(v)=>faceOf(v).html;
      MW.Dialogs.open({title:'角色与表情', size:'wide',sub:`第 ${line} 行 · 选中表情后可预览，点「应用」才会改台词。`,body:`
        <div class="mw-cast"><nav><input class="input" id="swActorSearch" aria-label="搜索角色" placeholder="姓名 / 拼音首字母">${chars.map(c=>`<button class="btn ${c.name===name?'on':''}" data-cs-char="${esc(c.name)}">${esc(c.name)} · ${c.variants.length}</button>`).join('')}</nav>
        <div class="mw-cast-grid">${variants.map(v=>{
          const f=faceOf(v);
          return `<button class="${v===variant?'on':''}" data-cs-exp="${esc(v)}" title="${esc(v==='default'?'默认':v)}${f.anim&&f.anim!=='NA'?' · '+esc(f.anim):''}">${image(v)}<span class="cs-exp-label">${esc(v==='default'?'默认':v)}</span></button>`;
        }).join('')}</div>
        <div class="mw-cast-preview">${image(variant)}<b>${esc(name)} · ${esc(variant==='default'?'默认':variant)}</b>${(() => { const f=faceOf(variant); return f.anim&&f.anim!=='NA' ? `<small style="display:block;text-align:center;color:var(--fg-3);font-size:11px">表情：${esc(f.anim)}</small>` : '<small style="display:block;text-align:center;color:var(--warn-ink);font-size:11px">未绑定表情动画</small>'; })()}</div></div>
        <form class="mw-cast-form"><select class="select" aria-label="添加类型" id="csKind"><option value="exp">添加表情</option><option value="char">添加角色</option></select>
        <input id="csName" class="input" required maxlength="48" placeholder="输入名称" aria-label="名称">
        <select id="csArt" class="select" aria-label="绑定立绘"><option value="">沿用默认立绘</option>${assets.map(a=>`<option>${esc(a)}</option>`).join('')}<option value="NA">无立绘</option></select>
        <button class="btn" data-cs-add>添加</button></form>`,footer:`<button class="btn" data-close="1">关闭</button><button class="btn primary" id="csApply" ${variants.includes(variant)?'':'disabled'}>应用到第 ${line} 行</button>`,mount(box){
        $('#swActorSearch',box).oninput=e=>{const q=e.target.value.trim().toLowerCase();for(const b of $$('[data-cs-char]',box)){const n=b.dataset.csChar;b.hidden=!n.toLowerCase().includes(q)&&!MW.AvgTools.initials(n).includes(q);}};
        $$('[data-cs-char]',box).forEach(b=>b.onclick=()=>{name=b.dataset.csChar;variant=MW.variantsOf(name)[0];draw()});
        $$('[data-cs-exp]',box).forEach(b=>b.onclick=()=>{variant=b.dataset.csExp;draw()});
        $('#csApply',box).onclick=()=>{
          const raw=MW.getLine(line), speakers=MW.parseLine(raw).speakers;
          if (!speakers?.length) return MW.toast('先选中一句对白，再应用表情','warn');
          const idx=Math.max(0,speakers.findIndex(s=>s.name===name));
          const next=raw.replace(/^(\s*)\[([^\]]+)\]/,(_,indent,who)=>{
            const parts=who.split(',');const alpha=parts[idx].match(/\(\d*\)/)?.[0] || '';
            parts[idx]=name+alpha+(variant==='default'?'':'.'+variant);
            return `${indent}[${parts.join(',')}]`;
          });
          MW.Dialogs.close(); MW.replaceLine(line,next,`表情：${name} · ${variant}`);
        };
        $('form',box).onsubmit=async e=>{
          e.preventDefault(); const value=$('#csName',box).value.trim(), addChar=$('#csKind',box).value==='char';
          if (!/^[\w\u3400-\u9fff]+$/u.test(value)) return MW.toast('名称请使用汉字、字母、数字或下划线','warn');
          if (addChar ? chars.some(c=>c.name===value) : !name || variants.includes(value)) return MW.toast('名称已占用，或尚未选择角色','warn');
          const doc=MW.S.doc, rows=doc.chars.trimEnd().split(/\r?\n/);
          if (!rows[0]) rows[0]='Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\tHeader\tHitPoint';
          const keys=rows[0].replace(/^\uFEFF/,'').split('\t');
          const base=addChar ? [] : (rows.find(r=>r.startsWith(name+'\tdefault\t')) || rows.find(r=>r.startsWith(name+'\t')) || '').split('\t');
          const art=$('#csArt',box).value;
          const n=addChar ? value : name, v=addChar ? 'default' : value;
          const fields={Name:n,Subtype:v,Animation:art || base[keys.indexOf('Animation')] || 'NA',Header:n};
          rows.push(keys.map((k,i)=>fields[k] ?? base[i] ?? (k.endsWith('Rate')?'0':'NA')).join('\t'));
          MW.mark(addChar?'添加角色':'添加表情');doc.chars=rows.join('\n');
          if(art && art!=='NA') {
            const path=MW.S.summary.mediaAssets[art] || MW.S.summary.characters.find(c=>c.animation===art)?.portraits?.default;
            if(path) {doc.portraits ||= {}; (doc.portraits[n] ||= {})[v]=path;}
          }
          name=n;variant=v;MW.emit('doc');await MW.compileNow();if(box.querySelector('#csName') && $('#modalRoot.open')) draw();
        };
        MW.hydrateWildcardImgs?.(box);
      }});
    };
    draw();
  }

  MW.CharStage = { PosState, posSectionHTML, openCharStudio, DIST, POS, STATION, mediaBase, stationSolve, applyStationInput };
})();
