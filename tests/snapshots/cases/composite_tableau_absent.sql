-- Couverture : 2 directs, 0 à vérifier, 0 à reprendre

-- Agrégation c
SELECT
    arrayJoin(if(empty(tags), [NULL], tags)) AS t,
    count() AS doc_count
FROM logs.events
GROUP BY t
ORDER BY t ASC NULLS FIRST
LIMIT 2;
