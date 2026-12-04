-- Couverture : 3 directs, 0 à vérifier, 1 à reprendre
-- À reprendre : agrégation h non traduit

-- Comptage
SELECT
    count() AS count
FROM logs.events;

-- agrégation h : à reprendre (h1)
WITH base AS (
    SELECT
        *
    FROM logs.events
)
SELECT throwIf(1, 'Passerelle : agrégation h à traduire') /* ✦ AI help h1 */;
