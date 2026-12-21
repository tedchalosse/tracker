'use strict';
// Separate per-pilot consent and reliable queue; never send a player's badges
// to the company Discord merely because they opened the achievements tab.
const validMatricule=m=>/^LAT\d{3,19}$/.test(m||'');
const ids=list=>[...new Set((list||[]).filter(a=>a&&a.done&&/^[a-z0-9-]{1,40}$/.test(a.id)).map(a=>a.id))].slice(0,40);
function record(store,m){
 if(!validMatricule(m))return null;
 const all=store.achievementDiscord||={};
 return all[m]||=( {enabled:false,seen:[],pending:[],sent:[],statuses:{}} );
}
function enable(store,m,value,list){
 const r=record(store,m);if(!r)return null;
 if(!r.enabled&&value===true)r.seen=ids(list); // don't auto-post old badges
 r.enabled=value===true;return r;
}
function observe(store,m,list){
 const r=record(store,m);if(!r||!r.enabled)return false;
 const done=ids(list),fresh=done.filter(id=>!r.seen.includes(id)&&!r.sent.includes(id)&&!r.pending.includes(id));
 r.seen=[...new Set([...r.seen,...done])].slice(0,40);r.pending=[...new Set([...r.pending,...fresh])].slice(0,40);
 return fresh.length>0;
}
function backfill(store,m,list){
 const r=record(store,m);if(!r||!r.enabled)return false;
 const done=ids(list);r.pending=[...new Set([...r.pending,...done.filter(id=>!r.sent.includes(id))])].slice(0,40);
 r.seen=[...new Set([...r.seen,...done])].slice(0,40);return true;
}
function apply(store,m,result){
 const r=record(store,m);if(!r||!result?.statuses||typeof result.statuses!=='object')return false;
 for(const id of r.pending.slice()){
  const st=result.statuses[id];if(!['sent','pending','retry','no_webhook','evidence','uncertain','invalid'].includes(st))continue;
  r.statuses[id]=st;
  if(st==='sent'){r.sent=[...new Set([...r.sent,id])].slice(0,40);r.pending=r.pending.filter(x=>x!==id);}
 }
 return true;
}
function view(store,m){
 const r=record(store,m);return r?{enabled:r.enabled,pending:r.pending.length,sent:r.sent.length,issues:r.pending.map(id=>r.statuses[id]).filter(Boolean)}:{enabled:false,pending:0,sent:0,issues:[]};
}
module.exports={record,enable,observe,backfill,apply,view};
