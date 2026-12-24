-- Couverture : 5 directs, 0 à vérifier, 0 à reprendre

-- Agrégation svc
SELECT
    *
FROM (
    SELECT
        service AS svc,
        count() AS doc_count,
        countIf(status >= 500) AS f_doc_count,
        avgIfOrNull(latency_ms, status >= 500) AS f_m
    FROM logs.events
    GROUP BY svc
    ORDER BY f_m DESC, svc ASC
    LIMIT 13
)
ORDER BY f_m DESC NULLS FIRST, svc ASC
LIMIT 2;

-- Agrégation svc › h
WITH
    top_svc AS (
        SELECT
            svc
        FROM (
            SELECT
                service AS svc,
                avgIfOrNull(latency_ms, status >= 500) AS tri_svc
            FROM logs.events
            GROUP BY svc
            ORDER BY tri_svc DESC, svc ASC
            LIMIT 13
        )
        ORDER BY tri_svc DESC NULLS FIRST, svc ASC
        LIMIT 2
    ),
    (SELECT groupArray(svc) FROM top_svc) AS ordre_svc
SELECT
    service AS svc,
    host AS h,
    count() AS doc_count
FROM logs.events
WHERE service IN (SELECT arrayJoin(ordre_svc))
GROUP BY svc, h
ORDER BY indexOf(ordre_svc, svc), svc, doc_count DESC, h ASC
LIMIT 2 BY svc;
