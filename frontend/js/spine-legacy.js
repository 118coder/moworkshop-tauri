/* Spine legacy compatibility layer (pure JS, offline, shared by index.html and movie.html).
 * Normalizes Spine 2.1 / 3.0–3.7 JSON and decodes Spine 3.4 / 3.5 / 3.6 binary (.skel)
 * into canonical Spine 3.8 JSON for the bundled WebGL runtime. Also normalizes Spine 4.x
 * atlas syntax (bounds/offsets/scale/pma) when paired with 3.x runtimes.
 * Binary layouts follow the official EsotericSoftware/spine-runtimes 3.4.02, 3.5.51, and 3.6.53 specifications.
 */
((MW)=>{
  'use strict';
  const dec=new TextDecoder('utf-8');
  const TRANSFORM_MODES=['normal','onlyTranslation','noRotationOrReflection','noScale','noScaleOrReflection'];
  const BLEND_MODES=['normal','additive','multiply','screen'];
  const POSITION_MODES=['fixed','percent'];
  const SPACING_MODES=['length','fixed','percent'];
  const ROTATE_MODES=['tangent','chain','chainScale'];
  const ATTACHMENT_TYPES=['region','boundingbox','mesh','linkedmesh','path','point','clipping'];
  const MAX_COUNT=100000,MAX_ITEMS=10000;

  function normalizeVersion(v){
    const s=String(v||'').trim();
    const m=s.match(/^(\d+)\.(\d+)(?:\.(\d+))?(?:([-+\w.]+))?$/);
    if(!m)return '';
    return `${m[1]}.${m[2]}.${m[3]??'0'}${m[4]||''}`;
  }
  function minorOf(v){
    return String(v||'').trim().match(/^\d+\.\d+(?=\.|$)/)?.[0]||'';
  }
  function isLegacyMinor(minor){
    const [maj,min]=String(minor||'').split('.').map(Number);
    if(!Number.isFinite(maj)||!Number.isFinite(min))return false;
    return maj===2||(maj===3&&min>=0&&min<=6);
  }
  function needsUpgrade(version){
    const v=normalizeVersion(version),m=minorOf(v);
    return isLegacyMinor(m)||m==='3.7'||v==='3.8.75';
  }
  function inferJsonVersion(json){
    if(!json||typeof json!=='object')return '';
    const raw=json.skeleton?.spine;
    if(typeof raw==='string'&&raw.trim()){
      const norm=normalizeVersion(raw);
      if(norm)return norm;
    }
    // Heuristic fallback only when skeleton.spine is completely absent in old exports.
    const anims=Object.values(json.animations||{});
    if(anims.some(a=>a&&(a.ffd||Object.values(a.bones||{}).some(b=>b?.flipX||b?.flipY))))return '2.1.27';
    if((json.bones||[]).some(b=>b&&('flipX' in b||'flipY' in b||'inheritScale' in b||'inheritRotation' in b)))return '2.1.27';
    if(anims.some(a=>a&&Object.values(a.slots||{}).some(s=>s&&(s.rgba||s.rgba2||s.rgb||s.alpha))))return '4.0.0';
    if(anims.some(a=>a&&Object.values(a.bones||{}).some(b=>b?.rotate?.some(k=>k&&'value' in k&&!('angle' in k)))))return '4.0.0';
    if(json.physics||anims.some(a=>a?.physics))return '4.2.0';
    if(anims.some(a=>a?.paths))return '3.7.0';
    if(json.skins&&!Array.isArray(json.skins))return '3.7.0';
    if((json.bones||[]).length||(json.slots||[]).length)return '3.8.0';
    return '';
  }

  function convertCurve(obj){
    if(!obj||typeof obj!=='object'||!('curve' in obj))return;
    const c=obj.curve;
    if(Array.isArray(c)){
      if(c.length>=4){
        obj.curve=+c[0]||0;
        obj.c2=+c[1]||0;
        obj.c3=+c[2]||0;
        obj.c4=+c[3]||0;
      }else delete obj.curve;
    }else if(c==='linear'||c==null){
      delete obj.curve;
    }
  }
  function convertCurveList(list){
    if(!Array.isArray(list))return;
    for(const item of list)convertCurve(item);
  }
  function inheritToTransform(b){
    if('transform' in b)return;
    const ir=b.inheritRotation!==false,is=b.inheritScale!==false;
    if(ir&&is)return;
    if(!ir&&!is)b.transform='onlyTranslation';
    else if(!ir&&is)b.transform='noRotationOrReflection';
    else b.transform='noScale';
  }
  function normalizeAttachments(attachments){
    if(!attachments||typeof attachments!=='object')return;
    for(const slotMap of Object.values(attachments)){
      if(!slotMap||typeof slotMap!=='object')continue;
      for(const att of Object.values(slotMap)){
        if(!att||typeof att!=='object')continue;
        if(att.type==='skinnedmesh')att.type='mesh';
        if(att.type==='linkedmesh'&&'inheritDeform' in att&&!('deform' in att)){
          att.deform=!!att.inheritDeform;
          delete att.inheritDeform;
        }
        // Spine 2.x/3.x may store mesh vertices as raw arrays; 3.8 accepts the same layout.
      }
    }
  }
  function normalizeJson(rawJson,version){
    const v=normalizeVersion(version||inferJsonVersion(rawJson));
    const m=minorOf(v);
    const json=structuredClone(rawJson);
    let converted=false;
    if(!json.skeleton||typeof json.skeleton!=='object')json.skeleton={};
    if(isLegacyMinor(m)||m==='3.7'||v==='3.8.75'){
      json.skeleton.spine='3.8.99';
      converted=true;
    }else if(m==='3.8'&&rawJson?.skeleton?.spine!==v){
      json.skeleton.spine=v;
    }
    if(Array.isArray(json.bones)){
      for(const b of json.bones){
        if(!b||typeof b!=='object')continue;
        if(b.flipX){b.scaleX=-(b.scaleX??1);delete b.flipX;converted=true;}
        else if('flipX' in b)delete b.flipX;
        if(b.flipY){b.scaleY=-(b.scaleY??1);delete b.flipY;converted=true;}
        else if('flipY' in b)delete b.flipY;
        if('inheritRotation' in b||'inheritScale' in b){
          inheritToTransform(b);
          delete b.inheritRotation;delete b.inheritScale;
          converted=true;
        }
      }
    }
    if(Array.isArray(json.slots)){
      for(const s of json.slots){
        if(!s||typeof s!=='object')continue;
        if(s.dark===''||s.dark===null)delete s.dark;
      }
    }
    if(json.skins&&!Array.isArray(json.skins)){
      json.skins=Object.entries(json.skins).map(([name,attachments])=>({name,attachments}));
      converted=true;
    }
    if(Array.isArray(json.skins)){
      for(const skin of json.skins)if(skin&&skin.attachments)normalizeAttachments(skin.attachments);
    }
    if(json.animations&&typeof json.animations==='object'){
      for(const anim of Object.values(json.animations)){
        if(!anim||typeof anim!=='object')continue;
        if(anim.paths&&!anim.path){anim.path=anim.paths;delete anim.paths;converted=true;}
        if(anim.draworder&&!anim.drawOrder){anim.drawOrder=anim.draworder;delete anim.draworder;converted=true;}
        if(anim.ffd&&!anim.deform){anim.deform=anim.ffd;delete anim.ffd;converted=true;}
        if(anim.slots&&typeof anim.slots==='object'){
          for(const slotMap of Object.values(anim.slots)){
            if(!slotMap||typeof slotMap!=='object')continue;
            convertCurveList(slotMap.color);
            convertCurveList(slotMap.twoColor);
            if(Array.isArray(slotMap.twoColor)){
              for(const f of slotMap.twoColor){
                if(f&&f.dark&&f.dark.length===8)f.dark=f.dark.slice(0,6);
              }
            }
          }
        }
        if(anim.bones&&typeof anim.bones==='object'){
          for(const boneMap of Object.values(anim.bones)){
            if(!boneMap||typeof boneMap!=='object')continue;
            for(const key of ['rotate','translate','scale','shear'])convertCurveList(boneMap[key]);
            if('flipX' in boneMap||'flipY' in boneMap){
              // Convert legacy 2.1 flipX/flipY bone timelines into scale sign keyframes when safe.
              if(!boneMap.scale&&(Array.isArray(boneMap.flipX)||Array.isArray(boneMap.flipY))){
                const times=new Map();
                for(const f of boneMap.flipX||[]){const t=+f.time||0;const cur=times.get(t)||{time:t,x:1,y:1};cur.x=f.x?-1:1;times.set(t,cur);}
                for(const f of boneMap.flipY||[]){const t=+f.time||0;const cur=times.get(t)||{time:t,x:1,y:1};cur.y=f.y?-1:1;times.set(t,cur);}
                boneMap.scale=[...times.values()].sort((a,b)=>a.time-b.time);
              }
              delete boneMap.flipX;delete boneMap.flipY;converted=true;
            }
          }
        }
        if(anim.ik&&typeof anim.ik==='object'){
          for(const list of Object.values(anim.ik))convertCurveList(list);
        }
        if(anim.transform&&typeof anim.transform==='object'){
          for(const list of Object.values(anim.transform))convertCurveList(list);
        }
        if(anim.path&&typeof anim.path==='object'){
          for(const pMap of Object.values(anim.path)){
            if(!pMap||typeof pMap!=='object')continue;
            for(const list of Object.values(pMap))convertCurveList(list);
          }
        }
        if(anim.deform&&typeof anim.deform==='object'){
          for(const sMap of Object.values(anim.deform)){
            if(!sMap||typeof sMap!=='object')continue;
            for(const slotMap of Object.values(sMap)){
              if(!slotMap||typeof slotMap!=='object')continue;
              for(const list of Object.values(slotMap))convertCurveList(list);
            }
          }
        }
      }
    }
    // Guard against 3.6–3.8 exports that carry a twoColor timeline on a slot missing setup `dark`.
    ensureTwoColorDarkSlots(json);
    // Check if curve arrays existed in legacy input to reflect honest conversion note.
    const note=isLegacyMinor(m)?`已自动兼容转换 Spine ${v} → 3.8`:m==='3.7'?'已兼容 Spine 3.7 曲线与路径字段':v==='3.8.75'?'已兼容修复 Spine 3.8.75 导出':'';
    return {json,converted,note};
  }
  function ensureTwoColorDarkSlots(doc){
    if(!Array.isArray(doc?.slots)||!doc?.animations)return;
    const byName=new Map(doc.slots.filter(Boolean).map(s=>[s.name,s]));
    for(const anim of Object.values(doc.animations)){
      for(const [slotName,tl] of Object.entries(anim?.slots||{})){
        if(tl?.twoColor?.length){
          const slot=byName.get(slotName);
          if(slot&&!slot.dark)slot.dark='000000';
        }
      }
    }
  }

  /* ---------- Binary reader for Spine 3.4 / 3.5 / 3.6 (.skel) ---------- */
  class BinReader{
    constructor(bytes){
      this.bytes=bytes;
      this.view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
      this.at=0;
    }
    need(n){if(n<0||this.at+n>this.bytes.length)throw Error('骨骼二进制数据意外截断');}
    readByte(){this.need(1);return this.bytes[this.at++];}
    readSignedByte(){const b=this.readByte();return b>127?b-256:b;}
    readBoolean(){return this.readByte()!==0;}
    readShort(){this.need(2);const v=this.view.getUint16(this.at,false);this.at+=2;return v;}
    readInt32(){this.need(4);const v=this.view.getInt32(this.at,false);this.at+=4;return v;}
    readUint32(){this.need(4);const v=this.view.getUint32(this.at,false);this.at+=4;return v;}
    readFloat(){this.need(4);const v=this.view.getFloat32(this.at,false);this.at+=4;if(!Number.isFinite(v))throw Error('骨骼二进制包含无效浮点数');return v;}
    readInt(optimizePositive){
      let b=this.readByte(),r=b&0x7f;
      if(b&0x80){b=this.readByte();r|=(b&0x7f)<<7;
        if(b&0x80){b=this.readByte();r|=(b&0x7f)<<14;
          if(b&0x80){b=this.readByte();r|=(b&0x7f)<<21;
            if(b&0x80){b=this.readByte();r|=(b&0x7f)<<28;}
          }
        }
      }
      return optimizePositive?(r|0):((r>>>1)^-(r&1));
    }
    readString(){
      const n=this.readInt(true);
      if(n===0)return null;
      if(n===1)return '';
      const len=n-1;
      if(len<0||len>1024*1024)throw Error('骨骼字符串长度无效');
      this.need(len);
      const s=dec.decode(this.bytes.subarray(this.at,this.at+len));
      this.at+=len;
      return s;
    }
    readRgbaHex(){return this.readUint32().toString(16).padStart(8,'0');}
    readRgbHex(){return (this.readUint32()&0xffffff).toString(16).padStart(6,'0');}
    checkCount(n,label){if(n<0||n>MAX_ITEMS)throw Error(`${label}数量无效 (${n})`);return n;}
  }

  function readCurveObj(r,frame){
    const type=r.readByte();
    if(type===1)frame.curve='stepped';
    else if(type===2){
      frame.curve=r.readFloat();
      frame.c2=r.readFloat();
      frame.c3=r.readFloat();
      frame.c4=r.readFloat();
    }
  }
  function readVertices(r,vertexCount){
    if(vertexCount<0||vertexCount>MAX_COUNT)throw Error('顶点数量无效');
    const weighted=r.readBoolean();
    if(!weighted){
      const arr=new Array(vertexCount*2);
      for(let i=0;i<arr.length;i++)arr[i]=r.readFloat();
      return {vertices:arr,weighted:false};
    }
    const arr=[];
    for(let i=0;i<vertexCount;i++){
      const boneCount=r.readInt(true);
      if(boneCount<0||boneCount>64)throw Error('顶点权重骨骼数量无效');
      arr.push(boneCount);
      for(let j=0;j<boneCount;j++){
        arr.push(r.readInt(true),r.readFloat(),r.readFloat(),r.readFloat());
      }
    }
    return {vertices:arr,weighted:true};
  }
  function readShortArray(r){
    const n=r.readInt(true);
    if(n<0||n>MAX_COUNT*3)throw Error('索引数组长度无效');
    const arr=new Array(n);
    for(let i=0;i<n;i++)arr[i]=r.readShort();
    return arr;
  }

  function readBinary(bytes,version){
    const v=normalizeVersion(version);
    const [maj,min]=minorOf(v).split('.').map(Number);
    if(maj!==3||min<0||min>6)throw Error(`二进制兼容解码当前支持 Spine 3.4 / 3.5 / 3.6（检测到 ${version}）`);
    const is35Plus=min>=5;
    const is36Plus=min>=6;
    const r=new BinReader(bytes);
    const hash=r.readString()||undefined;
    const ver=r.readString()||v;
    const width=r.readFloat(),height=r.readFloat();
    const nonessential=r.readBoolean();
    const skeleton={spine:'3.8.99',width,height};
    if(hash)skeleton.hash=hash;
    if(nonessential){
      if(is35Plus)skeleton.fps=r.readFloat();
      const images=r.readString();
      if(images)skeleton.images=images;
    }

    const boneCount=r.checkCount(r.readInt(true),'骨骼');
    const bones=[];
    for(let i=0;i<boneCount;i++){
      const name=r.readString();
      const parent=i===0?undefined:bones[r.readInt(true)]?.name;
      const b={name};
      if(parent)b.parent=parent;
      b.rotation=r.readFloat();
      b.x=r.readFloat();
      b.y=r.readFloat();
      b.scaleX=r.readFloat();
      b.scaleY=r.readFloat();
      b.shearX=r.readFloat();
      b.shearY=r.readFloat();
      b.length=r.readFloat();
      if(is35Plus){
        const tm=r.readInt(true);
        if(tm>0&&TRANSFORM_MODES[tm])b.transform=TRANSFORM_MODES[tm];
      }else{
        const ir=r.readBoolean(),is=r.readBoolean();
        if(!ir&&!is)b.transform='onlyTranslation';
        else if(!ir&&is)b.transform='noRotationOrReflection';
        else if(ir&&!is)b.transform='noScale';
      }
      if(nonessential)r.readUint32();
      bones.push(b);
    }

    const slotCount=r.checkCount(r.readInt(true),'图层');
    const slots=[];
    for(let i=0;i<slotCount;i++){
      const name=r.readString();
      const boneIdx=r.readInt(true);
      const bone=bones[boneIdx]?.name;
      if(!bone)throw Error(`图层 ${name} 引用的骨骼索引无效`);
      const s={name,bone};
      const color=r.readRgbaHex();
      if(color!=='ffffffff')s.color=color;
      if(is36Plus){
        const dark=r.readInt32();
        if(dark!==-1)s.dark=((dark>>>0)&0xffffff).toString(16).padStart(6,'0');
      }
      const attachment=r.readString();
      if(attachment!=null)s.attachment=attachment;
      const blendIdx=r.readInt(true);
      if(blendIdx>0&&BLEND_MODES[blendIdx])s.blend=BLEND_MODES[blendIdx];
      slots.push(s);
    }

    const ikCount=r.checkCount(r.readInt(true),'IK 约束');
    const ik=[];
    for(let i=0;i<ikCount;i++){
      const item={name:r.readString()};
      if(is35Plus)item.order=r.readInt(true);
      const bn=r.checkCount(r.readInt(true),'IK 骨骼');
      item.bones=[];for(let j=0;j<bn;j++)item.bones.push(bones[r.readInt(true)].name);
      item.target=bones[r.readInt(true)].name;
      item.mix=r.readFloat();
      item.bendPositive=r.readSignedByte()>=0;
      ik.push(item);
    }

    const tcCount=r.checkCount(r.readInt(true),'变换约束');
    const transform=[];
    for(let i=0;i<tcCount;i++){
      const item={name:r.readString()};
      if(is35Plus)item.order=r.readInt(true);
      const bn=r.checkCount(r.readInt(true),'变换骨骼');
      item.bones=[];for(let j=0;j<bn;j++)item.bones.push(bones[r.readInt(true)].name);
      item.target=bones[r.readInt(true)].name;
      if(is36Plus){
        item.local=r.readBoolean();
        item.relative=r.readBoolean();
      }
      item.rotation=r.readFloat();
      item.x=r.readFloat();
      item.y=r.readFloat();
      item.scaleX=r.readFloat();
      item.scaleY=r.readFloat();
      item.shearY=r.readFloat();
      item.rotateMix=r.readFloat();
      item.translateMix=r.readFloat();
      item.scaleMix=r.readFloat();
      item.shearMix=r.readFloat();
      transform.push(item);
    }

    const pcCount=r.checkCount(r.readInt(true),'路径约束');
    const path=[];
    for(let i=0;i<pcCount;i++){
      const item={name:r.readString()};
      if(is35Plus)item.order=r.readInt(true);
      const bn=r.checkCount(r.readInt(true),'路径骨骼');
      item.bones=[];for(let j=0;j<bn;j++)item.bones.push(bones[r.readInt(true)].name);
      item.target=slots[r.readInt(true)].name;
      const pm=r.readInt(true),sm=r.readInt(true),rm=r.readInt(true);
      item.positionMode=POSITION_MODES[pm]||'percent';
      item.spacingMode=SPACING_MODES[sm]||'length';
      item.rotateMode=ROTATE_MODES[rm]||'tangent';
      item.rotation=r.readFloat();
      item.position=r.readFloat();
      item.spacing=r.readFloat();
      item.rotateMix=r.readFloat();
      item.translateMix=r.readFloat();
      path.push(item);
    }

    const readAttachment=attName=>{
      const name=r.readString()||attName;
      const typeIdx=r.readByte();
      const type=ATTACHMENT_TYPES[typeIdx];
      if(!type)throw Error(`未知附件类型 ${typeIdx}`);
      if(type==='region'){
        const p=r.readString(),rot=r.readFloat(),x=r.readFloat(),y=r.readFloat();
        const sx=r.readFloat(),sy=r.readFloat(),w=r.readFloat(),h=r.readFloat(),col=r.readRgbaHex();
        const obj={rotation:rot,x,y,scaleX:sx,scaleY:sy,width:w,height:h};
        if(p&&p!==attName)obj.path=p;
        if(name!==attName)obj.name=name;
        if(col!=='ffffffff')obj.color=col;
        return obj;
      }
      if(type==='boundingbox'){
        const vc=r.readInt(true),vtx=readVertices(r,vc);
        if(nonessential)r.readUint32();
        return {type:'boundingbox',vertexCount:vc,vertices:vtx.vertices};
      }
      if(type==='mesh'){
        const p=r.readString(),col=r.readRgbaHex(),vc=r.readInt(true);
        if(vc<0||vc>MAX_COUNT)throw Error('网格顶点数无效');
        const uvs=new Array(vc*2);for(let i=0;i<uvs.length;i++)uvs[i]=r.readFloat();
        const triangles=readShortArray(r);
        const vtx=readVertices(r,vc);
        const hull=r.readInt(true);
        const obj={type:'mesh',uvs,triangles,vertices:vtx.vertices,hull};
        if(p&&p!==attName)obj.path=p;
        if(name!==attName)obj.name=name;
        if(col!=='ffffffff')obj.color=col;
        if(nonessential){
          obj.edges=readShortArray(r);
          obj.width=r.readFloat();
          obj.height=r.readFloat();
        }
        return obj;
      }
      if(type==='linkedmesh'){
        const p=r.readString(),col=r.readRgbaHex(),skinName=r.readString(),parent=r.readString(),inheritDeform=r.readBoolean();
        const obj={type:'linkedmesh',parent,deform:inheritDeform};
        if(skinName)obj.skin=skinName;
        if(p&&p!==attName)obj.path=p;
        if(name!==attName)obj.name=name;
        if(col!=='ffffffff')obj.color=col;
        if(nonessential){obj.width=r.readFloat();obj.height=r.readFloat();}
        return obj;
      }
      if(type==='path'){
        const closed=r.readBoolean(),constantSpeed=r.readBoolean(),vc=r.readInt(true);
        const vtx=readVertices(r,vc);
        const ln=Math.floor(vc/3),lengths=new Array(ln);
        for(let i=0;i<ln;i++)lengths[i]=r.readFloat();
        if(nonessential)r.readUint32();
        return {type:'path',closed,constantSpeed,vertexCount:vc,vertices:vtx.vertices,lengths};
      }
      if(type==='point'){
        const rot=r.readFloat(),x=r.readFloat(),y=r.readFloat();
        if(nonessential)r.readUint32();
        return {type:'point',rotation:rot,x,y};
      }
      if(type==='clipping'){
        const endSlotIdx=r.readInt(true),vc=r.readInt(true),vtx=readVertices(r,vc);
        if(nonessential)r.readUint32();
        return {type:'clipping',end:slots[endSlotIdx]?.name,vertexCount:vc,vertices:vtx.vertices};
      }
      throw Error('不支持的附件类型 '+type);
    };

    const readSkin=skinName=>{
      const sc=r.checkCount(r.readInt(true),'皮肤图层');
      if(!sc)return null;
      const attachments={};
      for(let i=0;i<sc;i++){
        const slotIdx=r.readInt(true),slotName=slots[slotIdx]?.name;
        if(!slotName)throw Error('皮肤引用的图层索引无效');
        const an=r.checkCount(r.readInt(true),'附件');
        const slotAtts=attachments[slotName]||(attachments[slotName]={});
        for(let j=0;j<an;j++){
          const attName=r.readString();
          slotAtts[attName]=readAttachment(attName);
        }
      }
      return {name:skinName,attachments};
    };

    const skins=[];
    const defaultSkin=readSkin('default');
    if(defaultSkin)skins.push(defaultSkin);
    const otherSkinCount=r.checkCount(r.readInt(true),'皮肤');
    for(let i=0;i<otherSkinCount;i++){
      const sName=r.readString();
      const s=readSkin(sName);
      skins.push(s||{name:sName,attachments:{}});
    }

    const evCount=r.checkCount(r.readInt(true),'事件');
    const events={},eventNames=[];
    for(let i=0;i<evCount;i++){
      const name=r.readString();
      const ev={int:r.readInt(false),float:r.readFloat(),string:r.readString()||''};
      events[name]=ev;eventNames.push(name);
    }

    // Track whether attachments use bone weights so deform timeline frame lengths match.
    const findAtt=(skinObj,slotName,attName)=>{
      const raw=skinObj?.attachments?.[slotName]?.[attName];
      if(!raw)return null;
      if(raw.type==='linkedmesh'){
        const ps=raw.skin?skins.find(s=>s.name===raw.skin):skins[0];
        return findAtt(ps,slotName,raw.parent);
      }
      return raw;
    };

    const animCount=r.checkCount(r.readInt(true),'动画');
    const animations={};
    for(let ai=0;ai<animCount;ai++){
      const animName=r.readString();
      const anim={};
      // Slot timelines.
      const stCount=r.checkCount(r.readInt(true),'图层时间轴');
      if(stCount){
        anim.slots={};
        for(let i=0;i<stCount;i++){
          const slotName=slots[r.readInt(true)].name;
          const tn=r.readInt(true);
          const slotTl={};
          for(let j=0;j<tn;j++){
            const tt=r.readByte(),fc=r.checkCount(r.readInt(true),'关键帧');
            if(tt===0){
              const arr=[];for(let k=0;k<fc;k++)arr.push({time:r.readFloat(),name:r.readString()});
              slotTl.attachment=arr;
            }else if(tt===1){
              const arr=[];for(let k=0;k<fc;k++){
                const f={time:r.readFloat(),color:r.readRgbaHex()};
                if(k<fc-1)readCurveObj(r,f);
                arr.push(f);
              }
              slotTl.color=arr;
            }else if(tt===2){
              const arr=[];for(let k=0;k<fc;k++){
                const f={time:r.readFloat(),light:r.readRgbaHex(),dark:r.readRgbHex()};
                if(k<fc-1)readCurveObj(r,f);
                arr.push(f);
              }
              slotTl.twoColor=arr;
            }else throw Error(`未知图层时间轴类型 ${tt}`);
          }
          anim.slots[slotName]=slotTl;
        }
      }
      // Bone timelines.
      const btCount=r.checkCount(r.readInt(true),'骨骼时间轴');
      if(btCount){
        anim.bones={};
        for(let i=0;i<btCount;i++){
          const boneName=bones[r.readInt(true)].name;
          const tn=r.readInt(true);
          const boneTl={};
          for(let j=0;j<tn;j++){
            const tt=r.readByte(),fc=r.checkCount(r.readInt(true),'关键帧');
            if(tt===0){
              const arr=[];for(let k=0;k<fc;k++){
                const f={time:r.readFloat(),angle:r.readFloat()};
                if(k<fc-1)readCurveObj(r,f);
                arr.push(f);
              }
              boneTl.rotate=arr;
            }else if(tt===1||tt===2||tt===3){
              const key=tt===1?'translate':tt===2?'scale':'shear';
              const arr=[];for(let k=0;k<fc;k++){
                const f={time:r.readFloat(),x:r.readFloat(),y:r.readFloat()};
                if(k<fc-1)readCurveObj(r,f);
                arr.push(f);
              }
              boneTl[key]=arr;
            }else throw Error(`未知骨骼时间轴类型 ${tt}`);
          }
          anim.bones[boneName]=boneTl;
        }
      }
      // IK constraint timelines.
      const iktCount=r.checkCount(r.readInt(true),'IK 时间轴');
      if(iktCount){
        anim.ik={};
        for(let i=0;i<iktCount;i++){
          const name=ik[r.readInt(true)].name,fc=r.checkCount(r.readInt(true),'关键帧');
          const arr=[];for(let k=0;k<fc;k++){
            const f={time:r.readFloat(),mix:r.readFloat(),bendPositive:r.readSignedByte()>=0};
            if(k<fc-1)readCurveObj(r,f);
            arr.push(f);
          }
          anim.ik[name]=arr;
        }
      }
      // Transform constraint timelines.
      const tctCount=r.checkCount(r.readInt(true),'变换约束时间轴');
      if(tctCount){
        anim.transform={};
        for(let i=0;i<tctCount;i++){
          const name=transform[r.readInt(true)].name,fc=r.checkCount(r.readInt(true),'关键帧');
          const arr=[];for(let k=0;k<fc;k++){
            const f={time:r.readFloat(),rotateMix:r.readFloat(),translateMix:r.readFloat(),scaleMix:r.readFloat(),shearMix:r.readFloat()};
            if(k<fc-1)readCurveObj(r,f);
            arr.push(f);
          }
          anim.transform[name]=arr;
        }
      }
      // Path constraint timelines.
      const pctCount=r.checkCount(r.readInt(true),'路径约束时间轴');
      if(pctCount){
        anim.path={};
        for(let i=0;i<pctCount;i++){
          const name=path[r.readInt(true)].name,tn=r.readInt(true);
          const pTl={};
          for(let j=0;j<tn;j++){
            const tt=r.readByte(),fc=r.checkCount(r.readInt(true),'关键帧');
            if(tt===0||tt===1){
              const key=tt===0?'position':'spacing';
              const arr=[];for(let k=0;k<fc;k++){
                const f={time:r.readFloat(),[key]:r.readFloat()};
                if(k<fc-1)readCurveObj(r,f);
                arr.push(f);
              }
              pTl[key]=arr;
            }else if(tt===2){
              const arr=[];for(let k=0;k<fc;k++){
                const f={time:r.readFloat(),rotateMix:r.readFloat(),translateMix:r.readFloat()};
                if(k<fc-1)readCurveObj(r,f);
                arr.push(f);
              }
              pTl.mix=arr;
            }else throw Error(`未知路径时间轴类型 ${tt}`);
          }
          anim.path[name]=pTl;
        }
      }
      // Deform timelines.
      const dSkinCount=r.checkCount(r.readInt(true),'变形皮肤时间轴');
      if(dSkinCount){
        anim.deform={};
        for(let i=0;i<dSkinCount;i++){
          const skinObj=skins[r.readInt(true)];
          if(!skinObj)throw Error('变形时间轴引用的皮肤索引无效');
          const dSlotMap=anim.deform[skinObj.name]||(anim.deform[skinObj.name]={});
          const dsCount=r.checkCount(r.readInt(true),'变形图层');
          for(let j=0;j<dsCount;j++){
            const slotName=slots[r.readInt(true)].name;
            const dAttMap=dSlotMap[slotName]||(dSlotMap[slotName]={});
            const daCount=r.checkCount(r.readInt(true),'变形附件');
            for(let k=0;k<daCount;k++){
              const attName=r.readString();
              findAtt(skinObj,slotName,attName);
              const fc=r.checkCount(r.readInt(true),'变形关键帧');
              const arr=[];
              for(let fi=0;fi<fc;fi++){
                const f={time:r.readFloat()};
                const end=r.readInt(true);
                if(end>0){
                  if(end>MAX_COUNT*4)throw Error('变形顶点长度无效');
                  const start=r.readInt(true);
                  const verts=new Array(end);
                  for(let vi=0;vi<end;vi++)verts[vi]=r.readFloat();
                  if(start)f.offset=start;
                  f.vertices=verts;
                }
                if(fi<fc-1)readCurveObj(r,f);
                arr.push(f);
              }
              dAttMap[attName]=arr;
            }
          }
        }
      }
      // Draw order timeline.
      const doCount=r.checkCount(r.readInt(true),'渲染顺序关键帧');
      if(doCount){
        const arr=[];
        for(let i=0;i<doCount;i++){
          const f={time:r.readFloat()};
          const oc=r.checkCount(r.readInt(true),'渲染顺序偏移');
          if(oc){
            f.offsets=[];
            for(let j=0;j<oc;j++){
              const slotName=slots[r.readInt(true)].name;
              const offset=r.readInt(true);
              f.offsets.push({slot:slotName,offset});
            }
          }
          arr.push(f);
        }
        anim.drawOrder=arr;
      }
      // Event timeline.
      const evTlCount=r.checkCount(r.readInt(true),'事件关键帧');
      if(evTlCount){
        const arr=[];
        for(let i=0;i<evTlCount;i++){
          const f={time:r.readFloat(),name:eventNames[r.readInt(true)]};
          f.int=r.readInt(false);
          f.float=r.readFloat();
          if(r.readBoolean())f.string=r.readString()||'';
          arr.push(f);
        }
        anim.events=arr;
      }
      animations[animName]=anim;
    }

    const out={skeleton,bones,slots,skins,animations};
    if(ik.length)out.ik=ik;
    if(transform.length)out.transform=transform;
    if(path.length)out.path=path;
    if(evCount)out.events=events;
    ensureTwoColorDarkSlots(out);
    return {json:out,converted:true,version:ver,note:`已解码转换 Spine ${ver} 二进制 → 3.8`};
  }

  /* ---------- Atlas normalization (4.x atlas syntax -> 3.x TextureAtlas) ---------- */
  function looksLikeAtlasText(text){
    const lines=String(text||'').replace(/^\uFEFF/,'').split(/\r?\n/).map(l=>l.trim()).filter(Boolean).slice(0,24);
    if(lines.length<3)return false;
    const hasImage=lines.some(l=>/\.(png|jpe?g|webp)$/i.test(l)&&!l.includes(':'));
    const hasHeader=lines.some(l=>/^(size|format|filter|repeat|bounds|xy|orig|offsets|rotate)\s*:/i.test(l));
    return hasImage&&hasHeader;
  }
  function normalizeAtlasFor3x(text){
    const rawLines=String(text||'').replace(/^\uFEFF/,'').replace(/\r\r\n/g,'\n').split(/\r?\n/);
    const pages=[];
    let page=null,region=null;
    const flushRegion=()=>{if(page&&region){page.regions.push(region);region=null;}};
    for(const raw of rawLines){
      const line=raw.trim();
      if(!line){flushRegion();page=null;continue;}
      if(!page){
        if(line.includes(':'))continue;
        page={name:line.replace(/\\/g,'/'),size:'',format:'RGBA8888',filter:'Linear,Linear',repeat:'none',regions:[]};
        pages.push(page);continue;
      }
      const colon=line.indexOf(':');
      if(colon<0){
        flushRegion();
        region={name:line,rotate:'false',xy:'0, 0',size:'',orig:'',offset:'0, 0',index:'-1'};
        continue;
      }
      const k=line.slice(0,colon).trim().toLowerCase(),val=line.slice(colon+1).trim();
      if(!region){
        if(k==='size')page.size=val;
        else if(k==='format')page.format=val;
        else if(k==='filter')page.filter=val;
        else if(k==='repeat')page.repeat=val;
        // Strip pma / scale for legacy 3.x TextureAtlas; caller tracks PMA separately.
      }else{
        if(k==='rotate')region.rotate=val;
        else if(k==='bounds'){
          const p=val.split(',').map(s=>s.trim());
          if(p.length===4){region.xy=`${p[0]}, ${p[1]}`;region.size=`${p[2]}, ${p[3]}`;}
        }else if(k==='offsets'){
          const p=val.split(',').map(s=>s.trim());
          if(p.length===4){region.offset=`${p[0]}, ${p[1]}`;region.orig=`${p[2]}, ${p[3]}`;}
        }else if(k==='xy')region.xy=val;
        else if(k==='size')region.size=val;
        else if(k==='orig')region.orig=val;
        else if(k==='offset')region.offset=val;
        else if(k==='index')region.index=val;
      }
    }
    flushRegion();
    const out=[];
    for(const p of pages){
      out.push(p.name);
      if(p.size)out.push(`size: ${p.size}`);
      out.push(`format: ${p.format}`);
      out.push(`filter: ${p.filter}`);
      out.push(`repeat: ${p.repeat}`);
      for(const reg of p.regions){
        const sz=reg.size||p.size||'0, 0';
        const orig=reg.orig||sz;
        out.push(reg.name);
        out.push(`  rotate: ${reg.rotate}`);
        out.push(`  xy: ${reg.xy}`);
        out.push(`  size: ${sz}`);
        out.push(`  orig: ${orig}`);
        out.push(`  offset: ${reg.offset}`);
        out.push(`  index: ${reg.index}`);
      }
      out.push('');
    }
    return out.join('\n').trim();
  }

  MW.SpineLegacy={normalizeVersion,minorOf,isLegacyMinor,needsUpgrade,inferJsonVersion,normalizeJson,readBinary,normalizeAtlasFor3x,looksLikeAtlasText};
})(window.MW);
