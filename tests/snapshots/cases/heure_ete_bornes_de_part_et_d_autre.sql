-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Comptage
SELECT
    count() AS count
FROM logs.events
WHERE timestamp >= parseDateTime64BestEffort('2026-03-08T01:30:00', 3, 'America/New_York')
  AND timestamp < parseDateTime64BestEffort('2026-03-08T03:30:00', 3, 'America/New_York');
