'use strict';
(()=>{
  const grid=document.getElementById('suiteGrid'),status=document.getElementById('suiteStatus'),refresh=document.getElementById('suiteRefresh');if(!grid||!status||!refresh)return;
  const apps=[['atc','LAT ATC','Contrôle aérien'],['copilote','LAT Copilote','Assistant cockpit'],['remous','LAT Remous','Turbulences'],['charts','LAT Charts','Cartes et préparation']];
  let state=null,busy=false,message='',ageTimer=null;
  const el=(tag,cls,text)=>{const x=document.createElement(tag);if(cls)x.className=cls;if(text!=null)x.textContent=text;return x;};
  const action=(id,key,text,disabled=false)=>{const b=el('button','btn small ghost',text);b.type='button';b.dataset.suiteAction=key;b.dataset.suiteId=id;b.disabled=disabled||busy;return b;};
  const fmtTime=t=>Number.isFinite(t)?new Date(t).toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit',second:'2-digit'}):'—';
  function draw(){
    refresh.disabled=busy;
    const stale=!!state&&(!Number.isFinite(state.checkedAt)||Date.now()-state.checkedAt>=90000||Date.now()<state.checkedAt);
    status.textContent=busy?'Vérification locale en cours…':[message,state?'Dernière observation : '+fmtTime(state.checkedAt)+(state.queryOk?(stale?' · ancienne, à actualiser':' · vérification manuelle'):' · interrogation Windows indisponible'):'Aucune observation locale.'].filter(Boolean).join(' · ');
    grid.replaceChildren();
    for(const [id,label,desc] of apps){
      const o=state?.apps?.find(x=>x.id===id),card=el('article','suite-app');card.dataset.suiteApp=id;
      const title=el('div','suite-head');title.append(el('div','suite-icon',id==='atc'?'ATC':id==='copilote'?'CP':id==='remous'?'R':'CH'),el('h3','',label));card.append(title,el('p','muted small',desc));
      const observed=stale&&o?.status==='running'?'Détecté lors de la dernière lecture':stale&&o?.status==='not-detected'?'Non détecté lors de la dernière lecture':o?.status==='running'?'Processus détecté':o?.status==='not-detected'?'Processus non détecté':'État non vérifié';
      const badge=el('span','suite-state',observed);badge.dataset.state=stale?'unknown':o?.status||'unknown';card.append(badge);
      card.append(el('p','suite-version',o?.observedVersion?'Version observée : '+o.observedVersion:o?.configuredVersion?'Installation associée : '+o.configuredVersion:o?.chosen?'Association non vérifiée':'Installation non confirmée'));
      const row=el('div','row wrap suite-actions');row.append(action(id,'choose',o?.chosen?'Changer l’emplacement':'Associer le .exe'),action(id,'launch','Lancer',!o?.canLaunch||stale));
      if(o?.chosen)row.append(action(id,'forget','Dissocier'));card.append(row);grid.append(card);
    }
  }
  async function run(method,id){
    if(busy)return;busy=true;message='';draw();
    try{
      const api=window.afv?.[method];if(typeof api!=='function')throw new Error('incompatible');
      const r=await api(id);if(r?.state&&Array.isArray(r.state.apps))state=r.state;
      message=r?.reason||(!r?.ok?'Vérification indisponible.':'');
      if(method==='suiteLaunch'&&r?.ok&&state){state={...state,apps:state.apps.map(a=>a.id===id?{...a,status:'unknown',canLaunch:false,observedVersion:null}:a)};}
    }catch{message='Vérification locale indisponible.';state=null;}
    finally{busy=false;draw();clearTimeout(ageTimer);if(state&&Number.isFinite(state.checkedAt)){const delay=Math.max(0,90001-(Date.now()-state.checkedAt));ageTimer=setTimeout(draw,delay);}}
  }
  refresh.addEventListener('click',()=>run('suiteStatus'));
  grid.addEventListener('click',e=>{const b=e.target.closest('button[data-suite-action]');if(!b||b.disabled)return;const method={choose:'suiteChoose',launch:'suiteLaunch',forget:'suiteForget'}[b.dataset.suiteAction];if(method)run(method,b.dataset.suiteId);});
  draw();
})();
