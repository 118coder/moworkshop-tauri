/* Layer: feature (dialogs · project-extra)
 * Responsibility: 工程/引导辅助弹窗：剧集选择、新建空白工程、首启引导、关于、创意工坊、视频超级键。
 * Depends on: window.MW（api / S / Atelier / native / replaceProject / saveProject / TrackState / pref / toast），window.MWEcho，ctx.open/close/confirmDiscard/openRgpj。
 * Exposes: MW.Features.Dialogs.createProjectExtra(ctx) -> { openEpisodes, openNewProject, openTour, openAbout, openWorkshop, openSuperKey }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Dialogs = MW.Features.Dialogs || {};

  function createProjectExtra(ctx) {
    const MW = ctx.MW;
    const { $, esc } = MW;
    const { open, close, confirmDiscard, openRgpj } = ctx;

    function openEpisodes() {
      const eps = MW.S.episodes || [];
      if (!eps.length) return openRgpj();
      open({
        title: '选择剧集', size: 'narrow', eyebrow: `${MW.S.source?.kind === 'rgpj' ? '回声工坊工程' : '摸工坊工程'} · 共 ${eps.length} 集`,
        body: `<div class="episode-list">${eps.map((e,i) => {
          const current = ((MW.currentEpisode && MW.currentEpisode()) || MW.S.source?.episode || '') === e;
          return `<button type="button" data-ep="${esc(e)}" aria-current="${current}">
            <span>${String(i+1).padStart(2,'0')}</span><strong>${esc(e)}</strong><span>${current?'当前':'打开 →'}</span></button>`;
        }).join('')}</div>`,
        mount(box) {
          box.querySelector('[data-ep][aria-current="true"]')?.focus({preventScroll:true});
          box.querySelectorAll('[data-ep]').forEach((row) => row.onclick = async () => {
            try {
              const ep=row.dataset.ep, cur=(MW.currentEpisode && MW.currentEpisode()) || MW.S.source?.episode || '';
              if(ep===cur){close();if(MW.S.mode==='normal')window.MWEcho.openScript();return;}
              close();
              await window.MWEcho.openEpisode(ep);
            } catch (e) { MW.toast(e.message, 'err'); }
          });
        },
      });
    }

    /* ---------------- 工程管理 ---------------- */
    /** 官方“新建空白项目”（GUI_NewProject）：名称/画布/帧率/图层，建空工程并立即保存 */
    function openNewProject(purpose) {
      if(!purpose)return MW.Atelier.start();
      const zorder = ['BG2', 'BG1', 'Am3', 'Am2', 'Am1', 'AmS', 'Bb', 'BbS'];
      open({
        title: '新建空白工程', eyebrow: 'New Project', size: '',
        sub: '名称、画布、帧率、图层；不复制示例内容。',
        body: `<div class="form-grid">
          <div class="field"><label>工程名</label><input class="input" id="npName" value="未命名工程"></div>
          <div class="field"><label>作者</label><input class="input" id="npAuthor" value=""></div>
          <div class="field" style="grid-column:1/-1"><label>封面路径（可选）</label><input class="input" id="npCover" placeholder="填写本机图片路径，留空则不设封面"></div>
          <div class="field"><label>画布宽</label><input class="input" id="npW" type="number" value="1920"></div>
          <div class="field"><label>画布高</label><input class="input" id="npH" type="number" value="1080"></div>
          <div class="field"><label>帧率</label><input class="input" id="npFps" type="number" value="30"></div>
          <div class="field"><label>图层顺序</label><input class="input mono" id="npZ" value="${zorder.join(',')}"></div>
        </div>
        <div class="form-note">画布宽高必须是正偶数，帧率 1–120；图层支持 Am1–Am10（同屏角色）、AmS1–AmS8（常驻立绘）、BbS1–BbS8（常驻气泡）；不会覆盖已有的同名工程。</div>`,
        footer: `<button class="btn small ghost" data-close="1">取消</button>
          <div class="right"><button class="btn primary" id="npOk">创建并打开</button></div>`,
        mount(box) {
          box.querySelector('#npOk').onclick = async () => {
            const name = box.querySelector('#npName').value.trim() || '未命名工程';
            const w = Math.round(Number(box.querySelector('#npW').value));
            const h = Math.round(Number(box.querySelector('#npH').value));
            const fps = Math.round(Number(box.querySelector('#npFps').value));
            if (!(w > 0 && w % 2 === 0 && h > 0 && h % 2 === 0)) return MW.toast('画布宽高必须是正偶数', 'warn');
            if (!(fps >= 1 && fps <= 120)) return MW.toast('帧率范围 1-120', 'warn');
            if (!await confirmDiscard()) return;
            const doc = {
              meta: { name, author: box.querySelector('#npAuthor').value.trim(), cover: box.querySelector('#npCover').value.trim(), describe: '新建空白工程', licence: '', look: 'ink' },
              config: { width: w, height: h, frameRate: fps, zorder: box.querySelector('#npZ').value.split(',').map((s) => s.trim()).filter(Boolean) },
              media: '',
              chars: 'Name\tSubtype\tAnimation\tBubble\tVoice\tSpeechRate\tPitchRate',
              portraits: {},
              rgl: '# ' + name,
              overrides: { lines: {} },
            };
            try {
              const known=await MW.api.projects(), key=name.replace(/[^\p{L}\p{N}_·.\-]/gu,'-').replace(/^-+|-+$/g,'').slice(0,64).toLowerCase();
              if(!key||/^\.+$/.test(key))return MW.toast('请换一个工程名','warn');
              if(known.projects.some(p=>p.name.toLowerCase()===key))return MW.toast('已有同名工程，请换个名字，避免覆盖原稿','warn');
            }catch(e){return MW.toast('核对本地工程失败：'+e.message,'err');}
            if(purpose==='avg'){doc.rgl='#s 开场\n[KP]:第一句话';doc.chars+='\nKP\tdefault\tNA\tNA\tNA\t220\t0';}
            if(!await MW.replaceProject(()=>({doc}),{dirty:true,focus:purpose}))return;
            close();
            try { await MW.saveProject(true); } catch (e) {MW.toast('已打开，但尚未存盘：'+e.message,'warn');}
            await MW.Atelier.focusPurpose(purpose);
            MW.toast('已创建「' + name + '」');
          };
        },
      });
    }

    function openTour() {
      const steps = [
        { sel: '#projectChip', t: '欢迎来到摸工坊', b: '这里是跑团 Replay 工作台：剧本、舞台、时间轴在同一个窗口，改一句立刻看到画面。', pos: 'bottom' },
        { sel: '#modeSwitch', t: '四档模式', b: '普通模式写台词、看舞台；专业模式开放全轨道和细参数；AVG 模式按章节 / 片段 / 卡片 编排；演出台挑演出效果、调参数、存成自己的预设。按 1/2/3/4 切换。', pos: 'bottom' },
        { sel: '#libTabs', t: '素材与风格', b: '角色、背景、BGM 都来自工程本身；风格包只改变气质，不改剧本。', pos: 'right' },
        { sel: '#scriptList', t: '台词卡', b: '双击任意一句修改文字，点行选中后舞台/时间轴/检查器同步。问题行会直接标出来，并给一键修复。', pos: 'top' },
        { sel: '#inspTabs', t: '检查器', b: '内容、演出、声音、更多。所有调整写在覆盖层里，原文保持干净，随时可重置。', pos: 'left' },
        { sel: '#aiBtn', t: 'AI 与 MCP', b: '用一句话改戏；也能把同一套能力交给外部 AI（MCP 工具台可直接试跑）。', pos: 'bottom' },
        { sel: '#exportBtn', t: '该出片了', b: '导出整集 MP4、选段或单帧，也可只带走剧本、字幕或工程。', pos: 'bottom' },
      ];
      let i = 0;
      const root = $('#tourRoot');
      const draw = () => {
        const s = steps[i];
        const el = document.querySelector(s.sel);
        if (!el?.getClientRects().length) { i++; if (i < steps.length) draw(); else cleanup(); return; }
        const r = el.getBoundingClientRect();
        const pad = 6;
        root.innerHTML = `<div class="tour-scrim"><div class="tour-hole" style="left:${r.left - pad}px;top:${r.top - pad}px;width:${r.width + pad * 2}px;height:${r.height + pad * 2}px"></div>
          <div class="tour-tip" style="left:${Math.max(16, Math.min(window.innerWidth - 296, r.left + r.width / 2 - 140))}px;top:${s.pos === 'bottom' ? Math.min(window.innerHeight - 200, r.bottom + 14) : Math.max(16, r.top - 190)}px">
            <div class="step">${i + 1} / ${steps.length}</div><div class="tt">${s.t}</div><div class="tb">${s.b}</div>
            <div class="tf"><div class="dots">${steps.map((_, k) => `<i class="${k === i ? 'on' : ''}"></i>`).join('')}</div>
              <button class="btn small ghost" data-tour="skip">跳过</button>
              <button class="btn small primary" data-tour="next">${i === steps.length - 1 ? '开始' : '下一步'}</button></div></div></div>`;
        root.querySelector('[data-tour="skip"]').onclick = cleanup;
        root.querySelector('[data-tour="next"]').onclick = () => { i++; if (i < steps.length) draw(); else cleanup(); };
      };
      const cleanup = () => { root.innerHTML = ''; MW.pref('tourDone', '1'); };
      draw();
    }

    function openAbout() {
      open({
        title: '关于摸工坊', eyebrow: 'About', size: 'narrow',
        body: `<div class="welcome-hero"><div class="mark"><svg><use href="#i-logo"/></svg></div><h2>摸工坊</h2>
          <p>跑团 Replay 工作台 · ${esc(MW.PRODUCT_VERSION)}<br>Rust 内核 + 独立前端 · 兼容回声工坊</p></div>
          <div class="form-note" style="text-align:center;margin-top:12px">剧本是唯一事实来源；界面只做覆盖层。<br>仅确认写回 .rgpj 时更新原文件，并先备份。</div>`,
      });
    }

    /* ---------------- 创意工坊：预设模板包 ---------------- */
    async function openWorkshop() {
      let data;
      try { data = await MW.api.workshopList(); }
      catch (e) { return MW.toast('打不开创意工坊：' + e.message, 'warn'); }
      const list = data.templates || [];
      const card = (t) => {
        const m = t.meta || {}, id = t.id || '';
        const cover = m.cover ? `<img src="${esc(m.cover)}" alt="" onerror="this.style.display='none'">` : `<div class="ws-cover-ph"><svg><use href="#i-wand"/></svg></div>`;
        return `<div class="ws-card" data-id="${esc(id)}">
          <div class="ws-cover">${cover}</div>
          <div class="ws-body"><div class="ws-name">${esc(m.name || '未命名')}${t.builtin ? '<span class="ws-tag">内建</span>' : ''}</div>
          <div class="ws-desc">${esc(m.describe || '没有描述')}</div>
          <div class="ws-meta">${esc(m.author || '佚名')}${m.licence ? ' · ' + esc(m.licence) : ''}</div>
          <div class="ws-actions"><button class="btn small primary" data-ws="apply" data-id="${esc(id)}">套用</button>
          ${t.builtin ? '' : `<button class="btn small ghost" data-ws="del" data-id="${esc(id)}">删除</button>`}</div></div>
        </div>`;
      };
      open({
        title: '创意工坊', eyebrow: 'Workshop', size: 'wide',
        sub: '预设模板包：一键套用现成的剧本骨架，或把当前工程发布成模板。仿回声工坊的工坊模板机制。',
        body: `<div class="ws-bar"><div class="ws-bar-title">现成模板 <span class="pf-count">${list.length}</span></div>
            <button class="btn small" id="wsPublish">发布当前工程为模板</button></div>
          <div class="ws-grid">${list.map(card).join('') || '<div class="pf-empty">还没有模板</div>'}</div>
          <div class="ws-publish" id="wsPublishPane" hidden>
            <div class="form-grid">
              <div class="field"><label>模板名</label><input class="input" id="wsName" placeholder="给模板起个名字"></div>
              <div class="field"><label>作者</label><input class="input" id="wsAuthor" placeholder="你的名字"></div>
              <div class="field"><label>描述</label><input class="input" id="wsDesc" placeholder="这个模板是做什么的"></div>
            </div>
            <div class="modal-foot dlg-foot-flush"><button class="btn ghost" id="wsCancel">取消</button><button class="btn primary" id="wsDoPublish">发布</button></div>
          </div>`,
        mount(box) {
          const pubPane = box.querySelector('#wsPublishPane');
          box.querySelector('#wsPublish').onclick = () => { pubPane.hidden = false; box.querySelector('#wsName').focus(); };
          box.querySelector('#wsCancel').onclick = () => { pubPane.hidden = true; };
          box.querySelector('#wsDoPublish').onclick = async () => {
            const name = box.querySelector('#wsName').value.trim();
            if (!name) return MW.toast('请填模板名', 'warn');
            const meta = { name, author: box.querySelector('#wsAuthor').value.trim(), describe: box.querySelector('#wsDesc').value.trim(), cover: '', licence: '自由使用' };
            try {
              const r = await MW.api.workshopPublish(name, MW.S.doc, meta);
              MW.toast(`已发布模板「${r.name}」`, 'ok');
              close(); openWorkshop();
            } catch (e) { MW.toast('发布失败：' + e.message, 'warn'); }
          };
          box.querySelectorAll('[data-ws]').forEach((b) => b.onclick = async (e) => {
            e.stopPropagation();
            const id = b.dataset.id;
            if (!await MW.native.confirm(`确定${b.dataset.ws === 'apply' ? '套用这个模板（会替换当前剧本/媒体/角色表）' : '删除这个模板'}？`, '工作区模板')) return;
            try {
              if (b.dataset.ws === 'del') {
                await MW.api.workshopDelete(id);
                MW.toast('模板已删除', 'ok'); close(); openWorkshop();
              } else {
                if(!await confirmDiscard()||!await MW.replaceProject(()=>MW.api.workshopApply(id),{dirty:true}))return;
                close();
                MW.toast('已套用模板', 'ok');
              }
            } catch (er) { MW.toast('操作失败：' + er.message, 'warn'); }
          });
        },
      });
    }

    /* ---------------- 超级键（Ultra Key）弹窗：视频抠像 + 循环播放 ---------------- */
    function openSuperKey(line) {
      const n = Number(line);
      const cue = ((MW.S.tl && MW.S.tl.cues) || []).find(c => c.kind === 'video' && c.line === n);
      if (!cue) return MW.toast('请先选中一个视频片段', 'warn');
      if (MW.TrackState && MW.TrackState.isLocked(cue.track)) return MW.toast('轨道已锁定，解锁后再设置超级键', 'warn');
      const p = cue.params || {}, key = p.key || 'none';
      const src = String(p.src || '').split(/[\\/]/).pop();
      open({
        title: '超级键 · 视频抠像与循环', eyebrow: 'Ultra Key', size: 'narrow',
        sub: esc(src || '选中视频'),
        body: `<div class="form-grid">
          <div class="field"><label>抠像方式</label><select class="select" id="skKey">
            ${[['none','不抠像'],['green','绿幕（纯绿背景）'],['blue','蓝幕（纯蓝背景）'],['custom','自定义颜色']].map(([v,t])=>`<option value="${v}" ${key===v?'selected':''}>${t}</option>`).join('')}
          </select></div>
          <div class="field"><label>抠像颜色</label><input class="input" type="color" id="skColor" value="${esc(/^#[0-9a-f]{6}$/i.test(p.keycolor||'')?p.keycolor:'#00b140')}"></div>
        </div>
        <div class="form-grid">
          <div class="field"><label>容差：<span id="skTolVal">${Number(p.tolerance??35)}</span></label><input type="range" id="skTol" min="0" max="100" step="1" value="${Number(p.tolerance??35)}"></div>
          <div class="field"><label>柔边：<span id="skSoftVal">${Number(p.softness??12)}</span></label><input type="range" id="skSoft" min="0" max="100" step="1" value="${Number(p.softness??12)}"></div>
          <div class="field"><label>溢色抑制：<span id="skSpillVal">${Number(p.spill??40)}</span></label><input type="range" id="skSpill" min="0" max="100" step="1" value="${Number(p.spill??40)}"></div>
          <div class="field"><label>边缘收缩：<span id="skEdgeVal">${Number(p.edge??0)}</span></label><input type="range" id="skEdge" min="-100" max="100" step="1" value="${Number(p.edge??0)}"><div class="form-note">正值收边去绿边，负值扩边保留发丝</div></div>
          <div class="field"><label>边缘羽化：<span id="skFeatherVal">${Number(p.feather??0)}</span></label><input type="range" id="skFeather" min="0" max="100" step="1" value="${Number(p.feather??0)}"></div>
        </div>
        <div class="form-grid" style="margin-top:4px">
          <div class="field"><label for="skLoopMode">循环方式</label><select class="select" id="skLoopMode">
            ${[['0','不循环（播一遍）'],['1','从头循环'],['2','倒退循环（播完倒放再正放）']].map(([v,t])=>`<option value="${v}" ${(p.loop==='2'?'2':p.loop==='1'?'1':'0')===v?'selected':''}>${t}</option>`).join('')}
          </select></div>
          <div class="field"><label>静音</label><div class="toggle-row"><div class="t">始终静音</div><div class="toggle ${p.mute==='1'?'on':''}" id="skMute" role="switch" aria-checked="${p.mute==='1'}"></div></div></div>
        </div>
        <div class="toggle-row" style="margin-top:4px"><div><div class="t">循环播放</div><div class="d">片段时长没走完时，视频自动从头或倒退继续播放；选循环后可在时间轴上无限拉长</div></div><div class="toggle ${p.loop==='1'||p.loop==='2'?'on':''}" id="skLoop" role="switch" aria-checked="${p.loop==='1'||p.loop==='2'}"></div></div>
        <p class="form-note">超级键按色度抠像，只影响绘制结果，不改原视频文件；容差越大抠除色相范围越宽，柔边控制边缘过渡，溢色抑制中和边缘残绿。普通模式视频页还可直接在画面上取色。</p>`,
        footer: '<button class="btn ghost" data-close="1">取消</button><div class="right"><button class="btn primary" id="skApply">应用超级键</button></div>',
        mount(box) {
          let loop = p.loop === '1' || p.loop === '2';
          let loopMode = p.loop === '2' ? '2' : p.loop === '1' ? '1' : '0';
          let mute = p.mute === '1';
          const $ = s => box.querySelector(s);
          const syncLoopUi = () => {
            const on = loopMode !== '0';
            $('#skLoop').classList.toggle('on', on);
            $('#skLoop').setAttribute('aria-checked', String(on));
            $('#skLoopMode').value = loopMode;
            $('#skLoopMode').disabled = !on;
          };
          syncLoopUi();
          $('#skLoopMode').onchange = () => { loopMode = $('#skLoopMode').value; loop = loopMode !== '0'; syncLoopUi(); };
          $('#skMute').onclick = () => { mute = !mute; $('#skMute').classList.toggle('on', mute); $('#skMute').setAttribute('aria-checked', String(mute)); };
          const syncColor = () => { $('#skColor').disabled = $('#skKey').value !== 'custom'; };
          syncColor();
          $('#skKey').onchange = syncColor;
          for (const [id, out] of [['skTol','skTolVal'],['skSoft','skSoftVal'],['skSpill','skSpillVal'],['skEdge','skEdgeVal'],['skFeather','skFeatherVal']]) {
            $(`#${id}`).oninput = () => { $(`#${out}`).textContent = $(`#${id}`).value; };
          }
          $('#skLoop').onclick = () => {
            loop = !loop;
            if (loop) loopMode = loopMode === '0' ? '1' : loopMode; else loopMode = '0';
            syncLoopUi();
          };
          $('#skApply').onclick = async () => {
            if (!MW.setVideoParams) return MW.toast('检查器尚未就绪', 'warn');
            const patch = {
              key: $('#skKey').value,
              keycolor: $('#skColor').value,
              tolerance: String(Math.round(+$('#skTol').value)),
              softness: String(Math.round(+$('#skSoft').value)),
              spill: String(Math.round(+$('#skSpill').value)),
              edge: String(Math.round(+$('#skEdge').value)),
              feather: String(Math.round(+$('#skFeather').value)),
              loop: loop ? (loopMode === '2' ? '2' : '1') : '0',
              mute: mute ? '1' : '0',
            };
            if (mute) patch.volume = '0';
            close();
            MW.setVideoParams(n, patch);
            const loopLabel = patch.loop === '2' ? '倒退循环' : patch.loop === '1' ? '从头循环' : '';
            MW.toast(patch.key === 'none' ? '已关闭超级键' + (loopLabel ? ' · ' + loopLabel : '') : '超级键已应用 · ' + ({green:'绿幕',blue:'蓝幕',custom:'自定义'}[patch.key] || patch.key), 'ok');
          };
        },
      });
    }

    return { openEpisodes, openNewProject, openTour, openAbout, openWorkshop, openSuperKey };
  }

  MW.Features.Dialogs.createProjectExtra = createProjectExtra;
})();
