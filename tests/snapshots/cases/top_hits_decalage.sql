-- Couverture : 2 directs, 0 à vérifier, 0 à reprendre

-- Agrégation s
SELECT
    service AS s,
    count() AS doc_count
FROM logs.events
GROUP BY s
ORDER BY doc_count DESC, s ASC
LIMIT 10;

-- Top hits s › t
WITH
    top_s AS (
        SELECT
            service AS s
        FROM logs.events
        GROUP BY s
        ORDER BY count() DESC, s ASC
        LIMIT 10
    ),
    lignes_t AS (
        SELECT
            service AS s,
            timestamp
        FROM logs.events
        WHERE service IN (SELECT s FROM top_s)
        ORDER BY s, timestamp DESC
        LIMIT 4 BY s
    )
SELECT
    service AS s,
    *
FROM logs.events
WHERE (service, timestamp) IN (SELECT * FROM lignes_t)
ORDER BY s, timestamp DESC
LIMIT 2 OFFSET 2 BY s;
