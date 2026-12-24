-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Agrégation h
SELECT
    floor(ifNull(retries, 9) / 2) * 2 AS h,
    count() AS doc_count
FROM logs.events
GROUP BY h
ORDER BY h ASC WITH FILL STEP 2;
