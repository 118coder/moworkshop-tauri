/* 摸工坊 · 皮肤登记表（自动生成，不要手改）
   生成命令：python tools/ui_skin/skin_registry.py
   加新皮肤 = 在 frontend/skins/ 下放一个文件夹（skin.json + tokens.css + skin.css），再跑一次上面的命令。
   注意：index.html 里 <link data-skin> 必须排在本脚本前面——本脚本靠改那条链接的地址来换皮肤，
   排反了的话脚本执行时链接还没被解析到，启动时就不会换皮肤（skin_registry.py --check 会查）。 */
window.MOW_SKINS = {
  default: "echo",
  skins: [
    { id: "echo", name: "回声工坊 · RplGen 风格", accent: "#158cba", schemes: ["light", "dark"], enhance: false, desc: "按回声工坊（RplGen Studio）源码里的主题色、媒体标签色、脚本语义色和 ttkbootstrap 控件习惯做的外观：浅灰容器 + 白底输入框、蓝色主操作、深灰导航栏带蓝色选中竖条、实心色块标签。界面字体为思源黑体。", entry: "skin.css", preview: {"app": "#f0f0f0", "surface": "#f0f0f0", "accent": "#158cba", "ink": "#555555"} },
    { id: "macos", name: "macOS · 桌面质感", accent: "#0064d2", schemes: ["light", "dark"], enhance: false, desc: "仿 macOS Sequoia / Final Cut Pro 桌面级界面风格：毛玻璃半透明顶栏、Finder 质感侧栏、系统强调蓝、大圆角胶囊分段控件与发丝分割线，提供浅色与深空灰双主题。", entry: "skin.css", preview: {"app": "#f2f2f6", "surface": "#ffffff", "accent": "#0064d2", "ink": "#1d1d1f"} },
    { id: "studio", name: "剪辑台 · PR/AE 风格", accent: "#1473e6", schemes: ["light", "dark"], enhance: true, desc: "对标 Premiere Pro / After Effects 的工作台外观：黑色分隔线、实心灰按钮、近乎方角、无多余阴影。面向专业、AVG 与演出台，普通模式只换视觉。", entry: "skin.css", preview: {"app": "#d4d4d4", "surface": "#e9e9e9", "accent": "#1473e6", "ink": "#1f1f1f"} }
  ]
};

/* 启动引导：在首帧画出来之前，把皮肤和明暗挂到 <html> 上，并把皮肤样式表指到对应文件夹。
   优先级：网址参数 ?skin= &theme=  >  上次的选择  >  默认皮肤 / 深色 */
(function () {
  var reg = window.MOW_SKINS;
  if (!reg) return;
  var q;
  try { q = new URLSearchParams(location.search); } catch (e) { q = null; }
  function saved(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  var byId = {};
  (reg.skins || []).forEach(function (s) { byId[s.id] = s; });
  var id = (q && q.get('skin')) || saved('mw.skin') || reg.default;
  if (!byId[id]) id = reg.default;
  var pref = (q && q.get('theme')) || saved('mw.theme') || 'dark';
  if (pref !== 'auto' && pref !== 'light' && pref !== 'dark') pref = 'auto';
  var schemes = (byId[id] && byId[id].schemes) || ['light'];
  var resolved = pref === 'auto'
    ? (window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    : pref;
  if (schemes.indexOf(resolved) < 0) resolved = schemes[0];
  var root = document.documentElement;
  root.setAttribute('data-skin', id);
  root.setAttribute('data-theme', resolved);
  root.setAttribute('data-theme-pref', pref);
  var link = document.querySelector('link[data-skin]');
  if (link) link.setAttribute('href', 'skins/' + id + '/' + ((byId[id] && byId[id].entry) || 'skin.css'));
  else console.error('[skin] 没找到 <link data-skin>：index.html 里它必须排在 skins/index.js 的前面，否则启动时不会换皮肤');
  window.__MOW_SKIN_BOOT__ = { skin: id, pref: pref, resolved: resolved, fromUrl: !!(q && q.get('skin')) };
})();
