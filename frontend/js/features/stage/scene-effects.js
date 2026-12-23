/* Layer: feature (stage)
 * Responsibility: Cue-driven actor actions (actFor), emotion badges and particle systems (front/back layers).
 * Depends on: injected ctx { W, H, MW, clamp, seeded, smooth, num, mod, ease, getImage }.
 * Exposes: MW.Features.Stage.createSceneEffects(ctx) -> { actFor, drawEmo, drawParticles }.
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Stage = MW.Features.Stage || {};

  function createSceneEffects(ctx = {}) {
    const W = Number(ctx.W) || 1920, H = Number(ctx.H) || 1080;
    const MW = ctx.MW || window.MW;
    const clamp = ctx.clamp || MW.clamp || ((v, a, b) => Math.max(a, Math.min(b, v)));
    const seeded = ctx.seeded;
    const smooth = ctx.smooth;
    const num = ctx.num;
    const mod = ctx.mod;
    const ease = ctx.ease;
    const getImage = ctx.getImage;

    /** 立绘此刻的小动作：位移、缩放、旋转、闪白、头顶的情绪符号 */
    function actFor(name, live, primaryName) {
      let a = null;
      for (const { c, p, lt } of live) {
        if (c.kind !== 'act') continue;
        if (c.params?.box === '1') continue;
        if ((c.target || primaryName) !== name) continue;
        if (!a) a = { dx: 0, dy: 0, scale: 1, rot: 0, flash: 0, emo: null };
        const k = c.params.preset || (c.id === 'act.shake' ? 'shake' : ''), s = num(c.params.strength, 1), fade = 1 - p;
        switch (k) {
          case 'shake': {
            const amp = num(c.params.amp, 12) * s * fade;
            a.dx += (seeded(lt, 31) - .5) * 2 * amp;
            a.dy += (seeded(lt, 32) - .5) * 1.4 * amp;
            break;
          }
          case 'mirror': break;
          case 'jump': a.dy += -46 * s * Math.abs(Math.sin(p * Math.PI * 2)) * (1 - p * .3); break;          // 蹦两下
          case 'sway': a.dx += 26 * s * Math.sin(p * Math.PI * 4) * fade; a.rot += .035 * s * Math.sin(p * Math.PI * 4) * fade; break;
          case 'tremble': a.dx += (seeded(lt, 21) - .5) * 9 * s; a.dy += (seeded(lt, 22) - .5) * 6 * s; break;
          case 'hit': a.dx += -70 * s * Math.exp(-5 * p) * Math.cos(9 * p) * Math.min(1, p / .05); a.rot += -.05 * s * Math.exp(-4 * p); break;
          case 'nod': a.dy += 16 * s * Math.abs(Math.sin(p * Math.PI * 3)) * fade; break;
          case 'tilt': a.rot += .14 * s * Math.sin(p * Math.PI); break;
          case 'lean': a.scale *= 1 + .07 * s * Math.sin(p * Math.PI); a.dy += 14 * s * Math.sin(p * Math.PI); break;
          case 'pop': a.scale *= 1 + .2 * s * Math.sin(p * Math.PI) * (1 - p); break;
          case 'zoom': a.scale *= 1 + .55 * s * Math.min(1, p * 4) * (1 - smooth(p, .72, 1)); break;
          case 'flash': a.flash = Math.max(a.flash, Math.sin(p * Math.PI)*num(c.params.opacity,1)); break;
          case 'emo': a.emo = { kind: c.params.emo || 'sweat', p,opacity:num(c.params.opacity,1) }; break;
          default: break;
        }
      }
      return a;
    }

    const EMO = {
      sweat: { glyph: '💧', color: '#8FD1F5' }, anger: { glyph: '💢', color: '#FF7A7A' }, heart: { glyph: '❤', color: '#FF8FB8' },
      surprise: { glyph: '！', color: '#FFE08A' }, question: { glyph: '？', color: '#C9B8FF' }, exclaim: { glyph: '！', color: '#FFB36B' }, zzz: { glyph: 'Z z z', color: '#B9C6E8' },
    };
    function drawEmo(g, emo, x, y, pal) {
      const def = EMO[emo.kind] || EMO.sweat;
      const inK = smooth(emo.p, 0, .18), outK = 1 - smooth(emo.p, .78, 1);
      g.save();
      g.translate(x, y - 26 * ease('out', inK));
      g.globalAlpha = clamp(inK * outK * (emo.opacity??1), 0, 1);
      const s = .6 + .4 * ease('snap', inK);
      g.scale(s, s);
      g.fillStyle = 'rgba(8,10,14,.55)';
      g.beginPath(); g.arc(0, 0, 44, 0, 7); g.fill();
      g.fillStyle = def.color; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = `700 ${/[！？]/.test(def.glyph) ? 54 : 38}px "PingFang SC","Segoe UI Emoji",sans-serif`;
      g.fillText(def.glyph, 0, 2);
      g.restore();
    }

    /* ---------------- 粒子 ---------------- */
    const PETAL = { sakura: ['#FFB7D5', '#FF9CC4', '#FFD3E4'], petal: ['#F7C6D9', '#F4D6E6', '#EFC3CF'], leaf: ['#E0A040', '#C9802E', '#B8702A'] };
    function drawParticles(g, live, t, layer, pal, screenMatrix, worldMatrix) {
      for (const cu of live) {
        if (cu.c.kind !== 'particle') continue;
        const P = cu.c.params;
        if ((P.layer || 'front') !== layer) continue;
        g.save();
        g.setTransform(P.follow==='1' || (P.follow!=='0' && layer==='back') ? worldMatrix : screenMatrix);
        if (num(P.fade,0)>0) g.globalAlpha*=clamp(cu.lt/num(P.fade,1),0,1);
        try {
        const kind = P.preset || 'dust';
        const n = Math.min(600, Math.round(num(P.amount, 40)));
        const size = num(P.size, 1), speed = num(P.speed, 1), wind = num(P.wind, 0);
        const base = cu.c.line * 97 + (layer === 'back' ? 5000 : 0);
        const areas = { full: [0, H], top: [0, H * .55], bottom: [H * .45, H], center: [H * .2, H * .8] };
        const [y0, y1] = areas[P.area || 'full'] || areas.full;
        const span = y1 - y0;
        const tt = cu.lt * speed;
        const tex=P.tex && getImage(MW.S.summary?.mediaAssets?.[P.tex] || P.tex);
        if(tex?.ready){
          const rain=kind.startsWith('rain'), rising=['bubble','firefly','smoke'].includes(kind);
          for(let i=0;i<n;i++){
            const a=seeded(i+base,1), b=seeded(i+base,2), c=seeded(i+base,3);
            const x=mod(a*W+wind*tt*(rain?45:3)+Math.sin(tt*.021+i)*(rain?0:40),W);
            const dy=mod(b*span+tt*(rain?38:1.6)*(.6+c),span);
            const y=rising ? y1-dy : y0+dy;
            const w=(12+18*c)*size,h=w*tex.img.height/Math.max(1,tex.img.width);
            g.drawImage(tex.img,x-w/2,y-h/2,w,h);
          }
          continue;
        }
        if (kind === 'smoke') {
          for (let i = 0; i < n; i++) {
            const r1 = seeded(i + base, 1), r2 = seeded(i + base, 2), r3 = seeded(i + base, 3);
            const x = mod(r1 * W + Math.sin(tt * .01 + i) * 90 + tt * wind * 6, W + 500) - 250;
            const y = H + 200 - mod(r2 * (H + 400) + tt * (1.1 + r3), H + 400);
            const r = (140 + r3 * 200) * size;
            const grad = g.createRadialGradient(x, y, 0, x, y, r);
            grad.addColorStop(0, `rgba(190,195,205,${.16 * (.5 + r1 * .5)})`); grad.addColorStop(1, 'rgba(190,195,205,0)');
            g.fillStyle = grad; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
          }
          continue;
        }
        if (kind === 'light') {
          for (let i = 0; i < n; i++) {
            const r1 = seeded(i + base, 1), r2 = seeded(i + base, 2), r3 = seeded(i + base, 3);
            const x = mod(r1 * W + tt * 14 * (.4 + r2), W + 400) - 200;
            const y = y0 + mod(r2 * span + Math.sin(tt * .006 + i) * 120, span);
            const r = (40 + r3 * 90) * size;
            const grad = g.createRadialGradient(x, y, 0, x, y, r);
            grad.addColorStop(0, `rgba(255,240,210,${.14 * (.4 + r1 * .6)})`); grad.addColorStop(1, 'rgba(255,240,210,0)');
            g.fillStyle = grad; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
          }
          continue;
        }
        for (let i = 0; i < n; i++) {
          const r1 = seeded(i + base, 1), r2 = seeded(i + base, 2), r3 = seeded(i + base, 3), r4 = seeded(i + base, 4);
          let x, y;
          if (/^rain/.test(kind)) {                       // 雨丝
            x = mod(r1 * (W + 400) + tt * (wind * 70 + 50), W + 400) - 200;
            y = y0 + mod(r2 * span + tt * (34 + r3 * 22), span);
            const len = (26 + r3 * 30) * size;
            g.strokeStyle = `rgba(176,204,230,${.2 + r4 * .3})`; g.lineWidth = (kind === 'rain_l' ? 2 : 1.4) * size;
            g.beginPath(); g.moveTo(x, y); g.lineTo(x - len * .28, y + len); g.stroke();
          } else if (/^snow/.test(kind)) {
            x = mod(r1 * W + Math.sin(tt * .01 * (.6 + r3) + i) * 40 * size + tt * wind * 12, W);
            y = y0 + mod(r2 * span + tt * (0.9 + r3 * 1.6) * 1.6, span);
            const r = (1.4 + r3 * 3.2) * size;
            g.fillStyle = `rgba(246,249,252,${.3 + r4 * .5})`;
            g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
          } else if (PETAL[kind]) {
            x = mod(r1 * W + tt * wind * 10 + Math.sin(tt * .02 + i) * 60, W);
            y = y0 + mod(r2 * span + tt * (1.2 + r3) * 1.5, span);
            const rot = tt * .05 * (r4 > .5 ? 1 : -1) + i;
            g.save(); g.translate(x, y); g.rotate(rot);
            g.fillStyle = PETAL[kind][i % 3]; g.globalAlpha = .55 + r4 * .4;
            const w = (kind === 'leaf' ? 15 : 11) * size;
            g.beginPath(); g.ellipse(0, 0, w, w * .48, 0, 0, 7); g.fill();
            g.restore();
          } else if (kind === 'ember' || kind === 'magic') {
            x = r1 * W + Math.sin(tt * .03 + i) * 50;
            y = y1 - mod(r2 * span + tt * (1.5 + r3 * 2), span);
            const r = (1.6 + r3 * 2.6) * size;
            const hue = kind === 'ember' ? (18 + r4 * 18) : (r4 * 360);
            g.fillStyle = `hsla(${hue},${kind === 'ember' ? 100 : 85}%,${60 + r1 * 15}%,${.4 + r4 * .5})`;
            g.shadowColor = g.fillStyle; g.shadowBlur = 12;
            g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
            g.shadowBlur = 0;
          } else if (kind === 'firefly') {
            x = r1 * W + Math.sin(tt * .013 * (.7 + r3) + i * 1.7) * 140;
            y = y0 + mod(r2 * span + Math.cos(tt * .017 * (.6 + r4) + i) * 70, span);
            const a = .12 + .88 * Math.abs(Math.sin(tt * .05 * (.6 + r3) + i));
            g.fillStyle = `rgba(214,255,150,${a * .35})`; g.beginPath(); g.arc(x, y, 9 * size, 0, 7); g.fill();
            g.fillStyle = `rgba(240,255,200,${a})`; g.beginPath(); g.arc(x, y, 2.6 * size, 0, 7); g.fill();
          } else if (kind === 'sparkle' || kind === 'star') {
            x = r1 * W; y = y0 + r2 * span;
            const a = .1 + .9 * Math.abs(Math.sin(tt * .09 * (.6 + r3) + i));
            const r = (kind === 'star' ? 2.2 : 3.4) * size * (.6 + r4 * .8);
            g.strokeStyle = `rgba(255,250,225,${a})`; g.lineWidth = 1.6; g.lineCap = 'round';
            g.beginPath(); g.moveTo(x - r * 2.6, y); g.lineTo(x + r * 2.6, y); g.moveTo(x, y - r * 2.6); g.lineTo(x, y + r * 2.6); g.stroke();
            g.fillStyle = `rgba(255,255,255,${a})`; g.beginPath(); g.arc(x, y, r * .7, 0, 7); g.fill();
          } else if (kind === 'bubble') {
            x = mod(r1 * W + Math.sin(tt * .02 + i) * 50, W);
            y = y1 - mod(r2 * span + tt * (1.4 + r3 * 1.8), span);
            const r = (6 + r3 * 14) * size;
            g.strokeStyle = `rgba(220,240,255,${.3 + r4 * .35})`; g.lineWidth = 2;
            g.fillStyle = 'rgba(220,240,255,.07)';
            g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); g.stroke();
            g.fillStyle = 'rgba(255,255,255,.55)'; g.beginPath(); g.arc(x - r * .35, y - r * .4, r * .18, 0, 7); g.fill();
          } else {                                        // dust / ash：慢慢浮着的细屑
            x = mod(r1 * W + tt * wind * 8 + Math.sin(tt * .01 + i) * 30, W);
            y = y0 + mod(r2 * span + tt * (kind === 'ash' ? 1.1 : .18) * (0.6 + r3), span);
            g.fillStyle = kind === 'ash' ? `rgba(205,205,205,${.25 + r4 * .4})` : `rgba(255,226,180,${.12 + r4 * .3})`;
            g.beginPath(); g.arc(x, y, (.9 + r3 * 2) * size, 0, 7); g.fill();
          }
        }
        } finally {g.restore();}
      }
    }

    return { actFor, drawEmo, drawParticles };
  }

  MW.Features.Stage.createSceneEffects = createSceneEffects;
})();
