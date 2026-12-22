-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Comptage
SELECT
    count() AS count
FROM logs.events
WHERE NOT ifNull(client_ip BETWEEN toIPv4('10.0.0.0') AND toIPv4('10.0.0.15'), 0);
