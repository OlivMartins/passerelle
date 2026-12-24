# Translation guide

What Passerelle does with each file, and the settings that change the result. To install the service, the API and run it in production: [INSTALL.en.md](INSTALL.en.md).

Contents: [The interface](#the-interface) · [Choosing the language](#choosing-the-language) · [Before and after](#before-and-after) · [Reading a translation](#reading-a-translation) · [Verdicts](#verdicts) · [Configuration](#configuration) · [Kibana dashboards](#kibana-dashboards) · [Alert and dashboard queries](#alert-and-dashboard-queries) · [Elasticsearch watches](#elasticsearch-watches) · [Logstash to Vector](#logstash-to-vector) · [Kibana, Grafana, schema, ingest](#kibana-grafana-schema-ingest) · [Proving equivalence on your data](#proving-equivalence-on-your-data) · [Help with the cases to rework](#help-with-the-cases-to-rework)

[Version française](GUIDE.md)

## The interface

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/accueil-en-dark.png">
  <img src="assets/accueil-en-light.png" width="100%" alt="Home page: the question “What do you want to migrate?”, a large drop area with “Choose files” and “Choose a folder”, then a search bar as a fallback; on the left, a narrow column of icons">
</picture>

The interface opens on one question: “What do you want to migrate?”. Drop your files, or choose them. Passerelle recognizes each one from its content, opens it in the right section and translates it. One more click copies or downloads the result: three clicks from the home page at most.

- **A whole folder, one result**: drop a migration in one go (queries, Kibana export, pipelines, logs, mappings). The Batch view gives one verdict per file, opens each file in its section, and gathers everything in an archive: one folder per section and a report.
- **Pasting is enough**: Ctrl+V anywhere on the page, outside a field, opens the recognized content in its section.
- **Or say it**: when you are not sure what to provide, a short bar (100 characters) suggests ready-made sentences (click the empty bar to see examples). Enter opens the matching section and tab, and says what you will need. With the service, AI help can be asked when no section stands out: only the sentence is sent, and the model can only answer with a section from the list.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/lot-en-dark.png">
  <img src="assets/lot-en-light.png" width="100%" alt="Batch view: a batch named “migration” with 7 files, one verdict per file (queries, nginx log, Logstash pipeline, Kibana export, mappings), an image skipped because it is binary, and the button “Download everything (.zip)”">
</picture>

**What goes in is limited.** Everything is translated in your browser: nothing is sent to a server or a model, and nothing is kept in the browser. The page only reads text (archives, images and executables are skipped), 200 files and 64 MiB at most, 32 MiB per file. In a folder, `.git`, `node_modules` and hidden files are ignored, and only known extensions are read. A `passerelle.yaml` found in a batch is never imported: the configuration is changed on its own page. File names are displayed as text, and cleaned before they go into the archive.

**A page kept simple.** One narrow column, one icon and one word per section: Home, Queries, Kibana, Logs, Ingest, Other (Grafana, Watcher, schema, analyzers), then Settings and Docs (API, IaC, architecture). The details of each section are in its tooltip, and each section opens on its title alone.

## Choosing the language

Passerelle speaks French and English everywhere: the page, the notes, the comments written in the SQL and the VRL, the reports, the command line and the API.

| Where | How |
|---|---|
| The page | The `FR` / `EN` button at the bottom of the left column. The first time, the page follows the language of your browser. Your choice is kept in the browser; `?lang=en` in the address sets it too. |
| The command line | `--lang en` on any command, or `PASSERELLE_LANG=en`. Otherwise the language of the system (`LC_ALL`, `LC_MESSAGES`, `LANG`), and French by default. |
| The API | `?lang=en` in the address, or the `Accept-Language` header. Otherwise the language of the service, set by `PASSERELLE_LANG`. |

**The translation itself does not change.** Both languages give the same verdicts, the same SQL and the same VRL. Only comments and messages differ. What a program reads keeps one form, some of it in French: the codes of the notes (`SCHEMA_MISSING`), the names of the report files, the columns of a watch (`declenchee`), the JSON fields and the states of AI help (`gardée`, `refusée`).

## Before and after

A typical dashboard query, with a Painless runtime field. The SQL below is the real output of Passerelle, untouched.

**What you drop in:**

```json
{
  "size": 0,
  "runtime_mappings": {
    "hour": { "type": "long", "script": "emit(doc['@timestamp'].value.getHour())" }
  },
  "query": { "bool": {
    "filter": [
      { "range": { "@timestamp": { "gte": "now-7d/d" } } },
      { "match": { "message": "timeout" } }
    ],
    "must_not": [ { "term": { "env.keyword": "staging" } } ]
  } },
  "aggs": {
    "by_hour": {
      "terms": { "field": "hour", "size": 24 },
      "aggs": { "p95": { "percentiles": { "field": "latency_ms", "percents": [95] } } }
    }
  }
}
```

**What Passerelle writes:**

```sql
WITH
    toHour(timestamp, 'UTC') AS hour
SELECT
    hour AS by_hour,
    count() AS doc_count,
    quantilesTDigest(0.95)(latency_ms) AS p95
FROM logs.events
WHERE timestamp >= toStartOfDay(now('UTC') - INTERVAL 7 DAY)
  AND hasToken(lowerUTF8(message), 'timeout')
  AND (env != 'staging' OR env IS NULL)
GROUP BY by_hour
ORDER BY doc_count DESC, by_hour ASC
LIMIT 24;
```

The Painless script becomes a `WITH` expression. The full-text `match` becomes a token search, which an index can speed up. The percentile keeps the t-digest algorithm of Elasticsearch, so the results are comparable.

`must_not` keeps the documents without `env`, as Elasticsearch does: hence `OR env IS NULL`. Without a schema, Passerelle assumes that a column can be `NULL`, and the result is right in both cases. Provide the mapping of the index (Schema section), and the SQL drops this wherever it can.

Dates are computed in UTC, as in Elasticsearch, whatever the time zone of the ClickHouse server: that is what the `'UTC'` in the SQL is for. If your server and your columns are already in UTC, declare `timezone: UTC` in the configuration and the SQL does without it.

Passerelle also points out that `hour` would be better as a materialized column and that `message` deserves a `text` index. The matching `ALTER TABLE` is ready to copy.

## Reading a translation

<table>
<tr>
<td width="50%" valign="top">

**To decide.** Each translation gives its verdict and the reason for it, and sums itself up in one plain sentence: period, filters, groupings, measures. A project manager knows in ten seconds what a query does and whether it is ready.

</td>
<td width="50%" valign="top">

**For experts.** The notes explain each choice and suggest the DDL that speeds things up: materialized columns, skip indexes, sort key, `LowCardinality`. The SQL uses what ClickHouse does best: `LIMIT n BY`, `WITH FILL`, `-If` combinators, window functions.

</td>
</tr>
<tr>
<td valign="top">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/lecture-en-dark.png">
  <img src="assets/lecture-en-light.png" width="100%" alt="Reading tab: verdict, plain summary and breakdown of the query">
</picture>

</td>
<td valign="top">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/remarques-en-dark.png">
  <img src="assets/remarques-en-light.png" width="100%" alt="Notes tab: points to review and optimization suggestions with the matching ClickHouse DDL">
</picture>

</td>
</tr>
</table>

## Verdicts

Each translation gets a verdict, shown before the percentage, in the interface, the API and the command line.

| Verdict | What it guarantees |
|---|---|
| **Ready** | A direct translation, to be read like any code. |
| **To review** | An approximation or a known difference, explained in the notes. |
| **To rework** | An element without an equivalent: the SQL stops on `throwIf` with an explicit message instead of giving a wrong answer. |
| **Unrecognized** | The input is not a query that Elasticsearch would accept. |

Passerelle reads the query as Elasticsearch reads it. An unknown key (`qeury`, `filtre` in a `bool`, two clauses in the same object) makes it refuse the query. An unknown parameter, or an option that changes the result without being translated (`knn`, `min_score`, `operator` of a `match_bool_prefix`), makes it “to rework”. Options with no effect on the result (`highlight`, `profile`, `boost`) are simply reported.

## Configuration

One file describes your target platform. The interface, the API and the command line read it the same way: it belongs in Git, next to the queries and pipelines it helps translate.

```yaml
clickhouse:
  endpoint: https://clickhouse.internal:8443
  user: '${CLICKHOUSE_USER}'          # secrets resolved at deployment
  password: '${CLICKHOUSE_PASSWORD}'
  text_fields: [message, error.message]
  index_mapping:
    'logs-*': logs.events             # Elasticsearch index → ClickHouse table
  field_mapping:
    '@timestamp': timestamp
  columns:                            # column types: optional, but needed for a faithful translation
    env: LowCardinality(Nullable(String))
    tags: Array(String)
    latency_ms: UInt32
kafka:
  bootstrap_servers: kafka-1:9092,kafka-2:9092
  consumer_group: vector-logs
vector:
  acknowledgements: true              # offsets committed only after the write
  shadow_mode: false
  ecs_compatibility: v8               # like Logstash 8+; disabled for pipelines written before ECS
```

### The schema of your columns

Elasticsearch and ClickHouse do not answer alike as soon as a field is optional, multivalued or an integer. `columns` tells Passerelle the type of each column, and the translation adapts:

| Column | What Passerelle writes |
|---|---|
| `Nullable` | A `must_not` keeps the `NULL` rows, as Elasticsearch keeps the documents without the field: `(env != 'staging' OR env IS NULL)`. A grouping leaves them out. |
| `Array` | A multivalued field: `has(tags, 'a')` for a `term`, `arrayJoin(tags)` for a grouping, `notEmpty(tags)` for `exists`. |
| Integer | Dividing two integers in a Painless script becomes `intDiv()`, an integer division as in Java. |
| Date | A numeric bound is read as an instant in epoch millis. |

One query produces this block:

```sql
SELECT concat('    ', name, ': ', type)
FROM system.columns
WHERE database = 'logs' AND table = 'events'
FORMAT TSVRaw
```

Without `columns`, Passerelle assumes that each column can be `NULL`: the SQL is right in both cases, and a little longer. A “to review” note remains where the type changes the result (presence of a field, multivalued fields). In the page, “Add the mapping” reads the answer of `GET my-index/_mapping` and settles everything.

An IP address stored in a `String` column is declared in `ip_fields: [client_ip]` of a table profile (`clickhouse.tables`), or comes from the mapping: `10.0.0.0/8` is then read as a network, and sorts follow the order of the addresses. A `version` field is declared the same way in `version_fields`: `1.10.0` sorts after `1.9.0`.

If your text columns are not `Nullable` and an empty string stands for a missing field in them, add `empty_as_missing: true`: `exists` becomes `column != ''`, and groupings ignore empty strings.

### Full-text search: readable or strict

The standard analyzer of Elasticsearch does not split a text like `hasToken()`: for it, `user_id`, `10.0.0.1`, `index.html` and `don't` are one word each. Passerelle splits the searched text as Elasticsearch does, then looks for each word.

| `text_match` | What Passerelle writes | Equivalence |
|---|---|---|
| `tokens` (default) | `hasToken(lowerUTF8(message), 'timeout')` for a simple word; the pieces of a compound word must also follow each other | A simple word also finds its occurrences joined by `_`, `.` or an apostrophe: `user` finds `user_id` |
| `strict` | The same search, followed by a regular expression that checks that the word appears whole | Identical to Elasticsearch on every case of the test bench |

Case is ignored as Elasticsearch does, accented letters included: `échec` finds `Échec`. That is what `lowerUTF8()` is for, where `hasTokenCaseInsensitive()` only knows ASCII.

In both modes, `hasToken` comes first in the condition: it is what a `text` index uses, provided the index is built on the same expression. Passerelle gives its DDL with each query concerned:

```sql
ALTER TABLE logs.events
    ADD INDEX idx_message_text lowerUTF8(message) TYPE text(tokenizer = splitByNonAlpha);
ALTER TABLE logs.events MATERIALIZE INDEX idx_message_text;
```

Without the index, the SQL gives the same result by reading the whole column. A phrase (`match_phrase`) is searched as consecutive words, whatever separates them: `connection reset` finds `connection-reset`.

### Deny lists and allow lists

A `terms`, a series of `should` on the same field (the “is one of” filter of Kibana) or several `OR` in a `query_string` are merged into a single `IN`.

Beyond 256 KiB, ClickHouse refuses a query: a list of a few tens of thousands of values is enough. Set a threshold, and longer lists leave the SQL for a table:

```yaml
clickhouse:
  lists:
    threshold: 200                    # beyond 200 values, the list becomes a named table
    names:
      c70cbd66b3c3: known_bots        # optional: a readable name for a fingerprint
```

```sql
WHERE host NOT IN (SELECT value FROM logs.passerelle_lists WHERE name = 'known_bots')
```

The default name is the fingerprint of the content of the list: the same list in three hundred dashboards gives a single entry. Passerelle provides the `CREATE TABLE` and the `INSERT`s, in the `lists` field of the API and in a `.lists.sql` file next to each query translated by the command line.

## Kibana dashboards

A dropped Kibana export opens on its **rendering**: the layout of Kibana, one chart per panel, drawn from the translated SQL. The title of a panel opens its query. Without a connection, the data is made up, and the page says so. To see yours, before and after:

```bash
passerelle verify dashboards export.ndjson --config passerelle.yaml --last 24h --out report/
```

Each panel is replayed on Elasticsearch and on ClickHouse, dashboard filters included, read-only, and gets a state: identical, different, inconclusive. The HTML report shows them side by side; its JSON opens in the page (“Your data”). `--no-es` draws the dashboards on ClickHouse alone. These files carry your data: only you can read them.

| Kibana panel | What is translated | What is not |
|---|---|---|
| Lens, Visualize, TSVB, Discover | The queries, including the “Other” group, formulas, time shifts and reference values | |
| ES\|QL | The query, with the filters and variables of the dashboard ([details](#esql)) | `CATEGORIZE` and `USER_AGENT` are approximate |
| Map | One query per layer: grids, points, tracks, choropleths. The rendering draws them over country outlines | The framing: Kibana refines the grid as you zoom, the query covers the whole world |
| Vega | One query per data source, shown as a table | The drawing: keep the specification as it is in a tool that reads Vega |
| Controls (lists, ranges) | The query that fills the list | |
| Machine learning | Reading the results, if you copy `.ml-anomalies-*` | Computing the anomalies |

The rendering keeps what a Lens panel shows at a glance: reference lines, colors by value, gauges, tiles, axis bounds, table sorting. Its default hues are its own, chosen to stay distinct for color-blind readers. Annotations are not drawn.

Sixteen ready-to-use dashboards to monitor physical machines and VMs are in [`examples/supervision`](../examples/supervision/README.en.md).

A panel that points to an object missing from the file is reported as “missing from the export”: export the objects with their related objects.

### ES|QL

ES|QL panels become ClickHouse SQL, command by command: `FROM`, `TS`, `ROW`, `WHERE`, `EVAL`, `STATS`, `INLINE STATS`, `SORT`, `LIMIT … BY`, `KEEP`, `DROP`, `RENAME`, `DISSECT`, `GROK`, `MV_EXPAND`, `LOOKUP JOIN`, `FORK`, `USER_AGENT`. `ENRICH`, `CHANGE_POINT`, `SAMPLE` and `COMPLETION` have no translation: the query is reported as “to redo”. The variables of the dashboard (`?name`) become parameters.

`TS` computes its rates series by series. ClickHouse does not know which columns identify a series: the mapping says so, or the table profile does.

```yaml
clickhouse:
  tables:
    metrics.points:
      dimensions: [host.name, service.name]
```

In these cases, ClickHouse returns a value other than Elasticsearch **without the query being flagged**. They are rare, and `tests/esql/admis.txt` lists them with their reason (in French):

- **Sum or computation beyond a 64-bit integer**: Elasticsearch returns `null`, ClickHouse wraps around. Averages do not have this flaw, nor does the sum of a field whose name says it is a duration (`event.duration`): such a sum gets there after 292 years in total, in nanoseconds. For another field with huge values, sum `toFloat64(column)`.
- **Dates out of range**: before 1970 for a `date_nanos` field, before 1900 or after 2299 for the others.
- **List stored in a `flattened` field**: in a `Map(String, String)`, it is a single text.
- **`REVERSE` on a composed emoji, badly encoded base64 or URL text.**

### Positions

A `geo_point` becomes a `Point` column, longitude first. A document without a position holds `(0, 0)` there, the default value of the type: tile grids and centroids leave it out, just as Elasticsearch leaves out a missing field.

## Alert and dashboard queries

The values filled in at run time become ClickHouse parameters. A Watcher condition:

```json
{ "range": { "@timestamp": { "gte": "{{ctx.trigger.scheduled_time}}||-5m" } } }
```

becomes:

```sql
WHERE timestamp >= parseDateTime64BestEffort({scheduled_time:String}, 3, 'UTC') - INTERVAL 5 MINUTE
```

Passerelle recognizes the templates of Watcher and of Kibana alerts (`{{…}}`) and the variables of Grafana (`$__timeFrom`, `${service}`, `[[service]]`, `$service`). The value is given at run time: `param_scheduled_time=…` over HTTP, `--param_scheduled_time=…` with clickhouse-client. A template placed where ClickHouse needs a fixed value, such as a full-text search, makes the query “to rework”.

## Elasticsearch watches

`passerelle watcher` reads whole watches: an export of `GET _watcher/_query/watches`, some `PUT _watcher/watch/<id>` copied from the console, or the cluster itself with `passerelle watcher pull`. For each watch, the search is translated into SQL and the condition becomes a column `declenchee` (“triggered”) computed on its result:

```json
"condition": { "array_compare": { "ctx.payload.aggregations.services.buckets": { "path": "latency.value", "gte": { "value": 500000000 } } } }
```

```sql
SELECT
    countIf(ifNull(latency >= 500000000, 0)) > 0 AS declenchee,
    countIf(ifNull(latency >= 500000000, 0)) AS groupes_au_seuil,
    count() AS groupes
FROM ( /* the translated search, grouped by service */ )
```

The decision follows the rules of Watcher, read in its code. In a watch, `hits.total` is an integer capped at 10,000 and `hits.total.value` is empty, so a condition written that way never triggers (reported). A missing value only satisfies `not_eq`. A threshold in quotes is compared as text. `all` is true on an empty list. Passerelle reads `compare`, `array_compare`, `always`, `never`, the usual Painless scripts (comparing a value, the size of a list, a loop over groups) and the thresholds created by the Watcher interface of Kibana. The values known in the watch (`{{ctx.metadata.…}}`, parameters of a search template) are replaced before the translation.

The schedule is translated into plain words and into a 5-field cron (`interval`, `hourly`, `daily`, `weekly`, `monthly`, `yearly`, Quartz cron). Actions (email, Slack, webhook, PagerDuty, Jira, index, logging) are listed with what they read from the result: they have to be recreated in the target alerting tool. An `http` input, a stored search template or a script outside the recognized forms make the watch “to rework”; Stack Monitoring alerts are “not applicable”. A bench plays each test watch on Elasticsearch 7.17, 8.19 and 9.5 (`_execute`) and on ClickHouse, and compares the two decisions.

## Logstash to Vector

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/pipelines-en-dark.png">
  <img src="assets/pipelines-en-light.png" width="100%" alt="Ingest section, Logstash tool: a multi-topic routing pipeline and its Vector topology, with the VRL steps, the routing and three Kafka destinations">
</picture>

- **Each filter becomes a named VRL step**: grok, dissect, date, mutate, json, kv, geoip, translate, fingerprint and sixteen others. The code is typed by the rules of the VRL compiler: no error is silently ignored.
- **Conditional outputs become a `route`**, with one destination per branch.
- **Kafka stays at the heart of the flow**: same topics, consumer group, SASL and TLS. Credentials are referenced through environment variables rather than written in clear text; since 0.57, Vector only replaces them with the option `--dangerously-allow-env-var-interpolation`, which the header of the generated file recalls.
- **Elasticsearch as an output, configuration included**: credentials read from environment variables, TLS, data streams, document id and ingest pipeline. What has no equivalent in Vector (document updates, index templates, ILM) is reported.
- **Nothing changes for the consumers**: `@timestamp`, `@version` and the date format of Logstash are reproduced.
- **Logstash 8 and ECS**: with `vector.ecs_compatibility: v8` (the default, as in Logstash 8 and later), the translation reproduces `[event][original]`, the ECS names of composite grok patterns (Apache, syslog) and the ECS targets of `fingerprint` and `translate`. `disabled` keeps the earlier conventions; an `ecs_compatibility` setting in the pipeline wins.
- **A safe switch-over**: in shadow mode, Vector reads with its own group and writes to `-shadow` topics, next to Logstash, while you compare.

<details>
<summary><b>See a translated pipeline</b></summary>

<br>

```ruby
filter {
  grok {
    match => { "message" => "%{IP:ip} %{WORD:verb} %{NUMBER:status:int}" }
  }
  if [status] >= 500 {
    mutate { add_tag => ["error"] }
  }
}
```

becomes (extract of the generated configuration):

```yaml
transforms:
  grok:
    type: remap
    inputs: [kafka_in_init]
    source: |
      # grok
      parsed, err = parse_grok(.message, s'%{IP:ip} %{WORD:verb} %{NUMBER:status}')
      if err == null {
        . = merge(object!(.), parsed)
        .status = to_int(.status) ?? .status
      } else {
        .tags = compact(flatten([.tags, "_grokparsefailure"]))
      }
  condition_2:
    type: remap
    inputs: [grok]
    source: |
      if (to_float(.status) ?? 0.0) >= 500 {
        # mutate
        .tags = compact(flatten([.tags, "error"]))
      }
```

</details>

## Kibana, Grafana, schema, ingest

Passerelle also reads what surrounds the queries, with the same verdicts.

- **Kibana inventory** (`passerelle kibana export.ndjson`): the catalog of saved objects (index patterns, searches, visualizations, Lens, maps, dashboards, alerts, security rules, connectors, canvas, graphs), object by object, in Markdown, HTML, CSV or JSON. The KQL, Lucene and DSL queries they carry are translated into SQL.
- **Grafana dashboards** (`passerelle grafana dashboard.json`): the panels whose source is Elasticsearch become ClickHouse queries, with a report per panel.
- **Elasticsearch watches** (`passerelle watcher watches.json`, or `passerelle watcher pull` on the cluster): query and condition in SQL, schedule as cron, actions to recreate, one verdict per watch ([details](#elasticsearch-watches)).
- **Schema** (`passerelle schema ddl mapping.json`): the ClickHouse `CREATE TABLE` deduced from an Elasticsearch mapping, including the OpenTelemetry presets `otel` (attributes as `Map`) and `otel-json` (typed `JSON` columns). With `--queries`, the sorting key follows your queries ([details](#choosing-the-sorting-key)). `passerelle schema pull` reads the tables that already exist so that translations adapt to them.
- **Elasticsearch ingest pipelines** (`passerelle ingest pipeline.yml`): each processor becomes a VRL step for Vector (`append`, `convert`, `date`, `dissect`, `dot_expander`, `foreach`, `geoip`, `grok`, `gsub`, `json`, `kv`, `pipeline`, `rename`, `script` in Painless, `set`, `user_agent`, and about twenty others). Vector refuses the whole configuration if a single VRL does not compile, so the CI compiles the translations with `vector validate`.
- **ClickHouse output**: with `vector.elasticsearch_output: clickhouse`, the `elasticsearch` output of a Logstash pipeline becomes a ClickHouse sink. It writes with its own account, `clickhouse.sink_user` ([account of the Vector output](INSTALL.en.md)).
- **Several pipelines**: `passerelle ls2vector pipelines.yml` links the pipelines that call each other.
- **Custom analyzers** (`passerelle schema analyzers mapping.json`): an Elasticsearch analyzer becomes a computed column of words and a ClickHouse full-text index, with a preview of the words produced. [What is carried over, and the differences](ANALYSEURS.en.md).

All of this is also in the interface (“Ingest”, where a selector switches between Elasticsearch and Logstash pipelines, “Other”, and “Kibana”, which shows the SQL queries of a dropped dashboard panel by panel), in the API (`/v1/schema/ddl` and `/v1/schema/analyzers` for the schema, `/v1/translate/watcher` for watches) and on the command line.

## Proving equivalence on your data

The differential bench of Passerelle proves the translation on a test dataset. `passerelle verify` replays the same proof on **your** data: each query is played on your Elasticsearch, its translation on your ClickHouse, over a closed time window, and the two results are compared line by line (keys, counts, measures, order).

```bash
# A dated report, one line per query (Markdown, HTML, CSV and JSON in report/)
passerelle verify queries queries/ --index 'logs-*' --out report/

# Pipelines: a sample of the input Kafka topic, replayed in your Logstash and in the translated Vector
passerelle verify pipelines pipelines/web.conf --sample sample.ndjson \
  --logstash-bin /usr/share/logstash/bin/logstash --out report/
```

Each query or pipeline gets a state: **identical**, **different** (with the difference and both values), **inconclusive** (not enough to conclude), **not compared** (translation to rework, point-in-time, pipeline linked to others) or **failed**. Nothing is ever “identical” without proof: two empty results, a partial answer from Elasticsearch or a sample that produces no event are reported as such. For a report that leaves the organization, `--no-values` removes every value of the data (group keys, identifiers, fields, cluster name) and only keeps counts. It keeps titles and file names; the [data-free report](#sending-a-data-free-report) removes them too.

Both engines are only read: Elasticsearch only receives `GET /`, `POST /<index>/_search` and `POST /_query` (ES|QL), ClickHouse only `SELECT` under `readonly = 1`. The recommended accounts are described in the [installation guide](INSTALL.en.md#equivalence-on-your-data).

### Speed

For each query or panel, the report gives the time announced by each engine and the rows ClickHouse read. It names the ones that are clearly slower after the migration: twice as long, and at least 100 ms more. This is a single run, one engine after the other: an order of magnitude, which caches make vary.

### Choosing the sorting key

ClickHouse stores a table in the order of its key (`ORDER BY`) and only reads the useful blocks. A key that serves one query hurts another: with `(service, date)`, a service reads fast, but “the last 100 logs” read the whole period. Changing the key means copying the table, so it is best chosen before filling it.

```bash
# Before: the table is created with the key that suits these queries and dashboards
passerelle schema ddl mapping.json --queries queries/ --queries export.ndjson

# After: verify compares the current key with the others, from the number of values in each column
passerelle verify dashboards export.ndjson --last 24h --out report/
```

The advice covers all the queries together, each counted once. It is an estimate: the CI checks on a real ClickHouse that the recommended key reads about as few rows as the best of the six it tries, on made-up data. `verify` only suggests changing it if the queries as a whole would read at least two times less.

### Sending a data-free report

A translation looks wrong, and you cannot show your data? `verify` also writes `a-partager-….json`, and `passerelle kibana export.ndjson --out inventory/` writes `a-partager.json`, without any engine. The page offers it under “Kibana”, overview, “Summary” tab.

| What it keeps | What it removes |
|---|---|
| The shape of each query, and its options (sizes, intervals, time zones) | The names of fields, indices, tables and aggregations: `service.name` becomes `c1.c2` (`@timestamp` stays) |
| The type of the columns the queries read | The values: a word becomes `v1`, a number its rank, a date a day of January 2020 |
| Verdicts, remarks, differences in percent, durations, and some counts: documents found, rows read | Titles, file names, server addresses, and the text of errors (their code stays) |

Everything is masked except what is in a public vocabulary (the words of the DSL, ES\|QL and Painless), and a last pass removes anything that slipped through. The masked query translates like the original: that is what makes it possible to fix it. Read the file before sending it, it is plain text; then attach it to an [issue](https://github.com/OlivMartins/passerelle/issues).

Logstash pipelines are not in it: their `grok` patterns and scripts say too much.

## Help with the cases to rework

When a `ruby` filter of Logstash or a Painless script has no known equivalent, the translation leaves a comment and the original code. `passerelle assist` prepares a **proposal** for each of these cases, has Vector compile it, then **replays it with the bench** of `passerelle verify`: the sample goes through your original engine and through Vector with the proposal, and the events are compared field by field.

```bash
# Ruby filters: rules cover a subset of Ruby (event.get, set, remove, tag, cancel, conditions, text, numbers, loops)
passerelle assist ruby pipelines/web.conf --sample sample.ndjson \
  --logstash-bin /usr/share/logstash/bin/logstash --out help/

# Painless scripts: optionally a model that runs on this machine, and the documents your Elasticsearch produces
passerelle assist painless ingest/ --local-model --model-name qwen2.5-coder:14b \
  --sample documents.ndjson --reference expected.ndjson --out help/
```

A proposal is never a translation: it goes into a separate file (`help/web.propositions.yaml`), each block marked “PROPOSAL TO REVIEW” with its origin, and the original code as a comment. The report gives one state per pipeline: **confirmed on the sample** (identical to the reference, which says nothing of the events the sample does not contain), **different** (with the difference), **inconclusive**, **not replayed** (only compiled, for lack of a sample or a reference), **no proposal** or **failed**. A pipeline with one case left without a proposal is never declared confirmed.

The model is **optional and stays on the machine**: without `--local-model`, no connection is opened, even if an address is configured. With it, only the loopback is allowed (`127.0.0.1`, `::1`, `localhost`); anything else is refused before any connection. The model receives the code of the case and the reason given by the translator, never an event of the sample nor the configuration. A proposal that reads the environment or calls the network (`get_env_var`, `http_request`…) is discarded. The Vector replay has neither a Kafka source nor a network output, only files. Details and limits are in the [installation guide](INSTALL.en.md#help-with-the-cases-to-rework).
