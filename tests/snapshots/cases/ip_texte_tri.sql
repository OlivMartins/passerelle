-- Couverture : 0 directs, 0 à vérifier, 0 à reprendre

-- Documents
SELECT
    *
FROM logs.events
ORDER BY toIPv6OrNull(pair_ip) DESC, timestamp ASC
LIMIT 10;
