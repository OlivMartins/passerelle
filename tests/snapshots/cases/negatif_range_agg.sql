-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Agrégation r
SELECT
    r,
    doc_count
FROM (
    SELECT
        [
            countIf(delta < -100),
            countIf(delta >= -100 AND delta < 0),
            countIf(delta >= 0)
        ] AS doc_count_values
    FROM logs.events
)
ARRAY JOIN
    ['*--100.0', '-100.0-0.0', '0.0-*'] AS r,
    doc_count_values AS doc_count;
