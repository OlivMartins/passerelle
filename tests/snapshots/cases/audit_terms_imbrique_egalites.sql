-- Couverture : 2 directs, 0 à vérifier, 0 à reprendre

-- Agrégation r › lvl
WITH
    top_r AS (
        SELECT
            retries AS r
        FROM logs.events
        WHERE isNotNull(retries)
        GROUP BY r
        ORDER BY count() DESC, r ASC
        LIMIT 2
    ),
    (SELECT groupArray(r) FROM top_r) AS ordre_r
SELECT
    retries AS r,
    level AS lvl,
    count() AS doc_count
FROM logs.events
WHERE isNotNull(retries)
  AND retries IN (SELECT arrayJoin(ordre_r))
GROUP BY r, lvl
ORDER BY indexOf(ordre_r, r), r, doc_count DESC, lvl ASC
LIMIT 2 BY r;
