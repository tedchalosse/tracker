'use strict';
const {app,BrowserWindow,session}=require('electron'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const out=path.join(__dirname,'../ui-validation');fs.mkdirSync(out,{recursive:true});
app.on('window-all-closed',()=>{});
const all=['infos','operations','planning','vol','vols','carriere','succes','missions','hgc','livrees','stats','chat','sons','avis','maj','reglages'];
const pause=ms=>new Promise(r=>setTimeout(r,ms)),timer=setTimeout(()=>{console.error('UI test timeout');app.exit(1)},150000);
async function screenshot(win,name){await pause(120);await win.webContents.executeJavaScript('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');const img=await win.webContents.capturePage();const sz=img.getSize();assert.ok(sz.width>=600&&sz.height>=500,'capture '+name+' '+JSON.stringify(sz));const data=img.toPNG();assert.ok(data.length>10000,'capture vide '+name);fs.writeFileSync(path.join(out,name+'.png'),data);}
async function open(file,baseline=false){
 const win=new BrowserWindow({show:false,useContentSize:true,width:1485,height:894,webPreferences:{preload:path.join(__dirname,'modern-ui-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:false,backgroundThrottling:false}});
 const errors=[];win.webContents.on('console-message',(_event,level,message,line,source)=>{if(level===3&&!/ERR_BLOCKED_BY_CLIENT|Failed to load resource|Content Security Policy/.test(message))errors.push(source+':'+line+' '+message);});
 await win.loadFile(file);await win.webContents.executeJavaScript(`(async()=>{
  const f=afv.modernFixture();S.store={settings:f.settings,fleet:[],feedback:[],accepted:[]};S.reports=f.reports;S.infos=f.info;S.career=f.c;
  document.getElementById('ver').textContent='${baseline?'1.2.2-test.13':'1.2.2-test.14'}';
  setSim(false);renderSettings();renderFb();renderPhases(null);
  S.voice=await afv.voiceStatus();S.localVoice=await afv.voiceLocalStatus();renderVoice();renderLocalVoice();renderMaxVoiceHint();
  await refreshCareer(f.c);await loadLive();await loadAchievements();await chatLoad();await loadCompanyFleet();await loadHangar(true);await loadLiveries(false);await loadUa();UPD=await afv.getUpdate();renderUpdate();await renderChangelog();
  renderTelem({alt:28000,ias:281,gs:420,vs:0,hdg:185,windDir:270,windKt:25});
 })()`);
 return {win,errors};
}
async function go(win,tab){
 const ret=await win.webContents.executeJavaScript(`(async()=>{
 const b=document.querySelector('.nscroll .nav[data-tab="${tab}"]');if(!b)throw Error('Missing nav ${tab}');
 const g=b.closest('.nav-group'),t=g?.querySelector('.nav-group-toggle');
 if(t&&t.getAttribute('aria-expanded')!=='true')t.click();
 if(g&&g.querySelector('.nav-children').hidden)throw Error('Groupe inaccessible ${tab}');
 b.click();await new Promise(r=>setTimeout(r,160));
 if(g&&(t.getAttribute('aria-expanded')!=='true'||!g.classList.contains('group-current')||b.getAttribute('aria-current')!=='page'))throw Error('Groupe actif incorrect ${tab}');
 if(g&&document.querySelectorAll('.nav-group-toggle[aria-expanded="true"]').length!==1)throw Error('Plusieurs groupes ouverts');
 if(innerHeight>=850&&document.querySelector('.nscroll').scrollHeight>document.querySelector('.nscroll').clientHeight+2)throw Error('Menu défilant desktop ${tab}');
 if([...document.querySelectorAll('.group-label')].some(l=>l.getBoundingClientRect().width>0&&l.scrollWidth>l.clientWidth+2))throw Error('Libellé de groupe tronqué ${tab}');
 const panel=document.getElementById('tab-${tab}');const body=panel.querySelector(':scope > .body');if(body)body.scrollTop=0;
 const lab=panel.querySelector(':scope > .top h1');const r=lab?.getBoundingClientRect();
 return {on:panel.classList.contains('on'),active:document.querySelectorAll('.tab.on').length,header:lab?.textContent,truncated:r? r.right>innerWidth+2:false,visible:!!(r&&r.width>0&&r.height>0),size:[innerWidth,innerHeight],pages:panel.querySelectorAll('.fit-pager:not([data-fit-off])').length}
 })()`);
 assert.equal(ret.on,true,tab); assert.equal(ret.active,1,tab);assert.equal(ret.visible,true,tab);assert.equal(ret.truncated,false,tab);assert.equal(ret.pages,0,tab);
 return ret;
}
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_details,callback)=>callback({cancel:true}));
 const baseline=process.env.TRACKER_BASELINE;
 if(baseline){const {win}=await open(path.resolve(baseline,'renderer','index.html'),true);for(const tab of ['infos','planning','vols','hgc','reglages']){await go(win,tab);await screenshot(win,'avant-1485-'+tab)}win.destroy();}
 const {win,errors}=await open(path.join(__dirname,'../renderer/index.html'));
 await win.webContents.executeJavaScript(`(async()=>{S.store.settings.maxOverlay=false;await resumeFlight({mode:'sim',aircraft:'F-HLAT',phase:4,paused:true});renderTelem({alt:28000,ias:281,gs:420,vs:0,hdg:185,windDir:270,windKt:25});})()`);await go(win,'vol');
 const active=await win.webContents.executeJavaScript(`!document.getElementById('live').hidden&&document.getElementById('telem').textContent.includes('FL280')&&document.getElementById('flightDataStatus').dataset.state==='paused'`);assert.equal(active,true,'active telemetry');await screenshot(win,'apres-1485-vol-suivi');
 await win.webContents.executeJavaScript(`resetFlightUi({completed:true})`);
 for(const [w,h] of [[1485,894],[1000,700],[700,620]]){
  win.setContentSize(w,h);await pause(150);
  if(w!==1485){await win.webContents.executeJavaScript(`(async()=>{await resumeFlight({mode:'sim',aircraft:'F-HLAT',phase:4,paused:true});renderTelem({alt:28000,ias:281,gs:420,vs:0,hdg:185,windDir:270,windKt:25});})()`);await go(win,'vol');await screenshot(win,'apres-'+w+'-vol-suivi');await win.webContents.executeJavaScript(`resetFlightUi({completed:true})`);}
  for(const tab of all){const ret=await go(win,tab);console.log(w+'x'+h+' '+tab+' actual='+ret.size.join('x')+' header='+ret.header);if(tab==='planning'&&w===1485){const fit=await win.webContents.executeJavaScript(`(()=>{const b=document.querySelector('[data-gentake]'),c=document.querySelector('#tab-planning .planning-controls'),p=document.querySelector('#tab-planning .planning-program');return {reserveBottom:b?.getBoundingClientRect().bottom,viewport:innerHeight,controlsHeight:c.getBoundingClientRect().height,programVisible:!!(p.getBoundingClientRect().height)}})()`);console.log('Planning compact geometry',JSON.stringify(fit));assert.ok(fit.programVisible&&fit.controlsHeight<200&&fit.reserveBottom<=fit.viewport+2,'Départ et réservation visibles : '+JSON.stringify(fit));} if(w===1485||['infos','planning','vol','vols','hgc','reglages','chat'].includes(tab))await screenshot(win,'apres-'+w+'-'+tab);}
  await go(win,'infos');
  await win.webContents.executeJavaScript(`document.querySelector('[data-nav-group="vol"] .nav-group-toggle').focus()`);
  win.webContents.sendInputEvent({type:'keyDown',keyCode:'Space'});win.webContents.sendInputEvent({type:'keyUp',keyCode:'Space'});await pause(100);
  assert.equal(await win.webContents.executeJavaScript(`document.querySelector('[data-nav-group="vol"] .nav-group-toggle').getAttribute('aria-expanded')`),'true','Ouverture clavier groupe');
  await win.webContents.executeJavaScript(`document.querySelector('[data-nav-group="vol"] .nav-group-toggle').focus()`);
  win.webContents.sendInputEvent({type:'keyDown',keyCode:'Space'});win.webContents.sendInputEvent({type:'keyUp',keyCode:'Space'});await pause(100);
  assert.equal(await win.webContents.executeJavaScript(`document.querySelector('[data-nav-group="vol"] .nav-group-toggle').getAttribute('aria-expanded')`),'false','Fermeture clavier groupe');
  const interaction=await win.webContents.executeJavaScript(`(async()=>{
   const q=s=>document.querySelector(s),id=s=>document.getElementById(s),tick=()=>new Promise(r=>setTimeout(r,150)),input=(el,v,kind='input')=>{el.value=v;el.dispatchEvent(new Event(kind,{bubbles:true}));};
   const openNav=async tab=>{const b=q('.nscroll [data-tab="'+tab+'"]'),g=b?.closest('.nav-group'),t=g?.querySelector('.nav-group-toggle');if(t&&t.getAttribute('aria-expanded')!=='true')t.click();if(!b||!b.getBoundingClientRect().height)throw Error('Rubrique masquée '+tab);b.click();await tick();};
   await openNav('infos');
   if(document.querySelectorAll('.nav-group-toggle[aria-expanded="true"]').length!==0||!id('navBrief').disabled)throw Error('Accueil ou briefing sans plan');
   if(q('[data-nav-group="progression"] .group-badge').hidden||q('[data-nav-group="company"] .group-badge').hidden)throw Error('Indicateurs groupes fermés');
   const group=q('[data-nav-group="progression"] .nav-group-toggle');group.click();if(group.getAttribute('aria-expanded')!=='true'||!q('[data-nav-group="progression"] .group-badge').hidden||id('chipAch').hidden)throw Error('Indicateurs de progression ouverts');
   group.click();if(group.getAttribute('aria-expanded')!=='false'||q('[data-nav-group="progression"] .group-badge').hidden)throw Error('Indicateur fermé');

   await openNav('infos');
   if(getComputedStyle(id('infoNextT').closest('.card')).display!=='none'||getComputedStyle(id('metar').closest('.card')).display!=='none')throw Error('Bloc accueil caché réintroduit');
   id('liveMapToggle').click();if(id('liveMapToggle').getAttribute('aria-expanded')!=='true')throw Error('Carte compacte');id('liveMapToggle').click();
   q('[data-gotab="planning"]').click();await tick();if(q('[data-nav-group="vol"] .nav-group-toggle').getAttribute('aria-expanded')!=='true')throw Error('Raccourci groupe');
   q('#tab-planning .planning-more summary').click();if(!q('#tab-planning .planning-more').open)throw Error('Filtres planning');q('#tab-planning .planning-more summary').click();q('[data-genmode="vol"]').click();await tick();input(id('genAircraftSearch'),'A350');if(!id('genAircraftCount').textContent.includes('Sélection actuelle'))throw Error('Recherche avion');input(id('genAircraftSearch'),'');
   input(id('genDuration'),'90','change');q('[data-genmode="jour"]').click();await tick();if(!id('genDuration').disabled)throw Error('Filtre limité aux vols seuls');
   await openNav('vols');input(id('reportSearch'),'LFQQ A320');await tick();
   let rows=[...id('reports').querySelectorAll('tbody tr')].filter(x=>!x.hidden);if(rows.length!==1||!rows[0].textContent.includes('LAT5486'))throw Error('Recherche carnet');
   rows[0].querySelector('[data-debrief-row]').click();if(id('reportModal').hidden||!id('reportBody').textContent.includes('LAT5486'))throw Error('Débriefing incorrect');id('btnCloseReport').click();id('reportSearchClear').click();input(id('reportScope'),'late','change');if([...id('reports').querySelectorAll('tbody tr')].some(x=>!x.hidden))throw Error('Filtre retards');id('reportSearchClear').click();if(id('reportScope').value!=='all')throw Error('Réinitialisation du carnet');
   await openNav('hgc');input(id('hgSearch'),'F-HLAT');if(id('hgFleet').querySelectorAll('[data-hgsel]').length!==1||!id('hgFleet').textContent.includes('F-HLAT'))throw Error('Hangar recherche');
   input(id('hgSearch'),'F-TEST');if(!id('hgFleet').textContent.includes('Données incomplètes')||id('hgFleet').querySelector('[data-hgtake]'))throw Error('Hangar état inconnu');input(id('hgSearch'),'');
   await openNav('succes');q('[data-achstate="done"]').click();if(q('[data-achstate="done"]').getAttribute('aria-pressed')!=='true')throw Error('Filtre succès');q('[data-achstate="near"]').click();if(q('[data-achstate="near"]').getAttribute('aria-pressed')!=='true')throw Error('Succès à portée');q('[data-achstate="all"]').click();
   await openNav('missions');q('#misFilters [data-filter="accepted"]').click();if(!id('misList').textContent.includes('Vol test Lille'))throw Error('Missions filtrées');
   await openNav('reglages');q('[data-setting-jump="settings-voice"]').click();if(document.activeElement.id!=='settings-voice'||!id('localVoiceCard').textContent.includes('Voix locales installées'))throw Error('Réglages voix');
   await openNav('sons');q('[data-modern-tab="reglages"]').click();if(!id('tab-reglages').classList.contains('on'))throw Error('Annonces accès voix');
   id('btnSide').click();await tick();if(!id('side').classList.contains('mini')||document.querySelectorAll('.nav-group-toggle[aria-expanded="true"]').length)throw Error('Menu compact');q('.tools [data-tab="maj"]').click();if(!id('tab-maj').classList.contains('on'))throw Error('Menu compact Mises à jour');q('[data-nav-group="company"] .nav-group-toggle').click();if(id('side').classList.contains('mini')||q('[data-nav-group="company"] .nav-group-toggle').getAttribute('aria-expanded')!=='true')throw Error('Groupe depuis menu compact');
   document.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true,bubbles:true}));if(document.activeElement!==id('navSearch'))throw Error('Ctrl+K');input(id('navSearch'),'sans résultat 123');if(id('navEmpty').hidden)throw Error('Recherche vide');input(id('navSearch'),'carrière');if(q('[data-nav-group="progression"] .nav-group-toggle').getAttribute('aria-expanded')!=='true'||q('[data-nav-group="company"]').hidden!==true)throw Error('Recherche groupes');id('navSearch').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));if(!id('tab-carriere').classList.contains('on')||id('navSearch').value||q('[data-nav-group="progression"] .nav-group-toggle').getAttribute('aria-expanded')!=='true')throw Error('Recherche navigation');
   return true;
  })()`);assert.equal(interaction,true);
 }
 assert.deepEqual(errors,[],'Exceptions renderer : '+errors.join(' | '));
 fs.writeFileSync(path.join(out,'PASS.txt'),'48 navigations + groupes, clavier, recherche, badges, reprise et captures Electron valides\n');
 console.log('Electron navigation hiérarchique, clavier, badges, filtres, débriefing et voix : OK; captures avant/après; environnement fixture sans réseau.');
 win.destroy();clearTimeout(timer);app.exit(0);
}).catch(err=>{clearTimeout(timer);console.error(err);app.exit(1)});
