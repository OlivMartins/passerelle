-- Couverture : 5 directs, 0 à vérifier, 0 à reprendre

-- Agrégation f
SELECT
    f,
    doc_count,
    moy,
    n
FROM (
    SELECT
        [
            countIf(level = 'AUCUN'),
            countIf(status >= 500),
            countIf(latency_ms > 2000),
            countIf(NOT (level = 'AUCUN' OR status >= 500 OR latency_ms > 2000))
        ] AS doc_count_values,
        [
            avgIfOrNull(toFloat64(bytes), level = 'AUCUN'),
            avgIfOrNull(toFloat64(bytes), status >= 500),
            avgIfOrNull(toFloat64(bytes), latency_ms > 2000),
            avgIfOrNull(toFloat64(bytes), NOT (level = 'AUCUN' OR status >= 500 OR latency_ms > 2000))
        ] AS moy_values,
        [
            countIf(env, level = 'AUCUN'),
            countIf(env, status >= 500),
            countIf(env, latency_ms > 2000),
            countIf(env, NOT (level = 'AUCUN' OR status >= 500 OR latency_ms > 2000))
        ] AS n_values
    FROM logs.events
)
ARRAY JOIN
    ['aucun', 'err', 'lent', 'reste'] AS f,
    doc_count_values AS doc_count,
    moy_values AS moy,
    n_values AS n;
