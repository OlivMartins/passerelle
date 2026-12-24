-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Agrégation a
SELECT
    makeDate32(toYear(embauche, 'UTC'), 1, 1) AS a,
    count() AS doc_count
FROM logs.events
WHERE isNotNull(embauche)
GROUP BY a
ORDER BY a ASC WITH FILL STEP INTERVAL 1 YEAR;
