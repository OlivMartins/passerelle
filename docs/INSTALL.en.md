# Passerelle 1.18.0 — Linux x86_64

[Version française](INSTALL.md)

Passerelle translates Elasticsearch DSL queries into ClickHouse SQL, and Logstash pipelines (Kafka to Kafka) into Vector configurations. A single binary provides the web interface, the REST API and the command line. The Node.js 24 LTS runtime is embedded: nothing else to install.

## Requirements

| Item | Requirement |
|---|---|
| System | Linux x86_64 with glibc 2.28 or later: RHEL, Rocky or Alma 8+, Debian 10+, Ubuntu 20.04+. The musl distributions (Alpine) are not supported. |
| Service | systemd (for the unit provided) and root access for the installation. |
| Resources | 130 MB of disk; about 55 MB of memory at rest and 75 MB under load for everyday translations. A 30 MB Kibana export goes up to about 800 MB, under the 1 GB ceiling of the unit ([large exports](#large-exports)). |
| Network | No Internet access needed. Port 8080 is open on 127.0.0.1 only. |
| Browser | Chrome, Edge, Firefox or Safari from 2023 or later. |

Optional, depending on the features you use:

- **SQL validation** (`/v1/validate/sql`): HTTP(S) access to a staging ClickHouse and an account limited to the translated tables (see [ClickHouse account for validation](#clickhouse-account-for-validation)).
- **Vector validation** (`/v1/validate/vector`): the `vector` binary installed on the machine, in a version that knows `vector convert-config` (the CI uses 0.59). The TLS certificates named by the tested configurations must be present there. The service refuses anything that would make Vector read a file, run a command or execute code as soon as it loads, including enrichment tables (GeoIP database, CSV dictionaries): see [Security](#security).
- **Publishing**: a TLS reverse proxy (nginx, HAProxy) to expose the interface to users.

## Content of the archive

```
bin/passerelle                 standalone binary (Node.js 24 LTS embedded)
systemd/passerelle.service     hardened systemd unit
systemd/ai-help.conf           drop-in for AI help (token through LoadCredential, cache), to install once the model is ready
etc/passerelle.yaml            example configuration, in French
etc/passerelle.en.yaml         the same, in English
etc/passerelle.env.example     environment variables (secrets), in French
etc/passerelle.env.en.example  the same, in English
install.sh                     installation, upgrade, uninstallation
README.md, README.en.md        this guide, in French and in English
LICENSE, NOTICE                Apache 2.0 license of Passerelle
THIRD_PARTY_LICENSES/          license of Node.js, embedded in the binary
SHA256SUMS                     checksums
```

## Installation

```bash
sha256sum -c passerelle-1.18.0-linux-x86_64.tar.gz.sha256
tar xzf passerelle-1.18.0-linux-x86_64.tar.gz
cd passerelle-1.18.0-linux-x86_64
sudo ./install.sh --lang en
```

The checksum detects a damaged file. To check as well that the archive was built by the CI of the repository, from the tag of the release: `gh attestation verify passerelle-1.18.0-linux-x86_64.tar.gz -R OlivMartins/passerelle`.

The script checks the architecture, the glibc and the integrity of the files. It then creates the system user `passerelle` and installs `/usr/local/bin/passerelle`, `/etc/passerelle/` and the systemd unit. A random API token is written to `/etc/passerelle/passerelle.env`, then the service starts.

Running `install.sh` again from a newer archive upgrades the binary and the unit, keeps the configuration and restarts the service.

### Language

`--lang en` (or `--lang fr`) sets the language of the installer, of the example files it writes and of the service: it writes `PASSERELLE_LANG=en` in `/etc/passerelle/passerelle.env`. Without it, the installer follows the language of the system, and French by default. An upgrade keeps the language already set.

To change the language of the service later, edit `PASSERELLE_LANG` in that file, then `sudo systemctl restart passerelle`. It is only a default: each person chooses the language of the page, and each API call can ask for its own (`Accept-Language`, or `?lang=en`). See [Choosing the language](GUIDE.en.md#choosing-the-language).

### In a container

```bash
export PASSERELLE_TOKEN="$(openssl rand -hex 32)"
docker build -t passerelle .
docker run --rm -p 127.0.0.1:8080:8080 --read-only --tmpfs /tmp -e PASSERELLE_TOKEN -e PASSERELLE_LANG=en \
  -v "$PWD/passerelle.yaml:/etc/passerelle/passerelle.yaml:ro" passerelle
```

The image is built from the repository. It runs as an unprivileged user and accepts a read-only file system. It does not contain Vector: `/v1/validate/vector` answers `503` there. With AI help, Docker Compose or Kubernetes: [Deployment](AI-HELP.en.md#deployment).

## Configuration

`/etc/passerelle/passerelle.yaml` describes the ClickHouse and Kafka endpoints, the index → table and field mappings, the topics, the consumer group and the Vector options. It is the same format as the one exported by the Settings page of the interface: keep it in Git.

Secrets never go in this file. It contains references `${CLICKHOUSE_PASSWORD}`, `${KAFKA_PASSWORD}`… whose values are defined in `/etc/passerelle/passerelle.env`.

```bash
sudoedit /etc/passerelle/passerelle.yaml
passerelle check-config --config /etc/passerelle/passerelle.yaml
sudo systemctl reload passerelle      # hot reload (SIGHUP), without interruption
```

### TLS of the source that receives the agents

The translated ingest pipelines listen to Elastic Agent and Beats on `0.0.0.0:5044`. Without TLS, any host that reaches this port can send documents: the translation reports it as “to review”. To encrypt and authenticate the link:

```yaml
vector:
  ingest_source:
    address: 10.0.0.5:5044          # restrict the listening address
    tls:
      crt_file: /etc/vector/certs/tls.crt
      key_file: /etc/vector/certs/tls.key
      ca_file: /etc/vector/certs/ca.pem   # authority of the client certificates
      verify_client: true                 # requires a certificate from each agent
```

On the Elastic Agent side, the Logstash output enables `ssl.certificate_authorities` (and `ssl.certificate`, `ssl.key` with `verify_client`). A `beats`, `tcp` or `http` input of a Logstash pipeline carries over its `ssl_*` options in the same way; a Java keystore (JKS, PKCS12) must be converted to PEM.

### ClickHouse account for validation

`/v1/validate/sql` submits the SQL to `EXPLAIN indexes = 1`. ClickHouse then evaluates scalar subqueries and prints their value in the plan, so a validation request can read data. Two barriers take care of that.

1. **Passerelle** first analyzes the query with `EXPLAIN AST`, which reads nothing, and refuses any table missing from the configuration (`index_mapping`, `default_table`, `lists.table`), any table function (`url`, `file`, `remote`…) and any dictionary read (`dictGet`, `joinGet`).
2. **ClickHouse** only grants the account of the service the right to read these same tables. This is the barrier that matters: a right that does not exist cannot be bypassed.

```sql
CREATE USER passerelle IDENTIFIED WITH sha256_password BY '…';
GRANT SELECT ON logs.events TO passerelle;
GRANT SELECT ON logs.passerelle_lists TO passerelle;     -- named lists, if clickhouse.lists is used
-- A ceiling the query cannot lift
CREATE SETTINGS PROFILE passerelle_validation SETTINGS max_execution_time = 15 MAX 15 TO passerelle;
```

One table per entry of `index_mapping`. No other right: without `CREATE TEMPORARY TABLE` or rights on the sources (`URL`, `REMOTE`, `FILE`), ClickHouse itself refuses table functions. The account is declared in `passerelle.env` (`CLICKHOUSE_USER`, `CLICKHOUSE_PASSWORD`).

### ClickHouse account of the Vector output

With `vector.elasticsearch_output: clickhouse`, the generated Vector configuration writes to the ClickHouse tables. The validation account above only has `SELECT`: give Vector its own account, with `INSERT` on the tables of `index_mapping`.

```yaml
clickhouse:
  user: ${CLICKHOUSE_USER}                    # read-only, for validation
  password: ${CLICKHOUSE_PASSWORD}
  sink_user: ${CLICKHOUSE_SINK_USER}          # write, for Vector
  sink_password: ${CLICKHOUSE_SINK_PASSWORD}
```

```sql
CREATE USER vector_writer IDENTIFIED WITH sha256_password BY '…';
GRANT INSERT ON logs.events TO vector_writer;
```

Without `sink_user` or `sink_password`, the sink uses `clickhouse.user` and the translation reports it as “to review”. Both remain references to environment variables, listed in the result of the translation: Vector reads them when it starts.

## Equivalence on your data

`passerelle verify` compares, on your data, a query played by Elasticsearch and its translation played by ClickHouse (see the [translation guide](GUIDE.en.md#proving-equivalence-on-your-data)). It runs from a workstation or a server that reaches both engines; the `passerelle` service does not need it.

```yaml
elasticsearch:
  endpoint: https://elasticsearch.internal:9200
  user: ${ES_USER}                  # or api_key: ${ES_API_KEY}, which wins
  password: ${ES_PASSWORD}
verify:
  window: { length: 1h, lag: 10m }  # 1 h ending 10 minutes before the start
  tolerance: 1e-9                   # relative difference accepted on floating-point numbers
  examples: 3                       # differences quoted per query
  timeout: 60                       # seconds, per query and per engine
```

The certificate of a private authority is declared as for any Node.js program, with `NODE_EXTRA_CA_CERTS=/path/ca.pem`.

**Elasticsearch account**: read access to the compared indexes only, plus the cluster privilege `monitor`, which the route `GET /` requires to read the version.

```
POST _security/role/passerelle_verify
{ "cluster": ["monitor"], "indices": [{ "names": ["logs-*"], "privileges": ["read"] }] }
```

**ClickHouse account**: the validation account above is fine (`SELECT` on the tables of `index_mapping`). Each query runs under `readonly = 1` and `max_execution_time = verify.timeout`. For the sorting key advice, `verify` also reads `system.tables` and counts, once per table, the distinct values of at most eight columns over the compared period.

Choose the window in a period when both engines received the same documents. If Elasticsearch and ClickHouse are fed in parallel, keep a `lag` longer than the delay of the slower of the two ingestion chains. Otherwise the last minutes differ for a reason that has nothing to do with the translation.

For a pipeline, `--sample` is an export of the input Kafka topic, one JSON event per line. Logstash reads it again through a file input, Vector through its standard input; the Kafka metadata (`[@metadata][kafka]`) is not replayed, and the report says so when the pipeline uses it. A sample of fewer than 100 events says nothing about rare cases.

## Help with the cases to rework

`passerelle assist` prepares, compiles and replays a proposal for the `ruby` filters of Logstash and the Painless scripts that the translation leaves “to rework” (see the [translation guide](GUIDE.en.md#help-with-the-cases-to-rework)). It runs from a workstation or a server that has Vector (`--vector-bin` or `PASSERELLE_VECTOR_BIN`); the `passerelle` service does not need it.

```bash
# Ruby filters: the sample is replayed in the client’s Logstash, or compared with events already produced
passerelle assist ruby pipelines/web.conf --sample sample.ndjson --logstash-bin /usr/share/logstash/bin/logstash --out help/

# Painless: the reference is what your Elasticsearch produces for the same documents
curl -s -u "$ES_USER:$ES_PASSWORD" -H 'content-type: application/json' "$ES/_ingest/pipeline/my-pipeline/_simulate" \
  -d "{\"docs\": $(jq -s '[.[] | {_source: .}]' documents.ndjson)}" | jq -c '.docs[].doc._source' > expected.ndjson
passerelle assist painless ingest/ --local-model --model-name qwen2.5-coder:14b --sample documents.ndjson --reference expected.ndjson --out help/
```

Without `--sample` and without a reference, the proposals are compiled by Vector but not replayed: the report gives them as “not replayed”. A field that both engines cannot produce identically (an ingestion timestamp, for example `event.ingested`) is left out on both sides with `--ignore event.ingested`.

**The local model** is optional. It is declared in `passerelle.yaml` (section `ai_help`, or the former `assist.model`, read until 2.0), and is only used if `--local-model` is given. For AI help in the service, with a remote model, see [AI-HELP.en.md](AI-HELP.en.md):

```yaml
assist:
  model:
    endpoint: http://127.0.0.1:11434   # Ollama; only the loopback is allowed (127.0.0.1, ::1, localhost), over http
    api: ollama                        # or openai: a local server compatible with /v1/chat/completions (llama.cpp, vLLM…)
    model: qwen2.5-coder:14b
    timeout: 300                       # seconds, per request
    max_attempts: 2                    # attempts per case; the message of Vector’s compiler goes back to the model between two attempts
```

What the model receives: the code of the case, the reason given by the translator, the VRL rules to follow, and on the second attempt the message of the compiler. Never an event of the sample, nor the configuration, nor the name of a machine, a file or a topic. No request carries a token. A remote model is refused, even behind a tunnel: the address is checked before any connection, and the request goes through no proxy of the environment. `check-config` reports an address that is not local.

**What the proof is worth.** The replay compares the whole pipeline: a difference may come from another filter than the one reworked, and `passerelle verify pipelines` tells whether the translation alone is at fault. “Confirmed on the sample” means identical to the reference on the replayed events, not on those the sample does not contain: widen it (at least a hundred events, with the rare cases) before you adopt a proposal, and read the proposal. Vector replays the sample with a standard input and file outputs; a proposal that reads the environment or calls the network is discarded before it is compiled.

**What the rules do not cover**: Ruby outside the subset (classes, system calls, libraries, blocks of several statements, computed field names, `+` between two fields whose type is unknown, a division that may or may not be an integer one) gets no proposal, with the reason in the report. When Ruby raises an exception (a method on `nil`), Logstash tags the event `_rubyexception` and stops there; the proposal goes on with a neutral value, and the bench shows it as a difference. The rules are tested against a real Ruby and a real VRL by `npm run test:assist` (see [tests/README.en.md](../tests/README.en.md)).

## AI help in the service

AI help proposes what the engine could not translate, using a remote language model (guide: [AI-HELP.en.md](AI-HELP.en.md)). The token of the model goes through a systemd credential: it is neither in the environment of the process (`/proc/<pid>/environ`) nor readable outside `$CREDENTIALS_DIRECTORY`.

```bash
sudo install -m 0600 -o root -g root /dev/stdin /etc/passerelle/model_token <<< "$MODEL_TOKEN"
sudo install -D -m 0644 /usr/local/share/doc/passerelle/ai-help.conf /etc/systemd/system/passerelle.service.d/ai-help.conf
```

Then, in `/etc/passerelle/passerelle.yaml`:

```yaml
ai_help:
  enabled: true
  endpoint: https://llm.internal.example
  model: qwen3-coder-30b
  model_token_file: ${CREDENTIALS_DIRECTORY}/model_token
  cache_dir: ${CACHE_DIRECTORY}
  # accepted_dir: /etc/passerelle/ai-help     # accepted proposals, replayed without a model
```

```bash
sudo systemctl daemon-reload && sudo systemctl restart passerelle
sudo -u passerelle passerelle ai-help doctor     # DNS, TLS, token, model, full test on a sample gap
```

For the checks that compile and run the proposals, install `clickhouse` and `vector` on the server, then uncomment their lines in the drop-in. They run outside production, on empty tables and synthetic data. Without them, only the guard judges. Container (`docker build --target ai-help`), Docker Compose and Kubernetes: see the [Deployment](AI-HELP.en.md#deployment) section of the guide.

## Access to the interface

The service only listens on `127.0.0.1:8080`. Two options:

- **Administration workstation**: `ssh -L 8080:127.0.0.1:8080 server`, then http://localhost:8080.
- **Publishing**: a TLS reverse proxy, for example with nginx:

```nginx
server {
    listen 443 ssl http2;
    server_name passerelle.internal.example;
    ssl_certificate     /etc/pki/tls/certs/passerelle.crt;
    ssl_certificate_key /etc/pki/tls/private/passerelle.key;
    client_max_body_size 2m;
    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    }
}
```

The interface is served without a token but, as soon as a token is configured, **without the configuration of the service**: passwords are masked there, but it names tables, addresses and accounts. Users load it from the page, with a token of scope `translate`, kept in memory for the life of the tab; otherwise the page translates with the default values and says so. Behind a trusted proxy that passes on the [identity](#identity-passed-on-by-the-reverse-proxy) of the user, the page arrives with its configuration. To restrict access to the page itself, put SSO authentication in front of the proxy, for example oauth2-proxy.

## Watches of a cluster

`passerelle watcher pull` reads the watches of the cluster described by the `elasticsearch` section (or `--es URL`), page by page, with `POST _watcher/_query/watches` (Elasticsearch 7.11 and later; before that, the `.watches` index is read with `_search`). It only calls `GET /` and this route, read-only, then produces the same report as `passerelle watcher watches.json`.

**Elasticsearch account**: the cluster privileges `monitor_watcher` (to read the watches) and `monitor` (to read the version).

```
POST _security/role/passerelle_watcher
{ "cluster": ["monitor", "monitor_watcher"] }
```

With `--out`, the folder receives the report (`rapport.md`, `.html`, `.csv`, `.json`), one SQL file per watch and `export-watches.json`, the export that was read, which can be read again offline (`passerelle watcher export-watches.json`). Elasticsearch already masks the secrets of the actions (`::es_redacted::`); Passerelle also masks the passwords, tokens, authorization headers and URL credentials that would remain, and writes the file as `0600`. The report quotes neither email addresses nor secrets.

The queries expect `{scheduled_time:String}`, the scheduled time of the run, which the scheduler provides each time: `clickhouse-client --param_scheduled_time="$(date -u +%Y-%m-%dT%H:%M:%SZ)" --queries-file sql/errors-5xx.sql`.

## API

Every `/v1/*` route requires the header `Authorization: Bearer <PASSERELLE_TOKEN>`, or that of a [scoped token](#scoped-tokens-identity-and-audit) that opens the requested route. Each response carries an `X-Request-Id`, also found in the log and the audit. The messages follow `Accept-Language` or `?lang=en`; the response says which language it uses in `Content-Language`.

| Method | Route | What it does |
|---|---|---|
| GET | `/healthz` | State of the service (no token) |
| GET | `/metrics` | Metrics in Prometheus text format (token of scope `metrics`) |
| GET | `/v1/config` | Active configuration, secrets masked |
| POST | `/v1/translate/dsl?index=logs-*` | DSL (JSON or Kibana console format) to SQL, with verdict, parameters and notes |
| POST | `/v1/translate/logstash?format=yaml` | `.conf` pipeline to Vector configuration (`yaml` or `toml`), with verdict |
| POST | `/v1/translate/logstash/pipelines?format=yaml` | `pipelines.yml` (or JSON `{ "pipelines": "…", "files": { "path": "content" } }`) to one Vector configuration linking the pipelines |
| POST | `/v1/translate/ingest?format=yaml` | Elasticsearch ingest pipeline (YAML, JSON or `PUT _ingest/pipeline` request of the Kibana console; or JSON `{ "files": { "name": "content" } }`) to Vector, VRL included |
| POST | `/v1/inventory/kibana?format=json` | Export of Kibana saved objects (NDJSON) to an inventory (`json`, `md`, `html`, `csv`); `timezone=` sets the time zone of relative dates |
| POST | `/v1/translate/watcher?format=json` | Elasticsearch watches (`_query/watches` export, `GET _watcher/watch/<id>`, Kibana console) to a report per watch: SQL, decision of the condition, schedule, actions (`json`, `md`, `html`, `csv`) |
| POST | `/v1/translate/grafana?index=logs-*` | Grafana dashboard (JSON) to a report per panel and the rewritten dashboard (`format=md` for the report alone) |
| POST | `/v1/schema/ddl?preset=otel&format=sql` | Elasticsearch mapping, index template or API response (or JSON `{ "files": { "name": "content" } }`) to the ClickHouse `CREATE TABLE`. `preset` (`otel`, `otel-json`), `compact`, `json`, `table` as on the command line; without `format=sql`, JSON with verdict, profiles per table and notes |
| POST | `/v1/schema/analyzers?text=…&field=…` | ClickHouse plan of the custom analyzers of a mapping, with a preview of the words of the given text; `format=md` for the report |
| POST | `/v1/validate/sql?param_name=…` | Tables checked with `EXPLAIN AST`, then `EXPLAIN indexes = 1` on the configured ClickHouse (SELECT only, `readonly=1`). The `param_*` fill in the parameters `{name:Type}` |
| POST | `/v1/validate/vector?format=yaml` | Full compilation of the configuration and the VRL with `vector validate`, after the refusal rule described in [Security](#security) (`refused`: the place and the reason) |

```bash
TOKEN=$(sudo sed -n 's/^PASSERELLE_TOKEN=//p' /etc/passerelle/passerelle.env)
curl -sS -X POST "http://127.0.0.1:8080/v1/translate/dsl?index=logs-*&lang=en" \
  -H "Authorization: Bearer $TOKEN" --data-binary @query.json | jq -r .sql
```

Each translation carries a `verdict`: `ready`, `review` (to review), `todo` (to rework: the SQL stops on `throwIf`). An input that Passerelle refuses, as Elasticsearch would refuse it, answers 422 with `verdict: "unrecognized"`.

Each entry of `notes` carries an `id`, its code: `SCHEMA_MISSING`, `IP_ASSUMED`, `EMPTY_BUCKETS_MISSING`, `FILTER_NOT_TRANSLATED`… The title and the detail are meant for a person and change from one version or one language to another; the code is stable, and it is what a script must read. The list is in `tests/codes-remarques.json`, the MCP tool `passerelle_holes` returns the codes too, and the command line writes them at the end of the line. For example, to refuse a single cause in CI:

```bash
curl -sS -X POST "http://127.0.0.1:8080/v1/translate/dsl?index=logs-*" -H "Authorization: Bearer $PASSERELLE_TOKEN" \
  --data-binary @query.json | jq -e '[.notes[].id] | index("IP_ASSUMED") | not'
```

Request bodies are limited to 2 MiB, and to 32 MiB for `/v1/inventory/kibana`, `/v1/translate/watcher`, `/v1/translate/grafana`, `/v1/translate/ingest`, `/v1/translate/logstash/pipelines`, `/v1/schema/ddl` and `/v1/schema/analyzers`. At most two validations, Vector and SQL together, run in parallel.

### Large exports

On the seven routes that accept 32 MiB, a body of more than 128 KiB is computed by a separate process (`passerelle __calcul`), never by the one that answers `/healthz`, `/metrics` and everyday translations. It is started on demand, does not receive the secrets of the environment, and stops when it has no work left. The response arrives in pieces, at the pace at which the client reads it.

| Variable | Default | Effect |
|---|---|---|
| `PASSERELLE_CALCUL_PROCESSES` | 1 | Simultaneous computations (1 to 16). The next ones wait, up to 16; beyond that, `429`. |
| `PASSERELLE_CALCUL_MEMORY_MB` | 512 | JavaScript memory of a computation. An export that needs more gets `413`, and the service goes on. |
| `PASSERELLE_CALCUL_TIMEOUT_S` | 100 | Maximum duration of a computation (1 to 3600). Beyond that, `503`. Set the timeout of your reverse proxy too. |

The `MemoryMax` ceiling of the unit (1 GB) is enough for the default setting. If you increase the memory or the number of computations, count `PASSERELLE_CALCUL_MEMORY_MB` plus 100 MB per computation, and 200 MB for the service.

A browser cannot call the API from another site: `/v1/*` refuses cross-site requests. Without a token, as with a `passerelle serve` started on a workstation, the service only listens on the loopback (it refuses to start on `0.0.0.0` or another address), only accepts loopback connections, and only answers requests addressed to `localhost`, `127.0.0.1` or `[::1]`.

## Command line (CI, Git repositories)

```bash
passerelle dsl2sql queries/ --config passerelle.yaml --out build/sql --fail-on todo
passerelle ls2vector pipelines/ --config passerelle.yaml --format yaml --out build/vector --fail-on review
passerelle ingest ingest/ --config passerelle.yaml --out build/vector --fail-on review
passerelle kibana export.ndjson --format md --out build/kibana
passerelle grafana dashboards/ --index 'logs-*' --out build/grafana
passerelle watcher watches.json --out build/watcher
passerelle watcher pull --out build/watcher
passerelle schema ddl mappings/ --preset otel --out build/ddl
passerelle schema analyzers mappings/ --text "sample text" --format md
passerelle verify queries queries/ --index 'logs-*' --out report/
passerelle assist ruby pipelines/ --sample sample.ndjson --logstash-bin /usr/share/logstash/bin/logstash --out help/
```

Each file gets a verdict: ready, to review, to rework or unrecognized. Exit codes: `0` success, `1` error or unrecognized file, `2` a file to rework (`--fail-on todo`), or to review or to rework (`--fail-on review`). `--verbose` prints the notes of each file. `--lang en` gives the messages in English on any command, and `PASSERELLE_LANG=en` for all of them.

## Scoped tokens, identity and audit

`PASSERELLE_TOKEN` opens the whole API. To give each client only what it needs, declare tokens in `passerelle.yaml`, with their value in `passerelle.env`:

```yaml
server:
  tokens:
    - name: ci                          # appears in the log, the audit and the metrics
      token: '${PASSERELLE_TOKEN_CI}'
      scopes: [translate, validate]
    - name: prometheus
      token: '${PASSERELLE_TOKEN_PROMETHEUS}'
      scopes: [metrics]
```

| Scope | Routes |
|---|---|
| `translate` | `/v1/translate/*`, `/v1/inventory/*`, `/v1/schema/*`, `/v1/config` |
| `validate` | `/v1/validate/sql`, `/v1/validate/vector` |
| `metrics` | `/metrics` |

`PASSERELLE_TOKEN` remains valid, with all three scopes, under the name `principal`. A token without the scope of a route gets `403`, a missing or unknown token `401`. The values are never written: the log, the audit and `/metrics` only quote the name of the token.

The service refuses to start (and `systemctl reload` refuses to reload, keeping the previous configuration) if the variable of a token is empty or missing, if two tokens have the same value or if a scope is unknown: a typo does not leave the API open. `passerelle check-config` reports a token written in clear text, but only reports, without blocking, a variable missing from the environment of the check (a CI does not know your secrets).

### Identity passed on by the reverse proxy

Behind a proxy that authenticates (oauth2-proxy, for example), the log and the audit can say **who** called, not only which token:

```yaml
server:
  trusted_proxies: [127.0.0.1]          # addresses or CIDR networks
  identity_header: X-Forwarded-User
```

```nginx
proxy_set_header X-Forwarded-User $remote_user;     # or $upstream_http_x_auth_request_user
proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
proxy_set_header X-Request-Id $request_id;
```

The identity also opens the configuration of the service in the page (tables, addresses, accounts). The proxy must therefore write the header on each request, as above: if it let the client’s own header through, anyone could claim to be authenticated.

Only the peers listed in `trusted_proxies` are believed: their identity header is used (200 characters at most), their `X-Forwarded-For` gives the address of the client (the first hop, starting from the right, that is not itself a trusted proxy), and their `X-Request-Id` becomes the identifier of the request, the one of their access log. From any other peer, these three headers are ignored: the identifier of the client is kept aside (`client_request_id`), and the audit notes `identity_untrusted` when an identity was refused. The identity is never proof of access: the token opens the routes.

### Audit log

```yaml
server:
  audit_log: /var/log/passerelle/audit.jsonl
```

One JSON line per API call (`/v1/*`) and per refusal on `/metrics`: date, `request_id`, token, identity, address of the client, action (`translate.dsl`, `validate.sql`…), status, outcome (`ok`, `refused`, `rejected`, `error`, `aborted`), verdict, duration, size of the body and its SHA-256 fingerprint cut to 16 characters, which identifies the same request without keeping it. **The content of the requests never appears in it.** Neither `/healthz`, nor the interface, nor a successful read of `/metrics` is audited.

The file is created as `0600`. The service does not start if it cannot open it. The systemd unit provided creates `/var/log/passerelle` (`LogsDirectory=`), the only folder the service can write to. For rotation, `logrotate` moves the file and asks the service to reopen it:

```
/var/log/passerelle/audit.jsonl {
    weekly
    rotate 52
    compress
    delaycompress
    missingok
    notifempty
    postrotate
        systemctl reload passerelle >/dev/null 2>&1 || true
    endscript
}
```

Without `audit_log`, the audit goes through the log of the service (`journalctl -u passerelle`), with `"msg":"audit"`.

## Security

- The service runs as a dedicated user, without capabilities or privilege escalation, with a read-only file system and a private `/tmp`.
- A seccomp filter restricts system calls to the `@system-service` group. The calls actually used, including the execution of `vector validate`, were recorded and are all covered.
- `systemd-analyze security passerelle` score: **1.2 (OK)**. The remaining points come from the job itself: network access, and the executable pages needed by the JIT of V8.
- HTTP headers: strict CSP policy (script allowed by its SHA-256 fingerprint, no `unsafe-eval`), `X-Frame-Options: DENY`, `nosniff`, `no-referrer`.
- Tokens are compared in constant time, all of them on each call, and each has a scope (`translate`, `validate`, `metrics`); the content of the requests is never written to the audit. SQL validation only accepts a single SELECT, on the tables of the configuration alone, checked with `EXPLAIN AST`, and runs with `readonly=1`, which also forbids changing the settings, including the 15 s limit.
- `passerelle.env` is only readable by root (0600): systemd reads it at startup. `vector validate` receives no environment variable of the service, secrets included.
- **Vector validation** (`/v1/validate/vector`, checks of AI help). Vector runs under the account of the service, and its output goes back to the caller: a file it read could be `/proc/<pid of the service>/environ` (API token, ClickHouse password) or a token file. The service therefore has Vector read the configuration first, without loading or executing anything (`vector convert-config`), and refuses before any validation, with the place and the reason:
  - a VRL program read from a file (`file`, `files`): the VRL goes in `source`;
  - a secrets store (`secret`), an enrichment table (`enrichment_tables`), a `lua` transform;
  - a credentials or configuration file (key ending in `_file` or `_path`, outside the certificates of a `tls` block);
  - a `data_dir` other than the temporary folder of the validation;
  - a path under `/proc` or `/sys`, a `file:` address;
  - a librdkafka option that reads a file, loads a library or runs a command (`*.location`, `plugin.library.paths`, `sasl.kerberos.kinit.cmd`…).

  The references `${…}` are worth “validation”, default value included, before Vector reads the text. These elements are validated on the machine that runs Vector (`vector validate`), or with `passerelle verify pipelines`. The TLS certificates named are read by Vector, without their content being copied: the `validate` scope should still be given to trusted callers.
- The translations made in the interface stay in the browser. Only explicit calls to the API go through the server.
- The interface loads no external resource (system fonts, no CDN): no browsing data goes to a third party.

## Operations

```bash
systemctl status passerelle
journalctl -u passerelle -f          # JSON logs, one line per request, with its request_id
sudo systemctl reload passerelle     # reads passerelle.yaml again
systemctl edit passerelle            # local overrides (port, limits…)
```

The logs keep the same shape in both languages: `"msg"` and the field names do not change, and `"msg":"requête"` is the line of a request.

### Metrics

`GET /metrics` answers in Prometheus text format, with a token of scope `metrics`. The labels are of a fixed number: an unknown route is counted under `route="autre"`, never under the requested path.

```yaml
scrape_configs:
  - job_name: passerelle
    metrics_path: /metrics
    authorization:
      credentials_file: /etc/prometheus/passerelle.token
    static_configs:
      - targets: ['passerelle.internal.example:443']
    scheme: https
```

| Family | Content |
|---|---|
| `passerelle_http_requests_total{method,route,status}` | requests served |
| `passerelle_http_request_duration_seconds{route}` | durations (histogram) |
| `passerelle_http_requests_in_flight` | requests in progress |
| `passerelle_token_requests_total{token}` | requests per token name |
| `passerelle_auth_failures_total{reason}` | refusals: `absent` (missing), `invalide` (invalid), `portee` (scope), `intersite` (cross-site) |
| `passerelle_translations_total{action,verdict}` | translations per verdict (`ready`, `review`, `todo`, `unrecognized`) |
| `passerelle_validations_total{action,result}` | validations: `valid`, `invalid`, `rejected`, `error` |
| `passerelle_validation_jobs_running`, `passerelle_validation_rejected_total` | validations in progress, refused (429) for lack of room |
| `passerelle_config_reloads_total{result}` | reloads accepted or refused |
| `passerelle_audit_events_total`, `passerelle_audit_write_errors_total` | audit |
| `passerelle_trace_spans_exported_total`, `…_dropped_total`, `passerelle_trace_export_errors_total` | export of traces |
| `process_*`, `passerelle_build_info` | memory, processor, start, version |

`server.metrics: false` removes the route. Recommended alert: `rate(passerelle_audit_write_errors_total[5m]) > 0`, because an audit that is no longer written does not show anywhere else.

### OpenTelemetry traces

```yaml
server:
  tracing:
    endpoint: http://collector:4318/v1/traces    # OTLP/HTTP, JSON
    headers:
      authorization: 'Bearer ${OTEL_AUTHORIZATION}'
    sample_ratio: 1
```

Each request gives a server span (`POST /v1/translate/dsl`), and each call to ClickHouse (SQL validation) or to Vector a child span. An incoming `traceparent` header is used: the trace continues that of the caller, who can ask not to sample. ClickHouse receives the `traceparent` of each call, to link its own traces (`system.opentelemetry_span_log`). The log line of each request carries its `trace_id`. **No span contains a query, SQL or a token.** Spans leave in batches every 5 seconds and when the service stops; a collector that is down does not disturb the service: failures are counted in `/metrics` and reported once a minute in the log.

To change the listening address, define `PASSERELLE_LISTEN=0.0.0.0:8080` in `passerelle.env`, with the mandatory token and a firewall. Without a token, the service refuses to start on an address other than the loopback, and a reload (`systemctl reload`) that would remove the last token is refused.

Uninstallation: `sudo ./install.sh --uninstall`. Add `--purge` to erase `/etc/passerelle` and the user as well.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| `glibc … is too old` | Distribution older than RHEL 8 or Debian 10. |
| The service does not start | `journalctl -u passerelle -n 50`; the `check-config` step reports an unreadable configuration. |
| `/v1/validate/vector` returns 503 | `vector` is missing: install it or set `PASSERELLE_VECTOR_BIN`. |
| `/v1/validate/sql` returns 502 | ClickHouse cannot be reached from the server (network, TLS, firewall). |
