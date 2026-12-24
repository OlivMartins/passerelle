-- Couverture : 0 directs, 1 à vérifier, 0 à reprendre

-- Total (track_total_hits)
SELECT
    count() AS total
FROM logs.events
WHERE arrayExists(t -> startsWith(t, 'pa') AND least(editDistanceUTF8(t, 'paymant'), damerauLevenshteinDistance(t, 'paymant')) <= 1, tokens(lowerUTF8(title)));
