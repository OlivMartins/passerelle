-- Couverture : 3 directs, 0 à vérifier, 0 à reprendre

-- Agrégation p › s › c
WITH
    top_p AS (
        SELECT
            host AS p
        FROM logs.events
        GROUP BY p
        ORDER BY count() DESC, p ASC
        LIMIT 10
    ),
    (SELECT groupArray(p) FROM top_p) AS ordre_p,
    top_s AS (
        SELECT
            host AS p,
            service AS s
        FROM logs.events
        WHERE host IN (SELECT arrayJoin(ordre_p))
        GROUP BY p, s
        ORDER BY count() DESC, s ASC
        LIMIT 1 BY p
    ),
    (SELECT groupArray((p, s)) FROM top_s) AS ordre_s
SELECT
    host AS p,
    service AS s,
    status AS c,
    count() AS doc_count
FROM logs.events
WHERE (host, service) IN (SELECT arrayJoin(ordre_s))
GROUP BY p, s, c
ORDER BY indexOf(ordre_p, p), p, indexOf(ordre_s, (p, s)), s, doc_count DESC, c ASC
LIMIT 2 BY p, s;
