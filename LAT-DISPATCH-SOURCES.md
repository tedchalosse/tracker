# LAT Dispatch (simulation uniquement)
Version prototype Test.29. Le dossier est généré localement à partir du secteur LAT réservé.
- Flight Plan Database : GET /search/plans et GET /plan/{id}, aucune création/publication, aucune clé ni donnée pilote transmise. Attribution et cycle source visibles ; ne constitue pas un AIRAC actuel ni une validation des restrictions, SID/STAR, procédures ou NOTAM. https://flightplandatabase.com/dev/api et https://flightplandatabase.com/tos
- NOAA Aviation Weather Center : METAR/TAF exacts pour départ/arrivée, observations récentes et prévisions couvrant les heures prévues. https://aviationweather.gov/data/api/
- MSFS : import local explicite d'un fichier PLN IFR, conforme au secteur, texte conservé si les coordonnées ne sont pas incluses. Pas de copie d'une base Navigraph. https://docs.flightsimulator.com/msfs2024/retail/content-configuration/mission-xml-files/efb-flight-plan-xml-pln-file-properties/
- Estimation carburant : médiane des relevés personnels du même type et durées comparables. Pas de valeur si moins de trois relevés ; consommation bloc estimée hors réserves, sans calcul des masses/vents. Le pilote choisit le carburant embarqué et le niveau pour sa simulation.
- Si les sources ne répondent pas, le trajet LAT reste utilisable pour suivre le vol dans MSFS, sans route IFR fictive. La distance directe est une référence géométrique.
