-- Couverture : 2 directs, 0 à vérifier, 0 à reprendre

-- Agrégation p › j
WITH
    top_p AS (
        SELECT
            host AS p
        FROM logs.events
        GROUP BY p
        ORDER BY count() DESC, p ASC
        LIMIT 10
    ),
    (SELECT groupArray(p) FROM top_p) AS ordre_p
SELECT
    host AS p,
    toStartOfDay(timestamp, 'UTC') AS j,
    count() AS doc_count
FROM logs.events
WHERE host IN (SELECT arrayJoin(ordre_p))
GROUP BY p, j
ORDER BY indexOf(ordre_p, p), p, j ASC WITH FILL STEP INTERVAL 1 DAY;
