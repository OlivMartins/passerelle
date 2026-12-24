-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Agrégation a
SELECT
    toStartOfInterval(embauche, toIntervalMillisecond(2592000000), 'UTC') AS a,
    count() AS doc_count
FROM logs.events
WHERE isNotNull(embauche)
GROUP BY a
ORDER BY a ASC;
