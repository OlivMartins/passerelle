-- Couverture : 2 directs, 0 à vérifier, 0 à reprendre

-- Agrégation s › ip
WITH
    top_s AS (
        SELECT
            service AS s
        FROM logs.events
        GROUP BY s
        ORDER BY count() DESC, s ASC
        LIMIT 3
    ),
    (SELECT groupArray(s) FROM top_s) AS ordre_s
SELECT
    service AS s,
    pair_ip AS ip,
    count() AS doc_count
FROM logs.events
WHERE isNotNull(pair_ip)
  AND service IN (SELECT arrayJoin(ordre_s))
GROUP BY s, ip
ORDER BY indexOf(ordre_s, s), s, doc_count DESC, toIPv6OrNull(ip) ASC
LIMIT 4 BY s;
