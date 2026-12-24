-- Couverture : 0 directs, 0 à vérifier, 0 à reprendre

-- Documents
SELECT
    *
FROM logs.events
ORDER BY poste ASC, timestamp DESC
LIMIT 10 OFFSET 2566;
