-- Couverture : 1 directs, 0 à vérifier, 0 à reprendre

-- Comptage
SELECT
    count() AS count
FROM logs.events
WHERE (sale NOT IN ('dit "oui"', 'l\'été', 'C:\\temp\\log', '100%_sûr', 'deux
lignes') OR sale IS NULL);
