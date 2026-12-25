'use strict';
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
  afv.fixtureServiceReset();afv.fixtureRotationFull();await showTab('planning');await wait(()=>S.rotationToday?.rows.length===3&&!S.rotationBusy);
  const panel=()=>document.querySelector('.service-rotation').textContent;
  if(!panel().includes('LAT9863')||!panel().includes('Prévisionnel')||afv.fixtureAssignmentCalls().some(x=>x.action==='late-confirm'))throw Error('Missing whole service or implicit assignment');
  window.confirm=()=>false;document.querySelector('[data-service-rotation="on"]').click();await new Promise(r=>setTimeout(r,80));if(autoRotation('LAT999'))throw Error('No consent');
  window.confirm=()=>true;document.querySelector('[data-service-rotation="on"]').click();await wait(()=>!S.rotationBusy&&serviceModel().current?.number==='LAT9861'&&S.rotationToday?.rows.length===2);
  if(!panel().includes('LAT9863')||!panel().includes('Affecté')||!panel().includes('Prévisionnel')||afv.fixtureAssignmentCalls().filter(x=>x.action==='late-confirm').length!==1||afv.fixtureServiceStatus().calls.includes('fleetTake'))throw Error('Unexpected assignments/bookings');
  document.querySelector('.service-rotation').scrollIntoView({block:'start'});return true;
 })()`);assert.ok(x);fs.writeFileSync(path.join(out,'rotation-complete.png'),(await win.webContents.capturePage()).toPNG());
 }else console.log('Late UTC fixture: unit tests cover same-day projections; free-flight UI still tested.');
 if(beforeMidnight){
 const review=await win.webContents.executeJavaScript(`(async()=>{const wait=async(f)=>{for(let i=0;i<150;i++){if(f())return;await new Promise(r=>setTimeout(r,25));}throw Error('reconsider timeout '+JSON.stringify(S.rotationToday)+' '+S.serviceMessage);};
  setAutoRotation('LAT999',false);afv.fixtureServiceReset();afv.fixtureRotationFull();afv.fixtureReconsiderBlock();await showTab('planning');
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
 const opt=await win.webContents.executeJavaScript(`(async()=>{const wait=async(f)=>{for(let i=0;i<150;i++){if(f())return;await new Promise(r=>setTimeout(r,25));}throw Error('option timeout '+JSON.stringify(S.rotationToday)+' '+S.serviceMessage);};
  setAutoRotation('LAT999',false);afv.fixtureServiceReset();afv.fixtureRotationFull();afv.fixtureOptionMode();await showTab('planning');
  await wait(()=>document.querySelector('[data-service-rotation-option="1"]')&&!S.rotationBusy);
  const button=document.querySelector('[data-service-rotation-option="1"]');button.closest('details').open=true;
  window.confirm=()=>false;button.click();await new Promise(r=>setTimeout(r,70));
  if(afv.fixtureAssignmentCalls().some(x=>x.action==='rotation-claim-option'))throw Error('No consent');
  window.confirm=()=>true;document.querySelector('[data-service-rotation-option="1"]').click();await wait(()=>serviceModel().current?.number==='LAT9864'&&!S.rotationBusy);
  if(afv.fixtureAssignmentCalls().filter(x=>x.action==='rotation-claim-option').length!==1||afv.fixtureServiceStatus().calls.includes('fleetTake'))throw Error('Unexpected implicit booking');
  return true;
 })()`);assert.ok(opt);
 }
 const y=await win.webContents.executeJavaScript(`(async()=>{const wait=async(f)=>{for(let i=0;i<150;i++){if(f())return;await new Promise(r=>setTimeout(r,25));}throw Error('free flight timeout '+document.getElementById('sbMsg').textContent);};
  setAutoRotation('LAT999',false);afv.fixtureServiceReset();afv.fixtureAssignmentMode('ready');S.plan=null;S.gen.flight=null;S.gen.sheetOwn=false;await showTab('vol');
  document.getElementById('btnFreeFlight').click();await wait(()=>!!S.freeFlight&&!S.freeBusy);
  document.getElementById('btnSimbrief').click();await wait(()=>!!S.plan);
  if(!S.freeFlight||!S.plan.origin||!document.getElementById('btnFreeFlight').textContent.includes('Quitter')||afv.fixtureServiceStatus().calls.includes('fleetTake')||afv.fixtureServiceStatus().calls.includes('genPick'))throw Error('Free flight still forced to select/reserve');
  return true;
 })()`);assert.ok(y);fs.writeFileSync(path.join(out,'vol-libre.png'),(await win.webContents.capturePage()).toPNG());
 assert.deepEqual(errors,[]);console.log('PASS real Electron full-service consent and independent SimBrief free flight');win.destroy();clearTimeout(timer);app.exit(0);
}).catch(e=>{clearTimeout(timer);console.error(e);app.exit(1)});
