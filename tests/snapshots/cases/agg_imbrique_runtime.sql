-- Couverture : 5 directs, 0 à vérifier, 0 à reprendre

-- Agrégation svc › h
WITH
    base AS (
        SELECT
            *,
            lowerUTF8(host) AS hote
        FROM logs.events
        WHERE NOT startsWith(hote, 'db')
    ),
    top_svc AS (
        SELECT
            service AS svc
        FROM base
        GROUP BY svc
        ORDER BY count() DESC, svc ASC
        LIMIT 2
    ),
    (SELECT groupArray(svc) FROM top_svc) AS ordre_svc
SELECT
    service AS svc,
    hote AS h,
    count() AS doc_count
FROM base
WHERE service IN (SELECT arrayJoin(ordre_svc))
GROUP BY svc, h
ORDER BY indexOf(ordre_svc, svc), svc, doc_count DESC, h ASC
LIMIT 3 BY svc;

-- Top hits svc › h › derniers
WITH
    base AS (
        SELECT
            *,
            lowerUTF8(host) AS hote
        FROM logs.events
        WHERE NOT startsWith(hote, 'db')
    ),
    top_svc AS (
        SELECT
            service AS svc
        FROM base
        GROUP BY svc
        ORDER BY count() DESC, svc ASC
        LIMIT 2
    ),
    top_h AS (
        SELECT
            service AS svc,
            hote AS h
        FROM base
        WHERE service IN (SELECT svc FROM top_svc)
        GROUP BY svc, h
        ORDER BY count() DESC, h ASC
        LIMIT 3 BY svc
    ),
    lignes_derniers AS (
        SELECT
            service AS svc,
            hote AS h,
            timestamp
        FROM base
        WHERE (service, hote) IN (SELECT svc, h FROM top_h)
        ORDER BY svc, h, timestamp DESC
        LIMIT 1 BY svc, h
    )
SELECT
    service AS svc,
    hote AS h,
    *
FROM base
WHERE (service, hote, timestamp) IN (SELECT * FROM lignes_derniers)
ORDER BY svc, h, timestamp DESC
LIMIT 1 BY svc, h;
