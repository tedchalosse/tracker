'use strict';
// Same authenticated pilot/session as the shared hangar, never a renderer-supplied identity.
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(v);
const icao=v=>typeof v==='string'&&/^[A-Z]{4}$/.test(v);
function utc(v){
  if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/.test(v))return null;
  const ms=Date.parse(v);return Number.isFinite(ms)&&new Date(ms).toISOString().slice(0,16)+'Z'===v?ms:null;
}
function publication(o,now=Date.now()){
  const title=typeof o?.title==='string'?o.title.trim():'',departure=o?.departure,arrival=o?.arrival;
  const start=utc(o?.startsAt),end=utc(o?.endsAt);
  return title.length>=2&&title.length<=80&&!/[\x00-\x1f\x7f]/.test(title)&&icao(departure)&&icao(arrival)&&departure!==arrival&&start!=null&&end!=null&&start>now&&start<=now+180*86400000&&end-start>=900000&&end-start<=86400000
    ?{p_title:title,p_departure:departure,p_arrival:arrival,p_start:new Date(start).toISOString(),p_end:new Date(end).toISOString()}:null;
}
function sanitize(value){
  if(!value||typeof value.admin!=='boolean'||!Array.isArray(value.events)||value.events.length>100)return null;
  const events=[],ids=new Set();
  for(const e of value.events){
    if(!e||!uuid(e.id)||ids.has(e.id)||typeof e.title!=='string'||e.title.length<2||e.title.length>80||!icao(e.departure)||!icao(e.arrival)||e.departure===e.arrival||
      typeof e.startsAt!=='string'||typeof e.endsAt!=='string'||!Number.isFinite(Date.parse(e.startsAt))||!Number.isFinite(Date.parse(e.endsAt))||Date.parse(e.endsAt)<=Date.parse(e.startsAt)||
      typeof e.joinable!=='boolean'||typeof e.joined!=='boolean'||!Number.isSafeInteger(e.count)||e.count<0)return null;
    ids.add(e.id);events.push({id:e.id,title:e.title,departure:e.departure,arrival:e.arrival,startsAt:e.startsAt,endsAt:e.endsAt,joinable:e.joinable,joined:e.joined,count:e.count});
  }
  return {ok:true,admin:value.admin,events};
}
const fail=(code,error)=>({ok:false,code,error});
function create(chat,current){
  async function call(action,args){
    const who=current();
    if(!who)return fail('denied','Accès pilote actif requis.');
    try{
      const me=await chat.session(),sb=chat.sb;
      if(!uuid(me?.id)||!sb||current()!==who)return fail('identity','Compte pilote modifié.');
      const session=await sb.auth.getSession();
      if(session.error||session.data?.session?.user?.id!==me.id||chat.sb!==sb||current()!==who)return fail('identity','Compte pilote non confirmé.');
      const r=await sb.rpc(action,{p_owner:me.id,...args});
      if(current()!==who||chat.sb!==sb||chat.me?.id!==me.id)return fail('identity','Compte pilote modifié ; actualise les événements.');
      if(r.error){
        if(['PGRST202','42883'].includes(r.error.code))return fail('migration','Événements collectifs non activés sur le serveur.');
        if(r.error.code==='42501')return fail('denied','Accès refusé par le serveur.');
        if(r.error.code==='22023')return fail('invalid','Événement ou inscription indisponible ; vérifie les horaires.');
        return fail('network','Serveur des événements indisponible ; actualise pour vérifier.');
      }
      return sanitize(r.data)||fail('invalid-data','Réponse du serveur non confirmée.');
    }catch(_){return fail('network','Serveur des événements indisponible ; actualise pour vérifier.');}
  }
  return {
    list:()=>call('tracker_event_list',{}),
    set:(id,join)=>uuid(id)&&typeof join==='boolean'?call('tracker_event_set',{p_event:id,p_join:join}):Promise.resolve(fail('invalid','Événement invalide.')),
    publish:o=>{const p=publication(o);return p?call('tracker_event_publish',p):Promise.resolve(fail('invalid','Vérifie le titre, les aéroports et les horaires UTC.'));},
  };
}
module.exports={create,publication,sanitize};
