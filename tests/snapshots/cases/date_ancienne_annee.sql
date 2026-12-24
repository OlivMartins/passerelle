-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Agrégation a
SELECT
    toStartOfYear(embauche, 'UTC') AS a,
    count() AS doc_count
FROM logs.events
WHERE isNotNull(embauche)
GROUP BY a
ORDER BY a ASC WITH FILL STEP INTERVAL 1 YEAR
SETTINGS enable_extended_results_for_datetime_functions = 1;
