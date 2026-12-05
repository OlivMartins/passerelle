-- Couverture : 2 directs, 0 à vérifier, 1 à reprendre
-- À reprendre : agrégation svc non traduit

-- Comptage
SELECT
    count() AS count
FROM logs.events;

-- agrégation svc : à reprendre (h1)
WITH base AS (
    SELECT
        *
    FROM logs.events
)
SELECT throwIf(1, 'Passerelle : agrégation svc à traduire') /* ✦ AI help h1 */;
