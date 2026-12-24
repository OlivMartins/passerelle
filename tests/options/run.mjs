#!/usr/bin/env node
/*
 * Options acceptées : aucune ne se perd en silence.
 *
 *   node tests/options/run.mjs
 *
 * dsl-strict.js liste les options que la traduction connaît. Une option connue mais jamais appliquée rend un SQL faux
 * annoncé « prête » : hard_bounds, missing et min_doc_count l’ont été sur certaines agrégations. Chaque option est donc
 * essayée ici avec une valeur qui change le résultat dans Elasticsearch. Elle doit changer le SQL, ou produire une remarque
 * « à vérifier » ou « à reprendre ». Sinon elle est déclarée dans SANS_EFFET, avec la raison.
 */
import '../francais.mjs';
import * as E from '../../src/engine/index.js';
import { AGG_SPECS, QUERY_SPECS } from '../../src/engine/dsl-strict.js';
import { configOverride, INDEX } from '../differential/dataset.mjs';

const cfg = E.mergeConfig(E.DEFAULT_CONFIG, configOverride('N'));

/* ---------- Une requête par type, et une valeur par option ---------- */
const TS = '@timestamp';
const AGGS = {
  avg: { field: 'retries' },
  sum: { field: 'retries' },
  min: { field: 'retries' },
  max: { field: 'retries' },
  value_count: { field: 'retries' },
  cardinality: { field: 'retries' },
  stats: { field: 'retries' },
  extended_stats: { field: 'retries' },
  percentiles: { field: 'retries' },
  percentile_ranks: { field: 'retries', values: [2] },
  weighted_avg: { value: { field: 'retries' }, weight: { field: 'bytes' } },
  top_metrics: { metrics: { field: 'bytes' }, sort: { [TS]: 'desc' } },
  boxplot: { field: 'retries' },
  rate: { field: 'bytes', unit: 'hour' },
  top_hits: { sort: [{ [TS]: 'desc' }] },
  terms: { field: 'retries' },
  multi_terms: { terms: [{ field: 'service' }, { field: 'env' }] },
  rare_terms: { field: 'env' },
  significant_terms: { field: 'service' },
  significant_text: { field: 'message' },
  date_histogram: { field: 'embauche', calendar_interval: 'year', min_doc_count: 1 },
  auto_date_histogram: { field: TS },
  histogram: { field: 'retries', interval: 2, min_doc_count: 1 },
  range: { field: 'retries', ranges: [{ to: 2 }, { from: 2 }] },
  date_range: {
    field: 'embauche',
    ranges: [
      { key: 'a', to: '1970-01-01' },
      { key: 'b', from: '1970-01-01' }
    ]
  },
  ip_range: { field: 'pair_ip', ranges: [{ to: '192.168.1.0' }, { from: '192.168.1.0' }] },
  filters: { filters: { a: { term: { service: 'api' } } } },
  composite: { sources: [{ a: { terms: { field: 'service' } } }] },
  geohash_grid: { field: 'location' },
  geotile_grid: { field: 'location' },
  sampler: {},
  diversified_sampler: { field: 'service' }
};
const QUERIES = {
  term: { service: { value: 'api' } },
  range: { [TS]: { gte: '2026-03-10' } },
  prefix: { service: { value: 'a' } },
  wildcard: { service: { value: 'a*' } },
  regexp: { service: { value: 'a.*' } },
  fuzzy: { service: { value: 'apii' } },
  match: { message: { query: 'connection reset', fuzziness: 1 } },
  match_phrase: { message: { query: 'connection reset' } },
  match_phrase_prefix: { message: { query: 'connection res' } },
  match_bool_prefix: { message: { query: 'connection res' } },
  multi_match: { query: 'connection reset', fields: ['message', 'title'], fuzziness: 1 },
  combined_fields: { query: 'connection reset', fields: ['message', 'title'] },
  query_string: { query: 'connection resett~ "a b"' },
  simple_query_string: { query: 'connection resett~1', fields: ['message'] },
  dis_max: { queries: [{ term: { service: 'api' } }] },
  function_score: { query: { term: { service: 'api' } } },
  nested: { path: 'a', query: { term: { 'a.b': 1 } } },
  geo_distance: { distance: '10km', location: { lat: 48, lon: 2 } }
};
const isDate = t => t === 'date_histogram' || t === 'date_range' || t === 'auto_date_histogram';
const AGG_VALUES = {
  field: () => 'latency_ms',
  script: () => "doc['bytes'].value * 2",
  missing: t => (isDate(t) ? '2000-01-01' : t === 'ip_range' ? '192.168.0.1' : t === 'rare_terms' ? 'x' : 7),
  percents: () => [10],
  size: () => 7,
  from: () => 2,
  sort: () => [{ bytes: 'desc' }],
  _source: () => ['host'],
  fields: () => ['host'],
  docvalue_fields: () => ['host'],
  stored_fields: () => ['host'],
  script_fields: () => ({ x: { script: "doc['bytes'].value" } }),
  order: t => (/histogram/.test(t) ? { _key: 'desc' } : { _key: 'asc' }),
  min_doc_count: () => 5,
  shard_min_doc_count: () => 5,
  include: () => ['1'],
  exclude: () => ['1'],
  mode: () => 'value_count',
  unit: () => 'day',
  offset: t => (t === 'histogram' ? 1 : '+1h'),
  extended_bounds: t => (t === 'histogram' ? { min: -10, max: 20 } : { min: '1940', max: '2020' }),
  hard_bounds: t => (t === 'histogram' ? { min: 0, max: 2 } : { min: '1960', max: '1980' }),
  fixed_interval: () => '30d',
  interval: () => 5,
  time_zone: () => 'Europe/Paris',
  buckets: () => 5,
  minimum_interval: () => 'day',
  max_doc_count: () => 3,
  precision: t => (t === 'rare_terms' ? 0.01 : 4),
  background_filter: () => ({ term: { level: 'ERROR' } }),
  other_bucket: () => true,
  other_bucket_key: () => 'reste',
  bounds: () => ({ top_left: { lat: 50, lon: 0 }, bottom_right: { lat: 40, lon: 5 } }),
  max_docs_per_value: () => 3,
  after: () => ({ a: 'api' }),
  mutual_information: () => ({}),
  chi_square: () => ({}),
  gnd: () => ({}),
  percentage: () => ({}),
  script_heuristic: () => ({ script: 'params._subset_freq' }),
  filter_duplicate_text: () => true,
  source_fields: () => ['title'],
  hdr: () => ({ number_of_significant_value_digits: 3 }),
  weight: () => ({ field: 'latency_ms' })
};
const QUERY_VALUES = {
  case_insensitive: true,
  gt: '2026-03-09',
  lt: '2026-03-12',
  lte: '2026-03-11',
  from: '2026-03-11',
  to: '2026-03-12',
  format: 'dd/MM/yyyy',
  time_zone: 'Europe/Paris',
  flags: 'NONE',
  fuzziness: 3,
  max_expansions: 3,
  prefix_length: 2,
  transpositions: false,
  operator: 'and',
  minimum_should_match: 2,
  analyzer: 'whitespace',
  fuzzy_transpositions: false,
  cutoff_frequency: 0.1,
  slop: 3,
  type: 'phrase',
  default_field: 'title',
  fields: ['title'],
  default_operator: 'AND',
  quote_analyzer: 'whitespace',
  allow_leading_wildcard: false,
  fuzzy_prefix_length: 2,
  quote_field_suffix: '.exact',
  phrase_slop: 2,
  escape: true,
  inner_hits: {},
  min_score: 3
};

/* ---------- Options sans effet sur les lignes ni sur les valeurs ---------- */
const MISE_EN_FORME = 'mise en forme de la réponse : la valeur ne change pas';
const EXECUTION = 'manière de calculer, pas ce qui est calculé';
const SCORE = 'ne change que le score, que SQL n’a pas (voir la remarque « Documents choisis par pertinence »)';
const TYPE = 'type supposé d’un champ absent du mapping : le schéma de la table le donne';
const APPROCHE = 'précision d’un calcul approché, dont Elasticsearch ne garantit pas la valeur';
const DOCUMENT = 'métadonnée jointe au document rendu, sans effet sur le choix des documents';
const TOLERANCE = 'accepte une valeur mal formée au lieu de refuser la requête';
const COMPLET = 'Elasticsearch s’arrête à un nombre de mots proches ; la traduction les trouve tous et le dit (fuzzy)';
const VIDE = 'ne joue que si l’analyse ne laisse aucun mot : appliquée dans ce cas';
const PLAGE = 'ne concerne que les champs de type plage (date_range, ip_range…), que la table n’a pas';
const SANS_EFFET = {
  format: MISE_EN_FORME,
  keyed: MISE_EN_FORME,
  show_term_doc_count_error: MISE_EN_FORME,
  value_type: TYPE,
  execution_hint: EXECUTION,
  collect_mode: EXECUTION,
  rehash: EXECUTION,
  rewrite: EXECUTION,
  fuzzy_rewrite: EXECUTION,
  max_determinized_states: EXECUTION,
  use_dis_max: EXECUTION,
  split_on_whitespace: 'retirée d’Elasticsearch, qui l’ignore',
  enable_position_increments: 'retirée d’Elasticsearch, qui l’ignore',
  shard_size: APPROCHE,
  precision_threshold: APPROCHE,
  tdigest: APPROCHE,
  compression: APPROCHE,
  'rare_terms.precision': APPROCHE,
  'extended_stats.sigma': 'écart des bornes std_deviation_bounds, que la traduction ne rend pas',
  highlight: DOCUMENT,
  explain: DOCUMENT,
  version: DOCUMENT,
  seq_no_primary_term: DOCUMENT,
  track_scores: DOCUMENT,
  tie_breaker: SCORE,
  score_mode: SCORE,
  boost_mode: SCORE,
  max_boost: SCORE,
  weight: SCORE,
  functions: SCORE,
  random_score: SCORE,
  field_value_factor: SCORE,
  script_score: SCORE,
  gauss: SCORE,
  linear: SCORE,
  exp: SCORE,
  lenient: TOLERANCE,
  ignore_unmapped: TOLERANCE,
  validation_method: TOLERANCE,
  zero_terms_query: VIDE,
  fuzzy_max_expansions: COMPLET,
  'fuzzy.max_expansions': COMPLET,
  'match.max_expansions': COMPLET,
  'multi_match.max_expansions': COMPLET,
  auto_generate_synonyms_phrase_query:
    'ne joue que sur des synonymes de plusieurs mots, qui demandent un analyseur signalé à part',
  analyze_wildcard: 'un motif est cherché dans les mots du texte dans les deux cas',
  relation: PLAGE,
  include_lower: 'ne joue qu’avec from : appliquée avec lui',
  include_upper: 'ne joue qu’avec to : appliquée avec lui',
  distance_type: 'deux formules de distance, à moins d’un mètre près sur ces rayons',
  prefix_length: 'ne joue qu’avec fuzziness, elle-même à reprendre ici',
  fuzzy_transpositions: 'ne joue qu’avec fuzziness, elle-même à reprendre ici',
  jlh: 'le score par défaut',
  wildcard: 'autre nom de value'
};
// Le verdict est déjà « à vérifier » ou « à reprendre » pour toute requête de ce type
const DEJA_SIGNALE = new Set(['significant_text', 'nested', 'auto_date_histogram', 'sampler', 'diversified_sampler']);

/* ---------- Essai ---------- */
const read = dsl => {
  const r = E.translateDSL(JSON.stringify(dsl), cfg, { index: INDEX });
  const said = (r.notes || []).filter(n => n.level === 'warn' || n.level === 'err').map(n => n.title + n.detail);
  return { text: [r.sql || r.error, ...said].join('\n'), verdict: E.verdictOf(r) };
};
const lost = [];
const idle = new Set(Object.keys(SANS_EFFET));
let tried = 0;
function attempt(type, option, before, after) {
  const why = SANS_EFFET[`${type}.${option}`] ? `${type}.${option}` : SANS_EFFET[option] ? option : null;
  if (!after) {
    if (why) idle.delete(why);
    else lost.push(`${type}.${option} : aucune valeur d’essai`);
    return;
  }
  tried++;
  if (before.text !== after.text) return;
  if (why) idle.delete(why);
  else if (before.verdict === 'ready' || !DEJA_SIGNALE.has(type)) lost.push(`${type}.${option}`);
}
// Une agrégation qui demande un parent : rate dans un date_histogram, top_hits dans un terms
const around = (type, body) =>
  type === 'rate'
    ? { h: { date_histogram: { field: TS, calendar_interval: 'day' }, aggs: { x: { rate: body } } } }
    : type === 'top_hits'
      ? { h: { terms: { field: 'service' }, aggs: { x: { top_hits: body } } } }
      : { x: { [type]: body } };
for (const [type, spec] of Object.entries(AGG_SPECS)) {
  const base = AGGS[type];
  if (!base || !spec.params) continue;
  const before = read({ size: 0, aggs: around(type, base) });
  for (const option of spec.params) {
    const make = AGG_VALUES[option];
    if (!make && option in base) continue;
    let body = make && Object.assign({}, base, { [option]: make(type) });
    if (body && type === 'date_histogram' && /interval$/.test(option)) {
      body = Object.assign({}, body, { [option]: option === 'interval' ? '30d' : body[option] });
      delete body.calendar_interval;
    }
    // Sans tranche vide à rendre, étendre la série n’a pas d’effet
    if (option === 'extended_bounds') {
      const zero = { min_doc_count: 0 };
      const all = x => read({ size: 0, aggs: around(type, Object.assign({}, x, zero)) });
      attempt(type, option, all(base), all(body));
      continue;
    }
    attempt(type, option, before, body && read({ size: 0, aggs: around(type, body) }));
  }
}
for (const [type, spec] of Object.entries(QUERY_SPECS)) {
  const base = QUERIES[type];
  if (!base || !spec.params) continue;
  const field = Object.keys(base)[0];
  const ask = body => read({ size: 0, track_total_hits: true, query: { [type]: body } });
  const before = ask(base);
  for (const option of spec.params) {
    const inner = spec.field ? base[field] : base;
    if (!(option in QUERY_VALUES) && option in inner) continue;
    const body = Object.assign({}, inner, { [option]: QUERY_VALUES[option] });
    attempt(type, option, before, option in QUERY_VALUES && ask(spec.field ? { [field]: body } : body));
  }
}

const ok = !lost.length && !idle.size && tried > 150;
if (lost.length) console.log(`✗ options acceptées, sans effet et sans remarque : ${lost.join(', ')}`);
if (idle.size) console.log(`✗ SANS_EFFET cite des options qui n’en ont plus besoin : ${[...idle].join(', ')}`);
console.log(ok ? `Options : ${tried} essais, tout passe.` : `${tried} essais`);
process.exit(ok ? 0 : 1);
