/* 晴窗调色表。RGB 顺序：红最快、蓝最慢。自定义色表内嵌在合成行，换电脑无需再找源文件。 */
(function(MW){
  'use strict';
  const clamp=x=>Math.min(1,Math.max(0,x)), byte=x=>Math.round(clamp(x)*255);
  const looks=['原始色彩','室内暖调','冷夜色调','棕褐回忆','胶片暖黄','褪色回忆','复古港风','青橙电影','黄昏金调','月夜蓝调','阴郁冷灰','经典黑白','高反差黑白','清新日系','樱花粉调','森林绿调','赛博霓虹','梦境柔光'];
  // 每个预设分别控制饱和度、黑白场、对比度、阴影色与高光色；先铺成一张真正的 3D 色表。
  const recipes=[
    [1,1,[0,0,0],[1,1,1]], [1.05,1.01,[.05,.018,0],[1.09,1.01,.85]], [.79,1.05,[.005,.026,.08],[.61,.79,1.02]],
    [0,.94,[.10,.05,.012],[1.12,.93,.65]], [.88,1.08,[.055,.034,.014],[1.12,1.05,.78]], [.56,.87,[.11,.096,.095],[1.02,.967,.876]],
    [1.24,1.16,[.015,.105,.094],[1.11,.93,.72]], [1.16,1.12,[0,.092,.129],[1.18,.958,.79]], [1.12,1.02,[.092,.032,.047],[1.18,.88,.55]],
    [.67,1.11,[.014,.029,.082],[.47,.672,.987]], [.38,1.13,[.04,.072,.095],[.765,.81,.862]], [0,1,[0,0,0],[1,1,1]],
    [0,1.58,[0,0,0],[1,1,1]], [.81,.92,[.072,.112,.114],[1.04,1.08,1.04]], [.88,.96,[.159,.068,.098],[1.12,.954,1.015]],
    [1.08,1.06,[.012,.083,.048],[.855,1.076,.852]], [1.55,1.26,[.09,.016,.205],[1.13,.845,1.16]], [.74,.82,[.119,.088,.173],[1.15,1.075,1.14]]
  ];
  function build(n,pixel){
    const bytes=new Uint8Array(n*n*n*3);let i=0;
    for(let b=0;b<n;b++)for(let g=0;g<n;g++)for(let r=0;r<n;r++){
      const a=pixel(r/(n-1),g/(n-1),b/(n-1));for(let c=0;c<3;c++)bytes[i++]=byte(a[c]);
    }
    return {n,bytes};
  }
  function look(i){
    const [sat,contrast,low,high]=recipes[i];
    return build(17,(r,g,b)=>{
      const y=.2126*r+.7152*g+.0722*b;
      return [r,g,b].map((v,j)=>{
        const u=((v-y)*sat+y-.5)*contrast+.5;
        return low[j]+u*(high[j]-low[j]);
      });
    });
  }
  function basic(p){
    const exp=2**p.exposure,gain=1+p.contrast,offset=p.brightness,white=p.warmth*.18;
    return build(33,(r,g,b)=>{
      const y=.2126*r+.7152*g+.0722*b;
      const rgb=[r,g,b].map((v,i)=>((y+(v-y)*p.saturation)*exp-.5)*gain+.5+offset+(1-i)*white);
      if(p.tone==='原色')return rgb;
      const l=.2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2];
      return rgb.map((v,j)=>v+(l*(p.tone==='棕褐'?[1.17,.98,.74][j]:1)-v)*p.mix);
    });
  }
  function sample(out,a,n,r,g,b){
    const x=clamp(r)*(n-1),y=clamp(g)*(n-1),z=clamp(b)*(n-1);
    const x0=Math.min(n-2,Math.floor(x)),y0=Math.min(n-2,Math.floor(y)),z0=Math.min(n-2,Math.floor(z));
    const dx=x-x0,dy=y-y0,dz=z-z0,row=n*3,slice=row*n,base=z0*slice+y0*row+x0*3;
    for(let j=0;j<3;j++){
      const m=base+j,h=m+slice;
      const lo=(a[m]*(1-dx)+a[m+3]*dx)*(1-dy)+(a[m+row]*(1-dx)+a[m+row+3]*dx)*dy;
      const hi=(a[h]*(1-dx)+a[h+3]*dx)*(1-dy)+(a[h+row]*(1-dx)+a[h+row+3]*dx)*dy;
      out[j]=lo+(hi-lo)*dz;
    }
    return out;
  }
  function pack(n,data,lo=[0,0,0],hi=[1,1,1]){
    if(data.length!==3*n**3||lo.some((v,i)=>v>=hi[i]))throw Error('色表的行数或输入范围不正确');
    const out=[],{n:size,bytes}=build(Math.min(n,33),(r,g,b)=>sample(out,data,n,(r-lo[0])/(hi[0]-lo[0]),(g-lo[1])/(hi[1]-lo[1]),(b-lo[2])/(hi[2]-lo[2])));
    let s='';for(let j=0;j<bytes.length;j+=8192)s+=String.fromCharCode(...bytes.subarray(j,j+8192));
    return size+':'+btoa(s);
  }
  function cube(text){
    let n=0,lo=[0,0,0],hi=[1,1,1],count=0,values;
    for(const raw of text.split(/\r\n?|\n/)){
      const row=raw.split('#',1)[0].trim();if(!row||/^TITLE(\s|$)/i.test(row))continue;
      const a=row.split(/\s+/),key=a[0].toUpperCase();
      if(key==='LUT_3D_SIZE'){
        if(n||a.length!==2||!Number.isInteger(+a[1])||+a[1]<2||+a[1]>65)throw Error('请使用 2 到 65 阶的三维 .cube 文件');
        n=+a[1];values=new Float32Array(3*n**3);continue;
      }
      if(key==='DOMAIN_MIN'||key==='DOMAIN_MAX'){
        const v=a.slice(1).map(Number);if(v.length!==3||!v.every(Number.isFinite))throw Error('输入范围应有三个数');
        if(key==='DOMAIN_MIN')lo=v;else hi=v;continue;
      }
      if(key==='LUT_3D_INPUT_RANGE'&&a.length===3&&a.slice(1).every(v=>Number.isFinite(+v))){lo.fill(+a[1]);hi.fill(+a[2]);continue;}
      if(!n||a.length!==3||count>=values.length||!a.every(v=>Number.isFinite(+v)))throw Error('未识别的三维色表数据，请检查文件格式');
      for(const v of a)values[count++]=Math.max(-65504,Math.min(65504,+v));
    }
    if(!n||count!==values.length)throw Error('色表数据不完整，请重新选择文件');
    return pack(n,values,lo,hi);
  }
  async function png(file){
    const header=new DataView(await file.slice(0,24).arrayBuffer());
    if(header.byteLength<24||header.getUint32(0)!==0x89504e47)throw Error('不是有效的 PNG 色表');
    const w=header.getUint32(16),h=header.getUint32(20),n=Math.round(Math.cbrt(w*h));
    if(n<2||n>65||n**3!==w*h||w%n||h%n)throw Error('请选择规范的色表图，如 512×512 宫格或 256×16 长条');
    const img=await createImageBitmap(file,{colorSpaceConversion:'none'});
    try{
      if(img.width!==w||img.height!==h)throw Error('色表图片尺寸不符');
      const c=document.createElement('canvas');c.width=w;c.height=h;const g=c.getContext('2d');g.drawImage(img,0,0);
      const pixels=g.getImageData(0,0,w,h).data,data=new Float32Array(n**3*3);let i=0;
      for(let b=0;b<n;b++)for(let y=0;y<n;y++)for(let x=0;x<n;x++){
        const j=4*((Math.floor(b/(w/n))*n+y)*w+b*n%w+x);
        if(pixels[j+3]!==255)throw Error('色表不能含透明像素');
        data[i++]=pixels[j]/255;data[i++]=pixels[j+1]/255;data[i++]=pixels[j+2]/255;
      }
      return pack(n,data);
    }finally{img.close();}
  }
  async function read(file){
    if(!file.size||file.size>20*1024*1024)throw Error('色表文件为空或超过 20 MB');
    if(/\.cube$/i.test(file.name))return cube(await file.text());
    if(/\.png$/i.test(file.name))return png(file);
    throw Error('请选择 .cube 或 PNG 格式的色表');
  }
  function unpack(raw){
    if(typeof raw!=='string'||raw.length>144000)return null;
    const n=+raw.split(':',1)[0];if(!Number.isInteger(n)||n<2||n>33||raw.length!==(String(n).length+1+4*n**3))return null;
    try{const s=atob(raw.slice(raw.indexOf(':')+1));if(s.length===3*n**3)return {n,bytes:Uint8Array.from(s,c=>c.charCodeAt(0))};}catch{}
    return null;
  }
  const cache=new Map();
  function table(p){
    const id=p.look==='自定义'?p.lutdata:p.look||JSON.stringify(p);if(cache.has(id))return cache.get(id);
    const t=!p.look?basic(p):p.look==='自定义'?unpack(p.lutdata):look(Math.max(0,looks.indexOf(p.look)));
    if(cache.size>=8)cache.delete(cache.keys().next().value);cache.set(id,t);return t;
  }
  function pixels(buf,map,mix){
    const out=[0,0,0],a=map.bytes,n=map.n;
    for(let i=0;i<buf.length;i+=4){if(!buf[i+3])continue;
      sample(out,a,n,buf[i]/255,buf[i+1]/255,buf[i+2]/255);
      for(let j=0;j<3;j++)buf[i+j]+=(out[j]-buf[i+j])*mix;
    }
  }
  MW.FilmColor={looks,table,read,pixels};
})(window.MW);
