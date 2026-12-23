'use strict';
const assert=require('node:assert/strict'),{create,publication,sanitize}=require('../src/collective-events');
(async()=>{
const id='00000000-0000-0000-0000-000000000001',event='00000000-0000-0000-0000-000000000002',now=Date.parse('2026-01-01T10:00Z');
const p={title:'Vol test',departure:'LFQQ',arrival:'LFPG',startsAt:'2026-01-01T11:00Z',endsAt:'2026-01-01T12:00Z'};
assert.ok(publication(p,now));assert.equal(publication({...p,arrival:p.departure},now),null);assert.equal(publication({...p,startsAt:'2026-02-30T11:00Z'},now),null);assert.equal(publication({...p,startsAt:'2026-01-01T09:00Z'},now),null);
const value={admin:false,events:[{id:event,...p,joined:false,joinable:true,count:0,private:'strip'}]};
assert.equal(sanitize(value).events[0].private,undefined);assert.equal(sanitize({...value,events:[...value.events,...value.events]}),null);
let who='LAT001',seen=[],response={data:value},sessionId=id;
const chat={me:{id},session:async()=>chat.me,sb:{auth:{getSession:async()=>({data:{session:{user:{id:sessionId}}}})},rpc:async(action,args)=>{seen.push({action,args});return response;}}};
const api=create(chat,()=>who);
assert.ok((await api.list()).ok);assert.deepEqual(seen[0],{action:'tracker_event_list',args:{p_owner:id}});
assert.ok((await api.set(event,true)).ok);assert.equal(seen[1].args.p_event,event);assert.equal(seen[1].args.p_join,true);
assert.equal((await api.set('wrong',true)).ok,false);assert.equal(seen.length,2);
response={error:{code:'PGRST202'}};assert.equal((await api.list()).code,'migration');
sessionId=event;assert.equal((await api.list()).code,'identity');assert.equal(seen.length,3);
who='';assert.equal((await api.list()).code,'denied');
console.log('Collective events: validated catalogue, RPC ownership, missing migration, privacy.');
})().catch(e=>{console.error(e);process.exitCode=1;});
