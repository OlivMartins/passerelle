-- Couverture : 2 directs, 0 à vérifier, 0 à reprendre

-- Agrégation p › s
WITH
    groupes_p AS (
        SELECT
            service AS p
        FROM logs.events
        GROUP BY p
        HAVING count() <= 100
        ORDER BY count() ASC, p ASC
    ),
    (SELECT groupArray(p) FROM groupes_p) AS ordre_p
SELECT
    service AS p,
    service AS s,
    count() AS doc_count
FROM logs.events
WHERE service IN (SELECT arrayJoin(ordre_p))
GROUP BY p, s
ORDER BY indexOf(ordre_p, p), p, doc_count DESC, s ASC
LIMIT 2 BY p;
