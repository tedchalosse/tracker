'use strict';
/* Découverte locale : ce catalogue ne lit aucun compte, plan, réservation ni donnée réseau. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else{root.LATHelp=api;api.mount(root);}})(typeof globalThis!=='undefined'?globalThis:this,function(){
 const E=(detail,kind='view')=>Object.freeze({detail,kind});
 const effects={view:'CONSULTATION · pas de modification volontaire',local:'AFFICHAGE / RÉGLAGE LOCAL',server:'MODIFICATION ENREGISTRÉE',network:'SERVICE EXTERNE / LECTURE RÉSEAU',prepare:'PRÉPARATION DU VOL',booking:'AFFECTATION / RÉSERVATION',danger:'ACTION SENSIBLE',system:'ACTION SUR LE PC',unknown:'À VÉRIFIER AVANT UTILISATION'};
 const nav={
  infos:E('Retourne à l’accueil : message de la Direction, prochain service, raccourcis et pilotes en vol.'),
  service:E('Ouvre Ma journée. La compagnie calcule la rotation et les horaires ; aucun vol n’est réservé par la consultation.'),
  calendar:E('Ouvre le calendrier sur 14 jours, les disponibilités et les services prévisionnels publiés.'),
  dispatch:E('Ouvre la préparation du vol : dossier SimBrief, avion, météo, route et briefing.'),
  acars:E('Ouvre le suivi ACARS : position, phase, carte et télémétrie de ton vol.'),
  company:E('Ouvre les outils de la compagnie, notamment la flotte et le dossier pilote.'),
  hgc:E('Consulte le hangar virtuel : appareils actifs, positions, état et réservations.'),
  livrees:E('Consulte et installe les livrées de la compagnie compatibles avec ton simulateur.'),
  carriere:E('Consulte ton dossier pilote, les qualifications et la progression.'),
  vols:E('Ouvre les rapports et le carnet des vols effectués.'),
  succes:E('Consulte les objectifs et succès débloqués.'),
  missions:E('Ouvre les missions et rôles proposés par la compagnie.'),
  stats:E('Consulte les statistiques enregistrées de la compagnie.'),
  chat:E('Ouvre les échanges entre pilotes. Les messages ne partent qu’au clic sur Envoyer.'),
  operations:E('Consulte l’état des opérations et l’historique disponible.'),
  'company-info':E('Consulte les informations, événements et bonus de la compagnie.'),
  reglages:E('Ouvre les réglages de ton profil, de MSFS et de la voix de Max.'),
  sons:E('Ouvre les annonces sonores et leurs réglages.'),
  avis:E('Ouvre le formulaire d’avis et le journal de diagnostic.'),
  maj:E('Ouvre les versions installées et les mises à jour disponibles.'),
  planning:E('Consulte le planning équipage et les disponibilités.'),
  vol:E('Ouvre l’espace de préparation ou de suivi du vol.')
 };
 const ids={
  identitySearchOpen:E('Recherche directement une rubrique ou un outil du Tracker. Raccourci Ctrl+K.'),
  identitySearchClose:E('Ferme la recherche sans exécuter de commande.'),
  btnGoFly:E('Charge le dernier dossier SimBrief si configuré, puis lance le suivi ACARS quand MSFS est prêt. Ce bouton ne choisit pas un avion au hasard.','prepare'),
  btnStart:E('Démarre le suivi ACARS d’un vol réel dans le simulateur, ou attend que MSFS soit prêt.','prepare'),
  btnStop:E('Ouvre la confirmation d’annulation. Le suivi continue tant que tu ne confirmes pas ; un vol engagé exige un motif.','danger'),
  btnCancelBack:E('Ferme la confirmation et conserve le suivi actif.'),
  btnCancelConfirm:E('Confirme l’arrêt du suivi après sauvegarde du motif requis. Le motif d’un vol engagé est destiné à la Direction uniquement.','danger'),
  cancelCode:E('Choisis le motif de l’annulation du vol engagé.','local'),
  cancelNote:E('Précision courte sans donnée personnelle ou sensible, obligatoire si Autre.','local'),
  btnDemo:E('Lance une simulation de démonstration pour découvrir le suivi sans effectuer de vrai vol dans le hangar.','local'),
  btnSimbrief:E('Charge ton dernier dossier SimBrief, puis vérifie qu’il correspond au vol prévu ou au mode vol libre.','network'),
  btnFreeFlight:E('Permet de suivre un vol hors planning LAT avec ton dossier SimBrief. Il vérifie les conflits éventuels, sans réserver automatiquement un avion.','prepare'),
  btnBriefing:E('Affiche le briefing de Max à partir du dossier de vol.'),
  navBrief:E('Consulte le briefing de Max lorsque le plan de vol est disponible.'),
  btnLaunchSim:E('Ouvre Microsoft Flight Simulator 2024 sur ton PC s’il est installé.','system'),
  btnVolDetach:E('Ouvre une petite fenêtre de suivi, utilisable au-dessus de MSFS.','local'),
  btnCompact:E('Affiche le panneau compact de suivi à côté du simulateur ou sur un second écran.','local'),
  sideLiveCard:E('Ouvre le tracker du vol en cours.'),
  btnMaxMute:E('Coupe ou réactive la voix de Max pendant le suivi.','local'),
  btnMaxReset:E('Ramène la fenêtre de Max à l’écran principal.','local'),
  btnMaxOverlay:E('Alterner l’affichage de Max au-dessus du simulateur.','local'),
  btnMute:E('Coupe ou réactive les annonces sonores du Tracker.','local'),
  btnTaxi:E('Affiche la carte de roulage indicative vers la piste. Suis les instructions ATC et les panneaux.'),
  btnTaxiAgain:E('Recalcule le tracé indicatif de roulage depuis la position de ton avion.'),
  btnTaxiListen:E('Lit les indications du tracé de roulage.'),
  btnTaxiClose:E('Ferme la carte de roulage.'),
  btnNavlogAll:E('Alterne la vue du prochain point et du journal de navigation.','local'),
  btnBriefListen:E('Lit le briefing avec la voix déjà configurée.'),
  btnBriefDetach:E('Détache le briefing dans une fenêtre indépendante.','local'),
  btnBriefClose:E('Ferme la fenêtre de briefing.'),
  btnPlanRefresh:E('Relance la recherche de vols du mode manuel, lorsqu’il est disponible.'),
  rosterLoad:E('Relit le calendrier et les services prévisionnels publiés depuis le serveur.','network'),
  assignmentLoad:E('Relit tes disponibilités, qualifications et affectations enregistrées.','network'),
  pilotSupportDirectionLoad:E('Direction : lit les diagnostics volontairement envoyés par les pilotes. Aucun fichier ni position.','network'),
  cancelDirectionLoad:E('Direction : consulte les motifs déclarés d’annulations de vols engagés. Aucun rapport terminé ou planning n’est modifié.','network'),
  assignmentDirectionLoad:E('Direction : consulte les disponibilités et affectations de tous les pilotes autorisés.','network'),
  autoProgrammeLoad:E('Direction : consulte le mode du programme, les règles réseau et les limites de planification.','network'),
  hgRefresh:E('Actualise les positions, états et réservations du hangar virtuel.','network'),
  opsRefresh:E('Actualise les données opérationnelles disponibles.','network'),
  opsGoPlanning:E('Ouvre la page Planning équipage.'),
  opsHistoryClose:E('Ferme l’aperçu d’historique sans supprimer les enregistrements.'),
  homeDirectionRead:E('Affiche le message de la Direction.'),
  homeSummaryRefresh:E('Actualise les indicateurs de l’accueil.','network'),
  homeNoticeOpen:E('Ouvre les bonus et alertes de la compagnie.'),
  homeNewsClose:E('Ferme le message ou les alertes affichés.'),
  infoNextBtn:E('Ouvre le planning de ton prochain service.'),
  btnMetar:E('Actualise le bulletin météo d’aéroport (METAR).','network'),
  homeZoomOut:E('Dézoome sur la carte des pilotes.','local'),
  homeZoomIn:E('Zoome sur la carte des pilotes.','local'),
  homeMapCenter:E('Recentre la carte sur sa vue initiale.','local'),
  liveMapToggle:E('Agrandit ou réduit la carte des pilotes en vol.','local'),
  btnStatsRefresh:E('Relit les statistiques de compagnie.','network'),
  chatBtn:E('Envoie le texte saisi dans le chat des pilotes. Il sera visible des destinataires du salon.','server'),
  chatReportsBtn:E('Actualise la liste des rapports liés au chat.','network'),
  achDiscordBackfill:E('Vérifie et publie sur Discord les succès déjà obtenus selon tes réglages.','server'),
  achDiscordRetry:E('Relance la vérification des annonces de succès en attente.','server'),
  btnLivRefresh:E('Actualise le catalogue et les livrées détectées sur ton PC.','network'),
  btnLivOpen:E('Ouvre le dossier de livrées configuré dans Windows.','system'),
  btnLivPick:E('Choisit manuellement le dossier Community où se trouvent tes extensions MSFS.','local'),
  btnLivAuto:E('Recherche automatiquement l’emplacement Community du simulateur.','local'),
  btnLivAddZip:E('Ajoute une livrée personnelle à partir d’une archive ZIP choisie.','system'),
  btnLivAddDir:E('Ajoute une livrée personnelle depuis un dossier sélectionné.','system'),
  btnLivDelSoft:E('Retire la livrée de ta liste et peut désinstaller ses fichiers gérés. La remise en liste reste possible.','danger'),
  btnLivDelHard:E('Supprime la livrée de ta liste de façon définitive et peut désinstaller ses fichiers gérés.','danger'),
  btnLivDelCancel:E('Ferme la confirmation de suppression, sans supprimer.'),
  btnLivUnhide:E('Réaffiche les livrées de la compagnie précédemment masquées.','local'),
  btnRefreshLogbook:E('Actualise le carnet de vol.','network'),
  btnLogbook:E('Produit un PDF de tes vols enregistrés pour consultation ou impression.','local'),
  btnOpenReports:E('Ouvre le dossier des rapports de vol sur ton PC.','system'),
  reportSearchClear:E('Efface le filtre de recherche, pas les rapports.','local'),
  btnSndRefresh:E('Relit les annonces sonores disponibles.'),
  btnSendFb:E('Enregistre localement ta note, tes thèmes et ton commentaire.','local'),
  btnCopyFb:E('Copie l’avis dans le presse-papiers ; à toi de le coller sur Discord.','local'),
  btnJournalView:E('Affiche le journal technique de diagnostic.'),
  btnJournal:E('Exporte le journal technique dans un fichier. Vérifie-le avant de le partager.','local'),
  journalRefresh:E('Relit les événements du journal local.'),
  journalDialogExport:E('Exporte le journal complet pour un diagnostic.','local'),
  btnSaveSettings:E('Enregistre les paramètres saisis (profil, SimBrief, audio, partage et simulateur).','local'),
  btnOpenData:E('Ouvre le dossier de données locales du Tracker dans Windows.','system'),
  btnWall:E('Personnalise le fond d’écran du Tracker.','local'),
  btnWallOk:E('Ferme la fenêtre de personnalisation du fond.'),
  btnNewsOk:E('Ferme le message d’accueil ou de nouveautés.'),
  btnScenesLib:E('Sélectionne la bibliothèque de scènes utilisée par MSFS.','local'),
  btnScenesCheck:E('Recherche les conflits de scènes installées sans les supprimer.'),
  'pilot-access-reload':E('Relit le statut de ton accès pilote.','network'),
  btnAzTest:E('Enregistre les paramètres de voix Azure saisis et lance un essai vocal.','network'),
  localCancel:E('Annule le téléchargement de la voix locale en cours.','system'),
  localTest:E('Écoute un exemple de la voix locale sélectionnée.'),
  localInstall:E('Installe les fichiers de voix locales choisis sur ce PC.','system'),
  btnInstallNow:E('Démarre l’installation de la mise à jour confirmée.','system'),
  chatPseudoOk:E('Enregistre ou confirme ton pseudo pour le chat.','server'),
  chatRetry:E('Réessaie la connexion au chat.','network'),
  uaOpen:E('Ouvre le dossier des annonces sonores utilisateur.','system'),
  uaPick:E('Choisit le dossier des annonces sonores.','local'),
  uaAuto:E('Recherche automatiquement les annonces sonores installées.','local'),
  btnVoiceTest:E('Écoute un exemple de la voix locale installée.'),
  btnVoiceDl:E('Télécharge la voix locale de Max, puis l’installe sur ce PC.','system'),
  btnVoiceRemove:E('Retire la voix locale installée. Tu pourras la réinstaller.','danger'),
  btnCheckUpd:E('Vérifie si une mise à jour est disponible sur ton canal.','network'),
  btnUpdModalInstall:E('Redémarre le Tracker pour installer la mise à jour prête.','system'),
  btnBannerInstall:E('Redémarre le Tracker pour installer la mise à jour prête.','system'),
  btnUpdModalLater:E('Ferme la proposition et reporte l’installation.','local'),
  btnCloseReport:E('Ferme la fenêtre du rapport terminé sans effacer le rapport.'),
  btnReportFb:E('Ouvre le formulaire d’avis depuis le rapport.'),
  latHelpToggle:E('Active ou désactive les explications contextuelles. F1 est le raccourci.','local'),
  latHelpClose:E('Désactive le mode aide et rétablit les commandes.'),
  latHelpOpenScreen:E('Quitte le mode aide et ouvre la rubrique expliquée.','local')
 };
 const roster={
  all:E('Direction : lit les services prévisionnels publiés de l’ensemble des pilotes.','network'),
  declare:E('Enregistre les jours et horaires sélectionnés comme disponibilités volontaires. Aucun vol réservé.','server'),
  'late-preview':E('Calcule les services admissibles aujourd’hui à partir de tes qualifications, disponibilités et positions. L’aperçu ne réserve rien.'),
  'late-long':E('Recherche un long-courrier compatible avec tes disponibilités et qualifications.'),
  'late-confirm':E('Confirme et prépare le départ supplémentaire affiché, avec réservation si l’avion est toujours disponible.','booking'),
  'night-prepare':E('Préremplit les horaires du créneau de nuit ; vérifie les heures et enregistre si tu es disponible.','local'),
  'park-confirm':E('Direction : confirme une position au parking uniquement si elle est réellement vérifiée ; ne déplace pas l’avion.','server'),
  pdf:E('Consulte la feuille de service prévisionnelle du jour sélectionné, exportable en PDF.','local'),
  preview:E('Direction : calcule un aperçu des services futurs en tenant compte des qualifications, repos et avions. Aucun enregistrement de planning.'),
  publish:E('Direction : publie exactement le dernier aperçu aux équipages. Aucun secteur n’est réservé ni considéré effectué.','server')
 };
 const assign={
  available:E('Déclare un créneau volontaire, avec une base et des heures UTC.','server'),
  withdraw:E('Retire ce créneau volontaire. Les affectations existantes peuvent devoir être revues.','server'),
  'withdraw-selected':E('Retire les créneaux volontaires cochés, après confirmation.','server'),
  qualify:E('Direction : valide la qualification du pilote sélectionné sur le type choisi.','server'),
  disqualify:E('Direction : retire cette qualification.','danger'),
  preview:E('Direction : calcule sans enregistrer un aperçu des affectations d’un jour.'),
  commit:E('Direction : enregistre les affectations de l’aperçu choisi après confirmation, sans réservation avion.','server'),
  release:E('Direction : retire une affectation future sans effacer le vol du programme.','server')
 };
 const programme={
  'replan-read':E('Direction : consulte les vols bloquants et l’historique de reprogrammation.'),
  'replan-cancel':E('Direction : retire ce vol non effectué du programme après vérifications et confirmation.','danger'),
  'restore-open':E('Ouvre le formulaire de reprogrammation du vol retiré.'),
  'restore-quote':E('Calcule un nouvel horaire admissible sans publier.'),
  'restore-confirm':E('Reprogramme le vol et confirme l’affectation personnelle proposée, sans réserver l’avion.','server'),
  limits:E('Enregistre les limites du programme : secteurs, temps bloc, escale.','server'),
  rule:E('Direction : enregistre une règle route/type autorisée dans le programme.','server'),
  retire:E('Direction : retire une règle pour les programmes futurs, sans supprimer le catalogue.','server'),
  preview:E('Calcule l’aperçu du programme officiel du jour, sans l’enregistrer.'),
  confirm:E('Enregistre le programme officiel du jour calculé. Aucun pilote affecté par cette confirmation.','server'),
  enable:E('Active le mode de génération du programme officiel après confirmation.','server'),
  disable:E('Désactive les prochaines générations automatiques ; les données existantes restent.','server'),
  generate:E('Direction : génère le programme officiel pour le jour choisi.','server'),
  'assign-enable':E('Autorise le calcul des services des pilotes volontaires compatibles. La lecture du planning ne les affecte pas automatiquement.','server'),
  'assign-disable':E('Désactive le calcul des services. Les données existantes ne sont pas supprimées.','server'),
  'assign-day':E('Direction : action groupée explicite pour enregistrer des affectations admissibles. Aucun avion réservé automatiquement.','booking')
 };
 const data={
  'support-send':E('Envoie à la Direction le code choisi, la date et le secteur confirmé, sans dossier ni position. Rien ne part automatiquement.','server'),
  'support-own':E('Consulte uniquement tes propres signalements et leur résolution.','network'),
  'support-resolve':E('Direction : marque ce signalement comme résolu, sans modifier le vol.','server'),
  'service-duty':E('Affiche la feuille PDF de la journée entière, avec secteurs affectés et prévisionnels. Ne réserve aucun vol.'),
  'service-ofp':E('Ouvre le dossier de vol du secteur réservé à partir du dossier SimBrief exact. Consultation ou PDF, sans nouvelle réservation.'),
  'service-rotation-refresh':E('Recalcule la rotation retenue selon ta disponibilité, tes qualifications et la flotte. Pas d’affectation.'),
  'service-rotation-select':E('Prépare le prochain secteur prévu par la compagnie. Après ton accord, ce départ est affecté et l’avion réservé si disponible, puis le dossier de préparation est ouvert.','booking'),
  'service-assigned':E('Réserve l’avion du vol déjà affecté, puis prépare le dossier SimBrief et la feuille de service.','booking'),
  'service-return-preview':E('Libère une affectation future non réservée ou préparée, sans refuser ce vol ; il peut rester dans le planning.','server'),
  'service-cancel':E('Annule une affectation future. Une réservation identifiée peut être libérée ; le vol reste au programme, et ton refus est enregistré.','danger'),
  'service-review-cancel':E('Retire uniquement l’affectation sélectionnée à revoir, après confirmation.','danger'),
  'service-reconsider':E('Réexamine un départ précédemment refusé s’il reste compatible, en conservant son historique. Pas d’affectation immédiate.','server'),
  'service-refresh':E('Actualise Ma journée sans réserver ni affecter un nouveau secteur.','network'),
  'service-import':E('Consulte le dernier dossier SimBrief, sans le présenter comme une affectation.','network'),
  'service-reserve':E('Réserve et prépare ce vol en mode manuel après les vérifications disponibles.','booking'),
  'service-dispatch':E('Ouvre LAT Dispatch pour préparer un dossier de secours lorsque SimBrief est indisponible.','prepare'),
  'service-legacy':E('Ouvre la sélection manuelle disponible pour certains modes.'),
  'roster-day':E('Coche un jour disponible 24 h, ou décoche-le pour le retirer. En mode horaires personnalisés, enregistre les jours cochés. Disponible ne veut pas dire 24 h de service.','server'),
  'assign-slot':E('Sélectionne un créneau dans la liste pour pouvoir le retirer en groupe.','local'),
  'hg-preview':E('Affiche la fiche et le visuel de cet avion du hangar.'),
  hgtake:E('Prépare un vol avec l’avion du hangar sélectionné, sous réserve de sa disponibilité.','prepare'),
  hgsel:E('Sélectionne l’appareil affiché.','local'),
  hgadm:E('Direction : ouvre les actions administratives applicables à cet appareil.'),
  hgf:E('Filtre les appareils du hangar selon leur état.','local'),
  repair:E('Termine la réparation locale affichée et actualise l’état de l’appareil.','server'),
  rem:E('Désinstalle la livrée sélectionnée gérée par le Tracker.','danger'),
  fly:E('Ouvre la préparation ou le suivi du vol sélectionné.','prepare'),
  'home-assignment-refresh':E('Relit le prochain service personnel confirmé.','network'),
  'pistes-refresh':E('Actualise les pistes indiquées par les sources disponibles.','network'),
  launchsim:E('Démarre MSFS via cette option de lancement.','system'),
  waitcancel:E('Annule l’attente du démarrage automatique du suivi.','local'),
  genreg:E('Sélectionne l’avion dans le mode manuel.','local'),
  genmode:E('Change le mode de génération manuelle : vol ou journée.','local'),
  gencat:E('Filtre court, moyen ou long-courrier dans le mode manuel.','local'),
  genother:E('Relance la recherche de vols manuels.'),
  genfromreset:E('Réinitialise l’aéroport de départ du mode manuel.','local'),
  gentake:E('Prépare le vol manuel sélectionné avec un avion disponible.','booking'),
  gentakeday:E('Sélectionne et prépare la rotation manuelle proposée.','booking'),
  gencancel:E('Annule la sélection ou préparation de vol en cours après vérification.','danger'),
  daysb:E('Ouvre SimBrief pour le vol préparé, puis surveille le dossier généré.','network'),
  dayload:E('Réessaie le chargement du dossier de vol prévu.','network'),
  daygo:E('Ouvre la prochaine étape du vol préparé.','prepare'),
  dayclear:E('Retire la sélection locale de journée.','danger'),
  mapmode:E('Change la vue cartographique : route, suivi avion ou roulage.','local'),
  mapzoom:E('Ajuste le zoom de la carte.','local'),
  liveview:E('Change la zone affichée sur la carte.','local'),
  livesel:E('Affiche les détails du pilote ou avion sélectionné sur la carte.'),
  adstrack:E('Affiche le contact ADS-B sélectionné sur la carte.'),
  layer:E('Modifie les couches de la carte : fond, trafic, météo ou roulage. Certaines couches lisent des sources réseau.','network'),
  'ops-history':E('Affiche l’historique de l’opération sélectionnée.'),
  'ops-more':E('Affiche davantage d’informations opérationnelles.'),
  'debrief-row':E('Affiche le détail de cette observation du débriefing.'),
  sb:E('Ouvre SimBrief pour préparer le plan associé à cette mission.','network'),
  reg:E('Sélectionne l’immatriculation affichée pour l’action en cours.','local'),
  t:E('Change la vue ou le filtre associé au bouton.','local'),
  'report-mission':E('Consulte la mission liée au rapport.'),
  'report-punctual':E('Consulte la comparaison entre horaires prévus et enregistrés.'),
  'achstate':E('Filtre les succès selon leur état.','local'),
  achcat:E('Filtre les succès par catégorie.','local'),
  achclose:E('Ferme le détail d’un succès.'),
  achgo:E('Ouvre le détail du succès sélectionné.'),
  accept:E('Accepte l’objectif ou la mission sélectionnée.','server'),
  mis:E('Consulte les détails de cette mission.'),
  livtype:E('Filtre les livrées par type d’avion.','local'),
  inst:E('Installe la livrée choisie dans le dossier du simulateur, si elle est disponible.','system'),
  livdel:E('Ouvre la confirmation de retrait de cette livrée.','danger'),
  livforget:E('Retire la référence à cette livrée personnelle.','danger'),
  livrestore:E('Réaffiche une livrée précédemment retirée.','local'),
  livshare:E('Partage la livrée sélectionnée selon les autorisations de la compagnie.','server'),
  livunshare:E('Retire le partage de cette livrée.','server'),
  'preview-local':E('Consulte l’aperçu du fichier local sélectionné.'),
  manualupd:E('Ouvre le téléchargement manuel de la mise à jour disponible.','network'),
  'setting-jump':E('Amène à la section correspondante des réglages.','local'),
  wall:E('Sélectionne un fond d’écran proposé pour le Tracker.','local'),
  wallpick:E('Sélectionne une image locale comme fond.','local'),
  star:E('Sélectionne la note attribuée à ton avis, sans l’envoyer.','local'),
  tag:E('Sélectionne un thème de ton avis.','local'),
  mprompt:E('Répond à la question de Max. Vérifie la demande affichée avant de confirmer.','prepare'),
  facancel:E('Annule en cours d’édition la modification du programme.','local'),
  faedit:E('Ouvre le formulaire de modification du vol sélectionné.'),
  faday:E('Sélectionne un jour d’exploitation pour le vol.','local'),
  fasave:E('Enregistre la modification du catalogue officiel de vols.','server'),
  faoff:E('Désactive ce vol du catalogue.','danger'),
  faon:E('Réactive ce vol du catalogue.','server'),
  del:E('Ouvre la suppression de l’élément sélectionné ; vérifie la confirmation.','danger'),
  drop:E('Retire l’élément de la sélection affichée.','local'),
  filter:E('Filtre les résultats de la liste sans supprimer de donnée.','local'),
  cban:E('Direction : exclut le pilote concerné du chat selon les vérifications disponibles.','danger'),
  cbn:E('Direction : applique une action de modération au compte sélectionné.','danger'),
  cd:E('Action de gestion du chat ; vérifie le message ou la confirmation.','server'),
  chide:E('Direction : supprime ou masque le message de chat sélectionné.','danger'),
  cid:E('Ouvre le détail du message ou de son auteur.'),
  crep:E('Signale le message sélectionné à la Direction.','server')
 };
 const fields={
  sPilot:E('Nom affiché de ton pilote dans le Tracker. Les changements prennent effet à l’enregistrement.','local'),
  sSimbrief:E('Identifiant ou alias SimBrief utilisé pour importer ton dossier.','local'),
  sAzKey:E('Clé vocale Azure privée ; elle ne doit pas être partagée.','local'),
  sAzRegion:E('Région de ton service vocal Azure.','local'),
  sAzVoice:E('Voix Azure que Max utilise lorsque ce moteur est sélectionné.','local'),
  sVoiceEngine:E('Choisit le moteur de voix de Max.','local'),
  sLocalVoice:E('Choisit la voix locale installée.','local'),
  sLive:E('Autorise le partage de ta position de vol dans le réseau LAT lorsque les autres réglages le permettent.','server'),
  sDiscordFlights:E('Autorise les annonces de vols sur Discord selon tes réglages.','server'),
  sDiscord:E('Active ou désactive les fonctions Discord configurées.','local'),
  sChat:E('Autorise le chat et les synchronisations associées.','local'),
  sTray:E('Permet de minimiser le Tracker dans la zone de notification.','local'),
  sBatc:E('Active la synchronisation avec BeyondATC si disponible.','local'),
  sAnn:E('Active les annonces vocales de suivi.','local'),
  sMaxVoice:E('Active la voix de Max.','local'),
  sMaxVol:E('Règle le volume de Max.','local'),
  sVol:E('Règle le volume sonore du Tracker.','local'),
  sScenes:E('Active les vérifications automatiques des scènes.','local'),
  sCloseRex:E('Autorise le comportement configuré concernant REX.','local'),
  sHard1:E('Seuil de taux de descente à l’atterrissage utilisé par le débriefing.','local'),
  sHard2:E('Seuil supérieur de taux de descente à l’atterrissage.','local'),
  rosterManualMode:E('Passe en horaires personnalisés au lieu d’une disponibilité 24 h.','local'),
  rosterBase:E('Base ou aéroport de départ déclaré pour les jours sélectionnés.','local'),
  rosterStart:E('Heure de début de disponibilité en UTC.','local'),
  rosterEnd:E('Heure de fin de disponibilité en UTC.','local'),
  rosterFirst:E('Premier jour du calcul prévisionnel Direction.','local'),
  rosterLast:E('Dernier jour du calcul prévisionnel Direction.','local'),
  servicePresentation:E('Règle le repère indicatif de présentation avant le départ. Ce n’est pas une clairance.','local'),
  serviceAircraft:E('Choisit un avion en mode manuel uniquement.','local'),
  navSearch:E('Tape un mot-clé pour retrouver une rubrique du Tracker.','local')
 };
 function describeSpec(spec={}){
  const d=spec.data||{},label=String(spec.label||'').replace(/\s+/g,' ').trim().slice(0,120),title=label||spec.id||'Commande';
  let found=spec.custom?E(String(spec.custom).slice(0,500),'unknown'):ids[spec.id]||fields[spec.id];
  for(const key of ['lat-open','goto','gotab','tab-open','modern-tab','tab'])if(!found&&d[key])found=nav[d[key]];
  if(!found&&d.roster)found=roster[d.roster];
  if(!found&&d.assign)found=assign[d.assign];
  if(!found&&d['auto-programme'])found=programme[d['auto-programme']];
  if(!found&&d.hgadm)found=({end_maint:E('Direction : termine une maintenance enregistrée pour cet avion.','server'),move:E('Direction : change la position enregistrée de cet avion. Confirme seulement sa position réelle.','danger'),retire:E('Direction : retire cet avion des appareils actifs de la flotte.','danger'),restore:E('Direction : remet cet avion dans les appareils actifs.','server'),livery:E('Direction : associe une livrée de compagnie à cet appareil.','server'),add:E('Direction : enregistre l’immatriculation et le type du nouvel appareil dans la flotte.','server')})[d.hgadm];
  if(!found)for(const key of Object.keys(data))if(Object.prototype.hasOwnProperty.call(d,key)){found=data[key];break;}
  if(!found&&spec.tag==='summary')found=E('Ouvre ou replie cette rubrique pour consulter les informations et outils qu’elle contient.');
  if(!found&&['input','select','textarea'].includes(spec.tag))found=E('Ce champ permet de renseigner « '+title+' ». Vérifie le contexte puis enregistre si le formulaire le demande.','local');
  if(!found&&/^(fermer|annuler|plus tard)$/i.test(label))found=E('Ferme ou quitte cette boîte de dialogue sans lancer la commande principale.');
  if(!found&&/actualiser|rafraîchir/i.test(label))found=E('Relit ou actualise les informations de cette rubrique. Les commandes de modification sont séparées.');
  if(!found&&spec.tag==='a')found=E('Ouvre le lien associé lorsque tu quittes le mode aide.','network');
  if(!found)found=E('Cette commande appartient à « '+(spec.screen||'Tracker')+' ». Son effet exact n’est pas encore détaillé ; vérifie le libellé et les confirmations.','unknown');
  return {...found,title,effect:effects[found.kind]||effects.unknown,disabled:!!spec.disabled,navigation:!!(d['lat-open']||d.goto||d.gotab||d['tab-open'])&&found.kind==='view',known:found.kind!=='unknown'};
 }
 function mount(w){
  const doc=w.document,$=id=>doc.getElementById(id);
  const toggle=$('latHelpToggle'),panel=$('latHelpPanel'),close=$('latHelpClose'),go=$('latHelpOpenScreen');if(!toggle||!panel||!close||!go)return;
  const selector='button,a[href],summary,select,input,textarea,[role="button"],[data-lat-open],[data-goto],[data-gotab],[data-tab-open],[data-hg-preview],[data-livesel],[data-adstrack]';
  let active=false,highlight=null,last=null,original=panel.parentNode;
  const elementFrom=t=>{
   if(!t?.closest||t.closest('#latHelpPanel')||t.closest('#latHelpToggle'))return null;
   const control=t.closest(selector);
   if(control)return control;
   const label=t.closest('label');return label?.control||null;
  };
  function bindPanel(){const dialogs=Array.from(doc.querySelectorAll('dialog[open]'));const host=dialogs.at(-1)||original;if(panel.parentNode!==host)host.append(panel);}
  function clear(){if(highlight)highlight.classList.remove('lat-help-highlight');highlight=null;last=null;go.hidden=true;}
  function setMode(on){active=!!on;toggle.setAttribute('aria-pressed',String(active));toggle.setAttribute('aria-label',active?'Quitter le mode aide (F1)':'Activer le mode aide (F1)');doc.body.classList.toggle('lat-help-mode',active);panel.hidden=!active;clear();panel.classList.remove('lat-help-left');if(active){bindPanel();$('latHelpEffect').textContent='DÉCOUVERTE';$('latHelpTitle').textContent='Découvre ton Tracker';$('latHelpDescription').textContent='Pointe une commande, une rubrique ou un champ pour voir ce qu’il fait.';$('latHelpNote').textContent='Le clic reste sans action tant que le mode aide est actif.';}else{if(panel.parentNode!==original)original.append(panel);}}
  function getSpec(el){const data={};for(const a of el.attributes)if(a.name.startsWith('data-'))data[a.name.slice(5)]=a.value;const label=el.getAttribute('aria-label')||el.getAttribute('title')||el.labels?.[0]?.textContent||el.textContent||el.getAttribute('placeholder')||el.id;return {id:el.id,label,custom:el.getAttribute('data-help-description'),data,tag:el.localName,type:el.type,disabled:el.disabled||el.getAttribute('aria-disabled')==='true',screen:doc.querySelector('.tab.on>.top h1')?.textContent};}
  function show(el){
   if(!active||!el||!el.isConnected)return;
   bindPanel();if(highlight&&highlight!==el)highlight.classList.remove('lat-help-highlight');highlight=el;el.classList.add('lat-help-highlight');last=el;
   const r=describeSpec(getSpec(el));$('latHelpEffect').textContent=r.effect;$('latHelpEffect').dataset.kind=r.kind;$('latHelpTitle').textContent=r.title;$('latHelpDescription').textContent=r.detail;$('latHelpNote').textContent=r.disabled?'Commande actuellement indisponible.':'Aucune action exécutée en mode aide.';go.hidden=!r.navigation||r.disabled;
   const rect=el.getBoundingClientRect();panel.classList.toggle('lat-help-left',rect.right>w.innerWidth*.54&&rect.bottom>w.innerHeight*.44);
  }
  toggle.addEventListener('click',()=>setMode(!active));close.addEventListener('click',()=>{setMode(false);toggle.focus();});go.addEventListener('click',()=>{const el=last;if(!el?.isConnected||!describeSpec(getSpec(el)).navigation||el.disabled)return;setMode(false);el.click();});
  w.addEventListener('pointerover',e=>{if(active&&e.isTrusted)show(elementFrom(e.target));},true);
  w.addEventListener('focusin',e=>{if(active&&e.isTrusted)show(elementFrom(e.target));},true);
  function intercept(e){if(!active||!e.isTrusted)return;const el=elementFrom(e.target);if(!el){if(e.type==='submit'){e.preventDefault();e.stopImmediatePropagation();}return;}e.preventDefault();e.stopImmediatePropagation();show(el);}
  for(const event of ['pointerdown','mousedown','mouseup','pointerup','click','dblclick','auxclick','contextmenu','beforeinput','submit'])w.addEventListener(event,intercept,true);
  w.addEventListener('wheel',e=>{if(active&&e.isTrusted&&e.target.closest?.('input,select'))intercept(e);},{capture:true,passive:false});
  w.addEventListener('keydown',e=>{
   if(e.key==='F1'){e.preventDefault();e.stopImmediatePropagation();setMode(!active);return;}
   if(!active||!e.isTrusted)return;
   if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();setMode(false);toggle.focus();return;}
   if(e.key==='Tab'||e.target.closest?.('#latHelpPanel,#latHelpToggle'))return;
   const el=elementFrom(e.target);
   if(el&&(['Enter',' ','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End','Backspace','Delete'].includes(e.key)||['input','select','textarea'].includes(el.localName))||(e.key.toLowerCase()==='k'&&(e.ctrlKey||e.metaKey))){e.preventDefault();e.stopImmediatePropagation();if(el)show(el);}
  },true);
  return {isActive:()=>active};
 }
 return {describeSpec,mount};
});
