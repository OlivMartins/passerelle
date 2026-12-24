-- Couverture : 2 directs, 0 à vérifier, 0 à reprendre

-- Agrégation c
SELECT
    toStartOfYear(embauche, 'UTC') AS d,
    count() AS doc_count
FROM logs.events
GROUP BY d
ORDER BY d ASC NULLS FIRST
LIMIT 7
SETTINGS enable_extended_results_for_datetime_functions = 1;
