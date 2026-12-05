-- Couverture : 2 directs, 0 à vérifier, 1 à reprendre
-- À reprendre : agrégation tous non traduit

-- Comptage
SELECT
    count() AS count
FROM logs.events
WHERE level = 'ERROR';

-- agrégation tous : à reprendre (h1)
WITH base AS (
    SELECT
        *
    FROM logs.events
    WHERE level = 'ERROR'
)
SELECT throwIf(1, 'Passerelle : agrégation tous à traduire') /* ✦ AI help h1 */;
