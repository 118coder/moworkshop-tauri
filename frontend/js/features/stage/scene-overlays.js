/* Layer: feature (stage)
 * Responsibility: Scene overlays: replay dice/HP boxes, title, props, styled title FX, subtitle and composition guides.
 * Depends on: injected ctx { W, H, MW, clamp, seeded, smooth, ease, portraitImg, fontStack, layoutText, labelSpans, drawRichChars }.
 * Exposes: MW.Features.Stage.createSceneOverlays(ctx) -> { drawReplay, drawTitle, drawProp, drawTitleFx, drawSubtitle, drawGrid, drawSafe }.
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Stage = MW.Features.Stage || {};

  function createSceneOverlays(ctx = {}) {
    const W = Number(ctx.W) || 1920, H = Number(ctx.H) || 1080;
    const MW = ctx.MW || window.MW;
    const clamp = ctx.clamp || MW.clamp || ((v, a, b) => Math.max(a, Math.min(b, v)));
    const seeded = ctx.seeded;
    const smooth = ctx.smooth;
    const ease = ctx.ease;
    const portraitImg = ctx.portraitImg;
    const fontStack = ctx.fontStack;
    const layoutText = ctx.layoutText;
    const labelSpans = ctx.labelSpans;
    const drawRichChars = ctx.drawRichChars;

    /* ---------------- 骰子 / 血量 / 标题 / 道具 ---------------- */
    // 画面可能在同一个检定期间被并行轨切成多段。动画只依赖事件自身的时钟。
    function replayBox(g, box) {
      g.fillStyle='rgba(14,18,25,.94)';g.strokeStyle='rgba(202,220,250,.29)';g.lineWidth=2;
      g.beginPath();g.roundRect(box.x,box.y,box.w,box.h,20);g.fill();g.stroke();
    }
    function replayText(g,text,x,y,width,size,color,align='left') {
      g.textAlign=align;g.textBaseline='middle';g.fillStyle=color;
      const bf=MW.Preferences?.current?.biaFont;
      const family=bf?`"${bf.replace(/"/g,'')}",` :'';
      g.font=`600 ${size}px ${family}"Microsoft YaHei UI",sans-serif`;
      let value=String(text);
      if(g.measureText(value).width>width && !/^\d/.test(value)){
        let out='';for(const c of value){if(g.measureText(out+c+'…').width>width)break;out+=c;}value=out+'…';
      }
      g.fillText(value,x,y,width);
    }
    function drawReplay(g,scene,t,boxes) {
      const prefs=MW.Preferences.current, dice=scene.dice;
      const size=clamp(Math.round(prefs.biaSize*H),32,76);
      const heartGlyph=prefs.heartShape==='outline'?'♡':'♥';
      const customHeart=prefs.heartPic?portraitImg(prefs.heartPic):null;
      g.save();
      for(const box of boxes){
        const {x,y,w,h}=box;
        replayBox(g,box);
        if(box.type==='dice'){
          const p=clamp((t-dice.start)/Math.max(1,dice.end-dice.start),0,1);
          const rolling=p<.5;
          dice.items.slice(0,4).forEach((it,i)=>{
            const cy=y+68+i*108;
            if(i){g.fillStyle='rgba(202,220,250,.16)';g.fillRect(x+32,cy-54,w-64,2);}
            const shown=rolling?1+Math.floor(seeded(Math.floor(p*65),i+3)*it.faces):it.roll;
            replayText(g,it.label,x+38,cy,350,32,'#f1f4fa');
            replayText(g,'D'+it.faces,x+412,cy,156,29,'#aac8ff');
            replayText(g,it.target==null?'无目标':'目标 '+it.target,x+586,cy,186,27,'#c3ccdb');
            replayText(g,shown,x+881,cy,176,size,'#ffe0a2','center');
            const color=rolling||it.level==='无检定'?'#c3ccdb':it.success?'#87ecc9':'#ff9d99';
            replayText(g,rolling?'投掷中':it.level,x+w-40,cy,148,34,color,'right');
          });
        }else{
          const v=scene.hp[box.name], seconds=4*(t-v.start)/Math.max(1,v.end-v.start);
          const percent=v.delta<0?clamp((seconds-2)*2,0,1):clamp(seconds-1,0,1);
          const value=Math.round(v.begin+percent*v.delta),ratio=clamp(value/v.max,0,1);
          const color=v.delta<0?'#ff9d99':'#87ecc9';
          replayText(g,box.name,x+28,y+40,242,29,'#f1f4fa');
          replayText(g,`${value} / ${v.max}`,x+w-28,y+40,252,clamp(size*.62,25,40),'#f1f4fa','right');
          const gap=clamp(prefs.heartGap*W,16,60),count=Math.ceil(v.max/2),cy=y+h-36;
          if(count*gap<=w-160){
            for(let i=0;i<count;i++){
              const cx=x+28+(i+.5)*gap,fs=Math.min(gap*.94,40);
              if(customHeart){
                const hs=fs;
                g.save();g.globalAlpha=0.25;g.drawImage(customHeart,cx-hs/2,cy-hs/2,hs,hs);g.restore();
                g.save();g.beginPath();g.rect(cx-gap/2,cy-30,gap*clamp((value-2*i)/2,0,1),60);g.clip();
                g.drawImage(customHeart,cx-hs/2,cy-hs/2,hs,hs);g.restore();
              }else{
                replayText(g,heartGlyph,cx,cy,gap,fs,'#525d70','center');
                g.save();g.beginPath();g.rect(cx-gap/2,cy-30,gap*clamp((value-2*i)/2,0,1),60);g.clip();
                replayText(g,'♥',cx,cy,gap,fs,color,'center');g.restore();
              }
            }
          }else{
            g.fillStyle='#525d70';g.fillRect(x+28,cy-6,w-160,12);g.fillStyle=color;g.fillRect(x+28,cy-6,(w-160)*ratio,12);
          }
          replayText(g,(v.delta>0?'+':'')+v.delta,x+w-28,cy,100,28,color,'right');
        }
      }
      g.restore();
    }

    function drawTitle(g, title, t, seg, pal) {
      if (!title) return;
      // 按这句指令自己的起止算进度（画面可能被同时进行的演出切开）
      const t0 = seg.stmtStart != null ? seg.stmtStart : seg.start;
      const t1 = seg.stmtEnd != null ? seg.stmtEnd : seg.end;
      const p = clamp((t - t0) / Math.max(1, t1 - t0), 0, 1);
      const fade = p < .16 ? p / .16 : p > .76 ? (1 - p) / .24 : 1;
      g.save();
      g.globalAlpha = clamp(fade, 0, 1);
      g.fillStyle = 'rgba(4,5,6,.5)'; g.fillRect(0, 0, W, H);
      g.textAlign = 'center';
      g.fillStyle = pal.warm; g.fillRect(W / 2 - 1, 360, 2, 64);
      g.font = '500 64px "Songti SC","Noto Serif SC",serif';
      g.fillStyle = '#EFE7D6'; g.fillText(title, W / 2, 500);
      g.font = '400 16px "JetBrains Mono",monospace'; g.fillStyle = 'rgba(237,231,218,.4)';
      g.fillText('A  M O W O R K S H O P   S C E N E', W / 2, 560);
      g.restore();
    }

    function drawProp(g, prop, pal) {
      const x = prop.x, y = prop.y;
      g.save();
      g.globalAlpha = clamp(prop.alpha / 100, 0, 1);
      g.translate(x, y);
      const key = String(prop.key || prop.name || '');
      g.scale(prop.scale??1,prop.scale??1);
      if (key.includes('watch') || prop.name.includes('怀表')) {
        g.strokeStyle='#dbb271';g.lineWidth=9;g.beginPath();g.arc(0,-106,18,0,Math.PI*2);g.stroke();
        g.fillStyle='#f7ebd1';g.beginPath();g.arc(0,0,91,0,Math.PI*2);g.fill();g.stroke();
        g.fillStyle='#564736';for(let i=0;i<12;i++){g.fillRect(-2,-81,4,11);g.rotate(Math.PI/6);}
        g.strokeStyle='#352c24';g.lineCap='round';g.lineWidth=6;
        for(const [part,len] of [[(11+47/60)/12,43],[47/60,65]]){
          g.save();g.rotate(2*Math.PI*part);g.beginPath();g.moveTo(0,0);g.lineTo(0,-len);g.stroke();g.restore();
        }
      } else if (key.includes('flash') || prop.name.includes('手电')) {
        g.rotate(-0.5);
        g.fillStyle = '#23262b'; g.beginPath(); g.roundRect(-24, -18, 92, 36, 8); g.fill();
        g.fillStyle = '#3a3f46'; g.beginPath(); g.roundRect(44, -26, 44, 52, 6); g.fill();
        const beam = g.createLinearGradient(88, 0, 520, 0);
        beam.addColorStop(0, 'rgba(255,240,200,.55)'); beam.addColorStop(1, 'rgba(255,240,200,0)');
        g.fillStyle = beam; g.beginPath(); g.moveTo(88, -24); g.lineTo(560, -150); g.lineTo(560, 150); g.lineTo(88, 24); g.closePath(); g.fill();
        g.fillStyle = '#F4E4B8'; g.beginPath(); g.arc(88, 0, 8, 0, 7); g.fill();
      } else if (key.includes('photo') || prop.name.includes('照片')) {
        g.rotate(-0.06);
        g.fillStyle = '#D8D0BE'; g.fillRect(-90, -70, 180, 130);
        g.fillStyle = '#9A9384'; g.fillRect(-76, -58, 152, 92);
        g.fillStyle = 'rgba(40,38,34,.45)'; g.fillRect(-60, -30, 34, 62); g.fillRect(-16, -40, 30, 72); g.fillRect(24, -24, 36, 56);
        g.strokeStyle = 'rgba(255,255,255,.25)'; g.lineWidth = 1; g.strokeRect(-76, -58, 152, 92);
      } else {
        g.fillStyle = 'rgba(237,231,218,.1)'; g.strokeStyle = pal.accent + '88';
        g.beginPath(); g.roundRect(-40, -40, 80, 80, 8); g.fill(); g.stroke();
        g.fillStyle = 'rgba(237,231,218,.7)'; g.font = '500 14px "PingFang SC",sans-serif'; g.textAlign = 'center';
        g.fillText(prop.name || key, 0, 50);
      }
      g.restore();
    }

    /* ---------------- 带样式的标题 / 浮动文字 ---------------- */
    function drawTitleFx(g, scene, seg, t, pal) {
      const fx = scene.titleFx;
      if (!fx || !fx.styled || !scene.title) return false;
      const t0 = seg.stmtStart != null ? seg.stmtStart : seg.start, t1 = seg.stmtEnd != null ? seg.stmtEnd : seg.end;
      const p = clamp((t - t0) / Math.max(1, t1 - t0), 0, 1);
      const text = String(scene.title);
      const size = fx.size || 72;
      let alpha = p < .12 ? p / .12 : p > .8 ? (1 - p) / .2 : 1, scale = 1, dx = 0, dy = 0, shown = text.length, rot = 0;
      const k = smooth(p, 0, .35);                         // 出场
      switch (fx.anim) {
        case 'typewriter': shown = Math.ceil(k * text.length); break;
        case 'pop': scale = k < 1 ? .4 + .6 * k + .14 * Math.sin(k * Math.PI) : 1; alpha *= Math.min(1, k * 3); break;
        case 'slide': dy = (1 - ease('out', k)) * 60; alpha *= k; break;
        case 'shake': dx = (seeded(Math.floor(t / 2), 41) - .5) * 10; dy = (seeded(Math.floor(t / 2), 42) - .5) * 8; break;
        case 'wave': dy = Math.sin(t * .25) * 8; rot = Math.sin(t * .2) * .02; break;
        case 'flash': alpha *= p < .5 ? 1 : .55 + .45 * Math.abs(Math.sin(t * .8)); scale = 1 + (1 - k) * .5; break;
        default: alpha *= k;                               // fade
      }
      if (shown <= 0 || alpha <= 0) return true;
      const out = text.slice(0, shown);
      g.save();
      g.globalAlpha *= clamp(alpha, 0, 1);
      g.translate(fx.x || W / 2, fx.y || H / 2); g.rotate(rot); g.scale(scale, scale);
      g.font = `600 ${size}px "Songti SC","Noto Serif SC","Source Han Serif SC","SimSun",serif`;
      g.textBaseline = 'middle';
      g.textAlign = fx.align === 'left' ? 'left' : fx.align === 'right' ? 'right' : 'center';
      const ax = g.textAlign === 'left' ? -W / 2 + 120 : g.textAlign === 'right' ? W / 2 - 120 : 0;
      const w = g.measureText(out).width;
      if (fx.style === 'box') {
        const pad = size * .45;
        const left = g.textAlign === 'left' ? ax - pad : g.textAlign === 'right' ? ax - w - pad : ax - w / 2 - pad;
        g.fillStyle = 'rgba(6,8,12,.62)'; g.beginPath(); g.roundRect(left, -size * .72 - pad * .4, w + pad * 2, size * 1.44 + pad * .8, 10); g.fill();
      }
      if (fx.style === 'shadow') { g.shadowColor = 'rgba(0,0,0,.75)'; g.shadowBlur = size * .35; g.shadowOffsetY = size * .1; }
      if (fx.style === 'stroke') { g.lineJoin = 'round'; g.strokeStyle = 'rgba(0,0,0,.85)'; g.lineWidth = Math.max(3, size * .12); g.strokeText(out, ax, dy); }
      g.fillStyle = fx.color || '#fff';
      g.fillText(out, ax, dy);
      g.restore();
      return true;
    }

    function drawSubtitle(g, seg, t, pal) {
      const text = MW.plain(seg.dialogue.text || '');
      if (!text) return;
      g.save();
      const size = 40;
      g.font = `400 ${size}px ${fontStack}`;
      const maxW = W - 300;
      const lines = layoutText(g, labelSpans(seg.dialogue.text), size, maxW, 34);
      const lh = Math.round(size * 1.5);
      const bh = lines.length * lh + 28;
      const by = H - 86 - bh;
      const grad = g.createLinearGradient(0, by, 0, by + bh);
      grad.addColorStop(0, 'rgba(5,6,8,0)'); grad.addColorStop(.35, 'rgba(5,6,8,.62)'); grad.addColorStop(1, 'rgba(5,6,8,.72)');
      g.fillStyle = grad; g.fillRect(0, by, W, bh);
      g.textAlign = 'left';
      let before = 0;
      const revealed = Math.min(999, Math.floor((t - seg.start) / 2) + 2);
      lines.forEach((l, i) => {
        drawRichChars(g, l, W / 2 - l.width / 2, by + 34 + i * lh, revealed, before, { color: '#F4EEDF' });
        before += l.chars.length;
      });
      g.restore();
    }

    function drawGrid(g) {
      g.save(); g.strokeStyle = 'rgba(237,231,218,.1)'; g.lineWidth = 1;
      for (let i = 1; i < 3; i++) { g.beginPath(); g.moveTo(W / 3 * i, 0); g.lineTo(W / 3 * i, H); g.stroke(); g.beginPath(); g.moveTo(0, H / 3 * i); g.lineTo(W, H / 3 * i); g.stroke(); }
      g.strokeStyle = 'rgba(228,180,95,.16)'; g.strokeRect(40, 40, W - 80, H - 80);
      g.restore();
    }
    function drawSafe(g) {
      g.save(); g.strokeStyle = 'rgba(127,179,213,.28)'; g.setLineDash([8, 8]); g.lineWidth = 2;
      const mx = W * .05, my = H * .05;
      g.strokeRect(mx, my, W - mx * 2, H - my * 2);
      g.strokeStyle = 'rgba(127,179,213,.16)';
      g.strokeRect(W * .1, H * .1, W * .8, H * .8);
      g.setLineDash([]); g.restore();
    }

    return { drawReplay, drawTitle, drawProp, drawTitleFx, drawSubtitle, drawGrid, drawSafe };
  }

  MW.Features.Stage.createSceneOverlays = createSceneOverlays;
})();
