-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Agrégation v
SELECT
    release AS v,
    count() AS doc_count
FROM logs.events
WHERE isNotNull(release)
GROUP BY v
ORDER BY if(match(v, '^\\d+(\\.\\d+)*([-+].*)?$'), concat(arrayStringConcat(arrayMap(n -> leftPad(n, 10, '0'), splitByChar('.', extract(v, '^[\\d.]+'))), '.'), if(position(v, '-') > 0, concat('!', extract(v, '-(.*)$')), '"')), concat('~', v)) ASC
LIMIT 10;
