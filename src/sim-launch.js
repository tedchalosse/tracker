'use strict';
// Local Windows launcher: only fixed MSFS 2024 identifiers; no renderer args,
// URLs, command lines or paths accepted. No ACARS operations.
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process');
const STEAM='2537590',STORE='Microsoft.Limitless_8wekyb3d8bbwe!App';
function create({platform=process.platform,env=process.env,files=fs,child=cp,shell,sim,now=Date.now}={}){
 const root=env.SystemRoot||env.WINDIR||'C:\\Windows',win=(...x)=>path.win32.join(root,...x);
 const run=(exe,args,timeout=5000)=>child.execFileSync(exe,args,{encoding:'utf8',windowsHide:true,timeout});
 function running(){
  if(sim?.connected)return true;
  try{
   const output=run(win('System32','tasklist.exe'),['/FO','CSV','/NH']);
   return /"(?:FlightSimulator2024|FlightSimulator)\.exe"/i.test(output);
  }catch(_){return null;}
 }
 function installations(){
  const found=[];
  try{
   const out=run(win('System32','WindowsPowerShell','v1.0','powershell.exe'),['-NoProfile','-NonInteractive','-Command','(Get-StartApps | Where-Object { $_.AppID -eq "'+STORE+'" }).AppID']);
   if(out.split(/\r?\n/).some(x=>x.trim()===STORE))found.push('store');
  }catch(_){}
  try{
   let steam='C:\\Program Files (x86)\\Steam';
   try{const r=run(win('System32','reg.exe'),['query','HKCU\\Software\\Valve\\Steam','/v','SteamPath'],3000),m=/SteamPath\s+REG_SZ\s+(.+)/.exec(r);if(m)steam=m[1].trim().replace(/\//g,'\\');}catch(_){}
   const libs=[steam];
   try{const vdf=files.readFileSync(path.win32.join(steam,'steamapps','libraryfolders.vdf'),'utf8');for(const m of vdf.matchAll(/"path"\s+"([^"]+)"/g))libs.push(m[1].replace(/\\\\/g,'\\'));}catch(_){}
   if(libs.some(l=>files.existsSync(path.win32.join(l,'steamapps','appmanifest_'+STEAM+'.acf'))))found.push('steam');
  }catch(_){}
  return found;
 }
 let pending=false,last=-Infinity;
 async function launch(pref,still=()=>true){
  if(!still())return {ok:false,error:'Le service a changé.'};
  if(platform!=='win32')return {ok:false,error:'Ce lancement est réservé à Windows.'};
  if(pending||now()-last<120000)return {ok:false,inProgress:true};
  pending=true;
  try{
   const state=running();
   if(state===true)return {ok:false,already:true};
   if(state===null)return {ok:false,error:'Impossible de vérifier si MSFS est déjà ouvert. Lance-le manuellement.'};
   const found=installations(),via=found.includes(pref)?pref:found.includes('steam')?'steam':found.includes('store')?'store':null;
   if(!via)return {ok:false,error:'Microsoft Flight Simulator 2024 non détecté. Lance-le depuis Steam ou Xbox.'};
   if(!still())return {ok:false,error:'Le service a changé.'};
   const status=running();if(status===true)return {ok:false,already:true};if(status===null)return {ok:false,error:'Impossible de vérifier le simulateur.'};
   if(via==='steam')await shell.openExternal('steam://rungameid/'+STEAM);
   else await new Promise((resolve,reject)=>{
    const p=child.spawn(win('explorer.exe'),['shell:AppsFolder\\'+STORE],{detached:true,stdio:'ignore',windowsHide:true});
    p.once('error',reject);p.once('spawn',()=>{p.unref();resolve();});
   });
   last=now();return {ok:true,via};
  }catch(_){return {ok:false,error:'Le lancement de MSFS a échoué. Ouvre Steam ou Xbox manuellement.'};}
  finally{pending=false;}
 }
 return {launch,running,installations};
}
module.exports={create,STEAM,STORE};
