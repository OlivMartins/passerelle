-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Comptage
SELECT
    count() AS count
FROM logs.events
WHERE client_ip BETWEEN toIPv4('10.0.1.0') AND toIPv4('10.0.1.255');
