-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Comptage
SELECT
    count() AS count
FROM logs.events
WHERE startsWith(sale, '100%_');
