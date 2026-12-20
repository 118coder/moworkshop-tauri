/* Layer: features/timeline
 * Responsibility: 素材箱 → 时间轴拖拽的纯逻辑：pick 规范化、剧本行生成、音效行内追加、默认时长与时长写回计划、拖拽事件解析。
 * Depends on: window.MW（仅读取 MW.S.ui.dragAsset 作为自定义 MIME 不可用时的回退；不查询 DOM 节点、不发网络请求）。
 * Exposes: MW.LibraryDrop = { ASSET_MIME, normalizePick, assetLabel, lineForPick, appendSfxToLine,
 *          defaultDurationFrames, durationWritePlan, isAssetDrag, readAssetDrag }
 *
 * lineForPick(pick, { fps, startFrame, lane, line }) 返回：
 *   支持直接生成行时：{ ok:true, kind, text, durationFrames, startFrame, lane, targetLine, requiresVideoDialog:false, requiresSfxTarget:false }
 *   sfx：{ ok:false, kind:'sfx', text:null, requiresSfxTarget:true, reason:'sfx-needs-dialogue-line', sfx:{ name, token } }
 *   video：{ ok:false, kind:'video', text:null, requiresVideoDialog:true, reason:'video-needs-dialog', video:{ preferred, name, path, seconds, atFrame } }
 *   非法/未知：{ ok:false, kind, text:null, reason }
 *   调用方只需检查 .text；video/sfx 按对应标记走 openAddVideo / appendSfxToLine。
 */
(function () {
  'use strict';
  const root = typeof window !== 'undefined' ? window : globalThis;
  const MW = (root.MW = root.MW || {});
  const ASSET_MIME = 'application/x-mw-asset';
  const KINDS = new Set(['bg', 'bgm', 'sfx', 'bubble', 'cast', 'video']);
  const KIND_LABEL = { bg: '背景', cast: '角色', bgm: 'BGM', sfx: '音效', bubble: '气泡', video: '视频' };
  const DEFAULT_SECONDS = 3;
  const MAX_FRAMES = 2160000;
  const DIALOG_RE = /^(\[[^\]]+\](?:<[^>]*>)?:)([\s\S]*?)((?:<[^>]+>)*(?:\{[^{}]*\})*)$/;

  function text(v) {
    return typeof v === 'string' ? v.trim() : '';
  }

  function baseName(path) {
    const s = text(path).replace(/[\\/]+$/, '');
    if (!s) return '';
    const part = s.split(/[\\/]/).pop() || '';
    return part.replace(/^['"]|['"]$/g, '');
  }

  function readRaw(raw) {
    if (raw == null) return { error: 'missing-pick' };
    let src = raw;
    if (typeof src === 'string') {
      const s = src.trim();
      if (!s) return { error: 'missing-pick' };
      try {
        src = JSON.parse(s);
      } catch (_) {
        return { error: 'invalid-pick' };
      }
    }
    if (!src || typeof src !== 'object' || Array.isArray(src)) return { error: 'invalid-pick' };
    const kind = text(src.kind || src.type).toLowerCase();
    if (!kind) return { error: 'missing-kind' };
    if (!KINDS.has(kind)) return { error: 'unknown-kind', kind };
    return { src, kind };
  }

  /** 把拖拽/选中来源的原始 pick 规整为统一结构；非法或未知类型返回 null。 */
  function normalizePick(raw) {
    const got = readRaw(raw);
    if (got.error) return null;
    const { src, kind } = got;
    if (kind === 'video') {
      const path = text(src.path);
      const name = text(src.name) || baseName(path);
      if (!name && !path) return null;
      return { kind, name: name || baseName(path), path: path || name };
    }
    const name = text(src.name);
    if (!name) return null;
    if (kind === 'cast') {
      return {
        kind,
        name,
        subtype: text(src.subtype) || 'default',
        animation: text(src.animation),
      };
    }
    return { kind, name };
  }

  /** 用户可读标签，如「背景：bg_street」「视频：短片.mp4」。 */
  function assetLabel(pick) {
    const p = normalizePick(pick);
    if (!p) return '';
    const type = KIND_LABEL[p.kind] || '素材';
    const name = p.kind === 'video' ? (p.name || baseName(p.path)) : p.name;
    return name ? `${type}：${name}` : type;
  }

  function cleanSoundName(name) {
    return text(name).replace(/^(['"])([\s\S]*)\1$/, '$2');
  }

  /**
   * 在台词行尾追加 `{音效}` 或 `{音效;延迟帧}`，保留原行文本、富文本标记、尾部演出标签和已有音效框。
   * 同一个音效同一延迟已存在时原样返回（幂等）；空行/非台词/非法名字返回 null。
   */
  function appendSfxToLine(raw, sfxName, delay) {
    const line = typeof raw === 'string' ? raw : '';
    const name = text(sfxName);
    if (!line.trim() || !name || /[{};\r\n]/.test(name)) return null;
    if (/[\r\n]/.test(line)) return null;
    const ws = line.match(/\s*$/)[0];
    const body = line.slice(0, line.length - ws.length);
    const m = body.match(DIALOG_RE);
    if (!m) return null;
    const suffix = m[3] || '';
    const d = Math.max(0, Math.round(Number(delay) || 0));
    const want = cleanSoundName(name);
    const re = /\{([^{}]*)\}/g;
    let hit;
    while ((hit = re.exec(suffix))) {
      const parts = String(hit[1]).split(';');
      const boxName = cleanSoundName(parts[0] || '');
      const boxDelay = Math.max(0, Math.round(Number(parts[1]) || 0));
      if (boxName === want && boxDelay === d) return line;
    }
    return body + `{${name}${d > 0 ? ';' + d : ''}}` + ws;
  }

  /** 默认片段时长：3 秒，按项目帧率取整（30fps → 90 帧；非法帧率回退 30）。 */
  function defaultDurationFrames(fps) {
    const rate = Number(fps);
    const safe = Number.isFinite(rate) && rate > 0 ? rate : 30;
    return Math.max(1, Math.round(safe * DEFAULT_SECONDS));
  }

  /**
   * 根据素材生成要插入/更新的剧本行文本及元信息；纯同步，不读写文档、不发请求。
   * opts.fps 只影响 durationFrames；opts.startFrame / lane / line 原样带入结果供时间轴落位。
   */
  function lineForPick(pick, opts) {
    const options = opts && typeof opts === 'object' ? opts : {};
    const got = readRaw(pick);
    if (got.error) {
      return {
        ok: false, kind: got.kind || '', text: null, reason: got.error,
        requiresVideoDialog: false, requiresSfxTarget: false,
      };
    }
    const p = normalizePick(got.src);
    if (!p) {
      return {
        ok: false,
        kind: got.kind || '',
        text: null,
        reason: got.kind === 'video' ? 'missing-path' : 'missing-name',
        requiresVideoDialog: false,
        requiresSfxTarget: false,
      };
    }
    const startNum = Number(options.startFrame);
    const startFrame = options.startFrame != null && Number.isFinite(startNum) ? Math.max(0, Math.round(startNum)) : null;
    const base = {
      ok: true,
      kind: p.kind,
      text: null,
      reason: '',
      requiresVideoDialog: false,
      requiresSfxTarget: false,
      durationFrames: defaultDurationFrames(options.fps),
      startFrame,
      lane: text(options.lane) || null,
      targetLine: options.line != null ? options.line : null,
    };

    if (p.kind === 'sfx') {
      return {
        ...base,
        ok: false,
        text: null,
        reason: 'sfx-needs-dialogue-line',
        requiresSfxTarget: true,
        sfx: { name: p.name, token: `{${p.name}}` },
      };
    }
    if (p.kind === 'video') {
      return {
        ...base,
        ok: false,
        text: null,
        reason: 'video-needs-dialog',
        requiresVideoDialog: true,
        video: {
          preferred: 'video.bg',
          name: p.name,
          path: p.path,
          seconds: DEFAULT_SECONDS,
          atFrame: startFrame,
        },
      };
    }
    let lineText = null;
    if (p.kind === 'bg') lineText = `<background>:${p.name}`;
    else if (p.kind === 'bubble') lineText = `<bubble>:${p.name}`;
    else if (p.kind === 'bgm') lineText = `<BGM>:${p.name}`;
    else if (p.kind === 'cast') lineText = `<animation>:${p.animation || p.name}`;
    if (!lineText) return { ...base, ok: false, reason: 'unsupported-kind' };
    return {
      ...base,
      text: lineText,
      ...(p.kind === 'cast' ? { animation: p.animation || p.name } : {}),
    };
  }

  /**
   * 时长写回计划（纯声明式，不操作 DOM/不写稿）：
   *   - video：时长写在 <fx:video.*> 行的 time=(0,帧数) 里（scriptEdit.param = 'dur'）。
   *   - cast / bubble：放置行可用覆盖层 duration，或前一行 <at>:hold；两者内核都认（hold 优先）。
   *   - bg / bgm：指令行默认占 0 帧，视觉/听觉持续到下一次切换；要固定时长需有切点/转场（requiresSceneCut）。
   *   - sfx：附着在台词尾部 {name}，时长由音频决定，不写时长元数据。
   * line 建议传目标行号（number）；也接受原始行文本（rawLine）以便调用方自行改写 dur=。
   */
  function durationWritePlan(pick, line, frames) {
    const got = readRaw(pick);
    const lineRef = line != null ? line : null;
    if (got.error) {
      return { ok: false, kind: got.kind || '', line: lineRef, frames: 0, mode: 'none', reason: got.error };
    }
    const p = normalizePick(got.src);
    if (!p) return { ok: false, kind: got.kind || '', line: lineRef, frames: 0, mode: 'none', reason: 'invalid-pick' };
    const n = Math.round(Number(frames));
    if (!Number.isFinite(n) || n < 1) {
      return { ok: false, kind: p.kind, line: lineRef, frames: 0, mode: 'none', reason: 'invalid-frames' };
    }
    const f = Math.min(MAX_FRAMES, n);
    const lineNo = typeof line === 'number' && Number.isFinite(line) ? line : null;
    const base = {
      ok: true,
      kind: p.kind,
      line: lineNo != null ? lineNo : lineRef,
      rawLine: typeof line === 'string' ? line : null,
      frames: f,
      mode: '',
      overridePatch: null,
      scriptEdit: null,
      atLine: null,
      requiresSceneCut: false,
      note: '',
    };
    if (p.kind === 'video') {
      return {
        ...base,
        mode: 'video-dur',
        scriptEdit: { param: 'dur', value: f, line: lineNo },
        note: '视频时长写进 <fx:video.*> 行的 time=(开始,结束)；可替换时间元组或追加 time=。',
      };
    }
    if (p.kind === 'cast' || p.kind === 'bubble') {
      return {
        ...base,
        mode: 'line-duration',
        overridePatch: { duration: f },
        atLine: `<at>:duration=${f}`,
        note: '立绘/气泡放置行本身占 1 帧，可用覆盖层 duration 或前一行 <at>:duration=时长 写时长（内核时长优先）。',
      };
    }
    if (p.kind === 'bg') {
      return {
        ...base,
        mode: 'scene-span',
        requiresSceneCut: true,
        note: '背景行默认占 0 帧，画面持续到下一次背景切换；固定时长需插入下一张背景/切点；带 <fx:trans.*> 转场或有时长的方法时可用前一行 <at>:duration=时长 或覆盖层 duration。',
      };
    }
    if (p.kind === 'bgm') {
      return {
        ...base,
        mode: 'scene-span',
        requiresSceneCut: true,
        note: '<BGM> 行占 0 帧，音乐持续到下一次 BGM 切换/停止；裁切需要移动或新增切换行。',
      };
    }
    if (p.kind === 'sfx') {
      return {
        ...base,
        mode: 'inline',
        note: '音效附着在台词行尾的 {name} 上，时长由音效素材决定，不写本条时长元数据。',
      };
    }
    return { ...base, ok: false, mode: 'none', reason: 'unsupported-kind' };
  }

  function activeDragAsset() {
    const mw = root.MW;
    return (mw && mw.S && mw.S.ui && mw.S.ui.dragAsset) || null;
  }

  /** 判断事件是否为素材箱拖拽（自定义 MIME 或 dragAsset 回退）。 */
  function isAssetDrag(e) {
    if (!e) return false;
    const dt = e.dataTransfer;
    const types = dt && dt.types ? Array.prototype.slice.call(dt.types) : [];
    if (types.indexOf(ASSET_MIME) >= 0) return true;
    if (types.indexOf('Files') >= 0) return false;
    if (dt && typeof dt.getData === 'function') {
      try {
        if (dt.getData(ASSET_MIME)) return true;
      } catch (_) {}
    }
    return !!activeDragAsset();
  }

  /** 安全读取拖拽素材：优先 application/x-mw-asset，读不到时回退 MW.S.ui.dragAsset。 */
  function readAssetDrag(e) {
    const dt = e && e.dataTransfer;
    if (dt && typeof dt.getData === 'function') {
      try {
        const raw = dt.getData(ASSET_MIME);
        if (raw) {
          const pick = normalizePick(raw);
          if (pick) return pick;
        }
      } catch (_) {}
      try {
        const plain = dt.getData('text/plain');
        if (plain && /^\s*\{/.test(plain)) {
          const pick = normalizePick(plain);
          if (pick) return pick;
        }
      } catch (_) {}
    }
    return normalizePick(activeDragAsset());
  }

  MW.LibraryDrop = {
    ASSET_MIME,
    normalizePick,
    assetLabel,
    lineForPick,
    appendSfxToLine,
    defaultDurationFrames,
    durationWritePlan,
    isAssetDrag,
    readAssetDrag,
  };
})();
