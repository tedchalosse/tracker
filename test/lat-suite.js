'use strict';
const assert=require('node:assert/strict'),suite=require('../src/lat-suite'),path=require('node:path');
const p=(exe,folder)=>'C:\\LAT\\'+folder+'\\'+exe,atc=p('ATC.exe','atc'),cop=p('Copilote Fenix.exe','cop'),charts=p('LAT Charts.exe','charts'),rem=p('Remous.exe','remous'),bad=p('ATC.exe','other');
const store=new Map();
for(const [id,exe] of Object.entries({atc,copilote:cop,remous:rem,charts})){
  const def=suite.APPS[id];store.set(exe,'MZ');
  const dir=id==='charts'?'app':'app.asar';store.set(path.win32.join(path.win32.dirname(exe),'resources',dir,'package.json'),JSON.stringify({name:def.name,main:def.main,version:'1.2.3-test.4'}));
}
store.set(bad,'MZ');store.set(path.win32.join(path.win32.dirname(bad),'resources','app.asar','package.json'),'{"name":"other","main":"src/main.js","version":"1.0.0"}');
const io={statSync:f=>{if(!store.has(f))throw Error('missing');return {isFile:()=>true,size:store.get(f).length}},readFileSync:f=>store.get(f),openSync:f=>{if(!store.has(f))throw Error('missing');return f},readSync:(f,b,offset,len,pos)=>Buffer.from(store.get(f)).copy(b,offset,pos,pos+len),closeSync:()=>{}};
(async()=>{
 for(const [id,exe] of Object.entries({atc,copilote:cop,remous:rem,charts}))assert.equal(suite.verify(id,exe,io).version,'1.2.3-test.4');
 store.set(atc,'XX');assert.equal(suite.verify('atc',atc,io),null);store.set(atc,'MZ');assert.equal(suite.verify('atc',bad,io),null);assert.equal(suite.verify('atc',cop,io),null);assert.equal(suite.verify('atc','\\\\server\\ATC.exe',io),null);assert.equal(suite.verify('atc',p('ATC-Setup.exe','atc'),io),null);
 const stats=suite.snapshot({atc,copilote:cop,remous:rem,charts},[{name:'atc.exe',exe:atc},{name:'copilote fenix.exe',exe:null},{name:'remous.exe',exe:'C:\\unknown\\Remous.exe'}],io,42);
 assert.equal(stats.apps[0].status,'running');assert.equal(stats.apps[1].status,'unknown');assert.equal(stats.apps[2].status,'unknown');assert.equal(stats.apps[3].status,'not-detected');assert.equal(stats.apps[3].canLaunch,true);
 assert.ok(!JSON.stringify(stats).includes('C:\\\\LAT'));assert.equal(suite.snapshot({atc},null,io).apps[0].status,'unknown');
 assert.equal((await suite.inspect({atc},{io,query:async()=>{throw Error('offline')}})).queryOk,false);
 let calls=[];const launched=await suite.launchSelected({charts},'charts',{io,query:async()=>[],authorized:()=>true,open:async file=>{calls.push(file);return ''}});
 assert.equal(launched.ok,true);assert.deepEqual(calls,[charts]);assert.notEqual(launched.state.apps[3].status,'running');
 assert.equal((await suite.launchSelected({charts},'charts',{io,query:async()=>[{name:'lat charts.exe',exe:charts}],authorized:()=>true,open:async()=>{throw Error('unexpected')}})).ok,false);
 assert.equal((await suite.launchSelected({charts},'charts',{io,query:async()=>{throw Error('unknown')},authorized:()=>true,open:async()=>{throw Error('unexpected')}})).ok,false);
 assert.equal((await suite.launchSelected({atc:bad},'atc',{io,query:async()=>[],authorized:()=>true,open:async()=>{throw Error('unexpected')}})).ok,false);
 assert.equal((await suite.launchSelected({charts},'charts',{io,query:async()=>[],authorized:()=>false,open:async()=>{throw Error('unexpected')}})).ok,false);
 let invoked=false;
 const q=await suite.queryWindows({platform:'win32',env:{SystemRoot:'C:\\Windows'},exec:(exe,args,opts,cb)=>{invoked=true;assert.match(exe,/System32\\WindowsPowerShell/);assert.ok(args.at(-1).includes("SessionId=$sid AND"));assert.ok(args.at(-1).includes("Name='LAT Charts.exe'"));assert.equal(opts.windowsHide,true);assert.equal(opts.shell,undefined);cb(null,'[{"Name":"LAT Charts.exe","ExecutablePath":null}]')}});
 assert.ok(invoked);assert.deepEqual(q,[{name:'lat charts.exe',exe:null}]);await assert.rejects(suite.queryWindows({platform:'linux'}));
 console.log('Suite LAT : exact packages/EXE, process local scoped, unknown/absent distinct, privacy, explicit launches guarded; fixtures no process started.');
})().catch(e=>{console.error(e);process.exitCode=1;});
