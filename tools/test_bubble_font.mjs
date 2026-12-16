/* 常驻气泡位置 + 媒体预览字体回归
 * 用法：node tools/test_bubble_font.mjs
 * 直接读真实源文件断言关键分支。
 */
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const frame = readFileSync(new URL('frontend/js/frame-layout.js', root), 'utf8');
const echo = readFileSync(new URL('frontend/js/echo-normal.js', root), 'utf8');
const stage = readFileSync(new URL('frontend/js/stage.js', root), 'utf8');
const core = readFileSync(new URL('frontend/js/core.js', root), 'utf8');

let pass = 0, fail = 0;
function ok(name, cond) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name); }
}

// ---- 1. 常驻气泡不参与自动避让 place()：位置由脚本固定 ----
const bubblesFn = frame.slice(frame.indexOf('function bubbles('), frame.indexOf('window.MW.FrameLayout'));
ok('常驻气泡不再参与 place() 自动避让',
  !/if\s*\(\s*b\.persistent\s*\|\|\s*!b\.image\s*\)\s*place\(/.test(bubblesFn));
ok('place 仅作用于非常驻气泡',
  /if\s*\([^)]*!b\.persistent[^)]*\)\s*place\(/.test(bubblesFn));
ok('常驻气泡不做贴顶让位(不改 x 坐标)',
  !/b\.x\s*=\s*x\s*;\s*break/.test(bubblesFn));

// ---- 2. Text 媒体预览必须应用 fontfile 自定义字体 ----
const previewFn = echo.slice(echo.indexOf('function previewContent('), echo.indexOf('function canvasHTML('));
const textBranch = previewFn.slice(previewFn.indexOf("['Text', 'RichText'"), previewFn.indexOf("if (ty === 'Bubble'"));
ok('Text 预览分支读取 fontfile 并生成字体族',
  /fontfile/.test(textBranch) && /fontFamily|font-family|fontfamily/i.test(textBranch));
ok('Text 预览分支不再写死 var(--font-ui)', !/var\(--font-ui\)/.test(textBranch));

// ---- 3. stage 暴露字体族工具供普通模式预览复用 ----
ok('MW.Stage 暴露 fontFamily 字体族工具', /MW\.Stage\s*=\s*\{[\s\S]*?fontFamily\s*:/.test(stage));

// ---- 4. asset-loaded 刷新列表包含 Text 类，字体加载后重绘预览 ----
const assetHandler = echo.slice(echo.indexOf("MW.on('asset-loaded'"), echo.indexOf("MW.on('compiled'"));
ok('asset-loaded 刷新包含 Text 媒体(字体加载后重绘)',
  /\[[^\]]*'Text'[^\]]*\]/.test(assetHandler));

// ---- 5. assetURL 支持字体扩展名(相对路径字体也能走素材通道) ----
ok('assetURL 识别 .otf/.ttf/.woff 字体扩展名',
  /otf\|ttf\|woff2\?/.test(core) || /otf\|ttf\|woff/.test(core));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
