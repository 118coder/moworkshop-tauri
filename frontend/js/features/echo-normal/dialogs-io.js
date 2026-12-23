/* Layer: feature (echo-normal)
 * Responsibility: Normal-mode dialogs and IO: project settings, export media/scripts menu, native file picker/path picker, media relocation (find missing assets) dialog and auto check.
 * Depends on: injected { MW, S, esc, icon, render, syncMedia, projName, normalizePropertyPath, patchMedia, getRoot } from echo-normal controller.
 * Exposes: MW.Features.EchoNormal.createDialogsIO(ctx) -> { openProjectSettings, exportScripts, filePickerSpec, pickNativePath, pickPathFor, openPathPicker, checkMediaMissing, openRelocateDialog, maybeRelocate }.
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.EchoNormal = MW.Features.EchoNormal || {};

  function createDialogsIO(ctx = {}) {
    const MW = ctx.MW || window.MW;
    const S = ctx.S || {};
    const esc = typeof ctx.esc === 'function' ? ctx.esc : (s) => String(s == null ? '' : s);
    const icon = typeof ctx.icon === 'function' ? ctx.icon : () => '';
    const render = (...args) => { if (typeof ctx.render === 'function') return ctx.render(...args); };
    const syncMedia = (...args) => { if (typeof ctx.syncMedia === 'function') return ctx.syncMedia(...args); };
    const projName = (...args) => (typeof ctx.projName === 'function' ? ctx.projName(...args) : '');
    const normalizePropertyPath = (...args) => (typeof ctx.normalizePropertyPath === 'function' ? ctx.normalizePropertyPath(...args) : '');
    const patchMedia = (...args) => { if (typeof ctx.patchMedia === 'function') return ctx.patchMedia(...args); };
    const rootEl = () => (typeof ctx.getRoot === 'function' ? ctx.getRoot() : null);
  /** 官方项目设置（GUI_NewProject 项目设置复用向导）：名称/封面/分辨率/帧率/图层 */
  function openProjectSettings() {
    const doc = MW.S.doc;
    if (!doc) return;
    const meta = doc.meta || (doc.meta = {});
    const cfg = doc.config || (doc.config = { width: 1920, height: 1080, frameRate: 30, zorder: [] });
    const host = document.createElement('div');
    host.className = 'en-dlg';
    host.style.cssText = 'position:fixed;inset:0;z-index:9500;pointer-events:auto';
    const fld = (id, label, val) => `<label class="en-dlg-field">${label}
      <input class="input en-dlg-control" id="${id}" value="${esc(val == null ? '' : val)}"></label>`;
    host.innerHTML = `<div class="attr-mask" data-close="1"></div>
      <div class="attr-dlg" role="dialog" aria-label="项目设置" style="width:min(640px,94vw)">
        <div class="attr-head"><b>项目设置</b><span>${esc(meta.name || '未命名工程')}</span><button data-close="1">×</button></div>
        <div class="en-dlg-form en-dlg-form2 en-dlg-pad">
          ${fld('psName', '工程名', meta.name)}
          ${fld('psAuthor', '作者', meta.author)}
          ${fld('psCover', '封面路径', meta.cover)}
          ${fld('psLicence', '许可', meta.licence)}
          ${fld('psWidth', '画布宽', cfg.width)}
          ${fld('psHeight', '画布高', cfg.height)}
          ${fld('psFps', '帧率', cfg.frameRate)}
          ${fld('psZorder', '图层顺序（逗号分隔）', (cfg.zorder || []).join(','))}
          <label class="en-dlg-field en-dlg-field-full">描述
            <textarea class="textarea en-dlg-textarea" id="psDescribe">${esc(meta.describe || '')}</textarea></label>
        </div>
        <div class="attr-foot"><span class="tiny">画布宽高须为正偶数</span><span class="sp"></span>
          <button data-close="1">取消</button><button class="primary" id="psOk">确定</button></div>
      </div>`;
    document.body.appendChild(host);
    const close = () => host.remove();
    host.querySelectorAll('[data-close]').forEach((b) => b.onclick = close);
    host.querySelector('#psOk').onclick = () => {
      const g = (id) => host.querySelector('#' + id).value.trim();
      const w = Math.round(Number(g('psWidth'))), h = Math.round(Number(g('psHeight'))), fps = Math.round(Number(g('psFps')));
      if (!(w > 0 && w % 2 === 0 && h > 0 && h % 2 === 0)) return MW.toast('画布宽高必须是正偶数', 'warn');
      if (!(fps >= 1 && fps <= 120)) return MW.toast('帧率范围 1-120', 'warn');
      if (MW.mark) MW.mark('项目设置');
      meta.name = g('psName') || meta.name;
      meta.author = g('psAuthor');
      meta.cover = g('psCover');
      meta.licence = g('psLicence');
      meta.describe = host.querySelector('#psDescribe').value;
      cfg.width = w; cfg.height = h; cfg.frameRate = fps;
      cfg.zorder = g('psZorder').split(',').map((s) => s.trim()).filter(Boolean);
      MW.S.ui.dirty = true;
      close();
      if (MW.compileNow) MW.compileNow();
      if (MW.emit) MW.emit('doc');
      render();
      MW.toast('项目设置已更新（记得保存）', 'ok', 1800);
    };
  }
  function downloadText(name, text) {
    const blob = new Blob([String(text == null ? '' : text)], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  const EXPORT_ITEMS = [
    { id: 'media', label: '媒体库定义', hint: '.媒体库.txt' },
    { id: 'chars', label: '角色配置表', hint: '.角色配置.tsv' },
    { id: 'rgl-echo', label: '回声剧本', hint: '.回声.rgl' },
    { id: 'csv', label: '台词表', hint: '.csv' },
  ];
  /** 官方“导出脚本三件套”：媒体库.txt / 角色配置.tsv / 每个剧本.rgl
   *  走 Rust 内核的「解析→按原版规则导出」，保证导出内容=编译所见（不再直接吐原文）。
   *  可选内容由用户在菜单中勾选。
   */
  async function runExport(formats) {
    const doc = MW.S.doc;
    if (!doc) return MW.toast('没有打开工程', 'warn');
    if (!formats.length) return MW.toast('请至少勾选一项要导出的内容', 'warn');
    try {
      const results = await Promise.all(formats.map((fmt) => MW.api.exportDoc(doc, fmt, false)));
      results.forEach((r, i) => downloadText(r.filename || `${projName()}.${formats[i]}`, r.content));
      MW.toast(`已导出 ${results.length} 个文件：${results.map((r) => r.filename).join('、')}`, 'ok', 2600);
    } catch (e) {
      MW.toast('导出失败：' + (e && e.message ? e.message : e), 'err', 4200);
    }
  }
  function openExportMenu(anchor) {
    document.querySelectorAll('.en-xmenu').forEach((x) => x.remove());
    const host = document.createElement('div');
    host.className = 'en-xmenu ctx-menu';
    host.setAttribute('role', 'menu');
    host.setAttribute('aria-label', '选择导出内容');
    const picks = new Set(['media', 'chars', 'rgl-echo']);
    host.innerHTML = `<div class="en-xmenu-head">选择要导出的内容</div>${EXPORT_ITEMS.map((it) => `<button type="button" class="ctx-item en-xitem ${picks.has(it.id) ? 'on' : ''}" role="menuitemcheckbox" aria-checked="${picks.has(it.id)}" data-efmt="${it.id}"><span class="en-xcheck" aria-hidden="true"></span><span class="en-xtitle">${esc(it.label)}</span><span class="en-xhint">${esc(it.hint)}</span></button>`).join('')}
      <div class="ctx-sep"></div>
      <div class="en-xmenu-foot"><button type="button" class="btn small ghost" data-eall>全选</button><button type="button" class="btn small primary" data-ego>导出所选 (${picks.size})</button></div>`;
    document.body.appendChild(host);
    const go = host.querySelector('[data-ego]');
    const sync = () => {
      host.querySelectorAll('[data-efmt]').forEach((b) => {
        const on = picks.has(b.dataset.efmt);
        b.classList.toggle('on', on);
        b.setAttribute('aria-checked', String(on));
      });
      go.textContent = `导出所选 (${picks.size})`;
      const all = host.querySelector('[data-eall]');
      if (all) all.textContent = picks.size === EXPORT_ITEMS.length ? '全不选' : '全选';
    };
    const place = () => {
      const a = anchor && anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : { left: 80, bottom: 80, top: 80 };
      const r = host.getBoundingClientRect();
      host.style.left = Math.max(8, Math.min(a.left, window.innerWidth - r.width - 8)) + 'px';
      host.style.top = Math.max(8, Math.min(a.bottom + 4, window.innerHeight - r.height - 8)) + 'px';
    };
    place();
    sync();
    host.querySelectorAll('[data-efmt]').forEach((b) => {
      b.onclick = (e) => { e.stopPropagation(); const id = b.dataset.efmt; if (picks.has(id)) picks.delete(id); else picks.add(id); sync(); };
    });
    host.querySelector('[data-eall]').onclick = (e) => {
      e.stopPropagation();
      if (picks.size === EXPORT_ITEMS.length) picks.clear(); else EXPORT_ITEMS.forEach((it) => picks.add(it.id));
      sync();
    };
    const close = () => {
      host.remove();
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', close);
    };
    const outside = (ev) => { if (ev.target && host.contains(ev.target)) return; close(); };
    const onKey = (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); close(); } };
    go.onclick = async (e) => {
      e.stopPropagation();
      const picked = EXPORT_ITEMS.filter((it) => picks.has(it.id)).map((it) => it.id);
      close();
      await runExport(picked);
    };
    setTimeout(() => {
      document.addEventListener('pointerdown', outside, true);
      document.addEventListener('keydown', onKey, true);
      window.addEventListener('resize', close);
      go.focus();
    }, 0);
  }
  function exportScripts() { openExportMenu(rootEl().querySelector('[data-act="exportScripts"]')); }

  function filePickerSpec(ty, key) {
    if (key === 'fontfile') return { kind: 'font', title: '选择字体文件', filter: '字体文件 (*.ttf;*.otf;*.ttc)|*.ttf;*.otf;*.ttc|所有文件 (*.*)|*.*' };
    if (ty === 'Audio' || ty === 'BGM') return { kind: 'audio', title: ty === 'BGM' ? '选择背景音乐' : '选择音效音频', filter: '音频文件 (*.mp3;*.wav;*.flac;*.ogg;*.m4a;*.aac;*.opus;*.wma;*.aiff;*.aif;*.m4b)|*.mp3;*.wav;*.flac;*.ogg;*.m4a;*.aac;*.opus;*.wma;*.aiff;*.aif;*.m4b|所有文件 (*.*)|*.*' };
    if (key === 'eyepath' || key === 'mouthpath' || key === 'fg_path' || key === 'bg_path' || ['Background', 'Animation', 'Sprite', 'Bubble', 'Balloon', 'DynamicBubble', 'ChatWindow'].includes(ty)) {
      const title = key === 'eyepath' || key === 'mouthpath' ? '选择立绘差分图层' : '选择图片';
      return { kind: 'image', title, filter: '图片文件 (*.png;*.jpg;*.jpeg;*.webp;*.gif;*.bmp)|*.png;*.jpg;*.jpeg;*.webp;*.gif;*.bmp|所有文件 (*.*)|*.*' };
    }
    if (ty === 'BuiltInAnimation' || ty === 'GroupedAnimation') return { kind: 'any', title: '选择媒体文件', filter: '媒体文件 (*.png;*.jpg;*.jpeg;*.webp;*.gif;*.mp4;*.webm)|*.png;*.jpg;*.jpeg;*.webp;*.gif;*.mp4;*.webm|所有文件 (*.*)|*.*' };
    return { kind: 'any', title: '选择文件', filter: '所有文件 (*.*)|*.*' };
  }
  /** 点击“选择”直接弹系统资源管理器（选择按钮 → 选文件，最多两次点击）；取消保持原路径。 */
  async function pickNativePath(spec, initialDir = '') {
    const paths = await MW.native.pickFiles(spec.kind, false, { title: spec.title, filter: spec.filter, initialDir });
    return paths && paths[0] ? paths[0] : null;
  }
  async function pickPathFor(key) {
    const m = S.sel;
    if (!m) return;
    const spec = filePickerSpec(m.type, key);
    let picked;
    try { picked = await pickNativePath(spec, m.args?.[key] || ''); }
    catch (e) { MW.toast('未能打开文件选择框：' + e.message, 'warn'); return; }
    if (!picked) return; // 取消：保留原路径
    let v = normalizePropertyPath(picked);
    if (!v) return;
    if ((m.type === 'Audio' || m.type === 'BGM') && key === 'filepath' && /\.(mp3|m4a|flac|aac|opus|wma|aiff|aif|m4b)$/i.test(v)) {
      // 直接选择时不再额外弹窗追问转换，避免超过两次点击；只有明确设为“自动转换”才转。
      const mode = MW.Preferences?.current?.autoConvert || 'ask';
      if (mode === 'yes') {
        try {
          const cr = await MW.api.audioConvert(v, 'wav');
          if (cr?.relativePath || cr?.path) { v = cr.relativePath || cr.path; MW.toast('已自动转换为 WAV：' + v, 'ok'); }
        } catch (ce) { MW.toast('音频转换失败，仍保留原路径：' + ce.message, 'warn'); }
      }
    }
    patchMedia(m.name, { [key]: v }, '设置' + key);
    render();
  }

  /** 文件路径选择：列出工程里已有的同类路径，也允许直接输入/粘贴绝对路径 */
  function openPathPicker(key) {
    const m = S.sel;
    if (!m) return;
    const known = [];
    S.media.forEach((x) => {
      ['filepath', 'fontfile', 'fg_path', 'bg_path', 'eyepath', 'mouthpath'].forEach((k) => {
        const v = x.args && x.args[k];
        if (v && String(v) !== 'black' && String(v) !== 'white' && known.indexOf(v) < 0) known.push(v);
      });
    });
    const host = document.createElement('div');
    host.className = 'en-dlg';
    host.style.cssText = 'position:fixed;inset:0;z-index:9500;pointer-events:auto';
    host.innerHTML = `<div class="attr-mask" data-close="1"></div>
      <div class="attr-dlg" role="dialog" aria-label="选择文件路径" style="width:min(620px,92vw)">
        <div class="attr-head"><b>选择文件路径</b><span>${esc(m.type)} · ${esc(key)}</span><button data-close="1">×</button></div>
        <div class="en-dlg-pad">
          <div style="display:flex;gap:8px;align-items:center">
            <input class="input en-dlg-control en-dlg-mono-field en-path-input" id="enPathInput" value="${esc(m.args[key] || '')}" placeholder="输入或粘贴完整路径（支持通配符 * 或 [0-9]）" style="flex:1">
            <button type="button" class="btn small" id="enPathBrowse">从本机浏览…</button>
          </div>
          <div class="en-dlg-list">
            ${known.length ? known.map((p) => `<button class="en-path-item en-dlg-path-item" data-path="${esc(p)}">${esc(p)}</button>`).join('')
              : '<div class="en-dlg-empty">工程里还没有可参考的路径，请直接输入或浏览本机文件</div>'}
          </div>
        </div>
        <div class="attr-foot"><span></span><span class="sp"></span>
          <button data-close="1">取消</button><button class="primary" id="enPathOk">确定</button></div>
      </div>`;
    document.body.appendChild(host);
    const close = () => host.remove();
    host.querySelectorAll('[data-close]').forEach((b) => b.onclick = close);
    host.querySelectorAll('[data-path]').forEach((b) => b.onclick = () => { host.querySelector('#enPathInput').value = b.dataset.path; });
    host.querySelector('#enPathBrowse').onclick = async () => {
      const filter = key === 'fontfile'
        ? '字体文件 (*.ttf;*.otf;*.ttc)|*.ttf;*.otf;*.ttc|所有文件 (*.*)|*.*'
        : (m.type === 'Audio' || m.type === 'BGM')
          ? '音频文件 (*.mp3;*.wav;*.flac;*.ogg;*.m4a;*.aac;*.opus;*.wma;*.aiff;*.aif;*.m4b)|*.mp3;*.wav;*.flac;*.ogg;*.m4a;*.aac;*.opus;*.wma;*.aiff;*.aif;*.m4b|所有文件 (*.*)|*.*'
          : '媒体文件 (*.png;*.jpg;*.webp;*.gif;*.mp4;*.webm)|*.png;*.jpg;*.jpeg;*.webp;*.gif;*.mp4;*.webm|所有文件 (*.*)|*.*';
      try {
        const kind = key === 'fontfile' ? 'font' : (m.type === 'Audio' || m.type === 'BGM' ? 'audio' : 'image');
        const paths = await MW.native.pickFiles(kind, false, { title: `选择 ${m.type} · ${key}`, filter });
        if (paths && paths[0]) host.querySelector('#enPathInput').value = MW.cleanPath ? MW.cleanPath(paths[0]) : paths[0];
      } catch (e) { MW.toast('未能调用系统选择器：' + (e && e.message ? e.message : e), 'warn'); }
    };
    host.querySelector('#enPathOk').onclick = async () => {
      let v = MW.cleanPath ? MW.cleanPath(host.querySelector('#enPathInput').value) : host.querySelector('#enPathInput').value.trim();
      close();
      if (!v || v === (m.args[key] || '')) return;
      if ((m.type === 'Audio' || m.type === 'BGM') && key === 'filepath' && /\.(mp3|m4a|flac|aac|opus|wma|aiff|aif|m4b)$/i.test(v)) {
        const mode = MW.Preferences?.current?.autoConvert || 'ask';
        const doConv = mode === 'yes' || (mode === 'ask' && await MW.native.confirm('回声工坊推荐将有损音频转为 WAV/OGG 以确保波形分析与帧同步。\n是否立即用 FFmpeg 自动转换为 WAV？', '音频转换'));
        if (doConv) {
          try {
            const cr = await MW.api.audioConvert(v, 'wav');
            if (cr?.relativePath || cr?.path) { v = cr.relativePath || cr.path; MW.toast('已自动转换为 WAV：' + v, 'ok'); }
          } catch (ce) { MW.toast('音频转换失败，仍保留原路径：' + ce.message, 'warn'); }
        }
      }
      patchMedia(m.name, { [key]: v }, '设置' + key);
      render();
    };
    const inp = host.querySelector('#enPathInput');
    inp.focus();
    inp.addEventListener('keydown', (ev) => {
      if (ev.isComposing || ev.keyCode === 229) return;
      if (ev.key === 'Enter') host.querySelector('#enPathOk').click();
      if (ev.key === 'Escape') close();
    });
  }
  /* 素材找回：用当前内存稿做快照。查询和预览不改变工程，确认后整批只压一个撤销点。 */
  let relocateBusy = false;
  const relFields={portrait:'独立立绘',music_override:'单句音乐',video:'视频',texture:'粒子贴图',bgm:'背景音乐',layer:'演出素材',variant:'图层差分',layer_tex:'演出贴图',eye_path:'眼睛',mouth_path:'口型',font_file:'字体',filepath:'素材',fontfile:'字体',fg_path:'前景',bg_path:'底图',sub_icon:'行内图标',eyepath:'眼睛',mouthpath:'口型',image:'图片',sound:'剧本声音'};
  const relPath=s=>(MW.cleanPath?MW.cleanPath(s):s.trim().replace(/^"(.*)"$/,'$1')).replace(/\\/g,'/');
  async function checkMediaMissing(){return (await MW.api.relink(MW.S.doc,{})).missing;}
  async function openRelocateDialog(preset,auto=false) {
    if(relocateBusy||!MW.S.doc||document.getElementById('mwRelink'))return;
    const doc=MW.S.doc,source=MW.S.source?.path||'',snapshot=JSON.stringify(doc),original=structuredClone(MW.EditWorkspace.pack(doc));
    const changed=()=>MW.S.doc!==doc||JSON.stringify(doc)!==snapshot||(MW.S.source?.path||'')!==source;
    let plan;
    try{relocateBusy=true;plan=await MW.api.relink(original,{});}
    catch(e){return MW.toast('检测素材失败：'+e.message,'err');}
    finally{relocateBusy=false;}
    if(changed()||MW.S.mode!=='normal')return;
    if(!plan.missing.length){
      if(!auto)MW.toast(`已检查 ${plan.checked} 处文件引用，没有发现缺失`+(plan.unsupported?`；另有 ${plan.unsupported} 处别名或不支持的路径未检查`:''),'ok',3500);
      return;
    }
    const focus=document.activeElement,host=document.createElement('dialog');host.id='mwRelink';host.setAttribute('aria-labelledby','relTitle');
    host.innerHTML=`<header><b id="relTitle">找回素材</b><span id="relStat"></span><button data-close title="关闭（Esc）" aria-label="关闭">${icon('close')}</button></header>
      <div class="rel-search"><label for="relDirs">搜索范围<small>每行一个目录</small></label><textarea spellcheck="false" id="relDirs" rows="2" placeholder="粘贴文件夹路径，可一次搜索多个目录"></textarea><div><button id="relPickDir">选择文件夹…</button><button id="relRoot">当前工程</button><button id="relSearch">${icon('search')}搜索目录</button></div></div>
      <div class="rel-tools"><select id="relFilter" aria-label="筛选状态"></select><input id="relQuery" type="search" aria-label="查找素材" placeholder="搜索素材、角色或路径"><button id="relUnique">选用唯一匹配</button><button id="relAll">全部脱机</button></div>
      <div id="relInfo" role="status"></div><div id="relRows" tabindex="-1"></div>
      <div class="rel-pages"><button id="relPrev">上一页</button><span></span><button id="relNext">下一页</button></div>
      <footer><span id="relHint"></span><button id="relBack">取消</button><button class="rel-primary" id="relOk">预览修改</button></footer>`;
    document.body.append(host);
    const $=s=>host.querySelector(s),btn=$('#relOk'),area=$('#relRows'),dirs=$('#relDirs'),filter=$('#relFilter'),query=$('#relQuery');
    const selections=new Map(),offline=new Set();let review=null,busy=false,page=0,limit=50,scope='';
    const selected=id=>selections.get(id)||'';
    const close=()=>{host.close();host.remove();if(focus?.isConnected)focus.focus({preventScroll:true});};
    const info=(s,error=false)=>{$('#relInfo').textContent=s;$('#relInfo').classList.toggle('error',error);};
    const warning='工程或素材已经变化。请关闭窗口，重新检测。';
    const showStats=()=>{
      const n=selections.size,total=plan.missing.length;
      $('#relStat').textContent=`[${n+offline.size}/${total}]`;
      $('#relHint').textContent=review?`本次修改 ${n} 处，其他 ${total-n} 处保留原路径。可整批撤销。`:`已选 ${n} 处 · 暂不处理 ${offline.size} 处 · 留空保留原路径`;
      btn.disabled=busy||!n;btn.textContent=review?`确认替换 ${n} 处`:'预览修改';
      $('#relBack').textContent=review?'返回选择':'取消';
    };
    const choose=(id,path,skip=false)=>{
      if(skip)offline.add(id);else offline.delete(id);
      if(path)selections.set(id,path);else selections.delete(id);
      showStats();
    };
    const getRows=()=>{
      const q=query.value.trim().toLowerCase();return plan.missing.filter(x=>{
        if(review)return selections.has(x.id);
        if(q&&!`${x.name} ${x.path} ${selected(x.id)}`.toLowerCase().includes(q))return false;
        if(filter.value==='pending')return !selections.has(x.id)&&!offline.has(x.id);
        if(filter.value==='picked')return selections.has(x.id);
        return !filter.value||filter.value===x.status;
      });
    };
    function renderList(){
      const f=filter.value,all=plan.missing.length;
      filter.innerHTML=[['','全部缺失',all],['choose','需确认',plan.conflicts],['unique','唯一匹配',plan.unique],['missing','未匹配',all-plan.unique-plan.conflicts],['pending','待处理',all-offline.size-selections.size],['picked','已选择',selections.size]].map(([k,s,n])=>`<option value="${k}">${s} · ${n}</option>`).join('');filter.value=f;
      const rows=getRows(),last=Math.max(0,Math.ceil(rows.length/limit)-1);page=Math.min(page,last);
      $('.rel-pages').hidden=last===0;$('.rel-pages span').textContent=`${page+1} / ${last+1} 页`;$('#relPrev').disabled=!page;$('#relNext').disabled=page>=last;
      $('.rel-search').hidden=$('.rel-tools').hidden=!!review;
      $('#relTitle').textContent=review?'确认新旧路径':'找回素材';
      $('#relUnique').disabled=!rows.some(r=>r.status==='unique'&&!offline.has(r.id)&&!selections.has(r.id));
      const visible=rows.slice(page*limit,(page+1)*limit);
      area.innerHTML=visible.map(x=>{
        const files=plan.candidates[x.group]||[],chosen=selected(x.id),skip=offline.has(x.id);
        const title=skip?'暂不处理':chosen?'已选':x.status==='choose'?`需确认 · ${files.length} 个候选`:x.status==='unique'?'唯一匹配':'未匹配';
        const detail=review?`<div class="rel-pair"><span>${esc(x.path)}</span><strong>${esc(review.get(x.id))}</strong></div>`:
          `<div class="rel-dest">${files.length?`<select aria-label="${esc(x.name)} 的候选位置"><option value="">${x.status==='choose'?'有重名或未完整扫描，请确认路径':'选择找到的文件'}</option>${files.map(p=>`<option ${chosen===p?'selected':''} value="${esc(p)}">${esc(p)}</option>`).join('')}</select>`:''}<input class="rel-next" spellcheck="false" aria-label="${esc(x.name)} 的新路径" placeholder="${skip?'保留脱机，填写后恢复':'或直接粘贴新文件的完整路径'}" value="${esc(chosen)}"></div><button class="rel-skip" aria-pressed="${skip}">${skip?'恢复':'脱机'}</button>`;
        return `<div class="rel-row" data-id="${esc(x.id)}" data-status="${chosen?'picked':skip?'skip':x.status}"><div class="rel-origin"><div><b>${esc(x.name)}</b><small>${relFields[x.field]}${x.line?` · 第 ${x.line} 行`:''}</small></div><span title="${esc(x.path)}">${esc(review?x.file:x.path)}</span><em>${esc(title)}</em></div>${detail}</div>`;
      }).join('')||'<div class="rel-empty">没有符合条件的素材，试试其他关键词或筛选。</div>';
      showStats();
    }
    function stateText(){
      const incomplete=!plan.complete?` · ${plan.skipped} 项跳过${plan.truncated?'，达到扫描上限':''}，请缩小范围复查`:'';
      const note=plan.unsupported?` · 未检查 ${plan.unsupported} 处别名或不支持的路径`:'';
      info((scope?`已扫描 ${plan.scanned} 项 · 唯一匹配 ${plan.unique} · 需确认 ${plan.conflicts}`:`已检查 ${plan.checked} 处引用 · 缺失 ${plan.missing.length} 处。可粘贴目录查找，或逐项填写。`)+incomplete+note,!!incomplete);
    }
    function searchScope(){return [...new Set(dirs.value.split(/\r?\n/).map(relPath).filter(Boolean))];}
    function setBusy(v){busy=v;for(const panel of host.querySelectorAll('.rel-search,.rel-tools,#relRows,.rel-pages'))panel.inert=v;showStats();}
    async function execute(action){
      if(busy||!host.isConnected)return;
      if(changed())return info(warning,true);
      const scan=action==='search',apply=action==='apply',options={ifRevision:plan.revision};
      if(scan){options.directories=searchScope();if(!options.directories.length){dirs.focus();return info('先粘贴一个或多个文件夹路径。',true);}}
      else {options.choices=[...selections].map(([id,path])=>({id,path}));options.apply=apply;}
      setBusy(true);info(scan?'正在检查子目录和同名文件…':'正在复核位置与文件类型…');
      try{
        const res=await MW.api.relink(original,options);
        if(!host.isConnected)return;
        if(changed()||res.root!==plan.root)return info(warning,true);
        if(scan){
          scope=dirs.value;plan=res;const live=new Set(res.missing.map(x=>x.id));
          for(const key of [...selections.keys(),...offline])if(!live.has(key)){offline.delete(key);selections.delete(key);}
          page=0;filter.value='';renderList();stateText();
        }else if(!apply){
          review=new Map(res.changes.map(x=>[x.id,x.after]));page=0;renderList();area.scrollTop=0;info('请核对每项新路径。确认只更新当前工作稿，不会移动文件或覆盖原工程。');btn.focus();
        }else{
          if(!res.applied||!res.updated||res.changes.some(x=>review.get(x.id)!==x.after))return info('新路径发生变化，请返回选择并重新预览。',true);
          MW.mark('批量找回素材');MW.EditWorkspace.restore(res.updated);MW.EditWorkspace.bindCopy(doc,res.updated);Object.assign(doc,res.updated);syncMedia();close();MW.emit('doc');MW.compileNow();render();
          MW.toast(`已更新 ${res.changes.length} 处引用，可以整批撤销`,'ok',3000);
        }
      }catch(e){if(host.isConnected)info(e.name==='AbortError'?'扫描超时，请缩小搜索目录。':e.message,true);}
      finally{if(host.isConnected)setBusy(false);}
    }
    host.oncancel=e=>{e.preventDefault();close();};host.onkeydown=e=>{e.stopPropagation();if(e.target===dirs&&e.ctrlKey&&e.key==='Enter'){e.preventDefault();execute('search');}};
    $('[data-close]').onclick=close;
    $('#relRoot').disabled=!plan.root;$('#relRoot').title=plan.root||'先打开工程';
    $('#relPickDir')?.addEventListener('click',async()=>{
      try{
        const r=await MW.api.dialogPick({kind:'dir',title:'选择搜索素材的文件夹',initialDir:plan.root||''});
        if(!r.cancelled&&r.path){const roots=searchScope();const p=relPath(r.path);if(!roots.includes(p))roots.push(p);dirs.value=roots.join('\n');dirs.dispatchEvent(new Event('input'));}
      }catch(e){MW.toast('未能调用系统选择器：'+e.message,'warn');}
    });
    $('#relRoot').onclick=()=>{const roots=searchScope();if(!roots.includes(plan.root))roots.push(plan.root);dirs.value=roots.join('\n');dirs.dispatchEvent(new Event('input'));};
    dirs.oninput=()=>{
      if(scope&&scope!==dirs.value){
        for(const row of plan.missing){if((plan.candidates[row.group]||[]).includes(selected(row.id)))selections.delete(row.id);row.status='missing';}
        plan.candidates={};plan.unique=plan.conflicts=0;scope='';renderList();info('目录已变更，请重新搜索。');
      }
    };
    $('#relSearch').onclick=()=>execute('search');
    filter.onchange=query.oninput=()=>{page=0;renderList();area.scrollTop=0;};
    $('#relPrev').onclick=()=>{page--;renderList();area.scrollTop=0;};$('#relNext').onclick=()=>{page++;renderList();area.scrollTop=0;};
    $('#relUnique').onclick=()=>{
      for(const x of getRows())if(x.status==='unique'&&!selected(x.id)&&!offline.has(x.id))selections.set(x.id,plan.candidates[x.group][0]);
      renderList();info('只选入筛选内的唯一匹配，重名项请逐条确认。');
    };
    $('#relAll').onclick=()=>{selections.clear();for(const x of plan.missing)offline.add(x.id);filter.value='';renderList();info('全部保留原路径。可关闭窗口，或点恢复继续选择。');};
    area.onclick=e=>{if(!e.target.matches('.rel-skip'))return;const id=e.target.closest('[data-id]').dataset.id;choose(id,'',!offline.has(id));renderList();};
    area.oninput=e=>{
      const el=e.target,row=el.closest('[data-id]');if(!row)return;
      const path=relPath(el.value);choose(row.dataset.id,path);const select=row.querySelector('select');
      if(el===select)row.querySelector('input').value=path;else if(select)select.value=path;
      row.dataset.status=path?'picked':'missing';row.querySelector('em').textContent=path?'已选':'待处理';
      const skip=row.querySelector('.rel-skip');skip.textContent='脱机';skip.setAttribute('aria-pressed','false');
      $('#relUnique').disabled=!getRows().some(r=>r.status==='unique'&&!offline.has(r.id)&&!selections.has(r.id));
      const opts=filter.options;opts[4].textContent=`待处理 · ${plan.missing.length-offline.size-selections.size}`;opts[5].textContent=`已选择 · ${selections.size}`;
    };
    $('#relBack').onclick=()=>{if(!review)return close();if(!busy){review=null;page=0;renderList();stateText();}};
    btn.onclick=()=>execute(review?'apply':'preview');
    renderList();stateText();host.showModal();dirs.focus();
  }

  /** 打开真正工程时自动检测一次（同一工程不重复弹） */
  function maybeRelocate() {
    const src = MW.S.source?.path || MW.S.mediaSource;
    if (!src) return;
    // 无头验收/调试参数下不自动弹窗，避免打断脚本；工具栏按钮仍可手动打开
    const q = new URLSearchParams(location.search);
    if (q.get('shot') || q.get('media') || q.get('char') || q.get('rglmenu') || q.get('noReloc')) return;
    const key=src+'\n'+(MW.S.source?.episode||'');
    if (S.relocSrc === key || MW.S.mode!=='normal'||MW.Atelier?.practicing) return;
    S.relocSrc = key;
    openRelocateDialog(null,true);
  }
    return { openProjectSettings, exportScripts, filePickerSpec, pickNativePath, pickPathFor, openPathPicker, checkMediaMissing, openRelocateDialog, maybeRelocate };
  }

  MW.Features.EchoNormal.createDialogsIO = createDialogsIO;
})();
