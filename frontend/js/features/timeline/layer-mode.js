/* Layer: features/timeline
 * Responsibility: 图层显示模式（all/hide/focus，localStorage 持久化）、辅助层判定、图层标签文案与工具栏下拉同步。
 * Depends on: window.MW（MW.toast）；由 timeline.js 注入 $ / esc / LAYER_MODE_KEY / LAYER_FOCUS_KEY / render。
 * Exposes: MW.Features.Timeline.createLayerMode(ctx) -> { readLayerMode, writeLayerMode, isAuxLayerKey,
 *          layerLaneVisible, layerLabelInfo, toggleLayerFocus, syncLayerModeControl }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Timeline = MW.Features.Timeline || {};

  function createLayerMode(ctx) {
    const { $, esc, LAYER_MODE_KEY, LAYER_FOCUS_KEY, render } = ctx;

    function readLayerMode() {
      let raw = 'all', focus = '';
      try {
        raw = String(localStorage.getItem(LAYER_MODE_KEY) || 'all').trim();
        focus = String(localStorage.getItem(LAYER_FOCUS_KEY) || '').trim();
      } catch (e) { /* 隐私模式等禁用 localStorage 时退回默认 */ }
      if (raw === 'hide') return { mode: 'hide', focus: '' };
      if (raw.startsWith('focus:')) {
        const k = raw.slice(6).trim();
        return k ? { mode: 'focus', focus: k } : { mode: 'all', focus: '' };
      }
      if (raw === 'focus') return focus ? { mode: 'focus', focus } : { mode: 'all', focus: '' };
      return { mode: 'all', focus: '' };
    }
    function writeLayerMode(mode, focus = '') {
      try {
        if (mode === 'focus' && focus) {
          localStorage.setItem(LAYER_MODE_KEY, 'focus');
          localStorage.setItem(LAYER_FOCUS_KEY, focus);
        } else if (mode === 'hide') {
          localStorage.setItem(LAYER_MODE_KEY, 'hide');
          localStorage.removeItem(LAYER_FOCUS_KEY);
        } else {
          localStorage.setItem(LAYER_MODE_KEY, 'all');
          localStorage.removeItem(LAYER_FOCUS_KEY);
        }
      } catch (e) { /* ignore */ }
    }
    function isAuxLayerKey(key) {
      return /^AmS\d*$/.test(String(key || '')) || /^BbS\d*$/.test(String(key || ''));
    }
    function layerLaneVisible(lane, mode) {
      if (!lane.layerKey) return true;
      if (mode.mode === 'focus') return lane.layerKey === mode.focus;
      if (mode.mode === 'hide') return !isAuxLayerKey(lane.layerKey);
      return true;
    }
    function layerLabelInfo(key) {
      if (key === 'Bb') return { group: 'dynamic-bubble', hint: '对话气泡 Bb · 当前说话角色的对话框层' };
      if (key === 'BbS' || key.startsWith('BbS')) {
        const n = key.replace(/^BbS/, '') || '1';
        return { group: 'persistent-bubble', hint: `常驻气泡 ${key} · 常驻槽位 ${n}/8` };
      }
      if (key === 'AmS' || key.startsWith('AmS')) {
        const n = key.replace(/^AmS/, '') || '1';
        return { group: 'persistent-sprite', hint: `常驻立绘 ${key} · 常驻槽位 ${n}/8` };
      }
      if (key.startsWith('Am')) {
        const n = key.replace(/^Am/, '');
        return { group: 'dynamic-sprite', hint: `动态立绘 ${key} · 同屏角色槽位 ${n}/10` };
      }
      return { group: 'layer', hint: key };
    }
    function toggleLayerFocus(key) {
      if (!key) return;
      const cur = readLayerMode();
      const next = cur.mode === 'focus' && cur.focus === key
        ? { mode: 'all', focus: '' }
        : { mode: 'focus', focus: key };
      writeLayerMode(next.mode, next.focus);
      render();
      MW.toast(next.mode === 'focus' ? `只看 ${key} 图层轨道` : '显示全部图层轨道', 'ok', 1300);
    }
    function syncLayerModeControl(layerKeys, mode) {
      const sel = $('#tlLayerMode');
      if (!sel) return;
      sel.hidden = !layerKeys.length;
      let html = '<option value="all">全部图层</option><option value="hide">隐藏辅助层</option>';
      for (const key of layerKeys) html += `<option value="focus:${esc(key)}">只看 ${esc(key)}</option>`;
      if (sel._opts !== html) { sel.innerHTML = html; sel._opts = html; }
      sel.value = mode.mode === 'focus' ? 'focus:' + mode.focus : mode.mode;
      sel.title = mode.mode === 'hide'
        ? '已隐藏常驻立绘 / 常驻气泡等辅助图层轨道'
        : mode.mode === 'focus'
          ? `只看 ${mode.focus} 图层轨道（可在左栏再次点击恢复）`
          : '图层轨道：全部 / 隐藏常驻辅助层 / 只看某一层';
    }

    return {
      readLayerMode, writeLayerMode, isAuxLayerKey, layerLaneVisible,
      layerLabelInfo, toggleLayerFocus, syncLayerModeControl,
    };
  }

  MW.Features.Timeline.createLayerMode = createLayerMode;
})();
