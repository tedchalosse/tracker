'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),H=require('../renderer/help-mode');
const html=fs.readFileSync(require('node:path').join(__dirname,'../renderer/index.html'),'utf8');
let count=0;for(const m of html.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/gi)){
 const attrs=m[1],label=m[2].replace(/<svg[\s\S]*?<\/svg>/gi,'').replace(/<[^>]+>/g,'').trim(),id=attrs.match(/\bid="([^"]+)"/)?.[1]||'',data={};
 for(const a of attrs.matchAll(/data-([\w-]+)="([^"]+)"/g))data[a[1]]=a[2];
 const r=H.describeSpec({id,label:label||attrs.match(/\btitle="([^"]+)"/)?.[1],data,tag:'button'});
 assert.ok(r.known,'Static button not explained: '+id+' '+label);count++;
}
assert.ok(count>145);
assert.equal(H.describeSpec({data:{'service-rotation-select':''}}).kind,'booking');
assert.match(H.describeSpec({data:{'service-rotation-select':''}}).detail,/réservé/);
assert.match(H.describeSpec({data:{roster:'preview'}}).detail,/Aucun enregistrement/);
assert.equal(H.describeSpec({id:'btnStop'}).kind,'danger');
assert.equal(H.describeSpec({id:'btnGoFly'}).kind,'prepare');
assert.equal(H.describeSpec({data:{'roster-day':'2027-01-03'}}).kind,'server');
assert.equal(H.describeSpec({data:{'lat-open':'service'}}).navigation,true);
assert.equal(H.describeSpec({id:'unknownUnmappedButton'}).kind,'unknown');
assert.equal(H.describeSpec({id:'sAzKey',tag:'input',label:'Clé'}).kind,'local');
console.log('PASS '+count+' static buttons, sensitive planning and reserve actions, navigation and unknown fallback.');
