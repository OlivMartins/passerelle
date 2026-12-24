-- Couverture : 2 directs, 0 à vérifier, 0 à reprendre

-- Total (track_total_hits)
SELECT
    count() AS total
FROM logs.events
WHERE arrayExists(x -> hasToken(lowerUTF8(x), 'payment'), notes)
  AND NOT arrayExists(x -> hasToken(lowerUTF8(x), 'card'), notes);
