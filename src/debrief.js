'use strict';
// Simulation only. AGL is height above terrain, not runway threshold height.
// This collects bounded evidence, not an operational stable-approach verdict.
const { distanceNm } = require('./geo');
const GATES = [1000, 500];
const MAX_GAP_S = 3;
const rounded = (x, min, max) => Number.isFinite(x) && x >= min && x <= max ? Math.round(x) : null;
const newState = () => ({ version: 1, gates: {}, previous: null, landing: null, attempts: 0 });
function evidence(t, now) {
  const selectorFresh = t.debriefExtraFresh === true || (!Number.isFinite(t.simRate) && t.debriefExtraFresh !== false && t.title === 'Démonstration A320');
  return { at: now, agl: rounded(t.agl, -50, 20000), ias: rounded(t.ias, 0, 700), vs: rounded(t.vs, -12000, 12000),
    gs: rounded(t.gs, 0, 1000), gear: typeof t.gearDown === 'boolean' ? t.gearDown : null,
    flaps: selectorFresh && Number.isInteger(t.flapsIdx) && t.flapsIdx >= 0 && t.flapsIdx <= 20 ? t.flapsIdx : null };
}
function nearDestination(t, plan) {
  const d = plan?.destination;
  if (![d?.lat, d?.lon, t.lat, t.lon].every(Number.isFinite)) return null;
  return distanceNm(t.lat, t.lon, d.lat, d.lon) <= 15;
}
function observe(stats, t, now, phase, plan) {
  if (!Number.isFinite(now) || !t || typeof t.onGround !== 'boolean') return;
  const st = stats.debrief?.version === 1 ? stats.debrief : (stats.debrief = newState());
  // Non-realtime (e.g. 4x, slew) and repeated/old data cannot provide gate evidence.
  const usable = !Number.isFinite(t.simRate) || (t.simRate >= .9 && t.simRate <= 1.1);
  const sample = evidence(t, now);
  const prev = st.previous;
  const fresh = prev && now > prev.at && now - prev.at <= MAX_GAP_S;
  if (prev && now <= prev.at) return;
  // Track only approach after descent/approach phase, within the arrival area when known.
  const nearby = nearDestination(t, plan);
  const approach = (phase === 5 || phase === 6) && nearby !== false;
  if (!t.onGround && usable && approach && sample.agl != null && sample.agl >= 0 && sample.agl <= 3000) {
    // Reset previous low gate evidence if we actually climb back above the approach gates.
    if (fresh && prev.air && prev.agl > 1500 && sample.agl > prev.agl && prev.vs > 500 && sample.vs > 500 && Object.keys(st.gates).length) {
      st.gates = {}; st.attempts += 1;
    }
    if (fresh && prev.air && prev.approach && prev.agl != null && sample.vs != null && sample.vs < -100 && sample.agl < prev.agl) {
      for (const gate of GATES) {
        if (prev.agl > gate && sample.agl <= gate && gate - sample.agl <= 150 && prev.agl - gate <= 150) {
          if (gate === 1000 && st.gates[500]) { st.gates = {}; st.attempts += 1; }
          st.gates[gate] = { ...sample, destinationNearby: nearby }; // measured frame at crossing, no interpolation
        }
      }
    }
  }
  // First touchdown only (FlightEngine records landing in this update before this hook).
  if (!st.landing && stats.landing === now && t.onGround) {
    const td = rounded(Math.abs(t.tdVel) * 60, 7, 12000);
    const ref = fresh && prev.air && prev.vs != null ? prev : null;
    st.landing = { at: now, source: usable && td != null ? 'sim-touchdown' : usable && ref ? 'last-airborne' : 'unknown',
      rate: usable && td != null ? -td : usable && ref ? -Math.abs(ref.vs) : null,
      ias: usable && fresh && prev.air ? prev.ias : null, gs: usable && fresh && prev.air ? prev.gs : null };
  }
  st.previous = usable ? { ...sample, air: !t.onGround, approach } : null;
}
function summary(s) {
  const st = s.debrief?.version === 1 ? s.debrief : newState();
  const gates = GATES.map(height => {
    const r = st.gates?.[height];
    return { height, sample: r ? { agl: r.agl, ias: r.ias, vs: r.vs, gear: r.gear, flaps: r.flaps, destinationNearby: r.destinationNearby } : null };
  });
  const landing = st.landing ? { rate: st.landing.rate, source: st.landing.source, ias: st.landing.ias, gs: st.landing.gs } : null;
  const bounceCount = Number.isInteger(s.bounces) && st.landing ? s.bounces : null;
  const tips = [];
  for (const { height, sample: r } of gates) {
    if (!r) continue;
    if (r.gear === false) tips.push(`À ${height} ft AGL, la commande de train était rentrée. Revois le timing de configuration dans le simulateur.`);
    if (r.vs != null && r.vs < -1000) tips.push(`À ${height} ft AGL, la descente dépassait 1 000 ft/min. Revois la gestion d’énergie et la trajectoire finale.`);
    if (r.flaps === 0) tips.push(`À ${height} ft AGL, le sélecteur volets indiquait 0. Vérifie la configuration prévue pour cet avion.`);
  }
  if (landing && landing.rate != null && Math.abs(landing.rate) > 600) tips.push('Toucher marqué : travaille l’arrondi et la gestion de la vitesse en courte finale dans MSFS.');
  if (bounceCount > 0) tips.push(`${bounceCount} rebond(s) enregistré(s) : revois la gestion de l’arrondi et la remise de gaz en cas de rebond important.`);
  if (s.overspeed250 > 0) tips.push('Alerte de vitesse sous 10 000 ft détectée : surveille les restrictions et les clairances de vitesse de ton simulateur.');
  if (!gates.some(g => g.sample)) tips.push('Aucun passage AGL exploitable : garde le suivi connecté pendant toute la finale à vitesse de simulation normale.');
  else if (gates.some(g => !g.sample)) tips.push('Un des deux repères AGL n’a pas été mesuré : données incomplètes, aucune validation globale.');
  if (!tips.length) tips.push('Aucun écart parmi les indicateurs observés. Revois aussi la vitesse cible, la configuration, le guidage et les limites propres à ton avion : ces données ne sont pas toutes disponibles.');
  return { version: 1, gates, landing, bounceCount, tips: [...new Set(tips)].slice(0, 8), previousAttemptCount: st.attempts || 0 };
}
module.exports = { observe, summary };
