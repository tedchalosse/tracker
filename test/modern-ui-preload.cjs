'use strict';
const {contextBridge,ipcRenderer}=require('electron'),lat=require('../src/lat'),gen=require('../src/generateur'),career=require('../src/career'),logbook=require('../src/logbook-stats'),ach=require('../src/achievements'),operations=require('../src/operations');
const now=Date.now(),date=new Date(now-3600000).toISOString(),person={pilot:'Pilote test local',matricule:'LAT999'};
const row=(id,fields)=>({id,date,mode:'sim',pilot:person.pilot,pilotMatricule:person.matricule,from:'LFQQ',to:'LFPG',callsign:'LAT5486',registration:'F-HLAT',aircraft:'F-HLAT',planAircraft:'A320',flightMinutes:53,blockMinutes:65,landingRate:-145,maxAlt:20000,distanceNm:124,ponctualite:{onTime:true,arrDelay:1},...fields});
const reports=[row(1,{debrief:{version:2,gates:[{height:1000,sample:{agl:1000,ias:144,vs:-680,gear:true,flaps:3,destinationNearby:true}},{height:500,sample:{agl:500,ias:138,vs:-610,gear:true,flaps:4,destinationNearby:true}}],final:{seconds:70,minIas:136,maxIas:145,speedSeconds:70,maxSink:780,verticalSeconds:70,highSinkSeconds:0,gearSeconds:70,gearUpSeconds:0,flapSeconds:70,flapsZeroSeconds:0,coverage:'repères-mesurés',gaps:0},landing:{source:'sim-touchdown',rate:-145,ias:134,gs:131,point:{source:'ourairports-bracket',runway:'26L',fromM:300,toM:360}},bounceCount:0,phaseReview:{version:1,phases:[{label:'Croisière',observed:60,rows:[{key:'Altitude',value:'FL200'}],checks:[{status:'favorable',name:'Repère fixture',detail:'Données fictives de validation'}],tips:['Conseil fixture']},{label:'Approche',observed:70,rows:[{key:'Vitesse',value:'136 – 145 kt'}],checks:[],tips:[]}]},tips:['Vérifier les repères selon le simulateur.']},rotation:{version:1,minutes:45,reg:'F-HLAT',airport:'LFQQ',previousNumber:'LAT5400'}}),row(2,{date:new Date(now-86400000).toISOString(),from:'LFPG',to:'EDDB',callsign:'LAT5555',registration:'F-ATRI',aircraft:'F-ATRI',planAircraft:'A359',flightMinutes:110,blockMinutes:125})];
const missions=[{id:'local-fixture-1',kind:'regular',cat:'pass',title:'Vol test Lille–Paris',from:'LFQQ',to:'LFPG',aircraft:'A320',role:'Pilote de ligne',roleDesc:'Simulation de test',duration:'1 h 05',grade:0,reward:20,repeat:1,brief:'Essai interface'},
{id:'local-fixture-2',kind:'regular',cat:'pass',title:'Vol test Paris–Berlin',from:'LFPG',to:'EDDB',aircraft:'A320',role:'Pilote de ligne',roleDesc:'Simulation de test',duration:'1 h 55',grade:0,reward:25,repeat:1,brief:'Essai interface'}];
const c=career.compute(reports,{accepted:['local-fixture-1'],active:'local-fixture-1'},missions,now);
const aircraft=(reg,type,location,extra={})=>({reg,type,location,active:true,condition:96,minutes:1200,cycles:7,since_check:600,pending_maint:0,pending_hard:false,updated_at:date,...extra});
const fleet=[aircraft('F-HLAT','A320','LFPG'),aircraft('F-ATRI','A359','LFPG',{condition:92}),aircraft('F-TEST','B77W','LFQQ',{condition:null}),aircraft('F-MNT','A319','LFBO',{condition:55})];
const live={ready:true,share:false,list:[{id:'local-pilot',pseudo:'TEST local',reg:'F-OTHER',cs:'LAT999',from:'LFPG',to:'LFBD',ac:'A320',phaseKnown:true,ph:4,atKnown:true,at:now,lat:48.2,lon:2.4,alt:28000,hdg:210}]};
const stats={generated_at:new Date(now).toISOString(),month:{flights:2,block_min:190,pilots:1,on_time:2,rated:2,avg_landing:-145},all:{flights:2,block_min:190,pilots:1,on_time:2,rated:2,avg_landing:-145},days:[{d:new Date(now).toISOString().slice(0,10),flights:2}],top_pilots:[{pseudo:person.pilot,block_min:190,flights:2}],recent:[{pseudo:person.pilot,flight_number:'LAT5486',dep:'LFQQ',arr:'LFPG',flown_at:date,delay_min:1,on_time:true}]};
const info={fetchedAt:now,data:{message:{title:'Bienvenue chez Les Ailes Tricolores',text:'Données fictives de validation locale, aucun message réel.',author:'Direction · fixture'},events:[{title:'Événement test',note:'Exemple de présentation',startDate:new Date(now+86400000).toISOString(),endDate:new Date(now+2*86400000).toISOString(),bonus:'Double points (fixture)'},{title:'Événement expiré fixture',note:'Ne pas afficher',endDate:new Date(now-86400000).toISOString()}],alerts:[{kind:'Information',text:'Essai isolé de l’interface'}]}};
const settings={pilot:person.pilot,simbrief:'',announcements:true,volume:.7,hard1:600,hard2:900,maxVoice:true,voiceEngine:'supertonic',localVoice:'F1',maxVolume:.9,chat:true,liveShare:false,discordFlights:false};
let fixturePdfViewer=false;
let serviceMode='ready',serviceAdmin=false,serviceActive=true,serviceFlight=null,serviceDay=null,serviceOwn=false,serviceBookings=[],serviceCalls=[];
const serviceRow=(number,type,from,to,offset,block)=>({key:number+'-fixture',number,callsign:number,type,model:type,from,to,fromName:from,toName:to,depEst:now+offset*60000,arrEst:now+(offset+block)*60000,blockMin:block,cat:type==='A359'?'long':'court',scheduled:true});
const serviceRows=[serviceRow('LAT9001','A320','LFPG','LFQQ',120,65),serviceRow('LAT9002','A320','LFPG','LFBO',180,80),serviceRow('LAT9003','A320','LFPG','LFBD',240,90),serviceRow('LAT9004','A320','LFPG','LFMN',300,95),serviceRow('LAT9350','A359','LFPG','CYUL',180,440)];
const serviceOFP=()=>({flightNumber:'LAT9350',callsign:'LAT9350',aircraft:'A359',registration:'F-ATRI',origin:{icao:'LFPG',name:'Paris'},destination:{icao:'CYUL',name:'Montréal'},schedOut:now+180*60000,schedIn:now+620*60000,generatedAt:now,route:'FIXTURE'});
const serviceAccess=()=>serviceActive?{allowed:true,status:'active',matricule:person.matricule,admin:serviceAdmin}:{allowed:false,status:'denied',matricule:'',admin:false};

// Isolated in-memory assignment service; never a production RPC.
let lateServiceMode='continuation';
let withdrawalFailures={},assignmentMode='missing',assignmentCalls=[],declared=[],assigned=false,previewPlan=null,qualified=false,rosterPlan=null,rosterPublished=null,lateAssigned=null;
function assignmentFixture(action,payload={}){
 assignmentCalls.push({action,payload});if(assignmentMode==='missing')return {ok:false,error:'Module d’affectation non installé sur le serveur.'};
 const f=lateAssigned||(autoOfficial?(effectiveRows().find(x=>x.type==='A359')||effectiveRows()[0]||serviceRows[0]):serviceRows[0]),day=new Date(f.depEst).toISOString().slice(0,10);
 const planned={flight:f.number,date:day,departure:f.from,arrival:f.to,dep_at:new Date(f.depEst).toISOString(),arr_at:new Date(f.arrEst).toISOString(),reg:f.plannedReg||'F-HLAT',type:f.type,pilot:person.matricule,state:'planned',review:false};
 if(action==='portal')return {ok:true,data:{admin:serviceAdmin,availability:declared.map(x=>({...x})),qualifications:qualified?[{type:'A320',active:true},{type:'A359',active:true}]:[],assignments:assigned?[planned]:[],...(serviceAdmin?{pilots:[{matricule:person.matricule,pseudo:person.pilot,qualified:qualified?['A320']:[]}],opted_in:declared.filter(x=>x.active).map(x=>({...x,matricule:person.matricule})),planned:assigned?[planned]:[]}:{})}};
 if(action==='calendar'){for(const slot of payload.slots)declared.push({id:declared.length+1,departure:slot.departure,starts_at:slot.start,ends_at:slot.end,active:true});return {ok:true,data:payload.slots.length};}
 if(action==='late-service-preview'&&lateServiceMode==='night'){const day=payload.after.slice(0,10),dep=Date.parse(day+'T20:30:00Z'),iso=t=>new Date(t).toISOString();return {ok:true,data:{reason:'NO_VOLUNTARY_WINDOW',rows:[],parked:[],night_offer:{status:'invitation',flight:'LAT3208',departure:'LFPG',arrival:'OMDB',reg:'F-ATRI',type:'A359',dep_at:iso(dep),arr_at:iso(dep+400*60000),start:iso(dep-45*60000),end:iso(dep+520*60000),rest_until:iso(dep+400*60000+14.5*3600000),conflict:false}}};}
 if(action==='late-service-preview'&&lateServiceMode==='rotation'){const day=payload.after.slice(0,10),dep=Date.parse(payload.after),iso=t=>new Date(t).toISOString(),first={date:day,flight:'LAT9903',departure:'LFPG',arrival:'EGLL',type:'A320',reg:'F-HLAT',dep_at:payload.after,arr_at:iso(dep+75*60000),occupied_until:iso(dep+130*60000)},second={date:day,flight:'LAT9904',departure:'EGLL',arrival:'LFPG',type:'A320',reg:'F-HLAT',dep_at:iso(dep+176*60000),arr_at:iso(dep+251*60000),occupied_until:iso(dep+306*60000),escale_min:101,status:'forecast'};return {ok:true,data:{reason:'AVAILABLE',rows:[first],parked:[],rotation_previews:[{first_index:0,legs:[second],slot_end:iso(dep+360*60000)}]}};}
 if(action==='late-preview'||action==='late-service-preview'){const day=payload.after.slice(0,10);return {ok:true,data:{continuation:true,departure:'LFRS',service_reg:'F-HLAT',service_end:day+'T23:59:00Z',reason:'AVAILABLE',rows:[{date:day,flight:'LAT9903',departure:'LFRS',arrival:'LFPG',dep_at:payload.after,arr_at:new Date(Date.parse(payload.after)+65*60000).toISOString(),reg:'F-HLAT',type:'A320',return_to_base:true}],parked:[]}};}
 if(action==='late-confirm'&&payload.expected?.flight==='LAT9903'){const x=payload.expected;lateAssigned={key:x.flight+'-'+x.date,number:x.flight,callsign:x.flight,from:x.departure,to:x.arrival,type:x.type,model:x.type,depEst:Date.parse(x.dep_at),arrEst:Date.parse(x.arr_at),blockMin:65,block:65,dep:x.dep_at.slice(11,16),scheduled:true,distKm:300,cat:'court',fromName:x.departure,toName:x.arrival,plannedReg:x.reg,turnMin:45,rotationOrder:2,review:false,official:true};assigned=true;qualified=true;return {ok:true,data:{status:'official',flight:'LAT9903'}};}
 if(action==='roster')return {ok:true,data:rosterPublished||{published:false,rows:[]}};
 if(action==='roster-preview'&&serviceAdmin){const d=payload.first;const make=(flight,departure,arrival,dep,arr,n)=>({date:d,flight,departure,arrival,reg:'F-HLAT',type:'A320',pilot:person.matricule,dep_at:d+'T'+dep+':00Z',arr_at:d+'T'+arr+':00Z',presentation:d+'T07:15:00Z',release_at:d+'T'+(n===1?'10:00':'14:00')+':00Z',leg:n,status:'forecast'});rosterPlan={first:d,last:payload.last,mode:'forecast',rows:[make('LAT901','LFPG','LFMN','08:00','09:30',1),make('LAT902','LFMN','LFPG','12:00','13:30',2)]};return {ok:true,data:rosterPlan};}
 if(action==='roster-publish'&&serviceAdmin&&JSON.stringify(payload.expected)===JSON.stringify(rosterPlan)){rosterPublished={...rosterPlan,published:true};return {ok:true,data:rosterPlan.rows.length};}
 if(action==='available'){declared.push({id:declared.length+1,departure:payload.departure,starts_at:payload.start,ends_at:payload.end,active:true});return {ok:true,data:declared.length};}
 if(action==='withdraw'){if(withdrawalFailures[payload.id]==='throw')throw Error('Fixture réseau');if(withdrawalFailures[payload.id]==='false')return {ok:true,data:false};if(withdrawalFailures[payload.id]==='error')return {ok:false,error:'Fixture refus'};const x=declared.find(a=>a.id===payload.id&&a.active);if(x)x.active=false;return {ok:true,data:!!x};}
 if(!serviceAdmin)return {ok:false,error:'Accès Direction non confirmé.'};
 if(action==='qualify'){qualified=payload.active===true;return {ok:true,data:true};}
 if(action==='preview'){previewPlan={date:payload.day,rows:[{...planned,date:payload.day,status:assigned?'planned':'candidate'},{flight:'LAT7602',date:payload.day,departure:'LFQQ',arrival:'LFPG',type:'A320',dep_at:new Date(serviceRows[1].depEst).toISOString(),arr_at:new Date(serviceRows[1].arrEst).toISOString(),status:'unassigned',reason:'AVION_NON_CONFIRME'}]};return {ok:true,data:previewPlan};}
 if(action==='commit'){if(JSON.stringify(payload.expected)!==JSON.stringify(previewPlan))return {ok:false,error:'Aperçu modifié.'};assigned=true;return {ok:true,data:{assigned:1,date:payload.day}};}
 if(action==='release'){assigned=false;return {ok:true,data:true};}
 return {ok:false,error:'Action indisponible.'};
}
// Isolated auto-programme fixture. No real network, routes, aircraft or assignments.
let autoFixture='missing',autoCalls=[],autoReads=[],autoEnabled=false,autoAssign=false,autoOfficial=false,autoNoEligible=false,autoRule=false,autoPreview=null,autoGenerated=0,autoAssigned=0;
const autoFleet=[aircraft('F-HLAT','A320','LFPG'),aircraft('F-ATRI','A359','LFPG'),aircraft('T-A319','A319','LFPG'),aircraft('T-B738','B738','LFPG'),aircraft('T-B38M','B38M','LFPG')];
const autoNow=Date.now(),autoDay=new Date(autoNow+2*3600000).toISOString().slice(0,10);
const autoSpecs=[
 ['LAT8201','LFPG','CYUL','B77W','A359','F-ATRI',440,120,'long'],
 ['LAT8202','LFPG','LFQQ','A320','A320','F-HLAT',65,55,'court'],
 ['LAT8203','LFPG','LFBO','A319','A319','T-A319',80,60,'court'],
 ['LAT8204','LFPG','LFMN','B738','B738','T-B738',95,60,'court'],
 ['LAT8205','LFPG','LFML','B38M','B38M','T-B38M',85,60,'court']
];
const specRow=(x,i,day=autoDay)=>{const dep=new Date(autoNow+(2+i)*3600000),arr=new Date(dep.getTime()+x[6]*60000);return {flight:x[0],date:day,departure:x[1],arrival:x[2],source_type:x[3],type:x[4],reg:x[5],dep_at:dep.toISOString(),arr_at:arr.toISOString(),block_min:x[6],turn_min:x[7],rotation_order:1,status:'candidate'};};
const effectiveRows=()=>autoSpecs.filter((x,i)=>i!==0||autoRule).map((x,i)=>{const r=specRow(x,autoSpecs.indexOf(x));return {key:r.flight+'-'+autoDay,number:r.flight,callsign:r.flight,from:r.departure,to:r.arrival,type:r.type,model:r.type,depEst:Date.parse(r.dep_at),arrEst:Date.parse(r.arr_at),blockMin:r.block_min,block:r.block_min,dep:r.dep_at.slice(11,16),scheduled:true,distKm:x[8]==='long'?5500:300,cat:x[8],fromName:r.departure,toName:r.arrival,plannedReg:r.reg,turnMin:r.turn_min,rotationOrder:r.rotation_order,review:false,official:true};});
function makeAutoPreview(day){
 const candidates=autoNoEligible?[]:autoSpecs.filter((x,i)=>i!==0||autoRule).map((x,i)=>specRow(x,autoSpecs.indexOf(x),day));
 const rows=candidates.map(x=>({...x,status:autoOfficial?'planned':'candidate'}));
 for(let i=rows.length;i<208;i++)rows.push({flight:'LAT'+(9000+i),date:day,departure:'LFPG',arrival:'LFQQ',source_type:'A320',type:'A320',dep_at:new Date(autoNow+3*3600000).toISOString(),status:'unassigned',reason:'CAPACITE_INSUFFISANTE'});
 return {date:day,status:autoOfficial?'official':'preview',selected_count:candidates.length,source_count:208,ready_aircraft:autoNoEligible?0:5,rows,limits:{max_legs:4,max_block:720,min_turn:45}};
}
function autoService(action,payload={}){
 autoCalls.push({action,payload});if(autoFixture==='missing')return {ok:false,error:'Module de programme auto non installé sur le serveur.'};
 if(!serviceAdmin)return {ok:false,error:'Direction non confirmée.'};
 if(action==='portal')return {ok:true,data:{enabled:autoEnabled,auto_assign_enabled:autoAssign,limits:{max_legs:4,max_block:720,min_turn:45},routes:[{departure:'LFPG',arrival:'CYUL',templates:1,types:['B77W']},{departure:'LFPG',arrival:'LFQQ',templates:207,types:['A320']}],rules:autoRule?[{departure:'LFPG',arrival:'CYUL',type:'A359',block_min:440,turn_min:120,active:true}]:[]}};
 if(action==='rule'){if(payload.type==='A359'&&payload.departure==='LFPG'&&payload.arrival==='CYUL'&&payload.block===440&&payload.turn===120){autoRule=payload.active===true;return {ok:true,data:true};}return {ok:false,error:'Règle non validée'};}
 if(action==='preview'){autoPreview=makeAutoPreview(payload.day);return {ok:true,data:autoPreview};}
 if(action==='confirm'){if(autoNoEligible||!autoPreview||JSON.stringify(payload.expected)!==JSON.stringify(autoPreview))return {ok:false,error:'Aperçu modifié ou vide'};autoOfficial=true;autoEnabled=payload.enable||autoEnabled;return {ok:true,data:{status:'official',date:payload.day,count:autoPreview.selected_count}};}
 if(action==='assign-mode'){if(payload.enabled&&!autoEnabled)return {ok:false,error:'Mode auto non autorisé'};autoAssign=payload.enabled===true;return {ok:true,data:true};}
 if(action==='generate'){if(!autoEnabled)return {ok:false,error:'Mode auto non autorisé'};if(!autoOfficial){autoOfficial=true;autoGenerated++;}return {ok:true,data:{status:'official'}};}
 if(action==='assign-day'){if(!autoAssign)return {ok:false,error:'Mode affectation non autorisé'};autoAssigned++;return {ok:true,data:{assigned:1}};}
 if(action==='disable'){autoEnabled=false;autoAssign=false;return {ok:true,data:true};}
 if(action==='limits')return {ok:true,data:true};
 return {ok:false,error:'Action indisponible'};
}
function autoPlanning(refresh,openDirection){
 autoReads.push({refresh:!!refresh,openDirection:openDirection===true,admin:serviceAdmin});
 const legacy={airports:lat.BUNDLED.airports,admin:serviceAdmin,flights:serviceMode==='empty'?[]:serviceRows,mine:[],source:{name:serviceMode==='offline'?'programme intégré au tracker':'programme de la compagnie',generatedAt:Date.now(),autoMode:'non_installé'},error:serviceMode==='offline'?'Hors ligne':''};
 if(autoFixture==='legacy'||autoFixture==='missing')return legacy;
 if(autoFixture==='offline')return {...legacy,flights:[],source:{name:'programme non confirmé',generatedAt:null,autoMode:'inconnu'},error:'Programme daté indisponible'};
 if(autoEnabled&&openDirection===true&&serviceAdmin){
   if(!autoOfficial){autoOfficial=true;autoGenerated++;}
   if(autoAssign&&autoAssigned===0){autoAssigned++;assigned=true;}
 }
 return {...legacy,flights:autoOfficial?effectiveRows():autoEnabled?[]:serviceRows,source:{name:'programme de la compagnie',generatedAt:Date.now(),autoMode:autoOfficial?'auto_official':autoEnabled?'auto_not_generated':'manual_catalogue',autoEnabled,autoAssign,autoNotice:autoOfficial?'Planning Discord existant conservé, non actualisé automatiquement en mode officiel.':''},error:''};
}

let fixtureCatalogue=[];
let fixtureHomeMode='manual',fixtureHomeReads=0;
function fixtureHomeSnapshot(){
 fixtureHomeReads++;const t=Date.now(),d=new Date(t).toISOString().slice(0,10),access=serviceAccess();
 const flight=(number,from,to,type,reg,offset,mins)=>({key:number+'-home-fixture',number,from,to,type,model:type,depEst:t+offset*60000,arrEst:t+(offset+mins)*60000,scheduled:true,official:true,review:false,plannedReg:reg});
 const late=flight('LAT8801','LFPG','LFMN','A321','T-A321',180,95),first=flight('LAT8802','LFPG','EDDF','A359','F-ATRI',60,65),foreign=flight('LAT8803','LFPG','LFRS','B738','T-B738',30,65);
 const planned=x=>({flight:x.number,date:new Date(x.depEst).toISOString().slice(0,10),departure:x.from,arrival:x.to,type:x.type,reg:x.plannedReg,dep_at:new Date(x.depEst).toISOString(),arr_at:new Date(x.arrEst).toISOString(),state:'planned',review:false});
 // Non-overlapping personal assignments; the earlier foreign programme row has no personal match.
 late.depEst=t+240*60000;late.arrEst=t+335*60000;
 let rows=[planned(late),planned(first)],flights=[late,foreign,first],status='confirmed';
 let source={name:'programme de la compagnie',generatedAt:t,autoMode:'auto_official'},error='';
 if(fixtureHomeMode==='manual'){source.autoMode='manual_catalogue';status='non_installé';}
 if(fixtureHomeMode==='pending'){source.autoMode='auto_not_generated';rows=[];flights=[];status='unavailable';}
 if(fixtureHomeMode==='empty')rows=[];
 if(fixtureHomeMode==='review')rows=rows.map(r=>({...r,review:true}));
 if(fixtureHomeMode==='mismatch')rows=rows.map(r=>({...r,reg:'F-OTHER'}));
 if(fixtureHomeMode==='old'){source.generatedAt=t-16*60000;}
 if(fixtureHomeMode==='stale-portal')status='unavailable';
 if(fixtureHomeMode==='offline'){source={name:'programme non confirmé',generatedAt:t,autoMode:'inconnu'};error='Hors ligne';}
 if(fixtureHomeMode==='other-account')access.matricule='LAT000';
 if(fixtureHomeMode==='denied')access.status='denied';
 return {day:d,access,program:{source,flights,assignment:{status,readAt:t,rows,qualifications:[{type:'A359',active:true},{type:'A321',active:true}]},error}};
}
contextBridge.exposeInMainWorld('afv',{
 fixtureHomeMode:v=>{fixtureHomeMode=v;},fixtureHomeReads:()=>fixtureHomeReads,
 homeAssignment:async()=>fixtureHomeSnapshot(),
 fixturePdfViewer:v=>{fixturePdfViewer=!!v;},fixtureServiceReset:()=>{fixturePdfViewer=false;fixtureCatalogue=[];fixtureHomeMode='manual';fixtureHomeReads=0;rosterPlan=null;rosterPublished=null;lateAssigned=null;autoFixture='missing';autoEnabled=false;autoAssign=false;autoOfficial=false;autoRule=false;autoGenerated=0;autoAssigned=0;autoCalls=[];autoReads=[];assignmentMode='missing';assignmentCalls=[];assigned=false;declared=[];qualified=false;serviceMode='ready';serviceAdmin=false;serviceActive=true;serviceFlight=null;serviceDay=null;serviceOwn=false;serviceBookings=[];serviceCalls=[];},fixtureServiceMode:m=>{serviceMode=m;},fixtureServiceAdmin:v=>{serviceAdmin=v;},fixtureServiceActive:v=>{serviceActive=v;},fixtureServiceForeign:()=>{serviceFlight={...serviceRows[0],number:'LAT9999',reg:'F-HLAT'};serviceOwn=false;},fixtureServiceStatus:()=>({calls:serviceCalls,own:serviceOwn,flight:serviceFlight}),

 on:()=>{},init:()=>new Promise(()=>{}),getCareer:async()=>c,getInfos:async()=>info,getMetar:async()=>null,getRadar:async()=>null,mapTraffic:async()=>({status:'unavailable'}),getAchievements:async()=>ach.compute(reports,c),achievementDiscord:async()=>({enabled:false}),
 genGet:async()=>({airports:lat.BUNDLED.airports,hub:'LFPG',hubName:'Paris Charles de Gaulle',day:serviceDay,flight:serviceFlight,ownConfirmed:serviceOwn}),genFlights:async o=>{serviceCalls.push('genFlights');return gen.generate({...o,now});},genDay:async o=>{serviceCalls.push('genDay');return gen.day({...o,now});},genFleet:async()=>({ok:true}),genPick:async f=>{serviceCalls.push('genPick');serviceFlight=f;serviceOwn=true;return f;},fleetTake:async(reg,until)=>{serviceCalls.push('fleetTake');serviceBookings=[{reg,until,mine:true,maint:false,pseudo:person.pilot}];return {ok:true};},loadSimbrief:async()=>{serviceCalls.push('loadSimbrief');return serviceOFP();},pilotServiceSave:async req=>{serviceCalls.push({save:req});if(fixturePdfViewer)return ipcRenderer.invoke('test:service-pdf-save',req);return {ok:true};},pilotServicePdf:async req=>{serviceCalls.push({pdf:req});if(fixturePdfViewer)return ipcRenderer.invoke('test:service-pdf-preview',req);return req.expected?{ok:true,pdfOpened:true,dispatchOpened:true,dispatchFlight:{...req.expected,key:serviceFlight?.key||'',booked:serviceOwn,kind:'assignment'}}:{ok:false,canceled:true};},
 fleetBookings:async()=>({ok:true,list:serviceBookings}),getPlanning:async(refresh,openDirection)=>{let p=autoFixture==='missing'?{airports:lat.BUNDLED.airports,admin:serviceAdmin,flights:serviceMode==='changed'?serviceRows.map((x,i)=>i===0?{...x,to:'LFMN'}:x):serviceMode==='empty'?[]:serviceRows,mine:[],source:{name:serviceMode==='offline'?'programme intégré au tracker':'programme de la compagnie',generatedAt:serviceMode==='stale'?now-20*60000:now,autoMode:'non_installé'},error:serviceMode==='offline'?'Non confirmé':''}:autoPlanning(refresh,openDirection);
 if(lateAssigned)p={...p,flights:[...p.flights,lateAssigned]};const r=assignmentMode==='missing'?null:assignmentFixture('portal'),assignment=r?.ok?{status:'confirmed',readAt:Date.now(),rows:r.data.assignments.map(({pilot,...x})=>x),qualifications:r.data.qualifications,availability:r.data.availability}:{status:'non_installé',readAt:0,rows:[],qualifications:[],availability:[]};return {...p,service:{source:p.source,flights:p.flights,error:p.error||'',assignment}};},hangarGet:async()=>({ok:true,fleet:lateAssigned?autoFleet.map(v=>v.reg===lateAssigned.plannedReg?{...v,location:lateAssigned.from}:v):autoFixture==='missing'?fleet:autoFleet,bookings:serviceBookings,bookingsKnown:true,admin:serviceAdmin,log:[]}),flightRows:async()=>({admin:serviceAdmin,rows:fixtureCatalogue.slice(),source:'serveur',error:''}),
 flightSave:async f=>{if(!serviceAdmin)return {ok:false,error:'Direction seulement'};fixtureCatalogue=fixtureCatalogue.filter(r=>r.number!==f.number);fixtureCatalogue.push({number:f.number,dep_airport:f.from,arr_airport:f.to,dep_utc:f.dep,block_min:f.block,aircraft_type:f.type,days:f.days,active:f.active!==false,note:f.note});return {ok:true};},
 fixtureCatalogueRows:()=>fixtureCatalogue.slice(),
 listLiveries:async()=>({community:'C:\\Fixture\\Community',communityAuto:true,livrees:[{id:'fhlat-fixture',reg:'F-HLAT',type:'A320',name:'Les Ailes Tricolores – A320 IAE',aircraft:'A320',engine:'IAE',image:'assets/livrees/lat-a320-iae-fhlat.jpg',installed:true,version:'1.0'}]}),
 logbookData:async()=>logbook.summary(reports,person,{now,includeDemo:false}),getStats:async()=>({ok:true,stats}),liveGet:async()=>live,
 getUpdate:async()=>({state:'uptodate'}),getChangelog:async()=>[{version:'1.2.2-test.23',date,added:['Carte et rapport (fixture)'],fixed:[],removed:[]}],
 chatGet:async()=>({status:{configured:true,state:'ready',me:{id:'local-me',pseudo:person.pilot,admin:false},online:[{id:'local-me',pseudo:person.pilot,grade:'Pilote'}]},messages:[{id:1,user_id:'local-admin',pseudo:'Direction test',admin:true,created_at:date,body:'Exemple de message local.'},{id:2,user_id:'local-me',pseudo:person.pilot,created_at:new Date(now).toISOString(),body:'Exemple de réponse.'}],rules:'Simulation de test, sans réseau.'}),
 chatStart:async()=>{},isAdmin:async()=>serviceAdmin,assignmentRequest:async(action,payload)=>{const r=assignmentFixture(action,payload);if(action==='portal'&&r.ok)return {...r,service:{status:'confirmed',readAt:Date.now(),rows:r.data.assignments.map(({pilot,...x})=>x),qualifications:r.data.qualifications,availability:r.data.availability}};return r;},fixtureWithdrawalSetup:(slots,failures={})=>{declared=slots.map(x=>({...x}));withdrawalFailures={...failures};assignmentCalls=[];},fixtureWithdrawalRows:()=>declared.map(x=>({...x})),fixtureAssignmentMode:v=>{assignmentMode=v;},fixtureLateServiceMode:v=>{lateServiceMode=v;},fixtureAssignmentCalls:()=>assignmentCalls.slice(),fixtureAssignmentReset:()=>{assignmentCalls=[];declared=[];assigned=false;qualified=false;previewPlan=null;},fixtureOwnAssignment:v=>{assignmentMode='ready';assigned=v===true;qualified=assigned;},autoProgrammeRequest:async(action,payload)=>autoService(action,payload),fixtureAutoMode:v=>{autoFixture=v;},fixtureAutoNoEligible:v=>{autoNoEligible=v===true;},fixtureAutoReset:()=>{autoFixture='missing';autoCalls=[];autoReads=[];autoEnabled=false;autoAssign=false;autoOfficial=false;autoNoEligible=false;autoRule=false;autoPreview=null;autoGenerated=0;autoAssigned=0;},fixtureAutoNextDay:()=>{autoOfficial=false;autoGenerated=0;autoAssigned=0;assigned=false;},fixtureAutoStatus:()=>({calls:autoCalls.slice(),reads:autoReads.slice(),enabled:autoEnabled,autoAssign,official:autoOfficial,generated:autoGenerated,assigned:autoAssigned}),fixtureAutoDay:()=>autoDay,fixtureAutoOfficial:()=>{autoFixture='ready';autoEnabled=true;autoAssign=true;autoOfficial=true;autoRule=true;assignmentMode='ready';assigned=true;qualified=true;},wallGet:async()=>null,voicePreload:()=>{},trayStatus:()=>{},voiceStatus:async()=>({installed:true,name:'Pierre'}),voiceLocalStatus:async()=>({ready:true,supported:true}),uaGet:async()=>({running:false,dir:'C:\\Fixture\\Announcements',auto:false}),uaFiles:async()=>({}),rotationGet:async()=>null,
 operationsGet:async()=>operations.snapshot({now,hangar:{ok:true,fleet},bookings:{ok:true,list:[]},live,stats:{ok:true,stats},program:{source:'serveur',list:lat.BUNDLED.flights}}),operationsHistory:async()=>({ok:true,list:[]}),
 scenesStatus:async()=>({community:null,libs:[],linked:[]}),modernFixture:()=>({c,info,settings,reports}),pilotAccess:async()=>serviceAccess()
});


