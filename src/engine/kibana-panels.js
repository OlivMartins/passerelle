/* Passerelle — moteur : panneaux Kibana hors Visualize et Lens (cartes, Vega, contenu libre, liens, apprentissage) */
import { isObj } from './base.js';
import { GEO_NAME } from './dsl.js';
import { esqlSource } from './esql.js';
import { parseHJSON } from './hjson.js';
import { fr } from '../i18n/index.js';

/*
 * Ces panneaux portent eux aussi des requêtes : une carte en a une par couche, une spécification Vega une par source de
 * données, un panneau de contenu libre une ou plusieurs requêtes ES|QL. Elles sont reconstruites ici comme Kibana les
 * envoie, puis passent par la même traduction et la même comparaison que les autres.
 *
 * kit : les outils de kibana.js (makeEntry, addQuery, kbEnv, envFor, searchBody, queryDSL, filterDSL, refOf, missingView).
 */
const dec = v => {
  if (typeof v !== 'string') return v;
  try {
    return JSON.parse(v);
  } catch {
    return null;
  }
};
const entryOf = (kit, type, o, opts, kind) =>
  kit.makeEntry(type, opts.key || o.id, opts.title || o.attributes.title, {
    kind,
    parent: opts.parent || null,
    byValue: !!opts.parent
  });

/* ---------- Cartes ---------- */
// Finesse de la grille selon le zoom de la carte (es_geo_grid_source.tsx de Kibana)
const TILE = { COARSE: 2, FINE: 3, MOST_FINE: 4, SUPER_FINE: 8 };
const HEX = { COARSE: 2, FINE: 5, MOST_FINE: 5, SUPER_FINE: 8 };
// Précision H3 qui correspond à un zoom (GridAggregation d’Elasticsearch)
const H3_BY_ZOOM = [
  0, 0, 0, 1, 1, 2, 2, 3, 3, 3, 4, 4, 5, 6, 6, 7, 8, 9, 9, 10, 11, 11, 12, 13, 14, 14, 15, 15, 15, 15
];
const NO_DATA = /^(EMS_TMS|KIBANA_TILEMAP|WMS|TMS|MVT_SINGLE_LAYER|XYZ_TMS|EMS_XYZ|WMS_SOURCE)/;
const COUNTRY_KEYS = { iso2: 'iso2', iso3: 'iso3', name: 'name', world_countries: 'iso2' };
const lonely = f => (f && f.type === 'STATIC' && f.options && f.options.color) || null;

function layerMetrics(list) {
  const aggs = {};
  const values = [];
  for (const m of [].concat(list || []).filter(isObj)) {
    if (m.type === 'count' || !m.field) {
      if (!values.some(v => v.path === '_count')) values.push({ path: '_count', label: m.label || fr`Documents` });
      continue;
    }
    const type = { unique_count: 'cardinality', percentile: 'percentiles' }[m.type] || m.type;
    const name = `${type}_of_${m.field}`.replace(/[[\]>]/g, '_');
    const p = m.percentile || 95;
    aggs[name] = { [type]: Object.assign({ field: m.field }, type === 'percentiles' && { percents: [p] }) };
    values.push({
      path: name,
      label: m.label || `${m.type} (${m.field})`,
      ...((type === 'cardinality' || type === 'percentiles') && { approx: true })
    });
  }
  if (!values.length) values.push({ path: '_count', label: fr`Documents` });
  return { aggs, values };
}
// Couches posées à plat : un groupe range ses couches par parent, et ne lit rien lui-même
const layersOf = a =>
  [].concat(dec(a.layerListJSON) || a.layerList || a.layers || []).filter(l => isObj(l) && l.type !== 'LAYER_GROUP');

export function analyzeMap(o, ctx, opts, kit) {
  opts = opts || {};
  const a = o.attributes || {};
  const e = entryOf(kit, 'map', o, opts, 'Maps');
  const base = kit.kbEnv(ctx, null, opts.defaultRange);
  base.issues = e.issues;
  const state = dec(a.mapStateJSON) || a.mapState || {};
  // Le panneau garde son propre cadrage et les couches qu’on y a masquées ; la carte, sa requête et ses filtres
  const view = opts.config || {};
  const zoom = [(view.mapCenter || {}).zoom, state.zoom].map(Number).find(Number.isFinite) ?? 1.5;
  const hiddenLayers = new Set([].concat(view.hiddenLayers || []));
  const mine = {
    queries: isObj(state.query) && state.query.query ? [state.query] : [],
    filters: [].concat(state.filters || []).filter(isObj)
  };
  const layers = layersOf(a);
  let drawn = 0;
  let countries = false;
  layers.forEach((l, i) => {
    const s = l.sourceDescriptor || l.source || {};
    const joins = (l.joins || []).filter(j => isObj(j) && isObj(j.right));
    if (!s.type || NO_DATA.test(s.type)) return;
    const title = l.label || fr`Couche ${i + 1}`;
    const props = (l.style && l.style.properties) || {};
    const look = {
      color: lonely(props.fillColor) || lonely(props.lineColor) || null,
      label: title,
      hidden: l.visible === false || hiddenLayers.has(l.id)
    };
    const viewFor = x => {
      const ref = x.indexPatternRefName ? kit.refOf(o, x.indexPatternRefName, opts.prefix) : null;
      const id = (ref && ref.id) || x.indexPatternId;
      const view = id ? ctx.views.get(id) : null;
      if (id && !view) e.issues.push(kit.missingView(id));
      return kit.envFor(base, view || null);
    };
    // Requête d’une source : son filtre, ceux du tableau de bord et la période, chacun selon les réglages de la couche
    const ask = (x, geo, extra, more) => {
      const env = viewFor(x);
      const all = x.applyGlobalQuery !== false;
      const own = [x.whereQuery, ...(all ? mine.queries : []), l.query, s.query !== l.query && x === s ? s.query : null]
        .filter(q => isObj(q) && q.query)
        .map(q => kit.queryDSL(q, env, e.issues));
      const body = kit.searchBody(env, {
        queries: (all ? opts.queries || [] : []).concat(own),
        filters: (all
          ? (opts.filters || []).concat(mine.filters.map(f => kit.filterDSL(f, e.issues)).filter(Boolean))
          : []
        ).concat(geo.map(f => ({ exists: { field: f } }))),
        noTime: x.applyGlobalTime === false,
        extra
      });
      kit.addQuery(e, Object.assign({ title, pattern: env.pattern, dsl: body }, more), ctx.cfg, null, ctx.board);
      drawn++;
    };
    const { aggs, values } = layerMetrics(s.metrics);
    if (s.type === 'ES_GEO_GRID') {
      const hex = s.requestType === 'hex';
      const level = Math.min(Math.ceil(zoom) + ((hex ? HEX : TILE)[s.resolution] || 2), 29);
      const at = { path: 'gridCentroid', label: fr`Position`, geo: true };
      const kind = s.requestType === 'heatmap' || l.type === 'HEATMAP' ? 'heat' : 'grid';
      ask(
        s,
        [s.geoField],
        {
          size: 0,
          aggs: {
            gridSplit: {
              [hex ? 'geohex_grid' : 'geotile_grid']: {
                field: s.geoField,
                precision: hex ? H3_BY_ZOOM[level] : level,
                size: 65535
              },
              aggs: Object.assign({ gridCentroid: { geo_centroid: { field: s.geoField } } }, aggs)
            }
          }
        },
        {
          shape: {
            dims: [{ name: 'gridSplit', kind: 'category', label: fr`Zone` }],
            values: values.concat(at),
            map: Object.assign({ kind, at: 'gridCentroid' }, look)
          }
        }
      );
    } else if (s.type === 'ES_PEW_PEW') {
      ask(
        s,
        [s.destGeoField, s.sourceGeoField],
        {
          size: 0,
          aggs: {
            destSplit: {
              terms: {
                script: { source: `doc['${s.destGeoField}'].value.toString()`, lang: 'painless' },
                order: { _count: 'desc' },
                size: 100
              },
              aggs: {
                sourceGrid: {
                  geotile_grid: { field: s.sourceGeoField, precision: Math.min(Math.ceil(zoom) + 2, 29), size: 500 },
                  aggs: Object.assign({ sourceCentroid: { geo_centroid: { field: s.sourceGeoField } } }, aggs)
                }
              }
            }
          }
        },
        {
          shape: {
            dims: [
              { name: 'destSplit', kind: 'category', label: fr`Destination`, point: true },
              { name: 'sourceGrid', kind: 'category', label: fr`Zone source` }
            ],
            values: values.concat({ path: 'sourceCentroid', label: fr`Position source`, geo: true }),
            map: Object.assign({ kind: 'flow', at: 'sourceCentroid', to: 'destSplit' }, look)
          }
        }
      );
    } else if (s.type === 'ES_GEO_LINE') {
      if (!s.splitField) {
        e.issues.push({
          kind: 'todo',
          label: fr`carte, couche « ${title} »`,
          detail: fr`Les tracés par série temporelle (time_series) ne sont pas traduits : choisissez le champ qui identifie chaque entité.`
        });
        return;
      }
      ask(
        s,
        [s.geoField],
        {
          size: 0,
          aggs: {
            tracks: {
              terms: { field: s.splitField, size: 250 },
              aggs: Object.assign(
                { path: { geo_line: { point: { field: s.geoField }, sort: { field: s.sortField } } } },
                aggs
              )
            }
          }
        },
        {
          shape: {
            dims: [{ name: 'tracks', kind: 'category', label: s.splitField }],
            values: values.concat({ path: 'path', label: fr`Tracé`, geo: true }),
            map: Object.assign({ kind: 'path', at: 'path' }, look)
          }
        }
      );
    } else if (s.type === 'ES_SEARCH') {
      const fields = [
        ...new Set([
          s.geoField,
          ...(s.tooltipProperties || []),
          ...Object.values(props).map(
            p =>
              p &&
              p.type === 'DYNAMIC' &&
              p.options &&
              p.options.field &&
              p.options.field.origin === 'source' &&
              p.options.field.name
          )
        ])
      ].filter(Boolean);
      const latest = s.scalingType === 'TOP_HITS' && s.topHitsSplitField;
      const sort = s.sortField ? [{ [s.sortField]: { order: s.sortOrder || 'desc' } }] : null;
      const shown = { docs: fields, geo: [s.geoField], map: Object.assign({ kind: 'docs', at: s.geoField }, look) };
      if (latest) {
        // Les derniers documents de chaque entité
        const hits = Object.assign({ size: +s.topHitsSize || 1, _source: fields }, sort && { sort });
        ask(
          s,
          [s.geoField],
          {
            size: 0,
            aggs: {
              entitySplit: {
                terms: { field: s.topHitsSplitField, size: 10000 },
                aggs: { entityHits: { top_hits: hits } }
              }
            }
          },
          { shape: Object.assign(shown, { top: ['entitySplit', 'entityHits'] }) }
        );
      } else ask(s, [s.geoField], Object.assign({ size: 10000, _source: fields }, sort && { sort }), { shape: shown });
    } else if (s.type === 'ESQL') {
      const env = kit.envFor(base, null);
      const body = kit.searchBody(
        Object.assign({}, env, { timeField: s.narrowByGlobalTime === false ? null : s.dateField || '@timestamp' }),
        {
          queries: s.narrowByGlobalSearch === false ? [] : opts.queries || [],
          filters: s.narrowByGlobalSearch === false ? [] : opts.filters || []
        }
      );
      kit.addQuery(
        e,
        {
          title,
          esql: s.esql,
          pattern: esqlSource(s.esql),
          filter: body.query || null,
          vars: opts.vars || {},
          shape: {
            esql: true,
            dims: [],
            values: [],
            all: true,
            map: Object.assign({ kind: 'docs', at: s.geoField }, look)
          }
        },
        ctx.cfg,
        null,
        ctx.board
      );
      drawn++;
    } else if (s.type !== 'EMS_FILE' && s.type !== 'GEOJSON_FILE')
      e.issues.push({
        kind: 'todo',
        label: fr`carte, couche « ${title} »`,
        detail: fr`Source de carte ${s.type} sans traduction automatique : à recréer.`
      });
    // Jointures : les zones d’un fond de carte, coloriées par une mesure d’Elasticsearch
    for (const j of joins) {
      const r = j.right;
      if (r.type !== 'ES_TERM_SOURCE') {
        e.issues.push({
          kind: 'todo',
          label: fr`carte, couche « ${title} »`,
          detail: fr`Jointure ${r.type || ''} sans traduction automatique : à recréer.`
        });
        continue;
      }
      const m = layerMetrics(r.metrics);
      const by = /countries/.test(String(s.id)) ? COUNTRY_KEYS[j.leftField] || null : null;
      ask(
        Object.assign({}, r),
        [],
        {
          size: 0,
          aggs: {
            join: Object.assign(
              { terms: { field: r.term, size: r.size || 65535 } },
              Object.keys(m.aggs).length && { aggs: m.aggs }
            )
          }
        },
        {
          shape: {
            dims: [{ name: 'join', kind: 'category', label: r.term }],
            values: m.values,
            map: Object.assign({ kind: 'area', by }, look)
          }
        }
      );
    }
    if (s.type === 'EMS_FILE' && !joins.length) countries = true;
  });
  if (drawn)
    e.issues.push({
      kind: 'info',
      label: fr`cadrage de la carte`,
      detail: fr`Kibana ne demande que ce que montre la fenêtre de la carte, et affine la grille quand on zoome. La requête traduite porte sur le monde entier, au zoom enregistré (${zoom}).`
    });
  else if (countries || !layers.length || !e.issues.length)
    e.issues.push({
      kind: 'info',
      label: fr`carte sans données`,
      detail: fr`Aucune couche de cette carte ne lit Elasticsearch : il n’y a pas de requête à traduire.`
    });
  return [e];
}

/* ---------- Vega ---------- */
// Repères que Kibana remplace dans une requête Vega (es_query_parser.ts)
const CLAUSE = /^%dashboard_context-(must|filter|must_not)_clause%$/;
function vegaBody(v, ctxQuery, step) {
  if (Array.isArray(v))
    return v.flatMap(x => {
      const m = typeof x === 'string' && CLAUSE.exec(x);
      if (!m) return [vegaBody(x, ctxQuery, step)];
      const b = (ctxQuery && ctxQuery.bool) || {};
      return m[1] === 'must' ? [] : [].concat(b[m[1]] || []);
    });
  if (!isObj(v)) return v;
  if ('%timefilter%' in v) {
    const w = v['%timefilter%'];
    if (w === 'min') return '{{time_from}}';
    if (w === 'max') return '{{time_to}}';
    return { gte: '{{time_from}}', lte: '{{time_to}}' };
  }
  if ('%autointerval%' in v) return step;
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, vegaBody(x, ctxQuery, step)]));
}
// Sources de données d’une spécification, où qu’elles soient (data, layer, transform.lookup.from.data…)
function vegaSources(spec) {
  const out = [];
  (function walk(x, name) {
    if (Array.isArray(x)) {
      x.forEach(y => walk(y, name));
      return;
    }
    if (!isObj(x)) return;
    const own = typeof x.name === 'string' ? x.name : name;
    if (isObj(x.url)) out.push({ name: own, url: x.url });
    for (const [k, y] of Object.entries(x)) if (k !== 'url' && k !== 'values') walk(y, own);
  })(spec, null);
  return out;
}
const METRIC_LABEL = d => {
  const t = Object.keys(d).find(k => k !== 'aggs' && k !== 'aggregations' && k !== 'meta');
  return isObj(d[t]) && d[t].field ? `${t}(${d[t].field})` : t;
};
// Forme tirée de la requête elle-même : le regroupement le plus profond et ses mesures, ou les documents
export function shapeOfDSL(dsl) {
  const aggs = dsl.aggs || dsl.aggregations;
  if (!isObj(aggs)) {
    const list = []
      .concat(dsl.fields || (Array.isArray(dsl._source) ? dsl._source : []) || [])
      .map(f => (isObj(f) ? f.field : f));
    const docs = list.filter(f => typeof f === 'string' && !/\*/.test(f));
    return { docs, geo: docs.filter(f => GEO_NAME.test(f)) };
  }
  const BUCKET =
    /^(terms|date_histogram|histogram|auto_date_histogram|range|date_range|filters|composite|multi_terms|geo\w+_grid|significant_terms|rare_terms|ip_prefix|nested|reverse_nested|filter|adjacency_matrix)$/;
  const kindOf = d => Object.keys(d).find(k => k !== 'aggs' && k !== 'aggregations' && k !== 'meta');
  let best = { dims: [], path: [], leaf: aggs };
  (function walk(level, dims, path) {
    if (path.length > best.path.length) best = { dims, path, leaf: level };
    for (const [name, d] of Object.entries(level || {})) {
      if (!isObj(d)) continue;
      const t = kindOf(d);
      if (!BUCKET.test(t || '')) continue;
      if (t === 'filter' && !Object.values(d.aggs || {}).some(x => BUCKET.test(kindOf(x) || ''))) continue;
      const own =
        t === 'composite'
          ? (d.composite.sources || []).flatMap(s =>
              Object.entries(s).map(([n, x]) => ({
                name: n,
                kind: x.date_histogram ? 'time' : 'category',
                label: METRIC_LABEL(x)
              }))
            )
          : t === 'filter' || t === 'nested'
            ? []
            : t === 'multi_terms'
              ? [{ name, kind: 'category', label: name, fields: d.multi_terms.terms.map(x => x.field) }]
              : [
                  {
                    name,
                    kind: /date_histogram$/.test(t) ? 'time' : t === 'histogram' ? 'number' : 'category',
                    label: (isObj(d[t]) && d[t].field) || name
                  }
                ];
      walk(d.aggs || d.aggregations || {}, dims.concat(own), path.concat(name));
    }
  })(aggs, [], []);
  const values = [{ path: '_count', label: fr`Documents` }];
  for (const [name, d] of Object.entries(best.leaf || {})) {
    if (!isObj(d) || BUCKET.test(kindOf(d) || '') || /^top_hits$/.test(kindOf(d))) continue;
    values.push({ path: name, label: name, ...(/^(cardinality|percentiles?)$/.test(kindOf(d)) && { approx: true }) });
  }
  return { dims: best.dims, path: best.path, values };
}
export function analyzeVega(o, ctx, opts, kit, specText) {
  opts = opts || {};
  const e = entryOf(kit, 'visualization', o, opts, 'Vega');
  let spec = specText;
  if (typeof spec === 'string')
    try {
      spec = parseHJSON(spec);
    } catch (err) {
      e.issues.push({ kind: 'todo', label: fr`visualisation Vega`, detail: err.message });
      return [e];
    }
  if (!isObj(spec)) {
    e.issues.push({
      kind: 'todo',
      label: fr`visualisation Vega`,
      detail: fr`La spécification n’est pas dans l’export.`
    });
    return [e];
  }
  const base = kit.kbEnv(ctx, null, opts.defaultRange);
  base.issues = e.issues;
  const sources = vegaSources(spec);
  let n = 0;
  sources.forEach((src, i) => {
    const u = src.url;
    const type = u['%type%'] || 'elasticsearch';
    const title = src.name || fr`Source ${i + 1}`;
    if (type === 'emsfile') return;
    const contextual = !!u['%context%'];
    const timeField = u['%timefield%'] || null;
    const env = Object.assign({}, base, { timeField });
    if (type === 'esql') {
      // Une ligne écrite dans la requête (ROW) ne lit aucune table : Kibana s’en sert pour ses propres calculs
      if (/^\s*(SET[^;]*;\s*)*ROW\b/i.test(String(u.query || ''))) return;
      n++;
      kit.addQuery(
        e,
        {
          title,
          esql: String(u.query || ''),
          pattern: esqlSource(String(u.query || '')),
          filter: contextual
            ? kit.searchBody(env, { queries: opts.queries || [], filters: opts.filters || [] }).query || null
            : null,
          vars: opts.vars || {},
          shape: { esql: true, dims: [], values: [], all: true }
        },
        ctx.cfg,
        null,
        ctx.board
      );
      return;
    }
    if (type !== 'elasticsearch' || !u.index) {
      e.issues.push({
        kind: 'todo',
        label: fr`source Vega « ${title} »`,
        detail: fr`Source de type ${type} : elle ne lit pas Elasticsearch, à recréer.`
      });
      return;
    }
    const board =
      kit.searchBody(Object.assign({}, env, { timeField: null }), {
        queries: opts.queries || [],
        filters: opts.filters || []
      }).query || null;
    const body = vegaBody(isObj(u.body) ? u.body : {}, board, kit.autoStep(base.defaultRange));
    // %context% : le filtre du tableau de bord et la période remplacent la requête, que Kibana interdit d’écrire aussi
    if (contextual)
      body.query = kit.searchBody(env, { queries: opts.queries || [], filters: opts.filters || [] }).query || {
        match_all: {}
      };
    if (body.size === undefined && !body.aggs && !body.aggregations) body.size = 10;
    n++;
    kit.addQuery(
      e,
      {
        title,
        pattern: String(u.index)
          .split(',')
          .filter(x => !/^\*:/.test(x))
          .join(','),
        dsl: body,
        shape: shapeOfDSL(body)
      },
      ctx.cfg,
      null,
      ctx.board
    );
  });
  e.issues.push(
    n
      ? {
          kind: 'review',
          label: fr`dessin Vega`,
          detail: fr`Les données de la spécification sont traduites, une requête par source. Le dessin lui-même se garde tel quel dans un outil qui lit Vega (Grafana, avec le greffon Vega) : remplacez chaque source « url » par le résultat de sa requête. Le rendu de Passerelle montre les données, pas le dessin.`
        }
      : {
          kind: 'info',
          label: fr`dessin Vega sans données`,
          detail: fr`La spécification ne lit pas Elasticsearch : il n’y a pas de requête à traduire.`
        }
  );
  return [e];
}

/* ---------- Contenu libre, liens, images ---------- */
export function analyzeCustom(o, ctx, opts, kit) {
  const a = o.attributes || {};
  const e = entryOf(kit, 'other', o, opts || {}, fr`contenu libre`);
  const base = kit.kbEnv(ctx, null, opts.defaultRange);
  const list = [].concat(a.esql_query || a.esqlQuery || []).filter(q => typeof q === 'string' && q.trim());
  list.forEach((q, i) =>
    kit.addQuery(
      e,
      {
        title: list.length > 1 ? fr`Requête ${i + 1}` : 'ES|QL',
        esql: q,
        pattern: esqlSource(q),
        filter:
          kit.searchBody(Object.assign({}, base, { timeField: '@timestamp' }), {
            queries: opts.queries || [],
            filters: opts.filters || []
          }).query || null,
        vars: opts.vars || {},
        shape: { esql: true, dims: [], values: [], all: true }
      },
      ctx.cfg,
      null,
      ctx.board
    )
  );
  if (list.length)
    e.issues.push({
      kind: 'review',
      label: fr`gabarit HTML`,
      detail: fr`Les données du panneau sont traduites ; son gabarit HTML (Liquid) se recrée dans l’outil cible (panneau Text ou HTML de Grafana). Le rendu de Passerelle montre les données en tableau.`
    });
  return [e];
}
// Liens et image : un texte, sans donnée. title(id) : titre du tableau de bord visé, s’il est dans l’export
export function linksText(a, title) {
  // En ligne ou en liste, comme le panneau
  const list = !!a && a.layout === 'vertical';
  return []
    .concat((a && a.links) || [])
    .filter(isObj)
    .sort((x, y) => (x.order || 0) - (y.order || 0))
    .map(l => {
      const to = String(l.destination || '');
      const label = l.label || (l.type === 'dashboardLink' ? title(l) : '') || to;
      return l.type === 'externalLink' && /^https?:/i.test(to)
        ? `[${label}](${to.replace(/[()\s]/g, encodeURIComponent)})`
        : label;
    })
    .map(x => (list ? `- ${x}` : x))
    .join(list ? '\n' : '  ·  ');
}
export function imageText(a) {
  const c = (a && (a.imageConfig || a.image_config)) || {};
  const src = c.src || {};
  return fr`Image${c.altText ? fr` : ${c.altText}` : ''}${src.url ? ` (${src.url})` : ''}`;
}

/* ---------- Apprentissage automatique et analyses de journaux ---------- */
export function analyzeSwimlane(o, ctx, opts, kit) {
  const a = o.attributes || {};
  const e = entryOf(kit, 'other', o, opts || {}, fr`anomalies (apprentissage automatique)`);
  const base = Object.assign(kit.kbEnv(ctx, null, opts.defaultRange), { timeField: 'timestamp' });
  const by = a.viewBy || a.view_by;
  const jobs = [].concat(a.jobIds || a.job_ids || []);
  const step = kit.autoStep(base.defaultRange);
  const time = {
    date_histogram: { field: 'timestamp', fixed_interval: step, min_doc_count: 1 },
    aggs: { score: { max: { field: by ? 'influencer_score' : 'anomaly_score' } } }
  };
  kit.addQuery(
    e,
    {
      title: fr`Scores d’anomalie`,
      pattern: '.ml-anomalies-*',
      dsl: kit.searchBody(base, {
        queries: [
          { term: { result_type: by ? 'influencer' : 'bucket' } },
          jobs.length ? { terms: { job_id: jobs } } : null,
          by ? { term: { influencer_field_name: by } } : null
        ],
        filters: [],
        extra: {
          size: 0,
          aggs: by
            ? {
                influencers: {
                  terms: { field: 'influencer_field_value', size: 10, order: { maxScore: 'desc' } },
                  aggs: { maxScore: { max: { field: 'influencer_score' } }, byTime: time }
                }
              }
            : { byTime: time }
        }
      }),
      shape: {
        dims: (by ? [{ name: 'influencers', kind: 'category', label: by }] : []).concat({
          name: 'byTime',
          kind: 'time',
          label: 'timestamp',
          role: 'x'
        }),
        values: [{ path: 'score', label: fr`Score d’anomalie` }],
        mark: 'bar'
      }
    },
    ctx.cfg,
    null,
    ctx.board
  );
  e.issues.push({
    kind: 'review',
    label: fr`résultats d’apprentissage automatique`,
    detail: fr`Le panneau lit les résultats que les tâches ${jobs.join(', ')} d’Elastic écrivent dans .ml-anomalies-*. La lecture est traduite, si vous copiez cet index ; le calcul des anomalies, lui, n’a pas d’équivalent dans ClickHouse et se remplace par votre propre détection.`
  });
  return [e];
}
export function analyzePatterns(o, ctx, opts, kit) {
  const a = o.attributes || {};
  const e = entryOf(kit, 'other', o, opts || {}, fr`motifs de journaux`);
  const view = ctx.views.get(a.dataViewId) || null;
  const env = kit.envFor(kit.kbEnv(ctx, null, opts.defaultRange), view);
  const field = a.fieldName || 'message';
  const pattern = env.pattern || a.dataViewId || 'logs-*';
  kit.addQuery(
    e,
    {
      title: fr`Motifs de ${field}`,
      esql: `FROM ${pattern} | WHERE ${field} IS NOT NULL | STATS count = COUNT(*) BY pattern = CATEGORIZE(${field}) | SORT count DESC | LIMIT 1000`,
      pattern,
      filter:
        kit.searchBody(Object.assign({}, env, { timeField: env.timeField || '@timestamp' }), {
          queries: opts.queries || [],
          filters: opts.filters || []
        }).query || null,
      vars: {},
      shape: { esql: true, dims: [], values: [], all: true }
    },
    ctx.cfg,
    null,
    ctx.board
  );
  return [e];
}
export function analyzeLogRate(o, ctx, opts, kit) {
  const a = o.attributes || {};
  const e = entryOf(kit, 'other', o, opts || {}, fr`débit des journaux`);
  const view = ctx.views.get(a.dataViewId) || null;
  const base = kit.kbEnv(ctx, null, opts.defaultRange);
  const env = kit.envFor(base, view);
  const field = env.timeField || '@timestamp';
  kit.addQuery(
    e,
    {
      title: fr`Documents par tranche`,
      pattern: env.pattern || a.dataViewId || 'logs-*',
      dsl: kit.searchBody(Object.assign({}, env, { timeField: field }), {
        queries: opts.queries || [],
        filters: opts.filters || [],
        extra: {
          size: 0,
          aggs: {
            rate: { date_histogram: { field, fixed_interval: kit.autoStep(base.defaultRange), min_doc_count: 0 } }
          }
        }
      }),
      shape: {
        dims: [{ name: 'rate', kind: 'time', label: field }],
        values: [{ path: '_count', label: fr`Documents` }],
        mark: 'bar'
      }
    },
    ctx.cfg,
    null,
    ctx.board
  );
  e.issues.push({
    kind: 'review',
    label: fr`analyse du débit`,
    detail: fr`Le débit des journaux est traduit. La recherche des champs qui expliquent un pic, que Kibana lance à la demande, ne l’est pas.`
  });
  return [e];
}
