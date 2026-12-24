-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Total (track_total_hits)
SELECT
    count() AS total
FROM logs.events
WHERE arrayExists(x -> hasToken(lowerUTF8(x), 'payment') AND hasToken(lowerUTF8(x), 'retried') AND match(x, '(?i)(?:^|[^\\p{L}\\p{N}_])payment[^\\p{L}\\p{N}]+retried(?:$|[^\\p{L}\\p{N}_])'), notes);
