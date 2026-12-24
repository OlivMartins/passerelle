-- Couverture : 2 directs, 0 à vérifier, 0 à reprendre

-- Agrégation h
WITH
    least(floor(0 / 500) * 500, ifNull((
        SELECT
            minOrNull(floor(latency_ms / 500) * 500)
        FROM logs.events
    ), floor(0 / 500) * 500)) AS debut_h,
    greatest(floor(4999 / 500) * 500, ifNull((
        SELECT
            maxOrNull(floor(latency_ms / 500) * 500)
        FROM logs.events
    ), floor(4999 / 500) * 500)) AS fin_h
SELECT
    floor(latency_ms / 500) * 500 AS h,
    count() AS doc_count,
    avgOrNull(toFloat64(bytes)) AS lat
FROM logs.events
GROUP BY h
ORDER BY h ASC WITH FILL
    FROM debut_h
    TO fin_h + 500
    STEP 500;
