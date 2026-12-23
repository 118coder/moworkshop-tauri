/* Layer: feature (stage)
 * Responsibility: Shared text/bubble sampling helpers for media panels, PR text PNG export and DynamicBubble previews.
 * Depends on: injected ctx { MW, clamp, makeCanvas, customFontFamily, layoutText, drawRichChars, drawHpLabel, bubblePlan, headerBubble, baselineOffset, dynamicBubbleMetrics, drawDynamicNineSlice }.
 * Exposes: MW.Features.Stage.createBubbleSamples(ctx) -> { textSample, paintBubbleSample, dynamicSample, paintDynamicSample, renderBubbleTextPng, measureBubbleText }.
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Stage = MW.Features.Stage || {};

  function createBubbleSamples(ctx = {}) {
    const MW = ctx.MW || window.MW;
    const clamp = ctx.clamp || MW.clamp || ((v, a, b) => Math.max(a, Math.min(b, v)));
    const makeCanvas = ctx.makeCanvas;
    const customFontFamily = ctx.customFontFamily;
    const layoutText = ctx.layoutText;
    const drawRichChars = ctx.drawRichChars;
    const drawHpLabel = ctx.drawHpLabel;
    const bubblePlan = ctx.bubblePlan;
    const headerBubble = ctx.headerBubble;
    const baselineOffset = ctx.baselineOffset;
    const dynamicBubbleMetrics = ctx.dynamicBubbleMetrics;
    const drawDynamicNineSlice = ctx.drawDynamicNineSlice;

    // 只读测量：与 drawBubble 相同的排版/缩放规则，供坐标可视化与构图检查使用。
    // 不绘制、不改写任何对象或媒体。
    let _bubbleMeasureCtx = null;
    function measureBubbleText(b) {
      if (!_bubbleMeasureCtx) _bubbleMeasureCtx = makeCanvas(8, 8).getContext('2d');
      const g = _bubbleMeasureCtx;
      const base = {
        hasText: false, x: b.x || 0, y: b.y || 0, w: 0, h: 0, innerW: 0, available: 0, scale: 1, totalH: 0,
        lineCount: 0, maxLineW: 0, overflowX: false, overflowY: false, fontSize: b.fontSize || 34, lineLimit: b.lineLimit || 0,
      };
      if (b.mainHpStyle) return base;
      const {rows,angle,left,top,scale,innerW,available,totalH,vShift,fontSize,customMargins}=bubblePlan(g,b);
      if(!rows.some(r=>r.line.chars.length))return base;
      // 逐行变换四角，不能把居中短句的左边界误报为文本框左边界。
      const c=Math.cos(angle)*scale,d=Math.sin(angle)*scale;
      let x=Infinity,y=Infinity,right=-Infinity,bottom=-Infinity,maxLineW=0;
      for(const row of rows){
        maxLineW=Math.max(maxLineW,row.line.width);
        for(const u of [row.x,row.x+row.line.width])for(const v of [row.y,row.y+row.h]){
          const px=base.x+left+c*u-d*v,py=base.y+top+d*u+c*v;
          x=Math.min(x,px);right=Math.max(right,px);y=Math.min(y,py);bottom=Math.max(bottom,py);
        }
      }
      const overX=Math.max(0,base.x-x,right-base.x-b.w,maxLineW*scale-innerW);
      const overY=Math.max(0,base.y-y,bottom-base.y-b.h,totalH*scale-available);
      return {hasText:true,x,y,w:right-x,h:bottom-y,innerW,available,scale,totalH,lineCount:rows.length,maxLineW,
        overX,overY,overflowX:overX>.5,overflowY:overY>.5,fontSize,lineLimit:b.lineLimit||0,textLeft:left,textTop:top,vShift,customMargins};
    }

    // All material samples use the same Canvas text painter as the actual stage.
    function textSample(obj,text){
      const a=obj.args||{},appearance=MW.Rules.call('textStyle',{type:obj.type,args:a});
      const fs=clamp(Number(a.fontsize??a.font_size)||40,1,500),family=customFontFamily(a.fontfile||a.font_file);
      const canvas=document.createElement('canvas'),g=canvas.getContext('2d');
      const glyphs=Object.fromEntries((a.sub_key||[]).map((key,i)=>[key,(a.sub_icon||[])[i]||'']));
      const spans=MW.parseRich(text,obj.type==='RichText'?glyphs:undefined),limit=Math.max(1,Number(a.line_limit)||20);
      const lines=layoutText(g,spans,fs,Math.min(8192,fs*limit),limit,Number(a.scale)||1,family);
      const strokes=Array.isArray(appearance.strokes)&&appearance.strokes.length?appearance.strokes:[{width:appearance.strokeWidth||0,dx:appearance.dx||0,dy:appearance.dy||0}];
      const maxStroke=Math.max(0,...strokes.map(st=>Math.max(0,+st.width||0)*2));
      const shadeP=appearance.shadow?Math.max(Math.abs(appearance.shadow.dx||0),Math.abs(appearance.shadow.dy||0))+ (appearance.shadow.blur||0):0;
      const glowP=appearance.glow?Math.max(0,appearance.glow.size||0):0;
      const pad=Math.ceil(maxStroke+shadeP+glowP+fs*.3+4),heights=lines.map(l=>Math.max(fs,...l.chars.map(c=>c.size))*1.5);
      canvas.width=Math.min(8192,Math.max(1,Math.ceil(Math.max(1,...lines.map(l=>l.width))+pad*2)));
      canvas.height=Math.min(8192,Math.max(1,Math.ceil(heights.reduce((a,b)=>a+b,0)+pad*2)));
      let y=pad,before=0;for(let i=0;i<lines.length;i++){drawRichChars(g,lines[i],pad,y+heights[i]*.6,null,before,{family,color:appearance.color,textStyle:appearance});y+=heights[i];before+=lines[i].chars.length;}
      return {url:canvas.toDataURL(),width:canvas.width,height:canvas.height,pad};
    }
    // 素材页保留可读文本和定位手柄，但实际字形与舞台走同一排版器和画笔。
    function paintBubbleSample(canvas,b){
      const g=canvas.getContext('2d');
      const {rows,family}=bubblePlan(g,b);
      const ts=b.textStyle||{};
      const tsStrokes=Array.isArray(ts.strokes)&&ts.strokes.length?ts.strokes:[{width:ts.strokeWidth||0}];
      const pad=Math.ceil(b.fontSize+Math.max(0,...tsStrokes.map(st=>Math.max(0,+st.width||0)*2))+(ts.glow?.size||0)+(ts.shadow?Math.abs(ts.shadow.dx||0)+Math.abs(ts.shadow.dy||0)+(ts.shadow.blur||0):0));
      const x=Math.floor(Math.min(0,...rows.map(r=>r.x)))-pad;
      const y=Math.floor(Math.min(0,...rows.map(r=>r.y)))-pad;
      const w=Math.ceil(Math.max(1,...rows.map(r=>r.x+r.line.width)))+pad-x;
      const h=Math.ceil(Math.max(1,...rows.map(r=>r.y+r.h)))+pad-y;
      if(!Number.isFinite(w*h)||w>8192||h>8192||w*h>8388608)return false;
      canvas.width=w;canvas.height=h;
      canvas.style.cssText=`position:absolute;left:${x}px;top:${y}px;width:${w}px;height:${h}px;pointer-events:none`;
      g.translate(-x,-y);
      if(b.mainHpStyle&&drawHpLabel(g,b.mainHpStyle,b.text,0,0,b.align||'left'))return true;
      for(const row of rows)drawRichChars(g,row.line,row.x,row.baseline,null,0,{family,color:b.textColor,textStyle:b.textStyle});
      return true;
    }
    // 素材页 DynamicBubble 预览：按 Echo DynamicBubble.draw() 的九宫/撑开尺寸计算测试文本版面。
    function dynamicSample(geom, text, imgW, imgH) {
      if (!geom) return null;
      const g = _bubbleMeasureCtx || (_bubbleMeasureCtx = makeCanvas(8, 8).getContext('2d'));
      const b = { ...geom, text: text || '', spans: MW.parseRich(text || '') };
      const lay = dynamicBubbleMetrics(g, b, { naturalWidth: imgW, naturalHeight: imgH });
      const h = Array.isArray(geom.headers) && geom.headers.length ? geom.headers[0] : null;
      const hx0 = h ? (Number(h.x) || 0) : 0, hy0 = h ? (Number(h.y) || 0) : 0;
      return {
        mw: lay.mw, mh: lay.mh, x1: lay.x1, y1: lay.y1, x2: lay.x2, y2: lay.y2, xlim: lay.xlim, ylim: lay.ylim,
        W: lay.W, H: lay.H,
        headerX: hx0 > lay.x2 ? hx0 - lay.x2 + lay.x1 + lay.xlim : hx0,
        headerY: hy0 > lay.y2 ? hy0 - lay.y2 + lay.y1 + lay.ylim : hy0,
        fillMode: geom.fillMode || 'stretch',
      };
    }
    function paintDynamicSample(canvas, img, lay) {
      if (!canvas || !img || !lay || !(lay.W > 0) || !(lay.H > 0)) return false;
      canvas.width = lay.W; canvas.height = lay.H;
      const g = canvas.getContext('2d');
      g.clearRect(0, 0, lay.W, lay.H);
      drawDynamicNineSlice(g, img, 0, 0, lay, lay.fillMode || 'stretch');
      return true;
    }
    // PR 工程文字轨 PNG：把气泡的文字层（头像/名字/主文本）按 XML `<file>` 尺寸画到透明底，
    // 与 drawBubble 共用 bubblePlan / drawRichChars 排版和画笔；坐标以气泡左上角 (0,0) 为原点。
    function renderBubbleTextPng(b,width,height){
      if(!b)return '';
      const bw=Math.max(1,Number(b.w)||Number(width)||1),bh=Math.max(1,Number(b.h)||Number(height)||1);
      const w=Math.max(1,Math.round(Number(width)||bw)),h=Math.max(1,Math.round(Number(height)||bh));
      if(w>8192||h>8192||w*h>33554432)return '';
      const canvas=makeCanvas(w,h),g=canvas.getContext('2d');
      g.scale(w/bw,h/bh);
      const o={...b,x:0,y:0};
      g.textBaseline='alphabetic';
      const headerSlots=Array.isArray(o.headers)&&o.headers.length?o.headers:null;
      const imageMode=!!(o.image&&!MW.isBuiltinMedia?.(o.image));
      if(headerSlots&&(imageMode||o.isDynamic||o.shape==='none'||headerSlots.length>1||headerSlots[0]?.hpStyle)){
        for(const hd of headerSlots){
          if(!hd.text&&!hd.hpStyle)continue;
          g.save();g.translate(hd.x||0,hd.y||0);
          if(hd.rotate)g.rotate((hd.rotate*Math.PI)/180);
          if(hd.hpStyle&&drawHpLabel(g,hd.hpStyle,hd.text,0,0,hd.align||'left')){g.restore();continue;}
          const plan=bubblePlan(g,headerBubble(hd,o));
          g.textAlign='left';let before=0;
          for(const {line,x,baseline} of plan.rows.slice(0,1)){
            drawRichChars(g,line,x,baseline,null,before,{family:plan.family,color:hd.color||o.headerColor||'#b08968',textStyle:hd.textStyle});
            before+=line.chars.length;
          }
          g.restore();
        }
      }else if(imageMode&&headerSlots&&o.header){
        const hf=o.headerFontSize||46,family=customFontFamily(o.font);
        g.save();g.font=`400 ${hf}px ${family}`;g.fillStyle=o.headerColor||'#b08968';g.textAlign='left';
        const hx=o.headerX??0;
        g.fillText(o.header,hx,(o.headerY??0)+baselineOffset(g,family,hf),Math.max(1,bw-hx-12));
        g.restore();
      }else if(o.namePlate&&o.header){
        g.save();g.font='600 24px "Songti SC",serif';
        const nw=Math.min(bw-24,Math.max(1,g.measureText(o.header).width+34));
        const nx=o.tail==='right'?bw-nw-6:18,ny=0;
        g.fillStyle='rgba(18,20,24,.94)';g.beginPath();g.roundRect(nx,ny,nw,36,6);g.fill();
        g.fillStyle='#b08968';g.fillRect(nx,ny,4,36);
        g.fillStyle='#EDE7DA';g.textAlign='left';g.textBaseline='middle';
        g.fillText(o.header,nx+16,ny+19,Math.max(1,nw-28));
        g.restore();
        g.textBaseline='alphabetic';
      }
      const {rows,lines,angle,left,top,scale,family}=bubblePlan(g,o);
      g.save();g.translate(left,top);
      if(angle)g.rotate(angle);
      g.scale(scale,scale);g.textAlign='left';
      if(o.mainHpStyle&&drawHpLabel(g,o.mainHpStyle,o.text,0,0,o.align||'left')){g.restore();return canvas.toDataURL('image/png');}
      let before=0;
      rows.forEach(({line,x,baseline})=>{
        drawRichChars(g,line,x,baseline,null,before,{color:o.textColor||'#221E1A',textStyle:o.textStyle,family});
        before+=line.chars.length;
      });
      g.restore();
      return canvas.toDataURL('image/png');
    }

    return { textSample, paintBubbleSample, dynamicSample, paintDynamicSample, renderBubbleTextPng, measureBubbleText };
  }

  MW.Features.Stage.createBubbleSamples = createBubbleSamples;
})();
