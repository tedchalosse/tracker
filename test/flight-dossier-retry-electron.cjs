'use strict';
const {app,BrowserWindow,session}=require('electron'),assert=require('node:assert/strict'),path=require('node:path');
app.on('window-all-closed',()=>{});const timer=setTimeout(()=>app.exit(1),90000);
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,cb)=>cb({cancel:true}));
 const win=new BrowserWindow({show:false,useContentSize:true,width:1278,height:833,webPreferences:{preload:path.join(__dirname,'modern-ui-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:false,backgroundThrottling:false}});
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));await win.loadFile(path.join(__dirname,'../renderer/index.html'));
 const run=s=>win.webContents.executeJavaScript(s);
 await run(`(async()=>{const f=afv.modernFixture();S.store={settings:{...f.settings,maxVoice:false},fleet:[],feedback:[],accepted:[]};S.reports=f.reports;S.career=f.c;S.infos=f.info;setSim(false);await loadCompanyFleet();await loadHangar(true);await refreshDemoAccess();afv.fixtureServiceReset();afv.fixtureAutoOfficial();window.confirm=()=>true;document.querySelector('.lat-primary-nav [data-lat-open="service"]').click();const wait=async(f)=>{for(let i=0;i<200;i++){if(f())return;await new Promise(r=>setTimeout(r,25));}throw Error('timeout '+S.serviceMessage)};await wait(()=>document.querySelector('[data-service-assigned]')&&!document.querySelector('[data-service-assigned]').disabled);document.querySelector('[data-service-assigned]').click();await wait(()=>S.gen.sheetOwn&&serviceModel()?.current?.booking==='confirmed'&&!S.serviceBusy);clearInterval(S.nextPoll);S.sbWatch=null;S.plan=null;S.plan2.dayErr='Plan pas encore reçu';renderPilotService();})()`);
 assert.equal(await run("document.querySelector('[data-service-ofp]').textContent"),'Importer et afficher mon dossier LAT');
 const count=await run("afv.fixtureServiceStatus().calls.filter(x=>x==='fleetTake').length");assert.equal(count,1);
 await run(`(async()=>{afv.fixtureDossierMode('wrong');document.querySelector('[data-dayload]').click();for(let i=0;i<120&&S.flightDossierBusy;i++)await new Promise(r=>setTimeout(r,25));if(!S.serviceMessage.includes('immatriculation F-WRONG')||S.plan||document.getElementById('servicePdfPreview')?.open)throw Error('Mauvais dossier accepté '+S.serviceMessage);})()`);
 await run(`(async()=>{afv.fixtureDossierMode('ok');document.querySelector('[data-dayload]').click();for(let i=0;i<240&&!document.getElementById('servicePdfPreview')?.open;i++)await new Promise(r=>setTimeout(r,25));const p=document.getElementById('servicePdfPreview');if(!p?.open||!p.querySelector('iframe').srcdoc.includes('Dossier de vol')||S.plan?.callsign!==S.gen.flight.number)throw Error('Réessayer import ne génère pas le dossier '+S.serviceMessage);})()`);
 assert.equal(await run("afv.fixtureServiceStatus().calls.filter(x=>x==='fleetTake').length"),count);
 assert.equal(await run("afv.fixtureServiceStatus().calls.filter(x=>x?.pdf?.flightDossier===true).length"),2);
 await run("document.querySelector('#servicePdfPreview .btn.ghost').click()");assert.equal(await run("document.querySelector('[data-service-ofp]').textContent"),'Dossier de vol SimBrief PDF');
 console.log('PASS retry wrong OFP rejected and clear diagnostics, retry exact opens integrated dossier, imports plan, one booking only');win.destroy();clearTimeout(timer);app.exit(0);
}).catch(e=>{clearTimeout(timer);console.error(e);app.exit(1)});
