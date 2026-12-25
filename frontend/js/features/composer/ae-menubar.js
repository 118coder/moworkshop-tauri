/* Layer: feature (composer)
 * Responsibility: 演出台 AE 风格紧凑顶菜单栏（文件 / 编辑 / 合成 / 图层 / 效果 / 动画 / 视图）
 *                 与合成设置弹窗（名称 / 时长 / 工作区 / 角色避让 / 预览分辨率与倍速）。
 *                 所有子菜单复用 MW.showContext 真实级联菜单；支持菜单栏悬停无缝切换。
 * Depends on: 注入的 MW / esc / getDoc / getCatalog / getState / onCmd / onFx / onEase / getPresets / showContext
 * Exposes: MW.Features.Composer.createAeMenubar(ctx) -> { html, bind, openCompSettings, buildEffectMenu }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Composer = MW.Features.Composer || {};

  const MENUS = [
    ['file', '文件'],
    ['edit', '编辑'],
    ['comp', '合成'],
    ['layer', '图层'],
    ['effect', '效果'],
    ['anim', '动画'],
    ['view', '视图'],
  ];

  const LABEL_SWATCHES = [
    ['', '默认（按类型）'],
    ['blue', '湖蓝'],
    ['teal', '青绿'],
    ['green', '草绿'],
    ['amber', '琥珀橙'],
    ['purple', '紫罗兰'],
    ['red', '绯红'],
  ];

  function createAeMenubar(ctx = {}) {
    const esc = ctx.esc || ((s) => String(s == null ? '' : s));
    const showCtx = ctx.showContext || ((x, y, items) => MW.showContext?.(x, y, items));
    const getDoc = ctx.getDoc || (() => null);
    const getCat = ctx.getCatalog || (() => null);
    const getState = ctx.getState || (() => ({}));
    const onCmd = ctx.onCmd || (() => {});
    const getUserPresets = ctx.getUserPresets || (() => []);
    const getMotionPresets = ctx.getMotionPresets || (() => []);
    const onApplyUserPreset = ctx.onApplyUserPreset || (() => {});
    let openMenuId = '';

    function buildEffectMenu(onPickFx) {
      const cat = getCat();
      const apply = onPickFx || ((id) => onCmd('fx:' + id));
      const items = [
        { label: 'FX 控制台（快速搜索）…', icon: 'search', kbd: 'Ctrl+Space', action: () => onCmd('openFxConsole') },
        { sep: true },
        { label: '新建调整图层（Adjustment）', icon: 'sparkle', action: () => onCmd('adjustLayer') },
        { label: '调整图层 · 回忆色调', icon: 'wand', action: () => onCmd('memoryStack') },
        {
          label: '变换预设',
          icon: 'blend',
          children: [
            { label: '水平翻转', icon: 'blend', action: () => apply('transform.flipX') },
            { label: '垂直翻转', icon: 'blend', action: () => apply('transform.flipY') },
          ],
        },
      ];
      const motions = getMotionPresets();
      if (motions.length) {
        items.push({
          label: '动作预设',
          icon: 'sparkle',
          children: motions.map((p) => ({ label: p.name, icon: p.icon || 'sparkle', action: () => onCmd('motionPreset:' + p.id) })),
        });
      }
      if (cat && Array.isArray(cat.groups)) {
        const groups = cat.groups.filter((g) => g && !['video', 'flow'].includes(g.id));
        if (groups.length) items.push({ sep: true });
        for (const g of groups) {
          const choices = (cat.effects || []).filter((e) => e && e.group === g.id && !['reset', 'clear', 'stop'].includes(e.kind));
          if (!choices.length) continue;
          items.push({
            label: g.name,
            icon: g.id === 'adjust' ? 'sliders-horizontal' : 'sparkle',
            children: choices.map((e) => ({
              label: e.name,
              icon: String(e.id || '').startsWith('color.') ? 'sliders-horizontal' : 'sparkle',
              action: () => apply(e.id),
            })),
          });
        }
      }
      const userPresets = getUserPresets();
      if (userPresets.length) {
        items.push({ sep: true });
        items.push({
          label: `我的动画预设（${userPresets.length}）`,
          icon: 'star-add',
          children: userPresets.map((p) => ({ label: p.name, icon: 'star-add', action: () => onApplyUserPreset(p.id) })),
        });
      }
      items.push({ sep: true });
      items.push({ label: '另存当前图层效果/动画为预设…', icon: 'save', action: () => onCmd('saveAnimPreset') });
      return items;
    }

    function menuItems(id) {
      const doc = getDoc();
      const st = getState();
      const l = st.layer || null;
      const isRack = st.page !== 'edit';
      const hasSel = !!l && !isRack;
      const locked = !!l?.lock;
      const hasWork = !!st.workArea;
      const ov = st.overlays || {};
      const timeFmt = st.timeFmt || 'sec';
      const resScale = st.previewRes || 1;
      const speed = st.playSpeed || 1;

      if (id === 'file') {
        return [
          { label: '新建空白合成', icon: 'plus', action: () => onCmd('new') },
          { label: '载入战斗示例模板', icon: 'film', action: () => onCmd('battle') },
          { sep: true },
          { label: '导入模板（.rgl / .txt）…', icon: 'import', action: () => onCmd('import') },
          { label: '导出当前模板（.rgl）', icon: 'download', action: () => onCmd('download') },
          { sep: true },
          { label: st.selectedTemplate ? '更新模板' : '保存模板', icon: 'save', kbd: 'Ctrl+S', action: () => onCmd('save') },
          { label: '另存为新模板…', icon: 'copy', action: () => onCmd('saveAs') },
          { sep: true },
          { label: st.linked ? '应用修改到原剧本' : '应用到剧本', icon: 'send', action: () => onCmd(st.linked ? 'update' : 'apply') },
          { label: '返回剧本 / 容器首页', icon: 'boxes', action: () => onCmd('page:rack') },
        ];
      }
      if (id === 'edit') {
        return [
          { label: '撤销', icon: 'undo', kbd: 'Ctrl+Z', disabled: !st.canUndo, action: () => onCmd('undo') },
          { label: '重做', icon: 'redo', kbd: 'Ctrl+Y', disabled: !st.canRedo, action: () => onCmd('redo') },
          { sep: true },
          { label: '复制图层', icon: 'copy', kbd: 'Ctrl+D', disabled: !hasSel, action: () => onCmd('copy') },
          { label: '在播放头处拆分图层', icon: 'scissors', kbd: 'Ctrl+Shift+D', disabled: !st.canSplit, action: () => onCmd('splitLayer') },
          { label: '删除所选图层', icon: 'trash', danger: true, kbd: 'Delete', disabled: !hasSel || locked, action: () => onCmd('removeSelected') },
          { sep: true },
          { label: '复制当前关键帧', icon: 'copy', kbd: 'Ctrl+C', disabled: !hasSel, action: () => onCmd('copyKey') },
          { label: '粘贴关键帧', icon: 'pin', kbd: 'Ctrl+V', disabled: !hasSel || locked || !st.hasCopiedKey, action: () => onCmd('pasteKey') },
          { label: '复制图层效果', icon: 'copy', disabled: !hasSel || !st.fxCount, action: () => onCmd('copyFx') },
          { label: '粘贴图层效果', icon: 'sparkle', disabled: !hasSel || locked || !st.hasCopiedFx, action: () => onCmd('pasteFx') },
          { sep: true },
          { label: '全选当前可见图层', icon: 'layers', kbd: 'Ctrl+A', disabled: isRack, action: () => onCmd('selectAllLayers') },
          { label: '清空时间轴筛选', icon: 'refresh', disabled: isRack || !st.tlFiltered, action: () => onCmd('clearTlFilter') },
        ];
      }
      if (id === 'comp') {
        return [
          { label: '合成设置…', icon: 'settings', kbd: 'Ctrl+K', disabled: !doc, action: () => openCompSettings() },
          { sep: true },
          { label: '将工作区起点设为播放头', icon: 'chevron-right', kbd: 'B', disabled: isRack, action: () => onCmd('workStart') },
          { label: '将工作区终点设为播放头', icon: 'chevron-left', kbd: 'N', disabled: isRack, action: () => onCmd('workEnd') },
          { label: '裁剪合成到工作区', icon: 'scissors', disabled: !hasWork, action: () => onCmd('trimCompWork') },
          { label: '清除工作区', icon: 'close', disabled: !hasWork, action: () => onCmd('clearWork') },
          { sep: true },
          {
            label: '预览分辨率',
            icon: 'image',
            children: [
              { label: '完整（100%）', checked: resScale === 1, action: () => onCmd('setRes:1') },
              { label: '一半（50%）', checked: resScale === 0.5, action: () => onCmd('setRes:0.5') },
              { label: '四分之一（25%）', checked: resScale === 0.25, action: () => onCmd('setRes:0.25') },
            ],
          },
          {
            label: '播放倍速',
            icon: 'clock',
            children: [
              { label: '0.25× 慢放', checked: speed === 0.25, action: () => onCmd('setSpeed:0.25') },
              { label: '0.5× 半速', checked: speed === 0.5, action: () => onCmd('setSpeed:0.5') },
              { label: '1× 正常', checked: speed === 1, action: () => onCmd('setSpeed:1') },
              { label: '2× 快放', checked: speed === 2, action: () => onCmd('setSpeed:2') },
            ],
          },
          { sep: true },
          { label: '导出当前帧为 PNG', icon: 'image', disabled: isRack, action: () => onCmd('snapPng') },
        ];
      }
      if (id === 'layer') {
        return [
          {
            label: '新建',
            icon: 'plus',
            children: [
              { label: '调整图层（Adjustment Layer）', icon: 'sparkle', kbd: 'G', action: () => onCmd('adjustLayer') },
              { label: '纯色图层（Solid Layer）', icon: 'image', action: () => onCmd('solidLayer') },
              { label: '空对象（Null Object）', icon: 'crosshair', action: () => onCmd('nullObject') },
              { label: '文字图层（Text）', icon: 'text', kbd: 'Ctrl+T', action: () => onCmd('add:文字') },
              { sep: true },
              ...['角色', '场景', '常驻立绘', '视频', '音效'].map((t) => ({ label: `添加${t}容器`, icon: 'plus', action: () => onCmd('add:' + t) })),
            ],
          },
          { sep: true },
          {
            label: '变换',
            icon: 'layers',
            disabled: !hasSel || locked,
            children: [
              { label: '居中到画布', icon: 'image', action: () => onCmd('fitCenter') },
              { label: '适配画布大小', icon: 'image', kbd: 'Ctrl+Alt+F', action: () => onCmd('fitComp') },
              { label: '重置锚点到中心', icon: 'crosshair', kbd: 'Ctrl+Alt+Home', action: () => onCmd('resetAnchor') },
              { sep: true },
              { label: '旋转 +90°', icon: 'refresh', action: () => onCmd('rotateBy:90') },
              { label: '旋转 -90°', icon: 'refresh', action: () => onCmd('rotateBy:-90') },
              { label: '重置变换', icon: 'refresh', action: () => onCmd('resetTransform') },
            ],
          },
          {
            label: '时间',
            icon: 'clock',
            disabled: !hasSel || locked,
            children: [
              { label: '入点移到播放头', icon: 'chevron-right', kbd: '[', action: () => onCmd('moveToPlayhead') },
              { label: '出点移到播放头', icon: 'chevron-left', kbd: ']', action: () => onCmd('alignOutToPlayhead') },
              { label: '入点裁到播放头', icon: 'chevron-right', kbd: 'Alt+[', action: () => onCmd('markIn') },
              { label: '出点裁到播放头', icon: 'chevron-left', kbd: 'Alt+]', action: () => onCmd('markOut') },
              { label: '铺到合成末尾', icon: 'clock', action: () => onCmd('fill') },
              { sep: true },
              { label: '时间伸缩…', icon: 'clock', action: () => onCmd('timeStretch') },
              { label: '反向关键帧', icon: 'refresh', action: () => onCmd('reverseKeys') },
              { label: '在当前帧定格', icon: 'pin', action: () => onCmd('freezeFrame') },
            ],
          },
          {
            label: '排列',
            icon: 'arrow-up',
            disabled: !hasSel || locked,
            children: [
              { label: '置顶', icon: 'arrow-up', action: () => onCmd('moveTop') },
              { label: '上移一层', icon: 'arrow-up', kbd: 'Alt+↑', action: () => onCmd('up') },
              { label: '下移一层', icon: 'arrow-down', kbd: 'Alt+↓', action: () => onCmd('down') },
              { label: '置底', icon: 'arrow-down', action: () => onCmd('moveBottom') },
            ],
          },
          { sep: true },
          { label: '模板折叠（预合成）…', icon: 'boxes', disabled: !hasSel, action: () => onCmd('precompose') },
          { label: '整合成文件夹…', icon: 'folder', disabled: !hasSel, action: () => onCmd('wrapFolder') },
          { label: l?.extra?.isContainer ? '取消容器定义' : '定义为容器（模板可替换）', icon: 'pin', disabled: !hasSel || ['效果', '组合'].includes(l?.type), action: () => onCmd('defineContainer') },
          {
            label: '标签颜色',
            disabled: !hasSel,
            children: LABEL_SWATCHES.map(([k, label]) => ({
              label,
              swatch: k,
              checked: (l?.extra?.colorTag || '') === k,
              action: () => onCmd('setColorTag:' + l.id + ':' + k),
            })),
          },
        ];
      }
      if (id === 'effect') {
        return buildEffectMenu();
      }
      if (id === 'anim') {
        return [
          { label: '在当前帧记录关键帧', icon: 'pin', disabled: !hasSel || locked, action: () => onCmd('key') },
          { label: '添加时间轴标记（Marker）', icon: 'pin', kbd: 'M', disabled: isRack, action: () => onCmd('beat') },
          { sep: true },
          {
            label: '关键帧辅助',
            icon: 'sparkle',
            disabled: !hasSel || locked,
            children: [
              { label: '缓入缓出（Easy Ease）', icon: 'sparkle', kbd: 'F9', action: () => onCmd('easyEase') },
              { label: '缓入（Ease In）', icon: 'sparkle', kbd: 'Shift+F9', action: () => onCmd('easeIn') },
              { label: '缓出（Ease Out）', icon: 'sparkle', kbd: 'Ctrl+Shift+F9', action: () => onCmd('easeOut') },
              { sep: true },
              { label: '全部关键帧设为缓入缓出', icon: 'sparkle', action: () => onCmd('batchEase:平滑') },
              { label: '全部关键帧设为线性', icon: 'sparkle', action: () => onCmd('batchEase:匀速') },
              { label: '全部关键帧设为保持', icon: 'sparkle', action: () => onCmd('batchEase:保持') },
              { sep: true },
              { label: '反向关键帧', icon: 'refresh', action: () => onCmd('reverseKeys') },
              { label: '清除图层多余关键帧', icon: 'trash', danger: true, action: () => onCmd('clearKeys') },
            ],
          },
          { sep: true },
          { label: '展开全部已动画属性', icon: 'layers', kbd: 'U', disabled: isRack, action: () => onCmd('revealAnimated') },
          { label: '展开全部有特效的图层', icon: 'sparkle', kbd: 'E', disabled: isRack, action: () => onCmd('revealEffects') },
          { label: '切换速度/值曲线图形编辑器', icon: 'sliders-horizontal', kbd: 'Shift+F3', disabled: isRack, action: () => onCmd('graphToggle') },
          { sep: true },
          { label: '另存当前图层动画/效果为预设…', icon: 'save', disabled: !hasSel, action: () => onCmd('saveAnimPreset') },
        ];
      }
      if (id === 'view') {
        return [
          { label: '重置画布视图（100%）', icon: 'refresh', disabled: isRack, action: () => onCmd('resetView') },
          { label: '放大时间轴', icon: 'zoom-in', disabled: isRack, action: () => onCmd('in') },
          { label: '缩小时间轴', icon: 'zoom-out', disabled: isRack, action: () => onCmd('out') },
          { sep: true },
          { label: '动作 / 标题安全区', checked: !!ov.safe, disabled: isRack, action: () => onCmd('aeOv:safe') },
          { label: '透明棋盘格底', checked: !!ov.grid, disabled: isRack, action: () => onCmd('aeOv:grid') },
          { label: '运动路径轨迹', checked: !!ov.path, disabled: isRack, action: () => onCmd('aeOv:path') },
          { label: '淡影对比（前后关键姿势）', checked: !!st.ghost, disabled: isRack, action: () => onCmd('ghost') },
          { sep: true },
          {
            label: '时间显示格式',
            icon: 'clock',
            children: [
              { label: '秒（0.00s）', checked: timeFmt === 'sec', action: () => onCmd('setTimeFmt:sec') },
              { label: '时间码（00:00:00）', checked: timeFmt === 'tc', action: () => onCmd('setTimeFmt:tc') },
              { label: '帧号（0f）', checked: timeFmt === 'frame', action: () => onCmd('setTimeFmt:frame') },
            ],
          },
          { label: st.showShy ? '隐藏 Shy（次要）图层' : '显示 Shy（次要）图层', checked: !!st.showShy, disabled: isRack, action: () => onCmd('toggleShyView') },
          { sep: true },
          { label: '展开全部文件夹', icon: 'chevron-down', disabled: isRack, action: () => onCmd('expandFolders') },
          { label: '收起全部文件夹', icon: 'chevron-right', disabled: isRack, action: () => onCmd('collapseFolders') },
        ];
      }
      return [];
    }

    function openMenu(btn) {
      if (!btn) return;
      const id = btn.dataset.aeMenu;
      const r = btn.getBoundingClientRect();
      openMenuId = id;
      showCtx(r.left, r.bottom + 2, menuItems(id));
    }

    function openCompSettings() {
      const doc = getDoc();
      const D = MW.Dialogs;
      if (!doc || !D?.open) return;
      const wa = doc.extra?.workArea;
      const waIn = wa ? wa.in : 0;
      const waOut = wa ? wa.out : doc.n;
      const durSec = (doc.n / Math.max(1, doc.fps)).toFixed(2);
      D.open({
        title: '合成设置',
        size: 'narrow',
        sub: `1920×1080 · ${doc.fps} fps · ${doc.n} 帧（${doc.layers.length} 层）`,
        body: `<label class="field">合成名称<input class="input" id="cmSetName" maxlength="72" value="${esc(doc.name || '')}"></label>
          <div class="cm-set-grid">
            <label class="field">时长（秒）<input class="input" id="cmSetDur" type="number" step="0.1" min="0.1" max="600" value="${durSec}"></label>
            <label class="field">角色避让<select class="input" id="cmSetAvoid"><option value="1"${doc.avoid !== false ? ' selected' : ''}>开启（自动分开）</option><option value="0"${doc.avoid === false ? ' selected' : ''}>关闭（自由叠放）</option></select></label>
            <label class="field">工作区起点（帧）<input class="input" id="cmSetWaIn" type="number" step="1" min="0" max="${Math.max(0, doc.n - 1)}" value="${waIn}"></label>
            <label class="field">工作区终点（帧）<input class="input" id="cmSetWaOut" type="number" step="1" min="1" max="${doc.n}" value="${waOut}"></label>
          </div>
          <p class="cm-set-note">修改时长时会打开重定时方案（整体缩放 / 延裁结尾 / 固定碰撞点）；工作区用于循环预览与裁剪合成。</p>`,
        footer: `<button type="button" class="btn ghost" data-close>取消</button><div class="right"><button type="button" class="btn primary" id="cmSetApply">确定</button></div>`,
        mount(box) {
          box.querySelector('#cmSetApply').onclick = () => {
            const name = box.querySelector('#cmSetName').value.trim().replace(/[|\r\n]/g, '·') || '未命名演出';
            const dur = Math.max(0.1, Math.min(600, Number(box.querySelector('#cmSetDur').value) || doc.n / doc.fps));
            const avoid = box.querySelector('#cmSetAvoid').value === '1';
            const inF = Math.max(0, Math.min(doc.n - 1, Math.round(Number(box.querySelector('#cmSetWaIn').value) || 0)));
            const outF = Math.max(inF + 1, Math.min(doc.n, Math.round(Number(box.querySelector('#cmSetWaOut').value) || doc.n)));
            D.close();
            if (ctx.onApplyCompSettings) {
              ctx.onApplyCompSettings({ name, frames: Math.round(dur * doc.fps), avoid, workArea: (inF === 0 && outF === doc.n) ? null : { in: inF, out: outF } });
            }
          };
        },
      });
    }

    function html() {
      return MENUS.map(([id, label]) => `<button type="button" class="cm-mb-btn" data-ae-menu="${id}" aria-haspopup="menu">${esc(label)}</button>`).join('');
    }

    function bind(bar) {
      if (!bar || bar.__mwAeMenuBound) return;
      bar.__mwAeMenuBound = true;
      bar.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-ae-menu]');
        if (!btn) return;
        e.preventDefault();
        e.stopPropagation();
        openMenu(btn);
      });
      bar.addEventListener('pointerenter', (e) => {
        const btn = e.target.closest('[data-ae-menu]');
        if (!btn || !openMenuId) return;
        if (!document.querySelector('#ctxRoot .ctx-menu')) { openMenuId = ''; return; }
        if (btn.dataset.aeMenu !== openMenuId) openMenu(btn);
      }, true);
    }

    return { html, bind, openCompSettings, buildEffectMenu, LABEL_SWATCHES };
  }

  MW.Features.Composer.createAeMenubar = createAeMenubar;
})();
