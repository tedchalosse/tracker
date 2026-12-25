'use strict';
// Local flight journal. Never infer a new flight from position alone; a resumed
// session must match the saved aircraft and nearby physical state on two frames.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { distanceNm } = require('./geo');
const MAX_AGE = 48 * 3600000;
const id = () => crypto.randomUUID();
const validPos = t => t && Number.isFinite(t.lat) && Number.isFinite(t.lon) && Math.abs(t.lat) <= 90 && Math.abs(t.lon) <= 180;
const dist = (a,b) => distanceNm(a.lat,a.lon,b.lat,b.lon);
const title = t => String(t || '').trim().toLowerCase();
function atomic(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive:true});
  const tmp = file + '.tmp';
  const fd = fs.openSync(tmp,'w');
  try { fs.writeFileSync(fd,JSON.stringify(value,null,2)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp,file);
}
function snapshot(flight, now, version, gsxStats) {
  const e=flight.engine;
  return { at:now, version, id:flight.id, mode:flight.mode, plan:flight.plan, aircraft:flight.aircraft,
    missionId:flight.missionId, plannedKey:flight.plannedKey || null, rotationBasis:flight.rotationBasis||null, rotationBlockOffAt:flight.rotationBlockOffAt??null, companyReg:flight.companyReg || '', officialAssignment:flight.officialAssignment||null, hangarProof:flight.hangarProof||null, hangarExpected:!!flight.hangarExpected, title:flight.title || '', pilot:flight.pilot || '', pilotMatricule:flight.pilotMatricule || '', log:flight.log.slice(-200),
    discordSent:!!flight.discordSent, offset:flight.offset || 0, gsxStats,
    pendingReport:flight.pendingReport || null,
    engine:{phase:e.phase,flags:e.flags,warnAt:e.warnAt,last:e.last,lastAirborne:e.lastAirborne,stats:e.stats,
      todInfo:e.todInfo,todMin:e.todMin,todPassed:e.todPassed,stepMin:e.stepMin} };
}
function read(file, now) {
  const st=JSON.parse(fs.readFileSync(file,'utf8'));
  if (!st || st.mode==='demo' || !st.engine || !Number.isInteger(st.engine.phase) || st.engine.phase<0 || st.engine.phase>8 || !Number.isFinite(st.at) || st.at > now+1000 || !st.engine.stats) return null;
  // Pending report never expires; an old active checkpoint is still recoverable
  // manually but cannot silently attach to live telemetry.
  return {...st,id:st.id||id(),expired:now-st.at>MAX_AGE, offset:Number.isFinite(st.offset)?Math.max(0,st.offset):0};
}
function match(saved,t) {
  const p=saved?.last;
  const expected=title(saved?.title || p?.title), observed=title(t?.title);
  if (!validPos(t) || typeof t.onGround!=='boolean' || !Number.isFinite(t.alt) || !Number.isFinite(t.time)) return 'Télémétrie non exploitable';
  if (!p) {
    const origin=saved?.plan?.origin;
    if (t.onGround && validPos(origin) && dist(origin,t)<=5 && (!expected||expected===observed))return '';
    return 'Position de départ non confirmée';
  }
  if(!expected||!observed||expected!==observed)return 'Avion différent ou non identifié';
  if(!validPos(p)||typeof p.onGround!=='boolean'||p.onGround!==t.onGround)return 'Phase du simulateur différente';
  if (dist(p,t)>(t.onGround?2:25))return 'Position trop éloignée du dernier point enregistré';
  if (!t.onGround && (!Number.isFinite(p.alt)||Math.abs(t.alt-p.alt)>6000))return 'Altitude différente du dernier point enregistré';
  return '';
}
class Gate {
  constructor(saved){this.saved=saved;this.count=0;this.last=null;this.reason='';}
  observe(t){
    const reason=this.saved.expired?'Sauvegarde ancienne : reprise automatique bloquée':match(this.saved,t);
    if(reason){this.reason=reason;this.count=0;this.last=null;return false;}
    this.reason='';
    if(this.last && (t.time<=this.last.time || t.time-this.last.time>6 || dist(this.last,t)>5)) {this.count=0;this.last=null;}
    this.last=t;return ++this.count>=2;
  }
}
function parked(e,plan) {
  const t=e?.last; if(e?.phase!==7 || t?.onGround!==true || !Number.isFinite(t.gs) || t.gs>=1 || !(t.engOn===false||t.parkBrake===true))return false;
  return !validPos(plan?.destination) || (validPos(t)&&dist(t,plan.destination)<=10);
}
function ofpIdentity(p){return p ? JSON.stringify([p.generatedAt||null,p.callsign||'',p.origin?.icao||'',p.destination?.icao||'',p.route||'']) : ''; }
function reportFile(dir, rep) {
  const icao = s => /^[A-Z0-9]{3,4}$/.test(s||'')?s:'XXXX';
  const name=rep.date.slice(0,19).replace(/[:T]/g,'-')+'_'+icao(rep.from)+'-'+icao(rep.to)+'.json';
  let file=path.join(dir,name);
  if(fs.existsSync(file)){
    let existing=null;try{existing=JSON.parse(fs.readFileSync(file,'utf8'));}catch(e){/* préserver le fichier existant */}
    if(existing?.recoveryId===rep.recoveryId)return file;
    file=path.join(dir,name.slice(0,-5)+'_'+String(rep.recoveryId).replace(/[^a-z0-9-]/gi,'')+'.json');
  }
  if(!fs.existsSync(file))atomic(file,rep);
  else if(JSON.parse(fs.readFileSync(file,'utf8')).recoveryId!==rep.recoveryId)throw Error('Conflit de rapport local');
  return file;
}
function queueReport(store,rep){
  const key=rep.recoveryId || rep.date;
  if((store.flightLogDone||[]).includes(key))return false;
  const list=store.flightLogQueue||[];
  if(list.some(x=>(x.recoveryId||x.date)===key))return false;
  const keep=['recoveryId','date','pilot','pilotMatricule','flightNumber','callsign','from','to','aircraft','planAircraft','blockMinutes','flightMinutes','landingRate','ponctualite'];
  store.flightLogQueue=list.concat([{...Object.fromEntries(keep.map(k=>[k,rep[k]])),discord:store.settings.discordFlights!==false}]);
  return true;
}
module.exports={atomic,id,snapshot,read,Gate,match,parked,ofpIdentity,reportFile,queueReport};
