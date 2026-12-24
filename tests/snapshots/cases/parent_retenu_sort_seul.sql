-- Couverture : 4 directs, 0 à vérifier, 0 à reprendre

-- Agrégation p
SELECT
    *
FROM (
    SELECT
        host AS p,
        count() AS doc_count,
        avg(toFloat64(latency_ms)) AS lat
    FROM logs.events
    GROUP BY p
    ORDER BY doc_count DESC, p ASC
    LIMIT 6
)
ORDER BY doc_count DESC, p ASC
LIMIT 3 OFFSET 1;

-- Agrégation p › s
WITH
    top_p AS (
        SELECT
            p
        FROM (
            SELECT
                host AS p,
                count() AS doc_count
            FROM logs.events
            GROUP BY p
            ORDER BY count() DESC, p ASC
            LIMIT 6
        )
        ORDER BY doc_count DESC, p ASC
        LIMIT 3 OFFSET 1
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
