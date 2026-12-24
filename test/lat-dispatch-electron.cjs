'use strict';
const {app,BrowserWindow,session}=require('electron'),assert=require('node:assert/strict'),path=require('node:path');
const timer=setTimeout(()=>app.exit(1),90000);
app.on('window-all-closed',()=>{});
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,cb)=>cb({cancel:true}));
 const win=new BrowserWindow({show:false,useContentSize:true,width:1000,height:700,webPreferences:{preload:path.join(__dirname,'modern-ui-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:false,backgroundThrottling:false}});
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));await win.loadFile(path.join(__dirname,'../renderer/index.html'));
 const r=await win.webContents.executeJavaScript(`(async()=>{
  const q=s=>document.querySelector(s),wait=async(fn)=>{for(let i=0;i<200;i++){if(fn())return;await new Promise(r=>setTimeout(r,25));}throw Error('LAT Dispatch non atteint : '+S.serviceMessage);};
  const f=afv.modernFixture();S.store={settings:{...f.settings,maxVoice:false,simbrief:'fixture'},fleet:[],feedback:[],accepted:[]};S.reports=f.reports;S.career=f.c;S.infos=f.info;setSim(false);await loadCompanyFleet();await loadHangar(true);await refreshDemoAccess();afv.fixtureServiceReset();afv.fixtureAutoOfficial();S.hg.homeReadAt=0;S.plan2.book.at=0;q('[data-tab="infos"]').click();q('[data-tab="planning"]').click();await wait(()=>!!q('[data-service-assigned]'));
  if(q('[data-service-dispatch]'))throw Error('Secours avant choix');
  q('[data-service-assigned]').click();await wait(()=>!S.serviceBusy&&afv.fixtureServiceStatus().own);
  if(q('[data-service-dispatch]')||q('[data-dayload]'))throw Error('Secours sans panne');
  S.plan2.dayErr='SimBrief indisponible (fixture)';renderPilotService();q('[data-service-dispatch]').click();await wait(()=>q('#latDispatchDialog')?.open);
  const x=q('#latDispatchDialog');if(!x.textContent.includes('Aucune route IFR disponible')||!x.textContent.includes('METAR indisponible')||!x.textContent.includes('LAT8201')||!x.querySelector('input[type="checkbox"]').disabled)throw Error('Données inventées ou mauvais vol');
  if(S.plan)throw Error('Dossier appliqué sans accord');
  x.querySelector('button.btn.red').click();await wait(()=>!q('#latDispatchDialog')&&S.plan?.latDispatch);
  if(S.plan.from||S.plan.flightNumber!=='LAT8201'||S.plan.registration!=='F-ATRI'||S.plan.fuelPlanKg!==null||S.plan.route!=='')throw Error('Dossier de secours incorrect');
  if(afv.fixtureServiceStatus().calls.filter(x=>x==='fleetTake').length!==1)throw Error('Réservation doublée');
  return {source:S.plan.latDispatch,flight:S.plan.flightNumber};
 })()`);
 assert.deepEqual(r,{source:true,flight:'LAT8201'});console.log('PASS actual fallback after SimBrief failure: no route when offline, explicit acceptance and unchanged reservation');win.destroy();clearTimeout(timer);app.exit(0);
}).catch(e=>{console.error(e);clearTimeout(timer);app.exit(1)});
