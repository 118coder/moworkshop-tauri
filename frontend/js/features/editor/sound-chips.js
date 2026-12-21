/* Layer: feature (editor)
 * Responsibility: 本句声音的时长与条目：按素材缓存音频时长（浏览器读音频头，解不了的格式再问服务端），
 *                 从编译结果取某一句的声音（名称 / 延迟 / 配音星标），画成剧本卡片上的「名称 · 时长」条目。
 * Depends on: window.MW（S.tl.audio、S.summary.mediaAssets、assetURL、api.audioProbe 在调用时取，不要求加载顺序）。
 * Exposes: MW.SoundDuration = { seconds, measure, forget, subscribe }
 *           MW.Features.Editor.createSoundChips(MW) -> { soundsOf, chipHTML, hydrate, formatSeconds, forget }
 *           MW.Features.Editor.formatSoundSeconds(sec)
 *
 * 时长缓存全应用共用：剧本卡片和时间轴音效层量的是同一批文件，谁先量到都算。
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Editor = MW.Features.Editor || {};

  const AUDIO_EXT = /\.(?:wav|mp3|ogg|opus|flac|aac|m4a|m4b|wma|aiff|aif)$/i;
  const MAX_CHIPS = 3;

  function escHtml(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  /** 时长短写：10 秒内保留一位小数，之后取整，超过一分钟用 分:秒 */
  function formatSeconds(sec) {
    const s = Number(sec);
    if (!Number.isFinite(s) || s <= 0) return '';
    if (s < 10) return `${s.toFixed(1).replace(/\.0$/, '')}s`;
    if (s < 60) return `${Math.round(s)}s`;
    const m = Math.floor(s / 60), r = Math.round(s - m * 60);
    return r === 60 ? `${m + 1}:00` : `${m}:${String(r).padStart(2, '0')}`;
  }

  /* ---------------- 时长：按素材路径缓存，量到后通知订阅者 ---------------- */
  const durations = new Map();      // 素材路径 → 秒数（0 = 量不出来）
  const measuring = new Map();      // 进行中 / 排队中的测量
  const listeners = new Set();
  // 一次最多同时读 6 个音频头：时间轴第一次铺开全片的音效时不要一次发起几百个请求
  const MAX_PARALLEL = 6;
  let active = 0;
  const waiting = [];
  const next = () => { if (active < MAX_PARALLEL && waiting.length) { active++; waiting.shift()(); } };

  function canProbeServer(path) {
    if (!path || /^(?:https?:|data:|blob:)/i.test(path)) return false;
    return !!(MW.isFilePath && MW.isFilePath(path)) || /^@\//.test(path) || AUDIO_EXT.test(path);
  }

  function readDuration(path, done) {
    const url = MW.assetURL ? MW.assetURL(path) : '';
    let settled = false;
    const finish = (sec) => {
      if (settled) return;
      settled = true;
      const v = Number(sec) > 0 && Number.isFinite(Number(sec)) ? Number(sec) : 0;
      durations.set(path, v);
      measuring.delete(path);
      if (v > 0) for (const fn of listeners) { try { fn(path, v); } catch (e) {} }
      done(v);
    };
    if (!url) return finish(0);
    const server = () => {
      // 浏览器解不了的格式（wma / aiff 等）再问服务端；内置逻辑音效没有磁盘文件，直接放弃
      if (!canProbeServer(path) || !MW.api || !MW.api.audioProbe) return finish(0);
      MW.api.audioProbe(path).then((r) => finish(r && r.duration), () => finish(0));
    };
    const el = new Audio();
    el.preload = 'metadata';
    el.onloadedmetadata = () => {
      const d = Number(el.duration);
      el.removeAttribute('src');
      // Infinity：部分流式 / 无长度头的文件，交给服务端量
      if (!Number.isFinite(d) || d <= 0) return server();
      finish(d);
    };
    el.onerror = () => { el.removeAttribute('src'); server(); };
    el.src = url;
  }

  /** 量一个素材的时长（秒）；量不出来返回 0。同一个路径只量一次。 */
  function measure(path) {
    if (durations.has(path)) return Promise.resolve(durations.get(path) || 0);
    if (measuring.has(path)) return measuring.get(path);
    const job = new Promise((resolve) => {
      const run = () => readDuration(path, (sec) => { active--; next(); resolve(sec); });
      if (active < MAX_PARALLEL) { active++; run(); } else waiting.push(run);
    });
    measuring.set(path, job);
    return job;
  }

  /** 声音名 → 素材路径（媒体库里定义的素材取它的文件，否则名字本身就是路径 / 内置键） */
  function pathOf(name) {
    const key = String(name || '').trim().replace(/^(['"])(.*)\1$/, '$2');
    return (MW.S.summary && MW.S.summary.mediaAssets && MW.S.summary.mediaAssets[key]) || key;
  }

  MW.SoundDuration = {
    /** 已经量到的时长；没量过 / 量不出来是 0 */
    seconds: (path) => durations.get(path) || 0,
    measure,
    pathOf,
    /** 换工程或素材改名后清掉缓存（不传就全清） */
    forget(prefix) {
      if (prefix == null) { durations.clear(); return; }
      for (const k of [...durations.keys()]) if (String(k).includes(prefix)) durations.delete(k);
    },
    /** 量到新时长时回调 fn(path, seconds)；返回取消订阅的函数 */
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };

  /* ---------------- 剧本卡片上的声音条目 ---------------- */
  function createSoundChips(MW) {
    let indexedFor = null, byLine = null;

    /** 按行号取编译后的声音事件；换了一次编译结果才重建索引 */
    function index() {
      const tl = MW.S && MW.S.tl;
      if (indexedFor !== tl) {
        indexedFor = tl;
        byLine = new Map();
        for (const ev of (tl && tl.audio) || []) {
          if (!ev || ev.kind === 'bgm' || !ev.line) continue;
          const list = byLine.get(ev.line);
          if (list) list.push(ev); else byLine.set(ev.line, [ev]);
        }
      }
      return byLine;
    }

    /** 某一句的声音条目：按播放先后排好；没有声音返回空数组 */
    function soundsOf(line) {
      const events = index().get(Number(line)) || [];
      return events
        .map((ev) => {
          const path = pathOf(ev.name);
          return { name: String(ev.name || '').trim().replace(/^(['"])(.*)\1$/, '$2'), path, voice: !!ev.voice || ev.asterisk != null, delay: Number(ev.delay) || 0, seconds: MW.SoundDuration.seconds(path) };
        })
        .sort((a, b) => a.delay - b.delay);
    }

    function chipHTML(line, opts) {
      const max = (opts && opts.max) || MAX_CHIPS;
      const list = soundsOf(line);
      if (!list.length) return '';
      const one = (s) => {
        const dur = formatSeconds(s.seconds);
        const tip = `${s.voice ? '配音' : '音效'}：${s.name}${s.delay ? ` · 延迟 ${s.delay} 帧` : ''}${s.path !== s.name ? `\n${s.path}` : ''}`;
        return `<span class="tag srow-snd${s.voice ? ' is-voice' : ''}" data-snd-key="${escHtml(s.path)}" title="${escHtml(tip)}">`
          + `<svg aria-hidden="true"><use href="#i-${s.voice ? 'volume' : 'music'}"/></svg>`
          + `<b>${escHtml(s.name)}</b><i class="dur">${dur ? ` · ${dur}` : ''}</i></span>`;
      };
      const shown = list.slice(0, max).map(one).join('');
      const rest = Math.max(0, list.length - max);
      const more = rest > 0
        ? `<span class="tag srow-snd is-more" title="${escHtml(list.slice(max).map((s) => s.name).join('\n'))}"><b>+${rest}</b></span>`
        : '';
      return `<div class="srow-sounds" data-snd-line="${escHtml(String(line))}" role="list" aria-label="本句声音">${shown}${more}</div>`;
    }

    /** 给还没写上时长的条目量音频；量到后直接改这一条的时长文字，不重画整张卡片 */
    function hydrate(root) {
      if (!root) return;
      root.querySelectorAll('.srow-snd[data-snd-key]:not([data-snd-done])').forEach((el) => {
        const key = el.dataset.sndKey;
        el.dataset.sndDone = '1';
        if (MW.SoundDuration.seconds(key)) return;
        measure(key).then((sec) => {
          if (!sec || !el.isConnected) return;
          const dur = el.querySelector('.dur');
          if (dur) dur.textContent = ` · ${formatSeconds(sec)}`;
        });
      });
    }

    return { soundsOf, chipHTML, hydrate, formatSeconds, forget: (prefix) => MW.SoundDuration.forget(prefix) };
  }

  MW.Features.Editor.createSoundChips = createSoundChips;
  MW.Features.Editor.formatSoundSeconds = formatSeconds;
})();
