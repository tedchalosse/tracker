'use strict';
const {app,BrowserWindow,session}=require('electron'),assert=require('node:assert/strict'),path=require('node:path');
app.on('window-all-closed',()=>{});const timer=setTimeout(()=>app.exit(1),90000);
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,cb)=>cb({cancel:true}));
 const win=new BrowserWindow({show:false,width:1485,height:894,webPreferences:{preload:path.join(__dirname,'modern-ui-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:false,backgroundThrottling:false}});
 await win.loadFile(path.join(__dirname,'../renderer/index.html'));
 const result=await win.webContents.executeJavaScript(`(async()=>{try{
 const q=s=>document.querySelector(s),id=s=>document.getElementById(s),wait=async(fn)=>{for(let i=0;i<200;i++){if(fn())return;await new Promise(r=>setTimeout(r,25));}throw Error('timeout '+id('pilotService').textContent);};
 const f=afv.modernFixture();S.store={settings:{...f.settings,maxVoice:false},fleet:[],feedback:[],accepted:[]};S.reports=f.reports;S.career=f.c;S.infos=f.info;setSim(false);await loadCompanyFleet();await loadHangar(true);await refreshDemoAccess();
 async function prepareFixture(){afv.fixtureServiceReset();S.gen.flight=null;S.gen.day=null;S.gen.sheetOwn=false;S.plan=null;afv.fixtureAutoOfficial();await showTab('planning');await loadPlanning(true,false);await wait(()=>!!q('[data-service-cancel]')&&!q('[data-service-cancel]').disabled);}
 await prepareFixture();
 const before=serviceModel().current,requests=()=>afv.fixtureAssignmentCalls().filter(x=>x.action==='release-own');
 if(before.kind!=='assignment'||!before.number||before.localPrepared)throw Error('unreserved fixture absent');
 window.confirm=()=>false;q('[data-service-cancel]').click();await new Promise(r=>setTimeout(r,100));if(requests().length)throw Error('Cancel dialog made request despite refusal');
 window.confirm=()=>true;afv.fixtureReleaseOwnMode('offline');q('[data-service-cancel]').click();await wait(()=>!S.serviceBusy&&id('pilotService').textContent.includes('Module d’affectation non installé'));
 if(serviceModel().current.number!==before.number||requests().length!==1)throw Error('Unconfirmed server cancellation removed flight');
 afv.fixtureReleaseOwnMode('ready');q('[data-service-cancel]').click();await wait(()=>!S.serviceBusy&&id('pilotService').textContent.includes('Affectation '+before.number+' annulée'));
 if(serviceModel().assignments.length||serviceModel().current?.number===before.number||requests().length!==2||requests()[1].payload.bookingUntil!==null)throw Error('Unreserved flight still visible or unexpected booking');
 await loadPlanning(true,false);if(serviceModel().current?.number===before.number)throw Error('Released flight reappeared');
 await prepareFixture();
 const booked=serviceModel().current;await afv.fleetTake(booked.reg,booked.arrEst+7200000);await afv.genPick(booked);await loadPlanning(true,false);await wait(()=>serviceModel().current?.localPrepared&&!!q('[data-service-cancel]'));
 q('[data-service-cancel]').click();await wait(()=>!S.serviceBusy&&id('pilotService').textContent.includes('Affectation '+booked.number+' annulée'));
 if(serviceModel().current?.number===booked.number||S.gen.flight||S.plan2.book.list.some(x=>x.mine)||requests().length!==1||Date.parse(requests()[0].payload.bookingUntil)!==booked.arrEst+7200000)throw Error('Exact booking/local selection not cleared');
 await prepareFixture();afv.fixtureReviewAssignment(true);await loadPlanning(true,false);await wait(()=>!!q('[data-service-review-cancel]')&&!q('[data-service-review-cancel]').disabled);
 const review=serviceModel().reviewedAssignments[0];if(serviceModel().current||review.kind!=='assignment-review'||!id('pilotService').textContent.includes('Affectations à revoir'))throw Error('Invalid assignment hidden');
 q('[data-service-review-cancel]').click();await wait(()=>!S.serviceBusy&&id('pilotService').textContent.includes('Affectation '+review.number+' annulée'));
 if(serviceModel().reviewedAssignments.length||q('[data-service-review-cancel]')||requests().length!==1)throw Error('Reviewed assignment not released');
 return {ok:true};
 }catch(e){return {ok:false,error:String(e?.stack||e)};}})()`);
 assert.ok(result.ok,JSON.stringify(result));console.log('PASS explicit cancellation, no request on refusal, safe missing RPC, unreserved and exact booked assignment, confirmed refresh');clearTimeout(timer);app.exit(0);
}).catch(e=>{console.error(e);clearTimeout(timer);app.exit(1);});
