'use strict';
const {app,BrowserWindow,session}=require('electron'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
app.on('window-all-closed',()=>{});const timer=setTimeout(()=>app.exit(1),90000);
const out=path.join(__dirname,'../ui-validation/home-assignment');fs.mkdirSync(out,{recursive:true});
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,cb)=>cb({cancel:true}));
 const win=new BrowserWindow({show:true,useContentSize:true,width:1485,height:894,webPreferences:{preload:path.join(__dirname,'modern-ui-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:false,backgroundThrottling:false}});
 const errors=[];win.webContents.on('console-message',(_e,level,message)=>{if(level===3&&!/ERR_BLOCKED_BY_CLIENT|Failed to load resource|Content Security Policy/.test(message))errors.push(message);});
 await win.loadFile(path.join(__dirname,'../renderer/index.html'));
 await win.webContents.executeJavaScript(`(async()=>{const f=afv.modernFixture();S.store={settings:{...f.settings,maxVoice:false},fleet:[],feedback:[],accepted:[]};S.reports=f.reports;S.career=f.c;S.infos=f.info;setSim(false);await loadCompanyFleet();await loadHangar(true);await refreshDemoAccess();window.confirm=()=>true;})()`);
 for(const [w,h] of [[1920,1080],[1485,894],[1000,700],[700,620]]){
  win.setContentSize(w,h);
  const check=await win.webContents.executeJavaScript(`(async()=>{
   const q=s=>document.querySelector(s),id=x=>document.getElementById(x),box=id('dayFlight'),wait=async(fn,msg)=>{for(let i=0;i<120;i++){if(fn())return;await new Promise(r=>setTimeout(r,25));}throw Error(msg+' : '+box.innerText);};
   afv.fixtureServiceReset();afv.fixtureHomeMode('confirmed');
   q('[data-tab="infos"]').click();await wait(()=>box.innerText.includes('LAT8802'),'Assignment not shown');
   const original=box.innerText;
   if(!original.includes('EDDF')||!original.includes('F-ATRI')||!original.includes('UTC')||original.includes('LAT8801')||original.includes('LAT8803')||original.includes('Points doublés')||box.querySelector('[data-mis]'))throw Error('Incorrect personal assignment or mission leak: '+original);
   if(!/Bienvenue|Bonjour|Bonsoir/.test(id('homeWelcome').textContent)||!id('infoTitle').textContent.includes('Bienvenue')||!id('liveCard')||!id('homeEventsPanel')||!q('.home-shortcuts [data-gotab="planning"]').textContent.includes('14 jours'))throw Error('Home shell or planning shortcut lost');
   if(id('homeHeadline')||q('#tab-infos .home-headline')||q('#tab-infos [data-gotab="maj"]'))throw Error('Redundant version summary remains');
   const daily=q('#tab-infos .home-daily'),activity=q('#tab-infos .home-activity');
   if(daily.children.length!==1||Math.abs(daily.getBoundingClientRect().width-activity.getBoundingClientRect().width)>2||activity.querySelectorAll('.home-kpis > div').length!==4)throw Error('Activity card does not fill the freed width');
   const map=id('liveCard'),mapRect=map.getBoundingClientRect(),primaryRect=box.getBoundingClientRect(),directionRect=id('infoTitle').closest('section').getBoundingClientRect();
   if(directionRect.bottom>q('#tab-infos .home-shortcuts').getBoundingClientRect().top+1||mapRect.top<directionRect.bottom-1||primaryRect.top<mapRect.bottom-1||!box.closest('.home-secondary'))throw Error('Direction above shortcuts and next assignment below the map');
   const activityRect=activity.getBoundingClientRect(),large=innerWidth>=1100&&innerHeight>=790,body=q('#tab-infos .home-body');
   if(large&&(Math.abs(mapRect.top-activityRect.top)>3||Math.abs(mapRect.right+12-activityRect.left)>3||Math.abs(activityRect.right-directionRect.right)>3||body.scrollHeight>body.clientHeight+3||primaryRect.bottom>innerHeight+2))throw Error('Compact desktop bounds: '+JSON.stringify({body:[body.scrollHeight,body.clientHeight],direction:directionRect.toJSON(),map:mapRect.toJSON(),activity:activityRect.toJSON(),flight:primaryRect.toJSON(),height:innerHeight}));
   if(id('homeAssigned').textContent!=='1')throw Error('Confirmed assignment summary is wrong');
   if(large){const read=id('homeDirectionRead').getBoundingClientRect(),msg=q('.home-direction-copy').getBoundingClientRect();if(read.top<directionRect.top||read.bottom>directionRect.bottom||read.left<msg.right-2)throw Error('Direction button clipped or not horizontal: '+JSON.stringify({button:read.toJSON(),direction:directionRect.toJSON(),copy:msg.toJSON()}));const meta=box.querySelector('.home-flight-meta').getBoundingClientRect();if(meta.bottom>primaryRect.bottom-1)throw Error('Flight metadata cropped');}

   id('homeDirectionRead').click();if(!id('homeNewsDialog').open||id('homeNewsMessageText').textContent!==id('infoText').textContent||!id('homeEventsPanel').closest('dialog'))throw Error('Full direction message/notices unavailable');id('homeNewsClose').click();
   id('homeNoticeOpen').click();if(!id('homeNewsDialog').open)throw Error('Bonus and alerts unavailable');id('homeNewsClose').click();
   const picture=q('.home-hero-image img');await picture.decode();if(!picture.src.endsWith('identity-panorama-777.webp')||picture.naturalWidth!==2172)throw Error('Panoramic hero missing');
   if(!getComputedStyle(q('#tab-infos .home-body')).backgroundImage.includes('identity-tour-controle.webp'))throw Error('Control tower background missing');
   const tower=new Image();tower.src='assets/identity-tour-controle.webp';await tower.decode();if(tower.naturalWidth!==1672||tower.naturalHeight!==941)throw Error('Incorrect tower artwork');
   for(const surface of [id('infoTitle').closest('section'),q('.home-shortcut'),activity,map,box]){if(!getComputedStyle(surface).backgroundColor.startsWith('rgba(11, 31, 53, 0.72)'))throw Error('Approved translucent panel missing '+surface.className+': '+getComputedStyle(surface).backgroundColor);}
   if(getComputedStyle(id('liveMap')).backgroundColor!=='rgb(16, 43, 60)')throw Error('Map background must remain opaque');


   if(!id('liveMapToggle')||!id('liveMap')||!id('homeMapOptions'))throw Error('Live map controls lost');
   const toggle=id('liveMapToggle'),svg=id('liveMap');await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const vb=svg.getAttribute('viewBox');id('homeZoomIn').click();await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));if(svg.getAttribute('viewBox')===vb)throw Error('Zoom in did not change map');id('homeMapCenter').click();q('#homeMapOptions summary').click();if(!id('homeMapOptions').open)throw Error('Map layers unavailable');q('#homeMapOptions summary').click();toggle.click();if(toggle.getAttribute('aria-expanded')!=='true'||!map.classList.contains('map-expanded'))throw Error('Map expand broke');toggle.click();if(toggle.getAttribute('aria-expanded')!=='false'||map.classList.contains('map-expanded'))throw Error('Map collapse broke');
   id('homeWelcome').closest('.home-hero').scrollIntoView({block:'start'});await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
   const rect=box.getBoundingClientRect();
   return {scroll:box.scrollWidth<=box.clientWidth+2,bounds:rect.left>=0&&rect.right<=innerWidth+2,width:innerWidth,height:innerHeight};
  })()`);
  assert.ok(check.scroll&&check.bounds,JSON.stringify(check));
  await new Promise(r=>setTimeout(r,900));
  const image=await win.webContents.capturePage();fs.writeFileSync(path.join(out,'home-'+w+'.png'),image.toPNG());
  const cases=await win.webContents.executeJavaScript(`(async()=>{
   const q=s=>document.querySelector(s),box=document.getElementById('dayFlight'),wait=async(fn,msg)=>{for(let i=0;i<120;i++){if(fn())return;await new Promise(r=>setTimeout(r,25));}throw Error(msg+' : '+box.innerText);};
   for(const [mode,expected] of [['empty','Aucun vol affecté'],['manual','Mode manuel'],['pending','pas encore généré'],['review','Affectation à vérifier'],['mismatch','Affectation à vérifier'],['old','Affectations non vérifiées'],['stale-portal','Affectations non vérifiées'],['offline','Affectations non vérifiées'],['other-account','Affectations non vérifiées'],['denied','Affectations non vérifiées'],['confirmed','LAT8802']]){
    afv.fixtureHomeMode(mode);const before=afv.fixtureHomeReads();q('#dayFlight [data-home-assignment-refresh]').click();
    await wait(()=>afv.fixtureHomeReads()>before&&!S.homeAssignmentBusy&&box.innerText.includes(expected),'Incorrect '+mode);
    if(document.getElementById('homeAssigned').textContent!==(mode==='confirmed'?'1':mode==='empty'?'0':'—'))throw Error('Unverified assignment summary '+mode);
    if(mode!=='confirmed'&&/LAT880[123]|F-ATRI|Points doublés/.test(box.innerText))throw Error('Stale or fictitious assignment '+mode);
    if(mode==='empty'&&getComputedStyle(box.querySelector('h2')).color!=='rgb(247, 250, 255)')throw Error('Empty assignment heading lacks high contrast');
   }
   q('#dayFlight [data-gotab="planning"]').click();await wait(()=>document.getElementById('tab-planning').classList.contains('on')&&!!document.getElementById('pilotServiceTitle'),'Ma journée navigation');
   if(afv.fixtureServiceStatus().calls.some(x=>x==='fleetTake'||x==='genPick'||x?.pdf)||afv.fixtureAutoStatus().generated||afv.fixtureAutoStatus().assigned)throw Error('Home read booked or generated');
   q('[data-tab="missions"]').click();await wait(()=>!!document.getElementById('misDaily').querySelector('[data-mis]'),'Career mission lost');
   q('[data-tab="maj"]').click();await wait(()=>document.getElementById('tab-maj').classList.contains('on'),'Update section navigation lost');
   await renderChangelog();UPD={state:'ready',version:'1.2.2-test.31'};renderUpdate();
   if(!document.getElementById('changelog').innerText.includes('Carte et rapport (fixture)')||!document.getElementById('btnInstallNow')||document.getElementById('updBanner').hidden||!document.getElementById('btnCheckUpd'))throw Error('Update controls or changelog lost');
   q('[data-tab="infos"]').click();await wait(()=>document.getElementById('tab-infos').classList.contains('on'),'Return home');
   UPD={state:'uptodate'};renderUpdate();if(document.getElementById('homeHeadline'))throw Error('Update resurrected redundant card');
   return true;
  })()`);assert.equal(cases,true);
 }
 assert.deepEqual(errors,[],'Renderer exceptions: '+errors.join(' | '));console.log('PASS home confirmed/empty/manual/pending/review/mismatch/stale/offline/foreign/access-denied, read-only, real navigation and career missions at four viewport widths');
 clearTimeout(timer);app.exit(0);
}).catch(err=>{clearTimeout(timer);console.error(err);app.exit(1);});

