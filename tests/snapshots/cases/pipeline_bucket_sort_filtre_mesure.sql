-- Couverture : 5 directs, 0 à vérifier, 0 à reprendre

-- Agrégation svc
SELECT
    *
FROM (
    SELECT
        service AS svc,
        count() AS doc_count,
        countIf(status >= 500) AS f_doc_count,
        avgIfOrNull(toFloat64(latency_ms), status >= 500) AS f_m
    FROM logs.events
    GROUP BY svc
    ORDER BY svc ASC
    LIMIT 10
)
WHERE isNotNull(f_m)
ORDER BY f_m DESC
LIMIT 3;
