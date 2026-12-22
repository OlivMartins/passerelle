-- Couverture : 2 directs, 0 à vérifier, 0 à reprendre

-- Comptage
SELECT
    count() AS count
FROM logs.events
WHERE sale IN ('C:\\temp\\log', 'l\'été');
