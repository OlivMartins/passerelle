# Journal des modifications

[English version](CHANGELOG.en.md)

Toutes les évolutions notables de Passerelle sont consignées ici. Le format s’inspire de [Keep a Changelog](https://keepachangelog.com/fr/1.1.0/) et les versions suivent le [versionnage sémantique](https://semver.org/lang/fr/).

## [1.18.0] - 2026-12-24

**Superviser ses machines, dans Kibana comme sur ClickHouse.** Seize tableaux de bord pour SRE, et un rendu qui montre enfin les seuils : ce qui est rouge dans Kibana est rouge dans Passerelle.

### Ajouté

- **Tableaux de supervision** ([`examples/supervision`](examples/supervision/README.md)) : 140 panneaux sur le processeur, la mémoire, le disque, la charge, le réseau et les processus de machines physiques et de VM. L’export Kibana (français et anglais), la table ClickHouse, la configuration de Passerelle, la collecte par Vector, et un parc fabriqué de seize machines avec ses pannes.
- **Rendu des panneaux Lens** : lignes de référence, couleurs selon la valeur (chiffres, tableaux, cartes de chaleur), couleurs choisies pour une série, jauges en arc ou en barre, une tuile par groupe, barre de progression, bornes de l’axe, tri choisi dans l’en-tête d’un tableau.
- **Formats** : le texte qui suit un nombre (« /s », « ms ») et les durées (« 1 j 2 h »).
- **Rapport de `verify dashboards`** : un sommaire quand il y a plusieurs tableaux, et une mise en page pour téléphone.

### Modifié

- Une ligne de référence à valeur fixe n’est plus une requête à part, dessinée dans son propre graphique : elle se pose sur la courbe. Elle devient une information, et ne met plus le panneau « à vérifier ».
- Au-delà de huit courbes, les suivantes sont dessinées en gris. Elles manquaient, avec la mention « non dessinées ».
- Une légende trop longue passe à la ligne au lieu d’être coupée.

### Corrigé

- `verify dashboards` s’arrêtait sans écrire de rapport quand un graphique en barres horizontales n’avait aucune ligne. Un panneau impossible à dessiner le dit maintenant à sa place, et les autres restent.

### Ce que cela ne dit pas

- Les tableaux n’ont été essayés que sur le parc fabriqué, pas sur de vraies machines. Les seuils sont un point de départ.
- Les annotations de Lens ne sont toujours pas dessinées, ni les couleurs choisies valeur par valeur pour un découpage.

### Bancs

- `npm run test:supervision` : les 140 panneaux rendent le même résultat sur Elasticsearch et sur ClickHouse, et les 162 requêtes reconstruites sont exactement celles que Kibana envoie, en 8.19 et en 9.5.

## [1.17.0] - 2026-12-24

**Signaler un problème sans montrer ses données, et savoir si le SQL traduit sera rapide.** Cette version prépare un essai sur de vraies données : un rapport qui peut sortir de l’entreprise, la vitesse mesurée des deux côtés, et une clé de tri choisie d’après vos requêtes.

### À retraduire

- **Moyenne (`avg`, `stats`, `AVG`) d’un grand entier.** ClickHouse additionne un entier de 64 bits dans 64 bits et déborde sans le dire : la moyenne d’une taille de disque de 4 To était fausse dès 2,3 millions de documents. Elle se calcule maintenant en `Float64`, comme dans Elasticsearch.
- **Somme de durées** (`event.duration` et les champs dont le nom dit une durée) : même défaut après 292 ans cumulés, même correction. Les autres sommes ne changent pas.

### Ajouté

- **Rapport sans données** : `passerelle verify … --out` et `passerelle kibana … --out` écrivent un fichier `a-partager….json`, et la page le propose dans « Kibana », vue d’ensemble. Il garde la forme des requêtes, les types, les verdicts, les remarques, les écarts en pourcentage, les durées et des comptes (documents trouvés, lignes lues). Noms, valeurs, titres et adresses sont remplacés ou retirés. [Ce qu’il contient](docs/GUIDE.md#envoyer-un-rapport-sans-données)
- **Vitesse** : `passerelle verify` donne, par requête et par panneau, le temps de chaque moteur et les lignes lues par ClickHouse, et cite les requêtes nettement plus lentes.
- **Clé de tri** : `passerelle verify` dit si la clé en place convient à l’ensemble de vos requêtes. `passerelle schema ddl mapping.json --queries export.ndjson` crée la table avec la bonne clé dès le départ. [Comment choisir](docs/GUIDE.md#choisir-la-clé-de-tri)

### Modifié

- Rapport de `verify queries` : les colonnes « Elasticsearch », « ClickHouse » et « Lignes lues » remplacent « Durée ». Le CSV garde ses colonnes et en ajoute quatre à la fin.
- `verify` attend la fin de chaque requête ClickHouse avant de lire sa réponse : une erreur survenue en route est dite comme telle.

### Ce que cela ne dit pas

- Les durées viennent d’une seule exécution. C’est un ordre de grandeur, pas une mesure de performance.
- La clé conseillée est une estimation. Elle est vérifiée sur un vrai ClickHouse, mais avec des données fabriquées.
- Les pipelines Logstash ne figurent pas dans le rapport sans données.

### Bancs

- `npm run test:partage` : des témoins placés dans plus de 3 600 requêtes, aucun ne ressort. Les 14 748 requêtes des tableaux publics d’Elastic, une fois masquées, gardent leur verdict et leurs remarques, sauf 3.
- `tests/clickhouse/tri.mjs` : la clé conseillée lit à peu près aussi peu de lignes que la meilleure des six essayées.
- Tests ES|QL d’Elasticsearch : 3 858 résultats identiques, contre 3 854, et 123 écarts connus, contre 127.

## [1.16.1] - 2026-12-24

**Des requêtes annoncées « prête » rendaient un autre résultat qu’Elasticsearch.** Cette version les corrige, ou les signale. Côté ES|QL, les tests officiels d’Elasticsearch passent de 2 740 à 3 854 résultats identiques, et de 732 à 127 écarts, chacun avec sa raison. Côté DSL, 86 cas de plus sont comparés à Elasticsearch 7.17, 8.19 et 9.5, et rendent le même résultat. Six d’entre eux demandent une colonne `Nullable`.

### À retraduire

Si une de vos requêtes DSL utilise ce qui suit, traduisez-la de nouveau. Rien ne le signalait :

- **Date incomplète** : `@timestamp: "2026-03-10"` ne trouvait que les documents de minuit. Elle désigne maintenant toute la journée, comme dans Elasticsearch. De même pour une heure, une minute, une seconde ou une année seule, dans `term`, `terms`, `match`, une plage ou KQL.
- **`query_string`, donc la barre de recherche de Kibana en Lucene** : `a OR b AND c` y vaut « b et c », car Lucene n’a pas de priorité entre AND et OR. `équipe:(Support Engineer)` cherche « Support Engineer » d’un bloc dans un mot-clé.
- **`terms` sur un champ texte** : chaque valeur se compare à un mot, et non au texte entier.
- **Options d’agrégation ignorées, ou mal appliquées** : `missing` et `min_doc_count` (`histogram`, `multi_terms`), `missing` (`date_histogram`, plages), `hard_bounds`, `missing_bucket` dans un `composite`, `from` dans un `top_hits`.
- **Plages (`range`, `date_range`, `ip_range`)** : rendues dans l’ordre de leurs bornes. Sur un champ multivalué, la requête échouait.
- **Pagination par `search_after`** : les documents sans la valeur de tri n’étaient jamais rendus.
- **Adresses IP rangées en texte** : `10.0.0.9` se trie avant `10.0.0.10`, y compris pour choisir les premiers d’un top N à égalité. Les champs `version` suivent leur ordre propre.
- **Champ texte à plusieurs valeurs**, rangé dans un `Array` : la recherche plein texte échouait.
- **Dates d’avant 1970** (naissance, embauche) : un `date_histogram` les réunissait toutes au 1er janvier 1970.

### Signalé

- **Recherche sans tri** : Elasticsearch rend les documents les mieux notés, SQL en garde d’autres. La requête est maintenant « à vérifier ».
- **`fuzziness` dans un `match`** : elle est traduite, « à vérifier ». Elle était ignorée, avec une remarque.
- Un script dans `histogram`, `date_histogram` ou une plage, et les options `type` et `escape` de `query_string`, sont « à reprendre » : ils étaient ignorés.
- `term` et `terms` avec une valeur `null` : refusés, comme par Elasticsearch.
- `passerelle verify` et la validation du SQL échouaient sur toute recherche qui porte un `timeout`.

### ES|QL

- **Champs à plusieurs valeurs** : tris, regroupements, comparaisons, `MV_EXPAND`, `FIRST` et `LAST` suivent les règles d’Elasticsearch.
- **`LOOKUP JOIN`** quand les deux tables ont des colonnes du même nom, `IN` avec une sous-requête, `FORK` et sous-requêtes dont les colonnes diffèrent.
- **Conversions** : une valeur qui dépasse le type rend `null`. Dates en nanosecondes, adresses et versions gardent leur nature d’une étape à l’autre.
- **`SET time_zone`** vaut pour toute la requête.
- Un argument ou une option que la traduction ne connaît pas fait refuser la requête, au lieu d’être ignoré.

Le guide dit dans quels cas rares le résultat diffère encore sans être signalé : sommes au-delà de 64 bits, dates hors limites, listes dans un champ `flattened`.

### Bancs

- `npm run test:options` essaie chaque option acceptée : elle doit changer le SQL ou produire une remarque.
- Le banc ES|QL lit les tests d’Elastic comme Elasticsearch les lit. Il en comptait mal une partie.
- Le banc différentiel passe de 475 à 561 cas.

## [1.16.0] - 2026-12-24

**Tous les tableaux de bord publics d’Elastic, comparés à un vrai Elasticsearch.** Les 1 476 tableaux des intégrations Elastic (16 049 panneaux) se traduisent, et chaque panneau est joué des deux côtés sur les mêmes documents. 13 867 panneaux rendent le même résultat des deux côtés et 1 884 sont du texte. Pour 265, on ne peut pas conclure : centiles sur très peu de documents, ou panneau vide des deux côtés. 29 s’écartent pour une raison relue et listée, et 4 citent un objet qu’Elastic n’a pas publié. Les documents sont fabriqués : ils remplissent les panneaux, ils n’imitent pas une vraie production.

### À retraduire

Si vous avez traduit un export Kibana avec une version précédente, refaites-le. Ces panneaux étaient faux, ou incomplets, sans que ce soit toujours signalé :

- **Vue de données propre au panneau** (Lens, « ad hoc ») : elle n’était pas reconnue. La requête lisait la table par défaut, sans filtre de temps.
- **Histogramme sur une autre date que `@timestamp`** (Lens) : la période s’applique à cette date, comme dans Kibana.
- **Choix enregistrés dans les contrôles** du tableau : ils filtrent maintenant chaque panneau.
- **Couche qui ignore les filtres globaux** : elle ne reçoit plus ceux du tableau.
- **Panneau qui a sa propre période** (« les deux derniers jours ») : il suivait celle du tableau. Son SQL porte maintenant la sienne, et le rendu l’affiche à côté du titre.
- **Groupes repliés** (« Collapse by » de Lens) : le panneau montrait une valeur par groupe au lieu de leur somme ou de leur moyenne. Le SQL réunit maintenant les groupes, comme Kibana.
- **Vega et TSVB** : la requête et les filtres propres à la visualisation étaient ignorés.
- **Formules Lens** : elles sont relues d’après leur texte, comme Kibana le fait à l’ouverture. `last_value` y prend le dernier document qui a une valeur.
- **Top N trié par une mesure**, sous un autre regroupement ou sur plusieurs champs : au-delà de `shard_size` groupes, ceux qui n’ont pas de valeur ne prennent plus la place des autres.
- **`top_hits` sans tri** : la requête échouait dans ClickHouse.
- **`hashCode()`** en Painless : l’empreinte de Java, et non une autre.

### Kibana

- **ES|QL** : les panneaux, les recherches et les contrôles ES|QL deviennent du SQL ClickHouse, séries temporelles (`TS`) comprises. `ENRICH`, `CHANGE_POINT`, `SAMPLE` et `COMPLETION` restent à reprendre.
- **Cartes** : une requête par couche, et le rendu les dessine sur les contours des pays.
- **Vega** : une requête par source de données. Le dessin se garde tel quel dans un outil qui lit Vega.
- **Groupe « Autre »**, formules, décalages dans le temps, valeurs cumulées, courbe de tendance d’un chiffre, contrôles, liens, images : traduits et dessinés.
- **Champs runtime que rien ne lit** : Kibana les joint à toutes ses requêtes ; ils ne bloquent plus un panneau.

### Rendu des tableaux

Le rendu a été repris en le posant à côté de captures d’un vrai Kibana 9.5, sur les mêmes données.

- **Axe de temps continu** : une tranche sans document garde sa place, et l’axe couvre toute la période. Les trous d’une courbe sont comblés quand Lens le demande.
- **Valeurs négatives** : elles étaient ramenées à zéro. Elles s’empilent maintenant sous le zéro.
- **Secteurs emboîtés**, treemap, tableaux croisés, barres horizontales groupées : dessinés comme dans Kibana.
- **Chiffres** : lisibles dans les petits panneaux, avec leur tendance à côté. Les tableaux écrivent le nombre entier (« 9 045 367 », et non « 9 M »).
- **Couches superposées** : dessinées sur les mêmes axes quand elles ont la même unité, séparées sinon.
- **Au-delà de huit séries empilées**, les plus petites sont réunies sous « Autres » : la hauteur des piles reste juste.
- Les panneaux ont la hauteur de ceux de Kibana, et leurs titres masqués le restent.

### Requêtes

- **Boucles Painless** (`for`, `while` à compteur, `break`, `continue`, `return`), `HashMap`, listes, motifs Java : traduits en `arrayFold()`. Le SQL est juste, mais long.
- **Positions** : `geotile_grid`, `geohex_grid`, `geo_centroid`, `geo_line`. Un `geo_point` devient une colonne `Point`.

### Bancs

- `npm run test:tableaux` joue les tableaux d’Elastic sur Elasticsearch 9.5 et ClickHouse, en CI. Tout écart non expliqué le fait échouer.
- `npm run test:esql` joue les tests officiels d’ES|QL : 2 740 résultats identiques, 732 écarts connus et listés, 2 488 tests hors de portée de la traduction.
- Un banc à la demande ouvre les tableaux dans un vrai Kibana et compare les requêtes qu’il envoie à celles que Passerelle traduit. Sur 1 463 tableaux ouverts, 10 980 requêtes sur 11 138 sont exactement celles de Kibana. Les autres sont surtout des panneaux que Kibana n’a pas demandés.

## [1.15.0] - 2026-12-23

**Kibana comparé panneau par panneau, et `top_hits` neuf fois plus rapide.**

### À retraduire

Quatre résultats étaient faux, traduction annoncée « prête » ou non :

- **Écart type sur de grands nombres** (`extended_stats`, Lens « Écart type ») : la somme des carrés débordait sur un entier de 64 bits, une durée en nanosecondes par exemple, et devenait négative. L’écart type lui-même était juste.
- **Débit d’un compteur** (Lens `counter_rate`) : après une remise à zéro, Kibana affiche la nouvelle valeur du compteur. La traduction affichait 0.
- **`bucket_script` avec une condition** : à la première tranche, où une dérivée n’existe pas encore, il rend une valeur absente comme Elasticsearch, et non celle du « sinon ».
- **`registered_domain`** (ingestion) : un champ absent n’est plus un échec, `ignore_missing` valant vrai par défaut.

### Vitesse

- **`top_hits`** : les colonnes de regroupement et de tri choisissent les lignes, et les autres ne sont lues que pour elles. Sur 5 millions de lignes : 0,13 s au lieu de 1,2 s, et vingt fois moins de données lues.
- **`terms` imbriqués** : la forme à une seule lecture a été mesurée sur 20 millions de lignes. Elle est jusqu’à six fois plus lente, ou manque de mémoire, dès que les groupes sont nombreux. Les deux lectures restent donc.

### Kibana

- **Quarante panneaux** sont joués sur Elasticsearch 7.17, 8.19 et 9.5 et sur ClickHouse, contre dix : vingt et une opérations de Lens et dix-neuf types de visualisation, listés dans la page de couverture.
- **Valeur fixe** de Lens : elle n’est pas dans le SQL, et c’est maintenant dit.

### Pipelines d’ingestion

- **Division** : entière entre deux entiers, comme en Java. C’était signalé « à vérifier ».
- **Dates** : `epoch_second`, `epoch_millis`, `strict_date_optional_time` et leurs variantes sont lus. Le jour de la semaine n’est plus vérifié, comme dans Elasticsearch.
- **`csv`** : une cellule entre guillemets peut être précédée d’espaces.
- **`user_agent`** : la version a ses quatre nombres (`84.0.4147.89`).

### Bancs

- `npm run test:clickhouse` mesure ce que chaque forme d’agrégation lit de la table, en lignes et en octets.
- Deux flux Elastic de plus en CI : treize en tout.

## [1.14.0] - 2026-12-23

**« Prêt » veut dire : même résultat.** Un pipeline annoncé prêt et qui donne autre chose que Logstash ou Elasticsearch fait maintenant échouer les tests. Les écarts trouvés sont corrigés, ou signalés.

### À retraduire

Ces constructions étaient annoncées « prêtes » et donnaient un autre résultat. **Si vos pipelines en contiennent, retraduisez-les :**

- **Dates sans heure, sans jour ou sans mois** (`yyyy-MM-dd`, `MMM yyyy`) : elles étaient toujours refusées (`_dateparsefailure`).
- **Dates qui finissent par `Z`**, avec un format à décalage (`yyyy-MM-dd'T'HH:mm:ss.SSSZ`) : refusées aussi. Un fuseau écrit GMT, UTC, EST ou PDT est maintenant lu.
- **`grok`** : avec plusieurs champs, Logstash s’arrête au premier qui correspond ; `break_on_match => false` était ignoré. Une capture facultative absente (`(?:%{NUMBER:octets:int}|-)`) donnait 0 ; une capture vide restait dans l’événement ; un nombre n’était pas lu comme du texte.
- **`mutate`** : `join` sur un tableau de nombres, `merge` avec des valeurs vides ou plusieurs champs.
- **`csv`** : une ligne mal formée reçoit `_csvparsefailure` au lieu d’être découpée au hasard.
- **`dissect`** : un motif qui finit par un délimiteur ignore la suite de la ligne ; une valeur peut contenir un saut de ligne.
- **`%{champ}`** sur un nombre à virgule rond : `1.0`, et non `1`.
- **Pipelines d’ingestion** : entre plusieurs motifs `grok`, celui qui correspond au début du texte passe d’abord ; `uri_parts` lit une adresse mal formée comme Java ; ISO8601 refuse une espace à la place du `T`.

### Signalé

- **Option ignorée** : toute option d’une entrée, d’un filtre ou d’une sortie Kafka que la traduction ne lit pas est dite « à vérifier ». Elle disparaissait sans un mot.
- **Codec** : `avro`, `multiline`, `cef`… sont « à reprendre » (`INPUT_CODEC`). Les données passaient telles quelles, pipeline annoncé prêt.
- **Écarts gardés** : la page de couverture liste les seuls écarts connus d’une traduction « prête », tous rares ou liés à un réglage.

### Vitesse

- **Démarrage de Vector** : un long script Painless pouvait demander six minutes de compilation (`auditd` d’Elastic) ; il en faut une seconde.

### Comparaison (`verify`)

- Un regroupement par booléen était dit différent : Elasticsearch rend 1 et 0, ClickHouse `true` et `false`.

### Bancs

- **Chaîne complète** (`npm run test:chaine`) : Logstash écrit dans Elasticsearch, Vector dans ClickHouse, avec la table, le pipeline et les requêtes traduits, et les réponses sont comparées. Joué avec les versions 7.17, 8.19 et 9.5.
- **Intégrations Elastic** : la CI rejoue les tests de onze flux. La page de couverture disait à tort qu’elle le faisait déjà. Les 132 flux « prêts » du dépôt d’Elastic qui ont des tests ont été joués : 127 sont identiques, 3 dépendent de règles écrites ailleurs, 2 portent un écart décrit.
- **Évaluation d’AI help** : elle ne se lance plus chaque semaine, seulement à la main.

## [1.13.1] - 2026-12-23

**Une page plus légère, et un résumé qui dit la bonne période.**

### Corrigé

- **Résumé d’une requête** : la phrase ignorait les arrondis. `now/d` se lisait « maintenant », et `now-24h/d` « les 24 dernières heures » alors que la requête remonte au début de la veille. Elle dit maintenant « début du jour », « la journée en cours », « la semaine précédente » ou « les 7 derniers jours complets ».
- **Borne haute oubliée** : quand elle était un paramètre ou un nombre (`epoch_millis`), le résumé n’en parlait pas. Un décalage vers le futur (`now+1d`) se lisait « il y a 1 jour ».
- Le SQL était juste dans tous ces cas : rien n’est à retraduire.

### Page

- **1,4 Mo au lieu de 1,8** (454 Ko compressés au lieu de 504) : les espaces et les commentaires du script et des styles ne sont plus livrés. Le nom des fonctions reste, pour qu’une erreur signalée soit lisible.

## [1.13.0] - 2026-12-23

**Passerelle en français ou en anglais, partout.** La page, les remarques, les verdicts, les commentaires du SQL et du VRL, les rapports, la ligne de commande, l’API, l’installeur et les guides.

### Choisir la langue

- **Page** : un bouton `EN` / `FR`, en bas de la colonne de gauche. La page suit d’abord la langue du navigateur, puis garde votre choix ; `?lang=en` dans l’adresse la fixe. Changer de langue garde les fichiers ouverts, les réglages et la section.
- **Ligne de commande** : `--lang fr|en` sur toute commande, ou `PASSERELLE_LANG`. Sinon la langue du système, et le français par défaut.
- **API** : `?lang=en` ou `Accept-Language`, sinon la langue du service. La réponse porte `Content-Language`.
- **Installation** : `./install.sh --lang en` pose des fichiers d’exemple anglais et règle le service. Helm : `lang: en`.
- **Guides** : chacun existe dans les deux langues, avec un lien de l’un à l’autre.
- **Exemples de la page** : traduits aussi, titres et noms de champs compris.

### À savoir avant de mettre à jour

- **La traduction ne change pas** : mêmes verdicts, même SQL et même VRL dans les deux langues. Seuls les commentaires et les messages diffèrent.
- **Sur une machine réglée en anglais** (`LANG=en_…`), la ligne de commande et le service répondent maintenant en anglais. `PASSERELLE_LANG=fr` garde le français.
- **Un script lit les codes, pas les textes** : le code des remarques, les champs JSON, le nom des fichiers, les colonnes d’une watch (`declenchee`) et les états d’AI help (`gardée`) sont les mêmes dans les deux langues.
- `consent: "lines"` et `--consent lines` sont acceptés comme `"lignes"` pour Log vers Vector.

### Corrigé

- **Exemple de CI d’AI help** (`deploy/ci/ai-help.yml`) : le dossier ajouté au `PATH` n’était pas celui du binaire, et la commande `passerelle` restait introuvable.

### Bancs

- `npm run test:langues` : chaque texte du code a son anglais, et quelque 770 entrées donnent le même verdict, les mêmes codes, le même SQL et le même VRL dans les deux langues.
- `npm run test:ui` : aucun texte français dans la page anglaise, sur quelque 150 écrans ; accessibilité dans les deux langues ; rien ne déborde sur téléphone.
- Dépendance de développement en plus, pour ces contrôles : `acorn`. Le programme livré n’a toujours aucune dépendance.
- La page pèse 1,8 Mo au lieu de 1,6 (504 Ko compressés au lieu de 420).

## [1.12.2] - 2026-12-23

Version non publiée séparément : ses changements sont livrés avec la 1.13.0.

**La page sur téléphone, et des raisons qui disent quoi faire.**

### Page, sur téléphone

- **Réglages** : la carte dépassait de l’écran, et la colonne des tables était presque entièrement cachée.
- **Copier et Télécharger restent visibles** en bas de l’écran. Dans Ingestion, il fallait faire défiler 16 000 pixels de configuration pour les atteindre.
- **Une section s’ouvre en haut**, et non là où la précédente en était.
- **Menu** : six sections en bas ; réglages, docs et thème passent en haut à droite. Les mots ne se touchent plus.

### Page, partout

- **Chaque raison du verdict est expliquée** en une phrase, sous son titre.
- **Kibana** : la première raison affichée est ce qui est à reprendre, avec le panneau concerné. Un tableau « À reprendre » n’affichait parfois qu’un « À vérifier ».
- **Rendu Kibana** : les titres des petites tuiles tiennent sur deux lignes au lieu d’être coupés.
- **Lot** : seuls les comptes non nuls sont affichés. **Réglages** : « Ajouter une colonne » pour les types de colonnes.

### Traduction

- **Tri décroissant sur une mesure qui peut rester vide** (issue 29) : une remarque dit qu’un groupe sans valeur sort en premier, comme dans Elasticsearch 8 et 9, alors que la version 7 le met en dernier (`EMPTY_GROUPS_FIRST`). Le SQL et le verdict ne changent pas.

### Bancs

- Deux cas de plus au banc différentiel (462). Ils infirment l’hypothèse de l’issue 29 : dans Elasticsearch 8 et 9, `shard_size` n’écarte pas le groupe sans valeur. Un test parcourt la page sur un écran de 390 pixels.

## [1.12.1] - 2026-12-23

**Des requêtes annoncées « prêtes » donnaient un autre résultat qu’Elasticsearch.** Deux familles, trouvées en rejouant les issues ouvertes : les agrégations imbriquées, et les pipelines qui choisissent des groupes. Le banc ne les voyait pas, parce que ses cas demandaient plus de groupes qu’il n’en existe, ou triaient dans l’ordre des clés.

### À savoir avant de mettre à jour

- **Retraduisez** les requêtes qui emploient `bucket_sort` ou `bucket_selector`, une agrégation imbriquée sous un `composite`, un `rare_terms` ou un `min_doc_count`, et les panneaux Kibana qui prennent le maximum, le minimum, la moyenne ou la somme (`max_bucket`…) d’une mesure filtrée : leurs **valeurs** ou leurs **groupes** pouvaient être faux.
- Les autres agrégations imbriquées avaient les bonnes valeurs, dans un **ordre** qui pouvait être faux.

### Corrigé

- **Kibana : pipeline sur une mesure filtrée ou une médiane** (issue 27). Le « maximum d’une moyenne filtrée » prenait le maximum du nombre de documents. En 1.11.2, ClickHouse refusait ce SQL ; en 1.12.0, il répondait faux.
- **`bucket_sort` et `bucket_selector`** choisissaient parmi tous les groupes. Elasticsearch retient d’abord les `size` premiers du regroupement, puis trie ou filtre ceux-là.
- **Sous-groupes d’un parent écarté** : la requête d’un sous-regroupement gardait les parents que `bucket_selector`, `bucket_sort`, `min_doc_count`, `rare_terms` ou la page d’un `composite` écartent.
- **Ordre des parents dans la requête d’un sous-regroupement** (issue 28) : par clé quand le tri porte sur une mesure ; et, par nombre de documents, l’ordre par défaut, compté sur les seules lignes de l’enfant (champ absent, filtre, champ multivalué, troisième niveau). C’est maintenant le rang du parent (`ordre_<nom>`), sans lecture de plus : 22 millions de lignes lues avant comme après sur une table de 20 millions. La colonne d’appoint `<nom>_doc_count`, qui servait à ce tri, disparaît du résultat.
- **Histogrammes triés par nombre ou par mesure** : les égalités sont départagées par la clé, comme dans Elasticsearch.
- `top_hits` : la remarque dit que les groupes sortent par clé.

### Essayer

- **La page est en ligne** : [olivmartins.github.io/passerelle](https://olivmartins.github.io/passerelle/). C’est le fichier de la dernière release, sa provenance vérifiée avant chaque mise en ligne. Vos fichiers restent dans le navigateur : la page n’envoie aucune requête, et un test le vérifie.
- **« Voir un exemple »**, sur l’accueil : un lot de cinq fichiers traduits, pour qui n’a rien à déposer.
- **README en anglais** : [README.en.md](README.en.md). L’interface et les guides restent en français.

### Bancs

- 30 cas de plus au banc différentiel (460), choisis pour que l’ordre des parents ne soit jamais celui des clés et que le top N écarte des groupes.

### À savoir

- Poids de la page : +6 Ko (budget porté à 1 561 000 octets).

### Documentation

- **README réduit à l’essentiel** : démarrer, un exemple, les fonctionnalités, les verdicts. Le détail est dans le [guide de traduction](docs/GUIDE.md), les listes de ce qui est traduit dans [COUVERTURE.md](docs/COUVERTURE.md), la construction depuis les sources dans [CONTRIBUTING.md](CONTRIBUTING.md).
- Les captures n’affichent plus le numéro de version. Le GIF d’AI help montre la page actuelle.
- `npm test` vérifie que chaque lien interne de la documentation mène à un fichier et à une section.

## [1.12.0] - 2026-12-23

**« Prête » veut dire « même résultat », même sans schéma.** Sur les 350 requêtes du banc d’alors, 24 étaient annoncées « prêtes » alors que leur SQL changeait une fois les colonnes connues. Le banc en compte maintenant 430, toutes rejouées aussi sans schéma contre Elasticsearch 7.17, 8.19 et 9.5. Avec ça : les gros exports ne bloquent plus le service ni la page, le verdict donne sa raison, et chaque remarque a un code stable.

### À savoir avant de mettre à jour

- **Le SQL généré sans schéma change** : il porte des conditions `IS NOT NULL` en plus, et certaines requêtes annoncées « prêtes » ne le sont plus. Retraduisez vos requêtes, en commençant par les formes citées sous « Traduction : corrigé ». Donner le mapping allège le SQL.
- **Des requêtes jusqu’ici acceptées sont refusées** : celles qu’Elasticsearch refuse aussi.
- **Service** : un gros export est calculé par un second processus. Le plafond livré (1 Go, unité systemd et chart Helm) suffit au réglage par défaut ; un plafond plus bas demande de réduire `PASSERELLE_CALCUL_MEMORY_MB`. De nouvelles réponses sont possibles : `413`, `429` et `503`.
- **Reverse proxy qui impose sa propre politique de sécurité (CSP)** : ajoutez `worker-src blob:`, sinon un gros export est calculé dans la page, qui se fige pendant ce temps.
- **Codes des remarques** : à partir de cette version, ils ne sont plus renommés. Si un script filtre sur un titre, passez au code (`id`).

### Traduction : modifié

- **Sans schéma, une colonne est supposée pouvoir être `NULL`** : un regroupement écarte les lignes sans le champ, un `must_not` les garde, comme Elasticsearch. Le SQL est juste que la colonne soit `Nullable` ou non ; il s’allège quand le schéma arrive. 331 des 430 requêtes du banc sont prêtes sans schéma, 357 avec.
- **« À vérifier » dit ce qui dépend vraiment du schéma** : la présence d’un champ (`exists`, `missing`, `value_count`), et les champs que la convention ECS déclare multivalués (`tags`, `host.ip`…). Une exclusion n’y suffit plus.
- **Lot : les mappings déposés servent aussitôt de schéma** aux autres fichiers. La vue le dit, et un bouton permet de ne pas les appliquer.

### Traduction : corrigé

- **Agrégations sur les groupes d’une autre** (`avg_bucket`, `sum_bucket`, `min_bucket`, `max_bucket`, `stats_bucket`, `extended_stats_bucket`, `percentiles_bucket`), annoncées « prêtes » sans avoir jamais été comparées à Elasticsearch :
  - `svc>latence.95` prenait la liste entière des centiles et rendait un faux maximum ; `svc>stats.avg` donnait un SQL refusé ;
  - `percentiles_bucket` interpolait entre les groupes : Elasticsearch prend la valeur d’un groupe ;
  - `extended_stats_bucket` ne rendait que la moyenne et l’écart type ;
  - une tranche vide comptait pour 0 dans une somme ; elle est sautée, ou compte pour 0 avec `gap_policy: insert_zeros`, désormais traduit ;
  - les chemins à travers un filtre (`svc>erreurs>_count`) et `svc._count` sont traduits, un chemin qui n’existe pas est refusé.
- **Réseaux CIDR** (`source.ip: "10.0.0.0/8"`), dans `term`, `terms`, `match`, `query_string` et KQL : la valeur était comparée comme un texte. Une colonne `String` rendait zéro ligne, avec un verdict « prête » ; une colonne `IPv4`, une erreur. C’est maintenant une plage d’adresses.
- **Plages d’adresses** (`range`, `ip_range`) sur une colonne `String` : comparées par valeur, plus par ordre alphabétique (10.0.0.9 vient avant 10.0.0.10). IPv6 compris. Une colonne dont rien ne dit qu’elle porte des adresses donne une remarque « à vérifier ».
- **Requêtes mal formées.** `{"query": "*"}` ou `{"bool": {"must": "x"}}` étaient ignorés : le SQL rendait tous les documents, avec un verdict « prête ». Elles sont refusées, comme par Elasticsearch.
- Une définition `aggs` écrite comme un texte occupait le moteur plusieurs secondes ; un tableau Grafana mal formé, une liste de processeurs qui n’en est pas une ou une date hors limites dans un journal levaient une exception.
- **`combined_fields`** exigeait tous les mots, même avec l’opérateur par défaut `or` ; `minimum_should_match` était ignoré.
- `boxplot` : une remarque dit que les moustaches `lower` et `upper` ne sont pas rendues.

### Gros exports

Un export Kibana de 30 Mo bloquait le service 18 secondes, montait à 1,7 Go de mémoire pour un plafond de 1 Go, et figeait la page 20 secondes.

- **Service : un gros corps est calculé par un processus à part.** `/healthz` répond en moins de 100 ms pendant le calcul, et la mémoire reste sous 850 Mio. Un export trop gros reçoit `413`, un calcul trop long `503`, une file pleine `429` : le service continue. Si le client part, le calcul s’arrête. Réglages : `PASSERELLE_CALCUL_PROCESSES`, `PASSERELLE_CALCUL_MEMORY_MB`, `PASSERELLE_CALCUL_TIMEOUT_S`.
- **Page : un gros export est calculé à part**, avec un bouton pour arrêter. Le plus long blocage passe de 20 s à moins d’une seconde. Dans un lot, les autres fichiers ont leur verdict tout de suite.
- Au-delà de 400 objets, la liste Kibana ne déplie que le tableau de bord choisi ; la recherche par titre trouve les autres.

### Page

- **Le verdict et sa raison d’abord.** « À vérifier » ne côtoie plus « 100 % » et une jauge verte : ce qui bloque est écrit à côté, trois points au plus. La pastille des remarques ne compte que ce qui demande une action ; informations et conseils sont repliés.
- **« Ajouter le mapping »**, depuis Requêtes : collez la réponse de `GET mon-index/_mapping`, les types de colonnes suivent. Les champs `ip` du mapping sont gardés (`ip_fields` d’un profil de table).
- **Lot : par où commencer.** Les causes d’abord, de la plus grave à la moins grave, avec leurs fichiers ; `RAPPORT.md` les reprend avec leur code.
- **Kibana a son entrée dans le menu** (`#kibana`).
- **Réglages** : la table, les colonnes et le fuseau en tête, le reste replié.
- La page affiche sa version, et demande confirmation avant de quitter un lot dont l’archive n’est pas téléchargée.
- Page Docs réécrite : elle décrivait des technologies que le projet n’utilise pas (React, Fastify, OpenAPI). Un test vérifie que chaque route citée existe.

### Accessibilité

- Textes secondaires et commentaires de code : contraste d’au moins 4,5, en clair et en sombre (3,3 et 3,8 avant).
- Au clavier : la croix d’un fichier se prend et se presse, les zones qui défilent aussi, Début et Fin parcourent les onglets. Chaque onglet est relié à son panneau.
- axe-core passe sur 86 écrans dans la CI, sans violation admise.

### API et ligne de commande

- **Chaque remarque a un code stable** (`id` : `SCHEMA_MISSING`, `IP_ASSUMED`…), dans l’API, les inventaires JSON, l’outil MCP `passerelle_holes` et la ligne de commande. Les titres peuvent être réécrits, pas les codes. Les points propres aux objets Kibana, Grafana et Watcher (`issues`) n’en ont pas encore.

### Bancs

- **Variante sans schéma** : chaque cas du banc différentiel est rejoué sans connaître les colonnes. Une réponse fausse annoncée « prête » est un échec.
- Le banc passe à 430 cas : les formes « prêtes » que rien ne comparait à Elasticsearch, un champ `ip`, des valeurs que l’échappement abîme, des mesures négatives, le changement d’heure de New York et des requêtes qu’Elasticsearch refuse. `npm test` refuse maintenant qu’une forme sorte « prête » sans y être comparée.
- **Fuzz** : 2 000 entrées abîmées à chaque `npm test`, 150 000 la nuit.
- **Banc de charge** (`npm run test:charge`), joué par la CI.

### À savoir

- Un champ multivalué hors convention ECS ne se devine pas. ClickHouse refuse en général la requête ; un tri sur une telle colonne, lui, passe et diffère. Déclarez la colonne `Array(…)`.
- Un `top_metrics` trié sur un champ texte, qu’Elasticsearch refuse, n’est refusé que si le schéma est connu.
- Poids de la page : +42 Ko (budget porté à 1 554 000 octets).

## [1.11.2] - 2026-12-22

**Correctif de sécurité : un fichier piégé ne devient plus du code.** Un export, un pipeline ou une requête écrits par un tiers pouvaient glisser du SQL ou du VRL dans les fichiers générés (audit de sécurité n° 1, 5 et 6). Un nouveau banc le vérifie sur chaque chaîne et chaque clé des exemples.

### Sécurité

- **SQL.** Un modèle `{{…}}` placé dans un nom de champ, ou après une colonne dont le nom porte une apostrophe, était recopié tel quel dans la requête. Il est désormais échappé pour l’endroit où il se trouve, et les chaînes sont repérées par une lecture lexicale du SQL. Identifiants d’objets Kibana et de watches, valeur d’une condition et motifs d’index ne sortent plus de leur commentaire.
- **VRL.** Un `id` de filtre Logstash sur deux lignes sortait de son commentaire, avec un verdict « Prête ». Trouvé par le banc : un motif où une barre précède une apostrophe (`\\'`) fermait l’expression régulière, et la suite devenait du code.
- **YAML.** Vector lit le YAML 1.1, où U+0085, U+2028 et U+2029 finissent la ligne : la suite d’un texte recopié sortait du programme VRL et cassait la configuration. Une valeur qui porte un caractère de contrôle s’écrit entre guillemets doubles, échappée.
- **CSV.** Un titre qui commence par `=`, `+`, `-` ou `@` n’est plus lu comme une formule par le tableur (inventaire Kibana, watches, `verify`, `assist`).
- **La page ne donne plus la configuration du service sans jeton.** Dès qu’un jeton est configuré, elle s’ouvre avec les valeurs par défaut, le dit, et charge celle du service avec un jeton de portée `translate`, gardé en mémoire. Derrière un proxy de confiance qui transmet l’identité de l’utilisateur, rien ne change.

### À savoir avant de mettre à jour

- Service à jeton, sans proxy qui transmet l’identité : vos utilisateurs saisissent un jeton pour retrouver leurs tables dans la page (voir [INSTALL](docs/INSTALL.md)).
- Service derrière un proxy de confiance : l’en-tête d’identité ouvre aussi la configuration dans la page. Le proxy doit l’écrire lui-même à chaque requête, jamais laisser passer celui du client.
- Un motif Logstash ou Painless qui écrit `\'` pour une apostrophe la reconnaît enfin : la traduction cherchait une barre en plus.

### Ajouté

- **Banc d’injection** (`npm run test:injection`, dans `npm test` ; toutes les positions en CI) : chaque chaîne et chaque clé des cas et des exemples reçoit des charges, et un analyseur lexical indépendant du moteur vérifie qu’aucune ne devient du code.
- **Contrôle de publication** (workflow « Publication ») : chaque jour, la version et les téléchargements annoncés par le README doivent exister. La release refuse une étiquette qui ne porte pas la version de `package.json`.

### Corrigé

- Une longue liste qui contient un modèle `{{…}}` n’est plus rangée dans une table nommée : la valeur n’est connue qu’à l’exécution.
- « Log vers Vector » : un horodatage illisible dans l’échantillon ne fait plus échouer la traduction.

### À savoir

- Poids de la page : +4 Ko (budget porté à 1 513 000 octets).

## [1.11.1] - 2026-12-22

**Correctif de sécurité : la validation Vector du service ne fait plus rien lire, lancer ni exécuter à Vector** (audit de sécurité n° 3). Le constat a été rejoué avec Vector 0.59 avant d’être corrigé, et il était plus large que ne le disait l’audit.

**Les tableaux de bord Kibana se voient, avant et après.** Un export déposé s’ouvre sur son rendu, et chaque panneau se compare entre Elasticsearch et ClickHouse.

### Sécurité

- **Ce qui était possible.** `/v1/validate/vector`, avec un jeton de portée `validate`, et les épreuves d’AI help, sur des configurations tirées des entrées de l’appelant, lançaient `vector validate` sous le compte du service et renvoyaient sa sortie. Rejoué :
  - un `remap` dont le programme est lu dans un fichier (`file: /proc/<pid>/environ`) recopiait le fichier dans le diagnostic de compilation : l’environnement du service, jeton d’API et mot de passe ClickHouse compris. Dans l’image conteneur, le service est le processus 1 ;
  - un magasin de secrets `exec` lançait sa commande dès le chargement de la configuration ;
  - une transformation `lua` exécutait son code dès la validation ;
  - une table d’enrichissement lit son fichier dès le chargement.
- **Ce que fait le service désormais.**
  - Vector relit d’abord la configuration sans rien charger ni exécuter (`vector convert-config`), et la règle s’applique à l’arbre qu’il en tire : ce qui est contrôlé est exactement ce qui est validé.
  - Sont refusés avant `vector validate`, avec l’endroit et la raison (`refused` dans la réponse) : un programme VRL lu dans un fichier (`file`, `files`), un magasin de secrets, une table d’enrichissement, une transformation `lua`, un fichier d’identifiants ou de configuration (clé en `_file` ou `_path` hors des certificats d’un bloc `tls`), un `data_dir` autre que celui de la validation, un chemin sous `/proc` ou `/sys`, une adresse `file:`, une option librdkafka qui lit un fichier, charge une bibliothèque ou lance une commande (`*.location`, `plugin.library.paths`, `sasl.kerberos.kinit.cmd`…).
  - Les références `${…}` valent « validation » avant que Vector ne lise le texte, valeur par défaut comprise (`${X-…}`, `${X:-…}`) : une valeur par défaut, écrite par l’appelant, ne peut plus ajouter de clé après le contrôle.
  - Un JSON est relu par le service et transmis avec le `data_dir` de la validation, qui ne lui était pas imposé.
  - Un Vector qui ne connaît pas `convert-config` : la validation est refusée, et le message dit quoi installer.
- `SECURITY.md` : la version maintenue est 1.11.x (le fichier annonçait encore 1.3.x).

### À savoir avant de mettre à jour

- Une configuration qui porte une table d’enrichissement (base GeoIP, dictionnaire CSV : traductions des filtres `geoip` et `translate`) n’est plus validée par le service. Validez-la sur la machine de Vector (`vector validate`) ou avec `passerelle verify pipelines`.
- Le service a besoin d’un Vector qui connaît `vector convert-config` (la CI emploie 0.59).
- Les certificats TLS cités restent lus par Vector, sans que leur contenu soit recopié : la portée `validate` reste à donner à des appelants de confiance.

### Ajouté

- **Onglet « Rendu »** (Autres › Kibana), premier onglet d’un tableau de bord ou d’une visualisation : disposition de Kibana (`gridData`, sections), un graphique par panneau (courbes, aires, barres, secteurs, chiffres, cartes de chaleur, tableaux), infobulle, vue « Valeurs », thème sombre, téléphone. Le titre d’un panneau ouvre son SQL. Les données sont fictives tant qu’aucun rapport n’est chargé, et la page le dit.
- **`passerelle verify dashboards export.ndjson --out rapport/`** : chaque panneau rejoué sur Elasticsearch et sur ClickHouse, filtres du tableau de bord compris, comparé par le comparateur du banc, puis dessiné côte à côte dans un rapport HTML autonome. Le JSON du rapport s’ouvre dans la page. `--no-es` : ClickHouse seul ; `--title` : un tableau de bord. Codes de sortie de `verify`.
- **Banc des tableaux de bord** (`npm run test:boards`), joué par la CI contre les trois versions d’Elasticsearch, avec deux contre-épreuves.
- Moteur : `kibanaBoard` (disposition et forme de chaque résultat), `board.js` (tracés SVG, sans dépendance), `eqBindTime`.
- `tests/server/garde-vector.mjs`, contre un vrai Vector (CI, job « Compilation du VRL des pipelines d’ingestion ») : une contre-épreuve montre qu’un `vector validate` direct fait sortir l’environnement d’un autre processus du même compte ; chaque configuration dangereuse est refusée sans fuite ni commande lancée ; les 68 configurations générées pour `examples/logs` (YAML et TOML) restent valides.
- Image AI help (CI, job « Image conteneur ») : `/v1/validate/vector` sur `/proc/1/environ` est refusé et le jeton ne sort pas ; une configuration ordinaire reste validée par le vrai Vector.
- `tests/server/run.mjs` : la règle sur des arbres tels que les rend `convert-config`, l’interpolation des `${…}`, et le refus par l’API sans lancer `vector validate`.

### Corrigé

- **`verify queries` compare enfin les panneaux d’un export Kibana** : leur période (`{{time_from}}`, `{{time_to}}`) reçoit la fenêtre comparée. Ils étaient tous « non comparés » (14 requêtes sur 19 dans l’exemple).
- `verify queries` : des documents dont le SQL ne rend pas `_id` sont « non concluants », plus « différents ».

### À savoir

- Poids de la page : +57 Ko (budget porté à 1 510 000 octets).
- Centiles sur peu de documents : Elasticsearch 8 et suivants n’interpolent pas comme `quantilesTDigest` (5 % d’écart mesuré sur 50 documents). Le panneau est « non concluant », avec la raison, quand `quantilesExactInclusive` retrouve la valeur d’Elasticsearch.
- Le groupe « Autres », la sélection enregistrée des contrôles et les décalages temporels de Lens ne sont pas rejoués.

## [1.11.0] - 2026-12-13

**Une page d’accueil : déposez vos fichiers, c’est tout.** L’interface s’ouvre sur « Que voulez-vous migrer ? ». On y dépose des fichiers ou un dossier entier : chacun est reconnu par son contenu, ouvert dans sa section et traduit, et un dossier donne un lot, avec un verdict par fichier et une seule archive. Trois clics au plus de l’accueil au résultat. Quand on ne sait pas quoi fournir, une barre courte propose des phrases toutes faites ; AI help n’y est consulté que sur demande, et seule la phrase part. Et la page s’épure : une colonne étroite, une icône et un mot par section, des titres sans paragraphe.

**AI help, suite et fin du plan : acceptations versionnées, déploiement et évaluation, options.** Une proposition acceptée s’écrit dans le dossier `ai-help/` du dépôt et se rejoue **sans modèle**, garde comprise : la génération dépend du modèle, l’application jamais. Le guide : [docs/AI-HELP.md](docs/AI-HELP.md).

### Sécurité

- **Fichiers apportés à la page, bornés** (moteur, `batch.js`) : texte seulement (un fichier binaire est écarté), 32 Mio par fichier, 200 fichiers et 64 Mio par dépôt ; dans un dossier, `.git`, `node_modules`, `vendor`, `dist`, `build` et les fichiers cachés sont ignorés, et seules les extensions connues sont lues. Un fichier écarté l’est avec sa raison.
- **Rien ne sort** : les fichiers déposés, choisis ou collés sont traduits dans le navigateur, jamais envoyés au service ni à un modèle, jamais gardés dans le stockage du navigateur. Seul un Ctrl+V de l’utilisateur lit le presse-papiers.
- **Un `passerelle.yaml` trouvé dans un lot n’est pas importé** : la configuration ne change que sur sa page, explicitement.
- **Noms de fichiers** : affichés comme du texte ; nettoyés avant d’entrer dans une archive (ni `..`, ni chemin absolu, ni caractère hors de lettres, chiffres, point, tiret et soulignement) ; échappés dans le rapport.

### Ajouté

- **Accueil : le dépôt au centre.** « Déposez vos fichiers ou un dossier », « Choisir des fichiers », « Choisir un dossier » (pas sur téléphone, où les navigateurs ne l’offrent pas). Chaque fichier va à la section que désigne son contenu : mappings, analyseurs et journaux sans extension `.log` compris. De l’accueil à l’archive : « Choisir des fichiers », le fichier, « Télécharger » ; un test d’interface tient ce compte.
- **Lot** : un dossier, ou des fichiers de plusieurs sections, donnent la vue Lot. Un verdict par fichier, « Ouvrir » pour le voir dans sa section, les fichiers écartés avec leur raison, et « Télécharger tout » : une archive `passerelle-lot.zip`, un dossier par section (ses traductions et ses remarques), `RAPPORT.md` et `passerelle.yaml`. Le nom du dossier déposé titre le lot.
- **Coller n’importe où** : un Ctrl+V hors d’un champ ouvre le contenu reconnu (requête, pipeline, export, journal) dans sa section, traduit ; un contenu non reconnu n’ouvre rien. Dans un éditeur, le collage reste celui de l’éditeur.
- **Accueil : une barre de recherche qui mène à la bonne section.** La page s’ouvre sur « Que voulez-vous migrer ? ». On y dit en quelques mots ce qu’on veut faire, ou on y dépose un fichier :
  - la barre est courte et sûre : une ligne, 100 caractères au plus, lettres, chiffres et ponctuation simple (chevrons, accolades, crochets, guillemets droits, `$`, `|`, `=`… sont retirés), compteur à l’approche de la borne ;
  - pendant la frappe, elle **propose des phrases toutes faites** (« Traduire mon tableau de bord Kibana en SQL », « Convertir mon pipeline Logstash en VRL »…), les mots tapés en gras, avec la section et l’onglet d’arrivée et ce qu’il faudra fournir. Tab reprend une phrase, Entrée ouvre sa section, les flèches choisissent ;
  - une phrase libre est aussi aiguillée, dans le moteur (`intentRoute`, `intentSuggest`), y compris dans le fichier autonome. Il tolère les fautes de frappe et lit le sens de la phrase : « en SQL » est la cible, « Kibana » la source ;
  - un contenu collé (requête, pipeline, export, journal) n’entre pas dans la barre : reconnu sans modèle (`intentSniff`), il peut s’ouvrir dans son banc ; un long texte non reconnu est refusé, avec le chemin pour déposer le fichier ;
  - un clic dans la barre vide (ou ↓) montre les exemples, et un exemple choisi ouvre sa section ;
  - Ctrl+K (ou /) y ramène ; l’adresse suit la section (`#dsl`, `#tools`…), et le bouton Précédent du navigateur revient à l’accueil.
- **AI help depuis l’accueil**, quand l’aiguillage local hésite et sur demande seulement : `POST /v1/ai-help/intent` (portée `ai_help`). Ne part que la phrase, masquée, avec la même borne et les mêmes caractères que la barre (sinon 413 ou 400) ; le modèle choisit dans la liste fermée des sections, et toute autre réponse est refusée. Voir [docs/AI-HELP.md](docs/AI-HELP.md#laccueil).
- **Acceptations versionnées** ([le dossier ai-help/](docs/AI-HELP.md#acceptations-versionnées--le-dossier-ai-help)) :
  - un fichier YAML par proposition acceptée (`passerelle.ai-help/v1`), appliqué au trou de même empreinte. La garde est rejouée, et les valeurs reviennent de la source, masquée comme à l’envoi : elles ne sont jamais recopiées dans le fichier ;
  - `passerelle ai-help accept <rapports> --into ai-help/ [--only …]` et `passerelle ai-help check ai-help/ [--fail-on stale,orphan]` (applicable, périmée, orpheline, refusée) ;
  - `--ai-help ai-help/` sur toutes les commandes de traduction, et `--fail-on stale` ; `propose --ai-help` ne renvoie pas un trou déjà accepté ;
  - l’API : une enveloppe `{ "ai_help": { "input", "accepted" } }` sur les routes de traduction, qui rendent `ai_help: { holes, filled, refused, stale }` ; `ai_help.accepted_dir` pour les acceptations du service ;
  - l’interface : « Exporter ai-help/ » dans le panneau, et une même application (`aihFill`) que la CLI et l’API ;
  - un exemple de CI qui rejoue `ai-help/` sans modèle ni secret : [`deploy/ci/ai-help.yml`](deploy/ci/ai-help.yml).
- **Évaluation** : `passerelle ai-help eval` porte sur des trous réels et sur des trous synthétiques, où le moteur masque une clause qu’il sait traduire et le banc compare au SQL du moteur. Il rend un rapport par profil et par emplacement (taux gardé, compilé, exécuté, confirmé ; essais ; latence p50 et p95 ; jetons), avec des seuils (`--min-rate`, `--min-confirmed`) et un budget (`--max-tokens`). Le workflow [`ai-help-eval.yml`](.github/workflows/ai-help-eval.yml) tourne chaque semaine, sur `main` seulement, dans un environnement protégé. `npm run test:ai-help:local` lance le diagnostic et l’évaluation contre un modèle local.
- **Déploiement** ([section du guide](docs/AI-HELP.md#déploiement)) :
  - systemd : surcharge `ai-help.conf`, livrée dans l’archive, avec le jeton par `LoadCredential` et le cache par `CacheDirectory` ;
  - image `docker build --target ai-help`, avec `clickhouse local` et Vector (archive vérifiée par SHA-256), construite et vérifiée en CI ;
  - Docker Compose, avec le jeton du modèle en secret fichier ;
  - chart Helm `deploy/helm/passerelle` : AI help désactivé par défaut, jeton monté en fichier, `NetworkPolicy` de sortie ; vérifié en CI ;
  - `deploy/model/` (Ollama derrière un proxy TLS à jeton, `Modelfile` versionné) et `deploy/model/local/`.
- **Traces OpenTelemetry** aux conventions GenAI : un span `chat <modèle>` par appel (modèle, hôte, jetons) et un span par épreuve, jamais le contenu.
- **ES|QL et EQL** (règles de détection, recherches, Lens) : des trous `ch.statement` sur la table de leurs index et ses colonnes, avec le code de la requête (littéraux masqués) et des exemples de la même langue. Les routes acceptent une sorte de trou (`routes: { esql: raisonnement, eql: raisonnement }`), et une proposition acceptée s’ajoute à l’objet avec sa CTE `base`.
- **Log vers Vector** : le trou `vrl.parse` a son ancre dans le VRL, après la marque d’échec. Les lignes ne partent qu’avec deux accords : `logs` dans `ai_help.data.domains`, et le consentement de l’utilisateur à chaque demande (case à cocher, `consent: "lignes"`, `--consent lignes`).
- **Serveur MCP** sans SDK : `passerelle mcp`, avec les outils `passerelle_holes` et `passerelle_check_proposal`. Ce dernier éprouve un code proposé sans modèle, et rend l’acceptation à écrire dans `ai-help/`.
- **GIF d’AI help** dans le README (modèle scripté, `npm run demo:ai-help`).

### Modifié

- **Une page épurée.** La colonne de gauche devient étroite : une icône et un mot par section (Accueil, Requêtes, Logs, Ingestion, Autres, puis Réglages et Docs), le détail dans l’infobulle, et sept entrées au lieu de huit, sur ordinateur comme dans la barre du bas sur téléphone.
  - « API et IaC » et « Architecture » se réunissent sous « Docs », avec un sélecteur ; « Configuration » devient « Réglages », « Log vers Vector » « Logs », « Autres sources » « Autres » ;
  - le thème se choisit par une icône ; l’encart ClickHouse et Kafka quitte la colonne (ces valeurs sont dans Réglages) ;
  - chaque section s’ouvre sur son seul titre, sans paragraphe d’explication ;
  - l’accueil garde la question, la zone de dépôt et la barre : sa carte des sections, ses exemples en puces, la liste des formats et son pied de page disparaissent.
- La barre de l’accueil passe sous la zone de dépôt, en recours (« ou demandez ») ; son trombone disparaît, la zone de dépôt le remplace.
- La page s’ouvre sur l’accueil, et non plus sur la dernière section visitée. Une adresse qui désigne une section (`passerelle.html#logs`) l’ouvre directement ; l’outil choisi dans Ingestion et Autres reste mémorisé.
- **Une requête qu’Elasticsearch refuserait est « non reconnue »** : chemin de tri inconnu ou invalide, `query_string` mal formée, `global` imbriquée, intervalle, sens ou mode inconnus. AI help y propose de corriger l’entrée (`input.fix`), plus de remplir une traduction. Sur le banc DSL, les cas « à reprendre » passent de 16 à 2 (`more_like_this`, pipeline au chemin profond) ; les 14 autres sont refusés par Elasticsearch lui-même.
- **`ai-help propose` découvre les entrées comme les commandes de traduction** : mêmes extensions par banc ; `passerelle.yaml` et `ai-help/` écartés en parcourant un dossier (pour toutes les commandes) ; un `pipelines.yml` traduit d’un bloc avec les fichiers qu’il désigne, au lieu de fragments `conf.d` traduits un par un et d’un `pipelines.yml` pris pour une entrée illisible ; les pipelines d’ingestion, documents de schéma, exports Kibana et watches d’un dossier lus ensemble. Les rapports de `--out` sont nommés d’après le chemin de l’entrée.
- `model_token_file` lisible par le groupe du service est admis (secret Kubernetes monté en `0440` avec `fsGroup`) ; lisible par un autre groupe ou par tous, il reste refusé.
- Interface : le compteur dit « N à vérifier, dont M AI help ».

### Corrigé

- La retraduction d’AI help pour Log vers Vector écrasait les options par défaut par des valeurs absentes : le journal devenait « non reconnu » (« format inconnu »).
- Interface, écran peu haut : la colonne de navigation se resserre et garde le choix du thème visible ; elle défile au besoin.

### Mesures

- `dist/passerelle.html` : 1 446 271 octets, +66,7 Ko depuis 1.10.0 (budget porté à 1.10.0 + 70 Ko) : l’accueil, 49,2 Ko (barre, phrases proposées et aiguillage local du moteur, styles) ; le dépôt de fichiers et de dossiers, le collage et la vue Lot, 19,8 Ko ; l’amorce d’AI help et la part du moteur pour les trous synthétiques de l’évaluation, les sources ES|QL et EQL et l’ancre des journaux, 3,9 Ko ; l’épuration de la page en retire 6,2 Ko.
- Banc DSL : 243 prêtes, 89 à vérifier, 2 à reprendre, 16 non reconnues.
- Images du README régénérées depuis l’interface de cette version, en thème clair et sombre : le GIF de démonstration commence par un lot déposé sur l’accueil, et les images de l’accueil et d’un lot s’ajoutent. `npm run demo` produit aussi les images fixes (accueil, lot, Lecture, Remarques, topologie d’un pipeline Logstash), jusqu’ici faites à la main.

## [1.10.0] - 2026-12-05

**AI help.** Quand une traduction bloque, Passerelle demande à un modèle de langage ce que le moteur n’a pas su produire. Le modèle est un service distant par défaut ; un modèle local n’est admis que sur la boucle locale, pour les tests. Passerelle juge ensuite la proposition, et vous l’acceptez. Une proposition n’est jamais une traduction : au mieux « à vérifier », jamais « prête ». Le guide : [docs/AI-HELP.md](docs/AI-HELP.md).

Cette version réunit les quatre premières étapes d’AI help (trous typés ; configuration et client du modèle ; orchestrateur, épreuves, API et ligne de commande ; interface), précédées d’un correctif de sécurité du service.

### Sécurité

- **Sans jeton, l’API n’est plus joignable depuis le réseau** (audit de sécurité n° 2). La garde « localhost seulement » ne lisait que l’en-tête `Host`, écrit par le client : elle arrêtait un navigateur (DNS rebinding), pas un client du réseau, qui passait avec `-H 'Host: localhost'`.
  - `passerelle serve` **refuse de démarrer** sans jeton (`PASSERELLE_TOKEN` ou `server.tokens`) sur une adresse d’écoute qui n’est pas celle de la boucle locale (`0.0.0.0`, `::`, une adresse du réseau), avec le correctif dans le message. Un rechargement (`SIGHUP`, `systemctl reload`) qui retirerait le dernier jeton d’un service ouvert au réseau est refusé de même : la configuration précédente reste en place.
  - En mode sans jeton, la **connexion elle-même** doit venir de la boucle locale (`127.0.0.0/8`, `::1`), en plus de l’en-tête `Host`.
  - Le message de démarrage dit ce qui est vrai : « aux seules connexions de la boucle locale ».
  - **Image conteneur** : elle écoute sur `0.0.0.0` ; elle démarre donc seulement avec un jeton (`-e PASSERELLE_TOKEN=…`, comme l’indiquait déjà le README). La CI vérifie le refus sans jeton, puis le refus d’un appel sans jeton portant `Host: localhost`, puis une traduction avec le jeton.

### Ajouté

- **Les trous typés, dans les neuf bancs.** Chaque élément « à reprendre » d’une traduction devient un **trou** : sa sorte, l’emplacement à remplir (`ch.bool`, `ch.expr`, `ch.agg`, `ch.statement`, `ch.type`, `vrl.block`, `vrl.parse`, `input.fix`), un tri (`model`, `rules`, `explain`, `none`), le fragment d’origine, la raison du traducteur, le contexte strictement nécessaire (la table et ses seules colonnes, la CTE `base`) et une empreinte SHA-256 stable. Voir [Les trous](docs/AI-HELP.md#les-trous).
  - **Requêtes** : clauses non traduites, agrégations et pipelines sans équivalent, `script_fields`, tris scriptés, champs runtime. Le banc DSL compte 16 cas à reprendre, et chacun a un trou par élément à reprendre.
  - **Ingestion** : Painless et processeurs sans équivalent (Elasticsearch), filtres `ruby` et plugins sans équivalent (Logstash), avec le tri `rules` quand le sous-ensemble de Ruby de `passerelle assist` sait lire le filtre.
  - **Autres sources** : Kibana (ES|QL, EQL, décalage temporel ; Vega et Maps en explication seulement), Watcher (conditions et transformations en script ; entrées `http` et chaînées en explication), Grafana, Schéma (`percolator`, `join`… → type ClickHouse), Analyseurs.
  - **Log vers Vector** : les lignes qu’aucun format ne lit (`vrl.parse`), exclues par défaut de ce qui part vers le modèle.
  - Un trou partagé par plusieurs objets (Kibana, Watcher, Grafana) ne se compte qu’une fois ; la liste est triée par nombre d’objets débloqués.
  - **Ancres dans le code produit** : le marqueur d’un trou (`throwIf(1, …)`, commentaire `# À TRADUIRE`, `# À REPRENDRE`) est suivi de son ancre `✦ AI help hN`. Une proposition remplace ce texte exact, jamais un texte retrouvé par expression régulière. `passerelle assist` lit toujours ces commentaires.
  - **API** : les routes `/v1/translate/*`, `/v1/schema/*` rendent `ai_help: { holes }` ; `/v1/inventory/kibana` et `/v1/translate/watcher` rendent `holes`. L’énumération des verdicts ne change pas.
- **Configuration et client du modèle.** Voir [Configuration](docs/AI-HELP.md#configuration).
  - **Section `ai_help` de `passerelle.yaml`** : endpoint, protocole (`openai` ou `ollama`), modèle, jeton (`${PASSERELLE_MODEL_TOKEN}` ou `model_token_file`), en-tête d’authentification, TLS (autorité privée, mTLS, SNI), proxy, délais, fenêtre de contexte, sortie structurée, quotas, données envoyées, profils nommés et routes. Les variables `PASSERELLE_MODEL_ENDPOINT`, `PASSERELLE_MODEL` et `PASSERELLE_MODEL_TOKEN` l’emportent ; en ligne de commande, `--model-endpoint`, `--model` et `--model-token-file`, sans option qui passerait un jeton en clair.
  - **Modèle distant par défaut**, en `https://` avec un jeton. **Modèle local admis** (tests) : `http://` et un jeton facultatif, seulement sur la boucle locale.
  - **Contrôles au démarrage, en échec fermé** : adresse illisible, avec un identifiant ou une chaîne de requête ; `http://` hors de la boucle locale ; aucun jeton vers un service distant ; fichier de jeton illisible ou lisible par d’autres ; certificat client sans clé ; autorité illisible ; `max_output_tokens` ≥ `context` ; route vers un profil absent. Le message donne le correctif. Le service refuse de démarrer, ou de recharger, quand AI help est activé et refusé ; `check-config` sort en code 1, et `--strict` refuse aussi un jeton écrit en clair.
  - **Client du modèle** (`node:https`, sans dépendance). Le jeton part dans l’en-tête, jamais dans l’adresse, et son fichier est relu à chaque appel. TLS est toujours vérifié. La sortie est contrainte, avec une analyse tolérante en repli. Ollama reçoit `num_ctx` à chaque appel. Délais de connexion et total séparés. Rejeux sur 429, 502, 503, 504 et coupure, avec `Retry-After`. Aucune redirection suivie, réponse plafonnée, jamais de `tools`, fenêtre contrôlée avant l’envoi. Les messages disent quoi faire.
  - **`passerelle ai-help doctor`** : DNS, TCP, TLS (autorité, jours avant expiration), jeton, présence du modèle, essai complet sur un trou témoin (durée, jetons, débit). Codes de sortie pour la CI, `--strict`, `--format json`. « Modèle local (tests) » est affiché quand c’est le cas.
  - **`GET /v1/ai-help/status`**, avec la nouvelle **portée de jeton `ai_help`** (`PASSERELLE_TOKEN` la garde, comme toutes les portées). La route rend le diagnostic du service, lancé en arrière-plan au démarrage puis toutes les 5 minutes, les profils (sans secret), la consommation du jour et l’état (vert, ambre, rouge, gris).
  - **Page Configuration : section « AI help »**, après Vector, rendue comme les autres. Le champ Jeton n’accepte qu’une référence `${…}` ou un chemin de fichier : une valeur en clair est refusée sur place, et n’est écrite ni dans le stockage du navigateur ni dans le YAML exporté. En mode servi, « Tester la connexion » affiche le diagnostic **du service** à côté de ce que la page exporte.
- **Orchestrateur, épreuves, API et ligne de commande.** Voir [Propositions](docs/AI-HELP.md#propositions--ce-qui-part-les-épreuves-lapi).
  - **Demandes et masquage, dans le moteur** (`src/engine/aihelp/request.js`) :
    - chaque demande porte le contrat de l’emplacement, les colonnes de la seule table, la CTE `base`, la raison et des exemples ;
    - les littéraux deviennent des paramètres typés `{p1:String}`, reliés à leur valeur **après** la garde ;
    - les motifs sont gardés, mais filtrés ;
    - IP, courriels, identifiants d’URL, JWT, clés et longs secrets sont remplacés par des valeurs factices de même forme, rétablies après la garde ;
    - la demande est plafonnée.
  - **Règles de garde, sur l’arbre lexical**. Le SQL doit être une expression, ou un `SELECT` qui ne lit que `base`, et n’employer que les colonnes du schéma. Sont refusés : fonctions de table et accès externe, `SETTINGS`, `FORMAT`, `INTO OUTFILE`, `system.*`, `sleep*`, point-virgule, commentaires. En VRL, les fonctions qui lisent l’environnement, les secrets, le réseau ou des fichiers sont refusées.
  - **Épreuves** (`src/node/aihelp/oracles.js`). Compilation par `clickhouse local` sur des tables vides créées depuis le schéma (`EXPLAIN PLAN`), puis exécution sur 200 lignes synthétiques tirées des types. VRL : `vector validate`. Le ClickHouse de production n’est jamais touché. L’erreur d’une épreuve est rendue au modèle pour l’essai suivant.
  - **Orchestrateur** (`src/node/aihelp/jobs.js`) :
    - un travail par demande, qui survit à la fermeture du navigateur et s’annule à la demande ;
    - le service retraduit lui-même l’entrée et recalcule les trous ;
    - la configuration du navigateur est réduite à une liste blanche ;
    - concurrence par profil, file bornée, `requests_per_minute`, `tokens_per_day` ;
    - cache à adresse de contenu, contourné par « Autre proposition » (`vary` : autre graine) ;
    - Ruby lu par les règles sans appel au modèle.
  - **Pool de calcul** (`worker_threads`, ou un processus fils pour le binaire autonome) : la retraduction et le masquage ne bloquent jamais `/healthz`.
  - **Routes** : `POST /v1/ai-help/preview` (ce qui part, masqué, sans envoi), `POST /v1/ai-help/jobs`, `GET /v1/ai-help/jobs/{id}`, `GET /v1/ai-help/jobs/{id}/events` (SSE : `stage`, `token`, `check`, `result`, `done`), `DELETE /v1/ai-help/jobs/{id}`, `POST /v1/ai-help/explain`, `POST /v1/ai-help/check` (éprouve un code modifié à la main, sans appel au modèle). Elles demandent la portée `ai_help`, et un endpoint glissé dans une requête est ignoré.
  - **`passerelle ai-help propose <domaine> <entrées>`** : `--dry-run` montre ce qui partirait ; sinon, un rapport JSON des propositions jugées par entrée.
  - **Métriques** `passerelle_ai_help_*` (travaux, durée et erreurs des appels, jetons, budget restant, expiration TLS, cache) et une ligne d’audit par appel au modèle (empreinte et taille de la demande, sans son contenu, sauf avec `audit.requests: full`).
- **L’interface.** Voir [Dans l’interface](docs/AI-HELP.md#dans-linterface).
  - **La ligne d’un trou** est soulignée dans le code produit, avec la raison du traducteur au survol.
  - **Le bouton « ✦ AI help · N »** dans le bandeau du verdict de chaque onglet de traduction (Requêtes, Log vers Vector, Ingestion, Kibana, Grafana, Watcher, Schéma, Analyseurs), avec la pastille d’état du modèle ; sur un verdict « non reconnue », « expliquer / corriger l’entrée ».
  - **Le panneau** (476 px, feuille en bas de l’écran sur téléphone) : une carte par trou, la proposition et les valeurs remises après contrôle, l’échelle Garde · Compilation · Exécution · Banc et la raison d’une épreuve non jouée, les hypothèses du modèle, Accepter, Autre proposition, Modifier, Écarter, Expliquer, Voir ce qui part, raccourcis clavier débrayables.
  - **Avant le premier envoi de la session**, l’aperçu de ce qui part, masqué, et « Envoyer au modèle ».
  - **Kibana en liste** : les blocages de l’export, leurs filtres et « Tout proposer ».
  - **Une proposition acceptée** remplace le marqueur (`/* ✦ AI · gardée */`, ligne en vert) ; le verdict reste au mieux « à vérifier » et le bandeau compte les éléments venus d’AI help. Une entrée corrigée repasse par le moteur. L’acceptation vaut pour la page ouverte.
  - **Le module est servi à part** (`GET /ui/aihelp.js`, autorisé par son empreinte dans la CSP) et chargé au premier clic. Le jeton de l’API se saisit dans le panneau et reste en mémoire. Le fichier autonome mène à la page Configuration, qui dit que le service est nécessaire.
- **Tests** :
  - banc de garde : 25 propositions SQL et 7 VRL hostiles, toutes refusées ; banc de masquage : aucune valeur sensible dans une demande capturée ;
  - client et service contre un faux service de modèle, distant (TLS, jeton) et local : rejeux, délais, redirections refusées, SSE, garde, erreur rendue au modèle, « impossible », cache, `vary`, `POST /v1/ai-help/check`, anti-SSRF, `/healthz` pendant un travail ;
  - la CI rejoue ces tests avec `clickhouse local` : un trou `more_like_this` y passe de « proposée » à « exécutée » ;
  - parcours complet dans le navigateur, page servie par le service avec un faux modèle local : jeton saisi dans le panneau, aperçu sans envoi, proposition gardée, valeurs jamais envoyées, acceptation « à vérifier », ni jeton ni proposition dans le stockage, liste Kibana, feuille sur téléphone, aucune erreur CSP ;
  - budget de poids de la page (`tests/ui/budget.json`).

### Modifié

- **Agrégation ou pipeline non traduits** : ils ne disparaissent plus du SQL sans marque. Une instruction explicite s’ajoute sous leur titre (« pipeline max_bucket : à reprendre (h1) »), qui lit la CTE `base` et s’arrête sur `throwIf`. Le banc différentiel ne la compare pas : elle s’arrête par construction.
- Une mesure non traduite reste `NULL`, avec son ancre. Un `script_field` non traduit devient une colonne `NULL` ancrée, au lieu de disparaître.
- **`passerelle assist ruby|painless`** passe sur le nouveau client, sans changement pour l’utilisateur : `--local-model` reste limité à un modèle de ce poste, joint directement sur la boucle locale.
- **`assist.model`** est lue comme `ai_help`, avec un avertissement, jusqu’à 2.0. Ses contrôles sont ceux d’`ai_help` : `check-config` ne signale plus une adresse `https://` locale, mais un modèle sans nom.
- La page servie et `GET /v1/config` ne diffusent rien de la section `ai_help`.

### Corrigé

- **Titre d’une instruction SQL** : il passe par `chComment`. Un nom d’agrégation qui contenait un saut de ligne sortait du commentaire `--` (constat n° 1 de l’audit de sécurité).

### Mesures

- `dist/passerelle.html` : 1 379 616 octets, +30,8 Ko depuis 1.9.0 (trous typés dans le moteur, section AI help de la page Configuration, amorce du bouton). L’amorce elle-même pèse 592 octets, sous le budget de 2 Ko.
- Interface d’AI help, servie à part et chargée au premier clic : 43,6 Ko (13,1 Ko compressé).

## [1.9.0] - 2026-11-25

### Ajouté

- **Log vers Vector : d’un échantillon de journal à un pipeline VRL.** Nouvelle section de l’interface, juste sous « Requêtes » : on colle quelques lignes d’un journal (ou on dépose un fichier `.log`), Passerelle reconnaît le format, écrit le VRL qui découpe chaque ligne en champs typés et nommés, et une configuration Vector complète dont les tests unitaires rejouent les lignes de l’échantillon. Le guide : [docs/LOG-VERS-VECTOR.md](docs/LOG-VERS-VECTOR.md).
  - **Formats reconnus** : accès HTTP `combined` et `common` (nginx, Apache, avec `X-Forwarded-For` et durée), erreurs nginx et Apache, Java (Logback, Log4j 2, Spring Boot), Python (`logging`, `basicConfig`, Gunicorn), Go (`log`, klog et glog, zap en console), Elasticsearch 7 et antérieurs, Kafka, ClickHouse, hclog (Nomad, Vault, Consul), syslog BSD (`/var/log/messages`, `auth.log`, `kern.log`), RFC 5424 et ISO 8601 (rsyslog, `journalctl -o short-iso`), `dmesg`, auditd, JSON (Elasticsearch 8 et ECS, zap, slog, pino, Logback, python-json-logger, hclog, audit de Vault, ClickHouse, `journalctl -o json`, Docker `json-file`) et logfmt. Le format qui lit le plus de lignes l’emporte ; un menu l’impose quand la détection hésite. Un repli lit l’horodatage et le niveau en tête (« à vérifier ») ; un journal qu’aucun format ne lit est « à reprendre ».
  - **Des champs pertinents** : statut et taille en entiers, chemin et chaîne de requête séparés, horodatages convertis en UTC (le fuseau des dates sans fuseau se choisit, UTC par défaut ; l’année manquante du syslog BSD et de klog est celle du jour), niveau et numéro de sévérité, traces de pile Java et Python rattachées à leur événement et lues en exception (type, message, trace), connexions `sshd` et commandes `sudo` détaillées, horloge du noyau, messages structurés de klog, paires clé=valeur de hclog, champs JSON de zap.
  - **Deux conventions de nommage** : OpenTelemetry (par défaut), dans la forme des événements de la source `opentelemetry` de Vector (attributs et ressources à clés pointées, comme `LogAttributes` et `ResourceAttributes` de ClickStack), ou ECS, en objets imbriqués.
  - **Rien de faux annoncé comme juste** : une ligne d’un autre format traverse le pipeline, marquée (`log.parse.error`, ou `_vrl_parse_failure` en ECS), et compte « à vérifier ». Chaque ligne de l’échantillon devient un test de `vector test` (douze au plus) qui vérifie chaque valeur annoncée. Les traces de pile sont regroupées par la source `file` (`multiline`) de la configuration.
  - **Onglets** : VRL, Champs (nom, type, exemple, nombre d’événements), Aperçu (l’événement que Vector produira pour chaque ligne), Configuration (YAML ou TOML), Remarques, Valider. L’archive téléchargée contient la configuration, le VRL, l’échantillon et ses événements au format de `vector vrl`.
  - **API et ligne de commande** : `POST /v1/translate/log` (`convention`, `timezone`, `log_format`, `name`, `keep_original`, `format`) et `passerelle log2vector <journal.log|dossier>... [--convention otel|ecs] [--timezone FUSEAU] [--log-format FORMAT] [--no-original] [--format yaml|toml] [--out DOSSIER] [--fail-on todo|review]`.
- **Échantillons de journaux** (`examples/logs/`, trente-quatre fichiers) : applicatifs (nginx, Apache, Java, Python, Go, Node.js, Docker), briques de la plateforme (Elasticsearch, Kafka, ClickHouse, Nomad, Vault, collecteur OpenTelemetry) et Linux (syslog, noyau, journald, auditd). Dix sont proposés par le menu d’exemples de la section.
- **Bancs de tests** : `npm test` vérifie, pour chaque échantillon et chaque convention, le format reconnu, le nombre d’événements et des champs attendus écrits à la main (`tests/logs/cases.mjs`), et compare la configuration générée à son instantané (`tests/snapshots/logs/`). `npm run test:logs` (avec `VECTOR_BIN`) passe `vector test` sur chaque configuration, en YAML et en TOML, puis exige que chaque événement produit par Vector soit exactement celui que Passerelle annonce, types compris. La CI le joue dans le job `ingest`, avec Vector 0.59.0.
- **GIF de démonstration rejouable** : `npm run demo` (`scripts/demo.mjs`, Playwright et ffmpeg) régénère `docs/assets/demo-light.gif` et `demo-dark.gif`.

### Modifié

- **GIF de démonstration du README** : régénéré sur la 1.9.0. Il montrait encore l’effort estimé de l’inventaire Kibana, retiré en 1.8.0 ; il passe maintenant par « Log vers Vector » (un journal Java déposé, son fuseau, ses champs, l’exception lue dans la trace de pile).
- **Interface** : la navigation compte sept sections ; un onglet qu’on ouvre s’affiche en haut, et non plus à la position de défilement de l’onglet précédent.

### Corrigé

- **Chaînes sur plusieurs lignes des configurations générées** : une valeur YAML ou TOML sans saut de ligne final en recevait un (`|` au lieu de `|-`, `'''` refermé à la ligne suivante). Aucune sortie existante n’était concernée (le code VRL se termine toujours par un saut de ligne) ; les messages d’essai des tests unitaires, qui le sont, gardent ainsi leur valeur exacte. Une valeur dont la première ligne commence par une espace reçoit l’indentation explicite qu’exige YAML.

## [1.8.0] - 2026-11-25

### Modifié

- **Plus d’estimation d’effort.** Passerelle ne chiffre plus la migration en heures ni en jours : le verdict (prête, à vérifier, à reprendre, non reconnue) reste la seule mesure, par objet (inventaire Kibana) et par watch.
  - **Inventaire Kibana et rapport des watches** (Markdown, HTML, CSV, JSON, interface, résumé de la ligne de commande) : disparaissent la phrase « Effort estimé », la colonne « Effort » de chaque tableau, le calcul détaillé de l’effort d’un objet, le barème et la tuile d’effort de la page HTML. L’en-tête des fichiers SQL ne mentionne plus l’effort.
  - **Interface, section « Kibana »** : plus de chiffre d’effort à côté du verdict, dans le bandeau de l’arbre ni dans l’onglet « Lecture ».
  - **« Principaux points à reprendre »** : classés par nombre d’objets (ou de watches) concernés, puis par ordre alphabétique, et non plus par heures.
  - La remarque « panneau absent de l’export » ne précise plus que l’effort du panneau n’est pas compté.
  - Verdicts, requêtes SQL et prérequis sont inchangés.

### À savoir avant de mettre à jour

- **Réponses JSON** de l’inventaire Kibana (`POST /v1/inventory/kibana`, `passerelle kibana`) et du rapport des watches (`POST /v1/translate/watcher`, `passerelle watcher`) : ces champs n’existent plus : `summary.effort`, `summary.byType.<type>.effort` (Kibana), `entries[].effort`, `entries[].effortDetail`, `entries[].effortTotal` (Kibana), `effortScale` et `blockers[].hours`. Les scripts qui les lisent sont à adapter ; `summary.byVerdict`, `entries[].verdict` et `blockers[].objects` suffisent à suivre l’avancement.
- **CSV** : la colonne « Effort (h) » est retirée, les colonnes qui la suivent remontent d’un rang. Lisez-les par leur en-tête, non par leur position.
- **Ligne de commande** : le résumé écrit sur la sortie d’erreur par `passerelle kibana` et `passerelle watcher` ne donne plus l’effort estimé.

## [1.7.4] - 2026-11-04

### Corrigé

- **Tri des groupes sur un chemin vers une sous-agrégation** : un `terms` ordonné par `"f>m"` (ou par `"f>_count"`, voir plus bas) produisait `ORDER BY f`, une colonne qui n’existe pas, et ClickHouse refusait la requête. Le moteur lit désormais les chemins comme Elasticsearch (`f>g>m`, `f>s.avg`, `f>p[99.9]`, `f`, `f.doc_count`), sur `terms`, `multi_terms`, `histogram`, `date_histogram`, dans `bucket_sort` et dans les `buckets_path` des pipelines (`bucket_script`, `bucket_selector`, `derivative`, `cumulative_sum`…), qui avaient le même défaut.
  - **Cible sans colonne sur le niveau trié** (filtre qui porte aussi un regroupement, filtres imbriqués, `missing`) : la valeur est calculée pour le tri par un combinateur `-If`, et le top N qui restreint les niveaux inférieurs lit la même valeur.
  - **Centiles** : `p.50` trie sur cet élément du tableau, et non plus sur le tableau entier (le premier centile décidait alors du classement) ; un centile ou un rang absent de la liste de la mesure est calculé pour le tri, comme le fait Elasticsearch.
  - **Groupes sans valeur** : ils sont classés comme par Elasticsearch 8 et 9 (`Double.compare`) : NaN (`avg`, centiles) et +∞ (`min`) en tête d’un tri décroissant, −∞ (`max`) en tête d’un tri croissant, d’où un `NULLS FIRST` ; `sum` et les comptages valent 0. Elasticsearch 7.17 mettait NaN en dernier dans les deux sens : c’est un écart connu du banc. Avec `gap_policy: skip`, le défaut, `bucket_sort` écarte le groupe qui n’a aucune de ses valeurs de tri (`HAVING isNotNull(…)`).
  - **Chemins invalides** : une agrégation inconnue, un chemin qui traverse un regroupement à plusieurs groupes, une mesure multiple sans clé sont « à reprendre » avec la raison, au lieu d’un SQL qui échoue sur une colonne absente.
  - **`f>_count` et `f._count` dans un tri** : Elasticsearch les refuse (HTTP 400) et ne les accepte que dans un pipeline ou un `bucket_sort`. La traduction refuse de même : le regroupement est « à reprendre », et le message donne l’écriture valide d’un tri, `f` ou `f.doc_count`.
- **Visualisations Kibana** : le contournement n’a plus lieu d’être.
  - Un regroupement trié sur une mesure filtrée, ou sur le rang d’un centile non entier, est trié sur cette valeur ; la remarque « tri sur … » et le tri par nombre de documents disparaissent.
  - Une dérivée, un cumul ou une moyenne mobile posés sur une mesure filtrée sont traduits au lieu d’être « à reprendre ».
  - `single_percentile` trie sur son centile, et non sur un `.50` écrit en dur.
  - Une mesure qui trie un regroupement parent est aussi calculée sur ce niveau, comme le fait Kibana : le top N lisait une colonne absente, et le SQL échouait.
- **`top_hits` qui ne se traduit pas** (taille ou tri invalide, par exemple) : il est « à reprendre » à lui seul, avec la raison, et le reste de la requête est traduit. Toute la traduction échouait (« Traduction impossible »).
- Pas encore traités :
  - les pipelines frères à la racine qui lisent un chemin (`max_bucket` sur `svc>s.avg`, ou sur une mesure filtrée de Kibana) : le SQL écrit `max(s)`, une colonne que ClickHouse ne connaît pas ;
  - dans les requêtes enfants, l’ordre des lignes d’un parent trié sur une mesure (il suit la clé ; le top N reste juste) ;
  - le tri par centile de Grafana, toujours « à reprendre ».

## [1.7.3] - 2026-11-04

### Ajouté

- **Visualisations Kibana (agrégations de `legacy_vis` et de `visualization`)** : trois mesures et regroupements que le moteur ne lisait pas.
  - **`filtered_metric`** (une moyenne, un comptage… calculés sur les documents d’un filtre) devient une agrégation `filter` qui porte la mesure : le moteur la calcule dans la même passe, par `avgIf`, `countIf`…, en une colonne `<nom>_<mesure>` (`<nom>_doc_count` pour un comptage). Le filtre est lu en KQL ou en Lucene, avec le rectangle géographique éventuel.
  - **`single_percentile_rank`** : le rang d’une valeur dans la distribution du champ (la part des documents qui lui sont inférieurs), comme `percentile_ranks` avec une seule valeur.
  - **Pipelines `avg_bucket`, `sum_bucket`, `min_bucket` et `max_bucket`** : Kibana les écrit comme un regroupement personnalisé (`customBucket`), sa mesure (`customMetric`) et le pipeline qui lit « regroupement>mesure ». Passerelle émettait seulement une remarque « à reprendre » ; elle écrit maintenant l’agrégation, que le moteur DSL savait déjà traduire en SQL sur les groupes (moyenne, somme, minimum ou maximum, avec la clé du groupe pour les deux derniers). Sous un autre regroupement, le moteur ne calcule pas le pipeline : le SQL des groupes est produit et le pipeline reste « à reprendre », sous le nom `pipeline … sous un regroupement`.

### Corrigé

- **Kibana 9.4 et suivants** : un tableau de bord dont les panneaux portent les nouveaux noms (`legacy_vis`, `vis`, `discover_session`, `markdown`…) se lit comme celui de Kibana 8.x. Kibana 9.4 renomme 21 types de panneaux ; Passerelle ne connaissait que les anciens, et un panneau par valeur (la visualisation écrite dans le tableau de bord) tombait dans « type de panneau sans traduction », sans SQL. Le SQL, les verdicts et l’effort d’un même tableau sont désormais identiques sous les anciens et sous les nouveaux noms.
  - **Forme de l’API** (`{ type, grid, id, config }`) : l’identifiant d’un panneau n’est plus pris pour celui d’un objet enregistré, qui le déclarait « absent de l’export » ; les panneaux rangés dans une section sont lus et comptés, la section n’est plus lue comme un panneau inconnu. Un objet cité par `savedObjectId` ou `ref_id` dans la configuration du panneau est retrouvé ; s’il manque dans le fichier, le panneau reste signalé « absent de l’export ».
  - Un panneau `vis`, `legacy_vis` ou `discover_session` dont la configuration n’a pas le contenu d’un export d’objets sauvegardés (Lens « as code » aplati, par exemple) est « à reprendre », avec une remarque qui dit ce qui manque, et non plus « non reconnu ».
  - Une visualisation par valeur bâtie sur une recherche enregistrée (`savedSearchId`) reprend la requête de cette recherche.
  - Les objets `markdown` et `vega` enregistrés sous leur propre type sont lus comme des visualisations (Markdown prêt, Vega à reprendre) au lieu d’être « non reconnus », et un tableau de bord qui les cite les relie.
  - **Contrôles 9.4+** : depuis la 9.4, Kibana range les contrôles d’un tableau de bord (listes d’options, curseurs, curseur de temps, contrôles ES|QL) dans `pinned_panels` et non plus dans `controlGroupInput` ; Passerelle ne lisait que `controlGroupInput`, et ces contrôles disparaissaient du tableau de bord sans la moindre remarque. Ils sont lus sous leurs deux formes, stockée (`{ panels: { <id>: { type, order, config } } }`) et servie par l’API (une liste `{ id, type, config }`), avec les nouveaux noms de type (`options_list_control`, `range_slider_control`, `time_slider_control`, `esql_control`) et une configuration en camelCase ou en snake_case (`field_name`, `data_view_id`). Un contrôle donne la même requête, le même verdict et le même effort sous les deux époques ; la vue de données se retrouve par `data_view_id`, par le nom de référence de la configuration (`dataViewRefName`), par le suffixe que Kibana donne à la référence (`optionsListDataView`, `optionsListControlDataView`, `rangeSliderDataView`) ou, à défaut, par une référence préfixée de l’identifiant du contrôle. Les contrôles sont lus dans l’ordre de `order`.
  - Un contrôle que Passerelle ne sait pas traduire est désormais toujours signalé : contrôle ES|QL (avec sa variable et sa requête), liste d’options dont les valeurs viennent d’ES|QL (`values_source: esql`), type de contrôle inconnu (sous le nom écrit dans le fichier), contrôle sans champ lisible.
  - Pas encore traités : les panneaux applicatifs (SLO, APM, ML, Synthetics…), qui restent « non reconnus » avec le message générique.
- **Regroupements d’une visualisation Kibana pris pour des mesures** : `filter`, `sampler`, `diversified_sampler`, `ip_prefix` et `time_series` étaient lus comme des mesures, et une visualisation qui en portait un finissait « à reprendre » avec le message trompeur « la mesure filter n’a pas de traduction automatique », sans SQL fiable. Ce sont des regroupements.
  - `filter` devient une condition du SQL (la requête du regroupement s’ajoute à la clause `WHERE`) ; `sampler` et `diversified_sampler` sont traduits sans l’échantillonnage, que ClickHouse ne reproduit pas, et restent « à vérifier » ; `ip_prefix` et `time_series`, que le moteur DSL ne traduit pas, sont « à reprendre » sous leur nom exact (« regroupement ip_prefix », « regroupement time_series »), avec la fonction ClickHouse à employer ou la colonne à regrouper.
  - Un regroupement trié sur une mesure filtrée, ou sur le rang d’un centile non entier, est trié par nombre de documents et signalé « à vérifier » (« tri sur une mesure filtrée »), au lieu d’un `ORDER BY` sur une colonne qui n’existe pas : le moteur DSL lit mal le chemin `filtre>mesure` d’un tri. Une dérivée, un cumul ou une moyenne mobile posés sur une mesure filtrée sont « à reprendre ».

## [1.7.2] - 2026-11-04

### Modifié

- **Interface** : la section « Pipelines » rejoint « Ingestion » et en devient le second outil, à côté d’Elasticsearch, avec le même sélecteur segmenté que « Autres sources ». La barre de navigation passe de sept à six sections, sur mobile comme sur ordinateur. Chaque outil garde son banc, ses onglets (Configuration, Topologie, Remarques, Valider), ses exemples et son archive ; le moteur, l’API et la CLI ne changent pas.
  - Un pipeline Logstash (`.conf`) déposé n’importe où dans l’interface ouvre l’outil Logstash d’« Ingestion » ; un pipeline d’ingestion Elasticsearch ouvre l’outil Elasticsearch. Le menu d’exemples et les fichiers acceptés par « Ouvrir des fichiers » suivent l’outil affiché.
  - Une vue « Pipelines » mémorisée par le navigateur lors d’une session avec une version précédente ouvre l’outil Logstash d’« Ingestion » au lieu de retomber sur « Requêtes ».
- **README** : le GIF de démonstration et la capture « Pipelines » (en clair et en sombre) sont refaits avec l’interface de cette version : six entrées de navigation, et le sélecteur d’« Ingestion » qui passe d’Elasticsearch à Logstash.
- **Code** : le moteur (`src/engine/`), `src/node/`, `src/server.js` et l'interface sont des modules ES : chaque fichier déclare ce qu'il importe et ce qu'il exporte, `src/engine/index.js` réunit le moteur, qui n'importe rien de Node.js ni du navigateur. `scripts/bundle.mjs` (esbuild 0.28.2) réunit les modules en un fichier pour la page, le binaire et l'image conteneur ; `scripts/engine.mjs` et la concaténation dans une portée commune disparaissent, et les tests importent le moteur au lieu de l'évaluer. Les traductions sont inchangées : les instantanés de `tests/snapshots` le sont, octet pour octet.
  - `src/node/common.js`, `config.js` et `vector.js` reprennent ce que `src/server.js` prêtait à `ops`, `verify` et `assist`.
  - Le seul cycle d'import du moteur qui reste est celui de `base` et du DSL (`dsl`, `dsl-params`, `dsl-strict`) ; `scripts/test.mjs` en refuse tout autre.
  - Le `Dockerfile` installe les dépendances de construction (`npm ci --ignore-scripts`) avant de construire.
- **Mise en forme** : Biome (2.5.15) formate tout le code sur 120 colonnes et le contrôle en CI (`npm run check`). Le commit de mise en forme est dans `.git-blame-ignore-revs` : `git config blame.ignoreRevsFile .git-blame-ignore-revs`. Biome refuse aussi une variable non déclarée, un import ou une variable inutilisés, du code inatteignable ou une condition constante.
- **README** : « traduit » et « vérifié par le banc » sont comptés à part, par `scripts/couverture.mjs`, d'après les tables du moteur et les cas des bancs. Le tableau de couverture listait 34 processeurs d'ingestion et 51 agrégations : `sort` et `rate`, traduits depuis longtemps, y manquaient (35 et 52). `scripts/test.mjs` échoue si le README ne dit plus ce que le moteur et les bancs montrent.

### Corrigé

- Du code mort : trois conditions toujours fausses (`dsl.js`, `assist.js`) et un `switch` du moteur d'ingestion dont `remove` retombait sur `removeKey`.

## [1.7.1] - 2026-10-30

### Modifié

- **Interface** : la section « Kibana » rejoint « Autres sources » et en devient le premier outil, à la place de l’« Inventaire Kibana ». L’arbre des objets, les onglets SQL, Requête DSL, Remarques et Lecture, la vue d’ensemble, l’ouverture de plusieurs exports (une puce par fichier), le filtre par titre, l’affichage NDJSON, le clavier et l’archive `passerelle-kibana.zip` sont ceux de l’ancienne section, sans changement. La barre de navigation passe de huit à sept sections, sur mobile comme sur ordinateur.
  - L’inventaire en Markdown, CSV et HTML ne s’affiche plus dans un onglet à part : la « Synthèse » de la vue d’ensemble en reprend le rapport, et les trois fichiers restent dans l’archive, dans l’API (`POST /v1/inventory/kibana`) et en ligne de commande (`passerelle kibana`).
  - Un export Kibana (`.ndjson`, ou `.json` dont la première ligne est un objet sauvegardé ou une règle de détection), déposé n’importe où dans l’interface ou ouvert depuis l’en-tête d’« Autres sources », ouvre l’outil Kibana. Un autre fichier déposé pendant que l’outil Kibana est affiché va où son contenu l’envoie, comme avant : une requête `.json` est traduite dans « Requêtes ».
  - Une vue « Kibana » mémorisée par le navigateur lors d’une session avec une version précédente ouvre l’outil Kibana d’« Autres sources » au lieu de retomber sur « Requêtes ».

- **README** : le GIF de démonstration et les captures (Lecture, Remarques, Pipelines, en clair et en sombre) sont refaits avec l’interface de cette version : sept entrées de navigation, et l’export Kibana ouvert depuis « Autres sources ».

### Corrigé

- Dans « Autres sources », le menu « Charger un exemple » gardait la liste de l’outil précédent quand un fichier déposé (watches, tableau Grafana, export Kibana) changeait l’outil affiché. Il suit maintenant l’outil.

## [1.7.0] - 2026-10-28

### Ajouté

- **Watches Elasticsearch** (`passerelle watcher`, `POST /v1/translate/watcher`, outil « Watcher » de la section « Autres sources »), nouveau code dans `src/engine/watcher.js`.
  - **Lecture** : réponse de `GET|POST _watcher/_query/watches`, de `GET _watcher/watch/<id>`, recherche sur l’index `.watches`, `PUT _watcher/watch/<id>` copiés de la console Kibana (`?active=false` compris, `"""` compris), définition seule ou NDJSON. Déposé n’importe où dans l’interface, un fichier de watches ouvre l’outil Watcher.
  - **Requête** : la recherche de l’entrée (`search`, ou chaque entrée d’une chaîne) passe par la traduction DSL ; les valeurs connues dans la watch (`{{ctx.metadata.…}}`, `{{ctx.watch_id}}`, paramètres et `{{#toJson}}` d’un modèle de recherche) sont remplacées avant, celles de l’exécution (`scheduled_time`, `execution_time`) deviennent des paramètres ClickHouse. Index en date math (`<logs-{now/d}>`) lus comme un motif, signalés.
  - **Condition → colonne `declenchee`** : `compare` (sur `hits.total`, une valeur d’agrégation, `doc_count` d’un `filter`, un centile, une statistique), `array_compare` (`some`, `all`) sur les groupes d’une agrégation ou sur `hits.hits`, `always`, `never`, scripts Painless courants (comparaison, `size()`, boucle sur des groupes), seuils de l’interface Watcher de Kibana (`metadata.watcherui`). Les règles de Watcher sont reprises de son code : `hits.total` entier et plafonné à 10 000 sans `track_total_hits`, `hits.total.value` vide (« à vérifier » : la condition d’origine ne se déclenche jamais), valeur absente (seul `not_eq` est vrai), seuil entre guillemets comparé en texte, `all` vrai sur une liste vide.
  - **Planification** en clair et en cron à 5 champs (`interval`, `hourly`, `daily`, `weekly`, `monthly`, `yearly`, cron Quartz ; `L`, `W`, `#`, année et secondes multiples signalés), fuseau compris. **Actions** listées avec ce qu’elles lisent du résultat, sans adresse ni secret ; `index`, condition propre, `foreach` et transformation signalés.
  - **Rapport** Markdown, HTML, CSV et JSON, un fichier SQL par watch, verdict et effort par watch ; alertes de Stack Monitoring « sans objet ». Entrée `http`, modèle de recherche stocké, référence à une entrée précédente et script hors des formes reconnues : « à reprendre ».
- **`passerelle watcher pull`** : lecture des watches du cluster (`elasticsearch.endpoint` ou `--es`), page par page par `_watcher/_query/watches` (index `.watches` avant 7.11), en lecture seule ; privilège `monitor_watcher`. Avec `--out`, l’export lu est écrit en `0600`, secrets masqués, et se relit hors ligne.
- **Bancs** : `tests/differential/watcher.mjs` (`npm run test:watcher`, job `differentiel`) joue chaque watch de test par `_execute` sur Elasticsearch 7.17, 8.19 et 9.5 et sa traduction sur ClickHouse, et compare `condition.met` à `declenchee` ; `es.sh` active la licence d’essai que demande Watcher. Le banc ClickHouse exécute les watches de l’exemple et recalcule chaque décision à la main.

### Corrigé

- Une borne de date fournie à l’exécution (`{{ctx.trigger.scheduled_time}}`) avec `"format": "strict_date_optional_time||epoch_millis"`, que l’interface Watcher de Kibana écrit, était lue comme un epoch : `toInt64('2026-…')` échouait à l’exécution. Le premier format décide, comme Elasticsearch qui les essaie dans l’ordre.

## [1.6.0] - 2026-10-28

### Ajouté

- **Équivalence sur les données du client** (`passerelle verify queries`, `passerelle verify pipelines`). Le comparateur du banc différentiel et celui du banc des pipelines sortent des bancs (`src/engine/equivalence.js`, `src/engine/replay.js`) : la commande les branche sur l’Elasticsearch et le ClickHouse du client, pour un rapport d’équivalence daté, une ligne par requête ou par pipeline, en `md`, `html`, `csv` ou `json`.
  - **Requêtes** : chaque requête DSL (fichiers `.json`, `.txt`, `.es`, ou export Kibana `.ndjson`) est jouée sur Elasticsearch, sa traduction sur ClickHouse, sur une fenêtre de temps close (par défaut 1 h se terminant 10 min avant le lancement, ou `--from`/`--to`). `now` est figé à la fin de la fenêtre pour les deux moteurs : deux moteurs alimentés en parallèle n’ont pas les mêmes dernières minutes. Les agrégations `composite` sont paginées jusqu’au bout des deux côtés.
  - **Pipelines** : un échantillon d’événements (`--sample`, un export du topic Kafka d’entrée) est rejoué dans le Logstash du client (`--logstash-bin`) et dans le Vector que produit Passerelle, ou comparé aux événements déjà produits (`--reference`). Les événements sont comparés champ par champ, types compris.
  - **Lecture seule des deux côtés** : Elasticsearch ne reçoit que `GET /` et `POST /<index>/_search` (jamais de scroll ni de point-in-time, `allow_partial_search_results=false`), ClickHouse que des `SELECT` sous `readonly = 1`. Les identifiants viennent de `ES_USER`, `ES_PASSWORD` ou `ES_API_KEY`, et de `CLICKHOUSE_USER`, `CLICKHOUSE_PASSWORD`.
  - **Rien d’égal sans preuve** : deux résultats vides, une réponse partielle d’Elasticsearch (délai dépassé, shard en échec), une instruction que le comparateur ne sait pas lire ou un échantillon qui ne produit aucun événement ne sont jamais « identiques » : ils sont « non concluants » ou « en erreur ». Un écart sur un `terms` dont Elasticsearch annonce une marge d’erreur le dit.
  - **`--no-values`** : le rapport ne cite ni clé de groupe, ni identifiant, ni champ, ni nom de cluster, seulement des comptes, pour qu’il quitte la machine du client.
  - Codes de sortie : `0` tout est identique, `2` au moins un écart (ou un résultat non concluant avec `--strict`), `1` au moins une erreur.
  - Nouvelles sections de configuration : `elasticsearch` (`endpoint`, `user`, `password`, `api_key`) et `verify` (`time_field`, `window`, `tolerance`, `examples`, `timeout`).
- **Exploitation du service** (`passerelle serve`), nouveau code dans `src/node/ops.js`.
  - **`/metrics`** au format texte de Prometheus : requêtes par méthode, route et statut, durées (histogramme), requêtes en cours, refus par raison, traductions par verdict, validations par résultat, rechargements, audit, export des traces, processus. Les étiquettes sont en nombre fixe : une route inconnue est comptée « autre ». `server.metrics: false` retire la route.
  - **Jetons multiples à portée** (`server.tokens`) : chaque jeton a un nom et des portées `translate`, `validate`, `metrics`. `PASSERELLE_TOKEN` reste valable, avec les trois portées, sous le nom `principal`. Un jeton sans la portée d'une route reçoit 403. Le service refuse de démarrer, ou de recharger, quand la variable d'un jeton est vide, quand deux jetons ont la même valeur ou quand une portée est inconnue ; `check-config` signale un jeton écrit en clair.
  - **Identifiant de requête** : `X-Request-Id` dans chaque réponse, repris dans le journal (`request_id`), l'audit et les spans. Celui d'un reverse proxy de confiance (`server.trusted_proxies`) est adopté ; celui d'un autre client est gardé à part (`client_request_id`).
  - **Identité transmise par le reverse proxy** (`server.identity_header`) : reprise dans le journal et l'audit seulement quand elle vient d'un proxy de confiance, avec l'adresse du client lue dans `X-Forwarded-For` en partant de la droite.
  - **Journal d'audit** (`server.audit_log`) : une ligne JSON par appel à l'API et par refus sur `/metrics`, avec jeton, identité, action, issue, durée, taille et empreinte du corps. Jamais le contenu ni la chaîne de requête. Fichier en `0600`, rouvert par `SIGHUP` pour la rotation ; le service ne démarre pas sans lui. Sans fichier, l'audit passe par le journal du service.
  - **Traces OpenTelemetry** (`server.tracing`, OTLP/HTTP en JSON, sans bibliothèque) : un span par requête, des spans enfants pour ClickHouse et Vector, `traceparent` entrant repris et transmis à ClickHouse, taux d'échantillonnage, envoi par lots et à l'arrêt. Aucune requête ni SQL dans les spans ; un collecteur en panne ne gêne pas le service.
  - L'unité systemd crée `/var/log/passerelle` (`LogsDirectory=`) pour l'audit. `tests/ops/run.mjs` (lancé par `npm test`) éprouve l'ensemble contre un faux ClickHouse et un faux collecteur.
- **Aide aux cas « à reprendre »** (`passerelle assist ruby`, `passerelle assist painless`), nouveau code dans `src/engine/assist.js` et `src/node/assist.js`. Pour chaque filtre `ruby` de Logstash (« À TRADUIRE ») ou script Painless (« À REPRENDRE ») que la traduction laisse en commentaire, la commande prépare une **proposition**, la fait compiler par Vector (`vector validate`, sur la configuration où elle a pris la place du commentaire), puis la rejoue avec le banc de `passerelle verify` et compare à la référence.
  - **Propositions** : des règles traduisent un sous-ensemble de Ruby en VRL (`event.get`, `set`, `remove`, `tag`, `cancel`, `if`/`elsif`/`else`, variables locales, texte, nombres, listes, expressions régulières, `each`, `map`, `select`, `reject`). Ce qui sort du sous-ensemble n'a pas de proposition : jamais de demi-traduction. Pour Painless, et pour le Ruby que les règles ne savent pas, un **modèle local** peut proposer, avec `--local-model` seulement ; la sortie du compilateur de Vector lui est rendue entre deux essais (`assist.model.max_attempts`).
  - **Jamais une traduction** : une proposition va dans un fichier à part (`--out`, `<pipeline>.propositions.yaml`), chaque bloc marqué « PROPOSITION À VÉRIFIER » avec son origine et le code d'origine en commentaire. `passerelle ls2vector`, `ingest` et le service ne produisent jamais de proposition.
  - **Rejouée par le banc** : états `confirmée sur l'échantillon`, `différente`, `non concluante`, `non rejouée`, `sans proposition`, `rien à reprendre`, `en erreur`. Un pipeline dont un cas n'a pas de proposition n'est jamais confirmé. Pour Ruby, la référence est le Logstash du client (`--logstash-bin`) ou des événements déjà produits (`--reference`) ; pour Painless, les documents que produit Elasticsearch (`--reference`). `--ignore CHAMP` écarte un champ des deux côtés, `--no-values` retire toute valeur du rapport, `--strict` fait échouer ce qui n'est pas confirmé. Codes de sortie : `0`, `2` au moins un écart, `1` au moins une erreur.
  - **Sans envoi de données hors du poste** : le modèle est joint seulement avec `--local-model`, seulement sur la boucle locale (`127.0.0.1`, `::1`, `localhost`, en `http://`, refusé avant toute connexion sinon, sans proxy), et ne reçoit que le code du cas et la raison du traducteur, jamais un événement ni la configuration. Une proposition qui appelle `get_env_var`, `get_secret`, `http_request`, `dns_lookup`, `exec` ou une fonction du même ordre est écartée. Vector rejoue l'échantillon avec une entrée standard et des sorties en fichiers.
  - Nouvelle section de configuration `assist.model` (`endpoint`, `api` : `ollama` ou `openai`, `model`, `timeout`, `max_attempts`) ; `check-config` signale une adresse hors de la boucle locale ; `/v1/config` ne la diffuse pas.
  - Les règles Ruby → VRL sont éprouvées contre un vrai Ruby et un vrai VRL (`npm run test:assist`, `tests/assist/ruby.mjs`, 44 cas : 34 comparés événement par événement, 10 refus attendus) : le banc a trouvé des défauts réels des règles avant qu'elles ne servent. `tests/assist/run.mjs` (lancé par `npm test`) éprouve la commande avec de faux Vector, Logstash et modèle.
- Les bancs `tests/differential` et `tests/pipelines` emploient les comparateurs du moteur, plus leur propre copie. `tests/verify/run.mjs` (lancé par `npm test`) vérifie, contre une copie figée de l’ancien code, que l’extraction rend exactement les mêmes écarts, puis éprouve la commande contre un faux Elasticsearch, un faux ClickHouse, un faux Vector et un faux Logstash.

### Modifié

- Le script Painless que la traduction ne sait pas lire laisse désormais son code en commentaire sous « À REPRENDRE » (`passerelle assist` le retrouve à cet endroit), comme le filtre ruby de Logstash le faisait déjà.
- Le code propre à Node.js (entrées-sorties de la ligne de commande) se range dans `src/node/`.
- Chaque ligne de journal « requête » porte `request_id` (et `token`, `identity`, `trace_id` quand ils existent). Son `ip` est l'adresse du client, lue derrière un proxy de confiance (`peer` donne alors celle du proxy).
- Le message sans jeton nomme aussi `server.tokens`. La section `server` n'est jamais diffusée par `/v1/config` ni par l'interface.

### Corrigé

- La configuration YAML accepte une liste de tables (`- name: …` suivi de ses clés), qu'elle lisait comme des textes.

## [1.5.0] - 2026-10-28

### Ajouté

- **Interface, section « Kibana »** : on y dépose un export d’objets sauvegardés (`.ndjson`, plusieurs exports réunis). À gauche, les tableaux de bord et leurs panneaux, puis les objets qu’aucun tableau de bord n’affiche, chacun avec son verdict et un filtre par titre ; à droite, les requêtes SQL ClickHouse de l’objet choisi (tout le tableau de bord, panneau après panneau, ou un seul panneau), avec le verdict, l’effort et les remarques de l’inventaire. Les onglets montrent aussi la requête DSL que Kibana envoie, reconstituée (« Ouvrir dans Requêtes » la reprend dans la section Requêtes), et la lecture de l’objet : vue de données, table, paramètres, champs cités, détail de l’effort. La vue d’ensemble reprend la synthèse de l’inventaire ; l’archive téléchargée contient un fichier SQL par objet et l’inventaire en Markdown, CSV et HTML.
- Un fichier `.ndjson`, ou un `.json` dont la première ligne est un objet sauvegardé ou une règle de détection, déposé n’importe où dans l’interface ouvre la section Kibana (depuis « Autres sources », il reste dans l’inventaire). Le test d’interface (`npm run test:ui`) couvre la nouvelle section.

### Modifié

- Interface : les tableaux des rapports (inventaire, Grafana, analyseurs) sont mis en forme, colonnes de nombres alignées à droite ; sur mobile, la barre de navigation prend des libellés courts pour tenir ses huit sections.
- README : le GIF de démonstration et les captures (lecture, remarques, pipelines) sont refaits avec l’interface de la 1.5.0, section Kibana comprise ; le nombre de filtres Logstash repris passe de 18 à 25.

## [1.4.0] - 2026-10-28

### Ajouté

- **TLS des sources qui écoutent** : une entrée Logstash `beats`, `tcp` ou `http` reprend `ssl_enabled`, `ssl_certificate`, `ssl_key`, `ssl_certificate_authorities`, `ssl_client_authentication` (ou `ssl_verify_mode`) et `ssl_key_passphrase` (lue dans une variable d’environnement) dans le `tls` de la source Vector ; un magasin Java (JKS, PKCS12) est signalé, avec des chemins PEM à remplir. Sans TLS, la source est signalée « à vérifier » : tout hôte qui atteint le port peut y envoyer des événements. La source Elastic Agent des pipelines d’ingestion se règle par `vector.ingest_source` (`address`, `tls.crt_file`, `tls.key_file`, `tls.ca_file`, `tls.verify_client`), et elle est signalée de la même façon quand TLS est absent. Un banc (`tests/ingest/tls.mjs`) vérifie avec Vector que la configuration est acceptée, que le handshake répond avec le certificat donné et qu’une connexion en clair est refusée.

Horizon 2 : au-delà des requêtes et des pipelines Logstash, Passerelle lit désormais ce qui entoure Elasticsearch. Chaque sortie garde les verdicts prête, à vérifier, à reprendre ou non reconnue.

- **Inventaire Kibana** (`passerelle kibana`, `POST /v1/inventory/kibana`) : lit un export d’objets sauvegardés (NDJSON) et dresse le catalogue de ce qui se traduit (index patterns, recherches, visualisations, Lens, cartes, tableaux de bord, alertes, règles de sécurité, connecteurs, canvas, graphes), objet par objet, en `md`, `html`, `csv` ou `json`. Les requêtes DSL, KQL et Lucene qu’ils portent sont traduites en SQL.
- **Tableaux de bord Grafana** (`passerelle grafana`, `POST /v1/translate/grafana`) : les panneaux à source Elasticsearch deviennent des requêtes SQL ClickHouse, avec un rapport par panneau et le tableau de bord réécrit.
- **Schéma** (`passerelle schema ddl`, `schema pull`) : `CREATE TABLE` ClickHouse déduit d’un mapping Elasticsearch, avec les préréglages OpenTelemetry `otel` (Map) et `otel-json` (colonnes JSON typées) ; `schema pull` lit les tables déjà présentes pour que les traductions s’y adaptent.
- **Pipelines d’ingestion Elasticsearch** (`passerelle ingest`, `POST /v1/translate/ingest`) : les pipelines d’ingestion deviennent des étapes VRL. Processeurs pris en charge : `append`, `bytes`, `community_id`, `convert`, `csv`, `date`, `dissect`, `dot_expander`, `drop`, `fail`, `fingerprint`, `foreach`, `geoip`, `grok`, `gsub`, `html_strip`, `join`, `json`, `kv`, `lowercase`, `pipeline`, `registered_domain`, `remove`, `rename`, `reroute`, `script` (Painless), `set`, `sort`, `split`, `terminate`, `trim`, `uppercase`, `uri_parts`, `urldecode`, `user_agent`. Un pipeline appelé par un autre est résolu parmi les fichiers donnés.
- **Sortie ClickHouse** : avec `vector.elasticsearch_output: clickhouse`, la sortie `elasticsearch` d’un pipeline Logstash devient un puits ClickHouse (table, colonnes inconnues ignorées signalées).
- **Plusieurs pipelines** : `pipelines.yml` est lu (`passerelle ls2vector pipelines.yml`, `POST /v1/translate/logstash/pipelines`), les pipelines qui s’appellent entre eux sont reliés.
- **Analyseurs personnalisés** (`passerelle schema analyzers`) : un analyseur Elasticsearch (char_filters, tokenizers, filtres) devient une colonne `MATERIALIZED` et un index plein texte ClickHouse, avec l’aperçu des termes produits et la requête de recherche correspondante. Voir [docs/ANALYSEURS.md](docs/ANALYSEURS.md).
- Sortie ClickHouse : `clickhouse.sink_user` et `clickhouse.sink_password` donnent à Vector un compte d’écriture distinct du compte de validation (lecture seule) ; sans eux, le puits reprend `clickhouse.user` et la traduction le signale « à vérifier ».
- API : `POST /v1/schema/ddl` et `POST /v1/schema/analyzers`, comme `passerelle schema ddl` et `schema analyzers`.
- Filtres Logstash : `prune`, `de_dot`, `syslog_pri`, `clone`, `throttle`, `environment`, `bytes`.
- **Interface** : deux nouvelles sections, « Ingestion » et « Autres sources » (Kibana, Grafana, schéma, analyseurs), avec dépôt de fichiers par type ; l’API et la ligne de commande y sont listées.
- **CI** : le job `ingest` compile avec `vector validate` (0.59.0) le VRL de la traduction des exemples, des cas de `tests/ingest/cas/` et d’une sélection de data streams des intégrations Elastic, pour les sorties console et ClickHouse (`npm run test:ingest`). Le banc ClickHouse exécute aussi la chaîne complète des analyseurs, et le job `interface` ouvre la page assemblée dans Chromium (`npm run test:ui`) : chaque section traduit son exemple, sans erreur de page.

- **Scripts Painless d’ingestion** : le traducteur reprend la plupart des constructions des intégrations Elastic. Sur les 1 154 data streams, les « à reprendre » passent de 481 à 128 (voir `tests/README.md`) :
  - **références** : une variable qui désigne un objet de `ctx` (`def x = ctx.a`, `x.get('b')`, l’élément d’une boucle, une entrée de `entrySet()`, un argument de fonction) le modifie comme en Java ; un rattachement qui dépend de la branche suivie est suivi par un indicateur, un rattachement qui change au fil d’une boucle est à reprendre avec la raison ;
  - expressions régulières : littéraux `/…/` partout, `Pattern.compile`, `matcher(…).replaceAll`, `replaceFirst`, `matches`, `find` ; Matcher gardé dans une variable (`while (m.find())`, `group(n|nom)`, `start()`/`end()` de la première correspondance) ; `Pattern.split` ;
  - lambdas de `forEach` (liste ou table) et de `removeIf` (liste, `values()`, `entrySet()`), à une expression ou à plusieurs instructions ; `stream()` avec `filter`, `map`, `anyMatch`/`allMatch`/`noneMatch`, `collect(toList | toSet | joining)`, `distinct`, `count`, `limit`, `skip`, `findFirst().orElse()`, `sorted` ;
  - collections : `HashSet` (sans doublons), `StringBuilder`, `subList`, `toArray`, `new T[n]`, `new T[] { … }`, `Arrays.asList`, `List.of`, `Collections.emptyList`/`singletonList`, `list.set(i, v)`, `entry.setValue(v)`, `m.remove(k)` et `l.remove(i)` en expression, `put`/`remove` à clé calculée, `ctx.a[clé] = v` ;
  - tri : `Collections.sort`, `list.sort(null)`, comparateur `(a, b) -> clé(a).compareTo(clé(b))` et ordre inverse (tri par insertion stable ; valeurs non comparables : le processeur échoue) ;
  - boucles : `for` à trois clauses (nombre de tours calculé à l’entrée quand c’est possible), `while`, `x++`/`--x` ; une boucle qui tournerait plus de 1 024 fois fait échouer le processeur ;
  - fonctions : récursion, y compris croisée (`handleMap` ↔ `handleList`), recopiée sur un nombre borné de niveaux (5, ou 4 quand la fonction s’appelle plusieurs fois, moins si la copie devient trop lourde à compiler pour Vector, jamais moins de 3) ; au-delà, le processeur échoue au lieu de traiter de travers un document plus profond ; signalé « à vérifier ». Une fonction qui ne tient pas sur 3 niveaux reste à reprendre ;
  - texte et nombres : `String.format` (`%s`, `%d`, `%x`, `%X`, largeur, zéros), `String.split` selon Java (éléments vides de fin retirés, limite), `String.join`, `Json.dump`, `Long.decode`, `Integer.toOctalString`/`toHexString`, `Integer.parseUnsignedInt`, `Boolean.parseBoolean`, `sha1()`, `decodeBase64()`, `Character.isUpperCase`/`isLowerCase`/`isDigit`/`toLowerCase`… ; conversions vers une classe Java (`(Number) x`) ;
  - bits : `&` avec un masque constant, `>>`, `>>>`, `<<` avec un décalage constant, littéraux hexadécimaux ;
  - dates : `ZonedDateTime.parse`, `Instant.parse`, `ofEpochMilli`, `ofEpochSecond`, `toInstant`, `toEpochSecond`/`toEpochMilli`, `plusDays`…, `isAfter`/`isBefore`, `ChronoUnit.X.between`, `Instant.toString` au format ISO ;
  - `throw` : le processeur échoue avec le message de l’exception.
- Processeur `sort` (`order`, `target_field`) ; `kv` et `split` acceptent un séparateur `X(?=Y)` (quand aucun `X` ne peut commencer dans `Y`) ou `(?<!\\)c` ; `gsub` de `(..)(?!$)` (adresses MAC).
- `passerelle ingest` et les bancs lisent les fichiers `.yml.link` d’elastic-package (pipelines partagés).
- Un banc (`tests/ingest/painless.mjs`, job `ingest`) rejoue ces cas dans Vector et compare chaque champ à ce que Java donnerait.

### Sécurité

- Release : les fichiers joints portent une attestation de provenance (`gh attestation verify <fichier> -R OlivMartins/passerelle`) ; un fichier déjà joint n’est plus remplacé en silence (`--clobber` retiré) ; le jeton en écriture n’est plus laissé dans le dépôt cloné pendant la construction.
- CI : actions épinglées par empreinte de commit, mises à jour proposées par Dependabot.

### Corrigé

- Pipelines d’ingestion :
  - Painless : une variable qui désignait un objet de `ctx` en était une copie : `def x = ctx.a; x.put('b', 1)` ne modifiait pas le document, sans aucun signalement. Les modifications sont maintenant recopiées vers l’origine.
  - `rename` ou `remove` de `_ingest._value` dans un `foreach` échouaient (« cannot remove ») ; `_ingest._key` dans un `foreach` sur une liste rendait le processeur intraduisible (Elasticsearch le rend vide).
  - grok : un nom de groupe `(?'nom'…)` et un `%{` sans accolade fermante faisaient refuser la configuration par Vector.
  - Painless : `String.split` gardait les éléments vides de fin, que Java retire.
  - `dissect` dont une clé apparaît deux fois produisait deux groupes du même nom, que Vector refuse ; la dernière valeur l’emporte, comme dans Elasticsearch.
  - Painless : le reste de la division (`%`) produisait un VRL invalide (VRL n’a pas cet opérateur) ; il utilise `mod()`.
  - Painless : `for (int i = 0; i < texte.length(); i++)` parcourait un texte comme une liste vide ; il parcourt maintenant ses caractères.
  - `dot_expander` concaténait des tableaux avec `+`, que VRL refuse (E110) ; il utilise `append()`.
  - Un motif `gsub` qui contient des caractères de contrôle (`\u0000-\u001F`) s’écrit `\xNN` dans le VRL : bruts, ils faisaient refuser le YAML par Vector.
  - `keySet`, `values` et les boucles sur `params` ne portent plus de fusion d’erreur inutile (E651).
  - Une addition, soustraction ou multiplication Painless sur des valeurs de type inconnu n’utilise plus `?? null` (E651 quand VRL connaît déjà les types) : entiers entre eux, sinon flottants, sinon `null`.
  - Une variable Painless réaffectée avec une valeur d’un autre type perd son type (`String s = …; s = s.substring(1)` laissait croire à une chaîne, d'où E103 sur `split`).
  - Les comparaisons Painless entre valeurs de type inconnu suivent la même forme (entiers, flottants, sinon faux).
  - Une conversion Painless `(int)` ou `(double)` d’une valeur de type inconnu se fait par `int!` / `to_float!` après contrôle du type, sans fusion d’erreur.
  - Une conversion Painless d’un nombre de type connu (`(int) 2.5`, `(long) 1e18`) n’utilise plus `?? null`.
  - Un littéral flottant à exposant (`1e18`, `1.5e-3`) s’écrit en décimal : VRL ne lit pas cette notation et refusait la configuration (« undefined variable »).
  - `kv` : `trim_key` et `trim_value` qui contiennent une apostrophe donnent une expression régulière valide.
  - Les conversions en chaîne des scripts Painless ne produisent plus d’erreur E651 (« fusion d’erreur inutile ») sur un type déjà connu.
- Analyseurs :
  - `elision` : `articles_case` n’était pas appliqué dans le bon sens (faux : sensible à la casse, vrai : insensible), et le filtre prédéfini cherchait toujours sans tenir compte de la casse ; un filtre défini sans `articles` ni `articles_path` est refusé, comme par Elasticsearch.
  - `stemmer` : `name` est lu comme synonyme de `language` ; sans l’un ni l’autre, le défaut d’Elasticsearch (Porter) est appliqué, et `light_*`, `minimal_*`, sans équivalent dans ClickHouse, sont signalés « à reprendre ».
  - `synonym` : la requête générée cherche le terme canonique, comme l’index, au lieu des mots développés qui ne trouvaient rien.
- `ids` : la requête lit la colonne de `field_mapping._id`, comme `term` sur `_id`, au lieu d’une colonne `_id` écrite en dur.
- `_source.excludes` : les exclusions sont gardées quand `includes` est présent ; un champ exclut aussi ses sous-champs (`http` retire `http.method`) et un motif (`http.*`) s’applique. Elles s’écrivent `EXCEPT ('expression régulière')` : une liste de noms n’excluait rien en silence pour un motif ou un nom absent.
- `fuzzy` : `prefix_length` est appliqué (les premiers caractères doivent être identiques) au lieu d’être signalé « à vérifier » ; `fuzziness: AUTO:bas,haut` respecte ses bornes ; la longueur du mot se compte en caractères.
- `query_string` : `mot~1` garde sa distance (elle était remplacée par `AUTO`), `mot~` prend l’option `fuzziness` de la requête ; `fuzzy_prefix_length` et `fuzzy_transpositions` sont appliqués, dans `simple_query_string` aussi.
- `geo_distance` sur un champ rangé dans une Map ou une colonne JSON d’attributs (`otel`, `otel-json`) : la requête est « à reprendre » avec la raison, au lieu d’un SQL qui échouait à l’exécution (une position n’y est pas un Point).
- `geo_distance` :
  - toutes les unités d’Elasticsearch sont lues (`nmi`, `NM`, `cm`, `mm`, `in`, noms longs comme `miles`, notation `2.5e3m`) ; une unité inconnue faisait chercher à 0 m, elle fait maintenant refuser la requête, comme Elasticsearch ;
  - la distance n’est plus arrondie au mètre (`1.5ft` donnait 0) ;
  - la distance est calculée par la formule d’Elasticsearch (haversine, rayon de 6 371 008,77 m) : `geoDistance()`, sur l’ellipsoïde, comptait 418 m de plus entre Paris et Londres, de quoi classer autrement un point en bord de cercle.
- `geoip` : la base MaxMind à monter est signalée « à vérifier » et rappelée en tête de la configuration générée. Sans elle, Vector refuse la configuration avec une erreur peu parlante (`error[E401] invalid enum variant`), comme pour l’exemple `nginx.conf`.
- Interface :
  - commandes de validation et de lancement pour Vector 0.59, avec la variable `VECTOR_DANGEROUSLY_ALLOW_ENV_VAR_INTERPOLATION` quand la configuration l’exige, et la base geoip montée dans le conteneur ;
  - modèle GitLab CI sur Vector 0.59 et ClickHouse 26.9 (au lieu de 0.49 et `latest`).
- `SECURITY.md` : versions maintenues à jour (1.3.x).

## [1.3.0] - 2026-10-22

### À savoir avant de mettre à jour

- **Compatibilité ECS, `v8` par défaut.** Comme Logstash 8 et suivants, la traduction Logstash → Vector suit désormais les conventions ECS :
  - `[event][original]` sur chaque événement ;
  - noms ECS des captures des motifs grok composites ;
  - cible `[event][hash]` de `fingerprint` et traduction sur place de `translate`.

  Pour des pipelines d’avant ECS, réglez `vector.ecs_compatibility: disabled`. Un réglage `ecs_compatibility` écrit dans le pipeline l’emporte.

### Ajouté

- Option `vector.ecs_compatibility` (`v8` ou `disabled`), dans la configuration et dans l’interface.

### Corrigé

- Dans un motif grok à alternative (`HTTPD_ERRORLOG`), la capture de la seconde branche garde son nom.

## [1.2.0] - 2026-10-22

### À savoir avant de mettre à jour

- **Requêtes DSL lues comme Elasticsearch les lit.** Une clé inconnue (corps de recherche, `bool`, définition d’agrégation, deux clauses ou deux champs dans un même objet) fait refuser la requête (HTTP 422, code 1 de la CLI). Un paramètre inconnu, ou une option connue qui change le résultat sans être traduite (`knn`, `min_score`, `terminate_after`…), la rend « à reprendre » : son SQL s’arrête sur `throwIf`. Des requêtes jusqu’ici traduites en silence peuvent donc changer de statut.
- **Verdict.** Les réponses de traduction portent un champ `verdict` (`ready`, `review`, `todo`, `unrecognized`) et, pour le DSL, `parameters`. Le pourcentage de couverture est arrondi vers le bas : une clause à reprendre ne laisse plus afficher 100 %.
- **Ligne de commande.** `--fail-on` accepte aussi `review` (code 2 dès qu’un fichier n’est pas prêt). Le résumé de chaque fichier commence par son verdict, et le SQL écrit par `dsl2sql` le rappelle en en-tête.
- **Validation SQL.** Une requête qui lit une table absente de la configuration (`index_mapping`, `default_table`, `lists.table`), une fonction de table ou un dictionnaire est refusée (HTTP 400). Restreignez aussi le compte ClickHouse du service : voir « Compte ClickHouse de validation » dans le guide d’installation.
- **Vector 0.57 et suivants.** Une configuration générée qui utilise des variables `${VAR}`, ou des `$` doublés dans son VRL, doit être lancée avec `--dangerously-allow-env-var-interpolation`, ce que rappelle son en-tête.

### Ajouté

- Verdict par traduction, du pire au meilleur : non reconnue, à reprendre, à vérifier, prête. Affiché avant le pourcentage dans l’interface, renvoyé par l’API, imprimé par la CLI.
- Modèles de requête traduits en paramètres ClickHouse `{nom:String}` : `{{…}}` (Watcher, alertes Kibana, modèles de recherche), `$__macro`, `${var}`, `[[var]]` et `$var` (Grafana). Une borne de date en modèle est lue par `parseDateTime64BestEffort`, ou en epoch selon son `format`. Un modèle placé là où une valeur fixe est nécessaire (recherche plein texte, intervalle) rend la requête « à reprendre ».
- `/v1/validate/sql` transmet à ClickHouse les paramètres `param_*` de l’adresse.
- Sortie `elasticsearch` : utilisateur et mot de passe (`user`, `password`, `cloud_auth`), clé d’API, TLS (`ssl_enabled`, autorité de certification, certificat client, vérification), `data_stream` et ses options, `action`, `document_id`, `pipeline`, `http_compression`, `timeout`, `custom_headers`, `proxy`. Les secrets écrits en clair sont remplacés par des variables d’environnement.
- Sorties `http` et `file` : méthode, en-têtes et compression repris ; toute option de sortie sans équivalent est signalée « à vérifier ».
- Image conteneur (`Dockerfile`) et `npm run build:server`, qui construit l’interface et le serveur sans binaire autonome.
- CI : banc différentiel joué sur Elasticsearch 7.17, 8.19 et 9.5 ; image construite et démarrée. La release rejoue toute la CI sur son étiquette avant de joindre ses fichiers.
- Banc d’équivalence Logstash / Vector (`npm run test:pipelines`) : chaque cas est joué dans Logstash, sa traduction dans Vector, et les événements produits sont comparés champ par champ, dans les deux modes de compatibilité ECS de Logstash. Les écarts connus sont inventoriés dans `tests/pipelines/cases.mjs`. Il demande Docker ; la CI épingle Logstash 9.5.5 et Vector 0.59.0.
- Instantanés de la traduction de chaque cas de ce banc (`tests/snapshots/pipelines`), comparés par `npm test`.

### Corrigé

- `fields` et `docvalue_fields` à motif : `*`, envoyé par Discover avec `_source: false`, donnait une colonne nommée « * » que ClickHouse refuse ; il donne `SELECT *`, et `http.*` donne `COLUMNS('^http\..*$')`.
- Options du corps de recherche ignorées en silence (`knn`, `retriever`, `min_score`, `terminate_after`, `suggest`, `slice`…) : déclarées à reprendre. Les options sans effet sur le résultat (`highlight`, `profile`, `version`…) sont signalées une fois.
- Objet sauvegardé Kibana, ou requête KQL de Kibana, soumis à la place d’une requête DSL : refusés avec un message qui dit quoi copier, au lieu d’un `SELECT *` sans remarque.
- `query_string` : une liste de quelques milliers de `OR` épuisait la pile (« Maximum call stack size exceeded »). Les suites d’opérateurs sont analysées sans récursion ; parenthèses, négations et requêtes imbriquées à l’excès sont refusées avec un message clair, côté DSL comme côté Logstash.
- Sortie `elasticsearch` : un index tiré d’une métadonnée (`%{[@metadata][index]}-%{+YYYY.MM.dd}`) donnait une configuration refusée par Vector 0.57 et suivants ; les identifiants, le TLS et `data_stream` étaient perdus sans remarque.
- La remarque « Métadonnée dans un modèle » est retirée : Vector lit une métadonnée dans un modèle (`{{ %index }}`), vérifié avec Vector 0.59.
- `passerelle.env.example` annonçait des droits 0640 root:passerelle ; `install.sh` pose 0600 root:root.
- Pipelines dont l’entrée n’est pas Kafka (`stdin`, `file`, `tcp`, `udp`, `http`, `beats`, `generator`) : la source Vector déclare désormais `log_namespace: true`, que suppose le VRL généré. Sans ce réglage, Vector refusait la configuration d’une entrée `stdin` en JSON, et rangeait sinon l’événement entier dans `message`.
- Champ absent ou nul : la traduction ne crée plus le champ et ne signale plus d’échec là où Logstash ne fait rien. Sont concernés `mutate` (`gsub`, `uppercase`, `lowercase`, `capitalize`, `strip`, `split`, `join`, `copy`, `convert`, `coerce`), `remove_tag`, `truncate`, `dissect`, `date`, `json`, `xml`, `fingerprint` et `translate`. Au passage : une date `UNIX` sur un champ absent ne pose plus `@timestamp` au 1er janvier 1970, `capitalize` ne vide plus un champ qui n’est pas une chaîne, `convert` ne change plus un champ nul en 0, et `remove_tag` garde une étiquette écrite en chaîne plutôt qu’en tableau.
- Valeurs qui différaient de celles de Logstash : `capitalize` ne coupe plus en deux une première lettre accentuée ; `split` écarte les éléments vides de fin et découpe sur les blancs quand son séparateur est une espace ; `merge` réunit les clés de deux objets au lieu d’en faire un tableau, et ne fait rien d’un objet et d’une autre valeur ; `truncate` compte des octets, sans couper un caractère ; une condition `if [champ]` est fausse pour une chaîne vide et pour la chaîne « false ».
- Plusieurs filtres dans un même bloc `if` : Vector refusait la configuration (`error[E103]`) quand un filtre s’appuyait sur un champ posé par le précédent dans une branche seulement, par exemple `json` puis `kv`, ou `grok` avec `add_field` puis `mutate`. Dans le même cas, un champ retiré par `remove_field` quand `grok` réussit n’était plus traité par les filtres suivants, même quand `grok` échouait.
- `json` sans `target` : un JSON valide qui n’est pas un objet (tableau, nombre, chaîne, `null`) reçoit l’étiquette d’échec, comme dans Logstash, y compris avec `skip_on_invalid_json` ; les options `add_field`, `add_tag` et `remove_field` ne lui sont plus appliquées.
- `split` : l’option `target` est appliquée (l’élément va dans le champ cible, le champ d’origine reste entier) ; un élément vide ou nul ne donne plus d’événement ; une chaîne qui ne donne qu’un élément n’est pas touchée, et une chaîne vide ne donne aucun événement ; un champ absent, nul ou d’un autre type reçoit `_split_type_failure`.
- Options qui n’étaient pas appliquées : `target` de `grok` (les captures vont sous le champ cible), `all_fields` de `urldecode` (chaque chaîne de l’événement est décodée, à toute profondeur) et un `field_split` de `kv` à plusieurs caractères (chacun sépare les champs).
- `kv` : un mot sans séparateur de valeur n’est plus rendu comme un champ à `true`. `translate` : une cible qui existe déjà est gardée, sauf avec `override` ; sans valeur de repli, `add_field` et `add_tag` ne sont appliqués que si la clé est trouvée.
- `date` : le format `UNIX` garde les décimales, en nombre comme en chaîne, et refuse ce que Logstash refuse (notation scientifique, booléen) ; un champ cible autre que `@timestamp` s’écrit à la milliseconde, en UTC, comme `@timestamp`. Une option `locale` autre que l’anglais avec des noms de mois ou de jours est maintenant signalée « à vérifier ».
- `date`, format sans année (`MMM dd HH:mm:ss`, celui de syslog) : la date n’est plus refusée. Comme Logstash, la traduction prend l’année en cours, celle d’avant pour un événement de décembre lu en janvier, celle d’après pour un événement de janvier lu en décembre.
- `remove_field` avec un nom calculé (`%{nom}`) : le champ désigné est retiré, que la valeur obtenue s’écrive `a` ou `[a][b]`. Le nom n’était pas résolu, et rien n’était retiré.
- Codec `json` :
  - une ligne invalide est gardée dans `message` avec `_jsonparsefailure`, au lieu d’être perdue ;
  - la source `file` avec ce codec n’est plus refusée par Vector.
- `@timestamp` venu du document (codec ou filtre `json`) : converti en UTC à la milliseconde ; une valeur illisible est rangée dans `_@timestamp` avec `_timestampparsefailure`.
- `add_field` et les captures `grok` sur un champ qui existe déjà : la valeur est ajoutée et le champ devient un tableau, sauf `overwrite`.
- `%{champ}` sur un tableau ou un objet : « a,b » ou le JSON de l’objet, au lieu d’une chaîne vide.
- `csv` :
  - colonnes `column<n>` au-delà de `columns`, ou sans `columns` ;
  - valeur vide à null, colonne sans valeur absente ;
  - `target` appliqué.
- `date` en `ISO8601` : jour seul, heure sans secondes et virgule décimale sont lus.
- `mutate convert` lit les nombres comme Logstash (espaces, séparateurs « , » et « _ », décimales tronquées, `1e3`, `0x1A`).
- `fingerprint` :
  - avec plusieurs sources, la chaîne hachée est celle de Logstash ;
  - `MURMUR3`, qui n’existe pas en VRL, est déclaré « à reprendre » au lieu d’être remplacé par un autre hachage.
- Comparaison à un nombre sur un champ absent ou qui n’est pas un nombre : la condition est fausse, et la traduction signale que Logstash, lui, jette l’événement.
- `topic_id => "%{type}"` : le sink Kafka reçoit `dangerously_allow_unconfined_template_resolution`, sans lequel Vector 0.57 refuse la configuration.
- Remarques ajoutées pour les écarts gardés volontairement :
  - un tableau n’est pas traité élément par élément dans `mutate` et `truncate` ;
  - une conversion ratée ne pose pas `_mutate_error` ;
  - `%{champ}` absent donne une chaîne vide ;
  - la forme de l’objet `xml` est à vérifier.

### Sécurité

- Validation SQL : `EXPLAIN indexes = 1` évalue les sous-requêtes scalaires et imprime leur valeur dans le plan. Une requête soumise pouvait donc lire toute table accessible au compte du service. La requête est désormais analysée par `EXPLAIN AST`, qui ne lit aucune donnée, et refusée si elle lit une table hors de la configuration, une fonction de table ou un dictionnaire.

## [1.1.1] - 2026-10-22

Correctifs de sécurité du service et de la ligne de commande, et écarts de traduction DSL → SQL résolus : 578 cas du banc différentiel donnent le même résultat qu’Elasticsearch, contre 494 en 1.1.0. Mise à jour recommandée pour tout service exposé.

### À savoir avant de mettre à jour

- **Configuration stricte.** Une clé inconnue dans `passerelle.yaml` est refusée : `check-config` sort en 1 et le service ne démarre pas. Lancez `passerelle check-config` avant de redémarrer.
- **Ligne de commande stricte.** Une option inconnue ou sans valeur est une erreur, et `--fail-on` n’accepte que `todo`. Les scripts d’intégration continue qui passaient une option erronée sans effet échoueront désormais.
- **Secrets.** `install.sh` passe `passerelle.env` en 0600 root:root, installation existante comprise. Si un secret a pu apparaître dans une réponse de validation Vector, changez-le.
- **SQL généré.** Il change pour les cas listés ci-dessous (tri des égalités, champs texte, dates, multivalués). Les scripts qui exploitent la sortie de l’API ou de la CLI sont à vérifier.

### Sécurité

- Serveur : une requête sur l’adresse `//` arrêtait le processus. Elle reçoit désormais une réponse 400.
- Validation Vector : `vector validate` recevait tout l’environnement du service, et sa sortie revient au client. Une configuration soumise pouvait donc faire afficher les secrets (`CLICKHOUSE_PASSWORD`, `PASSERELLE_TOKEN`). Le processus ne reçoit plus que `PATH`, `HOME`, `TZ` et les variables `VECTOR_*`. `install.sh` passe `passerelle.env` en 0600 root:root, installation existante comprise.
- Validation SQL : `readonly=1` au lieu de `readonly=2`. La requête soumise ne peut plus lever la limite de 15 s ni faire appeler d’autres hôtes par `url()`. La limite de deux validations simultanées couvre aussi la validation SQL.
- API : les requêtes intersites d’un navigateur sont refusées sur `/v1/*`. Sans `PASSERELLE_TOKEN`, l’API ne répond qu’aux requêtes adressées à `localhost`, `127.0.0.1` ou `[::1]` (DNS rebinding).
- Traduction DSL : le sens de tri des documents était recopié tel quel dans le SQL. Seuls `asc` et `desc` sont acceptés, comme pour les agrégations.

### Corrigé

Écarts trouvés par un audit de la traduction DSL → SQL, rejoués dans le banc différentiel : 578 cas identiques au lieu de 494, sur Elasticsearch 7.17, 8.19 et 9.5.

- `terms` et `multi_terms` : les égalités sont départagées par clé croissante, même avec un `order` explicite (celui qu’envoie Kibana). En limite du top N, les valeurs retenues pouvaient différer.
- `date_histogram` :
  - un intervalle fixe en heures qui ne divise pas 24 (`5h`) est aligné sur l’epoch ;
  - `offset` est appliqué ;
  - un fuseau écrit en décalage (`+01:00`) est accepté, partout où un fuseau l’est ;
  - un intervalle refusé par Elasticsearch est refusé aussi.
- Champs multivalués :
  - `stats`, `extended_stats`, `percentiles` et `histogram` portent sur toutes les valeurs (SQL refusé auparavant) ;
  - le tri porte sur le minimum en croissant et le maximum en décroissant.
- Champs texte :
  - `term`, `prefix` et `regexp` portent sur les mots, et non sur la valeur entière ;
  - `multi_match` avec `operator: and` exige tous les mots dans un même champ (`best_fields`, `most_fields`) ;
  - `bool_prefix` traite le dernier mot comme un début de mot ;
  - un `match` sans mot exploitable ne trouve plus tous les documents ;
  - `slop` et `"a b"~N` sont appliqués (mots dans l’ordre ; une inversion est signalée « à vérifier ») ;
  - `fuzzy` compte une transposition pour une modification.
- Dates :
  - un epoch en millisecondes est converti dans `term` et `terms` ;
  - `range` lit un format personnalisé (`dd/MM/yyyy`) par `parseDateTime64InJodaSyntax`.
- `search_after` :
  - les valeurs de `_shard_doc` (pagination par point-in-time) sont écartées avec leur clé ;
  - des sens de tri mélangés sont pris en charge ;
  - une date est reconnue par le schéma et non par le nom de la colonne.
- `multi_terms` : un document sans l’un des champs ne forme pas de groupe.
- `top_metrics` : `size` est appliqué (`groupArraySorted`).
- `percentiles` : null, et non nan, sur un groupe vide.

Ligne de commande et configuration :

- Une option inconnue, ou sans sa valeur, est une erreur. `--fail-on` n’accepte que `todo` et `--format` que `yaml` ou `toml`. Avant, `--fail-on todos` sortait en 0, et `dsl2sql --verbose A.json B.json` ne traduisait que B.
- `--format` l’emporte sur `vector.format` de la configuration.
- Une clé de configuration inconnue est refusée au lieu d’être ignorée. `check-config` sort en 1 et le service ne démarre pas.

### Ajouté

- Tests du serveur et de la ligne de commande, lancés par `npm test`.
- Banc différentiel :
  - un tableau numérique, un entier facultatif et un second champ texte dans le jeu de données ;
  - des requêtes jouées sous un point-in-time (option `pit` d’un cas) ;
  - la comparaison de `multi_terms` et de `top_metrics`.

## [1.1.0] - 2026-10-11

Banc différentiel Elasticsearch / ClickHouse et correctifs de fiabilité, contribués par @gnocent ([#1](https://github.com/OlivMartins/passerelle/pull/1)) : 494 cas sur 504 donnent désormais le même résultat qu’Elasticsearch.

### À savoir avant de mettre à jour

- **Index plein texte.** La recherche utilise `hasToken(lowerUTF8(colonne), …)`. Un index `tokenbf_v1` créé sur `lower(colonne)` d’après la remarque de la 1.0 ne sert plus : remplacez-le par l’index `text` que propose Passerelle. Cet index demande ClickHouse 26.x ; les requêtes, elles, fonctionnent aussi sur 25.8 LTS.
- **SQL généré.** Sa forme change : fuseau `'UTC'` explicite dans les calculs de date, CTE `base` et `top_<nom>`, suffixe `_agg` sur un alias qui masquerait une colonne. Les scripts qui exploitent la sortie de l’API ou de la CLI sont à vérifier.
- **Clauses non traduites.** Le SQL s’arrête sur un message explicite (`throwIf`) au lieu de s’exécuter en ignorant la clause.
- **Schéma des colonnes.** Déclarez `clickhouse.columns` pour une traduction fidèle des champs facultatifs, multivalués et entiers.

### Ajouté

- Présentation du projet : README, bannière, démonstration animée et captures en thème clair et sombre.
- Fichiers `LICENSE`, `NOTICE` et licence de Node.js inclus dans l’archive de release.
- Politique de sécurité (`SECURITY.md`).
- Intégration continue : tests à chaque push ; archive, somme de contrôle et page autonome construites et jointes automatiquement aux releases.
- Instantanés du SQL et du YAML générés (`tests/snapshots`), comparés par `npm test`.
- Banc différentiel (`npm run test:diff`) : chaque requête est exécutée sur Elasticsearch, sa traduction sur ClickHouse, et les résultats sont comparés. Les écarts connus sont inventoriés dans `tests/differential/cases.mjs`. Il demande ClickHouse 26.9 ou une version suivante, celle que vise le SQL généré ; la CI épingle la 26.9.
- Schéma des colonnes : la clé facultative `clickhouse.columns` donne le type ClickHouse de chaque colonne. La traduction s’en sert pour les champs facultatifs (`Nullable`), multivalués (`Array`), les entiers et les dates. `clickhouse.empty_as_missing` déclare qu’une chaîne vide représente un champ absent.
- Recherche plein texte : option `clickhouse.text_match: strict`, qui vérifie chaque mot par une expression régulière suivant le découpage de l’analyseur standard d’Elasticsearch. Le mode par défaut, `tokens`, garde `hasToken` seul pour un mot simple.
- Listes nommées : au-delà de `clickhouse.lists.threshold` valeurs, une liste (`terms`, série de `should`, `OR` d’une `query_string`) quitte le SQL pour une table, désignée par l’empreinte de son contenu ou par un nom déclaré dans `clickhouse.lists.names`. Le `CREATE TABLE` et les `INSERT` sont fournis par l’API (champ `lists`) et par la CLI (fichier `.lists.sql`). Une requête de plus de 256 Kio, que ClickHouse refuse par défaut, est signalée.
- Agrégation `composite` : option `clickhouse.composite_mode: stream`, qui produit une seule requête sans pagination, à lire en flux, quand le client parcourt tous les groupes.

### Modifié

- Recherche plein texte : chaque mot est cherché par `hasToken(lowerUTF8(colonne), 'mot')` et non plus par `hasTokenCaseInsensitive(colonne, 'mot')`. L’index recommandé devient un index `text` construit sur `lowerUTF8(colonne)`, à la place de `tokenbf_v1` : un index posé sur `lower(colonne)` ne sert pas cette forme et doit être recréé.
- Configuration Vector générée : l’API de Vector écoute sur `127.0.0.1:8686` et non plus sur toutes les interfaces. Elle n’a pas d’authentification.
- Agrégations `range`, `date_range`, `ip_range` et `filters` : calculées par agrégation conditionnelle (un `countIf` par plage, puis `ARRAY JOIN`) au lieu d’un `arrayJoin` qui construisait un tableau pour chaque ligne. Quand elles servent de parent à un autre regroupement, des plages numériques disjointes deviennent un `multiIf`.
- Agrégations imbriquées : le filtre commun et chaque top N sont nommés par des CTE (`base`, `top_<nom>`) au lieu d’être recopiés dans des sous-requêtes emboîtées. Le SQL se lit de haut en bas ; le plan d’exécution ne change pas.
- Filtre sur un champ runtime de classification (un script qui émet une constante par branche) : il est réécrit sur les colonnes sources. `classe = 'lent'` devient `latency_ms >= 1000`, ce qui rend la clé de tri et les index utilisables. Quand le script ne s’y prête pas, la remarque de matérialisation propose aussi un index de saut.
- Un champ runtime qui émet toujours une valeur n’ajoute plus de `isNotNull()` au regroupement, et son DDL de matérialisation n’est plus `Nullable`.
- Les égalités sur une même colonne reliées par `OR` (série de `should`, `dis_max`, `query_string`) sont réunies en un seul `IN`. Une série de motifs `*texte*` sur un même champ devient un `multiSearchAny`.
- Agrégation `composite` : le curseur `after` est une condition `WHERE` écrite clé par clé (`k1 > v1 OR (k1 = v1 AND k2 > v2) …`) et non plus une comparaison de tuples en `HAVING`. ClickHouse peut ainsi la confronter à la clé de tri de la table : 112 granules lus sur 3 125 dans l’essai, contre 3 125.
- Les calculs de date précisent désormais le fuseau `'UTC'` dans le SQL (`toStartOfDay(now('UTC') - INTERVAL 7 DAY)`, `toHour(timestamp, 'UTC')`), parce qu’Elasticsearch calcule en UTC alors que ClickHouse suit le fuseau du serveur. La nouvelle option `clickhouse.timezone: UTC` déclare un serveur et des colonnes en UTC : le SQL retrouve alors sa forme courte.
- Plusieurs clauses `must_not` sont niées une à une (`a != x AND b != y`) plutôt qu’en bloc (`NOT (a = x OR b = y)`).

### Corrigé

- Scripts Painless : `toLowerCase()`, `toUpperCase()` et `equalsIgnoreCase()` replient la casse de toutes les lettres, comme Java (`lowerUTF8`, `upperUTF8`). `lower()` et `upper()` ne traitaient que l’ASCII : `Échec` restait `Échec`.
- `case_insensitive` sur `term`, `prefix` et `wildcard` : seules les lettres ASCII sont repliées, comme dans Elasticsearch. `ÉLAN-1` trouvait `élan-1`, qu’Elasticsearch ne renvoie pas.
- `regexp` avec `case_insensitive` : l’option était ignorée. La casse des caractères cités un à un est repliée, pas celle des intervalles (`[a-z]`), comme dans Elasticsearch.
- Recherche plein texte et lettres accentuées : `échec` ne trouvait pas `Échec`, parce que `hasTokenCaseInsensitive()` ne replie que les lettres ASCII. Même correction pour `fuzzy` sur un champ texte.
- Agrégations `range` et `filters` : une plage ou un filtre sans document n’était pas renvoyé. Elasticsearch renvoie tous les groupes, avec un compte nul et des mesures `null`.
- Clé par défaut d’une plage numérique : `*-100.0` comme dans Elasticsearch, et non `*-100`. Une `date_range` sans clé explicite est signalée « à vérifier ».
- Un regroupement placé sous un `range` ou un `filters` sortait ses groupes parents par ordre alphabétique de clé, et non dans l’ordre de leur déclaration.
- Recherche plein texte : le texte cherché est découpé comme le fait l’analyseur standard. `match` sur `10.0.0.1` cherchait 10 OU 0 OU 1 (337 documents au lieu de 42) ; `user_id`, `index.html` ou `3.14` étaient de même éclatés. Les fragments d’un mot composé doivent maintenant être tous présents et se suivre.
- `match_phrase` et `match_phrase_prefix` cherchaient la phrase comme sous-chaîne exacte : `connection reset` manquait `connection-reset` et les espaces multiples (300 documents au lieu de 900). Les mots sont cherchés à la suite, quels que soient les séparateurs. `match_bool_prefix` et les jokers sur un champ texte s’appliquent mot par mot.
- Agrégation `global` imbriquée dans une autre : déclarée « à reprendre », comme Elasticsearch la refuse.
- Agrégation `composite` : `order: desc` sur une source était ignoré, tout comme `missing_bucket` et `missing_order`. Chaque source garde son sens de tri, et une clé `null` se place et se pagine comme dans Elasticsearch.
- Colonnes `Nullable` (avec `clickhouse.columns`) : `must_not`, `NOT`, `exclude` et `minimum_should_match` écartaient les lignes `NULL`, qu’Elasticsearch garde. Les négations deviennent `(col != x OR col IS NULL)`, les conditions comptées `ifNull(…, 0)`.
- Regroupement sur un champ facultatif : les documents sans le champ formaient un groupe en trop. Ils sont écartés, sauf paramètre `missing`.
- Champs multivalués (colonnes `Array`) : `term`, `terms`, `prefix`, `range`, `exists`, les regroupements et les mesures échouaient ou regroupaient par tableau entier.
- `exists` et l’agrégation `missing` sur une colonne non `Nullable` : toujours vrai ou toujours faux. Signalés « à vérifier », ou traduits par `col != ''` avec `empty_as_missing`.
- Division de deux entiers dans un script Painless : `intDiv()`, entière comme en Java. Sans schéma, la division est signalée « à vérifier ».
- Sans `clickhouse.columns`, les exclusions et `exists` portent une remarque « à vérifier » au lieu de passer pour sûrs.
- Dates et fuseau : sur un serveur ClickHouse hors UTC, les arrondis (`now/d`), les dates écrites sans fuseau, les tranches de `date_histogram` et les accesseurs Painless (`getHour()`, `getDayOfWeekEnum()`…) étaient décalés. Les arrondis à la semaine, au mois et à l’année sont reconvertis en instant avant comparaison.
- Borne de date en epoch millis (nombre ou chaîne de chiffres) : elle était comparée telle quelle à la colonne, et ne trouvait rien. Même correction pour le curseur `after` d’un `composite` sur `date_histogram`, y compris à la semaine et au mois.
- Borne de date écrite sans heure : `lte: "2026-03-10"` s’arrête à la fin du jour, comme dans Elasticsearch, et non à minuit.
- Date math avec un arrondi suivi d’un décalage (`now/d+1h`, `…||/M+1M`) ; une expression de date illisible fait échouer la traduction au lieu d’être comparée comme une chaîne.
- `ChronoUnit.X.between()` : unités entières écoulées (`age`), et non changements de jour ou de mois (`dateDiff`).
- Mesures sans document : `min`, `max`, `avg`, la variance et `weighted_avg` valent `null` comme dans Elasticsearch, et non 0 ou `nan` (combinateur `-OrNull`). Concerne les mesures globales, les sous-filtres et les tranches vides d’un histogramme.
- `extended_bounds` était ignoré : les tranches vides aux bornes sont ajoutées (`WITH FILL FROM … TO …`), pour `date_histogram` et `histogram`.
- Histogramme imbriqué : les tranches vides sont comblées dans chaque groupe parent, et plus seulement quand l’histogramme est seul.
- `derivative`, `serial_diff`, `moving_fn` : les premiers points, sans prédécesseur, valent `null` et non 0 ou la valeur elle-même. Un histogramme avec pipeline, dont les tranches vides ne sont pas comblées, est désormais signalé « à vérifier ».
- `query_string` mal formée (parenthèse ou guillemet non fermé, opérateur doublé) : déclarée « à reprendre », comme Elasticsearch la refuse, au lieu d’être traduite en partie sans avertissement.
- `simple_query_string` : analyseur dédié. Les opérateurs `+`, `|` et `-` s’appliquent de gauche à droite et une négation se combine par l’opérateur par défaut, comme dans Elasticsearch. `a | b` n’était pas filtré du tout.
- Clause non traduite : le SQL s’arrête sur un message explicite (`throwIf`) au lieu de s’exécuter en ignorant la clause. Dans un `must_not`, l’ancien `1` écartait toutes les lignes.
- Nombres recopiés dans le SQL (`size`, `from`, intervalles, fenêtres, coordonnées) : seuls des nombres sont acceptés, toute autre valeur est refusée.
- Script Painless à conditions successives : déclaré « à reprendre » au-delà de 500 chemins, au lieu de doubler le SQL à chaque `if`.
- Agrégation portant le nom d’une colonne citée par la requête : son alias masquait la colonne dans tout le `SELECT` (filtre appliqué à la mauvaise colonne, ou erreur SQL). L’alias reçoit le suffixe `_agg`, avec une remarque.
- Agrégation portant le nom de son champ runtime : l’alias était déclaré deux fois, ce que ClickHouse refuse.
- `bucket_sort` : le tri écrit `{ champ: { order } }` produisait un SQL invalide.

## [1.0.0] - 2026-10-08

### Ajouté

- Traduction des requêtes DSL Elasticsearch en SQL ClickHouse : 28 types de requêtes, 51 agrégations, champs runtime Painless, syntaxe Lucene, format console Kibana.
- Traduction des pipelines Logstash en configurations Vector : 18 filtres, conditions, aiguillage des sorties, Kafka en entrée et en sortie, mode shadow.
- Interface web autonome, API REST et ligne de commande pour l’intégration continue.
- Configuration `passerelle.yaml` versionnable, secrets par variables d’environnement.
- Paquet Linux x86_64 : binaire unique, unité systemd durcie, script d’installation.

[1.17.0]: https://github.com/OlivMartins/passerelle/compare/v1.16.1...v1.17.0
[1.16.1]: https://github.com/OlivMartins/passerelle/compare/v1.16.0...v1.16.1
[1.16.0]: https://github.com/OlivMartins/passerelle/compare/v1.15.0...v1.16.0
[1.15.0]: https://github.com/OlivMartins/passerelle/compare/v1.14.0...v1.15.0
[1.14.0]: https://github.com/OlivMartins/passerelle/compare/v1.13.1...v1.14.0
[1.13.1]: https://github.com/OlivMartins/passerelle/compare/v1.13.0...v1.13.1
[1.13.0]: https://github.com/OlivMartins/passerelle/compare/v1.12.1...v1.13.0
[1.12.2]: https://github.com/OlivMartins/passerelle/compare/v1.12.1...23db44e37128c63a10050aab813f50f53ba85bfb
[1.12.1]: https://github.com/OlivMartins/passerelle/compare/v1.12.0...v1.12.1
[1.12.0]: https://github.com/OlivMartins/passerelle/compare/v1.11.2...v1.12.0
[1.11.2]: https://github.com/OlivMartins/passerelle/compare/v1.11.1...v1.11.2
[1.11.1]: https://github.com/OlivMartins/passerelle/compare/v1.11.0...v1.11.1
[1.11.0]: https://github.com/OlivMartins/passerelle/compare/v1.10.0...v1.11.0
[1.10.0]: https://github.com/OlivMartins/passerelle/compare/v1.9.0...v1.10.0
[1.9.0]: https://github.com/OlivMartins/passerelle/compare/v1.8.0...v1.9.0
[1.8.0]: https://github.com/OlivMartins/passerelle/compare/v1.7.4...v1.8.0
[1.7.4]: https://github.com/OlivMartins/passerelle/compare/v1.7.3...v1.7.4
[1.7.3]: https://github.com/OlivMartins/passerelle/compare/v1.7.2...v1.7.3
[1.7.2]: https://github.com/OlivMartins/passerelle/compare/v1.7.1...v1.7.2
[1.7.1]: https://github.com/OlivMartins/passerelle/compare/v1.7.0...v1.7.1
[1.7.0]: https://github.com/OlivMartins/passerelle/compare/v1.6.0...v1.7.0
[1.6.0]: https://github.com/OlivMartins/passerelle/compare/v1.5.0...v1.6.0
[1.5.0]: https://github.com/OlivMartins/passerelle/compare/v1.4.0...v1.5.0
[1.4.0]: https://github.com/OlivMartins/passerelle/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/OlivMartins/passerelle/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/OlivMartins/passerelle/compare/v1.1.1...v1.2.0
[1.1.1]: https://github.com/OlivMartins/passerelle/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/OlivMartins/passerelle/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/OlivMartins/passerelle/releases/tag/v1.0.0
