'use strict';
const {contextBridge}=require('electron'),lat=require('../src/lat'),gen=require('../src/generateur'),career=require('../src/career'),logbook=require('../src/logbook-stats'),ach=require('../src/achievements'),operations=require('../src/operations');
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
let fixtureAdmin=false,fixtureProgramMode='live',generationCalls=0;
const official=()=>{const t=Date.now();const mk=(number,from,to,depEst,blockMin,type='A320')=>({key:number+'-fixture',number,callsign:number,from,to,type,depEst,arrEst:depEst+blockMin*60000,blockMin,scheduled:true,cat:'court',model:type,distKm:200,fromName:from,toName:to});return [mk('LAT7601','LFPG','LFQQ',t+60*60000,60),mk('LAT7602','LFQQ','LFPG',t+180*60000,60),mk('LAT7603','LFPG','LFBD',t+280*60000,75)];};
const scheduleFixture=official();
// Isolated in-memory assignment service; never a production RPC.
let assignmentMode='missing',assignmentCalls=[],declared=[],assigned=false,previewPlan=null,qualified=false;
function assignmentFixture(action,payload={}){
 assignmentCalls.push({action,payload});if(assignmentMode==='missing')return {ok:false,error:'Module d’affectation non installé sur le serveur.'};
 const f=scheduleFixture[0],day=new Date(f.depEst).toISOString().slice(0,10);
 const planned={flight:f.number,date:day,departure:f.from,arrival:f.to,dep_at:new Date(f.depEst).toISOString(),arr_at:new Date(f.arrEst).toISOString(),reg:'F-HLAT',type:'A320',pilot:person.matricule,state:'planned',review:false};
 if(action==='portal')return {ok:true,data:{admin:fixtureAdmin,availability:declared.map(x=>({...x})),qualifications:qualified?[{type:'A320',active:true}]:[],assignments:assigned?[planned]:[],...(fixtureAdmin?{pilots:[{matricule:person.matricule,pseudo:person.pilot,qualified:qualified?['A320']:[]}],opted_in:declared.filter(x=>x.active).map(x=>({...x,matricule:person.matricule})),planned:assigned?[planned]:[]}:{})}};
 if(action==='available'){declared.push({id:declared.length+1,departure:payload.departure,starts_at:payload.start,ends_at:payload.end,active:true});return {ok:true,data:declared.length};}
 if(action==='withdraw'){const x=declared.find(a=>a.id===payload.id);if(x)x.active=false;return {ok:true,data:!!x};}
 if(!fixtureAdmin)return {ok:false,error:'Accès Direction non confirmé.'};
 if(action==='qualify'){qualified=payload.active===true;return {ok:true,data:true};}
 if(action==='preview'){previewPlan={date:payload.day,rows:[{...planned,date:payload.day,status:assigned?'planned':'candidate'},{flight:'LAT7602',date:payload.day,departure:'LFQQ',arrival:'LFPG',type:'A320',dep_at:new Date(scheduleFixture[1].depEst).toISOString(),arr_at:new Date(scheduleFixture[1].arrEst).toISOString(),status:'unassigned',reason:'AVION_NON_CONFIRME'}]};return {ok:true,data:previewPlan};}
 if(action==='commit'){if(JSON.stringify(payload.expected)!==JSON.stringify(previewPlan))return {ok:false,error:'Aperçu modifié.'};assigned=true;return {ok:true,data:{assigned:1,date:payload.day}};}
 if(action==='release'){assigned=false;return {ok:true,data:true};}
 return {ok:false,error:'Action indisponible.'};
}
// Isolated auto-programme fixture. No real network, routes, aircraft or assignments.
let autoFixture='legacy',autoCalls=[],autoReads=[],autoEnabled=false,autoAssign=false,autoOfficial=false,autoNoEligible=false,autoRule=false,autoPreview=null,autoGenerated=0,autoAssigned=0;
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
 if(!fixtureAdmin)return {ok:false,error:'Direction non confirmée.'};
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
 autoReads.push({refresh:!!refresh,openDirection:openDirection===true,admin:fixtureAdmin});
 const legacy={airports:lat.BUNDLED.airports,admin:fixtureAdmin,flights:fixtureProgramMode==='empty'?[]:scheduleFixture,mine:[],source:{name:fixtureProgramMode==='offline'?'programme intégré au tracker':'programme de la compagnie',generatedAt:Date.now(),autoMode:'non_installé'},error:fixtureProgramMode==='offline'?'Hors ligne':''};
 if(autoFixture==='legacy'||autoFixture==='missing')return legacy;
 if(autoFixture==='offline')return {...legacy,flights:[],source:{name:'programme non confirmé',generatedAt:null,autoMode:'inconnu'},error:'Programme daté indisponible'};
 if(autoEnabled&&openDirection===true&&fixtureAdmin){
   if(!autoOfficial){autoOfficial=true;autoGenerated++;}
   if(autoAssign&&autoAssigned===0)autoAssigned++;
 }
 return {...legacy,flights:autoOfficial?effectiveRows():autoEnabled?[]:scheduleFixture,source:{name:'programme de la compagnie',generatedAt:Date.now(),autoMode:autoOfficial?'auto_official':autoEnabled?'auto_not_generated':'manual_catalogue',autoEnabled,autoNotice:autoOfficial?'Planning Discord existant conservé, non actualisé automatiquement en mode officiel.':''},error:''};
}
const settings={pilot:person.pilot,simbrief:'',announcements:true,volume:.7,hard1:600,hard2:900,maxVoice:true,voiceEngine:'supertonic',localVoice:'F1',maxVolume:.9,chat:true,liveShare:false,discordFlights:false};
contextBridge.exposeInMainWorld('afv',{
 on:()=>{},init:()=>new Promise(()=>{}),getCareer:async()=>c,getInfos:async()=>info,getMetar:async()=>null,getRadar:async()=>null,mapTraffic:async()=>({status:'unavailable'}),getAchievements:async()=>ach.compute(reports,c),achievementDiscord:async()=>({enabled:false}),
 genGet:async()=>({airports:lat.BUNDLED.airports,hub:'LFPG',hubName:'Paris Charles de Gaulle',day:null,flight:null}),genFlights:async()=>{generationCalls++;throw Error('Générateur interdit dans Planning');},genDay:async()=>{generationCalls++;throw Error('Générateur interdit');},genFleet:async()=>{generationCalls++;throw Error('Générateur interdit');},
 fleetBookings:async()=>({ok:true,list:[]}),getPlanning:async(refresh,openDirection)=>autoPlanning(refresh,openDirection),fixtureSetProgram:v=>{fixtureProgramMode=v},fixtureGenerationCalls:()=>generationCalls,flightRows:async()=>({admin:fixtureAdmin,rows:[]}),hangarGet:async()=>({ok:true,fleet:autoFixture==='legacy'||autoFixture==='missing'?fleet:autoFleet,bookings:[],bookingsKnown:true,admin:false,log:[]}),
 listLiveries:async()=>({community:'C:\\Fixture\\Community',communityAuto:true,livrees:[{id:'fhlat-fixture',reg:'F-HLAT',type:'A320',name:'Les Ailes Tricolores – A320 IAE',aircraft:'A320',engine:'IAE',image:'assets/livrees/lat-a320-iae-fhlat.jpg',installed:true,version:'1.0'}]}),
 logbookData:async()=>logbook.summary(reports,person,{now,includeDemo:false}),getStats:async()=>({ok:true,stats}),liveGet:async()=>live,
 getUpdate:async()=>({state:'uptodate'}),getChangelog:async()=>[{version:'1.2.2-test.20',date,added:['Carte et rapport (fixture)'],fixed:[],removed:[]}],
 chatGet:async()=>({status:{configured:true,state:'ready',me:{id:'local-me',pseudo:person.pilot,admin:false},online:[{id:'local-me',pseudo:person.pilot,grade:'Pilote'}]},messages:[{id:1,user_id:'local-admin',pseudo:'Direction test',admin:true,created_at:date,body:'Exemple de message local.'},{id:2,user_id:'local-me',pseudo:person.pilot,created_at:new Date(now).toISOString(),body:'Exemple de réponse.'}],rules:'Simulation de test, sans réseau.'}),
 chatStart:async()=>{},isAdmin:async()=>fixtureAdmin,fixtureSetAdmin:v=>{fixtureAdmin=v===true;},assignmentRequest:async(action,payload)=>assignmentFixture(action,payload),fixtureAssignmentMode:v=>{assignmentMode=v},fixtureAssignmentCalls:()=>assignmentCalls.slice(),fixtureAssignmentReset:()=>{assignmentCalls=[];declared=[];assigned=false;qualified=false;previewPlan=null;},autoProgrammeRequest:async(action,payload)=>autoService(action,payload),fixtureAutoMode:v=>{autoFixture=v},fixtureAutoNoEligible:v=>{autoNoEligible=v===true},fixtureAutoReset:()=>{autoFixture='missing';autoCalls=[];autoReads=[];autoEnabled=false;autoAssign=false;autoOfficial=false;autoNoEligible=false;autoRule=false;autoPreview=null;autoGenerated=0;autoAssigned=0;},fixtureAutoNextDay:()=>{autoOfficial=false;autoGenerated=0;autoAssigned=0;},fixtureAutoStatus:()=>({calls:autoCalls.slice(),reads:autoReads.slice(),enabled:autoEnabled,autoAssign,official:autoOfficial,generated:autoGenerated,assigned:autoAssigned}),fixtureAutoDay:()=>autoDay,wallGet:async()=>null,voicePreload:()=>{},trayStatus:()=>{},voiceStatus:async()=>({installed:true,name:'Pierre'}),voiceLocalStatus:async()=>({ready:true,supported:true}),uaGet:async()=>({running:false,dir:'C:\\Fixture\\Announcements',auto:false}),uaFiles:async()=>({}),rotationGet:async()=>null,
 operationsGet:async factsOnly=>operations.snapshot({now:Date.now(),hangar:{ok:true,fleet:autoFixture==='legacy'||autoFixture==='missing'?fleet:autoFleet},bookings:{ok:true,list:[]},live:{...live,list:live.list.map(x=>({...x,at:Date.now()}))},stats:{ok:true,stats},program:{source:'serveur',list:lat.BUNDLED.flights},includeRotations:factsOnly!==true}),operationsHistory:async()=>({ok:true,list:[]}),
 scenesStatus:async()=>({community:null,libs:[],linked:[]}),modernFixture:()=>({c,info,settings,reports}),pilotAccess:async()=>({allowed:true,status:'active',matricule:person.matricule,admin:false})
});
