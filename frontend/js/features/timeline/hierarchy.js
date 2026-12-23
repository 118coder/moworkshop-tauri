/* Layer: features/timeline
 * Responsibility: 轨道层级树构建（outer/root/flat）、图层槽位键、分组展开状态、筛选/图层过滤、轨道头 gutter HTML 构建。
 * Depends on: window.MW（MW.S、MW.Sequences、MW.EchoOrder）；由 timeline.js 注入
 *            layerLabelInfo / soundInfo / TrackState / TRACK_LIMIT / CUSTOM_LAYER_LABEL / esc / icon / $ /
 *            layerLaneVisible / render / getLanesEl。
 * Exposes: MW.Features.Timeline.createHierarchy(ctx) -> { expandedNodes, expansionKey, nodeExpanded, toggleExpand,
 *          scriptDisplayName, spriteLayerKey, bubbleLayerKey, buildHierarchy, lanes, registerLaneProvider,
 *          filterTokens, laneMatchesFilter, filterTreeNode, applyLayerModeNode, collectRows, buildGutterHTML }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Timeline = MW.Features.Timeline || {};

  function createHierarchy(ctx) {
    const {
      layerLabelInfo, soundInfo, TrackState, TRACK_LIMIT, CUSTOM_LAYER_LABEL,
      esc, icon, $, layerLaneVisible, render, getLanesEl,
    } = ctx;

    /* ---------------- 层级轨道树（根 → 普通轨道分组 → 子轨道） ---------------- */
    // 展开状态只记在当前会话（不写 localStorage/剧本）。根默认展开，分组默认收起。
    const expandedNodes = new Map();
    function expansionKey(node) { return node.kind === 'root' ? 'root' : node.group; }
    function nodeExpanded(node, allTracks) {
      if (allTracks) return true;
      if (node.kind === 'root') return expandedNodes.get('root') !== false;
      if (node.kind === 'group') return expandedNodes.get(node.group) === true;
      return true;
    }
    function toggleExpand(key) {
      if (!key) return;
      if (MW.S.ui.timelineMode === 'pro') {
        MW.toast?.('全轨道模式固定展开全部轨道，切回「普通」可折叠分组', 'ok', 2000);
        return;
      }
      const cur = key === 'root' ? expandedNodes.get('root') !== false : expandedNodes.get(key) === true;
      expandedNodes.set(key, !cur);
      render();
    }

    function scriptDisplayName(tl) {
      const doc = MW.S.doc || {}, src = MW.S.source || {};
      const raw = String(src.episode || doc.meta?.name || doc.meta?.title || tl?.chapters?.[0]?.title || '').trim();
      return raw || '未命名';
    }
    function spriteLayerKey(sp) {
      return MW.EchoOrder?.spriteLayer?.(sp)
        || String(sp?.layer || '').trim()
        || (sp?.persistent ? 'AmS' + ((Number(sp?.slot) || 0) + 1) : 'Am' + ((Number(sp?.slot) || 0) + 1));
    }
    function bubbleLayerKey(b) {
      return MW.EchoOrder?.bubbleLayer?.(b)
        || String(b?.layer || '').trim()
        || (b?.persistent ? 'BbS' + ((Number(b?.slot) || 0) + 1) : 'Bb');
    }
    function layerLaneDef(key) {
      const info = layerLabelInfo(key);
      const name = key === 'Bb' ? '普通气泡 Bb'
        : /^BbS/.test(key) ? '常驻气泡 ' + key
          : /^AmS/.test(key) ? '常驻立绘 ' + key
            : /^Am/.test(key) ? '角色立绘 ' + key : key;
      return {
        kind: 'lane', id: 'layer:' + key, name, icon: key.startsWith('Bb') ? 'bubble' : 'user', h: 28,
        layerKey: key, layerGroup: info.group, layerHint: info.hint,
      };
    }
    function leafLane(id, name, icon, h, extra = {}) {
      return { kind: 'lane', id, name, icon, h, ...extra };
    }
    /** 可扩展轨道提供器注册表：未来新增音频波形轨/口型轨/镜头曲线轨等均无需改写 core render()。 */
    const laneProviders = [];
    function registerLaneProvider(provider) {
      if (!provider || typeof provider.build !== 'function' || !provider.id) return false;
      const idx = laneProviders.findIndex((p) => p.id === provider.id);
      if (idx >= 0) laneProviders[idx] = provider;
      else laneProviders.push(provider);
      laneProviders.sort((a, b) => (a.order ?? 100) - (b.order ?? 100));
      if (MW.S.mode === 'pro' && getLanesEl()) render();
      return true;
    }

    /**
     * 构建完整轨道树：
     * - outer：总剪辑台/全局字幕等置顶轨道（保持既有行为）
     * - root：根轨道（data-lane=main，承载主线片段）+ 并行轨/章节/检定 + 6 个普通轨道分组
     * - flat：所有叶子轨道（供 addTrack 等旧调用）
     * 普通立绘层 / 气泡 / 常驻立绘层 3 个分组的顺序按 config.zorder 动态计算；
     * 特殊层固定最上，音效层/音乐层固定底部。
     */
    function buildHierarchy() {
      const tl = MW.S.tl;
      const order = MW.EchoOrder?.effective?.(MW.S.doc) || [];
      const rank = (key) => { const i = order.indexOf(key); return i < 0 ? 999 : i; };
      const sortByRank = (keys) => [...keys].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));

      // 置顶：总剪辑台/全局轨（原有 outer 行为）
      const outer = [];
      const seq = tl?.sequences || [];
      if (seq.length) {
        for (const track of [...new Set(seq.map((c) => c.track))].sort((a, b) => a - b)) {
          outer.push(leafLane('seq:' + track, track ? '剧本轨 ' + track : '主剧本', 'book', 34));
        }
      }
      for (const [kind, name] of Object.entries(MW.Sequences.globalKinds || {})) {
        if (tl?.cues?.some((c) => c.id === 'global.' + kind)) outer.push(leafLane('global.' + kind, name, 'layers', 30));
      }

      // 实际出现过的图层槽位
      const usedSpriteKeys = new Set(), usedBubbleKeys = new Set();
      for (const seg of tl?.segments || []) {
        if (!seg.frames) continue;
        for (const sp of seg.scene?.sprites || []) if ((sp.alpha ?? 100) > 0) usedSpriteKeys.add(spriteLayerKey(sp));
        for (const b of seg.scene?.bubbles || []) usedBubbleKeys.add(bubbleLayerKey(b));
      }
      const dynKeys = sortByRank([...usedSpriteKeys].filter((k) => /^Am(?:[1-9]|10)$/.test(k)));
      const amsKeys = sortByRank([...usedSpriteKeys].filter((k) => /^AmS\d*$/.test(k)));
      const bbsKeys = sortByRank([...usedBubbleKeys].filter((k) => /^BbS\d*$/.test(k)));

      // 1. 特殊层：视频 / 演出效果 / 调整图层
      const specialChildren = [
        leafLane('video', '视频', 'film', 28),
        leafLane('event', '演出效果', 'sparkle', 28),
        leafLane('adjust', '调整图层', 'wand', 28),
      ];

      // 2. 普通立绘层：图片 + 动态角色槽位（只列实际出现的；没有槽位时用 cast 角色立绘占位）
      const spriteChildren = [leafLane('bg', '图片', 'image', 28), ...dynKeys.map(layerLaneDef)];
      if (dynKeys.length === 0) spriteChildren.push(leafLane('cast', '角色立绘', 'user', 28, { placeholder: true }));
      const normalGroup = {
        kind: 'group', id: 'group:normal-sprite', group: 'normal-sprite', name: '普通立绘层', icon: 'user', h: 28,
        children: spriteChildren,
      };

      // 3. 气泡：普通气泡 Bb + 常驻气泡 BbS*（保持现有图层测试的 layer:Bb / layer:BbS*），槽位顺序同样按 zorder rank
      const bubbleKeys = sortByRank([...new Set(['Bb', ...bbsKeys])]);
      const bubbleChildren = bubbleKeys.map(layerLaneDef);
      const bubbleGroup = {
        kind: 'group', id: 'group:bubble', group: 'bubble', name: '气泡', icon: 'bubble', h: 28,
        children: bubbleChildren,
      };

      // 4. 常驻立绘层：常驻立绘 AmS* + 图片（映射 props）+ 线索（占位）
      const persistChildren = [
        ...amsKeys.map(layerLaneDef),
        leafLane('persistent-image', '图片', 'image', 28),
        leafLane('clue', '线索', 'list-checks', 28),
      ];
      const persistentGroup = {
        kind: 'group', id: 'group:persistent-sprite', group: 'persistent-sprite', name: '常驻立绘层', icon: 'user', h: 28,
        children: persistChildren,
      };

      // 5. 音效层：音效 + 对白配音（若有）
      const sfxChildren = [leafLane('sfx', '音效', 'music', 28)];
      const hasVoice = (tl?.segments || []).some((s) => { const si = soundInfo(s); return si.recorded || si.pending; });
      if (hasVoice) sfxChildren.push(leafLane('voice', '对白配音', 'music', 30));
      const sfxGroup = {
        kind: 'group', id: 'group:sfx', group: 'sfx', name: '音效层', icon: 'music', h: 28,
        children: sfxChildren,
      };

      // 6. 音乐层：只显示 BGM 区间
      const musicGroup = {
        kind: 'group', id: 'group:music', group: 'music', name: '音乐层', icon: 'music', h: 28,
        children: [leafLane('music', '音乐', 'music', 28)],
      };

      // 三个普通层分组按各自成员在当前 zorder 的 rank 排序（rank 越小越靠上）
      const groupRank = (keys, fallback) => {
        const list = keys.length ? keys : fallback;
        return list.length ? Math.min(...list.map(rank)) : 9999;
      };
      const normalRank = groupRank(dynKeys, ['BG1', 'BG2']);
      const bubbleRank = groupRank(['Bb', ...bbsKeys], ['Bb']);
      const persistRank = groupRank(amsKeys, ['AmS1']);
      const baseOrder = { 'normal-sprite': 0, bubble: 1, 'persistent-sprite': 2 };
      const dynamicGroups = [
        { rank: normalRank, group: 'normal-sprite', node: normalGroup },
        { rank: bubbleRank, group: 'bubble', node: bubbleGroup },
        { rank: persistRank, group: 'persistent-sprite', node: persistentGroup },
      ].sort((a, b) => a.rank - b.rank || baseOrder[a.group] - baseOrder[b.group]).map((x) => x.node);
      const specialGroup = {
        kind: 'group', id: 'group:special', group: 'special', name: '特殊层', icon: 'sparkle', h: 28,
        children: specialChildren,
      };
      const groups = [specialGroup, ...dynamicGroups, sfxGroup, musicGroup];
      for (const provider of laneProviders) {
        try {
          const extra = provider.build({ tl, doc: MW.S.doc, order, rank });
          if (Array.isArray(extra)) {
            for (const g of extra) if (g && g.id) groups.push(g);
          } else if (extra && extra.id) {
            groups.push(extra);
          }
        } catch (err) {
          console.warn('[Timeline.laneProvider]', provider.id, err);
        }
      }

      // 根轨道（主线片段 + 可折叠子轨道/分组）
      const maxTrack = (tl && tl.maxTrack) || 0;
      const trackMap = TrackState.read();
      const customTracks = TrackState.customTracks();
      const customSet = new Set(customTracks.map((c) => c.n));
      const marked = Math.max(0, ...Object.keys(trackMap).map(Number).filter((n) => n <= TRACK_LIMIT));
      const rootChildren = [];
      const hasParallel = maxTrack > 0 || marked > 0 || customTracks.length > 0 || (tl?.stmts || []).some((s) => (s.track || 0) > 0);
      if (hasParallel) {
        for (let t = 1; t <= Math.min(TRACK_LIMIT, Math.max(maxTrack, marked, 1)); t++) {
          if (customSet.has(t)) continue;
          rootChildren.push(leafLane('trk:' + t, '轨道 ' + t, 'layers', 30, { track: t }));
        }
        for (const ct of customTracks) {
          rootChildren.push(leafLane('trk:' + ct.n, ct.name || ('自定义轨道 ' + ct.n), 'layers', 30, { track: ct.n, custom: true, customLayer: ct.layer || 'above-bg' }));
        }
      }
      if (tl?.segments.some((s) => s.scene.dice || Object.keys(s.scene.hp || {}).length)) {
        rootChildren.push(leafLane('replay', '检定与血量', 'sparkle', 32));
      }
      rootChildren.push(...groups);
      const root = {
        kind: 'root', id: 'main', group: 'root', name: '剧本 · ' + scriptDisplayName(tl), icon: 'book', h: 36,
        children: rootChildren,
      };

      // 全部叶子（含根自身，用于图层 key / 过滤 / 旧 addTrack）
      const flat = [];
      const walkLeaves = (node, out) => {
        if (!node) return;
        if (node.kind === 'lane' || node.kind === 'root') out.push(node);
        if (node.children) for (const c of node.children) walkLeaves(c, out);
      };
      for (const l of outer) flat.push(l);
      walkLeaves(root, flat);
      return { outer, root, flat };
    }
    function lanes() { return buildHierarchy().flat; }

    function filterTokens() {
      const raw = String($('#tlFilter')?.value || '').trim();
      return raw ? raw.split(',').map((s) => s.trim()).filter(Boolean) : null;
    }
    /** 原 #tlFilter 选项映射到新层级轨道（父组只要包含匹配子轨就会显示）。 */
    function laneMatchesFilter(lane) {
      const tokens = filterTokens();
      if (!tokens) return true;
      const id = lane.id || '';
      const dynSprite = /^layer:Am(?:[1-9]|10)$/.test(id);
      const persistSprite = /^layer:AmS\d*$/.test(id);
      const persistBubble = /^layer:BbS\d*$/.test(id);
      return tokens.some((tok) => {
        if (tok === 'main' || tok === 'dialog') return id === 'main' || id === 'dialog';
        if (tok === 'voice') return id === 'voice';
        if (tok === 'cast') return id === 'cast' || dynSprite || persistSprite;
        if (tok === 'location') return id === 'location' || persistBubble;
        if (tok === 'bg') return id === 'bg' || id === 'persistent-image';
        if (tok === 'event') return id === 'event' || id === 'adjust';
        if (tok === 'video') return id === 'video';
        if (tok === 'audio') return id === 'music' || id === 'sfx' || id === 'voice' || id === 'audio';
        if (tok === 'global.music') return id === 'global.music' || id === 'music';
        if (tok === 'global.subtitle') return id === 'global.subtitle';
        if (tok === 'global.video' || tok === 'global.marker') return id === tok;
        return id === tok;
      });
    }
    function filterTreeNode(node) {
      if (!node || !filterTokens()) return node || null;
      if (node.kind === 'root' || node.kind === 'group') {
        const children = (node.children || []).map(filterTreeNode).filter(Boolean);
        if (node.kind === 'root') return (laneMatchesFilter(node) || children.length) ? { ...node, children } : null;
        return children.length ? { ...node, children } : null;
      }
      return laneMatchesFilter(node) ? node : null;
    }
    function applyLayerModeNode(node, mode) {
      if (!node) return null;
      if (node.kind === 'root' || node.kind === 'group') {
        const children = (node.children || []).map((c) => applyLayerModeNode(c, mode)).filter(Boolean);
        if (node.kind === 'group' && !children.length) return null;
        return { ...node, children };
      }
      return layerLaneVisible(node, mode) ? node : null;
    }
    function collectRows(node, hidden, depth, allTracks, out, parentGroup = '') {
      if (!node) return;
      const isParent = node.kind === 'root' || node.kind === 'group';
      const expanded = isParent ? nodeExpanded(node, allTracks) : true;
      const curGroup = node.group || parentGroup;
      out.push({ node, hidden, depth, expanded, isParent, parentGroup: curGroup });
      if (node.children) {
        const childHidden = hidden || !expanded;
        for (const child of node.children) collectRows(child, childHidden, depth + 1, allTracks, out, curGroup);
      }
    }

    // gutter：父行（根/分组）带展开箭头与 aria-expanded；并行轨带小眼睛/锁；图层轨带“只看此层”。
    function buildGutterHTML(rows, opts) {
      const { ts, layerMode, allTracks } = opts;
      return '<div class="ruler-spacer"></div>' + rows.map((r) => {
        const l = r.node;
        const hiddenAttr = r.hidden ? ' hidden' : '';
        const layout = `height:${l.h}px;flex-basis:${l.h}px;--tl-depth:${r.depth || 0}`;
        if (r.isParent) {
          const key = l.kind === 'root' ? 'root' : l.group;
          const title = l.kind === 'root'
            ? (allTracks ? '当前剧本 · 全轨道模式已展开全部轨道' : '点击展开 / 收起剧本子轨道')
            : (allTracks ? l.name + ' · 全轨道模式已展开全部轨道' : '点击展开 / 收起「' + l.name + '」子轨道');
          const count = l.kind === 'group' ? `<span class="count"> ${(l.children || []).length}</span>` : '';
          return `<div class="lane-label lane-group-label ${l.kind === 'root' ? 'lane-root-label' : 'lane-group'}"${hiddenAttr} style="${layout}" data-group="${esc(l.group)}" data-group-toggle="${esc(key)}" role="button" tabindex="0" aria-expanded="${r.expanded}"${allTracks ? ' aria-disabled="true"' : ''} title="${esc(title)}"><span class="tl-caret${r.expanded ? ' open' : ''}" aria-hidden="true">${icon('chevron-right')}</span>${icon(l.icon)}<span>${esc(l.name)}</span>${count}</div>`;
        }
        const isTrk = l.id.startsWith('trk:');
        const isLayer = !!l.layerKey;
        const n = isTrk ? Number(l.id.slice(4)) : 0;
        const st = ts[n] || { mute: false, lock: false };
        const focused = isLayer && layerMode.mode === 'focus' && layerMode.focus === l.layerKey;
        const ctl = isTrk ? `<span class="trk-ctl">
        <button class="trk-eye ${st.mute ? 'off' : ''}" data-trk="${n}" data-act="mute" title="${st.mute ? '轨道已停用：点此恢复' : '停用这条轨道的演出和视频'}" aria-label="轨道 ${n} 停用开关" aria-pressed="${st.mute}">${icon(st.mute ? 'eye-off' : 'eye')}</button>
        <button class="trk-lock ${st.lock ? 'on' : ''}" data-trk="${n}" data-act="lock" title="${st.lock ? '轨道已锁定：点此解锁' : '锁定这条轨道（不能选中、拖动、修改）'}" aria-label="轨道 ${n} 锁定开关" aria-pressed="${st.lock}">${icon(st.lock ? 'lock' : 'unlock')}</button>
      </span>` : '';
        const layerCtl = isLayer ? `<span class="layer-ctl">
        <button class="layer-focus ${focused ? 'on' : ''}" data-layer-focus="${esc(l.layerKey)}" title="${focused ? '显示全部图层轨道' : '只看 ' + esc(l.layerKey) + ' 图层轨道（再次点击恢复全部）'}" aria-label="${focused ? '退出只看 ' + esc(l.layerKey) : '只看 ' + esc(l.layerKey) + ' 图层'}" aria-pressed="${focused}">${icon(focused ? 'eye' : 'list-filter')}</button>
      </span>` : '';
        const layerAttrs = isLayer
          ? ` data-layer-key="${esc(l.layerKey)}" data-layer-group="${esc(l.layerGroup || 'layer')}" title="${esc((l.layerHint || l.name) + ' · 点击只看此层')}"`
          : (isTrk && st.custom ? ` data-custom-track="${n}" title="自定义轨道 · 拖动调整顺序 · 右键改层级/名称"` : '');
        const groupRefAttr = ` data-lane-id="${esc(l.id)}" data-lane-group-ref="${esc(st.custom ? 'custom' : (r.parentGroup || 'root'))}"`;
        const customBadge = isTrk && st.custom
          ? `<span class="trk-layer-badge" data-trk-layer-menu="${n}" role="button" tabindex="0" title="更改层级位置">${esc(CUSTOM_LAYER_LABEL[st.layer] || '背景上方')}</span>`
          : '';
        return `<div class="lane-label ${st.mute ? 'trk-muted' : ''} ${st.lock ? 'trk-locked' : ''}${focused ? ' layer-focused' : ''}"${hiddenAttr} style="${layout}"${layerAttrs}${groupRefAttr}>${icon(l.icon)}<span>${esc(l.name)}</span>${customBadge}${ctl}${layerCtl}</div>`;
      }).join('');
    }

    return {
      expandedNodes, expansionKey, nodeExpanded, toggleExpand,
      scriptDisplayName, spriteLayerKey, bubbleLayerKey,
      buildHierarchy, lanes, registerLaneProvider,
      filterTokens, laneMatchesFilter, filterTreeNode, applyLayerModeNode, collectRows,
      buildGutterHTML,
    };
  }

  MW.Features.Timeline.createHierarchy = createHierarchy;
})();
