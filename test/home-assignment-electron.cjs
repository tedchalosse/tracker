'use strict';
const {app,BrowserWindow,session}=require('electron'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
app.on('window-all-closed',()=>{});const timer=setTimeout(()=>app.exit(1),90000);
const out=path.join(__dirname,'../ui-validation/home-assignment');fs.mkdirSync(out,{recursive:true});
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,cb)=>cb({cancel:true}));
 const win=new BrowserWindow({show:false,useContentSize:true,width:1485,height:894,webPreferences:{preload:path.join(__dirname,'modern-ui-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:false,backgroundThrottling:false}});
 const errors=[];win.webContents.on('console-message',(_e,level,message)=>{if(level===3&&!/ERR_BLOCKED_BY_CLIENT|Failed to load resource|Content Security Policy/.test(message))errors.push(message);});
 await win.loadFile(path.join(__dirname,'../renderer/index.html'));
 await win.webContents.executeJavaScript(`(async()=>{const f=afv.modernFixture();S.store={settings:{...f.settings,maxVoice:false},fleet:[],feedback:[],accepted:[]};S.reports=f.reports;S.career=f.c;S.infos=f.info;setSim(false);await loadCompanyFleet();await loadHangar(true);await refreshDemoAccess();window.confirm=()=>true;})()`);
 for(const [w,h] of [[1485,894],[1000,700],[700,620]]){
  win.setContentSize(w,h);
  const check=await win.webContents.executeJavaScript(`(async()=>{
   const q=s=>document.querySelector(s),id=x=>document.getElementById(x),box=id('dayFlight'),wait=async(fn,msg)=>{for(let i=0;i<120;i++){if(fn())return;await new Promise(r=>setTimeout(r,25));}throw Error(msg+' : '+box.innerText);};
   afv.fixtureServiceReset();afv.fixtureHomeMode('confirmed');
   q('[data-tab="infos"]').click();await wait(()=>box.innerText.includes('LAT8802'),'Assignment not shown');
   const original=box.innerText;
   if(!original.includes('EDDF')||!original.includes('F-ATRI')||!original.includes('UTC')||original.includes('LAT8801')||original.includes('LAT8803')||original.includes('Points doublés')||box.querySelector('[data-mis]'))throw Error('Incorrect personal assignment or mission leak: '+original);
   if(!id('homeWelcome').textContent.includes('Bienvenue')||!id('infoTitle').textContent.includes('Bienvenue')||!id('liveCard')||!id('homeEventsPanel')||!q('.home-shortcuts [data-gotab="planning"]').textContent.includes('14 jours'))throw Error('Home shell or planning shortcut lost');
   box.scrollIntoView({block:'center'});await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
   const rect=box.getBoundingClientRect();
   return {scroll:box.scrollWidth<=box.clientWidth+2,bounds:rect.left>=0&&rect.right<=innerWidth+2,width:innerWidth,height:innerHeight};
  })()`);
  assert.ok(check.scroll&&check.bounds,JSON.stringify(check));
  await new Promise(r=>setTimeout(r,100));
  const image=await win.webContents.capturePage();fs.writeFileSync(path.join(out,'home-'+w+'.png'),image.toPNG());
  const cases=await win.webContents.executeJavaScript(`(async()=>{
   const q=s=>document.querySelector(s),box=document.getElementById('dayFlight'),wait=async(fn,msg)=>{for(let i=0;i<120;i++){if(fn())return;await new Promise(r=>setTimeout(r,25));}throw Error(msg+' : '+box.innerText);};
   for(const [mode,expected] of [['empty','Aucun vol affecté'],['manual','Mode manuel'],['pending','pas encore généré'],['review','Affectation à vérifier'],['mismatch','Affectation à vérifier'],['old','Affectations non vérifiées'],['stale-portal','Affectations non vérifiées'],['offline','Affectations non vérifiées'],['other-account','Affectations non vérifiées'],['denied','Affectations non vérifiées'],['confirmed','LAT8802']]){
    afv.fixtureHomeMode(mode);const before=afv.fixtureHomeReads();q('#dayFlight [data-home-assignment-refresh]').click();
    await wait(()=>afv.fixtureHomeReads()>before&&!S.homeAssignmentBusy&&box.innerText.includes(expected),'Incorrect '+mode);
    if(mode!=='confirmed'&&/LAT880[123]|F-ATRI|Points doublés/.test(box.innerText))throw Error('Stale or fictitious assignment '+mode);
   }
   q('#dayFlight [data-gotab="planning"]').click();await wait(()=>document.getElementById('tab-planning').classList.contains('on')&&!!document.getElementById('pilotServiceTitle'),'Ma journée navigation');
   if(afv.fixtureServiceStatus().calls.some(x=>x==='fleetTake'||x==='genPick'||x?.pdf)||afv.fixtureAutoStatus().generated||afv.fixtureAutoStatus().assigned)throw Error('Home read booked or generated');
   q('[data-tab="missions"]').click();await wait(()=>!!document.getElementById('misDaily').querySelector('[data-mis]'),'Career mission lost');
   return true;
  })()`);assert.equal(cases,true);
 }
 assert.deepEqual(errors,[],'Renderer exceptions: '+errors.join(' | '));console.log('PASS home confirmed/empty/manual/pending/review/mismatch/stale/offline/foreign/access-denied, read-only, real navigation and career missions at three viewport widths');
 clearTimeout(timer);app.exit(0);
}).catch(err=>{clearTimeout(timer);console.error(err);app.exit(1);});
