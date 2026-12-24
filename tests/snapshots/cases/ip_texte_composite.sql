-- Couverture : 2 directs, 0 à vérifier, 0 à reprendre

-- Agrégation c
SELECT
    pair_ip AS ip,
    count() AS doc_count
FROM logs.events
WHERE isNotNull(pair_ip)
GROUP BY ip
ORDER BY toIPv6OrNull(ip) ASC
LIMIT 17;
