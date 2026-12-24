'use strict';
const {app,BrowserWindow,session,ipcMain}=require('electron');
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),os=require('node:os');
const pdf=require('../src/pilot-service-pdf'),dispatch=require('../src/service-dispatch');
const pause=ms=>new Promise(r=>setTimeout(r,ms)),timer=setTimeout(()=>app.exit(1),90000);
app.on('window-all-closed',()=>{});
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,cb)=>cb({cancel:true}));
 const docs=fs.mkdtempSync(path.join(os.tmpdir(),'lat-pdf-preview-'));try{
 const who='LAT999',now=Date.now(),MIN=60000,plane={reg:'F-ATRI',type:'A359',location:'LFPG',active:true,condition:96,since_check:300,pending_maint:0,pending_hard:false};
 const liveF={key:'LAT8201-fixture',number:'LAT8201',from:'LFPG',to:'CYUL',fromName:'Paris Charles de Gaulle',toName:'Montréal',type:'A359',reg:'F-ATRI',depEst:now+120*MIN,arrEst:now+560*MIN,scheduled:true,cat:'long',blockMin:440,plannedReg:'F-ATRI',official:true,review:false};
 const assignment={flight:liveF.number,date:new Date(liveF.depEst).toISOString().slice(0,10),departure:'LFPG',arrival:'CYUL',dep_at:new Date(liveF.depEst).toISOString(),arr_at:new Date(liveF.arrEst).toISOString(),reg:'F-ATRI',type:'A359',state:'planned',review:false};
 const program={source:{name:'programme de la compagnie',generatedAt:now,autoMode:'auto_official',autoEnabled:true,autoAssign:true},flights:[liveF],assignment:{status:'confirmed',readAt:now,rows:[assignment],qualifications:[{type:'A359',active:true}],availability:[]}};
 const hg={fleet:[plane],homeReadAt:now,bookingsKnown:true,bookings:[]},book={list:[],confirmedAt:now};
 let allowed=true,handler,external=[],externalPDF=0,returned=null;
 const main=fs.readFileSync(path.join(__dirname,'../src/main.js'),'utf8'),start=main.indexOf('  let servicePdfBusy=false;'),end=main.indexOf("  handlePilot('crew-roster:pdf'",start),code=main.slice(start,end);
 new Function('handlePilot','serviceWho','store','flight','flightStarting','serviceManual','serviceProgramView','serviceHangar','serviceBook','allReports','servicePdf','require','app','BrowserWindow','shell',code)(
 (name,h)=>{assert.equal(name,'pilot-service:pdf');handler=h;},()=>allowed?who:'',{settings:{pilot:'Pilote test local'},genPilotMatricule:null,genFlight:null,genDay:null},null,false,null,()=>program,{who,data:hg},{who,data:book},()=>[],pdf,()=>dispatch,{getPath:()=>docs},BrowserWindow,{openPath:async()=>{externalPDF++;throw Error('External PDF disallowed');},openExternal:async link=>{external.push(link);}});
 ipcMain.handle('test:service-pdf-preview',async(e,req)=>{returned=await handler(e,req);return returned;});
 const win=new BrowserWindow({show:false,useContentSize:true,width:1485,height:894,webPreferences:{preload:path.join(__dirname,'modern-ui-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:false,backgroundThrottling:false}});
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));await win.loadFile(path.join(__dirname,'../renderer/index.html'));
 await win.webContents.executeJavaScript(`(async()=>{const f=afv.modernFixture();S.store={settings:{...f.settings,maxVoice:false},fleet:[],feedback:[],accepted:[]};S.reports=f.reports;S.career=f.c;S.infos=f.info;setSim(false);await loadCompanyFleet();await loadHangar(true);await refreshDemoAccess();afv.fixtureServiceReset();afv.fixtureAutoOfficial();afv.fixturePdfViewer(true);document.querySelector('[data-tab="infos"]').click();document.querySelector('[data-tab="planning"]').click();for(let i=0;i<100&&!serviceModel()?.current;i++)await new Promise(r=>setTimeout(r,25));if(serviceModel()?.current?.number!=='LAT8201')throw Error('Affectation fixture absente');})()`);
 for(const [w,h] of [[1485,894],[1000,700],[700,620]]){
  win.setContentSize(w,h);await win.webContents.executeJavaScript(`(async()=>{document.querySelector('[data-service-pdf]').click();for(let i=0;i<180&&!document.getElementById('servicePdfPreview')?.open;i++)await new Promise(r=>setTimeout(r,25));const d=document.getElementById('servicePdfPreview'),f=d?.querySelector('iframe');if(!d?.open||!f||f.getAttribute('sandbox')!==''||!f.srcdoc.includes('LAT8201')||!f.srcdoc.includes('Porte départ : À confirmer')||f.srcdoc.includes('SIMULATION UNIQUEMENT'))throw Error('Aperçu intégré absent/inexact');if(d.getBoundingClientRect().width>innerWidth||d.getBoundingClientRect().height>innerHeight)throw Error('Aperçu déborde');})()`);
  assert.ok(returned?.ok&&returned?.dispatchOpened&&returned.previewMatricule===who);assert.ok(fs.readFileSync(returned.file).subarray(0,4).equals(Buffer.from('%PDF')));assert.equal(path.dirname(returned.file),path.join(docs,'Les Ailes Tricolores','Feuilles de service'));assert.equal(externalPDF,0);assert.equal(BrowserWindow.getAllWindows().length,1);const url=new URL(external.at(-1));assert.equal(url.origin,'https://dispatch.simbrief.com');assert.equal(url.searchParams.get('fltnum'),'8201');assert.equal(url.searchParams.get('reg'),'F-ATRI');assert.equal(url.searchParams.get('dest'),'CYUL');
  await pause(120);const frame=win.webContents.mainFrame.frames.find(f=>f.url==='about:srcdoc');assert.ok(frame,'Le document intégré est réellement chargé');assert.equal(await win.webContents.executeJavaScript("document.querySelector('#servicePdfPreview iframe').contentDocument===null"),true,'Frame non isolée après navigation');const body=await frame.executeJavaScript('document.body.innerText');assert.match(body,/Feuille de service pilote/);assert.match(body,/LAT8201/);assert.match(body,/À confirmer/);assert.match(body,/non destiné à l’exploitation aérienne réelle/);
  const out=path.join(__dirname,'../ui-validation/service-preview');fs.mkdirSync(out,{recursive:true});fs.writeFileSync(path.join(out,'service-preview-'+w+'.png'),(await win.webContents.capturePage()).toPNG());
  await win.webContents.executeJavaScript("document.querySelector('#servicePdfPreview button').click()");assert.equal(await win.webContents.executeJavaScript("!!document.getElementById('servicePdfPreview')"),false);
 }
 assert.equal(external.length,3);assert.equal(fs.readdirSync(path.join(docs,'Les Ailes Tricolores','Feuilles de service')).length,3);win.destroy();
 console.log('PASS actual renderer action, exact IPC, local PDF saved, sandboxed visible preview, close, no external PDF, SimBrief redirect, 3 sizes');
 }finally{ipcMain.removeHandler('test:service-pdf-preview');fs.rmSync(docs,{recursive:true,force:true});}
 clearTimeout(timer);app.exit(0);
}).catch(e=>{console.error(e);clearTimeout(timer);app.exit(1)});
