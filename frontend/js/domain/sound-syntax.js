/* 声音指令的多语言语法层。
 * 工程里以中文简中写法保存/显示（与内核零帧规则、音效魔术执行层兼容）：
 *   <全局:节奏音=名字 每几轮播放一次节奏音=3 从第几句开始=3 模式=替换>
 *   <全局:节奏音=随机打字音(音效1,音效2,音效3) 每几轮播放一次节奏音=2 从第几句开始=1 模式=叠加>
 *   <全局:音效魔术=名字 强度=90 音高=0 回声=8 句数=5>
 *   <音效预设:名字=变声 强度=… 节奏音=节奏 每几轮播放一次节奏音=…>
 *   [角色]<节奏音=… 每几轮播放一次节奏音=3>:台词
 *   # 音效魔术:… / # 节奏音:…
 * 英文原生语法保持 every / first / mode 不变；
 * 繁中、日语、韩语按词表映射，显示后可以原样回译；旧的简写 每= / 首= 继续兼容读取。 */
(function (MW) {
  'use strict';
  const WORDS = {
    global:      { 'zh-CN': '全局',   'zh-TW': '全域',       ja: 'グローバル',       ko: '전역',         en: 'global' },
    soundmagic:  { 'zh-CN': '音效魔术', 'zh-TW': '音效魔術',   ja: 'サウンドマジック', ko: '사운드매직',   en: 'soundmagic' },
    beat:        { 'zh-CN': '节奏音', 'zh-TW': '節奏音',     ja: 'リズム音',         ko: '리듬음',       en: 'beat' },
    soundpreset: { 'zh-CN': '音效预设', 'zh-TW': '音效預設',   ja: 'サウンドプリセット', ko: '사운드프리셋', en: 'soundpreset' },
    off:         { 'zh-CN': '关闭',   'zh-TW': '關閉',       ja: 'オフ',             ko: '끄기',         en: 'off' },
    original:    { 'zh-CN': '原声',   'zh-TW': '原聲',       ja: '原音',             ko: '원음',         en: 'original' },
    mix:         { 'zh-CN': '强度',   'zh-TW': '強度',       ja: '強度',             ko: '강도',         en: 'mix' },
    pitch:       { 'zh-CN': '音高',   'zh-TW': '音高',       ja: 'ピッチ',           ko: '음높이',       en: 'pitch' },
    echo:        { 'zh-CN': '回声',   'zh-TW': '回聲',       ja: 'エコー',           ko: '에코',         en: 'echo' },
    count:       { 'zh-CN': '句数',   'zh-TW': '句數',       ja: '文数',             ko: '문장수',       en: 'count' },
    every:       { 'zh-CN': '每几轮播放一次节奏音', 'zh-TW': '每幾輪播放一次節奏音', ja: '何回ごとにリズム音を再生', ko: '몇주기마다리듬음재생', en: 'every' },
    first:       { 'zh-CN': '从第几句开始', 'zh-TW': '從第幾句開始', ja: '何句目から', ko: '몇번째문장부터', en: 'first' },
    gap:         { 'zh-CN': '间距',   'zh-TW': '間距',       ja: '音間隔',           ko: '간격',         en: 'gap' },
    tone:        { 'zh-CN': '音高',   'zh-TW': '音高',       ja: 'ピッチ',           ko: '음높이',       en: 'tone' },
    volume:      { 'zh-CN': '音量',   'zh-TW': '音量',       ja: '音量',             ko: '음량',         en: 'volume' },
    mode:        { 'zh-CN': '模式',   'zh-TW': '模式',       ja: 'モード',           ko: '모드',         en: 'mode' },
    replace:     { 'zh-CN': '替换',   'zh-TW': '替換',       ja: '置換',             ko: '교체',         en: 'replace' },
    overlay:     { 'zh-CN': '叠加',   'zh-TW': '疊加',       ja: '重ね',             ko: '겹치기',       en: 'overlay' },
    keep:        { 'zh-CN': '空白',   'zh-TW': '空白',       ja: '空白',             ko: '공백',         en: 'keep' },
    random_typing: { 'zh-CN': '随机打字音', 'zh-TW': '隨機打字音', ja: 'ランダムタイプ音', ko: '랜덤타자음', en: 'random' }
  };
  // 内置音效魔术预设、节奏音与组合预设：中文简中是工程内部真值，其余语言作为显示/输入别名。
  // 用户自定义预设名与音效库素材名不在表内，保持原样。
  const BUILTIN_PRESETS = {
    机器人: { en: 'robot', 'zh-TW': '機器人', ja: 'ロボット', ko: '로봇' },
    牛头人: { en: 'minotaur', 'zh-TW': '牛頭人', ja: 'ミノタウロス', ko: '미노타우로스' },
    空灵呼唤: { en: 'ethereal', 'zh-TW': '空靈呼喚', ja: 'エーテルコール', ko: '에테르콜' },
    五音不全: { en: 'offkey', 'zh-TW': '五音不全', ja: '音痴', ko: '음치' },
    小精灵: { en: 'pixie', 'zh-TW': '小精靈', ja: 'ピクシー', ko: '픽시' },
    旧电台: { en: 'oldradio', 'zh-TW': '舊電台', ja: '旧ラジオ', ko: '옛라디오' },
    深海: { en: 'deepsea', 'zh-TW': '深海', ja: '深海', ko: '심해' },
    双生: { en: 'twin', 'zh-TW': '雙生', ja: 'ツイン', ko: '쌍둥이' },
    星际通讯: { en: 'interstellar', 'zh-TW': '星際通訊', ja: '星間通信', ko: '성간통신' },
    山谷: { en: 'valley', 'zh-TW': '山谷', ja: '渓谷', ko: '계곡' },
    颤音: { en: 'vibrato', 'zh-TW': '顫音', ja: 'ビブラート', ko: '비브라토' }
  };
  const BUILTIN_BEATS = {
    森林语: { en: 'forest', 'zh-TW': '森林語', ja: '森の言葉', ko: '숲의말' },
    泡泡语: { en: 'bubble', 'zh-TW': '泡泡語', ja: '泡の言葉', ko: '거품말' },
    低声咕哝: { en: 'mutter', 'zh-TW': '低聲咕噥', ja: '低い呟き', ko: '낮은중얼' },
    哒哒哒: { en: 'clatter', 'zh-TW': '噠噠噠', ja: 'カタカタ', ko: '다다다' },
    木鱼: { en: 'woodfish', 'zh-TW': '木魚', ja: '木魚', ko: '목어' },
    机械键盘: { en: 'keyboard', 'zh-TW': '機械鍵盤', ja: 'メカニカルキーボード', ko: '기계키보드' },
    像素跳音: { en: 'pixel', 'zh-TW': '像素跳音', ja: 'ピクセル音', ko: '픽셀점프' },
    风铃: { en: 'chime', 'zh-TW': '風鈴', ja: '風鈴', ko: '풍경' },
    电报码: { en: 'morse', 'zh-TW': '電報碼', ja: 'モールス', ko: '모스부호' },
    水滴: { en: 'drop', 'zh-TW': '水滴', ja: '水滴', ko: '물방울' }
  };
  const BUILTIN_COMBOS = {
    林间精灵: { en: 'forest-spirit', 'zh-TW': '林間精靈', ja: '森の精霊', ko: '숲의정령' },
    深海来电: { en: 'deepsea-call', 'zh-TW': '深海來電', ja: '深海通話', ko: '심해전화' },
    像素电波: { en: 'pixel-wave', 'zh-TW': '像素電波', ja: 'ピクセル電波', ko: '픽셀전파' }
  };
  // 旧版简写继续作为输入别名读取，输出统一换成新的完整中文名/各语言映射。
  const KEY_ALIASES = {
    every: ['每', '何句ごと', '매'],
    first: ['首', '開始', '시작']
  };
  const LANGS = ['zh-CN', 'zh-TW', 'ja', 'ko', 'en'];
  const SM_KEYS = ['mix', 'pitch', 'echo', 'count'];
  const BEAT_KEYS = ['every', 'first', 'gap', 'tone', 'volume', 'mode', 'count'];
  const CANDIDATE = /音效魔术|节奏音|音效预设|音效魔術|節奏音|音效預設|サウンドマジック|サウンドプリセット|リズム音|사운드매직|사운드프리셋|리듬음|グローバル|전역|soundmagic|soundpreset|\bglobal\b|\bbeat\b/i;

  function normLang(lang) {
    const s = String(lang == null ? '' : lang).trim().toLowerCase();
    if (s === 'raw' || s === 'en' || s === 'english') return 'en';
    if (s === 'zh-tw' || s === 'zh_tw' || s === 'tw' || s === 'traditional') return 'zh-TW';
    if (s === 'ja' || s === 'jp' || s === 'japanese') return 'ja';
    if (s === 'ko' || s === 'kr' || s === 'korean') return 'ko';
    return 'zh-CN';
  }
  function word(canon, lang) { return WORDS[canon][normLang(lang)]; }
  function matchWord(token, candidates) {
    const raw = String(token == null ? '' : token).trim();
    if (!raw) return null;
    const low = raw.toLowerCase();
    for (const canon of candidates) {
      const row = WORDS[canon];
      for (const l of LANGS) {
        const w = row[l];
        if (l === 'en' ? low === w : raw === w) return canon;
      }
      for (const alias of KEY_ALIASES[canon] || []) {
        if (raw === alias || (alias === alias.toLowerCase() && low === alias)) return canon;
      }
    }
    return null;
  }
  // 按空白拆词；引号内可以含空格，`key="a b"` 视为同一个词。
  function tokenize(text) {
    const out = [];
    const s = String(text == null ? '' : text);
    let i = 0;
    while (i < s.length) {
      while (i < s.length && /\s/.test(s[i])) i++;
      if (i >= s.length) break;
      const start = i;
      let quote = '', paren = 0;
      while (i < s.length) {
        const ch = s[i];
        if (quote) {
          if (ch === '\\' && quote === '"') { i += 2; continue; }
          if (ch === quote) quote = '';
          i++; continue;
        }
        if (ch === '"' || ch === "'") { quote = ch; i++; continue; }
        if (ch === '(' || ch === '（') { paren++; i++; continue; }
        if (ch === ')' || ch === '）') { paren = Math.max(0, paren - 1); i++; continue; }
        if (/\s/.test(ch) && paren === 0) break;
        i++;
      }
      out.push(s.slice(start, i));
    }
    return out;
  }
  function splitEq(token) {
    const s = String(token == null ? '' : token);
    let quote = '';
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (quote) {
        if (ch === '\\' && quote === '"') { i++; continue; }
        if (ch === quote) quote = '';
        continue;
      }
      if (ch === '"' || ch === "'") { quote = ch; continue; }
      if (ch === '=' || ch === '＝') return { left: s.slice(0, i), right: s.slice(i + 1) };
    }
    return null;
  }
  function decodeToken(raw) {
    const s = String(raw == null ? '' : raw);
    if (s.length >= 2 && s[0] === '"' && s[s.length - 1] === '"') {
      try { return String(JSON.parse(s)); } catch { return s.slice(1, -1); }
    }
    if (s.length >= 2 && s[0] === "'" && s[s.length - 1] === "'") return s.slice(1, -1);
    return s;
  }
  function matchBuiltin(name, tables) {
    const text = String(name == null ? '' : name).trim();
    if (!text) return null;
    const low = text.toLowerCase();
    for (const table of tables) {
      for (const [zh, row] of Object.entries(table)) {
        if (text === zh) return { zh, row };
        for (const l of ['en', 'zh-TW', 'ja', 'ko']) {
          const w = row[l];
          if (!w) continue;
          if (l === 'en' ? low === w.toLowerCase() : text === w) return { zh, row };
        }
      }
    }
    return null;
  }
  function localizeBuiltin(hit, target) {
    return target === 'zh-CN' ? hit.zh : hit.row[target];
  }
  // 只翻译控制词、模式枚举与内置预设/节奏音名称；用户自定义名称原样保留。
  function translateValue(kind, rawVal, target) {
    const raw = String(rawVal == null ? '' : rawVal);
    if (!raw) return { text: raw, changed: false };
    const decoded = decodeToken(raw);
    if (kind === 'beat') {
      // 随机打字音(音效1,音效2…) / random(sound1,sound2…)：只翻译随机池关键字，池内素材名保持原样。
      const pm = /^([\p{L}_-]+)\s*[（(]([\s\S]*?)[）)]?$/u.exec(decoded);
      if (pm) {
        const canon = matchWord(pm[1], ['random_typing']);
        if (canon) {
          const items = pm[2].split(/[,，]/).map((part) => {
            const t = part.trim();
            return t ? decodeToken(t) : '';
          }).filter(Boolean).map((name) => {
            const hit = matchBuiltin(name, [BUILTIN_BEATS]);
            const out = hit ? localizeBuiltin(hit, target) : name;
            return /[\s,，]/.test(out) ? JSON.stringify(out) : out;
          });
          const closed = /[）)]\s*$/.test(decoded);
          const out = word(canon, target) + '(' + items.join(',') + (closed ? ')' : '');
          return { text: out, changed: out !== raw };
        }
      }
    }
    const candidates = kind === 'mode' ? ['replace', 'overlay', 'keep']
      : kind === 'soundmagic' ? ['off', 'original']
      : kind === 'beat' ? ['off'] : [];
    if (candidates.length) {
      const canon = matchWord(decoded, candidates);
      if (canon) {
        const out = word(canon, target);
        return { text: out, changed: out !== raw };
      }
    }
    if (kind === 'soundmagic') {
      const hit = matchBuiltin(decoded, [BUILTIN_PRESETS, BUILTIN_COMBOS]);
      if (hit) {
        const out = localizeBuiltin(hit, target);
        return { text: out, changed: out !== raw };
      }
    } else if (kind === 'beat') {
      const hit = matchBuiltin(decoded, [BUILTIN_BEATS]);
      if (hit) {
        const out = localizeBuiltin(hit, target);
        return { text: out, changed: out !== raw };
      }
    }
    return { text: raw, changed: false };
  }
  function parseOneParam(token, keys, target, state) {
    const eq = splitEq(token);
    if (!eq) return token;
    const keyCanon = matchWord(eq.left, keys);
    let keyOut = eq.left;
    if (keyCanon) {
      keyOut = word(keyCanon, target);
      if (keyOut !== eq.left) state.changed = true;
    }
    let valOut = eq.right;
    if (keyCanon) {
      const valKind = keyCanon === 'mode' ? 'mode' : '';
      const r = translateValue(valKind, eq.right, target);
      valOut = r.text;
      if (r.changed) state.changed = true;
    }
    return keyOut + '=' + valOut;
  }
  function parseParams(tokens, keys, target, state) {
    return tokens.map((tok) => parseOneParam(tok, keys, target, state));
  }
  function findColon(inner) {
    const a = inner.indexOf(':'), b = inner.indexOf('：');
    if (a < 0) return b;
    if (b < 0) return a;
    return Math.min(a, b);
  }
  function parseGlobalOrPreset(inner, target, state) {
    const ci = findColon(inner);
    if (ci < 0) return null;
    const cmdRaw = inner.slice(0, ci).trim();
    const cmd = matchWord(cmdRaw, ['global', 'soundpreset']);
    if (!cmd) return null;
    const cmdOut = word(cmd, target);
    if (cmdOut !== cmdRaw) state.changed = true;
    const rest = inner.slice(ci + 1).trim();
    if (!rest) return { text: cmdOut + ':' };
    const tokens = tokenize(rest);
    if (!tokens.length) return { text: cmdOut + ':' };
    const first = splitEq(tokens[0]);
    if (cmd === 'global') {
      if (!first) {
        const sub = matchWord(tokens[0], ['soundmagic', 'beat']);
        if (!sub) return null;
        const subOut = word(sub, target);
        if (subOut !== tokens[0]) state.changed = true;
        const keys = sub === 'soundmagic' ? SM_KEYS : BEAT_KEYS;
        return { text: cmdOut + ':' + [subOut, ...parseParams(tokens.slice(1), keys, target, state)].join(' ') };
      }
      const sub = matchWord(first.left, ['soundmagic', 'beat']);
      if (!sub) return null;
      const subOut = word(sub, target);
      if (subOut !== first.left) state.changed = true;
      const val = translateValue(sub, first.right, target);
      if (val.changed) state.changed = true;
      const keys = sub === 'soundmagic' ? SM_KEYS : BEAT_KEYS;
      const params = parseParams(tokens.slice(1), keys, target, state);
      return { text: cmdOut + ':' + [subOut + '=' + val.text, ...params].join(' ') };
    }
    // 音效预设：第一项 名=变声，后面在「节奏音=」之前是变声参数、之后是节奏参数。
    if (!first) return { text: cmdOut + ':' + rest };
    const voice = translateValue('soundmagic', first.right, target);
    if (voice.changed) state.changed = true;
    const out = [first.left + '=' + voice.text];
    let side = 'sm';
    for (let i = 1; i < tokens.length; i++) {
      const eq = splitEq(tokens[i]);
      if (!eq) { out.push(tokens[i]); continue; }
      if (side === 'sm' && matchWord(eq.left, ['beat'])) {
        const marker = word('beat', target);
        if (marker !== eq.left) state.changed = true;
        const bval = translateValue('beat', eq.right, target);
        if (bval.changed) state.changed = true;
        out.push(marker + '=' + bval.text);
        side = 'beat';
        continue;
      }
      out.push(parseOneParam(tokens[i], side === 'sm' ? SM_KEYS : BEAT_KEYS, target, state));
    }
    return { text: cmdOut + ':' + out.join(' ') };
  }
  function parseCommentLine(line, target) {
    const m = /^(\s*#\s*)([^\s:：<>]+)(\s*[:：]\s*)([\s\S]*)$/u.exec(line);
    if (!m) return null;
    const cmd = matchWord(m[2], ['soundmagic', 'beat']);
    if (!cmd) return null;
    const state = { changed: false };
    const cmdOut = word(cmd, target);
    if (cmdOut !== m[2]) state.changed = true;
    const tokens = tokenize(m[4]);
    if (!tokens.length) {
      if (!state.changed) return { text: line };
      return { text: m[1] + cmdOut + ':' };
    }
    const val = translateValue(cmd, tokens[0], target);
    if (val.changed) state.changed = true;
    const keys = cmd === 'soundmagic' ? SM_KEYS : BEAT_KEYS;
    const params = parseParams(tokens.slice(1), keys, target, state);
    if (!state.changed) return { text: line };
    return { text: m[1] + cmdOut + ':' + [val.text, ...params].join(' ') };
  }
  function parsePartialInner(inner, target, state) {
    const ci = findColon(inner);
    if (ci < 0) {
      const trimmed = inner.trim();
      const cmd = matchWord(trimmed, ['global', 'soundpreset']);
      if (!cmd) return null;
      const out = word(cmd, target);
      if (out !== trimmed) state.changed = true;
      return { text: out };
    }
    const cmdRaw = inner.slice(0, ci).trim();
    const cmd = matchWord(cmdRaw, ['global', 'soundpreset']);
    if (!cmd) return null;
    const cmdOut = word(cmd, target);
    if (cmdOut !== cmdRaw) state.changed = true;
    const restRaw = inner.slice(ci + 1);
    const rest = restRaw.trim();
    if (!rest) {
      if (restRaw) state.changed = true;
      return { text: cmdOut + ':' };
    }
    const tokens = tokenize(rest);
    if (!tokens.length) return { text: cmdOut + ':' };
    if (cmd === 'global') {
      const first = splitEq(tokens[0]);
      if (!first) {
        const sub = matchWord(tokens[0], ['soundmagic', 'beat']);
        if (!sub) return null;
        const subOut = word(sub, target);
        if (subOut !== tokens[0]) state.changed = true;
        return { text: cmdOut + ':' + [subOut, ...tokens.slice(1)].join(' ') };
      }
      const sub = matchWord(first.left, ['soundmagic', 'beat']);
      if (!sub) return null;
      const subOut = word(sub, target);
      if (subOut !== first.left) state.changed = true;
      const val = translateValue(sub, first.right, target);
      if (val.changed) state.changed = true;
      const keys = sub === 'soundmagic' ? SM_KEYS : BEAT_KEYS;
      const params = parseParams(tokens.slice(1), keys, target, state);
      return { text: cmdOut + ':' + [subOut + '=' + val.text, ...params].join(' ') };
    }
    const res = parseGlobalOrPreset(inner, target, state);
    return res;
  }
  function translateDirectiveLine(line, lang) {
    const target = normLang(lang);
    const s = String(line == null ? '' : line);
    if (!s || /\n/.test(s) || !CANDIDATE.test(s)) return null;
    let m = /^(\s*)[<〈]([^<>〈〉]+)[>〉](\s*)$/u.exec(s);
    if (m) {
      const state = { changed: false };
      const res = parseGlobalOrPreset(m[2], target, state);
      if (!res) return null;
      if (!state.changed) return s;
      return m[1] + '<' + res.text + '>' + m[3];
    }
    m = /^(\s*)[<〈]([^<>〈〉]*)$/u.exec(s);
    if (m) {
      const state = { changed: false };
      const res = parsePartialInner(m[2], target, state);
      if (!res) return null;
      if (!state.changed) return s;
      return m[1] + '<' + res.text;
    }
    const comment = parseCommentLine(s, target);
    if (comment) return comment.text;
    return null;
  }
  function parseInlineInner(inner, target) {
    const tokens = tokenize(inner);
    if (!tokens.length) return null;
    const first = splitEq(tokens[0]);
    if (!first) {
      const cmd = matchWord(tokens[0], ['soundmagic', 'beat']);
      if (!cmd) return null;
      const cmdOut = word(cmd, target);
      return { text: [cmdOut, ...tokens.slice(1)].join(' '), changed: cmdOut !== tokens[0] };
    }
    const cmd = matchWord(first.left, ['soundmagic', 'beat']);
    if (!cmd) return null;
    const state = { changed: false };
    const cmdOut = word(cmd, target);
    if (cmdOut !== first.left) state.changed = true;
    const val = translateValue(cmd, first.right, target);
    if (val.changed) state.changed = true;
    const keys = cmd === 'soundmagic' ? SM_KEYS : BEAT_KEYS;
    const params = parseParams(tokens.slice(1), keys, target, state);
    const out = [cmdOut + '=' + val.text, ...params].join(' ');
    if (out !== inner) state.changed = true;
    return { text: out, changed: state.changed };
  }
  function parseInlineTag(tag, target) {
    const m = /^([<〈])([^<>〈〉]+)([>〉])$/u.exec(tag);
    if (!m) return null;
    const r = parseInlineInner(m[2], target);
    if (!r) return null;
    const out = '<' + r.text + '>';
    return { text: out, changed: r.changed || out !== tag };
  }
  function translateInlineTags(line, lang) {
    const target = normLang(lang);
    const s = String(line == null ? '' : line);
    if (!s || /\n/.test(s) || !CANDIDATE.test(s)) return null;
    let m = /^(\s*\[[^\]]+\])((?:[<〈][^>〉]+[>〉])*)(\\?[:：])([\s\S]*)$/u.exec(s);
    if (m) {
      let any = false, changed = false;
      const tags = m[2].replace(/[<〈][^>〉]+[>〉]/g, (tag) => {
        const r = parseInlineTag(tag, target);
        if (!r) return tag;
        any = true;
        if (r.changed) { changed = true; return r.text; }
        return tag;
      });
      if (!any || !changed) return null;
      return m[1] + tags + m[3] + m[4];
    }
    m = /^(\s*)([<〈][^<>〈〉]+[>〉])(\s*)$/u.exec(s);
    if (m) {
      const r = parseInlineTag(m[2], target);
      if (!r || !r.changed) return null;
      return m[1] + r.text + m[3];
    }
    // 半成品标签：<beat= / [角色]<beats=森，保留未闭合状态供继续输入和 Tab 补全。
    m = /^(\s*\[[^\]]+\](?:[<〈][^>〉]+[>〉])*)([<〈])([^<>〈〉]*)([\s\S]*)$/u.exec(s);
    if (m) {
      let prefix = m[1];
      const hm = /^(\s*\[[^\]]+\])((?:[<〈][^>〉]+[>〉])*)$/u.exec(prefix);
      let changed = false;
      if (hm) {
        const tags = hm[2].replace(/[<〈][^>〉]+[>〉]/g, (tag) => {
          const r = parseInlineTag(tag, target);
          if (!r || !r.changed) return tag;
          changed = true;
          return r.text;
        });
        prefix = hm[1] + tags;
      }
      const r = parseInlineInner(m[3], target);
      if (r && r.changed) { changed = true; }
      if (!changed) return null;
      return prefix + '<' + (r ? r.text : m[3]) + m[4];
    }
    m = /^(\s*)([<〈])([^<>〈〉]*)$/u.exec(s);
    if (m) {
      const r = parseInlineInner(m[3], target);
      if (!r || !r.changed) return null;
      return m[1] + '<' + r.text;
    }
    return null;
  }
  function translateLine(line, lang) {
    const d = translateDirectiveLine(line, lang);
    if (d != null) return d;
    const t = translateInlineTags(line, lang);
    return t != null ? t : String(line == null ? '' : line);
  }
  function translateRaw(line) {
    const d = translateDirectiveLine(line, 'en');
    if (d != null) return d;
    const t = translateInlineTags(line, 'en');
    return t != null ? t : String(line == null ? '' : line);
  }
  function toChineseLine(line) {
    return translateLine(line, 'zh-CN');
  }
  function toChineseScript(text) {
    const s = String(text == null ? '' : text);
    if (!CANDIDATE.test(s)) return s;
    return s.split('\n').map((line) => {
      if (!CANDIDATE.test(line)) return line;
      const d = translateDirectiveLine(line, 'zh-CN');
      if (d != null) return d;
      const t = translateInlineTags(line, 'zh-CN');
      return t != null ? t : line;
    }).join('\n');
  }
  function translateStandaloneTag(tag, lang) {
    const r = parseInlineTag(String(tag == null ? '' : tag).trim(), normLang(lang));
    return r ? r.text : null;
  }
  function mightHaveSound(text) { return CANDIDATE.test(String(text == null ? '' : text)); }

  MW.SoundSyntax = {
    WORDS, LANGS, SM_KEYS, BEAT_KEYS, KEY_ALIASES, BUILTIN_PRESETS, BUILTIN_BEATS, BUILTIN_COMBOS,
    normLang, word, matchWord, tokenize, splitEq,
    translateDirectiveLine, translateInlineTags, translateLine, translateRaw,
    translateStandaloneTag, toChineseLine, toChineseScript, mightHaveSound
  };
})(window.MW);
