-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Comptage
SELECT
    count() AS count
FROM logs.events
WHERE (client_ip = '10.0.1.17' OR (client_ip BETWEEN toIPv4('10.0.0.0') AND toIPv4('10.0.0.3')) OR (client_ip BETWEEN toIPv4('10.0.1.32') AND toIPv4('10.0.1.39')));
