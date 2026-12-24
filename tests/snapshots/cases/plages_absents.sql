-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Agrégation p
SELECT
    p,
    doc_count
FROM (
    SELECT
        [
            countIf(ifNull(retries, 3) < 2),
            countIf(ifNull(retries, 3) >= 2)
        ] AS doc_count_values
    FROM logs.events
)
ARRAY JOIN
    ['*-2.0', '2.0-*'] AS p,
    doc_count_values AS doc_count;
