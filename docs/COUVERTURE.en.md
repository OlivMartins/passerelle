# What Passerelle can translate

[Version française](COUVERTURE.md)

<!-- couverture:début (généré par scripts/couverture.mjs --ecrire : ne pas modifier à la main) -->
**28** query types, **52** aggregations, **25** Logstash filters, **35** ingest processors, with the languages that go with them: Painless, Lucene syntax and grok. Approximate cases are reported as “to review”, untranslated ones as “to rework”; none goes unnoticed.

“Translated” does not mean “verified”. The differential bench (561 cases, described just below) replays **27** of these query types and **44** of these aggregations on Elasticsearch and on ClickHouse, with the same result. The Logstash / Vector equivalence bench (280 cases) replays **23** of these filters. The others are translated and covered by the snapshots of `tests/snapshots`, but not compared with the original engine:

- queries: `nested`;
- aggregations: `auto_date_histogram`, `diversified_sampler`, `geohash_grid`, `moving_avg`, `nested`, `reverse_nested`, `sampler`, `significant_text`;
- Logstash filters: `environment`, `geoip`;
- ingest processors: Vector compiles the VRL of each one (`vector validate`), and the CI replays the pipeline tests of 13 data streams from the Elastic integrations. 743 documents out of 847 come out identical to those of Elasticsearch (`admin_by_request_epm/auditlog` 1/1, `apache/access` 35/35, `auditd/log` 1/90, `aws/elb_logs` 10/10, `azure_app_service/app_service_logs` 11/11, `cisa_kevs/vulnerability` 6/6, `cloudflare_logpush/access_request` 3/3, `nagios_xi/events` 1/1, `nginx/access` 21/21, `oracle_weblogic/domain` 15/15, `proofpoint_tap/clicks_blocked` 5/5, `system/auth` 232/247, `system/syslog` 402/402). `system/auth` and `auditd/log` are reported as “to rework”: the translation says which processors are missing;
- Kibana panels: 40 are played on Elasticsearch and on ClickHouse. Lens operations: `average`, `count`, `counter_rate`, `cumulative_sum`, `date_histogram`, `differences`, `filters`, `formula`, `last_value`, `math`, `max`, `median`, `min`, `moving_average`, `percentile`, `percentile_rank`, `range`, `standard_deviation`, `sum`, `terms`, `unique_count`. Visualization types: `TSVB`, `area`, `gauge`, `goal`, `heatmap`, `histogram`, `horizontal_bar`, `line`, `lnsDatatable`, `lnsGauge`, `lnsHeatmap`, `lnsLegacyMetric`, `lnsMetric`, `lnsPie`, `lnsTagcloud`, `lnsXY`, `pie`, `table`, `tagcloud`.

“Ready” promises the same result, and the benches fail on a difference that is not reported. The only known differences of a translation reported as “ready”, kept because they are rare or come from a setting:

- match on a text field, in tokens mode (the default): “user” also finds “user_id”, and “html” finds “index.html”. Strict mode returns the same result as Elasticsearch, without a text index;
- table whose columns are not Nullable: an empty or zero value and a missing field can no longer be told apart (exists, missing, value_count, sort);
- terms sorted by a metric, with a group that has no value: the translation places it as Elasticsearch 8 and 9 do, Elasticsearch 7 puts it last;
- the timestamp set at ingestion has nine decimals in Logstash, three in the translation;
- add_field under a field that already holds a plain value: Logstash refuses and adds _mutate_error, the translation replaces the value;
- %{field} on a decimal number of more than sixteen digits: same value, written differently (1.0E21, 1e+21);
- grok on a field that holds an array: Logstash tries each element, the translation adds _grokparsefailure;
- date with a time zone, during the hour that occurs twice when clocks go back: Logstash takes the first one, the translation adds _dateparsefailure;
- urldecode on a byte that is not UTF-8: “\xE9” for Logstash, “�” for the translation;
- Painless script that stores the same object under two fields: in Elasticsearch, a later processor that changes one also changes the other, not in the translation;
- fingerprint processor on an object with several levels: the fingerprint is not the one of Elasticsearch, it stays the same from one document to the next.
<!-- couverture:fin -->

The generated SQL targets ClickHouse 26.9 and later. A [differential bench](../tests/README.en.md) runs the same queries on Elasticsearch 7.17, 8.19 and 9.5 and on ClickHouse, then compares the results: the CI plays it on all three versions at each change and before each release.

## Detailed coverage

| Area | Supported |
|---|---|
| Queries | `bool`, `term`, `terms`, `range` (date math, time zones), `exists`, `prefix`, `wildcard`, `regexp`, `fuzzy`, `ids`, `match`, `match_phrase`, `match_phrase_prefix`, `match_bool_prefix`, `multi_match`, `combined_fields`, `query_string`, `simple_query_string`, `constant_score`, `dis_max`, `boosting`, `function_score`, `script_score`, `script`, `nested`, `geo_distance`, `match_all`, `match_none` |
| Metrics | `avg`, `sum`, `min`, `max`, `value_count`, `cardinality`, `stats`, `extended_stats`, `percentiles`, `percentile_ranks`, `weighted_avg`, `top_metrics`, `boxplot`, `rate` |
| Groupings | `terms` (nested, top N per parent), `multi_terms`, `rare_terms`, `significant_terms`, `significant_text`, `date_histogram`, `auto_date_histogram`, `histogram`, `range`, `date_range`, `ip_range`, `filter`, `filters`, `missing`, `global`, `composite` (paging), `top_hits`, `geohash_grid`, `geotile_grid`, `nested`, `reverse_nested`, `sampler`, `diversified_sampler` |
| Pipeline aggregations | `bucket_selector`, `bucket_script`, `bucket_sort`, `cumulative_sum`, `derivative`, `serial_diff`, `moving_fn`, `moving_avg`, `avg_bucket`, `sum_bucket`, `min_bucket`, `max_bucket`, `stats_bucket`, `extended_stats_bucket`, `percentiles_bucket` |
| Whole request | `runtime_mappings`, `script_fields`, `_source`, `sort` (scripted included), `search_after`, `collapse`, `post_filter`, `track_total_hits`, `timeout`, Kibana console format |
| Painless | Conditions, variables, `params`, dates and time zones (`ZonedDateTime`, `ChronoUnit`), strings, `Math`, conversions, `grok()` and `dissect()` |
| Logstash filters | `grok` (60 built-in patterns and custom patterns), `dissect`, `date`, `mutate` (15 operations), `json`, `kv`, `csv`, `xml`, `useragent`, `geoip`, `translate`, `fingerprint`, `uuid`, `urldecode`, `split`, `truncate`, `cidr`, `drop`, `prune`, `de_dot`, `syslog_pri`, `clone`, `throttle`, `environment`, `bytes` |
| Elasticsearch ingest pipelines | `append`, `bytes`, `community_id`, `convert`, `csv`, `date`, `dissect`, `dot_expander`, `drop`, `fail`, `fingerprint`, `foreach`, `geoip`, `grok`, `gsub`, `html_strip`, `join`, `json`, `kv`, `lowercase`, `pipeline`, `registered_domain`, `remove`, `rename`, `reroute`, `script`, `set`, `sort`, `split`, `terminate`, `trim`, `uppercase`, `uri_parts`, `urldecode`, `user_agent` |
| Analyzers | The char_filters, tokenizers and filters listed in [ANALYSEURS.en.md](ANALYSEURS.en.md) |
| Logs (Log to Vector) | `combined` and `common` access logs, nginx and Apache errors, Logback, Log4j 2, Spring Boot, Python `logging` and Gunicorn, Go `log`, klog, zap, Elasticsearch 7, Kafka, ClickHouse, hclog (Nomad, Vault, Consul), BSD, RFC 5424 and ISO 8601 syslog, `dmesg`, auditd, JSON, logfmt; see [LOG-VERS-VECTOR.en.md](LOG-VERS-VECTOR.en.md) |
| Inputs and outputs | Kafka as an input and an output (SASL, TLS, message keys, compression); also `beats`, `tcp`, `udp`, `http`, `file`, `elasticsearch`, `stdout` |
| Logstash conditions | `if` / `else if` / `else`, `and`, `or`, `xor`, `nand`, `not`, `in`, `not in`, `=~`, `!~`, comparisons |

## Known limits

In a query, Painless loops (`for`, `while` with a counter, `break`, `continue`, `return`) become `arrayFold()`: the SQL is right, but long. A loop without a readable bound, `do`, `switch` and `try` need to be reworked. In an ingest pipeline, scripts are translated with their loops (`for`, `while`, bounded), lambdas, `stream()` flows, regular expressions, references to the objects of `ctx`, sorts, dates and recursive functions (bounded in depth). A lookahead in a regular expression, `DateTimeFormatter`, `TreeSet` or a variable attached to different objects as a loop goes on are to be reworked. The `ruby` and `aggregate` filters are reported as “to rework”, with the original code copied as a comment and the direction to follow in Vector.
