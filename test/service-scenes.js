'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),vm=require('node:vm');
const scene=require('../src/scenes'),serviceScenes=require('../src/service-scenes'),assignmentRead=require('../src/service-assignment-read');
const fixed=Date.parse('2026-12-25T12:43:00Z'),who='LAT001',reg='F-HLAW',type='B38M';
let now=fixed;
class TestDate extends Date {static now(){return now;}}
const ts=t=>Date.parse('2026-12-25T'+t+':00Z'),iso=t=>new Date(t).toISOString();
const a={key:'LAT3146',number:'LAT3146',from:'LFPG',to:'ENGM',reg,plannedReg:reg,type,depEst:ts('13:26'),arrEst:ts('15:41'),blockMin:135,official:true,scheduled:true,review:false};
const b={...a,key:'LAT3147',number:'LAT3147',from:'ENGM',to:'LFPG',depEst:ts('17:28'),arrEst:ts('19:48'),blockMin:140};
const c={...a,key:'LAT3144',number:'LAT3144',from:'LFPG',to:'EKCH',depEst:ts('21:35'),arrEst:ts('23:30'),blockMin:115};
const own=f=>({flight:f.number,date:'2026-12-25',dep_at:iso(f.depEst),arr_at:iso(f.arrEst),departure:f.from,arrival:f.to,reg:f.reg,type:f.type,state:'planned',review:false});
const program=flights=>({source:{name:'programme de la compagnie',autoMode:'auto_official',generatedAt:now},flights,assignment:{status:'confirmed',readAt:now,rows:flights.map(own),qualifications:[{type,active:true}],availability:[]}});
const forecast=f=>({flight:f.number,departure:f.from,arrival:f.to,reg:f.reg,type:f.type,dep_at:iso(f.depEst),arr_at:iso(f.arrEst),occupied_until:iso(f.arrEst+50*60000),status:'forecast'});
// Oslo → Paris → Copenhagen, as shown on the actual daily duty sheet.
const rotationData={date:'2026-12-25',status:'assigned',rows:[forecast(b),forecast(c)],slot_end:'2026-12-26T04:41:00Z'};
let view=program([a]),book={confirmedAt:now,error:'',list:[{reg,mine:true,maint:false,until:a.arrEst+2*3600000}]};
const input={who,flight:a,view,book,data:rotationData,now};
const plan=serviceScenes.snapshot(input);
assert.deepEqual(plan?.airports,['LFPG','ENGM','EKCH']);
assert.deepEqual(plan.future.map(x=>x.number),['LAT3147','LAT3144']);
assert.equal(serviceScenes.snapshot({...input,book:{...book,confirmedAt:0}}),null);
assert.equal(serviceScenes.snapshot({...input,book:{...book,list:[{reg,mine:false,maint:false,until:a.arrEst}]}}),null);
assert.equal(serviceScenes.snapshot({...input,who:'AUTRE'}),null);
assert.equal(serviceScenes.snapshot({...input,flight:{...a,to:'XXXX'}}),null);
assert.equal(serviceScenes.snapshot({...input,data:{...rotationData,rows:[{...forecast(b),reg:'F-WRONG'}]}}),null);
assert.equal(serviceScenes.snapshot({...input,data:{...rotationData,rows:[forecast({...b,from:'XXXX'}),forecast(c)]}}),null);
assert.equal(serviceScenes.snapshot({...input,data:{...rotationData,rows:[forecast({...b,to:'../X'})]}}),null);
assert.equal(serviceScenes.snapshot({...input,view:{...view,assignment:{...view.assignment,rows:[{...own(a),review:true}]}}}),null);
const futureAssigned={...b,reg:'F-ATRC',plannedReg:'F-ATRC',type:'A320'};
const mixed=program([a,futureAssigned]);mixed.assignment.qualifications.push({type:'A320',active:true});
assert.deepEqual(serviceScenes.snapshot({...input,view:mixed,data:{...rotationData,rows:[forecast({...c,reg:'F-ATRC',type:'A320'})]}})?.airports,['LFPG','ENGM','EKCH'],'an independently verified own continuing sector can use another aircraft');
assert.equal(serviceScenes.nextPending(plan,who,a),true);assert.equal(serviceScenes.nextPending(plan,'LAT002',a),false);
assert.deepEqual(serviceScenes.fallback(who,b,plan).airports,['LFPG','ENGM','EKCH']);

// Real code through the main-process gen:pick entry point and real local
// junctions. No real simulator, network or Community directory is accessed.
const root=fs.mkdtempSync(path.join(os.tmpdir(),'lat-duty-scenes-'));
const community=path.join(root,'Packages','Community'),lib=path.join(root,'Lib');
fs.mkdirSync(community,{recursive:true});
function pkg(name,title){const dir=path.join(lib,name);fs.mkdirSync(dir,{recursive:true});fs.writeFileSync(path.join(dir,'manifest.json'),JSON.stringify({title,content_type:'SCENERY'}));fs.writeFileSync(path.join(dir,'layout.json'),'{}');return dir;}
const paris=pkg('scenery-lfpg','Paris LFPG'),oslo=pkg('scenery-engm','Oslo ENGM'),cph=pkg('scenery-ekch','Copenhagen EKCH'),nice=pkg('scenery-lfmn','Nice LFMN');
fs.symlinkSync(paris,path.join(community,'scenery-lfpg'),'junction'); // Addons Linker - never owned
fs.symlinkSync(nice,path.join(community,'scenery-lfmn'),'junction'); // unrelated
const real={...scene,communityDir:()=>community,libraries:()=>[lib]};
const source=fs.readFileSync(path.join(__dirname,'../src/main.js'),'utf8');
const range=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)+1));
const handlers={},events=[],timers=[],calls=[];
let response=rotationData,hook=null,reports=[];
const store={settings:{scenesAuto:true},genFlight:null,genPilotMatricule:null,sceneLinks:[],genDay:null};
const pilotAccess={allowed:true,state:{matricule:who}};
const ctx=vm.createContext({require:x=>x==='./scenes'?real:x==='./service-scenes'?serviceScenes:require(x),store,pilotAccess,Date:TestDate,path,flight:null,flightStarting:false,recoveryBlocked:false,
 sim:{connected:false},saveStore(){},send:(ch,d)=>events.push([ch,d]),setTimeout:f=>{timers.push(f)},handlePilot:(name,cb)=>handlers[name]=cb,discordDayPush(){},
 cancellation:require('../src/flight-cancellation'),serviceAssignments:assignmentRead,serviceProgramView:()=>view,get serviceBook(){return {who,data:book}},allReports:()=>reports,
 assignmentPortal:{request:async(c,action,args)=>{calls.push([action,args]);if(hook)await hook();return {ok:true,data:response};}},chat:{},chatProfile(){},opWithin:async f=>f(),opStill:w=>pilotAccess.allowed&&pilotAccess.state.matricule===w});
vm.runInContext(range("const scenes = require('./scenes');","// Vol en pause")+range("  // This helper runs only for our exact selected official sector.","  // date locale du PC")+range("  handlePilot('gen:pick',","  let servicePdfBusy=false;"),ctx);
const flush=()=>{while(timers.length)timers.shift()()};
const linked=name=>scene.isLink(path.join(community,'scenery-'+name));
(async()=>{
 try{
  const result=await handlers['gen:pick']({},a);flush();
  assert.equal(result.number,'LAT3146');
  assert.equal(result.officialAssignment?.number,'LAT3146');assert.equal(result.officialAssignment?.owner,who);
  assert.deepEqual(calls.map(x=>x[0]),['rotation-today'],'only read rotation RPC');
  assert.equal(store.genDay,null,'forecast not an automatically booked legacy day');
  assert.deepEqual(Array.from(store.sceneDuty.airports),['LFPG','ENGM','EKCH']);
  assert.ok(linked('lfpg')&&linked('engm')&&linked('ekch')&&linked('lfmn'));
  assert.deepEqual(Array.from(store.sceneLinks,x=>x.icao),['ENGM','EKCH'],'only links created by tracker');
  assert.equal(events.at(-1)[1].scope,'rotation');
  assert.equal(events.at(-1)[1].removed.length,0);
  // Actual arrival: keep all prepared airports and read revised forecast
  // before the next confirmed flight. No real bookings are created.
  now=ts('16:00');view=program([a]);store.genFlight.doneAt=now;
  reports=[{mode:'sim',pilotMatricule:who,companyReg:reg,plannedKey:a.key,from:a.from,to:a.to,recoveryId:'arrived',date:iso(now)}];
  assert.ok(serviceScenes.nextPending(store.sceneDuty,who,store.genFlight));
  const refreshed=vm.runInContext('applyServiceScenery',ctx)(who,store.genFlight,{...rotationData,status:'escale'},true);flush();
  assert.equal(refreshed,true);
  assert.ok(linked('engm')&&linked('ekch'),'scenery retained between sectors');
  view=program([a,b]);book={confirmedAt:now,error:'',list:[{reg,mine:true,maint:false,until:b.arrEst+3600000}]};response={...rotationData,rows:[forecast(c)]};
  await handlers['gen:pick']({},b);flush();
  assert.deepEqual(Array.from(store.sceneDuty.airports),['LFPG','ENGM','EKCH']);
  assert.ok(linked('engm')&&linked('ekch'),'already preloaded junctions are not removed/recreated');
  // No filesystem change while a real/recovering flight is active.
  const before=JSON.stringify(store.sceneLinks);
  ctx.flight={mode:'sim'};
  vm.runInContext('scenesApply(["LFPG"]);scenesRelease()',ctx);flush();assert.equal(JSON.stringify(store.sceneLinks),before);
  ctx.flight=null;ctx.recoveryBlocked=true;
  vm.runInContext('scenesApply(["LFPG"]);scenesRelease()',ctx);flush();assert.equal(JSON.stringify(store.sceneLinks),before);
  ctx.recoveryBlocked=false;
  // A stale timer or changed pilot must not apply any package.
  vm.runInContext('scenesApply(["LFPG"]);',ctx);ctx.flightStarting=true;flush();assert.equal(JSON.stringify(store.sceneLinks),before);ctx.flightStarting=false;
  const n=calls.length;hook=()=>{pilotAccess.state.matricule='LAT002';};
  await handlers['gen:pick']({},b);flush();assert.equal(calls.length,n+1);assert.equal(JSON.stringify(store.sceneLinks),before);
  pilotAccess.state.matricule=who;hook=null;store.settings.scenesAuto=false;
  const n2=calls.length;await handlers['gen:pick']({},b);flush();assert.equal(calls.length,n2);assert.equal(JSON.stringify(store.sceneLinks),before);
  store.settings.scenesAuto=true;
  // Confirmed duty end removes tracker-owned links only.
  vm.runInContext('scenesRelease()',ctx);flush();
  assert.ok(linked('lfpg')&&linked('lfmn'));assert.ok(!linked('engm')&&!linked('ekch'));
  assert.ok(fs.existsSync(oslo)&&fs.existsSync(cph),'original package directories untouched');
  // Direct community packages are reported as already installed even if not
  // in the optional library, and missing airport scenes are explicit.
  const d=real.activate(['LFPG','ESSA'],community,[],[],{community:real.scan([community],2)});
  assert.equal(d.already[0].icao,'LFPG');assert.deepEqual(d.missing,['ESSA']);
  assert.match(source,/nextPending\(store\.sceneDuty,store\.genPilotMatricule,g\)/);
  assert.match(source,/action==='rotation-today'&&result\?\.ok&&serviceScenes\.matchesDuty/);
  console.log('PASS real gen:pick full LFPG–ENGM–LFPG–EKCH scenery, own forecast, real junctions, continuation, stale identity, active flight, disabled setting and explicit missing packages. No live MSFS.');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
})().catch(err=>{console.error(err);process.exitCode=1;});
