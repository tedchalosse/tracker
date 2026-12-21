'use strict';
// Durable local outbox: the existing finish_flight RPC is NOT idempotent.
// A request may be dispatched once only. After an uncertain response, verify
// the server's own flight log; do not retry an increment without a server key.
const regOf = x => /^[A-Z0-9-]{3,10}$/.test(String(x||'').toUpperCase()) ? String(x).toUpperCase() : '';
const icao = x => /^[A-Z0-9]{4}$/.test(String(x||'').toUpperCase());
const entries = s => s.hangarCompletions || (s.hangarCompletions=[]);
function candidate(plan, aircraft, gen) {
  const planned = gen && !gen.doneAt && gen.from===plan?.origin?.icao && gen.to===plan?.destination?.icao ? regOf(gen.reg) : '';
  return planned || regOf(aircraft) || regOf(plan?.registration);
}
function proofOK(p, reg, dep, now) {
  return p?.ok===true && p.reg===reg && p.kind==='vol' && typeof p.owner==='string' && p.owner &&
    typeof p.takenAt==='string' && Number.isFinite(Date.parse(p.takenAt)) && Date.parse(p.until)>now &&
    Number.isInteger(p.cycles) && p.cycles>=0 && p.location===dep && Number.isSafeInteger(p.lastLogId) && p.lastLogId>=0;
}
function stage(store, rep, flight, gen, now=Date.now()) {
  const reg=regOf(flight?.companyReg), id=rep?.recoveryId;
  if (!reg || !id || rep.mode==='demo' || !flight?.hangarProof && !flight?.hangarExpected) return null;
  const old=entries(store).find(x=>x.id===id); if(old)return old;
  const proof=flight.hangarProof;
  const mins=Number.isFinite(rep.flightMinutes)&&rep.flightMinutes>0 ? rep.flightMinutes : rep.blockMinutes;
  const i=Array.isArray(store.genDay)&&gen ? store.genDay.findIndex(x=>x.key===gen.key) : -1;
  const next=i>=0 ? store.genDay[i+1] : null;
  const keep=!!(next && !next.doneAt && next.from===rep.to && regOf(next.reg)===reg);
  const valid=proof && proofOK(proof,reg,rep.from,Date.parse(rep.date)) && icao(rep.from)&&icao(rep.to)&&Number.isFinite(mins)&&mins>=0&&mins<=1440&&Number.isFinite(rep.landingRate);
  const item={id,reg,matricule:rep.pilotMatricule||'',date:rep.date,proof:proof||null,keep,
    callsign:String(rep.callsign||'').trim().slice(0,12),dep:rep.from,arr:rep.to,minutes:Math.round(mins||0),rate:Math.round(rep.landingRate||0),
    status:valid?'queued':'review',reason:valid?'Mise à jour à transmettre':'Réservation ou mesures non confirmées : rapport local conservé',createdAt:now};
  entries(store).push(item);return item;
}
const sameBooking=(a,b)=>a?.owner===b?.owner && a?.reg===b?.reg && a?.takenAt===b?.takenAt && a?.kind===b?.kind && a?.cycles===b?.cycles && a?.location===b?.location && a?.lastLogId===b?.lastLogId;
const waiting = (s,reg,matricule) => entries(s).some(x=>x.reg===reg && x.matricule===matricule && ['queued','sending'].includes(x.status));
function view(s,matricule){return entries(s).filter(x=>x.matricule && x.matricule===matricule && x.status!=='done').map(x=>({reg:x.reg,date:x.date,status:x.status,reason:x.reason}));}
class Outbox {
  constructor({store,save,chat,matricule,notify=()=>{},now=Date.now}){Object.assign(this,{store,save,chat,matricule,notify,now});this.busy=false;}
  transition(x,fields){const before={...x};Object.assign(x,fields);try{this.save();}catch(e){Object.assign(x,before);for(const k of Object.keys(x))if(!Object.hasOwn(before,k))delete x[k];throw e;}this.notify(x);}
  async flush(){
    if(this.busy||!this.matricule())return;this.busy=true;
    try{for(const x of entries(this.store)){
      if(!x.matricule || x.matricule!==this.matricule() || x.status==='done')continue;
      if(x.status==='sending'||x.status==='uncertain'){
        // Read only: a timeout/exit after dispatch must never cause another increment.
        const r=await this.chat.hangarCompletionLog(x);
        if(x.matricule!==this.matricule())break;
        if(r?.ok&&r.confirmed)this.transition(x,{status:'done',reason:'Vol retrouvé dans le carnet du hangar',result:r.result||null});
        else if(r?.ok&&x.status!=='uncertain')this.transition(x,{status:'uncertain',reason:'Réponse serveur non confirmée : vérification nécessaire, aucun second envoi'});
        continue;
      }
      if(x.status!=='queued')continue;
      const p=await this.chat.hangarCompletionProof(x.reg);
      if(x.matricule!==this.matricule())break;
      if(!p?.ok)continue; // read failure before dispatch: may safely retry later
      if(!proofOK(p,x.reg,x.dep,this.now())||!sameBooking(p,x.proof)){
        this.transition(x,{status:'review',reason:'Réservation ou état du hangar changé : rapport à vérifier par la Direction'});continue;
      }
      this.transition(x,{status:'sending',reason:'Envoi au hangar en cours',attemptAt:this.now()});
      // Identity is rechecked after durable transition, before sole dispatch.
      if(x.matricule!==this.matricule())break;
      let r;try{r=await this.chat.finishFlight(x);}catch(e){r=null;}
      if(r?.ok)this.transition(x,{status:'done',reason:'Hangar mis à jour',result:{kept:!!r.kept,maintenance:r.maintenance||null,state:r.state?{location:r.state.location}:null}});
      else this.transition(x,{status:'uncertain',reason:'Réponse serveur non confirmée : vérification nécessaire, aucun second envoi'});
    }}finally{this.busy=false;}
  }
}
module.exports={candidate,proofOK,stage,waiting,view,Outbox};
