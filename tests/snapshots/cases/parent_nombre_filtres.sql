-- Couverture : 3 directs, 0 à vérifier, 0 à reprendre

-- Agrégation p › f
WITH
    top_p AS (
        SELECT
            host AS p
        FROM logs.events
        GROUP BY p
        ORDER BY count() DESC, p ASC
        LIMIT 10
    ),
    (SELECT groupArray(p) FROM top_p) AS ordre_p
SELECT
    p,
    f,
    doc_count
FROM (
    SELECT
        host AS p,
        [
            countIf(status = 200),
            countIf(status = 500)
        ] AS doc_count_values
    FROM logs.events
    WHERE host IN (SELECT arrayJoin(ordre_p))
    GROUP BY p
)
ARRAY JOIN
    ['bon', 'erreur'] AS f,
    doc_count_values AS doc_count
ORDER BY indexOf(ordre_p, p), p, indexOf(['bon', 'erreur'], f) ASC;
