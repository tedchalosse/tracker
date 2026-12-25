'use strict';
// Read only manifest/layout/aircraft metadata of installed simulator packages.
// Community junctions work, but package-relative files must resolve within that
// package. No package is installed, linked, removed or activated here.
const fs=require('node:fs/promises'),p=require('node:path');
const types=new Set(['A319','A320','A321','A359','B738','B38M','B77W']);
const reg=x=>String(x||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
const ident=x=>String(x||'').trim().toUpperCase();
const validFolder=x=>typeof x==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9._ -]{0,150}$/.test(x)&&x!=='.'&&x!=='..';
const product=x=>{x=String(x||'').toLowerCase();return /fenix/.test(x)?'fenix':/inibuilds|ini builds/.test(x)?'inibuilds':/pmdg/.test(x)?'pmdg':/ifly|i-fly/.test(x)?'ifly':null;};
const typeFrom=s=>{
 const a=[...s.matchAll(/^\s*(?:icao_type_designator|atc_model)\s*=\s*"?([A-Z0-9-]+)"?/gmi)].map(m=>ident(m[1]));
 return [...new Set(a.filter(x=>types.has(x)))];
};
const declaredRegs=s=>[...s.matchAll(/^\s*(?:atc_id|atc_registration|registration)\s*=\s*"?(.*?)"?\s*(?:;.*)?$/gmi)].map(m=>reg(m[1])).filter(x=>x.length>=3);
const baseCfg=s=>!/^\s*base_container\s*=\s*"?[^\s";]+/mi.test(s)&&typeFrom(s).length>0;
const dependencyCfg=s=>/^\s*base_container\s*=\s*"?[^\s";]+/mi.test(s);
function report(status,detail){return {status,detail};}
async function inspect({community,officialRoots=[],catalogue=[],flight,now=Date.now,budget=9500}){
 const unknown=()=>({aircraft:report('unknown','Détection locale non concluante.'),livery:report('unknown','Livrée non vérifiée.'),complete:false});
 if(!flight||!types.has(flight.type)||!/^[-A-Z0-9]{3,10}$/.test(flight.reg||'')||!community)return unknown();
 const start=now(),seen=new Set(),pkgs=[],catalogueMatches=catalogue.filter(x=>!x?.perso&&ident(x?.type)===flight.type&&reg(x?.reg)===reg(flight.reg)&&validFolder(x.folder)&&typeof x.id==='string'&&x.id.length<160);
 const providers=[...new Set(catalogueMatches.map(x=>product(x.aircraft+' '+x.requires)).filter(Boolean))];
 let complete=true,communityComplete=true,packages=0,configs=0;
 const within=(a,b)=>{const rel=p.relative(a,b);return rel!==''&&!rel.startsWith('..'+p.sep)&&rel!=='..'&&!p.isAbsolute(rel);};
 const expired=()=>now()-start>budget||packages>=2000||configs>=1200;
 async function read(root,relative,max){
  try{const abs=await fs.realpath(p.join(root,...relative.split('/')));if(!within(root,abs))return null;const st=await fs.stat(abs);if(!st.isFile()||st.size>max)return null;return await fs.readFile(abs,'utf8');}catch(_){return null;}
 }
 async function scanPackage(dir,folder,area){
  if(expired()){complete=false;if(area==='community')communityComplete=false;return;}
  let root;try{root=await fs.realpath(dir);}catch(_){complete=false;if(area==='community')communityComplete=false;return;}
  if(seen.has(root))return;seen.add(root);packages++;
  const cat=catalogueMatches.filter(x=>x.folder.toLowerCase()===folder.toLowerCase());
  const raw=await read(root,'manifest.json',256*1024);if(!raw){if(cat.length){complete=false;if(area==='community')communityComplete=false;}return;}
  let m;try{m=JSON.parse(raw.replace(/^\uFEFF/,''));}catch(_){complete=false;if(area==='community')communityComplete=false;return;}
  if(!cat.length&&!/AIRCRAFT|LIVERY/i.test(m.content_type||'')&&!product([m.title,m.creator,m.manufacturer].join(' ')))return;
  const marker=await read(root,'.livree-lat.json',64*1024);let mark;try{mark=JSON.parse(marker||'null');}catch(_){}
  const l=await read(root,'layout.json',8*1024*1024);let files;
  try{files=JSON.parse(l||'null')?.content?.map(v=>v.path).filter(x=>typeof x==='string')||[];}catch(_){files=[];}
  const candidates=files.filter(x=>/^SimObjects\/Airplanes\/(?:[A-Za-z0-9_ .()-]+\/){1,6}(?:aircraft|livery)\.cfg$/i.test(x)&&!x.split('/').includes('..')).slice(0,100);
  if(!candidates.length){if(area==='community')communityComplete=false;complete=false;}
  let aircraft=false,exactReg=false,dependency=false,declared=false;const evidence=[];
  for(const name of candidates){
   if(expired()){complete=false;if(area==='community')communityComplete=false;break;}configs++;
   const cfg=await read(root,name,512*1024);if(!cfg){complete=false;if(area==='community'&&cat.length)communityComplete=false;continue;}
   if(baseCfg(cfg)&&typeFrom(cfg).includes(flight.type))aircraft=true;
   const regs=declaredRegs(cfg);if(regs.length)declared=true;
   if(regs.includes(reg(flight.reg))&&(typeFrom(cfg).includes(flight.type)||cat.length>0))exactReg=true;
   if(dependencyCfg(cfg))dependency=true;
   evidence.push(name);
  }
  pkgs.push({folder,area,manufacturer:product([m.title,m.creator,m.manufacturer].join(' ')),aircraft,exactReg,dependency,declared,hasCfg:evidence.length>0,cat,mark});
 }
 async function scanRoot(root,area,depth=0){
  if(!root||expired()){complete=false;if(area==='community')communityComplete=false;return;}
  let names;try{names=await fs.readdir(root,{withFileTypes:true});}catch(_){complete=false;if(area==='community')communityComplete=false;return;}
  for(const n of names){
   if(expired()){complete=false;if(area==='community')communityComplete=false;break;}
   if(!n.isDirectory()&&!n.isSymbolicLink())continue;
   if(area==='official'&&depth===0&&['onestore','steam','official2020','official2024'].includes(n.name.toLowerCase())){await scanRoot(p.join(root,n.name),area,1);continue;}
   await scanPackage(p.join(root,n.name),n.name,area);
  }
 }
 await scanRoot(community,'community');
 for(const root of officialRoots)await scanRoot(root,'official');
 const base=pkgs.find(x=>x.aircraft&&(!providers.length||providers.includes(x.manufacturer)));
 const exact=pkgs.find(x=>x.cat.some(c=>x.mark?.id===c.id)&&x.hasCfg&&(x.exactReg||x.dependency&&!x.declared));
 const ambiguous=pkgs.some(x=>x.cat.length&&(!x.mark?.id||x.exactReg||x.declared)||x.exactReg);
 const aircraft=base?report('installed','Avion '+flight.type+' repéré dans '+(base.area==='community'?'Community':'Official')+'.'):report('unknown','Avion non confirmé localement ; contenu Official/streaming ou module non reconnu possible.');
 let livery;
 if(exact)livery=report('installed','Livrée LAT '+flight.reg+' repérée : marque officielle et fichiers de livrée présents.');
 else if(ambiguous)livery=report('unknown','Livrée ou immatriculation repérée, mais identité officielle non confirmée.');
 else if(!catalogueMatches.length)livery=report('unknown','Aucune livrée officielle exacte '+flight.reg+' / '+flight.type+' identifiée au catalogue.');
 else if(communityComplete)livery=report('missing','Livrée LAT '+flight.reg+' non détectée dans Community.');
 else livery=report('unknown','Lecture Community incomplète ; livrée exacte non confirmée.');
 return {aircraft,livery,complete};
}
module.exports={inspect};
