<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/banner-en-dark.png">
    <img src="docs/assets/banner-en-light.png" width="100%" alt="Passerelle: your Elasticsearch queries as ClickHouse SQL, your Logstash pipelines as Vector">
  </picture>
</p>

<p align="center">
  <b>Drop in an Elasticsearch query or a Logstash pipeline.<br>
  Passerelle writes the ClickHouse SQL or the Vector configuration, and shows you exactly what to check.</b>
</p>

<p align="center">
  <a href="https://github.com/OlivMartins/passerelle/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/OlivMartins/passerelle/ci.yml?branch=main&style=flat-square&label=tests&labelColor=1B2A33" alt="Tests"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache%202.0-1E7A68?style=flat-square&labelColor=1B2A33" alt="Apache 2.0 license"></a>
  <img src="https://img.shields.io/badge/tested%20with-ClickHouse%2026.9-53636B?style=flat-square&labelColor=1B2A33" alt="Tested with ClickHouse 26.9">
  <img src="https://img.shields.io/badge/tested%20with-Vector%200.59-53636B?style=flat-square&labelColor=1B2A33" alt="Tested with Vector 0.59">
</p>

<p align="center">
  <a href="https://olivmartins.github.io/passerelle/?lang=en"><b>Try it online</b></a>
  &nbsp;&nbsp;|&nbsp;&nbsp;
  <a href="#getting-started"><b>Install</b></a>
  &nbsp;&nbsp;|&nbsp;&nbsp;
  <a href="README.md"><b>Français</b></a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/demo-en-dark.gif">
  <img src="docs/assets/demo-en-light.gif" width="100%" alt="Demo: the files of a migration, dropped together, each get a verdict; a query becomes ClickHouse SQL, a Java log a VRL pipeline, a Logstash pipeline a Vector topology, and a Kibana export shows the SQL behind each panel">
</picture>

## Getting started

**Nothing to install.** Open [olivmartins.github.io/passerelle](https://olivmartins.github.io/passerelle/?lang=en) and drop in your files, or a whole folder. No file at hand? Click “See an example”. Everything is translated in your browser: your files are not sent anywhere.

The same page can be [downloaded](https://github.com/OlivMartins/passerelle/releases/latest/download/passerelle.html) and opened offline.

**On a Linux x86_64 server**, for the API, the command line and a shared interface:

```bash
curl -LO https://github.com/OlivMartins/passerelle/releases/download/v1.18.0/passerelle-1.18.0-linux-x86_64.tar.gz
tar xzf passerelle-1.18.0-linux-x86_64.tar.gz && cd passerelle-1.18.0-linux-x86_64
sudo ./install.sh --lang en
```

The service listens on `127.0.0.1:8080`. Its API token is in `/etc/passerelle/passerelle.env`. The [installation guide](docs/INSTALL.en.md) covers the rest.

**In a container**:

```bash
export PASSERELLE_TOKEN="$(openssl rand -hex 32)"
docker build -t passerelle .
docker run --rm -p 127.0.0.1:8080:8080 -e PASSERELLE_TOKEN -e PASSERELLE_LANG=en passerelle
```

**In your CI**, with exit code 2 when a file needs rework:

```bash
passerelle dsl2sql queries/ --config passerelle.yaml --out build/sql --fail-on todo
```

## An example

**What you drop in:**

```json
{
  "size": 0,
  "query": { "bool": {
    "filter": [{ "range": { "@timestamp": { "gte": "now-7d/d" } } }],
    "must_not": [{ "term": { "env": "staging" } }]
  } },
  "aggs": { "by_service": {
    "terms": { "field": "service", "size": 5 },
    "aggs": { "p95": { "percentiles": { "field": "latency_ms", "percents": [95] } } }
  } }
}
```

**What Passerelle writes:**

```sql
SELECT
    service AS by_service,
    count() AS doc_count,
    quantilesTDigest(0.95)(latency_ms) AS p95
FROM logs.events
WHERE timestamp >= toStartOfDay(now('UTC') - INTERVAL 7 DAY)
  AND (env != 'staging' OR env IS NULL)
  AND isNotNull(service)
GROUP BY by_service
ORDER BY doc_count DESC, by_service ASC
LIMIT 5;
```

## Features

| You have | Passerelle writes | Command |
|---|---|---|
| Elasticsearch queries, Painless scripts included | The ClickHouse SQL, an explanation and suggested indexes | `dsl2sql` |
| A Kibana export (Lens, ES\|QL, TSVB, maps, Vega) | The dashboards redrawn, the SQL of each panel, an inventory of the objects | `kibana` |
| A Grafana dashboard on Elasticsearch | The same dashboard on ClickHouse | `grafana` |
| Watcher alerts | The query and its condition in SQL, the schedule as cron, the actions to recreate | `watcher` |
| Logstash pipelines, Kafka included | A Vector configuration | `ls2vector` |
| Elasticsearch ingest pipelines | The VRL and the Vector configuration | `ingest` |
| A few log lines | A VRL pipeline with OpenTelemetry or ECS fields, and tests made from your lines | `log2vector` |
| An Elasticsearch mapping | The ClickHouse `CREATE TABLE`, analyzers included | `schema` |

In total: 28 query types, 52 aggregations, 25 Logstash filters and 35 ingest processors. The [coverage page](docs/COUVERTURE.en.md) lists them with their limits, and says which ones are compared with the original engine.

**A complete case**: [sixteen Kibana dashboards to monitor physical machines and VMs](examples/supervision/README.en.md), and the same ones on ClickHouse.

Around the translation:

- **A whole folder at once**: one verdict per file, what to fix first, and an archive with every result.
- **Tested on Elastic’s public dashboards**: their 16,049 panels are played on Elasticsearch and on ClickHouse, and compared, on every change. [The bench](tests/README.en.md#elastic-dashboards-npm-run-testtableaux)
- **Proof on your data**: `passerelle verify` replays your queries, dashboards and pipelines on both sides, read-only. It shows the differences and the time spent, and says whether the [sorting key](docs/GUIDE.en.md#choosing-the-sorting-key) fits.
- **A data-free report** to report a problem: the shape of the queries, without your names or values. [What it contains](docs/GUIDE.en.md#sending-a-data-free-report)
- **AI help**, optional: a language model suggests what the engine cannot translate. Passerelle checks the suggestion, and you accept it or not. [Guide](docs/AI-HELP.en.md)
- **A REST API and an MCP server**, with scoped tokens, an audit log, Prometheus metrics and OpenTelemetry traces.
- **English and French everywhere**: the page, the notes, the comments in the SQL, the reports, the command line, the API and the guides. The page has a button; the command line takes `--lang en`. The translation is the same in both ([details](docs/GUIDE.en.md#choosing-the-language)).

## Reading the verdict

| Verdict | What it means |
|---|---|
| **Ready** | Direct translation. Review it like any code. |
| **To review** | An approximation or a known difference: the note says which one. |
| **To rework** | Something has no equivalent. The SQL stops with a message instead of giving a wrong answer. |
| **Unrecognized** | Elasticsearch would refuse this input too. |

## Matching your tables

Give it the mapping of your index (“Add the mapping” in the page): the SQL gets shorter, and fewer queries stay “to review”. For the command line and the service, a single file, `passerelle.yaml`:

```yaml
clickhouse:
  index_mapping:
    'logs-*': logs.events        # Elasticsearch index → ClickHouse table
  field_mapping:
    '@timestamp': timestamp
  columns:                       # optional: column types
    env: LowCardinality(Nullable(String))
    tags: Array(String)
```

## Going further

| Guide | Content |
|---|---|
| [Translation guide](docs/GUIDE.en.md) | Each feature in detail, schema, full-text search, long lists, `verify` |
| [Installation and operations](docs/INSTALL.en.md) | Configuration, API, tokens, security, metrics, troubleshooting |
| [Log to Vector](docs/LOG-VERS-VECTOR.en.md) · [Analyzers](docs/ANALYSEURS.en.md) · [AI help](docs/AI-HELP.en.md) | One guide per topic |
| [Contributing](CONTRIBUTING.en.md) · [Test benches](tests/README.en.md) | Building from source, comparing with Elasticsearch and Logstash |
| [Changelog](CHANGELOG.en.md) · [Reporting a vulnerability](SECURITY.en.md) | What changes in each version, and private reporting |

## License

[Apache 2.0](LICENSE). Redistributions must keep the [NOTICE](NOTICE) file.

<p align="center">
  <sub>Elasticsearch, Kibana and Logstash are trademarks of Elasticsearch B.V. ClickHouse is a trademark of ClickHouse, Inc. Vector is an open source project maintained by Datadog.<br>Passerelle is an independent project, not affiliated with these vendors.</sub>
</p>
