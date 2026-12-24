'use strict';
// LAT Dispatch fallback for flight simulation only. Read-only third-party route
// lookup. No flight/registration/account identifiers are transmitted.
const {distanceNm}=require('./geo');
const TYPES=new Set(['A319','A320','A321','A359','B738','B38M','B77W']);
const icao=x=>typeof x==='string'&&/^[A-Z]{4}$/.test(x);
const coord=(a)=>a&&typeof a.lat==='number'&&typeof a.lon==='number'&&Number.isFinite(a.lat)&&Number.isFinite(a.lon)&&Math.abs(a.lat)<=90&&Math.abs(a.lon)<=180;
const dist=(a,b)=>distanceNm(a.lat,a.lon,b.lat,b.lon);
const int=x=>typeof x==='number'&&Number.isFinite(x);
const label=x=>typeof x==='string'?x.slice(0,120):'';
const ownKeys=['number','reg','from','to','type','depEst','arrEst'];
function validFlight(f){return !!f&&/^LAT\d{2,4}[A-Z]?$/.test(f.number||'')&&/^[A-Z0-9-]{3,10}$/.test(f.reg||'')&&icao(f.from)&&icao(f.to)&&f.from!==f.to&&TYPES.has(f.type)&&int(f.depEst)&&int(f.arrEst)&&f.arrEst>f.depEst&&f.arrEst-f.depEst<86400000;}
function same(a,b){return !!a&&!!b&&ownKeys.every(k=>a[k]===b[k]);}
function airport(aps,code){const a=aps?.[code];return coord(a)?{icao:code,name:label(a.name)||code,lat:a.lat,lon:a.lon,elev:int(a.elev)?a.elev:null,rwy:'',notams:[]}:null;}
function routeFromDetail(f,detail,origin,destination){
 if(!detail||detail.fromICAO!==f.from||detail.toICAO!==f.to||!Number.isSafeInteger(detail.id)||detail.id<1)return null;
 const n=detail.route?.nodes;if(!Array.isArray(n)||n.length<3||n.length>400||n[0]?.ident!==f.from||n[0]?.type!=='APT'||n.at(-1)?.ident!==f.to||n.at(-1)?.type!=='APT')return null;
 if(n.some(x=>!coord(x)||!/^[-A-Z0-9]{2,12}$/.test(x.ident||'')))return null;
 if(dist(n[0],origin)>15||dist(n.at(-1),destination)>15)return null;
 let distance=0;
 for(let i=1;i<n.length;i++){const leg=dist(n[i-1],n[i]);if(leg>1700||!Number.isFinite(leg))return null;distance+=leg;}
 const direct=dist(origin,destination);if(distance<direct*0.9||distance>direct*2.2)return null;
 // Preserve explicit airway names where supplied. Missing links are route-list
 // separators, not an assertion that arbitrary DCT legs are permitted.
 const points=n.slice(1,-1).map(x=>({ident:x.ident,lat:x.lat,lon:x.lon,alt:null,via:/^[A-Z0-9-]{1,10}$/.test(x.via?.ident||'')?x.via.ident:'',name:label(x.name),fuelKg:null,windDir:null,windKt:null,oat:null,eltSec:null}));
 const tokens=[];let prior='';
 for(const x of points){if(x.via&&x.via!==prior)tokens.push(x.via);tokens.push(x.ident);prior=x.via;}
 return {id:detail.id,cycle:label(detail.cycle?.ident)||'non précisé',updatedAt:label(detail.updatedAt),source:'Flight Plan Database',url:'https://flightplandatabase.com/plan/'+detail.id,points,route:tokens.join(' '),distanceNm:Math.round(distance)};
}
function observedFuel(reports,who,f,now){
 const mins=(f.arrEst-f.depEst)/60000;if(!who||mins<30)return null;
 const rows=(Array.isArray(reports)?reports:[]).filter(r=>r?.pilotMatricule===who&&r.mode==='sim'&&r.planAircraft===f.type&&int(r.blockMinutes)&&r.blockMinutes>=mins*.65&&r.blockMinutes<=mins*1.5&&int(r.flightMinutes)&&r.flightMinutes>0&&int(r.fuelUsedKg)&&r.fuelUsedKg>0&&int(r.distanceNm)&&r.distanceNm>50&&Number.isFinite(Date.parse(r.date))&&Date.parse(r.date)<=now&&now-Date.parse(r.date)<180*86400000).slice(0,20);
 if(rows.length<3)return null;
 const rates=rows.map(r=>r.fuelUsedKg/r.blockMinutes*60).sort((a,b)=>a-b);
 const med=rates.length%2?rates[(rates.length-1)/2]:(rates[rates.length/2-1]+rates[rates.length/2])/2;
 return {samples:rows.length,kgPerHour:Math.round(med/10)*10,estimatedBurnKg:Math.round(med*mins/60/10)*10};
}
async function json(url,fetcher,timeout=9000){
 try{const r=await fetcher(url,{headers:{Accept:'application/json'},signal:AbortSignal.timeout(timeout)});if(!r.ok)return null;return await r.json();}catch(_){return null;}
}
async function weather(f,fetcher,now){
 const ids=f.from+','+f.to,root='https://aviationweather.gov/api/data/';
 const [m,t]=await Promise.all([json(root+'metar?ids='+ids+'&format=json',fetcher),json(root+'taf?ids='+ids+'&format=json',fetcher)]);
 const out={};
 for(const c of [f.from,f.to]){
  const o=(Array.isArray(m)?m:[]).find(x=>x.icaoId===c&&int(x.obsTime)&&x.obsTime*1000<=now+120000&&now-x.obsTime*1000<3*3600000);
  const at=(c===f.from?f.depEst:f.arrEst)/1000;
  const a=(Array.isArray(t)?t:[]).find(x=>x.icaoId===c&&int(x.validTimeFrom)&&int(x.validTimeTo)&&x.validTimeFrom<=at&&x.validTimeTo>at);
  out[c]={metar:typeof o?.rawOb==='string'?o.rawOb.slice(0,1200):'',taf:typeof a?.rawTAF==='string'?a.rawTAF.slice(0,2000):'',observedAt:o?.obsTime?o.obsTime*1000:null,tafValidFrom:a?.validTimeFrom?a.validTimeFrom*1000:null,tafValidTo:a?.validTimeTo?a.validTimeTo*1000:null};
 }return out;
}
async function findRoute(f,origin,destination,fetcher){
 const root='https://api.flightplandatabase.com/';
 const list=await json(root+'search/plans?fromICAO='+f.from+'&toICAO='+f.to+'&limit=5',fetcher);
 if(!Array.isArray(list))return null;
 const ordered=list.filter(x=>x.fromICAO===f.from&&x.toICAO===f.to&&Number.isSafeInteger(x.id)&&x.id>0).sort((a,b)=>{
  const cycle=x=>Number(x.cycle?.year||0)*100+Number(x.cycle?.release||0);
  return cycle(b)-cycle(a)||Date.parse(b.updatedAt||'')-Date.parse(a.updatedAt||'');
 });
 // A single detailed request, never upload, like or create a public plan.
 if(!ordered.length)return null;
 return routeFromDetail(f,await json(root+'plan/'+ordered[0].id,fetcher),origin,destination);
}
async function generate({flight,airports,reports,who,now=Date.now(),fetcher=fetch}){
 if(!validFlight(flight)||!who)throw Error('Vol ou pilote non confirmé.');
 const origin=airport(airports,flight.from),destination=airport(airports,flight.to);if(!origin||!destination)throw Error('Coordonnées du programme LAT indisponibles.');
 const [sourceRoute,wx]=await Promise.all([findRoute(flight,origin,destination,fetcher),weather(flight,fetcher,now)]);
 const distance=Math.round(dist(origin,destination)),observed=observedFuel(reports,who,flight,now);
 return {flight:Object.fromEntries(ownKeys.map(k=>[k,flight[k]])),origin,destination,generatedAt:now,blockMinutes:Math.round((flight.arrEst-flight.depEst)/60000),directDistanceNm:distance,sourceRoute,weather:wx,observedFuel:observed};
}
function importPln(xml,draft){
 if(typeof xml!=='string'||xml.length>2000000||/<!DOCTYPE|<!ENTITY/i.test(xml)||!/<FlightPlan\.FlightPlan\b[^>]*>/i.test(xml))throw Error('Fichier PLN inconnu ou non autorisé.');
 const tag=(src,t)=>new RegExp('<'+t+'\\s*>([^<]*)<\\/'+t+'\\s*>','i').exec(src)?.[1]?.trim()||'';
 if(tag(xml,'FPType').toUpperCase()!=='IFR'||tag(xml,'DepartureID')!==draft.flight.from||tag(xml,'DestinationID')!==draft.flight.to)throw Error('Le fichier IFR ne correspond pas au départ et à l’arrivée du vol choisi.');
 const dms=(v,lat)=>{const a=/^([NSEW])\s*(\d{1,3})[° ]+\s*(\d{1,2})['’ ]+\s*(\d+(?:\.\d+)?)["”]?\s*$/i.exec(v.trim());if(!a)return null;const dir=a[1].toUpperCase(),deg=Number(a[2]),m=Number(a[3]),sec=Number(a[4]);if((lat?!/[NS]/.test(dir):!/[EW]/.test(dir))||m>=60||sec>=60||deg+(m+sec/60)/60>(lat?90:180))return null;return (dir==='S'||dir==='W'?-1:1)*(deg+m/60+sec/3600);};
 const rows=[...xml.matchAll(/<ATCWaypoint\b([^>]*)>([\s\S]*?)<\/ATCWaypoint\s*>/gi)];if(!rows.length||rows.length>400)throw Error('Aucun point exploitable dans ce PLN.');
 const points=[];let allCoords=true;
 for(let i=0;i<rows.length;i++){const [,attr,body]=rows[i],id=tag(body,'ICAOIdent')||/\bid\s*=\s*["']([^"']+)["']/i.exec(attr)?.[1]||'';if(!/^[A-Z0-9-]{2,12}$/.test(id))throw Error('Point PLN non reconnu.');
  if((i===0&&id===draft.flight.from)||(i===rows.length-1&&id===draft.flight.to))continue;
  const type=tag(body,'ATCWaypointType');if(type==='Airport')throw Error('Aéroport intermédiaire non pris en charge.');
  const pos=tag(body,'WorldPosition').split(','),lat=dms(pos[0]||'',true),lon=dms(pos[1]||'',false);
  if(lat===null||lon===null)allCoords=false;
  points.push({ident:id,lat,lon,alt:null,via:'',name:'',fuelKg:null,windDir:null,windKt:null,oat:null,eltSec:null});
 }
 if(!points.length)throw Error('PLN sans route en-route : aucun point IFR à importer.');
 let distance=null;if(allCoords){const l=[draft.origin,...points,draft.destination];distance=Math.round(l.slice(1).reduce((n,x,i)=>n+dist(l[i],x),0));}
 return {id:null,cycle:'non indiqué dans le PLN',updatedAt:'',source:'Plan IFR MSFS importé',url:'',points:allCoords?points:[],route:points.map(p=>p.ident).join(' '),distanceNm:distance,geometryComplete:allCoords};
}
function trackerPlan(draft,opts={}){
 const f=draft.flight,r=draft.sourceRoute,route=opts.useRoute===true&&r?r:null;
 const fuel=typeof opts.fuelKg==='number'&&Number.isFinite(opts.fuelKg)&&opts.fuelKg>0&&opts.fuelKg<=250000?Math.round(opts.fuelKg):null;
 const alt=Number.isInteger(opts.flightLevel)&&opts.flightLevel>=100&&opts.flightLevel<=450?opts.flightLevel*100:null;
 return {latDispatch:true,dispatchRoute:route?{id:route.id,source:route.source,cycle:route.cycle,updatedAt:route.updatedAt,url:route.url}:null,dispatchFuelEstimate:draft.observedFuel,
  callsign:f.number,flightNumber:f.number,aircraft:f.type,registration:f.reg,origin:draft.origin,destination:draft.destination,generatedAt:draft.generatedAt,schedOut:f.depEst,schedIn:f.arrEst,blockSec:draft.blockMinutes*60,
  route:route?.route||'',route_points:route?.points||[],distanceNm:route?.distanceNm||draft.directDistanceNm,cruiseAlt:alt,steps:[],sid:'',star:'',toc:null,tod:null,eteSec:null,alternate:null,
  fuelPlanKg:fuel,fuel:fuel?{ramp:fuel}:null,metarDep:draft.weather[f.from]?.metar||'',metarArr:draft.weather[f.to]?.metar||'',tafDep:draft.weather[f.from]?.taf||'',tafArr:draft.weather[f.to]?.taf||'',metarAltn:'',
  pax:null,zfwKg:null,towKg:null,avgWindComp:null};
}
function printable(d,opts={}){
 const p=trackerPlan(d,opts),f=d.flight,esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),utc=x=>Number.isFinite(x)?new Date(x).toISOString().slice(0,16).replace('T',' ')+'Z':'Non renseigné';
 const route=p.dispatchRoute,est=d.observedFuel;
 return '<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'"><style>@page{size:A4;margin:13mm}body{font-family:Arial,sans-serif;font-size:10pt;color:#122747}header{background:#102849;color:#fff;padding:16px;border-left:7px solid #c91d3c}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#eef3f8;padding:8px}h2{font-size:13pt}a{color:#154b8b}footer{font-size:8pt;border-top:1px solid #aebdd0;padding-top:8px}</style></head><body><header><b>LES AILES TRICOLORES</b><h1>LAT Dispatch · dossier de vol</h1>'+esc(f.number+' · '+f.from+' → '+f.to+' · '+f.type+' / '+f.reg)+'</header><h2>Programme LAT</h2><p>Départ '+esc(utc(f.depEst))+' · Arrivée '+esc(utc(f.arrEst))+'<br>Bloc prévu : '+esc(d.blockMinutes)+' min · Distance directe '+esc(d.directDistanceNm)+' NM</p><h2>Route IFR indicative</h2><p>'+esc(route?route.source+' · '+route.cycle+(route.url?' · '+route.url:''):'Aucune route sélectionnée. Suivi LAT uniquement.')+'</p><pre>'+esc(p.route||'Non renseignée')+'</pre><p>Vérifier route, AIRAC, restrictions et procédures dans le simulateur. Pas de validation opérationnelle.</p><h2>Météo · NOAA Aviation Weather Center</h2>'+[f.from,f.to].map(c=>'<b>'+esc(c)+'</b><pre>'+esc(d.weather[c]?.metar||'METAR indisponible')+'\n'+esc(d.weather[c]?.taf||'TAF indisponible')+'</pre>').join('')+'<h2>Préparation avion</h2><p>Niveau choisi : '+esc(p.cruiseAlt?'FL'+p.cruiseAlt/100:'Non renseigné')+'<br>Carburant embarqué choisi : '+esc(p.fuelPlanKg?p.fuelPlanKg+' kg':'Non renseigné')+'<br>'+esc(est?'Consommation indicative hors réserve : '+est.estimatedBurnKg+' kg · '+est.samples+' relevés personnels comparables.':'Données insuffisantes pour une estimation de consommation.')+'</p><p>Masse, dégagement, réserves et procédures à compléter. Aucun chiffre manquant n’est inventé.</p><footer>Document de simulation uniquement · non destiné à l’aviation réelle · '+esc(utc(d.generatedAt))+'</footer></body></html>';
}
module.exports={generate,trackerPlan,routeFromDetail,observedFuel,validFlight,same,printable,importPln};
