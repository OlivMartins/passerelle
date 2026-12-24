-- Couverture : 2 directs, 0 à vérifier, 0 à reprendre

-- Agrégation v
WITH
    if(isNull(message), NULL, arrayMap(
    fin_2 -> if(fin_2.1 = 2, fin_2.2, 'aucun'),
    [arrayFold(
        (etat, mot) -> CAST(
            if(
                etat.1 != 0,
                etat,
                arrayMap(
                    fin -> if(fin.1 > 1, (2, concat('nombre ', substringUTF8(mot, 1, fin.1 - 0))), (0, NULL)),
                    [arrayFold(
                        (etat_2, tour) -> CAST(
                            if(
                                etat_2.2 != 0,
                                etat_2,
                                if(
                                    etat_2.1 < lengthUTF8(mot) AND match(substringUTF8(mot, etat_2.1 + 1, 1), '^\\p{Nd}$'),
                                    (etat_2.1 + 1, 0, 0),
                                    (etat_2.1, 1, 0)
                                )
                            ),
                            'Tuple(Nullable(Int64), UInt8, UInt8)'
                        ),
                        range(toUInt32(greatest(0, ifNull(lengthUTF8(mot) - 0, 0) + 1))),
                        CAST((0, 0, 0), 'Tuple(Nullable(Int64), UInt8, UInt8)')
                    )]
                )[1]
            ),
            'Tuple(UInt8, Nullable(String))'
        ),
        splitByString(' ', message),
        CAST((0, NULL), 'Tuple(UInt8, Nullable(String))')
    )]
)[1]) AS calcul
SELECT
    calcul AS v,
    count() AS doc_count
FROM logs.events
WHERE isNotNull(calcul)
GROUP BY v
ORDER BY v ASC
LIMIT 40;
