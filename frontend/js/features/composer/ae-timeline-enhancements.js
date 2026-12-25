/* Layer: feature (composer)
 * Responsibility: AE 时间轴高级操作纯逻辑与对话框集合：
 *                 - 时间显示格式（秒 / 时间码 / 帧号）
 *                 - 工作区范围（doc.extra.workArea = { in, out }）读写与裁剪
 *                 - 时间伸缩（同步缩放 layer.keys / flipKeys / PropTracks / 视频·音频 rate）
 *                 - 反向关键帧 / 定格当前帧 / 批量缓动 / 清除关键帧
 *                 - 画布对齐与适配（左/中/右/顶/中/底/适配画布）
 * Depends on: 注入的 E (SceneEngine) / PT (PropTracks) / clamp / esc
 * Exposes: MW.Features.Composer.createAeTimelineOps(ctx)
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Composer = MW.Features.Composer || {};

  function createAeTimelineOps(ctx = {}) {
    const E = ctx.E || MW.SceneEngine;
    const PT = ctx.PT || MW.Features?.Scene?.PropTracks;
    const clamp = ctx.clamp || ((n, lo, hi) => Math.max(lo, Math.min(hi, n)));
    const esc = ctx.esc || ((s) => String(s == null ? '' : s));

    function formatTime(frame, fps, fmt) {
      const f = Math.max(0, Math.round(frame || 0));
      const rate = Math.max(1, Math.round(fps || 30));
      if (fmt === 'frame') return `${f}f`;
      if (fmt === 'tc') {
        const totalSec = Math.floor(f / rate);
        const ff = f % rate;
        const ss = totalSec % 60;
        const mm = Math.floor(totalSec / 60);
        return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}:${String(ff).padStart(2, '0')}`;
      }
      return `${(f / rate).toFixed(2)}s`;
    }

    function getWorkArea(doc) {
      const wa = doc?.extra?.workArea;
      if (!wa || !Number.isFinite(+wa.in) || !Number.isFinite(+wa.out)) return null;
      const a = clamp(Math.round(+wa.in), 0, Math.max(0, (doc.n || 1) - 1));
      const b = clamp(Math.round(+wa.out), a + 1, Math.max(1, doc.n || 1));
      return { in: a, out: b };
    }

    function setWorkArea(doc, a, b) {
      if (!doc) return null;
      doc.extra = doc.extra || {};
      if (a == null || b == null) {
        delete doc.extra.workArea;
        return null;
      }
      const n = Math.max(1, doc.n || 1);
      const lo = clamp(Math.round(a), 0, n - 1);
      const hi = clamp(Math.round(b), lo + 1, n);
      if (lo === 0 && hi === n) {
        delete doc.extra.workArea;
        return null;
      }
      doc.extra.workArea = { in: lo, out: hi };
      return doc.extra.workArea;
    }

    function reverseKeys(layer) {
      if (!layer) return 0;
      const lo = layer.a || 0;
      const hi = Math.max(lo, (layer.b || lo + 1) - 1);
      let count = 0;
      if (Array.isArray(layer.keys) && layer.keys.length > 1) {
        layer.keys = layer.keys.map((k) => ({ ...k, t: clamp(lo + hi - k.t, lo, hi) })).sort((a, b) => a.t - b.t);
        count += layer.keys.length;
      }
      if (Array.isArray(layer.flipKeys) && layer.flipKeys.length > 1) {
        layer.flipKeys = layer.flipKeys.map((k) => ({ ...k, t: clamp(lo + hi - k.t, lo, hi) })).sort((a, b) => a.t - b.t);
        count += layer.flipKeys.length;
      }
      if (PT?.retime) {
        PT.retime(layer, (t) => clamp(lo + hi - t, lo, hi));
        PT.eachTrack(layer, (tr) => { count += tr.keys.length; });
      }
      return count;
    }

    function batchEase(layer, easeName) {
      if (!layer || !easeName) return 0;
      let count = 0;
      for (const k of layer.keys || []) { k.e = easeName; count++; }
      if (PT?.eachTrack) {
        PT.eachTrack(layer, (tr) => { for (const k of tr.keys || []) { k.e = easeName; count++; } });
      }
      return count;
    }

    function freezeFrame(layer, at) {
      if (!layer) return false;
      const t = clamp(Math.round(at), layer.a || 0, Math.max(layer.a || 0, (layer.b || 1) - 1));
      const p = E.pose(layer, t);
      if (PT) {
        for (const prop of ['x', 'y', 's', 'r', 'o']) {
          if (PT.has(layer, prop, null)) {
            PT.remove(layer, prop, null);
          }
        }
        if (layer.extra?.animTracks?.params) {
          for (const key of Object.keys(layer.extra.animTracks.params)) {
            const val = p.v?.[key];
            PT.remove(layer, null, key);
            if (val != null) { layer.p = layer.p || {}; layer.p[key] = String(Math.round(val * 1000) / 1000); }
          }
        }
      }
      const key = { ...E.numKey(t, p.x, p.y, p.s, p.r, p.o, '保持') };
      if (p.v && Object.keys(p.v).length) key.v = { ...p.v };
      layer.keys = [key];
      return true;
    }

    function clearKeys(layer, at) {
      if (!layer) return false;
      const t = clamp(Math.round(at), layer.a || 0, Math.max(layer.a || 0, (layer.b || 1) - 1));
      const p = E.pose(layer, t);
      if (PT) {
        for (const prop of ['x', 'y', 's', 'r', 'o']) PT.remove(layer, prop, null);
        if (layer.extra?.animTracks?.params) {
          for (const key of Object.keys(layer.extra.animTracks.params)) {
            const val = p.v?.[key];
            PT.remove(layer, null, key);
            if (val != null) { layer.p = layer.p || {}; layer.p[key] = String(Math.round(val * 1000) / 1000); }
          }
        }
      }
      layer.keys = [E.numKey(t, p.x, p.y, p.s, p.r, p.o, '平滑')];
      return true;
    }

    function stretchLayer(doc, layer, pct, anchorFrame) {
      if (!doc || !layer) return false;
      const factor = clamp((Number(pct) || 100) / 100, 0.1, 10);
      const oldA = layer.a || 0;
      const oldB = Math.max(oldA + 1, layer.b || doc.n);
      const anchor = anchorFrame == null ? oldA : clamp(Math.round(anchorFrame), oldA, oldB);
      const map = (t) => clamp(Math.round(anchor + (t - anchor) * factor), 0, doc.n);
      const newA = clamp(map(oldA), 0, doc.n - 1);
      const newB = clamp(Math.max(newA + 1, map(oldB)), newA + 1, doc.n);
      const mapKey = (t) => clamp(Math.round(anchor + (t - anchor) * factor), newA, newB - 1);

      if (Array.isArray(layer.keys) && layer.keys.length) {
        const nextKeys = [];
        for (const k of layer.keys) {
          const nt = mapKey(k.t);
          const dup = nextKeys.find((x) => x.t === nt);
          if (dup) Object.assign(dup, k, { t: nt });
          else nextKeys.push({ ...k, t: nt });
        }
        nextKeys.sort((a, b) => a.t - b.t);
        layer.keys = nextKeys;
      }
      if (Array.isArray(layer.flipKeys) && layer.flipKeys.length) {
        const nextF = [];
        for (const k of layer.flipKeys) {
          const nt = mapKey(k.t);
          const dup = nextF.find((x) => x.t === nt);
          if (dup) Object.assign(dup, k, { t: nt });
          else nextF.push({ ...k, t: nt });
        }
        nextF.sort((a, b) => a.t - b.t);
        layer.flipKeys = nextF;
      }
      if (PT?.retime) PT.retime(layer, mapKey);
      if (['视频', '音效'].includes(layer.type) && layer.p) {
        const curRate = Number(layer.p.rate) || 1;
        layer.p.rate = String(clamp(Math.round((curRate / factor) * 100) / 100, 0.25, 4));
      }
      layer.a = newA;
      layer.b = newB;
      return true;
    }

    function openStretchDialog(doc, layer, head, onApply) {
      const D = MW.Dialogs;
      if (!doc || !layer || !D?.open) return;
      const curDur = Math.max(1, layer.b - layer.a);
      D.open({
        title: `时间伸缩 · ${layer.name}`,
        size: 'narrow',
        sub: `当前区间：第 ${layer.a}–${layer.b} 帧（${curDur} 帧 / ${(curDur / Math.max(1, doc.fps)).toFixed(2)} 秒）`,
        body: `<label class="field">伸缩比例（% · 50%=2倍速，200%=慢放一半）<input class="input" id="cmStrPct" type="number" min="10" max="1000" step="5" value="100"></label>
          <div class="cm-str-presets">
            <button type="button" class="btn small" data-pct="50">50% 快2×</button>
            <button type="button" class="btn small" data-pct="75">75%</button>
            <button type="button" class="btn small" data-pct="150">150%</button>
            <button type="button" class="btn small" data-pct="200">200% 慢2×</button>
          </div>
          <label class="field">固定锚点<select class="input" id="cmStrAnchor">
            <option value="${layer.a}">图层入点（第 ${layer.a} 帧）</option>
            <option value="${clamp(head, layer.a, layer.b)}">当前播放头（第 ${clamp(head, layer.a, layer.b)} 帧）</option>
            <option value="${layer.b}">图层出点（第 ${layer.b} 帧）</option>
          </select></label>
          <p class="cm-set-note">同步缩放关键帧与逐属性轨道；视频/音效会自动反比调整播放倍速。</p>`,
        footer: `<button type="button" class="btn ghost" data-close>取消</button><div class="right"><button type="button" class="btn primary" id="cmStrApply">应用</button></div>`,
        mount(box) {
          const inp = box.querySelector('#cmStrPct');
          box.querySelectorAll('[data-pct]').forEach((b) => { b.onclick = () => { inp.value = b.dataset.pct; }; });
          box.querySelector('#cmStrApply').onclick = () => {
            const pct = clamp(Number(inp.value) || 100, 10, 1000);
            const anchor = Number(box.querySelector('#cmStrAnchor').value);
            D.close();
            if (onApply) onApply(pct, anchor);
          };
        },
      });
    }

    function alignPatch(dir, box, pose) {
      const w = box?.w || 0, h = box?.h || 0;
      const x = pose?.x ?? 960, y = pose?.y ?? 540;
      if (dir === 'left') return { x: Math.round(w / 2) };
      if (dir === 'cx') return { x: 960 };
      if (dir === 'right') return { x: Math.round(1920 - w / 2) };
      if (dir === 'top') return { y: Math.round(h / 2) };
      if (dir === 'cy') return { y: 540 };
      if (dir === 'bottom') return { y: Math.round(1080 - h / 2) };
      if (dir === 'fit') {
        if (w > 0 && h > 0) {
          const curS = Math.max(1, pose?.s || 100);
          const unW = w / (curS / 100), unH = h / (curS / 100);
          const ns = Math.round(Math.min(1920 / unW, 1080 / unH) * 100);
          return { x: 960, y: 540, s: clamp(ns, 1, 1000) };
        }
        return { x: 960, y: 540, s: 100 };
      }
      return null;
    }

    return { formatTime, getWorkArea, setWorkArea, reverseKeys, batchEase, freezeFrame, clearKeys, stretchLayer, openStretchDialog, alignPatch };
  }

  MW.Features.Composer.createAeTimelineOps = createAeTimelineOps;
})();
