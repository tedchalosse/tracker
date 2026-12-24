'use strict';
const {app,BrowserWindow,session}=require('electron'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
app.on('window-all-closed',()=>{});const timer=setTimeout(()=>app.exit(1),100000);
const dir=path.join(__dirname,'../ui-validation/identity');fs.mkdirSync(dir,{recursive:true});
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,cb)=>cb({cancel:true}));
 const win=new BrowserWindow({show:true,useContentSize:true,width:1485,height:894,webPreferences:{preload:path.join(__dirname,'modern-ui-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:false,backgroundThrottling:false}});
 const errors=[];win.webContents.on('console-message',(_e,l,m)=>{if(l===3&&!/ERR_BLOCKED_BY_CLIENT|Failed to load resource|Content Security Policy/.test(m))errors.push(m);});
 await win.loadFile(path.join(__dirname,'../renderer/index.html'));
 await win.webContents.executeJavaScript(`(async()=>{const f=afv.modernFixture();S.store={settings:{...f.settings,maxVoice:false},fleet:[],feedback:[],accepted:[]};S.reports=f.reports;S.career=f.c;S.infos=f.info;setSim(false);await loadCompanyFleet();await loadHangar(true);await refreshDemoAccess();afv.fixtureServiceReset();afv.fixtureAutoOfficial();afv.fixtureHomeMode('confirmed');const day=new Date().toISOString().slice(0,10),tomorrow=new Date(Date.now()+86400000).toISOString().slice(0,10);afv.fixtureWithdrawalSetup([{id:'fixture-1',active:true,departure:'LFPG',starts_at:tomorrow+'T08:00:00Z',ends_at:tomorrow+'T20:00:00Z'}]);window.confirm=()=>true;})()`);
 for(const [w,h] of [[1485,894],[1000,700],[700,620]]){
  win.setContentSize(w,h);
  for(const [mode,tab,name] of [['infos','infos','01-Accueil'],['service','planning','02-Service'],['calendar','planning','03-Planning'],['dispatch','vol','04-Dispatch'],['acars','vol','05-ACARS'],['company','hgc','06-Compagnie']]){
   console.log('Checking '+mode+' at '+w);const check=await win.webContents.executeJavaScript(`(async()=>{try{
    const wait=async(f)=>{for(let i=0;i<160;i++){if(f())return;await new Promise(r=>setTimeout(r,25));}throw Error('Vue non chargée: '+${JSON.stringify(mode)});};
    const q=s=>document.querySelector(s),id=s=>document.getElementById(s),mode=${JSON.stringify(mode)},tab=${JSON.stringify(tab)};
    const tabs=[...document.querySelectorAll('.lat-primary-nav button')];
    if(tabs.filter(b=>b.textContent.trim()==='Planning').length!==1||tabs.some(b=>b.textContent.trim()==='Service')||tabs.some(b=>b.dataset.latOpen==='calendar'))throw Error('Onglets Service et Planning non fusionnés');
    const mainMode=mode==='calendar'?'service':mode;
    const control=mode==='calendar'?q('.identity-planning-switch [data-lat-open="calendar"]'):q('.lat-primary-nav [data-lat-open="'+mode+'"]');
    control.click();
    await wait(()=>id('tab-'+tab).classList.contains('on')&&q('.lat-primary-nav [data-lat-open="'+mainMode+'"]').getAttribute('aria-current')==='page');
    if(mode==='infos'){
      await wait(()=>id('dayFlight').textContent.includes('LAT8802')&&q('.home-hero-image img').naturalWidth>0&&q('#dayFlight .identity-flight-art img')?.naturalWidth>0&&id('homeWelcome').textContent.includes('Pilote test local'));
      if(!q('.home-shortcuts img')||q('#dayFlight .identity-flight-art img')?.naturalWidth===0)throw Error('Flotte visuelle non chargée');
      if(!id('liveCard')||!id('homeEventsPanel'))throw Error('Réseau ou événements perdus');
    }
    if(mode==='service'){await wait(()=>id('pilotService').innerText.includes('LAT8201'));if(!q('[data-service-assigned]')||q('.identity-planning-switch [data-lat-open="service"]').getAttribute('aria-pressed')!=='true')throw Error('Ma journée ou préparation perdue');}
    if(mode==='calendar'){
      await wait(()=>!id('crewRoster').hidden&&id('crewRoster').open&&document.querySelectorAll('[data-roster-day]').length===14&&id('rosterRegistered')?.textContent.includes('08:00Z'));
      if(!id('rosterRegistered')||!q('[data-roster="declare"]')||!q('[data-roster="late-preview"]')||!id('serviceAvailability')||q('.identity-planning-switch [data-lat-open="calendar"]').getAttribute('aria-pressed')!=='true'||!id('identityPlanningTitle').textContent.includes('Mon calendrier'))throw Error('Disponibilités/continuité perdues');
    }
    if(mode==='dispatch'&&(!id('btnSimbrief')||!id('btnStart')||id('prep').hidden||getComputedStyle(id('prep').querySelector('.cards2')).display==='none'))throw Error('Préparation non disponible');
    if(mode==='acars'&&(id('identityAcarsStandby').hidden||!id('live').hidden||id('flightDataStatus').dataset.state==='live'||getComputedStyle(id('prep').querySelector('.cards2')).display!=='none'))throw Error('Fausse télémétrie');
    if(mode==='company'){
      await wait(()=>!!q('#tab-hgc .identity-company-nav')&&id('hgFleet').children.length>0);
      for(const entry of ['hgc','livrees','carriere','vols','succes','missions','stats','chat','operations','company-info'])if(!q('#tab-hgc .identity-company-nav [data-lat-open="'+entry+'"]'))throw Error('Outil compagnie absent: '+entry);
      // Isolated fixture only: check exact F-HLAV/A319 fallback when there
      // is no cover and when a configured image fails. Never write hangar.
      await loadHangar(true);
      if(!S.hg.fleet.some(a=>a.reg==='F-HLAV'))S.hg.fleet.push({reg:'F-HLAV',type:'A319',active:true,condition:100,location:'LFPG',minutes:0,cycles:0,since_check:0,pending_maint:0,pending_hard:false});
      buildCompany();const card=()=>q('[data-hgsel="F-HLAV"]'),preview=()=>card()?.querySelector('img[data-hg-preview]');
      S.plan2.company.find(c=>c.reg==='F-HLAV').image='';renderHangar();preview().loading='eager';await wait(()=>preview()?.naturalWidth>0);
      if(!preview().src.endsWith('identity-envol-a319-f-hlav.webp')||card().querySelector('.hg-preview-source').hidden)throw Error('Aperçu local F-HLAV absent ou non identifié');
      S.plan2.company.find(c=>c.reg==='F-HLAV').image='assets/fixture-image-inexistante.webp';
      renderHangar();preview().loading='eager';await wait(()=>preview()?.dataset.previewLocal==='true'&&preview()?.naturalWidth>0);
      if(!preview().src.endsWith('identity-envol-a319-f-hlav.webp'))throw Error('Aperçu de secours F-HLAV incorrect');
    }
    const pane=id('tab-'+tab),body=[...pane.children].find(x=>x.classList.contains('body')&&!x.hidden);if(body)body.scrollTop=0;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    const main=q('.app .content').getBoundingClientRect(),top=q('.lat-topbar').getBoundingClientRect();
    return {width:innerWidth,mainWidth:main.width,ok:main.left>=-1&&main.right<=innerWidth+2&&top.right<=innerWidth+2&&top.bottom<innerHeight&&main.height>0};
   }catch(e){return {ok:false,mode:${JSON.stringify(mode)},error:String(e?.stack||e),roster:{hidden:document.getElementById('crewRoster').hidden,open:document.getElementById('crewRoster').open,count:document.querySelectorAll('[data-roster-day]').length,registered:document.getElementById('rosterRegistered')?.textContent},active:document.querySelector('.lat-primary-nav [aria-current="page"]')?.textContent};}})()`);
   assert.ok(check.ok,JSON.stringify(check));
   await new Promise(r=>setTimeout(r,450));
   const painted=await win.webContents.executeJavaScript(`document.querySelector('.tab.on')?.id`);assert.equal(painted,'tab-'+tab);
   if(w===1485||mode==='infos'||mode==='calendar') fs.writeFileSync(path.join(dir,name+'-'+w+'.png'),(await win.webContents.capturePage()).toPNG());
   if(w===1485&&mode==='company'){
    await win.webContents.executeJavaScript(`document.querySelector('[data-hgsel="F-HLAV"]').scrollIntoView({block:'center'})`);
    await new Promise(r=>setTimeout(r,450));
    fs.writeFileSync(path.join(dir,'07-Hangar-F-HLAV-1485.png'),(await win.webContents.capturePage()).toPNG());
   }
   if(mode==='calendar') await win.webContents.executeJavaScript(`(()=>{document.querySelector('.identity-planning-switch [data-lat-open="service"]').click();if(document.getElementById('tab-planning').dataset.identityMode!=='service'||document.getElementById('crewRoster').open||document.querySelector('.lat-primary-nav [aria-current="page"]').textContent.trim()!=='Planning')throw Error('Retour vers Ma journée non fonctionnel');})()`);
  }
  await win.webContents.executeJavaScript(`(async()=>{const m=document.getElementById('identityMenu');m.click();if(m.getAttribute('aria-expanded')!=='true'||getComputedStyle(document.getElementById('side')).display==='none')throw Error('Menu complet inaccessible');const b=document.querySelector('#side [data-tab="maj"]');b.click();if(!document.getElementById('tab-maj').classList.contains('on')||m.getAttribute('aria-expanded')!=='false')throw Error('Menu ne navigate pas');const s=afv.fixtureServiceStatus(),a=afv.fixtureAutoStatus();if(s.calls.some(x=>x==='fleetTake'||x==='genPick'||x?.pdf)||a.generated||a.assigned||afv.fixtureAssignmentCalls().some(x=>['calendar','late-confirm','roster-publish','withdraw'].includes(x?.action)))throw Error('Une navigation a modifié un dossier');})()`);
 }
 assert.deepEqual(errors,[],'Renderer errors '+errors.join(' | '));console.log('PASS new home and five operational views, legacy menu and calendar, no actions or fictitious ACARS data; screenshots at three sizes');clearTimeout(timer);app.exit(0);
}).catch(e=>{console.error(e);clearTimeout(timer);app.exit(1);});
