/* ============================================================
   摸工坊 · 皮肤运行时（MW.Skin）
   ------------------------------------------------------------
   管三件事，全部不碰业务 JS：
   1. 运行中切换皮肤 / 明暗（设置里的「外观」页调用）
   2. 「跟随系统」明暗
   3. 增强器：皮肤脚本（skins/<名字>/enhance.js）用它给现成控件加结构和动效。
      元素一出现就自动 mount，移除时自动清理——业务 JS 随便重绘，不用知情。

   enhance.js 的写法：
     MW.Skin.define(function (add) {
       add('名字', {
         selector: '.seg',                   // 要增强的元素
         attributes: ['class'],              // （可选）关心元素的哪些属性变化
         mount(el) { 加子节点、挂监听……；return function cleanup() { 成对清理…… }; },
         update(el) { 元素内部变了：重新量位置 }
       });
     });
   ============================================================ */
(function () {
  'use strict';
  const MW = window.MW = window.MW || {};
  const REG = window.MOW_SKINS || { skins: [], default: null };
  const KEY_SKIN = 'mw.skin', KEY_THEME = 'mw.theme';
  const root = document.documentElement;

  const byId = {};
  (REG.skins || []).forEach(s => { byId[s.id] = s; });

  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* 隐私模式等：存不进去就用本次的 */ } },
  };

  /* ---------------- 状态 ---------------- */
  function currentId() { return root.getAttribute('data-skin') || REG.default; }
  function currentSkin() { return byId[currentId()] || null; }
  function preference() { return root.getAttribute('data-theme-pref') || 'auto'; }
  function theme() { return root.getAttribute('data-theme') || 'light'; }
  function systemDark() { return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches); }
  function state() { return { skin: currentId(), themePref: preference(), theme: theme() }; }

  const listeners = new Set();
  function emit(kind) {
    const info = state();
    listeners.forEach(fn => { try { fn(info, kind); } catch (e) { console.error('[skin] onChange 回调出错', e); } });
  }

  function applyTheme(pref, save) {
    const schemes = (currentSkin() && currentSkin().schemes) || ['light'];
    let t = pref === 'auto' ? (systemDark() ? 'dark' : 'light') : pref;
    if (schemes.indexOf(t) < 0) t = schemes[0];
    root.setAttribute('data-theme-pref', pref);
    if (root.getAttribute('data-theme') !== t) root.setAttribute('data-theme', t);
    if (save) store.set(KEY_THEME, pref);
    return t;
  }

  /* ---------------- 增强器 ---------------- */
  const defs = new Map();          // 名字 -> 定义
  const live = new Map();          // 元素 -> Map(增强器名字 -> 清理函数)；一个元素可以挂多个增强器
  const factories = new Map();     // 皮肤 id -> [注册函数]
  const loadedScripts = new Set(); // 已加载过 enhance.js 的皮肤
  let observer = null;
  let watchedAttrs = [];
  let queued = false;
  const added = new Set();
  let removedSome = false;
  const touched = new Set();
  // 防死循环保险：同一个任务里连续处理变动的轮数上限
  const BURST_LIMIT = 2000;
  let burst = 0, burstReset = 0;

  function isElement(n) { return n && n.nodeType === 1; }

  function mountOne(el, def) {
    let recs = live.get(el);
    if (!recs) { recs = new Map(); live.set(el, recs); }
    if (recs.has(def.name)) return;
    let cleanup = null;
    try { cleanup = def.mount ? def.mount(el) : null; } catch (e) { console.error('[skin] ' + def.name + ' mount 出错', e); if (!recs.size) live.delete(el); return; }
    recs.set(def.name, typeof cleanup === 'function' ? cleanup : null);
  }

  function unmountOne(el, name) {
    const recs = live.get(el);
    if (!recs || !recs.has(name)) return;
    const cleanup = recs.get(name);
    recs.delete(name);
    if (!recs.size) live.delete(el);
    if (cleanup) { try { cleanup(el); } catch (e) { console.error('[skin] ' + name + ' 清理出错', e); } }
  }

  function mountWithin(node, def) {
    if (!isElement(node)) return;
    let list = [];
    try {
      if (node.matches(def.selector)) list.push(node);
      list.push.apply(list, node.querySelectorAll(def.selector));
    } catch (e) { return; /* 选择器写错：跳过，不连累别的 */ }
    list.forEach(el => mountOne(el, def));
  }

  function scanAll() { defs.forEach(def => mountWithin(document.body, def)); }

  function flush() {
    queued = false;
    // 1) 元素被移出文档：清掉它身上的全部增强器
    if (removedSome) {
      removedSome = false;
      Array.from(live.keys()).forEach(el => {
        if (el.isConnected) return;
        Array.from(live.get(el).keys()).forEach(name => unmountOne(el, name));
      });
    }
    // 2) 新出现的元素
    if (added.size) {
      const nodes = Array.from(added);
      added.clear();
      nodes.forEach(n => defs.forEach(def => mountWithin(n, def)));
    }
    // 3) 已挂载的元素内部有变化：只通知离变动最近的那一层
    if (touched.size) {
      if (burst > BURST_LIMIT) {
        // 保险：同一个任务里已经连续几千轮还有新变动，基本可以断定是某个增强器在自己触发自己
        console.error('[skin] 增强器的变动通知出现死循环，已丢弃本轮通知');
        touched.clear();
      } else {
        burst++;
        if (!burstReset) burstReset = setTimeout(() => { burst = 0; burstReset = 0; }, 0);
        const targets = Array.from(touched);
        touched.clear();
        targets.forEach(t => {
          for (let n = t; n && n !== root; n = n.parentNode) {
            const recs = live.get(n);
            if (!recs || !recs.size) continue;
            recs.forEach((cleanup, name) => {
              const def = defs.get(name);
              if (def && def.update) { try { def.update(n); } catch (e) { console.error('[skin] ' + name + ' update 出错', e); } }
            });
            drainSelf(n);
            break;
          }
        });
      }
    }
  }

  // 增强器回调自己造成的「属性变动」不再回头触发自己。
  // 浏览器对 classList.add('已有的类名') 这种写了但没变的操作也会记一条变动，
  // 不丢掉的话，回调里每轮都写一次类名就会形成微任务死循环，整个页面卡死。
  function drainSelf(scope) {
    if (!observer) return;
    const left = observer.takeRecords();
    const keep = left.filter((r) => !(r.type === 'attributes' && (r.target === scope || scope.contains(r.target))));
    if (keep.length) onMutation(keep);
  }

  function onMutation(records) {
    for (const r of records) {
      r.removedNodes.forEach(n => { if (isElement(n)) removedSome = true; });
      r.addedNodes.forEach(n => { if (isElement(n)) added.add(n); });
      if (r.type === 'attributes') touched.add(r.target);
      else if (live.size) touched.add(r.target);
    }
    if (!queued) { queued = true; queueMicrotask(flush); }
  }

  function watch() {
    const want = new Set();
    defs.forEach(def => { (def.attributes || ['class']).forEach(a => want.add(a)); });
    const next = Array.from(want).sort();
    if (observer && next.join(',') === watchedAttrs.join(',')) return;
    watchedAttrs = next;
    if (observer) observer.disconnect();
    observer = new MutationObserver(onMutation);
    observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: watchedAttrs });
  }

  function add(name, def) {
    if (!def || !def.selector) { console.error('[skin] 增强器 ' + name + ' 缺 selector'); return; }
    def.name = name;
    defs.set(name, def);
    watch();
    scanAll();
  }

  function define(fn) {
    const id = currentId();
    if (!factories.has(id)) factories.set(id, []);
    const list = factories.get(id);
    if (list.indexOf(fn) < 0) list.push(fn);
    fn(add);
  }

  function teardownEnhancers() {
    if (observer) observer.disconnect();
    observer = null;
    watchedAttrs = [];
    added.clear();
    touched.clear();
    removedSome = false;
    Array.from(live.keys()).forEach(el => Array.from(live.get(el).keys()).forEach(name => unmountOne(el, name)));
    defs.clear();
  }

  /* ---------------- 滑块进度（--fill）----------------
     样式用 --fill 画滑块的已填充部分。业务 JS 自己设的照旧；这里兜底维护所有滑块：
     用户拖动、键盘调、别的代码改了值，都让 --fill 跟上。 */
  function fillRange(el) {
    if (!el || el.type !== 'range') return;
    const min = parseFloat(el.min) || 0, max = parseFloat(el.max) || 100;
    const p = max > min ? (parseFloat(el.value) - min) / (max - min) : 0;
    const v = (Math.max(0, Math.min(1, p)) * 100).toFixed(2) + '%';
    if (el.style.getPropertyValue('--fill') !== v) el.style.setProperty('--fill', v);
  }
  function fillAll() { document.querySelectorAll('input[type="range"]').forEach(fillRange); }
  let fillQueued = false;
  function fillSoon() {
    if (fillQueued) return;
    fillQueued = true;
    requestAnimationFrame(() => { fillQueued = false; fillAll(); });
  }
  // input：用户正在改；click / keyup / pointerup：业务代码常在按钮、快捷键的处理器里改滑块的值
  ['input', 'click', 'keyup', 'pointerup', 'wheel'].forEach(t => document.addEventListener(t, (e) => {
    if (e.type === 'input' && e.target && e.target.type === 'range') fillRange(e.target); else fillSoon();
  }, true));
  window.addEventListener('resize', fillSoon);

  /* ---------------- 切换 ---------------- */
  function swapCss(href) {
    return new Promise(resolve => {
      const link = document.querySelector('link[data-skin]');
      if (!link || link.getAttribute('href') === href) return resolve();
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        link.removeEventListener('load', finish);
        link.removeEventListener('error', finish);
        resolve();
      };
      link.addEventListener('load', finish);
      link.addEventListener('error', finish);
      link.setAttribute('href', href);
      setTimeout(finish, 4000); // 网络再慢也别把界面卡死
    });
  }

  function loadScript(src) {
    return new Promise(resolve => {
      const s = document.createElement('script');
      s.src = src;
      const finish = () => { s.removeEventListener('load', finish); s.removeEventListener('error', finish); resolve(); };
      s.addEventListener('load', finish);
      s.addEventListener('error', () => { console.warn('[skin] 没找到 ' + src); s.remove(); finish(); });
      document.head.appendChild(s);
    });
  }

  async function bootEnhancers(id) {
    const skin = byId[id];
    if (!skin || !skin.enhance) return;
    if (!loadedScripts.has(id)) {
      await loadScript('skins/' + id + '/enhance.js');
      loadedScripts.add(id); // 脚本自己会调 define() 完成注册
    } else {
      (factories.get(id) || []).forEach(fn => fn(add)); // 以前加载过：直接重新注册
    }
  }

  async function use(id, opts) {
    const skin = byId[id];
    if (!skin) return false;
    const save = !opts || opts.save !== false;
    if (id === currentId()) { if (save) store.set(KEY_SKIN, id); return true; }
    teardownEnhancers();
    root.setAttribute('data-skin', id);
    await swapCss('skins/' + id + '/' + (skin.entry || 'skin.css'));
    applyTheme(preference(), false); // 这套皮肤不支持的明暗会被钳到它支持的那档
    await bootEnhancers(id);
    if (save) store.set(KEY_SKIN, id);
    emit('skin');
    return true;
  }

  function init() {
    if (window.matchMedia) {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      const onChange = () => { if (preference() === 'auto') { applyTheme('auto', false); emit('theme'); } };
      if (mq.addEventListener) mq.addEventListener('change', onChange);
      else if (mq.addListener) mq.addListener(onChange);
    }
    fillAll();
    // 新出现的滑块也要有 --fill：挂一个极轻的观察器（与增强器无关，所有皮肤都需要）
    new MutationObserver(() => fillSoon()).observe(root, { childList: true, subtree: true });
    bootEnhancers(currentId());
  }

  MW.Skin = {
    list: () => (REG.skins || []).slice(),
    state,
    current: currentId,
    theme,
    preference,
    use,
    setTheme(pref) { applyTheme(pref, true); emit('theme'); },
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    define,
    add,
  };

  init();
})();
