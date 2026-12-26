'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const api=require('../renderer/hangar-preview');
const entries=[['F-HLAV','A319'],['F-HLAT','A320'],['F-ATRC','A320'],['F-ATRI','A359'],['F-ATRB','A359'],['F-HLAU','B77W'],['F-HLAW','B38M']];
for(const [reg,type] of entries){
 const p=api.choose(reg,type,'');assert.equal(p.local,true);assert.ok(p.src.startsWith('assets/'));assert.ok(fs.existsSync(path.join(__dirname,'../renderer',p.src)));
 assert.equal(api.choose(reg,type==='B38M'?'A320':'B38M','').src,'');assert.equal(api.choose('F-UNKNOWN',type,'').src,'');
 const remote=api.choose(reg,type,'https://example.test/known.webp');assert.equal(remote.src,'https://example.test/known.webp');assert.equal(remote.local,false);assert.equal(remote.fallback,p.src);
}
assert.equal(api.choose('F-NONE','A321',null).src,'');assert.equal(api.choose('__proto__','A319','').src,'');
const chosen=api.choose('F-HLAV','A319','assets/broken.webp'),label={hidden:true},empty={hidden:true},image={matches:()=>true,dataset:{fallback:chosen.fallback,previewLocal:'false'},src:chosen.src,parentElement:{querySelector:q=>q==='.hg-preview-source'?label:empty},hidden:false};
assert.equal(api.failed(image),true);assert.equal(image.src,chosen.fallback);assert.equal(image.dataset.previewLocal,'true');assert.equal(label.hidden,false);assert.equal(empty.hidden,true);
api.failed(image);assert.equal(image.hidden,true);assert.equal(empty.hidden,false);assert.equal(label.hidden,true);
const unknown={matches:()=>true,dataset:{fallback:'https://example.test/fake.webp'},parentElement:image.parentElement};api.failed(unknown);assert.equal(unknown.src,undefined);assert.equal(unknown.hidden,true);
const b77='https://raw.githubusercontent.com/air-france-virtuel/tracker/livrees-fichiers/lat-b77w-fhlau.jpg';
const max='https://raw.githubusercontent.com/tedchalosse/tracker/6a086b4f0b9af66d0e11db3ea92bf2a6c03402a9/lat-b38m-envol-fhlaw-1.0.8.webp';
const b77Current='https://raw.githubusercontent.com/tedchalosse/tracker/579e141581b22026924e34f7f3970f2264c1a753/lat-b77w-envol-fhlau-1.0.7.webp';
for(const [reg,type,url,id] of [['F-HLAU','B77W',b77,'lat-b77w-fhlau'],['F-HLAU','B77W',b77Current,'envol'],['F-HLAW','B38M',max,'envol']]){
 const p=api.choose(reg,type,url,id);assert.equal(p.src,api.photos[reg].src);assert.equal(p.local,true);assert.equal(p.fallback,'');
}
assert.equal(api.choose('F-HLAU','B77W','https://example.test/ancien-logo.jpg','lat-b77w-fhlau').src,api.photos['F-HLAU'].src);
assert.equal(api.choose('F-HLAU','B38M',b77).src,b77);
assert.equal(api.choose('F-OTHER','B77W',b77).src,b77);
assert.equal(api.choose('F-HLAW','B38M','https://example.test/mon-image.webp','custom').src,'https://example.test/mon-image.webp');
assert.equal(api.choose('F-HLAU','B77W','https://example.test/mon-image.webp','custom').src,'https://example.test/mon-image.webp');
console.log('Hangar : sept aperçus locaux par immatriculation et modèle exact, images configurées prioritaires, erreur de chargement et inconnus sûrs.');
