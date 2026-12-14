/* 角色总表与单角色批改共用同一事务。行号只对弹窗打开时的工程快照有效。 */
(() => {
  const labels = new Map(Object.entries({Animation:'立绘',Bubble:'气泡',Voice:'声音',SpeechRate:'语速',PitchRate:'音调'}));
  const kinds = {Animation:['Animation','Sprite','GroupedAnimation','BuiltInAnimation'],Bubble:['Bubble','Balloon','DynamicBubble','ChatWindow']};
  const rate = f => f==='SpeechRate'||f==='PitchRate';
  const shown = s => s==='NA'?'未指定':s||'—';
  function open(name,picks,media,refresh) {
    const {esc}=MW,doc=MW.S.doc, before=doc.chars, library=doc.media;
    const parts=String(before||'').split(/(\r?\n)/),head=parts[0].split('\t').map(h=>h.trim());
    const ni=head.indexOf('Name'),si=head.indexOf('Subtype');
    const fields=head.filter(h=>h&&h!=='Name'&&h!=='Subtype');
    if(ni<0||!fields.length||new Set(head).size!==head.length)return MW.toast('请检查角色表：需要角色名和可编辑属性，列名不能重复。','warn');
    const rows=[];
    for(let j=2;j<parts.length;j+=2){
      const cells=parts[j].split('\t'), who=cells[ni]?.trim(), diff=cells[si]?.trim()||'default';
      if(!who||cells.length<2||(name!=null&&who!==name))continue;
      rows.push({j,cells,who,diff,key:JSON.stringify([who,diff]),query:parts[j].toLowerCase()});
    }
    if(!rows.length)return MW.toast('角色表里还没有能修改的差分','warn');
    let cancelDrag=()=>{};
    MW.Dialogs.open({title:name==null?'角色总表':'批量管理差分 · '+name,size:'wide',
      sub:'勾选或按住拖动框选，Shift 连选，Ctrl+A 选中筛选结果。修改可一次撤销。',
      body:`<div class="db-tools"><input class="input" type="search" id="diffQuery" aria-label="搜索角色、差分或属性" placeholder="搜索角色、差分或属性…">
        <label><input type="checkbox" id="diffOnly"> 只看已选</label><button class="btn ghost small" id="diffClear">清空选择</button></div>
        <div class="db-tools"><select id="diffField" class="select" aria-label="修改属性">${fields.map(f=>`<option value="${esc(f)}">${esc(labels.get(f)||f)}</option>`).join('')}</select>
        <input id="diffValue" class="input" list="diffOptions" aria-label="替换为" placeholder="选择或输入新值"><datalist id="diffOptions"></datalist>
        ${name==null?'':`<button class="btn small" id="diffSort">按差分名称排序</button><button class="btn small" id="diffSortField">按属性排序</button>`}</div>
        <div class="db-head"><label><input id="diffAll" type="checkbox" aria-label="全选当前结果"> 角色</label><span>差分</span><span id="diffOld">原值</span><span>修改后</span></div>
        <div class="db-table" id="diffTable">${rows.map(r=>`<label class="db-row"><span><input type="checkbox" data-diff-row="${r.j/2}" ${picks.has(r.key)?'checked':''}> ${esc(r.who)}</span><span>${esc(r.diff==='default'?'默认':r.diff)}</span><span></span><strong></strong></label>`).join('')}<p id="diffEmpty" hidden>没有符合条件的差分，试试清空搜索。</p><div id="diffMarquee" hidden></div></div>`,
      footer:`<span id="diffCount" role="status"></span><button class="btn ghost" data-close="1">取消</button><button class="btn primary" id="diffApply">应用到选中项</button>`,
      onClose:()=>cancelDrag(),mount(box){
        const $=id=>box.querySelector('#diff'+id),field=$('Field'),value=$('Value'),all=$('All'),only=$('Only'),query=$('Query'),table=$('Table');
        let anchor=null,visible=[];
        table.querySelectorAll('.db-row').forEach((el,n)=>Object.assign(rows[n],{el,input:el.querySelector('input')}));
        const chosen=()=>rows.filter(r=>r.input.checked);
        function update(){
          const q=query.value.toLowerCase().trim(),col=head.indexOf(field.value),v=value.value.trim();
          visible=[];
          for(const r of rows){
            r.el.hidden=(only.checked&&!r.input.checked)||!r.query.includes(q);
            if(r.el.hidden)continue;
            visible.push(r);
            r.el.children[2].textContent=shown(r.cells[col]);
            r.el.children[3].textContent=r.input.checked&&v?shown(v):'—';
          }
          const sel=chosen(),count=visible.filter(r=>r.input.checked).length,hidden=sel.length-count;
          all.checked=!!count&&count===visible.length;all.indeterminate=!!count&&!all.checked;all.disabled=!visible.length;
          $('Empty').hidden=!!visible.length;
          $('Count').textContent=`已选 ${new Set(sel.map(r=>r.who)).size} 个角色 · ${sel.length} 条差分`+(hidden?`（含筛选外 ${hidden} 条）`:'');
          $('Apply').disabled=!sel.length;
          for(const id of ['Sort','SortField'])if($(id)){
            $(id).disabled=!!q||only.checked||(id==='Sort'&&si<0);
            $(id).title='排序会调整此角色全部差分，请先清除筛选';
          }
        }
        field.onchange=()=>{
          const f=field.value,col=head.indexOf(f),types=Object.hasOwn(kinds,f)?kinds[f]:null;
          const opts=types?['NA',...media.filter(m=>types.includes(m.type)).map(m=>m.name)]:rows.map(r=>r.cells[col]).filter(Boolean);
          value.value='';value.placeholder=rate(f)?'输入 -500 至 500 的整数':types?'选择素材，NA 表示未指定':'选择或输入新值';
          $('Old').textContent='原'+(labels.get(f)||f);
          $('Options').innerHTML=[...new Set(opts)].map(v=>`<option value="${esc(v)}">${esc(shown(v))}</option>`).join('');update();
        };
        query.oninput=only.onchange=()=>{anchor=null;table.scrollTop=0;update();};value.oninput=update;
        function checkVisible(on){for(const r of visible)r.input.checked=on;anchor=null;update();}
        all.onchange=()=>checkVisible(all.checked);
        $('Clear').onclick=()=>{for(const r of rows)r.input.checked=false;only.checked=false;anchor=null;update();};
        table.onkeydown=e=>{
          if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='a'&&![query,value,field].includes(e.target)){
            e.preventDefault();e.stopPropagation();checkVisible(true);
          }
        };
        for(const r of rows){
          r.input.onclick=e=>{
            const a=visible.indexOf(anchor),b=visible.indexOf(r);
            if(e.shiftKey&&a>=0&&b>=0){for(const item of visible.slice(Math.min(a,b),Math.max(a,b)+1))item.input.checked=r.input.checked;}
            else anchor=r;
            update();
          };
        }
        cancelDrag=marquee(table,$('Marquee'),()=>visible,update);
        function commit(changes,portraits){
          if(MW.S.doc!==doc||before!==doc.chars||doc.media!==library)return MW.toast('工程、角色表或素材已变，请重新打开总表','warn');
          const next=parts.slice();for(const [i,text] of changes)next[i]=text;
          const text=next.join('');
          if(text!==before||portraits){
            MW.mark('批量管理差分');doc.chars=text;
            if(portraits)doc.portraits=portraits;
            MW.compileNow();MW.emit('doc');
          }
          MW.Dialogs.close();refresh();
        }
        function sortBy(col){
          const sorted=[...rows].sort((a,b)=>rate(head[col])?(Number(a.cells[col])||0)-(Number(b.cells[col])||0):(a.cells[col]||'').localeCompare(b.cells[col]||'','zh-CN',{numeric:true}));
          commit(rows.map((r,n)=>[r.j,parts[sorted[n].j]]));
        }
        if(name!=null){$('Sort').onclick=()=>sortBy(si);$('SortField').onclick=()=>sortBy(head.indexOf(field.value));}
        $('Apply').onclick=()=>{
          const selection=chosen(),v=value.value.trim(),f=field.value,col=head.indexOf(f);
          if(!selection.length||!v||/[\t\r\n]/.test(v)||col<0)return MW.toast('先选择差分并填写新值','warn');
          if(rate(f)&&(!/^[+-]?\d+$/.test(v)||Math.abs(+v)>500))return MW.toast('请输入 -500 至 500 的整数','warn');
          const asset=media.find(m=>m.name===v);
          if(Object.hasOwn(kinds,f)&&v!=='NA'&&!kinds[f].includes(asset?.type))return MW.toast(`请选择素材库中已有的${labels.get(f)}，或输入 NA 取消指定`,'warn');
          let portraits;
          if(f==='Animation'){
            const path=asset?.args.filepath;
            if(v!=='NA'&&(!path||typeof path!=='string'))return MW.toast('此立绘没有单张图片路径，请在立绘映射中配置','warn');
            const maps=new Map(Object.entries(doc.portraits||{}));
            for(const r of selection){
              const variants=new Map(Object.entries(maps.get(r.who)||{}));
              if(v==='NA')variants.delete(r.diff);else variants.set(r.diff,path);
              maps.set(r.who,Object.fromEntries(variants));
            }
            portraits=Object.fromEntries(maps);
            if(JSON.stringify(portraits)===JSON.stringify(doc.portraits))portraits=null;
          }
          const changes=selection.map(r=>{const cells=r.cells.slice();cells[col]=v;return [r.j,cells.join('\t')];});
          commit(changes,portraits);
        };
        field.onchange();
      }});
  }

  // 仅在鼠标移动越过阈值时捕获；保留原生点击、空格键和触屏滚动。
  function marquee(table,rect,visible,update){
    let drag=null,raf=0,suppress=false;
    const point=e=>{const b=table.getBoundingClientRect();return [e.clientX-b.left,e.clientY-b.top+table.scrollTop];};
    function end(cancel){
      if(!drag)return;
      const d=drag;drag=null;cancelAnimationFrame(raf);rect.hidden=true;
      if(table.hasPointerCapture(d.id))table.releasePointerCapture(d.id);
      if(!d.started)return;
      if(cancel)for(const [r,on] of d.initial)r.input.checked=on;
      suppress=true;setTimeout(()=>suppress=false,0);update();
    }
    function paint(){
      if(!drag?.started)return;
      const d=drag,b=table.getBoundingClientRect(),e=d.event;
      const speed=e.clientY<b.top+14?-10:e.clientY>b.bottom-14?10:0;
      if(speed)table.scrollTop+=speed;
      const [x,y]=point(e),l=Math.max(0,Math.min(x,d.x)),t=Math.max(0,Math.min(y,d.y));
      const right=Math.min(table.clientWidth,Math.max(x,d.x)),bottom=Math.min(table.scrollHeight,Math.max(y,d.y));
      Object.assign(rect.style,{left:l+'px',top:t+'px',width:Math.max(0,right-l)+'px',height:Math.max(0,bottom-t)+'px'});
      rect.hidden=false;
      for(const [r,on,top,bot] of d.initial){
        const hit=top<=bottom&&bot>=t;
        r.input.checked=d.add?hit!==on:hit;
      }
      if(speed)raf=requestAnimationFrame(paint);
    }
    table.addEventListener('click',e=>{if(suppress){e.preventDefault();e.stopPropagation();}},true);
    table.onpointerdown=e=>{
      if(e.button!==0||e.pointerType==='touch'||!e.target.closest('.db-row'))return;
      const [x,y]=point(e);
      drag={x,y,id:e.pointerId,add:e.ctrlKey||e.metaKey};
    };
    table.onpointermove=e=>{
      if(!drag||e.pointerId!==drag.id||!(e.buttons&1))return;
      if(!drag.started){
        const [x,y]=point(e);if(Math.hypot(x-drag.x,y-drag.y)<5)return;
        drag.started=true;drag.initial=visible().map(r=>[r,r.input.checked,r.el.offsetTop,r.el.offsetTop+r.el.offsetHeight-1]);
        try { table.setPointerCapture(e.pointerId); }
        catch (err) { if (err.name!=='NotFoundError') throw err; } // 指针已经释放时仍可完成表内框选
      }
      drag.event=e;cancelAnimationFrame(raf);paint();
    };
    table.onpointerup=()=>end(false);table.onpointercancel=table.onlostpointercapture=()=>end(true);
    return ()=>end(true);
  }
  MW.DiffBatch={open};
})();
