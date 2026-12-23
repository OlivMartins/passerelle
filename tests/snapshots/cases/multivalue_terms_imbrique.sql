-- Couverture : 2 directs, 0 à vérifier, 0 à reprendre

-- Agrégation t › svc
WITH
    top_t AS (
        SELECT
            arrayJoin(tags) AS t
        FROM logs.events
        GROUP BY t
        ORDER BY count() DESC, t ASC
        LIMIT 10
    ),
    (SELECT groupArray(t) FROM top_t) AS ordre_t
SELECT
    arrayJoin(tags) AS t,
    service AS svc,
    count() AS doc_count
FROM logs.events
WHERE arrayJoin(tags) IN (SELECT arrayJoin(ordre_t))
GROUP BY t, svc
ORDER BY indexOf(ordre_t, t), t, doc_count DESC, svc ASC
LIMIT 2 BY t;
