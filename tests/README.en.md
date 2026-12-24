# Tests

[Version française](README.md)

Two levels, from the fastest to the most convincing.

## Snapshots: `npm test`

No dependency, no network. Each example of `examples/` and each case of the two benches (`tests/differential/cases.mjs`, `tests/pipelines/cases.mjs`) is translated, then compared with the expected file in `tests/snapshots/`. The header of a snapshot carries the announced coverage and the “to review” and “to rework” notes.

A change in the generated SQL or YAML makes the test fail and shows up in the review. If it is intended:

```bash
npm run test:update
```

Added to that are targeted safeguards: refusal of unknown keys, verdicts, query parameters, Elasticsearch outputs, nesting depth, and the module graph of the engine (it only imports its own files, no import cycle other than the known one between the base and the DSL, the façade re-exports everything). The links of the documentation and its coverage figures are checked too: `scripts/couverture.mjs` counts what the engine translates and what the cases of both benches (differential, Logstash / Vector) replay without a difference, and the test fails if the coverage pages or the READMEs no longer say so.

`npm test` also runs the following suites.

### Both languages: `tests/langues/run.mjs`

`npm run test:langues` checks that French and English say the same thing and translate the same way:

- every tagged text of the code has its English, no French text is left without a tag, and no translation is unused;
- some 770 inputs give the same verdict, the same note codes, the same fingerprints, the same SQL and the same VRL in both languages;
- each suggested sentence of the home page leads to the same section;
- the command line and the API answer in the language asked for, including simultaneous requests in two languages.

### The server and the command line: `tests/server/run.mjs`

Queried through a fake ClickHouse instance and a fake Vector binary (Linux only). It covers the HTTP codes, the security refusals, the options and the exit codes.

`tests/server/garde-vector.mjs` tries the Vector validation of the service against a real Vector (security audit no. 3). A counter-test shows that a direct `vector validate` leaks the environment of another process of the same account. Then each dangerous configuration (program read from `/proc/<pid>/environ`, `exec` secrets store, `lua`, enrichment table, `kinit` of librdkafka, default value `${X-…}`) is refused without a leak or a command being run, and the configurations generated for `examples/logs` stay valid. The CI runs it with `--require`:

```bash
VECTOR_BIN=vector node tests/server/garde-vector.mjs [--require]
```

### `passerelle verify`: `tests/verify/run.mjs`

Without any real engine. It checks:

- that the comparators of the engine (`src/engine/equivalence.js`, `src/engine/replay.js`), extracted from the two benches, give exactly the same differences as the original code, of which `tests/verify/reference.mjs` keeps a frozen copy;
- the time window (frozen `now`, bounds, durations), the verdicts of a query and the states of the report (nothing identical without proof);
- the command, against a fake Elasticsearch and a fake ClickHouse over HTTP (read-only: routes, `readonly`, authentication, `--no-values`, `--out`, exit codes), then against a fake Vector and a fake Logstash;
- that the client’s pipeline reduced to its filters is the one the pipeline bench plays, and the reports (HTML escaping, CSV, Markdown).

It does not prove the translation: that is the job of the benches, which need Docker, and of `passerelle verify` on your data.

### Damaged inputs: `tests/fuzz/run.mjs`

2,000 inputs damaged at random (fixed seed): a value changes type, a key disappears, a line is cut. The engine must refuse or translate, never raise an exception nor take more than two seconds; with `CLICKHOUSE_LOCAL`, SQL announced as ready must parse. The nightly CI plays 150,000 of them, with the seed of the day.

### Injection: `tests/injection/run.mjs`

Each string and each key of the DSL cases, the pipelines and the examples is replaced by payloads that try to escape a string, an identifier or a comment. `lexeurs.mjs` reads the output again without reusing anything from the engine: the marker of the payload must never be found in SQL or VRL code. `npm test` groups the positions of the same shape; the CI plays them all (`npm run test:injection -- --tout`, a few minutes).

### Options: `tests/options/run.mjs`

Tries each query or aggregation option that the translation accepts, with a value that changes the result in Elasticsearch. The option must change the SQL or produce a remark; otherwise it is declared without effect in this file, with its reason.

### Data-free report: `npm run test:partage`

`tests/partage/run.mjs` (part of `npm test`) puts a recognizable name, text and number in every option of every clause and aggregation, in scripts, searches and ES|QL: none may come out. Each query of the differential bench, once masked, must keep its verdict and its remarks. With `ELASTIC_INTEGRATIONS`, the queries of Elastic’s public dashboards go through the same check; the CI does it. `node scripts/partage.mjs a-partager.json` reads a report you received and translates its queries again.

### Dashboards: `tests/boards/run.mjs`

Reads a Kibana dashboard, draws each type of chart, then compares each panel before (Elasticsearch) and after (ClickHouse). Thirty shapes (`formes.mjs`) come on top of the public example: Lens operations and visualization types. Without `ES_URL`, a stand-in (`doublure.mjs`) takes the place of Elasticsearch: it tests the bench and the rendering, **not the translation**. The CI plays it against the three versions of Elasticsearch:

```bash
sh tests/differential/es.sh up
ES_URL=http://127.0.0.1:9200 CLICKHOUSE_LOCAL="clickhouse local" npm run test:boards
```

### Operations: `tests/ops/run.mjs`

The operation of the service, against a fake ClickHouse instance and a fake OpenTelemetry collector (Linux only). It checks:

- the address of the client and the identity behind a reverse proxy (trusted peer or not, several hops, fake hops added by the client);
- scoped tokens, route by route, the configuration refused at startup and on reload, and that neither the page, nor `/v1/config`, nor `/healthz` quotes a token;
- the request identifier on every response, and the audit log (fields, no content or query string, `0600` rights, rotation with `SIGHUP`, client gone before the response);
- `/metrics`: exact values of the counters, consistent histograms, bounded number of series;
- traces: context of the caller, child spans, `traceparent` passed on to ClickHouse, batches, collector down, service stopping.

Like the others, it does not replace a real chain: no real Prometheus or collector runs there.

### `passerelle assist`: `tests/assist/run.mjs`

Without a real model, Vector, Logstash or Elasticsearch. It checks:

- the Ruby → VRL rules (what they translate, what they refuse, the `$$` of Vector), the prompt, how the answer of a model is read and the list of discarded VRL functions;
- the command against a fake Vector (`validate`, replay) and a fake Logstash: a proposal that Vector refuses is not replayed, a further attempt receives the message of the compiler without a temporary path, a pipeline with one case left without a proposal is never “confirmed”, the states of the report, `--ignore`, `--no-values`, `--strict` and the exit codes;
- confidentiality: no model without `--local-model`, only the loopback allowed (a dozen address forms refused before any connection), no proxy, a fake HTTP model that only receives the code of the case and the reason of the translator (secrets and paths planted in the sample, the configuration and the environment never appear there), `/v1/config` that does not quote `assist`.

It does not prove that the proposals are right: that is `npm run test:assist` for the rules, and the replay on your data for the rest.

### Load: `npm run test:charge`

Not part of `npm test`. It sends the service a 30 MiB Kibana export and probes `/healthz` during the computation: 99 responses out of 100 in less than 200 ms, and less than 1,000 MiB of memory for the service and its computing process. The CI plays it; allow a minute.

### Ruby → VRL rules: `npm run test:assist`

`tests/assist/ruby.mjs` plays each piece of Ruby with a real Ruby (`shim.rb`: a fake `LogStash::Event` on a Hash, the same `get`, `set`, `remove`, `tag`, `cancel`), its translation with the VRL of Vector, and compares the resulting events field by field, types included. A case has its own test events, including edge cases (missing values, empty string, negative numbers, empty lists); the refusals expected from the rules are there too. What raises an exception in Ruby is not compared: Logstash then tags the event `_rubyexception`, which the proposal does not reproduce.

```sh
VECTOR_BIN=vector npm run test:assist      # `vector vrl`; or VRL_BIN=<vrl binary>, RUBY=<ruby>
```

Without Ruby or VRL, the bench is skipped (exit 0); `npm run test:assist` passes `--require` and fails. The CI plays it in the `ingest` job, with Vector 0.59.0 and the Ruby of the image.

## Differential bench: `npm run test:diff`

A snapshot proves that the output has not changed, not that it is right. The bench therefore runs each DSL query on Elasticsearch, its translation on ClickHouse, and compares the two results line by line: keys, counts, measures and order.

You need:

- Node.js 24;
- Docker, for Elasticsearch;
- the ClickHouse binary, version 26.9 or later. It runs locally, without a server.

```bash
tests/differential/clickhouse.sh 26.9 ./clickhouse    # extracts the binary from the official Docker image
tests/differential/es.sh up                           # Elasticsearch 8.19, single node, on 127.0.0.1:9200
CLICKHOUSE_LOCAL="$PWD/clickhouse local" npm run test:diff
tests/differential/es.sh down
```

| Variable | What it does | Default |
|---|---|---|
| `ES_VERSION`, `ES_PORT` | Version and port of the Elasticsearch started by `es.sh` | `8.19.22`, `9200` |
| `ES_URL` | Address of an Elasticsearch already available | `http://127.0.0.1:9200` |
| `CLICKHOUSE_LOCAL` | Local ClickHouse command | `clickhouse-local` |
| `PASSERELLE_DIFF_WORK` | Working folder, on a Linux file system | temporary folder |

### Versions

The generated SQL targets ClickHouse 26.9 and later. The bench refuses to run on an older version: its results would say nothing about the target. The CI pins 26.9; `clickhouse.sh` takes the wanted version as its first argument to try another.

On the Elasticsearch side, the CI plays three major versions, `ES_VERSION=7.17.29`, `8.19.22` and `9.5.4`, at each change and before each release.

Options: `--only=<regex>` to run some cases only, `--variant=N`, `D` or `S` for a single schema, `--verbose` for the details of each case, `--sql` to print the translated SQL.

### What the bench covers

The dataset (`dataset.mjs`) is deterministic and contains on purpose what makes the two engines differ: missing fields, empty strings, multivalued fields, documents around midnight in UTC and in Europe/Paris, texts with punctuation, accents and mixed case.

Each case is played three times. First on two ClickHouse schemas, because both conventions are common and do not go wrong in the same places:

- **N**: optional fields are `Nullable`;
- **D**: optional fields have a default value.

Then **S**, the situation of a new user: the table of N, but a translation that does not know its columns. A wrong answer is only accepted there if the translation declares itself “to review” or if ClickHouse refuses the query. A case announced as “ready” must give the result of Elasticsearch; the rare exceptions carry their reason (`sansSchema`).

“Ready” means “compared”: `scripts/test.mjs` fails if a query or an aggregation comes out ready without a case replaying it here. The fields `sale` and `delta` of the dataset carry quotes, backslashes, `LIKE` wildcards, a line break, an emoji and negative values.

The cases that depend on the time zone are also played with a ClickHouse server in `Europe/Paris`. The `composite` aggregations are paged to the end on both sides.

The ClickHouse table carries the `text` index that the translation recommends for `message`: full-text search is checked with the index.

### Known differences

A case whose translation does not give the result of Elasticsearch yet carries a `known` field with the reason. The bench succeeds as long as each case behaves as announced. It fails in two situations:

- a case expected to be identical differs: that is a regression;
- a known difference disappears: the fix is there, and `known` has to be removed from the case.

The list of `known` is therefore the exact inventory of what remains to be fixed.

### Adding a case

Add an entry in `cases.mjs`, run `npm run test:diff -- --only=<id> --verbose`, then `npm run test:update` to create its snapshot.

### Watches: `npm run test:watcher`

Each watch of `tests/differential/watches.mjs`, written on the dataset of the bench, is played by Watcher without being saved (`POST _watcher/watch/_execute`, actions ignored) at several scheduled times, including an empty window, and its translation by ClickHouse with the same `scheduled_time`. `watch_record.result.condition.met` must equal the column `declenchee`. A known difference is announced in the case (`es`): `hits.total.value`, empty in a watch, never triggers on the Elasticsearch side, and the bench checks it on each version. Watcher needs a trial license, which `es.sh` activates. `--clickhouse-seul` checks, without Elasticsearch, that each watch has a translated decision that runs.

```sh
tests/differential/es.sh up
CLICKHOUSE_LOCAL="$PWD/clickhouse local" npm run test:watcher
```

## Elastic dashboards: `npm run test:tableaux`

`tests/elastic/run.mjs` takes every dashboard published by [elastic/integrations](https://github.com/elastic/integrations), makes up documents from the declared fields and the queries of each package, writes them to Elasticsearch and to ClickHouse, then compares each panel. The Elastic repository is read in place: nothing from it is copied here.

```bash
ES_VERSION=9.5.4 sh tests/differential/es.sh up
export ELASTIC_INTEGRATIONS=…/integrations ELASTIC_ECS=…/ecs CLICKHOUSE_URL=http://127.0.0.1:8123
npm run test:tableaux                    # every package; or: npm run test:tableaux -- nginx system
npm run test:tableaux -- nginx --rapport=report/    # both sides, drawn, in one HTML file per dashboard
```

A panel is **identical**, **different**, **in error** or **inconclusive** (two empty results, an Elasticsearch estimate, a percentile). The documents come from a fixed seed and a fixed instant: two runs give the same tally. `admis.txt` lists the explained differences, each with its reason; any other difference fails the bench. CI runs it in six parts.

The bench compares the answer of Elasticsearch to a query that Passerelle rebuilds. `tests/elastic/kibana.mjs` checks that this query is the right one: it imports the dashboards into a real Kibana, opens them, records the searches that Kibana sends and sets them side by side. It runs on demand (“Kibana” workflow), and takes screenshots.

## Host monitoring: `npm run test:supervision`

`tests/supervision/run.mjs` takes the dashboards of `examples/supervision`. On its own, it checks that they translate and draw, in French and in English, and that they match `scripts/supervision.mjs`. With `CLICKHOUSE_URL` and `ES_URL`, it writes the made-up fleet on both sides and compares every panel. With `KIBANA_URL`, it imports the export, opens every dashboard, takes a picture of it and compares the queries. `--sortie=FOLDER` keeps the reports and the pictures. The workflow “Tableaux dans Kibana” plays it on 8.19 and 9.5 as soon as these dashboards or the rendering change.

`parc.mjs` empties `metrics.systeme` before filling it: do not point it at a database in use.

## ES|QL: `npm run test:esql`

`tests/esql/run.mjs` plays the official ES|QL tests (elastic/elasticsearch repository, `.csv-spec` files) on ClickHouse, and compares with the result those tests expect. Tally for 1.17.0: 3,858 identical results, 123 explained differences, 1,872 refused queries (“to redo”), and 2,255 tests that cannot be compared here, for lack of a dataset or of an expected result. `admis.txt` lists the differences, each with the announced verdict and its reason: the bench fails on a difference that is new, without a reason, or whose verdict changes. `--admettre` adds the new ones and removes those that disappeared, without touching the reasons.

```bash
ELASTICSEARCH_SRC=…/elasticsearch CLICKHOUSE_URL=http://127.0.0.1:8123 npm run test:esql
```

## Logstash / Vector equivalence bench: `npm run test:pipelines`

The counterpart of the differential bench for pipelines. Each case is a block of Logstash filters and a few events: Logstash plays the pipeline, Vector its translation, and the bench compares the events produced, field by field and types included.

You need Node.js 24 and Docker. Both engines run in their official image:

```bash
npm run test:pipelines
```

| Variable | What it does | Default |
|---|---|---|
| `LOGSTASH_VERSION` | Version of the Logstash image | `9.5.5` |
| `VECTOR_VERSION` | Version of the Vector image | `0.59.0` |
| `PASSERELLE_PIPELINES_WORK` | Working folder, on a Linux file system | temporary folder |

Options: `--only=<regex>` to run some cases only, `--ecs=v8` or `disabled` for a single mode, `--verbose` for the details of each difference, `--yaml` to print the translated configuration.

A single Logstash plays every case, each in its own pipeline, then stops; a single Vector container runs the configurations one after the other. The whole bench takes less than two minutes, about twenty seconds of which are the start of Logstash.

### What the bench covers

The translated filters, one behavior per case: the expected form, then what makes the two engines differ, such as a missing field, an array where a string is expected, a value that does not convert or an accented letter. Added to that are conditions, `%{field}`, the routing of outputs, and two of the example pipelines, played as they are.

Each case is played in both ECS compatibility modes of Logstash, because both are in service and do not give the same fields:

- **v8**, the default since Logstash 8;
- **disabled**, that of older pipelines.

The translation is made in the same mode (`vector.ecs_compatibility`): each case gives two Vector configurations. The configuration played by Vector is the one Passerelle produces, untouched. Only the transport belongs to the bench: Vector reads its standard input, Logstash a file, and both write to a file. The file input of Logstash puts the host name and the path of the file on the event; a preamble removes them before the filters of the case, so that Logstash delivers what a Kafka input would deliver.

Two tolerances, and no more:

- the timestamp set at ingestion, which cannot be equal on both sides;
- a UUID, drawn at random by each engine and compared by its shape.

The first is covered by a case that turns it off (field `exact`) and lists what it hides. `[event][original]`, which the codecs of Logstash add in `v8` mode, is compared like the other fields.

### What it does not cover

- Kafka: the metadata `[@metadata][kafka]` and the option `decorate_events` are not played.
- `geoip`, and with it the example `nginx.conf`: the same database would be needed on both sides.
- `fingerprint` with a key and `drop` with `percentage`.
- Inputs and outputs other than those of the transport.
- The credentials `${KAFKA_USERNAME}` and `${KAFKA_PASSWORD}` of a generated configuration. Since version 0.57, Vector only replaces `${VAR}` with the option `--dangerously-allow-env-var-interpolation`, which the header of each generated configuration asks for: the bench gives it (`VECTOR_DANGEROUSLY_ALLOW_ENV_VAR_INTERPOLATION=true`), and a `$` doubled by the engine becomes single again.

### Known differences

Same rule as for the differential bench: a case that differs carries a `known` field with the reason, for both modes or for one (`{ v8: '…' }`). The bench fails if a case expected to be identical differs, or if a known difference disappears without `known` being removed. A configuration that Vector refuses is a difference; a pipeline that Logstash refuses is a badly written case, and therefore always a failure.

“Ready” promises the same result. A difference that the translation does not report (neither “to review” nor “to rework”) therefore makes this bench and the differential bench fail, unless it is described in `tests/admis.mjs`; that list is copied to the coverage page.

### Adding a case

Add an entry in `tests/pipelines/cases.mjs`, run `npm run test:pipelines -- --only=<id> --verbose`, then `npm run test:update` to create its snapshot. A snapshot only keeps the transforms that belong to the case: the transport of the bench is the same everywhere.

## Full chain bench: `npm run test:chaine`

The benches above compare one link at a time, on data they write themselves. This one plays everything a user migrates, end to end:

- **before**: Logstash runs the pipeline and writes to Elasticsearch, with the mapping of the index; Elasticsearch answers the DSL queries;
- **after**: the table comes from the translated mapping, Vector writes to it with the translated pipeline, and the translated SQL reads that table on a ClickHouse server.

The number of rows and every answer must be identical. A column name, a type or a date that one writes and the other does not read only shows up here. The CI plays it with Logstash and Elasticsearch 7.17, 8.19 and 9.5.

```bash
tests/differential/es.sh up
CLICKHOUSE_LOCAL="$PWD/clickhouse local" VECTOR_BIN=vector npm run test:chaine
```

`--apres-seul` plays the “after” half without Docker or Elasticsearch, hence without comparison. Kafka is not played: a file and standard input stand in for it. The index, the pipeline, the lines and the queries are in `tests/chaine/jeu.mjs`.

## Elasticsearch ingest benches

The translation of ingest pipelines to VRL is checked against the behavior of Elasticsearch, without a cluster: the expectations come from the code of `IngestDocument` or from the `*-expected.json` files of the Elastic integrations, produced by Elasticsearch itself.

```sh
VECTOR_BIN=vector node tests/ingest/chemins.mjs                     # field access: error messages, list index
node tests/ingest/jouer.mjs pipeline.yml documents.json --yaml      # translate a pipeline and play documents through it

export ELASTIC_INTEGRATIONS=~/src/integrations                      # clone of github.com/elastic/integrations
export MAXMIND_TEST_DATA=~/src/MaxMind-DB/test-data                 # GeoLite2-*-Test.mmdb databases
node tests/ingest/integration.mjs packages/nginx/data_stream/access # pipeline tests of a data stream, field by field
node tests/ingest/integration.mjs --tous                            # those of integrations.txt, with their expected number (played by the CI)
node tests/ingest/corpus.mjs                                        # every data stream: verdicts and causes
VECTOR_BIN=vector node tests/ingest/painless.mjs                    # Painless scripts: documents replayed, expected result written by hand
```

`painless.mjs` replays in Vector the cases of `tests/ingest/cas/` (regular expressions, lambdas, sets, dates, bits, `throw`, recursive function) and compares each field with what Java would give. The CI plays it in the `ingest` job.

Coverage of the 1,154 data streams of the Elastic integrations (clone pinned by the CI, shared `.yml.link` pipelines included), measured by `corpus.mjs`: **221 ready, 812 to review, 121 to rework**. Before the Painless translator was extended: 224 ready, 447 to review, 481 to rework (without the shared pipelines). A “to review” data stream is translated with reported differences (`corpus.mjs` gives their causes); only “ready” promises identical documents. On the data streams that have pipeline tests, `integration.mjs` measures the share of documents identical to those of Elasticsearch. On 23 December 2026, all the 132 “ready” data streams that have some were played: 127 give identical documents, 3 depend on routing rules written outside the pipeline (`routing_rules.yml`), and 2 carry a difference described in the coverage page.

`PASSERELLE_INGEST_WORK` chooses the working folder (a temporary folder by default).

To run every data stream that has pipeline tests, one after the other: `node tests/ingest/tout.mjs [--only=regex] [--jobs=2]` (summary in `tout.tsv`, one line per data stream).

### Compiling the VRL: `npm run test:ingest`

Vector refuses the whole configuration if a single VRL does not compile, whatever the verdict of Passerelle. `tests/ingest/valider.mjs` translates, then runs `vector validate` on:

- the examples of `examples/ingest/` and the cases of `tests/ingest/cas/` (one construct per file, added each time a compilation failed: `dot_expander`, Painless conversions);
- with `ELASTIC_INTEGRATIONS`, the data streams of `tests/ingest/integrations.txt` (or those selected by `--only=regex`, on “package/stream”).

`--clickhouse` replays everything with the ClickHouse output. The bench needs `VECTOR_BIN` and, for the geoip databases, `MAXMIND_TEST_DATA`. It says nothing about whether the documents produced are right: that is the job of `integration.mjs`.

The CI plays this bench in the `ingest` job, with Vector 0.59.0 and pinned clones of the Elastic integrations and of MaxMind-DB.

## “Log to Vector” bench: `npm run test:logs`

The samples of `examples/logs/` (about thirty logs: nginx, Apache, Java, Python, Go, Elasticsearch, Kafka, ClickHouse, Nomad, Vault, OpenTelemetry collector, syslog, kernel, journald, auditd, Docker…) are both the examples of the interface and the corpus of the bench. `tests/logs/cases.mjs` gives, for each one, the format that Passerelle must recognize, the number of events, and the fields expected in both conventions, written by hand from the line.

Without Vector, `npm test` checks these expectations and compares each generated configuration with its snapshot (`tests/snapshots/logs/`). With Vector, `tests/logs/vector.mjs` checks, for each sample and each convention:

- `vector test` on the generated configuration, in YAML then in TOML: the unit tests it contains replay the lines and check each announced field; a compilation warning of the VRL is an error;
- full equality: a second set of tests requires each event produced by Vector to be exactly the one Passerelle predicts (`assert_eq!(., …)`), types included; one field too many or too few is a difference, which the unit tests do not see.

```sh
VECTOR_BIN=vector npm run test:logs                  # every sample, OpenTelemetry and ECS
VECTOR_BIN=vector node tests/logs/vector.mjs --only='nginx|syslog' --jobs=2
```

Without Vector, the bench is skipped (exit 0); `npm run test:logs` passes `--require` and fails. The CI plays it in the `ingest` job, with Vector 0.59.0.

### Adding a sample

A file in `examples/logs/`, its case in `tests/logs/cases.mjs` (`npm test` refuses one without the other), then `npm run test:update` for its snapshot. The guide [docs/LOG-VERS-VECTOR.en.md](../docs/LOG-VERS-VECTOR.en.md) says, sample by sample, what to look at in the generated pipeline.

## Interface: `npm run test:ui`

Opens `dist/passerelle.html` in Chromium with Playwright, and checks that:

- each section translates its example, shows a verdict, and its tabs open; files dropped in the wrong section go to the right one;
- the page opens in the language of the browser, changes language on the spot without losing anything, and shows no French text in English, on some 150 screens;
- nothing overflows on a phone screen, in both languages, and the page raises no error;
- axe-core finds no violation on any view or tab, in light and dark mode; the keyboard closes a file and moves through the tabs.

Playwright is not a dependency of the project: `npm run build:ui`, then `npm install --no-save playwright axe-core` and `npx playwright install chromium` (or `PLAYWRIGHT_FROM=<folder where playwright resolves>`). The CI plays this test in the `interface` job.

## ClickHouse benches: `npm run test:attributes` and `npm run test:clickhouse`

Without Elasticsearch, with the `clickhouse local` binary (`CLICKHOUSE_LOCAL`, extracted by `tests/differential/clickhouse.sh`).

- `test:attributes`: OpenTelemetry attributes (`Map`, `JSON`) give the result of the flat table.
- `test:clickhouse`: what Passerelle generates for its examples (schema, Kibana inventory, watches) runs with the expected values, and the decision of each watch is computed again by hand on the same documents. It also measures what each form of aggregation reads from the table, in rows and in bytes; `tests/clickhouse/analyseurs.mjs` replays the chain of the analyzers (table created from a mapping, rows inserted, plan applied, searches checked), and `tests/clickhouse/grafana.mjs` the queries of the Grafana dashboards.
- `tests/clickhouse/tri.mjs` (part of `test:clickhouse`) stores three million made-up rows in six orders, runs the same queries on each, and checks that the recommended sorting key reads about as few rows as the best of the six.

## AI help: `npm run test:ai-help` and `npm run test:ai-help:local`

`test:ai-help` (included in `npm test`) plays AI help against fake model services: a remote service (HTTPS, test authority, expected token) and a local model over `http` on the loopback. It covers:

- each configuration refusal, the client (retries, timeouts, refused redirects, output outside the format) and the diagnosis;
- the jobs of the service: SSE, guard, error returned to the model, cache, anti-SSRF, `/healthz` during a job;
- how `propose` discovers its inputs (`pipelines.yml`, `passerelle.yaml` and `ai-help/` left out);
- versioned acceptances: `propose` then `accept`, the translation replayed without a model (`--ai-help`), in both languages, the stale, orphaned and hostile cases, the envelope of the API and `ai_help.accepted_dir`;
- the evaluation (`ai-help eval`, thresholds and budget) and the GenAI traces;
- the MCP server, the consent of Log to Vector, ES|QL and EQL routed to a “reasoning” profile.

With `CLICKHOUSE_LOCAL`, the proposals are also compiled and executed: the `clickhouse` job of the CI plays them that way. `test:ui` goes through the whole path in the browser, with the page served by the service, up to “Export ai-help/”, and checks that the export, replayed by the CLI, gives the same line as the interface.

`test:ai-help:local` runs the diagnosis then the evaluation against a real local model (`deploy/model/local`: Ollama on `127.0.0.1:11434`, or `PASSERELLE_LOCAL_MODEL_ENDPOINT`). Without it, the bench declares itself “skipped” and exits with 0.
