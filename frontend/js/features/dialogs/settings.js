/* Layer: feature (dialogs · settings)
 * Responsibility: 设置弹窗的阅读偏好应用、皮肤卡片渲染、设置页控件与 AI 接口表单绑定（弹窗 HTML 骨架与分页仍在 dialogs.js）。
 * Depends on: window.MW（Preferences / Skin / S / Sound / StageSound / Timeline / Updater / CommandZh / toast），window.MWAIRemote，ctx.openConsole。
 * Exposes: MW.Features.Dialogs.createSettings(ctx) -> { readingOptions, applyReading, skinCardsHTML, bindSettings }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Dialogs = MW.Features.Dialogs || {};

  function createSettings(ctx) {
    const MW = ctx.MW;
    const { $, esc } = MW;
    const openConsole = ctx.openConsole;

    /* 「外观」页的皮肤卡片：缩略图是按登记表里每套皮肤的代表色现画的（不另外准备图片）。
       --p-* 这四个变量是数据（各皮肤的配色），样式在 components/dialogs.css 的 .skin-preview 里。 */
    function skinCardsHTML() {
      const skins = (window.MW.Skin && MW.Skin.list()) || [];
      const cur = window.MW.Skin ? MW.Skin.current() : null;
      return skins.map((s) => {
        const p = s.preview || {};
        const on = s.id === cur;
        return `<button class="skin-card${on ? ' active' : ''}" data-skin="${esc(s.id)}" aria-pressed="${on}">
          <span class="skin-preview" style="--p-app:${esc(p.app || '#888888')};--p-surface:${esc(p.surface || '#cccccc')};--p-accent:${esc(p.accent || '#666666')};--p-ink:${esc(p.ink || '#222222')}">
            <i class="sp-top"></i><i class="sp-side"></i><i class="sp-card"></i><i class="sp-btn"></i><i class="sp-line"></i><i class="sp-line short"></i>
          </span>
          <span class="skin-name">${esc(s.name)}</span>
          <span class="skin-desc">${esc(s.desc || '')}</span>
        </button>`;
      }).join('');
    }

    const readingOptions=MW.Preferences.reading;
    function applyReading(){
      const root=document.documentElement;
      for(const [key,[,options]] of Object.entries(readingOptions)){
        const val=localStorage.getItem('mw.'+key);
        if(!Object.hasOwn(options,val)){delete root.dataset[key];root.style.removeProperty('--'+key);continue;}
        root.dataset[key]=val;
        if(key.endsWith('Size')){if(val==='auto')root.style.removeProperty('--'+key);else root.style.setProperty('--'+key,val+'px');}
      }
    }

    function bindSettings(box, focusPane, fmtAiCtx) {
      let unsubSkin = null;     // 订阅「皮肤被别处切换」的通知，弹窗关掉时取消
      let flushAiSave = null;

      const reading=box.querySelectorAll('[data-reading]');
      reading.forEach(el=>el.onchange=()=>{MW.pref(el.dataset.reading,el.value);applyReading();});
      box.querySelector('#readingReset').onclick=()=>{reading.forEach(el=>{el.selectedIndex=0;localStorage.removeItem('mw.'+el.dataset.reading);});applyReading();};
      const navBtns = Array.from(box.querySelectorAll('.settings-nav button'));
      const activateNav = (b) => {
        box.querySelector('.settings-panes').scrollTop = 0;
        navBtns.forEach((x) => {
          const on = x === b;
          x.classList.toggle('active', on);
          x.setAttribute('aria-selected', String(on));
        });
        box.querySelectorAll('.settings-pane').forEach((p) => p.classList.toggle('active', p.dataset.pane === b.dataset.pane));
      };
      navBtns.forEach((b, idx) => {
        b.onclick = () => activateNav(b);
        b.onkeydown = (e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); const n = navBtns[(idx + 1) % navBtns.length]; n.focus(); activateNav(n); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); const n = navBtns[(idx - 1 + navBtns.length) % navBtns.length]; n.focus(); activateNav(n); }
        };
      });
      box.querySelectorAll('[data-set]').forEach((t) => t.onclick = () => {
        const k = t.dataset.set;
        if (k === 'autosave') { const off = localStorage.getItem('mw.autosave') === 'off'; MW.pref('autosave', off ? 'on' : 'off'); t.classList.toggle('on', off); }
        else if (k === 'loop') {
          MW.S.loop = !MW.S.loop; MW.pref('loop', MW.S.loop ? '1' : '0'); t.classList.toggle('on', MW.S.loop);
          const lb = $('#loopBtn'); if (lb) { lb.classList.toggle('active', MW.S.loop); lb.setAttribute('aria-pressed', String(MW.S.loop)); }
        }
        else if (k === 'tts') { MW.S.tts = !MW.S.tts; MW.pref('tts', MW.S.tts ? '1' : '0'); t.classList.toggle('on', MW.S.tts); if (!MW.S.tts && MW.StageSound) MW.StageSound.cancelSpeak(); MW.toast(MW.S.tts ? (MW.Sound.scriptSkipsSpeech() ? '已开启全局朗读，本集仍不自动朗读' : '已开启对白朗读') : '已关闭对白朗读'); }
        else if (k === 'subtitles') {
          MW.S.view.subtitles = !MW.S.view.subtitles; t.classList.toggle('on', MW.S.view.subtitles); MW.emit('view');
          const sb = $('#subtitleBtn'); if (sb) { sb.classList.toggle('active', MW.S.view.subtitles); sb.setAttribute('aria-pressed', String(MW.S.view.subtitles)); }
        }
        else if (k === 'snap') {
          MW.S.ui.snap = !MW.S.ui.snap; MW.pref('snap', MW.S.ui.snap ? 'on' : 'off'); t.classList.toggle('on', MW.S.ui.snap);
          const sn = $('#snapBtn'); if (sn) { sn.classList.toggle('active', MW.S.ui.snap); sn.setAttribute('aria-pressed', String(MW.S.ui.snap)); }
          MW.emit('snap');
          MW.Timeline?.toolRail?.sync?.();
        }
      });
      box.querySelectorAll('[data-open-preview]').forEach((btn) => {
        btn.onclick = () => {
          if (MW.native?.isNative?.()) {
            return MW.toast('桌面端暂不支持打开独立预览新窗口，请在浏览器模式查看 UI 样式预览', 'warn', 3600);
          }
          const st = window.MW.Skin ? MW.Skin.state() : { skin: 'echo', theme: 'light' };
          const u = `${location.pathname}?gallery=1&skin=${encodeURIComponent(st.skin)}&theme=${encodeURIComponent(st.theme)}`;
          window.open(u, '_blank', 'noopener');
        };
      });
      // 关于页：手动检查更新（走 MW.Updater，与启动静默检查同一入口）
      const cu = box.querySelector('#aboutCheckUpdate');
      if (cu) cu.onclick = () => { if (window.MW.Updater) MW.Updater.check({ manual: true }); };
      const al = box.querySelector('#aboutLogs');
      if (al) al.onclick = () => openConsole();
      box.querySelector('#setVol').oninput = (e) => {
        MW.S.volume = Number(e.target.value);
        MW.Sound.setVolume(MW.S.volume);
        MW.pref('volume', MW.S.volume);
        const vs = $('#volSlider');
        if (vs) { vs.value = String(MW.S.volume); vs.dispatchEvent(new Event('input', { bubbles: false })); }
      };
      box.querySelector('#setName').onchange = (e) => {
        MW.S.doc.meta.name = e.target.value || '未命名工程';
        MW.S.ui.dirty = true;
        $('#projectName').textContent = MW.S.doc.meta.name;
        $('#projectName').title = MW.S.doc.meta.name;
        MW.emit('doc');
        MW.autosave();
      };
      // 外观：明暗 / 皮肤（都只走 MW.Skin，业务这边不关心皮肤细节）
      if (window.MW.Skin) {
        const themeSeg = box.querySelector('#setTheme');
        const cards = Array.from(box.querySelectorAll('.skin-card'));
        const syncCards = () => cards.forEach((c) => {
          const on = c.dataset.skin === MW.Skin.current();
          c.classList.toggle('active', on);
          c.setAttribute('aria-pressed', String(on));
        });
        themeSeg.querySelectorAll('button').forEach((b) => { b.onclick = () => {
          MW.Skin.setTheme(b.dataset.v);
          themeSeg.querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
        }; });
        cards.forEach((c) => { c.onclick = async () => {
          c.classList.add('is-loading');
          try { await MW.Skin.use(c.dataset.skin); } finally { c.classList.remove('is-loading'); }
          syncCards();
        }; });
        unsubSkin = MW.Skin.onChange(syncCards);
      }
      // AI 接口设置
      const aiSave = () => {
        if (!window.MWAIRemote) return null;
        const toggle = box.querySelector('#aiEnabled');
        const cfg = MWAIRemote.save({
          baseUrl: box.querySelector('#aiBase').value.trim(),
          apiFormat: box.querySelector('#aiFormat').value,
          model: box.querySelector('#aiModel').value.trim(),
          apiKey: box.querySelector('#aiKey').value.trim(),
          enabled: !!(toggle && toggle.classList.contains('on')),
        });
        const sub = box.querySelector('#aiCfgSub');
        if (sub) sub.textContent = MWAIRemote.formatLabel(cfg.apiFormat) + (cfg.enabled ? ' · 已启用' : ' · 已停用');
        return cfg;
      };
      const aiEnabled = box.querySelector('#aiEnabled');
      const aiPresetBailian = box.querySelector('#aiPresetBailian');
      if (aiPresetBailian) aiPresetBailian.onclick = () => {
        box.querySelector('#aiBase').value = 'https://token-plan.maas.qianwenaiapi.com/compatible-mode/v1';
        box.querySelector('#aiFormat').value = 'chat';
        box.querySelector('#aiModel').value = 'deepseek-v4.1-flash-1214';
        if (aiEnabled && !aiEnabled.classList.contains('on')) {
          aiEnabled.classList.add('on');
          aiEnabled.setAttribute('aria-checked', 'true');
        }
        aiSave();
        box.querySelector('#aiKey')?.focus();
        const out = box.querySelector('#aiTestOut');
        if (out) out.textContent = '已填入阿里云百炼参数，请粘贴 API Key 后点「测试连接」。';
      };
      const aiToggle = () => {
        if (!aiEnabled) return;
        const on = !aiEnabled.classList.contains('on');
        aiEnabled.classList.toggle('on', on);
        aiEnabled.setAttribute('aria-checked', String(on));
        aiSave();
      };
      if (aiEnabled) {
        aiEnabled.onclick = aiToggle;
        aiEnabled.onkeydown = (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); aiToggle(); } };
      }
      let aiSaveTimer = null;
      flushAiSave = () => { if (aiSaveTimer) { clearTimeout(aiSaveTimer); aiSaveTimer = null; } aiSave(); };
      ['#aiBase', '#aiModel', '#aiKey', '#aiFormat'].forEach((sel) => {
        const el = box.querySelector(sel);
        if (!el) return;
        el.onchange = aiSave;
        el.addEventListener('input', () => {
          clearTimeout(aiSaveTimer);
          aiSaveTimer = setTimeout(aiSave, 300);
        });
      });
      const aiKey = box.querySelector('#aiKey');
      const aiKeyEye = box.querySelector('#aiKeyEye');
      if (aiKey && aiKeyEye) aiKeyEye.onclick = () => {
        const show = aiKey.type === 'password';
        aiKey.type = show ? 'text' : 'password';
        aiKeyEye.setAttribute('aria-pressed', String(show));
        aiKeyEye.setAttribute('aria-label', show ? '隐藏 API Key' : '显示 API Key');
        const use = aiKeyEye.querySelector('use');
        if (use) use.setAttribute('href', show ? '#i-eye-off' : '#i-eye');
      };
      const aiRenderModels = (list, msg) => {
        const opts = (list || []).map((m) => `<option value="${esc(m.id)}">${esc(m.id)}${m.name ? ' · ' + esc(m.name) : ''}${m.context ? ' · ' + fmtAiCtx(m.context) : ''}${m.vision ? ' · 视觉' : ''}</option>`).join('');
        const dl = box.querySelector('#aiModelList');
        const pick = box.querySelector('#aiModelPick');
        const wrap = box.querySelector('#aiModelsBox');
        const out = box.querySelector('#aiModelsOut');
        if (dl) dl.innerHTML = opts;
        if (pick) pick.innerHTML = '<option value="">从已识别的 ' + (list || []).length + ' 个模型中选择…</option>' + opts;
        if (wrap) wrap.hidden = !(list && list.length);
        if (out && msg) out.textContent = msg;
      };
      const aiPick = box.querySelector('#aiModelPick');
      if (aiPick) aiPick.onchange = () => {
        if (!aiPick.value) return;
        const modelInput = box.querySelector('#aiModel');
        if (modelInput) modelInput.value = aiPick.value;
        aiSave();
      };
      const aiDetect = box.querySelector('#aiDetect');
      if (aiDetect) aiDetect.onclick = async () => {
        aiSave();
        const out = box.querySelector('#aiTestOut');
        aiDetect.disabled = true;
        const old = aiDetect.textContent;
        aiDetect.textContent = '识别中…';
        if (out) out.textContent = '正在读取接口的模型列表…';
        try {
          const list = await MWAIRemote.fetchModels();
          aiRenderModels(list, '已识别 ' + list.length + ' 个模型，选择后会填入上方');
          if (out) out.textContent = '识别到 ' + list.length + ' 个可用模型';
          MW.toast('识别到 ' + list.length + ' 个可用模型', 'ok', 1600);
        } catch (e) {
          if (out) out.textContent = '识别失败：' + e.message.slice(0, 160);
          MW.toast('模型识别失败', 'err');
        } finally {
          aiDetect.disabled = false;
          aiDetect.textContent = old;
        }
      };
      const aiTest = box.querySelector('#aiTest');
      if (aiTest) aiTest.onclick = async () => {
        const cfg = aiSave();
        const out = box.querySelector('#aiTestOut');
        if (cfg && cfg.enabled === false) { out.textContent = '在线 AI 已停用，当前使用离线规则'; return; }
        if (!MWAIRemote.enabled()) { out.textContent = '请先填好 Base URL、模型与 API Key'; return; }
        out.textContent = '测试中…';
        aiTest.disabled = true;
        try {
          const reply = await MWAIRemote.test();
          out.textContent = '连接成功：' + String(reply).slice(0, 40);
          MW.toast('AI 接口可用', 'ok', 1600);
        } catch (e) {
          out.textContent = '失败：' + e.message.slice(0, 160);
          MW.toast('AI 接口测试失败', 'err');
        } finally {
          aiTest.disabled = false;
        }
      };
      if (focusPane) {
        const nav = box.querySelector(`.settings-nav button[data-pane="${focusPane}"]`);
        if (nav) nav.click();
      }
      return function cleanup() {
        if (flushAiSave) { flushAiSave(); flushAiSave = null; }
        if (unsubSkin) { unsubSkin(); unsubSkin = null; }
      };
    }

    return { readingOptions, applyReading, skinCardsHTML, bindSettings };
  }

  MW.Features.Dialogs.createSettings = createSettings;
})();
