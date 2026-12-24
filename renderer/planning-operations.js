(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.PlanningOperations=factory();})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
const MIN=60000,DAY=86400000;
const clean=(v,n=60)=>typeof v==='string'?v.replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,n):'';
const reg=v=>{const x=clean(v,20);return /^[A-Z0-9-]{3,10}$/.test(x)?x:'';};
const icao=v=>{const x=clean(v,8);return /^[A-Z0-9]{4}$/.test(x)?x:'';};
const type=v=>{const x=clean(v,10);return /^[A-Z0-9]{3,8}$/.test(x)?x:'';};
const number=v=>/^[A-Z0-9]{2,12}$/.test(clean(v,14).replace(/\s/g,''))?clean(v,14).replace(/\s/g,''):'';
const nkey=v=>number(v).replace(/^LAT0+(?=\d)/,'LAT');
const time=v=>typeof v==='number'&&Number.isFinite(v)&&v>0?v:typeof v==='string'&&/^\d{4}-\d\d-\d\dT/.test(v)&&Number.isFinite(Date.parse(v))?Date.parse(v):null;
const fresh=(v,now,ttl)=>time(v)!==null&&time(v)<=now&&now-time(v)<=ttl;
const array=v=>Array.isArray(v)?v:[];
const interval=(a,b)=>a!==null&&b!==null&&b>a&&b-a<=DAY;
const unique=(arr,fn)=>{const m=new Map(),d=new Set();for(const x of arr){const k=fn(x);if(!k)continue;if(m.has(k)){d.add(k);continue;}m.set(k,x);}for(const k of d)m.delete(k);return m;};
function leg(x){
  const from=icao(x?.from),to=icao(x?.to),num=number(x?.number||x?.callsign),dep=time(x?.depEst),arr=time(x?.arrEst);
  if(!from||!to||from===to||!num||!interval(dep,arr))return null;
  return {key:clean(x.key,100),number:num,from,to,type:type(x.type),estimatedDep:dep,estimatedArr:arr,blockMin:(arr-dep)/MIN,doneAt:time(x.doneAt)};
}
const row=(fields)=>({kind:'unknown',status:'unknown',number:'',from:'',to:'',type:'',key:'',scheduledDep:null,scheduledArr:null,estimatedDep:null,estimatedArr:null,actualDep:null,actualArr:null,actualDestination:'',reportAt:null,recordedAt:null,delayMin:null,irregularities:[],pilot:'',pilotSource:'',source:'Données non confirmées',...fields});
function programAvailable(program,now=Date.now()){
  return !program?.error&&program?.source?.name==='programme de la compagnie'&&fresh(program?.source?.generatedAt,now,15*MIN)&&Array.isArray(program?.flights);
}
// Only rows carried by a fresh server catalogue. Never use integrated/stale data, clock status, or a proposed flight.
// Identical repeated rows collapse; conflicting identities are excluded, never guessed.
function confirmedProgram(program,now=Date.now()){
  if(!programAvailable(program,now))return [];
  const byKey=new Map(),byOccurrence=new Map(),conflicts=new Set();
  for(const x of program.flights){
    if(x?.scheduled!==true)continue;
    const l=leg(x);
    if(!l||!l.key||!l.type||!Number.isInteger(l.blockMin))continue;
    const out={key:l.key,number:l.number,callsign:l.number,from:l.from,to:l.to,type:l.type,
      depEst:l.estimatedDep,arrEst:l.estimatedArr,blockMin:l.blockMin,block:l.blockMin,dep:new Date(l.estimatedDep).toISOString().slice(11,16),scheduled:true,
      fromName:clean(x.fromName,100),toName:clean(x.toName,100),model:clean(x.model,32),cat:clean(x.cat,20),plannedReg:reg(x.plannedReg),review:x.review===true,official:x.official===true,turnMin:Number.isSafeInteger(x.turnMin)&&x.turnMin>=45?x.turnMin:null,rotationOrder:Number.isSafeInteger(x.rotationOrder)?x.rotationOrder:null,distKm:Number.isFinite(x.distKm)&&x.distKm>=0?x.distKm:null};
    const identity=[nkey(out.number),out.depEst].join('|');
    if(out.official&&!out.plannedReg)continue;
    const exact=[out.key,nkey(out.number),out.from,out.to,out.type,out.depEst,out.arrEst,out.plannedReg,out.review,out.turnMin].join('|');
    const previous=byKey.get(out.key),occ=byOccurrence.get(identity);
    if(previous&&previous.exact!==exact){conflicts.add(previous.out.key);conflicts.add(out.key);}
    if(occ&&occ.exact!==exact){conflicts.add(occ.out.key);conflicts.add(out.key);}
    if(!previous)byKey.set(out.key,{exact,out});
    if(!occ)byOccurrence.set(identity,{exact,out});
  }
  return [...byKey.values()].filter(x=>!conflicts.has(x.out.key)).map(x=>x.out).sort((a,b)=>a.depEst-b.depEst||a.number.localeCompare(b.number));
}
function selectProgram(program,key,now=Date.now()){
  return typeof key==='string'?confirmedProgram(program,now).find(x=>x.key===key&&!x.review)||null:null;
}
function programMatch(program,l,exact,observedAt,now,regn){
  const found=confirmedProgram(program,now).filter(x=>!x.review&&(!x.plannedReg||x.plannedReg===regn)&&nkey(x.number)===nkey(l.number)&&x.from===l.from&&x.to===l.to&&x.type===l.type&&
      (exact?x.depEst===l.estimatedDep&&x.arrEst===l.estimatedArr:observedAt!=null&&observedAt>=x.depEst-3*3600000&&observedAt<=x.arrEst+6*3600000));
  return found.length===1?{scheduledDep:found[0].depEst,scheduledArr:found[0].arrEst}:null;
}
function bookingList(book,now){
  if(book?.error||!fresh(book?.confirmedAt,now,120000)||!Array.isArray(book?.list))return {ok:false,map:new Map()};
  const map=new Map(),conflicts=new Set();
  for(const x of book.list){const k=reg(x?.reg),until=time(x?.until);if(!k||until===null||typeof x.maint!=='boolean'||typeof x.mine!=='boolean')return {ok:false,map:new Map()};if(until<=now)continue;if(map.has(k))conflicts.add(k);map.set(k,{reg:k,until,mine:x.mine,maint:x.maint,pilot:x.maint?'':clean(x.pseudo,32)});}
  return {ok:true,map,conflicts};
}
function reportsFor(reports,matricule,regn,legInfo,now){
  if(!/^LAT\d{3,19}$/.test(matricule||'')||!legInfo.key)return null;
  const matching=array(reports).filter(x=>x?.mode==='sim'&&x.pilotMatricule===matricule&&x.companyReg===regn&&x.plannedKey===legInfo.key&&x.from===legInfo.from&&x.to===legInfo.to&&typeof x.recoveryId==='string'&&x.recoveryId&&time(x.date)!==null&&time(x.date)<=now);
  const by=unique(matching,x=>x.recoveryId);
  return by.size===1&&matching.length===1?[...by.values()][0]:null;
}
function reportDelay(report,l){
  const p=report?.ponctualite;
  if(!p||p.from!==l.from||p.to!==l.to||nkey(p.number)!==nkey(l.number)||time(p.schedDep)!==l.estimatedDep||time(p.schedArr)!==l.estimatedArr||time(p.actualIn)!==time(report.date)||!Number.isInteger(p.arrDelay)||p.arrDelay!==Math.round((time(p.actualIn)-time(p.schedArr))/MIN)||typeof p.onTime!=='boolean'||p.onTime!==(p.arrDelay<=15))return null;
  return p.arrDelay;
}
// Optional normalized, independently verified telemetry evidence. Production Test.15 provides none:
// OFP fields, shared log route and source clock statuses are explicitly not accepted as actual airport proof.
function evidenceFor(verifiedActuals,regn,r,now){
  if(!r.key)return null;
  const v=array(verifiedActuals).filter(e=>e?.verified===true&&e.source==='telemetry-verified'&&e.reg===regn&&e.key===r.key&&e.number===r.number&&e.from===r.from&&e.plannedTo===r.to);
  if(v.length!==1)return null;
  const e=v[0],arr=time(e.actualArr),dep=time(e.actualDep),dest=icao(e.actualDestination);
  if(e.cancelled===true&&e.actualDeparture===false&&arr===null&&dep===null)return {cancelled:true};
  if(e.cancelled===true||!dest||arr===null||arr>now||dep!==null&&(!interval(dep,arr)||dep>now))return null;
  return {actualArr:arr,actualDep:dep,actualDestination:dest};
}
function applyProof(rows,regn,verifiedActuals,now){
  for(const r of rows){
    if(!['booked','completed'].includes(r.kind))continue;
    const e=evidenceFor(verifiedActuals,regn,r,now);if(!e)continue;
    if(e.cancelled){r.status='cancelled';r.irregularities.push('Annulation confirmée');continue;}
    Object.assign(r,e);r.status='completed';r.actualSource='Télémétrie vérifiée';
    if(e.actualDestination!==r.to){r.irregularities.push('Déroutement confirmé');continue;}
    const baseline=r.scheduledArr??r.estimatedArr;
    if(baseline!==null){r.delayMin=Math.round((e.actualArr-baseline)/MIN);r.delaySource='Télémétrie vérifiée';if(r.delayMin>15)r.irregularities.push('Retard confirmé');}
  }
  // Propagate only an evidenced arrival on the same assigned aircraft, compatible continuous
  // next booked leg with a positive planned turnaround; never shift actual or scheduled times.
  for(let i=1;i<rows.length;i++){
    const prev=rows[i-1],next=rows[i];
    if(prev.actualSource!=='Télémétrie vérifiée'||prev.actualDestination!==next.from||prev.to!==next.from||prev.type!==next.type||!prev.type||next.kind!=='booked'||next.status!=='booked'||prev.estimatedArr===null||next.estimatedDep===null||next.estimatedArr===null)continue;
    const turn=next.estimatedDep-prev.estimatedArr;
    if(turn<45*MIN||prev.actualArr<=prev.estimatedArr||prev.irregularities.includes('Chevauchement des horaires')||next.irregularities.includes('Chevauchement des horaires'))continue;
    const proposed=prev.actualArr+turn;
    if(proposed<=next.estimatedDep||proposed>=now+2*DAY)continue;
    next.revisedDep=proposed;next.revisedArr=proposed+(next.estimatedArr-next.estimatedDep);next.irregularities.push('Retard d’escale estimé (arrivée précédente vérifiée)');
    if(rows.slice(i+1).some(l=>l.estimatedDep!==null&&l.estimatedArr!==null&&next.revisedDep<l.estimatedArr&&l.estimatedDep<next.revisedArr))next.irregularities.push('Chevauchement estimé avec une étape suivante');
  }
}
function build({now=Date.now(),snapshot,program,book,hg,gen,ownConfirmed=false,reports,matricule,direction=false,dailyStats,verifiedActuals}={}){
  if(!Number.isFinite(now)||now<1)now=Date.now();
  const snapFresh=fresh(snapshot?.at,now,120000),fleetOk=snapFresh&&snapshot?.fleet?.ok===true&&Array.isArray(snapshot.fleet.list),bookings=bookingList(book,now);
  const hFresh=!hg?.error&&fresh(hg?.homeReadAt,now,180000)&&Array.isArray(hg?.fleet);
  const fleetMap=unique(fleetOk?snapshot.fleet.list:[],x=>reg(x?.reg));
  const hgMap=unique(hFresh?hg.fleet:[],x=>reg(x?.reg));
  const scheduled=confirmedProgram(program,now),official=scheduled.filter(f=>f.official&&f.plannedReg);
  const all=[...new Set([...fleetMap.keys(),...hgMap.keys(),...official.map(f=>f.plannedReg)])].sort();
  const live=snapFresh&&snapshot?.live?.ok===true?array(snapshot.live.list).filter(x=>reg(x?.reg)&&fresh(x.at,now,90000)&&number(x.callsign)&&icao(x.from)&&icao(x.to)&&type(x.type)):[];
  const fleet=[],assignment=array(gen?.day).length?gen.day:gen?.flight?[gen.flight]:[];
  const start=Math.floor(now/DAY)*DAY,end=start+DAY;
  // Shared completion entries are server-received reports: dep/arr are declared routes, not observed airports.
  // Never merge them with local recovery IDs by approximate time/callsign alone.
  const recordCandidates=hFresh&&Array.isArray(hg.log)?hg.log.filter(x=>x?.kind==='vol'&&reg(x.reg)&&time(x.at)>=start&&time(x.at)<end&&time(x.at)<=now):[];
  const recorded=new Map(),recordConflicts=new Set();
  for(const x of recordCandidates){const id=String(x.id??'');if(!/^[1-9]\d{0,18}$/.test(id))continue;
    const value={id,reg:reg(x.reg),at:time(x.at),callsign:number(x.callsign),dep:icao(x.dep),arr:icao(x.arr),pilot:clean(x.pilot,32)};
    if(recorded.has(id)&&JSON.stringify(recorded.get(id))!==JSON.stringify(value))recordConflicts.add(id);
    else recorded.set(id,value);
  }
  for(const id of recordConflicts)recorded.delete(id);
  for(const k of all){
    const a=fleetMap.get(k),h=hgMap.get(k),bk=bookings.map.get(k),conflict=bookings.conflicts?.has(k);
    let status=fleetOk&&a?clean(a.status,20):'unknown';
    const planned=official.filter(f=>f.plannedReg===k),plannedTypes=[...new Set(planned.map(f=>f.type))];
    const contacts=live.filter(x=>x.reg===k),location=icao(a?.location||h?.location),acType=type(a?.type||h?.type||(plannedTypes.length===1?plannedTypes[0]:''));
    // Never call a stale or contradictory booking available. An expired reservation is unknown until fresh server reads.
    if(conflict||a&&h&&(a.type!==h.type||a.location!==h.location))status='unknown';
    else if(bookings.ok&&bk?.maint)status='maintenance';
    else if(status==='maintenance'||status==='grounded'||status==='retired'){} // conservative server state
    else if(bookings.ok&&bk)status='reserved';
    else if(status==='reserved'&&bookings.ok&&!bk)status='unknown';
    else if(contacts.length)status=contacts.length===1?'observed':'conflict';
    else if(status==='available'&&(!bookings.ok||conflict||snapshot.fleet.bookingsOk!==true))status='unknown';
    const pilot=status==='reserved'&&bookings.ok&&!conflict&&bk&&!bk.maint?bk.pilot:'';
    const rows=[];
    let unverifiedSelection=false;
    if(ownConfirmed===true){
      const own=array(assignment).filter(x=>x?.reg===k);
      const keys=unique(own,x=>clean(x?.key,100));
      for(const x of keys.values()){
        const l=leg(x);if(!l||l.type!==acType)continue;
        const rep=reportsFor(reports,matricule,k,l,now),confirmed=!!(bookings.ok&&!conflict&&bk?.mine===true&&!bk.maint&&status==='reserved');
        if(!rep&&!confirmed){unverifiedSelection=true;continue;}
        const kind=rep?'completed':'booked';
        const r=row({...l,kind,status:rep?'completed':l.doneAt?'completion-unknown':'booked',
          source:rep?'Rapport local exact (fin enregistrée)':'Rotation locale + réservation serveur',pilot:confirmed?pilot:'',pilotSource:confirmed?'Réservation serveur':''});
        const sch=programMatch(program,l,true,null,now,k);if(sch)Object.assign(r,sch);
        if(rep){r.reportAt=time(rep.date);r.delayMin=reportDelay(rep,l);if(r.delayMin!==null){r.delaySource='Ponctualité du rapport';if(r.delayMin>15)r.irregularities.push('Retard enregistré au rapport');}}
        rows.push(r);
      }
    }
    // Shared presence shows the observed route/pilot only; never claims reservation or actual endpoints.
    if(contacts.length===1){
      const c=contacts[0],matches=rows.filter(r=>r.kind==='booked'&&r.from===c.from&&r.to===c.to&&r.type===c.type&&nkey(r.number)===nkey(c.callsign)&&bk?.mine===true&&c.mine===true);
      if(matches.length===1){const r=matches[0];r.status='observed';r.observedAt=time(c.at);r.phase=Number.isInteger(c.phase)?c.phase:null;}
      else if(c.type===acType){const r=row({kind:'observed',status:'observed',number:c.callsign,from:c.from,to:c.to,type:c.type,observedAt:time(c.at),phase:Number.isInteger(c.phase)?c.phase:null,pilot:clean(c.pilot,32),pilotSource:'Présence partagée',source:'Présence partagée récente · route déclarée'});const sch=programMatch(program,r,false,time(c.at),now,k);if(sch)Object.assign(r,sch);rows.push(r);}
    }
    // Server-confirmed official occurrences already identify a planned registration.
    // They are schedule rows, not a reservation or observed aircraft movement.
    for(const f of planned){
      const same=rows.some(r=>nkey(r.number)===nkey(f.number)&&r.from===f.from&&r.to===f.to&&r.type===f.type&&r.scheduledDep===f.depEst&&r.scheduledArr===f.arrEst);
      if(same)continue;
      const issues=f.review?['Source du programme à revoir']:[];if(acType&&acType!==f.type)issues.push('Modèle du hangar différent · à vérifier');
      rows.push(row({key:f.key,number:f.number,from:f.from,to:f.to,type:f.type,blockMin:f.blockMin,kind:'program',status:'scheduled',
        scheduledDep:f.depEst,scheduledArr:f.arrEst,turnMin:f.turnMin,rotationOrder:f.rotationOrder,source:'Programme officiel auto · rotation planifiée'+(f.rotationOrder?' '+f.rotationOrder:''),irregularities:issues}));
    }
    if(!rows.length&&status==='reserved')rows.push(row({kind:'reservation',status:'reserved',pilot,pilotSource:pilot?'Réservation serveur':'',source:'Avion réservé · trajet et horaires inconnus'}));
    // A non-verified local selection is not a displayed flight; it may only show a verification status.
    if(unverifiedSelection&&!rows.length)rows.push(row({status:'reservation-unknown',source:'Sélection locale · réservation à vérifier'}));
    if(!rows.length)rows.push(row({status,source:status==='maintenance'||status==='grounded'?'Immobilisation enregistrée':status==='retired'?'Avion retiré':status==='conflict'?'Présences contradictoires':'Rotation non confirmée'}));
    // Historical records remain visible; they never occupy a future time slot.
    for(const x of recorded.values())if(reg(x.reg)===k)rows.push(row({kind:'recorded',status:'recorded',key:'hangar:'+String(x.id),number:number(x.callsign),from:icao(x.dep),to:icao(x.arr),recordedAt:time(x.at),
      pilot:clean(x.pilot,32),pilotSource:x.pilot?'Carnet commun':'',source:'Rapport hangar enregistré · trajet déclaré, heure de réception UTC'}));
    rows.sort((a,b)=>(a.estimatedDep??a.scheduledDep??a.recordedAt??Infinity)-(b.estimatedDep??b.scheduledDep??b.recordedAt??Infinity));
    for(let i=0;i<rows.length;i++)for(let j=i+1;j<rows.length;j++){const x=rows[i],y=rows[j];if(x.estimatedDep!==null&&x.estimatedArr!==null&&y.estimatedDep!==null&&y.estimatedArr!==null&&x.estimatedDep<y.estimatedArr&&y.estimatedDep<x.estimatedArr){if(!x.irregularities.includes('Chevauchement des horaires'))x.irregularities.push('Chevauchement des horaires');if(!y.irregularities.includes('Chevauchement des horaires'))y.irregularities.push('Chevauchement des horaires');}}
    applyProof(rows,k,verifiedActuals,now);
    fleet.push({reg:k,type:acType,location,status,pilot,until:bk&&!conflict?bk.until:null,rows});
  }
  // Catalogue schedule rows without a verified registration stay unassigned; ignore clock-derived f.status.
  const programFresh=programAvailable(program,now);
  const assigned=fleet.flatMap(a=>a.rows).filter(r=>r.scheduledDep!==null&&['booked','completed','observed'].includes(r.kind));
  const unassigned=scheduled.filter(x=>!x.official&&!assigned.some(r=>nkey(r.number)===nkey(x.number)&&r.from===x.from&&r.to===x.to&&r.type===x.type&&r.scheduledDep===x.depEst&&r.scheduledArr===x.arrEst)).map(x=>row({key:x.key,number:x.number,from:x.from,to:x.to,type:x.type,blockMin:x.blockMin,kind:'program',status:'scheduled',scheduledDep:x.depEst,scheduledArr:x.arrEst,source:x.official?'Programme officiel auto · avion planifié '+x.plannedReg:'Programme de la compagnie · serveur',irregularities:x.review?['Source du programme à revoir']:[]}));
  let summary=null;
  if(direction===true){
    const validLog=hFresh&&Array.isArray(hg.log);
    const records=validLog?[...recorded.values()]:null;
    const punctual=dailyStats?.ok===true&&Array.isArray(dailyStats.list)?dailyStats.list.filter(x=>time(x.flown_at)>=start&&time(x.flown_at)<end&&time(x.flown_at)<=now):null;
    const noted=punctual?punctual.filter(x=>typeof x.on_time==='boolean'&&Number.isInteger(x.delay_min)&&x.on_time===(x.delay_min<=15)):null;
    summary={day:new Date(start).toISOString().slice(0,10),completed:records?.length??null,completedSource:'Carnet commun · enregistrements UTC, couverture partielle (120 derniers)',punctualKnown:noted?.length??null,punctualOnTime:noted?noted.filter(x=>x.on_time).length:null,punctualUnknown:punctual?punctual.length-noted.length:null,punctualComplete:dailyStats?.complete===true,immobilized:fleetOk?fleet.filter(x=>['maintenance','grounded'].includes(x.status)).length:null,unknownFleet:fleet.filter(x=>['unknown','conflict'].includes(x.status)).length,partial:true};
  }
  return {fleet,unassigned,summary,coverage:{fleet:fleetOk,bookings:bookings.ok,live:snapFresh&&snapshot?.live?.ok===true,program:programFresh,actualAirport:false,partial:true}};
}
return {build,confirmedProgram,selectProgram,programAvailable};
});
