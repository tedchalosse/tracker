'use strict';
// Rotation de simulation. Le temps d’escale est une durée locale réelle entre
// la fin de rapport au parking et le début du roulage confirmé par le Tracker.
const MAX=48*3600000;
const reg=x=>typeof x==='string'&&/^[A-Z0-9-]{3,10}$/i.test(x)?x.toUpperCase():'';
const icao=x=>typeof x==='string'&&/^[A-Z0-9]{4}$/i.test(x)?x.toUpperCase():'';
const pilot=x=>typeof x==='string'&&/^LAT\d{3,19}$/.test(x);
const fmt=x=>String(x||'').trim().slice(0,24);
const elapsed=(a,b)=>Number.isFinite(a)&&Number.isFinite(b)&&b>=a&&b-a<=MAX?Math.floor((b-a)/60000):null;
function previousArrival(reports,who,registration,origin,now){
  if(!pilot(who)||!reg(registration)||!icao(origin))return null;
  const list=(reports||[]).filter(r=>r?.mode==='sim'&&r.pilotMatricule===who&&reg(r.companyReg)===reg(registration)&&r.recoveryId&&Number.isFinite(Date.parse(r.date))).sort((a,b)=>Date.parse(b.date)-Date.parse(a.date));
  const last=list[0],arrivedAt=Date.parse(last?.date);
  if(!last||icao(last.to)!==icao(origin)||!Number.isFinite(last.blockMinutes)||elapsed(arrivedAt,now)===null)return null;
  return {id:last.recoveryId,arrivedAt,number:fmt(last.flightNumber||last.callsign),from:icao(last.from),to:icao(last.to),reg:reg(last.companyReg)};
}
function capture(reports,who,registration,origin,now=Date.now()){return previousArrival(reports,who,registration,origin,now);}
function blockOff(f,now=Date.now()){
  // Called on observed boarding->taxi transition only, never on a restart
  // or a flight which began already in the air.
  if(!f||f.mode!=='sim'||f.rotationBlockOffAt!=null)return false;
  f.rotationBlockOffAt=now;return true;
}
function result(f){
  const b=f?.rotationBasis,t=f?.rotationBlockOffAt;
  if(f?.mode!=='sim'||!b||b.reg!==reg(f.companyReg)||b.to!==icao(f.plan?.origin?.icao))return null;
  const minutes=elapsed(b.arrivedAt,t);
  if(minutes==null)return null;
  return {version:1,previousNumber:b.number,airport:b.to,reg:b.reg,arrivalAt:new Date(b.arrivedAt).toISOString(),blockOffAt:new Date(t).toISOString(),minutes};
}
function leg(x){
  if(!icao(x?.from)||!icao(x?.to))return null;
  return {number:fmt(x.number||x.callsign),from:icao(x.from),to:icao(x.to),reg:reg(x.reg),departureAt:Number.isFinite(x.depEst)?x.depEst:null};
}
function snapshot({store,reports,flight,who,paused,now=Date.now()}){
  if(!pilot(who)||flight&&flight.pilotMatricule!==who)return null;
  const own=store.genPilotMatricule===who,planned=own&&store.genFlight&&!store.genFlight.doneAt?store.genFlight:null;
  const day=own&&Array.isArray(store.genDay)?store.genDay:[];
  let current=null,next=null,basis=null,registered='',stage='préparation';
  if(flight?.mode==='sim'){
    registered=reg(flight.companyReg);
    current=leg({number:flight.plan?.flightNumber||flight.plan?.callsign,from:flight.plan?.origin?.icao,to:flight.plan?.destination?.icao,reg:registered});
    const i=flight.plannedKey?day.findIndex(x=>x.key===flight.plannedKey&&x.from===current?.from&&x.to===current?.to&&reg(x.reg)===registered):-1;
    next=i>=0?leg(day.slice(i+1).find(x=>!x.doneAt)):null;
    basis=flight.rotationBasis;
    if(basis&&(reg(basis.reg)!==registered||basis.to!==current?.from))basis=null;
    stage=paused?'suivi en pause':['préparation','roulage','décollage','montée','croisière','descente','approche','arrivée / roulage','parking'][flight.engine?.phase]||'phase inconnue';
  } else if(!flight){
    next=leg(planned);registered=next?.reg||'';
    basis=next&&registered?previousArrival(reports,who,registered,next.from,now):null;
    if(basis)stage='escale';
  } else return null;
  if(!current&&!next&&!basis)return null;
  const completed=basis&&flight?.rotationBlockOffAt!=null?elapsed(basis.arrivedAt,flight.rotationBlockOffAt):null;
  const running=basis&&(!flight||flight.rotationBlockOffAt==null)&&!flight?.engine?.flags?.joinedInFlight&&!(flight?.engine?.phase>0)?elapsed(basis.arrivedAt,now):null;
  const plannedIndex=planned?day.findIndex(x=>x.key===planned.key):-1;
  const out=(store.hangarCompletions||[]).find(x=>x.matricule===who&&x.reg===registered&&basis&&x.id===basis.id);
  return {stage,reg:registered,current,next,progress:plannedIndex>=0?{done:day.filter(x=>x.doneAt).length,total:day.length}:null,
    turnaroundMinutes:completed??running,turnaroundComplete:completed!=null,
    previous:basis?{airport:basis.to,number:basis.number,arrivedAt:basis.arrivedAt}:null,
    hangar:out&&['queued','sending','review','uncertain','done'].includes(out.status)?{status:out.status,location:icao(out.result?.state?.location)||null,kept:out.status==='done'&&out.result?.kept===true}:null};
}
module.exports={capture,blockOff,result,snapshot};
