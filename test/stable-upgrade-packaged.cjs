'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),assert=require('node:assert/strict'),asar=require('@electron/asar'),crypto=require('node:crypto');
const mode=process.argv[2],asarPath=process.env.QA_ASAR,profile=process.env.QA_PROFILE;
assert.ok(asarPath&&profile);
const pkg=JSON.parse(asar.extractFile(asarPath,'package.json').toString('utf8')),v=mode==='prepare'?'1.2.2':'2.0.0';assert.equal(pkg.version,v);assert.equal(pkg.name,'air-france-virtuel-tracker');if(pkg.build?.publish){assert.equal(pkg.build.publish[0].repo,'tracker');assert.equal(pkg.build.publish[0].releaseType,'release');}
const channelMod={exports:{}};new Function('require','module','exports',asar.extractFile(asarPath,'src/channels.js').toString('utf8'))(name=>{assert.equal(name,'../package.json');return pkg;},channelMod,channelMod.exports);
const updater={setFeedURL(f){this.feed=f;},set channel(c){this.current=c;this.allowDowngrade=true;}};
assert.equal(channelMod.exports.configure(updater),'https://github.com/tedchalosse/tracker/releases/latest/download/LesAilesTricolores-Tracker-Setup.exe');
assert.deepEqual(updater.feed,{provider:'github',owner:'tedchalosse',repo:'tracker'});assert.equal(updater.current,'latest');assert.equal(updater.allowPrerelease,false);assert.equal(updater.allowDowngrade,false);
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'lat-packaged-resume-'));
try{
 for(const name of ['recovery.js','geo.js',...(mode==='verify'?['update-guard.js']:[])])fs.writeFileSync(path.join(temp,name),asar.extractFile(asarPath,'src/'+name));
 const recovery=require(path.join(temp,'recovery.js')),file=path.join(profile,'vol-en-cours.json');
 const pilot='PILOTE QA FICTIF',matricule='LAT999',id='3ab10000-1111-4333-8000-111111111111',title='iFly 737 MAX fixture',flightDate=Date.now();
 if(mode==='prepare'){
  fs.mkdirSync(profile,{recursive:true});
  for(const [rel,value] of Object.entries({'donnees.json':JSON.stringify({settings:{pilot,simbrief:'',volume:0.47,announcements:false},fleet:[],reports:[],career:{accepted:[],active:null}}),'rapports/qa.json':JSON.stringify({id:'rapport-qa',distance:123}),'voix/qa.txt':'voix locale de test','planning/qa.txt':'planning de test','journal-qa.json':JSON.stringify({flights:[{id:'fixture',status:'complete'}]})})){const f=path.join(profile,rel);fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,value);}
  const last={lat:52,lon:5,alt:18000,title,time:200,onGround:false,gs:340};
  const fixture={id,mode:'sim',title,pilot,pilotMatricule:matricule,plan:{origin:{icao:'LFPG'},destination:{icao:'ENGM'},callsign:'LAT999'},aircraft:'F-QA00',log:[],engine:{phase:4,flags:{},warnAt:{},last,lastAirborne:last,stats:{takeoff:flightDate-600000}},offset:0};
  recovery.atomic(file,recovery.snapshot(fixture,flightDate,v,{}));
  assert.equal(recovery.read(file,Date.now()).id,id);
  console.log('PASS actual installed Stable 1.2.2 updater chooses Stable/latest; authentic old ASAR recovery snapshot created in synthetic profile');
 }else{
  const before=fs.readFileSync(file),st=recovery.read(file,Date.now());assert.equal(st.id,id);assert.equal(st.version,'1.2.2');assert.equal(st.pilotMatricule,matricule);assert.equal(st.plan.destination.icao,'ENGM');assert.equal(st.engine.phase,4);
  const gate=new recovery.Gate({last:st.engine.last,title:st.title,plan:st.plan,expired:st.expired});
  assert.equal(gate.observe({...st.engine.last,title:'different'}),false);assert.equal(gate.observe({...st.engine.last,time:201}),false);assert.equal(gate.observe({...st.engine.last,time:202}),true);
  const guard=require(path.join(temp,'update-guard.js'));assert.match(guard.reason({readCheckpoint:()=>recovery.read(file,Date.now())}),/à reprendre/);assert.deepEqual(fs.readFileSync(file),before);
  assert.ok(!fs.existsSync(path.join(profile,'annulations-vol.json')));
  const packaged=asar.listPackage(asarPath).map(p=>p.replace(/\\/g,'/').replace(/^\//,''));
  assert.ok(!packaged.some(p=>/^(test|supabase|ui-validation|\.github)(\/|$)/.test(p)),'Test/SQL/private build artifacts must not ship');
  assert.ok(!packaged.some(p=>/^node_modules\/(?:tar|electron-builder|app-builder-lib|cross-spawn)(?:\/|$)/.test(p)),'Build-only vulnerable archive tooling must not ship');
  const source=packaged.filter(p=>/^(src|renderer)\//.test(p)&&/\.(js|json|html|css|txt)$/.test(p));
  const suspicious=[];
  for(const p of source){const archivePath=path.normalize(p);if(asar.statFile(asarPath,archivePath).files)continue;const s=asar.extractFile(asarPath,archivePath).toString('utf8');if(/\b(?:ghp_|github_pat_|gho_|ghu_|ghs_|ghr_)[A-Za-z0-9_]{20,}|-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----|https?:\/\/(?:www\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_.-]{20,}|\bsb_secret_[A-Za-z0-9_-]{20,}/.test(s))suspicious.push(p);
   for(const jwt of s.match(/\beyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}/g)||[]){try{if(JSON.parse(Buffer.from(jwt.split('.')[1],'base64url')).role!=='anon')suspicious.push(p)}catch(_){suspicious.push(p)}}
  }
  assert.deepEqual([...new Set(suspicious)],[],'Sensitive token pattern(s) in packaged source; review filenames only');
  const suspectPath=packaged.filter(p=>/^(?:src|renderer)\//.test(p)&&/(?:^|\/)(?:\.env(?:$|\.)|[^/]*\.(?:pem|pfx|p12|key|bak|dump|sql|log))$/.test(p));assert.deepEqual(suspectPath,[]);
  console.log('PASS actual installed Stable 2.0.0 chooses Stable/latest; old recovery data read byte-for-byte, two-frame gate, updater protection, no cancellation, packaged source scan '+source.length+' text files');
 }
}finally{fs.rmSync(temp,{recursive:true,force:true});}
