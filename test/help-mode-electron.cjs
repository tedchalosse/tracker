'use strict';
const {app,BrowserWindow,session}=require('electron'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
app.on('window-all-closed',()=>{});const timer=setTimeout(()=>app.exit(1),130000);
const dir=path.join(__dirname,'../ui-validation/help-mode');fs.mkdirSync(dir,{recursive:true});
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,cb)=>cb({cancel:true}));
 const win=new BrowserWindow({show:false,useContentSize:true,width:1278,height:833,webPreferences:{preload:path.join(__dirname,'modern-ui-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:false,backgroundThrottling:false}});
 const errors=[];win.webContents.on('console-message',(_e,level,message)=>{if(level===3&&!/ERR_BLOCKED_BY_CLIENT|Failed to load resource|Content Security Policy/.test(message))errors.push(message)});
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));await win.loadFile(path.join(__dirname,'../renderer/index.html'));
 const run=s=>win.webContents.executeJavaScript(s),wait=ms=>new Promise(r=>setTimeout(r,ms));
 await win.webContents.debugger.attach('1.3');const cdp=(a,b)=>win.webContents.debugger.sendCommand(a,b);
 await cdp('Emulation.setDeviceMetricsOverride',{width:1278,height:833,deviceScaleFactor:1,mobile:false});
 await run(`(async()=>{const f=afv.modernFixture();S.store={settings:{...f.settings,maxVoice:false},fleet:[],feedback:[],accepted:[]};S.reports=f.reports;S.career=f.c;S.infos=f.info;setSim(false);await loadCompanyFleet();await loadHangar(true);await refreshDemoAccess();})()`);
 const click=async selector=>{
  const pt=await run(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('missing '+${JSON.stringify(selector)});const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,w:r.width,h:r.height}})()`);
  assert.ok(pt.w>0&&pt.h>0&&pt.x>=0&&pt.x<1278&&pt.y>=0&&pt.y<833,JSON.stringify(pt));
  await cdp('Input.dispatchMouseEvent',{type:'mouseMoved',x:pt.x,y:pt.y});
  await cdp('Input.dispatchMouseEvent',{type:'mousePressed',x:pt.x,y:pt.y,button:'left',clickCount:1});
  await cdp('Input.dispatchMouseEvent',{type:'mouseReleased',x:pt.x,y:pt.y,button:'left',clickCount:1});
  await wait(180);
 };
 await wait(400);await run("window.confirm=()=>{window.__confirm=(window.__confirm||0)+1;return false};document.getElementById('latHelpToggle').click()");
 assert.equal(await run("document.getElementById('latHelpToggle').getAttribute('aria-pressed')"),'true');
 const before=await run("({tab:document.querySelector('.tab.on')?.id,wait:!!S.waitStart,flight:!!S.flight})");
 await click('#btnGoFly');
 assert.match(await run("document.getElementById('latHelpDescription').textContent"),/dossier SimBrief/);
 assert.equal(await run("!!S.waitStart"),before.wait);assert.equal(await run("!!S.flight"),before.flight);
 const introShot=await cdp('Page.captureScreenshot',{format:'png',clip:{x:0,y:0,width:1278,height:833,scale:1},captureBeyondViewport:false,fromSurface:true});fs.writeFileSync(path.join(dir,'mode-aide-demarrer-vol.png'),Buffer.from(introShot.data,'base64'));
 await click('.lat-primary-nav [data-lat-open="company"]');
 assert.equal(await run("document.querySelector('.tab.on')?.id"),before.tab);
 assert.equal(await run("document.getElementById('latHelpOpenScreen').hidden"),false);
 await run("document.getElementById('latHelpClose').click()");
 assert.equal(await run("document.getElementById('latHelpToggle').getAttribute('aria-pressed')"),'false');
 if(new Date().getUTCHours()<16){
  await run(`(async()=>{const wait=async(f)=>{for(let i=0;i<200;i++){if(f())return;await new Promise(r=>setTimeout(r,25));}throw Error('planning timeout '+S.serviceMessage)};
   afv.fixtureServiceReset();afv.fixtureRotationFull();document.querySelector('.lat-primary-nav [data-lat-open="service"]').click();
   await wait(()=>document.getElementById('tab-planning').classList.contains('on')&&S.rotationToday?.rows.length===3&&!S.rotationBusy&&document.querySelector('[data-service-rotation-select]')?.getBoundingClientRect().width>0);
  })()`);
  await wait(400);
  const position=async()=>await run(`(async()=>{for(let i=0;i<12;i++){
   const el=document.querySelector('[data-service-rotation-select]'),p=document.querySelector('.service-rotation');if(!el||!p||!el.getBoundingClientRect().width){await new Promise(r=>setTimeout(r,200));continue}
   let scroll=el.parentElement;while(scroll&&!((getComputedStyle(scroll).overflowY==='auto'||getComputedStyle(scroll).overflowY==='scroll')&&scroll.scrollHeight>scroll.clientHeight))scroll=scroll.parentElement;scroll=scroll||document.scrollingElement;
   const top=document.querySelector('#tab-planning>.top').getBoundingClientRect().bottom+12;scroll.scrollTop+=p.getBoundingClientRect().top-top;
   await new Promise(r=>setTimeout(r,220));const v=document.querySelector('[data-service-rotation-select]')?.getBoundingClientRect();if(v&&v.width&&v.top>top&&v.bottom<innerHeight-20)return true;
  }throw Error('prepare control not visible');})()`);
  await position();await run("document.getElementById('latHelpToggle').click()");
  await click('[data-service-rotation-select]');
  assert.match(await run("document.getElementById('latHelpEffect').textContent"),/RÉSERVATION/);
  assert.match(await run("document.getElementById('latHelpDescription').textContent"),/réservé/);
  assert.equal(await run("window.__confirm||0"),0);
  assert.equal(await run("afv.fixtureAssignmentCalls().some(x=>['late-confirm','rotation-claim','rotation-claim-option'].includes(x.action))"),false);
  assert.equal(await run("afv.fixtureServiceStatus().calls.includes('fleetTake')"),false);
  const shot=await cdp('Page.captureScreenshot',{format:'png',clip:{x:0,y:0,width:1278,height:833,scale:1},captureBeyondViewport:false,fromSurface:true});fs.writeFileSync(path.join(dir,'mode-aide-planning.png'),Buffer.from(shot.data,'base64'));
  await cdp('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await cdp('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await wait(150);
  assert.equal(await run("document.getElementById('latHelpToggle').getAttribute('aria-pressed')"),'false');
 }
 assert.deepEqual(errors,[]);console.log('PASS trusted clicks blocked for real navigation, start flight and next-flight booking; help explain and exit');win.destroy();clearTimeout(timer);app.exit(0);
}).catch(e=>{clearTimeout(timer);console.error(e);app.exit(1)});
