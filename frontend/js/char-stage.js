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
      if (dist !== null) cur.dist = dist === cur.dist ? '' : dist;
      if (pos !== null) cur.pos = pos === cur.pos ? '' : pos;
      const text = `# mw-pos:${line} dist=${cur.dist || '-'} pos=${cur.pos || '-'}`;
      const markLine = cur.line;
      return MW.mutateScript((a) => {
        // 关键：注释行插入/删除后，目标行会移动；用「去掉旧标记 → 在原行后插新标记」保持语义绑在正文行上
        let anchor = line; // 正文行号（原文数组里的位置）
        if (markLine && markLine <= a.length && MARK.test(String(a[markLine - 1]))) {
          a.splice(markLine - 1, 1);
          if (markLine - 1 < anchor) anchor--;
        }
        a.splice(anchor, 0, text);
        return a;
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
    const chars = allChars();
    let curName = preselect || (chars[0] && chars[0].name) || '';
    const root = $('#modalRoot');
    if (!root) return MW.toast('弹窗容器不存在', 'warn');

    const draw = () => {
      const ch = chars.find((c) => c.name === curName) || { name: curName, variants: ['default'] };
      const info = MW.charInfo ? MW.charInfo(curName, 'default') : null;
      const portrait = info && info.portraitPath;
      root.innerHTML = `<div class="modal-scrim" data-close="1"></div>
        <div class="modal wide" role="dialog" aria-modal="true" aria-labelledby="csTitle">
          <div class="modal-head"><div class="mh-body"><div class="eyebrow">Cast</div><div class="modal-title" id="csTitle">角色与表情</div></div>
            <button class="modal-close" data-close="1" aria-label="关闭"><svg><use href="#i-close"/></svg></button></div>
          <div class="modal-body cs-body">
            <aside class="cs-chars"><div class="cs-h">角色列表</div>
              ${chars.map((c) => `<button class="cs-char ${c.name === curName ? 'on' : ''}" data-cs-char="${esc(c.name)}">
                <span class="cs-avatar">${(() => { const ci = MW.charInfo && MW.charInfo(c.name, 'default'); return ci && ci.portraitPath ? `<img src="${esc(ci.portraitPath)}" alt="" onerror="this.style.display='none'">` : ''; })()}</span>
                <span class="cs-cname">${esc(c.name)}</span><span class="cs-cnum">${c.variants.length} 表情</span></button>`).join('') || '<div class="empty">还没有角色</div>'}
            </aside>
            <section class="cs-main">
              <div class="cs-h">表情资源 · ${esc(curName)} <span class="cs-hint">（点击缩略图把该表情写进当前对白）</span></div>
              <div class="cs-grid">
                ${ch.variants.map((v) => `<button class="cs-exp" data-cs-exp="${esc(v)}">
                  <span class="cs-exp-img">${portrait ? `<img src="${esc(portrait)}" alt="" onerror="this.style.display='none'">` : '<svg><use href="#i-user"/></svg>'}</span>
                  <span class="cs-exp-name">${esc(v === 'default' ? '默认' : v)}</span></button>`).join('')}
                <button class="cs-exp cs-add" data-cs-add="1"><span class="cs-exp-img"><svg><use href="#i-plus"/></svg></span><span class="cs-exp-name">添加表情</span></button>
              </div>
              <div class="cs-tip">表情来自工程角色表的「Subtype」列；添加表情就是在角色表里给 ${esc(curName)} 增加一行差分。数据随工程保存，所有模式共用。</div>
            </section>
          </div>
          <div class="modal-foot"><span class="tiny">表情 / 立绘由工程素材决定，这里只做选择与编排</span>
            <button class="btn ghost" data-close="1">关闭</button></div>
        </div>`;
      root.classList.add('open');
      root.setAttribute('aria-hidden', 'false');
      bind();
    };

    const applyExp = (v) => {
      const line = MW.S.selection.line;
      if (!line) return MW.toast('先选中一句对白，再选表情', 'warn');
      const p = MW.parseLine(MW.getLine(line));
      const sp = p.speakers && p.speakers[0];
      if (!sp) return MW.toast('这一行没有说话人', 'warn');
      const raw = MW.getLine(line);
      let next;
      if (/^\[([^\]]+)\]:/.test(raw)) next = raw.replace(/^\[([^\]]+)\]:/, (_m, who) => `[${who.split('.')[0]}${v && v !== 'default' ? '.' + v : ''}]:`);
      else return MW.toast('这行不是 [角色]:台词 格式，暂时改不了表情', 'warn');
      MW.replaceLine(line, next, `表情设为 ${v}`);
      MW.toast(`第 ${line} 行表情：${v === 'default' ? '默认' : v}`, 'ok', 1400);
    };

    const addExp = () => {
      const name = prompt(`给「${curName}」添加表情（Subtype 名，如：害羞）`);
      if (!name) return;
      const doc = MW.S.doc;
      const rows = String(doc.chars || '').split(/\r?\n/);
      const head = rows[0] || 'Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate\tHeader\tHitPoint';
      const tpl = rows.find((r) => r.startsWith(curName + '\t')) || head;
      const cells = tpl.split('\t');
      cells[0] = curName; cells[1] = name.trim();
      doc.chars = rows.concat([cells.join('\t')]).join('\n');
      MW.S.doc = doc;
      const idx = chars.findIndex((c) => c.name === curName);
      if (idx >= 0 && chars[idx].variants.indexOf(name.trim()) < 0) chars[idx].variants.push(name.trim());
      MW.toast(`已加表情「${name.trim()}」（记得保存工程）`, 'ok');
      draw();
    };

    const bind = () => {
      $$('[data-close="1"]', root).forEach((b) => b.onclick = () => { root.innerHTML = ''; root.classList.remove('open'); root.setAttribute('aria-hidden', 'true'); });
      $$('[data-cs-char]', root).forEach((b) => b.onclick = () => { curName = b.dataset.csChar; draw(); });
      $$('[data-cs-exp]', root).forEach((b) => b.onclick = () => { applyExp(b.dataset.csExp); });
      const add = $('[data-cs-add]', root); if (add) add.onclick = addExp;
    };
    draw();
  }

  MW.CharStage = { PosState, posSectionHTML, openCharStudio, DIST, POS };
})();
