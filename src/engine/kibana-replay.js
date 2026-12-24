/* Passerelle — moteur : un panneau rejoué sur Elasticsearch comme Kibana le fait, réponse mise en lignes */
import { clone, isObj } from './base.js';
import { boardColumn } from './board.js';
import { rawAlias } from './dsl.js';
import { eqBucketRows, eqEsEstimate, eqLeafMetrics } from './equivalence.js';
import { tableRows } from './kibana-table.js';

/*
 * kibanaReplay(q, dsl, search, opts) → { rows } ou { error }
 *   q       requête d’un panneau (kibanaBoard) : q.view dit ce que Kibana ajoute, q.shape comment il l’affiche
 *   dsl     la requête, sa période déjà fixée
 *   search  (dsl) → { status, body } sur Elasticsearch
 *   opts    { from, to } en millisecondes ; integer(champ) : le champ est-il entier ?
 *
 * Dans l’ordre de Kibana : le pas d’un histogramme de nombres (il lit d’abord le minimum et le maximum), la requête, une
 * requête de plus par groupe « Autre », puis les colonnes calculées.
 */
const failed = r => {
  const e = (r.body && r.body.error) || {};
  const root = (e.root_cause && e.root_cause[0]) || e;
  return { error: `HTTP ${r.status} : ${root.reason || root.type || JSON.stringify(r.body).slice(0, 200)}` };
};
// Pas automatique d’un histogramme de nombres (histogram_calculate_interval.ts de Kibana)
export function histogramStep(min, max, maxBars, integer) {
  const diff = max - min;
  if (!diff) return 1;
  if (diff < maxBars && integer) return 1;
  const low = 10 ** Math.floor(Math.log10(diff / maxBars));
  const bars = diff / low;
  if (bars <= maxBars) return low;
  return bars / 2 <= maxBars ? low * 2 : bars / 5 <= maxBars ? low * 5 : low * 10;
}
// Documents d’un groupe, dans la requête du groupe « Autre » d’un niveau plus profond
function bucketFilter(def, key, bucket) {
  if (bucket.__filter) return bucket.__filter;
  if (def.terms) {
    if (def.terms.missing !== undefined && key === def.terms.missing)
      return { bool: { must_not: [{ exists: { field: def.terms.field } }] } };
    return { match_phrase: { [def.terms.field]: bucket.key_as_string !== undefined ? bucket.key_as_string : key } };
  }
  if (def.multi_terms)
    return { bool: { filter: def.multi_terms.terms.map((t, i) => ({ match_phrase: { [t.field]: bucket.key[i] } })) } };
  if (def.filters) return def.filters.filters[key];
  if (def.date_histogram) {
    const step = stepOf(def.date_histogram);
    return {
      range: {
        [def.date_histogram.field]: {
          gte: new Date(bucket.key).toISOString(),
          lt: new Date(bucket.key + step(bucket.key)).toISOString(),
          format: 'strict_date_optional_time'
        }
      }
    };
  }
  if (def.histogram)
    return { range: { [def.histogram.field]: { gte: bucket.key, lt: bucket.key + def.histogram.interval } } };
  if (def.range)
    return {
      range: {
        [def.range.field]: Object.assign(
          {},
          bucket.from === undefined ? {} : { gte: bucket.from },
          bucket.to === undefined ? {} : { lt: bucket.to }
        )
      }
    };
  return { match_all: {} };
}
const UNIT_MS = { ms: 1, s: 1000, m: 60000, h: 3600000, d: 86400000, w: 604800000 };
function stepOf(h) {
  const m = /^(\d+)(ms|s|m|h|d|w|M|q|y)$/.exec(String(h.fixed_interval || h.calendar_interval || '1h'));
  const [n, u] = [+m[1], m[2]];
  if (UNIT_MS[u]) return () => n * UNIT_MS[u];
  const months = n * { M: 1, q: 3, y: 12 }[u];
  return t => {
    const d = new Date(t);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1) - Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  };
}
const kindOf = def => Object.keys(def).find(k => k !== 'aggs');

export async function kibanaReplay(q, bound, search, opts) {
  const view = q.view || {};
  const dsl = clone(bound);
  const sh = q.shape || {};
  const names = sh.path || (sh.dims || []).map(d => d.name);
  // Définition de chaque niveau, de l’extérieur vers l’intérieur
  const defs = [];
  for (let at = dsl.aggs, i = 0; i < names.length && at; i++) {
    defs.push(at[names[i]]);
    at = (at[names[i]] || {}).aggs;
  }
  for (const [name, s] of Object.entries(view.steps || {})) {
    const def = defs[names.indexOf(name)];
    if (!def) continue;
    const r = await search({
      size: 0,
      query: dsl.query,
      ...(dsl.runtime_mappings && { runtime_mappings: dsl.runtime_mappings }),
      aggs: { bas: { min: { field: s.field } }, haut: { max: { field: s.field } } }
    });
    if (r.status !== 200) return failed(r);
    const { bas, haut } = r.body.aggregations;
    def.histogram.interval = histogramStep(bas.value, haut.value, s.maxBars, opts.integer(s.field));
  }
  const main = await search(dsl);
  if (main.status !== 200) return failed(main);
  const body = clone(main.body);
  for (const [level, name] of names.entries()) {
    const other = (view.other || {})[name];
    if (!other) continue;
    const def = defs[level];
    const body0 = def.terms || def.multi_terms;
    const filters = {};
    const targets = new Map();
    let rest = 0;
    (function walk(aggs, i, path, key) {
      const a = aggs && aggs[names[i]];
      if (!a) return;
      const list = Array.isArray(a.buckets) ? a.buckets.map(b => [b.key, b]) : Object.entries(a.buckets || {});
      if (i < level) {
        for (const [k, b] of list)
          walk(b, i + 1, [...path, bucketFilter(defs[i], k, b)], `${key}/${b.key === undefined ? k : b.key}`);
        return;
      }
      if (!list.length) return;
      rest += a.sum_other_doc_count || 0;
      const missing = def.terms ? def.terms.missing : undefined;
      const fields = def.terms ? [def.terms.field] : def.multi_terms.terms.map(t => t.field);
      const must = path.slice();
      if (missing === undefined || list.some(([k]) => k === missing))
        must.push(...fields.map(f => ({ exists: { field: f } })));
      filters[key || '/'] = {
        bool: {
          filter: must,
          must_not: list
            .filter(([k]) => missing === undefined || k !== missing)
            .map(([k, b]) => bucketFilter(def, k, b))
        }
      };
      targets.set(key || '/', a.buckets);
    })(body.aggregations, 0, [], '');
    if (!rest) continue;
    const r = await search({
      size: 0,
      query: dsl.query,
      ...(dsl.runtime_mappings && { runtime_mappings: dsl.runtime_mappings }),
      aggs: { autre: { filters: { filters }, ...(def.aggs && { aggs: def.aggs }) } }
    });
    if (r.status !== 200) return failed(r);
    for (const [key, b] of Object.entries(r.body.aggregations.autre.buckets)) {
      if (!b.doc_count) continue;
      const label = body0.terms ? body0.terms.map((_, i) => (i ? '' : other.label)) : other.label;
      targets.get(key).push(Object.assign({}, b, { key: label, __filter: filters[key] }));
    }
  }
  const estimate = eqEsEstimate(main.body.aggregations);
  const total = body.hits && isObj(body.hits.total) ? body.hits.total.value : 0;
  const raw = names.length
    ? eqBucketRows(body.aggregations || {}, dsl.aggs, names)
    : [{ keys: {}, doc_count: total, m: eqLeafMetrics(body.aggregations || {}, dsl.aggs || {}) }];
  // Un regroupement par plusieurs champs a une clé par champ : les calculs en veulent une seule, sous son nom
  const joint = names.filter((n, i) => defs[i].multi_terms);
  const rows = raw.map(r =>
    Object.assign(
      {},
      r.keys,
      labels(r, defs, names),
      Object.fromEntries(
        joint.map(n => [
          n,
          Object.entries(r.keys)
            .filter(([k]) => k.startsWith(`${n}_`))
            .map(([, v]) => v)
            .join('\u0001')
        ])
      ),
      { doc_count: r.doc_count },
      r.m
    )
  );
  if (!view.table) return { rows, estimate };
  const t = view.table;
  const date = t.date ? defs[names.indexOf(t.date)] : null;
  const step = date ? stepOf(date.date_histogram) : () => opts.to - opts.from;
  // Nombre de tranches de l’histogramme sous chaque groupe qui le contient, vides comprises
  const sizes = new Map();
  if (date)
    (function walk(aggs, i, keys) {
      const list = Object.entries((aggs && aggs[names[i]] && aggs[names[i]].buckets) || {});
      if (names[i] === t.date) sizes.set(JSON.stringify(keys), list.length);
      else
        for (const [k, b] of list)
          walk(b, i + 1, [...keys, joint.includes(names[i]) ? [].concat(b.key).join('\u0001') : (b.key ?? k)]);
    })(body.aggregations, 0, []);
  const out = tableRows(
    rows.map(r => Object.assign({}, r, { read: path => boardColumn(r, path) })),
    t,
    {
      from: opts.from,
      to: opts.to,
      now: opts.now || Date.now(),
      step,
      steps: keys => sizes.get(JSON.stringify(keys)) ?? 2
    }
  );
  const lines = out.map(r => {
    const line = {};
    for (const k of Object.keys(r)) if (k !== 'read' && !/^c\d+$/.test(k)) line[k] = r[k];
    for (const { id, name } of t.show) line[rawAlias(name)] = r[id];
    return line;
  });
  return { estimate, rows: (t.folds || []).reduce((l, f) => foldLines(l, f, t, joint), lines) };
}
// Groupes repliés (« Collapse by ») : les lignes de même clé réunies, dans l’ordre de leur première apparition
function foldLines(lines, { fn, by }, table, joint) {
  const isKey = k => by.some(n => k === n || (joint.includes(n) && k.startsWith(`${n}_`)));
  const names = table.show.map(x => rawAlias(x.name));
  const groups = new Map();
  for (const l of lines) {
    const key = JSON.stringify(by.map(n => l[n] ?? null));
    if (!groups.has(key))
      groups.set(key, { head: Object.fromEntries(Object.entries(l).filter(([k]) => isKey(k))), all: [] });
    groups.get(key).all.push(l);
  }
  return [...groups.values()].map(({ head, all }) => {
    const row = Object.assign({}, head);
    for (const n of names) {
      const v = all
        .map(l => l[n])
        .filter(x => x !== null && x !== undefined)
        .map(Number);
      const sum = v.reduce((a, b) => a + b, 0);
      row[n] = !v.length ? null : fn === 'sum' ? sum : fn === 'avg' ? sum / v.length : Math[fn](...v);
    }
    return row;
  });
}
// Clés telles que Kibana les écrit : « true » et non 1 pour un booléen
function labels(r, defs, names) {
  const out = {};
  names.forEach((n, i) => {
    if (kindOf(defs[i]) === 'terms' && r.labels && r.labels[n] !== undefined && /^(true|false)$/.test(r.labels[n]))
      out[n] = r.labels[n];
  });
  return out;
}
