-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Documents
SELECT
    *
FROM logs.events
WHERE ((toIPv6OrNull(pair_ip) > toIPv6('192.168.0.9') OR isNull(toIPv6OrNull(pair_ip))) OR (toIPv6OrNull(pair_ip) = toIPv6('192.168.0.9') AND timestamp > fromUnixTimestamp64Milli(toInt64(1773100800000))))
ORDER BY toIPv6OrNull(pair_ip) ASC, timestamp ASC
LIMIT 10;
