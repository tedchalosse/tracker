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

// Analyse locale par phase. Les intervalles sont bornés et corroborés par deux
// trames fraîches, à vitesse de simulation normale. Aucun trajet GPS ni donnée
// nominative supplémentaire dans les rapports ou dans le checkpoint.
const PHASE_LABELS = ['Boarding', 'Roulage départ', 'Décollage', 'Montée', 'Croisière', 'Descente', 'Approche', 'Atterrissage', 'Parking'];
const phaseBucket = () => ({ seconds:0, intervals:0, gaps:0, groundSeconds:0, airSeconds:0, stoppedSeconds:0, enginesOffSeconds:0, taxiSeconds:0, taxiFastSeconds:0, taxiRun:0, taxiMaxRun:0, taxiMax:null, lowSeconds:0, lowFastSeconds:0, lowRun:0, lowMaxRun:0, minIas:null, maxIas:null, minAlt:null, maxAlt:null, maxClimb:null, maxSink:null });
const phaseFinal = () => ({ verticalSeconds:0, highSinkSeconds:0 });
const newPhaseReview = () => ({ version:1, bins:PHASE_LABELS.map(phaseBucket), previous:null, arrivalTaxi:false, final:phaseFinal() });
function phaseReview(st) {
  if(st.phaseReview?.version!==1||!Array.isArray(st.phaseReview.bins)||st.phaseReview.bins.length!==PHASE_LABELS.length)st.phaseReview=newPhaseReview();
  return st.phaseReview;
}
const isNormalRate = t => Boolean(t && (Number.isFinite(t.simRate) ? t.simRate>=.9&&t.simRate<=1.1 : t.title==='Démonstration A320'));
function phaseFresh(previous,current,prevFrame,now) {
  if(!previous||!current||!prevFrame||!Number.isFinite(now)||!isNormalRate(current)||!pos(current)||!pos(prevFrame))return false;
  const dt=now-previous.at;
  if(dt<=0||dt>MAX_GAP_S||!Number.isFinite(current.gs)||!Number.isFinite(prevFrame.gs)||current.gs<0||prevFrame.gs<0||current.gs>1000||prevFrame.gs>1000)return false;
  // Refuser une téléportation, même si les deux horodatages sont récents.
  const expected=(current.gs+prevFrame.gs)/2*dt/3600, moving=distanceNm(current.lat,current.lon,prevFrame.lat,prevFrame.lon);
  const allowed=Math.max(.15,expected*2+.05);
  // Une position figée à vitesse sol non nulle n'est pas une nouvelle preuve de roulage/vol.
  return moving<=allowed&&!(expected>.004&&moving<expected*.15);
}
const endRun = b => {b.taxiRun=0;b.lowRun=0;};
function breakPhaseReview(st) {
  const r=st?.phaseReview;
  if(r?.version!==1||!r.previous)return;
  const b=r.bins?.[r.previous.phase];
  if(b){b.gaps++;endRun(b);}
  r.previous=null;
  r.arrivalTaxi=false;
}
const isGroundPhase = p => [0,1,7,8].includes(p);
const isAirPhase = p => [3,4,5,6].includes(p);
function observePhase(st,t,now,phase,context,nearby) {
  if(!Number.isInteger(phase)||phase<0||phase>=PHASE_LABELS.length)return;
  const r=phaseReview(st),prev=r.previous;
  if(prev&&now<=prev.at)return;
  const rate=isNormalRate(t), s={at:now,phase,ground:t.onGround,gs:rounded(t.gs,0,1000),ias:rounded(t.ias,0,700),alt:rounded(t.alt,-1500,60000),agl:rounded(t.agl,-50,60000),vs:rounded(t.vs,-12000,12000),engOn:typeof t.engOn==='boolean'?t.engOn:null,nearby};
  const valid=phaseFresh(prev,t,context.previous,now);
  if(prev&&!valid){const b=r.bins[prev.phase];b.gaps++;endRun(b);r.arrivalTaxi=false;}
  if(prev&&prev.phase!==phase){endRun(r.bins[prev.phase]);r.arrivalTaxi=false;}
  if(phase===7&&!s.ground)r.arrivalTaxi=false;
  // Après le toucher, n'évaluer le roulage qu'après un ralentissement observé.
  if(phase===7&&valid&&prev.phase===7&&prev.ground&&s.ground&&prev.gs!=null&&s.gs!=null&&prev.gs<25&&s.gs<25)r.arrivalTaxi=true;
  const b=r.bins[phase];
  if(valid&&prev.phase===phase&&prev.ground===s.ground&&(!isGroundPhase(phase)||s.ground)&&(!isAirPhase(phase)||!s.ground)) {
    const dt=now-prev.at; b.seconds+=dt;b.intervals++;
    if(s.ground){
      b.groundSeconds+=dt;
      if(prev.gs!=null&&s.gs!=null&&prev.gs<1&&s.gs<1){b.stoppedSeconds+=dt;if(prev.engOn===false&&s.engOn===false)b.enginesOffSeconds+=dt;}
    }else{
      b.airSeconds+=dt;
      if(prev.ias!=null&&s.ias!=null){b.minIas=Math.min(b.minIas??Infinity,prev.ias,s.ias);b.maxIas=Math.max(b.maxIas??-Infinity,prev.ias,s.ias);}
      if(prev.alt!=null&&s.alt!=null){b.minAlt=Math.min(b.minAlt??Infinity,prev.alt,s.alt);b.maxAlt=Math.max(b.maxAlt??-Infinity,prev.alt,s.alt);}
      if(prev.vs!=null&&s.vs!=null){b.maxClimb=Math.max(b.maxClimb??0,prev.vs,s.vs,0);b.maxSink=Math.max(b.maxSink??0,-prev.vs,-s.vs,0);}
    }
    const taxi=(phase===1||(phase===7&&r.arrivalTaxi))&&s.ground&&prev.gs!=null&&s.gs!=null&&prev.gs>=3&&s.gs>=3&&prev.gs<40&&s.gs<40;
    if(taxi){
      b.taxiSeconds+=dt;b.taxiMax=Math.max(b.taxiMax??0,prev.gs,s.gs);
      if(prev.gs>30&&s.gs>30){b.taxiFastSeconds+=dt;b.taxiRun+=dt;b.taxiMaxRun=Math.max(b.taxiMaxRun,b.taxiRun);}
      else b.taxiRun=0;
    }else b.taxiRun=0;
    const low=!s.ground&&[3,4,5,6].includes(phase)&&prev.alt!=null&&s.alt!=null&&prev.agl!=null&&s.agl!=null&&prev.alt<10000&&s.alt<10000&&prev.agl>1500&&s.agl>1500&&prev.ias!=null&&s.ias!=null;
    if(low){
      b.lowSeconds+=dt;
      if(prev.ias>255&&s.ias>255){b.lowFastSeconds+=dt;b.lowRun+=dt;b.lowMaxRun=Math.max(b.lowMaxRun,b.lowRun);}
      else b.lowRun=0;
    }else b.lowRun=0;
    if([5,6].includes(phase)&&!s.ground&&prev.nearby===true&&s.nearby===true&&prev.agl!=null&&s.agl!=null&&prev.agl>=0&&s.agl>=0&&prev.agl<=1000&&s.agl<=1000&&prev.vs!=null&&s.vs!=null){
      r.final.verticalSeconds+=dt;
      if(prev.vs<-1000&&s.vs<-1000)r.final.highSinkSeconds+=dt;
    }
  }else if(prev&&prev.phase===phase)endRun(b);
  r.previous=rate&&pos(t)&&s.gs!=null?s:null;
}
function phaseSummary(st,s) {
  const r=st.phaseReview;
  if(!r||r.version!==1||!Array.isArray(r.bins)||r.bins.length!==PHASE_LABELS.length)return null;
  const round=v=>Math.round(v), out=[];
  const measured=(key,value)=>({key,value});
  for(let i=0;i<PHASE_LABELS.length;i++){
    const b=r.bins[i]||phaseBucket(), rows=[], checks=[], tips=[];
    const flag=(name,good,detail)=>checks.push({name,status:good?'favorable':'review',detail});
    if(b.seconds>0){
      rows.push(measured('Durée suivie',round(b.seconds)+' s'));
      if(b.gaps)rows.push(measured('Interruptions',String(b.gaps)));
      if(b.minIas!=null&&b.maxIas!=null)rows.push(measured('IAS min – max',b.minIas+' – '+b.maxIas+' kt'));
      if(b.minAlt!=null&&b.maxAlt!=null)rows.push(measured('Altitude min – max',b.minAlt+' – '+b.maxAlt+' ft'));
      if([0,8].includes(i)){
        rows.push(measured('Immobile',round(b.stoppedSeconds)+' s observées'));
        if(b.enginesOffSeconds>0)rows.push(measured('Immobile, moteur(s) coupé(s)',round(b.enginesOffSeconds)+' s observées'));
      }
      if(i===2)rows.push(measured('Sol / en vol',round(b.groundSeconds)+' / '+round(b.airSeconds)+' s observées'));
      if([3,5].includes(i)&&b.maxClimb!=null)rows.push(measured('Montée / descente max',b.maxClimb+' / '+b.maxSink+' ft/min'));
    }
    if(i===0&&Number.isFinite(s.blockOff))rows.push(measured('Début du roulage','Détecté par le Tracker'));
    if(i===2&&Number.isFinite(s.takeoff))rows.push(measured('Décollage','Détecté par le Tracker'));
    if(i===8&&Number.isFinite(s.blockOn))rows.push(measured('Fin du vol au parking','Détectée par le Tracker (position de la porte non vérifiée)'));
    if(b.taxiSeconds>=8){
      rows.push(measured('Vitesse max (roulage observé)',b.taxiMax+' kt'));
      flag('Roulage > 30 kt prolongé',b.taxiMaxRun<8,round(b.taxiFastSeconds)+' s au-dessus, sur '+round(b.taxiSeconds)+' s évaluées ; hors roulage > 40 kt non attribuable');
      if(b.taxiMaxRun>=8)tips.push('Revois la vitesse de roulage, selon le virage, la scène et la clairance.');
    }
    if(b.lowSeconds>=5){
      flag('Repère 250 kt sous 10 000 ft',b.lowMaxRun<5,round(b.lowFastSeconds)+' s au-delà de 255 kt sur '+round(b.lowSeconds)+' s évaluées (AGL > 1 500 ft)');
      if(b.lowMaxRun>=5)tips.push('Vérifie les restrictions réellement applicables et ta clairance ; ce repère n’est pas une preuve d’infraction.');
    }
    if(i===6){
      for(const h of GATES){
        const g=st.gates?.[h];
        if(g&&g.phaseReviewEligible===true&&g.destinationNearby===true&&g.gear!=null){
          flag('Commande train à '+h+' ft AGL',g.gear===true,g.gear?'Sortie observée':'Rentrée observée');
          if(!g.gear)tips.push('Revois le timing de configuration de ton avion à '+h+' ft AGL.');
        }
      }
      if(r.final?.verticalSeconds>=3){
        flag('Descente > 1 000 ft/min en finale',r.final.highSinkSeconds<3,round(r.final.highSinkSeconds)+' s sur '+round(r.final.verticalSeconds)+' s évaluées sous 1 000 ft AGL');
        if(r.final.highSinkSeconds>=3)tips.push('Revois la gestion d’énergie et le profil de finale avec les limites propres à ton appareil.');
      }
      if(st.attempts)rows.push(measured('Approches précédentes',String(st.attempts)+' (repères notés de la dernière tentative)'));
    }
    if(i===7&&st.landing?.phaseReviewEligible===true&&st.landing.source==='sim-touchdown'&&Number.isFinite(st.landing.rate)){
      flag('Repère de toucher 600 ft/min',Math.abs(st.landing.rate)<=600,'MSFS : '+Math.abs(st.landing.rate)+' ft/min mesurés ; repère indicatif');
      if(Math.abs(st.landing.rate)>600)tips.push('Travaille l’arrondi et la gestion de l’énergie en courte finale ; vérifier les limites propres à l’avion.');
    }
    if(i===7&&Number.isInteger(s.bounces)&&s.bounces>0&&st.landing)tips.push('Rebond(s) détecté(s) : travaille l’arrondi et la décision de remise de gaz dans MSFS.');
    if(i===2)tips.push('V1, VR, V2, piste disponible et configuration de décollage non vérifiées.');
    if(i===4)tips.push('Les niveaux assignés, paliers, Mach cible et consommation prévue ne sont pas notés.');
    if(i===6)tips.push('VAPP, guidage LOC/GS réellement suivi et position volets requise non vérifiés.');
    if(i===7)tips.push('Décélération sur piste et limites structurales non évaluées.');
    const favorable=checks.filter(c=>c.status==='favorable').length;
    out.push({phase:i,label:PHASE_LABELS[i],observed:round(b.seconds||0),gaps:b.gaps||0,checks,score:checks.length?{favorable,observed:checks.length}:null,rows,tips:[...new Set(tips)].slice(0,6)});
  }
  return {version:1,phases:out};
}

function breakContinuity(stats) {
  if(stats.debrief)breakPhaseReview(stats.debrief);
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
  function resetAttempt(){st.gates={};st.final=newFinal();if(st.phaseReview)st.phaseReview.final=phaseFinal();st.attempts+=1;}
  if (!t.onGround && usable && approach && sample.agl != null && sample.agl >= 0 && sample.agl <= 3000) {
    if (fresh && prev.air && prev.agl > 1500 && sample.agl > prev.agl && prev.vs > 500 && sample.vs > 500 && (Object.keys(st.gates).length||st.final.samples)) resetAttempt();
    if (fresh && prev.air && prev.approach && prev.agl != null && sample.vs != null && sample.vs < -100 && sample.agl < prev.agl) {
      for (const gate of GATES) {
        if (prev.agl > gate && sample.agl <= gate && gate - sample.agl <= 150 && prev.agl - gate <= 150) {
          if (gate === 1000 && st.gates[500]) resetAttempt();
          st.gates[gate] = { ...sample, destinationNearby: nearby, phaseReviewEligible: phaseFresh(st.phaseReview?.previous,t,context.previous,now) };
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
      point: usable && fresh && prev.air ? touchdownPoint(context.previous,t,now-prev.at,context.runways,plan,prev) : null,
      phaseReviewEligible: phaseFresh(st.phaseReview?.previous,t,context.previous,now)&&prev?.air===true };
  }
  observePhase(st,t,now,phase,context,nearby);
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
  return { version: 2, gates, landing, final,bounceCount, tips: [...new Set(tips)].slice(0, 8), previousAttemptCount: st.attempts || 0, phaseReview: phaseSummary(st,s) };
}
module.exports = { observe, summary, touchdownPoint, breakContinuity };

