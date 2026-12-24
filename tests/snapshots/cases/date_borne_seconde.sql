-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Total (track_total_hits)
SELECT
    count() AS total
FROM logs.events
WHERE timestamp >= parseDateTime64BestEffort('2026-03-10T09:58:00', 3, 'UTC') + INTERVAL 1 SECOND
  AND timestamp < parseDateTime64BestEffort('2026-03-10T10:02:30', 3, 'UTC') + INTERVAL 1 SECOND;
