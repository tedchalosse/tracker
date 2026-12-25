'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict'),vm=require('node:vm');
const asar=require('@electron/asar');
const install=process.env.AFV_INSTALL_TEST_PATH,data=process.env.AFV_USERDATA_TEST_PATH;
assert.ok(install&&data&&path.basename(install)==='lat-rollback-install'&&path.basename(data)==='Air France Virtuel Tracker');
const packed=path.join(install,'resources','app.asar'),inside=p=>asar.extractFile(packed,p),version=JSON.parse(inside('package.json')).version;
const flight={key:'LAT-TEST',reg:'T-TEST',from:'LFPG',to:'LFQQ',type:'A320',depEst:1892500000000,arrEst:1892503000000};
const record={settings:{pilot:'Pilote fixture',simbrief:'fixture-id',volume:0.31,maxVoice:true,localVoice:'fixture',closeToTray:false,discord:false,liveShare:false},fleet:[{reg:'T-TEST',type:'A320'}],career:{accepted:['fixture'],active:'fixture'},genFlight:flight,genDay:[flight],genPilotMatricule:'LAT-FIXTURE',unknownFutureField:{retained:true}};
const storeFile=path.join(data,'donnees.json');
const fixture={
 'donnees.json':Buffer.from(JSON.stringify(record)),
 'rapports/2026-12-24-00-00-00_LFPG-LFQQ.json':Buffer.from(JSON.stringify({mode:'demo',from:'LFPG',to:'LFQQ',pilot:'Pilote fixture'})),
 'voix/fixture.dat':Buffer.from('fixture locale - no actual voice'),
 'planning/fixture.json':Buffer.from(JSON.stringify({flight})),
 'fond-perso.png':Buffer.from('fixture - not an actual image'),
 'vol-en-cours.json':Buffer.from(JSON.stringify({fixture:true}))
};
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
if(process.argv[2]==='prepare'){
 assert.equal(version,'1.2.2-test.41');
 assert.ok(!fs.existsSync(data));
 for(const [rel,b] of Object.entries(fixture)){const file=path.join(data,rel);fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,b);}
 console.log('Prepared isolated dummy user files; did not run app or contact backend');
}else{
 assert.equal(version,'1.2.2-test.42');
 for(const [rel,b] of Object.entries(fixture))assert.equal(hash(fs.readFileSync(path.join(data,rel))),hash(b),rel);
 const main=inside('src/main.js').toString('utf8');
 assert.equal(hash(Buffer.from(main)),hash(fs.readFileSync(path.join(__dirname,'../src/main.js'))));
 const section=main.slice(main.indexOf('const dataDir ='),main.indexOf('const reportsDir ='));
 assert.ok(section.includes('function loadStore()')&&section.includes('function saveStore()'));
 const mock={fs,path,app:{getPath:k=>{assert.equal(k,'userData');return data;}},recovery:require('../src/recovery')};
 const result=vm.runInNewContext(section+'\nloadStore(); saveStore(); JSON.stringify(store);',mock);
 const out=JSON.parse(result),saved=JSON.parse(fs.readFileSync(storeFile,'utf8'));
 assert.deepEqual(out,saved);
 for(const key of Object.keys(record)){if(key==='settings'){for(const k of Object.keys(record.settings))assert.deepEqual(saved.settings[k],record.settings[k]);}else assert.deepEqual(saved[key],record[key]);}
 for(const [rel,b] of Object.entries(fixture))if(rel!=='donnees.json')assert.equal(hash(fs.readFileSync(path.join(data,rel))),hash(b),rel);
 console.log('PASS real installed asar source/Test.41 load and save, known and extra fields retained, all report/planning/voice/other fixture bytes preserved');
}


