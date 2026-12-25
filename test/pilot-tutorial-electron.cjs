'use strict';
const {app,BrowserWindow,session}=require('electron'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
app.on('window-all-closed',()=>{});const timer=setTimeout(()=>app.exit(1),100000);
const dir=path.join(__dirname,'../ui-validation/pilot-tutorial');fs.mkdirSync(dir,{recursive:true});
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,cb)=>cb({cancel:true}));
 const win=new BrowserWindow({show:false,useContentSize:true,width:1278,height:833,webPreferences:{preload:path.join(__dirname,'modern-ui-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:false,backgroundThrottling:false}});
 const errors=[];win.webContents.on('console-message',(_e,level,message)=>{if(level===3&&!/ERR_BLOCKED_BY_CLIENT|Failed to load resource|Content Security Policy/.test(message))errors.push(message)});
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));await win.loadFile(path.join(__dirname,'../renderer/index.html'));
 const run=s=>win.webContents.executeJavaScript(s),wait=ms=>new Promise(r=>setTimeout(r,ms));
 win.webContents.debugger.attach('1.3');const cdp=(a,b)=>win.webContents.debugger.sendCommand(a,b);
 await cdp('Emulation.setDeviceMetricsOverride',{width:1278,height:833,deviceScaleFactor:1,mobile:false});
 await run(`(async()=>{const f=afv.modernFixture();S.store={settings:{...f.settings,maxVoice:false},fleet:[],feedback:[],accepted:[]};S.reports=f.reports;S.career=f.c;S.infos=f.info;setSim(false);await loadCompanyFleet();await loadHangar(true);await refreshDemoAccess();afv.fixtureServiceReset();afv.fixtureRotationFull();})()`);
 const shot=async n=>{await wait(300);const s=await cdp('Page.captureScreenshot',{format:'png',clip:{x:0,y:0,width:1278,height:833,scale:1},captureBeyondViewport:false,fromSurface:true});fs.writeFileSync(path.join(dir,n+'.png'),Buffer.from(s.data,'base64'));};
 await run("document.getElementById('latHelpToggle').click()");assert.equal(await run("document.getElementById('latTutorial').hidden"),false);assert.equal(await run("document.querySelectorAll('[data-tour-course]').length"),5);await shot('01-guide-pilote');
 await run("document.querySelector('[data-tour-course=first]').click()");assert.match(await run("document.querySelector('.tour-step h2').textContent"),/Ouvre ton planning/);
 assert.equal(await run("document.querySelector('.pilot-tour-target').dataset.latOpen"),'service');await shot('02-ouvrir-planning');
 // Navigation is the user's explicit action; guides never fake functional commands.
 await run(`(async()=>{document.querySelector('.lat-primary-nav [data-lat-open="service"]').click();const wait=async(f)=>{for(let i=0;i<180;i++){if(f())return;await new Promise(r=>setTimeout(r,25));}throw Error('rotation attendue')};await wait(()=>document.getElementById('tab-planning').classList.contains('on')&&S.rotationToday?.rows.length===3&&!S.rotationBusy&&document.querySelector('[data-service-rotation-select]')?.getBoundingClientRect().width>0)})()`);
 await run("document.querySelector('[data-tour-next]').click();document.querySelector('[data-tour-next]').click();document.querySelector('[data-tour-next]').click();document.querySelector('[data-tour-locate]').click()");await wait(650);
 assert.match(await run("document.querySelector('.tour-step h2').textContent"),/Prépare uniquement/);
 assert.equal(await run("document.querySelector('.pilot-tour-target')?.hasAttribute('data-service-rotation-select')"),true);
 assert.equal(await run("afv.fixtureAssignmentCalls().some(x=>['late-confirm','rotation-claim','rotation-claim-option'].includes(x.action))"),false);
 assert.equal(await run("afv.fixtureServiceStatus().calls.includes('fleetTake')"),false);
 await shot('03-preparer-prochain-vol');
 await run("document.querySelector('[data-tour-close]').click()");
 assert.equal(await run("document.querySelector('#latTutorial').hidden"),true);assert.equal(await run("!!document.querySelector('.pilot-tour-target')"),false);
 assert.deepEqual(errors,[]);console.log('PASS guide visible, focus target, steps, no reservation, normal navigation');win.destroy();clearTimeout(timer);app.exit(0);
}).catch(e=>{clearTimeout(timer);console.error(e);app.exit(1)});
