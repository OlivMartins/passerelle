-- Couverture : 3 directs, 0 à vérifier, 0 à reprendre

-- Total (track_total_hits)
SELECT
    count() AS total
FROM logs.events
WHERE service = 'api'
  AND NOT ifNull(level = 'ERROR' OR env = 'prod', 0);
