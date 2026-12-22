-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Agrégation r
SELECT
    r,
    doc_count
FROM (
    SELECT
        [
            countIf(timestamp < toStartOfDay(parseDateTime64BestEffort('2026-03-08', 3, 'America/New_York'))),
            countIf(timestamp >= toStartOfDay(parseDateTime64BestEffort('2026-03-08', 3, 'America/New_York')) AND timestamp < toStartOfDay(parseDateTime64BestEffort('2026-03-09', 3, 'America/New_York'))),
            countIf(timestamp >= toStartOfDay(parseDateTime64BestEffort('2026-03-09', 3, 'America/New_York')))
        ] AS doc_count_values
    FROM logs.events
)
ARRAY JOIN
    ['avant', 'jour', 'apres'] AS r,
    doc_count_values AS doc_count;
