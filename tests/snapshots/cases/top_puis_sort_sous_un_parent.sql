-- Couverture : 5 directs, 0 à vérifier, 0 à reprendre

-- Agrégation svc
SELECT
    service AS svc,
    count() AS doc_count,
    avg(toFloat64(latency_ms)) AS lat
FROM logs.events
GROUP BY svc
ORDER BY lat DESC, svc ASC
LIMIT 3;

-- Agrégation svc › h
WITH
    top_svc AS (
        SELECT
            service AS svc
        FROM logs.events
        GROUP BY svc
        ORDER BY avg(toFloat64(latency_ms)) DESC, svc ASC
        LIMIT 3
    ),
    (SELECT groupArray(svc) FROM top_svc) AS ordre_svc
SELECT
    *
FROM (
    SELECT
        service AS svc,
        host AS h,
        count() AS doc_count,
        avg(toFloat64(latency_ms)) AS lat
    FROM logs.events
    WHERE service IN (SELECT arrayJoin(ordre_svc))
    GROUP BY svc, h
    ORDER BY doc_count DESC, h ASC
    LIMIT 3 BY svc
)
ORDER BY indexOf(ordre_svc, svc), svc, lat DESC
LIMIT 2 BY svc;
