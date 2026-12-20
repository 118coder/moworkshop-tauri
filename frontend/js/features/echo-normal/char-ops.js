/* Layer: feature (echo-normal)
 * Responsibility: Character table (TSV) row lookup/edit/add/delete operations; state access and rows callback are injected.
 * Depends on: injected { MW, S, charsRows } from echo-normal controller.
 * Exposes: MW.Features.EchoNormal.createCharOps(ctx) -> { charTableLines, charTableHead, commitChars, charRowIndex, ensureCharHead, setCharCell, addChar, addDiff, deleteCharOrDiff }.
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.EchoNormal = MW.Features.EchoNormal || {};

  function createCharOps(ctx = {}) {
    const MW = ctx.MW || window.MW;
    const S = ctx.S || {};
    const charsRows = () => (typeof ctx.charsRows === 'function' ? ctx.charsRows() : []);

    function commitChars(lines) {
      if (!MW.S.doc) return;
      MW.S.doc.chars = lines.join('\n');
      MW.S.ui.dirty = true;
      if (MW.compileNow) MW.compileNow();
      if (MW.emit) MW.emit('doc');
    }

    /* ===== CharTable 写回（官方 CharTable.new_subtype / delete / rename） ===== */
    function charTableLines() {
      return String((MW.S.doc && MW.S.doc.chars) || '').replace(/\r/g, '').split('\n').filter((l) => l.length);
    }
    function charTableHead() {
      const l = charTableLines();
      return l.length ? l[0].split('\t').map((h) => h.trim()) : ['Name', 'Subtype', 'Animation', 'Bubble', 'Voice', 'SpeechRate', 'PitchRate'];
    }
    function charRowIndex(name, subtype) {
      const lines = charTableLines();
      if (!lines.length) return -1;
      const head = lines[0].split('\t').map((h) => h.trim());
      const ni = Math.max(0, head.indexOf('Name'));
      const si = Math.max(0, head.indexOf('Subtype'));
      return lines.findIndex((l, i) => {
        if (i === 0) return false;
        const c = l.split('\t');
        return (c[ni] || '') === name && (c[si] || 'default') === (subtype || 'default');
      });
    }
    function ensureCharHead(lines) {
      const std = ['Name', 'Subtype', 'Animation', 'Bubble', 'Voice', 'SpeechRate', 'PitchRate'];
      if (!lines.length) lines.push(std.join('\t'));
      const head = lines[0].split('\t').map((h) => h.trim());
      const defOf = (k) => (['Animation', 'Bubble', 'Voice'].includes(k) ? 'NA' : (['SpeechRate', 'PitchRate'].includes(k) ? '0' : 'init'));
      std.forEach((k) => {
        if (head.indexOf(k) >= 0) return;
        head.push(k);
        for (let i = 1; i < lines.length; i++) {
          const c = lines[i].split('\t');
          while (c.length < head.length - 1) c.push('');
          c.push(defOf(k));
          lines[i] = c.join('\t');
        }
      });
      lines[0] = head.join('\t');
      return head;
    }
    function setCharCell(name, subtype, key, value) {
      const lines = charTableLines();
      if (!lines.length) return false;
      const head = ensureCharHead(lines);
      let ci = head.indexOf(key);
      if (ci < 0) {
        head.push(key); ci = head.length - 1;
        for (let i = 1; i < lines.length; i++) {
          const c = lines[i].split('\t');
          while (c.length < head.length - 1) c.push('');
          c.push('');
          lines[i] = c.join('\t');
        }
        lines[0] = head.join('\t');
      }
      let ri = charRowIndex(name, subtype);
      if (ri < 0) return false;
      const cells = lines[ri].split('\t');
      while (cells.length < head.length) cells.push('');
      cells[ci] = value == null ? '' : String(value);
      lines[ri] = cells.join('\t');
      if (MW.mark) MW.mark('修改角色表');
      commitChars(lines);
      return true;
    }
    function addChar(name) {
      const lines = charTableLines();
      const head = ensureCharHead(lines);
      const exists = charsRows().some((r) => r.Name === name);
      if (exists) return name;
      const row = {};
      head.forEach((h) => {
        row[h] = h === 'Name' ? name : h === 'Subtype' ? 'default' : (h === 'Animation' || h === 'Bubble' || h === 'Voice') ? 'NA' : (h === 'SpeechRate' || h === 'PitchRate') ? '0' : 'init';
      });
      if (MW.mark) MW.mark('新增角色');
      lines.push(head.map((h) => row[h]).join('\t'));
      commitChars(lines);
      return name;
    }
    function addDiff(name, subtype) {
      const lines = charTableLines();
      const head = ensureCharHead(lines);
      let sub = subtype || '新建差分';
      while (charsRows().some((r) => r.Name === name && r.Subtype === sub)) sub += '_new';
      const row = {};
      head.forEach((h) => {
        row[h] = h === 'Name' ? name : h === 'Subtype' ? sub : (h === 'Animation' || h === 'Bubble' || h === 'Voice') ? 'NA' : (h === 'SpeechRate' || h === 'PitchRate') ? '0' : 'init';
      });
      if (MW.mark) MW.mark('新增差分');
      lines.push(head.map((h) => row[h]).join('\t'));
      commitChars(lines);
      return sub;
    }
    function deleteCharOrDiff(name, subtype, wholeChar) {
      const lines = charTableLines();
      const head = lines[0].split('\t').map((h) => h.trim());
      const ni = Math.max(0, head.indexOf('Name'));
      const si = Math.max(0, head.indexOf('Subtype'));
      const keep = lines.filter((l, i) => {
        if (i === 0) return true;
        const c = l.split('\t');
        if (wholeChar) return (c[ni] || '') !== name;
        return !((c[ni] || '') === name && (c[si] || 'default') === (subtype || 'default'));
      });
      if (keep.length === lines.length) return false;
      if (MW.mark) MW.mark('删除角色');
      commitChars(keep);
      const p = MW.S.doc.portraits || {};
      if (wholeChar) delete p[name];
      else if (p[name]) delete p[name][subtype || 'default'];
      return true;
    }
    const STD_COLS = ['Name', 'Subtype', 'Animation', 'Bubble', 'Voice', 'SpeechRate', 'PitchRate'];
    /** 自定义列：与回声工坊角色表一致，新增列所有行填 'init'，删除列整列移除。 */
    function addCustomColumn(colname) {
      const name = String(colname == null ? '' : colname).trim();
      if (!name) return { ok: false, error: '请输入自定义列名' };
      if (/[\t\r\n]/.test(name)) return { ok: false, error: '列名不能包含制表符或换行' };
      const lines = charTableLines();
      const head = ensureCharHead(lines);
      if (STD_COLS.includes(name) || head.includes(name)) return { ok: false, error: '这个列名已经使用过了！' };
      head.push(name);
      lines[0] = head.join('\t');
      for (let i = 1; i < lines.length; i++) {
        const c = lines[i].split('\t');
        while (c.length < head.length - 1) c.push('');
        c.push('init');
        lines[i] = c.join('\t');
      }
      if (MW.mark) MW.mark('新增自定义列');
      commitChars(lines);
      return { ok: true, column: name };
    }
    function deleteCustomColumn(colname) {
      const name = String(colname == null ? '' : colname).trim();
      const lines = charTableLines();
      if (!lines.length) return { ok: false, error: '角色表为空' };
      const head = lines[0].split('\t').map((h) => h.trim());
      if (STD_COLS.includes(name)) return { ok: false, error: '固定列不能删除' };
      const ci = head.indexOf(name);
      if (ci < 0) return { ok: false, error: '没有这个自定义列' };
      const out = [head.filter((_, i) => i !== ci).join('\t')];
      for (let i = 1; i < lines.length; i++) {
        const c = lines[i].split('\t');
        c.splice(ci, 1);
        out.push(c.join('\t'));
      }
      if (MW.mark) MW.mark('删除自定义列');
      commitChars(out);
      return { ok: true, column: name };
    }

    return { charTableLines, charTableHead, commitChars, charRowIndex, ensureCharHead, setCharCell, addChar, addDiff, deleteCharOrDiff, addCustomColumn, deleteCustomColumn };
  }

  MW.Features.EchoNormal.createCharOps = createCharOps;
})();
