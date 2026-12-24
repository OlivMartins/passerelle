-- Couverture : 2 directs, 0 à vérifier, 0 à reprendre

-- Agrégation c
SELECT
    floor(retries / 2) * 2 AS r,
    count() AS doc_count
FROM logs.events
GROUP BY r
ORDER BY r ASC NULLS FIRST
LIMIT 2;
