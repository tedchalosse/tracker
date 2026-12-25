'use strict';
const assert=require('node:assert/strict'),{parseOfp}=require('../src/simbrief'),pdf=require('../src/pilot-service-pdf');
const now=Date.parse('2026-12-25T13:00:00Z'),flight={number:'LAT9901',reg:'F-GATE',from:'LFPG',to:'ENGM',type:'B38M',depEst:now+3600000,arrEst:now+10800000,booked:true};
const raw={general:{icao_airline:'LAT',flight_number:'9901',route:'FIXTURE'},aircraft:{reg:flight.reg,icaocode:flight.type},origin:{icao_code:flight.from},destination:{icao_code:flight.to},params:{time_generated:Math.floor((now-60000)/1000)},times:{sched_out:Math.floor(flight.depEst/1000)}};
const fixture=(dir,spd)=>parseOfp({...raw,general:{...raw.general,avg_wind_dir:dir,avg_wind_spd:spd}});
const doc=plan=>pdf.dossierBuild({plan,flight,who:'LAT999',pilot:'Fixture',now});
const text=plan=>pdf.html(doc(plan));
let p=fixture('270','048');assert.equal(p.avgWindDir,270);assert.equal(p.avgWindKt,48);assert.match(text(p),/Vent moyen en croisière \(CRZ WIND\)<\/span><b>270° \/ 48 kt/);
p=fixture('000','000');assert.equal(p.avgWindDir,0);assert.equal(p.avgWindKt,0);assert.match(text(p),/CRZ WIND\)<\/span><b>000° \/ 0 kt/);
p=fixture(360,12);assert.match(text(p),/CRZ WIND\)<\/span><b>360° \/ 12 kt/);
for(const [dir,spd] of [[undefined,undefined],['',48],[270,null],['VRB',20],['270junk','48'],[361,48],[-1,48],[270,-2],[270,1000],[true,48],[270,false],['270.5','48'],[270,'48.5'],[{},[]]]){
 p=fixture(dir,spd);assert.match(text(p),/CRZ WIND\)<\/span><b>Non renseigné/);
}
p=fixture(null,null);p.avgWindComp=-45;p.windCompKnown=true;assert.match(text(p),/CRZ WIND\)<\/span><b>Non renseigné/); // no component-derived wind
p=fixture(270,48);assert.equal(doc({...p,registration:'F-OTHER'}),null);
console.log('PASS exact SimBrief general CRZ WIND, leading zeros/calm, invalid/missing values and OFP identity');

const perfRaw={...raw,general:{...raw.general,costindex:'0',initial_altitude:'36000',avg_wind_dir:'270',avg_wind_spd:'48',avg_temp_dev:'-3'},
 weights:{est_zfw:'59000'},fuel:{plan_ramp:'8000',contingency:'250',alternate_burn:'500',reserve:'1200',extra:'0'},
 navlog:{fix:[{ident:'TOC',oat:'-52',oat_isa_dev:'-4',pos_lat:'50',pos_long:'2'}]}};
p=parseOfp(perfRaw);let m=doc(p),ht=pdf.html(m);
assert.match(ht,/Préparation FMC · 737 MAX 8 \(iFly\)/);
assert.equal(m.fmc.costIndex,0);assert.equal(m.fmc.zfwKg,59000);assert.equal(m.fmc.blockFuelKg,8000);assert.equal(m.fmc.finalReserveKg,1200);assert.equal(m.fmc.extraKg,0);assert.equal(m.fmc.tocOatC,-52);assert.equal(m.fmc.tocIsaDevC,-4);assert.equal(m.fmc.avgIsaDevC,-3);
assert.match(ht,/FL360/);assert.match(ht,/T\/C OAT \(au TOC\)<\/span><b>-52 °C/);assert.match(ht,/ISA DEV \(au TOC\)<\/span><b>-4 °C/);
assert.match(ht,/ne constituent pas une valeur FMC RESERVES calculée/);
m=doc(parseOfp({...perfRaw,params:{...raw.params,units:'lbs'},weights:{est_zfw:'100000'},fuel:{plan_ramp:'10000'}}));
assert.equal(m.fmc.zfwKg,45360);assert.equal(m.fmc.blockFuelKg,4536);
m=doc(parseOfp({...perfRaw,weights:{est_zfw:'bad'},fuel:{plan_ramp:''},navlog:{fix:[{ident:'TOC',oat:'invalid',oat_isa_dev:null},{ident:'WAYPT',oat:'-50'}]}}));
assert.equal(m.fmc.zfwKg,null);assert.equal(m.fmc.blockFuelKg,null);assert.equal(m.fmc.tocOatC,null);assert.equal(m.fmc.tocIsaDevC,null);assert.equal(m.fmc.avgIsaDevC,-3);
assert.match(pdf.html(m),/T\/C OAT \(au TOC\)<\/span><b>Non renseigné/);
assert.equal(doc(parseOfp({...perfRaw,navlog:{fix:[{ident:'TOC',oat:'-50'},{ident:'TOC',oat:'-51'}]}})).fmc.tocOatC,null);
const airbus={...flight,type:'A320'},otherPlan=parseOfp({...perfRaw,aircraft:{reg:flight.reg,icaocode:'A320'}});
assert.doesNotMatch(pdf.html(pdf.dossierBuild({plan:otherPlan,flight:airbus,who:'LAT999',now})),/Préparation FMC · 737 MAX 8/);
console.log('PASS B38M-only exact RTE/PERF INIT fields, no fabricated reserves/TOC/CG or other aircraft changes');
