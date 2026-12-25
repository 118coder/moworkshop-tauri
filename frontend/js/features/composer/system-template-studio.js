/* Layer: feature (composer)
 * Responsibility: 系统交互模板独立编辑/配置台（全屏弹窗 + 实时预览区）：
 *                 - 左侧参数表单（数值可拖拽/算式、枚举、角色、颜色、附加指令、将写入指令预览）。
 *                 - 右侧实时预览：互动模板复用 InteractivePreview（同内核座位公式），
 *                   画面类系统模板用 SceneEngine 渲染真实合成，声音类模板用参数驱动波形示意。
 *                 - 参数改动原地更新系统容器（可撤销锚点由 ctx.beginEdit 控制），关闭回到容器设置。
 * Depends on: 注入的 esc / icon / clamp / SP / E / Scrub / beginEdit / change / markDirty / write / onClose / toast
 * Exposes: MW.Features.Composer.createSystemStudio(ctx) -> { open, close, isOpen, refresh }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Composer = MW.Features.Composer || {};

  function createSystemStudio(ctx = {}) {
    const esc = ctx.esc || ((s) => String(s == null ? '' : s));
    const icon = ctx.icon || (() => '');
    const clamp = ctx.clamp || ((n, lo, hi) => Math.max(lo, Math.min(hi, n)));
    const SP = ctx.SP || (() => MW.SystemPanels);
    const E = ctx.E || MW.SceneEngine;
    const Scrub = ctx.Scrub || MW.Features?.Composer?.ScrubNumber;
    const beginEdit = ctx.beginEdit || (() => {});
    const change = ctx.change || ((fn) => fn());
    const markDirty = ctx.markDirty || (() => {});
    const write = ctx.write || (async () => {});
    const onClose = ctx.onClose || (() => {});
    const toast = ctx.toast || ((m, k) => MW.toast?.(m, k));

    let overlay = null;
    let cur = null;
    let panel = null;
    let live = null;
    let raf = 0;
    let soundRaf = 0;
    let previewKind = '';
    let previewSpeaker = 0;
    let lineGen = 0;
    let scrubEl = null;
    let effectDoc = null;
    let effectFrame = 0;
    let lastDraw = 0;
    let writing = false;

    const optionsHTML = (list, value) => (list || []).map((item) => {
      const [v, label] = Array.isArray(item) ? item : [item, item];
      return `<option value="${esc(v)}"${String(v) === String(value) ? ' selected' : ''}>${esc(label)}</option>`;
    }).join('');

    const charOptions = () => (MW.S.summary?.characters || []).map((c) => [c.name, c.name]).filter((o, i, a) => a.findIndex((x) => x[0] === o[0]) === i);

    function groupLabel(group) {
      const meta = SP()?.groupOf(group);
      return meta?.name || group || '系统规则';
    }

    function fieldHTML(l, p) {
      const v = l.p[p.key];
      let input = '';
      if (p.type === 'enum') input = `<select data-ss="${esc(p.key)}">${optionsHTML(p.options, v)}</select>`;
      else if (p.type === 'characters') input = `<select data-ss="${esc(p.key)}">${optionsHTML([['', '（自动：第一个开口的角色）'], ...charOptions()], v)}</select>`;
      else if (p.type === 'color') input = `<input type="color" data-ss="${esc(p.key)}" value="${esc(v || '#000000')}">`;
      else if (p.type === 'text') input = `<input type="text" data-ss="${esc(p.key)}" value="${esc(v)}">`;
      else {
        const precision = (p.step ?? 1) && String(p.step ?? 1).includes('.') ? String(p.step).split('.')[1].length : 0;
        input = `<input type="text" inputmode="decimal" data-scrub data-ss="${esc(p.key)}" data-step="${p.step ?? 1}" data-precision="${precision}" min="${p.min ?? ''}" max="${p.max ?? ''}" step="${p.step ?? 1}" value="${esc(v)}">`;
      }
      const wide = p.type === 'characters' || String(p.doc || '').length > 16 ? ' wide' : '';
      return `<label class="cm-ss-field${wide}" title="${esc(p.doc || '')}"><span>${esc(p.name)}${p.unit ? ` <small>${esc(p.unit)}</small>` : ''}${p.doc ? '<em class="cm-ss-help" aria-hidden="true">?</em>' : ''}</span>${input}</label>`;
    }

    function marksHTML(l) {
      const changed = SP()?.changedKeys(panel, l.p) || [];
      const ex = String(l.extra || '').trim();
      return {
        text: (changed.length ? `已调整 ${changed.length} 项：${changed.map((k) => panel.params.find((p) => p.key === k)?.name || k).join('、')}` : '系统默认值') + (ex ? '（另含自定义附加）' : ''),
        adjusted: changed.length > 0 || !!ex,
      };
    }

    function mount() {
      if (overlay) return;
      overlay = document.createElement('div');
      overlay.id = 'cmSysStudio';
      overlay.className = 'cm-ss-backdrop';
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-modal', 'true');
      overlay.innerHTML = '<div class="cm-ss-dialog" role="document"></div>';
      document.body.appendChild(overlay);
      if (Scrub) {
        Scrub.bind(overlay, {
          begin(el) {
            scrubEl = el;
            beginEdit();
          },
          preview(el, value) {
            const key = el?.dataset?.ss;
            if (!key) return;
            applyValue(key, String(value), { fromScrub: true });
          },
          end(el) {
            scrubEl = el;
            setTimeout(() => { if (scrubEl === el) scrubEl = null; }, 0);
          },
          done() { scrubEl = null; },
        });
      }
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) { close(); return; }
        const seat = e.target.closest('[data-ss-seat]');
        if (seat) {
          const i = +seat.dataset.ssSeat;
          if (live && i >= 0 && i < 10) {
            previewSpeaker = i;
            try { live.jump(i); } catch (_) {}
            overlay.querySelectorAll('[data-ss-seat]').forEach((b) => b.setAttribute('aria-pressed', String(+b.dataset.ssSeat === previewSpeaker)));
          }
          return;
        }
        const act = e.target.closest('[data-ss-act]')?.dataset.ssAct;
        if (!act) return;
        if (act === 'close') close();
        else if (act === 'reset') resetParams();
        else if (act === 'write') doWrite();
        else if (act === 'copy') copyLine();
      });
      overlay.addEventListener('input', (e) => {
        const el = e.target;
        if (el.hasAttribute('data-ss-name')) {
          // 名称和附加指令只在 change（失焦/回车）时提交，确保撤销快照先于改动。
          const head = overlay.querySelector('.cm-ss-title b');
          const name = String(el.value || '').trim().slice(0, 54);
          if (head && name) head.textContent = name;
          return;
        }
      });
      overlay.addEventListener('change', (e) => {
        const el = e.target;
        if (!cur || !panel) return;
        if (el.hasAttribute('data-ss-name')) {
          const name = String(el.value || '').trim() || cur.name;
          el.value = name;
          if (cur.name !== name) change(() => { cur.name = name; });
          updateState();
          return;
        }
        if (el.hasAttribute('data-ss-extra')) {
          const val = String(el.value || '').trim();
          if ((cur.extra || '') !== val) change(() => { cur.extra = val; });
          updateState();
          return;
        }
        if (!el.dataset?.ss) return;
        if (el === scrubEl) { updateState(); return; }
        const key = el.dataset.ss;
        let raw = el.value;
        const def = panel.params.find((p) => p.key === key);
        if (def?.type === 'number') {
          raw = String(Scrub ? Scrub.parseNumber(el.value, el, Number(cur.p[key]) || 0) : clamp(+el.value || 0, def.min ?? -Infinity, def.max ?? Infinity));
          el.value = raw;
        }
        change(() => applyValue(key, raw));
      });
      window.addEventListener('keydown', onKey, true);
    }

    function onKey(e) {
      if (!overlay) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
      }
    }

    function render() {
      if (!overlay || !cur || !panel) return;
      const l = cur, p = l.panel, marks = marksHTML(l), spec = p.preview;
      const seats = spec ? (spec.host ? 2 : (spec.seats || 2)) : 0;
      const groupName = groupLabel(p.group);
      const box = overlay.querySelector('.cm-ss-dialog');
      box.innerHTML = `<header class="cm-ss-head">
          <div class="cm-ss-title"><b>${esc(p.name || '系统交互模板')}</b><small>${esc(groupName)} · ${p.params.length} 项参数</small></div>
          <p class="cm-ss-doc">${esc(p.doc || '')}</p>
          <span class="grow"></span>
          <button type="button" class="cm-ss-x" data-ss-act="close" aria-label="关闭">×</button>
        </header>
        <div class="cm-ss-body">
          <aside class="cm-ss-side">
            <section class="cm-ss-sec">
              <div class="cm-ss-sec-head"><h4>基本信息</h4><span class="grow"></span><span class="cm-ss-state" data-ss-state></span></div>
              <label class="cm-ss-field"><span>名称</span><input data-ss-name maxlength="54" value="${esc(l.name)}"></label>
            </section>
            <section class="cm-ss-sec">
              <div class="cm-ss-sec-head"><h4>参数</h4><small>${p.params.length} 项</small></div>
              <div class="cm-ss-fields">${p.params.map((param) => fieldHTML(l, param)).join('') || '<p class="cm-ss-note">此模板没有可调参数。</p>'}</div>
            </section>
            ${p.extra ? `<section class="cm-ss-sec">
              <div class="cm-ss-sec-head"><h4>自定义附加指令</h4><small>可选</small></div>
              <label class="cm-ss-field"><span>附加参数</span><input data-ss-extra value="${esc(l.extra || '')}" placeholder="例如 key=值，多个用逗号分隔" title="原样跟在系统指令后面；和系统自带参数同名时以系统参数为准"></label>
              <p class="cm-ss-note">系统参数优先，同名的附加项会被忽略；「还原默认」不会清掉这里。</p>
            </section>` : ''}
            <section class="cm-ss-sec cm-ss-out">
              <div class="cm-ss-sec-head"><h4>将写入的指令</h4><span class="grow"></span><button type="button" data-ss-act="copy" title="复制将写入的指令">${icon('copy')}复制</button></div>
              <code class="cm-ss-line" data-ss-line></code>
              <p class="cm-ss-note" data-ss-note></p>
            </section>
          </aside>
          <section class="cm-ss-stage">
            <div class="cm-ss-stage-head"><b>实时预览</b><span class="cm-ss-kind" data-ss-kind></span><span class="grow"></span><small data-ss-preview-meta></small></div>
            <div class="cm-ss-canvas-wrap"><canvas data-ss-canvas width="1920" height="1080" aria-label="${esc(p.name || '系统模板')}实时预览"></canvas></div>
            ${spec ? `<div class="cm-ss-speakers" role="group" aria-label="预览里让谁说话">${Array.from({ length: seats }, (_, i) => `<button type="button" data-ss-seat="${i}" aria-pressed="${i === previewSpeaker}" title="看${spec.host ? (i === 0 ? '主角' : '来客') : '座位 ' + (i + 1)}说话时的样子">${i + 1}</button>`).join('')}</div>` : ''}
            <p class="cm-ss-hint" data-ss-hint></p>
          </section>
        </div>
        <footer class="cm-ss-foot">
          <button type="button" data-ss-act="reset" class="cm-ss-reset">${icon('refresh')}还原默认</button>
          <span class="grow"></span>
          <button type="button" data-ss-act="close">关闭</button>
          <button type="button" class="primary" data-ss-act="write" data-ss-write></button>
        </footer>`;
      overlay.querySelector('[data-ss-state]').textContent = marks.text;
      overlay.querySelector('[data-ss-state]').classList.toggle('adjusted', marks.adjusted);
      updateState();
      startPreview();
    }

    function syncField(key) {
      if (!overlay || !cur) return;
      const el = overlay.querySelector(`[data-ss="${key}"]`);
      if (!el || document.activeElement === el || el.classList.contains('is-scrubbing')) return;
      const val = cur.p[key];
      if (el.type === 'checkbox') el.checked = !!val;
      else el.value = val == null ? '' : String(val);
    }

    function syncAllFields() {
      if (!overlay || !cur || !panel) return;
      for (const p of panel.params) syncField(p.key);
    }

    function applyValue(key, raw, opts = {}) {
      if (!cur || !panel) return;
      const def = panel.params.find((p) => p.key === key);
      if (!def) return;
      let value = String(raw);
      if (def.type === 'number') {
        const n = clamp(Number(raw), def.min ?? -Infinity, def.max ?? Infinity);
        value = String(Number.isFinite(n) ? n : 0);
      }
      const prev = { ...cur.p };
      cur.p[key] = value;
      let casc = null;
      try { casc = panel.cascade?.(cur.p, key, prev) || null; } catch (_) { casc = null; }
      if (casc) for (const [k, v] of Object.entries(casc)) { cur.p[k] = String(v); syncField(k); }
      if (!opts.fromScrub) syncField(key);
      if (opts.fromScrub) {
        const el = overlay?.querySelector(`[data-ss="${key}"]`);
        if (el && el.value !== value) el.value = value;
      }
      markDirty();
      updateState();
      drawPreviewNow();
    }

    function resetParams() {
      if (!cur || !panel) return;
      change(() => { cur.p = SP().defaultsOf(panel, cur.p); });
      syncAllFields();
      updateState();
      drawPreviewNow();
      toast('已恢复系统预设值', 'ok', 1600);
    }

    async function copyLine() {
      if (!cur || !panel) return;
      try {
        const line = await panel.lineOf(cur.p, cur.extra || '');
        const text = MW.CommandZh?.show ? MW.CommandZh.show(line) : line;
        if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
        else throw Error('当前环境不支持剪贴板');
        toast('已复制指令，可粘贴到剧本行', 'ok', 1600);
      } catch (err) {
        toast('复制失败：' + (err?.message || err), 'warn', 2600);
      }
    }

    async function doWrite() {
      if (!cur || writing) return;
      const btn = overlay?.querySelector('[data-ss-write]');
      writing = true;
      if (btn) btn.disabled = true;
      try {
        await write(cur);
        if (cur) updateState();
      } catch (err) {
        toast(err?.message || String(err), 'warn', 2800);
      } finally {
        writing = false;
        const b = overlay?.querySelector('[data-ss-write]');
        if (b) b.disabled = false;
      }
    }

    function updateState() {
      if (!overlay || !cur || !panel) return;
      const l = cur;
      const marks = marksHTML(l);
      const st = overlay.querySelector('[data-ss-state]');
      if (st) { st.textContent = marks.text; st.classList.toggle('adjusted', marks.adjusted); }
      const reset = overlay.querySelector('.cm-ss-reset');
      if (reset) reset.toggleAttribute('disabled', !(SP()?.changedKeys(panel, l.p)?.length));
      const writeBtn = overlay.querySelector('[data-ss-write]');
      if (writeBtn) writeBtn.textContent = l.line ? `写回第 ${l.line} 行` : '写入剧本';
      const note = overlay.querySelector('[data-ss-note]');
      if (note) note.textContent = l.line ? `绑定第 ${l.line} 行，写入会原地替换这一行。` : '写入位置：剧本当前选中行之后。系统容器不占时间轴，也不随模板保存。';
      const gen = ++lineGen;
      const code = overlay.querySelector('[data-ss-line]');
      Promise.resolve().then(() => panel.lineOf(l.p, l.extra || '')).then((line) => {
        if (gen === lineGen && code?.isConnected) code.textContent = MW.CommandZh?.show ? MW.CommandZh.show(line) : line;
      }).catch(() => {});
    }

    /* ---------- 实时预览 ---------- */
    function stopPreview() {
      if (live) { try { live.stop(); } catch (_) {} live = null; }
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      if (soundRaf) { cancelAnimationFrame(soundRaf); soundRaf = 0; }
      previewKind = '';
      effectDoc = null;
    }

    function setMeta(text) {
      const el = overlay?.querySelector('[data-ss-preview-meta]');
      if (el) el.textContent = text || '';
    }

    function setKind(text) {
      const el = overlay?.querySelector('[data-ss-kind]');
      if (el) el.textContent = text || '';
    }

    function setHint(text) {
      const el = overlay?.querySelector('[data-ss-hint]');
      if (el) el.textContent = text || '';
    }

    function startPreview() {
      stopPreview();
      const cv = overlay?.querySelector('[data-ss-canvas]');
      if (!cv || !cur || !panel) return;
      if (panel.preview && MW.InteractivePreview) {
        previewKind = 'interactive';
        cv.width = 1920; cv.height = 1080;
        live = MW.InteractivePreview.create(cv, panel.preview);
        live.set(cur.p);
        live.start();
        if (previewSpeaker) { try { live.jump(previewSpeaker); } catch (_) {} }
        setKind('互动座位');
        setMeta('按内核同一套座位/弱化公式实时渲染');
        setHint('参数改动立即映射到预览；上方数字按钮切换当前说话座位。');
        return;
      }
      if (panel.effectId && E) {
        previewKind = 'effect';
        cv.width = 1920; cv.height = 1080;
        effectDoc = buildEffectDoc();
        setKind('画面效果');
        setMeta('SceneEngine 真实合成预览');
        setHint('预览用示例街景叠加当前效果参数，所见即演出台与导出结果。');
        drawEffect(0);
        startEffectLoop(cv);
        return;
      }
      if (panel.group === 'sound') {
        previewKind = 'sound';
        cv.width = 960; cv.height = 540;
        setKind('声音示意');
        setMeta('参数驱动的实时波形预览');
        setHint('示意预览会随强度、音高、回声、节奏等参数实时变化；实际录音仍以剧本结果为准。');
        startSoundLoop(cv);
        return;
      }
      previewKind = 'none';
      setKind('无预览');
      setMeta('');
      setHint('此系统模板为规则设置，暂无画面预览。');
      drawPlaceholder(cv);
    }

    function buildEffectDoc() {
      const mk = (o) => Object.assign({
        id: 0, uid: E.newId ? E.newId('layer') : 'ss-layer', parent: 0, type: '', name: '', src: '', fx: '', target: 0,
        off: false, hidden: false, lock: false, flip: false, flipY: false, flipKeys: [], blend: '正常',
        a: 0, b: 60, p: {}, keys: [E.numKey(0, 960, 540, 100, 0, 100, '平滑')], extra: {},
      }, o);
      return {
        schemaVersion: 2, version: 2, docId: 'sys-studio-preview', name: '系统模板预览', n: 60, fps: 30, layers: [
          mk({ id: 1, type: '场景', name: '示例背景', src: 'bg:street', a: 0, b: 60 }),
          mk({ id: 2, type: '效果', name: panel.name || '系统效果', fx: panel.effectId, target: 0, a: 0, b: 60, p: { ...cur.p } }),
        ],
      };
    }

    function drawEffect(t) {
      const cv = overlay?.querySelector('[data-ss-canvas]');
      if (!cv || !effectDoc || !cur) return;
      const fxLayer = effectDoc.layers[1];
      fxLayer.p = { ...cur.p };
      const g = cv.getContext('2d');
      try {
        E.render(g, effectDoc, t, false, '系统预览');
        cv.dataset.rendered = '1'; cv.dataset.error = '';
      } catch (err) {
        cv.dataset.error = String(err?.message || err || '预览失败');
        drawPlaceholder(cv, '预览不可用：' + (err?.message || err));
      }
    }

    function startEffectLoop(cv) {
      const START = performance.now();
      const frame = (now) => {
        if (!overlay || previewKind !== 'effect') return;
        raf = requestAnimationFrame(frame);
        if (now - lastDraw < 66) return;
        lastDraw = now;
        effectFrame = ((now - START) / 1000 * 30) % 60;
        drawEffect(effectFrame);
      };
      raf = requestAnimationFrame(frame);
    }

    function drawPlaceholder(cv, text) {
      if (!cv) return;
      const g = cv.getContext('2d');
      const w = cv.width, h = cv.height;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, w, h);
      g.fillStyle = '#14181d'; g.fillRect(0, 0, w, h);
      g.fillStyle = 'rgba(237,231,218,.72)';
      g.font = `600 ${Math.round(h / 18)}px "PingFang SC","Microsoft YaHei",sans-serif`;
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(text || (panel?.name || '系统模板'), w / 2, h / 2);
    }

    function startSoundLoop(cv) {
      const draw = () => {
        if (!overlay || previewKind !== 'sound' || !cur) return;
        soundRaf = requestAnimationFrame(draw);
        drawSound(cv, performance.now() / 1000);
      };
      drawSound(cv, 0);
      soundRaf = requestAnimationFrame(draw);
    }

    function drawSound(cv, sec) {
      const g = cv.getContext('2d');
      const W = cv.width, H = cv.height, p = cur.p || {};
      const isVoice = panel.id === 'sound.voice' || /voice/i.test(panel.id || '');
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, W, H);
      const grad = g.createLinearGradient(0, 0, 0, H);
      grad.addColorStop(0, '#1f2a37'); grad.addColorStop(1, '#0d1117');
      g.fillStyle = grad; g.fillRect(0, 0, W, H);
      g.fillStyle = 'rgba(237,231,218,.06)'; g.fillRect(0, H - 92, W, 92);
      g.textAlign = 'left'; g.textBaseline = 'middle';
      g.fillStyle = '#ffe08a';
      g.font = '600 30px "PingFang SC","Microsoft YaHei",sans-serif';
      g.fillText(isVoice ? `全局变声 · ${p.name || '默认'}` : `节奏音 · ${p.name || '哒哒哒'}`, 44, 52);
      g.fillStyle = 'rgba(237,231,218,.62)';
      g.font = '500 18px "PingFang SC","Microsoft YaHei",sans-serif';

      if (isVoice) {
        const mix = clamp(+p.mix || 0, 0, 100) / 100;
        const pitch = +p.pitch || 0;
        const echo = clamp(+p.echo || 0, 0, 90) / 100;
        const count = +p.count || 0;
        g.fillText(`强度 ${p.mix ?? 90}% · 音高 ${pitch > 0 ? '+' : ''}${pitch} · 回声 ${p.echo ?? 8}% · ${count ? `持续 ${count} 句` : '一直生效'}`, 44, 92);
        const cy = H * 0.54, bars = 56, gapW = (W - 88) / bars;
        const freq = 0.075 * (1 + pitch * 0.055);
        for (let layer = 3; layer >= 0; layer--) {
          const alpha = layer === 0 ? 0.92 : echo * 0.32 * (1 - layer * 0.22);
          if (alpha <= 0.01) continue;
          g.globalAlpha = alpha;
          g.fillStyle = layer === 0 ? '#4aa3d0' : '#7db4ff';
          for (let i = 0; i < bars; i++) {
            const x = 44 + i * gapW + layer * 5;
            const dist = Math.abs((i + 0.5) / bars - 0.5);
            const env = Math.max(0.08, Math.cos(dist * Math.PI));
            const wave = Math.abs(Math.sin(i * freq * 7 + sec * (2.2 + Math.abs(pitch) * 0.22) + layer * 0.5));
            const h = Math.max(4, env * wave * (18 + mix * 120));
            g.fillRect(x, cy - h, Math.max(2, gapW * 0.42), h * 2);
          }
        }
        g.globalAlpha = 1;
      } else {
        const every = Math.max(1, +p.every || 1), first = Math.max(1, +p.first || 1);
        const gap = clamp(+p.gap || 102, 45, 380), tone = +p.tone || 0, vol = clamp(+p.volume || 0, 0, 100) / 100;
        g.fillText(`每 ${every} 句一轮 · 从第 ${first} 句开始 · 间距 ${gap}ms · 音高 ${tone > 0 ? '+' : ''}${tone} · 音量 ${p.volume ?? 62}% · ${p.mode || '空白'}`, 44, 92);
        const cy = H * 0.56;
        g.strokeStyle = 'rgba(237,231,218,.16)'; g.lineWidth = 2;
        g.beginPath(); g.moveTo(44, cy); g.lineTo(W - 44, cy); g.stroke();
        const step = Math.max(26, (gap / 102) * 36);
        const pulse = (sec * 1000) % (gap * 2);
        const freqFactor = 1 + tone * 0.08;
        for (let x = 44, i = 0; x < W - 44; x += step, i++) {
          const phase = ((sec * 1000 + i * gap) % (gap * 2)) / (gap * 2);
          const hit = Math.max(0, 1 - Math.abs(phase - 0.5) * 4);
          const h = 10 + hit * vol * 130 * Math.max(0.4, Math.sin(i * 1.9 * freqFactor + sec * 6) ** 2 + 0.35);
          g.fillStyle = hit > 0.55 ? '#ffe08a' : '#4aa3d0';
          g.globalAlpha = 0.4 + hit * 0.6;
          g.fillRect(x, cy - h / 2, Math.max(8, step * 0.38), h);
          if ((i % Math.max(1, Math.round(every))) === 0) {
            g.globalAlpha = 0.55;
            g.fillStyle = 'rgba(237,231,218,.55)';
            g.fillRect(x - 1, cy - 78, 2, 14);
          }
        }
        g.globalAlpha = 1;
        g.fillStyle = `rgba(255,224,138,${0.22 + 0.28 * (1 - Math.min(1, pulse / (gap * 2)))})`;
        g.beginPath(); g.arc(W - 90, 86, 14 + Math.sin(sec * 3) * 2, 0, Math.PI * 2); g.fill();
      }
      g.fillStyle = 'rgba(237,231,218,.5)';
      g.font = '500 16px "PingFang SC","Microsoft YaHei",sans-serif';
      g.fillText('示意预览：参数改动立即反映在波形节奏上；真实效果写入剧本后按台词句序生效。', 44, H - 34);
    }

    function drawPreviewNow() {
      if (!overlay || !cur || !panel) return;
      if (previewKind === 'interactive' && live) { try { live.set(cur.p); } catch (_) {} return; }
      if (previewKind === 'effect') { drawEffect(effectFrame); return; }
      if (previewKind === 'sound') {
        const cv = overlay.querySelector('[data-ss-canvas]');
        if (cv) drawSound(cv, performance.now() / 1000);
      }
    }

    function open(container) {
      if (!container || !container.panel) return;
      if (overlay && cur !== container) stopPreview();
      cur = container;
      panel = container.panel;
      previewSpeaker = 0;
      mount();
      render();
      requestAnimationFrame(() => overlay?.querySelector('[data-ss-name]')?.focus?.());
    }

    function close() {
      stopPreview();
      if (overlay) { overlay.remove(); overlay = null; }
      window.removeEventListener('keydown', onKey, true);
      cur = null; panel = null;
      onClose?.();
    }

    function refresh() {
      if (overlay && cur) render();
    }

    return {
      open,
      close,
      isOpen: () => !!overlay,
      refresh,
    };
  }

  MW.Features.Composer.createSystemStudio = createSystemStudio;
})();
