'use strict';
const fs=require('node:fs'),path=require('node:path');
const service=require('../renderer/pilot-service');
const escape=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clean=(v,n=100)=>typeof v==='string'?v.replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,n):'';
const when=t=>Number.isFinite(t)&&Number.isFinite(new Date(t).getTime())&&t>0?new Date(t).toISOString().slice(0,16).replace('T',' ')+'Z':'Non renseigné';
const duration=n=>Number.isFinite(n)&&n>=0?Math.floor(Math.round(n)/60)+' h '+String(Math.round(n)%60).padStart(2,'0'):'Non renseignée';
const keys=(v,k)=>Object.fromEntries(k.map(x=>[x,v?.[x]]));
function pruneOFP(p){if(!p||p.demo)return null;return {...keys(p,['flightNumber','callsign','aircraft','registration','schedOut','schedIn','generatedAt']),origin:keys(p.origin,['icao','name']),destination:keys(p.destination,['icao','name'])};}
function bookings(list){return Array.isArray(list)?list.slice(0,500).map(b=>keys(b,['reg','until','maint','mine'])):null;}
function cacheBookings(r,now){return r?.ok&&Array.isArray(r.list)?{list:bookings(r.list),confirmedAt:now,error:''}:{list:[],confirmedAt:0,error:'Réservations non confirmées'};}
function cacheHangar(r,now){return r?.ok&&Array.isArray(r.fleet)?{fleet:r.fleet.slice(0,500).map(h=>keys(h,['reg','type','location','active','condition','since_check','pending_maint','pending_hard'])),bookings:bookings(r.bookings),bookingsKnown:r.bookingsKnown===true,homeReadAt:now,error:''}:{fleet:[],bookings:[],bookingsKnown:false,homeReadAt:0,error:'Hangar non confirmé'};}
function build(input){
 const m=service.build(input);if(!m.authorized||!m.current)return null;
 const current=m.current,schedule=service.confirmedProgram(input.program,input.now),day=Array.isArray(input.day)?input.day:[];
 let rows=[current],rotationLimited=false;
 if(current.kind==='assignment'&&m.assignmentKnown===true){
   // The model accepts only exact own assignments verified against the dated programme.
   const own=Array.isArray(m.assignments)?m.assignments:[];
   if(own.length>0&&own.length<=24&&own.every(x=>x.assigned===true&&x.kind==='assignment'))rows=own;
   else rotationLimited=true;
 }else if(current.kind==='selection'&&input.ownConfirmed===true&&day.length){
   // Display recorded local legs only. Never invent or fill missing legs.
   const parsed=day.map(service.leg);
   const unique=new Set(parsed.filter(Boolean).map(x=>x.key));
   const currentMatches=parsed.filter(x=>x?.key===current.key&&x.reg===current.reg&&x.type===current.type&&x.from===current.from&&x.to===current.to);
   const continuous=parsed.every((x,i)=>x&&x.key&&x.reg===current.reg&&x.type===current.type&&(!i||parsed[i-1]&&parsed[i-1].to===x.from));
   if(parsed.length<=24&&unique.size===parsed.length&&currentMatches.length===1&&continuous){
     rows=parsed.map(x=>{const official=!!service.exactProgram(x,schedule);return {...x,official,kind:'selection',source:official?'Programme serveur · sélection enregistrée':'Sélection locale · horaires estimés',booking:x.key===current.key?current.booking:'unknown'};});
   }else rotationLimited=true;
 }
 rows=rows.map((r,i)=>({...r,turn:i&&r.reg&&r.reg===rows[i-1].reg&&r.from===rows[i-1].to&&r.depEst&&rows[i-1].arrEst&&r.depEst>=rows[i-1].arrEst&&r.depEst-rows[i-1].arrEst<=86400000?Math.round((r.depEst-rows[i-1].arrEst)/60000):null}));
 return {day:new Date(input.now).toISOString().slice(0,10),generated:input.now,pilot:clean(m.pilot,48),matricule:m.matricule,currentKey:current.key||null,kind:current.kind,presentation:m.presentation,presentationAt:m.presentationAt,rows,rotationLimited,assigned:current.kind==='assignment',conflict:m.localConflict===true};
}
function html(d){
 if(!d||!d.rows?.length)throw Error('Feuille indisponible');
 const e=escape,v=x=>e(x||'Non renseigné');
 const row=(r,i)=>'<tr><td class="idx">'+(i+1)+'</td><td><strong>'+v(r.number)+'</strong><br><span class="route">'+v(r.from)+' → '+v(r.to)+'</span><br><small>'+v(r.fromName)+' / '+v(r.toName)+'</small></td><td><strong>'+v(r.type)+'</strong><br>'+v(r.reg)+'</td><td>'+e(when(r.depEst))+'<br>'+e(when(r.arrEst))+'<br><small>Bloc '+e(duration(r.blockMin))+'</small></td><td>'+e(duration(r.turn))+'<br><small>Indicative</small></td><td><strong>'+e(r.assigned?'Affectation pilote planifiée · '+(r.booking==='confirmed'?'réservation avion confirmée':'réservation non confirmée'):r.booking==='confirmed'?'Réservation avion confirmée':r.kind==='manual'?'Non réservé (dossier)':'Réservation non confirmée')+'</strong><br>'+e(r.source)+(r.doneAt?'<br><small>Marqué terminé localement ; arrivée réelle non vérifiée</small>':'')+'</td></tr>';
 return '<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:;"><title>Feuille de service LAT</title><style>@page{size:A4;margin:13mm}*{box-sizing:border-box}body{font-family:Arial,sans-serif;color:#142744;margin:0;font-size:10pt}header{background:#102849;color:white;padding:18px;border-left:7px solid #d71b36}h1{font-size:23pt;margin:5px 0 2px}h2{font-size:12pt;margin:20px 0 9px}.brand{font-weight:bold;letter-spacing:1.5px;font-size:10pt}.sub{color:#d7e6ff;font-size:9pt}.meta{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:12px 0}.meta>div{border:1px solid #c8d6e5;padding:9px;min-height:44px}.cap{display:block;color:#546a86;font-size:8pt;text-transform:uppercase;letter-spacing:.5px;margin-bottom:4px}.route{font-size:11pt;color:#102849;font-weight:bold}table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:8.5pt}th{background:#dce7f1;color:#102849;text-align:left;padding:7px}td{border-bottom:1px solid #c8d6e5;padding:8px 6px;vertical-align:top;overflow-wrap:anywhere;line-height:1.35}tr{break-inside:avoid}thead{display:table-header-group}.idx{color:#526982;font-size:8pt}.note{border-left:3px solid #d71b36;background:#f2f5f9;padding:9px;font-size:9pt;line-height:1.4;margin-top:12px}.foot{margin-top:15px;color:#526982;font-size:8pt;border-top:1px solid #bbc8d8;padding-top:6px;line-height:1.4}</style></head><body><header><div class="brand">LES AILES TRICOLORES · LAT</div><h1>Feuille de service pilote</h1><div class="sub">SIMULATION UNIQUEMENT · programme personnel de référence · '+e(d.day)+' UTC</div></header><div class="meta"><div><span class="cap">Pilote authentifié</span><strong>'+v(d.pilot)+'</strong> · '+v(d.matricule)+'</div><div><span class="cap">Présentation équipage (repère indicatif)</span><strong>'+e(when(d.presentationAt))+'</strong><br><small>'+(d.presentation?e(d.presentation)+' min avant le vol sélectionné':'Sans estimation')+' · non officiel</small></div></div><h2>Vols et étapes enregistrés</h2><table><colgroup><col style="width:4%"><col style="width:24%"><col style="width:14%"><col style="width:24%"><col style="width:12%"><col style="width:22%"></colgroup><thead><tr><th>N°</th><th>Vol / trajet ICAO</th><th>Avion</th><th>Départ / arrivée UTC</th><th>Escale avant</th><th>État / provenance</th></tr></thead><tbody>'+d.rows.map(row).join('')+'</tbody></table>'+(d.rotationLimited?'<p class="note">Rotation complète non vérifiable ; seul le vol sélectionné est affiché.</p>':'')+(d.assigned?'<p class="note">Affectation pilote et immatriculation issues du programme officiel daté. Une affectation ne réserve pas automatiquement l’avion.</p>':'')+(d.conflict?'<p class="note">Une sélection locale ou réservation incompatible existe. Résoudre le conflit avant la préparation.</p>':'')+'<p class="note">Les heures planifiées ou estimées ne constituent pas des observations réelles. Une réservation n’est pas une affectation officielle. L’escale est calculée uniquement entre deux horaires disponibles ; la présentation équipage est indicative. Vérifie le plan et la disponibilité avant de démarrer.</p><div class="foot">Document de simulation personnelle · généré localement le '+e(when(d.generated))+' · aucune transmission. Pas un document d’exploitation aérienne réelle.</div></body></html>';
}
async function save({document,dialog,BrowserWindow,stillAuthorized,ownerWindow,write=fs.writeFileSync}){
 if(!document||!stillAuthorized())return {ok:false,error:'Identité ou vol non confirmé.'};
 const opts={title:'Enregistrer ma feuille de service LAT',defaultPath:'LAT-Feuille-de-service-'+document.day+'.pdf',filters:[{name:'Document PDF',extensions:['pdf']}]};
 const result=ownerWindow?await dialog.showSaveDialog(ownerWindow,opts):await dialog.showSaveDialog(opts);
 if(result.canceled||!result.filePath)return {ok:false,canceled:true};
 if(!stillAuthorized())return {ok:false,error:'Compte modifié : document non enregistré.'};
 const file=path.extname(result.filePath).toLowerCase()==='.pdf'?result.filePath:result.filePath+'.pdf';
 const pw=new BrowserWindow({show:false,webPreferences:{javascript:false,nodeIntegration:false,contextIsolation:true,sandbox:true}});
 try{pw.webContents.setWindowOpenHandler(()=>({action:'deny'}));await pw.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(html(document)));const pdf=await pw.webContents.printToPDF({pageSize:'A4',printBackground:true,preferCSSPageSize:true});
  if(!stillAuthorized())return {ok:false,error:'Compte modifié : document non enregistré.'};
  if(!Buffer.isBuffer(pdf)||!pdf.subarray(0,4).equals(Buffer.from('%PDF')))throw Error('PDF invalide');
  write(file,pdf);return {ok:true};
 }finally{if(!pw.isDestroyed())pw.destroy();}
}
module.exports={build,html,save,pruneOFP,cacheBookings,cacheHangar};
