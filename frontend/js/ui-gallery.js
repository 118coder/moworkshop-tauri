/* ============================================================
   摸工坊 · 控件目录（UI Gallery）
   ?gallery=1 或 ?shot=buttons 时打开，用于视觉回归：
   一次性渲染全部按钮/输入/卡片/标签状态，方便整页截图对比。
   ============================================================ */
(function () {
  'use strict';
  const q = new URLSearchParams(location.search);
  if (q.get('gallery') !== '1' && q.get('shot') !== 'buttons') return;

  const css = `
  .g-root { position: fixed; inset: 0; z-index: 9999; background: #fff; overflow: auto;
    font-family: "Microsoft YaHei UI","PingFang SC",sans-serif; color: #3c4043; }
  .g-head { position: sticky; top: 0; z-index: 2; display: flex; align-items: center; gap: 12px;
    padding: 14px 24px; background: rgba(255,255,255,.96); backdrop-filter: blur(6px);
    border-bottom: 1px solid #dadce0; }
  .g-head h1 { margin: 0; font-size: 18px; font-weight: 600; letter-spacing: .02em; }
  .g-head .sub { color: #5f6368; font-size: 12px; }
  .g-head .sp { flex: 1; }
  .g-body { padding: 20px 24px 60px; display: grid; gap: 26px; }
  .g-sec { border: 1px solid #e8eaed; border-radius: 10px; padding: 16px 18px 20px; background: #fff;
    box-shadow: 0 1px 2px rgba(60,64,67,.08); }
  .g-sec h2 { margin: 0 0 4px; font-size: 13px; font-weight: 600; color: #1a73e8; letter-spacing: .04em; }
  .g-sec .desc { font-size: 11px; color: #80868b; margin-bottom: 14px; }
  .g-row { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; }
  .g-item { display: flex; flex-direction: column; gap: 6px; align-items: flex-start; }
  .g-item .cap { font-size: 10px; color: #9aa0a6; font-family: Consolas, monospace; }
  .g-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 14px; }
  /* 样式与 ui-buttons.css 一致 */
  .g-btn { height: 32px; padding: 0 16px; border-radius: 8px; font-size: 12.5px; font-weight: 500;
    display: inline-flex; align-items: center; gap: 7px; border: 1px solid transparent; cursor: pointer;
    transition: background .14s, box-shadow .14s, border-color .14s; }
  .g-filled { background: #1a73e8; color: #fff; font-weight: 600; box-shadow: 0 1px 2px rgba(60,64,67,.24), 0 1px 3px rgba(60,64,67,.12); }
  .g-filled.hov { background: #1765cc; box-shadow: 0 2px 6px rgba(60,64,67,.24); }
  .g-tonal { background: #e8f0fe; color: #174ea6; font-weight: 600; }
  .g-tonal.hov { background: #d7e6fd; }
  .g-out { background: #fff; color: #3c4043; border-color: #dadce0; }
  .g-out.hov { background: #f8f9fa; border-color: #bdc1c6; box-shadow: 0 1px 2px rgba(60,64,67,.24); }
  .g-text { background: transparent; color: #1a73e8; }
  .g-text.hov { background: #e8f0fe; color: #174ea6; }
  .g-danger { background: #fff; color: #d93025; border-color: #dadce0; }
  .g-danger.hov { background: #fce8e6; color: #b3261e; }
  .g-dis { opacity: .38; cursor: default; }
  .g-focus { outline: 2px solid rgba(26,115,232,.35); outline-offset: 2px; }
  .g-sm { height: 28px; padding: 0 12px; font-size: 11.5px; border-radius: 6px; }
  .g-icon { width: 32px; height: 32px; border-radius: 8px; display: inline-grid; place-items: center;
    color: #5f6368; border: 1px solid transparent; cursor: pointer; }
  .g-icon.hov { background: rgba(60,64,67,.08); color: #3c4043; }
  .g-icon.act { background: #e8f0fe; color: #174ea6; }
  .g-seg { display: inline-flex; gap: 2px; padding: 3px; border-radius: 8px; background: #f1f3f4; }
  .g-seg button { height: 24px; padding: 0 12px; border-radius: 6px; border: none; background: transparent;
    font-size: 11.5px; color: #5f6368; cursor: pointer; }
  .g-seg button.on { background: #fff; color: #1a73e8; font-weight: 600;
    box-shadow: 0 1px 2px rgba(60,64,67,.2); }
  .g-chip { height: 28px; padding: 0 12px; border-radius: 999px; border: 1px solid #dadce0;
    background: #fff; color: #5f6368; font-size: 11px; display: inline-flex; align-items: center; }
  .g-input { height: 30px; padding: 0 10px; border-radius: 6px; border: 1px solid #dadce0;
    background: #fff; font-size: 12px; color: #3c4043; width: 200px; }
  .g-input.focus { border-color: #1a73e8; box-shadow: 0 0 0 2px rgba(26,115,232,.35); outline: none; }
  .g-card { width: 190px; border: 1px solid #e8eaed; border-radius: 8px; overflow: hidden; background: #fff;
    box-shadow: 0 1px 2px rgba(60,64,67,.1); }
  .g-card.hov { transform: translateY(-2px); box-shadow: 0 2px 6px rgba(60,64,67,.24); }
  .g-card.sel { border-color: #1a73e8; box-shadow: 0 0 0 2px rgba(26,115,232,.28), 0 2px 6px rgba(60,64,67,.2); }
  .g-card .hd { height: 28px; display: flex; align-items: center; padding: 0 9px; color: #fff;
    font-size: 11.5px; font-weight: 600; background: linear-gradient(180deg,#2fa36b,#23845a); }
  .g-card .bd { height: 96px; background: #f6f7f9; display: grid; place-items: center; color: #c6c9cf; }
  .g-card .ft { padding: 5px 8px; font-size: 10.5px; color: #8b8e94; border-top: 1px solid #f1f2f4; }
  .g-progress { width: 260px; height: 4px; border-radius: 2px; background: #e0e0e0; overflow: hidden; }
  .g-progress i { display: block; height: 100%; width: 62%; background: linear-gradient(90deg,#1a73e8,#5cc0ea); }
  .g-badge { display: inline-flex; align-items: center; height: 20px; padding: 0 8px; border-radius: 999px;
    font-size: 10.5px; background: #e8f0fe; color: #174ea6; font-weight: 600; }
  `;

  function item(cap, html) { return `<div class="g-item">${html}<span class="cap">${cap}</span></div>`; }

  const html = `
  <div class="g-root">
    <div class="g-head">
      <h1>摸工坊 · 控件目录</h1>
      <span class="sub">Material 3 + Apple HIG · 用于视觉回归与截图对比</span>
      <span class="sp"></span>
      <span class="g-badge">${new Date().toLocaleString('zh-CN')}</span>
    </div>
    <div class="g-body">
      <section class="g-sec">
        <h2>按钮 · Button</h2>
        <div class="desc">Filled 主操作 / Filled-tonal 次操作 / Outlined 描边 / Text 文字 / Danger 危险。悬停为 8% 状态层。</div>
        <div class="g-row">
          ${item('filled', `<button class="g-btn g-filled">开始导出</button>`)}
          ${item('filled · hover', `<button class="g-btn g-filled hov">开始导出</button>`)}
          ${item('filled · focus', `<button class="g-btn g-filled g-focus">开始导出</button>`)}
          ${item('tonal', `<button class="g-btn g-tonal">插入到剧本</button>`)}
          ${item('tonal · hover', `<button class="g-btn g-tonal hov">插入到剧本</button>`)}
          ${item('outlined', `<button class="g-btn g-out">取消</button>`)}
          ${item('outlined · hover', `<button class="g-btn g-out hov">取消</button>`)}
          ${item('text', `<button class="g-btn g-text">复制路径</button>`)}
          ${item('text · hover', `<button class="g-btn g-text hov">复制路径</button>`)}
          ${item('danger', `<button class="g-btn g-danger">删除</button>`)}
          ${item('danger · hover', `<button class="g-btn g-danger hov">删除</button>`)}
          ${item('disabled', `<button class="g-btn g-filled g-dis">不可用</button>`)}
          ${item('small', `<button class="g-btn g-filled g-sm">小号</button>`)}
          ${item('small outlined', `<button class="g-btn g-out g-sm">适应</button>`)}
        </div>
      </section>

      <section class="g-sec">
        <h2>图标按钮 · Icon Button</h2>
        <div class="desc">32×32，8px 连续圆角；激活为浅蓝底。</div>
        <div class="g-row">
          ${item('default', `<button class="g-icon"><svg width="17" height="17" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="1.5"/></svg></button>`)}
          ${item('hover', `<button class="g-icon hov"><svg width="17" height="17" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="1.5"/></svg></button>`)}
          ${item('active', `<button class="g-icon act"><svg width="17" height="17" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="1.5"/></svg></button>`)}
          ${item('disabled', `<button class="g-icon g-dis"><svg width="17" height="17" viewBox="0 0 24 24"><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="1.5"/></svg></button>`)}
        </div>
      </section>

      <section class="g-sec">
        <h2>分段控件 · Segmented</h2>
        <div class="desc">模式切换、时间轴视图、预览质量。</div>
        <div class="g-row">
          ${item('segmented', `<div class="g-seg"><button>简易</button><button class="on">普通</button><button>专业</button></div>`)}
          ${item('segmented · 2', `<div class="g-seg"><button class="on">预览</button><button>全质量</button></div>`)}
        </div>
      </section>

      <section class="g-sec">
        <h2>标签页 · Tabs</h2>
        <div class="desc">素材库/剧本/检查器使用 tonal 激活态。</div>
        <div class="g-row">
          ${item('tab active', `<button class="g-btn g-tonal g-sm">角色</button>`)}
          ${item('tab', `<button class="g-btn g-text g-sm">场景</button>`)}
          ${item('chip', `<span class="g-chip">适应窗口 96%</span>`)}
          ${item('badge', `<span class="g-badge">可撤销</span>`)}
        </div>
      </section>

      <section class="g-sec">
        <h2>输入 · Input</h2>
        <div class="desc">描边输入框，聚焦 2px 蓝色环。</div>
        <div class="g-row">
          ${item('input', `<input class="g-input" placeholder="搜索素材名…">`)}
          ${item('input · focus', `<input class="g-input focus" value="列车疾驰">`)}
        </div>
      </section>

      <section class="g-sec">
        <h2>卡片 · Card</h2>
        <div class="desc">素材卡：默认 / 悬停抬升 / 选中蓝环。</div>
        <div class="g-grid">
          ${item('card', `<div class="g-card"><div class="hd">列车疾驰</div><div class="bd">缩略图</div><div class="ft">背景 · 列车疾驰.jpg</div></div>`)}
          ${item('card · hover', `<div class="g-card hov"><div class="hd">古风战舰悬崖</div><div class="bd">缩略图</div><div class="ft">背景 · 古风战舰悬崖.jpg</div></div>`)}
          ${item('card · selected', `<div class="g-card sel"><div class="hd">后山修炼场</div><div class="bd">缩略图</div><div class="ft">背景 · 后山修炼场.jpg</div></div>`)}
        </div>
      </section>

      <section class="g-sec">
        <h2>反馈 · Feedback</h2>
        <div class="desc">进度条与徽标。</div>
        <div class="g-row">
          ${item('progress', `<div class="g-progress"><i></i></div>`)}
          ${item('badge ok', `<span class="g-badge">已完成</span>`)}
        </div>
      </section>
    </div>
  </div>`;

  function mount() {
    const st = document.createElement('style');
    st.textContent = css;
    document.head.appendChild(st);
    const wrap = document.createElement('div');
    wrap.innerHTML = html;
    document.body.appendChild(wrap.firstElementChild);
    document.title = '摸工坊 · 控件目录';
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
})();
