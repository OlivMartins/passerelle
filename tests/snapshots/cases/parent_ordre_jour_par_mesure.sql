-- Couverture : 3 directs, 0 à vérifier, 0 à reprendre

-- Agrégation p
SELECT
    toStartOfDay(timestamp, 'UTC') AS p,
    count() AS doc_count,
    avg(toFloat64(latency_ms)) AS lat
FROM logs.events
GROUP BY p
ORDER BY lat DESC, p ASC;

-- Agrégation p › h
WITH
    groupes_p AS (
        SELECT
            toStartOfDay(timestamp, 'UTC') AS p
        FROM logs.events
        GROUP BY p
        ORDER BY avg(toFloat64(latency_ms)) DESC, p ASC
    ),
    (SELECT groupArray(p) FROM groupes_p) AS ordre_p
SELECT
    toStartOfDay(timestamp, 'UTC') AS p,
    host AS h,
    count() AS doc_count
FROM logs.events
GROUP BY p, h
ORDER BY indexOf(ordre_p, p), p, doc_count DESC, h ASC
LIMIT 2 BY p;
