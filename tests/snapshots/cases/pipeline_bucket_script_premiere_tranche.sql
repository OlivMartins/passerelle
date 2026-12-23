-- Couverture : 4 directs, 1 à vérifier, 0 à reprendre
-- À vérifier : Tranches vides non comblées (d)

-- Agrégation d
SELECT
    toStartOfDay(timestamp, 'UTC') AS d,
    count() AS doc_count,
    max(bytes) AS m,
    m - lagInFrame(toNullable(m), 1) OVER (ORDER BY d ROWS BETWEEN 1 PRECEDING AND CURRENT ROW) AS dv,
    if(isNull(dv), NULL, if(dv >= 0, dv, m)) AS hausse
FROM logs.events
GROUP BY d
ORDER BY d ASC;
