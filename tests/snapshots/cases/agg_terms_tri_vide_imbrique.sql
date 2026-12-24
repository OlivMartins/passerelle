-- Couverture : 5 directs, 0 à vérifier, 0 à reprendre

-- Agrégation e › svc
WITH
    top_e AS (
        SELECT
            env AS e
        FROM logs.events
        WHERE isNotNull(env)
        GROUP BY e
        ORDER BY e ASC
        LIMIT 5
    )
SELECT
    *
FROM (
    SELECT
        env AS e,
        service AS svc,
        count() AS doc_count,
        countIf(service != 'api') AS f_doc_count,
        avgIfOrNull(toFloat64(latency_ms), service != 'api') AS f_m
    FROM logs.events
    WHERE isNotNull(env)
      AND env IN (SELECT e FROM top_e)
    GROUP BY e, svc
    ORDER BY e ASC, f_m DESC, svc ASC
    LIMIT 2 BY e
)
ORDER BY e ASC, f_m DESC NULLS FIRST, svc ASC
LIMIT 2 BY e;
