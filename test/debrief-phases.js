'use strict';
const A=require('node:assert/strict');
const D=require('../src/debrief');
const { FlightEngine, P }=require('../src/flight');
const { DemoFlight,demoPlan }=require('../src/demo');
const {render}=require('../renderer/debrief');
const {destinationPoint}=require('../src/geo');
const plan={destination:{lat:50,lon:3,icao:'LFXX'}};
let st={},prev=null,now=0;
function obs(p,fields={},jump=1){
  now+=jump;
  let pnt={lat:50,lon:3};
  if(prev&&jump>0)pnt=destinationPoint(prev.lat,prev.lon,90,(prev.gs+(fields.gs??34))/2*jump/3600);
  const t={onGround:true,...pnt,agl:0,alt:0,ias:34,gs:34,vs:0,engOn:true,gearDown:true,simRate:1,...fields};
  D.observe(st,t,now,p,plan,{previous:prev});
  prev=t;
}
const row=p=>D.summary(st).phaseReview.phases[p];
for(let i=0;i<10;i++)obs(P.TAXI);
A.equal(row(P.TAXI).score.favorable,0);
A.equal(row(P.TAXI).score.observed,1);
A.match(row(P.TAXI).checks[0].detail,/9 s au-dessus, sur 9 s évaluées/);
D.breakContinuity(st);prev=null;obs(P.TAXI,{gs:34},20);
A.equal(row(P.TAXI).observed,9);
A.equal(row(P.TAXI).gaps,1);
obs(P.TAXI,{gs:34,simRate:4});obs(P.TAXI,{gs:34});
A.equal(row(P.TAXI).observed,9);
obs(P.TAXI,{gs:34,lon:5});obs(P.TAXI,{gs:34,lon:3}); // jumps
A.equal(row(P.TAXI).observed,9);
A.equal(row(P.TAXI).gaps>=3,true);
obs(P.TAXI,{gs:34,lat:prev.lat,lon:prev.lon}); // frozen moving telemetry
A.equal(row(P.TAXI).observed,9);
obs(P.TAXI,{gs:34},0); // repeated timestamp
A.equal(row(P.TAXI).observed,9);
// Mixed altitude phases never apply the low-altitude speed rule to high cruise.
for(let i=0;i<8;i++)obs(P.CLIMB,{onGround:false,gs:280,ias:265,agl:5000,alt:8000,vs:1000});
A.equal(row(P.CLIMB).score.favorable,0);
A.match(row(P.CLIMB).checks[0].name,/250 kt/);
for(let i=0;i<10;i++)obs(P.CRUISE,{onGround:false,gs:460,ias:265,agl:32000,alt:35000,vs:0});
A.equal(row(P.CRUISE).score,null);
A.match(row(P.CRUISE).rows.find(x=>x.key.startsWith('Altitude')).value,/35000/);
// Approach: independent fresh gates and sustained sink, no flaps/VAPP guessed.
obs(P.APPROACH,{onGround:false,gs:135,ias:140,agl:1010,alt:1500,vs:-1200,gearDown:false});
obs(P.APPROACH,{onGround:false,gs:135,ias:140,agl:990,alt:1500,vs:-1200,gearDown:false});
for(let i=0;i<4;i++)obs(P.APPROACH,{onGround:false,gs:135,ias:140,agl:900-i*80,alt:1400,vs:-1200,gearDown:true});
obs(P.APPROACH,{onGround:false,gs:135,ias:140,agl:510,alt:1100,vs:-600,gearDown:true});
obs(P.APPROACH,{onGround:false,gs:135,ias:140,agl:490,alt:1090,vs:-600,gearDown:true});
A.equal(row(P.APPROACH).score.observed,3);
A.equal(row(P.APPROACH).score.favorable,1);
A.ok(row(P.APPROACH).checks.some(c=>c.name.includes('1000')&&c.status==='review'));
A.ok(row(P.APPROACH).checks.some(c=>c.name.includes('500')&&c.status==='favorable'));
A.ok(row(P.APPROACH).tips.some(t=>t.includes('VAPP')));
// A direct touchdown (MSFS variable, continuous final) is a measured repère.
// A hard arrival roll is not scored as taxi until confirmed actual taxi speed.
obs(P.APPROACH,{onGround:false,gs:135,ias:140,agl:15,alt:15,vs:-800});
st.landing=now+1;obs(P.APPROACH,{gs:125,ias:135,tdVel:-13});
A.equal(row(P.LANDING).checks[0].status,'review');
for(let i=0;i<12;i++)obs(P.LANDING,{gs:35});
A.equal(row(P.LANDING).score.observed,1);
obs(P.LANDING,{gs:20});obs(P.LANDING,{gs:20});
for(let i=0;i<10;i++)obs(P.LANDING,{gs:34});
A.equal(row(P.LANDING).score.observed,2);
A.equal(row(P.LANDING).score.favorable,0);
// Old reports and absent telemetry must never produce a positive score.
st={debrief:{version:2,gates:{},final:{samples:0}}};prev=null;now=0;
A.equal(D.summary(st).phaseReview,null);
A.match(render({debrief:D.summary(st)}),/Analyse par phase non enregistrée/);
for(let i=0;i<12;i++)obs(P.TAXI,{gs:16,simRate:undefined});
A.equal(row(P.TAXI).score,null);
A.equal(row(P.TAXI).observed,0);
// Accelerated/teleported approach / estimated touchdown cannot be graded.
st={};prev=null;now=0;
obs(P.APPROACH,{onGround:false,gs:130,agl:1010,vs:-600,simRate:4});
obs(P.APPROACH,{onGround:false,gs:130,agl:995,vs:-600,simRate:1});
obs(P.APPROACH,{onGround:false,gs:130,agl:510,vs:-600});
obs(P.APPROACH,{onGround:false,gs:130,agl:495,vs:-600,lon:5});
A.equal(row(P.APPROACH).score,null);
st.landing=now+10;obs(P.APPROACH,{tdVel:-13,gs:130},10);
A.equal(row(P.LANDING).score,null);
// Full actual demo engine path, bounded and serializable summary incl. older data.
const engine=new FlightEngine({plan:demoPlan()}),demo=new DemoFlight();
while(!demo.done&&demo.t<15000){const t=demo.step();engine.update(t,t.time);}
const report=engine.report(), review=report.debrief.phaseReview;
A.equal(review.phases.length,9);
A.ok(review.phases.filter(p=>p.observed>0).length>=7);
A.ok(review.phases.some(p=>p.score?.observed>0));
A.ok(review.phases[P.LANDING].checks.some(c=>c.name.includes('toucher')));
const html=render(report);
A.match(html,/Bilan et conseils par phase de vol/);
A.match(html,/Simulation uniquement/);
A.match(html,/Roulage départ/);
A.match(html,/Non noté/);
A.match(html,/repères favorables observés/);
A.ok(!JSON.stringify(engine.stats.debrief).includes('"lat"'));
A.ok(!JSON.stringify(engine.stats.debrief).includes('"lon"'));
A.ok(JSON.stringify(engine.stats.debrief).length<16000);
const restored=JSON.parse(JSON.stringify(engine.stats));
A.deepEqual(D.summary(restored).phaseReview,review);
const malicious=JSON.parse(JSON.stringify(report));
malicious.debrief.phaseReview.phases[0].label='<script>bad</script>';
A.match(render(malicious),/&lt;script&gt;bad/);
A.ok(!render(malicious).includes('<script>bad'));
console.log('DEBRIEF PHASES : moteur/démo complet, repères notés observés, données manquantes, vitesse, interruption, téléportation, accélération, toucher, restauration et confidentialité OK');

