'use strict';
const assert=require('node:assert/strict');const fs=require('node:fs');const H=require('../src/hangar-completion');const R=require('../src/recovery');
const now=Date.now(),reg='F-HLAT',matricule='LAT0123';
const proof={ok:true,reg,owner:'pilot-id',kind:'vol',takenAt:new Date(now-3600000).toISOString(),until:new Date(now+7200000).toISOString(),cycles:42,location:'LFPG',lastLogId:100};
const rep={mode:'sim',recoveryId:'flight-1',pilotMatricule:matricule,date:new Date(now).toISOString(),callsign:'LAT400',from:'LFPG',to:'EDDB',flightMinutes:60,landingRate:-130};
const flight={companyReg:reg,hangarExpected:true,hangarProof:proof};const g={key:'p1',reg,from:'LFPG',to:'EDDB'};
const create=()=>({genDay:[g,{key:'p2',reg,from:'EDDB',to:'LFPG'}]});
(async()=>{
 let s=create(),durable=null,calls=0,confirm=false,owner=matricule,book=proof,response={ok:true,kept:true,state:{location:'EDDB'}};
 const chat={hangarCompletionProof:async()=>book,finishFlight:async o=>{assert.equal(o.reg,reg);assert.equal(durable.hangarCompletions[0].status,'sending');calls++;return response;},hangarCompletionLog:async()=>({ok:true,confirmed:confirm})};
 const make=()=>new H.Outbox({store:s,save:()=>durable=JSON.parse(JSON.stringify(s)),chat,matricule:()=>owner,now:()=>now});
 // Crash-at-arrival: no renderer or flight object is needed to dispatch the stored operation.
 const staged=H.stage(s,rep,flight,g,now);assert.equal(staged.keep,true);assert.equal(H.stage(s,rep,flight,g,now),staged);
 assert.equal(H.waiting(s,reg,matricule),true);assert.equal(H.waiting(s,'F-OTHER',matricule),false);
 durable=JSON.parse(JSON.stringify(s));s=JSON.parse(JSON.stringify(durable));s.genDay=null; // app restarted and next rotation already selected
 await make().flush();assert.equal(calls,1);assert.equal(s.hangarCompletions[0].status,'done');assert.equal(s.hangarCompletions[0].result.kept,true);assert.equal(H.waiting(s,reg,matricule),false);await make().flush();assert.equal(calls,1);
 // New flight on another reservation must not be used by a previous pending report.
 s=create();H.stage(s,{...rep,recoveryId:'flight-2'},flight,g,now);book={...proof,takenAt:new Date(now-300000).toISOString()};await make().flush();assert.equal(s.hangarCompletions[0].status,'review');assert.equal(calls,1);
 // Accepted mutation with lost response: only log reconciliation, never repeat RPC.
 s=create();book=proof;response={ok:false};H.stage(s,{...rep,recoveryId:'flight-3'},flight,g,now);await make().flush();assert.equal(calls,2);assert.equal(s.hangarCompletions[0].status,'uncertain');
 s=JSON.parse(JSON.stringify(durable));await make().flush();assert.equal(calls,2);confirm=true;await make().flush();assert.equal(s.hangarCompletions[0].status,'done');assert.equal(calls,2);
 // Crash between durable sending and outcome also only reconciles, never increments twice.
 s=create();H.stage(s,rep,flight,g,now);s.hangarCompletions[0].status='sending';s.hangarCompletions[0].attemptAt=now;await make().flush();assert.equal(calls,2);assert.equal(s.hangarCompletions[0].status,'done');
 // If the local write fails, don't call server. A later successful journal write may proceed.
 s=create();H.stage(s,rep,flight,g,now);const bad=new H.Outbox({store:s,save:()=>{throw Error('disk full');},chat,matricule:()=>owner,now:()=>now});await assert.rejects(bad.flush());assert.equal(calls,2);assert.equal(s.hangarCompletions[0].status,'queued');
 owner='OTHER';await make().flush();assert.equal(calls,2);assert.deepEqual(H.view(s,'OTHER'),[]);owner=matricule;
 s=create();H.stage(s,rep,{...flight,hangarProof:null},g,now);assert.equal(s.hangarCompletions[0].status,'review');assert.equal(H.view(s,matricule).length,1);
 s=create();s.genDay[1].reg='F-OTHER';assert.equal(H.stage(s,rep,flight,g,now).keep,false);
 // Actual integration: checkpoint stores proof, main queues before clearing,
 // renderer lacks any side-effectful finish RPC or delayed autoHangar path.
 const main=fs.readFileSync(require.resolve('../src/main'),'utf8'), ui=fs.readFileSync(require.resolve('../renderer/app'),'utf8');
 assert.ok(main.includes('hangarCompletion.stage(store,rep,completed,planned)'));assert.ok(main.includes('restoreFlightState();\n      flushHangar();'));assert.ok(!ui.includes('afv.hangarFinish('));assert.ok(!ui.includes('autoHangar('));
 assert.equal(R.snapshot({...flight,id:'x',engine:{},log:[]},now,'test',{}).hangarProof,proof);
 console.log('Hangar : arrivée restaurée sans fenêtre, rotation rapide, réservation exacte, envoi durable et réponse incertaine sans double cycle.');
})().catch(e=>{console.error(e);process.exitCode=1;});
