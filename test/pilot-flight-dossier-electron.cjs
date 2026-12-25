const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{app,BrowserWindow,session}=require('electron'),p=require('../src/pilot-service-pdf'),d=require('../src/pilot-flight-dossier');
const now=Date.parse('2026-12-25T03:35:00Z'),time=t=>Date.parse('2026-12-25T'+t+':00Z');
const rows=[['LAT3112','LFPG','LFBO','08:55','10:15','assigned'],['LAT3113','LFBO','LFPG','12:00','13:20','forecast'],['LAT3116','LFPG','EGLL','14:57','16:12','forecast'],['LAT3117','EGLL','LFPG','17:49','19:04','forecast']].map(([number,from,to,dep,arr,status],i)=>({number,from,to,reg:'F-ATRC',type:'A320',depEst:time(dep),arrEst:time(arr),blockMin:(time(arr)-time(dep))/60000,status,assigned:status==='assigned',kind:status==='assigned'?'assignment':'forecast',source:status==='assigned'?'Affectation visible sur la capture':'Prévision de la capture',booking:'unknown'})).map((r,i,a)=>({...r,turn:i?(r.depEst-a[i-1].arrEst)/60000:null}));
const doc={day:'2026-12-25',generated:now,pilot:'Exemple · LAT001',matricule:'LAT001',kind:'duty',rows,forecast:true,presentation:45,presentationAt:time('08:10')};
const mark=html=>html.replace('</header>','<div style="background:#fff;color:#b51e3d;font-weight:bold;font-size:12px;padding:4px;margin-top:8px">APERÇU DE DÉMONSTRATION · NON OPÉRATIONNEL</div></header>');
const dayHtml=mark(p.html(doc));
const flight={...rows[0],booked:true,key:'test',kind:'assignment'},plan={flightNumber:'LAT3112',callsign:'LAT3112',registration:'F-ATRC',aircraft:'A320',generatedAt:now-60000,schedOut:time('08:55'),schedOff:time('09:08'),schedOn:time('10:05'),schedIn:time('10:15'),blockSec:4800,eteSec:3420,taxiOutSec:780,taxiInSec:600,origin:{icao:'LFPG',name:'Paris Charles de Gaulle',rwy:'Exemple'},destination:{icao:'LFBO',name:'Toulouse Blagnac',rwy:'Exemple'},alternate:{icao:'',name:'À renseigner'},sid:'Exemple SID',star:'Exemple STAR',cruiseAlt:31000,route:'POINT1 DCT POINT2 DCT POINT3 (exemple fictif, pas une route utilisable)',stepString:'',distanceNm:355,costIndex:'20',transAlt:null,transLevel:null,climbProfile:'Exemple',cruiseProfile:'Exemple',descentProfile:'Exemple',pax:148,paxCountKnown:true,zfwKg:60400,towKg:67500,ldwKg:63600,payloadKg:14200,cargoKg:1500,fuel:{ramp:7350,taxi:250,takeoff:7100,trip:3900,contingency:200,alternate:1100,reserve:1000,extra:900,minTakeoff:6200,landing:3200},route_points:[{ident:'POINT1',via:'DCT',alt:13000,eltSec:420,fuelKg:6600},{ident:'TOC',via:'DCT',alt:31000,eltSec:960,fuelKg:5600},{ident:'POINT2',via:'DCT',alt:31000,eltSec:1500,fuelKg:5000},{ident:'TOD',via:'DCT',alt:31000,eltSec:2100,fuelKg:4300},{ident:'POINT3',via:'DCT',alt:8000,eltSec:3000,fuelKg:3500}],metarDep:'METAR non importé (exemple)',metarArr:'METAR non importé (exemple)',tafDep:'TAF non importé (exemple)',tafArr:'TAF non importé (exemple)'};
const dossier=d.build({plan,flight,who:'LAT001',pilot:'Exemple',now});if(!dossier)throw Error('dossier refused');
const dossierHtml=mark(d.html(dossier));
assert.equal(d.build({plan:{...plan,registration:'F-HLAT'},flight,who:'LAT001',now}),null);
assert.equal(d.build({plan,flight:{...flight,booked:false},who:'LAT001',now}),null);
assert.equal(d.build({plan:{...plan,generatedAt:now-7*3600000},flight,who:'LAT001',now}),null);
assert.match(dayHtml,/LAT3117/);assert.match(dayHtml,/Prévisionnel/);assert.match(dossierHtml,/POINT2/);assert.match(dossierHtml,/Carburant et chargement/);assert.match(dossierHtml,/NOTAM/);
const output=path.join(__dirname,'../ui-validation/dossier-pilote');fs.mkdirSync(output,{recursive:true});
app.whenReady().then(async()=>{
 session.defaultSession.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*']},(_d,cb)=>cb({cancel:true}));
 for(const [name,html] of [['Feuille-de-journee-exemple',dayHtml],['Dossier-LAT3112-exemple',dossierHtml]]){
 const w=new BrowserWindow({show:false,useContentSize:true,width:850,height:1180,webPreferences:{javascript:false,nodeIntegration:false,contextIsolation:true,sandbox:true,backgroundThrottling:false}});
 try{await w.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(html));const bytes=await w.webContents.printToPDF({pageSize:'A4',printBackground:true,preferCSSPageSize:true});assert.equal(bytes.subarray(0,4).toString(),'%PDF');fs.writeFileSync(path.join(output,name+'.pdf'),bytes);
 const shot=await w.webContents.capturePage();assert.deepEqual(shot.getSize(),{width:850,height:1180});fs.writeFileSync(path.join(output,name+'.png'),shot.toPNG());}
 finally{w.destroy();}
 }
 console.log('PASS actual PDF, screenshot, exact OFP and booking checks, four sectors, no network');app.exit(0);
}).catch(e=>{console.error(e);app.exit(1);});
setTimeout(()=>app.exit(1),45000).unref();
