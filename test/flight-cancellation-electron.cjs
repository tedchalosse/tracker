'use strict';
const {app,BrowserWindow,session,ipcMain}=require('electron'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),os=require('node:os');
const c=require('../src/flight-cancellation'),recovery=require('../src/recovery');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lat-cancel-electron-')),file=path.join(dir,'annulations-vol.json');
const pilot='LAT001',now=Date.now();let f,attempts=0,stops=0,fail=true;
const plan={callsign:'LAT3146',flightNumber:'LAT3146',registration:'F-HLAW',aircraft:'B38M',origin:{icao:'LFPG'},destination:{icao:'ENGM'},cruiseAlt:35000};
function newFlight(phase=4){f={id:recovery.id(),pilotMatricule:pilot,mode:'sim',companyReg:'F-HLAW',plan,engine:{phase,stats:{takeoff:phase>=2?1234:null},last:{onGround:phase<2}}};return f;}
ipcMain.handle('test:cancellation-stop',async(_e,request)=>{attempts++;const result=c.stopExplicit({getFlight:()=>f,owner:()=>pilot,file,request,finish:()=>{},stop:()=>{stops++;f=null;},flush:()=>{},now,...(fail?{write:()=>{throw Error('fixture disk unavailable');}}:{})});await new Promise(r=>setTimeout(r,200));return result;});
ipcMain.handle('test:cancellation-list',()=>({ok:true,rows:c.own(file,pilot)}));
ipcMain.handle('test:cancellation-direction',()=>({ok:true,rows:c.own(file,pilot).map(x=>({...x,pilot}))}));
app.on('window-all-closed',()=>{});const timer=setTimeout(()=>app.exit(1),100000);
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,cb)=>cb({cancel:true}));
 const win=new BrowserWindow({show:false,useContentSize:true,width:1278,height:833,webPreferences:{preload:path.join(__dirname,'modern-ui-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:false,backgroundThrottling:false}});
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));await win.loadFile(path.join(__dirname,'../renderer/index.html'));
 const run=s=>win.webContents.executeJavaScript(s);
 const wait=async s=>{for(let i=0;i<120;i++){if(await run(s))return;await new Promise(r=>setTimeout(r,25));}throw Error('Timeout: '+s);};
 const click=async selector=>{
  const pos=await run(`(()=>{const b=document.querySelector(${JSON.stringify(selector)});b.scrollIntoView({block:'center',behavior:'instant'});const r=b.getBoundingClientRect(),x=Math.round(r.left+r.width/2),y=Math.round(r.top+r.height/2);if(!document.elementFromPoint(x,y)?.closest(${JSON.stringify(selector)}))throw Error('Inactive hit target '+${JSON.stringify(selector)});return{x,y}})()`);
  win.webContents.sendInputEvent({type:'mouseMove',...pos});win.webContents.sendInputEvent({type:'mouseDown',...pos,button:'left',clickCount:1});win.webContents.sendInputEvent({type:'mouseUp',...pos,button:'left',clickCount:1});
 };
 const setup=async phase=>{
   const a=newFlight(phase);
   await run(`(async()=>{const x=afv.modernFixture();S.store={settings:{...x.settings,maxVoice:false},fleet:[],feedback:[],accepted:[]};S.reports=x.reports;S.career=x.c;S.infos=x.info;setSim(true,'Fixture MSFS');S.plan=${JSON.stringify(plan)};S.flight={mode:'sim',aircraft:'F-HLAW',id:${JSON.stringify(a.id)}};S.phase=${phase};S.lastT=null;S.gen.flight={number:'LAT3146',reg:'F-HLAW',from:'LFPG',to:'ENGM',depEst:Date.now()-10000,arrEst:Date.now()+3600000};S.plan2.book.list=[{reg:'F-HLAW',until:Date.now()+7200000,mine:true,maint:false}];document.querySelector('.lat-primary-nav [data-lat-open="acars"]').click();$('prep').hidden=true;$('live').hidden=false;$('btnStop').hidden=false;$('flightSub').textContent='LAT3146 · LFPG → ENGM · DÉMONSTRATION DE TEST';renderPhases(S.phase);})()`);
 };
 await setup(4);win.show();win.focus();await click('#btnStop');await wait("$('flightCancelDialog').open");
 assert.equal(await run("$('btnCancelConfirm').disabled"),true);
 assert.equal(await run("document.activeElement.id"),'btnCancelBack');
 assert.equal(attempts,0);
 await click('#btnCancelBack');await wait("!$('flightCancelDialog').open");assert.equal(attempts,0);assert.ok(f);
 await click('#btnStop');await wait("$('flightCancelDialog').open");
 await run("$('cancelCode').value='AUTRE';$('cancelCode').dispatchEvent(new Event('change'));");
 assert.equal(await run("$('btnCancelConfirm').disabled"),true);
 await run("$('cancelNote').value='   ';$('cancelNote').dispatchEvent(new Event('input'));");
 assert.equal(await run("$('btnCancelConfirm').disabled"),true);
 await run("$('cancelCode').value='METEO';$('cancelCode').dispatchEvent(new Event('change'));$('cancelNote').value='Brouillard (fixture)';$('cancelNote').dispatchEvent(new Event('input'));");
 assert.equal(await run("$('btnCancelConfirm').disabled"),false);
 const out=path.join(__dirname,'../ui-validation/cancellation');fs.mkdirSync(out,{recursive:true});
 const img=await win.webContents.capturePage();fs.writeFileSync(path.join(out,'annuler-vol-engage.png'),img.toPNG());fs.writeFileSync(path.join(out,'annuler-vol-engage.jpg'),img.toJPEG(65));
 await run("$('btnCancelConfirm').click()");assert.equal(attempts,0,'synthetic click cannot cancel');
 await click('#btnCancelConfirm');await wait("$('cancelError').textContent.includes('Motif non sauvegardé')");
 assert.equal(attempts,1);assert.equal(stops,0);assert.ok(f);assert.equal(c.read(file).length,0);
 fail=false;
 await click('#btnCancelConfirm');await wait('cancelBusy===true');
 await run("$('btnCancelConfirm').click()");assert.equal(await run("$('btnCancelConfirm').disabled"),true);
 await wait("!S.flight&&!$('flightCancelDialog').open&&!S.cancelFinalizing");
 assert.equal(attempts,2);assert.equal(stops,1);assert.equal(c.read(file).length,1);assert.equal(c.read(file)[0].code,'METEO');
 const calls=await run("afv.fixtureServiceStatus().calls");assert.equal(calls.filter(x=>x==='genPick').length,1);assert.equal(calls.filter(x=>x==='fleetRelease').length,1);
 await run("showTab('vols')");await wait("$('cancelHistoryRows').textContent.includes('Météo / brouillard')");
 assert.equal(await run("$('cancelHistoryRows').textContent.includes('Conservé localement')"),true);
 assert.equal(await run('S.reports.length'),2,'completed fixture reports unchanged');
 // Distinct before departure: no mandatory abandonment reason nor audit event.
 await setup(1);await click('#btnStop');await wait("$('flightCancelDialog').open");assert.equal(await run("$('cancelReasonFields').hidden"),true);assert.equal(await run("$('btnCancelConfirm').disabled"),false);
 win.webContents.sendInputEvent({type:'keyDown',keyCode:'Escape'});win.webContents.sendInputEvent({type:'keyUp',keyCode:'Escape'});await wait("!$('flightCancelDialog').open");assert.equal(attempts,2);
 await click('#btnStop');await wait("$('flightCancelDialog').open");await click('#btnCancelConfirm');await wait("!S.flight&&!S.cancelFinalizing");
 assert.equal(c.read(file).length,1);assert.equal(stops,2);
 // Replay the expired-assignment screenshot with an authenticated fixture.
 await run(`(()=>{const z=Date.now(),d=new Date(z).toISOString().slice(0,10),start=Date.parse(d+'T00:00:00Z'),dep=Math.max(start,z-140*60000),arr=Math.min(z-1000,dep+135*60000);
 const active=afv.modernFixture();S.serviceAccess={status:'active',matricule:'LAT999',admin:false};
 const sector={number:'LAT3146',key:'expired-fixture',from:'LFPG',to:'ENGM',type:'B38M',model:'B38M',reg:'F-HLAW',plannedReg:'F-HLAW',depEst:dep,arrEst:dep+Math.floor((arr-dep)/60000)*60000,official:true,scheduled:true,review:false};
 S.plan2.data={admin:false,service:{source:{autoMode:'auto_official',name:'programme de la compagnie',generatedAt:z},error:'',flights:[sector],assignment:{status:'confirmed',readAt:z,qualifications:[{type:'B38M',active:true}],rows:[{flight:sector.number,departure:sector.from,arrival:sector.to,type:sector.type,reg:sector.reg,dep_at:new Date(sector.depEst).toISOString(),arr_at:new Date(sector.arrEst).toISOString(),date:d,state:'planned',review:false}]}}};
 S.gen.flight=null;S.gen.day=null;S.gen.sheetOwn=true;S.plan=null;S.serviceManual=null;S.flight=null;S.freeFlight=null;S.rotationBusy=false;S.rotationToday=null;S.flexStatus=null;S.rotationRead={who:'LAT999',state:'unavailable'};renderPilotService();})()`);
 assert.equal(await run("$('pilotService').textContent.includes('Affectation échue · statut à vérifier')"),true);
 assert.equal(await run("$('pilotService').textContent.includes('Échue · statut à vérifier')"),true);
 assert.equal(await run("$('pilotService').textContent.includes('Projection non confirmée (accès ou serveur indisponible)')"),true);
 assert.equal(await run("document.querySelector('[data-service-rotation-refresh]').disabled"),false);
 assert.equal(await run("$('pilotService').textContent.includes('module de calcul n’est pas installé')"),false);
 await run("S.freeFlight={who:'LAT999'};renderPilotService()");assert.equal(await run("document.querySelector('[data-service-rotation-refresh]').disabled"),true);
 assert.equal(await run("$('pilotService').textContent.includes('Recalcul suspendu en mode Vol libre')"),true);
 await run("S.freeFlight=null;S.rotationBusy=true;renderPilotService()");assert.equal(await run("$('pilotService').textContent.includes('Projection non confirmée (accès ou serveur indisponible)')"),false);
 await run("S.rotationBusy=false;S.rotationRead={who:'LAT999',state:'missing'};renderPilotService()");assert.equal(await run("$('pilotService').textContent.includes('module de calcul n’est pas installé')"),true);
 await run("S.rotationToday={who:'LAT999',date:new Date().toISOString().slice(0,10),status:'review',rows:[]};S.rotationRead={who:'LAT999',state:'confirmed'};renderPilotService()");assert.equal(await run("$('pilotService').textContent.includes('Le serveur demande de vérifier la position')"),true);
 console.log('PASS expired assignment review label, no false completion, actual refresh availability and explicit missing/unknown/server-review distinction');

 console.log('PASS actual Electron renderer: required reason, Other detail, safe Return/Escape, synthetic click blocked, disk failure preserves flight, duplicate protection, exact reservation path, separate history and pre-departure');
 win.destroy();clearTimeout(timer);fs.rmSync(dir,{recursive:true,force:true});app.exit(0);
}).catch(e=>{console.error(e);clearTimeout(timer);fs.rmSync(dir,{recursive:true,force:true});app.exit(1);});
