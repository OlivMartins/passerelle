-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Agrégation p
SELECT
    p,
    doc_count
FROM (
    SELECT
        [
            countIf(arrayExists(x -> x < 5, nums)),
            countIf(arrayExists(x -> x >= 5 AND x < 15, nums)),
            countIf(arrayExists(x -> x >= 15, nums))
        ] AS doc_count_values
    FROM logs.events
)
ARRAY JOIN
    ['*-5.0', '5.0-15.0', '15.0-*'] AS p,
    doc_count_values AS doc_count;
