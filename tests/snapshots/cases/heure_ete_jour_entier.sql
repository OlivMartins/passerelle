-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Comptage
SELECT
    count() AS count
FROM logs.events
WHERE timestamp >= toStartOfDay(parseDateTime64BestEffort('2026-03-08', 3, 'America/New_York'))
  AND timestamp < toStartOfDay(parseDateTime64BestEffort('2026-03-08', 3, 'America/New_York') + INTERVAL 1 DAY);
