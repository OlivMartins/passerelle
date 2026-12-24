-- Couverture : 3 directs, 0 à vérifier, 0 à reprendre

-- Agrégation z
SELECT
    concat('12/', toString(toUInt32(greatest(0, least(4095, floor((location.1 + 180) / 360 * 4096))))), '/', toString(toUInt32(greatest(0, least(4095, floor((0.5 - log((1 + sin(radians(location.2))) / (1 - sin(radians(location.2)))) / (4 * pi())) * 4096)))))) AS z,
    count() AS doc_count,
    (avg(location.1), avg(location.2)) AS c,
    avg(toFloat64(latency_ms)) AS lat
FROM logs.events
WHERE location != (0, 0)
GROUP BY z
ORDER BY doc_count DESC, z ASC
LIMIT 10000;
