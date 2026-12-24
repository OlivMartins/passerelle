# Inventaire de migration Kibana vers ClickHouse

25 objets à migrer, 24 requêtes traduites.

Non comptés (sans requête à migrer) : 1 tag, 1 config.

## Synthèse

| Type | Objets | Prêts | À vérifier | À reprendre | Non reconnus |
|---|---:|---:|---:|---:|---:|
| Vue de données | 1 | 1 | 0 | 0 | 0 |
| Recherche | 2 | 2 | 0 | 0 | 0 |
| Visualisation | 7 | 5 | 2 | 0 | 0 |
| Lens | 5 | 5 | 0 | 0 | 0 |
| Carte | 1 | 1 | 0 | 0 | 0 |
| Tableau de bord | 1 | 0 | 1 | 0 | 0 |
| Règle d’alerte | 3 | 3 | 0 | 0 | 0 |
| Règle de détection | 3 | 0 | 2 | 1 | 0 |
| Connecteur | 2 | 2 | 0 | 0 | 0 |
| **Total** | **25** | **19** | **5** | **1** | **0** |

*Prête* : traduction directe. *À vérifier* : traduite, avec un écart de comportement à confirmer. *À reprendre* : une partie ne se traduit pas et s’écrit à la main. *Non reconnue* : objet que Passerelle ne lit pas.

## Principaux points à reprendre

| Point | Objets |
|---|---:|
| règle de détection eql | 1 |

## Tableaux de bord

| Tableau de bord | Panneaux | Verdict |
|---|---:|---|
| Supervision du site web | 11 | à vérifier |

## Objets

| Type | Objet | Nature | Verdict |
|---|---|---|---|
| Vue de données | logs-web-* | champ de temps @timestamp | prête |
| Recherche | Enquête délais d’attente | Discover, 2 onglets | prête |
| Recherche | Erreurs 5xx récentes | Discover | prête |
| Visualisation | Carte des sessions (Vega) | Vega | à vérifier |
| Visualisation | Chemins en erreur | secteurs, depuis une recherche | prête |
| Visualisation | Débit sortant par hôte (TSVB) | TSVB timeseries | à vérifier |
| Visualisation | Latence moyenne et p95 par heure | courbes | prête |
| Visualisation | Mode d’emploi | Markdown | prête |
| Visualisation | Requêtes par service | barres verticales | prête |
| Visualisation | Supervision du site web › Panneau 11 | Markdown | prête |
| Lens | Erreurs : aujourd’hui contre hier | métrique | prête |
| Lens | Requêtes par seconde et par méthode | graphique XY | prête |
| Lens | Taux d’erreur (formule) | métrique | prête |
| Lens | Utilisateurs les plus actifs | tableau | prête |
| Lens | Supervision du site web › Codes d’erreur | secteurs | prête |
| Carte | Origine des visiteurs | Maps | prête |
| Tableau de bord | Supervision du site web | 11 panneaux, période now-24h → now | à vérifier |
| Règle d’alerte | Latence moyenne par service | .index-threshold | prête |
| Règle d’alerte | Pic d’erreurs 5xx | .es-query | prête |
| Règle d’alerte | Requête Elasticsearch : connexions refusées | .es-query, désactivée | prête |
| Règle de détection | Accès à l’administration | query | à vérifier |
| Règle de détection | Connexion puis export massif | eql | à reprendre |
| Règle de détection | Connexions refusées en rafale | threshold | à vérifier |
| Connecteur | Canal #web-ops | .slack | prête |
| Connecteur | Courriel de l’astreinte | .email | prête |

## Champs cités, par vue de données

- **logs-web-*** → logs.web : 18 objets. @timestamp (18), service.name (8), http.response.status_code (7), url.path (6), service.environment (4), event.duration (3), message (3), source.ip (2), user.name (2), event.category (1), event.outcome (1), host.name (1), http.request.method (1), http.response.bytes (1), statut_classe (1).

## Détail par objet

### Vue de données : logs-web-*

Prête. champ de temps @timestamp. Identifiant : `9c1f0a2e-0000-4000-8000-00000000d001`. Vue de données : logs-web-*. Table : logs.web.

**Champs calculés (1)** — prête, couverture 100 %. Renvoie 10 documents triés par timestamp (décroissant).

```sql
-- Documents
WITH
    multiIf(isNull(http.response.status_code), 'inconnu', http.response.status_code >= 500, 'erreur', 'ok') AS statut_classe
SELECT
    statut_classe
FROM logs.web
ORDER BY timestamp DESC
LIMIT 10;
```

### Recherche : Enquête délais d’attente

Prête. Discover, 2 onglets. Identifiant : `9c1f0a2e-0000-4000-8000-00000000s002`. Vue de données : logs-web-*. Table : logs.web.

**Onglet « Délais »** — prête, couverture 100 %. Sur @timestamp ≥ {{time_from}} et ≤ {{time_to}}, garde les documents où message contient « timeout » ou message contient « délai dépassé », et renvoie 100 documents triés par timestamp (décroissant).

```sql
-- Documents
SELECT
    timestamp,
    service.name,
    message
FROM logs.web
WHERE timestamp >= parseDateTime64BestEffort({time_from:String}, 3, 'UTC')
  AND timestamp <= parseDateTime64BestEffort({time_to:String}, 3, 'UTC')
  AND (hasToken(lowerUTF8(message), 'timeout') OR (hasToken(lowerUTF8(message), 'délai') AND hasToken(lowerUTF8(message), 'dépassé') AND match(message, '(?i)(?:^|[^\\p{L}\\p{N}_])délai[^\\p{L}\\p{N}]+dépassé(?:$|[^\\p{L}\\p{N}_])')))
ORDER BY timestamp DESC
LIMIT 100;
```

**Onglet « ES|QL »** — prête, couverture 100 %. 

```sql
-- ES|QL
SELECT
    count() AS n,
    service.name
FROM logs.web
WHERE timestamp >= parseDateTime64BestEffort({time_from:String}, 3, 'UTC') AND timestamp <= parseDateTime64BestEffort({time_to:String}, 3, 'UTC')
  AND http.response.status_code >= 500
GROUP BY service.name
LIMIT 1000;
```

### Recherche : Erreurs 5xx récentes

Prête. Discover. Identifiant : `9c1f0a2e-0000-4000-8000-00000000s001`. Vue de données : logs-web-*. Table : logs.web. Utilisé par 1 tableau de bord.

**Documents** — prête, couverture 100 %. Sur @timestamp ≥ {{time_from}} et ≤ {{time_to}}, garde les documents où http.response.status_code ≥ 500, service.name = checkout, sauf url.path = /health, et renvoie 500 documents triés par timestamp (décroissant).

```sql
-- Documents
SELECT
    timestamp,
    service.name,
    url.path,
    http.response.status_code,
    message
FROM logs.web
WHERE timestamp >= parseDateTime64BestEffort({time_from:String}, 3, 'UTC')
  AND timestamp <= parseDateTime64BestEffort({time_to:String}, 3, 'UTC')
  AND http.response.status_code >= 500
  AND url.path != '/health'
  AND service.name = 'checkout'
ORDER BY timestamp DESC
LIMIT 500;
```

### Visualisation : Carte des sessions (Vega)

À vérifier. Vega. Identifiant : `9c1f0a2e-0000-4000-8000-00000000v005`. Vue de données : logs-web-*. Table : logs.web.

À vérifier :
- **dessin Vega** : Les données de la spécification sont traduites, une requête par source. Le dessin lui-même se garde tel quel dans un outil qui lit Vega (Grafana, avec le greffon Vega) : remplacez chaque source « url » par le résultat de sa requête. Le rendu de Passerelle montre les données, pas le dessin.

**Source 1** — prête, couverture 100 %. Sur @timestamp ≥ {{time_from}} et ≤ {{time_to}}, regroupe par service.name (10 premiers).

```sql
-- Agrégation services
SELECT
    service.name AS services,
    count() AS doc_count
FROM logs.web
WHERE timestamp >= parseDateTime64BestEffort({time_from:String}, 3, 'UTC')
  AND timestamp <= parseDateTime64BestEffort({time_to:String}, 3, 'UTC')
GROUP BY services
ORDER BY doc_count DESC, services ASC
LIMIT 10;
```

### Visualisation : Chemins en erreur

Prête. secteurs, depuis une recherche. Identifiant : `9c1f0a2e-0000-4000-8000-00000000v003`. Vue de données : logs-web-*. Table : logs.web. Utilisé par 1 tableau de bord.

**Requête** — prête, couverture 100 %. Sur @timestamp ≥ {{time_from}} et ≤ {{time_to}}, garde les documents où http.response.status_code ≥ 500, service.name = checkout, sauf url.path = /health, puis regroupe par url.path (10 premiers).

```sql
-- Agrégation url_path
SELECT
    url.path AS url_path,
    count() AS doc_count
FROM logs.web
WHERE timestamp >= parseDateTime64BestEffort({time_from:String}, 3, 'UTC')
  AND timestamp <= parseDateTime64BestEffort({time_to:String}, 3, 'UTC')
  AND http.response.status_code >= 500
  AND url.path != '/health'
  AND service.name = 'checkout'
GROUP BY url_path
ORDER BY doc_count DESC, url_path ASC
LIMIT 10;
```

### Visualisation : Débit sortant par hôte (TSVB)

À vérifier. TSVB timeseries. Identifiant : `9c1f0a2e-0000-4000-8000-00000000v004`. Vue de données : logs-web-*. Table : logs.web. Utilisé par 1 tableau de bord.

À vérifier :
- **intervalle automatique** : Kibana calcule l’intervalle d’après la période affichée. La traduction retient 30m, l’intervalle de la période par défaut du tableau de bord (1 j) ; dans Grafana, $__interval le recalcule à chaque affichage.
- **dernière tranche écartée (TSVB)** : TSVB masque par défaut la dernière tranche, incomplète ; le SQL la renvoie.

**Octets par tranche** — prête, couverture 100 %. Sur @timestamp ≥ {{time_from}} et ≤ {{time_to}}, garde les documents où service.environment = production, puis regroupe par host.name (5 premiers), puis par tranche de 30 min, avec somme de http.response.bytes, somme de http.response.bytes.

```sql
-- Agrégation host_name
SELECT
    host.name AS host_name,
    count() AS doc_count,
    sum(http.response.bytes) AS ordre_sum
FROM logs.web
WHERE timestamp >= parseDateTime64BestEffort({time_from:String}, 3, 'UTC')
  AND timestamp <= parseDateTime64BestEffort({time_to:String}, 3, 'UTC')
  AND service.environment = 'production'
GROUP BY host_name
ORDER BY ordre_sum DESC, host_name ASC
LIMIT 5;

-- Agrégation host_name › periode
WITH
    base AS (
        SELECT
            *
        FROM logs.web
        WHERE timestamp >= parseDateTime64BestEffort({time_from:String}, 3, 'UTC')
          AND timestamp <= parseDateTime64BestEffort({time_to:String}, 3, 'UTC')
          AND service.environment = 'production'
    ),
    top_host_name AS (
        SELECT
            host.name AS host_name
        FROM base
        GROUP BY host_name
        ORDER BY sum(http.response.bytes) DESC, host_name ASC
        LIMIT 5
    ),
    (SELECT groupArray(host_name) FROM top_host_name) AS ordre_host_name
SELECT
    host.name AS host_name,
    toStartOfInterval(timestamp, INTERVAL 30 MINUTE, 'Europe/Paris') AS periode,
    count() AS doc_count,
    sum(http.response.bytes) AS sum
FROM base
WHERE host.name IN (SELECT arrayJoin(ordre_host_name))
GROUP BY host_name, periode
ORDER BY indexOf(ordre_host_name, host_name), host_name, periode ASC WITH FILL
    FROM toStartOfInterval(parseDateTime64BestEffort({time_from:String}, 3, 'Europe/Paris'), INTERVAL 30 MINUTE, 'Europe/Paris')
    TO toStartOfInterval(parseDateTime64BestEffort({time_to:String}, 3, 'Europe/Paris'), INTERVAL 30 MINUTE, 'Europe/Paris') + INTERVAL 30 MINUTE
    STEP INTERVAL 30 MINUTE;
```

**Taux d’erreur** — à vérifier, couverture 100 %. Sur @timestamp ≥ {{time_from}} et ≤ {{time_to}}, garde les documents où service.environment = production, puis regroupe par tranche de 30 min.

- À vérifier : **Tranches vides non comblées (periode)** — Avec un pipeline d’agrégation, les tranches sans document ne sont pas ajoutées : le calcul porte sur les tranches présentes, alors qu’Elasticsearch compte aussi les tranches vides.

```sql
-- Agrégation periode
SELECT
    toStartOfInterval(timestamp, INTERVAL 30 MINUTE, 'Europe/Paris') AS periode,
    count() AS doc_count,
    countIf(http.response.status_code >= 500) AS numerateur_doc_count,
    countIf(1) AS denominateur_doc_count,
    if(denominateur_doc_count > 0, numerateur_doc_count / denominateur_doc_count, 0) AS filter_ratio
FROM logs.web
WHERE timestamp >= parseDateTime64BestEffort({time_from:String}, 3, 'UTC')
  AND timestamp <= parseDateTime64BestEffort({time_to:String}, 3, 'UTC')
  AND service.environment = 'production'
GROUP BY periode
ORDER BY periode ASC;
```

### Visualisation : Latence moyenne et p95 par heure

Prête. courbes. Identifiant : `9c1f0a2e-0000-4000-8000-00000000v002`. Vue de données : logs-web-*. Table : logs.web. Utilisé par 1 tableau de bord.

**Requête** — prête, couverture 100 %. Sur @timestamp ≥ {{time_from}} et ≤ {{time_to}}, garde les documents où service.name = checkout ou service.name = panier, puis regroupe par heure, avec moyenne de event.duration, percentiles de event.duration.

```sql
-- Agrégation periode
SELECT
    toStartOfHour(timestamp, 'Europe/Paris') AS periode,
    count() AS doc_count,
    avg(toFloat64(event.duration)) AS Latence_moyenne,
    quantilesTDigest(0.95)(event.duration) AS percentiles_event_duration
FROM logs.web
WHERE timestamp >= parseDateTime64BestEffort({time_from:String}, 3, 'UTC')
  AND timestamp <= parseDateTime64BestEffort({time_to:String}, 3, 'UTC')
  AND service.name IN ('checkout', 'panier')
GROUP BY periode
ORDER BY periode ASC;
```

### Visualisation : Mode d’emploi

Prête. Markdown. Identifiant : `9c1f0a2e-0000-4000-8000-00000000v006`.

### Visualisation : Requêtes par service

Prête. barres verticales. Identifiant : `9c1f0a2e-0000-4000-8000-00000000v001`. Vue de données : logs-web-*. Table : logs.web. Utilisé par 1 tableau de bord.

**Requête** — prête, couverture 100 %. Sur @timestamp ≥ {{time_from}} et ≤ {{time_to}}, regroupe par tranche dont la durée suit la période, puis par service.name (5 premiers).

```sql
-- Agrégation periode › service_name
WITH
    dateDiff('millisecond', parseDateTime64BestEffort({time_from:String}, 3, 'Europe/Paris'), parseDateTime64BestEffort({time_to:String}, 3, 'Europe/Paris')) AS duree,
    multiIf(duree < 250000, 1, duree < 375000, 5, duree < 750000, 10, duree < 2250000, 30, duree < 9000000, 60, duree < 27000000, 300, duree < 60000000, 600, duree < 135000000, 1800, duree < 360000000, 3600, duree < 1080000000, 10800, duree < 4320000000, 43200, 86400) AS pas,
    base AS (
        SELECT
            *
        FROM logs.web
        WHERE timestamp >= parseDateTime64BestEffort({time_from:String}, 3, 'UTC')
          AND timestamp <= parseDateTime64BestEffort({time_to:String}, 3, 'UTC')
    ),
    top_service_name AS (
        SELECT
            multiIf(pas < 3600, toStartOfInterval(timestamp, toIntervalSecond(pas), 'Europe/Paris'), pas = 86400, toStartOfDay(timestamp, 'Europe/Paris'), toStartOfInterval(timestamp, toIntervalHour(greatest(1, intDiv(pas, 3600))), 'Europe/Paris')) AS periode,
            service.name AS service_name
        FROM base
        GROUP BY periode, service_name
        ORDER BY count() DESC, service_name ASC
        LIMIT 5 BY periode
    ),
    (SELECT groupArray((periode, service_name)) FROM top_service_name) AS ordre_service_name
SELECT
    multiIf(pas < 3600, toStartOfInterval(timestamp, toIntervalSecond(pas), 'Europe/Paris'), pas = 86400, toStartOfDay(timestamp, 'Europe/Paris'), toStartOfInterval(timestamp, toIntervalHour(greatest(1, intDiv(pas, 3600))), 'Europe/Paris')) AS periode,
    if(has(ordre_service_name, (periode, service.name)), service.name, 'Autres') AS service_name,
    count() AS doc_count
FROM base
GROUP BY periode, service_name
ORDER BY periode ASC, indexOf(ordre_service_name, (periode, service_name)) = 0, indexOf(ordre_service_name, (periode, service_name)), service_name;
```

### Visualisation : Supervision du site web › Panneau 11

Prête. Markdown. Identifiant : `9c1f0a2e-0000-4000-8000-00000000d101/pv2`.

### Lens : Erreurs : aujourd’hui contre hier

Prête. métrique. Identifiant : `9c1f0a2e-0000-4000-8000-00000000l004`. Vue de données : logs-web-*. Table : logs.web. Utilisé par 1 tableau de bord.

**Requête** — prête, couverture 100 %. Sur @timestamp ≥ {{time_from}} et ≤ {{time_to}}, garde les documents où http.response.status_code ≥ 500.

```sql
-- Comptage
SELECT
    count() AS count
FROM logs.web
WHERE timestamp >= parseDateTime64BestEffort({time_from:String}, 3, 'UTC')
  AND timestamp <= parseDateTime64BestEffort({time_to:String}, 3, 'UTC')
  AND http.response.status_code >= 500;
```

**Requête, période décalée de 1d** — prête, couverture 100 %. Sur @timestamp ≥ {{time_from}}||-1d et ≤ {{time_to}}||-1d, garde les documents où http.response.status_code ≥ 500.

```sql
-- Comptage
SELECT
    count() AS count
FROM logs.web
WHERE timestamp >= parseDateTime64BestEffort({time_from:String}, 3, 'UTC') - INTERVAL 1 DAY
  AND timestamp <= parseDateTime64BestEffort({time_to:String}, 3, 'UTC') - INTERVAL 1 DAY
  AND http.response.status_code >= 500;
```

### Lens : Requêtes par seconde et par méthode

Prête. graphique XY. Identifiant : `9c1f0a2e-0000-4000-8000-00000000l001`. Vue de données : logs-web-*. Table : logs.web. Utilisé par 1 tableau de bord.

**Requête** — prête, couverture 100 %. Sur @timestamp ≥ {{time_from}} et ≤ {{time_to}}, regroupe par tranche dont la durée suit la période, puis par http.request.method (4 premiers).

```sql
-- Agrégation periode › http_request_method
WITH
    dateDiff('millisecond', parseDateTime64BestEffort({time_from:String}, 3, 'Europe/Paris'), parseDateTime64BestEffort({time_to:String}, 3, 'Europe/Paris')) AS duree,
    multiIf(duree < 250000, 1, duree < 375000, 5, duree < 750000, 10, duree < 2250000, 30, duree < 9000000, 60, duree < 27000000, 300, duree < 60000000, 600, duree < 135000000, 1800, duree < 360000000, 3600, duree < 1080000000, 10800, duree < 4320000000, 43200, 86400) AS pas,
    base AS (
        SELECT
            *
        FROM logs.web
        WHERE timestamp >= parseDateTime64BestEffort({time_from:String}, 3, 'UTC')
          AND timestamp <= parseDateTime64BestEffort({time_to:String}, 3, 'UTC')
    ),
    top_http_request_method AS (
        SELECT
            multiIf(pas < 3600, toStartOfInterval(timestamp, toIntervalSecond(pas), 'Europe/Paris'), pas = 86400, toStartOfDay(timestamp, 'Europe/Paris'), toStartOfInterval(timestamp, toIntervalHour(greatest(1, intDiv(pas, 3600))), 'Europe/Paris')) AS periode,
            http.request.method AS http_request_method
        FROM base
        GROUP BY periode, http_request_method
        ORDER BY count() DESC, http_request_method ASC
        LIMIT 4 BY periode
    ),
    (SELECT groupArray((periode, http_request_method)) FROM top_http_request_method) AS ordre_http_request_method,
    lignes AS (
        SELECT
            multiIf(pas < 3600, toStartOfInterval(timestamp, toIntervalSecond(pas), 'Europe/Paris'), pas = 86400, toStartOfDay(timestamp, 'Europe/Paris'), toStartOfInterval(timestamp, toIntervalHour(greatest(1, intDiv(pas, 3600))), 'Europe/Paris')) AS periode,
            if(has(ordre_http_request_method, (periode, http.request.method)), http.request.method, 'Autre') AS http_request_method,
            count() AS doc_count
        FROM base
        GROUP BY periode, http_request_method
    )
SELECT
    periode,
    http_request_method,
    nullIf(doc_count, 0) / nullIf((least(toUnixTimestamp64Milli(toDateTime64(periode + toIntervalSecond(pas), 3)), toUnixTimestamp64Milli(toDateTime64(parseDateTime64BestEffort({time_to:String}, 3, 'UTC'), 3))) - greatest(toUnixTimestamp64Milli(toDateTime64(periode, 3)), toUnixTimestamp64Milli(toDateTime64(parseDateTime64BestEffort({time_from:String}, 3, 'UTC'), 3)))) / 1000, 0) AS Requetes_par_seconde_2
FROM lignes
ORDER BY periode ASC, indexOf(ordre_http_request_method, (periode, http_request_method)) = 0, indexOf(ordre_http_request_method, (periode, http_request_method)), http_request_method;
```

### Lens : Taux d’erreur (formule)

Prête. métrique. Identifiant : `9c1f0a2e-0000-4000-8000-00000000l002`. Vue de données : logs-web-*. Table : logs.web. Utilisé par 1 tableau de bord.

**Requête** — prête, couverture 100 %. Sur @timestamp ≥ {{time_from}} et ≤ {{time_to}}, renvoie tous les documents.

```sql
-- Mesures globales
WITH
    lignes AS (
        SELECT
            count() AS doc_count,
            countIf(http.response.status_code >= 500) AS filtre_Taux_d_erreur_1_doc_count
        FROM logs.web
        WHERE timestamp >= parseDateTime64BestEffort({time_from:String}, 3, 'UTC')
          AND timestamp <= parseDateTime64BestEffort({time_to:String}, 3, 'UTC')
    )
SELECT
    filtre_Taux_d_erreur_1_doc_count / nullIf(doc_count, 0) AS Taux_d_erreur
FROM lignes;
```

### Lens : Utilisateurs les plus actifs

Prête. tableau. Identifiant : `9c1f0a2e-0000-4000-8000-00000000l003`. Vue de données : logs-web-*. Table : logs.web. Utilisé par 1 tableau de bord.

**Requête** — prête, couverture 100 %. Sur @timestamp ≥ {{time_from}} et ≤ {{time_to}}, écarte user.name = -, puis regroupe par user.name (10 premiers), avec nombre distinct de source.ip, dernière valeur de ?.

```sql
-- Agrégation user_name
SELECT
    user.name AS user_name,
    count() AS doc_count,
    uniq(source.ip) AS Adresses_IP_distinctes,
    argMax(url.path, timestamp) AS Dernier_chemin
FROM logs.web
WHERE timestamp >= parseDateTime64BestEffort({time_from:String}, 3, 'UTC')
  AND timestamp <= parseDateTime64BestEffort({time_to:String}, 3, 'UTC')
  AND user.name != '-'
GROUP BY user_name
ORDER BY Adresses_IP_distinctes DESC, user_name ASC
LIMIT 10;
```

### Lens : Supervision du site web › Codes d’erreur

Prête. secteurs. Identifiant : `9c1f0a2e-0000-4000-8000-00000000d101/pv1`. Vue de données : logs-web-*. Table : logs.web.

**Requête** — prête, couverture 100 %. Sur @timestamp ≥ {{time_from}} et ≤ {{time_to}}, garde les documents où service.environment = production, sauf url.path = /health, puis regroupe par plages de http.response.status_code.

```sql
-- Agrégation http_response_status_code
SELECT
    http_response_status_code,
    doc_count
FROM (
    SELECT
        [
            countIf(http.response.status_code >= 400 AND http.response.status_code < 500),
            countIf(http.response.status_code >= 500 AND http.response.status_code < 600)
        ] AS doc_count_values
    FROM logs.web
    WHERE timestamp >= parseDateTime64BestEffort({time_from:String}, 3, 'UTC')
      AND timestamp <= parseDateTime64BestEffort({time_to:String}, 3, 'UTC')
      AND service.environment = 'production'
      AND url.path != '/health'
)
ARRAY JOIN
    ['4xx', '5xx'] AS http_response_status_code,
    doc_count_values AS doc_count;
```

### Carte : Origine des visiteurs

Prête. Maps. Identifiant : `9c1f0a2e-0000-4000-8000-00000000m001`.

À noter :
- **carte sans données** : Aucune couche de cette carte ne lit Elasticsearch : il n’y a pas de requête à traduire.

### Tableau de bord : Supervision du site web

À vérifier. 11 panneaux, période now-24h → now. Identifiant : `9c1f0a2e-0000-4000-8000-00000000d101`. Vue de données : logs-web-*. Table : logs.web.

À vérifier :
- **filtre commun du tableau de bord** : Le tableau de bord ajoute sa requête et ses filtres à chaque panneau. Ils sont inclus dans le SQL des panneaux par valeur ; pour les panneaux par référence, ajoutez la condition ci-dessous à leur requête (ou recréez-la en variable).

**Filtre commun** — prête, couverture 100 %. Garde les documents où service.environment = production, sauf url.path = /health.

```sql
-- Comptage
SELECT
    count() AS count
FROM logs.web
WHERE service.environment = 'production'
  AND url.path != '/health';
```

**Contrôle « Service »** — prête, couverture 100 %. Sur @timestamp ≥ {{time_from}} et ≤ {{time_to}}, regroupe par service.name (100 premiers).

```sql
-- Agrégation valeurs
SELECT
    service.name AS valeurs,
    count() AS doc_count
FROM logs.web
WHERE timestamp >= parseDateTime64BestEffort({time_from:String}, 3, 'UTC')
  AND timestamp <= parseDateTime64BestEffort({time_to:String}, 3, 'UTC')
GROUP BY valeurs
ORDER BY doc_count DESC, valeurs ASC
LIMIT 100;
```

**Contrôle « Durée »** — prête, couverture 100 %. Sur @timestamp ≥ {{time_from}} et ≤ {{time_to}}, calcule minimum de event.duration, maximum de event.duration.

```sql
-- Mesures globales
SELECT
    minOrNull(event.duration) AS minimum,
    maxOrNull(event.duration) AS maximum
FROM logs.web
WHERE timestamp >= parseDateTime64BestEffort({time_from:String}, 3, 'UTC')
  AND timestamp <= parseDateTime64BestEffort({time_to:String}, 3, 'UTC');
```

### Règle d’alerte : Latence moyenne par service

Prête. .index-threshold. Identifiant : `9c1f0a2e-0000-4000-8000-00000000r002`. Vue de données : logs-web-*. Table : logs.web.

À noter :
- **planification** : La règle s’évalue toutes les 5m : à reproduire dans l’outil cible.

**Condition** — prête, couverture 100 %. Sur les 15 dernières minutes, garde les documents où service.environment = production, puis regroupe par service.name (5 premiers), avec moyenne de event.duration.

```sql
-- Agrégation groupe, avec la décision de la règle
SELECT
    *,
    valeur > 500000000 AS declenchee
FROM
(
    SELECT
        service.name AS groupe,
        count() AS doc_count,
        avg(toFloat64(event.duration)) AS valeur
    FROM logs.web
    WHERE service.environment = 'production'
      AND timestamp >= now() - INTERVAL 15 MINUTE
    GROUP BY groupe
    ORDER BY valeur DESC, groupe ASC
    LIMIT 5
);
```

### Règle d’alerte : Pic d’erreurs 5xx

Prête. .es-query. Identifiant : `9c1f0a2e-0000-4000-8000-00000000r001`. Vue de données : logs-web-*. Table : logs.web.

À noter :
- **2 actions à recréer** : Notifications (.email, .slack) à recréer dans l’outil d’alerte cible, avec la planification « toutes les 1m ».

**Condition** — prête, couverture 100 %. Sur les 5 dernières minutes, garde les documents où http.response.status_code ≥ 500.

```sql
-- Comptage, avec la décision de la règle
SELECT
    *,
    count > 100 AS declenchee
FROM
(
    SELECT
        count() AS count
    FROM logs.web
    WHERE http.response.status_code >= 500
      AND timestamp >= now() - INTERVAL 5 MINUTE
);
```

### Règle d’alerte : Requête Elasticsearch : connexions refusées

Prête. .es-query, désactivée. Identifiant : `9c1f0a2e-0000-4000-8000-00000000r003`. Vue de données : logs-web-*. Table : logs.web.

À noter :
- **planification** : La règle s’évalue toutes les 5m : à reproduire dans l’outil cible.

**Condition** — prête, couverture 100 %. Sur les 10 dernières minutes, garde les documents où message contient « connection refused ».

```sql
-- Comptage, avec la décision de la règle
SELECT
    *,
    count > 0 AS declenchee
FROM
(
    SELECT
        count() AS count
    FROM logs.web
    WHERE hasToken(lowerUTF8(message), 'connection')
      AND hasToken(lowerUTF8(message), 'refused')
      AND match(message, '(?i)(?:^|[^\\p{L}\\p{N}_])connection[^\\p{L}\\p{N}]+refused(?:$|[^\\p{L}\\p{N}_])')
      AND timestamp >= now() - INTERVAL 10 MINUTE
);
```

### Règle de détection : Accès à l’administration

À vérifier. query. Identifiant : `web-admin-access`. Vue de données : logs-web-*. Table : logs.web.

À vérifier :
- **logique de détection à recréer** : Planification (5m), gravité, suppression des doublons et création des signaux se recréent dans l’outil cible ; la requête est traduite.

**Détection** — prête, couverture 100 %. Sur les 6 dernières minutes, garde les documents où url.path ~ /admin*, sauf user.name = admin ou user.name = ops, et renvoie 100 documents triés par timestamp (décroissant).

```sql
-- Documents
SELECT
    *
FROM logs.web
WHERE startsWith(url.path, '/admin')
  AND user.name NOT IN ('admin', 'ops')
  AND timestamp >= now() - INTERVAL 6 MINUTE
ORDER BY timestamp DESC
LIMIT 100;
```

### Règle de détection : Connexion puis export massif

À reprendre. eql. Identifiant : `web-sequence`.

À reprendre :
- **règle de détection eql** : Une séquence EQL se réécrit dans l’outil cible. Requête : sequence by user.name [authentication where event.outcome == "success"] [web where url.path : "/export*"]

### Règle de détection : Connexions refusées en rafale

À vérifier. threshold. Identifiant : `web-brute-force`. Vue de données : logs-web-*. Table : logs.web.

À vérifier :
- **logique de détection à recréer** : Planification (5m), gravité, suppression des doublons et création des signaux se recréent dans l’outil cible ; la requête est traduite.

**Détection** — prête, couverture 100 %. Sur les 6 dernières minutes, garde les documents où event.category = authentication, event.outcome = failure, puis regroupe par source.ip (100 premiers).

```sql
-- Agrégation groupe
SELECT
    source.ip AS groupe,
    count() AS doc_count
FROM logs.web
WHERE event.category = 'authentication'
  AND event.outcome = 'failure'
  AND timestamp >= now() - INTERVAL 6 MINUTE
GROUP BY groupe
HAVING doc_count >= 20
ORDER BY doc_count DESC, groupe ASC
LIMIT 100;
```

### Connecteur : Canal #web-ops

Prête. .slack. Identifiant : `9c1f0a2e-0000-4000-8000-00000000a002`.

À noter :
- **connecteur à recréer** : Le connecteur .slack (destination des notifications) se recrée dans l’outil d’alerte cible ; ses secrets ne sont pas exportés.

### Connecteur : Courriel de l’astreinte

Prête. .email. Identifiant : `9c1f0a2e-0000-4000-8000-00000000a001`.

À noter :
- **connecteur à recréer** : Le connecteur .email (destination des notifications) se recrée dans l’outil d’alerte cible ; ses secrets ne sont pas exportés.
