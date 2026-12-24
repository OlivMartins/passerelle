-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Agrégation p
SELECT
    p,
    doc_count
FROM (
    SELECT
        [
            countIf(retries < 2),
            countIf(isNotNull(retries))
        ] AS doc_count_values
    FROM logs.events
)
ARRAY JOIN
    ['*-2.0', 'tout'] AS p,
    doc_count_values AS doc_count;
