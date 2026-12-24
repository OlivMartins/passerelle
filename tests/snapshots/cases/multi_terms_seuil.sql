-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Agrégation m
SELECT
    service AS m_service,
    level AS m_level,
    count() AS doc_count
FROM logs.events
GROUP BY m_service, m_level
HAVING doc_count >= 150
ORDER BY doc_count DESC, m_service ASC, m_level ASC
LIMIT 40;
