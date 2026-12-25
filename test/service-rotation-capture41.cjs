'use strict';
const {app,BrowserWindow,session}=require('electron'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const out=path.join(__dirname,'../ui-validation/service-rotation');fs.mkdirSync(out,{recursive:true});
app.on('window-all-closed',()=>{});const timer=setTimeout(()=>app.exit(1),130000);
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,cb)=>cb({cancel:true}));
 const win=new BrowserWindow({show:false,useContentSize:true,width:1485,height:894,webPreferences:{preload:path.join(__dirname,'modern-ui-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:false,backgroundThrottling:false}});
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));const errors=[];
 win.webContents.on('console-message',(_e,level,message)=>{if(level===3&&!/ERR_BLOCKED_BY_CLIENT|Failed to load resource|Content Security Policy/.test(message))errors.push(message)});
 await win.loadFile(path.join(__dirname,'../renderer/index.html'));
 await win.webContents.executeJavaScript(`(async()=>{const f=afv.modernFixture();S.store={settings:{...f.settings,maxVoice:false},fleet:[],feedback:[],accepted:[]};S.reports=f.reports;S.career=f.c;S.infos=f.info;setSim(false);await loadCompanyFleet();await loadHangar(true);await refreshDemoAccess();})()`);

 await win.webContents.debugger.attach('1.3');
 await win.webContents.debugger.sendCommand('Emulation.setDeviceMetricsOverride',{width:1278,height:833,deviceScaleFactor:1,mobile:false});
 const shot=async(name)=>{await win.webContents.executeJavaScript(`(async()=>{const wait=async(f)=>{for(let i=0;i<180;i++){if(f())return;await new Promise(r=>setTimeout(r,25));}throw Error('capture panel inaccessible')};
 const tab=document.getElementById('tab-planning'),get=()=>document.querySelector('.service-rotation');
 for(let n=0;n<12;n++){
  if(!tab.classList.contains('on'))document.querySelector('.lat-primary-nav [data-lat-open="service"]').click();
  await wait(()=>tab.classList.contains('on')&&get()?.getBoundingClientRect().width>0&&!S.rotationBusy);
  await new Promise(r=>setTimeout(r,350));
  const panel=get();if(!panel||!panel.getBoundingClientRect().width)continue;
  let scroll=panel.parentElement;while(scroll&&!((getComputedStyle(scroll).overflowY==='auto'||getComputedStyle(scroll).overflowY==='scroll')&&scroll.scrollHeight>scroll.clientHeight))scroll=scroll.parentElement;scroll=scroll||document.scrollingElement;
  const head=tab.querySelector(':scope>.top'),target=head.getBoundingClientRect().bottom+10;
  scroll.scrollTop+=panel.getBoundingClientRect().top-target;
  await new Promise(r=>setTimeout(r,250));
  const r=get()?.getBoundingClientRect();if(r&&r.width>0&&r.top>=target-3&&r.bottom<=innerHeight+2)return true;
 }
 throw Error('Panel not fully visible '+JSON.stringify({rect:get()?.getBoundingClientRect().toJSON(),top:tab.querySelector(':scope>.top').getBoundingClientRect().bottom,h:innerHeight,w:innerWidth,tab:tab.classList.contains('on')}));
 })()`);await new Promise(r=>setTimeout(r,350));const p=await win.webContents.debugger.sendCommand('Page.captureScreenshot',{format:'png',clip:{x:0,y:0,width:1278,height:833,scale:1},captureBeyondViewport:false,fromSurface:true});fs.writeFileSync(path.join(out,name),(Buffer.from(p.data,'base64')));};
 await win.webContents.executeJavaScript(`(async()=>{const wait=async(f)=>{for(let i=0;i<200;i++){if(f())return;await new Promise(r=>setTimeout(r,25));}throw Error('preview timeout '+S.serviceMessage)};
 afv.fixtureServiceReset();afv.fixtureRotationFull();localStorage.setItem('lat.rotationAuto.LAT999.'+new Date().toISOString().slice(0,10),'1');
 document.querySelector('.lat-primary-nav [data-lat-open="service"]').click();await wait(()=>document.getElementById('tab-planning').classList.contains('on')&&S.rotationToday?.rows.length===3&&!S.rotationBusy);
 if(serviceModel().current?.kind==='assignment'||afv.fixtureAssignmentCalls().some(x=>['late-confirm','rotation-claim','rotation-claim-option'].includes(x.action))||!document.querySelector('[data-service-rotation-select]'))throw Error('implicit assignment or missing choice');
 })()`);
 await shot('rotation-previsionnelle-1278.png');
 await win.webContents.executeJavaScript(`(async()=>{window.confirm=()=>true;document.querySelector('[data-service-rotation-select]').click();for(let i=0;i<200;i++){if(!S.rotationBusy&&serviceModel().current?.number==='LAT9861')return;await new Promise(r=>setTimeout(r,25));}throw Error('choice timeout '+S.serviceMessage)})()`);
 await shot('rotation-apres-choix-1278.png');
 assert.deepEqual(errors,[]);console.log('PASS actual rendered three-sector preview before and after explicit selection');win.destroy();clearTimeout(timer);app.exit(0);
}).catch(e=>{clearTimeout(timer);console.error(e);app.exit(1)});
