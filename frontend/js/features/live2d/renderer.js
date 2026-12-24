/* Layer: Feature (Live2D)
 * Responsibility: Isolated WebGL renderer with mask FBO, inverted mask, blend modes, and uPma shader.
 * Depends on: ctx.{MW, fail, sample}.
 * Exposes: MW.Features.Live2D.createRenderer(ctx) -> { renderer, createTexture, paint, isLost }.
 */
(function(){
  'use strict';
  const MW=window.MW=window.MW||{};
  MW.Features=MW.Features||{};
  MW.Features.Live2D=MW.Features.Live2D||{};

  const VS='attribute vec2 aPos;attribute vec2 aUv;uniform mat4 uMvp;varying vec2 vUv;void main(){gl_Position=uMvp*vec4(aPos,0.0,1.0);vUv=aUv;}';
  const FS_MASK='precision mediump float;varying vec2 vUv;uniform sampler2D uTex;void main(){float a=texture2D(uTex,vUv).a;gl_FragColor=vec4(a,a,a,a);}';
  const FS_MAIN=`precision mediump float;
    varying vec2 vUv;
    uniform sampler2D uTex;
    uniform sampler2D uMask;
    uniform float uOpacity;
    uniform float uHasMask;
    uniform float uInvertMask;
    uniform float uPma;
    uniform vec4 uMul;
    uniform vec4 uScr;
    uniform vec2 uRes;
    void main(){
      vec4 tex=texture2D(uTex,vUv);
      if(uPma>0.5&&tex.a>0.0001)tex.rgb/=tex.a;
      tex.rgb*=uMul.rgb;
      tex.rgb=clamp(tex.rgb+uScr.rgb-(tex.rgb*uScr.rgb),0.0,1.0);
      tex.rgb*=tex.a;
      tex*=uOpacity;
      if(uHasMask>0.5){
        float m=texture2D(uMask,gl_FragCoord.xy/uRes).a;
        tex*=mix(m,1.0-m,uInvertMask);
      }
      gl_FragColor=tex;
    }`;

  MW.Features.Live2D.createRenderer=function(ctx){
    const {fail,sample}=ctx;
    let gpu=null;

    function compile(gl,type,src){
      const sh=gl.createShader(type);gl.shaderSource(sh,src);gl.compileShader(sh);
      if(!gl.getShaderParameter(sh,gl.COMPILE_STATUS))fail(gl.getShaderInfoLog(sh)||'WebGL shader error');
      return sh;
    }
    function link(gl,vs,fs){
      const p=gl.createProgram();gl.attachShader(p,compile(gl,gl.VERTEX_SHADER,vs));gl.attachShader(p,compile(gl,gl.FRAGMENT_SHADER,fs));gl.linkProgram(p);
      if(!gl.getProgramParameter(p,gl.LINK_STATUS))fail(gl.getProgramInfoLog(p)||'WebGL link error');
      return p;
    }
    function renderer(){
      if(gpu)return gpu;
      const canvas=document.createElement('canvas');
      const gl=canvas.getContext('webgl',{alpha:true,antialias:true,premultipliedAlpha:true,preserveDrawingBuffer:true});
      if(!gl)fail('当前环境无法启动 WebGL，请启用图形加速后重试');
      gl.disable(gl.DITHER);gl.disable(gl.DEPTH_TEST);gl.disable(gl.CULL_FACE);
      canvas.addEventListener('webglcontextlost',e=>e.preventDefault());
      canvas.addEventListener('webglcontextrestored',()=>{gl.disable(gl.DITHER);MW.Stage?.invalidate();});
      const progMain=link(gl,VS,FS_MAIN),progMask=link(gl,VS,FS_MASK);
      const posBuf=gl.createBuffer(),uvBuf=gl.createBuffer(),idxBuf=gl.createBuffer();
      const maskFbo=gl.createFramebuffer(),maskTex=gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D,maskTex);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,512,512,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
      gl.bindFramebuffer(gl.FRAMEBUFFER,maskFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,maskTex,0);
      gl.bindFramebuffer(gl.FRAMEBUFFER,null);
      gpu={
        canvas,gl,progMain,progMask,posBuf,uvBuf,idxBuf,maskFbo,maskTex,maskW:512,maskH:512,
        locM:{
          aPos:gl.getAttribLocation(progMain,'aPos'),aUv:gl.getAttribLocation(progMain,'aUv'),
          uMvp:gl.getUniformLocation(progMain,'uMvp'),uTex:gl.getUniformLocation(progMain,'uTex'),
          uMask:gl.getUniformLocation(progMain,'uMask'),uOpacity:gl.getUniformLocation(progMain,'uOpacity'),
          uHasMask:gl.getUniformLocation(progMain,'uHasMask'),uInvertMask:gl.getUniformLocation(progMain,'uInvertMask'),
          uPma:gl.getUniformLocation(progMain,'uPma'),
          uMul:gl.getUniformLocation(progMain,'uMul'),uScr:gl.getUniformLocation(progMain,'uScr'),
          uRes:gl.getUniformLocation(progMain,'uRes'),
        },
        locK:{
          aPos:gl.getAttribLocation(progMask,'aPos'),aUv:gl.getAttribLocation(progMask,'aUv'),
          uMvp:gl.getUniformLocation(progMask,'uMvp'),uTex:gl.getUniformLocation(progMask,'uTex'),
        },
      };
      return gpu;
    }
    function ensureMaskSize(g,w,h){
      if(g.maskW===w&&g.maskH===h)return;
      const {gl}=g;g.maskW=w;g.maskH=h;
      gl.bindTexture(gl.TEXTURE_2D,g.maskTex);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,w,h,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
    }
    function orthoMvp(v){
      const sx=2/Math.max(1e-5,v.spanX),sy=2/Math.max(1e-5,v.spanY);
      return new Float32Array([sx,0,0,0, 0,sy,0,0, 0,0,1,0, -v.cx*sx,-v.cy*sy,0,1]);
    }
    function drawMesh(g,D,i,loc){
      const {gl}=g;
      gl.bindBuffer(gl.ARRAY_BUFFER,g.posBuf);gl.bufferData(gl.ARRAY_BUFFER,D.vertexPositions[i],gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(loc.aPos);gl.vertexAttribPointer(loc.aPos,2,gl.FLOAT,false,0,0);
      gl.bindBuffer(gl.ARRAY_BUFFER,g.uvBuf);gl.bufferData(gl.ARRAY_BUFFER,D.vertexUvs[i],gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(loc.aUv);gl.vertexAttribPointer(loc.aUv,2,gl.FLOAT,false,0,0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER,g.idxBuf);gl.bufferData(gl.ELEMENT_ARRAY_BUFFER,D.indices[i],gl.DYNAMIC_DRAW);
      gl.drawElements(gl.TRIANGLES,D.indices[i].length,gl.UNSIGNED_SHORT,0);
    }
    function createTexture(gl,image){
      const tex=gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D,tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL,false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,image);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
      return tex;
    }
    function paint(model,opts,seconds){
      const g=renderer(),{gl,canvas}=g,{view:v}=model;
      if(gl.isContextLost())fail('Live2D 图形设备暂时不可用');
      sample(model,opts,seconds);
      if(canvas.width!==v.w||canvas.height!==v.h){canvas.width=v.w;canvas.height=v.h;}
      ensureMaskSize(g,v.w,v.h);
      const mvp=orthoMvp(v);
      const D=model.rig.drawables,orders=model.rig.getRenderOrders();
      const orderIdx=Array.from({length:D.count},(_,i)=>i).sort((a,b)=>orders[a]-orders[b]);
      gl.bindFramebuffer(gl.FRAMEBUFFER,null);
      gl.viewport(0,0,v.w,v.h);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      for(const i of orderIdx){
        if(!(D.dynamicFlags[i]&1)||D.opacities[i]<=0.001||!D.indices[i].length)continue;
        const tex=model.textures[D.textureIndices[i]];if(!tex)continue;
        const masks=D.masks[i],hasMask=masks&&masks.length>0;
        if(hasMask){
          gl.bindFramebuffer(gl.FRAMEBUFFER,g.maskFbo);
          gl.viewport(0,0,v.w,v.h);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);
          gl.useProgram(g.progMask);gl.uniformMatrix4fv(g.locK.uMvp,false,mvp);
          gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
          gl.activeTexture(gl.TEXTURE0);gl.uniform1i(g.locK.uTex,0);
          for(const mi of masks){
            if(mi<0||mi>=D.count||!D.indices[mi].length)continue;
            const mtex=model.textures[D.textureIndices[mi]];if(!mtex)continue;
            gl.bindTexture(gl.TEXTURE_2D,mtex);drawMesh(g,D,mi,g.locK);
          }
          gl.bindFramebuffer(gl.FRAMEBUFFER,null);
          gl.viewport(0,0,v.w,v.h);
        }
        gl.useProgram(g.progMain);
        gl.uniformMatrix4fv(g.locM.uMvp,false,mvp);
        gl.uniform2f(g.locM.uRes,v.w,v.h);
        gl.uniform1f(g.locM.uOpacity,D.opacities[i]);
        gl.uniform1f(g.locM.uHasMask,hasMask?1:0);
        gl.uniform1f(g.locM.uInvertMask,(D.constantFlags[i]&8)?1:0);
        gl.uniform1f(g.locM.uPma,model.pmaMode==='pma'?1:0);
        const o=i*4;
        gl.uniform4f(g.locM.uMul,D.multiplyColors[o],D.multiplyColors[o+1],D.multiplyColors[o+2],D.multiplyColors[o+3]);
        gl.uniform4f(g.locM.uScr,D.screenColors[o],D.screenColors[o+1],D.screenColors[o+2],D.screenColors[o+3]);
        const cf=D.constantFlags[i];
        if(cf&1)gl.blendFunc(gl.ONE,gl.ONE);
        else if(cf&2)gl.blendFunc(gl.DST_COLOR,gl.ONE_MINUS_SRC_ALPHA);
        else gl.blendFunc(gl.ONE,gl.ONE_MINUS_SRC_ALPHA);
        gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,tex);gl.uniform1i(g.locM.uTex,0);
        gl.activeTexture(gl.TEXTURE1);gl.bindTexture(gl.TEXTURE_2D,g.maskTex);gl.uniform1i(g.locM.uMask,1);
        drawMesh(g,D,i,g.locM);
      }
      return canvas;
    }

    return {renderer,createTexture,paint,isLost:()=>!!gpu?.gl.isContextLost()};
  };
})();
