/* 摸工坊 · GPU 加速模式（默认全程开启）
 * 不只是拖拽：整个软件从首帧起就挂上 html[data-gpu="1"]，主要面板、各模式画布、滚动区与拖拽浮层
 * 全程走独立合成层，交给显卡合成，减少整页重绘。
 * 关闭（设置里手动关闭或只用于排障）时退回普通合成；不改变任何工程内容、坐标或导出结果。
 * 同时提供本机渲染器探测，供设置页显示当前状态（检测不到显卡时自动回退，不阻断使用）。 */
(function (MW) {
  'use strict';
  const KEY = 'mw.gpuMode';
  let on = true, renderer = '', vendor = '', software = false, probed = false;

  function read() {
    try { return localStorage.getItem(KEY) !== '0'; } catch (_) { return true; }
  }
  function probe() {
    if (probed) return;
    probed = true;
    try {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2') || c.getContext('webgl') || c.getContext('experimental-webgl');
      if (!gl) { software = true; return; }
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      if (ext) {
        vendor = String(gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) || '');
        renderer = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '');
      } else {
        vendor = String(gl.getParameter(gl.VENDOR) || '');
        renderer = String(gl.getParameter(gl.RENDERER) || '');
      }
      software = /swiftshader|basic render|llvmpipe|softpipe|software|microsoft basic|mesa offscreen/i.test(renderer);
      const lose = gl.getExtension('WEBGL_lose_context');
      if (lose) lose.loseContext();
    } catch (_) { software = true; }
  }
  function apply() {
    on = read();
    const v = on ? '1' : '0';
    document.documentElement.dataset.gpu = v;
    if (document.body) document.body.dataset.gpu = v;
  }
  function set(value) {
    try { localStorage.setItem(KEY, value ? '1' : '0'); } catch (_) {}
    apply();
    if (typeof MW.emit === 'function') MW.emit('gpu', on);
    return on;
  }
  apply();
  MW.GPU = {
    defaultOn: true,
    get on() { return on; },
    get available() { probe(); return !software; },
    get software() { probe(); return software; },
    get renderer() { probe(); return renderer; },
    get vendor() { probe(); return vendor; },
    apply, set, read, probe,
    toggle() { return set(!on); },
  };
})(window.MW);
