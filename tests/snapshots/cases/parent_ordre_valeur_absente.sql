-- Couverture : 3 directs, 0 à vérifier, 0 à reprendre

-- Agrégation p
SELECT
    ifNull(env, 'aucun') AS p,
    count() AS doc_count,
    avg(toFloat64(latency_ms)) AS lat
FROM logs.events
GROUP BY p
ORDER BY lat DESC, p ASC
LIMIT 5;

-- Agrégation p › h
WITH
    top_p AS (
        SELECT
            ifNull(env, 'aucun') AS p
        FROM logs.events
        GROUP BY p
        ORDER BY avg(toFloat64(latency_ms)) DESC, p ASC
        LIMIT 5
    ),
    (SELECT groupArray(p) FROM top_p) AS ordre_p
SELECT
    ifNull(env, 'aucun') AS p,
    host AS h,
    count() AS doc_count
FROM logs.events
WHERE ifNull(env, 'aucun') IN (SELECT arrayJoin(ordre_p))
GROUP BY p, h
ORDER BY indexOf(ordre_p, p), p, doc_count DESC, h ASC
LIMIT 2 BY p;
