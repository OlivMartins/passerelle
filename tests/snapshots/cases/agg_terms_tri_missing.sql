-- Couverture : 3 directs, 0 à vérifier, 0 à reprendre

-- Agrégation svc › absent
WITH
    top_svc AS (
        SELECT
            service AS svc
        FROM logs.events
        GROUP BY svc
        ORDER BY avgIfOrNull(toFloat64(latency_ms), isNull(env)) ASC, svc ASC
        LIMIT 1
    ),
    (SELECT groupArray(svc) FROM top_svc) AS ordre_svc
SELECT
    service AS svc,
    count() AS doc_count,
    avg(toFloat64(latency_ms)) AS m
FROM logs.events
WHERE isNull(env)
  AND service IN (SELECT arrayJoin(ordre_svc))
GROUP BY svc
ORDER BY indexOf(ordre_svc, svc), svc, doc_count DESC;
