'use strict';
const {app,BrowserWindow,ipcMain}=require('electron');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const vm=require('node:vm');
const root=path.join(__dirname,'..');
const {setTimeout:delay}=require('node:timers/promises');
const timeout=setTimeout(()=>app.exit(1),45000);
async function until(fn){for(let i=0;i<60;i++){if(await fn())return;await delay(100);}throw Error('État fenêtre non atteint');}
app.on('window-all-closed',()=>{});
app.whenReady().then(async()=>{
  const text=fs.readFileSync(path.join(root,'src/main.js'),'utf8');
  const start=text.indexOf('  const detWins ='),end=text.indexOf("  listenPilot('max:action'",start);
  assert.ok(start>=0&&end>start);
  const closed=[];
  const ctx=vm.createContext({require, BrowserWindow,path,__dirname:path.join(root,'src'),store:{settings:{}},saveStore(){},
    send:(name,kind)=>{if(name==='brief:closed')closed.push(kind);},listenPilot:(name,fn)=>ipcMain.on(name,fn)});
  vm.runInContext(text.slice(start,end)+'; this.openBrief=openBrief; this.windows=detWins;',ctx);
  for(const kind of ['brief','vol']){
    ctx.openBrief(kind);
    const win=ctx.windows[kind];
    await until(()=>!win.webContents.isLoading()&&win.isVisible());
    win.show();
    const before=await win.webContents.executeJavaScript("document.getElementById('minimize').nextElementSibling.id");
    assert.equal(before,'close');
    assert.equal(win.isMinimizable(),true);
    await win.webContents.executeJavaScript("document.getElementById('minimize').click()");
    await until(()=>win.isMinimized());
    assert.equal(win.isDestroyed(),false);
    assert.deepEqual(closed,[]);
    ipcMain.emit('brief:push',{}, {kind,sub:'LAT5403',html:'<div>Valeurs live</div>'});
    ctx.openBrief(kind);
    assert.equal(ctx.windows[kind],win);
    await until(()=>!win.isMinimized());
    await until(async()=>await win.webContents.executeJavaScript("document.getElementById('body').textContent.includes('Valeurs live')"));
    assert.deepEqual(closed,[]);
  }
  ctx.windows.brief.close();ctx.windows.vol.close();
  await until(()=>closed.length===2);
  assert.deepEqual(closed,['brief','vol']);
  clearTimeout(timeout);console.log('Briefing + Tracker : réduire, garder le suivi, restaurer, fermer OK');app.exit(0);
}).catch(e=>{console.error(e);clearTimeout(timeout);app.exit(1);});
