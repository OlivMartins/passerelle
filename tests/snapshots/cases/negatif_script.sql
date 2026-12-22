-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Mesures globales
SELECT
    maxOrNull(abs(delta)) AS m
FROM logs.events;
