-- Couverture : 3 directs, 0 à vérifier, 0 à reprendre

-- Agrégation h
SELECT
    host AS h,
    count() AS doc_count,
    count(latency_ms) AS st_count,
    min(latency_ms) AS st_min,
    max(latency_ms) AS st_max,
    avg(toFloat64(latency_ms)) AS st_avg,
    sum(latency_ms) AS st_sum
FROM logs.events
GROUP BY h
ORDER BY doc_count DESC, h ASC
LIMIT 20;

-- Pipeline z
SELECT
    max(st_avg) AS z,
    argMax(h, st_avg) AS z_key
FROM (
    SELECT
        host AS h,
        count() AS doc_count,
        count(latency_ms) AS st_count,
        min(latency_ms) AS st_min,
        max(latency_ms) AS st_max,
        avg(toFloat64(latency_ms)) AS st_avg,
        sum(latency_ms) AS st_sum
    FROM logs.events
    GROUP BY h
    ORDER BY doc_count DESC, h ASC
    LIMIT 20
);
