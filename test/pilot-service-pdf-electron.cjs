'use strict';
const {app,BrowserWindow,session}=require('electron'),assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),pdf=require('../src/pilot-service-pdf');
const now=Date.parse('2026-12-24T08:00:00Z'),MIN=60000,who='LAT999',plane={reg:'F-ATRI',type:'A359',location:'LFPG',active:true,condition:96,since_check:300,pending_maint:0,pending_hard:false};
const first={key:'LAT9350-2026-12-24',number:'LAT9350',from:'LFPG',to:'CYUL',fromName:'Paris Charles de Gaulle',toName:'Montréal',type:'A359',reg:'F-ATRI',depEst:now+120*MIN,arrEst:now+560*MIN,scheduled:true,cat:'long'};
const second={...first,key:'LAT9351-2026-12-24',number:'LAT9351',from:'CYUL',to:'LFPG',fromName:'Montréal',toName:'Paris Charles de Gaulle',depEst:now+680*MIN,arrEst:now+1120*MIN};
const booked={reg:'F-ATRI',until:now+1200*MIN,mine:true,maint:false};
const input={now,access:{status:'active',matricule:who},pilotName:'Pilote test local',ownConfirmed:true,flight:first,day:[first,second],hg:{fleet:[plane],homeReadAt:now,bookingsKnown:true,bookings:[booked]},book:{list:[booked],confirmedAt:now},program:{source:{name:'programme de la compagnie',generatedAt:now},flights:[first,second]},presentation:45};
const manual={...input,ownConfirmed:false,flight:null,day:null,manualPlan:{flightNumber:'LAT9350',aircraft:'A359',registration:'F-ATRI',origin:{icao:'LFPG',name:'Paris'},destination:{icao:'CYUL',name:'Montréal'},schedOut:null,schedIn:null}};
const assignedRows=[first,second].map(x=>({...x,plannedReg:x.reg,official:true,review:false}));
const assignmentInput={...input,ownConfirmed:false,flight:null,day:null,hg:{...input.hg,bookings:[]},book:{list:[],confirmedAt:now},program:{source:{name:'programme de la compagnie',generatedAt:now,autoMode:'auto_official',autoEnabled:true,autoAssign:true},flights:assignedRows,assignment:{status:'confirmed',readAt:now,rows:assignedRows.map(x=>({flight:x.number,date:new Date(x.depEst).toISOString().slice(0,10),departure:x.from,arrival:x.to,dep_at:new Date(x.depEst).toISOString(),arr_at:new Date(x.arrEst).toISOString(),reg:x.reg,type:x.type,state:'planned',review:false})),qualifications:[{type:'A359',active:true}],availability:[]}}};

const out=path.join(__dirname,'../ui-validation/service-pdf');fs.mkdirSync(out,{recursive:true});
app.on('window-all-closed',()=>{});const timer=setTimeout(()=>app.exit(1),45000);
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,cb)=>cb({cancel:true}));
 for(const [name,source] of [['LAT-Feuille-rotation-fixture.pdf',input],['LAT-Feuille-SimBrief-fixture.pdf',manual],['LAT-Feuille-affectation-fixture.pdf',assignmentInput]]){
  const document=pdf.build(source),file=path.join(out,name);const r=await pdf.save({document,dialog:{showSaveDialog:async()=>({filePath:file})},BrowserWindow,stillAuthorized:()=>true});assert.equal(r.ok,true);
  const bytes=fs.readFileSync(file);assert.ok(bytes.length>8000&&bytes.toString('latin1',0,4)==='%PDF');console.log(name,bytes.length);
 }
 const roster={published:true,first:'2026-12-25',last:'2026-12-26',rows:[{date:'2026-12-25',flight:'LAT9350',departure:'LFPG',arrival:'CYUL',type:'A359',reg:'F-ATRI',pilot:who,dep_at:'2026-12-25T10:00:00Z',arr_at:'2026-12-25T17:20:00Z',presentation:'2026-12-25T09:15:00Z',release_at:'2026-12-25T17:50:00Z',status:'forecast'}]};const forecast=pdf.buildRoster({data:roster,day:'2026-12-25',who,pilot:'Pilote test local',now});assert.ok(forecast);const forecastFile=path.join(out,'LAT-Feuille-previsionnelle-fixture.pdf');assert.ok((await pdf.save({document:forecast,dialog:{showSaveDialog:async()=>({filePath:forecastFile})},BrowserWindow,stillAuthorized:()=>true})).ok);
 const canceled=await pdf.save({document:pdf.build(input),dialog:{showSaveDialog:async()=>({canceled:true})},BrowserWindow,stillAuthorized:()=>true});assert.equal(canceled.canceled,true);
 const os=require('node:os'),docs=fs.mkdtempSync(path.join(os.tmpdir(),'lat-crew-documents-'));try{
 const doc=pdf.build(input),one=await pdf.saveLocal({document:doc,documentsPath:docs,BrowserWindow,stillAuthorized:()=>true}),two=await pdf.saveLocal({document:doc,documentsPath:docs,BrowserWindow,stillAuthorized:()=>true});
 assert.ok(one.ok&&two.ok);assert.equal(one.previewHtml,pdf.html(doc));assert.equal(one.previewMatricule,who);assert.notEqual(one.file,two.file);assert.equal(path.dirname(one.file),path.join(docs,'Les Ailes Tricolores','Feuilles de service'));assert.ok(fs.readFileSync(one.file).subarray(0,4).equals(Buffer.from('%PDF')));assert.ok(fs.readFileSync(two.file).subarray(0,4).equals(Buffer.from('%PDF')));console.log('PASS automatic local saving, exclusive filenames and real PDF bytes');
 }finally{fs.rmSync(docs,{recursive:true,force:true});}
 assert.equal(fs.readdirSync(out).length,4);clearTimeout(timer);app.exit(0);
}).catch(err=>{clearTimeout(timer);console.error(err);app.exit(1)});

