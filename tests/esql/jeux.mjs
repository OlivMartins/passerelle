/*
 * Jeux de données et cas des tests ES|QL d’Elasticsearch, lus comme leur propre lecteur les lit (CsvTestsDataLoader,
 * CsvSpecReader et CsvTestUtils, 9.5). Chaque table a les types que Passerelle donne au mapping (voir schema.js) : les
 * entiers non signés en UInt64, les positions en Point, les objets flattened en Map, les adresses en String.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const SHORT = {
  short: 'integer',
  byte: 'integer',
  bool: 'boolean',
  i: 'integer',
  l: 'long',
  ul: 'unsigned_long',
  d: 'double',
  k: 'keyword',
  s: 'keyword',
  string: 'keyword',
  txt: 'text',
  n: 'null',
  date: 'datetime',
  dt: 'datetime',
  v: 'version'
};
/** Nom complet d’un type : « d » vaut double, « dt » vaut datetime. */
export const typeName = t => {
  const x = String(t).trim().toLowerCase();
  return SHORT[x] || x;
};
const CH = {
  long: 'Int64',
  counter_long: 'Int64',
  integer: 'Int32',
  counter_integer: 'Int32',
  unsigned_long: 'UInt64',
  double: 'Float64',
  counter_double: 'Float64',
  float: 'Float32',
  half_float: 'Float32',
  scaled_float: 'Decimal(18, 2)',
  datetime: "DateTime64(3, 'UTC')",
  date_nanos: "DateTime64(9, 'UTC')",
  boolean: 'Bool',
  geo_point: 'Point'
};
const chType = t => (/^(json|flattened)$/.test(t) ? 'Map(LowCardinality(String), String)' : CH[t] || 'String');

// Un même fichier sert plusieurs index : [données, mapping, types changés (null : champ retiré)]
const SHARED = {
  employees: ['employees', 'mapping-default'],
  employees_incompatible: ['employees_incompatible', 'mapping-default-incompatible'],
  employees_no_names: ['employees', 'mapping-default', { first_name: null, last_name: null }],
  employees_gender_text: ['employees', 'mapping-default', { gender: 'text' }],
  employees_no_gender: ['employees', 'mapping-default', { gender: null }],
  employees_no_mv: ['employees_no_mv', 'mapping-default'],
  all_types: ['all-types', 'mapping-all-types'],
  hosts_ip_is_kwd: ['hosts', 'mapping-hosts', { ip0: 'keyword', ip1: 'keyword' }],
  apps_short: ['apps', 'mapping-apps', { id: 'short' }],
  languages_lookup: ['languages', 'mapping-languages'],
  languages_lookup_non_unique_key: ['languages_non_unique_key', 'mapping-languages', { country: 'text' }],
  cloned_sample_data: ['sample_data', 'mapping-sample_data'],
  no_message_sample_data: ['sample_data', 'mapping-sample_data', { message: null }],
  sample_data_str: ['sample_data', 'mapping-sample_data', { client_ip: 'keyword' }],
  sample_data_ts_long: ['sample_data_ts_long', 'mapping-sample_data', { '@timestamp': 'long' }],
  sample_data_ts_nanos: ['sample_data_ts_nanos', 'mapping-sample_data', { '@timestamp': 'date_nanos' }],
  clientips_lookup: ['clientips', 'mapping-clientips'],
  message_types_lookup: ['message_types', 'mapping-message_types'],
  airports_no_doc_values: ['airports', 'mapping-airports'],
  airports_not_indexed: ['airports', 'mapping-airports'],
  airports_not_indexed_nor_doc_values: ['airports', 'mapping-airports'],
  cartesian_multipolygons_no_doc_values: ['cartesian_multipolygons', 'mapping-cartesian_multipolygons'],
  k8s: ['k8s', 'k8s-mappings'],
  'datenanos-k8s': ['k8s', 'k8s-mappings-date_nanos', { '@timestamp': 'date_nanos' }],
  k8s_stored_source: ['k8s', 'k8s-mappings'],
  addresses_no_continent: [
    'addresses',
    'mapping-addresses',
    {
      'city.country.continent.name': null,
      'city.country.continent.planet.name': null,
      'city.country.continent.planet.galaxy': null
    }
  ],
  ts_window: ['ts_window', 'ts_window-mappings']
};
// Champs non déclarés, types sans équivalent dans une table plate : ces jeux ne se comparent pas
const ODD = /histogram|digest|vector|aggregate_metric|_range|semantic/;
const UNMAPPED = /^(partial_|no_mapping|text_state_un|text_state_non|k8s_unmapped|k8s_nonexistent)/;

/** Cellules d’une ligne de données : virgules, listes entre crochets, objets JSON, guillemets. */
function cells(line) {
  const out = [];
  let cur = '';
  let quoted = false;
  let depth = 0;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '\\' && i + 1 < line.length) cur += c + line[++i];
    else if (c === '"') {
      quoted = !quoted;
      cur += c;
    } else if (!quoted && (c === '[' || c === '{')) depth++, (cur += c);
    else if (!quoted && (c === ']' || c === '}')) depth--, (cur += c);
    else if (c === ',' && !quoted && depth <= 0) {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out.map(x => x.trim());
}
const clean = s =>
  s
    .replace(/^"([\s\S]*)"$/, '$1')
    .replace(/""/g, '"')
    .replace(/\\([,|[\]])/g, '$1');
const flat = (o, pre, out) => {
  for (const [k, v] of Object.entries(o)) {
    if (v && typeof v === 'object' && !Array.isArray(v)) flat(v, `${pre}${k}.`, out);
    else if (v !== null) out[pre + k] = typeof v === 'string' ? v : JSON.stringify(v);
  }
  return out;
};
function half(x) {
  if (!x || !Number.isFinite(x)) return x;
  const step = 2 ** (Math.max(-14, Math.floor(Math.log2(Math.abs(x)))) - 10);
  const n = Math.abs(x) / step;
  const low = Math.floor(n);
  // Au plus proche, au pair en cas d’égalité
  const up = n - low > 0.5 || (n - low === 0.5 && low % 2) ? low + 1 : low;
  const out = up * step;
  return Math.sign(x) * (out > 65504 ? Infinity : out);
}
function value(s, t) {
  if (s === '' || s === undefined || s === 'null') return null;
  if (/^(json|flattened)$/.test(t)) return flat(JSON.parse(s[0] === '"' ? clean(s) : s.replace(/\\,/g, ',')), '', {});
  const x = clean(s);
  if (t === 'geo_point') {
    const m = /^POINT\s*\(\s*(\S+)\s+(\S+)\s*\)$/i.exec(x);
    return m ? [Number(m[1]), Number(m[2])] : null;
  }
  if (/^date/.test(t)) {
    // Un nombre compte des millisecondes, ou des nanosecondes dans un champ date_nanos
    if (/^-?\d+$/.test(x)) {
      const long = t === 'date_nanos' && x.length > 15;
      const day = new Date(long ? Number(BigInt(x) / 1000000n) : Number(x)).toISOString();
      return `${day.replace('T', ' ').replace('Z', '')}${long ? x.slice(-6) : ''}`;
    }
    return x.replace('T', ' ').replace('Z', '');
  }
  if (t === 'boolean') return x === 'true';
  // Un demi-flottant garde 11 bits : Elasticsearch relit 2.03 comme 2.029296875, et la question porte sur la requête
  if (t === 'half_float') return String(half(Number(x)));
  // Un scaled_float se range en entier, multiplié par 100 : il s’arrête au plus grand entier de 64 bits
  if (t === 'scaled_float' && Math.abs(Number(x)) > 92233720368547758)
    return String(Math.sign(Number(x)) * 92233720368547758);
  // Les nombres passent en texte : un entier de 64 bits n’entre pas dans un nombre JavaScript
  return x;
}

/** Charge les jeux absents de la base ; rend la configuration qui les décrit. */
export async function load(res, ch) {
  const tables = new Map();
  const odd = new Set();
  const config = { index_mapping: {}, tables: {} };
  await ch('CREATE DATABASE IF NOT EXISTS esql_oracle', undefined, '');
  const have = new Set(
    (await ch("SELECT name FROM system.tables WHERE database = 'esql_oracle' AND total_rows > 0")).split('\n')
  );
  const names = readdirSync(join(res, 'data'))
    .filter(f => f.endsWith('.csv'))
    .map(f => f.slice(0, -4));
  const sets = new Map(names.map(n => [n, [n, `mapping-${n}`]]));
  for (const [index, s] of Object.entries(SHARED)) sets.set(index, s);
  for (const [name, [data, mapping, types]] of sets) {
    if (UNMAPPED.test(name)) continue;
    const lines = readFileSync(join(res, 'data', `${data}.csv`), 'utf8')
      .split('\n')
      .filter(l => l.trim() && !l.startsWith('//'));
    const head = cells(lines[0]).map(h => {
      const [, n, t] = /^"?(.+?)"?\s*:\s*([\w]+)$/.exec(h) || [];
      const own = n && types && n in types ? types[n] : t;
      return { n, t: own && typeName(own) };
    });
    if (head.some(h => !h.n)) continue;
    if (head.some(h => ODD.test(h.t || ''))) odd.add(name);
    const kept = head.map((h, i) => [h, i]).filter(([h]) => h.t);
    const rows = lines.slice(1).map(cells);
    const multi = new Map(
      kept.map(([h, i]) => [
        i,
        !/shape|json|flattened/.test(h.t) && rows.some(r => r[i] && r[i][0] === '[' && r[i].endsWith(']'))
      ])
    );
    const col = h => (h.n === '@timestamp' ? 'timestamp' : h.n);
    const columns = Object.fromEntries(
      kept.map(([h, i]) => {
        // Un scaled_float qui déborde de Decimal(18, 2) se range en Float64
        const wide = h.t === 'scaled_float' && rows.some(r => Math.abs(Number(r[i])) >= 1e15);
        const t = wide ? 'Float64' : chType(h.t);
        return [col(h), multi.get(i) ? `Array(${t})` : /^(Map|Point)/.test(t) ? t : `Nullable(${t})`];
      })
    );
    const table = name.replace(/[^\w]/g, '_');
    tables.set(name, table);
    const file = join(res, 'index/mappings', `${mapping}.json`);
    const dimensions = [];
    const declared = new Map();
    if (existsSync(file)) {
      const m = JSON.parse(readFileSync(file, 'utf8'));
      (function walk(p, pre) {
        for (const [k, v] of Object.entries(p || {}))
          if (v.properties) walk(v.properties, `${pre}${k}.`);
          else {
            declared.set(`${pre}${k}`, v.type);
            if (v.time_series_dimension) dimensions.push(`${pre}${k}`);
          }
      })(m.properties || (m.mappings || {}).properties, '');
    }
    const of = t => kept.filter(([h]) => t.test(h.t)).map(([h]) => h.n);
    const maps = of(/^(json|flattened)$/);
    config.index_mapping[name] = `esql_oracle.${table}`;
    config.tables[`esql_oracle.${table}`] = {
      columns,
      text_fields: of(/^text$/),
      ip_fields: of(/^ip$/),
      version_fields: kept.filter(([h]) => (declared.get(h.n) || h.t) === 'version').map(([h]) => h.n),
      ...(maps.length && { attributes: Object.fromEntries(maps.map(n => [n, [`${n}.*`]])) }),
      ...(dimensions.length && { dimensions })
    };
    if (have.has(table)) continue;
    await ch(
      `CREATE OR REPLACE TABLE ${table} (${Object.entries(columns)
        .map(([c, t]) => `\`${c}\` ${t}`)
        .join(', ')}) ENGINE = Memory`
    );
    const json = rows
      .map(r =>
        JSON.stringify(
          Object.fromEntries(
            kept.map(([h, i]) => {
              const s = r[i];
              if (!multi.get(i)) return [col(h), value(s, h.t)];
              const list = !s ? [] : s[0] === '[' ? cells(s.slice(1, -1)) : [s];
              return [col(h), list.map(x => value(x, h.t)).filter(x => x !== null)];
            })
          )
        )
      )
      .join('\n');
    await ch(
      `INSERT INTO ${table} SETTINGS date_time_input_format='best_effort', input_format_null_as_default=1 FORMAT JSONEachRow`,
      json
    );
  }
  return { tables, odd, config };
}

/* ---------- Cas ---------- */
/** Tests d’un fichier .csv-spec : { name, query, out, loose, skip, time }. */
export function specs(res, file) {
  const out = [];
  let state = 'name';
  let cur = null;
  let time = null;
  for (const text of readFileSync(join(res, file), 'utf8').split('\n')) {
    // Lignes vides et commentaires sont sautés partout, même au milieu d’une requête (SpecReader.shouldSkipLine)
    const line = text.trim();
    if (!line || line.startsWith('//') || line.startsWith('#')) continue;
    if (state === 'name') {
      const name = line.replace(/#.*/, '').trim();
      cur = { name, query: '', out: [], loose: false, skip: /-Ignore$/.test(name) };
      time = null;
      state = 'query';
      continue;
    }
    if (state === 'query') {
      const range = /^request_time_filter:\s*(\S+)\s*,\s*(\S+)/i.exec(line);
      if (range) time = { from: range[1], to: range[2] };
      if (/^(required_capability|missing_capability|pragma|request_|dataset|skip_)\w*:/i.test(line)) continue;
      if (/\\;\s*$/.test(line)) cur.query += `${line.replace(/\\;\s*$/, ';')}\n`;
      else if (/;\s*$/.test(line)) {
        cur.query += line.replace(/;\s*$/, '');
        cur.time = time;
        state = 'result';
      } else cur.query += `${line}\n`;
      continue;
    }
    if (line.startsWith(';')) {
      out.push(cur);
      state = 'name';
      continue;
    }
    if (/^ignoreorder:\s*true/i.test(line)) cur.loose = true;
    else if (/^(warning|warningregex|ignoreorder|documents_found|request_|pragma|skip_)\w*:/i.test(line)) continue;
    else cur.out.push(line);
  }
  return out;
}

/** Cellules d’une ligne de résultat : séparées par « | », guillemets doublés à l’intérieur des guillemets. */
export function row(line) {
  const out = [];
  let cur = '';
  let quoted = false;
  let was = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') {
      if (quoted && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        quoted = !quoted;
        was = true;
      }
    } else if (c === '|' && !quoted) {
      out.push(was ? cur : cur.trim());
      cur = '';
      was = false;
    } else cur += c;
  }
  out.push(cur);
  return out.map(x => x.trim());
}
const INT = /^(counter_)?(long|integer)$|^unsigned_long$/;
const FLOAT = /^(counter_)?(double|float|half_float|scaled_float)$/;
// Date en nanosecondes, sans perte
function nanos(s) {
  const m = /^(-?\d+-\d\d-\d\d)(?:[T ](\d\d:\d\d(?::\d\d)?)(?:[.,](\d+))?)?(Z|[+-]\d\d:?\d\d)?$/.exec(String(s).trim());
  if (!m) return `illisible : ${s}`;
  const time = m[2] ? (m[2].length === 5 ? `${m[2]}:00` : m[2]) : '00:00:00';
  const ms = Date.parse(`${m[1]}T${time}${m[4] || 'Z'}`);
  if (Number.isNaN(ms)) return `illisible : ${s}`;
  return BigInt(ms) * 1000000n + BigInt((m[3] || '').padEnd(9, '0').slice(0, 9));
}
const point = s => {
  const m = /^POINT\s*\(\s*(\S+)\s+(\S+)\s*\)$/i.exec(s);
  return m
    ? `POINT ${+Number(m[1]).toPrecision(6)} ${+Number(m[2]).toPrecision(6)}`
    : String(s)
        .replace(/\s*([(),])\s*/g, '$1')
        .replace(/(\d)\.0\b/g, '$1');
};
const object = s => {
  try {
    const o = typeof s === 'string' ? JSON.parse(s) : s;
    return JSON.stringify(Object.entries(flat(o, '', {})).sort(([a], [b]) => (a < b ? -1 : 1)));
  } catch {
    return String(s);
  }
};
function one(t, x) {
  if (INT.test(t)) return /^-?\d+$/.test(x) ? BigInt(x) : Number(x);
  if (t === 'float') return Math.fround(Number(x));
  if (FLOAT.test(t)) return Number(x);
  if (/^date(time|_nanos)$/.test(t)) return nanos(x);
  if (t === 'boolean') return String(x) === 'true' || String(x) === '1';
  if (/^(geo|cartesian)_(point|shape)$/.test(t)) return point(x);
  if (/^(json|flattened)$/.test(t)) return object(x);
  return String(x);
}
/** Valeur attendue d’une cellule. */
export function expected(t, c) {
  if (/^null$/i.test(c)) return null;
  if (c === '') return INT.test(t) || FLOAT.test(t) || /^date/.test(t) ? null : '';
  if (c[0] === '[') {
    if (/shape|vector/.test(t)) return one(t, c);
    const list = c.slice(1, -1).split(/(?<!\\),/);
    const vals = list.map(x => one(t, (list.length > 1 ? x.trim() : x).replace(/\\,/g, ',')));
    return vals.length === 1 ? vals[0] : vals;
  }
  return one(t, c);
}
/** Valeur rendue par ClickHouse, sous la même forme ; un tableau vide vaut l’absence. */
export function got(t, v) {
  if (v === null || v === undefined) return null;
  if (/^(json|flattened)$/.test(t) && !Array.isArray(v))
    return typeof v === 'object' && !Object.keys(v).length ? null : object(v);
  if (t === 'geo_point' && Array.isArray(v) && typeof v[0] === 'number')
    return v[0] || v[1] ? point(`POINT (${v[0]} ${v[1]})`) : null;
  if (Array.isArray(v)) return v.length === 0 ? null : v.length === 1 ? got(t, v[0]) : v.map(x => got(t, x));
  return one(t, v);
}
const near = (a, b) =>
  typeof a === 'number' && typeof b === 'number'
    ? a === b || Math.abs(a - b) <= Math.max(1e-9, 1e-6 * Math.max(Math.abs(a), Math.abs(b)))
    : a === b;
const order = (a, b) =>
  typeof a === 'string' || typeof b === 'string' ? (String(a) < String(b) ? -1 : 1) : a < b ? -1 : 1;
export function same(a, b) {
  if (!Array.isArray(a) && !Array.isArray(b)) return near(a, b);
  const [x, y] = [a, b].map(l => [].concat(l).sort(order));
  return x.length === y.length && x.every((v, i) => near(v, y[i]));
}
/** Texte d’une valeur, pour le journal et pour ranger des lignes sans ordre. */
export const show = v =>
  JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? String(x) : typeof x === 'number' ? +x.toPrecision(7) : x));
