-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Agrégation ip
SELECT
    pair_ip AS ip,
    count() AS doc_count
FROM logs.events
WHERE isNotNull(pair_ip)
GROUP BY ip
ORDER BY doc_count DESC, toIPv6OrNull(ip) ASC
LIMIT 12;
