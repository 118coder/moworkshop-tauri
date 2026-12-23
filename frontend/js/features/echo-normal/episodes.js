/* Layer: feature (echo-normal)
 * Responsibility: Script-file (episode) page logic: activate script tabs, create new episode draft, episode context menu, reorder/delete episode and switch/open episode.
 * Depends on: injected { MW, S, render, openTab, syncMedia, currentEp } from echo-normal controller.
 * Exposes: MW.Features.EchoNormal.createEpisodes(ctx) -> { activateScript, newEpisode, openEpisodeMenu, moveEpisode, deleteEpisode, openEpisode }.
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.EchoNormal = MW.Features.EchoNormal || {};

  function createEpisodes(ctx = {}) {
    const MW = ctx.MW || window.MW;
    const S = ctx.S || {};
    const render = (...args) => { if (typeof ctx.render === 'function') return ctx.render(...args); };
    const openTab = (...args) => { if (typeof ctx.openTab === 'function') return ctx.openTab(...args); };
    const syncMedia = (...args) => { if (typeof ctx.syncMedia === 'function') return ctx.syncMedia(...args); };
    const currentEp = (...args) => (typeof ctx.currentEp === 'function' ? ctx.currentEp(...args) : '');
  function activateScript(ep){
    const id='script-'+ep;
    if(!S.tabs.some(t=>t.id===id))S.tabs.push({id,kind:'script',ep});
    S.active=id;S.lineSel=MW.S.selection.line;S.sel=S.selDiff=null;
    if(MW.S.mode==='normal' && ep) MW.emit('script-selected',{episode:ep});
  }
  function newEpisode(){
    const owner=MW.S.doc,src=MW.S.source,bundle=MW.S.localBundle;
    MW.Dialogs.open({title:'新增剧本',sub:'沿用当前角色和媒体，另起一集。不会自动改写原工程。',body:'<label>剧集名<input class="input" id="episodeName" maxlength="80" placeholder="例如：第二集 · 归途"></label>',footer:'<button class="btn ghost" data-close="1">取消</button><button class="btn primary" id="episodeCreate">新建工作稿</button>',mount(box){
      const input=box.querySelector('#episodeName');input.focus();const create=box.querySelector('#episodeCreate');
      input.onkeydown=e=>{if(!e.isComposing&&e.key==='Enter')create.click();};
      create.onclick=async()=>{
        const curEp=MW.currentEpisode?.()||'';
        const ep=input.value.trim();if(!ep||MW.S.episodes?.includes(ep)||ep===curEp||ep===src?.episode||/[\r\n\t]/.test(ep))return MW.toast('请使用未占用的剧集名','warn');
        if(owner!==MW.S.doc||!await MW.confirmReplace())return;
        const doc=structuredClone(owner);doc.rgl='#s '+ep+'\n';doc.overrides.lines={};if(!src?.path&&!bundle?.name)doc.meta.name=ep;
        const hasBundle=!!bundle?.name,keepRef=!!(src?.path||hasBundle);
        create.disabled=true;
        try{const r=await MW.replaceProject(()=>({doc,name:bundle?.name||'',episode:ep,sourcePath:src?.path,mediaSource:bundle?.path||src?.path||undefined,bundle:hasBundle,episodes:[...(MW.S.episodes||[]),ep]}),{dirty:true,source:!!src?.path&&!hasBundle,keepSource:keepRef});if(!r)return;
          if(src?.path)MW.S.source.draft=true;
          MW.Dialogs.close();if(keepRef)activateScript(ep);else openTab({id:'script-current',kind:'script',ep:''});render();
          MW.toast(hasBundle?'新剧本已建立，保存后将写入当前工程包。':src?.path?'工作稿已建立。导出回声工程并确认后才会写入新集。':'已建立独立工作稿，请保存副本');
        }catch(e){MW.toast(e.message,'err');}finally{create.disabled=false;}
      };
    }});
  }
  /* ---------- 剧本文件切换（修掉 source 被置空的 bug）与顺序/删除 ---------- */
  function openEpisodeMenu(e, ep) {
    if (!MW.showContext) return;
    const eps = MW.S.episodes || [];
    const idx = eps.indexOf(ep);
    const cur = currentEp() === ep;
    const canMove = eps.length > 1 && idx >= 0;
    const playing = !!(MW.S && MW.S.playing);
    const items = [
      { label: '切换到此剧本', icon: 'note', disabled: cur || !eps.length, action: () => openEpisode(ep) },
      { sep: true },
      { label: '上移', icon: 'arrow-up', disabled: !canMove || idx <= 0, action: () => moveEpisode(ep, -1) },
      { label: '下移', icon: 'arrow-down', disabled: !canMove || idx >= eps.length - 1, action: () => moveEpisode(ep, 1) },
      { label: '删除', icon: 'trash', danger: true, disabled: !eps.length || eps.length <= 1, action: () => deleteEpisode(ep) },
      { sep: true },
      { label: playing ? '暂停' : '播放', kbd: 'Space', icon: playing ? 'pause' : 'play', action: () => MW.togglePlay && MW.togglePlay() },
      { label: '保存工程', kbd: 'Ctrl+S', icon: 'save', action: () => MW.saveProject && MW.saveProject() },
      { label: '导出…', kbd: 'Ctrl+E', icon: 'export', action: () => MW.Dialogs && MW.Dialogs.openExport && MW.Dialogs.openExport() },
      { sep: true },
      { label: '重绘当前画面', icon: 'refresh', action: () => { if (MW.Stage) { MW.Stage.invalidate && MW.Stage.invalidate(); MW.Stage.draw && MW.S && MW.Stage.draw(MW.S.time); } } },
      { label: '设置…', icon: 'settings', action: () => MW.Dialogs && MW.Dialogs.openSettings && MW.Dialogs.openSettings() },
    ];
    MW.showContext(e.clientX, e.clientY, items);
  }

  async function moveEpisode(ep, dir) {
    const eps = [...(MW.S.episodes || [])];
    const i = eps.indexOf(ep), j = i + dir;
    if (i < 0 || j < 0 || j >= eps.length) return;
    const prev = [...eps];
    const [item] = eps.splice(i, 1);
    eps.splice(j, 0, item);
    MW.S.episodes = eps;
    if (MW.S.source) MW.S.source.episodes = eps;
    render();
    const label = dir < 0 ? '已上移' : '已下移';
    const bundle = MW.S.localBundle;
    const canPersist = (bundle && bundle.name) || MW.S.source?.path;
    if (!canPersist) return MW.toast(`${label}「${ep}」`, 'ok', 1600);
    try {
      const r = bundle && bundle.name
        ? await MW.api.projectEpisodes('reorder', { order: eps })
        : await MW.api.rgpjEpisodes('reorder', { order: eps });
      if (MW.S.episodes !== eps) return; // 期间又改了列表，以更新的列表为准
      if (bundle) bundle.episodes = eps;
      render();
      MW.toast(`${label}「${ep}」` + (r?.backup ? '（原工程已备份）' : ''), 'ok', 1800);
    } catch (err) {
      if (MW.S.episodes === eps) {
        MW.S.episodes = prev;
        if (MW.S.source) MW.S.source.episodes = prev;
        if (bundle) bundle.episodes = prev;
        render();
      }
      MW.toast('调整剧本顺序失败：' + (err && err.message ? err.message : err), 'err', 3200);
    }
  }

  async function deleteEpisode(ep) {
    const eps = [...(MW.S.episodes || [])];
    const idx = eps.indexOf(ep);
    if (idx < 0) return;
    if (eps.length <= 1) return MW.toast('至少保留一个剧本，不能删除最后一个', 'warn', 2600);
    const src = MW.S.source;
    const bundle = MW.S.localBundle;
    const cur = currentEp() === ep;
    const msg = cur
      ? `删除当前正在编辑的剧本「${ep}」？\n会先备份原 .rgpj，再删除这一集并切换到其他剧本；未保存的当前改动会丢弃。`
      : `从剧本文件列表删除「${ep}」？\n会先备份原 .rgpj，再删除这一集；此操作无法撤销。`;
    if (!await MW.native.confirm(msg, '删除剧本')) return;
    const target = eps[idx + 1] || eps[idx - 1] || '';
    let removed = true;
    if (bundle?.name) {
      try {
        const r = await MW.api.projectEpisodes('delete', { episode: ep });
        removed = !!r?.removed;
      } catch (err) {
        return MW.toast('删除剧本失败：' + (err && err.message ? err.message : err), 'err', 3400);
      }
    } else if (src?.path) {
      try {
        const r = await MW.api.rgpjEpisodes('delete', { episode: ep });
        removed = !!r?.removed;
      } catch (err) {
        return MW.toast('删除剧本失败：' + (err && err.message ? err.message : err), 'err', 3400);
      }
    }
    const remaining = eps.filter((n) => n !== ep);
    MW.S.episodes = remaining;
    if (src) src.episodes = remaining;
    if (bundle) bundle.episodes = remaining;
    const removedTab = S.tabs.find((t) => t.kind === 'script' && t.ep === ep);
    if (removedTab) {
      const ti = S.tabs.indexOf(removedTab);
      S.tabs.splice(ti, 1);
      if (!cur && S.active === removedTab.id) S.active = S.tabs[Math.max(0, ti - 1)]?.id || S.active;
    }
    if (cur && (bundle?.name || src?.path) && target) {
      await openEpisode(target, { skipConfirm: true });
      return;
    }
    render();
    MW.emit('doc');
    MW.toast(`已删除剧本「${ep}」` + (removed && src?.path ? '（原工程已备份）' : ''), 'ok', 2200);
  }

  async function openEpisode(ep, opts = {}) {
    if (!ep) return;
    const src = MW.S.source;
    const bundle = MW.S.localBundle;
    const cur = currentEp();
    const id = 'script-' + ep;
    if (ep === '当前剧本' && !cur) { S.lineSel=MW.S.selection.line; openTab({id:'script-current',kind:'script',ep:''});return; }
    if (ep === cur) {
      activateScript(ep);
      render();
      return;
    }
    let canBundle = !!(bundle?.name && (!bundle.episodes?.length || bundle.episodes.includes(ep)));
    const canRgpj = !!(src && src.path);
    if (!canBundle && !canRgpj) {
      MW.toast('当前文档不是多剧本工程，只能查看当前剧本', 'warn', 2600);
      if (!S.tabs.some((t) => t.id === id)) S.tabs.push({ id, kind: 'script', ep });
      S.active = id;
      render();
      return;
    }
    if(!opts.skipConfirm){
      // 各期剧本都在同一份 .emprojects 工程文件里：切集前把当前集的改动静默写回工程，
      // 这样来回切集不会误弹“工程未保存”，也不会丢掉刚编辑的内容。
      if (MW.hasUnsavedDocChanges?.() && MW.S.doc && !MW.S.ui.previewDoc) {
        try {
          await MW.saveProject(true);
          const lb = MW.S.localBundle;
          canBundle = !!(lb?.name && (!lb.episodes?.length || lb.episodes.includes(ep)));
        } catch (e) {
          MW.toast('切集前保存当前剧本失败：' + (e && e.message ? e.message : e), 'warn', 3600);
        }
      }
      if(!await MW.confirmReplace())return;
    }
    MW.toast('正在切换到 ' + ep + ' …', 'ok', 1500);
    // 切集前把当前集页签的内容存成快照（多页签并存，读旧集不乱）
    if (cur && MW.S.doc) {
      const oldTab = S.tabs.find((x) => x.kind === 'script' && x.ep === cur);
      if (oldTab) oldTab.rgl = MW.S.doc.rgl;
    }
    try {
      const bundleName = MW.S.localBundle?.name || bundle?.name || '';
      const r = canBundle
        ? await MW.replaceProject(()=>MW.api.load(bundleName,ep),{keepTabs:true,keepSource:canRgpj})
        : await MW.replaceProject(()=>MW.api.rgpjOpen(src.path,ep),{source:true,keepTabs:true});
      if(!r)return;
      const realEp = r.episode || ep;
      const nid = 'script-' + realEp;
      if (!S.tabs.some((t) => t.id === nid)) S.tabs.push({ id: nid, kind: 'script', ep: realEp });
      S.active = nid;
      S.lineSel = 0; S.sel = null; S.selDiff = null;
      syncMedia();
      render();
      if(MW.S.mode==='normal') MW.emit('script-selected',{episode:realEp});
      MW.toast('已切换到 ' + (currentEp() || realEp), 'ok', 1800);
    } catch (e) {
      MW.toast('切集失败：' + (e && e.message ? e.message : e), 'err', 3200);
    }
  }
    return { activateScript, newEpisode, openEpisodeMenu, moveEpisode, deleteEpisode, openEpisode };
  }

  MW.Features.EchoNormal.createEpisodes = createEpisodes;
})();
