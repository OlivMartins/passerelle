-- Couverture : 2 directs, 0 à vérifier, 0 à reprendre

-- Agrégation v
WITH
    if(match(replaceRegexpAll(message, '(?-s)\\d', '7'), '^(?:(?-s)^(\\S+) .*?(\\d+)(ms|s|%)?.*)$'), concat(extractGroups(replaceRegexpAll(message, '(?-s)\\d', '7'), '((?-s)^(\\S+) .*?(\\d+)(ms|s|%)?.*)')[2], ' ', extractGroups(replaceRegexpAll(message, '(?-s)\\d', '7'), '((?-s)^(\\S+) .*?(\\d+)(ms|s|%)?.*)')[3]), 'rien') AS calcul
SELECT
    calcul AS v,
    count() AS doc_count
FROM logs.events
GROUP BY v
ORDER BY v ASC
LIMIT 40;
