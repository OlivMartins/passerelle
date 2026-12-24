-- Couverture : 2 directs, 0 à vérifier, 0 à reprendre

-- Agrégation s
WITH
    (
        SELECT
            count()
        FROM logs.events
        WHERE level = 'ERROR'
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
    ) AS partout_s
SELECT
    service AS s,
    count() AS doc_count
FROM logs.events
WHERE level = 'ERROR'
GROUP BY s
HAVING count() >= 3 AND (count() / total_s - partout_s[toString(s)] / total_s_partout) * (count() / total_s) / (partout_s[toString(s)] / total_s_partout) > 0
ORDER BY (count() / total_s - partout_s[toString(s)] / total_s_partout) * (count() / total_s) / (partout_s[toString(s)] / total_s_partout) DESC, s ASC
LIMIT 10;
