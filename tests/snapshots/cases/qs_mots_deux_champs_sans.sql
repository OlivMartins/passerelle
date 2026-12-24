-- Couverture : 4 directs, 0 à vérifier, 0 à reprendre

-- Total (track_total_hits)
SELECT
    count() AS total
FROM logs.events
WHERE ((hasToken(lowerUTF8(message), 'payment') OR hasToken(lowerUTF8(message), 'timeout')) OR (hasToken(lowerUTF8(title), 'payment') OR hasToken(lowerUTF8(title), 'timeout')))
  AND NOT (hasToken(lowerUTF8(message), 'failed') OR hasToken(lowerUTF8(title), 'failed'));
