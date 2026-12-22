-- Couverture : 2 directs, 0 à vérifier, 0 à reprendre

-- Comptage
SELECT
    count() AS count
FROM logs.events
WHERE (hasToken(lowerUTF8(title), 'payment') OR status = 503);
