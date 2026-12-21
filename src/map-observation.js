'use strict';
// Carte d'observation (simulation uniquement). ADS-B public https://www.adsb.lol/docs/open-data/api
// ODbL 1.0, positions observées et horodatées, aucun avion créé dans MSFS.
const HOST='https://api.adsb.lol', RADIUS=60, MIN_INTERVAL=120000, TTL=150000, MAX=1024*1024, DAY=86400000;
const finite=(v,min,max)=>Number.isFinite(v)&&v>=min&&v<=max;
const pos=p=>p&&finite(p.lat,-90,90)&&finite(p.lon,-180,180);
function area(p){if(!pos(p)||Math.abs(p.lat)>85)return null;return {lat:Math.round(p.lat*10)/10,lon:Math.round(p.lon*10)/10};}
function distance(a,b){const k=Math.PI/180,dl=(b.lon-a.lon)*k,da=(b.lat-a.lat)*k;
  const h=Math.sin(da/2)**2+Math.cos(a.lat*k)*Math.cos(b.lat*k)*Math.sin(dl/2)**2;
  return 3440.065*2*Math.asin(Math.sqrt(Math.min(1,Math.max(0,h))));}
function parse(body,center,received){
  const time=body?.now??body?.ctime;
  const at=Number.isFinite(time)?Math.round(time<1e11?time*1000:time):null;
  if(!pos(center)||!Array.isArray(body?.ac)||body.ac.length>4096||!finite(at,received-60000,received+1000))return null;
  const seen=new Set(),rows=[];
  for(const a of body.ac){
    if(!a||typeof a.hex!=='string'||!/^[a-f0-9]{6}$/i.test(a.hex)||(Number(a.dbFlags)&13)!==0||!pos(a)||!finite(a.seen_pos,0,30)||distance(center,a)>RADIUS+1)continue;
    if(typeof a.flight!=='string'||!/^[A-Z0-9]{2,10}$/.test(a.flight.trim().toUpperCase()))continue;
    const id=a.hex.toLowerCase();if(seen.has(id))continue;seen.add(id);
    const ground=a.alt_baro==='ground', altitude=finite(a.alt_baro,-2000,65000)?a.alt_baro:null;
    if(!ground&&altitude===null)continue;
    const sampleAt=at-Math.round(a.seen_pos*1000);if(sampleAt>received+1000||received-sampleAt>60000)continue;
    rows.push({id,callsign:a.flight.trim().toUpperCase(),lat:a.lat,lon:a.lon,alt:altitude,onGround:ground,
      track:finite(a.track,0,360)?a.track:finite(a.true_heading,0,360)?a.true_heading:null,
      gs:finite(a.gs,0,850)?a.gs:null,type:typeof a.t==='string'&&/^[A-Z0-9]{2,4}$/.test(a.t)?a.t:null,at:sampleAt});
  }
  return rows.sort((a,b)=>distance(center,a)-distance(center,b)).slice(0,200);
}
async function boundedJSON(r){
  const count=Number(r.headers?.get?.('content-length'));if(count>MAX)throw Error('response too large');
  if(!/^application\/json(?:\s*;|$)/i.test(r.headers?.get?.('content-type')||''))throw Error('not json');
  if(!r.body?.getReader)throw Error('no body');const reader=r.body.getReader(),chunks=[];let total=0;
  try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.byteLength;if(total>MAX){await reader.cancel();throw Error('response too large');}chunks.push(Buffer.from(value));}}
  finally{reader.releaseLock();}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
class MapObservation {
  constructor({fetcher=globalThis.fetch,now=Date.now,maxPerDay=80,getBudget=()=>null,saveBudget=()=>{}}={}){Object.assign(this,{fetcher,now,maxPerDay,getBudget,saveBudget});this.last=null;this.pending=false;this.next=0;}
  async sample(p){
    const center=area(p),now=this.now(),empty=status=>({status,center,aircraft:[],observedAt:null,radiusNm:RADIUS});
    if(!center)return empty('unavailable');
    const cache=()=>this.last&&now-this.last.observedAt>=0&&now-this.last.observedAt<=TTL&&distance(center,this.last.center)<=5?this.last:null;
    const day=Math.floor(now/DAY),old=this.getBudget()||{},count=old.day===day&&Number.isInteger(old.count)?Math.max(0,old.count):0;
    if(count>=this.maxPerDay||Number.isFinite(old.limitedUntil)&&now<old.limitedUntil)return cache()||empty('limited');
    if(this.pending||now<this.next)return cache()||empty(this.failure||'waiting');
    this.pending=true;this.last=null;this.failure=null;this.next=now+MIN_INTERVAL;
    try{
      this.saveBudget({day,count:count+1,limitedUntil:0});
      const r=await this.fetcher(HOST+'/v2/point/'+center.lat.toFixed(1)+'/'+center.lon.toFixed(1)+'/'+RADIUS,{signal:AbortSignal.timeout(8000),redirect:'error',headers:{Accept:'application/json','User-Agent':'Les-Ailes-Tricolores-Tracker (map observation)'}});
      if(r.status===429){const retry=r.headers.get('retry-after'),seconds=Number(retry),date=Date.parse(retry||'');const until=retry&&Number.isFinite(seconds)?this.now()+seconds*1000:Number.isFinite(date)?date:(day+1)*DAY;
        this.saveBudget({day,count:count+1,limitedUntil:Math.max(this.now()+MIN_INTERVAL,until)});if(r.body)await r.body.cancel();this.failure='limited';return empty('limited');}
      if(!r.ok){if(r.body)await r.body.cancel();this.failure='unavailable';return empty('unavailable');}
      const raw=await boundedJSON(r),observedAt=this.now(),aircraft=parse(raw,center,observedAt);
      if(!aircraft){this.failure='unavailable';return empty('unavailable');}
      return this.last={status:'ok',center,aircraft,observedAt,radiusNm:RADIUS};
    }catch{this.failure='unavailable';return empty('unavailable');}finally{this.pending=false;}
  }
}
module.exports={MapObservation,parse,area,distance,TTL};
