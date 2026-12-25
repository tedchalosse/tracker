/* Interactive pilot guide preview. Navigation is advisory; no booking,
   planning mutation, SimBrief import or flight start is executed by the guide. */
(function(){
'use strict';
const q=s=>document.querySelector(s),id=s=>document.getElementById(s);
const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const nav=x=>'.lat-primary-nav [data-lat-open="'+x+'"]';
const courses=[
 {id:'first',icon:'01',title:'Préparer mon premier vol',desc:'Du planning au démarrage du suivi.',steps:[
 {title:'Ouvre ton planning',detail:'Clique sur Planning pour retrouver les vols retenus par la compagnie. Tu n’as pas besoin de choisir une rotation manuellement.',target:nav('service'),expect:'Tu arrives sur Ma journée.',page:'service'},
 {title:'Vérifie tes disponibilités',detail:'Ouvre Mon planning équipage pour enregistrer tes journées ou tes heures UTC. Le calcul tient compte de tes qualifications, de la flotte et de tes disponibilités.',target:'.identity-planning-switch [data-lat-open="calendar"]',expect:'Un créneau est enregistré pour le jour où tu veux voler.',page:'service'},
 {title:'Lis ta feuille de journée',detail:'Dans Ma journée, consulte Ma rotation complète. Les secteurs suivants sont prévisionnels : horaires, avions, escales et fin de service. Tu peux enregistrer la feuille PDF.',target:'.service-rotation',expect:'Tu connais le premier vol et les étapes suivantes.',page:'service'},
 {title:'Prépare uniquement le prochain vol',detail:'Clique sur Préparer mon prochain vol lorsque tu es prêt. Vérifie le trajet et l’immatriculation avant de confirmer. Ce clic prépare le secteur et réserve l’avion s’il est disponible ; les autres restent prévisionnels.',target:'[data-service-rotation-select],[data-service-assigned]',expect:'La réservation de ce seul vol est confirmée.',page:'service',important:true},
 {title:'Génère le dossier SimBrief',detail:'Le Tracker ouvre SimBrief prérempli. Clique sur Generate Flight dans SimBrief. De retour sur Ma journée, utilise « Importer et afficher mon dossier LAT » si le PDF ne s’ouvre pas automatiquement. Le Tracker vérifie le vol exact, puis affiche route, carburant et météo.',target:'[data-service-ofp],[data-daysb],#btnSimbrief',expect:'Le plan correspondant à ce secteur est chargé.',page:'dispatch'},
 {title:'Connecte MSFS et démarre le suivi',detail:'Charge le bon avion au bon aéroport dans MSFS. Vérifie que le plan est chargé et que MSFS est connecté. Clique sur Démarrer un vol ou Démarrer le suivi seulement quand tu es prêt.',target:'#btnGoFly',expect:'L’ACARS détecte le vol réel dans le simulateur.',page:'dispatch',important:true},
 {title:'Termine ton vol au parking',detail:'Après l’arrivée, rejoins le parking et confirme le rapport du vol lorsque le Tracker le propose. Le hangar actualise la position après validation. Reviens à Ma journée pour découvrir le prochain secteur.',target:nav('acars'),expect:'Le rapport est enregistré ; la rotation restante peut être recalculée.',page:'acars'}
 ]},
 {id:'availability',icon:'02',title:'Déclarer mes disponibilités',desc:'Préparer les 14 prochains jours.',steps:[
 {title:'Accède au planning',detail:'Clique sur Planning, puis Mon calendrier. Les disponibilités sont volontaires.',target:nav('service'),expect:'Le planning équipage s’affiche.',page:'service'},
 {title:'Choisis les journées où tu peux voler',detail:'Dans le calendrier, coche les jours où tu souhaites voler. Les jours 24 h signifient que tu es disponible, pas que tu dois voler 24 h.',target:'.identity-planning-switch [data-lat-open="calendar"]',expect:'Les jours choisis sont visibles.',page:'service'},
 {title:'Définis des horaires si nécessaire',detail:'Active les horaires personnalisés et renseigne une heure de début et de fin UTC. Enregistre uniquement les jours concernés. Ne modifie jamais une journée que tu ne souhaites pas changer.',target:'#crewRosterBody',expect:'Le créneau enregistré correspond à tes heures UTC.',page:'service'},
 {title:'Retrouve ta feuille de service',detail:'Le programme prévisionnel utilise ces disponibilités et tes qualifications. Ma journée retient une rotation ; tu ne choisis pas manuellement entre plusieurs propositions.',target:'.identity-planning-switch [data-lat-open="service"]',expect:'Ma journée affiche les secteurs compatibles.',page:'service'}
 ]},
 {id:'free',icon:'03',title:'Faire un vol libre',desc:'Voler hors du programme équipage.',steps:[
 {title:'Ouvre Dispatch',detail:'Le vol libre est accessible depuis la préparation de vol, hors affectation qui se chevauche.',target:nav('dispatch'),expect:'La préparation du vol est ouverte.',page:'dispatch'},
 {title:'Prépare le plan',detail:'Génère ton plan dans SimBrief, puis charge le dossier. Sélectionne Vol libre si aucun service incompatible n’est en cours.',target:'#btnFreeFlight',expect:'Le mode vol libre et le plan exact sont indiqués.',page:'dispatch',important:true},
 {title:'Démarre le suivi quand tu es prêt',detail:'Vérifie l’avion, la position et la connexion MSFS avant de démarrer. Ne force pas un départ si un vol affecté est en cours.',target:'#btnGoFly',expect:'Le suivi démarre après confirmation.',page:'dispatch',important:true}
 ]},
 {id:'dossier',icon:'04',title:'Ouvrir mon dossier de vol LAT',desc:'Importer SimBrief et enregistrer le PDF.',steps:[
 {title:'Retrouve le secteur à préparer',detail:'Ouvre Planning → Ma journée. Clique sur Préparer mon prochain vol quand tu es prêt. Confirme seulement le secteur que tu vas réellement effectuer.',target:'[data-service-rotation-select],[data-service-assigned]',expect:'La réservation de ce seul secteur est confirmée.',page:'service',important:true},
 {title:'Génère le plan dans SimBrief',detail:'Si SimBrief vient de s’ouvrir, clique sur Generate Flight avec les données préremplies. Si tu as déjà généré le plan, passe à l’étape suivante. Le numéro de vol, trajet, type, immatriculation et date doivent correspondre.',target:'[data-daysb],[data-service-ofp]',expect:'Un OFP correspondant à ce secteur est généré.',page:'service'},
 {title:'Importe et affiche le dossier LAT',detail:'Retourne dans Ma journée et clique sur Importer et afficher mon dossier LAT si l’aperçu ne s’ouvre pas automatiquement. Le Tracker vérifie le dossier exact. Si le plan ne correspond pas, corrige-le dans SimBrief.',target:'[data-service-ofp]',expect:'L’aperçu PDF détaillé du vol s’ouvre.',page:'service'},
 {title:'Enregistre ton PDF',detail:'Dans l’aperçu, clique sur Enregistrer le PDF. Le fichier se trouve dans Documents → Les Ailes Tricolores → Dossiers de vol. Tu peux ensuite fermer l’aperçu et continuer le guide.',target:'#servicePdfPreview .btn.red,[data-service-ofp]',expect:'Tu disposes d’une copie PDF sur ton ordinateur.',page:'service'}
 ]},
 {id:'fleet',icon:'05',title:'Comprendre le hangar LAT',desc:'Avions, positions et disponibilité.',steps:[
 {title:'Ouvre Compagnie',detail:'La rubrique Compagnie permet de consulter la flotte. Le hangar indique les avions et leur position connue.',target:nav('company'),expect:'La flotte de la compagnie est affichée.',page:'company'},
 {title:'Consulte la fiche d’un avion',detail:'Lis l’immatriculation, le type, l’état, la position et la maintenance. Une disponibilité ne permet pas de déplacer automatiquement un avion : le départ doit correspondre à sa position.',target:'#hgFleet',expect:'Tu comprends quel avion est disponible et où il se trouve.',page:'company'}
 ]}
];
const panel=document.createElement('section');panel.id='latTutorial';panel.className='pilot-tutorial';panel.setAttribute('role','region');panel.setAttribute('aria-label','Guide pilote');panel.hidden=true;document.body.append(panel);
let course=null,step=0,highlight=null,locateSeq=0,pointerTimer=null,locateUntil=0;
const button=id('latHelpToggle');
const pointer=document.createElement('div');pointer.id='latTourPointer';pointer.className='pilot-tour-pointer';pointer.hidden=true;pointer.setAttribute('aria-hidden','true');pointer.setAttribute('popover','manual');document.body.append(pointer);
const visible=el=>!!el&&el.getBoundingClientRect().width>0&&el.getBoundingClientRect().height>0&&getComputedStyle(el).visibility!=='hidden'&&!el.closest('[hidden]');
function targetFor(s){return [...document.querySelectorAll(s.target)].find(visible)||null;}
function setStatus(text){const e=id('tourTargetStatus');if(e&&e.textContent!==text)e.textContent=text;}
function clearMark(){clearTimeout(pointerTimer);if(pointer.matches(':popover-open'))pointer.hidePopover();pointer.hidden=true;if(highlight)highlight.classList.remove('pilot-tour-target','pilot-tour-pulse');highlight=null;panel.classList.remove('pilot-tutorial-left');}
function targetName(el){return String(el.getAttribute('aria-label')||el.querySelector('h2,h3,summary')?.innerText||el.innerText||el.title||'la commande').trim().replace(/\s+/g,' ').slice(0,55);}
function positionPointer(){
 if(pointer.hidden||!highlight||!highlight.isConnected)return;
 const r=highlight.getBoundingClientRect(),bw=pointer.offsetWidth||120,bh=pointer.offsetHeight||38;
 if(r.bottom<4||r.top>innerHeight-4||r.right<4||r.left>innerWidth-4){pointer.style.visibility='hidden';return;}
 pointer.style.visibility='visible';
 const x=Math.max(bw/2+8,Math.min(innerWidth-bw/2-8,r.left+Math.min(r.width/2,120)));
 const below=r.bottom+bh+18<innerHeight, y=below?Math.min(innerHeight-bh-8,r.bottom+10):Math.max(8,r.top-bh-10);
 pointer.classList.toggle('below',below);pointer.style.left=x+'px';pointer.style.top=y+'px';
}
function mark(scroll=false,animate=false){
 clearMark();if(!course||panel.hidden)return false;const el=targetFor(course.steps[step]);
 if(!el){setStatus('Ce bouton n’est pas encore accessible. Vérifie l’étape précédente ou ouvre la rubrique indiquée.');return false;}
 if(scroll)el.scrollIntoView({block:'center',inline:'nearest',behavior:'smooth'});
 highlight=el;el.classList.add('pilot-tour-target');
 const r=el.getBoundingClientRect(),width=Math.min(385,innerWidth-24);
 if(r.right>innerWidth-width-24&&r.left>width+24)panel.classList.add('pilot-tutorial-left');
 if(animate){
   locateUntil=Date.now()+5500;
   const clickable=el.matches('button,a[href],summary,[role=button],input,select'),label=targetName(el);
   void el.offsetWidth;el.classList.add('pilot-tour-pulse');pointer.textContent=clickable?'CLIQUER ICI':'ZONE À CONSULTER';pointer.hidden=false;if(!pointer.matches(':popover-open'))pointer.showPopover();positionPointer();
   setTimeout(positionPointer,120);setTimeout(positionPointer,400);
   setStatus((clickable?'Clique sur « ':'Consulte la zone « ')+label+' ». Regarde le repère animé.');
   const locate=panel.querySelector('[data-tour-locate]');if(locate)locate.textContent='Repère affiché ✓';
   pointerTimer=setTimeout(()=>{locateUntil=0;if(highlight===el){el.classList.remove('pilot-tour-pulse');if(pointer.matches(':popover-open'))pointer.hidePopover();pointer.hidden=true;}if(locate?.isConnected)locate.textContent='Me montrer où cliquer';},5500);
 }else setStatus('Repère bleu : commande ou zone à utiliser. Le guide ne clique pas à ta place.');
 return true;
}
async function locate(){
 if(!course||panel.hidden)return;
 const seq=++locateSeq,s=course.steps[step];
 if(mark(true,true))return;
 const link=q(nav(s.page)),canOpen=link&&visible(link)&&link.getAttribute('aria-current')!=='page';
 setStatus(canOpen?'Ouverture de la rubrique… recherche de la commande.':'Recherche de la commande dans la rubrique actuelle…');
 if(canOpen)link.click();
 for(let i=0;i<14;i++){await new Promise(r=>setTimeout(r,200));if(seq!==locateSeq||panel.hidden||course?.steps[step]!==s)return;if(targetFor(s)){mark(true,true);return;}}
 setStatus('La commande n’est pas disponible pour le moment. Termine l’étape précédente ou vérifie ton planning, puis réessaie.');
}
function open(){panel.hidden=false;button?.setAttribute('aria-pressed','true');render();}
function close(){locateSeq++;locateUntil=0;panel.hidden=true;button?.setAttribute('aria-pressed','false');clearMark();course=null;step=0;}
function render(){
 locateSeq++;locateUntil=0;clearMark();
 const head='<div class="tour-head"><div class="tour-logo">LAT <span>ACCOMPAGNEMENT PILOTE</span></div><button type="button" class="tour-close" data-tour-close aria-label="Fermer le guide">×</button></div>';
 if(!course){panel.innerHTML=head+'<div class="tour-intro"><span class="tour-eyebrow">GUIDE DE DÉMARRAGE</span><h2>Bienvenue, pilote.</h2><p>Choisis ce que tu veux faire. Le guide te montre les étapes directement dans le Tracker.</p></div><div class="tour-courses">'+courses.map(c=>'<button type="button" data-tour-course="'+c.id+'"><span class="tour-course-num">'+c.icon+'</span><span><b>'+escape(c.title)+'</b><small>'+escape(c.desc)+'</small></span><i>›</i></button>').join('')+'</div><p class="tour-foot">Tu restes aux commandes : aucune réservation ni action automatique.</p>';return;}
 const s=course.steps[step],last=step===course.steps.length-1;
 panel.innerHTML=head+'<div class="tour-top"><button type="button" data-tour-home>← Tous les guides</button><span>ÉTAPE '+(step+1)+' / '+course.steps.length+'</span></div><div class="tour-progress">'+course.steps.map((_,i)=>'<i class="'+(i<=step?'on':'')+'"></i>').join('')+'</div><div class="tour-step"><span class="tour-eyebrow">'+escape(course.title)+'</span><h2>'+escape(s.title)+'</h2><p>'+escape(s.detail)+'</p><div class="tour-expected"><b>À la fin de cette étape</b><span>'+escape(s.expect)+'</span></div>'+(s.important?'<div class="tour-warning">Attention : cette action peut préparer ou réserver un vol. Confirme seulement si tu es prêt.</div>':'')+'<div id="tourTargetStatus" class="tour-target-status" role="status"></div><button type="button" class="tour-locate" data-tour-locate>Me montrer où cliquer</button></div><div class="tour-actions"><button type="button" data-tour-prev '+(!step?'disabled':'')+'>Précédent</button><button type="button" class="tour-next" data-tour-next>'+(last?'Terminer le guide':'Étape suivante')+' →</button></div><p class="tour-foot">Le guide reste ouvert ; tu peux utiliser le Tracker normalement.</p>';
 mark(false);
}
panel.addEventListener('click',ev=>{
 const b=ev.target.closest('button');if(!b)return;
 if(b.hasAttribute('data-tour-close')){close();return;}
 if(b.hasAttribute('data-tour-home')){course=null;step=0;render();return;}
 if(b.dataset.tourCourse){course=courses.find(x=>x.id===b.dataset.tourCourse);step=0;render();return;}
 if(!course)return;
 if(b.hasAttribute('data-tour-prev')&&step>0){step--;render();return;}
 if(b.hasAttribute('data-tour-next')){if(step===course.steps.length-1){close();return;}step++;render();return;}
 if(b.hasAttribute('data-tour-locate'))void locate();
});
button?.addEventListener('click',()=>panel.hidden?open():close());
window.addEventListener('keydown',e=>{if(e.key==='F1'){e.preventDefault();panel.hidden?open():close();}else if(e.key==='Escape'&&!panel.hidden)close();});
const watcher=new MutationObserver(()=>{if(!panel.hidden&&course&&(!highlight||!highlight.isConnected)){const active=locateUntil>Date.now();clearMark();mark(false,active);}});
watcher.observe(document.body,{childList:true,subtree:true});
window.addEventListener('scroll',positionPointer,true);
window.addEventListener('resize',()=>{if(!panel.hidden&&course){if(!pointer.hidden)positionPointer();else mark(false,locateUntil>Date.now());}});
window.PilotTutorial={open,close,courses};
})();