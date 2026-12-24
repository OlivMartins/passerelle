-- Couverture : 2 directs, 0 à vérifier, 0 à reprendre

-- Agrégation v
WITH
    concat(base64Encode(toString(javaHashUTF16LE(convertCharset(message, 'UTF-8', 'UTF-16LE')))), ' ', substringUTF8(message, (if(position(message, ' ') = 0, -1, toInt64(lengthUTF8(message)) - 1 - positionUTF8(reverseUTF8(message), ' ') + 1) + 1) + 1)) AS calcul
SELECT
    calcul AS v,
    count() AS doc_count
FROM logs.events
GROUP BY v
ORDER BY v ASC
LIMIT 40;
