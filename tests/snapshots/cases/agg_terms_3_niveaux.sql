-- Couverture : 3 directs, 0 à vérifier, 0 à reprendre

-- Agrégation svc › lvl › st
WITH
    top_svc AS (
        SELECT
            service AS svc
        FROM logs.events
        GROUP BY svc
        ORDER BY count() DESC, svc ASC
        LIMIT 3
    ),
    (SELECT groupArray(svc) FROM top_svc) AS ordre_svc,
    top_lvl AS (
        SELECT
            service AS svc,
            level AS lvl
        FROM logs.events
        WHERE service IN (SELECT arrayJoin(ordre_svc))
        GROUP BY svc, lvl
        ORDER BY count() DESC, lvl ASC
        LIMIT 2 BY svc
    ),
    (SELECT groupArray((svc, lvl)) FROM top_lvl) AS ordre_lvl
SELECT
    service AS svc,
    level AS lvl,
    status AS st,
    count() AS doc_count
FROM logs.events
WHERE (service, level) IN (SELECT arrayJoin(ordre_lvl))
GROUP BY svc, lvl, st
ORDER BY indexOf(ordre_svc, svc), svc, indexOf(ordre_lvl, (svc, lvl)), lvl, doc_count DESC, st ASC
LIMIT 2 BY svc, lvl;
