/* Layer: feature (stage)
 * Responsibility: Chat-history window bubble rendering (outer frame, clipped scrolling message list, avatars and nested bubbles).
 * Depends on: injected ctx { MW, clamp, getImage, drawBubble }.
 * Exposes: MW.Features.Stage.createBubbleChat(ctx) -> { drawChatWindow }.
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Stage = MW.Features.Stage || {};

  function createBubbleChat(ctx = {}) {
    const MW = ctx.MW || window.MW;
    const clamp = ctx.clamp || MW.clamp || ((v, a, b) => Math.max(a, Math.min(b, v)));
    const getImage = ctx.getImage;
    const drawBubble = ctx.drawBubble;

    function messageGeometry(m,cw){
      const img=m.image&&getImage(m.image)?.img;
      let w=img?.naturalWidth?(img.naturalWidth*(m.imageScale||1)):(m.w||0);
      let h=img?.naturalHeight?(img.naturalHeight*(m.imageScale||1)):(m.h||0);
      if(!img?.naturalWidth){
        const fs=Math.max(16,m.fontSize||30), chars=Math.max(1,Array.from(m.text||'').length);
        const cols=Math.max(6,Math.min(28,Math.ceil(Math.sqrt(chars*1.8))));
        w=Math.min(cw.contentW,Math.max(240,cols*fs+56));
        const rows=Math.max(1,Math.ceil(chars/Math.max(1,Math.floor((w-56)/fs))));
        h=Math.max(66,rows*fs*(m.lineDistance||1.4)+42);
      }
      w=Math.min(cw.contentW,w||cw.contentW);
      h=Math.min(cw.contentH,h||100);
      return {w,h};
    }

    function drawChatWindow(g,b,seg,pal,t,appear){
      const cw=MW.FrameLayout.chatOf?.(b.source||b)||b.chatData;
      if(!cw)return false;
      const outer=b.image&&getImage(b.image);
      g.save();
      g.globalAlpha=appear*(b.alpha==null?1:b.alpha/100);
      if(outer?.ready){
        g.drawImage(outer.img,b.x,b.y,b.w,b.h);
      }else{
        g.fillStyle='rgba(12,14,18,.96)';
        g.beginPath();g.roundRect(b.x,b.y,Math.max(180,b.w),Math.max(160,b.h),10);g.fill();
        g.strokeStyle='rgba(232,215,180,.32)';g.lineWidth=2;g.stroke();
      }
      g.save();
      g.beginPath();g.rect(cw.contentX,cw.contentY,cw.contentW,cw.contentH);g.clip();
      const messages=cw.messages||[],sizes=messages.map(m=>messageGeometry(m.bubble,cw));
      const last=messages.at(-1),lastSize=sizes.at(-1),lastStart=last?.bubble?.startFrame??0;
      let bottom=cw.contentY+cw.contentH,hideLatest=false;
      if(last?.bubble?.effect==='run'&&t>=lastStart){
        const progress=clamp((t-lastStart)/Math.max(1,last.bubble.effectFrames||5),0,1);
        if(progress<1){hideLatest=true;bottom-=progress*((lastSize?.h||0)+cw.subDistance);}
      }
      for(let i=messages.length-1;i>=0;i--){
        if(hideLatest&&i===messages.length-1)continue;
        const m=messages[i],size=sizes[i],src=m.bubble;
        const msg={...src,persistent:true,chatHistory:undefined,x:0,y:0,w:size.w,h:size.h};
        msg.y=bottom-size.h;
        msg.x=m.align==='right'?cw.contentX+cw.contentW-size.w:cw.contentX;
        if(msg.y+cw.subDistance>=cw.contentY&&msg.y<=cw.contentY+cw.contentH)drawBubble(g,msg,seg,pal,t);
        const av=m.animation&&getImage(m.animation);
        if(av?.ready){
          const iw=av.img.naturalWidth||av.img.width,ih=av.img.naturalHeight||av.img.height;
          if(iw>0&&ih>0){
            const areaW=Math.max(1,cw.amRight-cw.amLeft),scale=Math.min(1,areaW/iw);
            const aw=iw*scale,ah=ih*scale;
            const ax=m.align==='right'?cw.x+cw.amRight-aw:cw.x+cw.amLeft;
            g.drawImage(av.img,ax,msg.y+size.h-ah,aw,ah);
          }
        }
        bottom-=size.h+cw.subDistance;
        if(bottom<cw.contentY-size.h)break;
      }
      g.restore();
      g.restore();
      return true;
    }

    return { drawChatWindow };
  }

  MW.Features.Stage.createBubbleChat = createBubbleChat;
})();
