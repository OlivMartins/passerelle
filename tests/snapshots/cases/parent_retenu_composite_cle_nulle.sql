-- Couverture : 3 directs, 0 à vérifier, 0 à reprendre

-- Agrégation p › s
WITH
    groupes_e AS (
        SELECT
            env AS e
        FROM logs.events
        GROUP BY e
        ORDER BY e ASC NULLS FIRST
        LIMIT 3
    )
SELECT
    env AS e,
    service AS s,
    count() AS doc_count
FROM logs.events
WHERE ifNull(toString(env), '\0') IN (SELECT ifNull(toString(e), '\0') FROM groupes_e)
GROUP BY e, s
ORDER BY e ASC NULLS FIRST, doc_count DESC, s ASC
LIMIT 2 BY e;
