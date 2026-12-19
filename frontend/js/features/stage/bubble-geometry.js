/* Layer: feature (stage)
 * Responsibility: Canvas path geometry for speech bubbles (rounded rectangle with mirrored tail).
 * Depends on: injected { width } (stage controller passes W=1920).
 * Exposes: MW.Features.Stage.createBubbleGeometry(ctx) -> { bubblePath }.
 */
(function () {
  'use strict';
  const MW = (window.MW = window.MW || {});
  MW.Features = MW.Features || {};
  MW.Features.Stage = MW.Features.Stage || {};

  function createBubbleGeometry(ctx = {}) {
    const W = Number(ctx.width) || 1920;

    function bubblePath(g, b, radius, tailSize) {
      const { x, y, w, h } = b;
      // 顺着外轮廓经过尾巴，两侧完全镜像。不可在画完右下角后折返到右侧，
      // 否则连到左下角的曲线会横切正文，留下三角形缺口。
      const r = Math.min(radius,w/2,h/2),bottom=y+h,right=x+w;
      const mid=y+h*.58,half=Math.max(0,Math.min(tailSize*.68,h*.42-r));
      g.beginPath();g.moveTo(x+r,y);
      g.lineTo(right-r,y);g.quadraticCurveTo(right,y,right,y+r);
      if(half&&b.tail==='right'&&right<W){
        g.lineTo(right,mid-half);g.lineTo(Math.min(W-1,right+tailSize),mid+half*.66);g.lineTo(right,mid+half);
      }
      g.lineTo(right,bottom-r);g.quadraticCurveTo(right,bottom,right-r,bottom);
      g.lineTo(x+r,bottom);g.quadraticCurveTo(x,bottom,x,bottom-r);
      if(half&&b.tail==='left'&&x>0){
        g.lineTo(x,mid+half);g.lineTo(Math.max(1,x-tailSize),mid+half*.66);g.lineTo(x,mid-half);
      }
      g.lineTo(x,y+r);g.quadraticCurveTo(x,y,x+r,y);
      g.closePath();
    }

    return { bubblePath };
  }

  MW.Features.Stage.createBubbleGeometry = createBubbleGeometry;
})();
