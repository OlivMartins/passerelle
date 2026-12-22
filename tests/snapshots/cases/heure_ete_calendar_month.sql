-- Couverture : 2 directs, 0 à vérifier, 0 à reprendre

-- Agrégation d
SELECT
    toStartOfMonth(timestamp, 'America/New_York') AS d,
    count() AS doc_count,
    sum(bytes) AS b
FROM logs.events
GROUP BY d
ORDER BY d ASC WITH FILL STEP INTERVAL 1 MONTH;
