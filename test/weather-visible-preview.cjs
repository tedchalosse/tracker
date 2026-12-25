'use strict';
const {app,BrowserWindow,session}=require('electron'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
app.on('window-all-closed',()=>{});const timer=setTimeout(()=>app.exit(1),100000);
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,cb)=>cb({cancel:true}));
 const win=new BrowserWindow({show:true,width:1278,height:833,useContentSize:true,webPreferences:{preload:path.join(__dirname,'modern-ui-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:false,backgroundThrottling:false}});
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));await win.loadFile(path.join(__dirname,'../renderer/index.html'));
 await win.webContents.executeJavaScript(`(async()=>{const f=afv.modernFixture();S.store={settings:{...f.settings,maxVoice:false},fleet:[],feedback:[],accepted:[]};S.reports=f.reports;S.career=f.c;S.infos=f.info;setSim(false);await loadCompanyFleet();await loadHangar(true);await refreshDemoAccess();})()`);
 assert.ok(new Date().getUTCHours()<21,'Weather fixture requires UTC before 21');
 const result=await win.webContents.executeJavaScript(`(async()=>{
  const wait=async(f)=>{for(let i=0;i<200;i++){if(f())return;await new Promise(r=>setTimeout(r,25));}throw Error('Visible weather timeout '+S.serviceMessage+' '+JSON.stringify(S.rotationToday));};
  afv.fixtureServiceReset();afv.fixtureWeatherRotation();S.gen.flight=null;S.gen.sheetOwn=false;
  document.querySelector('.lat-primary-nav [data-lat-open="service"]').click();
  await wait(()=>!S.rotationBusy&&S.rotationToday?.rows?.[0]?.number==='LAT9864');
  const panel=document.querySelector('.service-rotation'),t=panel.textContent;
  if(!t.includes('LAT9861')||!t.includes('ENGM')||!t.includes('Visibilité 200 m')||!t.includes('LAT9864')||!t.includes('Favorable')||!document.querySelector('[data-service-rotation-select]'))throw Error('Weather fixture assertion');
  if(afv.fixtureAssignmentCalls().some(x=>['late-confirm','rotation-claim','rotation-claim-option'].includes(x.action)))throw Error('Auto assignment');
  panel.scrollIntoView({block:'start',behavior:'instant'});
  await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
  const tab=document.querySelector('#tab-planning'),r=panel.getBoundingClientRect(),button=document.querySelector('[data-service-rotation-select]').getBoundingClientRect();
  if(!tab.classList.contains('on')||!tab.getClientRects().length||r.height<100||r.bottom<0||r.top>innerHeight||button.height<20)throw Error('Weather panel not really visible '+JSON.stringify(r)+' '+tab.className);
  return {panel:[r.x,r.y,r.width,r.height],button:[button.x,button.y,button.width,button.height],active:tab.className,viewport:[innerWidth,innerHeight]};
 })()`);
 console.log('VISIBLE WEATHER GEOMETRY',JSON.stringify(result));await new Promise(r=>setTimeout(r,500));
 const png=(await win.webContents.capturePage()).toPNG();fs.mkdirSync('ui-validation/weather-visible',{recursive:true});fs.writeFileSync('ui-validation/weather-visible/Tracker-Test49-meteo-arrivee.png',png);
 console.log('VISIBLE WEATHER SCREENSHOT',png.length,require('crypto').createHash('sha256').update(png).digest('hex'));
 win.destroy();clearTimeout(timer);app.exit(0);
}).catch(e=>{clearTimeout(timer);console.error(e);app.exit(1)});
