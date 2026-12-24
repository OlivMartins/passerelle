-- Couverture : 3 directs, 0 à vérifier, 0 à reprendre

-- Agrégation h
SELECT
    host AS h,
    count() AS doc_count,
    avg(toFloat64(latency_ms)) AS lat
FROM logs.events
GROUP BY h
ORDER BY doc_count DESC, h ASC
LIMIT 20;

-- Pipeline z
SELECT
    count(lat) AS z_count,
    min(lat) AS z_min,
    max(lat) AS z_max,
    avg(lat) AS z_avg,
    sum(lat) AS z_sum,
    varPop(lat) AS z_variance,
    stddevPop(lat) AS z_std_deviation,
    sum(pow(lat, 2)) AS z_sum_of_squares
FROM (
    SELECT
        host AS h,
        count() AS doc_count,
        avg(toFloat64(latency_ms)) AS lat
    FROM logs.events
    GROUP BY h
    ORDER BY doc_count DESC, h ASC
    LIMIT 20
);
