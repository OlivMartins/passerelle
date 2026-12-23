-- Couverture : 2 directs, 0 à vérifier, 0 à reprendre

-- Agrégation svc
SELECT
    service AS svc,
    count() AS doc_count
FROM logs.events
GROUP BY svc
ORDER BY doc_count DESC, svc ASC
LIMIT 3;

-- Top hits svc › derniers
WITH
    top_svc AS (
        SELECT
            service AS svc
        FROM logs.events
        GROUP BY svc
        ORDER BY count() DESC, svc ASC
        LIMIT 3
    ),
    lignes_derniers AS (
        SELECT
            service AS svc,
            timestamp
        FROM logs.events
        WHERE service IN (SELECT svc FROM top_svc)
        ORDER BY svc, timestamp DESC
        LIMIT 2 BY svc
    )
SELECT
    service AS svc,
    *
FROM logs.events
WHERE (service, timestamp) IN (SELECT * FROM lignes_derniers)
ORDER BY svc, timestamp DESC
LIMIT 2 BY svc;
