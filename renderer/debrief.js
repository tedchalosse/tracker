'use strict';
(function (root) {
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const n = (v, suffix = '') => Number.isFinite(v) ? Math.round(v) + suffix : 'Non mesuré';
  const status = (v, yes, no) => v === true ? yes : v === false ? no : 'Non mesuré';
  const pair = (key, value) => `<div><span>${esc(key)}</span><strong>${esc(value)}</strong></div>`;
  function observed(seconds,covered){
    return Number.isFinite(seconds)&&Number.isFinite(covered)&&covered>0?`${Math.round(seconds)} s / ${Math.round(covered)} s mesurées`:'Non mesuré';
  }
  function render(report) {
    const d = report?.debrief;
    if (!d || ![1,2].includes(d.version)) return '<section class="debrief"><h3>Débriefing intelligent</h3><p class="muted small">Mesures d’approche non enregistrées pour cet ancien rapport.</p></section>';
    const gateList = Array.isArray(d.gates) ? d.gates : [];
    const gates = [1000, 500].map(height => {
      const s = gateList.find(x => x?.height === height)?.sample;
      if (!s) return `<div class="debrief-card"><h4>${height} ft AGL</h4><p class="muted small">Passage non mesuré</p></div>`;
      return `<div class="debrief-card"><h4>${height} ft AGL</h4>${pair('Hauteur mesurée',n(s.agl,' ft'))}${pair('Vitesse indiquée',n(s.ias,' kt'))}${pair('Vitesse verticale',n(s.vs,' ft/min'))}${pair('Commande train',status(s.gear,'Sortie','Rentrée'))}${pair('Sélecteur volets',n(s.flaps))}${s.destinationNearby !== true ? '<p class="muted small">Proximité de la destination non confirmée.</p>' : ''}</div>`;
    }).join('');
    const landing = d.landing || {};
    const src = {'sim-touchdown':'Variable de toucher MSFS', 'last-airborne':'Dernière mesure en vol (estimation)', 'unknown':'Source non vérifiée'}[landing.source] || 'Non mesuré';
    const f=d.final, point=landing.point;
    const final=f?`<div class="debrief-card"><h4>Suivi de la finale sous 1 000 ft AGL</h4>${pair('Fenêtres échantillonnées',n(f.seconds,' s'))}${pair('IAS min – max',Number.isFinite(f.minIas)&&Number.isFinite(f.maxIas)?n(f.minIas)+' – '+n(f.maxIas,' kt')+' ('+n(f.speedSeconds,' s')+')':'Non mesuré')}${pair('Descente maximale',Number.isFinite(f.maxSink)?n(f.maxSink,' ft/min')+' ('+n(f.verticalSeconds,' s')+')':'Non mesuré')}${pair('Descente > 1 000 ft/min',observed(f.highSinkSeconds,f.verticalSeconds))}${pair('Commande train rentrée',observed(f.gearUpSeconds,f.gearSeconds))}${pair('Volets à 0 (sélecteur)',observed(f.flapsZeroSeconds,f.flapSeconds))}${pair('Couverture',f.coverage==='repères-mesurés'?'Repères AGL observés':'Partielle')}${pair('Interruptions détectées',n(f.gaps))}</div>`:'<div class="debrief-card"><h4>Suivi continu de finale</h4><p class="muted small">Fenêtres continues non mesurées.</p></div>';
    const touch=point?.source==='ourairports-bracket'&&Number.isFinite(point.fromM)&&Number.isFinite(point.toM)?pair('Zone de toucher estimée',point.runway+' · '+n(point.fromM)+' à '+n(point.toM,' m depuis le seuil'))+'<p class="muted small">Intervalle entre les deux trames MSFS, projeté sur la géométrie publique OurAirports. Pas un point de roues exact ni une vérification du seuil de la scène.</p>':pair('Position du toucher','Non mesurée (axe ou trames non vérifiés)');
    const tips = Array.isArray(d.tips) ? d.tips.filter(x => typeof x === 'string').slice(0,8).map(x => `<li>${esc(x)}</li>`).join('') : '';
    return `<section class="debrief"><h3>Débriefing intelligent</h3><p class="muted small">Finale : repères AGL (hauteur au-dessus du terrain), mesures de simulation. Ces indicateurs partiels ne certifient pas une approche stabilisée.</p><div class="debrief-grid">${gates}</div>${d.version===2?final:''}<div class="debrief-card"><h4>Toucher des roues</h4>${pair('Taux mesuré',n(landing.rate,' ft/min'))}${pair('Source',src)}${pair('IAS avant toucher',n(landing.ias,' kt'))}${pair('Vitesse sol avant toucher',n(landing.gs,' kt'))}${d.version===2?touch:''}${pair('Rebonds détectés',n(d.bounceCount))}</div>${tips ? `<h4>À revoir pour ton prochain vol</h4><ul class="debrief-tips">${tips}</ul>` : ''}<p class="muted small">Vitesse cible, hauteur au seuil, configuration réelle des surfaces, guidage LOC/GS et charge verticale : non vérifiés.</p></section>`;
  }
  if (typeof module !== 'undefined') module.exports = {render};
  else root.DebriefView = {render};
})(typeof window !== 'undefined' ? window : globalThis);
