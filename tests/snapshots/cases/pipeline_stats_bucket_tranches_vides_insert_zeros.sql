-- Couverture : 5 directs, 0 à vérifier, 0 à reprendre

-- Agrégation h
SELECT
    toStartOfInterval(timestamp, INTERVAL 1 HOUR, 'UTC') AS h,
    count() AS doc_count,
    sum(bytes) AS s
FROM logs.events
WHERE service = 'Search'
GROUP BY h
ORDER BY h ASC WITH FILL STEP INTERVAL 1 HOUR;

-- Pipeline z
SELECT
    count(ifNull(if(doc_count > 0, s, NULL), 0)) AS z_count,
    min(ifNull(if(doc_count > 0, s, NULL), 0)) AS z_min,
    max(ifNull(if(doc_count > 0, s, NULL), 0)) AS z_max,
    avg(ifNull(if(doc_count > 0, s, NULL), 0)) AS z_avg,
    sum(ifNull(if(doc_count > 0, s, NULL), 0)) AS z_sum
FROM (
    SELECT
        toStartOfInterval(timestamp, INTERVAL 1 HOUR, 'UTC') AS h,
        count() AS doc_count,
        sum(bytes) AS s
    FROM logs.events
    WHERE service = 'Search'
    GROUP BY h
    ORDER BY h ASC WITH FILL STEP INTERVAL 1 HOUR
);

-- Pipeline n
SELECT
    count(doc_count) AS n_count,
    min(doc_count) AS n_min,
    max(doc_count) AS n_max,
    avg(doc_count) AS n_avg,
    sum(doc_count) AS n_sum
FROM (
    SELECT
        toStartOfInterval(timestamp, INTERVAL 1 HOUR, 'UTC') AS h,
        count() AS doc_count,
        sum(bytes) AS s
    FROM logs.events
    WHERE service = 'Search'
    GROUP BY h
    ORDER BY h ASC WITH FILL STEP INTERVAL 1 HOUR
);
