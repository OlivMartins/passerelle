-- Couverture : 1 directs, 0 à vérifier, 1 à reprendre
-- À reprendre : agrégation d non traduit

-- Comptage
SELECT
    count() AS count
FROM logs.events;

-- agrégation d : à reprendre (h1)
WITH base AS (
    SELECT
        *
    FROM logs.events
)
SELECT throwIf(1, 'Passerelle : agrégation d à traduire') /* ✦ AI help h1 */;
