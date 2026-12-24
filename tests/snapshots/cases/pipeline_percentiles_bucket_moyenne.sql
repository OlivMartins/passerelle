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
    [
        arraySort(groupArray(lat))[toUInt32(floor(1 / 100 * (count(lat) - 1) + 0.5)) + 1],
        arraySort(groupArray(lat))[toUInt32(floor(5 / 100 * (count(lat) - 1) + 0.5)) + 1],
        arraySort(groupArray(lat))[toUInt32(floor(25 / 100 * (count(lat) - 1) + 0.5)) + 1],
        arraySort(groupArray(lat))[toUInt32(floor(50 / 100 * (count(lat) - 1) + 0.5)) + 1],
        arraySort(groupArray(lat))[toUInt32(floor(75 / 100 * (count(lat) - 1) + 0.5)) + 1],
        arraySort(groupArray(lat))[toUInt32(floor(95 / 100 * (count(lat) - 1) + 0.5)) + 1],
        arraySort(groupArray(lat))[toUInt32(floor(99 / 100 * (count(lat) - 1) + 0.5)) + 1]
    ] AS z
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
