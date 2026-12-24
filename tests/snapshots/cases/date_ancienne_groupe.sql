-- Couverture : 2 directs, 0 à vérifier, 0 à reprendre

-- Agrégation s › a
WITH
    top_s AS (
        SELECT
            service AS s
        FROM logs.events
        GROUP BY s
        ORDER BY count() DESC, s ASC
        LIMIT 2
    ),
    (SELECT groupArray(s) FROM top_s) AS ordre_s
SELECT
    service AS s,
    makeDate32(toYear(embauche, 'UTC'), 1, 1) AS a,
    count() AS doc_count
FROM logs.events
WHERE isNotNull(embauche)
  AND service IN (SELECT arrayJoin(ordre_s))
GROUP BY s, a
ORDER BY indexOf(ordre_s, s), s, a ASC;
