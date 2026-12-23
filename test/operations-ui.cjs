'use strict';
const {app,BrowserWindow,ipcMain}=require('electron');
const assert=require('node:assert/strict'),path=require('node:path');
const ops=require('../src/operations'),lat=require('../src/lat');
const timer=setTimeout(()=>app.exit(1),25000);
app.whenReady().then(async()=>{
 const now=Date.parse('2026-12-22T09:00:00Z');
 const known=ops.snapshot({now,hangar:{ok:true,fleet:[{reg:'F-HLAT',type:'A320',location:'LFPG',active:true,condition:90,minutes:1000,cycles:3,since_check:100,pending_maint:0,pending_hard:false,updated_at:new Date(now-30000).toISOString()}]},
 bookings:{ok:true,list:[]},live:{ready:true,list:[{id:'p1',pseudo:'TEST local',reg:'F-OTHR',phaseKnown:true,ph:4,atKnown:true,at:now-1000,cs:'LAT999',from:'LFPG',to:'LFBD'}]},
 stats:{ok:true,stats:{recent:[{pseudo:'TEST',flight_number:'LAT1002',dep:'LFPG',arr:'LFBD',on_time:false,delay_min:34,flown_at:new Date(now-60000).toISOString()}]}},
 program:{source:'serveur',list:lat.BUNDLED.flights}});
 const unknown=ops.snapshot({now,hangar:null,bookings:null,live:null,stats:null,program:null});
 let reads=0,historyReads=0;ipcMain.handle('operations-test:get',()=>reads++===0?known:unknown);
 ipcMain.handle('operations-test:history',(_e,reg,n)=>{historyReads++;assert.equal(reg,'F-HLAT');assert.equal(n,50);return {ok:true,reg,limit:50,list:[{kind:'maintenance',at:now-30000,note:'Grande visite simulée',minutes:180,before:80,after:100}]};});
 const win=new BrowserWindow({show:false,width:1240,height:800,webPreferences:{preload:path.join(__dirname,'operations-ui-preload.cjs'),contextIsolation:true,nodeIntegration:false,backgroundThrottling:false}});
 await win.loadFile(path.join(__dirname,'../renderer/index.html'));
 const state=await win.webContents.executeJavaScript(`(async()=>{
  const wait=async(test)=>{for(let i=0;i<40;i++){if(test())return;await new Promise(r=>setTimeout(r,25));}throw Error('État UI non atteint');};
  const get=id=>document.getElementById(id);
  document.querySelector('.nav[data-tab="operations"]').click();
  await wait(()=>get('opsSummary').textContent.includes('Montée à approche'));
  if(!get('tab-operations').classList.contains('on'))throw Error('Navigation impossible');
  if(!get('opsLive').textContent.includes('TEST local')||!get('opsDelays').textContent.includes('+34 min')||
     !get('opsFleet').textContent.includes('Disponible selon réservations')||!get('opsRotations').textContent.includes('F-HLAT')||
     !get('opsMaintenance').textContent.includes('Avant grande visite'))throw Error('Rubrique manquante');
  get('opsMaintenance').querySelector('[data-ops-history="F-HLAT"]').click();
  await wait(()=>get('opsHistory').textContent.includes('Grande visite simulée'));
  get('opsRefresh').click();
  await wait(()=>get('opsFleet').textContent.includes('Hangar partagé non disponible'));
  if(get('opsFleet').textContent.includes('F-HLAT')||get('opsRotations').textContent.includes('LAT100'))throw Error('Données anciennes affichées comme actuelles');
  return {tab:get('tab-operations').classList.contains('on'),unknown:get('opsSummary').textContent.includes('—')};
 })()`);
 assert.deepEqual(state,{tab:true,unknown:true});assert.equal(reads,2);assert.equal(historyReads,1);
 clearTimeout(timer);console.log('Electron : Centre des opérations réel, historique ciblé, état indisponible et navigation vérifiés (fixtures privées sans réseau).');app.exit(0);
}).catch(err=>{clearTimeout(timer);console.error(err);app.exit(1);});
