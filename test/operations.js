'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const ops=require('../src/operations'),lat=require('../src/lat'),{cleanEntry}=require('../src/live');
const now=Date.parse('2026-12-22T09:00:00Z'),MIN=60000;
assert.equal(cleanEntry({id:'x',lat:49,lon:2}).atKnown,false);
assert.equal(cleanEntry({id:'x',lat:49,lon:2,at:now,ph:null}).phaseKnown,false);
assert.equal(cleanEntry({id:'x',lat:49,lon:2,at:now,ph:4}).atKnown,true);
assert.equal(cleanEntry({id:'x',lat:49,lon:2,at:now,ph:4}).phaseKnown,true);
const aircraft=(reg,type,location,extra={})=>({reg,type,location,active:true,condition:97,minutes:1200,cycles:7,since_check:600,pending_maint:0,pending_hard:false,updated_at:'2026-12-21T18:00:00Z',...extra});
const contact=(id,reg,extra={})=>({id,reg,pseudo:'Pilote '+id,cs:'LAT123',from:'LFPG',to:'LFBD',ac:'A320',ph:4,phaseKnown:true,atKnown:true,at:now-10000,lat:11,lon:12,...extra});
const h={ok:true,fleet:[
  aircraft('F-HLAT','A320','LFPG'),
  aircraft('F-ATRI','A359','LFPG',{since_check:1100,minutes:1200}),
  aircraft('F-BUSY','A321','LFQQ'),
  aircraft('F-MAINT','A319','LFBO'),
  aircraft('F-UNKN','B738','LFPG',{condition:null}),
  aircraft('F-GRND','B77W','LFPG',{condition:55}),
  aircraft('F-HARD','B38M','LFPG',{pending_hard:true,pending_maint:20}),
  aircraft('F-GONE','A320','LFPG',{active:false}),
  aircraft('F-DUE','A320','LFPG',{minutes:9000,since_check:9000}),
  aircraft('F-PRES','A320','LFPG')
]};
const b={ok:true,list:[{reg:'F-BUSY',maint:false,until:now+60*MIN},{reg:'F-MAINT',maint:true,until:now+60*MIN}]};
const live={ready:true,list:[contact('a','F-PRES'),contact('b','F-BUSY',{ph:1}),contact('c','F-HLAT',{at:now-ops.LIVE_STALE-1}),
  contact('d','F-HLAT',{atKnown:false}),contact('e','F-HLAT',{at:now+20*MIN}),
  contact('f','',{phaseKnown:false}),contact('z','F-HLAT'),contact('z','F-ATRI')]};
const stats={ok:true,stats:{recent:[
 {pseudo:'Pilote d',flight_number:'LAT900',dep:'LFPG',arr:'LFBD',delay_min:52,on_time:false,flown_at:'2026-12-22T08:30:00Z'},
 {pseudo:'Pilote e',flight_number:'LAT901',dep:'LFBD',arr:'LFPG',delay_min:null,on_time:null,flown_at:'2026-12-22T08:20:00Z'},
 {pseudo:'Pilote f',flight_number:'LAT902',dep:'LFBD',arr:'LFPG',delay_min:5,on_time:true,flown_at:'2026-12-22T08:10:00Z'}]}};
const program={source:'serveur',list:lat.BUNDLED.flights};
const result=ops.snapshot({hangar:h,bookings:b,live,stats,program,now});
assert.equal(result.live.list.length,3);assert.equal(result.live.ignored,4);
assert.ok(result.live.list.find(x=>x.pilot==='Pilote f').phase===null);
assert.ok(result.live.list.every(x=>!('id' in x)&&!('lat' in x)&&!('lon' in x)));
assert.equal(result.delays.list.length,1);assert.equal(result.delays.checked,2);assert.equal(result.delays.list[0].delay,52);
const status=reg=>result.fleet.list.find(a=>a.reg===reg);
assert.equal(status('F-HLAT').status,'available');assert.equal(status('F-BUSY').status,'reserved');
assert.equal(status('F-MAINT').status,'maintenance');assert.equal(status('F-UNKN').status,'unknown');
assert.equal(status('F-GRND').status,'grounded');assert.equal(status('F-PRES').status,'conflict');
assert.equal(status('F-HARD').eligible,false);assert.equal(status('F-DUE').eligible,false);assert.equal(status('F-GONE').status,'retired');
assert.ok(status('F-HARD').maintenance.flags.some(x=>x.text.includes('atterrissage')));
assert.ok(status('F-DUE').maintenance.flags.some(x=>x.text.includes('150 h')));
assert.equal(result.rotations.list.length,2);
assert.ok(result.rotations.list.some(a=>a.reg==='F-HLAT'&&a.legs.length>=2),'rotation A320 réelle du générateur');
assert.ok(result.rotations.list.some(a=>a.reg==='F-ATRI'&&a.legs.length>=2),'rotation A350 réelle du générateur');
for(const type of ['A319','A320','A321','A359','B738','B38M','B77W']){
 const allType=ops.snapshot({hangar:{ok:true,fleet:[aircraft('F-TYPE',type,'LFPG')]},bookings:{ok:true,list:[]},live:{ready:true,list:[]},stats,program,now});
 assert.ok(allType.rotations.list.some(a=>a.reg==='F-TYPE'&&a.legs?.length>=1),type+' rotation compatible');
}
const proposals=[];
for(const r of result.rotations.list){
 if(!r.legs)continue;
 assert.equal(r.legs[0].from,r.from);
 for(let i=0;i<r.legs.length;i++){
   const l=r.legs[i]; assert.equal(l.type,r.type);assert.ok(l.arrEst>l.depEst&&l.depEst>=now&&l.arrEst<=now+ops.MAX_PLAN);
   if(i){assert.equal(l.from,r.legs[i-1].to);assert.ok(l.depEst-r.legs[i-1].arrEst>=45*MIN);}
   assert.ok(!proposals.some(p=>p.number===l.number&&l.depEst<p.arrEst&&p.depEst<l.arrEst),'pas de conflit horaire même numéro');
   proposals.push(l);
 }
}
assert.ok(!result.rotations.list.some(x=>x.reg==='F-GONE'||x.reg==='F-BUSY'||x.reg==='F-HARD'||x.reg==='F-DUE'));
const failed=ops.snapshot({hangar:h,bookings:{ok:false},live:{ready:false,list:live.list},stats:{ok:false},program,now});
assert.equal(failed.live.ok,false);assert.equal(failed.delays.ok,false);assert.equal(failed.fleet.bookingsOk,false);
assert.ok(!failed.fleet.list.some(a=>a.status==='available'));assert.equal(failed.rotations.ok,false);
assert.equal(ops.bookingIndex({ok:true,list:[{reg:null,maint:false,until:now+MIN}]},now).ok,false);
assert.equal(ops.snapshot({hangar:h,bookings:{ok:true,list:[{reg:'F-HLAT',maint:false,until:null}]},live,stats,program,now}).fleet.list.find(x=>x.reg==='F-HLAT').status,'unknown');
const bad=ops.snapshot({hangar:h,bookings:b,live,stats,program,now,make:()=>({ok:true,legs:[{from:'LFBO',to:'LFPG',type:'A320',number:'LAT999',blockMin:60,depEst:now+MIN,arrEst:now+61*MIN}]})});
assert.ok(bad.rotations.list.every(x=>!x.legs),'origine et type vérifiés, pas de fausse rotation');
const ui=require('../renderer/operations');
assert.match(ui.summary(result),/Pilotes en vol/);assert.match(ui.live({ok:true,list:[{pilot:'<img onerror=x>',at:now}]}),/&lt;img/);
assert.match(ui.maintenance(result.fleet),/Grande visite/);assert.match(ui.delays(result.delays),/\+52 min/);
assert.match(ui.rotations(failed.rotations),/indisponible/);

 // Bilan quotidien Direction : uniquement le journal partagé et la flotte à l'instant de consultation.
 const shared={generated_at:new Date(now).toISOString(),days:[{d:'2026-12-22',flights:5}],recent:stats.stats.recent};
 const daily=ui.directionDaily(result,shared,now);
 assert.match(daily,/Vols terminés inscrits<\/small><b>5<\/b>/);
 assert.match(daily,/Ponctualité<\/small><b>50 %<\/b>/);
 assert.match(daily,/1\/2 à l’heure/);assert.match(daily,/3\/5 du journal du jour/);
 assert.match(daily,/Appareils immobilisés<\/small><b>≥ 2<\/b>/);
 assert.match(daily,/F-MAINT/);assert.match(daily,/F-GRND/);assert.doesNotMatch(daily,/Immobilisations enregistrées[^<]*F-HARD/);
 assert.match(daily,/Déroutements<\/small><b>—<\/b>/);assert.match(daily,/Les rapports locaux et en attente de partage ne sont pas ajoutés/);
 assert.doesNotMatch(daily,/Pilote d|LAT900|LFBD/);
 const stale=ui.directionDaily({...result,at:now-181000},{...shared,generated_at:'2026-12-21T23:59:00Z'},now);
 assert.match(stale,/Vols terminés inscrits<\/small><b>—<\/b>/);assert.match(stale,/Appareils immobilisés<\/small><b>—<\/b>/);
 const unknownCount=ui.directionDaily(result,{...shared,days:[]},now);assert.match(unknownCount,/total quotidien inconnu/);
 const inconsistent=ui.directionDaily(result,{...shared,days:[{d:'2026-12-22',flights:1}]},now);assert.match(inconsistent,/Échantillon incohérent/);assert.match(inconsistent,/Ponctualité<\/small><b>—<\/b>/);
 const duplicate=ui.directionDaily(result,{...shared,recent:[...shared.recent,shared.recent[0],{...shared.recent[0],on_time:true}]},now);
 assert.match(duplicate,/1\/1 à l’heure/);assert.match(duplicate,/2\/5 du journal du jour/);
 const main=fs.readFileSync(path.join(__dirname,'../src/main.js'),'utf8'),preload=fs.readFileSync(path.join(__dirname,'../src/preload.js'),'utf8');
assert.match(main,/handlePilot\('operations:get'/);assert.match(main,/handlePilot\('operations:history'/);
assert.match(preload,/operationsGet: \(factsOnly=false\) => ipcRenderer.invoke\('operations:get', factsOnly===true\)/);
assert.match(preload,/operationsHistory: \(reg, limit\) => ipcRenderer.invoke\('operations:history', reg, limit\)/);
(async()=>{

 // Le bouton du bilan ne fait aucun appel sans rôle Direction vérifié ; pas de
 // nouvelle interrogation périodique ni publication (le seul timer est celui des opérations).
 const nodes={},handlers={},roleCalls=[];
 const $=id=>nodes[id]??={innerHTML:'',hidden:false,disabled:false,textContent:'',classList:{contains:()=>true},addEventListener:(ev,cb)=>{handlers[id]=cb;}};
 let granted=false,roleError=false;
 const mock={document:{getElementById:$,addEventListener:()=>{}},setInterval:()=>{roleCalls.push('timer');return 1},afv:{
   isAdmin:async()=>{roleCalls.push('admin');if(roleError)throw Error('offline');return granted;},
   getStats:async()=>{roleCalls.push('stats');return {ok:true,stats:shared};},
   operationsGet:async()=>result}};
 ui.mount(mock);ui.setDirectionAccess(false);
 assert.equal($('opsDirection').hidden,true);await handlers.opsDirectionRefresh();assert.deepEqual(roleCalls,['timer']);
 ui.setDirectionAccess(true);assert.equal($('opsDirection').hidden,false);await handlers.opsDirectionRefresh();assert.equal($('opsDirection').hidden,true);
 assert.deepEqual(roleCalls,['timer','admin']);
 granted=true;ui.setDirectionAccess(true);await handlers.opsDirectionRefresh();assert.deepEqual(roleCalls,['timer','admin','admin','stats','admin']);assert.equal($('opsDirection').hidden,false);
 ui.setDirectionAccess(false);assert.equal($('opsDirection').hidden,true);assert.equal($('opsDirectionReport').innerHTML,'');
 roleError=true;ui.setDirectionAccess(true);await handlers.opsDirectionRefresh();assert.equal($('opsDirection').hidden,true);assert.equal(roleCalls.at(-1),'admin');
  const calls=[];const rows=[{id:2,reg:'F-HLAT',kind:'maintenance',at:'2026-12-22T08:00:00Z',note:'Grande visite',cond_before:80,cond_after:100,minutes:180},
 {id:3,reg:'F-OTHER',kind:'vol',at:'2026-12-22T08:01:00Z'}, {id:4,reg:'F-HLAT',kind:'vol',at:'2026-12-22T08:05:00Z',callsign:'LAT321',dep:'LFPG',arr:'LFBD',note:'<script>evil</script>'}];
 const chat={session:async()=>({}),sb:{from(name){calls.push(['from',name]);return {
 select(x){calls.push(['select',x]);return this;},eq(col,val){calls.push(['eq',col,val]);return this;},
 maybeSingle:async()=>({data:{reg:'F-HLAT'}}),order(){return this;},limit(n){calls.push(['limit',n]);return Promise.resolve({data:rows});}
 };}}};
 const reads=[];const readChat={session:async()=>({}),sb:{from(name){reads.push(['table',name]);return{
   select(fields){reads.push(['fields',fields]);return this;},
   order(){return name==='aircraft_state'?Promise.resolve({data:[h.fleet[0]]}):this;},
   limit(n){reads.push(['limit',n]);return Promise.resolve({data:stats.stats.recent});}
 };}}};
 const [fleetRead,delayRead]=await Promise.all([ops.fleetRead(readChat),ops.delayRead(readChat)]);
 assert.equal(fleetRead.fleet[0].reg,'F-HLAT');assert.equal(delayRead.stats.recent.length,3);
 assert.equal(reads.filter(x=>x[0]==='fields').some(x=>/user_id|lat,|lon,|email|secret/.test(x[1])),false);
 assert.ok(reads.some(x=>x[0]==='limit'&&x[1]===8));
 const history=await ops.history(chat,'F-HLAT',25,now);
 assert.equal(history.ok,true);assert.equal(history.list.length,2);assert.ok(history.list.every(x=>!('id' in x)));
 assert.ok(calls.some(x=>x[0]==='limit'&&x[1]===26));assert.deepEqual(calls.filter(x=>x[0]==='eq').map(x=>x[2]),['F-HLAT','F-HLAT']);
 assert.match(ui.history(history),/&lt;script&gt;/);assert.equal((await ops.history(chat,'bad?reg',25,now)).ok,false);
 console.log('Centre opérations : présence fraîche, disponibilité, retards confirmés, rotations sans conflits et historique immatriculation lecture seule OK');
})().catch(err=>{console.error(err);process.exitCode=1;});
