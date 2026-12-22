-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Documents
SELECT
    *
FROM logs.events
WHERE service = 'cart'
ORDER BY delta ASC, timestamp ASC
LIMIT 5;
