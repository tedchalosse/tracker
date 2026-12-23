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
  document.getElementById('ver').textContent='${baseline?'1.2.2-test.15':'1.2.2-test.17'}';
  setSim(false);renderSettings();renderFb();renderPhases(null);
  S.voice=await afv.voiceStatus();S.localVoice=await afv.voiceLocalStatus();renderVoice();renderLocalVoice();renderMaxVoiceHint();
  await refreshCareer(f.c);await loadLive();await loadAchievements();await chatLoad();await loadCompanyFleet();await loadHangar(true);await loadLiveries(false);await loadUa();UPD=await afv.getUpdate();renderUpdate();await renderChangelog();
  renderTelem({alt:28000,ias:281,gs:420,vs:0,hdg:185,windDir:270,windKt:25});
 })()`);
 return {win,errors};
}
async function go(win,tab){
 const ret=await win.webContents.executeJavaScript(`(async()=>{
 const b=document.querySelector('.nav[data-tab="${tab}"]');if(!b)throw Error('Missing nav ${tab}');
 b.click();await new Promise(r=>setTimeout(r,160));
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
  await go(win,'vols');
  for(const [label,callsign] of [['recent','LAT5486'],['ancien','LAT5555']]){
   const modal=await win.webContents.executeJavaScript(`(async()=>{const id=x=>document.getElementById(x),row=[...id('reports').querySelectorAll('tbody tr')].find(x=>x.textContent.includes('${callsign}'));if(!row)throw Error('Rapport fixture manquant');row.querySelector('[data-debrief-row]').click();await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const box=id('reportModal').querySelector('.modal-box'),body=id('reportBody'),b=box.getBoundingClientRect(),close=id('btnCloseReport').getBoundingClientRect(),fb=id('btnReportFb').getBoundingClientRect(),font=parseFloat(getComputedStyle(body.querySelector('.rep .v')).fontSize);return {shown:!id('reportModal').hidden,content:body.textContent.includes('${callsign}'),recent:body.textContent.includes('Bilan et conseils par phase de vol')&&body.textContent.includes('Toucher des roues')&&body.textContent.includes('Escale de rotation'),old:body.textContent.includes('ancien rapport'),width:b.width,viewport:innerWidth,height:b.height,screenHeight:innerHeight,font,scroll:body.scrollWidth<=body.clientWidth+2&&body.scrollTop===0,scrollable:body.scrollHeight>body.clientHeight,close:close.bottom<=innerHeight+1&&close.width>0,feedback:fb.bottom<=innerHeight+1&&fb.width>0}})()`);
   assert.ok(modal.shown&&modal.content&&modal.scroll&&modal.close&&modal.feedback&&modal.font>=17&&modal.width>=Math.min(w-42,800)&&modal.width<=w&&modal.height<=h,JSON.stringify(modal));
   assert.ok(label==='recent'?modal.recent&&modal.scrollable:modal.old,JSON.stringify(modal));
   await screenshot(win,'apres-'+w+'-rapport-'+label);
   if(label==='recent'){const scrolled=await win.webContents.executeJavaScript(`(()=>{const b=document.getElementById('reportBody');b.scrollTop=b.scrollHeight;return b.scrollTop>0&&document.getElementById('btnCloseReport').getBoundingClientRect().bottom<=innerHeight})()`);assert.equal(scrolled,true);await win.webContents.executeJavaScript(`document.getElementById('btnCloseReport').click()`);}
   else{await win.webContents.executeJavaScript(`document.getElementById('btnReportFb').click()`);assert.equal(await win.webContents.executeJavaScript(`document.getElementById('tab-avis').classList.contains('on')&&document.getElementById('reportModal').hidden`),true);}
   await go(win,'vols');
  }
  await go(win,'operations');
  const op=await win.webContents.executeJavaScript(`(()=>{const id=x=>document.getElementById(x),summary=id('opsSummary');const card=id('tab-operations');return {source:id('opsMeta').textContent.includes('Z'),summary:summary.textContent.includes('Avions disponibles'),fleet:!!card.querySelector('#opsFleet table.ops-board'),live:!!card.querySelector('#opsLive table.ops-board'),rotations:!!id('opsRotations').textContent,scoped:card.querySelector('.body').scrollWidth<=card.querySelector('.body').clientWidth+2,nav:[...document.querySelectorAll('.nscroll .nsec')].map(e=>e.textContent).join('|')}})()`);assert.ok(op.source&&op.summary&&op.fleet&&op.live&&op.rotations&&op.scoped,JSON.stringify(op));assert.equal(op.nav,'Opérations|Espace pilote|Flotte|Rapports|Communauté|Paramètres');await screenshot(win,'apres-'+w+'-exploitation');
  await go(win,'infos');await win.webContents.executeJavaScript(`document.getElementById('tab-infos').querySelector('.home-body').scrollTop=0`);await screenshot(win,'apres-'+w+'-brief-exploitation');
  await go(win,'vol');
  const prep=await win.webContents.executeJavaScript(`(()=>{const rail=document.getElementById('pilotPrepRail'),btn=document.querySelector('#prep .pilot-prep [data-gotab="planning"]');if(!rail||!btn||!rail.textContent.includes('Non connecté'))throw Error('Préparation dispatch non confirmée');btn.click();return document.getElementById('tab-planning').classList.contains('on')})()`);assert.equal(prep,true);await go(win,'vol');await screenshot(win,'apres-'+w+'-espace-pilote');
  await go(win,'hgc');
  const fleet=await win.webContents.executeJavaScript(`(()=>{const q=s=>document.querySelector(s),f=document.getElementById('hgFleet');q('[data-hgf="unknown"]').click();if(!f.textContent.includes('F-TEST')||f.querySelector('[data-hgtake]'))throw Error('Filtre état inconnu');q('[data-hgf="tous"]').click();const pos=f.querySelector('.hg-loc');if(!pos||getComputedStyle(pos).backgroundColor!=='rgb(25, 56, 81)'||getComputedStyle(pos.querySelector('b')).color!=='rgb(255, 255, 255)')throw Error('Contraste position flotte');return f.textContent.includes('F-HLAT')&&f.textContent.includes('F-MNT')})()`);assert.equal(fleet,true);await screenshot(win,'apres-'+w+'-flotte');
  await go(win,'vols');
  const book=await win.webContents.executeJavaScript(`(()=>{const c=document.querySelector('.personal-carnet');if(!c||!c.textContent.includes('F-HLAT')||!c.textContent.includes('F-ATRI'))throw Error('Carnet avion');const h=[...c.querySelectorAll('details')].find(x=>x.querySelector('summary')?.textContent.includes('F-HLAT'));if(!h)throw Error('Historique avion absent');h.querySelector('summary').click();if(!h.open||!h.textContent.includes('LAT5486'))throw Error('Historique inaccessible');c.scrollIntoView({block:'start'});return !document.querySelector('.personal-discovery')})()`);assert.equal(book,true);await screenshot(win,'apres-'+w+'-carnet-flotte');
  const interaction=await win.webContents.executeJavaScript(`(async()=>{
   const q=s=>document.querySelector(s),id=s=>document.getElementById(s),tick=()=>new Promise(r=>setTimeout(r,150)),input=(el,v,kind='input')=>{el.value=v;el.dispatchEvent(new Event(kind,{bubbles:true}));};
   q('[data-tab="infos"]').click();await tick();
   if(getComputedStyle(id('infoNextT').closest('.card')).display!=='none'||getComputedStyle(id('metar').closest('.card')).display!=='none')throw Error('Bloc accueil caché réintroduit');
   id('liveMapToggle').click();if(id('liveMapToggle').getAttribute('aria-expanded')!=='true')throw Error('Carte compacte');id('liveMapToggle').click();
   q('[data-gotab="planning"]').click();await tick();
   q('#tab-planning .planning-more summary').click();if(!q('#tab-planning .planning-more').open)throw Error('Filtres planning');q('#tab-planning .planning-more summary').click();q('[data-genmode="vol"]').click();await tick();input(id('genAircraftSearch'),'A350');if(!id('genAircraftCount').textContent.includes('Sélection actuelle'))throw Error('Recherche avion');input(id('genAircraftSearch'),'');
   input(id('genDuration'),'90','change');q('[data-genmode="jour"]').click();await tick();if(!id('genDuration').disabled)throw Error('Filtre limité aux vols seuls');
   q('[data-tab="vols"]').click();await tick();input(id('reportSearch'),'LFQQ A320');await tick();
   let rows=[...id('reports').querySelectorAll('tbody tr')].filter(x=>!x.hidden);if(rows.length!==1||!rows[0].textContent.includes('LAT5486'))throw Error('Recherche carnet');
   rows[0].querySelector('[data-debrief-row]').click();if(id('reportModal').hidden||!id('reportBody').textContent.includes('LAT5486'))throw Error('Débriefing incorrect');id('btnCloseReport').click();id('reportSearchClear').click();input(id('reportScope'),'late','change');if([...id('reports').querySelectorAll('tbody tr')].some(x=>!x.hidden))throw Error('Filtre retards');id('reportSearchClear').click();if(id('reportScope').value!=='all')throw Error('Réinitialisation du carnet');
   q('[data-tab="hgc"]').click();await tick();input(id('hgSearch'),'F-HLAT');if(id('hgFleet').querySelectorAll('[data-hgsel]').length!==1||!id('hgFleet').textContent.includes('F-HLAT'))throw Error('Hangar recherche');
   input(id('hgSearch'),'F-TEST');if(!id('hgFleet').textContent.includes('Données incomplètes')||id('hgFleet').querySelector('[data-hgtake]'))throw Error('Hangar état inconnu');input(id('hgSearch'),'');
   q('[data-tab="succes"]').click();await tick();q('[data-achstate="done"]').click();if(q('[data-achstate="done"]').getAttribute('aria-pressed')!=='true')throw Error('Filtre succès');q('[data-achstate="near"]').click();if(q('[data-achstate="near"]').getAttribute('aria-pressed')!=='true')throw Error('Succès à portée');q('[data-achstate="all"]').click();
   q('[data-tab="missions"]').click();await tick();q('#misFilters [data-filter="accepted"]').click();if(!id('misList').textContent.includes('Vol test Lille'))throw Error('Missions filtrées');
   q('[data-tab="reglages"]').click();await tick();q('[data-setting-jump="settings-voice"]').click();if(document.activeElement.id!=='settings-voice'||!id('localVoiceCard').textContent.includes('Voix locales installées'))throw Error('Réglages voix');
   q('[data-tab="sons"]').click();await tick();q('[data-modern-tab="reglages"]').click();if(!id('tab-reglages').classList.contains('on'))throw Error('Annonces accès voix');
   id('btnSide').click();await tick();if(!id('side').classList.contains('mini'))throw Error('Menu compact');q('.tools [data-tab="maj"]').click();if(!id('tab-maj').classList.contains('on'))throw Error('Menu compact Mises à jour');id('btnSide').click();
   input(id('navSearch'),'carrière');id('navSearch').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));if(!id('tab-carriere').classList.contains('on'))throw Error('Recherche navigation');
   return true;
  })()`);assert.equal(interaction,true);
 }
 assert.deepEqual(errors,[],'Exceptions renderer : '+errors.join(' | '));
 fs.writeFileSync(path.join(out,'PASS.txt'),'48 navigations + interactions et captures Electron valides\n');
 console.log('Electron navigation, filtres, débriefing et voix : OK; captures avant/après; environnement fixture sans réseau.');
 win.destroy();clearTimeout(timer);app.exit(0);
}).catch(err=>{clearTimeout(timer);console.error(err);app.exit(1)});
