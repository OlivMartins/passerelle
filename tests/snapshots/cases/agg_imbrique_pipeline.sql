-- Couverture : 4 directs, 0 à vérifier, 1 à reprendre
-- À reprendre : pipeline max_bucket non traduit

-- Agrégation svc › h
WITH
    base AS (
        SELECT
            *
        FROM logs.events
        WHERE status >= 400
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
    sum(bytes) AS s
FROM base
WHERE service IN (SELECT arrayJoin(ordre_svc))
GROUP BY svc, h
ORDER BY indexOf(ordre_svc, svc), svc, doc_count DESC, h ASC
LIMIT 3 BY svc;

-- pipeline max_bucket : à reprendre (h1)
WITH base AS (
    SELECT
        *
    FROM logs.events
    WHERE status >= 400
)
SELECT throwIf(1, 'Passerelle : pipeline max_bucket à traduire') /* ✦ AI help h1 */;
