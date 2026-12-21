'use strict';
// Indicateurs purement locaux calculés sur la flotte et les vols déjà enregistrés
// par le serveur. Aucun compteur persistant, aucune mutation, aucune commande
// de maintenance : ce module ne mesure pas l'état réel d'un composant.
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.HangarWear = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const regOf = r => typeof r === 'string' && /^[A-Z0-9-]{3,10}$/i.test(r.trim()) ? r.trim().toUpperCase() : null;
  const count = v => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : null;
  const date = v => typeof v === 'string' && Number.isFinite(Date.parse(v)) ? Date.parse(v) : null;
  const idOf = v => {
    if (typeof v === 'number' && (!Number.isSafeInteger(v) || v <= 0)) return null;
    const s = String(v ?? '');
    return /^[1-9][0-9]{0,18}$/.test(s) ? s : null;
  };
  const landingRate = r => typeof r === 'number' && Number.isFinite(r) && Math.abs(r) > 0 && Math.abs(r) <= 10000 ? Math.abs(r) : null;
  const compare = (a,b) => a.at-b.at || (a.id.length-b.id.length || a.id.localeCompare(b.id));
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  // "Grande visite" is the specific recorded major-service event; ordinary
  // post-flight visits and administrative maintenance closure are NOT evidence
  // that specific brakes, tyres or engines have been replaced.
  const isMajor = l => l.kind === 'maintenance' && /^Grande visite\b/i.test(l.note);
  function analyse(aircraft, history) {
    const reg = regOf(aircraft?.reg);
    if (!reg) return null;
    const totalMinutes = count(aircraft.minutes), totalCycles = count(aircraft.cycles);
    const rawSince = count(aircraft.since_check);
    const sinceMinutes = rawSince !== null && totalMinutes !== null && rawSince <= totalMinutes ? rawSince : null;
    const byId = new Map(), conflicts = new Set();
    for (const l of Array.isArray(history) ? history : []) {
      if (!l || regOf(l.reg) !== reg || !['vol','maintenance'].includes(l.kind)) continue;
      const id = idOf(l.id), at = date(l.at);
      if (!id || at === null) continue;
      const m = count(l.minutes);
      if (l.kind === 'vol' && (m === null || m > 1440)) continue;
      const record = {id, at, kind:l.kind, minutes:m, rate:landingRate(l.rate), note:String(l.note || '')};
      if (byId.has(id) && JSON.stringify(byId.get(id)) !== JSON.stringify(record)) conflicts.add(id);
      else byId.set(id, record);
    }
    const rows = [...byId.values()].filter(r=>!conflicts.has(r.id)).sort(compare);
    const major = rows.filter(isMajor).at(-1) || null;
    const fromStart = !major && totalMinutes !== null && sinceMinutes === totalMinutes;
    // Without a visible baseline, do not misrepresent older cycles as being
    // since the most recent check. Still surface confirmed lifetime cycles.
    const scope = major ? 'visit' : fromStart ? 'lifetime' : 'unknown';
    const flights = rows.filter(r=>r.kind === 'vol' && (!major || compare(r,major)>0));
    const sumMinutes = flights.reduce((n,r)=>n+r.minutes,0);
    const plausible = totalCycles !== null && flights.length <= totalCycles && totalMinutes !== null && sumMinutes <= totalMinutes &&
      (scope !== 'visit' || sinceMinutes !== null && sumMinutes <= sinceMinutes);
    const periodComplete = plausible && !conflicts.size && scope !== 'unknown' &&
      (scope === 'lifetime' ? flights.length === totalCycles && sumMinutes === totalMinutes : sumMinutes === sinceMinutes);
    // Exact lifetime counter from the shared hangar, where no recorded major
    // visit happened. If a major visit is visible but history differs from
    // its server counter, avoid deriving a supposedly exact cycle count.
    const cycles = scope === 'lifetime' ? totalCycles : scope === 'visit' && plausible ? flights.length : null;
    const cyclesComplete = cycles !== null && (scope === 'lifetime' || periodComplete);
    const knownRate = plausible && scope !== 'unknown' ? flights.filter(r=>r.rate !== null) : [];
    const hard = knownRate.filter(r=>r.rate>600).length;
    return { reg, sinceMinutes, totalMinutes, totalCycles, cycles, cyclesComplete, scope,
      majorAt:major?.at ?? null, loggedFlights:plausible ? flights.length : null,
      analysedRates:knownRate.length, hard, ratesComplete:periodComplete && knownRate.length===flights.length,
      conflicts:conflicts.size, periodComplete };
  }
  function loadBand(value, thresholds, complete) {
    if (value === null) return {text:'Non évaluée',kind:'unknown'};
    const [moderate,high] = thresholds;
    if (value >= high) return {text:complete?'Soutenue':'Au moins soutenue',kind:'high'};
    if (value >= moderate) return {text:complete?'Modérée':'Au moins modérée',kind:'mid'};
    return complete ? {text:'Faible',kind:'low'} : {text:'Non évaluée · données partielles',kind:'unknown'};
  }
  const hours = m => m === null ? '—' : Math.floor(m/60)+' h '+String(m%60).padStart(2,'0');
  function render(aircraft, history, opts={}) {
    const x=analyse(aircraft,history);
    if (!x) return '';
    const e=loadBand(x.sinceMinutes,[50*60,100*60],true);
    const b=loadBand(x.cycles,[30,60],x.cyclesComplete);
    const tyre = x.hard>0 ? {text:'Contrôle conseillé',kind:'high'} :
      x.ratesComplete ? b : b.kind === 'high' || b.kind==='mid' ? {text:'Utilisation '+b.text.toLowerCase(),kind:b.kind} :
      {text:'Non évaluée · taux incomplets',kind:'unknown'};
    const scope = x.scope === 'visit' ? 'Depuis la grande visite enregistrée' : x.scope === 'lifetime' ? 'Depuis l’entrée dans la flotte' : 'Historique de la dernière grande visite non disponible';
    const cycle = x.cycles === null ? 'Cycles depuis visite indisponibles' : (x.cyclesComplete?'':'Au moins ')+x.cycles+' cycle'+(x.cycles===1?'':'s');
    const card = (name,band,sub) => '<div class="hg-wear-cell"><div class="k">'+esc(name)+'</div><b class="'+band.kind+'">'+esc(band.text)+'</b><span>'+esc(sub)+'</span></div>';
    return '<section class="hg-wear" aria-label="Usure virtuelle estimée">'+
      '<div class="row between"><h3>Usure virtuelle estimée</h3><span class="hg-wear-tag">Simulation · lecture seule</span></div>'+
      (opts.stale?'<p class="hg-wear-hint">Données de flotte non actualisées : dernière estimation reçue.</p>':'')+
      '<p class="muted small">'+esc(scope)+'. Ces indicateurs d’utilisation ne proviennent pas de capteurs.</p>'+
      '<div class="hg-wear-grid">'+card('Moteurs',e,hours(x.sinceMinutes)+' depuis la grande visite')+
      card('Freins',b,cycle+' · pression/température non mesurées')+
      card('Pneus',tyre,x.analysedRates?x.hard+' atterrissage(s) > 600 ft/min sur '+x.analysedRates+' taux disponibles':cycle+' · taux non disponibles')+'</div>'+
      '<p class="muted small">Flotte : '+esc(hours(x.totalMinutes))+' au total · '+esc(x.totalCycles===null?'cycles inconnus':x.totalCycles+' cycles')+
        (x.periodComplete?' · historique concordant':' · historique partiel, certains événements peuvent manquer')+'.</p>'+
      '<p class="hg-wear-hint">'+(opts.admin?'Direction : aide indicative pour organiser les contrôles virtuels. Aucun état de flotte ni ordre de maintenance n’est modifié.':'Pilote : suis toujours l’état officiel et les disponibilités affichées par le hangar. Ces estimations ne bloquent pas un avion.')+'</p>'+
      '<details><summary>Comment est estimée l’usure ?</summary><p class="muted small">Moteurs : heures enregistrées depuis la grande visite (bandes 50/100 h). Freins : cycles enregistrés (bandes 30/60 cycles). Pneus : cycles et signalement d’un atterrissage dur documenté (&gt; 600 ft/min). Les seuils de charge sont des conventions de jeu, pas des limites techniques. Une visite ordinaire ne prouve aucun remplacement ; aucun pourcentage de composant ni mesure réelle n’est calculé.</p></details></section>';
  }
  return {analyse,render,loadBand};
});
