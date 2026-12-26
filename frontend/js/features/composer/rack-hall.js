/* Layer: feature (composer)
 * Responsibility: 首页模板大厅的系统交互模板卡片：按模式生成极简舞台站位线框图
 *                 （主位/座位剪影/中线），悬停 400ms 后用 CSS 播放交替/弱化微动画。
 * Depends on: 无（纯 HTML 生成）
 * Exposes: MW.Features.Composer.RackHall = { wireframeHTML, templateCardHTML, groupLabel }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Composer = MW.Features.Composer || {};

  const GROUP_LABEL = {
    interactive: '互动规则', sound: '声音规则', cinema: '画面规则', system: '系统规则',
    fx: '画面规则', camera: '镜头规则', perf: '演出规则',
    lens: '画面滤镜', mood: '氛围规则', particle: '粒子天气',
  };

  function groupLabel(group) { return GROUP_LABEL[group] || group || '规则模板'; }

  function seatWire(panel) {
    const p = panel.preview || {};
    const host = !!p.host;
    const n = Math.max(2, Math.min(10, host ? 2 : (p.seats || 2)));
    const seats = [];
    for (let i = 0; i < n; i++) {
      const t = n <= 1 ? 0.5 : i / (n - 1);
      const x = 18 + t * 64;
      // 多人阵型轻微错落，避免 8-10 个剪影完全排成一条直线
      const arc = n > 4 ? -6 * (1 - Math.pow(2 * t - 1, 2)) : 0;
      seats.push(`<i class="cr-wire-seat${i === 0 ? ' is-lead' : ''}" style="--x:${x.toFixed(1)}%;--y:${(68 + arc).toFixed(1)}%;--i:${i};--d:${(i * 0.08).toFixed(2)}s"></i>`);
    }
    return `<div class="cr-wire cr-wire-stage" data-wire="seats" data-count="${n}" data-host="${host ? 1 : 0}" aria-hidden="true">
      <span class="cr-wire-floor"></span><span class="cr-wire-mid"></span><span class="cr-wire-spot"></span>
      ${seats.join('')}
      <b class="cr-wire-tag">${host ? '主角' : (n === 2 ? '双席' : n + ' 人')}</b>
    </div>`;
  }

  function effectWire(panel) {
    const group = panel.group || '';
    if (group === 'sound') {
      const bars = Array.from({ length: 11 }, (_, i) => `<i style="--h:${22 + ((i * 37) % 62)}%;--i:${i}"></i>`).join('');
      return `<div class="cr-wire cr-wire-wave" data-wire="wave" aria-hidden="true">${bars}<b class="cr-wire-tag">声音</b></div>`;
    }
    if (group === 'cinema' || group === 'fx' || group === 'camera' || group === 'lens' || group === 'mood' || group === 'particle') {
      const tagMap = { camera: '镜头', lens: '滤镜', mood: '氛围', particle: '粒子' };
      return `<div class="cr-wire cr-wire-film" data-wire="film" aria-hidden="true"><i></i><i></i><i></i><b class="cr-wire-tag">${tagMap[group] || '画面'}</b></div>`;
    }
    const rows = Array.from({ length: 4 }, (_, i) => `<i style="--w:${30 + i * 13}%;--i:${i}"><b></b></i>`).join('');
    return `<div class="cr-wire cr-wire-sliders" data-wire="sliders" aria-hidden="true">${rows}<b class="cr-wire-tag">规则</b></div>`;
  }

  function wireframeHTML(panel) {
    const p = panel && panel.preview;
    return p && (p.seats || p.host) ? seatWire(panel) : effectWire(panel || {});
  }

  function templateCardHTML(panel, opts = {}) {
    if (!panel) return '';
    const esc = opts.esc || ((s) => String(s == null ? '' : s));
    const nParams = (panel.params || []).length;
    const doc = String(panel.doc || '').slice(0, 72);
    const active = opts.active ? ' active' : '';
    return `<button type="button" class="cr-sys-template${active}" data-cm="sysTemplate:${esc(panel.id)}" data-group="${esc(panel.group || '')}" title="${esc(panel.doc || panel.name)}" aria-label="${esc(panel.name)}：${esc(groupLabel(panel.group))}">
      ${wireframeHTML(panel)}
      <span class="cr-sys-template-meta"><strong>${esc(panel.name)}</strong><small>${esc(groupLabel(panel.group))}${nParams ? ' · ' + nParams + ' 项参数' : ''}</small></span>
    </button>`;
  }

  MW.Features.Composer.RackHall = Object.freeze({ wireframeHTML, templateCardHTML, groupLabel });
})();
