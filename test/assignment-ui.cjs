'use strict';
const {app,BrowserWindow,session}=require('electron'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const out=path.join(__dirname,'../ui-validation');fs.mkdirSync(out,{recursive:true});
app.on('window-all-closed',()=>{});const timer=setTimeout(()=>{console.error('Assignment UI timeout');app.exit(1)},150000);
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function screenshot(win,name){await pause(100);await win.webContents.executeJavaScript('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');const data=(await win.webContents.capturePage()).toPNG();assert.ok(data.length>10000);fs.writeFileSync(path.join(out,name+'.png'),data);}
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,cb)=>cb({cancel:true}));
 const win=new BrowserWindow({show:false,useContentSize:true,width:1485,height:894,webPreferences:{preload:path.join(__dirname,'modern-ui-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:false,backgroundThrottling:false}});
 const errors=[];win.webContents.on('console-message',(_event,level,message,line,source)=>{if(level===3&&!/ERR_BLOCKED_BY_CLIENT|Failed to load resource|Content Security Policy/.test(message))errors.push(source+':'+line+' '+message);});
 await win.loadFile(path.join(__dirname,'../renderer/index.html'));
 await win.webContents.executeJavaScript(`(async()=>{const f=afv.modernFixture();S.store={settings:f.settings,fleet:[],feedback:[],accepted:[]};S.reports=f.reports;S.career=f.c;S.infos=f.info;document.getElementById('ver').textContent='1.2.2-test.20';setSim(false);await loadCompanyFleet();await loadHangar(true);await refreshDemoAccess();})()`);
 for(const [w,h] of [[1485,894],[1000,700],[700,620]]){
  win.setContentSize(w,h);await pause(120);
  const step=await win.webContents.executeJavaScript(`(async()=>{
   const $id=x=>document.getElementById(x),q=s=>document.querySelector(s),wait=async(fn)=>{for(let i=0;i<80;i++){if(fn())return;await new Promise(r=>setTimeout(r,25));}throw Error('Etat non atteint');};
   const click=async(a)=>{q('[data-assign="'+a+'"]').click();await new Promise(r=>setTimeout(r,150));};
   afv.fixtureAssignmentReset();afv.fixtureSetAdmin(false);await refreshDemoAccess();afv.fixtureAssignmentMode('missing');
   q('[data-tab="infos"]').click();q('[data-tab="planning"]').click();$id('planningOpsTab').click();await new Promise(r=>setTimeout(r,150));
   if(afv.fixtureAssignmentCalls().length!==0)throw Error('Lecture non sollicitée');
   $id('assignmentLoad').click();await wait(()=>$id('assignmentStatus').textContent.includes('non installé'));if($id('assignmentBody').textContent)throw Error('Données inventées');
   afv.fixtureAssignmentMode('ready');$id('assignmentLoad').click();await wait(()=>$id('assignmentBody').textContent.includes('Mes disponibilités volontaires'));if(q('.assignment-direction'))throw Error('Direction visible pour pilote');
   const start=new Date(Date.now()+3600000).toISOString().slice(0,16),end=new Date(Date.now()+4*3600000).toISOString().slice(0,16);
   $id('assignDep').value='LFPG';$id('assignStart').value=start;$id('assignEnd').value=end;
   window.confirm=()=>false;await click('available');if(afv.fixtureAssignmentCalls().some(x=>x.action==='available'))throw Error('Consentement ignoré');
   window.confirm=()=>true;await click('available');await wait(()=>$id('assignmentBody').textContent.includes('Déclaré'));
   if(!afv.fixtureAssignmentCalls().some(x=>x.action==='available'&&x.payload.start===start+':00Z'))throw Error('UTC incorrect');
   const p=$id('assignmentPortal');p.scrollIntoView({block:'start'});return {scroll:p.scrollWidth<=p.clientWidth+2,pilot:!q('.assignment-direction'),available:p.textContent.includes('Déclaré')};
  })()`);assert.ok(step.scroll&&step.pilot&&step.available,JSON.stringify(step));await screenshot(win,'assignment-'+w+'-pilote');
  const direction=await win.webContents.executeJavaScript(`(async()=>{
   const id=x=>document.getElementById(x),q=s=>document.querySelector(s),wait=async(fn)=>{for(let i=0;i<80;i++){if(fn())return;await new Promise(r=>setTimeout(r,25));}throw Error('Etat Direction non atteint');};
   afv.fixtureSetAdmin(true);await refreshDemoAccess();id('assignmentLoad').click();await wait(()=>!!q('.assignment-direction'));
   id('assignType').value='A320';q('[data-assign="qualify"]').click();await new Promise(r=>setTimeout(r,150));await wait(()=>!id('assignmentLoad').disabled&&id('assignmentStatus').textContent.includes('Lecture confirmée'));
   const day=new Date().toISOString().slice(0,10);id('assignDay').value=day;q('[data-assign="preview"]').click();
   await wait(()=>!!q('[data-assign="commit"]'));if(afv.fixtureAssignmentCalls().some(x=>x.action==='commit'))throw Error('Aperçu muté');
   window.confirm=()=>false;q('[data-assign="commit"]').click();if(afv.fixtureAssignmentCalls().some(x=>x.action==='commit'))throw Error('Confirmation implicite');
   id('assignPreview').scrollIntoView({block:'start'});return {visible:!!q('.assignment-direction'),candidate:id('assignPreview').textContent.includes('LAT7601'),unassigned:id('assignPreview').textContent.includes('Aucun avion admissible'),scroll:id('assignmentPortal').scrollWidth<=id('assignmentPortal').clientWidth+2};
  })()`);assert.ok(direction.visible&&direction.candidate&&direction.unassigned&&direction.scroll,JSON.stringify(direction));await screenshot(win,'assignment-'+w+'-direction-apercu');
  const complete=await win.webContents.executeJavaScript(`(async()=>{
   const id=x=>document.getElementById(x),q=s=>document.querySelector(s),wait=async(fn)=>{for(let i=0;i<80;i++){if(fn())return;await new Promise(r=>setTimeout(r,25));}throw Error('Etat final non atteint');};
   window.confirm=()=>true;q('[data-assign="commit"]').click();await wait(()=>id('assignmentBody').textContent.includes('Planifiée · vol non observé'));
   if(afv.fixtureAssignmentCalls().filter(x=>x.action==='commit').length!==1)throw Error('Confirmation dupliquée');
   afv.fixtureSetAdmin(false);await refreshDemoAccess();if(id('assignmentBody').textContent)throw Error('Données Direction conservées');
   id('assignmentLoad').click();await wait(()=>!!q('[data-assign="prepare"]'));
   if(q('.assignment-direction'))throw Error('Fuite Direction');q('[data-assign="prepare"]').scrollIntoView({block:'center'});
   return {assigned:id('assignmentBody').textContent.includes('F-HLAT'),noDirection:!q('.assignment-direction')};
  })()`);assert.ok(complete.assigned&&complete.noDirection);await screenshot(win,'assignment-'+w+'-pilote-affecte');
  // Preparation is navigation only, no booking or mutation.
  const prep=await win.webContents.executeJavaScript(`(async()=>{const q=s=>document.querySelector(s);q('[data-assign="prepare"]').click();for(let i=0;i<80;i++){const b=q('[data-gentake="LAT7601-fixture"]');if(!document.getElementById('planningPrepareView').hidden&&b)return {clicked:!b.disabled,reg:S.plan2.myReg,portalCleared:!document.getElementById('assignmentBody').textContent};await new Promise(r=>setTimeout(r,25));}throw Error('Préparation du vol non atteinte');})()`);
  assert.deepEqual(prep,{clicked:true,reg:'F-HLAT',portalCleared:true});await screenshot(win,'assignment-'+w+'-preparer');
  console.log(w+'x'+h+' affectations : droits, absence RPC, consentement, confirmation, préparation sans réservation : OK');
 }
 assert.deepEqual(errors,[],'Exceptions renderer : '+errors.join(' | '));fs.writeFileSync(path.join(out,'PASS-assignments.txt'),'3 tailles réelles Electron, branchements UI et consentement vérifiés\n');win.destroy();clearTimeout(timer);app.exit(0);
}).catch(err=>{clearTimeout(timer);console.error(err);app.exit(1)});
