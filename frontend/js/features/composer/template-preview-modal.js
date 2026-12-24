/* Layer: feature (composer)
 * Responsibility: 演出台「模板预览与容器替换调参」及「时间轴双击容器选素材」统一弹窗：
 *                 - open(docClone, meta)：首页打开模板 → 步骤 1（实时 16:9 播放预览 + 使用中容器清单）→ 步骤 2（素材库选图 + 调参）。
 *                 - openLayerPicker(docRef, layerId)：时间轴双击角色/背景/视频容器 → 直达精美排版素材库选择器 + 实时预览调参，
 *                   点击「确认替换图片」才通过 onLayerCommit 提交到演出台（取消/Esc 零污染）。
 * Depends on: 注入的 esc / icon / E (SceneEngine) / sources / isSlot / Scrub / onApply / onLayerCommit
 * Exposes: MW.Features.Composer.createTemplatePreview(ctx) -> { open, openLayerPicker, close, isOpen }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Composer = MW.Features.Composer || {};

  function createTemplatePreview(ctx = {}) {
    const esc = ctx.esc || ((s) => String(s == null ? '' : s));
    const E = ctx.E || MW.SceneEngine;
    const getSources = ctx.sources || (() => []);
    const isSlot = ctx.isSlot || ((l) => ['场景', '角色', '常驻立绘', '视频', '文字', '音效'].includes(l?.type));
    const Scrub = ctx.Scrub || MW.Features?.Composer?.ScrubNumber;
    const onApply = ctx.onApply || (() => {});
    const onLayerCommit = ctx.onLayerCommit || (() => {});

    let overlay = null, raf = 0, retryTimer = 0, retryCount = 0, playing = false, origin = 0, head = 0;
    let workDoc = null, tplMeta = null, activeContainerId = 0, step = 'preview';
    let directLayerMode = false, stageLayer = null, stageOrig = null;
    let pickQuery = '', pickCat = 'all', showAllImages = false, drag = null;

    function containersOf(doc) {
      if (!doc || !Array.isArray(doc.layers)) return [];
      const explicit = doc.layers.filter((l) => isSlot(l) && l.extra && l.extra.isContainer);
      const list = explicit.length ? explicit : doc.layers.filter((l) => isSlot(l) && !l.off);
      return list.filter((l) => !['效果'].includes(l.type));
    }

    function charDefaultPortrait(src) {
      const s = String(src || '');
      const resolved = MW.S?.summary?.mediaAssets?.[s] || s;
      const m = /^char:(.+)$/i.exec(String(resolved || ''));
      if (!m) return '';
      const key = m[1];
      const chars = MW.S?.summary?.characters || [];
      const hit = chars.find((c) => c.animation === s || c.name === s || c.animation === key || String(c.portraits?.default || '').startsWith(key + '-'));
      return hit?.portraits?.[hit.subtype] || hit?.portraits?.default || '';
    }

    function srcURL(type, src) {
      const s = String(src || '');
      const resolved = MW.S?.summary?.mediaAssets?.[s] || s;
      if (!resolved || /^(?:https?:|data:|blob:|\/\/|bg:|black$|white$|void$|tone:|prop:)/i.test(resolved)) return '';
      if (/^char:/i.test(resolved)) {
        const mapped = charDefaultPortrait(s);
        return mapped && MW.assetURL ? MW.assetURL(mapped) : '';
      }
      if (!['角色', '常驻立绘', '场景', 'all'].includes(type)) return '';
      return MW.assetURL ? MW.assetURL(String(resolved).replace(/^char:/, '')) : '';
    }

    function propBadge(src) {
      const s = String(src || '');
      const resolved = String(MW.S?.summary?.mediaAssets?.[s] || s);
      if (!resolved.startsWith('prop:')) return '';
      const map = { 'prop:watch': ['⏱', '怀表'], 'prop:flashlight': ['🔦', '手电筒'], 'prop:photo': ['🖼', '旧照片'] };
      const pair = map[resolved] || ['◆', s || '道具'];
      return `<span class="cm-tp-prop"><i>${pair[0]}</i><small>${esc(pair[1])}</small></span>`;
    }

    function labelOf(type, src) {
      const hit = (getSources(type) || []).find(([k]) => k === src);
      return hit ? hit[1] : (String(src || '').split(/[\\/]/).pop() || '未选择');
    }

    function isPortraitType(type) {
      return type === '角色' || type === '常驻立绘';
    }

    function thumbTag(type, src) {
      const s = String(src || '');
      const resolved = MW.S?.summary?.mediaAssets?.[s] || s;
      if (/^(?:bg:|black$|white$|void$)/.test(String(resolved || ''))) {
        return `<canvas class="cm-tp-bgcv" data-tp-bg="${esc(resolved)}" width="192" height="108"></canvas>`;
      }
      const p = propBadge(src);
      if (p) return p;
      const url = srcURL(type, src);
      if (url) return `<img class="${isPortraitType(type) ? 'is-portrait' : ''}" src="${esc(url)}" alt="" loading="lazy" onerror="this.style.display='none'">`;
      return `<span class="cm-tp-ph">${esc(type || '素材')}</span>`;
    }

    function paintThumbs(container) {
      const A = MW.Stage?.compositeTools;
      if (!container || !A?.paintBg) return;
      for (const cv of container.querySelectorAll('canvas[data-tp-bg]')) {
        try {
          const g = cv.getContext('2d');
          g.clearRect(0, 0, cv.width, cv.height);
          g.save();
          g.scale(cv.width / 1920, cv.height / 1080);
          A.paintBg(g, cv.dataset.tpBg, 0, A.look?.(), null);
          g.restore();
        } catch (_) {}
      }
    }

    function classifyAsset(src, name, defaultType) {
      const s = String(src || '');
      const resolved = String(MW.S?.summary?.mediaAssets?.[s] || s);
      if (s.startsWith('@texture/')) return { cat: 'imported', badge: '已导入' };
      if (/^(?:bg:|black$|white$|void$)/.test(resolved)) return { cat: 'builtin', badge: '内置背景' };
      if (resolved.startsWith('prop:')) return { cat: 'prop', badge: '道具' };
      if (/^(?:liu|cui)-/.test(s)) return { cat: 'builtin', badge: '示例立绘' };
      if (defaultType === '场景') return { cat: 'bg', badge: '背景' };
      if (defaultType === '视频') return { cat: 'video', badge: '视频' };
      return { cat: 'role', badge: name && name.includes('·') ? name.split('·')[0].trim() : '立绘' };
    }

    function libraryAssetsFor(l) {
      const out = [];
      const seen = new Set();
      const seenUrls = new Set();
      const push = (src, name, type) => {
        if (!src || seen.has(src)) return;
        const resolved = String(MW.S?.summary?.mediaAssets?.[src] || src);
        // 跳过没有独立图片的 char:xxx 通配占位项（具体差分已列出）
        if (/^char:/i.test(resolved)) {
          const mapped = charDefaultPortrait(src);
          if (!mapped || seen.has(mapped) || seenUrls.has(mapped)) return;
        }
        const url = srcURL(type, src);
        if (url && /^char:/i.test(resolved) && seenUrls.has(url)) return;
        seen.add(src);
        if (url) seenUrls.add(url);
        const cls = classifyAsset(src, name, type);
        out.push({ src, name: name || src, type, cat: cls.cat, badge: cls.badge });
      };
      if (showAllImages && !['视频', '音效', '文字'].includes(l.type)) {
        for (const [src, name] of getSources('角色') || []) push(src, name, '角色');
        for (const [src, name] of getSources('场景') || []) push(src, name, '场景');
      } else {
        for (const [src, name] of getSources(l.type) || []) push(src, name, l.type);
      }
      return out;
    }

    function stopLoop() {
      playing = false;
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      if (retryTimer) { clearTimeout(retryTimer); retryTimer = 0; }
    }

    function drawCanvas(fromRetry = false) {
      if (!overlay || !workDoc || !E) return;
      if (!fromRetry) {
        retryCount = 0;
        if (retryTimer) { clearTimeout(retryTimer); retryTimer = 0; }
      }
      const cv = overlay.querySelector('.cm-tp-canvas');
      if (!cv) return;
      const g = cv.getContext('2d');
      let res = null;
      try {
        res = E.render(g, workDoc, head, playing);
      } catch (_) {}
      const notReady = Array.isArray(res?.visible) && res.visible.some((v) => !v.ready);
      if (notReady && !playing && retryCount < 20) {
        retryCount++;
        retryTimer = setTimeout(() => { retryTimer = 0; drawCanvas(true); }, 80);
      }
      const clock = overlay.querySelector('.cm-tp-clock');
      if (clock) clock.textContent = `${(head / Math.max(1, workDoc.fps || 30)).toFixed(2)} / ${(workDoc.n / Math.max(1, workDoc.fps || 30)).toFixed(2)} 秒`;
      const slider = overlay.querySelector('.cm-tp-scrub');
      if (slider && document.activeElement !== slider) slider.value = String(head);
    }

    function loop(now) {
      if (!playing || !workDoc) return;
      const fps = Math.max(1, workDoc.fps || 30);
      head = Math.floor(((now - origin) * fps / 1000) % Math.max(1, workDoc.n));
      drawCanvas();
      raf = requestAnimationFrame(loop);
    }

    function togglePlay() {
      if (playing) {
        stopLoop();
        const b = overlay?.querySelector('[data-tp="play"]');
        if (b) b.textContent = '▶ 播放';
        return;
      }
      playing = true;
      origin = performance.now() - head * 1000 / Math.max(1, workDoc.fps || 30);
      const b = overlay?.querySelector('[data-tp="play"]');
      if (b) b.textContent = '⏸ 暂停';
      raf = requestAnimationFrame(loop);
    }

    function applyTransformToLayer(l, vals) {
      if (!l) return;
      if (!Array.isArray(l.keys) || !l.keys.length) l.keys = [E.numKey(l.a || 0)];
      const curPose = E.pose(l, head);
      const dx = vals.x != null ? vals.x - curPose.x : 0;
      const dy = vals.y != null ? vals.y - curPose.y : 0;
      const sRatio = vals.s != null && curPose.s ? vals.s / curPose.s : null;
      const dr = vals.r != null ? vals.r - curPose.r : 0;
      const oVal = vals.o;
      for (const k of l.keys) {
        if (dx) k.x = Math.round((k.x + dx) * 100) / 100;
        if (dy) k.y = Math.round((k.y + dy) * 100) / 100;
        if (sRatio != null && Number.isFinite(sRatio) && sRatio > 0) k.s = Math.max(1, Math.min(1000, Math.round(k.s * sRatio * 100) / 100));
        if (dr) k.r = Math.round((k.r + dr) * 100) / 100;
        if (oVal != null) k.o = Math.max(0, Math.min(100, oVal));
      }
      if (vals.flip != null) l.flip = !!vals.flip;
      if (vals.flipY != null) l.flipY = !!vals.flipY;
    }

    function restoreStage() {
      if (!stageLayer || !stageOrig || !workDoc) return;
      const idx = workDoc.layers.findIndex((x) => x.id === stageLayer.id);
      if (idx >= 0) workDoc.layers[idx] = structuredClone(stageOrig);
      stageLayer = null;
      stageOrig = null;
    }

    function enterReplace(id) {
      const target = workDoc?.layers.find((x) => x.id === id);
      if (!target) return;
      stopLoop();
      stageOrig = structuredClone(target);
      stageLayer = target;
      head = Math.max(target.a || 0, Math.min((target.b || workDoc.n) - 1, head));
      pickQuery = '';
      pickCat = 'all';
      showAllImages = false;
      step = 'replace';
      renderModal();
    }

    function cancelReplace() {
      if (directLayerMode) { close(); return; }
      restoreStage();
      step = 'preview';
      renderModal();
    }

    function confirmReplace() {
      if (stageLayer) {
        stageLayer.extra = stageLayer.extra || {};
        stageLayer.extra.isContainer = true;
        delete stageLayer.extra.素材绑定;
      }
      if (directLayerMode && stageLayer) {
        const snapshot = structuredClone(stageLayer);
        stageLayer = null;
        stageOrig = null;
        close();
        onLayerCommit(snapshot);
        return;
      }
      stageLayer = null;
      stageOrig = null;
      step = 'preview';
      renderModal();
      MW.toast?.('已更新容器素材与坐标参数', 'ok', 1500);
    }

    function renderPreviewStep() {
      const list = containersOf(workDoc);
      if (!list.some((l) => l.id === activeContainerId)) activeContainerId = list[0]?.id || 0;
      const sel = list.find((l) => l.id === activeContainerId) || null;
      const cards = list.map((l) => {
        const isOn = l.id === activeContainerId;
        const explicit = !!(l.extra && l.extra.isContainer);
        return `<button type="button" class="cm-tp-citem${isOn ? ' on' : ''}" data-tp-pick="${l.id}">
          <div class="cm-tp-cthumb${isPortraitType(l.type) ? ' is-checker' : ''}">${thumbTag(l.type, l.src)}</div>
          <div class="cm-tp-cinfo">
            <b>${esc(l.name)}</b>
            <small>${esc(l.type)} · ${esc(labelOf(l.type, l.src))}</small>
          </div>
          <em class="cm-tp-cbadge${explicit ? ' explicit' : ''}">${explicit ? '容器' : '槽位'}</em>
        </button>`;
      }).join('');
      return `<div class="cm-tp-head">
          <div><b>模板预览 · ${esc(tplMeta?.name || workDoc.name || '未命名模板')}</b><small>${workDoc.n} 帧 · ${workDoc.fps}fps · 共使用 ${list.length} 个可替换容器</small></div>
          <button type="button" class="cm-tp-x" data-tp="close" aria-label="关闭">×</button>
        </div>
        <div class="cm-tp-stage-box">
          <div class="cm-tp-vp"><canvas class="cm-tp-canvas" width="1920" height="1080"></canvas></div>
          <div class="cm-tp-bar">
            <button type="button" data-tp="play">${playing ? '⏸ 暂停' : '▶ 播放'}</button>
            <input type="range" class="cm-tp-scrub" min="0" max="${Math.max(0, workDoc.n - 1)}" value="${head}" aria-label="预览进度">
            <span class="cm-tp-clock">0.00 / 0.00 秒</span>
          </div>
        </div>
        <div class="cm-tp-list-wrap">
          <div class="cm-tp-list-head">
            <b>此模板正在使用的容器（${list.length} 个）</b>
            <span class="grow"></span>
            <button type="button" class="primary" data-tp="replace"${sel && !['音效'].includes(sel.type) ? '' : ' disabled'}>${sel?.type === '文字' ? '编辑文字' : '替换图片 / 调整位置'}</button>
          </div>
          <div class="cm-tp-clist">${cards || '<p class="cm-tp-empty">当前模板还没有可替换的容器。</p>'}</div>
        </div>
        <div class="cm-tp-foot">
          <span class="cm-tp-tip">点击下方容器选中，再点「替换图片」从素材库选图并调整坐标/大小。</span>
          <span class="grow"></span>
          <button type="button" data-tp="close">取消</button>
          <button type="button" class="primary" data-tp="apply">打开到演出台</button>
        </div>`;
    }

    function renderReplaceStep() {
      const l = stageLayer;
      if (!l) return '';
      const q = pickQuery.trim().toLowerCase();
      const allAssets = libraryAssetsFor(l);
      const cats = [
        ['all', `全部 (${allAssets.length})`],
        ['role', `立绘 (${allAssets.filter((a) => a.cat === 'role').length})`],
        ['bg', `背景 (${allAssets.filter((a) => a.cat === 'bg').length})`],
        ['prop', `道具 (${allAssets.filter((a) => a.cat === 'prop').length})`],
        ['imported', `已导入 (${allAssets.filter((a) => a.cat === 'imported').length})`],
        ['builtin', `内置 (${allAssets.filter((a) => a.cat === 'builtin').length})`],
      ].filter(([k, _]) => k === 'all' || allAssets.some((a) => a.cat === k));

      const filtered = allAssets.filter((a) => (pickCat === 'all' || a.cat === pickCat) && (!q || `${a.name} ${a.src} ${a.badge}`.toLowerCase().includes(q)));
      const pose = E.pose(l, head);
      const isText = l.type === '文字';

      const catBar = cats.map(([k, label]) => `<button type="button" class="cm-tp-cat${pickCat === k ? ' on' : ''}" data-tp-cat="${k}">${esc(label)}</button>`).join('');
      const grid = filtered.map((a) => {
        const displayParts = a.name.split('·').map((s) => s.trim());
        const mainTitle = displayParts.length > 1 ? displayParts.slice(1).join(' · ') : a.name;
        const subTag = displayParts.length > 1 ? displayParts[0] : a.badge;
        const selectedCls = a.src === l.src ? ' on' : '';
        return `<button type="button" class="cm-tp-asset${selectedCls}" data-tp-asset="${esc(a.src)}" title="${esc(a.name)}（双击直接确认）">
          <div class="cm-tp-athumb${isPortraitType(a.type) ? ' is-checker' : ''}">${thumbTag(a.type, a.src)}${a.src === l.src ? '<em class="cm-tp-check">✓</em>' : ''}</div>
          <div class="cm-tp-ameta"><b>${esc(mainTitle)}</b><small>${esc(subTag)}</small></div>
        </button>`;
      }).join('');

      const title = directLayerMode
        ? `选择素材 · ${esc(l.name)}（${esc(l.type)}）`
        : `替换容器：${esc(l.name)}（${esc(l.type)}）`;

      return `<div class="cm-tp-head">
          <div><b>${title}</b><small>左侧按分类浏览素材库图片，右侧实时调整坐标与大小；点击「确认替换图片」才写入时间轴</small></div>
          <button type="button" class="cm-tp-x" data-tp="cancelReplace" aria-label="返回">×</button>
        </div>
        <div class="cm-tp-replace-grid">
          <div class="cm-tp-picker">
            ${isText
              ? `<label class="cm-tp-txt-label">文字内容<input type="text" data-tp-text value="${esc(l.src || '')}"></label>`
              : `<div class="cm-tp-pbar">
                  <input type="search" class="cm-tp-search" placeholder="搜索角色名、表情、背景或文件名…" value="${esc(pickQuery)}" aria-label="筛选素材库">
                  ${!['视频', '音效'].includes(l.type) ? `<button type="button" class="cm-tp-allbtn${showAllImages ? ' on' : ''}" data-tp="toggleAll" title="切换显示全部角色+背景图片">${showAllImages ? '仅看同类' : '全部图片'}</button>` : ''}
                </div>
                <div class="cm-tp-cats" role="tablist" aria-label="素材分类">${catBar}</div>
                <div class="cm-tp-count">匹配 ${filtered.length} / ${allAssets.length} 项 · 单击预览，双击直接确认</div>
                <div class="cm-tp-agrid">${grid || '<p class="cm-tp-empty">没有匹配素材，请清空筛选或先在普通模式素材库导入。</p>'}</div>`}
          </div>
          <div class="cm-tp-adjust">
            <div class="cm-tp-vp cm-tp-vp-drag" title="直接拖动画面调整容器坐标">
              <canvas class="cm-tp-canvas" width="1920" height="1080"></canvas>
            </div>
            <div class="cm-tp-form">
              <label>位置 X<input type="text" inputmode="decimal" data-scrub data-tp-f="x" data-step="2" min="-9999" max="9999" value="${Math.round(pose.x)}"></label>
              <label>位置 Y<input type="text" inputmode="decimal" data-scrub data-tp-f="y" data-step="2" min="-9999" max="9999" value="${Math.round(pose.y)}"></label>
              <label>缩放 %<input type="text" inputmode="decimal" data-scrub data-tp-f="s" data-step="1" min="1" max="1000" value="${Math.round(pose.s)}"></label>
              <label>旋转 °<input type="text" inputmode="decimal" data-scrub data-tp-f="r" data-step="1" min="-3600" max="3600" value="${Math.round(pose.r)}"></label>
              <label>不透明 %<input type="text" inputmode="decimal" data-scrub data-tp-f="o" data-step="1" min="0" max="100" value="${Math.round(pose.o)}"></label>
              <div class="cm-tp-toggles">
                <button type="button" data-tp="flipX" class="${l.flip ? 'on' : ''}">水平翻转</button>
                <button type="button" data-tp="flipY" class="${l.flipY ? 'on' : ''}">垂直翻转</button>
                <button type="button" data-tp="resetPose">重置调整</button>
              </div>
            </div>
          </div>
        </div>
        <div class="cm-tp-foot">
          <span class="cm-tp-tip">提示：可直接在右侧画面拖动调整位置，未点击确认前不会修改原图层。</span>
          <span class="grow"></span>
          <button type="button" data-tp="cancelReplace">取消</button>
          <button type="button" class="primary" data-tp="confirmReplace">确认替换图片</button>
        </div>`;
    }

    function syncFormFields() {
      if (!overlay || !stageLayer) return;
      const pose = E.pose(stageLayer, head);
      for (const k of ['x', 'y', 's', 'r', 'o']) {
        const el = overlay.querySelector(`[data-tp-f="${k}"]`);
        if (el && document.activeElement !== el) el.value = String(Math.round(pose[k]));
      }
    }

    function renderModal() {
      if (!overlay || !workDoc) return;
      const box = overlay.querySelector('.cm-tp-dialog');
      box.innerHTML = step === 'replace' ? renderReplaceStep() : renderPreviewStep();
      box.dataset.step = step;
      paintThumbs(box);
      if (Scrub && step === 'replace') {
        Scrub.bind(box, {
          preview(el, val) {
            const k = el.dataset.tpF;
            if (!k || !stageLayer) return;
            applyTransformToLayer(stageLayer, { [k]: val });
            drawCanvas();
          },
        });
      }
      drawCanvas();
    }

    function close() {
      stopLoop();
      restoreStage();
      if (overlay) { overlay.remove(); overlay = null; }
      workDoc = null; tplMeta = null; drag = null; directLayerMode = false;
      window.removeEventListener('keydown', onKey, true);
    }

    function onKey(e) {
      if (!overlay) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (step === 'replace' && !directLayerMode) cancelReplace();
        else close();
      }
    }

    function mountOverlay() {
      overlay = document.createElement('div');
      overlay.id = 'cmTemplateModal';
      overlay.className = 'cm-tp-backdrop';
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-modal', 'true');
      overlay.innerHTML = '<div class="cm-tp-dialog"></div>';
      document.body.appendChild(overlay);
      window.addEventListener('keydown', onKey, true);

      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) { close(); return; }
        const pick = e.target.closest('[data-tp-pick]');
        if (pick) {
          activeContainerId = +pick.dataset.tpPick;
          const target = workDoc.layers.find((x) => x.id === activeContainerId);
          if (target) head = Math.max(target.a || 0, Math.min((target.b || workDoc.n) - 1, head));
          renderModal();
          return;
        }
        const catBtn = e.target.closest('[data-tp-cat]');
        if (catBtn) {
          pickCat = catBtn.dataset.tpCat;
          renderModal();
          return;
        }
        const assetBtn = e.target.closest('[data-tp-asset]');
        if (assetBtn && stageLayer) {
          stageLayer.src = assetBtn.dataset.tpAsset;
          overlay.querySelectorAll('[data-tp-asset]').forEach((b) => {
            const on = b === assetBtn;
            b.classList.toggle('on', on);
            const th = b.querySelector('.cm-tp-athumb');
            th?.querySelector('.cm-tp-check')?.remove();
            if (on && th) th.insertAdjacentHTML('beforeend', '<em class="cm-tp-check">✓</em>');
          });
          drawCanvas();
          return;
        }
        const act = e.target.closest('[data-tp]')?.dataset.tp;
        if (!act) return;
        if (act === 'close') close();
        else if (act === 'play') togglePlay();
        else if (act === 'toggleAll') { showAllImages = !showAllImages; pickCat = 'all'; renderModal(); }
        else if (act === 'replace' && activeContainerId) enterReplace(activeContainerId);
        else if (act === 'cancelReplace') cancelReplace();
        else if (act === 'confirmReplace') confirmReplace();
        else if (act === 'flipX' && stageLayer) { stageLayer.flip = !stageLayer.flip; e.target.closest('button').classList.toggle('on', !!stageLayer.flip); drawCanvas(); }
        else if (act === 'flipY' && stageLayer) { stageLayer.flipY = !stageLayer.flipY; e.target.closest('button').classList.toggle('on', !!stageLayer.flipY); drawCanvas(); }
        else if (act === 'resetPose' && stageLayer && stageOrig) {
          const curSrc = stageLayer.src;
          const idx = workDoc.layers.findIndex((x) => x.id === stageLayer.id);
          if (idx >= 0) {
            workDoc.layers[idx] = structuredClone(stageOrig);
            stageLayer = workDoc.layers[idx];
            stageLayer.src = curSrc;
          }
          renderModal();
        } else if (act === 'apply') {
          const out = structuredClone(workDoc);
          const metaCopy = tplMeta;
          close();
          onApply(out, metaCopy);
        }
      });

      overlay.addEventListener('dblclick', (e) => {
        const assetBtn = e.target.closest('[data-tp-asset]');
        if (assetBtn && stageLayer) {
          stageLayer.src = assetBtn.dataset.tpAsset;
          confirmReplace();
        }
      });

      overlay.addEventListener('input', (e) => {
        if (e.target.classList.contains('cm-tp-scrub')) {
          stopLoop();
          head = Math.max(0, Math.min(workDoc.n - 1, Math.round(+e.target.value || 0)));
          drawCanvas();
        } else if (e.target.classList.contains('cm-tp-search')) {
          pickQuery = e.target.value;
          const pos = e.target.selectionStart;
          renderModal();
          const s = overlay?.querySelector('.cm-tp-search');
          if (s) { s.focus(); try { s.setSelectionRange(pos, pos); } catch (_) {} }
        } else if (e.target.hasAttribute('data-tp-text') && stageLayer) {
          stageLayer.src = e.target.value;
          drawCanvas();
        }
      });

      overlay.addEventListener('change', (e) => {
        const k = e.target.dataset.tpF;
        if (k && stageLayer) {
          const val = Scrub ? Scrub.parseNumber(e.target.value, e.target, 0) : (+e.target.value || 0);
          applyTransformToLayer(stageLayer, { [k]: val });
          syncFormFields();
          drawCanvas();
        }
      });

      overlay.addEventListener('pointerdown', (e) => {
        if (step !== 'replace' || !stageLayer || !e.target.closest('.cm-tp-vp-drag')) return;
        const cv = overlay.querySelector('.cm-tp-canvas');
        if (!cv) return;
        const rect = cv.getBoundingClientRect();
        const pose = E.pose(stageLayer, head);
        drag = { sx: e.clientX, sy: e.clientY, rect, bx: pose.x, by: pose.y, id: e.pointerId };
        try { cv.setPointerCapture(e.pointerId); } catch (_) {}
      });
      overlay.addEventListener('pointermove', (e) => {
        if (!drag || drag.id !== e.pointerId || !stageLayer) return;
        const dx = (e.clientX - drag.sx) * 1920 / Math.max(1, drag.rect.width);
        const dy = (e.clientY - drag.sy) * 1080 / Math.max(1, drag.rect.height);
        applyTransformToLayer(stageLayer, { x: Math.round(drag.bx + dx), y: Math.round(drag.by + dy) });
        syncFormFields();
        drawCanvas();
      });
      overlay.addEventListener('pointerup', () => { drag = null; });
      overlay.addEventListener('pointercancel', () => { drag = null; });
    }

    function open(docClone, meta = {}) {
      close();
      workDoc = structuredClone(docClone);
      tplMeta = meta;
      head = 0;
      step = 'preview';
      directLayerMode = false;
      const list = containersOf(workDoc);
      activeContainerId = list[0]?.id || 0;
      mountOverlay();
      renderModal();
    }

    function openLayerPicker(docRef, layerId, currentHead = 0) {
      if (!docRef) return;
      close();
      workDoc = structuredClone(docRef);
      tplMeta = { name: docRef.name || '' };
      head = Math.max(0, Math.min(Math.max(0, workDoc.n - 1), Math.round(currentHead || 0)));
      directLayerMode = true;
      activeContainerId = layerId;
      mountOverlay();
      enterReplace(layerId);
    }

    return { open, openLayerPicker, close, isOpen: () => !!overlay };
  }

  MW.Features.Composer.createTemplatePreview = createTemplatePreview;
})();
