-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Mesures globales
SELECT
    quantilesTDigest(0, 0.25, 0.5, 0.75, 1)(latency_ms) AS b
FROM logs.events;
