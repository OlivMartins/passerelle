-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Comptage
SELECT
    count() AS count
FROM logs.events
WHERE client_ip >= '10.0.0.9'
  AND client_ip < '10.0.1.3';
