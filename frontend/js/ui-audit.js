/* ============================================================
   摸工坊 · 界面运行时审计
   ------------------------------------------------------------
   网址带 ?audit=1 时启用（平时完全不运行）。等页面画完后检查：
     lowContrast  文字和底色对比度不够（正文 < 4.5，大字 < 3.0，WCAG AA）
     smallText    字号小于 11px
     clipped      文字被容器裁掉（横向溢出且没有省略号）
     overflowX    整个页面出现横向滚动
   结果写成 JSON 放进隐藏的 <pre id="auditOut">，
   由 tools/ui_skin/ui_audit.py 用无头浏览器取走并汇总。

   调试小工具：&probe=<JS 表达式> 会把表达式的值放进结果的 probe 字段，
   例如 ?audit=1&probe=document.querySelector('#tlScroll').scrollTop
   ============================================================ */
(function () {
  'use strict';
  const q = new URLSearchParams(location.search);
  if (q.get('audit') !== '1') return;

  const cv = document.createElement('canvas');
  cv.width = cv.height = 1;
  const cx = cv.getContext('2d', { willReadFrequently: true });

  // 任何 CSS 颜色写法（rgba / color(srgb …) / color-mix 的计算结果）都能解析成 [r,g,b,a]
  function parse(color) {
    if (!color || color === 'transparent' || color === 'none') return null;
    cx.clearRect(0, 0, 1, 1);
    cx.fillStyle = '#000';
    cx.fillStyle = color;
    cx.fillRect(0, 0, 1, 1);
    const d = cx.getImageData(0, 0, 1, 1).data;
    if (d[3] === 0) return [0, 0, 0, 0];
    return [d[0], d[1], d[2], d[3] / 255];
  }
  function over(top, bottom) { // top 叠在 bottom 上
    const a = top[3] + bottom[3] * (1 - top[3]);
    if (a === 0) return [0, 0, 0, 0];
    return [
      (top[0] * top[3] + bottom[0] * bottom[3] * (1 - top[3])) / a,
      (top[1] * top[3] + bottom[1] * bottom[3] * (1 - top[3])) / a,
      (top[2] * top[3] + bottom[2] * bottom[3] * (1 - top[3])) / a, a];
  }
  function luminance(c) {
    const f = (v) => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); };
    return .2126 * f(c[0]) + .7152 * f(c[1]) + .0722 * f(c[2]);
  }
  function contrast(a, b) {
    const l1 = luminance(a), l2 = luminance(b);
    return (Math.max(l1, l2) + .05) / (Math.min(l1, l2) + .05);
  }

  // elementsFromPoint 看不见 pointer-events:none 的装饰层（比如分段控件里垫在按钮下面的滑动胶囊）。
  // 这些层只能手工补：位置上盖住这个点、又跟文字没有父子关系的，按文档顺序判断它在文字下面还是上面。
  function pointerNoneLayers(el, x, y) {
    const out = [];
    let host = el.parentElement;
    for (let depth = 0; host && depth < 2; host = host.parentElement, depth++) {
      for (const s of host.querySelectorAll('*')) {
        if (s === el || s.contains(el) || el.contains(s)) continue;
        const cs = getComputedStyle(s);
        if (cs.pointerEvents !== 'none' || cs.position === 'static') continue;
        const r = s.getBoundingClientRect();
        if (x < r.left || x > r.right || y < r.top || y > r.bottom) continue;
        if (cs.backgroundImage && cs.backgroundImage !== 'none') return null;
        const bg = parse(cs.backgroundColor);
        if (!bg || bg[3] === 0) continue;
        const below = !!(el.compareDocumentPosition(s) & 2) || parseInt(cs.zIndex, 10) < 0;   // 2 = DOCUMENT_POSITION_PRECEDING
        out.push({ bg: [bg[0], bg[1], bg[2], bg[3] * effectiveOpacity(s)], below });
      }
    }
    return out;
  }
  // 算文字实际落在什么底色上。
  // 只顺着祖先链找是不够的：很多控件的底色是「兄弟元素」画的——比如分段控件里垫在按钮下面的
  // 滑动胶囊、垫在文字后面的色块。所以先用 elementsFromPoint 取这个点上按绘制顺序排列的全部元素，
  // 自上而下把每一层自己的背景色叠起来，叠到不透明为止。
  function backgroundOf(el, rect) {
    const inside = rect.width > 0 && rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight;
    if (!inside) { // 不在可视区里（滚动容器外）：没法做命中测试，退回只看祖先链
      const layers = [];
      for (let n = el; n && n.nodeType === 1; n = n.parentElement) {
        const cs = getComputedStyle(n);
        if (cs.backgroundImage && cs.backgroundImage !== 'none') return null;
        const bg = parse(cs.backgroundColor);
        if (bg && bg[3] > 0) {
          layers.push(bg);
          if (bg[3] >= 1) break;
        }
        if (n === document.documentElement) break;
      }
      let base = [255, 255, 255, 1];
      for (let i = layers.length - 1; i >= 0; i--) base = over(layers[i], base);
      return base;
    }
    const chain = new Set();
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) chain.add(n);
    const px = rect.left + rect.width / 2, py = rect.top + rect.height / 2;
    const layers = [];
    const extra = pointerNoneLayers(el, px, py);
    if (extra === null) return null;
    for (const it of extra) {
      if (!it.below) return null;    // 盖在文字上面的装饰层：这行字不是给人看的
      layers.push(it.bg);
    }
    let reached = false;   // 是否已经走到文字自己（或它的子节点）
    for (const n of document.elementsFromPoint(px, py)) {
      const cs = getComputedStyle(n);
      if (cs.backgroundImage && cs.backgroundImage !== 'none') return null;
      const bg = parse(cs.backgroundColor);
      if (bg && bg[3] > 0) {
        // 文字上面盖了一层有底色、又跟它没有父子关系的东西（弹窗的压暗罩、引导遮罩……）：
        // 这行字是被刻意压暗的背景，不参与对比度检查
        if (!reached && !chain.has(n) && !el.contains(n)) return null;
        // 祖先的透明度已经算在文字上了；不是祖先的层要按它自己的透明度算
        const a = chain.has(n) ? bg[3] : bg[3] * effectiveOpacity(n);
        layers.push([bg[0], bg[1], bg[2], a]);
        if (a >= 1) break;
      }
      if (n === el || el.contains(n)) reached = true;
      if (n === document.documentElement) break;
    }
    let base = [255, 255, 255, 1];
    for (let i = layers.length - 1; i >= 0; i--) base = over(layers[i], base);
    return base;
  }
  // 文字本身占的那一小块（而不是整个元素盒子）：盒子很宽、文字很短时，盒子中心可能根本不在文字上
  function textRect(el) {
    const r = document.createRange();
    r.selectNodeContents(el);
    const rects = r.getClientRects();
    if (!rects.length) return el.getBoundingClientRect();
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    for (const q of rects) {
      if (q.width < 1 || q.height < 1) continue;
      left = Math.min(left, q.left); top = Math.min(top, q.top);
      right = Math.max(right, q.right); bottom = Math.max(bottom, q.bottom);
    }
    if (left === Infinity) return el.getBoundingClientRect();
    return { left, top, right, bottom, width: right - left, height: bottom - top };
  }
  // 文字被某个祖先的 overflow 整个裁掉了（比如折叠起来的面板里的行）：肉眼看不见，不用查
  function clippedOut(el, rect) {
    for (let n = el.parentElement; n && n.nodeType === 1; n = n.parentElement) {
      const cs = getComputedStyle(n);
      const ox = cs.overflowX !== 'visible', oy = cs.overflowY !== 'visible';
      if (!ox && !oy) continue;
      const r = n.getBoundingClientRect();
      if ((ox && (rect.right <= r.left + .5 || rect.left >= r.right - .5)) ||
          (oy && (rect.bottom <= r.top + .5 || rect.top >= r.bottom - .5))) return true;
    }
    return false;
  }
  function effectiveOpacity(el) {
    let o = 1;
    for (let n = el; n && n.nodeType === 1; n = n.parentElement) o *= parseFloat(getComputedStyle(n).opacity || '1');
    return o;
  }
  function pathOf(el) {
    const parts = [];
    for (let n = el, i = 0; n && n.nodeType === 1 && i < 3; n = n.parentElement, i++) {
      let s = n.tagName.toLowerCase();
      if (n.id) s += '#' + n.id;
      const cls = (n.getAttribute('class') || '').trim().split(/\s+/).filter(Boolean).slice(0, 3).join('.');
      if (cls) s += '.' + cls;
      parts.unshift(s);
    }
    return parts.join(' > ');
  }
  function ownText(el) {
    let t = '';
    for (const n of el.childNodes) if (n.nodeType === 3) t += n.textContent;
    return t.replace(/\s+/g, ' ').trim();
  }

  function run() {
    const out = { lowContrast: [], smallText: [], clipped: [], overflowX: false, stats: {}, probe: undefined };
    const seen = new Set();
    const push = (list, key, item, cap) => {
      if (seen.has(list + key)) return;
      seen.add(list + key);
      if (list.length < cap) list.push(item);
    };
    let texts = 0, minRatio = 99;
    const all = document.body.querySelectorAll('*');
    for (const el of all) {
      if (el.closest('pre#auditOut,script,style,svg symbol,defs')) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') continue;
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) continue;
      const text = ownText(el);
      if (!text) continue;
      texts++;
      const disabled = el.matches(':disabled') || !!el.closest('[disabled],[aria-disabled="true"]');
      const opacity = effectiveOpacity(el);
      if (disabled || opacity < .6) continue;
      const tr = textRect(el);
      if (clippedOut(el, tr)) continue;

      // 字号
      const fs = parseFloat(cs.fontSize);
      if (fs < 10.99) {
        push(out.smallText, pathOf(el) + fs, { path: pathOf(el), font: cs.fontSize, text: text.slice(0, 24) }, 80);
      }

      // 对比度
      const bg = backgroundOf(el, tr);
      if (bg) {
        const fg = over(parse(cs.color) || [0, 0, 0, 1], bg);
        const ratio = contrast(fg, bg);
        minRatio = Math.min(minRatio, ratio);
        const large = fs >= 24 || (fs >= 18.66 && parseInt(cs.fontWeight, 10) >= 700);
        const need = large ? 3 : 4.5;
        if (ratio < need) {
          push(out.lowContrast, pathOf(el) + Math.round(ratio * 10), {
            path: pathOf(el), ratio: Math.round(ratio * 100) / 100, need,
            color: cs.color, font: cs.fontSize, text: text.slice(0, 24),
          }, 120);
        }
      }

      // 被裁切的文字
      const clipsX = /hidden|clip/.test(cs.overflowX) && cs.textOverflow !== 'ellipsis';
      if (clipsX && el.scrollWidth > el.clientWidth + 1) {
        push(out.clipped, pathOf(el) + text.slice(0, 8), {
          path: pathOf(el), scroll: el.scrollWidth, client: el.clientWidth, text: text.slice(0, 24),
        }, 80);
      }
    }
    out.stats = { textsChecked: texts, minContrast: Math.round(minRatio * 100) / 100, theme: document.documentElement.getAttribute('data-theme'), skin: document.documentElement.getAttribute('data-skin') };
    out.overflowX = document.documentElement.scrollWidth > window.innerWidth + 1;
    if (q.get('probe')) {
      try { out.probe = String(eval(q.get('probe'))); } catch (e) { out.probe = 'ERR ' + e.message; }
    }
    const pre = document.createElement('pre');
    pre.id = 'auditOut';
    pre.hidden = true;
    pre.textContent = JSON.stringify(out);
    document.body.appendChild(pre);
    document.title = 'AUDIT DONE';
  }

  function start() {
    // 无头浏览器只导出 DOM、不做渲染：rAF 和 ResizeObserver 都不触发，皮肤里「等布局排好再量位置」
    // 的逻辑不会跑。先派发一次 resize 让需要量位置的增强器重新量一遍，再开始检查。
    window.dispatchEvent(new Event('resize'));
    // 关掉过渡：量到的都是终态。否则页面刚加载完那一下（比如模式切换的文字颜色正在从旧色过渡到新色），
    // 会把「过渡到一半的中间色」当成问题报出来。
    const freeze = document.createElement('style');
    freeze.id = 'auditFreeze';
    freeze.textContent = '*,*::before,*::after{transition:none!important}';
    document.head.appendChild(freeze);
    setTimeout(run, 80);
  }
  // 等业务脚本把界面画完
  if (document.readyState === 'complete') setTimeout(start, 1200);
  else window.addEventListener('load', () => setTimeout(start, 1200));
})();
