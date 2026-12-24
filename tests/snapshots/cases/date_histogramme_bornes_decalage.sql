-- Couverture : 2 directs, 0 à vérifier, 0 à reprendre

-- Agrégation h
SELECT
    toStartOfDay(timestamp - INTERVAL 6 HOUR, 'UTC') + INTERVAL 6 HOUR AS h,
    count() AS doc_count
FROM logs.events
WHERE timestamp >= parseDateTime64BestEffort('2026-03-09T10:00:00Z', 3, 'UTC')
  AND timestamp < parseDateTime64BestEffort('2026-03-10T04:00:00Z', 3, 'UTC')
GROUP BY h
ORDER BY h ASC WITH FILL
    FROM toStartOfDay(parseDateTime64BestEffort('2026-03-07T03:00:00Z', 3, 'UTC'), 'UTC') + INTERVAL 6 HOUR
    TO toStartOfDay(parseDateTime64BestEffort('2026-03-12T03:00:00Z', 3, 'UTC'), 'UTC') + INTERVAL 6 HOUR + INTERVAL 1 DAY
    STEP INTERVAL 1 DAY;
