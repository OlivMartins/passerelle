# Tests

[English version](README.en.md)

Deux niveaux, du plus rapide au plus probant.

## Instantanés : `npm test`

Sans dépendance ni réseau. Chaque exemple de `examples/` et chaque cas des deux bancs (`tests/differential/cases.mjs`, `tests/pipelines/cases.mjs`) est traduit, puis comparé au fichier attendu dans `tests/snapshots/`. L’en-tête d’un instantané reprend la couverture annoncée et les remarques « à vérifier » et « à reprendre ».

Un changement du SQL ou du YAML généré fait échouer le test et apparaît en clair dans la revue. S’il est voulu :

```bash
npm run test:update
```

S’y ajoutent des garde-fous ciblés : refus des clés inconnues, verdicts, paramètres de requête, sorties Elasticsearch, profondeur d’imbrication, et le graphe des modules du moteur (il n’importe que ses propres fichiers, aucun cycle d’import hors celui, connu, de la base et du DSL, la façade réexporte tout), ainsi que les liens de la documentation et ses chiffres de couverture : `scripts/couverture.mjs` compte ce que le moteur traduit et ce que les cas des deux bancs (différentiel, Logstash / Vector) rejouent sans écart, et le test échoue si `docs/COUVERTURE.md` ou le README ne le disent plus.

`npm test` lance `tests/langues/run.mjs` (`npm run test:langues`) : le français et l’anglais disent la même chose et traduisent de la même façon. Il éprouve :

- que chaque texte étiqueté du code a son anglais, qu’aucun texte français n’est resté sans étiquette, et qu’aucune traduction ne sert plus ;
- que quelque 770 entrées donnent dans les deux langues le même verdict, les mêmes codes de remarque, les mêmes empreintes, le même SQL et le même VRL ;
- que chaque phrase proposée par l’accueil mène à la même section ;
- que la ligne de commande et l’API répondent dans la langue demandée, y compris pour des requêtes simultanées dans deux langues.

`npm test` lance aussi `tests/server/run.mjs` : le serveur et la ligne de commande, interrogés à travers une fausse instance ClickHouse et un faux binaire Vector (Linux seulement). Il couvre les codes HTTP, les refus de sécurité, les options et les codes de sortie.

`tests/server/garde-vector.mjs` éprouve la validation Vector du service contre un vrai Vector (audit de sécurité n° 3) : une contre-épreuve montre qu’un `vector validate` direct fait sortir l’environnement d’un autre processus du même compte ; puis chaque configuration dangereuse (programme lu dans `/proc/<pid>/environ`, magasin de secrets `exec`, `lua`, table d’enrichissement, `kinit` de librdkafka, valeur par défaut `${X-…}`) est refusée sans fuite ni commande lancée, et les configurations générées pour `examples/logs` restent valides. La CI le lance avec `--require` :

```bash
VECTOR_BIN=vector node tests/server/garde-vector.mjs [--require]
```

`npm test` lance enfin `tests/verify/run.mjs` : `passerelle verify`, sans aucun vrai moteur. Il éprouve :

- que les comparateurs du moteur (`src/engine/equivalence.js`, `src/engine/replay.js`), extraits des deux bancs, rendent exactement les mêmes écarts que le code d’origine, dont `tests/verify/reference.mjs` garde une copie figée ;
- la fenêtre de temps (`now` figé, bornes, durées), les verdicts d’une requête et les états du rapport (rien d’identique sans preuve) ;
- la commande, contre un faux Elasticsearch et un faux ClickHouse en HTTP (lecture seule : routes, `readonly`, authentification, `--no-values`, `--out`, codes de sortie), puis contre un faux Vector et un faux Logstash ;
- que le pipeline du client réduit à ses filtres est celui que joue le banc des pipelines, et les rapports (échappement HTML, CSV, Markdown).

Il ne prouve pas la traduction : ce sont les bancs, qui demandent Docker, et `passerelle verify` sur vos données.

`npm test` lance `tests/fuzz/run.mjs` sur 2 000 entrées abîmées au hasard (graine fixe) : une valeur change de type, une clé disparaît, une ligne est coupée. Le moteur doit refuser ou traduire, jamais lever une exception ni durer plus de deux secondes ; avec `CLICKHOUSE_LOCAL`, un SQL annoncé prêt doit s’analyser. La CI de nuit en joue 150 000, avec la graine du jour.

`npm run test:charge` envoie au service un export Kibana de 30 Mio et sonde `/healthz` pendant le calcul : 99 réponses sur 100 en moins de 200 ms, et moins de 1 000 Mio de mémoire pour le service et son processus de calcul. La CI le joue ; comptez une minute.

`npm test` lance aussi `tests/injection/run.mjs`, le banc d’injection. Chaque chaîne et chaque clé des cas DSL, des pipelines et des exemples est remplacée par des charges qui cherchent à sortir d’une chaîne, d’un identifiant ou d’un commentaire. `lexeurs.mjs` relit la sortie sans rien reprendre du moteur : le témoin de la charge ne doit jamais se trouver dans du code SQL ou VRL. `npm test` regroupe les positions de même forme ; la CI les joue toutes (`npm run test:injection -- --tout`, quelques minutes).

`npm test` lance aussi `tests/options/run.mjs`, le banc des options. Il essaie chaque option de requête ou d’agrégation que la traduction accepte, avec une valeur qui change le résultat dans Elasticsearch. L’option doit changer le SQL ou produire une remarque ; sinon, elle est déclarée sans effet dans ce fichier, avec sa raison.

`tests/partage/run.mjs` (`npm run test:partage`, compris dans `npm test`) éprouve le rapport sans données. Un nom, un texte et un nombre reconnaissables sont placés dans chaque option de chaque clause et de chaque agrégation, dans les scripts, les recherches et ES|QL : aucun ne doit ressortir. Chaque requête du banc différentiel, une fois masquée, doit garder son verdict et ses remarques. Avec `ELASTIC_INTEGRATIONS`, les requêtes des tableaux publics d’Elastic passent la même épreuve ; la CI le fait. `node scripts/partage.mjs a-partager.json` relit un rapport reçu et retraduit ses requêtes.

`npm test` lance aussi `tests/boards/run.mjs`, le banc des tableaux de bord : lecture d’un tableau Kibana, tracé de chaque type de graphique, puis comparaison de chaque panneau avant (Elasticsearch) et après (ClickHouse). À l’exemple public s’ajoutent trente formes (`formes.mjs`) : opérations de Lens et types de visualisation. Sans `ES_URL`, une doublure (`doublure.mjs`) tient la place d’Elasticsearch : elle éprouve le banc et le rendu, **pas la traduction**. La CI le joue contre les trois versions d’Elasticsearch :

```bash
sh tests/differential/es.sh up
ES_URL=http://127.0.0.1:9200 CLICKHOUSE_LOCAL="clickhouse local" npm run test:boards
```

`npm test` lance enfin `tests/ops/run.mjs` : l’exploitation du service, contre une fausse instance ClickHouse et un faux collecteur OpenTelemetry (Linux seulement). Il éprouve :

- l’adresse du client et l’identité derrière un reverse proxy (pair de confiance ou non, plusieurs sauts, faux sauts ajoutés par le client) ;
- les jetons à portée, route par route, la configuration refusée au démarrage et au rechargement, et que ni la page, ni `/v1/config`, ni `/healthz` ne citent un jeton ;
- l’identifiant de requête sur toutes les réponses, et le journal d’audit (champs, absence de contenu et de chaîne de requête, droits `0600`, rotation par `SIGHUP`, client parti avant la réponse) ;
- `/metrics` : valeurs exactes des compteurs, histogrammes cohérents, nombre de séries borné ;
- les traces : contexte de l’appelant, spans enfants, `traceparent` transmis à ClickHouse, lots, collecteur en panne, arrêt du service.

Pas plus que les deux autres, il ne remplace une vraie chaîne : un vrai Prometheus ou un vrai collecteur n’y tournent pas.

`npm test` lance enfin `tests/assist/run.mjs` : `passerelle assist`, sans modèle, Vector, Logstash ni Elasticsearch réels. Il éprouve :

- les règles Ruby → VRL (ce qu’elles traduisent, ce qu’elles refusent, le `$$` de Vector), le prompt, la lecture de la réponse d’un modèle et la liste des fonctions de VRL écartées ;
- la commande contre de faux Vector (`validate`, rejeu) et Logstash : une proposition que Vector refuse n’est pas rejouée, un essai suivant reçoit le message du compilateur sans chemin temporaire, un pipeline dont un cas n’a pas de proposition n’est jamais « confirmé », les états du rapport, `--ignore`, `--no-values`, `--strict` et les codes de sortie ;
- la confidentialité : aucun modèle sans `--local-model`, seule la boucle locale admise (une douzaine de formes d’adresse refusées avant toute connexion), aucun proxy, un faux modèle en HTTP qui ne reçoit que le code du cas et la raison du traducteur (des secrets et des chemins semés dans l’échantillon, la configuration et l’environnement n’y figurent jamais), `/v1/config` qui ne cite pas `assist`.

Il ne prouve pas que les propositions sont justes : c’est `npm run test:assist` pour les règles, et le rejeu sur vos données pour le reste.

### Règles ruby → VRL : `npm run test:assist`

`tests/assist/ruby.mjs` joue chaque morceau de Ruby avec un vrai Ruby (`shim.rb` : un faux `LogStash::Event` sur un Hash, les mêmes `get`, `set`, `remove`, `tag`, `cancel`), sa traduction avec le VRL de Vector, et compare les événements obtenus champ par champ, types compris. Un cas a ses événements d’essai, dont les cas limites (valeurs absentes, chaîne vide, négatifs, listes vides) ; les refus attendus des règles y sont aussi. Ce qui lève une exception de Ruby n’est pas comparé : Logstash étiquette alors l’événement `_rubyexception`, ce que la proposition ne reproduit pas.

```sh
VECTOR_BIN=vector npm run test:assist      # `vector vrl` ; ou VRL_BIN=<binaire vrl>, RUBY=<ruby>
```

Sans Ruby ou sans VRL, le banc est ignoré (sortie 0) ; `npm run test:assist` passe `--require` et échoue. La CI le joue dans le job `ingest`, avec Vector 0.59.0 et le Ruby de l’image.

## Banc différentiel : `npm run test:diff`

Un instantané prouve que la sortie n’a pas changé, pas qu’elle est juste. Le banc exécute donc chaque requête DSL sur Elasticsearch, sa traduction sur ClickHouse, et compare les deux résultats ligne à ligne : clés, comptes, mesures et ordre.

Il faut :

- Node.js 24 ;
- Docker, pour Elasticsearch ;
- le binaire ClickHouse, en version 26.9 ou plus récente. Il tourne en local, sans serveur.

```bash
tests/differential/clickhouse.sh 26.9 ./clickhouse    # extrait le binaire de l’image Docker officielle
tests/differential/es.sh up                           # Elasticsearch 8.19, nœud unique, sur 127.0.0.1:9200
CLICKHOUSE_LOCAL="$PWD/clickhouse local" npm run test:diff
tests/differential/es.sh down
```

| Variable | Rôle | Défaut |
|---|---|---|
| `ES_VERSION`, `ES_PORT` | Version et port de l’Elasticsearch lancé par `es.sh` | `8.19.22`, `9200` |
| `ES_URL` | Adresse d’un Elasticsearch déjà disponible | `http://127.0.0.1:9200` |
| `CLICKHOUSE_LOCAL` | Commande ClickHouse locale | `clickhouse-local` |
| `PASSERELLE_DIFF_WORK` | Dossier de travail, sur un système de fichiers Linux | dossier temporaire |

### Versions

Le SQL généré vise ClickHouse 26.9 et les versions suivantes. Le banc refuse de tourner sur une version plus ancienne : ses résultats ne diraient rien de la cible. La CI épingle la 26.9 ; `clickhouse.sh` prend la version voulue en premier argument pour en essayer une autre.

Côté Elasticsearch, le banc donne le même bilan sur trois versions majeures : `ES_VERSION=7.17.29`, `8.19.22` et `9.5.4`. La CI les joue toutes les trois, à chaque changement et avant chaque release.

Options : `--only=<regex>` pour ne lancer que certains cas, `--variant=N`, `D` ou `S` pour un seul schéma, `--verbose` pour le détail de chaque cas, `--sql` pour afficher le SQL traduit.

### Ce que le banc couvre

Le jeu de données (`dataset.mjs`) est déterministe et contient exprès ce qui fait diverger les deux moteurs : champs absents, chaînes vides, champs multivalués, documents autour de minuit en UTC et en Europe/Paris, textes avec ponctuation, accents et casse mixte.

Chaque cas est joué trois fois. Deux schémas ClickHouse d’abord, parce que les deux conventions sont courantes et ne se trompent pas aux mêmes endroits :

- **N** : les champs facultatifs sont `Nullable` ;
- **D** : les champs facultatifs ont une valeur par défaut.

Puis **S**, la situation d’un nouvel utilisateur : la table de N, mais une traduction qui ne connaît pas ses colonnes. Une réponse fausse n’y est admise que si la traduction se dit « à vérifier » ou si ClickHouse refuse la requête. Un cas annoncé « prête » doit donner le résultat d’Elasticsearch ; les rares exceptions portent leur raison (`sansSchema`).

« Prête » veut dire « comparée » : `scripts/test.mjs` échoue si une requête ou une agrégation sort prête sans qu’un cas la rejoue ici. Les champs `sale` et `delta` du jeu de données portent des guillemets, des antislashs, des jokers de `LIKE`, un saut de ligne, un emoji et des valeurs négatives.

Les cas sensibles au fuseau sont aussi joués avec un serveur ClickHouse en `Europe/Paris`. Les agrégations `composite` sont paginées jusqu’au bout des deux côtés.

La table ClickHouse porte l’index `text` que la traduction recommande pour `message` : la recherche plein texte est vérifiée index compris.

### Écarts connus

Un cas dont la traduction ne donne pas encore le résultat d’Elasticsearch porte un champ `known` avec la raison. Le banc réussit tant que chaque cas se comporte comme annoncé. Il échoue dans deux situations :

- un cas attendu identique diverge : c’est une régression ;
- un écart connu disparaît : la correction est là, il reste à retirer `known` du cas.

La liste des `known` est donc l’inventaire exact de ce qui reste à corriger.

### Ajouter un cas

Ajoutez une entrée dans `cases.mjs`, lancez `npm run test:diff -- --only=<id> --verbose`, puis `npm run test:update` pour créer son instantané.

### Watches : `npm run test:watcher`

Chaque watch de `tests/differential/watches.mjs`, écrite sur le jeu de données du banc, est jouée par Watcher sans être enregistrée (`POST _watcher/watch/_execute`, actions ignorées) à plusieurs heures prévues, dont une fenêtre vide, et sa traduction par ClickHouse avec la même `scheduled_time`. `watch_record.result.condition.met` doit valoir la colonne `declenchee`. Un écart connu s’annonce dans le cas (`es`) : `hits.total.value`, vide dans une watch, ne déclenche jamais côté Elasticsearch, et le banc le vérifie à chaque version. Watcher demande une licence d’essai, qu’`es.sh` active. `--clickhouse-seul` vérifie, sans Elasticsearch, que chaque watch a une décision traduite qui s’exécute.

```sh
tests/differential/es.sh up
CLICKHOUSE_LOCAL="$PWD/clickhouse local" npm run test:watcher
```

## Tableaux de bord d’Elastic : `npm run test:tableaux`

`tests/elastic/run.mjs` prend tous les tableaux de bord que publie [elastic/integrations](https://github.com/elastic/integrations), fabrique des documents d’après les champs déclarés et les requêtes de chaque paquet, les écrit dans Elasticsearch et dans ClickHouse, puis compare chaque panneau. Le dépôt d’Elastic est lu sur place : rien n’en est copié ici.

```bash
ES_VERSION=9.5.4 sh tests/differential/es.sh up
export ELASTIC_INTEGRATIONS=…/integrations ELASTIC_ECS=…/ecs CLICKHOUSE_URL=http://127.0.0.1:8123
npm run test:tableaux                    # tous les paquets ; ou : npm run test:tableaux -- nginx system
npm run test:tableaux -- nginx --rapport=rapport/   # les deux côtés, en images, dans un fichier HTML par tableau
```

Un panneau est **identique**, **différent**, **en erreur** ou **sans conclusion** (deux résultats vides, une estimation d’Elasticsearch, un centile). Les documents viennent d’une graine et d’un instant fixes : deux passages donnent le même bilan. `admis.txt` liste les écarts expliqués, chacun avec sa raison ; tout autre écart fait échouer le banc. La CI le joue en six parts.

Le banc compare la réponse d’Elasticsearch à une requête que Passerelle reconstruit. `tests/elastic/kibana.mjs` vérifie que cette requête est la bonne : il importe les tableaux dans un vrai Kibana, les ouvre, relève les recherches que Kibana envoie et les met en regard. Il se lance à la demande (workflow « Kibana »), et prend des captures.

## Supervision des machines : `npm run test:supervision`

`tests/supervision/run.mjs` prend les tableaux de `examples/supervision`. Seul, il vérifie qu’ils se traduisent et se dessinent, en français et en anglais, et qu’ils correspondent à `scripts/supervision.mjs`. Avec `CLICKHOUSE_URL` et `ES_URL`, il écrit le parc fabriqué des deux côtés et compare chaque panneau. Avec `KIBANA_URL`, il importe l’export, ouvre chaque tableau, le photographie et compare les requêtes. `--sortie=DOSSIER` garde les rapports et les images. Le workflow « Tableaux dans Kibana » le joue sur 8.19 et 9.5 dès que ces tableaux ou le rendu changent.

`parc.mjs` vide `metrics.systeme` avant de la remplir : ne visez pas une base qui sert.

## ES|QL : `npm run test:esql`

`tests/esql/run.mjs` joue les tests officiels d’ES|QL (dépôt elastic/elasticsearch, fichiers `.csv-spec`) sur ClickHouse, et compare au résultat que ces tests attendent. Bilan de la 1.17.0 : 3 858 résultats identiques, 123 écarts expliqués, 1 872 requêtes refusées (« à reprendre »), et 2 255 tests qui ne se comparent pas ici, faute de jeu de données ou de résultat attendu. `admis.txt` liste les écarts, chacun avec le verdict annoncé et sa raison : le banc échoue sur un écart nouveau, sans raison, ou dont le verdict change. `--admettre` ajoute les nouveaux et retire les disparus, sans toucher aux raisons.

```bash
ELASTICSEARCH_SRC=…/elasticsearch CLICKHOUSE_URL=http://127.0.0.1:8123 npm run test:esql
```

## Banc d’équivalence Logstash / Vector : `npm run test:pipelines`

Le pendant du banc différentiel pour les pipelines. Chaque cas est un bloc de filtres Logstash et quelques événements : Logstash joue le pipeline, Vector sa traduction, et le banc compare les événements produits, champ par champ et types compris.

Il faut Node.js 24 et Docker. Les deux moteurs tournent dans leur image officielle :

```bash
npm run test:pipelines
```

| Variable | Rôle | Défaut |
|---|---|---|
| `LOGSTASH_VERSION` | Version de l’image de Logstash | `9.5.5` |
| `VECTOR_VERSION` | Version de l’image de Vector | `0.59.0` |
| `PASSERELLE_PIPELINES_WORK` | Dossier de travail, sur un système de fichiers Linux | dossier temporaire |

Options : `--only=<regex>` pour ne lancer que certains cas, `--ecs=v8` ou `disabled` pour un seul mode, `--verbose` pour le détail de chaque écart, `--yaml` pour afficher la configuration traduite.

Un seul Logstash joue tous les cas, chacun dans son propre pipeline, puis s’arrête ; un seul conteneur Vector enchaîne les configurations. Le banc entier dure moins de deux minutes, dont une vingtaine de secondes pour le démarrage de Logstash.

### Ce que le banc couvre

Les filtres traduits, un comportement par cas : la forme attendue, puis ce qui fait diverger les deux moteurs, comme un champ absent, un tableau là où l’on attend une chaîne, une valeur qui ne se convertit pas ou une lettre accentuée. S’y ajoutent les conditions, `%{champ}`, le routage des sorties, et deux des pipelines d’exemple, joués tels quels.

Chaque cas est joué dans les deux modes de compatibilité ECS de Logstash, parce que les deux sont en service et ne donnent pas les mêmes champs :

- **v8**, le réglage par défaut depuis Logstash 8 ;
- **disabled**, celui des pipelines plus anciens.

La traduction est faite dans le même mode (`vector.ecs_compatibility`) : chaque cas donne deux configurations Vector. La configuration jouée par Vector est celle que produit Passerelle, sans retouche. Seul le transport est celui du banc : Vector lit son entrée standard, Logstash un fichier, et tous deux écrivent dans un fichier. L’entrée fichier de Logstash pose le nom d’hôte et le chemin du fichier sur l’événement ; un préambule les retire avant les filtres du cas, pour que Logstash livre ce qu’une entrée Kafka livrerait.

Deux tolérances, pas une de plus :

- l’horodatage posé à l’ingestion, qui ne peut pas être égal des deux côtés ;
- un UUID, tiré au hasard par chaque moteur et comparé par sa forme.

La première est portée par un cas qui la désactive (champ `exact`) et en fait l’inventaire. `[event][original]`, que les codecs de Logstash ajoutent en mode `v8`, est comparé comme les autres champs.

### Ce qu’il ne couvre pas

- Kafka : les métadonnées `[@metadata][kafka]` et l’option `decorate_events` ne sont pas jouées.
- `geoip`, et avec lui l’exemple `nginx.conf` : il faudrait la même base de données des deux côtés.
- `fingerprint` avec une clé et `drop` avec `percentage`.
- Les entrées et les sorties autres que celles du transport.
- Les identifiants `${KAFKA_USERNAME}` et `${KAFKA_PASSWORD}` d’une configuration générée. Depuis sa version 0.57, Vector ne remplace `${VAR}` qu’avec l’option `--dangerously-allow-env-var-interpolation`, que demande l’en-tête de chaque configuration générée : le banc la donne (`VECTOR_DANGEROUSLY_ALLOW_ENV_VAR_INTERPOLATION=true`), et un `$` doublé par le moteur redevient simple.

### Écarts connus

Même règle que pour le banc différentiel : un cas qui diverge porte un champ `known` avec la raison, pour les deux modes ou pour un seul (`{ v8: '…' }`). Le banc échoue si un cas attendu identique diverge, ou si un écart connu disparaît sans que `known` soit retiré. Une configuration que Vector refuse est un écart ; un pipeline que Logstash refuse est un cas mal écrit, donc toujours un échec.

« Prêt » promet le même résultat. Un écart que la traduction ne signale pas (ni « à vérifier », ni « à reprendre ») fait donc échouer ce banc et le banc différentiel, sauf s’il est décrit dans `tests/admis.mjs` ; cette liste est recopiée dans la page de couverture.

### Ajouter un cas

Ajoutez une entrée dans `tests/pipelines/cases.mjs`, lancez `npm run test:pipelines -- --only=<id> --verbose`, puis `npm run test:update` pour créer son instantané. Un instantané ne garde que les transforms propres au cas : le transport du banc est le même partout.

## Banc de la chaîne complète : `npm run test:chaine`

Les bancs ci-dessus comparent un maillon à la fois, sur des données qu’ils écrivent eux-mêmes. Celui-ci joue tout ce qu’un utilisateur migre, d’un bout à l’autre :

- **avant** : Logstash joue le pipeline et écrit dans Elasticsearch, avec le mapping de l’index ; Elasticsearch répond aux requêtes DSL ;
- **après** : la table vient du mapping traduit, Vector y écrit avec le pipeline traduit, et le SQL traduit lit cette table sur un serveur ClickHouse.

Le nombre de lignes et chaque réponse doivent être identiques. Un nom de colonne, un type ou une date que l’un écrit et que l’autre ne lit pas ne se voit qu’ici. La CI le joue avec Logstash et Elasticsearch 7.17, 8.19 et 9.5.

```bash
tests/differential/es.sh up
CLICKHOUSE_LOCAL="$PWD/clickhouse local" VECTOR_BIN=vector npm run test:chaine
```

`--apres-seul` joue la moitié « après » sans Docker ni Elasticsearch, donc sans comparaison. Kafka n’est pas joué : un fichier et l’entrée standard le remplacent. L’index, le pipeline, les lignes et les requêtes sont dans `tests/chaine/jeu.mjs`.

## Bancs d’ingestion Elasticsearch

La traduction des ingest pipelines vers VRL se vérifie contre le comportement d’Elasticsearch, sans cluster : les attendus viennent du code d’`IngestDocument` ou des fichiers `*-expected.json` des intégrations Elastic, produits par Elasticsearch lui-même.

```sh
VECTOR_BIN=vector node tests/ingest/chemins.mjs                     # accès aux champs : messages d’erreur, index de liste
node tests/ingest/jouer.mjs pipeline.yml documents.json --yaml      # traduire un pipeline et y jouer des documents

export ELASTIC_INTEGRATIONS=~/src/integrations                      # clone de github.com/elastic/integrations
export MAXMIND_TEST_DATA=~/src/MaxMind-DB/test-data                 # bases GeoLite2-*-Test.mmdb
node tests/ingest/integration.mjs packages/nginx/data_stream/access # tests de pipeline d’un data stream, champ par champ
node tests/ingest/integration.mjs --tous                            # ceux d’integrations.txt, avec leur nombre attendu (joué par la CI)
node tests/ingest/corpus.mjs                                        # tous les data streams : verdicts et causes
VECTOR_BIN=vector node tests/ingest/painless.mjs                    # scripts Painless : documents rejoués, résultat attendu écrit à la main
```

`painless.mjs` rejoue dans Vector les cas de `tests/ingest/cas/` (expressions régulières, lambdas, ensembles, dates, bits, `throw`, fonction récursive) et compare chaque champ à ce que Java donnerait. La CI le joue dans le job `ingest`.

Couverture sur les 1 154 data streams des intégrations Elastic (clone épinglé de la CI, pipelines partagés `.yml.link` compris), mesurée par `corpus.mjs` : **221 prêts, 812 à vérifier, 121 à reprendre**. Avant l’extension du traducteur Painless : 224 prêts, 447 à vérifier, 481 à reprendre (sans les pipelines partagés). Un flux « à vérifier » est traduit avec des écarts signalés (`corpus.mjs` en donne les causes) ; seul « prêt » promet des documents identiques. Sur les flux qui ont des tests de pipeline, `integration.mjs` mesure la part de documents identiques à ceux d’Elasticsearch. Le 23 décembre 2026, les 132 flux « prêts » qui en ont ont tous été joués : 127 donnent des documents identiques, 3 dépendent de règles de routage écrites hors du pipeline (`routing_rules.yml`), et 2 portent un écart décrit dans la page de couverture.

`PASSERELLE_INGEST_WORK` choisit le dossier de travail (par défaut, un dossier temporaire).

Pour lancer à la suite tous les data streams qui ont des tests de pipeline : `node tests/ingest/tout.mjs [--only=regex] [--jobs=2]` (résumé dans `tout.tsv`, une ligne par data stream).

### Compilation du VRL : `npm run test:ingest`

Vector refuse la configuration entière si un seul VRL ne compile pas, quel que soit le verdict de Passerelle. `tests/ingest/valider.mjs` traduit puis passe `vector validate` sur :

- les exemples de `examples/ingest/` et les cas de `tests/ingest/cas/` (une construction par fichier, ajoutés chaque fois qu’une compilation a échoué : `dot_expander`, conversions Painless) ;
- avec `ELASTIC_INTEGRATIONS`, les data streams de `tests/ingest/integrations.txt` (ou ceux que sélectionne `--only=regex`, sur « paquet/flux »).

`--clickhouse` rejoue le tout avec la sortie ClickHouse. Le banc a besoin de `VECTOR_BIN` et, pour les bases geoip, de `MAXMIND_TEST_DATA`. Il ne dit rien de l’exactitude des documents produits : c’est le rôle de `integration.mjs`.

La CI joue ce banc dans le job `ingest`, avec Vector 0.59.0 et des clones épinglés des intégrations Elastic et de MaxMind-DB.

## Banc « Log vers Vector » : `npm run test:logs`

Les échantillons de `examples/logs/` (une trentaine de journaux : nginx, Apache, Java, Python, Go, Elasticsearch, Kafka, ClickHouse, Nomad, Vault, collecteur OpenTelemetry, syslog, noyau, journald, auditd, Docker…) sont à la fois les exemples de l’interface et le corpus du banc. `tests/logs/cases.mjs` donne, pour chacun, le format que Passerelle doit reconnaître, le nombre d’événements, et des champs attendus dans les deux conventions, écrits à la main d’après la ligne.

Sans Vector, `npm test` vérifie ces attentes et compare chaque configuration générée à son instantané (`tests/snapshots/logs/`). Avec Vector, `tests/logs/vector.mjs` éprouve, pour chaque échantillon et chaque convention :

- `vector test` sur la configuration générée, en YAML puis en TOML : les tests unitaires qu’elle contient rejouent les lignes et vérifient chaque champ annoncé ; un avertissement de compilation du VRL est une erreur ;
- l’égalité complète : un second jeu de tests exige que chaque événement produit par Vector soit exactement celui que Passerelle prédit (`assert_eq!(., …)`), types compris ; un champ en trop ou en moins est un écart, ce que les tests unitaires ne voient pas.

```sh
VECTOR_BIN=vector npm run test:logs                  # tous les échantillons, OpenTelemetry et ECS
VECTOR_BIN=vector node tests/logs/vector.mjs --only='nginx|syslog' --jobs=2
```

Sans Vector, le banc est ignoré (sortie 0) ; `npm run test:logs` passe `--require` et échoue. La CI le joue dans le job `ingest`, avec Vector 0.59.0.

### Ajouter un échantillon

Un fichier dans `examples/logs/`, son cas dans `tests/logs/cases.mjs` (`npm test` refuse l’un sans l’autre), puis `npm run test:update` pour son instantané. Le guide [docs/LOG-VERS-VECTOR.md](../docs/LOG-VERS-VECTOR.md) dit, échantillon par échantillon, ce qu’il faut regarder dans le pipeline produit.

## Interface : `npm run test:ui`

Ouvre `dist/passerelle.html` dans Chromium avec Playwright : la section requête, « Log vers Vector » (juste sous « Requêtes » : l’exemple nginx reconnu et prêt, ses six onglets, la trace de pile Java rattachée en ECS), les deux outils d’« Ingestion » (Elasticsearch et Logstash, avec la topologie de ce dernier) et chaque outil d’« Autres sources » (Kibana, Grafana, Watcher, schéma, analyseurs), traduisent leur exemple et affichent un verdict, leurs onglets s’ouvrent ; la navigation compte huit entrées ; dans l’outil Kibana, un panneau choisi montre son SQL, un export ouvert par le sélecteur de fichiers remplace l’exemple et un second s’y ajoute ; des watches, un export Kibana ou un pipeline Logstash déposés sur une autre section vont à leur outil, et le menu d’exemples suit l’outil ; une vue « kibana » ou « ls » mémorisée par une ancienne version mène à l’outil Kibana ou à l’outil Logstash ; sur un écran de téléphone, rien ne déborde ; et la page ne produit aucune erreur. La page s’ouvre dans la langue du navigateur, en change sur place sans rien perdre, et ne montre aucun texte français en anglais, sur quelque 150 écrans. axe-core passe sur chaque vue et chaque onglet, en clair et en sombre, sans aucune violation admise ; le clavier ferme un fichier et parcourt les onglets. Playwright n’est pas une dépendance du projet : `npm run build:ui`, puis `npm install --no-save playwright axe-core` et `npx playwright install chromium` (ou `PLAYWRIGHT_FROM=<dossier où playwright se résout>`). La CI joue ce test dans le job `interface`.

## Bancs ClickHouse : `npm run test:attributes` et `npm run test:clickhouse`

Sans Elasticsearch, avec le binaire `clickhouse local` (`CLICKHOUSE_LOCAL`, extrait par `tests/differential/clickhouse.sh`).

- `test:attributes` : les attributs OpenTelemetry (`Map`, `JSON`) donnent le résultat de la table plate.
- `test:clickhouse` : ce que Passerelle génère pour ses exemples (schéma, inventaire Kibana, watches) s’exécute avec les valeurs attendues, et la décision de chaque watch est recalculée à la main sur les mêmes documents. Il mesure aussi ce que chaque forme d’agrégation lit de la table, en lignes et en octets ; `tests/clickhouse/analyseurs.mjs` rejoue la chaîne des analyseurs (table créée depuis un mapping, lignes insérées, plan appliqué, recherches vérifiées), et `tests/clickhouse/grafana.mjs` les requêtes des tableaux Grafana.
- `tests/clickhouse/tri.mjs` (compris dans `test:clickhouse`) range trois millions de lignes fabriquées de six façons, y joue les mêmes requêtes, et vérifie que la clé de tri conseillée lit à peu près aussi peu que la meilleure des six.

## AI help : `npm run test:ai-help` et `npm run test:ai-help:local`

`test:ai-help` (compris dans `npm test`) joue AI help contre des faux services de modèle : un service distant (HTTPS, autorité de test, jeton attendu) et un modèle local en `http` sur la boucle locale. Il couvre :

- chaque refus de configuration, le client (rejeux, délais, redirections refusées, sortie hors format) et le diagnostic ;
- les travaux du service : SSE, garde, erreur rendue au modèle, cache, anti-SSRF, `/healthz` pendant un travail ;
- la découverte des entrées de `propose` (`pipelines.yml`, `passerelle.yaml` et `ai-help/` écartés) ;
- les acceptations versionnées : `propose` puis `accept`, la traduction rejouée sans modèle (`--ai-help`), les cas périmé, orphelin et hostile, l’enveloppe de l’API et `ai_help.accepted_dir` ;
- l’évaluation (`ai-help eval`, seuils et budget) et les traces GenAI ;
- le serveur MCP, le consentement de Log vers Vector, ES|QL et EQL routés vers un profil « raisonnement ».

Avec `CLICKHOUSE_LOCAL`, les propositions sont aussi compilées et exécutées : le job `clickhouse` de la CI les joue ainsi. `test:ui` déroule le parcours dans le navigateur, page servie par le service. Il va jusqu’à « Exporter ai-help/ », et vérifie que l’export, rejoué par la CLI, donne la même ligne que l’interface.

`test:ai-help:local` lance le diagnostic puis l’évaluation contre un vrai modèle local (`deploy/model/local` : Ollama sur `127.0.0.1:11434`, ou `PASSERELLE_LOCAL_MODEL_ENDPOINT`). Sans lui, le banc se déclare « ignoré » et sort en 0.
