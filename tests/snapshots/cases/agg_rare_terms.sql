-- Couverture : 2 directs, 0 à vérifier, 0 à reprendre

-- Agrégation r
SELECT
    host AS r,
    count() AS doc_count
FROM logs.events
WHERE latency_ms < 60
GROUP BY r
HAVING doc_count <= 6
ORDER BY doc_count ASC, r ASC;
