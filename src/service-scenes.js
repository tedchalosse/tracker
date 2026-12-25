'use strict';
// A local scenery forecast is never an assignment, booking or aircraft movement.
// Only authenticated own dated programme rows and the scoped rotation RPC are
// accepted. No renderer-provided route or filesystem path can enter this plan.
const service=require('../renderer/pilot-service');
const rotation=require('../renderer/service-rotation');
const DAY=86400000;
const fields=['key','number','reg','type','from','to','depEst','arrEst'];
const validCode=x=>typeof x==='string'&&/^[A-Z0-9]{4}$/.test(x);
function codes(list){return [...new Set((Array.isArray(list)?list:[]).filter(validCode))].slice(0,32);}
const day=t=>Number.isFinite(t)&&Number.isFinite(new Date(t).getTime())?new Date(t).toISOString().slice(0,10):'';
const identity=x=>x?Object.fromEntries(fields.map(k=>[k,x[k]])):null;
const exact=(a,b)=>!!a&&!!b&&fields.filter(k=>k!=='key').every(k=>a[k]===b[k])&&(!a.key||!b.key||a.key===b.key);
const own=(x,view)=>view?.assignment?.rows?.some(a=>a.state==='planned'&&a.review===false&&a.flight===x.number&&a.date===day(x.depEst)&&a.reg===x.reg&&a.type===x.type&&a.departure===x.from&&a.arrival===x.to&&Date.parse(a.dep_at)===x.depEst&&Date.parse(a.arr_at)===x.arrEst);
function booked(book,reg,now){
 if(!book||book.error||!Number.isFinite(book.confirmedAt)||book.confirmedAt>now||now-book.confirmedAt>120000||!Array.isArray(book.list))return false;
 const rows=book.list.filter(x=>x?.reg===reg&&Number.isFinite(x.until)&&x.until>now);
 return rows.length===1&&rows[0].mine===true&&rows[0].maint===false;
}
function matchesDuty(d,who,flight){return !!d&&d.who===who&&d.day===day(flight?.depEst)&&exact(d.anchor,flight);}
function nextPending(d,who,flight){return matchesDuty(d,who,flight)&&Array.isArray(d.future)&&d.future.length>0;}
function related(d,p){return !!d&&d.who===p.who&&d.day===p.day&&(exact(d.anchor,p.anchor)||(Array.isArray(d.future)&&d.future.some(x=>exact(x,p.anchor)))||p.previousCompleted===true&&d.anchor?.to===p.anchor.from&&d.anchor?.arrEst<=p.anchor.depEst);}
function merge(previous,plan){return {...plan,airports:codes([...(related(previous,plan)?previous.airports||[]:[]),...plan.airports])};}
function samePlan(a,b){return !!a&&!!b&&a.who===b.who&&a.day===b.day&&exact(a.anchor,b.anchor)&&JSON.stringify(a.future)===JSON.stringify(b.future)&&JSON.stringify(a.airports)===JSON.stringify(b.airports)&&a.verified===b.verified;}
function snapshot({who,flight,view,book,reports=[],data,previous,now=Date.now()}){
 if(!/^LAT\d{3,19}$/.test(who||'')||!flight||day(flight.depEst)!==day(now)||view?.source?.autoMode!=='auto_official'||!own(flight,view)||!view.assignment.qualifications?.some(q=>q.active===true&&q.type===flight.type))return null;
 const model=service.build({now,access:{status:'active',matricule:who},ownConfirmed:true,flight,program:view,reports});
 if(!model.authorized||!model.assignmentKnown||model.localConflict||model.reviewedAssignments?.length)return null;
 const anchor=model.assignments.find(x=>exact(x,flight)&&x.key===flight.key&&x.qualified===true);
 if(!anchor||(flight.doneAt?!anchor.reportAt:(!booked(book,anchor.reg,now)||anchor.reportAt||anchor.arrEst<=now)))return null;
 const parsed=rotation.parse(data,now);
 if(!parsed||!['ready','assigned','escale','empty'].includes(parsed.status))return null;
 const list=rotation.combine(model,parsed,now);
 // combine deliberately rejects inconsistent continuations. Do not silently
 // convert these into an empty duty/single-leg plan.
 if(parsed.rows.some(f=>!list.some(x=>exact(x,f))))return null;
 const idx=list.findIndex(x=>exact(x,anchor));
 if(idx<0)return null;
 const future=list.slice(idx+1);
 if(future.length>8||future.some((x,i)=>{
  const prior=i?future[i-1]:anchor;
  return !validCode(x.from)||!validCode(x.to)||x.from===x.to||x.from!==prior.to||x.depEst<prior.arrEst||day(x.depEst)!==day(now)||x.arrEst<=x.depEst||x.arrEst-x.depEst>DAY||x.reportAt||!['forecast','assigned'].includes(x.status)||
   (x.status==='forecast'?(x.reg!==prior.reg||x.type!==prior.type):!own(x,view)||x.qualified!==true);
 }))return null;
 return {who,day:day(now),anchor:identity(anchor),future:future.map(identity),airports:codes([anchor.from,anchor.to,...future.flatMap(x=>[x.from,x.to])]),verified:true,
  previousCompleted:!!previous&&model.assignments.some(x=>exact(x,previous.anchor)&&!!x.reportAt)};
}
// Only an already exact, selected official sector may fallback to its two
// airports. A stale/failed reading never invents airports or ends a duty.
function fallback(who,flight,previous){
 if(!flight||!/^LAT\d{3,19}$/.test(who||'')||!validCode(flight.from)||!validCode(flight.to))return null;
 const p={who,day:day(flight.depEst),anchor:identity(flight),future:[],airports:codes([flight.from,flight.to]),verified:false};
 if(related(previous,p)){
  const old=Array.isArray(previous.future)?previous.future:[];
  p.future=exact(previous.anchor,flight)?old:old.slice(old.findIndex(x=>exact(x,flight))+1);
  p.airports=codes([...(previous.airports||[]),...p.airports]);
 }
 return p;
}
module.exports={codes,exact,matchesDuty,nextPending,related,merge,samePlan,snapshot,fallback};
