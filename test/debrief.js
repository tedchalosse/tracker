'use strict';
const assert = require('node:assert/strict');
const fs = require('fs');
const { FlightEngine, P } = require('../src/flight');
const { demoPlan, DemoFlight } = require('../src/demo');
const { observe, summary } = require('../src/debrief');
const { render } = require('../renderer/debrief');
function demo(hardLanding) {
  const d = new DemoFlight({hardLanding}), e = new FlightEngine({plan:demoPlan()});
  while (!d.done && d.t < 15000) { const t=d.step(); e.update(t,t.time); }
  return e.report();
}
const normal = demo(false), hard = demo(true);
assert.equal(normal.debrief.gates[0].sample.gear,true);
assert.equal(normal.debrief.gates[1].sample.vs,-600);
assert.equal(normal.debrief.landing.rate,-170);
assert.equal(normal.debrief.landing.source,'sim-touchdown');
assert.equal(hard.debrief.landing.rate,-780);
assert(hard.debrief.tips.some(x=>x.includes('Toucher marqué')));
assert.match(render(normal),/Commande train.*Sortie/);
assert.match(render(hard),/Toucher marqué/);
const state={bounces:0};
const t={onGround:false,lat:43.65,lon:7.21,ias:160,gs:170,vs:-1500,gearDown:false,flapsIdx:0,debriefExtraFresh:false,simRate:1};
const obs=(at,agl,other={})=>observe(state,{...t,...other,agl},at,P.APPROACH,demoPlan());
obs(1,1015);obs(1,995); // repeated timestamp, not a second sample
assert.equal(summary(state).gates[0].sample,null);
obs(2,980);
let r=summary(state);
assert.equal(r.gates[0].sample.flaps,null); // stale auxiliary SimConnect data -> unknown, not zero
assert.equal(r.gates[0].sample.gear,false);
assert(r.tips.some(x=>x.includes('commande de train')));
assert(r.tips.some(x=>x.includes('1 000 ft/min')));
obs(3,530);obs(12,490); // gap/disconnect
assert.equal(summary(state).gates[1].sample,null);
obs(13,520,{simRate:4});obs(14,480); // accelerated sample cannot qualify
assert.equal(summary(state).gates[1].sample,null);
obs(15,520);obs(16,499,{debriefExtraFresh:true,flapsIdx:3});
assert.equal(summary(state).gates[1].sample.flaps,3);
// a newly observed climb followed by a second approach invalidates first attempt gate evidence
obs(17,1510,{vs:900});obs(18,1540,{vs:900});
assert.equal(summary(state).gates[0].sample,null);
assert.equal(summary(state).previousAttemptCount,1);
obs(19,1005);obs(20,985,{gearDown:true,vs:-650});
assert.equal(summary(state).gates[0].sample.gear,true);
state.landing=30;obs(30,0,{onGround:true,tdVel:0});
assert.equal(summary(state).landing.source,'unknown');
assert.equal(summary(state).landing.rate,null); // no invented touchdown velocity across gap
assert.match(render({debrief:summary(state)}),/Source non vérifiée/);
assert.match(render({}),/Mesures d’approche non enregistrées/);
assert.match(render({debrief:{version:1,tips:['<script>alert(1)</script>']}}),/&lt;script&gt;/);
// Recovery serialises stats, including bounded gate evidence. No interpolation across resumed gap.
const restored=JSON.parse(JSON.stringify(state));
assert.equal(summary(restored).gates[0].sample.gear,true);
assert(!JSON.stringify(state).includes('lat')); // no telemetry track or privacy-sensitive path persisted
const index = fs.readFileSync(require.resolve('../renderer/index.html'),'utf8');
const app = fs.readFileSync(require.resolve('../renderer/app.js'),'utf8');
assert(index.indexOf('src="debrief.js"')<index.indexOf('src="app.js"'));
assert(app.includes('DebriefView.render(r)'));
console.log('DEBRIEF : vrai moteur/démo, mesures AGL fraîches, remise de gaz, données absentes, toucher, restauration et renderer OK');
