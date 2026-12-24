-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Agrégation h
SELECT
    toStartOfInterval(timestamp - INTERVAL 2 HOUR, INTERVAL 6 HOUR, 'UTC') + INTERVAL 2 HOUR AS h,
    count() AS doc_count
FROM logs.events
WHERE toStartOfInterval(timestamp - INTERVAL 2 HOUR, INTERVAL 6 HOUR, 'UTC') + INTERVAL 2 HOUR >= toStartOfInterval(parseDateTime64BestEffort('2026-03-09T08:00:00Z', 3, 'UTC'), INTERVAL 6 HOUR, 'UTC') AND toStartOfInterval(timestamp - INTERVAL 2 HOUR, INTERVAL 6 HOUR, 'UTC') + INTERVAL 2 HOUR < toStartOfInterval(parseDateTime64BestEffort('2026-03-10T15:00:00Z', 3, 'UTC'), INTERVAL 6 HOUR, 'UTC')
GROUP BY h
ORDER BY h ASC WITH FILL STEP INTERVAL 6 HOUR;
