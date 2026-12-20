'use strict';
const assert=require('node:assert/strict');
const {sceneDepartureRoute}=require('../src/departure-taxi');
const ap={icao:'LFPG',lat:49.01,lon:2.55};
const points=[{lat:49.01,lon:2.55},{lat:49.011,lon:2.55},{lat:49.012,lon:2.55},{lat:49.013,lon:2.55},{lat:49.014,lon:2.55}];
const plan={callsign:'LAT5403',origin:{icao:'LFPG'},destination:{icao:'EDDB'},generatedAt:44};
const assigned={callsign:'LAT5403',kind:'dep',from:'atc-lat',rwy:'26R',via:['G4','G','TL1','E7'],crossings:[]};
const data={app:'ATC',schema:1,source:'msfs',callsign:plan.callsign,origin:'LFPG',dest:'EDDB',generatedAt:44,rwy:'26R',
  threshold:points.at(-1),holdingConfirmed:true,points,names:['G4','G','TL1','E7'],
  via:assigned.via.map(twy=>({twy})),ways:[]};
const run=(d=data,a=assigned)=>sceneDepartureRoute(d,plan,a,ap,points[0]);
const out=run();assert.equal(out.source,'msfs');assert.equal(out.route.approx,false);assert.deepEqual(out.route.path,points);
const indicative=run({...data,holdingConfirmed:false});assert.equal(indicative.source,'msfs');assert.equal(indicative.route.approx,true);assert.equal(indicative.route.holdingConfirmed,false);assert.deepEqual(indicative.route.path,points);
assert.equal(run({...data,holdingConfirmed:undefined}),null);
assert.equal(run({...data,generatedAt:43}),null);
assert.equal(run({...data,rwy:'26L'}),null);
assert.equal(run({...data,names:['G4','G','TL1','R'] }),null);
assert.equal(run(data,{...assigned,via:['G4','G','E7']}),null);
assert.equal(run(data,{...assigned,from:'beyondatc'}),null);
assert.equal(run({...data,points:[...points,{lat:49.015,lon:2.55}],names:[...data.names,'R']}),null);
console.log('Scène MSFS au départ : G4/G/TL1/E7, piste, OFP et voies confirmés, aucun raccord inventé.');
