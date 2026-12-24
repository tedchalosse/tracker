'use strict';
const {app,BrowserWindow,session}=require('electron'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const out=path.join(__dirname,'../ui-validation');fs.mkdirSync(out,{recursive:true});
app.on('window-all-closed',()=>{});const timer=setTimeout(()=>{console.error('Auto programme UI timeout');app.exit(1)},210000);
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
  const rule=await win.webContents.executeJavaScript(`(async()=>{
   const id=x=>document.getElementById(x),q=s=>document.querySelector(s),wait=async(fn)=>{for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setTimeout(r,25));}throw Error('Etat programme non atteint');};
   const click=async(a)=>{q('[data-auto-programme="'+a+'"]').click();await new Promise(r=>setTimeout(r,150));};
   afv.fixtureAutoReset();afv.fixtureSetAdmin(false);await refreshDemoAccess();q('[data-tab="infos"]').click();q('[data-tab="planning"]').click();id('planningOpsTab').click();
   await wait(()=>id('planOpsFleet').textContent.includes('F-HLAT'));
   if(!id('autoProgrammePortal').hidden||afv.fixtureAutoStatus().calls.length)throw Error('Direction visible pour pilote');
   afv.fixtureSetAdmin(true);await refreshDemoAccess();id('autoProgrammeLoad').click();await wait(()=>id('autoProgrammeStatus').textContent.includes('non installé'));
   if(id('autoProgrammeBody').textContent)throw Error('Données inventées si migration manquante');
   afv.fixtureAutoMode('ready');await loadHangar(true);id('autoProgrammeLoad').click();await wait(()=>!!id('apRoute'));
   afv.fixtureAutoNoEligible(true);id('apDay').value=afv.fixtureAutoDay();await click('preview');await wait(()=>id('apPreview').textContent.includes('0 vol(s) retenu(s)'));
   if(q('[data-auto-programme="enable"]')||q('[data-auto-programme="confirm"]'))throw Error('Activation vide proposée');
   afv.fixtureAutoNoEligible(false);id('apRoute').value='LFPG|CYUL';id('apType').value='A359';id('apTurn').value='120';id('apBlock').value='';
   window.confirm=()=>true;await click('rule');if(afv.fixtureAutoStatus().calls.some(x=>x.action==='rule'))throw Error('Conversion A350 sans durée');
   id('apBlock').value='440';window.confirm=()=>false;await click('rule');if(afv.fixtureAutoStatus().calls.some(x=>x.action==='rule'))throw Error('Règle sans accord');
   window.confirm=()=>true;await click('rule');await wait(()=>id('autoProgrammeBody').textContent.includes('440'));
   if(!afv.fixtureAutoStatus().calls.some(x=>x.action==='rule'&&x.payload.block===440&&x.payload.type==='A359'))throw Error('Règle A350 perdue');
   id('apDay').value=afv.fixtureAutoDay();await click('preview');await wait(()=>!!q('[data-auto-programme="enable"]'));
   const p=id('apPreview');if(!p.textContent.includes('5 vol(s) retenu(s)')||!p.textContent.includes('208 ligne(s)')||!p.textContent.includes('F-ATRI')||!p.textContent.includes('B77W / A359'))throw Error('Capacité/A350 absent');
   if(q('.auto-programme-excluded').open||!q('.auto-programme-excluded').textContent.includes('203'))throw Error('Catalogue non retenu');
   if(afv.fixtureAutoStatus().calls.some(x=>x.action==='confirm'))throw Error('Aperçu a confirmé');
   window.confirm=()=>false;await click('enable');if(afv.fixtureAutoStatus().calls.some(x=>x.action==='confirm'))throw Error('Mode automatique sans accord');
   p.scrollIntoView({block:'start'});return {scroll:id('autoProgrammePortal').scrollWidth<=id('autoProgrammePortal').clientWidth+2,enabled:afv.fixtureAutoStatus().enabled};
  })()`);assert.ok(rule.scroll&&!rule.enabled);await screenshot(win,'auto-'+w+'-apercu-capacite');
  const enabled=await win.webContents.executeJavaScript(`(async()=>{
   const id=x=>document.getElementById(x),q=s=>document.querySelector(s),wait=async(fn)=>{for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setTimeout(r,25));}throw Error('Opt-in non atteint');};
   window.confirm=()=>true;q('[data-auto-programme="enable"]').click();await wait(()=>id('apPreview')?.textContent.includes('officiel déjà enregistré'));
   let state=afv.fixtureAutoStatus();if(state.calls.filter(x=>x.action==='confirm').length!==1||!state.enabled||state.autoAssign)throw Error('Les modes ne sont pas séparés');
   window.confirm=()=>false;q('[data-auto-programme="assign-enable"]').click();if(afv.fixtureAutoStatus().autoAssign)throw Error('Affectation automatique sans accord');
   window.confirm=()=>true;q('[data-auto-programme="assign-enable"]').click();await wait(()=>id('autoProgrammeBody').textContent.includes('pilotes volontaires qualifiés : activée'));
   state=afv.fixtureAutoStatus();if(!state.autoAssign||state.calls.filter(x=>x.action==='assign-mode').length!==1||state.assigned)throw Error('Affectation implicite');
   id('autoProgrammePortal').scrollIntoView({block:'start'});return {enabled:state.enabled,autoAssign:state.autoAssign,official:state.official};
  })()`);assert.deepEqual(enabled,{enabled:true,autoAssign:true,official:true});await screenshot(win,'auto-'+w+'-modes-autorises');
  const official=await win.webContents.executeJavaScript(`(async()=>{
   const id=x=>document.getElementById(x),q=s=>document.querySelector(s),wait=async(fn)=>{for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setTimeout(r,25));}throw Error('Programme officiel non atteint');};
   afv.fixtureAutoNextDay();afv.fixtureSetAdmin(false);await refreshDemoAccess();if(!id('autoProgrammePortal').hidden||id('autoProgrammeBody').textContent)throw Error('Données Direction conservées');
   q('[data-tab="infos"]').click();q('[data-tab="planning"]').click();await wait(()=>id('planSub').textContent.includes('non généré'));
   if(id('planOpsProgram').textContent.includes('LAT7601')||afv.fixtureAutoStatus().generated)throw Error('Fallback ou génération par pilote');
   afv.fixtureSetAdmin(true);await refreshDemoAccess();q('[data-tab="infos"]').click();q('[data-tab="planning"]').click();
   await wait(()=>id('planOpsFleet').textContent.includes('LAT8201')&&id('planSub').textContent.includes('officiel automatique daté'));
   let st=afv.fixtureAutoStatus();if(st.generated!==1||st.assigned!==1)throw Error('Génération ou affectation répétée');
   id('planOpsRefresh').click();await new Promise(r=>setTimeout(r,150));st=afv.fixtureAutoStatus();if(st.generated!==1||st.assigned!==1)throw Error('Refresh a réécrit le plan');
   if(id('planOpsProgram').textContent.includes('LAT7601')||!id('planOpsFleet').textContent.includes('F-ATRI'))throw Error('Programme daté ignoré');
   id('planOpsFleet').scrollIntoView({block:'start'});return {official:true,generated:st.generated,assigned:st.assigned,scroll:id('planningOperationsView').scrollWidth<=id('planningOperationsView').clientWidth+2};
  })()`);assert.ok(official.official&&official.generated===1&&official.assigned===1&&official.scroll);await screenshot(win,'auto-'+w+'-programme-officiel');
  const prep=await win.webContents.executeJavaScript(`(async()=>{
   const id=x=>document.getElementById(x),q=s=>document.querySelector(s),wait=async(fn)=>{for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setTimeout(r,25));}throw Error('Préparation A350 non atteinte');};
   id('planningPrepareTab').click();q('[data-genreg="F-ATRI"]').click();await wait(()=>!!q('[data-gentake^="LAT8201-"]'));
   if(q('[data-gentake^="LAT8202-"]')||q('[data-gentake^="LAT8201-"]').disabled)throw Error('Type/immat programme non respecté');
   if(!id('genList').textContent.includes('immatriculation planifiée : F-ATRI')||!id('genList').textContent.includes('source partagée confirmée et actualisée')||!id('genList').textContent.includes('vérifiées séparément')||id('genList').textContent.includes('ne désigne pas encore'))throw Error('Libellé programme daté contradictoire');
   q('[data-gentake^="LAT8201-"]').scrollIntoView({block:'center'});
   return {route:id('genList').textContent.includes('CYUL'),reg:S.plan2.myReg,cartes:id('genList').querySelectorAll('[data-gentake]').length};
  })()`);assert.equal(prep.reg,'F-ATRI');assert.equal(prep.cartes,1);assert.ok(prep.route);await screenshot(win,'auto-'+w+'-preparation-a350');
  await win.webContents.executeJavaScript(`(async()=>{afv.fixtureAutoMode('offline');await genLoad(true);if(document.querySelector('[data-gentake]')||!document.getElementById('genList').textContent.includes('non confirmé'))throw Error('Source inconnue remplacée');afv.fixtureAutoReset();afv.fixtureSetAdmin(false);await refreshDemoAccess();})()`);
  console.log(w+'x'+h+' programme auto : rôle, migration, règle A350, capacité 5/208, opt-ins, programme réel simulé, préparation et indisponibilité PASS');
 }
 assert.deepEqual(errors,[],'Exceptions renderer : '+errors.join(' | '));fs.writeFileSync(path.join(out,'PASS-auto-programme.txt'),'3 tailles réelles Electron et programme capacitaire, opt-ins, lecture seule et A350\n');win.destroy();clearTimeout(timer);app.exit(0);
}).catch(err=>{clearTimeout(timer);console.error(err);app.exit(1)});
