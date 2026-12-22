'use strict';
// MSFS simulation only. AGL is height above terrain, not runway threshold height.
// Store bounded evidence and the projected touchdown interval, never a GPS trace.
const { distanceNm, bearingDeg } = require('./geo');
const GATES = [1000, 500];
const MAX_GAP_S = 3, MAX_TOUCH_GAP_S = 2;
const rounded = (x, min, max) => Number.isFinite(x) && x >= min && x <= max ? Math.round(x) : null;
const pos = t => t && Number.isFinite(t.lat) && Math.abs(t.lat) <= 90 && Number.isFinite(t.lon) && Math.abs(t.lon) <= 180;
const range = (x, y) => distanceNm(x.lat, x.lon, y.lat, y.lon) * 1852;
const bearing = (x,y) => bearingDeg(x.lat,x.lon,y.lat,y.lon);
const angle = (x,y) => Math.abs(((x-y+540)%360)-180);
const project = (origin,bearingTrue,p) => {
  const dist=range(origin,p), radians=(bearing(origin,p)-bearingTrue)*Math.PI/180;
  return {along:dist*Math.cos(radians), cross:dist*Math.sin(radians)};
};
const newFinal = () => ({ seconds:0, speedSeconds:0, verticalSeconds:0, gearSeconds:0, flapSeconds:0, highSinkSeconds:0, gearUpSeconds:0, flapsZeroSeconds:0, minIas:null, maxIas:null, maxSink:null, samples:0, gaps:0 });
const newState = () => ({ version: 2, gates: {}, previous: null, landing: null, attempts: 0, final:newFinal() });
function evidence(t, now) {
  const selectorFresh = t.debriefExtraFresh === true || (!Number.isFinite(t.simRate) && t.debriefExtraFresh !== false && t.title === 'Démonstration A320');
  return { at: now, agl: rounded(t.agl, -50, 20000), ias: rounded(t.ias, 0, 700), vs: rounded(t.vs, -12000, 12000),
    gs: rounded(t.gs, 0, 1000), gear: typeof t.gearDown === 'boolean' ? t.gearDown : null,
    flaps: selectorFresh && Number.isInteger(t.flapsIdx) && t.flapsIdx >= 0 && t.flapsIdx <= 20 ? t.flapsIdx : null };
}
function nearDestination(t, plan) {
  const d = plan?.destination;
  if (!pos(d) || !pos(t)) return null;
  return distanceNm(t.lat, t.lon, d.lat, d.lon) <= 15;
}
// Only locate a touching interval when two continuous frames move along a
// unique runway axis and both lie within a narrow usable corridor. We infer
// neither an actual runway from the OFP nor precise wheel position from GPS.
function touchdownPoint(previous, current, seconds, ends, plan, ref) {
  if (!pos(previous) || !pos(current) || !pos(plan?.destination) ||
      previous.onGround !== false || current.onGround !== true || nearDestination(current,plan)!==true ||
      !Number.isFinite(seconds) || seconds<=0 || seconds>MAX_TOUCH_GAP_S ||
      ref?.agl==null || ref.agl>100 || ref.agl<0 || !Number.isFinite(current.gs) || current.gs<40 || current.gs>250) return null;
  const displacement=range(previous,current);
  const average=([previous.gs,current.gs].every(Number.isFinite)?(previous.gs+current.gs)/2:current.gs)*.514444;
  if(displacement<8 || displacement>Math.min(300,average*seconds*1.65+18) || displacement<average*seconds*.25) return null;
  const track=bearing(previous,current), fits=[];
  for(const end of Array.isArray(ends)?ends:[]){
    if(!pos(end)||!/^\d{2}[LRC]?$/.test(end.ident||'')||end.icao!==plan.destination.icao)continue;
    const opposite=ends.filter(x=>x.icao===end.icao&&x.ident===end.other&&x.other===end.ident&&pos(x));
    if(opposite.length!==1)continue;
    const length=range(end,opposite[0]), axis=bearing(end,opposite[0]);
    if(length<900||length>6500||angle(track,axis)>12)continue;
    const a=project(end,axis,previous),b=project(end,axis,current);
    // Without verified scene width or displacement of threshold, err toward unknown.
    if(a.along<0||b.along>length||b.along<=a.along||Math.abs(a.cross)>24||Math.abs(b.cross)>24)continue;
    fits.push({runway:end.ident,fromM:Math.floor(a.along/25)*25,toM:Math.ceil(b.along/25)*25,source:'ourairports-bracket'});
  }
  return fits.length===1?fits[0]:null;
}
function finalInterval(f, prev, sample, fresh, approach, usable) {
  if(!prev?.air||!prev.approach||prev.agl==null||prev.agl>1000||prev.agl<0)return;
  if(!fresh||!usable||!approach||sample.agl==null||sample.agl>1000||sample.agl<0){f.gaps++;return;}
  const dt=sample.at-prev.at;f.seconds+=dt;f.samples++;
  if(prev.ias!=null&&sample.ias!=null){
    f.speedSeconds+=dt;f.minIas=Math.min(f.minIas??Infinity,prev.ias,sample.ias);f.maxIas=Math.max(f.maxIas??-Infinity,prev.ias,sample.ias);
  }
  if(prev.vs!=null&&sample.vs!=null){f.verticalSeconds+=dt;f.maxSink=Math.max(f.maxSink??0,-prev.vs,-sample.vs,0);if(prev.vs<-1000&&sample.vs<-1000)f.highSinkSeconds+=dt;}
  if(prev.gear!=null&&sample.gear!=null){f.gearSeconds+=dt;if(!prev.gear&&!sample.gear)f.gearUpSeconds+=dt;}
  if(prev.flaps!=null&&sample.flaps!=null){f.flapSeconds+=dt;if(prev.flaps===0&&sample.flaps===0)f.flapsZeroSeconds+=dt;}
}
function breakContinuity(stats) {
  if(stats.debrief?.version===2){
    if(stats.debrief.previous?.air&&stats.debrief.previous?.approach&&stats.debrief.previous?.agl!=null&&stats.debrief.previous.agl<=1000&&!stats.debrief.landing&&stats.debrief.final)stats.debrief.final.gaps++;
    stats.debrief.previous=null;
  }else if(stats.debrief)stats.debrief.previous=null;
}
function observe(stats, t, now, phase, plan, context={}) {
  if (!Number.isFinite(now) || !t || typeof t.onGround !== 'boolean') return;
  if(stats.debrief?.version===1)stats.debrief={...stats.debrief,version:2,final:newFinal()};
  const st = stats.debrief?.version === 2 ? stats.debrief : (stats.debrief = newState());
  const usable = !Number.isFinite(t.simRate) || (t.simRate >= .9 && t.simRate <= 1.1);
  const sample = evidence(t, now);
  const prev = st.previous;
  const fresh = prev && now > prev.at && now - prev.at <= MAX_GAP_S;
  if (prev && now <= prev.at) return;
  const nearby = nearDestination(t, plan);
  const approach = (phase === 5 || phase === 6) && nearby !== false;
  function resetAttempt(){st.gates={};st.final=newFinal();st.attempts+=1;}
  if (!t.onGround && usable && approach && sample.agl != null && sample.agl >= 0 && sample.agl <= 3000) {
    if (fresh && prev.air && prev.agl > 1500 && sample.agl > prev.agl && prev.vs > 500 && sample.vs > 500 && (Object.keys(st.gates).length||st.final.samples)) resetAttempt();
    if (fresh && prev.air && prev.approach && prev.agl != null && sample.vs != null && sample.vs < -100 && sample.agl < prev.agl) {
      for (const gate of GATES) {
        if (prev.agl > gate && sample.agl <= gate && gate - sample.agl <= 150 && prev.agl - gate <= 150) {
          if (gate === 1000 && st.gates[500]) resetAttempt();
          st.gates[gate] = { ...sample, destinationNearby: nearby };
        }
      }
    }
  }
  if(!st.landing&&!t.onGround)finalInterval(st.final,prev,sample,fresh,approach,usable);
  if (!st.landing && stats.landing === now && t.onGround) {
    // Landing frame itself is not part of the continuous airborne interval.
    if(prev?.air&&prev.approach&&prev.agl!=null&&prev.agl<=1000&&(!fresh||!usable))st.final.gaps++;
    const td = rounded(Math.abs(t.tdVel) * 60, 7, 12000);
    const ref = fresh && prev.air && prev.vs != null ? prev : null;
    st.landing = { at: now, source: usable && td != null ? 'sim-touchdown' : usable && ref ? 'last-airborne' : 'unknown',
      rate: usable && td != null ? -td : usable && ref ? -Math.abs(ref.vs) : null,
      ias: usable && fresh && prev.air ? prev.ias : null, gs: usable && fresh && prev.air ? prev.gs : null,
      point: usable && fresh && prev.air ? touchdownPoint(context.previous,t,now-prev.at,context.runways,plan,prev) : null };
  }
  st.previous = usable ? { ...sample, air: !t.onGround, approach } : null;
}
function summary(s) {
  const st = s.debrief?.version === 1 || s.debrief?.version === 2 ? s.debrief : newState();
  const gates = GATES.map(height => {
    const r = st.gates?.[height];
    return { height, sample: r ? { agl: r.agl, ias: r.ias, vs: r.vs, gear: r.gear, flaps: r.flaps, destinationNearby: r.destinationNearby } : null };
  });
  const landing = st.landing ? { rate: st.landing.rate, source: st.landing.source, ias: st.landing.ias, gs: st.landing.gs, point:st.landing.point||null } : null;
  const bounceCount = Number.isInteger(s.bounces) && st.landing ? s.bounces : null;
  const f=st.final||newFinal(), round=x=>Math.round(x);
  const final=f.samples?{seconds:round(f.seconds),samples:f.samples,gaps:f.gaps,coverage:gates.every(g=>g.sample?.destinationNearby===true)&&landing&&f.gaps===0?'repères-mesurés':'partielle',
    speedSeconds:round(f.speedSeconds),minIas:f.minIas,maxIas:f.maxIas,verticalSeconds:round(f.verticalSeconds),maxSink:f.maxSink,highSinkSeconds:round(f.highSinkSeconds),
    gearSeconds:round(f.gearSeconds),gearUpSeconds:round(f.gearUpSeconds),flapSeconds:round(f.flapSeconds),flapsZeroSeconds:round(f.flapsZeroSeconds)}:null;
  const tips = [];
  for (const { height, sample: r } of gates) {
    if (!r) continue;
    if (r.gear === false) tips.push(`À ${height} ft AGL, la commande de train était rentrée. Revois le timing de configuration dans le simulateur.`);
    if (r.vs != null && r.vs < -1000) tips.push(`À ${height} ft AGL, la descente dépassait 1 000 ft/min. Revois la gestion d’énergie et la trajectoire finale.`);
    if (r.flaps === 0) tips.push(`À ${height} ft AGL, le sélecteur volets indiquait 0. Vérifie la configuration prévue pour cet avion.`);
  }
  if(final?.highSinkSeconds>=3)tips.unshift(`Sous 1 000 ft AGL, descente > 1 000 ft/min pendant environ ${final.highSinkSeconds} s observées. Revois le profil final.`);
  if (landing && landing.rate != null && Math.abs(landing.rate) > 600) tips.push('Toucher marqué : travaille l’arrondi et la gestion de la vitesse en courte finale dans MSFS.');
  if (bounceCount > 0) tips.push(`${bounceCount} rebond(s) enregistré(s) : revois la gestion de l’arrondi et la remise de gaz en cas de rebond important.`);
  if (s.overspeed250 > 0) tips.push('Alerte de vitesse sous 10 000 ft détectée : surveille les restrictions et les clairances de vitesse de ton simulateur.');
  if (!gates.some(g => g.sample)) tips.push('Aucun passage AGL exploitable : garde le suivi connecté pendant toute la finale à vitesse de simulation normale.');
  else if (gates.some(g => !g.sample)) tips.push('Un des deux repères AGL n’a pas été mesuré : données incomplètes, aucune validation globale.');
  if (!tips.length) tips.push('Aucun écart parmi les indicateurs observés. Revois aussi la vitesse cible, la configuration, le guidage et les limites propres à ton avion : ces données ne sont pas toutes disponibles.');
  return { version: 2, gates, landing, final,bounceCount, tips: [...new Set(tips)].slice(0, 8), previousAttemptCount: st.attempts || 0 };
}
module.exports = { observe, summary, touchdownPoint, breakContinuity };
