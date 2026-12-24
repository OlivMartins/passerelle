-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Agrégation p
SELECT
    p,
    doc_count
FROM (
    SELECT
        [
            countIf(toIPv6OrNull(pair_ip) < toIPv6('192.168.0.9')),
            countIf(toIPv6OrNull(pair_ip) >= toIPv6('192.168.0.9') AND toIPv6OrNull(pair_ip) < toIPv6('192.168.0.20')),
            countIf(toIPv6OrNull(pair_ip) >= toIPv6('192.168.1.0'))
        ] AS doc_count_values
    FROM logs.events
)
ARRAY JOIN
    ['*-192.168.0.9', '192.168.0.9-192.168.0.20', '192.168.1.0-*'] AS p,
    doc_count_values AS doc_count;
