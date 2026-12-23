/* Layer: feature (avg-studio)
 * Responsibility: AVG「插入卡片」七类菜单的数据（INSERT_COLS）、弹层绘制、搜索/键盘导航与关闭。
 * Depends on: ctx.MW / ctx.S / ctx.A / ctx.$ / ctx.$$ / ctx.esc / ctx.clamp / ctx.firstCast；
 *             ctx.getRoot / ctx.getMenu / ctx.setMenu / ctx.onInsert / ctx.onKey（由主控制器注入）。
 * Exposes: MW.Features.AvgStudio.createInsertMenu(ctx) -> { openInsertMenu, drawInsertMenu, closeMenus }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.AvgStudio = MW.Features.AvgStudio || {};

  function createInsertMenu(ctx) {
    const { $, $$, esc, clamp, A, S } = ctx;

    // 按 AVG Engine 官方《卡片总览》的 7 大分类重建。
    // 每项 name 与官方卡片名称一致；text 用摸工坊内核真实支持的 RGL 语法承载，
    // hint 说明官方语义；内核暂不能表达的项以等价注释 + 可运行降级语法落地，不造死控件。
    // AVG 的卡片插入菜单（按 AVG Engine 官方 7 大分类）。
    // 每一项都必须是内核真能演的写法：名字对了、写出来跑不动最坑，所以这里每一条都过过编译。
    // 演出效果（116 种）不在这里铺开，放演出台里挑；这里只留最常用的几条。
    const INSERT_COLS = [
      { key: 'text', name: '文本对白', items: [
        { name: '对白', hint: '角色台词；{音效} 写在句尾', text: (s) => `[${ctx.firstCast()}]:${s || '在这里写台词'}` },
        { name: '旁白', hint: '无角色的叙述（KP）', text: (s) => `[KP]:${s || '在这里写旁白'}` },
        { name: '连续对话', hint: '换行沿用同一角色，空行回车退出', text: () => '', continuous: true },
        { name: '注释', hint: '仅作者可见，不参与演出', text: () => '# 新注释' },
        { name: '剧本标记', hint: 'AVG 的剧本从这里开始', text: () => '#s 新剧本' },
      ] },
      { key: 'char', name: '角色立绘', items: [
        { name: '显示立绘', hint: '让角色登场 / 换差分', text: (media) => `<animation>:${media}`, needsAnimation: true },
        { name: '移动立绘', hint: '坐标如 (120,80)，也可以写位置名', text: (media) => `<move:${media}>:(960,960)`, needsAnimation: true },
        { name: '常驻下场', hint: '只移除常驻立绘，不影响当句角色', text: () => '<animation>:NA'  },
      ] },
      { key: 'stage', name: '场景镜头', items: [
        { name:'地点 · 显示或替换',hint:'跨对白、背景保留，直到关闭',text:()=>'<bubble>:地点气泡("","新地点")' },
        { name:'关闭常驻气泡',hint:'不影响角色对白',text:()=>'<bubble>:NA' },
        { name: '换场景', hint: '切背景', text: () => '<background>:背景名' },
        { name: '带转场换场景', hint: '24 帧叠化过去', text: () => '<background><cross=24>:背景名' },
        { name: '特写道具', hint: '把道具放到舞台上', text: () => '<fx:prop.show>:name=道具名' },
        { name: '移除背景', hint: '回到黑场', text: () => '<background>:black' },
        { name: '镜头推近', hint: '30 帧慢慢推上去', text: () => '<fx:camera.push>:time=(0,30),amount=(1.2,1.2)' },
        { name: '复位镜头', hint: '回到默认构图', text: () => '<fx:camera.reset>:time=(0,20)' },
        { name: '幕布·合上', hint: '黑场换景的第一步', text: () => '<fx:curtain.close>:time=(0,24),mode=full' },
        { name: '幕布·打开', hint: '和合上成对', text: () => '<fx:curtain.open>:time=(0,24),mode=full' },
      ] },
      { key: 'perf', name: '演出编排', items: [
        { name: '演出段·开始', hint: '段内指令按时刻并行；loop=1 是后台循环', text: () => '<perf>:start,name=新演出' },
        { name: '演出段·结束', hint: '和开始成对', text: () => '<perf>:end' },
        { name: '停止后台演出', hint: '停掉 loop=1 的段', text: () => '<perf>:stop,name=新演出' },
        { name: '闪白', hint: '回忆切入、雷光', text: () => '<fx:fx.flash>:time=(0,24)' },
        { name: '震屏', hint: '冲击、重击', text: () => '<fx:fx.shake>:time=(0,24),strength=(16,16)' },
        { name: '下雨', hint: '持续下雨，用「清除天气」结束', text: () => '<fx:weather.rain>:amount=(0.35,0.35)' },
        { name: '关掉全部滤镜', hint: '镜头和幕布不动', text: () => '<fx:fx.clear>:' },
        { name: '去演出台挑…', hint: '121 种效果，能调参数、存预设', act: 'stage' },
      ] },
      { key: 'av', name: '声音视频', items: [
        { name: 'BGM', hint: '开始播放背景音乐', text: () => '<BGM>:音乐名' },
        { name: '停 BGM', hint: '停掉当前背景音乐', text: () => '<BGM>:stop' },
        { name: '画中画', hint: '选本地视频，在右上角叠加小窗', act: 'pip' },
        { name: '背景视频', hint: '铺满背景，剧情继续', text: () => '<fx:video.bg>:time=(0,0),src=video/clip.mp4' },
        { name: '整屏视频', hint: '剧情暂停 150 帧', text: () => '<fx:video.play>:time=(0,150),src=video/clip.mp4' },
        { name: '停止视频', hint: '收起视频', text: () => '<fx:video.stop>:' },
      ] },
      { key: 'logic', name: '逻辑流程', items: [
        { name: '调整语速', hint: '每分钟字数', text: () => '<set:speech_speed>:220' },
        { name: '片段定时', hint: '让下一条在第 15 帧开始', text: () => '<at>:time=(15,15)' },
        { name: '等待', hint: '等 30 帧（1 秒）', text: () => '<wait>:30' },
        { name: '掷骰', hint: '名称、面数、目标、出目', text: () => '<dice>:(侦查,100,45,17)' },
        { name: '血量', hint: '角色、上限、起点、终点', text: () => `<hitpoint>:(${ctx.firstCast()},100,45,17)` },
      ] },
      { key: 'ui', name: '界面平台', items: [
        { name: '标题卡', hint: '剧本标题演出', text: () => '<fx:text.title>:time=(0,90),text=第一幕 · 抵达' },
        { name: '眨眼', hint: '闭眼再睁开', text: () => '<fx:curtain.blink>:time=(0,8)' },
        { name: '转场·圆形', hint: '下一张背景从圆撑开', text: () => '<fx:trans.iris>:time=(0,30)' },
      ] },
      { key: 'interactive', name: '互动对话', items: [
        { name:'多人互动编排…', hint:'选参与者、排发言、预览站位', hub:'dialogue' },
        { name:'演出组合模板…', hint:'快速插入镜头与特效组合', hub:'templates' },
        { name: '双人互动', hint: '左右交替进场退场', text: () => '<interactive:turn:settings>:weaken=dim,back=45,down=30' },
        { name: '主角模式', hint: '主角常驻、配角交替', text: () => '<interactive:host:settings>:host=主角,major=left,weaken=blur' },
        { name: '镜像翻转', hint: '翻转左或右侧立绘', text: () => '<interactive:mirror>:side=left,flip=1' },
        { name: '中途切立绘', hint: '同句内切换差分或表情', text: () => '[角色]:这句话开头，\\S[惊讶]到这里中途切换立绘。' },
        { name: '退出互动清场', hint: '立绘滑出并恢复普通模式', text: () => '<interactive:clear>:' },
      ] },
    ];

    function closeMenus() {
      ctx.setMenu(null);
      const m = $('#avgInsertMenu'); if (m) m.remove();
    }

    function openInsertMenu(x, y, opts = {}) {
      if (A.debug) return MW.toast('调试快照中：写操作已禁用', 'warn');
      closeMenus();
      const at = opts && Number.isInteger(opts.afterLine) ? opts.afterLine : null;
      ctx.setMenu({ x: clamp(x || 260, 8, Math.max(8, window.innerWidth - 900)), y: clamp(y || 180, 8, Math.max(8, window.innerHeight - 340)), col: 0, row: 0, q: '', at });
      drawInsertMenu();
    }

    function drawInsertMenu() {
      const m = ctx.getMenu();
      const root = ctx.getRoot();
      if (!m || !root) return;
      const old = $('#avgInsertMenu', root); if (old) old.remove();
      const keys=['db pb lxdh zs zjbj','xslh ydlh jsxc','hcj dzchcj txdj ycbj jttj fwjt mbhs mbdk','ycdks ycdjs tzhtyc sb zp xy gdqblj qyctt','bgm tbgm hzh bjsp zpsp tzsp','tzys pdds dd tz xl','btk zy zcyx','srhd zjms jxfz ztqlh tchd'];
      const recent=[...new Set(MW.lines().slice(0,S.selection.line).reverse().map(s=>MW.parseLine(s).speakers?.[0]?.name).filter(Boolean))].slice(0,5);
      const people=m.q.trim()?[...new Set([...recent,...MW.uniqueCharNames()])]:recent;
      const extra=[{name:'表情',code:'bq',act:'exp'},{name:'站位',code:'zw',act:'pos'},...people.map(name=>({name,code:MW.AvgTools.initials(name),text:()=>`[${name}]:新对白`}))];
      m.cols=INSERT_COLS.concat({name:m.q.trim()?'角色':'最近角色',items:extra});
      const q=m.q.trim().toLowerCase();
      const filtered=m.cols.map((col,ci)=>col.items.map((it,ri)=>({it,ri,ci})).filter(({it,ri})=>!q || `${it.name} ${it.code || keys[ci]?.split(' ')[ri]} ${it.hint||''}`.toLowerCase().includes(q)));
      m.matches=filtered.flat(); const cur=m.matches.find(a=>a.ci===m.col && a.ri===m.row) || m.matches[0];
      m.col=cur?.ci??-1; m.row=cur?.ri??-1;
      const cols=filtered.map((col,i)=>col.length?`<div><h5>${esc(m.cols[i].name)}</h5>${col.map(({it,ci,ri})=>`<button data-col="${ci}" data-row="${ri}" title="${esc(it.hint||'')}" class="${m.col===ci&&m.row===ri?'focus':''}">${esc(it.name)}</button>`).join('')}</div>`:'').join('');
      const wrap=document.createElement('div');wrap.id='avgInsertMenu';wrap.className='avg-insert';
      wrap.style.cssText=`position:fixed;left:${m.x}px;top:${m.y}px`;
      wrap.innerHTML=`<input id="avgInsertSearch" class="avg-input" aria-label="搜索指令" placeholder="搜名称或拼音首字母，例如：jt、bq、zw" style="grid-column:1/-1">${cols||'没有匹配的指令'}<div class="avg-insert-hint">方向键选择 · Enter 插入 · Esc 关闭</div>`;
      root.appendChild(wrap);wrap.style.left=Math.max(6,Math.min(m.x,window.innerWidth-wrap.offsetWidth-8))+'px';wrap.style.top=Math.max(6,Math.min(m.y,window.innerHeight-wrap.offsetHeight-8))+'px';
      const inp=$('#avgInsertSearch',wrap);inp.value=m.q;inp.focus();
      inp.oninput=e=>{if(e.isComposing)return;m.q=inp.value;m.row=-1;drawInsertMenu()};
      inp.onkeydown=e=>{if(!e.isComposing && ['ArrowDown','ArrowUp','ArrowLeft','ArrowRight','Enter','Escape'].includes(e.key)){e.stopPropagation();ctx.onKey(e)}};
      $$('button[data-col]',wrap).forEach(b=>b.onclick=()=>ctx.onInsert(+b.dataset.col,+b.dataset.row));
    }

    return { openInsertMenu, drawInsertMenu, closeMenus };
  }

  MW.Features.AvgStudio.createInsertMenu = createInsertMenu;
})();
