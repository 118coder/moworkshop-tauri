/* Layer: Feature (Live2D)
 * Responsibility: Pack/unpack single-file PNG `mwL2` chunk with CRC32 verification.
 * Depends on: none (browser Web APIs only).
 * Exposes: MW.Features.Live2D.createPack(ctx) -> { pack, unpack }.
 */
(function(){
  'use strict';
  const MW=window.MW=window.MW||{};
  MW.Features=MW.Features||{};
  MW.Features.Live2D=MW.Features.Live2D||{};

  MW.Features.Live2D.createPack=function(ctx){
    const {enc,dec,limit,fail,paint}=ctx;
    const four=n=>{const b=new Uint8Array(4);new DataView(b.buffer).setUint32(0,n);return b;};
    const crcTable=Uint32Array.from({length:256},(_,i)=>{for(let j=0;j<8;j++)i=i&1?0xedb88320^(i>>>1):i>>>1;return i;});
    function crc(bytes){let n=-1;for(const b of bytes)n=crcTable[(n^b)&255]^(n>>>8);return four(~n);}

    async function pack(model,options){
      const cover=paint(model,options,0);
      const png=await new Promise(r=>cover.toBlob(r,'image/png'));
      if(!png)fail('无法生成透明封面');
      const meta=enc.encode(JSON.stringify({version:1,options,view:model.view,parts:model.parts.map(p=>[p.name,p.size])}));
      if(meta.length>65536)fail('Live2D 文件名或动作名过长，请缩短后重试');
      const chunk=new Uint8Array(await new Blob(['mwL2',four(meta.length),meta,...model.parts]).arrayBuffer());
      return new Blob([png.slice(0,-12),four(chunk.length-4),chunk,crc(chunk),png.slice(-12)],{type:'image/png'});
    }

    async function unpack(blob){
      if(blob.size>limit+16*1024*1024)fail('Live2D 立绘文件过大');
      const bytes=new Uint8Array(await blob.arrayBuffer()),view=new DataView(bytes.buffer);
      for(let i=8;i+12<=bytes.length;){
        const n=view.getUint32(i),end=i+n+8;
        if(end+4>bytes.length)break;
        if(view.getUint32(i+4)===0x6d774c32){ // 'mwL2'
          if(!crc(bytes.subarray(i+4,end)).every((v,k)=>v===bytes[end+k]))fail('Live2D 数据校验失败');
          let at=i+12;const len=view.getUint32(i+8);
          if(len>65536||at+len>end)break;
          const info=JSON.parse(dec.decode(bytes.subarray(at,at+len)));at+=len;
          if(info.version!==1||!Array.isArray(info.parts)||info.parts.length>256)break;
          const files=info.parts.map(([name,size])=>{
            if(typeof name!=='string'||!Number.isSafeInteger(size)||size<=0||at+size>end)fail('Live2D 内嵌素材不完整');
            const part=blob.slice(at,at+size);at+=size;return new File([part],name);
          });
          if(at!==end||!info.options)break;
          return {files,options:info.options,view:info.view};
        }
        i=end+4;
      }
      fail('找不到 Live2D 模型数据，请重新导入');
    }

    return {pack,unpack};
  };
})();
