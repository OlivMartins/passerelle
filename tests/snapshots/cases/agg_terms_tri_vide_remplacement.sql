-- Couverture : 4 directs, 0 à vérifier, 0 à reprendre

-- Agrégation svc
SELECT
    *
FROM (
    SELECT
        ifNull(service, 'aucun') AS svc,
        count() AS doc_count,
        countIf(service != 'api') AS f_doc_count,
        avgIfOrNull(toFloat64(latency_ms), service != 'api') AS f_m
    FROM logs.events
    GROUP BY svc
    ORDER BY f_m DESC, svc ASC
    LIMIT 2
)
ORDER BY f_m DESC NULLS FIRST, svc ASC
LIMIT 2;
