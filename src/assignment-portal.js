'use strict';
// A single whitelisted IPC surface; server RPCs enforce identity/Direction and revalidate the preview.
const SUPPORT=require('../renderer/pilot-support');
const TYPES=Object.freeze(['A319','A320','A321','A359','B738','B38M','B77W']);
const day=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const instant=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,19)===s.slice(0,19);
const matches=(s,re)=>typeof s==='string'&&re.test(s);
function args(action,p={}){
 if(!p||typeof p!=='object'||Array.isArray(p))return null;
 switch(action){
 case 'support-report':{
  if(Object.keys(p).some(k=>!['code','day','flight','reg'].includes(k))||!Object.hasOwn(SUPPORT.labels,p.code)||!day(p.day))return null;
  if(p.flight===null&&p.reg===null){if(!SUPPORT.generic.has(p.code))return null;}
  else if(!matches(p.flight,/^LAT[0-9]{2,4}[A-Z]?$/)||!matches(p.reg,/^[A-Z0-9-]{3,10}$/))return null;
  return ['lat_support_report',{p_code:p.code,p_day:p.day,p_flight:p.flight,p_reg:p.reg}];
 }
 case 'support-read-own':return Object.keys(p).length===0?['lat_support_read_own',{}]:null;
 case 'support-read-direction':return Object.keys(p).length===0?['lat_support_read_direction',{}]:null;
 case 'support-resolve':return Object.keys(p).length===1&&Number.isSafeInteger(p.id)&&p.id>0?['lat_support_resolve',{p_id:p.id}]:null;
 case 'flex-read':return ['lat_flex_read',{}];
 case 'flex-prepare':return ['lat_flex_prepare_today',{}];
 case 'flex-calendar':{
  if(!Array.isArray(p.days)||p.days.length<1||p.days.length>14||new Set(p.days).size!==p.days.length||!p.days.every(day)||!matches(p.base,/^[A-Z0-9]{4}$/)||typeof p.active!=='boolean'||typeof p.replace!=='boolean')return null;
  return ['lat_flex_calendar',{p_days:p.days,p_base:p.base,p_active:p.active,p_replace:p.replace}];
 }
 case 'rotation-today':return ['lat_service_rotation_today',{}];
 case 'rotation-reconsider-preview':return ['lat_service_reconsider_preview',{}];
 case 'rotation-options':return ['lat_service_rotation_options',{}];
 case 'rotation-claim-option':{
  if(!p.expected||typeof p.expected!=='object'||Array.isArray(p.expected))return null;
  try{const serial=JSON.stringify(p.expected);return Buffer.byteLength(serial)<=10000?['lat_service_claim_option',{p_expected:JSON.parse(serial)}]:null;}catch(_){return null;}
 }
 case 'rotation-reconsider':{
  if(!p.expected||typeof p.expected!=='object'||Array.isArray(p.expected))return null;
  try{const serial=JSON.stringify(p.expected);return Buffer.byteLength(serial)<=10000?['lat_service_reconsider',{p_expected:JSON.parse(serial)}]:null;}catch(_){return null;}
 }
 case 'rotation-claim':{
  if(!p.expected||typeof p.expected!=='object'||Array.isArray(p.expected))return null;
  try{const serial=JSON.stringify(p.expected);return Buffer.byteLength(serial)<=10000?['lat_service_claim_official',{p_expected:JSON.parse(serial)}]:null;}catch(_){return null;}
 }
 case 'portal':return ['lat_assign_portal',{}];
 case 'roster':return ['lat_roster_read',{}];
 case 'roster-personal-preview':return ['lat_roster_personal_preview',{}];
 case 'roster-all':return ['lat_roster_read_direction',{}];
 case 'calendar':{
   if(!Array.isArray(p.slots)||p.slots.length<1||p.slots.length>14||p.slots.some(s=>!instant(s?.start)||!instant(s?.end)||Date.parse(s.end)<=Date.parse(s.start)||Date.parse(s.end)-Date.parse(s.start)>16*3600000||!matches(s.departure,/^[A-Z0-9]{4}$/)))return null;
   return ['lat_roster_calendar',{p_slots:p.slots.map(({start,end,departure})=>({start,end,departure}))}];
 }
 case 'roster-preview':return day(p.first)&&day(p.last)&&p.last>=p.first&&Date.parse(p.last)-Date.parse(p.first)<=13*86400000?['lat_roster_preview',{p_first:p.first,p_last:p.last}]:null;
 case 'late-service-preview':return matches(p.departure,/^[A-Z0-9]{4}$/)&&instant(p.after)?['lat_late_service_preview',{p_departure:p.departure,p_after:p.after}]:null;
 case 'late-preview':return matches(p.departure,/^[A-Z0-9]{4}$/)&&instant(p.after)?['lat_late_preview',{p_departure:p.departure,p_after:p.after}]:null;
 case 'late-confirm':{
   if(!matches(p.departure,/^[A-Z0-9]{4}$/)||!instant(p.after)||!p.expected||typeof p.expected!=='object'||Array.isArray(p.expected))return null;
   try{const serial=JSON.stringify(p.expected);if(Buffer.byteLength(serial)>100000)return null;return ['lat_late_confirm',{p_departure:p.departure,p_after:p.after,p_expected:JSON.parse(serial)}];}catch(_){return null;}
 }
 case 'park-confirm':return matches(p.reg,/^[A-Z0-9-]{3,10}$/)&&matches(p.airport,/^[A-Z0-9]{4}$/)&&matches(p.stateAt,/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/)&&Number.isFinite(Date.parse(p.stateAt))?['lat_late_confirm_parked',{p_reg:p.reg,p_airport:p.airport,p_state_at:p.stateAt}]:null;
 case 'roster-publish':{
   if(!day(p.first)||!day(p.last)||p.last<p.first||Date.parse(p.last)-Date.parse(p.first)>13*86400000||!p.expected||p.expected.first!==p.first||p.expected.last!==p.last||p.expected.mode!=='forecast'||!Array.isArray(p.expected.rows)||p.expected.rows.length>1500)return null;
   try{const serial=JSON.stringify(p.expected);if(Buffer.byteLength(serial)>2000000)return null;return ['lat_roster_publish',{p_first:p.first,p_last:p.last,p_expected:JSON.parse(serial)}];}catch(_){return null;}
 }
 case 'available':return instant(p.start)&&instant(p.end)&&Date.parse(p.end)>Date.parse(p.start)&&matches(p.departure,/^[A-Z0-9]{4}$/)?['lat_assign_available',{p_start:p.start,p_end:p.end,p_departure:p.departure}]:null;
 case 'withdraw':return Number.isSafeInteger(p.id)&&p.id>0?['lat_assign_withdraw',{p_id:p.id}]:null;
 case 'qualify':return matches(p.pilot,/^LAT[0-9]{3,19}$/)&&TYPES.includes(p.type)&&typeof p.active==='boolean'?['lat_assign_qualify',{p_matricule:p.pilot,p_type:p.type,p_active:p.active}]:null;
 case 'preview':return day(p.day)?['lat_assign_preview',{p_day:p.day}]:null;
 case 'return-preview':
 case 'release-own':{
   if(!day(p.day)||!matches(p.flight,/^LAT[0-9]{2,4}[A-Z]?$/)||!matches(p.reg,/^[A-Z0-9-]{3,10}$/)||!matches(p.from,/^[A-Z0-9]{4}$/)||!matches(p.to,/^[A-Z0-9]{4}$/)||p.from===p.to||!TYPES.includes(p.type)||!instant(p.dep)||!instant(p.arr)||p.dep.slice(0,10)!==p.day||Date.parse(p.arr)<=Date.parse(p.dep)||!(p.bookingUntil==null||instant(p.bookingUntil)))return null;
   const exact={p_flight:p.flight,p_day:p.day,p_reg:p.reg,p_dep:p.dep,p_arr:p.arr,p_from:p.from,p_to:p.to,p_type:p.type};
  if(action==='return-preview')return p.bookingUntil==null?['lat_service_return_to_preview',exact]:null;
  return ['lat_assign_release_own',{...exact,p_booking_until:p.bookingUntil??null}];
 }
 case 'release':return day(p.day)&&matches(p.flight,/^LAT[0-9]{2,4}[A-Z]?$/)?['lat_assign_release',{p_flight:p.flight,p_day:p.day}]:null;
 case 'commit':{
   if(!day(p.day)||!p.expected||typeof p.expected!=='object'||p.expected.date!==p.day||!Array.isArray(p.expected.rows)||p.expected.rows.length>1000)return null;
   try{const serial=JSON.stringify(p.expected);if(Buffer.byteLength(serial)>2000000)return null;return ['lat_assign_commit',{p_day:p.day,p_expected:JSON.parse(serial)}];}catch(_){return null;}
 }
 default:return null;
 }
}
function message(e){
 if(['PGRST202','42883'].includes(e?.code))return 'Module d’affectation non installé sur le serveur.';
 if(e?.code==='42501')return 'Accès pilote ou Direction non confirmé.';
 if(['40001','55P03'].includes(e?.code))return 'Les données ont changé ou une opération est en cours. Recalcule l’aperçu.';
 if(e?.code==='23P01')return 'Chevauchement avec un créneau, une réservation ou une affectation existante.';
 if(['22023','23514'].includes(e?.code))return 'Date, créneau ou données invalides.';
 return 'Confirmation indisponible. Consulte le portail avant de réessayer.';
}
async function request(chat,action,payload){
 const call=args(action,payload);if(!call)return {ok:false,error:'Données de l’affectation invalides.'};
 try{await chat.session();let r=await chat.sb.rpc(call[0],call[1]);if(action==='late-service-preview'&&['PGRST202','42883'].includes(r?.error?.code)){r=await chat.sb.rpc('lat_late_preview',call[1]);if(!r.error)return {ok:true,data:{...r.data,service_forecast_unavailable:true}};}return r.error?{ok:false,error:message(r.error)}:{ok:true,data:r.data};}
 catch(e){return {ok:false,error:message(e)};}
}
module.exports={TYPES,args,message,request};

