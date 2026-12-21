/* 运行日志：收集前端运行事件/异常与导出记录，批量写入本机服务日志，并支持一键导出诊断日志。 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  const MAX_ENTRIES = 1500;
  const MAX_DETAIL = 12000;
  const entries = [];
  let pending = [];
  let flushTimer = 0;
  let sending = false;
  let installed = false;
  let lastDupKey = '';
  let lastDupAt = 0;

  function safeString(value) {
    if (value == null) return '';
    if (typeof value === 'string') return value;
    if (value instanceof Error) {
      return `${value.name || 'Error'}: ${value.message || ''}${value.stack ? '\n' + value.stack : ''}`;
    }
    try {
      const text = JSON.stringify(value);
      return text === undefined ? String(value) : text;
    } catch (e) {
      return String(value);
    }
  }

  function pad(n, width = 2) {
    return String(n).padStart(width, '0');
  }

  function localTime(ms = Date.now()) {
    const d = new Date(ms);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
  }

  function stampCompact(ms = Date.now()) {
    const d = new Date(ms);
    return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  }

  function normalizeLevel(level) {
    const lv = String(level || 'info').toLowerCase();
    return ['info', 'warn', 'error', 'debug'].includes(lv) ? lv : 'info';
  }

  function add(level, cat, msg, detail) {
    const lv = normalizeLevel(level);
    const c = String(cat || 'app').slice(0, 40);
    const m = String(msg == null ? '' : msg).slice(0, 4000);
    if (!m.trim()) return null;
    const d = detail == null || detail === '' ? '' : safeString(detail).slice(0, MAX_DETAIL);
    const now = Date.now();
    const key = `${lv}|${c}|${m}|${d}`;
    if (key === lastDupKey && now - lastDupAt < 600) {
      lastDupAt = now;
      return null;
    }
    lastDupKey = key;
    lastDupAt = now;
    const item = {
      t: localTime(now),
      ts: new Date(now).toISOString(),
      level: lv,
      cat: c,
      msg: m,
      detail: d,
    };
    entries.push(item);
    if (entries.length > MAX_ENTRIES) entries.splice(0, entries.length - MAX_ENTRIES);
    pending.push(item);
    if (pending.length > 160) pending.splice(0, pending.length - 160);
    scheduleFlush(lv === 'error' ? 120 : 650);
    return item;
  }

  function info(cat, msg, detail) { return add('info', cat, msg, detail); }
  function warn(cat, msg, detail) { return add('warn', cat, msg, detail); }
  function error(cat, msg, detail) { return add('error', cat, msg, detail); }
  function debug(cat, msg, detail) { return add('debug', cat, msg, detail); }

  function formatEntry(e) {
    const detail = e.detail ? ' | ' + e.detail.replace(/\r?\n/g, ' | ') : '';
    return `[${e.t}] [${e.level.toUpperCase()}] [${e.cat}] ${e.msg}${detail}`;
  }

  function snapshotText() {
    return entries.map(formatEntry).join('\n');
  }

  function scheduleFlush(delay = 650) {
    if (flushTimer) return;
    flushTimer = setTimeout(() => {
      flushTimer = 0;
      flush().catch(() => {});
    }, delay);
  }

  async function flush() {
    if (sending || !pending.length) return;
    if (!MW.api || typeof MW.api.logClient !== 'function') return;
    const batch = pending.splice(0, 50).map((e) => ({
      level: e.level,
      cat: e.cat,
      msg: e.msg,
      detail: e.detail,
      ts: e.ts,
    }));
    sending = true;
    try {
      await MW.api.logClient(batch);
    } catch (e) {
      pending.unshift(...batch);
      if (pending.length > 200) pending.splice(0, pending.length - 200);
      scheduleFlush(1500);
    } finally {
      sending = false;
      if (pending.length) scheduleFlush(700);
    }
  }

  function beaconFlush() {
    if (!pending.length || !navigator.sendBeacon) return;
    try {
      const base = location.protocol === 'file:' ? (localStorage.getItem('mw.api') || 'http://127.0.0.1:8787') : '';
      const batch = pending.slice(-80).map((e) => ({
        level: e.level,
        cat: e.cat,
        msg: e.msg,
        detail: e.detail,
        ts: e.ts,
      }));
      const blob = new Blob([JSON.stringify({ entries: batch })], { type: 'application/json' });
      if (navigator.sendBeacon(base + '/api/logs/client', blob)) pending = [];
    } catch (e) {}
  }

  function clearLocal() {
    entries.length = 0;
    pending = [];
    lastDupKey = '';
  }

  async function readServer(tail = 1000) {
    try {
      return await MW.api.logRead(tail);
    } catch (e) {
      return { ok: false, text: '', lines: [], error: e && e.message ? e.message : String(e) };
    }
  }

  function exportMeta() {
    const S = MW.S || {};
    return {
      productVersion: MW.PRODUCT_VERSION || '',
      mode: S.mode || '',
      projectName: S.doc?.meta?.name || '',
      projectFile: S.source?.path || S.localBundle?.path || S.mediaSource || '',
      episode: (MW.currentEpisode && MW.currentEpisode()) || '',
      episodes: Array.isArray(S.episodes) ? S.episodes : [],
      server: S.server || null,
      userAgent: navigator.userAgent,
      url: location.href,
      time: new Date().toISOString(),
    };
  }

  async function exportLogs() {
    await flush();
    const uiText = snapshotText();
    try {
      const r = await MW.api.logExport(uiText, exportMeta());
      if (r && r.content && MW.Dialogs?.download) {
        try { MW.Dialogs.download(r.filename || '摸工坊-诊断日志.log', r.content, 'text/plain;charset=utf-8'); } catch (e) {}
      }
      info('logs', '诊断日志已导出', { path: r?.path || '', bytes: r?.content?.length || 0 });
      return r || { ok: true, path: '', filename: '诊断日志.log', content: '' };
    } catch (e) {
      const filename = `诊断日志-本地-${stampCompact()}.log`;
      const content = `摸工坊诊断日志（仅前端）\n导出时间：${localTime()}\n\n${JSON.stringify(exportMeta(), null, 2)}\n\n===== 前端运行日志 =====\n${uiText}\n`;
      try { MW.Dialogs?.download?.(filename, content, 'text/plain;charset=utf-8'); } catch (_) {}
      error('logs', '导出诊断日志失败，已下载本窗口日志', { message: e && e.message ? e.message : String(e) });
      return { ok: false, path: '', filename, content, error: e && e.message ? e.message : String(e) };
    }
  }

  function install() {
    if (installed) return;
    installed = true;
    window.addEventListener('error', (ev) => {
      const err = ev.error || null;
      error('error', '页面脚本异常', {
        message: ev.message || (err && err.message) || '未知错误',
        source: ev.filename || '',
        line: ev.lineno || 0,
        column: ev.colno || 0,
        stack: String((err && err.stack) || '').slice(0, 3000),
      });
    });
    window.addEventListener('unhandledrejection', (ev) => {
      const r = ev.reason;
      error('error', '未处理的 Promise 异常', {
        message: (r && r.message) || safeString(r),
        stack: String((r && r.stack) || '').slice(0, 3000),
      });
    });
    for (const [method, level] of [['error', 'error'], ['warn', 'warn']]) {
      const orig = console[method];
      if (typeof orig !== 'function' || orig.__mwLogWrapped) continue;
      const wrapped = function (...args) {
        try {
          add(level, 'console', args.map(safeString).join(' ').slice(0, 4000));
        } catch (e) {}
        return orig.apply(this, args);
      };
      wrapped.__mwLogWrapped = true;
      console[method] = wrapped;
    }
    window.addEventListener('pagehide', beaconFlush);
    window.addEventListener('beforeunload', beaconFlush);
    info('boot', '界面启动', {
      version: MW.PRODUCT_VERSION || '',
      mode: MW.S?.mode || '',
      userAgent: navigator.userAgent,
      url: location.href,
      platform: navigator.platform || '',
    });
    if (typeof MW.on === 'function') {
      MW.on('playing', () => {
        const S = MW.S || {};
        if (!S.doc) return;
        info('play', S.playing ? '开始播放' : '暂停播放', {
          frame: Math.round(Number(S.time) || 0),
          mode: S.mode || '',
          speed: S.speed,
          fps: S.tl?.fps || 0,
          totalFrames: S.tl?.totalFrames || 0,
        });
      });
      MW.on('project', () => {
        const S = MW.S || {};
        info('project', '打开/切换工程', {
          name: S.doc?.meta?.name || '',
          episode: (MW.currentEpisode && MW.currentEpisode()) || '',
          source: S.source?.kind || 'local',
          episodes: (S.episodes || []).length,
        });
      });
      let lastCompileKey = '';
      MW.on('compiled', () => {
        const S = MW.S || {};
        const d = S.diags || {};
        const errors = (d.errors || []).length;
        const warnings = (d.warnings || []).length;
        const ms = Math.round(S.ui?.compileMs || 0);
        const key = `${errors}/${warnings}`;
        const changed = key !== lastCompileKey;
        if (errors) {
          if (changed) error('compile', `编译出现 ${errors} 个错误`, { warnings, ms, compileError: S.ui?.compileError || '' });
          lastCompileKey = key;
        } else if (warnings) {
          if (changed) warn('compile', `编译有 ${warnings} 个提醒`, { ms });
          lastCompileKey = key;
        } else if (ms > 1500) {
          warn('compile', '编译耗时较长', { frames: S.tl?.totalFrames || 0, ms });
          lastCompileKey = key;
        } else if (changed) {
          info('compile', '编译完成', { frames: S.tl?.totalFrames || 0, ms });
          lastCompileKey = key;
        }
      });
    }
  }

  const Log = {
    install,
    add,
    info,
    warn,
    error,
    debug,
    entries: () => entries.slice(),
    snapshotText,
    clearLocal,
    readServer,
    exportLogs,
    flush: () => flush(),
  };
  MW.Log = Log;
  install();
})();
