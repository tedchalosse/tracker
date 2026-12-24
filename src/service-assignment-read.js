'use strict';
// Whitelist only the caller's own portal rows. Direction metadata never enters
// the personal service/PDF cache. Treat malformed or stale data as unavailable.
const {TYPES}=require('./assignment-portal');
const types=new Set(TYPES),code=x=>typeof x==='string'&&/^[A-Z0-9]{4}$/.test(x),reg=x=>typeof x==='string'&&/^[A-Z0-9-]{3,10}$/.test(x);
const stamp=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}T/.test(x)&&Number.isFinite(Date.parse(x))?Date.parse(x):null;
const unavailable=()=>({status:'unavailable',readAt:0,rows:[],qualifications:[],availability:[]});
function read(r,now){
 if(!r?.ok){const x=unavailable();if(typeof r?.error==='string'&&r.error.includes('Module d’affectation non installé'))x.status='non_installé';return x;}
 const d=r.data;if(!d||!Array.isArray(d.assignments)||!Array.isArray(d.qualifications)||!Array.isArray(d.availability)||d.assignments.length>1000||d.qualifications.length>7||d.availability.length>1000)return unavailable();
 const rows=[],qualifications=[],availability=[],seen=new Set(),qs=new Set(),as=new Set();
 for(const x of d.assignments){const dep=stamp(x?.dep_at),arr=stamp(x?.arr_at);if(!x||!/^LAT[0-9]{2,4}[A-Z]?$/.test(x.flight)||dep===null||arr===null||arr<=dep||arr-dep>1200*60000||x.date!==new Date(dep).toISOString().slice(0,10)||!code(x.departure)||!code(x.arrival)||x.departure===x.arrival||!reg(x.reg)||!types.has(x.type)||!['planned','released'].includes(x.state)||!(x.review===null||typeof x.review==='boolean'))return unavailable();
   const k=x.flight.replace(/^LAT0+/,'LAT')+'|'+x.date;if(seen.has(k))return unavailable();seen.add(k);
   rows.push({flight:x.flight,date:x.date,dep_at:new Date(dep).toISOString(),arr_at:new Date(arr).toISOString(),departure:x.departure,arrival:x.arrival,reg:x.reg,type:x.type,state:x.state,review:x.review});
 }
 for(const x of d.qualifications){if(!x||!types.has(x.type)||typeof x.active!=='boolean'||qs.has(x.type))return unavailable();qs.add(x.type);qualifications.push({type:x.type,active:x.active});}
 for(const x of d.availability){const start=stamp(x?.starts_at),end=stamp(x?.ends_at);if(!x||!Number.isSafeInteger(x.id)||x.id<1||as.has(x.id)||start===null||end===null||end<=start||end-start>86400000||!code(x.departure)||typeof x.active!=='boolean')return unavailable();as.add(x.id);availability.push({id:x.id,starts_at:new Date(start).toISOString(),ends_at:new Date(end).toISOString(),departure:x.departure,active:x.active});}
 return {status:'confirmed',readAt:now,rows,qualifications,availability};
}
function match(a,f){
 return a.flight===f.number&&a.date===new Date(f.depEst).toISOString().slice(0,10)&&Date.parse(a.dep_at)===f.depEst&&Date.parse(a.arr_at)===f.arrEst&&a.departure===f.from&&a.arrival===f.to&&a.reg===f.plannedReg&&a.type===f.type;
}
function selectionAllowed(view,f,now){
 if(view?.source?.autoMode!=='auto_official'||view.error||!Number.isFinite(view.source.generatedAt)||view.source.generatedAt>now||now-view.source.generatedAt>15*60000||!Array.isArray(view.flights))return false;
 const a=view.assignment;if(a?.status!=='confirmed'||a.readAt>now||now-a.readAt>15*60000||!Array.isArray(a.rows)||!Array.isArray(a.qualifications))return false;
 const found=view.flights.filter(x=>x.key===f?.key&&x.number===f.number&&x.from===f.from&&x.to===f.to&&x.type===f.type&&x.depEst===f.depEst&&x.arrEst===f.arrEst&&x.plannedReg===f.reg&&x.official===true&&x.scheduled===true&&x.review===false&&reg(x.plannedReg));if(found.length!==1)return false;
 const row=found[0],own=a.rows.filter(x=>x.state==='planned'&&Date.parse(x.arr_at)>now&&x.review===false);
 const overlap=a.rows.some(x=>x.state==='planned'&&x.review!==false&&Date.parse(x.arr_at)>now);
 if(overlap)return false;
 const matching=own.filter(x=>match(x,row));
 // In auto mode require a fresh exact personal assignment and active qualification.
 // No unassigned official occurrence may be prepared as a personal flight.
 return row.depEst>now&&matching.length===1&&a.qualifications.some(q=>q.type===row.type&&q.active);
}
module.exports={read,unavailable,selectionAllowed};
