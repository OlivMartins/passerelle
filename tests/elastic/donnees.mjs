/*
 * De quoi remplir un tableau de bord : le type de chaque champ que ses requêtes citent, un mapping, et des documents tirés
 * au sort (graine fixe) qui passent les filtres de chaque panneau. Les mêmes documents vont dans Elasticsearch et dans
 * ClickHouse.
 */
import { isIP } from 'node:net';
import * as E from '../../src/engine/index.js';

const isObj = x => x !== null && typeof x === 'object' && !Array.isArray(x);
export function prng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const seedOf = text => [...text].reduce((h, c) => (Math.imul(h, 31) + c.codePointAt(0)) >>> 0, 7);

/* ---------- Champs cités par une requête, et ce qu’elle en attend ---------- */
const NUMERIC = new Set([
  'avg',
  'sum',
  'percentiles',
  'percentile_ranks',
  'stats',
  'extended_stats',
  'median_absolute_deviation',
  'histogram',
  'boxplot',
  'variable_width_histogram'
]);
const META = new Set(['_index', '_id', '_source', '_score', '_type', '_ignored', '_exists_', '_count', '_key', '_doc']);
const bare = f => String(f).replace(/\.keyword$/, '');
export class Usage {
  constructor() {
    this.fields = new Map(); // champ → Map(attente → nombre)
    this.values = new Map(); // champ → valeurs que les filtres nomment
    this.dims = new Set();
    this.counters = new Set();
    this.gauges = new Set();
    this.hists = new Set(); // histogrammes exponentiels d’OpenTelemetry
    this.longs = new Set();
    this.flat = new Map(); // champs flattened, et les clés que lisent les requêtes
    this.runtime = new Set(); // champs calculés par la requête : ils n’ont pas à être dans l’index
  }
  want(f, kind) {
    if (typeof f !== 'string' || !f || META.has(f)) return;
    const n = bare(f);
    if (/[*?]/.test(n)) return;
    if (!this.fields.has(n)) this.fields.set(n, new Map());
    if (kind) this.fields.get(n).set(kind, (this.fields.get(n).get(kind) || 0) + 1);
  }
  value(f, v) {
    const n = bare(f);
    if (v === null || v === undefined || typeof v === 'object' || META.has(n)) return;
    if (!this.values.has(n)) this.values.set(n, new Set());
    this.values.get(n).add(v);
    this.want(
      n,
      typeof v === 'number'
        ? 'num'
        : typeof v === 'boolean'
          ? 'bool'
          : /^\d{4}-\d\d-\d\d/.test(v) || /^now/.test(v)
            ? 'date'
            : 'str'
    );
  }
}
function lucene(u, text) {
  for (const m of String(text).matchAll(
    /(?<![\w"])([A-Za-z_@][\w.@-]*(?:\\.[\w.@-]*)*)\s*:\s*("(?:[^"\\]|\\.)*"|[^\s()[\]{}"]+|[([{])/g
  )) {
    const f = m[1].replace(/\\/g, '');
    if (f === '_exists_') u.want(m[2]);
    else if (/^[A-Za-z0-9"]/.test(m[2])) {
      const v = m[2].replace(/^"|"$/g, '').replace(/\\(.)/g, '$1');
      if (/[*?]/.test(v)) u.want(f, 'str');
      else u.value(f, /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v);
    } else u.want(f);
  }
}
export function useDSL(u, dsl) {
  const query = q => {
    if (Array.isArray(q)) return q.forEach(query);
    if (!isObj(q)) return;
    for (const [k, b] of Object.entries(q)) {
      if (
        ['term', 'match', 'match_phrase', 'match_phrase_prefix', 'prefix', 'wildcard', 'regexp', 'fuzzy'].includes(k) &&
        isObj(b)
      )
        for (const [f, v] of Object.entries(b)) {
          const x = isObj(v) ? (v.value ?? v.query) : v;
          if (['prefix', 'wildcard', 'regexp', 'fuzzy'].includes(k)) u.want(f, 'str');
          else u.value(f, x);
        }
      else if (k === 'terms' && isObj(b)) {
        for (const [f, v] of Object.entries(b)) if (Array.isArray(v)) v.forEach(x => u.value(f, x));
      } else if (k === 'range' && isObj(b)) {
        for (const [f, v] of Object.entries(b)) {
          const x = v.gte ?? v.gt ?? v.lte ?? v.lt;
          u.want(f, typeof x === 'number' || /^-?[\d.]+$/.test(String(x)) ? 'num' : 'date');
        }
      } else if (k === 'exists') u.want(b.field);
      else if (k === 'multi_match') (b.fields || []).forEach(f => u.value(String(f).replace(/\^.*/, ''), b.query));
      else if (k === 'query_string') {
        lucene(u, b.query);
        [].concat(b.fields || [], b.default_field || []).forEach(f => u.want(String(f).replace(/\^.*/, ''), 'str'));
      } else if (/^geo_/.test(k)) Object.keys(b).forEach(f => isObj(b[f]) && u.want(f, 'geo'));
      else if (k === 'nested') query(b.query);
      else if (isObj(b) || Array.isArray(b)) query(b);
    }
  };
  const aggs = a => {
    for (const d of Object.values(a || {})) {
      if (!isObj(d)) continue;
      for (const [k, b] of Object.entries(d)) {
        if (k === 'aggs' || k === 'aggregations') aggs(b);
        else if (k === 'filter') query(b);
        else if (k === 'filters') query(Object.values(b.filters || {}));
        else if (k === 'multi_terms') b.terms.forEach(t => u.want(t.field));
        else if (k === 'composite') (b.sources || []).forEach(x => aggs(x));
        else if (k === 'geo_line') {
          u.want(b.point.field, 'geo');
          u.want(b.sort.field, 'date');
        } else if (k === 'terms' && b.script) {
          const m = /doc\[['"]([^'"]+)['"]\]\.value\.toString/.exec(b.script.source || '');
          if (m) u.want(m[1], 'geo');
        } else if (k === 'top_metrics') {
          [].concat(b.metrics || []).forEach(m => u.want(m.field));
          u.want(Object.keys([].concat(b.sort || {})[0] || {})[0], 'date');
        } else if (k === 'top_hits') {
          []
            .concat(Array.isArray(b._source) ? b._source : (b._source && b._source.includes) || b._source || [])
            .forEach(f => typeof f === 'string' && u.want(f));
          (b.docvalue_fields || b.fields || []).forEach(f => u.want(typeof f === 'string' ? f : f.field));
          [].concat(b.sort || []).forEach(s => isObj(s) && u.want(Object.keys(s)[0]));
        } else if (isObj(b) && b.field)
          u.want(
            b.field,
            NUMERIC.has(k)
              ? 'num'
              : k === 'date_histogram'
                ? 'date'
                : /^geo/.test(k)
                  ? 'geo'
                  : k === 'range'
                    ? 'num'
                    : k === 'ip_range'
                      ? 'ip'
                      : k === 'min' || k === 'max'
                        ? 'most'
                        : null
          );
      }
    }
  };
  query(dsl.query);
  aggs(dsl.aggs || dsl.aggregations);
  Object.keys(dsl.runtime_mappings || {}).forEach(f => u.runtime.add(f));
  // emit(doc['x'].value) dans un champ de type long : x est un entier
  for (const r of Object.values(dsl.runtime_mappings || {}))
    if (r.type === 'long')
      for (const m of String((r.script && r.script.source) || '').matchAll(/emit\(doc\[['"]([^'"]+)['"]\]\.value\)/g))
        u.longs.add(bare(m[1]));
  // long dur = doc['x'][0] : le script échoue sur un nombre à virgule
  for (const r of Object.values(dsl.runtime_mappings || {}))
    for (const m of String((r.script && r.script.source) || '').matchAll(/\blong \w+ = doc\[['"]([^'"]+)['"]\]/g))
      u.longs.add(bare(m[1]));
  for (const r of Object.values(dsl.runtime_mappings || {}))
    for (const m of String((r.script && r.script.source) || '').matchAll(
      /(?:doc\[|\$\(|containsKey\()['"]([^'"]+)['"]/g
    ))
      u.want(
        m[1],
        /long|double/.test(r.type) && !/\.(length|contains|equals)\(|== *['"]/.test(r.script.source) ? 'num' : null
      );
  [].concat(dsl._source || []).forEach(f => typeof f === 'string' && u.want(f));
  []
    .concat(dsl.fields || [])
    .forEach(f =>
      u.want(
        typeof f === 'string' ? f : f.field,
        /geo\.location$/.test(typeof f === 'string' ? f : f.field) ? 'geo' : null
      )
    );
  if (dsl.collapse) u.want(dsl.collapse.field);
  [].concat(dsl.sort || []).forEach(s => isObj(s) && Object.keys(s).forEach(f => u.want(f)));
}

/* ---------- ES|QL ---------- */
const PLACES = [
  [2.35, 48.86],
  [-74.01, 40.71],
  [-46.63, -23.55],
  [139.69, 35.69],
  [151.21, -33.87],
  [28.04, -26.2],
  [8.68, 50.11],
  [103.82, 1.35],
  [-0.13, 51.51],
  [72.88, 19.08],
  [-122.42, 37.77],
  [31.24, 30.04],
  [37.62, 55.75],
  [-99.13, 19.43]
];
// Valeurs plausibles, pour des graphiques lisibles
// Traces d’exception, dans les deux formes que lisent les scripts des tableaux mobiles : Java, et rapport d’iOS
const APPS = ['Panier', 'Compte', 'Carte é'];
const TRACES = [
  ...APPS.flatMap((a, i) => [
    `java.lang.IllegalStateException: échec ${i}\n\tat fr.exemple.${a}.lit(${a}.java:${40 + i})\n\tat fr.exemple.Main.run(Main.java:12)\nCaused by: java.io.IOException: fermé\n\t... 3 more`,
    `java.lang.NullPointerException: null\n\tat fr.exemple.${a}.ouvre(${a}.kt:${7 * i + 3})\n\t... 1 more`
  ]),
  'java.lang.Error: sans pile',
  ...APPS.flatMap((a, i) =>
    ['Last Exception Backtrace:', 'Thread 3 Crashed:'].map((title, k) =>
      [
        'Incident Identifier: 1',
        ...(k ? [] : ['Thread 0 Crashed:', '0   UIKitCore                0x00000001a1 0x00000001a0 + 8', '']),
        title,
        '0   CoreFoundation           0x0000000180 0x0000000170 + 164',
        `1   ${a}                   0x00000001049f 0x0000000104 + ${1200 + i}`,
        '2   UIKitCore                0x00000001a2 0x00000001a0 + 72',
        '',
        'Binary Images:',
        `       0x104000000 -        0x104ffffff +${a} arm64  <0a1b${i}> /private/var/containers/${a}.app/${a}`,
        '       0x170000000 -        0x17fffffff CoreFoundation arm64  <1c2d> /System/Library/Frameworks/CoreFoundation',
        '       0x1a0000000 -        0x1afffffff UIKitCore arm64  <3e4f> /System/Library/PrivateFrameworks/UIKitCore'
      ].join('\n')
    )
  ),
  'Thread 1 Crashed:\n0   libsystem_kernel.dylib   0x01 0x00 + 8\n\nBinary Images:\n0x00 - 0x0f libsystem_kernel.dylib arm64  <ff> /usr/lib/system/libsystem_kernel.dylib'
];
const LEXICON = [
  [/exception\.stacktrace$/, TRACES],
  [/exception\.type$/, ['java.lang.IllegalStateException', 'NSInvalidArgumentException', 'EXC_BAD_ACCESS']],
  [/country(_iso_code|[._]code|_iso|_code2)$/i, ['US', 'FR', 'DE', 'BR', 'IN', 'GB', 'JP', 'AU', 'ZA', 'CA']],
  [
    /country(_name|\.name)?$/i,
    ['United States', 'France', 'Germany', 'Brazil', 'India', 'United Kingdom', 'Japan', 'Australia']
  ],
  [/city(_name|\.name)?$/i, ['New York', 'Paris', 'Frankfurt', 'Sao Paulo', 'Mumbai', 'London', 'Tokyo', 'Sydney']],
  [/(request\.method|http_method|\.verb)$/i, ['GET', 'POST', 'PUT', 'DELETE', 'HEAD', 'PATCH']],
  [/(^|\.)(log\.level|severity|severity_name|priority)$/i, ['informational', 'low', 'medium', 'high', 'critical']],
  [/(^|[._])(transport|protocol|proto)$/i, ['tcp', 'udp', 'icmp', 'tls', 'dns', 'http']],
  [/os\.(name|platform|family|type)$/i, ['linux', 'windows', 'macos', 'debian', 'ubuntu', 'android']],
  [/user_agent\.(name|browser)$/i, ['Chrome', 'Firefox', 'Safari', 'Edge', 'curl', 'Go-http-client']],
  [
    /(host|hostname|node|computer_name|observer|agent)(\.name|\.hostname)?$/i,
    ['web-01', 'web-02', 'db-01', 'api-01', 'api-02', 'cache-01', 'worker-01', 'edge-01']
  ],
  [/user(\.name|name|\.email|_name)?$/i, ['alice', 'bob', 'carol', 'david', 'erin', 'frank', 'grace', 'heidi']],
  [
    /(service|application|app)(\.name|_name)?$/i,
    ['checkout', 'catalog', 'auth', 'payments', 'search', 'gateway', 'billing', 'mailer']
  ],
  [/region(\.name|_name|_code)?$/i, ['eu-west-1', 'us-east-1', 'us-west-2', 'ap-south-1', 'eu-central-1', 'sa-east-1']],
  [/domain$/i, ['example.com', 'example.org', 'example.net', 'test.example', 'cdn.example.com', 'api.example.com']],
  [
    /(url\.path|uri_path|\.uri|url\.original)$/i,
    ['/', '/login', '/cart', '/search', '/api/v1/items', '/health', '/admin', '/logout']
  ]
];
const NUM_FN =
  /^(avg|sum|median|percentile|std_dev|variance|median_absolute_deviation|round|ceil|floor|abs|sqrt|pow|exp|log|log10|sin|cos|mv_avg|mv_sum|mv_median|scalb|signum|hypot)$/;
const STR_FN =
  /^(concat|length|substring|left|right|trim|ltrim|rtrim|to_lower|to_upper|split|replace|starts_with|ends_with|contains|locate|repeat|reverse|space|mv_concat|json_extract|url_decode|url_encode|match_phrase)$/;
const OVER = /^(\w+_over_time|idelta|delta|deriv)$/;
const RATE = /^(rate|irate|increase)$/;
export function esqlOf(text) {
  try {
    return E.esqlParse(text);
  } catch {
    return null;
  }
}
export function useESQL(u, ast, vars) {
  const defs = new Map();
  const seen = new Set();
  const ts = ast.commands[0].cmd === 'ts';
  const expr = (e, want, scope) => {
    if (!e || typeof e !== 'object') return;
    switch (e.t) {
      case 'field': {
        const id = `${e.v} ${want}`;
        if (scope.has(e.v)) {
          if (!seen.has(id)) {
            seen.add(id);
            const d = scope.get(e.v);
            if (d) expr(d.e, want, d.scope);
          }
          return;
        }
        if (want === 'counter') u.counters.add(e.v);
        else if (want === 'gauge') u.gauges.add(e.v);
        else if (want === 'dim') u.dims.add(e.v);
        u.want(
          e.v,
          { counter: 'num', gauge: 'num', dim: null }[want] === undefined
            ? want
            : { counter: 'num', gauge: 'num', dim: null }[want]
        );
        return;
      }
      case 'bin': {
        if (e.op === 'and' || e.op === 'or') return expr(e.a, 'bool', scope), expr(e.b, 'bool', scope);
        if (/^[+\-*/%]$/.test(e.op)) {
          const span = [e.a, e.b].some(x => x.t === 'span');
          expr(e.a, span ? 'date' : 'num', scope);
          return expr(e.b, span ? 'date' : 'num', scope);
        }
        const lit = [e.a, e.b].find(x => ['num', 'str', 'bool', 'param'].includes(x.t));
        const kind = !lit
          ? [e.a, e.b].some(x => x.t === 'call' && /^(now|date_trunc)$/.test(x.name)) ||
            [e.a, e.b].some(x => x.t === 'bin' && /now/i.test(x.s))
            ? 'date'
            : null
          : lit.t === 'num'
            ? 'num'
            : lit.t === 'bool'
              ? 'bool'
              : lit.t === 'param'
                ? /^_t/.test(lit.v)
                  ? 'date'
                  : 'str'
                : /^\d{4}-\d\d/.test(lit.v)
                  ? 'date'
                  : /^\d+\.\d+\.\d+\.\d+$/.test(lit.v)
                    ? 'ip'
                    : 'str';
        for (const x of [e.a, e.b]) expr(x, ts && kind === 'str' && x.t === 'field' ? 'dim' : kind, scope);
        for (const [x, y] of [
          [e.a, e.b],
          [e.b, e.a]
        ])
          if (x.t === 'field' && !scope.has(x.v)) {
            const v =
              y.t === 'str'
                ? y.v
                : y.t === 'num'
                  ? Number(y.v)
                  : y.t === 'bool'
                    ? y.v
                    : y.t === 'param' && !/^_t/.test(y.v)
                      ? vars[y.v]
                      : undefined;
            for (const w of [].concat(v)) if (w !== undefined) u.value(x.v, w);
          }
        return;
      }
      case 'in':
        expr(e.a, null, scope);
        for (const x of e.list)
          if (e.a.t === 'field' && !scope.has(e.a.v) && x.v !== undefined && x.t !== 'field')
            u.value(e.a.v, x.t === 'num' ? Number(x.v) : x.v);
        return;
      case 'like':
        return expr(e.a, 'str', scope);
      case 'match':
        return expr(e.a, 'str', scope);
      case 'isnull':
        return expr(e.a, null, scope);
      case 'not':
        return expr(e.a, 'bool', scope);
      case 'neg':
        return expr(e.a, 'num', scope);
      case 'cast':
        if (/histogram|tdigest/.test(e.type) && e.a.t === 'field') u.hists.add(bare(e.a.v));
        return expr(e.a, null, scope);
      case 'list':
        return e.items.forEach(x => expr(x, want, scope));
      case 'call': {
        const a = e.args;
        const n = e.name;
        if (n === 'field_extract' && a[0].t === 'field') {
          expr(a[0], null, scope);
          u.flat.set(bare(a[0].v), (u.flat.get(bare(a[0].v)) || new Set()).add(a[1].v));
          return undefined;
        }
        if (RATE.test(n)) return expr(a[0], 'counter', scope);
        if (OVER.test(n))
          return expr(a[0], /^(count|count_distinct|present|absent)_over/.test(n) ? null : 'gauge', scope);
        if (NUM_FN.test(n))
          return a.forEach(x => expr(x, ts && x.t === 'field' && /^(avg|sum)$/.test(n) ? 'gauge' : 'num', scope));
        if (STR_FN.test(n))
          return a.forEach((x, i) =>
            expr(x, i && /^(substring|left|right|repeat|locate)$/.test(n) ? 'num' : 'str', scope)
          );
        if (n === 'date_trunc') return expr(a[1], 'date', scope);
        if (n === 'bucket')
          return expr(
            a[0],
            a[1] && (a[1].t === 'span' || a[1].t === 'str' || a.length === 4) && !(a[2] && a[2].t === 'num')
              ? 'date'
              : 'num',
            scope
          );
        if (/^(date_diff|date_format|date_extract)$/.test(n)) return a.forEach((x, i) => i && expr(x, 'date', scope));
        if (n === 'cidr_match') return expr(a[0], 'ip', scope);
        if (n === 'coalesce' || n === 'greatest' || n === 'least')
          return a.forEach(x =>
            expr(
              x,
              want ||
                (a.some(y => y.t === 'num')
                  ? 'num'
                  : a.some(y => y.t === 'str')
                    ? 'str'
                    : a.some(y => y.t === 'bool')
                      ? 'bool'
                      : null),
              scope
            )
          );
        if (n === 'case') return a.forEach((x, i) => expr(x, i % 2 === 0 && i < a.length - 1 ? 'bool' : want, scope));
        if (n === 'max' || n === 'min') return expr(a[0], want === 'date' ? 'date' : want || 'most', scope);
        if (n === 'top' || n === 'first' || n === 'last') return a.forEach((x, i) => expr(x, i ? null : want, scope));
        if (/^to_(double|long|integer|float|unsigned_long)$/.test(n)) return expr(a[0], null, scope);
        if (/^mv_(contains|intersects)$/.test(n)) return a.forEach(x => expr(x, 'str', scope));
        return a.forEach(x => expr(x, /^(mv_|values|sample|round_to)/.test(n) ? want : null, scope));
      }
    }
  };
  const run = (commands, scope) => {
    let s = scope;
    const add = (name, e) => {
      s = new Map(s).set(name, e ? { e, scope: s } : null);
    };
    for (const c of commands)
      switch (c.cmd) {
        case 'where':
          expr(c.e, 'bool', s);
          break;
        case 'row':
        case 'eval':
          for (const i of c.items) {
            expr(i.e, null, s);
            add(i.as || i.text, i.e);
          }
          break;
        case 'stats':
        case 'inline': {
          for (const i of c.items) {
            expr(i.e, null, s);
            if (i.where) expr(i.where, 'bool', s);
          }
          for (const b of c.by) expr(b.e, ts && b.e.t === 'field' ? 'dim' : null, s);
          const before = s;
          if (c.cmd === 'stats') s = new Map([['*', null]]);
          const out = new Map(c.cmd === 'stats' ? [] : before);
          for (const i of c.items.concat(c.by))
            out.set(
              i.as || (i.e.t === 'field' ? i.e.v : i.text),
              i.e.t === 'field' && !i.as && !before.has(i.e.v)
                ? { e: i.e, scope: new Map() }
                : { e: i.e, scope: before }
            );
          s = out;
          break;
        }
        case 'sort':
          c.items.forEach(i => expr(i.e, null, s));
          break;
        case 'keep':
          c.fields.forEach(f => {
            if (!f.glob) expr(f, null, s);
            // « body.* » : un champ au moins doit y répondre, sinon Elasticsearch refuse la requête
            else if (/^[\w.]+\.\*$/.test(String(f.v || f.glob)))
              u.want(String(f.v || f.glob).replace(/\*$/, 'text'), 'str');
          });
          break;
        case 'rename':
          for (const r of c.items) {
            if (!s.has(r.from)) u.want(r.from);
            s = new Map(s).set(r.to, { e: { t: 'field', v: r.from }, scope: s });
          }
          break;
        case 'mv_expand':
          expr(c.field, null, s);
          break;
        case 'grok':
        case 'dissect': {
          expr(c.e, 'str', s);
          // Le nom que GROK tire d’une variable se compare ensuite à un champ : il en existe un document
          if (c.cmd === 'grok' && c.e.t === 'param')
            for (const w of ast.commands.filter(x => x.cmd === 'where' && x.e.t === 'bin' && x.e.op === '=='))
              for (const x of [w.e.a, w.e.b]) if (x.t === 'field' && x.v.includes('.')) u.value(x.v, 'instance-a');
          for (const m of c.patterns.join(' ').matchAll(/%\{(?:\w+:)?([\w.@]+)[^}]*\}/g)) add(m[1], null);
          break;
        }
        case 'fork':
          c.branches.forEach(b => run(b, s));
          s = new Map(s).set('_fork', null);
          break;
        case 'join':
          c.on.forEach(e => expr(e, null, s));
          break;
        case 'enrich':
          if (c.on) u.want(c.on);
          c.fields.forEach(i => add(i.as || i.text, null));
          break;
        case 'uri_parts':
        case 'registered_domain':
        case 'user_agent': {
          expr(c.e, 'str', s);
          const of = {
            uri_parts: [
              'domain',
              'fragment',
              'path',
              'extension',
              'port',
              'query',
              'scheme',
              'username',
              'password',
              'original'
            ],
            user_agent: ['name', 'version', 'os.name', 'os.version', 'os.full', 'device.name'],
            registered_domain: ['domain', 'registered_domain', 'top_level_domain', 'subdomain']
          };
          for (const x of of[c.cmd]) add(`${c.prefix}.${x}`, null);
        }
      }
    return s;
  };
  run(ast.commands, defs);
}

/* ---------- Mapping ---------- */
const ES_NUM = /^(long|integer|short|byte|double|float|half_float|scaled_float|unsigned_long)$/;
/*
 * Type d’un champ : celui que le paquet déclare, sinon celui d’ECS, sinon ce que les requêtes en font. series : l’index
 * est en mode time series, où chaque champ est une dimension ou une mesure.
 */
export function mappingOf(u, known, ecs, hints, series) {
  const properties = { '@timestamp': { type: 'date' } };
  const globs = [...known.values()]
    .filter(x => x.name.includes('*'))
    .map(x => [new RegExp(`^${x.name.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`), x]);
  const lookup = f => known.get(f) || (globs.find(([re]) => re.test(f)) || [])[1];
  for (const [f, wants] of u.fields) {
    if (f === '@timestamp' || f.startsWith('@timestamp.') || (u.runtime.has(f) && !known.has(f))) continue;
    let d = lookup(f);
    if (d && d.type === 'alias' && d.path) d = lookup(d.path);
    // Sous-champ (url.path.text) : il suit son parent
    const parent = !d && /\.(text|caseless|keyword|raw)$/.test(f) ? f.replace(/\.\w+$/, '') : null;
    if (parent && (known.has(parent) || ecs.has(parent))) {
      u.want(parent);
      continue;
    }
    let type = d ? d.type.replace(/^object:/, '') : (ecs.get(f) || {}).type;
    const best = [...wants].sort((a, b) => b[1] - a[1]).map(([k]) => k);
    const hint = hints.get(f);
    if (!type || type === 'object' || type === 'nested' || type === 'alias') {
      // Une dimension comparée à du texte en est un, même si un calcul la cite ailleurs
      const w =
        u.dims.has(f) && (wants.has('str') || (series && /[._](state|status|type|name|mode|reason|kind)$/.test(f)))
          ? 'str'
          : best.find(k => k !== 'most');
      type =
        w === 'num'
          ? 'double'
          : w === 'date'
            ? 'date'
            : w === 'bool'
              ? 'boolean'
              : w === 'ip'
                ? 'ip'
                : w === 'geo'
                  ? 'geo_point'
                  : hint === 'number'
                    ? 'double'
                    : hint === 'date'
                      ? 'date'
                      : hint === 'boolean'
                        ? 'boolean'
                        : hint === 'ip'
                          ? 'ip'
                          : hint === 'geo_point'
                            ? 'geo_point'
                            : best.includes('most') && w !== 'str' && !(series && /(^|\.)attributes\./.test(f))
                              ? 'double'
                              : 'keyword';
      if (u.counters.has(f) || u.longs.has(f)) type = 'long';
    }
    if (u.hists.has(f)) type = 'exponential_histogram';
    if (u.flat.has(f)) type = 'flattened';
    // Zeek écrit ces deux drapeaux en booléens
    if (/\.local_(orig|resp)$/.test(f)) type = 'boolean';
    // Une requête calcule sur ce champ : une déclaration de texte viendrait d’un autre flux
    if (/keyword|text/.test(type) && u.counters.has(f)) type = 'long';
    if (type === 'constant_keyword') type = 'keyword';
    if (type === 'geo_shape' || type === 'binary') type = 'keyword';
    const p = { type };
    if (type === 'scaled_float') p.scaling_factor = (d && d.scale) || 1000;
    if (type === 'object') continue;
    if (series) {
      if (type === 'exponential_histogram') p.time_series_metric = 'histogram';
      else if (ES_NUM.test(type) && u.counters.has(f)) p.time_series_metric = 'counter';
      else if (ES_NUM.test(type) && !u.dims.has(f)) p.time_series_metric = 'gauge';
      else if (
        type === 'keyword' ||
        type === 'wildcard' ||
        type === 'ip' ||
        type === 'boolean' ||
        /^(long|integer|short|byte)$/.test(type)
      ) {
        if (type === 'wildcard') p.type = 'keyword';
        p.time_series_dimension = true;
      }
    }
    // text : Kibana lit son sous-champ keyword quand il existe
    if (/^text$/.test(type)) p.fields = { keyword: { type: 'keyword', ignore_above: 1024 } };
    properties[f] = p;
  }
  return { subobjects: false, properties };
}

/* ---------- Valeurs ---------- */
const LETTERS = 'abcdefgh';
const AGENTS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  'Mozilla/5.0 (X11; Linux x86_64; rv:125.0) Gecko/20100101 Firefox/125.0',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15'
];
/*
 * Contrôle à plusieurs valeurs sans sélection enregistrée : le tableau reste vide tant que personne ne choisit. Le banc
 * choisit deux valeurs que les documents portent.
 */
// « id (libellé) » dans une variable, que la requête découpe par GROK pour retrouver l’identifiant
const grokked = asts =>
  asts.flatMap(a =>
    a.commands.filter(c => c.cmd === 'grok' && c.e.t === 'param' && /\\\(/.test(c.patterns.join(' '))).map(c => c.e.v)
  );
export function choose(asts, vars) {
  const out = Object.assign({}, vars);
  for (const name of grokked(asts)) out[name] = 'instance-a (hote-a)';
  for (const [name, v] of Object.entries(vars)) {
    if (!Array.isArray(v) || v.length) continue;
    let found = null;
    const walk = e => {
      if (!e || typeof e !== 'object' || found) return;
      if (Array.isArray(e)) return e.forEach(walk);
      const args = e.t === 'call' ? e.args : e.t === 'bin' ? [e.a, e.b] : e.t === 'in' ? [e.a, ...e.list] : [];
      if (args.some(x => x.t === 'param' && x.v === name)) found = (args.find(x => x.t === 'field') || {}).v || null;
      for (const x of Object.values(e)) if (x && typeof x === 'object') walk(x);
    };
    asts.forEach(a => walk(a.commands));
    if (!found) continue;
    const leaf = found.split('.').pop().slice(0, 14);
    out[name] = /\.os\.name$/.test(found)
      ? ['Windows', 'Linux']
      : /agent\.name$/i.test(found)
        ? ['Chrome', 'Firefox']
        : [`${leaf}-a`, `${leaf}-b`];
  }
  return out;
}
export class Maker {
  constructor(seed, mapping, u, win, multi) {
    this.r = prng(seed);
    this.props = mapping.properties;
    this.u = u;
    this.win = win;
    this.multi = multi;
    this.posed = new WeakMap();
  }
  int(a, b) {
    return a + Math.floor(this.r() * (b - a + 1));
  }
  pick(list) {
    return list[Math.floor(this.r() * list.length)];
  }
  // Peu de valeurs très présentes, beaucoup de rares : un top N et son reste
  skew(n) {
    return Math.min(n - 1, Math.floor(n * this.r() * this.r()));
  }
  scalar(f, type) {
    const known = [...(this.u.values.get(f) || [])];
    switch (type) {
      case 'date':
      case 'date_nanos':
        return new Date(this.win.from + this.r() * (this.win.to - this.win.from - 2)).toISOString();
      case 'boolean':
        return this.r() < 0.6;
      case 'ip':
        return this.pick(['10.0.0.', '192.168.1.', '203.0.113.', '198.51.100.']) + this.int(1, 6);
      case 'geo_point': {
        // Des villes, et leurs environs : les points se regroupent, comme dans de vraies données
        const [lon, lat] = this.pick(PLACES);
        const near = this.r() < 0.6 ? 0 : 4;
        return { lat: +(lat + (this.r() - 0.5) * near).toFixed(4), lon: +(lon + (this.r() - 0.5) * near).toFixed(4) };
      }
      case 'long':
      case 'unsigned_long': {
        const nums = known.map(Number).filter(Number.isFinite);
        if (nums.length && this.r() < 0.5) return Math.round(this.pick(nums));
        return Math.round(this.r() ** 3 * 5e6);
      }
      case 'integer':
        return Math.round(this.r() ** 2 * 50000);
      case 'short':
        return Math.round(this.r() * 900);
      case 'byte':
        return this.int(0, 100);
      case 'double':
      case 'float':
      case 'half_float':
      case 'scaled_float': {
        const nums = known.map(Number).filter(Number.isFinite);
        if (nums.length && this.r() < 0.4) return this.pick(nums);
        // Des quarts : représentables dans tous les types de nombres à virgule
        return Math.round(this.r() * 400) / 4;
      }
      case 'version':
        return `${this.int(1, 9)}.${this.int(0, 12)}.${this.int(0, 3)}`;
      case 'text':
      case 'match_only_text':
        if (known.length && this.r() < 0.4) return String(this.pick(known));
        return `${this.pick(['erreur', 'requête', 'session', 'failed', 'login', 'user'])} ${this.pick(['open', 'closed', 'timeout', 'refused'])} ${this.int(1, 9)}`;
      case 'flattened':
        return Object.fromEntries([...(this.u.flat.get(f) || ['cle'])].map(k => [k, this.pick(['a', 'b', 'c'])]));
      case 'histogram':
        return { values: [0.5, 1.5, 3], counts: [this.int(1, 9), this.int(1, 9), this.int(1, 9)] };
      case 'exponential_histogram': {
        // Échelle 5 : des tranches de 2 % de large ; quelques-unes, contiguës
        const from = this.int(20, 200);
        const indices = Array.from({ length: this.int(4, 12) }, (_, i) => from + i * 3);
        const counts = indices.map(() => this.int(1, 9));
        // Milieu de chaque tranche, comme Elasticsearch : min, max et somme en découlent
        const base = 2 ** (2 ** -5);
        const mid = indices.map(i => (base ** i * 2 * base) / (1 + base));
        return {
          scale: 5,
          sum: mid.reduce((a, v, i) => a + v * counts[i], 0),
          min: mid[0],
          max: mid.at(-1),
          positive: { indices, counts }
        };
      }
      case 'nested':
      case 'ip_range':
        return undefined;
      default: {
        const text = known.map(String);
        if (text.length && this.r() < 0.55) return this.pick(text);
        if (/user_agent\.original$/.test(f)) return this.pick(AGENTS);
        const words = LEXICON.find(([re]) => re.test(f));
        if (words) return words[1][this.skew(words[1].length)];
        const leaf = f.split('.').pop().slice(0, 14);
        return `${leaf}-${LETTERS[this.skew(8)]}`;
      }
    }
  }
  random(f) {
    const p = this.props[f];
    if (!p) return undefined;
    if (this.multi.has(f) && (p.type === 'keyword' || p.type === 'ip')) {
      const n = 1 + this.skew(3);
      return [...new Set(Array.from({ length: n }, () => this.scalar(f, p.type)))];
    }
    return this.scalar(f, p.type);
  }
  set(doc, f, v) {
    const n = bare(f);
    const p = this.props[n];
    if (!p || n === '@timestamp') return;
    if (v === undefined || v === null) return;
    let x = v;
    if (ES_NUM.test(p.type)) {
      x = Number(v);
      if (!Number.isFinite(x)) return;
      if (/long|integer|short|byte/.test(p.type)) x = Math.round(x);
      const max = { byte: 127, short: 32767, integer: 2147483647 }[p.type];
      if (max && Math.abs(x) > max) return;
    } else if (p.type === 'boolean') x = v === true || v === 'true' || v === 1;
    else if (/^date/.test(p.type)) return;
    else if (p.type === 'ip') {
      x = /\//.test(String(v)) ? this.cidr(String(v)) : String(v);
      if (!isIP(x)) return;
    } else x = String(v);
    doc[n] = this.multi.has(n) && /keyword|ip/.test(p.type) ? [x] : x;
  }
  // Deux conditions sur un même champ multivalué (tags) : le document porte les deux valeurs
  also(doc, f, v) {
    const n = bare(f);
    if (!this.posed.has(doc)) this.posed.set(doc, new Map());
    const mine = this.posed.get(doc);
    const before = mine.get(n) || [];
    this.set(doc, f, v);
    if (Array.isArray(doc[n])) {
      doc[n] = [...new Set([...before, ...doc[n]])];
      mine.set(n, doc[n]);
    }
  }
  // Date constante d’une requête ES|QL : NOW() - 1 month, DATE_TRUNC(1 month, …)
  instant(e) {
    if (!e) return null;
    if (e.t === 'call' && e.name === 'now') return this.win.now;
    if (e.t === 'bin' && (e.op === '-' || e.op === '+') && e.b.t === 'span') {
      const at = this.instant(e.a);
      if (at === null) return null;
      const n = (e.op === '-' ? -1 : 1) * e.b.n;
      const d = new Date(at);
      if (e.b.unit === 'M') return d.setUTCMonth(d.getUTCMonth() + n);
      if (e.b.unit === 'y') return d.setUTCFullYear(d.getUTCFullYear() + n);
      const ms = { s: 1e3, m: 6e4, h: 36e5, d: 864e5, w: 6048e5 }[e.b.unit];
      return ms ? at + n * ms : null;
    }
    if (e.t === 'call' && e.name === 'date_trunc' && e.args[0].t === 'span') {
      const at = this.instant(e.args[1]);
      if (at === null) return null;
      const d = new Date(at);
      const unit = e.args[0].unit;
      if (unit === 'M') return Date.UTC(d.getUTCFullYear(), d.getUTCMonth());
      if (unit === 'y') return Date.UTC(d.getUTCFullYear(), 0);
      const ms = { m: 6e4, h: 36e5, d: 864e5 }[unit];
      return ms ? at - (at % ms) : null;
    }
    return null;
  }
  // Filtre sur _index : le document part dans un index de ce nom, et porte le flux de données correspondant
  place(doc, name) {
    const m = /^(?:\.ds-)?(logs|metrics)-([^-]+)/.exec(String(name));
    if (!m) return;
    // Un index de destination (_latest) garde le jeu de données de sa source
    doc.__index = String(name).replace(/\*/g, 'x').toLowerCase();
  }
  // Flux de données d’un document, d’après l’index qui le reçoit
  stream(doc) {
    // Une trace d’exception va avec son type : les scripts des tableaux mobiles lisent l’un sans tester l’autre
    if (doc['exception.stacktrace'] !== undefined && doc['exception.type'] === undefined)
      doc['exception.type'] = this.random('exception.type');
    const m = /^(?:\.ds-)?(logs|metrics)-([^-]+)/.exec(doc.__index || '');
    if (!m || /_latest/.test(m[2])) return;
    this.set(doc, 'data_stream.type', m[1]);
    this.set(doc, 'data_stream.dataset', m[2]);
  }
  cidr(net) {
    const [a, bits] = net.split('/');
    if (a.includes(':')) return a.replace(/::$/, '::1');
    const n = a.split('.').reduce((x, y) => x * 256 + Number(y), 0);
    const size = 2 ** (32 - Number(bits));
    const v = n - (n % size) + Math.floor(this.r() * Math.min(size, 200));
    return [24, 16, 8, 0].map(s => Math.floor(v / 2 ** s) % 256).join('.');
  }
  glob(pattern) {
    return String(pattern).replace(/(\\.)|(\*)|(\?)/g, (_, esc, star) =>
      esc ? esc[1] : star ? this.pick(['', 'x', 'zone1', 'a-b']) : this.pick(['a', '1'])
    );
  }
  not(doc, f) {
    const n = bare(f);
    if (!(n in doc) || !this.props[n]) return;
    delete doc[n];
    if (this.r() < 0.7 && !/bool/.test(this.props[n].type)) {
      const leaf = n.split('.').pop();
      if (/keyword|wildcard|text/.test(this.props[n].type)) this.set(doc, n, `${leaf}-autre-${this.int(1, 3)}`);
      else if (ES_NUM.test(this.props[n].type)) this.set(doc, n, this.int(1, 120));
    }
  }
  // Un document qui satisfait (ou non) une requête du Query DSL
  dsl(q, doc, yes) {
    if (Array.isArray(q)) return q.forEach(x => this.dsl(x, doc, yes));
    if (!isObj(q)) return;
    for (const [k, b] of Object.entries(q)) {
      switch (k) {
        case 'bool': {
          if (!yes) {
            // Il suffit d’une condition fausse
            const all = [].concat(b.must || [], b.filter || []);
            if (all.length) this.dsl(this.pick(all), doc, false);
            else [].concat(b.should || []).forEach(x => this.dsl(x, doc, false));
            if (!all.length && !b.should)
              []
                .concat(b.must_not || [])
                .slice(0, 1)
                .forEach(x => this.dsl(x, doc, true));
            break;
          }
          [].concat(b.must_not || []).forEach(x => this.dsl(x, doc, false));
          const should = [].concat(b.should || []);
          if (should.length) this.dsl(this.pick(should), doc, true);
          [].concat(b.must || [], b.filter || []).forEach(x => this.dsl(x, doc, true));
          break;
        }
        case 'term':
        case 'match':
        case 'match_phrase':
        case 'match_phrase_prefix':
        case 'fuzzy':
          if (b._index !== undefined && yes)
            this.place(doc, isObj(b._index) ? (b._index.value ?? b._index.query) : b._index);
          for (const [f, v] of Object.entries(b)) {
            const x = isObj(v) ? (v.value ?? v.query) : v;
            if (yes) this.also(doc, f, x);
            else {
              const cur = [].concat(doc[bare(f)] ?? []);
              if (cur.some(y => String(y) === String(x) || /text/.test((this.props[bare(f)] || {}).type)))
                this.not(doc, f);
            }
          }
          break;
        case 'terms':
          for (const [f, v] of Object.entries(b))
            if (Array.isArray(v)) {
              if (yes) this.set(doc, f, this.pick(v));
              else if ([].concat(doc[bare(f)] ?? []).some(y => v.map(String).includes(String(y)))) this.not(doc, f);
            }
          break;
        case 'range':
          for (const [f, v] of Object.entries(b)) this.range(doc, f, v, yes);
          break;
        case 'exists':
          if (yes) {
            const n = bare(b.field);
            if (doc[n] === undefined && n !== '@timestamp') {
              const x = this.random(n);
              if (x !== undefined) doc[n] = x;
            }
          } else delete doc[bare(b.field)];
          break;
        case 'wildcard':
        case 'prefix':
          for (const [f, v] of Object.entries(b)) {
            const x = isObj(v) ? (v.value ?? v.wildcard) : v;
            if (yes) this.set(doc, f, this.glob(k === 'prefix' ? `${x}*` : x));
            else this.not(doc, f);
          }
          break;
        case 'regexp':
          for (const [f, v] of Object.entries(b)) if (yes) this.set(doc, f, this.regexp(isObj(v) ? v.value : v));
          break;
        case 'query_string':
          // Motif sans nom de champ : il porte sur ceux de « fields »
          if (yes && [].concat(b.fields || []).length && !/[^\\]:/.test(String(b.query)) && !/\s/.test(String(b.query)))
            this.set(doc, String([].concat(b.fields)[0]).replace(/\^.*/, ''), this.glob(b.query));
          for (const m of String(b.query).matchAll(
            /([A-Za-z_@][\w.@\\-]*)\s*:\s*\(?\s*("(?:[^"\\]|\\.)*"|[^\s()]+)/g
          )) {
            const f = m[1].replace(/\\/g, '');
            const v = m[2].replace(/^"|"$/g, '');
            if (f === '_exists_') this.dsl({ exists: { field: v } }, doc, yes);
            else if (v === '*') this.dsl({ exists: { field: f } }, doc, yes);
            else if (/^[<>]/.test(v)) {
              const [, o, n] = /^([<>]=?)(.*)$/.exec(v);
              this.range(doc, f, { [{ '>': 'gt', '>=': 'gte', '<': 'lt', '<=': 'lte' }[o]]: Number(n) }, yes);
            } else if (yes) this.set(doc, f, this.glob(v));
          }
          break;
        case 'simple_query_string':
          break;
        case 'multi_match':
          if (yes) for (const f of (b.fields || []).slice(0, 1)) this.set(doc, String(f).replace(/\^.*/, ''), b.query);
          break;
        case 'nested':
        case 'constant_score':
          this.dsl(b.query || b.filter, doc, yes);
          break;
      }
    }
  }
  range(doc, f, v, yes) {
    const n = bare(f);
    const p = this.props[n];
    if (!p || n === '@timestamp' || /^date/.test(p.type)) return;
    if (p.type === 'ip') return yes && this.set(doc, n, String(v.gte ?? v.gt ?? v.lte ?? v.lt));
    let lo = Number(v.gte ?? v.gt ?? NaN);
    let hi = Number(v.lte ?? v.lt ?? NaN);
    if (!yes) [lo, hi] = Number.isNaN(lo) ? [hi + 1, NaN] : [NaN, lo - 1];
    if (Number.isNaN(lo) && Number.isNaN(hi)) return;
    if (Number.isNaN(lo)) lo = hi - Math.max(4, Math.abs(hi) / 2);
    if (Number.isNaN(hi)) hi = lo + Math.max(20, Math.abs(lo) * 3);
    const eps = v.gt !== undefined || v.lt !== undefined ? (hi - lo) / 8 : 0;
    const x = lo + eps + this.r() * (hi - lo - 2 * eps);
    this.set(
      doc,
      n,
      /long|integer|short|byte/.test(p.type)
        ? Math.max(Math.ceil(lo + (v.gt !== undefined ? 1e-9 : 0)), Math.round(x))
        : Math.round(x * 4) / 4 >= lo
          ? Math.round(x * 4) / 4
          : x
    );
  }
  regexp(re) {
    let s = String(re).replace(/^\^|\$$/g, '');
    for (let i = 0; i < 20 && /\([^()]*\)/.test(s); i++)
      s = s.replace(/\((?:\?:|\?i\))?([^()]*)\)([?*+]|\{\d+(?:,\d*)?\})?/g, (_, x) => x.split('|')[0]);
    return s
      .split(/(?<!\\)\|/)[0]
      .replace(/\[\^?([^\]]*)\]([*+?]|\{\d+(?:,\d*)?\})?/g, (_, set) =>
        /a-z/i.test(set) ? 'a' : /0-9/.test(set) ? '4' : set.replace(/\\/g, '')[0] || 'x'
      )
      .replace(/\\d([*+?]|\{\d+(?:,\d*)?\})?/g, '7')
      .replace(/\\[wsS]([*+?]|\{\d+(?:,\d*)?\})?/g, 'w')
      .replace(/(?<!\\)\.([*+?]|\{\d+(?:,\d*)?\})?/g, 'q')
      .replace(/([^\\])[*+?]/g, '$1')
      .replace(/\\(.)/g, '$1');
  }
  // Même chose pour une condition ES|QL ; defs : colonnes posées par EVAL
  esql(e, doc, yes, defs, vars) {
    const busy = new Set();
    const field = x => {
      if (x.t === 'field') {
        const d = defs.get(x.v);
        // EVAL a = TO_STRING(a) : le nom se cherche une seule fois
        if (d && !busy.has(x.v)) {
          busy.add(x.v);
          const f = field(d);
          busy.delete(x.v);
          return f;
        }
        return this.props[x.v] ? x.v : null;
      }
      if (x.t === 'cast') return field(x.a);
      if (
        x.t === 'call' &&
        /^(to_lower|to_upper|to_string|to_long|to_double|to_integer|coalesce|mv_first|mv_last|mv_dedupe|trim|to_ip|to_boolean)$/.test(
          x.name
        )
      )
        return x.args.map(field).find(Boolean) || null;
      return null;
    };
    const lit = x => {
      if (x.t === 'num') return Number(x.v);
      if (x.t === 'str' || x.t === 'bool') return x.v;
      if (x.t === 'param') return [].concat(vars[x.v])[0];
      if (x.t === 'cast') return lit(x.a);
      return undefined;
    };
    if (!e) return;
    switch (e.t) {
      case 'field': {
        const f = field(e);
        if (f && this.props[f].type === 'boolean') doc[f] = yes;
        else if (defs.has(e.v) && defs.get(e.v)) this.esql(defs.get(e.v), doc, yes, defs, vars);
        return;
      }
      case 'not':
        return this.esql(e.a, doc, !yes, defs, vars);
      case 'bin': {
        if (e.op === 'and' || e.op === 'or') {
          const both = (e.op === 'and') === yes;
          if (both) {
            this.esql(e.a, doc, yes, defs, vars);
            this.esql(e.b, doc, yes, defs, vars);
          } else this.esql(this.r() < 0.5 ? e.a : e.b, doc, yes, defs, vars);
          return;
        }
        let [a, b, op] = [e.a, e.b, e.op];
        if (!field(a) && field(b)) [a, b, op] = [b, a, { '<': '>', '<=': '>=', '>': '<', '>=': '<=' }[op] || op];
        const f = field(a);
        const v = lit(b);
        const when = f && /^date/.test(this.props[f].type) ? this.instant(b) : null;
        if (when !== null && yes) {
          if (f !== '@timestamp') doc[f] = new Date(when + (op === '>' ? 1000 : op === '<' ? -1000 : 0)).toISOString();
          return;
        }
        if (!f || v === undefined) {
          // Comparaison de deux champs, ou d’un calcul : au moins, que les champs existent
          for (const x of [a, b])
            if (field(x) && doc[field(x)] === undefined)
              this.esql({ t: 'isnull', a: x, neg: true }, doc, true, defs, vars);
          return;
        }
        if (op === '==' || op === '!=' || op === '=~') {
          if ((op !== '!=') === yes) this.set(doc, f, v);
          else if (doc[f] === undefined || String([].concat(doc[f])[0]) === String(v)) {
            this.set(doc, f, `${f.split('.').pop()}-autre-${this.int(1, 3)}`);
            if (ES_NUM.test(this.props[f].type)) this.set(doc, f, this.int(1, 120));
            if (this.props[f].type === 'boolean') doc[f] = v !== true && v !== 'true';
          }
          return;
        }
        return this.range(doc, f, { [{ '>': 'gt', '>=': 'gte', '<': 'lt', '<=': 'lte' }[op]]: v }, yes);
      }
      case 'in': {
        const f = field(e.a);
        if (!f) return;
        if (yes !== e.neg) this.set(doc, f, lit(this.pick(e.list)));
        else this.not(doc, f);
        return;
      }
      case 'like': {
        const f = field(e.a);
        if (!f) return;
        const p = this.pick(e.list);
        if (yes !== e.neg) this.set(doc, f, e.kind === 'like' ? this.glob(p.v) : this.regexp(p.v));
        else this.not(doc, f);
        return;
      }
      case 'match': {
        const f = field(e.a);
        if (f && yes) this.set(doc, f, lit(e.b));
        return;
      }
      case 'isnull': {
        const f = field(e.a);
        if (!f) return;
        if (e.neg === yes) {
          if (doc[f] === undefined) doc[f] = this.random(f);
        } else delete doc[f];
        return;
      }
      case 'call': {
        // MV_CONTAINS([…], champ) : le champ vaut l’une des valeurs de la liste
        if (e.name === 'mv_contains' && yes && e.args[1] && field(e.args[1])) {
          const x = e.args[0];
          const l = x.t === 'param' ? [].concat(vars[x.v]) : (x.items || []).map(lit);
          const w = l.filter(y => y !== undefined);
          if (w.length) this.set(doc, field(e.args[1]), this.pick(w));
          return;
        }
        const f = e.args[0] && field(e.args[0]);
        if (!f) return;
        const v = e.args[1] && lit(e.args[1]);
        if (!yes) return this.not(doc, f);
        if (e.name === 'starts_with') this.set(doc, f, `${v}${this.pick(['', 'a', '-b'])}`);
        else if (e.name === 'ends_with') this.set(doc, f, `${this.pick(['a', 'b-'])}${v}`);
        else if (e.name === 'contains' || /^match/.test(e.name)) this.set(doc, f, v);
        else if (e.name === 'cidr_match') this.set(doc, f, v);
      }
    }
  }
  // Conditions d’une requête ES|QL avant son premier regroupement, et une condition de mesure ou de CASE au hasard
  scenario(ast, vars, doc) {
    const defs = new Map();
    const wheres = [];
    const some = [];
    const cases = e => {
      if (!e || typeof e !== 'object') return;
      if (e.t === 'call' && e.name === 'case')
        e.args.forEach((x, i) => i % 2 === 0 && i < e.args.length - 1 && some.push([x, new Map(defs)]));
      for (const x of [e.a, e.b, ...(e.args || []), ...(e.list || [])]) if (x) cases(x);
    };
    const list = ast.commands.slice(1).flatMap(c => (c.cmd === 'fork' ? this.pick(c.branches) : [c]));
    for (const c of list) {
      if (c.cmd === 'where') wheres.push([c.e, new Map(defs)]);
      else if (c.cmd === 'eval')
        for (const i of c.items) {
          cases(i.e);
          defs.set(i.as || i.text, i.e);
        }
      else if (c.cmd === 'rename') c.items.forEach(r => defs.set(r.to, { t: 'field', v: r.from }));
      else if (c.cmd === 'stats' || c.cmd === 'inline') {
        for (const i of c.items) {
          cases(i.e);
          if (i.where) some.push([i.where, new Map(defs)]);
        }
        c.by.forEach(i => cases(i.e));
        if (c.cmd === 'stats') {
          // Après le regroupement, seules les clés viennent encore des documents
          for (const i of c.items) defs.set(i.as || i.text, { t: 'num', v: 0 });
          for (const i of c.by) if (i.as || i.e.t !== 'field') defs.set(i.as || i.text, i.e);
        }
      }
    }
    if (some.length && this.r() < 0.8) {
      const [e, d] = this.pick(some);
      this.esql(e, doc, true, d, vars);
    }
    for (const [e, d] of wheres) this.esql(e, doc, true, d, vars);
  }
  // Un filtre d’agrégation au hasard, à chaque niveau
  branches(aggs, doc) {
    for (const d of Object.values(aggs || {})) {
      if (!isObj(d)) continue;
      if (d.filters) {
        const l = Object.values(d.filters.filters || {});
        if (l.length) this.dsl(this.pick(l), doc, true);
      }
      if (d.filter && this.r() < 0.5) this.dsl(d.filter, doc, true);
      // Top N réduit à une liste de valeurs : le document en porte une, une fois sur deux
      if (d.terms && Array.isArray(d.terms.include) && this.r() < 0.5)
        this.set(doc, d.terms.field, this.pick(d.terms.include));
      if (d.range && Array.isArray(d.range.ranges)) {
        const x = this.pick(d.range.ranges);
        if (x) this.range(doc, d.range.field, { gte: x.from, lt: x.to }, true);
      }
      if (d.aggs) this.branches(d.aggs, doc);
    }
  }
}
