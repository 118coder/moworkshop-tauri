/* Layer: feature (scene)
 * Responsibility: 可选逐属性关键帧轨道（AE 风格）。旧模板只用 layer.keys 联合关键帧；
 *                 新增 layer.animTracks 时按属性 (.x/.y/.s/.r/.o/.params[键]) 独立取值，
 *                 不写该字段时完全沿用旧行为。数据存入 layer.extra.animTracks，随 compose 数据原样往返。
 * Depends on: window.MW.Rules（仅求值缓动时读取）
 * Exposes: MW.Features.Scene.PropTracks -> { hasAny, get, evalTrack, apply, setKey, remove, shift, retime, keysOf, entryOf }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Scene = MW.Features.Scene || {};
  const TRANSFORM = ['x', 'y', 's', 'r', 'o'];
  const KEY = 'animTracks';

  function get(layer) {
    const t = layer && layer.extra && layer.extra[KEY];
    return t && typeof t === 'object' ? t : null;
  }
  function ensure(layer) {
    if (!layer) return null;
    layer.extra = layer.extra && typeof layer.extra === 'object' ? layer.extra : {};
    if (!layer.extra[KEY] || typeof layer.extra[KEY] !== 'object') layer.extra[KEY] = {};
    return layer.extra[KEY];
  }
  function validKeys(track) {
    return !!(track && Array.isArray(track.keys) && track.keys.length);
  }
  function keysOf(layer, prop, paramKey) {
    const tr = get(layer);
    if (!tr) return [];
    const track = paramKey ? tr.params && tr.params[paramKey] : tr[prop];
    return validKeys(track) ? track.keys : [];
  }
  function entryOf(layer, prop, paramKey) {
    const tr = get(layer);
    if (!tr) return null;
    const track = paramKey ? tr.params && tr.params[paramKey] : tr[prop];
    return validKeys(track) ? track : null;
  }
  function has(layer, prop, paramKey) {
    return !!entryOf(layer, prop, paramKey);
  }
  function hasAny(layer) {
    const tr = get(layer);
    if (!tr) return false;
    if (TRANSFORM.some((k) => validKeys(tr[k]))) return true;
    return !!(tr.params && Object.keys(tr.params).some((k) => validKeys(tr.params[k])));
  }
  const CURVE = { '平滑': 'inout', '匀速': 'linear', '加速': 'in', '减速': 'out', '急停': 'snap', '弹跳': 'bounce-out', '保持': 'hold' };
  function ease(rule, name, p) {
    if (p <= 0) return 0;
    if (p >= 1) return 1;
    const canonical = CURVE[name] || 'inout';
    if (canonical === 'hold') return 0;
    try { return rule ? rule('ease', { name: canonical, p }) : p; } catch (e) { return p; }
  }
  function evalTrack(track, t, rule) {
    if (!validKeys(track)) return null;
    const keys = track.keys;
    if (t <= keys[0].t) return keys[0].v;
    if (t >= keys[keys.length - 1].t) return keys[keys.length - 1].v;
    let lo = 0, hi = keys.length;
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (keys[mid].t <= t) lo = mid + 1; else hi = mid; }
    const a = keys[lo - 1], b = keys[lo];
    if (!a || !b) return (a || b || {}).v ?? null;
    if (t <= a.t || a.e === '保持') return a.v;
    const span = b.t - a.t;
    if (span <= 0) return b.v;
    const p = (t - a.t) / span;
    const f = ease(rule, a.e || '平滑', p);
    return a.v + (b.v - a.v) * f;
  }
  /** 覆盖旧 pose 结果：只替换有轨道的属性；不改动入参对象。 */
  function apply(layer, t, base, rule) {
    const tr = get(layer);
    if (!tr) return base;
    let out = base;
    for (const k of TRANSFORM) {
      const track = tr[k];
      if (!validKeys(track)) continue;
      const v = evalTrack(track, t, rule);
      if (Number.isFinite(v)) { if (out === base) out = { ...base }; out[k] = v; }
    }
    if (tr.params) {
      for (const key of Object.keys(tr.params)) {
        const track = tr.params[key];
        if (!validKeys(track)) continue;
        const v = evalTrack(track, t, rule);
        if (!Number.isFinite(v)) continue;
        if (out === base) out = { ...base };
        out.v = { ...(out.v || {}) };
        out.v[key] = v;
      }
    }
    return out;
  }
  function newKid(idFn) {
    if (typeof idFn === 'function') return idFn('key');
    try { if (globalThis.crypto?.randomUUID) return 'key-' + globalThis.crypto.randomUUID(); } catch (e) {}
    return 'key-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  }
  /** 在指定属性轨道写入/覆盖当前帧关键帧；e 缺省沿用已有键或平滑。 */
  function setKey(layer, prop, paramKey, t, v, e, idFn) {
    const tr = ensure(layer);
    if (!tr) return null;
    let track;
    if (paramKey) {
      tr.params = tr.params && typeof tr.params === 'object' ? tr.params : {};
      track = tr.params[paramKey] && Array.isArray(tr.params[paramKey].keys) ? tr.params[paramKey] : (tr.params[paramKey] = { keys: [] });
    } else {
      track = tr[prop] && Array.isArray(tr[prop].keys) ? tr[prop] : (tr[prop] = { keys: [] });
    }
    const at = Math.round(t);
    const found = track.keys.find((k) => k.t === at);
    if (found) {
      if (Number.isFinite(v)) found.v = v;
      if (e) found.e = e;
      return found;
    }
    if (track.keys.length >= 4096) throw Error('最多 4096 个关键帧');
    const near = track.keys.length ? track.keys[track.keys.length - 1] : null;
    const key = { t: at, v: Number.isFinite(v) ? v : 0, e: e || near?.e || '平滑', kid: newKid(idFn) };
    track.keys.push(key);
    track.keys.sort((a, b) => a.t - b.t);
    return key;
  }
  function remove(layer, prop, paramKey) {
    const tr = get(layer);
    if (!tr) return false;
    if (paramKey) {
      if (!tr.params || !tr.params[paramKey]) return false;
      delete tr.params[paramKey];
      if (!Object.keys(tr.params).length) delete tr.params;
    } else {
      if (!tr[prop]) return false;
      delete tr[prop];
    }
    if (!Object.keys(tr).length) { delete layer.extra[KEY]; if (layer.extra && !Object.keys(layer.extra).length) delete layer.extra; }
    return true;
  }
  function eachTrack(layer, fn) {
    const tr = get(layer);
    if (!tr) return;
    for (const k of TRANSFORM) if (validKeys(tr[k])) fn(tr[k], k, null);
    if (tr.params) for (const k of Object.keys(tr.params)) if (validKeys(tr.params[k])) fn(tr.params[k], null, k);
  }
  function shift(layer, delta) {
    eachTrack(layer, (track) => { for (const k of track.keys) k.t += delta; });
  }
  /** 按 retime 的 frame 映射改写轨道时间；映射函数返回 null 的键丢弃。 */
  function retime(layer, map) {
    eachTrack(layer, (track, prop, param) => {
      const keep = [];
      for (const k of track.keys) {
        const t = map(k.t);
        if (!Number.isFinite(t)) continue;
        const nt = Math.round(t);
        const old = keep.find((x) => x.t === nt);
        if (old) Object.assign(old, k, { t: nt }); else keep.push({ ...k, t: nt });
      }
      keep.sort((a, b) => a.t - b.t);
      track.keys = keep;
      if (!keep.length) {
        if (param) { const tr = get(layer); if (tr && tr.params) delete tr.params[param]; }
        else delete get(layer)[prop];
      }
    });
  }
  MW.Features.Scene.PropTracks = { TRANSFORM, get, has, hasAny, keysOf, entryOf, evalTrack, apply, setKey, remove, eachTrack, shift, retime };
})();
