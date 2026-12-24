-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Documents
SELECT
    *
FROM logs.events
WHERE ((retries < 0 OR isNull(retries)) OR (retries = 0 AND timestamp > fromUnixTimestamp64Milli(toInt64(1773272448845))))
ORDER BY retries DESC, timestamp ASC
LIMIT 20;
