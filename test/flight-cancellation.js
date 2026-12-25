'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const c=require('../src/flight-cancellation'),u=require('../renderer/flight-cancel'),recovery=require('../src/recovery');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lat-cancel-fixture-')),file=path.join(dir,'annulations-vol.json');
const who='LAT001',other='LAT002',now=Date.now();
const flight=(phase=4,owner=who)=>({id:recovery.id(),mode:'sim',pilotMatricule:owner,plan:{callsign:'LAT3146',origin:{icao:'LFPG'},destination:{icao:'ENGM'},raw:'not shared'},companyReg:'F-HLAW',engine:{phase,stats:{takeoff:phase>=2?1234:null},last:{onGround:phase<2}},log:[{text:'never transmitted'}]});
(async()=>{try{
 assert.equal(u.reason('',''),null);assert.equal(u.reason('AUTRE','   '),null);
 assert.equal(u.reason('AUTRE','!!  '),null);assert.equal(u.reason('FAKE','a'),null);
 assert.equal(u.reason('METEO','a'.repeat(161)),null);assert.equal(u.reason('METEO','a\nb'),null);
 assert.deepEqual(u.reason('METEO',' Brouillard '),{code:'METEO',detail:'Brouillard'});
 let f=flight(),stops=0,flushes=0,finished=0,finishOK=false;
 const run=(request,extra={})=>c.stopExplicit({getFlight:()=>f,owner:()=>who,file,request,finish:()=>{finished++;if(finishOK)f=null;},stop:()=>{stops++;f=null;},flush:()=>{flushes++;},now,...extra});
 const req={confirmed:true,flightId:f.id,code:'METEO',detail:'Brouillard'};
 const selected={key:'fixture-3146',number:'LAT3146',from:'LFPG',to:'ENGM',reg:'F-HLAW',type:'B38M',depEst:now-120*60000,arrEst:now+60*60000};
 f.plannedKey=selected.key;f.officialAssignment=c.preparedAssignment(selected,who,now-130*60000);
 assert.ok(f.officialAssignment);assert.equal(c.verifiedAssignment({...f,pilotMatricule:other},who),null);assert.equal(c.verifiedAssignment({...f,plannedKey:'different'},who),null);
 assert.equal(c.verifiedAssignment({...f,plan:{...f.plan,callsign:'LAT9999'}},who),null);assert.equal(c.verifiedAssignment({...f,companyReg:'F-OTHER'},who),null);
 assert.equal(c.preparedAssignment(selected,who,now),null);

 assert.equal(run({...req,confirmed:false}).ok,false);
 assert.equal(run({...req,flightId:recovery.id()}).ok,false);
 assert.equal(run({...req,code:'',detail:''}).reasonRequired,true);
 assert.equal(run({...req,code:'AUTRE',detail:' '}).reasonRequired,true);
 assert.equal(run(req,{owner:()=>other}).ok,false);
 assert.equal(run(req,{write:()=>{throw Error('disk mock');}}).ok,false);
 assert.equal(stops,0);assert.equal(flushes,0);assert.equal(c.read(file).length,0);
 assert.deepEqual(run(req),{ok:true,cancelled:true,recorded:true});
 assert.equal(stops,1);assert.equal(flushes,1);assert.equal(run(req).ok,false);
 const row=c.own(file,who)[0];assert.equal(row.code,'METEO');assert.equal(row.detail,'Brouillard');assert.equal(row.sync,'pending');assert.equal(row.official.number,'LAT3146');assert.equal(row.official.depEst,selected.depEst);assert.equal(row.official.owner,undefined);
 assert.equal(c.own(file,other).length,0);assert.equal(c.has(file,req.flightId,who),true);assert.equal(c.has(file,req.flightId,other),false);
 assert.deepEqual(Object.keys(c.payload(c.read(file)[0])).sort(),['p_at','p_code','p_detail','p_event_id','p_expected_matricule','p_flight','p_from','p_reg','p_to']);
 assert.doesNotMatch(fs.readFileSync(file,'utf8'),/never transmitted|not shared|coordinates|simbrief/i);
 // Pre-departure and demo are not cancelled flight declarations.
 f=flight(1);assert.deepEqual(run({confirmed:true,flightId:f.id}),{ok:true,cancelled:true,recorded:false});assert.equal(c.read(file).length,1);
 f=flight();f.mode='demo';assert.equal(run({confirmed:true,flightId:f.id}).recorded,false);assert.equal(c.read(file).length,1);
 // A report ready to write is never replaced by a cancellation.
 f=flight(8);f.pendingReport={id:123};const reportReq={...req,flightId:f.id};
 assert.equal(run(reportReq).ok,false);assert.equal(finished,1);finishOK=true;
 assert.deepEqual(run(reportReq),{ok:true,completed:true});assert.equal(c.read(file).length,1);
 f=flight(4,other);const otherReq={confirmed:true,flightId:f.id,code:'AUTRE',detail:'Test du pilote'};
 c.record(file,f,other,otherReq,now);
 // Offline/retry, exact idempotency, same-pilot guard, never other pilot.
 let active=who,enabled=true,calls=[],accept=false,swap=false;
 const out=new c.Outbox({file:()=>file,owner:()=>active,enabled:()=>enabled,request:async(p,expected)=>{calls.push({p,expected});if(swap)active=other;return accept?{data:{id:p.p_event_id}}:{error:true};}});
 await out.flush(now);assert.equal(c.own(file,who)[0].sync,'pending');assert.equal(calls.length,1);
 await out.flush(now+100);assert.equal(calls.length,1,'rate limited');
 enabled=false;await out.flush(now+60001);assert.equal(calls.length,1);
 enabled=true;accept=true;swap=true;await out.flush(now+60001);assert.equal(c.own(file,who)[0].sync,'pending','account switched during response');
 active=who;swap=false;await out.flush(now+120002);assert.equal(c.own(file,who)[0].sync,'sent');
 assert.equal(c.own(file,other)[0].sync,'pending');assert.ok(calls.every(x=>x.expected===who&&x.p.p_expected_matricule===who&&x.p.p_event_id===req.flightId));
 // Real local write failure must not stop tracking even if journal is corrupt.
 fs.writeFileSync(file,'invalid json');f=flight();assert.equal(run({...req,flightId:f.id}).ok,false);assert.ok(f);
 console.log('PASS cancellation validation, weather reason, identity, atomic durable history, disk failure, demo/ground, pending completion, retry and isolation');
}finally{fs.rmSync(dir,{recursive:true,force:true});}})().catch(e=>{console.error(e);process.exitCode=1;});
