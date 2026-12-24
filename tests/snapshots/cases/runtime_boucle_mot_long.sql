-- Couverture : 2 directs, 0 à vérifier, 0 à reprendre

-- Agrégation v
WITH
    arrayMap(
    fin -> fin.1,
    [arrayFold(
        (etat, mot) -> CAST(
            if(
                etat.2 != 0,
                etat,
                if(
                    lengthUTF8(mot) < 3,
                    (etat.1, 0, 0),
                    if(
                        startsWith(mot, 'user'),
                        (etat.1, 1, 0),
                        if(lengthUTF8(mot) > lengthUTF8(etat.1), (mot, 0, 0), (etat.1, 0, 0))
                    )
                )
            ),
            'Tuple(Nullable(String), UInt8, UInt8)'
        ),
        splitByString(' ', message),
        CAST(('', 0, 0), 'Tuple(Nullable(String), UInt8, UInt8)')
    )]
)[1] AS calcul
SELECT
    calcul AS v,
    count() AS doc_count
FROM logs.events
GROUP BY v
ORDER BY v ASC
LIMIT 40;
