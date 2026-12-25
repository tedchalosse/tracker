'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{inspect}=require('../src/service-preflight');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'lat-preflight-')),community=path.join(root,'Community'),official=path.join(root,'Official'),lib=path.join(root,'local-addon');
fs.mkdirSync(community,{recursive:true});fs.mkdirSync(official,{recursive:true});
const flight={type:'B38M',reg:'F-HLAW'},cat=[{id:'lat-ifly-max',folder:'lat-b38m-fhlaw',reg:'F-HLAW',type:'B38M',requires:'iFly 737 MAX 8'}];
const cfgPath='SimObjects/Airplanes/IFLY MAX/aircraft.cfg';
function pkg(dir,name,{title='iFly 737 MAX',cfg,mark,content_type='AIRCRAFT',layout=[cfgPath]}={}){
 const d=path.join(dir,name);fs.mkdirSync(d,{recursive:true});
 fs.writeFileSync(path.join(d,'manifest.json'),JSON.stringify({title,creator:'iFly',content_type}));
 fs.writeFileSync(path.join(d,'layout.json'),JSON.stringify({content:layout.map(path=>({path}))}));
 if(cfg){const f=path.join(d,...cfgPath.split('/'));fs.mkdirSync(path.dirname(f),{recursive:true});fs.writeFileSync(f,cfg);}
 if(mark)fs.writeFileSync(path.join(d,'.livree-lat.json'),JSON.stringify(mark));
 return d;
}
const base=pkg(lib,'base',{cfg:'[GENERAL]\nicao_type_designator = B38M\n'});
fs.symlinkSync(base,path.join(community,'base-addon'),'junction');
const paint=pkg(community,'lat-b38m-fhlaw',{cfg:'[VARIATION]\nbase_container = "..\\IFLY MAX"\n[FLTSIM.0]\natc_id = F-HLAW\n',mark:{id:cat[0].id},content_type:'LIVERY'});
(async()=>{
 try{
  let result=await inspect({community,officialRoots:[official],catalogue:cat,flight});
  assert.equal(result.aircraft.status,'installed');assert.equal(result.livery.status,'installed');
  assert.ok(fs.existsSync(base)&&fs.existsSync(paint));
  fs.writeFileSync(path.join(paint,'.livree-lat.json'),JSON.stringify({id:'another-paint'}));
  result=await inspect({community,officialRoots:[official],catalogue:cat,flight});
  assert.equal(result.livery.status,'unknown','wrong or manual marker must not be accepted');
  fs.rmSync(paint,{recursive:true});result=await inspect({community,officialRoots:[official],catalogue:cat,flight});assert.equal(result.livery.status,'missing');
  const wrong=pkg(community,'lat-b38m-fhlaw',{cfg:'[GENERAL]\nicao_type_designator = B738\n',mark:{id:cat[0].id},content_type:'LIVERY'});
  result=await inspect({community,officialRoots:[official],catalogue:cat,flight});assert.notEqual(result.livery.status,'installed');
  fs.rmSync(wrong,{recursive:true});
  fs.mkdirSync(path.join(community,'lat-b38m-fhlaw'));result=await inspect({community,officialRoots:[official],catalogue:cat,flight});assert.equal(result.livery.status,'unknown','matching folder without readable manifest cannot prove absence');fs.rmSync(path.join(community,'lat-b38m-fhlaw'),{recursive:true});
  fs.unlinkSync(path.join(community,'base-addon'));
  pkg(community,'iFly-B38M-name-alone',{cfg:'[GENERAL]\nicao_type_designator = B738\n'});
  result=await inspect({community,officialRoots:[official],catalogue:cat,flight});assert.equal(result.aircraft.status,'unknown');
  pkg(official,'actual-base',{cfg:'[GENERAL]\nicao_type_designator = B38M\n'});
  result=await inspect({community,officialRoots:[official],catalogue:cat,flight});assert.equal(result.aircraft.status,'installed');
  result=await inspect({community:path.join(root,'missing'),catalogue:cat,flight});assert.equal(result.livery.status,'unknown');
  result=await inspect({community,officialRoots:[official],catalogue:[],flight});assert.equal(result.livery.status,'unknown');
  result=await inspect({community,officialRoots:[official],catalogue:[{...cat[0],folder:'../private'}],flight});assert.equal(result.livery.status,'unknown');
  console.log('PASS read-only preflight exact official livery marker plus cfg, Community junction and Official base evidence, missing vs unknown; no package mutation');
 }finally{fs.rmSync(root,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exit(1)});
