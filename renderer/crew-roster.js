'use strict';
(function(root,factory){const api=factory();if(typeof module!=='undefined'&&module.exports)module.exports=api;else{root.CrewRosterUI=api;api.mount(root);}})(typeof globalThis!=='undefined'?globalThis:this,function(){
 const DAY=86400000,esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const date=t=>new Date(t).toISOString().slice(0,10),arr=x=>Array.isArray(x)?x:[],time=s=>typeof s==='string'&&Number.isFinite(Date.parse(s))?new Date(s).toISOString().slice(11,16)+'Z':'—';
 function dates(now=Date.now()){const start=Date.parse(date(now)+'T00:00:00Z');return Array.from({length:14},(_,i)=>date(start+i*DAY));}
 // The portion of today's declared window that has elapsed is not an error.
 // Send only future time, keeping every other selected valid day unchanged.
 function planSlots(days,departure,start,end,now=Date.now()){
  if(!Array.isArray(days)||!days.length||new Set(days).size!==days.length||days.length>14||!/^[A-Z0-9]{4}$/.test(departure||'')||!/^\d{2}:\d{2}$/.test(start||'')||!/^\d{2}:\d{2}$/.test(end||'')||start===end||!Number.isFinite(now))return null;
  const allowed=new Set(dates(now)),result=[],adjusted=[],skipped=[],minStart=Math.ceil((now+60000)/60000)*60000,today=date(now);
  for(const d of [...days].sort()){
   if(!/^\d{4}-\d{2}-\d{2}$/.test(d)||!Number.isFinite(Date.parse(d))||date(Date.parse(d))!==d||(!allowed.has(d)&&d>=today))return null;
   const a=d+'T'+start+':00Z',b=(end<start?date(Date.parse(d)+DAY):d)+'T'+end+':00Z',x=Date.parse(a),y=Date.parse(b);
   if(!Number.isFinite(x)||!Number.isFinite(y)||new Date(x).toISOString().slice(0,19)!==a.slice(0,19)||new Date(y).toISOString().slice(0,19)!==b.slice(0,19)||y<=x||y-x>16*3600000||y>now+14*DAY)return null;
   if(y<=minStart){skipped.push(d);continue;}
   const actual=Math.max(x,minStart),startIso=actual===x?a:new Date(actual).toISOString().replace('.000Z','Z');
   if(actual!==x)adjusted.push({date:d,start:startIso,previous:a});
   result.push({start:startIso,end:b,departure});
  }
  return {slots:result,adjusted,skipped};
 }
 function slots(days,departure,start,end,now=Date.now()){const p=planSlots(days,departure,start,end,now);return p?.slots.length?p.slots:null;}
 function reconcileSlots(p,data){const existing=arr(data?.availability).filter(v=>v?.active===true&&Number.isFinite(Date.parse(v.starts_at))&&Number.isFinite(Date.parse(v.ends_at)));const covered=[],conflicts=[],slots=[];for(const x of p.slots){const start=Date.parse(x.start),end=Date.parse(x.end);const overlap=existing.filter(v=>Date.parse(v.starts_at)<end&&Date.parse(v.ends_at)>start);if(overlap.some(v=>v.departure===x.departure&&Date.parse(v.starts_at)<=start&&Date.parse(v.ends_at)>=end)){covered.push(date(start));continue;}if(overlap.length){conflicts.push(date(start));continue;}slots.push(x);}return {...p,slots,covered,conflicts};}
 function adjustmentNote(p){const parts=[];if(p.adjusted.length)parts.push(p.adjusted.map(x=>x.date.slice(8,10)+'/'+x.date.slice(5,7)+' : début ajusté à '+time(x.start)).join(' ; '));if(p.skipped.length)parts.push(p.skipped.length+' jour(s) terminé(s) ignoré(s)');const fmt=d=>d.slice(8,10)+'/'+d.slice(5,7);if(arr(p.covered).length)parts.push(p.covered.map(fmt).join(', ')+' déjà couvert(s), inchangé(s)');if(arr(p.conflicts).length)parts.push(p.conflicts.map(fmt).join(', ')+' en conflit, non modifié(s). Retire le créneau existant si tu veux le remplacer.');return parts.join(' · ');}
 function savedAvailability(data,now=Date.now()){
  const list=arr(data?.availability).filter(v=>v?.active===true&&typeof v.departure==='string'&&Number.isFinite(Date.parse(v.starts_at))&&Number.isFinite(Date.parse(v.ends_at))&&Date.parse(v.ends_at)>now).sort((a,b)=>Date.parse(a.starts_at)-Date.parse(b.starts_at));
  return '<h3>Mes créneaux enregistrés</h3>'+(list.length?'<div class="crew-registered">'+list.map(v=>'<div><b>'+esc(date(Date.parse(v.starts_at)).slice(8,10)+'/'+date(Date.parse(v.starts_at)).slice(5,7)+' · '+v.departure)+'</b><span>'+esc(time(v.starts_at))+' – '+esc(legTime(v.ends_at,date(Date.parse(v.starts_at))))+'</span></div>').join('')+'</div>':'<p class="muted small">Aucun créneau actif enregistré.</p>');
 }
 function dayAvailability(data,d,now=Date.now()){
  if(!data||!Array.isArray(data.availability))return null;
  return data.availability.filter(v=>v?.active===true&&typeof v.departure==='string'&&Number.isFinite(Date.parse(v.starts_at))&&Number.isFinite(Date.parse(v.ends_at))&&Date.parse(v.ends_at)>now&&date(Date.parse(v.starts_at))===d).sort((a,b)=>Date.parse(a.starts_at)-Date.parse(b.starts_at)).map(v=>v.departure+' · '+time(v.starts_at)+' – '+legTime(v.ends_at,d));
 }
 function activeDaySlots(data,d,now=Date.now()){
  return arr(data?.availability).filter(v=>v?.active===true&&Number.isSafeInteger(v.id)&&v.id>0&&Number.isFinite(Date.parse(v.starts_at))&&Number.isFinite(Date.parse(v.ends_at))&&Date.parse(v.ends_at)>now&&date(Date.parse(v.starts_at))===d);
 }
 function calendarDayState(registered,flex,d,now=Date.now()){
  const f=arr(flex?.days).find(x=>x.day===d&&x.active===true),values=dayAvailability(registered,d,now);
  return {known:!!flex&&values!==null,checked:!!f||!!values?.length,flex:!!f,label:f?f.base+' · Disponible 24 h'+(f.window_active?' · service calculé':''):values===null?'Créneaux non vérifiés':values.length?values.join(' · '):'Aucun créneau déclaré'};
 }
 function overlapsPlanned(data,slots){return arr(data?.assignments).some(a=>a?.state==='planned'&&slots.some(v=>Date.parse(a.dep_at)<Date.parse(v.ends_at)&&Date.parse(a.arr_at)>Date.parse(v.starts_at)));}
 function calendar(now=Date.now()){
  return '<p>Disponible 24 h : coche les jours où tu es disponible ; ils restent cochés après l’enregistrement. Décoche un jour pour retirer sa disponibilité volontaire. Le service de jour ou de nuit et le repos simulé sont calculés automatiquement.</p><div class="row wrap"><label class="field">Base / début de service<input id="rosterBase" maxlength="4" value="LFPG"></label><label class="field"><span>Horaires personnalisés</span><input id="rosterManualMode" type="checkbox" aria-label="Déclarer des horaires manuels"></label><label id="rosterStartField" class="field" hidden>Début UTC<input id="rosterStart" type="time" value="08:00"></label><label id="rosterEndField" class="field" hidden>Fin UTC<input id="rosterEnd" type="time" value="20:00"></label></div><div class="crew-days">'+dates(now).map(d=>'<label class="crew-day"><input type="checkbox" data-roster-day value="'+d+'"><span>'+esc(new Date(d+'T00:00:00Z').toLocaleDateString('fr-FR',{weekday:'short',day:'numeric',month:'short',timeZone:'UTC'}))+'</span><small class="crew-day-windows">Créneaux non vérifiés</small></label>').join('')+'</div><div class="row wrap" id="rosterManualActions" hidden><button type="button" class="btn ghost small" data-roster="declare">Enregistrer les jours cochés (horaires)</button></div><p id="rosterFlexState" class="muted small">Disponibilités 24 h en attente de lecture.</p><p id="rosterCalendarStatus" class="crew-calendar-status" role="status" aria-live="polite">Les modifications des jours sont enregistrées automatiquement en mode 24 h.</p><div id="rosterRegistered"><p class="muted small">Créneaux en attente de lecture.</p></div><p class="muted small">14 jours glissants · Disponibilité 24 h ne signifie pas 24 h de service. Les créneaux personnalisés restent limités à 16 h. Pour retirer un jour, décoche-le.</p><div class="crew-late"><h3>Voler maintenant</h3><p class="muted small">Déclare ton service une seule fois. Après chaque arrivée confirmée par le hangar, le départ suivant part de cet aéroport avec le même avion, dans le temps restant. Au moins 45 minutes de préparation. Aucun avion réservé automatiquement.</p><button class="btn ghost small" type="button" data-roster="late-preview">Calculer mon service aujourd’hui</button> <button class="btn ghost small" type="button" data-roster="late-long">Chercher un long-courrier</button><div id="rosterLateResult"></div></div>';
 }
 const legTime=(s,d)=>typeof s==='string'&&Number.isFinite(Date.parse(s))&&date(Date.parse(s))!==d?date(Date.parse(s)).slice(5)+' '+time(s):time(s);
 function row(r){return '<div class="crew-leg"><strong>'+esc(r.flight)+' · '+esc(r.departure)+' → '+esc(r.arrival)+'</strong><span>'+esc(legTime(r.dep_at,r.date))+' – '+esc(legTime(r.arr_at,r.date))+' · '+esc(r.reg)+' · '+esc(r.type)+'</span>'+(r.review?'<small>À revoir</small>':'')+'</div>';}
 function obsoletePublished(data){return data?.published===true&&arr(data.rows).some(r=>r?.status==='forecast'&&r.review===true);}
 function table(data,admin=false,published=false){
  // If any sector is in review the rest of the published rotation may depend
  // on its destination. Never show a misleading partial service to the pilot.
  // Keep the original snapshot available to Direction and request a fresh,
  // read-only PERSONAL preview; no server write, booking or history deletion.
  if(!admin&&obsoletePublished(data))return '<h3>Mon planning prévisionnel</h3><p class="crew-calendar-status" role="status">Ancien planning incompatible écarté de cet affichage. Les vols officiels restent dans Ma journée. Le nouveau planning doit être recalculé.</p><button class="btn red small" type="button" data-roster="personal-recalculate">Recalculer mon planning</button>';

  const personal=data?.mode==='personal-preview'&&!admin;
  if(!data?.published&&!admin&&!personal)return '<h3>Feuille de service sur 14 jours</h3><p class="muted">Aucun planning prévisionnel publié par la Direction. Tes vols officiels du jour restent dans Ma journée.</p><button class="btn ghost small" type="button" data-roster="personal-recalculate">Recalculer mon planning</button>';
  const rows=arr(data?.rows).filter(r=>r?.status==='forecast'&&/^\d{4}-\d{2}-\d{2}$/.test(r.date||''));
  const first=data.first,last=data.last,out=[];if(typeof first!=='string'||typeof last!=='string'||!Number.isFinite(Date.parse(first))||!Number.isFinite(Date.parse(last))||Date.parse(last)-Date.parse(first)>13*DAY)return '<p>Planning indisponible.</p>';
  for(let t=Date.parse(first);t<=Date.parse(last);t+=DAY){const d=date(t),r=rows.filter(x=>x.date===d);const groups=new Map();for(const x of r){const k=admin?x.pilot:'me';if(!groups.has(k))groups.set(k,[]);groups.get(k).push(x);}
  out.push('<section class="crew-duty"><h4>'+esc(new Date(t).toLocaleDateString('fr-FR',{weekday:'long',day:'numeric',month:'long',timeZone:'UTC'}))+'</h4>'+(!r.length?'<p class="muted small">'+(personal||admin&&!published?'Aucun service calculé':'Aucun service publié')+'</p>':[...groups].map(([pilot,list])=>{list.sort((a,b)=>Date.parse(a.dep_at)-Date.parse(b.dep_at));return '<div class="crew-duty-info">'+(admin?'<b>'+esc(pilot)+'</b> · ':'')+'Service '+esc(legTime(list[0].presentation,d))+' – '+esc(legTime(list[list.length-1].release_at,d))+' · '+list.length+' secteur(s)</div>'+list.map(row).join('');}).join('')+(!admin&&!personal?(r.some(x=>x.review===true)?'<p class="crew-calendar-status">Ancien service incompatible ou à vérifier. Consulte Ma journée pour aujourd’hui ; le futur service reste à recalculer.</p>':'<button class="btn ghost small" type="button" data-roster="pdf" data-day="'+d+'">Consulter la feuille prévisionnelle</button>'):''))+'</section>');}
  return '<h3>'+(admin?(published?'Planning équipage publié · tous les pilotes':'Aperçu équipage · non publié'):personal?'Mon planning prévisionnel recalculé · non publié':'Mon planning prévisionnel publié')+'</h3>'+(personal?'<p class="muted small">Le service d’aujourd’hui se trouve dans Ma journée. '+(!rows.length?'Aucun service futur compatible avec tes disponibilités actuelles.':'Aperçu futur selon tes disponibilités enregistrées.')+'</p><button class="btn ghost small" type="button" data-roster="personal-recalculate">Recalculer mon planning</button>':admin?'':'<button class="btn ghost small" type="button" data-roster="personal-recalculate">Recalculer mon planning</button>')+'<p class="muted small">'+rows.length+' secteur(s) · vols du catalogue validé, position prévue à reconfirmer le jour J. Aucun vol n’est réservé ni considéré effectué.</p><div class="crew-grid">'+out.join('')+'</div>';
 }
 function projectedLegs(data,x,i){
  const pair=arr(data?.rotation_previews).find(p=>p?.first_index===i);
  if(!pair||!Array.isArray(pair.legs)||pair.legs.length>3)return [];
  const slotEnd=Date.parse(pair.slot_end),used=new Set([x.flight]);let prior=x;
  if(!Number.isFinite(slotEnd))return [];
  for(const leg of pair.legs){
   const dep=Date.parse(leg?.dep_at),arrival=Date.parse(leg?.arr_at),until=Date.parse(leg?.occupied_until);
   if(leg?.status!=='forecast'||leg.reg!==x.reg||leg.type!==x.type||leg.departure!==prior.arrival||leg.date!==x.date||
      !/^LAT\d{2,4}[A-Z]?$/.test(leg.flight||'')||used.has(leg.flight)||!Number.isFinite(dep)||!Number.isFinite(arrival)||
      !Number.isFinite(until)||!Number.isFinite(Date.parse(prior.occupied_until))||dep<Date.parse(prior.occupied_until)+45*60000||
      arrival<=dep||until<arrival||until>slotEnd||!Number.isInteger(leg.escale_min)||leg.escale_min<45)return [];
   used.add(leg.flight);prior=leg;
  }
  return pair.legs;
 }
 function nightOffer(data){
  const n=data?.night_offer;if(!n||n.status!=='invitation'||!['A359','B77W'].includes(n.type)||
   !/^LAT\d{2,4}[A-Z]?$/.test(n.flight||'')||!/^[A-Z0-9]{4}$/.test(n.departure||'')||!/^[A-Z0-9]{4}$/.test(n.arrival||'')||
   !/^[A-Z0-9-]{3,10}$/.test(n.reg||''))return null;
  const start=Date.parse(n.start),end=Date.parse(n.end),dep=Date.parse(n.dep_at),arrival=Date.parse(n.arr_at),rest=Date.parse(n.rest_until);
  if(![start,end,dep,arrival,rest].every(Number.isFinite)||dep-start!==45*60000||arrival<=dep||
   date(arrival)===date(dep)||end<arrival||end-start>16*3600000||rest<arrival)return null;
  return n;
 }
 function nightCard(data){const n=nightOffer(data);if(!n)return '';
  const d=date(Date.parse(n.dep_at));return '<section class="crew-duty"><h4>Es-tu disponible pour un service long-courrier de nuit ?</h4><div class="crew-leg"><strong>'+esc(n.flight)+' · '+esc(n.departure)+' → '+esc(n.arrival)+'</strong><span>'+esc(n.reg)+' · '+esc(n.type)+' · '+esc(legTime(n.dep_at,d))+' – '+esc(legTime(n.arr_at,d))+'</span><span>Créneau volontaire : '+esc(legTime(n.start,d))+' – '+esc(legTime(n.end,d))+' · repos indicatif jusqu’au '+esc(legTime(n.rest_until,d))+'</span><small>'+esc(n.conflict?'Créneau existant en conflit : retire-le manuellement seulement si tu souhaites le remplacer.':'Aucun vol ni avion réservé. Cette option ne modifie pas ton calendrier.')+'</small><button class="btn ghost small" type="button" data-roster="night-prepare">Oui, préparer le créneau de nuit</button></div></section>';
 }
  function lateResults(data,admin=false,preference='all'){const rows=arr(data?.rows),visible=rows.map((x,i)=>({x,i})).filter(({x})=>preference!=='long'||['A359','B77W'].includes(x.type)),parked=admin?arr(data?.parked):[];
  const reasons={NO_VOLUNTARY_WINDOW:'Enregistre d’abord un créneau de disponibilité aujourd’hui.',PILOTE_DEJA_OCCUPE:'Tu as déjà un vol ou une affectation en cours.',PROGRAMME_AUTO_NON_GENERE:'Le programme officiel du jour doit être généré.',NO_COMPATIBLE_DEPARTURE:data?.continuation?'Aucun départ réalisable dans le service restant. Ton créneau est conservé.':'Aucun départ compatible avec les qualifications, créneaux et appareils confirmés.',ARRIVEE_NON_CONFIRMEE:'Le dernier vol n’est pas encore confirmé dans le carnet du hangar. Termine le vol dans le Tracker, puis actualise.',SERVICE_TERMINE:'Le créneau initial est terminé. Aucun nouveau départ dans ce service.',SERVICE_ESCALE:'Escale / maintenance en cours. Actualise à partir de '+time(data?.ready_at)+' sans redéclarer ta disponibilité.',AVION_NON_CONFIRME:'L’avion du service n’est pas encore disponible. Aucune position n’est modifiée.'};
  const context=data?.continuation?'<p class="crew-calendar-status"><b>Continuation de service depuis '+esc(data.departure)+'</b>'+(data.service_reg?' · '+esc(data.service_reg):'')+(data.service_end?' · fin du créneau '+esc(time(data.service_end)):'')+' · même déclaration de disponibilité.</p>':'';
  return context+(data?.service_forecast_unavailable?'<p class="crew-calendar-status">Les rotations prévisionnelles nécessitent l’activation du module serveur. Un départ individuel reste disponible.</p>':'')+nightCard(data)+(visible.length?visible.map(({x,i})=>'<div class="crew-leg"><strong>'+esc(x.flight)+' · '+esc(x.departure)+' → '+esc(x.arrival)+(x.return_to_base?' · retour à la base':'')+'</strong><span>'+esc(legTime(x.dep_at,x.date))+' – '+esc(legTime(x.arr_at,x.date))+' · '+esc(x.reg)+' · '+esc(x.type)+' · '+(data?.continuation?'suite du service':'supplémentaire')+'</span>'+((legs)=>legs.length?'<div class="crew-rotation"><b>Service prévisionnel · '+(legs.length+1)+' secteurs</b><small>Les secteurs suivants ne sont ni affectés ni réservés. Ils restent à revalider après chaque arrivée réelle.</small>'+legs.map(l=>'<div class="crew-leg"><strong>'+esc(l.flight)+' · '+esc(l.departure)+' → '+esc(l.arrival)+'</strong><span>Escale '+esc(l.escale_min)+' min · '+esc(legTime(l.dep_at,l.date))+' – '+esc(legTime(l.arr_at,l.date))+' · prévisionnel</span></div>').join('')+'</div>':'')(projectedLegs(data,x,i))+'<button class="btn red small" type="button" data-roster="late-confirm" data-index="'+i+'">Confirmer et préparer ce départ</button></div>').join(''):'<p class="muted small">'+esc(preference==='long'&&rows.length?'Aucun gros-porteur admissible dans les résultats vérifiés. Les autres vols restent disponibles via Calculer mon service aujourd’hui.':reasons[data?.reason]||'Aucun départ admissible.')+'</p>')+(parked.length?'<h4>Direction : positions anciennes à vérifier</h4>'+parked.map((x,i)=>'<div class="crew-leg"><strong>'+esc(x.reg)+' · '+esc(x.location)+'</strong><span>Dernière position : '+esc(x.state_at)+'</span><button class="btn ghost small" type="button" data-roster="park-confirm" data-index="'+i+'">Confirmer l’avion au parking</button></div>').join(''):'');
 }
 let c=null;
 function mount(w){const $=id=>w.document.getElementById(id);if(!$('crewRoster'))return;let access=false,admin=false,who='',epoch=0,busy=false,preview=null,registered=null,late=null,flex=null,flushTimer=null,flushing=false,calendarGeneration=0;const pending=new Map(),processing=new Map();
  const status=s=>{$('rosterStatus').textContent=s;};const calStatus=(s,error=false)=>{const el=$('rosterCalendarStatus');if(el){el.textContent=s;el.dataset.error=error?'true':'false';}};
  const lockControls=a=>{for(const b of w.document.querySelectorAll('#crewRosterBody button[data-roster]'))b.disabled=a;};
  const clear=()=>{epoch++;calendarGeneration++;busy=false;flushing=false;clearTimeout(flushTimer);pending.clear();processing.clear();lockControls(false);preview=null;registered=null;late=null;flex=null;$('rosterOwn').innerHTML='';$('rosterCalendar').innerHTML='';$('rosterDirection').innerHTML='';$('rosterDirection').hidden=true;$('rosterLoad').disabled=false;};
  async function rpc(action,payload={}){if(!access||busy)return null;const e=++epoch;busy=true;lockControls(true);$('rosterLoad').disabled=true;status('Lecture serveur…');try{const r=await w.afv.assignmentRequest(action,payload);if(e!==epoch||!access)return null;if(!r?.ok){const msg=r?.error||'Planning indisponible.';status(msg);if(action==='calendar'||action==='flex-calendar')calStatus(msg,true);return null;}return {data:r.data};}catch(_){if(e===epoch){status('Planning indisponible.');if(action==='calendar')calStatus('Enregistrement non confirmé. Réactualise les créneaux.',true);}return null;}finally{if(e===epoch){busy=false;lockControls(false);$('rosterLoad').disabled=false;}}}
  function controls(){if(!$('rosterCalendar').innerHTML)$('rosterCalendar').innerHTML=calendar();$('rosterDirection').hidden=!admin;if(admin&&!$('rosterDirection').innerHTML){const ds=dates(),first=ds[1],last=ds[13];$('rosterDirection').innerHTML='<details><summary>Direction · planning de tous les pilotes</summary><button class="btn ghost small" type="button" data-roster="all">Consulter les services de chaque pilote</button><div id="rosterAll"></div><p class="muted small">Prépare les services du lendemain et des jours suivants. Limites LAT simulation : 12 h de service, 8 h bloc, 4 secteurs et 12 h de repos. Long-courrier A350/B777 : un seul secteur jusqu’à 12 h bloc, repos 14 h. Les positions et réservations réelles restent inchangées.</p><div class="row wrap"><label class="field">Du (UTC)<input type="date" id="rosterFirst" value="'+first+'" min="'+first+'" max="'+last+'"></label><label class="field">Au (UTC)<input type="date" id="rosterLast" value="'+last+'" min="'+first+'" max="'+last+'"></label><button class="btn ghost small" type="button" data-roster="preview">Calculer les services</button></div><div id="rosterPreview"></div></details>';}}
  function manualMode(){return !flex||$('rosterManualMode')?.checked===true;}
  function showMode(){const manual=manualMode();for(const id of ['rosterStartField','rosterEndField','rosterManualActions']){const el=$(id);if(el)el.hidden=!manual;}}
  function renderDayAvailability(){showMode();for(const input of w.document.querySelectorAll('#rosterCalendar [data-roster-day]')){const box=input.closest('.crew-day'),label=box?.querySelector('.crew-day-windows');if(!box||!label)continue;const state=calendarDayState(registered,flex,input.value),edit=pending.get(input.value)||processing.get(input.value);label.textContent=edit?'Enregistrement en cours…':state.label;box.classList.toggle('has-window',edit?edit.checked:state.checked);if(!manualMode()&&state.known)input.checked=edit?edit.checked:state.checked;}}
  function scheduleFlush(){clearTimeout(flushTimer);flushTimer=setTimeout(()=>void flushChanges(),220);}
  async function flushChanges(){
   if(!access||!pending.size)return;if(busy||flushing){scheduleFlush();return;}
   if(manualMode()){pending.clear();renderDayAvailability();calStatus('Mode 24 h non vérifié. Actualise le calendrier.',true);return;}
   const owner=who,generation=calendarGeneration;flushing=true;const edits=[...pending];pending.clear();for(const [d,edit] of edits)processing.set(d,edit);
   const still=()=>access&&who===owner&&calendarGeneration===generation;
   let failed=false;const changed=[];
   try{
    // Re-read the pilot's exact availability and assignments before removing
    // any voluntary slot, including previously-declared manual hours.
    if(!await loadAvailability()||!still()){failed=true;return;}
    const toRemove=[],addGroups=new Map();
    for(const [d,edit]of edits){
     if(edit.checked){if(!addGroups.has(edit.base))addGroups.set(edit.base,[]);addGroups.get(edit.base).push(d);}
     else{
      const slots=activeDaySlots(registered,d);
      if(overlapsPlanned(registered,slots)&&!w.confirm('Une affectation existe sur le '+d+'. Retirer la disponibilité ? Le vol et sa réservation restent enregistrés ; l’affectation pourra être à revoir.'))continue;
      toRemove.push({day:d,base:edit.base,confirmed:overlapsPlanned(registered,slots)});
     }
    }
    for(const [base,days]of addGroups){if(!still())return;const r=await rpc('flex-calendar',{days,base,active:true,replace:true});if(r?.data&&Array.isArray(r.data.days)){flex=r.data;changed.push(...days.map(day=>({day,active:true})));}else failed=true;}
    for(const item of toRemove){
     if(!still())return;
     const r=await rpc('flex-calendar',{days:[item.day],base:item.base,active:false,replace:false});
     if(!r?.data||!Array.isArray(r.data.days)){failed=true;continue;}flex=r.data;
     if(!await loadAvailability()||!still()){failed=true;continue;}
     const slots=activeDaySlots(registered,item.day);
     if(!item.confirmed&&overlapsPlanned(registered,slots)&&!w.confirm('Une affectation est maintenant enregistrée sur ce jour. Retirer également son créneau volontaire ? Elle ne sera pas annulée automatiquement.')){failed=true;continue;}
     for(const v of slots){if(!still())return;const wResult=await rpc('withdraw',{id:v.id});if(wResult?.data!==true)failed=true;}
     changed.push({day:item.day,active:false});
    }
    if(!still())return;const verified=await loadAvailability()&&await loadFlex();if(!verified)failed=true;
    for(const c of changed){const state=calendarDayState(registered,flex,c.day);if(!state.known||state.checked!==c.active){failed=true;continue;}
     w.dispatchEvent(new w.CustomEvent('lat:flex-changed',{detail:{active:c.active,days:[c.day],matricule:owner}}));}
    if(changed.length&&still())await refreshOwnRoster({forcePreview:true});
    late=null;if($('rosterLateResult'))$('rosterLateResult').textContent='Disponibilités actualisées. Le service est calculé dans Ma journée.';
   }catch(_){failed=true;}finally{
    if(still()){flushing=false;for(const [d]of edits)processing.delete(d);renderDayAvailability();calStatus(failed?'Certains changements n’ont pas été confirmés. Les coches reflètent la dernière lecture serveur. Réactualise si nécessaire.':'Disponibilités enregistrées. Les jours retirés restent dans l’historique.',failed);if(pending.size)scheduleFlush();}
   }
  }
  async function loadFlex(){const r=await rpc('flex-read');flex=r?.data&&Array.isArray(r.data.days)?r.data:null;const el=$('rosterFlexState');if(el)el.textContent=flex?arr(flex.days).filter(x=>x.active).length+' jour(s) disponible(s) 24 h · coche/décoche pour enregistrer/retirer.':'Mode 24 h non activé ou non vérifié. Les créneaux horaires restent utilisables.';renderDayAvailability();return !!flex;}
  async function loadAvailability(){if(!access)return false;const a=await rpc('portal');registered=a?.data||null;const el=$('rosterRegistered');if(el)el.innerHTML=a?savedAvailability(a.data):'<p class="muted small">Créneaux non vérifiés. Réactualise.</p>';renderDayAvailability();return !!a;}
  w.addEventListener('lat:availability-refreshed',ev=>{if(!access)return;registered=ev.detail?.portal||null;const el=$('rosterRegistered');if(el)el.innerHTML=registered?savedAvailability(registered):'<p class="muted small">Créneaux non vérifiés. Réactualise.</p>';renderDayAvailability();});
  async function refreshOwnRoster({forcePreview=false}={}){
   if(!access)return false;const owner=who;$('rosterOwn').textContent='Actualisation du planning…';
   const r=await rpc('roster');if(!access||who!==owner)return false;
   $('rosterOwn').innerHTML=r?table(r.data):'<p>Planning prévisionnel non confirmé. Actualise.</p>';
   if(r&&(forcePreview||obsoletePublished(r.data))){
    // Same actor, fresh availability, future programme engine, no mutation.
    const ok=await refreshPersonalForecast();
    if(!access||who!==owner)return false;
    if(!ok&&obsoletePublished(r.data))$('rosterOwn').insertAdjacentHTML('beforeend','<p class="muted small">Recalcul non confirmé : aucun ancien secteur n’est présenté comme valide. Réactualise plus tard.</p>');
   }
   return !!r;
  }
  async function refreshPersonalForecast(){if(!access)return false;const owner=who;const r=await rpc('roster-personal-preview');if(!access||who!==owner)return false;if(r?.data?.mode==='personal-preview'&&Array.isArray(r.data.rows)){ $('rosterOwn').innerHTML=table(r.data);return true;}return false;}
  async function load(){if(!access||busy)return;controls();if(!await refreshOwnRoster())return;await loadAvailability();await loadFlex();status('Planning lu sur le serveur.');}
  async function latePreview(preference='all'){late=null;const box=$('rosterLateResult');box.innerHTML='';const departure=$('rosterBase').value.trim().toUpperCase(),after=new Date(Math.ceil((Date.now()+46*60000)/60000)*60000).toISOString().replace('.000Z','Z');if(after.slice(0,10)!==date(Date.now())){box.textContent='Aucun départ supplémentaire possible aujourd’hui.';return;}const r=await rpc('late-service-preview',{departure,after});if(!r||!access)return;late={departure,after,data:r.data,preference};box.innerHTML=lateResults(r.data,admin,preference);status('Aperçu uniquement · aucune réservation.');}
  $('rosterCalendar').addEventListener('change',ev=>{
   const input=ev.target;if(input?.id==='rosterManualMode'){showMode();if(!manualMode())renderDayAvailability();return;}
   if(!input?.matches?.('[data-roster-day]')||!access||manualMode())return;
   const d=input.value,base=$('rosterBase').value.trim().toUpperCase();
   if(!dates().includes(d)||!/^[A-Z0-9]{4}$/.test(base)){calStatus('Vérifie ton aéroport de base.',true);renderDayAvailability();return;}
   pending.set(d,{checked:input.checked,base});renderDayAvailability();calStatus('Enregistrement des jours…');scheduleFlush();
  });
  $('rosterLoad').addEventListener('click',load);$('crewRoster').addEventListener('toggle',()=>{if($('crewRoster').open&&access)void load();});
  $('crewRosterBody').addEventListener('click',async ev=>{const b=ev.target.closest?.('[data-roster]');if(!b||!access||busy)return;const a=b.dataset.roster;
   if(a==='declare'){
    const selected=[...w.document.querySelectorAll('#rosterCalendar [data-roster-day]:checked')].map(x=>x.value);let p=planSlots(selected,$('rosterBase').value.trim().toUpperCase(),$('rosterStart').value,$('rosterEnd').value);
    if(!p){calStatus('Vérifie les dates, l’aéroport et les heures UTC (16 h maximum par créneau).',true);return;}if(selected.some(d=>arr(flex?.days).some(x=>x.day===d&&x.active))){calStatus('Jour déjà disponible 24 h. Retire cette disponibilité seulement si tu préfères saisir des horaires manuels.',true);return;}
    if(p.slots.length&&await loadAvailability())p=reconcileSlots(p,registered);if(!access)return;const note=adjustmentNote(p);if(!p.slots.length){calStatus(note||'Aucun créneau restant. Coche une date ou une heure encore disponible.',!!arr(p.conflicts).length);return;}
    if(!w.confirm('Déclarer volontairement '+p.slots.length+' jour(s) de disponibilité ?'+(note?'\n'+note:''))){calStatus('Déclaration annulée.');return;}
    const r=await rpc('calendar',{slots:p.slots});if(r&&Number.isInteger(r.data)){
      const message=(r.data?r.data+' nouveau(x) jour(s) enregistré(s).':'Ces créneaux étaient déjà enregistrés.')+(note?' '+note+'.':'');
      for(const x of w.document.querySelectorAll('#rosterCalendar [data-roster-day]:checked'))x.checked=false;
      late=null;if($('rosterLateResult'))$('rosterLateResult').textContent='Disponibilités actualisées. Recalcule le service.';const owner=who,verified=await loadAvailability();if(verified&&access&&who===owner){await loadFlex();await refreshOwnRoster({forcePreview:true});if(access&&who===owner)w.dispatchEvent(new w.CustomEvent('lat:flex-changed',{detail:{active:false,days:p.slots.map(x=>date(Date.parse(x.start))),matricule:owner}}));}calStatus(message+(verified?'':' Liste à réactualiser.'));status(message);
    }return;
   }
   if(a==='personal-recalculate'){const ok=await refreshPersonalForecast();if(ok)status('Nouveau planning prévisionnel recalculé · non publié.');return;}
   if(a==='pdf'){busy=true;status('Préparation de la feuille…');const e=++epoch;try{const r=await w.afv.rosterServicePdf?.(b.dataset.day);if(e===epoch){status(r?.ok?'Feuille prévisionnelle prête.':r?.error||'PDF non généré.');if(r?.ok&&r.previewHtml&&r.previewMatricule===who)w.dispatchEvent(new w.CustomEvent('lat:service-pdf-preview',{detail:r}));}}catch(_){if(e===epoch)status('PDF non généré.');}finally{if(e===epoch)busy=false;}return;}
   if(a==='late-preview'||a==='late-long'){const today=date(Date.now());if(arr(flex?.days).some(x=>x.day===today&&x.active)){if($('rosterLateResult'))$('rosterLateResult').textContent='Disponibilité 24 h active : la rotation complète est calculée dans Ma journée, sans nouvelle déclaration.';w.dispatchEvent(new w.CustomEvent('lat:flex-changed',{detail:{active:true,days:[today],matricule:who}}));return;}await latePreview(a==='late-long'?'long':'all');return;}
   if(a==='night-prepare'){const n=nightOffer(late?.data);if(!n||date(Date.parse(n.start))!==date(Date.now())||Date.parse(n.start)<Date.now()+60000){status('Invitation expirée. Recalcule le service.');return;}const selected=[...w.document.querySelectorAll('#rosterCalendar [data-roster-day]')];if(!selected.some(x=>x.value===date(Date.parse(n.start)))){status('Calendrier indisponible.');return;}if($('rosterManualMode'))$('rosterManualMode').checked=true;showMode();$('rosterBase').value=n.departure;$('rosterStart').value=new Date(n.start).toISOString().slice(11,16);$('rosterEnd').value=new Date(n.end).toISOString().slice(11,16);for(const x of selected)x.checked=x.value===date(Date.parse(n.start));calStatus('Créneau de nuit préparé, non enregistré. '+(n.conflict?'Retire manuellement le créneau en conflit si tu souhaites le remplacer. ':'')+'Vérifie les heures, puis clique sur Enregistrer les jours cochés.',!!n.conflict);status('Aucune modification enregistrée.');$('rosterBase').scrollIntoView?.({block:'center'});return;}
   if(a==='late-confirm'){const p=late,x=arr(p?.data?.rows)[Number(b.dataset.index)];if(!x||!w.confirm('Confirmer le vol supplémentaire '+x.flight+' '+x.departure+' → '+x.arrival+' à '+time(x.dep_at)+' avec '+x.reg+' ? Seul ce départ sera ajouté au programme et affecté à toi. Les suites prévisionnelles restent à revalider. Tu autorises aussi la réservation de cet avion pour ce secteur, si sa disponibilité est toujours confirmée. La feuille sera affichée une seule fois ; le dossier SimBrief existant sera recherché avant une nouvelle génération.'))return;const r=await rpc('late-confirm',{departure:p.departure,after:p.after,expected:x});if(r?.data?.status==='official'&&r.data.flight===x.flight){late=null;$('rosterLateResult').textContent='Départ officiel confirmé : '+x.flight+' · préparation dans Ma journée.';status('Affectation confirmée ; vérification de la réservation…');w.dispatchEvent(new w.CustomEvent('lat:service-prepare',{detail:{number:x.flight,from:x.departure,to:x.arrival,reg:x.reg,type:x.type,depEst:Date.parse(x.dep_at),arrEst:Date.parse(x.arr_at),matricule:who}}));}else if(r)status('Départ non confirmé. Recalcule le service.');return;}
   if(!admin)return;
   if(a==='all'){const r=await rpc('roster-all');if(r&&admin){$('rosterAll').innerHTML=r.data?.published?table(r.data,true,true):'<p>Aucun planning publié.</p>';status('Services publiés de tous les pilotes lus.');}return;}
   if(a==='park-confirm'){const x=arr(late?.data?.parked)[Number(b.dataset.index)];if(!x||!w.confirm('Confirme uniquement si tu as vérifié que '+x.reg+' est réellement au parking à '+x.location+'. Aucune position ne sera changée.'))return;const r=await rpc('park-confirm',{reg:x.reg,airport:x.location,stateAt:x.state_at});if(r?.data===true)await latePreview();return;}
   if(a==='preview'){preview=null;const box=$('rosterPreview');box.innerHTML='';const first=$('rosterFirst').value,last=$('rosterLast').value,r=await rpc('roster-preview',{first,last});if(!r||!admin||r.data?.first!==first||r.data?.last!==last||r.data?.mode!=='forecast')return;preview=r.data;box.innerHTML=table(preview,true)+(arr(preview.rows).length?'<button type="button" class="btn red small" data-roster="publish">Publier ce planning prévisionnel</button>':'<p class="crew-calendar-status" data-error="true">Aucun secteur admissible. Vérifie les créneaux enregistrés, les qualifications et la disponibilité des avions. Un planning vide ne peut pas être publié.</p>');status('Aperçu uniquement · aucune modification.');return;}
   if(a==='publish'){if(!arr(preview?.rows).length||preview.first!==$('rosterFirst').value||preview.last!==$('rosterLast').value){status('Recalcule l’aperçu.');return;}if(!w.confirm('Publier ce planning prévisionnel aux équipages ? Le programme officiel et les réservations ne changent pas.'))return;const p=preview,r=await rpc('roster-publish',{first:p.first,last:p.last,expected:p});if(r&&Number.isInteger(r.data)){preview=null;$('rosterPreview').innerHTML='';await load();status('Planning prévisionnel publié · '+r.data+' secteur(s).');}}
  });
  c={setAccess:(a,d,id)=>{if(who!==id||access!==!!a||admin!==!!d)clear();access=!!a;admin=!!d;who=id||'';$('crewRoster').hidden=!access;if(!access)$('crewRoster').open=false;else controls();},deactivate:()=>{access=false;admin=false;who='';clear();$('crewRoster').hidden=true;$('crewRoster').open=false;}};
 }
 return {mount,dates,slots,planSlots,reconcileSlots,adjustmentNote,savedAvailability,dayAvailability,activeDaySlots,calendarDayState,overlapsPlanned,calendar,table,obsoletePublished,lateResults,projectedLegs,nightOffer,setAccess:(a,d,id)=>c?.setAccess(a,d,id),deactivate:()=>c?.deactivate()};
});

