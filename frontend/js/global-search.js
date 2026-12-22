/* 摸工坊 · 全局搜索（Ctrl/⌘+Shift+P；专业模式 Ctrl+K 留给时间轴添加编辑点）
 * 参考 LetGal Studio「全局搜索」：一个框搜章节、片段、台词、指令、资源；
 * 结果分组、命中高亮、正文/源码切换、点击定位到真实剧本行。
 * 所有模式共用：定位时自动切到普通模式并选中那一行；AVG 模式则让 AVG 自己跟随选中。
 */
(function () {
  'use strict';
  const MW = window.MW;
  const $ = (s, r) => (r || document).querySelector(s);
  const esc = MW.esc;

  /* 从当前剧本收集可搜索条目。
   * 每条：{ group, icon, title, sub, line, tags:[], raw, body }
   * group 用于分组标题；line 是真实 1-based 行号，用于定位。 */
  function collect() {
    const out = [];
    // 统一命令面板：把注册表里的命令与快捷键也变成可搜索条目。
    try {
      for (const c of MW.Commands?.list?.() || []) {
        if (!c.run) continue;
        const kbd = (c.keys || []).map((k) => MW.Commands.formatKey(k)).join(' / ');
        out.push({ group: '命令与快捷键', icon: 'command', title: c.title, sub: c.category, tags: [c.category, ...(kbd ? [kbd] : [])], raw: '', body: c.desc || '', kbd, command: c });
      }
    } catch (_) {}
    const lines = MW.lines();
    const S = MW.S;
    const ep = (S.source && S.source.episode) || '';

    // 1) 章节：#s 行 + 时间轴章节
    const seenChapterLine = new Set();
    lines.forEach((text, i) => {
      const m = String(text).match(/^\s*#s\s+(.+)$/i);
      if (m) {
        out.push({ group: '章节与片段', icon: 'book', title: m[1].trim(), sub: ep, line: i + 1,
          tags: ['章节'], raw: text, body: '' });
        seenChapterLine.add(i + 1);
      }
    });
    if (!out.length && S.tl && S.tl.chapters) {
      S.tl.chapters.forEach((c) => out.push({ group: '章节与片段', icon: 'book', title: c.title || '章节', sub: ep,
        line: c.line || 1, tags: ['章节'], raw: '#s ' + (c.title || ''), body: '' }));
    }

    // 2) AVG 的 Fragment（用块首行代表段落起点）
    try {
      const avg = S.avg;
      if (avg && avg.ready && typeof avg.search === 'function') {
        // 不直接依赖内部数组；用下面的台词扫描顺带生成 Fragment 视图
      }
    } catch (e) {}

    // 3) 台词 / 旁白 / 指令行
    lines.forEach((text, i) => {
      const raw = String(text);
      const t = raw.trim();
      if (!t || /^\s*#/.test(t)) return;
      let kind = 'raw', title = t, tags = [], body = '';
      const d = t.match(/^\[([^\]]+)\]:(.*)$/);            // [角色.表情]:台词
      const n = t.match(/^(.+?)[:：](.*)$/);               // 角色:台词（宽松）
      if (d) {
        const who = d[1].split('.')[0];
        title = d[2].trim() || '（空白台词）';
        body = d[2].trim();
        tags = ['正文', who];
        kind = 'dialog';
      } else if (n && !t.startsWith('<')) {
        title = (n[2] || '').trim() || '（空白台词）';
        body = (n[2] || '').trim();
        tags = ['正文', n[1].trim()];
        kind = 'dialog';
      } else if (t.startsWith('<')) {
        const tag = (t.match(/^<([^>]+)>/) || [])[1] || '指令';
        title = MW.CommandZh.show(t);
        body = t;
        tags = ['演出', tag];
        kind = 'perf';
      } else {
        title = t; body = t; tags = ['正文'];
      }
      out.push({ group: kind === 'perf' ? '演出指令' : '台词与正文', icon: kind === 'perf' ? 'sparkle' : 'bubble',
        title, sub: ep, line: i + 1, tags, raw, body });
    });

    // 4) 指令 / 效果目录（点击插入提示：不定位行，而是记一个 insert 模板）
    const cat = S.catalog || {};
    const addCmd = (name, group, icon) => {
      if (!name) return;
      out.push({ group: '指令与效果', icon: icon || 'wand', title: String(name), sub: group,
        line: 0, tags: ['指令'], raw: String(name), body: '', hint: '指令' });
    };
    for(const e of MW.Perf?.catalog?.effects||[])addCmd(e.name,'演出台','sparkle');
    const presets = cat.presets || {};
    Object.keys(presets).forEach((k) => {
      const v = presets[k];
      if (Array.isArray(v)) v.forEach((x) => addCmd(typeof x === 'string' ? x : (x.name || x.id || x.title), k, 'sparkle'));
      else if (v && typeof v === 'object') Object.keys(v).slice(0, 40).forEach((kk) => addCmd(v[kk].name || v[kk].title || kk, k, 'sparkle'));
    });
    const looks = cat.looks || [];
    if (Array.isArray(looks)) looks.slice(0, 60).forEach((x) => addCmd(typeof x === 'string' ? x : (x.name || x.title), '画面风格', 'wand'));

    // 5) 角色 / 场景资源（来自工程素材表）
    const doc = S.doc || {};
    MW.uniqueCharNames().forEach(c=>out.push({group:'角色与资源',icon:'user',title:c,sub:'角色',tags:MW.variantsOf(c),raw:c,body:'',character:c}));
    for(const [type,names] of Object.entries(S.summary?.mediaByType || {})) for(const name of names) if(type!=='comment')
      out.push({group:'角色与资源',icon:'image',title:name,sub:type,tags:['素材'],raw:name,body:'',asset:type});
    return out;
  }

  /** 高亮命中片段：返回安全 HTML */
  function hi(text, q) {
    const s = String(text == null ? '' : text);
    if (!q) return esc(s);
    const i = s.toLowerCase().indexOf(q.toLowerCase());
    if (i < 0) return esc(s);
    return esc(s.slice(0, i)) + '<mark>' + esc(s.slice(i, i + q.length)) + '</mark>' + esc(s.slice(i + q.length));
  }

  let root = null;
  function open(opts) {
    opts = opts || {};
    root = $('#cmdkRoot');
    if (!root) return MW.toast('全局搜索容器不存在', 'warn');
    const items = collect();
    const prevFocus = document.activeElement;
    root.innerHTML = `<div class="cmdk gs" data-modal-overlay="1"><div class="cmdk-box">
      <div class="cmdk-input"><svg><use href="#i-search"/></svg>
        <input placeholder="搜台词、资源、章节…或输入命令（容器/AVG/时间轴）" id="gsInput" aria-label="全局搜索">
        <button class="gs-mode" id="gsMode" title="切换正文 / 源码（Tab）">正文</button>
      </div>
      <div class="cmdk-list" id="gsList" role="listbox"></div>
      <div class="cmdk-foot"><span><span class="kbd">↑↓</span> 选择</span><span><span class="kbd">Tab</span> 正文/源码</span><span><span class="kbd">Enter</span> 定位</span><span><span class="kbd">Esc</span> 关闭</span><span class="sp"></span><span id="gsCount"></span></div>
    </div></div>`;
    const input = $('#gsInput', root), list = $('#gsList', root), modeBtn = $('#gsMode', root), count = $('#gsCount', root);
    let sel = 0, srcMode = false, filtered = [], totalMatches = 0, truncatedLimit = 0;

    const groupsOf = (arr) => {
      const order = ['命令与快捷键', '工程操作', '章节与片段', '台词与正文', '演出指令', '指令与效果', '角色与资源'];
      const map = new Map();
      arr.forEach((x) => { if (!map.has(x.group)) map.set(x.group, []); map.get(x.group).push(x); });
      const keys = [...map.keys()].sort((a, b) => {
        const ia = order.indexOf(a), ib = order.indexOf(b);
        return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
      });
      const rows = []; let idx = 0;
      keys.forEach((k) => {
        rows.push({ head: k });
        map.get(k).forEach((x) => rows.push({ item: x, index: idx++ }));
      });
      return { rows, total: idx };
    };

    const draw = () => {
      const { rows, total } = groupsOf(filtered);
      filtered=rows.filter(r=>r.item).map(r=>r.item);
      const q = input.value.trim();
      list.innerHTML = rows.map((r) => {
        if (r.head) return `<div class="gs-group">${esc(r.head)}</div>`;
        const x = r.item, active = r.index === sel;
        const shown = srcMode ? x.raw : (x.body || x.title);
        return `<div class="cmdk-item gs-item ${active ? 'active' : ''}" role="option" aria-selected="${active}" data-i="${r.index}">
          <svg><use href="#i-${esc(x.icon || 'bubble')}"/></svg>
          <span class="gs-main"><span class="gs-title">${hi(x.title, q)}</span>${srcMode && x.body ? `<span class="gs-src">${hi(MW.CommandZh.show(x.raw), q)}</span>` : ''}</span>
          <span class="gs-tags">${(x.tags || []).slice(0, x.kbd ? 1 : 3).map((t) => `<span>${esc(t)}</span>`).join('')}</span>
          ${x.kbd ? `<span class="gs-kbd">${x.kbd.split(' / ').map((k) => `<span class="kbd">${esc(k)}</span>`).join('')}</span>` : ''}
          ${x.line ? `<span class="gs-line">L${x.line}</span>` : ''}
        </div>`;
      }).join('') || '<div class="empty">没有匹配。换个关键词试试。</div>';
      count.textContent = truncatedLimit && totalMatches > total
        ? `显示前 ${total} / 共 ${totalMatches} 项`
        : total + ' 个结果';
      list.querySelectorAll('[data-i]').forEach((el) => {
        el.onclick = () => execute(Number(el.dataset.i));
        el.onmouseenter = () => { sel = Number(el.dataset.i); list.querySelectorAll('.gs-item').forEach((n) => n.classList.toggle('active', n === el)); };
      });
      const activeEl = list.querySelector('.gs-item.active');
      if (activeEl) activeEl.scrollIntoView({ block: 'nearest' });
    };

    const execute = (i) => {
      const x = filtered[i];
      cleanup();
      if (!x) return;
      if (x.command) return Promise.resolve().then(() => x.command.run()).catch((e) => MW.toast?.('命令执行失败：' + (e?.message || e), 'err', 4200));
      if (x.locate) return Promise.resolve(MW.setMode('normal')).then(()=>{if(MW.S.mode==='normal')return window.MWEcho.locateMedia()});
      if (x.character) return MW.CharStage.openCharStudio(x.character);
      if (x.asset) {
        MW.setMode('normal');
        if (window.MWEcho?.state) { window.MWEcho.state.q = ''; window.MWEcho.state.filter = ''; }
        const type=({FreePos:'Pos',PosGrid:'Pos',BezierCurve:'Pos',BGM:'Audio',Sprite:'Animation',RichText:'Text',Balloon:'Bubble',DynamicBubble:'Bubble',ChatWindow:'Bubble'})[x.asset] || x.asset;
        window.MWEcho.open({id:'media-'+type,kind:'media',type});
        const card=[...document.querySelectorAll('#echoNormal .en-card')].find(c=>c.dataset.name===x.title || c.querySelector('.head')?.textContent.trim()===x.title);card?.click();card?.scrollIntoView({block:'nearest'});return;
      }
      if (x.hint) { MW.setMode('stage'); MW.Perf.search(x.title); return; }
      if (x.line) {
        MW.Reel.go(x.line, 'search').catch(e => MW.toast(e.message, 'err'));
      } else if (opts.onHint) {
        opts.onHint(x);
      } else {
        MW.toast('这一项没有对应的剧本行', 'warn');
      }
    };

    const apply = () => {
      const q = input.value.trim().toLowerCase();
      const qTokens = q ? q.split(/\s+/).filter(Boolean) : [];
      const matches = q ? items.filter((x) => {
        const hay = (x.title + ' ' + MW.CommandZh.chinese(x.raw) + ' ' + x.body + ' ' + x.raw + ' ' + (x.sub || '') + ' ' + (x.tags || []).join(' ')).toLowerCase();
        return qTokens.every((tk) => hay.includes(tk));
      }) : items;
      const relinkHay = '找回素材 素材重定位 脱机文件 缺图 缺失素材 relink offline missing';
      const relinkHit = qTokens.length && qTokens.every((tk) => relinkHay.includes(tk));
      const all = relinkHit ? [{group:'工程操作',icon:'folder',title:'找回素材',tags:['检查脱机文件'],raw:'',body:'',locate:true}, ...matches] : matches;
      totalMatches = all.length;
      truncatedLimit = q ? 300 : 60;
      filtered = all.slice(0, truncatedLimit);
      sel = 0; draw();
    };

    const key = (e) => {
      if (e.isComposing || e.keyCode===229) return;
      if (e.key === 'Tab') { e.preventDefault(); srcMode = !srcMode; modeBtn.textContent = srcMode ? '源码' : '正文'; draw(); }
      else if (e.key === 'Escape') { e.preventDefault(); cleanup(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(filtered.length - 1, sel + 1); draw(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); draw(); }
      else if (e.key === 'Enter') { e.preventDefault(); execute(sel); }
    };
    const cleanup = () => {
      if (root) root.innerHTML = '';
      document.removeEventListener('keydown', key);
      if (prevFocus && prevFocus !== document.body && document.contains(prevFocus) && prevFocus.getClientRects?.().length) {
        try { prevFocus.focus({ preventScroll: true }); } catch (_) {}
      }
    };

    root.querySelector('.cmdk')?.addEventListener('mousedown', (e) => {
      if (e.target.classList.contains('cmdk')) cleanup();
    });
    modeBtn.onclick = () => { srcMode = !srcMode; modeBtn.textContent = srcMode ? '源码' : '正文'; input.focus(); draw(); };
    input.oninput = apply;
    document.addEventListener('keydown', key);
    input.focus(); apply();
  }

  MW.GlobalSearch = { open, collect };
})();
