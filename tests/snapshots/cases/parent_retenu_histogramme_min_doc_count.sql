-- Couverture : 2 directs, 0 à vérifier, 0 à reprendre

-- Agrégation p › s
WITH
    groupes_p AS (
        SELECT
            toStartOfInterval(timestamp, INTERVAL 420 MINUTE, 'UTC') AS p
        FROM logs.events
        GROUP BY p
        HAVING count() >= 215
        ORDER BY p ASC
    )
SELECT
    toStartOfInterval(timestamp, INTERVAL 420 MINUTE, 'UTC') AS p,
    service AS s,
    count() AS doc_count
FROM logs.events
WHERE toStartOfInterval(timestamp, INTERVAL 420 MINUTE, 'UTC') IN (SELECT p FROM groupes_p)
GROUP BY p, s
ORDER BY p ASC, doc_count DESC, s ASC
LIMIT 2 BY p;
