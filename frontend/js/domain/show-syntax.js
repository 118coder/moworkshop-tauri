/* 统一「特效动作」语法层。
 * 命名范围：`时间=(开始帧,结束帧)`、主数值 `强度=(起始值,结束值)`；键名按当前语言显示。
 *
 * 规范写法（中文显示）：
 *   <特效:闪白>:时间=(0,24),强度=(0.9,0.9),颜色=#fff8ea
 * 内部保存（英文）：
 *   <fx:fx.flash>:time=(0,24),amount=(0.9,0.9),color=#fff8ea
 *
 * - 动作来自效果目录（/api/perf/catalog）以及天气/道具扩展动作。
 * - 所有参数都写成 键=值 / 键=(起始,结束)；不再接受旧标签、旧裸元组或位置参数。
 * - Tab 补全和五语言翻译共用本模块。
 */
(function (MW) {
  'use strict';
  const TIME_KEYS = new Set(['dur', 'frames', 'at', 'hold', 'track']);
  const SKIP_TAGS = new Set(['at', 'perf']);
  const GROUP_ZH = { lens: '画面滤镜', flash: '瞬时特效', mood: '氛围', camera: '镜头', particle: '粒子天气',
    curtain: '幕布', transition: '转场', act: '立绘表演', text: '文字', video: '视频', audio: '声音', flow: '时间与流程', misc: '天气与道具' };

  const SYNTHETIC = [
    ['weather.rain', '下雨'], ['weather.snow', '下雪'], ['weather.fog', '雾'], ['weather.mist', '薄雾'],
    ['weather.dust', '浮尘'], ['weather.ember', '余烬'],
  ].map(([id, name]) => ({ id, group: 'misc', name, doc: '天气天气状态', timing: 'persist', defaultDur: 0,
    synthetic: true, macroParams: [{ key: 'amount', name: '强度', type: 'float', min: 0, max: 2, step: 0.05, default: '0.35' }], params: [] })).concat([
    { id: 'weather.clear', group: 'misc', name: '清除天气', doc: '恢复无天气', timing: 'instant', defaultDur: 0,
      synthetic: true, macroParams: [], params: [] },
    { id: 'prop.show', group: 'misc', name: '显示道具', doc: '显示工程里的 Prop 或立绘素材', timing: 'instant', defaultDur: 0,
      synthetic: true, macroParams: [], params: [
        { key: 'name', name: '名称', type: 'text', default: '' },
        { key: 'pos', name: '位置', type: 'coords', default: '' },
      ] },
    { id: 'prop.clear', group: 'misc', name: '清除道具', doc: '清掉当前道具', timing: 'instant', defaultDur: 0,
      synthetic: true, macroParams: [], params: [] },
  ]);
  function catalog() { return MW.S?.perfCatalog?.effects || []; }
  function effects() { return [...catalog().filter((e) => e && !SKIP_TAGS.has(e.tag)), ...SYNTHETIC]; }
  function find(id) {
    return catalog().find((e) => e && e.id === id && !SKIP_TAGS.has(e.tag))
      || SYNTHETIC.find((e) => e.id === id) || null;
  }
  function fields(def) {
    const out = [], seen = new Set();
    for (const p of [...(def?.macroParams || []), ...(def?.params || [])]) {
      if (!p || !p.key || seen.has(p.key)) continue;
      seen.add(p.key); out.push(p);
    }
    return out;
  }
  function timeParam(def) { return (def?.tag === 'transition' || def?.tag === 'title') ? 'frames' : 'dur'; }
  function primary(def) {
    if (!def || def.timing === 'instant') return null;
    return fields(def).find((p) => !TIME_KEYS.has(p.key) && (p.type === 'int' || p.type === 'float')) || null;
  }
  function supportsTarget(def) {
    return !!def && (fields(def).some((p) => p.key === 'target') || def.id === 'fx.shake');
  }
  function extraFields(def, used) {
    const p = primary(def), skip = new Set([...TIME_KEYS, ...(p ? [p.key] : []), ...(used || [])]);
    return fields(def).filter((f) => !skip.has(f.key));
  }
  function groupLabel(def) { return GROUP_ZH[def?.group] || def?.group || '特效'; }
  function isTimeKey(raw) {
    const t = String(raw == null ? '' : raw).trim();
    if (!t) return false;
    if (t === 'time' || t === '时间') return true;
    const row = MW.CommandLanguages?.LEX?.['时间'];
    return !!row && row.includes(t);
  }

  function splitTop(text, seps = ',，') {
    const out = []; let cur = '', quote = '', depth = 0, escaped = false;
    const s = String(text == null ? '' : text);
    for (const ch of s) {
      if (escaped) { cur += ch; escaped = false; continue; }
      if (quote) {
        if (ch === '\\' && quote === '"') escaped = true;
        else if (ch === quote) quote = '';
        cur += ch; continue;
      }
      if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
      if ('(（[【{'.includes(ch)) depth++;
      else if (')）]】}'.includes(ch)) depth--;
      if (depth === 0 && seps.includes(ch)) { out.push(cur.trim()); cur = ''; }
      else cur += ch;
    }
    if (cur.trim() || (s.length > 0 && seps.includes(s.trimEnd().slice(-1)))) out.push(cur.trim());
    return out;
  }
  function splitEq(token) {
    const s = String(token == null ? '' : token);
    let quote = '', depth = 0, escaped = false;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (escaped) { escaped = false; continue; }
      if (quote) {
        if (ch === '\\' && quote === '"') escaped = true;
        else if (ch === quote) quote = '';
        continue;
      }
      if (ch === '"' || ch === "'") { quote = ch; continue; }
      if ('(（[【{'.includes(ch)) depth++;
      else if (')）]】}'.includes(ch)) depth--;
      else if ((ch === '=' || ch === '＝') && depth === 0) return [s.slice(0, i).trim(), s.slice(i + 1).trim()];
    }
    return null;
  }
  function decodeVal(raw) {
    const t = String(raw == null ? '' : raw).trim();
    if (t.length >= 2 && t[0] === '"' && t.at(-1) === '"') {
      try { return JSON.parse(t); } catch { return t.slice(1, -1); }
    }
    if (t.length >= 2 && t[0] === "'" && t.at(-1) === "'") return t.slice(1, -1);
    return t;
  }
  function quoteVal(v) {
    const s = String(v == null ? '' : v);
    return /[,，"'=<>]|^\s|\s$/.test(s) ? JSON.stringify(s) : s;
  }
  function parseTuple(token) {
    const t = String(token == null ? '' : token).trim();
    if (!/^[（(][\s\S]*[）)]$/.test(t)) return null;
    const inner = t.slice(1, -1);
    return splitTop(inner, ',，').map(decodeVal);
  }
  function formatTuple(vals) { return '(' + vals.join(',') + ')'; }
  function num(v) { const n = Number(v); return Number.isFinite(n) ? n : null; }
  function fmtNum(raw) {
    const s = String(raw).trim(); const n = Number(s);
    if (!Number.isFinite(n)) return s;
    return Number.isInteger(n) && !/[.eE]/.test(s) ? String(n) : String(n);
  }
  function fieldByKey(def, key) {
    const k = String(key || '').trim();
    if (!k) return null;
    const hit = fields(def).find((f) => f.key === k || f.name === k);
    if (hit) return hit;
    if (k === 'target' && supportsTarget(def)) return { key: 'target', name: '目标', type: 'target', options: [] };
    return null;
  }

  /** 解析参数体：只接受命名参数 `键=值` / `键=(起始,结束)`。 */
  function parseEntries(def, body) {
    const entries = [], tokens = splitTop(body, ',，').map((t) => t.trim()).filter(Boolean);
    let error = '', timeSeen = false, valueSeen = false;
    const timing = def?.timing || 'timed', prim = primary(def);
    const used = new Set();
    for (const tok of tokens) {
      if (tok.startsWith('(') || tok.startsWith('（')) {
        entries.push({ kind: 'raw', token: tok });
        error ||= '参数要写成 键=值 或 键=(起始,结束)，不能写裸元组';
        continue;
      }
      const eq = splitEq(tok);
      if (!eq) {
        entries.push({ kind: 'raw', token: tok });
        error ||= '参数要写成 键=值';
        continue;
      }
      const keyRaw = eq[0].trim(), valRaw = eq[1].trim();
      if (isTimeKey(keyRaw)) {
        if (timing !== 'timed') { entries.push({ kind: 'raw', token: tok }); error ||= '这个动作没有时间参数'; continue; }
        if (valRaw === '') { entries.push({ kind: 'partial', key: 'time', token: tok }); continue; }
        const tuple = parseTuple(valRaw);
        if (!tuple || tuple.length !== 2 || tuple.some((v) => !Number.isFinite(Number(v)))) {
          entries.push({ kind: 'raw', token: tok }); error ||= '时间要写 时间=(开始,结束)'; continue;
        }
        if (Number(tuple[1]) < Number(tuple[0])) { entries.push({ kind: 'raw', token: tok }); error ||= '结束时间不能早于开始时间'; continue; }
        if (timeSeen) error ||= '时间重复';
        entries.push({ kind: 'time', key: 'time', vals: tuple });
        timeSeen = true; continue;
      }
      const field = fieldByKey(def, keyRaw);
      if (!field) { entries.push({ kind: 'raw', token: tok }); error ||= '未知参数 ' + keyRaw; continue; }
      if (valRaw === '') { entries.push({ kind: 'partial', key: field.key, field, token: tok }); continue; }
      if (valRaw.startsWith('(') || valRaw.startsWith('（')) {
        const tuple = parseTuple(valRaw);
        if (!tuple || !tuple.length || tuple.length > 2) { entries.push({ kind: 'raw', token: tok }); error ||= '参数范围要写 (起始,结束)'; continue; }
        if (!['int', 'float', 'coords'].includes(field.type)) { entries.push({ kind: 'raw', token: tok }); error ||= '该参数不能写 (起始,结束) 范围'; continue; }
        if (field.type === 'coords' && tuple.length !== 2) { entries.push({ kind: 'raw', token: tok }); error ||= '位置要写 位置=(x,y)'; continue; }
        if (tuple.some((v) => !Number.isFinite(Number(v)))) { entries.push({ kind: 'raw', token: tok }); error ||= '参数范围必须是数字'; continue; }
        if (field.key === prim?.key) {
          entries.push({ kind: 'value', key: field.key, vals: tuple, field }); valueSeen = true;
        } else {
          entries.push({ kind: 'namedTuple', key: field.key, vals: tuple, field });
        }
        used.add(field.key); continue;
      }
      const value = decodeVal(valRaw);
      if (field.key === prim?.key && !valueSeen) {
        entries.push({ kind: 'value', key: field.key, vals: [value], scalar: true, field }); valueSeen = true;
      } else {
        entries.push({ kind: 'named', key: field.key, value, field });
      }
      used.add(field.key);
    }
    if (timing === 'timed' && !timeSeen && !error) error = '缺少 时间=(开始,结束)';
    let time = null, value = null;
    for (const e of entries) {
      if (e.kind === 'time' && !time) time = e;
      if (e.kind === 'value' && !value) value = e;
    }
    return { entries, time, value, extras: entries.filter((e) => !['time', 'value'].includes(e.kind)), error, used, timeSeen, valueSeen, timing, prim };
  }

  function parseBody(def, body) {
    const r = parseEntries(def, body);
    const extras = r.extras.map((e) => {
      if (e.kind === 'bare') return e.value;
      if (e.kind === 'named') return e.key + '=' + e.value;
      if (e.kind === 'namedTuple') return e.key + '=' + formatTuple(e.vals);
      if (e.kind === 'partial') return e.key + '=';
      return e.token || '';
    });
    return { time: r.time ? r.time.vals : null, value: r.value ? r.value.vals : null, extras, error: r.error, entries: r.entries };
  }

  // 给 Tab 补全判断当前位置：time / value / extra / extra_value / typing
  function bodyState(def, body) {
    if (!def) return { stage: 'none' };
    const S = MW.ShowSyntax;
    const raw = String(body == null ? '' : body), trim = raw.trim();
    const timing = def.timing || 'timed', prim = primary(def);
    const tokens = S.splitTop(raw, ',，').map((t) => t.trim());
    const endedComma = /[,，]\s*$/.test(raw);
    if (endedComma && tokens.length && tokens[tokens.length - 1] === '') tokens.pop();
    if (!trim) {
      if (timing === 'timed') return { stage: 'time', def };
      if (prim) return { stage: 'value', def };
      return { stage: 'extra', def, used: [], endedComma: false };
    }
    const last = tokens.at(-1) || '';
    if (last) {
      const eq = S.splitEq(last);
      if (eq) {
        const keyRaw = eq[0].trim(), valRaw = eq[1].trim();
        if (valRaw.startsWith('(') || valRaw.startsWith('（')) {
          if (!S.parseTuple(valRaw)) return { stage: 'typing', def };
        } else if (valRaw === '') {
          if (S.isTimeKey(keyRaw) || (prim && (keyRaw === prim.key || keyRaw === prim.name))) return { stage: 'typing', def };
          const field = fieldByKey(def, keyRaw);
          return { stage: 'extra_value', key: field?.key || keyRaw, def };
        }
      } else if ((last.startsWith('(') || last.startsWith('（')) && !S.parseTuple(last)) return { stage: 'typing', def };
    }
    const parsed = parseEntries(def, tokens.join(','));
    if (parsed.error && !parsed.time && !parsed.value && !parsed.extras.length) return { stage: 'typing', def };
    const used = [...parsed.used];
    if (timing === 'timed' && !parsed.timeSeen) {
      if (!parsed.valueSeen && !parsed.extras.length) return { stage: 'time', def };
    }
    if (prim && timing !== 'instant' && !parsed.valueSeen) {
      if (timing === 'persist' && parsed.entries.length === 0) return { stage: 'value', def };
      if (timing === 'timed' && parsed.timeSeen && parsed.extras.length === 0) return { stage: 'value', def };
    }
    if (endedComma && prim && timing !== 'instant' && parsed.timeSeen && !parsed.valueSeen && parsed.extras.length === 0) {
      return { stage: 'value', def };
    }
    return { stage: 'extra', def, used, endedComma };
  }

  /** 解析内部演出模板行：<compose>:name=...,time=(0,帧数),data={...}。 */
  function composeInfo(line) {
    const t = String(line == null ? '' : line).trim();
    if (!t.startsWith('<compose>:')) return null;
    let name = '', frames = 0, data = null;
    for (const tok of splitTop(t.slice(10), ',，')) {
      if (!tok) continue;
      const eq = splitEq(tok);
      if (!eq) return null;
      const key = eq[0].trim(), raw = eq[1].trim();
      if (key === 'name') name = decodeVal(raw);
      else if (key === 'time' || key === '时间') {
        const tup = parseTuple(raw);
        if (!tup || tup.length !== 2) return null;
        const a = Number(tup[0]), b = Number(tup[1]);
        if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
        frames = Math.max(0, Math.round(b - a));
      } else if (key === 'data') data = raw;
      else return null;
    }
    return data == null ? null : { name, frames, data };
  }

  // 解析内部新语法行：<fx:动作=目标>:参数体
  function parseInternalLine(line) {
    const s = String(line == null ? '' : line).trim();
    const m = /^<fx:([A-Za-z0-9_]+\.[A-Za-z0-9_.-]+)(?:[=＝]([^<>]*))?>:(.*)$/u.exec(s);
    if (!m) return null;
    const def = find(m[1]);
    if (!def) return null;
    return { def, action: m[1], target: m[2] || '', body: m[3] || '', raw: s };
  }
  function resolveActionToken(token, lang) {
    const raw = String(token == null ? '' : token).trim();
    if (!raw) return null;
    const byId = find(raw);
    if (byId) return byId;
    for (const def of effects()) {
      if (raw === def.name || raw === displayName(def, lang)) return def;
    }
    return null;
  }
  function displayName(def, lang) {
    const L = MW.CommandLanguages;
    const base = L?.label ? L.label(def.name, lang) : def.name;
    const dups = effects().filter((e) => e.name === def.name);
    if (dups.length <= 1) return base;
    const suffix = L?.label ? L.label(groupLabel(def), lang) : groupLabel(def);
    return base + '·' + suffix;
  }
  function internalLine(def, target, body) {
    return `<fx:${def.id}${target ? '=' + target : ''}>:${body}`;
  }

  MW.ShowSyntax = {
    TIME_KEYS, effects, find, fields, timeParam, primary, supportsTarget, extraFields,
    splitTop, splitEq, decodeVal, quoteVal, parseTuple, formatTuple, num, fmtNum,
    parseEntries, parseBody, bodyState, parseInternalLine, composeInfo, resolveActionToken, displayName, internalLine, groupLabel,
    isTimeKey, fieldByKey, timeParamValue: timeParam,
  };
})(window.MW);
