-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Total (track_total_hits)
SELECT
    count() AS total
FROM logs.events
WHERE embauche >= parseDateTime64BestEffort('1955', 3, 'UTC')
  AND embauche < parseDateTime64BestEffort('1960', 3, 'UTC') + INTERVAL 1 DAY;
