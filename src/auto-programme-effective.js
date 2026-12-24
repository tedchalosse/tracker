'use strict';
// Effective daily rows: actual official dated programme, never generated routes.
// If the optional migration is absent, use established manual programme. Other
// failures are unknown, not a licence to display the template catalogue.
const lat=require('./lat');
const MIN=60000,DAY=86400000;
const day=t=>new Date(t).toISOString().slice(0,10);
const typeSet=new Set(['A319','A320','A321','A359','B738','B38M','B77W']);
const sources=new Set(['manual_catalogue','auto_official','auto_not_generated']);
const missing=e=>['PGRST202','42883'].includes(e?.code);
const stamp=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}T/.test(x)&&Number.isFinite(Date.parse(x))?Date.parse(x):null;
const code=x=>typeof x==='string'&&/^[A-Z0-9]{4}$/.test(x);
const reg=x=>typeof x==='string'&&/^[A-Z0-9-]{3,10}$/.test(x);
function normalize(data,wanted){
 if(!data||data.date!==wanted||!sources.has(data.source)||!Array.isArray(data.rows)||typeof data.enabled!=='boolean'||typeof data.auto_assign_enabled!=='boolean')return null;
 if(data.source==='auto_not_generated'&&data.rows.length)return null;
 const rows=[],ids=new Set();
 for(const x of data.rows){
   const dep=stamp(x?.dep_at),arr=stamp(x?.arr_at),official=data.source==='auto_official';
   if(!x||x.date!==wanted||typeof x.flight!=='string'||!/^LAT[0-9]{2,4}[A-Z]?$/.test(x.flight)||!code(x.departure)||!code(x.arrival)||x.departure===x.arrival||
     !typeSet.has(x.type)||dep===null||arr===null||day(dep)!==wanted||!Number.isSafeInteger(x.block_min)||x.block_min<20||x.block_min>1200||arr-dep!==x.block_min*MIN||
     x.status!=='planned'||typeof x.review!=='boolean'||(official&&(!reg(x.reg)||!Number.isSafeInteger(x.turn_min)||x.turn_min<45||!Number.isSafeInteger(x.rotation_order)||x.rotation_order<1||x.rotation_order>8)))return null;
   const id=x.flight.replace(/^LAT0+/,'LAT')+'|'+wanted;if(ids.has(id))return null;ids.add(id);
   const A=lat.BUNDLED.airports[x.departure],B=lat.BUNDLED.airports[x.arrival],km=A&&B?lat.km(A,B):null;
   rows.push({key:x.flight+'-'+wanted,number:x.flight,callsign:x.flight,from:x.departure,to:x.arrival,depEst:dep,arrEst:arr,blockMin:x.block_min,
     type:x.type,model:({A359:'A350-900',B77W:'777-300ER',B738:'737-800',B38M:'737 MAX 8'})[x.type]||x.type,
     dep:new Date(dep).toISOString().slice(11,16),block:x.block_min,scheduled:true,distKm:km,cat:lat.category(km,x.block_min),
     fromName:A?.city||'',toName:B?.city||'',fromPos:A?[A.lat,A.lon]:null,toPos:B?[B.lat,B.lon]:null,status:x.review?'Programmé · à revoir':'Programmé',
     plannedReg:official?x.reg:'',turnMin:official?x.turn_min:null,rotationOrder:official?x.rotation_order:null,review:x.review,official});
 }
 return {source:data.source,enabled:data.enabled,autoAssign:data.auto_assign_enabled,rows};
}
async function read(chat,now=Date.now(),opts={}){
 const today=day(now),yesterday=day(now-DAY);let initialRead=true;
 try{
  await chat.session();
  const rpc=(name,args)=>chat.sb.rpc(name,args);
  let t=await rpc('lat_auto_program',{p_day:today});
  if(t?.error&&missing(t.error))return {legacy:true,notice:'Module de programme auto non installé.'};
  initialRead=false;
  let current=t?.error?null:normalize(t?.data,today);
  if(!current)return {ok:false,error:'Programme daté indisponible ou incohérent ; aucun catalogue supposé.'};
  let notice='';
  // Exactly one explicit Direction Planning open can request generation after
  // prior active consent; the server checks role and opt-in again. No cron/poll.
  if(opts.openDirection===true&&opts.admin===true&&current.enabled&&current.source==='auto_not_generated'){
   const result=await rpc('lat_auto_generate',{p_day:today});
   if(result.error)notice='Génération automatique non confirmée. Aucun programme supposé ; consulte le panneau Direction.';
   else if(result.data?.status==='official'){
     t=await rpc('lat_auto_program',{p_day:today});current=t?.error?null:normalize(t?.data,today);
     if(!current)return {ok:false,error:'Programme généré mais lecture non confirmée.'};
     notice='Programme officiel généré · '+current.rows.length+' vol(s) planifié(s).';
   }else notice='Génération non confirmée ; consulte le panneau Direction.';
  }
  if(opts.openDirection===true&&opts.admin===true&&current.enabled&&current.autoAssign&&current.source==='auto_official'){
   const result=await rpc('lat_auto_assign_day',{p_day:today});
   if(result.error)notice+=(notice?' ':'')+'Affectations non confirmées ; consulte le panneau Direction.';
   else if(Number.isSafeInteger(result.data?.assigned)&&result.data.assigned>=0)notice+=(notice?' ':'')+result.data.assigned+' nouvelle(s) affectation(s) planifiée(s) · aucune réservation automatique.';
  }
  const prev=await rpc('lat_auto_program',{p_day:yesterday});
  const previous=prev?.error?null:normalize(prev?.data,yesterday);
  if(!previous)return {ok:false,error:'Programme de la veille indisponible ; rotations nocturnes non vérifiées.'};
  if(current.source!=='manual_catalogue')notice+=(notice?' ':'')+'Planning Discord existant conservé, non actualisé automatiquement en mode officiel.';
  const evidence=[...previous.rows,...current.rows];
  return {ok:true,flights:[...previous.rows.filter(f=>f.arrEst>now),...current.rows].sort((a,b)=>a.depEst-b.depEst||a.number.localeCompare(b.number)),
    evidence,mode:current.source,enabled:current.enabled,autoAssign:current.autoAssign,notice,
    // Any dated official/auto-pending source requires dated scoring, never old recurrence.
    dated:current.source!=='manual_catalogue'||previous.source!=='manual_catalogue'};
 }catch(e){if(initialRead&&missing(e))return {legacy:true,notice:'Module de programme auto non installé.'};return {ok:false,error:'Programme daté indisponible ; aucune route supposée.'};}
}
// Read-only gate for existing legacy publication. Missing migration or manual mode
// preserves prior behavior; official/unknown never posts hypothetical routes.
async function discordMode(chat,now=Date.now()){
 try{await chat.session();const today=day(now),r=await chat.sb.rpc('lat_auto_program',{p_day:today});
  if(r?.error)return missing(r.error)?'legacy':'unknown';
  const d=r?.data;if(d?.date!==today)return 'unknown';
  if(d.source==='manual_catalogue'&&d.enabled===false)return 'legacy';
  return ['auto_official','auto_not_generated'].includes(d.source)?'official':'unknown';
 }catch(e){return missing(e)?'legacy':'unknown';}
}
function punctuality(report,pick,evidence){
 if(!pick||!Array.isArray(evidence))return null;
 const found=evidence.filter(f=>f.key===pick.key&&f.number===pick.number&&f.from===pick.from&&f.to===pick.to&&f.type===pick.type&&f.depEst===pick.depEst&&f.arrEst===pick.arrEst);
 if(found.length!==1)return null;const f=found[0];
 if(f.review||report.from!==f.from||report.to!==f.to||String(report.flightNumber||report.callsign||'').trim().toUpperCase().replace(/^LAT0+/,'LAT')!==f.number.replace(/^LAT0+/,'LAT'))return null;
 if(f.official&&(!f.plannedReg||pick.reg!==f.plannedReg||report.companyReg!==f.plannedReg))return null;
 const inAt=Date.parse(report.date),outAt=Number.isFinite(report.blockMinutes)&&report.blockMinutes>=0?inAt-report.blockMinutes*MIN:null;
 if(!Number.isFinite(inAt))return null;const ref=outAt??inAt-f.blockMin*MIN;
 if(ref-f.depEst< -3*3600000||ref-f.depEst>6*3600000)return null;
 const arrDelay=Math.round((inAt-f.arrEst)/MIN);
 return {number:f.number,from:f.from,to:f.to,schedDep:f.depEst,schedArr:f.arrEst,actualOut:outAt,actualIn:inAt,depDelay:outAt==null?null:Math.round((outAt-f.depEst)/MIN),arrDelay,onTime:arrDelay<=15};
}
module.exports={normalize,read,punctuality,discordMode};
