/* Layer: feature (dialogs · document forms)
 * Responsibility: 文档与素材编辑弹窗：角色立绘绑定、媒体定义、角色表、单句演出效果库。
 * Depends on: window.MW（S / parseLine / getLine / getOv / setOv / imgAttrs / assetURL / mark / compileNow / toast / CommandZh）。
 * Exposes: MW.Features.Dialogs.createDocuments(ctx) -> { openPortrait, openMedia, openChars, openFxPalette }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Dialogs = MW.Features.Dialogs || {};

  function createDocuments(ctx) {
    const MW = ctx.MW;
    const { esc } = MW;
    const { open, close } = ctx;

    function fxDone() {}

    /* ---------------- 角色立绘 ---------------- */
    function openPortrait(name, subtype) {
      name = name || (MW.S.selection.line ? (MW.parseLine(MW.getLine(MW.S.selection.line)).speakers || [])[0]?.name : '');
      if (!name) return MW.toast('先选一个角色', 'warn');
      const rows = ((MW.S.summary && MW.S.summary.characters) || []).filter((c) => c.name === name);
      const cur = MW.S.doc.portraits[name] || {};
      open({
        title: `给「${name}」绑立绘`, eyebrow: 'Portrait', size: 'wide',
        sub: '选一张图作为这个差分的立绘；真实工程默认已经按角色表绑好。',
        body: `<div class="portrait-grid">${rows.map((r) => {
          const key = (r.portraits || {})[r.subtype] || '';
          const selected = cur[r.subtype] === key || (r.subtype === (subtype || 'default') && key);
          return `<div class="portrait-cell ${selected ? 'selected' : ''}" data-sub="${esc(r.subtype)}" data-key="${esc(key)}">
            ${key && !MW.isBuiltinMedia?.(key) ? MW.imgAttrs(key, '') : '<div class="dlg-portrait-empty">无图</div>'}
            <div class="pn">${esc(r.subtype === 'default' ? '默认' : r.subtype)}</div></div>`;
        }).join('') || '<div class="empty">这个角色没有差分</div>'}</div>`,
        footer: `<span class="tiny">选中的图会写入当前工程的立绘映射，不动原工程文件</span><div class="right"><button class="btn ghost" data-close="1">取消</button></div>`,
        mount(box) {
          box.querySelectorAll('[data-sub]').forEach((cell) => cell.onclick = async () => {
            const sub = cell.dataset.sub;
            const key = cell.dataset.key;
            if (key) {
              MW.mark('绑立绘');
              if (!MW.S.doc.portraits[name]) MW.S.doc.portraits[name] = {};
              MW.S.doc.portraits[name][sub] = key;
              MW.S.ui.dirty = true;
              await MW.compileNow();
              MW.toast(`「${name} · ${sub}」已绑图`);
              box.querySelectorAll('[data-sub]').forEach((x) => x.classList.remove('selected'));
              cell.classList.add('selected');
            } else {
              const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/*';
              inp.onchange = async () => {
                const f = inp.files[0]; if (!f) return;
                try {
                  const res = await fetch('/api/media/upload?name=' + encodeURIComponent(f.name), { method: 'POST', headers: { 'X-MW-Video': '1' }, body: f });
                  const r = await res.json();
                  if (!res.ok || !r.ok || !r.path) throw Error(r.error?.message || '上传立绘失败');
                  MW.mark('绑立绘');
                  if (!MW.S.doc.portraits[name]) MW.S.doc.portraits[name] = {};
                  MW.S.doc.portraits[name][sub] = r.path;
                  MW.S.ui.dirty = true;
                  await MW.compileNow(); MW.emit('doc'); MW.emit('save-state'); MW.autosave();
                  MW.toast(`「${name} · ${sub}」已绑定并入库`);
                  cell.classList.add('selected');
                  cell.innerHTML = `<img src="${esc(MW.assetURL(r.path))}" alt=""><div class="pn">${esc(sub)}</div>`;
                } catch (e) {
                  MW.toast('绑定立绘失败：' + (e.message || e), 'err', 3600);
                }
              };
              inp.click();
            }
          });
        },
      });
    }

    /* ---------------- 媒体 / 角色表 ---------------- */
    function openMedia() {
      const initial = String(MW.S.doc.media || '');
      let saved = false, taRef = null;
      const doSave = async () => {
        if (!taRef) return;
        saved = true;
        MW.mark('改媒体定义');
        MW.S.doc.media = taRef.value;
        MW.S.ui.dirty = true;
        close(true);
        await MW.compileNow();
        MW.toast('媒体定义已更新');
      };
      open({
        title: '媒体定义', eyebrow: 'MediaDef', size: 'wide',
        sub: '回声工坊的 MediaDef 格式。改完点保存（或 Ctrl+S）会重新编译。',
        body: `<textarea class="textarea mono dlg-doc-textarea" id="mediaText" spellcheck="false">${esc(initial)}</textarea>`,
        footer: `<span class="tiny">${(MW.S.summary && Object.keys(MW.S.summary.mediaAssets || {}).length) || 0} 个资源</span><div class="right"><button class="btn ghost" data-close="1">取消</button><button class="btn primary" id="mediaSave">保存并编译</button></div>`,
        beforeClose: () => (!saved && taRef && taRef.value !== initial)
          ? MW.native.confirm('媒体定义有未保存修改，确定放弃并关闭吗？', '放弃修改')
          : true,
        mount(box) {
          taRef = box.querySelector('#mediaText');
          box.querySelector('#mediaSave').onclick = doSave;
          taRef.addEventListener('keydown', (e) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); e.stopPropagation(); doSave(); }
          });
        },
      });
    }

    function openChars() {
      const initial = String(MW.S.doc.chars || '');
      let saved = false, taRef = null;
      const doSave = async () => {
        if (!taRef) return;
        saved = true;
        MW.mark('改角色表');
        MW.S.doc.chars = taRef.value;
        MW.S.ui.dirty = true;
        close(true);
        await MW.compileNow();
        MW.toast('角色表已更新');
      };
      open({
        title: '角色表', eyebrow: 'CharTable', size: 'wide',
        sub: 'Tab 分隔。列可自定义；Animation / Bubble 填媒体名（Ctrl+S 直接保存）。',
        body: `<textarea class="textarea mono dlg-doc-textarea" id="charsText" spellcheck="false">${esc(initial)}</textarea>`,
        footer: `<span class="tiny">SpeechRate 为 0 时使用全局语速</span><div class="right"><button class="btn ghost" data-close="1">取消</button><button class="btn primary" id="charsSave">保存并编译</button></div>`,
        beforeClose: () => (!saved && taRef && taRef.value !== initial)
          ? MW.native.confirm('角色表有未保存修改，确定放弃并关闭吗？', '放弃修改')
          : true,
        mount(box) {
          taRef = box.querySelector('#charsText');
          box.querySelector('#charsSave').onclick = doSave;
          taRef.addEventListener('keydown', (e) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); e.stopPropagation(); doSave(); }
          });
        },
      });
    }

    /* ---------------- 效果库 ---------------- */
    function openFxPalette(line) {
      line = line || MW.S.selection.line;
      if (!line) return MW.toast('先选中一句台词', 'warn');
      const ov = MW.getOv(line);
      const fxs = ov.fx || [];
      const items = [
        ['cameraPush', '镜头推近', '缓慢压向人物，适合情绪收紧', 'camera'],
        ['shake', '震屏', '一次性冲击，雷击/撞击', 'camera'],
        ['rain', '雨', '密度可调，前景后景两层', 'weather'],
        ['snow', '雪', '慢速飘落，带横向风', 'weather'],
        ['fog', '雾', '远景发灰，空间变深', 'weather'],
        ['dust', '浮尘', '灯下的细小颗粒', 'weather'],
        ['vignette', '暗角', '把视线收到中心', 'wand'],
        ['flash', '闪白', '切镜/雷击的瞬间', 'wand'],
        ['glitch', '故障', '电子干扰，适合转场', 'wand'],
        ['gradeCold', '冷调', '压低饱和，偏青蓝', 'wand'],
        ['gradeWarm', '暖调', '偏琥珀，回忆感', 'wand'],
        ['gradeNoir', '黑白', '高对比黑白', 'wand'],
      ];
      open({
        title: '给这一句加演出', eyebrow: 'Performance', size: 'wide',
        sub: `第 ${line} 行 · 效果会叠加到这一句上，随时可撤销`,
        body: `<div class="export-grid" style="grid-template-columns:repeat(4,1fr)">${items.map(([id, n, d, ic]) => `<button class="choice-card" data-fx="${id}" style="padding:10px">
          <div class="ci"><svg><use href="#i-${ic}"/></svg></div><div class="cn">${n}</div><div class="cd">${d}</div></button>`).join('')}</div>
          <div class="section-label">本句已叠加<span class="line"></span></div>
          <div class="fx-stack" id="fxList">${fxs.map((f, i) => `<div class="fx-item"><span class="fx-ico"><svg><use href="#i-wand"/></svg></span><span class="fx-name">${esc(MW.CommandZh.effect('fx',f.kind))}</span><span class="fx-amt">${f.amount}</span><button class="icon-btn" data-del-fx="${i}"><svg><use href="#i-close"/></svg></button></div>`).join('') || '<div class="dim dlg-dim">本句还没有叠加效果</div>'}</div>`,
        footer: `<span class="tiny">效果写入覆盖层，不改剧本原文</span><div class="right"><button class="btn ghost" data-close="1">完成</button></div>`,
        mount(box) {
          const add = (kind, amount) => {
            const list = [...(MW.getOv(line).fx || [])];
            list.push({ kind, amount });
            MW.setOv(line, { fx: list }, { label: '加效果' });
            fxDone();
            close(); openFxPalette(line);
            MW.toast('已叠加');
          };
          box.querySelectorAll('[data-fx]').forEach((b) => b.onclick = () => {
            const id = b.dataset.fx;
            if (id === 'cameraPush') {
              const cam = { ...(MW.getOv(line).camera || {}), push: 1.15 };
              MW.setOv(line, { camera: cam }, { label: '镜头推近' }); fxDone(); close(); return MW.toast('镜头推近已应用');
            }
            if (id.startsWith('grade')) {
              const g = { gradeCold: 'cold', gradeWarm: 'warm', gradeNoir: 'noir' }[id];
              const cam = { ...(MW.getOv(line).camera || {}), grade: g };
              MW.setOv(line, { camera: cam }, { label: '调色' }); fxDone(); close(); return MW.toast('调色已应用');
            }
            const amount = id === 'shake' ? 10 : id === 'flash' ? 0.65 : id === 'rain' ? 0.9 : 0.5;
            add(id, amount);
          });
          box.querySelectorAll('[data-del-fx]').forEach((b) => b.onclick = () => {
            const list = [...(MW.getOv(line).fx || [])];
            list.splice(Number(b.dataset.delFx), 1);
            MW.setOv(line, { fx: list }, { label: '删效果' });
            close(); openFxPalette(line);
          });
        },
      });
    }

    return { openPortrait, openMedia, openChars, openFxPalette };
  }

  MW.Features.Dialogs.createDocuments = createDocuments;
})();
