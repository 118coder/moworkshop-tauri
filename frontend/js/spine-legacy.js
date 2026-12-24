/* Thin JS bridge to the pure-Rust Spine compatibility layer (`crates/kernel/src/rig_spine.rs`).
 * Single source of truth compiled into both `moworkshop-rules.wasm` (offline `index.html` / `movie.html`)
 * and native `moworkshop-server` (`/api/rules` + raw binary `POST /api/rig/spine/decode-skel`).
 */
((MW)=>{
  'use strict';
  const WASM_SKEL_LIMIT=5_500_000;
  const WASM_JSON_LIMIT=7_000_000;
  function rules(){
    if(!MW.Rules?.ready)throw Error('Rust 规则内核尚未就绪，请重新打开程序');
    return MW.Rules;
  }
  function bytesToBase64(bytes){
    const u8=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes);
    let bin='';
    for(let i=0;i<u8.length;i+=0x8000){
      bin+=String.fromCharCode.apply(null,u8.subarray(i,i+0x8000));
    }
    return btoa(bin);
  }
  function normalizeVersion(v){
    const m=String(v||'').trim().match(/^(\d+)\.(\d+)(?:\.(\d+))?(?:([-+\w.]+))?$/);
    return m?`${m[1]}.${m[2]}.${m[3]??'0'}${m[4]||''}`:'';
  }
  function minorOf(v){
    return String(v||'').trim().match(/^\d+\.\d+(?=\.|$)/)?.[0]||'';
  }
  function isLegacyMinor(minor){
    const [maj,min]=String(minor||'').split('.').map(Number);
    return Number.isFinite(maj)&&Number.isFinite(min)&&(maj===2||(maj===3&&min>=0&&min<=6));
  }
  function needsUpgrade(version){
    const v=normalizeVersion(version),m=minorOf(v);
    return isLegacyMinor(m)||m==='3.7'||v==='3.8.75';
  }
  function detectBytes(bytes){
    const u8=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes);
    return rules().call('rig.spine.detect',{bytesB64:bytesToBase64(u8.subarray(0,1024))});
  }
  function detectJson(json){
    return rules().call('rig.spine.detect',{json});
  }
  function normalizeJson(rawJson,version){
    return rules().call('rig.spine.normalizeJson',{json:rawJson,version:version||null});
  }
  async function normalizeJsonAsync(rawJson,version){
    const payload={op:'rig.spine.normalizeJson',json:rawJson,version:version||null};
    const encoded=JSON.stringify(payload);
    if(encoded.length<=WASM_JSON_LIMIT)return rules().call('rig.spine.normalizeJson',{json:rawJson,version:version||null});
    const res=await fetch('/api/rules',{method:'POST',headers:{'Content-Type':'application/json'},body:encoded});
    const body=await res.json().catch(()=>null);
    if(!res.ok||!body?.ok)throw Error(body?.error?.message||body?.error||'骨骼 JSON 规范化失败');
    return body.value;
  }
  function readBinary(bytes,version){
    const u8=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes);
    if(u8.byteLength>WASM_SKEL_LIMIT)throw Error('二进制骨骼超过 5.5 MB，请使用异步内核接口解码');
    return rules().call('rig.spine.decodeSkel',{bytesB64:bytesToBase64(u8),version});
  }
  async function readBinaryAsync(bytes,version){
    const u8=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes);
    if(u8.byteLength<=WASM_SKEL_LIMIT){
      return rules().call('rig.spine.decodeSkel',{bytesB64:bytesToBase64(u8),version});
    }
    const res=await fetch('/api/rig/spine/decode-skel?version='+encodeURIComponent(version||''),{
      method:'POST',
      headers:{'Content-Type':'application/octet-stream'},
      body:u8,
    });
    const body=await res.json().catch(()=>null);
    if(!res.ok||!body?.ok)throw Error(body?.error?.message||'内核解码二进制骨骼失败');
    return body.value;
  }
  function looksLikeAtlasText(text){
    return !!rules().call('rig.spine.looksLikeAtlas',{text:String(text||'')});
  }
  function parseAtlasPages(text){
    return rules().call('rig.spine.parseAtlasPages',{text:String(text||'')});
  }
  function normalizeAtlasFor3x(text){
    return rules().call('rig.spine.normalizeAtlas',{text:String(text||'')});
  }
  MW.SpineLegacy={
    bytesToBase64,
    normalizeVersion,
    minorOf,
    isLegacyMinor,
    needsUpgrade,
    detectBytes,
    detectJson,
    normalizeJson,
    normalizeJsonAsync,
    readBinary,
    readBinaryAsync,
    looksLikeAtlasText,
    parseAtlasPages,
    normalizeAtlasFor3x,
  };
})(window.MW);
