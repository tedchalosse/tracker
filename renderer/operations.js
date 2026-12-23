'use strict';
// Centre des opérations : présentation locale, aucune mutation du hangar,
// ni envoi Discord, ni réservation automatique.
(function(root,factory){const api=factory();if(typeof module!=='undefined'&&module.exports)module.exports=api;else{root.OperationsUI=api;api.mount(root);}})(typeof globalThis!=='undefined'?globalThis:this,function(){
  const esc=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const dur=m=>Number.isSafeInteger(m)&&m>=0?Math.floor(m/60)+' h '+String(m%60).padStart(2,'0'):'—';
  const date=t=>typeof t==='number'&&Number.isFinite(t)?new Date(t).toISOString().slice(0,16).replace('T',' ')+'Z':'—';
  const phases=['Embarquement','Roulage','Décollage','Montée','Croisière','Descente','Approche','Atterrissage','Au parking'];
  const status={available:'Disponible selon réservations',maintenance:'En maintenance',grounded:'Cloué au sol',reserved:'Réservé',retired:'Retiré',unknown:'Non confirmé',conflict:'Présence en cours · conflit'};
  const labels={vol:'Vol',maintenance:'Maintenance',direction:'Action Direction'};
  const pct=n=>typeof n==='number'&&Number.isFinite(n)?Number(n.toFixed(1))+' %':'—';
  const fallback=(s)=>'<p class="muted small">'+esc(s)+'</p>';
  const badge=(s,k='')=>'<span class="ops-badge '+esc(k)+'">'+esc(s)+'</span>';
  const kpi=(title,value,sub)=>'<div class="ops-kpi"><small>'+esc(title)+'</small><b>'+esc(value)+'</b><span>'+esc(sub)+'</span></div>';
  const arr=x=>Array.isArray(x)?x:[];
  let controller=null;
  // Exploitation: un total d'observations connues n'est jamais présenté comme exhaustif.
  const table=(headers,rows)=>'<div class="ops-table-wrap"><table class="ops-board"><thead><tr>'+headers.map(x=>'<th scope="col">'+esc(x)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(row=>'<tr>'+row.map(x=>'<td>'+x+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
  const total=(count,unknown)=>unknown?(count?count+' + ?':'—'):count;
  function summary(data){
    const l=data?.live,f=data?.fleet,d=data?.delays;
    const active=arr(l?.list), fleet=arr(f?.list), available=fleet.filter(x=>x.status==='available').length;
    const inAir=active.filter(x=>x.phase>=3&&x.phase<=6).length,unknown=active.filter(x=>x.phase===null).length;
    const uncertainFleet=fleet.filter(x=>x.status==='unknown'||x.status==='conflict').length;
    const mt=fleet.filter(x=>x.status!=='retired'&&(x.status==='maintenance'||x.status==='grounded'||arr(x.maintenance?.flags).length)).length;
    const mtUnknown=fleet.filter(x=>x.status!=='retired'&&x.maintenance?.unknown).length;
    return kpi('Pilotes en vol',l?.ok?total(inAir,unknown):'—',l?.ok?'Montée à approche · '+active.length+' présences'+(unknown?' · '+unknown+' phase(s) inconnue(s)':''):'Présences non disponibles')+
      kpi('Avions disponibles',f?.ok&&f.bookingsOk?total(available,uncertainFleet):'—',f?.ok?fleet.filter(x=>x.status!=='retired').length+' appareils actifs ou inconnus'+(uncertainFleet?' · '+uncertainFleet+' état(s) non confirmé(s)':''):'Hangar non disponible')+
      kpi('Retards signalés',d?.ok?arr(d.list).length:'—',d?.ok?d.checked+' rapports récents renseignés':'Journal non disponible')+
      kpi('Maintenance virtuelle',f?.ok?total(mt,mtUnknown):'—','Alertes et états enregistrés'+(mtUnknown?' · compteurs incomplets':''));
  }
  function live(data){
    if(!data?.ok)return fallback('Connexion aux présences non confirmée. Aucun nombre de pilotes déduit.');
    const list=arr(data.list);
    if(!list.length)return fallback('Aucune présence récente partagée par un pilote (90 s). Cela ne signifie pas que personne ne vole.'+(data.ignored?' '+data.ignored+' entrée(s) ancienne(s), incomplète(s) ou ambiguë(s) écartée(s).':''));
    return table(['Pilote / vol','Trajet déclaré','Appareil','Phase','Reçu UTC'],list.map(x=>[
      '<b>'+esc(x.pilot)+(x.mine?' · toi':'')+'</b><br><span class="muted small">'+esc(x.callsign||'—')+'</span>',
      '<b>'+esc(x.from||'?')+' → '+esc(x.to||'?')+'</b>',
      esc(x.reg||x.type||'Avion non renseigné'),badge(phases[x.phase]||'Phase inconnue'),esc(date(x.at).slice(11))
    ]))+fallback('Présences volontaires reçues depuis moins de 90 s, phase déclarée par le Tracker.'+(data.ignored?' '+data.ignored+' entrée(s) ancienne(s), incomplète(s) ou ambiguë(s) écartée(s).':''));
  }
  function delays(data){
    if(!data?.ok)return fallback('Journal partagé non confirmé. Retards inconnus.');
    return (arr(data.list).length?table(['Vol / pilote','Trajet','Écart arrivée','Rapport UTC'],arr(data.list).map(x=>[
      '<b>'+esc(x.callsign)+'</b><br><span class="muted small">'+esc(x.pilot||'Pilote')+'</span>',
      esc(x.from)+' → '+esc(x.to),badge('+'+x.delay+' min','high'),esc(date(x.at))
    ])):fallback('Aucun retard > 15 min parmi les rapports récents exploitables.'))+
      fallback('Derniers 8 rapports au maximum · '+(data.checked??0)+' avec ponctualité renseignée. Les retards en cours de vol ne sont pas estimés.');
  }
  function fleet(data){
    if(!data?.ok)return fallback('Hangar partagé non disponible.');
    const rank={conflict:0,grounded:1,maintenance:2,unknown:3,reserved:4,available:5,retired:6};
    const rows=[...arr(data.list)].sort((a,b)=>(rank[a.status]??3)-(rank[b.status]??3)||String(a.reg).localeCompare(String(b.reg)));
    return (!data.bookingsOk?fallback('Réservations non confirmées : aucune disponibilité déduite.'):fallback('Disponibilité selon le dernier état partagé et les réservations. Ce n’est pas une garantie de réservation.'))+
      (rows.length?table(['Immatriculation / type','Position enregistrée','État','Jusqu’à UTC','État partagé UTC','Journal'],rows.map(x=>[
      '<b>'+esc(x.reg)+'</b><br><span class="muted small">'+esc(x.type||'Type inconnu')+'</span>',
      '<b>'+esc(x.location||'Position inconnue')+'</b>',
      badge(status[x.status]||'Non confirmé',x.status==='available'?'ok':['maintenance','grounded','conflict'].includes(x.status)?'high':''),
      x.until?esc(date(x.until)):'—',esc(date(x.stateAt)),'<button class="btn small ghost" type="button" data-ops-history="'+esc(x.reg)+'">Historique</button>'
    ])):fallback('Aucun appareil retourné.'));
  }
  function rotations(data){
    if(!data?.ok)return fallback(data?.reason||'Aucune proposition : données nécessaires indisponibles.');
    const rows=arr(data.list);
    if(!rows.length)return fallback('Aucun avion confirmé disponible et admissible à une rotation (réservations, état et maintenance).');
    const intro=fallback('Propositions uniquement · '+esc(data.source||'Programme non renseigné')+' · dates et heures UTC. Réservation séparée dans Planning du jour. Les horaires réels des pilotes et leurs qualifications ne sont pas présumés.');
    return intro+rows.map(x=>'<article class="ops-rotation"><div class="row between wrap"><b>'+esc(x.reg)+' · '+esc(x.type)+' · '+esc(x.from)+'</b>'+(arr(x.legs).length?badge(x.legs.length+' vol(s) · '+dur(x.blockTotal),'ok'):'')+'</div>'+
      (arr(x.legs).length?x.legs.map(l=>'<div class="ops-leg"><b>'+esc(l.number)+'</b><span>'+esc(l.from)+' → '+esc(l.to)+'</span><small>'+esc(date(l.depEst))+' → '+esc(date(l.arrEst))+' · '+esc(dur(l.blockMin))+'</small></div>').join(''):fallback(x.reason||'Aucune rotation vérifiée.'))+'</article>').join('')+
      (data.limited?fallback('Liste limitée aux 100 premiers appareils admissibles.'):'');
  }
  function maintenance(data){
    if(!data?.ok)return fallback('État maintenance indisponible.');
    const x=arr(data.list).filter(a=>a.status!=='retired');
    if(!x.length)return fallback('Aucun appareil actif dans l’état reçu.');
    return x.map(a=>{const m=a.maintenance||{},flags=arr(m.flags);return '<article class="ops-maint"><div class="row between wrap"><b>'+esc(a.reg)+' · '+esc(a.type||'—')+'</b>'+badge(status[a.status]||'Non confirmé')+'</div>'+
      '<div class="ops-maint-grid"><span>État partagé <b>'+esc(pct(m.condition))+'</b></span><span>Total <b>'+esc(dur(m.minutes))+'</b></span><span>Cycles <b>'+esc(m.cycles??'—')+'</b></span><span>Avant grande visite <b>'+esc(dur(m.remaining))+'</b></span></div>'+
      (flags.length?'<div class="ops-flags">'+flags.map(f=>badge(f.text,f.kind)).join('')+'</div>':fallback(m.unknown?'Données partielles : contrôles non évalués.':'Aucune alerte sur les champs connus.'))+
      (m.unknown&&flags.length?fallback('D’autres compteurs ne sont pas confirmés.'):'')+
      '<button class="btn small ghost" type="button" data-ops-history="'+esc(a.reg)+'">Historique de '+esc(a.reg)+'</button></article>';}).join('')+
      fallback('Simulation uniquement : les heures, cycles et seuils 150 h / 60 % viennent de la flotte virtuelle. Aucune mesure réelle ni ordre de maintenance.');
  }
  function history(data){
    if(!data?.ok)return fallback(data?.error||'Choisis une immatriculation.');
    const list=arr(data.list);
    return '<h3>Historique · '+esc(data.reg)+'</h3>'+
      (list.length?list.map(x=>'<div class="ops-log"><b>'+esc(labels[x.kind]||'?')+(x.callsign?' · '+esc(x.callsign):'')+'</b><span>'+esc(date(x.at))+'</span><span>'+esc(x.dep||'')+(x.to||x.arr?' → '+esc(x.arr):'')+(x.minutes!=null?' · '+esc(dur(x.minutes)):'')+'</span><span>'+esc(pct(x.before))+' → '+esc(pct(x.after))+'</span><small>'+esc(x.note||'')+'</small></div>').join(''):fallback('Aucun événement retourné pour cette immatriculation.'))+
      fallback('Derniers '+data.limit+' événements au maximum, consultés en lecture seule '+(data.at?'à '+date(data.at):'')+'.')+
      (data.more&&data.limit<200?'<button type="button" class="btn small ghost" data-ops-more>Afficher plus</button>':data.more?fallback('D’autres événements anciens existent ; limite de consultation 200.'):'');
  }
  function mount(win){
    const doc=win.document;if(!doc?.getElementById('opsSummary'))return;
    const $=id=>doc.getElementById(id);
    let active=false,busy=false,epoch=0,historyEpoch=0,selected='',limit=50;
    function visible(){return $('tab-operations')?.classList.contains('on')===true;}
    function set(id,html){const e=$(id);if(e)e.innerHTML=html;}
    function draw(d,statusText){
      $('opsMeta').textContent=statusText;
      set('opsSummary',summary(d));set('opsLive',live(d?.live));set('opsDelays',delays(d?.delays));
      set('opsFleet',fleet(d?.fleet));set('opsRotations',rotations(d?.rotations));set('opsMaintenance',maintenance(d?.fleet));
      win.trackerViewport?.schedule?.();
    }
    async function refresh(){
      if(busy||!visible())return;active=true;busy=true;const e=++epoch;
      $('opsRefresh').disabled=true;
      draw(null,'Actualisation des sources…');
      try{
        const r=await win.afv?.operationsGet?.();
        if(e!==epoch||!visible())return;
        if(!r||!Number.isFinite(r.at))draw(null,'Sources non disponibles.');
        else draw(r,'Consulté à '+date(r.at)+' · données partagées/estimations de simulation');
      }catch(err){if(e===epoch&&visible())draw(null,'Connexion indisponible ou accès pilote non confirmé.');}
      finally{if(e===epoch){busy=false;$('opsRefresh').disabled=false;}}
    }
    async function getHistory(reg,n){
      if(!visible()||!/^[A-Z0-9-]{3,10}$/.test(reg))return;
      selected=reg;limit=n;const e=++historyEpoch;
      set('opsHistory',fallback('Chargement de '+reg+'…'));
      $('opsHistory')?.scrollIntoView?.({block:'nearest'});
      try{
        const r=await win.afv?.operationsHistory?.(reg,n);
        if(e!==historyEpoch||selected!==reg||!visible())return;
        set('opsHistory',history(r));
      }catch(err){if(e===historyEpoch&&visible())set('opsHistory',fallback('Historique indisponible.'));}
      win.trackerViewport?.schedule?.();
    }
    function activate(){historyEpoch++;selected='';limit=50;set('opsHistory',fallback('Choisis un avion pour consulter ses événements.'));refresh();}
    function deactivate(){epoch++;historyEpoch++;active=false;busy=false;selected='';$('opsRefresh').disabled=false;}
    $('opsRefresh').addEventListener('click',()=>refresh());
    $('opsHistoryClose').addEventListener('click',()=>{historyEpoch++;selected='';set('opsHistory',fallback('Choisis un avion pour consulter ses événements.'));});
    $('opsGoPlanning').addEventListener('click',()=>doc.querySelector('.nav[data-tab="planning"]')?.click());
    doc.addEventListener('click',e=>{const b=e.target.closest?.('[data-ops-history]');if(b&&visible()){getHistory(b.dataset.opsHistory,50);return;}if(e.target.closest?.('[data-ops-more]')&&selected&&visible())getHistory(selected,Math.min(200,limit*2));});
    const timer=win.setInterval(()=>{if(active&&visible())refresh();},60000);
    controller={activate,deactivate,refresh,timer};
  }
  return {mount,activate:()=>controller?.activate(),deactivate:()=>controller?.deactivate(),summary,live,delays,fleet,rotations,maintenance,history};
});
