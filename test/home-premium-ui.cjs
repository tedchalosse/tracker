'use strict';
const {app,BrowserWindow,session}=require('electron'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
app.on('window-all-closed',()=>{});
const output=path.join(__dirname,'../ui-validation');fs.mkdirSync(output,{recursive:true});
const pause=ms=>new Promise(r=>setTimeout(r,ms)),timer=setTimeout(()=>{console.error('Timeout accueil');app.exit(1)},120000);
async function shot(win,name){await pause(150);await win.webContents.executeJavaScript('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');const img=await win.webContents.capturePage();const b=img.toPNG();assert.ok(b.length>10000);fs.writeFileSync(path.join(output,name+'.png'),b);}
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,cb)=>cb({cancel:true}));
 const win=new BrowserWindow({show:false,useContentSize:true,width:1485,height:894,webPreferences:{preload:path.join(__dirname,'modern-ui-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:false,backgroundThrottling:false}});
 const errors=[];win.webContents.on('console-message',(_e,l,m,line,source)=>{if(l===3&&!/ERR_BLOCKED_BY_CLIENT|Failed to load resource|Content Security Policy/.test(m))errors.push(source+':'+line+' '+m);});
 await win.loadFile(path.join(__dirname,'../renderer/index.html'));
 await win.webContents.executeJavaScript(`(async()=>{const f=afv.modernFixture();S.store={settings:f.settings,fleet:[],feedback:[],accepted:[]};S.reports=f.reports;S.infos=f.info;S.career=f.c;document.getElementById('ver').textContent='1.2.2-test.17';setSim(false);await refreshCareer(f.c);await loadLive();await loadAchievements();await loadCompanyFleet();await loadHangar(true);await loadUa();UPD=await afv.getUpdate();renderUpdate();await renderChangelog();await refreshHomeActivity(true);})()`);
 for(const [w,h] of [[1485,894],[1000,700],[700,620]]){
  win.setContentSize(w,h);await pause(200);
  const a=await win.webContents.executeJavaScript(`(async()=>{const id=x=>document.getElementById(x);document.querySelector('[data-tab="infos"]').click();await loadLive();const panel=id('tab-infos'),body=panel.querySelector('.home-body');body.scrollTop=0;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const brief=panel.querySelector('.ops-brief-banner'),r=brief.getBoundingClientRect();return {size:[innerWidth,innerHeight],on:panel.classList.contains('on'),hero:!!brief&&r.width>0&&!panel.querySelector('.home-hero')&&id('homeUtcDay').textContent.includes('UTC'),dir:id('infoText').textContent,mission:id('dayFlight').textContent,ops:!!panel.querySelector('[data-gotab="operations"]'),activity:[id('homeAirborne').textContent,id('homeLogged').textContent,id('homeAvailable').textContent],headline:id('homeHeadlineTitle').textContent,optionsClosed:!id('homeMapOptions').open,hiddenNext:getComputedStyle(id('infoNextT').closest('.card')).display==='none',hiddenWeather:getComputedStyle(id('metar').closest('.card')).display==='none',map:id('homeMapMode').textContent,markers:id('liveMap').querySelectorAll('[data-livesel]').length,credit:id('liveCredit').textContent,scroll:body.scrollWidth<=body.clientWidth+2,mapWidth:id('liveMap').getBoundingClientRect().width,cardWidth:id('liveCard').getBoundingClientRect().width,mapHeight:id('liveMap').getBoundingClientRect().height};})()`);
  assert.deepEqual(a.size,[w,h]);assert.ok(a.on&&a.hero&&a.ops&&a.hiddenNext&&a.hiddenWeather&&a.scroll,JSON.stringify(a));assert.match(a.dir,/fictives de validation locale/);assert.match(a.mission,/LFQQ|LFPG/);assert.deepEqual(a.activity,['1','2','2 + ?']);assert.match(a.headline,/1\.2\.2-test\.17/);assert.ok(a.optionsClosed);assert.match(a.map,/Plan nuit|Plan détaillé/);assert.equal(a.markers,1);assert.ok(a.credit);assert.ok(a.mapWidth/a.cardWidth>.85&&a.mapHeight>=275,JSON.stringify(a));
  console.log(w+'x'+h+' Accueil : '+JSON.stringify(a));await shot(win,'accueil-'+w);
  await win.webContents.executeJavaScript(`document.getElementById('liveCard').scrollIntoView({block:'start'});`);await shot(win,'carte-'+w);
  await win.webContents.executeJavaScript(`S.live.list=[];S.live.ready=true;S.live.error='';S.homeLiveAt=Date.now();renderLive();document.getElementById('liveCard').scrollIntoView({block:'start'});`);
  await shot(win,'carte-vide-'+w);
  await win.webContents.executeJavaScript(`(async()=>{await loadLive();document.getElementById('tab-infos').querySelector('.home-body').scrollTop=0;})()`);
 }
 win.setContentSize(1485,894);await pause(200);
 const checks=await win.webContents.executeJavaScript(`(async()=>{
  const id=x=>document.getElementById(x),q=s=>document.querySelector(s),wait=()=>new Promise(r=>setTimeout(r,120));
  await loadLive();setLiveView(VIEWS.europe.slice());await wait();
  const map=id('liveMap'),initial=map.querySelector('.ocean').getAttribute('fill'),grid=map.querySelector('.home-gridlines').innerHTML;
  if(initial!=='#0b1c30'||!grid.includes('vector-effect'))throw Error('Plan nuit non actif');
  const marker=map.querySelector('[data-livesel]');if(!marker||marker.getAttribute('role')!=='button')throw Error('Contact LAT réel manquant');
  q('#liveList [data-livesel="local-pilot"]').click();await wait();
  if(S.live.sel!=='local-pilot')throw Error('Sélection LAT impossible');
  q('[data-liveview="europe"]').click();await wait();const initialWidth=liveVB[2],r0=map.getBoundingClientRect();map.dispatchEvent(new WheelEvent('wheel',{deltaY:-100,clientX:r0.left+r0.width/2,clientY:r0.top+r0.height/2,bubbles:true,cancelable:true}));await wait();if(!(liveVB[2]<initialWidth))throw Error('Zoom carte large');q('[data-liveview="europe"]').click();await wait();
  id('liveMapToggle').click();await wait();if(id('liveMapToggle').getAttribute('aria-expanded')!=='true')throw Error('Agrandissement impossible');
  id('liveMapToggle').click();await wait();
  q('#homeMapOptions summary').click();if(!id('homeMapOptions').open)throw Error('Options carte non accessibles');q('[data-layer="ligne:sat"]').click();await wait();if(!S.layers.ligne.sat||id('homeMapMode').textContent!=='Satellite'||map.querySelector('.home-gridlines').innerHTML)throw Error('Satellite modifié');
  q('[data-layer="ligne:radar"]').click();await wait();if(!S.layers.ligne.radar)throw Error('Radar météo');
  q('[data-layer="ligne:radar"]').click();q('[data-layer="ligne:plan"]').click();await wait();if(S.layers.ligne.sat)throw Error('Retour plan');
  q('[data-layer="ligne:traffic"]').click();await wait();if(!S.layers.ligne.traffic||map.querySelectorAll('.real-contact').length)throw Error('Trafic fabriqué');
  q('[data-layer="ligne:traffic"]').click();q('#homeMapOptions summary').click();if(id('homeMapOptions').open)throw Error('Options carte non refermées');
  const actual=S.infos;
  if(!id('infoEvents').textContent.includes('À venir')||!id('infoEvents').textContent.includes('Double points')||id('infoEvents').textContent.includes('Événement expiré'))throw Error('Événements datés');
  S.infos={fetchedAt:Date.now(),data:{message:{title:'Direction fixture',text:'Information'},events:[],alerts:[]}};renderInfos();if(!id('homeEventsPanel').hidden||!id('homeAlertsPanel').hidden||!id('homeNotices').hidden)throw Error('Panneaux vides');
  S.infos={fetchedAt:Date.now()-2*86400000,data:{message:{title:'Direction fixture'},events:[],alerts:[]}};renderInfos();if(id('homeEventsPanel').hidden||id('homeAlertsPanel').hidden||!id('infoEvents').textContent.includes('non confirmée'))throw Error('Données anciennes cachées');
  S.infos=actual;renderInfos();
  const l=S.live.list;S.live.list=[];S.live.ready=true;S.live.error='';S.homeLiveAt=Date.now();renderLive();if(!id('liveMapStatus').textContent.includes('Aucun pilote en vol partagé')||!id('liveList').hidden||map.querySelectorAll('.pl').length)throw Error('État vide');if(!id('livePrivacyShort').textContent.includes('désactivé'))throw Error('Confidentialité');
  S.live.ready=false;S.live.error='Test indisponible';renderLive();if(!id('liveMapStatus').textContent.includes('Présence indisponible'))throw Error('État indisponible');
  S.live.error='';renderLive();if(!id('liveMapStatus').textContent.includes('Connexion'))throw Error('Connexion');
  S.live.list=l;S.live.ready=true;S.live.error='';S.homeLiveAt=Date.now()-121000;renderLive();if(!id('liveMapStatus').textContent.includes('non actualisée')||!id('liveCard').classList.contains('presence-stale'))throw Error('Ancienne présence non indiquée');
  S.homeLiveAt=Date.now();setLiveView([0,0,1,1]);renderLive();if(!id('liveMapStatus').textContent.includes('aucun dans cette vue')||id('liveList').hidden)throw Error('Hors cadrage');
  q('[data-liveview="europe"]').click();await wait();renderLive();if(id('liveCard').classList.contains('presence-stale')||id('liveList').hidden||!q('#liveList a[href*="simbrief"]'))throw Error('Vol disponible');
  map.querySelector('[data-livesel]').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));if(S.live.sel!=='local-pilot')throw Error('Sélection marqueur');
  q('#tab-infos [data-gotab="operations"]').click();if(!id('tab-operations').classList.contains('on'))throw Error('Lien opérations');
  q('[data-tab="infos"]').click();await wait();
  return true;
 })()`);
 assert.equal(checks,true);
 for(const [w,h] of [[700,620],[1485,894]]){win.setContentSize(w,h);await pause(250);const ratio=await win.webContents.executeJavaScript(`(()=>{const map=document.getElementById('liveMap'),vb=map.getAttribute('viewBox').split(' ').map(Number);return Math.abs(vb[3]/vb[2]-map.clientHeight/map.clientWidth)})()`);assert.ok(ratio<.02,'Aspect après redimensionnement '+ratio);}
 assert.deepEqual(errors,[],'Exceptions renderer : '+errors.join(' | '));
 fs.writeFileSync(path.join(output,'PASS-home.txt'),'Accueil Test.17 : 3 tailles, brief exploitation, carte nuit, sélection et modes, états vides, raccourcis OK');
 console.log('Brief exploitation : journée UTC, direction/mission, raccourcis et carte nuit Test.15, satellite/radar/traffic et crédits vérifiés, sans réseau ni données réelles.');
 win.destroy();clearTimeout(timer);app.exit(0);
}).catch(e=>{clearTimeout(timer);console.error(e);app.exit(1)});
