-- Couverture : 3 directs, 0 à vérifier, 0 à reprendre

-- Agrégation h
SELECT
    host AS h,
    count() AS doc_count,
    arrayMap(x -> x.2, arraySlice(arraySort(x -> x.1, groupArrayIf((timestamp, location), location != (0, 0))), 1, 10000)) AS l
FROM logs.events
WHERE level = 'ERROR'
GROUP BY h
ORDER BY doc_count DESC, h ASC
LIMIT 5;
