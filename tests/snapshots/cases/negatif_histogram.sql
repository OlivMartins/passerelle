-- Couverture : 2 directs, 0 à vérifier, 0 à reprendre

-- Agrégation h
SELECT
    floor(delta / 150) * 150 AS h,
    count() AS doc_count,
    count(delta) AS s_count,
    minOrNull(delta) AS s_min,
    maxOrNull(delta) AS s_max,
    avgOrNull(toFloat64(delta)) AS s_avg,
    sum(delta) AS s_sum
FROM logs.events
GROUP BY h
ORDER BY h ASC WITH FILL STEP 150;
