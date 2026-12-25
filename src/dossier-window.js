'use strict';
// A single private, disposable flight dossier window. Content comes only from
// the authenticated main-process document; no renderer HTML, preload or scripts.
const {randomUUID}=require('node:crypto');
class DossierWindow {
 constructor({BrowserWindow,Menu,html,isCurrent}){
  this.BrowserWindow=BrowserWindow;this.Menu=Menu;this.html=html;this.isCurrent=isCurrent;this.record=null;
 }
 close(){
  const r=this.record;this.record=null;
  if(!r)return;
  clearInterval(r.timer);
  if(!r.win.isDestroyed())r.win.destroy();
 }
 revalidate(){
  const r=this.record;
  if(!r)return false;
  if(r.win.isDestroyed()||!this.isCurrent(r.preview)){this.close();return false;}
  return true;
 }
 async open(preview){
  if(!preview||preview.document?.kind!=='flight-dossier'||!this.isCurrent(preview))return {ok:false,error:'Dossier ou identité non confirmé.'};
  if(this.revalidate()&&this.record.preview===preview){
   const win=this.record.win;if(!this.record.ready)return {ok:false,error:'Ouverture déjà en cours.'};if(win.isMinimized())win.restore();win.show();return {ok:true,already:true};
  }
  this.close();
  let doc;
  try{doc=this.html(preview.document);}catch(_){return {ok:false,error:'Dossier indisponible.'};}
  if(typeof doc!=='string'||doc.length>250000||!doc.startsWith('<!doctype html>')||!doc.includes('<head>'))return {ok:false,error:'Dossier indisponible.'};
  doc=doc.replace('<head>',`<head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; frame-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none';">`);
  const url='data:text/html;base64,'+Buffer.from(doc,'utf8').toString('base64');
  let r;
  try{
   const win=new this.BrowserWindow({width:720,height:840,minWidth:380,minHeight:320,resizable:true,minimizable:true,maximizable:true,alwaysOnTop:true,show:false,skipTaskbar:false,title:'Dossier de vol · '+preview.document.flight.number,
    webPreferences:{partition:'lat-dossier-'+randomUUID(),sandbox:true,contextIsolation:true,nodeIntegration:false,javascript:false,webSecurity:true,devTools:false,spellcheck:false}});
   r={win,preview,timer:null,ready:false};this.record=r;
   const wc=win.webContents,s=wc.session;
   wc.setWindowOpenHandler(()=>({action:'deny'}));
   for(const event of ['will-navigate','will-frame-navigate','will-redirect','will-attach-webview'])wc.on(event,e=>e.preventDefault());
   s.setPermissionRequestHandler((_w,_permission,answer)=>answer(false));s.setPermissionCheckHandler(()=>false);
   const noDownload=e=>e.preventDefault();s.on('will-download',noDownload);
   s.webRequest.onBeforeRequest({urls:['<all_urls>']},(details,answer)=>answer({cancel:details.url!==url}));
   win.setAlwaysOnTop(true,'screen-saver');
   win.setVisibleOnAllWorkspaces(true,{visibleOnFullScreen:true});
   const menu=this.Menu.buildFromTemplate([{label:'Affichage',submenu:[
    {label:'Toujours au-dessus du simulateur',type:'checkbox',checked:true,click:item=>{if(this.record!==r||!this.revalidate())return;win.setAlwaysOnTop(item.checked,item.checked?'screen-saver':'normal');}},
    {type:'separator'},{role:'zoomIn',label:'Agrandir'},{role:'zoomOut',label:'Réduire'},{role:'resetZoom',label:'Taille normale'},{type:'separator'},{role:'close',label:'Fermer le dossier'}
   ]}]);
   win.setMenu(menu);win.setMenuBarVisibility(true);
   win.on('page-title-updated',e=>e.preventDefault());
   win.on('closed',()=>{clearInterval(r.timer);if(this.record===r)this.record=null;
    // Dispose all isolated session handlers and in-memory web storage on close.
    try{s.webRequest.onBeforeRequest(null);s.removeListener('will-download',noDownload);void s.clearStorageData().catch(()=>{});void s.clearCache().catch(()=>{});}catch(_){}
   });
   r.timer=setInterval(()=>this.revalidate(),1000);r.timer.unref?.();
   await win.loadURL(url);
   if(this.record!==r||!this.revalidate())return {ok:false,error:'Le vol ou le compte a changé.'};
   r.ready=true;win.setTitle('Dossier de vol · '+preview.document.flight.number);win.showInactive();return {ok:true};
  }catch(_){if(r&&this.record===r)this.close();return {ok:false,error:'Impossible de détacher le dossier de vol.'};}
 }
}
module.exports={DossierWindow};
