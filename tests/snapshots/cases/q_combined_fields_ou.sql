-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Comptage
SELECT
    count() AS count
FROM logs.events
WHERE (hasToken(lowerUTF8(message), 'reset') OR hasToken(lowerUTF8(title), 'reset'))
  AND (hasToken(lowerUTF8(message), 'disk') OR hasToken(lowerUTF8(title), 'disk'));
