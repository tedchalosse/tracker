'use strict';
// Processus principal : fenêtre, connexion au simulateur, moteur du vol et sauvegardes.

const path = require('path');
const fs = require('fs');
const { app, BrowserWindow, ipcMain, dialog, shell, Tray, Menu, nativeImage } = require('electron');
const { SimLink } = require('./sim');
const { FlightEngine, PHASES } = require('./flight');
const recovery = require('./recovery');
const cancellation=require('./flight-cancellation');
const rotation = require('./rotation');
const debrief = require('./debrief');
const hangarCompletion = require('./hangar-completion');
const discordPlanning = require('./planning-discord');
const boardPresence=require('./discord-board-presence'),boardSignal=new boardPresence.BoardPresence();
function boardSend(t){try{const who=pilotAccess?.allowed?pilotAccess.state.matricule:'';
 const p=boardPresence.payload({flight,selected:store.genFlight,owner:store.genPilotMatricule,who,share:store.settings.liveShare!==false,discord:store.settings.discordFlights!==false,chat:store.settings.chat!==false,paused:flightPaused,telemetry:t});
 if(!chatRef)return;void boardSignal.tick(p,async data=>{await chatRef.session();if(!pilotAccess?.allowed||pilotAccess.state.matricule!==who)return {error:{code:'ACCESS'}};return chatRef.sb.rpc('lat_discord_observe',data);});
 }catch(_){/* Discord must never block tracking or report completion. */}
}
const { advisory } = require('./paliers');
const { fetchOfp } = require('./simbrief');
const { DemoFlight, demoPlan } = require('./demo');
const { autoUpdater } = require('electron-updater');
const { MaxVoice } = require('./voice');
const { Proc } = require('./proc');
const { Pistes } = require('./pistes');
const career = require('./career');
const { Liveries } = require('./liveries');
const ua = require('./ua');
const CHANGELOG = require('./changelog.json');
const achievements = require('./achievements');
const achievementDiscord = require('./achievement-discord');
const hubs = require('./hub');
const ponct = require('./ponctualite');
const carnet = require('./carnet');
const logbook = require('./logbook-stats');
const assignmentPortal=require('./assignment-portal');
const autoProgrammePortal=require('./auto-programme-portal');
const autoProgrammeEffective=require('./auto-programme-effective');
const serviceAssignments=require('./service-assignment-read');
const serviceRotation=require('../renderer/service-rotation');
const generateur = require('./generateur');
// programme de la compagnie connu (serveur ou intégré) pour noter la ponctualité ; journal des vols de la compagnie
let companyProgram = require('./lat').BUNDLED.flights;
let autoProgrammeEvidence=null;
let onFlightDone = () => {};
let flightStarting = false;
let onAchievementChanged = () => {};
let onRotationReport = () => {};
let onDayChanged = () => {}; // « Ma journée » a changé : liste Discord mise à jour (branché au démarrage)

const VERSION = require('../package.json').version;

// Filet de sécurité : une erreur imprévue (par exemple un paquet abîmé envoyé par le simulateur)
// est notée dans « erreurs.log » au lieu d'afficher une fenêtre d'erreur et de bloquer le tracker.
// Journal de bugs (journal.log) : à exporter depuis Réglages pour comprendre un problème
let journal = null;
const getJournal = () => journal || (journal = new (require('./journal').Journal)(app.getPath('userData'), VERSION));
const { runwayDecision, taxiDecision } = require('./diagnostics');
const jlog = (kind, text) => { try { getJournal().add(kind, text); } catch (e) { /* rien */ } };
process.on('unhandledRejection', (e) => jlog('erreur', 'promesse : ' + ((e && e.stack) || e)));
{ const ce = console.error.bind(console), cw = console.warn.bind(console);
  console.error = (...a) => { jlog('erreur', a.map((x) => (x && x.stack) || (typeof x === 'object' ? JSON.stringify(x) : x)).join(' ')); ce(...a); };
  console.warn = (...a) => { jlog('alerte', a.join(' ')); cw(...a); }; }
process.on('uncaughtException', (e) => {
  jlog('erreur', 'plantage évité : ' + ((e && e.stack) || e));
  try {
    const f = path.join(app.getPath('userData'), 'erreurs.log');
    fs.appendFileSync(f, new Date().toISOString() + ' v' + VERSION + ' ' + ((e && e.stack) || e) + '\n');
  } catch (err) { /* rien */ }
  console.error(e);
});
let win = null;
const sim = new SimLink();
// GSX (n'importe quel avion) : étapes annoncées par Max, durées et passagers dans le rapport
const { GsxWatch } = require('./gsx');
const gsxWatch = new GsxWatch(); // QNH réel à l'arrivée (envoyé par le tracker), alignement autorisé par BeyondATC
// Guidage du départ et de l'arrivée. L'identifiant associe les consignes au bon itinéraire.
const { TaxiGuide } = require('./guidage');
let taxiGuide = null, taxiGuideAt = 0, taxiGuideId = 0;
function guideSnapshot() {
  return taxiGuide ? { id: taxiGuide.id, info: taxiGuide.nextInfo() } : null;
}
function startTaxiGuide(route, runway = '', holding = '') {
  if (!route?.ok || route.approx || route.missing?.length || route.path.length < 2) {
    taxiGuide = null;
    return null;
  }
  const g = new TaxiGuide({ ...route, runway, holding: holding || route.holding });
  if (taxiGuide?.key !== g.key) {
    taxiGuide = g;
    taxiGuide.id = ++taxiGuideId;
  }
  return guideSnapshot();
}
function taxiGuideTick(t) {
  if (!taxiGuide || !t) return;
  if (!t.onGround) { taxiGuideOut({ id: taxiGuide.id, info: null }); taxiGuide = null; return; }
  const now = Date.now(); if (now - taxiGuideAt < 1000) return; taxiGuideAt = now;
  const lines = taxiGuide.update(t);
  for (const text of lines) { send('auto:say', { text, level: '' }); if (flight) flight.log.push({ time: new Date().toISOString(), type: 'roulage', text }); }
  taxiGuideOut(guideSnapshot());
}
let taxiGuideOut = () => {};
let airportsPrefetch = () => {};

// ---------- sauvegarde locale (dossier de l'utilisateur) ----------
const dataDir = () => app.getPath('userData');
const storeFile = () => path.join(dataDir(), 'donnees.json');
const cancelFile = () => path.join(dataDir(),'annulations-vol.json');
const defaults = {
  settings: { pilot: '', simbrief: '', announcements: true, volume: 0.8, hard1: 600, hard2: 900, maxVoice: true, maxVolume: 0.9, closeToTray: true, discord: true, discordFlights: true, chat: true, liveShare: true, maxOverlay: true, maxPos: null, community: '', uaDir: '' },
  fleet: [],
  sounds: {},
  feedback: [],
  career: { accepted: [], active: null }
};
let store = JSON.parse(JSON.stringify(defaults));
function loadStore() {
  try {
    const raw = JSON.parse(fs.readFileSync(storeFile(), 'utf8'));
    store = Object.assign({}, defaults, raw, { settings: Object.assign({}, defaults.settings, raw.settings || {}), career: Object.assign({ accepted: [], active: null }, raw.career || {}) });
  } catch (e) { /* premier lancement */ }
}
function saveStore() {
  fs.mkdirSync(dataDir(), { recursive: true });
  recovery.atomic(storeFile(), store);
}
const reportsDir = () => path.join(dataDir(), 'rapports');

function logbookPerson() {
  // Identité locale du pilote autorisé ; le matricule n'est jamais fourni
  // par le renderer. Les anciens rapports sans matricule sont liés par nom.
  return { pilot:store.settings.pilot, matricule:pilotAccess?.state?.matricule || '' };
}
function personalLogbook() {
  return logbook.summary(allReports(),logbookPerson(),{includeDemo:!!pilotAccess?.state?.admin});
}
function listReports() {
  const personal = personalLogbook();
  // Liste récente utilisée aussi par le planning ; aucune donnée d'un autre pilote.
  return personal.reports.concat(personal.demo).sort((a,b)=>Date.parse(b.date)-Date.parse(a.date)).slice(0,50);
}

// Tous les rapports (pour la carrière), du plus récent au plus ancien.
function allReports() {
  try {
    return fs.readdirSync(reportsDir()).filter((f) => f.endsWith('.json')).sort().reverse()
      .map((f) => { try { return JSON.parse(fs.readFileSync(path.join(reportsDir(), f), 'utf8')); } catch (e) { return null; } })
      .filter(Boolean);
  } catch (e) { return []; }
}
// Lignes volées ces 3 derniers jours (d'après le nom des rapports : 2026-12-03-14-20-05_GCTS-LEPA.json),
// pour que le Planning du jour ne repropose pas la même rotation le lendemain
function recentRoutes(days) {
  const since = Date.now() - (days || 3) * 86400000;
  try {
    return fs.readdirSync(reportsDir()).map((f) => /^(\d{4})-(\d\d)-(\d\d)-(\d\d)-(\d\d)-(\d\d)_([A-Z0-9]{3,4})-([A-Z0-9]{3,4})\.json$/.exec(f))
      .filter((m) => m && Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]) >= since).map((m) => m[7] + '-' + m[8]);
  } catch (e) { return []; }
}
let careerData = null;
const missionsList = () => (careerData && careerData.get('missions.json').data) || [];
// hub du pilote, donné tout seul par le tracker et gardé
function myHub() {
  const h = hubs.assign(store.hub, store.settings && store.settings.pilot);
  if (store.hub !== h) { store.hub = h; try { saveStore(); } catch (e) { /* enregistré au prochain changement */ } }
  return h;
}
function personalAchievements(){
  const reports=allReports().filter(r=>r.mode!=='demo'&&logbook.isMine(r,logbookPerson()));
  const c=career.compute(reports,store.career,missionsList(),Date.now());c.hub=myHub();
  return achievements.compute(reports,c);
}
const careerState = (now) => {
  const c = career.compute(allReports(), store.career, missionsList(), now || Date.now());
  const hub = myHub(), h = hubs.byIcao(hub);
  c.hub = hub; c.hubName = h ? h.name : hub;
  c.hubFlights = allReports().filter((r) => r.mode !== 'demo' && (r.from === hub || r.to === hub)).length;
  return c;
};

// Remet en service les avions dont la réparation est terminée.
function refreshFleet() {
  const now = Date.now();
  let changed = false;
  for (const a of store.fleet) {
    if (a.repairUntil && a.repairUntil <= now) { a.repairUntil = null; a.reason = ''; a.health = 100; changed = true; }
  }
  if (changed) saveStore();
}

// ---------- vol en cours ----------
let flight = null; // { engine, plan, mode, aircraft, demo, timer, log }
let lastSent = 0;

// ce que le tracker montre ou fait dire à Max est aussi noté dans le journal de bugs
const JOURNAL_CH = { 'auto:say': 'max', 'gsx:event': 'gsx', 'sim:status': 'simu', 'flight:paused': 'vol', 'auto:askDescent': 'max', 'auto:askAppr': 'max', 'batc:taxi': 'beyondatc', 'batc:clearance': 'beyondatc', 'batc:push': 'beyondatc' };
const send = (ch, data) => {
  try {
    if (JOURNAL_CH[ch]) jlog(JOURNAL_CH[ch], ch + ' ' + JSON.stringify(data));
    else if (ch === 'flight:event' && data && !/^(tick)$/.test(data.type)) jlog('vol', JSON.stringify(data));
  } catch (e) { /* rien */ }
  if (win && !win.isDestroyed()) win.webContents.send(ch, data);
};

// ---------- scènes des aéroports du jour (comme MSFS Addons Linker) ----------
const scenes = require('./scenes');
const serviceScenes=require('./service-scenes');
let sceneSequence=0;
function scenesIdle(){return !flight&&!flightStarting&&!recoveryBlocked;}
function scenesApply(icaos,opts={}) {
  if (!store.settings || store.settings.scenesAuto === false || !scenesIdle()) return;
  const sequence=++sceneSequence;
  setTimeout(() => {
    if(sequence!==sceneSequence||!scenesIdle()||store.settings.scenesAuto===false||opts.still&&!opts.still())return;
    try {
      const community = scenes.communityDir();
      if (!community) { send('scenes:changed', { error: 'Je ne trouve pas le dossier Community de MSFS 2024.' }); return; }
      const libs = scenes.libraries(community, store.settings.scenesLib || []);
      if (!libs.length) { send('scenes:changed', { error: 'Je ne trouve pas ta bibliothèque de scènes : choisis-la dans les Réglages.' }); return; }
      store.sceneLinks = store.sceneLinks || [];
      // Only local, previously linked scenery is retained; additions come from
      // the current verified route, not from stale persisted airport metadata.
      const wanted=serviceScenes.codes(icaos);if(!wanted.length)return;
      const keep=serviceScenes.codes([...wanted,...(opts.preserve||[]),...(sim.connected?store.sceneLinks.map(x=>x.icao):[])]);
      const rel = scenes.release(store.sceneLinks, keep); store.sceneLinks = rel.left;
      const r = scenes.activate(wanted.filter((i) => !store.sceneLinks.some((l) => l.icao === i)), community, scenes.scan(libs), store.sceneLinks, { community: scenes.scan([community], 2) });
      saveStore();
      let conflicts = []; try { conflicts = scenes.conflicts(keep, path.dirname(community)); } catch (e) { /* rien */ }
      send('scenes:changed', { added: r.added, already: r.already, missing: r.missing, removed: rel.removed, conflicts, simRunning: sim.connected,scope:opts.scope,airports:keep });
    } catch (e) { send('scenes:changed', { error: 'Scènes : ' + ((e && e.message) || e) }); }
  }, 50);
}
function scenesRelease() {
  sceneSequence++;
  if(!scenesIdle())return;
  store.sceneDuty=null;
  try {
    if(store.settings.scenesAuto!==false&&store.sceneLinks?.length){
      const r=scenes.release(store.sceneLinks,[]);store.sceneLinks=r.left;
      if(r.removed.length)send('scenes:changed',{removed:r.removed,simRunning:sim.connected});
    }
    saveStore();
  } catch(e) { /* rien */ }
}

// Vol en pause : le simulateur est fermé ou revenu au menu (plus de données depuis 20 s). Le vol est gardé
// (on peut le reprendre), mais le pilote n'apparaît plus « en vol » chez les autres.
let lastTelemetry = 0, flightPaused = false;
function setPaused(p, reason = '') {
  const changed = flightPaused !== p || (p && flight?.recoveryReason !== reason);
  flightPaused = p;
  if (!changed) return;
  if (p && live) live.update(null);
  if (flight) {
    flight.recoveryReason = reason;
    flight.log.push({ time: new Date().toISOString(), type: 'pause', text: p ? 'Vol en pause : ' + (reason || 'simulateur indisponible') : 'Simulateur vérifié : vol repris' });
  }
  send('flight:paused', { paused: p, reason });
}
function pauseFlight(why) {
  if (!flight || flight.mode === 'demo' || flight.finished) return;
  if (flight.engine.phase === PHASES.length - 1) { finishFlight(); return; }
  if (recovery.parked(flight.engine,flight.plan)) { finishOnGround(why + ' après l’arrivée : vol terminé'); return; }
  if (!flight.recoveryGate) {
    flight.recoveryGate = new recovery.Gate({last:flight.engine.last,title:flight.title,plan:flight.plan});
    saveFlightState(true);
  }
  setPaused(true,why);
}
const trackerStart = Date.now();
setInterval(() => {
  if (!flight || flight.mode === 'demo' || flight.finished) { flightPaused = false; return; }
  if (flight.pendingReport || flight.engine.phase === PHASES.length - 1) { finishFlight(); return; }
  const quiet = Date.now() - (lastTelemetry || trackerStart) > 20000;
  if (!quiet && sim.connected) return;
  if (!flight.recoveryGate) pauseFlight('simulateur indisponible');
}, 5000);
// Clôture uniquement après immobilisation attestée par la dernière trame.
function finishOnGround(why) {
  if (!flight || flight.finished) return;
  const now = (flight.engine.last?.time || Date.now()/1000) - (flight.offset || 0), ev = [];
  flight.engine.stats.blockOn = flight.engine.stats.blockOn || now;
  flight.engine.setPhase(ev, PHASES.length - 1, now);
  flight.log.push({ time: new Date().toISOString(), type: 'info', text: why });
  for (const e of ev) send('flight:event', e);
  finishFlight();
}
// La fermeture / le menu conserve désormais le vol, sans annuler le planning.
function cancelFlight(why) { pauseFlight(why); }

function handleTelemetry(t) {
  lastTelemetry = Date.now();
  if (flight && flight.mode !== 'demo') { const fx = sim.fenix(); if (fx && fx.parkBrake) t.parkBrake = true; } // frein de parking du Fenix
  if (flight?.pendingReport || flight?.engine.phase === PHASES.length-1) { finishFlight(); return; }
  if (flight?.recoveryGate) {
    if (!flight.recoveryGate.observe(t)) { setPaused(true,flight.recoveryGate.reason || 'vérification de la reprise'); return; }
    const old = flight.engine.last;
    if (Number.isFinite(old?.time)) flight.offset = (flight.offset || 0) + Math.max(0,t.time-old.time);
    // Aucun toucher ou segment de route n'est inventé entre les deux sessions.
    flight.engine.last = t; flight.engine.lastAirborne = t.onGround ? flight.engine.lastAirborne : t;
    flight.engine.since = {};
    debrief.breakContinuity(flight.engine.stats); // aucune interpolation de finale au-dessus d’une interruption
    flight.recoveryGate = null; flight.resumed = true;
    flight.log.push({time:new Date().toISOString(),type:'resume',text:'Reprise vérifiée ; intervalle sans télémétrie exclu.'});
    saveFlightState(true);
  }
  if (flightPaused) setPaused(false);
  if (flight && t.title) flight.title = t.title;
  const gx = sim.gsx();
  if (gx && !(flight && flight.mode === 'demo')) for (const e of gsxWatch.update(gx, Date.now(), { planFuel: flight && flight.plan && flight.plan.fuelPlanKg })) { send('gsx:event', e); if (flight) flight.log.push({ time: new Date().toISOString(), type: 'gsx', text: e.text }); }
  if (!(flight && flight.mode === 'demo')) taxiGuideTick(t);
  if (!flight) {
    const now = Date.now();
    if (now - lastSent > 500) { lastSent = now; send('flight:tick', { t, phase: null }); }
    return;
  }
  const evs = flight.engine.update(t, t.time - (flight.offset || 0));
  for (const e of evs) {
    if(e.type==='phase'&&e.prev===0&&e.phase===1)rotation.blockOff(flight);
    flight.log.push({ time: new Date().toISOString(), ...e });
    if (e.type === 'step' || e.type === 'stepSoon') {
      const current = flight;
      const liveFlight = current.mode !== 'demo' && !current.demo;
      advisory(e, current.plan, t.zuluSec, liveFlight && store.settings.batcSync !== false,
        liveFlight && !!sim.fenix()).then(note => {
        if (note && current === flight && !flightPaused && current.engine.phase === 4 &&
            current.engine.last?.alt < e.alt - 300) send('flight:event', { ...e, note });
      }).catch(() => jlog('vol', 'Rappel de palier indisponible'));
      continue;
    }
    if (e.type === 'landing') onLanding(e);
    send('flight:event', e);
    if (e.type === 'phase' && e.phase === 2) discordTakeoff(); // décollage : message sur le Discord de la compagnie
  }
  // La dernière trame ne doit pas republier un avion dont le vol vient de finir.
  if (evs.some(e => e.type === 'phase' && e.phase === PHASES.length - 1)) { finishFlight(); return; }
  saveFlightState(evs.some((e) => e.type === 'phase'));
  if (live && !flight.demo && flight.mode !== 'demo') {
    const p = flight.plan || {};
    live.update({ cs: p.callsign || '', from: (p.origin || {}).icao || '', to: (p.destination || {}).icao || '', ac: p.aircraft || '', reg: flight.aircraft || p.registration || '',
      lat: t.lat, lon: t.lon, alt: Math.round(t.alt || 0), gs: Math.round(t.gs || 0), hdg: Math.round(t.hdg || 0), ph: flight.engine.phase });
  }
  if(typeof boardSend==='function')boardSend(t);
  const now = Date.now();
  if (now - lastSent > 200) {
    lastSent = now;
    send('flight:tick', { t, phase: flight.engine.phase, tod: flight.engine.todInfo, stats: flight.engine.report() });
  }
}

// ---------- vol en cours gardé sur le disque : si le tracker est fermé en plein vol, il reprend là où il en était ----------
const resumeFile = () => path.join(dataDir(), 'vol-en-cours.json');
let lastResumeSave = 0, recoveryBlocked = false;
// Discord de la compagnie : « X vient de décoller » dans #vols-en-cours (le serveur Supabase poste le message)
function discordTakeoff() {
  if (!flight || flight.demo || flight.mode === 'demo' || flight.discordSent) return;
  const chat = chatRef;
  if (store.settings.discordFlights === false || store.settings.chat === false || !chat) return;
  flight.discordSent = true;
  const p = flight.plan || {};
  chat.discordTakeoff({ callsign: p.callsign || p.flightNumber || '', dep: (p.origin || {}).icao || '', arr: (p.destination || {}).icao || '',
    aircraft: p.aircraft || '', reg: flight.aircraft || p.registration || '' }).catch(() => {});
}
function saveFlightState(force) {
  if (!flight || flight.demo || flight.mode === 'demo') return true;
  if (flight.finished) return true;
  const now = Date.now();
  if (!force && now - lastResumeSave < 5000) return true;
  // Repeated failed recovery samples never renew the checkpoint's age.
  const at = flight.recoveryGate && !flight.pendingReport ? (flight.checkpointAt || now) : now;
  const state = recovery.snapshot(flight,at,VERSION,gsxWatch.stats);
  try { recovery.atomic(resumeFile(),state); lastResumeSave=now; flight.checkpointAt=at; return true; }
  catch(err) { jlog('vol','Sauvegarde de reprise indisponible : '+err.message); return false; }
}
function clearFlightState() { try { fs.unlinkSync(resumeFile()); } catch (e) { /* rien à effacer */ } }
function restoreFlightState() {
  let st;
  try { st = recovery.read(resumeFile(),Date.now()); } catch (e) { return false; }
  if (!st) return false;
  recoveryBlocked=false;
  if ((store.flightCompleted || []).includes(st.id)) { clearFlightState(); return false; }
  const matricule = pilotAccess?.state?.matricule || '';
  if (st.pilotMatricule && st.pilotMatricule!==matricule || !st.pilotMatricule && st.pilot && st.pilot!==store.settings.pilot) {
    // Preserve the other pilot's checkpoint without using it or overwriting it.
    try { fs.renameSync(resumeFile(),resumeFile()+'.'+st.id+'.archive'); } catch(e) { recoveryBlocked=true; jlog('vol','Sauvegarde autre pilote conservée'); }
    return false;
  }
  // A durable explicit abandonment is authoritative even if unlinking the old checkpoint failed.
  // Pending completed reports retain priority and must never be treated as abandoned.
  if(!st.pendingReport&&st.engine.phase!==PHASES.length-1){
    try{if(cancellation.has(cancelFile(),st.id,matricule)){clearFlightState();return false;}}
    catch(_){recoveryBlocked=true;jlog('vol','Journal des annulations non vérifiable : sauvegarde conservée');return false;}
  }
  const engine = new FlightEngine({ plan: st.plan, hardLanding: store.settings.hard1, veryHardLanding: store.settings.hard2 });
  Object.assign(engine, st.engine, { since: {} });
  flight = { id:st.id, mode:st.mode, plan:st.plan, aircraft:st.aircraft || '', log:st.log || [], missionId:st.missionId || null,
    title:st.title, engine, resumed:true, offset:st.offset, checkpointAt:st.at, discordSent:!!st.discordSent || engine.phase>=2,
    plannedKey:st.plannedKey || null, rotationBasis:st.rotationBasis||null, rotationBlockOffAt:st.rotationBlockOffAt??null, companyReg:st.companyReg || '', officialAssignment:st.officialAssignment||null, hangarProof:st.hangarProof||null, hangarExpected:!!st.hangarExpected||!!st.companyReg, pilot:st.pilot || store.settings.pilot, pilotMatricule:st.pilotMatricule || matricule, pendingReport:st.pendingReport||null };
  if(st.gsxStats)Object.assign(gsxWatch.stats,st.gsxStats);
  if (flight.pendingReport || engine.phase===PHASES.length-1) { finishFlight(); return true; }
  flight.recoveryGate = new recovery.Gate({last:engine.last,title:flight.title,plan:flight.plan,expired:st.expired});
  flightPaused=true; flight.recoveryReason='reprise à vérifier dans MSFS';
  try { airportsPrefetch(st.plan); } catch (e) { /* rien */ }
  flight.log.push({ time: new Date().toISOString(), type: 'resume', text: 'Tracker relancé : sauvegarde retrouvée, reprise à confirmer par la télémétrie' });
  updSend();return true;
}

function onLanding(e) {
  if (!flight || !flight.aircraft || e.level === 'normal') return;
  const a = store.fleet.find((x) => x.reg === flight.aircraft);
  if (!a) return;
  const days = e.level === 'tres-dur' ? 5 : 2;
  a.repairUntil = Date.now() + days * 86400000;
  a.reason = 'Atterrissage dur (' + e.rate + ' ft/min)';
  a.health = e.level === 'tres-dur' ? 40 : 65;
  saveStore();
  send('fleet:changed', store.fleet);
  send('flight:event', { type: 'hangar', reg: a.reg, days });
}

function finishFlight() {
  if (!flight || flight.finished) return;
  if (flight.finishing) return;
  flight.finishing = true;
  try {
  const p = flight.plan;
  if (!flight.id) flight.id=recovery.id();
  const rep = flight.pendingReport || Object.assign({
    id: Date.now(),
    date: new Date().toISOString(),
    version: VERSION,
    pilot: flight.pilot || store.settings.pilot,
    pilotMatricule: flight.pilotMatricule || '',
    recoveryId: flight.id,
    companyReg: flight.companyReg || '',
    plannedKey: flight.plannedKey || null,
    rotation: rotation.result(flight),
    ofpIdentity: recovery.ofpIdentity(p),
    mode: flight.mode,
    callsign: p ? p.callsign : '',
    flightNumber: p ? p.flightNumber : '',
    registration: p ? p.registration : '',
    from: p ? p.origin.icao : '',
    to: p ? p.destination.icao : '',
    aircraft: flight.aircraft || (p ? p.aircraft : ''),
    simAircraft: flight.title || '',
    planAircraft: p ? p.aircraft : '',
    planSource: p?.latDispatch?'LAT Dispatch':p?'SimBrief':''
  }, flight.engine.report(), { events: flight.log.filter((x) => x.type !== 'phase' || true).slice(-200) });
  if (!flight.pendingReport && flight.missionId) {
    const st = careerState(Date.now());
    const m = st.missions.find((x) => x.id === flight.missionId);
    rep.mission = career.judge(m, rep, m ? m.bonus : 1, store.settings.hard2);
    if (rep.mission && rep.mission.validated) {
      const left = m.gives && (m.validated + 1) < (m.repeat || 1);
      if (!left) {
        store.career.accepted = store.career.accepted.filter((id) => id !== m.id);
        if (store.career.active === m.id) store.career.active = null;
      }
      // Persist current career together with the report queue below.
    }
  }
  // vol choisi dans le générateur du Planning du jour : il compte pour la ponctualité, puis il est marqué fait
  const g = store.genFlight && !store.genFlight.doneAt && store.genFlight.from === rep.from && store.genFlight.to === rep.to && (!flight.plannedKey || store.genFlight.key===flight.plannedKey) ? store.genFlight : null;
  if (g && !rep.flightNumber) rep.flightNumber = g.number;
  if (!flight.pendingReport) { const gs = gsxWatch.stats; if (Object.values(gs).some((v) => v != null)) rep.gsx = Object.assign({}, gs); }
  if (!flight.pendingReport) try {
    const evidence=typeof autoProgrammeEvidence!=='undefined'&&autoProgrammeEvidence?.owner===rep.pilotMatricule?autoProgrammeEvidence:null;
    // Never score an auto-official day from the old recurring template catalogue.
    rep.ponctualite=evidence?.dated===false?ponct.check(rep,(g?[{number:g.number,from:g.from,to:g.to,dep:g.dep,block:g.block}]:[]).concat(companyProgram)):
      evidence?.dated===true?autoProgrammeEffective.punctuality(rep,g,evidence.rows):null;
  } catch (e) { rep.ponctualite = null; }
  // Checkpoint the exact completed report before touching disk/queue. On restart
  // the same identity and date are used; a failed write cannot discard the flight.
  flight.pendingReport = rep;
  if (!saveFlightState(true)) return;
  recovery.reportFile(reportsDir(),rep);
  if (rep.mode !== 'demo') onFlightDone(rep, flight, g);
  if (g) {
    store.genFlight = Object.assign({}, g, { doneAt: Date.now() });
    // journée : le vol est coché et le suivant devient le vol en cours
    if (Array.isArray(store.genDay)) {
      const i = store.genDay.findIndex((x) => x.key === g.key);
      if (i >= 0) { store.genDay[i].doneAt = Date.now(); if (store.genDay[i + 1]) store.genFlight = Object.assign({}, store.genDay[i + 1], { pickedAt: Date.now() }); }
    }
    // dernier vol de la journée fait : la journée est retirée toute seule du planning
    const dayDone = Array.isArray(store.genDay) && store.genDay.length && store.genDay.every((x) => x.doneAt);
    if (dayDone) { store.genFlight = null; store.genDay = null; store.genDayDate = null; }
    if (dayDone || (!store.genDay && store.genFlight && store.genFlight.doneAt && !serviceScenes.nextPending(store.sceneDuty,store.genPilotMatricule,g))) {
      const completedSelection=store.genFlight;
      setTimeout(()=>{if(store.genFlight===completedSelection&&!store.genDay)scenesRelease();},2000);
    } // Keep verified duty scenery between consecutive actual sectors.
    saveStore(); send('gen:changed', { flight: store.genFlight, day: store.genDay || null, dayDone: !!dayDone, ownConfirmed: !!(pilotAccess?.allowed&&store.genPilotMatricule&&store.genPilotMatricule===pilotAccess.state.matricule) });
    onDayChanged(); // vol fait : retiré de la liste Discord
  }
  if (rep.mode!=='demo') { store.flightCompleted=[...(store.flightCompleted||[]).filter(x=>x!==flight.id),flight.id].slice(-1000); saveStore(); }
  gsxWatch.next();
  flight.finished = true;
  // Clôturer seulement après l’écriture du rapport. Ne pas passer par l’UI d’annulation.
  stopFlight();
  onRotationReport();
  send('flight:report', rep);
  if (rep.mission) send('career:changed', careerState());
  // succès débloqués par ce vol
  try {
    const list = personalAchievements();
    const who=pilotAccess?.state?.matricule||'';
    store.achSeenByPilot||={};
    const seen = new Set(store.achSeenByPilot[who]||store.achSeen||[]);
    const fresh = list.filter((a) => a.done && !seen.has(a.id));
    if (fresh.length) { store.achSeenByPilot[who] = list.filter((a) => a.done).map((a) => a.id); saveStore(); send('ach:new', fresh); }
    if(rep.mode!=='demo'&&rep.pilotMatricule===who)onAchievementChanged(list);
  } catch (e) { console.error('succès :', e); }
  } catch(e) { jlog('vol','Rapport conservé pour nouvel essai : '+e.message); }
  finally { if(flight)flight.finishing=false; }
}

function stopFlight(keep) {
  flightPaused = false;
  if (taxiGuide) taxiGuideOut({ id: taxiGuide.id, info: null });
  taxiGuide = null;
  if (flight && flight.timer) clearInterval(flight.timer);
  if (keep) saveFlightState(true); else clearFlightState();
  if (live) live.update(null);
  if(typeof boardSend==='function')boardSend(null);flight = null;
  updSend();
}

// ---------- mises à jour automatiques (GitHub : air-france-virtuel/tracker) ----------
const upd = { state: 'idle', version: null, percent: 0, notes: '', error: '', failed: null, direct: 'https://github.com/tedchalosse/tracker/releases/latest/download/LesAilesTricolores-Tracker-Setup.exe' };
let updInstalling = false;
const channels = require('./channels');
const updateGuard = require('./update-guard');
function syncUpdateProtection() {
  const reason=updateGuard.reason({flight,flightStarting,recoveryBlocked,readCheckpoint:()=>recovery.read(resumeFile(),Date.now())});
  upd.installBlocked=reason;
  // Re-evaluate both explicit installation and normal quit; never stop a flight.
  autoUpdater.autoInstallOnAppQuit=!reason;
  return reason;
}
let checkUpdateNow = () => {};
// Au démarrage : une mise à jour téléchargée lors de la session précédente aurait dû s'installer à la fermeture.
// Si la version n'a pas changé, l'installation a échoué (souvent bloquée par Windows Smart App Control).
function checkPendingUpdate() {
  const p = store.pendingUpdate;
  if (!p || !p.version) return;
  const failed=updateGuard.failed(p,VERSION); if(failed)upd.failed=failed;
  delete store.pendingUpdate; saveStore();
}
function updSend() { syncUpdateProtection(); send('update:status', upd); }
function setupUpdater() {
  if (!app.isPackaged) { upd.state = 'dev'; return; }
  upd.direct = channels.configure(autoUpdater);

  autoUpdater.autoDownload = true;
  syncUpdateProtection();
  const notesOf = (info) => {
    const n = info && info.releaseNotes;
    if (!n) return '';
    if (Array.isArray(n)) return n.map((x) => (x.version ? x.version + '\n' : '') + (x.note || '')).join('\n\n');
    return String(n);
  };
  autoUpdater.on('checking-for-update', () => { upd.state = 'checking'; upd.error = ''; updSend(); });
  autoUpdater.on('update-available', (i) => { Object.assign(upd, { state: 'downloading', version: i.version, notes: notesOf(i), percent: 0 }); updSend(); });
  autoUpdater.on('update-not-available', () => { upd.state = 'uptodate'; upd.checkedAt = Date.now(); updSend(); });
  autoUpdater.on('download-progress', (p) => { upd.percent = Math.round(p.percent || 0); updSend(); });
  autoUpdater.on('update-downloaded', (i) => { Object.assign(upd, { state: 'ready', version: i.version, notes: notesOf(i) || upd.notes, percent: 100 }); store.pendingUpdate = { version: i.version, at: Date.now() }; saveStore(); updSend(); });
  autoUpdater.on('error', (e) => {
    if (updInstalling) { updInstalling = false; upd.state = 'blocked'; upd.failed = { version: upd.version }; upd.error = String((e && e.message) || e).split('\n')[0].slice(0, 300); updSend(); return; }
    upd.state = 'error'; upd.error = String((e && e.message) || e).split('\n')[0].slice(0, 300); updSend();
    clearTimeout(retryTimer); retryTimer = setTimeout(check, 15 * 60 * 1000); // nouvel essai dans 15 minutes
  });
  let retryTimer = null;
  function check() {
    if (channels.busy(upd.state) || updInstalling) return;
    clearTimeout(retryTimer);
    upd.state = 'checking';
    upd.error = '';
    updSend();
    autoUpdater.checkForUpdates().catch(e => {
      if (upd.state === 'checking') {
        upd.state = 'error';
        upd.error = String(e.message || e).slice(0, 300);
        updSend();
      }
    });
  }
  checkUpdateNow = check;
  setTimeout(check, 5000);
  setInterval(check, 4 * 60 * 60 * 1000);
}


// ---------- icône près de l'horloge de Windows (zone de notification) ----------
let tray = null;
let quitting = false;
let pilotAccess = null, accessWindow = null;
const handlePilot = (name, handler) => ipcMain.handle(name, (event, ...args) => {
  if (!pilotAccess?.allowed) throw new Error('Une autorisation pilote est requise.');
  return handler(event, ...args);
});
const listenPilot = (name, handler) => ipcMain.on(name, (event, ...args) => {
  if (pilotAccess?.allowed) handler(event, ...args);
});
function showPilotAccess() {
  if (accessWindow && !accessWindow.isDestroyed()) {
    if (accessWindow.isMinimized()) accessWindow.restore();
    accessWindow.show();
    accessWindow.focus();
    return;
  }
  accessWindow = new BrowserWindow({
    width: 520, height: 420, minWidth: 420, minHeight: 380, autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'pilot-access-preload.js'), contextIsolation: true, sandbox: true }
  });
  accessWindow.on('closed', () => { accessWindow = null; });
  accessWindow.loadFile(path.join(__dirname, '..', 'renderer', 'pilot-access.html'));
}
let chatUpdate = () => {};
let chatRef = null; // chat Supabase, pour les messages Discord de la compagnie
let live = null; // pilotes en vol (positions partagées entre pilotes de la compagnie)
let trayState = { flying: false, callsign: '', route: '', phase: '', remaining: '', alt: '', aircraft: '', startedAt: 0, grade: '', plan: false, compact: false };
app.on('before-quit', () => { quitting = true; });
function showMain(tab, action) {
  if (!pilotAccess?.allowed) { if (pilotAccess) showPilotAccess(); return; }
  if (!win || win.isDestroyed()) createWindow();
  if (win.isMinimized()) win.restore();
  win.show(); win.focus();
  if (tab || action) {
    const go = () => send('tray:go', { tab: tab || null, action: action || null });
    if (win.webContents.isLoading()) win.webContents.once('did-finish-load', () => setTimeout(go, 300)); else go();
  }
}
function trayMenu() {
  const t = trayState;
  const login = process.platform === 'win32' ? app.getLoginItemSettings().openAtLogin : false;
  return Menu.buildFromTemplate([
    { label: 'Les Ailes Tricolores – Tracker ' + VERSION, enabled: false },
    { label: t.flying ? '✈  ' + [t.callsign, t.route, t.phase, t.remaining].filter(Boolean).join(' · ') : 'Aucun vol en cours', enabled: false },
    { label: sim.connected ? '●  Simulateur connecté' : '○  Simulateur non connecté', enabled: false },
    { type: 'separator' },
    { label: 'Ouvrir le tracker', click: () => showMain() },
    { label: t.flying ? 'Revenir à mon vol' : 'Démarrer un vol', click: () => showMain('vol') },
    { label: 'Briefing de Max', enabled: !!t.plan, click: () => showMain('vol', 'briefing') },
    { label: 'Panneau compact', type: 'checkbox', checked: !!t.compact, click: () => showMain(null, 'compact') },
    { type: 'separator' },
    { label: 'Infos du jour', click: () => showMain('infos') },
    { label: 'Planning du jour', click: () => showMain('planning') },
    { label: 'Ma carrière', click: () => showMain('carriere') },
    { label: 'Missions & rôles', click: () => showMain('missions') },
    { type: 'separator' },
    { label: 'Rechercher une mise à jour', click: () => { showMain('maj'); checkUpdateNow(); } },
    { label: 'Réglages', click: () => showMain('reglages') },
    { label: 'Options', submenu: [
      { label: 'Garder le tracker ici quand je ferme la fenêtre', type: 'checkbox', checked: !!store.settings.closeToTray, click: (m) => { store.settings.closeToTray = m.checked; saveStore(); send('settings:changed', store.settings); } },
      { label: 'Lancer le tracker au démarrage de Windows', type: 'checkbox', checked: login, enabled: process.platform === 'win32' && app.isPackaged, click: (m) => { app.setLoginItemSettings({ openAtLogin: m.checked, args: ['--cache'] }); } },
      { label: 'Afficher mon vol sur Discord', type: 'checkbox', checked: !!store.settings.discord, click: (m) => { store.settings.discord = m.checked; saveStore(); discordApply(); send('settings:changed', store.settings); } }
    ] },
    { type: 'separator' },
    { label: 'Quitter le tracker', click: async () => {
      if (t.flying) {
        const r = await dialog.showMessageBox({ type: 'warning', buttons: ['Quitter quand même', 'Annuler'], defaultId: 1, cancelId: 1, title: 'Vol en cours', message: 'Un vol est en cours de suivi.', detail: 'Si tu quittes maintenant, ce vol ne sera pas enregistré.' });
        if (r.response !== 0) return;
      }
      quitting = true; app.quit();
    } }
  ]);
}
function trayRefresh() {
  if (!tray) return;
  const t = trayState;
  const tip = 'Les Ailes Tricolores – Tracker\n' + (t.flying ? [t.callsign, t.route, t.phase, t.remaining].filter(Boolean).join(' · ') : (sim.connected ? 'Simulateur connecté' : 'Simulateur non connecté'));
  tray.setToolTip(tip.slice(0, 127));
  tray.setContextMenu(trayMenu());
}
function createTray() {
  try {
    const ico = path.join(__dirname, '..', 'renderer', 'assets', process.platform === 'win32' ? 'tray.ico' : 'icon.png');
    let img = nativeImage.createFromPath(ico);
    if (process.platform !== 'win32') img = img.resize({ width: 22, height: 22 });
    tray = new Tray(img);
    tray.on('click', () => showMain());
    tray.on('double-click', () => showMain());
    trayRefresh();
  } catch (e) { tray = null; }
}


// ---------- Discord : « Joue à Les Ailes Tricolores » ----------
const discordMod = require('./discord');
const discord = new discordMod.DiscordPresence({ log: (m) => console.log(m) });
const discordCfg = () => (careerData && careerData.get('discord.json').data) || {};
function discordApply() { discord.configure(discordCfg().clientId, !!pilotAccess?.allowed && store.settings.discord); discordUpdate(); }
let discordLast = '';
function discordUpdate() {
  if (!discord.enabled) return;
  const a = discordMod.buildActivity(trayState, discordCfg());
  const k = JSON.stringify(a);
  if (k !== discordLast) { discordLast = k; discord.set(a); }
}
function discordStop() { try { discord.stop(); } catch (e) { /* rien */ } }

// ---------- fenêtre ----------
function createWindow(hidden) {
  win = new BrowserWindow({
    show: !hidden,
    width: 1360, height: 860, minWidth: 1100, minHeight: 720,
    title: 'Les Ailes Tricolores – Tracker ' + VERSION,
    icon: path.join(__dirname, '..', 'renderer', 'assets', 'icon.png'),
    backgroundColor: '#F2F4F8',
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false }
  });
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  // la croix range le tracker près de l'horloge de Windows (réglable depuis l'icône)
  win.on('close', (e) => {
    if (quitting || !tray || !store.settings.closeToTray) return;
    e.preventDefault();
    win.hide();
    if (!store.trayHintShown && process.platform === 'win32') {
      store.trayHintShown = true; saveStore();
      try { tray.displayBalloon({ iconType: 'info', title: 'Le tracker reste ouvert', content: 'Il continue près de l’horloge. Clic droit sur l’icône des Ailes Tricolores pour les raccourcis ou pour quitter.' }); } catch (err) { /* rien */ }
    }
  });
  // fermer la fenêtre principale ferme aussi le panneau compact
  const mainWindow = win;
  win.on('closed', () => {
    if (win !== mainWindow) return;
    win = null;
    for (const w of BrowserWindow.getAllWindows()) if (w !== accessWindow) w.close();
  });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
}

if (!app.requestSingleInstanceLock()) app.quit();
else app.on('second-instance', () => showMain());

app.whenReady().then(() => {
  jlog('démarrage', 'Tracker ' + VERSION + ' · ' + process.platform + ' ' + process.arch);
  loadStore();
  checkPendingUpdate();
  refreshFleet();

  // ---------- carrière ----------
  careerData = new career.CareerData(path.join(dataDir(), 'carriere'));
  handlePilot('career:get', () => careerState());
  handlePilot('career:accept', (_e, id) => {
    const m = careerState().missions.find((x) => x.id === id);
    if (!m || m.locked) return careerState();
    if (!store.career.accepted.includes(id)) store.career.accepted.push(id);
    store.career.active = id;
    saveStore();
    return careerState();
  });
  handlePilot('career:drop', (_e, id) => {
    store.career.accepted = store.career.accepted.filter((x) => x !== id);
    if (store.career.active === id) store.career.active = null;
    saveStore();
    return careerState();
  });
  handlePilot('career:active', (_e, id) => { store.career.active = id || null; saveStore(); return careerState(); });
  handlePilot('infos:get', () => careerData.get('infos.json'));
  handlePilot('metar:get', async (_e, ids) => {
    const list = [...new Set((ids || []).filter((x) => /^[A-Z]{4}$/.test(x)))].slice(0, 8);
    if (!list.length) return [];
    try {
      const r = await fetch('https://aviationweather.gov/api/data/metar?format=json&ids=' + list.join(','), { signal: AbortSignal.timeout(8000) });
      if (!r.ok) throw new Error(String(r.status));
      const j = await r.json();
      return (Array.isArray(j) ? j : []).map((m) => ({ icao: m.icaoId, raw: m.rawOb, wdir: m.wdir, wspd: m.wspd, temp: m.temp, cat: m.fltCat, time: m.reportTime || m.obsTime, obsMs: m.obsTime ? m.obsTime * 1000 : (m.reportTime ? Date.parse(String(m.reportTime).replace(' ', 'T') + (/Z|[+-]\d\d:?\d\d$/.test(m.reportTime) ? '' : 'Z')) : null) }));
    } catch (e) { return null; }
  });
  careerData.refresh('discord.json').then(() => discordApply());

  // ---------- chat des pilotes (Supabase) ----------
  const { Chat } = require('./chat');
  const chat = new Chat(dataDir());
  chatRef = chat;
  const { PilotAccess } = require('./pilot-access');
  pilotAccess = new PilotAccess(chat);
  const chatProfile = () => {
    let grade = ''; try { grade = careerState().gradeName || ''; } catch (e) { /* rien */ }
    chat.setProfile({ pseudo: store.settings.pilot || '', grade, flight: trayState.flying ? [trayState.callsign, trayState.route].filter(Boolean).join(' · ') : '' });
  };
  const { Live } = require('./live');
  live = new Live(chat);
  live.setShare(store.settings.liveShare !== false);
  live.on('list', (l) => send('live:list', l));
  const liveStart = () => { if (pilotAccess.allowed && (store.settings.pilot || '').trim().length >= 2 && chatCfgOk()) live.start(); };
  setInterval(() => { if (live.ready) live.sync(); }, 30000); // retire les vols sans nouvelles
  chatUpdate = () => { chatProfile(); live.setShare(store.settings.liveShare !== false); liveStart(); if (chat.state === 'nopseudo' && (store.settings.pilot || '').trim().length >= 2) chat.start(); };
  chat.on('status', (st) => send('chat:status', st));
  chat.on('history', (list) => send('chat:history', list));
  chat.on('message', (m) => send('chat:message', m));
  chat.on('removed', (id) => send('chat:removed', id));
  const chatCfg = () => Object.assign({ rules: '' }, careerData.get('chat.json').data || {});
  const chatCfgOk = () => !!chat.cfg;
  const startCommunity = () => { if (pilotAccess.allowed && store.settings.chat !== false) chat.start(); liveStart(); };
  const chatInit = () => {
    const old = chat.cfg;
    chat.configure(chatCfg());
    chatProfile();
    if (old && old !== chat.cfg) pilotAccess.setState('checking');
    return pilotAccess.check();
  };
  const allowAccessWindow = event => {
    if (!accessWindow || event.sender !== accessWindow.webContents) throw new Error('Fenêtre d’accès requise.');
  };
  ipcMain.handle('tracker-access:state', event => { allowAccessWindow(event); return pilotAccess.state; });
  ipcMain.handle('tracker-access:check', (event, name) => {
    allowAccessWindow(event);
    if (pilotAccess.state.status === 'needsName' && typeof name === 'string') {
      const pseudo = name.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 32);
      if (pseudo.length < 2) return pilotAccess.state;
      store.settings.pilot = pseudo;
      saveStore();
      chatProfile();
    }
    return pilotAccess.check();
  });
  handlePilot('tracker-access:mine', () => pilotAccess.state);
  handlePilot('tracker-access:manage', (_event, code, active) => pilotAccess.manage(code, active));
  handlePilot('live:get', () => { liveStart(); return live.status(); });
  handlePilot('chat:get', () => ({ status: chat.status(), messages: chat.visible(), rules: chatCfg().rules || '' }));
  handlePilot('chat:start', () => { chatProfile(); return chat.start(); });
  handlePilot('chat:send', (_e, t) => chat.send(String(t || '')));
  handlePilot('chat:report', (_e, id, why) => chat.report(+id, String(why || '')));
  handlePilot('chat:hide', (_e, id) => chat.hide(+id));
  handlePilot('chat:ban', (_e, uid) => chat.ban(String(uid || '')));
  handlePilot('chat:reports', () => chat.reports());
  // avions de la compagnie (réservation partagée entre pilotes)
  handlePilot('fleet:bookings', async () => { chatProfile(); const who=serviceWho(),r=await chat.aircraftList(); if(who&&who===serviceWho())serviceBook={who,data:servicePdf.cacheBookings(r,Date.now())}; return r; });
  handlePilot('fleet:take', (_e, reg, until) => { chatProfile(); return chat.aircraftTake(String(reg || ''), +until || 0); });
  handlePilot('hangar:get', async () => { chatProfile(); const who=serviceWho(),r=await chat.hangarGet(); if(who&&who===serviceWho())serviceHangar={who,data:servicePdf.cacheHangar(r,Date.now())}; return {...r,localCompletion:hangarCompletion.view(store,pilotAccess.state.matricule)}; });
  handlePilot('hangar:admin', async (_e, a, reg, v, t) => { chatProfile(); const r=await chat.hangarAdmin(String(a || ''), String(reg || ''), v, t); if(r?.ok)regenShown(true); return r; });
  handlePilot('fleet:release', (_e, reg, maint) => { chatProfile(); return chat.aircraftRelease(String(reg || ''), +maint || 0); });
  Promise.all([careerData.refresh('missions.json'), careerData.refresh('infos.json')])
    .then(() => { send('career:changed', careerState()); send('infos:changed', careerData.get('infos.json')); });

  // ---------- panneau compact (second écran) ----------
  let compact = null;
  handlePilot('compact:open', () => {
    if (compact && !compact.isDestroyed()) { compact.show(); compact.focus(); return true; }
    compact = new BrowserWindow({
      width: 400, height: 840, minWidth: 340, minHeight: 560, alwaysOnTop: true,
      title: 'Les Ailes Tricolores – panneau compact', icon: path.join(__dirname, '..', 'renderer', 'assets', 'icon.png'),
      backgroundColor: '#0A1E4A', autoHideMenuBar: true,
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false }
    });
    compact.loadFile(path.join(__dirname, '..', 'renderer', 'compact.html'));
    compact.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    compact.on('closed', () => { compact = null; send('compact:state', false); });
    send('compact:state', true);
    return true;
  });
  handlePilot('compact:close', () => { if (compact && !compact.isDestroyed()) compact.close(); return true; });
  handlePilot('compact:pin', (_e, on) => { if (compact && !compact.isDestroyed()) compact.setAlwaysOnTop(!!on); return !!on; });
  listenPilot('compact:push', (_e, d) => { if (compact && !compact.isDestroyed()) compact.webContents.send('compact:data', d); });

  // ---------- Max par-dessus le simulateur : le copilote dessiné, sans fenêtre (fond transparent, clics qui traversent) ----------
  let maxWin = null;
  const MAXW = 460, MAXH = 560; // taille du copilote et de ses bulles
  // Max toujours entièrement visible : la fenêtre reste dans l'écran le plus proche (sinon il peut se cacher hors de l'écran)
  function maxClamp(x, y) {
    const { screen } = require('electron');
    const d = screen.getDisplayMatching({ x: Math.round(x), y: Math.round(y), width: MAXW, height: MAXH }), wa = d.workArea;
    return { x: Math.round(Math.min(Math.max(x, wa.x), wa.x + wa.width - MAXW)), y: Math.round(Math.min(Math.max(y, wa.y), wa.y + wa.height - MAXH)) };
  }
  // « Remettre Max en place » : en bas à droite de l'écran principal
  handlePilot('max:reset', () => {
    const { screen } = require('electron'); const wa = screen.getPrimaryDisplay().workArea;
    store.settings.maxPos = null; saveStore();
    if (maxWin && !maxWin.isDestroyed()) { maxWin.setBounds({ x: wa.x + wa.width - MAXW - 8, y: wa.y + wa.height - MAXH - 8, width: MAXW, height: MAXH }); maxWin.showInactive(); }
    return true;
  });
  handlePilot('max:open', () => {
    if (maxWin && !maxWin.isDestroyed()) { maxWin.showInactive(); return true; }
    const { screen } = require('electron');
    const wa = screen.getPrimaryDisplay().workArea;
    const p = store.settings.maxPos || {};
    const w = MAXW, h = MAXH;
    const inside = p.v === 2 && p.x != null;
    const at = inside ? maxClamp(p.x, p.y) : { x: wa.x + wa.width - w - 8, y: wa.y + wa.height - h - 8 };
    maxWin = new BrowserWindow({
      width: w, height: h, x: at.x, y: at.y,
      frame: false, transparent: true, resizable: false, skipTaskbar: false, focusable: true,
      alwaysOnTop: true, show: false, hasShadow: false, title: 'Max – copilote', icon: path.join(__dirname, '..', 'renderer', 'assets', 'icon.png'),
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false }
    });
    maxWin.setAlwaysOnTop(true, 'screen-saver'); // au-dessus du simulateur (plein écran fenêtré)
    maxWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    maxWin.setIgnoreMouseEvents(true, { forward: true }); // les clics passent au simulateur, sauf sur le copilote et ses bulles
    maxWin.loadFile(path.join(__dirname, '..', 'renderer', 'max.html'));
    maxWin.once('ready-to-show', () => maxWin && maxWin.showInactive()); // ne vole pas le focus au simulateur
    maxWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    maxWin.savePos = () => { if (maxWin && !maxWin.isDestroyed()) { const b = maxWin.getBounds(); store.settings.maxPos = { v: 2, x: b.x, y: b.y }; saveStore(); } };
    maxWin.on('moved', maxWin.savePos);
    maxWin.on('closed', () => { maxWin = null; send('max:state', false); try { taxiUpdate(null); } catch (e) { /* rien */ } });
    send('max:state', true);
    return true;
  });
  handlePilot('max:close', () => { if (maxWin && !maxWin.isDestroyed()) maxWin.close(); return true; });
  // carte de roulage : dans sa propre fenêtre (déplaçable et redimensionnable, séparée du petit Max)
  let taxiWin = null, taxiLast = null;
  function taxiUpdate(t) {
    taxiLast = t || null;
    if (!taxiLast) { if (taxiWin && !taxiWin.isDestroyed()) taxiWin.close(); return; }
    if (taxiWin && !taxiWin.isDestroyed()) { taxiWin.webContents.send('taxi:data', taxiLast); return; }
    const { screen } = require('electron');
    const wa = screen.getPrimaryDisplay().workArea, p = store.settings.taxiPos || {};
    const inside = p.x != null && screen.getAllDisplays().some((d) => p.x >= d.bounds.x - 50 && p.x < d.bounds.x + d.bounds.width - 50 && p.y >= d.bounds.y - 10 && p.y < d.bounds.y + d.bounds.height - 50);
    const w = Math.max(310, Math.min(1600, p.w || 560)), h = Math.max(340, Math.min(1400, p.h || 520));
    taxiWin = new BrowserWindow({
      width: w, height: h, x: inside ? p.x : wa.x + 20, y: inside ? p.y : wa.y + wa.height - h - 20, minWidth: 310, minHeight: 340,
      frame: false, resizable: true, alwaysOnTop: true, show: false, skipTaskbar: true, title: 'Carte de roulage',
      icon: path.join(__dirname, '..', 'renderer', 'assets', 'icon.png'),
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false }
    });
    taxiWin.setAlwaysOnTop(true, 'screen-saver'); // au-dessus du simulateur
    taxiWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    taxiWin.loadFile(path.join(__dirname, '..', 'renderer', 'taxi.html'));
    taxiWin.once('ready-to-show', () => { if (taxiWin && !taxiWin.isDestroyed()) taxiWin.showInactive(); }); // le simulateur garde le focus
    taxiWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    const savePos = () => { if (taxiWin && !taxiWin.isDestroyed()) { const b = taxiWin.getBounds(); store.settings.taxiPos = { x: b.x, y: b.y, w: b.width, h: b.height }; saveStore(); } };
    taxiWin.on('moved', savePos); taxiWin.on('resized', savePos);
    taxiWin.on('closed', () => { taxiWin = null; });
  }
  taxiGuideOut = (g) => {
    send('taxi:guide', g);
    if (taxiWin && !taxiWin.isDestroyed()) taxiWin.webContents.send('taxi:guide', g);
  };
  listenPilot('max:push', (_e, d) => {
    try { taxiUpdate(d && d.taxi); } catch (e) { /* rien */ }
    if (maxWin && !maxWin.isDestroyed()) maxWin.webContents.send('max:data', Object.assign({}, d, { taxi: null })); // la carte n'est plus collée à Max
  });
  // ---------- briefing de Max détaché : petite fenêtre toujours au-dessus du simulateur ----------
  // le tracker de vol se détache aussi (même fenêtre, sans le bouton Écouter)
  const detWins = { brief: null, vol: null }, detLast = { brief: null, vol: null };
  const detKind = (k) => (k === 'vol' ? 'vol' : 'brief');
  function openBrief(kind) {
    kind = detKind(kind);
    const cur = detWins[kind];
    if (cur && !cur.isDestroyed()) { if (cur.isMinimized()) cur.restore(); cur.showInactive(); return; }
    const { screen } = require('electron');
    const posKey = kind === 'vol' ? 'volPos' : 'briefPos';
    const wa = screen.getPrimaryDisplay().workArea, p = store.settings[posKey] || {};
    const inside = p.x != null && screen.getAllDisplays().some((d) => p.x >= d.bounds.x - 50 && p.x < d.bounds.x + d.bounds.width - 50 && p.y >= d.bounds.y - 10 && p.y < d.bounds.y + d.bounds.height - 50);
    const w = Math.max(280, Math.min(900, p.w || (kind === 'vol' ? 340 : 420))), h = Math.max(200, Math.min(1400, p.h || (kind === 'vol' ? 420 : 640)));
    const win = new BrowserWindow({
      width: w, height: h, x: inside ? p.x : wa.x + 16, y: inside ? p.y : wa.y + 80, minWidth: 260, minHeight: 180,
      frame: false, resizable: true, minimizable: true, alwaysOnTop: true, show: false, skipTaskbar: false, title: kind === 'vol' ? 'Tracker de vol' : 'Briefing de Max',
      icon: path.join(__dirname, '..', 'renderer', 'assets', 'icon.png'),
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false }
    });
    detWins[kind] = win;
    win.setAlwaysOnTop(true, 'screen-saver'); // au-dessus du simulateur (plein écran fenêtré)
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    win.loadFile(path.join(__dirname, '..', 'renderer', 'brief.html'), { query: { kind } });
    win.once('ready-to-show', () => { if (!win.isDestroyed()) win.showInactive(); }); // ne vole pas le focus au simulateur
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    const savePos = () => { if (!win.isDestroyed() && !win.isMinimized()) { const b = win.getBounds(); store.settings[posKey] = { x: b.x, y: b.y, w: b.width, h: b.height }; saveStore(); } };
    win.on('moved', savePos); win.on('resized', savePos);
    win.on('closed', () => { detWins[kind] = null; send('brief:closed', kind); });
  }
  listenPilot('brief:open', (_e, kind) => openBrief(kind));
  listenPilot('brief:push', (_e, d) => {
    if (!d || typeof d.html !== 'string') return;
    const kind = detKind(d.kind), win = detWins[kind];
    detLast[kind] = { sub: String(d.sub || '').slice(0, 200), html: d.html.slice(0, 200000), talking: !!d.talking };
    if (win && !win.isDestroyed()) win.webContents.send('brief:data', detLast[kind]);
  });
  listenPilot('brief:action', (_e, a) => {
    if (!a) return;
    const kind = detKind(a.kind), win = detWins[kind];
    if (!win || win.isDestroyed()) return;
    if (a.type === 'ready' && detLast[kind]) win.webContents.send('brief:data', detLast[kind]);
    if (a.type === 'minimize') win.minimize();
    if (a.type === 'close') win.close();
    if (a.type === 'listen' && kind === 'brief') send('brief:listen', true);
    if (a.type === 'opacity') win.setOpacity(Math.max(0.4, Math.min(1, +a.v || 1)));
  });
  listenPilot('max:action', (_e, a) => {
    if (!a || typeof a.type !== 'string') return;
    if (a.type === 'close') { if (maxWin && !maxWin.isDestroyed()) maxWin.close(); return; }
    if (a.type === 'taxiReady') { if (taxiWin && !taxiWin.isDestroyed() && taxiLast) {
      taxiWin.webContents.send('taxi:data', taxiLast);
      if (taxiGuide?.id === taxiLast.guide?.id) taxiWin.webContents.send('taxi:guide', guideSnapshot());
    } return; }
    if (a.type === 'taxiOpacity') { if (taxiWin && !taxiWin.isDestroyed()) taxiWin.setOpacity(Math.max(0.4, Math.min(1, +a.v || 1))); return; }
    // souris sur le copilote, ses bulles ou la carte : la fenêtre prend les clics ; ailleurs, ils passent au simulateur
    if (a.type === 'mouse' && maxWin && !maxWin.isDestroyed()) { maxWin.setIgnoreMouseEvents(!a.on, { forward: true }); return; }
    // le pilote déplace le copilote en le faisant glisser
    if (a.type === 'moveBy' && maxWin && !maxWin.isDestroyed()) {
      const b = maxWin.getBounds(); const dx = Math.round(+a.dx || 0), dy = Math.round(+a.dy || 0);
      if (Math.abs(dx) < 4000 && Math.abs(dy) < 4000) {
        const c = maxClamp(b.x + dx, b.y + dy); // jamais hors de l'écran
        maxWin.setPosition(c.x, c.y);
      }
      if (a.end) maxWin.savePos();
      return;
    }
    send('max:action', a); // la check-list et la voix sont gérées par le tracker principal
  });

  // ---------- radar météo (RainViewer, dernière image disponible) ----------
  let radarCache = null;
  handlePilot('radar:get', async () => {
    if (radarCache && Date.now() - radarCache.at < 5 * 60 * 1000) return radarCache.data;
    try {
      const r = await fetch('https://api.rainviewer.com/public/weather-maps.json', { signal: AbortSignal.timeout(8000) });
      if (!r.ok) throw new Error(String(r.status));
      const j = await r.json();
      const past = (j.radar && j.radar.past) || [];
      const last = past[past.length - 1];
      if (!last || j.host !== 'https://tilecache.rainviewer.com' || !/^\/v2\/radar\/[0-9]+$/.test(last.path || '') || !Number.isFinite(last.time) || last.time*1000>Date.now()+60000 || Date.now()-last.time*1000>45*60*1000) throw new Error('radar indisponible ou ancien');
      radarCache = { at: Date.now(), data: { host: j.host, path: last.path, time: last.time * 1000 } };
      return radarCache.data;
    } catch (e) { return null; }
  });

  // ---------- vols de la compagnie Les Ailes Tricolores ----------
  const lat = require('./lat');
  const myDay = new lat.MyDay(path.join(dataDir(), 'planning'));
  let prog = { at: 0, list: lat.BUNDLED.flights, source: 'intégré', admin: false };
  let progEpoch=0;
  async function program(force) {
    const who=pilotAccess?.state?.matricule||'';
    if (!force && prog.owner===who && Date.now() - prog.at < 10 * 60 * 1000) return prog;
    const request=++progEpoch;chatProfile();
    const r = await chat.flightsProgram();
    if(request!==progEpoch)return {...prog,readOk:false,error:'Lecture remplacée.'};
    if(who!==(pilotAccess?.state?.matricule||''))return {...prog,readOk:false,error:'Compte pilote modifié pendant la lecture.'};
    // Le programme affiché aux pilotes doit distinguer une réponse vide d'une erreur.
    // Garder le catalogue de secours pour les consommateurs historiques (hors Planning).
    if (r.ok && Array.isArray(r.list)) {
      const confirmedAt=Date.now();
      if(r.list.length){prog={at:confirmedAt,list:lat.fromRows(r.list),rows:r.list,source:'serveur',admin:r.admin};companyProgram=prog.list;}
      else prog=Object.assign({},prog,{at:confirmedAt-8*60*1000});
      prog=Object.assign({},prog,{owner:who,confirmedAt,readOk:true,serverRows:r.list,admin:!!r.admin,error:''});
    } else prog=Object.assign({},prog,{owner:who,at:Date.now()-8*60*1000,readOk:false,error:r.error||'Programme partagé indisponible.'});
    return prog;
  }
  // A read-only, scoped snapshot is also the sole programme/assignment source for the local PDF.
  let serviceProgramme=null,serviceReadEpoch=0;
  function serviceProgramView(now){
    const who=pilotAccess.allowed?pilotAccess.state.matricule:'',p=serviceProgramme;
    if(!who||p?.owner!==who||p.source.generatedAt>now||now-p.source.generatedAt>15*60000||p.day!==lat.dayKey(now))
      return {source:{name:'programme non confirmé',generatedAt:0,autoMode:'inconnu'},flights:[],error:'Programme serveur non confirmé ou ancien.',assignment:serviceAssignments.unavailable()};
    const as=p.assignment;
    return {source:p.source,flights:p.flights,error:p.error,assignment:as?.status==='confirmed'&&now-as.readAt<=15*60000&&as.readAt<=now?as:as?.status==='non_installé'?as:serviceAssignments.unavailable()};
  }
  async function companyDay(force,openDirection=false){
    const who=pilotAccess?.state?.matricule||'',epoch=++serviceReadEpoch;serviceProgramme=null;
    const p=await opWithin(()=>program(force),{readOk:false,error:'Programme partagé indisponible.'}),now=Date.now();
    const confirmed=p.readOk===true&&p.owner===who&&Array.isArray(p.serverRows);
    const invalid=()=>({day:lat.dayKey(now),flights:[],mine:[],airports:lat.BUNDLED.airports,source:{name:'programme non confirmé',generatedAt:0,autoMode:'inconnu'},admin:false,error:'Accès pilote ou lecture modifié.',service:{source:{name:'programme non confirmé',generatedAt:0,autoMode:'inconnu'},flights:[],error:'Programme non confirmé.',assignment:serviceAssignments.unavailable()}});
    if(!opStill(who)||epoch!==serviceReadEpoch)return invalid();
    const effective=await opWithin(()=>autoProgrammeEffective.read(chat,now,{admin:confirmed&&p.admin===true,openDirection:openDirection===true}),{ok:false,error:'Lecture du programme daté non confirmée.'});
    if(!opStill(who)||epoch!==serviceReadEpoch)return invalid();
    let source,flights,error='',assignment=serviceAssignments.unavailable(),evidence=null;
    if(effective.legacy===true){
      source={name:confirmed?'programme de la compagnie':'programme non confirmé',generatedAt:confirmed?p.confirmedAt:Date.now(),autoMode:'non_installé',autoNotice:effective.notice||''};
      flights=confirmed?lat.dayFlights(lat.fromRows(p.serverRows),now):[];
      error=confirmed?'':p.error||'Programme partagé indisponible.';
      evidence=confirmed?{owner:who,dated:false,rows:[]}:null;
    }else if(!effective.ok){
      source={name:'programme non confirmé',generatedAt:Date.now(),autoMode:'inconnu'};flights=[];error=effective.error||'Programme daté indisponible.';
    }else{
      source={name:'programme de la compagnie',generatedAt:Date.now(),autoMode:effective.mode,autoNotice:effective.notice||'',autoEnabled:effective.enabled,autoAssign:effective.autoAssign};
      flights=effective.flights;evidence={owner:who,dated:effective.dated,rows:effective.evidence};
    }
    // Read the own portal only with verified access. Direction fields are dropped.
    // Read after any authorized generation/assignment, not concurrently with it.
    if(opStill(who)){
      chatProfile();const r=await opWithin(()=>assignmentPortal.request(chat,'portal',{}),null);
      assignment=serviceAssignments.read(r,Date.now());
    }
    if(!opStill(who)||epoch!==serviceReadEpoch)return invalid();
    autoProgrammeEvidence=evidence;
    serviceProgramme={owner:who,day:lat.dayKey(now),source,flights,error,assignment};
    return {day:lat.dayKey(now),flights,mine:myDay.get(now),airports:lat.BUNDLED.airports,source,admin:confirmed&&!!p.admin,error,service:serviceProgramView(Date.now())};
  }
  // Home uses an isolated read, never the planning cache or Direction generation.
  // This avoids invalidating a PDF/current service read if the pilot changes tabs.
  async function homeAssignmentRead(){
    const who=pilotAccess?.state?.matricule||'',now=Date.now(),day=lat.dayKey(now);
    if(!opStill(who))return null;
    chatProfile();
    const effective=await opWithin(()=>autoProgrammeEffective.read(chat,now,{admin:false,openDirection:false}),{ok:false});
    if(!opStill(who)||lat.dayKey(Date.now())!==day)return null;
    const source={name:'programme non confirmé',generatedAt:Date.now(),autoMode:'inconnu'};
    let assignment=serviceAssignments.unavailable(),flights=[],error='Programme daté indisponible.';
    if(effective.legacy===true){source.name='programme de la compagnie';source.autoMode='non_installé';error='';}
    else if(effective.ok){
      source.name='programme de la compagnie';source.autoMode=effective.mode;flights=effective.flights;error='';
      if(effective.mode==='auto_official'){
        const r=await opWithin(()=>assignmentPortal.request(chat,'portal',{}),null);
        assignment=serviceAssignments.read(r,Date.now());
      }
    }
    if(!opStill(who)||lat.dayKey(Date.now())!==day)return null;
    return {day,access:{status:'active',matricule:who},program:{source,flights,assignment,error}};
  }
  // Tableau opérations : aucune action de réservation, de rapport ou de maintenance.
  const operations=require('./operations');
  const opWithin=(fn, fallback)=>new Promise(resolve=>{
    let timer=setTimeout(()=>resolve(fallback),9000);
    Promise.resolve().then(fn).then(v=>{clearTimeout(timer);resolve(v);},()=>{clearTimeout(timer);resolve(fallback);});
  });
  const opStill=who=>pilotAccess.allowed&&who&&pilotAccess.state.matricule===who;
  // Separate local outbox; only the currently verified pilot can send their own explicit cancellation.
  const cancelOutbox=new cancellation.Outbox({file:cancelFile,owner:()=>pilotAccess.allowed?pilotAccess.state.matricule:'',enabled:()=>store.settings.chat!==false,
    request:async (payload,who)=>{chatProfile();return opWithin(async()=>{await chat.session();if(!opStill(who))return {error:true};return chat.sb.rpc('lat_cancelled_flight_record',payload);},{error:true});}});
  setInterval(()=>void cancelOutbox.flush(),60000);
  handlePilot('flight-cancel:own',()=>{try{void cancelOutbox.flush();return {ok:true,rows:cancellation.own(cancelFile(),pilotAccess.state.matricule)};}catch(_){return {ok:false,rows:[]};}});
  handlePilot('flight-cancel:direction',async()=>{const who=pilotAccess.state.matricule;if(pilotAccess.state.admin!==true)return {ok:false};chatProfile();
    const r=await opWithin(async()=>{await chat.session();if(!opStill(who)||pilotAccess.state.admin!==true)return null;return chat.sb.rpc('lat_cancelled_flight_direction',{p_expected_matricule:who});},null);
    return opStill(who)&&pilotAccess.state.admin===true&&!r?.error&&Array.isArray(r?.data?.rows)?{ok:true,rows:r.data.rows}:{ok:false};});
  let opBusy=null;
  handlePilot('operations:get', async ()=>{
    const who=pilotAccess.state.matricule;
    if(opBusy&&opBusy.who===who)return opBusy.promise;
    liveStart();chatProfile();
    const promise=(async ()=>{
      const [hangar,bookings,stats,progNow]=await Promise.all([
        opWithin(()=>operations.fleetRead(chat),null),
        opWithin(()=>chat.aircraftList(),null),
        opWithin(()=>operations.delayRead(chat),null),
        opWithin(()=>program(false),null)
      ]);
      if(!opStill(who))return null;
      const mode=await opWithin(()=>autoProgrammeEffective.discordMode(chat),'unknown');if(!opStill(who))return null;
      return operations.snapshot({hangar,bookings,stats,program:progNow,live:live.status(),now:Date.now(),includeRotations:mode==='legacy'});
    })();
    opBusy={who,promise};
    try{return await promise;}finally{if(opBusy?.promise===promise)opBusy=null;}
  });
  handlePilot('operations:history', async (_e,reg,limit)=>{
    const who=pilotAccess.state.matricule;chatProfile();
    const result=await opWithin(()=>operations.history(chat,reg,limit),null);
    return opStill(who)?result:null;
  });
  // Explicit personal cancellation only: no automatic release on simulator disconnection.
  let assignmentCancelBusy=false;
  const exactLocalAssignment=(g,p)=>!!g&&!g.doneAt&&g.number===p.flight&&g.reg===p.reg&&g.from===p.from&&g.to===p.to&&g.type===p.type&&g.depEst===Date.parse(p.dep)&&g.arrEst===Date.parse(p.arr);
  function clearCancelledLocal(who,p){
    if(store.genPilotMatricule!==who||!exactLocalAssignment(store.genFlight,p))return;
    store.genFlight=null;store.genDay=null;store.genDayDate=null;store.genPilotMatricule=null;store.sceneDuty=null;
    saveStore();scenesRelease();discordDayPush();
    send('gen:changed',{flight:null,day:null,ownConfirmed:false});
  }
  handlePilot('assign:request', async (_e, action, payload) => {
    const who=pilotAccess.state.matricule;chatProfile();
    if(['rotation-claim','rotation-claim-option','rotation-reconsider','flex-prepare'].includes(action)&&(flight||flightStarting||assignmentCancelBusy||recoveryBlocked))return {ok:false,error:'Vol actif ou sauvegardé : affectation reportée.'};
    if(action==='release-own'||action==='return-preview'){
      if(!assignmentPortal.args(action,payload)||flight||flightStarting||assignmentCancelBusy||recoveryBlocked)return {ok:false,error:'Vol actif, sauvegarde ou annulation déjà en cours.'};
      if(action==='return-preview'&&store.genPilotMatricule===who&&exactLocalAssignment(store.genFlight,payload))return {ok:false,error:'Vol localement préparé. Annule explicitement sa préparation si nécessaire.'};
      if(payload.bookingUntil!=null&&(store.genPilotMatricule!==who||!exactLocalAssignment(store.genFlight,payload)))return {ok:false,error:'Réservation locale non confirmée. Aucune réservation modifiée.'};
      if(listReports().some(r=>r.mode==='sim'&&r.pilotMatricule===who&&r.companyReg===payload.reg&&r.from===payload.from&&r.to===payload.to&&r.date&&Date.parse(r.date)>=Date.parse(payload.dep)-45*60000))return {ok:false,error:'Un rapport correspondant est déjà enregistré.'};
      assignmentCancelBusy=true;
      try{
        const result=await opWithin(()=>assignmentPortal.request(chat,action,payload),{ok:false,error:'Annulation non confirmée. Actualise Ma journée avant de réessayer.'});
        if(!opStill(who))return {ok:false,error:'Compte modifié. Actualise Ma journée.'};
        if(result.ok&&['released','already_released'].includes(result.data?.status)){
          serviceProgramme=null;serviceReadEpoch++;servicePreview=null;
          clearCancelledLocal(who,payload);
        }
        return result;
      }finally{assignmentCancelBusy=false;}
    }
    const result=await opWithin(()=>assignmentPortal.request(chat,action,payload),{ok:false,error:'Confirmation non obtenue. Consulte le portail avant de réessayer.'});
    if(!opStill(who))return {ok:false,error:'Accès pilote non confirmé.'};
    if(!['portal','roster','roster-personal-preview','roster-preview','roster-all','late-preview','late-service-preview','rotation-today','rotation-reconsider-preview','rotation-options','flex-read','support-report','support-read-own','support-read-direction','support-resolve'].includes(action)&&result.ok){serviceProgramme=null;serviceReadEpoch++;} // no stale personal assignment/PDF after a mutation
    if(action==='portal')return {...result,service:serviceAssignments.read(result,Date.now())};
    // Refresh local scenery forecasts only after a real prepared selection.
    // The existing server read is reused; no extra assignments or reservations.
    if(action==='rotation-today'&&result?.ok&&serviceScenes.matchesDuty(store.sceneDuty,who,store.genFlight)) applyServiceScenery(who,store.genFlight,result.data);
    return result;
  });
  handlePilot('auto-programme:request', async (_e, action, payload) => {
    const who=pilotAccess.state.matricule;chatProfile();
    if(['replan-cancel','restore-confirm','interruption-confirm','fleet-recovery-confirm','empty-day-rebuild'].includes(action)&&(flight||flightStarting||assignmentCancelBusy||recoveryBlocked))return {ok:false,error:'Vol actif ou sauvegardé : ne modifie pas le programme pendant le suivi.'};
    const result=await opWithin(()=>autoProgrammePortal.request(chat,action,payload),{ok:false,error:'Confirmation non obtenue. Consulte le portail Direction avant de réessayer.'});
    if(!opStill(who))return {ok:false,error:'Accès pilote non confirmé.'};
    if(!['portal','preview','replan-read','restore-quote','interruption-read','fleet-recovery-read'].includes(action)&&result.ok){serviceProgramme=null;serviceReadEpoch++;autoProgrammeEvidence=null;}
    return result;
  });
  // Read only: weather forecast for the official proposal stage, airport / ETA only.
  const planningWeather=new (require('./planning-weather').Provider)();
  handlePilot('planning:arrival-weather',async (_e,rows,preset)=>{
    const who=pilotAccess.state.matricule;
    const result=await planningWeather.batch(rows,preset);
    return opStill(who)?result:[];
  });
  handlePilot('planning:get', (_e, refresh, openDirection) => companyDay(!!refresh,openDirection===true));
  handlePilot('home:assignment', () => homeAssignmentRead());
  handlePilot('planning:toggle', async (_e, key) => { myDay.toggle(String(key || ''), Date.now()); return companyDay(false); });
  // direction : ajouter / modifier / retirer un vol du programme
  handlePilot('flights:rows', async () => { const p = await program(true); return { admin: p.readOk===true&&!!p.admin, rows: p.readOk===true?p.serverRows:[], source: p.readOk===true?'serveur':'indisponible', error: p.error || '' }; });
  handlePilot('flights:save', async (_e, f) => { const r = await chat.flightSave(f || {}); if (r.ok) await program(true); return r; });
  // statistiques de la compagnie : chaque vol terminé part dans le journal commun (file d'attente si pas de réseau)
  let logBusy = false;
  async function flushLog() {
    if (logBusy || store.settings.chat === false || !(store.flightLogQueue || []).length) return;
    logBusy = true;
    try {
      chatProfile();
      while ((store.flightLogQueue || []).length) {
        const queued=store.flightLogQueue[0];
        if (!pilotAccess.allowed) break;
        if (queued.pilotMatricule && pilotAccess.state.matricule !== queued.pilotMatricule){store.flightLogDeferred=(store.flightLogDeferred||[]).concat([{...queued,error:'pilotage différent : rapport local conservé'}]);store.flightLogQueue.shift();saveStore();continue;}
        const matricule=pilotAccess.state.matricule;
        const r = await chat.logFlight(queued);
        if (r.ok && queued.pilotMatricule === matricule && pilotAccess.allowed && pilotAccess.state.matricule===matricule && achievementDiscord.journalChanged(store,matricule)) setTimeout(flushAchievements,10000);
        if (r.deferred) { store.flightLogDeferred=(store.flightLogDeferred||[]).concat([{...queued,error:r.error}]); jlog('vol',r.error); }
        if (!r.ok && !r.deferred && !/aéroports inconnus|pilote inconnu|check constraint|violates/i.test(r.error || '')) break; // réseau : on réessaiera
        store.flightLogDone=[...(store.flightLogDone||[]),queued.recoveryId||queued.date].slice(-1000);
        store.flightLogQueue.shift(); saveStore();
      }
    } finally { logBusy = false; }
  }
  // Ephemeral arrival observations are intentionally not recovered/replayed. A
  // new sim session, pilot, or flight must not masquerade as an old arrival.
  const gateCaptures=new Map();
  const gateGeneration={current:0};
  async function saveObservedGate(x){
    const c=gateCaptures.get(x.id);if(!c)return;
    gateCaptures.delete(x.id);
    try{
      const g=await c.promise;
      if(!g||Date.now()-g.at>45000||gateGeneration.current!==c.generation||
        !pilotAccess.allowed||pilotAccess.state.matricule!==x.matricule||flight||flightStarting)return;
      await chat.parkingGateRecord(x,g);
    }catch(_){}
  }
  const hangarOutbox=new hangarCompletion.Outbox({store,save:saveStore,chat,matricule:()=>pilotAccess.allowed?pilotAccess.state.matricule:null,
    notify:x=>{jlog('hangar',x.reg+' : '+x.reason);send('hangar:completion',{reg:x.reg,status:x.status,reason:x.reason,result:x.result||null});if(x.status==='done'){regenShown(true);void saveObservedGate(x);}}});
  function flushHangar(){if(!pilotAccess.allowed)return;chatProfile();hangarOutbox.flush().catch(e=>jlog('hangar','Sauvegarde en attente : '+e.message));}
  onFlightDone = (rep, completed, planned) => {
    recovery.queueReport(store,rep);
    const item=hangarCompletion.stage(store,rep,completed,planned);
    // Take the pose as soon as the real flight report has been written, but
    // persist a gate only after the normal hangar completion succeeds.
    if(item?.status==='queued'&&rep.mode==='sim'&&rep.flightMinutes>0&&rep.blockMinutes>0&&
      completed?.hangarProof?.type&&Number.isFinite(rep.landingRate)&&!gateCaptures.has(item.id)){
      const generation=gateGeneration.current;
      const promise=Promise.resolve(sim.observedParkingGate({airport:item.arr,reg:item.reg,type:completed.hangarProof.type})).catch(()=>null);
      const capture={generation,promise};gateCaptures.set(item.id,capture);
      setTimeout(()=>{if(gateCaptures.get(item.id)===capture)gateCaptures.delete(item.id);},60000);
    }
    saveStore();
    setTimeout(flushLog, 3000);
    setTimeout(flushHangar,100);
  };
  setInterval(flushHangar,30000);
  setTimeout(flushLog, 20000);
  setInterval(flushLog, 15 * 60 * 1000);
  let achBusy=false;
  const achWho=()=>pilotAccess.allowed?pilotAccess.state.matricule:null;
  async function flushAchievements(manual=false){
    const who=achWho(),r=achievementDiscord.record(store,who);
    if(achBusy||!r?.enabled||!r.pending.length||store.settings.chat===false)return achievementDiscord.view(store,who);
    const due=achievementDiscord.due(store,who,Date.now(),manual===true);
    if(!due.length)return achievementDiscord.view(store,who);
    achBusy=true;
    try{
      chatProfile();await flushLog();
      if(achWho()!==who||!r.enabled||store.settings.chat===false)return achievementDiscord.view(store,who);
      const ids=due.filter(id=>r.pending.includes(id));
      if(!ids.length)return achievementDiscord.view(store,who);
      const result=await chat.discordAchievements(ids,who,()=>r.enabled&&store.settings.chat!==false?achWho():null);
      if(achWho()===who){
        if(result.ok)achievementDiscord.apply(store,who,result,ids);
        else{achievementDiscord.failed(store,who,ids);jlog('discord','Vérification des succès en attente : service non confirmé');}
        saveStore();send('ach:discord',achievementDiscord.view(store,who));
      }
    }catch(e){
      if(achWho()===who){achievementDiscord.failed(store,who,due);try{saveStore();}catch{}send('ach:discord',achievementDiscord.view(store,who));}
      jlog('discord','Vérification des succès indisponible : file locale conservée.');
    }
    finally{achBusy=false;}
    return achievementDiscord.view(store,achWho());
  }
  onAchievementChanged=(list)=>{const who=achWho();if(achievementDiscord.observe(store,who,list)){saveStore();setTimeout(flushAchievements,4000);}};
  setInterval(flushAchievements,30000);
  handlePilot('ach:discord-state',()=>achievementDiscord.view(store,achWho()));
  handlePilot('ach:discord-enable',(_e,enabled)=>{const who=achWho();achievementDiscord.enable(store,who,enabled===true,personalAchievements());saveStore();return achievementDiscord.view(store,who);});
  handlePilot('ach:discord-backfill',async()=>{const who=achWho();if(!achievementDiscord.backfill(store,who,personalAchievements()))return achievementDiscord.view(store,who);saveStore();return flushAchievements(true);});
  handlePilot('ach:discord-retry',()=>flushAchievements(true));
  handlePilot('stats:get', async () => { chatProfile(); flushLog(); return chat.companyStats(); });

  // générateur de vols du Planning du jour
  // Discord : la rotation du jour de chaque avion de la compagnie (court ou moyen-courrier selon l'avion et le jour),
  // envoyée par Planning du jour ; la journée choisie par le pilote remplace celle de son avion
  let genShown = null, genSignature = '', genRefreshAt = 0, genRefreshEpoch = 0;
  const CAT_NAME = discordPlanning.CAT_NAME;
  const shown = (_o, r) => r;
  handlePilot('gen:fleet', (_e, list) => {
    // Renderer may supply a generation seed, never a new aircraft or location.
    store.genFleet = (Array.isArray(list)?list:[]).filter(x=>x&&/^[A-Z0-9-]{3,10}$/.test(x.reg||'')&&Number.isSafeInteger(x.seed)).slice(0,200).map(x=>({reg:x.reg,seed:x.seed}));
    saveStore(); regenShown(false); return true;
  });
  async function regenShown(force=false) {
    if(!pilotAccess.allowed||store.settings.chat===false)return;
    const who=pilotAccess.state.matricule, epoch=++genRefreshEpoch;
    try {
      chatProfile();
      const mode=await opWithin(()=>autoProgrammeEffective.discordMode(chat),'unknown');
      if(mode!=='legacy'){genShown=null;return;}
      if(epoch!==genRefreshEpoch||!opStill(who))return;
      const actual=await chat.planningFleet();
      if(epoch!==genRefreshEpoch||!pilotAccess.allowed||pilotAccess.state.matricule!==who)return;
      if(!actual.ok){genShown=null;return;} // do not announce a guessed/stale fleet
      const list=discordPlanning.fleet(actual.list,store.genFleet),signature=JSON.stringify(list);
      if(!force&&genShown&&signature===genSignature&&Date.now()-genRefreshAt<60*60000){onDayChanged();return;}
      const p=await program(false);
      if(epoch!==genRefreshEpoch||!pilotAccess.allowed||pilotAccess.state.matricule!==who)return;
      const next=discordPlanning.rotations(list,{now:Date.now(),program:p.list,airports:lat.BUNDLED.airports,recent:recentRoutes(3),hub:myHub()});
      genShown=next;genSignature=signature;genRefreshAt=Date.now();
      if(next.unavailable.length)jlog('planning',next.unavailable.map(x=>x.reg+' '+x.cat+' : '+x.reason).join('; '));
      onDayChanged();
    }catch(e){if(epoch===genRefreshEpoch)genShown=null;jlog('planning','Actualisation hangar indisponible : '+e.message);}
  }
  setInterval(()=>regenShown(false),60*1000); // ajout, déplacement, retrait, nouvelle rotation
  handlePilot('gen:flights', async (_e, o) => { if(await opWithin(()=>autoProgrammeEffective.discordMode(chat),'unknown')!=='legacy')return {ok:false,error:'Programme daté : aucun vol suggéré.'};const p = await program(false); return shown(o, generateur.generate(Object.assign({}, o || {}, { now: Date.now(), program: p.list, airports: lat.BUNDLED.airports, recent: recentRoutes(3), hub: myHub() })), 'vol'); });
  handlePilot('gen:day', async (_e, o) => { if(await opWithin(()=>autoProgrammeEffective.discordMode(chat),'unknown')!=='legacy')return {ok:false,error:'Programme daté : aucune suggestion.'};const p = await program(false); return shown(o, generateur.day(Object.assign({}, o || {}, { now: Date.now(), program: p.list, airports: lat.BUNDLED.airports, recent: recentRoutes(3), hub: myHub() })), 'jour'); });
  // This helper runs only for our exact selected official sector. Server
  // forecast metadata stays separate from genDay/genFlight and booking logic.
  function applyServiceScenery(who,selected,data,force=false){
    const still=()=>opStill(who)&&store.genPilotMatricule===who&&store.genFlight===selected&&scenesIdle()&&store.settings.scenesAuto!==false;
    if(!still())return false;
    const p=serviceScenes.snapshot({who,flight:selected,view:serviceProgramView(Date.now()),book:serviceBook?.who===who?serviceBook.data:null,reports:allReports(),previous:store.sceneDuty,data,now:Date.now()});
    if(!p||!still())return false;
    const duty=serviceScenes.merge(store.sceneDuty,p);
    if(selected.doneAt&&!duty.future.length){scenesRelease();return true;}
    if(!force&&serviceScenes.samePlan(store.sceneDuty,duty))return true;
    store.sceneDuty=duty;saveStore();
    scenesApply(p.airports,{preserve:duty.airports,still,scope:'rotation'});return true;
  }
  async function prepareServiceScenery(who,selected,verifiedSelection){
    const still=()=>opStill(who)&&store.genPilotMatricule===who&&store.genFlight===selected&&scenesIdle()&&store.settings.scenesAuto!==false;
    if(!verifiedSelection||!still())return;
    chatProfile();
    const r=await opWithin(()=>assignmentPortal.request(chat,'rotation-today',{}),null);
    if(!still())return;
    if(r?.ok&&applyServiceScenery(who,selected,r.data,true))return;
    // The existing exact prepared sector still needs its own two airports.
    // If the server cannot confirm later sectors now, retain any existing
    // validated, related duty links but never add unconfirmed forecast airports.
    const duty=serviceScenes.fallback(who,selected,store.sceneDuty);
    if(!duty)return;
    store.sceneDuty=duty;saveStore();
    scenesApply([selected.from,selected.to],{preserve:duty.airports,still,scope:'sector'});
  }
  // date locale du PC (AAAA-MM-JJ)
  const localDate = (t) => { const d = t ? new Date(t) : new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  handlePilot('scenes:status', () => {
    const community = scenes.communityDir();
    return { community, libs: community ? scenes.libraries(community, store.settings.scenesLib || []) : [], linked: (store.sceneLinks || []).map((l) => ({ icao: l.icao, name: l.name })) };
  });
  // vérification des conflits pour les aéroports de la journée (ou du vol) en cours
  handlePilot('scenes:check', () => {
    const root = scenes.packagesRoot();
    if (!root) return { error: 'Je ne trouve pas le dossier des paquets de MSFS 2024.' };
    const icaos = serviceScenes.matchesDuty(store.sceneDuty,pilotAccess.state.matricule,store.genFlight) ? serviceScenes.codes(store.sceneDuty.airports) : store.genDay ? store.genDay.flatMap((f) => [f.from, f.to]) : store.genFlight ? [store.genFlight.from, store.genFlight.to] : [];
    if (!icaos.length) return { error: 'Choisis d’abord une journée ou un vol : je vérifie les scènes de ses aéroports.' };
    return { conflicts: scenes.conflicts(icaos, root), icaos: [...new Set(icaos)] };
  });
  handlePilot('scenes:chooseLib', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Dossier de ta bibliothèque de scènes (celle d’Addons Linker)', properties: ['openDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    store.settings.scenesLib = [...new Set([...(store.settings.scenesLib || []), r.filePaths[0]])];
    saveStore();
    if (store.genDay) scenesApply(store.genDay.flatMap((f) => [f.from, f.to]));
    else if(store.genFlight&&!store.genFlight.doneAt){
      const who=pilotAccess.state.matricule,view=serviceProgramView(Date.now());
      if(view.source.autoMode==='auto_official')await prepareServiceScenery(who,store.genFlight,serviceAssignments.selectionAllowed(view,store.genFlight,Date.now())&&store.genPilotMatricule===who);
      else if(['non_installé','manual_catalogue'].includes(view.source.autoMode))scenesApply([store.genFlight.from,store.genFlight.to]);
    }
    return store.settings.scenesLib;
  });
  let rotationCache={at:0,who:null,reports:[]};
  onRotationReport=()=>{rotationCache.at=0;};
  handlePilot('rotation:get', () => {
    const who=pilotAccess.state.matricule,now=Date.now();
    if(!flight&&(rotationCache.who!==who||now-rotationCache.at>=30000)){rotationCache={at:now,who,reports:allReports()};}
    return rotation.snapshot({store,reports:rotationCache.reports,flight,who,paused:flightPaused,now});
  });
  handlePilot('gen:get', () => ({ flight: store.genFlight || null, day: store.genDay || null, ownConfirmed: !!(pilotAccess?.allowed&&store.genPilotMatricule&&store.genPilotMatricule===pilotAccess.state.matricule), airports: lat.BUNDLED.airports, hub: myHub(), hubName: (hubs.byIcao(myHub()) || {}).short || myHub(),
    dayDate: store.genDayDate || (store.genDay && store.genFlight && store.genFlight.pickedAt ? localDate(store.genFlight.pickedAt) : null), today: localDate() }));
  // « Ma journée » sur Discord (#planning-du-jour) : les vols qui restent à faire, envoyés quand la journée change
  // ce qui s'affiche : les rotations du jour de chaque avion, une par catégorie (la journée choisie remplace celle de sa catégorie)
  let dayTimer = null; let daySent = '', dayBusy=false, dayDirty=false;
  function discordDayList() { return discordPlanning.dayList(store,genShown); }
  function discordDayPush() {
    clearTimeout(dayTimer);
    dayTimer=setTimeout(async()=>{
      if(!pilotAccess.allowed||store.settings.chat===false)return;
      const whoMode=pilotAccess.state.matricule;
      if(await opWithin(()=>autoProgrammeEffective.discordMode(chat),'unknown')!=='legacy')return;
      if(!opStill(whoMode)||store.settings.chat===false)return;
      if(dayBusy){dayDirty=true;return;}
      const d=discordDayList();if(!d)return;
      const key=discordPlanning.fingerprint(d);if(key===daySent)return;
      const who=pilotAccess.state.matricule;dayBusy=true;
      try{chatProfile();const r=await chat.discordDay(d.list,d.label);if(r.ok&&pilotAccess.allowed&&pilotAccess.state.matricule===who)daySent=key;
        if(!r.ok)jlog('planning','Planning Discord : '+(r.error||'envoi non confirmé'));
        if(d.omitted)jlog('planning',d.omitted+' étapes supplémentaires non envoyées : limite du serveur (40 vols).');
      }catch(e){jlog('planning','Planning Discord : '+e.message);}
      finally{dayBusy=false;if(dayDirty){dayDirty=false;discordDayPush();}}
    },2500);
  }
  onDayChanged=discordDayPush;
  setTimeout(()=>regenShown(true),15000);
  // journée complète : tous les vols sont gardés, le premier devient le vol en cours
  handlePilot('gen:pickDay', async (_e, legs) => {
    if(Array.isArray(legs)&&legs.length){const who=pilotAccess.state.matricule;if(await opWithin(()=>autoProgrammeEffective.discordMode(chat),'unknown')!=='legacy'||!opStill(who))throw Error('Programme daté ou non confirmé : aucune journée supposée.');}
    const k = ['key', 'number', 'from', 'to', 'fromName', 'toName', 'distKm', 'cat', 'type', 'model', 'blockMin', 'depEst', 'arrEst', 'dep', 'block', 'reg', 'toHub'];
    store.sceneDuty=null;
    store.genDay = Array.isArray(legs) && legs.length ? legs.slice(0, 8).map((f) => Object.fromEntries(k.map((x) => [x, f[x]]))) : null;
    store.genFlight = store.genDay ? Object.assign({}, store.genDay[0], { pickedAt: Date.now() }) : null;
    store.genPilotMatricule=store.genDay?pilotAccess.state.matricule:null;
    store.genDayDate = store.genDay ? localDate() : null; // jour de la journée : le lendemain, une journée pas finie est remplacée
    saveStore();
    if (store.genDay) scenesApply(store.genDay.flatMap((f) => [f.from, f.to])); else scenesRelease();
    discordDayPush();
    return { flight: store.genFlight, day: store.genDay, dayDate: store.genDayDate };
  });
  handlePilot('gen:pick', async (_e, f) => {
    const who=pilotAccess.state.matricule;let official=false;
    if (f && typeof f === 'object') {
      const view=serviceProgramView(Date.now()),mode=view.source.autoMode;
      if(mode==='auto_official'&&!serviceAssignments.selectionAllowed(view,f,Date.now()))throw Error('Occurence officielle ou immatriculation non confirmée.');
      official=mode==='auto_official';
      if(['auto_not_generated','inconnu'].includes(mode))throw Error('Programme daté non confirmé.');
      const k = ['key', 'number', 'from', 'to', 'fromName', 'toName', 'distKm', 'cat', 'type', 'model', 'blockMin', 'depEst', 'arrEst', 'dep', 'block', 'reg', 'toHub'];
      store.genFlight = Object.assign(Object.fromEntries(k.map((x) => [x, f[x]])), { pickedAt: Date.now() });
      if(official)store.genFlight.officialAssignment=cancellation.preparedAssignment(store.genFlight,who,view.assignment.readAt);
    } else store.genFlight = null;
    store.genPilotMatricule=store.genFlight?pilotAccess.state.matricule:null;
    store.genDay = null; store.genDayDate = null; // un vol seul remplace une journée
    saveStore();
    const selected=store.genFlight;
    if(official&&selected)await prepareServiceScenery(who,selected,true);
    else if(selected){store.sceneDuty=null;saveStore();scenesApply([selected.from,selected.to]);}
    else scenesRelease();
    if(!opStill(who)||store.genFlight!==selected)return null;
    discordDayPush();
    return selected;
  });

  let servicePdfBusy=false;
  let servicePreview=null, servicePreviewSequence=0, serviceFlightDossier=null;
  // A preview stays in memory; no PDF file is written until the pilot explicitly saves.
  function previewService(document,who){
    const previewId=String(++servicePreviewSequence);
    servicePreview={id:previewId,who,document,expires:Date.now()+30*60000};
    return {ok:true,previewId,previewHtml:servicePdf.html(document),previewMatricule:who,previewKind:document.kind==='flight-dossier'?'flight-dossier':'service',previewFlight:document.kind==='flight-dossier'?document.flight.number:null};
  }
  handlePilot('pilot-service:save',async(_e,request)=>{
    const p=servicePreview,who=serviceWho();
    if(!p||!who||p.who!==who||request?.previewId!==p.id||Date.now()>p.expires)return {ok:false,error:'Aperçu expiré ou identité non confirmée.'};
    if(request.discard===true){servicePreview=null;return {ok:true};}
    if(p.saved)return {ok:false,error:'PDF déjà enregistré.'};
    if(servicePdfBusy)return {ok:false,error:'Enregistrement déjà en cours.'};
    servicePdfBusy=true;
    const still=()=>serviceWho()===who&&servicePreview===p;
    try{
      const saved=await servicePdf.saveLocal({document:p.document,documentsPath:app.getPath('documents'),BrowserWindow,stillAuthorized:still});
      if(!still())return {ok:false,error:'Compte ou aperçu modifié.'};
      if(saved.ok){if(p.document.kind==='flight-dossier')p.saved=true;else servicePreview=null;}
      return saved.ok?{ok:true,file:saved.file}:saved;
    }catch(_){return {ok:false,error:'Impossible d’enregistrer le PDF dans Documents.'};}finally{servicePdfBusy=false;}
  });
  async function dossierGate(f,who){
    if(!f?.booked||!f.reg||!f.from||serviceWho()!==who)return null;
    let timer;const gates=await Promise.race([Promise.resolve().then(()=>opWithin(()=>chat.parkingGateRead(f.reg),[])),new Promise(resolve=>{timer=setTimeout(()=>resolve([]),2000);})]).finally(()=>clearTimeout(timer));
    if(serviceWho()!==who)return null;
    return gates?.find(g=>g.reg===f.reg&&g.airport===f.from)||null;
  }
  handlePilot('pilot-service:pdf', async (_e,request) => {
    if(servicePdfBusy)return {ok:false,error:'Une feuille est déjà en cours de génération.'};
    const who=serviceWho();if(!who)return {ok:false,error:'Identité pilote non confirmée.'};
    const still=()=>serviceWho()===who;
    const pdfInput=()=>{const now=Date.now();return {now,access:{status:'active',matricule:who},pilotName:store.settings.pilot,ownConfirmed:store.genPilotMatricule===who,flight:store.genFlight,day:store.genDay,reports:allReports(),inFlight:!!flight||flightStarting,manualPlan:serviceManual?.who===who&&serviceManual.id===store.settings.simbrief?serviceManual.plan:null,program:serviceProgramView(now),hg:serviceHangar?.who===who?serviceHangar.data:null,book:serviceBook?.who===who?serviceBook.data:null,presentation:request?.presentation};};
    const input=pdfInput(),dispatch=require('./service-dispatch');
    if(request?.flightDossier===true){
      // Never use arbitrary renderer-provided OFP values. Read the matching booked flight and the last authenticated SimBrief import.
      const expected=request.expected,f=dispatch.candidate({...input,inFlight:false});
      if(!expected||!input.ownConfirmed||!input.flight||input.flight.doneAt||!dispatch.matchesExpected(input.flight,expected))return {ok:false,error:'Le vol préparé ne correspond plus.'};
      if(serviceFlightDossier?.who===who&&dispatch.matchesExpected(serviceFlightDossier.document.flight,expected)&&flight&&flight.pilotMatricule===who&&flight.plannedKey===serviceFlightDossier.document.flight.key&&flight.companyReg===serviceFlightDossier.document.flight.reg)return previewService(serviceFlightDossier.document,who);
      if(!f?.booked||!dispatch.matchesExpected(f,expected))return {ok:false,error:'Réservation du secteur non confirmée.'};
      const id=store.settings.simbrief;if(!id)return {ok:false,error:'Configure ton compte SimBrief.'};
      servicePdfBusy=true;try{
        const cached=serviceManual?.who===who&&serviceManual.id===id?serviceManual.full:null;
        const p=dispatch.reusablePlan(cached,f,Date.now(),allReports())?cached:await dispatch.readLatest(id,fetchOfp);
        const verified=dispatch.candidate({...pdfInput(),inFlight:false});
        if(!still()||id!==store.settings.simbrief||!dispatch.same(f,verified))return {ok:false,error:'Le vol ou le compte a changé.'};
        const parkingGate=await dossierGate(verified,who);
        if(!still()||!dispatch.same(verified,dispatch.candidate({...pdfInput(),inFlight:false})))return {ok:false,error:'Le vol ou le compte a changé.'};
        const d=servicePdf.dossierBuild({plan:p,flight:verified,who,pilot:store.settings.pilot,now:Date.now(),reports:allReports(),parkingGate});
        if(!d)return {ok:false,error:dispatch.planMismatch(p,verified,Date.now(),allReports())};
        serviceFlightDossier={who,document:d};return {...previewService(d,who),dispatchExisting:true,dispatchFlight:verified,dispatchPlan:p};
      }catch(_){return {ok:false,error:'Dossier SimBrief indisponible.'};}finally{servicePdfBusy=false;}
    }
    const before=dispatch.candidate(input);
    if(request?.expected&&!dispatch.matchesExpected(before,request.expected))return {ok:false,error:'Le secteur confirmé a changé. Actualise Ma journée avant de préparer le vol.'};
    servicePdfBusy=true;try{
      let rotationData=null;
      if((request?.dayOnly===true||request?.includeRotation===true)&&input.program?.source?.autoMode==='auto_official'){chatProfile();const r=await opWithin(()=>assignmentPortal.request(chat,'rotation-today',{}),null);if(!still())return {ok:false,error:'Compte modifié.'};if(r?.ok)rotationData=r.data;}
      const freshInput=pdfInput();const document=servicePdf.buildDuty(freshInput,rotationData)||servicePdf.build(freshInput);if(!document)return {ok:false,error:'Aucun service confirmé ni prévisionnel disponible.'};
      let enriched=await servicePdf.withGates(document,{lookup:(route,timeout)=>sim.plannedServiceGates(route,timeout),expected:before,stillAuthorized:still});
      if(before?.booked){const remembered=await dossierGate(before,who);if(still()&&dispatch.same(before,dispatch.candidate(pdfInput())))enriched=servicePdf.withRememberedGate(enriched,before,remembered);}
      if(!still())return {ok:false,error:'Compte modifié : aperçu indisponible.',dispatchOpened:false};
      const latestInput=pdfInput();const currentDocument=servicePdf.buildDuty(latestInput,rotationData)||servicePdf.build(latestInput);
      if(!currentDocument||JSON.stringify(currentDocument.rows.map(servicePdf.gateKey))!==JSON.stringify(document.rows.map(servicePdf.gateKey)))return {ok:false,error:'Le service a changé. Actualise Ma journée avant de préparer la feuille.'};
      const local=previewService(enriched,who);
      const denied=()=>({ok:false,error:'Compte modifié : aperçu indisponible.',dispatchOpened:false});
      if(!still())return denied();
      // Only the verified SimBrief redirect opens externally. The preview is never written to disk here.
      if(request?.dayOnly===true||!before)return {...local,dispatchOpened:false};
      const after=dispatch.candidate(pdfInput());if(!dispatch.same(before,after))return {...local,dispatchOpened:false};
      // Check the configured pilot's existing OFP before opening a generation form.
      const simbriefId=store.settings.simbrief;
      const existing=simbriefId?await dispatch.lookupExisting(after,simbriefId,fetchOfp,Date.now(),allReports()):null;
      if(!still()||simbriefId!==store.settings.simbrief)return denied();
      const verified=dispatch.candidate(pdfInput());if(!dispatch.same(after,verified))return {...local,dispatchOpened:false};
      if(existing&&dispatch.reusablePlan(existing,verified,Date.now(),allReports())){
        if(verified.booked){const parkingGate=await dossierGate(verified,who);if(!still()||!dispatch.same(verified,dispatch.candidate(pdfInput())))return {...local,dispatchOpened:false};const d=servicePdf.dossierBuild({plan:existing,flight:verified,who,pilot:store.settings.pilot,now:Date.now(),reports:allReports(),parkingGate});if(d){serviceFlightDossier={who,document:d};return {...previewService(d,who),dispatchOpened:false,dispatchExisting:true,dispatchFlight:verified,dispatchPlan:existing};}}
        return {...local,dispatchOpened:false,dispatchExisting:true,dispatchFlight:verified,...(verified.booked?{dispatchPlan:existing}:{})};
      }
      const link=dispatch.url(verified);if(!link)return {...local,dispatchOpened:false};
      try{await shell.openExternal(link);return still()?{...local,dispatchOpened:true,dispatchFlight:verified}:denied();}catch(_){return still()?{...local,dispatchOpened:false,dispatchError:true}:denied();}
    }catch(_){return {ok:false,error:'Impossible de générer l’aperçu de la feuille.'};}finally{servicePdfBusy=false;}
  });

  handlePilot('crew-roster:pdf', async (_e,day) => {
    if(servicePdfBusy||typeof day!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(day))return {ok:false,error:'Date de service invalide ou PDF déjà en cours.'};
    const who=serviceWho(),still=()=>serviceWho()===who;if(!who)return {ok:false,error:'Identité pilote non confirmée.'};
    servicePdfBusy=true;try{chatProfile();const r=await opWithin(()=>assignmentPortal.request(chat,'roster',{}),null);if(!r?.ok||!still())return {ok:false,error:'Planning publié indisponible.'};
      if(r.data?.rows?.some(x=>x.date===day&&x.review===true))return {ok:false,error:'Disponibilité ou conditions modifiées : la feuille prévisionnelle est à recalculer.'};
      const document=servicePdf.buildRoster({data:r.data,day,who,pilot:store.settings.pilot});if(!document)return {ok:false,error:'Aucun service prévisionnel personnel confirmé pour cette date.'};
      const enriched=await servicePdf.withGates(document,{lookup:(route,timeout)=>sim.plannedServiceGates(route,timeout),stillAuthorized:still});
      if(!still())return {ok:false,error:'Compte modifié : aperçu indisponible.'};
      return still()?previewService(enriched,who):{ok:false,error:'Compte modifié : aperçu indisponible.'};
    }catch(_){return {ok:false,error:'Impossible de générer la feuille prévisionnelle.'};}finally{servicePdfBusy=false;}
  });

  const detachedDossier=new (require('./dossier-window').DossierWindow)({BrowserWindow,Menu,
    html:document=>servicePdf.html(document),
    isCurrent:p=>{const f=store.genFlight,d=p?.document?.flight,who=serviceWho();
      return !!who&&p.who===who&&store.genPilotMatricule===who&&f&&!f.doneAt&&p.document.kind==='flight-dossier'&&d?.key===f.key&&require('./service-dispatch').matchesExpected(d,f);}
  });
  // Only the main Tracker renderer may detach its exact, unexpired preview.
  // This IPC accepts a token, never HTML or a filesystem path.
  handlePilot('pilot-service:detach',async(event,previewId)=>{
    if(!win||win.isDestroyed()||event.sender!==win.webContents||event.senderFrame!==win.webContents.mainFrame||typeof previewId!=='string')return {ok:false,error:'Action réservée au dossier de vol du Tracker.'};
    const p=servicePreview,who=serviceWho();
    if(!p||!who||p.who!==who||p.id!==previewId||p.document?.kind!=='flight-dossier'||Date.now()>p.expires)return {ok:false,error:'Aperçu expiré ou identité non confirmée.'};
    return detachedDossier.open(p);
  });

  // LAT Dispatch: separate read-only route/weather proposal for the exact reserved sector.
  let fallbackDraft=null, fallbackAccepted=null, fallbackBusy=false, fallbackSequence=0;
  const fallback=require('./lat-dispatch'),fallbackCandidate=require('./service-dispatch');
  const currentFallback=()=>{const who=serviceWho(),now=Date.now();
    const f=fallbackCandidate.candidate({now,access:{status:'active',matricule:who},ownConfirmed:store.genPilotMatricule===who,flight:store.genFlight,day:store.genDay,reports:allReports(),inFlight:!!flight||flightStarting,program:serviceProgramView(now),hg:serviceHangar?.who===who?serviceHangar.data:null,book:serviceBook?.who===who?serviceBook.data:null});
    return who&&f?.booked?{who,f}:null;
  };
  handlePilot('lat-dispatch:generate',async(_e,expected)=>{
    const start=currentFallback();if(fallbackBusy||!start||!fallback.same(start.f,expected))return {ok:false,error:'Réserve le vol exact et actualise Ma journée avant de préparer le secours.'};
    fallbackBusy=true;fallbackDraft=null;
    try{const d=await fallback.generate({flight:start.f,airports:lat.BUNDLED.airports,reports:allReports(),who:start.who});const fresh=currentFallback();
      if(fresh?.who!==start.who||!fallback.same(fresh.f,start.f))return {ok:false,error:'Le service ou le pilote a changé.'};
      const id=String(++fallbackSequence);fallbackDraft={id,who:start.who,d,expires:Date.now()+30*60000};
      return {ok:true,id,draft:d};
    }catch(e){return {ok:false,error:String(e?.message||'LAT Dispatch indisponible.')};}finally{fallbackBusy=false;}
  });
  handlePilot('lat-dispatch:import-pln',async(_e,id)=>{
    const p=fallbackDraft,fresh=currentFallback();
    if(!p||id!==p.id||p.expires<Date.now()||p.who!==fresh?.who||!fallback.same(p.d.flight,fresh.f))return {ok:false,error:'Le service a changé. Regénère le dossier.'};
    const choice=await dialog.showOpenDialog(win,{title:'Importer un plan IFR MSFS (.PLN)',properties:['openFile'],filters:[{name:'Plan MSFS',extensions:['pln']}]});if(choice.canceled||!choice.filePaths[0])return {ok:false,canceled:true};
    const v=currentFallback();if(fallbackDraft!==p||v?.who!==p.who||!fallback.same(v.f,p.d.flight))return {ok:false,error:'Vol ou compte modifié.'};
    try{const file=choice.filePaths[0],stat=fs.statSync(file);if(!stat.isFile()||stat.size>2000000||path.extname(file).toLowerCase()!=='.pln')throw Error('Fichier PLN non valide.');
      const route=fallback.importPln(fs.readFileSync(file,'utf8'),p.d);p.d={...p.d,sourceRoute:route};return {ok:true,route};
    }catch(e){return {ok:false,error:e?.message||'PLN indisponible.'};}
  });
  handlePilot('lat-dispatch:save',async(_e,req)=>{
    const p=fallbackDraft,fresh=currentFallback();
    if(!p||p.id!==req?.id||p.expires<Date.now()||p.who!==fresh?.who||!fallback.same(p.d.flight,fresh.f))return {ok:false,error:'Le service a changé. Regénère le dossier.'};
    const still=()=>{const v=currentFallback();return fallbackDraft===p&&v?.who===p.who&&fallback.same(v.f,p.d.flight);};
    const choice=await dialog.showSaveDialog(win,{title:'Enregistrer le dossier LAT Dispatch',defaultPath:'LAT-Dispatch-'+p.d.flight.number+'.pdf',filters:[{name:'Document PDF',extensions:['pdf']}]});
    if(choice.canceled||!choice.filePath)return {ok:false,canceled:true};
    if(!still())return {ok:false,error:'Vol ou compte modifié.'};
    const html=fallback.printable(p.d,req),pw=new BrowserWindow({show:false,webPreferences:{javascript:false,nodeIntegration:false,contextIsolation:true,sandbox:true}});
    try{pw.webContents.setWindowOpenHandler(()=>({action:'deny'}));await pw.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(html));const bytes=await pw.webContents.printToPDF({pageSize:'A4',printBackground:true,preferCSSPageSize:true});
      if(!still()||!Buffer.isBuffer(bytes)||!bytes.subarray(0,4).equals(Buffer.from('%PDF')))return {ok:false,error:'Dossier non enregistré.'};
      const file=path.extname(choice.filePath).toLowerCase()==='.pdf'?choice.filePath:choice.filePath+'.pdf';fs.writeFileSync(file,bytes);return {ok:true};
    }catch(_){return {ok:false,error:'Enregistrement PDF impossible.'};}finally{if(!pw.isDestroyed())pw.destroy();}
  });
  handlePilot('lat-dispatch:accept',(_e,req)=>{
    const p=fallbackDraft,fresh=currentFallback();
    if(!p||p.id!==req?.id||p.expires<Date.now()||p.who!==fresh?.who||!fallback.same(p.d.flight,fresh.f))return {ok:false,error:'Le vol ou la réservation a changé. Regénère le dossier.'};
    const plan=fallback.trackerPlan(p.d,{useRoute:req.useRoute===true,fuelKg:req.fuelKg,flightLevel:req.flightLevel});
    fallbackAccepted={who:p.who,f:p.d.flight,plan};fallbackDraft=null;return {ok:true,plan};
  });

  // carnet de vol imprimable (PDF)
  handlePilot('logbook:pdf', async () => {
    const person = logbookPerson();
    const reports = logbook.selectReports(allReports(), person).real;
    let grade = ''; try { grade = career.compute(reports, {}, missionsList(), Date.now()).gradeName || ''; } catch (e) { /* rien */ }
    let logo = ''; try { logo = 'data:image/png;base64,' + fs.readFileSync(path.join(__dirname, '..', 'renderer', 'assets', 'icon.png')).toString('base64'); } catch (e) { /* sans logo */ }
    const pilot = (store.settings.pilot || '').trim();
    const html = carnet.html(reports, { ...person, pilot, grade, logo });
    const tmp = path.join(app.getPath('temp'), 'carnet-lat-' + Date.now() + '.html');
    fs.writeFileSync(tmp, html);
    const pw = new BrowserWindow({ show: false, webPreferences: { javascript: false, sandbox: true } });
    try {
      await pw.loadFile(tmp);
      const pdf = await pw.webContents.printToPDF({ landscape: true, pageSize: 'A4', printBackground: true, displayHeaderFooter: true,
        headerTemplate: '<span></span>',
        footerTemplate: '<div style="font-size:8px;color:#5B667D;width:100%;padding:0 12mm;display:flex;justify-content:space-between;font-family:Segoe UI,Arial"><span>Les Ailes Tricolores · carnet de vol de ' + pilot.replace(/[<>&"]/g, '') + '</span><span>Page <span class="pageNumber"></span> / <span class="totalPages"></span></span></div>',
        margins: { top: 0.5, bottom: 0.6, left: 0.45, right: 0.45 } });
      const def = path.join(app.getPath('documents'), 'Carnet de vol LAT ' + new Date().toISOString().slice(0, 10) + '.pdf');
      const r = await dialog.showSaveDialog(win, { title: 'Enregistrer le carnet de vol', defaultPath: def, filters: [{ name: 'PDF', extensions: ['pdf'] }] });
      if (r.canceled || !r.filePath) return { ok: false, canceled: true };
      fs.writeFileSync(r.filePath, pdf);
      shell.openPath(r.filePath);
      return { ok: true, path: r.filePath, flights: reports.length };
    } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
    finally { try { pw.destroy(); } catch (e) { /* rien */ } try { fs.unlinkSync(tmp); } catch (e) { /* rien */ } }
  });
  handlePilot('flights:remove', async (_e, n) => { const r = await chat.flightRemove(String(n || '')); if (r.ok) await program(true); return r; });

  // ---------- voix de Max ----------
  const voice = new MaxVoice(path.join(dataDir(), 'voix'));
  voice.on('status', (s) => send('voice:status', s));
  // Aucun téléchargement automatique. Les choix historiques Pierre et Azure sont conservés.
  const {LocalVoice,wavToSamples}=require('./supertonic-voice');
  const localVoice=new LocalVoice(path.join(dataDir(),'voix'));
  const localVoiceStatus=()=>localVoice.status();
  handlePilot('voice:local-status',localVoiceStatus);
  handlePilot('voice:local-install',async()=>{await localVoice.install(s=>send('voice:local-status',s));return localVoiceStatus();});
  handlePilot('voice:local-cancel',()=>localVoice.cancel());
  handlePilot('voice:local-stop',()=>localVoice.stop());
  const localSpeak=async(text,id,force)=>{try{return wavToSamples(await localVoice.speak(String(text||'').replace(/\s+/g,' ').slice(0,600),id==='F1'?'F1':'M1'));}catch(e){return force?{error:e.message}:null;}};
  handlePilot('voice:local-test',(_e,id)=>localSpeak('Bonjour, bienvenue à bord. Pour notre départ de Paris Charles de Gaulle, piste vingt-six gauche.',id,true));
  handlePilot('voice:status', () => voice.status());
  handlePilot('voice:download', () => voice.download());
  // La voix tourne dans son propre processus, fermé après 3 minutes sans parler : la mémoire est rendue à Windows.
  const voiceProc = new Proc(path.join(__dirname, 'voice-worker.js'), [path.join(dataDir(), 'voix')], 3 * 60000, 'Voix de Max');
  // voix Azure (si une clé est réglée), sinon la voix installée sur le PC
  let azureVoice = null, azureFail = '';
  const speakVoice=async (text,force,testEngine) => {
    if (!force && !store.settings.maxVoice) return null;
    const st = testEngine?{...store.settings,voiceEngine:testEngine}:store.settings;
    if (st.voiceEngine==='supertonic') return localSpeak(text,st.localVoice,force);
    if (st.azureKey && st.voiceEngine !== 'piper') {
      try {
        if (!azureVoice) azureVoice = new (require('./azure-voice').AzureVoice)(app.getPath('userData'));
        const r = await azureVoice.speak(require('./voice').speakable(String(text || '').slice(0, 600), true), { key: st.azureKey, region: st.azureRegion, voice: st.azureVoice });
        azureFail = '';
        return r;
      } catch (e) {
        const msg = String((e && e.message) || e);
        if (msg !== azureFail) { azureFail = msg; jlog('alerte', 'voix Azure : ' + msg + ' (voix du PC à la place)'); }
        if (!voice.status().installed) return force ? { error: 'voix Azure : ' + msg } : null;
      }
    }
    if (!voice.status().installed) return null;
    try { return await voiceProc.call({ text: String(text || '').slice(0, 600) }); } catch (e) {
      const msg = String((e && e.message) || e);
      try { fs.appendFileSync(path.join(app.getPath('userData'), 'erreurs.log'), new Date().toISOString() + ' v' + VERSION + ' voix de Max : ' + msg + '\n'); } catch (err) { /* rien */ }
      console.error('voix de Max :', e);
      return force ? { error: msg } : null; // l'essai « Écouter Max » affiche la cause
    }
  };
  handlePilot('voice:speak',(_e,text,force)=>speakVoice(text,force));
  handlePilot('voice:legacy-test',(_e,engine)=>speakVoice('Salut commandant ! C’est Max, ton copilote. Bon vol !',true,engine==='azure'?'auto':'piper'));
  handlePilot('voice:preload', () => { if(store.settings.maxVoice&&store.settings.voiceEngine==='supertonic') localVoice.warm(store.settings.localVoice==='F1'?'F1':'M1'); else if (store.settings.maxVoice && voice.status().installed) voiceProc.post({ warm: true }); return true; });
  handlePilot('voice:remove', () => { voiceProc.stop(); return voice.remove(); });

  // ---------- pistes en service (trafic réel, NOTAM, vent) ----------
  const pistes = new Pistes(path.join(dataDir(), 'pistes'), (u, o) => require('electron').net.fetch(u, o));
  const pisteCache = new Map();
  // NOTAM réels d'un aéroport (site NOTAM de la FAA, sans compte), gardés 30 minutes ; null si indisponible
  const notamCache = new Map();
  const liveNotams = async (icao) => {
    icao = String(icao || '').toUpperCase(); if (!/^[A-Z0-9]{4}$/.test(icao)) return null;
    const c = notamCache.get(icao); if (c && Date.now() - c.at < 30 * 60000) return c.list;
    try {
      const r = await fetch('https://notams.aim.faa.gov/notamSearch/search', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'LAT-Tracker' },
        body: 'searchType=0&designatorsForLocation=' + icao + '&offset=0&notamsOnly=false&radius=10', signal: AbortSignal.timeout(12000) });
      if (!r.ok) throw new Error(String(r.status));
      const j = await r.json();
      if (!j || !Array.isArray(j.notamList)) throw new Error('réponse inattendue');
      const list = require('./pistes').parseFaaNotams(j);
      notamCache.set(icao, { at: Date.now(), list });
      return list;
    } catch (e) { return c ? c.list : null; }
  };
  handlePilot('pistes:get', async (_e, plan, force) => {
    if (!plan || !plan.origin || !plan.destination) return null;
    const one = async (ap, metar, kind) => {
      const key = ap.icao + kind;
      const c = pisteCache.get(key);
      if (!force && c && Date.now() - c.at < 5 * 60000) { jlog('pistes', runwayDecision(c, true)); return c; }
      const live = await liveNotams(ap.icao);
      try { const d = await pistes.active(Object.assign({}, ap, { metar }, live ? { notams: live } : {}), kind); d.notamSource = live ? 'live' : 'simbrief'; pisteCache.set(key, d); jlog('pistes', runwayDecision(d, false)); return d; } catch (e) { const result = { icao: ap.icao, kind, rwy: null, error: String((e && e.message) || e) }; jlog('pistes', runwayDecision(result, false)); return result; }
    };
    const [dep, arr] = await Promise.all([one(plan.origin, plan.metarDep, 'dep'), one(plan.destination, plan.metarArr, 'arr')]);
    // Partage local des observations de pistes avec ATC (pas une clairance).
    try {
      const dir = path.join(require('os').homedir(), 'AppData', 'Local', 'LesAilesTricolores');
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, 'max-runways.json');
      const tmp = file + '.' + process.pid + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify({ at: Date.now(), origin: plan.origin.icao, destination: plan.destination.icao, dep, arr }));
      fs.renameSync(tmp, file);
    } catch (e) { /* ATC facultatif */ }
    return { dep, arr };
  });

  // Pistes fermées par NOTAM au départ, à l'arrivée et au dégagement : NOTAM réels (FAA), sinon ceux du dossier SimBrief
  handlePilot('notams:closed', async (_e, plan) => {
    if (!plan || !plan.origin) return null;
    let csv = null; try { csv = await pistes.base(); } catch (e) { csv = null; }
    const { runwayEnds: ends, closedList } = require('./pistes');
    const one = async (ap) => {
      if (!ap || !ap.icao) return null;
      const live = await liveNotams(ap.icao);
      const list = live || ap.notams || [];
      return { icao: ap.icao, source: live ? 'live' : 'simbrief', list: closedList(list, csv ? ends(csv, ap.icao) : []), notams: list.length };
    };
    const [dep, arr, altn] = await Promise.all([one(plan.origin), one(plan.destination), one(plan.alternate)]);
    return { dep, arr, altn };
  });

  // ---------- carte de roulage de Max (OpenStreetMap) ----------
  const roulageMod = require('./roulage');
  const { runwayEnds } = require('./pistes');
  const roulage = new roulageMod.Roulage(path.join(dataDir(), 'roulage'), (u, o) => require('electron').net.fetch(u, o));
  // plans des aéroports de départ et d'arrivée chargés dès le début du vol (gardés 30 jours sur le PC) :
  // la carte de roulage est prête à l'arrivée même si OpenStreetMap est saturé à ce moment-là ; nouvel essai toutes les 3 minutes
  airportsPrefetch = (plan) => {
    const aps = [plan && plan.origin, plan && plan.destination].filter((a) => a && /^[A-Z0-9]{4}$/.test(a.icao || '') && isFinite(+a.lat) && isFinite(+a.lon));
    const fl = flight;
    // Geometry is fetched outside the flight telemetry loop. Late responses
    // are attached only to the same active flight/arrival.
    const arrival=plan?.destination?.icao;
    if(fl&&/^[A-Z0-9]{4}$/.test(arrival||''))pistes.base().then(csv=>{
      if(flight===fl&&fl.plan?.destination?.icao===arrival)fl.engine.debriefRunways=runwayEnds(csv,arrival).map(e=>({...e,icao:arrival}));
    }).catch(()=>{});
    const go = (a, n) => roulage.airport(a.icao, +a.lat, +a.lon).catch(() => { if (n < 20 && flight === fl && fl) setTimeout(() => go(a, n + 1), 180000); });
    aps.forEach((a, i) => setTimeout(() => go(a, 1), 2000 + i * 5000));
  };
  handlePilot('app:show', () => { showMain(); return true; });
  // ap : { icao, lat, lon } ; rwy : piste de départ (ex. 27L) ; pos : position de l'avion (facultative)
  // opts.to = 'park' : roulage à l'arrivée jusqu'au parking (opts.park = place demandée, ex. « F23 »)
  let taxiRequest = 0;
  handlePilot('roulage:get', async (_e, ap, rwy, pos, opts) => {
    const finish = (status, r) => { jlog('roulage', taxiDecision(ap, rwy, opts, status, r)); return r; };
    const routed = (r, result) => finish(r.ok ? r.approx ? 'route-approximative' : 'route-calculée' : 'route-impossible', result);
    const request = ++taxiRequest;
    if (opts?.preview && taxiGuide) {
      taxiGuideOut({ id: taxiGuide.id, info: null });
      taxiGuide = null;
    }
    const guide = (...args) => request === taxiRequest ? startTaxiGuide(...args) : null;
    try {
      if (!ap || !ap.icao) return finish('sans-plan', { ok: false, error: 'Charge d’abord ton plan SimBrief.' });
      if (opts?.to === 'park' && opts.atc?.from === 'atc-lat' && opts.atc.stand && opts.ofp && store.settings.batcSync !== false) {
        const d = await require('./paliers').readTrackerTaxiArrival();
        const scene = require('./arrival-taxi').sceneArrivalRoute(d, opts.ofp, opts.atc.stand, ap, pos);
        if (scene) return finish('route-scène-msfs', { ...scene, atc: opts.atc, guide: guide(scene.route) });
      }
      if (opts?.to !== 'park' && opts?.atc?.from === 'atc-lat' && opts.atc.kind === 'dep' && opts.ofp && store.settings.batcSync !== false) {
        const d = await require('./paliers').readTrackerTaxiDeparture();
        const scene = require('./departure-taxi').sceneDepartureRoute(d, opts.ofp, opts.atc, ap, pos);
        if (scene) return finish(scene.route.approx?'route-départ-scène-msfs-indicative':'route-départ-scène-msfs', { ...scene, atc: opts.atc,
          guide: !scene.route.approx && roulageMod.distM(pos, scene.route.path[0]) <= 300 ? guide(scene.route, scene.rwy, opts.atc.holding) : null });
      }
      const data = await roulage.airport(ap.icao, +ap.lat, +ap.lon);
      if (opts && opts.to === 'park') {
        const base = { ok: true, icao: ap.icao, rwy: '', thr: null, toPark: true, ways: data.ways.map((w) => ({ k: w.k, ref: w.ref, g: w.g })), center: { lat: +ap.lat, lon: +ap.lon } };
        if (opts.atc && opts.atc.kind === 'arr' && (opts.atc.via || []).length) {
          const park = opts.atc.stand ? roulageMod.findPark(data, opts.atc.stand, null) : roulageMod.findPark(data, opts.park, { lat: +ap.lat, lon: +ap.lon }); // « your gate via … » : place prévue
          if (park) park.gate = park.gate || !!opts.atc.gate;
          base.park = park || null;
          if (!pos || !isFinite(pos.lat)) return finish('position-manquante', Object.assign(base, { route: null, say: 'Le contrôle te donne : via ' + opts.atc.via.join(', ') + ' jusqu’' + (opts.atc.stand ? 'au ' + (opts.atc.gate ? 'gate ' : 'stand ') + opts.atc.stand : 'à ta place') + '.' }));
          const r = roulageMod.routeVia(data, pos, { via: opts.atc.via, crossings: opts.atc.crossings, park: park || null });
          if (r.ok && !park && opts.atc.stand) r.park = { ref: opts.atc.stand, gate: !!opts.atc.gate };
          // Un point OSM ou le bout d’une voie ne prouve pas l’emplacement du poste de la scène.
          if (r.ok) r.approx = true;
          return routed(r, Object.assign(base, { guide: guide(r), route: r.ok ? r : null, atc: opts.atc,
            say: 'Le contrôle te donne : via ' + opts.atc.via.join(', ') + '. ' +
              (r.ok ? 'Tracé indicatif jusqu’aux environs du poste ; suis le marquage de ta scène.' : r.error) }));
        }
        // contrôle sans chemin (« taxi to gate K45 », « taxi to your gate ») : plus court chemin jusqu'à cette place, sinon celle prévue
        const want = (opts.atc && opts.atc.kind === 'arr' && opts.atc.stand) || opts.park;
        const park = roulageMod.findPark(data, want, { lat: +ap.lat, lon: +ap.lon });
        if (park && opts.atc && opts.atc.gate) park.gate = true;
        if (!park) return finish('parking-inconnu', Object.assign(base, { route: null, say: opts.park ? 'Je ne trouve pas le parking ' + opts.park + ' sur le plan de ' + ap.icao + '.' : 'OpenStreetMap ne connaît pas les places de parking de ' + ap.icao + '. Voici le plan des taxiways.' }));
        base.park = park;
        if (!pos || !isFinite(pos.lat) || roulageMod.distM(pos, { lat: +ap.lat, lon: +ap.lon }) > 6000) {
          return finish('position-manquante', Object.assign(base, { route: null, say: 'Une fois posé à ' + ap.icao + ', je te montre le chemin jusqu’' + (park.gate ? 'à la porte ' : 'au parking ') + park.ref + '. En attendant, voici le plan de l’aéroport.' }));
        }
        const r = roulageMod.route(data, pos, null, { park });
        if (r.ok) r.approx = true;
        return routed(r, Object.assign(base, { guide: guide(r), route: r.ok ? r : null, atc: opts.atc || null,
          say: r.ok ? 'Tracé indicatif vers le poste ' + park.ref + ' (OpenStreetMap). Confirme ta place sur le marquage de ta scène.' : r.error }));
      }
      rwy = String(rwy || '').toUpperCase().replace(/^RWY\s*/, '');
      let thr = null;
      try { const e = runwayEnds(await pistes.base(), ap.icao).find((x) => x.ident === rwy); if (e) thr = { ident: rwy, lat: e.lat, lon: e.lon }; } catch (e) { /* base des pistes indisponible */ }
      if (!thr && rwy) {
        // secours : l'extrémité de la piste OpenStreetMap d'où l'on décolle vers le cap de la piste
        const num = parseInt(rwy, 10);
        for (const w of data.ways.filter((x) => x.k === 'rwy' && x.ref.split('/').map((r) => r.trim()).includes(rwy))) {
          const A = { lat: w.g[0][0], lon: w.g[0][1] }, B = { lat: w.g[w.g.length - 1][0], lon: w.g[w.g.length - 1][1] };
          const brg = (Math.atan2(B.lon - A.lon, B.lat - A.lat) * 180 / Math.PI + 360) % 360;
          const d = Math.abs(((brg - num * 10) % 360 + 540) % 360 - 180);
          thr = Object.assign({ ident: rwy }, d < 90 ? A : B);
        }
      }
      const base = { ok: true, icao: ap.icao, rwy, thr, ways: data.ways.map((w) => ({ k: w.k, ref: w.ref, g: w.g })), center: { lat: +ap.lat, lon: +ap.lon } };
      if (opts && opts.atc && opts.atc.kind === 'dep' && (opts.atc.via || []).length) { // sans taxiways donnés : plus court chemin (plus bas)
        const said = 'Le contrôle te donne : via ' + opts.atc.via.join(', ') + ' jusqu’au point d’arrêt ' + (opts.atc.holding || '') + ' de la piste ' + rwy + '.';
        if (!pos || !isFinite(pos.lat)) return finish('position-manquante', Object.assign(base, { route: null, atc: opts.atc, say: said }));
        const r = roulageMod.routeVia(data, pos, { via: opts.atc.via, crossings: opts.atc.crossings, holding: opts.atc.holding, thr });
        if (r.ok && opts.atc.from === 'atc-lat') r.approx = true; // OSM n’est pas le graphe de la scène
        return routed(r, Object.assign(base, { guide: guide(r, rwy, opts.atc.holding), route: r.ok ? r : null, atc: opts.atc, say: r.ok ? roulageMod.sentence(r, rwy) : said + ' ' + r.error }));
      }
      if (opts?.preview) return finish('aperçu-provisoire', Object.assign(base, { rwy: '', thr: null, route: null,
        say: 'Aperçu de l’aéroport. Attends la consigne de roulage du contrôle avant de suivre un itinéraire.' }));
      if (!rwy || !thr) return finish('seuil-inconnu', Object.assign(base, { route: null, say: rwy ? 'Je ne trouve pas la piste ' + rwy + ' sur le plan de ' + ap.icao + '.' : 'Je ne connais pas encore ta piste de départ.' }));
      if (!pos || !isFinite(pos.lat) || roulageMod.distM(pos, { lat: +ap.lat, lon: +ap.lon }) > 6000) {
        return finish('position-manquante', Object.assign(base, { route: null, say: 'Place l’avion au parking de ' + ap.icao + ' et je te montre le chemin jusqu’à la piste ' + rwy + '.' }));
      }
      const r = roulageMod.route(data, pos, thr);
      if (r.ok && opts?.atc?.from === 'atc-lat') r.approx = true;
      return routed(r, Object.assign(base, { guide: opts?.atc ? guide(r, rwy, opts.atc.holding) : null,
        atc: opts?.atc || null, route: r.ok ? r : null, say: roulageMod.sentence(r, rwy) }));
    } catch (e) { return finish('chargement-en-échec', { ok: false, error: String((e && e.message) || e) }); }
  });

  // ---------- synchro BeyondATC : roulage donné par le contrôle ----------
  const batc = new (require('./beyondatc').BeyondAtc)();
  // ATC Les Ailes Tricolores : même lecture, depuis son propre fichier de roulages
  const latAtc = new (require('./beyondatc').BeyondAtc)(require('./beyondatc').LAT_ATC_LOG);
  const batcApply = () => { if (!pilotAccess.allowed || store.settings.batcSync === false) { batc.stop(); latAtc.stop(); } else { batc.start(); latAtc.start(); } };
  batc.on('taxi', (t) => send('batc:taxi', t));
  latAtc.on('taxi', (t) => send('batc:taxi', Object.assign(t, { from: 'atc-lat' })));
  latAtc.on('push', (p) => send('batc:push', p)); // repoussage approuvé par l'ATC LAT : carte de roulage tout de suite
  // Couche de trafic ADS-B réelle, expressément activée sur la carte. La position
  // envoyée est le centre géographique arrondi de la carte, jamais celle exacte du pilote.
  const mapObservation = new (require('./map-observation').MapObservation)({
    getBudget: () => store.mapTrafficBudget, saveBudget: b => { store.mapTrafficBudget=b; saveStore(); }
  });
  handlePilot('map:traffic', (_e, center) => mapObservation.sample(center));
  handlePilot('map:taxi', async (_e, role) => {
    if (store.settings.batcSync === false || !['dep','arr'].includes(role)) return null;
    const P=require('./paliers');
    return role==='dep'?P.readTrackerTaxiDeparture():P.readTrackerTaxiArrival();
  });
  batc.on('push', (p) => send('batc:push', p));
  batc.on('clearance', (c) => send('batc:clearance', c)); // SID donnée par le contrôle
  // (Max ne règle plus le transpondeur : il ne touche plus à l'avion)
  // autobrake conseillé (briefing) : d'après la piste choisie et le METAR d'arrivée envoyés par le tracker
  handlePilot('approche:advice', (_e, x) => require('./approches').autobrakeAdvice(x || {}));
  // Approche conseillée à l'arrivée (ILS / RNAV / VOR), STAR vers la piste et QNH réel
  handlePilot('approche:conseil', async (_e, x) => {
    x = x || {};
    const A = require('./approches');
    let procs = null; try { procs = await sim.procedures(x.icao); } catch (e) { procs = null; }
    const adv = A.advise({ procs, rwy: x.rwy, metar: x.metar, plan: { star: x.star, route_points: x.route_points } });
    return { adv, text: A.phrase(adv, x.say || x.icao), body: A.phrase(adv, '', { body: true }), sim: !!procs };
  });
  // Départ : SID qui part de la piste conseillée, QNH réel
  handlePilot('depart:conseil', async (_e, x) => {
    x = x || {};
    const A = require('./approches');
    let procs = null; try { procs = await sim.procedures(x.icao); } catch (e) { procs = null; }
    const adv = A.adviseDep({ procs, rwy: x.rwy, metar: x.metar, plan: { sid: x.sid, route_points: x.route_points } });
    return { adv, body: A.phraseDep(adv), sim: !!procs };
  });
  handlePilot('atc:departure', () => store.settings.batcSync === false ? null : require('./paliers').readTrackerDeparture());
  handlePilot('batc:status', () => ({ on: store.settings.batcSync !== false, found: batc.exists(), last: batc.last }));

  app.on('will-quit', () => { localVoice.close();voiceProc.stop(); });
  app.on('before-quit', () => {
    saveFlightState(true);
    const blocked=syncUpdateProtection();
    if(store.pendingUpdate){
      store.pendingUpdate=updateGuard.deferred(store.pendingUpdate,blocked);
      saveStore();
    }
  });

  handlePilot('app:init', () => {
    refreshFleet();
    return { version: VERSION, showNews: !!store.lastSeenVersion && store.lastSeenVersion !== VERSION, firstRun: !store.lastSeenVersion, store, reports: listReports(), sim: { connected: sim.connected }, flight: flight ? { id:flight.id, phase: flight.engine.phase, plan: flight.plan, mode: flight.mode, aircraft: flight.aircraft, missionId: flight.missionId, resumed: !!flight.resumed, paused: flightPaused, recoveryReason: flight.recoveryReason || '' } : null };
  });
  ipcMain.handle('update:get', () => { syncUpdateProtection(); return upd; });
  ipcMain.handle('update:check', () => { syncUpdateProtection(); checkUpdateNow(); return upd; });
  ipcMain.handle('update:install', () => {
    const blocked=syncUpdateProtection();
    if(blocked){updSend();return {ok:false,error:blocked};}
    if(upd.state!=='ready'||updInstalling)return {ok:false,error:'La mise à jour n’est pas encore prête.'};
    updInstalling=true;
    setImmediate(() => {
      const nowBlocked=syncUpdateProtection();
      if(nowBlocked){updInstalling=false;updSend();return;}
      try { autoUpdater.quitAndInstall(true, true); }
      catch(e) { updInstalling=false;upd.state='blocked';upd.failed={version:upd.version};upd.error=String((e&&e.message)||e).slice(0,300);updSend(); }
    });
    return {ok:true};
  });
  ipcMain.handle('update:manual', () => {const blocked=syncUpdateProtection();if(blocked){updSend();return {ok:false,error:blocked};}shell.openExternal(upd.direct);return {ok:true};});
  handlePilot('update:failedSeen', () => { upd.failed = null; return true; });
  handlePilot('changelog:get', () => CHANGELOG);
  handlePilot('changelog:seen', () => { store.lastSeenVersion = VERSION; saveStore(); return true; });
  // fond d'écran : un fond intégré, ou la photo choisie par le pilote (copiée dans le dossier du tracker)
  const WALL_EXT = ['jpg', 'jpeg', 'png', 'webp'];
  const wallFile = () => { for (const x of WALL_EXT) { const f = path.join(app.getPath('userData'), 'fond-perso.' + x); if (fs.existsSync(f)) return f; } return null; };
  const wallData = () => { const f = wallFile(); if (!f) return null; const x = path.extname(f).slice(1).replace('jpg', 'jpeg'); return 'data:image/' + x + ';base64,' + fs.readFileSync(f).toString('base64'); };
  handlePilot('wall:get', () => { const w = store.settings.wallpaper || { kind: 'cockpit', veil: 0.88 }; return Object.assign({}, w, { photo: w.kind === 'photo' ? wallData() : null, hasPhoto: !!wallFile() }); });
  handlePilot('wall:set', (_e, w) => {
    const kinds = ['cockpit', 'ciel', 'tricolore', 'nuit', 'uni', 'photo'];
    const cur = store.settings.wallpaper || { kind: 'cockpit', veil: 0.88 };
    const next = { kind: kinds.includes(w && w.kind) ? w.kind : cur.kind, veil: Math.max(0.4, Math.min(0.97, +((w && w.veil) != null ? w.veil : cur.veil) || 0.88)) };
    if (next.kind === 'photo' && !wallFile()) next.kind = cur.kind === 'photo' ? 'cockpit' : cur.kind;
    store.settings.wallpaper = next; saveStore();
    return Object.assign({}, next, { photo: next.kind === 'photo' ? wallData() : null, hasPhoto: !!wallFile() });
  });
  handlePilot('wall:pick', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Choisir une photo pour le fond d’écran', properties: ['openFile'], filters: [{ name: 'Images', extensions: WALL_EXT }] });
    if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true };
    const src = r.filePaths[0], ext = path.extname(src).slice(1).toLowerCase();
    if (!fs.existsSync(src)) return { ok: false, error: 'Image introuvable.' };
    if (!WALL_EXT.includes(ext)) return { ok: false, error: 'Choisis une image JPG, PNG ou WebP.' };
    if (fs.statSync(src).size > 15 * 1024 * 1024) return { ok: false, error: 'Image trop lourde (15 Mo maximum).' };
    for (const x of WALL_EXT) { try { fs.unlinkSync(path.join(app.getPath('userData'), 'fond-perso.' + x)); } catch (e) { /* rien */ } }
    fs.copyFileSync(src, path.join(app.getPath('userData'), 'fond-perso.' + ext));
    store.settings.wallpaper = { kind: 'photo', veil: (store.settings.wallpaper || {}).veil || 0.8 }; saveStore();
    return Object.assign({ ok: true }, store.settings.wallpaper, { photo: wallData(), hasPhoto: true });
  });
  handlePilot('settings:set', (_e, s) => { const df = store.settings.discordFlights; if(s.voiceEngine!==undefined&&!['auto','piper','supertonic'].includes(s.voiceEngine)) delete s.voiceEngine; if(s.localVoice!==undefined&&!['M1','F1'].includes(s.localVoice)) delete s.localVoice; if((s.voiceEngine!==undefined&&s.voiceEngine!==store.settings.voiceEngine)||(s.localVoice!==undefined&&s.localVoice!==store.settings.localVoice)||s.maxVoice===false){localVoice.stop();voiceProc.stop();} store.settings = Object.assign({}, store.settings, s); saveStore(); if(typeof boardSend==='function'&&(store.settings.discordFlights===false||store.settings.liveShare===false||store.settings.chat===false))boardSend(null); if (store.settings.discordFlights !== df) onDayChanged(); discordApply(); trayRefresh(); chatUpdate(); try { batcApply(); } catch (e) { /* pas encore prêt */ } return store.settings; });
  handlePilot('fleet:set', (_e, fleet) => { store.fleet = Array.isArray(fleet) ? fleet : []; saveStore(); return store.fleet; });
  const servicePdf=require('./pilot-service-pdf');
  let serviceManual=null,serviceHangar=null,serviceBook=null;
  const serviceWho=()=>pilotAccess.allowed?pilotAccess.state.matricule:'';
  handlePilot('simbrief:load', async () => {const who=serviceWho(),id=store.settings.simbrief;const p=await fetchOfp(id);if(who&&who===serviceWho()&&id===store.settings.simbrief){serviceManual={who,id,plan:servicePdf.pruneOFP(p),full:p};}return p;});
  // vol de démonstration : réservé à la direction (admin du tracker), vérifié auprès du serveur
  const adminNow = async () => { try { chatProfile(); await chat.session(); return !!(chat.me && chat.me.admin); } catch (e) { return false; } };
  handlePilot('app:isAdmin', () => adminNow());
  handlePilot('demo:plan', async () => ((await adminNow()) ? demoPlan() : null));

  handlePilot('flight:start', async (_e, o) => {
    if(updInstalling)return {ok:false,error:'Mise à jour en cours. Relance le Tracker avant de commencer un vol.'};
    if (o && o.mode === 'demo' && !(await adminNow())) return { ok: false, error: 'Le vol de démonstration est réservé à la direction.' };
    if (recoveryBlocked) return {ok:false,error:'Une sauvegarde d’un autre pilote est conservée. Impossible de la remplacer.'};
    if (flight||flightStarting||assignmentCancelBusy) return {ok:false,error:'Un vol est déjà actif ou sauvegardé. Termine-le ou annule-le explicitement avant un nouveau départ.'};
    o = o || {};
    let plan = o.plan || null;
    if(plan?.latDispatch){
      const exact=currentFallback(),accepted=fallbackAccepted;
      if(!accepted||exact?.who!==accepted.who||!fallback.same(exact.f,accepted.f)||JSON.stringify(plan)!==JSON.stringify(accepted.plan))return {ok:false,error:'Dossier LAT Dispatch expiré ou vol modifié. Regénère le dossier de secours.'};
      plan=accepted.plan;
    }
    const free=o.mode==='sim'&&o.freeFlight===true;
    if(free){
      const who=pilotAccess.state.matricule;
      if(store.genFlight&&!store.genFlight.doneAt)return {ok:false,error:'Une sélection est encore active. Annule-la avant le vol libre.'};
      flightStarting=true;
      try{chatProfile();const q=await opWithin(()=>assignmentPortal.request(chat,'portal',{}),null);
        const permitted=serviceRotation.freeAllowed(serviceAssignments.read(q,Date.now()),plan,Date.now());
        if(!opStill(who)||!permitted.ok)return {ok:false,error:permitted.why||'Compte modifié.'};
      }finally{flightStarting=false;}
    }
    const reg=o.mode==='demo'||free?'':hangarCompletion.candidate(plan,o.aircraft,store.genFlight);
    const matricule=pilotAccess?.state?.matricule||'';
    if(reg&&hangarCompletion.waiting(store,reg,matricule)){flushHangar();return {ok:false,error:'Mise à jour du hangar du vol précédent en cours. Réessaie dans quelques instants.'};}
    let proof=null, expected=!!(reg&&store.genFlight?.reg===reg&&store.genFlight?.from===plan?.origin?.icao&&store.genFlight?.to===plan?.destination?.icao&&!store.genFlight?.doneAt);
    flightStarting=true;
    try {
      if(reg){chatProfile();const p=await Promise.race([chat.hangarCompletionProof(reg),new Promise(resolve=>setTimeout(()=>resolve(null),4000))]);
        if(hangarCompletion.proofOK(p,reg,plan?.origin?.icao,Date.now())){proof=p;expected=true;}
        else if(p?.ok && p.kind==='vol')expected=true;
      }
      if(!pilotAccess.allowed||pilotAccess.state.matricule!==matricule||flight||updInstalling)return {ok:false,error:'Compte, vol ou mise à jour modifié pendant la préparation.'};
    } finally { flightStarting=false; }
    stopFlight();
    flight = {
      id:recovery.id(), mode: o.mode, plan, aircraft: o.aircraft || '', log: [], missionId: o.missionId || null,
      pilot:store.settings.pilot, pilotMatricule:pilotAccess?.state?.matricule || '', rotationBasis:o.mode==='sim'&&expected?rotation.capture(allReports(),matricule,reg,plan?.origin?.icao):null, rotationBlockOffAt:null, offset:0, plannedKey:free?null:store.genFlight?.key || null, companyReg:expected?reg:'', officialAssignment:!free&&store.genPilotMatricule===matricule?store.genFlight?.officialAssignment||null:null, hangarProof:proof, hangarExpected:expected,
      engine: new FlightEngine({ plan, hardLanding: store.settings.hard1, veryHardLanding: store.settings.hard2 })
    };
    gateGeneration.current++;
    if(o.mode==='sim'&&proof)void chat.parkingGateInvalidate(reg,proof);
    if (o.mode !== 'demo') { saveFlightState(true); try { airportsPrefetch(plan); } catch (e) { /* rien */ } }
    if (o.mode === 'demo') {
      const demo = new DemoFlight({ hardLanding: !!o.demoHard });
      const speed = Math.max(1, Math.min(60, o.speed || 20));
      flight.title = 'Vol de démonstration';
      flight.timer = setInterval(() => {
        for (let i = 0; i < Math.ceil(speed / 10); i++) {
          if (!flight || demo.done) break;
          handleTelemetry(demo.step());
        }
        if (demo.done && flight) { clearInterval(flight.timer); flight.timer = null; }
      }, 100);
    }
    updSend();return { ok: true, flightId:flight.id };
  });
  handlePilot('flight:stop', (_e,request) => cancellation.stopExplicit({getFlight:()=>flight,owner:()=>pilotAccess.state.matricule,
    file:cancelFile(),request,finish:finishFlight,stop:stopFlight,flush:()=>cancelOutbox.flush()}));

  handlePilot('feedback:save', (_e, f) => {
    const item = Object.assign({ date: new Date().toISOString(), version: VERSION, pilot: store.settings.pilot }, f);
    store.feedback.unshift(item);
    store.feedback = store.feedback.slice(0, 100);
    saveStore();
    return store.feedback;
  });
  handlePilot('reports:list', () => listReports());
  handlePilot('logbook:data', () => personalLogbook());
  handlePilot('ach:get', () => {
    const list=personalAchievements(),who=achWho();
    store.achSeenByPilot||={};
    if(who&&!store.achSeenByPilot[who]){store.achSeenByPilot[who]=list.filter(a=>a.done).map(a=>a.id);saveStore();}
    onAchievementChanged(list);
    return list;
  });
  // ---------- Universal Announcer ----------
  const uaState = { dir: null, auto: false, running: false };
  async function uaRefresh() {
    const manual = store.settings.uaDir && fs.existsSync(store.settings.uaDir) ? store.settings.uaDir : null;
    const auto = manual ? null : ua.findAnnouncements();
    const running = await ua.isRunning();
    const next = { dir: manual || auto, auto: !!auto, running };
    const changed = JSON.stringify(next) !== JSON.stringify(uaState);
    Object.assign(uaState, next);
    if (changed) send('ua:status', uaState);
    return uaState;
  }
  uaRefresh(); setInterval(uaRefresh, 30000);
  handlePilot('ua:get', () => uaRefresh());
  handlePilot('ua:pick', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Choisir le dossier « Announcements » d’Universal Announcer', properties: ['openDirectory'] });
    if (r.canceled || !r.filePaths[0]) return uaRefresh();
    store.settings.uaDir = r.filePaths[0]; saveStore(); return uaRefresh();
  });
  handlePilot('ua:reset', () => { store.settings.uaDir = ''; saveStore(); return uaRefresh(); });
  handlePilot('ua:file', (_e, key, aircraft) => (uaState.dir ? ua.fileFor(uaState.dir, ua.MAP[String(key || '')], aircraft) : null));
  handlePilot('ua:files', (_e, aircraft) => {
    const out = {};
    for (const [key, name] of Object.entries(ua.MAP)) {
      const f = uaState.dir ? ua.fileFor(uaState.dir, name, aircraft) : null;
      out[key] = { ua: name, file: f, name: f ? path.basename(f) : '', folder: f ? path.basename(path.dirname(f)) : '' };
    }
    return out;
  });
  handlePilot('ua:open', () => (uaState.dir ? shell.openPath(uaState.dir) : ''));

  // ---------- livrées de la compagnie ----------
  const liv = new Liveries({
    bundled: (() => { try { return require('./data/livrees.json').livrees || []; } catch (e) { return []; } })(),
    tmpDir: path.join(dataDir(), 'telechargements'),
    getCommunity: () => (store.settings.community && fs.existsSync(store.settings.community) ? store.settings.community : null),
    fetch: (u, o) => require('electron').net.fetch(u, o),
    perso: new (require('./livperso').Perso)(dataDir(), require('./liveries')),
    shared: () => (store.settings.chat === false ? { ok: false } : (chatProfile(), chat.sharedLiveries()))
  });
  // direction : partager une livrée perso avec tous les pilotes (envoi sur le serveur de la compagnie)
  handlePilot('livrees:share', async (_e, id) => {
    id = String(id || '');
    try {
      chatProfile();
      const b = liv.perso.bundle(id);
      const sid = 'partage-' + require('./livperso').slug(b.entry.folder).slice(0, 50);
      const version = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
      liv.setJob(id, { state: 'upload', percent: 0, total: b.zip.length });
      const r = await chat.shareLivery({ id: sid, name: b.entry.name, type: b.entry.type, creator: b.entry.creator, folder: b.entry.folder, version }, b.zip, b.image,
        (pc) => liv.setJob(id, { state: 'upload', percent: pc, total: b.zip.length }));
      liv.setJob(id, r.ok ? { state: 'shared', percent: 100 } : { state: 'error', error: r.error });
      liv.sharedAt = 0;
      return Object.assign(r, { sharedId: sid });
    } catch (err) {
      const msg = String((err && err.message) || err);
      liv.setJob(id, { state: 'error', error: msg });
      return { ok: false, error: msg };
    }
  });
  handlePilot('livrees:unshare', async (_e, sid) => { chatProfile(); const r = await chat.unshareLivery(String(sid || '')); liv.sharedAt = 0; return r; });
  liv.on('job', (j) => send('livrees:job', j));
  // livrée perso depuis le PC : un .zip ou un dossier, installée tout de suite dans Community
  handlePilot('livrees:addPerso', async (_e, kind) => {
    const r = await dialog.showOpenDialog(win, kind === 'folder'
      ? { title: 'Choisir le dossier de la livrée', properties: ['openDirectory'] }
      : { title: 'Choisir le fichier .zip de la livrée', properties: ['openFile'], filters: [{ name: 'Livrée (.zip)', extensions: ['zip'] }] });
    if (r.canceled || !r.filePaths[0]) return { ok: false, canceled: true };
    try {
      const e = liv.perso.add(r.filePaths[0]);
      if (liv.community()) await liv.installPerso(Object.assign({ perso: true }, e));
      return { ok: true, id: e.id, name: e.name, type: e.type, installed: !!liv.community() };
    } catch (err) { return { ok: false, error: String((err && err.message) || err) }; }
  });
  handlePilot('livrees:persoType', (_e, id, type) => liv.perso.setType(String(id || ''), String(type || '')));
  handlePilot('livrees:forgetPerso', (_e, id) => { id = String(id || ''); try { liv.remove(id, liv.perso.list()); } catch (err) { /* pas installée par le tracker */ } return liv.perso.forget(id); });
  // livrées que le pilote ne veut plus voir (supprimées de sa liste) : le tracker les cache, on peut les réafficher
  const hiddenLiv = () => (store.settings.hiddenLiveries = Array.isArray(store.settings.hiddenLiveries) ? store.settings.hiddenLiveries : []);
  handlePilot('livrees:list', async (_e, force) => {
    const r = await liv.list(!!force);
    // supprimées définitivement : elles ne reviennent plus du tout dans la liste
    const gone = Array.isArray(store.settings.deletedLiveries) ? store.settings.deletedLiveries : [];
    // (elles restent connues du tracker, sans être affichées : une livrée par défaut définit aussi l'avion de la flotte)
    const h = hiddenLiv();
    r.livrees.forEach((l) => { l.deleted = gone.includes(l.id); l.hidden = l.deleted || h.includes(l.id); });
    r.hiddenCount = r.livrees.filter((l) => l.hidden && !l.deleted).length;
    return r;
  });
  // « Supprimer » : désinstalle de MSFS (si le tracker l'a installée) et retire la livrée de la liste
  // statut de direction, vérifié auprès du serveur de la compagnie
  const isAdmin = async () => { try { chatProfile(); await chat.session(); return !!(chat.me && chat.me.admin); } catch (e) { return false; } };
  handlePilot('livrees:delete', async (_e, id, definitive) => {
    if (!(await isAdmin())) return { ok: false, error: 'Réservé à la direction.' };
    id = String(id || '');
    const cat = await liv.catalogue(false);
    const l = cat.find((x) => x.id === id);
    if (!l) return { ok: false, error: 'Livrée introuvable.' };
    let uninstalled = false, manual = false;
    const com = liv.community();
    const dir = com && l.folder ? path.join(com, l.folder) : null;
    if (dir && fs.existsSync(dir)) {
      let mark = null;
      try { mark = JSON.parse(fs.readFileSync(path.join(dir, require('./liveries').MARK), 'utf8')); } catch (e) { /* pas de marque */ }
      if (!mark) manual = true;                                  // installée à la main : on ne touche pas à ses fichiers
      else if (!mark.id || mark.id === id) uninstalled = liv.remove(id, cat);
      // sinon le dossier contient une AUTRE livrée (ex. A320 Oiseau / Ruban, même dossier) : on n'y touche pas
    }
    if (l.perso) liv.perso.forget(id);
    else if (definitive) {
      const g = store.settings.deletedLiveries = Array.isArray(store.settings.deletedLiveries) ? store.settings.deletedLiveries : [];
      if (!g.includes(id)) g.push(id);
      store.settings.hiddenLiveries = hiddenLiv().filter((x) => x !== id);
      saveStore();
    } else { const h = hiddenLiv(); if (!h.includes(id)) h.push(id); saveStore(); }
    return { ok: true, uninstalled, manual, definitive: !!definitive || !!l.perso };
  });
  // l'admin peut remettre une livrée supprimée définitivement (une par une)
  handlePilot('livrees:restore', async (_e, id) => {
    if (!(await isAdmin())) return false;
    id = String(id || '');
    store.settings.deletedLiveries = (store.settings.deletedLiveries || []).filter((x) => x !== id);
    store.settings.hiddenLiveries = hiddenLiv().filter((x) => x !== id);
    saveStore(); return true;
  });
  handlePilot('livrees:unhideAll', async () => {
    if (!(await isAdmin())) return false;
    store.settings.hiddenLiveries = []; saveStore(); return true;
  });
  handlePilot('livrees:install', (_e, id) => { liv.install(String(id || '')); return true; });
  handlePilot('livrees:remove', async (_e, id) => liv.remove(String(id || ''), await liv.catalogue(false)));
  handlePilot('livrees:pickCommunity', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Choisir le dossier Community de MSFS 2024', properties: ['openDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    store.settings.community = r.filePaths[0]; saveStore();
    return liv.list(false);
  });
  handlePilot('livrees:resetCommunity', () => { store.settings.community = ''; saveStore(); return liv.list(false); });
  handlePilot('livrees:openCommunity', () => { const c = liv.community(); return c ? shell.openPath(c) : ''; });

  handlePilot('folder:open', (_e, which) => {
    const dir = which === 'rapports' ? reportsDir() : dataDir();
    fs.mkdirSync(dir, { recursive: true });
    return shell.openPath(dir);
  });

  // ---------- lancer Microsoft Flight Simulator 2024 (Steam ou Microsoft Store / Xbox) ----------
  const msfsLauncher=require('./sim-launch').create({shell,sim});
  handlePilot('sim:launch',()=>msfsLauncher.launch(store.settings.simLaunch));
  let serviceLaunchBusy=false,preflightBusy=false;
  function preparedServiceContext(){
    const who=serviceWho(),selected=store.genFlight,id=store.settings.simbrief;
    const still=()=>!!who&&serviceWho()===who&&store.genPilotMatricule===who&&store.genFlight===selected&&!selected?.doneAt&&store.settings.simbrief===id&&!flight&&!flightStarting&&!recoveryBlocked;
    return {who,selected,id,still};
  }
  const serviceLaunchDenied=()=>({ok:false,error:'Le secteur, sa réservation ou le dossier SimBrief n’est plus confirmé. Actualise Ma journée.'});
  async function verifyPreparedService({who,selected,id,still}){
    if(!still()||!selected||!id)return null;
    const dispatch=require('./service-dispatch');
    // Re-read the aircraft reservation; nothing is reserved, shifted or started.
    chatProfile();const [r,h]=await Promise.all([opWithin(()=>chat.aircraftList(),null),opWithin(()=>chat.hangarGet(),null)]);
    if(!still()||!r||!h)return null;
    const book=servicePdf.cacheBookings(r,Date.now()),hg=servicePdf.cacheHangar(h,Date.now());
    const input=()=>({now:Date.now(),access:{status:'active',matricule:who},ownConfirmed:true,flight:selected,day:store.genDay,reports:allReports(),inFlight:false,program:serviceProgramView(Date.now()),hg,book});
    const c=dispatch.candidate(input());
    if(!c?.booked||!dispatch.matchesExpected(c,selected))return null;
    const p=await dispatch.lookupExisting(c,id,fetchOfp,Date.now(),allReports());
    if(!still()||!p||!dispatch.same(c,dispatch.candidate(input()))||!dispatch.reusablePlan(p,c,Date.now(),allReports()))return null;
    return c;
  }
  handlePilot('sim:launchService',async ()=>{
    const ctx=preparedServiceContext();
    if(!ctx.still()||!ctx.selected||!ctx.id||serviceLaunchBusy)return serviceLaunchDenied();
    if(sim.connected)return {ok:false,already:true};
    serviceLaunchBusy=true;
    try{if(!await verifyPreparedService(ctx))return serviceLaunchDenied();
      return msfsLauncher.launch(store.settings.simLaunch,ctx.still);
    }catch(_){return serviceLaunchDenied();}finally{serviceLaunchBusy=false;}
  });
  // Read-only, exact prepared aircraft and installed-paint inspection.
  handlePilot('sim:servicePreflight',async ()=>{
    const ctx=preparedServiceContext();
    if(!ctx.still()||!ctx.selected||!ctx.id||preflightBusy)return serviceLaunchDenied();
    preflightBusy=true;
    try{
      const c=await verifyPreparedService(ctx);if(!c||!ctx.still())return serviceLaunchDenied();
      const catalogue=await opWithin(()=>liv.catalogue(false),[]);
      if(!ctx.still())return serviceLaunchDenied();
      const community=liv.community(),base=scenes.packagesRoot();
      const officialRoots=base?['Official','Official2020','Official2024'].map(x=>path.join(base,x)).filter(x=>fs.existsSync(x)):[];
      const result=await opWithin(()=>require('./service-preflight').inspect({community,officialRoots,catalogue,flight:c,budget:7500}),{aircraft:{status:'unknown',detail:'Lecture locale non terminée.'},livery:{status:'unknown',detail:'Lecture locale non terminée.'},complete:false});
      return ctx.still()?{ok:true,...result}:serviceLaunchDenied();
    }catch(_){return serviceLaunchDenied();}finally{preflightBusy=false;}
  });

  sim.on('status', (s) => send('sim:status', s));
  sim.on('status', (st) => { if (st && st.connected === false) cancelFlight('simulateur fermé'); });
  sim.on('insim', (v) => { if (v === false) cancelFlight('retour au menu de MSFS'); });
  // MSFS fermé : REX Atmos fermé aussi (réglage), une fois que MSFS n'est vraiment plus lancé
  let simWasUp = false;
  sim.on('status', (st) => {
    if (st && st.connected) { simWasUp = true; return; }
    if (!simWasUp || store.settings.closeRex === false) return;
    simWasUp = false;
    setTimeout(() => require('./rex').closeRexIfSimGone().then((r) => { if (r.done) jlog('simu', 'MSFS fermé : REX Atmos fermé (' + r.names.join(', ') + ')'); }).catch(() => {}), 8000); // MSFS met quelques secondes à se fermer
  });
  sim.on('log', (m) => console.warn(m));
  // photo de l'état de l'avion toutes les 30 s pendant un vol (journal de bugs)
  setInterval(() => {
    try {
      if (!flight || flight.mode === 'demo') return;
      const t = sim.lastData, f = sim.fenix(), g = sim.gsx(), r = (n) => (Number.isFinite(n) ? Math.round(n) : n);
      jlog('état', JSON.stringify({ phase: PHASES[flight.engine.phase], pause: flightPaused, auMenu: sim.inSim === false, simu: sim.connected,
        avion: t ? { alt: r(t.alt), agl: r(t.agl), ias: r(t.ias), gs: r(t.gs), vs: r(t.vs), sol: t.onGround, moteurs: t.engOn } : null,
        fenix: f ? { volets: f.flaps, train: f.gearDown, spoilers: f.spoilersArmed, phares: f.landingLights, nez: f.nose, turnoff: f.turnoff, strobe: f.strobe, beacon: f.beacon, apuMaster: f.apuMaster, apuDispo: f.apuAvail, fcuAlt: r(f.fcuAlt), ap: f.ap } : null,
        gsx: g ? { emb: g.boarding, plein: g.refuel, bagages: g.cargoPct, depart: g.departure, push: g.pushStatus } : null,
        tod: flight.engine.todInfo || null }));
    } catch (e) { /* rien */ }
  }, 30000);
  // export du journal de bugs : un fichier texte à envoyer
  listenPilot('journal:add', (_e, kind, text) => jlog(String(kind || 'écran').slice(0, 20), text));
  handlePilot('journal:recent', () => ({ text: getJournal().recent() }));
  handlePilot('journal:export', async () => {
    try {
      const st = store.settings || {};
      const head = 'Simulateur ' + (sim.connected ? 'connecté' : 'non connecté') + ' · vol ' + (flight ? (flight.mode || '') + ' ' + ((flight.plan && flight.plan.origin && flight.plan.origin.icao) || '') + '→' + ((flight.plan && flight.plan.destination && flight.plan.destination.icao) || '') : 'aucun') +
        ' · aide au pilotage ' + (st.autoApproach === true ? 'oui' : 'non') + ' · Max au FCU ' + (st.autoFcu === true ? 'oui' : 'non') + ' · voix ' + (st.maxVoice ? 'oui' : 'non') + ' · BeyondATC ' + (st.batcSync !== false ? 'oui' : 'non');
      const text = getJournal().export(head);
      const def = path.join(app.getPath('desktop'), 'journal-tracker-' + new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-') + '.txt');
      const r = await dialog.showSaveDialog(win, { title: 'Enregistrer le journal de bugs', defaultPath: def, filters: [{ name: 'Texte', extensions: ['txt'] }] });
      if (r.canceled || !r.filePath) return { ok: false };
      fs.writeFileSync(r.filePath, text);
      shell.showItemInFolder(r.filePath);
      return { ok: true, file: r.filePath };
    } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
  });
  sim.on('data', (t) => { if (!pilotAccess.allowed || (flight && flight.mode === 'demo')) return; handleTelemetry(t); });

  listenPilot('tray:status', (_e, st) => { trayState = Object.assign({}, trayState, st || {}); trayRefresh(); discordUpdate(); chatUpdate(); });
  sim.on('status', () => trayRefresh());
  let running = false, startedOnce = false;
  pilotAccess.on('change', state => {
    const who=serviceWho();
    if(servicePreview&&servicePreview.who!==who)servicePreview=null;
    if(serviceFlightDossier&&serviceFlightDossier.who!==who)serviceFlightDossier=null;
    detachedDossier.revalidate();
    if (accessWindow && !accessWindow.isDestroyed()) accessWindow.webContents.send('tracker-access:changed', state);
    if (pilotAccess.allowed === running) return;
    running = pilotAccess.allowed;
    if (running) {
      restoreFlightState();
      flushHangar();
      flushAchievements();
      void cancelOutbox.flush();
      createWindow(!startedOnce && process.argv.includes('--cache') && !accessWindow);
      startedOnce = true;
      accessWindow?.close();
      if (!tray) createTray();
      startCommunity();
      genShown=null;daySent='';regenShown(true);
      batcApply();
      discordApply();
      sim.start();
      return;
    }

    genRefreshEpoch++;genShown=null;daySent='';
    showPilotAccess();
    stopFlight(true);
    sim.stop();
    batcApply();
    discordStop();
    voiceProc.stop();
    if (tray) { tray.destroy(); tray = null; }
    for (const window of BrowserWindow.getAllWindows()) if (window !== accessWindow) window.destroy();
  });
  showPilotAccess();
  setupUpdater();
  chatInit();
  pilotAccess.start();
  careerData.refresh('chat.json').then(chatInit).catch(() => {});
});

app.on('window-all-closed', () => { sim.stop(); discordStop(); app.quit(); });


