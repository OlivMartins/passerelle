-- Couverture : 9 directs, 0 à vérifier, 0 à reprendre

-- Agrégation par_service
SELECT
    service.name AS par_service,
    count() AS doc_count,
    uniq(client.ip) AS clients_uniques
FROM logs.events
WHERE timestamp >= now() - INTERVAL 24 HOUR
  AND timestamp <= now()
  AND http.response.status_code >= 500
  AND service.name IN ('checkout', 'payment', 'cart')
  AND (env != 'staging' OR env IS NULL)
  AND isNotNull(service.name)
GROUP BY par_service
ORDER BY doc_count DESC, par_service ASC
LIMIT 10;

-- Agrégation par_service › par_heure
WITH
    base AS (
        SELECT
            *
        FROM logs.events
        WHERE timestamp >= now() - INTERVAL 24 HOUR
          AND timestamp <= now()
          AND http.response.status_code >= 500
          AND service.name IN ('checkout', 'payment', 'cart')
          AND (env != 'staging' OR env IS NULL)
    ),
    top_par_service AS (
        SELECT
            service.name AS par_service
        FROM base
        WHERE isNotNull(service.name)
        GROUP BY par_service
        ORDER BY count() DESC, par_service ASC
        LIMIT 10
    ),
    (SELECT groupArray(par_service) FROM top_par_service) AS ordre_par_service
SELECT
    service.name AS par_service,
    toStartOfInterval(timestamp, INTERVAL 1 HOUR, 'Europe/Paris') AS par_heure,
    count() AS doc_count,
    arrayMap(v -> if(isNaN(v), NULL, v), quantilesTDigest(0.95)(latency_ms)) AS latence_p95,
    avgOrNull(toFloat64(latency_ms)) AS latence_moy
FROM base
WHERE isNotNull(service.name)
  AND service.name IN (SELECT arrayJoin(ordre_par_service))
GROUP BY par_service, par_heure
ORDER BY indexOf(ordre_par_service, par_service), par_service, par_heure ASC WITH FILL STEP INTERVAL 1 HOUR;
