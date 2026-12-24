-- Couverture : 2 directs, 0 à vérifier, 0 à reprendre

-- Agrégation e › s
WITH
    (
        SELECT
            CAST((groupArray(valeur), groupArray(nombre)), 'Map(String, UInt64)')
        FROM (
            SELECT
                toString(env) AS valeur,
                count() AS nombre
            FROM logs.events
            WHERE isNotNull(env)
            GROUP BY valeur
            HAVING isNotNull(valeur)
        )
    ) AS total_s,
    (
        SELECT
            count()
        FROM logs.events
    ) AS total_s_partout,
    (
        SELECT
            CAST((groupArray(valeur), groupArray(nombre)), 'Map(String, UInt64)')
        FROM (
            SELECT
                toString(service) AS valeur,
                count() AS nombre
            FROM logs.events
            GROUP BY valeur
            HAVING isNotNull(valeur)
        )
    ) AS partout_s,
    top_e AS (
        SELECT
            env AS e
        FROM logs.events
        WHERE isNotNull(env)
        GROUP BY e
        ORDER BY count() DESC, e ASC
        LIMIT 10
    ),
    (SELECT groupArray(e) FROM top_e) AS ordre_e
SELECT
    env AS e,
    service AS s,
    count() AS doc_count
FROM logs.events
WHERE isNotNull(env)
  AND env IN (SELECT arrayJoin(ordre_e))
GROUP BY e, s
HAVING count() >= 3 AND (count() / total_s[toString(e)] - partout_s[toString(s)] / total_s_partout) * (count() / total_s[toString(e)]) / (partout_s[toString(s)] / total_s_partout) > 0
ORDER BY indexOf(ordre_e, e), e, (count() / total_s[toString(e)] - partout_s[toString(s)] / total_s_partout) * (count() / total_s[toString(e)]) / (partout_s[toString(s)] / total_s_partout) DESC, s ASC
LIMIT 3 BY e;
