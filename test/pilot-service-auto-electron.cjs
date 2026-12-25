'use strict';
const {app,BrowserWindow,session}=require('electron'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const out=path.join(__dirname,'../ui-validation/service-auto');fs.mkdirSync(out,{recursive:true});
app.on('window-all-closed',()=>{});const pause=ms=>new Promise(r=>setTimeout(r,ms)),timer=setTimeout(()=>app.exit(1),215000);
async function shot(win,n){await pause(180);await win.webContents.executeJavaScript('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');let img=await win.webContents.capturePage();assert.ok(img.toPNG().length>10000);fs.writeFileSync(path.join(out,n+'.png'),img.toPNG());}
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,cb)=>cb({cancel:true}));const win=new BrowserWindow({show:false,useContentSize:true,width:1485,height:894,webPreferences:{preload:path.join(__dirname,'modern-ui-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:false,backgroundThrottling:false}});win.webContents.setWindowOpenHandler(()=>({action:'deny'}));const errors=[];
 win.webContents.on('console-message',(_e,level,message)=>{if(level===3&&!/ERR_BLOCKED_BY_CLIENT|Failed to load resource|Content Security Policy/.test(message))errors.push(message)});
 await win.loadFile(path.join(__dirname,'../renderer/index.html'));
 await win.webContents.executeJavaScript(`(async()=>{const f=afv.modernFixture();S.store={settings:{...f.settings,maxVoice:false},fleet:[],feedback:[],accepted:[]};S.reports=f.reports;S.career=f.c;S.infos=f.info;document.getElementById('ver').textContent='1.2.2-test.23';setSim(false);await loadCompanyFleet();await loadHangar(true);await refreshDemoAccess();})()`);
 for(const [w,h] of [[1485,894],[1000,700],[700,620]]){
  win.setContentSize(w,h);await pause(120);
  const a=await win.webContents.executeJavaScript(`(async()=>{
   const q=s=>document.querySelector(s),id=x=>document.getElementById(x),wait=async(fn)=>{for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setTimeout(r,25));}throw Error('Feuille pilote non atteinte');};
   afv.fixtureServiceReset();S.serviceAutoKey=null;S.serviceAutoSince=null;S.gen.res=null;S.gen.dayRes=null;S.gen.flight=null;S.gen.sheetOwn=false;S.plan=null;S.serviceManual=null;S.serviceManualOwner=null;S.serviceMessage='';S.serviceReg='F-HLAT';S.plan2.myReg='F-HLAT';S.plan2.book.at=0;S.hg.homeReadAt=0;id('serviceLegacy').open=false;id('serviceDirection').open=false;
   q('[data-tab="infos"]').click();q('[data-tab="planning"]').click();await wait(()=>id('tab-planning').classList.contains('on')&&!!q('[data-service-reserve="LAT9001-fixture"]')&&!S.serviceBusy);
   if(id('serviceLegacy').open||!id('serviceDirection').hidden||afv.fixtureServiceStatus().calls.length)throw Error('Fallback manuel ou rôle incorrect');
   afv.fixtureAutoOfficial();S.hg.homeReadAt=0;await loadPlanning(true);await wait(()=>serviceModel()?.current?.kind==='assignment');
   const m=serviceModel(),content=id('pilotService').textContent;
   if(m.current.reg!=='F-ATRI'||m.current.number!=='LAT8201'||m.current.booking==='confirmed'||m.available.length||!content.includes('F-ATRI')||!content.includes('LAT8201')||!content.includes('Affectation')||content.includes('LAT8202'))throw Error('Affectation incorrecte ou autres pilotes exposés');
   if(id('serviceLegacy').open||!id('serviceDirection').hidden||afv.fixtureServiceStatus().calls.some(x=>x==='fleetTake'||x==='genPick'||x==='genFlights'||x==='genDay'))throw Error('Mutation implicite');
   id('pilotService').scrollIntoView({block:'start'});return {scroll:id('pilotService').scrollWidth<=id('pilotService').clientWidth+2};
  })()`);assert.ok(a.scroll);await shot(win,'service-auto-'+w+'-affectation');
  const b=await win.webContents.executeJavaScript(`(async()=>{
   const q=s=>document.querySelector(s),id=x=>document.getElementById(x),wait=async(fn)=>{for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setTimeout(r,25));}throw Error('Etat pilote non atteint');};
   if(q('[data-service-pdf]')||q('[data-dayload]')||q('[data-service-import]')||afv.fixtureServiceStatus().calls.some(x=>x.pdf))throw Error('Boutons redondants ou PDF avant le choix');
   if(id('serviceAvailability').open)throw Error('Disponibilités non repliées');id('serviceAvailability').open=true;id('assignmentLoad').click();await wait(()=>!!id('assignDep'));
   const stamp=ms=>new Date(ms).toISOString().slice(0,16);id('assignDep').value='LFPG';id('assignStart').value=stamp(Date.now()+3600000);id('assignEnd').value=stamp(Date.now()+10800000);
   window.confirm=()=>false;q('[data-assign="available"]').click();await new Promise(r=>setTimeout(r,100));if(afv.fixtureAssignmentCalls().some(x=>x.action==='available'))throw Error('Disponibilité sans accord');
   window.confirm=()=>true;q('[data-assign="available"]').click();await wait(()=>afv.fixtureAssignmentCalls().some(x=>x.action==='available'));id('serviceAvailability').open=false;
   if(${w===1485})afv.fixtureReuseOfp(true);
   const prepare=q('[data-service-assigned]');if(!prepare||prepare.disabled)throw Error('Préparer affectation indisponible');prepare.click();await wait(()=>!S.serviceBusy&&afv.fixtureServiceStatus().own);
   let chosen=afv.fixtureServiceStatus();if(chosen.calls.filter(x=>x==='fleetTake').length!==1||chosen.flight?.reg!=='F-ATRI'||chosen.flight?.number!=='LAT8201')throw Error('Réservation affectée incompatible');if(chosen.calls.filter(x=>x.pdf).length!==1||q('[data-service-pdf]')||q('[data-dayload]')||!chosen.calls.some(x=>x.pdf?.expected?.number==='LAT8201'&&x.pdf.expected.reg==='F-ATRI')||chosen.calls.findIndex(x=>x.pdf?.expected?.number==='LAT8201')<chosen.calls.indexOf('genPick'))throw Error('PDF automatique du secteur exact absent ou trop tôt : '+JSON.stringify({calls:chosen.calls,booking:serviceModel()?.current?.booking,current:serviceModel()?.current?.number,message:S.serviceMessage}));
   if(${w===1485}&&(!S.plan||S.plan.flightNumber!=='LAT8201'||!S.serviceMessage.includes('importé automatiquement')||S.sbWatch))throw Error('Dossier généré 90 min avant le clic non importé sans génération : '+S.serviceMessage);
   afv.fixtureServiceReset();afv.fixtureAutoOfficial();S.gen.flight=null;S.hg.homeReadAt=0;S.plan2.book.at=0;
   afv.fixtureServiceForeign();await loadPlanning(true);if(!serviceModel()?.localConflict||serviceModel()?.current?.number!=='LAT8201'||id('pilotService').textContent.includes('LAT9999'))throw Error('Conflit local non signalé');
   afv.fixtureServiceReset();afv.fixtureAutoOfficial();afv.fixtureAutoMode('offline');S.gen.flight=null;S.hg.homeReadAt=0;await loadPlanning(true);if(serviceModel()?.current||serviceModel()?.available.length||q('[data-service-reserve]')||id('serviceLegacy').open)throw Error('Source inconnue remplacée par catalogue');
   afv.fixtureAutoMode('ready');afv.fixtureAutoNextDay();await loadPlanning(true);if(serviceModel()?.current||serviceModel()?.available.length||afv.fixtureAutoStatus().generated||id('pilotService').textContent.includes('Consulte la réservation et le dossier'))throw Error('Pilote génère, invente un vol absent ou affiche un ancien résultat');
   id('pilotService').scrollIntoView({block:'start'});return {unknown:true};
  })()`);assert.ok(b.unknown);await shot(win,'service-auto-'+w+'-vide');
  const c=await win.webContents.executeJavaScript(`(async()=>{
   const q=s=>document.querySelector(s),id=x=>document.getElementById(x),wait=async(fn)=>{for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setTimeout(r,25));}throw Error('Direction non atteinte');};
   const click=async(a)=>{q('[data-auto-programme="'+a+'"]').click();await new Promise(r=>setTimeout(r,150));};
   afv.fixtureServiceReset();afv.fixtureServiceAdmin(true);S.hg.homeReadAt=0;await loadPlanning(true);if(id('serviceDirection').hidden||id('serviceDirection').open)throw Error('Direction visible par défaut');
   id('serviceDirection').open=true;let node=id('autoProgrammeLoad');for(let d=node.closest('details');d;d=d.parentElement.closest('details'))d.open=true;
   node.click();await wait(()=>id('autoProgrammeStatus').textContent.includes('non installé'));
   afv.fixtureAutoMode('ready');node.click();await wait(()=>!!id('apRoute'));
   afv.fixtureAutoNoEligible(true);id('apDay').value=afv.fixtureAutoDay();await click('preview');await wait(()=>id('apPreview').textContent.includes('0 vol(s) retenu(s)'));if(q('[data-auto-programme="enable"]'))throw Error('Activation vide');
   afv.fixtureAutoNoEligible(false);id('apRoute').value='LFPG|CYUL';id('apType').value='A359';id('apBlock').value='440';id('apTurn').value='120';window.confirm=()=>true;await click('rule');await wait(()=>id('autoProgrammeBody').textContent.includes('440'));
   id('apDay').value=afv.fixtureAutoDay();await click('preview');await wait(()=>!!q('[data-auto-programme="enable"]'));if(!id('apPreview').textContent.includes('5 vol(s) retenu(s)')||!id('apPreview').textContent.includes('208'))throw Error('Capacité ou règles incorrectes');
   window.confirm=()=>false;await click('enable');if(afv.fixtureAutoStatus().enabled)throw Error('Mode automatique sans accord');
   window.confirm=()=>true;await click('enable');await wait(()=>afv.fixtureAutoStatus().official);if(afv.fixtureAutoStatus().autoAssign)throw Error('Opt-ins confondus');
   window.confirm=()=>false;await click('assign-enable');if(afv.fixtureAutoStatus().autoAssign)throw Error('Affectation sans accord');
   window.confirm=()=>true;await click('assign-enable');await wait(()=>afv.fixtureAutoStatus().autoAssign);
   id('autoProgrammePortal').scrollIntoView({block:'start'});return {scroll:id('autoProgrammePortal').scrollWidth<=id('autoProgrammePortal').clientWidth+2};
  })()`);assert.ok(c.scroll);await shot(win,'service-auto-'+w+'-direction');
  const d=await win.webContents.executeJavaScript(`(async()=>{
   const q=s=>document.querySelector(s),id=x=>document.getElementById(x),wait=async(fn)=>{for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setTimeout(r,25));}throw Error('Programme daté non atteint');};
   afv.fixtureAutoNextDay();q('[data-tab="infos"]').click();q('[data-tab="planning"]').click();await wait(()=>afv.fixtureAutoStatus().generated===1&&afv.fixtureAutoStatus().assigned===0);
   await loadPlanning(true);let x=afv.fixtureAutoStatus();if(x.generated!==1||x.assigned!==0)throw Error('Actualisation réécrit le plan');
   afv.fixtureServiceAdmin(false);await loadPlanning(true);if(!id('serviceDirection').hidden)throw Error('Direction non masquée');
   return true;
  })()`);assert.ok(d);console.log(w+'x'+h+' affectation, absence, conflit, PDF et consentements Direction PASS');
 }
 assert.deepEqual(errors,[],'Exceptions renderer : '+errors.join(' | '));fs.writeFileSync(path.join(out,'PASS-service-auto.txt'),'Trois tailles Electron, fixtures locales exclusivement.\n');win.destroy();clearTimeout(timer);app.exit(0);
}).catch(err=>{clearTimeout(timer);console.error(err);app.exit(1)});

