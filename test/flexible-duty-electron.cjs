'use strict';
const {app,BrowserWindow,session}=require('electron'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const out=path.join(__dirname,'../ui-validation/flexible-duty');fs.mkdirSync(out,{recursive:true});
app.on('window-all-closed',()=>{});const timer=setTimeout(()=>app.exit(1),130000);
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,cb)=>cb({cancel:true}));
 const win=new BrowserWindow({show:false,useContentSize:true,width:1485,height:894,webPreferences:{preload:path.join(__dirname,'modern-ui-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:false,backgroundThrottling:false}});
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));const errors=[];
 win.webContents.on('console-message',(_e,level,message)=>{if(level===3&&!/ERR_BLOCKED_BY_CLIENT|Failed to load resource|Content Security Policy/.test(message))errors.push(message)});
 await win.loadFile(path.join(__dirname,'../renderer/index.html'));
 await win.webContents.executeJavaScript(`(async()=>{const f=afv.modernFixture();S.store={settings:{...f.settings,maxVoice:false},fleet:[],feedback:[],accepted:[]};S.reports=f.reports;S.career=f.c;S.infos=f.info;setSim(false);await loadCompanyFleet();await loadHangar(true);await refreshDemoAccess();})()`);
 const frames=()=>win.webContents.executeJavaScript('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
 if(new Date().getUTCHours()<16){
 const a=await win.webContents.executeJavaScript(`(async()=>{const q=s=>document.querySelector(s),wait=async(fn)=>{for(let i=0;i<200;i++){if(fn())return;await new Promise(r=>setTimeout(r,25));}throw Error('flex calendar timeout '+document.getElementById('rosterStatus').textContent+' '+JSON.stringify(S.flexStatus));};
  afv.fixtureServiceReset();afv.fixtureRotationFull();q('.lat-primary-nav [data-lat-open="service"]').click();await wait(()=>document.getElementById('tab-planning').classList.contains('on')&&!!q('[data-lat-open="calendar"]'));
  q('[data-lat-open="calendar"]').click();await wait(()=>!!q('[data-roster-day]')&&document.getElementById('rosterFlexState').textContent.includes('jour(s) disponible(s)')&&!document.getElementById('rosterLoad').disabled);
  const d=new Date().toISOString().slice(0,10);q('[data-roster-day][value="'+d+'"]').checked=true;
  window.confirm=()=>true;q('[data-roster="flex-on"]').click();await wait(()=>document.getElementById('rosterCalendar').textContent.includes('Disponible 24 h')&&afv.fixtureAssignmentCalls().some(x=>x.action==='flex-calendar'));
  await wait(()=>!S.rotationBusy&&serviceModel()?.current?.number==='LAT9861');
  if(afv.fixtureAssignmentCalls().some(x=>x.action==='calendar')||afv.fixtureServiceStatus().calls.includes('fleetTake'))throw Error('Manual window or implicit reservation');
  q('[data-lat-open="calendar"]').click();await wait(()=>document.getElementById('crewRoster').open&&!document.getElementById('rosterLoad').disabled);
  document.getElementById('rosterCalendar').scrollIntoView({block:'start'});return true;
 })()`);assert.ok(a);await frames();await new Promise(r=>setTimeout(r,250));fs.writeFileSync(path.join(out,'disponibilite-24h.png'),(await win.webContents.capturePage()).toPNG());
 }
 const b=await win.webContents.executeJavaScript(`(async()=>{const q=s=>document.querySelector(s),wait=async(fn)=>{for(let i=0;i<150;i++){if(fn())return;await new Promise(r=>setTimeout(r,25));}throw Error('rest timeout '+JSON.stringify(S.flexStatus));};
  afv.fixtureServiceReset();afv.fixtureRotationFull();afv.fixtureFlexRest();setAutoRotation('LAT999',true);S.gen.flight=null;S.gen.sheetOwn=false;
  await showTab('planning');await wait(()=>!S.rotationBusy&&S.flexStatus?.status==='rest');
  if(afv.fixtureAssignmentCalls().some(x=>x.action==='late-confirm')||!q('.service-rotation').textContent.includes('Repos obligatoire'))throw Error('Rest was ignored');
  q('.service-rotation').scrollIntoView({block:'start'});return true;
 })()`);assert.ok(b);await frames();await new Promise(r=>setTimeout(r,250));fs.writeFileSync(path.join(out,'repos.png'),(await win.webContents.capturePage()).toPNG());
 assert.deepEqual(errors,[]);console.log('PASS actual Electron flexible availability, day-level consent and rest display without premature assignment.');win.destroy();clearTimeout(timer);app.exit(0);
}).catch(e=>{clearTimeout(timer);console.error(e);app.exit(1)});
