# Changelog

[Version française](CHANGELOG.md)

The notable changes of Passerelle. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow [semantic versioning](https://semver.org/). English notes start with 1.13.0; the earlier versions are described in French in [CHANGELOG.md](CHANGELOG.md).

## [1.18.0] - 2026-12-24

**Monitor your hosts, in Kibana and on ClickHouse alike.** Sixteen dashboards for SREs, and a rendering that finally shows thresholds: what is red in Kibana is red in Passerelle.

### Added

- **Monitoring dashboards** ([`examples/supervision`](examples/supervision/README.en.md)): 140 panels on the CPU, memory, disk, load, network and processes of physical machines and VMs. The Kibana export (French and English), the ClickHouse table, the Passerelle configuration, the collection with Vector, and a made-up fleet of sixteen hosts with its failures.
- **Rendering of Lens panels**: reference lines, colors by value (numbers, tables, heat maps), colors chosen for a series, gauges as arcs or bars, one tile per group, progress bar, axis bounds, sorting chosen in a table header.
- **Formats**: the text after a number (“/s”, “ms”) and durations (“1 d 2 h”).
- **Report of `verify dashboards`**: a table of contents when there are several dashboards, and a layout for phones.

### Changed

- A reference line with a fixed value is no longer a separate query drawn in its own chart: it sits on the curve. It becomes an information, and no longer marks the panel “to check”.
- Beyond eight curves, the next ones are drawn in grey. They were missing, marked “not drawn”.
- A legend that is too long wraps instead of being cut.

### Fixed

- `verify dashboards` stopped without writing a report when a horizontal bar chart had no rows. A panel that cannot be drawn now says so in its place, and the others remain.

### What this does not say

- The dashboards have only been tried on the made-up fleet, not on real hosts. The thresholds are a starting point.
- Lens annotations are still not drawn, nor are the colors chosen value by value for a breakdown.

### Benches

- `npm run test:supervision`: the 140 panels give the same result on Elasticsearch and on ClickHouse, and the 162 rebuilt queries are exactly those Kibana sends, on 8.19 and 9.5.

## [1.17.0] - 2026-12-24

**Report a problem without showing your data, and know whether the translated SQL will be fast.** This version prepares a trial on real data: a report that can leave the company, the speed measured on both sides, and a sorting key chosen from your queries.

### To translate again

- **Average (`avg`, `stats`, `AVG`) of a large integer.** ClickHouse adds up a 64-bit integer in 64 bits and overflows without saying so: the average of a 4 TB disk size was wrong from 2.3 million documents on. It is now computed in `Float64`, as in Elasticsearch.
- **Sum of durations** (`event.duration` and the fields whose name says a duration): the same flaw after 292 years in total, the same fix. Other sums do not change.

### Added

- **Data-free report**: `passerelle verify … --out` and `passerelle kibana … --out` write an `a-partager….json` file, and the page offers it under “Kibana”, overview. It keeps the shape of the queries, the types, the verdicts, the remarks, the differences in percent, the durations and some counts (documents found, rows read). Names, values, titles and addresses are replaced or removed. [What it contains](docs/GUIDE.en.md#sending-a-data-free-report)
- **Speed**: for each query and each panel, `passerelle verify` gives the time of each engine and the rows ClickHouse read, and names the queries that are clearly slower.
- **Sorting key**: `passerelle verify` says whether the current key suits your queries as a whole. `passerelle schema ddl mapping.json --queries export.ndjson` creates the table with the right key from the start. [How to choose](docs/GUIDE.en.md#choosing-the-sorting-key)

### Changed

- `verify queries` report: the “Elasticsearch”, “ClickHouse” and “Rows read” columns replace “Duration”. The CSV keeps its columns and adds four at the end.
- `verify` waits for each ClickHouse query to finish before reading its answer: an error that occurs on the way is reported as such.

### What this does not say

- Durations come from a single run. They are an order of magnitude, not a performance measurement.
- The recommended key is an estimate. It is checked on a real ClickHouse, but with made-up data.
- Logstash pipelines are not in the data-free report.

### Benches

- `npm run test:partage`: markers placed in more than 3,600 queries, none comes out. The 14,748 queries of Elastic’s public dashboards, once masked, keep their verdict and their remarks, except 3.
- `tests/clickhouse/tri.mjs`: the recommended key reads about as few rows as the best of the six it tries.
- Elasticsearch’s ES|QL tests: 3,858 identical results, up from 3,854, and 123 known differences, down from 127.

## [1.16.1] - 2026-12-24

**Some queries reported as “ready” returned a result other than Elasticsearch.** This version fixes them, or flags them. On the ES|QL side, the official Elasticsearch tests go from 2,740 to 3,854 identical results, and from 732 to 127 differences, each with its reason. On the DSL side, 86 more cases are compared to Elasticsearch 7.17, 8.19 and 9.5, and return the same result. Six of them need a `Nullable` column.

### To translate again

If one of your DSL queries uses any of the following, translate it again. Nothing reported it:

- **Incomplete date**: `@timestamp: "2026-03-10"` only found the documents of midnight. It now means the whole day, as in Elasticsearch. The same goes for an hour, a minute, a second or a year alone, in `term`, `terms`, `match`, a range or KQL.
- **`query_string`, hence the Kibana search bar in Lucene**: `a OR b AND c` means “b and c” there, because Lucene has no precedence between AND and OR. `team:(Support Engineer)` searches for “Support Engineer” as a whole in a keyword.
- **`terms` on a text field**: each value is compared to a word, not to the whole text.
- **Aggregation options that were ignored, or wrongly applied**: `missing` and `min_doc_count` (`histogram`, `multi_terms`), `missing` (`date_histogram`, ranges), `hard_bounds`, `missing_bucket` in a `composite`, `from` in a `top_hits`.
- **Ranges (`range`, `date_range`, `ip_range`)**: returned in the order of their bounds. On a multivalued field, the query failed.
- **Pagination with `search_after`**: documents without the sort value were never returned.
- **IP addresses stored as text**: `10.0.0.9` sorts before `10.0.0.10`, including when a top N has to break a tie. `version` fields follow their own order.
- **Text field with several values**, stored in an `Array`: full-text search failed.
- **Dates before 1970** (birth, hiring): a `date_histogram` gathered them all on 1 January 1970.

### Flagged

- **Search without a sort**: Elasticsearch returns the best-scored documents, SQL keeps others. The query is now “to check”.
- **`fuzziness` in a `match`**: it is translated, “to check”. It used to be ignored, with a remark.
- A script in `histogram`, `date_histogram` or a range, and the `type` and `escape` options of `query_string`, are “to redo”: they used to be ignored.
- `term` and `terms` with a `null` value: refused, as Elasticsearch does.
- `passerelle verify` and the SQL validation failed on any search that carries a `timeout`.

### ES|QL

- **Fields with several values**: sorts, groups, comparisons, `MV_EXPAND`, `FIRST` and `LAST` follow the rules of Elasticsearch.
- **`LOOKUP JOIN`** when both tables have columns of the same name, `IN` with a subquery, `FORK` and subqueries whose columns differ.
- **Conversions**: a value beyond the type returns `null`. Dates in nanoseconds, addresses and versions keep their nature from one step to the next.
- **`SET time_zone`** applies to the whole query.
- An argument or an option that the translation does not know makes it refuse the query, instead of being ignored.

The guide says in which rare cases the result still differs without being flagged: sums beyond 64 bits, dates out of range, lists in a `flattened` field.

### Benches

- `npm run test:options` tries each accepted option: it must change the SQL or produce a remark.
- The ES|QL bench reads the Elastic tests the way Elasticsearch reads them. It miscounted some of them.
- The differential bench goes from 475 to 561 cases.

## [1.16.0] - 2026-12-24

**Every public Elastic dashboard, compared to a real Elasticsearch.** The 1,476 dashboards of the Elastic integrations (16,049 panels) translate, and each panel is played on both sides over the same documents. 13,867 panels return the same result on both sides and 1,884 are text. For 265, no conclusion is possible: percentiles over very few documents, or a panel empty on both sides. 29 differ for a reason that was reviewed and listed, and 4 refer to an object Elastic did not publish. The documents are made up: they fill the panels, they do not imitate a real production.

### To translate again

If you translated a Kibana export with an earlier version, do it again. These panels were wrong, or incomplete, and it was not always reported:

- **Data view private to the panel** (Lens, “ad hoc”): it was not recognized. The query read the default table, without a time filter.
- **Histogram on a date other than `@timestamp`** (Lens): the time range applies to that date, as in Kibana.
- **Choices saved in the controls** of the dashboard: they now filter each panel.
- **Panel with its own period** (“the last two days”): it followed the dashboard’s. Its SQL now carries its own, and the rendering shows it next to the title.
- **Collapsed groups** (Lens “Collapse by”): the panel showed one value per group instead of their sum or average. The SQL now merges the groups, as Kibana does.
- **Vega and TSVB**: the visualization’s own query and filters were ignored.
- **Lens formulas**: they are read again from their text, as Kibana does on opening. `last_value` there takes the last document that has a value.
- **Layer that ignores global filters**: it no longer receives those of the dashboard.
- **Top N sorted by a metric**, under another grouping or over several fields: beyond `shard_size` groups, those without a value no longer take the place of the others.
- **`top_hits` without a sort**: the query failed in ClickHouse.
- **`hashCode()`** in Painless: the hash of Java, not another one.

### Kibana

- **ES|QL**: ES|QL panels, searches and controls become ClickHouse SQL, time series (`TS`) included. `ENRICH`, `CHANGE_POINT`, `SAMPLE` and `COMPLETION` still need to be reworked.
- **Maps**: one query per layer, and the rendering draws them over country outlines.
- **Vega**: one query per data source. The drawing stays as it is in a tool that reads Vega.
- **“Other” group**, formulas, time shifts, cumulative values, trend line of a number, controls, links, images: translated and drawn.
- **Runtime fields that nothing reads**: Kibana attaches them to all its queries; they no longer block a panel.

### Dashboard rendering

The rendering was reworked by placing it next to captures of a real Kibana 9.5, on the same data.

- **Continuous time axis**: a bucket without documents keeps its place, and the axis covers the whole period. Gaps in a line are filled when Lens asks for it.
- **Negative values**: they were brought back to zero. They now stack below zero.
- **Nested pies**, treemaps, pivot tables, grouped horizontal bars: drawn as in Kibana.
- **Numbers**: readable in small panels, with their trend beside them. Tables write the full number (“9,045,367”, not “9M”).
- **Overlaid layers**: drawn on the same axes when they share a unit, apart otherwise.
- **Beyond eight stacked series**, the smallest are gathered under “Others”: the height of the stacks stays right.
- Panels have the height they have in Kibana, and hidden titles stay hidden.

### Queries

- **Painless loops** (`for`, `while` with a counter, `break`, `continue`, `return`), `HashMap`, lists, Java patterns: translated to `arrayFold()`. The SQL is right, but long.
- **Positions**: `geotile_grid`, `geohex_grid`, `geo_centroid`, `geo_line`. A `geo_point` becomes a `Point` column.

### Benches

- `npm run test:tableaux` plays the Elastic dashboards on Elasticsearch 9.5 and ClickHouse, in CI. Any unexplained difference makes it fail.
- `npm run test:esql` plays the official ES|QL tests: 2,740 identical results, 732 known and listed differences, 2,488 tests out of reach of the translation.
- An on-demand bench opens the dashboards in a real Kibana and compares the queries it sends with those Passerelle translates. Over 1,463 opened dashboards, 10,980 queries out of 11,138 are exactly Kibana’s. The others are mostly panels Kibana did not ask for.

## [1.15.0] - 2026-12-23

**Kibana compared panel by panel, and `top_hits` nine times faster.**

### To translate again

Four results were wrong, whether the translation was reported as “ready” or not:

- **Standard deviation on large numbers** (`extended_stats`, Lens “Standard deviation”): the sum of squares overflowed on a 64-bit integer, a duration in nanoseconds for instance, and became negative. The standard deviation itself was right.
- **Counter rate** (Lens `counter_rate`): after a reset, Kibana shows the new value of the counter. The translation showed 0.
- **`bucket_script` with a condition**: at the first bucket, where a derivative does not exist yet, it returns a missing value like Elasticsearch, not the one of the “else”.
- **`registered_domain`** (ingest): an absent field is no longer a failure, since `ignore_missing` is true by default.

### Speed

- **`top_hits`**: the grouping and sorting columns choose the rows, and the others are only read for those. On 5 million rows: 0.13 s instead of 1.2 s, and twenty times less data read.
- **Nested `terms`**: the single-read form was measured on 20 million rows. It is up to six times slower, or runs out of memory, as soon as there are many groups. The two reads therefore stay.

### Kibana

- **Forty panels** are played on Elasticsearch 7.17, 8.19 and 9.5 and on ClickHouse, up from ten: twenty-one Lens operations and nineteen visualization types, listed in the coverage page.
- **Fixed value** of Lens: it is not in the SQL, and this is now said.

### Ingest pipelines

- **Division**: integer between two integers, as in Java. It used to be reported as “to review”.
- **Dates**: `epoch_second`, `epoch_millis`, `strict_date_optional_time` and their variants are read. The day of the week is no longer checked, as in Elasticsearch.
- **`csv`**: a quoted cell can be preceded by spaces.
- **`user_agent`**: the version has its four numbers (`84.0.4147.89`).

### Benches

- `npm run test:clickhouse` measures what each form of aggregation reads from the table, in rows and in bytes.
- Two more Elastic data streams in the CI: thirteen in all.

## [1.14.0] - 2026-12-23

**“Ready” means: same result.** A pipeline reported as ready that gives something else than Logstash or Elasticsearch now makes the tests fail. The differences found are fixed, or reported.

### To translate again

These constructs were reported as “ready” and gave another result. **If your pipelines contain them, translate them again:**

- **Dates without a time, a day or a month** (`yyyy-MM-dd`, `MMM yyyy`): they were always refused (`_dateparsefailure`).
- **Dates ending with `Z`**, with an offset format (`yyyy-MM-dd'T'HH:mm:ss.SSSZ`): refused too. A time zone written GMT, UTC, EST or PDT is now read.
- **`grok`**: with several fields, Logstash stops at the first one that matches; `break_on_match => false` was ignored. An optional capture that is absent (`(?:%{NUMBER:bytes:int}|-)`) gave 0; an empty capture stayed in the event; a number was not read as text.
- **`mutate`**: `join` on an array of numbers, `merge` with empty values or several fields.
- **`csv`**: a malformed line gets `_csvparsefailure` instead of being split at random.
- **`dissect`**: a pattern that ends with a delimiter ignores the rest of the line; a value can contain a line break.
- **`%{field}`** on a round decimal number: `1.0`, not `1`.
- **Ingest pipelines**: among several `grok` patterns, the one that matches at the start of the text goes first; `uri_parts` reads a malformed address like Java; ISO8601 refuses a space in place of the `T`.

### Reported

- **Ignored option**: any option of an input, a filter or a Kafka output that the translation does not read is reported as “to review”. It used to disappear without a word.
- **Codec**: `avro`, `multiline`, `cef`… are “to rework” (`INPUT_CODEC`). The data went through as is, with the pipeline reported as ready.
- **Differences kept**: the coverage page lists the only known differences of a “ready” translation, all rare or tied to a setting.

### Speed

- **Vector start**: a long Painless script could take six minutes to compile (Elastic’s `auditd`); it takes one second.

### Comparison (`verify`)

- A grouping by boolean was reported as different: Elasticsearch returns 1 and 0, ClickHouse `true` and `false`.

### Benches

- **Full chain** (`npm run test:chaine`): Logstash writes to Elasticsearch, Vector to ClickHouse, with the table, the pipeline and the queries translated, and the answers are compared. Played with versions 7.17, 8.19 and 9.5.
- **Elastic integrations**: the CI plays the tests of eleven data streams. The coverage page wrongly said that it already did. The 132 “ready” data streams of Elastic’s repository that have tests were played: 127 are identical, 3 depend on rules written elsewhere, 2 carry a described difference.
- **AI help evaluation**: it no longer runs every week, only by hand.

## [1.13.1] - 2026-12-23

**A lighter page, and a summary that states the right period.**

### Fixed

- **Summary of a query**: the sentence ignored rounding. `now/d` read “now”, and `now-24h/d` read “the last 24 hours” although the query goes back to the start of the previous day. It now says “start of the day”, “the current day”, “the previous week” or “the last 7 full days”.
- **Forgotten upper bound**: when it was a parameter or a number (`epoch_millis`), the summary did not mention it. A shift to the future (`now+1d`) read “1 day ago”.
- The SQL was right in all these cases: nothing has to be translated again.

### Page

- **1.4 MB instead of 1.8** (454 KB compressed instead of 504): the spaces and comments of the script and the styles are no longer delivered. Function names stay, so that a reported error can be read.

## [1.13.0] - 2026-12-23

**Passerelle in English or in French, everywhere.** The page, the notes, the verdicts, the comments in the SQL and the VRL, the reports, the command line, the API, the installer and the guides.

### Choosing the language

- **Page**: an `EN` / `FR` button at the bottom of the left column. The page first follows the language of the browser, then keeps your choice; `?lang=en` in the address sets it. Changing the language keeps the open files, the settings and the section.
- **Command line**: `--lang fr|en` on any command, or `PASSERELLE_LANG`. Otherwise the language of the system, and French by default.
- **API**: `?lang=en` or `Accept-Language`, otherwise the language of the service. The response carries `Content-Language`.
- **Installation**: `./install.sh --lang en` writes English example files and sets the service. Helm: `lang: en`.
- **Guides**: each one exists in both languages, with a link from one to the other.
- **Examples of the page**: translated too, titles and field names included.

### Before you upgrade

- **The translation does not change**: same verdicts, same SQL and same VRL in both languages. Only comments and messages differ.
- **On a machine set to English** (`LANG=en_…`), the command line and the service now answer in English. `PASSERELLE_LANG=fr` keeps French.
- **A script reads codes, not texts**: the codes of the notes, the JSON fields, the file names, the columns of a watch (`declenchee`) and the states of AI help (`gardée`) are the same in both languages.
- `consent: "lines"` and `--consent lines` are accepted like `"lignes"` for Log to Vector.

### Fixed

- **CI example of AI help** (`deploy/ci/ai-help.yml`): the folder added to the `PATH` was not the one of the binary, and the `passerelle` command could not be found.

### Also in this version

- Version 1.12.2 was not published on its own; its changes come with this one: the page on a phone (readable settings, Copy and Download always visible), and each reason of the verdict explained in one sentence.

### Benches

- `npm run test:langues`: each text of the code has its English, and some 770 inputs give the same verdict, the same codes, the same SQL and the same VRL in both languages.
- `npm run test:ui`: no French text in the English page, on some 150 screens; accessibility in both languages; nothing overflows on a phone.
- One more development dependency, for these checks: `acorn`. The delivered program still has no dependency.
- The page weighs 1.8 MB instead of 1.6 (504 KB compressed instead of 420).

[1.17.0]: https://github.com/OlivMartins/passerelle/compare/v1.16.1...v1.17.0
[1.16.1]: https://github.com/OlivMartins/passerelle/compare/v1.16.0...v1.16.1
[1.16.0]: https://github.com/OlivMartins/passerelle/compare/v1.15.0...v1.16.0
[1.15.0]: https://github.com/OlivMartins/passerelle/compare/v1.14.0...v1.15.0
[1.14.0]: https://github.com/OlivMartins/passerelle/compare/v1.13.1...v1.14.0
[1.13.1]: https://github.com/OlivMartins/passerelle/compare/v1.13.0...v1.13.1
[1.13.0]: https://github.com/OlivMartins/passerelle/compare/v1.12.1...v1.13.0
