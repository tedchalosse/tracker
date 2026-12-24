'use strict';
// Centre des opérations LAT : lecture seule de l'état partagé, aucune réservation
// ni écriture de journal. Les rotations sont des propositions de simulation.
const generator = require('./generateur');
const lat = require('./lat');
const MIN=60000, HOUR=60*MIN;
const LIVE_STALE=90*1000, FUTURE=15*1000, MAX_PLAN=22*HOUR, MAX_ROTATIONS=100;
const s=(x,n=80)=>typeof x==='string'?x.replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,n):'';
const reg=x=>{const t=s(x,20).toUpperCase();return /^[A-Z0-9-]{3,10}$/.test(t)?t:'';};
const icao=x=>{const t=s(x,8).toUpperCase();return /^[A-Z0-9]{4}$/.test(t)?t:'';};
const flt=x=>{const t=s(x,16).toUpperCase().replace(/\s+/g,'');return /^[A-Z0-9]{2,12}$/.test(t)?t:'';};
const number=(x,lo,hi)=> (typeof x==='number'||typeof x==='string'&&/^-?\d+(?:\.\d+)?$/.test(x))&&Number.isFinite(+x)&&+x>=lo&&+x<=hi?+x:null;
const integer=(x,lo=0,hi=Number.MAX_SAFE_INTEGER)=> {const n=number(x,lo,hi);return Number.isSafeInteger(n)?n:null;};
const timestamp=x=>typeof x==='number'&&Number.isFinite(x)?x:typeof x==='string'&&/^\d{4}-\d\d-\d\dT/.test(x)&&Number.isFinite(Date.parse(x))?Date.parse(x):null;
const safeDate=(x,now)=>{const a=timestamp(x);return a!==null&&a>0&&a<=now+FUTURE?a:null;};
const overlap=(a,b)=>a.depEst<b.arrEst&&b.depEst<a.arrEst;
const flightKey=n=>{const x=flt(n);const m=/^LAT0*(\d+[A-Z]?)$/.exec(x);return m?'LAT'+m[1]:x;};

function liveView(live,now){
  if(!live?.ready||live.error||!Array.isArray(live.list))return {ok:false,list:[],ignored:null};
  // Legacy client data may lack timestamp/phase: not treated as fresh here.
  const byId=new Map(), conflict=new Set();let ignored=0;
  for(const x of live.list){
    const id=s(x?.id,64),at=safeDate(x?.at,now);
    if(x?.mine===true&&live.share===false||!id||!x?.atKnown||at===null||now-at>LIVE_STALE||!s(x.pseudo,32)){ignored++;continue;}
    const ph=x.phaseKnown===true?integer(x.ph,0,8):null;
    const v={pilot:s(x.pseudo,32),callsign:flt(x.cs),from:icao(x.from),to:icao(x.to),
      type:s(x.ac,8).toUpperCase(),reg:reg(x.reg),phase:ph,at,mine:x.mine===true};
    if(byId.has(id)&&JSON.stringify(byId.get(id))!==JSON.stringify(v))conflict.add(id);
    else byId.set(id,v);
  }
  const list=[...byId.entries()].filter(([id])=>!conflict.has(id)).map(([,v])=>v).sort((a,b)=>a.pilot.localeCompare(b.pilot));
  return {ok:true,list,ignored:ignored+conflict.size};
}

function bookingIndex(b,now){
  if(!b?.ok||!Array.isArray(b.list))return {ok:false,map:new Map(),uncertain:new Set()};
  const map=new Map(),uncertain=new Set();
  for(const x of b.list){
    const k=reg(x?.reg),until=timestamp(x?.until);
    if(!k)return {ok:false,map:new Map(),uncertain:new Set()};
    if(until===null||typeof x.maint!=='boolean'){uncertain.add(k);continue;}
    if(until<=now)continue;
    if(map.has(k)){uncertain.add(k);continue;}
    map.set(k,{until,maint:x.maint});
  }
  return {ok:true,map,uncertain};
}

function maintenance(a,booking,state){
  const condition=number(a.condition,0,100), minutes=integer(a.minutes), cycles=integer(a.cycles);
  const sinceRaw=integer(a.since_check), since=sinceRaw!==null&&minutes!==null&&sinceRaw<=minutes?sinceRaw:null;
  const pending=integer(a.pending_maint,0,1000000), hard=typeof a.pending_hard==='boolean'?a.pending_hard:null;
  const remaining=since===null?null:Math.max(0,150*60-since);
  const flags=[];
  if(state==='grounded')flags.push({kind:'high',text:'Cloué au sol (état serveur < 60 %)'});
  if(booking?.maint)flags.push({kind:'high',text:'Maintenance en cours (créneau serveur)'});
  if(remaining!==null&&remaining===0)flags.push({kind:'high',text:'Grande visite due (150 h)'});
  else if(remaining!==null&&remaining<=600)flags.push({kind:'mid',text:'Grande visite à prévoir dans les 10 h'});
  if(pending!==null&&pending>0)flags.push({kind:'mid',text:'Maintenance reportée : '+pending+' min inscrites'});
  if(hard===true)flags.push({kind:'high',text:'Contrôle conseillé après atterrissage dur enregistré'});
  const unknown=condition===null||since===null||pending===null||hard===null;
  return {condition,minutes,cycles,since,remaining,pending,hard,flags,unknown};
}

function fleetView(h,b,live,now){
  if(!h?.ok||!Array.isArray(h.fleet))return {ok:false,bookingsOk:false,list:[]};
  const bookings=bookingIndex(b,now),byReg=new Map(),duplicate=new Set();
  for(const x of h.fleet){const k=reg(x?.reg);if(!k)continue;if(byReg.has(k)){duplicate.add(k);continue;}byReg.set(k,x);}
  const contacts=new Map();
  for(const x of live.list)if(x.reg)contacts.set(x.reg,(contacts.get(x.reg)||0)+1);
  const list=[];
  for(const [k,a] of byReg){
    const type=s(a.type,8).toUpperCase(), location=icao(a.location), bk=bookings.map.get(k);
    const condition=number(a.condition,0,100),contactCount=contacts.get(k)||0;
    const status=duplicate.has(k)||a.active!==true&&a.active!==false?'unknown':
      a.active===false?'retired':
      bk?.maint?'maintenance':
      condition!==null&&condition<60?'grounded':
      !bookings.ok||bookings.uncertain.has(k)||condition===null||!location?'unknown':
      bk?'reserved':contactCount?'conflict':'available';
    const m=maintenance(a,bk,status);
    const eligible=status==='available'&&Object.hasOwn(generator.TYPES,type)&&m.remaining!==null&&m.remaining>0&&m.pending===0&&m.hard===false;
    list.push({reg:k,type,location,status,eligible,maintenance:m,until:bk?.until??null,stateAt:safeDate(a.updated_at,now),contactCount});
  }
  list.sort((a,b)=>a.reg.localeCompare(b.reg));
  return {ok:true,bookingsOk:bookings.ok,list};
}

function delays(stats,now){
  if(!stats?.ok||!Array.isArray(stats.stats?.recent))return {ok:false,list:[],checked:null};
  const seen=new Set(),list=[];
  let checked=0;
  for(const x of stats.stats.recent.slice(0,8)){
    const at=safeDate(x?.flown_at,now),delay=integer(x?.delay_min,-720,1440),callsign=flt(x?.flight_number),from=icao(x?.dep),to=icao(x?.arr);
    if(at===null||!callsign||!from||!to||delay===null||typeof x.on_time!=='boolean')continue;
    const key=[callsign,from,to,at,s(x.pseudo,32)].join('|');
    if(seen.has(key))continue;seen.add(key);checked++;
    if(x.on_time!==false||delay<=15)continue;
    list.push({pilot:s(x.pseudo,32),callsign,from,to,delay,at});
  }
  return {ok:true,list,checked};
}

function safeLegs(r,a,now,airports,used,active){
  if(!r?.ok||!Array.isArray(r.legs)||!r.legs.length||r.legs.length>7)return null;
  let previous=null;const legs=[];
  for(const x of r.legs){
    const from=icao(x.from),to=icao(x.to),number=flt(x.number),depEst=timestamp(x.depEst),arrEst=timestamp(x.arrEst);
    const block=integer(x.blockMin,1,1320);
    if(!from||!to||from===to||!number||!airports[from]||!airports[to]||x.type!==a.type||depEst===null||arrEst===null||
        block===null||arrEst!==depEst+block*MIN||depEst<now||arrEst>now+MAX_PLAN||
        !previous&&from!==a.location||previous&&(from!==previous.to||depEst-previous.arrEst<45*MIN))return null;
    const spec=generator.TYPES[a.type],km=lat.km(airports[from],airports[to]);
    const cat=generator.catOf(km);
    if(!spec||km>spec.maxKm||!spec.cats.includes(cat)||spec.wide&&(!generator.WIDE.has(from)||!generator.WIDE.has(to)))return null;
    if(previous){const turn=a.type==='A359'&&previous.cat==='long'?120:generator.TURN[previous.cat];if(depEst<previous.arrEst+turn*MIN)return null;}
    const l={number,from,to,depEst,arrEst,blockMin:block,type:a.type,cat};
    if(active.has(flightKey(number))||used.some(y=>flightKey(y.number)===flightKey(number)&&overlap(y,l))||legs.some(y=>flightKey(y.number)===flightKey(number)&&overlap(y,l)))return null;
    legs.push(l);previous=l;
  }
  // Estimate only, using the official virtual hangar 150 h counter. A rotation
  // approaching a major visit is not proposed, never changing its state.
  if(a.maintenance.remaining!==null&&legs.reduce((n,x)=>n+x.blockMin,0)>=a.maintenance.remaining)return null;
  const end=legs.at(-1).arrEst;
  return {reg:a.reg,type:a.type,from:a.location,legs,start:legs[0].depEst,end,blockTotal:legs.reduce((n,x)=>n+x.blockMin,0)};
}

function plan(fleet,live,program,now,airports=lat.BUNDLED.airports,make=generator.day){
  if(!fleet.ok||!fleet.bookingsOk||!Array.isArray(program?.list)||!program.list.length)return {ok:false,list:[],reason:'État flotte/réservations ou programme indisponible.'};
  const result=[],used=[],active=new Set(live.list.map(x=>flightKey(x.callsign)).filter(Boolean));
  const eligible=fleet.list.filter(a=>a.eligible);
  for(const a of eligible.slice(0,MAX_ROTATIONS)){
    if(!airports[a.location]){result.push({reg:a.reg,type:a.type,from:a.location,reason:'Aéroport absent du catalogue de planification.'});continue;}
    const cats=generator.TYPES[a.type].cats;let rotation=null;
    const matchingProgram=program.list.filter(f=>s(f?.type,8).toUpperCase()===a.type);
    for(const cat of cats){
      for(let seed=0;seed<5&&!rotation;seed++){
        try{
          const r=make({type:a.type,cat,from:a.location,now,program:matchingProgram,airports,seed:a.reg+'|'+seed,hub:'LFPG'});
          rotation=safeLegs(r,a,now,airports,used,active);
        }catch(e){/* no invented replacement */}
      }
      if(rotation)break;
    }
    if(rotation){used.push(...rotation.legs);result.push(rotation);}
    else result.push({reg:a.reg,type:a.type,from:a.location,reason:'Aucune rotation compatible avec horaires, escales, visite et autres propositions.'});
  }
  return {ok:true,list:result,source:program.source==='serveur'&&!program.error?'catalogue partagé consulté (durées estimées selon le type)':'catalogue intégré/données programme non actualisées',limited:eligible.length>MAX_ROTATIONS};
}

function snapshot({hangar,bookings,live,stats,program,now=Date.now(),airports,make,includeRotations=true}){
  const l=liveView(live,now), f=fleetView(hangar,bookings,l,now);
  return {at:now,live:l,fleet:f,delays:delays(stats,now),rotations:includeRotations?plan(f,l,program,now,airports,make):{ok:false,list:[],reason:'Programme daté : consulter Ma journée. Aucune suggestion de vol.'}};
}

// Acquisition limitée : seules les colonnes utiles aux opérations sont
// lues, pas les identifiants de pilote, appareils non nécessaires ou rapports
// complets. L'authentification existante et les RLS restent inchangées.
async function fleetRead(chat){
  try{
    await chat.session();
    const r=await chat.sb.from('aircraft_state').select('reg,type,location,active,condition,minutes,cycles,since_check,pending_maint,pending_hard,updated_at').order('reg');
    return r.error||!Array.isArray(r.data)?{ok:false}:{ok:true,fleet:r.data};
  }catch(e){return {ok:false};}
}
async function delayRead(chat){
  try{
    await chat.session();
    const r=await chat.sb.from('company_flight_log').select('pseudo,flight_number,dep,arr,on_time,delay_min,flown_at').order('flown_at',{ascending:false}).limit(8);
    return r.error||!Array.isArray(r.data)?{ok:false}:{ok:true,stats:{recent:r.data}};
  }catch(e){return {ok:false};}
}

// Lecture ciblée, seulement pour l'immatriculation choisie par le pilote.
// Les mêmes politiques RLS que le hangar s'appliquent, sans identifiant de compte ni GPS.
async function history(chat,registration,max=50,now=Date.now()){
  const k=reg(registration), limit=[25,50,100,200].includes(max)?max:50;
  if(!k)return {ok:false,reg:'',error:'Immatriculation invalide.'};
  try{
    await chat.session();
    const h=await chat.sb.from('aircraft_state').select('reg').eq('reg',k).maybeSingle();
    if(h.error||!h.data)return {ok:false,reg:k,error:'Avion non confirmé dans le hangar.'};
    const r=await chat.sb.from('aircraft_log').select('id,reg,kind,at,callsign,dep,arr,minutes,rate,cond_before,cond_after,note').eq('reg',k).order('at',{ascending:false}).order('id',{ascending:false}).limit(limit+1);
    if(r.error||!Array.isArray(r.data))return {ok:false,reg:k,error:'Historique non disponible.'};
    const seen=new Set(),list=[];
    for(const x of r.data.slice(0,limit)){
      const id=typeof x?.id==='number'&&!Number.isSafeInteger(x.id)?'':s(String(x?.id??''),32),at=safeDate(x?.at,now);
      if(!/^[1-9]\d{0,18}$/.test(id)||seen.has(id)||reg(x?.reg)!==k||at===null||!['vol','maintenance','direction'].includes(x.kind))continue;
      seen.add(id);
      list.push({kind:x.kind,at,callsign:flt(x.callsign),dep:icao(x.dep),arr:icao(x.arr),minutes:integer(x.minutes,0,1440),rate:integer(x.rate,-10000,10000),
        before:number(x.cond_before,0,100),after:number(x.cond_after,0,100),note:s(x.note,200)});
    }
    return {ok:true,reg:k,list,limit,more:r.data.length>limit,at:now};
  }catch(e){return {ok:false,reg:k,error:'Historique non disponible.'};}
}
module.exports={snapshot,liveView,bookingIndex,fleetView,maintenance,delays,plan,safeLegs,history,fleetRead,delayRead,LIVE_STALE,MAX_PLAN};
