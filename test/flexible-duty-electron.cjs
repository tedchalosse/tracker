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
  const d=new Date().toISOString().slice(0,10),tomorrow=new Date(Date.now()+86400000).toISOString().slice(0,10),cell=x=>q('[data-roster-day][value="'+x+'"]');
  window.confirm=()=>true;cell(d).click();await wait(()=>document.getElementById('rosterCalendar').textContent.includes('Disponible 24 h')&&afv.fixtureAssignmentCalls().some(x=>x.action==='flex-calendar'&&x.payload.active));
  await wait(()=>!S.rotationBusy&&S.rotationToday?.rows?.[0]?.number==='LAT9861');
  if(serviceModel()?.current?.kind==='assignment'||afv.fixtureAssignmentCalls().some(x=>['late-confirm','rotation-claim','rotation-claim-option'].includes(x.action)))throw Error('24 h availability assigned a flight');
  if(afv.fixtureAssignmentCalls().some(x=>x.action==='calendar')||afv.fixtureServiceStatus().calls.includes('fleetTake'))throw Error('Manual window or implicit reservation');
  q('[data-lat-open="calendar"]').click();await wait(()=>document.getElementById('crewRoster').open&&!document.getElementById('rosterLoad').disabled&&cell(d).checked);
  document.getElementById('rosterLoad').click();await wait(()=>!document.getElementById('rosterLoad').disabled&&cell(d).checked);
  // Add a second flexible day, then a previously saved manual slot on that
  // day. Unchecking must remove both via server RPC, not just change the UI.
  cell(tomorrow).click();
  await wait(()=>document.getElementById('rosterCalendarStatus').textContent.includes('Disponibilités enregistrées')&&cell(tomorrow).checked&&afv.fixtureAssignmentCalls().some(x=>x.action==='flex-calendar'&&x.payload.active&&x.payload.days.includes(tomorrow)));
  afv.fixtureWithdrawalSetup([{id:88,departure:'LFPG',starts_at:tomorrow+'T08:00:00Z',ends_at:tomorrow+'T20:00:00Z',active:true}],{});
  document.getElementById('rosterLoad').click();await wait(()=>!document.getElementById('rosterLoad').disabled&&cell(tomorrow).checked&&document.getElementById('rosterRegistered').textContent.includes('08:00Z'));
  cell(tomorrow).click();
  await wait(()=>!cell(tomorrow).checked&&afv.fixtureAssignmentCalls().some(x=>x.action==='withdraw'&&x.payload.id===88)&&document.getElementById('rosterCalendarStatus').textContent.includes('Disponibilités enregistrées'));
  if(!afv.fixtureAssignmentCalls().some(x=>x.action==='flex-calendar'&&!x.payload.active&&x.payload.days.includes(tomorrow))||afv.fixtureWithdrawalRows().some(x=>x.id===88&&x.active))throw Error('Withdrawal not persisted in both modes');
  document.getElementById('rosterLoad').click();await wait(()=>!document.getElementById('rosterLoad').disabled&&cell(d).checked&&!cell(tomorrow).checked);
  if(!cell(d).checked||cell(tomorrow).checked)throw Error('Checkbox persistence after refresh');
  document.getElementById('rosterCalendar').scrollIntoView({block:'start'});return true;
 })()`);assert.ok(a);await frames();await new Promise(r=>setTimeout(r,250));fs.writeFileSync(path.join(out,'disponibilite-24h.png'),(await win.webContents.capturePage()).toPNG());
 }
 const b=await win.webContents.executeJavaScript(`(async()=>{const q=s=>document.querySelector(s),wait=async(fn)=>{for(let i=0;i<150;i++){if(fn())return;await new Promise(r=>setTimeout(r,25));}throw Error('rest timeout '+JSON.stringify(S.flexStatus));};
  afv.fixtureServiceReset();afv.fixtureRotationFull();afv.fixtureFlexRest();localStorage.setItem('lat.rotationAuto.LAT999.'+new Date().toISOString().slice(0,10),'1');S.gen.flight=null;S.gen.sheetOwn=false;
  await showTab('planning');await wait(()=>!S.rotationBusy&&S.flexStatus?.status==='rest');
  if(afv.fixtureAssignmentCalls().some(x=>x.action==='late-confirm')||!q('.service-rotation').textContent.includes('Repos obligatoire'))throw Error('Rest was ignored');
  q('.service-rotation').scrollIntoView({block:'start'});return true;
 })()`);assert.ok(b);await frames();await new Promise(r=>setTimeout(r,250));fs.writeFileSync(path.join(out,'repos.png'),(await win.webContents.capturePage()).toPNG());
 assert.deepEqual(errors,[]);console.log('PASS actual Electron flexible availability, day-level consent and rest display without premature assignment.');win.destroy();clearTimeout(timer);app.exit(0);
}).catch(e=>{clearTimeout(timer);console.error(e);app.exit(1)});
