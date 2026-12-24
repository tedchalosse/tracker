'use strict';
// Navigation and presentation only. All reservations, qualification checks,
// SimBrief, PDF, ACARS and server reads use the existing renderer functions.
/* global S, showTab, serviceModel, showBriefing, trackerViewport */
(() => {
  const id = name => document.getElementById(name);
  const primary = document.querySelector('.lat-primary-nav');
  const search = id('identitySearch'), searchOpen=id('identitySearchOpen'), input=id('navSearch');
  const settingsTabs = new Set(['reglages','sons','avis','maj']);
  const companyTabs = new Set(['hgc','livrees','carriere','vols','succes','missions','stats','chat','operations','company-info']);
  const target = {infos:'infos',service:'planning',calendar:'planning',dispatch:'vol',acars:'vol',company:'hgc',hgc:'hgc',livrees:'livrees',carriere:'carriere',vols:'vols',succes:'succes',missions:'missions',stats:'stats',chat:'chat',operations:'operations','company-info':'infos',reglages:'reglages',sons:'sons',avis:'avis',maj:'maj'};
  let nextMode = '', activeMode = 'infos', epoch = 0, awaitingRoster=false;
  const primaryName = name => companyTabs.has(name)?'company':settingsTabs.has(name)?'reglages':name==='calendar'?'service':name;
  function decorate(name,mode){
    activeMode=mode;if(mode!=='calendar')awaitingRoster=false;
    for(const b of primary.querySelectorAll('button')){
      const on=b.dataset.latOpen===primaryName(mode);
      b.classList.toggle('on',on);
      if(on)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');
    }
    const planning=id('tab-planning');
    if(name==='planning'){
      planning.dataset.identityMode=mode;
      id('identityPlanningKicker').textContent=mode==='calendar'?'ORGANISATION ÉQUIPAGE':'ESPACE ÉQUIPAGE';
      id('identityPlanningTitle').textContent=mode==='calendar'?'Mon calendrier.':'Ma journée.';
      id('identityPlanningSub').textContent=mode==='calendar'?'Disponibilités et services publiés · horaires UTC':'Feuille de service pilote · horaires UTC';
      for(const b of planning.querySelectorAll('.identity-planning-switch button')){
        b.setAttribute('aria-pressed',String(b.dataset.latOpen===mode));
      }
      id('identityCalendarUnavailable').hidden=true;
      if(mode==='service'&&id('crewRoster').open)id('crewRoster').open=false;
    }
    if(name==='vol') {
      const actual=S.flight?'acars':mode;
      activeMode=actual;id('tab-vol').dataset.identityMode=actual;
      id('identityFlightTitle').textContent=actual==='acars'?'Suivi de vol.':'Préparation du vol.';
      id('identityAcarsStandby').hidden=actual!=='acars'||!!S.flight;
      for(const b of primary.querySelectorAll('button')){
        const on=b.dataset.latOpen===actual;b.classList.toggle('on',on);
        if(on)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');
      }
    }
    for(const bar of document.querySelectorAll('.identity-company-nav,.identity-settings-nav'))for(const b of bar.querySelectorAll('button')){
      const on=b.dataset.latOpen===(mode==='company-info'?'company-info':name);b.setAttribute('aria-pressed',String(on));
    }
  }
  window.addEventListener('lat:identity-tab',e=>{
    const name=e.detail?.name;
    if(!name)return;
    const mode=nextMode||(name==='planning'?'service':name==='vol'?(S.flight?'acars':'dispatch'):name);
    nextMode='';decorate(name,mode);
  });
  async function navigate(request) {
    const name=target[request];if(!name)return;
    const token=++epoch;
    nextMode=request;if(request==='calendar')awaitingRoster=true;
    const pane=id('tab-'+name), already=pane?.classList.contains('on');
    if(already&&(request==='calendar'||request==='service'||request==='dispatch'||request==='acars')){
      nextMode='';decorate(name,request);
    }else{
      try{await showTab(name);}catch(_){/* existing screen reports loading failures */}finally{nextMode='';}
    }
    if(token!==epoch||!pane?.classList.contains('on'))return;
    if(request==='calendar'){
      const roster=id('crewRoster');id('identityCalendarUnavailable').hidden=!roster.hidden;
      if(!roster.hidden){roster.open=true;awaitingRoster=false;}
    }
    // Return to the top of the selected working view rather than losing the
    // calendar / service panel below the previous scroll offset.
    const body=[...pane.children].find(el=>el.classList.contains('body')&&!el.hidden);
    if(body)body.scrollTop=0;
    if(request==='company-info')id('infoTitle')?.scrollIntoView({block:'start'});
    trackerViewport.schedule();
  }
  document.addEventListener('click',e=>{
    const b=e.target.closest('[data-lat-open]');
    if(!b||b.disabled)return;
    e.preventDefault();e.stopPropagation();
    if(search.open)search.close();
    void navigate(b.dataset.latOpen);
  },true);
  // Context-specific tools are reached directly from the new top navigation.
  // Existing hidden state IDs are mirrored, not duplicated.
  const tools=[['hgc','Flotte','hangarBadge'],['livrees','Livrées','chipLiv'],['carriere','Dossier pilote · qualifications'],['vols','Carnet de vol'],['succes','Succès','chipAch'],['missions','Missions & rôles','chipMis'],['stats','Statistiques'],['chat','Chat pilotes','chipChat'],['operations','Opérations'],['company-info','Infos · bonus et événements']];
  const settings=[['reglages','Réglages et profil'],['sons','Annonces sonores'],['maj','Mises à jour','updDot'],['avis','Avis et diagnostic']];
  function addTools(tabs,list,cls,label){
    for(const tab of tabs){
      const pane=id('tab-'+tab),body=pane?.querySelector(':scope > .body');if(!body)continue;
      const nav=document.createElement('nav');nav.className=cls;nav.setAttribute('aria-label',label);
      for(const [request,title,badge] of list){
        const b=document.createElement('button');b.type='button';b.dataset.latOpen=request;b.textContent=title;b.setAttribute('aria-pressed',String(tab===request));
        if(badge){const tag=document.createElement('span');tag.className='identity-nav-notice';tag.dataset.latBadge=badge;tag.hidden=true;b.append(tag);}
        nav.append(b);
      }
      body.prepend(nav);
    }
  }
  addTools(companyTabs,tools,'identity-company-nav','Outils de la compagnie');
  addTools(settingsTabs,settings,'identity-settings-nav','Réglages et assistance');
  const searchItems=[
    ['infos','Accueil · Infos du jour','actualité bonus événements météo'],
    ['service','Ma journée','planning équipage feuille pilote'],
    ['calendar','Mon calendrier · 14 jours','planning disponibilités services'],
    ['dispatch','Dispatch · Préparation du vol','SimBrief plan de vol'],
    ['acars','Suivi ACARS','tracker de vol télémétrie'],
    ...tools.map(([r,title])=>[r,title,r==='hgc'?'hangar flotte avions':r==='vols'?'mes vols rapports':r==='carriere'?'ma carrière profil pilote':'']),
    ...settings.map(([r,title])=>[r,title,r==='avis'?'donner mon avis assistance support journal de diagnostic':r==='reglages'?'paramètres voix de Max simulateur profil pilote':'']),
    ['wall','Fond d’écran','apparence personnaliser'],['brief','Briefing de Max','dossier briefing SimBrief']
  ];
  const normalized=x=>String(x||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  function renderSearch(){
    const q=normalized(input.value.trim()), results=id('identitySearchResults');results.replaceChildren();
    for(const [request,title,aliases] of searchItems){
      if(!q||!normalized(title+' '+aliases).includes(q))continue;
      const b=document.createElement('button');b.type='button';b.textContent=title;
      if(request==='wall'||request==='brief'){
        b.disabled=request==='brief'&&!S.plan;
        b.addEventListener('click',()=>{search.close();if(request==='wall'){void navigate('reglages').then(()=>id('btnWall').click());}else if(S.plan){void navigate('dispatch').then(()=>showBriefing(S.plan,false));}});
      }else b.dataset.latOpen=request;
      results.append(b);
    }
    id('identitySearchEmpty').hidden=!q||!!results.children.length;
  }
  function openSearch(){
    if(!search.open)search.showModal();
    renderSearch();input.focus();input.select();
  }
  searchOpen.addEventListener('click',openSearch);
  id('identitySearchClose').addEventListener('click',()=>search.close());
  search.addEventListener('close',()=>{input.value='';renderSearch();searchOpen.focus();});
  input.addEventListener('input',renderSearch);
  input.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();id('identitySearchResults').querySelector('button:not(:disabled)')?.click();}});
  document.addEventListener('keydown',e=>{
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){e.preventDefault();openSearch();}
  });
  function mirrorBadges(){
    for(const tag of document.querySelectorAll('[data-lat-badge]')){
      const source=id(tag.dataset.latBadge);
      if(!source)continue;
      tag.hidden=source.hidden;
      const value=tag.dataset.latBadge==='updDot'?'MAJ':source.textContent;
      if(tag.textContent!==value)tag.textContent=value;
    }
  }
  // Local time, existing profile and simulator state. No external requests.
  function displayIdentity(){
    mirrorBadges();
    const profile=String(S.store?.settings?.pilot||id('pName')?.textContent||'').trim();
    const hour=new Date().getHours();
    const name=profile&&profile!=='Pilote'?profile:'';
    const welcome=name?(hour>=18||hour<5?'Bonsoir, ':'Bonjour, ')+name+'.':'Bienvenue à bord.';
    if(id('homeWelcome').textContent!==welcome)id('homeWelcome').textContent=welcome;
    const clock=new Date().toISOString().slice(11,16)+'Z';if(id('identityClock').textContent!==clock)id('identityClock').textContent=clock;
    const ok=id('simState')?.classList.contains('ok')===true;
    const sim=id('identitySim');sim.classList.toggle('ok',ok);
    const status=ok?'MSFS connecté':'MSFS hors ligne';if(sim.lastElementChild.textContent!==status)sim.lastElementChild.textContent=status;
    if(id('tab-planning')?.classList.contains('on')){
      let reg='';
      try{const m=serviceModel();if(m?.authorized)reg=m.current?.reg||'';}catch(_){}
      const key=({'F-ATRI':'prestige','F-HLAT':'a320','F-HLAU':'777'})[reg]||'fleet';
      if(id('tab-planning').dataset.identityAircraft!==key)id('tab-planning').dataset.identityAircraft=key;
      if(activeMode==='calendar'){
        const roster=id('crewRoster');id('identityCalendarUnavailable').hidden=!roster.hidden||!S.serviceAccess;if(awaitingRoster&&!roster.hidden){roster.open=true;awaitingRoster=false;}
      }
    }
    if(id('tab-vol').classList.contains('on')){if(S.flight&&activeMode!=='acars')decorate('vol','acars');else if(activeMode==='acars')id('identityAcarsStandby').hidden=!!S.flight;}
  }
  displayIdentity();
  setInterval(displayIdentity,1000);
  const first=document.querySelector('.tab.on')?.id.slice(4)||'infos';decorate(first,first==='planning'?'service':first==='vol'?(S.flight?'acars':'dispatch'):first);
})();
