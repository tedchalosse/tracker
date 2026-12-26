'use strict';
const {app,BrowserWindow,session}=require('electron'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
app.on('window-all-closed',()=>{});const timer=setTimeout(()=>app.exit(1),90000);
const dir=path.join(__dirname,'../ui-validation/hangar-groupes');fs.mkdirSync(dir,{recursive:true});
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,cb)=>cb({cancel:true}));
 const win=new BrowserWindow({show:true,useContentSize:true,width:1593,height:1000,webPreferences:{preload:path.join(__dirname,'modern-ui-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:false,backgroundThrottling:false}});
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));await win.loadFile(path.join(__dirname,'../renderer/index.html'));
 const run=s=>win.webContents.executeJavaScript(s),wait=ms=>new Promise(r=>setTimeout(r,ms));
 win.webContents.debugger.attach('1.3');const cdp=(a,b)=>win.webContents.debugger.sendCommand(a,b);
 await cdp('Emulation.setDeviceMetricsOverride',{width:1593,height:1000,deviceScaleFactor:1,mobile:false});
 await run(`(async()=>{const f=afv.modernFixture();S.store={settings:{...f.settings,maxVoice:false},fleet:[],feedback:[],accepted:[]};S.reports=f.reports;S.career=f.c;S.infos=f.info;setSim(false);await loadCompanyFleet();await loadHangar(true);await refreshDemoAccess();showTab('hgc');})()`);
 await wait(6200);await run('loadHangar(true)');await wait(300);
 await run(`(()=>{
  const mk=(reg,type,condition,minutes,cycles)=>({reg,type,location:'LFPG',active:true,condition,minutes,cycles,since_check:600,updated_at:new Date().toISOString()});
  S.hg.fleet=[mk('F-ATRC','A320',96,1200,7),mk('F-ATRI','A359',92,1970,5),mk('F-HLAT','A320',94,980,6),mk('F-HLAU','B77W',98,1880,4),mk('F-HLAV','A319',100,140,2)];
  S.hg.fleet[0].parkingGate={reg:'F-ATRC',airport:'LFPG',label:'K42',observed_at:new Date().toISOString(),state_at:S.hg.fleet[0].updated_at};
  S.hg.error='';S.hg.bookingsKnown=true;S.hg.bookings=[];S.hg.sel='F-ATRC';S.hg.groupOpen=Object.create(null);S.hg.groupFiltering=false;renderHangar();
  document.querySelectorAll('#hgFleet details').forEach(x=>x.open=false);
  document.getElementById('hgResult').textContent='5 appareils · 4 modèles · données de démonstration';
 })()`);
 const groups=()=>run("[...document.querySelectorAll('#hgFleet details[data-hg-model]')].map(g=>({type:g.dataset.hgModel,open:g.open,regs:[...g.querySelectorAll('[data-hgsel]')].map(c=>c.dataset.hgsel)}))");
 let g=await groups();assert.deepEqual(g.map(x=>x.type),['A319','A320','A359','B77W']);assert.deepEqual(g[1].regs,['F-ATRC','F-HLAT']);assert.ok(g.every(x=>!x.open));
 const before=await run('JSON.stringify([S.hg.fleet,S.hg.bookings,S.hg.log])');
 const capture=async name=>{await wait(450);assert.equal((await groups()).length,4);const shot=await cdp('Page.captureScreenshot',{format:'png',clip:{x:0,y:0,width:1593,height:1000,scale:1},captureBeyondViewport:false,fromSurface:true});fs.writeFileSync(path.join(dir,name+'.png'),Buffer.from(shot.data,'base64'));};
 await capture('01-hangar-groupes');
 const click=async selector=>{const r=await run(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('missing');e.scrollIntoView({block:'center',behavior:'instant'});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,w:r.width,h:r.height}})()`);await cdp('Input.dispatchMouseEvent',{type:'mouseMoved',x:r.x,y:r.y});await cdp('Input.dispatchMouseEvent',{type:'mousePressed',x:r.x,y:r.y,button:'left',clickCount:1});await cdp('Input.dispatchMouseEvent',{type:'mouseReleased',x:r.x,y:r.y,button:'left',clickCount:1});await wait(200)};
 await click('[data-hg-model="A320"] summary');assert.equal((await groups())[1].open,true);
 await run("renderHangar();document.getElementById('hgFleet').scrollIntoView({block:'start',behavior:'instant'})");assert.equal((await groups())[1].open,true);await capture('02-a320-ouvert');
 assert.equal(await run("document.querySelector('[data-hgsel=F-ATRC] [data-hgtake]').dataset.hgtake"),'F-ATRC');
 assert.match(await run("document.querySelector('[data-hgsel=F-ATRC]').innerText"),/Dernier poste observé K42/);
 assert.match(await run("document.querySelector('[data-hgsel=F-HLAT]').innerText"),/Poste de stationnement : À confirmer/);
 await run("S.hg.error='Serveur indisponible';renderHangar()");assert.doesNotMatch(await run("document.querySelector('[data-hgsel=F-ATRC]').innerText"),/K42/);await run("S.hg.error='';renderHangar()");
 // Search auto-opens visible matches and restores user expansion when cleared.
 await run("document.getElementById('hgSearch').value='F-ATRI';renderHangar()");assert.deepEqual(await groups(),[{type:'A359',open:true,regs:['F-ATRI']}]);
 await run("document.getElementById('hgSearch').value='';renderHangar()");assert.equal((await groups())[1].open,true);assert.equal((await groups())[2].open,false);
 await run("document.getElementById('hgSearch').value='ABSENT';renderHangar()");assert.equal((await groups()).length,0);assert.match(await run("document.getElementById('hgFleet').innerText"),/Aucun avion/);
 await run("document.getElementById('hgSearch').value='';renderHangar()");assert.equal((await groups())[1].open,true);
 assert.equal(await run('JSON.stringify([S.hg.fleet,S.hg.bookings,S.hg.log])'),before);
 // New type present in real returned fleet data, no fixed aircraft list and no mutation by grouping.
 await run("S.hg.fleet.push({...S.hg.fleet[0],reg:'F-HLAW',type:'B38M'},{...S.hg.fleet[0],reg:'F-B738',type:'B738',condition:55},{...S.hg.fleet[0],reg:'F-A321',type:'A321'});renderHangar()");
 assert.deepEqual((await groups()).map(x=>x.type),['A319','A320','A321','A359','B738','B38M','B77W']);assert.equal((await groups()).find(x=>x.type==='B38M').regs[0],'F-HLAW');
 // Offline cover regressions: exact approved Envol assets, not an old catalogue logo.
 await run(`(()=>{S.plan2.company=[{reg:'F-HLAU',type:'B77W',liveryId:'lat-b77w-fhlau',image:'https://example.test/ancien-logo.jpg'},{reg:'F-HLAW',type:'B38M',liveryId:'envol',image:''}];renderHangar();document.querySelector('[data-hg-model=B77W]').open=true;document.querySelector('[data-hg-model=B38M]').open=true;document.querySelector('[data-hg-model=B38M]').scrollIntoView({block:'start'});})()`);
 await wait(750);
 for(const [reg,source] of [['F-HLAU','identity-envol-fhlau-107.webp'],['F-HLAW','identity-envol-fhlaw-108.webp']]){
   const state=await run(`(()=>{const i=document.querySelector('[data-hgsel=${reg}] img[data-hg-preview]');return {src:i.getAttribute('src'),local:i.dataset.previewLocal,w:i.naturalWidth,h:i.naturalHeight}})()`);
   assert.equal(state.src,'assets/'+source);assert.equal(state.local,'true');assert.equal(state.w,1500);assert.ok(state.h>500);
 }
 const coverShot=await cdp('Page.captureScreenshot',{format:'png',clip:{x:0,y:0,width:1593,height:1000,scale:1},captureBeyondViewport:false,fromSurface:true});fs.writeFileSync(path.join(dir,'03-couvertures-envol.png'),Buffer.from(coverShot.data,'base64'));
 await run("S.hg.filter='maint';renderHangar()");assert.deepEqual(await groups(),[{type:'B738',open:true,regs:['F-B738']}]);
 await run("S.hg.filter='tous';renderHangar()");assert.equal((await groups())[1].open,true);
 await cdp('Emulation.setDeviceMetricsOverride',{width:800,height:720,deviceScaleFactor:1,mobile:false});await wait(250);
 assert.equal(await run("document.querySelector('[data-hg-model=A320]').getBoundingClientRect().right<=innerWidth+1"),true);
 assert.equal(await run("[...document.querySelectorAll('[data-hg-model=A320] .hg-ac')].every(e=>e.getBoundingClientRect().right<=innerWidth+1)"),true);
 console.log('PASS hangar groupé : 7 modèles, correspondance réelle, clic, persistance, recherche, maintenance, nouveaux avions, taille réduite et aucune mutation');win.destroy();clearTimeout(timer);app.exit(0);
}).catch(e=>{clearTimeout(timer);console.error(e);app.exit(1)});
