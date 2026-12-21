'use strict';
// Planning Discord: the shared Hangar is authoritative for aircraft, type and
// airport. No aircraft inferred from a livery or an old local fleet cache.
const gen=require('./generateur');
const CAT_NAME={court:'Court-courrier',moyen:'Moyen-courrier',long:'Long-courrier'};
const supported=x=>typeof x==='string'&&Object.hasOwn(gen.TYPES,x);
const reg=x=>typeof x==='string'&&/^[A-Z0-9-]{3,10}$/.test(x);
const airport=x=>typeof x==='string'&&/^[A-Z0-9]{3,4}$/.test(x);
function fleet(rows,hints=[]){
  const seeds=new Map((Array.isArray(hints)?hints:[]).filter(x=>reg(x?.reg)&&Number.isSafeInteger(x.seed)).map(x=>[x.reg,x.seed]));
  const seen=new Set(),out=[];
  for(const a of Array.isArray(rows)?rows:[]){
    if(!a||a.active!==true||!reg(a.reg)||seen.has(a.reg)||!supported(a.type)||!airport(a.location))continue;
    seen.add(a.reg);out.push({reg:a.reg,type:a.type,from:a.location,seed:seeds.get(a.reg)||0});
  }
  return out.sort((a,b)=>a.reg.localeCompare(b.reg));
}
function rotations(list,opts){
  const flights=[],unavailable=[];
  for(const a of list)for(const cat of gen.TYPES[a.type].cats){
    const r=gen.day({...opts,type:a.type,cat,from:a.from,seed:a.seed});
    if(!r?.ok){unavailable.push({reg:a.reg,cat,reason:r?.error||'Rotation indisponible'});continue;}
    for(const f of r.legs||[])flights.push({...f,reg:a.reg,cat,grp:a.reg+' · '+CAT_NAME[cat]});
  }
  return {fleet:list,flights,unavailable};
}
// Current server accepts at most 40 rows per pilot. Never truncate the fleet
// in registration order: reserve a first leg for each aircraft and then for
// each category, before including additional legs. Keep group order intact.
function fairLimit(list,limit=40){
  const groups=new Map();for(const f of list){const k=f.grp||f.reg||'—';if(!groups.has(k))groups.set(k,[]);groups.get(k).push(f);}
  const chosen=new Set(),usedRegs=new Set();
  const add=f=>{if(f&&chosen.size<limit)chosen.add(f);};
  for(const [k,rows] of groups){const a=rows[0];if(!usedRegs.has(a.reg)){add(a);usedRegs.add(a.reg);}}
  for(const rows of groups.values())add(rows[0]);
  for(let n=1;n<Math.max(1,...[...groups.values()].map(x=>x.length));n++)for(const rows of groups.values())add(rows[n]);
  return [...groups.values()].flatMap(rows=>rows.filter(x=>chosen.has(x)));
}
function dayList(store,shown){
  if(store.settings.discordFlights===false)return {list:[],label:''};
  if(!shown)return null; // no authoritative fresh Hangar yet: do not clear Discord
  const actual=new Map(shown.fleet.map(x=>[x.reg,x.type]));
  const mine=(Array.isArray(store.genDay)?store.genDay:store.genFlight?[store.genFlight]:[])
    .filter(f=>f&&!f.doneAt&&supported(f.type)&&actual.get(f.reg)===f.type&&airport(f.from)&&airport(f.to));
  const mineFirst=mine[0],myReg=mineFirst?.reg,myCat=mineFirst?.cat;
  const label=CAT_NAME[myCat]?' · '+CAT_NAME[myCat]:'';
  const my=mine.map(f=>({...f,grp:f.reg+' · ma journée'+label}));
  // Respect the selected flight and remove its alternate group only. Other
  // active aircraft remain represented even if the current flight is A350.
  const others=shown.flights.filter(f=>!myReg||f.reg!==myReg||(myCat&&f.cat!==myCat));
  const all=my.concat(others), limited=fairLimit(all);
  return {list:limited,label:shown.flights.length?'Rotations du jour':my.length?(Array.isArray(store.genDay)?'Ma journée':'Mon vol')+label:'',omitted:all.length-limited.length};
}
function fingerprint(d){return JSON.stringify([d.label,d.list.map(f=>[f.number,f.from,f.to,f.depEst,f.blockMin||f.block,f.type,f.reg,f.grp])]);}
module.exports={fleet,rotations,dayList,fairLimit,fingerprint,CAT_NAME,supported};
