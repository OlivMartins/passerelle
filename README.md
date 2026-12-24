<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner-dark.png">
    <img src="docs/assets/banner-light.png" width="100%" alt="Passerelle : vos requêtes Elasticsearch en SQL ClickHouse, vos pipelines Logstash en Vector">
  </picture>
</p>

<p align="center">
  <b>Déposez une requête Elasticsearch ou un pipeline Logstash.<br>
  Passerelle écrit le SQL ClickHouse ou la configuration Vector, l’explique en français et vous montre exactement où regarder.</b>
</p>

<p align="center">
  <a href="https://github.com/OlivMartins/passerelle/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/OlivMartins/passerelle/ci.yml?branch=main&style=flat-square&label=tests&labelColor=1B2A33" alt="Tests"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-Apache%202.0-1E7A68?style=flat-square&labelColor=1B2A33" alt="Licence Apache 2.0"></a>
  <img src="https://img.shields.io/badge/test%C3%A9%20avec-ClickHouse%2026.9-53636B?style=flat-square&labelColor=1B2A33" alt="Testé avec ClickHouse 26.9">
  <img src="https://img.shields.io/badge/test%C3%A9%20avec-Vector%200.59-53636B?style=flat-square&labelColor=1B2A33" alt="Testé avec Vector 0.59">
</p>

<p align="center">
  <a href="https://olivmartins.github.io/passerelle/"><b>Essayer en ligne</b></a>
  &nbsp;&nbsp;|&nbsp;&nbsp;
  <a href="#démarrer"><b>Installer</b></a>
  &nbsp;&nbsp;|&nbsp;&nbsp;
  <a href="README.en.md"><b>English</b></a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/demo-dark.gif">
  <img src="docs/assets/demo-light.gif" width="100%" alt="Démonstration : les fichiers d’une migration déposés d’un coup reçoivent chacun un verdict ; une requête devient du SQL ClickHouse, un journal Java un pipeline VRL, un pipeline Logstash une topologie Vector, et un export Kibana montre le SQL de chaque panneau">
</picture>

## Démarrer

**Sans rien installer.** Ouvrez [olivmartins.github.io/passerelle](https://olivmartins.github.io/passerelle/) et déposez vos fichiers, ou un dossier entier. Pas de fichier sous la main ? « Voir un exemple ». Tout est traduit dans votre navigateur : vos fichiers ne sont envoyés nulle part.

La même page se [télécharge](https://github.com/OlivMartins/passerelle/releases/latest/download/passerelle.html) et s’ouvre hors ligne.

**Sur un serveur Linux x86_64**, pour l’API, la ligne de commande et l’interface partagée :

```bash
curl -LO https://github.com/OlivMartins/passerelle/releases/download/v1.18.0/passerelle-1.18.0-linux-x86_64.tar.gz
tar xzf passerelle-1.18.0-linux-x86_64.tar.gz && cd passerelle-1.18.0-linux-x86_64
sudo ./install.sh
```

Le service écoute sur `127.0.0.1:8080`. Son jeton d’API est dans `/etc/passerelle/passerelle.env`. La suite est dans le [guide d’installation](docs/INSTALL.md).

**En conteneur** :

```bash
export PASSERELLE_TOKEN="$(openssl rand -hex 32)"
docker build -t passerelle .
docker run --rm -p 127.0.0.1:8080:8080 -e PASSERELLE_TOKEN passerelle
```

**Dans votre CI**, avec le code de sortie 2 si un fichier est à reprendre :

```bash
passerelle dsl2sql requetes/ --config passerelle.yaml --out build/sql --fail-on todo
```

## Un exemple

**Ce que vous déposez :**

```json
{
  "size": 0,
  "query": { "bool": {
    "filter": [{ "range": { "@timestamp": { "gte": "now-7d/d" } } }],
    "must_not": [{ "term": { "env": "staging" } }]
  } },
  "aggs": { "par_service": {
    "terms": { "field": "service", "size": 5 },
    "aggs": { "p95": { "percentiles": { "field": "latency_ms", "percents": [95] } } }
  } }
}
```

**Ce que Passerelle produit :**

```sql
SELECT
    service AS par_service,
    count() AS doc_count,
    quantilesTDigest(0.95)(latency_ms) AS p95
FROM logs.events
WHERE timestamp >= toStartOfDay(now('UTC') - INTERVAL 7 DAY)
  AND (env != 'staging' OR env IS NULL)
  AND isNotNull(service)
GROUP BY par_service
ORDER BY doc_count DESC, par_service ASC
LIMIT 5;
```

## Fonctionnalités

| Vous avez | Passerelle produit | Commande |
|---|---|---|
| Des requêtes Elasticsearch, scripts Painless compris | Le SQL ClickHouse, son explication et les index conseillés | `dsl2sql` |
| Un export Kibana (Lens, ES\|QL, TSVB, cartes, Vega) | Les tableaux de bord redessinés, le SQL de chaque panneau, l’inventaire des objets | `kibana` |
| Un tableau de bord Grafana branché sur Elasticsearch | Le même tableau, branché sur ClickHouse | `grafana` |
| Des alertes Watcher | La requête et sa condition en SQL, la planification en cron, les actions à recréer | `watcher` |
| Des pipelines Logstash, Kafka compris | Une configuration Vector | `ls2vector` |
| Des pipelines d’ingestion Elasticsearch | Le VRL et la configuration Vector | `ingest` |
| Quelques lignes de journal | Un pipeline VRL, champs OpenTelemetry ou ECS, et ses tests tirés de vos lignes | `log2vector` |
| Un mapping Elasticsearch | Le `CREATE TABLE` ClickHouse, analyseurs compris | `schema` |

Au total : 28 types de requêtes, 52 agrégations, 25 filtres Logstash et 35 processeurs d’ingestion. Le [détail et les limites](docs/COUVERTURE.md) disent aussi ce qui est comparé au moteur d’origine.

**Un cas complet** : [seize tableaux de bord Kibana pour superviser des machines physiques et des VM](examples/supervision/README.md), et les mêmes sur ClickHouse.

Et autour de la traduction :

- **Un dossier entier d’un coup** : un verdict par fichier, ce qu’il faut reprendre en premier, et une archive avec tous les résultats.
- **Éprouvé sur les tableaux publics d’Elastic** : leurs 16 049 panneaux sont joués sur Elasticsearch et sur ClickHouse, et comparés, à chaque changement. [Le banc](tests/README.md#tableaux-de-bord-delastic--npm-run-testtableaux)
- **La preuve sur vos données** : `passerelle verify` rejoue vos requêtes, tableaux de bord et pipelines des deux côtés, en lecture seule. Il montre les écarts et le temps passé, et dit si la [clé de tri](docs/GUIDE.md#choisir-la-clé-de-tri) convient.
- **Un rapport sans données** pour signaler un problème : la forme des requêtes, sans vos noms ni vos valeurs. [Ce qu’il contient](docs/GUIDE.md#envoyer-un-rapport-sans-données)
- **AI help**, en option : un modèle de langage propose ce que le moteur ne sait pas traduire. Passerelle contrôle la proposition, vous l’acceptez ou non. [Guide](docs/AI-HELP.md)
- **Une API REST et un serveur MCP**, avec jetons à portée, journal d’audit, métriques Prometheus et traces OpenTelemetry.
- **En français ou en anglais, partout** : la page, les remarques, les commentaires du SQL, les rapports, la ligne de commande, l’API et les guides. La page a un bouton, la ligne de commande `--lang en`. La traduction est la même ([détails](docs/GUIDE.md#choisir-la-langue)).

## Lire le verdict

| Verdict | Ce qu’il veut dire |
|---|---|
| **Prête** | Traduction directe, à relire comme tout code. |
| **À vérifier** | Une approximation ou un écart connu : la remarque dit lequel. |
| **À reprendre** | Un élément sans équivalent. Le SQL s’arrête avec un message au lieu de répondre faux. |
| **Non reconnue** | Elasticsearch refuserait aussi cette entrée. |

## Adapter à vos tables

Donnez le mapping de votre index (« Ajouter le mapping » dans la page) : le SQL devient plus court, et moins de requêtes restent « à vérifier ». Pour la ligne de commande et le service, un seul fichier, `passerelle.yaml` :

```yaml
clickhouse:
  index_mapping:
    'logs-*': logs.events        # index Elasticsearch → table ClickHouse
  field_mapping:
    '@timestamp': timestamp
  columns:                       # facultatif : types des colonnes
    env: LowCardinality(Nullable(String))
    tags: Array(String)
```

## Aller plus loin

| Guide | Contenu |
|---|---|
| [Guide de traduction](docs/GUIDE.md) | Chaque fonctionnalité en détail, le schéma, la recherche plein texte, les longues listes, `verify` |
| [Installation et exploitation](docs/INSTALL.md) | Configuration, API, jetons, sécurité, métriques, dépannage |
| [Log vers Vector](docs/LOG-VERS-VECTOR.md) · [Analyseurs](docs/ANALYSEURS.md) · [AI help](docs/AI-HELP.md) | Un guide par sujet |
| [Contribuer](CONTRIBUTING.md) · [Bancs de test](tests/README.md) | Construire depuis les sources, comparer à Elasticsearch et à Logstash |
| [Journal des versions](CHANGELOG.md) · [Signaler une faille](SECURITY.md) | Ce qui change à chaque version, et le signalement privé |

## Licence

[Apache 2.0](LICENSE). Une redistribution conserve le fichier [NOTICE](NOTICE).

<p align="center">
  <sub>Elasticsearch, Kibana et Logstash sont des marques d’Elasticsearch B.V. ClickHouse est une marque de ClickHouse, Inc. Vector est un projet open source maintenu par Datadog.<br>Passerelle est un projet indépendant, sans lien avec ces éditeurs.</sub>
</p>
