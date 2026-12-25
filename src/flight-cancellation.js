'use strict';
// A separate journal: abandoned tracks must never become completed reports,
// hangar movements, points, flight log entries, or Discord announcements.
const fs=require('node:fs');
const {atomic}=require('./recovery');
const {reason}=require('../renderer/flight-cancel');
const idOK=id=>typeof id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
const ownerOK=who=>typeof who==='string'&&/^LAT[0-9]{3,19}$/.test(who);
const code=(x,re)=>typeof x==='string'&&re.test(x)?x:null;
const icao=x=>code(x,/^[A-Z0-9]{4}$/);
const flightNo=x=>code(x,/^[A-Z0-9]{2,12}$/);
// Exact local audit evidence only: captured from the verified personal server programme
// at selection, and tied to the same tracked flight. Never sent to a release RPC.
function preparedAssignment(selection,who,confirmedAt){
 const f=selection;
 if(!ownerOK(who)||!f||typeof f.key!=='string'||!f.key||f.key.length>160||!/^LAT[0-9]{2,4}[A-Z]?$/.test(f.number||'')||!icao(f.from)||!icao(f.to)||f.from===f.to||!code(f.reg,/^[A-Z0-9-]{3,10}$/)||!['A319','A320','A321','A359','B738','B38M','B77W'].includes(f.type)||!Number.isFinite(f.depEst)||!Number.isFinite(f.arrEst)||f.arrEst<=f.depEst||f.arrEst-f.depEst>24*3600000||!Number.isFinite(confirmedAt)||confirmedAt<=0||confirmedAt>f.depEst)return null;
 return {owner:who,key:f.key,number:f.number,from:f.from,to:f.to,reg:f.reg,type:f.type,depEst:f.depEst,arrEst:f.arrEst,confirmedAt};
}
function verifiedAssignment(f,who){
 const e=f?.officialAssignment,a=preparedAssignment(e,who,e?.confirmedAt);
 if(!a||e.owner!==who||f.mode!=='sim'||f.pilotMatricule!==who||f.plannedKey!==a.key||f.companyReg!==a.reg||f.plan?.origin?.icao!==a.from||f.plan?.destination?.icao!==a.to||(f.plan?.callsign!==a.number&&f.plan?.flightNumber!==a.number))return null;
 return a;
}
function airborne(f){return f?.mode==='sim'&&(Number.isInteger(f.engine?.phase)&&f.engine.phase>=2||f.engine?.last?.onGround===false||Number.isFinite(f.engine?.stats?.takeoff));}
function validate(f,who,request){
 if(!f||!idOK(f.id)||request?.confirmed!==true||request.flightId!==f.id)return {ok:false,error:'Le vol a changé. Aucune annulation effectuée.'};
 if(!ownerOK(who)||f.pilotMatricule!==who)return {ok:false,error:'Le compte du vol a changé. Aucune annulation effectuée.'};
 if(!airborne(f))return {ok:true,record:false};
 const r=reason(request.code,request.detail);
 if(!r)return {ok:false,reasonRequired:true,error:'Choisis un motif et précise « Autre » si nécessaire.'};
 return {ok:true,record:true,reason:r};
}
function read(file){
 let text;try{text=fs.readFileSync(file,'utf8');}catch(e){if(e.code==='ENOENT')return [];throw e;}
 const rows=JSON.parse(text);
 if(!Array.isArray(rows)||rows.some(x=>!idOK(x?.id)||!ownerOK(x.owner)||!reason(x.code,x.detail)||!Number.isFinite(Date.parse(x.date))||!['pending','sent'].includes(x.sync)))throw Error('Journal des annulations invalide.');
 return rows;
}
function has(file,id,who){return ownerOK(who)&&read(file).some(x=>x.id===id&&x.owner===who);}
function record(file,f,who,request,now=Date.now(),write=atomic){
 const v=validate(f,who,request);if(!v.ok||!v.record)return v;
 const rows=read(file),prior=rows.find(x=>x.id===f.id&&x.owner===who);
 if(prior)return {ok:true,record:true,row:prior,existing:true};
 const p=f.plan||{};
 const row={id:f.id,owner:who,date:new Date(now).toISOString(),
  flight:flightNo(p.callsign)||flightNo(p.flightNumber),from:icao(p.origin?.icao),to:icao(p.destination?.icao),
  reg:code(f.companyReg,/^[A-Z0-9-]{3,10}$/),code:v.reason.code,detail:v.reason.detail,sync:'pending'};
 const official=verifiedAssignment(f,who);if(official){const {owner,...exact}=official;row.official=exact;}
 write(file,[row,...rows]);return {ok:true,record:true,row};
}
function own(file,who){if(!ownerOK(who))return [];return read(file).filter(x=>x.owner===who).slice(0,100).map(x=>({id:x.id,date:x.date,flight:x.flight,from:x.from,to:x.to,reg:x.reg,code:x.code,detail:x.detail,sync:x.sync,...(x.official?{official:x.official}: {})}));}
function payload(row){return {p_expected_matricule:row.owner,p_event_id:row.id,p_at:row.date,p_flight:row.flight,p_from:row.from,p_to:row.to,p_reg:row.reg,p_code:row.code,p_detail:row.detail};}
class Outbox {
 constructor({file,owner,enabled,request,write=atomic}){Object.assign(this,{file,owner,enabled,request,write});this.busy=false;this.next=0;}
 async flush(now=Date.now()){
  const who=this.owner();if(this.busy||!ownerOK(who)||!this.enabled()||now<this.next)return;
  this.busy=true;this.next=now+60000;
  try{
   // Do not upload rows for another pilot, stale records, or before the pilot explicitly cancels.
   const rows=read(this.file()).filter(x=>x.owner===who&&x.sync==='pending'&&Date.parse(x.date)>=now-30*86400000).slice(0,10);
   for(const row of rows){
    if(this.owner()!==who||!this.enabled())break;
    const r=await this.request(payload(row),who);
    if(this.owner()!==who||r?.error||r?.data?.id!==row.id)break;
    // Merge against fresh local file: another cancelled flight may have been recorded while awaiting network.
    const all=read(this.file());const exact=all.find(x=>x.owner===who&&x.id===row.id);
    if(exact&&exact.sync==='pending'){exact.sync='sent';this.write(this.file(),all);}
   }
  }catch(_){/* local journal retained; retry without exposing text to logs */}
  finally{this.busy=false;}
 }
}
// Single synchronous main-process decision: no awaiting network between the
// validated cancellation record and existing stop path. Completed reports win.
function stopExplicit({getFlight,owner,file,request,finish,stop,flush,write=atomic,now=Date.now()}){
 const f=getFlight(),who=owner();
 if(!f||request?.flightId!==f.id||request?.confirmed!==true||f.pilotMatricule!==who)return {ok:false,error:'Le vol ou le compte a changé. Aucune annulation effectuée.'};
 if(f.pendingReport||f.engine.phase===8){finish();if(getFlight())return {ok:false,error:'Rapport terminé en attente de sauvegarde. Libère de l’espace disque pour le conserver.'};return {ok:true,completed:true};}
 let saved;
 try{saved=record(file,f,who,request,now,write);}catch(_){return {ok:false,error:'Motif non sauvegardé sur ce PC. Le suivi continue ; vérifie l’espace disque et réessaie.'};}
 if(!saved.ok)return saved;
 stop();
 if(saved.record)void flush();
 return {ok:true,cancelled:true,recorded:!!saved.record};
}
module.exports={preparedAssignment,verifiedAssignment,airborne,validate,read,has,record,own,payload,Outbox,stopExplicit};
