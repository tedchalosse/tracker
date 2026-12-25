'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');const os=require('node:os');const path=require('node:path');const vm=require('node:vm');
const H=require('../src/hangar-completion');const recovery=require('../src/recovery');const {FlightEngine}=require('../src/flight');const {Chat}=require('../src/chat');
const now=Date.now(), time=now/1000;
const origin={icao:'LFPG',lat:49.01,lon:2.55},destination={icao:'EDDB',lat:52.36,lon:13.5};
const plan={generatedAt:now-600000,callsign:'LAT123',origin,destination,route:'TEST'};
const sample=(o={})=>({ title:'Fenix A320',lat:50.5,lon:7.5,alt:32000,agl:30000,gs:450,ias:240,vs:0,onGround:false,engOn:true,fuelKg:10000,time,...o });
const baseline=sample();const engine=new FlightEngine({plan});engine.phase=4;engine.stats.takeoff=time-3600;engine.stats.blockOff=time-4200;engine.update(baseline,time);
engine.stats.debrief={previous:{at:time},gates:{}};engine.todPassed=true;
const flight={id:recovery.id(),mode:'sim',engine,plan,title:baseline.title,aircraft:'F-LATX',pilot:'Ted',pilotMatricule:'LAT123',companyReg:'F-LATX',hangarExpected:true,hangarProof:{ok:true,reg:'F-LATX',owner:'pilot1',kind:'vol',takenAt:new Date(now-7200000).toISOString(),until:new Date(now+7200000).toISOString(),cycles:42,location:'LFPG',lastLogId:100},log:[],offset:0,discordSent:true};
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lat-recovery-'));
const file=path.join(dir,'vol-en-cours.json');
const main=fs.readFileSync(path.join(__dirname,'../src/main.js'),'utf8');const range=(a,b)=>main.slice(main.indexOf(a),main.indexOf(b,main.indexOf(a)+1));
(async()=>{try{
  const state=recovery.snapshot(flight,now,'TEST',{});recovery.atomic(file,state);
  const restored=recovery.read(file,now+60000);assert.equal(restored.id,flight.id);assert.equal(restored.pilotMatricule,'LAT123');assert.equal(restored.engine.todPassed,true);assert.equal(restored.engine.stats.debrief.previous.at,time);
  const gate=new recovery.Gate({last:baseline,title:baseline.title,plan});
  assert.equal(gate.observe(sample({title:'Different Aircraft',time:time+5})),false);assert.match(gate.reason,/Avion/);
  assert.equal(gate.observe(sample({lat:2,time:time+6})),false);assert.match(gate.reason,/Position/);
  assert.equal(gate.observe(sample({onGround:true,time:time+7})),false);assert.match(gate.reason,/Phase/);
  assert.equal(gate.observe(sample({time:time+9})),false);assert.equal(gate.observe(sample({time:time+9})),false);assert.equal(gate.observe(sample({time:time+10})),true);
  assert.equal(new recovery.Gate({last:baseline,title:baseline.title,expired:true}).observe(sample({time:time+12})),false);
  assert.equal(recovery.parked({phase:7,last:sample({onGround:true,gs:0,engOn:false})},plan),false,'not at destination');
  assert.equal(recovery.parked({phase:7,last:{...destination,onGround:true,gs:0,parkBrake:true}},plan),true);
  // Exercise actual main telemetry entry (mock Electron bridge) along with snapshot and flight engine.
  const reports=path.join(dir,'rapports');const sent=[];const live=[];const store={settings:{pilot:'Ted',hard1:600,hard2:900},flightLogQueue:[]};let failStore=true,updatePulses=0;
  const ctx=vm.createContext({flight:null,flightPaused:false,lastTelemetry:0,lastSent:0,PHASES:Array(9),sim:{fenix:()=>null,gsx:()=>null,connected:true},
    live:{update:x=>live.push(x)},taxiGuide:null,taxiGuideTick(){},send:(n,v)=>sent.push([n,v]),updSend(){updatePulses++;},jlog(){},gsxWatch:{stats:{},next(){}},
    saveStore(){if(failStore)throw Error('disk mock');},store,pilotAccess:{state:{matricule:'LAT123'}},FlightEngine,recovery,cancellation:require('../src/flight-cancellation'),cancelFile:()=>path.join(dir,'annulations-vol.json'),rotation:require('../src/rotation'),debrief:require('../src/debrief'),VERSION:'TEST',fs,path,
    dataDir:()=>dir,reportsDir:()=>reports,airportsPrefetch(){},lastResumeSave:0,advisory:async()=>null,ponct:{check:()=>null},companyProgram:[],
    onRotationReport(){},onFlightDone(rep,completed,g){recovery.queueReport(store,rep);H.stage(store,rep,completed,g,now);if(failStore)throw Error('outbox unavailable');},achievements:{compute:()=>[]},personalAchievements:()=>[],onAchievementChanged(){},allReports:()=>[],careerState:()=>({}),console,setInterval(){},clearInterval(){},setTimeout(){}});
  vm.runInContext(range('function setPaused(p','// ---------- vol en cours gardé')+range('const resumeFile =','function onLanding(e)')+range('function finishFlight() {','// ---------- mises à jour automatiques'),ctx);
  assert.equal(ctx.restoreFlightState(),true);assert.equal(ctx.flightPaused,true);assert.equal(updatePulses,1,'restore notifies updater protection');
  const h=ctx.flight;ctx.handleTelemetry(sample({title:'Different Aircraft',time:time+300}));assert.equal(h.engine.last.time,time);assert.equal(ctx.flightPaused,true);
  ctx.handleTelemetry(sample({time:time+301}));assert.equal(ctx.flightPaused,true);
  ctx.handleTelemetry(sample({time:time+302}));assert.equal(ctx.flightPaused,false);assert.equal(h.offset,302);assert.equal(h.engine.stats.takeoff,time-3600);assert.deepEqual(h.engine.stats.debrief.gates,{}); assert.equal(h.engine.stats.debrief.previous.at,time); // la nouvelle trame ouvre une nouvelle séquence, aucun repère interpolé dans la coupure
  h.engine.phase=8;h.engine.stats.landing=time-60;h.engine.stats.blockOn=time;h.engine.stats.landingRate=-130;ctx.finishFlight();assert.ok(ctx.flight.pendingReport);assert.equal(store.flightLogQueue.length,1);assert.equal(store.hangarCompletions.length,1);assert.equal(store.hangarCompletions[0].status,'queued');const pending=ctx.flight.pendingReport;assert.equal(recovery.read(file,Date.now()).pendingReport.recoveryId,pending.recoveryId);
  // Crash after local report write but before queue commit: restart and finalize same identity.
  ctx.flight=null;failStore=false;assert.equal(ctx.restoreFlightState(),true);assert.equal(ctx.flight,null);assert.equal(store.flightLogQueue.length,1);assert.equal(store.hangarCompletions.length,1);assert.equal(fs.readdirSync(reports).length,1);assert.equal(sent.filter(x=>x[0]==='flight:report').length,1);
  ctx.finishFlight();assert.equal(fs.readdirSync(reports).length,1);
  // A crash/unlink failure after a durable explicit abandonment must never
  // resurrect that same flight or create a completed report.
  const interrupted={...flight,id:recovery.id(),engine:new FlightEngine({plan}),pendingReport:null};
  interrupted.engine.phase=4;interrupted.engine.stats.takeoff=time-1200;interrupted.engine.last=baseline;
  recovery.atomic(file,recovery.snapshot(interrupted,Date.now(),'TEST',{}));
  const cancellation=require('../src/flight-cancellation');
  cancellation.record(path.join(dir,'annulations-vol.json'),interrupted,'LAT123',{flightId:interrupted.id,confirmed:true,code:'METEO',detail:'Brouillard'});
  assert.equal(ctx.restoreFlightState(),false);assert.equal(ctx.flight,null);assert.equal(fs.existsSync(file),false);assert.equal(fs.readdirSync(reports).length,1);assert.equal(store.flightLogQueue.length,1);
  const newPlan={...plan,generatedAt:plan.generatedAt+1000};assert.notEqual(recovery.ofpIdentity(newPlan),pending.ofpIdentity);assert.equal(recovery.ofpIdentity(plan),pending.ofpIdentity);
  // Simulated server accepted an insert but response was lost. Retry exact own row, no duplicate.
  let rows=[],inserts=0,failRead=false;
  const chat=new Chat(dir,{createClient:()=>null});chat.me={id:'pilot1'};chat.sb={from(){const f=[];return {select(){return this;},eq(k,v){f.push([k,v]);return this;},limit(){return this;},then(ok){return Promise.resolve(failRead?{error:{message:'network'}}:{data:rows.filter(r=>f.every(([k,v])=>r[k]===v))}).then(ok);},async insert(r){inserts++;rows.push({...r,user_id:'pilot1',id:inserts});return {error:{message:'response lost'}};}};}};
  assert.equal((await chat.logFlight(pending)).ok,false);assert.equal(inserts,1);assert.equal((await chat.logFlight(pending)).already,true);assert.equal(inserts,1);
  failRead=true;assert.equal((await chat.logFlight({...pending,date:new Date(now+10).toISOString()})).ok,false);assert.equal(inserts,1,'no insert if preflight query failed');
  failRead=false;assert.equal((await chat.logFlight({...pending,date:new Date(now-48*3600000).toISOString()})).deferred,true);assert.equal(inserts,1);
  console.log('Reprise : deux trames cohérentes, mauvais avion/position bloqués, trou exclu, checkpoint et rapport durables, PIREP sans doublon simulé, nouvel OFP distinct.');
}finally{fs.rmSync(dir,{recursive:true,force:true});}})().catch(e=>{console.error(e);process.exitCode=1;});
