'use strict';
const {app,BrowserWindow,session}=require('electron'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const out=path.join(__dirname,'../ui-validation/service');fs.mkdirSync(out,{recursive:true});
app.on('window-all-closed',()=>{});const pause=ms=>new Promise(r=>setTimeout(r,ms)),timer=setTimeout(()=>app.exit(1),200000);
async function shot(win,n){await pause(180);await win.webContents.executeJavaScript('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');let img=await win.webContents.capturePage();assert.ok(img.toPNG().length>10000);fs.writeFileSync(path.join(out,n+'.png'),img.toPNG());}
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,cb)=>cb({cancel:true}));
 let win=new BrowserWindow({show:false,useContentSize:true,width:1485,height:894,webPreferences:{preload:path.join(__dirname,'modern-ui-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:false,backgroundThrottling:false}});
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));const errors=[];
 win.webContents.on('console-message',(_e,level,message)=>{if(level===3&&!/ERR_BLOCKED_BY_CLIENT|Failed to load resource|Content Security Policy/.test(message))errors.push(message)});
 await win.loadFile(path.join(__dirname,'../renderer/index.html'));
 await win.webContents.executeJavaScript(`(async()=>{const f=afv.modernFixture();S.store={settings:{...f.settings,maxVoice:false},fleet:[],feedback:[],accepted:[]};S.reports=f.reports;S.career=f.c;S.infos=f.info;document.getElementById('ver').textContent='1.2.2-test.22';setSim(false);await loadCompanyFleet();await loadHangar(true);await refreshDemoAccess();})()`);
 for(const [w,h] of [[1485,894],[1000,700],[700,620]]){
  win.setContentSize(w,h);await pause(120);
  const a=await win.webContents.executeJavaScript(`(async()=>{
   const q=s=>document.querySelector(s),id=x=>document.getElementById(x),wait=async(fn)=>{for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setTimeout(r,25));}throw Error('Feuille pilote non atteinte');};
   afv.fixtureServiceReset();S.gen.res=null;S.gen.dayRes=null;S.gen.flight=null;S.gen.sheetOwn=false;S.plan=null;S.serviceManual=null;S.serviceManualOwner=null;S.serviceMessage='';S.serviceReg='F-HLAT';S.plan2.myReg='F-HLAT';S.plan2.book.at=0;S.hg.homeReadAt=0;id('serviceLegacy').open=false;id('serviceDirection').open=false;
   q('[data-tab="infos"]').click();q('[data-tab="planning"]').click();await wait(()=>id('tab-planning').classList.contains('on')&&!!q('[data-service-reserve="LAT9001-fixture"]')&&!S.serviceBusy);
   if(id('serviceLegacy').open||!id('serviceDirection').hidden||!q('[data-service-pdf]').disabled||afv.fixtureServiceStatus().calls.length)throw Error('Générateur ou Direction active sans choix');
   if(!q('#serviceAll')||q('#serviceAll').open||q('#serviceAll').textContent.indexOf('LAT9004')<0)throw Error('Vols compatibles masqués');
   if(q('[data-service-reserve="LAT9350-fixture"]'))throw Error('Mauvais modèle');
   id('pilotService').scrollIntoView({block:'start'});return {scroll:id('pilotService').scrollWidth<=id('pilotService').clientWidth+2};
  })()`);assert.ok(a.scroll);await shot(win,'service-'+w+'-choix');
  const b=await win.webContents.executeJavaScript(`(async()=>{
   const q=s=>document.querySelector(s),id=x=>document.getElementById(x),sleep=ms=>new Promise(r=>setTimeout(r,ms)),wait=async(fn)=>{for(let i=0;i<100;i++){if(fn())return;await sleep(25);}throw Error('Dossier non atteint');};
   afv.fixtureServiceMode('changed');q('[data-service-reserve="LAT9001-fixture"]').click();await wait(()=>!S.serviceBusy&&id('pilotService').textContent.includes('Aucune nouvelle réservation demandée'));
   if(afv.fixtureServiceStatus().calls.includes('fleetTake')||afv.fixtureServiceStatus().calls.includes('genPick'))throw Error('Réservation source changée');
   afv.fixtureServiceMode('offline');await loadPlanning(true);if(id('pilotService').querySelector('[data-service-reserve]')||!id('pilotService').textContent.includes('non actualisé'))throw Error('Catalogue hors ligne transformé en programme');
   afv.fixtureServiceMode('ready');await loadPlanning(true);q('[data-service-import]').click();await wait(()=>!S.serviceBusy&&id('pilotService').textContent.includes('Dossier SimBrief'));
   if(S.plan||afv.fixtureServiceStatus().calls.includes('fleetTake'))throw Error('Import modifie le plan ou réserve');
   if(q('[data-service-pdf]').disabled)throw Error('PDF inaccessible pour OFP');q('[data-service-pdf]').click();await wait(()=>!S.serviceBusy&&id('pilotService').textContent.includes('Enregistrement annulé'));if(JSON.stringify(afv.fixtureServiceStatus().calls.find(x=>x.pdf))!==JSON.stringify({pdf:{presentation:45}}))throw Error('Payload PDF contient données inutiles');
   id('pilotService').scrollIntoView({block:'start'});return {manual:id('pilotService').textContent.includes('CYUL')&&id('pilotService').textContent.includes('Présentation équipage')};
  })()`);assert.ok(b.manual);await shot(win,'service-'+w+'-simbrief');
  const c=await win.webContents.executeJavaScript(`(async()=>{
   const q=s=>document.querySelector(s),id=x=>document.getElementById(x),wait=async(fn)=>{for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setTimeout(r,25));}throw Error('Identité / réservation non atteinte');};
   afv.fixtureServiceForeign();S.serviceManual=null;await loadPlanning(true);if(id('pilotService').textContent.includes('LAT9999')||id('pilotService').querySelector('[data-service-reserve]'))throw Error('Vol autre compte révélé');
   afv.fixtureServiceActive(false);await loadPlanning(true);if(!id('pilotService').textContent.includes('Identité pilote en cours')||!id('serviceDirection').hidden)throw Error('Données personnelles accès refusé');
   afv.fixtureServiceReset();S.hg.homeReadAt=0;S.plan2.book.at=0;afv.fixtureServiceAdmin(true);await loadPlanning(true);if(id('serviceDirection').hidden)throw Error('Direction perdue');
   id('serviceDirection').open=true;await wait(()=>!!id('faNum'));id('serviceDirection').open=false;afv.fixtureServiceAdmin(false);await loadPlanning(true);if(!id('serviceDirection').hidden)throw Error('Direction non masquée');
   id('serviceAircraft').value='F-ATRI';id('serviceAircraft').dispatchEvent(new Event('change',{bubbles:true}));await wait(()=>!!q('[data-service-reserve="LAT9350-fixture"]'));
   if(q('[data-service-reserve="LAT9001-fixture"]'))throw Error('Mauvais avion filtre A350');
   q('[data-service-reserve="LAT9350-fixture"]').click();await wait(()=>!S.serviceBusy&&id('pilotService').textContent.includes('Réservation avion confirmée'));
   const status=afv.fixtureServiceStatus();if(status.calls.filter(x=>x==='fleetTake').length!==1||status.calls.filter(x=>x==='genPick').length!==1||status.flight?.reg!=='F-ATRI')throw Error('Réservation réelle mock ou modèle incorrect');
   if(id('serviceLegacy').open)throw Error('Ancien planning ouvert automatiquement');
   id('pilotService').scrollIntoView({block:'start'});return {number:status.flight.number,reg:status.flight.reg};
  })()`);assert.deepEqual(c,{number:'LAT9350',reg:'F-ATRI'});await shot(win,'service-'+w+'-reserve');
  console.log(w+'x'+h+' feuille pilote : défaut simple, source, refus, import lecture seule, confidentialité, Direction et réservation explicite PASS');
 }
 assert.deepEqual(errors,[],'Exceptions renderer : '+errors.join(' | '));fs.writeFileSync(path.join(out,'PASS-service.txt'),'3 tailles réelles Electron, toutes les actions utilisent des fixtures locales sans réseau.\n');win.destroy();clearTimeout(timer);app.exit(0);
}).catch(err=>{clearTimeout(timer);console.error(err);app.exit(1)});
