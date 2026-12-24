-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Agrégation m
SELECT
    service AS m_service,
    ifNull(retries, 8) AS m_retries,
    count() AS doc_count
FROM logs.events
GROUP BY m_service, m_retries
ORDER BY doc_count DESC, m_service ASC, m_retries ASC
LIMIT 40;
