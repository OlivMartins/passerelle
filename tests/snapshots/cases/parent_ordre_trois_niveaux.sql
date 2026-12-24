-- Couverture : 5 directs, 0 à vérifier, 0 à reprendre

-- Agrégation p
SELECT
    host AS p,
    count() AS doc_count,
    avg(toFloat64(latency_ms)) AS lat
FROM logs.events
GROUP BY p
ORDER BY lat DESC, p ASC
LIMIT 10;

-- Agrégation p › s
WITH
    top_p AS (
        SELECT
            host AS p
        FROM logs.events
        GROUP BY p
        ORDER BY avg(toFloat64(latency_ms)) DESC, p ASC
        LIMIT 10
    ),
    (SELECT groupArray(p) FROM top_p) AS ordre_p
SELECT
    host AS p,
    service AS s,
    count() AS doc_count,
    avg(toFloat64(latency_ms)) AS lat
FROM logs.events
WHERE host IN (SELECT arrayJoin(ordre_p))
GROUP BY p, s
ORDER BY indexOf(ordre_p, p), p, lat ASC, s ASC
LIMIT 2 BY p;

-- Agrégation p › s › c
WITH
    top_p AS (
        SELECT
            host AS p
        FROM logs.events
        GROUP BY p
        ORDER BY avg(toFloat64(latency_ms)) DESC, p ASC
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
        ORDER BY avg(toFloat64(latency_ms)) ASC, s ASC
        LIMIT 2 BY p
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
