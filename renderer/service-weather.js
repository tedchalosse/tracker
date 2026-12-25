(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.ServiceWeather=factory();})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
const presets={standard:'Confort : visibilité ≥ 5 km, plafond ≥ 1 000 ft',strict:'Confort renforcé : ≥ 8 km, plafond ≥ 1 500 ft'};
const key=f=>f&&/^[A-Z]{4}$/.test(f.to||'')&&Number.isSafeInteger(f.arrEst)?f.to+'|'+f.arrEst:'';
const id=f=>f?JSON.stringify([f.number,f.from,f.to,f.reg,f.type,f.depEst,f.arrEst]):'';
const ttl=3*60000;
function requests(flights){
 const seen=new Set(),out=[];
 for(const f of flights||[]){const k=key(f);if(k&&!seen.has(k)&&out.length<20){seen.add(k);out.push({airport:f.to,eta:f.arrEst});}}
 return out;
}
function index(data,req,preset,now){
 const accepted=new Set(req.map(r=>r.airport+'|'+r.eta)),out={};
 for(const x of Array.isArray(data)?data:[]){
  const k=x?.airport+'|'+x?.eta;
  if(!accepted.has(k)||x.preset!==preset||!['good','difficult','unknown'].includes(x.status)||!Number.isFinite(x.checkedAt)||now<x.checkedAt||now-x.checkedAt>=ttl||!Array.isArray(x.reasons))continue;
  if(Object.hasOwn(out,k))out[k]=null;else out[k]=x;
 }
 return out;
}
function fit(f,data,now,preset){
 const item=data?.[key(f)];
 return item&&item.preset===preset&&item.checkedAt<=now&&now-item.checkedAt<ttl?item:{status:'unknown',reasons:['Prévision d’arrivée non vérifiée'],airport:f?.to,eta:f?.arrEst,preset};
}
function options(primary,alternatives){
 const out=[],seen=new Set();
 if(primary?.status==='ready'&&primary.candidate&&primary.rows?.length){out.push({...primary});seen.add(id(primary.rows[0]));}
 for(const option of alternatives||[]){
  if(option?.status!=='ready'||!option.candidate||!option.rows?.length||seen.has(id(option.rows[0])))continue;
  seen.add(id(option.rows[0]));out.push({...option,candidate:{...option.candidate,operation:'option'}});
 }
 return out;
}
function choose(candidates,observations,now,preset){
 const excluded=[];let chosen=null;
 for(const c of candidates||[]){const f=c.rows[0],w=fit(f,observations,now,preset);
  if(w.status==='good'){chosen=c;break;}else excluded.push({f,w});
 }
 return {chosen,excluded};
}
return {presets,ttl,key,id,requests,index,fit,options,choose};
});
