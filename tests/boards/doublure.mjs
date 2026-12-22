/*
 * Doublure d’Elasticsearch : la petite part de _search qu’emploie l’exemple Kibana, calculée ici sur les documents du
 * banc. Elle sert aux essais sans Docker et ne prouve rien sur Elasticsearch : la preuve vient de la CI, qui joue le même
 * banc contre les vraies versions. Tout ce qu’elle ne connaît pas lève une erreur, plutôt que de rendre un résultat faux.
 */
const UNIT = { s: 1e3, m: 6e4, h: 36e5, d: 864e5 };
const ms = v => {
  if (typeof v === 'number') return v;
  const [, iso, sign, n, u] = /^([^|]+)(?:\|\|([+-])(\d+)([smhd]))?$/.exec(v) || [];
  const t = Date.parse(iso) + (sign ? (sign === '-' ? -1 : 1) * n * UNIT[u] : 0);
  if (Number.isNaN(t)) throw new Error(`doublure : date ${v} inconnue`);
  return t;
};
const words = s =>
  String(s)
    .toLowerCase()
    .match(/[\p{L}\p{N}_]+/gu) || [];
const one = o => Object.entries(o)[0];

function matcher(q) {
  if (!q) return () => true;
  const [type, body] = one(q);
  const all = l => [].concat(l || []).map(matcher);
  switch (type) {
    case 'match_all':
      return () => true;
    case 'bool': {
      const must = all(body.must).concat(all(body.filter));
      const not = all(body.must_not);
      const should = all(body.should);
      const min =
        body.minimum_should_match === undefined ? (must.length || !should.length ? 0 : 1) : body.minimum_should_match;
      return d => must.every(f => f(d)) && !not.some(f => f(d)) && should.filter(f => f(d)).length >= min;
    }
    case 'term':
    case 'match':
    case 'match_phrase': {
      const [f, v] = one(body);
      const x = v !== null && typeof v === 'object' ? (v.value ?? v.query) : v;
      if (f !== 'message') return d => String(d[f]) === String(x);
      const w = words(x);
      return d => {
        const l = words(d[f]);
        if (type === 'match') return w.some(y => l.includes(y));
        return l.some((_, i) => w.every((y, j) => l[i + j] === y));
      };
    }
    case 'terms': {
      const [f, l] = one(body);
      return d => l.map(String).includes(String(d[f]));
    }
    case 'range': {
      const [f, r] = one(body);
      const c = f === '@timestamp' ? ms : Number;
      return d =>
        d[f] !== undefined &&
        (r.gte === undefined || c(d[f]) >= c(r.gte)) &&
        (r.gt === undefined || c(d[f]) > c(r.gt)) &&
        (r.lte === undefined || c(d[f]) <= c(r.lte)) &&
        (r.lt === undefined || c(d[f]) < c(r.lt));
    }
    case 'exists':
      return d => d[body.field] !== undefined;
    case 'query_string':
      if (body.query === '*') return () => true;
  }
  throw new Error(`doublure : requête ${type} inconnue`);
}
const step = b => {
  const [, n, u] = /^(\d+)([smhd])$/.exec(b.fixed_interval || b.calendar_interval);
  return n * UNIT[u];
};
// Rang d’un centile : (n − 1) · q depuis Elasticsearch 8, n · q − ½ avant (posé à chaque recherche, tout est synchrone)
let since8 = false;
function metric(type, b, docs) {
  const vals = docs.map(d => d[b.field]).filter(v => v !== undefined);
  switch (type) {
    case 'avg':
      return { value: vals.length ? vals.reduce((a, x) => a + x, 0) / vals.length : null };
    case 'sum':
      return { value: vals.reduce((a, x) => a + x, 0) };
    case 'min':
      return { value: vals.length ? Math.min(...vals) : null };
    case 'max':
      return { value: vals.length ? Math.max(...vals) : null };
    case 'cardinality':
      return { value: new Set(vals).size };
    case 'percentiles': {
      const s = vals.slice().sort((x, y) => x - y);
      const at = p => {
        const rank = since8 ? (p / 100) * (s.length - 1) : (p / 100) * s.length - 0.5;
        const i = Math.max(0, Math.min(s.length - 1, rank));
        return s.length ? s[Math.floor(i)] + (s[Math.ceil(i)] - s[Math.floor(i)]) * (i % 1) : null;
      };
      return { values: Object.fromEntries(b.percents.map(p => [Number(p).toFixed(1), at(p)])) };
    }
    case 'top_metrics': {
      const last = docs.reduce((a, d) => (!a || d['@timestamp'] >= a['@timestamp'] ? d : a), null);
      const f = b.metrics[0].field;
      return { top: last ? [{ sort: [last['@timestamp']], metrics: { [f]: last[f] } }] : [] };
    }
  }
  return null;
}
function aggregate(aggs, docs, parent) {
  const out = {};
  const pipes = [];
  for (const [name, def] of Object.entries(aggs || {})) {
    const type = Object.keys(def).find(k => k !== 'aggs');
    const b = def[type];
    const bucket = (key, l, extra, ctx) =>
      Object.assign({ key, doc_count: l.length }, extra, aggregate(def.aggs, l, ctx));
    const m = metric(type, b, docs);
    if (m) out[name] = m;
    else if (type === 'rate') out[name] = { value: docs.length / (parent.step / UNIT[b.unit[0]]) };
    else if (type === 'bucket_script') pipes.push([name, b]);
    else if (type === 'filter')
      out[name] = Object.assign(bucket(undefined, docs.filter(matcher(b))), { key: undefined });
    else if (type === 'filters')
      out[name] = {
        buckets: Object.fromEntries(
          Object.entries(b.filters).map(([k, q]) => {
            const { key: _, ...rest } = bucket(k, docs.filter(matcher(q)));
            return [k, rest];
          })
        )
      };
    else if (type === 'range')
      out[name] = {
        buckets: b.ranges.map(r =>
          bucket(
            r.key,
            docs.filter(
              d => (r.from === undefined || d[b.field] >= r.from) && (r.to === undefined || d[b.field] < r.to)
            ),
            { from: r.from, to: r.to }
          )
        )
      };
    else if (type === 'date_histogram') {
      const s = step(b);
      const by = new Map();
      for (const d of docs) {
        const k = Math.floor(ms(d[b.field]) / s) * s;
        if (!by.has(k)) by.set(k, []);
        by.get(k).push(d);
      }
      if (b.min_doc_count === 0) {
        const ks = [...by.keys()].concat(
          b.extended_bounds
            ? [ms(b.extended_bounds.min), ms(b.extended_bounds.max)].map(x => Math.floor(x / s) * s)
            : []
        );
        for (let k = Math.min(...ks); k <= Math.max(...ks); k += s) if (!by.has(k)) by.set(k, []);
      }
      out[name] = {
        buckets: [...by.keys()]
          .sort((x, y) => x - y)
          .map(k => bucket(k, by.get(k), { key_as_string: new Date(k).toISOString() }, { step: s }))
      };
    } else if (type === 'terms') {
      const by = new Map();
      for (const d of docs) if (d[b.field] !== undefined) by.set(d[b.field], (by.get(d[b.field]) || []).concat(d));
      const [path, dir] = one(b.order || { _count: 'desc' });
      const val = x => (path === '_count' ? x.doc_count : path === '_key' ? x.key : x[path].value);
      const sign = dir === 'desc' ? -1 : 1;
      const list = [...by].map(([k, l]) => bucket(k, l, null, parent));
      list.sort((x, y) => (val(x) === val(y) ? (x.key < y.key ? -1 : 1) : (val(x) < val(y) ? -1 : 1) * sign));
      out[name] = { doc_count_error_upper_bound: 0, sum_other_doc_count: 0, buckets: list.slice(0, b.size || 10) };
    } else throw new Error(`doublure : agrégation ${type} inconnue`);
  }
  for (const [name, b] of pipes) {
    const params = Object.fromEntries(
      Object.entries(b.buckets_path).map(([k, p]) => [
        k,
        p === '_count' ? docs.length : /\._count$/.test(p) ? out[p.slice(0, -7)].doc_count : out[p].value
      ])
    );
    // Les scripts de l’exemple : quatre opérations, un ternaire. Rien d’autre n’est évalué
    if (!/^[\s\d.+\-*/()<>?:]*(params\.\w+[\s\d.+\-*/()<>?:]*)+$/.test(b.script))
      throw new Error(`doublure : script ${b.script}`);
    out[name] = { value: new Function('params', `return ${b.script}`)(params) };
  }
  return out;
}
export function doublure(docs, o) {
  return dsl => {
    since8 = !!(o && o.es8);
    const l = docs.filter(matcher(dsl.query));
    const [sort] = [].concat(dsl.sort || []);
    const hits = l.slice();
    if (sort && one(sort)[1].order === 'desc') hits.reverse();
    return {
      status: 200,
      body: {
        timed_out: false,
        _shards: { failed: 0 },
        hits: {
          total: { value: l.length, relation: 'eq' },
          hits: hits.slice(0, dsl.size ?? 10).map(d => ({ _source: d }))
        },
        aggregations: dsl.aggs ? aggregate(dsl.aggs, l, {}) : undefined
      }
    };
  };
}
