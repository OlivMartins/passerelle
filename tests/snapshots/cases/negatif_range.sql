-- Couverture : 2 directs, 0 à vérifier, 0 à reprendre

-- Mesures globales
SELECT
    sum(delta) AS s
FROM logs.events
WHERE delta > -120
  AND delta <= -7;
