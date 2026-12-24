-- Couverture : 2 directs, 0 à vérifier, 0 à reprendre

-- Agrégation c
SELECT
    makeDate32(toYear(embauche, 'UTC'), 1, 1) AS d,
    count() AS doc_count
FROM logs.events
GROUP BY d
ORDER BY d ASC NULLS FIRST
LIMIT 7;
