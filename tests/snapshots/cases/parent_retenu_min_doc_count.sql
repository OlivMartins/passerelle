-- Couverture : 2 directs, 0 à vérifier, 0 à reprendre

-- Agrégation p › s
WITH
    top_p AS (
        SELECT
            host AS p
        FROM logs.events
        GROUP BY p
        HAVING count() >= 300
        ORDER BY count() DESC, p ASC
        LIMIT 20
    ),
    (SELECT groupArray(p) FROM top_p) AS ordre_p
SELECT
    host AS p,
    service AS s,
    count() AS doc_count
FROM logs.events
WHERE host IN (SELECT arrayJoin(ordre_p))
GROUP BY p, s
ORDER BY indexOf(ordre_p, p), p, doc_count DESC, s ASC
LIMIT 2 BY p;
