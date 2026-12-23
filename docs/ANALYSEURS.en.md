# Custom analyzers

[Version française](ANALYSEURS.md)

An Elasticsearch `text` field is split into words by its analyzer, when indexing and when searching. ClickHouse has no named analyzer: Passerelle translates the one of an index into a computed `Array(String)` column (`MATERIALIZED`), a full-text index on top of it, and the queries that search this column.

```bash
passerelle schema analyzers mapping.json --text "The quick brown foxes" --lang en
passerelle schema analyzers index/ --field title --format sql --out build/analyzers --fail-on todo
```

The input is a mapping with its settings (`settings.analysis`), as returned by `GET my-index` or written in a `PUT my-index` request of the Kibana console. The example [`examples/analyseurs/catalogue.txt`](../examples/analyseurs/catalogue.txt) shows one, for a catalog in French.

| Option | What it does |
|---|---|
| `--text TEXT` | Sample text for the preview (an example by default) |
| `--field FIELD` | Only handles this field |
| `--format md\|json\|sql` | Readable report (default), JSON, or the SQL statements alone |
| `--fail-on todo\|review` | Exit code 2 if an analyzer is “to rework” (or “to review”) |

## What Passerelle produces, for each field

1. **The preview**: the words Elasticsearch would index for the sample text, step by step, like the `_analyze` API.
2. **The plan**: the `ALTER TABLE` statements that add the column of words, its `text(tokenizer = 'array')` index, and materialize them.
3. **The queries**: searching for the same text goes through the same expression, so that both sides produce the same words: `hasAll` for `match`, `hasAny` for the `or` operator, `hasSubstr` for `match_phrase`.
4. **The verdict of each step**: exact (✓), approximate (≈, with the difference), or impossible (the field is “to rework” and the reason is given). A step that Passerelle cannot reproduce is never approximated silently.

A sub-field of the mapping (`title.prefix`) has no column of its own: its words are computed from the parent field.

## Supported

| Step | Components |
|---|---|
| Built-in analyzers | `standard`, `simple`, `whitespace`, `keyword`, `stop`, and the `custom` analyzer |
| `char_filter` | `mapping`, `pattern_replace`, `html_strip` |
| `tokenizer` | `standard`, `whitespace`, `letter`, `lowercase`, `keyword`, `pattern`, `char_group`, `ngram`, `edge_ngram`, `path_hierarchy` |
| `filter` | `lowercase`, `uppercase`, `asciifolding`, `trim`, `unique`, `reverse`, `truncate`, `length`, `stop`, `ngram`, `edge_ngram`, `pattern_replace`, `elision`, `synonym`, `synonym_graph`, `stemmer`, `snowball`, `porter_stem` |

A component of another type (for example `icu_*`, `phonetic`, `kuromoji`, which are plugins) makes the field “to rework”.

## Differences to know about

- **`standard`**: the UAX#29 segmentation of Lucene is approximated by a regular expression. `a1.b` stays one word here and becomes two in Elasticsearch; ideograms are not separated.
- **`asciifolding`**: accented letters (Unicode decomposition) and `æ œ ß ø đ ł þ ð ı` are folded. The table of Lucene has more than a thousand replacements.
- **`html_strip`**: tags removed and common entities decoded, without the exact processing of Lucene (scripts, comments).
- **Stop words**: the removed words leave a gap in the positions of Elasticsearch; `match_phrase` through `hasSubstr()` does not skip this gap.
- **`elision`**:
  - `articles_case: false` (the default) ignores case, `true` respects it, as in Elasticsearch;
  - the built-in `elision` filter, called by its name, uses the French articles by default and ignores case;
  - a filter defined without `articles` or `articles_path` is refused, as Elasticsearch refuses it; `articles_path` (a file) is refused: the file is not read.
- **`stemmer`**:
  - the language is read from `language`, or from `name` (the former alias); without either, it is `porter`, as in Elasticsearch;
  - the plan uses `stem()` of ClickHouse (Snowball). The `english` stemmer of Elasticsearch is the original Porter, while ClickHouse applies Porter2: some words do not have the same root, hence the verdict “to review”; compare on your data;
  - `light_*` and `minimal_*` (`light_french`, `minimal_french`…) have no equivalent in `stem()`: “to rework”;
  - `stem()` needs `allow_experimental_nlp_functions = 1` when the statement runs on a server; the preview does not compute the root (Passerelle carries no copy of Lucene).
- **`synonym`** and **`synonym_graph`**: when indexing and when searching, each synonym is replaced by one canonical term (the right-hand side of a rule `a => b`, the first term of a list). Both sides produce the same words, so the query finds the documents. These are refused (“to rework”): a synonym of several words, a rule `a => b, c` (one word that becomes several), and files or sets of synonyms (`synonyms_path`, `synonyms_set`).

## ClickHouse version

The plan targets ClickHouse 26.9 and later: the index `text(tokenizer = 'array')` on an `Array(String)` column is available there. The bench `npm run test:clickhouse` creates a table from a mapping, inserts rows, applies the plan and checks the search results.
