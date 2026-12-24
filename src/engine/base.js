/* Passerelle — moteur de traduction (partie 1 : socle, Painless, Lucene, grok) */
import { remark } from './remarques.js';
import { absentSQL, isArrayField, presentSQL } from './dsl.js';
import { fr, lazy } from '../i18n/index.js';

export const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
export const clone = v => JSON.parse(JSON.stringify(v));

export const DEFAULT_CONFIG = {
  clickhouse: {
    endpoint: 'https://clickhouse.internal:8443',
    database: 'logs',
    user: '${CLICKHOUSE_USER}',
    password: '${CLICKHOUSE_PASSWORD}',
    // Compte d’écriture de la sortie Vector (vector.elasticsearch_output: clickhouse) ; vide : user et password
    sink_user: '',
    sink_password: '',
    cluster: '',
    default_table: 'logs.events',
    time_field: 'timestamp',
    timezone: '',
    text_fields: ['message', 'error.message'],
    index_mapping: { 'logs-*': 'logs.events', 'nginx-*': 'logs.nginx_access', 'metrics-*': 'metrics.samples' },
    field_mapping: { '@timestamp': 'timestamp' },
    columns: {},
    empty_as_missing: false,
    composite_mode: 'page',
    lists: { threshold: 0, table: '', names: {} },
    text_match: 'tokens',
    // Profils par table : schéma, renommages et réglages propres à une table (voir tableConfig)
    tables: {}
  },
  kafka: {
    bootstrap_servers: '',
    security_protocol: '',
    sasl_mechanism: 'SCRAM-SHA-512',
    username: '${KAFKA_USERNAME}',
    password: '${KAFKA_PASSWORD}',
    ca_file: '/etc/vector/certs/ca.pem',
    consumer_group: '',
    input_topics: [],
    output_topic: ''
  },
  // elasticsearch_output : clickhouse fait écrire une sortie elasticsearch dans la table ClickHouse visée par index_mapping
  vector: {
    format: 'yaml',
    log_namespace: true,
    logstash_compat: true,
    acknowledgements: true,
    shadow_mode: false,
    ecs_compatibility: 'v8',
    elasticsearch_output: 'elasticsearch',
    // Source qui reçoit Elastic Agent et Beats pour les pipelines d’ingestion ; TLS vide : écoute en clair, signalée
    ingest_source: { address: '0.0.0.0:5044', tls: { crt_file: '', key_file: '', ca_file: '', verify_client: false } }
  },
  // Comparaison sur les données du client (passerelle verify) : Elasticsearch n’est jamais écrit, ClickHouse est lu avec le compte de clickhouse
  elasticsearch: { endpoint: '', user: '${ES_USER}', password: '${ES_PASSWORD}', api_key: '${ES_API_KEY}' },
  // time_field : le champ de date côté Elasticsearch (vide : celui que field_mapping envoie sur la colonne de temps de la table)
  // timeout : secondes accordées à chaque requête, de chaque côté ; examples : écarts cités par requête dans le rapport
  verify: { time_field: '', window: { length: '1h', lag: '10m' }, tolerance: 1e-9, examples: 3, timeout: 60 },
  // Aide aux cas « à reprendre » (passerelle assist). model : un modèle local, joint seulement avec --local-model et seulement sur la boucle locale
  // (endpoint : http://127.0.0.1:11434 ; api : ollama ou openai, pour un serveur compatible avec /v1/chat/completions) ; timeout en secondes ;
  // max_attempts : essais par cas, la sortie du compilateur de Vector étant rendue au modèle entre deux essais
  assist: { model: { endpoint: '', api: 'ollama', model: '', timeout: 300, max_attempts: 2 } },
  // AI help (docs/AI-HELP.md) : un modèle de langage propose ce que le moteur n’a pas su produire, Passerelle juge la
  // proposition. Par défaut, le modèle est un service distant, tiers, joint par le réseau (endpoint https://, model,
  // model_token) ; http:// et un jeton facultatif ne sont admis que sur la boucle locale (modèle local, tests).
  // Les secrets sont des références ${VARIABLE} ou un fichier (model_token_file), jamais une valeur en clair.
  ai_help: {
    enabled: false,
    endpoint: '',
    api: 'openai',
    model: '',
    model_token: '',
    model_token_file: '',
    auth_header: 'Authorization',
    auth_scheme: 'Bearer',
    headers: {},
    tls: { ca_file: '', crt_file: '', key_file: '', server_name: '' },
    proxy: '',
    connect_timeout: 10,
    timeout: 120,
    context: 32768,
    max_output_tokens: 2048,
    temperature: 0,
    seed: 7,
    reasoning: false,
    structured_output: 'auto',
    concurrency: 2,
    requests_per_minute: 0,
    tokens_per_day: 0,
    retries: 2,
    max_attempts: 3,
    // logs absent : ce domaine enverrait des lignes de journal
    data: {
      domains: ['dsl', 'kibana', 'grafana', 'watcher', 'logstash', 'ingest', 'schema', 'analyzers'],
      literals: 'mask',
      redact: ['ipv4', 'ipv6', 'email', 'url_credentials', 'jwt', 'api_keys', 'long_secrets'],
      schema: 'table',
      max_request_bytes: 32768
    },
    audit: { requests: 'digest' },
    profiles: {},
    routes: {},
    auto: 'on-open',
    apply: 'manual',
    cache_dir: '',
    // Acceptations rejouées par le service sur chaque traduction, sans modèle (le dossier ai-help/ du dépôt)
    accepted_dir: ''
  },
  // Exploitation du service (passerelle serve). tokens : [{ name, token: '${VARIABLE}', scopes: [translate, validate, metrics] }] ;
  // trusted_proxies : les reverse proxies dont on croit X-Forwarded-For et l’en-tête d’identité ; audit_log : un fichier, ou le journal du service s’il est vide ;
  // tracing : un collecteur OTLP/HTTP (par exemple http://collecteur:4318/v1/traces), vide : aucune trace
  server: {
    tokens: [],
    trusted_proxies: [],
    identity_header: '',
    metrics: true,
    audit_log: '',
    tracing: { endpoint: '', headers: {}, sample_ratio: 1, service_name: 'passerelle' }
  }
};
// Tables de correspondance : leurs clés sont libres, et une valeur donnée remplace la valeur par défaut en entier
export const FREE_MAPS = [
  'index_mapping',
  'field_mapping',
  'columns',
  'names',
  'tables',
  'attributes',
  'attribute_types',
  'analyzers',
  'headers',
  // AI help : profils nommés et routes (emplacement → profil)
  'profiles',
  'routes'
];

export function mergeConfig(base, over) {
  const out = clone(base);
  (function walk(dst, src) {
    if (!isObj(src)) return;
    for (const [k, v] of Object.entries(src)) {
      if (isObj(v) && isObj(dst[k]) && !FREE_MAPS.includes(k)) walk(dst[k], v);
      else if (v !== undefined) dst[k] = clone(v);
    }
  })(out, over);
  return out;
}

/*
 * Profils par table.
 *
 * Une migration réelle vise plusieurs tables, qui n’ont ni les mêmes colonnes ni les mêmes conventions : les logs
 * nginx dans une table plate, ceux des applications dans le schéma OpenTelemetry de ClickStack. clickhouse.tables
 * décrit chaque table par son nom :
 *
 *     tables:
 *       logs.nginx_access:
 *         time_field: ts
 *         columns: { status: UInt16, … }
 *       otel.otel_logs:
 *         preset: otel
 *
 * Pour la table visée, chaque clé du profil remplace la clé du même nom de clickhouse. Un préréglage (preset) fournit
 * les valeurs de départ d’un schéma connu, que le profil complète clé par clé dans ses tables de correspondance.
 */
export const PROFILE_KEYS = [
  'preset',
  'time_field',
  'time_key',
  'timezone',
  'text_fields',
  'text_match',
  'ip_fields',
  'version_fields',
  'field_mapping',
  'columns',
  'empty_as_missing',
  'attributes',
  'attribute_types',
  'analyzers',
  'dimensions'
];
// Domaines de noms que la convention sémantique d’OpenTelemetry range dans les attributs de ressource
export const OTEL_RESOURCE = [
  'service.*',
  'host.*',
  'os.*',
  'process.*',
  'container.*',
  'k8s.*',
  'cloud.*',
  'deployment.*',
  'telemetry.*',
  'faas.*',
  'device.*'
];
const OTEL_COLUMNS = {
  Timestamp: 'DateTime64(9)',
  TraceId: 'String',
  SpanId: 'String',
  TraceFlags: 'UInt8',
  SeverityText: 'LowCardinality(String)',
  SeverityNumber: 'UInt8',
  ServiceName: 'LowCardinality(String)',
  Body: 'String',
  ResourceSchemaUrl: 'LowCardinality(String)',
  ScopeSchemaUrl: 'LowCardinality(String)',
  ScopeName: 'String',
  ScopeVersion: 'LowCardinality(String)',
  EventName: 'String'
};
const OTEL_FIELDS = {
  '@timestamp': 'Timestamp',
  message: 'Body',
  'log.level': 'SeverityText',
  'service.name': 'ServiceName',
  'trace.id': 'TraceId',
  'span.id': 'SpanId',
  'event.name': 'EventName'
};
const MAP_TYPE = 'Map(LowCardinality(String), String)';
export const PRESETS = {
  // Schéma otel_logs de l’exportateur ClickHouse d’OpenTelemetry (ClickStack) : attributs en Map de chaînes
  otel: {
    time_field: 'Timestamp',
    text_fields: ['message', 'Body'],
    field_mapping: OTEL_FIELDS,
    columns: Object.assign({}, OTEL_COLUMNS, {
      ResourceAttributes: MAP_TYPE,
      ScopeAttributes: MAP_TYPE,
      LogAttributes: MAP_TYPE
    }),
    attributes: { ResourceAttributes: OTEL_RESOURCE, LogAttributes: ['*'] }
  },
  // Même schéma avec des colonnes JSON (option json de l’exportateur) et la liste des clés de chaque objet
  'otel-json': {
    time_field: 'Timestamp',
    text_fields: ['message', 'Body'],
    field_mapping: OTEL_FIELDS,
    columns: Object.assign({}, OTEL_COLUMNS, {
      ResourceAttributes: 'JSON',
      ResourceAttributesKeys: 'Array(LowCardinality(String))',
      ScopeAttributes: 'JSON',
      ScopeAttributesKeys: 'Array(LowCardinality(String))',
      LogAttributes: 'JSON',
      LogAttributesKeys: 'Array(LowCardinality(String))'
    }),
    attributes: { ResourceAttributes: OTEL_RESOURCE, LogAttributes: ['*'] }
  }
};
function tableProfile(cfg, table) {
  const tables = cfg.clickhouse.tables;
  if (!isObj(tables) || !table) return null;
  const t = String(table);
  if (isObj(tables[t])) return tables[t];
  // Une table écrite sans sa base se cherche aussi dans la base par défaut, et inversement
  const db = cfg.clickhouse.database || 'default';
  if (!t.includes('.') && isObj(tables[`${db}.${t}`])) return tables[`${db}.${t}`];
  if (t.startsWith(`${db}.`) && isObj(tables[t.slice(db.length + 1)])) return tables[t.slice(db.length + 1)];
  return null;
}
// Configuration effective pour une table : celle de clickhouse, complétée par le préréglage puis le profil
export function tableConfig(cfg, table) {
  const profile = tableProfile(cfg, table);
  if (!profile) return cfg;
  const preset = profile.preset ? PRESETS[profile.preset] : null;
  if (profile.preset && !preset)
    throw new Error(fr`préréglage inconnu pour ${table} : ${profile.preset} (${Object.keys(PRESETS).join(fr` ou `)})`);
  const ch = Object.assign({}, cfg.clickhouse);
  for (const [k, v] of Object.entries(preset || {})) ch[k] = clone(v);
  for (const [k, v] of Object.entries(profile)) {
    if (k === 'preset' || v === undefined) continue;
    ch[k] = preset && isObj(preset[k]) && isObj(v) ? Object.assign({}, preset[k], clone(v)) : clone(v);
  }
  return Object.assign({}, cfg, { clickhouse: ch });
}

/*
 * Fuseau des calculs de date.
 *
 * Elasticsearch calcule en UTC, sauf fuseau donné par la requête. ClickHouse suit le fuseau du serveur
 * ou de la colonne : sur un serveur en Europe/Paris, toStartOfDay(), toStartOfInterval(), toHour()
 * ou une date écrite sans fuseau sont décalés d’une heure ou deux, donc les jours et les tranches aussi.
 * Le fuseau est donc passé explicitement aux fonctions de date, sauf si la configuration déclare
 * clickhouse.timezone: UTC (serveur et colonnes en UTC) : le SQL reste alors sans argument de fuseau.
 */
export function zoneOf(cfg, tz) {
  if (tz) {
    // Elasticsearch accepte un décalage (+01:00) ; ClickHouse veut un nom de fuseau. Etc/GMT inverse le signe.
    const m = /^([+-])(\d{1,2}):?(\d{2})$/.exec(String(tz).trim());
    if (!m) return String(tz);
    if (m[3] !== '00')
      throw new Error(fr`fuseau ${tz} : ClickHouse ne connaît que les décalages en heures entières (Etc/GMT±H)`);
    const h = parseInt(m[2], 10);
    return h === 0 ? 'UTC' : `Etc/GMT${m[1] === '+' ? '-' : '+'}${h}`;
  }
  // Fuseau posé par la requête elle-même (SET time_zone, en ES|QL)
  if (cfg.clickhouse.query_zone) return cfg.clickhouse.query_zone;
  return String(cfg.clickhouse.timezone || '').toUpperCase() === 'UTC' ? null : 'UTC';
}
export function tzArg(cfg, tz) {
  const zone = zoneOf(cfg, tz);
  return zone ? `, ${chStr(zone)}` : '';
}

/*
 * Schéma des colonnes.
 *
 * clickhouse.columns associe à chaque colonne son type ClickHouse (env: LowCardinality(Nullable(String))).
 * Il est facultatif, mais sans lui la traduction ignore si une colonne accepte NULL, si elle est un tableau,
 * une date ou un entier : autant de cas où Elasticsearch et ClickHouse ne répondent pas pareil.
 * Une clé peut être préfixée par la table (logs.events.env) quand deux tables n’ont pas le même type.
 *
 * columnType renvoie { nullable, array, kind } ou null si le type n’est pas connu ; wide : un entier de 64 bits.
 *   kind : 'string' | 'int' | 'float' | 'date' | 'bool' | 'other' (celui des éléments pour un tableau)
 */
// Arguments d’un type ou d’une expression, séparés par les virgules de premier niveau (hors parenthèses et guillemets)
export function splitTopArgs(s) {
  const out = [];
  let depth = 0;
  let cur = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "'" || c === '`' || c === '"') {
      let j = i + 1;
      while (j < s.length && s[j] !== c) {
        if (s[j] === '\\') j++;
        j++;
      }
      cur += s.slice(i, j + 1);
      i = j;
      continue;
    }
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    if (c === ',' && depth === 0) {
      out.push(cur.trim());
      cur = '';
      continue;
    }
    cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}
/*
 * Colonnes d’attributs : Map(K, V) range des champs par leur nom, JSON aussi, avec des chemins éventuellement typés
 * (JSON(`http.response.status_code` UInt16)). Un chemin typé non Nullable rend la valeur par défaut quand il est
 * absent : son absence ne se voit plus, comme dans une colonne ordinaire non Nullable (vérifié sur ClickHouse 26.9).
 */
function jsonTypedPaths(args) {
  const paths = {};
  for (const a of args) {
    if (/^(max_dynamic_paths|max_dynamic_types)\s*=/i.test(a) || /^SKIP\b/i.test(a)) continue;
    const m = /^(`(?:[^`\\]|\\.)+`|[A-Za-z_@][\w.@-]*)\s+(.+)$/.exec(a);
    if (m) paths[m[1].replace(/^`|`$/g, '')] = m[2].trim();
  }
  return paths;
}
export function parseColumnType(raw) {
  let t = String(raw).trim();
  const unwrap = name => {
    if (!t.startsWith(`${name}(`) || !t.endsWith(')')) return false;
    t = t.slice(name.length + 1, -1).trim();
    return true;
  };
  unwrap('LowCardinality');
  if (/^Map\(/.test(t) && t.endsWith(')')) {
    const [, value] = splitTopArgs(t.slice(4, -1));
    return { array: false, nullable: false, kind: 'map', value: parseColumnType(value || 'String') };
  }
  if (/^JSON\b/.test(t) || /^Object\(\s*'json'\s*\)$/i.test(t)) {
    const args = /^JSON\((.*)\)$/s.exec(t);
    return { array: false, nullable: false, kind: 'json', paths: args ? jsonTypedPaths(splitTopArgs(args[1])) : {} };
  }
  const array = unwrap('Array');
  if (array) unwrap('LowCardinality');
  const nullable = unwrap('Nullable');
  let kind = 'other';
  if (/^U?Int\d+$/.test(t)) kind = 'int';
  else if (/^(Float\d+|Decimal)/.test(t)) kind = 'float';
  else if (/^Date/.test(t)) kind = 'date';
  else if (/^(String|FixedString|Enum|UUID|IPv[46])/.test(t)) kind = 'string';
  else if (t === 'Bool') kind = 'bool';
  // Un tableau n’est jamais NULL lui-même : seul le caractère Nullable d’une colonne simple compte ici
  const ip = /^IPv([46])$/.exec(t);
  return {
    array,
    nullable: !array && nullable,
    kind,
    ...(ip && { ip: Number(ip[1]) }),
    ...(/^U?Int64$/.test(t) && { wide: true }),
    ...(/^Decimal/.test(t) && { decimal: true }),
    // geo_point : (longitude, latitude)
    ...(t === 'Point' && { point: true }),
    // Champ histogram d’Elasticsearch (voir schema.js) : des valeurs et leur poids
    ...(/^Tuple\(values Array\(Float64\), counts Array\(UInt64\)\)$/.test(t) && { histogram: true })
  };
}
export function columnType(cfg, table, column) {
  const columns = cfg.clickhouse.columns;
  if (!isObj(columns)) return null;
  const qualified = columns[`${table}.${column}`];
  const raw = qualified !== undefined ? qualified : columns[column];
  return raw === undefined || raw === null || raw === '' ? null : parseColumnType(raw);
}
// Champs que la convention ECS déclare multivalués
export const ECS_ARRAYS = new Set([
  'tags',
  'event.category',
  'event.type',
  'related.hash',
  'related.hosts',
  'related.ip',
  'related.user',
  'host.ip',
  'host.mac',
  'process.args',
  'threat.tactic.id',
  'threat.technique.id',
  'vulnerability.category',
  'user.roles',
  'file.attributes'
]);
// Nom de colonne sans point (event.category → event__category), distinct de l’alias event_category d’un regroupement
export const flatName = name => String(name).replace(/\W+/g, '__');
export const hasSchema = cfg => isObj(cfg.clickhouse.columns) && Object.keys(cfg.clickhouse.columns).length > 0;

// Profondeur d’imbrication d’une valeur JSON, mesurée sans récursion
export const MAX_DSL_DEPTH = 128;
export function jsonDepth(v) {
  let max = 0;
  const stack = [[v, 1]];
  while (stack.length) {
    const [x, d] = stack.pop();
    if (x === null || typeof x !== 'object') continue;
    if (d > max) max = d;
    for (const c of Object.values(x)) stack.push([c, d + 1]);
  }
  return max;
}

export function makeNotes() {
  const list = [];
  return {
    list,
    add(level, title, detail, code) {
      if (!list.some(n => n.title === title && n.detail === (detail || '')))
        list.push(remark(level, title, detail, code));
    }
  };
}

/* ---------- Verdict et couverture d’une traduction ---------- */
/*
 * Le verdict dit si la sortie peut partir telle quelle, du pire au meilleur :
 *   unrecognized  l’entrée n’est pas une requête ou un pipeline analysable
 *   todo          au moins un élément à reprendre : le SQL s’arrête sur throwIf, la configuration est incomplète
 *   review        approximation ou remarque « à vérifier »
 *   ready         traduction directe
 * Le pourcentage ne vient qu’en second : il compte des clauses, pas des requêtes prêtes.
 */
export const VERDICTS = lazy(() => ({
  ready: fr`prête`,
  review: fr`à vérifier`,
  todo: fr`à reprendre`,
  unrecognized: fr`non reconnue`
}));
export const VERDICT_RANK = { ready: 0, review: 1, todo: 2, unrecognized: 3 };
export function verdictOf(r) {
  if (!r || r.empty || r.error) return 'unrecognized';
  if (r.stats.ko || r.notes.some(n => n.level === 'err')) return 'todo';
  if (r.stats.approx || r.notes.some(n => n.level === 'warn')) return 'review';
  return 'ready';
}
// Arrondi vers le bas : une seule clause à reprendre suffit à ne jamais afficher 100 %
export function coverage(stats) {
  const total = stats.ok + stats.approx + stats.ko;
  return Object.assign({}, stats, { percent: total ? Math.floor((100 * (stats.ok + stats.approx)) / total) : 100 });
}

/* ---------- ClickHouse : littéraux et identifiants ---------- */
export const CH_KW = new Set(
  'select from where order group by limit and or not as in is null like between case when then else end with having prewhere final sample union all distinct join on using interval format settings offset asc desc top'.split(
    ' '
  )
);
export function chIdent(n) {
  n = String(n);
  if (/^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/.test(n) && !CH_KW.has(n.toLowerCase())) return n;
  return '`' + n.replace(/\\/g, '\\\\').replace(/`/g, '\\`') + '`';
}
export function chStr(s) {
  return "'" + String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'") + "'";
}
export function chVal(v) {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return String(v);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  return chStr(v);
}
/*
 * Nombre fourni par la requête et recopié tel quel dans le SQL (taille, intervalle, coordonnée…).
 * Seul un nombre fini est accepté, ou une chaîne purement numérique comme le tolère Elasticsearch :
 * toute autre valeur est refusée, comme Elasticsearch le fait avec une erreur 400.
 */
export function chNum(v, what) {
  const n = typeof v === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(v) ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n))
    throw new Error(fr`${what} : nombre attendu, reçu ${JSON.stringify(v)}`);
  return n;
}
export function chInt(v, what) {
  const n = chNum(v, what);
  if (!Number.isInteger(n) || n < 0) throw new Error(fr`${what} : entier positif attendu, reçu ${JSON.stringify(v)}`);
  return n;
}
/* Texte libre placé dans un commentaire SQL : il ne doit pas pouvoir le refermer */
export function chComment(s) {
  return oneLine(s).replace(/\*\//g, '* /');
}
/*
 * Texte d’un commentaire, sur une seule ligne. U+0085, U+2028 et U+2029 comptent : Vector lit le YAML comme YAML 1.1, où
 * ils finissent la ligne, et la suite sortirait du commentaire, voire du bloc.
 */
export function oneLine(s) {
  return String(s).replace(/[\r\n\u0085\u2028\u2029]+/g, ' ');
}
// Caractères qui n’ont pas leur place bruts dans un fichier généré : contrôles, et fins de ligne de YAML 1.1
const RAW_CONTROL = /[\u007f-\u009f\u2028\u2029\ufeff]/g;
const hex4 = c => c.charCodeAt(0).toString(16).padStart(4, '0');
// Chaîne JSON sans caractère de contrôle brut : lue de la même façon par YAML et par TOML, entre guillemets doubles
export const quoteJSON = s => JSON.stringify(String(s)).replace(RAW_CONTROL, c => `\\u${hex4(c)}`);
/*
 * Chaîne littérale VRL. Les guillemets doubles de VRL interpolent « {{ variable }} » : sans échappement, "a{{b" vaut
 * silencieusement "a" (Vector 0.59). Chaque accolade ouvrante suivie d’une autre devient \{, ce que VRL lit comme « { ».
 */
export const vq = s =>
  JSON.stringify(String(s))
    .replace(/\\u([0-9a-fA-F]{4})/g, '\\u{$1}')
    .replace(RAW_CONTROL, c => `\\u{${hex4(c)}}`)
    .replace(/\{(?=\{)/g, '\\{');
export const segName = x => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(x) ? x : vq(x));
/*
 * Motif VRL (r'…', ou s'…' pour grok). VRL y lit « \x » par paires et garde les deux caractères : une apostrophe seule
 * s’écrit \', et une barre finale est doublée, sans quoi l’une ou l’autre fermerait la chaîne et la suite du motif
 * deviendrait du code. Les caractères de contrôle prennent la forme \x{…} : bruts, ils font refuser le YAML.
 */
export const vraw = (s, pre) =>
  `${pre}'${String(s)
    .replace(/\\[\s\S]|\\$|'/g, m => (m === "'" ? "\\'" : m === '\\' ? '\\\\' : m))
    .replace(/[\x00-\x1f]/g, c => `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`)
    .replace(RAW_CONTROL, c => `\\x{${hex4(c)}}`)}'`;

/* Analyse lexicale légère pour savoir si une expression SQL doit être parenthésée */
export function scanTop(s, cb) {
  let d = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "'" || c === '`') {
      i++;
      while (i < s.length && s[i] !== c) {
        if (s[i] === '\\') i++;
        i++;
      }
      continue;
    }
    if (c === '(' || c === '[') d++;
    else if (c === ')' || c === ']') d--;
    else if (d === 0 && cb(i, c) === false) return false;
  }
  return true;
}
export function isWrapped(s) {
  if (s[0] !== '(' || s[s.length - 1] !== ')') return false;
  let d = 0,
    ok = true;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "'" || c === '`') {
      i++;
      while (i < s.length && s[i] !== c) {
        if (s[i] === '\\') i++;
        i++;
      }
      continue;
    }
    if (c === '(') d++;
    else if (c === ')') {
      d--;
      if (d === 0 && i < s.length - 1) {
        ok = false;
        break;
      }
    }
  }
  return ok;
}
export function topHas(s, re) {
  let found = false;
  scanTop(s, i => {
    if (re.test(s.slice(i, i + 6))) {
      found = true;
      return false;
    }
  });
  return found;
}
export function paren(s, ctxOp) {
  if (isWrapped(s)) return s;
  if (ctxOp === 'AND' && topHas(s, /^ OR /)) return `(${s})`;
  if (ctxOp === 'OR' && topHas(s, /^ AND /)) return `(${s})`;
  if (ctxOp === 'ARG' && topHas(s, /^ (AND|OR|[-+*/=<>!]|IN |NOT|LIKE|ILIKE)/)) return `(${s})`;
  return s;
}
export function andJoin(list) {
  const xs = list.filter(x => x !== null && x !== undefined && x !== '1' && x !== 'true');
  if (!xs.length) return null;
  if (xs.length === 1) return xs[0];
  return xs.map(x => paren(x, 'AND')).join(' AND ');
}
export function orJoin(list) {
  if (!list.length) return null;
  if (list.some(x => x === null || x === '1' || x === 'true')) return null;
  const xs = [...new Set(list)];
  if (xs.length === 1) return xs[0];
  return '(' + xs.map(x => paren(x, 'OR')).join(' OR ') + ')';
}

/* ---------- Grok & dissect → expressions régulières (RE2) ---------- */
const GROK = {
  USERNAME: String.raw`[a-zA-Z0-9._-]+`,
  USER: '%{USERNAME}',
  EMAILLOCALPART: String.raw`[a-zA-Z0-9!#$%&'*+/=?^_{|}~-]+(?:\.[a-zA-Z0-9!#$%&'*+/=?^_{|}~-]+)*`,
  EMAILADDRESS: '%{EMAILLOCALPART}@%{HOSTNAME}',
  HTTPDUSER: '(?:%{EMAILADDRESS}|%{USER})',
  INT: String.raw`(?:[+-]?(?:[0-9]+))`,
  BASE10NUM: String.raw`(?:[+-]?(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+))`,
  NUMBER: '(?:%{BASE10NUM})',
  BASE16NUM: String.raw`(?:0[xX]?[0-9a-fA-F]+)`,
  POSINT: String.raw`\b(?:[1-9][0-9]*)\b`,
  NONNEGINT: String.raw`\b(?:[0-9]+)\b`,
  WORD: String.raw`\b\w+\b`,
  NOTSPACE: String.raw`\S+`,
  SPACE: String.raw`\s*`,
  DATA: '.*?',
  GREEDYDATA: '.*',
  QUOTEDSTRING: String.raw`"(?:[^"\\]|\\.)*"`,
  QS: '%{QUOTEDSTRING}',
  UUID: String.raw`[A-Fa-f0-9]{8}-(?:[A-Fa-f0-9]{4}-){3}[A-Fa-f0-9]{12}`,
  IPV4: String.raw`(?:(?:25[0-5]|2[0-4][0-9]|[01]?[0-9]{1,2})\.){3}(?:25[0-5]|2[0-4][0-9]|[01]?[0-9]{1,2})`,
  IPV6: String.raw`(?:[0-9A-Fa-f]{0,4}:){2,7}[0-9A-Fa-f]{0,4}`,
  IP: '(?:%{IPV6}|%{IPV4})',
  HOSTNAME: String.raw`\b(?:[0-9A-Za-z][0-9A-Za-z-]{0,62})(?:\.(?:[0-9A-Za-z][0-9A-Za-z-]{0,62}))*\.?`,
  IPORHOST: '(?:%{IP}|%{HOSTNAME})',
  HOST: '%{HOSTNAME}',
  HOSTPORT: '%{IPORHOST}:%{POSINT}',
  URIHOST: '%{IPORHOST}(?::%{POSINT})?',
  PATH: String.raw`(?:/[^\s]*)`,
  URIPROTO: String.raw`[A-Za-z][A-Za-z0-9+\-.]+`,
  URIPATH: String.raw`(?:/[A-Za-z0-9$.+!*'(){},~:;=@#%&_\-]*)+`,
  URIPARAM: String.raw`\?[A-Za-z0-9$.+!*'|(){},~@#%&/=:;_?\-\[\]<>]*`,
  URIPATHPARAM: '%{URIPATH}(?:%{URIPARAM})?',
  URI: String.raw`%{URIPROTO}://(?:[^@\s]+@)?(?:%{IPORHOST})?(?::%{POSINT})?(?:%{URIPATHPARAM})?`,
  MONTH: String.raw`\b(?:[Jj]an(?:uary)?|[Ff]eb(?:ruary)?|[Mm]ar(?:ch)?|[Aa]pr(?:il)?|[Mm]ay|[Jj]un(?:e)?|[Jj]ul(?:y)?|[Aa]ug(?:ust)?|[Ss]ep(?:tember)?|[Oo]ct(?:ober)?|[Nn]ov(?:ember)?|[Dd]ec(?:ember)?)\b`,
  MONTHNUM: '(?:0?[1-9]|1[0-2])',
  MONTHDAY: '(?:(?:0[1-9])|(?:[12][0-9])|(?:3[01])|[1-9])',
  DAY: '(?:Mon(?:day)?|Tue(?:sday)?|Wed(?:nesday)?|Thu(?:rsday)?|Fri(?:day)?|Sat(?:urday)?|Sun(?:day)?)',
  YEAR: String.raw`(?:\d\d){1,2}`,
  HOUR: '(?:2[0123]|[01]?[0-9])',
  MINUTE: '(?:[0-5][0-9])',
  SECOND: '(?:(?:[0-5]?[0-9]|60)(?:[:.,][0-9]+)?)',
  TIME: '%{HOUR}:%{MINUTE}(?::%{SECOND})?',
  ISO8601_TIMEZONE: '(?:Z|[+-]%{HOUR}(?::?%{MINUTE}))',
  TIMESTAMP_ISO8601: '%{YEAR}-%{MONTHNUM}-%{MONTHDAY}[T ]%{HOUR}:?%{MINUTE}(?::?%{SECOND})?%{ISO8601_TIMEZONE}?',
  HTTPDATE: '%{MONTHDAY}/%{MONTH}/%{YEAR}:%{TIME} %{INT}',
  SYSLOGTIMESTAMP: '%{MONTH} +%{MONTHDAY} %{TIME}',
  LOGLEVEL:
    '(?:[Tt]race|TRACE|[Dd]ebug|DEBUG|[Nn]otice|NOTICE|[Ii]nfo|INFO|[Ww]arn(?:ing)?|WARN(?:ING)?|[Ee]rr(?:or)?|ERR(?:OR)?|[Cc]rit(?:ical)?|CRIT(?:ICAL)?|[Ff]atal|FATAL|[Ss]evere|SEVERE|EMERG(?:ENCY)?|[Ee]merg(?:ency)?)',
  COMMONAPACHELOG: String.raw`%{IPORHOST:clientip} %{HTTPDUSER:ident} %{HTTPDUSER:auth} \[%{HTTPDATE:timestamp}\] "(?:%{WORD:verb} %{NOTSPACE:request}(?: HTTP/%{NUMBER:httpversion})?|%{DATA:rawrequest})" %{NUMBER:response} (?:%{NUMBER:bytes}|-)`,
  COMBINEDAPACHELOG: '%{COMMONAPACHELOG} %{QS:referrer} %{QS:agent}'
};
function reSafeName(n) {
  return String(n)
    .replace(/[^A-Za-z0-9_]/g, '_')
    .replace(/^(\d)/, '_$1');
}
/* target : nom de capture à extraire seule (ClickHouse extract) ; null : toutes les captures nommées */
export function grokRegex(pattern, target, custom, depth) {
  custom = custom || {};
  depth = depth || 0;
  if (depth > 15) throw new Error(fr`motif grok trop imbriqué`);
  let p = String(pattern).replace(/\(\?<(\w+)>/g, (m, n) =>
    target === null ? `(?P<${reSafeName(n)}>` : n === target ? '(' : '(?:'
  );
  return p.replace(/%\{(\w+)(?::([^:}]+))?(?::(\w+))?\}/g, (m, name, field) => {
    const def = custom[name] !== undefined ? custom[name] : GROK[name];
    if (def === undefined) throw new Error(fr`motif grok inconnu : ${name}`);
    const inner = grokRegex(def, target, custom, depth + 1);
    if (field) {
      if (target === null) return `(?P<${reSafeName(field)}>${inner})`;
      if (field === target) return `(${inner})`;
    }
    return `(?:${inner})`;
  });
}
/*
 * Cellule d’un CSV destiné à un tableur. Un texte qui commence par =, +, - ou @ y serait lu comme une formule : une
 * apostrophe en tête en fait un texte. Un nombre reste un nombre.
 */
export function csvCell(v) {
  let s = String(v === undefined || v === null ? '' : v);
  if (/^[=+\-@\t\r]/.test(s) && !/^[+-]?\d+(?:[.,]\d+)?$/.test(s)) s = `'${s}`;
  return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export function escRe(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
function dissectParts(pattern) {
  const parts = [];
  let last = 0;
  const re = /%\{([^}]*)\}/g;
  let m;
  while ((m = re.exec(pattern))) {
    parts.push({ lit: pattern.slice(last, m.index) });
    parts.push({ key: m[1] });
    last = re.lastIndex;
  }
  parts.push({ lit: pattern.slice(last) });
  return parts;
}
/* Renvoie { regex, fields:[{group, field}], warnings } */
export function dissectRegex(pattern, target, named) {
  const ps = dissectParts(pattern);
  // Une valeur peut contenir un saut de ligne, que « . » ne lit pas en VRL
  let out = named ? '^(?s:' : '^';
  const fields = [];
  const warnings = [];
  const keyIdx = ps.map((p, i) => (p.key !== undefined ? i : -1)).filter(i => i >= 0);
  let padPrev = false;
  ps.forEach((p, i) => {
    if (p.lit !== undefined) {
      if (p.lit) out += padPrev ? `(?:${escRe(p.lit)})+` : escRe(p.lit);
      padPrev = false;
      return;
    }
    let k = p.key;
    const pad = k.endsWith('->');
    if (pad) k = k.slice(0, -2);
    padPrev = pad;
    const isLast = i === keyIdx[keyIdx.length - 1] && !(ps[i + 1] && ps[i + 1].lit);
    const g = isLast ? '.*' : '.*?';
    if (/^[+&*]/.test(k)) {
      warnings.push(fr`modificateur « ${k[0]} » de dissect ignoré (${k})`);
      k = '';
    }
    const skip = k === '' || k.startsWith('?');
    if (skip) {
      out += `(?:${g})`;
      return;
    }
    // Une clé répétée : un groupe par occurrence (Rust refuse deux groupes du même nom), la dernière valeur l’emporte
    if (named) {
      let grp = reSafeName(k);
      for (let n = 2; fields.some(f => f.group === grp); n++) grp = `${reSafeName(k)}_${n}`;
      fields.push({ group: grp, field: k });
      out += `(?P<${grp}>${g})`;
    } else out += k === target ? `(${g})` : `(?:${g})`;
  });
  // Un motif qui finit par un délimiteur s’arrête à lui : ce qui suit dans le texte est ignoré
  const open = !!ps[ps.length - 1].lit;
  return { regex: out + (named ? ')' : '') + (open ? '' : '$'), fields, warnings };
}

/* ---------- Painless → expression ClickHouse ---------- */
const P_OPS = [
  '==~',
  '===',
  '!==',
  '>>>',
  '==',
  '!=',
  '<=',
  '>=',
  '>>',
  '<<',
  '&&',
  '||',
  '?.',
  '?:',
  '=~',
  '++',
  '--',
  '+=',
  '-=',
  '*=',
  '/=',
  '->',
  '::'
];
// Fermeture de chevrons d’un type générique : « >> » et « >>> » en ferment deux ou trois
export const P_ANG = t => (t && t.t === 'op' ? { '>': 1, '>>': 2, '>>>': 3 }[t.v] || 0 : 0);
export function ptokens(src) {
  const t = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (src.startsWith('//', i)) {
      while (i < n && src[i] !== '\n') i++;
      continue;
    }
    if (src.startsWith('/*', i)) {
      const e = src.indexOf('*/', i + 2);
      i = e < 0 ? n : e + 2;
      continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1,
        v = '';
      while (j < n && src[j] !== c) {
        if (src[j] === '\\' && j + 1 < n) {
          const e = src[j + 1];
          v += e === 'n' ? '\n' : e === 't' ? '\t' : e;
          j += 2;
        } else v += src[j++];
      }
      t.push({ t: 'str', v });
      i = j + 1;
      continue;
    }
    // « / » ouvre une expression régulière après =~, un opérateur, « ( », « , », « = », « return » ou en tête ; ailleurs, c’est une division
    const pv = t[t.length - 1];
    if (
      c === '/' &&
      (!pv || (pv.t === 'op' && ![')', ']', '}', '++', '--'].includes(pv.v)) || (pv.t === 'id' && pv.v === 'return'))
    ) {
      let j = i + 1,
        v = '';
      while (j < n && src[j] !== '/') {
        if (src[j] === '\\' && src[j + 1] === '/') {
          v += '/';
          j += 2;
        } else v += src[j++];
      }
      j++;
      while (/[a-zA-Z]/.test(src[j] || '')) j++;
      t.push({ t: 're', v });
      i = j;
      continue;
    }
    const hx = /^0[xX]([0-9a-fA-F]+)[Ll]?/.exec(src.slice(i));
    if (hx) {
      t.push({ t: 'num', v: BigInt('0x' + hx[1]).toString(), int: true });
      i += hx[0].length;
      continue;
    }
    let m = /^(\d+\.\d+|\d+)([eE][+-]?\d+)?[LlFfDd]?/.exec(src.slice(i));
    // int : littéral entier (12, 12L), par opposition à 1.5, 1e3, 12f ou 12d ; la division en dépend
    if (m) {
      t.push({ t: 'num', v: m[0].replace(/[LlFfDd]$/, ''), int: !/[.eEFfDd]/.test(m[0]) });
      i += m[0].length;
      continue;
    }
    m = /^[A-Za-z_$][\w$]*/.exec(src.slice(i));
    if (m) {
      t.push({ t: 'id', v: m[0] });
      i += m[0].length;
      continue;
    }
    const op = P_OPS.find(o => src.startsWith(o, i));
    if (op) {
      t.push({ t: 'op', v: op });
      i += op.length;
      continue;
    }
    t.push({ t: 'op', v: c });
    i++;
  }
  return t;
}
export const P_TYPES = new Set([
  'def',
  'var',
  'String',
  'int',
  'long',
  'double',
  'float',
  'boolean',
  'short',
  'byte',
  'char',
  'Object',
  'Integer',
  'Long',
  'Double',
  'Float',
  'Boolean',
  'ZonedDateTime',
  'Instant',
  'LocalDate',
  'LocalDateTime',
  'List',
  'Map',
  'ArrayList',
  'HashMap',
  'CharSequence',
  'Matcher',
  'Pattern'
]);
const P_BIN = {
  '||': 2,
  '&&': 3,
  '|': 4,
  '^': 5,
  '&': 6,
  '==': 7,
  '!=': 7,
  '===': 7,
  '!==': 7,
  '<': 8,
  '>': 8,
  '<=': 8,
  '>=': 8,
  '=~': 8,
  '==~': 8,
  instanceof: 8,
  '+': 9,
  '-': 9,
  '*': 10,
  '/': 10,
  '%': 10
};
// Variables qu’un bloc modifie : affectation, ou méthode qui change une liste ou une table
const P_MUTATORS = new Set(['put', 'putAll', 'add', 'addAll', 'remove', 'clear']);
function passigned(n, out) {
  if (Array.isArray(n)) for (const x of n) passigned(x, out);
  else if (isObj(n)) {
    if (n.k === 'let' && !n.decl) out.add(n.name);
    if (n.k === 'mcall' && P_MUTATORS.has(n.name) && n.obj.k === 'id') out.add(n.obj.v);
    for (const x of Object.values(n)) if (x && typeof x === 'object') passigned(x, out);
  }
  return out;
}
function pparse(src) {
  const toks = ptokens(src);
  let p = 0;
  const peek = k => toks[p + (k || 0)];
  const is = (v, k) => {
    const t = toks[p + (k || 0)];
    return !!t && t.t !== 'str' && t.v === v;
  };
  const next = () => toks[p++];
  const expect = v => {
    if (!is(v)) throw new Error(fr`« ${v} » attendu dans le script`);
    p++;
  };
  function block() {
    const out = [];
    while (p < toks.length && !is('}')) out.push(stmt());
    return out;
  }
  function endStmt() {
    if (is(';')) p++;
  }
  function stmt() {
    if (is('{')) {
      next();
      const b = block();
      expect('}');
      return { k: 'block', body: b };
    }
    if (is(';')) {
      next();
      return { k: 'nop' };
    }
    const t = peek();
    if (t.t === 'id' && t.v === 'if') {
      next();
      expect('(');
      const c = expr(0);
      expect(')');
      const th = stmt();
      let el = null;
      if (peek() && peek().t === 'id' && peek().v === 'else') {
        next();
        el = stmt();
      }
      return { k: 'if', c, th, el };
    }
    if (t.t === 'id' && t.v === 'return') {
      next();
      if (!peek() || is(';') || is('}')) {
        endStmt();
        return { k: 'ret' };
      }
      const v = expr(0);
      endStmt();
      return { k: 'ret', v };
    }
    if (t.t === 'id' && (t.v === 'continue' || t.v === 'break') && (is(';', 1) || is('}', 1))) {
      next();
      endStmt();
      return { k: t.v };
    }
    if (t.t === 'id' && t.v === 'while' && is('(', 1)) {
      p += 2;
      const c = expr(0);
      expect(')');
      return { k: 'while', c, body: stmt() };
    }
    if (t.t === 'id' && t.v === 'for' && is('(', 1)) {
      p += 2;
      // for (String x : liste) et for (x in liste)
      const each = forEach();
      if (each) {
        const list = expr(0);
        expect(')');
        return { k: 'each', name: each, list, body: stmt() };
      }
      const init = is(';') ? { k: 'nop' } : stmt();
      if (is(';')) next();
      const c = is(';') ? { k: 'id', v: 'true' } : expr(0);
      expect(';');
      const up = is(')') ? { k: 'nop' } : stmt();
      expect(')');
      return { k: 'block', body: [init, { k: 'while', c, body: stmt(), up }] };
    }
    if (t.t === 'id' && ['do', 'try', 'throw', 'switch'].includes(t.v))
      throw new Error(fr`instruction « ${t.v} » non prise en charge`);
    if (t.t === 'id' && P_TYPES.has(t.v)) {
      let k = 1;
      if (is('<', 1)) {
        let d = 0;
        do {
          if (is('<', k)) d++;
          else d -= P_ANG(peek(k));
          k++;
        } while (d > 0 && p + k < toks.length);
      }
      while (is('[', k) && is(']', k + 1)) k += 2;
      const nt = peek(k);
      if (nt && nt.t === 'id') {
        p += k;
        const name = next().v;
        let v = null;
        if (is('=')) {
          next();
          v = expr(0);
        }
        endStmt();
        return { k: 'let', name, v, decl: true };
      }
    }
    if (t.t === 'id' && is('=', 1)) {
      const name = next().v;
      next();
      const v = expr(0);
      endStmt();
      return { k: 'let', name, v };
    }
    if (t.t === 'id' && ['+=', '-=', '*=', '/='].some(o => is(o, 1))) {
      const name = next().v;
      const op = next().v[0];
      const r = expr(0);
      endStmt();
      return { k: 'let', name, v: { k: 'bin', op, l: { k: 'id', v: name }, r } };
    }
    // i++, ++i et i-- posés seuls : une affectation
    const step = [0, 1].find(k => (is('++', k) || is('--', k)) && peek(1 - k) && peek(1 - k).t === 'id');
    if (step !== undefined && (!peek(2) || is(';', 2) || is(')', 2) || is('}', 2))) {
      const op = peek(step).v[0];
      const name = peek(1 - step).v;
      p += 2;
      endStmt();
      return {
        k: 'let',
        name,
        v: { k: 'bin', op, l: { k: 'id', v: name }, r: { k: 'num', v: '1', int: true } }
      };
    }
    const e = expr(0);
    endStmt();
    return { k: 'expr', e };
  }
  // « String x : » ou « x in » en tête d’un for : le nom de la variable, sinon rien n’est lu
  function forEach() {
    for (let k = 0; k < 12 && peek(k); k++) {
      if (is(':', k) || (is('in', k) && peek(k).t === 'id')) {
        const name = peek(k - 1).v;
        p += k + 1;
        return name;
      }
      if (is(';', k) || is('=', k) || is('(', k)) return null;
    }
    return null;
  }
  function expr(min) {
    let l = unary();
    for (;;) {
      const t = peek();
      if (!t || t.t === 'str' || t.t === 'num') break;
      if (t.v === '?' && min <= 1) {
        next();
        const a = expr(0);
        expect(':');
        const b = expr(1);
        l = { k: 'tern', c: l, a, b };
        continue;
      }
      if (t.v === '?:' && min <= 1) {
        next();
        const b = expr(1);
        l = { k: 'elvis', a: l, b };
        continue;
      }
      const pr = P_BIN[t.v];
      if (!pr || pr <= min) break;
      next();
      const r = expr(pr);
      l = { k: 'bin', op: t.v, l, r };
    }
    return l;
  }
  function unary() {
    const t = peek();
    if (t && t.t === 'op' && ['!', '-', '+', '~'].includes(t.v)) {
      next();
      return { k: 'un', op: t.v, e: unary() };
    }
    if (t && t.t === 'op' && t.v === '(' && peek(1) && peek(1).t === 'id' && P_TYPES.has(peek(1).v) && is(')', 2)) {
      const type = peek(1).v;
      p += 3;
      return { k: 'cast', type, e: unary() };
    }
    return postfix(primary());
  }
  function args() {
    const a = [];
    while (!is(')')) {
      a.push(expr(0));
      if (is(',')) next();
      else break;
    }
    expect(')');
    return a;
  }
  function primary() {
    const t = next();
    if (!t) throw new Error(fr`expression incomplète`);
    if (t.t === 'num') return { k: 'num', v: t.v, int: t.int };
    if (t.t === 'str') return { k: 'str', v: t.v };
    if (t.t === 're') return { k: 're', v: t.v };
    if (t.t === 'op' && t.v === '(') {
      // Fonction fléchée à un paramètre : (s) -> …
      if (peek() && peek().t === 'id' && is(')', 1) && is('->', 2)) {
        const name = next().v;
        p += 2;
        return { k: 'arrow', name, body: expr(0) };
      }
      const e = expr(0);
      expect(')');
      return e;
    }
    if (t.t === 'op' && t.v === '[') {
      const items = [];
      while (!is(']')) {
        if (is(':')) throw new Error(fr`littéral Map non pris en charge`);
        items.push(expr(0));
        if (is(',')) next();
        else break;
      }
      expect(']');
      return { k: 'list', items };
    }
    if (t.t === 'id') {
      if (t.v === 'new') {
        const type = next();
        while (type && is('<')) {
          let d = 0;
          do {
            d += is('<') ? 1 : -P_ANG(peek());
            p++;
          } while (d > 0 && p < toks.length);
        }
        if (type && /^(Linked)?HashMap$|^ArrayList$/.test(type.v) && is('(') && is(')', 1)) {
          p += 2;
          return { k: 'new', type: type.v === 'ArrayList' ? 'arr' : 'map' };
        }
        throw new Error(fr`« new » non pris en charge`);
      }
      if (is('->')) {
        next();
        return { k: 'arrow', name: t.v, body: expr(0) };
      }
      if (is('(')) {
        next();
        return { k: 'call', name: t.v, args: args() };
      }
      return { k: 'id', v: t.v };
    }
    throw new Error(fr`symbole inattendu « ${t.v} »`);
  }
  function postfix(e) {
    for (;;) {
      if (is('.') || is('?.')) {
        const safe = next().v === '?.';
        const nm = next();
        if (!nm || nm.t !== 'id') throw new Error(fr`nom de membre attendu`);
        if (is('(')) {
          next();
          e = { k: 'mcall', obj: e, name: nm.v, args: args(), safe };
        } else e = { k: 'member', obj: e, name: nm.v, safe };
        continue;
      }
      if (is('[')) {
        next();
        const idx = expr(0);
        expect(']');
        e = { k: 'index', obj: e, idx };
        continue;
      }
      if (is('++') || is('--')) {
        next();
        continue;
      }
      break;
    }
    return e;
  }
  const prog = block();
  if (p < toks.length) throw new Error(fr`fin de script inattendue près de « ${toks[p].v} »`);
  return prog;
}

const P_CLASSES = new Set([
  'Math',
  'Integer',
  'Long',
  'Double',
  'Float',
  'String',
  'ZoneId',
  'ZoneOffset',
  'DateTimeFormatter',
  'Instant',
  'ChronoUnit',
  'TextStyle',
  'Locale',
  'Objects',
  'Boolean',
  'Character'
]);
/*
 * Valeurs numériques d’un script. « int » dit si la valeur est entière au sens de Java : true, false,
 * ou absent quand on ne sait pas (champ dont le type n’est pas fourni par clickhouse.columns).
 * Seule la division en dépend : entre deux entiers elle est entière en Painless, décimale dans ClickHouse.
 */
const pNum = sql => ({ sql, ty: 'num' });
const pInt = sql => ({ sql, ty: 'num', int: true });
const pFloat = sql => ({ sql, ty: 'num', int: false });
const bothInt = (a, b) =>
  a.int === true && b.int === true ? true : a.int === false || b.int === false ? false : undefined;
const pStr = sql => ({ sql, ty: 'str' });
const pBool = sql => ({ sql, ty: 'bool' });

export function guessType(ctx, field) {
  const rt = ctx.runtime && ctx.runtime[field];
  if (rt)
    return rt.type === 'keyword'
      ? 'str'
      : rt.type === 'date'
        ? 'date'
        : ['long', 'double'].includes(rt.type)
          ? 'num'
          : 'any';
  // Le schéma des colonnes fait foi ; à défaut, le nom du champ sert d’indice pour les dates
  const kind = ctx.kindOf ? ctx.kindOf(field) : null;
  if (kind)
    return kind === 'string' ? 'str' : kind === 'date' ? 'date' : kind === 'int' || kind === 'float' ? 'num' : 'any';
  if (/(^|[._@])(timestamp|date|time|ts)$|_at$/i.test(field)) return 'date';
  return 'any';
}
function pval(ctx, x) {
  if (!x) throw new Error(fr`valeur vide`);
  if (x.kind === 'field') {
    const name = x.field.replace(/\.keyword$/, '');
    const rt = ctx.runtime && ctx.runtime[name];
    const kind = rt ? { long: 'int', double: 'float' }[rt.type] : ctx.kindOf ? ctx.kindOf(name) : null;
    const v = { sql: ctx.mapField(x.field), ty: guessType(ctx, name) };
    if (kind === 'int') v.int = true;
    else if (kind === 'float') v.int = false;
    // Attribut rangé en chaîne sans type déclaré : nombre ou texte selon l’usage qu’en fait le script (voir pbin)
    if (ctx.untyped && ctx.untyped(name)) {
      v.ty = 'any';
      v.untyped = true;
    }
    return v;
  }
  if (x.kind === 'dow') return pStr(`upper(dateName('weekday', ${x.sql}${x.zone}))`);
  if (x.kind === 'mon') return pStr(`upper(dateName('month', ${x.sql}${x.zone}))`);
  // doc[champ].size() : nombre de valeurs du document pour ce champ
  if (x.kind === 'size')
    return isArrayField(ctx, x.field)
      ? pInt(`length(${ctx.mapField(x.field)})`)
      : pInt(`toUInt8(${presentSQL(ctx, x.field)})`);
  if (x.kind) throw new Error(fr`expression « ${x.kind} » inutilisable comme valeur`);
  return x;
}
export function pArg(s) {
  return paren(s, 'ARG');
}
function asStrSQL(v) {
  return v.ty === 'str' ? v.sql : `toString(${v.sql})`;
}
function concatOf(parts) {
  const flat = [];
  for (const p of parts) {
    if (p.concat) flat.push(...p.concat);
    else flat.push(asStrSQL(p));
  }
  return { sql: `concat(${flat.join(', ')})`, ty: 'str', concat: flat };
}
function paramVal(ctx, name, o) {
  // Les valeurs de buckets_path arrivent au script en double, _count compris
  if (o.paramSQL && name in o.paramSQL) return pFloat(o.paramSQL[name]);
  if (o.params && name in o.params) {
    const v = o.params[name];
    if (typeof v === 'number') return Number.isInteger(v) ? pInt(String(v)) : pFloat(String(v));
    if (typeof v === 'boolean') return pBool(String(v));
    if (typeof v === 'string') return { sql: chStr(v), ty: 'str', lit: v };
    if (Array.isArray(v)) return { sql: `[${v.map(chVal).join(', ')}]`, ty: 'arr' };
    return { sql: chVal(JSON.stringify(v)), ty: 'str' };
  }
  throw new Error(fr`paramètre params.${name} introuvable`);
}
const JAVA_UNIT = {
  NANOS: 'nanosecond',
  MILLIS: 'millisecond',
  SECONDS: 'second',
  MINUTES: 'minute',
  HOURS: 'hour',
  DAYS: 'day',
  WEEKS: 'week',
  MONTHS: 'month',
  YEARS: 'year'
};
function pconv(ctx, n, env, o) {
  switch (n.k) {
    case 'num':
      return n.int ? pInt(n.v) : pFloat(n.v);
    case 'str':
      return { sql: chStr(n.v), ty: 'str', lit: n.v };
    case 're':
      return { sql: chStr(n.v), ty: 're', lit: n.v };
    case 'list': {
      const it = n.items.map(x => pval(ctx, pconv(ctx, x, env, o)));
      return { sql: `[${it.map(x => x.sql).join(', ')}]`, ty: 'arr' };
    }
    case 'id': {
      if (Object.prototype.hasOwnProperty.call(env, n.v)) return env[n.v];
      if (n.v === 'doc') return { kind: 'doc' };
      if (n.v === 'params') return { kind: 'params' };
      if (n.v === 'null') return { sql: 'NULL', ty: 'null' };
      if (n.v === 'true' || n.v === 'false') return pBool(n.v);
      if (n.v === '_value' && o.valueSQL) return pNum(o.valueSQL);
      if (P_CLASSES.has(n.v)) return { kind: 'class', name: n.v };
      throw new Error(fr`variable inconnue « ${n.v} »`);
    }
    case 'index': {
      const obj = pconv(ctx, n.obj, env, o);
      const idx = pconv(ctx, n.idx, env, o);
      if (obj.kind === 'doc' || obj.kind === 'source') {
        if (idx.lit === undefined) throw new Error(fr`nom de champ dynamique non pris en charge`);
        return { kind: 'field', field: idx.lit };
      }
      if (obj.kind === 'params') {
        if (idx.lit === undefined) throw new Error(fr`paramètre dynamique`);
        if (idx.lit === '_source') return { kind: 'source' };
        return paramVal(ctx, idx.lit, o);
      }
      if (obj.kind === 'field') return pval(ctx, obj);
      const v = pval(ctx, obj);
      const iv = pval(ctx, idx);
      const i1 = /^\d+$/.test(iv.sql) ? String(+iv.sql + 1) : `${pArg(iv.sql)} + 1`;
      return { sql: `arrayElement(${v.sql}, ${i1})`, ty: 'str' };
    }
    case 'member': {
      const obj = pconv(ctx, n.obj, env, o);
      if (obj.kind === 'doc') return { kind: 'field', field: n.name };
      if (obj.kind === 'params') return n.name === '_source' ? { kind: 'source' } : paramVal(ctx, n.name, o);
      if (obj.kind === 'source') return { kind: 'field', field: n.name };
      if (obj.kind === 'field') {
        if (n.name === 'value') return pval(ctx, obj);
        if (n.name === 'empty') return pBool(absentSQL(ctx, obj.field));
        if (n.name === 'length') return { kind: 'size', field: obj.field };
      }
      if (obj.kind === 'grok') {
        let rx;
        if (obj.type === 'grok') rx = grokRegex(obj.pattern, n.name);
        else {
          const d = dissectRegex(obj.pattern, n.name, false);
          rx = d.regex;
        }
        ctx.notes.add(
          'info',
          'grok/dissect → extract()',
          fr`Le motif est converti en expression régulière RE2 et évalué par extract(). Pour un volume élevé, matérialisez la colonne à l’ingestion.`
        );
        return pStr(`extract(${obj.src}, ${chStr(rx)})`);
      }
      if (obj.kind === 'class') {
        if (obj.name === 'TextStyle') return { kind: 'style', v: n.name };
        if (obj.name === 'ChronoUnit') return { kind: 'unit', v: n.name };
        if (obj.name === 'ZoneOffset' && n.name === 'UTC') return { kind: 'zone', v: 'UTC' };
        if (obj.name === 'Locale') return { kind: 'locale', v: n.name };
        if (obj.name === 'Integer' || obj.name === 'Long') {
          if (n.name === 'MAX_VALUE') return pNum(obj.name === 'Integer' ? '2147483647' : '9223372036854775807');
          if (n.name === 'MIN_VALUE') return pNum(obj.name === 'Integer' ? '-2147483648' : '-9223372036854775808');
        }
      }
      const v = pval(ctx, obj);
      if (n.name === 'millis') return pInt(`toUnixTimestamp64Milli(toDateTime64(${v.sql}, 3))`);
      if (n.name === 'length') return pInt(`length(${v.sql})`);
      throw new Error(fr`accès « .${n.name} » non pris en charge`);
    }
    case 'call': {
      if (n.name === 'grok' || n.name === 'dissect') {
        const pat = pconv(ctx, n.args[0], env, o);
        if (pat.lit === undefined) throw new Error(fr`${n.name}() attend un motif littéral`);
        return { kind: 'pat', type: n.name, pattern: pat.lit };
      }
      // $('champ', défaut) : la valeur du champ, sinon le défaut
      if (n.name === '$' && n.args.length === 2) {
        const f = pconv(ctx, n.args[0], env, o);
        if (f.lit === undefined) throw new Error(fr`nom de champ dynamique non pris en charge`);
        const v = pval(ctx, { kind: 'field', field: f.lit });
        const d = pval(ctx, pconv(ctx, n.args[1], env, o));
        return d.ty === 'null'
          ? v
          : { sql: `ifNull(${v.sql}, ${d.sql})`, ty: v.ty === 'any' ? d.ty : v.ty, int: v.int };
      }
      if (n.name === 'emit') throw new Error(fr`emit() imbriqué dans une expression`);
      throw new Error(fr`fonction « ${n.name}() » non prise en charge`);
    }
    case 'mcall':
      return pmcall(ctx, n, env, o);
    // Table ou liste vide : le type des valeurs se fixe au premier put() ou add()
    case 'new':
      return { sql: n.type === 'map' ? 'map()' : '[]', ty: n.type, of: { ty: null } };
    case 'arrow':
      return { kind: 'arrow', name: n.name, body: n.body };
    case 'un': {
      const e = pval(ctx, pconv(ctx, n.e, env, o));
      if (n.op === '!') return pBool(e.sql === '1' ? '0' : e.sql === '0' ? '1' : `NOT ${pArg(e.sql)}`);
      if (n.op === '-') return { sql: `-${pArg(e.sql)}`, ty: 'num', int: e.int };
      if (n.op === '~') return pInt(`bitNot(${e.sql})`);
      return e;
    }
    case 'cast': {
      const e = pval(ctx, pconv(ctx, n.e, env, o));
      if (n.type === 'char' && e.ty === 'num') {
        const lit = /^\d+$/.test(e.sql) ? String.fromCharCode(+e.sql) : null;
        return lit === null ? pStr(`char(${e.sql})`) : { sql: chStr(lit), ty: 'str', lit };
      }
      const m = {
        int: 'toInt32',
        Integer: 'toInt32',
        long: 'toInt64',
        Long: 'toInt64',
        short: 'toInt16',
        byte: 'toInt8',
        double: 'toFloat64',
        Double: 'toFloat64',
        float: 'toFloat32',
        Float: 'toFloat32',
        String: 'toString',
        boolean: 'toBool'
      }[n.type];
      if (!m) return e;
      if (m === 'toString') return pStr(`${m}(${e.sql})`);
      if (m === 'toBool') return pBool(`${m}(${e.sql})`);
      return /Int/.test(m) ? pInt(`${m}(${e.sql})`) : pFloat(`${m}(${e.sql})`);
    }
    case 'tern': {
      const c = pval(ctx, pconv(ctx, n.c, env, o)),
        a = pval(ctx, pconv(ctx, n.a, env, o)),
        b = pval(ctx, pconv(ctx, n.b, env, o));
      return { sql: `if(${c.sql}, ${a.sql}, ${b.sql})`, ty: a.ty !== 'null' ? a.ty : b.ty, int: bothInt(a, b) };
    }
    case 'elvis': {
      const a = pval(ctx, pconv(ctx, n.a, env, o)),
        b = pval(ctx, pconv(ctx, n.b, env, o));
      return { sql: `ifNull(${a.sql}, ${b.sql})`, ty: a.ty };
    }
    case 'bin':
      return pbin(ctx, n, env, o);
  }
  throw new Error(fr`construction de script non prise en charge`);
}
function pbin(ctx, n, env, o) {
  const L = pconv(ctx, n.l, env, o),
    R = pconv(ctx, n.r, env, o);
  const op = n.op;
  if (L.kind === 'size' && R.sql === '0') {
    if (op === '==' || op === '<=') return pBool(absentSQL(ctx, L.field));
    if (op === '!=' || op === '>') return pBool(presentSQL(ctx, L.field));
  }
  let l = pval(ctx, L),
    r = pval(ctx, R);
  if ((l.untyped || r.untyped) && ctx.asNumber) {
    // Comparé à un nombre ou pris dans un calcul, un attribut sans type est converti en nombre
    const toNum = x => (x.untyped ? { sql: ctx.asNumber(x.sql), ty: 'num' } : x);
    if (
      ['<', '>', '<=', '>=', '-', '*', '/', '%'].includes(op) ||
      (['==', '!=', '===', '!==', '+'].includes(op) && (l.ty === 'num' || r.ty === 'num'))
    ) {
      l = toNum(l);
      r = toNum(r);
    }
  }
  switch (op) {
    case '==':
    case '===':
      if (r.ty === 'null') return pBool(`isNull(${l.sql})`);
      if (l.ty === 'null') return pBool(`isNull(${r.sql})`);
      return pBool(`${pArg(l.sql)} = ${pArg(r.sql)}`);
    case '!=':
    case '!==':
      if (r.ty === 'null') return pBool(`isNotNull(${l.sql})`);
      if (l.ty === 'null') return pBool(`isNotNull(${r.sql})`);
      return pBool(`${pArg(l.sql)} != ${pArg(r.sql)}`);
    case '<':
    case '>':
    case '<=':
    case '>=':
      return pBool(`${pArg(l.sql)} ${op} ${pArg(r.sql)}`);
    case '&&':
      if (l.sql === '1') return r;
      if (r.sql === '1') return l;
      if (l.sql === '0' || r.sql === '0') return pBool('0');
      return pBool(`${paren(l.sql, 'AND')} AND ${paren(r.sql, 'AND')}`);
    case '||':
      if (l.sql === '0') return r;
      if (r.sql === '0') return l;
      if (l.sql === '1' || r.sql === '1') return pBool('1');
      return pBool(`${paren(l.sql, 'OR')} OR ${paren(r.sql, 'OR')}`);
    case '=~':
      return pBool(`match(${l.sql}, ${r.sql})`);
    case '==~':
      return pBool(`match(${l.sql}, ${chStr('^(?:' + (r.lit || '') + ')$')})`);
    case '+':
      if (
        l.ty === 'str' ||
        r.ty === 'str' ||
        l.concat ||
        r.concat ||
        (o.rtType === 'keyword' && !(l.ty === 'num' && r.ty === 'num'))
      )
        return concatOf([l, r]);
      return { sql: `${l.sql} + ${pArg(r.sql)}`, ty: 'num', int: bothInt(l, r) };
    case '-':
    case '*':
    case '%':
      return { sql: `${pArg(l.sql)} ${op} ${pArg(r.sql)}`, ty: 'num', int: bothInt(l, r) };
    case '/': {
      // Entre deux entiers, la division de Painless est entière (7 / 2 = 3) ; celle de ClickHouse ne l’est jamais
      const int = bothInt(l, r);
      if (int === true) return pInt(`intDiv(${l.sql}, ${r.sql})`);
      if (int === undefined)
        ctx.notes.add(
          'warn',
          fr`Division dans un script`,
          fr`Le type des opérandes n’est pas connu. Entre deux entiers, Painless fait une division entière (7 / 2 = 3) alors que ClickHouse renvoie 3.5 : il faudrait intDiv(). Renseignez clickhouse.columns pour que le bon opérateur soit choisi.`
        );
      return pFloat(`${pArg(l.sql)} / ${pArg(r.sql)}`);
    }
    case '&':
      return pInt(`bitAnd(${l.sql}, ${r.sql})`);
    case '|':
      return pInt(`bitOr(${l.sql}, ${r.sql})`);
    case '^':
      return pInt(`bitXor(${l.sql}, ${r.sql})`);
  }
  throw new Error(fr`opérateur « ${op} » non pris en charge`);
}
function pmcall(ctx, n, env, o) {
  const obj = pconv(ctx, n.obj, env, o);
  const A = () => n.args.map(a => pval(ctx, pconv(ctx, a, env, o)));
  const name = n.name;
  const lit = i => {
    const x = pconv(ctx, n.args[i], env, o);
    if (x.lit === undefined) throw new Error(fr`argument littéral attendu pour ${name}()`);
    return x.lit;
  };
  if (obj.kind === 'pat' && name === 'extract') {
    const src = pval(ctx, pconv(ctx, n.args[0], env, o));
    return { kind: 'grok', type: obj.type, pattern: obj.pattern, src: src.sql };
  }
  if (obj.kind === 'doc') {
    if (name === 'containsKey') {
      ctx.notes.add(
        'info',
        fr`doc.containsKey() toujours vrai`,
        fr`En SQL la présence d’une colonne est garantie par le schéma ; les valeurs absentes se testent avec isNull().`
      );
      return pBool('1');
    }
    if (name === 'get') return { kind: 'field', field: lit(0) };
  }
  if (obj.kind === 'params') {
    if (name === 'get') return paramVal(ctx, lit(0), o);
    if (name === 'containsKey') return pBool(o.params && lit(0) in o.params ? '1' : '0');
  }
  if (obj.kind === 'source' && name === 'get') return { kind: 'field', field: lit(0) };
  if (obj.kind === 'field') {
    if (name === 'size') return { kind: 'size', field: obj.field };
    if (name === 'isEmpty') return pBool(absentSQL(ctx, obj.field));
    if (name === 'getValue' || name === 'get') return pval(ctx, obj);
  }
  if (obj.kind === 'unit' && name === 'between') {
    const [a, b] = A();
    const u = JAVA_UNIT[obj.v];
    if (!u) throw new Error(fr`unité ChronoUnit.${obj.v} non prise en charge`);
    // ChronoUnit.between compte les unités entières écoulées, comme age() ; dateDiff() compte les changements de jour, de mois…
    return pInt(`age('${u}', ${a.sql}, ${b.sql}${a.zoned || b.zoned ? '' : tzArg(ctx.cfg)})`);
  }
  if (obj.kind === 'class') {
    const a = A();
    const c = obj.name;
    if (c === 'Math') {
      const m = {
        abs: 'abs',
        floor: 'floor',
        ceil: 'ceil',
        round: 'round',
        sqrt: 'sqrt',
        pow: 'pow',
        max: 'greatest',
        min: 'least',
        log: 'log',
        log10: 'log10',
        exp: 'exp',
        signum: 'sign'
      }[name];
      if (m) {
        const call = `${m}(${a.map(x => x.sql).join(', ')})`;
        // Types de retour de Java : abs, max et min gardent celui des arguments, round renvoie un long, le reste un double
        if (name === 'abs') return { sql: call, ty: 'num', int: a[0].int };
        if (name === 'max' || name === 'min') return { sql: call, ty: 'num', int: bothInt(a[0], a[1]) };
        return name === 'round' ? pInt(`toInt64(${call})`) : pFloat(call);
      }
    }
    if ((c === 'Integer' || c === 'Long') && ['parseInt', 'parseLong', 'valueOf'].includes(name))
      return a[0].ty === 'num' ? a[0] : pInt(`toInt64OrNull(${a[0].sql})`);
    if ((c === 'Double' || c === 'Float') && ['parseDouble', 'parseFloat', 'valueOf'].includes(name))
      return pFloat(a[0].ty === 'num' ? a[0].sql : `toFloat64OrNull(${a[0].sql})`);
    if (c === 'Boolean' && name === 'parseBoolean') return pBool(`lower(${a[0].sql}) = 'true'`);
    if (['String', 'Integer', 'Long', 'Double'].includes(c) && ['valueOf', 'toString'].includes(name))
      return pStr(asStrSQL(a[0]));
    if (c === 'String' && name === 'join') {
      // Champ rangé en colonne simple : une seule valeur, rien à joindre
      const list = pconv(ctx, n.args[1], env, o);
      if (list.kind === 'field' && !isArrayField(ctx, list.field)) return pStr(asStrSQL(a[1]));
      return pStr(`arrayStringConcat(${a[1].sql}, ${a[0].sql})`);
    }
    if (c === 'ZoneId' && name === 'of') return { kind: 'zone', v: lit(0) };
    if (c === 'DateTimeFormatter' && name === 'ofPattern') return { kind: 'fmt', v: lit(0) };
    if (c === 'Instant' && name === 'ofEpochMilli')
      return { sql: `fromUnixTimestamp64Milli(toInt64(${a[0].sql}))`, ty: 'date' };
    if (c === 'Instant' && name === 'ofEpochSecond') return { sql: `toDateTime(${a[0].sql})`, ty: 'date' };
    if (c === 'Character' && a[0]) {
      const cls = { isDigit: '\\p{Nd}', isLetter: '\\p{L}', isLetterOrDigit: '[\\p{L}\\p{Nd}]', isWhitespace: '\\s' }[
        name
      ];
      if (cls) return pBool(`match(${a[0].sql}, ${chStr(`^${cls}$`)})`);
    }
    if (c === 'Objects' && name === 'equals') return pBool(`${pArg(a[0].sql)} = ${pArg(a[1].sql)}`);
    if (c === 'Objects' && name === 'isNull') return pBool(`isNull(${a[0].sql})`);
    if (c === 'Objects' && name === 'nonNull') return pBool(`isNotNull(${a[0].sql})`);
    throw new Error(fr`${c}.${name}() non pris en charge`);
  }
  if (obj.kind === 'dow' || obj.kind === 'mon') {
    const unit = obj.kind === 'dow' ? 'weekday' : 'month';
    if (name === 'getValue')
      return pInt(
        obj.kind === 'dow'
          ? `toDayOfWeek(${obj.sql}${obj.zone ? `, 0${obj.zone}` : ''})`
          : `toMonth(${obj.sql}${obj.zone})`
      );
    if (name === 'getDisplayName') {
      const st = n.args[0] ? pconv(ctx, n.args[0], env, o) : null;
      const full = `dateName('${unit}', ${obj.sql}${obj.zone})`;
      return pStr(st && st.v && /SHORT|NARROW/.test(st.v) ? `substring(${full}, 1, 3)` : full);
    }
    if (name === 'toString' || name === 'name') return pval(ctx, obj);
    if (name === 'equals') {
      const a = A();
      return pBool(`${pval(ctx, obj).sql} = ${a[0].sql}`);
    }
  }
  if (obj.kind === 'matcher') {
    // Un motif Java : le point ne prend pas la fin de ligne, sauf (?s)
    if (name === 'matches') return pBool(`match(${obj.src}, ${chStr(`^(?:${obj.re})$`)})`);
    if (name === 'find') return pBool(`match(${obj.src}, ${chStr(obj.re)})`);
    if (name === 'group') {
      const g = n.args.length ? pconv(ctx, n.args[0], env, o).sql : '0';
      if (!/^\d+$/.test(g)) throw new Error(fr`argument littéral attendu pour ${name}()`);
      return pStr(`extractGroups(${obj.src}, ${chStr(`(${obj.re})`)})[${+g + 1}]`);
    }
  }
  const v = pval(ctx, obj);
  const s = v.sql;
  const a = () => A();
  if (v.ty === 're' && name === 'matcher') return { kind: 'matcher', re: `(?-s)${v.lit}`, src: a()[0].sql };
  if (v.ty === 'map') {
    if (name === 'containsKey') return pBool(`mapContains(${s}, ${a()[0].sql})`);
    if (name === 'get') {
      const k = a()[0].sql;
      return {
        sql: `if(mapContains(${s}, ${k}), ${s}[${k}], NULL)`,
        ty: (v.of && v.of.ty) || 'any',
        int: v.of && v.of.int
      };
    }
    if (name === 'isEmpty') return pBool(`empty(${s})`);
  }
  const intervalOp = (sign, unit) => {
    const x = a()[0];
    return { sql: `${s} ${sign} INTERVAL ${x.sql} ${unit}`, ty: 'date', zoned: v.zoned };
  };
  // Les composantes d’une date se lisent en UTC, comme dans Painless, sauf si le script a déjà choisi un fuseau (withZoneSameInstant)
  const zone = v.zoned ? '' : tzArg(ctx.cfg);
  switch (name) {
    case 'getHour':
      return pInt(`toHour(${s}${zone})`);
    case 'getMinute':
      return pInt(`toMinute(${s}${zone})`);
    case 'getSecond':
      return pInt(`toSecond(${s})`);
    case 'getDayOfMonth':
      return pInt(`toDayOfMonth(${s}${zone})`);
    case 'getDayOfYear':
      return pInt(`toDayOfYear(${s}${zone})`);
    case 'getMonthValue':
      return pInt(`toMonth(${s}${zone})`);
    case 'getYear':
      return pInt(`toYear(${s}${zone})`);
    case 'getDayOfWeek':
    case 'getDayOfWeekEnum':
      return { kind: 'dow', sql: s, zone };
    case 'getMonth':
      return { kind: 'mon', sql: s, zone };
    case 'toInstant':
    case 'toLocalDateTime':
      return { sql: s, ty: 'date', zoned: v.zoned };
    case 'toLocalDate':
      return { sql: `toDate(${s}${zone})`, ty: 'date', zoned: v.zoned };
    case 'toEpochMilli':
    case 'getMillis':
      return pInt(`toUnixTimestamp64Milli(toDateTime64(${s}, 3))`);
    case 'toEpochSecond':
    case 'getEpochSecond':
      return pInt(`toUnixTimestamp(${s})`);
    case 'withZoneSameInstant':
    case 'atZone': {
      const z = pconv(ctx, n.args[0], env, o);
      if (z.kind !== 'zone') throw new Error(fr`fuseau attendu (ZoneId.of)`);
      return { sql: `toTimeZone(${s}, ${chStr(z.v)})`, ty: 'date', zoned: true };
    }
    case 'format': {
      const f = pconv(ctx, n.args[0], env, o);
      if (f.kind !== 'fmt') throw new Error(fr`format attendu (DateTimeFormatter.ofPattern)`);
      return pStr(`formatDateTimeInJodaSyntax(${s}, ${chStr(f.v)}${zone})`);
    }
    case 'plusSeconds':
      return intervalOp('+', 'SECOND');
    case 'plusMinutes':
      return intervalOp('+', 'MINUTE');
    case 'plusHours':
      return intervalOp('+', 'HOUR');
    case 'plusDays':
      return intervalOp('+', 'DAY');
    case 'plusWeeks':
      return intervalOp('+', 'WEEK');
    case 'plusMonths':
      return intervalOp('+', 'MONTH');
    case 'plusYears':
      return intervalOp('+', 'YEAR');
    case 'minusSeconds':
      return intervalOp('-', 'SECOND');
    case 'minusMinutes':
      return intervalOp('-', 'MINUTE');
    case 'minusHours':
      return intervalOp('-', 'HOUR');
    case 'minusDays':
      return intervalOp('-', 'DAY');
    case 'minusWeeks':
      return intervalOp('-', 'WEEK');
    case 'minusMonths':
      return intervalOp('-', 'MONTH');
    case 'minusYears':
      return intervalOp('-', 'YEAR');
    case 'isAfter':
      return pBool(`${s} > ${a()[0].sql}`);
    case 'isBefore':
      return pBool(`${s} < ${a()[0].sql}`);
    case 'isEqual':
      return pBool(`${s} = ${a()[0].sql}`);
    case 'truncatedTo': {
      const u = pconv(ctx, n.args[0], env, o);
      const f = {
        SECONDS: 'toStartOfSecond',
        MINUTES: 'toStartOfMinute',
        HOURS: 'toStartOfHour',
        DAYS: 'toStartOfDay'
      }[u.v];
      if (!f) throw new Error(fr`unité de troncature non prise en charge`);
      return { sql: `${f}(${s}${f === 'toStartOfSecond' ? '' : zone})`, ty: 'date', zoned: v.zoned };
    }
    // Java replie la casse de toutes les lettres : lowerUTF8() et upperUTF8(), là où lower() et upper() ne connaissent que l’ASCII
    case 'toLowerCase':
      return pStr(`lowerUTF8(${s})`);
    case 'toUpperCase':
      return pStr(`upperUTF8(${s})`);
    case 'trim':
    case 'strip':
      return pStr(`trimBoth(${s})`);
    case 'length':
      return pInt(`lengthUTF8(${s})`);
    case 'size':
      return pInt(`length(${s})`);
    case 'isEmpty':
      return pBool(`empty(${s})`);
    case 'substring': {
      const x = a();
      const b = x[0],
        e = x[1];
      const start = /^\d+$/.test(b.sql) ? String(+b.sql + 1) : `${pArg(b.sql)} + 1`;
      if (!e) return pStr(`substringUTF8(${s}, ${start})`);
      const len =
        /^\d+$/.test(b.sql) && /^\d+$/.test(e.sql) ? String(+e.sql - +b.sql) : `${pArg(e.sql)} - ${pArg(b.sql)}`;
      return pStr(`substringUTF8(${s}, ${start}, ${len})`);
    }
    case 'indexOf':
      return pInt(`(positionUTF8(${s}, ${a()[0].sql}) - 1)`);
    // Dernière position : la première dans le texte renversé
    case 'lastIndexOf': {
      const x = a()[0];
      const len = x.lit !== undefined ? String([...x.lit].length) : `lengthUTF8(${x.sql})`;
      const rev = x.lit !== undefined ? chStr([...x.lit].reverse().join('')) : `reverseUTF8(${x.sql})`;
      return pInt(
        `if(position(${s}, ${x.sql}) = 0, -1, toInt64(lengthUTF8(${s})) - ${len} - positionUTF8(reverseUTF8(${s}), ${rev}) + 1)`
      );
    }
    case 'encodeBase64':
      return pStr(`base64Encode(${s})`);
    case 'decodeBase64':
      return pStr(`base64Decode(${s})`);
    case 'contains': {
      const x = a()[0];
      return pBool(v.ty === 'arr' ? `has(${s}, ${x.sql})` : `positionUTF8(${s}, ${x.sql}) > 0`);
    }
    case 'startsWith':
      return pBool(`startsWith(${s}, ${a()[0].sql})`);
    case 'endsWith':
      return pBool(`endsWith(${s}, ${a()[0].sql})`);
    case 'equals':
      return pBool(`${pArg(s)} = ${pArg(a()[0].sql)}`);
    case 'equalsIgnoreCase':
      return pBool(`lowerUTF8(${s}) = lowerUTF8(${a()[0].sql})`);
    case 'replace': {
      const x = a();
      return pStr(`replaceAll(${s}, ${x[0].sql}, ${x[1].sql})`);
    }
    case 'replaceAll':
    case 'replaceFirst': {
      const re = lit(0);
      // replaceAll(/motif/, m -> "texte") : une fonction qui rend toujours le même texte
      const fn = pconv(ctx, n.args[1], env, o);
      if (fn.kind === 'arrow') {
        const to = pconv(ctx, fn.body, env, o);
        if (to.lit === undefined) throw new Error(fr`argument littéral attendu pour ${name}()`);
        return pStr(`replaceRegexpAll(${s}, ${chStr(`(?-s)${re}`)}, ${chStr(to.lit.replace(/\\/g, '\\\\'))})`);
      }
      const rep = lit(1).replace(/\$(\d)/g, '\\$1');
      return pStr(
        `${name === 'replaceAll' ? 'replaceRegexpAll' : 'replaceRegexpOne'}(${s}, ${chStr(re)}, ${chStr(rep)})`
      );
    }
    case 'matches':
      return pBool(`match(${s}, ${chStr('^(?:' + lit(0) + ')$')})`);
    case 'split':
    case 'splitOnToken':
      return { sql: `splitByString(${a()[0].sql}, ${s})`, ty: 'arr' };
    case 'charAt': {
      const x = a()[0];
      return pStr(`substringUTF8(${s}, ${/^\d+$/.test(x.sql) ? +x.sql + 1 : pArg(x.sql) + ' + 1'}, 1)`);
    }
    case 'toString':
      return pStr(asStrSQL(v));
    case 'get': {
      const x = a()[0];
      return { sql: `arrayElement(${s}, ${/^\d+$/.test(x.sql) ? +x.sql + 1 : pArg(x.sql) + ' + 1'})`, ty: 'any' };
    }
    case 'getValue':
      return v;
    // String.hashCode() de Java, calculé sur les unités UTF-16 du texte
    case 'hashCode':
      if (v.ty === 'num' || v.ty === 'date') break;
      return pInt(`javaHashUTF16LE(convertCharset(${s}, 'UTF-8', 'UTF-16LE'))`);
  }
  throw new Error(fr`méthode « .${name}() » non prise en charge`);
}
const P_NONE = { k: 'none' };
/*
 * Chaque « if » sans else recopie la suite du script dans ses deux branches : n conditions successives
 * donnent 2^n chemins, donc un SQL illisible puis un temps de traduction déraisonnable.
 * Au-delà de ce plafond, le script est déclaré « à reprendre ».
 */
const PAINLESS_MAX_STEPS = 500;
function hasEmit(stmts) {
  return JSON.stringify(stmts).includes('"name":"emit"');
}
function pexec(ctx, stmts, env, o) {
  o.steps = (o.steps || 0) + 1;
  if (o.steps > PAINLESS_MAX_STEPS)
    throw new Error(fr`script trop ramifié (conditions successives) pour une expression SQL lisible`);
  for (let i = 0; i < stmts.length; i++) {
    const s = stmts[i];
    const rest = stmts.slice(i + 1);
    if (s.k === 'nop') continue;
    if (s.k === 'block') return pexec(ctx, s.body.concat(rest), env, o);
    if (s.k === 'let') {
      const v = s.v ? pconv(ctx, s.v, env, o) : { sql: 'NULL', ty: 'null' };
      // Dans une boucle, une valeur calculée porte un nom : elle sert souvent plusieurs fois
      if (o.fresh && v.sql && v.sql.length > 24 && v.lit === undefined && !v.kind && countId(rest, s.name) > 1) {
        const ref = o.fresh(s.name);
        const body = pexec(
          ctx,
          rest,
          Object.assign({}, env, { [s.name]: Object.assign({}, v, { sql: ref, concat: null }) }),
          o
        );
        return body.k === 'none' ? body : { k: 'with', name: ref, sql: v.sql, body };
      }
      env = Object.assign({}, env, { [s.name]: v });
      continue;
    }
    if (s.k === 'each' || s.k === 'while') return ploop(ctx, s, rest, env, o);
    if (s.k === 'continue' || s.k === 'break') {
      if (!o.loop) throw new Error(fr`instruction « ${s.k} » non prise en charge`);
      return { k: 'state', out: s.k === 'break' ? 1 : 0, env };
    }
    if (s.k === 'if') {
      const c = pval(ctx, pconv(ctx, s.c, env, o));
      if (c.sql === '0' || c.sql === '1') {
        const only = c.sql === '1' ? s.th : s.el;
        return pexec(ctx, (only ? [only] : []).concat(rest), env, o);
      }
      const t = pexec(ctx, [s.th].concat(rest), env, o);
      const e = pexec(ctx, (s.el ? [s.el] : []).concat(rest), env, o);
      if (t.k === 'none' && e.k === 'none') return P_NONE;
      return { k: 'if', c: c.sql, t, e };
    }
    if (s.k === 'ret') return s.v ? { k: 'val', v: pval(ctx, pconv(ctx, s.v, env, o)) } : o.loop ? P_STOP : P_NONE;
    if (s.k === 'expr') {
      const e = s.e;
      if (e.k === 'mcall' && P_MUTATORS.has(e.name) && e.obj.k === 'id' && isObj(env[e.obj.v]) && env[e.obj.v].of) {
        env = Object.assign({}, env, { [e.obj.v]: pmutate(ctx, e, env, o) });
        continue;
      }
      if (e.k === 'call' && e.name === 'emit') {
        // geo_point : emit(latitude, longitude) → la paire (longitude, latitude) d’une colonne Point
        if (o.rtType === 'geo_point' && e.args.length === 2) {
          const [lat, lon] = e.args.map(x => `ifNull(toFloat64(${pval(ctx, pconv(ctx, x, env, o)).sql}), 0)`);
          return { k: 'val', v: { sql: `(${lon}, ${lat})`, ty: 'point' } };
        }
        if (e.args.length !== 1) throw new Error(fr`emit() à plusieurs arguments (champ composite) non pris en charge`);
        if (hasEmit(rest))
          ctx.notes.add(
            'warn',
            fr`Plusieurs emit()`,
            fr`Un champ runtime qui émet plusieurs valeurs devient un tableau dans Elasticsearch ; seule la première est gardée ici.`
          );
        return { k: 'val', v: pval(ctx, pconv(ctx, e.args[0], env, o)) };
      }
      if (o.mode === 'expr' && !rest.some(x => x.k !== 'nop')) return { k: 'val', v: pval(ctx, pconv(ctx, e, env, o)) };
    }
  }
  return o.loop ? { k: 'state', out: 0, env } : P_NONE;
}
const P_STOP = { k: 'stop' };
// Décale les lignes d’une expression, sans toucher à celles qu’une chaîne contient
const pindent = t => `    ${t.replace(/'(?:[^'\\]|\\.)*'|\n/g, m => (m === '\n' ? '\n    ' : m))}`;
// Appel écrit sur une ligne, ou un argument par ligne quand il est long
const pcall = (name, args) => {
  const one = `${name}(${args.join(', ')})`;
  return one.length <= 100 && !one.includes('\n') ? one : `${name}(\n${args.map(pindent).join(',\n')}\n)`;
};
// Une valeur nommée : ClickHouse n’a pas de variable locale, une liste d’un élément en tient lieu
const pwith = (r, body) => `${pcall('arrayMap', [`${r.name} -> ${body}`, `[${r.sql}]`])}[1]`;
// Nombre de fois où la suite du script cite une variable
function countId(n, name) {
  if (Array.isArray(n)) return n.reduce((k, x) => k + countId(x, name), 0);
  if (!isObj(n)) return 0;
  if (n.k === 'id' && n.v === name) return 1;
  return Object.values(n).reduce((k, x) => k + (x && typeof x === 'object' ? countId(x, name) : 0), 0);
}
// put() et add() : la table ou la liste d’après, dont les valeurs ont le type de la première rangée
function pmutate(ctx, e, env, o) {
  const at = env[e.obj.v];
  const args = e.args.map(x => pval(ctx, pconv(ctx, x, env, o)));
  const v = args[args.length - 1];
  if (!at.of.ty && v && v.ty !== 'null') Object.assign(at.of, { ty: v.ty, int: v.int });
  const next = sql => Object.assign({}, at, { sql });
  if (at.ty === 'map' && e.name === 'put')
    return next(
      `mapUpdate(${at.sql}, CAST(map(${args[0].sql}, ${v.sql}), ${chStr(P_CH(at) || 'Map(String, String)')}))`
    );
  if (at.ty === 'arr' && e.name === 'add' && args.length === 1) return next(`arrayPushBack(${at.sql}, ${v.sql})`);
  throw new Error(fr`méthode « .${e.name}() » non prise en charge`);
}
/*
 * Une boucle devient arrayFold() : l’état est un tuple des variables que le corps modifie, suivi de la sortie demandée
 * (0 continuer, 1 break, 2 return ou emit) et de la valeur émise. Le corps est compilé deux fois : la première fixe le
 * type des variables, la seconde écrit le SQL.
 */
const P_CH = v => {
  if (v.ty === 'str' || v.ty === 're') return 'Nullable(String)';
  if (v.ty === 'bool') return 'Nullable(Bool)';
  if (v.ty === 'num') return v.int === true ? 'Nullable(Int64)' : 'Nullable(Float64)';
  if (v.ty === 'map') return `Map(String, ${P_CH(v.of && v.of.ty ? v.of : { ty: 'str' })})`;
  if (v.ty === 'arr') return `Array(${P_CH(v.of && v.of.ty ? v.of : { ty: 'str' })})`;
  if (v.ty === 'date') return "Nullable(DateTime64(3, 'UTC'))";
  return null;
};
// Tours d’un « while » : il s’arrête quand un compteur qui avance d’un en un atteint une borne que la condition nomme
function pturns(ctx, s, env, o) {
  const conds = [];
  const flat = n => (n.k === 'bin' && n.op === '&&' ? [n.l, n.r].forEach(flat) : conds.push(n));
  flat(s.c);
  const moved = passigned([s.body, s.up || null], new Set());
  const steps = JSON.stringify([s.body, s.up || null]);
  for (const c of conds) {
    if (c.k !== 'bin' || !/^[<>]=?$/.test(c.op)) continue;
    const up = c.op[0] === '<';
    for (const [i, end, rise] of [
      [c.l, c.r, up],
      [c.r, c.l, !up]
    ]) {
      const inc = `{"k":"let","name":${JSON.stringify(i.v)},"v":{"k":"bin","op":"${rise ? '+' : '-'}","l":{"k":"id","v":${JSON.stringify(i.v)}}`;
      if (i.k !== 'id' || !moved.has(i.v) || !steps.includes(inc) || [...moved].some(m => countId(end, m))) continue;
      const a = pval(ctx, pconv(ctx, i, env, o)).sql;
      const b = pval(ctx, pconv(ctx, end, env, o)).sql;
      return `range(toUInt32(greatest(0, ifNull(${rise ? `${pArg(b)} - ${pArg(a)}` : `${pArg(a)} - ${pArg(b)}`}, 0) + 1)))`;
    }
  }
  throw new Error(fr`boucle « while » sans borne lisible (un compteur comparé à une limite)`);
}
function ploop(ctx, s, rest, env, o) {
  const vars = [...passigned([s.body, s.up || null], new Set())].filter(v => Object.hasOwn(env, v));
  for (const v of vars) if (env[v].kind) throw new Error(fr`variable « ${v} » modifiée dans une boucle`);
  const turns = s.k === 'each' ? pval(ctx, pconv(ctx, s.list, env, o)) : { sql: pturns(ctx, s, env, o), ty: 'arr' };
  if (turns.ty !== 'arr') throw new Error(fr`boucle sur autre chose qu’une liste`);
  const state = o.fresh('etat');
  const item = o.fresh(s.k === 'each' ? s.name : 'tour');
  const [OUT, VAL] = [vars.length + 1, vars.length + 2];
  const types = new Map(vars.map(v => [v, Object.assign({}, env[v])]));
  let value = null;
  const inner = Object.assign({}, o, { loop: true });
  const compile = () => {
    const at = Object.assign({}, env);
    vars.forEach((v, i) => {
      at[v] = Object.assign({}, types.get(v), { sql: `${state}.${i + 1}`, concat: null, lit: undefined });
    });
    if (s.k === 'each') at[s.name] = { sql: item, ty: turns.of && turns.of.ty ? turns.of.ty : 'str' };
    const body =
      s.k === 'each'
        ? [s.body]
        : [{ k: 'if', c: s.c, th: { k: 'block', body: [s.body].concat(s.up || []) }, el: { k: 'break' } }];
    const tree = pexec(ctx, body, at, inner);
    o.steps = inner.steps;
    const leaf = r => {
      if (r.k === 'if') {
        leaf(r.t);
        leaf(r.e);
      } else if (r.k === 'with') leaf(r.body);
      else if (r.k === 'state')
        for (const v of vars) {
          const t = types.get(v);
          const x = r.env[v];
          if ((t.ty === 'null' || t.ty === 'any') && x.ty !== 'null') types.set(v, Object.assign({}, x));
          else if (t.ty === 'num' && t.int === true && x.int !== true)
            types.set(v, Object.assign({}, t, { int: false }));
        }
      else if (r.k === 'val' && r.v.ty !== 'null') value = value || r.v;
    };
    leaf(tree);
    return tree;
  };
  const before = new Set(o.names);
  compile();
  // Second passage : les mêmes noms
  o.names.clear();
  for (const x of before) o.names.add(x);
  const tree = compile();
  const kinds = vars.map(v => {
    const t = P_CH(types.get(v));
    if (!t) throw new Error(fr`variable « ${v} » modifiée dans une boucle`);
    return t;
  });
  const out = value && P_CH(value);
  if (value && !out) throw new Error(fr`valeur émise d’un type non pris en charge dans une boucle`);
  const type = chStr(`Tuple(${kinds.concat('UInt8', out || 'UInt8').join(', ')})`);
  const none = out ? 'NULL' : '0';
  const tuple = (list, code, val) => `(${list.concat(String(code), val).join(', ')})`;
  const kept = vars.map((_, i) => `${state}.${i + 1}`);
  const render = r => {
    if (r.k === 'if') return pcall('if', [r.c, render(r.t), render(r.e)]);
    if (r.k === 'with') return pwith(r, render(r.body));
    if (r.k === 'val') return tuple(kept, 2, r.v.sql);
    if (r.k === 'state')
      return tuple(
        vars.map(v => pval(ctx, r.env[v]).sql),
        r.out,
        none
      );
    return tuple(kept, 2, none);
  };
  const start = tuple(
    vars.map(v => pval(ctx, env[v]).sql),
    0,
    none
  );
  const step = pcall('CAST', [pcall('if', [`${state}.${OUT} != 0`, state, render(tree)]), type]);
  const sql = pcall('arrayFold', [`(${state}, ${item}) -> ${step}`, turns.sql, `CAST(${start}, ${type})`]);
  const ref = o.fresh('fin');
  const after = Object.assign({}, env);
  vars.forEach((v, i) => {
    after[v] = Object.assign({}, types.get(v), { sql: `${ref}.${i + 1}`, concat: null, lit: undefined });
  });
  const next = pexec(ctx, rest, after, o);
  const done = value
    ? { k: 'val', v: Object.assign({}, value, { sql: `${ref}.${VAL}`, concat: null, lit: undefined }) }
    : null;
  // Un « return » sans valeur dans la boucle arrête tout le script
  const stop = o.loop ? P_STOP : P_NONE;
  const body = { k: 'if', c: `${ref}.${OUT} = 2`, t: done || stop, e: next };
  return { k: 'with', name: ref, sql, body: hasStop(tree) ? body : next };
}
const hasStop = r =>
  r.k === 'val' ||
  r.k === 'stop' ||
  (r.k === 'if' && (hasStop(r.t) || hasStop(r.e))) ||
  (r.k === 'with' && hasStop(r.body));
function prender(r, none = 'NULL') {
  if (r.k === 'none') return none;
  if (r.k === 'val') return r.v.sql;
  if (r.k === 'with') return pwith(r, prender(r.body, none));
  const parts = [];
  let cur = r;
  while (cur.k === 'if') {
    parts.push(cur.c, prender(cur.t, none));
    cur = cur.e;
  }
  const els = prender(cur, none);
  return parts.length === 2 ? `if(${parts[0]}, ${parts[1]}, ${els})` : `multiIf(${parts.join(', ')}, ${els})`;
}
function prType(r) {
  if (r.k === 'val') return r.v.ty;
  if (r.k === 'with') return prType(r.body);
  if (r.k === 'if') {
    const a = prType(r.t);
    return a && a !== 'null' ? a : prType(r.e);
  }
  return null;
}
export function painlessToSQL(ctx, src, o) {
  o = o || {};
  const prog = pparse(String(src));
  // Noms donnés aux valeurs d’un script à boucles, une fois chacun
  if (/"k":"(each|while)"/.test(JSON.stringify(prog))) {
    const names = (o.names = new Set());
    o.fresh = base => {
      const name = String(base).replace(/\W/g, '_');
      let n = name;
      for (let i = 2; names.has(n); i++) n = `${name}_${i}`;
      names.add(n);
      return n;
    };
  }
  const r = pexec(ctx, prog, {}, o);
  // tree : l’arbre de décision du script (conditions et valeurs émises), dont un filtre peut remonter les branches
  const sql = prender(r, o.rtType === 'geo_point' ? '(0., 0.)' : 'NULL');
  // Une boucle ne se découpe pas en branches : le script entier est une seule valeur
  const tree = o.fresh ? { k: 'val', v: { sql, ty: prType(r) } } : r;
  return { sql, ty: prType(r), tree };
}

/* ---------- Ordre des adresses et des versions ---------- */
/*
 * Un champ version se range comme SemVer : 1.10.0 après 1.9.0, 1.0.0-beta avant 1.0.0, et ce qui n’est pas une version à la
 * fin. Le rang est un texte dont l’ordre alphabétique est celui-là. versionKey le calcule ici pour une valeur connue.
 */
export const versionRank = v =>
  `if(match(${v}, '^\\\\d+(\\\\.\\\\d+)*([-+].*)?$'), concat(arrayStringConcat(arrayMap(n -> leftPad(n, 10, '0'), splitByChar('.', extract(${v}, '^[\\\\d.]+'))), '.'), if(position(${v}, '-') > 0, concat('!', extract(${v}, '-(.*)$')), '"')), concat('~', ${v}))`;
export function versionKey(v) {
  const s = String(v);
  if (!/^\d+(\.\d+)*([-+].*)?$/.test(s)) return `~${s}`;
  const dash = s.indexOf('-');
  const nums = /^[\d.]+/.exec(s)[0].split('.');
  return `${nums.map(n => n.padStart(10, '0').slice(0, 10)).join('.')}${dash > 0 ? `!${/-(.*)$/.exec(s)[1]}` : '"'}`;
}
/* ---------- Lucene (query_string) ---------- */
function luceneTokens(qs) {
  const toks = [];
  let i = 0;
  while (i < qs.length) {
    const c = qs[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === '(' || c === ')') {
      toks.push({ t: c });
      i++;
      continue;
    }
    if (qs.startsWith('&&', i)) {
      toks.push({ t: 'AND' });
      i += 2;
      continue;
    }
    if (qs.startsWith('||', i)) {
      toks.push({ t: 'OR' });
      i += 2;
      continue;
    }
    if ((c === '+' || c === '-' || c === '!') && qs[i + 1] && !/\s/.test(qs[i + 1])) {
      toks.push({ t: c === '+' ? 'PLUS' : 'NOT' });
      i++;
      continue;
    }
    if (c === '"') {
      let j = i + 1,
        v = '';
      while (j < qs.length && qs[j] !== '"') {
        if (qs[j] === '\\') {
          v += qs[j + 1] || '';
          j += 2;
        } else v += qs[j++];
      }
      if (j >= qs.length) throw new Error(fr`guillemet non fermé`);
      // "a b"~N : proximité (slop)
      i = j + 1;
      let slop = '';
      if (qs[i] === '~') {
        i++;
        while (/\d/.test(qs[i] || '')) slop += qs[i++];
      }
      toks.push(slop ? { t: 'phrase', v, slop: +slop } : { t: 'phrase', v });
      continue;
    }
    if (c === '[' || c === '{') {
      let j = i + 1;
      while (j < qs.length && qs[j] !== ']' && qs[j] !== '}') j++;
      if (j >= qs.length) throw new Error(fr`intervalle non fermé`);
      toks.push({ t: 'range', v: qs.slice(i + 1, j), lo: c === '[', hi: qs[j] === ']' });
      i = j + 1;
      continue;
    }
    if (c === '/') {
      let j = i + 1,
        v = '';
      while (j < qs.length && qs[j] !== '/') {
        if (qs[j] === '\\' && qs[j + 1] === '/') {
          v += '/';
          j += 2;
        } else v += qs[j++];
      }
      if (j >= qs.length) throw new Error(fr`expression régulière non fermée`);
      toks.push({ t: 'regex', v });
      i = j + 1;
      continue;
    }
    let s = '';
    // Motif du mot : un joker échappé (\\*) y reste échappé, il ne désigne que lui-même
    let pat = '';
    let wild = false;
    while (i < qs.length && !/[\s()]/.test(qs[i])) {
      if (qs[i] === '\\' && i + 1 < qs.length) {
        s += qs[i + 1];
        pat += /[*?\\]/.test(qs[i + 1]) ? `\\${qs[i + 1]}` : qs[i + 1];
        i += 2;
        continue;
      }
      if (qs[i] === ':') break;
      if (/[*?]/.test(qs[i])) wild = true;
      pat += qs[i];
      s += qs[i++];
    }
    if (qs[i] === ':') {
      toks.push({ t: 'field', v: s });
      i++;
      continue;
    }
    if (s === 'AND' || s === 'OR' || s === 'NOT') toks.push({ t: s });
    else if (s) toks.push(wild ? { t: 'term', v: s, wild, pat } : { t: 'term', v: s });
  }
  return toks;
}
const LUCENE_MAX_DEPTH = 64;
/*
 * L’analyseur « classique » de Lucene, celui de query_string, n’a pas de priorité entre AND et OR : chaque terme d’un même
 * niveau est obligatoire, facultatif ou exclu. AND rend obligatoires ses deux voisins, « + » le terme qui suit, NOT et « - »
 * l’excluent. Dès qu’un terme est obligatoire, les facultatifs ne jouent plus que sur le score :
 *   a OR b AND c   →  b et c          a +b   →  b          a b -c   →  (a ou b) sans c
 * Des mots qui se suivent sans opérateur forment un seul texte : « équipe » vaut « Support Engineer » pour
 * équipe:(Support Engineer) sur un mot-clé, et l’un ou l’autre mot sur un texte (voir luceneLeaf).
 */
export function luceneParse(qs, defaultOp) {
  const toks = luceneTokens(qs);
  let p = 0;
  const peek = () => toks[p];
  const next = () => toks[p++];
  const and = String(defaultOp || 'OR').toUpperCase() === 'AND';
  const incomplete = () => new Error(fr`requête query_string incomplète`);
  function assign(node, f) {
    if (node.op === 'leaf') {
      if (!node.field) node.field = f;
    } else node.a.forEach(x => assign(x, f));
  }
  let depth = 0;
  function nested(fn) {
    if (++depth > LUCENE_MAX_DEPTH) throw new Error(fr`requête imbriquée sur plus de ${LUCENE_MAX_DEPTH} niveaux`);
    try {
      return fn();
    } finally {
      depth--;
    }
  }
  // Mot simple : ni joker, ni « ~ », ni « ^ »
  const word = t => !!t && t.t === 'term' && !t.wild && !/[~^][\d.]*$/.test(t.v);
  // Suite de mots : un mot qu’un AND ou un OR suit n’en fait pas partie
  function words() {
    if (!word(peek()) || !word(toks[p + 1])) return null;
    const list = [next()];
    while (word(peek()) && !(toks[p + 1] && (toks[p + 1].t === 'AND' || toks[p + 1].t === 'OR'))) list.push(next());
    if (list.length < 2) {
      p--;
      return null;
    }
    return { op: 'leaf', field: null, tok: { t: 'words', v: list.map(x => x.v).join(' '), list, and } };
  }
  // Les suites d’opérateurs donnent un nœud à n opérandes, pas un arbre aussi profond que la liste :
  // une liste de milliers de « OR » ne doit pas épuiser la pile. Seules les parenthèses imbriquent.
  function level() {
    const clauses = [];
    while (peek() && peek().t !== ')') {
      const run = words();
      if (run) {
        clauses.push({ q: run, must: and });
        continue;
      }
      let conj = null;
      if (clauses.length && (peek().t === 'AND' || peek().t === 'OR')) conj = next().t;
      let mod = null;
      if (peek() && (peek().t === 'NOT' || peek().t === 'PLUS')) mod = next().t;
      const last = clauses[clauses.length - 1];
      if (conj === 'AND' && !last.not) last.must = true;
      if (conj === 'OR' && and && !last.not) last.must = false;
      const q = primary();
      const not = mod === 'NOT';
      clauses.push({ q, not, must: !not && (and ? conj !== 'OR' : mod === 'PLUS' || conj === 'AND') });
    }
    if (!clauses.length) throw incomplete();
    const nary = (op, items) => (items.length === 1 ? items[0] : { op, a: items });
    const no = c => ({ op: 'not', a: [c.q] });
    if (clauses.some(c => c.must))
      return nary(
        'and',
        clauses.filter(c => c.must || c.not).map(c => (c.not ? no(c) : c.q))
      );
    const some = clauses.filter(c => !c.not).map(c => c.q);
    const none = clauses.filter(c => c.not).map(no);
    return nary('and', some.length ? [nary('or', some)].concat(none) : none);
  }
  // Elasticsearch refuse une requête mal formée (HTTP 400) : l’analyse doit échouer de la même façon
  function close() {
    if (!peek() || peek().t !== ')') throw new Error(fr`parenthèse non fermée`);
    next();
  }
  function primary() {
    const t = next();
    if (!t) throw incomplete();
    if (t.t === '(') {
      const e = nested(level);
      close();
      return e;
    }
    if (t.t === 'field') {
      const nt = peek();
      if (nt && nt.t === '(') {
        next();
        const e = nested(level);
        close();
        assign(e, t.v);
        return e;
      }
      const leaf = nested(primary);
      assign(leaf, t.v);
      return leaf;
    }
    if (t.t === ')') throw new Error(fr`parenthèse fermante inattendue`);
    if (t.t === 'AND' || t.t === 'OR' || t.t === 'NOT' || t.t === 'PLUS')
      throw new Error(fr`opérateur ${t.t} inattendu`);
    return { op: 'leaf', field: null, tok: t };
  }
  const e = level();
  if (p < toks.length) throw new Error(fr`parenthèse fermante en trop`);
  return e;
}

/* ---------- simple_query_string ---------- */
/*
 * Syntaxe distincte de query_string, et jamais refusée par Elasticsearch : un caractère en trop est ignoré.
 *   +  ET      |  OU      -mot  négation      "…"  phrase      mot*  préfixe      mot~N  flou      ( )  priorité
 * Les opérateurs s’appliquent de gauche à droite, sans priorité entre eux : a | b + c vaut (a OU b) ET c.
 * Sans opérateur, deux termes sont reliés par l’opérateur par défaut. Une négation forme une clause à part
 * entière : avec OU par défaut, « a -b » vaut a OU (NON b).
 */
export function simpleQueryParse(qs, defaultOp) {
  const text = String(qs);
  const defOp = String(defaultOp || 'OR').toUpperCase() === 'AND' ? 'and' : 'or';
  const isSpace = c => c === ' ' || c === '\t' || c === '\n' || c === '\r';
  const endsToken = c => c === '"' || c === '|' || c === '+' || c === '(' || c === ')' || isSpace(c);

  function parse(from, to) {
    let i = from;
    let top = null;
    let pending = null;
    let previous = null;
    let negations = 0;
    function add(branch) {
      if (negations % 2 === 1) branch = { op: 'not', a: [branch] };
      negations = 0;
      if (top === null) {
        top = branch;
        pending = null;
        return;
      }
      const op = pending || defOp;
      if (previous !== op) top = { op, a: [top] };
      top.a.push(branch);
      previous = op;
      pending = null;
    }
    while (i < to) {
      const c = text[i];
      if (c === '(') {
        // Cherche la parenthèse fermante correspondante, hors des phrases
        let depth = 1;
        let j = i + 1;
        let inPhrase = false;
        for (; j < to && depth > 0; j++) {
          if (text[j] === '"') inPhrase = !inPhrase;
          else if (!inPhrase && text[j] === '(') depth++;
          else if (!inPhrase && text[j] === ')') depth--;
        }
        if (depth > 0) {
          i++;
          negations = 0;
          continue;
        }
        const sub = parse(i + 1, j - 1);
        i = j;
        if (sub) add(sub);
        else negations = 0;
        continue;
      }
      if (c === ')') {
        i++;
        negations = 0;
        continue;
      }
      if (c === '"') {
        const end = text.indexOf('"', i + 1);
        if (end < 0 || end >= to) {
          i++;
          negations = 0;
          continue;
        }
        const phrase = text.slice(i + 1, end);
        i = end + 1;
        let slop = '';
        if (text[i] === '~') {
          i++;
          while (i < to && /\d/.test(text[i])) slop += text[i++];
        }
        if (phrase.trim())
          add({
            op: 'leaf',
            field: null,
            tok: slop ? { t: 'phrase', v: phrase, slop: +slop } : { t: 'phrase', v: phrase }
          });
        else negations = 0;
        continue;
      }
      if (c === '+') {
        if (pending === null && top !== null) pending = 'and';
        i++;
        negations = 0;
        continue;
      }
      if (c === '|') {
        if (pending === null && top !== null) pending = 'or';
        i++;
        negations = 0;
        continue;
      }
      if (c === '-') {
        negations++;
        i++;
        continue;
      }
      if (isSpace(c)) {
        i++;
        negations = 0;
        continue;
      }
      let word = '';
      while (i < to) {
        if (text[i] === '\\' && i + 1 < to) {
          word += text[i + 1];
          i += 2;
          continue;
        }
        if (endsToken(text[i])) break;
        word += text[i++];
      }
      const fuzzy = /^(.+)~(\d*)$/.exec(word);
      if (fuzzy)
        add({ op: 'leaf', field: null, tok: { t: 'fuzzy', v: fuzzy[1], n: fuzzy[2] === '' ? null : +fuzzy[2] } });
      else if (word.length > 1 && word.endsWith('*'))
        add({ op: 'leaf', field: null, tok: { t: 'prefix', v: word.slice(0, -1) } });
      else if (word) add({ op: 'leaf', field: null, tok: { t: 'term', v: word } });
    }
    return top;
  }
  return parse(0, text.length);
}
