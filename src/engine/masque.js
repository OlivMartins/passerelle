/*
 * Passerelle — moteur : une requête dont il ne reste que la forme.
 *
 * Pour corriger une traduction, il faut la requête ; mais une requête de production porte des noms et des valeurs qui ne
 * doivent pas quitter l’entreprise. Mask rend la même requête, avec :
 *
 *   c1, c2…    chaque mot d’un nom (champ, colonne, agrégation, variable) ; « . », « _ » et .keyword restent, si bien que
 *              service.name et service_name deviennent c1.c2 et c1_c2
 *   i1, t1…    chaque mot d’un nom d’index, d’un nom de table
 *   v1, V2…    chaque mot d’une valeur ; la ponctuation et les jokers restent, une majuscule aussi
 *   1, 2, 3…   un nombre, par son rang dans la requête : l’ordre reste, pas la valeur
 *   2020-01-0n une date, par son rang ; 192.0.2.n, une adresse
 *
 * Ce qui reste en clair est public : les mots du DSL, d’ES|QL et de Painless, les options (tailles, intervalles, fuseaux).
 *
 * La règle va dans ce sens-là : tout est masqué, sauf ce qui figure dans un vocabulaire. sieve() relit le résultat mot par
 * mot et retire ce qui n’en est pas ; un oubli de la lecture laisse donc un « … », jamais une donnée.
 */
import { isObj } from './base.js';
import { DSL_WORDS, QUERY_SPECS } from './dsl-strict.js';
import { ESQL_FUNCTIONS } from './esql.js';
import { esqlTokens, esqlUnit } from './esql-parse.js';

const words = s => s.split(/\s+/).filter(Boolean);

/* ---------- Vocabulaires publics ---------- */
// Clauses et agrégations d’Elasticsearch que la traduction ne connaît pas, et leurs options
const MORE_DSL = words(`
  geo_shape geo_bounding_box geo_polygon more_like_this percolate intervals has_child has_parent parent_id span_term
  span_near span_or span_not span_first span_multi span_containing span_within span_field_masking terms_set wrapper
  rank_feature distance_feature pinned rule semantic sparse_vector text_expansion weighted_tokens knn shape
  top_left bottom_right top_right bottom_left lat lon coordinates like unlike max_query_terms min_term_freq min_doc_freq
  minimum_should_match_field minimum_should_match_script all_of any_of ordered max_gaps clauses in_order filter prefix
  scripted_metric adjacency_matrix children parent geo_bounds geo_centroid geo_line geohex_grid matrix_stats
  median_absolute_deviation string_stats t_test time_series ip_prefix categorize_text frequent_item_sets
  variable_width_histogram random_sampler bucket_correlation bucket_count_ks_test change_point inference
  moving_percentiles normalize cartesian_bounds cartesian_centroid init_script map_script combine_script reduce_script
  prefix_length is_ipv6 append_prefix_length probability seed numeric_type nested unmapped_type missing max_children
  _script script lang source params id index routing includes excludes include exclude partition num_partitions
  key from to mask ranges min max after name_field value weight metrics field fields terms sources origin offset decay
  scale gauss linear exp factor modifier functions pit keep_alive relation eq total hits inner_hits _name path method
  time_range query filters aggs aggregations meta periode autre other auto steps table cols show folds by op of fn
  empty partial date name label maxBars reverse differences scale unit window counter_rate overall cumulative_sum
  moving_average const math args lower upper style esql dsl vars view time index clickhouse default_table index_mapping
  time_field timezone text_fields text_match ip_fields version_fields field_mapping columns empty_as_missing attributes
  attribute_types dimensions composite_mode lists threshold tables analyzers type tokenizer char_filter point timestamp
  group_by size_field include_sort long_lists ecs_arrays ast ref num named shifted reducedTimeRange
  abs add cbrt ceil clamp counter_rate cube cumulative_sum defaults differences divide eq exp fix floor gt gte ifelse log lt
  lte mod multiply now pick_max pick_min pow round sqrt square subtract average overall_max overall_min overall_sum
  overall_average geo location logs metrics traces synthetics profiling ds last_value unique_count percentile percentile_rank time_from time_to`);
const DISTANCES =
  words(`in inch yd yards ft feet km kilometers NM nmi nauticalmiles mm millimeters cm centimeters mi miles m
  meters`);
// Valeurs d’option
const ENUM_WORDS = words(`
  asc desc _first _last value list min max avg sum median none and or AND OR all any skip insert_zeros keep_values
  global_ordinals map breadth_first depth_first best_fields most_fields cross_fields phrase phrase_prefix bool_prefix
  best_compression painless expression mustache long double float integer short byte unsigned_long half_float scaled_float
  keyword text date date_nanos boolean ip version geo_point geo_shape object nested wildcard constant_keyword string
  number lookup composite intersects within contains disjoint arc plane strict coerce ignore_malformed first last
  total_count multiply replace constant_score constant_score_boolean scoring_boolean simple linear ewma holt holt_winters
  minute hour day week month quarter year second millisecond millis epoch_millis epoch_second strict_date_optional_time
  date_optional_time strict_date_optional_time_nanos strict_date_time strict_date strict_date_hour_minute_second
  strict_year_month_day yyyy basic_date basic_date_time iso8601 date_time standard whitespace english french
  lowercase stop snowball asciifolding html_strip custom pattern ngram edge_ngram tokens page stream docs top_hits
  kuery lucene exact true false null AUTO`);
const PAINLESS = words(`
  doc ctx emit return if else for while do in new null true false instanceof def int long double float boolean byte short
  char String Math Instant ZonedDateTime LocalDateTime LocalDate ZoneId ZoneOffset ChronoUnit ChronoField Duration Period
  List Map Set ArrayList HashMap HashSet Integer Long Double Boolean Float Arrays Collections Objects StringBuilder value
  values size length empty isEmpty contains containsKey containsValue startsWith endsWith indexOf lastIndexOf substring
  splitOnToken split toLowerCase toUpperCase trim replace replaceAll replaceFirst equals equalsIgnoreCase matches matcher
  find group get getOrDefault put add remove join toString valueOf parseInt parseLong parseDouble abs round floor ceil max
  min pow sqrt log log10 exp signum random getMillis toInstant toEpochMilli toEpochSecond getHour getMinute getSecond
  getDayOfWeek getDayOfWeekEnum getDayOfMonth getDayOfYear getMonthValue getMonth getYear hourOfDay minuteOfHour dayOfWeek
  dayOfMonth dayOfYear monthValue monthOfYear year hour minute second getValue getDisplayName TextStyle FULL SHORT Locale
  ROOT ENGLISH FRENCH ofEpochMilli ofEpochSecond ofInstant atZone withZoneSameInstant truncatedTo plus minus plusDays
  minusDays plusHours minusHours ofPattern DateTimeFormatter ISO_INSTANT format parse between MILLIS SECONDS MINUTES HOURS
  DAYS WEEKS MONTHS YEARS UTC break continue try catch throw Exception MovingFunctions unweightedAvg linearWeightedAvg ewma
  holt holtWinters stdDev sum state count stream collect Collectors filter map forEach sort compareTo hashCode MIN_VALUE
  MAX_VALUE POSITIVE_INFINITY NaN isNaN of Character isDigit isLetter isLetterOrDigit
  isUpperCase isLowerCase isWhitespace getNumericValue encodeBase64 decodeBase64 sha1 sha256 md5 getZone toLocalDate
  toLocalDateTime getOffset ofHours getDate field grok dissect extract saturation sigmoid cosineSimilarity dotProduct lat lon
  arcDistance planeDistance charAt concat append params it var final static void`);
// ES|QL : commandes, mots de la syntaxe, types, et noms que certaines fonctions attendent entre guillemets
const ESQL_COMMANDS = words(`
  from ts row show where stats eval sort limit keep drop rename dissect grok join left right inner lookup enrich mv_expand
  inlinestats inline set change_point completion fuse highlight insist metrics_info mmr promql rerank sample fork ts_info
  uri_parts registered_domain user_agent external`);
const ESQL_SYNTAX = words(`
  where by as asc desc nulls and or not in like rlike is null true false on with metadata`);
const ESQL_TYPES = words(`
  date date_period time_duration datetime date_nanos integer int long double unsigned_long string keyword text boolean bool
  ip version geo_point geo_shape cartesian_point cartesian_shape dense_vector aggregate_metric_double counter_integer
  counter_long counter_double semantic_text tdigest histogram exponential_histogram`);
const ESQL_SETTINGS = words('unmapped_fields nullify load default approximation time_zone fail');
const DATE_PARTS = words(`
  aligned_day_of_week_in_month aligned_day_of_week_in_year aligned_week_of_month aligned_week_of_year ampm_of_day
  clock_hour_of_ampm clock_hour_of_day day_of_month day_of_week day_of_year epoch_day era hour_of_ampm hour_of_day
  instant_seconds micro_of_day micro_of_second milli_of_day milli_of_second minute_of_day minute_of_hour month_of_year
  nano_of_day nano_of_second offset_seconds proleptic_month second_of_day second_of_minute year year_of_era
  microsecond microseconds nanosecond nanoseconds milliseconds seconds minutes hours days weeks months quarters years
  yy yyyy qq mm dy dd wk ww dw hh mi n ss ms mcs ns`);
const ESQL_WORDS = [
  ...ESQL_COMMANDS,
  ...ESQL_SYNTAX,
  ...ESQL_TYPES,
  ...ESQL_SETTINGS,
  ...DATE_PARTS,
  'first',
  'last',
  'append_separator'
];
export const GROK_WORDS = words(`
  USERNAME USER EMAILLOCALPART EMAILADDRESS HTTPDUSER INT BASE10NUM NUMBER BASE16NUM BASE16FLOAT POSINT NONNEGINT WORD
  NOTSPACE SPACE DATA GREEDYDATA QUOTEDSTRING QS UUID URN MAC CISCOMAC WINDOWSMAC COMMONMAC IPV6 IPV4 IP HOSTNAME IPORHOST
  HOST HOSTPORT PATH UNIXPATH TTY WINPATH URIPROTO URIHOST URIPATH URIPARAM URIPATHPARAM URI MONTH MONTHNUM MONTHNUM2
  MONTHDAY DAY YEAR HOUR MINUTE SECOND TIME DATE_US DATE_EU ISO8601_TIMEZONE ISO8601_SECOND TIMESTAMP_ISO8601 DATE
  DATESTAMP TZ DATESTAMP_RFC822 DATESTAMP_RFC2822 DATESTAMP_OTHER DATESTAMP_EVENTLOG SYSLOGTIMESTAMP PROG SYSLOGPROG
  SYSLOGHOST SYSLOGFACILITY HTTPDATE LOGLEVEL COMMONAPACHELOG COMBINEDAPACHELOG`);
const CH_TYPES = words(`
  String FixedString UInt8 UInt16 UInt32 UInt64 UInt128 UInt256 Int8 Int16 Int32 Int64 Int128 Int256 Float32 Float64
  BFloat16 Decimal Decimal32 Decimal64 Decimal128 Decimal256 Bool Date Date32 DateTime DateTime32 DateTime64 Time Time64
  UUID IPv4 IPv6 Enum8 Enum16 Array Map Tuple Nullable LowCardinality Nested JSON Object Dynamic Variant Nothing Point Ring
  Polygon MultiPolygon AggregateFunction SimpleAggregateFunction Interval QBit`);
const META = new Set(
  words(`@timestamp _id _index _source _score _doc _shard_doc _key _term _count _bucket_count _ignored _routing _type _tier
  _size _version _seq_no _exists_ _missing_ _value _agg _interval _tstart _tend _index_mode _slice _fork _first _last _none_`)
);
// Types de flux de données : logs-nginx.access-default
const STREAMS = new Set(['logs', 'metrics', 'traces', 'synthetics', 'profiling', 'ds']);
// Mots de fin d’un nom que la traduction lit : service.keyword, source.ip
const ENDINGS = new Set(['keyword', 'text', 'ip']);
const METRIC_PARTS = new Set(
  words(`value values avg min max sum count sum_of_squares variance variance_population variance_sampling std_deviation
  std_deviation_population std_deviation_sampling std_deviation_bounds upper lower q1 q2 q3 doc_count key`)
);
const COMMANDS = new Set(ESQL_COMMANDS);
const SYNTAX = new Set(ESQL_SYNTAX);
const TYPES = new Set(ESQL_TYPES);
const PARTS = new Set(DATE_PARTS);
const FUNCTIONS = new Set(ESQL_FUNCTIONS);
const PAINLESS_WORDS = new Set(PAINLESS);
const GROKS = new Set(GROK_WORDS);
const OPTIONS = new Set([...DSL_WORDS, ...MORE_DSL]);
const ENUMS = new Set([...ENUM_WORDS, ...DSL_WORDS]);
const PUBLIC = new Set([
  ...OPTIONS,
  ...ENUM_WORDS,
  ...PAINLESS,
  ...ESQL_WORDS,
  ...ESQL_FUNCTIONS,
  ...GROK_WORDS,
  ...CH_TYPES,
  ...DISTANCES,
  ...META
]);
// Un nom d’option ou de type qu’on peut montrer dans un message
export const publicWord = v => typeof v === 'string' && PUBLIC.has(v);

/* ---------- Clés du DSL dont la valeur est une option ---------- */
const FIELD_KEYS = new Set('field fields default_field path name_field source_fields'.split(' '));
const NAME_LISTS = new Set('_source includes excludes docvalue_fields stored_fields'.split(' '));
const COUNT_KEYS = new Set(
  words(`size from shard_size min_doc_count shard_min_doc_count max_doc_count interval offset precision precision_threshold
  percents slop max_expansions prefix_length max_determinized_states boost tie_breaker cutoff_frequency buckets window shift
  lag predict sigma compression number_of_significant_value_digits track_total_hits terminate_after num_partitions partition
  probability negative_boost max_boost decay max_docs_per_value phrase_slop fuzzy_prefix_length fuzzy_max_expansions fuzziness
  minimum_should_match alpha beta gamma period maxBars threshold`)
);
const PERIOD_KEYS = new Set(
  words('interval fixed_interval calendar_interval minimum_interval offset timeout unit pre_offset')
);
const ENUM_KEYS = new Set(
  words(`order mode type operator default_operator gap_policy execution_hint collect_mode score_mode boost_mode value_type
  unmapped_type relation zero_terms_query lang language distance_type validation_method missing_order numeric_type model
  rewrite flags op fn text_match composite_mode`)
);
const FREE_PARAMS = new Set(['boost', '_name', 'queryName']);

const PERIOD =
  /^[+-]?\d*\s*(?:nanos|micros|ms|s|m|h|d|w|M|q|y|second|minute|hour|day|week|month|quarter|year|auto|millisecond)s?$/;
const isZone = v => {
  if (/^(?:Z|[+-]\d{1,2}(?::?\d{2})?)$/.test(v)) return true;
  try {
    return !!new Intl.DateTimeFormat('en', { timeZone: v });
  } catch {
    return false;
  }
};
// Un format de date ou de nombre : ses lettres sont celles d’une date
const formatText = v =>
  String(v)
    .split('||')
    .map(p => (ENUMS.has(p) ? p : p.replace(/'[^']*'/g, "'T'").replace(/[^\sA-Za-z'.,:/#0%-]/g, '~')))
    .map(p => (ENUMS.has(p) || /^(?:([yuMdDHhKkmsSaAeEnNzZXxGwWQq])\1*|T|[^A-Za-z]+)*$/.test(p) ? p : '…'))
    .join('||');

const DATE =
  /^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2}))?)?(?:([T ])(\d{1,2}(?::\d{2}(?::\d{2}(?:[.,]\d+)?)?)?))?(Z|[+-]\d{2}:?\d{2})?$/;
const MATHS = String.raw`(?:[+-]\d+[yMwdhHms]|\/[yMwdhHms])*`;
const NOW = new RegExp(`^now${MATHS}$`);
const ANCHORED = new RegExp(String.raw`^(.+?)(\|\|${MATHS})$`);
// Bornes de la période, que Kibana remplit
const PERIOD_VARS = /^\{\{time_(?:from|to)\}\}$/;
const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}(\/\d{1,2})?$/;
const IPV6 = /^(?=.*:.*:)[0-9a-f:]+(?:\.\d+){0,3}(\/\d{1,3})?$/i;
const NUMBER = /^-?\d+(?:\.\d+)?$/;
const WORD = /[\p{L}\p{N}]+/gu;
const twoDigits = n => String(n).padStart(2, '0');

export class Mask {
  constructor() {
    this.names = new Map();
    // Noms lus, tels qu’écrits : ceux du schéma à joindre au rapport
    this.fields = new Set();
    this.reset();
  }
  // Les valeurs repartent de zéro à chaque requête : rien ne dit que deux requêtes cherchent la même
  reset() {
    this.values = new Map();
    this.found = { numbers: [], dates: [] };
    this.ranks = null;
    this.aggs = new Set();
  }
  /*
   * Une requête : lue deux fois. La première relève les nombres, les dates et les noms d’agrégation ; la seconde écrit
   * chaque nombre par son rang.
   */
  once(read) {
    this.reset();
    read();
    const rank = list => new Map([...new Set(list)].sort((a, b) => a - b).map((v, i) => [v, i]));
    this.ranks = { numbers: rank(this.found.numbers), dates: rank(this.found.dates) };
    return read();
  }

  /* ---------- Noms ---------- */
  token(kind, w) {
    const k = `${kind}:${w}`;
    if (!this.names.has(k)) {
      const n = (this.counts = this.counts || {});
      n[kind] = (n[kind] || 0) + 1;
      this.names.set(k, `${kind}${n[kind]}`);
    }
    return this.names.get(k);
  }
  words(text, kind) {
    // Deux chiffres au plus : le rang d’un objet ou d’une agrégation que Kibana numérote
    return String(text)
      .replace(WORD, w => (/^\d{1,2}$/.test(w) ? w : this.token(kind, w)))
      .replace(/[^\x20-\x7e]/g, '~');
  }
  ident(name) {
    const s = String(name);
    if (META.has(s) || s === '*') return s;
    const parts = s.split('.');
    return parts
      .map((p, i) => (i && i === parts.length - 1 && ENDINGS.has(p) ? p : i && META.has(p) ? p : this.words(p, 'c')))
      .join('.');
  }
  field(name) {
    if (typeof name !== 'string') return this.any(name);
    // Une position ECS se reconnaît à la fin de son nom
    if (/.\.geo\.location$/.test(name)) {
      this.fields.add(name);
      return `${this.ident(name.slice(0, -13))}.geo.location`;
    }
    const [, bare, boost] = /^(.*?)(\^\d+(?:\.\d+)?)?$/s.exec(name);
    this.fields.add(bare.replace(/\.keyword$/, ''));
    return this.ident(bare) + (boost || '');
  }
  index(name) {
    return String(name)
      .split(/([^\p{L}\p{N}_.]+)/u)
      .map(w => (STREAMS.has(w.replace(/^\./, '')) ? w : this.words(w, 'i')))
      .join('');
  }
  table(name) {
    return this.words(name, 't');
  }
  // Chemin vers une mesure : « par_service>latence.95 », « _count »
  path(text) {
    return String(text)
      .split('>')
      .map(part => {
        const p = part.trim();
        if (this.aggs.has(p) || META.has(p)) return this.ident(p);
        const key = /^(.*?)\[(.*)\]$/s.exec(p);
        if (key) {
          const inner = key[2].trim();
          const named = /^(['"])(.*)\1$/s.exec(inner);
          return `${this.path(key[1])}[${named ? `'${this.aggs.has(named[2]) ? this.ident(named[2]) : this.value(named[2])}'` : /^[\d.]+$/.test(inner) ? inner : this.ident(inner)}]`;
        }
        const dot = p.lastIndexOf('.');
        const tail = p.slice(dot + 1);
        if (dot > 0 && (METRIC_PARTS.has(tail) || META.has(tail) || /^\d+$/.test(tail)))
          return `${this.path(p.slice(0, dot))}.${tail}`;
        return this.ident(p);
      })
      .join('>');
  }

  /* ---------- Valeurs ---------- */
  number(v) {
    if (typeof v !== 'number' || !Number.isFinite(v) || v === 0) return v === 0 ? 0 : v;
    if (!this.ranks) {
      this.found.numbers.push(v);
      return v;
    }
    const a = Math.abs(v);
    // Un nombre se montre par son rang ; sa grandeur ne reste que pour un instant (secondes ou millisecondes) et un très
    // grand entier, que la traduction lit autrement
    const r = this.ranks.numbers.get(v) + 1;
    if (v < 0) return -(this.ranks.numbers.size - r + 1) - (Number.isInteger(v) ? 0 : 0.5);
    if (Number.isInteger(v)) {
      if (a >= 1e15) return 1e15 + r;
      if (a >= 1e11) return 1577836800000 + r * 60000;
      if (a >= 1e9) return 1577836800 + r;
      return r;
    }
    return r + 0.5;
  }
  numberText(s) {
    if (/^0+$/.test(s)) return '0';
    const n = this.number(Number(s));
    // « 2.0 » reste un nombre décimal : une division en dépend
    return s.includes('.') && Number.isInteger(n) ? `${n}.0` : String(n);
  }
  date(s) {
    const m = DATE.exec(s);
    const ms = Date.UTC(+m[1], m[2] ? +m[2] - 1 : 0, m[3] ? +m[3] : 1) + (m[5] ? Number(m[5].replace(/\D/g, '')) : 0);
    if (!this.ranks) {
      this.found.dates.push(ms);
      return s;
    }
    const r = this.ranks.dates.get(ms) || 0;
    const month = m[3] ? 1 : 1 + Math.min(11, r);
    const time = m[5] ? m[4] + m[5].replace(/\d/g, '0') : '';
    return `2020${m[2] ? `-${twoDigits(month)}` : ''}${m[3] ? `-${twoDigits(1 + Math.min(27, r))}` : ''}${time}${m[6] || ''}`;
  }
  address(s) {
    const net = /\/\d+$/.exec(s);
    const n = this.valueWord(net ? s.slice(0, net.index) : s).replace(/\D/g, '');
    return (/:/.test(s) ? `2001:db8::${n}` : `192.0.2.${n % 250}`) + (net ? net[0] : '');
  }
  valueWord(w) {
    if (/^\d+$/.test(w)) return this.values.has(w) ? this.values.get(w) : this.keepValue(w, `v${this.values.size + 1}`);
    if (this.values.has(w)) return this.values.get(w);
    const n = this.values.size + 1;
    return this.keepValue(w, `${/[^\x00-\x7f]/.test(w) ? 'é' : ''}${/\p{Lu}/u.test(w) ? 'V' : 'v'}${n}`);
  }
  keepValue(w, as) {
    this.values.set(w, as);
    return as;
  }
  value(v) {
    if (typeof v === 'number') return this.number(v);
    if (typeof v !== 'string') return v === null || typeof v === 'boolean' ? v : this.any(v);
    const s = v.trim();
    if (s === '') return v;
    if (/^(?:true|false)$/i.test(s) || META.has(s) || NOW.test(s) || PERIOD_VARS.test(s)) return s;
    const anchored = ANCHORED.exec(s);
    if (anchored && DATE.test(anchored[1])) return this.date(anchored[1]) + anchored[2];
    if (anchored && /^\{\{\w+\}\}$/.test(anchored[1])) return this.value(anchored[1]) + anchored[2];
    if (NUMBER.test(s)) return this.numberText(s);
    if (DATE.test(s)) return this.date(s);
    if (IPV4.test(s) || IPV6.test(s)) return this.address(s);
    let n = 0;
    return s
      .replace(/[\p{L}\p{N}_]+/gu, w =>
        ++n > 40 ? '' : /^_+$/.test(w) ? w : /^\d+$/.test(w) ? '0' : this.valueWord(w)
      )
      .slice(0, 600)
      .replace(/[^\x20-\x7eéEÉ\n\t]/g, '~');
  }
  // Une longue liste ne dit rien de plus que ses premières valeurs ; sa longueur, elle, compte
  list(l) {
    const out = l.slice(0, 20).map(x => this.value(x));
    if (l.length > 20) this.long = (this.long || []).concat(l.length);
    return out;
  }
  // Expression régulière : classes, bornes et ponctuation gardées, mots masqués
  regex(text) {
    return String(text).replace(
      /\\([\s\S])|\[((?:[^\]\\]|\\.)*)\]|\{\d+(?:,\d*)?\}|\(\?<(\w+)>|\(\?(?:[imsxuUw-]{0,6}[:)]|<?[=!])|[\p{L}\p{N}_]+|[^\x20-\x7e]/gu,
      (m, escaped, set, group) => {
        if (escaped !== undefined) return /[dDwWsSbB\W]/.test(escaped) && /[\x20-\x7e]/.test(escaped) ? m : '\\w';
        if (set !== undefined)
          return `[${set.replace(/\\[dDwWsS]|\\[^\p{L}\p{N}]|[a-z]-[a-z]|[A-Z]-[A-Z]|\d-\d|[\p{L}\p{N}]|[^\x20-\x7e]/gu, x => (x.length === 3 ? (/\d/.test(x) ? '0-9' : /[a-z]/.test(x) ? 'a-z' : 'A-Z') : x[0] === '\\' ? x : /\d/.test(x) ? '0' : /\p{L}/u.test(x) ? 'x' : '~'))}]`;
        if (group !== undefined) return `(?<${this.ident(group)}>`;
        if (/^(?:\{|\(\?)/.test(m)) return m;
        if (/^[\p{L}\p{N}_]+$/u.test(m)) return /^\d+$/.test(m) ? '0' : this.valueWord(m);
        return '~';
      }
    );
  }
  // Motif grok ou dissect : types publics, noms de champs masqués, texte entre les captures masqué
  grok(text) {
    let out = '';
    let at = 0;
    const s = String(text);
    for (const m of s.matchAll(/%\{([^}]*)\}/g)) {
      out += this.regex(s.slice(at, m.index));
      const [type, ...rest] = m[1].split(':');
      out +=
        GROKS.has(type) && /^[A-Z0-9_]+$/.test(type)
          ? `%{${[type, ...rest.map((r, i) => (i && ENUMS.has(r) ? r : this.field(r)))].join(':')}}`
          : `%{${m[1].replace(/[\p{L}\p{N}_@.]+/gu, w => (/^\d$/.test(w) ? w : this.field(w)))}}`;
      at = m.index + m[0].length;
    }
    return out + this.regex(s.slice(at));
  }
  // Recherche écrite en syntaxe Lucene ou KQL
  search(text) {
    let named = false;
    return String(text).replace(
      /"((?:[^"\\]|\\.)*)"|(^|[\s:(])\/((?:[^/\\]|\\.)+)\/|&&|\|\||[~^]\d+(?:\.\d+)?|(?:[^\s"():[\]{}\\^~<>=!]|\\.)+|[^\x20-\x7e]/g,
      (m, phrase, before, re, at, whole) => {
        if (phrase !== undefined) return `"${this.value(phrase)}"`;
        if (re !== undefined) return `${before}/${this.regex(re)}/`;
        if (/^(?:AND|OR|NOT|TO|and|or|not|&&|\|\||[+\-*?])$/.test(m) || /^[~^]/.test(m)) return m;
        if (!/[\x20-\x7e]/.test(m) && !/[\p{L}\p{N}]/u.test(m)) return ' ';
        const next = whole.slice(at + m.length);
        if (named || /^\s*(?::|[<>]=?\s*\S)/.test(next)) {
          const special = /^_(?:exists|missing)_$/.test(m);
          const sign = /^[+-]/.exec(m);
          const name = (sign ? m.slice(1) : m).replace(/\\([\s\S])/g, '$1');
          const out = special ? m : (sign ? sign[0] : '') + this.field(name).replace(/[ :]/g, '\\$&');
          named = special;
          return out;
        }
        const sign = /^[+-](?=\D)/.exec(m);
        return (sign ? sign[0] : '') + this.value(sign ? m.slice(1) : m);
      }
    );
  }
  // Painless : mots du langage gardés, champs, variables, chaînes et nombres masqués
  code(text) {
    let out = '';
    const re =
      /\/\/[^\n]*|\/\*[\s\S]*?\*\/|'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|\{\{[^}]*\}\}|\d+(?:\.\d+)?[lLfFdD]?\b|[A-Za-z_$][\w$]*|[^\x20-\x7e]|[\s\S]/g;
    let source = false;
    for (const m of String(text).matchAll(re)) {
      const t = m[0];
      const str = m[1] !== undefined ? m[1] : m[2];
      if (/^\/[/*]/.test(t)) continue;
      if (str !== undefined) {
        const q = t[0];
        out += /(?:doc|_source)\s*\[\s*$|(?:field|\$|containsKey)\s*\(\s*$/.test(out)
          ? q + this.field(str) + q
          : /params\s*\[\s*$/.test(out)
            ? q + this.ident(str) + q
            : /(?:grok|dissect)\s*\(\s*$/.test(out)
              ? q + this.grok(str) + q
              : /ofPattern\s*\(\s*$/.test(out)
                ? q + formatText(str) + q
                : /ZoneId\.of\s*\(\s*$/.test(out) && isZone(str)
                  ? t
                  : q + String(this.value(str)).replace(/['"\\\n]/g, '~') + q;
      } else if (/^\{\{/.test(t)) out += this.value(t);
      else if (/^\d/.test(t)) out += this.numberText(t.replace(/[a-z]$/i, ''));
      else if (/^[A-Za-z_$]/.test(t)) {
        const after = /\??\.\s*$/.test(out);
        const call = /^\s*\(/.test(String(text).slice(m.index + t.length));
        if (t === '_source') source = true;
        else if (!after) source = false;
        out +=
          t === '_source' || t === '_value' || t === '_agg' || t === '_score'
            ? t
            : after && source && !call
              ? this.field(t)
              : /params\s*\??\.\s*$/.test(out)
                ? this.ident(t)
                : PAINLESS_WORDS.has(t)
                  ? t
                  : this.ident(t).replace(/~/g, '');
      } else out += /[^\x20-\x7e\n]/.test(t) ? ' ' : t;
    }
    return out;
  }
  script(s) {
    if (typeof s === 'string') return this.code(s);
    if (!isObj(s)) return this.any(s);
    return this.map(s, (k, v) =>
      k === 'source' || k === 'inline'
        ? [k, typeof v === 'string' ? this.code(v) : this.any(v)]
        : k === 'params' && isObj(v)
          ? [k, this.map(v, (n, x) => [this.ident(n), Array.isArray(x) ? this.list(x) : this.value(x)])]
          : [k, this.scalar(k, v)]
    );
  }

  /* ---------- DSL ---------- */
  // Une clé rendue telle quelle doit être publique : sinon c’est un nom, et il se masque
  map(o, f) {
    return Object.fromEntries(
      Object.entries(o).map(([k, v]) => {
        const [name, x] = f(k, v);
        return [name === k && !OPTIONS.has(k) && !META.has(k) ? this.ident(k) : name, x];
      })
    );
  }
  each(v, f) {
    return Array.isArray(v) ? v.map(f) : f(v);
  }
  // La valeur d’une option, d’après son nom ; tout ce qui n’est pas reconnu est une valeur
  scalar(k, v) {
    if (Array.isArray(v)) {
      if (k === 'percents') return v.map(x => (x >= 0 && x <= 100 ? x : this.value(x)));
      return FIELD_KEYS.has(k) || NAME_LISTS.has(k) || k === 'buckets_path'
        ? v.map(x => this.scalar(k, x))
        : this.list(v);
    }
    if (isObj(v)) return this.any(v, k);
    if (typeof v === 'number') return COUNT_KEYS.has(k) ? v : this.number(v);
    if (typeof v !== 'string') return v;
    if (FIELD_KEYS.has(k) || NAME_LISTS.has(k)) return this.field(v);
    if (k === 'buckets_path') return this.path(v);
    if (k === 'script') return this.code(v);
    if (k === 'time_zone' || k === 'timezone') return isZone(v) ? v : '…';
    if (k === 'format') return formatText(v);
    if (PERIOD_KEYS.has(k) && PERIOD.test(v)) return v;
    if (ENUM_KEYS.has(k) && v.split('|').every(x => ENUMS.has(x) || ENUMS.has(x.toLowerCase()))) return v;
    if (k === 'minimum_should_match' && /^[-\d%<\s]+$/.test(v)) return v;
    if (k === 'fuzziness' && /^(?:AUTO(?::\d,\d)?|\d)$/i.test(v)) return v;
    if (k === 'distance') {
      const m = /^\s*(\d+(?:\.\d+)?)(?:e[+-]?\d+)?\s*([A-Za-z]*)\s*$/i.exec(v);
      return m ? this.numberText(m[1]) + (!m[2] || DISTANCES.includes(m[2]) ? m[2] : '…') : '…';
    }
    if (k === '_name' || k === 'key' || k === 'other_bucket_key') return this.ident(v);
    return this.value(v);
  }
  // Une construction que cette lecture ne connaît pas : clés publiques gardées, le reste masqué
  any(v, key) {
    if (Array.isArray(v)) return v.slice(0, 20).map(x => this.any(x, key));
    if (!isObj(v)) return this.scalar(key || '', v);
    return this.map(v, (k, x) => {
      if (k === 'script' && isObj(x)) return [k, this.script(x)];
      if (k === 'source' && typeof x === 'string') return [k, this.code(x)];
      const name = OPTIONS.has(k) || META.has(k) ? k : this.field(k);
      return [name, isObj(x) || Array.isArray(x) ? this.any(x, k) : this.scalar(k, x)];
    });
  }
  fieldList(v) {
    return this.each(v, x =>
      typeof x === 'string' ? this.field(x) : isObj(x) ? this.map(x, (k, y) => [k, this.scalar(k, y)]) : this.value(x)
    );
  }
  // sort : champs ; paths : chemins d’agrégation (bucket_sort, order)
  sort(v, paths) {
    const name = s => (paths ? this.path(s) : this.field(s));
    return this.each(v, x => {
      if (typeof x === 'string') return name(x);
      if (!isObj(x)) return this.value(x);
      return this.map(x, (k, y) => {
        if (k === '_script')
          return [k, this.map(y, (a, b) => [a, a === 'script' ? this.script(b) : this.scalar(a, b)])];
        if (typeof y === 'string') return [name(k), ENUMS.has(y.toLowerCase()) ? y : '…'];
        return [
          name(k),
          isObj(y) ? this.map(y, (a, b) => [a, a === 'missing' ? this.value(b) : this.any(b, a)]) : this.value(y)
        ];
      });
    });
  }
  clause(q) {
    if (Array.isArray(q)) return q.map(x => this.clause(x));
    if (!isObj(q)) return q === null || q === undefined ? q : '…';
    return this.map(q, (type, b) => {
      if (!OPTIONS.has(type)) return [this.ident(type), this.any(b)];
      const spec = QUERY_SPECS[type];
      if (!isObj(b)) return [type, this.any(b, type)];
      if (type === 'bool')
        return [type, this.map(b, (k, v) => [k, isObj(v) || Array.isArray(v) ? this.clause(v) : this.scalar(k, v)])];
      if (!spec) return [type, this.any(b)];
      if (spec.field || spec.terms || spec.geo)
        return [
          type,
          this.map(b, (f, v) => {
            if (FREE_PARAMS.has(f) || (spec.geo && spec.params.includes(f))) return [f, this.scalar(f, v)];
            const text = x => (type === 'regexp' ? this.regex(x) : this.value(x));
            const one = x => (typeof x !== 'string' ? this.value(x) : f === '_index' ? this.index(x) : text(x));
            if (Array.isArray(v)) return [this.field(f), f === '_index' ? v.map(one) : this.list(v)];
            if (!isObj(v)) return [this.field(f), one(v)];
            return [
              this.field(f),
              this.map(v, (k, x) => {
                if (spec.terms) return [k, k === 'index' ? this.index(x) : this.scalar(k, x)];
                const own = !spec.params || spec.params.includes(k) || FREE_PARAMS.has(k) || OPTIONS.has(k);
                const main = /^(?:value|query|wildcard|gte?|lte?|from|to)$/.test(k);
                return [own ? k : this.ident(k), main ? one(x) : this.scalar(k, x)];
              })
            ];
          })
        ];
      const queries = spec.queries || {};
      return [
        type,
        this.map(b, (k, v) => {
          if (queries[k]) return [k, this.clause(v)];
          if (k === 'functions' && Array.isArray(v))
            return [
              k,
              v.map(f =>
                isObj(f) ? this.map(f, (a, x) => [a, a === 'filter' ? this.clause(x) : this.any(x, a)]) : this.any(f)
              )
            ];
          if (k === 'script') return [k, this.script(v)];
          if (k === 'query' && typeof v === 'string')
            return [k, /query_string$/.test(type) ? this.search(v) : this.value(v)];
          return [k, k === 'fields' ? this.fieldList(v) : this.scalar(k, v)];
        })
      ];
    });
  }
  collectAggs(defs) {
    for (const [name, def] of Object.entries(isObj(defs) ? defs : {})) {
      this.aggs.add(name);
      if (isObj(def)) {
        this.collectAggs(def.aggs || def.aggregations);
        const named = def.filters && isObj(def.filters.filters) ? Object.keys(def.filters.filters) : [];
        named.forEach(n => this.aggs.add(n));
      }
    }
  }
  aggregations(defs) {
    if (!isObj(defs)) return defs;
    return this.map(defs, (name, def) => [
      this.ident(name),
      !isObj(def)
        ? '…'
        : this.map(def, (type, b) => {
            if (type === 'aggs' || type === 'aggregations') return [type, this.aggregations(b)];
            if (type === 'meta') return [type, {}];
            if (!OPTIONS.has(type)) return [this.ident(type), this.any(b)];
            if (type === 'filter') return [type, this.clause(b)];
            return [type, isObj(b) ? this.map(b, (k, v) => this.aggParam(type, k, v)) : this.any(b, type)];
          })
    ]);
  }
  aggParam(type, k, v) {
    if (!OPTIONS.has(k)) return [this.ident(k), this.any(v)];
    if (k === 'script') return [k, this.script(v)];
    if (/_script$/.test(k)) return [k, this.script(v)];
    if (type === 'filters' && k === 'filters')
      return [
        k,
        Array.isArray(v)
          ? this.clause(v)
          : isObj(v)
            ? this.map(v, (n, q) => [this.ident(n), this.clause(q)])
            : this.value(v)
      ];
    if (k === 'background_filter') return [k, this.clause(v)];
    if (k === 'buckets_path' && isObj(v)) return [k, this.map(v, (n, p) => [this.ident(n), this.path(p)])];
    if (k === 'order') return [k, this.each(v, o => (isObj(o) ? this.sort(o, true) : this.scalar(k, o)))];
    if (k === 'sort' && type === 'geo_line') return [k, this.any(v)];
    if (k === 'sort') return [k, this.sort(v, type === 'bucket_sort')];
    if (k === 'sources' && Array.isArray(v))
      return [
        k,
        v.map(s =>
          isObj(s)
            ? this.map(s, (n, d) => [
                this.ident(n),
                isObj(d)
                  ? this.map(d, (t, b) => [t, isObj(b) ? this.map(b, (a, x) => this.aggParam(t, a, x)) : this.value(b)])
                  : d
              ])
            : '…'
        )
      ];
    if (k === 'after' && isObj(v)) return [k, this.map(v, (n, x) => [this.ident(n), this.value(x)])];
    if ((k === 'include' || k === 'exclude') && typeof v === 'string') return [k, this.regex(v)];
    if (k === 'include' || k === 'exclude') return [k, Array.isArray(v) ? this.list(v) : this.any(v)];
    if (k === '_source' || k === 'fields' || NAME_LISTS.has(k))
      return [k, isObj(v) ? this.any(v, k) : this.fieldList(v)];
    if (k === 'highlight') return [k, {}];
    return [k, this.scalar(k, v)];
  }
  // Corps d’une recherche
  dsl(body) {
    return this.once(() => {
      this.long = undefined;
      this.collectAggs(body.aggs || body.aggregations);
      return this.map(body, (k, v) => {
        if (k === 'query' || k === 'post_filter') return [k, this.clause(v)];
        if (k === 'aggs' || k === 'aggregations') return [k, this.aggregations(v)];
        if (k === 'sort') return [k, this.sort(v)];
        if (k === 'fields' || NAME_LISTS.has(k)) return [k, isObj(v) ? this.any(v, k) : this.fieldList(v)];
        if (k === 'runtime_mappings' && isObj(v))
          return [
            k,
            this.map(v, (f, d) => [
              this.field(f),
              isObj(d) ? this.map(d, (a, x) => [a, a === 'script' ? this.script(x) : this.scalar(a, x)]) : '…'
            ])
          ];
        if (k === 'script_fields' && isObj(v))
          return [
            k,
            this.map(v, (f, d) => [this.ident(f), isObj(d) ? this.map(d, (a, x) => [a, this.script(x)]) : '…'])
          ];
        if (k === 'search_after') return [k, Array.isArray(v) ? this.list(v) : '…'];
        if (k === 'highlight' || k === 'ext' || k === 'suggest') return [k, {}];
        return [OPTIONS.has(k) ? k : this.ident(k), this.scalar(k, v)];
      });
    });
  }

  /* ---------- ES|QL ---------- */
  esql(text) {
    return this.once(() => {
      for (const m of String(text).matchAll(/[A-Za-z_@][\w@]*(?:\.[A-Za-z_@][\w@]*)*/g))
        if (!FUNCTIONS.has(m[0].toLowerCase())) this.fields.add(m[0].replace(/\.keyword$/, ''));
      return this.esqlText(text, false);
    });
  }
  // inner : une expression seule, et non une requête (le nom d’une colonne calculée est le texte de son calcul)
  esqlText(text, inner) {
    const tokens = esqlTokens(text);
    const low = t => String((t || {}).v).toLowerCase();
    let out = '';
    let command = '';
    // Une commande commence la requête, suit « | » ou « ; », ou ouvre une sous-requête : ( FROM …
    let start = !inner;
    const back = [];
    tokens.forEach((t, i) => {
      const prev = tokens[i - 1] || {};
      const next = tokens[i + 1] || {};
      const gap = i && String(text).slice(prev.to, t.from) ? ' ' : '';
      const v = low(t);
      let w;
      if (t.k === 'op') {
        if (t.v === '(') {
          back.push(command);
          const after = tokens[i + 2] || {};
          if (
            command === 'fork' ||
            (/^(?:from|ts|row)$/.test(low(next)) && (after.k !== 'op' || (low(next) === 'from' && after.v === '(')))
          )
            start = true;
        }
        if (t.v === ')') command = back.pop() ?? command;
        if (t.v === '|' || t.v === ';') start = true;
        w = t.v;
      } else if (start) {
        // INLINE STATS, LOOKUP JOIN : la commande est le mot suivant
        start = /^(?:inline|lookup|left|right|inner)$/.test(v);
        command = v;
        w = COMMANDS.has(v) ? t.v : '…';
      } else if (t.k === 'num') w = this.esqlNumber(t, prev, next, command, tokens, i);
      else if (t.k === 'str') w = this.esqlString(t, command, tokens, i);
      else if (t.k === 'quoted')
        w = `\`${(/[(+*/]/.test(t.v) ? this.expression(t.v) : this.field(t.v)).replace(/`/g, '``')}\``;
      else if (/^(?:from|ts)$/.test(command) && v !== 'metadata') w = META.has(t.v) ? t.v : this.index(t.v);
      else if (command === 'join' && (/^(?:on|join)$/.test(v) || COMMANDS.has(v))) {
        if (v === 'on') command = 'on';
        w = t.v;
      } else if (command === 'join') w = this.index(t.v);
      else if (prev.k === 'num' && esqlUnit(t.v)) w = t.v;
      else if (prev.v === '::' && TYPES.has(v)) w = t.v;
      else if (command === 'set' && ESQL_WORDS.includes(v)) w = t.v;
      else if (next.v === '(' && (FUNCTIONS.has(v) || SYNTAX.has(v))) w = t.v;
      else if (META.has(t.v)) w = t.v;
      else if (prev.v === '.' || next.v === '.') w = ENDINGS.has(t.v) && next.v !== '.' ? t.v : this.words(t.v, 'c');
      else if (prev.v === '?' || prev.v === '??') w = this.words(t.v, 'c');
      else if (/^(?:first|last)$/.test(v) && low(prev) === 'nulls') w = t.v;
      else if (v === 'append_separator' && command === 'dissect') w = t.v;
      else w = SYNTAX.has(v) ? t.v : this.words(t.v, 'c');
      out += t.v === '|' && t.k === 'op' && !inner ? '\n| ' : `${gap && !out.endsWith(' ') ? gap : ''}${w}`;
    });
    return out;
  }
  expression(text) {
    try {
      return this.esqlText(text, true);
    } catch {
      return this.field(text);
    }
  }
  // La fonction dont un argument est tout entier ce mot : { name, at }, ou null
  esqlCall(tokens, i, alone) {
    if (alone && !(/^[(,]$/.test((tokens[i - 1] || {}).v) && /^[),]$/.test((tokens[i + 1] || {}).v))) return null;
    for (let j = i - 1, d = 0, at = 0; j >= 0 && tokens[j].v !== '|'; j--) {
      if (tokens[j].v === ')') d++;
      else if (tokens[j].v === ',' && !d) at++;
      else if (tokens[j].v === '(' && d-- === 0) return { name: String((tokens[j - 1] || {}).v).toLowerCase(), at };
    }
    return null;
  }
  // Variable d’un tableau de bord : un nom de fonction ou de champ pour ??nom, une valeur pour ?nom
  variable(text, name, v) {
    const isName = new RegExp(`\\?\\?${name}\\b`).test(text);
    const one = x =>
      isName && typeof x === 'string'
        ? FUNCTIONS.has(x.toLowerCase())
          ? x
          : this.field(x)
        : typeof x === 'string' && PERIOD.test(x)
          ? x
          : this.value(x);
    return this.once(() => (Array.isArray(v) ? v.slice(0, 20).map(one) : one(v)));
  }
  esqlNumber(t, prev, next, command, tokens, i) {
    // Une taille, une durée, un nombre de tranches ou une précision règle la requête ; un autre nombre est une valeur
    if (/^(?:limit|sample)$/.test(command) || (next.k === 'id' && esqlUnit(next.v))) return t.v;
    const call = this.esqlCall(tokens, i, true);
    const counts = /^(?:bucket|tbucket|round|percentile|top|count_distinct|substring|left|right|repeat|sample)$/;
    if (call && counts.test(call.name)) return t.v;
    const n = this.numberText(t.v.replace(/\.$/, '.0'));
    return /\.$/.test(t.v) ? n.replace(/0$/, '') : n;
  }
  esqlString(t, command, tokens, i) {
    const quote = v => `"${String(v).replace(/[\\"\n]/g, m => (m === '\n' ? '\\n' : `\\${m}`))}"`;
    const prev = tokens[i - 1] || {};
    if (/^(?:from|ts|join)$/.test(command)) return quote(this.index(t.v));
    if (/^rlike$/i.test(prev.v)) return quote(this.regex(t.v));
    // { "operator": "AND" } : options d’une recherche
    if ((tokens[i + 1] || {}).v === ':' && OPTIONS.has(t.v)) return quote(t.v);
    if (prev.v === ':' && ENUMS.has(t.v)) return quote(t.v);
    const call = this.esqlCall(tokens, i, false);
    if ((command === 'grok' || command === 'dissect') && !call) return quote(this.grok(t.v));
    if (call && /^(?:kql|qstr)$/.test(call.name)) return quote(this.search(t.v));
    if (call && !call.at && /^date_(?:format|parse)$/.test(call.name)) return quote(formatText(t.v));
    if (call && !call.at && /^date_(?:extract|diff)$/.test(call.name))
      return quote(PARTS.has(t.v.toLowerCase()) || esqlUnit(t.v) ? t.v : '…');
    if (command === 'set' && ESQL_WORDS.includes(t.v.toLowerCase())) return quote(t.v);
    return PERIOD.test(t.v) || isZoneName(t.v) ? quote(t.v) : quote(this.value(t.v));
  }

  /* ---------- Ce que Kibana ajoute à la requête d’un panneau ---------- */
  view(v) {
    const names = o => (isObj(o) ? this.map(o, (k, x) => [this.ident(k), this.part(x)]) : o);
    return this.map(v, (k, x) => [k, /^(?:other|auto|steps)$/.test(k) ? names(x) : this.part(x, k)]);
  }
  part(v, k) {
    if (Array.isArray(v)) return v.map(x => this.part(x, k));
    if (isObj(v)) return this.map(v, (a, x) => [OPTIONS.has(a) ? a : this.ident(a), this.part(x, a)]);
    if (typeof v === 'number') return COUNT_KEYS.has(k) ? v : this.number(v);
    if (typeof v !== 'string') return v;
    if (/^c\d+$/.test(v) && /^(?:id|of|args|ref)$/.test(k)) return v;
    if (k === 'op' || k === 'fn' || k === 'unit') return ENUMS.has(v) || OPTIONS.has(v) || PERIOD.test(v) ? v : '…';
    return k === 'path' ? this.path(v) : this.ident(v);
  }

  /* ---------- Schéma ---------- */
  type(t) {
    const text = String(t);
    return text.replace(/'((?:[^'\\]|\\.)*)'|`((?:[^`\\]|\\.)*)`|[A-Za-z_]\w*/g, (m, str, quoted) =>
      str !== undefined
        ? isZone(str)
          ? m
          : `'${this.value(str)}'`
        : quoted !== undefined
          ? `\`${this.ident(quoted)}\``
          : CH_NAMES.has(m)
            ? m
            : this.ident(m)
    );
  }
  /*
   * Configuration d’une table, réduite à ce que les requêtes lisent. ch : la section clickhouse où le profil de la table et
   * son préréglage sont déjà appliqués (tableConfig).
   */
  schema(ch) {
    this.reset();
    this.ranks = { numbers: new Map(), dates: new Map() };
    const flat = s =>
      String(s)
        .replace(/`/g, '')
        .replace(/[^\p{L}\p{N}]+/gu, '_')
        .toLowerCase();
    const read = new Set([...this.fields].map(flat));
    const under = [...this.fields].map(f => `${f}.`);
    const used = name => read.has(flat(name)) || under.some(u => name.startsWith(u));
    const mapping = Object.entries(ch.field_mapping || {}).filter(([f]) => f === '@timestamp' || used(f));
    const targets = new Set(mapping.map(([, c]) => c));
    const maps = ch.attributes || {};
    // TS calcule série par série : toutes les dimensions comptent, citées ou non
    const series = new Set((ch.dimensions || []).map(flat));
    const columns = Object.entries(ch.columns || {}).filter(
      ([c]) =>
        c === ch.time_field ||
        META.has(c) ||
        targets.has(c) ||
        maps[c] ||
        series.has(flat(c)) ||
        used(c) ||
        used(c.replace(/^\w+\.\w+\./, ''))
    );
    const only = l => (l || []).filter(f => used(f) || targets.has(f)).map(f => this.ident(f));
    const out = {
      time_field: this.ident(ch.time_field),
      timezone: isZone(String(ch.timezone)) ? ch.timezone : '',
      text_fields: only(ch.text_fields),
      field_mapping: Object.fromEntries(mapping.map(([f, c]) => [this.ident(f), this.ident(c)])),
      columns: Object.fromEntries(columns.map(([c, t]) => [this.ident(c), this.type(t)])),
      empty_as_missing: !!ch.empty_as_missing
    };
    if (ch.text_match) out.text_match = ch.text_match;
    for (const k of ['ip_fields', 'version_fields']) if (only(ch[k]).length) out[k] = only(ch[k]);
    if (series.size) out.dimensions = ch.dimensions.map(f => this.ident(f));
    if (Object.keys(maps).length)
      out.attributes = this.map(maps, (c, l) => [this.ident(c), [].concat(l).map(f => this.ident(f))]);
    const types = Object.entries(ch.attribute_types || {}).filter(([f]) => used(f));
    if (types.length) out.attribute_types = Object.fromEntries(types.map(([f, t]) => [this.ident(f), this.type(t)]));
    const analyzers = Object.entries(ch.analyzers || {}).filter(([f]) => used(f));
    if (analyzers.length) out.analyzers = Object.fromEntries(analyzers.map(([f, a]) => [this.ident(f), this.any(a)]));
    return out;
  }
}
const CH_NAMES = new Set(CH_TYPES);
const isZoneName = v => /^(?:UTC|[A-Z][A-Za-z]+\/[\w/+-]+|[+-]\d\d:\d\d)$/.test(v) && isZone(v);

/* ---------- Dernière relecture ---------- */
const MASKED = /^(?:[citv]\d+|V\d+|éV?v?\d+|x+0?|_?[zZ][aA0_]?|_[aA]|db8|T00)$/;
const okWord = w => MASKED.test(w) || PUBLIC.has(w) || PUBLIC.has(w.toLowerCase()) || !!esqlUnit(w);
/*
 * Retire d’un texte masqué tout mot qui n’est ni public ni un masque. Un nom composé (c1_c2) se lit morceau par morceau ;
 * les lettres isolées sont celles des formats et des classes d’une expression régulière.
 */
export function sieveText(s, seen) {
  const zoneOrDate = isZone(s) || DATE.test(s) || NOW.test(s) || PERIOD.test(s) || /^2001:db8::\d+(?:\/\d+)?$/.test(s);
  if (zoneOrDate) return s;
  return s.replace(/[A-Z][\w+-]*(?:\/[\w+-]+)+|[\p{L}_][\p{L}\p{N}_]*/gu, (w, at) => {
    // Un fuseau : Europe/Paris
    if (w.includes('/'))
      return isZoneName(w)
        ? w
        : w
            .split('/')
            .map(p => sieveText(p, seen))
            .join('/');
    if (okWord(w) || w.length < 2 || /^([A-Za-z])\1+$/.test(w)) return w;
    // Motif de date écrit d’un trait : yyMMddHHmmss
    if (/^(?=.*(?:yy|HH))[yuMdDHhmsSaAEzZXxT]+$/.test(w)) return w;
    if (w.split('_').every(p => p === '' || /^\d+$/.test(p) || okWord(p))) return w;
    // Fin d’une durée (90s, 15min), ou d’une date (2020-01-01T00) déjà masquée
    if (/\d$/.test(s.slice(0, at)) && (PERIOD.test(`1${w}`) || /^T\d\d$/.test(w))) return w;
    if (/^[wdsbWDSB]$/.test(w[0]) && s[at - 1] === '\\') return w[0] + sieveText(w.slice(1), seen);
    if (seen) seen.add(w);
    return '…';
  });
}
export function sieve(v, seen) {
  if (typeof v === 'string') return sieveText(v, seen);
  if (Array.isArray(v)) return v.map(x => sieve(x, seen));
  if (!isObj(v)) return v;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [sieveText(k, seen), sieve(x, seen)]));
}
