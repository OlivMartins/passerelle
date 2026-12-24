#!/usr/bin/env node
/*
 * Rapport sans données : rien ne s’en échappe, et il sert encore à quelque chose.
 *
 *   node tests/partage/run.mjs
 *   ELASTIC_INTEGRATIONS=…/integrations node tests/partage/run.mjs    plus les tableaux de bord qu’Elastic publie
 *
 * A  Témoins : un nom, un texte et un nombre reconnaissables placés partout où une requête peut en porter ; aucun ne ressort.
 * B  Le masque garde le verdict : chaque requête du banc, masquée puis retraduite, donne le même verdict et les mêmes codes.
 * C  Les messages : un texte de Passerelle garde ses mots, une erreur de moteur garde son code, jamais une valeur.
 */
import '../francais.mjs';
import * as E from '../../src/engine/index.js';
import { AGG_SPECS, QUERY_SPECS } from '../../src/engine/dsl-strict.js';
import { fr, traceTexts, withoutValues } from '../../src/i18n/index.js';
import { codesNow, shareReader, verdictNow } from '../../scripts/partage.mjs';
import { CASES } from '../differential/cases.mjs';
import { configOverride, INDEX } from '../differential/dataset.mjs';
import { objects, packages } from '../elastic/corpus.mjs';

const J = JSON.stringify;
let failures = 0;
const check = (ok, label, detail) => {
  process.stdout.write(`${ok ? '✓' : '✗'} ${label}${ok || !detail ? '' : ` — ${String(detail).slice(0, 900)}`}\n`);
  if (!ok) failures++;
};
// Une requête, comme un rapport la porte ; et ce que le lecteur du rapport en refait
function shared(q, cfg, t, table) {
  const rep = E.shareReport(
    {
      passerelle: '0',
      kind: 'queries',
      engines: {},
      summary: {},
      items: [{ state: 'identical', queries: [{ q, table, verdict: verdictNow(t), notes: t.notes || [] }] }]
    },
    cfg
  );
  return { rep, item: rep.items[0].queries[0], again: () => shareReader(rep)(rep.items[0].queries[0].query) };
}

/* ---------- A. Témoins ---------- */
const NAME = 'zorglub_secret';
const TEXT = 'Zorglub-Québec 8842';
const NUMBER = 48151623;
const cfg = E.mergeConfig(E.DEFAULT_CONFIG, {
  clickhouse: {
    index_mapping: { [`${NAME}-*`]: `${NAME}.${NAME}` },
    tables: {
      [`${NAME}.${NAME}`]: {
        columns: { [NAME]: "Enum8('zorglub' = 1)", timestamp: "DateTime64(3, 'Europe/Paris')", [`${NAME}.x`]: 'Int64' },
        text_fields: [NAME],
        analyzers: { [NAME]: { type: 'custom', name: NAME, filter: [NAME], definitions: { [NAME]: [TEXT] } } }
      }
    }
  }
});
// 8842 et 2.7182 : dans un texte et dans un script
const TRACES = /zorglub|qu[ée]bec|8842|48151623|2\.7182|secret/i;
{
  const leaks = [];
  const removed = [];
  let n = 0;
  const probe = (dsl, what) => {
    n++;
    const { rep } = shared({ dsl, index: `${NAME}-*` }, cfg, {}, `${NAME}.${NAME}`);
    const found = TRACES.exec(J(rep));
    if (found) leaks.push(`${what} : ${J(rep.items[0].queries[0].query).slice(0, 200)}`);
    if (rep.removed_words) removed.push(what);
  };
  // Chaque option de chaque clause et de chaque agrégation, avec chaque sorte de valeur
  const script = {
    source: `// ${TEXT}\nif (doc['${NAME}'].value > 2.7182) { emit("${TEXT}"); } def ${NAME} = params.${NAME}; params._source.${NAME}.x`,
    params: { [NAME]: TEXT, autre: [NUMBER, TEXT] }
  };
  const VALUES = [TEXT, NAME, [TEXT, NUMBER], { [NAME]: TEXT }, { [NAME]: { value: TEXT, [NAME]: NUMBER } }, script];
  // Tailles, intervalles, seuils : une option garde son nombre, le rapport le dit. Partout ailleurs, un rang
  const kept = new Set();
  const numbers = (dsl, what) => {
    const { rep } = shared({ dsl, index: 'x' }, cfg, {}, 'x');
    if (J(rep).includes(String(NUMBER))) kept.add(what.split('.').pop());
  };
  const wrapped = {
    query: (type, b) => ({ query: { bool: { filter: [{ [type]: b }], must_not: { [type]: b } } } }),
    aggs: (type, b) => ({ size: 0, aggs: { [NAME]: { [type]: b, aggs: { [NAME]: { [type]: b } } } } })
  };
  for (const [where, specs] of [
    ['query', QUERY_SPECS],
    ['aggs', AGG_SPECS]
  ])
    for (const [type, spec] of Object.entries(specs)) {
      const params = spec.bool ? ['must', 'filter', 'should', 'must_not', 'minimum_should_match'] : spec.params || [];
      for (const k of [...params, NAME]) {
        for (const v of VALUES) {
          probe(wrapped[where](type, { [k]: v }), `${type}.${k}`);
          if (spec.field) probe(wrapped[where](type, { [NAME]: { [k]: v } }), `${type}.champ.${k}`);
        }
        numbers(wrapped[where](type, { [k]: NUMBER }), `${type}.${k}`);
        if (spec.field) numbers(wrapped[where](type, { [NAME]: { [k]: NUMBER } }), `${type}.${k}`);
      }
    }
  const body = {
    sort: [{ [NAME]: { order: 'desc', missing: TEXT } }, NAME, { _script: { type: 'number', script, order: 'asc' } }],
    _source: { includes: [NAME, `${NAME}.*`], excludes: [TEXT] },
    fields: [NAME, { field: NAME, format: TEXT }],
    script_fields: { [NAME]: { script } },
    runtime_mappings: { [NAME]: { type: 'keyword', script } },
    post_filter: { term: { [NAME]: TEXT } },
    search_after: [TEXT, NUMBER],
    collapse: { field: NAME, inner_hits: { name: NAME, size: 3 } },
    highlight: { fields: { [NAME]: {} } },
    suggest: { [NAME]: { text: TEXT } },
    knn: { field: NAME, query_vector: [NUMBER] },
    [NAME]: TEXT
  };
  for (const [k, v] of Object.entries(body)) probe({ [k]: v }, k);
  probe({ query: { [NAME]: { [NAME]: TEXT } } }, 'clause inconnue');
  probe({ aggs: { [NAME]: { [NAME]: { field: NAME, [NAME]: TEXT } } } }, 'agrégation inconnue');
  for (const text of [
    `${NAME}:"${TEXT}" AND ${NAME}:>${NUMBER} OR (zorglub~2 québec^3) -${NAME}:/zor(?:glub|g)[a-z]+secret{2,}/`,
    `${NAME}:[zorglub TO "${TEXT}"] _exists_:${NAME} zorglub\\ secret`,
    `{"json": "${TEXT}"}`
  ]) {
    probe({ query: { query_string: { query: text, default_field: NAME } } }, 'query_string');
    probe({ query: { regexp: { [NAME]: text } } }, 'regexp');
  }
  check(
    !leaks.length,
    `témoins : aucun nom, texte ni nombre de script dans ${n} requêtes masquées`,
    leaks.slice(0, 5).join('\n')
  );
  check(
    !removed.length,
    'témoins : la lecture masque tout elle-même, la relecture finale n’a rien à retirer',
    [...new Set(removed)].slice(0, 12).join(', ')
  );
  const OPTIONS =
    'size from shard_size min_doc_count shard_min_doc_count max_doc_count interval offset precision precision_threshold percents slop max_expansions prefix_length max_determinized_states boost tie_breaker cutoff_frequency buckets window shift lag predict sigma compression negative_boost max_boost max_docs_per_value phrase_slop fuzzy_prefix_length fuzzy_max_expansions fuzziness minimum_should_match'.split(
      ' '
    );
  const strange = [...kept].filter(k => !OPTIONS.includes(k));
  check(!strange.length, 'témoins : seules des options de réglage gardent leur nombre', strange.join(', '));

  const esql = [
    `FROM ${NAME}-*,autre METADATA _id | WHERE ${NAME} == "${TEXT}" AND ${NAME}.x > ${NUMBER} | EVAL \`${TEXT}\` = CONCAT(${NAME}, "${TEXT}") /* ${TEXT} */ | STATS ${NAME} = SUM(${NAME}.x) WHERE ${NAME} LIKE "zorglub*" BY BUCKET(@timestamp, 50, ?_tstart, ?_tend), \`${TEXT}\` // ${TEXT}`,
    `TS ${NAME} | GROK ${NAME} "%{WORD:zorglub} québec:%{ZORGLUB:secret}" | DISSECT ${NAME} "%{zorglub} secret %{+x}" | RENAME ${NAME} AS zorglub | KEEP zorglub*, *secret | LOOKUP JOIN ${NAME}_ref ON ${NAME} | ENRICH ${NAME} ON ${NAME} WITH zorglub = secret`,
    `ROW ${NAME} = ["${TEXT}", "zorglub"], b = ${NUMBER} | WHERE ${NAME} RLIKE "zor.*[abc]secret" OR KQL("${NAME}: \\"${TEXT}\\"") OR MATCH(${NAME}, "${TEXT}", {"operator": "AND"}) | SORT ${NAME} | LIMIT 10`,
    `FROM ${NAME} | WHERE ${NAME} IN (FROM ${NAME} | KEEP ${NAME}) | FORK (WHERE ${NAME} == ${NUMBER}) (STATS COUNT(*) BY ${NAME}) | ${NAME} zorglub`
  ];
  const bad = esql
    .map(
      q =>
        shared(
          { esql: q, index: `${NAME}-*`, filter: { term: { [NAME]: TEXT } }, vars: { [NAME]: TEXT } },
          cfg,
          {},
          NAME
        ).rep
    )
    .filter(r => TRACES.test(J(r)));
  check(!bad.length, 'témoins : rien non plus dans une requête ES|QL, son filtre et ses variables', J(bad[0]));

  const view = {
    other: { [NAME]: { label: TEXT } },
    auto: { [NAME]: true },
    steps: { [NAME]: { field: NAME, maxBars: 50 } },
    time: { from: TEXT },
    table: {
      path: [NAME],
      date: NAME,
      cols: [
        { id: 'c1', op: 'path', path: `${NAME}>${NAME}.95` },
        { id: 'c2', op: 'math', ast: { fn: 'divide', args: [{ ref: 'c1' }, NUMBER] } }
      ],
      show: [{ id: 'c2', name: TEXT }]
    }
  };
  const seen = shared({ dsl: { size: 0 }, view, index: NAME }, cfg, {}, NAME).rep;
  check(
    !TRACES.test(J(seen)),
    'témoins : rien non plus dans la vue d’un panneau Kibana',
    J(seen.items[0].queries[0].query)
  );
}

/* ---------- B. Le masque garde le verdict ---------- */
{
  const sig = t => `${verdictNow(t)} ${codesNow(t).join()} ${(t.statements || []).length}`;
  for (const [variant, label] of [
    ['N', 'colonnes déclarées'],
    ['S', 'sans schéma']
  ]) {
    const lost = [];
    for (const c of CASES) {
      const own = E.mergeConfig(
        E.mergeConfig(E.DEFAULT_CONFIG, variant === 'S' ? {} : configOverride(variant)),
        c.config || {}
      );
      const t = E.translateDSL(J(c.dsl), own, { index: INDEX });
      const back = shared({ dsl: c.dsl, index: INDEX }, own, t, t.table || own.clickhouse.default_table).again();
      if (sig(t) !== sig(back)) lost.push(`${c.id} (${sig(t)} → ${sig(back)})`);
    }
    check(
      !lost.length,
      `${CASES.length} requêtes du banc, ${label} : même verdict et mêmes remarques une fois masquées`,
      lost.join(' ; ')
    );
  }
}
if (process.env.ELASTIC_INTEGRATIONS && packages(process.env.ELASTIC_INTEGRATIONS).length) {
  const src = process.env.ELASTIC_INTEGRATIONS;
  const base = E.mergeConfig(E.DEFAULT_CONFIG, {});
  const lost = [];
  const leaks = [];
  let n = 0;
  for (const p of packages(src)) {
    const all = objects(src, p);
    const text = all.map(o => J(o)).join('\n');
    for (const d of all.filter(o => o.type === 'dashboard')) {
      const board = E.kibanaBoard([text], base, {
        key: `dashboard:${d.id}`,
        names: ['x'],
        timeZone: null,
        seconds: 86400
      });
      for (const q of board.groups.flatMap(g => g.panels).flatMap(x => x.queries)) {
        if (!q.dsl && q.esql === undefined) continue;
        n++;
        const x = { dsl: q.dsl, esql: q.esql, filter: q.filter, vars: q.vars, view: q.view, index: q.pattern };
        const read = (y, c) =>
          y.esql !== undefined
            ? E.translateESQL(y.esql, c, { index: y.index, filter: y.filter || null, vars: y.vars, bindVars: true })
            : E.translateDSL(J(y.dsl), c, { index: y.index, ...(y.view && { view: y.view }) });
        const t = read(x, base);
        const { rep, again } = shared(x, base, t, t.table || q.table);
        if (rep.removed_words) leaks.push(`${p}/${d.id}`);
        if (`${verdictNow(t)} ${codesNow(t)}` !== `${verdictNow(again())} ${codesNow(again())}`)
          lost.push(`${p}/${d.id}/${q.title}`);
      }
    }
  }
  // Trois requêtes : une longue liste raccourcie, une variable qui choisit une fonction par motif, une carte nommée à part
  check(
    lost.length <= n / 1000,
    `${n} requêtes des tableaux d’Elastic : même verdict une fois masquées, à ${lost.length} près`,
    lost.slice(0, 12).join(' ; ')
  );
  check(!leaks.length, 'tableaux d’Elastic : la relecture finale n’a rien à retirer', leaks.slice(0, 12).join(' ; '));
}

/* ---------- C. Les messages ---------- */
{
  traceTexts(true);
  const field = 'zorglub';
  const inner = fr`champ « ${field} » absent`;
  const said = fr`traduction : ${inner}`;
  check(
    withoutValues(said) === 'traduction : champ « … » absent' && withoutValues('zorglub') === '…',
    'un texte garde les mots de Passerelle, emboîtés compris, et perd ses valeurs',
    withoutValues(said)
  );
  traceTexts(false);
  check(withoutValues(said) === '…', 'un texte qui n’a pas été suivi est une valeur tout entière');
  const refused = E.shareError(
    'clickhouse',
    "Code: 43. DB::Exception: Illegal types of arguments (Nullable(String), UInt16) of function greaterOrEquals: In scope SELECT zorglub FROM secret.table WHERE nom = 'Québec'. (ILLEGAL_TYPE_OF_ARGUMENT) (version 26.9.9.28 (official build))"
  );
  check(
    refused.code === 43 &&
      refused.name === 'ILLEGAL_TYPE_OF_ARGUMENT' &&
      refused.text === 'Illegal types of arguments (Nullable(String), UInt16) of function greaterOrEquals:',
    'une erreur de ClickHouse garde son code, son nom et les mots qui disent la cause',
    J(refused)
  );
  const unknown = E.shareError(
    'clickhouse',
    "Code: 47. DB::Exception: Unknown expression identifier `zorglub.secret` in scope SELECT `zorglub.secret` FROM t. Maybe you meant: ['zorglub']. (UNKNOWN_IDENTIFIER)"
  );
  check(unknown.code === 47 && !TRACES.test(J(unknown)), 'une colonne inconnue n’est pas citée', J(unknown));
  const es = E.shareError(
    'elasticsearch',
    'HTTP 400 illegal_argument_exception : Fielddata is disabled on [zorglub] in [secret-2026]. Text fields are not optimised for operations'
  );
  check(
    es.status === 400 &&
      es.name === 'illegal_argument_exception' &&
      /disabled/.test(es.text) &&
      !TRACES.test(J(es)) &&
      !/2026/.test(J(es)),
    'une erreur d’Elasticsearch garde son type',
    J(es)
  );
}

console.log(failures ? `\n${failures} échec(s)` : '\nRapport sans données : tout passe.');
process.exitCode = failures ? 1 : 0;
