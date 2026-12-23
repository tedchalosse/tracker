'use strict';
// Carnet personnel calculé exclusivement depuis les rapports locaux clôturés.
// Aucun appel réseau, aucun ajout à l'historique de la compagnie.
const AIRPORTS = require('./data/vols.json').airports;
const normalized = s => typeof s === 'string' ? s.normalize('NFKC').trim().replace(/\s+/g,' ').toUpperCase() : '';
const matricule = s => /^LAT\d{3,19}$/.test(normalized(s)) ? normalized(s) : '';
const validDate = s => typeof s === 'string' && /^\d{4}-\d\d-\d\dT/.test(s) && Number.isFinite(Date.parse(s));
const airport = s => /^[A-Z0-9]{3,4}$/.test(normalized(s)) ? normalized(s) : '';
const minutes = n => Number.isFinite(n) && n >= 0 && n <= 2880 ? Math.round(n) : null;
const landingRate = n => Number.isFinite(n) && n < 0 && n >= -10000 ? Math.round(n) : null;
const isMine = (r, person = {}) => {
  if (!r || typeof r !== 'object') return false;
  // Nouvelles versions : matricule vérifié au démarrage du vol. Anciens rapports :
  // seul le nom exact normalisé permet le rattachement, jamais un nom vide.
  if (r.pilotMatricule != null && r.pilotMatricule !== '') return !!matricule(person.matricule) && matricule(r.pilotMatricule) === matricule(person.matricule);
  const name = normalized(person.pilot);
  return !!name && normalized(r.pilot) === name;
};
function completed(r) {
  // Les anciens rapports sont émis à la phase Parking. L'atterrissage
  // enregistré ou un événement Parking confirme la clôture (y compris rejoindre
  // un vol déjà en cours). Les fichiers de reprise et rapports incomplets ne
  // deviennent pas des vols à eux seuls.
  return r?.mode === 'sim' && validDate(r.date) && (
    Number.isFinite(r.landingRate) && r.landingRate <= 0 && r.landingRate >= -10000 ||
    (Array.isArray(r.events) && r.events.some(e => e?.type === 'phase' && e.phase === 8))
  );
}
const code = v => typeof v === 'string' ? v.trim().toUpperCase().replace(/\s+/g,'') : '';
const REG = /^(?:[A-Z]{1,3}-[A-Z0-9]{2,6}|N\d{1,5}[A-Z]{0,2})$/;
function registrationOf(r) {
  // L'option avion du tracker est l'immatriculation réservée. Si elle n'a pas
  // été fournie, l'immatriculation renseignée dans l'OFP reste déclarative.
  const selected = code(r?.aircraft), planned = code(r?.registration);
  return REG.test(selected) ? { reg:selected, source:'tracker' } :
    REG.test(planned) ? { reg:planned, source:'plan' } : { reg:null, source:null };
}
const MODELS = {
  A318:'A318', A319:'A319', A19N:'A319neo', A320:'A320', A20N:'A320neo', A321:'A321', A21N:'A321neo',
  A359:'A350-900', A35K:'A350-1000', 'A350-900':'A350-900', 'A350-1000':'A350-1000',
  BCS1:'A220-100', A221:'A220-100', BCS3:'A220-300', A223:'A220-300',
  B738:'737-800', '737-800':'737-800', B38M:'737 MAX 8', '737MAX8':'737 MAX 8', B39M:'737 MAX 9',
  B77W:'777-300ER', '777-300ER':'777-300ER', B772:'777-200', B77L:'777-200LR', B773:'777-300', B77F:'777F'
};
function typeOf(r) {
  const planned = code(r?.planAircraft), picked = code(r?.aircraft);
  const type = planned || (REG.test(picked) ? '' : picked);
  if (!type) return 'Non renseigné';
  if (Object.hasOwn(MODELS,type)) return MODELS[type];
  // Conserver les codes OACI distincts (pas de regroupement A32* en A320).
  return /^[A-Z0-9]{3,4}$/.test(type) ? type : 'Non renseigné';
}
function reportKeys(r) {
  const keys=[];
  // Un id persistant de rotation ou de PIREP prévaut sur le nom du fichier.
  for (const field of ['recoveryId','flightId','reportId','id']) {
    const v=r[field];
    if ((typeof v==='string' && v.trim()) || Number.isFinite(v)) keys.push('id:'+String(v).trim());
  }
  // Copie ancienne / réexportation avec identifiant différent. Pas de fenêtre
  // temporelle arbitraire : deux vols du même numéro à des heures différentes
  // ne sont jamais fusionnés par simple ressemblance.
  keys.push(JSON.stringify(['arrival',Date.parse(r.date),airport(r.from),airport(r.to),normalized(r.flightNumber||r.callsign)]));
  return keys;
}
function selectReports(reports, person={}, opts={}) {
  const own=(Array.isArray(reports)?reports:[]).filter(r=>isMine(r,person));
  const rows=own.filter(completed).sort((a,b)=>Date.parse(b.date)-Date.parse(a.date));
  const seen=new Set(), real=[];
  let duplicates=0;
  for (const r of rows) {
    const keys=reportKeys(r);
    const duplicate=keys.some(k=>seen.has(k));
    keys.forEach(k=>seen.add(k));
    if (duplicate) { duplicates++; continue; }
    real.push(r);
  }
  const demo = opts.includeDemo ? own.filter(r=>r.mode==='demo' && validDate(r.date)).sort((a,b)=>Date.parse(b.date)-Date.parse(a.date)) : [];
  return { real, demo, duplicates, incomplete:own.filter(r=>r.mode!=='demo'&&!completed(r)).length };
}
function punctuality(r) {
  const p=r?.ponctualite;
  return p && typeof p.onTime==='boolean' && Number.isFinite(p.arrDelay) ? p : null;
}
function accumulate(rows) {
  let block=0,flight=0,blockKnown=0,flightKnown=0,landings=0,landingTotal=0,rated=0,onTime=0,delayTotal=0,missions=0;
  for (const r of rows) {
    const b=minutes(r.blockMinutes), f=minutes(r.flightMinutes), l=landingRate(r.landingRate), p=punctuality(r);
    if (b!==null) { block+=b; blockKnown++; }
    // Ne pas comptabiliser un temps de vol impossible, ni le remplacer par le bloc.
    if (f!==null && (b===null||f<=b+1)) { flight+=f; flightKnown++; }
    if (l!==null) { landings++; landingTotal+=l; }
    if (p) { rated++; delayTotal+=p.arrDelay; if (p.onTime) onTime++; }
    if (r.mission?.validated===true) missions++;
  }
  return {flights:rows.length,blockMinutes:blockKnown?block:null,flightMinutes:flightKnown?flight:null,blockKnown,flightKnown,
    measuredLandings:landings,averageLandingRate:landings?Math.round(landingTotal/landings):null,rated,onTime,averageDelay:rated?Math.round(delayTotal/rated):null,missions};
}
function group(rows,keyFn) {
  const grouped=new Map();
  for (const r of rows) { const key=keyFn(r); if(!grouped.has(key))grouped.set(key,[]);grouped.get(key).push(r); }
  return [...grouped].map(([label,group])=>({ label,...accumulate(group) })).sort((a,b)=>b.flights-a.flights||a.label.localeCompare(b.label));
}
// Carnet de découverte : base locale et rapports clôturés, sans géolocalisation déduite.
// Le départ et l'arrivée d'un rapport sont déclarés dans son plan (pas une position GPS).
function discovery(rows) {
  const visits=new Map();
  let missingDeparture=0,missingArrival=0;
  for(const r of rows){
    const from=airport(r.from),to=airport(r.to);
    if(!from)missingDeparture++;if(!to)missingArrival++;
    for(const [code,field] of [[from,'departures'],[to,'arrivals']]){
      if(!code)continue;
      if(!visits.has(code))visits.set(code,{code,departures:0,arrivals:0,lastArrival:null});
      const a=visits.get(code);a[field]++;
      // rows sont triés du plus récent au plus ancien.
      if(field==='arrivals'&&!a.lastArrival)a.lastArrival=r.date;
    }
  }
  const known=Object.entries(AIRPORTS).filter(([code,a])=>airport(code)&&a&&Number.isFinite(a.lat)&&Math.abs(a.lat)<=85&&Number.isFinite(a.lon)&&Math.abs(a.lon)<=180);
  const catalogue=known.map(([code,a])=>({...(visits.get(code)||{code,departures:0,arrivals:0,lastArrival:null}),lat:a.lat,lon:a.lon,name:typeof a.name==='string'?a.name:'',city:typeof a.city==='string'?a.city:''}));
  const knownCodes=new Set(catalogue.map(a=>a.code));
  const unknown=[...visits.values()].filter(a=>!knownCodes.has(a.code)).map(a=>({...a,lat:null,lon:null,name:'',city:''}));
  const rowsWithSource=catalogue.concat(unknown).sort((a,b)=>a.code.localeCompare(b.code));
  return {airports:rowsWithSource,source:'Catalogue intégré LAT · vols.json',catalogueTotal:catalogue.length,
    distinctArrivals:rowsWithSource.filter(a=>a.arrivals>0).length,distinctDepartures:rowsWithSource.filter(a=>a.departures>0).length,
    catalogueArrived:catalogue.filter(a=>a.arrivals>0).length,missingDeparture,missingArrival,unknownCodes:unknown.length};
}
function summary(reports,person={},opts={}) {
  const {real,demo,duplicates,incomplete}=selectReports(reports,person,opts);
  const now=new Date(Number.isFinite(opts.now)?opts.now:Date.now());
  const monthKey=d=>d.toISOString().slice(0,7);
  const recentMonths=[];
  for(let i=5;i>=0;i--) {
    const key=monthKey(new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()-i,1)));
    recentMonths.push({month:key,...accumulate(real.filter(r=>monthKey(new Date(r.date))===key))});
  }
  const byRegistration=group(real,r=>registrationOf(r).reg||'Non renseignée').map(g=>{
    const same=real.filter(r=>(registrationOf(r).reg||'Non renseignée')===g.label);
    const latest=same[0], oldest=same.at(-1);
    return {...g,types:[...new Set(same.map(typeOf))].sort(),declaredOnly:same.every(r=>registrationOf(r).source==='plan'),
      trackerFlights:same.filter(r=>registrationOf(r).source==='tracker').length,planFlights:same.filter(r=>registrationOf(r).source==='plan').length,
      firstDate:oldest?.date||null,lastDate:latest?.date||null,lastFrom:airport(latest?.from)||null,lastTo:airport(latest?.to)||null,
      destinations:new Set(same.map(r=>airport(r.to)).filter(Boolean)).size,
      history:g.label==='Non renseignée'?[]:same.slice(0,10).map(r=>({date:r.date,from:airport(r.from)||null,to:airport(r.to)||null,
        callsign:normalized(r.flightNumber||r.callsign).slice(0,32)||null,type:typeOf(r),source:registrationOf(r).source,
        flightMinutes:accumulate([r]).flightMinutes,blockMinutes:accumulate([r]).blockMinutes}))};
  });
  const result={total:{...accumulate(real),destinations:new Set(real.map(r=>airport(r.to)).filter(Boolean)).size},
    byType:group(real,typeOf),byRegistration,discovery:discovery(real),recentMonths,duplicates,incomplete,legacy:real.filter(r=>!r.pilotMatricule).length,
    reports:real.slice(0,50).map(r=>({...r,logbook:{type:typeOf(r),...registrationOf(r),...accumulate([r])}})),demo:demo.slice(0,20)};
  return result;
}
module.exports={selectReports,summary,completed,isMine,registrationOf,typeOf,minutes,landingRate,punctuality};
