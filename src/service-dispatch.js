'use strict';
// Official SimBrief Dispatch Redirect API. No API credentials, no generation of
// an OFP, and no fabricated route/runway/fuel. SimBrief's user still confirms.
const service=require('../renderer/pilot-service');
const TYPES=new Set(['A319','A320','A321','A359','B738','B38M','B77W']);
const normalize=(v)=>String(v||'').trim().toUpperCase().replace(/\s+/g,'');
function candidate(input){
 if(input?.inFlight)return null;const m=service.build(input),f=m.current;
 if(!m.authorized||!f||f.reportAt||f.doneAt||m.localConflict)return null;
 if(f.kind==='selection'&&!(input.ownConfirmed===true&&f.booking==='confirmed'&&input.flight&&!input.flight.doneAt))return null;
 if(f.kind==='assignment'&&!(m.assignmentKnown&&(m.canPrepare||f.localPrepared&&f.booking==='confirmed')))return null;
 if(!['selection','assignment'].includes(f.kind))return null;
 const num=normalize(f.number),reg=normalize(f.reg),from=normalize(f.from),to=normalize(f.to),type=normalize(f.type);
 if(!/^LAT[0-9]{2,4}[A-Z]?$/.test(num)||!/^[-A-Z0-9]{3,10}$/.test(reg)||!TYPES.has(type)||!/^([A-Z0-9]{4})$/.test(from)||!/^([A-Z0-9]{4})$/.test(to)||from===to||!Number.isFinite(f.depEst)||!Number.isFinite(f.arrEst)||f.arrEst<=f.depEst||f.arrEst<=input.now||f.arrEst-f.depEst>24*3600000)return null;
 return {key:f.key||'',number:num,reg,from,to,type,depEst:f.depEst,arrEst:f.arrEst,booked:f.booking==='confirmed',kind:f.kind};
}
function url(f){if(!f||!/^LAT[0-9]{2,4}[A-Z]?$/.test(f.number)||!/^[-A-Z0-9]{3,10}$/.test(f.reg)||!TYPES.has(f.type)||!/^([A-Z0-9]{4})$/.test(f.from)||!/^([A-Z0-9]{4})$/.test(f.to)||f.from===f.to||!Number.isFinite(f.depEst)||!Number.isFinite(f.arrEst)||f.arrEst<=f.depEst)return null;
 const d=new Date(f.depEst),mins=Math.round((f.arrEst-f.depEst)/60000),months=['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];if(!Number.isFinite(d.getTime())||mins<1||mins>1440)return null;
 const pad=n=>String(n).padStart(2,'0');
 const p=new URLSearchParams({airline:'LAT',fltnum:f.number.slice(3),callsign:f.number,type:f.type,reg:f.reg,orig:f.from,dest:f.to,date:pad(d.getUTCDate())+months[d.getUTCMonth()]+String(d.getUTCFullYear()).slice(-2),deph:pad(d.getUTCHours()),depm:pad(d.getUTCMinutes()),steh:String(Math.floor(mins/60)),stem:pad(mins%60),units:'KGS',find_sidstar:'1'});
 return 'https://dispatch.simbrief.com/options/custom?'+p.toString();
}
function same(a,b){return !!a&&!!b&&['key','number','reg','from','to','type','depEst','arrEst','kind','booked'].every(k=>a[k]===b[k]);}
function matchesExpected(f,e){return !!f&&!!e&&typeof e==='object'&&['number','reg','from','to','type','depEst','arrEst'].every(k=>f[k]===e[k]);}
module.exports={candidate,url,same,matchesExpected};
