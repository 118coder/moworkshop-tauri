/* Layer: feature (stage)
 * Responsibility: Dialogue text-to-speech via browser SpeechSynthesis (voice table, speed/pitch, per-episode auto-speech skip, pause/resume/cancel).
 * Depends on: injected ctx { MW, clamp, assetURLFor, playingRate }.
 * Exposes: MW.Features.Stage.createSoundTts(ctx) -> { cancelSpeak, scriptSkipsSpeech, speak, speakDialogue, pauseSpeech, resumeSpeech, isSpeaking }.
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Stage = MW.Features.Stage || {};

  function createSoundTts(ctx = {}) {
    const MW = ctx.MW || window.MW;
    const clamp = ctx.clamp || MW.clamp || ((v, a, b) => Math.max(a, Math.min(b, v)));
    const assetURLFor = ctx.assetURLFor;
    const playingRate = ctx.playingRate;

    /* ---- 对白语音朗读（TTS）：浏览器 SpeechSynthesis，按角色表 Voice/语速/语调 ---- */
    let currentUtter = null;
    function cancelSpeak() {
      try { if(currentUtter&&window.speechSynthesis){window.speechSynthesis.cancel();if(window.speechSynthesis.paused)window.speechSynthesis.resume();} } catch {}
      currentUtter = null;
    }
    // 剧集限制只管自动 TTS；不修改用户偏好，也不切断配乐、音效、录音和主动试听。
    // 只认剧本开头的独立注释，避免粘贴对白或追加另一集时误关整集。
    let speechSource, skipAutoSpeech = false;
    function scriptSkipsSpeech() {
      const text = MW.S.doc?.rgl || '';
      if (speechSource !== text) {
        speechSource = text;
        skipAutoSpeech = false;
        for (const match of text.matchAll(/[^\r\n]+/g)) {
          const row = match[0].trim();
          if (!row) continue;
          if (!row.startsWith('#')) break;
          if (/^#\s*\[本集不自动朗读\](?:\s|$)/.test(row)) {
            skipAutoSpeech = true;
            break;
          }
        }
      }
      return skipAutoSpeech;
    }
    function pickVoice(lang) {
      const all = (window.speechSynthesis && window.speechSynthesis.getVoices()) || [];
      if (!all.length) return null;
      const wantZh = /zh/i.test(lang || 'zh-CN');
      const zh = all.filter((v) => /zh|cmn/i.test(v.lang));
      const pool = wantZh && zh.length ? zh : all;
      return pool.find((v) => v.lang && v.lang.toLowerCase().startsWith((lang || 'zh').slice(0, 2).toLowerCase())) || pool[0];
    }
    /// text: 纯文本；speaker: 说话人名；rateHint: 角色 SpeechRate；pitchHint: 角色 PitchRate；voiceName: 角色 Voice
    function speak(text, speaker, rateHint, pitchHint, voiceName, manual=false) {
      if ((!manual && (!MW.S.tts || scriptSkipsSpeech())) || !MW.S.sound || !text) return false;
      if (!window.speechSynthesis || typeof SpeechSynthesisUtterance === 'undefined') return;
      cancelSpeak();
      // 角色绑定了真实配音素材时不重复朗读（交给音频素材系统）
      if (!manual && voiceName && voiceName !== 'NA' && assetURLFor(voiceName)) return;
      text=Array.from(String(text)).filter(c=>!MW.Preferences.current.maskedSymbols.includes(c)).join('');
      if(!text.trim())return false;
      const u = new SpeechSynthesisUtterance(String(text).replace(/\s+/g, ' ').trim());
      const r = Number(rateHint);
      const voiceSpeed=MW.echoCast()?1+(r||0)/500:(r>0?r/220:1);
      u.rate=clamp(voiceSpeed*(manual?1:playingRate()),.5,2.8);
      const p = Number(pitchHint);
      u.pitch = p !== 0 && Number.isFinite(p) ? clamp(1 + p / 100, 0.5, 2) : 1;
      u.volume = clamp(MW.S.volume, 0, 1);
      u.lang = /[\u4e00-\u9fff]/.test(text) ? 'zh-CN' : 'en-US';
      const selected=String(voiceName||'').replace(/^System::/i,'');
      const v = window.speechSynthesis.getVoices?.().find(x=>x.name===selected||x.voiceURI===selected)||pickVoice(u.lang);
      if (v) u.voice = v;
      u.onend=u.onerror=()=>{if(currentUtter===u)currentUtter=null;};
      currentUtter = u;
      try { window.speechSynthesis.speak(u); return true; } catch (e) {return false;}
    }
    function speakDialogue(d,manual=false){
      const sp=d?.speakers?.[0], {text}=MW.dialogueText(d);
      const plain=MW.plain(text).replace(/#(?=【)/g,'，').trim();
      if(!plain)return false;
      const [head,...rows]=String(MW.S.doc?.chars||'').split(/\r?\n/).map(x=>x.split('\t'));
      const col=k=>head.indexOf(k), sub=sp?.subtype||'default';
      const cast=rows.filter(r=>r[col('Name')]===sp?.name);
      const row=cast.find(r=>r[col('Subtype')]===sub)||cast.find(r=>r[col('Subtype')]==='default')||[];
      return speak(plain,sp?.name,row[col('SpeechRate')],row[col('PitchRate')],row[col('Voice')],manual);
    }
    function pauseSpeech() {
      if(currentUtter)try{window.speechSynthesis.pause();}catch{cancelSpeak();}
    }
    function resumeSpeech() {
      if(currentUtter)try{window.speechSynthesis.resume();}catch{cancelSpeak();}
    }
    function isSpeaking() { return !!currentUtter; }

    return { cancelSpeak, scriptSkipsSpeech, speak, speakDialogue, pauseSpeech, resumeSpeech, isSpeaking };
  }

  MW.Features.Stage.createSoundTts = createSoundTts;
})();
