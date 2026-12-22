-- Couverture : 2 directs, 0 à vérifier, 0 à reprendre

-- Agrégation r
SELECT
    r,
    doc_count,
    b
FROM (
    SELECT
        [
            countIf(toIPv4(client_ip) < toIPv4('10.0.0.9')),
            countIf(toIPv4(client_ip) >= toIPv4('10.0.0.9') AND toIPv4(client_ip) < toIPv4('10.0.1.0')),
            countIf(toIPv4(client_ip) >= toIPv4('10.0.1.0'))
        ] AS doc_count_values,
        [
            sumIf(bytes, toIPv4(client_ip) < toIPv4('10.0.0.9')),
            sumIf(bytes, toIPv4(client_ip) >= toIPv4('10.0.0.9') AND toIPv4(client_ip) < toIPv4('10.0.1.0')),
            sumIf(bytes, toIPv4(client_ip) >= toIPv4('10.0.1.0'))
        ] AS b_values
    FROM logs.events
)
ARRAY JOIN
    ['*-10.0.0.9', '10.0.0.9-10.0.1.0', '10.0.1.0-*'] AS r,
    doc_count_values AS doc_count,
    b_values AS b;
