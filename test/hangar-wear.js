'use strict';
const assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm'), path=require('node:path');
const hw=require('../renderer/hangar-wear');
const at=n=>'2026-12-20T'+String(n).padStart(2,'0')+':00:00Z';
const flight=(id,minutes,rate,reg='F-HLAT',hour=2)=>({id,reg,kind:'vol',at:at(hour),minutes,rate,note:''});
const big=(id,reg='F-HLAT',hour=1)=>({id,reg,kind:'maintenance',at:at(hour),minutes:180,note:'Grande visite (150 h de vol)'});
const other={reg:'F-OTHER',minutes:10000,cycles:88,since_check:0,active:true};
const plane={reg:'F-HLAT',type:'A320',condition:95,minutes:9200,cycles:66,since_check:200,active:true,location:'LFPG'};
const log=[flight(1,60,-700,'F-HLAT',1),big(2),flight(3,60,-170),flight(4,140,-730,'F-HLAT',3),
  {...flight(4,140,-730,'F-HLAT',3)},flight(5,300,-1000,'F-OTHER',4),
  {id:6,reg:'F-HLAT',kind:'maintenance',at:at(4),minutes:40,note:'Visite après vol'}];
const snapshot=JSON.stringify([plane,log]);
let r=hw.analyse(plane,log);
assert.deepEqual({scope:r.scope,cycles:r.cycles,complete:r.cyclesComplete,rate:r.analysedRates,hard:r.hard,since:r.sinceMinutes},
  {scope:'visit',cycles:2,complete:true,rate:2,hard:1,since:200});
for(let i=0;i<5;i++) assert.deepEqual(hw.analyse(plane,log),r);
assert.equal(JSON.stringify([plane,log]),snapshot);
assert.match(hw.render(plane,log,{admin:true}),/Contrôle conseillé/);
assert.match(hw.render(plane,log,{admin:true}),/Direction : aide indicative/);
assert.match(hw.render(plane,log),/Pilote : suis toujours/);
assert.match(hw.render(plane,log,{stale:true}),/non actualisées/);
assert.doesNotMatch(hw.render(plane,log),/Direction : aide indicative/);
assert.equal(hw.analyse(other,log).cycles,null);
assert.equal(hw.analyse(other,log).scope,'unknown');
// No major visit yet: use confirmed lifetime cycles even if recent logs truncated.
const pre={reg:'F-HLAT',minutes:3300,cycles:35,since_check:3300};
r=hw.analyse(pre,[flight(10,300,-500),flight(11,60,0)]);
assert.equal(r.cycles,35);assert.equal(r.cyclesComplete,true);assert.equal(r.periodComplete,false);
assert.equal(r.ratesComplete,false);assert.equal(r.analysedRates,1);
assert.match(hw.render(pre,[flight(10,300,-500),flight(11,60,0)]),/Modérée/);
assert.match(hw.render(pre,[flight(10,300,-500),flight(11,60,0)]),/historique partiel/);
// A truncated or inconsistent period must not imply low wear or an exact count.
const loss=[big(2),flight(3,60,-170)];
r=hw.analyse(plane,loss);assert.equal(r.cycles,1);assert.equal(r.cyclesComplete,false);
assert.equal(r.ratesComplete,false);assert.match(hw.render(plane,loss),/Au moins 1 cycle/);
assert.match(hw.render(plane, loss),/Non évaluée/);
assert.equal(hw.analyse(plane,[big(2),flight(3,500,-170)]).cycles,null);
r=hw.analyse(plane,[big(2),flight(3,60,-170),flight(3,60,-850)]);
assert.equal(r.conflicts,1);assert.equal(r.periodComplete,false);assert.equal(r.hard,0);
assert.equal(hw.analyse({reg:'F-NONE'},[]).sinceMinutes,null);
assert.match(hw.render({reg:'F-NONE'},[]),/Non évaluée/);
assert.equal(hw.analyse({reg:'<script>'},[]),null);
assert.equal(hw.analyse(pre,[flight(12,60,null),flight(13,60,0)]).analysedRates,0);
assert.match(hw.render(pre,[flight(12,60,null),flight(13,60,0)]),/taux non disponibles/);
// Actual renderHangar entry point from Tracker, with test IPC and browser global.
const source=fs.readFileSync(path.join(__dirname,'../renderer/app.js'),'utf8'), index=fs.readFileSync(path.join(__dirname,'../renderer/index.html'),'utf8');
assert.ok(index.indexOf('src="hangar-wear.js"') < index.indexOf('src="app.js"'));
assert.ok(index.includes('src="hangar-wear.js"'));
const elements={}, handlers=[];
const $=id=>elements[id]||(elements[id]={innerHTML:'',value:'',classList:{contains:()=>true}});
const S={plan2:{},livCat:[],hg:{fleet:[plane,{...other,type:'A350',condition:100,location:'EGLL'}],bookings:[],log,sel:plane.reg,filter:'tous',admin:false,msg:'',error:''}};
const ctx={S,$,console,Date,esc:s=>String(s??''),document:{querySelectorAll:()=>[],addEventListener:(ev,cb)=>handlers.push(cb)},setInterval:()=>{},setTimeout:()=>{},hLocal:()=>'',showTab:()=>{},loadBookings:async()=>{},loadHangar:async()=>{}};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname,'../renderer/hangar-preview.js'),'utf8'),ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname,'../renderer/hangar-wear.js'),'utf8'),ctx);
vm.runInContext(source.slice(source.indexOf('const TYPE_LABEL ='),source.indexOf('async function loadCompanyFleet()')),ctx);
vm.runInContext(source.slice(source.indexOf('const hangarState ='),source.indexOf('// Ma journée : charger le plan SimBrief')),ctx);
ctx.renderHangar(); assert.match($('hgHist').innerHTML,/Usure virtuelle estimée/);assert.match($('hgHist').innerHTML,/Contrôle conseillé/);assert.equal($('hgDir').hidden,true);
S.hg.sel='F-OTHER';ctx.renderHangar();assert.doesNotMatch($('hgHist').innerHTML,/Contrôle conseillé/);
S.hg.admin=true;ctx.renderHangar();assert.match($('hgHist').innerHTML,/Direction : aide indicative/);assert.equal($('hgDir').hidden,false);
assert.deepEqual(S.hg.log,log);
console.log('Hangar : utilisation moteurs/freins/pneus, limites des données, rôle pilote/direction, absence de mutation et rendu réel simulé OK.');
