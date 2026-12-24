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
function programFresh(p,now){return !p?.error&&p?.source?.name==='programme de la compagnie'&&fresh(p?.source?.generatedAt,now,15*MIN)&&Array.isArray(p?.flights);}
function confirmedProgram(p,now){
 if(!programFresh(p,now))return [];
 const keyed=new Map(),occurrences=new Map(),bad=new Set();
 for(const x of p.flights){const f=x?.scheduled===true?leg(x):null;if(!f||!f.key||!f.number||!f.depEst||!f.arrEst||!Number.isInteger(f.blockMin))continue;
  const occurrence=f.number+'|'+f.depEst,signature=[f.key,f.number,f.from,f.to,f.type,f.depEst,f.arrEst].join('|');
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
 return p.find(x=>x.key===leg.key&&x.number===leg.number&&x.from===leg.from&&x.to===leg.to&&x.type===leg.type&&x.depEst===leg.depEst&&x.arrEst===leg.arrEst)||null;
}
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
 const result={authorized,pilot:authorized?clean(pilotName,48):'',matricule:authorized?access.matricule:'',current:null,next:null,turnMinutes:null,presentation: [30,45,60,90].includes(presentation)?presentation:0,presentationAt:null,planes:[],selected:null,available:[],programKnown:false,localUnavailable:false};
 if(!authorized)return result;
 const schedule=confirmedProgram(program,now);result.programKnown=programFresh(program,now);
 const all=array(hg?.fleet),seen=new Set(),dupes=new Set();for(const h of all){if(seen.has(h?.reg))dupes.add(h.reg);else seen.add(h?.reg);}
 result.planes=all.filter(h=>!dupes.has(h?.reg)&&maintenanceFit(h)).map(h=>({reg:reg(h.reg),type:aircraft(h.type),location:code(h.location),state:bookingState(h,hg,book,now),remaining:9000-Number(h.since_check)})).filter(h=>h.reg&&h.type&&['available','mine'].includes(h.state)).sort((a,b)=>a.reg.localeCompare(b.reg));
 result.selected=result.planes.find(a=>a.reg===selectedReg)||result.planes[0]||null;
 if(flight&&ownConfirmed!==true)result.localUnavailable=true;
 const g=ownConfirmed===true?leg(flight):null;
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
 if(!result.localUnavailable&&(!g||!!g.doneAt)&&result.selected){
   // A selected registration is only a local display preference. Booking remains an explicit user action.
   result.available=schedule.filter(f=>f.type===result.selected.type&&f.from===result.selected.location&&f.depEst>=now&&f.blockMin<result.selected.remaining);
 }
 return result;
}
return {build,confirmedProgram,bookingState,leg,exactProgram};
});
