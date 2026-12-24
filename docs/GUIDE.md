# Guide de traduction

Ce que Passerelle fait de chaque fichier, et les réglages qui changent le résultat. Pour installer le service, l’API et l’exploitation : [INSTALL.md](INSTALL.md).

Sommaire : [L’interface](#linterface) · [Choisir la langue](#choisir-la-langue) · [Avant, après](#avant-après) · [Lire une traduction](#lire-une-traduction) · [Les verdicts](#les-verdicts) · [La configuration](#la-configuration) · [Tableaux de bord Kibana](#tableaux-de-bord-kibana) · [Requêtes d’alertes et de tableaux de bord](#requêtes-dalertes-et-de-tableaux-de-bord) · [Watches Elasticsearch](#watches-elasticsearch) · [Logstash vers Vector](#logstash-vers-vector) · [Kibana, Grafana, schéma, ingestion](#kibana-grafana-schéma-ingestion) · [Prouver l’équivalence sur vos données](#prouver-léquivalence-sur-vos-données) · [Aide aux cas à reprendre](#aide-aux-cas-à-reprendre)

[English version](GUIDE.en.md)

## L’interface

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/accueil-dark.png">
  <img src="assets/accueil-light.png" width="100%" alt="Accueil : la question « Que voulez-vous migrer ? », une grande zone de dépôt avec « Choisir des fichiers » et « Choisir un dossier », puis, en recours, une barre de recherche ; à gauche, une colonne étroite d’icônes">
</picture>

L’interface s’ouvre sur une question : « Que voulez-vous migrer ? ». Déposez vos fichiers, ou choisissez-les : Passerelle reconnaît chacun par son contenu, l’ouvre dans la bonne section et le traduit. Il reste un clic pour copier ou télécharger le résultat, soit trois clics depuis l’accueil au plus.

- **Un dossier entier, un seul résultat** : une migration se dépose d’un coup (requêtes, export Kibana, pipelines, journaux, mappings). La vue Lot donne un verdict par fichier, ouvre chacun dans sa section, et réunit tout dans une archive : un dossier par section et un rapport.
- **Coller suffit** : un Ctrl+V n’importe où sur la page, hors d’un champ, ouvre le contenu reconnu dans sa section.
- **Ou dites-le** : quand vous ne savez pas quoi fournir, une barre courte (100 caractères) propose des phrases toutes faites (un clic dans la barre vide montre des exemples) ; Entrée ouvre la section et l’onglet qui conviennent, et dit ce qu’il faudra. Avec le service, AI help peut être consulté quand aucune section ne se détache : seule la phrase part, et le modèle ne répond que par une section de la liste.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/lot-dark.png">
  <img src="assets/lot-light.png" width="100%" alt="Vue Lot : « Lot « migration » : 7 fichiers », un verdict par fichier (requêtes, journal nginx, pipeline Logstash, export Kibana, mappings), une image écartée car binaire, et le bouton « Télécharger tout (.zip) »">
</picture>

**Ce qui entre est borné.** Tout est traduit dans votre navigateur : rien ne part vers un serveur ni vers un modèle, et rien n’est gardé dans le navigateur. La page ne lit que du texte (archives, images et exécutables sont écartés), 200 fichiers et 64 Mio au plus, 32 Mio par fichier. Dans un dossier, `.git`, `node_modules` et les fichiers cachés sont ignorés, et seules les extensions connues sont lues. Un `passerelle.yaml` trouvé dans un lot n’est jamais importé : la configuration se change sur sa page. Les noms de fichiers sont affichés comme du texte et nettoyés avant d’entrer dans l’archive.

**Une page épurée.** Une colonne étroite, une icône et un mot par section : Accueil, Requêtes, Kibana, Logs, Ingestion, Autres (Grafana, Watcher, schéma, analyseurs), puis Réglages et Docs (API, IaC, architecture). Le détail de chaque section est dans son infobulle, et chaque section s’ouvre sur son seul titre.

## Choisir la langue

Passerelle parle français et anglais partout : la page, les remarques, les commentaires écrits dans le SQL et le VRL, les rapports, la ligne de commande et l’API.

| Où | Comment |
|---|---|
| La page | Le bouton `EN` / `FR` en bas de la colonne de gauche. La première fois, la page suit la langue de votre navigateur. Votre choix y est gardé ; `?lang=fr` dans l’adresse le fixe aussi. |
| La ligne de commande | `--lang fr` sur toute commande, ou `PASSERELLE_LANG=fr`. Sinon, la langue du système (`LC_ALL`, `LC_MESSAGES`, `LANG`), et le français par défaut. |
| L’API | `?lang=fr` dans l’adresse, ou l’en-tête `Accept-Language`. Sinon, la langue du service, fixée par `PASSERELLE_LANG`. |

**La traduction, elle, ne change pas.** Les deux langues donnent les mêmes verdicts, le même SQL et le même VRL ; seuls les commentaires et les messages diffèrent. Ce qu’un programme lit garde une seule forme : le code des remarques (`SCHEMA_MISSING`), le nom des fichiers de rapport, les colonnes d’une watch (`declenchee`), les champs JSON et les états d’AI help (`gardée`, `refusée`).

## Avant, après

Une requête typique de tableau de bord, avec un champ runtime Painless. Le SQL qui suit est la sortie réelle de Passerelle, sans retouche.

**Ce que vous déposez :**

```json
{
  "size": 0,
  "runtime_mappings": {
    "heure": { "type": "long", "script": "emit(doc['@timestamp'].value.getHour())" }
  },
  "query": { "bool": {
    "filter": [
      { "range": { "@timestamp": { "gte": "now-7d/d" } } },
      { "match": { "message": "timeout" } }
    ],
    "must_not": [ { "term": { "env.keyword": "staging" } } ]
  } },
  "aggs": {
    "par_heure": {
      "terms": { "field": "heure", "size": 24 },
      "aggs": { "p95": { "percentiles": { "field": "latency_ms", "percents": [95] } } }
    }
  }
}
```

**Ce que Passerelle produit :**

```sql
WITH
    toHour(timestamp, 'UTC') AS heure
SELECT
    heure AS par_heure,
    count() AS doc_count,
    quantilesTDigest(0.95)(latency_ms) AS p95
FROM logs.events
WHERE timestamp >= toStartOfDay(now('UTC') - INTERVAL 7 DAY)
  AND hasToken(lowerUTF8(message), 'timeout')
  AND (env != 'staging' OR env IS NULL)
GROUP BY par_heure
ORDER BY doc_count DESC, par_heure ASC
LIMIT 24;
```

Le script Painless devient une expression `WITH`. Le `match` plein texte devient une recherche par tokens, qu’un index peut accélérer. Le percentile garde l’algorithme t-digest d’Elasticsearch, donc des résultats comparables.

`must_not` garde les documents sans `env`, comme Elasticsearch : d’où le `OR env IS NULL`. Sans schéma, Passerelle suppose qu’une colonne peut être `NULL`, et le résultat est juste dans les deux cas. Fournissez le mapping de l’index (section Schéma), et le SQL s’en passe là où il le peut.

Les dates sont calculées en UTC, comme dans Elasticsearch, quel que soit le fuseau du serveur ClickHouse : c’est le rôle des `'UTC'` du SQL. Si votre serveur et vos colonnes sont déjà en UTC, déclarez `timezone: UTC` dans la configuration et le SQL s’en passe.

Passerelle signale aussi que `heure` gagnerait à être une colonne matérialisée et que `message` mérite un index `text`. Le `ALTER TABLE` correspondant est prêt à copier.

## Lire une traduction

<table>
<tr>
<td width="50%" valign="top">

**Pour décider.** Chaque traduction dit son verdict et sa raison, et se résume en une phrase en français : période, filtres, regroupements, mesures. Un chef de projet sait en dix secondes ce que fait une requête et si elle est prête.

</td>
<td width="50%" valign="top">

**Pour les experts.** Les remarques détaillent chaque choix et proposent le DDL d’optimisation : colonnes matérialisées, index de saut, clé de tri, `LowCardinality`. Le SQL exploite ce que ClickHouse fait de mieux : `LIMIT n BY`, `WITH FILL`, combinateurs `-If`, fonctions fenêtrées.

</td>
</tr>
<tr>
<td valign="top">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/lecture-dark.png">
  <img src="assets/lecture-light.png" width="100%" alt="Onglet Lecture : verdict, résumé en français et décomposition de la requête">
</picture>

</td>
<td valign="top">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/remarques-dark.png">
  <img src="assets/remarques-light.png" width="100%" alt="Onglet Remarques : points à vérifier et suggestions d’optimisation avec le DDL ClickHouse correspondant">
</picture>

</td>
</tr>
</table>

## Les verdicts

Chaque traduction reçoit un verdict, affiché avant le pourcentage, dans l’interface, l’API et la ligne de commande.

| Verdict | Ce qu’il garantit |
|---|---|
| **Prête** | Traduction directe, à relire comme tout code. |
| **À vérifier** | Une approximation ou un écart connu, expliqué dans les remarques. |
| **À reprendre** | Un élément sans équivalent : le SQL s’arrête sur `throwIf` avec un message explicite au lieu de répondre faux. |
| **Non reconnue** | L’entrée n’est pas une requête qu’Elasticsearch accepterait. |

Passerelle lit la requête comme Elasticsearch la lit. Une clé inconnue (`qeury`, `filtre` dans un `bool`, deux clauses dans un même objet) fait refuser la requête. Un paramètre inconnu, ou une option qui change le résultat sans être traduite (`knn`, `min_score`, `operator` d’un `match_bool_prefix`), la rend « à reprendre ». Les options sans effet sur le résultat (`highlight`, `profile`, `boost`) sont simplement signalées.

## La configuration

Un seul fichier décrit votre plateforme cible. L’interface, l’API et la ligne de commande le lisent de la même façon : il se range dans Git, à côté des requêtes et des pipelines qu’il sert à traduire.

```yaml
clickhouse:
  endpoint: https://clickhouse.internal:8443
  user: '${CLICKHOUSE_USER}'          # secrets résolus au déploiement
  password: '${CLICKHOUSE_PASSWORD}'
  text_fields: [message, error.message]
  index_mapping:
    'logs-*': logs.events             # index Elasticsearch → table ClickHouse
  field_mapping:
    '@timestamp': timestamp
  columns:                            # types des colonnes : facultatif, mais nécessaire à une traduction fidèle
    env: LowCardinality(Nullable(String))
    tags: Array(String)
    latency_ms: UInt32
kafka:
  bootstrap_servers: kafka-1:9092,kafka-2:9092
  consumer_group: vector-logs
vector:
  acknowledgements: true              # offsets validés après écriture seulement
  shadow_mode: false
  ecs_compatibility: v8               # comme Logstash 8+ ; disabled pour les pipelines d’avant ECS
```

### Le schéma de vos colonnes

Elasticsearch et ClickHouse ne répondent pas pareil dès qu’un champ est facultatif, multivalué ou entier. `columns` indique à Passerelle le type de chaque colonne, et la traduction s’adapte :

| Colonne | Ce que Passerelle écrit |
|---|---|
| `Nullable` | Un `must_not` garde les lignes `NULL`, comme Elasticsearch garde les documents sans le champ : `(env != 'staging' OR env IS NULL)`. Un regroupement les écarte. |
| `Array` | Un champ multivalué : `has(tags, 'a')` pour un `term`, `arrayJoin(tags)` pour un regroupement, `notEmpty(tags)` pour `exists`. |
| Entier | La division de deux entiers d’un script Painless devient `intDiv()`, entière comme en Java. |
| Date | Une borne numérique est lue comme un instant en epoch millis. |

Une requête suffit à produire ce bloc :

```sql
SELECT concat('    ', name, ': ', type)
FROM system.columns
WHERE database = 'logs' AND table = 'events'
FORMAT TSVRaw
```

Sans `columns`, Passerelle suppose que chaque colonne peut être `NULL` : le SQL est juste dans les deux cas, un peu plus long. Une remarque « à vérifier » reste là où le type change le résultat (présence d’un champ, champs multivalués). Dans la page, « Ajouter le mapping » lit la réponse de `GET mon-index/_mapping` et règle le tout.

Une adresse IP rangée dans une colonne `String` se déclare dans `ip_fields: [client_ip]` d’un profil de table (`clickhouse.tables`), ou vient du mapping : `10.0.0.0/8` est alors lu comme un réseau, et les tris suivent l’ordre des adresses. Un champ `version` se déclare de même dans `version_fields` : `1.10.0` se range après `1.9.0`.

Si vos colonnes de texte ne sont pas `Nullable` et qu’une chaîne vide y représente un champ absent, ajoutez `empty_as_missing: true` : `exists` devient `colonne != ''`, et les regroupements ignorent les chaînes vides.

### Recherche plein texte : lisible ou stricte

L’analyseur standard d’Elasticsearch ne découpe pas un texte comme `hasToken()` : pour lui, `user_id`, `10.0.0.1`, `index.html` et `don't` sont chacun un seul mot. Passerelle découpe le texte cherché comme Elasticsearch, puis cherche chaque mot.

| `text_match` | Ce que Passerelle écrit | Équivalence |
|---|---|---|
| `tokens` (par défaut) | `hasToken(lowerUTF8(message), 'timeout')` pour un mot simple ; les fragments d’un mot composé doivent en plus se suivre | Un mot simple trouve aussi ses occurrences collées par `_`, `.` ou une apostrophe : `user` trouve `user_id` |
| `strict` | La même recherche, suivie d’une expression régulière qui vérifie que le mot apparaît entier | Identique à Elasticsearch sur tous les cas du banc de tests |

La casse est ignorée comme le fait Elasticsearch, lettres accentuées comprises : `échec` trouve `Échec`. C’est le rôle de `lowerUTF8()`, là où `hasTokenCaseInsensitive()` ne connaît que l’ASCII.

Dans les deux modes, `hasToken` reste en tête de condition : c’est lui qu’un index `text` exploite, pourvu qu’il soit construit sur la même expression. Passerelle en donne le DDL avec chaque requête concernée :

```sql
ALTER TABLE logs.events
    ADD INDEX idx_message_text lowerUTF8(message) TYPE text(tokenizer = splitByNonAlpha);
ALTER TABLE logs.events MATERIALIZE INDEX idx_message_text;
```

Sans l’index, le SQL donne le même résultat en lisant toute la colonne. Une phrase (`match_phrase`) est cherchée mots à la suite, quels que soient les séparateurs : `connection reset` trouve `connection-reset`.

### Listes noires et listes blanches

Un `terms`, une série de `should` sur le même champ (le filtre « est l’un de » de Kibana) ou des `OR` dans une `query_string` sont réunis en un seul `IN`.

Au-delà de 256 Kio, ClickHouse refuse une requête : une liste de quelques dizaines de milliers de valeurs suffit. Fixez un seuil, et les listes plus longues quittent le SQL pour une table :

```yaml
clickhouse:
  lists:
    threshold: 200                    # au-delà de 200 valeurs, la liste devient une table nommée
    names:
      c70cbd66b3c3: robots_connus     # facultatif : un nom lisible pour une empreinte
```

```sql
WHERE host NOT IN (SELECT value FROM logs.passerelle_lists WHERE name = 'robots_connus')
```

Le nom par défaut est l’empreinte du contenu de la liste : la même liste dans trois cents tableaux de bord ne donne qu’une entrée. Passerelle fournit le `CREATE TABLE` et les `INSERT`, dans le champ `lists` de l’API et dans un fichier `.lists.sql` à côté de chaque requête traduite par la CLI.

## Tableaux de bord Kibana

Un export Kibana déposé s’ouvre sur son **rendu** : la disposition de Kibana, un graphique par panneau, tracé d’après le SQL traduit. Le titre d’un panneau ouvre sa requête. Sans connexion, les données sont fictives, et la page le dit ; pour voir les vôtres, avant et après :

```bash
passerelle verify dashboards export.ndjson --config passerelle.yaml --last 24h --out rapport/
```

Chaque panneau est rejoué sur Elasticsearch et sur ClickHouse, filtres du tableau de bord compris, en lecture seule, et reçoit un état : identique, écart, non concluant. Le rapport HTML les montre côte à côte ; son JSON s’ouvre dans la page (« Vos données »). `--no-es` dessine les tableaux sur ClickHouse seul. Ces fichiers portent vos données : ils ne sont lisibles que par vous.

| Panneau Kibana | Ce qui est traduit | Ce qui ne l’est pas |
|---|---|---|
| Lens, Visualize, TSVB, Discover | Les requêtes, y compris le groupe « Autre », les formules, les décalages dans le temps et les valeurs de référence | |
| ES\|QL | La requête, filtres et variables du tableau compris ([détails](#esql)) | `CATEGORIZE` et `USER_AGENT` sont approchés |
| Carte | Une requête par couche : grilles, points, trajets, choroplèthes. Le rendu les dessine sur les contours des pays | Le cadrage : Kibana affine la grille au zoom, la requête porte sur le monde entier |
| Vega | Une requête par source de données, montrée en tableau | Le dessin : la spécification se garde telle quelle dans un outil qui lit Vega |
| Contrôles (listes, plages) | La requête qui remplit la liste | |
| Machine learning | La lecture des résultats, si vous copiez `.ml-anomalies-*` | Le calcul des anomalies |

Le rendu reprend ce qui se lit d’un coup d’œil dans un panneau Lens : lignes de référence, couleurs selon la valeur, jauges, tuiles, bornes de l’axe, tri des tableaux. Les teintes par défaut, elles, sont les siennes, choisies pour rester distinctes en cas de daltonisme. Les annotations ne sont pas dessinées.

Seize tableaux prêts à l’emploi pour superviser des machines physiques et des VM sont dans [`examples/supervision`](../examples/supervision/README.md).

Un panneau qui en cite un autre absent du fichier est dit « absent de l’export » : exportez les objets avec leurs objets liés.

### ES|QL

Les panneaux ES|QL deviennent du SQL ClickHouse, commande par commande : `FROM`, `TS`, `ROW`, `WHERE`, `EVAL`, `STATS`, `INLINE STATS`, `SORT`, `LIMIT … BY`, `KEEP`, `DROP`, `RENAME`, `DISSECT`, `GROK`, `MV_EXPAND`, `LOOKUP JOIN`, `FORK`, `USER_AGENT`. `ENRICH`, `CHANGE_POINT`, `SAMPLE` et `COMPLETION` n’ont pas de traduction : la requête est dite « à reprendre ». Les variables du tableau (`?nom`) deviennent des paramètres.

`TS` calcule ses taux série par série. ClickHouse ne sait pas quelles colonnes identifient une série : le mapping le dit, ou le profil de la table.

```yaml
clickhouse:
  tables:
    metrics.points:
      dimensions: [host.name, service.name]
```

Dans ces cas, ClickHouse rend une autre valeur qu’Elasticsearch **sans que la requête soit signalée**. Ils sont rares, et `tests/esql/admis.txt` les liste avec leur raison :

- **Somme ou calcul au-delà d’un entier de 64 bits** : Elasticsearch rend `null`, ClickHouse repart de l’autre bout. Les moyennes n’ont pas ce défaut, ni la somme d’un champ dont le nom dit une durée (`event.duration`) : une telle somme l’atteint après 292 ans cumulés, en nanosecondes. Pour un autre champ aux valeurs énormes, sommez `toFloat64(colonne)`.
- **Dates hors limites** : avant 1970 pour un champ `date_nanos`, avant 1900 ou après 2299 pour les autres.
- **Liste rangée dans un champ `flattened`** : dans une `Map(String, String)`, elle est un seul texte.
- **`REVERSE` sur un émoji composé, texte en base64 ou en URL mal encodé.**

### Positions

Un `geo_point` devient une colonne `Point`, longitude d’abord. Un document sans position y vaut `(0, 0)`, valeur par défaut du type : les regroupements par tuile et les centres l’écartent, comme Elasticsearch écarte un champ absent.

## Requêtes d’alertes et de tableaux de bord

Les valeurs remplies à l’exécution deviennent des paramètres ClickHouse. Une condition de Watcher :

```json
{ "range": { "@timestamp": { "gte": "{{ctx.trigger.scheduled_time}}||-5m" } } }
```

devient :

```sql
WHERE timestamp >= parseDateTime64BestEffort({scheduled_time:String}, 3, 'UTC') - INTERVAL 5 MINUTE
```

Sont reconnus les modèles de Watcher et des alertes Kibana (`{{…}}`) et les variables de Grafana (`$__timeFrom`, `${service}`, `[[service]]`, `$service`). La valeur se passe à l’exécution : `param_scheduled_time=…` en HTTP, `--param_scheduled_time=…` avec clickhouse-client. Un modèle placé là où ClickHouse exige une valeur fixe, comme une recherche plein texte, rend la requête « à reprendre ».

## Watches Elasticsearch

`passerelle watcher` lit des watches entières : un export `GET _watcher/_query/watches`, des `PUT _watcher/watch/<id>` copiés de la console, ou directement le cluster avec `passerelle watcher pull`. Pour chaque watch, la recherche est traduite en SQL et la condition devient une colonne `declenchee` calculée sur son résultat :

```json
"condition": { "array_compare": { "ctx.payload.aggregations.services.buckets": { "path": "latence.value", "gte": { "value": 500000000 } } } }
```

```sql
SELECT
    countIf(ifNull(latence >= 500000000, 0)) > 0 AS declenchee,
    countIf(ifNull(latence >= 500000000, 0)) AS groupes_au_seuil,
    count() AS groupes
FROM ( /* la recherche traduite, regroupée par service */ )
```

La décision suit les règles de Watcher, lues dans son code : dans une watch, `hits.total` est un entier plafonné à 10 000, et `hits.total.value` y est vide, si bien qu’une condition écrite ainsi ne se déclenche jamais (signalé) ; une valeur absente ne satisfait que `not_eq` ; un seuil entre guillemets se compare en texte ; `all` est vrai sur une liste vide. Sont lus `compare`, `array_compare`, `always`, `never`, les scripts Painless courants (comparaison d’une valeur, taille d’une liste, boucle sur des groupes) et les seuils créés par l’interface Watcher de Kibana. Les valeurs connues dans la watch (`{{ctx.metadata.…}}`, paramètres d’un modèle de recherche) sont remplacées avant la traduction.

La planification est traduite en clair et en cron à 5 champs (`interval`, `hourly`, `daily`, `weekly`, `monthly`, `yearly`, cron Quartz). Les actions (e-mail, Slack, webhook, PagerDuty, Jira, index, journal) sont listées avec ce qu’elles lisent du résultat : elles se recréent dans l’outil d’alerte cible. Une entrée `http`, un modèle de recherche stocké ou un script hors des formes reconnues rendent la watch « à reprendre » ; les alertes de Stack Monitoring sont « sans objet ». Un banc joue chaque watch de test sur Elasticsearch 7.17, 8.19 et 9.5 (`_execute`) et sur ClickHouse, et compare les deux décisions.

## Logstash vers Vector

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/pipelines-dark.png">
  <img src="assets/pipelines-light.png" width="100%" alt="Section Ingestion, outil Logstash : un pipeline de routage multi-topics et sa topologie Vector, avec les étapes VRL, l’aiguillage et trois destinations Kafka">
</picture>

- **Chaque filtre devient une étape VRL nommée** : grok, dissect, date, mutate, json, kv, geoip, translate, fingerprint, et seize autres. Le code est typé selon les règles du compilateur VRL : aucune erreur ignorée en silence.
- **Les sorties conditionnelles deviennent un aiguillage** `route`, avec une destination par branche.
- **Kafka reste au cœur du flux** : mêmes topics, groupe de consommateurs, SASL et TLS. Les identifiants sont référencés par des variables d’environnement plutôt qu’écrits en clair ; depuis la 0.57, Vector ne les remplace qu’avec l’option `--dangerously-allow-env-var-interpolation`, que rappelle l’en-tête du fichier généré.
- **Elasticsearch en sortie, configuration comprise** : identifiants lus dans des variables d’environnement, TLS, data streams, identifiant de document et pipeline d’ingestion. Ce qui n’a pas d’équivalent dans Vector (mise à jour de documents, modèles d’index, ILM) est signalé.
- **Rien ne change pour les consommateurs** : `@timestamp`, `@version` et le format de date de Logstash sont reproduits.
- **Logstash 8 et ECS** : avec `vector.ecs_compatibility: v8` (par défaut, comme Logstash 8 et suivants), la traduction reproduit `[event][original]`, les noms ECS des motifs grok composites (Apache, syslog) et les cibles ECS de `fingerprint` et `translate`. `disabled` garde les conventions d’avant ; un réglage `ecs_compatibility` du pipeline l’emporte.
- **Bascule sans risque** : en mode shadow, Vector lit avec son propre groupe et écrit dans des topics `-shadow`, à côté de Logstash, le temps de comparer.

<details>
<summary><b>Voir un pipeline traduit</b></summary>

<br>

```ruby
filter {
  grok {
    match => { "message" => "%{IP:ip} %{WORD:verbe} %{NUMBER:statut:int}" }
  }
  if [statut] >= 500 {
    mutate { add_tag => ["erreur"] }
  }
}
```

devient (extrait de la configuration générée) :

```yaml
transforms:
  grok:
    type: remap
    inputs: [kafka_in_init]
    source: |
      # grok
      parsed, err = parse_grok(.message, s'%{IP:ip} %{WORD:verbe} %{NUMBER:statut}')
      if err == null {
        . = merge(object!(.), parsed)
        .statut = to_int(.statut) ?? .statut
      } else {
        .tags = compact(flatten([.tags, "_grokparsefailure"]))
      }
  condition_2:
    type: remap
    inputs: [grok]
    source: |
      if (to_float(.statut) ?? 0.0) >= 500 {
        # mutate
        .tags = compact(flatten([.tags, "erreur"]))
      }
```

</details>

## Kibana, Grafana, schéma, ingestion

Passerelle lit aussi ce qui entoure les requêtes, avec les mêmes verdicts.

- **Inventaire Kibana** (`passerelle kibana export.ndjson`) : le catalogue des objets sauvegardés (index patterns, recherches, visualisations, Lens, cartes, tableaux de bord, alertes, règles de sécurité, connecteurs, canvas, graphes), objet par objet, en Markdown, HTML, CSV ou JSON. Les requêtes KQL, Lucene et DSL qu’ils portent sont traduites en SQL.
- **Tableaux de bord Grafana** (`passerelle grafana tableau.json`) : les panneaux dont la source est Elasticsearch deviennent des requêtes ClickHouse, avec un rapport par panneau.
- **Watches Elasticsearch** (`passerelle watcher watches.json`, ou `passerelle watcher pull` sur le cluster) : requête et condition en SQL, planification en cron, actions à recréer, verdict par watch ([détails](#watches-elasticsearch)).
- **Schéma** (`passerelle schema ddl mapping.json`) : le `CREATE TABLE` ClickHouse déduit d’un mapping Elasticsearch, y compris les préréglages OpenTelemetry `otel` (attributs en `Map`) et `otel-json` (colonnes `JSON` typées). Avec `--queries`, la clé de tri suit vos requêtes ([détails](#choisir-la-clé-de-tri)). `passerelle schema pull` lit les tables déjà créées pour que les traductions s’y adaptent.
- **Pipelines d’ingestion Elasticsearch** (`passerelle ingest pipeline.yml`) : chaque processeur devient une étape VRL pour Vector (`append`, `convert`, `date`, `dissect`, `dot_expander`, `foreach`, `geoip`, `grok`, `gsub`, `json`, `kv`, `pipeline`, `rename`, `script` Painless, `set`, `user_agent`, et une vingtaine d’autres). Vector refuse toute la configuration si un seul VRL ne compile pas : la CI compile donc les traductions avec `vector validate`.
- **Sortie ClickHouse** : avec `vector.elasticsearch_output: clickhouse`, la sortie `elasticsearch` d’un pipeline Logstash devient un puits ClickHouse. Il écrit avec son propre compte, `clickhouse.sink_user` ([compte de la sortie Vector](INSTALL.md)).
- **Plusieurs pipelines** : `passerelle ls2vector pipelines.yml` relie les pipelines qui s’appellent entre eux.
- **Analyseurs personnalisés** (`passerelle schema analyzers mapping.json`) : un analyseur Elasticsearch devient une colonne de mots calculée et un index plein texte ClickHouse, avec l’aperçu des mots produits. [Ce qui est repris, et les écarts](ANALYSEURS.md).

Tout cela est aussi dans l’interface (sections « Ingestion », où un sélecteur passe des pipelines Elasticsearch à ceux de Logstash, « Autres », et « Kibana » qui montre, panneau par panneau, les requêtes SQL d’un tableau de bord déposé), dans l’API (`/v1/schema/ddl` et `/v1/schema/analyzers` pour le schéma, `/v1/translate/watcher` pour les watches) et en ligne de commande.

## Prouver l’équivalence sur vos données

Le banc différentiel de Passerelle prouve la traduction sur un jeu de données de test. `passerelle verify` rejoue la même preuve sur **vos** données : chaque requête est jouée sur votre Elasticsearch, sa traduction sur votre ClickHouse, sur une fenêtre de temps close, et les deux résultats sont comparés ligne à ligne (clés, comptes, mesures, ordre).

```bash
# Un rapport daté, une ligne par requête (Markdown, HTML, CSV et JSON dans rapport/)
passerelle verify queries requetes/ --index 'logs-*' --out rapport/

# Les pipelines : un échantillon du topic Kafka d’entrée, rejoué dans votre Logstash et dans le Vector traduit
passerelle verify pipelines pipelines/web.conf --sample echantillon.ndjson \
  --logstash-bin /usr/share/logstash/bin/logstash --out rapport/
```

Chaque requête ou pipeline reçoit un état : **identique**, **différent** (avec l’écart et les deux valeurs), **non concluant** (pas de quoi conclure), **non comparé** (traduction à reprendre, point-in-time, pipeline relié à d’autres) ou **en erreur**. Rien n’est jamais « identique » sans preuve : deux résultats vides, une réponse partielle d’Elasticsearch ou un échantillon qui ne produit aucun événement sont signalés comme tels. Pour un rapport qui quitte l’organisation, `--no-values` retire toute valeur des données (clés de groupe, identifiants, champs, nom du cluster) et ne garde que des comptes. Il garde les titres et les noms de fichiers ; le [rapport sans données](#envoyer-un-rapport-sans-données) les retire aussi.

Les deux moteurs ne sont lus qu’en lecture seule : Elasticsearch ne reçoit que `GET /`, `POST /<index>/_search` et `POST /_query` (ES|QL), ClickHouse que des `SELECT` sous `readonly = 1`. Les comptes conseillés sont décrits dans le [guide d’installation](INSTALL.md#équivalence-sur-vos-données).

### Vitesse

Le rapport donne, pour chaque requête ou panneau, le temps annoncé par chaque moteur et les lignes que ClickHouse a lues. Il cite celles qui sont nettement plus lentes après la migration : deux fois plus, et au moins 100 ms de plus. C’est une seule exécution, l’un après l’autre : un ordre de grandeur, que les caches font varier.

### Choisir la clé de tri

ClickHouse range une table dans l’ordre de sa clé (`ORDER BY`) et n’en lit que les blocs utiles. Une clé qui sert une requête en dessert une autre : avec `(service, date)`, un service se lit vite, mais « les 100 derniers logs » lisent toute la période. Changer de clé oblige à recopier la table, donc mieux vaut choisir avant de la remplir.

```bash
# Avant : la table est créée avec la clé qui convient à ces requêtes et à ces tableaux de bord
passerelle schema ddl mapping.json --queries requetes/ --queries export.ndjson

# Après : verify compare la clé en place aux autres, d’après le nombre de valeurs de chaque colonne
passerelle verify dashboards export.ndjson --last 24h --out rapport/
```

Le conseil porte sur l’ensemble des requêtes, chacune comptée une fois. C’est une estimation : la CI vérifie sur un vrai ClickHouse que la clé conseillée lit à peu près aussi peu de lignes que la meilleure des six essayées, sur des données fabriquées. `verify` ne propose d’en changer que si l’ensemble lirait au moins deux fois moins.

### Envoyer un rapport sans données

Une traduction vous semble fausse, et vous ne pouvez pas montrer vos données ? `verify` écrit aussi `a-partager-….json`, et `passerelle kibana export.ndjson --out inventaire/` écrit `a-partager.json`, sans aucun moteur. La page le propose dans « Kibana », vue d’ensemble, onglet « Synthèse ».

| Ce qu’il garde | Ce qu’il retire |
|---|---|
| La forme de chaque requête, et ses options (tailles, intervalles, fuseaux) | Les noms de champs, d’index, de tables et d’agrégations : `service.name` devient `c1.c2` (`@timestamp` reste) |
| Le type des colonnes que les requêtes lisent | Les valeurs : un mot devient `v1`, un nombre son rang, une date un jour de janvier 2020 |
| Verdicts, remarques, écarts en pourcentage, durées, et des comptes : documents trouvés, lignes lues | Les titres, noms de fichiers, adresses de serveurs, et le texte des erreurs (leur code reste) |

Tout est masqué sauf ce qui figure dans un vocabulaire public (mots du DSL, d’ES\|QL, de Painless), et une dernière lecture retire ce qui aurait échappé. La requête masquée se traduit comme l’originale : c’est ce qui permet de la corriger. Relisez le fichier avant de l’envoyer, c’est du texte ; joignez-le ensuite à une [issue](https://github.com/OlivMartins/passerelle/issues).

Les pipelines Logstash n’y sont pas : leurs motifs `grok` et leurs scripts en disent trop.

## Aide aux cas à reprendre

Quand un filtre `ruby` de Logstash ou un script Painless n’a pas d’équivalent connu, la traduction laisse un commentaire et le code d’origine. `passerelle assist` prépare une **proposition** pour chacun de ces cas, la fait compiler par Vector, puis la **rejoue avec le banc** de `passerelle verify` : l’échantillon passe par votre moteur d’origine et par Vector avec la proposition, et les événements sont comparés champ par champ.

```bash
# Filtres ruby : des règles couvrent un sous-ensemble de Ruby (event.get, set, remove, tag, cancel, conditions, texte, nombres, boucles)
passerelle assist ruby pipelines/web.conf --sample echantillon.ndjson \
  --logstash-bin /usr/share/logstash/bin/logstash --out aide/

# Scripts Painless : un modèle qui tourne sur ce poste, en option, et les documents que votre Elasticsearch produit
passerelle assist painless ingest/ --local-model --model-name qwen2.5-coder:14b \
  --sample documents.ndjson --reference attendus.ndjson --out aide/
```

Une proposition n’est jamais une traduction : elle va dans un fichier à part (`aide/web.propositions.yaml`), chaque bloc marqué « PROPOSITION À VÉRIFIER » avec son origine, le code d’origine en commentaire. Le rapport donne un état par pipeline : **confirmée sur l’échantillon** (identique à la référence, ce qui ne dit rien des événements que l’échantillon ne contient pas), **différente** (avec l’écart), **non concluante**, **non rejouée** (compilée seulement, faute d’échantillon ou de référence), **sans proposition** ou **en erreur**. Un pipeline dont un cas n’a pas de proposition n’est jamais déclaré confirmé.

Le modèle est **en option et reste sur le poste** : sans `--local-model`, aucune connexion n’est ouverte, même si une adresse est configurée. Avec, seule la boucle locale est admise (`127.0.0.1`, `::1`, `localhost`), refusée avant toute connexion sinon. Il reçoit le code du cas et la raison donnée par le traducteur, jamais un événement de l’échantillon ni la configuration ; une proposition qui lit l’environnement ou appelle le réseau (`get_env_var`, `http_request`…) est écartée. Le rejeu de Vector n’a ni source Kafka ni sortie réseau : des fichiers. Détails et limites dans le [guide d’installation](INSTALL.md#aide-aux-cas-à-reprendre).
