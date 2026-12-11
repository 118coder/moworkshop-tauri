// 从 echo-normal.js 中提取真实的 MEDIA_DEFAULTS 与 ser()，生成每种类型的"新建素材行"。
// 目的：验证前端「新建素材」产出的文本能否被原版 Python 直接解析。
const fs = require('fs');
const path = 'E:/网页小工具/摸工坊/frontend/js/echo-normal.js';
const src = fs.readFileSync(path, 'utf8');

function extractBlock(startMarker, openCh) {
  const i = src.indexOf(startMarker);
  if (i < 0) throw new Error('not found: ' + startMarker);
  let j = src.indexOf(openCh, i);
  let depth = 0, inStr = null;
  for (let k = j; k < src.length; k++) {
    const ch = src[k];
    if (inStr) {
      if (ch === '\\') { k++; continue; }
      if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === "'" || ch === '"') { inStr = ch; continue; }
    if (ch === '{' || ch === '[' || ch === '(') depth++;
    else if (ch === '}' || ch === ']' || ch === ')') {
      depth--;
      if (depth === 0) return src.slice(i, k + 1);
    }
  }
  throw new Error('unbalanced: ' + startMarker);
}

function extractByIndent(startMarker) {
  const i = src.indexOf(startMarker);
  if (i < 0) throw new Error('not found: ' + startMarker);
  const end = src.indexOf('\n  }\n', i);   // 二级缩进的函数闭合
  if (end < 0) throw new Error('no close for ' + startMarker);
  return src.slice(i, end + 4);
}

const defsSrc = extractBlock('const MEDIA_DEFAULTS = {', '{');

// 断言前端 ser() 的关键规则确实是我们理解的那样（防止"模拟偏离真实"）
const MUST = [
  "if (typeof v === 'boolean') return v ? 'True' : 'False';",
  "if (s.charAt(0) === '$') return s.slice(1);",
  "return nums ? '(' + v.map(ser).join(',') + ')' : '[' + v.map(ser).join(',') + ']';",
];
for (const m of MUST) {
  if (!src.includes(m)) throw new Error('前端 ser() 规则与本脚本不一致: ' + m);
}

// 按前端 ser() 的同一规则实现（已由上面的断言锁定）
function ser(v) {
  if (v === null || v === undefined) return 'None';
  if (Array.isArray(v)) {
    const nums = v.length > 0 && v.every((x) => typeof x === 'number');
    return nums ? '(' + v.map(ser).join(',') + ')' : '[' + v.map(ser).join(',') + ']';
  }
  if (typeof v === 'boolean') return v ? 'True' : 'False';
  if (typeof v === 'number') return String(Math.round(v * 1000) / 1000);
  const s = String(v);
  if (s.charAt(0) === '$') return s.slice(1);
  if (s === 'NA') return "'NA'";
  return "'" + s.replace(/'/g, "\\'") + "'";
}

// 只求值 MEDIA_DEFAULTS 片段（不依赖 MW/DOM）
const sandbox = new Function(defsSrc + '\nreturn MEDIA_DEFAULTS;')();
const MEDIA_DEFAULTS = sandbox;

const out = [];
for (const type of Object.keys(MEDIA_DEFAULTS)) {
  const defs = MEDIA_DEFAULTS[type];
  // 与 makeMediaLine 相同的分支：Pos/FreePos 用位置参数
  if (type === 'Pos' || type === 'FreePos') {
    const hit = defs.find(([k]) => k === 'pos');
    const pos = hit ? hit[1] : [100, 100];
    out.push({ type, text: '新建' + type + ' = ' + type + '(' + (Array.isArray(pos) ? pos.join(',') : pos) + ')' });
    continue;
  }
  const body = defs.map(([k, v]) => {
    let val = v;
    // 与 makeMediaLine 相同的兜底：空字符串路径替换为样例值，避免 '' 被原版拒绝
    if ((k === 'filepath' || k === 'fontfile') && (val === '' || val == null)) val = '@/' + type + '_sample.png';
    if (k === 'fg_path' || k === 'bg_path') val = val || '@/bg_sample.png';
    if (k === 'sub_Bubble' || k === 'Main_Text' || k === 'Header_Text') val = val == null ? null : val;
    return k + '=' + ser(val);
  }).join(',');
  out.push({ type, text: '新建' + type + ' = ' + type + '(' + body + ')' });
}

console.log(JSON.stringify(out, null, 1));
