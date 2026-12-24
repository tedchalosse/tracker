'use strict';
const {app,BrowserWindow,session}=require('electron'),assert=require('node:assert/strict'),path=require('node:path');
app.on('window-all-closed',()=>{});const timer=setTimeout(()=>app.exit(1),90000);
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,cb)=>cb({cancel:true}));
 const win=new BrowserWindow({show:false,useContentSize:true,width:1000,height:700,webPreferences:{preload:path.join(__dirname,'modern-ui-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:false,backgroundThrottling:false}});
 const errors=[];win.webContents.on('console-message',(_e,level,message)=>{if(level===3&&!/ERR_BLOCKED_BY_CLIENT|Failed to load resource|Content Security Policy/.test(message))errors.push(message);});
 await win.loadFile(path.join(__dirname,'../renderer/index.html'));
 await win.webContents.executeJavaScript(`(async()=>{
  const f=afv.modernFixture();S.store={settings:{...f.settings,maxVoice:false},fleet:[],feedback:[],accepted:[]};S.reports=f.reports;S.career=f.c;S.infos=f.info;setSim(false);await loadCompanyFleet();await loadHangar(true);await refreshDemoAccess();
  const actualDay=new Date().toISOString().slice(0,10);Date.now=()=>Date.parse(actualDay+'T16:00:00Z');window.confirm=()=>true;
 })()`);
 const result=await win.webContents.executeJavaScript(`(async()=>{
  const id=x=>document.getElementById(x),q=s=>document.querySelector(s),wait=async(fn)=>{for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setTimeout(r,25));}throw Error('Same-day UI not reached');};
  afv.fixtureServiceReset();afv.fixtureAutoOfficial();afv.fixtureServiceAdmin(true);afv.fixtureLateServiceMode('rotation');
  q('[data-tab="infos"]').click();q('[data-tab="planning"]').click();await wait(()=>!id('crewRoster').hidden&&id('rosterCalendar').querySelectorAll('[data-roster-day]').length===14);
  id('crewRoster').open=true;await wait(()=>!id('rosterLoad').disabled&&id('rosterRegistered').textContent.includes('Mes créneaux enregistrés'));
  q('[data-roster="late-preview"]').click();await wait(()=>id('rosterLateResult').textContent.includes('Service prévisionnel'));
  if(id('rosterLateResult').querySelectorAll('[data-roster="late-confirm"]').length!==1||!id('rosterLateResult').textContent.includes('LAT9904')||!id('rosterLateResult').textContent.includes('ni affectés ni réservés'))throw Error('Forecast allowed confirmation');
  if(afv.fixtureAssignmentCalls().some(x=>x.action==='late-confirm'))throw Error('Forecast confirmed automatically');
  q('[data-roster="late-confirm"]').click();await wait(()=>id('rosterLateResult').textContent.includes('Départ officiel confirmé'));
  const conf=afv.fixtureAssignmentCalls().filter(x=>x.action==='late-confirm');
  if(conf.length!==1||conf[0].payload.expected.flight!=='LAT9903'||'rotation_previews' in conf[0].payload.expected||'status' in conf[0].payload.expected)throw Error('Projected leg confirmed or modified first row');
  afv.fixtureAssignmentReset();afv.fixtureLateServiceMode('night');q('[data-roster="late-preview"]').click();
  await wait(()=>!!q('[data-roster="night-prepare"]'));const before=afv.fixtureAssignmentCalls().length;
  q('[data-roster="night-prepare"]').click();
  if(afv.fixtureAssignmentCalls().length!==before||id('rosterBase').value!=='LFPG'||id('rosterStart').value!=='19:45'||id('rosterEnd').value!=='05:10'||id('rosterCalendar').querySelectorAll('[data-roster-day]:checked').length!==1||!id('rosterCalendarStatus').textContent.includes('non enregistré'))throw Error('Night action mutated or failed to prefill');
  if(afv.fixtureServiceStatus().calls.some(x=>x==='fleetTake'||x==='genPick'))throw Error('Implicit booking');
  return true;
 })()`);assert.equal(result,true);assert.deepEqual(errors,[]);console.log('PASS actual Electron same-day preview, first-only confirm, projected escale and night prefill (no mutation)');clearTimeout(timer);app.exit(0);
}).catch(e=>{console.error(e);clearTimeout(timer);app.exit(1)});
