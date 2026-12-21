/* 摸工坊 · 回声工坊图层顺序（唯一顺序来源）
 * 依据回声工坊源码：
 * - ProjConfig：默认 Zorder = BG2,BG1,Am3,Am2,Am1,AmS,Bb,BbS
 * - GUI_PreviewCanvas.CTBPreviewCanvas.preview：角色预览按 zorder 逐层，Am1 画立绘、Bb 画默认气泡
 * - OutputType.render：舞台/导出按 zorder 从下到上逐层叠放
 * 扩展槽位（摸工坊）：同屏最多 10 个角色 Am1…Am10；常驻立绘 AmS1…AmS8；常驻气泡 BbS1…BbS8。
 * 旧的 AmS / BbS 保留为兼容别名：未显式写编号时展开为 8 个槽位，写了编号时等同 1 号槽。
 * 内核编译产物给每个立绘/气泡写入 layer 槽位，普通/专业/AVG/演出台/缩略图/出片共用这一份规则。 */
(function (MW) {
  'use strict';
  const DEFAULT_ZORDER = ['BG2', 'BG1', 'Am3', 'Am2', 'Am1', 'AmS', 'Bb', 'BbS'];
  const MAX_DYNAMIC = 10, MAX_PERSISTENT_SPRITES = 8, MAX_PERSISTENT_BUBBLES = 8;
  const clean = (raw) => (Array.isArray(raw) ? raw : [])
    .map((s) => String(s == null ? '' : s).trim()).filter(Boolean);

  function dynamicActorLayer(layer) {
    const m = /^Am([1-9]|10)$/.exec(String(layer || '').trim());
    return m ? Number(m[1]) : 0;
  }
  function persistentActorLayer(layer) {
    const s = String(layer || '').trim();
    if (s === 'AmS') return 1;
    const m = /^AmS([1-8])$/.exec(s);
    return m ? Number(m[1]) : 0;
  }
  function persistentBubbleLayer(layer) {
    const s = String(layer || '').trim();
    if (s === 'BbS') return 1;
    const m = /^BbS([1-8])$/.exec(s);
    return m ? Number(m[1]) : 0;
  }
  function isActorLayer(layer) {
    return dynamicActorLayer(layer) > 0 || persistentActorLayer(layer) > 0;
  }
  function isPersistentActor(layer) {
    return persistentActorLayer(layer) > 0;
  }
  function isBubbleLayer(layer) {
    const s = String(layer || '').trim();
    return s === 'Bb' || persistentBubbleLayer(s) > 0 || s === 'BbS';
  }
  function isKnownStageLayer(layer) {
    return layer === 'BG2' || layer === 'BG1' || isActorLayer(layer) || isBubbleLayer(layer) || /^X\d+$/.test(String(layer || ''));
  }

  function list(docOrCfg) {
    const cfg = docOrCfg && (docOrCfg.config && typeof docOrCfg.config === 'object' ? docOrCfg.config : docOrCfg);
    const z = clean(cfg && cfg.zorder);
    return z.length ? z : DEFAULT_ZORDER.slice();
  }

  // 空或缺失的 zorder 补成回声工坊默认值，避免保存/导出时写出空 Zorder 让回声工坊读成空图层。
  function ensure(doc) {
    if (!doc) return doc;
    if (!doc.config || typeof doc.config !== 'object') doc.config = {};
    const z = clean(doc.config.zorder);
    doc.config.zorder = z.length ? z : DEFAULT_ZORDER.slice();
    return doc;
  }

  // 实际绘制/发轨顺序：与内核 effective_zorder 逐条一致。
  function effective(docOrCfg) {
    const base = list(docOrCfg);
    const explicitAms = base.some((l) => persistentActorLayer(l) > 0 && l !== 'AmS');
    const explicitBbs = base.some((l) => persistentBubbleLayer(l) > 0 && l !== 'BbS');
    const explicitDynamic = new Set(base.map(dynamicActorLayer).filter((n) => n > 0));
    const anyDynamic = explicitDynamic.size > 0;
    const out = [];
    const push = (layer) => { if (!out.includes(layer)) out.push(layer); };
    let pushedExtraDynamic = false;
    for (const layer of base) {
      if (anyDynamic && !pushedExtraDynamic && dynamicActorLayer(layer) > 0) {
        for (let n = MAX_DYNAMIC; n >= 4; n--) {
          if (!explicitDynamic.has(n)) push('Am' + n);
        }
        pushedExtraDynamic = true;
      }
      if (layer === 'AmS') {
        if (explicitAms) push('AmS1');
        else for (let n = 1; n <= MAX_PERSISTENT_SPRITES; n++) push('AmS' + n);
      } else if (layer === 'BbS') {
        if (explicitBbs) push('BbS1');
        else for (let n = 1; n <= MAX_PERSISTENT_BUBBLES; n++) push('BbS' + n);
      } else {
        push(layer);
      }
    }
    return out;
  }

  // 角色页默认预览：对齐 CTBPreviewCanvas.preview —— 只认 Am1 与 Bb，按 zorder 顺序决定叠放。
  function previewLayers(docOrCfg) {
    const out = [];
    for (const layer of list(docOrCfg)) {
      if (layer === 'Am1' && !out.includes('char')) out.push('char');
      else if (layer === 'Bb' && !out.includes('bubble')) out.push('bubble');
    }
    // 两项都没写时保留一个可用的默认顺序，避免整页空白；写了的按原版只画写到的层。
    return out.length ? out : ['char', 'bubble'];
  }

  // 立绘/气泡的图层槽位：优先用内核编译真值 `layer`，旧编译产物再按 persistent/slot 回退。
  function spriteLayer(sp) {
    const declared = String((sp && sp.layer) || '').trim();
    if (declared) return declared;
    const slot = Math.max(0, Math.floor(Number(sp && sp.slot) || 0));
    if (sp && sp.persistent) return 'AmS' + Math.min(MAX_PERSISTENT_SPRITES, slot + 1);
    return 'Am' + Math.min(MAX_DYNAMIC, slot + 1);
  }

  function bubbleLayer(b) {
    const declared = String((b && b.layer) || '').trim();
    if (declared) return declared;
    if (b && b.persistent) {
      const slot = Math.max(0, Math.floor(Number(b && b.slot) || 0));
      return 'BbS' + Math.min(MAX_PERSISTENT_BUBBLES, slot + 1);
    }
    return 'Bb';
  }

  // 舞台各图层的叠放顺序：按扩展后的 zorder 从下到上返回每个可渲染层。
  // 返回 [{ key, index }]；zorder 里没有写的层不参与绘制（同回声工坊 OutputType.render）。
  function stagePhases(docOrCfg) {
    const z = effective(docOrCfg);
    const out = [];
    for (let i = 0; i < z.length; i++) {
      if (isKnownStageLayer(z[i])) out.push({ key: z[i], index: i });
    }
    return out;
  }

  MW.EchoOrder = {
    DEFAULT_ZORDER, MAX_DYNAMIC, MAX_PERSISTENT_SPRITES, MAX_PERSISTENT_BUBBLES,
    list, effective, ensure, previewLayers, spriteLayer, bubbleLayer, stagePhases,
    dynamicActorLayer, persistentActorLayer, persistentBubbleLayer,
    isActorLayer, isPersistentActor, isBubbleLayer, isKnownStageLayer,
  };
})(window.MW);
