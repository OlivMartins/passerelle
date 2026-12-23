-- Couverture : 3 directs, 0 à vérifier, 0 à reprendre

-- Agrégation p › s
WITH
    groupes_h AS (
        SELECT
            host AS h
        FROM logs.events
        GROUP BY h
        ORDER BY h ASC
        LIMIT 3
    )
SELECT
    host AS h,
    service AS s,
    count() AS doc_count
FROM logs.events
WHERE host IN (SELECT h FROM groupes_h)
GROUP BY h, s
ORDER BY h ASC, doc_count DESC, s ASC
LIMIT 2 BY h;
