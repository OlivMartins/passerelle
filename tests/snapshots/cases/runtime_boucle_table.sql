-- Couverture : 2 directs, 0 à vérifier, 0 à reprendre

-- Agrégation v
WITH
    arrayMap(
    mots -> arrayMap(
        fin -> arrayMap(
            fin_2 -> concat(toString(fin.2), '/', toString(fin_2.1)),
            [arrayFold(
                (etat_2, tour) -> CAST(
                    if(
                        etat_2.3 != 0,
                        etat_2,
                        if(
                            etat_2.2 < length(mots),
                            if(
                                mapContains(fin.1, arrayElement(mots, etat_2.2 + 1)) AND if(mapContains(fin.1, arrayElement(mots, etat_2.2 + 1)), fin.1[arrayElement(mots, etat_2.2 + 1)], NULL),
                                (etat_2.1 + 1, etat_2.2 + 1, 0, 0),
                                (etat_2.1, etat_2.2 + 1, 0, 0)
                            ),
                            (etat_2.1, etat_2.2, 1, 0)
                        )
                    ),
                    'Tuple(Nullable(Int64), Nullable(Int64), UInt8, UInt8)'
                ),
                range(toUInt32(greatest(0, ifNull(length(mots) - 0, 0) + 1))),
                CAST((0, 0, 0, 0), 'Tuple(Nullable(Int64), Nullable(Int64), UInt8, UInt8)')
            )]
        )[1],
        [arrayFold(
            (etat, mot) -> CAST(
                if(
                    etat.3 != 0,
                    etat,
                    if(
                        empty(mot),
                        (etat.1, etat.2, 0, 0),
                        if(
                            NOT mapContains(etat.1, mot),
                            (mapUpdate(etat.1, CAST(map(mot, positionUTF8(mot, 'e') > 0), 'Map(String, Nullable(Bool))')), etat.2 + 1, 0, 0),
                            (etat.1, etat.2, 0, 0)
                        )
                    )
                ),
                'Tuple(Map(String, Nullable(Bool)), Nullable(Int64), UInt8, UInt8)'
            ),
            mots,
            CAST((map(), 0, 0, 0), 'Tuple(Map(String, Nullable(Bool)), Nullable(Int64), UInt8, UInt8)')
        )]
    )[1],
    [splitByString(' ', lowerUTF8(message))]
)[1] AS calcul
SELECT
    calcul AS v,
    count() AS doc_count
FROM logs.events
WHERE isNotNull(calcul)
GROUP BY v
ORDER BY v ASC
LIMIT 40;
