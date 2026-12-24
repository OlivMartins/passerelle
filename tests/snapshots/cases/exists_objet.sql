-- Couverture : 0 directs, 1 à vérifier, 0 à reprendre
-- À vérifier : exists sur http.method

-- Total (track_total_hits)
SELECT
    count() AS total
FROM logs.events
WHERE isNotNull(http.method);
