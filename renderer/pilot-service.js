(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.PilotService=factory();})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
const MIN=60000,DAY=86400000;
const clean=(v,n=100)=>typeof v==='string'?v.replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,n):'';
const code=v=>/^[A-Z0-9]{4}$/.test(clean(v,8))?clean(v,8):'';
const reg=v=>/^[A-Z0-9-]{3,10}$/.test(clean(v,12))?clean(v,12):'';
const aircraft=v=>/^[A-Z0-9]{3,8}$/.test(clean(v,12))?clean(v,12):'';
const num=v=>/^[A-Z0-9]*\d[A-Z0-9]*$/.test(clean(v,16).replace(/\s/g,''))?clean(v,16).replace(/\s/g,''):'';
const time=v=>typeof v==='number'&&Number.isFinite(v)&&v>0&&Number.isFinite(new Date(v).getTime())?v:null;
const fresh=(v,now,ttl)=>time(v)!==null&&v<=now&&now-v<=ttl;
const array=v=>Array.isArray(v)?v:[];
function leg(x){
 const from=code(x?.from),to=code(x?.to),type=aircraft(x?.type),departure=time(x?.depEst),arrival=time(x?.arrEst);
 if(!from||!to||from===to||!type)return null;
 const valid=departure!==null&&arrival!==null&&arrival>departure&&arrival-departure<=DAY;
 return {key:clean(x.key),number:num(x.number||x.callsign),from,to,type,reg:reg(x.reg),fromName:clean(x.fromName),toName:clean(x.toName),
  model:clean(x.model,32)||type,depEst:valid?departure:null,arrEst:valid?arrival:null,blockMin:valid?(arrival-departure)/MIN:null,distKm:Number.isFinite(x.distKm)&&x.distKm>=0?x.distKm:null,
  cat:['court','moyen','long'].includes(x.cat)?x.cat:'',doneAt:time(x.doneAt)};
}
const modeOf=p=>['non_installé','manual_catalogue','auto_official','auto_not_generated','inconnu'].includes(p?.source?.autoMode)?p.source.autoMode:(p?.source&&p.source.autoMode==null?'manual_catalogue':'inconnu');
const manualMode=m=>m==='non_installé'||m==='manual_catalogue';
function programFresh(p,now){const m=modeOf(p);return (manualMode(m)||m==='auto_official')&&!p?.error&&p?.source?.name==='programme de la compagnie'&&fresh(p?.source?.generatedAt,now,15*MIN)&&Array.isArray(p?.flights);}
function confirmedProgram(p,now){
 if(!programFresh(p,now))return [];
 const keyed=new Map(),occurrences=new Map(),bad=new Set();
 for(const x of p.flights){const f=x?.scheduled===true?leg(x):null;if(!f||!f.key||!f.number||!f.depEst||!f.arrEst||!Number.isInteger(f.blockMin))continue;
  const auto=modeOf(p)==='auto_official',planned=reg(x.plannedReg);if(auto&&(!planned||x.official!==true||x.review===true))continue;
  if(auto){f.reg=planned;f.plannedReg=planned;f.official=true;}
  const occurrence=f.number+'|'+f.depEst,signature=[f.key,f.number,f.from,f.to,f.type,f.depEst,f.arrEst,f.plannedReg||''].join('|');
  for(const other of [keyed.get(f.key),occurrences.get(occurrence)])if(other&&other.signature!==signature){bad.add(f.key);bad.add(other.f.key);}
  if(!keyed.has(f.key))keyed.set(f.key,{signature,f});if(!occurrences.has(occurrence))occurrences.set(occurrence,{signature,f});
 }
 return [...keyed.values()].filter(x=>!bad.has(x.f.key)).map(x=>({...x.f,dep:new Date(x.f.depEst).toISOString().slice(11,16),block:x.f.blockMin,scheduled:true})).sort((a,b)=>a.depEst-b.depEst);
}
function bookingState(h,hg,book,now){
 if(!h||!reg(h.reg)||!aircraft(h.type)||!code(h.location)||h.active!==true||h.condition==null||h.condition===''||!Number.isFinite(+h.condition)||+h.condition<60||hg?.error||book?.error||!fresh(hg?.homeReadAt,now,180000)||!fresh(book?.confirmedAt,now,120000)||hg.bookingsKnown!==true||!Array.isArray(hg.bookings)||!Array.isArray(book.list))return 'unknown';
 const a=hg.bookings.filter(b=>b?.reg===h.reg&&time(b.until)!==null&&b.until>now),b=book.list.filter(b=>b?.reg===h.reg&&time(b.until)!==null&&b.until>now);
 // Invalid or contradictory rows are not proof of availability.
 if([...hg.bookings,...book.list].some(x=>x?.reg===h.reg&&(time(x.until)===null||typeof x.maint!=='boolean'||typeof x.mine!=='boolean')))return 'unknown';
 if(a.length>1||b.length>1||a.length!==b.length)return 'unknown';
 if(!a.length)return 'available';
 if(a[0].mine!==b[0].mine||a[0].maint!==b[0].maint||a[0].until!==b[0].until)return 'unknown';
 return b[0].maint?'maintenance':b[0].mine?'mine':'reserved';
}
function maintenanceFit(h){
  const n=v=>v!==null&&v!==''&&Number.isFinite(Number(v))&&Number(v)>=0;
  return !!h&&n(h.since_check)&&Number(h.since_check)<9000&&n(h.pending_maint)&&Number(h.pending_maint)===0&&h.pending_hard===false;
}
function exactProgram(leg,p){
 return p.find(x=>x.key===leg.key&&x.number===leg.number&&x.from===leg.from&&x.to===leg.to&&x.type===leg.type&&x.depEst===leg.depEst&&x.arrEst===leg.arrEst&&(!x.plannedReg||x.plannedReg===leg.reg))||null;
}
function ownAssignments(program,schedule,now){
 const p=program?.assignment;if(modeOf(program)!=='auto_official'||!programFresh(program,now)||p?.status!=='confirmed'||!fresh(p.readAt,now,15*MIN)||!Array.isArray(p.rows))return [];
 const known=array(p.qualifications),byKey=new Map(),bad=new Set();
 const iso=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T/.test(v)&&Number.isFinite(Date.parse(v))?Date.parse(v):null;
 for(const r of p.rows){
  if(r?.state!=='planned'||r.review===true||r.review!==false&&r.review!=null)continue;
  const dep=iso(r.dep_at),arr=iso(r.arr_at),date=typeof r.date==='string'?r.date:'';
  if(dep===null||arr===null||date!==new Date(dep).toISOString().slice(0,10)||arr<=dep)continue;
  const match=schedule.filter(x=>x.number===num(r.flight)&&x.from===code(r.departure)&&x.to===code(r.arrival)&&x.type===aircraft(r.type)&&x.plannedReg===reg(r.reg)&&x.depEst===dep&&x.arrEst===arr);
  if(match.length!==1)continue;
  const f=match[0], row={...f,kind:'assignment',source:'Programme officiel daté · affectation personnelle',assigned:true,assignmentStatus:'planned',assignmentProofAt:p.readAt,official:true,qualified:known.some(q=>q?.type===f.type&&q.active===true)};
  if(byKey.has(f.key)){const prev=byKey.get(f.key);if(prev.reg!==row.reg||prev.depEst!==row.depEst||prev.arrEst!==row.arrEst)bad.add(f.key);}else byKey.set(f.key,row);
 }
 const rows=[...byKey.values()].filter(x=>!bad.has(x.key)).sort((a,b)=>a.depEst-b.depEst);
 // An overlapping pair for one pilot is not a usable assignment, even if returned by the server.
 const overlap=new Set();for(let i=0;i<rows.length;i++)for(let j=i+1;j<rows.length;j++)if(rows[i].depEst<rows[j].arrEst&&rows[j].depEst<rows[i].arrEst){overlap.add(rows[i].key);overlap.add(rows[j].key);}
 return rows.filter(x=>!overlap.has(x.key));
}
// Keep authenticated, future planned rows that cannot be prepared visible as
// "à revoir", never as an official/qualified flight. Exact raw identity is
// independent of the current catalogue or availability validation.
function reviewRows(program,known,confirmed,g,now){
 if(!known)return [];
 const rows=[];
 for(const a of array(program?.assignment?.rows)){
  const dep=Date.parse(a?.dep_at),end=Date.parse(a?.arr_at),n=num(a?.flight),from=code(a?.departure),to=code(a?.arrival),r=reg(a?.reg),kind=aircraft(a?.type);
  if(a?.state!=='planned'||!/^LAT[0-9]{2,4}[A-Z]?$/.test(n)||!from||!to||from===to||!r||!['A319','A320','A321','A359','B738','B38M','B77W'].includes(kind)||!Number.isFinite(dep)||dep<=now||!Number.isFinite(end)||end<=dep||end-dep>DAY||a.date!==new Date(dep).toISOString().slice(0,10))continue;
  const f={key:'review:'+n+':'+a.date,number:n,from,to,type:kind,reg:r,depEst:dep,arrEst:end,kind:'assignment-review'};
  const exact=x=>!!x&&['number','from','to','type','reg','depEst','arrEst'].every(k=>x[k]===f[k]);
  if(confirmed.some(exact))continue;
  rows.push({...f,localPrepared:exact(g)&&!g.doneAt});
 }
 return rows.sort((a,b)=>a.depEst-b.depEst);
}
function sameAssignment(x,y){return !!x&&!!y&&['key','number','from','to','type','reg','depEst','arrEst'].every(k=>x[k]===y[k]);}
function reportProof(reports,who,f,now){
 if(!/^LAT\d{3,19}$/.test(who||'')||!f.key||!f.reg)return null;
 const matches=array(reports).filter(r=>r?.mode==='sim'&&r.pilotMatricule===who&&r.companyReg===f.reg&&r.plannedKey===f.key&&r.from===f.from&&r.to===f.to&&typeof r.recoveryId==='string'&&r.recoveryId&&Number.isFinite(Date.parse(r.date))&&Date.parse(r.date)<=now);
 return matches.length===1?Date.parse(matches[0].date):null;
}
function simbrief(p){
 if(!p||p.demo)return null;
 const from=code(p.origin?.icao),to=code(p.destination?.icao);if(!from||!to||from===to)return null;
 const departure=time(p.schedOut),arrival=time(p.schedIn),valid=departure!==null&&arrival!==null&&arrival>departure&&arrival-departure<=DAY;
 return {number:num(p.flightNumber)||num(p.callsign),from,to,fromName:clean(p.origin?.name),toName:clean(p.destination?.name),type:aircraft(p.aircraft),reg:reg(p.registration),
  depEst:valid?departure:null,arrEst:valid?arrival:null,blockMin:valid?(arrival-departure)/MIN:null,generatedAt:time(p.generatedAt),source:'Dossier SimBrief · non réservé',booking:'unknown'};
}
function build({now=Date.now(),access,ownConfirmed=false,flight,day,plan,manualPlan,program,hg,book,selectedReg,reports,pilotName,presentation=45}={}){
 const authorized=access?.status==='active'&&/^LAT\d{3,19}$/.test(access?.matricule||'');
 const result={authorized,pilot:authorized?clean(pilotName,48):'',matricule:authorized?access.matricule:'',current:null,next:null,turnMinutes:null,presentation: [30,45,60,90].includes(presentation)?presentation:0,presentationAt:null,planes:[],selected:null,available:[],programKnown:false,localUnavailable:false,mode:modeOf(program),assignmentKnown:false,assignments:[],reviewedAssignments:[],localConflict:false,canPrepare:false};
 if(!authorized)return result;
 const schedule=confirmedProgram(program,now);result.programKnown=programFresh(program,now);result.assignmentKnown=result.mode==='auto_official'&&result.programKnown&&program?.assignment?.status==='confirmed'&&fresh(program.assignment.readAt,now,15*MIN)&&Array.isArray(program.assignment.rows);
 const all=array(hg?.fleet),seen=new Set(),dupes=new Set();for(const h of all){if(seen.has(h?.reg))dupes.add(h.reg);else seen.add(h?.reg);}
 result.planes=all.filter(h=>!dupes.has(h?.reg)&&maintenanceFit(h)).map(h=>({reg:reg(h.reg),type:aircraft(h.type),location:code(h.location),state:bookingState(h,hg,book,now),remaining:9000-Number(h.since_check)})).filter(h=>h.reg&&h.type&&['available','mine'].includes(h.state)).sort((a,b)=>a.reg.localeCompare(b.reg));
 result.selected=result.planes.find(a=>a.reg===selectedReg)||result.planes[0]||null;
 if(flight&&ownConfirmed!==true)result.localUnavailable=true;
 const g=ownConfirmed===true?leg(flight):null;
 if(result.mode==='auto_official'){
   result.assignments=ownAssignments(program,schedule,now).map(f=>{const h=all.filter(x=>x.reg===f.reg),status=h.length===1?bookingState(h[0],hg,book,now):'unknown';return {...f,booking:status==='mine'?'confirmed':'unknown',reportAt:reportProof(reports,access.matricule,f,now)};});
   result.reviewedAssignments=reviewRows(program,result.assignmentKnown,result.assignments,g,now);
   const pending=result.assignments.filter(x=>!x.reportAt&&x.arrEst>now);
   const chosen=pending.find(x=>sameAssignment(x,g)&&!g.doneAt)||pending[0];
   if(chosen){
     result.current={...chosen,localPrepared:sameAssignment(chosen,g)&&!g.doneAt};
     result.localConflict=!!(flight&&(!g||!g.doneAt&&!sameAssignment(chosen,g)));
     const h=result.planes.find(x=>x.reg===chosen.reg);result.selected=h||null;
     result.canPrepare=!!(!result.localConflict&&!result.current.localPrepared&&chosen.qualified&&chosen.depEst>=now&&h&&h.type===chosen.type&&h.location===chosen.from&&chosen.blockMin<h.remaining&&!array(book?.list).some(x=>x?.mine===true&&x.reg!==chosen.reg&&x.until>now));
     const next=pending.find(x=>x.depEst>=chosen.arrEst&&x.key!==chosen.key);if(next){result.next=next;if(next.reg===chosen.reg&&next.from===chosen.to&&next.depEst-chosen.arrEst<=DAY)result.turnMinutes=Math.round((next.depEst-chosen.arrEst)/MIN);}
     if(result.presentation)result.presentationAt=chosen.depEst-result.presentation*MIN;
     return result;
   }
 }
 if(g){
   const b=all.filter(h=>h.reg===g.reg),status=b.length===1?bookingState(b[0],hg,book,now):'unknown';
   const official=exactProgram(g,schedule),done=reportProof(reports,access.matricule,g,now);
   result.current={...g,source:official?'Programme serveur · sélection enregistrée':'Sélection locale · horaires estimés',booking:status==='mine'?'confirmed':'unknown',kind:'selection',reportAt:done,official:!!official};
   const legs=array(day).map(leg).filter(Boolean),same=legs.filter(x=>x.key===g.key&&x.reg===g.reg&&x.from===g.from&&x.to===g.to&&x.type===g.type);
   if(same.length===1){const next=legs[legs.indexOf(same[0])+1];if(next&&!next.doneAt&&next.reg===g.reg&&next.type===g.type&&next.from===g.to&&next.key!==g.key){
      const on=exactProgram(next,schedule);result.next={...next,source:on?'Programme serveur':'Sélection locale · estimation',official:!!on};
      if(g.arrEst&&next.depEst&&next.depEst>=g.arrEst&&next.depEst-g.arrEst<=DAY)result.turnMinutes=Math.round((next.depEst-g.arrEst)/MIN);
   }}
 }else{
   const ofp=simbrief(manualPlan)||simbrief(plan);
   if(ofp)result.current={...ofp,kind:'manual'};
 }
 if(result.current?.depEst&&result.presentation)result.presentationAt=result.current.depEst-result.presentation*MIN;
 if(manualMode(result.mode)&&!result.localUnavailable&&(!g||!!g.doneAt)&&result.selected){
   // A selected registration is only a local display preference. Booking remains an explicit user action.
   result.available=schedule.filter(f=>f.type===result.selected.type&&f.from===result.selected.location&&f.depEst>=now&&f.blockMin<result.selected.remaining);
 }
 return result;
}
// Home shows only a future personal dated assignment; neither a local selection
// nor a SimBrief plan is evidence of an assignment. A delayed or past departure
// remains in Ma journée, but is never described as the next confirmed flight.
function homeAssignment(snapshot,reports,now=Date.now()){
 const access=snapshot?.access,program=snapshot?.program;
 const validIdentity=access?.status==='active'&&/^LAT\d{3,19}$/.test(access?.matricule||'');
 if(!validIdentity||snapshot?.day!==new Date(now).toISOString().slice(0,10)||program?.error||!fresh(program?.source?.generatedAt,now,15*MIN))return {state:'unavailable'};
 const mode=modeOf(program);
 if(mode==='auto_not_generated'&&program?.source?.name==='programme de la compagnie')return {state:'not-generated'};
 if(manualMode(mode))return {state:'manual'};
 const m=build({now,access,program,reports});
 if(!m.assignmentKnown)return {state:'unavailable'};
 const planned=array(program.assignment.rows).filter(r=>r?.state==='planned');
 const todayRows=planned.filter(r=>r.date===snapshot.day);
 const upcoming=m.assignments.filter(f=>!f.reportAt&&f.depEst>=now&&new Date(f.depEst).toISOString().slice(0,10)===snapshot.day);
 const match=(r,f)=>r.flight===f.number&&r.reg===f.reg&&r.type===f.type&&r.departure===f.from&&r.arrival===f.to&&Date.parse(r.dep_at)===f.depEst&&Date.parse(r.arr_at)===f.arrEst;
 const next=upcoming.find(f=>f.qualified===true&&todayRows.some(r=>r.review===false&&match(r,f))&&!planned.some(r=>!match(r,f)&&Date.parse(r.dep_at)<f.arrEst&&Date.parse(r.arr_at)>f.depEst));
 // A planned row requiring review, an invalid programme match or a missing
 // qualification is not proof of an empty personal schedule. Tomorrow's rows
 // are forecast information, not an unexplained missing occurrence today.
 if(next)return {state:'confirmed',flight:next};
 const pendingProof=todayRows.some(r=>Date.parse(r.dep_at)>=now&&!m.assignments.some(f=>f.reportAt&&match(r,f)));
 if(upcoming.length||pendingProof)return {state:'review'};
 return {state:'empty'};
}
return {build,confirmedProgram,bookingState,leg,exactProgram,modeOf,manualMode,ownAssignments,sameAssignment,homeAssignment};
});
