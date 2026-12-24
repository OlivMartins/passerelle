-- Couverture : 3 directs, 0 à vérifier, 0 à reprendre

-- Agrégation h
WITH
    least(floor(-200 / 100) * 100, ifNull((
        SELECT
            minOrNull(floor(delta / 100) * 100)
        FROM logs.events
        WHERE (delta < -450 OR delta > 450)
    ), floor(-200 / 100) * 100)) AS debut_h,
    greatest(floor(200 / 100) * 100, ifNull((
        SELECT
            maxOrNull(floor(delta / 100) * 100)
        FROM logs.events
        WHERE (delta < -450 OR delta > 450)
    ), floor(200 / 100) * 100)) AS fin_h
SELECT
    floor(delta / 100) * 100 AS h,
    count() AS doc_count
FROM logs.events
WHERE (delta < -450 OR delta > 450)
GROUP BY h
ORDER BY h ASC WITH FILL
    FROM debut_h
    TO fin_h + 100
    STEP 100;
