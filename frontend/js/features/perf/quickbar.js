/* Layer: feature (perf)
 * Responsibility: 专业模式快捷演出条：把内核目录里的内置指令、我的预设/指令和各类效果渲染成快捷按钮，
 *                 并维护「插入演出」弹窗（搜索、点击插入走主控制器的 pick/quickInsert）。
 * Depends on: 注入的 esc、getCat()、ensureCatalog()、pick(kind,id,insert)、quickInsert(lines,label)；window.MW 的 $/toast 在调用时读取。
 * Exposes: MW.Features.Perf.createQuickbar(ctx) -> { renderQuickbar }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Perf = MW.Features.Perf || {};

  function createQuickbar(ctx = {}) {
    const esc = ctx.esc;
    const getCat = typeof ctx.getCat === 'function' ? ctx.getCat : () => null;
    const ensureCatalog = typeof ctx.ensureCatalog === 'function' ? ctx.ensureCatalog : async () => null;
    const pick = typeof ctx.pick === 'function' ? ctx.pick : async () => {};
    const quickInsert = typeof ctx.quickInsert === 'function' ? ctx.quickInsert : async () => false;

    /** 专业模式快捷演出条：内置指令 + 我的预设 / 指令，数据都来自内核 */
    async function renderQuickbar() {
      const bar = MW.$('#libEffects');
      if (!bar) return;
      let cat = getCat();
      if (!cat) { try { cat = await ensureCatalog(); } catch (e) { return; } }
      const box=bar;
      const one=(c,kind)=>`<button data-pf-quick="${kind}:${esc(c.id)}" title="${esc(c.doc||c.name)}">${esc(c.name)}</button>`;
      box.innerHTML='<button class="btn small" data-open-fx>浏览全部效果与指令</button>';
      let dlg=document.getElementById('proEffects');
      if(!dlg){
        dlg=document.createElement('dialog');dlg.id='proEffects';dlg.setAttribute('aria-labelledby','proFxTitle');document.body.append(dlg);
        dlg.addEventListener('click',e=>{if(e.target===dlg)dlg.close();});
        dlg.addEventListener('keydown',e=>e.stopPropagation());
      }
      async function insert(b){
        const [kind,id]=b.dataset.pfQuick.split(/:(.+)/);
        if(dlg.open)dlg.close();
        try{if(await pick(kind,id,quickInsert))MW.toast(`已插入「${b.textContent}」· Ctrl+Z 可撤销`,'ok',1800);}
        catch(e){MW.toast(e.message,'warn');}
      }
      box.onclick=async e=>{
        const b=e.target.closest('button');if(!b)return;
        if(b.dataset.pfQuick)return insert(b);
        const groups=[['常用组合','cmd',cat.commands],['我的预设与指令','mine',cat.items],...cat.groups.map(g=>[g.name,'fx',cat.effects.filter(c=>c.group===g.id)])];
        dlg.innerHTML=`<section><header><b id="proFxTitle">插入演出</b><span>选中后加到当前台词旁 · 可撤销</span><button aria-label="关闭">关闭</button></header>
        <input type="search" placeholder="搜索效果、用途或自己的预设，例如：雪、镜头、回忆" aria-label="搜索效果"><main></main></section>`;
        const field=dlg.querySelector('input'),list=dlg.querySelector('main');
        field.oninput=()=>{
          const q=field.value.trim().toLowerCase();
          list.innerHTML=groups.map(([label,kind,items])=>{
            const hits=items.filter(c=>[label,c.name,c.doc,c.id].join(' ').toLowerCase().includes(q));
            return hits.length?`<h3>${esc(label)} · ${hits.length}</h3><div>${hits.map(c=>one(c,kind)).join('')}</div>`:'';
          }).join('')||'<p>没有匹配的效果，换个词试试。</p>';list.scrollTop=0;
        };
        field.onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();list.querySelector('button')?.click();}};
        dlg.querySelector('header button').onclick=()=>dlg.close();
        list.onclick=e=>{const b=e.target.closest('button');if(b)insert(b);};
        field.oninput();dlg.showModal();field.focus();
      };
    }

    return { renderQuickbar };
  }

  MW.Features.Perf.createQuickbar = createQuickbar;
})();
