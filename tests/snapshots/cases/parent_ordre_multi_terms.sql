-- Couverture : 3 directs, 0 à vérifier, 0 à reprendre

-- Agrégation p
SELECT
    service AS p_service,
    level AS p_level,
    count() AS doc_count,
    avg(toFloat64(latency_ms)) AS lat
FROM logs.events
GROUP BY p_service, p_level
ORDER BY lat DESC, p_service ASC, p_level ASC
LIMIT 5;

-- Agrégation p › h
WITH
    top_p_level AS (
        SELECT
            service AS p_service,
            level AS p_level
        FROM logs.events
        GROUP BY p_service, p_level
        ORDER BY avg(toFloat64(latency_ms)) DESC, p_service ASC, p_level ASC
        LIMIT 5
    ),
    (SELECT groupArray((p_service, p_level)) FROM top_p_level) AS ordre_p_level
SELECT
    service AS p_service,
    level AS p_level,
    host AS h,
    count() AS doc_count
FROM logs.events
WHERE (service, level) IN (SELECT arrayJoin(ordre_p_level))
GROUP BY p_service, p_level, h
ORDER BY indexOf(ordre_p_level, (p_service, p_level)), p_service, p_level, doc_count DESC, h ASC
LIMIT 2 BY p_service, p_level;
