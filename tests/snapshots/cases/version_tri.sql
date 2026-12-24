-- Couverture : 0 directs, 0 à vérifier, 0 à reprendre

-- Documents
SELECT
    *
FROM logs.events
ORDER BY if(match(release, '^\\d+(\\.\\d+)*([-+].*)?$'), concat(arrayStringConcat(arrayMap(n -> leftPad(n, 10, '0'), splitByChar('.', extract(release, '^[\\d.]+'))), '.'), if(position(release, '-') > 0, concat('!', extract(release, '-(.*)$')), '"')), concat('~', release)) DESC, timestamp ASC
LIMIT 10;
