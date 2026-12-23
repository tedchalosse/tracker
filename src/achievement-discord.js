'use strict';
// Consent and durable journal per pilot. The Supabase discord_achievements RPC
// has a per-pilot/id ledger and advisory lock; polls are idempotent on it.
// A confirmed ambiguous HTTP result never becomes an automatic repost.
const validMatricule=m=>/^LAT\d{3,19}$/.test(m||'');
const ids=list=>[...new Set((list||[]).filter(a=>a&&a.done&&/^[a-z0-9-]{1,40}$/.test(a.id)).map(a=>a.id))].slice(0,40);
const TERMINAL=new Set(['uncertain','invalid','sent']);
const STATUSES=new Set(['sent','pending','retry','no_webhook','evidence','uncertain','invalid','service']);
const delays={pending:60e3,retry:120e3,no_webhook:300e3,evidence:120e3,service:60e3};
function record(store,m){
 if(!validMatricule(m))return null;
 const all=store.achievementDiscord||={};
 const r=all[m]||=( {enabled:false,seen:[],pending:[],sent:[],statuses:{}} );
 // Test.8 persisted just ids, not timestamps: retain them as unknown-date sends.
 r.journal||={};
 for(const id of r.sent||[])if(!r.journal[id])r.journal[id]={status:'sent',changedAt:null,lastCheckAt:null,nextAt:null,checks:0};
 return r;
}
function enable(store,m,value,list){
 const r=record(store,m);if(!r)return null;
 if(!r.enabled&&value===true)r.seen=ids(list); // don't auto-post old badges
 r.enabled=value===true;return r;
}
function enqueue(r,fresh,now){
 r.pending=[...new Set([...r.pending,...fresh])].slice(0,40);
 for(const id of fresh)if(r.pending.includes(id)&&!r.journal[id])r.journal[id]={status:'queued',changedAt:now,lastCheckAt:null,nextAt:now,checks:0};
}
function observe(store,m,list,now=Date.now()){
 const r=record(store,m);if(!r||!r.enabled)return false;
 const done=ids(list),fresh=done.filter(id=>!r.seen.includes(id)&&!r.sent.includes(id)&&!r.pending.includes(id));
 r.seen=[...new Set([...r.seen,...done])].slice(0,40);enqueue(r,fresh,now);
 return fresh.length>0;
}
function backfill(store,m,list,now=Date.now()){
 const r=record(store,m);if(!r||!r.enabled)return false;
 const done=ids(list);enqueue(r,done.filter(id=>!r.sent.includes(id)),now);
 r.seen=[...new Set([...r.seen,...done])].slice(0,40);return true;
}
function proof(v){
 if(!v||typeof v!=='object'||!['journal','local'].includes(v.kind)||!Number.isSafeInteger(v.value)||v.value<0||!Number.isSafeInteger(v.target)||v.target<1||typeof v.eligible!=='boolean'||v.eligible!==(v.value>=v.target))return null;
 return {kind:v.kind,value:Math.min(v.value,v.target),target:v.target,eligible:v.eligible};
}
function update(r,id,status,now,sharedProof,replaceProof=false){
 const old=r.journal[id];
 const previous=old?.status||r.statuses[id]||'queued';
 const checks=(old?.checks||0)+1;
 const repeated=previous===status&&Number.isFinite(old?.lastCheckAt)?(old?.repeated||1)+1:1;
 const nextAt=TERMINAL.has(status)?null:now+Math.min(15*60000,(delays[status]||60e3)*Math.pow(2,Math.min(4,repeated-1)));
 r.journal[id]={status,changedAt:previous===status?old?.changedAt??null:now,lastCheckAt:now,nextAt,checks,repeated,proof:replaceProof?proof(sharedProof):old?.proof??null,proofCheckedAt:replaceProof?(proof(sharedProof)?now:null):old?.proofCheckedAt??null};
 r.statuses[id]=status;
 if(status==='sent'){r.sent=[...new Set([...r.sent,id])].slice(0,40);r.pending=r.pending.filter(x=>x!==id);}
}
function apply(store,m,result,checked,now=Date.now()){
 const r=record(store,m);if(!r||!result?.statuses||typeof result.statuses!=='object')return false;
 for(const id of (checked||r.pending).filter(x=>r.pending.includes(x))){
  // Only process checked ids, not a server response for a newly queued badge.
  const st=result.statuses[id]||'service';
  if(STATUSES.has(st))update(r,id,st,now,result.proofs?.[id],true);
  else update(r,id,'service',now,null,true);
 }
 return true;
}
function failed(store,m,checked,now=Date.now()){
 const r=record(store,m);if(!r)return false;
 for(const id of checked.filter(x=>r.pending.includes(x))){
  const status=r.statuses[id];if(TERMINAL.has(status))continue;
  // A lost RPC response may hide a successful send. Call the same idempotent
  // ledger again after backoff, not a direct webhook, and don't claim sent.
  update(r,id,status==='pending'?'pending':'service',now);
 }
 return true;
}
function due(store,m,now=Date.now(),manual=false){
 const r=record(store,m);if(!r?.enabled)return [];
 return r.pending.filter(id=>{
  const j=r.journal[id],status=j?.status||r.statuses[id];
  if(TERMINAL.has(status))return false;
  return !Number.isFinite(j?.nextAt)||j.nextAt<=now||(manual&&(!Number.isFinite(j.lastCheckAt)||now-j.lastCheckAt>=10000));
 });
}
function journalChanged(store,m,now=Date.now()){
 const r=record(store,m);if(!r?.enabled)return false;let changed=false;
 for(const id of r.pending){
  const j=r.journal[id];if(j?.status!=='evidence')continue;
  const nextAt=Math.max(now,(j.lastCheckAt??now)+10000);
  if(!Number.isFinite(j.nextAt)||j.nextAt>nextAt){j.nextAt=nextAt;changed=true;}
 }
 return changed;
}
function view(store,m){
 const r=record(store,m);if(!r)return {enabled:false,pending:0,sent:0,issues:[],journal:[],nextCheckAt:null};
 const flightQueue={queued:(store.flightLogQueue||[]).filter(x=>x?.pilotMatricule===m).length,deferred:(store.flightLogDeferred||[]).filter(x=>x?.pilotMatricule===m).length};
 const journal=[...new Set([...r.sent,...r.pending])].map(id=>{
   const j=r.journal[id]||{},status=j.status||r.statuses[id]||(r.sent.includes(id)?'sent':'queued');
   return {id,status,changedAt:j.changedAt??null,lastCheckAt:j.lastCheckAt??null,nextAt:j.nextAt??null,checks:j.checks||0,proof:proof(j.proof),proofCheckedAt:j.proofCheckedAt??null};
 }).sort((a,b)=>(b.changedAt||0)-(a.changedAt||0));
 const next=journal.filter(x=>r.enabled&&r.pending.includes(x.id)&&!TERMINAL.has(x.status)&&Number.isFinite(x.nextAt)).map(x=>x.nextAt);
 return {flightQueue,enabled:r.enabled,pending:r.pending.length,sent:r.sent.length,issues:r.pending.map(id=>r.statuses[id]).filter(Boolean),journal,nextCheckAt:next.length?Math.min(...next):null};
}
module.exports={record,enable,observe,backfill,apply,failed,due,view,journalChanged};
