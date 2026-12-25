'use strict';
const fs=require('node:fs'),path=require('node:path');
const service=require('../renderer/pilot-service'),rotation=require('../renderer/service-rotation'),dossier=require('./pilot-flight-dossier');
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
// Read-only day sheet: combine verified own assignments with server-scoped forecasts.
function buildDuty(input,data){
 const m=service.build(input);if(!m.authorized||!m.assignmentKnown)return null;
 const forecast=rotation.parse(data,input.now);
 const list=rotation.combine(m,forecast,input.now);
 if(!list.length||list.length>12)return null;
 const rows=list.map((r,i)=>({...r,kind:r.status==='forecast'?'forecast':'assignment',assigned:r.status!=='forecast',booking:r.status==='forecast'?'unknown':r.booking,source:r.status==='forecast'?'Rotation serveur · prévisionnel à confirmer':r.status==='completed'?'Rapport personnel enregistré · historique':'Programme serveur · affectation personnelle',turn:i&&r.reg===list[i-1].reg&&r.from===list[i-1].to&&r.depEst>=list[i-1].arrEst?Math.round((r.depEst-list[i-1].arrEst)/60000):null}));
 return {day:new Date(input.now).toISOString().slice(0,10),generated:input.now,pilot:clean(m.pilot,48),matricule:m.matricule,kind:'duty',currentKey:m.current?.key||null,presentation:m.presentation,presentationAt:m.presentation?rows[0].depEst-m.presentation*60000:null,rows,forecast:true,rotationLimited:!forecast};
}
// A published roster is a duty forecast, not an actual pilot assignment. Only
// exact caller-matching rows are allowed from the scoped server RPC, never renderer.
function buildRoster({data,day,who,pilot,now=Date.now()}){
 if(!data?.published||!/^LAT\d{3,19}$/.test(who||'')||!/^\d{4}-\d{2}-\d{2}$/.test(day||'')||!Array.isArray(data.rows)||day<new Date(now).toISOString().slice(0,10)||day>data.last)return null;
 const source=data.rows.filter(x=>x?.date===day);if(!source.length||source.length>8||source.some(x=>x.pilot!==who||x.status!=='forecast'||!/^LAT[0-9]{2,4}[A-Z]?$/.test(x.flight||'')||!/^[-A-Z0-9]{3,10}$/.test(x.reg||'')||!['A319','A320','A321','A359','B738','B38M','B77W'].includes(x.type)||!/^[A-Z0-9]{4}$/.test(x.departure||'')||!/^[A-Z0-9]{4}$/.test(x.arrival||'')||x.departure===x.arrival||!Number.isFinite(Date.parse(x.dep_at))||!Number.isFinite(Date.parse(x.arr_at))||Date.parse(x.arr_at)<=Date.parse(x.dep_at)||!Number.isFinite(Date.parse(x.presentation))||!Number.isFinite(Date.parse(x.release_at))))return null;
 source.sort((a,b)=>Date.parse(a.dep_at)-Date.parse(b.dep_at));if(new Set(source.map(x=>x.flight)).size!==source.length||source.some((x,i)=>i&&(source[i-1].arrival!==x.departure||source[i-1].reg!==x.reg||Date.parse(source[i-1].arr_at)>Date.parse(x.dep_at))))return null;
 const rows=source.map((r,i)=>({number:r.flight,from:r.departure,to:r.arrival,reg:r.reg,type:r.type,depEst:Date.parse(r.dep_at),arrEst:Date.parse(r.arr_at),blockMin:Math.round((Date.parse(r.arr_at)-Date.parse(r.dep_at))/60000),turn:i?Math.round((Date.parse(r.dep_at)-Date.parse(source[i-1].arr_at))/60000):null,kind:'forecast',source:r.review?'Planning équipage publié · À REVOIR':'Planning équipage publié · prévisionnel à confirmer',booking:'unknown'}));
 return {day,generated:now,pilot:clean(pilot,48),matricule:who,kind:'forecast',presentation:45,presentationAt:Date.parse(source[0].presentation),releaseAt:Date.parse(source[source.length-1].release_at),rows,forecast:true};
}
function totals(d){const rows=d.rows||[],valid=rows.length&&rows.every((r,i)=>Number.isFinite(r.depEst)&&Number.isFinite(r.arrEst)&&r.arrEst>r.depEst&&Number.isFinite(r.blockMin)&&r.blockMin>0&&(!i||r.depEst>=rows[i-1].arrEst));if(!valid)return {block:null,release:null,span:null};const block=rows.reduce((n,r)=>n+r.blockMin,0),release=d.releaseAt||rows[rows.length-1].arrEst+30*60000,pres=d.presentation?rows[0].depEst-d.presentation*60000:null;return {block,release,span:pres?Math.round((release-pres)/60000):null};}
// Gate labels come only from the read-only, radius-checked MSFS scene API.
// Never claim availability. Never use a future sector's simulator pose as an observation.
const gateKey=r=>JSON.stringify([r.number,r.reg,r.from,r.to,r.type,r.depEst,r.arrEst]);
const gateTypes=new Set(['A319','A320','A321','A359','B738','B38M','B77W']);
function normalizeGate(g,observedAllowed){
 if(!g||g.source!=='MSFS scenery'||g.availability!=='unverified'||!['planned','observed'].includes(g.status)||!(/^(Gate [0-9]{1,5}[A-Z]?|[A-Z][0-9]{1,5}[A-Z]?)$/).test(g.label||'')||g.status==='observed'&&!observedAllowed)return null;
 return {label:g.label,status:g.status};
}
async function withGates(document,{lookup,expected=null,stillAuthorized=()=>true,budget=2400}={}){
 if(!document||typeof lookup!=='function'||!stillAuthorized())return document;
 const rows=document.rows.map(r=>({...r})),end=Date.now()+Math.max(0,Math.min(2400,budget)),cache=new Map();
 const eligible=rows.filter(r=>r.kind==='assignment'&&r.assigned===true||r.kind==='forecast'&&document.forecast===true||r.kind==='selection'&&expected&&gateKey(r)===gateKey(expected));
 const current=r=>expected&&r.kind!=='forecast'&&gateKey(r)===gateKey(expected);
 eligible.sort((a,b)=>Number(!!current(b))-Number(!!current(a)));
 for(const r of eligible){
  if(!stillAuthorized()||end<=Date.now())break;
  if(!gateTypes.has(r.type)||!/^[-A-Z0-9]{3,10}$/.test(r.reg||'')||!/^[A-Z0-9]{4}$/.test(r.from||'')||!/^[A-Z0-9]{4}$/.test(r.to||'')||r.from===r.to)continue;
  const observe=!!current(r),key=JSON.stringify([r.from,r.to,r.type,observe?r.reg:'']),left=end-Date.now();
  if(!cache.has(key)){
   let timer;try{const result=await Promise.race([Promise.resolve().then(()=>lookup({from:r.from,to:r.to,type:r.type,reg:observe?r.reg:''},Math.max(100,Math.min(600,Math.floor(left/3))))),new Promise(resolve=>{timer=setTimeout(()=>resolve(null),left);})]);cache.set(key,result||null);}catch(_){cache.set(key,null);}finally{clearTimeout(timer);}
  }
  if(!stillAuthorized())return document;
  const result=cache.get(key);r.gateDeparture=normalizeGate(result?.departure,observe);r.gateArrival=normalizeGate(result?.arrival,false);
 }
 return stillAuthorized()?{...document,rows}:document;
}
function withRememberedGate(document,expected,gate){
 if(!document||!expected?.booked||!gate||gate.reg!==expected.reg||gate.airport!==expected.from||!(/^(Gate [0-9]{1,5}[A-Z]?|[A-Z][0-9]{1,5}[A-Z]?)$/).test(gate.label)||!Number.isFinite(Date.parse(gate.observed_at)))return document;
 return {...document,rows:document.rows.map(r=>r.kind!=='forecast'&&r.status!=='completed'&&gateKey(r)===gateKey(expected)?{...r,rememberedDeparture:{label:gate.label,at:Date.parse(gate.observed_at)}}:r)};
}
function gateText(g){return g?g.label+(g.status==='observed'?' · observé (simulateur)':' · prévu (scène)')+' · disponibilité non vérifiée':'À confirmer';}
function html(d){
 if(d?.kind==='flight-dossier')return dossier.html(d);
 if(!d||!d.rows?.length)throw Error('Feuille indisponible');
 const e=escape,v=x=>e(x||'Non renseigné'),sum=totals(d);
 const row=(r,i)=>'<tr><td class="idx">'+(i+1)+'</td><td><strong>'+v(r.number)+'</strong><br><span class="route">'+v(r.from)+' → '+v(r.to)+'</span><br><small>'+v(r.fromName)+' / '+v(r.toName)+'</small><br><small class="gate">Porte départ : '+e(gateText(r.gateDeparture))+(r.rememberedDeparture?'<br>Dernier poste observé : '+e(r.rememberedDeparture.label)+' · '+e(when(r.rememberedDeparture.at))+' (MSFS, à revalider)':'')+'<br>Porte arrivée : '+e(gateText(r.gateArrival))+'</small></td><td><strong>'+v(r.type)+'</strong><br>'+v(r.reg)+'</td><td>'+e(when(r.depEst))+'<br>'+e(when(r.arrEst))+'<br><small>Bloc '+e(duration(r.blockMin))+'</small></td><td>'+e(duration(r.turn))+'<br><small>Indicative</small></td><td><strong>'+e(r.status==='completed'?'Rapport enregistré · effectué':r.assigned?'Affectation pilote planifiée · '+(r.booking==='confirmed'?'réservation avion confirmée':'réservation non confirmée'):r.booking==='confirmed'?'Réservation avion confirmée':r.kind==='manual'?'Non réservé (dossier)':r.kind==='forecast'?'Prévisionnel · non affecté':'Réservation non confirmée')+'</strong><br>'+e(r.source)+(r.doneAt?'<br><small>Marqué terminé localement ; arrivée réelle non vérifiée</small>':'')+'</td></tr>';
 return '<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:;"><title>Feuille de service LAT</title><style>@page{size:A4;margin:13mm}*{box-sizing:border-box}body{font-family:Arial,sans-serif;color:#142744;margin:0;font-size:10pt}header{background:#102849;color:white;padding:18px;border-left:7px solid #d71b36}h1{font-size:23pt;margin:5px 0 2px}h2{font-size:12pt;margin:20px 0 9px}.brand{font-weight:bold;letter-spacing:1.5px;font-size:10pt}.sub{color:#d7e6ff;font-size:9pt}.meta{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:12px 0}.meta>div{border:1px solid #c8d6e5;padding:9px;min-height:44px}.summary{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:12px 0}.summary>div{background:#edf3f9;padding:8px;border:1px solid #c8d6e5}.cap{display:block;color:#546a86;font-size:8pt;text-transform:uppercase;letter-spacing:.5px;margin-bottom:4px} .route{font-size:11pt;color:#102849;font-weight:bold}.gate{color:#546a86;font-size:7.5pt;line-height:1.25}table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:8.5pt}th{background:#dce7f1;color:#102849;text-align:left;padding:7px}td{border-bottom:1px solid #c8d6e5;padding:8px 6px;vertical-align:top;overflow-wrap:anywhere;line-height:1.35}tr{break-inside:avoid}thead{display:table-header-group}.idx{color:#526982;font-size:8pt}.note{border-left:3px solid #d71b36;background:#f2f5f9;padding:9px;font-size:9pt;line-height:1.4;margin-top:12px}.foot{margin-top:15px;color:#526982;font-size:8pt;border-top:1px solid #bbc8d8;padding-top:6px;line-height:1.4}@media screen{html{background:#e8eef5}body{background:#fff;max-width:820px;min-width:560px;min-height:100vh;margin:0 auto;padding:24px}}</style></head><body><header><div class="brand">LES AILES TRICOLORES · LAT</div><h1>Feuille de service pilote</h1><div class="sub">'+(d.kind==='duty'?'ROTATION DU JOUR · états distincts':d.forecast?'PLANNING ÉQUIPAGE PRÉVISIONNEL':'Programme personnel de référence')+' · '+e(d.day)+' UTC</div></header><div class="meta"><div><span class="cap">Pilote authentifié</span><strong>'+v(d.pilot)+'</strong> · '+v(d.matricule)+'</div><div><span class="cap">Présentation équipage (repère indicatif)</span><strong>'+e(when(d.presentationAt))+'</strong><br><small>'+(d.presentation?e(d.presentation)+(d.kind==='duty'?' min avant le premier secteur':' min avant le vol sélectionné'):'Sans estimation')+' · non officiel</small></div></div><div class="summary"><div><span class="cap">Temps bloc prévu</span><strong>'+e(duration(sum.block))+'</strong></div><div><span class="cap">Fin de service indicative</span><strong>'+e(when(sum.release))+'</strong></div><div><span class="cap">Amplitude indicative</span><strong>'+e(duration(sum.span))+'</strong></div></div><h2>Vols et étapes enregistrés</h2><table><colgroup><col style="width:4%"><col style="width:24%"><col style="width:14%"><col style="width:24%"><col style="width:12%"><col style="width:22%"></colgroup><thead><tr><th>N°</th><th>Vol / trajet ICAO</th><th>Avion</th><th>Départ / arrivée UTC</th><th>Escale avant</th><th>État / provenance</th></tr></thead><tbody>'+d.rows.map(row).join('')+'</tbody></table>'+(d.forecast?'<p class="note">Les secteurs prévisionnels sont des prévisions à confirmer. Aucune réservation ni ouverture SimBrief pour les secteurs futurs. Les secteurs affectés et les rapports enregistrés sont distingués.</p>':'')+(d.rotationLimited?'<p class="note">Rotation complète non vérifiable ; seuls les secteurs vérifiés sont affichés.</p>':'')+(d.conflict?'<p class="note">Une sélection locale ou réservation incompatible existe. Résoudre le conflit avant la préparation.</p>':'')+'<div class="foot">Document de simulation – non destiné à l’exploitation aérienne réelle. Généré localement le '+e(when(d.generated))+' · aucune transmission.</div></body></html>';
}
// Save to the current Windows user's Documents directory, not a path supplied by renderer.
// Exclusive writes preserve previous sheets even when this duty is generated twice.
async function saveLocal({document,documentsPath,BrowserWindow,stillAuthorized,write=fs.writeFileSync,mkdir=fs.mkdirSync}){
 if(!document||!stillAuthorized()||typeof documentsPath!=='string'||!path.isAbsolute(documentsPath)||!/^LAT\d{3,19}$/.test(document.matricule||'')||!/^\d{4}-\d{2}-\d{2}$/.test(document.day||''))return {ok:false,error:'Identité ou dossier Documents non confirmé.'};
 const flightDoc=document.kind==='flight-dossier'&&/^LAT[0-9]{2,4}[A-Z]?$/.test(document.flight?.number||'');
 const folder=path.join(documentsPath,'Les Ailes Tricolores',flightDoc?'Dossiers de vol':'Feuilles de service'),stem=(flightDoc?'LAT-Dossier-'+document.flight.number:'LAT-Feuille-de-service')+'-'+document.day+'-'+document.matricule;
 // Keep the exact same printable HTML for the sandboxed in-app preview; no file reading.
 const previewHtml=html(document);
 const pw=new BrowserWindow({show:false,webPreferences:{javascript:false,nodeIntegration:false,contextIsolation:true,sandbox:true}});
 try{pw.webContents.setWindowOpenHandler(()=>({action:'deny'}));await pw.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(previewHtml));const pdf=await pw.webContents.printToPDF({pageSize:'A4',printBackground:true,preferCSSPageSize:true});
  if(!stillAuthorized())return {ok:false,error:'Compte modifié : document non enregistré.'};
  if(!Buffer.isBuffer(pdf)||!pdf.subarray(0,4).equals(Buffer.from('%PDF')))throw Error('PDF invalide');
  mkdir(folder,{recursive:true});for(let i=0;i<1000;i++){const file=path.join(folder,stem+(i?'-'+(i+1):'')+'.pdf');try{write(file,pdf,{flag:'wx'});return {ok:true,file,previewHtml,previewMatricule:document.matricule};}catch(e){if(e?.code!=='EEXIST')throw e;}}
  return {ok:false,error:'Trop de versions de cette feuille dans Documents.'};
 }finally{if(!pw.isDestroyed())pw.destroy();}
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
module.exports={build,buildDuty,dossierBuild:dossier.build,buildRoster,withGates,withRememberedGate,gateKey,html,save,saveLocal,pruneOFP,cacheBookings,cacheHangar};

