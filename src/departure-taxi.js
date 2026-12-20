'use strict';
// Reprendre le graphe réellement transmis par l'ATC LAT. Ne pas inventer de raccord.
const { distM } = require('./roulage');
const norm = v => typeof v === 'string' ? v.trim().toUpperCase().replace(/\s+/g,' ') : '';
const match = (a,b) => !!norm(a) && norm(a) === norm(b);
const point = p => p && Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat)<=90 && Math.abs(p.lon)<=180;
const name = v => typeof v === 'string' && v.length<=24 && /^[\w ./'-]*$/.test(v);
function sceneDepartureRoute(data,plan,assigned,ap,own) {
  if(data?.app!=='ATC'||data.schema!==1||data.source!=='msfs'||assigned?.from!=='atc-lat'||assigned.kind!=='dep' ||
      !match(plan?.callsign,data.callsign)||!match(assigned.callsign,data.callsign)||!match(plan?.origin?.icao,data.origin)||
      !match(plan?.destination?.icao,data.dest)||!match(ap?.icao,data.origin)||!Number.isFinite(plan.generatedAt)||
      plan.generatedAt<=0||data.generatedAt!==plan.generatedAt||!match(assigned.rwy,data.rwy)||!/^\d{2}[LRC]?$/.test(data.rwy)||
      typeof data.holdingConfirmed!=='boolean'||!point(data.threshold)||!Array.isArray(data.points)||data.points.length<2||data.points.length>500||
      !Array.isArray(data.names)||data.names.length!==data.points.length-1||!data.names.every(name)||!Array.isArray(data.via)||!point(own)) return null;
  const center={lat:+ap.lat,lon:+ap.lon};
  if(!point(center)||distM(center,own)>8000||distM(center,data.threshold)>8000||
      data.points.some(p=>!point(p)||distM(center,p)>8000))return null;
  const via=data.via.map(v=>v?.twy?norm(v.twy):v?.rwy?'PISTE '+norm(v.rwy):null);
  if(!via.length||via.some(v=>!v))return null;
  const names=data.names.map(norm).filter(Boolean).filter((v,i,a)=>i===0||v!==a[i-1]);
  // Les six premières voies annoncées ne suffisent pas à confirmer un trajet plus long.
  if(JSON.stringify(names)!==JSON.stringify(via))return null;
  if(JSON.stringify(via.filter(v=>!v.startsWith('PISTE ')))!==JSON.stringify((assigned.via||[]).map(norm))||
     JSON.stringify(via.filter(v=>v.startsWith('PISTE ')).map(v=>v.slice(6)))!==JSON.stringify((assigned.crossings||[]).map(norm)))return null;
  const path=data.points;
  const end=path[path.length-1];
  if(distM(end,data.threshold)>1600)return null;
  const ways=Array.isArray(data.ways)?data.ways.slice(0,230).filter(w=>w&&['twy','lane','rwy'].includes(w.k)&&name(w.ref)&&
    Array.isArray(w.g)&&w.g.length===2&&w.g.every(p=>Array.isArray(p)&&p.length===2&&point({lat:p[0],lon:p[1]}))):[];
  const lengthM=Math.round(path.slice(1).reduce((sum,p,i)=>sum+distM(path[i],p),0));
  return {ok:true,icao:data.origin,rwy:data.rwy,thr:{...data.threshold,ident:data.rwy},center,ways,source:'msfs',
    route:{ok:true,path,names:data.names,legs:via,lengthM,end,approx:!data.holdingConfirmed,holdingConfirmed:data.holdingConfirmed},
    say:'Roulage piste '+data.rwy+' via '+via.join(', ')+(data.holdingConfirmed?' : tracé de la scène MSFS, jusqu’au point d’arrêt.':' : voies de la scène MSFS, point d’arrêt non confirmé. Suis la clairance et le marquage.')};
}
module.exports={sceneDepartureRoute};
