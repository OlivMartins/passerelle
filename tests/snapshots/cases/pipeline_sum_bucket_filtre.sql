-- Couverture : 6 directs, 0 à vérifier, 0 à reprendre

-- Agrégation h
SELECT
    host AS h,
    count() AS doc_count,
    countIf(level = 'ERROR') AS f_doc_count,
    sumIf(bytes, level = 'ERROR') AS f_b
FROM logs.events
GROUP BY h
ORDER BY doc_count DESC, h ASC
LIMIT 20;

-- Pipeline z
SELECT
    sum(f_b) AS z
FROM (
    SELECT
        host AS h,
        count() AS doc_count,
        countIf(level = 'ERROR') AS f_doc_count,
        sumIf(bytes, level = 'ERROR') AS f_b
    FROM logs.events
    GROUP BY h
    ORDER BY doc_count DESC, h ASC
    LIMIT 20
);

-- Pipeline n
SELECT
    sum(f_doc_count) AS n
FROM (
    SELECT
        host AS h,
        count() AS doc_count,
        countIf(level = 'ERROR') AS f_doc_count,
        sumIf(bytes, level = 'ERROR') AS f_b
    FROM logs.events
    GROUP BY h
    ORDER BY doc_count DESC, h ASC
    LIMIT 20
);
