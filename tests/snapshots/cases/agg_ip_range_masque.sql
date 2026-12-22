-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Agrégation r
SELECT
    r,
    doc_count
FROM (
    SELECT
        [
            countIf(client_ip BETWEEN toIPv4('10.0.0.0') AND toIPv4('10.0.0.15')),
            countIf(client_ip BETWEEN toIPv4('10.0.1.16') AND toIPv4('10.0.1.31'))
        ] AS doc_count_values
    FROM logs.events
)
ARRAY JOIN
    ['10.0.0.0/28', '10.0.1.16/28'] AS r,
    doc_count_values AS doc_count;
