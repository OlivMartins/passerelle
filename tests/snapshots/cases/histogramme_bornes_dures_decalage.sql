-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Agrégation h
SELECT
    floor((latency_ms - 100) / 250) * 250 + 100 AS h,
    count() AS doc_count
FROM logs.events
WHERE floor((latency_ms - 100) / 250) * 250 + 100 - 100 >= 500 AND floor((latency_ms - 100) / 250) * 250 + 100 - 100 <= 1500
GROUP BY h
ORDER BY h ASC WITH FILL STEP 250;
