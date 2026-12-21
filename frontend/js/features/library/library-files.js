/* Layer: feature (library)
 * Responsibility: 专业素材库的文件规则（纯逻辑）：每个文件夹收哪类文件、按扩展名判断类型并给出中文提示、
 *                 拖入后生成媒体定义、判断素材文件是不是工程自己管得到的（决定改名 / 删除要不要动磁盘）。
 * Depends on: window.MW.MediaCodec（官方媒体默认值与序列化）；不碰 DOM 和工程状态。
 * Exposes: MW.Features.Library = { EXT, KIND_NAME, extOf, kindOfName, folderRule, checkFiles, previewCheck, dragKinds,
 *           fileStem, uniqueName, makeMediaLine, isManagedPath, renameCheck }
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Library = MW.Features.Library || {};

  const EXT = Object.freeze({
    image: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'],
    audio: ['mp3', 'wav', 'flac', 'ogg', 'm4a', 'm4b', 'aac', 'opus', 'wma', 'aiff', 'aif'],
    font: ['ttf', 'otf'],
    video: ['mp4', 'm4v', 'webm', 'mov', 'mkv'],
  });
  const KIND_NAME = Object.freeze({ image: '图片', audio: '音频', font: '字体', video: '视频', other: '这种类型', unknown: '没有扩展名的文件' });
  const MAX_BYTES = 256 * 1024 * 1024;      // 与服务端上传上限一致

  function extOf(name) {
    const base = String(name || '').replace(/\\/g, '/').split('/').pop() || '';
    const i = base.lastIndexOf('.');
    return i > 0 ? base.slice(i + 1).toLowerCase() : '';
  }
  /** 文件类型：image / audio / font / video；有扩展名但不认识是 other，没有扩展名是 unknown */
  function kindOfName(name) {
    const ext = extOf(name);
    for (const kind of Object.keys(EXT)) if (EXT[kind].includes(ext)) return kind;
    return ext ? 'other' : 'unknown';
  }

  /**
   * 素材库每个文件夹收什么。tab = 素材库页签（cast / scene / audio / style / video / layers）；
   * sub 只对音频有意义：bgm = 背景音乐，sfx = 音效，不传按音效算。
   */
  function folderRule(tab, sub) {
    const rule = (label, noun, accept, kinds, acceptText) => ({ ok: true, label, noun, accept, kinds, acceptText });
    if (tab === 'cast') return rule('角色立绘', '立绘', ['image'], { image: 'Animation' }, '图片（png / jpg / webp / gif）');
    if (tab === 'scene') return rule('场景', '背景图', ['image'], { image: 'Background' }, '图片（png / jpg / webp / gif）');
    if (tab === 'audio') {
      const bgm = sub === 'bgm';
      return rule(bgm ? '音频素材 · 背景音乐' : sub === 'sfx' ? '音频素材 · 音效' : '音频素材', '音频', ['audio'], { audio: bgm ? 'BGM' : 'Audio' },
        '音频（mp3 / wav / ogg / flac / m4a …）');
    }
    if (tab === 'style') return rule('风格', '风格（气泡图片 / 字体）', ['image', 'font'], { image: 'Bubble', font: 'Text' }, '气泡图片（png / jpg / webp）或字体（ttf / otf）');
    // 视频走视频库自己的上传口（`video: true`），不新建媒体定义
    if (tab === 'video') return { ...rule('视频', '视频', ['video'], {}, '视频（mp4 / webm / mov / mkv）'), video: true };
    if (tab === 'layers') return { ok: false, message: '「图层」显示的是当前画面的图层，不是素材文件夹，不接收文件' };
    return { ok: false, message: '请先在素材库打开要导入的文件夹（角色立绘 / 场景 / 音频素材…）再拖入文件' };
  }

  /**
   * 一批文件按文件夹规则分拣。files: [{ name, size?, kind? }]。
   * 返回 { accepted: [{ name, kind }], rejected: [{ name, kind, why }], message }；
   * message 是给用户看的拒收说明（「音频素材」是音频文件夹，不接收图片…），没有拒收就是空串。
   */
  function checkFiles(rule, files) {
    const accepted = [], rejected = [];
    for (const file of files || []) {
      const name = String((file && file.name) || '');
      const kind = (file && file.kind) || kindOfName(name);
      if (!rule.accept.includes(kind)) { rejected.push({ name, kind, why: KIND_NAME[kind] || '不支持的类型' }); continue; }
      if (Number(file.size) > MAX_BYTES) { rejected.push({ name, kind, why: '超过 256 MB' }); continue; }
      accepted.push({ name, kind });
    }
    return { accepted, rejected, message: rejected.length ? refusal(rule, rejected, accepted.length) : '' };
  }

  function refusal(rule, rejected, acceptedCount) {
    const kinds = [...new Set(rejected.map((r) => `「${r.why}」`))].join('、');
    const names = rejected.slice(0, 3).map((r) => r.name).join('、') + (rejected.length > 3 ? ` 等 ${rejected.length} 个` : '');
    return `「${rule.label}」是${rule.noun}文件夹，不接收${kinds}：${names}。这里可以放：${rule.acceptText}${acceptedCount ? `（其余 ${acceptedCount} 个已导入）` : ''}`;
  }

  /**
   * 拖着文件悬停时的预判：这时只知道每个文件的 MIME 大类（image / audio / font / video / other），不知道文件名。
   * kinds 全都收 → ok；有收不了的被拖进来 → ok=false 并列出被拒的大类，好让提示提前变红。
   */
  function previewCheck(rule, kinds) {
    const list = [...new Set(kinds || [])];
    const rejected = list.filter((k) => !rule.accept.includes(k));
    return { ok: !!rule.ok && list.length > 0 && rejected.length === 0, rejected, unknown: list.length === 0 };
  }

  /** dataTransfer.items 里的 MIME → 文件大类 */
  function dragKinds(dt) {
    const out = [];
    for (const it of (dt && dt.items) || []) {
      if (!it || it.kind !== 'file') continue;
      const t = String(it.type || '').toLowerCase();
      out.push(t.startsWith('image/') ? 'image' : t.startsWith('audio/') ? 'audio' : t.startsWith('video/') ? 'video'
        : /font|ttf|otf|woff/.test(t) ? 'font' : 'other');
    }
    return out;
  }

  /** 文件名 → 素材名：去掉扩展名，只留字母数字 / 中文 / 连字符；数字开头补下划线 */
  function fileStem(path) {
    const base = String(path || '').replace(/\\/g, '/').split('/').pop() || '';
    const stem = base.replace(/\.[a-z0-9]+$/i, '') || '素材';
    const safe = stem.replace(/[^\w\u4e00-\u9fff-]+/g, '_').replace(/^_+|_+$/g, '') || '素材';
    return /^\d/.test(safe) ? '_' + safe : safe;
  }
  function uniqueName(base, taken) {
    const used = new Set(taken || []);
    let name = base, n = 2;
    const dot = name.lastIndexOf('.');
    const head = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : '';
    while (used.has(name)) name = `${head}_${n++}${ext}`;
    return name;
  }

  /** 按官方默认值生成一条媒体定义（与普通模式新建素材同一种写法）；type 不在默认表里返回 null */
  function makeMediaLine(codec, type, wantedName, filepath) {
    const defs = codec && codec.MEDIA_DEFAULTS ? codec.MEDIA_DEFAULTS[type] : null;
    if (!defs) return null;
    const name = wantedName;
    const pairs = defs.map(([k, v]) => {
      let val = Array.isArray(v) ? JSON.parse(JSON.stringify(v)) : v;
      if ((k === 'filepath' || k === 'fontfile') && filepath != null) val = filepath;
      return [k, val];
    });
    return { name, text: `${name} = ${type}(${pairs.map(([k, v]) => `${k}=${codec.ser(v)}`).join(',')})` };
  }

  const norm = (s) => String(s || '').replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  const under = (p, dir) => { const d = norm(dir); return !!d && (p === d || p.startsWith(d + '/')); };
  /**
   * 这个素材文件是不是「工程自己管得到的」：工程目录里的（`@/…` 或绝对路径落在工程目录内）
   * 或上传进应用素材库（projectsDir/.moworkshop/media）的。只有这些在改名 / 删除时才动磁盘。
   */
  function isManagedPath(path, ctx) {
    const p = norm(path);
    if (!p || /^(?:https?:|data:|blob:|@video\/|@texture\/|@builtin\/)/i.test(String(path || '').trim())) return false;
    if (p.startsWith('@/')) return true;
    const c = ctx || {};
    return under(p, c.projectsDir ? `${c.projectsDir}/.moworkshop/media` : '') || under(p, c.projectRoot || '');
  }

  /** 素材改名前的检查：返回 { ok } 或 { ok:false, message } */
  function renameCheck(oldName, newName, takenNames) {
    const name = String(newName == null ? '' : newName).trim();
    if (!name) return { ok: false, message: '名字不能为空' };
    if (/[=\r\n]/.test(name)) return { ok: false, message: '名字里不能有等号或换行' };
    if (name === oldName) return { ok: false, message: '名字没变', same: true };
    if ((takenNames || []).includes(name)) return { ok: false, message: `已经有叫「${name}」的素材了` };
    return { ok: true, name };
  }

  /**
   * 素材文件改名后，只把媒体定义里“恰好等于旧路径”的路径参数换掉。
   * 不做全文替换：同名子串、正文文本和其他资源不会被误改。返回 { text, changed }。
   */
  function replaceMediaPathExact(mediaText, oldPath, newPath) {
    const text = String(mediaText == null ? '' : mediaText);
    const codec = MW.MediaCodec;
    if (!codec || !oldPath || !newPath || oldPath === newPath || !text) return { text, changed: 0 };
    const norm = (s) => String(s == null ? '' : s).trim().replace(/\\/g, '/').toLowerCase();
    const target = norm(oldPath);
    const pathKeys = new Set(['filepath', 'fontfile', 'eyepath', 'mouthpath', 'fg_path', 'bg_path', 'sub_icon']);
    const lines = text.split('\n');
    let changed = 0;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const m = line.match(/^([^=]+?)\s*=\s*([A-Za-z_]\w*)\s*\((.*)\)\s*$/);
      if (!m) continue;
      const open = line.indexOf('(');
      if (open < 0) continue;
      const bodyStart = open + 1, bodyEnd = line.lastIndexOf(')');
      if (bodyEnd < bodyStart) continue;
      const args = codec.mediaArgs(line.slice(bodyStart, bodyEnd), m[2]);
      const edits = [];
      for (const arg of args) {
        if (!arg.key || !pathKeys.has(arg.key)) continue;
        const val = codec.parseVal(arg.raw);
        let next = null, hit = false;
        if (typeof val === 'string' && norm(val) === target) { next = newPath; hit = true; }
        else if (Array.isArray(val) && val.some((x) => typeof x === 'string' && norm(x) === target)) {
          next = val.map((x) => (typeof x === 'string' && norm(x) === target ? newPath : x));
          hit = true;
        }
        if (hit) edits.push({ start: bodyStart + arg.start, end: bodyStart + arg.end, text: codec.ser(next) });
      }
      if (!edits.length) continue;
      edits.sort((a, b) => b.start - a.start);
      let out = line;
      for (const e of edits) out = out.slice(0, e.start) + e.text + out.slice(e.end);
      lines[i] = out;
      changed++;
    }
    return { text: lines.join('\n'), changed };
  }

  MW.Features.Library = {
    EXT, KIND_NAME, MAX_BYTES, extOf, kindOfName, folderRule, checkFiles, previewCheck, dragKinds, fileStem, uniqueName,
    makeMediaLine, isManagedPath, renameCheck, replaceMediaPathExact,
  };
})();
