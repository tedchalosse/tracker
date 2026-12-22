'use strict';
const assert=require('node:assert/strict');const fsp=require('node:fs/promises');const os=require('node:os');const path=require('node:path');
const {LocalVoice,assertWave,wavToSamples,MODEL}=require('../src/supertonic-voice');
(async()=>{
assert.equal(process.platform,'win32');assert.equal(process.arch,'x64');
const dir=await fsp.mkdtemp(path.join(os.tmpdir(),'tracker10-voice-'));const local=new LocalVoice(dir);
try{
assert.equal(local.status().ready,false);const r=await local.install(s=>console.log('Pack voix:',s.progress+'%'));assert(r.ok,r.error);
local.fetch=async()=>{throw Error('Réseau interdit en synthèse locale')};
for(const id of ['M1','F1']){
const wav=await local.speak('Bonjour, bienvenue à bord. Pour notre départ de Paris Charles de Gaulle, piste vingt-six gauche.',id);
const info=assertWave(wav),pcm=wavToSamples(wav);assert(info.seconds>2&&info.peak>50);assert.equal(pcm.samples.length,Math.round(info.sampleRate*info.seconds));console.log(id,info);
}
const en=assertWave(await local.speak('Positive climb.','M1'));assert(en.seconds>.2);console.log('English:',en);
await fsp.appendFile(path.join(local.pack,MODEL.root,'tts.json'),' ');await assert.rejects(local.speak('Bonjour','M1'),/Intégrité/);assert.equal(local.status().ready,false);
}finally{local.close();await fsp.rm(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1});
