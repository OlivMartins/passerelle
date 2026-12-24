-- Couverture : 6 directs, 0 à vérifier, 0 à reprendre

-- Agrégation svc › h
WITH
    base AS (
        SELECT
            *
        FROM logs.events
        WHERE timestamp >= parseDateTime64BestEffort('2026-03-08T12:00:00Z', 3, 'UTC')
          AND (env != 'staging' OR env IS NULL)
    ),
    top_svc AS (
        SELECT
            service AS svc
        FROM base
        GROUP BY svc
        ORDER BY count() DESC, svc ASC
        LIMIT 3
    ),
    (SELECT groupArray(svc) FROM top_svc) AS ordre_svc
SELECT
    service AS svc,
    host AS h,
    count() AS doc_count,
    avg(toFloat64(latency_ms)) AS lat
FROM base
WHERE service IN (SELECT arrayJoin(ordre_svc))
GROUP BY svc, h
ORDER BY indexOf(ordre_svc, svc), svc, doc_count DESC, h ASC
LIMIT 2 BY svc;

-- Agrégation svc › h › m
WITH
    base AS (
        SELECT
            *
        FROM logs.events
        WHERE timestamp >= parseDateTime64BestEffort('2026-03-08T12:00:00Z', 3, 'UTC')
          AND (env != 'staging' OR env IS NULL)
    ),
    top_svc AS (
        SELECT
            service AS svc
        FROM base
        GROUP BY svc
        ORDER BY count() DESC, svc ASC
        LIMIT 3
    ),
    (SELECT groupArray(svc) FROM top_svc) AS ordre_svc,
    top_h AS (
        SELECT
            service AS svc,
            host AS h
        FROM base
        WHERE service IN (SELECT arrayJoin(ordre_svc))
        GROUP BY svc, h
        ORDER BY count() DESC, h ASC
        LIMIT 2 BY svc
    ),
    (SELECT groupArray((svc, h)) FROM top_h) AS ordre_h
SELECT
    service AS svc,
    host AS h,
    http.method AS m,
    count() AS doc_count
FROM base
WHERE (service, host) IN (SELECT arrayJoin(ordre_h))
GROUP BY svc, h, m
ORDER BY indexOf(ordre_svc, svc), svc, indexOf(ordre_h, (svc, h)), h, doc_count DESC, m ASC
LIMIT 2 BY svc, h;
