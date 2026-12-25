'use strict';
const {app,BrowserWindow,session}=require('electron'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
app.on('window-all-closed',()=>{});const timer=setTimeout(()=>app.exit(1),90000);
const dir=path.join(__dirname,'../ui-validation/menu-compact');fs.mkdirSync(dir,{recursive:true});
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,cb)=>cb({cancel:true}));
 const win=new BrowserWindow({show:false,useContentSize:true,width:1278,height:833,webPreferences:{preload:path.join(__dirname,'modern-ui-preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:false,backgroundThrottling:false}});
 win.webContents.setWindowOpenHandler(()=>({action:'deny'}));await win.loadFile(path.join(__dirname,'../renderer/index.html'));
 const run=s=>win.webContents.executeJavaScript(s),wait=ms=>new Promise(r=>setTimeout(r,ms));
 win.webContents.debugger.attach('1.3');const cdp=(a,b)=>win.webContents.debugger.sendCommand(a,b);
 await run(`(async()=>{const f=afv.modernFixture();S.store={settings:{...f.settings,maxVoice:false},fleet:[],feedback:[],accepted:[]};S.reports=f.reports;S.career=f.c;S.infos=f.info;setSim(false);await loadCompanyFleet();await loadHangar(true);await refreshDemoAccess();})()`);
 for(const [w,h] of [[1593,720],[1340,720],[1278,833],[700,620]]){
   await cdp('Emulation.setDeviceMetricsOverride',{width:w,height:h,deviceScaleFactor:1,mobile:false});await wait(300);
   const v=await run(`(()=>{const n=document.querySelector('.lat-primary-nav'),h=document.querySelector('.lat-topbar'),status=document.querySelector('.lat-top-status'),buttons=[...n.querySelectorAll('button')],r=e=>{const x=e.getBoundingClientRect();return {left:x.left,right:x.right,top:x.top,bottom:x.bottom,width:x.width,height:x.height}};return {w:innerWidth,h:innerHeight,nav:r(n),header:r(h),status:r(status),brand:r(document.querySelector('.lat-identity-brand')),buttons:buttons.map(b=>({...r(b),label:b.innerText.trim(),labelX:(()=>{const r=document.createRange();r.selectNodeContents(b);return r.getBoundingClientRect().left})()})),help:r(document.getElementById('latHelpToggle')),start:r(document.getElementById('btnGoFly')),justify:getComputedStyle(n).justifyContent}})()`);
   assert.equal(v.w,w);assert.equal(v.justify,w>=1321?'center':'space-between');assert.deepEqual(v.buttons.map(b=>b.label),['Accueil','Planning','Dispatch','Suivi ACARS','Compagnie','Réglages']);
   for(let i=1;i<v.buttons.length;i++){assert.ok(v.buttons[i].left>=v.buttons[i-1].right-1,JSON.stringify(v));if(w>=1321)assert.ok(v.buttons[i].left-v.buttons[i-1].right<=17,JSON.stringify(v));assert.ok(Math.abs(v.buttons[i].top-v.buttons[0].top)<2);}
   if(w>=1321){
     const mid=r=>(r.top+r.bottom)/2,navMid=(v.nav.left+v.nav.right)/2,buttonsMid=(v.buttons[0].left+v.buttons[5].right)/2;
     assert.ok(v.header.height<=71&&Math.abs(mid(v.brand)-mid(v.status))<3&&Math.abs(mid(v.nav)-mid(v.status))<3,JSON.stringify(v));
     assert.ok(Math.abs(navMid-buttonsMid)<3&&v.buttons[0].left>=v.brand.right&&v.buttons[5].right<=v.status.left,JSON.stringify(v));
   }else{assert.ok(v.nav.left<=25&&v.nav.top>=v.status.bottom-2&&v.buttons[5].right<=w+1,JSON.stringify(v));}
   assert.ok(v.help.width>0&&v.start.width>0&&v.start.right<=w+1&&v.header.right<=w+1,JSON.stringify(v));
   if(w===1593||w===1340||w===1278){const shot=await cdp('Page.captureScreenshot',{format:'png',clip:{x:0,y:0,width:w,height:h,scale:1},captureBeyondViewport:false,fromSurface:true});fs.writeFileSync(path.join(dir,'menu-compact-'+w+'.png'),Buffer.from(shot.data,'base64'));}
   console.log('PASS menu compact',w,v.buttons.map(b=>[b.label,Math.round(b.left),Math.round(b.right)]));
 }
 win.destroy();clearTimeout(timer);app.exit(0);
}).catch(e=>{clearTimeout(timer);console.error(e);app.exit(1)});
