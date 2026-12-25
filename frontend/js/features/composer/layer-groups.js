/* Layer: feature (composer)
 * Responsibility: 演出台图层时间轴「模板折叠（AE 预合成）」「整合成文件夹（纯折叠收纳）」与整洁分组右键菜单：
 *                 - precompose/unprecompose：真实 type='组合' 预合成，保留独立嵌套渲染与 transform。
 *                 - wrapFolder/unwrapFolder/removeFromFolder：纯视觉折叠（存于 layer.extra.folder），零渲染与 z-order 影响。
 *                 - arrangeRows：在不改动 doc.layers 渲染顺序的前提下把同文件夹图层归组折叠显示。
 *                 - buildContextMenu/buildFolderMenu：整洁分组右键菜单 + 次级弹出菜单（不改 dialogs.js）。
 * Depends on: 注入的 esc / icon / E / showContext
 * Exposes: MW.Features.Composer.createLayerGroups(ctx)
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Composer = MW.Features.Composer || {};

  const LABEL_COLORS = [
    ['', '默认（按类型）'],
    ['blue', '湖蓝'],
    ['teal', '青绿'],
    ['green', '草绿'],
    ['amber', '琥珀橙'],
    ['purple', '紫罗兰'],
    ['red', '绯红'],
  ];

  function uid(prefix) {
    return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  }

  function createLayerGroups(ctx = {}) {
    const esc = ctx.esc || ((s) => String(s == null ? '' : s));
    const showCtx = ctx.showContext || ((x, y, items) => MW.showContext?.(x, y, items));
    const openFolders = new Set();

    function folderOf(l) {
      const f = l?.extra?.folder;
      return f && f.id ? f : null;
    }

    function ensureOpenState(doc) {
      const seen = new Set();
      for (const l of doc?.layers || []) {
        const f = folderOf(l);
        if (f && !seen.has(f.id)) {
          seen.add(f.id);
          if (f.open !== false) openFolders.add(f.id);
        }
      }
    }

    function isOpen(fid) {
      return openFolders.has(fid);
    }

    function toggle(doc, fid) {
      const next = !openFolders.has(fid);
      if (next) openFolders.add(fid); else openFolders.delete(fid);
      for (const l of doc?.layers || []) {
        if (l.extra?.folder?.id === fid) l.extra.folder.open = next;
      }
      return next;
    }

    function setAllOpen(doc, open) {
      const ids = new Set();
      for (const l of doc?.layers || []) {
        const f = folderOf(l);
        if (f) {
          ids.add(f.id);
          f.open = open;
        }
      }
      for (const id of ids) {
        if (open) openFolders.add(id); else openFolders.delete(id);
      }
    }

    function folderNameDefault(doc) {
      const names = new Set();
      for (const l of doc?.layers || []) {
        const f = folderOf(l);
        if (f?.name) names.add(f.name);
      }
      let i = 1;
      while (names.has(`图层文件夹 ${i}`)) i++;
      return `图层文件夹 ${i}`;
    }

    function precompNameDefault(doc) {
      let i = 1;
      while ((doc?.layers || []).some((l) => l.name === `折叠模板 ${i}`)) i++;
      return `折叠模板 ${i}`;
    }

    function wrapFolder(doc, ids, name) {
      if (!doc || !Array.isArray(ids) || !ids.length) return null;
      const targets = doc.layers.filter((l) => ids.includes(l.id));
      if (!targets.length) return null;
      const fid = uid('fld');
      const finalName = String(name || '').trim() || folderNameDefault(doc);
      for (const l of targets) {
        l.extra = l.extra || {};
        l.extra.folder = { id: fid, name: finalName, open: true };
      }
      openFolders.add(fid);
      return { id: fid, name: finalName, count: targets.length };
    }

    function unwrapFolder(doc, fid) {
      if (!doc || !fid) return 0;
      let n = 0;
      for (const l of doc.layers) {
        if (l.extra?.folder?.id === fid) {
          delete l.extra.folder;
          n++;
        }
      }
      openFolders.delete(fid);
      return n;
    }

    function removeFromFolder(doc, ids) {
      if (!doc || !Array.isArray(ids)) return 0;
      let n = 0;
      for (const l of doc.layers) {
        if (ids.includes(l.id) && l.extra?.folder) {
          delete l.extra.folder;
          n++;
        }
      }
      return n;
    }

    function renameFolder(doc, fid, name) {
      const clean = String(name || '').trim();
      if (!doc || !fid || !clean) return false;
      let hit = false;
      for (const l of doc.layers) {
        if (l.extra?.folder?.id === fid) {
          l.extra.folder.name = clean;
          hit = true;
        }
      }
      return hit;
    }

    function setFolderFlag(doc, fid, key, value) {
      if (!doc || !fid) return 0;
      let n = 0;
      for (const l of doc.layers) {
        if (l.extra?.folder?.id !== fid) continue;
        if (key === 'hidden') l.hidden = !!value;
        else if (key === 'lock') l.lock = !!value;
        else if (key === 'solo') {
          l.extra = l.extra || {};
          if (value) l.extra.solo = true; else delete l.extra.solo;
        }
        n++;
      }
      return n;
    }

    function precompose(doc, ids, name, makeLayer, validateGroups) {
      if (!doc || !Array.isArray(ids) || !ids.length) throw Error('请先选择要折叠的图层');
      const next = structuredClone(doc);
      const picked = next.layers.filter((l) => ids.includes(l.id));
      if (!picked.length) throw Error('未找到可折叠的图层');
      if (picked.some((l) => l.lock)) throw Error('所选图层包含已锁定图层，请先解锁');
      if (next.layers.length >= 256) throw Error('单个模板最多 256 层');
      const commonParent = picked[0].parent || 0;
      if (picked.some((l) => (l.parent || 0) !== commonParent)) {
        throw Error('跨层级图层无法直接预合成，请先选择同一层级内的图层');
      }
      const minA = Math.min(...picked.map((l) => l.a ?? 0));
      const maxB = Math.max(...picked.map((l) => l.b ?? next.n));
      const finalName = String(name || '').trim() || precompNameDefault(next);
      const topIdx = Math.max(...picked.map((l) => next.layers.indexOf(l)));
      const g = makeLayer(next, '组合', '', minA, maxB, '', finalName);
      g.name = finalName;
      g.parent = commonParent;
      g.off = false;
      // 保留成员一致的非「正常」混合模式（如滤色视频），防止透明预合成缓冲烘出黑底遮挡下方舞台
      const visualBlends = [...new Set(picked.filter((l) => l.type !== '效果' && l.type !== '音效').map((l) => l.blend || '正常'))];
      if (visualBlends.length === 1 && visualBlends[0] !== '正常') g.blend = visualBlends[0];
      g.extra = { precomp: true };
      next.layers.splice(next.layers.indexOf(g), 1);
      const pickedIds = new Set(picked.map((l) => l.id));
      for (const l of picked) {
        l.parent = g.id;
        if (l.extra?.folder) delete l.extra.folder;
      }
      // 关联在被折叠图层上的效果跟随子层渲染，无需改动 target；保持在原位置即可。
      const insertAt = Math.min(next.layers.length, topIdx + 1);
      next.layers.splice(insertAt, 0, g);
      validateGroups(next.layers);
      // 校验是否无空孤儿引用的目标效果跨父级
      for (const l of next.layers) {
        if (l.type === '效果' && l.target && pickedIds.has(l.target) && (l.parent || 0) !== commonParent && (l.parent || 0) !== g.id) {
          l.parent = 0;
        }
      }
      return { next, group: g, count: picked.length };
    }

    function unprecompose(doc, compId) {
      const comp = doc?.layers.find((l) => l.id === compId && l.type === '组合');
      if (!comp) return null;
      const children = doc.layers.filter((l) => l.parent === comp.id);
      if (children.some((x) => x.lock) || doc.layers.some((x) => x.target === comp.id && x.lock)) {
        throw Error('请先解锁预合成内的成员和关联效果');
      }
      for (const c of children) c.parent = comp.parent || 0;
      doc.layers = doc.layers.filter((x) => x !== comp && x.target !== comp.id);
      return { children, firstId: children[0]?.id || 0, compName: comp.name };
    }

    // 把按显示顺序排列（rows.slice().reverse()）的图层列表按文件夹分组显示，绝不改变底层 doc.layers 顺序
    function arrangeRows(displayRows, doc) {
      ensureOpenState(doc);
      const groups = new Map();
      for (const l of displayRows) {
        const f = folderOf(l);
        if (!f) continue;
        if (!groups.has(f.id)) {
          groups.set(f.id, { id: f.id, name: f.name || '图层文件夹', members: [] });
        }
        groups.get(f.id).members.push(l);
      }
      const emitted = new Set();
      const out = [];
      let num = 0;
      for (const l of displayRows) {
        const f = folderOf(l);
        if (!f) {
          out.push({ kind: 'layer', layer: l, displayIdx: ++num, inFolderId: null, folderLast: false });
          continue;
        }
        if (emitted.has(f.id)) continue;
        emitted.add(f.id);
        const grp = groups.get(f.id);
        const open = openFolders.has(f.id);
        const a = Math.min(...grp.members.map((m) => m.a ?? 0));
        const b = Math.max(...grp.members.map((m) => m.b ?? doc.n));
        out.push({
          kind: 'folder',
          id: f.id,
          name: grp.name,
          open,
          count: grp.members.length,
          a,
          b,
          allHidden: grp.members.every((m) => !!m.hidden),
          anySolo: grp.members.some((m) => !!m.extra?.solo),
          allLocked: grp.members.every((m) => !!m.lock),
          memberIds: grp.members.map((m) => m.id),
          color: grp.members.find((m) => m.extra?.colorTag)?.extra.colorTag || '',
        });
        if (open) {
          grp.members.forEach((m, mi) => {
            out.push({
              kind: 'layer',
              layer: m,
              displayIdx: ++num,
              inFolderId: f.id,
              folderLast: mi === grp.members.length - 1,
            });
          });
        }
      }
      return out;
    }

    function buildContextMenu({ x, y, doc, layer: l, selectedIds, now, canSplit, hasCopiedKey, hasCopiedFx = false, canUndo, canRedo, fxCount = 0, showFxRows = false, buildEffectMenu, onCmd, onUndo, onRedo }) {
      const multi = selectedIds && selectedIds.length > 1;
      const countTxt = multi ? `（${selectedIds.length} 层）` : '';
      const hasAnyFolder = (doc?.layers || []).some((z) => !!folderOf(z));
      const inFolder = !!folderOf(l);
      const isComp = l?.type === '组合';
      const isVisual = l && ['角色', '常驻立绘', '场景', '视频', '文字'].includes(l.type);

      const main = [];
      if (l) {
        if (isVisual && !multi) {
          main.push({ label: '选择图片 / 素材…', icon: 'image', action: () => onCmd('pickLayerAsset', l.id) });
        }
        main.push({ label: `模板折叠（预合成）${countTxt}…`, icon: 'boxes', disabled: !!l.lock && !multi, action: () => onCmd('precompose', l.id) });
        if (isComp && !multi) {
          main.push({ label: '打开折叠模板', icon: 'layers', action: () => onCmd('openPrecomp', l.id) });
          main.push({ label: '解开模板折叠', icon: 'undo', action: () => onCmd('unprecompose', l.id) });
        }
        main.push({ label: `整合成文件夹${countTxt}…`, icon: 'folder', action: () => onCmd('wrapFolder', l.id) });
        if (inFolder) {
          main.push({ label: `移出文件夹${countTxt}`, icon: 'arrow-up', action: () => onCmd('removeFromFolder', l.id) });
        }
        if (!['效果', '组合'].includes(l.type) && !multi) {
          main.push({ label: l.extra?.isContainer ? '取消容器定义' : '定义为容器（模板可替换）', icon: 'pin', action: () => onCmd('defineContainer', l.id) });
        }
        main.push({ sep: true });
        if (!multi) {
          main.push({ label: '复制图层', icon: 'copy', kbd: 'Ctrl+D', action: () => onCmd('copy', l.id) });
          if (canSplit) main.push({ label: '在播放头处拆分', icon: 'scissors', kbd: 'Ctrl+Shift+D', action: () => onCmd('splitLayer', l.id) });
          main.push({ label: '记录关键帧', icon: 'pin', disabled: !!l.lock, action: () => onCmd('key', l.id) });
        }

        const transformSub = [
          { label: '居中到画布', icon: 'image', disabled: !!l.lock, action: () => onCmd('fitCenter', l.id) },
          { label: '适配画布大小', icon: 'image', kbd: 'Ctrl+Alt+F', disabled: !!l.lock, action: () => onCmd('fitComp', l.id) },
          { label: '重置锚点到中心', icon: 'crosshair', kbd: 'Ctrl+Alt+Home', disabled: !!l.lock, action: () => onCmd('resetAnchor', l.id) },
          { sep: true },
          { label: '旋转 +90°', icon: 'refresh', disabled: !!l.lock, action: () => onCmd('rotateBy', '90') },
          { label: '旋转 -90°', icon: 'refresh', disabled: !!l.lock, action: () => onCmd('rotateBy', '-90') },
          { sep: true },
          { label: '重置变换（居中/100%）', icon: 'refresh', disabled: !!l.lock, action: () => onCmd('resetTransform', l.id) },
        ];

        const arrangeSub = [
          { label: '置顶', icon: 'arrow-up', disabled: !!l.lock, action: () => onCmd('moveTop', l.id) },
          { label: '上移一层', icon: 'arrow-up', kbd: 'Alt+↑', disabled: !!l.lock, action: () => onCmd('up', l.id) },
          { label: '下移一层', icon: 'arrow-down', kbd: 'Alt+↓', disabled: !!l.lock, action: () => onCmd('down', l.id) },
          { label: '置底', icon: 'arrow-down', disabled: !!l.lock, action: () => onCmd('moveBottom', l.id) },
          { sep: true },
          { label: '入点裁到播放头', icon: 'chevron-right', kbd: 'Alt+[', disabled: !!l.lock, action: () => onCmd('markIn', l.id) },
          { label: '出点裁到播放头', icon: 'chevron-left', kbd: 'Alt+]', disabled: !!l.lock, action: () => onCmd('markOut', l.id) },
          { label: '把图层移到播放头', icon: 'clock', kbd: '[', disabled: !!l.lock, action: () => onCmd('moveToPlayhead', l.id) },
          { label: '出点移到播放头', icon: 'chevron-left', kbd: ']', disabled: !!l.lock, action: () => onCmd('alignOutToPlayhead', l.id) },
          { label: '铺到场景末尾', icon: 'clock', disabled: !!l.lock, action: () => onCmd('fill', l.id) },
          { sep: true },
          { label: '跳到图层入点', icon: 'chevron-right', action: () => onCmd('seekLayerStart', l.id) },
          { label: '跳到图层出点', icon: 'chevron-left', action: () => onCmd('seekLayerEnd', l.id) },
          { sep: true },
          { label: '重置变换（居中/100%）', icon: 'refresh', disabled: !!l.lock, action: () => onCmd('resetTransform', l.id) },
          { label: '适配画布居中', icon: 'image', disabled: !!l.lock, action: () => onCmd('fitCenter', l.id) },
        ];

        const timeSub = [
          { label: '时间伸缩…', icon: 'clock', disabled: !!l.lock, action: () => onCmd('timeStretch', l.id) },
          { label: '反向关键帧', icon: 'refresh', disabled: !!l.lock, action: () => onCmd('reverseKeys', l.id) },
          { label: '在当前帧定格', icon: 'pin', disabled: !!l.lock, action: () => onCmd('freezeFrame', l.id) },
          { sep: true },
          { label: '入点裁到播放头', icon: 'chevron-right', kbd: 'Alt+[', disabled: !!l.lock, action: () => onCmd('markIn', l.id) },
          { label: '出点裁到播放头', icon: 'chevron-left', kbd: 'Alt+]', disabled: !!l.lock, action: () => onCmd('markOut', l.id) },
        ];

        const keySub = [
          { label: '缓入缓出（Easy Ease）', icon: 'sparkle', kbd: 'F9', disabled: !!l.lock, action: () => onCmd('easyEase', l.id) },
          { label: '缓入（Ease In）', icon: 'sparkle', kbd: 'Shift+F9', disabled: !!l.lock, action: () => onCmd('easeIn', l.id) },
          { label: '缓出（Ease Out）', icon: 'sparkle', kbd: 'Ctrl+Shift+F9', disabled: !!l.lock, action: () => onCmd('easeOut', l.id) },
          { sep: true },
          { label: '全部设为缓入缓出', icon: 'sparkle', disabled: !!l.lock, action: () => onCmd('batchEase', '平滑') },
          { label: '全部设为线性', icon: 'sparkle', disabled: !!l.lock, action: () => onCmd('batchEase', '匀速') },
          { label: '全部设为保持', icon: 'sparkle', disabled: !!l.lock, action: () => onCmd('batchEase', '保持') },
          { sep: true },
          { label: '反向关键帧', icon: 'refresh', disabled: !!l.lock, action: () => onCmd('reverseKeys', l.id) },
          { label: '清除多余关键帧', icon: 'trash', danger: true, disabled: !!l.lock, action: () => onCmd('clearKeys', l.id) },
        ];

        const labelSub = LABEL_COLORS.map(([k, label]) => ({
          label,
          swatch: k,
          checked: (l.extra?.colorTag || '') === k,
          action: () => onCmd('setColorTag', `${l.id}:${k}`),
        }));

        const moreSub = [
          { label: '重命名图层…', icon: 'text', disabled: multi, action: () => onCmd('renameLayer', l.id) },
          { label: '色标标签', icon: 'sparkle', children: labelSub },
          { label: `全选同类「${l.type}」`, icon: 'layers', action: () => onCmd('selectSameType', l.id) },
          { sep: true },
          { label: '复制当前关键帧', icon: 'copy', kbd: 'Ctrl+C', action: () => onCmd('copyKey', l.id) },
          { label: '粘贴关键帧', icon: 'pin', kbd: 'Ctrl+V', disabled: !!l.lock || !hasCopiedKey, action: () => onCmd('pasteKey', l.id) },
          { label: '复制图层效果', icon: 'copy', disabled: !fxCount, action: () => onCmd('copyFx', l.id) },
          { label: '粘贴图层效果', icon: 'sparkle', disabled: !!l.lock || !hasCopiedFx, action: () => onCmd('pasteFx', l.id) },
          { label: '另存为动画预设…', icon: 'save', action: () => onCmd('saveAnimPreset', l.id) },
          { sep: true },
          { label: '上一关键帧', icon: 'chevron-left', kbd: 'J', action: () => onCmd('prevKey', l.id) },
          { label: '下一关键帧', icon: 'chevron-right', kbd: 'K', action: () => onCmd('nextKey', l.id) },
          ...(fxCount ? [
            { sep: true },
            { label: `${showFxRows ? '收起' : '展开'} FX 子层（${fxCount}）`, icon: 'sparkle', action: () => onCmd('toggleFxRows') },
          ] : []),
          ...(hasAnyFolder ? [
            { sep: true },
            { label: '展开全部文件夹', icon: 'chevron-down', action: () => onCmd('expandFolders') },
            { label: '收起全部文件夹', icon: 'chevron-right', action: () => onCmd('collapseFolders') },
          ] : []),
        ];

        const presetSub = [
          { label: '水平翻转（预设效果）', icon: 'blend', action: () => onCmd('fx', 'transform.flipX') },
          { label: '垂直翻转（预设效果）', icon: 'blend', action: () => onCmd('fx', 'transform.flipY') },
          { sep: true },
          { label: '调整图层（Adjustment）', icon: 'sparkle', action: () => onCmd('adjustLayer') },
          { label: '回忆色调调整图层', icon: 'wand', action: () => onCmd('memoryStack') },
        ];
        main.push({ sep: true });
        if (typeof buildEffectMenu === 'function') {
          main.push({ label: '效果', icon: 'wand', children: buildEffectMenu() });
        }
        main.push({ label: '添加预设效果 ▸', icon: 'sparkle', children: presetSub });
        main.push({ label: '变换', icon: 'crosshair', children: transformSub });
        main.push({ label: '时间', icon: 'clock', children: timeSub });
        main.push({ label: '关键帧', icon: 'pin', children: keySub });
        main.push({ label: '排列与时间 ▸', icon: 'clock', children: arrangeSub });
        main.push({ label: '整理与视图 ▸', icon: 'sparkle', children: moreSub });
        main.push({ sep: true });
        main.push({ label: l.hidden ? '显示图层' : '隐藏图层', icon: 'eye', action: () => onCmd('eye', l.id) });
        main.push({ label: l.lock ? '解锁图层' : '锁定图层', icon: 'lock', action: () => onCmd('lock', l.id) });
        if (!isComp && !multi) {
          main.push({ label: '移到候场', icon: 'layers', disabled: !!l.lock, action: () => onCmd('park', l.id) });
        }
        main.push({ label: `删除图层${countTxt}`, icon: 'trash', danger: true, disabled: !!l.lock && !multi, action: () => onCmd('removeSelected', l.id) });
      } else {
        main.push(...['场景', '角色', '常驻立绘', '视频', '文字', '音效'].map((type) => ({ label: `添加${type}容器`, icon: 'plus', action: () => onCmd('add', type) })));
        main.push({ label: '添加调整图层（Adjustment）', icon: 'sparkle', action: () => onCmd('adjustLayer') });
        main.push({ label: '添加纯色图层（Solid）', icon: 'image', action: () => onCmd('solidLayer') });
        main.push({ label: '添加空对象（Null Object）', icon: 'crosshair', action: () => onCmd('nullObject') });
        if (hasAnyFolder) {
          main.push({ sep: true });
          main.push({ label: '展开全部文件夹', icon: 'chevron-down', action: () => onCmd('expandFolders') });
          main.push({ label: '收起全部文件夹', icon: 'chevron-right', action: () => onCmd('collapseFolders') });
        }
        main.push({ sep: true });
        main.push({ label: '撤销', icon: 'undo', disabled: !canUndo, action: onUndo });
        main.push({ label: '重做', icon: 'redo', disabled: !canRedo, action: onRedo });
      }
      return main;
    }

    // 时间轴/图层区空白处右键：仿 AE「新建图层 ▸」基础图层（调整/纯色/空对象）与预设效果。
    function buildTimelineMenu({ doc, now, markerCount = 0, fxCount = 0, showFxRows = false, onCmd, onUndo, onRedo, canUndo, canRedo }) {
      const frame = `第 ${now} 帧`;
      const containerSub = ['场景', '角色', '常驻立绘', '视频', '文字', '音效'].map((type) => ({
        label: `添加${type}容器`,
        icon: 'plus',
        action: () => onCmd('add', type),
      }));
      const newSub = [
        { label: '调整图层（Adjustment Layer）', icon: 'sparkle', kbd: 'G', action: () => onCmd('adjustLayer') },
        { label: '纯色图层（Solid Layer）', icon: 'image', action: () => onCmd('solidLayer') },
        { label: '空对象（Null Object）', icon: 'crosshair', action: () => onCmd('nullObject') },
        { sep: true },
        { label: '场景 / 角色 / 文字等容器…', icon: 'plus', children: containerSub },
      ];
      const presetSub = [
        { label: '水平翻转（预设效果）', icon: 'blend', action: () => onCmd('fx', 'transform.flipX') },
        { label: '垂直翻转（预设效果）', icon: 'blend', action: () => onCmd('fx', 'transform.flipY') },
        { sep: true },
        { label: '调整图层 · 回忆色调', icon: 'wand', action: () => onCmd('memoryStack') },
      ];
      const hasAnyFolder = (doc?.layers || []).some((z) => !!folderOf(z));
      const main = [
        { label: `新建图层 ▸（${frame}）`, icon: 'plus', children: newSub },
        { label: '新建预设效果 ▸', icon: 'sparkle', children: presetSub },
        { sep: true },
        { label: `在此帧添加标记（Marker · ${frame}）`, icon: 'pin', kbd: 'M', action: () => onCmd('addMarkerAt', now) },
        ...(markerCount ? [
          { label: '上一标记', icon: 'chevron-left', kbd: 'Ctrl+Shift+M', action: () => onCmd('prevMarker') },
          { label: '下一标记', icon: 'chevron-right', kbd: 'Shift+M', action: () => onCmd('nextMarker') },
        ] : []),
        ...(fxCount ? [{ label: `${showFxRows ? '收起' : '展开'} FX 子层（${fxCount}）`, icon: 'sparkle', action: () => onCmd('toggleFxRows') }] : []),
        { sep: true },
        { label: '合成设置…', icon: 'settings', kbd: 'Ctrl+K', action: () => onCmd('compSettings') },
        { label: '全选可见图层', icon: 'layers', kbd: 'Ctrl+A', action: () => onCmd('selectAllLayers') },
        { sep: true },
      ];
      if (hasAnyFolder) {
        main.push({ label: '展开全部文件夹', icon: 'chevron-down', action: () => onCmd('expandFolders') });
        main.push({ label: '收起全部文件夹', icon: 'chevron-right', action: () => onCmd('collapseFolders') });
        main.push({ sep: true });
      }
      main.push({ label: '撤销', icon: 'undo', disabled: !canUndo, action: onUndo });
      main.push({ label: '重做', icon: 'redo', disabled: !canRedo, action: onRedo });
      return main;
    }

    function buildFolderMenu({ folder, onCmd }) {
      return [
        { label: folder.open ? '收起文件夹' : '展开文件夹', icon: folder.open ? 'chevron-right' : 'chevron-down', action: () => onCmd('toggleFolder', folder.id) },
        { label: '重命名文件夹…', icon: 'text', action: () => onCmd('renameFolder', folder.id) },
        { sep: true },
        { label: folder.allHidden ? '全部显示' : '全部隐藏', icon: 'eye', action: () => onCmd('folderFlag', `${folder.id}:hidden:${folder.allHidden ? 0 : 1}`) },
        { label: folder.allLocked ? '全部解锁' : '全部锁定', icon: 'lock', action: () => onCmd('folderFlag', `${folder.id}:lock:${folder.allLocked ? 0 : 1}`) },
        { sep: true },
        { label: '转为模板折叠（预合成）', icon: 'boxes', disabled: !!folder.allLocked, action: () => onCmd('folderToPrecomp', folder.id) },
        { label: '解散文件夹（保留图层）', icon: 'trash', danger: true, action: () => onCmd('unwrapFolder', folder.id) },
      ];
    }

    return {
      LABEL_COLORS,
      folderOf,
      isOpen,
      toggle,
      setAllOpen,
      folderNameDefault,
      precompNameDefault,
      wrapFolder,
      unwrapFolder,
      removeFromFolder,
      renameFolder,
      setFolderFlag,
      precompose,
      unprecompose,
      arrangeRows,
      buildContextMenu,
      buildFolderMenu,
      buildTimelineMenu,
      esc,
    };
  }

  MW.Features.Composer.createLayerGroups = createLayerGroups;
})();
