-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Agrégation z
SELECT
    concat('3/', toString(toUInt32(greatest(0, least(7, floor((location.1 + 180) / 360 * 8))))), '/', toString(toUInt32(greatest(0, least(7, floor((0.5 - log((1 + sin(radians(location.2))) / (1 - sin(radians(location.2)))) / (4 * pi())) * 8)))))) AS z,
    count() AS doc_count
FROM logs.events
WHERE location != (0, 0)
GROUP BY z
ORDER BY doc_count DESC, z ASC
LIMIT 100;
