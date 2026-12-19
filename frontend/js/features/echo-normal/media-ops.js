/* Layer: feature (echo-normal)
 * Responsibility: Media library naming/creation/CRUD/sort operations over doc.media text; state, codec and UI/commit callbacks are injected.
 * Depends on: injected { MW, S, TYPE_META, codec, syncMedia, render, activeTab, mediaOf } from echo-normal controller.
 * Exposes: MW.Features.EchoNormal.createMediaOps(ctx) -> { nameCmp, uniqueMediaName, samplePath, sampleFont, sampleRef, makeMediaLine, addMedia, importMediaPaths, fileStem, duplicateMedia, deleteMedia, patchMedia, reorderDocMedia, sortMedia, moveMedia }.
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.EchoNormal = MW.Features.EchoNormal || {};

  function createMediaOps(ctx = {}) {
    const MW = ctx.MW || window.MW;
    const S = ctx.S || {};
    const TYPE_META = ctx.TYPE_META || {};
    const codec = ctx.codec || MW.MediaCodec;
    const MEDIA_DEFAULTS = codec.MEDIA_DEFAULTS;
    const ser = codec.ser;
    const patchMediaText = codec.patchMediaText;
    const syncMedia = (...args) => { if (typeof ctx.syncMedia === 'function') return ctx.syncMedia(...args); };
    const render = (...args) => { if (typeof ctx.render === 'function') return ctx.render(...args); };
    const activeTab = (...args) => (typeof ctx.activeTab === 'function' ? ctx.activeTab(...args) : null);
    const mediaOf = (...args) => (typeof ctx.mediaOf === 'function' ? ctx.mediaOf(...args) : []);

    const collator = typeof Intl !== 'undefined' && Intl.Collator
      ? new Intl.Collator('zh-Hans-CN', { numeric: true, sensitivity: 'base' }) : null;
    function nameCmp(a, b) { return collator ? collator.compare(a, b) : String(a).localeCompare(String(b)); }

    function uniqueMediaName(base) {
      let name = base;
      while (S.media.some((m) => m.name === name)) name += '_new';
      return name;
    }
    function samplePath(type) {
      const hit = S.media.find((m) => m.type === type && m.args && m.args.filepath && String(m.args.filepath) !== 'black' && String(m.args.filepath) !== 'white');
      return hit ? hit.args.filepath : '';
    }
    function sampleFont() {
      const hit = S.media.find((m) => m.args && m.args.fontfile);
      return hit ? hit.args.fontfile : './assets/SourceHanSansCN-Regular.otf';
    }
    function sampleRef(type, fallback) {
      const hit = S.media.find((m) => m.type === type);
      return hit ? '$' + hit.name : fallback;
    }
    /** 按官方默认值生成一条媒体定义 */
    function makeMediaLine(type, wantedName, filepath) {
      const defs = MEDIA_DEFAULTS[type];
      if (!defs) return null;
      const label = (TYPE_META[type] || {}).label || type;
      const name = uniqueMediaName(wantedName || ('新建' + label));
      const pairs = [];
      defs.forEach(([k, v]) => {
        let val = Array.isArray(v) ? JSON.parse(JSON.stringify(v)) : v;
        if ((k === 'filepath' || k === 'fontfile') && filepath != null) val = filepath;
        if (k === 'filepath' && val === '') val = samplePath(type);
        if (k === 'fontfile' && val === '') val = sampleFont();
        if (k === 'fg_path' || k === 'bg_path') val = val || samplePath('Background');
        if (k === 'Main_Text') val = val || sampleRef('Text', null);
        if (k === 'Header_Text') val = val || sampleRef('Text', null);
        if (k === 'sub_Bubble') {
          const bb = S.media.find((m) => m.type === 'Bubble');
          val = [bb ? '$' + bb.name : null];
        }
        pairs.push([k, val]);
      });
      // 原版不写 type= 冗余参数；Pos/FreePos 用位置参数写法 FreePos(100,100)
      if (type === 'Pos' || type === 'FreePos') {
        const hit = pairs.find(([k]) => k === 'pos');
        const pos = hit ? hit[1] : [100, 100];
        const args = Array.isArray(pos) ? pos.join(',') : String(pos);
        return { name, text: name + ' = ' + type + '(' + args + ')' };
      }
      const body = pairs.map(([k, v]) => k + '=' + ser(v)).join(',');
      return { name, text: name + ' = ' + type + '(' + body + ')' };
    }
    function addMedia(type, filepath, wantedName) {
      const doc = MW.S.doc;
      if (!doc) return null;
      if (!MEDIA_DEFAULTS[type]) { MW.toast('不支持新建 ' + type, 'warn'); return null; }
      const made = makeMediaLine(type, wantedName, filepath);
      if (!made) return null;
      if (MW.mark) MW.mark('新建' + ((TYPE_META[type] || {}).label || type));
      doc.media = String(doc.media || '').replace(/\s*$/, '') + '\n' + made.text;
      MW.S.ui.dirty = true;
      syncMedia();
      if (MW.compileNow) MW.compileNow();
      if (MW.emit) MW.emit('doc');
      return made.name;
    }
    /** 从系统文件选择框返回的绝对路径导入为媒体定义（链接到原文件，与回声工坊一致）。 */
    function importMediaPaths(type, paths) {
      const doc = MW.S.doc;
      if (!doc || !paths?.length) return;
      const label = (TYPE_META[type] || {}).label || type;
      const used = new Set(S.media.map((m) => m.name));
      const made = paths.map((path) => {
        let name = fileStem(path);
        const base = name;
        for (let i = 2; used.has(name); i++) name = base + '_' + i;
        used.add(name);
        return makeMediaLine(type, name, path);
      }).filter(Boolean);
      if (!made.length) return;
      if (MW.mark) MW.mark('导入' + label);
      doc.media = [String(doc.media || '').trimEnd(), ...made.map((m) => m.text)].filter(Boolean).join('\n');
      MW.S.ui.dirty = true;
      syncMedia();
      S.sel = S.media.find((m) => m.name === made.at(-1).name) || S.sel;
      if (MW.emit) MW.emit('doc');
      if (MW.compileNow) MW.compileNow();
      render();
      MW.toast(`已导入 ${made.length} 个${label}素材`, 'ok', 1800);
    }
    function fileStem(path) {
      const base = String(path || '').replace(/\\/g, '/').split('/').pop() || '';
      const stem = base.replace(/\.[a-z0-9]+$/i, '') || '素材';
      const safe = stem.replace(/[^\w\u4e00-\u9fff-]+/g, '_').replace(/^_+|_+$/g, '') || '素材';
      return /^\d/.test(safe) ? '_' + safe : safe;
    }
    /** 复制一份素材（官方 Ctrl+C/Ctrl+V 的 V 侧） */
    function duplicateMedia(name) {
      const doc = MW.S.doc;
      if (!doc || !name) return null;
      const lines = String(doc.media || '').split('\n');
      const line = lines.find((l) => {
        const m = l.match(/^([^=]+?)\s*=/);
        return m && m[1].trim() === name;
      });
      if (!line) return null;
      let base = name + '_cp';
      let newName = base;
      while (S.media.some((m) => m.name === newName)) newName += '_cp';
      if (MW.mark) MW.mark('复制素材');
      doc.media = String(doc.media || '').replace(/\s*$/, '') + '\n' + line.replace(/^([^=]+?)\s*=/, newName + ' = ');
      MW.S.ui.dirty = true;
      syncMedia();
      if (MW.compileNow) MW.compileNow();
      if (MW.emit) MW.emit('doc');
      return newName;
    }
    function deleteMedia(name) {
      const doc = MW.S.doc;
      if (!doc) return false;
      if (MW.mark) MW.mark('删除素材');
      const lines = String(doc.media || '').split('\n');
      const idx = lines.findIndex((l) => {
        const m = l.match(/^([^=]+?)\s*=/);
        return m && m[1].trim() === name;
      });
      if (idx < 0) return false;
      lines.splice(idx, 1);
      doc.media = lines.join('\n');
      if (S.sel && S.sel.name === name) S.sel = null;
      S.multi = S.multi.filter((x) => x !== name);
      MW.S.ui.dirty = true;
      syncMedia();
      if (MW.compileNow) MW.compileNow();
      if (MW.emit) MW.emit('doc');
      return true;
    }
    function patchMedia(name, patch, label) {
      const doc = MW.S.doc;
      if (!doc) return false;
      if (MW.mark) MW.mark(label || '修改素材');
      let text = doc.media;
      Object.keys(patch).forEach((k) => {
        if (k === '__type') text = patchMediaText(text, name, null, null, patch[k]);
        else text = patchMediaText(text, name, k, patch[k]);
      });
      if (text == null) { MW.toast('找不到素材定义：' + name, 'err'); return false; }
      doc.media = text;
      MW.S.ui.dirty = true;
      syncMedia();
      if (MW.compileNow) MW.compileNow();
      if (MW.emit) MW.emit('doc');
      return true;
    }

    /* ===== 官方媒体排序 / Ctrl+↑↓ 换位（GUI_Container.py:315-336 / 404-430） =====
     * 官方 sort_element 只改显示顺序（源码 TODO 未写回）；摸工坊写回 doc.media 行序，
     * 因为媒体定义是逐行的，顺序即真数据——这样排序才是持久的。
     */
    function reorderDocMedia(orderedNames) {
      const doc = MW.S.doc;
      if (!doc) return false;
      const lines = String(doc.media).split('\n');
      // 只重排当前分类和筛选命中的槽位；其他分类、注释、空行原位保留。
      const chosen = new Set(orderedNames), slots = [], rowByName = new Map();
      if (chosen.size !== orderedNames.length) return false;
      lines.forEach((line, i) => {
        const name = line.match(/^([^=]+?)\s*=/)?.[1].trim();
        if (!chosen.has(name)) return;
        slots.push(i); rowByName.set(name, line);
      });
      if (slots.length !== chosen.size || rowByName.size !== chosen.size) return false;
      const out = lines.slice();
      slots.forEach((slot, i) => { out[slot] = rowByName.get(orderedNames[i]); });
      const next = out.join('\n');
      if (next === doc.media) return false;
      if (MW.mark) MW.mark('排序素材');
      doc.media = next;
      MW.S.ui.dirty = true;
      syncMedia();
      if (MW.compileNow) MW.compileNow();
      if (MW.emit) MW.emit('doc');
      return true;
    }
    function sortMedia(by) {
      const t = activeTab();
      const list = mediaOf(t);
      if (!list || list.length < 2) return MW.toast('当前分类不足两个素材', 'warn');
      const sorted = list.slice().sort((a, b) => {
        if (by === 'type') return String(a.type).localeCompare(String(b.type)) || nameCmp(a.name, b.name);
        if (by === 'label') return String(a.args.label_color || '').localeCompare(String(b.args.label_color || '')) || nameCmp(a.name, b.name);
        return nameCmp(a.name, b.name);
      });
      const changed = reorderDocMedia(sorted.map((m) => m.name));
      render();
      const label = by === 'type' ? '类型' : by === 'label' ? '标签色' : '名称';
      MW.toast(changed ? '已按' + label + '排序' : '已经是排序状态', changed ? 'ok' : 'warn');
    }
    function moveMedia(dir) {
      const t = activeTab();
      const list = mediaOf(t);
      if (!list || !S.sel) return;
      const idx = list.findIndex((m) => m.name === S.sel.name);
      const to = idx + dir;
      if (idx < 0 || to < 0 || to >= list.length) return MW.toast(dir < 0 ? '已在最前' : '已在最后', 'warn');
      const order = list.map((m) => m.name);
      const tmp = order[idx]; order[idx] = order[to]; order[to] = tmp;
      if (reorderDocMedia(order)) {
        S.multi = [S.sel.name];
        render();
      }
    }

    return {
      nameCmp, uniqueMediaName, samplePath, sampleFont, sampleRef, makeMediaLine,
      addMedia, importMediaPaths, fileStem, duplicateMedia, deleteMedia, patchMedia,
      reorderDocMedia, sortMedia, moveMedia,
    };
  }

  MW.Features.EchoNormal.createMediaOps = createMediaOps;
})();
