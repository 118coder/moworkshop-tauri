/* Layer: feature (echo-normal)
 * Responsibility: Media library tools: batch add dialog, external file drag/drop import, copy/paste elements, media rename/broadcast, attribute copy/paste and attribute dialog DOM binding.
 * Depends on: injected { MW, S, esc, TYPE_META, EDITORS, NEW_BUTTONS, MEDIA_DEFAULTS, fileStem, makeMediaLine, ser, syncMedia, render, activeTab, patchMedia, refreshVideoList, getRoot } from echo-normal controller.
 * Exposes: MW.Features.EchoNormal.createMediaTools(ctx) -> { batchAdd, dropFileExt, fileDropRule, isExternalFilesDrag, showFileDropHint, hideFileDropHint, importDroppedVideos, importDroppedFiles, onFileDragOver, onFileDrop, copyElements, pasteElements, renameMedia, allowedFor, copyAttributes, pasteAttributes, attrDialogHTML, applyAttributes, bindAttrDialog }.
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.EchoNormal = MW.Features.EchoNormal || {};

  function createMediaTools(ctx = {}) {
    const MW = ctx.MW || window.MW;
    const S = ctx.S || {};
    const esc = typeof ctx.esc === 'function' ? ctx.esc : (s) => String(s == null ? '' : s);
    const TYPE_META = ctx.TYPE_META || {};
    const EDITORS = ctx.EDITORS || [];
    const NEW_BUTTONS = ctx.NEW_BUTTONS || {};
    const MEDIA_DEFAULTS = ctx.MEDIA_DEFAULTS || {};
    const fileStem = (...args) => (typeof ctx.fileStem === 'function' ? ctx.fileStem(...args) : '');
    const makeMediaLine = (...args) => (typeof ctx.makeMediaLine === 'function' ? ctx.makeMediaLine(...args) : null);
    const ser = typeof ctx.ser === 'function' ? ctx.ser : (v) => JSON.stringify(v);
    const syncMedia = (...args) => { if (typeof ctx.syncMedia === 'function') return ctx.syncMedia(...args); };
    const render = (...args) => { if (typeof ctx.render === 'function') return ctx.render(...args); };
    const activeTab = (...args) => (typeof ctx.activeTab === 'function' ? ctx.activeTab(...args) : null);
    const patchMedia = (...args) => { if (typeof ctx.patchMedia === 'function') return ctx.patchMedia(...args); };
    const refreshVideoList = (...args) => { if (typeof ctx.refreshVideoList === 'function') return ctx.refreshVideoList(...args); };
    const rootEl = () => (typeof ctx.getRoot === 'function' ? ctx.getRoot() : null);
  /** 官方 NewElementCommand 右键：从文件批量新增 */
  function batchAdd(type) {
    const label = (TYPE_META[type] || {}).label || type;
    if (['Pos', 'FreePos', 'PosGrid', 'BezierCurve'].indexOf(type) >= 0) {
      return MW.toast('位置类材料没有文件，不能批量新增', 'warn');
    }
    if (!MEDIA_DEFAULTS[type]?.some(([k])=>['filepath','fontfile'].includes(k))) return MW.toast('请选用带文件的素材类型','warn');
    const doc=MW.S.doc, before=doc.media, accept=TYPE_META[type].editor==='Text'?'.ttf,.otf':
      TYPE_META[type].editor==='Audio'?'.wav,.ogg,.mp3,.m4a,.flac,.aac,.opus,.wma,.aiff,.aif,.m4b':'.jpg,.jpeg,.webp,.png,.gif';
    let closed=false;
    const stale=()=>closed||doc!==MW.S.doc||doc.media!==before||MW.S.ui.previewDoc||MW.Atelier?.practicing;
    MW.Dialogs.open({title:'批量新增 · '+label,sub:'多选文件会复制到本机素材库，单个不超过 256 MB。引用已有工程文件，可直接粘贴路径。',
      body:`<div class="batch-media"><label>选择文件 · ${esc(accept)}<input id="batchFiles" type="file" multiple accept="${accept}"></label>
        <label>或粘贴路径，每行一个<textarea id="batchPaths" class="input" rows="4" placeholder="可直接粘贴资源管理器复制的路径"></textarea></label>
        <div id="batchStatus" role="status">确认后一次新增，重名自动区分。撤销不会删除素材库文件。</div></div>`,
      footer:'<button class="btn" data-close="1">取消</button><button class="btn primary" id="batchOk" disabled>新增</button>',
      onClose(){closed=true;},mount(box){
        const files=box.querySelector('#batchFiles'),paths=box.querySelector('#batchPaths'),status=box.querySelector('#batchStatus'),ok=box.querySelector('#batchOk');
        const pasted=()=>[...new Set(paths.value.split(/\r?\n/).map(x=>x.trim().replace(/^"(.*)"$/,'$1').replace(/\\/g,'/')).filter(Boolean))];
        const uploaded=new Map();
        function count(){const n=files.files.length+pasted().length;ok.textContent=`新增 ${n} 项`;ok.disabled=!n;}
        files.onchange=count;paths.oninput=count;
        ok.onclick=async()=>{
          const sources=pasted().map(path=>({path,name:fileStem(path)}));
          files.disabled=paths.disabled=ok.disabled=true;
          try {
            if(stale())throw Error('请切回自己的工程并重新打开批量新增。');
            for(const file of files.files){
              if(stale())throw Error('工程已变化，没有修改素材表。');
              if(!accept.split(',').some(ext=>file.name.toLowerCase().endsWith(ext)))throw Error('文件类型不匹配：'+file.name);
              if(file.size>256*1024*1024)throw Error('单个文件不能超过 256 MB：'+file.name);
              status.textContent='正在复制 · '+file.name;
              if(!uploaded.has(file)){
                // 先在本地解码，损坏的图片不入库。仅校验文件头无法发现截断图片。
                if(accept.includes('.png')){
                  try {const bitmap=await createImageBitmap(file);bitmap.close();}
                  catch {throw Error('图片文件头或内容无效：'+file.name);}
                  if(stale())throw Error('工程已变化，没有修改素材表。');
                }
                const res=await fetch('/api/media/upload?name='+encodeURIComponent(file.name),{method:'POST',headers:{'X-MW-Video':'1'},body:file});
                const r=await res.json();if(!res.ok||!r.ok)throw Error(r.error?.message||'复制失败：'+file.name);
                uploaded.set(file,r.path);
              }
              sources.push({path:uploaded.get(file),name:fileStem(file.name)});
            }
            if(stale())throw Error('工程已变化，没有修改素材表。');
            const names=new Set(S.media.map(m=>m.name));
            const made=sources.map(({path,name})=>{
              const base=name;for(let i=2;names.has(name);i++)name=base+'_'+i;
              names.add(name);return makeMediaLine(type,name,path);
            });
            if(!made.length)return;
            MW.mark('批量新增'+label);doc.media=[String(before||'').trimEnd(),...made.map(m=>m.text)].filter(Boolean).join('\n');
            MW.S.ui.dirty=true;syncMedia();S.sel=S.media.find(m=>m.name===made.at(-1).name)||S.sel;
            MW.Dialogs.close();MW.emit('doc');MW.compileNow();render();MW.toast(`已新增 ${made.length} 项，可一次撤销`,'ok');
          }catch(e){status.textContent=e.message==='Failed to fetch'?'复制中断，请检查文件格式和本机服务后重试。':e.message;files.disabled=paths.disabled=false;count();}
        };
      }});
  }
  /* ---------------- 从资源管理器拖入文件：按当前媒体库分类校验并直接入库 ---------------- */
  const DROP_IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'webp', 'gif'];
  const DROP_AUDIO_EXTS = ['mp3', 'wav', 'flac', 'ogg', 'm4a', 'm4b', 'aac', 'opus', 'wma', 'aiff', 'aif'];
  const DROP_FONT_EXTS = ['ttf', 'otf'];
  const DROP_VIDEO_EXTS = ['mp4', 'm4v', 'webm', 'mov', 'mkv'];
  let fileDropHint = null;

  function dropFileExt(name) { return (String(name || '').split('.').pop() || '').toLowerCase(); }
  function fileDropRule(t) {
    if (!MW.S.doc) return { ok: false, message: '还没有打开工程，不能导入素材' };
    if (!t || t.kind !== 'media') return { ok: false, message: '请先在左侧媒体库打开要导入的分类（音频 / 立绘 / 背景等）再拖入文件' };
    if (t.type === 'Video') return { ok: true, video: true, editor: 'Video', label: '视频', exts: DROP_VIDEO_EXTS, acceptText: DROP_VIDEO_EXTS.map((x) => '.' + x).join(' / ') };
    const types = (EDITORS.find((e) => e.key === t.type)?.types || []).filter((x) => MEDIA_DEFAULTS[x]?.some(([k]) => k === 'filepath' || k === 'fontfile'));
    if (!types.length) return { ok: false, message: '位置类素材不支持拖入文件' };
    const first = (NEW_BUTTONS[t.type] || []).map((x) => x.t).find((x) => types.includes(x)) || types[0];
    const meta = TYPE_META[first] || {};
    const editor = meta.editor || t.type;
    let exts;
    if (editor === 'Audio') exts = DROP_AUDIO_EXTS;
    else if (editor === 'Text') exts = DROP_FONT_EXTS;
    else if (['Animation', 'Bubble', 'Background'].includes(editor)) exts = DROP_IMAGE_EXTS;
    else return { ok: false, message: '当前分类不支持拖入文件' };
    return { ok: true, target: first, editor, label: meta.label || t.type, exts, acceptText: exts.map((x) => '.' + x).join(' / ') };
  }
  function isExternalFilesDrag(e) {
    const dt = e && e.dataTransfer;
    if (!dt) return false;
    const types = Array.from(dt.types || []);
    if (types.includes('application/x-mw-asset') || types.includes('application/mw-tile')) return false;
    return types.includes('Files') || !!(dt.files && dt.files.length);
  }
  function showFileDropHint(info) {
    if (!fileDropHint || !fileDropHint.isConnected) {
      fileDropHint = document.createElement('div');
      fileDropHint.id = 'mwFileDropHint';
      fileDropHint.style.cssText = 'position:fixed;left:50%;bottom:40px;transform:translateX(-50%);z-index:1000001;pointer-events:none;padding:10px 18px;border-radius:10px;font:14px/1.5 var(--font-ui,system-ui),sans-serif;color:#fff;box-shadow:0 8px 24px rgba(0,0,0,.28);max-width:min(760px,92vw);text-align:center;';
      fileDropHint.innerHTML = '<div data-hint-title style="font-weight:600"></div><div data-hint-sub style="font-size:12px;opacity:.88;margin-top:2px"></div>';
      document.body.appendChild(fileDropHint);
    }
    fileDropHint.style.background = info.ok ? 'rgba(31,111,235,.96)' : 'rgba(180,35,24,.96)';
    fileDropHint.querySelector('[data-hint-title]').textContent = info.ok ? `松开即可导入到「${info.label}」` : '不能导入到此位置';
    fileDropHint.querySelector('[data-hint-sub]').textContent = info.ok ? `只接受 ${info.acceptText}` : info.message;
    fileDropHint.style.display = '';
  }
  function hideFileDropHint() {
    if (fileDropHint && fileDropHint.isConnected) fileDropHint.remove();
    fileDropHint = null;
  }
  async function importDroppedVideos(rule, files) {
    const bad = [], good = [];
    for (const file of files) {
      const ext = dropFileExt(file.name);
      if (!ext || !rule.exts.includes(ext)) bad.push(file.name || '未命名文件'); else good.push(file);
    }
    if (bad.length) MW.toast(`格式不匹配，已拒绝：${bad.slice(0, 3).join('、')}${bad.length > 3 ? ` 等 ${bad.length} 个` : ''}。「${rule.label}」只接受 ${rule.acceptText}`, 'warn', 4600);
    if (!good.length) return;
    let done = 0; const failed = [];
    for (const file of good) {
      try { await MW.VideoLibrary.upload(file); done++; }
      catch (e) { failed.push(`${file.name}（${(e && e.message) || e}）`); }
    }
    if (done) { await refreshVideoList(true); render(); MW.toast(`已导入 ${done} 个视频`, 'ok', 2200); }
    if (failed.length) MW.toast(`部分视频导入失败：${failed.slice(0, 2).join('、')}${failed.length > 2 ? ` 等 ${failed.length} 个` : ''}`, 'warn', 4200);
  }
  async function importDroppedFiles(rule, files) {
    const doc = MW.S.doc;
    if (!doc) return;
    const accepted = [], rejected = [];
    for (const file of files) {
      const ext = dropFileExt(file.name);
      if (!ext || !rule.exts.includes(ext)) { rejected.push({ name: file.name || '未命名文件', why: '格式不匹配' }); continue; }
      if (file.size > 256 * 1024 * 1024) { rejected.push({ name: file.name, why: '超过 256 MB' }); continue; }
      if (rule.editor === 'Animation' || rule.editor === 'Bubble' || rule.editor === 'Background') {
        try { const bm = await createImageBitmap(file); bm.close(); }
        catch { rejected.push({ name: file.name, why: '图片内容无效' }); continue; }
      }
      if (MW.S.doc !== doc) { MW.toast('工程已切换，已取消本次拖入导入', 'warn', 3200); return; }
      try {
        const res = await fetch('/api/media/upload?name=' + encodeURIComponent(file.name), { method: 'POST', headers: { 'X-MW-Video': '1' }, body: file });
        const r = await res.json().catch(() => ({}));
        if (!res.ok || !r.ok) throw new Error((r.error && (r.error.message || r.error.code)) || ('复制失败（HTTP ' + res.status + '）'));
        accepted.push({ path: r.path, name: fileStem(file.name) });
      } catch (e) { rejected.push({ name: file.name, why: (e && e.message) || String(e) }); }
    }
    if (MW.S.doc !== doc) { MW.toast('工程已切换，已取消本次拖入导入', 'warn', 3200); return; }
    if (rejected.length) {
      const sample = rejected.slice(0, 3).map((x) => `${x.name}（${x.why}）`).join('、');
      const tail = rejected.length > 3 ? ` 等 ${rejected.length} 个` : '';
      const onlyFormat = rejected.every((x) => x.why === '格式不匹配');
      const msg = onlyFormat
        ? `格式不匹配，已拒绝：${sample}${tail}。「${rule.label}」只接受 ${rule.acceptText}`
        : `已跳过 ${rejected.length} 个文件：${sample}${tail}`;
      MW.toast(msg, 'warn', 4600);
    }
    if (!accepted.length) return;
    const used = new Set(S.media.map((m) => m.name));
    const made = accepted.map(({ path, name }) => {
      let n = name, base = name;
      for (let i = 2; used.has(n); i++) n = base + '_' + i;
      used.add(n);
      return makeMediaLine(rule.target, n, path);
    }).filter(Boolean);
    if (!made.length) return;
    MW.mark('拖入导入' + rule.label);
    doc.media = [String(doc.media || '').trimEnd(), ...made.map((m) => m.text)].filter(Boolean).join('\n');
    MW.S.ui.dirty = true;
    syncMedia();
    S.sel = S.media.find((m) => m.name === made.at(-1).name) || S.sel;
    MW.emit('doc');
    if (MW.compileNow) MW.compileNow();
    render();
    MW.toast(`已导入 ${made.length} 个「${rule.label}」素材`, 'ok', 2200);
  }
  function onFileDragOver(e) {
    if (!isExternalFilesDrag(e) || e.defaultPrevented) return;
    if (MW.S?.mode !== 'normal' || !rootEl() || !MW.S.ready) return;
    if (document.querySelector('#modalRoot.open')) return;
    const info = fileDropRule(activeTab());
    e.preventDefault();
    if (e.dataTransfer) { try { e.dataTransfer.dropEffect = info.ok ? 'copy' : 'none'; } catch (_) {} }
    showFileDropHint(info);
  }
  function onFileDrop(e) {
    if (!isExternalFilesDrag(e) || e.defaultPrevented) return;
    if (MW.S?.mode !== 'normal' || !rootEl() || !MW.S.ready) return;
    if (document.querySelector('#modalRoot.open')) return;
    e.preventDefault();
    hideFileDropHint();
    const files = Array.from(e.dataTransfer?.files || []);
    if (!files.length) return;
    const info = fileDropRule(activeTab());
    if (!info.ok) return MW.toast(info.message, 'warn', 3600);
    if (MW.S.ui?.previewDoc || MW.Atelier?.practicing) return MW.toast('正在看示例画面或练习中，不能导入素材。请先切回自己的工程。', 'warn', 3400);
    void (info.video ? importDroppedVideos(info, files) : importDroppedFiles(info, files));
  }

  /** 官方容器 Ctrl+C：复制元素（不是属性；属性在 Alt+V / 右键里） */
  function copyElements() {
    const mediaTab = activeTab();
    if (!mediaTab || mediaTab.kind !== 'media') return false;
    const names = S.multi.length ? S.multi.slice() : (S.sel ? [S.sel.name] : []);
    if (!names.length) return false;
    const lines = String((MW.S.doc && MW.S.doc.media) || '').split('\n');
    S.clipMedia = names.map((n) => lines.find((l) => {
      const m = l.match(/^([^=]+?)\s*=/);
      return m && m[1].trim() === n;
    })).filter(Boolean);
    MW.toast(`已复制 ${S.clipMedia.length} 个素材（Ctrl+V 粘贴）`, 'ok', 1600);
    return true;
  }
  /** 官方容器 Ctrl+V：粘贴元素，重名自动加 _cp */
  function pasteElements() {
    const mediaTab = activeTab();
    if (!mediaTab || mediaTab.kind !== 'media' || !S.clipMedia.length) return false;
    if (MW.mark) MW.mark('粘贴素材');
    const doc = MW.S.doc;
    let add = [];
    S.clipMedia.forEach((line) => {
      const m = line.match(/^([^=]+?)\s*=/);
      if (!m) return;
      let base = m[1].trim() + '_cp';
      let name = base;
      const all = String(doc.media || '') + '\n' + add.join('\n');
      while (new RegExp('^\\s*' + name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*=', 'm').test(all)) name += '_cp';
      add.push(line.replace(/^([^=]+?)\s*=/, name + ' = '));
    });
    if (!add.length) return false;
    doc.media = String(doc.media || '').replace(/\s*$/, '') + '\n' + add.join('\n');
    MW.S.ui.dirty = true;
    syncMedia();
    if (MW.compileNow) MW.compileNow();
    if (MW.emit) MW.emit('doc');
    const last = add[add.length - 1].match(/^([^=]+?)\s*=/);
    if (last) S.sel = S.media.find((x) => x.name === last[1].trim()) || S.sel;
    render();
    MW.toast(`已粘贴 ${add.length} 个素材`, 'ok', 1600);
    return true;
  }
  /* ===== 官方更名广播 Boardcast.py:rename_media =====
   * 实现在 Rust 内核（crates/kernel/src/boardcast.rs），前端只负责调用与提示。
   * 为什么不再本地字符串替换：原版按「类型 + 引用位置」定向改写，并走
   * MediaDef / RplGenLog 的解析→导出流程；本地全局替换容易误改同名子串，
   * 也会绕过原版白名单（此前虚构 Prop 类型就是这类错误）。
   */
  async function renameMedia(oldName, newName) {
    const doc = MW.S.doc;
    if (!doc || !newName || newName === oldName) return;
    if (/^\s|\s$|[=\r\n{}<>]/.test(newName)) return MW.toast('新名字不能包含等号、花括号、尖括号、换行或首尾空格；未做任何修改', 'warn', 3200);
    if (S.media.some((m) => m.name === newName)) return MW.toast('已有同名素材：' + newName + '；未做任何修改', 'warn', 3000);
    const followRename = () => {
      if (S.sel && S.sel.name === oldName) S.sel = { ...S.sel, name: newName };
      if (Array.isArray(S.multi)) S.multi = S.multi.map((n) => (n === oldName ? newName : n));
      if (Array.isArray(S.fixed)) S.fixed = S.fixed.map((n) => (n === oldName ? newName : n));
    };
    const mode = MW.Preferences?.current?.renameBroadcast || 'ask';
    const doBroadcast = mode === 'yes' || (mode === 'ask' && await MW.native.confirm(`是否将「${oldName}」→「${newName}」同步广播替换剧本、角色表和引用？\n选「取消」则仅更改媒体定义自身名称。`, '重命名广播'));
    if (!doBroadcast) {
      if (MW.mark) MW.mark('重命名媒体定义（不广播）');
      const re = new RegExp(`^(\\s*)${MW.escapeRe(oldName)}(\\s*=)`, 'm');
      doc.media = String(doc.media || '').replace(re, `$1${newName}$2`);
      MW.S.ui.dirty = true;
      followRename();
      syncMedia();
      if (MW.compileNow) MW.compileNow();
      if (MW.emit) MW.emit('doc');
      MW.toast('已仅更新媒体定义名称（未广播引用）', 'ok');
      return;
    }
    const src = S.media.find((m) => m.name === oldName);
    const ty = src ? src.type : '';
    if (MW.mark) MW.mark('重命名素材并广播引用');
    let r;
    try {
      r = await MW.api.rename(doc, 'media', oldName, newName, { mediaType: ty });
    } catch (e) {
      const msg = String(e && e.message ? e.message : e);
      MW.toast('更名失败：' + msg + (/未做任何修改/.test(msg) ? '' : '（未做任何修改）'), 'err', 4200);
      return;
    }
    doc.media = r.media;
    doc.rgl = r.rgl;
    doc.chars = r.chars;
    // 立绘映射（doc.portraits）是摸工坊扩展数据，原版没有，仍由前端维护
    let pCount = 0;
    Object.keys(doc.portraits || {}).forEach((k) => {
      const m = doc.portraits[k];
      Object.keys(m).forEach((d) => { if (m[d] === oldName) { m[d] = newName; pCount++; } });
    });
    MW.S.ui.dirty = true;
    followRename();
    syncMedia();
    if (MW.compileNow) MW.compileNow();
    if (MW.emit) MW.emit('doc');
    const c = r.counts || {};
    const mCount = c.mediadef || 0;
    const rCount = c.logfile || 0;
    const cCount = c.chartab || 0;
    const total = mCount + rCount + cCount + pCount;
    MW.toast('已重命名并广播 ' + total + ' 处引用（媒体' + mCount + ' · 剧本' + rCount + ' · 角色' + (cCount + pCount) + '）', 'ok', 2600);
  }

  /* ===== 官方 Alt+V 粘贴属性（GUI_Container.py:281-313 PasteAttributesDialog） =====
   * 复制源素材属性 → 列出改动项（可切换看全部）→ 勾选 → 写入全部选中目标。
   * 跨类型只写交集字段；不写 name/type/filepath（避免把身份和路径贴过去）。
   */
  const ATTR_SKIP = ['name', 'type', '__type', 'filepath', 'fontfile', 'eyepath', 'mouthpath', 'fg_path', 'bg_path', 'sub_icon'];
  /** 官方 attribute_table 的交集思路：只有目标类型也具备的字段才允许粘贴 */
  const ATTR_ALLOWED = {
    Pos: ['pos', 'label_color'], FreePos: ['pos', 'label_color'],
    PosGrid: ['pos', 'end', 'x_step', 'y_step', 'label_color'],
    BezierCurve: ['pos', 'control_left', 'control_right', 'anchor', 'frame_point', 'speed_formula', 'label_color'],
    Text: ['fontfile', 'fontsize', 'color', 'line_limit', 'label_color', 'fx_strokes', 'fx_shadow', 'fx_glow', 'fx_blend', 'fx_opacity'],
    StrokeText: ['fontfile', 'fontsize', 'color', 'line_limit', 'edge_color', 'edge_width', 'projection', 'label_color', 'fx_strokes', 'fx_shadow', 'fx_glow', 'fx_blend', 'fx_opacity'],
    RichText: ['fontfile', 'fontsize', 'color', 'line_limit', 'edge_color', 'edge_width', 'projection', 'scale', 'sub_key', 'sub_icon', 'label_color', 'fx_strokes', 'fx_shadow', 'fx_glow', 'fx_blend', 'fx_opacity'],
    HPLabel: ['fontfile', 'fontsize', 'color', 'marker', 'fg_path', 'bg_path', 'align', 'width', 'repeat', 'label_color'],
    Bubble: ['filepath', 'scale', 'Main_Text', 'Header_Text', 'pos', 'mt_pos', 'mt_rotate', 'ht_pos', 'ht_rotate', 'ht_target', 'align', 'vertical_align', 'head_align', 'line_distance', 'line_num_est', 'label_color'],
    Balloon: ['filepath', 'scale', 'Main_Text', 'Header_Text', 'pos', 'mt_pos', 'mt_rotate', 'ht_pos', 'ht_rotate', 'ht_target', 'align', 'vertical_align', 'head_align', 'line_distance', 'line_num_est', 'label_color'],
    DynamicBubble: ['filepath', 'scale', 'Main_Text', 'Header_Text', 'pos', 'mt_pos', 'mt_end', 'ht_pos', 'ht_target', 'fill_mode', 'fit_axis', 'line_distance', 'label_color'],
    ChatWindow: ['filepath', 'scale', 'sub_key', 'sub_Bubble', 'sub_Anime', 'sub_align', 'pos', 'sub_pos', 'sub_end', 'am_left', 'am_right', 'sub_distance', 'label_color'],
    Background: ['filepath', 'scale', 'pos', 'label_color'],
    Animation: ['filepath', 'scale', 'pos', 'tick', 'loop', 'label_color'],
    Sprite: ['filepath', 'eyepath', 'mouthpath', 'scale', 'pos', 'tick', 'blink_mean', 'blink_std', 'label_color'],
    Audio: ['filepath', 'volume', 'label_color'],
    BGM: ['filepath', 'volume', 'loop', 'label_color'],
  };
  function allowedFor(type) {
    return ATTR_ALLOWED[type] || ['pos', 'scale', 'filepath', 'label_color'];
  }
  function copyAttributes() {
    if (!S.sel) return MW.toast('先选中一个素材再复制属性', 'warn');
    if (S.multi.length > 1) return MW.toast('复制了多个对象，无法粘贴属性（官方限制）', 'warn');
    S.attrClip = { name: S.sel.name, type: S.sel.type, args: Object.assign({}, S.sel.args) };
    MW.toast('已复制「' + S.sel.name + '」的属性，Alt+V 粘贴', 'ok', 1800);
  }
  function pasteAttributes() {
    const clip = S.attrClip;
    if (!clip) return MW.toast('没有复制的对象，无法粘贴属性', 'warn');
    const targets = S.multi.length ? S.media.filter((m) => S.multi.indexOf(m.name) >= 0) : (S.sel ? [S.sel] : []);
    if (!targets.length) return MW.toast('先选中要粘贴到的素材', 'warn');
    if (targets.length > 1 && clip.name && targets.some((m) => m.name === clip.name)) {
      // 官方：目标多选时允许，源本身也在其中则跳过自身字段覆盖提示
    }
    const srcAllowed = allowedFor(clip.type);
    const keys = Object.keys(clip.args).filter((k) => ATTR_SKIP.indexOf(k) < 0
      && srcAllowed.indexOf(k) >= 0
      && targets.every((t) => allowedFor(t.type).indexOf(k) >= 0));
    if (!keys.length) return MW.toast('源素材与目标类型没有可粘贴的交集字段', 'warn');
    const diff = keys.filter((k) => targets.every((m) => JSON.stringify(m.args[k]) !== JSON.stringify(clip.args[k])));
    S.attrDlg = { keys, diff, onlyDiff: true, checked: (diff.length ? diff : keys).slice(), targets: targets.map((m) => m.name) };
    render();
  }
  function attrDialogHTML() {
    const d = S.attrDlg;
    if (!d) return '';
    const list = d.onlyDiff ? d.diff : d.keys;
    const rows = list.map((k) => `<label class="attr-opt"><input type="checkbox" data-attr-key="${esc(k)}" ${d.checked.indexOf(k) >= 0 ? 'checked' : ''}>
      <span>${esc(k)}</span><code>${esc(ser(d.targets.length ? S.media.find((m) => m.name === d.targets[0]).args[k] : '') ).slice(0, 22)} → ${esc(ser(d.keys.indexOf(k) >= 0 ? (S.attrClip.args[k]) : '')).slice(0, 22)}</code></label>`).join('');
    return `<div class="attr-mask" data-act="attrClose"></div><div class="attr-dlg" role="dialog" aria-label="粘贴属性">
      <div class="attr-head"><b>粘贴属性</b><span>${d.targets.length} 个目标</span><button data-act="attrClose" aria-label="关闭">×</button></div>
      <div class="attr-tools"><label><input type="checkbox" id="attrOnlyDiff" ${d.onlyDiff ? 'checked' : ''}> 只看改动项（${d.diff.length}）</label>
        <button data-act="attrAll">全选</button><button data-act="attrNone">全不选</button></div>
      <div class="attr-list">${rows || '<div class="attr-empty">没有差异项，点「只看改动项」取消勾选可查看全部</div>'}</div>
      <div class="attr-foot"><span>来源：${esc(S.attrClip.name)}</span><span class="sp"></span>
        <button data-act="attrClose">取消</button><button class="primary" data-act="attrApply">粘贴 ${d.checked.length} 项</button></div>
    </div>`;
  }
  function applyAttributes() {
    const d = S.attrDlg;
    if (!d) return;
    if (!d.checked.length) return MW.toast('没有勾选任何属性', 'warn');
    let n = 0;
    d.targets.forEach((name) => {
      const patch = {};
      d.checked.forEach((k) => { patch[k] = S.attrClip.args[k]; });
      if (Object.keys(patch).length) { patchMedia(name, patch, '粘贴属性'); n++; }
    });
    S.attrDlg = null; S.multi = [];
    render();
    MW.toast('已把 ' + d.checked.length + ' 项属性粘贴到 ' + n + ' 个素材', 'ok', 2200);
  }
  /** 粘贴属性对话框：浮层挂 body，避免被工作区 overflow 裁剪 */
  function bindAttrDialog() {
    let box = document.getElementById('attrDlgHost');
    if (!box) {
      box = document.createElement('div');
      box.id = 'attrDlgHost';
      box.style.cssText = 'position:fixed;inset:0;z-index:9000;pointer-events:none';
      document.body.appendChild(box);
    }
    if (!S.attrDlg) { box.innerHTML = ''; box.style.pointerEvents = 'none'; box.hidden = true; return; }
    box.hidden = false;
    box.style.pointerEvents = 'auto';
    box.innerHTML = attrDialogHTML();
    const d = S.attrDlg;
    box.querySelectorAll('[data-attr-key]').forEach((cb) => {
      cb.onchange = () => {
        const k = cb.dataset.attrKey;
        if (cb.checked) { if (d.checked.indexOf(k) < 0) d.checked.push(k); }
        else d.checked = d.checked.filter((x) => x !== k);
        const btn = box.querySelector('[data-act="attrApply"]');
        if (btn) btn.textContent = '粘贴 ' + d.checked.length + ' 项';
      };
    });
    const od = box.querySelector('#attrOnlyDiff');
    if (od) od.onchange = () => {
      d.onlyDiff = od.checked;
      d.checked = (d.onlyDiff ? d.diff : d.keys).slice();
      bindAttrDialog();
    };
    box.querySelectorAll('[data-act]').forEach((b) => {
      b.onclick = (e) => {
        e.stopPropagation();
        const a = b.dataset.act;
        if (a === 'attrClose') { S.attrDlg = null; bindAttrDialog(); }
        else if (a === 'attrAll') { d.checked = (d.onlyDiff ? d.diff : d.keys).slice(); bindAttrDialog(); }
        else if (a === 'attrNone') { d.checked = []; bindAttrDialog(); }
        else if (a === 'attrApply') applyAttributes();
      };
    });
  }
    return {
      batchAdd, dropFileExt, fileDropRule, isExternalFilesDrag, showFileDropHint, hideFileDropHint,
      importDroppedVideos, importDroppedFiles, onFileDragOver, onFileDrop, copyElements, pasteElements,
      renameMedia, allowedFor, copyAttributes, pasteAttributes, attrDialogHTML, applyAttributes, bindAttrDialog,
    };
  }

  MW.Features.EchoNormal.createMediaTools = createMediaTools;
})();
