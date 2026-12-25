(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.ServiceRotation=factory();})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
const types=new Set(['A319','A320','A321','A359','B738','B38M','B77W']);
const date=t=>new Date(t).toISOString().slice(0,10);
const stamp=x=>typeof x==='string'&&Number.isFinite(Date.parse(x))?Date.parse(x):null;
const validCode=x=>typeof x==='string'&&/^[A-Z0-9]{4}$/.test(x);
function parse(data,now){
 if(!data||data.date!==date(now)||!['ready','assigned','escale','review','empty','inactive','not-generated'].includes(data.status)||!Array.isArray(data.rows)||data.rows.length>4)return null;
 const rows=[],seen=new Set();let prior;
 for(const x of data.rows){
  const dep=stamp(x?.dep_at),arr=stamp(x?.arr_at),until=stamp(x?.occupied_until);
  if(!x||x.status!=='forecast'||!/^LAT[0-9]{2,4}[A-Z]?$/.test(x.flight)||seen.has(x.flight.replace(/^LAT0+/,'LAT'))||!validCode(x.departure)||!validCode(x.arrival)||x.departure===x.arrival||!types.has(x.type)||!/^[A-Z0-9-]{3,10}$/.test(x.reg)||dep===null||date(dep)!==data.date||arr===null||arr<=dep||arr-dep>720*60000||until===null||until<arr||dep<now||prior&&(prior.reg!==x.reg||prior.type!==x.type||prior.to!==x.departure||dep<prior.until+45*60000))return null;
  const row={number:x.flight,from:x.departure,to:x.arrival,reg:x.reg,type:x.type,depEst:dep,arrEst:arr,until,blockMin:(arr-dep)/60000,status:'forecast',supplementary:x.supplementary===true};rows.push(row);seen.add(x.flight.replace(/^LAT0+/,'LAT'));prior=row;
 }
 const slotEnd=stamp(data.slot_end);
 if(rows.length&&(!slotEnd||rows.at(-1).until>slotEnd))return null;
 let candidate=null;
 if(data.status==='ready'){
  const c=data.candidate,first=rows[0],after=stamp(data.after);
  if(!first||!c||!validCode(data.departure)||after===null||after<now+44*60000||date(after)!==data.date||c.flight!==first.number||c.reg!==first.reg||c.type!==first.type||c.departure!==first.from||c.arrival!==first.to||stamp(c.dep_at)!==first.depEst||stamp(c.arr_at)!==first.arrEst||stamp(c.occupied_until)!==first.until)return null;
  candidate={operation:data.operation==='claim'?'claim':'late-confirm',departure:data.departure,after:new Date(after).toISOString().replace(/\.000Z$/,'Z'),expected:c};
 }
 return {date:data.date,status:data.status,reason:typeof data.reason==='string'?data.reason:'',rows,slotEnd,candidate};
}
function parseReconsider(c,now){
 if(!c||typeof c!=='object'||Array.isArray(c)||c.date!==date(now)||!/^LAT[0-9]{2,4}[A-Z]?$/.test(c.flight||'')||!validCode(c.departure)||!validCode(c.arrival)||c.departure===c.arrival||!types.has(c.type)||!/^[A-Z0-9-]{3,10}$/.test(c.reg||''))return null;
 const prep=stamp(c.occupied_from),dep=stamp(c.dep_at),arr=stamp(c.arr_at),until=stamp(c.occupied_until),slotEnd=stamp(c.slot_end);
 if(prep===null||dep===null||arr===null||until===null||slotEnd===null||prep<now||dep<prep||arr<=dep||until<arr||slotEnd<until||date(dep)!==c.date)return null;
 return {expected:c,number:c.flight,from:c.departure,to:c.arrival,reg:c.reg,type:c.type,depEst:dep,arrEst:arr};
}
function parseOptions(data,now){
 if(!Array.isArray(data)||data.length>3)return [];
 const after=new Date(now+47*60000).toISOString(),seen=new Set(),out=[];
 for(const x of data){
  const c=x?.candidate;
  if(!c||seen.has(c.flight+'|'+c.reg))continue;
  const r=parse({date:date(now),status:'ready',operation:'claim',candidate:c,departure:c.departure,after,rows:x.rows,slot_end:x.slot_end},now);
  if(!r)continue;
  seen.add(c.flight+'|'+c.reg);out.push(r);
 }
 return out;
}
function activeRows(model,now){
 return (model?.assignments||[]).filter(f=>f.depEst&&date(f.depEst)===date(now)).sort((a,b)=>a.depEst-b.depEst);
}
function combine(model,rotation,now){
 const own=activeRows(model,now),forecast=rotation?.date===date(now)?rotation.rows:[];
 const keys=new Set(own.map(f=>f.number.replace(/^LAT0+/,'LAT')));
 const actual=own.map(f=>({...f,status:f.reportAt?'completed':f.arrEst<=now?'expired':'assigned'}));
 const last=actual.at(-1);
 const future=forecast.filter(f=>!keys.has(f.number.replace(/^LAT0+/,'LAT')));
 // Expiry is not completion or cancellation. A new independently eligible
 // server candidate may be shown, but never extrapolate from an unverified arrival.
 const independent=last?.status==='expired'&&rotation?.status==='ready'&&!!rotation.candidate&&!actual.some(f=>f.status==='assigned');
 if(last&&future.length&&!independent&&(last.status==='expired'||future[0].reg!==last.reg||future[0].type!==last.type||future[0].from!==last.to||future[0].depEst<last.arrEst))return actual;
 return [...actual,...future].sort((a,b)=>a.depEst-b.depEst);
}
function preferenceKey(who,now){return /^LAT\d{3,19}$/.test(who||'')?'lat.rotationAuto.'+who+'.'+date(now):null;}
function mayConfirm({explicit,rotation,flight,localPending,model,now}){
 return !!(explicit===true&&!flight&&!localPending&&model?.authorized&&model.assignmentKnown&&rotation?.status==='ready'&&rotation.candidate&&rotation.date===date(now)&&!model.reviewedAssignments?.length&&!model.assignments?.some(f=>!f.reportAt&&f.arrEst>now));
}
// A free flight may not silently take an existing official flight. Unknown
// schedules fail closed. Use estimated duration only to compare intervals.
function freeAllowed(assignment,plan,now){
 if(!assignment||!['confirmed','non_installé'].includes(assignment.status))return {ok:false,why:'Affectations personnelles non vérifiées. Actualise le planning.'};
 if(!plan?.origin||!plan?.destination||!validCode(plan.origin.icao)||!validCode(plan.destination.icao)||plan.origin.icao===plan.destination.icao||plan.demo||plan.latDispatch)return {ok:false,why:'Génère un nouveau dossier SimBrief pour le vol libre.'};
 const duration=Number(plan.schedIn)-Number(plan.schedOut);
 const end=Number.isFinite(duration)&&duration>0&&duration<=24*3600000?now+duration+30*60000:Infinity;
 if((assignment.rows||[]).some(a=>a.state==='planned'&&Date.parse(a.arr_at)>now&&Date.parse(a.dep_at)<end+45*60000))return {ok:false,why:'Une affectation se chevauche avec ce vol libre. Annule-la dans Ma journée avant de démarrer.'};
 return {ok:true};
}
return {parse,parseReconsider,parseOptions,combine,preferenceKey,mayConfirm,freeAllowed};
});
