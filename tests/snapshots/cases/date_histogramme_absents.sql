-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Agrégation h
SELECT
    toStartOfYear(ifNull(embauche, parseDateTime64BestEffort('2010-05-01', 3, 'UTC')), 'UTC') AS h,
    count() AS doc_count
FROM logs.events
GROUP BY h
ORDER BY h ASC
SETTINGS enable_extended_results_for_datetime_functions = 1;
