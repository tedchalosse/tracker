'use strict';
// Accueil only: expand the existing map, expose all real layers, read the
// existing Direction/alerts/events. No new server calls or data sources.
(() => {
  const id=x=>document.getElementById(x);
  const news=id('homeNewsDialog'), card=id('liveCard'), toggle=id('liveMapToggle');
  if(!news||!card||!toggle)return;
  const syncNews=()=>{
    for(const [a,b] of [['infoTitle','homeNewsMessageTitle'],['infoText','homeNewsMessageText'],['infoAuthor','homeNewsMessageAuthor'],['homeInfoSource','homeNewsMessageSource']])id(b).textContent=id(a).textContent;
    id('homeNewsEmpty').hidden=!id('homeNotices').hidden;
  };
  const openNews=()=>{syncNews();if(!news.open)news.showModal();};
  id('homeDirectionRead').addEventListener('click',openNews);
  id('homeNoticeOpen').addEventListener('click',openNews);
  id('homeNewsClose').addEventListener('click',()=>news.close());
  const observer=new MutationObserver(()=>{if(news.open)syncNews();});
  for(const name of ['infoTitle','infoText','infoAuthor','homeInfoSource','homeNotices'])observer.observe(id(name),{childList:true,subtree:true,characterData:true,attributes:true,attributeFilter:['hidden']});
  const zoom=f=>{
    if(!Array.isArray(liveVB)||liveVB.length!==4)return;
    const [x,y,w,h]=liveVB,ww=Math.max(.03,Math.min(Math.max(360,w),w*f)),hh=h*ww/w;
    setLiveView([x+(w-ww)/2,y+(h-hh)/2,ww,hh]);
  };
  id('homeZoomIn').addEventListener('click',()=>zoom(.8));
  id('homeZoomOut').addEventListener('click',()=>zoom(1.25));
  id('homeMapCenter').addEventListener('click',()=>setLiveView(VIEWS.atlantique.slice()));
  id('liveMap').addEventListener('click',e=>{if(e.target.closest('[data-livesel]')&&!card.classList.contains('map-expanded'))toggle.click();});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&card.classList.contains('map-expanded')&&!news.open)toggle.click();});
  document.addEventListener('click',e=>{if(!e.target.closest('#homeMapOptions'))id('homeMapOptions').open=false;});
  window.addEventListener('lat:identity-tab',e=>{if(e.detail?.name!=='infos'){if(news.open)news.close();if(card.classList.contains('map-expanded'))toggle.click();}});
  // Details are available on hover even if the single-screen card truncates one line.
  const metrics=['homeAirborneNote','homeLoggedNote','homeAvailableNote','homeAssignedNote'];
  const notesObserver=new MutationObserver(()=>{for(const name of metrics){const e=id(name);e.parentElement.title=e.textContent;}});
  for(const name of metrics)notesObserver.observe(id(name),{childList:true,subtree:true,characterData:true});
})();
