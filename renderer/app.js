'use strict';
/* global afv, trackerViewport */
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PHASES = ['Boarding', 'Roulage', 'Décollage', 'Montée', 'Croisière', 'Descente', 'Approche', 'Atterrissage', 'Parking'];

const S = { store: null, plan: null, flight: null, phase: null, simOk: false, muted: false, lastT: null, trail: [], stars: 0, tags: {} };

// ---------------- navigation ----------------
document.querySelectorAll('.nav[data-tab]').forEach((b) => b.addEventListener('click', () => showTab(b.dataset.tab)));
function showTab(name) {
  let planningTask=null;
  document.querySelectorAll('.nav').forEach((x) => {
    const active = x.dataset.tab === name;
    x.classList.toggle('on', active);
    if (active) x.setAttribute('aria-current', 'page');
    else x.removeAttribute('aria-current');
  });
  document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('on', x.id === 'tab-' + name));
  if (name === 'vols') renderReports();
  if (name === 'stats') loadStats();
  if (name === 'operations') window.OperationsUI?.activate();
  else window.OperationsUI?.deactivate();
  if (name === 'vol') { refreshRotation(); renderDayNext(true); if (S.layers) renderMap(null); }
  if (name === 'livrees') loadLiveries(false);
  if (name === 'infos' || name === 'ligne') loadLive();
  if (name === 'infos') { renderHomeActivity(); refreshHomeActivity(false); refreshHomeFlight(true); }
  else clearHomeFlight();
  if (name === 'planning') planningTask=loadPlanning(false,true);
  else {clearSupportDirection();window.AssignmentsUI?.deactivate();window.AutoProgrammeUI?.deactivate();window.CrewRosterUI?.deactivate();const d=$('serviceDirection');if(d)d.open=false;const v=$('serviceAvailability');if(v)v.open=false;}
  if (name === 'hgc') loadHangar(true);
  if (name === 'sons') loadUa();
  if (name === 'chat') openChatTab();
  if (name === 'succes') loadAchievements();
  if (name === 'carriere' || name === 'missions' || name === 'infos') refreshCareer();
  if (name === 'infos' && !S.metarAt) loadMetar();
  trackerViewport.schedule();
  if(typeof CustomEvent==='function')window.dispatchEvent?.(new CustomEvent('lat:identity-tab',{detail:{name}}));
  return planningTask;
}

// ---------------- voix et annonces ----------------
let curAudio = null;
function playFile(file) {
  return new Promise((resolve) => {
    const a = new Audio(afv.fileUrl(file));
    curAudio = a;
    a.volume = S.store ? S.store.settings.volume : 0.8;
    a.onended = resolve; a.onerror = resolve;
    a.play().catch(resolve);
  });
}
const queue = [];
let playing = false;
async function runQueue() {
  if (playing) return;
  playing = true;
  while (queue.length) {
    const item = queue.shift();
    if (item.kind === 'ann') {
      if (S.muted || !S.store.settings.announcements) continue;
      $('annNow').innerHTML = '<b>' + esc(item.title) + '</b><br>' + esc(item.text);
      if (S.ua && S.ua.running) {
        // pas de doublon : Universal Announcer joue déjà les annonces cabine
        $('annNow').innerHTML += '<div class="muted small">Son joué par Universal Announcer</div>';
        await new Promise((r) => setTimeout(r, 6000));
      } else {
        const f = await afv.uaFile(item.key, S.plan && S.plan.aircraft).catch(() => null);
        if (f) await playFile(f); // son du dossier Universal Announcer (LAT, sinon Default) ; sinon texte seulement
      }
      $('annNow').textContent = 'Dernière annonce : ' + item.title;
    }
  }
  playing = false;
}
function maxSays(text, quiet) {
  // même message redemandé juste après (ex. phase envoyée deux fois) : une seule bulle et une seule voix
  const last = S.maxHist && S.maxHist[S.maxHist.length - 1];
  if (last && last.text === text && Date.now() - last.at < 120000) return;
  $('maxSay').textContent = text;
  try { afv.journalAdd('max-écran', text); } catch (e) { /* rien */ }
  S.maxHist = (S.maxHist || []).concat([{ time: new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }), text, at: Date.now() }]).slice(-4);
  if (!quiet) maxSpeak(text);
  pushMax();
}
// ---------------- Max par-dessus le simulateur : questions, TOD et infos du vol ----------------
S.maxWin = false;
function pushMax() {
  if (!S.maxWin) return;
  const pl = S.plan;
  afv.maxPush({
    route: S.flight ? ((pl && pl.callsign) || 'Vol libre') + (pl ? ' · ' + pl.origin.icao + ' → ' + pl.destination.icao : '') : '',
    phaseName: S.flight && S.phase != null ? PHASES[S.phase] : '',
    msg: $('maxSay').textContent, msgAt: S.maxHist && S.maxHist.length ? S.maxHist[S.maxHist.length - 1].at : 0, hist: (S.maxHist || []).slice(0, -1).reverse(), muted: !!S.maxMuted,
    voice: !S.maxMuted && !!(S.store && S.store.settings.maxVoice) && voiceReady(), // Max va parler : le copilote attend sa voix pour écrire
    speech: S.maxSpeech || null, // voix en cours : texte et volume toutes les 40 ms, pour les lèvres du copilote
    prompt: S.maxPrompt ? { text: S.maxPrompt.text, yes: S.maxPrompt.yes, no: S.maxPrompt.no } : null,
    tod: todLine(),
    taxi: taxiForMax()
  });
}
// Ligne « avant le TOD » du panneau de Max : distance, temps et heure, ou « TOD atteint »
function todLine() {
  if (!S.flight || S.phase == null || S.phase < 3 || S.phase > 4 || !S.lastTod || S.lastTod.distNm == null) return null;
  const d = S.lastTod;
  if (d.passed) return { text: 'TOD passé : commence la descente', now: true };
  if (d.distNm <= 3) return { text: 'TOD atteint : commence la descente', now: true };
  const m = d.minutes;
  const at = m != null ? new Date(Date.now() + m * 60000).toISOString().slice(11, 16).replace(':', 'h') + ' UTC' : '';
  return { text: fmt(d.distNm) + ' NM' + (m != null ? ' · ' + (m >= 60 ? Math.floor(m / 60) + ' h ' + String(Math.round(m % 60)).padStart(2, '0') : Math.round(m) + ' min') + ' · vers ' + at : '') };
}
// Annonces de copilote (vario positif, transition, mille pieds avant le niveau, 2 500 / 1 000 / 500 / minimums…) :
// elles passent avant tout le reste, comme dans un vrai cockpit.
function tickCallouts(t) {
  if (!S.co) return;
  for (const c of Callouts.update(S.co, t, S.phase, S.plan)) { maxStop(); maxSays(c); }
}
// Infos de Max pendant le vol (en plus du TOD, des paliers et des alertes)
function flightInfos(t, d) {
  const I = S.infos = S.infos || {};
  if (!S.flight || t.onGround) { I.lastAlt = t.alt; return; }
  I.lastAlt = t.alt;
  const o = S.ops, R = S.route;
  if (o && R && R.total > 150 && o.remaining != null && !I.half && o.remaining < R.total / 2 && S.phase >= 3) {
    I.half = true;
    const min = t.gs > 100 ? Math.round(o.remaining / t.gs * 60) : null;
    const dur = min == null ? '' : min >= 60 ? Math.floor(min / 60) + ' h ' + String(min % 60).padStart(2, '0') : min + ' minutes';
    maxSays('Mi-parcours : il reste ' + fmt(o.remaining) + ' nautiques' + (dur ? ', arrivée dans environ ' + dur : '') + '.');
  }
  if (o && o.fuelPlan != null && !I.fuelLow && S.phase >= 3 && t.fuelKg < o.fuelPlan - 1500) {
    I.fuelLow = true;
    maxSays('Attention, carburant : ' + fmt((o.fuelPlan - t.fuelKg) / 1000, 1) + ' tonne de moins que prévu. Vérifie la consommation.');
  }
  if (o && o.remaining != null && !I.arr50 && S.phase >= 5 && o.remaining < 50) { I.arr50 = true; maxSays('Plus que 50 nautiques avant ' + (S.plan ? S.plan.destination.icao : 'l’arrivée') + '. Prépare l’approche et la ' + rwy('destination') + '.'); }
}
async function openMax() { await afv.maxOpen(); }
// Question posée à Max (panneau par-dessus le simu ou tracker) : réponse à voix haute avec les données du vol
async function askMax(q) {
  q = String(q || '').slice(0, 160);
  // question sur la piste : on va chercher les pistes en service si elles ne sont pas encore connues
  if (/\b(piste|runway|rwy)/.test(AskMax.norm(q)) && S.plan && !S.plan.demo && (!S.pistes || S.pistes.for !== planKey(S.plan))) {
    try { await Promise.race([refreshPistes(false, false), new Promise((r) => setTimeout(r, 8000))]); } catch (e) { /* on répond avec le plan */ }
  }
  let vol = null; try { const nx = nextDayLeg(); vol = nx && nx.f; } catch (e) { vol = null; }
  if (/(ferme|clsd|closed|notam|travaux)/.test(AskMax.norm(q)) && S.plan) { try { await loadClosed(S.plan); } catch (e) { /* rien */ } }
  if (S.plan && /(qnh|calage|altimetre|pression|meteo|metar|vent|temperature|pluie|nuage|orage|temps qu|ciel|piste)/.test(AskMax.norm(q))) { try { await Promise.race([refreshBriefWx(S.plan, false), new Promise((r2) => setTimeout(r2, 6000))]); } catch (e) { /* météo du dossier */ } }
  const r = AskMax.answer(q, { vol, abAdvice: S.abAdvice, atcSid: atcSid(), atcDeparture: assignedDeparture(S.plan), atcArrival: assignedArrival(S.plan), depAdv: depAdvice(), arrAdv: arrAdvice(), arrChoice: arrChoice(), closed: S.closed && S.plan && S.closed.key === planKey(S.plan) ? S.closed : null, pistes: S.pistes, t: S.lastT, plan: livePlan(), route: S.route, ops: S.ops, tod: S.phase != null && S.phase < 5 ? S.lastTod : null, phase: S.phase, phaseName: S.flight && S.phase != null ? PHASES[S.phase] : '', now: Date.now() });
  S.maxHist = (S.maxHist || []).concat([{ time: new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }), text: 'Toi : ' + q, at: Date.now() }]).slice(-4);
  maxStop();
  if (r.action === 'taxi') {
    maxSays(r.text);
    if (/carte/.test(AskMax.norm(q)) && !/(depart|arriv|parking|porte|gate|piste)/.test(AskMax.norm(q)) && S.taxi.data && S.taxi.data.ok) r.side = S.taxi.side || r.side; // « réaffiche la carte » : la même
    const d = await showTaxiMap({ side: r.side, park: r.park });
    if (d) { maxStop(); maxSays(d.ok ? d.say : d.error); }
    return;
  }
  maxSays(r.text);
}
afv.on('max:state', (on) => { S.maxWin = !!on; $('btnMaxOverlay').textContent = on ? 'Fermer Max par-dessus le simu' : 'Max par-dessus le simu'; if (on) pushMax(); });
afv.on('max:action', (a) => {
  if (a.type === 'ready') pushMax();
  else if (a.type === 'mute') $('btnMaxMute').click();
  else if (a.type === 'prompt') answerPrompt(a.answer === 'yes');
  else if (a.type === 'listen') maxStop();
  else if (a.type === 'taxiClose') { S.taxiMax = null; pushMax(); }
  else if (a.type === 'taxiBig') { S.taxiMax = null; pushMax(); afv.showMain().then(() => { $('taxiModal').hidden = false; S.taxi.vb = null; renderTaxi(); }); }
  else if (a.type === 'ask' && S.maxPrompt && S.maxPrompt.voice && S.maxPrompt.voice(AskMax.norm(AskMax.fromSpeech ? (AskMax.fromSpeech(a.q) || a.q) : a.q))) answerPrompt(S.maxPrompt.voice(AskMax.norm(AskMax.fromSpeech ? (AskMax.fromSpeech(a.q) || a.q) : a.q)) === 'yes');
  else if (a.type === 'ask' && S.maxPrompt && /^\s*(oui|ouais|ok|okay|d.accord|vas-y|go|volontiers|non|pas maintenant|plus tard|non merci)\b/i.test(AskMax.norm(a.q))) answerPrompt(!/^\s*(non|pas maintenant|plus tard)/i.test(AskMax.norm(a.q)));
  else if (a.type === 'ask' && a.voice) { const q = AskMax.fromSpeech(a.q); if (q) askMax(q); else maxSays('Je n’ai pas bien entendu. Tu peux répéter ?'); }
  else if (a.type === 'ask') askMax(a.q);
});

// Voix de Max : l'audio est fabriqué sur le PC (hors ligne) puis joué ici.
const maxQueue = [];
let maxBusy = false;
let maxSrc = null;
let audioCtx = null;
S.maxMuted = false;
function maxSpeak(text, force, onEnd) {
  if (!force && (S.maxMuted || !S.store || !S.store.settings.maxVoice || !voiceReady())) { if (onEnd) onEnd(); return Promise.resolve(false); }
  maxQueue.push({ text, force, onEnd });
  while (maxQueue.length > 2) { const old = maxQueue.shift(); if (old.onEnd) old.onEnd(); } // on garde les messages les plus récents
  return runMaxQueue();
}
// À voix haute, Max dit la ville plutôt que le code OACI : « GCTS » → « Ténérife », « LFPG » → « Paris Charles de Gaulle »
// (quand une ville a plusieurs aéroports, le nom de l'aéroport). Le texte affiché garde les codes.
const SAY_CITY = { Tenerife: 'Ténérife' }; // prononciations corrigées
const SAY_ICAO = { GCTS: 'Ténérife', LPMA: 'Madère' }; // noms imposés par aéroport (les îles plutôt que la ville)
function spokenAirports(text) {
  const aps = (S.gen && S.gen.airports) || {};
  const byCity = {};
  for (const a of Object.values(aps)) if (a.city) byCity[a.city] = (byCity[a.city] || 0) + 1;
  const extra = {};
  for (const ap of S.plan ? [S.plan.origin, S.plan.destination, S.plan.alternate] : []) if (ap && ap.icao && !aps[ap.icao] && ap.name) extra[ap.icao] = ap.name.toLowerCase().replace(/(^|[\s-])\S/g, (m) => m.toUpperCase());
  return String(text || '').replace(/\b([A-Z]{4})\b/g, (m) => {
    if (SAY_ICAO[m]) return SAY_ICAO[m];
    const a = aps[m];
    if (a) { const c = a.city && byCity[a.city] === 1 ? a.city : a.name || a.city; return SAY_CITY[c] || String(c).replace(/-/g, ' '); }
    return extra[m] || m;
  });
}
async function runMaxQueue() {
  if (maxBusy) return true;
  maxBusy = true;
  try {
    while (maxQueue.length) {
      const it = maxQueue.shift(), gen = maxGen;
      try {
        const r = await afv.voiceSpeak(spokenAirports(it.text), it.force);
        if (gen !== maxGen) continue; // arrêté pendant que la voix se préparait : on ne la joue pas
        if (!r || !r.samples || (!it.force && S.maxMuted)) continue;
        S.maxSpeech = { id: (S.maxSpeechN = (S.maxSpeechN || 0) + 1), text: it.text, env: speechEnvelope(r) };
        pushMax();
        try { await playSamples(r); } finally { S.maxSpeech = null; pushMax(); }
      } finally { if (it.onEnd) it.onEnd(); }
    }
  } finally { maxBusy = false; }
  return true;
}
function playSamples(r) {
  return new Promise((resolve) => {
    try {
      audioCtx = audioCtx || new AudioContext();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const buf = audioCtx.createBuffer(1, r.samples.length, r.sampleRate);
      buf.copyToChannel(r.samples instanceof Float32Array ? r.samples : Float32Array.from(r.samples), 0);
      const src = audioCtx.createBufferSource();
      src.buffer = buf;
      src.playbackRate.value = r.playbackRate || 1; // Pierre 25 ans : un peu plus aigu et plus vif
      const gain = audioCtx.createGain();
      gain.gain.value = S.store ? (S.store.settings.maxVolume != null ? S.store.settings.maxVolume : 0.9) : 0.9;
      src.connect(gain).connect(audioCtx.destination);
      src.onended = () => { if (maxSrc === src) maxSrc = null; resolve(); };
      maxSrc = src;
      src.start();
    } catch (e) { resolve(); }
  });
}
// Volume de la voix toutes les 40 ms (de 0 à 9), au rythme où elle est jouée : la bouche du copilote suit le son
function speechEnvelope(r) {
  const a = r.samples, step = Math.max(1, Math.round(0.04 * r.sampleRate * (r.playbackRate || 1)));
  const env = [];
  for (let i = 0; i < a.length; i += step) { let q = 0; const e = Math.min(a.length, i + step); for (let k = i; k < e; k++) q += a[k] * a[k]; env.push(Math.sqrt(q / (e - i))); }
  const m = Math.max(...env, 1e-6);
  return env.map((v) => Math.min(9, Math.round((9 * v / m) * 1.15)));
}
let maxGen = 0;
function maxStop() { if(afv.voiceLocalStop) afv.voiceLocalStop().catch(()=>{}); maxGen++; maxQueue.splice(0).forEach((it) => { if (it.onEnd) it.onEnd(); }); if (S.maxSpeech) { S.maxSpeech = null; pushMax(); } if (maxSrc) { try { maxSrc.stop(); } catch (e) { /* déjà arrêté */ } maxSrc = null; } }

function destName() { return S.plan && S.plan.destination ? (S.plan.destination.name || S.plan.destination.icao) : '[destination]'; }
function ANNOUNCEMENTS() {
  const dest = destName();
  const fl = S.plan && S.plan.cruiseAlt ? Math.round(S.plan.cruiseAlt / 1000) * 1000 : 35000;
  return [
    { key: 'boarding_welcome', phase: 0, title: 'Bienvenue à bord', text: 'Mesdames et messieurs, bonjour et bienvenue à bord de ce vol Les Ailes Tricolores à destination de ' + dest + '. Merci de ranger vos bagages et de prendre place.' },
    { key: 'boarding_safety', phase: 0, title: 'Consignes de sécurité', text: 'Nous allons vous présenter les consignes de sécurité. Merci de bien vouloir suivre la démonstration de l’équipage.' },
    { key: 'taxi_crew', phase: 1, title: 'Préparation au départ', text: 'Personnel navigant, préparation pour le départ. Mesdames et messieurs, veuillez attacher votre ceinture.' },
    { key: 'takeoff_crew', phase: 2, title: 'Décollage', text: 'Personnel navigant, à vos places pour le décollage.' },
    { key: 'cruise_seatbelt', phase: 4, title: 'Fin de la montée', text: 'Le signal lumineux vient de s’éteindre. Vous pouvez détacher votre ceinture, mais nous vous conseillons de la garder attachée lorsque vous êtes assis.' },
    { key: 'cruise_captain', phase: 4, title: 'Message du commandant', text: 'Ici votre commandant de bord. Nous volons à ' + fl.toLocaleString('fr-FR') + ' pieds. Le vol se déroule normalement. Bon voyage.' },
    { key: 'descent_start', phase: 5, title: 'Début de la descente', text: 'Mesdames et messieurs, nous avons commencé notre descente vers ' + dest + '. Merci de regagner votre siège et de relever votre tablette.' },
    { key: 'approach_crew', phase: 6, title: 'Atterrissage', text: 'Personnel navigant, à vos places pour l’atterrissage.' },
    { key: 'landing_welcome', phase: 7, title: 'Bienvenue à destination', text: 'Mesdames et messieurs, bienvenue à ' + dest + '. Merci de rester assis, ceinture attachée, jusqu’à l’arrêt complet de l’appareil.' },
    { key: 'parking_deplane', phase: 8, title: 'Débarquement', text: 'Nous sommes arrivés au parking. Merci d’avoir choisi Les Ailes Tricolores. Nous vous souhaitons une excellente journée.' }
  ];
}
function playPhaseAnnouncements(phase) {
  ANNOUNCEMENTS().filter((a) => a.phase === phase).forEach((a) => queue.push({ kind: 'ann', ...a }));
  runQueue();
}

// ---------------- conseils de Max ----------------
function rwy(side) {
  const assigned = side === 'destination' ? assignedArrival(S.plan)?.rwy || arrChoice() : assignedDeparture(S.plan)?.rwy;
  const r = assigned || S.plan?.[side]?.rwy;
  return r ? 'piste ' + r : 'piste à confirmer';
}
// Autobrake conseillé (mode Automatique du copilote d'approche) : piste d'arrivée retenue + météo réelle à l'arrivée
S.abAdvice = null;
async function refreshAutobrake() {
  const pl = S.plan; if (!pl || !pl.destination || pl.demo) return null;
  const key = planKey(pl);
  const PS = S.pistes && S.pistes.for === key ? S.pistes : null;
  const r = arrRunway();
  const e = PS && PS.arr && PS.arr.endsInfo ? PS.arr.endsInfo.find((x) => x.ident === r) : null;
  const W = S.briefWx && S.briefWx.key === key && S.briefWx.arr ? S.briefWx.arr.raw : pl.metarArr;
  try { S.abAdvice = await afv.autobrakeAdvice({ metar: W || '', lengthM: e && e.lengthFt ? e.lengthFt * 0.3048 : null, rwyHdg: e ? e.hdg : (/^(\d{2})/.test(r) ? +r.slice(0, 2) * 10 : null) }); } catch (err) { S.abAdvice = null; }
  return S.abAdvice;
}
// Approche conseillée à l'arrivée (ILS / RNAV / VOR d'après le simulateur et la météo), STAR vers la piste, QNH réel
S.arrAdv = null;
function arrRunway() { const pl = S.plan; if (!pl || blockedArrival(pl)) return ''; const PS = S.pistes && S.pistes.for === planKey(pl) ? S.pistes : null; return assignedArrival(pl)?.rwy || (arrChoice() || (PS && PS.arr && PS.arr.rwy) || pl.destination.rwy || '').toUpperCase(); }
async function refreshArrAdvice(force) {
  const pl = S.plan; if (!pl || !pl.destination || pl.demo) return null;
  const key = planKey(pl), rwy = arrRunway(), metar = livePlan().metarArr || '';
  if (!rwy) return null;
  const A = S.arrAdv;
  if (!force && A && A.key === key && A.rwy === rwy && A.metar === metar && (A.sim || Date.now() - A.at < 60000)) return A;
  try {
    const r = await afv.approcheConseil({ icao: pl.destination.icao, rwy, metar, star: pl.star, route_points: (pl.route_points || []).map((p) => ({ ident: p.ident })) });
    if (MaxDeparture.key(S.plan) !== MaxDeparture.key(pl) || arrRunway() !== rwy) return null;
    S.arrAdv = Object.assign({ key, rwy, metar, at: Date.now() }, r);
  } catch (e) { /* pas de réponse : on garde l'ancien conseil */ }
  return S.arrAdv;
}
// Départ : SID depuis la piste conseillée (ou celle du plan) et QNH réel
S.depAdv = null;
S.latClearance = null;
S.latArrival = null;
S.latArrivalBlocked = null;
function blockedArrival(pl) {
  return pl && S.store?.settings?.batcSync !== false && S.latArrivalBlocked?.key === MaxDeparture.key(pl) ? S.latArrivalBlocked : null;
}
function assignedArrival(pl) {
  return pl && S.store?.settings?.batcSync !== false && S.latArrival?.key === MaxDeparture.key(pl) ? S.latArrival : null;
}
let depRefreshPending = false;
function assignedDeparture(pl) {
  if (!pl || S.store?.settings?.batcSync === false) return null;
  if (S.latClearance && S.latClearance.key === MaxDeparture.key(pl)) return S.latClearance;
  const taxi = currentTaxiAuthority(pl, 'dep', S.taxiAuthority?.dep);
  const rwy = MaxDeparture.runway(taxi?.rwy);
  return rwy ? { rwy, sid: '', source: 'instruction de roulage ATC' } : null;
}
function departureChoice(pl) {
  const assigned = assignedDeparture(pl);
  if (assigned) return assigned;
  const ps = S.pistes && S.pistes.for === planKey(pl) ? S.pistes.dep : null;
  return MaxDeparture.choice(pl, ps, null, null);
}
function depRunway() { return S.plan ? departureChoice(S.plan).rwy : ''; }
async function refreshLatClearance() {
  const pl = S.plan, key = MaxDeparture.key(pl);
  if (!key || S.store?.settings?.batcSync === false || depRefreshPending) return;
  depRefreshPending = true;
  try {
    const packet = await afv.atcDeparture();
    if (key === MaxDeparture.key(S.plan) && S.store?.settings?.batcSync !== false) {
      S.mapAtc = MapSync.assignment(pl, packet, Date.now());
      S.mapAtcKey = key;
      refreshSceneMapTaxi(pl, key, S.mapAtc);
    }
    if (key !== MaxDeparture.key(S.plan) || S.store?.settings?.batcSync === false ||
        packet?.app !== 'ATC' || packet?.schema !== 1) return;
    const next = MaxDeparture.clearance(pl, packet), arr = MaxDeparture.arrival(pl, packet);
    const depChanged = JSON.stringify(next) !== JSON.stringify(S.latClearance);
    const blocked = MaxDeparture.arrivalUnavailable(pl, packet);
    const changedRunway = arr?.previous && arr.previous !== arr.rwy && S.latArrival?.rwy !== arr.rwy;
    const arrChanged = JSON.stringify(arr) !== JSON.stringify(S.latArrival) ||
      JSON.stringify(blocked) !== JSON.stringify(S.latArrivalBlocked);
    if (!depChanged && !arrChanged) return;
    S.latClearance = next;
    S.latArrival = arr;
    S.latArrivalBlocked = blocked;
    if (changedRunway) addAlert('Piste ATC', arr.previous + ' → ' + arr.rwy + ' : ' + arr.reason + '.');
    if (briefVisible()) renderBriefing(S.plan, false, true);
    if (arrChanged) { refreshArrAdvice(true); refreshAutobrake(); }
    if (depChanged) refreshDepAdvice(true);
  } catch (e) { /* La liaison est facultative ; garde la clairance déjà reçue pour ce dossier. */ }
  finally { depRefreshPending = false; }
}
setInterval(() => { if (S.plan && (!S.flight || S.phase == null || S.phase <= 7 || briefVisible())) refreshLatClearance(); }, 2500);
async function refreshDepAdvice(force) {
  const pl = S.plan; if (!pl || !pl.origin || pl.demo) return null;
  const key = planKey(pl), rwy = depRunway(), metar = livePlan().metarDep || '';
  if (!rwy) return null;
  const A = S.depAdv;
  if (!force && A && A.key === key && A.rwy === rwy && A.metar === metar && (A.sim || Date.now() - A.at < 60000)) return A;
  try {
    const r = await afv.departConseil({ icao: pl.origin.icao, rwy, metar, sid: pl.sid, route_points: (pl.route_points || []).map((p) => ({ ident: p.ident })) });
    if (MaxDeparture.key(S.plan) !== MaxDeparture.key(pl) || depRunway() !== rwy) return null;
    S.depAdv = Object.assign({ key, rwy, metar, at: Date.now() }, r);
  } catch (e) { /* pas de réponse */ }
  return S.depAdv;
}
function depAdvice() { const A = S.depAdv; return A && S.plan && A.key === planKey(S.plan) && A.rwy === depRunway() ? A : null; }
// SID donnée par BeyondATC dans la clairance : elle passe avant celle du plan
S.atcSid = null;
afv.on('batc:clearance', (c) => {
  if (!c || !c.sid || !S.plan || S.flight && S.phase != null && S.phase > 2) return;
  const first = !S.atcSid || S.atcSid.sid !== c.sid || S.atcSid.key !== planKey(S.plan);
  S.atcSid = { key: planKey(S.plan), sid: c.sid };
  if (first && S.plan.sid && S.plan.sid.toUpperCase() !== c.sid) { const t = 'Le contrôle te donne la SID ' + c.sid + ', ton plan SimBrief prévoyait la ' + S.plan.sid + ' : change-la au MCDU.'; addAlert('SID', t); maxSays(t); }
});
function atcSid() { return S.atcSid && S.plan && S.atcSid.key === planKey(S.plan) ? S.atcSid.sid : ''; }
function arrAdvice() { const A = S.arrAdv; return A && S.plan && A.key === planKey(S.plan) && A.rwy === arrRunway() ? A : null; }
setInterval(() => {
  if (!S.plan || S.plan.demo) return;
  refreshBriefWx(S.plan, false);
  refreshArrAdvice(false); if (!S.flight || (S.phase != null && S.phase <= 2)) refreshDepAdvice(false);
  if (S.flight) { refreshAutobrake(); } // QNH réel de l'arrivée pour le copilote
}, 30000);
// Piste d'arrivée choisie par le pilote (entre celle en service et celle du plan SimBrief)
S.arrChoice = null;
function arrChoice() { return S.arrChoice && S.plan && S.arrChoice.key === planKey(S.plan) ? S.arrChoice.rwy : ''; }
// En croisière : si la piste en service n'est pas celle du plan, Max demande laquelle prendre
function askArrRunway(d) {
  const pl = S.plan; if (!pl || !d || assignedArrival(pl) || arrChoice()) return;
  const plan = (pl.destination.rwy || '').toUpperCase(), cur = (d.rwy || '').toUpperCase();
  if (!cur || !plan || cur === plan) { if (d.say) maxSays(d.say); if (cur || plan) chooseArr(cur || plan, d, true).then((A) => { if (A && A.text) { addAlert('Approche', A.text); maxSays(A.text); } }); return; }
  // piste du plan parallèle à celle en service (ex. 09L et 08R à Roissy, même sens) : pas de question, on garde celle du plan
  if (!d.reversed && !d.planClosed) {
    maxSays('Piste d’arrivée à ' + pl.destination.icao + ' : on garde la ' + plan + ' de ton plan SimBrief. Le trafic se pose dans le même sens' + (d.source === 'trafic' ? ' (sur la ' + cur + ')' : '') + ', c’est le contrôle qui te confirmera la piste.');
    chooseArr(plan, d, true).then((A) => { if (A && A.text) { addAlert('Approche', A.text); maxSays(A.text); } });
    return;
  }
  const why = d.source === 'vent' ? ' (la plus face au vent)' : '';
  const text = 'Piste d’arrivée à ' + pl.destination.icao + ' : la ' + cur + ' est en service' + why + ', ton plan SimBrief prévoit la ' + plan + (d.planClosed ? ', fermée par NOTAM' : '') + '. Laquelle tu prends ?';
  maxSays(text);
  setPrompt({ text, yes: 'La ' + cur + ' (en service)', no: 'La ' + plan + ' (SimBrief)', onYes: () => chooseArr(cur, d), onNo: () => chooseArr(plan, d),
    voice: (q) => { const n = q.replace(/\s+/g, ''); return n.includes(cur.toLowerCase()) || /service|conseil|celle que tu/.test(q) ? 'yes' : n.includes(plan.toLowerCase()) || /simbrief|plan/.test(q) ? 'no' : null; } });
}
// Piste retenue : Max donne les infos utiles (cap, longueur, vent sur la piste, QNH) et ce qu'il faut changer au MCDU
async function chooseArr(r, d, quiet) {
  const pl = S.plan; if (!pl || !r || assignedArrival(pl)) return;
  S.arrChoice = { key: planKey(pl), rwy: r };
  refreshAutobrake();
  if (quiet) { const A = await refreshArrAdvice(true); return A && A.rwy === r.toUpperCase() ? A : null; }
  const adv = await refreshArrAdvice(true);
  if (assignedArrival(pl) || MaxDeparture.key(S.plan) !== MaxDeparture.key(pl)) return;
  const AD = adv && adv.rwy === r.toUpperCase() && adv.body ? adv : null;
  const W = S.briefWx && S.briefWx.key === planKey(pl) && S.briefWx.arr ? S.briefWx.arr.raw : pl.metarArr;
  const met = decodeMetar(W);
  const e = d && d.endsInfo ? d.endsInfo.find((x) => x.ident === r) : null;
  const parts = ['Piste ' + r + ' retenue à ' + pl.destination.icao + '.'];
  if (e) parts.push('Cap ' + String(e.hdg).padStart(3, '0') + ' degrés' + (e.lengthFt ? ', longueur ' + fmt(Math.round(e.lengthFt * 0.3048 / 10) * 10) + ' mètres' : '') + '.');
  const w = windOnRunway(met, r);
  if (met.windTxt) parts.push('Vent ' + met.windTxt.replace(' · ', ', ') + (w ? ' : ' + w.replace(' · ', ', ') : '') + '.');
  if (met.qnh && !(AD && AD.adv && AD.adv.qnh)) parts.push(met.qnh + '.');
  const cl = S.closed && S.closed.key === planKey(pl) && S.closed.arr ? S.closed.arr.list.find((x) => x.rwy.split('/').includes(r)) : null;
  if (cl) parts.push('Attention : NOTAM, piste ' + cl.rwy + ' fermée' + (cl.partial ? ' en partie ou à certaines heures' : '') + '.');
  if (AD) parts.push(AD.body); // approche conseillée, STAR vers cette piste, QNH
  if (r !== (pl.destination.rwy || '').toUpperCase()) parts.push('Pense à changer la piste et la STAR dans le MCDU' + (AD && AD.adv.star && !AD.adv.star.fromPlan ? '' : pl.star ? ' (ta STAR ' + pl.star + ' est prévue pour la ' + pl.destination.rwy + ')' : '') + '.');
  const txt = parts.join(' ');
  addAlert('Piste d’arrivée', txt);
  maxSays(txt);
  if (briefVisible()) renderBriefing(S.plan, false, true);
}
function windOf(metar) { const m = /\b(\d{3}|VRB)(\d{2,3})(G\d{2,3})?KT\b/.exec(metar || ''); return m ? (m[1] === 'VRB' ? 'vent variable ' : 'vent du ' + m[1] + '° ') + parseInt(m[2], 10) + ' kt' + (m[3] ? ', rafales ' + m[3].slice(1) + ' kt' : '') : ''; }
// Profil de vitesses SimBrief « 250/300/78 » → « 250 nœuds, puis 300 nœuds, puis Mach 0,78 »
function sayProfile(p) {
  const raw = String(p || '').trim();
  const parts = raw.split('/').map((x) => x.trim()).filter(Boolean);
  if (parts.length < 2 || parts.some((x) => !/^(\.\d+|\d+)$/.test(x))) return raw;
  return parts.map((x) => x.startsWith('.') ? 'Mach 0,' + x.slice(1) : +x < 100 ? 'Mach 0,' + x : x + ' nœuds').join(', puis ');
}
// Ce que dit Max à chaque phase : uniquement ce qui vient du plan SimBrief (pistes, SID, STAR, niveaux, profils, carburant)
// Fin du vol (les deux moteurs coupés) : Max juge l'atterrissage, puis le tracker de vol détaché et la carte se ferment
function landingVerdict(e) {
  if (!e || e.rate == null) return 'Vol terminé, moteurs coupés.';
  const r = Math.abs(e.rate), st = S.store && S.store.settings || {}, h1 = st.hard1 || 600, h2 = st.hard2 || 900;
  if (r > h2) return 'Vol terminé. Atterrissage très dur, ' + r + ' pieds par minute : l’avion part au hangar pour vérification. Pense à arrondir plus tôt la prochaine fois.';
  if (r > h1) return 'Vol terminé. Atterrissage dur, ' + r + ' pieds par minute. Pas de félicitations cette fois : arrondis un peu plus tôt et plus doucement.';
  if (r > 400) return 'Vol terminé. Atterrissage un peu ferme, ' + r + ' pieds par minute. Correct, mais tu peux faire plus doux.';
  if (r > 150) return 'Vol terminé. Bon atterrissage, ' + r + ' pieds par minute. Bien joué !';
  return 'Vol terminé. Bravo, superbe atterrissage, ' + r + ' pieds par minute, tout en douceur !';
}
function flightOver() {
  maxStop();
  maxSays(landingVerdict(S.lastLanding));
  S.lastLanding = null;
  setTimeout(() => {
    if (S.flight) return; // ne pas fermer les fenêtres du prochain vol
    if (S.volDetached) afv.briefAction({ kind: 'vol', type: 'close' }); // le tracker de vol détaché s'éteint
    if (S.taxiMax) { S.taxiMax = null; pushMax(); } // et la carte de roulage
  }, 15000);
}
function adviceFor(p) {
  const pl = S.plan;
  const dep = pl ? pl.origin.icao : 'le départ';
  const arr = pl ? pl.destination.icao : 'l’arrivée';
  const fl = pl && pl.cruiseAlt ? 'FL' + Math.round(pl.cruiseAlt / 100) : 'ton niveau de croisière';
  const steps = pl && pl.steps && pl.steps.length ? ' Paliers prévus : ' + pl.steps.map((s) => 'FL' + Math.round(s.alt / 100) + ' à ' + s.ident).join(', ') + '.' : '';
  const LP = livePlan(pl);
  const wDep = pl ? windOf(LP.metarDep) : '';
  const wArr = pl ? windOf(LP.metarArr) : '';
  const ft = (n) => n >= 10000 ? 'FL' + Math.round(n / 100) : fmt(n) + ' pieds';
  if (!pl) {
    return ['Embarquement. Sans plan SimBrief, je ne peux pas te donner les infos du vol.', '', 'Décollage.', 'Montée.', 'Croisière.', 'Descente.', 'Approche.', 'Atterrissage.', 'Au parking : ton rapport de vol est enregistré.'][p] || 'Prêt quand tu l’es.';
  }
  switch (p) {
    case 0: return 'Embarquement à ' + dep + '. Départ ' + rwy('origin') + (assignedDeparture(pl) ? (assignedDeparture(pl).sid ? ', SID ' + assignedDeparture(pl).sid : '') : pl.sid ? ', SID SimBrief ' + pl.sid : '') + (wDep ? ', ' + wDep : '') + '.' +
      (pl.fuelPlanKg ? ' Carburant prévu : ' + fmt(pl.fuelPlanKg / 1000, 1) + ' tonnes.' : '') + (pl.zfwKg ? ' Masse sans carburant : ' + fmt(pl.zfwKg / 1000, 1) + ' tonnes.' : '');
    case 1: return ''; // roulage : plus d'annonce (« Roulage vers la piste 27L, départ ERIX7A »)
    case 2: return 'Décollage ' + rwy('origin') + (assignedDeparture(pl) ? (assignedDeparture(pl).sid ? ', SID ' + assignedDeparture(pl).sid : '') : pl.sid ? ', SID SimBrief ' + pl.sid : '') + '. Monte aux niveaux que te donne le contrôle, croisière prévue à ' + fl + '.';
    case 3: return 'Montée : suis les niveaux donnés par le contrôle, croisière prévue à ' + fl + '.' + (pl.climbProfile ? ' Profil de montée : ' + sayProfile(pl.climbProfile) + '.' : '') +
      (pl.transAlt ? ' Altitude de transition à ' + dep + ' : ' + ft(pl.transAlt) + ', passe en standard.' : '') + steps;
    case 4: return 'Croisière à ' + fl + (pl.cruiseProfile ? ', ' + pl.cruiseProfile.replace(/^CI\s*/i, 'cost index ') : '') + '.';
    case 5: return 'Descente vers ' + arr + (assignedArrival(pl)?.star ? ', STAR ' + assignedArrival(pl).star : !assignedArrival(pl) && pl.star ? ', STAR SimBrief ' + pl.star : '') + ', ' + rwy('destination') + (wArr ? ', ' + wArr : '') + '.' +
      (pl.descentProfile ? ' Profil de descente : ' + sayProfile(pl.descentProfile) + '.' : '') + (pl.transLevel ? ' Niveau de transition à ' + arr + ' : ' + ft(pl.transLevel) + ', passe au QNH.' : '');
    case 6: return 'Approche ' + rwy('destination') + ' à ' + arr + '.' + (pl.alternate && pl.alternate.icao ? ' Dégagement prévu : ' + pl.alternate.icao + '.' : '');
    case 7: return 'Atterrissage à ' + arr + '.';
    case 8: return landingVerdict(S.lastLanding);
    default: return 'Prêt quand tu l’es.';
  }
}
function addAlert(title, text, kind) {
  const d = document.createElement('div');
  d.className = 'alert' + (kind ? ' ' + kind : '');
  d.innerHTML = '<b>' + esc(title) + '</b>' + esc(text);
  $('alerts').prepend(d);
  while ($('alerts').children.length > 4) $('alerts').lastChild.remove();
}

// ---------------- affichage du vol ----------------
function renderPhases(p) {
  $('phases').innerHTML = PHASES.map((n, i) => '<div class="ph ' + (p == null ? '' : (i < p ? 'done' : (i === p ? 'cur' : ''))) + '"><i></i>' + n + '</div>').join('');
}
function fmt(n, d = 0) { return n == null || !Number.isFinite(n) ? '—' : n.toLocaleString('fr-FR', { maximumFractionDigits: d, minimumFractionDigits: d }); }
// Affichage seulement : âge de réception locale, pas l’heure simulée.
let cockpitFrameAt = null;
function resetCockpitData() {
  cockpitFrameAt = null;
  $('telem').innerHTML = '<span class="muted small cockpit-telem-empty">En attente des données du simulateur…</span>';
  updateCockpitDataStatus();
}
function updateCockpitDataStatus(now = Date.now()) {
  const el = $('flightDataStatus');
  if (!el || !S.flight) return;
  const demo = S.flight.mode === 'demo';
  const age = cockpitFrameAt == null ? null : Math.max(0, Math.floor((now-cockpitFrameAt)/1000));
  let state = 'waiting', label = 'En attente des données';
  if (!demo && S.paused) { state = 'paused'; label = 'Vol en pause'; }
  else if (!demo && !S.simOk) { state = 'paused'; label = 'MSFS non connecté'; }
  else if (age != null && age >= 5) { state = 'stale'; label = 'Données anciennes'; }
  else if (age != null) { state = demo ? 'demo' : 'live'; label = demo ? 'Démonstration' : 'Source MSFS'; }
  else if (demo) label = 'Démonstration · en attente';
  else if (S.simOk) label = 'MSFS connecté · en attente';
  el.dataset.state = state;
  el.textContent = label + (age == null ? '' : ' · dernière réception ' + (age < 1 ? 'à l’instant' : 'il y a '+age+' s'));
}
function renderTelem(t) {
  if (!t) return;
  cockpitFrameAt = Date.now();
  updateCockpitDataStatus(cockpitFrameAt);
  const known = Number.isFinite;
  const unit = (n,u) => known(n) ? fmt(n)+u : '—';
  const alt = known(t.alt) && t.alt >= 18000 ? 'FL' + Math.round(t.alt / 100) : unit(t.alt,' ft');
  const items = [
    ['Altitude', alt], ['Vitesse indiquée', unit(t.ias,' kt')], ['Vitesse sol', unit(t.gs,' kt')],
    ['Vario', known(t.vs) ? (t.vs > 0 ? '+' : '') + unit(t.vs,' ft/min') : '—'], ['Cap', unit(t.hdg,'°')],
    ['Vent', known(t.windKt) && known(t.windDir) ? String(Math.round(t.windDir)).padStart(3, '0') + '° / ' + fmt(t.windKt) + ' kt' : '—']
  ];
  $('telem').innerHTML = items.map(([k, v]) => '<div class="tl"><div class="k">' + k + '</div><div class="v">' + v + '</div></div>').join('');
}
setInterval(() => { if (S.flight && $('tab-vol').classList.contains('on')) updateCockpitDataStatus(); },1000);
S.mapMode = 'route';
S.lastPos = null;
S.layers = { vol: { sat: false, radar: false, traffic: false, taxi: true }, ligne: { sat: false, radar: false, traffic:false } };
S.mapAtc = null; S.mapTaxi = null; S.mapTraffic = null;
const mapAtcSnapshot = () => S.store?.settings?.batcSync !== false && S.mapAtcKey===MaxDeparture.key(S.plan) && MapSync.age(S.mapAtc?.at,Date.now(),6000) ? S.mapAtc : null;
function ownGroundForMap() {
  const t=S.posT || S.lastT;
  return S.simOk && S.flight?.mode!=='demo' && t?.onGround===true && Number.isFinite(t.time) && MapSync.age(t.time*1000,Date.now(),5000) ? t : null;
}
function currentMapTaxi() {
  const a=mapAtcSnapshot(), t=ownGroundForMap(), r=S.mapTaxi;
  if (!S.layers.vol.taxi || !a || a.code!=='ok' || !t || !r || r.key!==S.mapAtcKey || !MapSync.age(r.route?.at,Date.now(),6000)) return null;
  if (MapSync.nm(t,r.route.anchor)>5 || r.route.side==='dep' && r.route.rwy!==a.departure?.rwy || r.route.side==='arr' && a.arrivalUnavailable) return null;
  return r.route;
}
async function refreshSceneMapTaxi(pl,key,a) {
  // Même endpoint et même OFP que LAT Charts ; pas de route OSM substituée.
  const own=ownGroundForMap();
  if(!own||a?.code!=='ok'||!S.layers.vol.taxi){S.mapTaxi=null;return;}
  const from=MapSync.nm(own,pl.origin),to=MapSync.nm(own,pl.destination);
  const side=Math.min(from,to)>4.4?null:to<=4.4&&(from>4.4||S.phase>=7||from>to)?'arr':'dep';
  if(!side){S.mapTaxi=null;return;}
  const old=S.mapTaxiRequest=(S.mapTaxiRequest||0)+1;
  try {
    const packet=await afv.mapTaxi(side);
    if(old!==S.mapTaxiRequest||key!==MaxDeparture.key(S.plan)||a!==S.mapAtc)return;
    const route=MapSync.taxi(pl,packet,side,ownGroundForMap(),a,Date.now());
    S.mapTaxi=route?{key,route}:null;
  } catch { if(old===S.mapTaxiRequest)S.mapTaxi=null; }
  if($('tab-vol')?.classList.contains('on'))renderMap(null);
}
function geographicCenter(x,y) {
  return {lon:((x%360)+360)%360-180,lat:Math.atan(Math.sinh((180-y)*Math.PI/180))*180/Math.PI};
}
function trafficStatus(which,center) {
  const target=$(which==='vol'?'mapTrafficStatus':'liveTrafic'); if(!target)return;
  if(!S.layers[which].traffic){target.textContent='';const d=$(which==='vol'?'mapTrafficDetail':'liveTrafficDetail');if(d)d.textContent='';return;}
  const obs=MapSync.observation(S.mapTraffic,center,Date.now());
  const detail=$(which==='vol'?'mapTrafficDetail':'liveTrafficDetail');
  if(detail?.dataset.contact&&!obs.some(a=>a.id===detail.dataset.contact)){detail.textContent='';delete detail.dataset.contact;}
  const ok=S.mapTraffic?.status==='ok'&&S.mapTraffic.center&&MapSync.nm(center,S.mapTraffic.center)<=5&&MapSync.age(S.mapTraffic.observedAt, Date.now(), 150000);
  target.textContent=ok?obs.length+' contact(s) ADS-B civils observés · 60 NM · '+new Date(S.mapTraffic.observedAt).toLocaleTimeString('fr-FR')+' · adsb.lol / ODbL 1.0 · pas une confirmation MSFS':
    (S.mapTraffic?.status==='limited'?'Quota ADS-B atteint':S.mapTraffic?.status==='unavailable'?'Source ADS-B indisponible':'En attente de contacts frais près du centre (2 min entre interrogations)')+' · couverture incomplète';
}
function drawRealTraffic(which,center,X,Y,size,ink,halo,visible=()=>true) {
  trafficStatus(which,center);
  if(!S.layers[which].traffic)return '';
  return MapSync.observation(S.mapTraffic,center,Date.now()).filter(visible).map(a=>{
    const track=Number.isFinite(a.track)?a.track:null;
    const info=a.callsign+' · '+(a.type||'type inconnu')+' · '+(a.onGround?'au sol':a.alt==null?'altitude inconnue':fmt(a.alt)+' ft baro')+(Number.isFinite(a.gs)?' · '+fmt(a.gs)+' kt sol':'')+' · observé '+new Date(a.at).toLocaleTimeString('fr-FR')+' · ADS-B, non confirmé dans MSFS';
    return '<g class="real-contact" data-adstrack="'+esc(a.id)+'" tabindex="0" role="button" aria-label="'+esc(info)+'" transform="translate('+X(a)+' '+Y(a)+')"><title>'+esc(info)+'</title><g transform="scale('+size+') rotate('+(track==null?0:track-90)+')"><circle r="15" fill="transparent"/>'+(track==null?'<circle r="4" fill="#129B9C" stroke="'+halo+'"/>':'<path d="M10 0 L-7 -6 L-3 0 L-7 6 Z" fill="#129B9C" stroke="'+halo+'" stroke-width="1.3"/>')+'</g><text x="'+(10*size)+'" y="'+(-5*size)+'" font-size="'+(10*size)+'" fill="'+ink+'" paint-order="stroke" stroke="'+halo+'" stroke-width="'+(2*size)+'">'+esc(a.callsign)+'</text></g>';
  }).join('');
}
function mapContactDetail(target) {
  const row=target.closest('[data-adstrack]');if(!row)return false;
  const text=row.getAttribute('aria-label');
  const detail=$(row.closest('#map')?'mapTrafficDetail':'liveTrafficDetail');
  detail.dataset.contact=row.dataset.adstrack;detail.textContent=text;
  if(detail.id==='liveTrafficDetail'&&$('homeMapOptions'))$('homeMapOptions').open=true;
  return true;
}
document.addEventListener('click',e=>mapContactDetail(e.target));
document.addEventListener('keydown',e=>{if(['Enter',' '].includes(e.key)&&mapContactDetail(e.target))e.preventDefault();});
let observationPending=false;
async function sampleMapTraffic() {
  const which=$('tab-vol')?.classList.contains('on')?'vol':$('tab-infos')?.classList.contains('on')?'ligne':null;
  if(!which||!S.layers[which].traffic||observationPending)return;
  const c=which==='vol'?S.mapCur:liveVB&&{cx:liveVB[0]+liveVB[2]/2,cy:liveVB[1]+liveVB[3]/2};
  if(!c||!Number.isFinite(c.cx)||!Number.isFinite(c.cy))return;
  observationPending=true;
  try { S.mapTraffic=await afv.mapTraffic(geographicCenter(c.cx,c.cy)); } catch { S.mapTraffic={status:'unavailable'}; }
  finally { observationPending=false; }
  if(which==='vol'&&S.layers.vol.traffic)renderMap(null);
  else if(S.layers.ligne.traffic)scheduleLiveMapRender();
}
setInterval(sampleMapTraffic,5000);
setInterval(()=>{if($('tab-vol')?.classList.contains('on')&&(S.layers.vol.taxi||S.layers.vol.radar||S.layers.vol.traffic))renderMap(null);
  if($('tab-infos')?.classList.contains('on')&&S.layers.ligne.radar)scheduleLiveMapRender();},10000);

// Squelette d'une carte : océan, satellite, terres, radar, puis le dessin du vol par-dessus.
function mapSkeleton(svg) {
  if (svg.querySelector('.fg')) return;
  svg.innerHTML = '<rect class="ocean" x="-2000" y="-2000" width="5000" height="5000" fill="#DCE6F5"/><g class="sat"></g>' +
    '<path class="landp" d="' + (window.WORLD_PATH || '') + '" fill="#F7F9FC" stroke="#B8C4DA" stroke-width="0.8" vector-effect="non-scaling-stroke"/><g class="radar"></g><g class="labels"></g><g class="apts"></g><g class="fg"></g>';
}
// Applique les fonds (plan / satellite / radar) à une carte : m = matrice Mercator → écran, view = zone visible.
function applyLayers(svg, which, m, view, ppu, redraw) {
  const L = S.layers[which];
  const mat = 'matrix(' + m.join(' ') + ')';
  for (const sel of ['.sat', '.landp', '.radar', '.labels', '.apts']) svg.querySelector(sel).setAttribute('transform', mat);
  svg.querySelector('.ocean').setAttribute('fill', L.sat ? '#0B1F3F' : '#DCE6F5');
  const land = svg.querySelector('.landp');
  land.setAttribute('fill', L.sat ? 'none' : '#F7F9FC');
  land.setAttribute('stroke', L.sat ? 'rgba(255,255,255,.55)' : '#B8C4DA');
  const res = MapLayers.fill(svg.querySelector('.sat'), { view, pxPerUnit: ppu, sat: L.sat, plan: !L.sat, radar: false, onReady: redraw }) || {};
  MapLayers.fill(svg.querySelector('.radar'), { view, pxPerUnit: ppu, sat: false, radar: L.radar, onReady: redraw });
  // satellite : noms des pays et des villes, frontières et routes par-dessus l'image, comme sur le plan, et les aéroports de la compagnie
  MapLayers.fill(svg.querySelector('.labels'), { view, pxPerUnit: ppu, labels: !!L.sat, onReady: redraw });
  drawAirports(svg.querySelector('.apts'), L.sat ? view : null, ppu);
  // zoomé : le plan détaillé ou le satellite remplace les contours simplifiés (qui ne tombent plus pile sur les côtes)
  if (res.plan) { land.setAttribute('fill', 'none'); land.setAttribute('stroke', 'none'); }
  else if (L.sat && res.z >= 6) land.setAttribute('stroke', 'none');
  if (which === 'vol') svg.dataset.cockpitMap = L.sat ? 'sat' : 'plan';
  svg.dataset.credit = MapLayers.credit(L, res);
  return res;
}
// Aéroports de la compagnie sur la carte satellite : un point et le code OACI, le nom de la ville quand on zoome.
// Tailles en pixels écran (pxu = pixels par unité Mercator), pour rester lisibles à tous les zooms.
S.apts = null;
function drawAirports(g, view, pxu) {
  if (!view || !S.apts || !pxu) { if (g.dataset.key) { g.textContent = ''; g.dataset.key = ''; } return; }
  const key = view.map((v) => v.toFixed(4)).join(',') + '|' + pxu.toFixed(3);
  if (g.dataset.key === key) return;
  g.dataset.key = key;
  const u = 1 / pxu, showCode = pxu > 2.5, showCity = pxu > 60;
  let h = '';
  for (const [icao, a] of Object.entries(S.apts)) {
    const x = MapLayers.LX(a.lon), y = MapLayers.LY(a.lat);
    if (x < view[0] - 1 || x > view[2] + 1 || y < view[1] - 1 || y > view[3] + 1) continue;
    h += '<g transform="translate(' + x + ' ' + y + ')"><circle r="' + (3.2 * u) + '" fill="#FFD45C" stroke="#0A1E4A" stroke-width="' + (1.2 * u) + '"/>' +
      (showCode ? '<text x="' + (5 * u) + '" y="' + (3.6 * u) + '" font-size="' + (11 * u) + '" font-weight="700" fill="#fff" stroke="#0A1E4A" stroke-width="' + (2.6 * u) + '" paint-order="stroke">✈ ' + esc(icao) + (showCity ? ' · ' + esc(a.city || a.name) : '') + '</text>' : '') + '</g>';
  }
  g.innerHTML = h;
}
afv.genGet().then((r) => { S.apts = r && r.airports; if (r && r.hub) { S.gen.hub = r.hub; S.gen.hubName = r.hubName; } }).catch(() => {});
function renderMap(t) {
  const pl = S.plan;
  const svg = $('map');
  mapSkeleton(svg);
  const fg = svg.querySelector('.fg');
  if (t && t.lat != null) S.lastPos = t; else t = t || S.lastPos;
  const pts = pl ? (pl.route_points && pl.route_points.length ? pl.route_points : [pl.origin, pl.destination]).map((p) => ({ lat: p.lat, lon: p.lon })) : [];
  if (!pl && !t) {
    $('mapSyncStatus').textContent='Charge un OFP SimBrief identifié pour la liaison ATC / LAT Charts.';
    $('mapFrom').textContent=''; $('mapTo').textContent='';
    S.mapCur={cx:180,cy:140,sc:.8};
    applyLayers(svg, 'vol', [0.8, 0, 0, 0.8, 300 - 180 * 0.8, 150 - 140 * 0.8], [0, 0, 360, 360], 0.8, () => renderMap(null));
    fg.innerHTML = drawRealTraffic('vol',geographicCenter(180,140),a=>MapLayers.LX(a.lon)*.8+156,a=>MapLayers.LY(a.lat)*.8+38,1,'#DAEDFF','#101F33') + '<rect x="120" y="128" width="360" height="34" rx="8" fill="#142941"/><text x="300" y="150" text-anchor="middle" fill="#D9E7F7" font-size="13">La carte suit l’avion dès le début du suivi</text>';
    return;
  }
  let box = S.mapMode === 'avion' && t ? [{ lat: t.lat - 2.2, lon: t.lon - 2.2 }, { lat: t.lat + 2.2, lon: t.lon + 2.2 }] : (pts.length ? pts.concat(S.trail) : [{ lat: t.lat - 2.2, lon: t.lon - 2.2 }, { lat: t.lat + 2.2, lon: t.lon + 2.2 }]);
  const taxi=currentMapTaxi();
  if(S.mapMode==='taxi'&&taxi)box=taxi.points.concat(taxi.anchor,ownGroundForMap());
  const xs = box.map((p) => MapLayers.LX(p.lon)), ys = box.map((p) => MapLayers.LY(p.lat));
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  let sc = Math.min(20000,540 / Math.max(S.mapMode==='taxi'&&taxi?0.015:0.3, x1 - x0), 240 / Math.max(S.mapMode==='taxi'&&taxi?0.015:0.3, y1 - y0));
  let cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  // vue libre : le pilote a déplacé ou zoomé la carte (molette, glisser, boutons + / −)
  if (S.mapMode === 'libre' && S.mapView) ({ cx, cy, sc } = S.mapView);
  S.mapCur = { cx, cy, sc };
  const ox = 300 - cx * sc, oy = 150 - cy * sc;
  const X = (p) => (MapLayers.LX(p.lon) * sc + ox).toFixed(1), Y = (p) => (MapLayers.LY(p.lat) * sc + oy).toFixed(1);
  const line = (arr) => arr.map((p, i) => (i ? 'L' : 'M') + X(p) + ' ' + Y(p)).join(' ');
  const ppu = sc * ((svg.clientWidth || 600) / 600);
  applyLayers(svg, 'vol', [sc, 0, 0, sc, ox, oy], [-ox / sc, -oy / sc, (600 - ox) / sc, (300 - oy) / sc], ppu, () => renderMap(null));
  const sat = S.layers.vol.sat;
  const ink = sat ? '#fff' : '#DCEEFF';
  const halo = '#101F33';
  let h2 = '';
  if (pl) h2 += '<path d="' + line(pts) + '" fill="none" stroke="' + (sat ? '#C9D4EE' : '#82C6EE') + '" stroke-width="2" stroke-dasharray="6 6"/>';
  if (S.trail.length > 1) h2 += '<path d="' + line(S.trail) + '" fill="none" stroke="' + (sat ? '#3DDC84' : '#56E0CA') + '" stroke-width="3"/>';
  if (pl) {
    for (const [p, dy] of [[pl.origin, -12], [pl.destination, 22]]) {
      h2 += '<circle cx="' + X(p) + '" cy="' + Y(p) + '" r="6" fill="' + halo + '" stroke="' + ink + '" stroke-width="3"/>';
      h2 += '<text x="' + X(p) + '" y="' + (+Y(p) + dy) + '" text-anchor="middle" font-size="13" font-weight="700" fill="' + ink + '" paint-order="stroke" stroke="' + halo + '" stroke-width="3">' + esc(p.icao) + '</text>';
    }
    if (pl.tod) h2 += '<circle cx="' + X(pl.tod) + '" cy="' + Y(pl.tod) + '" r="4" fill="#E0A800"/><text x="' + X(pl.tod) + '" y="' + (Y(pl.tod) - 8) + '" text-anchor="middle" font-size="11" font-weight="700" fill="#FFE291" paint-order="stroke" stroke="#101F33" stroke-width="3">TOD</text>';
  }
  if (taxi && sc>80) {
    for (const w of taxi.ways) h2+='<path d="'+line(w.g.map(g=>({lat:g[0],lon:g[1]})))+'" fill="none" stroke="'+(w.k==='rwy'?'#777':'#A6B0BD')+'" stroke-width="'+(w.k==='rwy'?5:1.6)+'"/>';
    h2+='<path d="'+line(taxi.points)+'" fill="none" stroke="#FF9F00" stroke-width="4"'+(taxi.complete?'':' stroke-dasharray="5 4"')+'/>' + '<circle cx="'+X(taxi.anchor)+'" cy="'+Y(taxi.anchor)+'" r="5" fill="#FF9F00"/>';
  }
  h2+=drawRealTraffic('vol',geographicCenter(cx,cy),X,Y,1,ink,halo,a=>+X(a)>-20&&+X(a)<620&&+Y(a)>-20&&+Y(a)<320);
  if (t) h2 += '<g transform="translate(' + X(t) + ' ' + Y(t) + ') rotate(' + ((t.hdg || 0) - 90).toFixed(0) + ')"><path d="M12 0 L-8 -8 L-4 0 L-8 8 Z" fill="#C8102E" stroke="#fff" stroke-width="1.5"/></g>';
  if (S.layers.vol.radar) h2 += '<text x="592" y="292" text-anchor="end" font-size="10" fill="' + ink + '" paint-order="stroke" stroke="' + halo + '" stroke-width="3">Radar : RainViewer' + (MapLayers.currentRadar() ? ' · ' + new Date(MapLayers.state.radar.time).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : ' · données indisponibles') + '</text>';
  else if (sat) h2 += '<text x="592" y="292" text-anchor="end" font-size="10" fill="#fff">Images : Sentinel-2 cloudless (EOX)</text>';
  fg.innerHTML = h2;
  const atc=mapAtcSnapshot();
  const dep=atc?.code==='ok'?atc.departure:null, arr=atc?.code==='ok'?atc.arrival:null;
  const dBlocked=atc?.departureUnavailable,aBlocked=atc?.arrivalUnavailable;
  $('mapFrom').textContent = pl ? pl.origin.icao+' · '+(dBlocked?'piste ATC indisponible':dep?'ATC '+dep.rwy:pl.origin.rwy?'SimBrief '+pl.origin.rwy:'piste inconnue') : '';
  $('mapTo').textContent = pl ? pl.destination.icao+' · '+(aBlocked?'piste ATC indisponible':arr?'ATC '+arr.rwy:pl.destination.rwy?'SimBrief '+pl.destination.rwy:'piste inconnue') : '';
  let status='Route pointillée : SimBrief (pas une clairance).';
  if(pl&&atc?.code==='ok') {
    status+=' OFP concordant avec ATC LAT (même source locale que LAT Charts).';
    if(dep?.sid)status+=' SID '+dep.sid+' annoncée.';
    if(arr?.star)status+=' STAR associée '+arr.star+'.';
    if(dBlocked||aBlocked||dep&&dep.rwy!==MaxDeparture.runway(pl.origin.rwy)||arr&&arr.rwy!==MaxDeparture.runway(pl.destination.rwy)||dep?.sid&&dep.sid!==pl.sid||arr?.star&&arr.star!==pl.star)status+=' Piste/procédure différente : route SimBrief non recalculée.';
  } else if(pl) status+=' '+(atc?.code==='mismatch'?'ATC sur un autre OFP : pas de synchronisation.':'Clairance ATC non confirmée ou liaison inactive.');
  if(taxi)status+=' Roulage orange : scène MSFS / ATC LAT'+(taxi.complete?' confirmé.':', raccord final non confirmé.')+(sc<=80?' Zoom roulage pour l’afficher.':'');
  else if(S.mapMode==='taxi')status+=' Aucun trajet de roulage ATC frais confirmé.';
  $('mapSyncStatus').textContent=status;
  const detail=$('mapTrafficDetail');if(detail&&!S.layers.vol.traffic)detail.textContent='';
}
// Boutons Plan / Satellite / Radar (carte du tracker et carte des vols réels)
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-layer]'); if (!b) return;
  const [which, kind] = b.dataset.layer.split(':');
  const L = S.layers[which];
  if (['radar','traffic','taxi'].includes(kind)) L[kind] = !L[kind]; else L.sat = kind === 'sat';
  document.querySelectorAll('[data-layer^="' + which + ':"]').forEach((x) => {
    const k = x.dataset.layer.split(':')[1];
    const on = ['radar','traffic','taxi'].includes(k) ? L[k] : (k === 'sat' ? L.sat : !L.sat);
    x.classList.toggle('on', on); x.setAttribute('aria-pressed', String(on));
  });
  if (which === 'vol') renderMap(null); else if (which === 'ligne') renderLiveMap();
  if(kind==='traffic'&&L.traffic)sampleMapTraffic();
  if(kind==='taxi'&&L.taxi)refreshLatClearance();
});
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-mapmode]'); if (!b) return;
  S.mapMode = b.dataset.mapmode; S.mapView = null;
  document.querySelectorAll('[data-mapmode]').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', String(x === b)); });
  renderMap(null);
});
// Carte du vol : zoom (molette, double-clic, boutons + / −) et déplacement (glisser). « Route entière » ou « Suivre l’avion » recentre.
(function mapNav() {
  const svg = $('map');
  const MIN = 0.6, MAX = 20000;
  let raf = 0;
  const redraw = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; renderMap(null); }); };
  const free = () => {
    if (S.mapMode !== 'libre') {
      S.mapMode = 'libre';
      document.querySelectorAll('[data-mapmode]').forEach((x) => { x.classList.remove('on'); x.setAttribute('aria-pressed', 'false'); });
    }
    if (!S.mapView) S.mapView = Object.assign({}, S.mapCur || { cx: 180, cy: 140, sc: 0.8 });
    return S.mapView;
  };
  const toView = (e) => { const r = svg.getBoundingClientRect(); const k = Math.min(r.width / 600, r.height / 300) || 1; return { x: 300 + (e.clientX - (r.left + r.width / 2)) / k, y: 150 + (e.clientY - (r.top + r.height / 2)) / k }; };
  const zoomAt = (f, vx, vy) => {
    const v = free();
    const sc2 = Math.min(MAX, Math.max(MIN, v.sc * f));
    // le point sous la souris reste au même endroit
    const wx = v.cx + (vx - 300) / v.sc, wy = v.cy + (vy - 150) / v.sc;
    v.cx = wx - (vx - 300) / sc2; v.cy = wy - (vy - 150) / sc2; v.sc = sc2;
    redraw();
  };
  svg.addEventListener('wheel', (e) => { e.preventDefault(); const p = toView(e); zoomAt(Math.exp(-e.deltaY * 0.0015), p.x, p.y); }, { passive: false });
  svg.addEventListener('mousedown', (e) => e.preventDefault()); // pas de sélection de texte en faisant glisser
  svg.addEventListener('dblclick', (e) => { const p = toView(e); zoomAt(2, p.x, p.y); });
  let drag = null;
  svg.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('[data-adstrack]')) return;
    e.preventDefault();
    const v = free(); const p = toView(e);
    drag = { x: p.x, y: p.y, cx: v.cx, cy: v.cy, id: e.pointerId, moved: false };
    svg.setPointerCapture(e.pointerId); svg.classList.add('grab');
  });
  svg.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const p = toView(e), v = S.mapView;
    v.cx = drag.cx - (p.x - drag.x) / v.sc; v.cy = drag.cy - (p.y - drag.y) / v.sc;
    redraw();
  });
  const end = (e) => { if (drag && e.pointerId === drag.id) { drag = null; svg.classList.remove('grab'); } };
  svg.addEventListener('pointerup', end); svg.addEventListener('pointercancel', end);
  document.addEventListener('click', (e) => {
    const z = e.target.closest('[data-mapzoom]'); if (!z) return;
    zoomAt(z.dataset.mapzoom === 'in' ? 1.6 : 1 / 1.6, 300, 150);
  });
})();
function renderTod(tod, phase) {
  const el = $('todText');
  if (!S.plan || !S.plan.destination) { el.textContent = 'Charge un plan SimBrief pour que Max calcule le TOD.'; return; }
  if (phase != null && phase >= 5) { el.textContent = 'TOD passé : descente en cours.'; return; }
  if (!tod) { el.textContent = 'Le calcul commence après le décollage.'; return; }
  if (tod.passed) { el.textContent = 'TOD passé : commence la descente.'; return; }
  el.textContent = 'TOD dans ' + fmt(tod.distNm) + ' NM' + (tod.minutes != null ? ' (environ ' + fmt(tod.minutes) + ' min)' : '') + '.';
}

// ---------------- préparation ----------------
function renderPlan() {
  const p = S.plan;
  const box = $('planBox');
  if (!p) { box.hidden = true; return; }
  box.hidden = false;
  const steps = p.steps && p.steps.length ? p.steps.map((s) => 'FL' + Math.round(s.alt / 100) + ' à ' + esc(s.ident)).join(', ') : 'aucun';
  box.innerHTML =
    '<div><div class="k">Vol</div><b>' + esc(p.callsign || '—') + '</b></div>' +
    '<div><div class="k">Appareil ('+(p.latDispatch?'LAT Dispatch':'SimBrief')+')</div><b>' + esc(p.aircraft || '—') + '</b></div>' +
    '<div><div class="k">Départ</div><b>' + esc(p.origin.icao) + '</b> · piste ' + esc(p.origin.rwy || '—') + '</div>' +
    '<div><div class="k">Arrivée</div><b>' + esc(p.destination.icao) + '</b> · piste ' + esc(p.destination.rwy || '—') + '</div>' +
    '<div><div class="k">Croisière</div><b>' + (p.cruiseAlt?'FL'+Math.round(p.cruiseAlt/100):'Non renseignée') + '</b></div>' +
    '<div><div class="k">Paliers de montée</div>' + steps + '</div>' +
    (p.metarDep ? '<div class="full"><div class="k">Météo départ</div><div class="metar">' + esc(p.metarDep) + '</div></div>' : '') +
    (p.metarArr ? '<div class="full"><div class="k">Météo arrivée</div><div class="metar">' + esc(p.metarArr) + '</div></div>' : '') +
    '<div class="full"><div class="k">Pistes en service (trafic réel, NOTAM, vent)</div><div id="pistesBox" class="pistes">' + pistesHtml() + '</div></div>' +
    (p.demo ? '<div class="full muted small">Plan de démonstration.</div>' : p.latDispatch?'<div class="full muted small">LAT Dispatch · simulation. '+esc(p.dispatchRoute?'Route indicative '+p.dispatchRoute.source+' · '+p.dispatchRoute.cycle+' · à vérifier dans le FMS.':'Route IFR non disponible : suivi du trajet LAT uniquement.')+'</div>':'');
  if (!p.demo && (!S.pistes || S.pistes.for !== planKey(p))) refreshPistes(false, true);
}
// ---------- pistes en service : trafic réel autour de l'aéroport, pistes fermées par NOTAM, vent ----------
const ofpIdentity = p => p ? JSON.stringify([p.generatedAt||null,p.callsign||'',p.origin?.icao||'',p.destination?.icao||'',p.route||'']) : '';
const completedOfp = p => !!p && (S.reports||[]).some(r=>r.mode!=='demo' && r.ofpIdentity && r.ofpIdentity===ofpIdentity(p));
const planKey = (p) => p ? p.origin.icao + '-' + p.destination.icao + '-' + (p.origin.rwy || '') + '-' + (p.destination.rwy || '') : '';
const SRC = { trafic: 'vue sur le trafic réel', sens: 'même sens que le trafic', vent: 'la plus face au vent', plan: 'pas de trafic ni de vent net : piste du plan' };
function pisteLine(d, label) {
  if (!d) return '<div class="muted small">' + label + ' : recherche…</div>';
  if (!d.rwy) return '<div class="muted small">' + label + ' ' + esc(d.icao) + ' : ' + esc(d.error || 'piste en service inconnue pour le moment') + '</div>';
  const warn = d.planClosed ? 'la piste ' + d.planRwy + ' du plan est fermée (NOTAM)' : d.reversed ? 'ton plan SimBrief prévoit la ' + d.planRwy + ', dans l’autre sens' : d.differs ? 'plan : ' + d.planRwy + ' (parallèle)' : '';
  const shut = (d.closed || []).map((c) => c.rwy + (c.partial ? ' (partiellement)' : '')).filter((x, i, a) => a.indexOf(x) === i);
  return '<div class="pl' + (d.planClosed || d.reversed ? ' bad' : d.differs ? ' warn' : ' ok') + '"><b>' + label + ' ' + esc(d.icao) + ' : ' + esc(d.rwy) + '</b> <span class="muted small">' + esc(SRC[d.source] || '') + (d.source === 'trafic' && d.detail ? ' : ' + esc(d.detail) : d.source === 'vent' && d.detail ? ' (' + esc(d.detail) + ')' : '') + '</span>' +
    (warn ? '<div class="small">⚠ ' + esc(warn) + '</div>' : '') + (shut.length ? '<div class="small muted">Fermée par NOTAM : ' + esc(shut.join(', ')) + '</div>' : '') + '</div>';
}
function pistesHtml() {
  const P = S.pistes;
  if (!P) return '<div class="muted small">Recherche des pistes en service…</div>';
  return pisteLine(P.dep, 'Départ') + pisteLine(P.arr, 'Arrivée') + '<div class="small muted">Mis à jour à ' + hLocal(P.at) + ' · <button class="linkbtn" data-pistes-refresh>Actualiser</button></div>';
}
async function refreshPistes(force, announce) {
  const p = S.plan; if (!p || p.demo) return null;
  const key = planKey(p);
  let r = null;
  try { r = await afv.getPistes(livePlan(p), force); } catch (e) { r = null; }
  if (!r || planKey(S.plan) !== key) return null;
  S.pistes = Object.assign({ for: key, at: Date.now() }, r);
  const box = $('pistesBox'); if (box) box.innerHTML = pistesHtml();
  if (announce) {
    const warn = [r.dep, r.arr].filter((d) => d && d.rwy && (d.planClosed || d.reversed));
    if (warn.length) { const txt = warn.map((d) => d.say).join(' '); addAlert('Pistes en service', txt, 'red'); maxSays(txt); }
  }
  return S.pistes;
}
document.addEventListener('click', (e) => { if (e.target.closest('[data-pistes-refresh]')) { const b = $('pistesBox'); if (b) b.innerHTML = '<div class="muted small">Recherche des pistes en service…</div>'; refreshPistes(true, false); } });
function renderAircraftSelect() {
  const sel = $('selAircraft');
  const now = Date.now();
  const fleet = S.store.fleet;
  const opts = ['<option value="">Aucun (pas de suivi au hangar)</option>'];
  fleet.forEach((a) => {
    const busy = a.repairUntil && a.repairUntil > now;
    opts.push('<option value="' + esc(a.reg) + '"' + (busy ? ' disabled' : '') + '>' + esc(a.reg) + ' · ' + esc(a.type) + (busy ? ' (au hangar)' : '') + '</option>');
  });
  sel.innerHTML = opts.join('');
}

async function refreshFreeAccess(){
  const state=S.freeFlight;if(!state)return false;
  try{const before=await afv.pilotAccess();if(before?.status!=='active'||before.matricule!==state.who)throw Error('Compte modifié.');
    const r=await afv.assignmentRequest('portal',{}),g=await afv.genGet(),after=await afv.pilotAccess();
    if(S.freeFlight!==state||after?.status!=='active'||after.matricule!==state.who||g.flight&&!g.flight.doneAt)throw Error('Sélection ou compte modifié.');
    state.assignment=r?.service||{status:'unavailable',rows:[]};return ['confirmed','non_installé'].includes(state.assignment.status);
  }catch(_){state.assignment={status:'unavailable',rows:[]};return false;}
}
function freeButton(){const b=$('btnFreeFlight');if(b){b.setAttribute('aria-pressed',String(!!S.freeFlight));b.textContent=S.freeFlight?'Quitter le vol libre':'Vol libre';b.classList.toggle('red',!!S.freeFlight);}}
$('btnFreeFlight')?.addEventListener('click',async()=>{
 if(S.flight||S.serviceBusy||S.freeBusy)return;
 if(S.freeFlight){S.freeFlight=null;S.plan=null;S.rotationBlocked=false;freeButton();renderPlan();renderMissionHint();renderDayNext(false);renderPilotService();$('sbMsg').textContent='Retour au planning équipage.';return;}
 S.freeBusy=true;
 try{const a=await afv.pilotAccess();if(a?.status!=='active')throw Error('Accès pilote non confirmé.');
   const g=await afv.genGet();if(g.flight&&!g.flight.doneAt)throw Error('Annule d’abord ta sélection active dans Ma journée.');
   const q=await afv.assignmentRequest('portal',{}),b=await afv.pilotAccess();
   if(b?.status!=='active'||b.matricule!==a.matricule||!['confirmed','non_installé'].includes(q?.service?.status))throw Error('Affectations non vérifiées. Actualise Ma journée.');
   S.freeFlight={who:a.matricule,assignment:q.service};S.plan=null;S.rotationBlocked=false;clearInterval(S.nextPoll);S.sbWatch=null;freeButton();
   renderPlan();renderMissionHint();renderDayNext(false);$('sbMsg').textContent='Vol libre actif · charge ton dossier SimBrief. Aucun vol du planning ni réservation automatique.';
 }catch(e){$('sbMsg').textContent=e.message;}finally{S.freeBusy=false;}
});
$('btnSimbrief').addEventListener('click', async () => {
  if(S.flight)return;
  if(S.gen?.sheetOwn===true&&S.gen.flight&&!S.gen.flight.doneAt&&!S.freeFlight){await openFlightDossier(serviceExpected(S.gen.flight));return;}
  $('sbMsg').textContent = 'Chargement…';
  try {
    if(S.freeFlight&&!await refreshFreeAccess())throw Error('Affectations personnelles non vérifiées.');
    const p = await afv.loadSimbrief();
    if(S.flight)return false;
    if(completedOfp(p)){S.rotationBlocked=true;$('sbMsg').textContent='Ce plan a déjà été volé. Génère le dossier SimBrief de la prochaine rotation.';return false;}
    const fit = planFitsPlanning(p);
    if (!fit.ok) { $('sbMsg').textContent = fit.why; return; }
    S.rotationBlocked=false; S.plan = p;
    $('sbMsg').textContent = 'Plan chargé.';
    renderPlan(); renderDayNext(false);
    renderMissionHint();
    showBriefing(S.plan, true);
  } catch (e) {
    $('sbMsg').textContent = (e.message || String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
  }
});

async function startFlight(mode) {
  if(S.flight||S.cancelFinalizing) return;
  const supportStartScope=window.PilotSupport?.scope(serviceModel());
  S.waitStart = null;
  if(mode==='sim' && (S.rotationBlocked || completedOfp(S.plan))) { $('startMsg').textContent='Prépare un nouveau plan SimBrief pour le prochain vol.'; return; }
  if(mode==='sim'&&S.freeFlight&&(!await refreshFreeAccess()||!window.ServiceRotation.freeAllowed(S.freeFlight.assignment,S.plan,Date.now()).ok)){$('startMsg').textContent='Vol libre non confirmé : charge un plan SimBrief compatible et libère les affectations qui se chevauchent.';return;}
  if (mode === 'sim' && !S.simOk) { $('startMsg').textContent = 'Lance d’abord Microsoft Flight Simulator.'; markSupportIssue('MSFS_NOT_CONNECTED',supportStartScope); return; }
  if (mode === 'demo') {
    S.plan = await afv.demoPlan();
    if (!S.plan) { $('startMsg').textContent = 'Le vol de démonstration est réservé à la direction.'; return; }
  }
  if(mode==='sim'&&S.plan?.latDispatch){await loadPlanning(true,false);if(!S.plan?.latDispatch||!samePlan(S.plan,S.gen.flight)||!exactServicePlan(S.plan,S.gen.flight)){$('startMsg').textContent='Dossier LAT Dispatch non confirmé. Regénère le plan.';return;}}
  const aircraft = $('selAircraft').value;
  const missionId = mode === 'demo' ? null : ($('selMission').value || null);
  const started=await afv.startFlight({ mode, plan: S.plan, aircraft, freeFlight:mode==='sim'&&!!S.freeFlight, demoHard: $('demoHard').checked, speed: 20, missionId });
  if(started?.ok===false){ $('startMsg').textContent=started.error||'Démarrage impossible.'; markSupportIssue('START_BLOCKED',supportStartScope); return; }
  clearInterval(S.nextPoll); S.sbWatch=null; S.rotationBlocked=false; setPrompt(null);
  S.lastLanding=null; S.lastTod=null; S.resumeSay=0; S.paused=false;
  S.flight = { mode, aircraft, id:started?.flightId || null };
  resetCockpitData();
  try { renderPlanning(); loadInfosNext(); } catch (e) { /* planning pas encore prêt */ }
  S.phase = 0; S.trail = []; queue.length = 0;
  opsReset();
  $('alerts').innerHTML = '';
  $('prep').hidden = true; $('live').hidden = false; $('btnStop').hidden = false;
  const curM = missionId && S.career ? S.career.missions.find((m) => m.id === missionId) : null;
  $('flightSub').textContent = (curM ? 'Mission : ' + curM.title + ' · ' : '') + (S.plan ? (S.plan.callsign || '') + ' · ' + S.plan.origin.icao + ' → ' + S.plan.destination.icao : 'Vol sans plan SimBrief') + (aircraft ? ' · ' + aircraft : '') + (mode === 'demo' ? ' · démonstration' : '');
  S.lastPos = null;
  renderPhases(0); renderMap(null); renderTod(null, 0);
  afv.voicePreload();
  renderMaxVoiceHint();
  $('maxPhase').textContent = 'Phase : Boarding';
  S.maxHist = []; S.infos = {}; S.co = Callouts.create();
  S.posCheck = mode !== 'demo';
  if (S.store && S.store.settings.maxOverlay !== false) await openMax();
  maxSays(adviceFor(0));
  pushMax();
  playPhaseAnnouncements(0);
  if (mode !== 'demo' && S.plan) {const current=S.flight;refreshPistes(true,false).then(P=>{if(P?.dep?.say)setTimeout(()=>{if(S.flight===current&&!S.paused)maxSays(P.dep.say);},12000);});}
}
// Le tracker a été fermé en plein vol (ou la fenêtre rouverte) : on reprend le vol là où il en était.
async function resumeFlight(fl) {
  S.plan = fl.plan || S.plan;
  S.flight = { mode: fl.mode, aircraft: fl.aircraft, id:fl.id || null };
  if(typeof UPD!=='undefined'&&UPD){renderUpdate();updPopup();}
  try { renderPlanning(); loadInfosNext(); } catch (e) { /* planning pas encore prêt */ }
  S.phase = fl.phase; S.paused=!!fl.paused; S.trail = []; queue.length = 0;
  resetCockpitData();
  opsReset();
  $('alerts').innerHTML = '';
  $('prep').hidden = true; $('live').hidden = false; $('btnStop').hidden = false;
  const curM = fl.missionId && S.career ? S.career.missions.find((m) => m.id === fl.missionId) : null;
  $('flightSub').textContent = (curM ? 'Mission : ' + curM.title + ' · ' : '') + (S.plan ? (S.plan.callsign || '') + ' · ' + S.plan.origin.icao + ' → ' + S.plan.destination.icao : 'Vol sans plan SimBrief') + (fl.aircraft ? ' · ' + fl.aircraft : '');
  S.lastPos = null;
  renderPhases(fl.phase); renderMap(null); renderTod(null, fl.phase);
  afv.voicePreload();
  renderMaxVoiceHint();
  $('maxPhase').textContent = 'Phase : ' + PHASES[fl.phase];
  S.maxHist = []; S.co = Callouts.create();
  if (S.store && S.store.settings.maxOverlay !== false) await openMax();
  pushMax();
  S.resumeSay = Date.now();
  if(fl.paused){$('flightSub').textContent='Vol sauvegardé · '+(fl.recoveryReason||'reprise à vérifier dans MSFS');return;}
  maxSays('Je reprends le vol' + (S.plan ? ' ' + S.plan.origin.icao + ' vers ' + S.plan.destination.icao : '') + ' là où on en était : phase ' + PHASES[fl.phase].toLowerCase() + '.' + (S.simOk ? '' : ' J’attends que le simulateur soit reconnecté.'));
}
// Dès que la position revient du simulateur, Max dit où on en est.
function resumeWhere() {
  if (!S.resumeSay || !S.ops) return;
  S.resumeSay = 0;
  const ctx = { t: S.lastT, plan: S.plan, route: S.route, ops: S.ops, tod: S.phase != null && S.phase < 5 ? S.lastTod : null, phase: S.phase, phaseName: PHASES[S.phase], now: Date.now() };
  const parts = [AskMax.answer('distance', ctx).text];
  if (S.ops.next) parts.push(AskMax.answer('prochain point', ctx).text);
  if (S.phase != null && S.phase < 5 && S.lastTod && S.lastTod.distNm != null) parts.push(AskMax.answer('tod', ctx).text);
  maxSays(parts.join(' '));
}
$('btnStart').addEventListener('click', async () => { if (!S.simOk) { await loadPlanForStart(); waitForSim(); return; } $('btnStart').disabled = true; try { await loadPlanForStart(); await startFlight('sim'); } finally { $('btnStart').disabled = false; } });
$('btnDemo').addEventListener('click', () => { if (S.isAdmin) startFlight('demo'); });
// le vol de démonstration n'est visible que pour la direction (admin du tracker)
S.isAdmin = false;
async function refreshDemoAccess() {
  let a = false; try { a = !!(await afv.isAdmin()); } catch (e) { a = false; }
  S.isAdmin = a; const b = $('demoBox'); if (b) b.hidden = !a;if(!a){clearSupportDirection();window.AssignmentsUI?.setDirectionAccess(false);window.AutoProgrammeUI?.setDirectionAccess(false);window.CrewRosterUI?.setAccess(false,false,'');const d=$('serviceDirection');if(d){d.hidden=true;d.open=false;}}
}
refreshDemoAccess();
// simulateur fermé ou retour au menu : le tracker a annulé le vol
afv.on('flight:cancelled', (d) => {
  if (!S.flight) return;
  resetFlightUi();
  cancelPlanned().catch(() => {}); // le vol du planning équipage est annulé aussi
  if (S.volDetached) afv.briefAction({ kind: 'vol', type: 'close' }); // tracker de vol détaché fermé aussi
  const txt = 'Vol annulé : ' + ((d && d.why) || 'simulateur fermé') + '. Aucun rapport n’est enregistré. Une affectation officielle reste au planning tant qu’elle n’est pas retirée explicitement.';
  addAlert('Vol annulé', txt, 'red');
  $('flightSub').textContent = txt;
});
// Annule le vol (ou la journée) choisi dans le planning équipage et libère l'avion réservé
async function cancelPlanned() {
  const g = S.gen && S.gen.flight;
  if (!g) return;
  S.gen.flight = await afv.genPick(null); S.gen.day = null;
  if (!g.doneAt && g.reg && (bookingOf(g.reg) || {}).mine) { await afv.fleetRelease(g.reg, 0); await loadBookings(true); }
  renderPlanning(); renderDayNext(false);
}
// Explicit abandonment, never a timed accidental second click.
let cancelContext=null,cancelBusy=false;
function closeCancellation(){
 if($('flightCancelDialog').open)$('flightCancelDialog').close();
 cancelContext=null;cancelBusy=false;$('btnCancelConfirm').disabled=true;
}
function cancellationNeedsReason(){return S.flight?.mode==='sim'&&((S.phase??0)>=2||cockpitFrameAt!=null&&S.lastT?.onGround===false);}
function refreshCancellation(){
 if(!cancelContext||!$('flightCancelDialog').open)return;
 const need=cancellationNeedsReason()||cancelContext.required;
 cancelContext.required=need;
 $('cancelReasonFields').hidden=!need;
 $('cancelPhase').textContent=S.flight?.mode==='demo'?'Démonstration — aucun motif transmis.':need?'Vol déjà engagé — annulation définitive du suivi.':'Suivi avant décollage — annulation de la préparation.';
 const code=$('cancelCode').value,detail=$('cancelNote').value;
 $('cancelNoteLabel').textContent=code==='AUTRE'?'Précision (obligatoire)':'Précision (facultative)';
 $('cancelNote').required=need&&code==='AUTRE';
 $('btnCancelConfirm').disabled=cancelBusy||S.flight!==cancelContext.flight||!S.flight?.id||need&&!window.FlightCancellation.reason(code,detail);
 $('btnCancelBack').disabled=cancelBusy;
 $('cancelCode').disabled=cancelBusy;$('cancelNote').disabled=cancelBusy;
}
function openCancellation(){
 if(!S.flight||cancelBusy||$('flightCancelDialog').open)return;
 cancelContext={flight:S.flight,required:cancellationNeedsReason()};
 $('cancelContext').textContent=((S.plan?.callsign||S.plan?.flightNumber||'Vol en cours')+' · '+(S.plan?.origin?.icao||'—')+' → '+(S.plan?.destination?.icao||'—'));
 $('cancelCode').value='';$('cancelNote').value='';$('cancelError').textContent='';
 $('flightCancelDialog').showModal();refreshCancellation();$('btnCancelBack').focus();
}
$('btnStop').addEventListener('click',openCancellation);
$('btnCancelBack').addEventListener('click',()=>{if(!cancelBusy)closeCancellation();});
$('flightCancelDialog').addEventListener('cancel',e=>{e.preventDefault();if(!cancelBusy)closeCancellation();});
$('cancelCode').addEventListener('change',refreshCancellation);
$('cancelNote').addEventListener('input',refreshCancellation);
$('btnCancelConfirm').addEventListener('click',async e=>{
 if(e.isTrusted!==true||cancelBusy||!cancelContext||S.flight!==cancelContext.flight||$('btnCancelConfirm').disabled)return;
 const current=cancelContext.flight;
 const request={confirmed:true,flightId:current.id,code:$('cancelCode').value,detail:$('cancelNote').value};
 cancelBusy=true;$('cancelError').textContent='Enregistrement…';refreshCancellation();
 try{
  const stopped=await afv.stopFlight(request);
  if(stopped?.ok!==true){
    if(cancelContext?.flight!==current)return;
    if(stopped?.reasonRequired)cancelContext.required=true;
    $('cancelError').textContent=stopped?.error||'Annulation non confirmée. Le suivi est conservé.';
    return;
  }
  // The actual report event may have finalized the flight while this dialog was open.
  // Never cancel its next assigned rotation or remove the newly completed report.
  if(stopped.completed||S.flight!==current){closeCancellation();return;}
  if(stopped.cancelled!==true){$('cancelError').textContent='Annulation non confirmée.';return;}
  S.cancelFinalizing=true;
  closeCancellation();
  resetFlightUi();
  let planningOK=true;
  try { await cancelPlanned(); } catch (_) { planningOK=false; }
  addAlert('Vol annulé','Le suivi est arrêté. Aucun rapport de vol terminé n’est enregistré. Une affectation officielle reste au planning tant qu’elle n’est pas retirée explicitement.','red');
  $('flightSub').textContent=stopped.recorded?'Vol annulé · motif enregistré sur ce PC ; transmission Direction en attente de confirmation.':current.mode==='demo'?'Démonstration arrêtée.':'Suivi annulé avant décollage.';
  if(!planningOK)$('flightSub').textContent+=' Vérifie ta sélection et ta réservation dans Ma journée.';
 }catch(_){if(cancelContext?.flight===current)$('cancelError').textContent='Annulation non confirmée. Vérifie le suivi avant de réessayer.';}
 finally{S.cancelFinalizing=false;cancelBusy=false;if(cancelContext?.flight===current)refreshCancellation();}
});
function resetFlightUi({ completed = false } = {}) {
  closeCancellation();
  if (curAudio) curAudio.pause();
  maxStop();
  queue.length = 0;
  S.flight = null; S.phase = null; S.paused = false;
  if(typeof UPD!=='undefined'&&UPD){renderUpdate();updPopup();}
  pushVol(true);
  if (S.maxPrompt && /Simulateur fermé/.test(S.maxPrompt.text)) setPrompt(null);
  try { renderPlanning(); loadInfosNext(); } catch (e) { /* planning pas encore prêt */ }
  if (!completed) afv.maxClose();
  $('prep').hidden = false; $('live').hidden = true; $('btnStop').hidden = true;
  $('flightSub').textContent = completed ? 'Vol terminé · rapport enregistré dans Mes vols' : 'Prépare ton vol pour commencer';
  renderPlan(); renderAircraftSelect();
}
// Bouton « Lancer MSFS » : Microsoft Flight Simulator 2024 par Steam ou le Microsoft Store
async function launchSim(btn) {
  if (btn) { btn.disabled = true; btn.textContent = 'Lancement…'; }
  const r = await afv.launchSim();
  if (r.already) maxSays('Le simulateur est déjà lancé.');
  else if (r.ok) maxSays('Je lance Microsoft Flight Simulator 2024' + (r.via === 'steam' ? ' par Steam' : '') + '. Charge ton vol à la porte, le tracker se connecte tout seul.');
  else maxSays(r.error || 'Je n’arrive pas à lancer le simulateur.');
  if (btn) setTimeout(() => { btn.disabled = false; btn.textContent = '▶ Lancer MSFS'; }, 20000);
}
$('btnLaunchSim').addEventListener('click', (e) => launchSim(e.currentTarget));
document.addEventListener('click', (e) => { const b = e.target.closest('[data-launchsim]'); if (b) launchSim(b); });
// Scènes des aéroports du jour (Community, comme Addons Linker)
async function scenesInfo() {
  let r; try { r = await afv.scenesStatus(); } catch (e) { return; }
  $('scenesMsg').textContent = !r.community ? 'Dossier Community de MSFS 2024 introuvable.' : !r.libs.length ? 'Bibliothèque de scènes pas encore trouvée : choisis-la.' : 'Bibliothèque : ' + r.libs.length + ' dossier' + (r.libs.length > 1 ? 's' : '') + (r.linked.length ? ' · activées : ' + [...new Set(r.linked.map((l) => l.icao))].join(', ') : '');
}
$('btnScenesLib').addEventListener('click', async () => { await afv.scenesChooseLib(); scenesInfo(); });
// conflit de scènes : laquelle désactiver
function conflictTxt(c) {
  const ap = spokenAirports(c.icao);
  if (c.kind === 'base') return 'Conflit à ' + ap + ' : la scène de base du jeu (« ' + c.deactivate.join(' », « ') + ' ») est aussi active. Désactive-la dans le gestionnaire de contenu de MSFS si le jeu le permet, je garde « ' + c.keep[0] + ' » du Community.';
  return c.kind === 'jeu'
    ? 'Conflit à ' + ap + ' : tu as aussi « ' + c.deactivate.join(' », « ') + ' » dans le jeu. Désactive-la dans le gestionnaire de contenu de MSFS, je garde « ' + c.keep[0] + ' » du Community.'
    : 'Conflit à ' + ap + ' : deux scènes dans ton Community. Décoche « ' + c.deactivate.join(' », « ') + ' » dans Addons Linker et garde « ' + c.keep[0] + ' ».';
}
$('btnScenesCheck').addEventListener('click', async () => {
  const r = await afv.scenesCheck();
  const txt = r.error ? r.error : r.conflicts.length ? r.conflicts.map(conflictTxt).join(' ') : 'Aucun conflit de scènes pour ' + r.icaos.map(spokenAirports).join(', ') + '.';
  $('scenesMsg').textContent = txt; maxSays(txt);
});
afv.on('scenes:changed', (d) => {
  if (!d) return;
  if (d.error) { maxSays(d.error); addAlert('Scènes',d.error); return; }
  const name = (i) => spokenAirports(i);
  const parts = [];
  const on = [...new Set((d.added || []).map((a) => a.icao))];
  if (on.length) parts.push('J’ai activé les scènes de ' + on.map(name).join(', ') + ' dans ton Community.' + (d.simRunning ? ' Redémarre MSFS avant le prochain départ pour les charger.' : ''));
  const off = [...new Set((d.removed || []).map((a) => a.icao))];
  if (off.length && !on.length) parts.push('J’ai retiré les scènes de ' + off.map(name).join(', ') + ' de ton Community.');
  for (const c of d.conflicts || []) parts.push(conflictTxt(c));
  if (d.missing && d.missing.length) parts.push('Pas de scène trouvée dans la bibliothèque pour ' + [...new Set(d.missing.map((x) => name(x.split(' ')[0])))].join(', ') + '.');
  if(d.scope==='rotation'&&parts.length&&Array.isArray(d.airports))parts.unshift('Scènes de la rotation prévisionnelle : '+d.airports.join(', ')+'.');
  if (parts.length) { maxSays(parts.join(' ')); addAlert('Scènes', parts.join(' ')); }
  scenesInfo();
});
// GSX : Max annonce l'embarquement, le plein, le catering, le repoussage et le débarquement
afv.on('gsx:event', (e) => {
  if (!e || !e.text) return;
  if (e.quiet) return; // étapes secondaires (passerelle, repoussage demandé, avancement de l'embarquement) : plus affichées, seulement dans le journal de bugs
  maxSays(e.text);
});
// Simulateur fermé ou revenu au menu pendant le vol : vol en pause, Max demande s'il faut l'arrêter
S.paused = false;
afv.on('flight:paused', (d) => {
  if (!S.flight || S.flight.mode === 'demo') return;
  S.paused = !!(d && d.paused);
  const sub = $('flightSub');
  if (S.paused) { if (!/en pause/.test(sub.textContent) && !/Vol sauvegardé/.test(sub.textContent)) sub.dataset.txt = sub.textContent; sub.textContent = 'Vol en pause : ' + (d?.reason || 'simulateur indisponible'); }
  else sub.textContent = sub.dataset.txt || (S.plan ? (S.plan.callsign || '')+' · '+S.plan.origin.icao+' → '+S.plan.destination.icao : 'Vol repris');
  loadInfosNext();
  if (S.paused) {
    // simulateur fermé : Max se tait (voix coupée, questions en attente annulées) ; le message reste écrit dans le tracker
    maxStop(); setPrompt(null);
    const text = 'Ton vol est sauvegardé et mis en pause. Reviens dans MSFS avec le même avion au dernier endroit : la reprise sera vérifiée avant de repartir.';
    maxSays(text, true);
    setPrompt({ text: 'Simulateur fermé : arrêter le vol ?', yes: 'Arrêter le vol', no: 'Je vais reprendre', onYes: () => {openCancellation();}, onNo: () => maxSays('D’accord, je garde ton vol en pause. Relance le simulateur au même endroit.', true) });
  } else {
    if (S.maxPrompt && /Simulateur fermé/.test(S.maxPrompt.text)) setPrompt(null);
    maxSays('Simulateur de retour : le vol reprend.');
  }
});
$('btnMute').addEventListener('click', () => {
  S.muted = !S.muted;
  if (S.muted && curAudio) curAudio.pause();
  $('btnMute').textContent = S.muted ? 'Remettre les annonces' : 'Couper les annonces';
  $('btnMute').setAttribute('aria-pressed', String(S.muted));
});
$('btnMaxMute').addEventListener('click', () => {
  S.maxMuted = !S.maxMuted;
  if (S.maxMuted) maxStop();
  $('btnMaxMute').textContent = S.maxMuted ? 'Rendre la voix à Max' : 'Couper Max';
  $('btnMaxMute').setAttribute('aria-pressed', String(S.maxMuted));
  pushMax();
});
$('btnMaxReset').addEventListener('click', async () => { if (!S.maxWin) openMax(); await afv.maxReset(); maxSays('Me revoilà, en bas à droite de ton écran.', true); });
$('btnMaxOverlay').addEventListener('click', () => { if (S.maxWin) afv.maxClose(); else openMax(); });
function renderMaxVoiceHint() {
  const s = S.store ? S.store.settings : {};
  const show = !!s.maxVoice && !voiceReady();
  $('maxVoiceHint').hidden = !show;
  $('btnMaxMute').hidden = !s.maxVoice || !voiceReady();
}

// ---------------- événements du tracker ----------------
afv.on('sim:status', (s) => setSim(s.connected, s.simulator));
function setSim(ok, name) {
  S.simOk = ok;
  $('simState').classList.toggle('ok', ok);
  const ls = $('btnLaunchSim'); if (ls) ls.hidden = ok;
  try { if (S.gen && S.gen.flight) renderPlanning(); } catch (e) { /* planning pas encore prêt */ }
  $('simText').textContent = ok ? 'Simulateur connecté' + (name ? ' (' + name + ')' : '') : 'Simulateur non connecté';
}
afv.on('flight:tick', (d) => {
  if (d.t) S.posT = d.t; // position de l'avion, même avant le suivi (carte de roulage au repoussage)
  if (!S.flight && S.waitStart && d.t) { waitTick(d.t); return; }
  if (!S.flight || !d.t) return;
  const t = d.t;
  S.lastT = t;
  refreshCancellation();
  const lastTr = S.trail[S.trail.length - 1];
  if (!lastTr || Math.abs(lastTr.lat - t.lat) + Math.abs(lastTr.lon - t.lon) > 0.02) S.trail.push({ lat: t.lat, lon: t.lon });
  renderTelem(t);
  renderMap(t);
  renderTod(d.tod, d.phase);
  S.lastTod = d.tod;
  pushVol();
  opsTick(t, d);
  tickCallouts(t);
  if (S.maxWin && Date.now() - (S.todPushAt || 0) > 5000) { S.todPushAt = Date.now(); pushMax(); }
  flightInfos(t, d);
  if (S.resumeSay) resumeWhere();
  // au début du vol : l'avion est-il bien à l'aéroport de départ du plan chargé ?
  if (S.posCheck && S.plan && t.onGround && S.plan.origin.lat) {
    S.posCheck = false;
    const dnm = hav(t, S.plan.origin);
    if (dnm > 10) { const txt = 'Attention : ton avion n’est pas à ' + S.plan.origin.icao + ', le départ du plan SimBrief chargé (' + S.plan.origin.icao + ' → ' + S.plan.destination.icao + '). Vérifie que tu as généré le bon vol.'; addAlert('Plan de vol', txt, 'red'); maxSays(txt); }
  } else if (S.posCheck && t && !t.onGround) S.posCheck = false;
});
afv.on('flight:event', (e) => {
  if (!S.flight) return;
  opsEvent(e);
  if (e.type === 'phase') {
    S.phase = e.phase;
    refreshCancellation();
    renderPhases(e.phase);
    pushVol(true);
    $('maxPhase').textContent = 'Phase : ' + e.name;
    if (e.phase !== 8) { const t = adviceFor(e.phase); if (t) maxSays(t); } // roulage : Max ne dit rien
    pushMax();
    if (e.phase === 4 && S.plan && !S.plan.demo) refreshPistes(true, false).then((P) => { if (P && P.arr) setTimeout(() => askArrRunway(P.arr), 9000); });
    if (e.phase === 7) setTimeout(() => { if (S.phase === 7) playPhaseAnnouncements(7); }, 12000);
    else if (e.phase !== 8) playPhaseAnnouncements(e.phase);
  } else if (e.type === 'joined') {
    addAlert('Vol rejoint en cours de route', 'L’avion était déjà en vol : le suivi reprend directement en phase ' + PHASES[e.phase].toLowerCase() + '.');
  } else if (e.type === 'warning') {
    addAlert('Max', e.text);
    maxSays(e.text);
  } else if (e.type === 'tod10') {
    const txt = 'TOD dans environ ' + fmt(e.minutes) + ' minutes. Prépare le briefing d’arrivée, la météo et la ' + rwy('destination') + '.';
    addAlert('TOD dans 10 minutes', txt);
    maxSays(txt);
  } else if (e.type === 'todNow') {
    const txt = 'TOD atteint : commence la descente maintenant.';
    addAlert('TOD atteint', txt, 'red');
    maxSays(txt);
  } else if (e.type === 'stepSoon' || e.type === 'step') {
    if (e.note) {
      addAlert('Palier prévu par SimBrief', e.note.text);
      if (e.note.voice) maxSays(e.note.text);
    }
  } else if (e.type === 'landing') {
    const lvl = e.level === 'normal' ? '' : (e.level === 'dur' ? 'red' : 'red');
    const txt = e.level === 'normal' ? 'Bel atterrissage : ' + e.rate + ' ft/min.' : 'Atterrissage dur : ' + e.rate + ' ft/min.';
    addAlert('Atterrissage', txt, lvl || 'ok');
    S.lastLanding = e; // Max en parle à la fin du vol, moteurs coupés
  } else if (e.type === 'hangar') {
    addAlert('Hangar', e.reg + ' part en maintenance pour ' + e.days + ' jours.', 'red');
  }
});
// Le hangar est désormais transmis par la file locale du processus principal,
// même si aucune fenêtre n'est disponible ou qu'une autre rotation commence.
afv.on('hangar:completion', (x) => {
  if(!x)return;
  if(x.status==='done'){loadBookings(true);loadHangar(true);if(!S.flight&&x.result)maxSays(x.result.kept? 'Je garde '+sayPlane(x.reg)+' pour ton prochain vol.':sayPlane(x.reg,null,true)+' rentre au hangar.');}
  else if(['review','uncertain'].includes(x.status)){addAlert('Hangar '+x.reg,x.reason,'red');loadHangar(true);}
});
afv.on('flight:report', (r) => {
  if(r.recoveryId && (S.reports||[]).some(x=>x.recoveryId===r.recoveryId))return;
  S.reports = [r].concat(S.reports || []);
  if(r.mode!=='demo'&&S.plan&&completedOfp(S.plan)){S.plan=null;S.rotationBlocked=true;S.pistes=null;}
  resetFlightUi({ completed: true });
  sideRefresh(); trayPush();
  flightOver();
  playPhaseAnnouncements(8);
  showReport(r);
  refreshRotation();
  if (r.mode !== 'demo') S.lastReportToken=r.recoveryId||r.date;
  if (r.mode !== 'demo') setTimeout(() => {if(!S.flight&&S.lastReportToken===(r.recoveryId||r.date))offerNextLeg(r);}, 14000); // après le message du hangar
  if (r.mission) maxSays(r.mission.validated ? 'Bravo commandant ! Mission validée, ' + r.mission.points + ' points de plus pour ta carrière.' : 'Mission non validée cette fois. ' + (r.mission.reason || ''));
});
// ---------- Arrivé à la gate : Max propose de préparer le vol suivant de « Ma journée » ----------
const samePlan = (p, f) => p && !completedOfp(p) && p.origin && p.destination && p.origin.icao === f.from && p.destination.icao === f.to;
function setPrompt(p) { S.maxPrompt = p; renderPrompt(); pushMax(); }
function renderPrompt() {
  const box = $('maxPrompt'); if (!box) return;
  const p = S.maxPrompt;
  box.hidden = !p;
  if (p) box.innerHTML = '<span>' + esc(p.text) + '</span><span class="row"><button class="btn small red" data-mprompt="yes">' + esc(p.yes) + '</button><button class="btn small ghost" data-mprompt="no">' + esc(p.no) + '</button></span>';
}
document.addEventListener('click', (e) => { const b = e.target.closest('[data-mprompt]'); if (b) answerPrompt(b.dataset.mprompt === 'yes'); });
function answerPrompt(yes) {
  const p = S.maxPrompt; if (!p) return;
  setPrompt(null);
  if (yes) p.onYes(); else if (p.onNo) p.onNo();
}
async function offerNextLeg(rep) {
  if(S.freeFlight)return;
  const priorAuto=['auto_official','auto_not_generated'].includes(S.plan2?.data?.service?.source?.autoMode);
  // Automatic mode never proposes random returns. After an actual report,
  // refresh the official personal assignments and offer only the confirmed next sector.
  try {
    const access=await afv.pilotAccess();if(access?.status==='active'&&rep?.mode!=='demo'&&!S.flight){
      const p=await afv.getPlanning(true,false);const mode=p?.service?.source?.autoMode;
      if(mode==='auto_official'||mode==='auto_not_generated'){
        await loadPlanning(true,access.admin===true);const m=serviceModel(),next=m?.current;
        if(S.flight)return;
        if(next?.kind==='assignment'&&next.from===rep.to&&next.arrEst>Date.now()&&next.reg===rep.companyReg&&m.canPrepare){
          setPrompt({text:'Prochain secteur confirmé : '+next.number+' '+next.from+' → '+next.to+'. Afficher la feuille et ouvrir SimBrief ?',yes:'Préparer le secteur',no:'Plus tard',onYes:async()=>{await showTab('planning');const fresh=serviceModel();if(fresh?.current?.kind==='assignment'&&window.PilotService.sameAssignment(fresh.current,next)&&fresh.canPrepare){const b=$('pilotService')?.querySelector('[data-service-assigned]');if(b&&!b.disabled)b.click();}},onNo:()=>maxSays('Ton secteur confirmé reste dans Ma journée.')});
        }else maxSays('Le prochain secteur doit être confirmé dans le programme officiel. Aucune destination n’est inventée.');
        return;
      }
    }
  }catch(_){/* legacy fallback only when no automatic mode was confirmed */}
  if(priorAuto)return;
  const gl = S.gen && S.gen.day && S.gen.flight && !S.gen.flight.doneAt && S.gen.day.some((l) => l.doneAt && l.from === rep.from && l.to === rep.to) ? S.gen.flight : null;
  if (gl) {
    if (S.flight) return;
    const i = S.gen.day.findIndex((l) => l.key === gl.key) + 1;
    const text = 'Bien arrivé à ' + rep.to + ' ! Vol suivant de ta journée, ' + i + ' sur ' + S.gen.day.length + ' : ' + gl.number + ', ' + gl.from + ' vers ' + gl.to + ', départ prévu ' + sayTime(gl.depEst) + '. Je prépare le plan de vol sur SimBrief ?';
    maxSays(text);
    setPrompt({ text: 'Préparer ' + gl.number + ' ' + gl.from + ' → ' + gl.to + ' sur SimBrief ?', yes: 'Oui, prépare-le', no: 'Plus tard', onYes: () => loadNextPlan(gl, gl.number), onNo: () => maxSays('D’accord. Il t’attend dans le planning équipage.') });
    return;
  }
  const g = S.gen && S.gen.flight;
  if (g && g.from === rep.from && g.to === rep.to) {
    if (S.flight) return;
    S.gen.from = null; S.gen.seed++;
    const atHub = S.gen.hub && rep.to === S.gen.hub;
    const text = 'Bien arrivé à ' + rep.to + ' ! ' + (atHub ? 'Te voilà de retour au hub. ' : '') + (g.reg ? sayPlane(g.reg, g.type, true) + ' reste à ' + rep.to + '. ' : '') +
      (S.gen.hub && !atHub ? 'On est loin de ton hub (' + (S.gen.hubName || S.gen.hub) + ') : je te propose en premier le vol de retour. ' : '') + 'Je te propose d’autres vols au départ de ' + rep.to + ' ?';
    maxSays(text);
    setPrompt({ text: 'Voir les vols au départ de ' + rep.to + ' ?', yes: 'Oui, montre-moi', no: 'Plus tard', onYes: () => { showTab('planning'); $('serviceLegacy').open=true; genLoad(); }, onNo: () => maxSays('D’accord. Ils t’attendent dans le planning équipage.') });
    return;
  }
  try { S.plan2.data = await afv.getPlanning(false); } catch (e) { /* hors ligne : on garde la dernière journée connue */ }
  const d = S.plan2.data; if (!d || !d.mine || !d.mine.length || S.flight) return;
  const byKey = Object.fromEntries(d.flights.map((f) => [f.key, f]));
  const mine = d.mine.map((k) => byKey[k]).filter(Boolean);
  if (!mine.some((f) => f.from === rep.from && f.to === rep.to)) return; // ce vol n'était pas dans la journée
  const nx = nextDayLeg();
  if (!nx) { maxSays('C’était le dernier vol de ta journée. Bravo commandant, bon repos !'); return; }
  const f = nx.f, own = companyPlane(S.plan2.myReg);
  const num = own ? String(f.number || f.callsign).replace(/^AF\s?/, 'LAT') : (f.number || f.callsign);
  const text = 'Bien arrivé à ' + rep.to + ' ! Prochain vol de ta journée : ' + num + ', ' + f.from + ' vers ' + f.to + (f.depEst ? ', départ prévu ' + hhZ(f.depEst) : '') + '. Je prépare le plan de vol sur SimBrief ?';
  maxSays(text);
  setPrompt({ text: 'Préparer ' + num + ' ' + f.from + ' → ' + f.to + ' sur SimBrief ?', yes: 'Oui, prépare-le', no: 'Plus tard', onYes: () => loadNextPlan(f, num), onNo: () => maxSays('D’accord. Tu le retrouves dans « Ma journée » quand tu veux.') });
}
// Prépare le vol suivant : si le plan est déjà fait sur SimBrief, Max le charge tout de suite ; sinon il ouvre
// SimBrief déjà rempli et charge le plan tout seul dès que le pilote a cliqué sur « Generate Flight ».
// Plan SimBrief généré pour le vol f : le tracker le détecte tout seul (toutes les 15 s pendant 20 min,
// et dès que tu reviens dans le tracker). Seul un plan du bon trajet, généré après l'ouverture de SimBrief, est pris.
function watchSimbrief(f, num, since, exact=false) {
  clearInterval(S.nextPoll);
  S.plan2.dayErr='';
  S.sbWatch = { f, num, exact, since: since || Date.now(), until: Date.now() + 20 * 60000 };
  S.nextPoll = setInterval(checkSimbrief, 15000);
}
function exactServicePlan(p,f){
  const norm=x=>String(x||'').trim().toUpperCase().replace(/\s+/g,'');const reg=x=>norm(x).replace(/-/g,'');
  const n=norm(f?.number),pn=norm(p?.flightNumber),cs=norm(p?.callsign);
  return /^LAT[0-9]{2,4}[A-Z]?$/.test(n)&&(pn===n||cs===n||pn===n.slice(3)&&cs===n)&&reg(p?.registration)===reg(f?.reg)&&reg(f?.reg).length>2&&norm(p?.aircraft)===norm(f?.type);
}
function reusableServicePlan(p,f,now=Date.now()){
  return !!p&&!p.demo&&!p.latDispatch&&samePlan(p,f)&&exactServicePlan(p,f)&&Number.isFinite(p.generatedAt)&&p.generatedAt<=now+120000&&now-p.generatedAt<=6*3600000&&Number.isFinite(p.schedOut)&&Number.isFinite(f?.depEst)&&new Date(p.schedOut).toISOString().slice(0,10)===new Date(f.depEst).toISOString().slice(0,10)&&Math.abs(p.schedOut-f.depEst)<=30*60000;
}
async function checkSimbrief() {
  const w = S.sbWatch; if (!w || S.sbBusy) return;
  if (S.flight || Date.now() > w.until) { clearInterval(S.nextPoll); S.sbWatch = null; if(!S.flight){S.plan2.dayErr='Import automatique en attente. Génère le plan dans SimBrief puis réessaie si nécessaire.';if(w.exact&&sameServiceExpected(serviceModel()?.current,w.f))markSupportIssue('OFP_UNAVAILABLE');renderPilotService();} return; }
  S.sbBusy = true;
  try {
    const p = await afv.loadSimbrief();
    if (!S.flight && S.sbWatch===w && (w.exact?reusableServicePlan(p,w.f):samePlan(p,w.f)&&p.generatedAt&&p.generatedAt>=w.since-120000)) {
      clearInterval(S.nextPoll); S.sbWatch = null;
      S.plan2.dayErr=''; S.rotationBlocked=false; S.plan = p; renderPlan(); renderMissionHint(); renderDayNext(); try { renderPlanning(); } catch (e) { /* rien */ }
      if(w.exact&&S.gen?.sheetOwn===true&&sameServiceExpected(S.gen.flight,w.f))void openFlightDossier(serviceExpected(w.f),true);
      maxSays('Plan ' + (w.num || '') + ' ' + w.f.from + ' → ' + w.f.to + ' reçu de SimBrief et chargé dans le tracker' + (p.fuelPlanKg ? ', carburant prévu ' + Math.round(p.fuelPlanKg).toLocaleString('fr-FR') + ' kilos' : '') + '.');
    }
  } catch (e) { /* pas encore de plan ou SimBrief injoignable */ } finally { S.sbBusy = false; if(S.sbWatch===w&&Date.now()-w.since>=120000&&!S.plan2.dayErr){S.plan2.dayErr='Plan pas encore reçu. Tu peux réessayer l’import après Generate Flight.';if(w.exact&&sameServiceExpected(serviceModel()?.current,w.f))markSupportIssue('OFP_UNAVAILABLE');renderPilotService();} }
}
// Nouveau plan généré sur SimBrief (n'importe quand, hors vol) : détecté et chargé tout seul, Max le dit
S.sbLast = null; // identifiant du dernier plan SimBrief vu
async function autoSimbrief() {
  if (!S.store || !S.store.settings.simbrief || S.flight || S.sbBusy || S.sbWatch || S.plan?.latDispatch) return;
  S.sbBusy = true;
  try {
    const p = await afv.loadSimbrief();
    const id = String(p.generatedAt || '') + '|' + planKey(p) + '|' + (p.callsign || '');
    const first = S.sbLast == null;
    if (id === S.sbLast) return;
    S.sbLast = id;
    if (S.flight || completedOfp(p)) return;
    const same = S.plan && !S.plan.demo && planKey(S.plan) === planKey(p) && S.plan.generatedAt === p.generatedAt;
    if (same) return; // déjà chargé (bouton, journée de vols…)
    if (!planFitsPlanning(p).ok) return;
    if(S.gen?.sheetOwn&&S.gen.flight&&!S.gen.flight.doneAt&&!reusableServicePlan(p,S.gen.flight))return; // pas le vol choisi dans le planning équipage : pas chargé
    // au lancement du tracker : seulement un plan récent (moins de 3 h) et s'il n'y en a pas déjà un
    if (first && (S.plan || !p.generatedAt || Date.now() - p.generatedAt > 3 * 3600000)) return;
    S.rotationBlocked=false; S.plan = p; renderPlan(); renderMissionHint(); renderDayNext(false); try { renderPlanning(); } catch (e) { /* rien */ }
    $('sbMsg').textContent = 'Plan chargé : ' + (p.callsign ? p.callsign + ' · ' : '') + p.origin.icao + ' → ' + p.destination.icao + '.';
    if(S.gen?.sheetOwn===true&&S.gen.flight&&!S.gen.flight.doneAt&&reusableServicePlan(p,S.gen.flight))void openFlightDossier(serviceExpected(S.gen.flight),true);
    maxSays('Ton plan de vol est prêt dans SimBrief' + (p.callsign ? ', ' + p.callsign : '') + ', de ' + p.origin.icao + ' vers ' + p.destination.icao + ' : je l’ai chargé tout seul dans le tracker' + (p.fuelPlanKg ? ', carburant prévu ' + Math.round(p.fuelPlanKg).toLocaleString('fr-FR') + ' kilos' : '') + '.');
  } catch (e) { /* pas de plan ou SimBrief injoignable */ } finally { S.sbBusy = false; }
}
setTimeout(autoSimbrief, 8000);
setInterval(autoSimbrief, 90000); // toutes les 1 min 30
window.addEventListener('focus', () => { if (S.sbWatch) checkSimbrief(); else autoSimbrief(); });
document.addEventListener('click', (e) => { const a = e.target.closest('[data-daysb]'); if (a && S.gen && S.gen.flight) { watchSimbrief(S.gen.flight, S.gen.flight.number,undefined,true); maxSays('Je surveille SimBrief : dès que tu as cliqué sur « Generate Flight », je charge le plan tout seul.'); } });
async function loadNextPlan(f, num) {
  clearInterval(S.nextPoll);
  const tryLoad = async () => { try { const p = await afv.loadSimbrief(); if (!S.flight && samePlan(p, f)) { S.rotationBlocked=false; S.plan = p; renderPlan(); renderMissionHint(); renderDayNext(); return true; } } catch (e) { /* pas encore de plan ou SimBrief injoignable */ } return false; };
  const done = () => maxSays('Plan ' + num + ' ' + f.from + ' → ' + f.to + ' chargé dans le tracker' + (S.plan.fuelPlanKg ? ', carburant prévu ' + Math.round(S.plan.fuelPlanKg).toLocaleString('fr-FR') + ' kilos' : '') + '. Place l’avion à ' + f.from + ' et démarre le suivi quand tu es prêt.');
  if (await tryLoad()) { done(); return; }
  window.open(planSimbrief(f), '_blank');
  maxSays('J’ouvre SimBrief avec le vol ' + num + ' déjà rempli. Clique sur « Generate Flight » en bas de la page : je charge le plan tout seul dès qu’il est prêt.');
  watchSimbrief(f, num);
}
afv.on('fleet:changed', (f) => { S.store.fleet = f; renderFleet(); renderAircraftSelect(); });

// ---------------- ponctualité ----------------
const hhmmZ = (t) => t!=null&&Number.isFinite(new Date(t).getTime()) ? new Date(t).toISOString().slice(11, 16) + 'Z' : '—';
function ponctLabel(p) {
  if (!p) return '';
  if (p.arrDelay < -1) return 'À l’heure (' + -p.arrDelay + ' min d’avance)';
  if (p.arrDelay <= 1) return 'Pile à l’heure';
  if (p.onTime) return 'À l’heure (+' + p.arrDelay + ' min)';
  return 'En retard de ' + (p.arrDelay >= 60 ? Math.floor(p.arrDelay / 60) + ' h ' + String(p.arrDelay % 60).padStart(2, '0') : p.arrDelay + ' min');
}
function ponctBox(p) {
  if (!p) return '';
  return '<div class="ponct ' + (p.onTime ? 'ok' : 'late') + '"><b>' + (p.onTime ? '⏱ ' : '⚠ ') + esc(ponctLabel(p)) + '</b><span>' + esc(p.number) + ' prévu ' + hhmmZ(p.schedDep) + ' → ' + hhmmZ(p.schedArr) +
    ' · réel ' + (p.actualOut ? hhmmZ(p.actualOut) : '—') + ' → ' + hhmmZ(p.actualIn) + (p.depDelay != null ? ' · départ ' + (p.depDelay > 0 ? '+' + p.depDelay + ' min' : p.depDelay < 0 ? p.depDelay + ' min' : 'à l’heure') : '') + '</span></div>';
}

function showReport(r) {
  const h = (m) => (m == null ? '—' : Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0'));
  $('reportBody').innerHTML = '<div class="muted">' + esc(r.callsign || '') + ' ' + esc(r.from) + ' → ' + esc(r.to) + (r.aircraft ? ' · ' + esc(r.aircraft) : '') + '</div><div class="rep">' +
    [['Temps bloc', h(r.blockMinutes)], ['Temps de vol', h(r.flightMinutes)], ['Distance', fmt(r.distanceNm) + ' NM'], ['Carburant utilisé', r.fuelUsedKg == null ? '—' : fmt(r.fuelUsedKg) + ' kg'], ['Atterrissage', Number.isFinite(r.debrief?.version===2?r.debrief.landing?.rate:r.landingRate) ? (r.debrief?.version===2?r.debrief.landing.rate:r.landingRate) + ' ft/min' : '—'], ['Altitude max', 'FL' + Math.round(r.maxAlt / 100)]].concat(r.gsx ? [['Passagers (GSX)', r.gsx.pax != null ? String(r.gsx.pax) : '—'], ['Embarquement', r.gsx.boardingMin != null ? r.gsx.boardingMin + ' min' : '—']].concat(r.gsx.refuelMin != null ? [['Plein', r.gsx.refuelMin + ' min']] : []) : [])
      .map(([k, v]) => '<div><div class="k">' + k + '</div><div class="v">' + v + '</div></div>').join('') + '</div>' + ponctBox(r.ponctualite) + missionResult(r.mission) + DebriefView.render(r) + (r.rotation?.version===1&&Number.isFinite(r.rotation.minutes)?'<div class="debrief-card"><h4>Escale de rotation</h4><p>'+esc(r.rotation.reg)+' · '+esc(r.rotation.airport)+' · '+esc(r.rotation.minutes)+' min après le vol '+esc(r.rotation.previousNumber)+' (parking enregistré → début roulage confirmé)</p></div>':'') + '<p class="muted small">Rapport enregistré dans « Mes vols ».</p>';
  $('reportModal').hidden = false;
  $('reportBody').scrollTop = 0;
}
$('btnCloseReport').addEventListener('click', () => { $('reportModal').hidden = true; });
$('btnReportFb').addEventListener('click', () => { $('reportModal').hidden = true; showTab('avis'); });

// ---------------- hangar ----------------
function renderFleet() {
  if (!$('fleet')) return; // l'ancien « Hangar & flotte » a été remplacé par le Hangar de la compagnie
  const now = Date.now();
  const f = S.store.fleet;
  const busy = f.filter((a) => a.repairUntil && a.repairUntil > now).length;
  $('fleetCount').textContent = f.length ? (f.length - busy) + ' disponibles sur ' + f.length + ' appareils' : 'Aucun appareil pour le moment';
  $('r1').textContent = S.store.settings.hard1; $('r2').textContent = S.store.settings.hard2;
  if (!f.length) { $('fleet').innerHTML = '<div class="empty">Ta flotte est vide. Ajoute les avions que tu veux utiliser : ce sera ta flotte limitée.</div>'; return; }
  $('fleet').innerHTML = f.map((a, i) => {
    const m = a.repairUntil && a.repairUntil > now;
    const days = m ? Math.ceil((a.repairUntil - now) / 86400000) : 0;
    const health = a.health || 100;
    return '<div class="plane"><div class="row between"><span class="reg">' + esc(a.reg) + '</span><span class="badge' + (m ? ' red' : '') + '">' + (m ? 'Au hangar' : 'Disponible') + '</span></div>' +
      '<div>' + esc(a.type) + '</div><div class="bar"><i style="width:' + health + '%"></i></div>' +
      '<div class="muted small">' + (m ? esc(a.reason || 'Réparation') + ' · retour dans ' + days + ' jour' + (days > 1 ? 's' : '') : 'État ' + health + ' %') + '</div>' +
      '<div class="row">' + (m ? '<button class="btn small ghost" data-repair="' + i + '">Terminer la réparation</button>' : '') + '<button class="btn small ghost" data-del="' + i + '">Retirer</button></div></div>';
  }).join('');
}
if ($('fleet')) $('fleet').addEventListener('click', async (ev) => {
  const b = ev.target.closest('button');
  if (!b) return;
  const f = S.store.fleet.slice();
  if (b.dataset.del != null) f.splice(+b.dataset.del, 1);
  if (b.dataset.repair != null) Object.assign(f[+b.dataset.repair], { repairUntil: null, reason: '', health: 100 });
  S.store.fleet = await afv.setFleet(f);
  renderFleet(); renderAircraftSelect();
});
if ($('btnAddPlane')) $('btnAddPlane').addEventListener('click', async () => {
  const reg = $('newReg').value.trim().toUpperCase();
  if (!reg) { $('addMsg').textContent = 'Indique une immatriculation.'; return; }
  if (S.store.fleet.some((a) => a.reg === reg)) { $('addMsg').textContent = 'Cet avion est déjà dans la flotte.'; return; }
  S.store.fleet = await afv.setFleet(S.store.fleet.concat([{ reg, type: $('newType').value, health: 100, repairUntil: null }]));
  $('newReg').value = ''; $('addMsg').textContent = reg + ' ajouté.';
  renderFleet(); renderAircraftSelect();
});

// ---------------- mes vols ----------------
let logbookRequest = 0;
const logbookHours = m => Number.isFinite(m) && m >= 0 ? Math.floor(m / 60).toLocaleString('fr-FR') + ' h ' + String(Math.round(m) % 60).padStart(2, '0') : '—';
const logbookCoverage = (count, flights) => count === flights ? '' : ' · ' + count + '/' + flights + ' vols mesurés';
function renderPersonalLogbook(book) {
  const box = $('personalLogbook'), t = book.total;
  const tile = (name, value, note='') => '<div class="lb-kpi"><div class="muted small">' + esc(name) + '</div><b>' + esc(value) + '</b>' + (note ? '<div class="muted small">' + esc(note) + '</div>' : '') + '</div>';
  const typeRows = g => '<tr><td><b>' + esc(g.label) + '</b>' + (g.types ? '<span class="muted small"> · ' + esc(g.types.join(' / ')) + (g.declaredOnly ? ' (OFP)' : '') + '</span>' : '') + '</td><td>' + g.flights + '</td><td title="' + esc(logbookCoverage(g.blockKnown,g.flights).replace(/^ · /,'')) + '">' + logbookHours(g.blockMinutes) + '</td><td title="' + esc(logbookCoverage(g.flightKnown,g.flights).replace(/^ · /,'')) + '">' + logbookHours(g.flightMinutes) + '</td></tr>';
  const group = (title, items) => '<details class="card lb-details"><summary><b>' + esc(title) + '</b> · ' + items.length + '</summary>' + (items.length ? '<div class="lb-scroll"><table><thead><tr><th>Appareil</th><th>Vols</th><th>Bloc</th><th>Vol</th></tr></thead><tbody>' + items.map(typeRows).join('') + '</tbody></table></div>' : '<p class="muted">Aucune donnée renseignée.</p>') + '</details>';
  const max = Math.max(1,...book.recentMonths.map(m=>m.flightMinutes||0));
  const monthLabel = m => new Date(m+'-01T00:00:00Z').toLocaleDateString('fr-FR',{month:'short',year:'2-digit',timeZone:'UTC'});
  box.innerHTML = '<div class="card"><h2>Mon activité</h2><p class="muted small">Total de tes rapports clôturés sur ce PC, sans démo ni doublon. Les durées manquantes ne sont pas estimées.</p><div class="lb-grid">' +
    tile('Vols terminés', t.flights) +
    tile('Temps de vol mesuré',logbookHours(t.flightMinutes),logbookCoverage(t.flightKnown,t.flights).replace(/^ · /,'')) +
    tile('Temps de bloc mesuré',logbookHours(t.blockMinutes),logbookCoverage(t.blockKnown,t.flights).replace(/^ · /,'')) +
    tile('Destinations',t.destinations) +
    tile('Atterrissage moyen',t.averageLandingRate==null?'—':t.averageLandingRate+' ft/min',t.measuredLandings+' mesures') +
    tile('Missions validées',t.missions) +
    '</div><p class="muted small">' + [book.legacy ? book.legacy+' rapports anciens associés à ton nom de pilote' : '',book.duplicates ? book.duplicates+' doublons écartés' : '',book.incomplete ? book.incomplete+' rapports incomplets non comptabilisés' : ''].filter(Boolean).map(esc).join(' · ') + '</p>' +
    '<h3>Progression sur 6 mois (UTC)</h3><div class="lb-months">' + book.recentMonths.map(m=>'<div class="lb-month"><strong>'+esc(monthLabel(m.month))+'</strong><div class="lb-meter" aria-hidden="true"><i style="width:'+Math.round((m.flightMinutes||0)/max*100)+'%"></i></div><b>' + logbookHours(m.flightMinutes)+'</b><span class="muted small">'+m.flights+' vol'+(m.flights===1?'':'s')+'</span></div>').join('') + '</div></div>' +
    group('Statistiques par type d’avion',book.byType)+group('Statistiques par immatriculation renseignée',book.byRegistration);
}
function cancellationRows(rows,direction=false){
 const list=Array.isArray(rows)?rows:[];
 if(!list.length)return '<p class="muted small">Aucune annulation de vol engagé enregistrée.</p>';
 return '<div class="lb-scroll"><table><thead><tr><th>Date UTC</th>'+(direction?'<th>Pilote</th>':'')+'<th>Vol / trajet déclaré</th><th>Motif</th>'+(direction?'':'<th>Direction</th>')+'</tr></thead><tbody>'+list.map(x=>{
  const label=window.FlightCancellation.labels[x.code]||'Motif inconnu';
  const date=Number.isFinite(Date.parse(x.date))?new Date(x.date).toLocaleString('fr-FR',{timeZone:'UTC'}):'—';
  return '<tr><td>'+esc(date)+'</td>'+(direction?'<td>'+esc(x.pilot||'—')+'</td>':'')+'<td>'+esc(x.flight||'Vol libre / inconnu')+'<br>'+esc(x.from||'—')+' → '+esc(x.to||'—')+(x.reg?' · '+esc(x.reg):'')+'</td><td><b>'+esc(label)+'</b>'+(x.detail?'<div class="cancel-detail">'+esc(x.detail)+'</div>':'')+(!direction&&x.official?'<div class="small muted">Affectation vérifiée à la préparation · départ '+esc(serviceTime(x.official.depEst))+'</div>':'')+'</td>'+(direction?'':'<td>'+esc(x.sync==='sent'?'Transmis':Date.parse(x.date)<Date.now()-30*86400000?'Conservé localement · délai de transmission dépassé':'Conservé localement · en attente')+'</td>')+'</tr>';
 }).join('')+'</tbody></table></div>';
}
async function renderCancellationHistory(seq){
 const box=$('cancelHistoryRows');if(!box)return;box.textContent='Chargement…';
 try{
  const r=await afv.cancelledFlights?.();
  if(seq!==logbookRequest)return;
  box.innerHTML=r?.ok?cancellationRows(r.rows):'<p class="muted small">Historique des annulations indisponible.</p>';
 }catch(_){if(seq===logbookRequest)box.textContent='Historique des annulations indisponible.';}
}
async function renderReports() {
  const seq = ++logbookRequest;
  void renderCancellationHistory(seq);
  $('personalLogbook').innerHTML = '<div class="card muted">Chargement de ton carnet…</div>';
  $('reports').innerHTML = '';
  $('reportSearchCount').textContent = 'Chargement des rapports…';
  $('ponctHead').hidden = true;
  let book;
  try { book = await afv.logbookData(); } catch (_) {
    if(seq===logbookRequest) {
      $('personalLogbook').innerHTML='<div class="card muted">Carnet indisponible. Clique sur Actualiser.</div>';
      $('reportSearchCount').textContent='Carnet indisponible.';
    }
    return;
  }
  if(seq!==logbookRequest) return;
  if(!book?.total) { $('personalLogbook').innerHTML='<div class="card muted">Carnet indisponible.</div>'; $('reportSearchCount').textContent='Carnet indisponible.'; return; }
  renderPersonalLogbook(book);
  const t = book.total;
  $('ponctHead').hidden = !t.rated;
  if (t.rated) {
    $('ponctHead').innerHTML = '<div class="ponct-pct">' + Math.round(t.onTime / t.rated * 100) + ' %</div><div><b>Ta ponctualité</b><div class="muted small">' + t.onTime + ' vol' + (t.onTime > 1 ? 's' : '') + ' à l’heure sur ' + t.rated + ' vols du programme · écart moyen à l’arrivée ' + (t.averageDelay > 0 ? '+' : '') + t.averageDelay + ' min</div></div>';
  }
  const real = book.reports || [];
  const demo = S.isAdmin ? (book.demo || []) : [];
  const list = real.concat(demo);
  const table = (rows, offset) => rows.length ? '<div class="lb-scroll"><table><thead><tr><th>Date</th><th>Vol</th><th>Trajet</th><th>Appareil</th><th>Temps de vol</th><th>Atterrissage</th><th>Ponctualité</th><th>Mission</th><th>Détail</th></tr></thead><tbody>' +
    rows.map((r,i) => {const a=r.logbook, time=a?a.flightMinutes:r.flightMinutes, landing=a?a.averageLandingRate:r.landingRate;
      const punctual = typeof r.ponctualite?.onTime==='boolean' && Number.isFinite(r.ponctualite.arrDelay);
      return '<tr data-report-punctual="'+(punctual?(r.ponctualite.onTime?'on-time':'late'):'unknown')+'" data-report-mission="'+(r.mission?.validated===true?'yes':'no')+'"><td>' + esc(new Date(r.date).toLocaleString('fr-FR')) + '</td><td>' + esc(r.flightNumber || r.callsign) + '</td><td>' + esc(r.from || '—') + ' → ' + esc(r.to || '—') + '</td><td>' + esc(a ? a.type : r.planAircraft || r.aircraft) + (a?.reg ? '<div class="muted small">'+esc(a.reg)+(a.source==='plan'?' (OFP)':'')+'</div>':'') + '</td><td>' + logbookHours(time) + '</td><td>' + (Number.isFinite(landing) ? esc(landing) + ' ft/min' : '—') + '</td><td>' +
      (r.ponctualite && typeof r.ponctualite.onTime==='boolean' && Number.isFinite(r.ponctualite.arrDelay) ? '<span class="pz ' + (r.ponctualite.onTime ? 'ok' : 'late') + '">' + esc(ponctLabel(r.ponctualite)) + '</span>' : '<span class="muted">—</span>') + '</td><td>' + (r.mission ? (r.mission.validated===true ? '✓ +' + esc(Number.isFinite(r.mission.points)?r.mission.points:0) + ' pts' : 'Non validée') : '—') + '</td><td><button class="btn small ghost" data-debrief-row="'+(offset+i)+'">Débriefing</button></td></tr>';
    }).join('') + '</tbody></table></div>' : '<div class="empty">Aucun vol personnel clôturé enregistré.</div>';
  $('reports').innerHTML = '<div class="card"><h2>Historique · ' + real.length + ' vols récents sur ' + t.flights + '</h2><p class="muted small">Le PDF contient le carnet complet.</p>' + table(real,0) + '</div>' +
    (demo.length ? '<details class="card lb-details"><summary>Vols de démonstration (direction, hors statistiques)</summary>'+table(demo,real.length)+'</details>' : '');
  $('reports').querySelectorAll('[data-debrief-row]').forEach(b=>b.addEventListener('click',()=>showReport(list[+b.dataset.debriefRow])));
  filterReportRows();
}
function flightSearchNormalize(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('fr-FR').trim();
}
function filterReportRows() {
  const box = $('reports');
  const q = flightSearchNormalize($('reportSearch').value).split(/\s+/).filter(Boolean);
  const scope=$('reportScope').value;
  let personal=0, personalMatch=0, demo=0, demoMatch=0;
  box.querySelectorAll('tbody tr').forEach(row => {
    const isDemo = !!row.closest('details');
    const words = flightSearchNormalize([...row.cells].slice(0,-1).map(cell=>cell.textContent).join(' '));
    const matchesScope=scope==='all'||(scope==='punctual'&&['on-time','late'].includes(row.dataset.reportPunctual))||(scope==='late'&&row.dataset.reportPunctual==='late')||(scope==='mission'&&row.dataset.reportMission==='yes');
    const visible = matchesScope && q.every(word=>words.includes(word));
    row.hidden = !visible;
    if (isDemo) { demo++; if(visible)demoMatch++; }
    else { personal++; if(visible)personalMatch++; }
  });
  const result = personalMatch + '/' + personal + ' rapports personnels affichés' + (demo?' · '+demoMatch+'/'+demo+' démonstrations (Direction)':'');
  if (box.querySelector('table') || box.querySelector('.empty')) $('reportSearchCount').textContent = result + ((q.length || scope!=='all') && personalMatch+demoMatch===0?' · Aucun rapport ne correspond aux filtres.':'');
}
$('reportSearch').addEventListener('input', filterReportRows);
$('reportScope').addEventListener('change', filterReportRows);
$('reportSearchClear').addEventListener('click',()=>{$('reportSearch').value='';$('reportScope').value='all';filterReportRows();$('reportSearch').focus();});
$('btnRefreshLogbook').addEventListener('click', renderReports);
$('btnOpenReports').addEventListener('click', () => afv.openFolder('rapports'));
$('btnLogbook').addEventListener('click', async () => {
  const b = $('btnLogbook'); b.disabled = true; $('logbookMsg').textContent = 'Préparation du carnet de vol…';
  try {
    const r = await afv.logbookPdf();
    $('logbookMsg').textContent = r.ok ? 'Carnet de vol enregistré (' + r.flights + ' vol' + (r.flights > 1 ? 's' : '') + ') : ' + r.path : r.canceled ? '' : 'Le carnet n’a pas pu être créé : ' + (r.error || 'erreur inconnue');
    if (r.ok) maxSays('Ton carnet de vol est prêt : ' + r.flights + ' vol' + (r.flights > 1 ? 's' : '') + '. Il s’ouvre pour que tu puisses l’imprimer.');
  } catch (e) { $('logbookMsg').textContent = 'Le carnet n’a pas pu être créé.'; }
  b.disabled = false;
});

// ---------------- statistiques de la compagnie ----------------
const hmin = (m) => Math.floor((m || 0) / 60).toLocaleString('fr-FR') + ' h ' + String(Math.round(m || 0) % 60).padStart(2, '0');
async function loadStats() {
  $('statsSub').textContent = 'Chargement…';
  let r;
  try { r = await afv.getStats(); } catch (e) { r = { ok: false, error: String(e) }; }
  if (!r || !r.ok) {
    S.homeStats=null;renderHomeActivity();
    $('statsSub').textContent = 'Statistiques indisponibles pour le moment' + (S.store && S.store.settings.chat === false ? ' (la connexion à la communauté est désactivée dans les réglages)' : '') + '.' + ($('stKpis').querySelector('.st-kpi')?' Dernières données connues affichées ; actualisation non confirmée.':'');
    if (!$('stKpis').innerHTML) $('stKpis').innerHTML = '<div class="empty">Pas de connexion au serveur de la compagnie. Vérifie ta connexion internet puis clique sur « Actualiser ».</div>';
    return;
  }
  if (!S.latAirports) { try { S.plan2.data = S.plan2.data || await afv.getPlanning(false); S.latAirports = S.plan2.data.airports; } catch (e) { /* noms des villes facultatifs */ } }
  S.homeStats=r.stats||null;renderHomeActivity();
  renderStats(r.stats || {});
}
function renderStats(st) {
  const m = st.month || {}, a = st.all || {};
  const pct=o=>Number.isFinite(o.rated)&&o.rated>0&&Number.isFinite(o.on_time)?Math.round(o.on_time/o.rated*100)+' %':'—';
  const nfmt=n=>Number.isFinite(n)?n.toLocaleString('fr-FR'):'—';
  const hknown=n=>Number.isFinite(n)?hmin(n):'—';
  const mois = new Date().toLocaleDateString('fr-FR', { month: 'long' });
  $('statsSub').textContent = 'Les vols de tous les pilotes des Ailes Tricolores · mis à jour à ' + new Date(st.generated_at || Date.now()).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
  $('stKpis').innerHTML = [
    ['Vols en ' + mois, nfmt(m.flights), nfmt(a.flights) + ' depuis le début'],
    ['Heures en ' + mois, hknown(m.block_min), hknown(a.block_min) + ' au total'],
    ['Pilotes actifs', nfmt(m.pilots), nfmt(a.pilots) + ' pilotes ont volé'],
    ['Ponctualité', pct(m), pct(a) + ' depuis le début'],
    ['Atterrissage moyen', m.avg_landing != null ? m.avg_landing + ' ft/min' : '—', a.avg_landing != null ? a.avg_landing + ' ft/min depuis le début' : '']
  ].map(([k, v, s]) => '<div class="card st-kpi"><div class="k">' + esc(k) + '</div><div class="v">' + esc(v) + '</div><div class="muted small">' + esc(s) + '</div></div>').join('');
  const days=Array.isArray(st.days)?st.days.filter(d=>d&&Number.isFinite(d.flights)&&d.flights>=0&&Number.isFinite(Date.parse(d.d+'T12:00:00Z'))):[], max=Math.max(1,...days.map(d=>d.flights));
  $('stDays').innerHTML=days.length?'<div class="st-days" role="list" aria-label="Vols par jour">'+days.map(d=>{const dt=new Date(d.d+'T12:00:00Z'),label=dt.toLocaleDateString('fr-FR',{weekday:'long',day:'numeric',month:'long'})+' : '+d.flights+' vol'+(d.flights>1?'s':'');return '<div role="listitem" aria-label="'+esc(label)+'" title="'+esc(label)+'"><span class="n">'+d.flights+'</span><i aria-hidden="true" style="height:'+d.flights/max*100+'%"></i><span class="d">'+dt.toLocaleDateString('fr-FR',{weekday:'narrow'})+dt.getUTCDate()+'</span></div>';}).join('')+'</div>':'<div class="muted">Données d’activité indisponibles.</div>';
  const pp = st.punctual_pilots || [];
  $('stPonct').innerHTML = m.rated ? '<div class="st-donut" style="--p:' + Math.round(m.on_time / m.rated * 100) + '"><span>' + pct(m) + '</span></div><div class="muted small" style="text-align:center;margin:6px 0 10px">' + m.on_time + ' vols à l’heure sur ' + m.rated + ' vols du programme</div>' +
    (pp.length ? '<div class="st-list">' + pp.map((p) => '<div><span>' + esc(p.pseudo) + '</span><b>' + Math.round(p.on_time / p.rated * 100) + ' %</b><small>' + p.on_time + '/' + p.rated + '</small></div>').join('') + '</div>' : '<div class="muted small">Classement des pilotes ponctuels dès 3 vols du programme dans le mois.</div>')
    : '<div class="muted">Pas encore de vol du programme ce mois-ci. Prends un vol dans le planning équipage pour être noté.</div>';
  const tp = st.top_pilots || [], tmax = Math.max(1, ...tp.map((p) => p.block_min));
  $('stPilots').innerHTML = tp.length ? '<div class="st-bars">' + tp.map((p, i) => '<div><span class="r">' + (i < 3 ? ['🥇', '🥈', '🥉'][i] : i + 1) + '</span><span class="l">' + esc(p.pseudo) + '</span><span class="b"><i style="width:' + (p.block_min / tmax * 100) + '%"></i></span><span class="v">' + hmin(p.block_min) + ' · ' + p.flights + ' vol' + (p.flights > 1 ? 's' : '') + '</span></div>').join('') + '</div>' : '<div class="muted">Personne n’a encore volé ce mois-ci : à toi de jouer !</div>';
  const bl = st.best_landing;
  if (bl) $('stPilots').innerHTML += '<div class="st-best">🪶 <b>Meilleur atterrissage de la semaine :</b> ' + esc(bl.pseudo) + ', ' + bl.landing_rate + ' ft/min à ' + esc(bl.arr) + (bl.flight_number ? ' (' + esc(bl.flight_number) + ')' : '') + '</div>';
  const ap = (icao) => { const x = (S.latAirports || {})[icao]; return x ? x.city || x.name : ''; };
  const td = st.top_dest || [], dmax = Math.max(1, ...td.map((d) => d.flights));
  $('stDest').innerHTML = td.length ? '<div class="st-bars">' + td.map((d) => '<div><span class="l"><b>' + esc(d.icao) + '</b> <small class="muted">' + esc(ap(d.icao)) + '</small></span><span class="b"><i style="width:' + (d.flights / dmax * 100) + '%"></i></span><span class="v">' + d.flights + '</span></div>').join('') + '</div>' : '<div class="muted">Aucune destination pour le moment.</div>';
  const ty = st.types || [];
  const tname=t=>({A319:'Airbus A319',A320:'Airbus A320',A20N:'Airbus A320neo',A321:'Airbus A321',A21N:'Airbus A321neo',A359:'Airbus A350-900',A35K:'Airbus A350-1000',B738:'Boeing 737-800',B38M:'Boeing 737 MAX 8',B77W:'Boeing 777-300ER'}[String(t).toUpperCase()]||t||'Type inconnu');
  $('stTypes').innerHTML = ty.length ? '<div class="st-list">' + ty.map((t) => '<div><span>' + esc(tname(t.type)) + '</span><b>' + t.flights + ' vol' + (t.flights > 1 ? 's' : '') + '</b><small>' + hmin(t.block_min) + '</small></div>').join('') + '</div>' : '<div class="muted">—</div>';
  const ro = st.top_routes || [];
  $('stRoutes').innerHTML = ro.length ? '<div class="st-list">' + ro.map((x) => '<div><span>' + esc(x.dep) + ' → ' + esc(x.arr) + '</span><b>' + x.flights + '</b><small></small></div>').join('') + '</div>' : '<div class="muted">—</div>';
  const rc = st.recent || [];
  $('stRecent').innerHTML = rc.length ? '<table class="st-table"><thead><tr><th scope="col">Date</th><th scope="col">Pilote</th><th scope="col">Vol</th><th scope="col">Trajet</th><th scope="col">Durée</th><th scope="col">Horaire</th></tr></thead><tbody>' + rc.map((x) => '<tr><td>' + esc(new Date(x.flown_at).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' })) + '</td><td><b>' + esc(x.pseudo) + '</b></td><td>' + esc(x.flight_number || '') + '</td><td>' + esc(x.dep) + ' → ' + esc(x.arr) + '</td><td>' + (x.block_min != null ? hmin(x.block_min) : '—') + '</td><td>' + (x.on_time == null ? '' : x.on_time ? '<span class="pz ok">À l’heure</span>' : '<span class="pz late">+' + x.delay_min + ' min</span>') + '</td></tr>').join('') + '</tbody></table>' : '<div class="muted">Aucun vol pour le moment.</div>';
}
$('btnStatsRefresh').addEventListener('click', loadStats);

// ---------------- sons (Universal Announcer) ----------------
// plus de liste des annonces à l'écran : on vérifie seulement s'il existe des sons, pour le message du tracker de vol
async function renderSounds() {
  let files = {};
  try { files = await afv.uaFiles(S.plan && S.plan.aircraft); } catch (e) { files = {}; }
  S.uaFound = Object.values(files || {}).some((f) => f && f.file);
  renderAnnHint();
}
$('btnSndRefresh').addEventListener('click', () => { loadUa(); renderSounds(); });

// ---------------- avis ----------------
const TAGS = ['Annonces sonores', 'Conseils de Max', 'Carte du vol', 'Alerte TOD', 'Détection des phases', 'Hangar', 'Rapport de vol', 'Autre'];
function renderFb() {
  $('stars').innerHTML = [1, 2, 3, 4, 5].map((n) => '<button class="star' + (n <= S.stars ? ' on' : '') + '" data-star="' + n + '" aria-label="' + n + ' sur 5">★</button>').join('');
  $('tags').innerHTML = TAGS.map((t) => '<button class="tag' + (S.tags[t] ? ' on' : '') + '" data-tag="' + esc(t) + '" aria-pressed="' + !!S.tags[t] + '">' + esc(t) + '</button>').join('');
  const fb = S.store.feedback || [];
  $('fbList').innerHTML = fb.length ? fb.map((f) => '<div class="card" style="margin-bottom:8px"><b>' + '★'.repeat(f.stars || 0) + '</b> <span class="muted small">' + esc(new Date(f.date).toLocaleString('fr-FR')) + ' · v' + esc(f.version) + '</span><div class="muted small">' + esc((f.tags || []).join(', ')) + '</div><div>' + esc(f.text) + '</div></div>').join('') : '<div class="muted">Aucun avis pour l’instant.</div>';
}
$('stars').addEventListener('click', (e) => { const b = e.target.closest('[data-star]'); if (b) { S.stars = +b.dataset.star; renderFb(); } });
$('tags').addEventListener('click', (e) => { const b = e.target.closest('[data-tag]'); if (b) { S.tags[b.dataset.tag] = !S.tags[b.dataset.tag]; renderFb(); } });
function fbText() {
  const tags = Object.keys(S.tags).filter((k) => S.tags[k]);
  return 'Avis tracker Les Ailes Tricolores v' + $('ver').textContent + '\nNote : ' + S.stars + '/5\nPoints à améliorer : ' + (tags.join(', ') || '—') + '\n' + $('fbText').value.trim();
}
$('btnSendFb').addEventListener('click', async () => {
  if (!S.stars && !$('fbText').value.trim()) { $('fbMsg').textContent = 'Mets au moins une note ou un commentaire.'; return; }
  S.store.feedback = await afv.saveFeedback({ stars: S.stars, tags: Object.keys(S.tags).filter((k) => S.tags[k]), text: $('fbText').value.trim() });
  S.stars = 0; S.tags = {}; $('fbText').value = '';
  $('fbMsg').textContent = 'Merci ! Ton avis est enregistré.';
  renderFb();
});
$('btnCopyFb').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText(fbText()); $('fbMsg').textContent = 'Copié : colle-le sur le Discord de la compagnie.'; } catch (e) { $('fbMsg').textContent = 'Copie impossible.'; }
});

// ---------------- réglages ----------------
// Max peut parler : voix installée sur le PC, ou voix Azure (clé réglée)
function voiceReady() { const s=S.store?.settings||{};return s.voiceEngine==='supertonic'?!!S.localVoice?.ready:!!(S.voice?.installed||(s.voiceEngine!=='piper'&&s.azureKey)); }
function renderSettings() {
  const s = S.store.settings;
  $('sPilot').value = s.pilot; $('sSimbrief').value = s.simbrief; $('sAnn').checked = s.announcements;
  $('sVol').value = s.volume; $('sHard1').value = s.hard1; $('sHard2').value = s.hard2;
  $('sVoiceEngine').value=s.voiceEngine||'auto'; $('sLocalVoice').value=s.localVoice==='F1'?'F1':'M1';
  $('sAzKey').value = s.azureKey || ''; $('sAzRegion').value = s.azureRegion || 'francecentral'; $('sAzVoice').value = s.azureVoice || 'fr-FR-HenriNeural';
  $('sMaxVoice').checked = s.maxVoice !== false; $('sDiscord').checked = s.discord !== false; $('sChat').checked = s.chat !== false; $('sMaxOverlay').checked = s.maxOverlay !== false; $('sLive').checked = s.liveShare !== false; $('sDiscordFlights').checked = s.discordFlights !== false; $('sBatc').checked = s.batcSync !== false; $('sScenes').checked = s.scenesAuto !== false; $('sCloseRex').checked = s.closeRex !== false; scenesInfo(); $('sTray').checked = s.closeToTray !== false; $('sMaxVol').value = s.maxVolume != null ? s.maxVolume : 0.9;
}

// ---------------- voix de Max (réglages) ----------------
function renderVoice() {
  const v = S.voice || {};
  let h;
  if (v.downloading) h = '<p class="muted">Installation de la voix… ' + (v.percent || 0) + ' %</p><div class="progress"><i style="width:' + (v.percent || 0) + '%"></i></div>';
  else if (v.installed) h = '<p class="muted"><b style="color:#1B5E32">Voix installée' + (v.name ? ' : ' + esc(v.name) : '') + '.</b> Max parle à chaque phase et pour ses alertes, sans connexion internet.</p>' +
    '<div class="row wrap"><button class="btn ghost" id="btnVoiceTest">Écouter Pierre</button><button class="btn ghost" id="btnVoiceRemove">Supprimer la voix</button></div>';
  else h = '<p class="muted">Pour que Max parle, installe sa voix une seule fois (' + (v.name ? esc(v.name) + ', ' : '') + (v.sizeMb || 80) + ' Mo à télécharger). Elle fonctionne ensuite sans internet.</p>' +
    (v.error ? '<p class="muted" style="color:#8A1026">' + esc(v.error) + '</p>' : '') +
    '<button class="btn red" id="btnVoiceDl">Installer la voix de Max</button>';
  $('voiceCard').innerHTML = h;
  const dl = $('btnVoiceDl'); if (dl) dl.addEventListener('click', () => { afv.voiceDownload(); S.voice = Object.assign({}, v, { downloading: true, percent: 0, error: '' }); renderVoice(); });
  const rm = $('btnVoiceRemove'); if (rm) rm.addEventListener('click', async () => { maxStop(); S.voice = await afv.voiceRemove(); renderVoice(); renderMaxVoiceHint(); });
  const ts = $('btnVoiceTest'); if (ts) ts.addEventListener('click', async () => {
    ts.disabled = true; ts.textContent = 'Max prépare sa phrase…';
    // essai direct : si la voix ne produit rien, on le dit au lieu de rester muet
    const r = await afv.voiceLegacyTest('piper');
    if (r && r.samples && r.samples.length) { maxStop(); await playSamples(r); ts.textContent = 'Écouter Pierre'; }
    else {
      ts.textContent = 'Écouter Pierre';
      const m = document.getElementById('voiceErr') || Object.assign(document.createElement('p'), { id: 'voiceErr', className: 'muted small' });
      m.style.color = '#8A1026';
      m.textContent = 'Max n’a pas pu parler. Cause : ' + ((r && r.error) || 'pas de réponse du moteur de voix') + '.';
      $('voiceCard').appendChild(m);
    }
    ts.disabled = false;
  });
}
function renderLocalVoice(){
  const v=S.localVoice||{};
  $('localVoiceCard').innerHTML=v.installing?'<p class="muted">Installation vérifiée… '+(v.progress||0)+' %</p><button class="btn ghost" id="localCancel">Annuler</button>':v.ready?'<p class="muted">Voix locales installées.</p><button class="btn ghost" id="localTest">Écouter la voix choisie</button><span class="muted small" id="localMsg"></span>':'<p class="muted">'+(v.supported===false?'Windows x64 requis.':esc(v.error||'Pack non installé.'))+'</p>'+ (v.supported===false?'':'<button class="btn red" id="localInstall">Installer les deux voix locales</button>');
  $('localInstall')?.addEventListener('click',async()=>{S.localVoice={...v,installing:true};renderLocalVoice();S.localVoice=await afv.voiceLocalInstall();renderLocalVoice();renderMaxVoiceHint();});
  $('localCancel')?.addEventListener('click',()=>afv.voiceLocalCancel());
  $('localTest')?.addEventListener('click',async()=>{const b=$('localTest');b.disabled=true;maxStop();$('localMsg').textContent='Préparation locale…';const r=await afv.voiceLocalTest($('sLocalVoice').value);if(r?.samples?.length){$('localMsg').textContent='Voix locale.';await playSamples(r);}else $('localMsg').textContent=r?.error||'Synthèse non disponible.';b.disabled=false;});
}
afv.on('voice:local-status',v=>{S.localVoice=v;renderLocalVoice();renderMaxVoiceHint();});
afv.on('voice:status', (v) => { S.voice = v; renderVoice(); renderMaxVoiceHint(); });
$('btnSaveSettings').addEventListener('click', async () => {
  const h1 = Math.max(200, +$('sHard1').value || 600);
  const h2 = Math.max(h1 + 50, +$('sHard2').value || 900);
  maxStop(); S.store.settings = await afv.setSettings({ voiceEngine: $('sVoiceEngine').value, localVoice: $('sLocalVoice').value, azureKey: $('sAzKey').value.trim(), azureRegion: $('sAzRegion').value.trim() || 'francecentral', azureVoice: $('sAzVoice').value, pilot: $('sPilot').value.trim(), simbrief: $('sSimbrief').value.trim(), announcements: $('sAnn').checked, volume: +$('sVol').value, hard1: h1, hard2: h2, maxVoice: $('sMaxVoice').checked, maxVolume: +$('sMaxVol').value, discord: $('sDiscord').checked, chat: $('sChat').checked, maxOverlay: $('sMaxOverlay').checked, liveShare: $('sLive').checked, discordFlights: $('sDiscordFlights').checked, batcSync: $('sBatc').checked, scenesAuto: $('sScenes').checked, closeRex: $('sCloseRex').checked, closeToTray: $('sTray').checked });
  $('setMsg').textContent = 'Réglages enregistrés.';
  if (!S.store.settings.maxVoice) maxStop();
  renderSettings(); renderFleet(); renderMaxVoiceHint();
});
$('btnOpenData').addEventListener('click', () => afv.openFolder('donnees'));
// essai de la voix Azure avec la clé tapée (enregistre d'abord les réglages de la voix)
$('btnAzTest').addEventListener('click', async () => {
  const b = $('btnAzTest'); b.disabled = true; $('azMsg').textContent = 'Max prépare sa phrase…';
  S.store.settings = await afv.setSettings({ azureKey: $('sAzKey').value.trim(), azureRegion: $('sAzRegion').value.trim() || 'francecentral', azureVoice: $('sAzVoice').value });
  const r = await afv.voiceLegacyTest('azure');
  if (r && r.samples && r.samples.length) { maxStop(); $('azMsg').textContent = S.store.settings.azureKey ? 'Voix Azure active.' : 'Pas de clé : voix du PC.'; await playSamples(r); }
  else $('azMsg').textContent = 'Max n’a pas pu parler : ' + ((r && r.error) || 'pas de réponse') + '.';
  b.disabled = false; renderMaxVoiceHint();
});

// ---------------- mises à jour ----------------
let UPD = { state: 'idle' };
function changeList(v) {
  const li = (cls, lbl, arr) => (arr || []).map((x) => '<li><span class="tagc ' + cls + '">' + lbl + '</span>' + esc(x) + '</li>').join('');
  return '<ul>' + li('add', 'Ajouté', v.added) + li('rem', 'Retiré', v.removed) + li('fix', 'Corrigé', v.fixed) + '</ul>';
}
function stripHtml(h) { const d = document.createElement('div'); d.innerHTML = String(h || '').replace(/<\/(p|li|h\d)>/gi, '\n').replace(/<br\s*\/?>/gi, '\n').replace(/<li>/gi, '• '); return d.textContent.replace(/\n{3,}/g, '\n\n').trim(); }
function updateBlockedReason(u=UPD){
  return u?.installBlocked||(S.flight?'Un vol est en cours de suivi. Installe la mise à jour après ton vol.':'');
}
async function requestUpdateInstall(manual=false){
  const blocked=updateBlockedReason();
  if(blocked){renderUpdate();updPopup();return;}
  const r=await (manual?afv.manualUpdate():afv.installUpdate());
  if(r?.ok===false){UPD=await afv.getUpdate();if(!UPD.installBlocked&&r.error)UPD={...UPD,installBlocked:r.error};renderUpdate();updPopup();}
}
function renderUpdate() {
  $('btnCheckUpd').disabled = ['checking','downloading','ready','blocked','dev'].includes(UPD.state);
  const u = UPD;
  const protectedReason=updateBlockedReason(u);
  const cur = $('ver').textContent;
  let h = '<div class="row between"><div><div class="muted small">Version installée</div><b style="font-size:18px;color:#0A1E4A">' + esc(cur) + '</b></div>';
  const st = {
    dev: 'Mode développement : les mises à jour sont désactivées.',
    idle: 'En attente de la première vérification…',
    checking: 'Recherche d\u2019une mise à jour…',
    uptodate: 'Tu as la dernière version.',
    downloading: 'Téléchargement de la version ' + esc(u.version) + '… ' + (u.percent || 0) + ' %',
    ready: 'La version '+esc(u.version)+' est prête. '+(protectedReason?esc(protectedReason):'Elle s’installera au prochain redémarrage du tracker. '),
    error: 'Vérification impossible pour le moment. Réessaie plus tard.',
    blocked: 'Windows a bloqué l’installation de la version ' + esc(u.version) + '.'
  }[u.state] || '';
  h += '<div style="text-align:right">' + (u.state === 'ready'&&!protectedReason ? '<button class="btn red" id="btnInstallNow">Redémarrer et installer</button>' : '') + '</div></div>';
  h += '<p class="muted">' + st + '</p>';
  if(protectedReason&&u.state!=='ready')h+='<p class="muted small">'+esc(protectedReason)+'</p>';
  if (u.state === 'error' && u.error) h += '<p class="muted small">Détail : ' + esc(u.error) + '</p>';
  if (u.failed || u.state === 'blocked') h += '<div class="updfail">' + updFailHtml(u) + '</div>';
  else if (u.state !== 'dev') h += '<p class="muted small">La mise à jour ne s’installe pas ? <button class="linkbtn" data-manualupd'+(protectedReason?' disabled':'')+'>Télécharger l’installateur à la main</button></p>';
  if (u.state === 'downloading') h += '<div class="progress"><i style="width:' + (u.percent || 0) + '%"></i></div>';
  if ((u.state === 'ready' || u.state === 'downloading') && u.notes) h += '<div class="muted small">Ce qui change dans la version ' + esc(u.version) + ' :</div><div class="notes">' + esc(stripHtml(u.notes)) + '</div>';
  $('updCard').innerHTML = h;
  const b = $('btnInstallNow'); if (b) b.addEventListener('click', () => requestUpdateInstall());
  $('updDot').hidden = u.state !== 'ready';
  $('updBanner').hidden = u.state !== 'ready';
  $('updBannerText').textContent = 'La version '+(u.version||'')+' du tracker est prête.'+(protectedReason?' '+protectedReason:'');
  $('btnBannerInstall').disabled=!!protectedReason;
}
afv.on('update:status', (u) => { const was = UPD && UPD.state; UPD = u; renderUpdate(); if (u.state === 'blocked' && was !== 'blocked') updFailPopup(); else updPopup(); });
// Mise à jour bloquée (Windows Smart App Control, antivirus…) : explication et téléchargement à la main.
function updFailHtml(u) {
  const v = (u.failed && u.failed.version) || u.version || '';
  return '<p><b>La version '+esc(v)+' n’a pas pu s’installer.</b> Windows peut bloquer un installateur non signé. Ne désactive pas les protections de Windows pour cette mise à jour.</p>'+
    '<ol class="small"><li>Termine ton vol et ferme le Tracker.</li><li>Utilise uniquement l’installateur publié sur le dépôt officiel, vérifie son empreinte et respecte la politique de sécurité de ton PC.</li></ol>'+
    '<div class="row"><button class="btn red" data-manualupd'+(updateBlockedReason(u)?' disabled':'')+'>Télécharger l’installateur officiel</button></div>'+(u.error?'<p class="muted small">Détail : '+esc(u.error)+'</p>':'');
}
function updFailPopup() {
  $('updModalTitle').textContent = 'La mise à jour n’a pas pu s’installer';
  $('updModalBody').innerHTML = updFailHtml(UPD);
  $('btnUpdModalInstall').hidden = true;
  $('btnUpdModalLater').textContent = 'Fermer';
  $('updModal').hidden = false;
}
document.addEventListener('click', (e) => { if (e.target.closest('[data-manualupd]')) void requestUpdateInstall(true); });

// Pop-up dès qu'une nouvelle version est trouvée (une fois par version).
S.updSeen = {};
function updPopup() {
  const u = UPD;
  if (u && u.failed) return; // l'explication du blocage reste affichée
  if (!u || !u.version || (u.state !== 'downloading' && u.state !== 'ready')) return;
  const protectedReason=updateBlockedReason(u);
  const key = u.version + ':' + u.state; // réapparaît quand le téléchargement est terminé
  if (!S.updSeen[key]) { S.updSeen[key] = true; $('updModal').hidden = false; }
  if ($('updModal').hidden) return;
  $('updModalTitle').textContent = 'La version ' + u.version + ' est disponible !';
  let h = u.state === 'ready'
    ? '<p class="muted">Elle est téléchargée et prête à être installée' + (protectedReason ? '. '+esc(protectedReason) : '. Clique sur « Redémarrer et installer » : le tracker redémarre tout seul en quelques secondes.') + '</p>'
    : '<p class="muted">Téléchargement en cours… ' + (u.percent || 0) + ' %</p><div class="progress"><i style="width:' + (u.percent || 0) + '%"></i></div>';
  if (u.notes) h += '<div class="muted small" style="margin-top:10px">Ce qui change :</div><div class="notes">' + esc(stripHtml(u.notes)) + '</div>';
  $('updModalBody').innerHTML = h;
  $('btnUpdModalInstall').hidden = u.state !== 'ready' || !!protectedReason;
  $('btnUpdModalLater').textContent = protectedReason ? 'Après mon vol' : 'Plus tard';
}
$('btnUpdModalLater').addEventListener('click', () => { $('updModal').hidden = true; if (UPD && UPD.failed) afv.updateFailedSeen(); });
$('btnUpdModalInstall').addEventListener('click', () => requestUpdateInstall());
$('btnCheckUpd').addEventListener('click', async () => { UPD = await afv.checkUpdate(); renderUpdate(); });
$('btnBannerInstall').addEventListener('click', () => requestUpdateInstall());
async function renderChangelog() {
  const cl = await afv.getChangelog();
  $('changelog').innerHTML = cl.map((v) => '<div class="chg"><h4>Version ' + esc(v.version) + ' <span class="muted small">· ' + esc(new Date(v.date).toLocaleDateString('fr-FR')) + '</span></h4>' + changeList(v) + '</div>').join('');
  return cl;
}
$('btnNewsOk').addEventListener('click', () => { $('newsModal').hidden = true; afv.changelogSeen(); });
// la fenêtre des nouveautés se ferme aussi avec Échap ou en cliquant à côté
$('newsModal').addEventListener('click', (e) => { if (e.target === $('newsModal')) $('btnNewsOk').click(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('newsModal').hidden) $('btnNewsOk').click(); });

document.addEventListener('click', (e) => { const b = e.target.closest('[data-goto]'); if (b) showTab(b.dataset.goto); });
function renderAnnHint() { $('annHint').hidden = !!S.uaFound; }

// ---------------- démarrage ----------------
(async function init() {
  const d = await afv.init();
  S.store = d.store;
  S.reports = d.reports || [];
  $('ver').textContent = d.version;
  setSim(d.sim.connected);
  renderAircraftSelect(); renderFleet(); renderSounds(); renderFb(); renderSettings(); renderPhases(null); renderAnnHint();
  S.voice = await afv.voiceStatus(); S.localVoice=await afv.voiceLocalStatus();renderLocalVoice(); renderVoice(); renderMaxVoiceHint();
  S.infos = await afv.getInfos(); await refreshCareer(); loadMetar();
  if (d.flight && d.flight.mode !== 'demo' && d.flight.phase != null) resumeFlight(d.flight);
  UPD = await afv.getUpdate(); renderUpdate(); if (UPD.failed) updFailPopup(); else updPopup();
  const cl = await renderChangelog();
  const now = cl.find((v) => v.version === d.version);
  if (d.showNews && now) {
    $('newsTitle').textContent = 'Nouveautés de la version ' + d.version;
    $('newsBody').innerHTML = changeList(now);
    $('newsModal').hidden = false;
  } else if (d.firstRun) afv.changelogSeen();
})();

// ---------------- carrière, missions et infos du jour ----------------
const fmtH = (h) => fmt(h) + ' h';
async function refreshCareer(c) {
  S.career = c || await afv.getCareer();
  renderCareer(); renderMissions(); renderMissionSelect(); renderInfos();
}
afv.on('career:changed', (c) => refreshCareer(c));
afv.on('infos:changed', (i) => { S.infos = i; renderInfos(); });

function missionResult(m) {
  if (!m) return '';
  return '<div class="mres' + (m.validated ? '' : ' ko') + '"><b>' + (m.validated ? 'Mission validée : +' + m.points + ' points' : 'Mission non validée') + '</b><br>' + esc(m.title) + (m.reason ? '<br>' + esc(m.reason) : '') + '</div>';
}

function renderCareer() {
  const c = S.career; if (!c) return;
  $('carSub').textContent = (S.store.settings.pilot || 'Pilote') + ' · ' + c.points + ' points';
  $('carGrade').textContent = c.gradeName;
  $('carNext').textContent = c.next ? 'Prochain grade : ' + c.next + (c.todo.length ? ' · il reste ' + c.todo.join(', ') : ' · conditions remplies') : 'Tu as atteint le plus haut grade de la compagnie.';
  const knownHours=Number.isFinite(c.hours) && c.hours>=0;
  const hourTarget=Number.isFinite(c.nextHours) && c.nextHours>0;
  const progress=c.next ? (knownHours && hourTarget ? Math.min(100,Math.max(0,Math.round(c.hours/c.nextHours*100))) : null) : 100;
  $('carBar').style.width=(progress ?? 0)+'%';
  if(progress!=null) $('carProgress').setAttribute('aria-valuenow',String(progress)); else $('carProgress').removeAttribute('aria-valuenow');
  $('carProgress').setAttribute('aria-valuetext',c.next ? (knownHours && hourTarget ? fmtH(c.hours)+' sur '+fmtH(c.nextHours)+' (heures, hors autres critères)' : 'Heures indisponibles') : 'Dernier grade atteint');
  $('carHoursGoal').textContent=c.next ? (knownHours && hourTarget ? fmtH(c.hours)+' / '+fmtH(c.nextHours) : 'Heures : —') : 'Grade final';
  $('carGoals').innerHTML=c.next ? '<span class="company-eyebrow">Objectifs restants</span>'+(c.todo.length ? '<ul>'+c.todo.map(t=>'<li>'+esc(t)+'</li>').join('')+'</ul>' : '<span>Conditions remplies</span>') : '';
  $('carStats').innerHTML = [['Heures de vol', fmtH(c.hours)], ['Vols effectués', c.flights], ['Missions validées', c.training + c.regular], ['Atterrissage moyen', c.avgLanding == null ? '—' : c.avgLanding + ' ft/min']].concat(c.hub ? [['Hub', esc(c.hub) + ' <span class="muted small">' + c.hubFlights + ' vol' + (c.hubFlights > 1 ? 's' : '') + '</span>']] : [])
    .map(([k, v]) => '<div class="tl"><div class="k">' + k + '</div><div class="v">' + v + '</div></div>').join('');
  $('carLadder').innerHTML = c.grades.map((g, i) => '<li class="' + g.state + '"><span class="dotg">' + (g.state === 'done' ? '✓' : i + 1) + '</span><div><b>' + esc(g.name) + '</b>' + (g.state === 'current' ? ' · <span style="color:var(--red);font-weight:700">ton grade</span>' : '') +
    '<div class="muted small">' + esc(g.req) + '</div><div class="small">Débloque : ' + esc(g.unlock) + '</div></div></li>').join('');
  const acc = c.missions.filter((m) => m.accepted);
  $('carActive').innerHTML = acc.length ? acc.map((m) => '<div class="am"><div class="t">' + esc(m.title) + '</div><div class="muted small">' + esc(m.role) + ' · ' + esc(m.from) + ' → ' + esc(m.to) + ' · ' + esc(m.aircraft) +
    (m.repeat > 1 ? ' · ' + m.validated + '/' + m.repeat + ' vols validés' : '') + '</div></div>').join('') : '<p class="muted">Aucune mission acceptée. Choisis-en une dans « Missions & rôles ».</p>';
  const all = ['A220', 'A320', 'A350', 'B777'];
  $('carQuals').innerHTML = all.map((q) => '<span class="qual' + (c.quals.includes(q) ? '' : ' off') + '">' + q + (c.quals.includes(q) ? '' : ' (verrouillée)') + '</span>').join('');
}

S.misFilter = 'all';
function renderMissions() {
  const c = S.career; if (!c) return;
  $('misSub').textContent = 'Grade actuel : ' + c.gradeName;
  const byId = Object.fromEntries(c.missions.map((m) => [m.id, m]));
  $('misDaily').innerHTML = c.daily.length ? c.daily.map((id, i) => { const m = byId[id]; return '<button class="dm' + (i === 0 ? ' first' : '') + '" data-mis="' + id + '">' + (i === 0 ? '<span class="x2">Vol du jour · points ×2</span>' : '') +
    '<span class="r">' + esc(m.from) + ' → ' + esc(m.to) + '</span><span class="small">' + esc(m.title) + '</span><span class="muted small">' + esc(m.aircraft) + ' · ' + esc(m.duration) + ' · +' + m.reward * m.bonus + ' pts</span></button>'; }).join('')
    : '<p class="muted">Aucune mission disponible pour ton grade aujourd’hui.</p>';
  const accepted=c.missions.filter(m=>m.accepted).length, available=c.missions.filter(m=>!m.locked&&!m.accepted).length;
  $('misOverview').textContent=accepted+' acceptée(s) · '+available+' à accepter';
  const filters = [['all', 'Toutes'], ['accepted','Acceptées'], ['available','À accepter'], ['pass', 'Passagers'], ['cargo', 'Cargo'], ['charter', 'Charter / VIP'], ['human', 'Humanitaire'], ['form', 'Formation']];
  $('misFilters').innerHTML = filters.map(([k, l]) => '<button class="tag' + (S.misFilter === k ? ' on' : '') + '" data-filter="' + k + '" aria-pressed="' + (S.misFilter === k) + '">' + l + '</button>').join('');
  const shown = c.missions.filter((m) => S.misFilter==='accepted' ? m.accepted : S.misFilter==='available' ? !m.locked&&!m.accepted : S.misFilter === 'all' || m.cat === S.misFilter);
  if (!S.misSel || !shown.some(x=>x.id===S.misSel)) S.misSel=shown.some(x=>x.id===c.active)?c.active:shown[0]?.id;
  $('misList').innerHTML = shown.length ? shown.map((m) => '<button class="mi' + (m.id === S.misSel ? ' on' : '') + '" aria-pressed="'+(m.id===S.misSel)+'" data-mis="' + m.id + '"><span class="r">' + esc(m.category) + ' · ' + esc(m.from) + ' → ' + esc(m.to) + '</span><span class="t">' + esc(m.title) + '</span>' +
    '<span class="muted small">' + esc(m.role) + ' · ' + esc(m.aircraft) + ' · ' + esc(m.duration) + '</span><span class="st' + (m.locked ? ' lock' : m.accepted ? ' run' : '') + '">' + esc(m.status) + '</span></button>').join('') : '<p class="card muted">Aucune mission dans ce filtre.</p>';
  const m = shown.find(x=>x.id===S.misSel);
  if (!m) { $('misDetail').innerHTML = '<p class="muted">Choisis une mission dans la liste pour voir son briefing.</p>'; return; }
  const btn = m.locked ? '<p class="muted"><b>Verrouillée :</b> ' + esc(m.locked) + '</p>'
    : m.accepted ? '<div class="row wrap"><button class="btn red" data-fly="' + m.id + '">Voler cette mission</button><button class="btn ghost" data-sb="' + m.id + '">Préparer dans SimBrief</button><button class="btn ghost" data-drop="' + m.id + '">Abandonner</button></div>'
      : '<div class="row wrap"><button class="btn red" data-accept="' + m.id + '">Accepter la mission</button><button class="btn ghost" data-sb="' + m.id + '">Préparer dans SimBrief</button></div>';
  $('misDetail').innerHTML = '<div class="muted small">' + esc(m.category) + (m.daily ? ' · mission du jour' : '') + '</div><h2>' + esc(m.from) + ' → ' + esc(m.to) + '</h2><div style="font-weight:600;margin-bottom:10px">' + esc(m.title) + '</div>' +
    '<div class="am"><div class="t">Rôle à tenir : ' + esc(m.role) + '</div><div class="muted">' + esc(m.roleDesc) + '</div></div>' +
    '<div class="kv"><div><div class="k">Appareil</div><div class="v">' + esc(m.aircraft) + '</div></div><div><div class="k">Durée estimée</div><div class="v">' + esc(m.duration) + '</div></div>' +
    '<div><div class="k">Grade minimum</div><div class="v">' + esc(m.gradeName) + '</div></div><div><div class="k">Récompense</div><div class="v">+' + m.reward * m.bonus + ' points' + (m.gives ? ' · qualif. ' + esc(m.gives) : '') + '</div></div></div>' +
    (m.repeat > 1 ? '<div class="mission-progress"><p>Progression : ' + m.validated + ' / ' + m.repeat + ' vols validés.</p><progress aria-label="Vols validés" value="'+Math.max(0,Math.min(m.validated,m.repeat))+'" max="'+m.repeat+'"></progress></div>' : '') +
    '<p class="muted"><b>Briefing :</b> ' + esc(m.brief) + '</p>' +
    '<p class="muted small">Pour valider : charge le plan SimBrief ' + esc(m.from) + ' → ' + esc(m.to) + ' dans le tracker, choisis cette mission et vole jusqu’au parking sans atterrissage trop dur.</p>' + btn;
}
document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-mis],[data-filter],[data-accept],[data-drop],[data-fly],[data-sb]');
  if (!b) return;
  if (b.dataset.filter) { S.misFilter = b.dataset.filter; S.misSel=null; renderMissions(); return; }
  if (b.dataset.mis) { S.misSel = b.dataset.mis; if(!b.closest('#misList')) S.misFilter='all'; if (!$('tab-missions').classList.contains('on')) showTab('missions'); renderMissions(); return; }
  if (b.dataset.accept) { await refreshCareer(await afv.acceptMission(b.dataset.accept)); return; }
  if (b.dataset.drop) { await refreshCareer(await afv.dropMission(b.dataset.drop)); return; }
  if (b.dataset.sb) { const m = S.career.missions.find((x) => x.id === b.dataset.sb); if (m) window.open(m.simbrief); return; }
  if (b.dataset.fly) { await refreshCareer(await afv.setActiveMission(b.dataset.fly)); $('selMission').value = b.dataset.fly; renderMissionHint(); showTab('vol'); }
});

function renderMissionSelect() {
  const c = S.career; if (!c) return;
  const sel = $('selMission');
  const cur = sel.value || c.active || '';
  const acc = c.missions.filter((m) => m.accepted);
  sel.innerHTML = '<option value="">Vol libre (sans mission)</option>' + acc.map((m) => '<option value="' + m.id + '">' + esc(m.from + ' → ' + m.to + ' · ' + m.title) + '</option>').join('');
  sel.value = acc.some((m) => m.id === cur) ? cur : '';
  renderMissionHint();
}
function renderMissionHint() {
  const m = S.career && S.career.missions.find((x) => x.id === $('selMission').value);
  if (!m) { $('missionHint').textContent = S.career && S.career.missions.some((x) => x.accepted) ? '' : 'Accepte une mission dans « Missions & rôles » pour faire avancer ta carrière.'; return; }
  const ok = S.plan && S.plan.origin && S.plan.origin.icao === m.from && S.plan.destination.icao === m.to;
  $('missionHint').innerHTML = esc(m.role) + ' · ' + esc(m.aircraft) + ' · +' + m.reward * m.bonus + ' pts. ' +
    (ok ? '<b style="color:#1B5E32">Le plan SimBrief correspond à la mission.</b>' : 'Charge un plan SimBrief ' + esc(m.from) + ' → ' + esc(m.to) + ' pour que la mission soit validée. <button class="linkbtn" data-sb="' + m.id + '">Préparer dans SimBrief</button>');
}
$('selMission').addEventListener('change', () => { afv.setActiveMission($('selMission').value || null); renderMissionHint(); });

/* Résumé de la page Infos : sources existantes uniquement, pas de requête de fond récurrente. */
function homeFresh(t,now,age){return Number.isFinite(t)&&t>0&&now-t>=-60000&&now-t<=age;}
function homeActivityValues(state,now=Date.now()){
  const out={airborne:{value:'—',note:'Présences volontaires indisponibles'},logged:{value:'—',note:'Journal partagé non actualisé · UTC'},available:{value:'—',note:'Hangar ou réservations non vérifiés'}};
  const live=state.live;
  if(live?.ready&&!live.error&&homeFresh(state.homeLiveAt,now,120000)&&Array.isArray(live.list)){
    const seen=new Set(),fresh=[];
    for(const a of live.list){if(a?.id&&a.atKnown===true&&a.phaseKnown===true&&homeFresh(a.at,now,90000)&&!seen.has(a.id)){seen.add(a.id);fresh.push(a);}}
    const n=fresh.filter(a=>Number.isInteger(a.ph)&&a.ph>=3&&a.ph<=6).length,unknown=live.list.length-fresh.length;
    out.airborne={value:unknown?(n?n+' + ?':'—'):n,note:'Partages volontaires récents · montée à approche'+(unknown?' · '+unknown+' ignoré(s)':'')};
  }
  const stats=state.homeStats,generated=typeof stats?.generated_at==='string'?Date.parse(stats.generated_at):stats?.generated_at;
  if(homeFresh(generated,now,180000)&&Array.isArray(stats.days)){
    const today=new Date(now).toISOString().slice(0,10),rows=stats.days.filter(d=>d?.d===today);
    if(rows.length===1&&Number.isSafeInteger(rows[0].flights)&&rows[0].flights>=0)out.logged={value:rows[0].flights,note:'Aujourd’hui UTC · journal partagé'};
  }
  const h=state.hg;
  if(h&&!h.error&&h.bookingsKnown===true&&homeFresh(h.homeReadAt,now,180000)&&Array.isArray(h.fleet)&&Array.isArray(h.bookings)){
    const bookingValid=h.bookings.every(b=>b&&typeof b.reg==='string'&&Number.isFinite(b.until));
    const active=h.fleet.filter(a=>a?.active===true),seen=new Set();let available=0,unknown=0;
    for(const a of active){
      const valid=typeof a.reg==='string'&&/^[A-Z0-9-]{3,10}$/.test(a.reg)&&!seen.has(a.reg)&&/^[A-Z0-9]{3,4}$/.test(a.location||'')&&
        a.condition!=null&&a.condition!==''&&Number.isFinite(+a.condition)&&a.since_check!=null&&a.since_check!==''&&Number.isFinite(+a.since_check)&&a.pending_maint!=null&&a.pending_maint!==''&&Number.isFinite(+a.pending_maint)&&typeof a.pending_hard==='boolean';
      if(a.reg)seen.add(a.reg);
      if(!valid){unknown++;continue;}
      if(!h.bookings.some(b=>b.reg===a.reg&&b.until>now)&&+a.condition>=60&&+a.since_check<9000&&+a.pending_maint===0&&!a.pending_hard)available++;
    }
    if(bookingValid)out.available={value:unknown?(available?available+' + ?':'—'):available,note:'Hangar et réservations vérifiés'+(unknown?' · '+unknown+' inconnu(s)':'')};
  }
  return out;
}
function renderHomeActivity(){
  if(!$('tab-infos')?.classList.contains('on'))return;
  const a=homeActivityValues(S);
  for(const [key,name] of [['airborne','Airborne'],['logged','Logged'],['available','Available']]){
    $('home'+name).textContent=String(a[key].value);$('home'+name+'Note').textContent=a[key].note;
  }
}
async function refreshHomeActivity(force=false){
  if(!$('tab-infos')?.classList.contains('on')||S.homeActivityBusy)return;
  const now=Date.now(),tasks=[];
  if(S.store?.settings?.chat!==false&&(force||!S.homeStatsAttempt||now-S.homeStatsAttempt>120000)){
    S.homeStatsAttempt=now;
    tasks.push(Promise.resolve().then(()=>afv.getStats()).then(r=>{S.homeStats=r?.ok?r.stats:null;}).catch(()=>{S.homeStats=null;}));
  }
  // Le chargement initial normal du Hangar est conservé; ensuite une actualisation
  // uniquement à la demande ou à la réouverture de la rubrique après expiration.
  if(force||(S.hg?.at&&now-S.hg.at>120000))tasks.push(loadHangar(true));
  if(force)tasks.push(loadLive());
  if(!tasks.length){renderHomeActivity();return;}
  S.homeActivityBusy=true;$('homeSummaryRefresh').disabled=true;
  try{await Promise.allSettled(tasks);}finally{S.homeActivityBusy=false;$('homeSummaryRefresh').disabled=false;renderHomeActivity();}
}
$('homeSummaryRefresh').addEventListener('click',()=>{refreshHomeActivity(true);refreshHomeFlight(true);});
setInterval(()=>{renderHomeActivity();renderLiveStatus();if($('tab-infos')?.classList.contains('on')){renderHomeFlight();refreshHomeFlight(false);}},30000);
setTimeout(()=>{if($('tab-infos').classList.contains('on')){refreshHomeActivity(false);refreshHomeFlight(false);}},2000);


function renderInfos() {
  const hasData = !!(S.infos && S.infos.data);
  const i = hasData ? S.infos.data : {};
  const msg = i.message || {};
  const fetchedAt = S.infos?.fetchedAt;
  const time = typeof fetchedAt === 'number' && Number.isFinite(fetchedAt) && fetchedAt > 0 ? new Date(fetchedAt) : null;
  $('infosDate').textContent = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  $('infoTitle').textContent = msg.title || 'Bienvenue à bord';
  $('infoText').textContent = msg.text || (hasData ? 'Aucun message de la Direction.' : 'Message de la Direction indisponible.');
  $('infoAuthor').textContent = msg.author ? '— ' + msg.author : '';
  $('homeInfoSource').textContent = time && Number.isFinite(time.getTime()) ? 'Informations consultées le ' + time.toLocaleString('fr-FR') : hasData ? 'Informations intégrées · pas d’actualisation confirmée' : '';
  const now=Date.now(),fresh=!!time&&now-time.getTime()>=-60000&&now-time.getTime()<=24*3600000;
  const dated=(v,end=false)=>{
    if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2}))?$/.test(v))return null;
    const day=v.slice(0,10),dayTime=Date.parse(day);if(!Number.isFinite(dayTime)||new Date(dayTime).toISOString().slice(0,10)!==day)return null;
    const t=Date.parse(v);if(!Number.isFinite(t))return null;
    return v.length===10&&end?t+86399999:t;
  };
  const cleanValue=v=>typeof v==='string'&&v.trim()?v.trim():typeof v==='number'&&Number.isFinite(v)?String(v):'';
  const dateLabel=t=>new Date(t).toLocaleDateString('fr-FR',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
  const eventsKnown=hasData&&Array.isArray(i.events)&&i.events.every(e=>e&&typeof e==='object'&&!Array.isArray(e)&&typeof e.title==='string'&&e.title.trim());
  const alertsKnown=hasData&&Array.isArray(i.alerts)&&i.alerts.every(a=>a&&typeof a==='object'&&!Array.isArray(a)&&typeof a.text==='string'&&a.text.trim());
  // The legacy, undated Max mission bonus belongs to Carrière only. Keep
  // actual dated events/rewards, including events with a similar title.
  const legacyMaxPromo=e=>e.title.trim()==='Vol du jour'&&e.note==='La première mission proposée par Max chaque jour rapporte deux fois plus de points.'&&e.startDate==null&&e.start==null&&e.date==null&&e.endDate==null&&e.end==null;
  const events=(Array.isArray(i.events)?i.events:[]).filter(e=>e&&typeof e==='object'&&typeof e.title==='string'&&e.title.trim()&&!legacyMaxPromo(e)).map(e=>{
    const start=dated(e.startDate??e.start??e.date),end=dated(e.endDate??e.end,true);
    const validRange=start==null||end==null||end>=start;
    const status=!validRange?'Période incohérente':start!=null&&start>now?'À venir':start!=null&&end!=null&&start<=now&&end>=now?'En cours':'';
    const when=validRange?(start!=null&&end!=null?dateLabel(start)+' – '+dateLabel(end):start!=null?dateLabel(start):end!=null?'Jusqu’au '+dateLabel(end):''):'';
    const bonus=cleanValue(e.bonus),reward=cleanValue(e.reward),points=cleanValue(e.points);
    return {e,start:validRange?start:null,end:validRange?end:null,status,when,bonus,reward,points};
  }).filter(x=>x.end==null||x.end>=now).sort((a,b)=>(a.status==='À venir'?1:0)-(b.status==='À venir'?1:0)||(a.start??Infinity)-(b.start??Infinity));
  const alertRows=(Array.isArray(i.alerts)?i.alerts:[]).filter(a=>a&&typeof a==='object'&&typeof a.text==='string'&&a.text.trim());
  const eventsEmpty=eventsKnown&&fresh&&events.length===0,alertsEmpty=alertsKnown&&fresh&&alertRows.length===0;
  $('homeEventsPanel').hidden=eventsEmpty;$('homeAlertsPanel').hidden=alertsEmpty;$('homeNotices').hidden=eventsEmpty&&alertsEmpty;
  const stale='<div class="home-source-warning">Dernière information conservée · actualisation non confirmée.</div>';
  $('infoEvents').innerHTML=(fresh?'':stale)+ (events.map(({e,status,when,bonus,reward,points})=>'<div class="ev"><b>'+esc(e.title)+'</b>'+((status||when)?'<div class="home-event-date">'+esc([status,when].filter(Boolean).join(' · '))+'</div>':'')+'<div class="muted">'+esc(e.note||'')+'</div>'+((bonus||reward||points)?'<div class="home-event-reward">'+[bonus&&'Bonus : '+bonus,reward&&'Récompense : '+reward,points&&'Points : '+points].filter(Boolean).map(esc).join(' · ')+'</div>':'')+'</div>').join('')||'<p class="muted">'+(eventsEmpty?'Aucun événement annoncé.':'Événements non confirmés ou indisponibles.')+'</p>');
  $('infoAlerts').innerHTML=(fresh?'':stale)+(alertRows.map(a=>'<div class="ev"><b>'+esc(a.kind||'Information')+'</b><div class="muted">'+esc(a.text)+'</div></div>').join('')||'<p class="muted">'+(alertsEmpty?'Aucune alerte annoncée.':'Alertes indisponibles ou non confirmées.')+'</p>');
  renderHomeFlight();
}



// A separate, read-only view of the pilot's official assignment. We do not use
// local missions/generator selections, invite a reservation or change planning.
let homeFlightEpoch=0;
function clearHomeFlight(){
 homeFlightEpoch++;S.homeAssignmentSnapshot=null;S.homeAssignmentBusy=false;S.homeAssignmentAttempt=0;renderHomeFlight();
}
function renderHomeFlight(){
 const box=$('dayFlight');if(!box)return;
 const m=S.homeAssignmentBusy?{state:'loading'}:window.PilotService?.homeAssignment(S.homeAssignmentSnapshot,S.reports,Date.now())||{state:'unavailable'};
 const metric=$('homeAssigned'),metricNote=$('homeAssignedNote');
 if(metric)metric.textContent=m.state==='confirmed'?'1':m.state==='empty'?'0':'—';
 if(metricNote)metricNote.textContent=m.state==='confirmed'?'Prochain secteur confirmé':m.state==='empty'?'Aucune affectation à venir':'Affectation à vérifier';
 const action='<button type="button" class="btn red" data-gotab="planning">Ma journée</button>';
 const refresh='<button type="button" class="btn ghost small" data-home-assignment-refresh'+(m.state==='loading'?' disabled':'')+'>Actualiser</button>';
 const heading='<div class="home-eyebrow">PROCHAIN VOL · AUJOURD’HUI UTC</div>';
 let html;
 if(m.state==='confirmed'){
   const f=m.flight,stamp=t=>{const iso=new Date(t).toISOString();return iso.slice(8,10)+'/'+iso.slice(5,7)+' · '+iso.slice(11,16)+'Z';};
   const names=[f.fromName,f.toName].filter(Boolean).join(' – ');
   const picture=f.reg==='F-ATRI'&&f.type==='A359'?['identity-prestige-a350.webp','A350 Prestige']:f.reg==='F-HLAT'&&f.type==='A320'?['identity-envol-a320.webp','A320 Envol']:f.reg==='F-HLAU'&&f.type==='B77W'?['identity-envol-777.webp','Boeing 777 Envol']:null;
   const image=picture?'<div class="identity-flight-art"><img src="assets/'+picture[0]+'" alt="Illustration de la flotte LAT"><span>'+esc(f.reg)+' · '+esc(picture[1])+'</span></div>':'';
   html=image+'<div class="identity-flight-route">'+heading+'<div class="home-flight"><h2 class="home-route"><span>'+esc(f.from)+'</span><span class="home-route-arrow" aria-hidden="true">→</span><span>'+esc(f.to)+'</span></h2><div class="home-flight-name">'+esc(f.number+(names?' · '+names:''))+'</div></div><div class="home-flight-meta"><div><span>Appareil affecté</span><b>'+esc(f.model||f.type)+' · '+esc(f.reg)+'</b></div><div><span>Départ / arrivée UTC</span><b>'+esc(stamp(f.depEst))+' → '+esc(stamp(f.arrEst))+'</b></div></div></div><div class="identity-flight-action"><p class="muted small">Affectation personnelle confirmée · réservation avion à vérifier dans Ma journée.</p><div class="home-flight-actions">'+refresh+action+'</div></div>';
 }else{
   const messages={loading:['Vérification des affectations…','Lecture personnelle du programme officiel.'],empty:['Aucun vol affecté','Aucune affectation personnelle à venir confirmée aujourd’hui (UTC).'],manual:['Aucun vol affecté','Mode manuel : consulte le planning équipage.'], 'not-generated':['Aucun vol affecté','Le programme officiel du jour n’est pas encore généré.'],review:['Affectation à vérifier','Une affectation nécessite une vérification dans Ma journée.'],unavailable:['Affectations non vérifiées','Lecture du programme officiel indisponible ou ancienne. Actualise pour confirmer.']};
   const [title,note]=messages[m.state]||messages.unavailable;
   html=heading+'<h2>'+esc(title)+'</h2><p class="muted">'+esc(note)+'</p><div class="home-flight-actions">'+refresh+action+'</div>';
 }
 if(box.dataset.renderedFlight!==html){box.innerHTML=html;box.dataset.renderedFlight=html;}
}
async function refreshHomeFlight(force=false){
 if(!$('tab-infos')?.classList.contains('on'))return;
 const now=Date.now();
 if(!force&&(S.homeAssignmentBusy||now-(S.homeAssignmentAttempt||0)<120000))return;
 const request=++homeFlightEpoch;
 S.homeAssignmentBusy=true;S.homeAssignmentAttempt=now;S.homeAssignmentSnapshot=null;renderHomeFlight();
 let snapshot=null;
 try{
   const data=await afv.homeAssignment();
   if(request!==homeFlightEpoch)return;
   const access=await afv.pilotAccess();
   if(access?.status==='active'&&access.matricule===data?.access?.matricule)snapshot=data;
 }catch(_){/* any failure is an unverified state, not an empty schedule */}
 if(request!==homeFlightEpoch||!$('tab-infos')?.classList.contains('on'))return;
 S.homeAssignmentBusy=false;S.homeAssignmentSnapshot=snapshot;renderHomeFlight();
}
document.addEventListener('click',e=>{if(e.target.closest('[data-home-assignment-refresh]'))refreshHomeFlight(true);});

async function loadMetar() {
  const c = S.career;
  const ids = ['LFPG', 'LFPO'];
  if (c) for (const id of c.daily.slice(0, 2)) { const m = c.missions.find((x) => x.id === id); if (m) ids.push(m.from, m.to); }
  $('metar').innerHTML = '<p class="muted">Chargement de la météo…</p>';
  const list = await afv.getMetar(ids);
  S.metarAt = Date.now();
  if (!list) { $('metar').innerHTML = '<p class="muted">Météo indisponible pour le moment (pas de connexion ?).</p>'; return; }
  const cat = { VFR: 'Conditions VFR', MVFR: 'VFR marginal', IFR: 'Conditions IFR', LIFR: 'IFR basses' };
  $('metar').innerHTML = list.map((w) => '<div class="wxi"><div class="row between"><span class="c">' + esc(w.icao) + '</span><span class="muted small">' + esc(cat[w.cat] || '') + '</span></div>' +
    '<div class="small">' + (w.wspd != null ? 'Vent ' + (w.wdir === 'VRB' ? 'variable' : esc(w.wdir) + '°') + ' · ' + esc(w.wspd) + ' kt' : '') + (w.temp != null ? ' · ' + esc(w.temp) + ' °C' : '') + '</div>' +
    '<div class="metar" style="margin-top:6px">' + esc(w.raw) + '</div></div>').join('') || '<p class="muted">Aucune observation reçue.</p>';
}
$('btnMetar').addEventListener('click', loadMetar);

document.addEventListener('click', (e) => { const g = e.target.closest('[data-gotab]'); if (g) showTab(g.dataset.gotab); });

// ---------------- carte des vols réels ----------------
// Vues prédéfinies, données en lon/lat puis converties en Mercator.
const vbox = (lon0, lat1, lon1, lat0) => [MapLayers.LX(lon0), MapLayers.LY(lat1), MapLayers.LX(lon1) - MapLayers.LX(lon0), MapLayers.LY(lat0) - MapLayers.LY(lat1)];
const VIEWS = { monde: vbox(-180, 78, 180, -58), europe: vbox(-12, 60, 32, 34), atlantique: vbox(-85, 58, 35, 5), antilles: vbox(-72, 22, -55, 10) };
const MX = (lon) => MapLayers.LX(lon); const MY = (lat) => MapLayers.LY(lat);
const PLANE = 'M0 -5 L1 -1.5 L5 1 L5 2 L1 1 L0.8 3.6 L2 4.6 L2 5.2 L0 4.6 L-2 5.2 L-2 4.6 L-0.8 3.6 L-1 1 L-5 2 L-5 1 L-1 -1.5 Z';
// ---------------- tracker « centre des opérations » ----------------
const R_NM = 3440.065;
function hav(a, b) {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R_NM * Math.asin(Math.min(1, Math.sqrt(h)));
}
const utc = (ms) => ms ? new Date(ms).toISOString().slice(11, 16) + 'Z' : '—';
// Route du plan : points avec distance cumulée, altitude et carburant prévus.
function buildRoute(pl) {
  if (!pl) return null;
  let pts = (pl.route_points || []).map((p) => Object.assign({}, p));
  if (!pts.length || pts[0].ident !== pl.origin.icao) pts.unshift({ ident: pl.origin.icao, lat: pl.origin.lat, lon: pl.origin.lon, alt: pl.origin.elev || 0 });
  if (pts[pts.length - 1].ident !== pl.destination.icao) pts.push({ ident: pl.destination.icao, lat: pl.destination.lat, lon: pl.destination.lon, alt: pl.destination.elev || 0 });
  let cum = 0;
  pts.forEach((p, i) => { if (i) cum += hav(pts[i - 1], p); p.cum = cum; if (p.alt == null) p.alt = i === 0 || i === pts.length - 1 ? 0 : pl.cruiseAlt; });
  // les aéroports de départ et d'arrivée à leur altitude réelle (SimBrief met parfois une altitude de procédure)
  if (pl.origin.elev != null) pts[0].alt = pl.origin.elev;
  if (pl.destination.elev != null) pts[pts.length - 1].alt = pl.destination.elev;
  return { pts, total: cum };
}
// Position projetée sur la route : distance parcourue et prochain point.
// prev = position précédente sur la route : on n'accepte pas un bond en avant impossible (une STAR ou une approche
// qui repasse près de l'avion ne doit pas faire croire qu'on est déjà presque arrivé), ni un grand retour en arrière.
function alongRoute(R, t, prev) {
  let best = { d: Infinity, score: Infinity, along: 0, next: 1 };
  const maxAhead = prev ? prev.along + Math.max(15, (t.gs || 0) * Math.max(0, Date.now() - prev.at) / 3600000 * 1.5 + 10) : Infinity;
  for (let i = 0; i < R.pts.length - 1; i++) {
    const a = R.pts[i], b = R.pts[i + 1];
    const k = Math.cos(t.lat * Math.PI / 180);
    const ax = a.lon * k, ay = a.lat, bx = b.lon * k, by = b.lat, px = t.lon * k, py = t.lat;
    const L2 = (bx - ax) ** 2 + (by - ay) ** 2 || 1e-9;
    const f = Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / L2));
    const d = Math.hypot(px - (ax + f * (bx - ax)), py - (ay + f * (by - ay)));
    const along = a.cum + f * (b.cum - a.cum);
    const score = d + (along > maxAhead || (prev && along < prev.along - 20) ? 5 : 0); // 5° de pénalité : seulement si rien d'autre ne colle
    if (score < best.score) best = { d, score, along, next: f >= 0.999 ? i + 2 : i + 1 };
  }
  best.next = Math.min(best.next, R.pts.length - 1);
  return best;
}
function plannedFuel(R, along) {
  const p = R.pts.filter((x) => x.fuelKg != null);
  if (p.length < 2) return null;
  for (let i = 0; i < p.length - 1; i++) if (along <= p[i + 1].cum) { const f = (along - p[i].cum) / ((p[i + 1].cum - p[i].cum) || 1); return p[i].fuelKg + f * (p[i + 1].fuelKg - p[i].fuelKg); }
  return p[p.length - 1].fuelKg;
}
function opsReset() {
  S.route = buildRoute(S.plan);
  S.oooi = {}; S.prof = []; S.ops = null; S.opsT = 0;
  renderStrip(null); renderNavlog(); renderProfile();
}
function opsEvent(e) {
  const now = Date.now();
  if (e.type === 'phase') {
    if (e.phase === 1 && !S.oooi.out) S.oooi.out = now;
    if (e.phase === 3 && !S.oooi.off) S.oooi.off = now;
    if (e.phase === 8 && !S.oooi.in) S.oooi.in = now;
  } else if (e.type === 'landing' && !S.oooi.on) S.oooi.on = now;
}
function opsTick(t, d) {
  const R = S.route;
  const o = { t, remaining: null, along: 0, next: null, eta: null, fuelPlan: null };
  if (R) {
    const a = alongRoute(R, t, S.alongPrev && S.alongPrev.route === R ? S.alongPrev : null);
    if (!t.onGround || a.along < 1) S.alongPrev = { route: R, along: a.along, at: Date.now() };
    // jamais moins que la distance directe jusqu'à l'aéroport d'arrivée
    const dest = R.pts[R.pts.length - 1], direct = dest && dest.lat != null && t.lat != null ? hav(t, dest) : 0;
    o.along = a.along; o.remaining = Math.max(0, R.total - a.along, direct); o.next = R.pts[a.next];
    o.fuelPlan = plannedFuel(R, a.along);
    const last = S.prof[S.prof.length - 1];
    if (!last || Math.abs(last.d - a.along) > R.total / 300 || Math.abs(last.alt - t.alt) > 400) S.prof.push({ d: a.along, alt: t.alt });
  }
  if (o.remaining != null) {
    if (!t.onGround && t.gs > 60) o.eta = Date.now() + (o.remaining / t.gs) * 3600000;
    else if (S.plan && S.plan.eteSec) o.eta = Date.now() + S.plan.eteSec * 1000;
  }
  S.ops = o;
  renderStrip(o);
  const now = Date.now();
  if (now - S.opsT > 1000) { S.opsT = now; renderNavlog(); renderProfile(); pushCompact(); }
}
function windOf(metar) { const m = /\b(\d{3}|VRB)(\d{2,3})(G\d{2,3})?KT\b/.exec(metar || ''); return m ? (m[1] === 'VRB' ? 'Vent variable' : m[1] + '°') + ' / ' + (+m[2]) + ' kt' : ''; }
function renderStrip(o) {
  const pl = S.plan, R = S.route, t = o && o.t;
  const ph = S.phase != null ? PHASES[S.phase] : '';
  const cell = (k, v, sub, cls) => '<div><div class="k">' + k + '</div><div class="v">' + v + '</div><div class="s ' + (cls || '') + '">' + (sub || '&nbsp;') + '</div></div>';
  const cs = (pl && (pl.callsign || pl.flightNumber)) || 'Vol libre';
  let h = '<div><div class="cs">' + esc(cs) + (ph ? '<span class="stat">' + esc(ph.toUpperCase()) + '</span>' : '') + '</div><div class="muted small">' +
    (pl ? esc(pl.origin.icao) + ' → ' + esc(pl.destination.icao) + ' · ' : '') + esc(S.flight && S.flight.aircraft ? S.flight.aircraft : (pl && pl.aircraft) || '') + '</div></div>';
  h += cell('Out · parking', utc(S.oooi && S.oooi.out), S.oooi && S.oooi.out ? 'départ du parking' : 'en attente', 'mut');
  h += cell('Off · décollage', utc(S.oooi && S.oooi.off), pl && pl.origin.rwy ? 'piste ' + esc(pl.origin.rwy) : '', 'mut');
  let etaSub = 'arrivée estimée', etaCls = 'mut';
  if (o && o.eta && S.oooi && S.oooi.off && pl && pl.eteSec) {
    const diff = Math.round((o.eta - (S.oooi.off + pl.eteSec * 1000)) / 60000);
    etaSub = diff === 0 ? 'à l’heure du plan' : Math.abs(diff) + ' min ' + (diff < 0 ? 'd’avance' : 'de retard'); etaCls = diff > 5 ? 'warn' : '';
  }
  h += cell('ETA · arrivée', o && o.eta ? utc(o.eta) : '—', etaSub, etaCls);
  h += cell('Distance restante', o && o.remaining != null ? fmt(o.remaining) + ' NM' : '—', R && o && o.remaining != null ? Math.round((1 - o.remaining / R.total) * 100) + ' % parcouru' : '', 'mut');
  let fSub = '', fCls = 'mut';
  if (t && o.fuelPlan != null) { const df = (t.fuelKg - o.fuelPlan) / 1000; fSub = (df >= 0 ? '+' : '−') + fmt(Math.abs(df), 1) + ' t / plan'; fCls = df < -0.3 ? 'warn' : ''; }
  h += cell('Carburant', t ? fmt(t.fuelKg / 1000, 1) + ' t' : '—', fSub, fCls);
  h += cell('Arrivée prévue', pl && pl.destination.rwy ? 'Piste ' + esc(pl.destination.rwy) : (pl ? esc(pl.destination.icao) : '—'), pl ? esc(windOf(livePlan(pl).metarArr)) : '', 'mut');
  $('strip').innerHTML = h;
}
function renderNavlog() {
  const R = S.route, el = $('navlog');
  if (!R) { el.innerHTML = '<p class="muted">Charge un plan SimBrief pour voir le navlog.</p>'; return; }
  const o = S.ops, along = o ? o.along : 0, gs = o && o.t && o.t.gs > 60 ? o.t.gs : null;
  const nextIdx = o && o.next ? R.pts.indexOf(o.next) : 1;
  const lvl = (a) => a >= 10000 ? 'FL' + String(Math.round(a / 100)).padStart(3, '0') : fmt(a) + ' ft';
  el.innerHTML = '<div class="scroll"><table><thead><tr><th>Point</th><th>Niveau</th><th>Dist.</th><th>ETA</th><th>Carb. prévu</th></tr></thead><tbody>' +
    R.pts.map((p, i) => {
      const cls = i < nextIdx ? 'past' : i === nextIdx ? 'cur' : '';
      const dist = p.cum - along;
      const eta = gs && dist > 0 ? utc(Date.now() + dist / gs * 3600000) : '—';
      return '<tr class="' + cls + '"><td>' + esc(p.ident) + '</td><td>' + lvl(p.alt || 0) + '</td><td>' + (dist > 0 ? fmt(dist) : '—') + '</td><td>' + eta + '</td><td>' + (p.fuelKg != null ? fmt(p.fuelKg / 1000, 1) + ' t' : '—') + '</td></tr>';
    }).join('') + '</tbody></table></div>';
  if (S.navlogNext !== nextIdx) trackerViewport.position('navlog', Math.max(0, nextIdx));
  S.navlogNext = nextIdx;
}
$('btnNavlogAll').addEventListener('click', () => trackerViewport.position('navlog', Math.max(0, S.navlogNext || 0)));
function renderProfile() {
  const svg = $('profile'), R = S.route;
  if (!R) { svg.innerHTML = '<text x="320" y="85" text-anchor="middle" fill="#5B667D" font-size="13">Profil disponible avec un plan SimBrief</text>'; return; }
  const W = 640, H = 160, maxAlt = Math.max(10000, ...R.pts.map((p) => p.alt || 0), ...S.prof.map((p) => p.alt)) * 1.08;
  const x = (d) => 46 + d / R.total * (W - 66), y = (a) => H - 24 - Math.max(0, a) / maxAlt * (H - 40);
  let h = '';
  for (let fl = 100; fl * 100 < maxAlt; fl += 100) h += '<line x1="46" x2="' + (W - 20) + '" y1="' + y(fl * 100) + '" y2="' + y(fl * 100) + '" stroke="#EEF1F6"/><text x="4" y="' + (y(fl * 100) + 4) + '" font-size="10" fill="#8A94A8">FL' + fl + '</text>';
  h += '<line x1="46" x2="' + (W - 20) + '" y1="' + y(0) + '" y2="' + y(0) + '" stroke="#DDE2EC"/>';
  h += '<path d="' + R.pts.map((p, i) => (i ? 'L' : 'M') + x(p.cum).toFixed(1) + ' ' + y(p.alt || 0).toFixed(1)).join(' ') + '" fill="none" stroke="#9AA6BF" stroke-width="2" stroke-dasharray="6 5"/>';
  for (const id of ['TOC', 'TOD']) { const p = R.pts.find((q) => q.ident === id); if (p) h += '<line x1="' + x(p.cum) + '" x2="' + x(p.cum) + '" y1="' + (y(p.alt) - 4) + '" y2="' + y(0) + '" stroke="' + (id === 'TOD' ? '#E0A800' : '#9AA6BF') + '" stroke-dasharray="3 3"/><text x="' + (x(p.cum) + 3) + '" y="' + (y(p.alt) - 7) + '" font-size="10" font-weight="700" fill="' + (id === 'TOD' ? '#7A5B00' : '#0A1E4A') + '">' + (id === 'TOD' ? 'T/D' : 'T/C') + '</text>'; }
  if (S.prof.length > 1) h += '<path d="' + S.prof.map((p, i) => (i ? 'L' : 'M') + x(p.d).toFixed(1) + ' ' + y(p.alt).toFixed(1)).join(' ') + '" fill="none" stroke="#0A1E4A" stroke-width="3"/>';
  if (S.ops && S.ops.t) h += '<circle cx="' + x(S.ops.along) + '" cy="' + y(S.ops.t.alt) + '" r="6" fill="#C8102E" stroke="#fff" stroke-width="2"/>';
  h += '<text x="' + x(0) + '" y="' + (H - 6) + '" text-anchor="middle" font-size="11" font-weight="700" fill="#0A1E4A">' + esc(R.pts[0].ident) + '</text><text x="' + x(R.total) + '" y="' + (H - 6) + '" text-anchor="middle" font-size="11" font-weight="700" fill="#0A1E4A">' + esc(R.pts[R.pts.length - 1].ident) + '</text>';
  svg.innerHTML = h;
}

// ---------------- panneau compact (second écran) ----------------
S.compactOn = false;
$('btnCompact').addEventListener('click', () => { if (S.compactOn) afv.compactClose(); else afv.compactOpen().then(() => setTimeout(pushCompact, 600)); });
afv.on('compact:state', (on) => { S.compactOn = on; $('btnCompact').textContent = on ? 'Fermer le panneau compact' : 'Panneau compact'; if (on) setTimeout(pushCompact, 600); });
function nextEvent() {
  const o = S.ops, ph = S.phase, R = S.route;
  if (ph == null) return { label: 'PRÊT', value: '', sub: 'Démarre le suivi dans le tracker' };
  if (ph <= 2) return { label: 'DÉPART', value: S.plan && S.plan.origin.rwy ? 'RWY ' + S.plan.origin.rwy : '', sub: S.plan ? S.plan.origin.icao + ' → ' + S.plan.destination.icao : 'Vol libre' };
  if (ph === 3 && R && o) { const toc = R.pts.find((p) => p.ident === 'TOC'); if (toc && toc.cum > o.along) return { label: 'T/C', value: fmt(toc.cum - o.along) + ' NM', sub: 'fin de montée · ' + (S.plan.cruiseAlt ? 'FL' + Math.round(S.plan.cruiseAlt / 100) : '') }; }
  if (ph <= 4 && S.lastTod && S.lastTod.passed) return { label: 'T/D', value: 'passé', sub: 'commence la descente' };
  if (ph <= 4 && S.lastTod && S.lastTod.distNm != null) return { label: 'T/D', value: S.lastTod.minutes != null ? fmt(S.lastTod.minutes) + ' min' : fmt(S.lastTod.distNm) + ' NM', sub: fmt(S.lastTod.distNm) + ' NM · début de descente' };
  if (ph <= 6 && o && o.remaining != null) return { label: 'ARRIVÉE', value: o.t && o.t.gs > 60 ? fmt(o.remaining / o.t.gs * 60) + ' min' : fmt(o.remaining) + ' NM', sub: S.plan ? S.plan.destination.icao + (S.plan.destination.rwy ? ' · piste ' + S.plan.destination.rwy : '') : '' };
  return { label: ph >= 8 ? 'ARRIVÉ' : 'ROULAGE', value: '', sub: ph >= 8 ? 'Bon vol terminé !' : 'vers le parking' };
}
function pushCompact() {
  if (!S.compactOn) return;
  const o = S.ops, t = o && o.t, R = S.route;
  afv.compactPush({
    callsign: (S.plan && (S.plan.callsign || S.plan.flightNumber)) || (S.flight ? 'Vol libre' : 'LAT'),
    from: S.plan ? S.plan.origin.icao : '', to: S.plan ? S.plan.destination.icao : '',
    phase: S.phase, phaseName: S.phase != null ? PHASES[S.phase] : '',
    progress: R && o && o.remaining != null ? Math.round((1 - o.remaining / R.total) * 100) : 0,
    next: nextEvent(),
    params: t ? [['ALT', t.alt >= 18000 ? 'FL' + Math.round(t.alt / 100) : fmt(t.alt)], ['IAS', fmt(t.ias)], ['GS', fmt(t.gs)], ['V/S', (t.vs > 0 ? '+' : '') + fmt(t.vs)], ['HDG', fmt(t.hdg) + '°'], ['FUEL', fmt(t.fuelKg / 1000, 1) + ' t']] : [],
    route: R ? R.pts.map((p) => [p.lat, p.lon, p.ident]) : [],
    pos: t ? [t.lat, t.lon, t.hdg] : null,
    trail: S.trail.slice(-400).map((p) => [p.lat, p.lon]),
    max: $('maxSay').textContent
  });
}

// ---------------- infos du jour : ton prochain vol (pris dans le planning équipage) ----------------
async function loadInfosNext() {
  if (!$('infoNext')) return;
  try { if (!S.gen.flight) {const g=await afv.genGet();S.gen.flight=g.flight;S.gen.sheetOwn=g.ownConfirmed===true;} S.gen.known = true; } catch (e) { /* rien */ }
  const g = S.gen.flight, pl = S.plan;
  // vol en cours (suivi par le tracker, hors démo) : « Ton vol en cours » au lieu de « Ton prochain vol »
  const flying = S.flight && S.flight.mode !== 'demo';
  const cur = flying && g && !g.doneAt && pl && samePlan(pl, g) ? g : null;
  $('infoNextT').textContent = flying ? (S.paused ? 'Ton vol en pause' : 'Ton vol en cours') : 'Ton prochain vol';
  $('infoNextBtn').textContent = flying ? 'Voir le vol' : 'Planning équipage';
  $('infoNextBtn').dataset.gotab = flying ? 'vol' : 'planning';
  if (flying) {
    const o = S.ops, num = cur ? cur.number : (pl && pl.callsign) || 'Vol libre';
    const route = pl && pl.origin ? pl.origin.icao + ' → ' + pl.destination.icao : '';
    const names = cur ? (cur.fromName || '') + ' – ' + (cur.toName || '') : '';
    const bits = [S.phase != null ? PHASES[S.phase] : '', o && o.remaining != null ? fmt(o.remaining) + ' NM restants' : '', o && o.eta ? 'arrivée vers ' + hhZ(o.eta) : '', cur ? 'arrivée prévue ' + hhZ(cur.arrEst) : ''].filter(Boolean);
    $('infoNext').innerHTML = '<div class="gen-big"><b>' + esc(num) + '</b> ' + esc(route) + (names.trim() !== '–' ? ' <span class="muted">' + esc(names) + '</span>' : '') + (S.paused ? ' <span class="pst">En pause · simulateur fermé</span></div>' : ' <span class="pst en-vol">En vol</span></div>') +
      '<div class="muted small">' + esc([S.flight.aircraft || (cur && cur.reg) || '', cur ? cur.model || cur.type : ''].filter(Boolean).join(' · ')) + (bits.length ? ' · ' + esc(bits.join(' · ')) : '') + '</div>';
    return;
  }
  $('infoNext').innerHTML = g && !g.doneAt
    ? '<div class="gen-big"><b>' + esc(g.number) + '</b> ' + esc(g.from) + ' → ' + esc(g.to) + ' <span class="muted">' + esc((g.fromName || '') + ' – ' + (g.toName || '')) + '</span></div>' +
      '<div class="muted small">' + esc(g.reg || '') + ' · ' + esc(g.model || g.type) + ' · départ prévu ' + hhZ(g.depEst) + ' · ' + hm(g.blockMin) + '</div>'
    : '<p class="muted">Pas de vol prévu. Choisis ton avion et ton type de vol dans le planning équipage : Max te propose des vols à faire.</p>' +
      '<button class="btn small red" data-gotab="planning">Choisir un vol</button>';
}
// en vol : la carte se met à jour (phase, distance restante)
setInterval(() => { if (S.flight) loadInfosNext(); }, 30000);
setTimeout(loadInfosNext, 1500);
setInterval(loadInfosNext, 5 * 60 * 1000);

// ---------------- planning du jour ----------------
S.plan2 = { cat: 'tous', data: null };
const hm = (min) => min == null ? '—' : Math.floor(min / 60) + ' h ' + String(min % 60).padStart(2, '0');
// Avions de la compagnie : un par livrée (catalogue de la rubrique « Livrées »), ex. F-HLAT, A320 « Ruban »
S.plan2.company = [];
const TYPE_LABEL = { A319: 'A319', A320: 'A320', A321: 'A321', A359: 'A350-900', B738: '737-800', B38M: '737 MAX 8', B77W: '777-300ER' };
const HANGAR_TYPES = { A319: 'Airbus A319', A320: 'Airbus A320', A321: 'Airbus A321', A359: 'Airbus A350-900', B738: 'Boeing 737-800', B38M: 'Boeing 737 MAX 8', B77W: 'Boeing 777-300ER' };
const LONG_HAUL = ['B77W', 'B772', 'B789', 'A359', 'A332'];
// Avions de la compagnie et leur livrée : celle choisie par la direction dans le Hangar, sinon la livrée par défaut du catalogue
const planeTypeOf = (l) => l.type || (/A350-900|A359/i.test(l.aircraft || '') ? 'A359' : /737\s*MAX\s*8|B38M/i.test(l.aircraft || '') ? 'B38M' : /737-800|B738/i.test(l.aircraft || '') ? 'B738' : ((/\b(A3\d\d)\b/.exec(l.aircraft || '') || [])[1]) || (/777-300/.test(l.aircraft || '') ? 'B77W' : 'A320'));
function liveryOf(reg) {
  const cat = S.livCat || [], h = hangarState(reg);
  const def = cat.find((l) => l.reg === reg);
  const chosen = h && h.livery ? cat.find((l) => l.id === h.livery) : null;
  const expected = h?.type || (def && planeTypeOf(def));
  return chosen && (!expected || planeTypeOf(chosen) === expected) ? chosen : def && (!expected || planeTypeOf(def) === expected) ? def : null;
}
function buildCompany() {
  const manual = (S.hg?.fleet || []).filter(a => a.reg && Object.hasOwn(HANGAR_TYPES,a.type));
  const regs = [...new Set([...(S.livCat || []).filter(l => l.reg).map(l => l.reg), ...manual.map(a => a.reg)])];
  S.plan2.company = regs.map((reg) => {
    const h = hangarState(reg), l = liveryOf(reg), type = h?.type || (l && planeTypeOf(l));
    if (!type) return null;
    return { reg, type, label: TYPE_LABEL[type] || type, long: LONG_HAUL.includes(type), image: l?.image || '', name: l?.name || '', liveryId: l?.id || '', aircraft: l?.aircraft || h?.label || HANGAR_TYPES[type] || '', engine: l?.engine || h?.engine || '', installed: !!l?.installed };
  }).filter(Boolean).sort((a, b) => a.long - b.long || a.reg.localeCompare(b.reg));
}
async function loadCompanyFleet() {
  try {
    const r = await afv.listLiveries(false);
    S.livCat = r.livrees || [];
    buildCompany();
  } catch (e) { S.plan2.company = []; }
  if (S.plan2.company.length) loadBookings(true);
  if ($('tab-planning').classList.contains('on')) renderPlanning();
  if ($('tab-hgc').classList.contains('on')) renderHangar();
}
setTimeout(loadCompanyFleet, 2500);
// Réservations des avions de la compagnie (serveur partagé) : un avion pris n'est plus proposé aux autres pilotes.
S.plan2.book = { list: [], at: 0, error: '', msg: '' };
async function loadBookings(force) {
  if (!force && Date.now() - S.plan2.book.at < 60000) return;
  S.plan2.book.at = Date.now();
  try {
    const r = await afv.fleetBookings();
    if (r && r.ok && Array.isArray(r.list)) { S.plan2.book.list = r.list; S.plan2.book.error = ''; S.plan2.book.confirmedAt=Date.now(); } else S.plan2.book.error = (r && r.error) || 'Serveur injoignable.';
  } catch (e) { S.plan2.book.error = 'Serveur injoignable.'; }
  if ($('tab-planning').classList.contains('on')) renderPlanning();
}
const bookingOf = (reg) => S.plan2.book.list.find((b) => b.reg === reg && b.until > Date.now()) || null;
const hLocal = (t) => new Date(t).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
setInterval(() => { if (S.plan2.company.length && $('tab-planning').classList.contains('on')) { loadBookings(true); if (Date.now()-(S.hg?.at||0)>120000) loadHangar(true); } }, 60000);
const companyPlane = (reg) => (S.plan2.company || []).find((c) => c.reg === reg) || null;
// Max ne lit pas l'immatriculation à voix haute : il dit « cet A320 » ou « ce 777 »
function sayPlane(reg, type, cap) {
  const t = String(type || (companyPlane(reg) || {}).type || ((S.store.fleet || []).find((a) => a.reg === reg) || {}).type || '').toUpperCase();
  const w = /A35/.test(t) ? 'cet A350' : /77/.test(t) ? 'ce 777' : /A?32/.test(t) || !t ? 'cet A320' : 'cet avion';
  return cap ? w[0].toUpperCase() + w.slice(1) : w;
}
// vols que notre avion peut reprendre : exactement le même modèle (notre A320 « classique » : ni A319, ni A321, ni A320neo)
const sameFamily = (type, ours) => String(type || '').toUpperCase() === String(ours || '').toUpperCase();
// « Ma journée » : chaque vol avec son état (fait / prochain / à faire) et, pour le prochain, les 3 étapes à suivre
function legDone(f) {
  const today = new Date().toDateString();
  return (S.reports || []).some((r) => r.mode !== 'demo' && r.from === f.from && r.to === f.to && new Date(r.date).toDateString() === today && (!f.depEst || Date.parse(r.date) > f.depEst - 3 * 3600000));
}
// Prochain vol de « Ma journée » (premier vol pas encore fait)
// Le tracker de vol suit le Planning équipage : un plan SimBrief n'est chargé que s'il correspond au vol choisi
function planFitsPlanning(p) {
  if(S.freeFlight)return window.ServiceRotation.freeAllowed(S.freeFlight.assignment,p,Date.now());
  const nx = nextDayLeg();
  if (!nx) return { ok: false, why: 'Choisis un vol dans « Planning équipage » ou active « Vol libre » pour charger ton propre dossier SimBrief.' };
  if (!p || !p.origin || !p.destination || p.origin.icao !== nx.f.from || p.destination.icao !== nx.f.to) {
    return { ok: false, why: 'Ton dernier plan SimBrief' + (p && p.origin ? ' (' + p.origin.icao + ' → ' + p.destination.icao + ')' : '') + ' ne correspond pas à ton vol ' + (nx.f.number || '') + ' ' + nx.f.from + ' → ' + nx.f.to + '. Prépare ce vol dans SimBrief.' };
  }
  return { ok: true };
}
// hors vol : un plan qui ne correspond plus au vol choisi (ou plus de vol choisi) est retiré du tracker
function dropPlanIfNotPlanned() {
  if (S.flight || !S.plan || S.plan.demo || !(S.gen && S.gen.known)) return false; // planning pas encore lu : on ne retire rien
  if (planFitsPlanning(S.plan).ok) return false;
  S.plan = null; renderPlan(); renderMissionHint();
  return true;
}
function nextDayLeg() {
  if (S.gen && S.gen.flight && !S.gen.flight.doneAt) {
    const i = S.gen.day ? Math.max(0, S.gen.day.findIndex((l) => l.key === S.gen.flight.key)) : 0;
    return { f: S.gen.flight, i, n: S.gen.day ? S.gen.day.length : 1 };
  }
  const d = S.plan2.data; if (!d) return null;
  const byKey = Object.fromEntries(d.flights.map((f) => [f.key, f]));
  const mine = d.mine.map((k) => byKey[k]).filter(Boolean);
  const i = mine.findIndex((f) => !legDone(f));
  return i < 0 ? null : { f: mine[i], i, n: mine.length };
}
// Tracker de vol : rappel du prochain vol de la journée, et vérification que le plan SimBrief chargé est le bon
let rotationRequest=0;
async function refreshRotation(){
  const target=$('rotationNow');if(!target)return;
  const request=++rotationRequest;let r=null;
  try{r=await afv.rotationGet();}catch(e){/* non autorisé, hors ligne */}
  if(request!==rotationRequest)return;
  target.hidden=!r;
  if(!r){target.textContent='';return;}
  const parts=['Rotation · '+r.stage];
  if(r.reg)parts.push('Avion suivi '+r.reg);
  if(r.progress)parts.push(r.progress.done+'/'+r.progress.total+' vols terminés');
  if(Number.isFinite(r.turnaroundMinutes))parts.push('Escale '+(r.turnaroundComplete?'mesurée ':'en cours ')+Math.floor(r.turnaroundMinutes/60)+' h '+String(r.turnaroundMinutes%60).padStart(2,'0'));
  else if(r.previous)parts.push('Escale : non mesurée');
  if(r.current)parts.push(r.current.number+' '+r.current.from+' → '+r.current.to);
  if(r.next)parts.push('Prochain : '+r.next.number+' '+r.next.from+' → '+r.next.to+(r.next.reg&&r.next.reg!==r.reg?' · '+r.next.reg:'')+(r.next.departureAt?' à '+hhZ(r.next.departureAt):''));
  if(r.hangar){
    const labels={queued:'mise à jour hangar en attente',sending:'mise à jour hangar en cours',uncertain:'hangar à vérifier (aucun double envoi)',review:'hangar à vérifier',done:r.hangar.kept?'avion conservé (hangar confirmé)':'hangar mis à jour'};
    parts.push(labels[r.hangar.status]+(r.hangar.location?' · '+r.hangar.location:''));
  }else if(r.reg)parts.push('État serveur de l’avion : non confirmé');
  target.textContent=parts.join(' · ');
}
setInterval(()=>{if($('tab-vol').classList.contains('on'))refreshRotation();},15000);
afv.on('flight:event',e=>{if(e?.type==='phase')refreshRotation();});
afv.on('flight:paused',()=>refreshRotation());
afv.on('hangar:completion',()=>refreshRotation());
async function renderDayNext(load) {
  refreshRotation();
  const box = $('dayNext'); if (!box) return;
  if (load && !S.plan2.data) { try { S.plan2.data = await afv.getPlanning(false); } catch (e) { /* hors ligne */ } }
  dropPlanIfNotPlanned();
  const nx = nextDayLeg();
  if (!nx || S.flight || S.freeFlight) { box.hidden = true; return; }
  const f = nx.f, own = companyPlane(S.plan2.myReg);
  const num = own ? esc(f.number || f.callsign).replace(/^AF\s?/, 'LAT') : esc(f.number || f.callsign);
  const ok = S.plan && S.plan.origin && S.plan.origin.icao === f.from && S.plan.destination && S.plan.destination.icao === f.to;
  box.hidden = false;
  box.className = 'day-next ' + (ok ? 'ok' : 'todo');
  box.innerHTML = '<div><b>▶ ' + (nx.n > 1 ? 'Vol ' + (nx.i + 1) + '/' + nx.n + ' de ta journée : ' : 'Ton vol : ') + num + ' ' + esc(f.from) + ' → ' + esc(f.to) + '</b>' + (own ? ' avec ' + esc(own.reg) : '') + (f.depEst ? ' · départ ' + hhZ(f.depEst) : '') +
    '<div class="small">' + (ok ? '✓ Le plan SimBrief chargé correspond à ce vol : tu peux démarrer.'
      : S.plan && S.plan.origin ? '⚠ Le plan chargé est ' + esc(S.plan.origin.icao) + ' → ' + esc(S.plan.destination.icao) + '. Prépare ' + esc(f.from) + ' → ' + esc(f.to) + ' dans SimBrief, puis « Charger mon plan SimBrief ».'
      : 'Prépare-le dans SimBrief (« Generate Flight »), puis clique sur « Charger mon plan SimBrief ».') + '</div></div>' +
    (ok ? '' : '<a class="btn small red" href="' + esc(planSimbrief(f)) + '" target="_blank" rel="noopener">Ouvrir SimBrief</a>');
}
// avion de la compagnie pour un vol : celui choisi s'il est du bon type, sinon le premier de ce type (A320 → F-HLAT, 777 → F-HLAU)
const planeFor = (f) => { const m = companyPlane(S.plan2.myReg); return m && sameFamily(m.type, f.type) ? m : (S.plan2.company || []).find((c) => sameFamily(c.type, f.type)) || null; };
function planSimbrief(f) {
  const own = (f.reg&&companyPlane(f.reg))||planeFor(f);
  const number=String(f.number||'').toUpperCase(),p=Object.assign({orig:f.from,dest:f.to,airline:'LAT',fltnum:/^LAT[0-9]{2,4}[A-Z]?$/.test(number)?number.slice(3):number.replace(/\D/g,'')},f.type?{type:f.type}:{},own?{reg:own.reg}:{});
  if(/^LAT[0-9]{2,4}[A-Z]?$/.test(number))p.callsign=number;
  if(Number.isFinite(f.depEst)&&Number.isFinite(f.arrEst)&&f.arrEst>f.depEst&&f.arrEst-f.depEst<=86400000){const d=new Date(f.depEst),mins=Math.round((f.arrEst-f.depEst)/60000),pad=x=>String(x).padStart(2,'0'),months=['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];p.date=pad(d.getUTCDate())+months[d.getUTCMonth()]+String(d.getUTCFullYear()).slice(-2);p.deph=pad(d.getUTCHours());p.depm=pad(d.getUTCMinutes());p.steh=String(Math.floor(mins/60));p.stem=pad(mins%60);p.units='KGS';p.find_sidstar='1';}
  return 'https://dispatch.simbrief.com/options/custom?' + new URLSearchParams(p).toString();
}
// ---------------- Planning équipage : générateur de vols ----------------
// Le pilote choisit l'avion de la compagnie (A320 F-HLAT ou 777 F-HLAU) et court, moyen ou long-courrier :
// Max propose des vols au hasard au départ de l'aéroport où se trouve l'avion (règle du hangar).
S.gen = { cat: null, from: null, seed: 0, res: null, flight: null, msg: '', busy: false, mode: 'vol', day: null, dayRes: null };
const GEN_CAT = { court: ['Court-courrier', 'moins de 1 500 km'], moyen: ['Moyen-courrier', '1 500 à 4 000 km'], long: ['Long-courrier', 'plus de 4 000 km'] };
const GEN_CATS = { A319: ['court', 'moyen'], A320: ['court', 'moyen'], A321: ['court', 'moyen'], B738: ['court', 'moyen'], B38M: ['court', 'moyen'], B77W: ['moyen', 'long'], A359: ['long', 'moyen'] };
async function loadPlanning(refresh,openDirection=false) {
  closeServicePreview();clearSupportDirection();S.supportIssue=null;S.supportUi=null;S.serviceMessage='';S.serviceAccess=null;S.gen.sheetOwn=false;S.rotationToday=null;S.rotationRead=null;S.rotationRest=null;S.rotationWeather=null;S.rotationReconsider=null;S.manualWeather=null;S.flexStatus=null;renderPilotService();
  try { S.serviceAccess=await afv.pilotAccess(); } catch (_) { /* accès non confirmé */ }
  const serviceWho=S.serviceAccess?.status==='active'?S.serviceAccess.matricule:null;
  try { const g=await afv.genGet(); S.gen.flight=g.flight;S.gen.day=g.day;S.gen.sheetOwn=g.ownConfirmed===true;S.gen.known=true;S.gen.airports=g.airports;S.gen.hub=g.hub;S.gen.hubName=g.hubName; } catch (_) { S.gen.sheetOwn=false; }
  try { S.plan2.data=await afv.getPlanning(!!refresh,openDirection===true&&S.serviceAccess?.status==='active'&&S.serviceAccess?.admin===true); } catch (_) { S.plan2.data=null; }
  if (!S.plan2.company.length) await loadCompanyFleet();
  if (!S.hg.fleet || !S.hg.fleet.length || Date.now()-(S.hg.homeReadAt||0)>120000 || S.hg.error) await loadHangar(true);
  await loadBookings(!!refresh);
  try {const access=await afv.pilotAccess();if(!serviceWho||access?.status!=='active'||access.matricule!==serviceWho){S.serviceAccess=null;S.gen.sheetOwn=false;S.plan2.data=null;}else S.serviceAccess=access;}catch(_){S.serviceAccess=null;S.gen.sheetOwn=false;S.plan2.data=null;}
  if(window.PilotService?.manualMode(serviceModel()?.mode))await refreshManualWeather(serviceModel());
  renderPlanning();
  const direction=$('serviceDirection'),admin=S.serviceAccess?.status==='active'&&S.serviceAccess.admin===true&&S.plan2.data?.admin===true;setSupportDirection(admin);window.AssignmentsUI?.setDirectionAccess(admin);window.AutoProgrammeUI?.setDirectionAccess(admin);window.CrewRosterUI?.setAccess(S.serviceAccess?.status==='active'&&S.plan2.data?.service?.source?.autoEnabled===true,admin,S.serviceAccess?.matricule);if(direction){direction.hidden=!admin;if(!direction.hidden&&direction.open)renderFlightAdmin();}
  if($('serviceLegacy')?.open){if(refresh)S.gen.seed++;if(!S.gen.res&&!S.gen.dayRes||refresh)await genLoad();}
  if(!S.rotationBusy)void refreshServiceRotation();
}
const genPlane = () => companyPlane(S.plan2.myReg) || (S.plan2.company || [])[0] || null;
const genFromOf = (p) => { const h = p && hangarState(p.reg); return S.gen.from || (h && h.location) || 'LFPG'; };
// Discord : la rotation du jour de chaque avion de la compagnie, refaite par le tracker
let fleetSent = '';
function sendFleet() {
  const list = (S.hg?.fleet || []).filter(x => x.active === true && Object.hasOwn(GEN_CATS,x.type) && /^[A-Z0-9]{3,4}$/.test(x.location||'')).map((x) => ({reg:x.reg,seed:S.gen.seed||0})); // même graine que Planning équipage : mêmes rotations
  const k = JSON.stringify(list); if (!list.length || k === fleetSent) return;
  fleetSent = k; afv.genFleet(list).catch(() => { fleetSent = ''; });
}
async function genLoad() {
  if (!$('serviceLegacy')?.open||!serviceModel()?.authorized||!window.PilotService?.manualMode(serviceModel()?.mode)) return; // aucune suggestion en mode automatique ou inconnu
  const p = genPlane(); if (!p) { renderPlanning(); return; }
  if (!S.plan2.myReg) S.plan2.myReg = p.reg;
  const cats = GEN_CATS[p.type] || ['court', 'moyen'];
  if (!cats.includes(S.gen.cat)) S.gen.cat = cats[0];
  sendFleet(); // Discord : rotation du jour de chaque avion
  const o = { type: p.type, cat: S.gen.cat, from: genFromOf(p), seed: S.gen.seed };
  try {
    if (S.gen.mode === 'jour') S.gen.dayRes = await afv.genDay(o);
    else S.gen.res = await afv.genFlights(o);
  } catch (e) { S.gen[S.gen.mode === 'jour' ? 'dayRes' : 'res'] = { ok: false, error: 'Impossible de générer les vols.' }; }
  renderPlanning();
}
// Test.22 : une rotation passée reste enregistrée ; aucune libération, réservation ou génération automatique au changement de jour.
const apName = (icao) => { const a = (S.gen.airports || {})[icao]; return a ? a.city || a.name : ''; };
function planningAircraftState(h,b,hg,book,now) {
  const fresh=(at,ttl)=>Number.isFinite(at)&&now>=at&&now-at<=ttl;
  const fleetFresh=!hg.error&&fresh(hg.homeReadAt,180000);
  const bookingFresh=!book.error&&fresh(book.confirmedAt,120000);
  const other=(hg.bookings||[]).find(x=>h&&x.reg===h.reg&&x.until>now);
  const busy=[b,other].filter(x=>x&&x.until>now);
  if(busy.some(x=>x.maint)) return {rank:3,kind:'busy',label:'Maintenance enregistrée'};
  if(busy.some(x=>!x.mine)) return {rank:3,kind:'busy',label:'Réservation enregistrée'};
  const due=h&&(h.pending_hard===true||Number.isFinite(+h.pending_maint)&&+h.pending_maint>0||Number.isFinite(+h.since_check)&&+h.since_check>=9000);
  if(h&&(h.active===false||h.condition!=null&&h.condition!==''&&Number.isFinite(+h.condition)&&+h.condition<60||due))
    return {rank:3,kind:'busy',label:(fleetFresh?'':'Dernier état · ')+(h.active===false?'Retiré de la flotte':due?'Maintenance requise':'Cloué au sol')};
  if(busy.length&&bookingFresh) return {rank:1,kind:'mine',label:'Réservé pour toi'};
  const complete=h&&h.condition!=null&&h.condition!==''&&Number.isFinite(+h.condition)&&h.since_check!=null&&h.since_check!==''&&Number.isFinite(+h.since_check)&&h.pending_maint!=null&&h.pending_maint!==''&&Number.isFinite(+h.pending_maint)&&typeof h.pending_hard==='boolean';
  if(!busy.length&&fleetFresh&&bookingFresh&&hg.bookingsKnown===true&&complete&&h.active===true&&/^[A-Z0-9]{3,4}$/.test(h.location||'')&&+h.condition>=60&&+h.since_check<9000&&+h.pending_maint===0&&!h.pending_hard)
    return {rank:0,kind:'available',label:'Disponible · état enregistré'};
  return {rank:2,kind:'unknown',label:'État non confirmé'};
}
// ---------------- feuille de service personnelle (lecture seule jusqu'au clic Réserver) ----------------
function serviceModel() {
  return window.PilotService?.build({now:Date.now(),access:S.serviceAccess,ownConfirmed:S.gen?.sheetOwn===true,flight:S.gen?.flight,day:S.gen?.day,plan:S.gen?.sheetOwn===true?S.plan:null,manualPlan:S.serviceManualOwner===S.serviceAccess?.matricule?S.serviceManual:null,
    program:S.plan2?.data?.service||null,hg:S.hg,book:S.plan2?.book,selectedReg:S.serviceReg||S.plan2?.myReg,reports:S.reports,pilotName:S.store?.settings?.pilot,presentation:S.servicePresentation??45});
}
// Forecasts are read without consent; each departure requires its own explicit click.
function flexToday(data,now=Date.now()){const d=new Date(now).toISOString().slice(0,10);return data?.day===d&&data.active===true&&Array.isArray(data.days)?data.days.find(x=>x.day===d&&x.active===true&&/^[A-Z0-9]{4}$/.test(x.base||''))||null:null;}
function restMessage(r){
 if(r?.status==='review')return 'Arrivée précédente non confirmée. Aucun nouveau service avant vérification.';
 if(r?.status==='rest'&&r.rest?.ready_at)return 'Repos obligatoire (simulation) jusqu’au '+serviceTime(Date.parse(r.rest.ready_at))+'.';
 if(r?.status==='empty')return 'Disponible 24 h · aucun service compatible pour le moment.';
 if(r?.status==='busy')return 'Disponible 24 h · réservation en cours, aucun nouveau service.';
 if(r?.status==='not-generated')return 'Disponible 24 h · programme officiel du jour pas encore généré.';
 if(r?.status==='ready'||r?.status==='existing')return 'Disponible 24 h · planning prévisionnel calculé.';
 return 'Disponible 24 h · service en cours de vérification.';
}
// Read-only weather assessment before the forecast rotation becomes a proposal.
// The program, pilot qualification, position and booking remain server-authoritative.
// A poor/unknown TAF does not cancel or alter any confirmed assignment.
function serviceWeatherPreset(who=S.serviceAccess?.matricule){
 try{const p=who&&localStorage.getItem('lat.weatherComfort.'+who);if(Object.hasOwn(window.ServiceWeather.presets,p))return p;}catch(_){}return 'standard';
}
async function assessServiceWeather(flights,preset){
 const req=window.ServiceWeather.requests(flights);
 let data=[];try{if(req.length)data=await afv.planningArrivalWeather(req,preset);}catch(_){}
 return window.ServiceWeather.index(data,req,preset,Date.now());
}
function weatherFit(f,state,now=Date.now()){
 return window.ServiceWeather.fit(f,state?.results,now,serviceWeatherPreset());
}
function weatherLabel(w){
 return w.status==='good'?'Favorable (prévision)':w.status==='difficult'?'Conditions difficiles':'Météo non vérifiée';
}
function weatherReason(w){
 const reasons=(Array.isArray(w?.reasons)?w.reasons:[]).filter(x=>typeof x==='string').slice(0,6);
 return reasons.join(' · ')||'Vérification indisponible.';
}
function serviceWeatherInfo(f,state){
 const w=weatherFit(f,state),label=weatherLabel(w);
 const obs=w.observed?.status==='difficult'?' · METAR actuel difficile (distinct de la prévision d’arrivée)': '';
 const figures=w.status==='good'&&Number.isFinite(w.visibilityM)&&Number.isFinite(w.ceilingFt)?' · visibilité '+(w.visibilityM>=10000?'≥ 10 km':(w.visibilityM/1000).toFixed(1)+' km')+' · '+(w.ceilingFt>=100000?'pas de plafond bas prévu':'plafond '+w.ceilingFt+' ft'):'';
 return label+(w.status==='good'?figures+obs:' · '+weatherReason(w))+ ' · arrivée '+serviceTime(f.arrEst);
}
function serviceWeatherControls(m){
 if(!m.authorized||m.current&&m.current.kind==='manual'||!window.ServiceWeather)return '';
 const val=serviceWeatherPreset(m.matricule);
 return '<div class="row wrap service-weather-control"><label class="field">Météo de confort simulée à l’arrivée<select id="serviceWeatherPreset" aria-label="Seuil de confort simulé"'+(S.rotationBusy||S.serviceBusy?' disabled':'')+'>'+Object.entries(window.ServiceWeather.presets).map(([v,label])=>'<option value="'+esc(v)+'"'+(v===val?' selected':'')+'>'+esc(label)+'</option>').join('')+'</select></label><small class="muted">NOAA AWC · TAF à l’heure estimée d’arrivée ±30 min et METAR récent. Prévision indicative, pas une garantie d’atterrissage ni des minima IFR. À recontrôler au départ. Les vols confirmés ne sont jamais annulés par la météo.</small></div>';
}
async function refreshManualWeather(m){
 if(!m?.authorized||!window.PilotService?.manualMode(m.mode)||!m.selected)return;
 const who=m.matricule,preset=serviceWeatherPreset(who),reg=m.selected.reg;
 const scope=JSON.stringify([who,reg,preset,m.available.map(window.ServiceWeather.id)]);
 if(S.manualWeather?.scope===scope&&Date.now()-S.manualWeather.checkedAt<60000)return;
 const flights=m.available.slice(0,20);
 S.manualWeather={scope,pending:true,who,reg,preset,checkedAt:Date.now(),results:{}};
 const results=await assessServiceWeather(flights,preset);
 const current=serviceModel();
 if(S.manualWeather?.scope===scope&&current?.matricule===who&&current?.selected?.reg===reg&&serviceWeatherPreset(who)===preset)
   S.manualWeather={scope,who,reg,preset,checkedAt:Date.now(),results};
}
async function requireCurrentWeather(f,who,preset){
 if(!f||serviceWeatherPreset(who)!==preset)return false;
 const results=await assessServiceWeather([f],preset);
 const w=window.ServiceWeather.fit(f,results,Date.now(),preset);
 if(S.serviceAccess?.matricule!==who||serviceWeatherPreset(who)!==preset||S.flight||S.freeFlight)return false;
 if(w.status==='good')return true;
 const k=window.ServiceWeather.key(f);
 if(S.rotationWeather?.who===who){S.rotationWeather.results={...S.rotationWeather.results,[k]:w};S.rotationWeather.excluded=[{f,w}];}
 if(S.rotationToday?.who===who&&window.ServiceWeather.id(S.rotationToday.rows?.[0])===window.ServiceWeather.id(f))S.rotationToday={...S.rotationToday,status:'weather_blocked',rows:[],candidate:null};
 if(S.rotationReconsider?.who===who&&window.ServiceWeather.id(S.rotationReconsider)===window.ServiceWeather.id(f))S.rotationReconsider=null;
 if(S.manualWeather?.who===who)S.manualWeather.results={...S.manualWeather.results,[k]:w};
 S.serviceMessage='Météo à l’arrivée recontrôlée : '+weatherLabel(w)+' · '+weatherReason(w)+'. Aucun nouveau vol confirmé.';
 return false;
}
async function refreshServiceRotation(){
 const who=S.serviceAccess?.matricule,m=serviceModel();
 if(!who||!m?.authorized||m.mode!=='auto_official'||S.rotationBusy||S.flight||S.serviceBusy||S.freeFlight||S.freeBusy)return;
 S.rotationBusy=true;let result=null;S.rotationRead={who,state:'checking'};S.rotationReconsider=null;S.rotationOptions=null;S.rotationWeather=null;S.rotationToday=null;renderPilotService();
 try{
  const a=await afv.pilotAccess();if(a?.status!=='active'||a.matricule!==who){S.rotationRead={who,state:'access'};return;}
  const flexRead=await afv.assignmentRequest('flex-read',{}),f=flexRead?.ok?flexToday(flexRead.data):null;
  if(S.serviceAccess?.matricule!==who||S.freeFlight||S.flight)return;
  S.rotationRest=flexRead?.ok&&flexRead.data?.rest?{who,...flexRead.data.rest}:null;S.flexStatus=f?{who,base:f.base,status:'checking',rest:flexRead.data.rest}:null;
  if(f&&!(S.gen.flight&&!S.gen.flight.doneAt)){
   const prep=await afv.assignmentRequest('flex-prepare',{}),verified=await afv.pilotAccess();
   if(verified?.status!=='active'||verified.matricule!==who||S.serviceAccess?.matricule!==who||S.freeFlight||S.flight)return;
   S.flexStatus={who,base:f.base,...(prep?.ok?prep.data:{status:'checking',rest:flexRead.data.rest})};
   if(prep?.ok&&['ready','existing'].includes(prep.data?.status)){if(prep.data.status==='ready')S.plan2.data=await afv.getPlanning(true,false);}
   else {S.rotationToday=null;S.rotationRead={who,state:prep?.ok?'flex':/Module d’affectation non installé/.test(prep?.error||'')?'missing':'unavailable'};return;}
  }
  const r=await afv.assignmentRequest('rotation-today',{}),b=await afv.pilotAccess();
  if(b?.status!=='active'||b.matricule!==who||S.serviceAccess?.matricule!==who||S.freeFlight||S.flight)return;
  result=r?.ok?window.ServiceRotation.parse(r.data,Date.now()):null;
  S.rotationRead={who,state:result?'confirmed':r?.ok?'invalid':/Module d’affectation non installé/.test(r?.error||'')?'missing':'unavailable'};
  const rest=S.rotationRest?.who===who?S.rotationRest:null;
  if(result?.status==='ready'&&result.candidate&&(rest?.status==='review'||(Number.isFinite(Date.parse(rest?.ready_at))&&Date.parse(result.candidate.expected?.occupied_from)<Date.parse(rest.ready_at))))result={...result,status:'review',rows:[],candidate:null};
  const preset=serviceWeatherPreset(who);
  if(result?.status==='ready'&&result.candidate&&!m.assignments?.some(f=>!f.reportAt&&f.arrEst>Date.now())&&!(S.gen.flight&&!S.gen.flight.doneAt)){
   // Read only the existing compatible official option RPC. Never synthesize a replacement.
   let optionsRead=null;try{optionsRead=await afv.assignmentRequest('rotation-options',{});}catch(_){}const accessAgain=await afv.pilotAccess();
   if(accessAgain?.status!=='active'||accessAgain.matricule!==who||S.serviceAccess?.matricule!==who||S.flight||S.freeFlight||serviceWeatherPreset(who)!==preset)return;
   const alternatives=optionsRead?.ok?window.ServiceRotation.parseOptions(optionsRead.data,Date.now()):[];
   const candidates=window.ServiceWeather.options(result,alternatives);
   const results=await assessServiceWeather(candidates.flatMap(c=>c.rows),preset);
   const accessFinal=await afv.pilotAccess();
   if(accessFinal?.status!=='active'||accessFinal.matricule!==who||S.serviceAccess?.matricule!==who||S.flight||S.freeFlight||serviceWeatherPreset(who)!==preset)return;
   // The highest-ranked eligible favourable departure wins; later sectors remain forecasts.
   const selected=window.ServiceWeather.choose(candidates,results,Date.now(),preset);
   S.rotationWeather={who,preset,results,excluded:selected.excluded,optionUnavailable:!optionsRead?.ok,checkedAt:Date.now()};
   result=selected.chosen||{...result,status:'weather_blocked',rows:[],candidate:null};
  }else if(result?.rows?.length){
   // Already-confirmed assignments are displayed unchanged; future rows are indicative only.
   const results=await assessServiceWeather(result.rows,preset);
   if(S.serviceAccess?.matricule!==who||S.flight||S.freeFlight||serviceWeatherPreset(who)!==preset)return;
   S.rotationWeather={who,preset,results,excluded:[],checkedAt:Date.now()};
  }
  S.rotationToday=result?{...result,who}:null;
  if(result?.status==='empty'&&!m.assignments?.length){
   const review=await afv.assignmentRequest('rotation-reconsider-preview',{}),accessAgain=await afv.pilotAccess();
   if(accessAgain?.status!=='active'||accessAgain.matricule!==who||S.serviceAccess?.matricule!==who||S.flight||S.freeFlight)return;
   const offer=review?.ok?window.ServiceRotation.parseReconsider(review.data,Date.now()):null;
   if(offer){const results=await assessServiceWeather([offer],preset);
     if(S.serviceAccess?.matricule!==who||S.flight||S.freeFlight||serviceWeatherPreset(who)!==preset)return;
     S.rotationWeather={who,preset,results,excluded:[],checkedAt:Date.now()};
     if(weatherFit(offer,S.rotationWeather).status==='good')S.rotationReconsider={...offer,who};
     else {S.rotationWeather.excluded=[{f:offer,w:weatherFit(offer,S.rotationWeather)}];S.rotationToday={...result,who,status:'weather_blocked',rows:[],candidate:null};}
   }
  }
  // No claim, booking or selection occurs when planning is refreshed.

 }catch(_){if(S.serviceAccess?.matricule===who){S.rotationToday=null;S.rotationRead={who,state:'unavailable'};}}
 finally{S.rotationBusy=false;if(S.serviceAccess?.matricule===who)renderPilotService();}
}
function rotationPanel(m){
 if(m.mode!=='auto_official'||!window.ServiceRotation)return '';
 const r=S.rotationToday?.who===m.matricule?S.rotationToday:null;
 const all=window.ServiceRotation.combine(m,r,Date.now()),e=esc,weather=S.rotationWeather?.who===m.matricule?S.rotationWeather:null;
 const count=all.length,block=all.reduce((a,f)=>a+(Number(f.blockMin)||0),0),expired=all.some(f=>f.status==='expired'),read=S.rotationRead?.who===m.matricule?S.rotationRead.state:null;
 let html='<section class="service-rotation"><div class="row between wrap"><div><h3>Ma rotation complète</h3><span class="muted small">'+(count?count+' secteur(s) · bloc prévu '+e(serviceMins(block)):'Aucun secteur compatible confirmé')+'</span></div>';
 html+='<div class="row wrap">'+(count?'<button type="button" class="btn ghost small" data-service-duty'+(S.serviceBusy?' disabled':'')+'>Feuille de service PDF</button>':'')+'<button type="button" class="btn ghost small" data-service-rotation-refresh'+(S.rotationBusy||S.serviceBusy||S.flight||S.freeFlight||S.freeBusy?' disabled':'')+' >Recalculer mon planning</button></div></div>';
 const flex=S.flexStatus?.who===m.matricule?S.flexStatus:null;
 if(flex)html+='<p class="crew-calendar-status"><b>'+e(restMessage(flex))+'</b> · disponibilité 24 h ≠ service continu.</p>';
 if(r?.slotEnd)html+='<p class="muted small">Fin du créneau : '+e(serviceTime(r.slotEnd))+'</p>';
 if(S.rotationBusy)html+='<p class="muted small" role="status">Calcul du service et contrôle météo d’arrivée avant proposition…</p>';
 else if(S.flight)html+='<p class="muted small" role="status">Recalcul suspendu pendant le suivi du vol.</p>';
 else if(S.freeFlight||S.freeBusy)html+='<p class="muted small" role="status">Recalcul suspendu en mode Vol libre. Reviens au planning équipage depuis Suivi ACARS.</p>';
 else if(S.serviceBusy)html+='<p class="muted small" role="status">Une opération de préparation est en cours.</p>';
 else if(r?.status==='weather_blocked')html+='<p class="crew-calendar-status"><b>Aucun départ compatible avec météo d’arrivée favorable vérifiée.</b> Recalcule plus tard ; aucune destination inventée ni aucune réservation.</p>';
 if(weather?.excluded?.length)html+='<div class="service-empty"><h4>Départs écartés par la météo</h4>'+weather.excluded.map(({f,w})=>'<div class="crew-leg"><div><strong>'+e(f.number+' · '+f.from+' → '+f.to)+'</strong> <small class="muted">'+e('· Arrivée prévue '+serviceTime(f.arrEst))+'</small></div><div class="small">'+e(weatherLabel(w)+' · '+weatherReason(w))+'</div></div>').join('')+(weather.optionUnavailable?'<p class="muted small">Le serveur ne fournit pas d’autre option compatible vérifiée.</p>':'')+'</div>';
 if(all.length){html+='<div class="service-rotation-rows">'+all.map((f,i)=>'<div class="service-rotation-row"><b>'+String(i+1).padStart(2,'0')+'</b><div><strong>'+e(f.number+' · '+f.from+' → '+f.to)+'</strong><small>'+e(f.reg+' · '+f.type+(f.supplementary?' · supplément possible':''))+'</small></div><div><strong>'+e(serviceTime(f.depEst)+' – '+serviceTime(f.arrEst))+'</strong><small>'+e(serviceMins(f.blockMin))+(f.status==='forecast'?' · '+e(serviceWeatherInfo(f,weather)):'')+'</small></div><span class="service-rotation-status '+e(f.status)+'">'+(f.status==='completed'?'Effectué':f.status==='assigned'?'Affecté':f.status==='expired'?'Échue · statut à vérifier':'Prévisionnel')+'</span></div>').join('')+'</div>';}
 if(expired)html+='<p class="muted small"><b>Affectation échue sans arrivée confirmée.</b> Le suivi peut être arrêté, mais le secteur officiel reste à vérifier par la Direction. Aucun trajet ni position de l’avion n’est déduit automatiquement.</p>';
 if(!S.rotationBusy&&!S.flight&&!S.freeFlight&&!S.freeBusy&&!S.serviceBusy){
  if(!r&&read==='missing')html+='<p class="muted small">Le serveur indique que le module de calcul n’est pas installé. Les affectations existantes restent visibles.</p>';
  else if(!r&&read==='invalid')html+='<p class="muted small">Réponse du serveur non exploitable. Actualise ma journée ; aucune nouvelle affectation n’est supposée.</p>';
  else if(!r&&['unavailable','access'].includes(read))html+='<p class="muted small">Projection non confirmée (accès ou serveur indisponible). Actualise ma journée ; les affectations existantes restent visibles.</p>';
  else if(!r&&!flex)html+='<p class="muted small">Projection non confirmée. Recalcule mon planning ou actualise ma journée.</p>';
  else if(r?.status==='review')html+='<p class="muted small">Le serveur demande de vérifier la position, l’arrivée ou les conditions avant de poursuivre.</p>';
   if(S.rotationRest?.who===m.matricule&&S.rotationRest?.reason==='ARRIVEE_NON_CONFIRMEE')html+='<p class="crew-calendar-status" data-error="true">Service précédent : arrivée non confirmée. La Direction doit régulariser le vol interrompu avant de poursuivre.</p>';
   if(r?.status==='not-generated')html+='<p class="crew-calendar-status" data-error="true">Le programme officiel du jour n’est pas encore généré.</p>';
   else if(r?.status==='empty'&&!all.length&&m.available?.length===0)html+='<p class="muted small">Aucun secteur compatible confirmé dans le programme / créneau actuel. La Direction peut vérifier la flotte et relancer un programme vide depuis Compagnie → Hangar.</p>';

  else if(!all.length&&!flex)html+='<p class="muted small">Aucun vol supplémentaire compatible avec ton créneau et la flotte.</p>';
 }
 const reconsider=S.rotationReconsider?.who===m.matricule&&r?.status==='empty'&&S.rotationReconsider.expected?.date===new Date().toISOString().slice(0,10)?S.rotationReconsider:null;
 if(!all.length&&reconsider)html+='<div class="crew-leg"><strong>Vol précédemment refusé · '+e(reconsider.number+' · '+reconsider.from+' → '+reconsider.to)+'</strong><span>'+e(reconsider.reg+' · '+reconsider.type+' · '+serviceTime(reconsider.depEst))+'</span><small>Ce départ peut être reproposé. Ton refus précédent reste dans l’historique ; aucun avion ne sera réservé.</small><button type="button" class="btn red small" data-service-reconsider'+(S.rotationBusy||S.serviceBusy||S.flight||S.freeFlight?' disabled':'')+'>Reproposer ce vol</button></div>';
 if(window.ServiceRotation.mayConfirm({explicit:true,rotation:r,flight:S.flight,localPending:S.gen.flight&&!S.gen.flight.doneAt,model:m,now:Date.now()})&&weatherFit(r.rows[0],weather).status==='good')html+='<div class="row wrap"><button type="button" class="btn red" data-service-rotation-select'+(S.rotationBusy||S.serviceBusy||S.freeFlight?' disabled':'')+'>Préparer mon prochain vol · '+e(r.rows[0].number)+'</button><small class="muted">Le Tracker a retenu ce vol après contrôle météo d’arrivée favorable. Préparation et réservation après confirmation seulement.</small></div>';
 html+='<p class="muted small">La compagnie calcule toute ta rotation. Aucun secteur n’est affecté ni réservé tant que tu ne prépares pas ton prochain vol. La météo des suivants est indicative ; ils sont recalculés et recontrôlés après chaque arrivée réelle. Le vol libre reste possible si les affectations et conditions le permettent.</p></section>';
 return html;
}
if(typeof afv.on==='function'){
window.addEventListener('lat:flex-changed',ev=>{const who=ev.detail?.matricule,today=new Date().toISOString().slice(0,10);if(!who||who!==S.serviceAccess?.matricule||!ev.detail?.days?.includes(today))return;S.flexStatus=null;S.rotationToday=null;void loadPlanning(true,false);});
setInterval(()=>{if($('tab-planning')?.classList?.contains('on'))void refreshServiceRotation();},60000);
afv.on('hangar:completion',x=>{if(x?.status==='done'&&$('tab-planning')?.classList?.contains('on'))void refreshServiceRotation();});
}
const serviceTime=t=>{if(!Number.isFinite(t)||t<=0||!Number.isFinite(new Date(t).getTime()))return 'Non renseigné';const iso=new Date(t).toISOString();return iso.slice(8,10)+'/'+iso.slice(5,7)+' · '+iso.slice(11,16)+'Z';};
const serviceMins=n=>Number.isFinite(n)&&n>=0?Math.floor(Math.round(n)/60)+' h '+String(Math.round(n)%60).padStart(2,'0'):'Non renseignée';
function canLaunchServiceSim(m=serviceModel()){
  const c=m?.current,f=S.gen?.flight;
  return !!(m?.authorized&&c?.booking==='confirmed'&&S.gen?.sheetOwn===true&&f&&!f.doneAt&&sameServiceExpected(c,f)&&S.plan&&!S.plan.demo&&!S.plan.latDispatch&&samePlan(S.plan,f)&&exactServicePlan(S.plan,f)&&!S.flight&&!S.freeFlight);
}
function preparedPreflightKey(m=serviceModel()){
  if(!canLaunchServiceSim(m))return '';
  return JSON.stringify([m.matricule,serviceExpected(S.gen.flight),S.plan.generatedAt]);
}
async function refreshPreparedPreflight(m=serviceModel(),force=false){
  const key=preparedPreflightKey(m);
  if(!key||typeof afv.servicePreflight!=='function'||S.servicePreflightState?.pending||(!force&&S.servicePreflightState?.key===key))return;
  S.servicePreflightState={key,pending:true};renderPilotService();
  let r;try{r=await afv.servicePreflight();}catch(_){r={error:'Contrôle local indisponible.'};}
  if(preparedPreflightKey()!==key){S.servicePreflightState=null;return;}
  S.servicePreflightState={key,pending:false,result:r};renderPilotService();
}
function renderPreparedPreflight(m){
  const key=preparedPreflightKey(m);if(!key||typeof afv.servicePreflight!=='function')return '';
  const state=S.servicePreflightState?.key===key?S.servicePreflightState:null;
  if(!state)queueMicrotask(()=>{if(preparedPreflightKey()===key)void refreshPreparedPreflight(m);});
  const result=state?.result,label=x=>x?.status==='installed'?'✓ Détecté':x?.status==='missing'?'⚠ Non détecté':'? Non vérifié';
  const item=(name,x)=>'<div class="crew-leg"><strong>'+esc(name+' · '+label(x))+'</strong><div class="muted small">'+esc(x?.detail||'Vérification en attente.')+'</div></div>';
  return '<div class="service-empty"><h3>Contrôle avant départ</h3>'+item('Avion',result?.aircraft)+item('Livrée officielle',result?.livery)+(result?.error?'<p class="muted small">'+esc(result.error)+'</p>':'')+'<p class="muted small">Lecture locale seulement. Ne confirme pas l’avion chargé dans MSFS. Rien n’est installé ni modifié.</p><button class="btn ghost small" type="button" data-service-preflight'+(state?.pending?' disabled':'')+'>'+(state?.pending?'Contrôle en cours…':'Vérifier mes packages')+'</button></div>';
}
async function launchPreparedServiceSim(m=serviceModel()){
  if(!canLaunchServiceSim(m)||S.serviceSimLaunchBusy||S.serviceBusy||typeof afv.launchServiceSim!=='function')return;
  const who=m.matricule,pf=S.servicePreflightState,supportScope=window.PilotSupport.scope(m);
  if(pf?.key===preparedPreflightKey(m)&&(pf.result?.aircraft?.status==='missing'||pf.result?.livery?.status==='missing')&&!window.confirm('Un package attendu n’a pas été détecté. Lancer quand même Microsoft Flight Simulator 2024 ?'))return;
  S.serviceSimLaunchBusy=true;S.serviceMessage='Vérification du secteur et du simulateur…';renderPilotService();
  try{
    const r=await afv.launchServiceSim();
    if(S.serviceAccess?.matricule!==who)return;
    if(!r?.ok&&!r?.already&&!r?.inProgress)markSupportIssue('MSFS_LAUNCH_FAILED',supportScope);else if(S.supportIssue?.key===supportScope?.key&&S.supportIssue?.code==='MSFS_LAUNCH_FAILED')S.supportIssue=null;
    S.serviceMessage=r?.already?'Microsoft Flight Simulator 2024 est déjà ouvert.':r?.inProgress?'Une demande de lancement est déjà en cours.':r?.ok?'Lancement de Microsoft Flight Simulator 2024 demandé. Choisis ton avion et ton aéroport dans le simulateur. Le suivi ACARS ne démarre pas ici.':r?.error||'Impossible de lancer MSFS 2024.';
  }catch(_){if(S.serviceAccess?.matricule===who){S.serviceMessage='Impossible de lancer MSFS 2024.';markSupportIssue('MSFS_LAUNCH_FAILED',supportScope);}}
  finally{S.serviceSimLaunchBusy=false;if(S.serviceAccess?.matricule===who)renderPilotService();}
}

function supportContext(m=serviceModel()){
 if(!window.PilotSupport||!m?.authorized||S.flight||S.freeFlight)return null;
 const P=window.PilotSupport,scope=P.scope(m);if(!scope)return null;
 const key=preparedPreflightKey(m),pf=key&&S.servicePreflightState?.key===key&&!S.servicePreflightState.pending?S.servicePreflightState.result:null;
 const codes=P.options({m,issue:S.supportIssue,preflight:pf,flex:S.flexStatus?.who===m.matricule?S.flexStatus.status:null,rotation:S.rotationToday?.who===m.matricule?S.rotationToday.status:null,planOk:!!(S.plan&&S.gen?.sheetOwn&&sameServiceExpected(m.current,S.gen.flight)&&samePlan(S.plan,S.gen.flight)&&exactServicePlan(S.plan,S.gen.flight)),simOk:S.simOk});
 return {scope,codes};
}
function markSupportIssue(code,s=window.PilotSupport?.scope(serviceModel())){
 if(!code||!s?.flight||window.PilotSupport.scope(serviceModel())?.key!==s.key)return;
 S.supportIssue={key:s.key,code};
}
function renderPilotSupport(m){
 const c=supportContext(m);if(!c)return '';
 const P=window.PilotSupport,s=c.scope,ui=S.supportUi?.key===s.key?S.supportUi:{};
 // History remains accessible, even after the underlying issue is solved.
 const selected=c.codes.includes(ui.selected)?ui.selected:c.codes[0];
 return '<details class="service-details" id="pilotSupportDetails"'+($('pilotSupportDetails')?.open?' open':'')+'><summary>Assistance pilote · signaler une difficulté</summary><div class="service-empty"><p class="muted small">Rien n’est envoyé automatiquement. La Direction recevra ton identité compagnie, la date, le secteur confirmé s’il existe et un seul diagnostic. Aucun dossier, chemin de fichiers ni position.</p>'+(selected?'<label class="field">Motif à transmettre<select id="supportCode">'+c.codes.map(code=>'<option value="'+code+'"'+(selected===code?' selected':'')+'>'+esc(P.labels[code])+'</option>').join('')+'</select></label><p class="muted small">Secteur : '+esc(s.flight?s.flight+' · '+s.reg:'Planning')+' · '+esc(s.day)+' UTC</p><button class="btn ghost small" type="button" data-support-send="'+selected+'"'+(ui.busy?' disabled':'')+'>Envoyer mon diagnostic à la Direction</button> ':'')+'<button class="btn ghost small" type="button" data-support-own'+(ui.busy?' disabled':'')+'>Voir mes signalements</button><p class="muted small" role="status">'+esc(ui.message||'')+'</p>'+(ui.rows?P.rowsHTML(ui.rows):'')+'</div></details>';
}
async function supportPilotClick(ev){
 if(ev.isTrusted!==true)return;
 const c=supportContext(),send=ev.target.closest('[data-support-send]');if(!c)return;
 const scope=c.scope,ui=S.supportUi?.key===scope.key?S.supportUi:{key:scope.key};
 const payload=send?window.PilotSupport.payload(scope,send.dataset.supportSend):{};
 if(ui.busy||!payload||send&&!c.codes.includes(payload.code))return;
 S.supportUi={...ui,busy:true,message:'Vérification du compte…'};renderPilotService();
 const still=()=>supportContext()?.scope.key===scope.key;
 try{
  const a=await afv.pilotAccess();if(a?.status!=='active'||a.matricule!==scope.who||!still()||send&&!supportContext().codes.includes(payload.code))return;
  const r=await afv.assignmentRequest(send?'support-report':'support-read-own',payload);
  const b=await afv.pilotAccess();if(b?.status!=='active'||b.matricule!==scope.who||!still())return;
  S.supportUi.message=r?.ok?(send?(r.data?.status==='open'&&r.data.code===payload.code&&Number.isSafeInteger(r.data.id)?'Diagnostic transmis à la Direction.':'Transmission non confirmée.'):'Signalements actualisés.'):'Assistance indisponible ou transmission non confirmée. Réessaie après actualisation.';
  if(!send&&r?.ok&&Array.isArray(r.data?.rows))S.supportUi.rows=r.data.rows;
 }catch(_){if(still())S.supportUi.message='Assistance indisponible. Transmission non confirmée.';}
 finally{if(S.supportUi?.key===scope.key){S.supportUi.busy=false;if(still())renderPilotService();}}
}
let supportDirectionWho='',supportDirectionRows=[],supportDirectionBusy=false,supportDirectionEpoch=0,cancelDirectionBusy=false;
function clearSupportDirection(){
 supportDirectionEpoch++;supportDirectionWho='';supportDirectionRows=[];supportDirectionBusy=false;cancelDirectionBusy=false;
 const cancelPanel=$('cancelDirection');if(cancelPanel){cancelPanel.hidden=true;cancelPanel.open=false;$('cancelDirectionRows').innerHTML='';$('cancelDirectionStatus').textContent='Lecture sur demande.';}
 const panel=$('pilotSupportDirection');if(panel){panel.hidden=true;panel.open=false;$('pilotSupportDirectionRows').innerHTML='';$('pilotSupportDirectionStatus').textContent='Lecture sur demande.';}
}
function setSupportDirection(admin){
 if(!admin){clearSupportDirection();return;}
 const who=S.serviceAccess?.matricule;if(!who)return;
 if(supportDirectionWho!==who){clearSupportDirection();supportDirectionWho=who;}
 $('pilotSupportDirection').hidden=false;
 $('cancelDirection').hidden=false;
}
async function supportDirectionClick(ev){
 const panel=$('pilotSupportDirection'),resolve=ev.target.closest('[data-support-resolve]');
 if(ev.isTrusted!==true||!panel||panel.hidden||$('serviceDirection')?.hidden||supportDirectionBusy||!supportDirectionWho||!ev.target.closest('#pilotSupportDirectionLoad,[data-support-resolve]'))return;
 const who=supportDirectionWho,epoch=supportDirectionEpoch,id=resolve?Number(resolve.dataset.supportResolve):null;
 if(resolve&&!supportDirectionRows.some(r=>r.id===id&&r.status==='open'))return;
 const still=()=>supportDirectionEpoch===epoch&&supportDirectionWho===who&&S.serviceAccess?.matricule===who&&S.serviceAccess?.admin===true&&S.plan2.data?.admin===true&&!panel.hidden&&!$('serviceDirection')?.hidden;
 supportDirectionBusy=true;$('pilotSupportDirectionStatus').textContent='Vérification Direction…';
 try{
  const a=await afv.pilotAccess();if(a?.status!=='active'||a.admin!==true||a.matricule!==who||!still())return;
  if(resolve){const r=await afv.assignmentRequest('support-resolve',{id});if(!still())return;if(!r?.ok||r.data!==true){$('pilotSupportDirectionStatus').textContent='Résolution non confirmée. Actualise les signalements.';return;}}
  const r=await afv.assignmentRequest('support-read-direction',{}),b=await afv.pilotAccess();if(b?.status!=='active'||b.admin!==true||b.matricule!==who||!still())return;
  if(!r?.ok||!Array.isArray(r.data?.rows)){supportDirectionRows=[];$('pilotSupportDirectionRows').innerHTML='';$('pilotSupportDirectionStatus').textContent='Assistance Direction indisponible ou module serveur non installé.';return;}
  supportDirectionRows=r.data.rows;$('pilotSupportDirectionRows').innerHTML=window.PilotSupport.rowsHTML(supportDirectionRows,true);$('pilotSupportDirectionStatus').textContent=resolve?'Diagnostic marqué résolu.':'Signalements reçus volontairement.';
 }catch(_){if(still())$('pilotSupportDirectionStatus').textContent='Lecture ou résolution non confirmée.';}
 finally{if(supportDirectionEpoch===epoch)supportDirectionBusy=false;}
}
$('pilotSupportDirection')?.addEventListener('click',supportDirectionClick);
$('cancelDirectionLoad')?.addEventListener('click',async e=>{
 if(e.isTrusted!==true||cancelDirectionBusy||!supportDirectionWho||$('cancelDirection').hidden||$('serviceDirection')?.hidden)return;
 const who=supportDirectionWho,epoch=supportDirectionEpoch;
 const still=()=>supportDirectionEpoch===epoch&&supportDirectionWho===who&&S.serviceAccess?.matricule===who&&S.serviceAccess?.admin===true&&S.plan2.data?.admin===true&&!$('cancelDirection').hidden&&!$('serviceDirection')?.hidden;
 cancelDirectionBusy=true;$('cancelDirectionRows').innerHTML='';$('cancelDirectionStatus').textContent='Vérification Direction…';
 try{const a=await afv.pilotAccess();if(a?.status!=='active'||a.admin!==true||a.matricule!==who||!still())return;
 const r=await afv.directionCancellations(),b=await afv.pilotAccess();if(b?.status!=='active'||b.admin!==true||b.matricule!==who||!still())return;
 $('cancelDirectionRows').innerHTML=r?.ok?cancellationRows(r.rows,true):'';
 $('cancelDirectionStatus').textContent=r?.ok?'Déclarations reçues (30 derniers jours).':'Annulations Direction indisponibles ou module serveur non installé.';
 }catch(_){if(still())$('cancelDirectionStatus').textContent='Lecture non confirmée.';}
 finally{if(supportDirectionEpoch===epoch)cancelDirectionBusy=false;}
});

function renderPilotService(){
  const box=$('pilotService'),m=serviceModel();if(!box||!m)return;
  const manual=window.PilotService.manualMode(m.mode),legacy=$('serviceLegacy'),avail=$('serviceAvailability');if(legacy){legacy.hidden=!m.authorized||(!manual&&!(S.gen?.sheetOwn===true&&S.gen.flight&&!S.gen.flight.doneAt));legacy.dataset.generation=manual?'enabled':'disabled';if(legacy.hidden)legacy.open=false;}if(avail){avail.hidden=!m.authorized||m.mode==='non_installé';if(avail.hidden)avail.open=false;}
  const wasOpen=$('serviceAll')?.open===true;
  const e=esc;
  let html='<div class="service-head"><div><div class="service-kicker">LES AILES TRICOLORES · FEUILLE DE SERVICE</div><h2 id="pilotServiceTitle">Ma journée</h2><div class="muted small">'+e(new Date().toLocaleDateString('fr-FR',{weekday:'long',day:'numeric',month:'long',timeZone:'UTC'}))+(m.pilot?' · '+e(m.pilot):'')+(m.matricule?' · '+e(m.matricule):'')+'</div></div><span class="service-tag">'+(m.authorized?'Simulation':'Accès à vérifier')+'</span></div>';
  if(!m.authorized){box.innerHTML=html+'<p class="muted">Identité pilote en cours de vérification. La feuille ne montre pas de données personnelles non confirmées.</p><button type="button" class="btn ghost small" data-service-refresh>Actualiser</button>';return;}
  const status=m.mode==='auto_official'?(m.assignmentKnown?'Programme officiel du jour · affectations personnelles vérifiées':'Programme officiel · affectations à vérifier'):m.mode==='auto_not_generated'?'Programme automatique du jour non généré':m.mode==='inconnu'?'État du programme automatique indisponible · aucune suggestion':m.mode==='non_installé'?'Mode manuel · module automatique non installé':'Mode manuel · programme serveur si confirmé';
  html+=serviceWeatherControls(m);
   html+='<div class="row service-refresh between wrap"><button type="button" class="btn ghost small" data-service-refresh'+(S.serviceBusy?' disabled':'')+'>Actualiser ma journée</button><span class="muted small">'+e(status)+'</span></div>';
  if(m.current){
    const c=m.current,assigned=c.kind==='assignment',local=c.kind==='selection'||assigned&&c.localPrepared,planOk=local&&S.plan&&!S.plan.demo&&samePlan(S.plan,S.gen.flight);
    html+='<div class="service-route"><div><span class="service-kicker">'+e(c.source)+'</span><h3>'+e(c.number?((c.official?'Vol ':c.kind==='manual'?'Dossier ':'Référence locale ')+c.number):'Vol sans numéro renseigné')+'</h3><div class="service-airports"><span><b>'+e(c.from)+'</b><small>'+e(c.fromName)+'</small></span><i aria-hidden="true">→</i><span><b>'+e(c.to)+'</b><small>'+e(c.toName)+'</small></span></div></div><div class="service-plane"><b>'+e(c.type||'Avion non renseigné')+'</b><span>'+e(c.reg||'Immatriculation non renseignée')+'</span><small>'+e(c.booking==='confirmed'?'Réservation avion confirmée':assigned?'Affectation planifiée · réservation non confirmée':local?'Réservation à vérifier':'Aucune réservation déclarée')+'</small></div></div>';
    html+='<div class="service-times"><div><span>Présentation équipage</span><b>'+e(serviceTime(m.presentationAt))+'</b><small>Repère indicatif, non officiel <select id="servicePresentation" aria-label="Repère de présentation">'+[0,30,45,60,90].map(n=>'<option value="'+n+'"'+(m.presentation===n?' selected':'')+'>'+(n?n+' min avant':'Sans estimation')+'</option>').join('')+'</select></small></div><div><span>Départ prévu UTC</span><b>'+e(serviceTime(c.depEst))+'</b><small>'+e(c.official?'Horaire programme serveur':c.kind==='manual'?'Dossier SimBrief':'Estimation de la sélection')+'</small></div><div><span>Arrivée prévue UTC</span><b>'+e(serviceTime(c.arrEst))+'</b><small>Bloc '+e(serviceMins(c.blockMin))+'</small></div></div>';
    html+='<div class="service-next"><div><span>Escale prévue</span><b>'+e(serviceMins(m.turnMinutes))+'</b><small>'+(m.turnMinutes!=null?'Estimation entre les deux vols':'Aucun temps d’escale confirmé')+'</small></div><div><span>Prochain vol de ma rotation</span><b>'+e(m.next?(m.next.number?m.next.number+' · ':'')+m.next.from+' → '+m.next.to:'Non renseigné')+'</b><small>'+e(m.next?m.next.source+' · '+serviceTime(m.next.depEst):'Aucune étape suivante enregistrée')+'</small></div></div>';
    if(assigned){html+='<p class="muted small">Affectation personnelle planifiée · vol non observé. '+e(c.qualified?'Qualification validée.':'Qualification à vérifier.')+(m.localConflict?' Une autre sélection locale est encore active.':(!m.canPrepare&&!c.localPrepared?' Disponibilité ou position à vérifier avant préparation.':''))+'</p>';} 
    if(c.reportAt)html+='<p class="muted small">Rapport personnel enregistré le '+e(serviceTime(c.reportAt))+' · pas une heure d’arrivée vérifiée.</p>';
    if(c.generatedAt)html+='<p class="muted small">Dossier SimBrief généré le '+e(serviceTime(c.generatedAt))+' · fiche de consultation seulement.</p>';
    const prepared=local&&S.gen.flight&&!S.gen.flight.doneAt;
    const dispatchUnavailable=!!S.plan2.dayErr||!S.store?.settings?.simbrief;
    const action=assigned&&!c.localPrepared?'<button type="button" class="btn red" data-service-assigned'+(!m.canPrepare||S.serviceBusy?' disabled':'')+'>Réserver et préparer ce vol</button>':prepared&&!planOk&&(!S.sbWatch||S.plan2.dayErr)?'<a class="btn red" data-daysb href="'+e(planSimbrief(S.gen.flight))+'" target="_blank" rel="noopener">Ouvrir SimBrief</a>':'';
    html+='<div class="service-actions row wrap">'+action+(assigned&&!c.localPrepared&&c.booking!=='confirmed'&&!c.reportAt&&c.depEst>Date.now()?'<button type="button" class="btn ghost" data-service-return-preview'+(S.serviceBusy||S.gen.busy||S.flight?' disabled':'')+'>Revenir au prévisionnel</button>':'')+(assigned&&!c.reportAt&&c.depEst>Date.now()?'<button type="button" class="btn ghost" data-service-cancel'+(S.serviceBusy||S.gen.busy||S.flight?' disabled':'')+'>Annuler ce vol</button>':'')+(prepared&&!planOk&&S.plan2.dayErr?'<button type="button" class="btn ghost" data-dayload>Réessayer l’import</button>':'')+(prepared&&!planOk&&dispatchUnavailable?'<button type="button" class="btn ghost" data-service-dispatch>Utiliser LAT Dispatch</button>':'')+(prepared?'<button type="button" class="btn ghost" data-service-ofp'+(S.serviceBusy||S.flightDossierBusy?' disabled':'')+'>'+(S.plan&&!S.plan.latDispatch&&samePlan(S.plan,S.gen.flight)&&exactServicePlan(S.plan,S.gen.flight)?'Dossier de vol SimBrief PDF':'Importer et afficher mon dossier LAT')+'</button>':'')+(canLaunchServiceSim(m)?'<button type="button" class="btn red" data-service-launchsim'+(S.serviceBusy||S.serviceSimLaunchBusy?' disabled':'')+'>'+(S.serviceSimLaunchBusy?'Lancement…':'Lancer Microsoft Flight Simulator 2024')+'</button>':'')+(planOk?'<span class="muted small">✓ '+(S.plan?.latDispatch?'Dossier LAT Dispatch chargé':'Plan SimBrief chargé')+'</span>':prepared?'<span class="muted small">'+e(S.plan2.dayErr||'Le plan sera chargé automatiquement après Generate Flight.')+'</span>':'')+(!legacy?.hidden?'<button type="button" class="btn ghost" data-service-legacy>Gérer ma sélection</button>':'')+'</div>';
    html+=renderPreparedPreflight(m);
  }else if(m.reviewedAssignments?.length){
    // The following explicit review panel replaces the misleading empty state.
  }else if(m.localUnavailable){
    html+='<div class="service-empty"><h3>Sélection locale à vérifier</h3><p class="muted small">Aucun vol personnel confirmé. La feuille ne reprend pas une sélection d’un autre compte.</p><button class="btn ghost" data-service-import>Consulter mon dossier SimBrief</button></div>';
  }else if(!manual&&m.assignments?.some(f=>!f.reportAt&&f.arrEst<=Date.now())){
    html+='<div class="service-empty"><h3>Affectation échue · statut à vérifier</h3><p class="muted small">Aucun prochain secteur confirmé. L’heure d’arrivée prévue du vol ci-dessous est dépassée, mais aucun rapport de fin n’est associé. Il n’est ni terminé ni annulé automatiquement. Recalcule si le suivi est arrêté ; si le serveur demande une vérification d’arrivée, contacte la Direction.</p></div>';
  }else{
    html+='<div class="service-empty"><h3>'+e(manual?'Aucun vol sélectionné':'Aucun vol affecté confirmé')+'</h3><p class="muted small">'+e(manual?'Choisis un vol du programme de la compagnie ou importe ton dossier SimBrief. Rien n’est réservé automatiquement.':'Le Tracker calcule automatiquement ta rotation et vérifie la météo à l’heure d’arrivée avant de te proposer un départ.')+'</p><button class="btn ghost" data-service-import>Importer mon dossier SimBrief</button></div>';
  }
  if(m.reviewedAssignments?.length){
    html+='<div class="service-empty"><h3>Affectations à revoir</h3><p class="muted small">Ces affectations sont encore enregistrées, mais ne permettent pas de préparer un vol. Elles peuvent bloquer le calcul d’un autre service. Retire seulement celle que tu ne souhaites plus effectuer.</p>'+m.reviewedAssignments.map((f,i)=>'<div class="service-offer"><div><b>'+e(f.number+' · '+f.from+' → '+f.to)+'</b><small>'+e(f.reg+' · '+f.type+' · '+serviceTime(f.depEst)+' – '+serviceTime(f.arrEst))+' · À revoir</small></div><button type="button" class="btn ghost small" data-service-review-cancel="'+i+'"'+(S.serviceBusy||S.gen.busy||S.flight?' disabled':'')+'>Annuler ce vol</button></div>').join('')+'</div>';
  }
  if(manual&&(m.available.length||!m.current||m.current.kind==='manual')){
    const selected=m.selected;
    html+='<div class="service-choices"><div class="row between wrap"><h3>Vols compatibles avec mon avion</h3>'+(m.planes.length?'<label class="field">Appareil<select id="serviceAircraft" aria-label="Appareil de la feuille de service">'+m.planes.map(p=>'<option value="'+e(p.reg)+'"'+(selected?.reg===p.reg?' selected':'')+'>'+e(p.reg+' · '+p.type+' · '+p.location)+'</option>').join('')+'</select></label>':'')+'</div>';
    if(!selected)html+='<p class="muted small">Disponibilité de la flotte non confirmée. Vérifie le hangar ou ouvre la sélection manuelle.</p>';
    else if(!m.programKnown)html+='<p class="muted small">Programme de la compagnie non actualisé ou indisponible. Aucune destination n’est inventée.</p>';
    else if(!m.available.length)html+='<p class="muted small">Aucun départ compatible confirmé pour '+e(selected.type)+' à '+e(selected.location)+'. Tu peux consulter un dossier SimBrief manuel.</p>';
    else {
      const w=S.manualWeather?.who===m.matricule&&S.manualWeather?.reg===selected.reg?S.manualWeather:null;
       const good=m.available.filter(f=>weatherFit(f,w).status==='good');
       const other=m.available.filter(f=>weatherFit(f,w).status!=='good');
       const row=f=>'<div class="service-offer"><div><b>'+e(f.number+' · '+f.from+' → '+f.to)+'</b><small>'+e(serviceTime(f.depEst)+' – '+serviceTime(f.arrEst))+' · '+e(serviceMins(f.blockMin))+' · '+e(serviceWeatherInfo(f,w))+'</small></div><button type="button" class="btn red small" data-service-reserve="'+e(f.key)+'" data-reg="'+e(selected.reg)+'"'+(S.serviceBusy?' disabled':'')+'>Réserver et préparer</button></div>';
       if(w?.pending)html+='<p class="muted small">Vérification des prévisions d’arrivée…</p>';
       else if(!good.length)html+='<p class="muted small">Aucun vol compatible avec météo favorable vérifiée.</p>';
       html+=good.slice(0,3).map(row).join('');
       if(good.length>3)html+='<details id="serviceAll"'+(wasOpen?' open':'')+'><summary>Voir tous les vols compatibles météo ('+good.length+')</summary>'+good.slice(3).map(row).join('')+'</details>';
       if(other.length&&!w?.pending)html+='<details><summary>Vols écartés ou non vérifiés ('+other.length+')</summary>'+other.map(f=>'<div class="crew-leg"><strong>'+e(f.number+' · '+f.from+' → '+f.to)+'</strong><small>'+e(serviceWeatherInfo(f,w))+'</small></div>').join('')+'</details>';
       html+='<p class="muted small">Programme serveur · aucune réservation avant ton clic.</p>';
    }
    html+='</div>';
  }
  html+=rotationPanel(m);
  html+=renderPilotSupport(m);
  if(!m.current&&manual)html+='<p class="muted small">La feuille de service s’affiche automatiquement au choix du vol.</p>';
  if(S.serviceMessage)html+='<p class="service-message" role="status">'+e(S.serviceMessage)+'</p>';
  box.innerHTML=html;
}
window.addEventListener?.('lat:availability-refreshed',ev=>{if(!$('tab-planning')?.classList?.contains('on')||S.serviceAccess?.status!=='active'||!S.plan2?.data?.service)return;S.plan2.data.service.assignment=ev.detail?.service||{status:'unavailable',readAt:0,rows:[],qualifications:[],availability:[]};renderPilotService();});
window.addEventListener?.('lat:service-changed',()=>{if($('tab-planning')?.classList?.contains('on'))void loadPlanning(true,false);});
const serviceExpected=f=>f?Object.fromEntries(['number','reg','from','to','type','depEst','arrEst'].map(k=>[k,f[k]])):null;
const sameServiceExpected=(f,e)=>!!f&&!!e&&['number','reg','from','to','type','depEst','arrEst'].every(k=>f[k]===e[k]);
function servicePreparedKey(f){return JSON.stringify([S.serviceAccess?.matricule,serviceExpected(f)]);}
// The preview is the very HTML used for the saved PDF, rendered inside a sandbox.
// It has no scripts, file access or external navigation, and is destroyed on close.
function closeServicePreview(){const d=document.getElementById('servicePdfPreview');if(d){if(d.open)d.close();d.remove();}}
async function showServicePreview(result,expectedWho){
  if(!result?.ok||typeof result.previewHtml!=='string'||result.previewHtml.length>250000||!expectedWho||result.previewMatricule!==expectedWho)return false;
  let access;try{access=await afv.pilotAccess();}catch(_){return false;}
  if(access?.status!=='active'||access.matricule!==expectedWho||S.serviceAccess?.matricule!==expectedWho)return false;
  closeServicePreview();
  const dialog=document.createElement('dialog');dialog.id='servicePdfPreview';dialog.className='service-pdf-preview';
  dialog.setAttribute('aria-labelledby','servicePdfPreviewTitle');
  const bar=document.createElement('div');bar.className='service-pdf-toolbar';
  const heading=document.createElement('div');heading.id='servicePdfPreviewTitle';heading.textContent=result.previewKind==='flight-dossier'?'Dossier de vol · '+(result.previewFlight||'SimBrief'):'Feuille de service pilote';
  const close=document.createElement('button');close.type='button';close.className='btn ghost';close.textContent='Fermer';close.dataset.servicePdfClose='';close.addEventListener('click',closeServicePreview);
  const actions=document.createElement('div');actions.className='service-pdf-actions';
  const save=document.createElement('button');save.type='button';save.className='btn red';save.textContent='Enregistrer le PDF';
  const status=document.createElement('span');status.className='muted small';status.setAttribute('role','status');
  if(result.previewId){save.addEventListener('click',async()=>{
    save.disabled=true;status.textContent='Enregistrement…';
    try{const r=await afv.pilotServiceSave({previewId:result.previewId});
      if(r?.ok){status.textContent='PDF enregistré dans Documents.';save.textContent='Enregistré';}
      else{status.textContent=r?.error||'PDF non enregistré.';save.disabled=false;}
    }catch(_){status.textContent='PDF non enregistré.';save.disabled=false;}
  });actions.append(save);}
  if(result.previewKind==='flight-dossier'&&result.previewId&&typeof afv.pilotServiceDetach==='function'){
    const detach=document.createElement('button');detach.type='button';detach.className='btn ghost';detach.textContent='Détacher le dossier de vol';detach.dataset.serviceDossierDetach='';
    detach.addEventListener('click',async ev=>{
      if(!ev.isTrusted||detach.disabled)return;
      detach.disabled=true;status.textContent='Ouverture du dossier…';
      try{
        const r=await afv.pilotServiceDetach(result.previewId);
        if(r?.ok){closeServicePreview();return;}
        status.textContent=r?.error||'Impossible de détacher le dossier.';
      }catch(_){status.textContent='Impossible de détacher le dossier.';}
      finally{detach.disabled=false;}
    });actions.append(detach);
  }
  actions.append(close);bar.append(heading,status,actions);dialog.append(bar);
  const frame=document.createElement('iframe');frame.title=heading.textContent;frame.setAttribute('sandbox','');frame.referrerPolicy='no-referrer';frame.srcdoc=result.previewHtml;
  const sheetLayout=document.createElement('div');sheetLayout.className='identity-sheet-layout';
  const briefing=document.createElement('aside');briefing.className='identity-sheet-briefing';
  const dispatchStatus=result.previewKind==='flight-dossier'?'OFP exact vérifié : consulte et enregistre le dossier du vol.':result.dispatchExisting?(result.dispatchPlan?'Dossier SimBrief existant reconnu ; import automatique.':'Dossier SimBrief existant reconnu ; réserve le vol pour l’importer.'):result.dispatchOpened?'SimBrief ouvert et prérempli : clique sur Generate Flight.':result.dispatchError?'Ouverture SimBrief impossible. Les options de secours restent dans Ma journée.':'Feuille prévisionnelle : aucun nouveau départ n’est préparé.';
  briefing.innerHTML='<img src="assets/identity-prestige-a350.webp" alt="Illustration de la flotte LAT"><div class="identity-sheet-copy"><div class="identity-kicker">DISPATCH ÉQUIPAGE</div><h2>Dossier opérationnel.</h2><ol><li><b>Feuille pilote intégrée</b><span>Consultation dans le Tracker.</span></li><li><b>SimBrief</b><span>'+esc(dispatchStatus)+'</span></li><li><b>Import du plan</b><span>Le Tracker vérifie le dossier correspondant au vol.</span></li><li><b>LAT Dispatch</b><span>Option de secours si SimBrief reste indisponible.</span></li></ol><p>Le PDF n’est enregistré sur ton PC que si tu le souhaites.</p></div>';
  sheetLayout.append(frame,briefing);dialog.append(sheetLayout);dialog.addEventListener('close',()=>{if(result.previewId)void afv.pilotServiceSave({previewId:result.previewId,discard:true}).catch(()=>{});dialog.remove();},{once:true});
  document.body.append(dialog);try{dialog.showModal();return true;}catch(_){dialog.remove();return false;}
}
window.addEventListener?.('lat:service-pdf-preview',ev=>{void showServicePreview(ev.detail,S.serviceAccess?.matricule);});
window.addEventListener?.('pagehide',closeServicePreview);
async function openFlightDossier(expected,automatic=false){
  const who=S.serviceAccess?.matricule;if(!who||!expected||S.flightDossierBusy)return false;
  S.flightDossierBusy=true;
  const supportScope=window.PilotSupport.scope(serviceModel());
  const still=()=>S.serviceAccess?.matricule===who&&S.gen?.sheetOwn===true&&sameServiceExpected(S.gen.flight,expected)&&!S.gen.flight.doneAt;
  if(!still()){S.serviceMessage='Prépare d’abord un secteur de ta journée.';S.flightDossierBusy=false;renderPilotService();return false;}
  S.serviceMessage='Vérification du dossier SimBrief et de la réservation…';renderPilotService();
  try{
    if(!S.flight){
      const access=await afv.pilotAccess();if(access?.status!=='active'||access.matricule!==who||!still())throw Error('Compte ou vol modifié.');
      // The exact OFP remains tied to the reserved sector. Refresh the read-only
      // snapshots so a late import does not fail merely because the cache aged.
      await loadHangar(true);await loadBookings(true);
      if(!still())throw Error('Le secteur préparé a changé.');
      S.plan2.data=await afv.getPlanning(true,false);
      if(!still())throw Error('Le secteur préparé a changé.');
    }
    const r=await afv.pilotServicePdf({flightDossier:true,expected});if(!still())return false;
    if(r?.ok){
      if(!S.flight&&r.dispatchFlight?.booked&&sameServiceExpected(r.dispatchFlight,expected)&&reusableServicePlan(r.dispatchPlan,S.gen.flight)){
        clearInterval(S.nextPoll);S.sbWatch=null;S.rotationBlocked=false;S.plan=r.dispatchPlan;S.plan2.dayErr='';
        renderPlan();renderMissionHint();renderDayNext();$('sbMsg').textContent='Dossier SimBrief importé : '+S.plan.callsign+'.';
      }
      const opened=await showServicePreview(r,who);if(opened){S.serviceMessage='Dossier du vol '+expected.number+' prêt à consulter ou enregistrer.';return true;}
      S.serviceMessage='Dossier vérifié ; aperçu non disponible. Réessaie depuis Ma journée.';
    }else{S.serviceMessage=r?.error||'Dossier SimBrief indisponible.';S.plan2.dayErr=S.serviceMessage;markSupportIssue(window.PilotSupport.ofpCode(S.plan2.dayErr),supportScope);}
  }catch(e){if(S.serviceAccess?.matricule===who){S.serviceMessage=e?.message||'Dossier SimBrief indisponible.';S.plan2.dayErr=S.serviceMessage;if(still())markSupportIssue(window.PilotSupport.ofpCode(S.plan2.dayErr),supportScope);}}
  finally{S.flightDossierBusy=false;if(S.serviceAccess?.matricule===who)renderPilotService();}
  return false;
}
async function openDutySheet(){
 const who=S.serviceAccess?.matricule;if(!who||S.serviceBusy)return;
 S.serviceBusy=true;try{const r=await afv.pilotServicePdf({dayOnly:true,presentation:S.servicePresentation??45});if(S.serviceAccess?.matricule===who){if(r?.ok)await showServicePreview(r,who);else S.serviceMessage=r?.error||'Feuille de journée indisponible.';}}catch(_){S.serviceMessage='Feuille de journée indisponible.';}finally{S.serviceBusy=false;renderPilotService();}
}
async function generateServiceSheet(expected=null,automatic=false){
  const before=Date.now(),who=S.serviceAccess?.matricule;const request={presentation:S.servicePresentation??45,includeRotation:true,...(expected?{expected}: {})};
  try{const r=await afv.pilotServicePdf(request);const opened=await showServicePreview(r,who);const local=opened?'Feuille ouverte dans le Tracker.':'Aperçu indisponible.';
    const exactBooked=r?.ok&&r.dispatchFlight?.booked&&S.serviceAccess?.matricule===who&&!S.flight&&S.gen?.sheetOwn===true&&S.gen.flight&&!S.gen.flight.doneAt&&['key','number','reg','from','to','type','depEst','arrEst'].every(k=>S.gen.flight[k]===r.dispatchFlight[k]);
    S.serviceMessage=r?.ok?(local+(r.dispatchExisting?' Dossier SimBrief existant reconnu.':r.dispatchOpened?' SimBrief est prérempli : clique sur Generate Flight.':r.dispatchError?' Ouverture SimBrief impossible.':' Aucun vol prêt à ouvrir.')):r?.canceled?'Enregistrement annulé.':r?.error||'PDF non généré.';
    if(automatic&&expected&&r?.ok&&r.dispatchOpened){S.serviceAutoKey=servicePreparedKey(expected);S.serviceAutoSince=before;}
    if(r?.dispatchError)S.plan2.dayErr='Ouverture SimBrief impossible. Ouvre SimBrief puis réessaie l’import.';
    if(exactBooked&&r.dispatchExisting&&reusableServicePlan(r.dispatchPlan,S.gen.flight)){
      clearInterval(S.nextPoll);S.sbWatch=null;S.rotationBlocked=false;S.plan=r.dispatchPlan;S.plan2.dayErr='';
      S.serviceMessage=local+' Dossier SimBrief déjà généré, importé automatiquement.';
      renderPlan();renderMissionHint();renderDayNext();$('sbMsg').textContent='Dossier SimBrief existant importé : '+S.plan.callsign+'.';
    }else if(exactBooked&&r.dispatchOpened){watchSimbrief(S.gen.flight,S.gen.flight.number,before,true);void checkSimbrief();}
    return r;
  }catch(_){S.serviceMessage='PDF non généré.';return null;}
}
async function prepareAssignedSector(expected=null){
    if(S.freeFlight){S.freeFlight=null;S.plan=null;freeButton();}
    const prior=serviceModel(),shown=prior?.current,serviceOwner=S.serviceAccess?.matricule;if(!serviceOwner||S.flight||S.serviceBusy||S.gen.busy||shown?.kind!=='assignment'||!prior.canPrepare||(expected&&(!sameServiceExpected(shown,expected)||expected.matricule!==serviceOwner)))return;
    S.serviceBusy=true;S.serviceMessage='Vérification de l’affectation…';renderPilotService();let attempted=false;
    try{const before=await afv.pilotAccess();if(before?.status!=='active'||before.matricule!==serviceOwner)throw Error('Accès');S.plan2.data=await afv.getPlanning(true,false);await loadHangar(true);await loadBookings(true);const g=await afv.genGet(),after=await afv.pilotAccess();if(after?.status!=='active'||after.matricule!==before.matricule)throw Error('Compte');S.gen.flight=g.flight;S.gen.day=g.day;S.gen.sheetOwn=g.ownConfirmed===true;S.serviceAccess=after;
      const m=serviceModel(),f=m?.current;if(f?.kind!=='assignment'||!m.canPrepare||!window.PilotService.sameAssignment(f,shown)||companyPlane(f.reg)?.type!==f.type)throw Error('Affectation modifiée');
      S.plan2.myReg=f.reg;try{localStorage.setItem('lat.myReg',f.reg);}catch(_){}attempted=true;await genTake(f,f.reg,{deferDispatch:true});await loadHangar(true);await loadBookings(true);const chosen=await afv.genGet();S.gen.flight=chosen.flight;S.gen.day=chosen.day;S.gen.sheetOwn=chosen.ownConfirmed===true;const exact=serviceExpected(f),fresh=serviceModel();if(S.gen.sheetOwn===true&&fresh?.current?.booking==='confirmed'&&sameServiceExpected(fresh.current,exact)&&sameServiceExpected(S.gen.flight,exact)){if(S.serviceAutoKey===servicePreparedKey(exact)){S.serviceMessage='Réservation confirmée. Feuille déjà affichée, SimBrief déjà ouvert.';watchSimbrief(S.gen.flight,S.gen.flight.number,S.serviceAutoSince||Date.now(),true);void checkSimbrief();}else await generateServiceSheet(exact,true);}else S.serviceMessage=S.gen.msg||'Réservation non confirmée. Réessaie depuis Ma journée.';
    }catch(_){S.serviceMessage=attempted?'Résultat de réservation à vérifier.':'Affectation, compte ou disponibilité non confirmée. Aucune réservation demandée.';}finally{S.serviceBusy=false;renderPlanning();}
}
// The explicit consent in "Confirmer et préparer ce départ" includes the
// exact aircraft reservation. Reuse the same verified pathway as Ma journée.
window.addEventListener?.('lat:service-prepare',async ev=>{
  if(!$('tab-planning')?.classList?.contains('on')||S.serviceBusy)return;
  const expected=ev.detail,who=S.serviceAccess?.matricule;if(!who||!expected||expected.matricule!==who)return;
  let ready=false;S.serviceBusy=true;
  try{await loadPlanning(true,false);await loadHangar(true);await loadBookings(true);const m=serviceModel(),f=m?.current;
    if(S.serviceAccess?.matricule!==who||f?.kind!=='assignment'||!m.assignmentKnown||!sameServiceExpected(f,expected)){S.serviceMessage='Affectation confirmée ; actualise Ma journée pour terminer la préparation.';return;}
    if(f.localPrepared&&f.booking==='confirmed'){S.serviceMessage='Départ déjà réservé et préparé.';return;}
    if(!m.canPrepare){S.serviceMessage='Affectation confirmée ; réservation non confirmée. Vérifie Ma journée.';return;}
    ready=true;
  }finally{S.serviceBusy=false;renderPilotService();}
  if(ready)await prepareAssignedSector(expected);
});
$('serviceLegacy')?.addEventListener('toggle',()=>{if($('serviceLegacy').open&&!S.gen.res&&!S.gen.dayRes)void genLoad();});
$('serviceDirection')?.addEventListener('toggle',()=>{if($('serviceDirection').open&&!$('serviceDirection').hidden)void renderFlightAdmin();});
$('pilotService')?.addEventListener('change',ev=>{
  if(ev.target.id==='supportCode'&&ev.isTrusted===true){const s=supportContext();if(s&&s.codes.includes(ev.target.value)){S.supportUi={...S.supportUi,key:s.scope.key,selected:ev.target.value};renderPilotService();}return;}
  if(ev.target.id==='serviceWeatherPreset'){
    const who=S.serviceAccess?.matricule,val=ev.target.value;
    if(!who||!Object.hasOwn(window.ServiceWeather.presets,val)||S.rotationBusy||S.serviceBusy)return;
    try{localStorage.setItem('lat.weatherComfort.'+who,val);}catch(_){}
    S.rotationWeather=null;S.rotationToday=null;S.manualWeather=null;S.rotationReconsider=null;renderPilotService();
    if(window.PilotService.manualMode(serviceModel()?.mode))void refreshManualWeather(serviceModel()).then(renderPilotService);
    else void refreshServiceRotation();
    return;
  }
  if(ev.target.id==='serviceAircraft'){S.serviceReg=ev.target.value;S.manualWeather=null;renderPilotService();void refreshManualWeather(serviceModel()).then(renderPilotService);}
  if(ev.target.id==='servicePresentation'){S.servicePresentation=Number(ev.target.value);renderPilotService();}
});
async function openLatDispatch(){
  if(S.serviceBusy||S.flight||!S.gen?.sheetOwn||!window.afv.latDispatchGenerate)return;
  const f=serviceModel()?.current;if(!f||f.booking!=='confirmed'||!sameServiceExpected(f,S.gen.flight))return;
  const who=S.serviceAccess?.matricule,expected=serviceExpected(f);
  S.serviceBusy=true;S.serviceMessage='LAT Dispatch : recherche de route et météo…';renderPilotService();
  try{
    await loadPlanning(true,false);
    if(who!==S.serviceAccess?.matricule||!sameServiceExpected(serviceModel()?.current,expected))throw Error('Vol ou pilote modifié.');
    const r=await afv.latDispatchGenerate(expected);
    if(!r?.ok)throw Error(r?.error||'Dossier indisponible.');
    if(S.serviceAccess?.matricule!==who||!sameServiceExpected(serviceModel()?.current,expected))throw Error('Vol ou pilote modifié.');
    const d=r.draft;let route=d.sourceRoute;
    const modal=document.createElement('dialog');modal.className='service-dispatch-dialog';modal.id='latDispatchDialog';
    const txt=(tag,value,cls)=>{const a=document.createElement(tag);a.textContent=value;if(cls)a.className=cls;return a;};
    const close=()=>{if(modal.open)modal.close();modal.remove();};
    modal.addEventListener('close',()=>modal.remove(),{once:true});
    modal.append(txt('h2','LAT Dispatch · plan de secours'),txt('p',f.number+' · '+f.from+' → '+f.to+' · '+f.type+' / '+f.reg,'service-dispatch-sector'));
    modal.append(txt('p','Horaire LAT : '+serviceTime(f.depEst)+' – '+serviceTime(f.arrEst)+' · '+serviceMins(d.blockMinutes)+' · distance directe '+d.directDistanceNm+' NM.'));
    modal.append(txt('h3','Route IFR indicative'));
    const routePanel=txt('div',''),check=document.createElement('input');check.type='checkbox';
    const renderRoute=()=>{routePanel.replaceChildren();check.checked=false;check.disabled=!route;
      if(route){const source=txt('b',route.source+' · '+route.cycle);
        if(route.url){const link=document.createElement('a');link.textContent=' · Source';link.href=route.url;link.target='_blank';link.rel='noopener';source.append(link);}
        routePanel.append(source,txt('p','Vérifie le cycle AIRAC et la route dans le FMS. Pas de validation des restrictions ou NOTAM.'),txt('div',route.route,'service-dispatch-route'));
        if(route.geometryComplete===false)routePanel.append(txt('p','Les coordonnées de certains points ne sont pas incluses dans le PLN : itinéraire texte uniquement.'));
      }else routePanel.append(txt('p','Aucune route IFR disponible. Le dossier peut uniquement servir au suivi du vol LAT ; il ne crée pas une route directe ni des points fictifs.'));
    };
    renderRoute();modal.append(routePanel);
    const importPln=txt('button','Importer un plan IFR MSFS (.PLN)','btn ghost');importPln.type='button';
    importPln.addEventListener('click',async()=>{importPln.disabled=true;try{await loadPlanning(true,false);const result=await afv.latDispatchImportPln(r.id);if(result?.ok){route=result.route;renderRoute();}else if(!result?.canceled)status.textContent=result?.error||'Import impossible.';}catch(_){status.textContent='Import PLN impossible.';}finally{importPln.disabled=false;}});
    modal.append(importPln);
    const checkLabel=txt('label','');checkLabel.append(check,document.createTextNode(' Utiliser cette route indicative pour le suivi (après vérification)'));modal.append(checkLabel);
    modal.append(txt('h3','Météo · NOAA Aviation Weather Center'));
    for(const code of [f.from,f.to]){modal.append(txt('b',code),txt('pre',d.weather[code]?.metar||'METAR indisponible'),txt('pre',d.weather[code]?.taf||'TAF indisponible'));}
    modal.append(txt('h3','Préparation avion'));
    const estimate=d.observedFuel;modal.append(txt('p',estimate?'Consommation indicative : '+estimate.estimatedBurnKg.toLocaleString('fr-FR')+' kg pour le bloc, basée sur '+estimate.samples+' vols personnels comparables en '+f.type+'. Hors réserve et sans calcul de masse/vent.':'Pas assez de relevés personnels comparables : aucun carburant estimé.'));
    const fl=document.createElement('input');fl.type='number';fl.min='100';fl.max='450';fl.placeholder='Facultatif';const flLabel=txt('label','Niveau de croisière choisi (FL) ');flLabel.append(fl);
    const fuel=document.createElement('input');fuel.type='number';fuel.min='1';fuel.max='250000';fuel.placeholder='Facultatif';const fuelLabel=txt('label','Carburant embarqué choisi (kg, réserves comprises) ');fuelLabel.append(fuel);
    modal.append(flLabel,fuelLabel,txt('p','Masse, dégagement, réserves, pistes et procédures restent à renseigner dans le simulateur. Document de simulation, non destiné à l’aviation réelle.','muted small'));
    const status=txt('p','');status.setAttribute('role','status');modal.append(status);
    const actions=txt('div','','row wrap');const use=txt('button','Utiliser pour suivre le vol','btn red'),cancel=txt('button','Fermer','btn ghost');use.type=cancel.type='button';
    use.addEventListener('click',async()=>{
      use.disabled=true;
      try{const vfl=fl.value===''?null:Number(fl.value),vf=fuel.value===''?null:Number(fuel.value);
        if(vfl!==null&&(!Number.isInteger(vfl)||vfl<100||vfl>450)||vf!==null&&(!Number.isFinite(vf)||vf<=0||vf>250000))throw Error('Vérifie niveau et carburant.');
        await loadPlanning(true,false);
        const accepted=await afv.latDispatchAccept({id:r.id,useRoute:check.checked,flightLevel:vfl,fuelKg:vf});
        if(!accepted?.ok||S.serviceAccess?.matricule!==who||!sameServiceExpected(serviceModel()?.current,expected))throw Error(accepted?.error||'Vol modifié.');
        clearInterval(S.nextPoll);S.sbWatch=null;S.rotationBlocked=false;S.plan2.dayErr='';S.plan=accepted.plan;renderPlan();renderMissionHint();renderDayNext(false);renderPlanning();S.serviceMessage='Dossier LAT Dispatch chargé · suivi de simulation.';renderPilotService();close();
      }catch(e){status.textContent=e.message||'Dossier non chargé.';use.disabled=false;}
    });
    const save=txt('button','Enregistrer le dossier PDF','btn ghost');save.type='button';
    save.addEventListener('click',async()=>{save.disabled=true;use.disabled=true;try{
      const vfl=fl.value===''?null:Number(fl.value),vf=fuel.value===''?null:Number(fuel.value);
      if(vfl!==null&&(!Number.isInteger(vfl)||vfl<100||vfl>450)||vf!==null&&(!Number.isFinite(vf)||vf<=0||vf>250000))throw Error('Vérifie niveau et carburant.');
      await loadPlanning(true,false);const result=await afv.latDispatchSave({id:r.id,useRoute:check.checked,flightLevel:vfl,fuelKg:vf});
      status.textContent=result?.ok?'Dossier PDF enregistré.':result?.canceled?'Enregistrement annulé.':result?.error||'PDF non enregistré.';
    }catch(e){status.textContent=e.message||'PDF non enregistré.';}finally{save.disabled=false;use.disabled=false;}});
    cancel.addEventListener('click',close);actions.append(use,save,cancel);modal.append(actions);document.body.append(modal);modal.showModal();S.serviceMessage='Dossier LAT Dispatch prêt à vérifier.';
  }catch(e){S.serviceMessage=e.message||'LAT Dispatch indisponible.';}finally{S.serviceBusy=false;renderPilotService();}
}
// Withdraw only the exact, still-future assignment displayed to the authenticated pilot.
async function cancelOwnAssignment(shown,previewOnly=false){
  const before=serviceModel(),who=before?.matricule;
  if(!before?.authorized||!before.assignmentKnown||!['assignment','assignment-review'].includes(shown?.kind)||!who||shown.reportAt||shown.depEst<=Date.now()||S.flight||S.serviceBusy||S.gen.busy)return;
  if(previewOnly&&(shown.booking==='confirmed'||shown.localPrepared))return;
  if(!window.confirm(previewOnly?'Retirer l’affectation '+shown.number+' sans refuser ce vol ? Il redevient éligible au planning prévisionnel. Aucun avion n’est réservé ni libéré.':'Retirer ton affectation '+shown.number+' '+shown.from+' → '+shown.to+' ? La réservation exacte sera libérée si elle est confirmée. Le vol reste au programme de la compagnie.'))return;
  S.serviceBusy=true;let message='Annulation non confirmée. Actualise Ma journée.';
  try{
    await loadPlanning(true,false);
    const m=serviceModel(),f=shown.kind==='assignment-review'?m?.reviewedAssignments?.find(x=>window.PilotService.sameAssignment(x,shown)):m?.current;
    if(!m?.authorized||m.matricule!==who||!m.assignmentKnown||f?.kind!==shown.kind||!window.PilotService.sameAssignment(f,shown)||f.reportAt||f.depEst<=Date.now()||S.flight)throw Error('Affectation ou compte modifié. Aucune annulation demandée.');
    const iso=t=>new Date(t).toISOString().replace(/\.000Z$/,'Z');
    const b=bookingOf(f.reg),bookingUntil=b?.mine===true&&!b.maint&&f.localPrepared&&S.gen.sheetOwn===true&&sameServiceExpected(S.gen.flight,f)&&b.until===f.arrEst+7200000?iso(b.until):null;
    if(previewOnly&&(f.localPrepared||f.booking==='confirmed'||b?.mine))throw Error('Une réservation ou préparation existe. Annule-la explicitement si nécessaire.');
    const r=await afv.assignmentRequest(previewOnly?'return-preview':'release-own',{flight:f.number,day:iso(f.depEst).slice(0,10),reg:f.reg,dep:iso(f.depEst),arr:iso(f.arrEst),from:f.from,to:f.to,type:f.type,bookingUntil:previewOnly?null:bookingUntil});
    if(!r?.ok){message=r?.error||message;return;}
    const status=r.data?.status;
    if(!['released','already_released'].includes(status)){
      message=({past:'Le départ programmé est déjà passé : contacte la Direction.',observed:'Un vol correspondant est déjà consigné : aucune suppression.',booking_conflict:'Réservation non identifiable ou avion pris. Vérifie le hangar ; aucune modification.',not_confirmed:'Affectation non confirmée ou modifiée. Actualise Ma journée.'})[status]||message;return;
    }
    if(S.sbWatch?.f&&sameServiceExpected(S.sbWatch.f,f)){clearInterval(S.nextPoll);S.sbWatch=null;S.plan2.dayErr='';}
    await loadPlanning(true,false);await loadHangar(true);await loadBookings(true);await renderDayNext(false);loadInfosNext();
    const after=serviceModel();
    const portalRows=S.plan2.data?.service?.assignment?.rows||[];
    const released=portalRows.some(x=>x.state==='released'&&x.flight===shown.number&&x.reg===shown.reg&&x.type===shown.type&&x.departure===shown.from&&x.arrival===shown.to&&Date.parse(x.dep_at)===shown.depEst&&Date.parse(x.arr_at)===shown.arrEst);
    message=after?.authorized&&after.matricule===who&&after.assignmentKnown&&released?(previewOnly?'Affectation retirée : '+shown.number+' reste éligible au planning.':'Affectation '+shown.number+' annulée. Le programme de la compagnie reste inchangé.'):'Annulation reçue ; actualise Ma journée pour confirmer le nouveau planning.';
  }catch(e){message=e.message||message;}
  finally{S.serviceBusy=false;S.serviceMessage=message;renderPlanning();if(S.serviceAccess?.matricule===who)void refreshServiceRotation();}
}
$('pilotService')?.addEventListener('click',async ev=>{
  if(ev.target.closest('[data-support-send],[data-support-own]')){await supportPilotClick(ev);return;}
  if(ev.target.closest('[data-service-preflight]')){if(ev.isTrusted===true)await refreshPreparedPreflight(serviceModel(),true);return;}
  if(ev.target.closest('[data-service-launchsim]')){if(ev.isTrusted===true)await launchPreparedServiceSim();return;}
  if(ev.target.closest('[data-service-duty]')){await openDutySheet();return;}
  if(ev.target.closest('[data-service-ofp]')){await openFlightDossier(serviceExpected(S.gen?.flight));return;}
  if(ev.target.closest('[data-service-reconsider]')){
   const m=serviceModel(),offer=S.rotationReconsider,who=m?.matricule;
   if(!m?.authorized||m.mode!=='auto_official'||offer?.who!==who||S.rotationToday?.status!=='empty'||S.rotationBusy||S.serviceBusy||S.flight||S.freeFlight||!window.ServiceRotation.parseReconsider(offer.expected,Date.now()))return;
   if(!window.confirm('Reproposer '+offer.number+' · '+offer.from+' → '+offer.to+' ? Ton refus précédent sera conservé dans l’historique. Aucun avion réservé.'))return;
   if(weatherFit(offer,S.rotationWeather).status!=='good')return;
   const preset=serviceWeatherPreset(who);S.rotationBusy=true;renderPilotService();let success=false;
   try{if(!await requireCurrentWeather(offer,who,preset))return;const a=await afv.pilotAccess();if(a?.status!=='active'||a.matricule!==who||S.serviceAccess?.matricule!==who||S.flight||S.freeFlight)return;
    const r=await afv.assignmentRequest('rotation-reconsider',{expected:offer.expected});
    if(S.serviceAccess?.matricule!==who)return;
    success=!!(r?.ok&&r.data?.status==='reconsidered'&&r.data?.flight===offer.number&&r.data?.reg===offer.reg);
    S.serviceMessage=success?'Vol reproposé : '+offer.number+'. Aucune réservation.':r?.error||'Le vol a changé. Recalcule le planning.';
    S.rotationReconsider=null;
   }catch(_){if(S.serviceAccess?.matricule===who)S.serviceMessage='Réexamen indisponible. Actualise le planning.';}
   finally{S.rotationBusy=false;if(S.serviceAccess?.matricule===who)renderPilotService();}
   if(S.serviceAccess?.matricule===who)await refreshServiceRotation();
   return;
  }
  if(ev.target.closest('[data-service-rotation-refresh]')){await loadPlanning(true,false);return;}
  if(ev.target.closest('[data-service-rotation-select]')){
   const m=serviceModel(),who=m?.matricule,r=S.rotationToday,c=r?.candidate;
   if(r?.who!==who||S.rotationBusy||S.serviceBusy||S.freeFlight||!window.ServiceRotation.mayConfirm({explicit:true,rotation:r,flight:S.flight,localPending:S.gen.flight&&!S.gen.flight.doneAt,model:m,now:Date.now()})||weatherFit(r?.rows?.[0],S.rotationWeather).status!=='good')return;
   if(!window.confirm('Préparer le prochain vol prévu par la compagnie : '+r.rows[0].number+' '+r.rows[0].from+' → '+r.rows[0].to+' avec '+r.rows[0].reg+' ? Cette confirmation autorise l’affectation de ce secteur et la réservation de cet avion, si toujours disponible. Les autres vols restent prévisionnels.'))return;
   const preset=serviceWeatherPreset(who);S.rotationBusy=true;renderPilotService();let expected=null;
   try{if(!await requireCurrentWeather(r.rows[0],who,preset))return;const before=await afv.pilotAccess();if(before?.status!=='active'||before.matricule!==who||S.serviceAccess?.matricule!==who||S.flight||S.freeFlight||S.freeBusy)return;
    const accepted=await afv.assignmentRequest(c.operation==='option'?'rotation-claim-option':c.operation==='claim'?'rotation-claim':'late-confirm',c.operation==='claim'||c.operation==='option'?{expected:c.expected}:c);
    if(S.serviceAccess?.matricule!==who)return;
    if(accepted?.ok&&accepted.data?.status==='official'&&accepted.data.flight===c.expected.flight&&accepted.data.reg===c.expected.reg){await loadPlanning(true,false);const f=serviceModel()?.current,x=r.rows[0];if(S.serviceAccess?.matricule===who&&f?.kind==='assignment'&&sameServiceExpected(f,x)){expected={...serviceExpected(f),matricule:who};S.serviceMessage='Prochain vol confirmé · préparation en cours.';}else S.serviceMessage='Affectation confirmée ; vérifie Ma journée avant de réserver.';}
    else S.serviceMessage=accepted?.error||'Disponibilité modifiée. Recalcule ton planning.';
   }catch(_){if(S.serviceAccess?.matricule===who)S.serviceMessage='Départ non confirmé. Actualise le planning.';}
   finally{S.rotationBusy=false;if(S.serviceAccess?.matricule===who)renderPilotService();}
   if(expected&&S.serviceAccess?.matricule===who){if(serviceModel()?.canPrepare)await prepareAssignedSector(expected);else{S.serviceMessage='Affectation confirmée ; disponibilité à vérifier avant réservation.';renderPilotService();}if(S.serviceAccess?.matricule===who)await refreshServiceRotation();}else if(S.serviceAccess?.matricule===who)await refreshServiceRotation();
   return;
  }
  const reviewCancel=ev.target.closest('[data-service-review-cancel]');
  if(reviewCancel){const i=Number(reviewCancel.dataset.serviceReviewCancel);if(Number.isInteger(i)&&i>=0)await cancelOwnAssignment(serviceModel()?.reviewedAssignments?.[i]);return;}
  if(ev.target.closest('[data-service-return-preview]')){await cancelOwnAssignment(serviceModel()?.current,true);return;}
  if(ev.target.closest('[data-service-cancel]')){await cancelOwnAssignment(serviceModel()?.current);return;}
  if(ev.target.closest('[data-service-dispatch]')){await openLatDispatch();return;}
  if(ev.target.closest('[data-service-refresh]')){if(!S.serviceBusy)await loadPlanning(true);return;}
  if(ev.target.closest('[data-service-legacy]')){if(!$('serviceLegacy').hidden)$('serviceLegacy').open=true;return;}
  if(ev.target.closest('[data-service-assigned]')){await prepareAssignedSector();return;}
  if(ev.target.closest('[data-service-import]')){
    if(S.serviceBusy)return;S.serviceBusy=true;S.serviceMessage='Lecture du dossier SimBrief…';renderPilotService();
    try{const before=await afv.pilotAccess();if(before?.status!=='active')throw Error('Accès pilote non confirmé');const p=await afv.loadSimbrief();const after=await afv.pilotAccess();if(after?.status!=='active'||after.matricule!==before.matricule)throw Error('Compte modifié');S.serviceAccess=after;S.serviceManualOwner=after.matricule;S.serviceManual=p;S.serviceMessage='Dossier consulté · aucune réservation ni modification du plan Tracker.';}
    catch(_){S.serviceMessage='Dossier SimBrief indisponible. Vérifie les réglages et réessaie.';}finally{S.serviceBusy=false;renderPilotService();}return;
  }
  const b=ev.target.closest('[data-service-reserve]');if(!b||S.serviceBusy||S.gen.busy)return;
  const key=b.dataset.serviceReserve,reg=b.dataset.reg,prior=serviceModel(),displayed=prior?.selected?.reg===reg&&prior.available.find(x=>x.key===key);
  if(!displayed||weatherFit(displayed,S.manualWeather).status!=='good')return;
  let attempted=false;
  // Explicit click only: re-read exact server programme and booking/hangar state before using existing reservation.
  S.serviceBusy=true;S.serviceMessage='Vérification du vol et de l’avion…';renderPilotService();
  try{
    const before=await afv.pilotAccess();if(before?.status!=='active')throw Error('Accès non confirmé');
    if(!await requireCurrentWeather(displayed,before.matricule,serviceWeatherPreset(before.matricule)))return;
    S.plan2.data=await afv.getPlanning(true);await loadHangar(true);await loadBookings(true);
    const g=await afv.genGet();S.gen.flight=g.flight;S.gen.day=g.day;S.gen.sheetOwn=g.ownConfirmed===true;
    const after=await afv.pilotAccess();if(after?.status!=='active'||after.matricule!==before.matricule)throw Error('Compte modifié');S.serviceAccess=after;
    S.serviceReg=reg;const m=serviceModel(),f=m?.selected?.reg===reg&&m.available.find(x=>x.key===key),p=companyPlane(reg);
    if(!f||!p||p.type!==f.type||g.flight&&!g.flight.doneAt||['number','from','to','type','depEst','arrEst'].some(k=>f[k]!==displayed[k]))throw Error('Vol ou avion non confirmé');
    if((S.plan2.book.list||[]).some(x=>x?.mine===true&&x.reg!==reg&&x.until>Date.now())){S.serviceMessage='Un autre avion est déjà réservé à ton nom. Gère cette réservation manuellement avant de changer.';return;}
    S.plan2.myReg=reg;try{localStorage.setItem('lat.myReg',reg);}catch(_){}
    attempted=true;await genTake(f);await loadHangar(true);await loadBookings(true);const chosen=await afv.genGet();S.gen.flight=chosen.flight;S.gen.day=chosen.day;S.gen.sheetOwn=chosen.ownConfirmed===true;if(S.gen.msg)S.serviceMessage=S.gen.msg;
  }catch(_){S.serviceMessage=attempted?'Résultat de réservation non confirmé. Vérifie ton avion avant toute nouvelle tentative.':'Vol, disponibilité ou compte non confirmé. Aucune nouvelle réservation demandée.';}finally{S.serviceBusy=false;renderPlanning();}
});

function renderPlanning() {
  if (!$('genPlanes')) return;
  renderPilotService();
  const P = S.plan2.company || [], cur = genPlane();
  $('genPlanes').innerHTML = P.length ? P.map(p=>({p,h:hangarState(p.reg),state:planningAircraftState(hangarState(p.reg),bookingOf(p.reg),S.hg,S.plan2.book,Date.now())})).sort((a,b)=>a.state.rank-b.state.rank).map(({p,h,state}) => {
    return '<button class="gen-plane planning-'+state.kind+(cur && cur.reg === p.reg ? ' on' : '') + '" data-genreg="' + esc(p.reg) + '" aria-pressed="' + !!(cur && cur.reg === p.reg) + '">' +
      (p.image ? '<span class="img" style="background-image:url(\'' + esc(p.image) + '\')"></span>' : '') +
      '<span class="bd"><b>' + esc(p.reg) + '</b><span>' + esc((HANGAR_TYPES[p.type] || p.label || p.type)) + (p.name ? ' · ' + esc(p.name.replace(/^Les Ailes Tricolores\s*[–-]\s*/, 'livrée ')) : '') + '</span><span class="planning-airport">📍 ' + esc(h && h.location ? h.location : 'Position inconnue') + (h && h.location ? ' · '+esc(apName(h.location)) : '') + '</span><span class="planning-status">'+esc(state.label)+'</span></span></button>';
  }).join('') : '<div class="muted">Chargement de la flotte…</div>';
  filterGenAircraft();
  const cats = GEN_CATS[cur && cur.type] || ['court', 'moyen'];
  $('genCats').innerHTML = ['court', 'moyen', 'long'].map((c) => {
    const ok = cats.includes(c);
    return '<button class="gen-cat' + (S.gen.cat === c ? ' on' : '') + '" data-gencat="' + c + '"' + (ok ? '' : ' disabled title="' + 'Catégorie indisponible pour cet avion' + '"') + ' aria-pressed="' + (S.gen.cat === c) + '"><b>' + GEN_CAT[c][0] + '</b><span>' + GEN_CAT[c][1] + '</span></button>';
  }).join('');
  const from = genFromOf(cur), h = cur && hangarState(cur.reg);
  const opts = Object.keys(S.gen.airports || {}).sort().map((k) => '<option value="' + k + '"' + (k === from ? ' selected' : '') + '>' + k + ' – ' + esc(apName(k)) + '</option>').join('');
  $('genFrom').innerHTML = '<span>Départ de <b>' + esc(from) + '</b> ' + esc(apName(from)) + (h && h.location === from ? ' <span class="muted small">(là où est ' + esc(cur.reg) + ')</span>' : '') + '</span>' +
    (opts ? '<label class="muted small">Changer : <select id="genFromSel">' + opts + '</select></label>' : '') +
    (S.gen.from ? '<button class="linkbtn" data-genfromreset>Revenir à l’aéroport de l’avion</button>' : '');
  if (S.gen.hub) $('genFrom').innerHTML += '<div class="muted small" style="flex-basis:100%">🏠 Ton hub : <b>' + esc(S.gen.hub) + '</b> ' + esc(S.gen.hubName || apName(S.gen.hub)) +
    (from === S.gen.hub ? ' · tes rotations partent d’ici et y reviennent' : ' · ' + (cur ? 'l’avion' : 'ton avion') + ' est ailleurs : le tracker te propose d’abord de le ramener au hub') + '</div>';
  $('genPositionHint').hidden=!(h&&h.location&&from!==h.location);
  $('genPositionHint').textContent=h&&h.location&&from!==h.location?'⚠ '+cur.reg+' est à '+h.location+' : avec l’avion de la compagnie, ton vol doit partir de là.':'';
  // un vol ou une journée complète
  $('genMode').innerHTML = [['vol', 'Un vol', 'au choix parmi 6'], ['jour', 'Ma journée', S.gen.cat === 'court' ? 'plusieurs vols enchaînés' : 'un aller-retour']].map(([k, l, d]) =>
    '<button class="gen-cat' + (S.gen.mode === k ? ' on' : '') + '" data-genmode="' + k + '" aria-pressed="' + (S.gen.mode === k) + '"><b>' + l + '</b><span>' + d + '</span></button>').join('') +
    (S.gen.mode === 'jour' ? '<span class="muted small" style="margin-left:10px">La compagnie fixe ta rotation : nombre de vols, destinations et horaires.</span>' : '');
  $('genDuration').disabled = S.gen.mode === 'jour';
  $('genDurationHint').textContent = S.gen.mode === 'jour' ? 'Le filtre ne modifie pas une rotation.' : 'Sur les propositions affichées uniquement.';
  // vol choisi
  const g = S.gen.sheetOwn===true?S.gen.flight:null;
  $('genMine').hidden = !g;
  if (g) {
    const done = !!g.doneAt;
    const planOk = S.plan && samePlan(S.plan, g);
    const launched = !!(planOk && S.flight && S.flight.mode !== 'demo'); // étape 3 en vert dès que le tracker suit ce vol
    // plan du vol du jour chargé : le suivi démarre tout seul dès que l'avion est posé au départ dans MSFS (une fois par plan)
    if (planOk && !S.flight && !g.doneAt && !S.waitStart && S.autoArmed !== planKey(S.plan) + g.key) {
      S.autoArmed = planKey(S.plan) + g.key;
      S.waitStart = { since: 0, auto: true };
      $('startMsg').innerHTML = 'Le suivi démarrera tout seul dès que ton avion sera posé à ' + esc(S.plan.origin.icao) + ' dans MSFS. <button class="linkbtn" data-waitcancel>Annuler</button>';
    }
    const di = S.gen.day ? S.gen.day.findIndex((l) => l.key === g.key) : -1;
    $('genMine').innerHTML = '<div class="row between"><h3 class="caps" style="margin:0">' + (done ? (S.gen.day ? '✓ Journée terminée' : '✓ Vol terminé') : S.gen.day ? 'Ta journée · vol ' + (di + 1) + ' sur ' + S.gen.day.length : 'Ton vol') + '</h3><button class="linkbtn" data-gencancel>' + (done ? 'Effacer' : S.gen.day ? 'Annuler la journée' : 'Annuler ce vol') + '</button></div>' +
      '<div class="gen-big"><b>' + esc(g.number) + '</b> ' + esc(g.from) + ' → ' + esc(g.to) + ' <span class="muted">' + esc((g.fromName || '') + ' – ' + (g.toName || '')) + '</span></div>' +
      '<div class="muted small">' + esc(g.reg || '') + ' · ' + esc(g.model || g.type) + ' · ' + fmt(g.distKm) + ' km · ' + hm(g.blockMin) + ' · départ prévu ' + hhZ(g.depEst) + ', arrivée ' + hhZ(g.arrEst) + '</div>' +
      (S.gen.day ? '<div class="gen-legs-list">' + S.gen.day.map((l, i) => { const st = l.doneAt ? 'done' : l.key === g.key && !done ? 'next' : ''; return '<div class="gl ' + st + '"><span class="i">' + (l.doneAt ? '✓' : i + 1) + '</span><b>' + esc(l.number) + '</b> ' + esc(l.from) + ' → ' + esc(l.to) + '<span class="muted small">' + hhZ(l.depEst) + ' – ' + hhZ(l.arrEst) + ' · ' + hm(l.blockMin) + '</span><span class="pst ' + (st === 'done' ? 'arrive' : st === 'next' ? 'en-vol' : '') + '">' + (st === 'done' ? 'Fait' : st === 'next' ? 'En cours' : 'À faire') + '</span></div>'; }).join('') + '</div>' : '') +
      (done ? '<div class="day-guide"><b>Bravo commandant !</b> ' + esc(g.reg || 'L’avion') + ' est maintenant à ' + esc(g.to) + '. Choisis ton prochain vol ci-dessous, au départ de ' + esc(g.to) + '.</div>'
        : '<ol class="dg-steps">' +
        '<li class="ok-' + (planOk ? 1 : 0) + '"><span class="n">1</span><div><b>Prépare le vol dans SimBrief</b><div class="muted small">Le formulaire s’ouvre déjà rempli (LAT, ' + esc(g.reg || '') + ') : clique sur « Generate Flight ».</div></div></li>' +
        '<li class="ok-' + (planOk ? 1 : 0) + '"><span class="n">2</span><div><b>Import automatique du plan</b><div class="muted small">' + (planOk ? '✓ Plan ' + esc(g.from) + ' → ' + esc(g.to) + ' chargé.' : S.plan2.dayErr ? '<span style="color:var(--red)">' + esc(S.plan2.dayErr) + '</span>' : S.plan && S.plan.origin ? '<span style="color:var(--red)">Le plan chargé est ' + esc(S.plan.origin.icao) + ' → ' + esc(S.plan.destination.icao) + '.</span>' : (S.sbWatch ? '⏳ J’attends ton plan : clique sur « Generate Flight » dans SimBrief, il arrive tout seul.' : 'Le tracker récupère le plan que tu viens de générer.')) + '</div></div></li>' +
        '<li class="ok-' + (launched ? 1 : 0) + '"><span class="n">3</span><div><b>Lance le vol</b><div class="muted small">' + (launched ? '✓ Vol lancé : le tracker suit ' + esc(g.number) + ' ' + esc(g.from) + ' → ' + esc(g.to) + '.' : 'Dans MSFS, place ' + esc(g.reg || 'ton avion') + ' à ' + esc(g.from) + (planOk && S.waitStart ? ' : le suivi démarre tout seul' : '') + '. Pars vers ' + hhZ(g.depEst) + ' pour être à l’heure (15 min de marge à l’arrivée).') + '</div></div><span class="row">' + (launched || S.simOk ? '' : '<button class="btn small ghost" data-launchsim>▶ Lancer MSFS</button>') + '<button class="btn small ' + (planOk && !launched ? 'red' : 'ghost') + '" data-daygo>' + (launched ? 'Voir le vol' : 'Aller au tracker') + '</button></span></li></ol>');
  }
  if (g && !g.doneAt) { $('genList').innerHTML = '<p class="muted small" style="margin-top:16px">' + (S.gen.day ? 'Ta journée est en cours.' : 'Ton vol est prévu.') + ' Pour en choisir un autre, clique d’abord sur « ' + (S.gen.day ? 'Annuler la journée' : 'Annuler ce vol') + ' ».</p>'; return; }
  if (S.gen.mode === 'jour') { renderGenDay(cur, from); return; }
  // vols proposés
  const r = S.gen.res;
  $('planSub').textContent = cur ? 'Vols proposés pour ' + cur.reg + ' · ' + (GEN_CAT[S.gen.cat] || [''])[0].toLowerCase() + ' au départ de ' + from : 'Choisis ton avion et ton type de vol';
  if (!r) { $('genList').innerHTML = '<div class="card muted">Préparation des vols…</div>'; return; }
  if (!r.ok || !r.flights.length) { $('genList').innerHTML = '<div class="card empty">' + esc(r.error || 'Aucune destination ' + (GEN_CAT[S.gen.cat] || [''])[0].toLowerCase() + ' au départ de ' + from + ' pour cet avion. Choisis un autre type de vol.') + '</div>'; return; }
  const busy = cur && bookingOf(cur.reg) && !bookingOf(cur.reg).mine;
  const maxDuration=Number($('genDuration').value)||0;
  const displayed=r.flights.filter(f=>!maxDuration||(Number.isFinite(f.blockMin)&&f.blockMin<=maxDuration));
  if(!displayed.length){
    $('genList').innerHTML='<div class="card empty">Aucun des '+r.flights.length+' vols proposés ne correspond à la durée sélectionnée. Modifie la durée ou clique sur « Autres vols ».</div>';
    return;
  }
  $('genList').innerHTML = (S.gen.msg ? '<div class="gen-warn" style="margin-bottom:10px">' + esc(S.gen.msg) + '</div>' : '') + '<div class="flight-results-heading planning-board-title"><div><h2>03 · Tableau des départs</h2><span class="muted small">Suggestions virtuelles · heures UTC estimées</span></div><span class="muted small">'+displayed.length+'/'+r.flights.length+' itinéraires affichés</span></div><div class="gen-grid planning-departures">' + displayed.map((f,i) =>
    '<div class="card gen-f'+(i<3?' planning-recommended':'')+'"><div class="row between"><span class="n">' + esc(f.number) + '</span><span><span class="cat ' + esc(f.cat) + '">' + esc(GEN_CAT[f.cat][0]) + '</span>' + (f.toHub ? ' <span class="cat hub">🏠 Retour au hub</span>' : '') + '</span></div>' + (i<3?'<span class="planning-rec">Suggestion du jour</span>':'') + '<div class="planning-flight-aircraft">'+esc(cur?cur.reg:'')+' · '+esc(f.model||f.type||'')+'</div>' +
    '<div class="gen-route"><b>' + esc(f.from) + '</b><i></i><b>' + esc(f.to) + '</b></div><div class="gen-city">' + esc(f.fromName) + ' → ' + esc(f.toName) + '</div>' +
    '<div class="gen-facts">' + genTimes(f) + '<span><small>Durée</small>' + hm(f.blockMin) + '</span><span><small>Distance</small>' + fmt(f.distKm) + ' km</span></div>' +
    '<button class="btn small red" data-gentake="' + esc(f.key) + '"' + (busy || S.gen.busy ? ' disabled' : '') + '>Réserver ce vol</button></div>').join('') + '</div>' +
    (busy ? '<p class="muted small">' + esc(cur.reg) + ' est déjà pris : choisis l’autre avion ou attends qu’il soit libre.</p>' : '') +
    '<p class="muted small">' + r.total + ' destinations possibles · chaque vol part quand les deux aéroports sont ouverts, comme dans la réalité · « Autres vols » en haut pour un nouveau tirage.</p>';
}
// heures UTC (et locales en petit) ; « demain » si le vol part un autre jour
const dayTag = (ms) => { const d = new Date(ms).toDateString(), n = new Date(); const t = new Date(n.getTime() + 86400000).toDateString(); return d === n.toDateString() ? '' : d === t ? 'demain ' : new Date(ms).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric' }) + ' '; };
const genTimes = (f) => '<span><small>Départ</small>' + (dayTag(f.depEst) ? '<em class="gen-tom">' + dayTag(f.depEst) + '</em>' : '') + hhZ(f.depEst) + (f.depLocal ? '<small>' + f.depLocal + ' locale</small>' : '') + '</span>' +
  '<span><small>Arrivée</small>' + (dayTag(f.arrEst) && dayTag(f.arrEst) !== dayTag(f.depEst) ? '<em class="gen-tom">' + dayTag(f.arrEst) + '</em>' : '') + hhZ(f.arrEst) + (f.arrLocal ? '<small>' + f.arrLocal + ' locale</small>' : '') + '</span>';
// Airport-coordinate schematic, not a navigation route.
function planningRotationMap(legs) {
  if(!Array.isArray(legs)||!legs.length) return '';
  const valid=p=>Array.isArray(p)&&p.length===2&&Number.isFinite(p[0])&&Number.isFinite(p[1])&&Math.abs(p[0])<=90&&Math.abs(p[1])<=180;
  if(legs.some(l=>!valid(l.fromPos)||!valid(l.toPos)||!l.from||!l.to)) return '<div class="planning-map-note">Carte indisponible : coordonnées d’aéroport manquantes.</div>';
  if(legs.some((l,i)=>i&&(legs[i-1].to!==l.from||legs[i-1].toPos.some((v,j)=>v!==l.fromPos[j])))) return '<div class="planning-map-note">Carte indisponible : escales non continues.</div>';
  const pts=[{name:legs[0].from,p:legs[0].fromPos},...legs.map(l=>({name:l.to,p:l.toPos}))];
  const base=pts[0].p[1],xs=pts.map(q=>((q.p[1]-base+540)%360)-180),ys=pts.map(q=>q.p[0]);
  if(xs.some((x,i)=>i&&Math.abs(x-xs[i-1])>180)) return '<div class="planning-map-note">Carte indicative indisponible pour cette rotation.</div>';
  const minX=Math.min(...xs),maxX=Math.max(...xs),minY=Math.min(...ys),maxY=Math.max(...ys);
  const dx=Math.max(maxX-minX,.2),dy=Math.max(maxY-minY,.2);
  const points=pts.map((q,i)=>({name:q.name,x:64+(xs[i]-minX)/dx*592,y:48+(maxY-ys[i])/dy*104}));
  const labels=[...new Map(points.map(q=>[q.name,q])).values()];
  return '<figure class="planning-rotation-map"><figcaption>Carte indicative de la rotation · liaisons directes, non utilisables pour la navigation</figcaption><svg viewBox="0 0 720 200" role="img" aria-label="Liaisons géographiques indicatives de la rotation"><polyline points="'+points.map(q=>q.x+','+q.y).join(' ')+'" fill="none" stroke="#52b7e9" stroke-width="2.5" stroke-dasharray="7 4"/>'+labels.map(q=>'<circle cx="'+q.x+'" cy="'+q.y+'" r="5" fill="#fafafa" stroke="#52b7e9" stroke-width="2"/><text x="'+q.x+'" y="'+(q.y-12)+'" text-anchor="middle" fill="#f3f6ff" font-size="12" font-weight="700">'+esc(q.name)+'</text>').join('')+'</svg><div class="planning-rotation-chain">'+pts.map((q,i)=>'<span>'+esc(q.name)+'</span>'+(i<pts.length-1?'<b aria-hidden="true">→</b>':'')).join('')+'</div></figure>';
}
// Ma journée : les vols enchaînés, avec les escales, et un bouton pour tout prendre
function renderGenDay(cur, from) {
  const r = S.gen.dayRes;
  $('planSub').textContent = cur ? 'Journée de ' + cur.reg + ' · ' + (GEN_CAT[S.gen.cat] || [''])[0].toLowerCase() + ' au départ de ' + from : 'Choisis ton avion et ton type de vol';
  if (!r) { $('genList').innerHTML = '<div class="card muted">Préparation de ta journée…</div>'; return; }
  if (!r.ok) { $('genList').innerHTML = '<div class="card empty">' + esc(r.error || 'Impossible de composer une journée.') + '</div>'; return; }
  const busy = cur && bookingOf(cur.reg) && !bookingOf(cur.reg).mine;
  const turn = (a, b) => Math.round((b.depEst - a.arrEst) / 60000);
  $('genList').innerHTML = (S.gen.msg ? '<div class="gen-warn" style="margin:16px 0 0">' + esc(S.gen.msg) + '</div>' : '') +
    '<div class="card gen-day"><div class="row between wrap"><div><h2 style="margin:0">Ta rotation du jour avec ' + esc(cur.reg) + '</h2><div class="muted small">' + r.legs.length + ' vols · ' + hm(r.blockTotal) + ' de vol · de ' + hhZ(r.start) + ' à ' + hhZ(r.end) + ' · retour à ' + esc(r.from) + '</div></div>' +
    '<div class="row"><button class="btn ghost small" data-genother>Autre rotation</button><button class="btn red" data-gentakeday' + (busy || S.gen.busy ? ' disabled' : '') + '>Réserver la rotation</button></div></div>' + planningRotationMap(r.legs) +
    '<div class="gen-tl">' + r.legs.map((f, i) => (i ? '<div class="gen-turn">⏱ Escale à ' + esc(f.from) + ' : ' + hm(turn(r.legs[i - 1], f)) + '</div>' : '') +
      '<div class="gen-leg"><span class="i">' + (i + 1) + '</span><div class="m"><div><b>' + esc(f.number) + '</b> <span class="cat ' + esc(f.cat) + '">' + esc(GEN_CAT[f.cat][0]) + '</span>' + (f.toHub ? ' <span class="cat hub">🏠 Retour au hub</span>' : '') + '</div><div class="gen-route" style="font-size:18px"><b>' + esc(f.from) + '</b><i></i><b>' + esc(f.to) + '</b></div><div class="gen-city">' + esc(f.fromName) + ' → ' + esc(f.toName) + '</div></div>' +
      '<div class="gen-facts" style="grid-template-columns:repeat(4,110px)">' + genTimes(f) + '<span><small>Durée</small>' + hm(f.blockMin) + '</span><span><small>Distance</small>' + fmt(f.distKm) + ' km</span></div></div>').join('') + '</div>' +
    (busy ? '<p class="muted small">' + esc(cur.reg) + ' est déjà pris : choisis l’autre avion ou attends qu’il soit libre.</p>' : '<p class="muted small">L’avion reste réservé pour toi toute la journée. Chaque vol se coche tout seul une fois au parking, et Max prépare le suivant.</p>') + '</div>';
}
async function genTakeDay(legs, opts) {
  if(!serviceModel()?.authorized||!window.PilotService?.manualMode(serviceModel()?.mode))return;
  const own = genPlane(); if (!own || !legs.length) return;
  S.gen.busy = true; S.gen.msg = ''; renderPlanning();
  try {
    if (!(bookingOf(own.reg) || {}).mine) {
      const r = await afv.fleetTake(own.reg, legs[legs.length - 1].arrEst + 2 * 3600000);
      await loadBookings(true);
      if (!r || !r.ok) { S.gen.msg = (r && r.error) || 'Réservation de l’avion impossible.'; return; }
    }
    const d = await afv.genPickDay(legs.map((f) => Object.assign({}, f, { reg: own.reg })));
    S.gen.flight = d.flight; S.gen.day = d.day; S.gen.sheetOwn=!!d.flight;
    renderDayNext(false); loadInfosNext();
    const f = legs[0];
    maxSays((opts && opts.intro ? opts.intro + ' ' : '') + 'Ta journée est prête : ' + legs.length + (legs.length > 1 ? ' vols' : ' vol') + ' avec ' + sayPlane(own.reg, own.type) + '. On commence par ' + (f.toHub ? 'ramener l’avion au hub : ' : '') + f.number + ', ' + f.from + ' vers ' + f.to + ', départ prévu ' + sayTime(f.depEst) + '.');
    if (!(opts && opts.quiet)&&S.gen.flight){await loadHangar(true);await loadBookings(true);await generateServiceSheet(serviceExpected(S.gen.flight),true);} // uniquement après choix explicite
  } finally { S.gen.busy = false; renderPlanning(); }
}
// prendre un vol (générateur du planning équipage) : l'avion de la compagnie est réservé, puis SimBrief s'ouvre déjà rempli
async function genTake(f,exactReg='',opts={}) {
  if(!exactReg&&(!serviceModel()?.authorized||!window.PilotService?.manualMode(serviceModel()?.mode)))return;
  const own = exactReg?companyPlane(exactReg):planeFor(f) || genPlane();
  if(exactReg&&(!own||own.reg!==exactReg||own.type!==f.type||f.reg!==exactReg))return;
  S.gen.busy = true; S.gen.msg = ''; renderPlanning();
  try {
    if (own && !(bookingOf(own.reg) || {}).mine) {
      const r = await afv.fleetTake(own.reg, (f.arrEst || Date.now() + 6 * 3600000) + 2 * 3600000);
      await loadBookings(true);
      if (!r || !r.ok) { S.gen.msg = (r && r.error) || 'Réservation de l’avion impossible.'; return; }
    }
    S.gen.flight = await afv.genPick(Object.assign({}, f, { reg: own ? own.reg : '', dep: f.dep || new Date(f.depEst).toISOString().slice(11, 16), block: f.block || f.blockMin }));
    S.gen.sheetOwn=!!S.gen.flight;
    if (own) S.plan2.myReg = own.reg;
    renderDayNext(false); loadInfosNext();
    maxSays('C’est noté : ' + f.number + ', ' + f.from + ' vers ' + f.to + (own ? ' avec ' + sayPlane(own.reg, own.type) : '') + ', départ prévu ' + sayTime(f.depEst) + '.');
    if(!opts.deferDispatch&&S.gen.flight){await loadHangar(true);await loadBookings(true);await generateServiceSheet(serviceExpected(S.gen.flight),true);}
  } finally { S.gen.busy = false; renderPlanning(); }
}
document.addEventListener('click', async (e) => {
  const rg = e.target.closest('[data-genreg]'); if (rg) { S.plan2.myReg = rg.dataset.genreg; try { localStorage.setItem('lat.myReg', S.plan2.myReg); } catch (err) { /* rien */ } S.gen.from = null; S.gen.res = null; renderPlanning(); genLoad(); return; }
  const md = e.target.closest('[data-genmode]'); if (md) { S.gen.mode = md.dataset.genmode; renderPlanning(); genLoad(); return; }
  if (e.target.closest('[data-genother]')) { S.gen.seed++; genLoad(); return; }
  if (e.target.closest('[data-gentakeday]')) { if (S.gen.dayRes && S.gen.dayRes.ok) genTakeDay(S.gen.dayRes.legs); return; }
  const c = e.target.closest('[data-gencat]'); if (c && !c.disabled) { S.gen.cat = c.dataset.gencat; S.gen.res = null; renderPlanning(); genLoad(); return; }
  if (e.target.closest('[data-genfromreset]')) { S.gen.from = null; genLoad(); return; }
  const t = e.target.closest('[data-gentake]'); if (t) { const f = S.gen.res && S.gen.res.flights.find((x) => x.key === t.dataset.gentake); if (f) genTake(f); return; }
  if (e.target.closest('[data-gencancel]')) {
    const m=serviceModel(),f=m?.current;
    if(f?.kind==='assignment'&&f.localPrepared&&!f.reportAt&&f.depEst>Date.now()){await cancelOwnAssignment(f);return;}
    await cancelPlanned();return;
  }
});
document.addEventListener('change', (e) => {
  if (e.target && e.target.id === 'genFromSel') { S.gen.from = e.target.value; genLoad(); }
});
afv.on('gen:changed', (g) => {
  S.gen.flight = g.flight; S.gen.day = g.day; S.gen.sheetOwn=g.ownConfirmed===true; renderPlanning(); renderDayNext(false); loadInfosNext();
  if (g.dayDone) setTimeout(() => maxSays('Journée terminée, bravo ! Je l’ai retirée de ton planning : tu peux en choisir une nouvelle quand tu veux.'), 6000);
});
function filterGenAircraft(){
  const q=flightSearchNormalize($('genAircraftSearch').value).split(/\s+/).filter(Boolean);
  const items=[...$('genPlanes').querySelectorAll('[data-genreg]')];
  let visible=0;let selected='';
  for(const item of items){
    const match=q.every(word=>flightSearchNormalize(item.textContent).includes(word));
    item.hidden=!match;
    if(match)visible++;
    if(item.getAttribute('aria-pressed')==='true')selected=item.dataset.genreg;
  }
  $('genAircraftCount').textContent=items.length?visible+'/'+items.length+' avions affichés'+(selected?' · Sélection actuelle : '+selected:''):'Flotte en cours de chargement…';
}
$('genAircraftSearch').addEventListener('input',filterGenAircraft);
$('genDuration').addEventListener('change',renderPlanning);
$('btnPlanRefresh').addEventListener('click', () => { S.gen.seed++; genLoad(); });
// l'heure de départ conseillée avance avec le temps : nouveau tirage toutes les 10 minutes si l'écran est affiché
setInterval(() => { if ($('tab-planning').classList.contains('on') && $('serviceLegacy')?.open) genLoad(); }, 10 * 60 * 1000);

// Max, rubrique « Ma journée » : avec l'avion choisi, un seul vol ou toute sa journée à respecter ?
const hhZ = (ms) => ms ? new Date(ms).toISOString().slice(11, 16) + 'Z' : 'heure inconnue';
const sayTime = (ms) => ms ? (+new Date(ms).toISOString().slice(11, 13)) + ' heures ' + new Date(ms).toISOString().slice(14, 16) + ' UTC' : '';

// ---------------- briefing de Max (après le chargement du plan SimBrief) ----------------
// Décode un METAR en français : vent, visibilité, nuages, température, QNH.
function decodeMetar(m) {
  const r = { raw: m || '' };
  if (!m) return r;
  const w = /\b(\d{3}|VRB)(\d{2,3})(?:G(\d{2,3}))?KT\b/.exec(m);
  if (w) { r.windTxt = (w[1] === 'VRB' ? 'variable' : 'du ' + w[1] + '°') + ' · ' + (+w[2]) + ' kt' + (w[3] ? ', rafales ' + (+w[3]) + ' kt' : ''); r.windDir = w[1] === 'VRB' ? null : +w[1]; r.windKt = +w[2]; r.gust = w[3] ? +w[3] : null; }
  if (/\bCAVOK\b/.test(m)) r.visTxt = 'CAVOK (> 10 km)';
  else { const v = /\s(\d{4})\s/.exec(m); if (v) r.visTxt = (+v[1] >= 9999 ? 'plus de 10 km' : (+v[1] >= 1000 ? (+v[1] / 1000).toLocaleString('fr-FR') + ' km' : +v[1] + ' m')); }
  const cl = [...m.matchAll(/\b(FEW|SCT|BKN|OVC)(\d{3})(CB|TCU)?\b/g)].map((c) => ({ FEW: 'quelques nuages', SCT: 'nuages épars', BKN: 'nuages fragmentés', OVC: 'couvert' }[c[1]] + ' à ' + (+c[2] * 100).toLocaleString('fr-FR') + ' ft' + (c[3] ? ' (' + c[3] + ')' : '')));
  if (cl.length) r.cloudTxt = cl.join(', '); else if (/\b(NSC|SKC|CLR|NCD)\b/.test(m)) r.cloudTxt = 'pas de nuages significatifs';
  const t = /\b(M?\d{2})\/(M?\d{2})\b/.exec(m); if (t) r.temp = +t[1].replace('M', '-');
  const q = /\bQ(\d{4})\b/.exec(m); const a = /\bA(\d{4})\b/.exec(m);
  if (q) r.qnh = 'QNH ' + q[1]; else if (a) r.qnh = 'altimètre ' + a[1].slice(0, 2) + ',' + a[1].slice(2) + ' inHg';
  const wx = { RA: 'pluie', SN: 'neige', TS: 'orage', FG: 'brouillard', BR: 'brume', DZ: 'bruine', SH: 'averses', GR: 'grêle' };
  const ph = Object.keys(wx).filter((k) => new RegExp('(^|\\s)[-+]?(VC)?[A-Z]*' + k + '[A-Z]*(\\s|$)').test(m)).map((k) => wx[k]);
  if (ph.length) r.wxTxt = [...new Set(ph)].join(', ');
  return r;
}
// Composante de vent de travers et de face pour une piste (ex. « 08L » → cap 080°)
function windOnRunway(met, rwy) {
  const n = /^(\d{2})/.exec(rwy || '');
  if (!n || met.windDir == null || met.windKt == null) return '';
  const diff = (met.windDir - (+n[1] * 10)) * Math.PI / 180;
  const head = Math.round(met.windKt * Math.cos(diff)), cross = Math.abs(Math.round(met.windKt * Math.sin(diff)));
  return (head >= 0 ? 'face ' + head : 'arrière ' + (-head)) + ' kt · travers ' + cross + ' kt';
}
// Plan avec la météo réelle actuelle (METAR en direct, toutes les 10 minutes) à la place de celle du dossier SimBrief,
// figée au moment où le plan a été généré. Sans connexion : on garde celle de SimBrief.
function livePlan(pl) {
  pl = pl || S.plan; if (!pl) return pl;
  const W = S.briefWx && S.briefWx.key === planKey(pl) ? S.briefWx : null;
  if (!W) return pl;
  return Object.assign({}, pl, { metarDep: (W.dep && W.dep.raw) || pl.metarDep, metarArr: (W.arr && W.arr.raw) || pl.metarArr, metarAltn: (W.alt && W.alt.raw) || pl.metarAltn });
}
// Briefing en direct : METAR actuels (aviationweather.gov, toutes les 10 min), pistes en service
// et, pendant le vol, la situation de l'avion. Sans connexion, on garde la météo du dossier SimBrief.
S.briefWx = null;
async function refreshBriefWx(pl, force) {
  if (!pl || !pl.origin) return;
  const key = planKey(pl), W = S.briefWx;
  if (!force && W && W.key === key && Date.now() - W.at < 10 * 60000) return;
  const ids = [pl.origin.icao, pl.destination.icao, pl.alternate && pl.alternate.icao].filter(Boolean);
  let list = null; try { list = await afv.getMetar(ids); } catch (e) { list = null; }
  if (!list || planKey(S.plan) !== key) return;
  const by = Object.fromEntries(list.filter((m) => m && m.raw).map((m) => [m.icao, m]));
  S.briefWx = { key, at: Date.now(), dep: by[pl.origin.icao] || null, arr: by[pl.destination.icao] || null, alt: pl.alternate && by[pl.alternate.icao] || null };
  if (briefVisible()) renderBriefing(S.plan, false, true);
}
setInterval(() => {
  if (!briefVisible() || !S.plan) return;
  refreshBriefWx(S.plan, false);
  if (S.flight) renderBriefing(S.plan, false, true); // situation de l'avion
}, 30000);
// Pistes fermées par NOTAM (dossier SimBrief) : départ, arrivée, dégagement
S.closed = null;
async function loadClosed(pl) {
  if (!pl || !pl.origin) return null;
  const key = planKey(pl);
  if (S.closed && S.closed.key === key) return S.closed;
  let d = null; try { d = await afv.notamsClosed(pl); } catch (e) { d = null; }
  if (!d || planKey(S.plan) !== key) return null;
  S.closed = Object.assign({ key }, d);
  return S.closed;
}
const closedTxt = (c) => !c ? '' : (c.source === 'live' ? '' : '(dossier SimBrief) ') + (!c.list.length ? (c.notams ? 'aucune' : 'pas de NOTAM reçu') : c.list.map((x) => x.rwy + (x.partial ? ' (en partie ou à certaines heures)' : '') + (x.to ? ' jusqu’au ' + new Date(x.to).toISOString().slice(8, 10) + '/' + new Date(x.to).toISOString().slice(5, 7) + ' ' + new Date(x.to).toISOString().slice(11, 16) + 'Z' : '')).join(', '));
function showBriefing(pl, auto) {
  if (!pl) return;
  renderBriefing(pl, auto);
  refreshLatClearance();
  loadClosed(pl).then((c) => { if (c && briefVisible()) renderBriefing(S.plan, false, true); });
  refreshAutobrake().then((a) => { if (a && briefVisible()) renderBriefing(S.plan, false, true); });
  Promise.all([refreshDepAdvice(false), refreshArrAdvice(false)]).then(() => { if (briefVisible()) renderBriefing(S.plan, false, true); }).catch(() => {}); // SID / STAR pour la piste en service
  refreshBriefWx(pl, false);
  if (!pl.demo && (!S.pistes || S.pistes.for !== planKey(pl))) refreshPistes(false, false).then(() => { if (briefVisible()) renderBriefing(S.plan, false, true); });
}
function renderBriefing(pl, auto, quiet) {
  if (!pl) return;
  const W = S.briefWx && S.briefWx.key === planKey(pl) ? S.briefWx : null;
  const obs = (m) => m && m.obsMs && isFinite(m.obsMs) ? ' · observé à ' + new Date(m.obsMs).toISOString().slice(11, 16) + 'Z' : '';
  const dep = decodeMetar((W && W.dep && W.dep.raw) || pl.metarDep), arr = decodeMetar((W && W.arr && W.arr.raw) || pl.metarArr), alt = decodeMetar((W && W.alt && W.alt.raw) || pl.metarAltn);
  const src = (m) => m ? 'En direct' + obs(m) : pl.latDispatch?'LAT Dispatch · aviationweather.gov':'Dossier SimBrief';
  // pistes : celles en service maintenant si on les connaît, sinon celles du plan
  const PS = S.pistes && S.pistes.for === planKey(pl) ? S.pistes : null;
  const CL = S.closed && S.closed.key === planKey(pl) ? S.closed : null;
  const departure = departureChoice(pl);
  const arrival = assignedArrival(pl);
  const rwDep = departure.rwy, rwArr = arrRunway();
  const blocked = blockedArrival(pl);
  const safeIcao = (s) => /^[A-Z0-9]{4}$/.test(s || '') ? s : '?';
  const safeRwy = (s) => /^(?:0[1-9]|[12][0-9]|3[0-6])[LRC]?$/.test(s || '') ? s : '?';
  const depSource = departure.provenance ? departure.source + ' · ' + departure.provenance : departure.source;
  const arrSource = blocked ? 'piste ATC retirée' : arrival ? MaxDeparture.arrivalLabel(arrival) : arrChoice() ? 'choix pilote' : PS?.arr?.rwy ? 'estimation' : 'simbrief';
  const pisteDecision = 'briefing départ ' + safeIcao(pl.origin.icao) + ' ' + safeRwy(rwDep) + ' (' + depSource + ') · arrivée ' + safeIcao(pl.destination.icao) + ' ' + safeRwy(rwArr) + ' (' + arrSource + ')';
  if (S.lastPisteDecision !== pisteDecision) { S.lastPisteDecision = pisteDecision; afv.journalAdd('pistes', pisteDecision); }
  const why = (d) => d && d.source === 'trafic' ? 'd’après le trafic réel' : d && d.source === 'vent' ? 'la plus face au vent' : d && d.source === 'sens' ? 'NOTAM / sens de piste' : '';
  const rwTxt = (cur, plan, d) => !cur ? '' : !PS || !d || !d.rwy ? cur + ' (plan SimBrief)' : cur + ' en service' + (why(d) ? ', ' + why(d) : '') + (plan && plan !== cur ? ' · ton plan : ' + plan : '');
  const li = (k, v) => v || v === 0 ? '<div class="li"><span>' + k + '</span><span>' + esc(v) + '</span></div>' : '';
  // SID et STAR : celle donnée par le contrôle (BeyondATC), sinon celle conseillée pour la piste en service, sinon celle du plan
  const depPiste = !rwDep ? '' : departure.source === 'estimation' ? rwDep + ' (estimation · ' + (why(PS?.dep) || 'piste en service') + ')' :
    rwDep + ' (' + (departure.source === 'simbrief' ? 'plan SimBrief' : depSource) + ')';
  const sidTxt = p => MaxDeparture.sidLabel(p, departure, atcSid(), depAdvice()?.adv?.sid?.name);
  const starTxt = (p, rw) => {
    if (blocked) return 'Attendre la nouvelle piste ATC';
    if (arrival?.star) return arrival.star + ' (annoncée par l’ATC LAT)';
    if (arrival && MaxDeparture.runway(p.destination.rwy) !== arrival.rwy) return 'Non annoncée pour cette piste';
    const A = S.arrAdv && S.arrAdv.key === planKey(p) && S.arrAdv.rwy === rw ? S.arrAdv : null, adv = A && A.adv && A.adv.star ? A.adv.star.name : '';
    if (adv && (!p.star || adv.toUpperCase() !== p.star.toUpperCase())) return adv + ' (pour la piste ' + (A.rwy || rw) + (p.star ? ', ton plan : ' + p.star : '') + ')';
    return p.star ? p.star + ' (plan SimBrief)' : '';
  };
  const ete = pl.eteSec ? Math.floor(pl.eteSec / 3600) + ' h ' + String(Math.round(pl.eteSec % 3600 / 60)).padStart(2, '0') : '';
  const fl = pl.cruiseAlt ? 'FL' + String(Math.round(pl.cruiseAlt / 100)).padStart(3, '0') : '';
  const t = (kg) => kg ? fmt(kg / 1000, 1) + ' t' : '';
  const steps = (pl.steps || []).map((s) => 'FL' + Math.round(s.alt / 100) + ' à ' + s.ident).join(', ');
  const wind = pl.avgWindComp ? (pl.avgWindComp > 0 ? 'vent arrière moyen ' + pl.avgWindComp + ' kt' : 'vent de face moyen ' + (-pl.avgWindComp) + ' kt') : '';
  // conseils de Max selon la météo
  const tips = [];
  if (dep.gust || arr.gust) tips.push('Rafales annoncées : garde de la marge de vitesse en approche.');
  const xw = (met, rwy) => { const w = windOnRunway(met, rwy); const c = /travers (\d+)/.exec(w); return c ? +c[1] : 0; };
  if (xw(arr, rwArr) >= 15) tips.push('Vent de travers sensible à l’arrivée : prépare un atterrissage en crabe.');
  if ((arr.wxTxt || '').match(/orage|neige|brouillard/) || (dep.wxTxt || '').match(/orage|neige|brouillard/)) tips.push('Phénomènes significatifs dans le METAR : vérifie bien le carburant de dégagement.');
  for (const [c, where] of [[CL && CL.dep, 'au départ'], [CL && CL.arr, 'à l’arrivée'], [CL && CL.altn, 'au dégagement']]) {
    const full = c ? c.list.filter((x) => !x.partial) : [];
    if (full.length) tips.push('Piste' + (full.length > 1 ? 's' : '') + ' fermée' + (full.length > 1 ? 's' : '') + ' ' + where + ' (' + c.icao + ') : ' + full.map((x) => x.rwy).join(', ') + '.');
  }
  if (dep.temp != null && dep.temp <= 3) tips.push('Températures basses au départ : pense à l’antigivrage.');
  if (!tips.length) tips.push(pl.metarDep&&pl.metarArr?'METAR sans difficulté particulière.':'Météo incomplète : vérifie les observations avant le vol simulé.');
  // arrivée : sur quelle piste atterrir, et quelle approche choisir (ILS, RNAV, VOR…) d'après le simulateur et la météo
  {
    const A = S.arrAdv && S.arrAdv.key === planKey(pl) && S.arrAdv.rwy === rwArr && S.arrAdv.adv ? S.arrAdv : null, ad = A ? A.adv : null;
    const rw = (ad && ad.rwy) || rwArr;
    const WHY = { ILS: 'la plus précise : elle te guide en latéral et en vertical jusqu’aux minimums les plus bas', RNAV: 'guidage GPS, latéral et vertical avec le profil du FMS', VOR: 'approche classique, sans guidage vertical : surveille bien ta pente', NDB: 'approche classique, la moins précise', LOC: 'guidage latéral seulement' };
    if (rw) {
      let t = arrival ? 'Arrivée : piste ' + rw + ' (' + MaxDeparture.arrivalLabel(arrival) + ').' : 'Arrivée : piste indicative ' + rw + (PS && PS.arr && PS.arr.rwy === rw ? ' (en service' + (why(PS.arr) ? ', ' + why(PS.arr) : '') + ')' : arrChoice() === rw ? ' (ton choix)' : ' (plan SimBrief)') + '.';
      if (ad && ad.approach) {
        t += ' Approche conseillée : ' + ad.approach.label + (WHY[ad.approach.kind] ? ', ' + WHY[ad.approach.kind] : '') + '.';
        { // BARO d'approche calculé par Max : altitude de la piste (simulateur), sinon de l'aéroport (SimBrief), + hauteur de décision du type d'approche
          const H = { ILS: 200, RNAV: 250, VOR: 400, LOC: 400, NDB: 450 }, el = pl.destination && pl.destination.elev;
          const b = ad.baro || (Number.isFinite(el) ? { ft: Math.ceil((el + (H[ad.approach.kind] || 400)) / 10) * 10, thrFt: el, h: H[ad.approach.kind] || 400, apt: true } : null);
          if (b) t += ' BARO pour le MCDU (PERF APPR) : ' + fmt(b.ft) + ' ft (' + (b.apt ? 'aéroport' : 'piste ' + rw) + ' à ' + fmt(b.thrFt) + ' ft + ' + b.h + ' ft pour une approche ' + ad.approach.kind + '), vérifie-le sur la carte d’approche.';
        }
        if (ad.ils && ad.ils.freq) t += ' ILS ' + ad.ils.freq.toFixed(2).replace('.', ',') + (ad.ils.course != null ? ', axe ' + String(Math.round(ad.ils.course) % 360 || 360).padStart(3, '0') : '') + '.';
        if (ad.better) t += ' Attention, ' + (ad.low ? 'météo sous les minimums' : 'météo limite') + ' pour une approche ' + ad.approach.kind + ' : la piste ' + ad.better + ' a un ILS, elle serait plus sûre.';
        else if (ad.low && ad.approach.kind !== 'ILS') t += ' Attention, météo sous les minimums habituels d’une approche ' + ad.approach.kind + ' : prévois le dégagement.';
      } else if (ad && ad.known) t += ' Je ne trouve pas d’approche pour cette piste dans le simulateur.';
      else t += ' Pour te conseiller l’approche (ILS, RNAV, VOR…), il me faut le simulateur lancé avec ton avion.';
      tips.push(t);
    }
  }
  $('briefSub').textContent = (pl.callsign || pl.flightNumber || '') + ' · ' + pl.origin.icao + ' → ' + pl.destination.icao + (pl.schedOut ? ' · départ prévu ' + new Date(pl.schedOut).toISOString().slice(11, 16) + 'Z' : '');
  // pendant le vol : situation de l'avion comparée au plan
  let liveSec = '';
  if (S.flight && S.flight.mode !== 'demo' && S.lastT) {
    const T = S.lastT, o = S.ops || {};
    const lvl = T.alt >= 18000 ? 'FL' + String(Math.round(T.alt / 100)).padStart(3, '0') : fmt(Math.round(T.alt / 10) * 10) + ' ft';
    const fuelGap = o.fuelPlan != null && T.fuelKg != null ? T.fuelKg - o.fuelPlan : null;
    const nextStep = (pl.steps || []).find((st) => T.alt < st.alt - 300);
    liveSec = '<div class="sec full"><h4>En direct · ' + esc(S.phase != null ? PHASES[S.phase] : 'en vol') + '</h4>' +
      li('Altitude', lvl + (T.vs > 300 ? ', en montée' : T.vs < -300 ? ', en descente' : '')) + li('Vitesse sol', T.gs != null ? Math.round(T.gs) + ' kt' : '') +
      li('Vent actuel', T.windKt != null ? 'du ' + String(Math.round(T.windDir || 0)).padStart(3, '0') + '° · ' + Math.round(T.windKt) + ' kt' : '') +
      li('Distance restante', o.remaining != null ? fmt(o.remaining) + ' NM' : '') + li('Arrivée estimée', o.eta ? hhZ(o.eta) : '') +
      li('Prochain point', o.next ? o.next.ident : '') + li('Prochain palier', nextStep ? 'FL' + Math.round(nextStep.alt / 100) + ' à ' + nextStep.ident : '') +
      li('TOD', S.lastTod && S.lastTod.passed && S.phase != null && S.phase < 5 ? 'passé' : S.lastTod && S.lastTod.distNm != null && S.phase != null && S.phase < 5 ? fmt(S.lastTod.distNm) + ' NM' + (S.lastTod.minutes != null ? ' · ' + Math.round(S.lastTod.minutes) + ' min' : '') : '') +
      li('Carburant à bord', T.fuelKg != null ? t(T.fuelKg) + (fuelGap != null ? ' (' + (fuelGap >= 0 ? '+' : '−') + fmt(Math.abs(fuelGap) / 1000, 1) + ' t / plan)' : '') : '') + '</div>';
    if (fuelGap != null && fuelGap < -1000 && /sans difficulté/.test(tips[0])) tips.shift();
    if (fuelGap != null && fuelGap < -1000) tips.unshift('Carburant sous le plan de ' + fmt(-fuelGap / 1000, 1) + ' t : surveille la consommation et ton dégagement.');
  }
  $('briefBody').innerHTML = liveSec +
    '<div class="sec"><h4>Le vol</h4>' + li('Indicatif', pl.callsign) + li('Appareil', [pl.aircraft, pl.registration].filter(Boolean).join(' · ')) + li('Passagers', pl.pax) + li('Masse sans carburant', t(pl.zfwKg)) + li('Masse au décollage', t(pl.towKg)) + li('Cost index', pl.costIndex) + '</div>' +
    '<div class="sec"><h4>Route et carburant</h4>' + li('Croisière', fl) + li('Paliers', steps) + li('Distance', pl.distanceNm ? fmt(pl.distanceNm) + ' NM' : '') + li('Temps de vol', ete) + li('Vent en route', wind) + li('Carburant au départ', t(pl.fuelPlanKg)) + '</div>' +
    '<div class="sec"><h4>Départ · ' + esc(pl.origin.icao) + '</h4>' + li('Aéroport', pl.origin.name) + li('Météo', src(W && W.dep)) + li('Piste', depPiste) + li('SID', sidTxt(pl)) +
      li('Estimation', assignedDeparture(pl) && PS?.dep?.rwy && PS.dep.rwy !== rwDep ? PS.dep.rwy + ' (' + (why(PS.dep) || 'piste en service') + ')' : '') + li('Pistes fermées (NOTAM)', closedTxt(CL && CL.dep)) + li('Vent', dep.windTxt) + li('Sur la piste', windOnRunway(dep, rwDep)) + li('Visibilité', dep.visTxt) + li('Nuages', dep.cloudTxt) + li('Temps présent', dep.wxTxt) + li('Température', dep.temp != null ? dep.temp + ' °C' : '') + li('Pression', dep.qnh) + '</div>' +
    '<div class="sec"><h4>Arrivée · ' + esc(pl.destination.icao) + '</h4>' + li('Aéroport', pl.destination.name) + li('Météo', src(W && W.arr)) + li('Piste', blocked ? 'Piste ' + blocked.rwy + ' retirée, nouvelle piste non annoncée' : arrival ? rwArr + ' (' + MaxDeparture.arrivalLabel(arrival) + ')' : arrChoice() ? arrChoice() + ' (ton choix' + (PS && PS.arr && PS.arr.rwy && PS.arr.rwy !== arrChoice() ? ', en service : ' + PS.arr.rwy : '') + (pl.destination.rwy && pl.destination.rwy !== arrChoice() ? ', plan SimBrief : ' + pl.destination.rwy : '') + ')' : rwTxt(rwArr, pl.destination.rwy, PS && PS.arr)) + li('STAR', starTxt(pl, rwArr)) + li('Pistes fermées (NOTAM)', closedTxt(CL && CL.arr)) + li('Autobrake conseillé', S.abAdvice ? (S.abAdvice.level === 'MED' ? 'MEDIUM' : 'LOW') + ' (' + S.abAdvice.why + ')' : '') + li('Vent', arr.windTxt) + li('Sur la piste', windOnRunway(arr, rwArr)) + li('Visibilité', arr.visTxt) + li('Nuages', arr.cloudTxt) + li('Temps présent', arr.wxTxt) + li('Température', arr.temp != null ? arr.temp + ' °C' : '') + li('Pression', arr.qnh) + '</div>' +
    (pl.alternate && pl.alternate.icao ? '<div class="sec full"><h4>Dégagement · ' + esc(pl.alternate.icao) + '</h4>' + li('Aéroport', pl.alternate.name) + li('Météo', [alt.windTxt, alt.visTxt, alt.cloudTxt, alt.wxTxt].filter(Boolean).join(' · ')) + li('Pistes fermées (NOTAM)', closedTxt(CL && CL.altn)) + li('Source', src(W && W.alt)) + '</div>' : '') +
    '<div class="sec full"><h4>Le conseil de Max</h4><div class="say">' + tips.map(esc).join('<br>') + '</div></div>';
  // texte lu par Max
  const say = ['Briefing du vol ' + (pl.callsign || '') + ', de ' + (pl.origin.name || pl.origin.icao) + ' vers ' + (pl.destination.name || pl.destination.icao) + '.'];
  if (rwDep) say.push('Départ piste ' + rwDep + (assignedDeparture(pl) ? ' selon le contrôle' : departure.source === 'estimation' ? ' estimée' : ' selon SimBrief') + (dep.windTxt ? ', vent ' + dep.windTxt.replace('du ', 'du ').replace(' · ', ' pour ') : '') + (dep.qnh ? ', ' + dep.qnh : '') + '.');
  if (departure.source === 'clairance ATC LAT' && departure.sid) say.push('Départ ' + departure.sid + ' selon la clairance.');
  if (fl) say.push('Croisière ' + fl + (ete ? ', ' + ete.replace(' h ', ' heure ').replace(/ 0(\d)$/, ' $1') + ' minutes de vol' : '') + '.');
  if (steps) say.push('Paliers prévus : ' + steps + '.');
  if (rwArr) say.push('Arrivée piste ' + rwArr + (arrival ? ' selon le contrôle' : ' à confirmer par le contrôle') + (arr.windTxt ? ', vent ' + arr.windTxt.replace(' · ', ' pour ') : '') + (arr.qnh ? ', ' + arr.qnh : '') + '.');
  if (pl.alternate && pl.alternate.icao) say.push('Dégagement ' + (pl.alternate.name || pl.alternate.icao) + '.');
  if (pl.fuelPlanKg) say.push('Carburant au départ ' + fmt(pl.fuelPlanKg / 1000, 1) + ' tonnes.');
  say.push(tips[0] + ' Bon vol commandant !');
  S.briefSay = say.join(' ').replace(/kt/g, 'nœuds').replace(/°/g, ' degrés');
  if (S.briefDetached) afv.briefPush({ sub: $('briefSub').textContent, html: $('briefBody').innerHTML, talking: !!S.briefTalking }); // fenêtre détachée, au-dessus du simu
  if (quiet) return;
  $('briefModal').hidden = false;
  $('btnBriefing').hidden = false;
  // le briefing reste dans sa fenêtre : le petit Max (copilote par-dessus le simulateur) ne le dit pas ; « Écouter Max » le lit à la demande
}
$('btnBriefClose').addEventListener('click', () => { $('briefModal').hidden = true; });
// briefing détaché : il s'ouvre dans une petite fenêtre par-dessus le simulateur et se met à jour en direct
function briefVisible() { return !$('briefModal').hidden || !!S.briefDetached; }
$('btnBriefDetach').addEventListener('click', () => {
  S.briefDetached = true; $('briefModal').hidden = true; afv.briefOpen();
  if (S.plan) renderBriefing(S.plan, false, true);
});
afv.on('brief:closed', (kind) => { if (kind === 'vol') { S.volDetached = false; $('btnVolDetach').textContent = 'Détacher (dans le simu)'; } else S.briefDetached = false; });

// tracker de vol détaché : petite fenêtre par-dessus le simulateur, avec le temps restant avant le TOD
$('btnVolDetach').addEventListener('click', () => {
  if (S.volDetached) { afv.briefAction({ kind: 'vol', type: 'close' }); return; }
  S.volDetached = true; $('btnVolDetach').textContent = 'Fermer la fenêtre détachée'; afv.briefOpen('vol'); pushVol(true);
});
function volTodBlock() {
  const ph = S.phase, tod = S.lastTod;
  if (!S.plan || !S.plan.destination) return ['TOD', '—', 'Charge un plan SimBrief pour avoir le TOD.', true];
  if ((ph != null && ph >= 5) || (tod && tod.passed)) return ['TOD', 'TOD passé', 'descente en cours', true];
  if (!tod || tod.distNm == null) return ['TOD', '—', 'Le calcul commence après le décollage.', true];
  const m = tod.minutes != null ? Math.max(0, Math.round(tod.minutes)) : null;
  const v = m == null ? fmt(tod.distNm) + ' NM' : m >= 60 ? Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0') : m + ' min';
  return ['AVANT LE TOD', v, fmt(tod.distNm) + ' NM avant le début de la descente', false];
}
function pushVol(force) {
  if (!S.volDetached) return;
  const now = Date.now();
  if (!force && now - (S.volPushAt || 0) < 1000) return;
  S.volPushAt = now;
  const o = S.ops, t = S.lastT || (o && o.t), pl = S.plan;
  const sub = [(pl && (pl.callsign || pl.flightNumber)) || (S.flight ? 'Vol libre' : ''), pl && pl.origin ? pl.origin.icao + ' → ' + pl.destination.icao : '', S.phase != null ? PHASES[S.phase] : ''].filter(Boolean).join(' · ');
  if (!S.flight) { afv.briefPush({ kind: 'vol', sub, html: '<div class="bw-empty">Démarre le suivi dans le tracker.</div>' }); return; }
  const [k, v, sTxt, done] = volTodBlock();
  const par = t ? [['ALT', t.alt >= 18000 ? 'FL' + Math.round(t.alt / 100) : fmt(t.alt) + ' ft'], ['IAS', fmt(t.ias) + ' kt'], ['GS', fmt(t.gs) + ' kt'], ['V/S', (t.vs > 0 ? '+' : '') + fmt(t.vs)], ['CAP', fmt(t.hdg) + '°'], ['FUEL', fmt(t.fuelKg / 1000, 1) + ' t']] : [];
  const arr = o && o.remaining != null ? fmt(o.remaining) + ' NM restants' + (o.eta ? ' · arrivée vers ' + hhZ(o.eta) : '') : '';
  const html = '<div class="vt' + (done ? ' done' : '') + '"><div class="k">' + esc(k) + '</div><div class="n">' + esc(v) + '</div><div class="s">' + esc(sTxt) + '</div></div>' +
    (par.length ? '<div class="vg">' + par.map(([a, b]) => '<div><div class="k">' + a + '</div><div class="v">' + esc(b) + '</div></div>').join('') + '</div>' : '') +
    (arr ? '<div class="va"><b>' + esc(pl && pl.destination ? pl.destination.icao : 'Arrivée') + '</b> · ' + esc(arr) + '</div>' : '');
  afv.briefPush({ kind: 'vol', sub, html });
}
// « Écouter » lit le briefing une fois ; pendant la lecture le bouton devient « Arrêter » et coupe la voix
function briefListenUi() {
  $('btnBriefListen').textContent = S.briefTalking ? 'Arrêter la voix' : 'Écouter Pierre';
  if (S.briefDetached) afv.briefPush({ sub: $('briefSub').textContent, html: $('briefBody').innerHTML, talking: !!S.briefTalking });
}
function briefListen() {
  if (S.briefTalking) { S.briefTalking = 0; maxStop(); briefListenUi(); return; }
  if (!S.briefSay) return;
  maxStop();
  const id = S.briefTalking = Date.now();
  briefListenUi();
  maxSpeak(S.briefSay, true, () => { if (S.briefTalking === id) { S.briefTalking = 0; briefListenUi(); } });
}
afv.on('brief:listen', briefListen);
$('btnBriefListen').addEventListener('click', briefListen);
$('btnBriefing').addEventListener('click', () => showBriefing(S.plan, false));

// Navigation principale et recherche gérées par identity-shell.js, sans menu latéral.
// « Démarrer un vol » : un seul clic charge le dernier plan SimBrief puis démarre le suivi.
let goFlyBusy = false;
async function goFly() {
  showTab('vol');
  if (S.flight || goFlyBusy) return;
  goFlyBusy = true;
  try {
    await loadPlanForStart();
    if (!S.simOk) { waitForSim(); return; }
    await startFlight('sim');
  } finally { goFlyBusy = false; }
}
// Charge le dernier plan SimBrief (si le pilote a un identifiant SimBrief) ; garde l'ancien plan en cas d'échec.
async function loadPlanForStart() {
  if(S.plan?.latDispatch&&S.gen?.sheetOwn&&exactServicePlan(S.plan,S.gen.flight)&&samePlan(S.plan,S.gen.flight))return false;
  if (!S.store || !S.store.settings.simbrief) return false;
  $('sbMsg').textContent = 'Chargement de ton dernier plan SimBrief…';
  try {
    if(S.freeFlight&&!await refreshFreeAccess())throw Error('Affectations personnelles non vérifiées.');
    const p = await afv.loadSimbrief();
    if(S.flight)return false;
    if(completedOfp(p)){S.rotationBlocked=true;$('sbMsg').textContent='Ce plan a déjà été volé. Génère le dossier SimBrief de la prochaine rotation.';return false;}
    const fit = planFitsPlanning(p);
    if (!fit.ok) { $('sbMsg').textContent = fit.why; dropPlanIfNotPlanned(); return false; }
    const changed = !S.plan || planKey(S.plan) !== planKey(p) || S.plan.callsign !== p.callsign;
    S.rotationBlocked=false; S.plan = p;
    $('sbMsg').textContent = 'Plan chargé : ' + (p.callsign ? p.callsign + ' · ' : '') + p.origin.icao + ' → ' + p.destination.icao + '.';
    renderPlan(); renderDayNext(false); renderMissionHint();
    return changed;
  } catch (e) {
    $('sbMsg').textContent = (S.plan ? 'Plan SimBrief non rechargé, je garde celui déjà chargé. ' : 'Plan SimBrief non chargé : le vol sera suivi sans plan. ') + String((e && e.message) || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
    return false;
  }
}
$('btnGoFly').addEventListener('click', goFly);
// Clic avant d'être dans le simu : le suivi démarre tout seul dès que l'avion est prêt dans MSFS
// (simulateur connecté, avion posé au départ du plan ; sans plan, avion posé quelque part depuis quelques secondes).
function waitForSim() {
  S.waitStart = { since: 0 };
  $('startMsg').innerHTML = 'En attente du simulateur… Le suivi démarrera tout seul dès que ton avion sera prêt' + (S.plan ? ' à ' + esc(S.plan.origin.icao) : '') + ' dans MSFS. <button class="linkbtn" data-waitcancel>Annuler</button>';
  maxSays('Plan prêt. Je démarre le suivi tout seul dès que tu es dans le cockpit' + (S.plan ? ' à ' + S.plan.origin.icao : '') + '.');
}
function waitTick(t) {
  const w = S.waitStart;
  if (S.plan && S.plan.origin.lat && Number.isFinite(t.lat) && t.onGround && hav(t, S.plan.origin) > 10 && !w.told && Math.abs(t.lat) + Math.abs(t.lon) > 0.5) {
    w.told = true; $('startMsg').innerHTML = 'En attente : ton avion n’est pas à ' + esc(S.plan.origin.icao) + ' (départ du plan). Place-le à ' + esc(S.plan.origin.icao) + ' ou clique sur « Démarrer le suivi » pour démarrer quand même. <button class="linkbtn" data-waitcancel>Annuler</button>';
  }
  if (!S.simOk || !Number.isFinite(t.lat) || Math.abs(t.lat) + Math.abs(t.lon) < 0.5 || !t.onGround) { w.since = 0; return; } // menu de MSFS : pas encore d'avion
  if (!w.since) w.since = Date.now();
  const near = S.plan && S.plan.origin.lat ? hav(t, S.plan.origin) <= 10 : true;
  const held = Date.now() - w.since;
  // avec un plan : avion posé à l'aéroport de départ depuis 5 s (le menu de MSFS n'y est pas) ; sans plan : posé depuis 20 s
  if (S.plan ? near && held >= 5000 : held >= 20000) { S.waitStart = null; $('startMsg').textContent = ''; startFlight('sim'); }
}
document.addEventListener('click', (e) => { if (e.target.closest('[data-waitcancel]')) { S.waitStart = null; $('startMsg').textContent = 'Démarrage automatique annulé.'; } });
$('navBrief').addEventListener('click', () => { if (S.plan) showBriefing(S.plan, false); });
$('sideLiveCard').addEventListener('click', () => showTab('vol'));
const sideCache = {};
const setTxt = (id, v) => { if (sideCache[id] !== v) { sideCache[id] = v; $(id).textContent = v; } };
function sideRefresh() {
  const flying = !!S.flight;
  $('chipFly').hidden = !flying; $('chipBeta').hidden = flying || !/beta/i.test($('ver').textContent); // badge BÊTA seulement pour une version bêta
  $('btnGoFly').classList.toggle('live', flying);
  setTxt('goFlyText', flying ? 'Revenir à mon vol' : 'Démarrer un vol');
  $('navBrief').disabled = !S.plan;
  $('navBrief').title = S.plan ? 'Briefing de Max' : 'Briefing de Max (charge d’abord ton plan SimBrief)';
  const acc = S.career ? S.career.missions.filter((m) => m.accepted).length : 0;
  $('chipMis').hidden = !acc; setTxt('chipMis', String(acc));
  // vol en cours
  $('sideLiveCard').hidden = !flying;
  if (flying) {
    const pl = S.plan, t = S.lastT, ph = S.phase;
    setTxt('lcCs', (pl && (pl.callsign || pl.flightNumber)) || 'Vol libre');
    setTxt('lcRt', pl ? pl.origin.icao + ' → ' + pl.destination.icao : (S.flight.aircraft || ''));
    const ne = nextEvent();
    setTxt('lcNext', ne.value ? (/^T\//.test(ne.label) ? ne.label + ' ' : '') + ne.value : '');
    const bars = PHASES.map((_, i) => '<i class="' + (ph == null ? '' : i < ph ? 'd' : i === ph ? 'c' : '') + '"></i>').join('');
    if (sideCache.bars !== bars) { sideCache.bars = bars; $('lcBar').innerHTML = bars; }
    const alt = t ? (t.alt >= 18000 ? 'FL' + Math.round(t.alt / 100) : fmt(Math.round(t.alt / 10) * 10) + ' ft') : '';
    setTxt('lcPh', (ph != null ? PHASES[ph] : 'Prêt') + (alt ? ' · ' + alt : ''));
    setTxt('lcEta', S.ops && S.ops.eta ? 'ETA ' + utc(S.ops.eta) : '');
  }
  // pilote
  const name = (S.store && S.store.settings.pilot) || 'Pilote';
  setTxt('pName', name);
  setTxt('pInit', name === 'Pilote' ? 'AF' : name.trim().split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase());
  const c = S.career;
  if (c) {
    setTxt('pGrade', c.gradeName + ' · ' + fmtH(c.hours));
    const prevH = [0, 100, 250, 600, 1200][c.grade] || 0;
    const pct = c.next ? Math.max(2, Math.min(100, Math.round(((c.hours - prevH) / (c.nextHours - prevH)) * 100))) : 100;
    $('pRing').style.setProperty('--p', pct + '%');
    $('pRing').title = c.next ? pct + ' % vers ' + c.next : 'Plus haut grade atteint';
  }
}
setInterval(sideRefresh, 1000);
sideRefresh();

// ---------------- icône près de l'horloge et Discord ----------------
afv.on('settings:changed', (st) => { if (S.store) { S.store.settings = st; renderSettings(); } });
afv.on('tray:go', (g) => {
  if (g.tab) showTab(g.tab);
  if (g.action === 'briefing' && S.plan) showBriefing(S.plan, false);
  if (g.action === 'compact') $('btnCompact').click();
});
let trayLast = '';
function trayPush() {
  const pl = S.plan, t = S.lastT, c = S.career;
  if (S.flight && !S.flightStartedAt) S.flightStartedAt = Date.now();
  if (!S.flight) S.flightStartedAt = 0;
  const st = {
    flying: !!S.flight && !S.paused,
    callsign: S.flight ? ((pl && (pl.callsign || pl.flightNumber)) || 'Vol libre') : '',
    route: S.flight && pl ? pl.origin.icao + ' → ' + pl.destination.icao : '',
    phase: S.flight && S.phase != null ? PHASES[S.phase] : '',
    alt: S.flight && t && !t.onGround ? (t.alt >= 18000 ? 'FL' + Math.round(t.alt / 1000) * 10 : Math.round(t.alt / 500) * 500 + ' ft') : '',
    aircraft: S.flight ? ((S.flight.aircraft) || (pl && pl.aircraft) || '') : '',
    // temps de vol : depuis le décollage, sinon depuis le départ du parking, sinon depuis le début du suivi
    startedAt: S.flight ? ((S.oooi && (S.oooi.off || S.oooi.out)) || S.flightStartedAt || 0) : 0,
    remaining: S.flight && S.ops && S.ops.eta && S.phase != null && S.phase < 8 ? (() => { const m = Math.max(0, Math.round((S.ops.eta - Date.now()) / 60000)); return 'reste ' + (m >= 60 ? Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0') : m + ' min'); })() : '',
    grade: c ? c.gradeName : '',
    plan: !!S.plan, compact: !!S.compactOn
  };
  const k = JSON.stringify(st);
  if (k !== trayLast) { trayLast = k; afv.trayStatus(st); }
}
setInterval(trayPush, 2000);

// ---------------- chat des pilotes ----------------
const CH = { status: null, msgs: [], unread: 0, rules: '', lastAt: 0 };
const initials = (n) => String(n || '?').trim().split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase() || '?';
const chatOpen = () => $('tab-chat').classList.contains('on');
function chatTime(d) { return new Date(d).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }); }
function chatDay(d) {
  const x = new Date(d), t = new Date();
  const same = (a, b) => a.toDateString() === b.toDateString();
  if (same(x, t)) return 'Aujourd’hui';
  const y = new Date(t); y.setDate(t.getDate() - 1);
  return same(x, y) ? 'Hier' : x.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
}
function chatMsgHtml(m, prev) {
  const me = CH.status && CH.status.me;
  const mine = me && m.user_id === me.id;
  const cont = prev && prev.user_id === m.user_id && new Date(m.created_at) - new Date(prev.created_at) < 5 * 60000 && chatDay(prev.created_at) === chatDay(m.created_at);
  let acts = '';
  if (!mine) acts += '<button data-crep="' + m.id + '" title="Signaler ce message à la direction">Signaler</button>';
  if (me && me.admin) { acts += '<button data-chide="' + m.id + '">Supprimer</button>'; if (!mine && !m.admin) acts += '<button data-cban="' + esc(m.user_id) + '" data-cbn="' + esc(m.pseudo) + '">Exclure</button>'; }
  return '<div class="cm' + (mine ? ' me' : '') + (cont ? ' cont' : '') + (m.admin ? ' company-direction' : '') + '" data-cid="' + m.id + '"><div class="cav' + (m.admin ? ' adm' : '') + '" aria-hidden="true">' + esc(initials(m.pseudo)) + '</div><div class="cbody">' +
    (cont ? '' : '<div class="chead"><b>' + esc(m.pseudo) + '</b>' + (m.admin ? '<span class="badge-dir">DIRECTION</span>' : '') + (m.grade ? '<span class="g">' + esc(m.grade) + '</span>' : '') + (m.flight ? '<span class="ftag">✈ ' + esc(m.flight) + '</span>' : '') + '<span class="t">' + chatTime(m.created_at) + '</span></div>') +
    '<div class="ctext">' + esc(m.body) + '</div>' + (acts ? '<div class="cact" role="group" aria-label="Actions pour ce message">' + acts + '</div>' : '') + '</div></div>';
}
function renderChatList(keepScroll) {
  const box = $('chatList');
  const atBottom = trackerViewport.atEnd('chatList');
  let h = '', prev = null, day = '';
  for (const m of CH.msgs) {
    const d = chatDay(m.created_at);
    if (d !== day) { h += '<div class="cday">' + esc(d) + '</div>'; day = d; prev = null; }
    h += chatMsgHtml(m, prev); prev = m;
  }
  box.innerHTML = h || (CH.status && CH.status.state === 'ready' ? '<p class="muted" style="text-align:center;margin-top:40px">Aucun message pour le moment. Lance la conversation !</p>' : '');
  if (!keepScroll || atBottom) trackerViewport.position('chatList', -1);
}
function renderChatStatus() {
  const st = CH.status || { state: 'off' };
  const me = st.me;
  const box = $('chatState');
  let h = '';
  if (!st.configured) h = 'Le chat entre pilotes arrive bientôt : la direction est en train de l’ouvrir.';
  else if (st.state === 'nopseudo') h = '<b>Choisis ton nom de pilote</b> : c’est lui qui s’affichera dans le chat.<div class="row"><input id="chatPseudo" maxlength="32" placeholder="Ex. : Cdt Martin" style="height:36px;border:1px solid var(--line);border-radius:8px;padding:0 10px"><button class="btn small red" id="chatPseudoOk">Rejoindre le chat</button></div>';
  else if (st.state === 'connecting') h = 'Connexion au chat…';
  else if (st.state === 'error') h = esc(st.error) + '<div class="row"><button class="btn small ghost" id="chatRetry">Réessayer</button></div>';
  else if (st.state === 'idle' && S.store && S.store.settings.chat === false) h = 'Le chat est désactivé dans tes Réglages.';
  else if (st.state === 'idle') h = '<div class="row"><button class="btn small red" id="chatRetry">Se connecter au chat</button></div>';
  if (me && me.banned) h = 'La direction t’a exclu du chat : tu peux lire les messages mais plus en écrire.';
  box.innerHTML = h; box.hidden = !h;
  const can = st.state === 'ready' && !(me && me.banned);
  $('chatInput').disabled = !can; $('chatBtn').disabled = !can;
  const on = st.online || [];
  $('chatOnlineN').textContent = st.state === 'ready' ? '· ' + on.length : '';
  $('chatSub').textContent = 'Tous les pilotes qui ont le tracker' + (st.state === 'ready' ? ' · ' + on.length + ' en ligne' + (on.filter((x) => x.flight).length ? ' dont ' + on.filter((x) => x.flight).length + ' en vol' : '') : '');
  $('chatOnline').innerHTML = on.length ? on.map((p) => '<div class="co"><div class="cav' + (p.admin ? ' adm' : '') + '" aria-hidden="true">' + esc(initials(p.pseudo)) + '</div><div><div class="n">' + esc(p.pseudo) + (me && p.id === me.id ? ' (toi)' : '') + '</div><div class="s">' + esc(p.flight ? '✈ ' + p.flight : (p.grade || 'Au sol')) + '</div></div><span class="dot" aria-label="en ligne"></span></div>').join('') : '<p class="muted small">' + (st.state === 'ready' ? 'Personne pour le moment.' : '—') + '</p>';
  $('chatAdmin').hidden = !(me && me.admin);
}
function chatBadge() { $('chipChat').hidden = !CH.unread; $('chipChat').textContent = CH.unread > 9 ? '9+' : String(CH.unread); }
async function chatLoad() {
  const d = await afv.chatGet();
  CH.status = d.status; CH.msgs = d.messages; CH.rules = d.rules;
  $('chatRules').textContent = d.rules || ''; $('chatRules').hidden = !d.rules;
  renderChatStatus(); renderChatList();
}
afv.on('chat:status', (st) => { const was = CH.status && CH.status.me && CH.status.me.admin; CH.status = st; renderChatStatus(); if (st.me && st.me.admin !== was) { renderChatList(true); refreshDemoAccess(); } });
afv.on('chat:history', (list) => { CH.msgs = list; renderChatList(); });
afv.on('chat:message', (m) => {
  if (CH.msgs.some((x) => x.id === m.id)) return;
  CH.msgs.push(m); if (CH.msgs.length > 300) CH.msgs.shift();
  renderChatList(true);
  const me = CH.status && CH.status.me;
  if (!(me && m.user_id === me.id) && !(chatOpen() && document.hasFocus())) { CH.unread++; chatBadge(); }
});
afv.on('chat:removed', (id) => { CH.msgs = CH.msgs.filter((m) => m.id !== id); renderChatList(true); });
function openChatTab() { CH.unread = 0; chatBadge(); if (CH.status && CH.status.state !== 'ready') afv.chatStart(); setTimeout(() => { if($('tab-chat').classList.contains('on')) {trackerViewport.position('chatList', -1); $('chatInput').focus();} }, 50); }
window.addEventListener('focus', () => { if (chatOpen()) { CH.unread = 0; chatBadge(); } });
$('chatInput').addEventListener('input', () => { $('chatCount').textContent = $('chatInput').value.length + ' / 500'; });
$('chatInput').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('chatForm').requestSubmit(); } });
$('chatForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const t = $('chatInput').value.trim(); if (!t) return;
  $('chatBtn').disabled = true; $('chatErr').textContent = '';
  const r = await afv.chatSend(t);
  $('chatBtn').disabled = false;
  if (r.ok) { $('chatInput').value = ''; $('chatCount').textContent = '0 / 500'; trackerViewport.position('chatList', -1); }
  else $('chatErr').textContent = r.error;
  $('chatInput').focus();
});
document.addEventListener('click', async (e) => {
  if (e.target.closest('#chatRetry')) { afv.chatStart(); return; }
  if (e.target.closest('#chatPseudoOk')) {
    const v = ($('chatPseudo').value || '').trim();
    if (v.length < 2) { $('chatErr').textContent = 'Ton nom de pilote doit faire au moins 2 caractères.'; return; }
    S.store.settings = await afv.setSettings({ pilot: v }); renderSettings(); afv.chatStart(); return;
  }
  const rp = e.target.closest('[data-crep]');
  if (rp) { const r = await afv.chatReport(rp.dataset.crep, ''); $('chatErr').textContent = r.ok ? 'Merci, la direction a été prévenue.' : r.error; return; }
  const hd = e.target.closest('[data-chide]');
  if (hd) { const r = await afv.chatHide(hd.dataset.chide); if (!r.ok) $('chatErr').textContent = r.error; else loadChatReports(); return; }
  const bn = e.target.closest('[data-cban]');
  if (bn) {
    if (!window.confirm('Exclure ' + bn.dataset.cbn + ' du chat ? Ses messages des dernières 24 h seront aussi supprimés.')) return;
    const r = await afv.chatBan(bn.dataset.cban); $('chatErr').textContent = r.ok ? bn.dataset.cbn + ' est exclu du chat.' : r.error; if (r.ok) loadChatReports(); return;
  }
});
async function loadChatReports() {
  const list = await afv.chatReports();
  $('chatReports').innerHTML = list.length ? list.map((r) => { const m = r.messages || {}; return '<div class="crep"><b>' + esc(m.pseudo || '?') + '</b> : « ' + esc(String(m.body || '').slice(0, 140)) + ' »' + (m.deleted ? ' <span class="muted">(supprimé)</span>' : '') +
    (!m.deleted && m.id ? '<div class="row"><button class="btn small ghost" data-chide="' + m.id + '">Supprimer</button>' + (m.user_id ? '<button class="btn small ghost" data-cban="' + esc(m.user_id) + '" data-cbn="' + esc(m.pseudo || '') + '">Exclure</button>' : '') + '</div>' : '') + '</div>'; }).join('') : 'Aucun signalement.';
}
$('chatReportsBtn').addEventListener('click', loadChatReports);
chatLoad();

// ---------------- livrées de la compagnie ----------------
const LV = { data: null };
const mo = (n) => (n ? (n / 1048576).toFixed(0) + ' Mo' : '');
async function loadLiveries(force) {
  try { LV.data = await afv.listLiveries(force); } catch (e) { LV.data = { community: null, livrees: [], error: String(e.message || e) }; }
  if (LV.data.livrees && LV.data.livrees.length) { S.livCat = LV.data.livrees; buildCompany(); }
  renderLiveries();
}
function renderLiveries() {
  const d = LV.data;
  if (!d) return;
  $('livCom').textContent = d.community ? d.community + (d.communityAuto ? ' (trouvé automatiquement)' : '') : 'Introuvable : clique sur « Changer » et choisis le dossier Community de MSFS 2024.';
  $('btnLivAuto').hidden = !d.community || d.communityAuto;
  $('btnLivOpen').disabled = !d.community;
  const shown = d.livrees.filter((l) => !l.hidden);
  const upd = shown.filter((l) => l.outdated).length;
  $('chipLiv').hidden = !upd; $('chipLiv').textContent = upd ? 'MAJ' : '';
  // livrées supprimées de la liste : un lien pour les faire revenir
  const gone = d.livrees.filter((l) => l.deleted);
  $('livGone').innerHTML = S.hg.admin && gone.length ? '<b>Supprimées définitivement</b> : ' + gone.map((l) => '<span class="liv-gone">' + esc(l.name) + ' <span class="muted">(' + esc(l.aircraft || '') + ')</span> <button class="linkbtn" data-livrestore="' + esc(l.id) + '">Remettre</button></span>').join('') : '';
  $('livHidden').innerHTML = d.hiddenCount && S.hg.admin ? d.hiddenCount + ' livrée' + (d.hiddenCount > 1 ? 's supprimées' : ' supprimée') + ' de ta liste · <button class="linkbtn" id="btnLivUnhide">Les réafficher</button>' : '';
  if (!shown.length) { $('livList').innerHTML = '<div class="empty">Aucune livrée dans ta liste.</div>'; return; }
  $('livList').innerHTML = shown.map((l) => {
    const j = l.job || {};
    const busy = j.state === 'download' || j.state === 'extract' || j.state === 'upload';
    let state = '<span class="badge">' + (l.outdated ? 'Mise à jour disponible' : 'Installée') + '</span>';
    if (!l.installed) state = '<span class="badge red">Non installée</span>';
    if (l.outdated) state = '<span class="badge red">Mise à jour disponible</span>';
    let acts = '';
    if (busy) {
      const lab = j.state === 'upload' ? 'Envoi aux pilotes… ' + (j.percent || 0) + ' %' + (j.total ? ' · ' + mo(j.total) : '') : j.state === 'download' ? 'Téléchargement… ' + (j.percent || 0) + ' %' + (j.total ? ' · ' + mo(j.got) + ' / ' + mo(j.total) : '') : 'Installation… ' + (j.percent || 0) + ' %';
      acts = '<div style="flex:1"><div class="muted small">' + esc(lab) + '</div><div class="progress"><i style="width:' + (j.percent || 0) + '%"></i></div></div>';
    } else {
      if (!l.installed) acts += '<button class="btn red" data-inst="' + esc(l.id) + '"' + (d.community ? '' : ' disabled') + '>Installer</button>';
      else if (l.outdated) acts += '<button class="btn red" data-inst="' + esc(l.id) + '">Mettre à jour</button>';
      else acts += '<button class="btn small ghost" data-inst="' + esc(l.id) + '">Réinstaller</button>';
      if (l.installed && !l.manual) acts += '<button class="btn small ghost" data-rem="' + esc(l.id) + '">Désinstaller</button>';
    }
    const msg = j.state === 'error' ? '<div class="err">' + esc(j.error) + '</div>' : j.state === 'shared' ? '<div class="liv-cur">✓ Partagée ! Les pilotes la voient dans leur rubrique Livrées.</div>' : (j.state === 'done' ? '<div class="muted small">Installée ! Redémarre MSFS 2024 pour la voir dans la sélection de l’avion.</div>' : '');
    const manual = l.manual ? '<div class="muted small">Déjà présente dans ton dossier Community (installée à la main).</div>' : '';
    // livrée perso : choix du type d'avion (pour le Hangar) et retrait de la liste
    // direction : partager une livrée perso avec tous les pilotes, ou retirer une livrée partagée
    const sharedTwin = l.perso ? d.livrees.find((x) => x.shared && x.folder === l.folder) : null;
    if (S.hg.admin && l.perso && !busy) acts += '<button class="btn small ' + (sharedTwin ? 'ghost' : 'red') + '" data-livshare="' + esc(l.id) + '">' + (sharedTwin ? 'Renvoyer aux pilotes' : 'Partager avec les pilotes') + '</button>';
    if (S.hg.admin && l.shared && !busy) acts += '<button class="btn small ghost" data-livunshare="' + esc(l.id) + '">Retirer pour tous</button>';
    if (l.perso && !busy) {
      acts += '<label class="small muted">Avion : <select data-livtype="' + esc(l.id) + '">' + [...Object.entries(HANGAR_TYPES), ['AUTRE', 'Autre avion']].map(([k, n]) => '<option value="' + k + '"' + (l.type === k ? ' selected' : '') + '>' + n + '</option>').join('') + '</select></label>' +
        '';
    }
    // supprimer une livrée : réservé à la direction (l'admin du tracker)
    if (S.hg.admin && !busy) acts += '<button class="btn small ghost liv-del" data-livdel="' + esc(l.id) + '" title="Désinstaller et retirer de ta liste">🗑 Supprimer</button>';
    return '<div class="liv' + (l.perso ? ' perso' : '') + '">' + (l.image ? '<img src="' + esc(l.image) + '" alt="Aperçu de la livrée ' + esc(l.name) + '">' : '<div class="liv-noimg">✈</div>') +
      '<div class="in"><div class="row between"><span class="nm">' + esc(l.name) + (l.perso ? ' <span class="tg perso-tg">Perso' + (d.livrees.some((x) => x.shared && x.folder === l.folder) ? ' · partagée' : '') + '</span>' : l.shared ? ' <span class="tg shared-tg">Partagée par ' + esc(l.sharedBy || 'la direction') + '</span>' : '') + '</span>' + state + '</div>' +
      '<div class="tags">' + [l.aircraft, l.engine, l.version && !l.perso && !l.shared ? 'v' + l.version : '', l.shared && l.size ? mo(l.size) : ''].filter(Boolean).map((t) => '<span class="tg">' + esc(t) + '</span>').join('') + '</div>' +
      (() => {
        // l'avion de la compagnie qui porte cette livrée (choix de la direction dans le Hangar)
        const used = (S.plan2.company || []).filter((c) => c.liveryId === l.id).map((c) => c.reg);
        const twin = d.livrees.find((x) => x.id !== l.id && x.folder && x.folder === l.folder);
        return (used.length ? '<div class="liv-cur">✈ Livrée actuelle de ' + esc(used.join(', ')) + '</div>' : '<div class="muted small">Pas portée par un avion de la flotte en ce moment.</div>') +
          (twin ? '<div class="muted small">L’installer remplace « ' + esc(twin.name) + ' » dans MSFS (même avion).</div>' : '');
      })() +
      (l.description ? '<div class="muted">' + esc(l.description) + '</div>' : '') +
      (l.requires ? '<div class="muted small">Nécessite : ' + esc(l.requires) + '</div>' : '') +
      manual + '<div class="acts">' + acts + '</div>' + msg + '</div></div>';
  }).join('');
}
$('livList').addEventListener('click', async (ev) => {
  const b = ev.target.closest('button');
  if (!b) return;
  if (b.dataset.inst) { b.disabled = true; await afv.installLivery(b.dataset.inst); }
  if (b.dataset.rem) {
    if (!window.confirm('Désinstaller cette livrée ? Elle sera retirée de ton dossier Community.')) return;
    try { await afv.removeLivery(b.dataset.rem); } catch (e) { window.alert(String(e.message || e)); }
    loadLiveries(false);
  }
});
afv.on('livrees:job', ({ id, job }) => {
  if (!LV.data) return;
  const l = LV.data.livrees.find((x) => x.id === id);
  if (!l) return;
  l.job = job;
  if (job.state === 'done' || job.state === 'error') { loadLiveries(false).then(() => { const x = LV.data.livrees.find((y) => y.id === id); if (x) { x.job = job; renderLiveries(); } }); return; }
  renderLiveries();
});
$('btnLivRefresh').addEventListener('click', () => loadLiveries(true));
$('btnLivPick').addEventListener('click', async () => { const r = await afv.pickCommunity(); if (r) { LV.data = r; renderLiveries(); } });
$('btnLivAuto').addEventListener('click', async () => { LV.data = await afv.resetCommunity(); renderLiveries(); });
$('btnLivOpen').addEventListener('click', () => afv.openCommunity());
setTimeout(() => loadLiveries(false), 4000); // pastille « MAJ » si une nouvelle version de livrée est sortie

// ---------------- Universal Announcer ----------------
async function loadUa() { try { S.ua = await afv.uaGet(); } catch (e) { S.ua = null; } renderUa(); }
function renderUa() {
  const u = S.ua; if (!u || !$('uaCard')) return;
  const st = u.running ? '<span class="badge">Lancé</span>' : '<span class="badge red">Pas lancé</span>';
  $('uaCard').innerHTML =
    '<div class="row between wrap"><h2 style="margin:0">Universal Announcer</h2>' + st + '</div>' +
    '<p class="muted">Le logiciel gratuit d’annonces cabine. Le tracker travaille avec lui, sans jamais jouer deux fois la même annonce.</p>' +
    '<div class="row between wrap"><div class="t"><b>Dossier « Announcements »</b><div class="muted small">' + (u.dir ? esc(u.dir) + (u.auto ? ' (trouvé automatiquement)' : '') : 'Introuvable : clique sur « Choisir » et sélectionne le dossier Announcements d’Universal Announcer.') + '</div></div>' +
    '<div class="row">' + (u.dir ? '<button class="btn small ghost" id="uaOpen">Ouvrir</button>' : '') + '<button class="btn small ghost" id="uaPick">Choisir</button>' + (u.dir && !u.auto ? '<button class="btn small ghost" id="uaAuto">Détection automatique</button>' : '') + '</div></div>' +
    '<ul class="muted small" style="margin:6px 0 0 18px;padding:0"><li><b>Universal Announcer lancé</b> : c’est lui qui joue les annonces, le tracker affiche seulement leur texte (jamais deux fois la même annonce).</li>' +
    '<li><b>Universal Announcer fermé</b> : le tracker joue lui-même les sons rangés dans son dossier (LAT, sinon Default), au bon moment du vol.</li>' +
    '<li>Les sons de la compagnie vont dans le dossier <b>LAT</b> d’Universal Announcer (indicatif LAT dans SimBrief).</li></ul>';
  const on = (id, fn) => { const e = $(id); if (e) e.addEventListener('click', fn); };
  on('uaPick', async () => { S.ua = await afv.uaPick(); renderUa(); renderSounds(); });
  on('uaAuto', async () => { S.ua = await afv.uaReset(); renderUa(); renderSounds(); });
  on('uaOpen', () => afv.uaOpen());
}
afv.on('ua:status', (u) => { S.ua = u; renderUa(); renderSounds(); });
setTimeout(loadUa, 3000);

// ---------------- pilotes en vol (les autres pilotes de la compagnie, en direct) ----------------
S.live = { list: [], error: '', ready: false, share: true, sel: null };
let liveVB = null;
let liveViewName = 'atlantique';
// Limite les redessins de la carte en temps reel a une fois par image.
// Les changements de zoom/deplacement sont immediats dans liveVB mais ne
// declenchent plus plusieurs reconstructions SVG dans la meme image.
let liveMapFramePending = false;
function scheduleLiveMapRender() {
  if (liveMapFramePending) return;
  liveMapFramePending = true;
  requestAnimationFrame(() => {
    liveMapFramePending = false;
    renderLiveMap();
  });
}
const PH_LABEL = ['Embarquement', 'Roulage', 'Décollage', 'Montée', 'Croisière', 'Descente', 'Approche', 'Atterrissage', 'Au parking'];
async function loadLive() {
  try { const data=await afv.liveGet(); if(data&&typeof data==='object'){Object.assign(S.live,data);S.homeLiveAt=Date.now();} } catch (e) { /* rien */ }
  renderLive();
}
afv.on('live:list', (l) => { Object.assign(S.live, l); S.homeLiveAt=Date.now();renderLive(); });
// Petite carte « Pilotes en vol » sur la page Infos du jour (vue Europe, sans fond satellite)
function renderLiveMini() {
  const svg = $('liveMini'); if (!svg) return;
  mapSkeleton(svg);
  const L = S.live.list || [];
  // cadrage : l'Europe quand personne ne vole, sinon les avions
  let [x, y, w, h] = VIEWS.europe;
  if (L.length) {
    const xs = L.map((p) => MX(p.lon)), ys = L.map((p) => MY(p.lat));
    // cadré sur les avions (au moins la taille de la France), sans couper personne
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    w = Math.max(28, (x1 - x0) * 1.4 + 8); h = Math.max(12, (y1 - y0) * 1.4 + 6);
    x = (x0 + x1) / 2 - w / 2; y = (y0 + y1) / 2 - h / 2;
  }
  const ratio = (svg.clientHeight || 260) / (svg.clientWidth || 1000);
  const hh = Math.max(h, w * ratio), ww = hh / ratio;
  const vb = [x + w / 2 - ww / 2, y + h / 2 - hh / 2, ww, hh];
  svg.setAttribute('viewBox', vb.join(' '));
  const k = Math.pow(ww / 360, 0.6);
  svg.querySelector('.fg').innerHTML = L.map((p) => '<g transform="translate(' + MX(p.lon).toFixed(3) + ' ' + MY(p.lat).toFixed(3) + ')"><title>' + esc(p.pseudo + ' · ' + (p.cs || '')) + '</title>' +
    '<g transform="rotate(' + (p.hdg || 0) + ') scale(' + (0.5 * k) + ')"><path d="' + PLANE + '" style="fill:' + (p.mine ? '#C8102E' : '#0A1E4A') + ';stroke:#fff;stroke-width:.6"/></g>' +
    '<text x="' + (2.8 * k) + '" y="' + (-1.8 * k) + '" font-size="' + (3 * k) + '" font-weight="700" fill="#0A1E4A" paint-order="stroke" stroke="#fff" stroke-width="' + (0.7 * k) + '">' + esc(p.pseudo) + '</text></g>').join('');
  $('liveMiniEmpty').hidden = !!L.length;
  $('liveMiniSub').textContent = S.live.error ? 'Connexion : ' + S.live.error : L.length ? L.length + ' pilote' + (L.length > 1 ? 's' : '') + ' en vol en ce moment' : 'Les pilotes des Ailes Tricolores en vol en ce moment';
  $('liveMiniList').innerHTML = L.slice(0, 4).map((p) => '<span class="lm"><b>' + esc(p.pseudo) + '</b> ' + esc(p.cs || '') + (p.from ? ' · ' + esc(p.from) + ' → ' + esc(p.to || '?') : '') + (p.alt != null ? ' · ' + (p.alt >= 18000 ? 'FL' + Math.round(p.alt / 100) : fmt(p.alt) + ' ft') : '') + '</span>').join('') + (L.length > 4 ? '<span class="lm">+' + (L.length - 4) + ' autres</span>' : '');
}
// Copier le vol d'un autre pilote dans SimBrief : même départ, même arrivée, même type d'avion, indicatif LAT
function liveSimbrief(x) {
  const p = { orig: x.from, dest: x.to, airline: 'LAT' };
  const n = String(x.cs || '').replace(/\D/g, ''); if (n) p.fltnum = n;
  if (x.ac && /^[A-Z0-9]{3,4}$/i.test(x.ac)) p.type = x.ac.toUpperCase();
  return 'https://dispatch.simbrief.com/options/custom?' + new URLSearchParams(p).toString();
}
function renderLive() {
  renderLiveMini(); renderHomeActivity();
  const L = S.live.list || [];
  const b = $('liveBadge'); if (b) { const n = L.filter((x) => !x.mine).length; b.hidden = !n; b.textContent = n; }
  if (!$('tab-infos').classList.contains('on')) return;
  $('liveSub').textContent = 'Présences volontaires des pilotes LAT';
  $('liveList').hidden = !L.length;
  const alt = (x) => x.alt == null ? '—' : x.alt >= 18000 ? 'FL' + Math.round(x.alt / 100) : fmt(x.alt) + ' ft';
  $('liveList').innerHTML = L.length ? '<div class="live-grid">' + L.map((x) => '<div class="live-card' + (x.id === S.live.sel ? ' on' : '') + '"><button class="rt" data-livesel="' + esc(x.id) + '">' +
    '<span class="n">' + esc(x.cs || '—') + (x.mine ? '<br><span class="pst arrive">toi</span>' : '') + '</span>' +
    '<span><b>' + esc(x.pseudo) + '</b>' + (x.grade ? ' <span class="c">· ' + esc(x.grade) + '</span>' : '') + '<br><span class="c">' + (x.from ? esc(x.from) + ' → ' + esc(x.to || '?') : 'Route inconnue') + (x.ac ? ' · ' + esc(x.ac) : '') + (x.reg ? ' · ' + esc(x.reg) : '') + (x.ph != null ? ' · ' + esc(PH_LABEL[x.ph] || '') : '') + '</span></span>' +
    '<span class="a">' + alt(x) + '<br>' + (x.gs != null ? x.gs + ' kt' : '') + '</span></button>' +
    (!x.mine && x.from && x.to ? '<div class="lc-act"><a href="' + esc(liveSimbrief(x)) + '" target="_blank" rel="noopener" title="Ouvre SimBrief avec le même départ, la même arrivée et le même avion">✈ Copier dans SimBrief</a><span class="muted small">' + esc(x.from) + ' → ' + esc(x.to) + (x.ac ? ' · ' + esc(x.ac) : '') + '</span></div>' : '') +
    '</div>').join('') + '</div>'
    : '';
  renderLiveStatus();
  renderLiveMap();
}
// Statut de présence distinct des contacts ADS-B et des filtres géographiques.
// Les dernières présences restent identifiables, mais non confirmées si la lecture a vieilli.
function renderLiveStatus() {
  const box=$('liveMapStatus'); if(!box||!S.live||!$('tab-infos').classList.contains('on'))return;
  const L=Array.isArray(S.live.list)?S.live.list:[],fresh=homeFresh(S.homeLiveAt,Date.now(),120000);
  let state='ready',label='',detail='';
  if(S.live.error){state='unknown';label='Présence indisponible';detail=S.live.error;}
  else if(!S.live.ready){state='connecting';label='Connexion aux pilotes…';}
  else if(!fresh){state='unknown';label='Présence non actualisée';detail='Dernière lecture non confirmée.';}
  else if(!L.length){state='empty';label='Aucun pilote en vol partagé';detail='Aucun vol volontairement partagé n’est actuellement visible.';}
  else{
    const visible=liveVB?L.filter(p=>MX(p.lon)>=liveVB[0]&&MX(p.lon)<=liveVB[0]+liveVB[2]&&MY(p.lat)>=liveVB[1]&&MY(p.lat)<=liveVB[1]+liveVB[3]).length:L.length;
    label=L.length+' pilote'+(L.length>1?'s':'')+' partagé'+(L.length>1?'s':'');
    if(!visible){state='outside';label+=' · aucun dans cette vue';}
    else if(visible<L.length)label+=' · '+visible+' dans cette vue';
  }
  if((state==='unknown'||state==='connecting')&&L.length)label+=' · dernière liste non confirmée';
  if(box.textContent!==label)box.textContent=label;
  const card=$('liveCard');card.dataset.presenceState=state;
  card.classList.toggle('presence-stale',state==='unknown'||state==='connecting');
  $('livePresenceDetail').textContent=detail;
  $('livePrivacyShort').textContent='Présences volontaires uniquement.'+(S.live.share===false?' Tu as désactivé le partage de ta position.':'');
}
// Le cadrage des régions tient compte de la largeur réelle, sans couper les limites
// de la vue sélectionnée. Pour un panoramique personnalisé, garder le centre et l'échelle horizontale.
function fitLiveRegion(vb,ratio){
  const [x,y,w,h]=vb,hh=Math.max(h,w*ratio),ww=hh/ratio;
  return [x+w/2-ww/2,y+h/2-hh/2,ww,hh];
}
// Le tableau de bord démarre en carte large et peut encore être agrandi. Le rendu conserve le cadrage
// et s'ajuste au changement de hauteur sans perturber le zoom ni les avions.
(function liveMapSizeToggle() {
  const button = $('liveMapToggle');
  const card = $('liveCard');
  if (!button || !card) return;
  button.addEventListener('click', () => {
    const expanded = card.classList.toggle('map-expanded');
    button.setAttribute('aria-expanded', String(expanded));
    button.textContent = expanded ? 'Réduire la carte' : 'Agrandir ↗';
    requestAnimationFrame(() => renderLiveMap());
  });
})();
function renderLiveMap() {
  const svg = $('liveMap'); if (!svg || !$('tab-infos').classList.contains('on')) return;
  mapSkeleton(svg);
  const ratio = (svg.clientHeight || 420) / (svg.clientWidth || 1000);
  if(liveViewName)liveVB=fitLiveRegion(VIEWS[liveViewName],ratio);
  else if(!liveVB)liveVB=fitLiveRegion(VIEWS.atlantique,ratio);
  else {const [x,y,w,h]=liveVB,hh=w*ratio;liveVB=[x,y+h/2-hh/2,w,hh];}
  const [x,yy,w,hh]=liveVB;
  svg.setAttribute('viewBox', liveVB.join(' '));
  const ppu = (svg.clientWidth || 1000) / w;
  const basemap=applyLayers(svg, 'ligne', [1, 0, 0, 1, 0, 0], [x, yy, x + w, yy + hh], ppu, scheduleLiveMapRender);
  const sat=S.layers.ligne.sat, night=!sat&&!basemap.plan;
  // Le plan géographique LAT est nocturne, mais les tuiles détaillées et le satellite
  // conservent leurs couleurs d'origine et toutes les couches réelles restent inchangées.
  const ocean=svg.querySelector('.ocean'),land=svg.querySelector('.landp');
  let grid=svg.querySelector('.home-gridlines');
  if(!grid){grid=document.createElementNS('http://www.w3.org/2000/svg','g');grid.setAttribute('class','home-gridlines');grid.setAttribute('aria-hidden','true');svg.insertBefore(grid,svg.querySelector('.radar'));}
  if(night){
    ocean.setAttribute('fill','#102b3c');land.setAttribute('fill','#203b3e');land.setAttribute('stroke','#688480');
    // Méridiens et parallèles géographiques, calculés dans la même projection que la carte.
    const spacing=w>=100?30:w>=40?10:w>=10?5:w>=2?1:0.25,lines=[];
    for(let lon=-180;lon<=180;lon+=spacing){const px=MX(lon);if(px>=x&&px<=x+w)lines.push('M'+px+' '+yy+'V'+(yy+hh));}
    for(let lat=-80;lat<=80;lat+=spacing){const py=MY(lat);if(py>=yy&&py<=yy+hh)lines.push('M'+x+' '+py+'H'+(x+w));}
    const geographicLabels=w>=70?[[-97,47,'AMÉRIQUE DU NORD'],[-58,36,'ATLANTIQUE NORD'],[8,54,'EUROPE'],[13,19,'AFRIQUE'],[-64,8,'AMÉRIQUE DU SUD']].filter(([lon,lat])=>MX(lon)>x&&MX(lon)<x+w&&MY(lat)>yy&&MY(lat)<yy+hh).map(([lon,lat,name])=>'<text x="'+MX(lon)+'" y="'+MY(lat)+'" text-anchor="middle" fill="#91a9b5" opacity=".8" font-size="'+(10/Math.max(ppu,.01))+'">'+name+'</text>').join(''):'';
    grid.innerHTML='<path d="'+lines.join(' ')+'" fill="none" stroke="#719ebc" stroke-opacity=".27" stroke-width=".6" vector-effect="non-scaling-stroke"/>'+geographicLabels;
  }else grid.innerHTML='';
  $('homeMapMode').textContent=sat?'Satellite':night?'Plan nuit · repères géographiques':'Plan détaillé';
  const unit=1/Math.max(ppu,.01),ink=sat||night?'#f0f8ff':'#0A1E4A',halo=sat||night?'#071727':'#fff';
  let h2='';
  for(const p of S.live.list || []){
    const on=p.id===S.live.sel,sz=(on?1.75:1.35)*unit;
    const col=p.mine?'#ff536b':on?'#ffd66c':night?'#80e3ff':sat?'#fff':'#0A1E4A';
    const label=esc(p.pseudo+' · '+(p.cs||'')+(p.from?' · '+p.from+' → '+(p.to||'?'):''));
    h2+='<g class="pl" data-livesel="'+esc(p.id)+'" tabindex="0" role="button" aria-label="'+label+'" transform="translate('+MX(p.lon).toFixed(3)+' '+MY(p.lat).toFixed(3)+')"><title>'+label+'</title>'+
      '<g transform="rotate('+(p.hdg||0)+') scale('+sz+')"><circle r="9" fill="transparent"/><path d="'+PLANE+'" style="fill:'+col+';stroke:'+halo+';stroke-width:.75"/></g>'+
      '<text x="'+(10*unit)+'" y="'+(-6*unit)+'" font-size="'+(11*unit)+'" font-weight="700" fill="'+ink+'" paint-order="stroke" stroke="'+halo+'" stroke-width="'+(2.4*unit)+'">'+esc(p.cs||p.pseudo)+'</text></g>';
  }
  // Contacts ADS-B réellement observés, jamais confondus avec les présences LAT.
  h2+=drawRealTraffic('ligne',geographicCenter(x+w/2,yy+hh/2),a=>MX(a.lon).toFixed(3),a=>MY(a.lat).toFixed(3),unit,ink,halo,
    a=>MX(a.lon)>=x&&MX(a.lon)<=x+w&&MY(a.lat)>=yy&&MY(a.lat)<=yy+hh);
  svg.querySelector('.fg').innerHTML = h2;
  $('liveCredit').textContent = svg.dataset.credit || '';
  renderLiveStatus();
}
function setLiveView(vb) {
  liveVB = vb;
  liveViewName=Object.keys(VIEWS).find(key=>VIEWS[key].join()===vb.join())||null;
  document.querySelectorAll('[data-liveview]').forEach((b) => b.classList.toggle('on', b.dataset.liveview===liveViewName));
  scheduleLiveMapRender();
}
document.addEventListener('click', (e) => {
  const v = e.target.closest('[data-liveview]'); if (v) { setLiveView(VIEWS[v.dataset.liveview].slice()); return; }
  const s = e.target.closest('[data-livesel]'); if (!s) return;
  const p = (S.live.list || []).find((x) => x.id === s.dataset.livesel); if (!p) return;
  S.live.sel = p.id;
  // la carte se centre sur l'avion choisi
  if (s.closest('.live-card')) { const w = Math.min(liveVB[2], 40), h = w * (liveVB[3] / liveVB[2]); setLiveView([MX(p.lon) - w / 2, MY(p.lat) - h / 2, w, h]); }
  renderLive();
});
(function liveMapControls() {
  const svg = $('liveMap');
  svg.addEventListener('keydown',ev=>{const p=ev.target.closest('[data-livesel]');if(p&&['Enter',' '].includes(ev.key)){ev.preventDefault();p.dispatchEvent(new MouseEvent('click',{bubbles:true}));}});
  const toMap = (ev) => { const r = svg.getBoundingClientRect(); return [liveVB[0] + ((ev.clientX - r.left) / r.width) * liveVB[2], liveVB[1] + ((ev.clientY - r.top) / r.height) * liveVB[3]]; };
  svg.addEventListener('wheel', (ev) => {
    ev.preventDefault();
    const [mx, my] = toMap(ev);
    const f = ev.deltaY > 0 ? 1.25 : 0.8;
    const w = Math.min(Math.max(360,liveVB[2]), Math.max(0.03, liveVB[2] * f)); const h = w * (liveVB[3] / liveVB[2]);
    setLiveView([mx - (mx - liveVB[0]) * (w / liveVB[2]), my - (my - liveVB[1]) * (h / liveVB[3]), w, h]);
  }, { passive: false });
  let drag = null;
  svg.addEventListener('mousedown', (e) => e.preventDefault());
  svg.addEventListener('pointerdown', (ev) => { if (ev.target.closest('.pl, [data-adstrack]')) return; drag = { x: ev.clientX, y: ev.clientY, vb: liveVB.slice() }; svg.setPointerCapture(ev.pointerId); });
  svg.addEventListener('pointermove', (ev) => {
    if (!drag) return;
    const r = svg.getBoundingClientRect();
    setLiveView([drag.vb[0] - ((ev.clientX - drag.x) / r.width) * drag.vb[2], drag.vb[1] - ((ev.clientY - drag.y) / r.height) * drag.vb[3], drag.vb[2], drag.vb[3]]);
  });
  svg.addEventListener('pointerup', () => { drag = null; });
  // Redimensionnement local, sans requête réseau ni nouveau polling.
  if(typeof ResizeObserver==='function'){const observer=new ResizeObserver(()=>{if($('tab-infos').classList.contains('on')&&svg.clientWidth>0&&svg.clientHeight>0)scheduleLiveMapRender();});observer.observe(svg);}
})();
setTimeout(loadLive, 4000); // pastille du menu : nombre de pilotes en vol

// ---------------- hangar : la flotte de la compagnie (état, aéroport, usure, maintenance, historique) ----------------
S.hg = { fleet: [], log: [], bookings: [], bookingsKnown:false, admin: false, error: '', at: 0, sel: null, filter: 'tous', msg: '' };
// Programme des vols d'un autre jour (mise à jour du matin pas encore faite) : renvoie sa date, sinon ''
// le programme Les Ailes Tricolores est calculé pour le jour même : il n'est jamais « en retard »
async function loadHangar(force) {
  if (!force && Date.now() - S.hg.at < 60000) return;
  S.hg.at = Date.now();
  try {
    const r = await afv.hangarGet();
    if (r?.localCompletion) S.hg.localCompletion=r.localCompletion;
    if (r && r.ok) Object.assign(S.hg, { fleet: r.fleet || [], log: r.log || [], bookings: r.bookings || [], bookingsKnown:r.bookingsKnown===true, admin: !!r.admin, error: '', homeReadAt:Date.now() });
    else S.hg.error = (r && r.error) || 'Serveur injoignable.';
  } catch (e) { S.hg.error = 'Serveur injoignable.'; }
  if (S.hg.bookings.length || !S.hg.error) S.plan2.book.list = S.hg.bookings.length ? S.hg.bookings : S.plan2.book.list;
  buildCompany(); // avions ajoutés au hangar, même sans livrée, et choix de la direction
  renderHangar(); renderHomeActivity();
  if ($('tab-livrees') && $('tab-livrees').classList.contains('on')) renderLiveries();
  if ($('tab-planning').classList.contains('on')) renderPlanning();
}
const hangarState = (reg) => (S.hg.fleet || []).find((a) => a.reg === reg) || null;
const hDur = (min) => { min = Math.round(min || 0); return Math.floor(min / 60) + ' h ' + String(min % 60).padStart(2, '0'); };
const hWhen = (t) => { const d = new Date(t), n = new Date(); const y = new Date(n); y.setDate(n.getDate() - 1);
  const day = d.toDateString() === n.toDateString() ? 'Auj.' : d.toDateString() === y.toDateString() ? 'Hier' : d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
  return day + ' ' + d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }); };
function hgStatus(a) {
  const b = (S.hg.bookings || []).find((x) => x.reg === a.reg && x.until > Date.now());
  if (!a.active) return { k: 'off', t: 'Retiré de la flotte' };
  if (b && b.maint) return { k: 'mt', t: '🔧 En maintenance', b };
  if (b) return { k: 'fly', t: b.mine ? '✈ Piloté par toi' : '✈ Piloté par ' + b.pseudo, b };
  if (+a.condition < 60) return { k: 'mt', t: '⛔ Cloué au sol' };
  return { k: 'ok', t: '● Disponible' };
}
function hgCardStatus(a){
  if(S.hg.error) return {k:'unknown',t:'État non actualisé'};
  if(!a.active) return hgStatus(a);
  if(!S.hg.bookingsKnown) return {k:'unknown',t:'Réservations non vérifiées'};
  if(a.condition==null||a.condition===''||!Number.isFinite(+a.condition)||!a.location) return {k:'unknown',t:'Données incomplètes'};
  return hgStatus(a);
}
$('hgFleet').addEventListener?.('error',event=>{if(typeof HangarPreview!=='undefined')HangarPreview.failed(event.target);},true);
function renderHangar() {
  const n = (S.hg.fleet || []).filter((a) => hgCardStatus(a).k === 'mt').length;
  const bd = $('hangarBadge'); if (bd) { bd.hidden = !n; bd.textContent = n; }
  if (!$('tab-hgc').classList.contains('on')) return;
  const F = S.hg.fleet || [];
  if (S.hg.error && !F.length) { $('hgResult').textContent='Données indisponibles'; $('hgSub').textContent = S.hg.error; $('hgFleet').innerHTML = '<div class="empty">' + esc(S.hg.error) + '</div>'; $('hgKpis').innerHTML = ''; $('hgHist').innerHTML = (S.hg.localCompletion||[]).map(x=>'<div class="gen-warn">'+esc(x.reg)+' : '+esc(x.reason)+'</div>').join(''); $('hgDir').hidden = true; return; }
  const st = F.map((a) => [a, hgCardStatus(a)]);
  const cnt = (k) => st.filter(([, x]) => x.k === k).length;
  const mts = st.filter(([, x]) => x.k === 'mt' && x.b).map(([, x]) => x.b.until).sort((x, y) => x - y);
  $('hgSub').textContent = 'La flotte des Ailes Tricolores · ' + F.filter((a) => a.active).length + ' avion' + (F.length > 1 ? 's' : '') + (S.hg.error?' · Dernière lecture non actualisée':S.hg.bookingsKnown?' · Réservations vérifiées':' · Réservations non vérifiées');
  const uncertain=cnt('unknown')>0||!!S.hg.error||!S.hg.bookingsKnown;
  const nstat=k=>uncertain?(cnt(k)?cnt(k)+' + ?':'—'):cnt(k);
  $('hgKpis').innerHTML = [['Disponibles', nstat('ok'), uncertain?'État partiel ou inconnu':'Selon les réservations'], ['Pris par un pilote', nstat('fly'), uncertain?'État partiel ou inconnu':'En préparation ou en vol'],
    ['En maintenance', nstat('mt'), uncertain?'État partiel ou inconnu':mts.length ? 'Premier retour à ' + hLocal(mts[0]) : 'Aucune'], ['Heures de flotte', S.hg.error||!F.length||F.some(a=>a.minutes==null)?'—':Math.round(F.reduce((t, a) => t + (+a.minutes || 0), 0) / 60) + ' h', S.hg.error||!F.length||F.some(a=>a.cycles==null)?'Données indisponibles':F.reduce((t, a) => t + (+a.cycles || 0), 0) + ' vols au total']]
    .map(([k, v, s2]) => '<div class="hg-kpi"><div class="k">' + k + '</div><b>' + v + '</b><span>' + esc(s2) + '</span></div>').join('');
  if (!S.hg.sel || !hangarState(S.hg.sel)) S.hg.sel = F.length ? F[0].reg : null;
  const query=$('hgSearch').value.trim().toUpperCase();
  const shown = st.filter(([a, x]) => (S.hg.filter === 'tous' || (S.hg.filter === 'dispo' ? x.k === 'ok' : x.k === 'mt')) && (!query || [a.reg,a.type,a.label,a.location,TYPE_LABEL[a.type],liveryOf(a.reg)?.name].filter(Boolean).join(' ').toUpperCase().includes(query)));
  $('hgResult').textContent=shown.length+' avion'+(shown.length===1?'':'s')+' sur '+F.length+(uncertain?' · données partielles':'')+' · Un avion disponible au hangar peut être prévu au programme officiel.';
  const img = (a) => { const c = (S.plan2.company || []).find((x) => x.reg === a.reg && x.type === a.type); return typeof HangarPreview!=='undefined'?HangarPreview.choose(a.reg,a.type,c?.image,c?.liveryId):{src:c?.image||'',local:false,fallback:''}; };
  const renderCard = ([a, x]) => {
    const c = a.condition==null||a.condition===''||!Number.isFinite(+a.condition)?null:Math.max(0,Math.min(100,Math.round(+a.condition))), col = c == null ? '#8291a7' : c >= 80 ? '#3DBA6A' : c >= 60 ? '#E0A800' : '#C8102E';
    const lf = a.last_flight;
    const preview=img(a);
    const lastMaint = (S.hg.log || []).find((l) => l.reg === a.reg && l.kind === 'maintenance');
    const box = x.k === 'mt' && x.b ? '<div class="hg-box mt">🔧 <div><b>' + esc(lastMaint ? lastMaint.note : 'Maintenance') + '</b><br><span class="small">Disponible à ' + hLocal(x.b.until) + '</span></div><div class="hg-cd" data-cd="' + x.b.until + '"></div></div>'
      : x.k === 'mt' ? '<div class="hg-box mt">⛔ <div><b>Cloué au sol</b> : état ' + c + ' %. La direction doit terminer sa remise en état.</div></div>'
      : x.k === 'fly' ? '<div class="hg-box fly"><div><b>' + esc(x.t.replace('✈ ', '')) + '</b> jusqu’à ' + hLocal(x.b.until) + ' au plus tard.</div></div>'
      : x.k === 'ok' ? '<div class="hg-box ok"><div><b>Prêt à voler</b> depuis ' + esc(a.location) + '. Le prochain vol doit partir de là.</div></div>' : '';
    return '<div class="hg-ac' + (a.reg === S.hg.sel ? ' sel' : '') + (a.active ? '' : ' off') + '" data-hgsel="' + esc(a.reg) + '" role="button" tabindex="0" aria-pressed="' + (a.reg === S.hg.sel) + '">' +
      '<div class="img">'+(preview.src?'<img data-hg-preview data-fallback="'+esc(preview.fallback)+'" data-preview-local="'+preview.local+'" src="'+esc(preview.src)+'" alt="'+esc(preview.local?'Illustration de la flotte LAT '+a.reg:'Livrée actuelle de '+a.reg)+'" loading="lazy">':'')+'<span class="hg-preview-source"'+(!preview.local?' hidden':'')+'>Illustration LAT · hors ligne</span><div class="hg-no-preview"'+(preview.src?' hidden':'')+'>Photo de livrée non renseignée <small>'+esc(a.type||'')+'</small></div><span class="st hg-st ' + x.k + '">' + esc(x.t) + '</span></div><div class="bd">' +
      '<div class="row between"><div><div class="reg">' + esc(a.reg) + '</div><div class="ty">' + esc([a.label || a.type, a.engine, a.sim].filter(Boolean).join(' · ')) + '</div></div><div class="hg-loc">📍 <b>' + esc(a.location||'Position inconnue') + '</b></div></div>' + box +
      '<div class="muted small">Poste de stationnement : '+(!S.hg.error&&a.parkingGate?.reg===a.reg&&a.parkingGate.airport===a.location&&x.k!=='unknown'?'Dernier poste observé '+esc(a.parkingGate.label)+' · '+esc(hWhen(a.parkingGate.observed_at))+' (MSFS, à revalider)':'À confirmer')+'</div>' +
      '<div><div class="hg-cond">État de l’avion <span>' + (c==null?'Non renseigné':c+' %') + '</span></div><div class="hg-bar" aria-hidden="true"><i style="width:' + (c??0) + '%;background:' + col + '"></i></div></div>' +
      '<div class="hg-g3"><div><div class="k">Heures</div><b>' + (a.minutes==null?'—':hDur(a.minutes)) + '</b></div><div><div class="k">Vols</div><b>' + (a.cycles??'—') + '</b></div><div><div class="k">Grande visite</div><b>' + (a.since_check==null?'—':'dans '+Math.max(0,Math.round((150*60-a.since_check)/60))+' h') + '</b></div></div>' +
      '<div class="muted small">' + (lf ? 'Dernier vol : ' + esc(lf.callsign || '—') + ' ' + esc(lf.dep || '') + ' → ' + esc(lf.arr || '') + ' par ' + esc(lf.pilot || '?') + ', ' + hWhen(lf.at) : 'Aucun vol pour le moment') + '</div>' +
      '<div class="row">' + (x.k === 'ok' ? '<button class="btn small red" data-hgtake="' + esc(a.reg) + '">Préparer un vol avec ' + esc(a.reg) + '</button>' : x.k === 'mt' && x.b ? '<button class="btn small ghost" disabled>Disponible à ' + hLocal(x.b.until) + '</button>' : '') + '</div>' +
      '</div></div>';
  };
  // Only the presentation changes: use the actual model of each filtered hangar row.
  const root=$('hgFleet'), opened=S.hg.groupOpen||(S.hg.groupOpen=Object.create(null));
  const filtering=!!query||S.hg.filter!=='tous';
  if(!S.hg.groupFiltering) for(const group of root.querySelectorAll?.('details[data-hg-model]')||[]) opened[group.dataset.hgModel]=group.open;
  S.hg.groupFiltering=filtering;
  const models=new Map();
  for(const entry of shown) {
    const type=String(entry[0].type||'').trim().toUpperCase()||'AUTRE';
    if(!models.has(type))models.set(type,[]);
    models.get(type).push(entry);
  }
  const order=Object.keys(HANGAR_TYPES), rank=t=>order.includes(t)?order.indexOf(t):order.length;
  root.classList?.add?.('hg-grouped');
  root.innerHTML=models.size?[...models.entries()].sort(([a],[b])=>rank(a)-rank(b)||a.localeCompare(b)).map(([type,entries])=>{
    const title=Object.hasOwn(HANGAR_TYPES,type)?HANGAR_TYPES[type]:type==='AUTRE'?'Modèle non renseigné':type;
    return '<details class="hg-model-group" data-hg-model="'+esc(type)+'"'+(filtering||opened[type]?' open':'')+'><summary><span class="hg-model-name">'+esc(title)+'</span><span class="hg-model-count">'+entries.length+' appareil'+(entries.length===1?'':'s')+'</span></summary><div class="hg-fleet hg-model-cards">'+entries.slice().sort(([a],[b])=>String(a.reg).localeCompare(String(b.reg))).map(renderCard).join('')+'</div></details>';
  }).join(''):'<div class="empty">Aucun avion dans cette catégorie.</div>';

  // historique de l'avion choisi
  const L = (S.hg.log || []).filter((l) => l.reg === S.hg.sel).slice(0, 12);
  const wear = typeof HangarWear !== 'undefined' ? HangarWear.render(hangarState(S.hg.sel), S.hg.log, {admin:S.hg.admin, stale:!!S.hg.error}) : '';
  const pending=(S.hg.localCompletion||[]).filter(x=>x.reg===S.hg.sel).map(x=>'<div class="gen-warn">'+esc(x.reason)+' · '+esc(new Date(x.date).toLocaleDateString('fr-FR'))+'</div>').join('');
  $('hgHist').innerHTML = pending + wear + '<div class="row between"><h2>Historique de ' + esc(S.hg.sel || '') + '</h2><span class="sub">vols et maintenances</span></div>' + (L.length ? '<table class="hg-hist"><thead><tr><th>Date</th><th>Événement</th><th>Pilote</th><th class="r">Durée</th><th class="r">État</th></tr></thead><tbody>' +
    L.map((l) => {
      const ev = l.kind === 'vol' ? '<b>✈ ' + esc(l.callsign || 'Vol') + '</b> ' + esc(l.dep) + ' → ' + esc(l.arr) + (l.rate != null ? ' · atterrissage ' + l.rate + ' ft/min' : '')
        : l.kind === 'maintenance' ? '<b>🔧 Maintenance</b> · ' + esc(l.note) : '<b>Direction</b> · ' + esc(l.note);
      const cs = l.cond_before != null && l.cond_after != null ? (l.kind === 'maintenance' ? Math.round(l.cond_before) + ' % → ' + Math.round(l.cond_after) + ' %' : (l.cond_after - l.cond_before >= 0 ? '+' : '−') + Math.abs(Math.round((l.cond_after - l.cond_before) * 10) / 10) + ' %') : '';
      return '<tr><td>' + hWhen(l.at) + '</td><td>' + ev + '</td><td>' + esc(l.pilot) + '</td><td class="r">' + (l.minutes ? (l.minutes >= 60 ? hDur(l.minutes) : l.minutes + ' min') : '') + '</td><td class="r">' + cs + '</td></tr>';
    }).join('') + '</tbody></table>' : '<p class="muted">Pas encore d’historique pour cet avion.</p>');
  // barre de la direction
  const sel = hangarState(S.hg.sel);
  $('hgDir').hidden = !S.hg.admin||!!S.hg.error;
  if (S.hg.admin && sel && !S.hg.error) $('hgDir').innerHTML = '<span class="t">DIRECTION · ' + esc(sel.reg) + '</span>' +
    '<button data-hgadm="end_maint">Terminer la maintenance</button>' +
    '<input id="hgMove" maxlength="4" placeholder="OACI" aria-label="Aéroport où déplacer l’avion"><button data-hgadm="move">Déplacer</button>' +
    '<button data-hgadm="interruption-read">Régulariser un vol interrompu</button>' +
    '<button data-hgadm="fleet-recovery-read">Vérifier secteur(s) non effectué(s)</button>' +
    '<button data-hgadm="empty-day-rebuild">Relancer le programme vide</button>' +
    '<button data-hgadm="' + (sel.active ? 'retire' : 'restore') + '">' + (sel.active ? 'Retirer de la flotte' : 'Remettre dans la flotte') + '</button>' +
    (() => {
      const cur = liveryOf(sel.reg), opts = (S.livCat || []).filter((l) => planeTypeOf(l) === sel.type && (!l.deleted || (cur && cur.id === l.id)));
      return opts.length ? '<span style="width:12px"></span><select id="hgLivery" aria-label="Livrée de ' + esc(sel.reg) + '">' + opts.map((l) => '<option value="' + esc(l.id) + '"' + (cur && cur.id === l.id ? ' selected' : '') + '>' + esc(l.name.replace(/^Les Ailes Tricolores\s*[–-]\s*/, 'Livrée ')) + (l.perso ? ' (perso)' : l.version ? ' (v' + esc(l.version) + ')' : '') + '</option>').join('') + '</select><button data-hgadm="livery">Changer la livrée</button>' : '';
    })() +
    '<span style="width:12px"></span><input id="hgAddReg" maxlength="10" placeholder="F-HL.." aria-label="Immatriculation du nouvel avion"><select id="hgAddType" aria-label="Type du nouvel avion">' + Object.entries(TYPE_LABEL).map(([k,n])=>'<option value="'+esc(k)+'"'+(k==='A320'?' selected':'')+'>'+esc(n)+'</option>').join('') + '</select><button data-hgadm="add">+ Ajouter un avion</button>' +
    (S.hg.msg ? '<span class="msg">' + esc(S.hg.msg) + '</span>' : '') + (S.hg.interruption?.reg===sel.reg?renderInterruptionPanel(S.hg.interruption):'') + (S.hg.fleetRecovery?.reg===sel.reg?renderFleetRecoveryPanel(S.hg.fleetRecovery):'');
  tickHangar();
}
// Selected aircraft only; no automatic mutations. The server verifies exact snapshots.
function renderInterruptionPanel(state) {
  const rows=Array.isArray(state.rows)?state.rows:[];
  const explain={OCCURRENCE_NON_CONFIRMEE:'Affectation et programme différents',HORAIRE_NON_ECHU:'Horaire non échu',AVION_A_VERIFIER:'État ou position à vérifier',RESERVATION_A_VERIFIER:'Réservation récente ou ouverte',PRESENCE_A_VERIFIER:'Présence de vol récente',VOL_CONSIGNE:'Vol consigné ou vol ultérieur',ROTATION_SUIVANTE:'Rotation ultérieure à vérifier',ARCHIVE_EXISTANTE:'Déjà archivé'};
  return '<div class="hg-interruption"><b>Régularisation Direction · '+esc(state.reg)+'</b><p class="small">Uniquement après confirmation que le pilote a arrêté le simulateur. Le vol reste interrompu, aucun atterrissage ni heure de vol ne sera inventé. Le poste de stationnement sera à confirmer.</p>'+
    (state.error?'<p>'+esc(state.error)+'</p>':rows.length?rows.map((r,i)=>{
      const status=r.status==='eligible';
      return '<div class="row wrap" style="margin:8px 0"><b>'+esc(r.flight)+' · '+esc(r.departure)+' → '+esc(r.arrival)+' · '+esc(r.date)+' · '+esc(r.pilot||'Pilote')+'</b>'+
      (status?'<label>Aéroport <select id="hgInterruptAirport'+i+'"><option value="'+esc(r.departure)+'">'+esc(r.departure)+' · départ</option><option value="'+esc(r.arrival)+'">'+esc(r.arrival)+' · arrivée</option></select></label><label>Motif <select id="hgInterruptReason'+i+'"><option value="">Choisir</option><option value="METEO">Météo</option><option value="TECHNIQUE">Technique</option><option value="IMPREVU">Imprévu</option><option value="AUTRE">Autre</option></select></label><button data-hgadm="interruption-confirm" data-interruption-idx="'+i+'">Confirmer le repositionnement</button>':'<span>'+esc(explain[r.status]||'À vérifier')+'</span>')+'</div>';
    }).join(''):'<p>Aucune affectation échue à régulariser sur cet avion.</p>')+'<button data-hgadm="interruption-close">Fermer</button></div>';
}
function renderFleetRecoveryPanel(state){
  const r=state.data,rows=Array.isArray(r?.rows)?r.rows:[];
  const messages={NOT_NEEDED:'Aucun ancien secteur bloquant et position déjà vérifiée.',AFFECTATION_A_REGULARISER:'Affectation à régulariser séparément (vol interrompu).',SECTEUR_EN_COURS_OU_FUTUR:'Secteur en cours ou futur : ne pas clôturer.',AVION_A_VERIFIER:'État, maintenance ou position à vérifier.',RESERVATION_A_VERIFIER:'Réservation récente ou ouverte.',PRESENCE_A_VERIFIER:'Présence de vol récente.',VOL_CONSIGNE:'Vol consigné : aucune clôture automatique.',ARCHIVE_EXISTANTE:'Archive existante à vérifier.',TROP_DE_SECTEURS:'Trop de secteurs à vérifier ensemble.'};
  return '<div class="hg-interruption"><b>Remise en disponibilité · '+esc(state.reg)+'</b><p class="small">Vérifie que cet avion est réellement au parking à '+esc(r?.airport||'—')+' et que les secteurs listés n’ont jamais débuté. Aucun appareil ne sera déplacé, aucun atterrissage ni heure de vol ne sera inventé.</p>'+
    (state.error?'<p>'+esc(state.error)+'</p>':rows.map(x=>'<div class="row wrap" style="margin:5px 0"><b>'+esc(x.flight)+' · '+esc(x.departure)+' → '+esc(x.arrival)+' · '+esc(x.date)+'</b><span>'+esc(serviceTime(Date.parse(x.dep_at)))+' – '+esc(serviceTime(Date.parse(x.arr_at)))+'</span></div>').join('')+
    (r?.status==='eligible'?'<button data-hgadm="fleet-recovery-confirm">Confirmer le parking et archiver '+rows.length+' secteur(s)</button>':'<p>'+esc(messages[r?.status]||'État non confirmé.')+'</p>'))+
    ' <button data-hgadm="fleet-recovery-close">Fermer</button></div>';
}
function tickHangar() {
  document.querySelectorAll('[data-cd]').forEach((el) => {
    const s2 = Math.max(0, Math.round((+el.dataset.cd - Date.now()) / 1000));
    el.textContent = String(Math.floor(s2 / 3600)).padStart(2, '0') + ':' + String(Math.floor(s2 / 60) % 60).padStart(2, '0') + ':' + String(s2 % 60).padStart(2, '0');
    if (!s2 && !el.dataset.done) { el.dataset.done = 1; loadHangar(true); }
  });
}
setInterval(() => { if ($('tab-hgc').classList.contains('on')) tickHangar(); }, 1000);
setInterval(() => { if ($('tab-hgc').classList.contains('on')) loadHangar(true); }, 60000);
setTimeout(() => loadHangar(true), 5000);
document.addEventListener('click', async (e) => {
  const f = e.target.closest('[data-hgf]');
  if (f) { S.hg.filter = f.dataset.hgf; document.querySelectorAll('[data-hgf]').forEach((x) => { x.classList.toggle('on', x === f); x.setAttribute('aria-pressed', String(x === f)); }); renderHangar(); return; }
  const t = e.target.closest('[data-hgtake]');
  if (t) { S.plan2.myReg = t.dataset.hgtake; S.plan2.variant = 0; showTab('planning'); return; }
  const a = e.target.closest('[data-hgadm]');
  if (a && S.hg.sel) {
    const act = a.dataset.hgadm;
    let reg = S.hg.sel, val = null, type = null;
    if (act.startsWith('fleet-recovery-')||act==='empty-day-rebuild') {
      if(!S.hg.admin||S.hg.error||S.hg.interruptionBusy)return;
      if(act==='fleet-recovery-close'){S.hg.fleetRecovery=null;renderHangar();return;}
      if(act==='fleet-recovery-read'){
        S.hg.interruption=null;S.hg.interruptionBusy=true;a.disabled=true;
        try{const r=await afv.autoProgrammeRequest('fleet-recovery-read',{reg});
          if(S.hg.admin&&S.hg.sel===reg)S.hg.fleetRecovery={reg,data:r?.ok?r.data:null,error:r?.ok?null:'Module serveur de régularisation indisponible.'};
        }finally{S.hg.interruptionBusy=false;renderHangar();}return;
      }
      if(act==='fleet-recovery-confirm'){
        const expected=S.hg.fleetRecovery?.data;
        if(expected?.status!=='eligible'||expected.reg!==reg||!window.confirm('Confirmer que '+reg+' est réellement au parking à '+expected.airport+', que tous les '+expected.rows.length+' secteurs listés n’ont jamais débuté et qu’aucun vol/récupération n’est en cours ? Aucun vol ni changement de position ne sera inventé.'))return;
        S.hg.interruptionBusy=true;a.disabled=true;
        try{const r=await afv.autoProgrammeRequest(act,{expected,attested:true});S.hg.fleetRecovery=null;
          S.hg.msg=r?.ok&&r.data?.status==='reconciled'?reg+' · parking confirmé · '+r.data.archived+' secteur(s) non effectué(s) archivé(s).':r?.error||'État modifié ou non confirmé. Consulte de nouveau.';
          await loadHangar(true);await loadBookings(true);
        }finally{S.hg.interruptionBusy=false;renderHangar();}return;
      }
      if(!window.confirm('Relancer le programme UTC d’aujourd’hui uniquement s’il est entièrement vide et sans affectation ni archive ? Vérifie d’abord la position de tous les avions concernés. Aucun vol existant ni réservation ne sera modifié.'))return;
      S.hg.interruptionBusy=true;a.disabled=true;
      try{const r=await afv.autoProgrammeRequest('empty-day-rebuild',{day:new Date().toISOString().slice(0,10),attested:true});
        S.hg.msg=r?.ok&&r.data?.status==='rebuilt'?'Programme du jour régénéré : '+r.data.count+' secteur(s).':r?.ok&&r.data?.status==='empty'?'Aucun avion/secteur admissible. Le programme vide est conservé.':r?.error||'Programme non vide, non généré ou archive existante ; aucune modification.';
        if(r?.ok&&r.data?.status==='rebuilt')await loadPlanning(true,false);
      }finally{S.hg.interruptionBusy=false;renderHangar();}return;
    }
    if (act.startsWith('interruption-')) {
      if (!S.hg.admin || S.hg.error || S.hg.interruptionBusy) return;
      if (act==='interruption-close') {S.hg.interruption=null;renderHangar();return;}
      if (act==='interruption-read') {
        S.hg.interruptionBusy=true;a.disabled=true;
        try {
          const r=await afv.autoProgrammeRequest('interruption-read',{reg});
          if(S.hg.admin&&S.hg.sel===reg)S.hg.interruption={reg,rows:r?.ok&&Array.isArray(r.data?.rows)?r.data.rows:[],error:r?.ok?null:'Module de régularisation Direction indisponible sur le serveur.'};
        } finally {S.hg.interruptionBusy=false;renderHangar();}
        return;
      }
      if(act!=='interruption-confirm'||S.hg.interruption?.reg!==reg)return;
      const i=Number(a.dataset.interruptionIdx),expected=S.hg.interruption.rows?.[i];
      const airport=$('hgInterruptAirport'+i)?.value,reason=$('hgInterruptReason'+i)?.value;
      if(expected?.status!=='eligible'||expected.reg!==reg||![expected.departure,expected.arrival].includes(airport)|| !['METEO','TECHNIQUE','IMPREVU','AUTRE'].includes(reason)){S.hg.msg='Choisis le motif et l’aéroport.';renderHangar();return;}
      if(!window.confirm('Confirmer le vol interrompu '+expected.flight+' avec '+reg+' ? Le pilote a arrêté MSFS et il n’existe plus de vol ou de récupération en cours. Repositionnement administratif à '+airport+' uniquement, sans atterrissage ni vol enregistré. Le repos pilote sera conservé.'))return;
      S.hg.interruptionBusy=true;a.disabled=true;
      try {
        const r=await afv.autoProgrammeRequest('interruption-confirm',{expected,airport,reason,attested:true});
        S.hg.interruption=null;
        if(r?.ok&&r.data?.status==='reconciled')S.hg.msg='Vol interrompu régularisé · '+reg+' repositionné à '+airport+'.';
        else S.hg.msg=r?.error||'Les données ont changé. Vérifie et consulte de nouveau.';
        await loadHangar(true);await loadBookings(true);
      } finally {S.hg.interruptionBusy=false;renderHangar();}
      return;
    }
    if (act === 'livery') val = $('hgLivery').value;
    if (act === 'move') { val = ($('hgMove').value || '').trim().toUpperCase(); if (!/^[A-Z]{4}$/.test(val)) { S.hg.msg = 'Indique un code OACI de 4 lettres.'; renderHangar(); return; } }
    if (act === 'add') { reg = ($('hgAddReg').value || '').trim().toUpperCase(); type = $('hgAddType').value; if (!Object.hasOwn(HANGAR_TYPES,type)) { S.hg.msg = 'Type d’avion invalide.'; renderHangar(); return; } val = HANGAR_TYPES[type]; if (!/^[A-Z0-9-]{3,10}$/.test(reg)) { S.hg.msg = 'Immatriculation invalide.'; renderHangar(); return; } }
    a.disabled = true;
    const r = await afv.hangarAdmin(act, reg, val, type);
    S.hg.msg = r && r.ok ? 'Fait.' : (r && r.error) || 'Échec.';
    if (act === 'add' && r && r.ok) S.hg.sel = reg;
    await loadHangar(true); await loadBookings(true);
    return;
  }
  const s2 = e.target.closest('[data-hgsel]');
  if (s2 && !e.target.closest('button')) { S.hg.sel = s2.dataset.hgsel; S.hg.msg = ''; renderHangar(); }
});

// Ma journée : charger le plan SimBrief / aller au tracker
document.addEventListener('click', async (e) => {
  if (e.target.closest('[data-dayload]')) {
    const b = e.target.closest('[data-dayload]'); b.disabled = true; b.textContent = 'Chargement…';
    if(S.gen?.sheetOwn===true&&S.gen.flight&&!S.gen.flight.doneAt&&!S.freeFlight){await openFlightDossier(serviceExpected(S.gen.flight));return;}
    S.plan2.dayErr = '';
    try { const p = await afv.loadSimbrief(); const fit = planFitsPlanning(p); if (!fit.ok) throw new Error(fit.why); if(S.gen.sheetOwn&&S.gen.flight&&!S.gen.flight.doneAt&&!exactServicePlan(p,S.gen.flight))throw new Error('Ce dossier SimBrief ne correspond pas au numéro, avion ou immatriculation du vol choisi.'); S.plan = p; renderPlan(); renderMissionHint(); } catch (err) { S.plan2.dayErr = String((err && err.message) || err).replace(/^Error:\s*/, ''); }
    renderPlanning(); return;
  }
  if (e.target.closest('[data-daygo]')) showTab('vol');
});

document.addEventListener('click', (e) => { const o = e.target.closest('[data-tab-open]'); if (o) showTab(o.dataset.tabOpen); });

document.addEventListener('click', async (e) => {
  if (!e.target.closest('[data-dayclear]')) return;
  const d = S.plan2.data; if (!d) return;
  for (const k of d.mine.slice()) S.plan2.data = await afv.togglePlanning(k);
  renderPlanning();
});
// ---------------- direction : programme des vols ----------------
S.fadm = { rows: [], q: '', edit: null, msg: '' };
const DAYS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];
const CATALOGUE_MODELS = { A319:'A319',A320:'A320',A321:'A321',A359:'A350-900',B738:'737-800',B38M:'737 MAX 8',B77W:'777-300ER' };
async function renderFlightAdmin(reload) {
  const box = $('flightAdmin'); if (!box) return;
  if (!S.plan2.data) { try { S.plan2.data = await afv.getPlanning(false); } catch (e) { /* hors ligne */ } }
  if (!S.plan2.data || !S.plan2.data.admin || S.serviceAccess?.status!=='active' || S.serviceAccess.admin!==true) { box.hidden = true; if($('serviceDirection'))$('serviceDirection').hidden=true; return; }
  if($('serviceDirection'))$('serviceDirection').hidden=false;
  box.hidden = false;
  if (reload || !S.fadm.loaded) { const r = await afv.flightRows(); S.fadm.rows = r.rows || []; S.fadm.loaded = true; if (r.error) S.fadm.msg = r.error; }
  const e = S.fadm.edit || { number: '', from: 'LFPG', to: '', dep: '08:00', block: 90, type: 'A320', days: [1, 2, 3, 4, 5, 6, 7], note: '' };
  const q = S.fadm.q.trim().toUpperCase();
  const rows = S.fadm.rows.filter((r) => !q || [r.number, r.dep_airport, r.arr_airport].some((x) => String(x).includes(q))).sort((a, b) => (b.active - a.active) || a.number.localeCompare(b.number, 'fr', { numeric: true }));
  const inp = (id, v, ph, w, extra) => '<input id="' + id + '" value="' + esc(v) + '" placeholder="' + ph + '" style="width:' + w + 'px;height:34px;border:1px solid var(--line);border-radius:8px;padding:0 8px" ' + (extra || '') + '>';
  box.innerHTML = '<div class="row between wrap"><h2>Direction · programme des vols</h2><span class="muted small">' + S.fadm.rows.filter((r) => r.active).length + ' vols actifs · réservé à la direction</span></div>' +
    '<div class="card" style="background:#F7F8FB;box-shadow:none"><h3 class="caps">' + (S.fadm.edit && S.fadm.edit.existing ? 'Modifier ' + esc(e.number) : 'Ajouter un vol') + '</h3>' +
    '<div class="row wrap" style="gap:8px;align-items:end">' +
    '<label class="field">Numéro ' + inp('faNum', e.number, 'LAT1234', 100, S.fadm.edit && S.fadm.edit.existing ? 'readonly' : '') + '</label>' +
    '<label class="field">Départ ' + inp('faFrom', e.from, 'LFPG', 70) + '</label><label class="field">Arrivée ' + inp('faTo', e.to, 'LFMN', 70) + '</label>' +
    '<label class="field">Heure (UTC) ' + inp('faDep', e.dep, '08:00', 70) + '</label><label class="field">Durée (min) ' + inp('faBlock', e.block, '90', 70, 'type="number" min="20" max="1200"') + '</label>' +
    '<label class="field">Avion <select id="faType" style="height:34px;border:1px solid var(--line);border-radius:8px">' + Object.entries(CATALOGUE_MODELS).map(([code,label])=>'<option value="'+esc(code)+'"'+(e.type===code?' selected':'')+'>'+esc(label)+'</option>').join('') + '</select></label>' +
    '<div class="field">Jours <div class="row" style="gap:4px">' + DAYS.map((l, i) => '<label class="check" title="' + ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi', 'dimanche'][i] + '" style="gap:2px"><input type="checkbox" data-faday="' + (i + 1) + '"' + (e.days.includes(i + 1) ? ' checked' : '') + '>' + l + '</label>').join('') + '</div></div>' +
    '<label class="field">Note ' + inp('faNote', e.note || '', 'facultatif', 180) + '</label>' +
    '<button class="btn red" data-fasave>' + (S.fadm.edit && S.fadm.edit.existing ? 'Enregistrer' : 'Ajouter') + '</button>' + (S.fadm.edit ? '<button class="btn ghost" data-facancel>Annuler</button>' : '') + '</div>' +
    '<div class="small" id="faMsg" style="margin-top:6px;color:var(--red)">' + esc(S.fadm.msg) + '</div></div>' +
    '<div class="row" style="margin:10px 0"><input id="faSearch" value="' + esc(S.fadm.q) + '" placeholder="Rechercher un vol, un aéroport…" style="width:260px;height:34px;border:1px solid var(--line);border-radius:8px;padding:0 10px"></div>' +
    '<div data-paged-table><table class="plan-t"><thead><tr><th>Vol</th><th>Trajet</th><th>Départ</th><th>Durée</th><th>Avion</th><th>Jours</th><th></th></tr></thead><tbody>' +
    rows.slice(0, 300).map((r) => '<tr' + (r.active ? '' : ' style="opacity:.45"') + '><td class="n">' + esc(r.number) + '</td><td><b>' + esc(r.dep_airport) + ' → ' + esc(r.arr_airport) + '</b>' + (r.note ? '<div class="muted small">' + esc(r.note) + '</div>' : '') + '</td><td>' + esc(r.dep_utc) + 'Z</td><td>' + hm(r.block_min) + '</td><td>' + esc(CATALOGUE_MODELS[r.aircraft_type] || r.aircraft_type) + '</td>' +
      '<td class="small">' + ((r.days || []).length === 7 ? 'tous' : (r.days || []).map((d) => DAYS[d - 1]).join(' ')) + '</td><td><div class="row">' +
      (r.active ? '<button class="btn small ghost" data-faedit="' + esc(r.number) + '">Modifier</button><button class="btn small ghost" data-faoff="' + esc(r.number) + '">Retirer</button>' : '<span class="muted small">retiré</span><button class="btn small ghost" data-faon="' + esc(r.number) + '">Remettre</button>') + '</div></td></tr>').join('') +
    '</tbody></table></div>';
}
document.addEventListener('input', (e) => { if (e.target && e.target.id === 'faSearch') { S.fadm.q = e.target.value; const pos = e.target.selectionStart; renderFlightAdmin().then(() => { const i = $('faSearch'); i.focus(); i.setSelectionRange(pos, pos); }); } });
document.addEventListener('click', async (e) => {
  const ed = e.target.closest('[data-faedit]');
  if (ed) { const r = S.fadm.rows.find((x) => x.number === ed.dataset.faedit); S.fadm.edit = { existing: true, number: r.number, from: r.dep_airport, to: r.arr_airport, dep: r.dep_utc, block: r.block_min, type: r.aircraft_type, days: r.days || [], note: r.note || '' }; S.fadm.msg = ''; renderFlightAdmin(); trackerViewport.reveal($('flightAdmin')); return; }
  if (e.target.closest('[data-facancel]')) { S.fadm.edit = null; S.fadm.msg = ''; renderFlightAdmin(); return; }
  const off = e.target.closest('[data-faoff]');
  if (off) { if (!window.confirm('Retirer le vol ' + off.dataset.faoff + ' du programme ? Tu pourras le remettre plus tard.')) return; const r = await afv.flightRemove(off.dataset.faoff); S.fadm.msg = r.ok ? '' : r.error; await renderFlightAdmin(true); return; }
  const on = e.target.closest('[data-faon]');
  if (on) { const r0 = S.fadm.rows.find((x) => x.number === on.dataset.faon); const r = await afv.flightSave({ number: r0.number, from: r0.dep_airport, to: r0.arr_airport, dep: r0.dep_utc, block: r0.block_min, type: r0.aircraft_type, days: r0.days, note: r0.note, active: true }); S.fadm.msg = r.ok ? '' : r.error; await renderFlightAdmin(true); return; }
  if (e.target.closest('[data-fasave]')) {
    const f = { number: $('faNum').value.trim().toUpperCase().replace(/\s+/g, ''), from: $('faFrom').value.trim().toUpperCase(), to: $('faTo').value.trim().toUpperCase(), dep: $('faDep').value.trim(), block: +$('faBlock').value, type: $('faType').value,
      days: [...document.querySelectorAll('[data-faday]')].filter((x) => x.checked).map((x) => +x.dataset.faday), note: $('faNote').value.trim() };
    const bad = !/^LAT\d{2,4}[A-Z]?$/.test(f.number) ? 'Numéro de vol : LAT suivi de 2 à 4 chiffres (ex. LAT1234).'
      : !/^[A-Z0-9]{4}$/.test(f.from) || !/^[A-Z0-9]{4}$/.test(f.to) || f.from === f.to ? 'Aéroports : deux codes OACI différents de 4 lettres (ex. LFPG, LFMN).'
      : !/^([01]\d|2[0-3]):[0-5]\d$/.test(f.dep) ? 'Heure de départ en UTC, au format 08:30.'
      : !(f.block >= 20 && f.block <= 1200) ? 'Durée entre 20 et 1 200 minutes.' : !f.days.length ? 'Choisis au moins un jour.' : '';
    if (bad) { $('faMsg').textContent = bad; return; }
    if (!(S.fadm.edit && S.fadm.edit.existing) && S.fadm.rows.some((r) => r.number === f.number && r.active)) { $('faMsg').textContent = 'Ce numéro de vol existe déjà.'; return; }
    const r = await afv.flightSave(f);
    if (!r.ok) { $('faMsg').textContent = r.error; return; }
    S.fadm.edit = null; S.fadm.msg = '';
    await renderFlightAdmin(true);
  }
});

// ---------------- succès ----------------
S.ach = { list: [], cat: 'tous' };
async function loadAchievements() {
  try { S.ach.list = await afv.getAchievements(); } catch (e) { S.ach.list = []; }
  renderAchievements();
  try{renderAchievementDiscord(await afv.achievementDiscord());}catch(e){}
}
function renderAchievementDiscord(s){
  if(!s)return;$('achDiscordOpt').checked=!!s.enabled;$('achDiscordBackfill').disabled=!s.enabled;$('achDiscordRetry').disabled=!s.enabled;
  const issues=new Set(s.issues||[]),hint=issues.has('no_webhook')?' · salon Discord non configuré':issues.has('uncertain')?' · envoi incertain, demander à la direction':issues.has('evidence')?' · preuve du journal commun attendue':issues.has('service')?' · serveur Discord non configuré ou indisponible':'';
  const next=Number.isFinite(s.nextCheckAt)?' · prochaine vérification '+new Date(s.nextCheckAt).toLocaleTimeString('fr-FR',{hour:'2-digit',minute:'2-digit'}):'';
  const fq=s.flightQueue||{},queueHint=(fq.queued||fq.deferred)?' · journal partagé : '+(fq.queued||0)+' envoi(s) en attente, '+(fq.deferred||0)+' rapport(s) conservé(s) localement':'';
  $('achDiscordStatus').textContent=s.enabled?s.sent+' succès confirmés sur Discord · '+s.pending+' en attente'+hint+queueHint+next:'Désactivé : aucun nouvel envoi de succès.';
  const labels={sent:'Confirmé par Discord',queued:'À transmettre',pending:'Confirmation HTTP attendue',retry:'Refus confirmé · nouvel essai prévu',no_webhook:'Salon non configuré',evidence:'Journal partagé : critère non confirmé',uncertain:'Envoi incertain · pas de renvoi automatique',invalid:'Identifiant non pris en charge',service:'Serveur indisponible · vérification prévue'};
  const titles=new Map((S.ach.list||[]).map(a=>[a.id,a.title||a.name]));
  const rows=(s.journal||[]).map(x=>{
    const time=Number.isFinite(x.changedAt)?new Date(x.changedAt).toLocaleString('fr-FR'):'date inconnue';
    const p=x.proof;const detail=p?(p.kind==='journal'?'Journal partagé : '+p.value+'/'+p.target+(x.id.startsWith('heures-')?' h':''):'Critère local déclaratif ; journal partagé : '+p.value+'/'+p.target+' vol nécessaire')+(Number.isFinite(x.proofCheckedAt)?' · vérifié '+new Date(x.proofCheckedAt).toLocaleString('fr-FR'):''):(x.status==='evidence'?'Détail indisponible : la Direction doit actualiser la fonction Supabase des succès.':'');
    return '<div><b>'+esc(titles.get(x.id)||x.id)+'</b> · '+esc(labels[x.status]||'Non confirmé')+' · '+esc(time)+(detail?' · '+esc(detail):'')+'</div>';
  });
  const journal=$('achDiscordJournal');if(journal)journal.innerHTML=rows.length?'<p>Date du changement constaté par le Tracker (pas l’heure exacte du message Discord).</p>'+rows.join(''):'Aucun succès transmis ou en attente.';
}
$('achDiscordOpt').onchange=async()=>{try{renderAchievementDiscord(await afv.achievementDiscordEnable($('achDiscordOpt').checked));}catch(e){$('achDiscordStatus').textContent='Réglage non enregistré.';}};
$('achDiscordBackfill').onclick=async()=>{if(!window.confirm('Publier tes succès déjà obtenus dans le salon Discord de la compagnie ?'))return;try{renderAchievementDiscord(await afv.achievementDiscordBackfill());}catch(e){$('achDiscordStatus').textContent='Publication non confirmée.';}};
$('achDiscordRetry').onclick=async()=>{try{renderAchievementDiscord(await afv.achievementDiscordRetry());}catch(e){$('achDiscordStatus').textContent='Vérification indisponible.';}};
afv.on('ach:discord',renderAchievementDiscord);
function renderAchievements() {
  const L = S.ach.list, done = L.filter((a) => a.done);
  $('chipAch').hidden = !done.length; $('chipAch').textContent = done.length + '/' + L.length;
  if (!$('tab-succes').classList.contains('on') && L.length) return;
  const percent=L.length?Math.round(done.length/L.length*100):null;
  $('achCount').textContent = L.length?done.length + ' / ' + L.length:'—';
  $('achPercent').textContent=percent==null?'—':percent+' %';
  $('achBar').style.width=(percent??0)+'%';
  if(percent!=null) $('achProgress').setAttribute('aria-valuenow',String(percent)); else $('achProgress').removeAttribute('aria-valuenow');
  $('achProgressText').textContent=L.length?(L.length-done.length)+' succès restant(s)':'Succès indisponibles';
  for(const b of $('achStates').querySelectorAll('[data-achstate]')) {const selected=b.dataset.achstate===(S.ach.state||'all');b.classList.toggle('on',selected);b.setAttribute('aria-pressed',String(selected));}
  const last = done.filter((a) => a.doneAt).sort((a, b) => String(b.doneAt).localeCompare(String(a.doneAt)))[0];
  $('achLast').textContent = last ? 'Dernier succès : ' + last.title + ' (' + new Date(last.doneAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' }) + ')' : 'Aucun succès pour le moment : à toi de jouer !';
  const cats = ['tous', ...new Set(L.map((a) => a.cat))];
  $('achCats').innerHTML = cats.map((c) => '<button class="tag' + (S.ach.cat === c ? ' on' : '') + '" data-achcat="' + esc(c) + '" aria-pressed="' + (S.ach.cat === c) + '">' + (c === 'tous' ? 'Tous' : esc(c)) + ' · ' + (c === 'tous' ? done.length + '/' + L.length : L.filter((a) => a.cat === c && a.done).length + '/' + L.filter((a) => a.cat === c).length) + '</button>').join('');
  const state=S.ach.state||'all';
  const ratio=a=>Number.isFinite(a.value)&&a.target>0?Math.max(0,Math.min(1,a.value/a.target)):0;
  const show = L.filter(a=>(S.ach.cat==='tous'||a.cat===S.ach.cat)&&(state==='all'||(state==='done'?a.done:state==='near'?!a.done&&ratio(a)>=.75:!a.done))).sort((a,b)=>(b.done-a.done)||(ratio(b)-ratio(a)));
  $('achGrid').innerHTML = show.length ? show.map((a) => '<div class="ach' + (a.done ? ' done' : '') + '"><div class="i" aria-hidden="true">' + AchIcons.get(a.id, a.icon) + '</div><div style="flex:1;min-width:0"><div class="t">' + esc(a.title) + '</div><div class="d">' + esc(a.desc) + '</div>' +
    '<div class="p" role="progressbar" aria-label="'+esc(a.title)+'" aria-valuemin="0" aria-valuemax="100" aria-valuenow="'+Math.round(ratio(a)*100)+'"><i style="width:' + Math.round(ratio(a)*100) + '%"></i></div><div class="v">' + (a.done ? '✔ Débloqué' + (a.doneAt ? ' le ' + new Date(a.doneAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) : '') : fmt(a.value) + ' / ' + fmt(a.target)) + '</div></div></div>').join('') : '<p class="card muted">'+(L.length?'Aucun succès ne correspond aux filtres.':'Aucun succès disponible.')+'</p>';
}
document.addEventListener('click', (e) => {
  const state=e.target.closest('[data-achstate]'); if(state){S.ach.state=state.dataset.achstate;renderAchievements();return;}
  const c = e.target.closest('[data-achcat]'); if (c) { S.ach.cat = c.dataset.achcat; renderAchievements(); return; }
  if (e.target.closest('[data-achclose]')) { $('achToast').hidden = true; return; }
  if (e.target.closest('[data-achgo]')) { $('achToast').hidden = true; showTab('succes'); }
});

// nouveau succès après un vol : petite annonce + Max
const achQueue = [];
function achShowNext() {
  const a = achQueue.shift(); if (!a) return;
  $('achToast').innerHTML = '<div class="i" aria-hidden="true">' + AchIcons.get(a.id, a.icon) + '</div><div><b>Succès débloqué</b><div class="t">' + esc(a.title) + '</div><div class="d">' + esc(a.desc) + '</div><button class="btn small ghost" data-achgo style="margin-top:8px;color:#fff;border-color:#5F76AD">Voir mes succès</button></div><button data-achclose aria-label="Fermer">×</button>';
  $('achToast').hidden = false;
  try { maxSays('Bravo ! Nouveau succès débloqué : ' + a.title + '.'); } catch (e) { /* Max indisponible */ }
  setTimeout(() => { $('achToast').hidden = true; achShowNext(); }, 9000);
}
afv.on('ach:new', (list) => { for (const a of list || []) achQueue.push(a); if ($('achToast').hidden) achShowNext(); loadAchievements(); });
setTimeout(loadAchievements, 2000);
setTimeout(loadLive, 1500);

// ---------------- carte de roulage de Max ----------------
S.taxi = { data: null, vb: null, saidFor: '', side: 'dep', park: '' };
S.taxiAuthority = {};
const taxiCallsign = (value) => String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^TRICOLORE(?=\d)/, 'LAT');
const taxiPlanKey = (p) => p && !p.demo ? JSON.stringify([planKey(p), taxiCallsign(p.callsign || p.flightNumber), p.generatedAt || '']) : '';
function rememberTaxi(plan, packet, now = Date.now()) {
  const callsign = taxiCallsign(plan?.callsign || plan?.flightNumber);
  if (!taxiPlanKey(plan) || !callsign || callsign !== taxiCallsign(packet?.callsign)) return null;
  if (packet.kind !== 'arr' && (packet.kind !== 'dep' || !/^\d{2}[LRC]?$/i.test(packet.rwy || ''))) return null;
  return { ...packet, plan: taxiPlanKey(plan), at: now };
}
function currentTaxiAuthority(plan, side, saved, now = Date.now()) {
  return saved && saved.kind === side && saved.plan === taxiPlanKey(plan) &&
    now >= saved.at && now - saved.at < 40 * 60000 ? saved : null;
}
// side : 'dep' (parking → piste de départ) ou 'arr' (piste d'arrivée → parking, park = place demandée)
function taxiInfo(side) {
  const p = S.plan; side = side || S.taxi.side || 'dep';
  const ap = p && (side === 'arr' ? p.destination : p.origin); if (!ap || !ap.icao) return null;
  const synced = S.store.settings.batcSync !== false;
  const atc = synced && !S.taxi.park ? currentTaxiAuthority(p, side, S.taxiAuthority[side]) : null;
  const estimate = !atc && side === 'dep' ? depRunway() : '';
  const waiting = synced && side === 'dep' && !atc;
  const rwy = side === 'arr' || waiting ? '' : (atc?.rwy || estimate);
  const T = taxiLiveTelemetry();
  const t = T && T.lat != null ? { lat: T.lat, lon: T.lon } : null;
  const matched = S.pistes && S.pistes.for === planKey(p) && S.pistes.dep?.rwy;
  const source = atc ? (atc.from === 'atc-lat' ? 'atc-lat' : 'beyondatc') :
    side === 'arr' ? 'inconnue' : matched ? 'estimation' : p.origin.rwy ? 'simbrief' : 'inconnue';
  return { side, atc, ap: { icao: ap.icao, lat: ap.lat, lon: ap.lon }, rwy, estimate, waiting, source, pos: t };
}
let taxiRequest = 0;
async function loadTaxi(o) {
  const request = ++taxiRequest, key = taxiPlanKey(S.plan);
  if (o && o.side) { S.taxi.side = o.side; S.taxi.park = o.park || ''; }
  const i = taxiInfo();
  $('taxiTitle').textContent = S.taxi.side === 'arr' ? 'Roulage à l’arrivée' : 'Roulage au départ';
  if (!i) { const m = 'Charge d’abord ton plan SimBrief : je trouverai ' + (S.taxi.side === 'arr' ? 'ton aéroport d’arrivée.' : 'ta piste de départ.'); $('taxiSay').textContent = m; $('taxiMap').innerHTML = ''; return { ok: false, error: m }; }
  $('taxiSub').textContent = i.ap.icao + (i.atc?.rwy ? ' · piste ' + i.atc.rwy : i.estimate ? ' · piste estimée ' + i.estimate : S.taxi.park ? ' · parking ' + S.taxi.park : '');
  $('taxiSay').textContent = 'Je regarde le plan de ' + i.ap.icao + '…';
  $('taxiGuide').hidden = true;
  const options = { atc: i.atc, source: i.source, preview: i.waiting, estimate: i.estimate, ofp: {
    callsign: S.plan.callsign, origin: { icao: S.plan.origin.icao },
    destination: { icao: S.plan.destination.icao }, generatedAt: S.plan.generatedAt
  } };
  if (i.side === 'arr') Object.assign(options, { to: 'park', park: S.taxi.park });
  const d = await afv.getRoulage(i.ap, i.rwy, i.pos, options);
  if (request !== taxiRequest || key !== taxiPlanKey(S.plan)) return null;
  if (d.ok && i.waiting) d.say = 'Aperçu de l’aéroport. Attends la consigne de roulage du contrôle avant de suivre un itinéraire.';
  S.taxi.data = d; S.taxi.vb = null;
  $('taxiSay').textContent = d.ok ? d.say : d.error;
  $('taxiMapSource').textContent = d.source === 'msfs' ? 'Plan : scène MSFS.' : 'Plan : © contributeurs OpenStreetMap.';
  if (d.ok && d.park) $('taxiSub').textContent = i.ap.icao + ' · ' + (d.park.gate ? 'porte ' : 'parking ') + d.park.ref +
    (d.source === 'msfs' ? ' · scène MSFS' : ' · emplacement indicatif');
  renderTaxi();
  return d;
}
function taxiLiveTelemetry() { return S.posT || S.lastT; }
function taxiLivePosition(d) {
  const t = taxiLiveTelemetry();
  return t && Number.isFinite(t.lat) && Number.isFinite(t.lon) && t.onGround && taxiDist(t, d.center) < 8000 ? t : null;
}
function showTaxiGuide(packet) {
  const d = S.taxi.data;
  if (!d || packet?.id !== d.guide?.id) return;
  d.guide = packet;
  if (!$('taxiModal').hidden) renderTaxi();
}
afv.on('taxi:guide', showTaxiGuide);
// Projection de la carte de roulage (mètres autour du centre de l'aéroport)
function taxiProj(d) {
  const lat0 = d.center.lat, lon0 = d.center.lon, kx = Math.cos(lat0 * Math.PI / 180) * 111320, ky = 110540;
  return (a, b) => [((b - lon0) * kx).toFixed(1), (-(a - lat0) * ky).toFixed(1)];
}
// Le dessin est orienté au nord vrai, le cap du simulateur est magnétique.
function taxiHeading(t) {
  return Number.isFinite(t?.hdg) ? ((t.hdg + (t.magVar || 0)) % 360 + 360) % 360 : null;
}
// Cadrage : le chemin (avec de la marge), sinon tout l'aéroport ; ratio = hauteur / largeur de la carte
function taxiFit(d, ratio) {
  const P = taxiProj(d), r = d.route;
  {
    // cadrage : le chemin (avec de la marge), sinon tout l'aéroport
    const pts = r ? r.path.map((p) => P(p.lat, p.lon)).concat(d.thr ? [P(d.thr.lat, d.thr.lon)] : [], Number.isFinite(d.park?.lat) && Number.isFinite(d.park?.lon) ? [P(d.park.lat, d.park.lon)] : []) : d.ways.flatMap((w) => w.g.map((g) => P(g[0], g[1])));
    if (!pts.length) return [-150, -150 * ratio, 300, 300 * ratio];
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const [x,y] of pts) {
      x0 = Math.min(x0,x); x1 = Math.max(x1,x); y0 = Math.min(y0,y); y1 = Math.max(y1,y);
    }
    const pad = Math.max(150, (x1 - x0) * 0.12, (y1 - y0) * 0.12);
    x0 -= pad; x1 += pad; y0 -= pad; y1 += pad;
    let w = x1 - x0, h = y1 - y0;
    if (h / w < ratio) { const nh = w * ratio; y0 -= (nh - h) / 2; h = nh; } else { const nw = h / ratio; x0 -= (nw - w) / 2; w = nw; }
    return [x0, y0, w, h];
  }
}
function renderTaxi() {
  const d = S.taxi.data, svg = $('taxiMap');
  if (!d || !d.ok) { svg.innerHTML = ''; $('taxiGuide').hidden = true; return; }
  const g = d.guide?.info;
  $('taxiGuide').hidden = !g;
  if (g) $('taxiGuide').textContent = [g.current ? 'Sur ' + g.current : '', g.text,
    g.dist > 0 ? 'Dans ' + g.dist + ' m' : '', g.detail || ''].filter(Boolean).join(' · ');
  if (!S.taxi.vb) S.taxi.vb = taxiFit(d, (svg.clientHeight || 600) / (svg.clientWidth || 1000));
  svg.setAttribute('viewBox', S.taxi.vb.join(' '));
  svg.innerHTML = taxiMarkup(d, S.taxi.vb, svg.clientWidth || 1000);
}
// Dessin de la carte (même dessin dans le tracker et dans la fenêtre de Max par-dessus le simulateur)
function taxiMarkup(d, vb, widthPx, opts) {
  const compact = !!opts?.compact;
  const P = taxiProj(d), r = d.route;
  const exact = !!r && !r.approx && !r.missing?.length;
  const routeColor = exact ? '#B50F32' : '#9A580B';
  const [vx, vy, vw, vh] = vb;
  const px = vw / (widthPx || 1000); // mètres par pixel écran
  const line = (g) => g.map((q, i) => (i ? 'L' : 'M') + P(q[0], q[1]).join(' ')).join('');
  let h = '<rect x="' + vx + '" y="' + vy + '" width="' + vw + '" height="' + vh + '" fill="#EDF2F6"/>';
  for (const w of d.ways.filter((x) => x.k === 'rwy')) h += '<path d="' + line(w.g) + '" stroke="#3B4660" stroke-width="45" fill="none" stroke-linecap="butt"/><path d="' + line(w.g) + '" stroke="#fff" stroke-width="' + Math.max(1, px * 1.2) + '" stroke-dasharray="' + (30) + ' ' + (25) + '" fill="none"/>';
  for (const w of d.ways.filter((x) => x.k !== 'rwy')) h += '<path d="' + line(w.g) + '" stroke="' + (w.k === 'lane' ? '#D9DFEA' : '#C9D2E3') + '" stroke-width="' + (w.k === 'lane' ? 10 : 18) + '" fill="none" stroke-linecap="round" stroke-linejoin="round"/>';
  if (r) {
    const rp = r.path.map((q) => P(q.lat, q.lon).join(' '));
    // Le SVG est partagé avec Max, qui recadre la même scène en mode Suivi.
    // Les largeurs d'aperçu en mètres gonflaient les tirets au zoom et masquaient les voies.
    const tracé = ' points="' + rp.join(' ') + '" fill="none" vector-effect="non-scaling-stroke" stroke-linejoin="round"';
    if (exact) {
      h += '<polyline class="taxi-route-halo"' + tracé + ' stroke="#fff" stroke-width="7" stroke-linecap="round"/>';
      h += '<polyline class="taxi-route-confirmed"' + tracé + ' stroke="' + routeColor + '" stroke-width="4" stroke-linecap="round"/>';
    } else {
      const dash = ' stroke-linecap="butt" stroke-dasharray="9 6"';
      h += '<polyline class="taxi-route-halo"' + tracé + ' stroke="#fff" stroke-width="5"' + dash + '/>';
      h += '<polyline class="taxi-route-indicative"' + tracé + ' stroke="' + routeColor + '" stroke-width="3"' + dash + '/>';
    }
    // Les flèches indiquent le sens du chemin.
    const q = r.path.map((p) => P(p.lat, p.lon).map(Number)), aw = Math.max(5, px * 3.2);
    const step = Math.max(75, px * 22);
    let acc = step / 2;
    for (let i = 1; i < q.length; i++) {
      const dx = q[i][0] - q[i - 1][0], dy = q[i][1] - q[i - 1][1], L = Math.hypot(dx, dy); if (!L) continue;
      const ang = Math.atan2(dy, dx) * 180 / Math.PI;
      for (let d = acc; exact && d < L; d += step) {
        const x = q[i - 1][0] + dx * d / L, y = q[i - 1][1] + dy * d / L, tr = 'translate(' + x.toFixed(1) + ' ' + y.toFixed(1) + ') rotate(' + ang.toFixed(0) + ')';
        h += '<path class="lb" data-t="' + tr + '" transform="' + tr + '" d="M' + (-aw) + ' ' + (-aw) + ' L' + aw + ' 0 L' + (-aw) + ' ' + aw + '" fill="none" stroke="#fff" stroke-width="' + (aw * 0.45) + '" stroke-linecap="round" stroke-linejoin="round"/>';
      }
      acc = ((acc - L) % step + step) % step;
    }
  }
  // Un seul libellé par voie sur le tracé. En vue compacte, les autres voies restent en arrière-plan.
  const fs = px * 12, seen = new Set(), labels = [];
  const live = taxiLivePosition(d);
  const own = live ? P(live.lat, live.lon).map(Number) : null;
  if (own) labels.push([own[0] - 25 * px, own[1] - 25 * px, own[0] + 25 * px, own[1] + 25 * px]);
  function taxiLabel(text, x, y, kind) {
    const bw = (text.length * 0.62 + 1.15) * fs, bh = fs * 1.55;
    const rect = [x - bw / 2, y - bh / 2, x + bw / 2, y + bh / 2];
    if (rect[0] < vx || rect[1] < vy || rect[2] > vx + vw || rect[3] > vy + vh) return false;
    if (!compact && labels.some(b => rect[0] < b[2] + px * 4 && rect[2] > b[0] - px * 4 && rect[1] < b[3] + px * 4 && rect[3] > b[1] - px * 4)) return false;
    labels.push(rect);
    const color = kind === 'route' ? routeColor : '#253E59';
    const tr = 'translate(' + x + ' ' + y + ')';
    h += '<g class="lb taxi-tag" data-kind="' + kind + '" data-t="' + tr + '" transform="' + tr + '"><rect x="' + -bw / 2 +
      '" y="' + -bh / 2 + '" width="' + bw + '" height="' + bh + '" rx="' + fs * 0.3 + '" fill="' + color +
      '"/><text y="' + fs * 0.35 + '" text-anchor="middle" font-size="' + fs + '" font-weight="700" fill="#fff">' + esc(text) + '</text></g>';
    return true;
  }
  if (r?.end) {
    const [x,y] = P(r.end.lat,r.end.lon).map(Number);
    const parking = d.park?.ref || d.atc?.stand || 'Parking';
    const name = d.toPark ? (r.sceneStand && r.standLinked ? parking : 'Accès · ' + parking) :
      (r.approx ? 'Point indicatif' : d.atc?.holding || (r.holding === 'point d’arrêt' ? '' : r.holding) || 'Arrêt') + ' · ' + (d.rwy || 'piste');
    taxiLabel(name, x, y - fs * 1.6, 'target');
  }
  if (r?.names) {
    let runStart = 0;
    for (let i = 0; i < r.names.length; i++) {
      const name = r.names[i];
      if (r.names[i + 1] === name) continue;
      if (name && exact) {
        const a = r.path[runStart], b = r.path[i + 1], m = r.path[Math.floor((runStart + i + 1) / 2)];
        const [x,y] = P(m.lat,m.lon).map(Number);
        const text = name.replace(/^piste /, 'RWY ');
        if (!seen.has(text) && taxiDist(a,b) >= 20 && taxiLabel(text, x, y - fs * 1.15, 'route')) seen.add(text);
      }
      runStart = i + 1;
    }
  }
  for (const w of d.ways) {
    if (w.k !== 'rwy' || !w.ref || seen.has(w.ref) || w.g.length < 2) continue;
    const m = w.g[Math.floor((w.g.length - 1) / 2)], [x,y] = P(m[0],m[1]).map(Number);
    if (taxiLabel(w.ref, x, y, 'runway')) seen.add(w.ref);
  }
  if (r?.end) {
    const [ex, ey] = P(r.end.lat, r.end.lon), tr='translate('+ex+' '+ey+')';
    // Comme l'avion et les étiquettes, le repère garde sa taille écran
    // lorsque la fenêtre passe de la vue d'ensemble au suivi de l'avion.
    const side=px*9;
    h += '<g class="lb taxi-end" data-t="'+tr+'" transform="'+tr+'"><rect x="'+(-side/2)+'" y="'+(-side/2)+'" width="'+side+'" height="'+side+
      '" fill="'+(exact?'#E0A800':'#fff')+'" stroke="'+(exact?'#0A1E4A':'#9A580B')+'" stroke-width="'+(px*1.5)+'" transform="rotate(45)"/></g>';
  }
  if (r?.sceneStand && !r.standLinked && Number.isFinite(d.park?.lat) && Number.isFinite(d.park?.lon)) {
    const [ex, ey] = P(d.park.lat, d.park.lon).map(Number), tr='translate('+ex+' '+ey+')';
    h += '<g class="lb taxi-end" data-t="'+tr+'" transform="'+tr+'"><circle r="' + (px*5) + '" fill="#fff" stroke="#253E59" stroke-width="' + px + '"/></g>';
    taxiLabel(d.park.ref + ' · scène', ex, ey + fs * 1.6, 'target');
  }
  // La position du pilote provient de la télémétrie, y compris avant le suivi du vol.
  if (own) {
    const [x,y] = own, tr = 'translate(' + x + ' ' + y + ')';
    const hdg = taxiHeading(live) ?? 0;
    h += '<g class="lb taxi-own" data-t="' + tr + '" transform="' + tr + '"><circle r="' + (px * 16) +
      '" fill="#102640" stroke="#fff" stroke-width="' + (px * 2) + '"/><path transform="rotate(' + hdg +
      ') scale(' + px + ')" d="M0 -12 8 8 0 4 -8 8Z" fill="#FFD360"/></g>';
  }
  return h;
}
// Carte de roulage demandée (question à Max ou roulage du contrôle BeyondATC) :
// dans la fenêtre de Max par-dessus le simulateur (le simu garde le focus), sinon dans le tracker.
const TAXI_MAX_W = 352, TAXI_MAX_RATIO = 0.78;
S.taxiMax = null;
async function showTaxiMap(o) {
  if (S.store.settings.maxOverlay !== false) {
    try { await afv.maxOpen(); S.maxWin = true; } catch (e) { /* fenêtre indisponible : carte dans le tracker */ }
  }
  if (!S.maxWin) { try { await afv.showMain(); } catch (e) { /* déjà devant */ } return openTaxi(o); }
  const d = await loadTaxi(o); // calcul (la grande carte du tracker est prête aussi, sans s'ouvrir)
  if (!d) return null;
  S.taxiMax = d.ok ? { key: Date.now(), side: S.taxi.side, vb: taxiFit(d, TAXI_MAX_RATIO) } : null;
  pushMax();
  return d;
}
function taxiForMax() {
  const d = S.taxi.data, m = S.taxiMax;
  if (!m || !d || !d.ok) return null;
  // position de l'avion sur la carte (bouton « Suivre mon avion »)
  const live = taxiLivePosition(d);
  const me = live ? taxiProj(d)(live.lat, live.lon).map(Number) : null;
  const unreliable = !!d.atc && (!d.route || !!d.route.approx || !!d.route.missing?.length);
  const heading = taxiHeading(live);
  const positionKey = live ? [live.lat.toFixed(5), live.lon.toFixed(5), Math.round(heading ?? 0)].join('/') : '';
  if (m.positionKey !== positionKey) { m.positionKey = positionKey; m.svg = null; }
  m.svg ||= taxiMarkup(d, [m.vb[0] - m.vb[2], m.vb[1] - m.vb[3], m.vb[2] * 3, m.vb[3] * 3], TAXI_MAX_W * 3, { compact: true });
  return { key: m.key, title: $('taxiTitle').textContent, sub: $('taxiSub').textContent, vb: m.vb,
    legs: d.atc?.via?.length ? d.atc.via : d.route?.legs || [], say: d.say || '', me,
    heading,
    guide: d.guide, turnPoint: d.guide?.info?.point ? taxiProj(d)(d.guide.info.point.lat, d.guide.info.point.lon).map(Number) : null,
    unreliable,
    preview: !d.atc, source: d.atc?.from === 'atc-lat' ? 'ATC LAT' : d.atc ? 'BeyondATC' : '',
    mapSource: d.source === 'msfs' ? 'Scène MSFS' : '© OpenStreetMap',
    lw: m.vb[2] / TAXI_MAX_W, // mètres par pixel prévus pour les étiquettes (la fenêtre les garde à taille constante)
    svg: m.svg };
}
// pendant le roulage : l'avion avance sur la carte de Max ; elle se ferme au décollage ou une fois au parking
setInterval(() => {
  const m = S.taxiMax; if (!m) return;
  const d = S.taxi.data;
  let done = false;
  if (m.side === 'dep' && S.phase != null && S.phase >= 2) done = true;
  if (m.side === 'arr' && d?.guide?.info?.arrived) {
    // Laisser le temps de lire « arrivé », et ne jamais fermer sur la seule fin du tracé.
    m.arrivedAt ??= Date.now();
    done = Date.now() - m.arrivedAt >= 5000;
  }
  if (!S.flight && Date.now() - m.key > 20 * 60000) done = true;
  if (done) { S.taxiMax = null; pushMax(); return; }
  if (S.maxWin) pushMax();
}, 1000);
function taxiDist(a, b) { const k = Math.PI / 180, x = (b.lon - a.lon) * Math.cos((a.lat + b.lat) / 2 * k), y = b.lat - a.lat; return Math.sqrt(x * x + y * y) * 111195; }
async function openTaxi(o) { $('taxiModal').hidden = false; return loadTaxi(o && o.side ? o : { side: 'dep' }); }
$('btnTaxi').addEventListener('click', () => openTaxi({ side: 'dep' }));
$('btnTaxiClose').addEventListener('click', () => { $('taxiModal').hidden = true; });
$('taxiModal').addEventListener('click', (e) => { if (e.target === $('taxiModal')) $('taxiModal').hidden = true; });
$('btnTaxiAgain').addEventListener('click', () => loadTaxi());
$('btnTaxiListen').addEventListener('click', () => { const d = S.taxi.data; if (d && (d.say || d.error)) { maxStop(); maxSpeak(d.say || d.error, true); } });
(function taxiControls() {
  const svg = $('taxiMap');
  const toMap = (ev) => { const r = svg.getBoundingClientRect(), v = S.taxi.vb; return [v[0] + ((ev.clientX - r.left) / r.width) * v[2], v[1] + ((ev.clientY - r.top) / r.height) * v[3]]; };
  svg.addEventListener('wheel', (ev) => {
    if (!S.taxi.vb) return; ev.preventDefault();
    const [mx, my] = toMap(ev), v = S.taxi.vb, f = ev.deltaY > 0 ? 1.25 : 0.8;
    const w = Math.min(12000, Math.max(150, v[2] * f)), h = w * (v[3] / v[2]);
    S.taxi.vb = [mx - (mx - v[0]) * (w / v[2]), my - (my - v[1]) * (h / v[3]), w, h]; renderTaxi();
  }, { passive: false });
  let drag = null;
  svg.addEventListener('pointerdown', (ev) => { if (!S.taxi.vb) return; drag = { x: ev.clientX, y: ev.clientY, vb: S.taxi.vb.slice() }; svg.setPointerCapture(ev.pointerId); });
  svg.addEventListener('pointermove', (ev) => { if (!drag) return; const r = svg.getBoundingClientRect(); S.taxi.vb = [drag.vb[0] - ((ev.clientX - drag.x) / r.width) * drag.vb[2], drag.vb[1] - ((ev.clientY - drag.y) / r.height) * drag.vb[3], drag.vb[2], drag.vb[3]]; renderTaxi(); });
  svg.addEventListener('pointerup', () => { drag = null; });
})();
afv.on('auto:say', (m) => { if (S.paused) return; /* simulateur fermé : Max se tait */ if (m.level === 'red') addAlert('Max', m.text, 'red'); maxStop(); maxSays(m.text); });
// Synchro BeyondATC : dès la demande de repoussage, Max affiche la carte de roulage jusqu'à la piste de départ
// (le chemin exact du contrôle la remplace quand il donne le roulage)
afv.on('batc:push', async (p) => {
  if (!S.plan || S.plan.demo || S.store.settings.batcSync === false) return;
  const key = taxiPlanKey(S.plan) + (p && p.gate ? '-' + p.gate : '');
  if (S.pushMapKey === key || currentTaxiAuthority(S.plan, 'dep', S.taxiAuthority.dep)) return;
  S.pushMapKey = key;
  const d = await showTaxiMap({ side: 'dep' });
  if (d && d.ok) { maxStop(); maxSays(d.say); }
});
// Synchro BeyondATC : le contrôle vient de donner le roulage → Max ouvre la carte avec ce chemin
afv.on('batc:taxi', async (t) => {
  if (S.store.settings.batcSync === false) return;
  const accepted = rememberTaxi(S.plan, t);
  if (!accepted) return;
  S.taxiAuthority[t.kind] = accepted;
  if (t.kind === 'dep' && briefVisible()) renderBriefing(S.plan, false, true);
  const d = await showTaxiMap({ side: t.kind });
  if (d) { maxStop(); maxSays(d.ok ? d.say : d.error); }
});
// (Max n'annonce plus de chemin « maison » au roulage : il attend le roulage donné par le contrôle)

// ---------------- fond d'écran ----------------
const WALLS = [
  ['cockpit', 'Cockpit', 'url(assets/fond-cockpit.jpg) center/cover'],
  ['ciel', 'Ciel', 'linear-gradient(180deg,#5B8FD6 0%,#A9C8EE 45%,#EAF2FB 100%)'],
  ['tricolore', 'Tricolore', 'linear-gradient(115deg,#1F3E9C 0%,#1F3E9C 30%,#FFFFFF 30%,#FFFFFF 70%,#C8102E 70%,#C8102E 100%)'],
  ['nuit', 'Nuit', 'radial-gradient(ellipse at 30% 20%,#2B4C9B 0%,#0A1E4A 55%,#050E26 100%)'],
  ['uni', 'Uni', '#F2F4F8'],
  ['photo', 'Ma photo', '']
];
S.wall = { kind: 'cockpit', veil: 0.88, photo: null, hasPhoto: false };
function applyWall() {
  const w = S.wall, def = WALLS.find((x) => x[0] === w.kind) || WALLS[0];
  const bg = w.kind === 'photo' && w.photo ? 'url("' + w.photo + '") center/cover' : def[2];
  const v = w.kind === 'uni' ? 0 : w.veil;
  document.querySelectorAll('.content').forEach((el) => { el.style.background = 'linear-gradient(rgba(242,244,248,' + v + '),rgba(242,244,248,' + v + ')),' + bg; el.style.backgroundAttachment = 'fixed'; });
}
function renderWall() {
  $('wallGrid').innerHTML = WALLS.map(([k, l, bg]) => {
    const prev = k === 'photo' ? (S.wall.photo ? 'url("' + S.wall.photo + '") center/cover' : '') : bg;
    return '<button class="wall-opt' + (S.wall.kind === k ? ' on' : '') + '" data-wall="' + k + '" aria-pressed="' + (S.wall.kind === k) + '"><span class="pv" style="background:' + esc(prev || '#E4E9F3') + '">' + (k === 'photo' && !S.wall.photo ? '+' : '') + '</span>' + l + '</button>';
  }).join('') + '<button class="btn small ghost" data-wallpick>' + (S.wall.hasPhoto ? 'Changer ma photo…' : 'Choisir une photo sur mon PC…') + '</button>';
  $('wallVeil').value = Math.round(S.wall.veil * 100); $('wallVeilV').textContent = Math.round(S.wall.veil * 100) + ' %';
  $('wallVeil').disabled = S.wall.kind === 'uni';
}
async function pickWallPhoto() {
  let r; try { r = await afv.wallPick(); } catch (e) { r = { ok: false, error: 'Impossible d’utiliser cette image.' }; }
  if (r && r.ok) { S.wall = r; applyWall(); renderWall(); $('wallMsg').textContent = 'Ta photo est en fond d’écran. Règle le voile si le texte est difficile à lire.'; }
  else if (r && r.error) $('wallMsg').textContent = r.error;
}
$('btnWall').addEventListener('click', () => { $('wallMsg').textContent = ''; renderWall(); $('wallModal').hidden = false; });
$('btnWallOk').addEventListener('click', () => { $('wallModal').hidden = true; });
$('wallGrid').addEventListener('click', async (e) => {
  if (e.target.closest('[data-wallpick]')) { pickWallPhoto(); return; }
  const b = e.target.closest('[data-wall]'); if (!b) return;
  if (b.dataset.wall === 'photo' && !S.wall.hasPhoto) { pickWallPhoto(); return; }
  S.wall = await afv.wallSet({ kind: b.dataset.wall }); applyWall(); renderWall();
});
let wallT = 0;
$('wallVeil').addEventListener('input', () => {
  S.wall.veil = +$('wallVeil').value / 100; $('wallVeilV').textContent = $('wallVeil').value + ' %'; applyWall();
  clearTimeout(wallT); wallT = setTimeout(() => afv.wallSet({ veil: S.wall.veil }), 400);
});
afv.wallGet().then((w) => { if (w) { S.wall = w; applyWall(); } }).catch(() => {});

// ---------------- livrées perso (depuis le PC) ----------------
async function addPersoLivery(kind) {
  $('livAddMsg').textContent = 'Lecture de la livrée…';
  let r; try { r = await afv.liveryAddPerso(kind); } catch (e) { r = { ok: false, error: 'Impossible de lire cette livrée.' }; }
  if (r.canceled) { $('livAddMsg').textContent = ''; return; }
  $('livAddMsg').textContent = r.ok ? '« ' + r.name + ' » ajoutée' + (r.installed ? ' et installée dans MSFS. Redémarre MSFS 2024 pour la voir.' : '. Choisis ton dossier Community pour l’installer.') : r.error;
  $('livAddMsg').style.color = r.ok ? '' : 'var(--red)';
  await loadLiveries(true);
}
$('btnLivAddZip').addEventListener('click', () => addPersoLivery('zip'));
$('btnLivAddDir').addEventListener('click', () => addPersoLivery('folder'));
$('livList').addEventListener('change', async (e) => {
  const t = e.target.closest('[data-livtype]'); if (!t) return;
  await afv.liveryPersoType(t.dataset.livtype, t.value); await loadLiveries(false);
});
$('livList').addEventListener('click', async (e) => {
  const sh = e.target.closest('[data-livshare]');
  if (sh) { sh.disabled = true; const r = await afv.liveryShare(sh.dataset.livshare); if (r && r.ok) maxSays('C’est envoyé : tous les pilotes peuvent maintenant installer cette livrée depuis leur rubrique Livrées.'); await loadLiveries(true); return; }
  const un = e.target.closest('[data-livunshare]');
  if (un) { un.disabled = true; const r = await afv.liveryUnshare(un.dataset.livunshare); if (r && !r.ok) $('livAddMsg').textContent = r.error || 'Échec.'; await loadLiveries(true); return; }
  const del = e.target.closest('[data-livdel]');
  if (del) {
    const l = LV.data && LV.data.livrees.find((x) => x.id === del.dataset.livdel); if (!l) return;
    LV.del = l;
    $('livDelText').textContent = '« ' + l.name + ' » (' + (l.aircraft || '') + ') ' + (l.installed && !l.manual ? 'sera désinstallée de MSFS et retirée de ta liste.' : 'sera retirée de ta liste.') +
      (l.perso ? ' C’est une livrée perso : elle disparaît pour de bon (le fichier d’origine reste sur ton PC).' : ' « Supprimer définitivement » : elle ne reviendra plus, même avec « Les réafficher ».');
    $('btnLivDelSoft').hidden = !!l.perso;
    $('livDelModal').hidden = false;
    return;
  }
  const f = e.target.closest('[data-livforget]'); if (!f) return;
  f.disabled = true; await afv.liveryForgetPerso(f.dataset.livforget); await loadLiveries(true);
});

document.addEventListener('click', async (e) => {
  if (!e.target.closest('#btnLivUnhide')) return;
  await afv.liveryUnhideAll(); $('livAddMsg').textContent = 'Toutes les livrées sont de nouveau dans ta liste.'; await loadLiveries(false);
});

// fenêtre de suppression d'une livrée : réaffichable ou définitive
async function doLivDelete(definitive) {
  const l = LV.del; $('livDelModal').hidden = true; if (!l) return;
  const r = await afv.liveryDelete(l.id, definitive);
  $('livAddMsg').style.color = r.ok ? '' : 'var(--red)';
  $('livAddMsg').textContent = r.ok ? '« ' + l.name + ' » supprimée' + (r.definitive ? ' définitivement' : '') +
    (r.manual ? ' de ta liste (installée à la main : ses fichiers restent dans le dossier Community).' : r.uninstalled ? ' et désinstallée de MSFS.' : '.') : r.error;
  await loadLiveries(false);
}
$('btnLivDelSoft').addEventListener('click', () => doLivDelete(false));
$('btnLivDelHard').addEventListener('click', () => doLivDelete(true));
$('btnLivDelCancel').addEventListener('click', () => { $('livDelModal').hidden = true; });

document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-livrestore]'); if (!b) return;
  b.disabled = true; await afv.liveryRestore(b.dataset.livrestore);
  $('livAddMsg').style.color = ''; $('livAddMsg').textContent = 'Livrée remise dans ta liste.';
  await loadLiveries(false);
});

// ---------------- journal de bugs ----------------
window.addEventListener('error', (e) => { try { afv.journalAdd('erreur', 'écran : ' + (e.message || '') + ' (' + (e.filename || '').split('/').pop() + ':' + (e.lineno || '') + ')' + (e.error && e.error.stack ? ' ' + e.error.stack : '')); } catch (err) { /* rien */ } });
window.addEventListener('unhandledrejection', (e) => { try { afv.journalAdd('erreur', 'écran, promesse : ' + ((e.reason && e.reason.stack) || e.reason)); } catch (err) { /* rien */ } });
{ const ce = console.error.bind(console); console.error = (...a) => { try { afv.journalAdd('erreur', 'écran : ' + a.map((x) => (x && x.stack) || (typeof x === 'object' ? JSON.stringify(x) : x)).join(' ')); } catch (err) { /* rien */ } ce(...a); }; }
async function refreshDiagnosticJournal() {
  const box = $('journalRecent');
  try {
    const r = await afv.journalRecent();
    box.textContent = r?.text || 'Aucun événement enregistré pour le moment.';
    box.scrollTop = box.scrollHeight;
  } catch (e) { box.textContent = 'Impossible de lire le journal.'; }
}
async function exportDiagnosticJournal(status) {
  try {
    const r = await afv.journalExport();
    status.textContent = r?.ok ? 'Journal enregistré. Relis-le avant de le partager.' : r?.error ? 'Impossible d’enregistrer le journal.' : '';
  } catch (e) { status.textContent = 'Impossible d’enregistrer le journal.'; }
}
$('btnJournalView').addEventListener('click', () => { $('journalDialog').showModal(); void refreshDiagnosticJournal(); });
$('journalRefresh').addEventListener('click', refreshDiagnosticJournal);
$('journalDialogExport').addEventListener('click', () => exportDiagnosticJournal($('journalDialogMsg')));
$('btnJournal').addEventListener('click', () => exportDiagnosticJournal($('journalMsg')));



