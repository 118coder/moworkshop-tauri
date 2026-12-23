/* Layer: feature (stage)
 * Responsibility: Actor sprite drawing (bitmap placement, glow, mirror, blink/mouth frames, linked layers and placeholder silhouette).
 * Depends on: injected ctx { clamp, StageDomain, curveOffsetAt, spineFrame, gifFrame, resolveAnimAsset, wildcardFrames, voiceEnvelope, getFps, getRenderScale, isTransparentMode, isProofing }.
 * Exposes: MW.Features.Stage.createSpriteRenderer(ctx) -> { drawSprite, drawSpriteBitmap, spriteBlinkTick, spriteMouthTick }.
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Stage = MW.Features.Stage || {};

  function createSpriteRenderer(ctx = {}) {
    const clamp = ctx.clamp || ((v, a, b) => Math.max(a, Math.min(b, v)));
    const StageDomain = ctx.StageDomain;
    const curveOffsetAt = ctx.curveOffsetAt;
    const spineFrame = ctx.spineFrame;
    const gifFrame = ctx.gifFrame;
    const resolveAnimAsset = ctx.resolveAnimAsset;
    const wildcardFrames = ctx.wildcardFrames;
    const voiceEnvelope = ctx.voiceEnvelope;
    const getFps = typeof ctx.getFps === 'function' ? ctx.getFps : () => 30;
    const getRenderScale = typeof ctx.getRenderScale === 'function' ? ctx.getRenderScale : () => 1;
    const isTransparentMode = typeof ctx.isTransparentMode === 'function' ? ctx.isTransparentMode : () => false;
    const isProofing = typeof ctx.isProofing === 'function' ? ctx.isProofing : () => false;

    function drawSpriteBitmap(g, sp, pal, img, x, y, noGlow = false, geom = null) {
      const natural = sp.fit === 'natural';
      const height = 1000 * (sp.scale || 1);
      const col = sp.color || pal.accent;
      // 透明/黑白蒙版导出禁止烘焙角色发光光晕，避免 Premiere 轨道遮罩出现异常白色/彩色外描边。
      const showGlow = !noGlow && sp.primary && getRenderScale() >= 1 && !(isTransparentMode() && isProofing());
      if (img && geom) {
        // 互动模式 natural 立绘：按透明可见边界裁剪后，以座位底部中心为锚点归一化绘制。
        if (showGlow) {
          g.save();
          g.shadowColor = col + '55'; g.shadowBlur = 34;
          g.drawImage(img, geom.x, geom.y, geom.w, geom.h);
          g.restore();
        } else {
          g.drawImage(img, geom.x, geom.y, geom.w, geom.h);
        }
        return true;
      }
      if (img && natural) {
        const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
        const dw = iw * (sp.scale || 1), dh = ih * (sp.scale || 1);
        if (showGlow) {
          g.save();
          g.shadowColor = col + '55'; g.shadowBlur = 34;
          g.drawImage(img, x, y, dw, dh);
          g.restore();
        } else {
          g.drawImage(img, x, y, dw, dh);
        }
        return true;
      }
      if (img) {
        const w = height * (img.width / img.height);
        if (showGlow) {
          g.save();
          g.shadowColor = (sp.color || pal.accent) + '88';
          g.shadowBlur = 26;
          g.drawImage(img, x - w / 2, y - height, w, height);
          g.restore();
        } else {
          g.drawImage(img, x - w / 2, y - height, w, height);
        }
        return true;
      }
      return false;
    }

    function spriteBlinkTick(eyeLen, meanSec, stdSec, fps, localF, seedKey) {
      return StageDomain.spriteBlinkTick(eyeLen, meanSec, stdSec, fps, localF, seedKey);
    }

    function spriteMouthTick(mouthLen, meta, fps, relF) {
      if (mouthLen <= 1) return 0;
      // 回声工坊 Sprite.get_tick（core/Sprite.py:54）：audio is None 时口型常驻帧 0。
      // 没有语音就绝不循环张嘴——否则同屏次要角色会「跟着一起说话」。
      if (!meta?.voiceAsset) return 0;
      const envRec = voiceEnvelope(meta.voiceAsset, fps, meta.tick || 1);
      return StageDomain.spriteMouthTick(mouthLen, meta, fps, relF, envRec?.env);
    }

    /* ---------------- 立绘 ---------------- */
    function drawSprite(g, sp, pal, t, primaryLine, isCurrent, act, segStart = 0) {
      const alpha = clamp(sp.alpha, 0, 100) / 100;
      const natural = sp.fit === 'natural';
      const PN = window.MW.Features?.Stage?.PortraitNorm;
      let drawSp = sp;
      let x = sp.x, y = sp.y;
      const pt = curveOffsetAt(sp, t);
      if (pt) { x = pt[0]; y = pt[1]; }
      if (!natural && PN && sp.interactive) {
        const eff = PN.effective(sp);
        if (!pt) { x = eff.x; y = eff.y; }
        drawSp = { ...sp, scale: eff.scale };
      }
      const height = 1000 * (drawSp.scale || 1);
      const col = sp.color || pal.accent;
      g.save();
      g.globalAlpha = alpha;
      const fList = [];
      if (g.filter && g.filter !== 'none') fList.push(g.filter);
      if (sp.brightness != null && Math.abs(sp.brightness - 100) > 0.5) {
        fList.push(`brightness(${(clamp(sp.brightness, 0, 300) / 100).toFixed(3)})`);
      }
      if (act && act.flash > 0) {
        fList.push(`brightness(${(1 + act.flash * 2.5).toFixed(2)}) saturate(${(1 - act.flash).toFixed(2)})`);
      }
      if (fList.length) g.filter = fList.join(' ');

      if (Array.isArray(sp.layers) && sp.layers.length) {
        for (const layer of sp.layers) {
          const subSp = {
            ...sp,
            name: layer.name || sp.name,
            portrait: layer.portrait || '',
            x: (pt ? pt[0] - sp.x : 0) + (layer.x || 0),
            y: (pt ? pt[1] - sp.y : 0) + (layer.y || 0),
            scale: layer.scale || 1,
            fit: layer.fit || 'natural',
            layers: null,
            curvePath: null,
            anchor: '',
            interactive: null,
          };
          const subImg = subSp.portrait ? spineFrame(subSp.portrait,t,subSp.name) || gifFrame(subSp.portrait, t, subSp.name || subSp.slot) || resolveAnimAsset(subSp.portrait, Math.floor(t)) : null;
          if (subImg) drawSpriteBitmap(g, subSp, pal, subImg, subSp.x, subSp.y);
        }
        g.restore();
        return;
      }

      const key = sp.portrait;
      const wcMain = wildcardFrames(key);
      const fps = getFps();
      const sm = sp.spriteMeta;
      const tickDiv = Math.max(1, sm?.tick || 1);
      const relF = Math.max(0, t - segStart);
      const localStep = Math.floor(relF / tickDiv);
      const wcEye = sm?.eye ? wildcardFrames(sm.eye) : null;
      const wcMouth = sm?.mouth ? wildcardFrames(sm.mouth) : null;
      const mainLen = Math.max(1, wcMain?.frames?.length || 1);
      const tF = sm ? (localStep % mainLen) : (mainLen > 1 ? localStep % mainLen : 0);
      const actor = sp.name || sp.slot;
      // GIF 立绘按 actor 全局时钟取帧（与 Spine 一致），取不到时回退原图/首帧。
      const img = key ? spineFrame(key,t,actor) || gifFrame(key, t, actor) || resolveAnimAsset(key, tF) : null;
      // 互动模式 natural 座位立绘：按主图透明边界算一次归一化几何，眼睛/嘴部图层复用同一变换避免错位。
      const geom = natural && PN && PN.isNaturalInteractive(sp) ? PN.geometry(sp, img) : null;

      if (sp.mirror) {
        let cx = x;
        if (geom) cx = geom.cx;
        else if (natural) {
          const iw = img ? (img.naturalWidth || img.width) : height * 0.7;
          cx = x + iw * (sp.scale || 1) / 2;
        }
        g.translate(cx, 0);
        g.scale(-1, 1);
        g.translate(-cx, 0);
      }
      const drewMain = drawSpriteBitmap(g, drawSp, pal, img, x, y, false, geom);
      if (sm && (sm.eye || sm.mouth)) {
        if (sm.eye) {
          const eLen = Math.max(1, wcEye?.frames?.length || 1);
          const eTick = spriteBlinkTick(eLen, sm.blinkMean || 4, sm.blinkStd || 1, fps, t, sp.name || key || 'eye');
          const eyeImg = gifFrame(sm.eye, t, actor) || resolveAnimAsset(sm.eye, eTick);
          if (eyeImg) drawSpriteBitmap(g, drawSp, pal, eyeImg, x, y, true, geom);
        }
        if (sm.mouth) {
          const mLen = Math.max(1, wcMouth?.frames?.length || 1);
          // 回声工坊原生规则（core/ScriptParser.py:1706）：精灵立绘仅 char_set 首个角色、
          // 且该行带星标语音时才由 audio 驱动口型；其余角色口型常驻帧 0（闭嘴沉默）。
          // sp.primary 已由 featured 判定为「对话中的说话角色」，非说话角色一律不张嘴。
          const mTick = (sp.primary && sm.voiceAsset)
            ? spriteMouthTick(mLen, sm, fps, relF)
            : 0;
          const mouthImg = gifFrame(sm.mouth, t, actor) || resolveAnimAsset(sm.mouth, mTick);
          if (mouthImg) drawSpriteBitmap(g, drawSp, pal, mouthImg, x, y, true, geom);
        }
      }
      if (!drewMain) {
        // 无立绘：剪影占位（有真实尺寸时按真实尺寸）；互动归一化立绘按可见框占位。
        const iw = geom ? geom.vis.w : (natural ? height*.7 : height * 0.46);
        const ih = geom ? geom.vis.h : (natural ? height*1.3 : height);
        const left = geom ? geom.vis.x : (natural ? x : x - iw / 2);
        const top = geom ? geom.vis.y : (natural ? y : y - ih);
        const grad = g.createLinearGradient(0, top, 0, top + ih);
        grad.addColorStop(0, col + '22'); grad.addColorStop(1, 'rgba(0,0,0,.35)');
        g.fillStyle = grad;
        g.beginPath();
        g.moveTo(left, top + ih);
        g.quadraticCurveTo(left + iw * .02, top + ih * .52, left + iw * .2, top + ih * .3);
        g.quadraticCurveTo(left + iw * .38, top + ih * .12, left + iw * .5, top + ih * .12);
        g.quadraticCurveTo(left + iw * .62, top + ih * .12, left + iw * .8, top + ih * .3);
        g.quadraticCurveTo(left + iw * .98, top + ih * .52, left + iw, top + ih);
        g.closePath(); g.fill();
        g.strokeStyle = col + '55'; g.lineWidth = 2; g.stroke();
        g.font = '500 ' + Math.round(ih * .08) + 'px "Songti SC",serif';
        g.fillStyle = col + 'aa'; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText((sp.name || '?').slice(0, 1), left + iw / 2, top + ih * .45);
        if (!natural) {
          g.font = '400 22px "PingFang SC",sans-serif'; g.fillStyle = 'rgba(237,231,218,.34)';
          g.fillText(sp.name || '', x, y + 34);
        }
      }
      if (!isCurrent) g.globalAlpha = alpha * .5;
      g.restore();
    }

    return { drawSprite, drawSpriteBitmap, spriteBlinkTick, spriteMouthTick };
  }

  MW.Features.Stage.createSpriteRenderer = createSpriteRenderer;
})();
