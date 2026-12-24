'use strict';
// A fresh, voluntary status only; never transmit coordinates, identity or a
// fabricated sector. Server verifies exact dated occurrence, owner and booking.
const clear={p_flight:null,p_dep_at:null,p_reg:null,p_from:null,p_to:null,p_type:null};
const norm=x=>String(x||'').trim().toUpperCase().replace(/\s+/g,'');
const reg=x=>norm(x).replace(/-/g,'');
function payload({flight:f,selected:g,owner,who,share,discord,chat,paused,telemetry:t,now=Date.now()}){
 if(!share||!discord||!chat||paused||!who||owner!==who||f?.pilotMatricule!==who||f?.demo||f?.mode!=='sim'||f?.recoveryGate||t?.onGround!==false||!Number.isInteger(f?.engine?.phase)||f.engine.phase<2||f.engine.phase>6||!g||g.doneAt||f.plannedKey!==g.key||f.companyReg!==g.reg||!Number.isFinite(g.depEst)||!Number.isFinite(g.arrEst)||now<g.depEst-45*60000||now>g.arrEst+6*3600000)return null;
 const p=f.plan;if(!p||p.origin?.icao!==g.from||p.destination?.icao!==g.to||norm(p.aircraft)!==norm(g.type)||reg(p.registration)!==reg(g.reg)||![norm(p.callsign),norm(p.flightNumber)].includes(norm(g.number)))return null;
 if(!/^LAT[0-9]{2,4}[A-Z]?$/.test(g.number)||!/^[-A-Z0-9]{3,10}$/.test(g.reg)||!/^([A-Z0-9]{4})$/.test(g.from)||!/^([A-Z0-9]{4})$/.test(g.to))return null;
 return {p_flight:g.number,p_dep_at:new Date(g.depEst).toISOString(),p_reg:g.reg,p_from:g.from,p_to:g.to,p_type:g.type};
}
class BoardPresence {
 constructor(){this.at=0;this.key='';this.busy=false;this.dirty=false;this.unavailableUntil=0;}
 async tick(p,send,now=Date.now()){
  const key=p?JSON.stringify(p):'';
  if(this.busy||now<this.unavailableUntil||(!key&&!this.key)||key===this.key&&now-this.at<60000)return;
  this.busy=true;this.at=now;
  try{const r=await send(p||clear);if(r?.error?.code==='PGRST202'||r?.error?.code==='42883'){this.unavailableUntil=now+600000;this.key='';return;}if(!r?.error&&r?.data===true)this.key=key;else this.unavailableUntil=now+60000;}
  catch(_){this.unavailableUntil=now+60000;}finally{this.busy=false;}
 }
}
module.exports={payload,BoardPresence,clear};