'use strict';
require('./fixture-clock.cjs').set();
const {app,BrowserWindow,session}=require('electron'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const out=path.join(__dirname,'../ui-validation/service-rotation');fs.mkdirSync(out,{recursive:true});
app.on('window-all-closed',()=>{});const timer=setTimeout(()=>app.exit(1),130000);
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,cb)=>cb({cancel:true}));
 const win=new BrowserWindow({show:false,useContentSize:true,width:1485,height:894,webPreferences:{preload:path.join(__dirname,'modern-ui-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:false,backgroundThrottling:false}});
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));const errors=[];
 win.webContents.on('console-message',(_e,level,message)=>{if(level===3&&!/ERR_BLOCKED_BY_CLIENT|Failed to load resource|Content Security Policy/.test(message))errors.push(message)});
 await win.loadFile(path.join(__dirname,'../renderer/index.html'));
 await win.webContents.executeJavaScript(`(async()=>{const f=afv.modernFixture();S.store={settings:{...f.settings,maxVoice:false},fleet:[],feedback:[],accepted:[]};S.reports=f.reports;S.career=f.c;S.infos=f.info;setSim(false);await loadCompanyFleet();await loadHangar(true);await refreshDemoAccess();})()`);
 const beforeMidnight=new Date().getUTCHours()<16;
 if(beforeMidnight){
 const x=await win.webContents.executeJavaScript(`(async()=>{const wait=async(f)=>{for(let i=0;i<150;i++){if(f())return;await new Promise(r=>setTimeout(r,25));}throw Error('rotation timeout: '+S.serviceMessage+' '+JSON.stringify(S.rotationToday));};
  afv.fixtureServiceReset();afv.fixtureRotationFull();localStorage.setItem('lat.rotationAuto.LAT999.'+new Date().toISOString().slice(0,10),'1');await showTab('planning');await wait(()=>S.rotationToday?.rows.length===3&&!S.rotationBusy);
  const panel=()=>document.querySelector('.service-rotation').textContent;
  if(!panel().includes('LAT9863')||!panel().includes('Prévisionnel')||afv.fixtureAssignmentCalls().some(x=>x.action==='late-confirm'))throw Error('Missing whole service or implicit assignment');
  await refreshServiceRotation();if(serviceModel()?.current?.kind==='assignment'||afv.fixtureAssignmentCalls().some(x=>['late-confirm','rotation-claim','rotation-claim-option'].includes(x.action)))throw Error('Refresh or legacy opt-in caused assignment');
  document.querySelector('.service-rotation').scrollIntoView({block:'start'});return true;
 })()`);assert.ok(x);fs.writeFileSync(path.join(out,'rotation-previsionnelle.png'),(await win.webContents.capturePage()).toPNG());
 const explicit=await win.webContents.executeJavaScript(`(async()=>{const wait=async(f)=>{for(let i=0;i<150;i++){if(f())return;await new Promise(r=>setTimeout(r,25));}throw Error('explicit choice timeout '+S.serviceMessage);};const panel=()=>document.querySelector('.service-rotation').textContent;
  window.confirm=()=>false;document.querySelector('[data-service-rotation-select]').click();await new Promise(r=>setTimeout(r,80));if(afv.fixtureAssignmentCalls().some(x=>['late-confirm','rotation-claim','rotation-claim-option'].includes(x.action)))throw Error('No consent');
  window.confirm=()=>true;document.querySelector('[data-service-rotation-select]').click();await wait(()=>!S.rotationBusy&&!S.serviceBusy&&serviceModel().current?.number==='LAT9861'&&S.gen.sheetOwn&&serviceModel().current?.booking==='confirmed'&&S.rotationToday?.rows.length===2);
  if(!panel().includes('LAT9863')||!panel().includes('Affecté')||!panel().includes('Prévisionnel')||afv.fixtureAssignmentCalls().filter(x=>x.action==='late-confirm').length!==1||afv.fixtureServiceStatus().calls.filter(x=>x==='fleetTake').length!==1)throw Error('Expected exactly one explicit assignment and one reservation');
  document.querySelector('.service-rotation').scrollIntoView({block:'start'});return true;
 })()`);assert.ok(explicit);fs.writeFileSync(path.join(out,'rotation-complete.png'),(await win.webContents.capturePage()).toPNG());
 }else console.log('Late UTC fixture: unit tests cover same-day projections; free-flight UI still tested.');
 if(beforeMidnight){
 const unassign=await win.webContents.executeJavaScript(`(async()=>{const wait=async(f)=>{for(let i=0;i<150;i++){if(f())return;await new Promise(r=>setTimeout(r,25));}throw Error('return to forecast timeout '+S.serviceMessage);};
  afv.fixtureServiceReset();afv.fixtureRotationFull();S.gen.flight=null;S.gen.sheetOwn=false;await showTab('planning');await wait(()=>!S.rotationBusy&&S.rotationToday?.status==='ready');
  // Simulate an existing unbooked assignment in the isolated fixture, never a production call.
  await afv.assignmentRequest('late-confirm',S.rotationToday.candidate);
  await loadPlanning(true,false);await wait(()=>!S.rotationBusy&&serviceModel().current?.kind==='assignment'&&!!document.querySelector('[data-service-return-preview]'));

  window.confirm=()=>false;document.querySelector('[data-service-return-preview]').click();await new Promise(r=>setTimeout(r,80));if(afv.fixtureAssignmentCalls().some(x=>x.action==='return-preview'))throw Error('No release consent');
  window.confirm=()=>true;document.querySelector('[data-service-return-preview]').click();await wait(()=>!S.serviceBusy&&!S.rotationBusy&&S.rotationToday?.status==='ready');
  if(serviceModel()?.current?.kind==='assignment'||!document.querySelector('[data-service-rotation-select]')||afv.fixtureAssignmentCalls().filter(x=>x.action==='return-preview').length!==1||afv.fixtureAssignmentCalls().filter(x=>x.action==='late-confirm').length!==1||afv.fixtureServiceStatus().calls.includes('fleetTake'))throw Error('Return to preview caused another assignment or booking');return true;
 })()`);assert.ok(unassign);
 }
 if(beforeMidnight){
 const review=await win.webContents.executeJavaScript(`(async()=>{const wait=async(f)=>{for(let i=0;i<150;i++){if(f())return;await new Promise(r=>setTimeout(r,25));}throw Error('reconsider timeout '+JSON.stringify(S.rotationToday)+' '+S.serviceMessage);};
  afv.fixtureServiceReset();afv.fixtureRotationFull();afv.fixtureReconsiderBlock();await showTab('planning');
  await wait(()=>!!document.querySelector('[data-service-reconsider]')&&!S.rotationBusy);
  if(!document.querySelector('.service-rotation').textContent.includes('LAT9861'))throw Error('No precise refused flight');
  window.confirm=()=>false;document.querySelector('[data-service-reconsider]').click();await new Promise(r=>setTimeout(r,70));
  if(afv.fixtureAssignmentCalls().some(x=>x.action==='rotation-reconsider'))throw Error('No consent');
  window.confirm=()=>true;document.querySelector('[data-service-reconsider]').click();await wait(()=>S.rotationToday?.status==='ready'&&!S.rotationBusy);
  if(afv.fixtureAssignmentCalls().filter(x=>x.action==='rotation-reconsider').length!==1||afv.fixtureAssignmentCalls().some(x=>x.action==='late-confirm'||x.action==='rotation-claim')||afv.fixtureServiceStatus().calls.includes('fleetTake'))throw Error('Unexpected implicit claim/booking');
  return true;
 })()`);assert.ok(review);
 }
 if(beforeMidnight){
 const opt=await win.webContents.executeJavaScript(`(async()=>{const wait=async(f)=>{for(let i=0;i<150;i++){if(f())return;await new Promise(r=>setTimeout(r,25));}throw Error('recommendation timeout '+S.serviceMessage);};
  afv.fixtureServiceReset();afv.fixtureRotationFull();afv.fixtureOptionMode();await showTab('planning');await wait(()=>document.querySelector('[data-service-rotation-select]')&&!S.rotationBusy);
  if(document.querySelector('[data-service-rotation-option]')||!afv.fixtureAssignmentCalls().some(x=>x.action==='rotation-options')||afv.fixtureAssignmentCalls().some(x=>x.action==='rotation-claim-option')||serviceModel()?.current?.kind==='assignment')throw Error('Weather options must be read only, never manual or implicitly claimed');
  if(!document.querySelector('[data-service-rotation-select]').textContent.includes('Préparer mon prochain vol'))throw Error('Single preparation action missing');
  return true;
 })()`);assert.ok(opt);
 }
 if(new Date().getUTCHours()<21){
 const wx=await win.webContents.executeJavaScript(`(async()=>{const wait=async(f)=>{for(let i=0;i<200;i++){if(f())return;await new Promise(r=>setTimeout(r,25));}throw Error('weather timeout: '+S.serviceMessage+' '+JSON.stringify(S.rotationToday));};
  afv.fixtureServiceReset();afv.fixtureWeatherRotation();S.gen.flight=null;S.gen.sheetOwn=false;await showTab('planning');
  await wait(()=>!S.rotationBusy&&S.rotationToday?.rows?.[0]?.number==='LAT9864');
  const panel=()=>document.querySelector('.service-rotation').textContent;
  if(!panel().includes('LAT9861')||!panel().includes('ENGM')||!panel().includes('Visibilité 200 m')||!panel().includes('LAT9864')||!panel().includes('Favorable')||!document.querySelector('[data-service-rotation-select]')||!afv.fixtureWeatherCalls().some(x=>x.rows.some(r=>r.airport==='ENGM')&&x.rows.some(r=>r.airport==='LFRS')))throw Error('Weather pre-proposal ranking not shown');
  if(afv.fixtureAssignmentCalls().some(x=>['late-confirm','rotation-claim','rotation-claim-option'].includes(x.action)))throw Error('No automatic assignment');
  document.querySelector('.service-rotation').scrollIntoView({block:'start'});return true;
 })()`);assert.ok(wx);fs.writeFileSync(path.join(out,'meteo-alternative.png'),(await win.webContents.capturePage()).toPNG());
 const blocked=await win.webContents.executeJavaScript(`(async()=>{const wait=async(f)=>{for(let i=0;i<200;i++){if(f())return;await new Promise(r=>setTimeout(r,25));}throw Error('blocked weather timeout');};
  window.confirmOLD=window.confirm;window.confirm=()=>true;afv.fixtureWeatherMode('all-fog');document.querySelector('[data-service-rotation-select]').click();await wait(()=>!S.rotationBusy);
  if(afv.fixtureAssignmentCalls().some(x=>['late-confirm','rotation-claim','rotation-claim-option'].includes(x.action))||document.querySelector('[data-service-rotation-select]')||!S.serviceMessage.includes('Météo à l’arrivée recontrôlée'))throw Error('Weather changed before commit, must not assign');
  await refreshServiceRotation();await wait(()=>!S.rotationBusy&&S.rotationToday?.status==='weather_blocked');
  if(!document.querySelector('.service-rotation').textContent.includes('Aucun départ compatible')||document.querySelector('[data-service-rotation-select]'))throw Error('Blocked weather proposal');
  afv.fixtureWeatherMode('unknown');await refreshServiceRotation();await wait(()=>S.rotationToday?.status==='weather_blocked'&&!S.rotationBusy);
  if(!document.querySelector('.service-rotation').textContent.includes('Météo non vérifiée')||document.querySelector('[data-service-rotation-select]'))throw Error('Unknown weather cannot propose flight');
  afv.fixtureWeatherMode('primary-fog');await refreshServiceRotation();await wait(()=>!S.rotationBusy&&!!document.querySelector('[data-service-rotation-select]'));
  window.confirm=()=>false;document.querySelector('[data-service-rotation-select]').click();await new Promise(r=>setTimeout(r,100));
  if(afv.fixtureAssignmentCalls().some(x=>x.action==='rotation-claim-option'))throw Error('No user consent');
  window.confirm=()=>true;document.querySelector('[data-service-rotation-select]').click();await wait(()=>!S.rotationBusy&&!S.serviceBusy&&serviceModel().current?.number==='LAT9864');
  const calls=afv.fixtureAssignmentCalls();
  if(calls.filter(x=>x.action==='rotation-claim-option').length!==1||calls.some(x=>x.action==='rotation-claim'||x.action==='late-confirm'))throw Error('Only exact official alternative claimed');
  afv.fixtureWeatherMode('all-fog');await refreshServiceRotation();
  if(serviceModel().current?.number!=='LAT9864'||afv.fixtureAssignmentCalls().some(x=>['release-own','return-preview'].includes(x.action)))throw Error('Confirmed flight must remain intact');
  window.confirm=window.confirmOLD;return true;
 })()`);assert.ok(blocked);
 }
 const y=await win.webContents.executeJavaScript(`(async()=>{const wait=async(f)=>{for(let i=0;i<150;i++){if(f())return;await new Promise(r=>setTimeout(r,25));}throw Error('free flight timeout '+document.getElementById('sbMsg').textContent);};
  afv.fixtureServiceReset();afv.fixtureAssignmentMode('ready');S.plan=null;S.gen.flight=null;S.gen.sheetOwn=false;await showTab('vol');
  document.getElementById('btnFreeFlight').click();await wait(()=>!!S.freeFlight&&!S.freeBusy);
  document.getElementById('btnSimbrief').click();await wait(()=>!!S.plan);
  if(!S.freeFlight||!S.plan.origin||!document.getElementById('btnFreeFlight').textContent.includes('Quitter')||afv.fixtureServiceStatus().calls.includes('fleetTake')||afv.fixtureServiceStatus().calls.includes('genPick'))throw Error('Free flight still forced to select/reserve');
  return true;
 })()`);assert.ok(y);fs.writeFileSync(path.join(out,'vol-libre.png'),(await win.webContents.capturePage()).toPNG());
 assert.deepEqual(errors,[]);console.log('PASS real Electron full-service consent and independent SimBrief free flight');win.destroy();clearTimeout(timer);app.exit(0);
}).catch(e=>{clearTimeout(timer);console.error(e);app.exit(1)});
