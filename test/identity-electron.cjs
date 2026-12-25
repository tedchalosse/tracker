'use strict';
const {app,BrowserWindow,session}=require('electron'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
app.on('window-all-closed',()=>{});const timer=setTimeout(()=>app.exit(1),100000);
const dir=path.join(__dirname,'../ui-validation/identity');fs.mkdirSync(dir,{recursive:true});
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,cb)=>cb({cancel:true}));
 const win=new BrowserWindow({show:true,useContentSize:true,width:1485,height:894,webPreferences:{preload:path.join(__dirname,'modern-ui-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:false,backgroundThrottling:false}});
 const errors=[];win.webContents.on('console-message',(_e,l,m)=>{if(l===3&&!/ERR_BLOCKED_BY_CLIENT|Failed to load resource|Content Security Policy/.test(m))errors.push(m);});
 await win.loadFile(path.join(__dirname,'../renderer/index.html'));
 await win.webContents.executeJavaScript(`(async()=>{const f=afv.modernFixture();S.store={settings:{...f.settings,maxVoice:false},fleet:[],feedback:[],accepted:[]};S.reports=f.reports;S.career=f.c;S.infos=f.info;setSim(false);await loadCompanyFleet();await loadHangar(true);await refreshDemoAccess();afv.fixtureServiceReset();afv.fixtureAutoOfficial();afv.fixtureHangarPreview('missing');afv.fixtureHomeMode('confirmed');const day=new Date().toISOString().slice(0,10),tomorrow=new Date(Date.now()+86400000).toISOString().slice(0,10);afv.fixtureWithdrawalSetup([{id:'fixture-1',active:true,departure:'LFPG',starts_at:tomorrow+'T08:00:00Z',ends_at:tomorrow+'T20:00:00Z'}]);window.confirm=()=>true;})()`);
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
      afv.fixtureHangarPreview('missing');await loadCompanyFleet();await loadHangar(true);
      const card=()=>q('[data-hgsel="F-HLAV"]'),preview=()=>card()?.querySelector('img[data-hg-preview]');
      await wait(()=>!!preview());card().closest('details[data-hg-model]').open=true;preview().loading='eager';await wait(()=>preview()?.naturalWidth>0);
      if(!preview().src.endsWith('identity-envol-a319-f-hlav.webp')||card().querySelector('.hg-preview-source').hidden)throw Error('Aperçu local F-HLAV absent ou non identifié');
      afv.fixtureHangarPreview('broken');await loadCompanyFleet();await loadHangar(true);
      await wait(()=>!!preview());preview().loading='eager';await wait(()=>preview()?.dataset.previewLocal==='true'&&preview()?.naturalWidth>0);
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
    const scrolled=await win.webContents.executeJavaScript(`(()=>{const card=document.querySelector('[data-hgsel="F-HLAV"]');if(!card)return false;card.closest('details[data-hg-model]').open=true;card.scrollIntoView({block:'center'});return true;})()`);assert.equal(scrolled,true,'F-HLAV must survive subsequent hangar reads');
    await new Promise(r=>setTimeout(r,450));
    fs.writeFileSync(path.join(dir,'07-Hangar-F-HLAV-1485.png'),(await win.webContents.capturePage()).toPNG());
   }
   if(mode==='calendar') await win.webContents.executeJavaScript(`(()=>{document.querySelector('.identity-planning-switch [data-lat-open="service"]').click();if(document.getElementById('tab-planning').dataset.identityMode!=='service'||document.getElementById('crewRoster').open||document.querySelector('.lat-primary-nav [aria-current="page"]').textContent.trim()!=='Planning')throw Error('Retour vers Ma journée non fonctionnel');})()`);
  }
  // Actual visible routes only: the former side menu can never reopen.
  await win.webContents.executeJavaScript(`(async()=>{
    const q=s=>document.querySelector(s),id=s=>document.getElementById(s);
    const wait=async(f,label)=>{for(let i=0;i<100;i++){if(f())return;await new Promise(r=>setTimeout(r,25));}throw Error('Route inaccessible: '+label);};
    const visible=x=>!!x&&x.getClientRects().length>0&&getComputedStyle(x).visibility!=='hidden';
    const click=async(el,tab)=>{if(!visible(el))throw Error('Contrôle invisible: '+tab);el.click();await wait(()=>id('tab-'+tab).classList.contains('on'),tab);};
    const company=q('.lat-primary-nav [data-lat-open="company"]'),settings=q('.lat-primary-nav [data-lat-open="reglages"]');
    if(q('nav.side')||id('identityMenu')||id('identityDrawerShade')||visible(id('side'))||!id('side').inert)throw Error('Ancien menu toujours accessible');
    for(const entry of ['hgc','livrees','carriere','vols','succes','missions','stats','chat','operations','company-info']){
      await click(company,'hgc');
      await click(q('#tab-hgc .identity-company-nav [data-lat-open="'+entry+'"]'),entry==='company-info'?'infos':entry);
    }
    await click(settings,'reglages');
    if(!visible(id('pName'))||!id('pName').textContent.includes('Pilote test local')||!visible(id('btnWall'))||!visible(id('btnGoFly')))throw Error('Profil, fond ou démarrage perdu');
    id('btnWall').click();if(id('wallModal').hidden)throw Error('Fond écran inaccessible');id('btnWallOk').click();if(!id('wallModal').hidden)throw Error('Fond écran ne ferme pas');
    for(const tab of ['sons','maj','avis','reglages']){
      const current=q('.tab.on');
      await click(current.querySelector('.identity-settings-nav [data-lat-open="'+tab+'"]'),tab);
      if(q('.lat-primary-nav [data-lat-open="reglages"]').getAttribute('aria-current')!=='page')throw Error('Réglages non sélectionnés');
    }
    id('identitySearchOpen').click();
    if(!id('identitySearch').open||document.activeElement!==id('navSearch'))throw Error('Recherche inaccessible');
    id('navSearch').value='hangar';id('navSearch').dispatchEvent(new Event('input',{bubbles:true}));
    if(!q('#identitySearchResults [data-lat-open="hgc"]'))throw Error('Hangar absent de recherche');
    id('navSearch').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
    await wait(()=>id('tab-hgc').classList.contains('on')&&!id('identitySearch').open,'Recherche Entrée');
    document.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true,bubbles:true,cancelable:true}));
    if(!id('identitySearch').open||visible(id('side')))throw Error('Ctrl K rouvre menu hérité');
    id('navSearch').value='sans résultat zz';id('navSearch').dispatchEvent(new Event('input',{bubbles:true}));
    if(id('identitySearchEmpty').hidden||id('identitySearchResults').children.length)throw Error('Recherche vide trompeuse');
    id('identitySearchClose').click();if(id('identitySearch').open)throw Error('Recherche ne ferme pas');
    await click(q('.lat-primary-nav [data-lat-open="dispatch"]'),'vol');
    if(!visible(id('btnStart'))||!visible(id('btnGoFly'))||!id('btnBriefing'))throw Error('Suivi et briefing perdus');
    // Offline fixture: the same existing flight action sets an explicit wait, cancellable without tracking.
    id('btnGoFly').click();await wait(()=>!!S.waitStart,'Démarrage hors ligne');
    const cancel=q('[data-waitcancel]');if(!visible(cancel))throw Error('Annulation du démarrage inaccessible');cancel.click();
    if(S.waitStart||S.flight)throw Error('Démarrage hors ligne non annulé');
    const calls=afv.fixtureServiceStatus(),a=afv.fixtureAutoStatus();
    if(calls.calls.some(x=>x==='fleetTake'||x==='genPick'||x?.pdf)||a.generated||a.assigned||afv.fixtureAssignmentCalls().some(x=>['calendar','late-confirm','roster-publish','withdraw'].includes(x?.action)))throw Error('Une navigation a modifié un dossier');
    const main=q('.app .content').getBoundingClientRect(),top=q('.lat-topbar').getBoundingClientRect();
    if(main.left<-1||main.right>innerWidth+2||top.right>innerWidth+2||top.bottom>=innerHeight)throw Error('Rubriques débordent');
  })()`);
  if(w===1485||w===700){await win.webContents.executeJavaScript("document.querySelector('.lat-primary-nav [data-lat-open=reglages]').click()");await new Promise(r=>setTimeout(r,250));fs.writeFileSync(path.join(dir,'08-Reglages-'+w+'.png'),(await win.webContents.capturePage()).toPNG());}

 }
 assert.deepEqual(errors,[],'Renderer errors '+errors.join(' | '));console.log('PASS new home and five operational views, single top navigation, settings, direct company routes, contextual search and calendar, no actions or fictitious ACARS data; screenshots at three sizes');clearTimeout(timer);app.exit(0);
}).catch(e=>{console.error(e);clearTimeout(timer);app.exit(1);});
