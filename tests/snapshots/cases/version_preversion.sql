-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Total (track_total_hits)
SELECT
    count() AS total
FROM logs.events
WHERE if(match(release, '^\\d+(\\.\\d+)*([-+].*)?$'), concat(arrayStringConcat(arrayMap(n -> leftPad(n, 10, '0'), splitByChar('.', extract(release, '^[\\d.]+'))), '.'), if(position(release, '-') > 0, concat('!', extract(release, '-(.*)$')), '"')), concat('~', release)) > '0000000001.0000000009.0000000000"'
  AND if(match(release, '^\\d+(\\.\\d+)*([-+].*)?$'), concat(arrayStringConcat(arrayMap(n -> leftPad(n, 10, '0'), splitByChar('.', extract(release, '^[\\d.]+'))), '.'), if(position(release, '-') > 0, concat('!', extract(release, '-(.*)$')), '"')), concat('~', release)) < '0000000001.0000000010.0000000000"';
