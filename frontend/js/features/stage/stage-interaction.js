/* Layer: feature (stage)
 * Responsibility: Stage pointer/keyboard interaction: selection, drag/marquee/snap, middle-button pan, zoom wheel and media position write-back.
 * Depends on: injected ctx { W, H, MW, clamp, getShell, getFrameEl, stagePoint, hitTest, frameAt, invalidate, draw, isDirty, clearDirty, setZoom, applyEdits }.
 * Exposes: MW.Features.Stage.createStageInteraction(ctx) -> { bindStage, reset, applyShellTransform, getDrag, isDragging, editMediaEntry, applyEdits, spriteMediaName, moveSprite, moveBubble }.
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Stage = MW.Features.Stage || {};

  function createStageInteraction(ctx = {}) {
    const W = Number(ctx.W) || 1920, H = Number(ctx.H) || 1080;
    const MW = ctx.MW || window.MW;
    const clamp = ctx.clamp || MW.clamp || ((v, a, b) => Math.max(a, Math.min(b, v)));
    const getShell = typeof ctx.getShell === 'function' ? ctx.getShell : () => null;
    const getFrameEl = typeof ctx.getFrameEl === 'function' ? ctx.getFrameEl : () => null;
    const stagePoint = ctx.stagePoint;
    const hitTest = ctx.hitTest;
    const frameAt = ctx.frameAt;
    const invalidate = ctx.invalidate;
    const draw = ctx.draw;
    const isDirty = typeof ctx.isDirty === 'function' ? ctx.isDirty : () => false;
    const clearDirty = typeof ctx.clearDirty === 'function' ? ctx.clearDirty : () => {};
    const setZoom = ctx.setZoom;

    let drag = null;
    let viewPan = { x: 0, y: 0 }, panDrag = null, lastBlockedTipAt = 0;
    function clampPan() {
      const shell = getShell(), frameEl = getFrameEl();
      if (!shell || !frameEl || (MW.S.view?.zoom || 1) <= 1.001) { viewPan.x = 0; viewPan.y = 0; return; }
      const maxX = Math.max(0, (shell.offsetWidth - frameEl.clientWidth) / 2 + 64);
      const maxY = Math.max(0, (shell.offsetHeight - frameEl.clientHeight) / 2 + 64);
      viewPan.x = clamp(viewPan.x, -maxX, maxX);
      viewPan.y = clamp(viewPan.y, -maxY, maxY);
    }
    function applyShellTransform() {
      const shell = getShell();
      if (!shell) return;
      clampPan();
      if (viewPan.x === 0 && viewPan.y === 0) shell.style.transform = '';
      else shell.style.transform = `translate(calc(-50% + ${Math.round(viewPan.x)}px), calc(-50% + ${Math.round(viewPan.y)}px))`;
    }
    function reset() {
      drag = null;
      viewPan = { x: 0, y: 0 };
      panDrag = null;
      const shell = getShell();
      if (shell) shell.style.transform = '';
    }
    function getDrag() { return drag; }
    function isDragging() { return !!drag; }

    // 媒体参数写回：支持一次提交多个对象（多点选择/对齐/缩放），只改用户主动操作的对象。
    function editMediaEntry(media, name, patch) {
      if (!media || !name) return null;
      const escapeRe = MW.escapeRe;
      const lineRe = new RegExp('(^[ \\t]*' + escapeRe(name) + '[ \\t]*=[^\\n]*)$', 'm');
      const m = lineRe.exec(media);
      if (!m) return null;
      let line = m[0], changed = false;
      if (patch.x != null || patch.y != null) {
        const pm = /\bpos\s*=\s*\(([^)]*)\)/.exec(line);
        if (!pm) return null;
        const old = pm[1].split(',').map((s) => Number(s.trim()));
        const nx = patch.x != null ? Number(patch.x) : (Number.isFinite(old[0]) ? old[0] : 0);
        const ny = patch.y != null ? Number(patch.y) : (Number.isFinite(old[1]) ? old[1] : 0);
        if (!Number.isFinite(nx) || !Number.isFinite(ny)) return null;
        line = line.replace(pm[0], `pos=(${Math.round(nx)},${Math.round(ny)})`);
        changed = true;
      }
      if (patch.scale != null) {
        const val = Math.round(Number(patch.scale) * 1000) / 1000;
        if (!Number.isFinite(val) || val <= 0) return null;
        const sc = /\bscale\s*=\s*(-?[0-9]*\.?[0-9]+)/.exec(line);
        if (sc) line = line.replace(sc[0], `scale=${val}`);
        else {
          const close = line.lastIndexOf(')');
          if (close < 0) return null;
          line = line.slice(0, close) + `,scale=${val}` + line.slice(close);
        }
        changed = true;
      }
      if (!changed) return null;
      return media.slice(0, m.index) + line + media.slice(m.index + m[0].length);
    }

    async function applyEditsToScript(edits, label) {
      const doc = MW.S.doc;
      if (!doc || !Array.isArray(edits) || !edits.length) return false;
      const seen = new Map();
      let skipped = 0;
      for (const e of edits) {
        if (!e || !e.media) { skipped++; continue; }
        if (seen.has(e.media)) {
          const p = seen.get(e.media);
          if (Math.abs((p.x ?? 0) - (e.x ?? 0)) > .01 || Math.abs((p.y ?? 0) - (e.y ?? 0)) > .01 || Math.abs((p.scale ?? 1) - (e.scale ?? 1)) > .001) skipped++;
          continue;
        }
        seen.set(e.media, e);
      }
      let media = doc.media, ok = 0;
      for (const e of seen.values()) {
        const next = editMediaEntry(media, e.media, e);
        if (next == null) { skipped++; continue; }
        media = next; ok++;
      }
      if (!ok) { MW.toast('这些对象没有可写回的媒体位置（共用媒体或缺少 pos 参数）', 'warn'); return false; }
      MW.mark(label || '调整画布对象');
      doc.media = media;
      MW.S.ui.dirty = true;
      await MW.compileNow();
      if (doc !== MW.S.doc || MW.S.ui.compileError) return false;
      if (skipped) MW.toast(`有 ${skipped} 个对象无法写回（媒体共用或缺少 pos/scale 参数）`, 'warn');
      return true;
    }

    function bindStage() {
      const shell = getShell(), frameEl = getFrameEl();
      const pro = () => MW.StagePro;
      const snapEnabled = (e) => MW.S.view.snap !== false && !e.altKey;
      shell.addEventListener('pointerdown', (e) => {
        if (e.button != null && e.button !== 0) return;
        const p = stagePoint(e);
        const hit = hitTest(p.x, p.y);
        if (!hit) return;
        MW.pause();
        MW.selectLine(hit.seg.line, { seek: false });
        const P = pro();
        if (hit.kind === 'sprite' || hit.kind === 'bubble') {
          e.preventDefault();
          const frame = frameAt(hit.seg, MW.S.time);
          if (P) P.render(frame, hit.seg);
          const target = hit.kind === 'sprite' ? hit.sprite : hit.bubble;
          const key = P ? P.keyOf(hit.kind, target, frame, hit.seg) : null;
          const additive = e.shiftKey || e.ctrlKey || e.metaKey;
          if (P && key) {
            if (additive) {
              P.toggleSelect(key);
              if (!P.isSelected(key)) { shell.style.cursor = 'default'; return; }
            } else if (!P.isSelected(key)) P.select([key]);
          }
          const objs = P ? P.resolveTargets(frame, P.keys()) : [];
          const hitObj = objs.find((o) => o.key === key);
          const hitLocked = hitObj ? hitObj.locked : false;
          const fixedStage = hit.kind === 'sprite' && hit.sprite.primary && MW.PosState?.get(hit.seg.line)?.line;
          const movable = objs.filter((o) => !o.locked);
          if (fixedStage || hitLocked || !movable.length) {
            drag = { kind: 'blocked', seg: hit.seg, id: e.pointerId, startX: p.x, startY: p.y, moved: false, locked: hitLocked, fixedPos: !!fixedStage, key };
            try { shell.setPointerCapture(e.pointerId); } catch (_) {}
            shell.style.cursor = fixedStage ? 'default' : 'not-allowed';
            return;
          }
          const world = frame.world;
          const inv = world ? world.inverse() : null;
          const targets = movable.map((o) => {
            if (o.kind === 'sprite') {
              return {
                kind: 'sprite', key: o.key, source: o.source, media: spriteMediaName(o.source),
                originX: o.source.x, originY: o.source.y,
                invA: inv ? inv.a : 1, invB: inv ? inv.b : 0, invC: inv ? inv.c : 0, invD: inv ? inv.d : 1,
                wa: world ? world.a : 1, wb: world ? world.b : 0, wc: world ? world.c : 0, wd: world ? world.d : 1,
                screenBox: { x: o.box.x, y: o.box.y, w: o.box.w, h: o.box.h },
              };
            }
            return {
              kind: 'bubble', key: o.key, source: o.source, media: o.source && o.source.media || '',
              originX: o.source.x, originY: o.source.y,
              screenBox: { x: o.box.x, y: o.box.y, w: o.box.w, h: o.box.h },
            };
          });
          drag = { kind: 'move', seg: hit.seg, id: e.pointerId, startX: p.x, startY: p.y, moved: false, frame, targets, keys: targets.map((t) => t.key), guides: null };
          P?.setDragging?.(true);
          try { shell.setPointerCapture(e.pointerId); } catch (_) {}
          shell.style.cursor = 'grabbing';
          return;
        }
        // 空白处按下：拖动为框选，单击（不移动）清空选择
        e.preventDefault();
        drag = { kind: 'marquee', seg: hit.seg, id: e.pointerId, startX: p.x, startY: p.y, curX: p.x, curY: p.y, moved: false, additive: e.shiftKey || e.ctrlKey || e.metaKey };
        P?.setDragging?.(true);
        try { shell.setPointerCapture(e.pointerId); } catch (_) {}
      });
      shell.addEventListener('pointermove', (e) => {
        if (!drag) {
          const p = stagePoint(e);
          const hit = hitTest(p.x, p.y);
          if (!hit || hit.kind === 'stage') { shell.style.cursor = 'default'; return; }
          const P = pro();
          const locked = P ? P.isLocked(hit.kind, hit.kind === 'sprite' ? hit.sprite : hit.bubble) : false;
          shell.style.cursor = locked ? 'not-allowed' : 'grab';
          return;
        }
        if (drag.id != null && e.pointerId !== drag.id) return;
        const p = stagePoint(e);
        const tdx = p.x - drag.startX, tdy = p.y - drag.startY;
        if (drag.kind === 'blocked') {
          if (Math.abs(tdx) + Math.abs(tdy) > 3) drag.moved = true;
          return;
        }
        if (drag.kind === 'marquee') {
          drag.curX = p.x; drag.curY = p.y;
          if (Math.abs(tdx) + Math.abs(tdy) > 3) drag.moved = true;
          if (drag.moved) {
            const rx = Math.max(0, Math.min(drag.startX, p.x)), ry = Math.max(0, Math.min(drag.startY, p.y));
            const rect = { x: rx, y: ry, w: Math.min(W - rx, Math.abs(p.x - drag.startX)), h: Math.min(H - ry, Math.abs(p.y - drag.startY)) };
            drag.rect = rect;
            pro()?.setDragTip?.({ x: p.x, y: p.y, text: `框选 ${Math.round(rect.w)} × ${Math.round(rect.h)}` }, true);
            pro()?.setMarquee(rect);
          }
          return;
        }
        if (drag.kind !== 'move') return;
        if (Math.abs(tdx) + Math.abs(tdy) > 3) drag.moved = true;
        if (!drag.moved) return;
        const P = pro();
        const raw = drag.targets.map((t) => {
          if (t.kind === 'sprite') return { t, dx: t.invA * tdx + t.invC * tdy, dy: t.invB * tdx + t.invD * tdy };
          return { t, dx: tdx, dy: tdy };
        });
        let adj = { dx: 0, dy: 0, guides: { x: [], y: [] } };
        if (P && snapEnabled(e)) {
          const boxes = raw.map(({ t, dx, dy }) => {
            if (t.kind === 'sprite') {
              const sx = t.wa * dx + t.wc * dy, sy = t.wb * dx + t.wd * dy;
              return { x: t.screenBox.x + sx, y: t.screenBox.y + sy, w: t.screenBox.w, h: t.screenBox.h };
            }
            return { x: t.screenBox.x + dx, y: t.screenBox.y + dy, w: t.screenBox.w, h: t.screenBox.h };
          });
          const rect = shell.getBoundingClientRect();
          const threshold = Math.max(6, Math.min(42, 9 * W / Math.max(1, rect.width)));
          adj = P.snapAdjust({ boxes, threshold, exclude: drag.keys });
        }
        const guide = (adj.dx || adj.dy) ? adj.guides : null;
        for (const { t, dx, dy } of raw) {
          let lx = dx, ly = dy;
          if (adj.dx || adj.dy) {
            if (t.kind === 'sprite') { lx += t.invA * adj.dx + t.invC * adj.dy; ly += t.invB * adj.dx + t.invD * adj.dy; }
            else { lx += adj.dx; ly += adj.dy; }
          }
          t.finalX = t.originX + lx; t.finalY = t.originY + ly;
        }
        drag.guides = guide;
        // 拖动中只重绘一次覆盖层：先静默写入参考线与实时坐标，再连同舞台一起绘制。
        const lead = drag.targets[0];
        const tip = lead ? {
          x: p.x, y: p.y,
          text: (drag.targets.length > 1 ? `移动 ${drag.targets.length} 个 · ` : '') +
            `X ${Math.round(lead.finalX)} · Y ${Math.round(lead.finalY)}` + (guide ? ' · 已吸附' : ''),
        } : null;
        P?.setGuides?.(guide, true);
        P?.setDragTip?.(tip, true);
        invalidate(); // 与主循环合并，鼠标高频上报时每次刷新只画最后一个落点。
      });
      shell.addEventListener('pointerup', async (e) => {
        if (!drag) return;
        if (drag.id != null && e.pointerId !== drag.id) return;
        const d = drag;
        if (d.kind === 'move' && d.moved && isDirty() && draw(MW.S.time)) clearDirty();
        drag = null;
        shell.style.cursor = 'default';
        try { shell.releasePointerCapture(e.pointerId); } catch (_) {}
        const P = pro();
        if (d.kind === 'blocked') {
          P?.clearDragVisuals();
          const now = Date.now();
          if (d.moved || now - lastBlockedTipAt > 1600) {
            lastBlockedTipAt = now;
            if (d.fixedPos) MW.toast('这句用了固定站位，请先在站位格再点一次取消，再拖动立绘', 'warn', 2200);
            else MW.toast(d.locked ? '该图层已锁定，先在坐标卡片里点锁或按 L 解锁后再拖动' : '没有可移动的图层', 'warn', 2200);
          }
          return;
        }
        if (d.kind === 'marquee') {
          P?.clearDragVisuals();
          if (!d.moved) { if (!d.additive) P?.clearSelection(); return; }
          const keys = P ? P.objectsInRect(d.rect) : [];
          if (P) P.select(keys, { add: d.additive });
          if (P && !keys.length && !d.additive) P.clearSelection();
          return;
        }
        if (d.kind !== 'move') return;
        P?.clearDragVisuals();
        if (!d.moved) return;
        // 可见帧停在拖动终点。写回完成前不要重画原位置。
        if (d.seg !== MW.segAt(MW.S.time)) { invalidate(); return; }
        const edits = d.targets.map((t) => ({ kind: t.kind, media: t.media, x: t.finalX, y: t.finalY }));
        const label = edits.length > 1 ? `移动 ${edits.length} 个对象` : (edits[0].kind === 'sprite' ? '移动立绘' : '移动气泡');
        const ok = await applyEditsToScript(edits, label);
        if (!ok) invalidate();
        if (ok) {
          if (edits.length > 1) MW.toast(`已移动 ${edits.length} 个对象`);
          else if (edits[0].kind === 'sprite') MW.toast(`已移到 (${Math.round(edits[0].x)}, ${Math.round(edits[0].y)})`);
          else MW.toast('气泡位置已更新');
        }
      });
      shell.addEventListener('pointercancel', () => {
        if (panDrag) { panDrag = null; shell.style.cursor = 'default'; return; }
        if (!drag) return;
        drag = null; shell.style.cursor = 'default';
        pro()?.clearDragVisuals(); invalidate();
      });
      // 中键拖动平移已放大的舞台画布
      shell.addEventListener('pointerdown', (e) => {
        if (e.button !== 1 || (MW.S.view?.zoom || 1) <= 1.001) return;
        e.preventDefault(); e.stopPropagation();
        panDrag = { id: e.pointerId, startX: e.clientX, startY: e.clientY, origX: viewPan.x, origY: viewPan.y };
        try { shell.setPointerCapture(e.pointerId); } catch (_) {}
        shell.style.cursor = 'grabbing';
      }, true);
      shell.addEventListener('pointermove', (e) => {
        if (!panDrag || e.pointerId !== panDrag.id) return;
        e.preventDefault(); e.stopPropagation();
        viewPan.x = panDrag.origX + (e.clientX - panDrag.startX);
        viewPan.y = panDrag.origY + (e.clientY - panDrag.startY);
        applyShellTransform();
      }, true);
      shell.addEventListener('pointerup', (e) => {
        if (!panDrag || e.pointerId !== panDrag.id) return;
        panDrag = null;
        shell.style.cursor = 'default';
        try { shell.releasePointerCapture(e.pointerId); } catch (_) {}
      }, true);
      window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && drag) {
          e.preventDefault(); e.stopPropagation();
          drag = null; shell.style.cursor = 'default';
          pro()?.clearDragVisuals(); invalidate();
        }
      }, true);
      shell.addEventListener('wheel', (e) => {
        if (!e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        const prevZ = MW.S.view.zoom || 1;
        const nextZ = clamp(prevZ * (e.deltaY > 0 ? 0.92 : 1.08), 0.5, 2.2);
        if (nextZ > 1.001 && frameEl) {
          const fr = frameEl.getBoundingClientRect();
          const cx = e.clientX - (fr.left + fr.width / 2);
          const cy = e.clientY - (fr.top + fr.height / 2);
          const ratio = nextZ / prevZ;
          viewPan.x = cx - (cx - viewPan.x) * ratio;
          viewPan.y = cy - (cy - viewPan.y) * ratio;
        } else {
          viewPan.x = 0; viewPan.y = 0;
        }
        setZoom(nextZ);
      }, { passive: false });
    }

    function spriteMediaName(sprite) {
      const name = sprite.name;
      return MW.charInfo(name, sprite.expression)?.animation ||
        (MW.S.summary?.mediaByType?.Animation?.includes(name) ? name : '');
    }

    async function moveSprite(sprite, x, y) {
      const mediaName = spriteMediaName(sprite);
      if (!mediaName || mediaName === 'NA') { MW.toast('这个角色没有立绘媒体，无法拖位', 'warn'); return false; }
      const ok = await applyEditsToScript([{ kind: 'sprite', media: mediaName, x, y }], '移动立绘');
      if (ok) MW.toast(`「${sprite.name}」已移到 (${Math.round(x)}, ${Math.round(y)})`);
      return ok;
    }
    async function moveBubble(media, x, y) {
      if (!media) return false;
      const ok = await applyEditsToScript([{ kind: 'bubble', media, x, y }], '移动气泡');
      if (ok) MW.toast('气泡位置已更新');
      return ok;
    }

    return { bindStage, reset, applyShellTransform, getDrag, isDragging, editMediaEntry, applyEdits: applyEditsToScript, spriteMediaName, moveSprite, moveBubble };
  }

  MW.Features.Stage.createStageInteraction = createStageInteraction;
})();
