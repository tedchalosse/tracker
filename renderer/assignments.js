'use strict';
(function(root,factory){const api=factory();if(typeof module!=='undefined'&&module.exports)module.exports=api;else{root.AssignmentsUI=api;api.mount(root);}})(typeof globalThis!=='undefined'?globalThis:this,function(){
 const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const arr=v=>Array.isArray(v)?v:[];
 const types=['A319','A320','A321','A359','B738','B38M','B77W'];
 const stamp=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))?new Date(v).toISOString().slice(0,16).replace('T',' ')+'Z':'—';
 const utc=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)&&Number.isFinite(Date.parse(v+':00Z'))&&new Date(v+':00Z').toISOString().slice(0,16)===v?v+':00Z':null;
 const btn=(action,label,extra='')=>'<button type="button" class="btn small ghost" data-assign="'+action+'" '+extra+'>'+esc(label)+'</button>';
 const table=(headers,rows)=>rows.length?'<div class="assignment-scroll"><table><thead><tr>'+headers.map(x=>'<th>'+esc(x)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(cols=>'<tr>'+cols.map(x=>'<td>'+x+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>':'<p class="muted small">Aucune donnée enregistrée.</p>';
 const activeSlot=x=>x?.active===true&&Number.isSafeInteger(Number(x.id))&&Number(x.id)>0;
 function own(p){
  const active=arr(p.availability).filter(activeSlot);
  return '<h3>Mes disponibilités volontaires (UTC)</h3><p class="muted small">Indique le créneau pendant lequel tu souhaites piloter et l’aéroport où tu peux commencer. Tu peux retirer ta disponibilité.</p><div class="row wrap assign-fields"><label class="field">Départ OACI<input id="assignDep" maxlength="4" placeholder="LFPG"></label><label class="field">Début UTC<input type="datetime-local" id="assignStart"></label><label class="field">Fin UTC<input type="datetime-local" id="assignEnd"></label>'+btn('available','Déclarer volontairement')+'</div>'+
    (active.length?'<div class="row wrap assign-fields"><label><input type="checkbox" id="assignSelectAll"> Tout sélectionner</label>'+btn('withdraw-selected','Retirer les créneaux sélectionnés','disabled')+'<span class="muted small" id="assignSelectedCount" aria-live="polite">0 sélectionné</span></div>':'')+
    table(['Sélection','Aéroport','Début UTC','Fin UTC','État',''],arr(p.availability).map(x=>[activeSlot(x)?'<input type="checkbox" data-assign-slot="'+esc(x.id)+'" aria-label="'+esc('Sélectionner '+x.departure+' du '+stamp(x.starts_at)+' au '+stamp(x.ends_at))+'">':'',esc(x.departure),esc(stamp(x.starts_at)),esc(stamp(x.ends_at)),x.active?'Déclaré':'Retiré',activeSlot(x)?btn('withdraw','Retirer','data-id="'+esc(x.id)+'"'):'']))+
    '<h3>Mes qualifications validées</h3><p>'+esc(arr(p.qualifications).filter(x=>x.active).map(x=>x.type).join(', ')||'Aucune qualification confirmée par la Direction')+'</p>'+
    '<h3>Mes affectations enregistrées</h3><p class="muted small">La préparation d’une affectation personnelle vérifiée se fait depuis Ma journée. Aucun avion n’est réservé ici.</p>'+table(['Vol','Trajet','Départ UTC','Arrivée UTC','Avion','État'],arr(p.assignments).map(x=>[esc(x.flight),esc(x.departure)+' → '+esc(x.arrival),esc(stamp(x.dep_at)),esc(stamp(x.arr_at)),esc(x.reg+' · '+x.type),esc(x.state==='released'?'Retirée':x.review===true?'À revoir · planifiée':'Planifiée · vol non observé')]));
 }
 function direction(p){
  if(p.admin!==true)return '';
  return '<div class="assignment-direction"><h3>Direction · qualifications vérifiées</h3><p class="muted small">Un grade, une présence en ligne ou un badge ne constitue pas une qualification. Valide uniquement une qualification contrôlée.</p><div class="row wrap assign-fields"><label class="field">Pilote<select id="assignPilot">'+arr(p.pilots).map(x=>'<option value="'+esc(x.matricule)+'">'+esc(x.matricule+' · '+x.pseudo)+'</option>').join('')+'</select></label><label class="field">Modèle<select id="assignType">'+types.map(x=>'<option>'+x+'</option>').join('')+'</select></label>'+btn('qualify','Valider la qualification')+btn('disqualify','Retirer la qualification')+'</div>'+
  table(['Pilote','Qualifications'],arr(p.pilots).map(x=>[esc(x.matricule+' · '+x.pseudo),esc(arr(x.qualified).join(', ')||'Aucune')]))+
  '<h3>Créneaux volontaires enregistrés</h3>'+table(['Pilote','Départ','Début UTC','Fin UTC'],arr(p.opted_in).map(x=>[esc(x.matricule),esc(x.departure),esc(stamp(x.starts_at)),esc(stamp(x.ends_at))]))+
  '<h3>Affecter le programme réel</h3><p class="muted small">Une seule affectation à la fois par avion/pilote. Aucun retour fictif ni création de vol. Le plan ne réserve pas un avion et ne constitue pas un vol observé.</p><div class="row wrap assign-fields"><label class="field">Jour de départ UTC<input type="date" id="assignDay" value="'+new Date().toISOString().slice(0,10)+'"></label>'+btn('preview','Calculer les affectations')+'</div><div id="assignPreview"></div>'+
  '<h3>Affectations futures existantes</h3>'+table(['Vol','Départ UTC','Avion / pilote','État',''],arr(p.planned).map(x=>[esc(x.flight+' · '+x.departure+' → '+x.arrival),esc(stamp(x.dep_at)),esc(x.reg+' · '+x.pilot),x.review?'À revoir':'Planifiée',btn('release','Retirer l’affectation','data-flight="'+esc(x.flight)+'" data-day="'+esc(x.date)+'"')]))+'</div>';
 }
 function preview(p){
  if(!p||!Array.isArray(p.rows))return '';
  const count=p.rows.filter(x=>x.status==='candidate').length;
  const why={CRENEAU_DEJA_COMMENCE:'Créneau de préparation commencé',AVION_NON_CONFIRME:'Aucun avion admissible à la position et à l’état confirmés',PILOTE_NON_CONFIRME:'Aucun pilote qualifié et volontaire confirmé'};
  return '<h3>Aperçu du '+esc(p.date)+' · '+count+' affectation(s) à confirmer</h3>'+
   table(['Vol programmé','Trajet','Départ / arrivée UTC','Modèle','Avion / pilote','État'],p.rows.map(x=>[esc(x.flight),esc(x.departure)+' → '+esc(x.arrival),esc(stamp(x.dep_at)+' → '+stamp(x.arr_at)),esc(x.type),esc((x.reg||'—')+' · '+(x.pilot||'—')),esc(x.status==='candidate'?'À confirmer':x.status==='planned'?(x.review?'Planifiée · à revoir':'Déjà planifiée'):why[x.reason]||'Non affecté')]))+
   (count?btn('commit','Confirmer '+count+' affectation(s) planifiée(s)'):'<p class="muted small">Aucune affectation admissible.</p>')+'<p class="muted small">La confirmation recalcule et vérifie atomiquement le programme, les créneaux, la flotte et les réservations. Aucun avion n’est réservé automatiquement.</p>';
 }
 let controller=null;
 function mount(w){
  const $=id=>w.document.getElementById(id);if(!$('assignmentPortal'))return;
  let p=null,plan=null,busy=false,epoch=0,admin=false,wantDirection=false;
  const msg=s=>{const el=$(wantDirection?'assignmentDirectionStatus':'assignmentStatus');if(el)el.textContent=s;};
  const paint=()=>{$('assignmentBody').innerHTML=p&&!wantDirection?own(p):'';const d=$('assignmentDirectionBody');if(d)d.innerHTML=p&&admin&&wantDirection?direction(p):'';if(plan&&$('assignPreview'))$('assignPreview').innerHTML=preview(plan);};
  const slotBoxes=()=>Array.from($('assignmentBody').querySelectorAll('[data-assign-slot]'));
  function updateSelection(){const boxes=slotBoxes(),n=boxes.filter(b=>b.checked).length,all=$('assignSelectAll'),count=$('assignSelectedCount'),button=$('assignmentBody').querySelector('[data-assign="withdraw-selected"]');if(all){all.checked=boxes.length>0&&n===boxes.length;all.indeterminate=n>0&&n<boxes.length;all.disabled=busy;}if(count)count.textContent=n+' sélectionné'+(n>1?'s':'');if(button)button.disabled=busy||!n;}
  $('assignmentBody').addEventListener('change',ev=>{if(busy)return;if(ev.target===$('assignSelectAll'))for(const b of slotBoxes())b.checked=ev.target.checked;if(ev.target===$('assignSelectAll')||ev.target.matches?.('[data-assign-slot]'))updateSelection();});
  async function withdrawSelected(){
   if(busy||wantDirection||!p)return;
   const availableIds=new Set(arr(p.availability).filter(activeSlot).map(x=>Number(x.id)));
   const ids=[...new Set(slotBoxes().filter(b=>b.checked).map(b=>Number(b.dataset.assignSlot)).filter(id=>availableIds.has(id)))];
   if(!ids.length||!w.confirm('Retirer les '+ids.length+' créneau(x) sélectionné(s) ? Les créneaux resteront dans l’historique. Une affectation existante devra être revue ; aucune réservation ne sera annulée.'))return;
   busy=true;const e=++epoch;
   $('assignmentLoad').disabled=true;if($('assignmentDirectionLoad'))$('assignmentDirectionLoad').disabled=true;
   for(const node of $('assignmentBody').querySelectorAll('button,input,select'))node.disabled=true;
   let confirmed=0,unconfirmed=0;
   try{
    for(const id of ids){
     if(e!==epoch)return;
     msg('Retrait des créneaux… '+(confirmed+unconfirmed)+' / '+ids.length);
     try{const r=await w.afv?.assignmentRequest?.('withdraw',{id});if(e!==epoch)return;if(r?.ok&&r.data===true)confirmed++;else unconfirmed++;}
     catch(_){if(e!==epoch)return;unconfirmed++;}
    }
    msg('Actualisation des créneaux…');
    let fresh=null,service=null;
    try{const r=await w.afv?.assignmentRequest?.('portal',{});if(r?.ok&&r.data&&Array.isArray(r.data.availability)){fresh=r.data;service=r.service||null;}}catch(_){}
    if(e!==epoch)return;
    p=fresh;plan=null;paint();
    if(typeof w.CustomEvent==='function'&&w.dispatchEvent)w.dispatchEvent(new w.CustomEvent('lat:availability-refreshed',{detail:{portal:fresh,service}}));
    const result=confirmed+' retrait(s) confirmé(s) sur '+ids.length+'.'+(unconfirmed?' '+unconfirmed+' retrait(s) non confirmé(s) ; vérifie les états avant de réessayer.':'');
    msg(result+(fresh?' Créneaux actualisés.':' Actualisation indisponible : consulte de nouveau tes disponibilités.'));
   }finally{
    if(e===epoch){busy=false;$('assignmentLoad').disabled=false;if($('assignmentDirectionLoad'))$('assignmentDirectionLoad').disabled=false;updateSelection();}
   }
  }
  async function rpc(action,payload={}){
   if(busy)return null;busy=true;const e=++epoch;$('assignmentLoad').disabled=true;if($('assignmentDirectionLoad'))$('assignmentDirectionLoad').disabled=true;msg('Consultation…');
   try{const r=await w.afv?.assignmentRequest?.(action,payload);if(e!==epoch)return null;if(!r?.ok){msg(r?.error||'Module d’affectation indisponible.');return null;}return {data:r.data};}
   catch(_){if(e===epoch)msg('Confirmation indisponible. Consulte le portail avant de réessayer.');return null;}
   finally{if(e===epoch){busy=false;$('assignmentLoad').disabled=false;if($('assignmentDirectionLoad'))$('assignmentDirectionLoad').disabled=false;}}
  }
  async function load(directionRequested=wantDirection){if(busy||directionRequested&&!admin)return;wantDirection=!!directionRequested;plan=null;p=null;paint();const r=await rpc('portal');if(!r?.data)return;p=r.data;paint();msg('Lecture confirmée · aucune réservation effectuée.');}
  const changed=()=>{if(typeof w.CustomEvent==='function'&&w.dispatchEvent)w.dispatchEvent(new w.CustomEvent('lat:service-changed'));};
  async function change(action,data,question){if(busy||!w.confirm(question))return;const r=await rpc(action,data);if(r&&r.data!==false){await load();changed();}else if(r)msg('Action non confirmée.');}
  $('assignmentLoad').addEventListener('click',()=>load(false));
  $('assignmentDirectionLoad')?.addEventListener('click',()=>load(true));
  const click=async ev=>{
   const b=ev.target.closest?.('[data-assign]');if(!b||busy||!p)return;const a=b.dataset.assign;
   if(a==='available'){const departure=($('assignDep')?.value||'').trim().toUpperCase(),start=utc($('assignStart')?.value),end=utc($('assignEnd')?.value);if(!start||!end||!/^[A-Z0-9]{4}$/.test(departure)){msg('Renseigne ton aéroport et tes deux heures UTC.');return;}return change(a,{departure,start,end},'Déclarer volontairement ce créneau à la Direction ?');}
   if(a==='withdraw-selected')return withdrawSelected();
   if(a==='withdraw'&&!wantDirection&&arr(p.availability).some(x=>activeSlot(x)&&Number(x.id)===Number(b.dataset.id)))return change(a,{id:Number(b.dataset.id)},'Retirer la disponibilité ? Une affectation existante devra être revue.');
   if(!admin||!wantDirection||p.admin!==true)return;
   if(a==='qualify'||a==='disqualify')return change('qualify',{pilot:$('assignPilot')?.value,type:$('assignType')?.value,active:a==='qualify'},a==='qualify'?'Confirmer la qualification vérifiée du pilote ?':'Retirer la qualification ?');
   if(a==='preview'){plan=null;$('assignPreview').innerHTML='';const day=$('assignDay')?.value;const r=await rpc(a,{day});if(r?.data?.date===day&&p?.admin===true){plan=r.data;$('assignPreview').innerHTML=preview(plan);msg('Aperçu seulement · rien enregistré.');}return;}
   if(a==='commit'){if(!plan||plan.date!==$('assignDay')?.value){msg('Recalcule l’aperçu du jour UTC.');return;}if(!w.confirm('Enregistrer ces affectations planifiées, sans modifier le programme ni réserver un avion ?'))return;const expected=plan;plan=null;$('assignPreview').innerHTML='';const r=await rpc('commit',{day:expected.date,expected});if(r&&r.data!==false){await load();changed();}return;}
   if(a==='release')return change(a,{flight:b.dataset.flight,day:b.dataset.day},'Retirer uniquement cette affectation future, sans annuler le vol ni modifier une réservation ?');
  };
  $('assignmentPortal').addEventListener('click',click);$('assignmentDirectionPortal')?.addEventListener('click',click);
  function clear(){epoch++;busy=false;p=null;plan=null;wantDirection=false;$('assignmentLoad').disabled=false;if($('assignmentDirectionLoad'))$('assignmentDirectionLoad').disabled=false;paint();msg('Consulte de nouveau les affectations.');if($('assignmentDirectionStatus'))$('assignmentDirectionStatus').textContent='Lecture sur demande.';}
  controller={deactivate:clear,setDirectionAccess:a=>{admin=a===true;if($('assignmentDirectionPortal'))$('assignmentDirectionPortal').hidden=!admin;if(!admin&&(p?.admin===true||wantDirection||busy))clear();}};
 }
 return {mount,own,direction,preview,utc,setDirectionAccess:a=>controller?.setDirectionAccess(a),deactivate:()=>controller?.deactivate()};
});