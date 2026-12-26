'use strict';
// Programme auto .20 : IPC réduit à une liste d'actions. Les RPC gardent le contrôle Direction.
const TYPES=Object.freeze(['A319','A320','A321','A359','B738','B38M','B77W']);
const day=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
const icao=s=>typeof s==='string'&&/^[A-Z0-9]{4}$/.test(s);
const int=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max;
function args(action,p={}){
 if(!p||typeof p!=='object'||Array.isArray(p))return null;
 switch(action){
 case 'portal':return ['lat_auto_portal',{}];
 case 'replan-read':return ['lat_replan_read',{}];
 case 'fleet-recovery-read':return typeof p.reg==='string'&&/^[A-Z0-9-]{3,10}$/.test(p.reg)?['lat_fleet_recovery_read',{p_reg:p.reg}]:null;
 case 'fleet-recovery-confirm':{
  if(p.attested!==true||!p.expected||typeof p.expected!=='object'||Array.isArray(p.expected)||p.expected.status!=='eligible'||!(/^[A-Z0-9-]{3,10}$/.test(p.expected.reg||''))||!icao(p.expected.airport)||!Array.isArray(p.expected.rows)||p.expected.rows.length>24)return null;
  try{const serial=JSON.stringify(p.expected);return Buffer.byteLength(serial)<=24000?['lat_fleet_recovery_confirm',{p_expected:JSON.parse(serial),p_attested:true}]:null;}catch(_){return null;}
 }
 case 'empty-day-rebuild':return day(p.day)&&p.attested===true?['lat_empty_day_rebuild',{p_day:p.day}]:null;
 case 'interruption-read':return typeof p.reg==='string'&&/^[A-Z0-9-]{3,10}$/.test(p.reg)?['lat_interruption_read',{p_reg:p.reg}]:null;
 case 'interruption-confirm':{
  if(p.attested!==true||!p.expected||typeof p.expected!=='object'||Array.isArray(p.expected)||p.expected.status!=='eligible'||!day(p.expected.date)||!/^LAT[0-9]{2,4}[A-Z]?$/.test(p.expected.flight||'')||!icao(p.airport)||![p.expected.departure,p.expected.arrival].includes(p.airport)||!['METEO','TECHNIQUE','IMPREVU','AUTRE'].includes(p.reason))return null;
  try{const serial=JSON.stringify(p.expected);return Buffer.byteLength(serial)<=4000?['lat_interruption_confirm',{p_expected:JSON.parse(serial),p_airport:p.airport,p_reason:p.reason,p_attested:true}]:null;}catch(_){return null;}
 }

 case 'restore-quote':return day(p.day)&&/^LAT[0-9]{2,4}[A-Z]?$/.test(p.flight||'')&&typeof p.cancelledAt==='string'&&Number.isFinite(Date.parse(p.cancelledAt))&&typeof p.after==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00Z$/.test(p.after)&&Number.isFinite(Date.parse(p.after))?['lat_reprogram_quote',{p_day:p.day,p_flight:p.flight,p_cancelled_at:p.cancelledAt,p_after:p.after}]:null;
 case 'restore-confirm':{
   if(!p.expected||typeof p.expected!=='object'||Array.isArray(p.expected)||p.expected.status!=='eligible'||!day(p.expected.day)||!/^LAT[0-9]{2,4}[A-Z]?$/.test(p.expected.flight||''))return null;
   try{const serial=JSON.stringify(p.expected);return Buffer.byteLength(serial)<=10000?['lat_reprogram_confirm',{p_expected:JSON.parse(serial)}]:null;}catch(_){return null;}
 }

 case 'replan-cancel':{
  if(p.attested!==true||!p.expected||typeof p.expected!=='object'||Array.isArray(p.expected)||!day(p.expected.date)||!/^LAT[0-9]{2,4}[A-Z]?$/.test(p.expected.flight||'')||!['FUTUR','NON_EFFECTUE_A_CONFIRMER','ANCIEN_PROGRAMME_INVALIDE'].includes(p.expected.status))return null;
  try{const serial=JSON.stringify(p.expected);return Buffer.byteLength(serial)<=4000?['lat_replan_cancel',{p_expected:JSON.parse(serial),p_attested:true}]:null;}catch(_){return null;}
 }

 case 'rule':return icao(p.departure)&&icao(p.arrival)&&p.departure!==p.arrival&&TYPES.includes(p.type)&&(p.block===null||int(p.block,20,1200))&&int(p.turn,45,360)&&typeof p.active==='boolean'?['lat_auto_set_rule',{p_dep:p.departure,p_arr:p.arrival,p_type:p.type,p_block:p.block,p_turn:p.turn,p_active:p.active}]:null;
 case 'limits':return int(p.max_legs,1,8)&&int(p.max_block,60,1320)&&int(p.min_turn,45,360)?['lat_auto_set_limits',{p_max_legs:p.max_legs,p_max_block:p.max_block,p_min_turn:p.min_turn}]:null;
 case 'preview':return day(p.day)?['lat_auto_preview',{p_day:p.day}]:null;
 case 'generate':return day(p.day)?['lat_auto_generate',{p_day:p.day}]:null;
 case 'disable':return ['lat_auto_disable',{}];
 case 'assign-mode':return typeof p.enabled==='boolean'?['lat_auto_set_assign_mode',{p_enabled:p.enabled}]:null;
 case 'assign-day':return day(p.day)?['lat_auto_assign_day',{p_day:p.day}]:null;
 case 'confirm':{
  if(!day(p.day)||typeof p.enable!=='boolean'||!p.expected||typeof p.expected!=='object'||Array.isArray(p.expected)||p.expected.date!==p.day||p.expected.status!=='preview'||!Array.isArray(p.expected.rows)||p.expected.rows.length>2500)return null;
  try{const serial=JSON.stringify(p.expected);if(Buffer.byteLength(serial)>3000000)return null;return ['lat_auto_confirm',{p_day:p.day,p_expected:JSON.parse(serial),p_enable:p.enable}];}catch(_){return null;}
 }
 default:return null;
 }
}
function message(e){
 if(['PGRST202','42883'].includes(e?.code))return 'Programme automatique non installé sur le serveur.';
 if(e?.code==='42501')return 'Accès Direction non confirmé. Aucune action enregistrée.';
 if(['40001','55P03','23P01','23505'].includes(e?.code))return 'Les données ont changé ou une opération est en cours. Consulte puis recalcule l’aperçu.';
 if(['22023','23514','23503'].includes(e?.code))return 'Règle, date ou limites non admises. Vérifie les valeurs et le réseau autorisé.';
 return 'Confirmation indisponible. Consulte le portail avant de réessayer.';
}
async function request(chat,action,payload){
 const call=args(action,payload);if(!call)return {ok:false,error:'Données du programme automatique invalides.'};
 try{await chat.session();const r=await chat.sb.rpc(call[0],call[1]);return r.error?{ok:false,error:message(r.error)}:{ok:true,data:r.data};}
 catch(e){return {ok:false,error:message(e)};}
}
module.exports={TYPES,args,message,request};
