'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const g=require('../src/update-guard'),recovery=require('../src/recovery');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lat-update-guard-')),file=path.join(dir,'vol-en-cours.json'),now=Date.now();
try{
 const old={id:'11111111-1234-4321-8000-111111111111',version:'1.2.2',mode:'sim',at:now,plan:{origin:{icao:'LFPG'},destination:{icao:'ENGM'}},title:'iFly 737 MAX',pilot:'PILOTE FIXTURE',pilotMatricule:'LAT999',engine:{phase:4,stats:{takeoff:now-600000},last:{lat:52,lon:5,alt:18000,title:'iFly 737 MAX',time:200,onGround:false}}};
 const missing=()=>recovery.read(file,now);
 assert.equal(g.reason({readCheckpoint:missing}),'');
 assert.match(g.reason({flight:{},readCheckpoint:missing}),/en cours/);
 assert.match(g.reason({flightStarting:true,readCheckpoint:missing}),/préparation/);
 assert.match(g.reason({recoveryBlocked:true,readCheckpoint:missing}),/sauvegarde/);
 recovery.atomic(file,old);assert.match(g.reason({readCheckpoint:missing}),/à reprendre/);assert.equal(recovery.read(file,now).id,old.id);
 recovery.atomic(file,{...old,at:now-49*3600000});assert.equal(recovery.read(file,now).expired,true);assert.match(g.reason({readCheckpoint:missing}),/à reprendre/);
 recovery.atomic(file,{...old,pendingReport:{recoveryId:old.id}});assert.match(g.reason({readCheckpoint:missing}),/à reprendre/);
 fs.writeFileSync(file,'{broken');const before=fs.readFileSync(file);assert.match(g.reason({readCheckpoint:missing}),/non vérifiable/);assert.deepEqual(fs.readFileSync(file),before);
 fs.writeFileSync(file,'{}');assert.match(g.reason({readCheckpoint:missing}),/non vérifiable/);fs.unlinkSync(file);
 assert.deepEqual(g.failed(g.deferred({version:'2.0.0',at:now},'vol actif'),'1.2.2'),null);
 assert.deepEqual(g.failed(g.deferred({version:'2.0.0',at:now},''),'1.2.2'),{version:'2.0.0'});
 assert.equal(g.failed({version:'2.0.0'},'2.0.0'),null);
 // Extract the exact production IPC + before-quit wiring so testing can't diverge from main.
 const main=fs.readFileSync(path.join(__dirname,'../src/main.js'),'utf8').replace(/\r/g,'');
 const sync=main.slice(main.indexOf('function syncUpdateProtection()'),main.indexOf('let checkUpdateNow'));
 const ipc=main.slice(main.indexOf("ipcMain.handle('update:get'"),main.indexOf("handlePilot('update:failedSeen'"));
 const quit=main.slice(main.indexOf("  app.on('before-quit', () => {\n    saveFlightState(true);"),main.indexOf("  handlePilot('app:init'",main.indexOf("  app.on('before-quit', () => {\n    saveFlightState(true);")));
 assert.ok(quit.includes('updateGuard.deferred'));assert.ok(sync.includes('updateGuard.reason'));assert.ok(ipc.includes('quitAndInstall'));assert.ok(!ipc.includes('stopFlight('));
 const factory=new Function('updateGuard','recovery','resumeFile','sync','ipc','quit',`
 let flight=null,flightStarting=false,recoveryBlocked=false,updInstalling=false;
 let installed=0,opened=0,quitCallback,saveCalls=0,queued=[];
 const upd={state:'ready',version:'2.0.0',direct:'https://example.invalid'};
 const store={pendingUpdate:{version:'2.0.0'}};
 const autoUpdater={autoInstallOnAppQuit:false,quitAndInstall(){installed++}};
 const shell={openExternal(){opened++}};
 const handlers={};const ipcMain={handle(name,fn){handlers[name]=fn}};
 const app={on(name,fn){if(name==='before-quit')quitCallback=fn}};
 const checkUpdateNow=()=>{},saveStore=()=>{},saveFlightState=()=>{saveCalls++;return false};
 const setImmediate=fn=>queued.push(fn),updSend=()=>syncUpdateProtection();
 ${sync}\n${ipc}\n${quit}
 return {handlers,upd,autoUpdater,store,get installed(){return installed},get opened(){return opened},get saveCalls(){return saveCalls},setActive:v=>flight=v,setStarting:v=>flightStarting=v,setRecovery:v=>recoveryBlocked=v,runQueue:()=>{for(const fn of queued.splice(0))fn()},quit:()=>quitCallback()};
 `);
 const x=factory(g,recovery,()=>file,sync,ipc,quit);
 x.setActive({});assert.equal(x.handlers['update:install']().ok,false);assert.equal(x.handlers['update:manual']().ok,false);assert.equal(x.autoUpdater.autoInstallOnAppQuit,false);x.quit();assert.equal(x.store.pendingUpdate.deferred,true);assert.equal(x.saveCalls,1);assert.equal(x.installed,0);assert.equal(x.opened,0);
 x.setActive(null);recovery.atomic(file,old);assert.equal(x.handlers['update:install']().ok,false);x.quit();assert.equal(x.autoUpdater.autoInstallOnAppQuit,false);assert.equal(x.installed,0);fs.unlinkSync(file);
 x.setStarting(true);assert.equal(x.handlers['update:install']().ok,false);x.setStarting(false);assert.equal(x.handlers['update:install']().ok,true);x.setActive({});x.runQueue();assert.equal(x.installed,0);
 x.setActive(null);assert.equal(x.handlers['update:manual']().ok,true);assert.equal(x.opened,1);
 assert.equal(x.handlers['update:install']().ok,true);x.runQueue();assert.equal(x.installed,1);
 x.quit();assert.equal(x.store.pendingUpdate.deferred,false);assert.equal(x.autoUpdater.autoInstallOnAppQuit,true);
 console.log('PASS Stable update guard: active, preparing, recovery, pending report, old/invalid checkpoint, quit deferral, race, direct/manual guards and idle install');
}finally{fs.rmSync(dir,{recursive:true,force:true});}
