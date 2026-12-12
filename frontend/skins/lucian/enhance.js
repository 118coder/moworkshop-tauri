/* ============================================================
   皮肤「Lucian」· 增强器（enhance.js）
   ------------------------------------------------------------
   给现成控件加 Lucian 的结构和动效，不改业务 JS。
   皮肤运行时（js/skin.js）会在元素出现时自动 mount、移除时自动 cleanup。
   每个 mount 里挂的监听 / 定时器 / rAF / 观察器，都在返回的 cleanup 里成对清掉。
   控件出处与署名见同目录 components.css（名字一一对应）。
   ============================================================ */
MW.Skin.define(function (reg) {
  'use strict';

  // 调试开关：网址带 ?enh=seg,tip 时只挂指定的增强器（排查某个增强器出问题时用）
  const want = new URLSearchParams(location.search).get('enh');
  const add = (name, def) => { if (!want || want.split(',').indexOf(name) >= 0) reg(name, def); };

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ptr = { x: 0, y: 0 };        // 最近一次按下 / 右键的位置（右键菜单用它当展开锚点）
  const repos = new Set();           // 窗口尺寸变化时需要重新量位置的增强器
  const API = new WeakMap();         // 元素 -> { 同步函数 }，update(el) 时取用
  // 只在状态真的变化时才写类名：浏览器对「写了但没变」的 classList 调用也会记一条变动，
  // 在会被变动触发的回调里反复写，就会死循环。
  const cls = (el, name, on) => { if (el.classList.contains(name) !== !!on) el.classList.toggle(name, !!on); };

  /* 需要量位置的增强器（滑动胶囊 / 果冻滑块 / 气泡）有两个共同的坑，这里统一兜住：
       ① 元素刚出现时布局可能还没排好（字体没加载完、所在面板还藏着）——量到的是错位置；
          afterLayout() 等两帧之后再量一次，返回帧号供清理时取消。
       ② 之后布局又变了（窗口缩放、面板展开、按钮增减）——watchSize() 在控件自己尺寸变化时回调。 */
  const RO = window.ResizeObserver ? new ResizeObserver((entries) => {
    for (const e of entries) { const fn = sizeCbs.get(e.target); if (fn) fn(); }
  }) : null;
  const sizeCbs = new WeakMap();
  function watchSize(el, fn) {
    if (!RO) return () => {};
    sizeCbs.set(el, fn);
    RO.observe(el);
    return () => { RO.unobserve(el); sizeCbs.delete(el); };
  }
  function afterLayout(fn) {
    return requestAnimationFrame(() => { requestAnimationFrame(fn); });
  }

  /* ---------- Lucian UX/UI Prompt #437 · 滑翔文字提示（接管 [data-tip]）---------- */
  add('lucian-tip', {
    selector: 'body',
    mount(body) {
      // 皮肤生效期间关掉纯 CSS 版提示。注意不能给 body 加 ux 类——
      // 那会让 Lucian 的表单控件重置规则（font / color: inherit）作用到整页。
      body.classList.add('has-ux-tip');
      const tip = document.createElement('div');
      tip.className = 'ux-tip';
      tip.id = 'ux-tip-' + Math.random().toString(36).slice(2, 7);
      tip.setAttribute('role', 'tooltip');
      tip.innerHTML = '<div class="ux-tip-in"><span class="ux-tip-tl"></span><i class="ux-tip-ar"></i></div>';
      const tl = tip.firstChild.firstChild;
      body.appendChild(tip);
      let cur = null, openT = 0, closeT = 0, lastClose = 0, muted = null;

      function place(b) {
        const br = b.getBoundingClientRect(), W = window.innerWidth;
        const cx = br.left + br.width / 2, top = br.top;
        const w = tip.offsetWidth, h = tip.offsetHeight;
        const x = Math.max(8, Math.min(W - 8 - w, cx - w / 2));
        const below = top - h - 10 < 8;   // 贴着窗口顶部的元素：改成向下弹出（原元素没有这种情况）
        tip.classList.toggle('is-below', below);
        tip.style.setProperty('--x', x.toFixed(1) + 'px');
        tip.style.setProperty('--y', (below ? br.bottom + 10 : top - h - 10).toFixed(1) + 'px');
        tip.style.setProperty('--ax', (cx - x).toFixed(1) + 'px');
      }
      function show(b, glide) {
        tl.textContent = b.getAttribute('data-tip');
        tip.classList.toggle('is-glide', !!glide);
        place(b);
        if (cur) cur.removeAttribute('aria-describedby');
        cur = b;
        b.setAttribute('aria-describedby', tip.id);
        tip.classList.add('is-on');
      }
      function hide() {
        clearTimeout(openT);
        if (!cur) return;
        cur.removeAttribute('aria-describedby');
        cur = null;
        tip.classList.remove('is-on');
        lastClose = Date.now();
      }
      function want(b) {
        if (b === muted) return;
        clearTimeout(closeT); clearTimeout(openT);
        if (cur === b) return;
        if (cur || Date.now() - lastClose < 300) show(b, !!cur);
        else openT = setTimeout(() => { show(b, false); }, 400);
      }
      function unwant() {
        clearTimeout(openT); clearTimeout(closeT);
        closeT = setTimeout(hide, 100);
      }
      const host = (e) => (e.target && e.target.closest) ? e.target.closest('[data-tip]') : null;
      const over = (e) => { if (e.pointerType === 'touch') return; const b = host(e); if (b) want(b); };
      const out = (e) => { const b = host(e); if (b && !(e.relatedTarget && b.contains(e.relatedTarget)) && cur === b) { muted = null; unwant(); } };
      const fin = (e) => { const b = host(e); if (b && b.matches(':focus-visible')) want(b); };
      const fout = (e) => { const b = host(e); if (b) unwant(); };
      const down = (e) => { const b = host(e); if (b) { muted = b; hide(); } };
      // 适配：应用里 Esc 还负责关弹窗、退专注模式，所以这里只收提示，不拦截按键
      const key = () => { if (cur) { muted = cur; hide(); } };

      body.addEventListener('pointerover', over);
      body.addEventListener('pointerout', out);
      body.addEventListener('focusin', fin);
      body.addEventListener('focusout', fout);
      body.addEventListener('pointerdown', down, true);
      document.addEventListener('keydown', key);
      return () => {
        clearTimeout(openT); clearTimeout(closeT);
        body.removeEventListener('pointerover', over);
        body.removeEventListener('pointerout', out);
        body.removeEventListener('focusin', fin);
        body.removeEventListener('focusout', fout);
        body.removeEventListener('pointerdown', down, true);
        document.removeEventListener('keydown', key);
        if (cur) cur.removeAttribute('aria-describedby');
        tip.remove();
        body.classList.remove('has-ux-tip');
      };
    },
  });

  /* ---------- 公共：记下最近一次按下 / 右键的位置 ---------- */
  add('lucian-base', {
    selector: 'body',
    mount() {
      const mark = (e) => { ptr.x = e.clientX; ptr.y = e.clientY; };
      const resize = () => repos.forEach((fn) => { try { fn(); } catch (e) { /* 单个出错不影响别的 */ } });
      document.addEventListener('pointerdown', mark, true);
      document.addEventListener('contextmenu', mark, true);
      window.addEventListener('resize', resize);
      return () => {
        document.removeEventListener('pointerdown', mark, true);
        document.removeEventListener('contextmenu', mark, true);
        window.removeEventListener('resize', resize);
      };
    },
  });

  /* ---------- Lucian UX/UI Prompt #039 · 滑动胶囊（顶栏模式切换）---------- */
  add('lucian-mode-pill', {
    selector: '.seg.mode-switch',
    attributes: ['class'],
    mount(tl) {
      tl.classList.add('ux');
      const pill = document.createElement('span');
      pill.className = 'ux-seg-pill';
      pill.setAttribute('aria-hidden', 'true');
      tl.insertBefore(pill, tl.firstChild);
      const st = { cur: -1 };
      function move(animate) {
        const tabs = Array.from(tl.querySelectorAll('button'));
        const i = tabs.findIndex((t) => t.classList.contains('active'));
        if (i < 0) { pill.style.opacity = '0'; return; }
        pill.style.opacity = '';
        const changed = i !== st.cur;
        if (!animate || !changed || reduced()) pill.style.transition = 'none';
        pill.style.setProperty('--x', tabs[i].offsetLeft + 'px');
        pill.style.setProperty('--w', tabs[i].offsetWidth + 'px');
        if (!animate || !changed || reduced()) { void pill.offsetWidth; pill.style.transition = ''; }
        st.cur = i;
      }
      const onResize = () => move(false);
      repos.add(onResize);
      move(false);
      // 刚挂上去时布局常常还没排好（字体没加载完、面板还藏着、模式还没切），量到的是错位置。
      // 所以：① 下一帧再量一次；② 控件自己尺寸一变（变宽、变窄、从隐藏变显示）就重量。
      const unwatch = watchSize(tl, onResize);
      const t0 = afterLayout(onResize);
      API.set(tl, { move });
      return () => { repos.delete(onResize); unwatch(); cancelAnimationFrame(t0); API.delete(tl); pill.remove(); tl.classList.remove('ux'); };
    },
    update(tl) { const a = API.get(tl); if (a) a.move(true); },
  });

  /* ---------- Lucian UX/UI Prompt #416 · 果冻滑块（分段控件）---------- */
  add('lucian-seg', {
    selector: '.seg:not(.mode-switch), .seg-mini',
    attributes: ['class'],
    mount(seg) {
      seg.classList.add('ux');
      const th = document.createElement('span');
      th.className = 'ux-seg-thumb';
      th.setAttribute('aria-hidden', 'true');
      seg.insertBefore(th, seg.firstChild);
      const st = { cur: -1 };
      function thumb(i, dir) {
        const t = seg.querySelectorAll('button')[i];
        if (!t) return;
        const W = seg.clientWidth;
        th.style.setProperty('--tl', dir > 0 ? '.62s' : '.38s');
        th.style.setProperty('--tr', dir > 0 ? '.38s' : '.62s');
        th.style.setProperty('--l', t.offsetLeft + 'px');
        th.style.setProperty('--r', (W - t.offsetLeft - t.offsetWidth) + 'px');
      }
      function sync(animate) {
        const ts = Array.from(seg.querySelectorAll('button'));
        const i = ts.findIndex((t) => t.classList.contains('active'));
        if (i < 0) { th.style.opacity = '0'; return; }
        th.style.opacity = '';
        if (i === st.cur) {
          if (!animate) { th.style.transition = 'none'; thumb(i, 1); void th.offsetWidth; th.style.transition = ''; }
          return;
        }
        const dir = st.cur < 0 || i > st.cur ? 1 : -1;
        if (!animate || reduced()) th.style.transition = 'none';
        thumb(i, dir);
        if (!animate || reduced()) { void th.offsetWidth; th.style.transition = ''; }
        st.cur = i;
      }
      const onResize = () => { const ts = Array.from(seg.querySelectorAll('button')); const i = ts.findIndex((t) => t.classList.contains('active')); if (i >= 0) { th.style.transition = 'none'; thumb(i, 1); void th.offsetWidth; th.style.transition = ''; } };
      repos.add(onResize);
      sync(false);
      const unwatch = watchSize(seg, onResize);   // 布局晚一拍才排好 / 控件尺寸变了：重新量（见上面的滑动胶囊）
      const t0 = afterLayout(onResize);
      API.set(seg, { sync });
      return () => { repos.delete(onResize); unwatch(); cancelAnimationFrame(t0); API.delete(seg); th.remove(); seg.classList.remove('ux'); };
    },
    update(seg) { const a = API.get(seg); if (a) a.sync(true); },
  });

  /* ---------- Lucian UX/UI Prompt #433 · 开关的「捏宽」手感 ---------- */
  add('lucian-switch', {
    selector: '.toggle',
    mount(el) {
      el.classList.add('ux');
      const press = (e) => { if (e.button === 0) el.classList.add('is-press'); };
      const release = () => el.classList.remove('is-press');
      const kd = (e) => { if (e.key === ' ') el.classList.add('is-press'); };
      el.addEventListener('pointerdown', press);
      ['pointerup', 'pointerleave', 'pointercancel'].forEach((t) => el.addEventListener(t, release));
      el.addEventListener('keydown', kd);
      el.addEventListener('keyup', release);
      return () => {
        el.classList.remove('is-press', 'ux');
        el.removeEventListener('pointerdown', press);
        ['pointerup', 'pointerleave', 'pointercancel'].forEach((t) => el.removeEventListener(t, release));
        el.removeEventListener('keydown', kd);
        el.removeEventListener('keyup', release);
      };
    },
  });

  /* ---------- Lucian UX/UI Prompt #017 · 滑块：拖动时冒出会倾斜的数值气泡 ---------- */
  add('lucian-slider', {
    selector: 'input[type="range"]',
    mount(el) {
      const parent = el.parentElement;
      if (!parent) return;
      const prevPos = parent.style.position;
      if (getComputedStyle(parent).position === 'static') parent.style.position = 'relative';
      const bub = document.createElement('span');
      bub.className = 'ux-slider-bub';
      bub.setAttribute('aria-hidden', 'true');
      bub.innerHTML = '<span></span>';
      const out = bub.firstChild;
      parent.appendChild(bub);
      let still = 0, lastX = 0, lastT = 0;

      function render() {
        const min = parseFloat(el.min) || 0, max = parseFloat(el.max) || 100;
        const p = max > min ? (parseFloat(el.value) - min) / (max - min) : 0;
        // 圆钮多大由皮肤决定（工具条里是紧凑版，弹窗表单里是原版 32px），气泡跟着圆钮中心走
        const th = parseFloat(getComputedStyle(el).getPropertyValue('--sl-thumb')) || 32;
        const x = el.offsetLeft + th / 2 + (el.clientWidth - th) * Math.max(0, Math.min(1, p));
        bub.style.left = x.toFixed(1) + 'px';
        bub.style.setProperty('--sl-thumb', th + 'px');
        // 紧凑版滑块的气泡也整体缩小一号（.is-compact 在样式里把缩放比例调小）
        cls(bub, 'is-compact', th < 24);
        out.textContent = el.value + (min === 0 && max === 100 ? '%' : '');
      }
      function tilt(deg) {
        if (reduced()) return;
        bub.style.setProperty('--tilt', Math.max(-22, Math.min(22, deg)).toFixed(1) + 'deg');
        clearTimeout(still);
        still = setTimeout(() => { bub.style.setProperty('--tilt', '0deg'); }, 90);
      }
      const down = (e) => { if (e.button !== 0) return; el.classList.add('is-drag'); bub.classList.add('is-drag'); lastX = e.clientX; lastT = performance.now(); };
      const move = (e) => {
        if (!el.classList.contains('is-drag')) return;
        const now = performance.now();
        const vel = (e.clientX - lastX) / Math.max(8, now - lastT);
        lastX = e.clientX; lastT = now;
        tilt(-vel * 14);
      };
      const end = () => { el.classList.remove('is-drag'); bub.classList.remove('is-drag'); bub.style.setProperty('--tilt', '0deg'); };
      const kd = (e) => {
        if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(e.key)) return;
        tilt(['ArrowRight', 'ArrowUp', 'PageUp', 'End'].includes(e.key) ? -9 : 9);
        el.classList.add('is-drag'); bub.classList.add('is-drag');
      };
      el.addEventListener('pointerdown', down);
      el.addEventListener('pointermove', move);
      ['pointerup', 'pointercancel', 'blur'].forEach((t) => el.addEventListener(t, end));
      el.addEventListener('input', render);
      el.addEventListener('change', render);
      el.addEventListener('keydown', kd);
      el.addEventListener('keyup', end);
      render();
      API.set(el, { render });
      return () => {
        clearTimeout(still);
        API.delete(el);
        bub.remove();
        el.classList.remove('is-drag');
        parent.style.position = prevPos;
        el.removeEventListener('pointerdown', down);
        el.removeEventListener('pointermove', move);
        ['pointerup', 'pointercancel', 'blur'].forEach((t) => el.removeEventListener(t, end));
        el.removeEventListener('input', render);
        el.removeEventListener('change', render);
        el.removeEventListener('keydown', kd);
        el.removeEventListener('keyup', end);
      };
    },
    update(el) { const a = API.get(el); if (a) a.render(); },
  });

  /* ---------- Lucian UX/UI Prompt #007 · 播放键：三角 ↔ 双杠 逐点形变 ---------- */
  add('lucian-play', {
    selector: '.play-btn',
    mount(btn) {
      btn.classList.add('ux', 'ux-play-morph');
      const svg = document.createElementNS(SVG_NS, 'svg');
      svg.setAttribute('class', 'ux-play');
      svg.setAttribute('viewBox', '0 0 40 40');
      svg.setAttribute('aria-hidden', 'true');
      const L = document.createElementNS(SVG_NS, 'polygon');
      const R = document.createElementNS(SVG_NS, 'polygon');
      svg.appendChild(L); svg.appendChild(R);
      const PLAY = [[[13, 8], [22.5, 13.6], [22.5, 26.4], [13, 32]], [[22.5, 13.6], [32, 20], [32, 20], [22.5, 26.4]]];
      const PAUSE = [[[11, 9], [17, 9], [17, 31], [11, 31]], [[23, 9], [29, 9], [29, 31], [23, 31]]];
      let shape = null, raf = 0;
      function draw(t) {
        [L, R].forEach((poly, k) => {
          poly.setAttribute('points', PLAY[k].map((p, j) => {
            const q = PAUSE[k][j];
            return (p[0] + (q[0] - p[0]) * t).toFixed(2) + ',' + (p[1] + (q[1] - p[1]) * t).toFixed(2);
          }).join(' '));
        });
      }
      function morph(to) {
        cancelAnimationFrame(raf);
        const from = shape, t0 = performance.now(), D = reduced() ? 1 : 420;
        (function f(now) {
          const x = Math.min(1, (now - t0) / D);
          const e = 1 + 2.2 * Math.pow(x - 1, 3) + 1.2 * Math.pow(x - 1, 2);
          shape = from + (to - from) * e;
          draw(shape);
          if (x < 1) raf = requestAnimationFrame(f);
        })(t0);
      }
      function sync() {
        // 业务 JS 每次刷新都会重写按钮内容，形变用的 svg 被冲掉就补回来
        if (!btn.contains(svg)) btn.appendChild(svg);
        const use = btn.querySelector('use');
        const playing = !!use && /i-pause/.test(use.getAttribute('href') || '');
        cls(btn, 'is-play', playing);
        if (shape === null) { shape = playing ? 1 : 0; draw(shape); }
        else if (playing !== shape > .5) morph(playing ? 1 : 0);
      }
      sync();
      API.set(btn, { sync });
      return () => { cancelAnimationFrame(raf); API.delete(btn); svg.remove(); btn.classList.remove('ux', 'ux-play-morph', 'is-play'); };
    },
    update(btn) { const a = API.get(btn); if (a) a.sync(); },
  });

  /* ---------- Lucian UX/UI Prompt #435 · Toast：叠放 / 扇形展开 / 滑动关闭 ---------- */
  add('lucian-toast', {
    selector: '.toast-root',
    mount(root) {
      root.classList.add('ux');
      const H = 56, GAP = 8, MAX = 3;
      const st = { list: [], open: false, leaveT: 0 };

      function layout() {
        const liveT = st.list.filter((t) => !t.gone), n = liveT.length;
        liveT.forEach((t, k) => {
          const i = n - 1 - k;
          const y = st.open ? -i * (H + GAP) : -i * 11, s = st.open ? 1 : 1 - i * .055;
          t.el.style.setProperty('--y', y + 'px');
          t.el.style.setProperty('--s', s.toFixed(3));
          t.el.style.setProperty('--o', i < MAX ? 1 : 0);
          t.el.style.zIndex = String(20 - i);
          cls(t.el, 'is-back', !st.open && i > 0);
        });
        root.style.height = (st.open && n > 1 ? n * H + (n - 1) * GAP : H + 20) + 'px';
      }
      function dismiss(t, dir) {
        if (t.goneOut) return;
        t.goneOut = true;
        const el = t.el;
        el.style.pointerEvents = 'none';
        layout();
        if (reduced() || !el.animate) return;
        const y = el.style.getPropertyValue('--y') || '0px', s = el.style.getPropertyValue('--s') || '1';
        let frames, opts;
        if (dir) {
          const v = Math.max(1.2, Math.abs(t.v || 0));
          frames = [
            { transform: 'translate3d(' + (t.dx || 0) + 'px,' + y + ',0) scale(' + s + ')', opacity: 1 },
            { transform: 'translate3d(' + dir * 380 + 'px,' + y + ',0) scale(' + s + ') rotate(' + dir * 6 + 'deg)', opacity: 0 },
          ];
          opts = { duration: Math.max(160, Math.min(320, 380 / v)), easing: 'cubic-bezier(.2,.7,.3,1)', fill: 'forwards' };
          el.classList.add('is-drag');
        } else {
          frames = [{ opacity: 1 }, { transform: 'translate3d(0,calc(' + y + ' + 14px),0) scale(' + (s * 0.94) + ')', opacity: 0 }];
          opts = { duration: 260, easing: 'cubic-bezier(.4,0,.6,1)', fill: 'forwards' };
        }
        el.animate(frames, opts);
      }
      function swipe(t) {
        const el = t.el;
        let on = false, x0 = 0, last = [];
        const down = (e) => {
          if (e.button !== 0 || e.target.closest('button') || t.gone) return;
          on = true; x0 = e.clientX; t.dx = 0; t.v = 0; last = [[e.clientX, e.timeStamp]];
          el.classList.add('is-drag');
          try { el.setPointerCapture(e.pointerId); } catch (er) { /* 有的环境不支持指针捕获 */ }
        };
        const move = (e) => {
          if (!on) return;
          const k = root.getBoundingClientRect().width / root.offsetWidth || 1;
          t.dx = (e.clientX - x0) / k;
          last.push([e.clientX, e.timeStamp]);
          if (last.length > 5) last.shift();
          el.style.setProperty('--x', t.dx.toFixed(1) + 'px');
          el.style.opacity = String(Math.max(.35, 1 - Math.abs(t.dx) / 320));
        };
        const end = () => {
          if (!on) return;
          on = false;
          const a = last[0], b = last[last.length - 1], k = root.getBoundingClientRect().width / root.offsetWidth || 1;
          t.v = b && a && b[1] > a[1] ? (b[0] - a[0]) / k / (b[1] - a[1]) : 0;
          el.style.opacity = '';
          if (Math.abs(t.dx) > 80 || Math.abs(t.v) > 0.6) {
            t.gone = true;
            el.classList.add('out');       // 让业务的收尾逻辑照常走
            dismiss(t, (Math.abs(t.v) > 0.6 ? t.v : t.dx) > 0 ? 1 : -1);
            return;
          }
          el.classList.remove('is-drag');
          el.style.setProperty('--x', '0px');
          t.dx = 0;
        };
        el.addEventListener('pointerdown', down);
        el.addEventListener('pointermove', move);
        el.addEventListener('pointerup', end);
        el.addEventListener('pointercancel', end);
        t.off = () => {
          el.removeEventListener('pointerdown', down);
          el.removeEventListener('pointermove', move);
          el.removeEventListener('pointerup', end);
          el.removeEventListener('pointercancel', end);
        };
      }
      function sync() {
        Array.from(root.querySelectorAll('.toast')).forEach((el) => {
          if (st.list.some((t) => t.el === el)) return;
          const t = { el, gone: el.classList.contains('out') };
          t.goneOut = t.gone;
          st.list.push(t);
          cls(el, 'ux', true);
          swipe(t);
          if (!t.gone && !reduced()) {       // 进场：从下方 84px 处缩着浮上来
            cls(el, 'is-in', true);
            el.style.setProperty('--y', '84px'); el.style.setProperty('--s', '.9'); el.style.setProperty('--o', '0');
            el.style.transition = 'none';
            void el.offsetWidth;
            el.style.transition = '';
          }
        });
        st.list.forEach((t) => { if (!t.gone && t.el.classList.contains('out')) { t.gone = true; dismiss(t); } });
        st.list = st.list.filter((t) => t.el.isConnected);
        layout();
      }
      function setOpen(v) { if (st.open !== v) { st.open = v; layout(); } }
      const enter = () => { clearTimeout(st.leaveT); setOpen(true); };
      const leave = () => { clearTimeout(st.leaveT); st.leaveT = setTimeout(() => { if (!root.contains(document.activeElement)) setOpen(false); }, 120); };
      const fin = () => setOpen(true);
      const fout = (e) => { if (!root.contains(e.relatedTarget)) setOpen(false); };
      root.addEventListener('pointerenter', enter);
      root.addEventListener('pointerleave', leave);
      root.addEventListener('focusin', fin);
      root.addEventListener('focusout', fout);
      API.set(root, { sync });
      sync();
      return () => {
        clearTimeout(st.leaveT);
        API.delete(root);
        root.removeEventListener('pointerenter', enter);
        root.removeEventListener('pointerleave', leave);
        root.removeEventListener('focusin', fin);
        root.removeEventListener('focusout', fout);
        st.list.forEach((t) => { if (t.off) t.off(); });
        root.style.height = '';
        root.classList.remove('ux');
      };
    },
    update(root) { const a = API.get(root); if (a) a.sync(); },
  });

  /* ---------- Lucian UX/UI Prompt #038 · 右键菜单：从锚点弹开 ---------- */
  add('lucian-ctx', {
    selector: '.ctx-menu',
    mount(menu) {
      menu.classList.add('ux');
      // 菜单项比原来高（38px），贴着窗口底部时往上挪，免得被裁掉
      const overflow = menu.getBoundingClientRect().bottom - (window.innerHeight - 8);
      if (overflow > 0) menu.style.top = (parseFloat(menu.style.top) - overflow) + 'px';
      const r = menu.getBoundingClientRect();
      menu.style.transformOrigin = (r.left > ptr.x + 4 ? 'right' : 'left') + ' ' + (r.top > ptr.y + 4 ? 'bottom' : 'top');
      void menu.offsetWidth;   // 先把「合拢」状态落实，下一帧再打开，才有过渡
      const raf = requestAnimationFrame(() => menu.classList.add('is-open'));
      return () => { cancelAnimationFrame(raf); menu.classList.remove('is-open', 'ux'); };
    },
  });

  /* ---------- Lucian UX/UI Prompt #046 · 命令面板：展开、逐条进场、高亮块滑动 ---------- */
  add('lucian-cmdk', {
    selector: '.cmdk',
    mount(ov) {
      const box = ov.querySelector('.cmdk-box'), list = ov.querySelector('.cmdk-list');
      if (!box || !list) return;
      box.classList.add('ux');
      const hl = document.createElement('span');
      hl.className = 'ux-cmdk-hl';
      hl.setAttribute('aria-hidden', 'true');
      function mark(instant) {
        if (!hl.isConnected) list.insertBefore(hl, list.firstChild);   // 应用每敲一下都会重画列表，高亮块被冲掉就补回来
        Array.from(list.querySelectorAll('.cmdk-item')).forEach((o, k) => o.style.setProperty('--i', k));
        const o = list.querySelector('.cmdk-item.active');
        if (!o) { hl.style.opacity = '0'; return; }
        hl.style.opacity = '';
        if (instant) hl.style.transition = 'none';
        hl.style.setProperty('--y', (o.offsetTop + 6) + 'px');
        if (instant) { void hl.offsetWidth; hl.style.transition = ''; }
      }
      mark(true);
      // 打开：面板从一条搜索框展开（原元素的 is-closed 态）
      box.classList.add('is-closed');
      void box.offsetWidth;
      const raf = requestAnimationFrame(() => box.classList.remove('is-closed'));
      API.set(ov, { mark });
      return () => { cancelAnimationFrame(raf); API.delete(ov); hl.remove(); box.classList.remove('is-closed', 'ux'); };
    },
    update(ov) { const a = API.get(ov); if (a) a.mark(false); },
  });

  /* ---------- Lucian UX/UI Prompt #440 · 空状态：漂浮的文件夹小插画 ---------- */
  add('lucian-empty', {
    selector: '.empty',
    mount(el) {
      if (el.querySelector('.ux-empty-il') || !el.querySelector('strong')) return;
      const il = document.createElement('span');
      il.className = 'ux-empty-il';
      il.setAttribute('aria-hidden', 'true');
      il.innerHTML = '<svg viewBox="0 0 160 120">'
        + '<ellipse class="sh" cx="80" cy="116" rx="50" ry="5"/>'
        + '<path class="sp" d="M138 22l1.8 4.4 4.4 1.8-4.4 1.8-1.8 4.4-1.8-4.4-4.4-1.8 4.4-1.8z"/>'
        + '<path class="sp" d="M20 40l1.4 3.4 3.4 1.4-3.4 1.4-1.4 3.4-1.4-3.4-3.4-1.4 3.4-1.4z"/>'
        + '<path class="sp" d="M128 70l1 2.5 2.5 1-2.5 1-1 2.5-1-2.5-2.5-1 2.5-1z"/>'
        + '<g class="fol">'
        + '<path class="bk" d="M28 34a8 8 0 0 1 8-8h22a6 6 0 0 1 4.6 2.2l4.6 5.8H124a8 8 0 0 1 8 8v58a8 8 0 0 1-8 8H36a8 8 0 0 1-8-8z"/>'
        + '<g class="doc"><rect class="p" x="50" y="24" width="60" height="58" rx="6"/><rect class="hd" x="57" y="31" width="20" height="5" rx="2.5"/><rect class="ln" x="57" y="42" width="44" height="3.5" rx="1.75"/><rect class="ln" x="57" y="50" width="36" height="3.5" rx="1.75"/></g>'
        + '<path class="fr" d="M22 56a8 8 0 0 1 8-8h100a8 8 0 0 1 8 8.6l-4.4 44a8 8 0 0 1-8 7.4H34.4a8 8 0 0 1-8-7.4z"/>'
        + '<path class="fh" d="M30 48h100a8 8 0 0 1 8 8.6l-.3 3H22.1l-.1-3.6A8 8 0 0 1 30 48z"/>'
        + '</g></svg>';
      el.classList.add('ux');
      el.insertBefore(il, el.firstChild);
      return () => { il.remove(); el.classList.remove('ux'); };
    },
  });
});
