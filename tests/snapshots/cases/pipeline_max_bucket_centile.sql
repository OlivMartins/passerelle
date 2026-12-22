-- Couverture : 3 directs, 0 à vérifier, 0 à reprendre

-- Agrégation h
SELECT
    service AS h,
    count() AS doc_count,
    quantilesTDigest(0.5, 0.95)(latency_ms) AS p
FROM logs.events
GROUP BY h
ORDER BY doc_count DESC, h ASC
LIMIT 20;

-- Pipeline z
SELECT
    count(p[2]) AS z_count,
    min(p[2]) AS z_min,
    max(p[2]) AS z_max,
    avg(p[2]) AS z_avg,
    sum(p[2]) AS z_sum
FROM (
    SELECT
        service AS h,
        count() AS doc_count,
        quantilesTDigest(0.5, 0.95)(latency_ms) AS p
    FROM logs.events
    GROUP BY h
    ORDER BY doc_count DESC, h ASC
    LIMIT 20
);
