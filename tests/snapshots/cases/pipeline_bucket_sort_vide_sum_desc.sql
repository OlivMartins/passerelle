-- Couverture : 5 directs, 0 à vérifier, 0 à reprendre

-- Agrégation svc
SELECT
    *
FROM (
    SELECT
        service AS svc,
        count() AS doc_count,
        countIf(service != 'api') AS f_doc_count,
        sumIf(bytes, service != 'api') AS f_m
    FROM logs.events
    GROUP BY svc
    ORDER BY svc ASC
    LIMIT 10
)
ORDER BY f_m DESC;
