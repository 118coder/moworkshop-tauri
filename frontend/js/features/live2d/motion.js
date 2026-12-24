/* Layer: Feature (Live2D)
 * Responsibility: Deterministic motion3 / exp3 / pose3 / idle-blink / physics3 parameter evaluation.
 * Depends on: none (pure math over PurismCore model arrays).
 * Exposes: MW.Features.Live2D.createMotion() -> { applyMotion, applyExpression, applyPose, applyBlink, createPhysicsState, clonePhys, stepPhysics }.
 */
(function(){
  'use strict';
  const MW=window.MW=window.MW||{};
  MW.Features=MW.Features||{};
  MW.Features.Live2D=MW.Features.Live2D||{};

  MW.Features.Live2D.createMotion=function(){
    function evalBezier(t0,v0,cx1,cy1,cx2,cy2,t1,v1,t){
      const dt=t1-t0;
      if(dt<=1e-6)return v1;
      const u=Math.max(0,Math.min(1,(t-t0)/dt));
      const bx=s=>{const inv=1-s;return inv*inv*inv*t0+3*inv*inv*s*cx1+3*inv*s*s*cx2+s*s*s*t1;};
      const by=s=>{const inv=1-s;return inv*inv*inv*v0+3*inv*inv*s*cy1+3*inv*s*s*cy2+s*s*s*v1;};
      let lo=0,hi=1,s=u;
      for(let i=0;i<14;i++){s=(lo+hi)*0.5;if(bx(s)<t)lo=s;else hi=s;}
      return by(s);
    }

    function evalCurve(curve,time){
      const seg=curve?.Segments;
      if(!Array.isArray(seg)||seg.length<2)return null;
      if(time<=seg[0])return seg[1];
      let t0=seg[0],v0=seg[1],i=2;
      while(i<seg.length){
        const type=seg[i++];
        if(type===0){
          const t1=seg[i++],v1=seg[i++];
          if(time<=t1){const u=(time-t0)/Math.max(1e-6,t1-t0);return v0+(v1-v0)*u;}
          t0=t1;v0=v1;
        }else if(type===1){
          const cx1=seg[i++],cy1=seg[i++],cx2=seg[i++],cy2=seg[i++],t1=seg[i++],v1=seg[i++];
          if(time<=t1)return evalBezier(t0,v0,cx1,cy1,cx2,cy2,t1,v1,time);
          t0=t1;v0=v1;
        }else if(type===2){
          const t1=seg[i++],v1=seg[i++];
          if(time<t1)return v0;
          if(time===t1)return v1;
          t0=t1;v0=v1;
        }else if(type===3){
          const t1=seg[i++],v1=seg[i++];
          if(time<=t1)return v1;
          t0=t1;v0=v1;
        }else break;
      }
      return v0;
    }

    function applyMotion(model,motion,time,loop){
      if(!motion)return;
      const dur=Math.max(0.001,Number(motion.Meta?.Duration)||0.001);
      const t=loop?((time%dur)+dur)%dur:Math.min(Math.max(0,time),dur);
      const {parameters:P,parts:PT}=model.rig;
      for(const c of motion.Curves||[]){
        const v=evalCurve(c,t);if(v==null)continue;
        if(c.Target==='Parameter'){
          const idx=model.paramMap.get(c.Id);
          if(idx!=null)P.values[idx]=Math.max(P.minimumValues[idx],Math.min(P.maximumValues[idx],v));
        }else if(c.Target==='PartOpacity'){
          const idx=model.partMap.get(c.Id);
          if(idx!=null)PT.opacities[idx]=Math.max(0,Math.min(1,v));
        }
      }
    }

    function applyExpression(model,exp){
      if(!exp)return;
      const P=model.rig.parameters;
      for(const row of exp.Parameters||[]){
        const idx=model.paramMap.get(row.Id);if(idx==null)continue;
        const val=Number(row.Value)||0,blend=row.Blend||'Add';
        let next=P.values[idx];
        if(blend==='Overwrite')next=val;
        else if(blend==='Multiply')next*=val;
        else next+=val;
        P.values[idx]=Math.max(P.minimumValues[idx],Math.min(P.maximumValues[idx],next));
      }
    }

    function applyPose(model){
      const groups=model.pose?.Groups;if(!Array.isArray(groups))return;
      const PT=model.rig.parts;
      for(const group of groups){
        let winner=-1,bestOp=-1;
        for(const item of group||[]){
          const idx=model.partMap.get(item.Id);if(idx==null)continue;
          if(PT.opacities[idx]>0.5&&PT.opacities[idx]>bestOp){winner=idx;bestOp=PT.opacities[idx];}
        }
        if(winner<0&&group?.[0]){const idx=model.partMap.get(group[0].Id);if(idx!=null)winner=idx;}
        for(const item of group||[]){
          const idx=model.partMap.get(item.Id);if(idx==null)continue;
          const on=idx===winner?1:0;
          PT.opacities[idx]=on;
          for(const lk of item.Link||[]){const li=model.partMap.get(lk);if(li!=null)PT.opacities[li]=on;}
        }
      }
    }

    function applyBlink(model,seconds,hasMotion){
      if(hasMotion||!model.blinkIds?.length)return;
      const cyc=((seconds%4.2)+4.2)%4.2;
      let open=1;
      if(cyc>3.92){
        const p=(cyc-3.92)/0.28;
        open=p<0.45?1-p/0.45:(p-0.45)/0.55;
        open=Math.max(0,Math.min(1,open));
      }
      const P=model.rig.parameters;
      for(const idx of model.blinkIds)P.values[idx]=P.minimumValues[idx]+(P.maximumValues[idx]-P.minimumValues[idx])*open;
    }

    function createPhysicsState(phys){
      const settings=phys?.PhysicsSettings;
      if(!Array.isArray(settings)||!settings.length)return null;
      return settings.map(s=>({
        s,
        pts:(s.Vertices||[]).map(v=>({x:v.Position?.X||0,y:v.Position?.Y||0,vx:0,vy:0,rad:v.Radius||1,mob:v.Mobility||0.8,acc:v.Acceleration||1,del:v.Delay||1}))
      }));
    }
    function clonePhys(st){return st?st.map(g=>({s:g.s,pts:g.pts.map(p=>({...p}))})):null;}
    function stepPhysics(model,st,dt){
      if(!st)return;
      const P=model.rig.parameters;
      for(const g of st){
        const {s,pts}=g;if(pts.length<2)continue;
        let totalAngle=0,totalX=0,totalY=0;
        const norm=s.Normalization||{};
        const posMin=norm.Position?.Minimum??-10,posDef=norm.Position?.Default??0,posMax=norm.Position?.Maximum??10;
        for(const inp of s.Input||[]){
          const idx=model.paramMap.get(inp.Source?.Id);if(idx==null)continue;
          const val=P.values[idx],min=P.minimumValues[idx],def=P.defaultValues[idx],max=P.maximumValues[idx];
          const w=(inp.Weight??100)/100,sign=inp.Reflect?-1:1;
          const nVal=val>=def?(val-def)/Math.max(1e-5,max-def):(val-def)/Math.max(1e-5,def-min);
          const scaled=(inp.Type==='Angle'?nVal*45:nVal*(posMax-posMin)*0.5)*w*sign;
          if(inp.Type==='Angle')totalAngle+=scaled;
          else if(inp.Type==='X')totalX+=scaled;
          else if(inp.Type==='Y')totalY+=scaled;
        }
        pts[0].x=totalX;pts[0].y=totalY;
        const gravity=s.EffectiveGravity||{X:0,Y:-1},gx=gravity.X||0,gy=gravity.Y??-1;
        for(let i=1;i<pts.length;i++){
          const prev=pts[i-1],cur=pts[i];
          const ang=(totalAngle*Math.PI)/180;
          const tx=prev.x+Math.sin(ang)*cur.rad+gx*0.02*cur.rad;
          const ty=prev.y+Math.cos(ang)*cur.rad*(gy>=0?1:-1)+gy*0.02*cur.rad;
          const spring=Math.min(1,dt*14*cur.mob),damp=Math.pow(0.18,dt*Math.max(0.2,cur.del));
          cur.vx=(cur.vx+(tx-cur.x)*spring)*damp;
          cur.vy=(cur.vy+(ty-cur.y)*spring)*damp;
          cur.x+=cur.vx;cur.y+=cur.vy;
          const dx=cur.x-prev.x,dy=cur.y-prev.y,dist=Math.hypot(dx,dy)||1e-5;
          cur.x=prev.x+(dx/dist)*cur.rad;cur.y=prev.y+(dy/dist)*cur.rad;
        }
        for(const out of s.Output||[]){
          const vi=Math.max(1,Math.min(pts.length-1,out.VertexIndex||1));
          const p0=pts[vi-1],p1=pts[vi],dx=p1.x-p0.x,dy=p1.y-p0.y;
          const idx=model.paramMap.get(out.Destination?.Id);if(idx==null)continue;
          let raw=out.Type==='Angle'?Math.atan2(dx,-dy)*(out.Scale||1):dx*(out.Scale||1);
          if(out.Reflect)raw=-raw;
          const w=Math.max(0,Math.min(1,(out.Weight??100)/100));
          const next=P.values[idx]*(1-w)+raw*w;
          P.values[idx]=Math.max(P.minimumValues[idx],Math.min(P.maximumValues[idx],next));
        }
        void posDef;
      }
    }

    return {applyMotion,applyExpression,applyPose,applyBlink,createPhysicsState,clonePhys,stepPhysics};
  };
})();
