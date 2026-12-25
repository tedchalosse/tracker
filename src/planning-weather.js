'use strict';
// Simulator comfort filter only. Not dispatch minima, runway clearance, or real flight advice.
// NOAA AWC public API https://aviationweather.gov/data/api/ and coding help https://aviationweather.gov/help/data/
// Requests disclose only airport ICAO IDs, never pilot/flight information. Forecast at UTC ETA ±30 min.
const MIN=60000,H=60*MIN;
const PRESETS=Object.freeze({standard:{visibility:5000,ceiling:1000},strict:{visibility:8000,ceiling:1500}});
const code=s=>typeof s==='string'&&/^[A-Z]{4}$/.test(s);
const int=n=>Number.isSafeInteger(n);
const stamp=n=>typeof n==='number'&&Number.isFinite(n)?(n<100000000000?n*1000:n):typeof n==='string'&&/^\d{4}-\d\d-\d\d[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)?$/.test(n)?Date.parse(n.replace(' ','T')+(/[Z]|[+-]\d\d:\d\d$/.test(n)?'':'Z')):NaN;
const text=s=>typeof s==='string'&&s.length<=3000&&/^[\x20-\x7e\r\n\t]+$/.test(s)?s.toUpperCase().replace(/=+$/,'').trim().split(/\s+/):[];
function utcDay(d,hh,mm,ref){
 if(!int(d)||d<1||d>31||!int(hh)||hh<0||hh>24||!int(mm)||mm<0||mm>59||(hh===24&&mm!==0)||!Number.isFinite(ref))return NaN;
 const base=new Date(ref),out=[];
 for(const n of [-1,0,1]){
  const m=new Date(Date.UTC(base.getUTCFullYear(),base.getUTCMonth()+n,1));
  const day=new Date(Date.UTC(m.getUTCFullYear(),m.getUTCMonth(),d));
  if(day.getUTCMonth()===m.getUTCMonth())out.push(+day+hh*H+mm*MIN);
 }
 return out.sort((a,b)=>Math.abs(a-ref)-Math.abs(b-ref))[0]??NaN;
}
function dt(token,ref,minute=false){
 const m=(minute?/^(\d\d)(\d\d)(\d\d)Z?$/:/^(\d\d)(\d\d)$/).exec(token||'');
 return m?utcDay(+m[1],+m[2],minute?+m[3]:0,ref):NaN;
}
function period(t,ref){
 const m=/^(\d{4})\/(\d{4})$/.exec(t||'');if(!m)return null;
 const from=dt(m[1],ref),to=dt(m[2],from+12*H);
 return Number.isFinite(from)&&Number.isFinite(to)&&to>from&&to-from<=36*H?{from,to}:null;
}
const weatherToken=/^[+-]?(?:VC)?(?:(?:MI|PR|BC|DR|BL|SH|TS|FZ))?(?:(?:DZ|RA|SN|SG|IC|PL|GR|GS|UP|BR|FG|FU|VA|DU|SA|HZ|PY|PO|SQ|FC|SS|DS)){1,3}$/;
const adverseWx=t=>/FG|TS|FZRA|FZDZ|FC|VA/.test(t);
const CLEAR=100000;
function fields(tokens,full){
 let visibility,ceiling,cloud=false,wx=[],wxPresent=false,invalid=false,cavok=false;
 const vis=n=>{if(visibility!==undefined&&visibility!==null&&n!==null)visibility=Math.min(visibility,n);else if(visibility===null||n===null)visibility=null;else visibility=n;};
 const cloudBase=n=>{if(ceiling===null||n===null)ceiling=null;else ceiling=Math.min(ceiling??CLEAR,n);cloud=true;};
 for(let i=0;i<tokens.length;i++){
  const t=tokens[i];if(t==='RMK')break;
  if(t==='CAVOK'){cavok=true;vis(10000);cloudBase(CLEAR);wxPresent=true;continue;}
  if(/^\d{4}$/.test(t)){vis(+t===9999?10000:+t);continue;}
  if(/^\d{4}(?:N|NE|E|SE|S|SW|W|NW)$/.test(t)){vis(+t.slice(0,4));continue;}
  if(t==='////'){vis(null);continue;}
  if(/^(?:[MP])?(\d+)(?:\/\d+)?SM$/.test(t)){
   let v=t.replace(/^[MP]/,'').slice(0,-2),n;
   if(v.includes('/')){let [a,b]=v.split('/').map(Number);n=b>0?a/b:NaN;
    if(i>0&&/^\d{1,2}$/.test(tokens[i-1]))n+=+tokens[i-1];
   }else n=+v;
   vis(Number.isFinite(n)?Math.round(n*1609.344):null);continue;
  }
  if(/^(?:BKN|OVC|VV)(?:\d{3}|\/{3})(?:CB|TCU)?$/.test(t)){cloudBase(t.slice(t.startsWith('VV')?2:3,t.startsWith('VV')?5:6).includes('/')?null:+t.slice(t.startsWith('VV')?2:3,t.startsWith('VV')?5:6)*100);continue;}
  // Explicit cloud layers without ceiling still establish cloud information.
  if(/^(?:FEW|SCT)\d{3}(?:CB|TCU)?$/.test(t)||['NSC','NCD','SKC','CLR'].includes(t)){cloudBase(CLEAR);continue;}
  if(/^(?:FEW|SCT|BKN|OVC|VV)\/|^\/{6}$/.test(t)){cloudBase(null);continue;}
  if(t==='NSW'){wxPresent=true;continue;}
  if(weatherToken.test(t)||['TS','VCTS'].includes(t)){wxPresent=true;wx.push(t);continue;}
  if(/^(?:FM|TEMPO|BECMG|PROB\d+|INTER|NIL\b|CNL\b)/.test(t))invalid=true;
 }
 if(cavok&&(visibility!==10000||ceiling!==CLEAR||wx.length))invalid=true;
 const out={};
 if(visibility!==undefined||full)out.visibility=visibility??null;
 if(cloud||full)out.ceiling=cloud?ceiling??null:null;
 if(wxPresent||full)out.wx=wx;
 if(invalid)out.invalid=true;
 return out;
}
function tafOf(raw,airport,now){
 const parts=text(raw?.rawTAF),start=stamp(raw?.validTimeFrom),end=stamp(raw?.validTimeTo);
 if(!code(airport)||raw?.icaoId!==airport||!Number.isFinite(start)||!Number.isFinite(end)||end<=start||end-start>36*H||!parts.length)return null;
 const i=parts.indexOf(airport);
 if(i<0||i>3||!parts.slice(0,i).every(x=>['TAF','AMD','COR','RTD'].includes(x))||parts.includes('NIL')||parts.includes('CNL'))return null;
 if(!/^\d{6}Z$/.test(parts[i+1]||''))return null;
 const issued=dt(parts[i+1],start,true),rawValidity=period(parts[i+2],start);
 if(!Number.isFinite(issued)||issued>now+2*MIN||now-issued>12*H||issued>start+12*H||!rawValidity||rawValidity.from!==start||rawValidity.to!==end)return null;
 const reported=stamp(raw?.issueTime);
 if(Number.isFinite(reported)&&Math.abs(reported-issued)>2*MIN)return null;
 let body=parts.slice(i+3),cut=body.indexOf('RMK');if(cut>=0)body=body.slice(0,cut);
 const boundary=t=>/^FM\d{6}$/.test(t)||['BECMG','TEMPO','PROB30','PROB40'].includes(t);
 let at=body.findIndex(boundary);if(at<0)at=body.length;
 let prevailing=fields(body.slice(0,at),true),cursor=start,segments=[],overlays=[];
 if(prevailing.invalid)return null;
 while(at<body.length){
  let group=body[at++],range;
  if(group.startsWith('FM')){
   const from=dt(group.slice(2),start,true);if(!Number.isFinite(from)||from<=cursor||from>=end)return null;
   range={from,to:end};
  }else{
   if(group.startsWith('PROB')&&body[at]==='TEMPO'){group+=' TEMPO';at++;}
   range=period(body[at++],start);
   if(!range||range.from<start||range.to>end)return null;
  }
  let j=at;while(j<body.length&&!boundary(body[j]))j++;
  if(j===at)return null;
  const delta=fields(body.slice(at,j),group.startsWith('FM'));at=j;if(delta.invalid)return null;
  if(group.startsWith('FM')){
   segments.push({from:cursor,to:range.from,values:[prevailing]});
   prevailing=delta;cursor=range.from;
  }else if(group==='BECMG'){
   if(range.from<cursor||range.to<=cursor)return null;
   if(range.from>cursor)segments.push({from:cursor,to:range.from,values:[prevailing]});
   // Both conditions may prevail during the transition; worst wins.
   const next={...prevailing,...delta};
   segments.push({from:range.from,to:range.to,values:[prevailing,next]});
   prevailing=next;cursor=range.to;
  }else{
   overlays.push({...range,group,delta});
  }
 }
 if(cursor<end)segments.push({from:cursor,to:end,values:[prevailing]});
 return {issued,start,end,segments,overlays};
}
function metarOf(raw,airport,now){
 const tokens=text(raw?.rawOb),obs=stamp(raw?.obsTime??raw?.reportTime);
 if(raw?.icaoId!==airport||!tokens.length||!Number.isFinite(obs)||obs>now+2*MIN||now-obs>90*MIN)return null;
 const i=tokens.indexOf(airport);
 if(i<0||i>3||!tokens.slice(0,i).every(x=>['METAR','SPECI','COR'].includes(x))||tokens.includes('NIL'))return null;
 const parsed=dt(tokens[i+1],obs,true);
 if(!Number.isFinite(parsed)||Math.abs(obs-parsed)>12*MIN)return null;
 let body=tokens.slice(i+2);const trend=body.findIndex(t=>['NOSIG','BECMG','TEMPO','RMK'].includes(t));if(trend>=0)body=body.slice(0,trend);
 const values=fields(body,true);if(values.invalid)return null;
 return {obs,values};
}
const disjoint=(a,b,c,d)=>b<=c||a>=d;
function assessValues(values,preset){
 const reasons=[];let unknown=false;
 if(!Number.isFinite(values.visibility))unknown=true;
 else if(values.visibility<preset.visibility)reasons.push('Visibilité '+values.visibility+' m');
 if(!Number.isFinite(values.ceiling))unknown=true;
 else if(values.ceiling<preset.ceiling)reasons.push('Plafond '+values.ceiling+' ft');
 if(!Array.isArray(values.wx))unknown=true;
 else {const wx=values.wx.filter(adverseWx);if(wx.length)reasons.push('Phénomène '+wx.join('/'));}
 return {status:reasons.length?'difficult':unknown?'unknown':'good',reasons};
}
function assess(airport,eta,now,tafRaw,metarRaw,preset='standard',checkedAt=now){
 const pref=PRESETS[preset]||PRESETS.standard;
 const out={airport,eta,checkedAt,source:'NOAA AWC',preset:Object.hasOwn(PRESETS,preset)?preset:'standard',status:'unknown',reasons:[],observed:null};
 if(!code(airport)||!Number.isFinite(eta)||eta<now||eta>now+36*H)return {...out,reasons:['Arrivée hors période de prévision vérifiable']};
 const met=metarOf(metarRaw,airport,now);
 if(met)out.observed={...assessValues(met.values,pref),at:met.obs};
 const taf=tafOf(tafRaw,airport,now);
 if(!taf)return {...out,reasons:['TAF indisponible, ancien ou non interprétable']};
 out.validFrom=taf.start;out.validTo=taf.end;out.issuedAt=taf.issued;
 const lo=eta-30*MIN,hi=eta+30*MIN;
 if(lo<taf.start||hi>taf.end)return {...out,reasons:['TAF ne couvre pas toute la fenêtre d’arrivée UTC ±30 min']};
 let values=[];
 for(const s of taf.segments){
  if(disjoint(lo,hi,s.from,s.to))continue;
  values.push(...s.values.map(v=>({v,kind:s.values.length>1?'BECMG':'TAF'})));
  for(const g of taf.overlays)if(!disjoint(Math.max(lo,s.from),Math.min(hi,s.to),g.from,g.to))
   values.push(...s.values.map(v=>({v:{...v,...g.delta},kind:g.group})));
 }
 if(!values.length)return {...out,reasons:['Aucune période TAF valide à l’arrivée']};
 let status='good';const reasons=new Set();
 const vis=values.map(x=>x.v.visibility).filter(Number.isFinite),ceil=values.map(x=>x.v.ceiling).filter(Number.isFinite);
 out.visibilityM=vis.length?Math.min(...vis):null;out.ceilingFt=ceil.length?Math.min(...ceil):null;
 for(const x of values){
  const r=assessValues(x.v,pref);
  if(r.status==='difficult'){status='difficult';for(const why of r.reasons)reasons.add(x.kind+' : '+why);}
  else if(r.status==='unknown'&&status!=='difficult'){status='unknown';reasons.add(x.kind+' : visibilité/plafond non confirmés');}
 }
 // Observations are never treated as a forecast. A difficult current METAR is
 // additional caution within 90 minutes of ETA, but does not veto a forecast of later improvement.
 if(!met||out.observed.status==='unknown'){
  if(status==='good')status='unknown';
  reasons.add('METAR récent incomplet ou indisponible');
 }else if(out.observed.status==='difficult'&&eta-now<=90*MIN){
  status='difficult';for(const why of out.observed.reasons)reasons.add('METAR récent : '+why);
 }
 return {...out,status,reasons:[...reasons].slice(0,8)};
}
function requestRows(rows){
 if(!Array.isArray(rows)||rows.length>20)return null;
 const seen=new Set(),out=[];
 for(const r of rows){
  if(!r||Object.keys(r).some(k=>!['airport','eta'].includes(k))||!code(r.airport)||!int(r.eta)||r.eta<0)return null;
  const k=r.airport+'|'+r.eta;if(!seen.has(k)){seen.add(k);out.push({airport:r.airport,eta:r.eta});}
 }
 return out;
}
class Provider {
 constructor(fetcher=fetch,clock=Date.now){this.fetcher=fetcher;this.clock=clock;this.cache=new Map();this.last=-Infinity;this.busy=null;}
 async query(type,ids){
  try{const r=await this.fetcher('https://aviationweather.gov/api/data/'+type+'?format=json&ids='+ids.join(','),{headers:{Accept:'application/json','User-Agent':'Les-Ailes-Tricolores-Tracker-Simulation'},redirect:'error',signal:AbortSignal.timeout(8000)});
   if(!r.ok)return null;const rows=await r.json();return Array.isArray(rows)?rows:null;
  }catch(_){return null;}
 }
 async batch(rows,preset='standard'){
  const wanted=requestRows(rows),now=this.clock();if(!wanted||typeof preset!=='string'||!Object.hasOwn(PRESETS,preset))return [];
  if(!wanted.length)return [];
  const ids=[...new Set(wanted.map(x=>x.airport))];
  if(this.busy)await this.busy;
  const missing=ids.filter(id=>!this.cache.has(id)||this.clock()-this.cache.get(id).at>=3*MIN);
  // One bounded request per product per minute; never bypass upstream throttling.
  if(missing.length&&this.clock()-this.last>=MIN&&!this.busy){
   this.last=this.clock();
   const fetchNow=this.last;
   this.busy=(async()=>{
    const [ts,ms]=await Promise.all([this.query('taf',missing),this.query('metar',missing)]);
    for(const id of missing){
     // API defaults to latest bulletin. Duplicate rows fail closed instead of picking an older favourable forecast.
     const pick=list=>{const a=(list||[]).filter(o=>o?.icaoId===id);return a.length===1?a[0]:null;};
     this.cache.set(id,{at:fetchNow,taf:pick(ts),metar:pick(ms)});
    }
    for(const [id,x] of this.cache)if(this.clock()-x.at>6*MIN)this.cache.delete(id);
   })();
   try{await this.busy;}finally{this.busy=null;}
  }
  const done=this.clock();
  return wanted.map(r=>{const c=this.cache.get(r.airport);return c&&done-c.at<3*MIN?assess(r.airport,r.eta,done,c.taf,c.metar,preset,c.at):{airport:r.airport,eta:r.eta,checkedAt:done,preset,status:'unknown',reasons:['Lecture météo non disponible · réessayer après une minute'],source:'NOAA AWC',observed:null};});
 }
}
module.exports={PRESETS,utcDay,period,fields,tafOf,metarOf,assess,requestRows,Provider};
