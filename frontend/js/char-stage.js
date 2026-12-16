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

  /* ---------------- 站位状态（按真实剧本行号） ---------------- */
  const MARK = /^\s*#\s*mw-pos:(\d+)\b(.*)$/i;
  const PosState = (MW.PosState = {
    read() {
      const map = {};
      (MW.lines() || []).forEach((raw, i) => {
        const m = String(raw).match(MARK);
        if (!m) return;
        const body = m[2] || '';
        const dist = (body.match(/\bdist=(\w+)/) || [])[1] || '';
        const pos = (posName((body.match(/\bpos=(\w+)/) || [])[1] || '') ? (body.match(/\bpos=(\w+)/) || [])[1] : '');
        map[Number(m[1])] = { dist, pos, line: i + 1 };
      });
      return map;
    },
    get(line) { return this.read()[line] || { dist: '', pos: '', line: 0 }; },
    /** 一次写入 dist+pos（一条撤销），传 null 可单独改一项；重复点同一个格子=取消该项 */
    setBoth(line, dist, pos) {
      const state = this.read();
      const cur = state[line] || { dist: '', pos: '', line: 0 };
      const same=(dist===null || dist===cur.dist) && (pos===null || pos===cur.pos);
      if (dist!==null) cur.dist=same ? '' : dist;
      if (pos!==null) cur.pos=same ? '' : pos;
      const text=`# mw-pos:${line} dist=${cur.dist || '-'} pos=${cur.pos || '-'}`;
      return MW.mutateScript(a=>{
        if (cur.line) a[cur.line-1]=cur.dist || cur.pos ? text : '';
        else if (cur.dist || cur.pos) a.push(text);
      }, `设置第 ${line} 行站位`);
    },
    set(line, key, val) { return this.setBoth(line, key === 'dist' ? val : null, key === 'pos' ? val : null); },
  });

  /** 检查器「说话人」区下方的站位网格 HTML */
  function posSectionHTML(line) {
    const cur = PosState.get(line);
    const rows = DIST.map(([dk, dn]) => `<div class="pos-row">
      <span class="pos-dlabel">${dn}</span>
      <div class="pos-cells">${POS.map(([pk, pn]) =>
        `<button class="pos-cell ${cur.dist === dk && cur.pos === pk ? 'on' : ''}" data-pos-dist="${dk}" data-pos-key="${pk}" title="${dn} · ${pn}" aria-label="站位 ${dn} ${pn}" aria-pressed="${cur.dist === dk && cur.pos === pk}">${pn}</button>`).join('')}</div>
    </div>`).join('');
    const label = cur.dist ? `${distName(cur.dist)}${cur.pos ? ' · ' + posName(cur.pos) : ''}` : '默认';
    return `<div class="insp-sec pos-sec"><div class="insp-sec-head"><span class="t">站位</span><span class="tiny">${esc(label)}</span></div>
      ${rows}
      <div class="pos-hint">选一个格写入这一行；再点一次取消。导出时作为注释保留，回声工坊可安全互转。</div>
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

  MW.CharStage = { PosState, posSectionHTML, openCharStudio, DIST, POS };
})();
