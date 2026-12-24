'use strict';
const {app,BrowserWindow,session}=require('electron'),assert=require('node:assert/strict'),path=require('node:path');
app.on('window-all-closed',()=>{});const timer=setTimeout(()=>app.exit(1),90000);
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,cb)=>cb({cancel:true}));
 const win=new BrowserWindow({show:false,width:1485,height:894,webPreferences:{preload:path.join(__dirname,'modern-ui-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:false,backgroundThrottling:false}});
 await win.loadFile(path.join(__dirname,'../renderer/index.html'));
 const r=await win.webContents.executeJavaScript(`(async()=>{try{
 const q=s=>document.querySelector(s),id=s=>document.getElementById(s),wait=async(fn)=>{for(let i=0;i<180;i++){if(fn())return;await new Promise(r=>setTimeout(r,25));}throw Error('Replan view timeout');};
 const f=afv.modernFixture();S.store={settings:{...f.settings,maxVoice:false},fleet:[],feedback:[],accepted:[]};S.reports=f.reports;S.career=f.c;S.infos=f.info;setSim(false);await loadCompanyFleet();await loadHangar(true);
 afv.fixtureServiceReset();afv.fixtureAutoOfficial();afv.fixtureServiceAdmin(true);await refreshDemoAccess();await showTab('planning');await loadPlanning(true,false);
 await wait(()=>!id('serviceDirection').hidden&&!id('autoProgrammePortal').hidden);
 id('serviceDirection').open=true;id('autoProgrammeLoad').click();await wait(()=>!!q('[data-auto-programme="replan-read"]'));
 q('[data-auto-programme="replan-read"]').click();await wait(()=>!!q('[data-auto-programme="replan-cancel"]'));
 if(id('apReplan').querySelectorAll('[data-auto-programme="replan-cancel"]').length!==1||!id('apReplan').textContent.includes('Réservation active'))throw Error('Blocked aircraft cancellable');
 const calls=()=>afv.fixtureAutoStatus().calls.filter(x=>x.action==='replan-cancel');window.confirm=()=>false;q('[data-auto-programme="replan-cancel"]').click();await new Promise(r=>setTimeout(r,100));if(calls().length)throw Error('Refused dialog mutated');
 window.confirm=()=>true;afv.fixtureReplanMode('changed');q('[data-auto-programme="replan-cancel"]').click();await wait(()=>id('autoProgrammeStatus').textContent.includes('Retrait non confirmé'));
 if(calls().length!==1||!q('[data-auto-programme="replan-cancel"]'))throw Error('Stale cancellation hidden');
 afv.fixtureReplanMode('ready');q('[data-auto-programme="replan-cancel"]').click();await wait(()=>id('apReplan').textContent.includes('Historique des retraits')&&!q('[data-auto-programme="replan-cancel"]'));
 if(calls().length!==2||calls()[1].payload.expected.flight!=='LAT3208'||calls()[1].payload.attested!==true||!id('apReplan').textContent.includes('LAT0300')||!id('apReplan').textContent.includes('LAT3208'))throw Error('Wrong occurrence or lost history');
 if(q('[data-auto-programme="restore-open"]')){
   q('[data-auto-programme="restore-open"]').click();await wait(()=>!!q('[data-auto-programme="restore-quote"]'));
   q('[data-auto-programme="restore-quote"]').click();await wait(()=>!!q('[data-auto-programme="restore-confirm"]')&&!id('autoProgrammeLoad').disabled);
   if(afv.fixtureAutoStatus().calls.some(x=>x.action==='restore-confirm'))throw Error('Reprogram without explicit confirmation');
   window.confirm=()=>false;q('[data-auto-programme="restore-confirm"]').click();await new Promise(r=>setTimeout(r,100));
   if(afv.fixtureAutoStatus().calls.some(x=>x.action==='restore-confirm'))throw Error('Refused restore modified archive');
   window.confirm=()=>true;q('[data-auto-programme="restore-confirm"]').click();await wait(()=>id('apReplan').textContent.includes('Reprogrammé')&&!q('[data-auto-programme="restore-open"]'));
   if(afv.fixtureAutoStatus().calls.filter(x=>x.action==='restore-confirm').length!==1)throw Error('Restore confirm count');
 }
 await wait(()=>!id('crewRoster').hidden);id('crewRoster').open=true;await wait(()=>!!q('[data-roster="late-long"]')&&!id('rosterLoad').disabled);
 const actualDay=new Date().toISOString().slice(0,10);Date.now=()=>Date.parse(actualDay+'T16:00:00Z');afv.fixtureLateServiceMode('mixed');
 q('[data-roster="late-long"]').click();await wait(()=>id('rosterLateResult').textContent.includes('LAT3208'));
 if(id('rosterLateResult').textContent.includes('LAT9903')||id('rosterLateResult').querySelector('[data-roster="late-confirm"]').dataset.index!=='1'||afv.fixtureAssignmentCalls().some(x=>x.action==='late-confirm'))throw Error('Long filter changed candidate identity or confirmed automatically');
 return {ok:true};
 }catch(e){return {ok:false,error:String(e?.stack||e)};}})()`);
 assert.ok(r.ok,JSON.stringify(r));console.log('PASS Direction replan guards, refusal, stale snapshot, archive and other occurrence; verified long-haul filter retains original index');clearTimeout(timer);app.exit(0);
}).catch(e=>{console.error(e);clearTimeout(timer);app.exit(1);});
