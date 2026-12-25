'use strict';
const {app,BrowserWindow,session}=require('electron'),assert=require('node:assert/strict'),path=require('node:path');
app.on('window-all-closed',()=>{});const timer=setTimeout(()=>app.exit(1),90000);
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,cb)=>cb({cancel:true}));
 const win=new BrowserWindow({show:false,width:1278,height:833,useContentSize:true,webPreferences:{preload:path.join(__dirname,'modern-ui-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:false,backgroundThrottling:false}});
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));await win.loadFile(path.join(__dirname,'../renderer/index.html'));
 await win.webContents.executeJavaScript(`(async()=>{const f=afv.modernFixture();S.store={settings:{...f.settings,maxVoice:false},fleet:[],feedback:[],accepted:[]};S.reports=f.reports;S.career=f.c;S.infos=f.info;setSim(false);await loadCompanyFleet();await loadHangar(true);await refreshDemoAccess();})()`);
 const ok=await win.webContents.executeJavaScript(`(async()=>{
  const ready={state:'ready',version:'2.0.1',percent:100};
  afv.fixtureUpdateSet(ready);UPD=ready;S.flight={mode:'sim',id:'fixture'};renderUpdate();updPopup();
  if(document.querySelector('#btnInstallNow')||!$('btnUpdModalInstall').hidden||!$('btnBannerInstall').disabled||!$('updBannerText').textContent.includes('après ton vol'))throw Error('Active flight update buttons not guarded');
  await requestUpdateInstall();await requestUpdateInstall(true);
  if(afv.fixtureUpdateCalls().length)throw Error('Active flight must not invoke even manual install');
  S.flight=null;UPD={...ready,installBlocked:'Une sauvegarde de vol est à reprendre ou à clôturer. Installe la mise à jour après ton vol.'};afv.fixtureUpdateSet(UPD);renderUpdate();updPopup();
  if(document.querySelector('#btnInstallNow')||!$('btnUpdModalInstall').hidden||!$('btnBannerInstall').disabled)throw Error('Unresolved checkpoint update not guarded');
  await requestUpdateInstall();if(afv.fixtureUpdateCalls().length)throw Error('Recovery guard bypass');
  UPD=ready;afv.fixtureUpdateSet(ready);renderUpdate();updPopup();if(!document.querySelector('#btnInstallNow')||$('btnUpdModalInstall').hidden||$('btnBannerInstall').disabled)throw Error('Update button not restored after flight');
  await requestUpdateInstall();if(afv.fixtureUpdateCalls().join()!=='install')throw Error('Idle explicit updater action missing');
  // Database module not installed / service unavailable: no fake assignment or automatic booking.
  $('updModal').hidden=true;afv.fixtureServiceReset();afv.fixtureAssignmentMode('missing');S.gen.flight=null;S.gen.sheetOwn=false;
  await showTab('planning');
  for(let i=0;i<150;i++){if(serviceModel()?.authorized&&!S.rotationBusy)break;await new Promise(r=>setTimeout(r,25));}
  const model=serviceModel();if(!model?.authorized||model.assignmentKnown||model.current?.kind==='assignment'||afv.fixtureAssignmentCalls().some(x=>['late-confirm','rotation-claim','rotation-claim-option','rotation-reconsider'].includes(x.action))||afv.fixtureServiceStatus().calls.includes('fleetTake'))throw Error('Missing backend falsely claims arrival or booking');
  return true;
 })()`);assert.ok(ok);
 console.log('PASS Stable real Electron: all update entry points deferred in flight and on recovery, idle controls restored; unavailable assignment module no fake booking');
 win.destroy();clearTimeout(timer);app.exit(0);
}).catch(e=>{clearTimeout(timer);console.error(e);app.exit(1)});
