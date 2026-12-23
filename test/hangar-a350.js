'use strict';
// UI hangar réel + pont IPC simulé : aucun ajout dans la flotte partagée.
const assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm'), path=require('node:path');
const src=fs.readFileSync(path.join(__dirname,'../renderer/app.js'),'utf8');
const els={}, handlers=[], calls=[];
const $=id=>els[id]||(els[id]={innerHTML:'',value:'',classList:{contains:()=>true}});
const S={plan2:{},livCat:[{reg:'F-HLAT',id:'a320',type:'A320',name:'A320'},{reg:'F-ATRI',id:'prestige',type:'A359',name:'Prestige'},{id:'a350-other',type:'A359',name:'Autre A350'}],hg:{fleet:[{reg:'F-HLAT',type:'A320',active:true,condition:100,location:'LFPG'}],bookings:[],log:[],sel:'F-HLAT',filter:'tous',admin:true,msg:''}};
const esc=x=>String(x??'');
const ctx={S,$,esc,console,Date,document:{querySelectorAll:()=>[],addEventListener:(ev,cb)=>handlers.push(cb)},setInterval:()=>{},setTimeout:()=>{},hLocal:()=>'',showTab:()=>{},loadBookings:async()=>{},loadHangar:async()=>ctx.buildCompany(),afv:{hangarAdmin:async(...a)=>{calls.push(a);const [,reg,label,type]=a;S.hg.fleet.push({reg,type,label,active:true,condition:100,location:'LFPG'});return {ok:true};}}};
vm.createContext(ctx);
const start=src.indexOf('const TYPE_LABEL ='),end=src.indexOf('async function loadCompanyFleet()',start);
assert.ok(start>=0&&end>start);
vm.runInContext(src.slice(start,end),ctx);
const hs=src.indexOf('const hangarState ='),he=src.indexOf('// Ma journée : charger le plan SimBrief',hs);
assert.ok(hs>=0&&he>hs);
vm.runInContext(src.slice(hs,he),ctx);
(async()=>{
 ctx.buildCompany();ctx.renderHangar();
 assert.match($('hgDir').innerHTML,/<option value="A359">A350-900<\/option>/);
 assert.match($('hgDir').innerHTML,/<option value="A320"(?: selected)?>A320<\/option>/);
 assert.match($('hgDir').innerHTML,/<option value="B77W">777-300ER<\/option>/);
 const button={dataset:{hgadm:'add'}};
 const hit={target:{closest:q=>q==='[data-hgadm]'?button:null}};
 $('hgAddReg').value=' f-atri ';$('hgAddType').value='A359'; await handlers[0](hit);
 assert.deepEqual(calls[0],['add','F-ATRI','Airbus A350-900','A359']);
 assert.equal(S.hg.sel,'F-ATRI');
 assert.equal(S.plan2.company.find(p=>p.reg==='F-ATRI').type,'A359');
 assert.equal(S.plan2.company.find(p=>p.reg==='F-ATRI').liveryId,'prestige');
 ctx.renderHangar();assert.match($('hgDir').innerHTML,/Prestige/);
 $('hgAddReg').value='F-ATZZ';$('hgAddType').value='A359';await handlers[0](hit);
 assert.deepEqual(calls[1],['add','F-ATZZ','Airbus A350-900','A359']);
 assert.equal(S.plan2.company.find(p=>p.reg==='F-ATZZ').type,'A359');
 assert.equal(S.plan2.company.find(p=>p.reg==='F-ATZZ').installed,false);
 S.hg.fleet.find(p=>p.reg==='F-ATZZ').livery='a350-other';ctx.buildCompany();
 assert.equal(S.plan2.company.find(p=>p.reg==='F-ATZZ').liveryId,'a350-other');
 for (const [type,label,short,reg] of [['A319','Airbus A319','A319','F-A319'],['A321','Airbus A321','A321','F-A321'],['B738','Boeing 737-800','737-800','F-B738'],['B38M','Boeing 737 MAX 8','737 MAX 8','F-B38M']]) {
   ctx.renderHangar(); assert.ok($('hgDir').innerHTML.includes('<option value="'+type+'">'+short+'</option>'));
   $('hgAddReg').value=reg;$('hgAddType').value=type;await handlers[0](hit);
   assert.deepEqual(calls.at(-1),['add',reg,label,type]);
   assert.equal(S.plan2.company.find(p=>p.reg===reg).type,type);
   assert.equal(S.plan2.company.find(p=>p.reg===reg).aircraft,label);
 }
 $('hgAddReg').value='F-WRNG';$('hgAddType').value='UNKNOWN';await handlers[0](hit);
 assert.equal(calls.length,6);
 S.hg.admin=false;ctx.renderHangar();assert.equal($('hgDir').hidden,true);
 // Test.17 : filtres opérationnels et vérité des réservations, aucune mutation supplémentaire.
 const future=Date.now()+3600000;
 S.hg.error='';S.hg.bookingsKnown=true;S.hg.fleet=[
  {reg:'F-READY',active:true,condition:88,location:'LFPG',type:'A320'},
  {reg:'F-TAKE',active:true,condition:92,location:'LFMN',type:'A320'},
  {reg:'F-MAINT',active:true,condition:55,location:'LFMN',type:'A320'},
  {reg:'F-UNK',active:true,condition:null,location:'',type:'A320'},
  {reg:'F-OFF',active:false,condition:88,location:'LFPG',type:'A320'}];
 S.hg.bookings=[{reg:'F-TAKE',pseudo:'Pilote',until:future},{reg:'F-MAINT',maint:true,until:future}];S.hg.sel='F-READY';S.hg.filter='tous';ctx.renderHangar();
 const cards=()=>$('hgFleet').innerHTML;
 assert.match(cards(),/Réservation · Pilote/);assert.match(cards(),/vol non confirmé/);assert.match(cards(),/Fin prévue à/);assert.match(cards(),/Position hangar/);assert.match(cards(),/Données incomplètes/);
 assert.doesNotMatch(cards(),/Piloté par|Disponible à/);
 for(const [filter,reg] of [['dispo','F-READY'],['reserved','F-TAKE'],['maint','F-MAINT'],['unknown','F-UNK'],['off','F-OFF']]){
   S.hg.filter=filter;ctx.renderHangar();
   assert.match(cards(),new RegExp('data-hgsel="'+reg+'"'));
   assert.equal((cards().match(/data-hgsel=/g)||[]).length,1);
 }
 S.hg.error='Serveur injoignable';S.hg.filter='tous';ctx.renderHangar();assert.doesNotMatch(cards(),/Préparer un vol avec/);
 assert.match(cards(),/État non actualisé/);
 assert.equal(calls.length,6);
 console.log('Hangar : A350, A319, A321, 737-800, MAX 8, administration, catalogue et planning OK (IPC simulé)');
})().catch(err=>{console.error(err);process.exitCode=1;});
