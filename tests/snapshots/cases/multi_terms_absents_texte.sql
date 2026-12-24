-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Agrégation m
SELECT
    ifNull(env, 'aucun') AS m_env,
    level AS m_level,
    count() AS doc_count
FROM logs.events
GROUP BY m_env, m_level
ORDER BY doc_count DESC, m_env ASC, m_level ASC
LIMIT 40;
