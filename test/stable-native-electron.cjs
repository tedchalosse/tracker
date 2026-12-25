'use strict';
const {app}=require('electron'),assert=require('node:assert/strict'),path=require('node:path'),{createRequire}=require('node:module');
app.on('window-all-closed',()=>{});const timer=setTimeout(()=>app.exit(1),45000);
app.whenReady().then(()=>{
 assert.equal(process.versions.electron,'45.8.2');
 const rq=process.env.QA_ASAR?createRequire(path.join(process.env.QA_ASAR,'package.json')):require;
 const sim=rq('node-simconnect');assert.equal(typeof sim.open,'function');assert.equal(typeof sim.RawBuffer,'function');
 const sherpa=rq('sherpa-onnx-node');assert.equal(typeof sherpa.OfflineTts,'function');
 const updaterPkg=rq.resolve('electron-updater/package.json'),uRequire=createRequire(updaterPkg);
 assert.equal(uRequire('semver/package.json').version,'7.8.6');
 const updated=rq('electron-updater');assert.ok(updated.autoUpdater,'Updater actual module');
 console.log('PASS actual Electron '+process.versions.electron+' Node '+process.versions.node+' arch '+process.arch+' SimConnect and sherpa native load, patched semver via updater, '+(process.env.QA_ASAR?'installed ASAR modules':'development modules')+' (no connection or synthesis)');
 clearTimeout(timer);app.exit(0);
}).catch(e=>{clearTimeout(timer);console.error(e);app.exit(1)});
