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
  let controller=null, directionAccess=false;
  function summary(data){
    const l=data?.live,f=data?.fleet,d=data?.delays;
    const active=arr(l?.list), fleet=arr(f?.list), available=fleet.filter(x=>x.status==='available').length;
    const inAir=active.filter(x=>x.phase>=3&&x.phase<=6).length;
    const unknown=active.filter(x=>x.phase===null).length;
    return kpi('Pilotes en vol',l?.ok?inAir:'—',l?.ok?'Montée à approche · '+active.length+' présences'+(unknown?' · '+unknown+' phase(s) inconnue(s)':''):'Présences non disponibles')+
      kpi('Avions disponibles',f?.ok&&f.bookingsOk?available:'—',f?.ok?fleet.filter(x=>x.status!=='retired').length+' avions actifs ou état inconnu':'Hangar non disponible')+
      kpi('Retards signalés',d?.ok?arr(d.list).length:'—',d?.ok?d.checked+' rapports récents avec données':'Journal non disponible')+
      kpi('Maintenance virtuelle',f?.ok?fleet.filter(x=>x.status!=='retired'&&(x.status==='maintenance'||x.status==='grounded'||arr(x.maintenance?.flags).length)).length:'—','Alertes et états enregistrés');
  }
  function live(data){
    if(!data?.ok)return fallback('Connexion aux présences non confirmée. Aucun nombre de pilotes déduit.');
    const list=arr(data.list);
    if(!list.length)return fallback('Aucune présence récente partagée par un pilote (90 s). Cela ne signifie pas que personne ne vole.'+(data.ignored?' '+data.ignored+' entrée(s) ancienne(s), incomplète(s) ou ambiguë(s) écartée(s).':''));
    const out=list.map(x=>'<div class="ops-line"><b>'+esc(x.pilot)+(x.mine?' · toi':'')+'</b><span>'+esc(x.callsign||'—')+' · '+esc(x.from||'?')+' → '+esc(x.to||'?')+'</span><span>'+esc(x.reg||x.type||'Avion non renseigné')+'</span>'+badge(phases[x.phase]||'Phase inconnue')+'<small>'+esc(date(x.at).slice(11))+'</small></div>').join('');
    return out+fallback('Présences volontaires reçues depuis moins de 90 s, phase déclarée par le Tracker.'+(data.ignored?' '+data.ignored+' entrée(s) ancienne(s), incomplète(s) ou ambiguë(s) écartée(s).':''));
  }
  function delays(data){
    if(!data?.ok)return fallback('Journal partagé non confirmé. Retards inconnus.');
    return (arr(data.list).length?arr(data.list).map(x=>'<div class="ops-line"><b>'+esc(x.callsign)+'</b><span>'+esc(x.from)+' → '+esc(x.to)+'</span><span>'+esc(x.pilot||'Pilote')+'</span>'+badge('+'+x.delay+' min','high')+'<small>'+esc(date(x.at))+'</small></div>').join(''):fallback('Aucun retard > 15 min parmi les rapports récents exploitables.'))+
      fallback('Derniers 8 rapports au maximum · '+(data.checked??0)+' avec ponctualité renseignée. Les retards en cours de vol ne sont pas estimés.');
  }
  function fleet(data){
    if(!data?.ok)return fallback('Hangar partagé non disponible.');
    return (!data.bookingsOk?fallback('Réservations non confirmées : aucune disponibilité déduite.'):fallback('Disponibilité selon le dernier état partagé et les réservations. Ce n’est pas une garantie de réservation.'))+
      arr(data.list).map(x=>'<div class="ops-line"><b>'+esc(x.reg)+'</b><span>'+esc(x.type||'Type inconnu')+' · '+esc(x.location||'Position inconnue')+'</span>'+badge(status[x.status]||'Non confirmé',x.status==='available'?'ok':['maintenance','grounded','conflict'].includes(x.status)?'high':'')+
      (x.until?'<small>Jusqu’à '+esc(date(x.until))+'</small>':'')+'<small>État partagé '+esc(date(x.stateAt))+'</small><button class="btn small ghost" type="button" data-ops-history="'+esc(x.reg)+'">Historique</button></div>').join('');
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
  // Bilan du jour (UTC), données partagées déjà exposées par les statistiques et les opérations.
  // Les rapports locaux ne complètent jamais le journal partagé. Aucun déroutement
  // n'est déduit des champs départ/arrivée qui décrivent le vol déclaré.
  function directionDaily(data,stats,now=Date.now()){
    const validNow=Number.isFinite(now)&&now>0,day=validNow?new Date(now).toISOString().slice(0,10):'';
    const generated=typeof stats?.generated_at==='number'?stats.generated_at:
      typeof stats?.generated_at==='string'&&/^\d{4}-\d\d-\d\dT/.test(stats.generated_at)?Date.parse(stats.generated_at):NaN;
    const validStats=validNow&&Number.isFinite(generated)&&generated>0&&generated<=now+15000&&new Date(generated).toISOString().slice(0,10)===day;
    const dayRows=validStats?arr(stats.days).filter(x=>x?.d===day):[];
    const total=dayRows.length===1&&Number.isSafeInteger(dayRows[0].flights)&&dayRows[0].flights>=0?dayRows[0].flights:null;
    const unique=new Map(),conflicts=new Set();
    if(validStats)for(const x of arr(stats.recent)){
      const at=typeof x?.flown_at==='string'&&/^\d{4}-\d\d-\d\dT/.test(x.flown_at)?Date.parse(x.flown_at):NaN;
      const code=typeof x?.flight_number==='string'?x.flight_number.trim().toUpperCase():'';
      const dep=typeof x?.dep==='string'?x.dep.trim().toUpperCase():'',to=typeof x?.arr==='string'?x.arr.trim().toUpperCase():'';
      const pilot=typeof x?.pseudo==='string'?x.pseudo.trim():'';
      if(!Number.isFinite(at)||at<0||at>now+15000||new Date(at).toISOString().slice(0,10)!==day||!code||!pilot||!/^[A-Z0-9]{4}$/.test(dep)||!/^[A-Z0-9]{4}$/.test(to))continue;
      // Sans identifiant dans les statistiques publiques, écarter les copies ou les contradictions.
      const key=JSON.stringify([pilot,code,dep,to,at]),validRate=typeof x.on_time==='boolean'&&Number.isFinite(x.delay_min)&&x.delay_min>=-720&&x.delay_min<=1440&&x.on_time===(x.delay_min<=15);
      const rate=validRate?{onTime:x.on_time,delay:x.delay_min}:null;
      if(unique.has(key)&&JSON.stringify(unique.get(key))!==JSON.stringify(rate))conflicts.add(key);
      else unique.set(key,rate);
    }
    const sample=[...unique.entries()].filter(([k])=>!conflicts.has(k)).map(([,v])=>v);
    const incoherent=total!==null&&sample.length>total;
    const rated=validStats&&!incoherent?sample.filter(x=>x!==null):[];
    const onTime=rated.filter(x=>x.onTime===true).length;
    const pctText=rated.length?Math.round(onTime/rated.length*100)+' %':'—';
    const sampleLabel=!validStats?'Statistiques du jour indisponibles.':incoherent?'Échantillon incohérent avec le total : ponctualité non exploitable.':
      sample.length?(rated.length?onTime+'/'+rated.length+' à l’heure · ':'')+rated.length+' rapport(s) coté(s) sur '+sample.length+' rapport(s) récent(s) identifiables'+(total===null?' ; total quotidien inconnu.': ' · '+sample.length+'/'+total+' du journal du jour.'): 'Aucun rapport récent exploitable pour la ponctualité.';
    const f=data?.fleet, fleetAt=data?.at;
    const current=f?.ok===true&&Number.isFinite(fleetAt)&&fleetAt>0&&fleetAt<=now+15000&&now-fleetAt<=180000;
    const known=current?arr(f.list):[],ground=known.filter(x=>x.status==='maintenance'||x.status==='grounded');
    const uncertain=known.filter(x=>x.status==='unknown'||x.status==='conflict').length;
    const partial=!current||f.bookingsOk!==true||uncertain>0;
    const imm=current?(partial?(ground.length?'≥ '+ground.length:'—'):String(ground.length)):'—';
    const immLabel=current?(partial?'État partiel · immobilisations confirmées uniquement.':'État partagé à '+date(fleetAt)+'.'):'État flotte indisponible ou ancien.';
    return '<div class="ops-kpis ops-direction-grid">'+
      kpi('Vols terminés inscrits',total===null?'—':total,'Journal partagé · '+(validStats?date(generated):'date inconnue'))+
      kpi('Ponctualité',pctText,sampleLabel)+
      kpi('Appareils immobilisés',imm,immLabel)+
      kpi('Déroutements','—','Aéroport réellement atteint non vérifié')+'</div>'+
      (ground.length?'<p class="muted small">Immobilisations enregistrées : '+ground.map(x=>esc(x.reg)+' ('+esc(status[x.status])+')').join(' · ')+'</p>':'')+
      '<p class="muted small">Bilan UTC du '+esc(day||'jour inconnu')+' : comptage des rapports terminés inscrits au journal commun, pas des vols programmés ni des présences en cours. Les rapports locaux et en attente de partage ne sont pas ajoutés. Le taux de ponctualité porte uniquement sur les rapports récents cotés ; aucun aéroport réel de déroutement n’est déduit. Les immobilisations indiquent le dernier état partagé actuel, pas un cumul journalier.</p>';
  }
  function mount(win){
    const doc=win.document;if(!doc?.getElementById('opsSummary'))return;
    const $=id=>doc.getElementById(id);
    let active=false,busy=false,epoch=0,historyEpoch=0,selected='',limit=50;
    let directionStats=null,directionAt=null,directionEpoch=0,directionBusy=false,lastOps=null;
    function visible(){return $('tab-operations')?.classList.contains('on')===true;}
    function set(id,html){const e=$(id);if(e)e.innerHTML=html;}
    function directionDraw(){
      const p=$('opsDirection'), output=$('opsDirectionReport'), b=$('opsDirectionRefresh');if(!p||!output||!b)return;
      p.hidden=!directionAccess;if(!directionAccess){output.innerHTML='';return;}
      b.disabled=directionBusy;
      const msg=directionBusy?'Actualisation du journal partagé…':directionAt?'Consultation du journal à '+date(directionAt):'Clique sur Actualiser le bilan pour consulter les statistiques du jour.';
      const caption=$('opsDirectionSource');if(caption)caption.textContent=msg;
      output.innerHTML=directionDaily(lastOps,directionStats);
    }
    function setDirectionAccess(allowed){
      directionAccess=allowed===true;if(!directionAccess){directionEpoch++;directionStats=null;directionAt=null;directionBusy=false;}
      directionDraw();
    }
    async function refreshDirection(){
      if(!directionAccess||directionBusy||!visible())return;
      const token=++directionEpoch;let roleVerified=false;directionBusy=true;directionStats=null;directionAt=null;directionDraw();
      try{
        const allowed=await win.afv?.isAdmin?.();
        if(token!==directionEpoch||!visible())return;
        if(allowed!==true){setDirectionAccess(false);return;}
        roleVerified=true;
        const r=await win.afv?.getStats?.();
        if(token!==directionEpoch||!visible()||!directionAccess)return;
        roleVerified=false;
        if(await win.afv?.isAdmin?.()!==true){if(token===directionEpoch)setDirectionAccess(false);return;}
        if(token!==directionEpoch||!visible()||!directionAccess)return;
        roleVerified=true;directionAt=Date.now();directionStats=r?.ok?r.stats:null;
      }catch(e){if(token===directionEpoch&&visible()){if(!roleVerified)setDirectionAccess(false);else directionAt=Date.now();}}
      finally{if(token===directionEpoch){directionBusy=false;directionDraw();win.trackerViewport?.schedule?.();}}
    }
    function draw(d,statusText){
      lastOps=d;directionDraw();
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
    function activate(){historyEpoch++;selected='';limit=50;set('opsHistory',fallback('Choisis un avion pour consulter ses événements.'));directionDraw();refresh();}
    function deactivate(){epoch++;historyEpoch++;directionEpoch++;directionBusy=false;directionStats=null;directionAt=null;lastOps=null;directionDraw();active=false;busy=false;selected='';$('opsRefresh').disabled=false;}
    $('opsRefresh').addEventListener('click',()=>refresh());
    $('opsDirectionRefresh')?.addEventListener('click',()=>refreshDirection());
    $('opsHistoryClose').addEventListener('click',()=>{historyEpoch++;selected='';set('opsHistory',fallback('Choisis un avion pour consulter ses événements.'));});
    $('opsGoPlanning').addEventListener('click',()=>doc.querySelector('.nav[data-tab="planning"]')?.click());
    doc.addEventListener('click',e=>{const b=e.target.closest?.('[data-ops-history]');if(b&&visible()){getHistory(b.dataset.opsHistory,50);return;}if(e.target.closest?.('[data-ops-more]')&&selected&&visible())getHistory(selected,Math.min(200,limit*2));});
    const timer=win.setInterval(()=>{if(active&&visible())refresh();},60000);
    controller={activate,deactivate,refresh,timer,setDirectionAccess};directionDraw();
  }
  return {mount,activate:()=>controller?.activate(),deactivate:()=>controller?.deactivate(),setDirectionAccess:a=>{directionAccess=a===true;controller?.setDirectionAccess(a);},summary,live,delays,fleet,rotations,maintenance,history,directionDaily};
});
