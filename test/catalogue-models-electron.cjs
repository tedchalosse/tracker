'use strict';
const {app,BrowserWindow,session}=require('electron'),assert=require('node:assert/strict'),path=require('node:path');
app.on('window-all-closed',()=>{});const timer=setTimeout(()=>app.exit(1),90000);
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,cb)=>cb({cancel:true}));
 const win=new BrowserWindow({show:false,useContentSize:true,width:1000,height:700,webPreferences:{preload:path.join(__dirname,'modern-ui-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:false,backgroundThrottling:false}});
 const errors=[];win.webContents.on('console-message',(_e,level,message)=>{if(level===3&&!/ERR_BLOCKED_BY_CLIENT|Failed to load resource|Content Security Policy/.test(message))errors.push(message);});
 await win.loadFile(path.join(__dirname,'../renderer/index.html'));
 const result=await win.webContents.executeJavaScript(`(async()=>{
  const id=x=>document.getElementById(x),q=s=>document.querySelector(s),wait=async(fn)=>{for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setTimeout(r,25));}throw Error('Catalogue UI not reached');};
  const f=afv.modernFixture();S.store={settings:{...f.settings,maxVoice:false},fleet:[],feedback:[],accepted:[]};S.reports=f.reports;S.career=f.c;S.infos=f.info;setSim(false);await loadCompanyFleet();await loadHangar(true);
  afv.fixtureServiceReset();afv.fixtureAutoOfficial();afv.fixtureServiceAdmin(true);await refreshDemoAccess();window.confirm=()=>true;
  q('[data-tab="infos"]').click();q('[data-tab="planning"]').click();await wait(()=>S.serviceAccess?.admin===true&&!id('serviceDirection').hidden);
  // The actual catalogue is lazy-loaded only when Direction is opened.
  if(!id('serviceDirection').open)id('serviceDirection').querySelector(':scope > summary').click();
  await wait(()=>!id('flightAdmin').hidden&&!!id('faType'));
  const details=id('flightAdmin').closest('details');if(!details.open)details.querySelector(':scope > summary').click();
  await wait(()=>!!id('faType').getClientRects().length);
  const models=[...id('faType').options].map(o=>({code:o.value,label:o.text}));
  for(let i=0;i<models.length;i++){
    const m=models[i];id('faNum').value='LAT97'+i;id('faFrom').value='LFPG';id('faTo').value='LFBD';id('faDep').value='09:00';id('faBlock').value='80';id('faType').value=m.code;q('[data-fasave]').click();
    await wait(()=>afv.fixtureCatalogueRows().length===i+1&&!!q('[data-faedit="LAT97'+i+'"]'));
    if(!q('[data-faedit="LAT97'+i+'"]').closest('tr').innerText.includes(m.label))throw Error('Wrong model rendering '+m.code);
  }
  return {models:models.map(m=>m.code),saved:afv.fixtureCatalogueRows().map(r=>r.aircraft_type)};
 })()`);
 assert.deepEqual(result.models,['A319','A320','A321','A359','B738','B38M','B77W']);assert.deepEqual(result.saved,result.models);assert.deepEqual(errors,[]);
 console.log('PASS all seven Direction catalogue models displayed and saved through the actual Electron form, no network');
 clearTimeout(timer);app.exit(0);
}).catch(e=>{console.error(e);clearTimeout(timer);app.exit(1)});
