'use strict';
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {plannedServiceGates,observedParkingGate,collectAirport,gateName,minRadius}=require('../src/gate-planner');
// Documented byte layout, little endian, as supplied by node-simconnect RawBuffer.
function reader(fields) {
  const b=Buffer.alloc(fields.reduce((n,[k])=>n+({s8:8,s32:32,i:4,u:4,f:4,d:8}[k]),0));
  let p=0;
  for(const [k,v] of fields) {
    if(k==='s8'||k==='s32'){const len=k==='s8'?8:32;b.write(v,p,len,'ascii');p+=len;}
    else if(k==='i'){b.writeInt32LE(v,p);p+=4;}
    else if(k==='u'){b.writeUInt32LE(v,p);p+=4;}
    else if(k==='f'){b.writeFloatLE(v,p);p+=4;}
    else{b.writeDoubleLE(v,p);p+=8;}
  }
  p=0;
  return {readString8(){const v=b.toString('ascii',p,p+8);p+=8;return v;},
    readString32(){const v=b.toString('ascii',p,p+32);p+=32;return v;},
    readInt32(){const v=b.readInt32LE(p);p+=4;return v;},readUint32(){const v=b.readUInt32LE(p);p+=4;return v;},
    readFloat32(){const v=b.readFloatLE(p);p+=4;return v;},readFloat64(){const v=b.readDoubleLE(p);p+=8;return v;}};
}
const apt=(id,icao,count)=>({type:0,uniqueRequestId:id,parentUniqueRequestId:0,
  data:reader([['s8',icao],['d',49],['d',2],['i',count]])});
const parking=(id,parent,gate,n,radius,codes,x=0,z=0,type=10,withAirlines=true)=>({type:15,uniqueRequestId:id,parentUniqueRequestId:parent,
  data:reader([['i',type],['i',gate],['i',0],['u',n],['f',90],['f',radius],['f',x],['f',z],...(withAirlines?[['i',codes.length]]:[])])});
const airline=(id,parent,code)=>({type:999,uniqueRequestId:id,parentUniqueRequestId:parent,data:reader([['s8',code]])});
class Fake extends EventEmitter {
  constructor(opts={}){super();this.opts=opts;this.defs={};this.reqs=[];}
  addToFacilityDefinition(id,field){(this.defs[id]??=[]).push(field);}
  addToDataDefinition(){}
  requestFacilityData(def,id,icao) {
    this.reqs.push({def,id,icao});const withAirlines=this.defs[def].includes('OPEN AIRLINE');
    if(this.opts.noResponse || (withAirlines&&this.opts.noAirline))return;
    queueMicrotask(()=>{
      const dep=icao==='LFPG';
      const specs=dep?[
        [22,42,36,['AFR'],0,0,10], // synthetic K42; not a claim about actual CDG!
        [23,1,18,['AFR'],100,100,9],
        [24,2,36,['XYZ'],300,500,10],
        [12,3,33,[],600,700,10],
        [22,4,50,['AFR'],900,1100,5] // cargo excluded
      ]:[[12,12,40,[],400,400,10]];
      const send=r=>this.emit('facilityData',{...r,userRequestId:id});
      // Noise from another request must never alter this collector.
      this.emit('facilityData',{...apt(99,'ZZZZ',0),userRequestId:id+990});
      send(apt(1,this.opts.wrongAirport?'ZZZZ':icao,specs.length));
      specs.forEach(([g,n,r,c,x,z,t],i)=>{
        send(parking(i+2,1,g,n,r,c,x,z,t,withAirlines));
        if(withAirlines)c.forEach((code,j)=>send(airline(1000+i*10+j,i+2,code)));
      });
      this.emit('facilityDataEnd',{userRequestId:id});
    });
  }
  requestDataOnSimObject(id) {
    if(!this.opts.pose)return;
    const {reg='F-ATRI',lat=49,lon=2,hdg=90,ground=1,gs=0,brake=1}=this.opts.pose;
    queueMicrotask(()=>this.emit('simObjectData',{requestID:id,data:reader([['s32',reg],['d',lat],['d',lon],['d',hdg],['d',ground],['d',gs],['d',brake]])}));
  }
}
const cfg={dataType:{STRING32:8,FLOAT64:4},period:{ONCE:1},objectId:0};
const route={from:'LFPG',to:'OMDB',type:'A359',reg:'F-ATRI'};
async function run(opts,overrides={}) {
  const h=new Fake(opts);
  const x=await plannedServiceGates({handle:h,connected:true,inSim:true},{...route,...overrides},cfg,15);
  assert.equal(h.listenerCount('facilityData'),0);assert.equal(h.listenerCount('facilityDataEnd'),0);assert.equal(h.listenerCount('simObjectData'),0);
  return {x,h};
}
(async()=>{
  assert.equal(gateName(22,0,42),'K42');assert.equal(gateName(22,12,42),'K42A');assert.equal(gateName(1,0,42),null);
  assert.equal(Object.keys(minRadius).length,7);
  let {x,h}=await run({pose:{reg:'F-OTHER'}});
  assert.equal(x.departure.label,'K42');assert.equal(x.departure.status,'planned');assert.equal(x.departure.availability,'unverified');
  assert.equal(x.departure.airlinePreference,'scenery-code-match');assert.equal(x.arrival.label,'A12');assert.equal(x.arrival.status,'planned');
  assert.equal(h.reqs.length,2);assert.equal(new Set(h.reqs.map(r=>r.id)).size,2);
  assert.ok(h.defs[903].includes('N_AIRLINES'));
  ({x}=await run({pose:{}}));assert.equal(x.departure.status,'observed');assert.equal(x.arrival.status,'planned');
  ({x}=await run({pose:{gs:10}}));assert.equal(x.departure.status,'planned');
  ({x}=await run({pose:{brake:0}}));assert.equal(x.departure.status,'planned');
  ({x}=await run({pose:{hdg:270}}));assert.equal(x.departure.status,'planned');
  for(const type of ['A319','A320','A321','B738','B38M']) {
    ({x}=await run({pose:{}},{type}));assert.equal(x.arrival.label,'A12');
    ({x}=await run({pose:{reg:'F-OTHER'}},{type}));assert.equal(x.departure.label,'L1');
  }
  ({x}=await run({pose:{reg:'F-OTHER'}},{type:'B77W'}));assert.equal(x.departure.label,'K42');
  ({x,h}=await run({noAirline:true}));assert.equal(x.departure.label,'K42');assert.equal(x.departure.airlinePreference,'unknown');assert.equal(h.reqs.length,4);
  ({x}=await run({wrongAirport:true}));assert.equal(x.departure.status,'unavailable');
  ({x}=await run({noResponse:true}));assert.equal(x.departure.status,'unavailable');assert.equal(x.arrival.status,'unavailable');
  x=await plannedServiceGates({handle:null,connected:false},route,cfg,15);assert.equal(x.departure.reason,'simulator-unavailable');
  x=await plannedServiceGates({handle:new Fake(),connected:true},{...route,type:'A380'},cfg,15);assert.equal(x.departure.reason,'invalid-flight');
  let c=collectAirport('LFPG',true);c.add(apt(1,'LFPG',1));c.add(parking(2,1,22,42,36,['AFR']));
  assert.equal(c.finish(),null); // airline count incomplete
  c=collectAirport('LFPG',false);c.add(apt(1,'LFPG',1));c.add(parking(2,999,22,42,36,[],0,0,10,false));
  assert.equal(c.finish(),null); // wrong parent
  c=collectAirport('LFPG',false);c.add(apt(1,'LFPG',2));c.add(parking(2,1,22,42,36,[],0,0,10,false));
  assert.equal(c.finish(),null); // incomplete list
  const arrival={airport:'LFPG',type:'A359',reg:'F-ATRI'};
  const observe=async opts=>observedParkingGate({handle:new Fake(opts),connected:true,inSim:true},arrival,cfg,15);
  const parked=await observe({pose:{}});assert.equal(parked?.label,'K42');assert.equal(parked?.airport,'LFPG');assert.equal(parked?.reg,'F-ATRI');assert.ok(Number.isFinite(parked.at));assert.deepEqual(Object.keys(parked).sort(),['airport','at','label','reg']);
  for(const opts of [{pose:{reg:'F-OTHER'}},{pose:{gs:10}},{pose:{brake:0}},{pose:{hdg:270}},{pose:{ground:0}},{pose:{lat:50}},{},{wrongAirport:true},{noResponse:true}])assert.equal(await observe(opts),null);
  assert.equal(await observedParkingGate({handle:new Fake({pose:{}}),connected:false},arrival,cfg,15),null);
  console.log('gate-planner: synthetic SimConnect request path and selection checks passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
