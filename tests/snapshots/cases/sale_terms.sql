-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Agrégation v
SELECT
    sale AS v,
    count() AS doc_count
FROM logs.events
WHERE isNotNull(sale)
GROUP BY v
ORDER BY doc_count DESC, v ASC
LIMIT 20;
