-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Agrégation p
SELECT
    p,
    doc_count
FROM (
    SELECT
        [
            countIf(ifNull(embauche, parseDateTime64BestEffort('1950-01-01', 3, 'UTC')) < parseDateTime64BestEffort('1970', 3, 'UTC')),
            countIf(ifNull(embauche, parseDateTime64BestEffort('1950-01-01', 3, 'UTC')) >= parseDateTime64BestEffort('1970', 3, 'UTC'))
        ] AS doc_count_values
    FROM logs.events
)
ARRAY JOIN
    ['avant', 'depuis'] AS p,
    doc_count_values AS doc_count;
