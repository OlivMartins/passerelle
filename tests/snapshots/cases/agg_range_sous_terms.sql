-- Couverture : 4 directs, 0 à vérifier, 0 à reprendre

-- Agrégation svc › r
WITH
    base AS (
        SELECT
            *
        FROM logs.events
        WHERE status >= 300
    ),
    top_svc AS (
        SELECT
            service AS svc
        FROM base
        GROUP BY svc
        ORDER BY count() DESC, svc ASC
        LIMIT 3
    ),
    (SELECT groupArray(svc) FROM top_svc) AS ordre_svc
SELECT
    svc,
    r,
    doc_count,
    moy
FROM (
    SELECT
        service AS svc,
        [
            countIf(latency_ms < 500),
            countIf(latency_ms >= 500 AND latency_ms < 2000),
            countIf(latency_ms >= 2000 AND latency_ms < 2500),
            countIf(latency_ms >= 9000)
        ] AS doc_count_values,
        [
            avgIfOrNull(toFloat64(bytes), latency_ms < 500),
            avgIfOrNull(toFloat64(bytes), latency_ms >= 500 AND latency_ms < 2000),
            avgIfOrNull(toFloat64(bytes), latency_ms >= 2000 AND latency_ms < 2500),
            avgIfOrNull(toFloat64(bytes), latency_ms >= 9000)
        ] AS moy_values
    FROM base
    WHERE service IN (SELECT arrayJoin(ordre_svc))
    GROUP BY svc
)
ARRAY JOIN
    ['*-500.0', '500.0-2000.0', '2000.0-2500.0', '9000.0-*'] AS r,
    doc_count_values AS doc_count,
    moy_values AS moy
ORDER BY indexOf(ordre_svc, svc), svc, indexOf(['*-500.0', '500.0-2000.0', '2000.0-2500.0', '9000.0-*'], r) ASC;
