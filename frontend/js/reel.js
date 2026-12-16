/* 镜头本只读剧本里的实例。独立画布、独立播放头，确认跳转才改变选中行。 */
(function (MW) {
  'use strict';
  const { S, $, esc, Dialogs: D, Composer: C, SceneEngine: E } = MW;
  const reel = $('#swReel'), episodes = $('#swEpisodes');
  const isShot = raw => /^\s*<compose>:/.test(raw);
  const seconds = (t, fps) => (t / fps).toFixed(2) + ' 秒';
  let indexed;
  function refresh() {
    const ep = S.source?.episode || '';
    episodes.hidden = !ep || !S.episodes?.length;
    episodes.querySelector('span').textContent = ep;
    episodes.title = '切换剧集 · ' + ep;
    episodes.setAttribute('aria-label', '切换剧集，当前：' + ep);
    const text = S.doc?.rgl || '';
    if (indexed === text) return;
    indexed = text;
    const count = (text.match(/^[ \t]*<compose>:/gm) || []).length;
    reel.hidden = !count;
    reel.querySelector('span').textContent = count;
  }
  function index() {
    let chapter = '';
    const shots = [];
    MW.lines().forEach((raw, i) => {
      if (/^\s*#s(\s|$)/.test(raw)) chapter = MW.parseLine(raw).title;
      if (!isShot(raw)) return;
      const line = i + 1, id = shots.length;
      try {
        const doc = E.decode(raw);
        const search = [doc.name, chapter, line, id + 1, ...(doc.markers || []).map(m => m.name),
          ...doc.layers.map(l => l.name + ' ' + l.type)].join(' ').toLowerCase();
        shots.push({ raw, id, chapter, line, name: doc.name, doc, search });
      } catch (e) {
        shots.push({ raw, id, chapter, line, name: '演出行需要检查', error: e.message, search: `检查 ${chapter} ${line}` });
      }
    });
    return shots;
  }

  // 先让上一镜写回并退出，再选新行。避免离开演出台时，旧播放头覆盖新选择。
  async function go(line, target = 'script', frame = 0, expected = MW.getLine(line)) {
    const owner = S.doc;
    const stale = () => S.doc !== owner || MW.getLine(line) !== expected;
    if (stale()) return MW.toast('原行已变，请重新打开镜头本', 'warn');
    const edit = target === 'edit' || (target === 'search' && S.mode === 'stage' && isShot(expected));
    if (edit && C.unsaved && !C.linkedLine && !await MW.native.confirm('还有独立草稿未保存。切到这一镜后可立即撤销找回，建议先取消并保存模板。继续切换吗？')) return;
    D.close();
    MW.pause();
    if (C.active) C.exit();
    await C.pending;
    if (stale()) {
      if (S.mode === 'stage') C.enter();
      return MW.toast('剧本有更新，请重新选择镜头', 'warn');
    }
    if (target === 'script' && S.mode === 'stage') await MW.setMode('avg');
    MW.selectLine(line);
    const stmt = MW.stmtOfLine(line);
    if (frame && stmt) MW.seekFrame(stmt.start + Math.min(frame, Math.max(0, stmt.frames - 1)), { select: false });
    if (edit) return C.edit(line, frame);
    if (S.mode === 'stage') return MW.Perf.openAt(line);
    if (S.mode === 'normal') window.MWEcho.openScript();
    if (S.mode === 'avg') {
      if (S.avg.perfFullscreen) MW.AVG.setPerf(false);
      if (S.avg.debug) MW.AVG.setDebug(false);
      MW.AVG.enter();
    }
    if (S.mode === 'pro') requestAnimationFrame(() => MW.Editor.scrollToLine(line));
    MW.toast(`已定位到第 ${line} 行`, 'ok', 1400);
  }

  function open() {
    const owner = S.doc, shots = index();
    if (!shots.length) return MW.toast('将演出应用到剧本后，就能在这里逐镜预览。');
    MW.pause();
    if (C.active) C.stop();
    let dispose = () => {};
    D.open({
      title: '镜头本', size: 'wide sw-reel', noPad: true,
      sub: `${esc(S.source?.episode || S.doc.meta?.name || '当前剧本')}　·　共 ${shots.length} 镜`,
      body: `<div class="reel-grid"><aside>
        <label><svg aria-hidden="true"><use href="#i-search"/></svg><input type="search" id="reelSearch" aria-label="搜索镜头" placeholder="镜名、标记、容器或行号"></label>
        <nav aria-label="剧本镜头"></nav></aside>
        <section><header><b></b><small></small></header>
          <div class="reel-screen"><canvas width="1920" height="1080" aria-label="当前镜头画面"></canvas><p role="status" hidden></p></div>
          <div class="reel-player"><button id="reelPrev" title="上一镜" aria-label="上一镜"><svg><use href="#i-prev"/></svg></button>
            <button id="reelPlay" title="无声循环预览" aria-label="播放"><svg><use href="#i-play"/></svg></button>
            <button id="reelNext" title="下一镜" aria-label="下一镜"><svg><use href="#i-next"/></svg></button>
            <input id="reelRange" aria-label="逐帧预览" type="range" min="0" step="1"><output></output></div>
          <div class="reel-marks" aria-label="剧情标记"></div>
        </section></div>`,
      footer: `<span class="reel-info" role="status"></span><div class="right"><button class="btn" id="reelLocate">定位到剧本</button><button class="btn primary" id="reelEdit">编辑这一镜</button></div>`,
      onClose() { dispose(); },
      mount(box) {
        const q = s => box.querySelector(s), nav = q('nav'), range = q('#reelRange'), play = q('#reelPlay');
        const canvas = q('canvas'), ctx = canvas.getContext('2d'), notice = q('.reel-screen p');
        const prev = q('#reelPrev'), next = q('#reelNext'), edit = q('#reelEdit'), locate = q('#reelLocate');
        let list = shots, shot, frame = 0, raf = 0, started = null, timers = [], closed = false;
        const stop = () => {
          cancelAnimationFrame(raf); started = null;
          timers.forEach(clearTimeout); timers = [];
          play.querySelector('use').setAttribute('href', '#i-play');
          play.setAttribute('aria-label', '播放');
        };
        dispose = () => {
          if (closed) return;
          closed = true; stop(); canvas.width = 0;
          MW.Stage.compositeTools.releaseVideos(); MW.Stage.invalidate();
        };
        function paint() {
          if (closed || !shot?.doc) return;
          if (!canvas.isConnected) return dispose();
          const d = shot.doc;
          let problem = '';
          try {
            const drawn = E.render(ctx, d, frame, false, '分镜本');
            if (drawn.missing.length) problem = '缺少素材：' + drawn.missing.join('、');
          } catch (e) { stop(); problem = '这帧无法预览：' + e.message; }
          finally { MW.Stage.compositeTools.releaseVideos(); }
          notice.textContent = problem; notice.hidden = !problem;
          range.value = frame;
          q('output').textContent = seconds(frame, d.fps) + ' / ' + d.n + ' 帧';
          range.setAttribute('aria-valuetext', `第 ${frame} 帧，${seconds(frame, d.fps)}`);
          for (const el of q('.reel-marks').children) el.classList.toggle('here', +el.dataset.t === frame);
        }
        function seek(t) {
          stop(); if (!shot?.doc) return;
          frame = E.frame(t, shot.doc.n); paint();
          // 图片与视频落帧是异步的；停住时补画，不让静止的查看器一直空转。
          timers = [100, 360, 900, 2100].map(delay => setTimeout(paint, delay));
        }
        function loop(now) {
          if (closed || started === null) return;
          const d = shot.doc, f = Math.floor(Math.max(0, now - started) * d.fps / 1000) % d.n;
          if (f !== frame) { frame = f; paint(); }
          if (started !== null) raf = requestAnimationFrame(loop);
        }
        play.onclick = () => {
          if (started !== null) return seek(frame);
          stop(); started = performance.now() - frame * 1000 / shot.doc.fps;
          play.querySelector('use').setAttribute('href', '#i-pause'); play.setAttribute('aria-label', '暂停');
          raf = requestAnimationFrame(loop);
        };
        range.oninput = () => seek(+range.value);
        function select(item, initial = false) {
          stop(); shot = item; frame = 0;
          const d = shot?.doc, pos = list.indexOf(shot);
          prev.disabled = pos <= 0; next.disabled = pos < 0 || pos === list.length - 1;
          range.disabled = play.disabled = edit.disabled = !d; locate.disabled = !shot;
          for (const el of nav.querySelectorAll('button')) el.setAttribute('aria-current', String(+el.dataset.shot === shot?.id));
          nav.querySelector('[aria-current=true]')?.scrollIntoView({ block: 'nearest' });
          q('section header b').textContent = shot?.name || '未找到镜头';
          q('section header small').textContent = d ? `${d.layers.length} 层　${d.layers.reduce((n, l) => n + l.keys.length, 0)} 个关键帧` : '';
          q('.reel-info').textContent = shot ? `第 ${shot.line} 行　·　${shot.chapter || '当前剧本'}　·　无声预览` : '试试搜索容器名或剧情标记';
          const marks = q('.reel-marks'); marks.replaceChildren();
          if (!d) {
            ctx.clearRect(0, 0, canvas.width, canvas.height); notice.hidden = false;
            notice.textContent = shot?.error || '换个关键词，或清空搜索'; q('output').textContent = ''; range.value = 0; return;
          }
          range.max = d.n - 1;
          marks.innerHTML = (d.markers || []).map(m => `<button data-t="${m.t}" title="第 ${m.t} 帧"><i></i>${esc(m.name)}<small>${seconds(m.t, d.fps)}</small></button>`).join('');
          if (!marks.children.length) marks.textContent = `全长 ${seconds(d.n, d.fps)}　·　拖动进度条预览，左右方向键逐帧微调`;
          const start = MW.stmtOfLine(shot.line)?.start;
          const cursor = C.active && C.linkedLine === shot.line ? C.head : S.time - start;
          const at = Math.round(cursor * d.fps / (S.tl?.fps || d.fps));
          seek(initial && S.selection.line === shot.line && at >= 0 && at < d.n ? at : Math.round(d.n * 0.4));
        }
        function filter(initial = false) {
          const query = q('#reelSearch').value.trim().toLowerCase();
          list = shots.filter(x => x.search.includes(query));
          nav.innerHTML = list.map(x => `<button data-shot="${x.id}"><span>${String(x.id + 1).padStart(2, '0')}</span><b>${esc(x.name)}</b><small>第 ${x.line} 行　·　${x.doc ? seconds(x.doc.n, x.doc.fps) : '待检查'}</small></button>`).join('') || '<p>没有匹配的镜头</p>';
          const line = C.active && C.linkedLine || S.selection.line;
          select(list.includes(shot) ? shot : list.find(x => x.line >= line) || list.at(-1), initial);
        }
        q('#reelSearch').oninput = () => filter();
        nav.onclick = e => { const b = e.target.closest('[data-shot]'); if (b) select(shots[+b.dataset.shot]); };
        q('.reel-marks').onclick = e => { const b = e.target.closest('[data-t]'); if (b) seek(+b.dataset.t); };
        prev.onclick = () => select(list[list.indexOf(shot) - 1]);
        next.onclick = () => select(list[list.indexOf(shot) + 1]);
        function jump(target) {
          if (!shot || owner !== S.doc) return MW.toast('剧本有更新，请重新打开镜头本', 'warn');
          const t = shot.doc ? Math.round(frame * (S.tl?.fps || shot.doc.fps) / shot.doc.fps) : 0;
          go(shot.line, target, t, shot.raw).catch(e => MW.toast(e.message, 'err'));
        }
        edit.onclick = () => jump('edit'); locate.onclick = () => jump('script');
        filter(true);
      }
    });
  }
  episodes.onclick = () => D.openEpisodes();
  reel.onclick = open;
  for (const event of ['doc', 'compiled', 'mode']) MW.on(event, refresh);
  refresh();
  MW.Reel = { open, go };
})(window.MW);
