/* 光学像素通道。每个预览尺寸复用一个离屏上下文。显卡不可用时仍可在 2D 画布上回放。 */
(function(MW){
  'use strict';
  const modes=['grade','lut','distort','sharpen','heat','ripple','crt','outline','halftone','dither','grain'];
  const vertex=`#version 300 es
    void main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0.,1.);}`;
  const fragment=`#version 300 es
    precision highp float;
    precision highp sampler3D;
    uniform sampler2D photo;
    uniform sampler3D palette;
    uniform int mode;
    uniform vec2 size,center;
    uniform float strength,clock,freq,scale,angle,levels,side;
    out vec4 pixel;
    float noise(vec2 v){vec3 q=fract(vec3(v.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
    float luma(vec3 a){return dot(a,vec3(.2126,.7152,.0722));}
    const vec2 design=vec2(1920.,1080.);
    void main(){
      vec2 uv=vec2(gl_FragCoord.x,size.y-gl_FragCoord.y)/size;
      vec4 a=texture(photo,uv); vec2 xy=uv*design;
      vec2 v=(uv-center)*vec2(1.777778,1.);float r=length(v);vec2 delta=uv-center;
      vec3 c=a.rgb;
      if(mode<=1){c=mix(c,texture(palette,(clamp(c,0.,1.)*(side-1.)+.5)/side).rgb,strength);}
      else if(mode==2){a=texture(photo,center+delta*(1.-.43*strength*r*r/(1.+r*r)));c=a.rgb;}
      else if(mode==4){
        vec2 w=xy/max(8.,scale);vec2 d=vec2(sin(w.y+clock*3.+sin(w.x)),cos(w.x*1.35-clock*2.+sin(w.y+clock)));
        a=texture(photo,uv+strength*d*vec2(17.,7.)/design);c=a.rgb;
      }else if(mode==5){a=texture(photo,uv+(delta/max(.001,r))*(.025*strength*sin(r*freq-clock*6.283)/(1.+r)));c=a.rgb;}
      else if(mode==6){
        vec2 p=uv-.5;vec2 q=uv+strength*p*dot(p,p)*.22;vec4 t=texture(photo,q);
        float scan=.89+.11*sin(xy.y*1.65+clock*3.)+.11*(noise(floor(xy)+floor(clock*24.))-.5)-dot(p,p)*.81;
        c=mix(c,clamp(t.rgb*scan,0.,1.)*float(all(lessThan(abs(q-.5),vec2(.5)))),strength);
      }else if(mode==3||mode==7){
        vec2 u=vec2(scale,0.)/design,d=vec2(0.,scale)/design;
        vec3 l=texture(photo,uv-u).rgb,h=texture(photo,uv+u).rgb,t=texture(photo,uv-d).rgb,b=texture(photo,uv+d).rgb;
        if(mode==3){vec3 avg=(l+h+t+b)*.25;c=strength>0.?c+strength*3.*(c-avg):mix(c,avg,-strength);}
        else{float edge=length(vec2(luma(l-h),luma(t-b)));c=mix(c,vec3(1.-smoothstep(.03,.34,edge)),strength);}
      }else if(mode==8){
        vec2 q=mat2(cos(angle),sin(angle),-sin(angle),cos(angle))*xy/scale;
        float d=length(fract(q)-.5);float radius=.67*sqrt(max(0.,1.-luma(c)));
        c=mix(c,vec3(.05,.055,.105)+vec3(.95,.92,.82)*smoothstep(radius-.04,radius+.04,d),strength);
      }else if(mode==9){
        ivec2 q=ivec2(floor(xy/scale))%4;
        const float bayer[16]=float[16](0.,8.,2.,10.,12.,4.,14.,6.,3.,11.,1.,9.,15.,7.,13.,5.);
        c=mix(c,floor(c*(levels-1.)+bayer[q.x+4*q.y]/16.)/(levels-1.),strength);
      }else if(mode==10){c+=strength*(noise(floor(xy/scale)+floor(clock*30.))-.5)*.5;}
      pixel=vec4(clamp(c,0.,1.),a.a);
    }`;
  function renderer(w,h){
    const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
    const gl=canvas.getContext('webgl2',{antialias:false,depth:false,stencil:false,premultipliedAlpha:false,preserveDrawingBuffer:false,powerPreference:MW.GPU?.on?'high-performance':'default'});
    if(!gl)return null;
    const program=gl.createProgram();
    for(const [type,src] of [[gl.VERTEX_SHADER,vertex],[gl.FRAGMENT_SHADER,fragment]]){
      const shader=gl.createShader(type);gl.shaderSource(shader,src);gl.compileShader(shader);
      if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program,shader);gl.deleteShader(shader);
    }
    gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);const loc={};for(const key of ['photo','palette','mode','size','center','strength','clock','freq','scale','angle','levels','side'])loc[key]=gl.getUniformLocation(program,key);
    gl.uniform1i(loc.photo,0);gl.uniform1i(loc.palette,1);gl.uniform2f(loc.size,w,h);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);
    for(const [i,t] of [gl.TEXTURE_2D,gl.TEXTURE_3D].entries()){
      gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(t,gl.createTexture());
      for(const u of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(t,u,gl.LINEAR);
      for(const u of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T,gl.TEXTURE_WRAP_R])gl.texParameteri(t,u,gl.CLAMP_TO_EDGE);
    }
    gl.texImage3D(gl.TEXTURE_3D,0,gl.RGB8,1,1,1,0,gl.RGB,gl.UNSIGNED_BYTE,new Uint8Array(3));
    gl.activeTexture(gl.TEXTURE0);gl.texStorage2D(gl.TEXTURE_2D,1,gl.RGBA8,w,h);
    let previous;
    canvas.addEventListener('webglcontextlost',e=>e.preventDefault());
    canvas.addEventListener('webglcontextrestored',()=>contexts.delete(w));
    return (g,src,i,p,clock,map)=>{
      if(gl.isContextLost())return false;
      if(map&&previous!==map){
        gl.activeTexture(gl.TEXTURE1);const n=map.n;gl.texImage3D(gl.TEXTURE_3D,0,gl.RGB8,n,n,n,0,gl.RGB,gl.UNSIGNED_BYTE,map.bytes);
        gl.activeTexture(gl.TEXTURE0);previous=map;gl.uniform1f(loc.side,n);
      }
      gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGBA,gl.UNSIGNED_BYTE,src);
      gl.uniform1i(loc.mode,i);gl.uniform2f(loc.center,p.cx,p.cy);
      gl.uniform1f(loc.strength,p.amount);gl.uniform1f(loc.clock,clock);gl.uniform1f(loc.freq,p.freq||1);
      gl.uniform1f(loc.scale,p.scale||1);gl.uniform1f(loc.angle,p.angle*Math.PI/180||0);gl.uniform1f(loc.levels,Math.round(p.levels||3));
      gl.drawArrays(gl.TRIANGLES,0,3);if(gl.isContextLost())return false;
      g.clearRect(0,0,1920,1080);g.drawImage(canvas,0,0,1920,1080);return true;
    };
  }
  const contexts=new Map(),bayer=[0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5];
  function software(g,i,p,clock,map){
    const w=g.canvas.width,h=g.canvas.height,buf=g.getImageData(0,0,w,h),dst=buf.data,a=p.amount;
    if(map)MW.FilmColor.pixels(dst,map,a);
    else{
      const orig=dst.slice(),sx=1920/w,sy=1080/h,scale=p.scale||1,lv=Math.round(p.levels||3)-1;
      const c=Math.cos(p.angle*Math.PI/180||0),s=Math.sin(p.angle*Math.PI/180||0),idx=(x,y)=>4*(Math.max(0,Math.min(w-1,Math.round(x)))+w*Math.max(0,Math.min(h-1,Math.round(y))));
      let seed=(Math.floor(clock*30)+1)*487;
      for(let y=0,base=0;y<h;y++)for(let x=0;x<w;x++,base+=4){
        const X=x*sx,Y=y*sy,u=x/w-p.cx,v=y/h-p.cy,rr=3.16049*u*u+v*v;
        if(i===2||i===5||i===4||i===6){
          let src;
          if(i===4)src=idx(x+a*17/sx*Math.sin(Y/scale+3*clock+Math.sin(X/scale)),y+a*7/sy*Math.cos(X/scale*1.35-clock*2+Math.sin(Y/scale+clock)));
          else{const r=Math.sqrt(rr),d=i===2?-.43*a*rr/(1+rr):i===5?.025*a*Math.sin(r*p.freq-clock*6.283)/((1+r)*Math.max(.001,r)):.22*a*rr;src=idx(x+w*u*d,y+h*v*d);}
          const amount=i===6?1-a*(.11-.11*Math.sin(Y*1.65+clock*3)+.32*rr):1;
          for(let j=0;j<3;j++)dst[base+j]=orig[src+j]*amount;dst[base+3]=orig[src+3];
        }else if(i===3||i===7){
          const r=Math.max(1,Math.round(scale/sx)),L=idx(x-r,y),R=idx(x+r,y),T=idx(x,y-r),B=idx(x,y+r);
          const edge=255-Math.min(255,Math.hypot(orig[L+1]-orig[R+1],orig[T+1]-orig[B+1])*4);
          for(let j=0;j<3;j++){const avg=(orig[L+j]+orig[R+j]+orig[T+j]+orig[B+j])/4,q=base+j;dst[q]+=i===3?(a>0?3:1)*a*(orig[q]-avg):a*(edge-orig[q]);}
        }else if(i===8){const dx=(X*c-Y*s)/scale,dy=(X*s+Y*c)/scale,lum=(orig[base]*.21+orig[base+1]*.72+orig[base+2]*.07)/255;
          const print=Math.hypot(dx-Math.floor(dx)-.5,dy-Math.floor(dy)-.5)<.67*Math.sqrt(Math.max(0,1-lum))?16:245;
          for(let j=0;j<3;j++)dst[base+j]+=a*(print-orig[base+j]);
        }else if(i===9){const d=bayer[(Math.floor(X/scale)%4)+4*(Math.floor(Y/scale)%4)]/16;
          for(let j=base;j<base+3;j++)dst[j]+=a*(Math.floor(orig[j]*lv/255+d)*255/lv-orig[j]);
        }else{seed=(Math.imul(seed,1664525)+1013904223)>>>0;const delta=a*((seed>>>24)-128)*.5;for(let j=0;j<3;j++)dst[base+j]+=delta;}
      }
    }
    g.putImageData(buf,0,0);
  }
  function draw(g,src,kind,p,clock){
    const i=modes.indexOf(kind);if(i<0)return false;
    const map=i<=1?MW.FilmColor.table(p):null;
    if(!p.amount||i<=1&&!map)return true;
    const w=src.width,h=src.height;
    try{
      if(!contexts.has(w))contexts.set(w,renderer(w,h));
      if(contexts.get(w)?.(g,src,i,p,clock,map))return true;
    }catch(error){contexts.set(w,null);console.warn('改用画布调色：',error.message);}
    software(g,i,p,clock,map);return true;
  }
  MW.LensPixels={draw,accelerated:w=>!!contexts.get(w)};
})(window.MW);
