'use strict';
const {app,BrowserWindow,session}=require('electron'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
app.on('window-all-closed',()=>{});const timer=setTimeout(()=>app.exit(1),90000);
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,cb)=>cb({cancel:true}));
 const win=new BrowserWindow({show:false,useContentSize:true,width:1278,height:833,webPreferences:{preload:path.join(__dirname,'modern-ui-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:false,backgroundThrottling:false}});
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));await win.loadFile(path.join(__dirname,'../renderer/index.html'));
 const run=s=>win.webContents.executeJavaScript(s);
 await run(`(async()=>{const f=afv.modernFixture();S.store={settings:{...f.settings,maxVoice:false},fleet:[],feedback:[],accepted:[]};S.reports=f.reports;S.career=f.c;S.infos=f.info;setSim(false);await loadCompanyFleet();await loadHangar(true);await refreshDemoAccess();afv.fixtureServiceReset();afv.fixtureAutoOfficial();window.confirm=()=>true;document.querySelector('.lat-primary-nav [data-lat-open="service"]').click();const wait=async(f)=>{for(let i=0;i<200;i++){if(f())return;await new Promise(r=>setTimeout(r,25));}throw Error('timeout '+S.serviceMessage)};await wait(()=>document.querySelector('[data-service-assigned]')&&!document.querySelector('[data-service-assigned]').disabled);document.querySelector('[data-service-assigned]').click();await wait(()=>S.gen.sheetOwn&&serviceModel()?.current?.booking==='confirmed'&&!S.serviceBusy);clearInterval(S.nextPoll);S.sbWatch=null;S.plan=null;S.plan2.dayErr='Plan pas encore reçu';renderPilotService();afv.fixtureDossierMode('wrong');document.querySelector('[data-dayload]').click();await wait(()=>!S.flightDossierBusy&&S.serviceMessage.includes('immatriculation F-WRONG'));document.getElementById('pilotSupportDetails').open=true;})()`);
 assert.equal(await run("document.getElementById('supportCode').value"),'OFP_REG');
 assert.equal(await run("afv.fixtureAssignmentCalls().filter(x=>x.action==='support-report').length"),0);
 await run("document.querySelector('[data-support-send]').click()");
 assert.equal(await run("afv.fixtureAssignmentCalls().filter(x=>x.action==='support-report').length"),0,'synthetic click must not send report');
 assert.equal(await run("document.getElementById('pilotSupportDirection').hidden"),true);
 assert.equal(await run("afv.fixtureServiceStatus().calls.filter(x=>x==='fleetTake').length"),1);
 win.show();win.focus();
 async function trusted(sel){
 const pos=await run(`(()=>{const b=document.querySelector(${JSON.stringify(sel)});b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect();return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)};})()`);
 await new Promise(r=>setTimeout(r,150));win.webContents.sendInputEvent({type:'mouseMove',...pos});win.webContents.sendInputEvent({type:'mouseDown',...pos,button:'left',clickCount:1});win.webContents.sendInputEvent({type:'mouseUp',...pos,button:'left',clickCount:1});
 }
 const out=path.join(__dirname,'../ui-validation/pilot-support');fs.mkdirSync(out,{recursive:true});
 await trusted('[data-support-send]');
 await run(`(async()=>{for(let i=0;i<120;i++){if(document.getElementById('pilotSupportDetails').innerText.includes('Diagnostic transmis'))return;await new Promise(r=>setTimeout(r,25));}throw Error('No confirmed report')})()`);
 const sent=await run("afv.fixtureAssignmentCalls().filter(x=>x.action==='support-report')");assert.equal(sent.length,1);assert.deepEqual(Object.keys(sent[0].payload).sort(),['code','day','flight','reg']);assert.equal(sent[0].payload.code,'OFP_REG');assert.equal(await run("Boolean(S.flight)"),false);
 fs.writeFileSync(path.join(out,'pilot-support.png'),(await win.webContents.capturePage()).toPNG());
 await run("afv.fixtureServiceAdmin(true);");await run("loadPlanning(true,false)");
 await run("document.getElementById('serviceDirection').open=true;document.getElementById('pilotSupportDirection').open=true");
 await trusted('#pilotSupportDirectionLoad');
 await run(`(async()=>{for(let i=0;i<120;i++){if(document.getElementById('pilotSupportDirectionRows').innerText.includes('LAT999'))return;await new Promise(r=>setTimeout(r,25));}throw Error('No Direction report')})()`);
 assert.equal(await run("getComputedStyle(document.querySelector('#pilotSupportDirectionRows .service-offer b')).color"),'rgb(24, 63, 109)');
 await run("document.querySelector('#pilotSupportDirectionRows .service-offer').scrollIntoView({block:'center'})");await new Promise(r=>setTimeout(r,150));
 fs.writeFileSync(path.join(out,'direction-support.png'),(await win.webContents.capturePage()).toPNG());
 await trusted('[data-support-resolve]');
 await run(`(async()=>{for(let i=0;i<120;i++){if(document.getElementById('pilotSupportDirectionRows').innerText.includes('Résolu'))return;await new Promise(r=>setTimeout(r,25));}throw Error('Report not resolved')})()`);
 assert.equal(await run("afv.fixtureAssignmentCalls().filter(x=>x.action==='support-resolve').length"),1);
 console.log('PASS voluntary trusted pilot report, exact payload, authorized Direction read and resolve');win.destroy();clearTimeout(timer);app.exit(0);
}).catch(e=>{clearTimeout(timer);console.error(e);app.exit(1)});
