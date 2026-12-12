/* 摸工坊 · 皮肤登记表（自动生成，不要手改）
   生成命令：python tools/ui_skin/skin_registry.py
   加新皮肤 = 在 frontend/skins/ 下放一个文件夹（skin.json + tokens.css + skin.css），再跑一次上面的命令。
   注意：index.html 里 <link data-skin> 必须排在本脚本前面——本脚本靠改那条链接的地址来换皮肤，
   排反了的话脚本执行时链接还没被解析到，启动时就不会换皮肤（skin_registry.py --check 会查）。 */
window.MOW_SKINS = {
  default: "lucian",
  skins: [
    { id: "ink", name: "墨青", accent: "#0D6E77", schemes: ["light", "dark"], enhance: false, desc: "冷灰纸底 + 青瓷强调色，小圆角、扁平硬朗。只填 token、不带任何控件样式和脚本，用来验证「换整套 UI 只改一张表」。", entry: "skin.css", preview: {"app": "#eceff0", "surface": "#ffffff", "accent": "#0d6e77", "ink": "#14252b"} },
    { id: "lucian", name: "Lucian 原味", accent: "#6A57F2", schemes: ["light", "dark"], enhance: true, desc: "暖灰纸感底色 + 紫罗兰强调色，控件带果冻滑动、弹性回弹等微动效。亮 / 暗双色。", entry: "skin.css", preview: {"app": "#F4F2EE", "surface": "#FFFFFF", "accent": "#6A57F2", "ink": "#16151B"} },
    { id: "pop", name: "波普贴纸", accent: "#0A6FD0", schemes: ["light", "dark"], enhance: false, desc: "示例皮肤：演示「整套形态大改」怎么做。亮蓝 + 明黄，粗描边、硬投影的贴纸感、歪斜标签、网点底纹——不动一行应用代码。", entry: "skin.css", preview: {"app": "#e8f2ff", "surface": "#ffffff", "accent": "#0a6fd0", "ink": "#10233f"} }
  ]
};

/* 启动引导：在首帧画出来之前，把皮肤和明暗挂到 <html> 上，并把皮肤样式表指到对应文件夹。
   优先级：网址参数 ?skin= &theme=  >  上次的选择  >  默认皮肤 / 跟随系统 */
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
  var pref = (q && q.get('theme')) || saved('mw.theme') || 'auto';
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
