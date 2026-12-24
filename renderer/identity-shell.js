'use strict';
// Navigation and presentation only. All reservations, qualification checks,
// SimBrief, PDF, ACARS and server reads use the existing renderer functions.
/* global S, showTab, serviceModel, setMini, trackerViewport */
(() => {
  const id = name => document.getElementById(name);
  const primary = document.querySelector('.lat-primary-nav');
  const menu = id('identityMenu'), shade = id('identityDrawerShade');
  const companyTabs = new Set(['hgc','livrees','carriere','vols','succes','missions','stats','chat','operations','company-info']);
  const target = {infos:'infos',service:'planning',calendar:'planning',dispatch:'vol',acars:'vol',company:'hgc',hgc:'hgc',livrees:'livrees',carriere:'carriere',vols:'vols',succes:'succes',missions:'missions',stats:'stats',chat:'chat',operations:'operations','company-info':'infos'};
  let nextMode = '', activeMode = 'infos', epoch = 0, awaitingRoster=false;
  function showMenu(open, focus=false) {
    document.body.classList.toggle('lat-menu-open',open);
    menu.setAttribute('aria-expanded',String(open));
    shade.hidden=!open;
    if(open&&focus){
      if(id('side').classList.contains('mini')) setMini(false);
      id('navSearch').focus();
    }
  }
  menu.addEventListener('click',()=>showMenu(!document.body.classList.contains('lat-menu-open'),true));
  shade.addEventListener('click',()=>{showMenu(false);menu.focus();});
  document.addEventListener('keydown',e=>{
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k')showMenu(true,true);
    if(e.key==='Escape'&&document.body.classList.contains('lat-menu-open')){showMenu(false);menu.focus();}
  });
  const primaryName = name => companyTabs.has(name)?'company':name==='calendar'?'service':name;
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
    for(const bar of document.querySelectorAll('.identity-company-nav'))for(const b of bar.querySelectorAll('button')){
      const on=b.dataset.latOpen===name;b.setAttribute('aria-pressed',String(on));
    }
  }
  window.addEventListener('lat:identity-tab',e=>{
    const name=e.detail?.name;
    if(!name)return;
    const mode=nextMode||(name==='planning'?'service':name==='vol'?(S.flight?'acars':'dispatch'):name);
    nextMode='';decorate(name,mode);showMenu(false);
  });
  async function navigate(request) {
    const name=target[request];if(!name)return;
    const token=++epoch;
    nextMode=request;if(request==='calendar')awaitingRoster=true;
    const pane=id('tab-'+name), already=pane?.classList.contains('on');
    if(already&&(request==='calendar'||request==='service'||request==='dispatch'||request==='acars')){
      nextMode='';decorate(name,request);showMenu(false);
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
    void navigate(b.dataset.latOpen);
  },true);
  // Keep the familiar pilot and company functions discoverable, including
  // reports, mission roles, liveries, chat and statistics.
  const tools=[['hgc','Flotte'],['livrees','Livrées'],['carriere','Dossier pilote · qualifications'],['vols','Carnet de vol'],['succes','Succès'],['missions','Missions & rôles'],['stats','Statistiques'],['chat','Chat pilotes'],['operations','Opérations'],['company-info','Infos · bonus et événements']];
  for(const tab of companyTabs){
    const pane=id('tab-'+tab),body=pane?.querySelector(':scope > .body');if(!body)continue;
    const nav=document.createElement('nav');nav.className='identity-company-nav';nav.setAttribute('aria-label','Outils de la compagnie');
    for(const [request,label] of tools){const b=document.createElement('button');b.type='button';b.dataset.latOpen=request;b.textContent=label;b.setAttribute('aria-pressed',String(tab===request));nav.append(b);}
    body.prepend(nav);
  }
  // Local time, existing profile and simulator state. No external requests.
  function displayIdentity(){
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
