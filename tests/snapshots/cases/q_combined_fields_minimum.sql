-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Comptage
SELECT
    count() AS count
FROM logs.events
WHERE ((hasToken(lowerUTF8(message), 'timeout') OR hasToken(lowerUTF8(title), 'timeout'))) + ((hasToken(lowerUTF8(message), 'payment') OR hasToken(lowerUTF8(title), 'payment'))) + ((hasToken(lowerUTF8(message), 'upstream') OR hasToken(lowerUTF8(title), 'upstream'))) >= 2;
