# AI help

[Version française](AI-HELP.md)

> The model proposes, Passerelle judges, a person accepts, Git remembers.

When a translation is stuck, AI help asks a language model for what the engine could not produce. Passerelle then judges the proposal, before you accept it. A proposal is never a translation: at best it is “to review”, never “ready”.

An accepted proposal is written to the `ai-help/` folder of the repository and is then replayed **without a model**: generating it depends on the model, applying it never does.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/ai-help-en-dark.gif">
  <img src="assets/ai-help-en-light.gif" width="100%" alt="Demo of AI help: a query with more_like_this is stuck; the button “✦ AI help · 1” opens the panel, which first shows what would be sent to the model, masked; the proposal passes the guard, the searched value is restored after the checks, and once accepted the line turns green while the verdict stays “to review”">
</picture>

<sub>The demo uses a scripted model.</sub>

Contents: [Configuration](#configuration) · [Proposals](#proposals-what-is-sent-the-checks-the-api) · [In the interface](#in-the-interface) · [Versioned acceptances](#versioned-acceptances-the-ai-help-folder) · [Evaluation](#evaluation) · [Deployment](#deployment) · [Options](#options-esql-and-eql-log-to-vector-mcp) · [Gaps](#gaps)

## Configuration

The model is configured in the `ai_help` section of `passerelle.yaml`, or on the **Settings** page of the interface (section “AI help”, after Vector), which exports it to the same file. The service never contacts an address that comes from the browser or from an API call: only **its own** configuration counts. Otherwise, a client could aim at an address of its own and collect the token.

```yaml
ai_help:
  enabled: true
  endpoint: https://llm.internal.example/v1  # http:// is only allowed on the loopback (local model, tests)
  api: openai                                # openai (vLLM, llama.cpp, LM Studio, LiteLLM, providers) | ollama
  model: qwen3-coder-30b                     # exact name the service expects
  model_token: ${PASSERELLE_MODEL_TOKEN}     # a reference; optional on the loopback only
  model_token_file: ''                       # wins over model_token (Docker or Kubernetes secret, systemd LoadCredential)
  auth_header: Authorization                 # or X-API-Key, api-key…
  auth_scheme: Bearer                        # empty if the header carries the raw key
  headers: {}                                # fixed headers; secret values as ${VARIABLE}
  tls: { ca_file: '', crt_file: '', key_file: '', server_name: '' }
  proxy: ''                                  # empty: direct; env: HTTPS_PROXY/NO_PROXY; or a URL
  connect_timeout: 10
  timeout: 120
  context: 32768
  max_output_tokens: 2048
  temperature: 0
  seed: 7
  reasoning: false
  structured_output: auto                    # auto | json_schema | json | none
  concurrency: 2
  requests_per_minute: 0
  tokens_per_day: 0
  retries: 2
  max_attempts: 3
  data:
    domains: [dsl, kibana, grafana, watcher, logstash, ingest, schema, analyzers]   # logs is absent: it would send log lines
    literals: mask                           # mask | keep
    redact: [ipv4, ipv6, email, url_credentials, jwt, api_keys, long_secrets]
    schema: table                            # table | none
    max_request_bytes: 32768
  audit: { requests: digest }                # none | digest | full
  profiles: {}                               # named profiles, same keys, inherited from the base profile
  routes: {}                                 # slot → profile (e.g. ch.statement: reasoning)
  auto: on-open                              # never | on-open | always
  apply: manual                              # manual | confirmed
  cache_dir: ''
```

The variables `PASSERELLE_MODEL_ENDPOINT`, `PASSERELLE_MODEL` and `PASSERELLE_MODEL_TOKEN` win over the file. On the command line: `--model-endpoint`, `--model`, `--model-token-file`. There is **no** `--model-token`, which would be visible in `ps` and in the shell history. The former section `assist.model` is read with a warning until version 2.0.

**Remote model (default).** `https://` and a token. A private authority is declared with `tls.ca_file`, a client certificate with `tls.crt_file` and `tls.key_file`. There is no option to turn off TLS verification.

**Local model (tests).** Ollama or llama.cpp on the machine that runs Passerelle: `endpoint: http://127.0.0.1:11434`, `api: ollama`, without a token. `http://` is only allowed on the loopback (`127.0.0.1`, `::1`, `localhost`). This case weakens no guarantee of the remote case.

### Startup checks

When `ai_help.enabled` is true, the service refuses to start, or to reload its configuration on `SIGHUP`, if one of these checks fails. The message gives the fix. `passerelle check-config` runs the same checks and exits with code 1.

| Refusal | Why |
|---|---|
| unreadable endpoint, with a credential or a query string | a token never goes through the address |
| `http://` outside the loopback | the token and the requests would travel in clear text; a TLS proxy in front of the model costs little |
| no token outside the loopback | |
| `model_token_file` unreadable, empty, or readable by others than the account of the service | `chmod 600` |
| `tls.crt_file` without `tls.key_file`, or the reverse; an unreadable TLS file | |
| `max_output_tokens` ≥ `context` | the request would have no room left |
| route to a missing profile, unknown key in a profile, value outside its list | |

Warnings: a token written in clear text in the YAML (a refusal with `check-config --strict`), `data.literals: keep`, `audit.requests: full`.

### Diagnosis

```
$ passerelle ai-help doctor --lang en
default: openai · qwen3-coder-30b · llm.internal.example
✓ Configuration readable, nothing refused
✓ DNS           llm.internal.example → 10.20.0.14 (3 ms)
✓ TCP           10.20.0.14:443 (2 ms)
✓ TLS           TLSv1.3, issued by Internal CA, expires in 211 days (11 ms)
✓ Token         accepted (40 ms)
✓ Model         qwen3-coder-30b present
✓ Test          valid response, 1.9 s, 214 + 38 tokens, 20 tokens/s, structured (json_schema) output
```

Exit codes: 0, 1 if a step fails, 2 if a warning remains with `--strict`. `--format json` returns the structured result, `--profile NAME` diagnoses a named profile. The service runs the same diagnosis in the background when it starts, without waiting, then every 5 minutes. Its result is in `GET /v1/ai-help/status`, which requires a token of scope `ai_help`. On the Settings page, “Test the connection” shows it, and says when the values of the page differ from those of the service.

### The client

The client is written on `node:https`, without an SDK or a runtime dependency.

- Protocols: `openai` (`/v1/chat/completions`, `/v1/models`) and `ollama` (`/api/chat`, `/api/tags`).
- **Token**: in the configured header, never in the address. The token file is read again on each call, which allows a rotation without a restart.
- **Output**: constrained when the service supports it (`json_schema`, otherwise `json`); `auto` probes once per service and per model, with tolerant parsing as a fallback.
- **Ollama**: the context window is sent in `num_ctx` on each call; without it, Ollama truncates without warning. Constrained output and reasoning exclude each other: with `reasoning: true`, the output is free and parsed.
- **Timeouts**: separate connection timeout and total timeout.
- **Retries** on 429, 502, 503, 504 and cut connections, with exponential waiting and `Retry-After`.
- **Safeguards**: no redirect followed, content type checked, response capped at 4 MiB, never any `tools` sent. The context window is checked **before** sending.

## Proposals: what is sent, the checks, the API

### What is sent to the model

For each gap, Passerelle prepares a request that contains:
- the contract of the slot;
- the columns of the **only** table concerned;
- the CTE `base` for a whole query;
- the reason given by the translator, two or three examples, and the **masked** source.

Masking follows these rules:
- **Literals** (searched terms, values): they become typed ClickHouse parameters `{p1:String}`. The model copies them as they are, and their value comes back through `chStr` **after** the guard. With `data.literals: keep`, they are sent in clear text, which a warning reports.
- **Patterns** (regexp, wildcard, grok): they are kept, because the model has to read them, but filtered (`data.redact`).
- **Sensitive values** (IPv4, IPv6, emails, URL credentials, JWT, API keys, long secrets): `redact` replaces them with dummy values of the same shape (`192.0.2.1`, `utilisateur1@exemple.invalid`), restored after the guard.

The request is capped (`data.max_request_bytes`). It never contains data from an index, configuration or a secret.

The instructions given to the model are written in French whatever your language, so that changing the language does not change what it proposes. Its assumptions and its explanations come back in your language.

`POST /v1/ai-help/preview` and `passerelle ai-help propose … --dry-run` show the masked request, without sending anything.

### The answer

`{ "status": "ok" | "impossible", "code": "…", "assumptions": ["…"] }`. The model is not asked how confident it is: the checks judge.

### The checks

| Step | SQL | VRL | `input.fix` |
|---|---|---|---|
| Guard | an expression, or a `SELECT` on `base` only; columns of the schema; refuses table functions and external access (`url`, `file`, `s3`, `remote*`, `mysql`, `postgresql`, `executable`, `input`, `dictGet`…), `SETTINGS`, `FORMAT`, `INTO OUTFILE`, `system.*`, `sleep*`, semicolons and comments | refused functions (`get_env_var`, `get_secret`, `http_request`, `dns_lookup`…), `$…` interpolation | same format as the input |
| Compilation | `clickhouse local`, empty tables created from `clickhouse.columns`, `EXPLAIN PLAN`; never the production ClickHouse | `vector validate` | the engine translates it |
| Execution | `clickhouse local` on 200 synthetic rows drawn from the types (`generateRandom`, fixed seed) | replay of a sample: `passerelle assist --sample`, `verify pipelines` | — |
| Bench | comparison with Elasticsearch: not run by AI help yet | | |

Each check can return its error to the model for the next attempt (`max_attempts`). The states of a gap follow the order proposed → guarded → compiled → executed, or end as refused, impossible or unavailable (explanation only, quota, unreachable service). The interface and the command line show them in your language; the API and the files keep one form, in French: `proposée`, `gardée`, `compilée`, `exécutée`, `refusée`, `impossible`, `indisponible`.

`clickhouse local` is given by `PASSERELLE_CLICKHOUSE_LOCAL` (“/path/clickhouse local”). Without it, or without a declared schema, the compilation is noted as “not run” with its reason, and only the guard has judged.

### Orchestration

- **One job per request**, and one attempt per gap in the job.
- **Translated again by the service**: the service translates the input itself and computes the gaps again. It does not believe a gap sent by the client.
- **Configuration of the browser** (`engine_config`): it is reduced to an allow list (schema, mappings, generation options), without any address, account or secret.
- **Computed outside the main loop**: the translation and the masking go through a small computing pool (`worker_threads`, or a child process for the standalone binary), with a time limit and a memory limit. `/healthz` never waits.
- **Queue and quotas**: concurrency per profile (`concurrency`), bounded queue (429), `requests_per_minute`, `tokens_per_day`, cancellation.
- **Content-addressed cache** (fingerprint of the gap, profile, model, template version), in memory and in `cache_dir`.
- **Ruby**: a `ruby` filter that the rules of `passerelle assist` can read is proposed without calling the model.

### API

Every route requires a token of scope `ai_help`. None takes a model address: an `endpoint` field slipped into a body is ignored.

| Method | Route | What it does |
|---|---|---|
| GET | `/v1/ai-help/status` | diagnosis, use of the day, profiles (without secrets) |
| POST | `/v1/ai-help/preview` | masked request, nothing sent |
| POST | `/v1/ai-help/jobs` | `{ domain, input, options, engine_config, holes?, vary?, consent? }` → `202 { job }` (`consent: "lines"` for Log to Vector) |
| GET | `/v1/ai-help/jobs/{id}` | state and proposals |
| GET | `/v1/ai-help/jobs/{id}/events` | SSE: `stage`, `token`, `check`, `result`, `done` (resumes with `Last-Event-ID`) |
| DELETE | `/v1/ai-help/jobs/{id}` | cancellation |
| POST | `/v1/ai-help/explain` | free-text explanation (SSE), never applicable code |
| POST | `/v1/ai-help/check` | `{ domain, input, options, hole, code }`: checks code edited by hand (same checks, without calling the model) |
| POST | `/v1/ai-help/intent` | `{ text }`: the section of the interface that handles a request typed on the home page → `{ destination, confidence, reason, local }` (see [The home page](#the-home-page)) |

`POST /v1/ai-help/jobs` also accepts `vary` (integer, 1 to 20): “Another proposal”. The cache is bypassed, the seed shifted by as much and the temperature raised to at least 0.4.

Behind a reverse proxy, the SSE stream must not be buffered. The service sends `X-Accel-Buffering: no` (nginx), and a comment every 15 s.

### On the command line

```
passerelle ai-help propose dsl queries/ --dry-run        # what would be sent, masked, without sending
passerelle ai-help propose dsl queries/ --out help/      # judged proposals, one JSON report per input
```

Exit codes: 0 if each gap that can be sent has a guarded proposal, 2 if at least one gap is refused or impossible, 1 on error.

### Observability

- **Metrics**:
  - `passerelle_ai_help_jobs_total{domain,slot,outcome}`;
  - `passerelle_ai_help_upstream_seconds{profile}`;
  - `passerelle_ai_help_upstream_errors_total{class}`;
  - `passerelle_ai_help_tokens_total{profile,direction}`;
  - `passerelle_ai_help_budget_remaining{profile}`;
  - `passerelle_ai_help_tls_expiry_seconds{profile}`;
  - `passerelle_ai_help_cache_hits_total`.
- **Audit log**: one line per call to the model. It gives the calling token, the profile, the host, the domain, the slot, the fingerprint of the gap, the size and SHA-256 of the request, the tokens, the duration and the outcome. The content only appears with `audit.requests: full`.

## In the interface

AI help is used in the page served by `passerelle serve`. The standalone file (`dist/passerelle.html`) has no service behind it: its button leads to the AI help section of the Settings page, which says how to start one.

### The button and the panel

- **The button “✦ AI help · N”** sits in the verdict banner of each translation tab, with the number of open gaps and a dot for the state of the model (green: reachable, orange: to review, red: failed, grey: token to enter). On an “unrecognized” verdict, it offers to explain or fix the input.
- **The module is served separately** (`GET /ui/aihelp.js`, allowed by its fingerprint in the CSP of the page) and loaded on the first click: the page only grows by the starter, less than 2 KB.
- **The API token** (scope `ai_help`) is entered in the panel when the service asks for it. It stays in memory, never in the storage of the browser.
- **Before the first request of the session**, the panel shows what would be sent, masked, and waits for “Send to the model”. After that, with `auto: on-open`, opening the panel starts the proposals.
- **One card per gap**: the source, the proposal, the values restored after the checks (`p1 = …`), the ladder of checks (Guard, Compilation, Execution, Bench), the reason why a check was not run, the assumptions of the model, the number of attempts and the model. Actions: Accept (⏎), Another proposal (R), Edit (E), Dismiss, Explain, See what is sent. Shortcuts can be turned off at the bottom of the panel.
- **Edit** opens the proposal for editing; the edited code goes through the same checks (`POST /v1/ai-help/check`).
- **Kibana**: the panel opens on the list of what is blocked in the export, sorted by number of objects unblocked, with the filters All, To propose, To read, Accepted, and “Propose all”.
- **On a phone**, the panel becomes a sheet at the bottom of the screen.

### An accepted proposal

- It replaces the marker in the generated code. The line turns green, followed by its state: `/* ✦ AI · gardée */` (guarded).
- The verdict stays “to review” at best: the note of the gap goes from “to rework” to “to review”, and the banner says how many elements come from AI help.
- A corrected input (`input.fix`) replaces the one in the editor. The engine then translates it, never the model.
- The engine applies it (`aihFill`), as in the CLI and the API: guard replayed, values taken from the input.
- **“Export ai-help/”**, at the bottom of the panel, downloads the acceptances of the page as an archive: the `ai-help/` folder to add to the repository (see [Versioned acceptances](#versioned-acceptances-the-ai-help-folder)). Nothing is kept in the browser.

### The home page

The page opens on a short search bar: one line, 100 characters at most, letters, digits and simple punctuation. It suggests ready-made sentences, each tied to its section, and also routes a free sentence. The routing is **local** (`src/engine/intent.js`): weighted vocabulary, typos, direction of the sentence (“into SQL” names the target, “Kibana” the source). Pasted content does not enter the bar: once recognized, it can open in its own section. All of this also works in the standalone file.

When the routing hesitates, the served page offers **“Ask AI help”**, only if the user asks for it:

- only the sentence is sent, masked according to `ai_help.data.redact`, with the limit and the characters of the bar: beyond that, 413; a character that the bar removes (angle brackets, braces, straight quotes…), 400. Recognized content (query, pipeline, log) is refused (400) and never sent;
- the model chooses in the **closed list** of destinations, or `none`. Any other answer is refused (502): no free chat;
- the suggestion is shown with its reason and its confidence, and is only followed after Enter or a click;
- the quota (`requests_per_minute`), the budget of the day (`tokens_per_day`), the metrics and the audit log (`action: ai-help.intent`) are those of the jobs.

### Settings page

The AI help section exports the `ai_help` section of `passerelle.yaml`. A token in clear text is refused on the spot: only a `${VARIABLE}` reference is kept. When the page is served by the service, the section offers “Test the connection”. The diagnosis describes the configuration **of the service**, to compare with the one the page exports, and the service never takes another.

## Versioned acceptances: the ai-help/ folder

> Generating depends on the model; applying never does.

An accepted proposal becomes a YAML file in the `ai-help/` folder of the repository, read in code review like the rest, and replayed by the CLI, the API and the interface **without a model or a network**.

```yaml
# ai-help/dsl/queries/errors_5xx.json/more_like_this-fed02834ef99.yaml
version: passerelle.ai-help/v1
hole:
  domain: dsl
  source: queries/errors_5xx.json
  kind: more_like_this
  slot: ch.bool
  fingerprint: sha256:fed02834ef99…
proposal:
  code: "positionCaseInsensitive(message, {p1:String}) > 0"
  parameters:
    p1: from_source
  assumptions:
    - "more_like_this approximated by a search for the phrase"
  masking: { literals: mask, redact: [ipv4, email, …] }
  origin: { prompt: ch.bool@1, at: …, profile: default, host: llm.internal.example, model: qwen3-coder-30b }
evidence: { state: exécutée, guard: ok, compile: ok, execute: ok, bench: non jouée }
review:
  note: ""
```

The values of `evidence` are the same in both languages (`exécutée`: executed, `non jouée`: not run), so an acceptance written in one language is replayed in the other.

- **Applied by fingerprint**: the acceptance fills the gap that has its fingerprint. The fingerprint covers the canonical form of the fragment, the slot, the table, its columns and the version of the contract: a modified source or schema changes it.
- **Stale**: its source is translated, but no longer has this gap as it was. The gap is “to rework” again. **Orphaned**: its source no longer exists.
- **The guard is replayed** each time it is applied. A file edited by hand, or slipped into a contribution, bypasses nothing: it is refused, and nothing is applied.
- **The values stay in the source**: `{p1:String}` is tied to the value of the input, masked as it was when sent (`masking`). They are never copied into the file.
- **A corrected input** (`input.fix`) is never applied without a click.
- The path `ai-help/<domain>/<source>/<kind>-<fingerprint>.yaml` is only a way to store it: the fingerprint names the gap.

### Command line

```
passerelle ai-help propose dsl queries/ --out proposals/          # judged proposals, one report per input
passerelle ai-help accept proposals/ --into ai-help/              # those guarded or better become acceptances
passerelle ai-help accept proposals/ --into ai-help/ --only executed
passerelle ai-help check ai-help/ --fail-on stale,orphan          # applicable, stale, orphaned or refused
passerelle dsl2sql queries/ --ai-help ai-help/ --fail-on todo     # replayed without a model, guard included
passerelle dsl2sql queries/ --ai-help ai-help/ --fail-on stale    # fails if an acceptance is stale or refused
passerelle ai-help propose dsl queries/ --ai-help ai-help/        # gaps already accepted are not sent again
```

`--ai-help` works with every translation command (`dsl2sql`, `ls2vector`, `ingest`, `log2vector`, `schema ddl`, `schema analyzers`, `kibana`, `grafana`, `watcher`). `propose`, `check` and these commands discover the inputs in the same way: same extensions, `passerelle.yaml` and `ai-help/` left out, a `pipelines.yml` translated as a whole with its files, the ingest pipelines, schema documents, Kibana exports and watches of a folder read together.

### In continuous integration

[`deploy/ci/ai-help.en.yml`](../deploy/ci/ai-help.en.yml) is an example of a workflow for the repository that holds your queries and pipelines. It checks the acceptances (`check --fail-on stale,orphan`), then translates with `--ai-help ai-help/ --fail-on todo`. It has no model, no secret and no network.

### API and service

- **Per request**: an envelope `{ "ai_help": { "input": <input>, "accepted": [ <acceptance>, … ] } }` on the routes `/v1/translate/*`, `/v1/schema/*` and `/v1/inventory/kibana`. The response returns `ai_help: { holes, filled, refused, stale }`. An attached acceptance is stale when its gap is not in the input.
- **For every translation of the service**: `ai_help.accepted_dir` (for example `/etc/passerelle/ai-help`), read at startup and on each reload. An unreadable file is left out and reported. The model is not needed: `ai_help.enabled` can stay `false`.

## Evaluation

```
passerelle ai-help eval [--profile NAME]... [--out FOLDER] [--max-tokens N] [--min-rate 0.6] [--min-confirmed 0.5]
```

- **Real gaps**: `more_like_this`, `scripted_metric`, a pipeline with a deep path, a Painless script, a `ruby` filter.
- **Synthetic gaps**: the engine hides a clause it can translate (`term`, `range`, `match`, `prefix`, `exists`, `terms`, `wildcard`, `match_phrase`). The model fills it, and the bench compares the proposal with the SQL of the engine: same SQL, or same result row by row on a synthetic dataset (`clickhouse local`), hence “confirmed” or “different”.
- **Report** per profile and per slot (`ai-help-eval.json`, `ai-help-eval.md`): rate guarded, compiled, executed, confirmed; attempts; p50 and p95 latency; tokens.
- **Exit codes**: 0; 2 below a threshold (`--min-rate` for the guarded rate, `--min-confirmed` for synthetic gaps); 1 on error. `--max-tokens` bounds the cost.
- **Workflow** [`.github/workflows/ai-help-eval.yml`](../.github/workflows/ai-help-eval.yml): every week or by hand, on `main` only, in the protected environment `ai-help-eval`, which holds the secrets of the model (`PASSERELLE_MODEL_ENDPOINT`, `PASSERELLE_MODEL`, `PASSERELLE_MODEL_TOKEN`). External contributions never have access to them. The report is attached as an artifact, and `AI_HELP_MIN_RATE` (a variable of the environment) sets the regression threshold.
- **Local model**: `npm run test:ai-help:local` runs the diagnosis then the evaluation against `deploy/model/local` (Ollama on `127.0.0.1:11434`). If it cannot be reached, the bench declares itself “skipped”.

## Deployment

The token of the model always goes through a file, never through an environment variable or a command-line option. A token file readable by other accounts is refused. The group is accepted if it is that of the service (Kubernetes secret mounted as `0440` with `fsGroup`).

| Target | Files | Token of the model |
|---|---|---|
| systemd | `packaging/ai-help.conf`, installed in `/usr/local/share/doc/passerelle/` | `LoadCredential=model_token:…`, and `model_token_file: ${CREDENTIALS_DIRECTORY}/model_token`; cache in `CacheDirectory=passerelle` |
| Image | `docker build --target ai-help -t passerelle:ai-help .` | adds `clickhouse local` (binary of the official image, to be pinned by its fingerprint: `--build-arg CLICKHOUSE_IMAGE=…@sha256:…`) and Vector (archive checked by SHA-256) |
| Docker Compose | [`deploy/docker/`](../deploy/docker/) | secret as a file (`/run/secrets/model_token`) |
| Kubernetes | chart [`deploy/helm/passerelle`](../deploy/helm/passerelle/) (`aiHelp.enabled: false` by default) | `Secret` mounted as a file; outgoing `NetworkPolicy` limited to DNS, the model service, Elasticsearch and ClickHouse |
| Reference model | [`deploy/model/`](../deploy/model/) | Ollama behind a TLS proxy (Caddy) that requires a token; versioned `Modelfile` (`num_ctx`, temperature 0, seed) |
| Local model (tests) | [`deploy/model/local/`](../deploy/model/local/) | none: `http://127.0.0.1:11434`, allowed because it is on the loopback |

```bash
helm install passerelle deploy/helm/passerelle \
  --set lang=en \
  --set apiToken.existingSecret=passerelle-api \
  --set aiHelp.enabled=true --set aiHelp.endpoint=https://llm.internal.example --set aiHelp.model=qwen3-coder-30b \
  --set aiHelp.tokenSecret.name=passerelle-model
```

### Traces

With `server.tracing` (OTLP/HTTP collector), each call to the model is a span `chat <model>` that follows the GenAI conventions of OpenTelemetry: `gen_ai.operation.name`, `gen_ai.provider.name`, `gen_ai.request.model`, `gen_ai.response.model`, `gen_ai.usage.input_tokens` and `output_tokens`, `server.address`. Each check has its span: `ai_help.guard`, `ai_help.compile`, `ai_help.execute`, `ai_help.bench`, and `vector.validate`. The content of a request never appears in them.

## Options: ES|QL and EQL, Log to Vector, MCP

### ES|QL and EQL, to a “reasoning” profile

The detection rules, searches and Lens visualizations written in ES|QL or EQL become `ch.statement` gaps: a `SELECT` that reads the CTE `base`, which is the table of their indexes, with its columns. The code of the query is sent, its literals masked, with examples in the same language. An accepted proposal is added to the object of the inventory, with its CTE.

These queries often need more reasoning. Routes accept a kind of gap, in addition to a slot:

```yaml
ai_help:
  profiles:
    reasoning: { model: qwen3-235b-a22b-thinking, reasoning: true, timeout: 600, max_output_tokens: 8192 }
  routes: { esql: reasoning, eql: reasoning }   # the kind first, then the slot (ch.statement…)
```

### Log to Vector

When no format reads a log, the `vrl.parse` gap has its place in the VRL, right after the failure mark: `# TO REWORK: unrecognized lines — ✦ AI help h1`. The proposed block splits `.message` and, if it succeeds, erases the mark. The lines would be sent to the model, masked (addresses, emails, secrets replaced). Two agreements are therefore needed:

- **the operator** adds `logs` to `ai_help.data.domains` (absent by default);
- **the user** agrees to each request: a box “I agree to send them” in the panel, `consent: "lines"` in the API, `--consent lines` on the command line. The preview (`--dry-run`, “See what is sent”) sends nothing and does not ask for it.

### MCP server

```
passerelle mcp [--config FILE]
```

An [MCP](https://modelcontextprotocol.io) server on standard input and output (JSON-RPC 2.0, without an SDK), for an agent that makes its own proposals:

- **`passerelle_holes`**: the gaps of a translation, with the slot and its contract, the table and its columns, the source and its masked form (`{pN:String}`), the fingerprint;
- **`passerelle_check_proposal`**: code proposed for a gap, checked like a proposal of AI help (guard, compilation, execution). If it passes, the tool returns the YAML acceptance to write in `ai-help/`.

No model is called: the agent proposes, and Passerelle judges.

```json
{ "mcpServers": { "passerelle": { "command": "passerelle", "args": ["mcp", "--config", "passerelle.yaml", "--lang", "en"] } } }
```

## Gaps

A **gap** is an element a translator could not produce, where it counts an element “to rework”. Each translation returns its gaps: `holes` in the engine, and `ai_help.holes` in the responses of the API `/v1/translate/*`, `/v1/schema/*`, `/v1/inventory/kibana` and `/v1/translate/watcher`.

```json
{
  "id": "h1",
  "domain": "dsl",
  "kind": "more_like_this",
  "slot": "ch.bool",
  "assist": "model",
  "source": { "more_like_this": { "fields": ["message"], "like": "timeout" } },
  "reason": "The “more_like_this” clause has no automatic equivalent in SQL.",
  "context": { "table": "logs.events", "columns": {}, "cte": "", "neighbours": "" },
  "marker": "throwIf(1, 'Passerelle: more_like_this to translate') /* ✦ AI help h1 */",
  "fingerprint": "sha256:…"
}
```

| Field | What it is |
|---|---|
| `kind` | The kind of blocker: `more_like_this`, `scripted_metric`, `ruby`, `painless`, `esql`… |
| `slot` | The slot to fill, and therefore the contract of the answer (table below). |
| `assist` | The sorting: `model` (the model can propose), `rules` (rules of Passerelle can do it), `explain` (explanation only), `none` (nothing to propose: the input itself is wrong). |
| `source` | The original fragment: the clause, the aggregation, the code of the script. |
| `context` | What the slot needs, and nothing more: the table, its columns alone, the CTE `base` for a whole query. |
| `marker` | The exact text left in the output, with its anchor `✦ AI help hN`. A proposal replaces this text, never a text found with a regular expression. |
| `fingerprint` | The SHA-256 fingerprint of the canonical form of the source, the slot, the table, its columns and the version of the contract. Indentation or the order of the keys do not change it, nor does the language; a change of schema does. |

### Slots

| Slot | What the answer must be |
|---|---|
| `ch.bool` | a ClickHouse Boolean expression |
| `ch.expr` | a ClickHouse expression of the expected type |
| `ch.agg` | a ClickHouse aggregate expression |
| `ch.statement` | a single `SELECT` that only reads the CTE `base` provided |
| `ch.type` | a ClickHouse type (and its codec, if any) |
| `vrl.block` | a VRL block for a `remap` transform |
| `vrl.parse` | a VRL block that splits `.message` |
| `input.fix` | the corrected input, in the same format, which the engine then translates: the engine produces the translation, never the model |

### In the generated code

The code keeps its marker, followed by the anchor:

```sql
WHERE throwIf(1, 'Passerelle: more_like_this to translate') /* ✦ AI help h1 */
  AND service = 'api'
```

```yaml
# TO TRANSLATE: filter ruby, line 17 of the Logstash pipeline · ✦ AI help h1
#   event.set('computed', event.get('[body][items][qty]').to_i * 2)
```

An aggregation or a pipeline that is not translated used to leave no SQL. It becomes an explicit statement under its title, which stops on `throwIf` and reads the CTE `base` (the common filter), as the `ch.statement` contract requires:

```sql
-- pipeline max_bucket: to rework (h1)
WITH base AS (
    SELECT * FROM logs.events WHERE status >= 400
)
SELECT throwIf(1, 'Passerelle: pipeline max_bucket to translate') /* ✦ AI help h1 */;
```

In the interface, the line of a gap is underlined in the generated code, with the reason of the translator on hover, and the button “✦ AI help · N” of the banner counts the open gaps.

### An input that Elasticsearch would refuse is not a gap

A query that Elasticsearch itself refuses (HTTP 400) is “unrecognized”: there is nothing to translate. For example: an unknown or invalid sort path (`svc>absent`, `f>_count`, a multi-value metric without its key), a malformed `query_string`, a nested `global` aggregation, an unknown interval, an unknown sort direction or mode. AI help proposes no translation there: it proposes to fix the input (`input.fix`), which the engine then translates.

### By tab

| Tab | Gaps | Slots | Sorting |
|---|---|---|---|
| Queries | untranslated clauses (`more_like_this`, script…), aggregations and pipelines without an equivalent, `script_fields`, scripted sorts, runtime fields | `ch.bool`, `ch.expr`, `ch.agg`, `ch.statement` | unreadable Lucene interval, `query_string` nested too deep: `none`; `terms` lookup, `geo_distance` on an attribute: `explain` |
| Log to Vector | lines that no format reads | `vrl.parse` | left out by default of what is sent to the model; with `logs` in `data.domains`, each request asks for the user’s consent |
| Ingest › Elasticsearch | Painless, processors without an equivalent | `vrl.block` | option missing or refused by Elasticsearch: `none`; missing called pipeline: `explain` |
| Ingest › Logstash | `ruby`, plugins without an equivalent | `vrl.block` | Ruby that the rules can read: `rules` |
| Kibana | ES\|QL, EQL (on the table of their indexes), time shift, unknown Lens metric, and the DSL gaps of each panel | `ch.statement`, `ch.agg`… | Vega, Maps: `explain` |
| Other › Grafana | untranslated panel query (DSL gaps) | as for the DSL | |
| Other › Watcher | scripted condition and transform, and the DSL gaps | `ch.bool`, `ch.expr` | `http` input, chained input: `explain` |
| Other › Schema | mapping type without a direct equivalent (`percolator`, `join`…) | `ch.type` | |
| Other › Analyzers | analyzer or filter without an equivalent | `ch.expr` | language, stemming, dictionary: `explain` |
| All | unreadable input (“unrecognized” verdict) | `input.fix` | never applied without a click |

Kibana, Watcher and Grafana gather their gaps by fingerprint: a gap shared by several objects is handled only once, and the list is sorted by number of objects unblocked (`objects`, `occurrences`).
