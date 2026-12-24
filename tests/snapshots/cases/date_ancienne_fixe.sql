-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Agrégation a
SELECT
    toStartOfInterval(embauche, INTERVAL 30 DAY, 'UTC') AS a,
    count() AS doc_count
FROM logs.events
WHERE isNotNull(embauche)
GROUP BY a
ORDER BY a ASC
SETTINGS enable_extended_results_for_datetime_functions = 1;
