/* Layer: feature (composer)
 * Responsibility: AE 风格顶部合成标签栏：常驻「首页：容器与模板」+ 双击容器打开的独立编辑标签；
 *                 支持多标签切换、关闭、图层改名/删除同步与每标签播放头记忆。
 * Depends on: 注入的 esc / icon
 * Exposes: MW.Features.Composer.createCompTabs(ctx) -> { html, active, activate, openLayer, close, syncDoc, saveHead, headOf, reset, tabs }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Composer = MW.Features.Composer || {};

  const HOME = 'home';
  const HOME_LABEL = '首页：容器与模板';

  function createCompTabs(ctx = {}) {
    const esc = ctx.esc || ((s) => String(s == null ? '' : s));
    const icon = ctx.icon || (() => '');
    const tabs = [];
    const heads = new Map();
    let activeId = HOME;

    function tabId(layer) { return 'layer:' + (layer && layer.id != null ? layer.id : ''); }
    function find(id) { return tabs.find((t) => t.id === id) || null; }

    function openLayer(layer) {
      if (!layer || layer.id == null) return null;
      const id = tabId(layer);
      let tab = find(id);
      if (!tab) {
        tab = { id, layerId: layer.id, name: layer.name || '未命名容器', type: layer.type || '' };
        tabs.push(tab);
      } else {
        tab.name = layer.name || tab.name;
        tab.type = layer.type || tab.type;
      }
      activeId = id;
      return tab;
    }

    function openMain(name) {
      let tab = find('main');
      if (!tab) { tab = { id: 'main', layerId: null, name: name || '主演出', type: '' }; tabs.push(tab); }
      else tab.name = name || tab.name;
      activeId = 'main';
      return tab;
    }

    function activate(id) {
      if (id === HOME || find(id)) activeId = id;
      return activeId;
    }

    function close(id) {
      const i = tabs.findIndex((t) => t.id === id);
      if (i >= 0) tabs.splice(i, 1);
      heads.delete(id);
      if (activeId === id) activeId = tabs.length ? tabs[Math.min(i, tabs.length - 1)].id : HOME;
      return activeId;
    }

    function syncDoc(doc, selectedId) {
      const layers = new Map(((doc && doc.layers) || []).map((l) => [l.id, l]));
      const main = find('main');
      if (main && doc && doc.name) main.name = doc.name;
      for (let i = tabs.length - 1; i >= 0; i--) {
        const t = tabs[i], l = layers.get(t.layerId);
        if (!l) { tabs.splice(i, 1); heads.delete(t.id); continue; }
        t.name = l.name || t.name;
        t.type = l.type || t.type;
      }
      if (activeId !== HOME && !find(activeId)) activeId = tabs.length ? tabs[tabs.length - 1].id : HOME;
      if (selectedId != null && activeId !== HOME) {
        const cur = find(activeId);
        if (cur && cur.layerId !== selectedId) {
          const matched = tabs.find((t) => t.layerId === selectedId);
          if (matched) activeId = matched.id;
        }
      }
    }

    function saveHead(id, head) { if (id && id !== HOME && Number.isFinite(+head)) heads.set(id, +head); }
    function headOf(id, fallback = 0) { return heads.has(id) ? heads.get(id) : fallback; }

    function reset() { tabs.length = 0; heads.clear(); activeId = HOME; }

    function html() {
      const home = `<button type="button" class="cm-comp-tab${activeId === HOME ? ' active' : ''}" data-cm="tabComp:${HOME}" title="${esc(HOME_LABEL)}" aria-selected="${activeId === HOME}">${icon('boxes')}<span>${esc(HOME_LABEL)}</span></button>`;
      const rest = tabs.map((t) => {
        const isMain = t.id === 'main';
        const label = isMain ? `${t.name} [合成]` : t.name;
        const icoName = isMain ? 'film' : (t.type === '音效' ? 'audio-lines' : t.type === '场景' ? 'image' : t.type === '文字' ? 'text' : t.type === '效果' ? 'sparkle' : t.type === '组合' ? 'boxes' : 'user');
        return `<span class="cm-comp-tab-wrap${activeId === t.id ? ' active' : ''}${isMain ? ' is-main' : ''}">
        <button type="button" class="cm-comp-tab${activeId === t.id ? ' active' : ''}" data-cm="tabComp:${esc(t.id)}" title="${esc(label)}" aria-selected="${activeId === t.id}">${icon(icoName)}<span>${esc(label)}</span></button>
        <button type="button" class="cm-comp-close" data-cm="closeComp:${esc(t.id)}" title="关闭标签（不删除容器）" aria-label="关闭 ${esc(t.name)} 标签">${icon('close')}</button>
      </span>`;
      }).join('');
      return `${home}${rest}`;
    }

    return { html, active: () => activeId, activate, openLayer, openMain, close, syncDoc, saveHead, headOf, reset, tabs: () => tabs.slice(), HOME };
  }

  MW.Features.Composer.createCompTabs = createCompTabs;
  MW.Features.Composer.COMP_TAB_HOME = HOME;
})();
