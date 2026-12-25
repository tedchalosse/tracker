'use strict';
const assert=require('node:assert/strict'),{EventEmitter}=require('node:events'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const launcher=require('../src/sim-launch'),dispatch=require('../src/service-dispatch'),servicePdf=require('../src/pilot-service-pdf');
(async()=>{
 let clock=1000000,task='INFO',installed=['store','steam'],calls=[],broken=false,spawnError=false;
 const sim={connected:false};
 const fakeChild={execFileSync(exe,args){
  if(exe.endsWith('tasklist.exe')){if(broken)throw Error('tasklist');return task;}
  if(exe.endsWith('powershell.exe'))return installed.includes('store')?launcher.STORE+'\r\n':'';
  if(exe.endsWith('reg.exe'))return 'SteamPath    REG_SZ    C:/Steam';
  throw Error('unexpected command '+exe);
 },spawn(exe,args){calls.push([exe,args]);const p=new EventEmitter();p.unref=()=>{};queueMicrotask(()=>spawnError?p.emit('error',Error('launch')):p.emit('spawn'));return p;}};
 const settings={platform:'win32',env:{SystemRoot:'C:\\Windows'},child:fakeChild,files:{readFileSync(){return ''},existsSync(p){return installed.includes('steam')&&p.endsWith('appmanifest_2537590.acf')}},sim,now:()=>clock,shell:{async openExternal(uri){calls.push(uri)}}};
 let l=launcher.create(settings);
 assert.deepEqual(l.installations(),['store','steam']);
 assert.deepEqual(await l.launch('store'),{ok:true,via:'store'});
 assert.deepEqual(calls[0],['C:\\Windows\\explorer.exe',['shell:AppsFolder\\'+launcher.STORE]]);
 assert.equal((await l.launch('steam')).inProgress,true);assert.equal(calls.length,1);
 clock+=121000;task='"FlightSimulator2024.exe","1","Console","1","20 K"';
 assert.equal((await l.launch('steam')).already,true);assert.equal(calls.length,1);
 task='INFO';assert.deepEqual(await l.launch('steam'),{ok:true,via:'steam'});assert.equal(calls[1],'steam://rungameid/2537590');
 clock+=121000;installed=['store'];assert.equal((await l.launch('steam')).via,'store');
 clock+=121000;installed=[];assert.equal((await l.launch('steam')).ok,false);
 installed=['store'];broken=true;assert.equal((await l.launch('store')).ok,false);broken=false;
 spawnError=true;assert.equal((await l.launch('store')).ok,false);spawnError=false;
 assert.equal((await l.launch('store',()=>false)).ok,false);
 assert.equal((await launcher.create({...settings,platform:'linux'}).launch()).ok,false);
 // Actual main-process IPC handler with real own-program/booking/OFP validators.
 const source=fs.readFileSync(path.join(__dirname,'../src/main.js'),'utf8'),start=source.indexOf('  const msfsLauncher='),end=source.indexOf("\n  sim.on('status'",start);
 const handler={},at=Date.parse('2026-12-25T12:43:00Z'),dep=at+43*60000,arr=dep+135*60000,who='LAT001',reg='F-HLAW';
 class DateFixture extends Date{static now(){return at}}
 const iso=t=>new Date(t).toISOString();
 const f={key:'LAT3146',number:'LAT3146',from:'LFPG',to:'ENGM',reg,plannedReg:reg,type:'B38M',depEst:dep,arrEst:arr,blockMin:135,official:true,scheduled:true,review:false};
 const view={source:{name:'programme de la compagnie',autoMode:'auto_official',generatedAt:at},flights:[f],assignment:{status:'confirmed',readAt:at,rows:[{flight:f.number,date:'2026-12-25',dep_at:iso(dep),arr_at:iso(arr),departure:f.from,arrival:f.to,reg,type:f.type,state:'planned',review:false}],qualifications:[{type:f.type,active:true}],availability:[]}};
 let booked=true,valid=true,launches=0,currentWho=who;
 const store={genFlight:f,genPilotMatricule:who,settings:{simbrief:'fixture'}};
 const ctx=vm.createContext({require:x=>x==='./sim-launch'?{create:()=>({launch:async()=>{launches++;return {ok:true,via:'store'}}})}:x==='./service-dispatch'?dispatch:require(x),Date:DateFixture,store,shell:{},sim:{connected:false},serviceWho:()=>currentWho,flight:null,flightStarting:false,recoveryBlocked:false,servicePdf,serviceHangar:null,serviceProgramView:()=>view,chatProfile(){},opWithin:async f=>f(),chat:{aircraftList:async()=>({ok:true,list:[{reg,mine:booked,maint:false,until:arr+3600000}]}),hangarGet:async()=>({ok:true,fleet:[{reg,type:f.type,location:f.from,active:true,condition:100,since_check:0,pending_maint:0,pending_hard:false}],bookingsKnown:true,bookings:[{reg,mine:booked,maint:false,until:arr+3600000}]})},allReports:()=>[],fetchOfp:async()=>({generatedAt:at,schedOut:dep,flightNumber:f.number,callsign:f.number,registration:valid?reg:'F-WRONG',aircraft:f.type,origin:{icao:f.from},destination:{icao:f.to},route:'FIXTURE'}),handlePilot:(k,h)=>handler[k]=h});
 vm.runInContext(source.slice(start,end),ctx);
 assert.equal((await handler['sim:launchService']()).ok,true);assert.equal(launches,1);
 booked=false;assert.equal((await handler['sim:launchService']()).ok,false);booked=true;
 valid=false;assert.equal((await handler['sim:launchService']()).ok,false);valid=true;
 currentWho='LAT002';assert.equal((await handler['sim:launchService']()).ok,false);currentWho=who;
 ctx.flight={};assert.equal((await handler['sim:launchService']()).ok,false);ctx.flight=null;
 ctx.sim.connected=true;assert.equal((await handler['sim:launchService']()).already,true);assert.equal(launches,1);
 console.log('PASS Windows MSFS 2024 fixed launcher, Steam/Xbox detection, deduplication, process safety, exact own reserved sector and SimBrief IPC, no ACARS');
})().catch(e=>{console.error(e);process.exit(1)});
