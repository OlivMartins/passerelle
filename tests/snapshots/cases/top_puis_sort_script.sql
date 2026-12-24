-- Couverture : 4 directs, 0 à vérifier, 0 à reprendre

-- Agrégation h
SELECT
    *
FROM (
    SELECT
        host AS h,
        count() AS doc_count,
        avg(toFloat64(latency_ms)) AS lat,
        lat * doc_count AS d
    FROM logs.events
    GROUP BY h
    ORDER BY doc_count DESC, h ASC
    LIMIT 4
)
ORDER BY d DESC
LIMIT 2;
