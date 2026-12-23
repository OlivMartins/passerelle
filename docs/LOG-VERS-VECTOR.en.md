# Log to Vector: from a log sample to a VRL pipeline

[Version française](LOG-VERS-VECTOR.md)

You have logs, and no pipeline yet. Paste a few lines in the **Log to Vector** section of the interface (or give the file to `passerelle log2vector`, or to `POST /v1/translate/log`). Passerelle recognizes the format, writes the VRL program that splits each line into typed and named fields, and a complete Vector configuration whose **unit tests replay your lines**. `vector test` then checks, field by field, each value that Passerelle announces.

Nothing leaves the browser: the analysis is local, like the other translations.

## What Passerelle recognizes

The format is chosen from the sample: the one that reads the most lines wins, and the “Notes” tab names the other possible formats. The “Format” menu of the interface (`--log-format` on the command line, `log_format` in the API) imposes a format when detection hesitates.

| Family | Format | Identifier | Sample |
|---|---|---|---|
| Web | HTTP access log, `combined` or `common` (nginx, Apache), with `X-Forwarded-For` and duration at the end of the line | `combined` | `nginx_acces.log`, `nginx_main_xff.log`, `apache_acces.log` |
| Web | nginx error log (client, server, request, upstream, Host) | `nginxError` | `nginx_erreur.log` |
| Web | Apache httpd error log (module, PID, thread, client, AH code) | `apacheError` | `apache_erreur.log` |
| Java | Logback or Log4j 2, `date [thread] LEVEL logger - message` | `javaThreadFirst` | `java_logback.log` |
| Java | Log4j 2 or Logback, `date LEVEL [thread] logger - message` | `javaLevelFirst` | — |
| Java | Spring Boot, default format (with or without an application name) | `springBoot` | `java_spring_boot.log` |
| Python | `logging`, `date - logger - LEVEL - message` | `pythonDash` | `python_logging.log` |
| Python | `logging.basicConfig`, `LEVEL:logger:message` | `pythonBasic` | — |
| Python | Gunicorn | `gunicorn` | `python_gunicorn.log` |
| Go | standard `log` package (with or without file:line) | `goStd` | `go_std.log` |
| Go | klog or glog (Kubernetes), structured messages included | `klog` | `kubernetes_klog.log` |
| Go | zap on the console (OpenTelemetry collector, its JSON fields at the end of the line) | `otelZap` | `otel_collector.log` |
| Platform | Elasticsearch 7 and earlier (text) | `elasticsearchText` | `elasticsearch_texte.log` |
| Platform | Apache Kafka (log4j, `[date] LEVEL [component] message (class)`) | `kafka` | `kafka_server.log` |
| Platform | ClickHouse, server log (thread, query identifier) | `clickhouse` | `clickhouse_serveur.log` |
| Platform | HashiCorp hclog: Nomad, Vault, Consul (key=value pairs included) | `hclog` | `nomad.log`, `vault_serveur.log` |
| Linux | BSD syslog: `/var/log/messages`, `syslog`, `auth.log`, `kern.log` (optional PRI) | `syslog3164` | `syslog_messages.log`, `syslog_kern.log` |
| Linux | RFC 5424 syslog (structured data kept as is) | `syslog5424` | `syslog_rfc5424.log` |
| Linux | Syslog with ISO 8601 timestamps: recent rsyslog, `journalctl -o short-iso` | `syslogIso` | `syslog_iso.log`, `journald_short_iso.log` |
| Linux | Kernel (`dmesg`) | `dmesg` | `dmesg.log` |
| Linux | auditd (`audit.log`) | `auditd` | `auditd.log` |
| Objects | JSON, one object per line: Elasticsearch 8 and ECS, Go zap and slog, pino, Logback (logstash-logback-encoder), python-json-logger, hclog with `-log-json` (Nomad, Vault), Vault audit, ClickHouse in JSON, `journalctl -o json`, Docker `json-file` | `json` | `elasticsearch_json.log`, `go_zap_json.log`, `node_pino.log`, `nomad_json.log`, `vault_audit.log`, `clickhouse_json.log`, `journald_json.log`, `docker_json.log` |
| Objects | logfmt (Go slog in text, Prometheus, Loki…) | `logfmt` | `go_logfmt.log` |
| Fallback | A timestamp and a level at the start, the rest as the message: “to review” | `generic` | — |

The samples are in [`examples/logs`](../examples/logs); ten of them are offered by the “Load an example” menu. A log that no format reads (`inconnu.log`) gives a “to rework” pipeline that keeps the message as is.

In an object (JSON, logfmt), the usual keys are recognized by their name and type: timestamp (`@timestamp`, `time`, `ts`, `date_time`, `__REALTIME_TIMESTAMP`…, as ISO 8601 text or as Unix seconds, milliseconds, microseconds), level (`level`, `log.level`, `@level`, `severity`, the numeric levels of pino and the `PRIORITY` of journald), message, logger, thread, `caller` of zap (file and line), trace and span, error and stack trace, host, service, PID. The other keys are kept: as attributes with dotted keys (OpenTelemetry) or at the root (ECS).

## What the pipeline writes

- **An exact split.** `parse_regex` with the expression of the format, or `parse_json` and `parse_logfmt`. Each field is typed: integers (`to_int`), floats, timestamps (`parse_timestamp` with the strptime format of the line), text. A “-” in an access log or in syslog means “missing”: the field is not written.
- **No lost event.** A line in another format goes through the pipeline marked (`attributes."log.parse.error"` in OpenTelemetry, the tag `_vrl_parse_failure` and `error.message` in ECS). The VRL follows the typing rules of Vector 0.59: every fallible call is handled.
- **Dates without a time zone** are read in the chosen time zone (UTC by default, to be changed if the server writes in local time): the `timezone` parameter of `parse_timestamp`. This is a “to review” note.
- **Dates without a year** (BSD syslog, klog) take the current year, or the previous one if the date falls more than a day in the future (a December log read in January). The tests then check the month, the day and the time.
- **Stack traces** (Java, Python, Go) stay attached to their event: the configuration reads the file with the `file` source and its `multiline` grouping (mode `halt_before`), the VRL keeps the first line as the message and stores the rest as an exception: type, message, trace (`exception.*` in OpenTelemetry, `error.*` in ECS).
- **Extra fields, when the sample shows them**: `sshd` connections (user, source address and port, method, success or failure), `sudo` commands (user, effective user, terminal, directory, command), kernel clock (`[seconds]` at the start of the message), structured messages of klog (`"message" key=value`), key=value pairs of hclog, JSON fields of zap on the console.
- **The original line** is kept (`log.record.original`, `event.original`), except with `--no-original` or `keep_original=false`. In OpenTelemetry, the body of an access log stays the line itself: it is not copied again.

VRL has native functions for some formats (`parse_nginx_log`, `parse_apache_log`, `parse_syslog`, `parse_klog`). They are faster, but their field names are imposed and their values cannot be predicted as reliably. Passerelle writes `parse_regex` to name the fields by the chosen convention and so that each value is checked; an “Optimization” note recalls the native function.

## Naming conventions

Two conventions, to be chosen in the interface (`--convention`, `convention`).

- **OpenTelemetry** (default): the shape of the events of Vector's `opentelemetry` source, the one its OTLP output expects. The body in `.message`, the timestamp in `.timestamp`, the level in `.severity_text` and `.severity_number` (numbers of the OpenTelemetry data model), attributes and resources in `.attributes` and `.resources`, two maps with dotted keys that the OTLP output or ClickHouse takes as they are (`LogAttributes`, `ResourceAttributes` and `ServiceName` of ClickStack). The names follow the semantic conventions of OpenTelemetry.
- **ECS** (Elastic Common Schema): nested objects, as an Elasticsearch ingest pipeline or Logstash would write them; `@timestamp` replaces the `timestamp` of Vector. The sources of Vector add a `host` field as text: set `log_schema.host_key` to `host.name`.

| Role | OpenTelemetry | ECS |
|---|---|---|
| Message (body) | `message` | `message` |
| Original line | `log.record.original` (attribute) | `event.original` |
| Timestamp | `timestamp` | `@timestamp` |
| Level | `severity_text` | `log.level` |
| Logger, module | `scope.name` | `log.logger` |
| Thread | `thread.name` (attribute) | `process.thread.name` |
| Thread identifier | `thread.id` (attribute) | `process.thread.id` |
| Process (PID) | `process.pid` (resource) | `process.pid` |
| Syslog program | `service.name` (resource) | `process.name` |
| Service, application | `service.name` (resource) | `service.name` |
| Host | `host.name` (resource) | `host.name` |
| HTTP client | `client.address` (attribute) | `source.address` |
| Client port | `client.port` (attribute) | `source.port` |
| Source address (SSH) | `source.address` (attribute) | `source.ip` |
| Source port | `source.port` (attribute) | `source.port` |
| User | `user.name` (attribute) | `user.name` |
| Effective user (sudo) | `user.effective.name` (attribute) | `user.effective.name` |
| HTTP method | `http.request.method` (attribute) | `http.request.method` |
| Path | `url.path` (attribute) | `url.path` |
| Query string | `url.query` (attribute) | `url.query` |
| Unreadable HTTP request | `http.request.line` (attribute) | `http.request.line` |
| Protocol | `network.protocol.name` (attribute) | `network.protocol` |
| Protocol version | `network.protocol.version` (attribute) | `http.version` |
| HTTP status | `http.response.status_code` (attribute) | `http.response.status_code` |
| Response size | `http.response.body.size` (attribute) | `http.response.body.bytes` |
| Referer | `http.request.header.referer` (attribute) | `http.request.referrer` |
| User-Agent | `user_agent.original` (attribute) | `user_agent.original` |
| X-Forwarded-For | `http.request.header.x-forwarded-for` (attribute) | `network.forwarded_ip` |
| Request duration | `http.server.request.duration` (attribute) | `event.duration` |
| Server (nginx) | `server.address` (attribute) | `server.address` |
| Host header | `http.request.header.host` (attribute) | `url.domain` |
| Source file | `code.file.path` (attribute) | `log.origin.file.name` |
| Line of the source file | `code.line.number` (attribute) | `log.origin.file.line` |
| Trace | `trace_id` | `trace.id` |
| Span | `span_id` | `span.id` |
| Exception type | `exception.type` (attribute) | `error.type` |
| Error message | `exception.message` (attribute) | `error.message` |
| Stack trace | `exception.stacktrace` (attribute) | `error.stack_trace` |
| Seconds since boot (kernel) | `host.uptime` (attribute) | `host.uptime` |
| Syslog priority | `syslog.priority` (attribute) | `log.syslog.priority` |
| Syslog facility | `syslog.facility` (attribute) | `log.syslog.facility.name` |
| Syslog severity | `syslog.severity` (attribute) | `log.syslog.severity.name` |
| Syslog MSGID | `syslog.msgid` (attribute) | `log.syslog.msgid` |
| Syslog structured data | `syslog.structured_data` (attribute) | `log.syslog.structured_data` |
| Syslog version | `syslog.version` (attribute) | `log.syslog.version` |
| Outcome (success, failure) | `event.outcome` (attribute) | `event.outcome` |
| SSH method | `ssh.method` (attribute) | `system.auth.ssh.method` |
| Terminal (sudo) | `sudo.tty` (attribute) | `system.auth.sudo.tty` |
| Directory (sudo) | `sudo.pwd` (attribute) | `system.auth.sudo.pwd` |
| Command | `process.command_line` (attribute) | `process.command_line` |
| Stream (stdout, stderr) | `log.iostream` (attribute) | `stream` |
| Unrecognized line | `log.parse.error` (attribute) | `error.message` |

The fields specific to a product keep its namespace: `nginx.*`, `apache.*`, `kafka.*`, `elasticsearch.*`, `clickhouse.*`, `auditd.*`. The key=value pairs of hclog and klog go into the attributes (OpenTelemetry) or under `labels` (ECS).

## The generated configuration

The names of the source, the transforms and the sink are the same in both languages: `journaux` (logs), `analyse_…` (parsing) and `sortie` (output).

```yaml
sources:
  journaux:
    type: stdin          # file with multiline when stack traces follow the messages
transforms:
  analyse_<log>:
    type: remap
    inputs: [journaux]
    source: |
      # the VRL of the “VRL” tab
sinks:
  sortie:
    type: console
    inputs: [analyse_<log>]
    encoding:
      codec: json
tests:
  - name: 'recognized: <start of the line>'
    inputs:
      - insert_at: analyse_<log>
        type: log
        log_fields:
          message: '<the line of the sample>'
    outputs:
      - extract_from: analyse_<log>
        conditions:
          - type: vrl
            source: |
              assert_eq!(.attributes."http.response.status_code", 200)
              assert_eq!(.timestamp, t'2026-05-01T08:00:00Z')
              …
```

One test per event of the sample (twelve at most), and one for an unrecognized line if there is one. In production, replace the source `journaux` (`file`, `kafka`, `journald`, `opentelemetry`…) and the sink `sortie`; the transform is reused as is. No environment variable is referenced: the configuration starts without `--dangerously-allow-env-var-interpolation`.

## Checking a pipeline with the samples

Each sample of `examples/logs` is a test, and each can be replayed by hand in three commands:

```bash
# 1. Generate the configuration and the VRL of a sample (here: Java, a stack trace)
passerelle log2vector examples/logs/java_logback.log --out trial/ --convention otel

# 2. Replay the sample: Vector checks each announced field
vector test trial/java_logback.yaml

# 3. See the events produced, on a log with a single line per event
passerelle log2vector examples/logs/nginx_acces.log --out trial/
vector --config trial/nginx_acces.yaml < examples/logs/nginx_acces.log
```

To try your own logs, paste about a hundred varied lines (different levels, an error with its trace, empty fields): the more varied the sample, the better the pipeline. What to look at for each family:

| Sample | What must come out |
|---|---|
| `nginx_acces.log` | Status and size as integers, path and query string separated, referer and user-agent missing when they are “-”, the request “-” of the last line read without a method, the time converted to UTC (`+0200`) |
| `nginx_erreur.log` | The message alone, then client, server, request, upstream and Host; the level `notice` (severity 10) |
| `apache_erreur.log` | Module, PID and thread, client and its port, code `AH…`, microseconds of the timestamp |
| `java_logback.log`, `java_spring_boot.log` | Stack trace attached to the `ERROR` event, type and message of the exception (`IllegalStateException`, not the `Caused by`), name of the Spring application in `service.name` |
| `python_logging.log` | Traceback attached, exception `ValueError` and its message, level `WARNING` as severity 13 |
| `kafka_server.log` | Component in brackets, class in parentheses as the logger, exception `IOException` |
| `clickhouse_serveur.log` | Query identifier (missing when `{}` is empty), thread, level `Information` as severity 9 |
| `nomad.log`, `vault_serveur.log` | Module as the logger, message without the pairs, key=value pairs as attributes (`alloc_id`, `task`), quotes removed |
| `vault_audit.log` | Path, operation, identity (`auth.display_name`), error `permission denied` as the error message |
| `otel_collector.log` | File and line of the `caller`, JSON fields at the end of the line as typed attributes (`dropped_items` as an integer) |
| `kubernetes_klog.log` | Level `I` read as `INFO`, structured message without quotes, pairs as attributes |
| `syslog_messages.log` | Successful and refused SSH connections (user, address, port, `event.outcome`), `sudo` command, program in `service.name` |
| `syslog_kern.log`, `dmesg.log` | Seconds since boot as a float, message without the bracket |
| `syslog_rfc5424.log` | Priority, facility and severity taken from the PRI, MSGID and structured data, PID only when numeric |
| `journald_json.log` | `PRIORITY` “3” read as `err`, timestamp to the microsecond, unit and identifier kept |
| `auditd.log` | Record type, sequence number, timestamp to the millisecond, pairs of the record, the nested `msg='…'` kept as text |
| `inconnu.log` | Verdict “to rework”, message kept, line marked as unrecognized |

The exact expectations of each sample are written in [`tests/logs/cases.mjs`](../tests/logs/cases.mjs).

## The test benches

- **`npm test`**, without Vector: each sample, in both conventions, must be recognized in the right format, with the right number of events and the expected fields of `tests/logs/cases.mjs`; the generated configuration is compared with its snapshot (`tests/snapshots/logs`). Added to that are the options (time zone, imposed format, original line), unrecognized lines, the generic format, stack traces, a `$` in a line, the truncated sample.
- **`npm run test:logs`**, with Vector (`VECTOR_BIN`): for each sample and each convention, `vector test` passes on the generated configuration, in YAML and in TOML, without any compilation warning; then each event produced by Vector must be **exactly** the one Passerelle announces (`assert_eq!(., …)`), types included: one field too many or too few is a difference. The CI plays it with Vector 0.59.0.

## Limits

- One format per pipeline: a file that mixes two formats gives “to review” lines, marked in the pipeline. Split it, or route upstream (`route`).
- The fields of a free-form message are not guessed beyond the enrichments listed above: complete the VRL with `parse_regex` or `parse_grok`.
- Custom access formats (nginx `log_format`, Apache `LogFormat`) are only recognized if they start like `combined`; otherwise, the generic fallback or an imposed format.
- A date without a year replayed long afterwards takes a wrong year: that is the limit of the format, not of the pipeline.
