'use strict';
require('./fixture-clock.cjs').set();
const {app,BrowserWindow,session,nativeImage}=require('electron'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
app.on('window-all-closed',()=>{});const timer=setTimeout(()=>app.exit(1),100000);
const dir=path.join(__dirname,'../ui-validation/pilot-tutorial');fs.mkdirSync(dir,{recursive:true});
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,cb)=>cb({cancel:true}));
 const win=new BrowserWindow({show:true,useContentSize:true,width:1278,height:833,webPreferences:{preload:path.join(__dirname,'modern-ui-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:false,backgroundThrottling:false}});
 const errors=[];win.webContents.on('console-message',(_e,level,message)=>{if(level===3&&!/ERR_BLOCKED_BY_CLIENT|Failed to load resource|Content Security Policy/.test(message))errors.push(message)});
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));await win.loadFile(path.join(__dirname,'../renderer/index.html'));win.showInactive();
 const run=s=>win.webContents.executeJavaScript(s),wait=ms=>new Promise(r=>setTimeout(r,ms));
 win.webContents.debugger.attach('1.3');const cdp=(a,b)=>win.webContents.debugger.sendCommand(a,b);
 await cdp('Emulation.setDeviceMetricsOverride',{width:1278,height:833,deviceScaleFactor:1,mobile:false});
 await run(`(async()=>{const f=afv.modernFixture();S.store={settings:{...f.settings,maxVoice:false},fleet:[],feedback:[],accepted:[]};S.reports=f.reports;S.career=f.c;S.infos=f.info;setSim(false);await loadCompanyFleet();await loadHangar(true);await refreshDemoAccess();afv.fixtureServiceReset();afv.fixtureRotationFull();})()`);
 const click=async selector=>{const r=await run(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('missing');const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2,w:r.width,h:r.height}})()`);assert.ok(r.w>0&&r.h>0&&r.x>=0&&r.x<1278&&r.y>=0&&r.y<833,JSON.stringify(r));await cdp('Input.dispatchMouseEvent',{type:'mouseMoved',x:r.x,y:r.y});await cdp('Input.dispatchMouseEvent',{type:'mousePressed',x:r.x,y:r.y,button:'left',clickCount:1});await cdp('Input.dispatchMouseEvent',{type:'mouseReleased',x:r.x,y:r.y,button:'left',clickCount:1});await wait(180);};
 const shot=async(n,pointerExpected=false)=>{await wait(300);await run("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))");let mark=null;if(pointerExpected){mark=await run(`(()=>{const p=document.getElementById('latTourPointer'),r=p.getBoundingClientRect(),s=getComputedStyle(p);return {x:r.x,y:r.y,w:r.width,h:r.height,visible:!p.hidden&&p.matches(':popover-open')&&s.visibility==='visible'&&s.display!=='none',txt:p.textContent}})()`);assert.ok(mark.visible&&mark.w>60&&mark.h>15&&mark.x>=0&&mark.y>=0&&mark.x+mark.w<1279&&mark.y+mark.h<834,JSON.stringify(mark));}
 const s=await cdp('Page.captureScreenshot',{format:'png',clip:{x:0,y:0,width:1278,height:833,scale:1},captureBeyondViewport:false,fromSurface:true});const bytes=Buffer.from(s.data,'base64');fs.writeFileSync(path.join(dir,n+'.png'),bytes);
 if(pointerExpected){const img=nativeImage.createFromBuffer(bytes),bitmap=img.toBitmap(),size=img.getSize();assert.equal(size.width,1278);let blue=0;for(let y=Math.ceil(mark.y+3);y<Math.floor(mark.y+mark.h-3);y++)for(let x=Math.ceil(mark.x+3);x<Math.floor(mark.x+mark.w-3);x++){const i=(y*size.width+x)*4;if(Math.abs(bitmap[i+1]-215)<12&&((Math.abs(bitmap[i]-255)<12&&Math.abs(bitmap[i+2]-144)<12)||(Math.abs(bitmap[i]-144)<12&&Math.abs(bitmap[i+2]-255)<12)))blue++;}assert.ok(blue>80,'Le repère clair n’est pas visible dans les pixels: '+blue+' '+JSON.stringify(mark));}
 fs.writeFileSync(path.join(dir,n+'.png'),bytes);};
 await run("document.getElementById('latHelpToggle').click()");assert.equal(await run("document.getElementById('latTutorial').hidden"),false);assert.equal(await run("document.querySelectorAll('[data-tour-course]').length"),5);await shot('01-guide-pilote');
 await run("document.querySelector('[data-tour-course=first]').click()");assert.match(await run("document.querySelector('.tour-step h2').textContent"),/Ouvre ton planning/);
 assert.equal(await run("document.querySelector('.pilot-tour-target').dataset.latOpen"),'service');
 await click('[data-tour-locate]');assert.equal(await run("document.getElementById('latTourPointer').hidden"),false);assert.equal(await run("document.querySelector('.pilot-tour-pulse')?.dataset.latOpen"),'service');assert.match(await run("document.querySelector('[data-tour-locate]').innerText"),/Repère affiché/);assert.match(await run("document.getElementById('tourTargetStatus').innerText"),/Planning/);assert.equal(await run("document.querySelector('.tab.on').id"),'tab-infos');await shot('02-ouvrir-planning',true);
 // The control remains effective on a repeated click even if already in view.
 await click('[data-tour-locate]');assert.equal(await run("document.getElementById('latTourPointer').hidden"),false);
 // Navigation is the user's explicit action; guides never fake functional commands.
 await run(`(async()=>{document.querySelector('.lat-primary-nav [data-lat-open="service"]').click();const wait=async(f)=>{for(let i=0;i<180;i++){if(f())return;await new Promise(r=>setTimeout(r,25));}throw Error('rotation attendue')};await wait(()=>document.getElementById('tab-planning').classList.contains('on')&&S.rotationToday?.rows.length===3&&!S.rotationBusy&&document.querySelector('[data-service-rotation-select]')?.getBoundingClientRect().width>0)})()`);
 await run("document.querySelector('[data-tour-next]').click();document.querySelector('[data-tour-next]').click();document.querySelector('[data-tour-next]').click()");await click('[data-tour-locate]');await wait(650);
 assert.match(await run("document.querySelector('.tour-step h2').textContent"),/Prépare uniquement/);
 assert.equal(await run("document.querySelector('.pilot-tour-target')?.hasAttribute('data-service-rotation-select')"),true);assert.equal(await run("document.getElementById('latTourPointer').hidden"),false);assert.match(await run("document.getElementById('tourTargetStatus').innerText"),/Préparer mon prochain vol/);
 assert.equal(await run("afv.fixtureAssignmentCalls().some(x=>['late-confirm','rotation-claim','rotation-claim-option'].includes(x.action))"),false);
 assert.equal(await run("afv.fixtureServiceStatus().calls.includes('fleetTake')"),false);
 await shot('03-preparer-prochain-vol',true);
 await run("document.querySelector('[data-tour-close]').click()");
 assert.equal(await run("document.querySelector('#latTutorial').hidden"),true);assert.equal(await run("!!document.querySelector('.pilot-tour-target')"),false);assert.equal(await run("document.getElementById('latTourPointer').hidden"),true);
 assert.deepEqual(errors,[]);console.log('PASS trusted Locate clicks twice, visible animated pointer, explicit label, next-flight highlight, no booking, normal navigation');win.destroy();clearTimeout(timer);app.exit(0);
}).catch(e=>{clearTimeout(timer);console.error(e);app.exit(1)});
