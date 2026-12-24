-- Couverture : 2 directs, 0 à vérifier, 0 à reprendre

-- Total (track_total_hits)
SELECT
    count() AS total
FROM logs.events
WHERE (hasToken(lowerUTF8(message), 'reset') OR hasToken(lowerUTF8(message), 'timeout'))
  AND NOT hasToken(lowerUTF8(message), 'upstream');
