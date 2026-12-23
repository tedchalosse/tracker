'use strict';
// Dashboard local des logiciels LAT. Aucun scan réseau, aucune télémétrie, aucun processus lancé sans geste.
const fs=require('node:fs'),path=require('node:path'),{execFile}=require('node:child_process');
const APPS=Object.freeze({
  atc:Object.freeze({label:'LAT ATC',exe:'ATC.exe',name:'atc-lat',main:'src/main.js'}),
  copilote:Object.freeze({label:'LAT Copilote',exe:'Copilote Fenix.exe',name:'copilote-fenix',main:'main.js'}),
  remous:Object.freeze({label:'LAT Remous',exe:'Remous.exe',name:'remous',main:'src/main.js'}),
  charts:Object.freeze({label:'LAT Charts',exe:'LAT Charts.exe',name:'lat-charts',main:'main.js'})
});
const keyOk=k=>typeof k==='string'&&Object.prototype.hasOwnProperty.call(APPS,k);
const localWinPath=p=>typeof p==='string'&&p.length<1024&&/^[A-Za-z]:\\[^\x00-\x1f]*$/.test(p)&&!p.includes('..\\')&&!p.includes('/');
function verify(key,exe,io=fs){
  if(!keyOk(key)||!localWinPath(exe))return null;
  const def=APPS[key];
  if(path.win32.basename(exe).toLowerCase()!==def.exe.toLowerCase())return null;
  try{
    if(!io.statSync(exe).isFile())return null;
    const fd=io.openSync(exe,'r'),magic=Buffer.alloc(2);let n=0;
    try{n=io.readSync(fd,magic,0,2,0);}finally{io.closeSync(fd);}
    if(n!==2||magic.toString('ascii')!=='MZ')return null;
    const root=path.win32.dirname(exe);
    for(const dir of ['app.asar','app']){
      const pkgPath=path.win32.join(root,'resources',dir,'package.json');
      try{
        const st=io.statSync(pkgPath);if(!st.isFile()||st.size>65536)continue;
        const p=JSON.parse(io.readFileSync(pkgPath,'utf8'));
        if(p.name===def.name&&String(p.main).replaceAll('\\','/')===def.main&&typeof p.version==='string'&&/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]{1,60})?$/.test(p.version))return {version:p.version};
      }catch{}
    }
  }catch{}
  return null;
}
function normalizeProcesses(raw){
  if(!Array.isArray(raw)||raw.length>200)throw new Error('Données processus non valides');
  return raw.slice(0,200).filter(x=>x&&typeof x.Name==='string'&&Object.values(APPS).some(a=>a.exe.toLowerCase()===x.Name.toLowerCase())).map(x=>({name:x.Name.toLowerCase(),exe:typeof x.ExecutablePath==='string'?x.ExecutablePath:null}));
}
function queryWindows({platform=process.platform,exec=execFile,env=process.env}={}){
  if(platform!=='win32')return Promise.reject(new Error('Windows requis'));
  const root=env.SystemRoot;
  if(!localWinPath(root))return Promise.reject(new Error('Windows indisponible'));
  const exe=path.win32.join(root,'System32','WindowsPowerShell','v1.0','powershell.exe');
  const filter=Object.values(APPS).map(a=>"Name='"+a.exe+"'").join(' OR ');
  const command="[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false);$ErrorActionPreference='Stop';$sid=[System.Diagnostics.Process]::GetCurrentProcess().SessionId;$f=\"SessionId=$sid AND ("+filter+")\";$p=@(Get-CimInstance -ClassName Win32_Process -Filter $f | Select-Object Name,ExecutablePath);ConvertTo-Json -InputObject $p -Compress";
  return new Promise((resolve,reject)=>exec(exe,['-NoProfile','-NonInteractive','-Command',command],{windowsHide:true,encoding:'utf8',timeout:8500,maxBuffer:256*1024},(err,out)=>{if(err)return reject(err);try{resolve(normalizeProcesses(JSON.parse(out.replace(/^\uFEFF/,''))));}catch(e){reject(e);}}));
}
function snapshot(paths={},processes=null,io=fs,now=Date.now()){
  const queried=Array.isArray(processes);
  return {checkedAt:now,queryOk:queried,apps:Object.entries(APPS).map(([id,a])=>{
    const chosen=typeof paths[id]==='string',configured=chosen?verify(id,paths[id],io):null;
    const candidates=queried?processes.filter(p=>p.name===a.exe.toLowerCase()):[];
    const valid=candidates.map(p=>verify(id,p.exe,io)).find(Boolean);
    const status=valid?'running':!queried||candidates.length?'unknown':'not-detected';
    return {id,label:a.label,status,observedVersion:valid?.version||null,chosen,configuredVersion:configured?.version||null,canLaunch:!!configured&&status==='not-detected'};
  })};
}
async function inspect(paths,opts={}){
  let processes=null;try{processes=await (opts.query||queryWindows)();}catch{}
  return snapshot(paths,processes,opts.io||fs,opts.now?.()??Date.now());
}
async function launchSelected(paths,key,opts={}){
  if(!keyOk(key)||typeof opts.open!=='function'||typeof opts.authorized!=='function'||!opts.authorized())return {ok:false,reason:'Lancement non autorisé.'};
  const io=opts.io||fs,exe=paths[key];
  if(!verify(key,exe,io))return {ok:false,reason:'Chemin non confirmé. Choisis de nouveau le logiciel installé.'};
  const state=await inspect(paths,opts);
  const a=state.apps.find(x=>x.id===key);
  if(!opts.authorized())return {ok:false,reason:'Contexte changé. Vérifie le logiciel.'};
  if(a.status==='running')return {ok:false,reason:'Ce logiciel est déjà détecté en cours d’exécution.',state};
  if(!a.canLaunch||!verify(key,exe,io))return {ok:false,reason:'État ou installation non confirmé : lancement suspendu.',state};
  try{const error=await opts.open(exe);return error?{ok:false,reason:'Windows n’a pas pu lancer le logiciel.',state}:{ok:true,reason:'Demande de lancement envoyée. Vérifie après le démarrage.',state};}
  catch{return {ok:false,reason:'Windows n’a pas pu lancer le logiciel.',state};}
}
module.exports={APPS,keyOk,localWinPath,verify,normalizeProcesses,queryWindows,snapshot,inspect,launchSelected};
