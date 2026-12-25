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
  // Preview only: representative card data from the user's screenshots.
  const mk=(reg,type,condition,minutes,cycles)=>({reg,type,location:'LFPG',active:true,condition,minutes,cycles,since_check:600,updated_at:new Date().toISOString()});
  S.hg.fleet=[mk('F-ATRC','A320',96,1200,7),mk('F-ATRI','A359',92,1970,5),mk('F-HLAT','A320',94,980,6),mk('F-HLAU','B77W',98,1880,4),mk('F-HLAV','A319',100,140,2)];
  S.hg.error='';S.hg.bookingsKnown=true;S.hg.bookings=[];S.hg.sel='F-ATRC';renderHangar();
  const root=document.getElementById('hgFleet'),cards=[...root.querySelectorAll('.hg-ac')],types=['A319','A320','A321','A359','B738','B38M','B77W'],names={A319:'Airbus A319',A320:'Airbus A320',A321:'Airbus A321',A359:'Airbus A350-900',B738:'Boeing 737-800',B38M:'Boeing 737 MAX 8',B77W:'Boeing 777-300ER'};
  const style=document.createElement('style');style.textContent=\`#hgFleet.preview-grouped{display:flex;flex-direction:column;gap:12px}.hg-model-group{border:1px solid #406285;border-radius:8px;overflow:hidden;background:#0e223a}.hg-model-group summary{cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 16px;background:#153452;color:#f1f6fc;font-weight:800;font-size:16px;list-style:none}.hg-model-group summary::-webkit-details-marker{display:none}.hg-model-group summary::before{content:'▸';color:#8fc4ff;font-size:18px}.hg-model-group[open] summary::before{content:'▾'}.hg-model-name{flex:1}.hg-model-count{font-size:12px;font-weight:600;color:#c2d6e8}.hg-model-group .hg-fleet{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:12px;padding:12px;max-width:100%}.hg-model-group .hg-fleet .hg-ac{max-width:520px;width:100%}.hg-model-group[open] summary{border-bottom:1px solid #406285}.hg-group-preview-note{color:#afcde9;font-size:11px;margin:6px 0;}\`;
  document.head.append(style);root.classList.add('preview-grouped');root.innerHTML='';
  for(const type of types){const matches=cards.filter(c=>S.hg.fleet.find(a=>a.reg===c.dataset.hgsel)?.type===type);if(!matches.length)continue;
   const box=document.createElement('details');box.className='hg-model-group';box.open=false;box.innerHTML='<summary><span class="hg-model-name">'+names[type]+'</span><span class="hg-model-count">'+matches.length+' appareil'+(matches.length>1?'s':'')+'</span></summary><div class="hg-fleet"></div>';for(const c of matches.sort((a,b)=>a.dataset.hgsel.localeCompare(b.dataset.hgsel)))box.lastElementChild.append(c);root.append(box);
  }
  document.getElementById('hgResult').textContent='5 appareils · 4 modèles · MAQUETTE / données de démonstration';
 })()`);
 assert.equal(await run("document.querySelectorAll('#hgFleet .hg-model-group').length"),4);assert.equal(await run("document.querySelectorAll('#hgFleet .hg-ac').length"),5);assert.equal(await run("document.querySelectorAll('#hgFleet details[open] .hg-ac').length"),0);
 await wait(500);await run("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))");
 const capture=async name=>{await wait(450);assert.equal(await run("document.querySelectorAll('#hgFleet .hg-model-group').length"),4);const shot=await cdp('Page.captureScreenshot',{format:'png',clip:{x:0,y:0,width:1593,height:1000,scale:1},captureBeyondViewport:false,fromSurface:true});fs.writeFileSync(path.join(dir,name+'.png'),Buffer.from(shot.data,'base64'));};
 await capture('01-hangar-groupes');await run("document.querySelectorAll('#hgFleet details')[1].open=true;document.getElementById('hgFleet').scrollIntoView({block:'start',behavior:'instant'})");await wait(350);assert.equal(await run("document.querySelectorAll('#hgFleet details[open] .hg-ac').length"),2);await capture('02-a320-ouvert');
 console.log('PASS maquette Tracker Test45: 4 groupes, 5 cartes identiques, menu intact, données fixture uniquement');win.destroy();clearTimeout(timer);app.exit(0);
}).catch(e=>{clearTimeout(timer);console.error(e);app.exit(1)});
