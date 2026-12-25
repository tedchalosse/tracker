-- LAT Tracker 2.0.0 — contrôle agrégé avant diffusion, LECTURE SEULE.
-- Aucun nom, immatriculation, numéro de vol ni position ne sera affiché.
-- Les anciens Trackers publient leur présence Realtime sans table persistante.
-- Cette lecture ne prouve donc JAMAIS qu'aucun pilote ne vole (hors ligne,
-- partage désactivé, ancien client ou présence Realtime non visible via SQL).
WITH instant AS (SELECT now() AS t),
air AS (
 SELECT count(*) FILTER(WHERE h.seen_at BETWEEN t-interval '3 minutes' AND t+interval '15 seconds') AS frais,
        count(*) FILTER(WHERE h.seen_at < t-interval '3 minutes' AND h.seen_at >= t-interval '6 hours') AS recents_perdus,
        count(*) FILTER(WHERE h.seen_at > t+interval '15 seconds') AS horloge_incertaine
 FROM public.lat_discord_airborne h CROSS JOIN instant
),
reservation AS (
 SELECT count(*) FILTER(WHERE b.until>t) AS ouvertes,
        count(*) FILTER(WHERE b.until<=t AND b.until>t-interval '6 hours') AS expirees_recentes
 FROM public.aircraft_bookings b CROSS JOIN instant WHERE b.kind='vol'
),
affectation AS (
 SELECT count(*) AS fenetre_en_cours
 FROM public.lat_assignments a CROSS JOIN instant
 WHERE a.state='planned' AND a.dep_at<=t AND a.arr_at>t
)
SELECT to_char(t AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS')||'Z' AS contrôlé_utc,
 frais AS présence_vol_fraîche,recents_perdus AS présence_récente_perdue,
 horloge_incertaine,ouvertes AS réservations_ouvertes,
 expirees_recentes AS réservations_expirées_récentes,
 fenetre_en_cours AS affectations_créneau_en_cours,
 CASE WHEN frais>0 THEN 'ATTENDRE : présence de vol récente détectée'
      WHEN recents_perdus+horloge_incertaine+ouvertes+expirees_recentes+fenetre_en_cours>0
        THEN 'A VERIFIER : vol ou réservation potentiellement active'
      ELSE 'AUCUN SIGNAL PERSISTANT : présence Realtime/hors ligne inconnue'
 END AS résultat
FROM instant CROSS JOIN air CROSS JOIN reservation CROSS JOIN affectation;
