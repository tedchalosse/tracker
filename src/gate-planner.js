'use strict';
// Read-only MSFS scenery gates. SDK: SimConnect_AddToFacilityDefinition (AIRPORT,
// TAXI_PARKING, AIRLINE) and SimConnect_Facility_Data_Type. Never a real dispatch,
// an ATC clearance, or an occupancy/availability guarantee.
const DEF_GATE = 902, DEF_GATE_AIRLINES = 903, DEF_POSE = 904;
const definitions = new WeakMap();
let request = 0x4c410000;
const nextId = () => ++request;
const airportId = x => /^[A-Z0-9]{4}$/.test(String(x || '').toUpperCase()) ? String(x).toUpperCase() : null;
const minRadius = Object.freeze({ A319:18, A320:18, A321:18, B738:18, B38M:18, A359:32.5, B77W:32.5 });
const validCoord = (lat,lon) => Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat)<=90 && Math.abs(lon)<=180;
const meters = Math.PI * 6371000 / 180;
const clean = x => String(x || '').replace(/\0.*$/, '').trim().toUpperCase();
const unit = x => Number.isSafeInteger(x) && x >= 0;
const unavailable = reason => ({status:'unavailable',label:null,source:null,availability:'unverified',reason});
function gateName(name,suffix,num) {
  if (!unit(num) || num>99999 || !unit(suffix) || (suffix!==0 && (suffix<12 || suffix>37))) return null;
  const prefix = name===10 ? 'Gate ' : name>=12 && name<=37 ? String.fromCharCode(65+name-12) : null;
  return prefix ? prefix+num+(suffix?String.fromCharCode(65+suffix-12):'') : null;
}
function coords(airport,s) {
  const x = s.x, z = s.z, c = Math.cos(airport.lat*Math.PI/180);
  if (!Number.isFinite(x)||!Number.isFinite(z)||Math.abs(x)>20000||Math.abs(z)>20000||Math.abs(c)<0.001) return null;
  const lat = airport.lat+z/meters, lon = ((airport.lon+x/(meters*c)+540)%360)-180;
  return validCoord(lat,lon)?{lat,lon}:null;
}
function collectAirport(icao, withAirlines) {
  let airport=null,bad=false;
  const stands=new Map(), airlines=[];
  return {
    add(r) {
      try {
        const d=r.data, id=r.uniqueRequestId, parent=r.parentUniqueRequestId;
        if (!d || !unit(id) || !unit(parent)) throw Error('packet');
        if(r.type===0) {
          if(airport) throw Error('duplicate airport');
          const ident=clean(d.readString8()), lat=d.readFloat64(), lon=d.readFloat64(), count=d.readInt32();
          if(ident!==icao||!validCoord(lat,lon)||!unit(count)||count>10000) throw Error('airport');
          airport={id,icao,lat,lon,count};
        } else if(r.type===15) {
          if(stands.has(id)) throw Error('duplicate stand');
          const s={id,parent,type:d.readInt32(),name:d.readInt32(),suffix:d.readInt32(),number:d.readUint32(),
            heading:d.readFloat32(),radius:d.readFloat32(),x:d.readFloat32(),z:d.readFloat32(),codes:null};
          if(!Number.isFinite(s.heading)||s.heading<0||s.heading>360||!Number.isFinite(s.radius)||s.radius<0||s.radius>500) throw Error('stand');
          if(withAirlines) {
            s.airlineCount=d.readInt32();
            if(!unit(s.airlineCount)||s.airlineCount>128) throw Error('airline count');
          }
          stands.set(id,s);
        } else if(withAirlines) {
          // AIRLINE is the ONLY other child in our dedicated definition. Its numeric
          // enum is not published by the SDK, so require a parent stand and all counts;
          // unknown/ambiguous children invalidate the enhanced result (base fallback).
          const code=clean(d.readString8());
          if(!/^[A-Z0-9]{2,7}$/.test(code)||!unit(r.type)) throw Error('airline child');
          airlines.push({parent,code,type:r.type});
        } else throw Error('unexpected child');
      } catch (_) { bad=true; }
    },
    finish() {
      if(bad||!airport||stands.size!==airport.count) return null;
      const childTypes=new Set(airlines.map(x=>x.type));
      if(childTypes.size>1) return null;
      const byParent=new Map();
      for(const a of airlines) {
        if(!stands.has(a.parent)) return null;
        if(!byParent.has(a.parent)) byParent.set(a.parent,[]);
        byParent.get(a.parent).push(a.code);
      }
      const result=[];
      for(const s of stands.values()) {
        if(s.parent!==airport.id||s.id===airport.id) return null;
        if(withAirlines) {
          const children=byParent.get(s.id)||[];
          if(children.length!==s.airlineCount) return null;
          s.codes=[...new Set(children)];
        }
        // Keep only actual named gates. Do not convert a general-purpose/ramp
        // parking into a fabricated gate, even when it has a large enough radius.
        if(![8,9,10,15].includes(s.type)) continue;
        const label=gateName(s.name,s.suffix,s.number), pos=coords(airport,s);
        if(label&&pos) result.push({...s,...pos,label});
      }
      return {icao,stands:result};
    }
  };
}
function configure(h, airportAirlines, cfg) {
  let set=definitions.get(h);
  if(!set) definitions.set(h,set=new Set());
  const def=airportAirlines?DEF_GATE_AIRLINES:DEF_GATE;
  if(set.has(def)) return def;
  const fields=['OPEN AIRPORT','ICAO','LATITUDE','LONGITUDE','N_TAXI_PARKINGS','OPEN TAXI_PARKING',
    'TYPE','NAME','SUFFIX','NUMBER','HEADING','RADIUS','BIAS_X','BIAS_Z'];
  if(airportAirlines) fields.push('N_AIRLINES','OPEN AIRLINE','NAME','CLOSE AIRLINE');
  fields.push('CLOSE TAXI_PARKING','CLOSE AIRPORT');
  fields.forEach(x=>h.addToFacilityDefinition(def,x));
  set.add(def);
  return def;
}
function queryAirport(h,icao,withAirlines,timeout) {
  return new Promise(resolve=>{
    let def;
    try{def=configure(h,withAirlines);}catch(_){resolve(null);return;}
    const id=nextId(), c=collectAirport(icao,withAirlines);
    let timer,finished=false;
    const finish=v=>{
      if(finished) return; finished=true; clearTimeout(timer);
      h.removeListener('facilityData',onData); h.removeListener('facilityDataEnd',onEnd);
      resolve(v);
    };
    const onData=r=>{if(r&&r.userRequestId===id)c.add(r);};
    const onEnd=r=>{if(r&&r.userRequestId===id)finish(c.finish());};
    h.on('facilityData',onData);h.on('facilityDataEnd',onEnd);
    timer=setTimeout(()=>finish(null),timeout);
    try{h.requestFacilityData(def,id,icao);}catch(_){finish(null);}
  });
}
async function airportGates(h,icao,timeout) {
  // Some runtime versions don't expose nested airline data. Never invent codes:
  // retry geometric-only definition, whose codes remain null (unknown).
  return await queryAirport(h,icao,true,timeout)||await queryAirport(h,icao,false,timeout);
}
function getPose(h,cfg,timeout) {
  return new Promise(resolve=>{
    try {
      let set=definitions.get(h); if(!set) definitions.set(h,set=new Set());
      if(!set.has(DEF_POSE)) {
        h.addToDataDefinition(DEF_POSE,'ATC ID',null,cfg.dataType.STRING32);
        for(const [name,unit] of [['PLANE LATITUDE','degrees'],['PLANE LONGITUDE','degrees'],
          ['PLANE HEADING DEGREES TRUE','degrees'],['SIM ON GROUND','bool'],['GROUND VELOCITY','knots'],
          ['BRAKE PARKING POSITION','bool']]) h.addToDataDefinition(DEF_POSE,name,unit,cfg.dataType.FLOAT64);
        set.add(DEF_POSE);
      }
    } catch(_) {resolve(null);return;}
    let timer,finished=false;
    const id=nextId();
    const finish=v=>{
      if(finished)return;finished=true;clearTimeout(timer);h.removeListener('simObjectData',onData);resolve(v);
    };
    const onData=r=>{
      if(!r||r.requestID!==id)return;
      try{
        const b=r.data,reg=clean(b.readString32()),lat=b.readFloat64(),lon=b.readFloat64(),hdg=b.readFloat64(),
          onGround=b.readFloat64(),gs=b.readFloat64(),brake=b.readFloat64();
        finish(validCoord(lat,lon)&&Number.isFinite(hdg)&&hdg>=0&&hdg<=360&&Number.isFinite(gs)&&gs>=0&&onGround===1&&brake===1
          ?{reg,lat,lon,hdg,gs,at:Date.now()}:null);
      }catch(_){finish(null);}
    };
    h.on('simObjectData',onData);timer=setTimeout(()=>finish(null),timeout);
    try{h.requestDataOnSimObject(id,DEF_POSE,cfg.objectId,cfg.period.ONCE,0,0,0,0);}catch(_){finish(null);}
  });
}
const distance = (a,b) => Math.hypot((a.lat-b.lat)*meters,(((a.lon-b.lon+540)%360)-180)*meters*
  Math.cos((a.lat+b.lat)/2*Math.PI/180));
const angle = (a,b) => Math.abs((((a-b)+540)%360)-180);
const airlineRank=s=>s.codes===null?2:s.codes.some(x=>x==='AFR'||x==='LAT')?0:s.codes.length===0?1:3;
function chooseGate(airport,model,reg,pose) {
  if(!airport)return unavailable('scenery-unavailable');
  const radius=minRadius[model];
  if(!radius)return unavailable('unknown-model');
  const compatible=airport.stands.filter(x=>x.radius>=radius&&(radius<32||[10,15].includes(x.type)));
  // A repeated name in a scenery is not a unique actionable gate designation.
  const counts=new Map();
  for(const s of airport.stands)counts.set(s.label,(counts.get(s.label)||0)+1);
  const unique=compatible.filter(x=>counts.get(x.label)===1);
  const result=(s,status)=>({status,label:s.label,source:'MSFS scenery',availability:'unverified',
    radius:s.radius,airlinePreference:airlineRank(s)===0?'scenery-code-match':airlineRank(s)===1?'scenery-unrestricted':airlineRank(s)===2?'unknown':'other-scenery-code'});
  if(pose&&reg&&pose.reg===reg&&Date.now()-pose.at<=10000&&pose.gs<=1.5) {
    // All actual gate records considered for ambiguity; only a unique named,
    // radius-compatible close match may be observed. A planned gate isn't proof.
    const near=airport.stands.filter(s=>distance(s,pose)<=10&&angle(s.heading,pose.hdg)<=35);
    if(near.length===1&&unique.includes(near[0]))return result(near[0],'observed');
  }
  // Prefer valid AFR/LAT metadata, then documented CDG long-haul hall letters
  // if present in the scenery. Actual terminal/availability remains unverified.
  // Source: Air France, "Changement de noms des terminaux à CDG" (2E K/L/M).
  const hallRank=s=>airport.icao==='LFPG'&&radius>=32&&!/^[KLM]\d/.test(s.label)?1:0;
  const typeRank=s=>radius>=32?([10,15].includes(s.type)?0:1):([8,9].includes(s.type)?0:1);
  const candidates=unique.filter(s=>airlineRank(s)<3).sort((a,b)=>airlineRank(a)-airlineRank(b)||
    hallRank(a)-hallRank(b)||typeRank(a)-typeRank(b)||a.radius-b.radius||a.label.localeCompare(b.label,'en',{numeric:true}));
  return candidates.length?result(candidates[0],'planned'):unavailable('no-compatible-named-gate');
}
async function plannedServiceGates(sim,route,cfg,timeout=3500) {
  const from=airportId(route&&route.from),to=airportId(route&&route.to),model=clean(route&&route.type),reg=clean(route&&route.reg);
  const both=r=>({departure:unavailable(r),arrival:unavailable(r)});
  if(!from||!to||!minRadius[model])return both('invalid-flight');
  const h=sim.handle;
  if(!h||!sim.connected||sim.inSim===false)return both('simulator-unavailable');
  try {
    const [a,b]=await Promise.all([airportGates(h,from,timeout),from===to?Promise.resolve(null):airportGates(h,to,timeout)]);
    if(sim.handle!==h||!sim.connected||sim.inSim===false)return both('simulator-unavailable');
    const pose=reg?await getPose(h,cfg,timeout):null;
    if(sim.handle!==h||!sim.connected||sim.inSim===false)return both('simulator-unavailable');
    // Pose can never establish arrival for a separate flight airport; only the
    // selected departure gate is potentially observed. Arrival stays planned.
    return {departure:chooseGate(a,model,reg,pose),arrival:chooseGate(from===to?a:b,model,reg,null)};
  }catch(_){return both('scenery-unavailable');}
}
// Arrival-only observer. No fallback to a forecast gate; the exact pose must be
// live after parking, at the confirmed destination, with exact registration.
async function observedParkingGate(sim,route,cfg,timeout=2400){
  const at=airportId(route?.airport),reg=clean(route?.reg),model=clean(route?.type);
  if(!at||!reg||!minRadius[model]||!sim?.connected||sim.inSim===false||!sim.handle)return null;
  const h=sim.handle;
  try{
    const airport=await airportGates(h,at,timeout);
    if(!airport||sim.handle!==h||!sim.connected||sim.inSim===false)return null;
    const pose=await getPose(h,cfg,timeout);
    if(!pose||sim.handle!==h||!sim.connected||sim.inSim===false)return null;
    const result=chooseGate(airport,model,reg,pose);
    return result.status==='observed'?{reg,airport:at,label:result.label,at:pose.at}:null;
  }catch(_){return null;}
}
module.exports={plannedServiceGates,observedParkingGate,collectAirport,chooseGate,gateName,minRadius};
