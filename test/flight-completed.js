'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const recovery=require('../src/recovery');

const source = x => fs.readFileSync(path.join(__dirname, '..', x), 'utf8');
const range = (s, first, last) => {
  const a = s.indexOf(first), b = s.indexOf(last, a + first.length);
  assert.ok(a >= 0 && b > a, first);
  return s.slice(a, b);
};
const main = source('src/main.js');
const files = fs.mkdtempSync(path.join(os.tmpdir(), 'lat-flight-complete-'));
try {
  const PARKING = 8, Atterrir = 7;
  const sent = [], liveUpdates = [], stoppedTimers = [];
  let cleared = 0, queued = 0;
  const engine = {
    phase: Atterrir,
    update() { this.phase = PARKING; return [{type:'phase', phase:PARKING, name:'Parking'}]; },
    report: () => ({flightMinutes:65,landingRate:-107})
  };
  const ctx = vm.createContext({
    flight:{mode:'sim',engine,plan:{callsign:'LAT1063',origin:{icao:'LFBO'},destination:{icao:'LFPG'}},log:[],timer:13},
    flightPaused:false, taxiGuide:null, lastTelemetry:0, lastSent:0, PHASES:Array(9),
    live:{update:x=>liveUpdates.push(x)}, sim:{fenix:()=>null,gsx:()=>null}, taxiGuideTick(){},
    dispatchFor:()=>null, clearFlightState(){cleared++;}, clearInterval:i=>stoppedTimers.push(i),
    send:(event, value)=>sent.push([event,value]), updSend(){}, VERSION:'1.2.1', store:{settings:{pilot:'TEST'}},
    gsxWatch:{stats:{},next(){}}, ponct:{check:()=>null}, companyProgram:[],
    reportsDir:()=>files, fs,path,recovery,rotation:require('../src/rotation'),debrief:require('../src/debrief'),saveStore(){},saveFlightState:()=>true,jlog:(k,v)=>{throw Error(v);},onRotationReport(){},onFlightDone(){queued++;}, achievements:{compute:()=>[]},personalAchievements:()=>[],pilotAccess:{state:{matricule:'LAT123'}},onAchievementChanged(){},
    allReports:()=>[], careerState:()=>({}), console
  });
  vm.runInContext(range(main,'function handleTelemetry(t) {','// ---------- vol en cours gardé') +
    range(main,'function finishFlight() {','// ---------- mises à jour automatiques'),ctx);
  const t = {onGround:true,gs:0,engOn:false,time:1797711822};
  ctx.handleTelemetry(t);
  assert.equal(ctx.flight,null);
  assert.equal(cleared,1);
  assert.equal(queued,1);
  assert.deepEqual(stoppedTimers,[13]);
  assert.deepEqual(liveUpdates,[null],'pas de republication en ligne après le rapport');
  const reports = fs.readdirSync(files);
  assert.equal(reports.length,1);
  const report = JSON.parse(fs.readFileSync(path.join(files,reports[0]),'utf8'));
  assert.equal(report.callsign,'LAT1063');
  assert.equal(report.landingRate,-107);
  assert.equal(sent.filter(([event]) => event === 'flight:report').length,1);
  ctx.handleTelemetry(t);
  ctx.finishFlight();
  assert.equal(fs.readdirSync(files).length,1,'aucun doublon après télémétrie parking');
  assert.equal(queued,1);
} finally { fs.rmSync(files,{recursive:true,force:true}); }

const renderer = source('renderer/app.js');
const el = new Map(), events = new Map(), steps = [];
const call = name => () => steps.push(name);
const ui = vm.createContext({
  S:{flight:{mode:'sim'},phase:8,paused:false,reports:[],maxPrompt:null},
  curAudio:null, queue:[], $:id=>{if(!el.has(id))el.set(id,{});return el.get(id);},
  closeCancellation:call('dialog fermé'),pushVol(){}, renderPlanning(){}, loadInfosNext(){}, renderPlan(){}, renderAircraftSelect(){},
  afv:{on:(n,f)=>events.set(n,f),maxClose:call('max fermé')},
  setTimeout(){}, maxStop(){}, sideRefresh:call('badge rafraîchi'),trayPush:call('icône rafraîchie'),
  flightOver:call('annonce finale'),playPhaseAnnouncements:phase=>steps.push('phase '+phase),
  showReport:call('rapport affiché'),refreshRotation(){}
});
vm.runInContext(range(renderer,'function resetFlightUi({ completed = false } = {}) {','// Bouton « Lancer MSFS') +
  range(renderer,"afv.on('flight:report', (r) => {",'// ---------- Arrivé à la gate'),ui);
events.get('flight:report')({callsign:'LAT1063', mode:'sim'});
assert.equal(ui.S.flight,null);
assert.equal(ui.S.phase,null);
assert.equal(el.get('btnStop').hidden,true);
assert.equal(el.get('live').hidden,true);
assert.equal(el.get('prep').hidden,false);
assert.match(el.get('flightSub').textContent,/rapport enregistré dans Mes vols/);
assert.equal(ui.S.reports[0].callsign,'LAT1063');
assert.deepEqual(steps,['dialog fermé','badge rafraîchi','icône rafraîchie','annonce finale','phase 8','rapport affiché']);
console.log('LAT1063 : rapport enregistré une fois, suivi fermé, badge et icône rafraîchis.');
