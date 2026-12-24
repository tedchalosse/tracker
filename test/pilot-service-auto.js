'use strict';
const assert=require('node:assert/strict'),api=require('../renderer/pilot-service');
const now=Date.parse('2026-12-24T10:00:00Z'),dep=now+3600000,arr=dep+7200000;
function make(type='A359'){
 const f={scheduled:true,official:true,key:'K',number:'LAT88',from:'LFPG',to:'CYUL',type,plannedReg:'F-ATRI',depEst:dep,arrEst:arr};
 const row={state:'planned',review:false,date:'2026-12-24',flight:'LAT88',departure:'LFPG',arrival:'CYUL',type,reg:'F-ATRI',dep_at:new Date(dep).toISOString(),arr_at:new Date(arr).toISOString()};
 const input={now,access:{status:'active',matricule:'LAT999'},program:{source:{autoMode:'auto_official',name:'programme de la compagnie',generatedAt:now},flights:[f],assignment:{status:'confirmed',readAt:now,rows:[row],qualifications:[{type,active:true}]}},hg:{fleet:[{reg:'F-ATRI',type,location:'LFPG',active:true,condition:96,since_check:300,pending_maint:0,pending_hard:false}],homeReadAt:now,bookingsKnown:true,bookings:[]},book:{list:[],confirmedAt:now}};
 return {input,row,f};
}
for(const type of ['A319','A320','A321','A359','B738','B38M','B77W']){
 const {input}=make(type),m=api.build(input);assert.equal(m.current.kind,'assignment');assert.equal(m.current.type,type);assert.equal(m.current.reg,'F-ATRI');assert.equal(m.current.booking,'unknown');assert.equal(m.canPrepare,true);assert.equal(m.available.length,0);
}
const {input,row,f}=make(),makeProgram=p=>api.build({...input,program:{...input.program,...p}}),makeAssignment=a=>makeProgram({assignment:{...input.program.assignment,...a}});
assert.equal(makeAssignment({rows:[]}).current,null);assert.equal(makeAssignment({status:'unavailable'}).current,null);assert.equal(makeAssignment({readAt:now-16*60000}).current,null);assert.equal(makeAssignment({rows:[{...row,reg:'F-FAUX'}]}).current,null);assert.equal(makeAssignment({rows:[{...row,review:true}]}).current,null);
assert.equal(makeAssignment({qualifications:[]}).canPrepare,false);
assert.equal(makeProgram({flights:[{...f,official:false}]}).current,null);
for(const mode of ['inconnu','auto_not_generated']){const m=makeProgram({source:{...input.program.source,autoMode:mode}});assert.equal(m.current,null);assert.equal(m.available.length,0);assert.equal(m.canPrepare,false);}
const m=api.build({...input,flight:{...f,reg:'F-OTHER'},ownConfirmed:true});assert.equal(m.localConflict,true);assert.equal(m.canPrepare,false);assert.equal(m.current.reg,'F-ATRI');
const own=api.build({...input,flight:{...f,reg:'F-ATRI'},ownConfirmed:true});assert.equal(own.current.localPrepared,true);assert.equal(own.canPrepare,false);
const nextDep=arr+45*60000,nextArr=nextDep+60000*90,n={...f,key:'N',number:'LAT89',from:'CYUL',to:'LFPG',depEst:nextDep,arrEst:nextArr},nr={...row,flight:'LAT89',departure:'CYUL',arrival:'LFPG',dep_at:new Date(nextDep).toISOString(),arr_at:new Date(nextArr).toISOString()};
const two=makeProgram({flights:[f,n],assignment:{...input.program.assignment,rows:[row,nr]}});assert.equal(two.assignments.length,2);assert.equal(two.next.number,'LAT89');assert.equal(two.turnMinutes,45);
assert.equal(api.build({...input,hg:{...input.hg,homeReadAt:now-200000}}).canPrepare,false);
const manual=makeProgram({source:{...input.program.source,autoMode:'non_installé'},flights:[{...f,official:false}]});assert.equal(manual.available.length,1);assert.equal(manual.current,null);
console.log('Feuille pilote auto Test.23 : 7 types, affectation personnelle exacte, réservation séparée, incompatibilité, fraîcheur et véritable mode manuel.');
