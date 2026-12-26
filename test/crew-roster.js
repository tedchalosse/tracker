'use strict';
const assert=require('node:assert/strict'),ui=require('../renderer/crew-roster'),api=require('../src/assignment-portal');
const now=Date.parse('2026-12-24T12:20:00Z');
assert.equal(ui.dates(now).length,14);assert.equal(ui.dates(now)[13],'2027-01-06');
const days=['2026-12-25','2026-12-26','2027-01-01'];let slots=ui.slots(days,'LFPG','08:00','20:00',now);
assert.equal(slots.length,3);assert.equal(api.args('calendar',{slots})[0],'lat_roster_calendar');
assert.equal(ui.slots(days,'LFPG','05:00','22:00',now),null);assert.equal(ui.slots(['2026-12-24'],'LFPG','08:00','20:00',now)[0].start,'2026-12-24T12:21:00Z');
const adjusted=ui.planSlots(['2026-12-24','2026-12-25'],'LFPG','08:00','20:00',now);assert.equal(adjusted.slots.length,2);assert.equal(adjusted.adjusted.length,1);assert.equal(adjusted.slots[1].start,'2026-12-25T08:00:00Z');assert.match(ui.adjustmentNote(adjusted),/12:21Z/);
const expired=ui.planSlots(['2026-12-24','2026-12-25'],'LFPG','08:00','12:00',now);assert.deepEqual(expired.skipped,['2026-12-24']);assert.equal(expired.slots[0].start,'2026-12-25T08:00:00Z');assert.equal(ui.planSlots(['2026-12-24'],'LFPG','08:00','12:00',now).slots.length,0);
assert.match(ui.savedAvailability({availability:[{active:true,departure:'LFPG',starts_at:'2026-12-25T08:00:00Z',ends_at:'2026-12-25T20:00:00Z'}]},now),/25\/12 · LFPG/);assert.match(ui.savedAvailability({availability:[]},now),/Aucun créneau actif/);
assert.match(ui.calendar(now),/rosterCalendarStatus/);
const mixed=ui.reconcileSlots(ui.planSlots(['2026-12-24','2026-12-25','2026-12-26'],'LFPG','15:00','20:00',now),{availability:[{active:true,departure:'LFPG',starts_at:'2026-12-25T08:00:00Z',ends_at:'2026-12-25T20:00:00Z'},{active:true,departure:'LFPG',starts_at:'2026-12-26T14:00:00Z',ends_at:'2026-12-26T16:00:00Z'}]});assert.equal(mixed.slots.length,1);assert.deepEqual(mixed.covered,['2026-12-25']);assert.deepEqual(mixed.conflicts,['2026-12-26']);assert.match(ui.adjustmentNote(mixed),/déjà couvert/);assert.match(ui.adjustmentNote(mixed),/en conflit/);assert.equal(ui.slots(['2026-12-25','2026-12-25'],'LFPG','08:00','20:00',now),null);
assert.equal(ui.slots(['2026-12-25'],'LFPG','23:00','08:00',now)[0].end,'2026-12-26T08:00:00Z');assert.equal(ui.slots(days,'LFPG','23:00','23:00',now),null);assert.equal(ui.slots(days,'LFPG','24:00','25:00',now),null);assert.equal(ui.slots(days,'<A>','08:00','20:00',now),null);
assert.equal(api.args('calendar',{slots:[{...slots[0],end:'2028-01-01T10:00:00Z'}]}),null);
assert.equal(api.args('roster-preview',{first:'2026-12-25',last:'2027-01-15'}),null);
const p={first:'2026-12-25',last:'2026-12-26',mode:'forecast',rows:[{date:'2026-12-25',flight:'LAT101',departure:'LFPG',arrival:'LFMN',type:'A320',reg:'F-HLAT',pilot:'LAT001',dep_at:'2026-12-25T09:00:00Z',arr_at:'2026-12-25T10:30:00Z',presentation:'2026-12-25T08:15:00Z',release_at:'2026-12-25T11:00:00Z',status:'forecast'},{date:'2026-12-25',flight:'LAT102',departure:'LFMN',arrival:'LFPG',type:'A320',reg:'F-HLAT',pilot:'LAT001',dep_at:'2026-12-25T12:00:00Z',arr_at:'2026-12-25T13:30:00Z',presentation:'2026-12-25T08:15:00Z',release_at:'2026-12-25T14:00:00Z',status:'forecast'}]};
assert.equal(api.args('roster-publish',{first:p.first,last:p.last,expected:p})[0],'lat_roster_publish');assert.equal(api.args('roster-publish',{first:p.first,last:p.last,expected:{...p,first:'2026-12-26'}}),null);
const html=ui.table({...p,published:true});assert.match(html,/LAT101/);assert.match(html,/LAT102/);assert.match(html,/08:15Z – 14:00Z/);assert.match(html,/Aucun service publié/);assert.doesNotMatch(html,/LAT001/);assert.match(ui.table(p,true),/LAT001/);assert.match(ui.table({published:false}),/Aucun planning/);assert.doesNotMatch(ui.table({...p,published:true,rows:[{...p.rows[0],flight:'<script>'}]}),/<script>/);

const obsolete={...p,published:true,rows:[{...p.rows[0],review:true},p.rows[1]]};
assert.equal(ui.obsoletePublished(obsolete),true);
assert.equal(ui.obsoletePublished({...p,published:true}),false);
assert.match(ui.table(obsolete),/Ancien planning incompatible écarté/);
assert.match(ui.table(obsolete),/Recalculer mon planning/);
assert.doesNotMatch(ui.table(obsolete),/LAT101|LAT102|data-roster="pdf"/);
assert.match(ui.table(obsolete,true,true),/LAT101/); // Direction retains published history
const freshEmpty={first:p.first,last:p.last,published:false,mode:'personal-preview',rows:[]};
assert.match(ui.table(freshEmpty),/Aucun service futur compatible/);
assert.doesNotMatch(ui.table(freshEmpty),/LAT101|LAT102/);
assert.match(ui.table({...freshEmpty,rows:[p.rows[0]]}),/Mon planning prévisionnel recalculé · non publié/);
assert.match(ui.table({...freshEmpty,rows:[p.rows[0]]}),/LAT101/);

console.log('PASS elapsed portion clipped, ended dates skipped without blocking other days, explicit saved slots, calendar and roster validation');

assert.match(ui.calendar(now),/Voler maintenant/);
assert.match(ui.table({...p,published:true},true,true),/tous les pilotes/);
assert.equal(api.args('roster-all')[0],'lat_roster_read_direction');
assert.equal(api.args('late-preview',{departure:'LFPG',after:'2026-12-24T13:30:00Z'})[0],'lat_late_preview');
assert.equal(api.args('late-preview',{departure:'<bad>',after:'2026-12-24T13:30:00Z'}),null);
assert.equal(api.args('park-confirm',{reg:'F-ATRC',airport:'LFPG',stateAt:'2026-12-23T09:30:01.123456+00:00'})[0],'lat_late_confirm_parked');
assert.equal(api.args('late-confirm',{departure:'LFPG',after:'2026-12-24T13:30:00Z',expected:[]}),null);

const continued={continuation:true,departure:'LFRS',service_reg:'F-ATRC',service_end:'2026-12-24T20:00:00Z',rows:[{flight:'LAT1073',departure:'LFRS',arrival:'LFPG',dep_at:'2026-12-24T17:50:00Z',arr_at:'2026-12-24T18:55:00Z',reg:'F-ATRC',type:'A320',return_to_base:true}]};
const h=ui.lateResults(continued);assert.match(h,/Continuation de service depuis LFRS/);assert.match(h,/même déclaration de disponibilité/);assert.match(h,/retour à la base/);assert.match(h,/LAT1073/);
assert.match(ui.lateResults({...continued,rows:[],reason:'SERVICE_ESCALE',ready_at:'2026-12-24T17:30:00Z'}),/17:30Z/);
assert.match(ui.lateResults({...continued,rows:[],reason:'ARRIVEE_NON_CONFIRMEE'}),/carnet du hangar/);
assert.doesNotMatch(ui.lateResults({...continued,departure:'<svg>'}),/<svg>/);

const first={date:'2026-12-24',flight:'LAT3116',departure:'LFPG',arrival:'EGLL',type:'A320',reg:'F-HLAT',dep_at:'2026-12-24T13:00:00Z',arr_at:'2026-12-24T14:15:00Z',occupied_until:'2026-12-24T15:00:00Z'};
const second={date:first.date,flight:'LAT3117',departure:'EGLL',arrival:'LFPG',type:first.type,reg:first.reg,dep_at:'2026-12-24T15:46:00Z',arr_at:'2026-12-24T17:01:00Z',occupied_until:'2026-12-24T17:46:00Z',status:'forecast',escale_min:91};
const night={status:'invitation',flight:'LAT3208',departure:'LFPG',arrival:'OMDB',reg:'F-ATRI',type:'A359',dep_at:'2026-12-24T20:30:00Z',arr_at:'2026-12-25T03:10:00Z',start:'2026-12-24T19:45:00Z',end:'2026-12-25T05:10:00Z',rest_until:'2026-12-25T17:40:00Z',conflict:true};
const service={rows:[first],rotation_previews:[{first_index:0,legs:[second],slot_end:'2026-12-24T20:00:00Z'}],night_offer:night};
assert.deepEqual(ui.projectedLegs(service,first,0),[second]);
assert.match(ui.lateResults(service),/Service prévisionnel · 2 secteurs/);
assert.match(ui.lateResults(service),/LAT3117/);
assert.match(ui.lateResults(service),/Escale 91 min/);
assert.match(ui.lateResults(service),/ni affectés ni réservés/);
assert.match(ui.lateResults(service),/Es-tu disponible pour un service long-courrier de nuit/);
assert.match(ui.lateResults(service),/25 03:10Z|12-25 03:10Z/);
assert.match(ui.lateResults(service),/Créneau existant en conflit/);
assert.equal((ui.lateResults(service).match(/data-roster="late-confirm"/g)||[]).length,1);
assert.deepEqual(ui.projectedLegs({...service,rotation_previews:[{first_index:0,legs:[{...second,reg:'F-OTHER'}],slot_end:'2026-12-24T20:00:00Z'}]},first,0),[]);
assert.deepEqual(ui.projectedLegs({...service,rotation_previews:[{first_index:0,legs:[second],slot_end:'2026-12-24T17:00:00Z'}]},first,0),[]);
assert.equal(ui.nightOffer({...service,night_offer:{...night,type:'A320'}}),null);
assert.equal(ui.nightOffer({...service,night_offer:{...night,end:'2026-12-26T05:10:00Z'}}),null);
assert.deepEqual(api.args('late-service-preview',{departure:'LFPG',after:'2026-12-24T13:30:00Z'}),['lat_late_service_preview',{p_departure:'LFPG',p_after:'2026-12-24T13:30:00Z'}]);
(async()=>{
 const calls=[];const chat={session:async()=>{},sb:{rpc:async(name,p)=>{calls.push([name,p]);return name==='lat_late_service_preview'?{error:{code:'PGRST202'}}:{data:{rows:[first]}};}}};
 const out=await api.request(chat,'late-service-preview',{departure:'LFPG',after:'2026-12-24T13:30:00Z'});
 assert.deepEqual(out,{ok:true,data:{rows:[first],service_forecast_unavailable:true}});assert.match(ui.lateResults(out.data),/Les rotations prévisionnelles nécessitent l’activation du module serveur/);assert.match(ui.lateResults(out.data),/Confirmer et préparer ce départ/);assert.deepEqual(calls.map(x=>x[0]),['lat_late_service_preview','lat_late_preview']);
 console.log('PASS new read-only service preview, first-only confirm, projected legs and explicit night invitation fallback');
})().catch(err=>{console.error(err);process.exitCode=1;});

assert.equal(ui.dayAvailability(null,'2026-12-25',now),null);
assert.deepEqual(ui.dayAvailability({availability:[]},'2026-12-25',now),[]);
assert.deepEqual(ui.dayAvailability({availability:[{active:true,departure:'LFPG',starts_at:'2026-12-25T19:45:00Z',ends_at:'2026-12-26T05:30:00Z'},{active:false,departure:'LFPG',starts_at:'2026-12-25T09:00:00Z',ends_at:'2026-12-25T20:00:00Z'}]},'2026-12-25',now),['LFPG · 19:45Z – 12-26 05:30Z']);
