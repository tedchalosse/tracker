'use strict';
(function(root,factory){const api=factory();if(typeof module!=='undefined'&&module.exports)module.exports=api;else{root.AutoProgrammeUI=api;api.mount(root);}})(typeof globalThis!=='undefined'?globalThis:this,function(){
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const arr=v=>Array.isArray(v)?v:[];
 const types=['A319','A320','A321','A359','B738','B38M','B77W'];
 const icao=s=>typeof s==='string'&&/^[A-Z0-9]{4}$/.test(s);
 const validDay=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+'T00:00:00Z'))&&new Date(s+'T00:00:00Z').toISOString().slice(0,10)===s;
 const stamp=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))?new Date(v).toISOString().slice(0,16).replace('T',' ')+'Z':'—';
 const num=v=>typeof v==='number'&&Number.isFinite(v)?v:'';
 const count=v=>Array.isArray(v)?v.length:Number.isSafeInteger(v)&&v>=0?v:'—';
 const input=(id,value,min,max)=>'<input type="number" step="1" min="'+min+'" max="'+max+'" id="'+id+'" value="'+esc(num(value))+'">';
 const btn=(action,label,extra='')=>'<button type="button" class="btn small ghost" data-auto-programme="'+action+'" '+extra+'>'+esc(label)+'</button>';
 const table=(headers,rows)=>rows.length?'<div class="auto-programme-scroll" tabindex="0"><table><thead><tr>'+headers.map(x=>'<th scope="col">'+esc(x)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(cols=>'<tr>'+cols.map((x,i)=>'<td data-label="'+esc(headers[i]||'')+'">'+x+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>':'<p class="muted small">Aucune donnée enregistrée.</p>';
 function replannable(x){return ['FUTUR','NON_EFFECTUE_A_CONFIRMER','ANCIEN_PROGRAMME_INVALIDE'].includes(x?.status);}
 function replanView(data){
  const reasons={FUTUR:'Départ futur sans affectation active',NON_EFFECTUE_A_CONFIRMER:'Horaire écoulé · non effectué à confirmer',ANCIEN_PROGRAMME_INVALIDE:'Ancien programme invalide · non effectué à confirmer',RESERVATION_ACTIVE:'Réservation active',AFFECTATION_ACTIVE:'Retire d’abord l’affectation',VOL_CONSIGNE:'Vol consigné · interdit',POSITION_NON_CONFIRME:'Position ou état à vérifier',HORAIRE_EN_COURS:'Horaire en cours · attendre',ROTATION_SUIVANTE:'Retire d’abord les secteurs suivants de la rotation'};
  const rows=arr(data?.rows);
  return '<p class="muted small">Réservations et programme sont distincts : un avion peut être libre au hangar mais prévu sur un vol officiel. Ne retire jamais un vol commencé ou effectué. Aucun déplacement, aucune réservation ou qualification modifiés.</p>'+
    table(['Vol officiel','Trajet / horaires UTC','Avion / position','État',''],rows.map((x,i)=>[esc(x.flight),esc(x.departure+' → '+x.arrival+' · '+stamp(x.dep_at)+' / '+stamp(x.arr_at)),esc(x.reg+' · '+x.type+' · '+x.location),esc(reasons[x.status]||'À vérifier'),replannable(x)?btn('replan-cancel',x.status==='FUTUR'?'Retirer du programme':'Clôturer non effectué','data-case="'+i+'"'):'']))+
    '<h4>Historique des retraits du programme</h4>'+table(['Vol','Trajet','Avion','Retiré UTC','État / action'],arr(data?.history).map((x,i)=>[esc(x.flight),esc(x.departure+' → '+x.arrival),esc(x.reg),esc(stamp(x.cancelled_at)),x.reprogrammed_at?esc('Reprogrammé · '+stamp(x.reprogrammed_dep_at)):x.date===new Date().toISOString().slice(0,10)?btn('restore-open','Reprogrammer le vol','data-history="'+i+'"'):esc('Retiré · date écoulée')]))+'<div id="apRestore"></div>';
 }
 function routes(p){return arr(p?.routes).filter(x=>icao(x?.departure)&&icao(x?.arrival)&&x.departure!==x.arrival);}
 function portal(p){
  const r=routes(p),l=p?.limits||{};
  return '<div class="auto-programme-mode"><strong>Mode automatique : '+(p?.enabled===true?'activé':'désactivé')+'</strong><p class="muted small">Programme officiel de simulation uniquement, issu du réseau autorisé et limité à la capacité de flotte vérifiée. Le catalogue de lignes reste intact. Aucun trafic ou vol réel observé, aucune réservation automatique.</p>'+
    (p?.enabled===true?btn('disable','Désactiver le mode automatique'):'<p class="small muted">Le mode automatique ne s’active qu’après un aperçu exact et une confirmation explicite.</p>')+'</div>'+
    '<div class="auto-programme-mode"><strong>Affectation automatique des pilotes volontaires qualifiés : '+(p?.auto_assign_enabled===true?'activée':'désactivée')+'</strong><p class="muted small">Après activation, à l’ouverture du Planning par la Direction, le Tracker génère automatiquement le programme officiel du jour si absent ; puis affecte uniquement les équipages et avions admissibles. Disponibilité volontaire déclarée, qualification validée et position fraîche de l’avion requises. Aucun cron ni réservation automatique.</p>'+(p?.auto_assign_enabled===true?btn('assign-disable','Désactiver les affectations automatiques'):p?.enabled===true?btn('assign-enable','Activer les affectations automatiques'):'<p class="small muted">Active d’abord le programme automatique.</p>')+'</div>'+
    '<h3>Vols officiels à reprogrammer</h3><p class="muted small">Identifie les vols planifiés qui immobilisent la flotte, même sans réservation. Retrait Direction uniquement après vérification.</p>'+btn('replan-read','Consulter le programme bloquant')+'<div id="apReplan"></div>'+
    '<h3>Règles de capacité</h3><div class="row wrap auto-programme-fields"><label class="field">Tronçons max / avion / jour'+input('apMaxLegs',l.max_legs,1,8)+'</label><label class="field">Temps de vol max / avion / jour (min)'+input('apMaxBlock',l.max_block,60,1320)+'</label><label class="field">Escale minimale (min)'+input('apMinTurn',l.min_turn,45,360)+'</label>'+btn('limits','Valider les limites')+'</div>'+
    '<h3>Réseau et modèles autorisés</h3><p class="muted small">Valide une fois chaque couple route/modèle. Pour un modèle différent du catalogue d’origine (ex. A350 sur une ligne B777), renseigne explicitement une durée de programmation approuvée ; aucune conversion silencieuse. Les durées, escales et heures affichées sont planifiées et non observées.</p>'+
    table(['Ligne du catalogue','Vols modèles','Modèles d’origine'],r.map(x=>[esc(x.departure+' → '+x.arrival),esc(count(x.templates)),esc(arr(x.types).join(', ')||'—')]))+
    (r.length?'<div class="row wrap auto-programme-fields"><label class="field">Ligne du réseau<select id="apRoute">'+r.map(x=>'<option value="'+esc(x.departure+'|'+x.arrival)+'">'+esc(x.departure+' → '+x.arrival)+'</option>').join('')+'</select></label><label class="field">Modèle validé<select id="apType">'+types.map(x=>'<option>'+x+'</option>').join('')+'</select></label><label class="field">Durée de bloc approuvée (min, sinon origine)'+input('apBlock',null,20,1200)+'</label><label class="field">Escale minimale applicable (min)'+input('apTurn',l.min_turn,45,360)+'</label>'+btn('rule','Valider la règle')+'</div>':'<p class="muted small">Le réseau autorisé n’est pas disponible. Aucun itinéraire ne peut être inventé.</p>')+
    table(['Ligne','Modèle','Bloc validé (min)','Escale (min)','État',''],arr(p?.rules).map(x=>[esc(x.departure+' → '+x.arrival),esc(x.type),esc(x.block_min===null?'Durée du modèle d’origine uniquement':x.block_min??'—'),esc(x.turn_min??'—'),x.active?'Validée':'Retirée',x.active?btn('retire','Retirer la règle','data-dep="'+esc(x.departure)+'" data-arr="'+esc(x.arrival)+'" data-type="'+esc(x.type)+'"'):'']))+
    '<h3>Programme officiel quotidien</h3><div class="row wrap auto-programme-fields"><label class="field">Jour de départ UTC<input type="date" id="apDay" value="'+new Date().toISOString().slice(0,10)+'"></label>'+btn('preview','Calculer un aperçu')+(p?.enabled===true?btn('generate','Générer le jour si auto activé'):'')+(p?.enabled===true&&p?.auto_assign_enabled===true?btn('assign-day','Relancer les affectations du jour'):'')+'</div><p class="muted small">Les générations et affectations sont idempotentes, limitées aux autorisations Direction. Aucune suggestion de vol ni réservation automatique.</p><div id="apPreview"></div>';
 }
 function preview(p,enabled=false){
  if(!p||!Array.isArray(p.rows))return '';
  const c=p.rows.filter(x=>x?.status==='candidate').length;
  const consistent=(!Number.isSafeInteger(p.selected_count)||p.selected_count===c);
  const allow=p.status==='preview'&&consistent&&c>0&&validDay(p.date);
  const reason={CRENEAU_DEJA_COMMENCE:'Créneau déjà commencé',AVION_NON_CONFIRME:'Aucun avion admissible confirmé',REGLE_ABSENTE:'Règle réseau / modèle non approuvée',CAPACITE_INSUFFISANTE:'Capacité insuffisante',REGLE_NON_APPROUVEE:'Règle réseau / modèle non approuvée',REGLE_MODELE_NON_VALIDEE:'Règle réseau / modèle non approuvée',CAPACITE_NON_CONFIRMEE:'Aucune capacité d’avion confirmée pour ce créneau',PROGRAMME_AMBIGU:'Numéro de vol ambigu dans le catalogue',AFFECTATIONS_EXISTANTES_A_REVOIR:'Affectations existantes à revoir avant génération'};
  return '<h3>'+esc(p.status==='official'?'Programme officiel déjà enregistré':p.status==='blocked'?'Programme bloqué':'Aperçu du programme')+' · '+esc(p.date||'Jour non confirmé')+' UTC</h3>'+
   '<p><strong>'+esc(Number.isSafeInteger(p.selected_count)?p.selected_count:c)+' vol(s) retenu(s)</strong> · '+esc(count(p.source_count))+' ligne(s) du catalogue étudiée(s) · '+esc(count(p.ready_aircraft))+' avion(s) admissible(s) confirmé(s)</p>'+
   '<p class="muted small">Les arrivées et les escales de ce programme sont prévisionnelles. La position du hangar n’est pas modifiée ; la disponibilité et les réservations réelles restent vérifiées séparément. Les vols non retenus restent dans le catalogue d’origine.</p>'+
   (p.status==='blocked'&&p.reason?'<p role="status">'+esc(reason[p.reason]||p.reason)+'</p>':'')+
   '<h4>'+ (p.status==='official'?'Vols officiellement programmés':'Vols retenus dans cet aperçu · non confirmés') +'</h4>'+table(['Vol du catalogue','Trajet','Modèles origine / plan','Départ / arrivée UTC','Bloc / escale (min)','Avion planifié','Position / rotation','État'],p.rows.filter(x=>['candidate','official','planned'].includes(x.status)).map(x=>[esc(x.flight),esc(x.departure)+' → '+esc(x.arrival),esc((x.source_type||'—')+' / '+(x.type||'—')),esc(stamp(x.dep_at)+' → '+stamp(x.arr_at)),esc((x.block_min??'—')+' / '+(x.turn_min??'—')),esc(x.reg||'—'),esc(Number.isSafeInteger(x.rotation_order)&&x.rotation_order>1?'Rotation '+x.rotation_order+' · après arrivée planifiée':x.rotation_order===1?'Rotation 1 · position initiale enregistrée':'Position non renseignée'),esc(p.status==='official'?'Planifié · non observé':'Retenu pour aperçu')]))+
   (p.rows.some(x=>!['candidate','official','planned'].includes(x.status))?'<details class="auto-programme-excluded"><summary>Catalogue non retenu ('+p.rows.filter(x=>!['candidate','official','planned'].includes(x.status)).length+') · pas officiellement programmé</summary><p class="muted small">Ces lignes ne sont ni des vols programmés pour ce jour, ni des suggestions à effectuer. Le catalogue reste intact.</p>'+table(['Ligne source','Trajet','Modèle d’origine','Horaire du catalogue UTC','Motif de non-sélection'],p.rows.filter(x=>!['candidate','official','planned'].includes(x.status)).map(x=>[esc(x.flight),esc(x.departure)+' → '+esc(x.arrival),esc(x.source_type||x.type||'—'),esc(stamp(x.dep_at)),esc(reason[x.reason]||x.reason||'Non retenu')]))+'</details>':'')+
   (allow?btn('confirm','Valider ce jour uniquement')+(!enabled?btn('enable','Valider ce jour et activer le mode auto'):''):'<p class="muted small">Aucune confirmation disponible pour cet aperçu.</p>')+
   '<p class="muted small">La confirmation transmet cet aperçu exact au serveur pour revérification transactionnelle. Elle n’efface ni ne désactive aucun vol du catalogue.</p>';
 }
 let controller=null;
 function mount(w){
  const $=id=>w.document.getElementById(id);if(!$('autoProgrammePortal'))return;
  let p=null,plan=null,replan=null,restoreRow=null,restoreQuote=null,busy=false,epoch=0,admin=false;
  const msg=s=>$('autoProgrammeStatus').textContent=s;
  const val=id=>$(id)?.value;
  const numField=id=>typeof val(id)==='string'&&val(id).trim()!==''?Number(val(id)):NaN;
  function paint(){ $('autoProgrammeBody').innerHTML=p?portal(p):'';if(replan&&$('apReplan'))$('apReplan').innerHTML=replanView(replan); if(plan&&$('apPreview')){ $('apDay').value=plan.date; $('apPreview').innerHTML=preview(plan,p?.enabled===true); } }
  function invalidate(){plan=null;if($('apPreview'))$('apPreview').innerHTML='';}
  async function rpc(action,payload={}){
   if(busy||!admin)return null;
   busy=true;const e=++epoch;$('autoProgrammeLoad').disabled=true;msg('Consultation du programme…');
   try{const r=await w.afv?.autoProgrammeRequest?.(action,payload);if(e!==epoch||!admin)return null;if(!r?.ok){msg(r?.error||'Programme automatique indisponible.');return null;}return {data:r.data};}
   catch(_){if(e===epoch)msg('Confirmation indisponible. Consulte le portail avant de réessayer.');return null;}
   finally{if(e===epoch){busy=false;$('autoProgrammeLoad').disabled=false;}}
  }
  async function load(){if(busy||!admin)return;plan=null;replan=null;restoreRow=null;restoreQuote=null;p=null;paint();const r=await rpc('portal');if(!r?.data||typeof r.data!=='object'||Array.isArray(r.data))return;p=r.data;paint();msg('Lecture confirmée · aucun programme généré.');}
  const changed=()=>{if(typeof w.CustomEvent==='function'&&w.dispatchEvent)w.dispatchEvent(new w.CustomEvent('lat:service-changed'));};
  async function change(action,data,question){if(busy||!admin||!w.confirm(question))return;invalidate();const r=await rpc(action,data);if(r&&r.data!==false){await load();if((action==='generate'||action==='assign-day')&&p){await inspectDay(data.day);if(action==='assign-day'&&Number.isSafeInteger(r.data?.assigned))msg(r.data.assigned+' affectation(s) confirmée(s) par le serveur.');}changed();}else if(r)msg('Action non confirmée.');}
  async function inspectDay(day){if(!p||!validDay(day))return; $('apDay').value=day;const r=await rpc('preview',{day});if(r?.data?.date===day&&Array.isArray(r.data.rows)&&val('apDay')===day){plan=r.data;$('apPreview').innerHTML=preview(plan,p.enabled===true);msg(plan.status==='official'?'Programme officiel déjà enregistré.':plan.status==='blocked'?'Programme bloqué.':'Aperçu seulement · rien enregistré.');}else if(r)msg('Aperçu non confirmé.');}
  $('autoProgrammeLoad').addEventListener('click',load);
  $('autoProgrammePortal').addEventListener('change',ev=>{if(ev.target?.id==='apDay')invalidate();if(ev.target?.id==='apRestoreTime'){restoreQuote=null;if($('apRestoreQuote'))$('apRestoreQuote').innerHTML='';}});
  $('autoProgrammePortal').addEventListener('click',async ev=>{
   const b=ev.target.closest?.('[data-auto-programme]');if(!b||busy||!p||!admin)return;const a=b.dataset.autoProgramme;
   if(a==='replan-read'){replan=null;restoreRow=null;restoreQuote=null;if($('apReplan'))$('apReplan').innerHTML='';const r=await rpc(a);if(r?.data&&Array.isArray(r.data.rows)&&Array.isArray(r.data.history)){replan=r.data;$('apReplan').innerHTML=replanView(replan);msg('Programme bloquant consulté · aucune modification.');}return;}
   if(a==='replan-cancel'){
    const x=arr(replan?.rows)[Number(b.dataset.case)];
    if(!replannable(x)||!w.confirm('Retirer '+x.flight+' '+x.departure+' → '+x.arrival+' prévu '+stamp(x.dep_at)+' avec '+x.reg+' ? Confirme que ce vol n’a pas débuté, n’a pas été effectué, et que l’avion est réellement à '+x.location+'. L’historique sera conservé ; aucune autre affectation, réservation ou position ne sera modifiée.'))return;
    const r=await rpc(a,{expected:x,attested:true});
    if(r?.data?.status!=='cancelled'){if(r)msg('Retrait non confirmé : le programme ou l’état de l’avion a changé. Consulte à nouveau le programme bloquant.');return;}
    replan=null;invalidate();const fresh=await rpc('replan-read');if(fresh?.data&&Array.isArray(fresh.data.rows)){replan=fresh.data;$('apReplan').innerHTML=replanView(replan);}
    msg(x.flight+' retiré du programme et archivé. Recalcule le service sans modifier les autres vols.');changed();return;
   }
   if(a==='restore-open'){
    const x=arr(replan?.history)[Number(b.dataset.history)];const today=new Date().toISOString().slice(0,10);
    if(!x||x.reprogrammed_at||x.date!==today)return;
    restoreRow=x;restoreQuote=null;const start=new Date(Math.ceil((Date.now()+46*60000)/60000)*60000).toISOString();
    if(start.slice(0,10)!==today){msg('Plus de départ supplémentaire réalisable pour cette date UTC.');return;}
    $('apRestore').innerHTML='<div class="auto-programme-mode"><h4>Reprogrammer '+esc(x.flight)+' · '+esc(x.departure+' → '+x.arrival)+'</h4><p class="muted small">Même numéro, même appareil, même journée UTC. Une nouvelle affectation à ton nom sera créée seulement si tu es qualifié, volontaire et disponible. Aucun avion réservé automatiquement.</p><div class="row wrap"><label class="field">Nouveau départ UTC<input type="datetime-local" id="apRestoreTime" value="'+esc(start.slice(0,16))+'"></label>'+btn('restore-quote','Calculer le nouvel horaire')+'</div><div id="apRestoreQuote"></div></div>';return;
   }
   if(a==='restore-quote'){
    const x=restoreRow,after=String(val('apRestoreTime')||'')+':00Z';
    if(!x||!Number.isFinite(Date.parse(after))||after.slice(0,10)!==x.date){msg('Renseigne un nouvel horaire le même jour UTC.');return;}
    restoreQuote=null;if($('apRestoreQuote'))$('apRestoreQuote').innerHTML='';
    const r=await rpc(a,{day:x.date,flight:x.flight,cancelledAt:x.cancelled_at,after}),candidate=r?.data?.candidate;
    if(r?.data?.status!=='eligible'||!candidate){
      if(r){const reasons={HEURE_OU_DATE_NON_ADMISE:'Départ trop proche ou date différente.',ARCHIVE_NON_CONFIRMEE:'Vol déjà reprogrammé ou archive modifiée.',NO_VOLUNTARY_WINDOW:'Aucun créneau volontaire compatible.',PILOTE_DEJA_OCCUPE:'Tu as déjà un vol ou une affectation en cours.',NO_COMPATIBLE_DEPARTURE:'Qualification, avion, créneau ou repos non compatible.'};msg(reasons[r.data?.reason]||'Aucun nouvel horaire admissible.');}return;
    }
    restoreQuote=r.data;$('apRestoreQuote').innerHTML='<div class="auto-programme-mode"><b>'+esc(candidate.flight+' · '+candidate.reg+' · '+candidate.type)+'</b><p>'+esc(stamp(candidate.dep_at)+' → '+stamp(candidate.arr_at))+' · Nouvelle affectation personnelle à confirmer</p>'+btn('restore-confirm','Confirmer la reprogrammation et mon affectation')+'</div>';msg('Aperçu vérifié, aucune réservation.');return;
   }
   if(a==='restore-confirm'){
    const x=restoreQuote;if(!x||!w.confirm('Reprogrammer '+x.flight+' pour toi à '+stamp(x.candidate.dep_at)+' avec '+x.candidate.reg+' ? Tu confirmes ta disponibilité et ton souhait de reprendre ce vol. Le retrait précédent reste archivé ; aucune réservation avion automatique.'))return;
    restoreQuote=null;const r=await rpc(a==='restore-confirm'?'restore-confirm':a,{expected:x});
    if(r?.data?.status!=='official'){if(r)msg('Reprogrammation non confirmée. Calcule à nouveau.');return;}
    restoreRow=null;replan=null;invalidate();const fresh=await rpc('replan-read');if(fresh?.data&&Array.isArray(fresh.data.rows)){replan=fresh.data;$('apReplan').innerHTML=replanView(replan);}
    msg(x.flight+' reprogrammé et affecté à toi. Consulte Ma journée pour réserver et préparer.');changed();return;
   }
   if(a==='limits'){return change('limits',{max_legs:numField('apMaxLegs'),max_block:numField('apMaxBlock'),min_turn:numField('apMinTurn')},'Confirmer ces limites de capacité pour les prochains programmes ?');}
   if(a==='rule'){
    const [departure,arrival]=String(val('apRoute')||'').split('|'),type=val('apType'),block=String(val('apBlock')||'').trim()===''?null:numField('apBlock'),turn=numField('apTurn');
    const r=routes(p).find(x=>x.departure===departure&&x.arrival===arrival);
    if(!r||!types.includes(type)||(!arr(r.types).includes(type)&&block===null)){msg('Pour ce modèle différent du catalogue, renseigne une durée de bloc approuvée.');return;}
    return change('rule',{departure,arrival,type,block,turn,active:true},'Confirmer cette règle route / modèle et ses durées validées par la Direction ?');
   }
   if(a==='retire'){const r=arr(p.rules).find(x=>x.departure===b.dataset.dep&&x.arrival===b.dataset.arr&&x.type===b.dataset.type&&x.active);if(!r)return;return change('rule',{departure:r.departure,arrival:r.arrival,type:r.type,block:r.block_min??null,turn:r.turn_min,active:false},'Retirer la règle d’éligibilité pour les prochains programmes, sans effacer le catalogue ?');}
   if(a==='preview'){
    invalidate();const day=val('apDay');if(!validDay(day)){msg('Jour UTC invalide.');return;}
    await inspectDay(day);return;
   }
   if(a==='confirm'||a==='enable'){
    if(!plan||plan.status!=='preview'||plan.date!==val('apDay')||!Array.isArray(plan.rows)||!plan.rows.some(x=>x.status==='candidate')){msg('Recalcule l’aperçu du jour UTC.');return;}
    if(a==='enable'&&p.enabled===true)return;
    const c=plan.rows.filter(x=>x.status==='candidate').length;if(Number.isSafeInteger(plan.selected_count)&&plan.selected_count!==c){msg('Capacité de l’aperçu incohérente. Recalcule.');return;}
    const enable=a==='enable';if(!w.confirm(enable?'Valider exactement ce programme officiel du jour ET autoriser les prochaines générations quotidiennes en mode automatique ? Aucun vol du catalogue supprimé, aucun pilote affecté.':'Valider exactement ce programme officiel pour ce jour UTC, sans activer une nouvelle autorisation automatique ? Aucun vol du catalogue supprimé.'))return;
    const expected=plan;invalidate();const r=await rpc('confirm',{day:expected.date,expected,enable});if(r&&r.data!==false){await load();if(p)await inspectDay(expected.date);changed();}else if(r)msg('Confirmation non obtenue.');return;
   }
   if(a==='generate'){if(p.enabled!==true)return;const day=val('apDay');if(!validDay(day)){msg('Jour UTC invalide.');return;}return change('generate',{day},'Générer le programme de ce jour selon le mode automatique déjà autorisé, sans effacer le catalogue ?');}
   if(a==='assign-enable'||a==='assign-disable'){
    const enabled=a==='assign-enable';if(enabled&&(p.enabled!==true||p.auto_assign_enabled===true)||!enabled&&p.auto_assign_enabled!==true)return;
    return change('assign-mode',{enabled},enabled?'Autoriser les futures affectations automatiques des seuls pilotes volontaires, disponibles et qualifiés aux avions admissibles ? Les affectations restent planifiées, sans réservation automatique.':'Désactiver les prochaines affectations automatiques ? Les affectations enregistrées restent conservées.');
   }
   if(a==='assign-day'){if(p.enabled!==true||p.auto_assign_enabled!==true)return;const day=val('apDay');if(!validDay(day)){msg('Jour UTC invalide.');return;}return change('assign-day',{day},'Relancer les affectations admissibles sur le programme officiel existant de ce jour UTC, sans réservation automatique ?');}
   if(a==='disable'){if(p.enabled!==true)return;return change('disable',{},'Désactiver les prochaines générations et affectations automatiques ? Les programmes, affectations et catalogue existants restent conservés.');}
  });
  function clear(){epoch++;busy=false;p=null;plan=null;replan=null;restoreRow=null;restoreQuote=null; $('autoProgrammeLoad').disabled=false;paint();msg('Consulte de nouveau le portail Direction.');}
  controller={deactivate:clear,setDirectionAccess:a=>{admin=a===true;$('autoProgrammePortal').hidden=!admin;if(!admin)clear();}};
 }
 return {mount,portal,preview,replanView,validDay,setDirectionAccess:a=>controller?.setDirectionAccess(a),deactivate:()=>controller?.deactivate()};
});