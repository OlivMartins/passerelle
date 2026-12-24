-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Agrégation p
SELECT
    p,
    doc_count
FROM (
    SELECT
        [
            countIf(timestamp < parseDateTime64BestEffort('2026-03-09', 3, 'UTC')),
            countIf(timestamp >= parseDateTime64BestEffort('2026-03-09', 3, 'UTC') AND timestamp < parseDateTime64BestEffort('2026-03-10', 3, 'UTC') + INTERVAL 12 HOUR),
            countIf(timestamp >= parseDateTime64BestEffort('2026-03-10', 3, 'UTC'))
        ] AS doc_count_values
    FROM logs.events
)
ARRAY JOIN
    ['debut', 'milieu', 'fin'] AS p,
    doc_count_values AS doc_count;
