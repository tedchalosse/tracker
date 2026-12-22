'use strict';
const A=require('node:assert/strict'),D=require('../src/debrief'),{destinationPoint}=require('../src/geo'),{render}=require('../renderer/debrief');
const p={lat:50,lon:3},end={...p,ident:'09',other:'27',icao:'LFXX'};
const opposite={...destinationPoint(p.lat,p.lon,90,1.5),ident:'27',other:'09',icao:'LFXX'};
const plan={destination:{...p,icao:'LFXX',rwy:'27'}}; // planned runway deliberately wrong
const x=m=>destinationPoint(p.lat,p.lon,90,m/1852);
let s={bounces:0};
function t(m,agl,ias,vs,ground=false){return {...x(m),agl,ias,vs,gs:135,onGround:ground,gearDown:true,flapsIdx:3,debriefExtraFresh:true,simRate:1};}
let last=null;
const sample=(frame,at,phase=6,runways=[end,opposite])=>{D.observe(s,frame,at,phase,plan,{previous:last,runways});last=frame;};
sample(t(10,1010,145,-1200),1);sample(t(60,990,144,-1200),2);
sample(t(120,970,143,-1200),3);sample(t(180,950,142,-1300),4);sample(t(240,925,141,-1200),5);
sample(t(310,500,140,-800),6);sample(t(375,480,139,-800),7);
sample(t(500,25,138,-600),8);
s.landing=9;sample({...t(570,0,137,0,true),tdVel:-3},9);
let r=D.summary(s);
A.equal(r.final.minIas,138);A.equal(r.final.maxSink,1300);A.equal(r.final.highSinkSeconds,3);A.equal(r.final.gearUpSeconds,0);
A.equal(r.landing.point.runway,'09');A.ok(r.landing.point.fromM<=500&&r.landing.point.toM>=570);A.match(render({debrief:r}),/Zone de toucher estimée.*09/);
A.ok(!JSON.stringify(s).includes('"lat"'),'no GPS coordinates persisted');
const lastAir=t(500,25,138,-600),firstGround=t(570,0,137,0,true);
A.equal(D.touchdownPoint(lastAir,firstGround,5,[end,opposite],plan,lastAir),null);
A.equal(D.touchdownPoint(lastAir,firstGround,1,[end,opposite,end],plan,lastAir),null,'ambiguous parallel axes');
A.equal(D.touchdownPoint(lastAir,{...firstGround,lon:3.1},1,[end,opposite],plan,lastAir),null,'teleport');
A.equal(D.touchdownPoint(lastAir,firstGround,1,[end,opposite],{destination:{...p,icao:'LFYY'}},lastAir),null);
s={};last=null;sample(t(10,1005,155,-700),1);sample(t(40,990,154,-700),2);sample(t(100,970,152,-700),3);
D.breakContinuity(s);last=null;sample(t(160,500,145,-600),30);sample(t(225,480,143,-600),31);
r=D.summary(s);A.equal(r.final.gaps,1);A.equal(r.final.coverage,'partielle');A.equal(r.final.seconds,2);
A.match(render({debrief:r}),/Position du toucher.*Non mesurée/);
console.log('Débriefing précis : étendue IAS/VS, durée dépassée corroborée, interruption, seuil indépendant du plan, ambiguïté et confidentialité OK');
