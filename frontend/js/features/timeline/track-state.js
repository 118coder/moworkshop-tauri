/* Layer: features/timeline
 * Responsibility: 轨道停用/锁定与自定义轨道的剧本注释读写（# mw-track:）、层级 zorder 同步、自定义轨道增删改排序。
 * Depends on: window.MW（MW.lines、MW.mutateScript、MW.EchoOrder、MW.S、MW.toast、MW.compileNow）；
 *            由 timeline.js 注入 CUSTOM_LAYERS / CUSTOM_LAYER_LABEL / TRACK_LIMIT / TRACK_MARK。
 * Exposes: MW.Features.Timeline.createTrackState(ctx) -> { TrackState, syncCustomZorder }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Timeline = MW.Features.Timeline || {};

  function createTrackState(ctx) {
    const { CUSTOM_LAYERS, CUSTOM_LAYER_LABEL, TRACK_LIMIT, TRACK_MARK } = ctx;

    function trackDecodeName(raw) { try { return decodeURIComponent(raw || ''); } catch (e) { return raw || ''; } }
    function parseTrackBody(body) {
      const out = { mute: /\bmute=1\b/.test(body), lock: /\block=1\b/.test(body), custom: false, name: '', layer: '', order: 0 };
      String(body || '').split(/\s+/).forEach((tok) => {
        const eq = tok.indexOf('=');
        if (eq < 0) return;
        const k = tok.slice(0, eq), v = tok.slice(eq + 1);
        if (k === 'custom') out.custom = v === '1' || v === 'true';
        else if (k === 'name') out.name = trackDecodeName(v);
        else if (k === 'layer') out.layer = v;
        else if (k === 'order') out.order = Number(v) || 0;
      });
      return out;
    }
    function trackMarker(n, st) {
      const base = `# mw-track:${n} mute=${st.mute ? 1 : 0} lock=${st.lock ? 1 : 0}`;
      if (!st.custom) return base;
      return `${base} custom=1 name=${encodeURIComponent(st.name || ('自定义轨道 ' + n))} layer=${st.layer || 'above-bg'} order=${Number(st.order) || 0}`;
    }
    /** 把自定义轨道按层级插入 config.zorder（X<轨道号>），保证舞台按所选层级绘制。 */
    function syncCustomZorder(doc) {
      if (!doc) return;
      doc.config = doc.config || {};
      const base = (MW.EchoOrder?.list?.(doc) || ['BG2', 'BG1', 'Am3', 'Am2', 'Am1', 'AmS', 'Bb', 'BbS']).filter((k) => !/^X\d+$/.test(k));
      const custom = TrackState.customTracks();
      const groups = { 'below-bg': [], 'above-bg': [], 'below-sprite': [], 'above-sprite': [], 'above-bubble': [], 'top': [] };
      for (const ct of custom) {
        const layer = groups[ct.layer] ? ct.layer : 'above-bg';
        groups[layer].push('X' + ct.n);
      }
      const isBg = (k) => k === 'BG2' || k === 'BG1';
      const isAm = (k) => /^Am/.test(k);
      const isBb = (k) => /^Bb/.test(k);
      const bgIdx = base.map((k, i) => isBg(k) ? i : -1).filter((i) => i >= 0);
      const amIdx = base.map((k, i) => isAm(k) ? i : -1).filter((i) => i >= 0);
      const bbIdx = base.map((k, i) => isBb(k) ? i : -1).filter((i) => i >= 0);
      const firstBg = bgIdx.length ? bgIdx[0] : -1, lastBg = bgIdx.length ? bgIdx[bgIdx.length - 1] : -1;
      const firstAm = amIdx.length ? amIdx[0] : -1, lastAm = amIdx.length ? amIdx[amIdx.length - 1] : -1;
      const lastBb = bbIdx.length ? bbIdx[bbIdx.length - 1] : -1;
      const out = [], seen = {};
      const add = (name) => { if (seen[name]) return; seen[name] = true; out.push(...groups[name]); };
      for (let i = 0; i < base.length; i++) {
        if (i === firstBg) add('below-bg');
        if (i === firstAm) add('below-sprite');
        out.push(base[i]);
        if (i === lastBg) add('above-bg');
        if (i === lastAm) add('above-sprite');
        if (i === lastBb) add('above-bubble');
      }
      add('below-bg'); add('above-bg'); add('below-sprite'); add('above-sprite'); add('above-bubble'); add('top');
      doc.config.zorder = out;
    }

    const TrackState = {
      CUSTOM_LAYERS,
      read() {
        const map = {};
        (MW.lines() || []).forEach((raw, i) => {
          const m = String(raw).match(TRACK_MARK);
          if (!m) return;
          const n = Number(m[1]), body = m[2] || '';
          const info = parseTrackBody(body);
          map[n] = { ...info, n, line: i + 1 };
        });
        return map;
      },
      get(n) { return this.read()[n] || { mute: false, lock: false, custom: false, name: '', layer: '', order: 0, line: 0 }; },
      /** 设置某轨道的 mute/lock，保留该轨道已有状态（包括自定义轨道信息）；一条撤销。 */
      set(n, key, val) {
        const state = this.read();
        const cur = state[n] || { mute: false, lock: false, custom: false, name: '', layer: '', order: 0, line: 0 };
        cur[key] = !!val;
        const text = trackMarker(n, cur);
        return MW.mutateScript((a) => {
          if (cur.line && cur.line <= a.length) a[cur.line - 1] = text;
          else a.push(text);
          return a;
        }, `${val ? '开启' : '关闭'}轨道 ${n} ${key === 'mute' ? '停用' : '锁定'}`);
      },
      /** 修改自定义轨道元数据（名称/层级/顺序）；同时同步 config.zorder。 */
      setMeta(n, patch) {
        const cur = this.get(n);
        const next = { ...cur, ...patch };
        if (!next.line) return Promise.resolve();
        const text = trackMarker(n, next);
        const doc = MW.S.doc;
        if (doc) { syncCustomZorder(doc); MW.S.ui.dirty = true; }
        return MW.mutateScript((a) => {
          if (next.line <= a.length) a[next.line - 1] = text;
          return a;
        }, '修改自定义轨道');
      },
      /** 添加一条自定义轨道（图片/视频/音频），返回新轨道号；失败返回 0。 */
      async addCustom(name, layer) {
        if (!MW.S.doc) return 0;
        const state = this.read();
        const tl = MW.S.tl || {};
        const used = Math.max(0, ...Object.keys(state).map(Number), ...((tl.stmts || []).map((x) => x.track || 0)), tl.maxTrack || 0);
        const n = used + 1;
        if (n > TRACK_LIMIT) { MW.toast('最多 64 条轨道', 'warn'); return 0; }
        const orders = Object.values(state).filter((x) => x.custom).map((x) => Number(x.order) || 0);
        const order = orders.length ? Math.max(...orders) + 1 : 0;
        const st = { mute: false, lock: false, custom: true, name: String(name || '').trim() || ('自定义轨道 ' + n), layer: CUSTOM_LAYER_LABEL[layer] ? layer : 'above-bg', order };
        const text = trackMarker(n, st);
        const doc = MW.S.doc;
        // 先把 zorder 更新好，再写注释触发编译
        if (doc) {
          const base = (MW.EchoOrder?.list?.(doc) || []).filter((k) => !/^X\d+$/.test(k));
          if (!base.includes('X' + n)) base.push('X' + n);
          doc.config = doc.config || {};
          doc.config.zorder = base;
        }
        await MW.mutateScript((a) => { a.push(text); return a; }, '添加自定义轨道');
        syncCustomZorder(doc);
        if (doc) { MW.S.ui.dirty = true; if (MW.compileNow) await MW.compileNow(); }
        return n;
      },
      /** 删除自定义轨道（连同轨道上的片段行）。 */
      async removeCustom(n) {
        const cur = this.get(n);
        if (!cur.line) return;
        const doc = MW.S.doc;
        await MW.mutateScript((a) => {
          const mark = trackMarker(n, cur);
          for (let i = a.length - 1; i >= 0; i--) {
            if (String(a[i]).match(TRACK_MARK)?.[1] === String(n)) { a.splice(i, 1); continue; }
            const m = String(a[i]).match(/^\s*<at>:(.*)$/i);
            if (m && new RegExp('(?:^|,)\\s*track=' + n + '(?:,|$)').test(m[1])) {
              const next = a[i + 1];
              if (next && !/^\s*(?:#|$|<at>)/i.test(next)) a.splice(i, 2);
              else a.splice(i, 1);
            }
          }
          return a;
        }, '删除自定义轨道');
        syncCustomZorder(doc);
        if (doc) { MW.S.ui.dirty = true; if (MW.compileNow) await MW.compileNow(); }
      },
      /** 按给定轨道号顺序重排自定义轨道。 */
      async reorderCustom(ns) {
        const state = this.read();
        const list = ns.map((n) => state[n]).filter((x) => x && x.custom);
        if (list.length < 2) return;
        await MW.mutateScript((a) => {
          list.forEach((st, i) => {
            if (st.line && st.line <= a.length) a[st.line - 1] = trackMarker(st.n, { ...st, order: i });
          });
          return a;
        }, '调整自定义轨道顺序');
      },
      customTracks() {
        return Object.values(this.read()).filter((x) => x.custom).sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0) || a.n - b.n);
      },
      isLocked(n) { return this.get(n).lock; },
      isMuted(n) { return this.get(n).mute; },
    };

    return { TrackState, syncCustomZorder, parseTrackBody, trackMarker, trackDecodeName };
  }

  MW.Features.Timeline.createTrackState = createTrackState;
})();
