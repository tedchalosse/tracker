'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const api=require('../renderer/hangar-preview');
const entries=[['F-HLAV','A319'],['F-HLAT','A320'],['F-ATRC','A320'],['F-ATRI','A359'],['F-ATRB','A359'],['F-HLAU','B77W']];
for(const [reg,type] of entries){
 const p=api.choose(reg,type,'');assert.equal(p.local,true);assert.ok(p.src.startsWith('assets/'));assert.ok(fs.existsSync(path.join(__dirname,'../renderer',p.src)));
 assert.equal(api.choose(reg,'B38M','').src,'');assert.equal(api.choose('F-UNKNOWN',type,'').src,'');
 const remote=api.choose(reg,type,'https://example.test/known.webp');assert.equal(remote.src,'https://example.test/known.webp');assert.equal(remote.local,false);assert.equal(remote.fallback,p.src);
}
assert.equal(api.choose('F-NONE','A321',null).src,'');assert.equal(api.choose('__proto__','A319','').src,'');
const chosen=api.choose('F-HLAV','A319','assets/broken.webp'),label={hidden:true},empty={hidden:true},image={matches:()=>true,dataset:{fallback:chosen.fallback,previewLocal:'false'},src:chosen.src,parentElement:{querySelector:q=>q==='.hg-preview-source'?label:empty},hidden:false};
assert.equal(api.failed(image),true);assert.equal(image.src,chosen.fallback);assert.equal(image.dataset.previewLocal,'true');assert.equal(label.hidden,false);assert.equal(empty.hidden,true);
api.failed(image);assert.equal(image.hidden,true);assert.equal(empty.hidden,false);assert.equal(label.hidden,true);
const unknown={matches:()=>true,dataset:{fallback:'https://example.test/fake.webp'},parentElement:image.parentElement};api.failed(unknown);assert.equal(unknown.src,undefined);assert.equal(unknown.hidden,true);
console.log('Hangar : six aperçus locaux par immatriculation et modèle exact, images configurées prioritaires, erreur de chargement et inconnus sûrs.');
