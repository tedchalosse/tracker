(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.PilotSupport=factory();})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
const labels=Object.freeze({
 PLANNING_EMPTY:'Aucun service compatible confirmé',PLANNING_UNAVAILABLE:'Planning indisponible',RESERVATION_UNCONFIRMED:'Réservation non confirmée',
 OFP_UNAVAILABLE:'OFP SimBrief indisponible',OFP_FLIGHT:'Numéro de vol SimBrief différent',OFP_REG:'Immatriculation SimBrief différente',OFP_TYPE:'Type avion SimBrief différent',OFP_ROUTE:'Trajet SimBrief différent',OFP_TIME:'Horaire SimBrief différent',OFP_STALE:'OFP SimBrief ancien ou non daté',OFP_USED:'OFP SimBrief déjà utilisé',OFP_INVALID:'OFP SimBrief non conforme',
 AIRCRAFT_MISSING:'Avion non détecté localement',AIRCRAFT_UNKNOWN:'Avion non vérifié',LIVERY_MISSING:'Livrée non détectée localement',LIVERY_UNKNOWN:'Livrée non vérifiée',MSFS_NOT_CONNECTED:'MSFS non connecté au démarrage du suivi',MSFS_LAUNCH_FAILED:'Lancement MSFS non confirmé',START_BLOCKED:'Autre difficulté de préparation (signalée par le pilote)'
});
const generic=new Set(['PLANNING_EMPTY','PLANNING_UNAVAILABLE','RESERVATION_UNCONFIRMED']);
function ofpCode(message){
 if(typeof message!=='string')return null;
 if(/^(SimBrief ne répond pas ou aucun OFP n’est disponible\.|Dossier SimBrief indisponible\.|Import automatique en attente\.|Plan pas encore reçu\.|Ouverture SimBrief impossible\.)/.test(message))return 'OFP_UNAVAILABLE';
 if(!message.startsWith('Dossier SimBrief non conforme : '))return null;
 const first=message.slice('Dossier SimBrief non conforme : '.length).split(' ; ')[0];
 for(const [prefix,code] of [['numéro ','OFP_FLIGHT'],['immatriculation ','OFP_REG'],['type ','OFP_TYPE'],['trajet ','OFP_ROUTE'],['départ ','OFP_TIME'],['OFP trop ancien','OFP_STALE'],['OFP déjà utilisé','OFP_USED']])if(first.startsWith(prefix))return code;
 return 'OFP_INVALID';
}
function sector(m){
 const f=m?.current;
 return m?.authorized&&m.assignmentKnown&&f?.kind==='assignment'&&f.assignmentStatus==='planned'&&!f.reportAt&&!f.doneAt&&/^LAT[0-9]{2,4}[A-Z]?$/.test(f.number||'')&&/^[A-Z0-9-]{3,10}$/.test(f.reg||'')&&Number.isFinite(f.depEst)&&Number.isFinite(new Date(f.depEst).getTime())?{day:new Date(f.depEst).toISOString().slice(0,10),flight:f.number,reg:f.reg}:null;
}
function scope(m,now=Date.now()){
 if(!m?.authorized||!/^LAT\d{3,19}$/.test(m.matricule||''))return null;
 const exact=sector(m),f=m.current;
 const day=exact?.day||new Date(now).toISOString().slice(0,10);
 return {who:m.matricule,day,flight:exact?.flight||null,reg:exact?.reg||null,key:JSON.stringify([m.matricule,day,exact?.flight||null,exact?.reg||null,exact?[f.key,f.from,f.to,f.type,f.depEst,f.arrEst]:null])};
}
function options({m,now=Date.now(),issue,preflight,flex,rotation,planOk,simOk}){
 const s=scope(m,now);if(!s)return [];
 const codes=[];
 if(s.flight){
 if(m.current.booking!=='confirmed'&&m.current.localPrepared)codes.push('RESERVATION_UNCONFIRMED');
 if(issue?.key===s.key&&Object.hasOwn(labels,issue.code)&&(!issue.code.startsWith('OFP_')||!planOk)&&(issue.code!=='MSFS_NOT_CONNECTED'||!simOk))codes.push(issue.code);
 if(preflight){for(const [k,prefix] of [['aircraft','AIRCRAFT'],['livery','LIVERY']])if(['missing','unknown'].includes(preflight[k]?.status))codes.push(prefix+'_'+preflight[k].status.toUpperCase());}
 codes.push('START_BLOCKED');
 }else if(!m.current&&m.mode==='auto_official'&&(flex==='empty'||rotation==='empty'))codes.push('PLANNING_EMPTY');
 else if(['inconnu','auto_not_generated','non_installé'].includes(m.mode)||m.mode==='auto_official'&&!m.assignmentKnown)codes.push('PLANNING_UNAVAILABLE');
 else if(m.reviewedAssignments?.length||m.localUnavailable||m.current?.kind==='assignment'&&m.current.booking!=='confirmed')codes.push('RESERVATION_UNCONFIRMED');
 return [...new Set(codes)];
}
function payload(s,code){
 if(!s||!Object.hasOwn(labels,code)||(!s.flight&&!generic.has(code)))return null;
 return {code,day:s.day,flight:s.flight,reg:s.reg};
}
const e=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function rowsHTML(rows,direction=false){
 if(!Array.isArray(rows)||!rows.length)return '<p class="muted small">Aucun signalement enregistré.</p>';
 return rows.filter(r=>Number.isSafeInteger(r.id)&&r.id>0&&Object.hasOwn(labels,r.code)&&['open','resolved'].includes(r.status)).map(r=>'<div class="service-offer"><div><b>'+e(direction?(r.pilot||'Pilote')+(r.pseudo?' · '+r.pseudo:'')+' · ':'')+e(labels[r.code])+'</b><small>'+e(r.flight?r.flight+' · '+r.reg:'Planning')+' · '+e(r.day)+' UTC</small><small>'+e(r.last_reported_at)+' · '+e(r.reports)+' signalement(s) · '+(r.status==='open'?'Ouvert':'Résolu')+'</small></div>'+(direction&&r.status==='open'?'<button type="button" class="btn ghost small" data-support-resolve="'+r.id+'">Marquer résolu</button>':'')+'</div>').join('');
}
return {labels,generic,ofpCode,sector,scope,options,payload,rowsHTML};
});
