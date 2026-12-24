/* Passerelle — moteur : objets sauvegardés Kibana (.ndjson) vers SQL, et inventaire de migration */
import { chComment, clone, coverage, csvCell, isObj, tableConfig, VERDICT_RANK, verdictOf, VERDICTS } from './base.js';
import {
  autoStepSeconds,
  scaledStepSeconds,
  fieldType,
  indent,
  makeDslCtx,
  parseDateMath,
  rawAlias,
  resolveTable,
  translateDSL
} from './dsl.js';
import {
  analyzeCustom,
  analyzeLogRate,
  analyzeMap,
  analyzePatterns,
  analyzeSwimlane,
  analyzeVega,
  imageText,
  linksText
} from './kibana-panels.js';
import { formulaColumns } from './kibana-formula.js';
import { boundIds, constantOf, measureLook, panelLook, referenceLines } from './kibana-look.js';
import { knownMath } from './kibana-table.js';
import { esqlSource, translateESQL } from './esql.js';
import { frDuration } from './schema.js';
import { kqlTranslate } from './kql.js';
import { aihEntryHoles } from './aihelp/collect.js';
import { fr, french, lang, lazy } from '../i18n/index.js';

/*
 * Un export de Kibana (Gestion de la suite > Objets sauvegardés > Exporter) contient les vues de données, les recherches
 * Discover, les visualisations (agrégées, TSVB, Vega…), les visualisations Lens, les tableaux de bord et, depuis la 7.13,
 * les règles d’alerte. Chaque objet porte sa requête (KQL ou Lucene), ses filtres et ses agrégations, rangés dans des
 * chaînes JSON (searchSourceJSON, visState, panelsJSON) et reliés entre eux par des références.
 *
 * Pour chaque objet, Kibana reconstruit la requête DSL qu’il enverrait à Elasticsearch : requête, filtres actifs,
 * plage de temps de la vue de données, agrégations. Ce DSL passe ensuite par translateDSL, comme une requête collée
 * dans l’interface : le verdict, la couverture et les remarques ont le même sens partout. La plage de temps du sélecteur
 * de Kibana devient deux paramètres de requête ClickHouse, {time_from:String} et {time_to:String}.
 */

/* ---------- Lecture de l’export ---------- */
const jsonAttr = v => {
  if (typeof v !== 'string') return v;
  try {
    return JSON.parse(v);
  } catch {
    return undefined;
  }
};
export function kibanaObjects(text) {
  const src = String(text || '').trim();
  const out = { objects: [], errors: [], summary: null };
  if (!src) return out;
  let list = null;
  if (src[0] === '[' || (src[0] === '{' && !/\n\s*\{/.test(src))) {
    try {
      const j = JSON.parse(src);
      list = Array.isArray(j)
        ? j
        : Array.isArray(j.saved_objects)
          ? j.saved_objects
          : Array.isArray(j.data)
            ? j.data.map(r =>
                r.rule_type_id
                  ? { type: 'alert', id: r.id, attributes: Object.assign({ alertTypeId: r.rule_type_id }, r) }
                  : r
              )
            : Array.isArray(j.objects)
              ? j.objects
              : [j];
    } catch {
      list = null;
    }
  }
  if (!list) {
    list = [];
    const errors = [];
    src.split(/\r?\n/).forEach((line, i) => {
      if (!line.trim()) return;
      try {
        list.push(JSON.parse(line));
      } catch (e) {
        errors.push(fr`ligne ${i + 1} : JSON invalide (${e.message})`);
      }
    });
    // Objets indentés les uns à la suite des autres (format des archives de Kibana) : lus comme une suite de valeurs JSON
    if (errors.length) {
      const seq = jsonSequence(src);
      if (seq) list = seq;
      else out.errors.push(...errors);
    }
  }
  for (let o of list) {
    if (!isObj(o)) continue;
    if ((o.exportedCount !== undefined || o.exported_count !== undefined) && !o.type) {
      out.summary = Object.assign(
        { exportedCount: o.exportedCount !== undefined ? o.exportedCount : o.exported_count },
        o
      );
      continue;
    }
    // Règles de détection exportées depuis Security : une ligne par règle, sans enveloppe d’objet sauvegardé
    if (o.rule_id && !isObj(o.attributes)) o = { type: 'security-rule', id: o.rule_id, attributes: o };
    if (!o.type || !isObj(o.attributes)) {
      out.errors.push(fr`objet sans type ni attributs${o.id ? ` (${o.id})` : ''}`);
      continue;
    }
    out.objects.push(o);
  }
  return out;
}
function jsonSequence(src) {
  const out = [];
  let depth = 0;
  let start = -1;
  let str = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (str) {
      if (c === '\\') i++;
      else if (c === '"') str = false;
      continue;
    }
    if (c === '"') str = true;
    else if (c === '{' || c === '[') {
      if (!depth) start = i;
      depth++;
    } else if (c === '}' || c === ']') {
      depth--;
      if (depth < 0) return null;
      if (!depth) {
        try {
          out.push(JSON.parse(src.slice(start, i + 1)));
        } catch {
          return null;
        }
      }
    } else if (!depth && !/\s/.test(c)) return null;
  }
  return depth ? null : out;
}
const refOf = (obj, name, prefix) => {
  const refs = obj.references || [];
  return (
    refs.find(r => r.name === (prefix ? `${prefix}:${name}` : name)) ||
    (prefix ? refs.find(r => r.name === name) : null)
  );
};

/* ---------- Vues de données ---------- */
// type d’un champ pour KQL : keyword, text, date, number, boolean, ip ou null
function dataViewFieldType(f) {
  const es = f.esTypes || [];
  if (es.length === 1)
    return es[0] === 'keyword' || es[0] === 'constant_keyword' || es[0] === 'wildcard'
      ? 'keyword'
      : ['text', 'match_only_text'].includes(es[0])
        ? 'text'
        : es[0] === 'date' || es[0] === 'date_nanos'
          ? 'date'
          : [
                'long',
                'integer',
                'short',
                'byte',
                'double',
                'float',
                'half_float',
                'scaled_float',
                'unsigned_long'
              ].includes(es[0])
            ? 'number'
            : es[0] === 'boolean'
              ? 'boolean'
              : es[0] === 'ip'
                ? 'ip'
                : null;
  if (f.type === 'date') return 'date';
  if (f.type === 'number') return 'number';
  if (f.type === 'boolean') return 'boolean';
  if (f.type === 'ip') return 'ip';
  // Exports anciens, sans esTypes : un champ chaîne non agrégeable est un champ texte
  if (f.type === 'string') return f.aggregatable === false ? 'text' : f.aggregatable === true ? 'keyword' : null;
  return null;
}
function readDataView(id, a) {
  const fields = new Map();
  for (const f of [].concat(jsonAttr(a.fields) || [])) if (isObj(f) && f.name) fields.set(f.name, f);
  const runtime = {};
  for (const [name, def] of Object.entries(jsonAttr(a.runtimeFieldMap) || {}))
    if (isObj(def) && def.script && def.script.source)
      runtime[name] = { type: def.type || 'keyword', script: { source: def.script.source } };
  // Champs scriptés (champs calculés des versions 6 et 7) : des scripts Painless, comme les champs runtime
  for (const f of fields.values())
    if (f.scripted && f.script && (f.lang || 'painless') === 'painless')
      runtime[f.name] = {
        type: { string: 'keyword', number: 'double', date: 'date', boolean: 'boolean' }[f.type] || 'keyword',
        script: { source: f.script }
      };
  return {
    id,
    title: String(a.title || ''),
    name: a.name || a.title || '',
    timeField: a.timeFieldName || null,
    runtime,
    fields
  };
}
// Vues de données que Kibana crée lui-même : elles ne sont dans aucun export, et leur identifiant dit leur motif
const MANAGED_VIEWS = {
  'security-solution-default':
    'apm-*-transaction*,auditbeat-*,endgame-*,filebeat-*,logs-*,packetbeat-*,traces-apm*,winlogbeat-*,-*elastic-cloud-logs-*'
};
class Views extends Map {
  get(id) {
    if (!super.has(id)) {
      const title = MANAGED_VIEWS[id] || (/^[a-z0-9.][a-z0-9_.-]*\*$/.test(String(id)) ? String(id) : null);
      if (title) this.set(id, readDataView(id, { title, timeFieldName: '@timestamp' }));
    }
    return super.get(id);
  }
  has(id) {
    return !!this.get(id);
  }
}
function dataViewsOf(objects) {
  const out = new Views();
  for (const o of objects)
    if (o.type === 'index-pattern' || o.type === 'index_pattern') out.set(o.id, readDataView(o.id, o.attributes));
  return out;
}

/* ---------- Filtres et requête d’un objet ---------- */
// Filtre de Kibana (pastille) → clause DSL ; null s’il est désactivé
function filterDSL(f, issues) {
  if (!isObj(f)) return null;
  const meta = f.meta || {};
  if (meta.disabled) return null;
  let q = f.query;
  if (meta.type === 'combined' && Array.isArray(meta.params)) {
    const parts = meta.params.map(p => filterDSL(p, issues)).filter(Boolean);
    q =
      String(meta.relation || 'AND').toUpperCase() === 'OR'
        ? { bool: { should: parts, minimum_should_match: 1 } }
        : { bool: { filter: parts } };
  } else if (!isObj(q)) {
    // Formes anciennes : la clause est rangée à la racine du filtre
    const key = Object.keys(f).find(k =>
      [
        'range',
        'exists',
        'script',
        'match_all',
        'match_phrase',
        'match',
        'bool',
        'query_string',
        'terms',
        'term',
        'geo_bounding_box',
        'geo_polygon',
        'geo_shape',
        'geo_distance'
      ].includes(k)
    );
    if (!key) {
      issues.push({
        kind: 'todo',
        label: fr`filtre ${meta.type || fr`inconnu`}${meta.key ? fr` sur ${meta.key}` : ''}`,
        detail: fr`Forme de filtre non reconnue : à reprendre à la main.`
      });
      return null;
    }
    q = { [key]: f[key] };
  }
  // match { champ: { query, type: phrase } } des versions 6 : un match_phrase
  if (isObj(q.match)) {
    const [field, v] = Object.entries(q.match)[0] || [];
    if (isObj(v) && v.type === 'phrase') q = { match_phrase: { [field]: v.query } };
  }
  if (meta.type === 'spatial_filter' || q.geo_shape || q.geo_polygon || q.geo_bounding_box)
    issues.push({
      kind: 'review',
      label: fr`filtre géographique`,
      detail: fr`Les filtres de carte (forme, polygone, rectangle) supposent une colonne géographique : vérifiez leur traduction.`
    });
  return meta.negate ? { bool: { must_not: q } } : q;
}
// Requête de la barre de recherche : KQL, Lucene, ou un objet DSL des versions anciennes
// env : fieldType, fields (noms connus, pour les champs à motif) et tz (fuseau des dates sans décalage)
function queryDSL(query, env, issues) {
  if (!query) return null;
  if (isObj(query) && query.language === undefined && query.query === undefined)
    return Object.keys(query).length ? query : null;
  const text = isObj(query) ? query.query : query;
  const lang = isObj(query) ? String(query.language || 'kuery') : 'kuery';
  if (isObj(text)) return Object.keys(text).length ? text : null;
  if (text === undefined || text === null || !String(text).trim()) return null;
  if (lang === 'lucene') return { query_string: { query: String(text), analyze_wildcard: true } };
  if (lang !== 'kuery') {
    issues.push({
      kind: 'todo',
      label: fr`requête en ${lang}`,
      detail: fr`Seuls KQL et Lucene se traduisent ; une requête ES|QL ou SQL se réécrit en SQL ClickHouse.`
    });
    return null;
  }
  try {
    return kqlTranslate(
      String(text),
      Object.assign({ fieldType: env.fieldType, fields: env.fields, issues }, env.tz ? { timeZone: env.tz } : {})
    );
  } catch (e) {
    issues.push({ kind: 'todo', label: fr`requête KQL`, detail: fr`${e.message} — requête : ${text}` });
    return { match_none: {} };
  }
}
// Plage de temps du sélecteur de Kibana : deux paramètres, fournis à l’exécution
const TIME_FROM = '{{time_from}}',
  TIME_TO = '{{time_to}}';
const timeRange = field => ({
  range: { [field]: { gte: TIME_FROM, lte: TIME_TO, format: 'strict_date_optional_time' } }
});

/* ---------- Environnement d’un objet ---------- */
/*
 * Ce qu’il faut savoir pour reconstruire la requête d’un objet : la vue de données (motif d’index, champ de temps,
 * champs runtime, types des champs), et la façon de typer un champ quand l’export ne liste pas les champs
 * (champs texte et types des colonnes de la configuration).
 */
function viewEnv(cfg, view) {
  const pattern = view ? view.title : '';
  const ctx = makeDslCtx(cfg);
  ctx.columns = new Set();
  const table = resolveTable(ctx, pattern).table;
  ctx.table = table;
  try {
    ctx.cfg = tableConfig(cfg, table);
  } catch {
    /* préréglage inconnu : signalé par la traduction */
  }
  ctx.targets = new Map();
  const runtime = view ? view.runtime : {};
  const fieldType = name => {
    const n = String(name);
    if (view && view.fields.has(n)) {
      const t = dataViewFieldType(view.fields.get(n));
      if (t) return t;
    }
    if (view && n === view.timeField) return 'date';
    if (runtime[n])
      return { keyword: 'keyword', date: 'date', boolean: 'boolean', ip: 'ip' }[runtime[n].type] || 'number';
    if ((ctx.cfg.clickhouse.text_fields || []).includes(n)) return 'text';
    if (n.endsWith('.keyword')) return 'keyword';
    const t = fieldType_(ctx, n);
    if (!t) return null;
    return t.kind === 'date'
      ? 'date'
      : t.kind === 'int' || t.kind === 'float'
        ? 'number'
        : t.kind === 'bool'
          ? 'boolean'
          : t.kind === 'string'
            ? 'keyword'
            : null;
  };
  return {
    view,
    pattern,
    table,
    timeField: view ? view.timeField : null,
    runtime,
    fieldType,
    fields: view ? [...view.fields.keys()] : []
  };
}
// fieldType du traducteur, sous un autre nom (celui de viewEnv le masquerait)
const fieldType_ = (ctx, f) => fieldType(ctx, f);
// Corps de recherche complet d’un objet : requête, filtres, plage de temps et, au besoin, agrégations
function searchBody(env, parts) {
  const filter = [];
  const mustNot = [];
  for (const q of parts.queries || []) if (q) filter.push(q);
  for (const f of parts.filters || [])
    if (f) {
      if (isObj(f.bool) && f.bool.must_not && Object.keys(f.bool).length === 1)
        mustNot.push(...[].concat(f.bool.must_not));
      else filter.push(f);
    }
  const times = parts.noTime ? [] : env.timeFields || [env.timeField].filter(Boolean);
  filter.unshift(...times.map(timeRange));
  const body = {};
  if (filter.length || mustNot.length)
    body.query = {
      bool: Object.assign({}, filter.length ? { filter } : {}, mustNot.length ? { must_not: mustNot } : {})
    };
  if (Object.keys(env.runtime).length) body.runtime_mappings = clone(env.runtime);
  return Object.assign(body, parts.extra || {});
}

/* ---------- Intervalle automatique ---------- */
// Kibana choisit l’intervalle d’un histogramme d’après la période affichée (environ 50 tranches)
const autoInterval = seconds => {
  const n = autoStepSeconds(seconds);
  const [unit, size] = [
    ['d', 86400],
    ['h', 3600],
    ['m', 60],
    ['s', 1]
  ].find(([, x]) => n % x === 0);
  return `${n / size}${unit}`;
};
function rangeSeconds(from, to) {
  const dm = v => parseDateMath(String(v || ''));
  const a = dm(from || 'now-15m');
  const b = dm(to || 'now');
  if (a && a.now && b && b.now) {
    const sec = x =>
      x.ops.reduce(
        (n, op) =>
          n +
          (op.sign === '-' ? -1 : 1) *
            op.n *
            { s: 1, m: 60, h: 3600, H: 3600, d: 86400, w: 604800, M: 2592000, y: 31536000 }[op.unit],
        0
      );
    return Math.max(1, sec(b) - sec(a));
  }
  const ta = Date.parse(from);
  const tb = Date.parse(to);
  return Number.isFinite(ta) && Number.isFinite(tb) && tb > ta ? (tb - ta) / 1000 : 900;
}
// Intervalle d’un histogramme de date : calendaire pour une unité seule (1d, 1M…), fixe sinon
function dateInterval(iv, defaultRange) {
  const v = String(iv || 'auto');
  if (v === 'auto' || v === '') {
    const x = autoInterval(defaultRange);
    return { [/^1[mhd]$/.test(x) ? 'calendar' : 'fixed']: x, auto: true };
  }
  const unit = { ms: '1ms', s: '1s', m: '1m', h: '1h', d: '1d', w: '1w', M: '1M', y: '1y' }[v];
  const x = unit || v;
  const m = /^(\d+)(ms|s|m|h|d|w|M|q|y)$/.exec(x);
  if (!m) return { error: fr`intervalle « ${v} »` };
  if (m[1] === '1' && 'mhdwMqy'.includes(m[2])) return { calendar: x };
  if ('wMqy'.includes(m[2])) return { error: fr`intervalle « ${v} » (multiple d’une unité calendaire)` };
  return { fixed: x };
}
const intervalSeconds = v => {
  const m = /^(\d+)(ms|s|m|h|d)$/.exec(String(v || ''));
  return m ? +m[1] * { ms: 0.001, s: 1, m: 60, h: 3600, d: 86400 }[m[2]] : 0;
};
function histogramDSL(field, iv, env, extra, name) {
  const d = dateInterval(iv, env.defaultRange);
  const out = { field };
  // Pas de moins d’une heure : Kibana l’élargit quand la période en ferait plus de mille tranches
  const small = intervalSeconds(d.fixed || d.calendar);
  if (env.added && name && !d.auto && small && small < 3600) {
    env.added.auto[name] = { min: Math.max(1, small) };
    const wide = scaledStepSeconds(env.defaultRange, small);
    if (wide !== small) {
      delete d.calendar;
      d.fixed = `${wide}s`;
    }
  }
  if (d.error) {
    env.issues.push({
      kind: 'todo',
      label: d.error,
      detail: fr`Elasticsearch n’accepte pas un multiple de semaine, de mois ou d’année : intervalle à choisir à la main.`
    });
    out.fixed_interval = '1h';
  } else if (d.calendar) out.calendar_interval = d.calendar;
  else out.fixed_interval = d.fixed;
  // Kibana découpe les tranches dans le fuseau de dateFormat:tz (celui du navigateur par défaut)
  if (env.tz) out.time_zone = env.tz;
  else if (d.calendar ? /^1[dwMqy]$/.test(d.calendar) : intervalSeconds(d.fixed) >= 86400)
    env.issues.push({
      kind: 'review',
      label: fr`fuseau des tranches de jours`,
      detail: fr`Kibana découpe les jours dans le fuseau de son paramètre dateFormat:tz, celui du navigateur par défaut ; la traduction les découpe en UTC. Indiquez le fuseau (option --timezone, ou le paramètre exporté avec les objets) pour des tranches identiques.`
    });
  else if (d.auto && name && env.added)
    env.issues.push({
      kind: 'info',
      label: fr`fuseau des tranches de jours`,
      detail: fr`Au-delà de trois jours affichés, les tranches automatiques s’alignent sur le jour, découpé ici en UTC ; Kibana le découpe dans le fuseau de son paramètre dateFormat:tz, absent de l’export. Indiquez-le avec l’option --timezone.`
    });
  // Dans un panneau, le pas se calcule dans la requête, sur la période affichée
  if (d.auto && name && env.added) env.added.auto[name] = true;
  else if (d.auto)
    env.issues.push({
      kind: 'review',
      label: fr`intervalle automatique`,
      detail: fr`Kibana calcule l’intervalle d’après la période affichée. La traduction retient ${d.fixed || d.calendar}, l’intervalle de la période par défaut du tableau de bord (${frDuration(Math.round(env.defaultRange))}) ; dans Grafana, $__interval le recalcule à chaque affichage.`
    });
  return Object.assign(out, extra || {});
}

/* ---------- Visualisations agrégées (visState) ---------- */
const VIS_BUCKETS = new Set([
  'date_histogram',
  'histogram',
  'range',
  'date_range',
  'ip_range',
  'terms',
  'multi_terms',
  'rare_terms',
  'filters',
  'significant_terms',
  'significant_text',
  'geohash_grid',
  'geotile_grid',
  // Regroupements que Kibana 8.x et 9.x proposent aussi : sans eux, une visualisation les lirait comme des mesures
  'filter',
  'sampler',
  'diversified_sampler',
  'ip_prefix',
  'time_series'
]);
// Nom de colonne d’un regroupement qui n’a pas de champ (ou dont le champ ne le nomme pas)
const VIS_BUCKET_NAMES = lazy(() => ({
  date_histogram: 'periode',
  filters: fr`filtres`,
  filter: fr`filtre`,
  sampler: 'echantillon',
  diversified_sampler: 'echantillon'
}));
// Corps d’une agrégation filter : la requête de Kibana ({ query, language }) et le rectangle géographique, ou tous les documents
function visFilterDef(p, env) {
  const geo = isObj(p.geo_bounding_box) ? { geo_bounding_box: p.geo_bounding_box } : null;
  if (geo)
    env.issues.push({
      kind: 'review',
      label: fr`filtre géographique`,
      detail: fr`Un rectangle de carte suppose une colonne géographique : vérifiez la traduction de la condition sur les coordonnées.`
    });
  const parts = [queryDSL(p.filter, env, env.issues), geo].filter(Boolean);
  if (!parts.length) return { match_all: {} };
  return parts.length === 1 ? parts[0] : { bool: { filter: parts } };
}
// Nom d’agrégation, donc de colonne SQL : lisible, sans accents ni espaces
const aggName = (used, base) => {
  let n =
    rawAlias(
      String(base || 'agg')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
    )
      .replace(/_+/g, '_')
      .replace(/^_+|_+$/g, '') || 'agg';
  if (/^\d/.test(n)) n = `m_${n}`;
  let x = n,
    i = 2;
  while (used.has(x)) x = `${n}_${i++}`;
  used.add(x);
  return x;
};
// Valeur d’une mesure à plusieurs valeurs : « nom.clé », ou entre crochets quand la clé contient un point
const metricKeyPath = (name, key) => (Number.isInteger(Number(key)) ? `${name}.${key}` : `${name}[${key}]`);
/*
 * Mesure de Kibana → { def, name, count, order, bucketsPath }
 *   count        la mesure est le nombre de documents (doc_count)
 *   order        chemin qu’un tri lit, quand ce n’est pas le nom de la mesure
 *   bucketsPath  chemin qu’un pipeline lit, quand ce n’est pas celui du tri
 */
function visMetric(a, env, used) {
  const p = a.params || {};
  const label = p.customLabel || `${a.type}${p.field ? `_${p.field}` : ''}`;
  const field = p.field;
  switch (a.type) {
    case 'count':
      return { count: true };
    case 'avg':
    case 'sum':
    case 'min':
    case 'max':
    case 'cardinality':
    case 'value_count':
      return { name: aggName(used, label), def: { [a.type]: { field } } };
    case 'median': {
      const name = aggName(used, label);
      return { name, def: { percentiles: { field, percents: [50] } }, order: metricKeyPath(name, 50) };
    }
    case 'single_percentile': {
      const name = aggName(used, label);
      const percent = p.percentile === undefined ? 50 : p.percentile;
      return { name, def: { percentiles: { field, percents: [percent] } }, order: metricKeyPath(name, percent) };
    }
    case 'percentiles': {
      const name = aggName(used, label);
      return {
        name,
        def: { percentiles: { field, percents: p.percents || [1, 5, 25, 50, 75, 95, 99] } },
        order: metricKeyPath(name, 50)
      };
    }
    case 'percentile_ranks':
      return { name: aggName(used, label), def: { percentile_ranks: { field, values: p.values || [] } } };
    case 'single_percentile_rank': {
      const v = p.value === '' || p.value === null ? NaN : Number(p.value);
      if (!Number.isFinite(v)) {
        env.issues.push({
          kind: 'todo',
          label: fr`mesure single_percentile_rank sans valeur`,
          detail: fr`Le rang de centile de ${field || fr`la mesure`} n’a pas de valeur lisible : la mesure est à recréer.`
        });
        return null;
      }
      const name = aggName(used, label);
      return { name, def: { percentile_ranks: { field, values: [v] } }, order: metricKeyPath(name, v) };
    }
    case 'filtered_metric': {
      // Une mesure calculée sur les documents d’un filtre : une agrégation filter qui porte la mesure
      const cb = isObj(p.customBucket) && p.customBucket.type === 'filter' ? p.customBucket : null;
      if (!cb || !isObj(p.customMetric)) {
        env.issues.push({
          kind: 'todo',
          label: fr`mesure filtered_metric illisible`,
          detail: fr`La mesure filtrée n’a pas son filtre ou sa mesure (customBucket, customMetric) : elle est à recréer avec une agrégation conditionnelle (avgIf, countIf…).`
        });
        return null;
      }
      const inner = visMetric(p.customMetric, env, new Set());
      if (!inner) return null;
      const def = { filter: visFilterDef(isObj(cb.params) ? cb.params : {}, env) };
      if (!inner.count) def.aggs = { [inner.name]: inner.def };
      const name = aggName(used, p.customLabel || fr`filtre`);
      const inside = inner.count ? null : `${name}>${inner.order || inner.name}`;
      // Un tri lit le nombre de documents d’un filtre sous le nom du filtre, un pipeline sous filtre>_count
      return { name, def, order: inside || name, bucketsPath: inside || `${name}>_count` };
    }
    case 'std_dev':
      return { name: aggName(used, label), def: { extended_stats: { field } } };
    case 'top_hits': {
      if (p.aggregate && p.aggregate !== 'concat' && /^(min|max|sum|average)$/.test(p.aggregate))
        env.issues.push({
          kind: 'review',
          label: fr`top_hits agrégé (${p.aggregate})`,
          detail: fr`Kibana combine les valeurs des documents retenus ; la traduction renvoie les documents.`
        });
      return {
        name: aggName(used, label),
        def: {
          top_hits: {
            size: p.size || 1,
            sort: p.sortField ? [{ [p.sortField]: { order: p.sortOrder || 'desc' } }] : undefined,
            _source: field ? [field] : undefined
          }
        }
      };
    }
    case 'top_metrics': {
      const name = aggName(used, label);
      return {
        name,
        order: `${name}[${field}]`,
        bucketsPath: `${name}[${field}]`,
        def: {
          top_metrics: {
            metrics: [{ field }],
            sort: p.sortField ? { [p.sortField]: p.sortOrder || 'desc' } : undefined,
            size: p.size || 1
          }
        }
      };
    }
    case 'rate':
      return {
        name: aggName(used, label),
        def: { rate: Object.assign({}, field ? { field } : {}, p.unit ? { unit: p.unit } : {}) }
      };
    case 'geo_bounds':
    case 'geo_centroid':
      env.issues.push({
        kind: 'todo',
        label: fr`mesure ${a.type}`,
        detail: fr`Les mesures géographiques se réécrivent avec les fonctions de ClickHouse (min et max des coordonnées, moyenne).`
      });
      return null;
    default:
      env.issues.push({
        kind: 'todo',
        label: fr`mesure ${a.type}`,
        detail: fr`La mesure « ${a.type} » de Kibana n’a pas de traduction automatique.`
      });
      return null;
  }
}
// Tri d’un regroupement sur une mesure : Elasticsearch lit le nom de la mesure, ou le chemin qu’elle déclare
const metricOrder = (m, dir) => ({ [m.order || m.name]: dir });
// Valeur d’une mesure dans le chemin d’un pipeline : la mesure sous son filtre, le centile demandé
const pipePath = m => (m.count ? '_count' : m.bucketsPath || m.order || m.name);
function visBucket(a, env, used, metricsById) {
  const p = a.params || {};
  const field = p.field;
  const name = aggName(used, VIS_BUCKET_NAMES[a.type] || (field ? String(field).replace(/\.keyword$/, '') : a.type));
  switch (a.type) {
    case 'terms':
    case 'significant_terms':
    case 'rare_terms':
    case 'significant_text': {
      const body = { field };
      if (a.type !== 'rare_terms') body.size = p.size || 5;
      const ob = p.orderBy === undefined ? '1' : String(p.orderBy);
      const dir = String(p.order || 'desc').toLowerCase();
      if (a.type === 'terms') {
        if (ob === '_key') body.order = { _key: dir };
        else if (ob === 'custom' && p.orderAgg) {
          const m = visMetric(Object.assign({ id: 'orderAgg' }, p.orderAgg), env, used);
          if (m && m.count) body.order = { _count: dir };
          else if (m) {
            body.order = metricOrder(m, dir);
            body.__orderAgg = m;
          }
        } else {
          const m = metricsById.get(ob);
          if (!m || m.count || !m.def) body.order = { _count: dir };
          else {
            body.order = metricOrder(m, dir);
            // Comme Kibana : la mesure existe aussi sur le niveau qu’elle trie, même si elle est calculée plus bas
            body.__orderAgg = m;
          }
        }
        if (p.missingBucket) body.missing = p.missingBucketLabel || '__missing__';
        if (p.otherBucket) env.added.other[name] = { label: p.otherBucketLabel || fr`Autre` };
      }
      if (p.include)
        body.include = typeof p.include === 'object' && p.include.pattern !== undefined ? p.include.pattern : p.include;
      if (p.exclude)
        body.exclude = typeof p.exclude === 'object' && p.exclude.pattern !== undefined ? p.exclude.pattern : p.exclude;
      return { name, def: { [a.type]: body } };
    }
    case 'multi_terms':
      return { name, def: { multi_terms: { terms: (p.fields || []).map(f => ({ field: f })), size: p.size || 5 } } };
    case 'date_histogram': {
      const extra = {};
      if (p.min_doc_count === 0 || p.min_doc_count === true || p.extendToTimeRange) {
        extra.min_doc_count = 0;
        extra.extended_bounds = { min: TIME_FROM, max: TIME_TO };
      } else extra.min_doc_count = 1;
      return { name, def: { date_histogram: histogramDSL(field || env.timeField, p.interval, env, extra, name) } };
    }
    case 'histogram': {
      const body = { field, interval: p.interval === 'auto' || p.interval === undefined ? 1 : Number(p.interval) };
      // Pas automatique : Kibana lit d’abord le minimum et le maximum, puis vise au plus maxBars tranches
      if (p.interval === 'auto' || p.interval === undefined)
        env.added.steps[name] = { field, maxBars: Math.min(1000, Number(p.maxBars) || 1000) };
      body.min_doc_count = p.min_doc_count ? 0 : 1;
      if (isObj(p.extended_bounds) && p.has_extended_bounds) body.extended_bounds = p.extended_bounds;
      return { name, def: { histogram: body } };
    }
    case 'range':
      return {
        name,
        def: { range: { field, ranges: (p.ranges || []).map(r => ({ from: r.from, to: r.to, key: r.label })) } }
      };
    case 'date_range':
      return { name, def: { date_range: { field, ranges: (p.ranges || []).map(r => ({ from: r.from, to: r.to })) } } };
    case 'ip_range': {
      const masks =
        p.ipRangeType === 'mask'
          ? ((p.ranges && p.ranges.mask) || []).map(r => ({ mask: r.mask }))
          : ((p.ranges && p.ranges.fromTo) || []).map(r => ({ from: r.from, to: r.to }));
      return { name, def: { ip_range: { field, ranges: masks } } };
    }
    case 'filters': {
      const filters = {};
      (p.filters || []).forEach((f, i) => {
        filters[f.label || (f.input && f.input.query) || String(i)] = queryDSL(f.input || {}, env, env.issues) || {
          match_all: {}
        };
      });
      return { name, def: { filters: { filters } } };
    }
    case 'geohash_grid':
    case 'geotile_grid':
      return { name, def: { [a.type]: { field, precision: p.precision || 5 } } };
    case 'filter':
      return { name, def: { filter: visFilterDef(p, env) } };
    case 'sampler':
    case 'diversified_sampler': {
      const n = v => (v === undefined || v === null || v === '' || !Number.isFinite(Number(v)) ? undefined : Number(v));
      const body = {};
      if (n(p.shard_size) !== undefined) body.shard_size = n(p.shard_size);
      if (a.type === 'diversified_sampler') {
        if (field) body.field = field;
        if (n(p.max_docs_per_value) !== undefined) body.max_docs_per_value = n(p.max_docs_per_value);
      }
      return { name, def: { [a.type]: body } };
    }
    case 'ip_prefix':
      env.issues.push({
        kind: 'todo',
        label: fr`regroupement ip_prefix`,
        detail: fr`Le regroupement par préfixe d’adresse IP${field ? ` (${field})` : ''} n’a pas de traduction automatique : la clé se calcule avec IPv4CIDRToRange (ou IPv6CIDRToRange) et la longueur de préfixe. Le niveau est absent du SQL produit.`
      });
      return null;
    case 'time_series':
      env.issues.push({
        kind: 'todo',
        label: fr`regroupement time_series`,
        detail: fr`Le regroupement par série temporelle (identifiant _tsid d’un index en mode time series) n’a pas de traduction automatique : sur ClickHouse, regroupez par les colonnes qui identifient une série (les dimensions de la clé de tri). Le niveau est absent du SQL produit.`
      });
      return null;
  }
  return null;
}
/*
 * Agrégations d’une visualisation : les regroupements s’emboîtent dans l’ordre de leur déclaration (répartition des
 * graphiques, puis axe des abscisses et séries), les mesures se placent sous le plus profond. Les pipelines de Kibana
 * (dérivée, cumul, moyenne mobile, sériel) se calculent sur la mesure qu’ils désignent, sous le dernier histogramme.
 */
function visAggsDSL(aggs, env) {
  const used = new Set();
  const enabled = (aggs || []).filter(a => isObj(a) && a.enabled !== false);
  const metricAggs = enabled.filter(
    a =>
      !VIS_BUCKETS.has(a.type) &&
      !/^(derivative|cumulative_sum|moving_avg|serial_diff|avg_bucket|sum_bucket|min_bucket|max_bucket)$/.test(a.type)
  );
  const parentPipes = enabled.filter(a => /^(derivative|cumulative_sum|moving_avg|serial_diff)$/.test(a.type));
  const siblingPipes = enabled.filter(a => /^(avg_bucket|sum_bucket|min_bucket|max_bucket)$/.test(a.type));
  const buckets = enabled.filter(a => VIS_BUCKETS.has(a.type));
  const metricsById = new Map();
  for (const a of metricAggs) {
    const m = visMetric(a, env, used);
    if (m) metricsById.set(String(a.id), m);
  }
  const root = {};
  let cur = root;
  let last = null;
  // Forme du résultat, pour le rendu (board.js) : les dimensions, de l’extérieur vers l’intérieur, et les mesures affichées
  const shape = { dims: [], values: [] };
  for (const b of buckets) {
    const x = visBucket(b, env, used, metricsById);
    if (!x) continue;
    shape.dims.push(shapeDim(x.name, x.def, b.params && b.params.customLabel, { segment: 'x', group: 'by' }[b.schema]));
    const orderAgg = x.def[Object.keys(x.def)[0]].__orderAgg;
    delete x.def[Object.keys(x.def)[0]].__orderAgg;
    cur[x.name] = Object.assign({}, x.def, { aggs: {} });
    if (orderAgg) cur[x.name].aggs[orderAgg.name] = orderAgg.def;
    last = cur[x.name];
    cur = cur[x.name].aggs;
  }
  for (const m of metricsById.values())
    if (!m.count) {
      // Déjà posée ici pour le tri, elle reprend son rang parmi les mesures
      delete cur[m.name];
      cur[m.name] = m.def;
    }
  for (const pa of parentPipes) {
    const p = pa.params || {};
    const target =
      p.metricAgg === 'custom'
        ? p.customMetric
          ? visMetric(p.customMetric, env, used)
          : null
        : metricsById.get(String(p.metricAgg));
    if (target && !target.count && p.metricAgg === 'custom') cur[target.name] = target.def;
    const path = target ? pipePath(target) : '_count';
    const name = aggName(used, p.customLabel || pa.type);
    if (!last || (!last.date_histogram && !last.histogram)) {
      env.issues.push({
        kind: 'todo',
        label: `pipeline ${pa.type}`,
        detail: fr`Le calcul porte sur un histogramme : la visualisation n’en a pas au dernier niveau.`
      });
      continue;
    }
    cur[name] =
      pa.type === 'moving_avg'
        ? { moving_fn: { buckets_path: path, window: p.window || 5, script: 'MovingFunctions.unweightedAvg(values)' } }
        : pa.type === 'serial_diff'
          ? { serial_diff: { buckets_path: path, lag: p.lag || 1 } }
          : { [pa.type]: { buckets_path: path } };
  }
  // Moyenne, somme, minimum ou maximum des groupes d’un regroupement personnalisé : Kibana les écrit comme un
  // regroupement (customBucket) et sa mesure (customMetric), côte à côte avec le pipeline qui les lit par son chemin
  // « regroupement>mesure ». Le moteur les calcule par une sous-requête quand ils sont à la racine.
  for (const sp of siblingPipes) {
    const p = sp.params || {};
    const cb = isObj(p.customBucket) && VIS_BUCKETS.has(p.customBucket.type) ? p.customBucket : null;
    const bucket = cb ? visBucket(cb, env, used, new Map()) : null;
    const metric = isObj(p.customMetric) ? visMetric(p.customMetric, env, used) : null;
    if (!bucket || !metric) {
      // Une mesure refusée par visMetric s’est déjà signalée ; le reste n’a pas de regroupement ou de mesure lisible
      if (!bucket || !isObj(p.customMetric))
        env.issues.push({
          kind: 'todo',
          label: `pipeline ${sp.type}`,
          detail: fr`Le ${sp.type} n’a pas de regroupement ou de mesure lisible (customBucket, customMetric) : à réécrire par une sous-requête sur les groupes.`
        });
      continue;
    }
    const kind = Object.keys(bucket.def)[0];
    const orderAgg = bucket.def[kind].__orderAgg;
    delete bucket.def[kind].__orderAgg;
    const subs = {};
    if (orderAgg) subs[orderAgg.name] = orderAgg.def;
    if (!metric.count) subs[metric.name] = metric.def;
    cur[bucket.name] = Object.assign({}, bucket.def, Object.keys(subs).length ? { aggs: subs } : {});
    cur[aggName(used, p.customLabel || sp.type)] = {
      [sp.type]: { buckets_path: `${bucket.name}>${pipePath(metric)}` }
    };
    if (cur !== root)
      env.issues.push({
        kind: 'todo',
        label: fr`pipeline ${sp.type} sous un regroupement`,
        detail: fr`Le moteur calcule la moyenne, la somme, le minimum ou le maximum des groupes à la racine seulement ; ici le pipeline est sous un autre regroupement. Le SQL des groupes est produit, le résultat du pipeline s’obtient par une sous-requête dessus.`
      });
  }
  for (const a of metricAggs) {
    const m = metricsById.get(String(a.id));
    if (!m) continue;
    const p = a.params || {};
    const label = p.customLabel || metricLabel(a.type, p.field);
    if (m.count) shape.values.push({ path: '_count', label });
    else if (a.type === 'percentiles')
      m.def.percentiles.percents.forEach((pc, i) =>
        shape.values.push({
          path: m.name,
          index: i,
          label: `p${pc} ${p.customLabel || p.field || ''}`.trim(),
          approx: true
        })
      );
    else if (a.type === 'percentile_ranks')
      (p.values || []).forEach(v =>
        shape.values.push({ path: `${m.name}#${v}`, label: `${label} ≤ ${v}`, approx: true })
      );
    else if (a.type !== 'top_hits')
      shape.values.push({
        path: a.type === 'std_dev' ? `${m.name}.std_deviation` : m.bucketsPath || m.order || m.name,
        label,
        approx: /percentile|median|cardinality/.test(a.type)
      });
  }
  for (const [name, d] of Object.entries(cur))
    if (isObj(d) && Object.keys(d).some(k => /^(derivative|cumulative_sum|moving_fn|serial_diff)$/.test(k)))
      shape.values.push({ path: name, label: name.replace(/_/g, ' ') });
  if (!shape.values.length) shape.values.push({ path: '_count', label: metricLabel('count') });
  env.shape = shape;
  const clean = o => {
    for (const v of Object.values(o))
      if (isObj(v) && isObj(v.aggs)) {
        if (!Object.keys(v.aggs).length) delete v.aggs;
        else clean(v.aggs);
      }
    return o;
  };
  return Object.keys(root).length ? clean(root) : null;
}
/*
 * Forme du résultat d’une requête, pour le rendu d’un panneau (board.js) :
 *   dims    regroupements, de l’extérieur vers l’intérieur : { name, kind: time | number | category, label, role }
 *   values  mesures affichées : { path, index, label, format, approx } ; path se lit comme un chemin d’agrégation
 * Les mesures d’appoint (tri, numérateur, filtre) n’y sont pas : Kibana ne les montre pas non plus.
 */
function shapeDim(name, def, label, role) {
  const type = Object.keys(def).find(k => k !== 'aggs');
  const body = def[type] || {};
  const dim = {
    name,
    kind: type === 'date_histogram' ? 'time' : type === 'histogram' ? 'number' : 'category',
    label: label || body.field || name
  };
  if (role) dim.role = role;
  // Deux valeurs de même score sortent dans un ordre ou dans l’autre
  if (type === 'significant_terms') dim.tied = true;
  // Des filtres gardent l’ordre de leur liste
  if (type === 'filters' && isObj(body.filters)) dim.keys = Object.keys(body.filters);
  if (type === 'multi_terms') dim.fields = (body.terms || []).map(t => t.field);
  return dim;
}
const METRIC_LABEL = lazy(() => ({
  count: fr`Nombre`,
  value_count: fr`Nombre de`,
  avg: fr`Moyenne de`,
  sum: fr`Somme de`,
  min: fr`Minimum de`,
  max: fr`Maximum de`,
  cardinality: fr`Valeurs distinctes de`,
  median: fr`Médiane de`,
  rate: fr`Taux de`,
  std_dev: fr`Écart type de`,
  top_metrics: fr`Dernière valeur de`
}));
const metricLabel = (type, field) =>
  field ? `${METRIC_LABEL[type] || type} ${field}` : (METRIC_LABEL[type] || type).replace(/ (?:de|of)$/, '');
const VIS_TYPE_LABEL = lazy(() => ({
  area: fr`aires`,
  line: fr`courbes`,
  histogram: fr`barres verticales`,
  horizontal_bar: fr`barres horizontales`,
  pie: fr`secteurs`,
  table: fr`tableau`,
  metric: fr`métrique`,
  gauge: fr`jauge`,
  goal: fr`objectif`,
  heatmap: fr`carte de chaleur`,
  tagcloud: fr`nuage de mots`,
  region_map: fr`carte de régions`,
  tile_map: fr`carte de tuiles`,
  metrics: 'TSVB',
  timelion: 'Timelion',
  vega: 'Vega',
  markdown: 'Markdown',
  input_control_vis: fr`contrôles`,
  enhanced_tilemap: fr`carte`
}));

/* ---------- TSVB ---------- */
const missingView = id => ({
  kind: 'review',
  label: fr`vue de données absente de l’export`,
  detail: fr`L’objet lit la vue de données ${id || '?'}, qui n’est pas dans le fichier : la table est devinée et les types des champs sont inconnus. Exportez les objets avec leurs objets liés.`
});
// Environnement d’une autre vue de données, qui garde la liste des remarques et la période de l’objet
const envFor = (base, view) =>
  Object.assign(viewEnv(base.cfg, view), {
    issues: base.issues,
    cfg: base.cfg,
    defaultRange: base.defaultRange,
    tz: base.tz
  });
// Vue de données d’un panneau TSVB : motif écrit en clair, vue de Kibana ({ id }) ou référence (index_pattern_ref_name)
function tsvbView(pattern, refName, obj, prefix, views, issues) {
  if (refName) {
    const r = refOf(obj, refName, prefix);
    if (r && views.has(r.id)) return views.get(r.id);
    if (r) {
      issues.push(missingView(r.id));
      return null;
    }
  }
  if (isObj(pattern) && pattern.id) {
    if (views.has(pattern.id)) return views.get(pattern.id);
    issues.push(missingView(pattern.id));
    return null;
  }
  if (typeof pattern === 'string' && pattern.trim())
    return { id: null, title: pattern.trim(), timeField: null, runtime: {}, fields: new Map() };
  return null;
}
// Script d’une mesure « math » de TSVB : seule l’arithmétique sur params.x se recopie telle quelle en Painless
const TSVB_MATH = /^[\s\d.+\-*/()]*(params\.[A-Za-z_]\w*[\s\d.+\-*/()]*)*$/;
function tsvbMetrics(series, env, used) {
  const metrics = {};
  const byId = new Map();
  const pathOf = id => (byId.has(id) && byId.get(id) ? byId.get(id) : '_count');
  const todoMetric = (type, why) =>
    env.issues.push({
      kind: 'todo',
      label: fr`mesure TSVB ${type}`,
      detail: why || fr`La mesure « ${type} » de TSVB se réécrit à la main.`
    });
  for (const m of series.metrics || []) {
    const name = aggName(used, m.type);
    const f = m.field;
    const simple = {
      avg: 'avg',
      sum: 'sum',
      min: 'min',
      max: 'max',
      cardinality: 'cardinality',
      value_count: 'value_count'
    }[m.type];
    if (m.type === 'count') byId.set(m.id, '_count');
    else if (simple) {
      metrics[name] = { [simple]: { field: f } };
      byId.set(m.id, name);
    } else if (m.type === 'percentile') {
      const ps = (m.percentiles || []).map(x => Number(x.value)).filter(Number.isFinite);
      metrics[name] = { percentiles: { field: f, percents: ps.length ? ps : [50] } };
      byId.set(m.id, `${name}.${ps.length ? ps[0] : 50}`);
    } else if (m.type === 'percentile_rank') {
      metrics[name] = { percentile_ranks: { field: f, values: (m.values || []).map(Number).filter(Number.isFinite) } };
      byId.set(m.id, name);
    } else if (m.type === 'std_deviation' || m.type === 'variance' || m.type === 'sum_of_squares') {
      if (m.mode && m.mode !== 'raw')
        todoMetric(
          `${m.type} (${m.mode})`,
          fr`Les bornes de l’écart type (upper, lower, band) se calculent à partir de la moyenne et de l’écart type.`
        );
      metrics[name] = { extended_stats: { field: f } };
      byId.set(m.id, `${name}.${m.type}`);
    } else if (m.type === 'derivative' || m.type === 'cumulative_sum' || m.type === 'serial_diff') {
      metrics[name] = {
        [m.type]: Object.assign({ buckets_path: pathOf(m.field) }, m.type === 'serial_diff' ? { lag: m.lag || 1 } : {})
      };
      byId.set(m.id, name);
      if (m.type === 'derivative' && m.unit)
        env.issues.push({
          kind: 'review',
          label: fr`dérivée par ${m.unit} (TSVB)`,
          detail: fr`TSVB ramène la dérivée à ${m.unit} ; la traduction donne la différence par tranche : divisez par la durée de la tranche exprimée en ${m.unit}.`
        });
    } else if (m.type === 'moving_average') {
      metrics[name] = {
        moving_fn: {
          buckets_path: pathOf(m.field),
          window: m.window || 5,
          script: 'MovingFunctions.unweightedAvg(values)'
        }
      };
      byId.set(m.id, name);
      if (m.model_type && m.model_type !== 'simple')
        env.issues.push({
          kind: 'review',
          label: fr`moyenne mobile ${m.model_type} (TSVB)`,
          detail: fr`La traduction calcule une moyenne mobile simple.`
        });
    } else if (m.type === 'positive_only') {
      metrics[name] = {
        bucket_script: { buckets_path: { value: pathOf(m.field) }, script: 'params.value > 0.0 ? params.value : 0.0' }
      };
      byId.set(m.id, name);
    } else if (m.type === 'positive_rate') {
      // Compteur cumulatif : maximum par tranche, dérivée, partie positive, comme la requête de TSVB
      const mx = aggName(used, 'max');
      const dv = aggName(used, 'derivee');
      metrics[mx] = { max: { field: f } };
      metrics[dv] = { derivative: { buckets_path: mx } };
      metrics[name] = {
        bucket_script: { buckets_path: { value: dv }, script: 'params.value > 0.0 ? params.value : 0.0' }
      };
      byId.set(m.id, name);
      if (m.unit)
        env.issues.push({
          kind: 'review',
          label: fr`taux par ${m.unit} (TSVB)`,
          detail: fr`TSVB ramène le taux à ${m.unit} ; la traduction donne l’accroissement par tranche : divisez par la durée de la tranche exprimée en ${m.unit}.`
        });
    } else if (m.type === 'filter_ratio') {
      if (m.metric_agg && m.metric_agg !== 'count') {
        todoMetric(
          `filter_ratio (${m.metric_agg})`,
          fr`Le rapport porte sur ${m.metric_agg} de ${m.field || '?'} sous deux filtres : à écrire avec ${m.metric_agg}If.`
        );
        continue;
      }
      const q = v =>
        queryDSL(typeof v === 'string' ? { query: v, language: 'lucene' } : v || {}, env, env.issues) || {
          match_all: {}
        };
      const n = aggName(used, 'numerateur');
      const d = aggName(used, 'denominateur');
      metrics[n] = { filter: q(m.numerator) };
      metrics[d] = { filter: q(m.denominator) };
      metrics[name] = {
        bucket_script: {
          buckets_path: { n: `${n}._count`, d: `${d}._count` },
          script: 'params.d > 0 ? params.n / params.d : 0'
        }
      };
      byId.set(m.id, name);
    } else if (m.type === 'calculation' || m.type === 'math') {
      const vars = {};
      for (const v of m.variables || []) if (v.name) vars[v.name] = pathOf(v.field);
      const script = String(m.script || '');
      if (m.type === 'math' && !TSVB_MATH.test(script)) {
        todoMetric(
          'math',
          fr`Formule TinyMath « ${script} » : seules les quatre opérations sur params.x se traduisent automatiquement.`
        );
        continue;
      }
      metrics[name] = { bucket_script: { buckets_path: vars, script } };
      byId.set(m.id, name);
    } else if (m.type === 'top_hit') {
      if (m.agg_with && m.agg_with !== 'noop' && (m.size || 1) > 1)
        env.issues.push({
          kind: 'review',
          label: fr`top_hit combiné (${m.agg_with})`,
          detail: fr`TSVB combine les valeurs des documents retenus ; la traduction renvoie le premier.`
        });
      metrics[name] = {
        top_metrics: {
          metrics: [{ field: f }],
          sort: { [m.order_by || env.timeField || '@timestamp']: m.order || 'desc' }
        }
      };
      byId.set(m.id, name);
    } else if (m.type === 'static') byId.set(m.id, null);
    else
      todoMetric(
        m.type,
        m.type === 'series_agg'
          ? fr`L’agrégation entre séries se calcule sur le résultat de chaque série : à reprendre.`
          : undefined
      );
  }
  return { metrics, byId };
}
function tsvbQueries(params, base, obj, prefix, views, extra) {
  const out = [];
  const type = params.type || 'timeseries';
  if (type === 'markdown' && (params.series || []).some(x => !x.hidden) && /\{\{/.test(params.markdown || ''))
    base.issues.push({
      kind: 'review',
      label: 'TSVB Markdown',
      detail: fr`Le texte et ses variables se recréent dans un panneau texte ; les séries sont traduites ci-dessous.`
    });
  if ((params.annotations || []).length)
    base.issues.push({
      kind: 'review',
      label: 'annotations TSVB',
      detail: fr`${params.annotations.length} annotation(s) à recréer (requête d’annotations de Grafana).`
    });
  let panelView = tsvbView(params.index_pattern, params.index_pattern_ref_name, obj, prefix, views, base.issues);
  if (!panelView && !params.index_pattern_ref_name && !(isObj(params.index_pattern) && params.index_pattern.id)) {
    // Sans index nommé, TSVB lit la vue de données par défaut de l’espace
    panelView = views.defaultId ? views.get(views.defaultId) : null;
    base.issues.push(
      panelView
        ? {
            kind: views.defaultFromConfig ? 'info' : 'review',
            label: fr`TSVB sur la vue de données par défaut`,
            detail: fr`Le panneau ne nomme pas d’index : Kibana lit la vue de données par défaut de l’espace, ${views.defaultFromConfig ? fr`${panelView.title} d’après les paramètres exportés` : fr`supposée être ${panelView.title}, la seule vue de l’export`}.`
          }
        : {
            kind: 'review',
            label: fr`TSVB sur la vue de données par défaut`,
            detail: fr`Le panneau ne nomme pas d’index : Kibana lit la vue de données par défaut de l’espace, inconnue ici. La table par défaut est utilisée.`
          }
    );
  }
  const penv = envFor(base, panelView);
  // Hors des courbes, TSVB affiche par défaut la valeur de la dernière tranche (time_range_mode: last_value)
  const lastValue = type !== 'timeseries' && params.time_range_mode !== 'entire_time_range';
  if (lastValue && type !== 'markdown')
    base.issues.push({
      kind: 'review',
      label: fr`valeur de la dernière tranche (TSVB)`,
      detail: fr`Le panneau affiche la valeur de la dernière tranche de temps : le SQL renvoie toutes les tranches, retenez la dernière (ORDER BY … DESC LIMIT 1).`
    });
  if (params.ignore_global_filter)
    base.issues.push({
      kind: 'review',
      label: fr`filtres globaux ignorés (TSVB)`,
      detail: fr`Le panneau ignore la requête et les filtres du tableau de bord.`
    });
  const panelFilter = queryDSL(params.filter || {}, penv, base.issues);
  let dropped = false;
  for (const s of params.series || []) {
    if (s.hidden) continue;
    const senv = s.override_index_pattern
      ? envFor(
          base,
          tsvbView(s.series_index_pattern, s.series_index_pattern_ref_name, obj, prefix, views, base.issues) ||
            panelView
        )
      : penv;
    const tf = (s.override_index_pattern && s.series_time_field) || params.time_field || senv.timeField;
    if (!tf && (type === 'timeseries' || lastValue))
      base.issues.push({
        kind: 'todo',
        label: fr`TSVB sans champ de temps`,
        detail: fr`Ni le panneau ni la vue de données ne nomment le champ de temps des tranches.`
      });
    const used = new Set();
    const { metrics, byId } = tsvbMetrics(s, senv, used);
    const lastMetric = (s.metrics || [])[(s.metrics || []).length - 1];
    const shape = Object.assign({ dims: [], values: [] }, s.separate_axis ? { axis: 'right' } : {});
    if (lastMetric && byId.get(lastMetric.id))
      shape.values.push({
        path: byId.get(lastMetric.id),
        label: s.label || metricLabel(lastMetric.type, lastMetric.field),
        format: /^(percent|bytes)$/.test(s.formatter) ? s.formatter : undefined,
        approx: /^percentile|cardinality/.test(lastMetric.type)
      });
    let aggs = metrics;
    if ((type === 'timeseries' || lastValue) && tf) {
      let iv = (s.override_index_pattern && s.series_interval) || params.interval || 'auto';
      if (/^>=/.test(iv)) {
        base.issues.push({
          kind: 'review',
          label: fr`intervalle minimal ${iv} (TSVB)`,
          detail: fr`TSVB choisit l’intervalle d’après la période, sans descendre sous ce minimum.`
        });
        iv = 'auto';
      }
      const hist = {
        date_histogram: histogramDSL(tf, iv, base, {
          min_doc_count: 0,
          extended_bounds: { min: TIME_FROM, max: TIME_TO }
        })
      };
      if (Object.keys(metrics).length) hist.aggs = metrics;
      aggs = { periode: hist };
      shape.dims.push(shapeDim('periode', hist, null, 'x'));
    }
    const wrap = (name, def) => {
      if (Object.keys(aggs).length) def.aggs = aggs;
      const n = aggName(used, name);
      shape.dims.unshift(shapeDim(n, def, null, 'by'));
      aggs = { [n]: def };
    };
    if (s.split_mode === 'terms' && s.terms_field) {
      const fields = [].concat(s.terms_field);
      // Tri des groupes par une mesure : TSVB la recalcule directement sous le terms, sur toute la période
      const om =
        s.terms_order_by && !/^_(count|key)$/.test(s.terms_order_by)
          ? (s.metrics || []).find(m => m.id === s.terms_order_by)
          : null;
      const simple =
        om &&
        { avg: 'avg', sum: 'sum', min: 'min', max: 'max', cardinality: 'cardinality', value_count: 'value_count' }[
          om.type
        ];
      if (om && !simple && om.type !== 'count')
        base.issues.push({
          kind: 'review',
          label: fr`tri des groupes TSVB`,
          detail: fr`Les groupes sont triés par la mesure ${om.type}, recalculée sur la période : la traduction les trie par nombre de documents.`
        });
      const ordName = simple ? aggName(used, `ordre_${om.type}`) : null;
      const order = { [ordName || (s.terms_order_by === '_key' ? '_key' : '_count')]: s.terms_direction || 'desc' };
      wrap(
        fields[0],
        fields.length > 1
          ? { multi_terms: { terms: fields.map(f => ({ field: f })), size: +s.terms_size || 10, order } }
          : {
              terms: Object.assign(
                { field: fields[0], size: +s.terms_size || 10, order },
                s.terms_include ? { include: s.terms_include } : {},
                s.terms_exclude ? { exclude: s.terms_exclude } : {}
              )
            }
      );
      if (ordName) {
        const top = Object.values(aggs)[0];
        top.aggs = Object.assign({ [ordName]: { [simple]: { field: om.field } } }, top.aggs || {});
      }
    } else if (s.split_mode === 'filters' && (s.split_filters || []).length) {
      const filters = {};
      for (const f of s.split_filters)
        filters[f.label || (f.filter && f.filter.query) || f.id] = queryDSL(f.filter || {}, senv, base.issues) || {
          match_all: {}
        };
      wrap(fr`filtres`, { filters: { filters } });
    }
    if (type === 'table' && params.pivot_id)
      wrap(String(params.pivot_id), { terms: { field: params.pivot_id, size: +params.pivot_rows || 10 } });
    if (lastMetric && lastMetric.type === 'static')
      base.issues.push({
        kind: 'review',
        label: fr`valeur fixe (TSVB)`,
        detail: fr`La série « ${s.label || s.id} » affiche la valeur ${lastMetric.value} : une constante à recréer dans le panneau.`
      });
    const queries = [panelFilter, queryDSL(s.filter || {}, senv, base.issues)].concat(extra.queries || []);
    const body = searchBody(Object.assign({}, senv, { timeField: tf }), {
      queries,
      filters: extra.filters,
      extra: Object.assign({ size: 0 }, Object.keys(aggs).length ? { aggs } : {})
    });
    if (type === 'timeseries' && params.drop_last_bucket !== 0 && s.series_drop_last_bucket !== 0 && !dropped) {
      dropped = true;
      base.issues.push({
        kind: 'review',
        label: fr`dernière tranche écartée (TSVB)`,
        detail: fr`TSVB masque par défaut la dernière tranche, incomplète ; le SQL la renvoie.`
      });
    }
    out.push({
      title: s.label || fr`Série ${out.length + 1}`,
      pattern: senv.pattern,
      dsl: body,
      shape: Object.assign(
        shape,
        { mark: s.chart_type === 'bar' ? 'bar' : 'line', last: lastValue },
        // Nom de la série dans un texte TSVB : {{ libelle.var_name.last.formatted }}
        type === 'markdown' && {
          variable: s.var_name || '',
          label: s.label || (lastMetric ? metricLabel(lastMetric.type, lastMetric.field) : '')
        }
      )
    });
  }
  return out;
}

/* ---------- Lens ---------- */
// Noms des versions 7 (avg, cardinality) et des suivantes (average, unique_count)
const LENS_METRIC = {
  avg: 'avg',
  cardinality: 'cardinality',
  average: 'avg',
  sum: 'sum',
  min: 'min',
  max: 'max',
  unique_count: 'cardinality',
  standard_deviation: 'extended_stats',
  median: 'percentiles',
  percentile: 'percentiles',
  percentile_rank: 'percentile_ranks',
  last_value: 'top_metrics',
  count: 'value_count'
};
const LENS_KIND = lazy(() => ({
  lnsXY: fr`graphique XY`,
  lnsPie: fr`secteurs`,
  lnsDatatable: fr`tableau`,
  lnsMetric: fr`métrique`,
  lnsLegacyMetric: fr`métrique`,
  lnsHeatmap: fr`carte de chaleur`,
  lnsGauge: fr`jauge`,
  lnsTagcloud: fr`nuage de mots`,
  lnsChoropleth: fr`carte choroplèthe`,
  lnsMosaic: fr`mosaïque`,
  lnsWaffle: fr`gaufre`,
  lnsTreemap: 'treemap'
}));
// Replis d’une couche, dans l’ordre où Kibana les applique : { fn, gone: [colonnes qui disparaissent] }
function folded(viz, l, cells, split, trend) {
  const one = (fn, gone) => (fn && gone.length ? [{ fn, gone }] : []);
  if (Array.isArray(viz.layers) && isObj(l.collapseFns))
    return Object.entries(l.collapseFns).flatMap(([id, fn]) => one(fn, [id]));
  if (Array.isArray(viz.layers)) return one(l.collapseFn, split);
  if (cells.length) return cells.flatMap(c => one(c.collapseFn, [c.columnId]));
  return one(viz.collapseFn, [trend ? viz.trendlineBreakdownByAccessor : viz.breakdownByAccessor].filter(Boolean));
}
const isRecords = f => !f || f === '___records___' || f === 'Records';
function lensLooks(attrs) {
  const viz = (attrs.state || {}).visualization || {};
  const layers = Array.isArray(viz.layers) ? viz.layers.filter(isObj) : [];
  return (layerId, cols, bucketIds) => {
    // Chiffre avec sa tendance : une couche de plus, dont Lens tire la courbe posée derrière le chiffre
    const trend = !!viz.trendlineLayerId && viz.trendlineLayerId === layerId;
    const l =
      layers.find(x => x.layerId === layerId) ||
      (layers.length ? {} : trend ? { metricAccessor: viz.trendlineMetricAccessor } : viz);
    const series = String(l.seriesType || viz.preferredSeriesType || 'bar_stacked');
    const split = [].concat(l.splitAccessors || l.splitAccessor || []);
    const named = [].concat(
      l.accessors || [],
      l.metrics || l.metric || [],
      l.metricAccessor || [],
      l.secondaryMetricAccessor || [],
      l.valueAccessor || []
    );
    const shown = new Set(named.filter(id => cols[id]));
    // Une colonne citée par une autre (formule, cumul) est un calcul intermédiaire : Lens ne l’affiche pas
    const inner = new Set(Object.values(cols).flatMap(c => c.references || []));
    // Regroupements qu’un tableau met en travers : une colonne par valeur
    const cells = Array.isArray(viz.columns) ? viz.columns.filter(isObj) : [];
    // Un chiffre montre sa mesure principale d’abord ; ailleurs, Lens suit l’ordre des colonnes
    const rank = layers.length ? [] : named;
    return {
      trend,
      layer: l,
      // Axe de droite : une autre échelle, donc un autre graphique au rendu
      axis: (l.yConfig || []).some(y => isObj(y) && y.axisMode === 'right') ? 'right' : undefined,
      fit: /^(Zero|Linear|Carry|Lookahead|Nearest|Average)$/.test(viz.fittingFunction)
        ? viz.fittingFunction
        : undefined,
      // Regroupements repliés (« Collapse by ») : Kibana les demande, puis réunit leurs valeurs avant de dessiner
      folds: folded(viz, l, cells, split, trend).filter(f => f.gone.some(id => bucketIds.includes(id))),
      place: id => {
        const i = rank.indexOf(id);
        return i < 0 ? rank.length : i;
      },
      mark: trend
        ? 'area'
        : /^line/.test(series)
          ? 'line'
          : /^area/.test(series)
            ? 'area'
            : /horizontal/.test(series)
              ? 'hbar'
              : 'bar',
      stacked: /stacked/.test(series),
      role: id =>
        id === l.xAccessor
          ? 'x'
          : cells.some(c => c.columnId === id && c.isTransposed)
            ? 'col'
            : split.includes(id) || id === l.yAccessor || id === l.breakdownByAccessor
              ? 'by'
              : bucketIds.length > 1 && !l.xAccessor && cols[id].operationType === 'date_histogram'
                ? 'x'
                : undefined,
      values: order => order.filter(id => !cols[id].isBucketed && (shown.size ? shown.has(id) : !inner.has(id)))
    };
  };
}
/*
 * Colonnes décalées dans le temps (« la veille ») : Kibana les demande sur la période décalée et les pose sur les mêmes
 * tranches. Chaque décalage donne ici sa requête, avec les mêmes regroupements. Une formule qui mêle deux périodes garde
 * sa remarque.
 */
function lensPeriods(layer) {
  const cols = Object.entries(layer.columns);
  const cited = new Set(cols.flatMap(([, c]) => (isObj(c) && c.references) || []));
  const shifts = [
    ...new Set(cols.filter(([id, c]) => isObj(c) && c.timeShift && !cited.has(id)).map(([, c]) => c.timeShift))
  ];
  if (!shifts.length) return [[layer, null]];
  const only = keep => {
    const columns = Object.fromEntries(cols.filter(([, c]) => c.isBucketed || keep(c)));
    return Object.assign({}, layer, { columns, columnOrder: (layer.columnOrder || []).filter(id => columns[id]) });
  };
  const out = cols.some(([, c]) => !c.isBucketed && !c.timeShift) ? [[only(c => !c.timeShift), null]] : [];
  return out.concat(shifts.map(x => [only(c => c.timeShift === x), x]));
}
const SHIFT_MS = { s: 1000, m: 60000, h: 3600000, d: 86400000, w: 604800000, M: 2592000000, y: 31536000000 };
// Requête sur la période décalée : ses deux bornes, partout où elles servent
function shiftQuery(dsl, shift, seconds) {
  const m = /^(\d+)([smhdwMy])$/.exec(String(shift).trim());
  const by = m ? `${m[1]}${m[2]}` : `${Math.round(seconds)}s`;
  return {
    ms: m ? Number(m[1]) * SHIFT_MS[m[2]] : Math.round(seconds) * 1000,
    dsl: JSON.parse(JSON.stringify(dsl).replace(/\{\{time_(from|to)\}\}(\|\|)?/g, (x, w) => `{{time_${w}}}||-${by}`))
  };
}
function lensLayers(attrs, obj, prefix, views, base, extra) {
  const st = attrs.state || {};
  const ds = st.datasourceStates || {};
  const formBased = ds.formBased || ds.indexpattern || null;
  const out = [];
  const looks = lensLooks(attrs);
  const textLayers =
    ds.textBased && isObj(ds.textBased.layers) ? Object.entries(ds.textBased.layers).filter(([, l]) => isObj(l)) : [];
  if (textLayers.length || (isObj(st.query) && st.query.esql !== undefined)) {
    const list = textLayers.length ? textLayers : [['', { query: st.query, columns: [] }]];
    for (const [layerId, layer] of list) {
      const esql = (isObj(layer.query) && layer.query.esql) || (isObj(st.query) && st.query.esql) || '';
      if (!esql) continue;
      // Filtres et requête du tableau de bord, et la période quand la couche a un champ de temps : Kibana les joint au texte
      const global = !layer.ignoreGlobalFilters;
      const env = Object.assign({}, base, { timeField: layer.timeField || null });
      const { query } = searchBody(env, {
        queries: global ? extra.queries || [] : [],
        filters: global ? extra.filters || [] : []
      });
      out.push({
        title: list.length > 1 ? fr`Couche ${out.length + 1}` : fr`Requête`,
        esql: String(esql),
        filter: query || null,
        vars: base.vars || {},
        pattern: esqlSource(esql),
        shape: esqlShape(layer, layerId, attrs)
      });
    }
    return out;
  }
  if (!formBased || !isObj(formBased.layers) || !Object.keys(formBased.layers).length) {
    base.issues.push({
      kind: 'todo',
      label: fr`Lens sans couche de données`,
      detail: fr`L’état de la visualisation ne contient aucune couche formBased ou indexpattern.`
    });
    return out;
  }
  const adHoc = st.adHocDataViews || {};
  // Une vue propre au panneau est nommée dans l’état, et non dans les références de l’objet enregistré
  const inner = name =>
    (Array.isArray(st.internalReferences) ? st.internalReferences : []).find(r => isObj(r) && r.name === name);
  const viz = isObj(st.visualization) ? st.visualization : {};
  const type = attrs.visualizationType;
  const drawing = Array.isArray(viz.layers) ? viz.layers.filter(isObj) : [];
  const lines = id => drawing.find(l => l.layerId === id && l.layerType === 'referenceLine');
  const own = Object.entries(formBased.layers).filter(
    ([, l]) => isObj(l) && isObj(l.columns) && Object.keys(l.columns).length
  );
  // Lignes de référence à valeur fixe : Kibana ne demande rien à la base, elles se posent sur le graphique
  const refs = [];
  const asked = own.filter(([id, l]) => {
    const rl = lines(id);
    if (!rl || !own.some(([x]) => !lines(x))) return true;
    const r = referenceLines(rl, l.columns);
    refs.push(...r.refs);
    return r.open.length > 0;
  });
  const parts = asked.flatMap(([id, l]) => lensPeriods(l).map(([x, shift]) => [id, x, shift]));
  for (const [layerId, layer, shift] of parts) {
    const ref =
      refOf(obj, `indexpattern-datasource-layer-${layerId}`, prefix) ||
      inner(`indexpattern-datasource-layer-${layerId}`) ||
      refOf(obj, 'indexpattern-datasource-current-indexpattern', prefix);
    const viewId = (ref && ref.id) || layer.indexPatternId;
    const view =
      views.get(viewId) ||
      (adHoc[viewId] ? readDataView(viewId, Object.assign({}, adHoc[viewId], { fields: [] })) : null);
    if (!view) base.issues.push(missingView(viewId));
    const env = envFor(base, view);
    const cols = Object.assign({}, layer.columns);
    if (Number(layer.sampling) > 0 && Number(layer.sampling) < 1)
      env.issues.push({
        kind: 'info',
        label: fr`échantillonnage`,
        detail: fr`Kibana lit ici ${Number(layer.sampling) * 100} % des documents et estime le total. Le SQL les lit tous : ses valeurs sont exactes, un peu différentes de celles de Kibana.`
      });
    // Les colonnes de calcul d’une formule sont refaites d’après son texte, comme Kibana le fait à l’ouverture
    for (const [id, c] of Object.entries(cols)) {
      const text = c.operationType === 'formula' ? String((c.params || {}).formula || '') : '';
      if (!text || Number.isFinite(Number(text))) continue;
      try {
        const made = formulaColumns(id, c);
        for (const x of Object.keys(cols)) if (x.startsWith(`${id}X`)) delete cols[x];
        Object.assign(cols, made.cols, { [id]: Object.assign({}, c, { references: [made.root] }) });
      } catch (e) {
        // Texte que Passerelle ne lit pas : les colonnes de l’export, s’il les porte
        if (!(c.references || []).length)
          env.issues.push({ kind: 'todo', label: fr`colonne Lens « ${c.label || id} »`, detail: e.message });
      }
    }
    const order = (layer.columnOrder || Object.keys(cols)).filter(id => cols[id]);
    for (const id of Object.keys(cols)) if (!order.includes(id)) order.push(id);
    const used = new Set();
    const metrics = {};
    env.added = { other: {}, auto: {}, steps: {} };
    // La période s’applique à la date que l’histogramme découpe, et non au champ de temps de la vue
    const dated = Object.values(cols)
      .filter(c => c.operationType === 'date_histogram' && c.sourceField && !(c.params || {}).ignoreTimeRange)
      .map(c => c.sourceField);
    if (dated.length) env.timeFields = [...new Set(dated)];
    const bucketIds = order.filter(id => cols[id].isBucketed);
    const look = looks(layerId, cols, bucketIds);
    const shape = Object.assign(
      { dims: [], values: [], mark: look.mark, stacked: look.stacked },
      look.trend ? { trend: true } : {},
      look.fit ? { fit: look.fit } : {},
      look.axis ? { axis: look.axis } : {}
    );
    const rl = lines(layerId);
    if (rl) shape.reference = referenceLines(rl, cols).open;
    const { sort, ...frame } = look.trend || rl ? {} : panelLook(type, viz, cols);
    Object.assign(shape, frame);
    const bounds = look.trend ? [] : boundIds(type, viz, cols);
    const hasHistogram = bucketIds.some(id => cols[id].operationType === 'date_histogram');
    inheritFilters(cols);
    // Colonnes du tableau que Kibana calcule, dans l’ordre où il les calcule : voir kibana-table.js
    const steps = [];
    const ids = new Map();
    const done = new Set();
    const lost = new Set();
    // La colonne de calcul d’une formule prend le nom de la formule affichée
    const labels = new Map();
    for (const c of Object.values(cols))
      if (c.operationType === 'formula' && (c.references || [])[0]) labels.set(c.references[0], c.label);
    const step = (id, x) => {
      const n = `c${steps.length + 1}`;
      steps.push(Object.assign({ id: n }, x));
      ids.set(id, n);
      return n;
    };
    // Une colonne se résout après celles qu’elle cite (formules, cumuls, dérivées)
    function resolve(id) {
      if (done.has(id) || !cols[id] || cols[id].isBucketed) return ids.get(id);
      done.add(id);
      for (const r of cols[id].references || []) resolve(r);
      try {
        lensColumn(id, cols[id]);
      } catch (e) {
        lost.add(id);
        env.issues.push({ kind: 'todo', label: fr`colonne Lens « ${cols[id].label || id} »`, detail: e.message });
      }
      return ids.get(id);
    }
    const of = id => {
      const x = resolve(id);
      if (!x) throw new Error(fr`colonne citée introuvable`);
      return x;
    };
    const nameOf = (id, c) =>
      aggName(
        used,
        labels.get(id) ||
          (c.customLabel && c.label
            ? c.label
            : `${c.operationType}${!isRecords(c.sourceField) ? `_${c.sourceField}` : ''}`)
      );
    function lensColumn(id, c) {
      const p = c.params || {};
      const ref = (c.references || [])[0];
      switch (c.operationType) {
        case 'formula':
          if (ref) ids.set(id, of(ref));
          else if (Number.isFinite(Number(p.formula)) && p.formula !== undefined)
            step(id, { op: 'const', value: Number(p.formula) });
          return;
        case 'static_value':
          step(id, {
            op: 'const',
            value: Number(p.value === undefined || p.value === null || p.value === '' ? 100 : p.value)
          });
          return;
        case 'math':
          if (p.tinymathAst === undefined) throw new Error(fr`formule sans arbre de calcul (tinymathAst)`);
          step(id, { op: 'math', ast: tinymath(p.tinymathAst, of) });
          return;
        case 'differences':
        case 'counter_rate':
        case 'moving_average':
          if (!hasHistogram) throw new Error(fr`« ${c.label || c.operationType} » demande un histogramme de dates`);
          step(id, {
            op: c.operationType,
            of: of(ref),
            ...(c.operationType === 'moving_average' && { window: p.window || 5 })
          });
          return;
        case 'cumulative_sum':
          step(id, { op: 'cumulative_sum', of: of(ref) });
          return;
        case 'overall_sum':
        case 'overall_min':
        case 'overall_max':
        case 'overall_average':
          step(id, { op: 'overall', fn: c.operationType.slice(8), of: of(ref) });
          return;
        case 'normalize_by_unit':
          step(id, { op: 'scale', of: of(ref), unit: p.unit || 's', last: durationOf(c.reducedTimeRange) });
          return;
        case 'now':
        case 'interval':
          step(id, { op: c.operationType });
          return;
        case 'time_range':
          step(id, { op: 'range' });
          return;
      }
      const { def, path, name } = lensMetric(c, nameOf(id, c), env);
      if (c.timeShift && !shift)
        env.issues.push({
          kind: 'todo',
          label: fr`décalage temporel (time shift)`,
          detail: fr`« ${c.label || name} » compare à la période décalée de ${c.timeShift} : une seconde requête sur cette période est nécessaire.`
        });
      const filters = [];
      if (c.filter && c.filter.query) filters.push(queryDSL(c.filter, env, env.issues) || { match_all: {} });
      // Plage de temps réduite : les dernières minutes de la période, sauf avec un histogramme de dates, où Lens l’ignore
      const last = !hasHistogram && env.timeField ? durationOf(c.reducedTimeRange) : null;
      if (last) filters.push({ range: { [env.timeField]: { gte: `${TIME_TO}||-${last}s`, lte: TIME_TO } } });
      const empty = !!p.emptyAsNull && /^(count|sum|unique_count|cardinality)$/.test(c.operationType);
      if (filters.length) {
        const q = filters.length > 1 ? { bool: { filter: filters } } : filters[0];
        const fname = aggName(used, `filtre_${name}`);
        metrics[fname] = path === '_count' ? { filter: q } : { filter: q, aggs: { [name]: def } };
        step(id, { op: 'path', path: path === '_count' ? `${fname}._count` : `${fname}>${path}`, empty });
        return;
      }
      if (path !== '_count') metrics[name] = def;
      step(id, { op: 'path', path, empty });
    }
    // Une borne fixe (minimum d’une jauge) ne se calcule pas dans la base
    const cited = new Set(Object.values(cols).flatMap(c => c.references || []));
    const seen = new Set(look.values(order));
    for (const id of order) if (cited.has(id) || seen.has(id) || constantOf(cols[id]) === null) resolve(id);
    // Lens ramène à l’unité de temps en dernier : une formule qui cite la colonne lit la valeur entière
    const scaled = new Map();
    for (const id of order)
      if (cols[id].timeScale && TIME_SCALED.has(cols[id].operationType) && ids.has(id)) {
        const n = `c${steps.length + 1}`;
        steps.push({
          id: n,
          op: 'scale',
          of: ids.get(id),
          unit: cols[id].timeScale,
          last: durationOf(cols[id].reducedTimeRange)
        });
        scaled.set(id, n);
      }
    const partial = bucketIds.some(
      id => cols[id].operationType === 'date_histogram' && (cols[id].params || {}).dropPartials
    );
    const shownIds = look
      .values(order)
      .concat(bounds.map(([, id]) => id))
      .filter((id, i, l) => ids.has(id) && l.indexOf(id) === i);
    const table = partial || look.folds.length > 0 || steps.some(x => x.op !== 'path');
    const byId = new Map(steps.map(x => [x.id, x]));
    const show = [];
    for (const id of shownIds) {
      const c = cols[id];
      const x = scaled.get(id) || ids.get(id);
      let path = byId.get(x).path;
      if (table) {
        path = aggName(used, c.label || labels.get(id) || c.operationType);
        show.push({ id: x, name: path });
      }
      shape.values.push({
        path,
        label: c.label || metricLabel(c.operationType, isRecords(c.sourceField) ? '' : c.sourceField),
        format: formatOf(c),
        approx: approximate(id, cols) || undefined,
        empty: !table && byId.get(x).empty ? true : undefined,
        ...(!look.trend && measureLook(type, viz, look.layer, id)),
        ...Object.fromEntries(
          bounds.filter(([, b]) => b === id && !look.values(order).includes(b)).map(([k]) => ['bound', k])
        )
      });
    }
    // Le SQL garde l’ordre des calculs ; le graphique, celui que le panneau donne à ses mesures
    const places = new Map(shape.values.map((v, i) => [v, look.place(shownIds[i])]));
    shape.values.sort((x, y) => places.get(x) - places.get(y));
    // Regroupements, dans l’ordre des colonnes : le premier est le plus extérieur
    let aggs = metrics;
    const path = [];
    const dimOf = new Map();
    let dateDim = null;
    for (const id of bucketIds.slice().reverse()) {
      const c = cols[id];
      const p = c.params || {};
      const name = aggName(
        used,
        c.operationType === 'date_histogram'
          ? 'periode'
          : c.sourceField
            ? String(c.sourceField).replace(/\.keyword$/, '')
            : c.operationType
      );
      let def;
      // Mesure qui range les groupes : elle existe aussi à leur niveau, comme dans la requête de Kibana
      let sorts = {};
      if (c.operationType === 'terms') {
        const fields = [c.sourceField].concat(p.secondaryFields || []);
        const ob = p.orderBy || { type: 'alphabetical' };
        const dir = String(p.orderDirection || (ob.type === 'alphabetical' ? 'asc' : 'desc'));
        let order;
        if (p.orderAgg && ob.type !== 'rare' && ob.type !== 'significant') {
          const m = lensMetric(p.orderAgg, aggName(used, `tri_${p.orderAgg.operationType}`), env);
          order = { [m.order || m.path]: dir };
          if (m.path !== '_count') sorts = { [m.name]: m.def };
        } else if (ob.type === 'alphabetical') order = { _key: dir };
        else if (ob.type === 'column') {
          const x = byId.get(ids.get(ob.columnId));
          const path = x && x.op === 'path' ? x.path : null;
          // Dans un tri, le nombre de documents d’un filtre s’écrit « filtre » (« filtre._count » est réservé aux pipelines)
          order = { [path ? sortPath(path, metrics) : '_key']: dir };
          const own = path && path !== '_count' ? path.split('>')[0].replace(/\._count$/, '') : null;
          const top =
            own &&
            (metrics[own] ? own : Object.keys(metrics).find(k => own.startsWith(`${k}.`) || own.startsWith(`${k}[`)));
          if (top) sorts = { [top]: metrics[top] };
        } else if (ob.type === 'rare')
          def = { rare_terms: { field: c.sourceField, max_doc_count: ob.maxDocCount || 1 } };
        else if (ob.type === 'significant') def = { significant_terms: { field: c.sourceField, size: p.size || 5 } };
        else order = { _count: dir };
        if (!def) {
          def =
            fields.length > 1
              ? { multi_terms: { terms: fields.map(f => ({ field: f })), size: p.size || 5, order } }
              : {
                  terms: Object.assign(
                    { field: c.sourceField, size: p.size || 5, order },
                    // Lens ne montre les documents sans valeur qu’avec le groupe « Autre »
                    p.missingBucket && p.otherBucket && (!c.dataType || c.dataType === 'string')
                      ? { missing: fr`(vide)` }
                      : {},
                    // Une liste qui ne contient qu’un texte vide ne restreint rien
                    chosen(p.include, p.includeIsRegex, 'include'),
                    chosen(p.exclude, p.excludeIsRegex, 'exclude')
                  )
                };
          if (p.otherBucket) env.added.other[name] = { label: fr`Autre` };
        }
      } else if (c.operationType === 'date_histogram') {
        def = {
          date_histogram: histogramDSL(
            c.sourceField || env.timeField,
            p.interval,
            env,
            p.includeEmptyRows || (p.includeEmptyRows === undefined && !since(obj, 8, 2))
              ? // Une date qui ignore la période ne s’étend pas jusqu’à ses bornes ; celle de la vue la suit toujours
                Object.assign(
                  { min_doc_count: 0 },
                  p.ignoreTimeRange && c.sourceField !== env.timeField
                    ? {}
                    : { extended_bounds: { min: TIME_FROM, max: TIME_TO } }
                )
              : { min_doc_count: 1 },
            name
          )
        };
        dateDim = name;
      } else if (c.operationType === 'range') {
        if (p.type === 'range')
          def = {
            range: {
              field: c.sourceField,
              ranges: (p.ranges || []).map(r =>
                Object.assign(
                  {},
                  r.from === null || r.from === undefined || r.from === -Infinity ? {} : { from: r.from },
                  r.to === null || r.to === undefined || r.to === Infinity ? {} : { to: r.to },
                  r.label ? { key: r.label } : {}
                )
              )
            }
          };
        else {
          // Le pas suit l’étendue des valeurs, lue d’abord ; 1 n’est qu’une valeur de départ
          def = { histogram: { field: c.sourceField, interval: 1, min_doc_count: p.includeEmptyRows ? 0 : 1 } };
          env.added.steps[name] = { field: c.sourceField, maxBars: Number(p.maxBars) || 49.5 };
        }
      } else if (c.operationType === 'filters') {
        const filters = {};
        (p.filters || []).forEach((f, i) => {
          filters[f.label || (f.input && f.input.query) || String(i)] = queryDSL(f.input || {}, env, env.issues) || {
            match_all: {}
          };
        });
        def = { filters: { filters: Object.keys(filters).length ? filters : { '*': { match_all: {} } } } };
      } else {
        env.issues.push({
          kind: 'todo',
          label: fr`regroupement Lens ${c.operationType}`,
          detail: fr`« ${c.label || c.operationType} » n’a pas de traduction automatique.`
        });
        continue;
      }
      const inside = Object.assign({}, aggs, sorts);
      if (Object.keys(inside).length) def.aggs = inside;
      shape.dims.unshift(shapeDim(name, def, c.operationType === 'date_histogram' ? null : c.label, look.role(id)));
      path.unshift(name);
      dimOf.set(id, shape.dims[0]);
      aggs = { [name]: def };
    }
    // Tri choisi dans l’en-tête d’un tableau : Kibana range les lignes après la requête
    if (sort) {
      const dim = dimOf.get(sort.id);
      const i = shownIds.indexOf(sort.id);
      if (dim) shape.sort = { dim: dim.name, desc: sort.desc };
      else if (i >= 0) shape.sort = { path: [...places.keys()][i].path, desc: sort.desc };
    }
    if (table)
      env.added.table = { path, date: dateDim, by: path.filter(n => n !== dateDim), partial, cols: steps, show };
    if (look.folds.length) {
      // Le panneau n’a plus que les regroupements qui restent ; « path » garde celui de la requête
      shape.path = path;
      env.added.table.folds = look.folds.map(({ fn, gone }) => {
        const out = new Set(gone.map(id => dimOf.get(id)));
        shape.dims = shape.dims.filter(d => !out.has(d));
        // L’ordre des lignes repliées ne se voit pas dans le panneau
        for (const d of shape.dims) d.tied = true;
        return { fn, by: shape.dims.map(d => d.name) };
      });
      env.issues.push({
        kind: 'info',
        label: fr`groupes repliés`,
        detail: fr`Lens réunit les groupes de ${look.folds.flatMap(f => f.gone.map(id => (cols[id] || {}).label || id)).join(', ')} après la requête (« Collapse by ») : le SQL le fait aussi.`
      });
    }
    const body = searchBody(env, {
      // Une couche qui ignore les filtres globaux ne reçoit ni ceux du tableau de bord ni ceux du panneau
      queries: layer.ignoreGlobalFilters ? [] : [queryDSL(st.query, env, env.issues)].concat(extra.queries || []),
      filters: layer.ignoreGlobalFilters
        ? []
        : (st.filters || []).map(f => filterDSL(f, env.issues)).concat(extra.filters || []),
      extra: Object.assign({ size: 0 }, Object.keys(aggs).length ? { aggs } : {})
    });
    const moved = shift ? shiftQuery(body, shift, base.defaultRange) : null;
    if (moved) for (const d of shape.dims) if (d.kind === 'time') d.shift = moved.ms;
    const title = Object.keys(formBased.layers).length > 1 ? fr`Couche ${out.length + 1}` : fr`Requête`;
    out.push({
      title: shift ? fr`${title}, période décalée de ${shift}` : title,
      pattern: env.pattern,
      dsl: moved ? moved.dsl : body,
      shape,
      view: env.added
    });
  }
  if (refs.length && out.length) out[0].shape.refs = refs;
  return out;
}
/*
 * Format choisi pour une colonne : son unité, ses décimales quand elles ne sont pas les deux de Lens, et le texte qui suit
 * le nombre. « percent », « bytes.1~/s », « number.0~ ms », « duration:seconds »
 */
function formatOf(c) {
  const f = isObj(c.params) && isObj(c.params.format) ? c.params.format : {};
  const p = isObj(f.params) ? f.params : {};
  const d = Number.isInteger(p.decimals) && p.decimals !== 2 ? Math.min(p.decimals, 20) : null;
  const after = typeof p.suffix === 'string' && p.suffix ? `~${p.suffix}` : '';
  if (f.id === 'duration') return `duration:${String(p.fromUnit || 'seconds').replace(/\W/g, '')}${after}`;
  if (f.id === 'percent' || f.id === 'bytes') return `${f.id}${d === null ? '' : `.${d}`}${after}`;
  return f.id === 'number' && (d !== null || after) ? `number${d === null ? '' : `.${d}`}${after}` : undefined;
}
/*
 * Forme d’un panneau ES|QL : la visualisation dit quelles colonnes du résultat sont des axes, des séries ou des valeurs.
 * « column » nomme la colonne telle quelle, sans passer par un chemin d’agrégation.
 */
function esqlShape(layer, layerId, attrs) {
  const viz = (attrs.state || {}).visualization || {};
  const layers = Array.isArray(viz.layers) ? viz.layers.filter(isObj) : [];
  const l = layers.find(x => x.layerId === layerId) || layers[0] || viz;
  const cols = new Map((layer.columns || []).filter(isObj).map(c => [c.columnId, c]));
  const series = String(l.seriesType || viz.preferredSeriesType || 'bar_stacked');
  const shape = {
    esql: true,
    dims: [],
    values: [],
    mark: /^line/.test(series) ? 'line' : /^area/.test(series) ? 'area' : /horizontal/.test(series) ? 'hbar' : 'bar',
    stacked: /stacked/.test(series)
  };
  const kind = c => ({ date: 'time', number: 'number' })[(c.meta || {}).type] || 'category';
  const dim = (id, role) => {
    const c = cols.get(id);
    if (!c || shape.dims.some(d => d.name === c.fieldName)) return;
    shape.dims.push(
      Object.assign(
        { name: c.fieldName, column: c.fieldName, kind: kind(c), label: c.label || c.fieldName },
        role ? { role } : {}
      )
    );
  };
  const val = id => {
    const c = cols.get(id);
    if (!c || shape.values.some(v => v.column === c.fieldName)) return;
    shape.values.push({
      path: c.fieldName,
      column: c.fieldName,
      label: c.label || c.fieldName,
      format: formatOf(c),
      ...measureLook(attrs.visualizationType, viz, l, id)
    });
  };
  if (attrs.visualizationType === 'lnsDatatable') {
    for (const c of viz.columns || [])
      if (!c.hidden) (cols.has(c.columnId) && kind(cols.get(c.columnId)) === 'number' ? val : dim)(c.columnId);
  } else {
    dim(l.xAccessor, 'x');
    for (const id of [].concat(
      l.splitAccessors || l.splitAccessor || [],
      l.yAccessor || [],
      l.breakdownByAccessor || [],
      l.primaryGroups || l.groups || [],
      l.secondaryGroups || [],
      l.tagAccessor || [],
      l.regionAccessor || []
    ))
      dim(id, 'by');
    for (const id of [].concat(
      l.accessors || [],
      l.metrics || l.metric || [],
      l.metricAccessor || [],
      l.secondaryMetricAccessor || [],
      l.valueAccessor || []
    ))
      val(id);
  }
  // Une visualisation sans accesseurs lisibles : toutes les colonnes, dans l’ordre du résultat
  if (!shape.values.length && !shape.dims.length) shape.all = true;
  if (l.layerType === 'referenceLine') {
    shape.reference = referenceLines(l, Object.fromEntries(cols)).open;
    return shape;
  }
  const { sort, ...frame } = panelLook(attrs.visualizationType, viz, Object.fromEntries(cols));
  Object.assign(shape, frame);
  const by = sort && cols.get(sort.id);
  if (by)
    shape.sort = Object.assign(
      shape.dims.some(d => d.name === by.fieldName) ? { dim: by.fieldName } : { path: by.fieldName },
      { desc: sort.desc }
    );
  return shape;
}
// Mesure de Lens → agrégation d’Elasticsearch, et le chemin où lire sa valeur
function lensMetric(c, name, env) {
  const p = c.params || {};
  if (c.operationType === 'count' && isRecords(c.sourceField)) return { path: '_count', name };
  const t = LENS_METRIC[c.operationType];
  if (!t) throw new Error(fr`opération « ${c.operationType} » sans traduction automatique`);
  const field = c.sourceField;
  if (t === 'percentiles') {
    const pc = c.operationType === 'median' ? 50 : p.percentile === undefined ? 95 : Number(p.percentile);
    return { def: { percentiles: { field, percents: [pc] } }, path: metricKeyPath(name, pc), name };
  }
  if (t === 'percentile_ranks') {
    const v = Number(p.value || 0);
    return { def: { percentile_ranks: { field, values: [v] } }, path: metricKeyPath(name, v), name };
  }
  if (t === 'top_metrics')
    return {
      def: { top_metrics: { metrics: [{ field }], sort: { [p.sortField || env.timeField || '@timestamp']: 'desc' } } },
      path: name,
      // Une agrégation à plusieurs mesures : le tri d’Elasticsearch veut le nom de celle qu’il lit
      order: `${name}[${field}]`,
      name
    };
  if (t === 'extended_stats') return { def: { extended_stats: { field } }, path: `${name}.std_deviation`, name };
  return { def: { [t]: { field } }, path: name, name };
}
// Chemin d’une mesure dans un tri : top_metrics y veut le nom du champ lu, « filtre._count » s’écrit « filtre »
function sortPath(path, metrics) {
  let at = metrics;
  let def = null;
  for (const n of path.split('>')) {
    def = at && at[n];
    at = def && def.aggs;
  }
  return def && def.top_metrics ? `${path}[${def.top_metrics.metrics[0].field}]` : path.replace(/\._count$/, '');
}
// Le filtre d’une formule ou d’un calcul vaut pour les mesures qu’il cite et qui n’ont pas le leur
function inheritFilters(cols) {
  const push = (c, filter, seen) => {
    for (const r of c.references || []) {
      const x = cols[r];
      if (!x || seen.has(r)) continue;
      seen.add(r);
      if (x.filter) continue;
      cols[r] = Object.assign({}, x, { filter });
      push(x, filter, seen);
    }
  };
  for (const c of Object.values(cols)) if (c.references && c.filter && c.filter.query) push(c, c.filter, new Set());
}
// Valeurs retenues ou écartées d’un top N de Lens : une liste, ou un seul motif
function chosen(values, regex, key) {
  const l = [].concat(values ?? []).filter(v => v !== '');
  return l.length ? { [key]: regex ? String(l[0]) : l } : {};
}
// Opérations que Lens sait ramener à une unité de temps
const TIME_SCALED = new Set(['count', 'sum', 'formula', 'differences', 'moving_average', 'counter_rate']);
const durationOf = v => {
  const m = /^(\d+)(s|m|h|d|w|M|y)$/.exec(String(v || ''));
  return m ? +m[1] * { s: 1, m: 60, h: 3600, d: 86400, w: 604800, M: 2592000, y: 31536000 }[m[2]] : null;
};
// Versions d’un panneau par valeur : la sienne, sinon celles du tableau de bord
const versionsOf = (p, o) => ({
  migrationVersion: typeof p.version === 'string' ? { panneau: p.version } : o.migrationVersion,
  coreMigrationVersion: typeof p.version === 'string' ? undefined : o.coreMigrationVersion,
  typeMigrationVersion: typeof p.version === 'string' ? undefined : o.typeMigrationVersion
});
// L’objet a-t-il été enregistré, ou migré, par Kibana « major.minor » ou une version plus récente ?
function since(obj, major, minor) {
  const v = [
    obj && obj.typeMigrationVersion,
    obj && obj.coreMigrationVersion,
    ...Object.values((obj && obj.migrationVersion) || {})
  ].filter(x => typeof x === 'string');
  return v.some(x => {
    const [a, b] = x.split('.').map(Number);
    return a > major || (a === major && b >= minor);
  });
}
function approximate(id, cols, seen = new Set()) {
  const c = cols[id];
  if (!c || seen.has(id)) return false;
  seen.add(id);
  return (
    /^(percentile|median|unique_count|cardinality)/.test(c.operationType) ||
    (c.references || []).some(r => approximate(r, cols, seen))
  );
}
// Arbre d’une formule (tinymath) → calcul de kibana-table.js ; « of » donne la colonne d’une variable
function tinymath(n, of) {
  if (typeof n === 'number') return n;
  if (typeof n === 'string') return { ref: of(n) };
  if (isObj(n) && n.type === 'variable') return { ref: of(n.value) };
  if (isObj(n) && n.type === 'function') {
    if (!knownMath(n.name)) throw new Error(fr`fonction de formule « ${n.name} » sans traduction automatique`);
    return { fn: n.name, args: (n.args || []).map(x => tinymath(x, of)) };
  }
  throw new Error(fr`fonction de formule « ${isObj(n) ? n.name : n} » sans traduction automatique`);
}

/* ---------- Règles d’alerte ---------- */
const COMPARATORS = {
  '>': '>',
  '<': '<',
  '>=': '>=',
  '<=': '<=',
  between: 'BETWEEN',
  notBetween: 'NOT BETWEEN',
  'more than': '>',
  'less than': '<',
  'more than or equals': '>=',
  'less than or equals': '<=',
  equals: '=',
  'not equals': '!='
};
const windowOf = (size, unit) => (size ? `now-${size}${{ s: 's', m: 'm', h: 'h', d: 'd' }[unit] || 'm'}` : null);
// Critère d’une règle de seuil de logs → clause DSL
function logCriterion(c) {
  const f = c.field;
  const v = c.value;
  switch (c.comparator) {
    case 'equals':
      return { match_phrase: { [f]: v } };
    case 'does not equal':
      return { bool: { must_not: { match_phrase: { [f]: v } } } };
    case 'matches':
      return { match: { [f]: v } };
    case 'does not match':
      return { bool: { must_not: { match: { [f]: v } } } };
    case 'matches phrase':
      return { match_phrase: { [f]: v } };
    case 'does not match phrase':
      return { bool: { must_not: { match_phrase: { [f]: v } } } };
    case 'more than':
      return { range: { [f]: { gt: v } } };
    case 'less than':
      return { range: { [f]: { lt: v } } };
    case 'more than or equals':
      return { range: { [f]: { gte: v } } };
    case 'less than or equals':
      return { range: { [f]: { lte: v } } };
  }
  return null;
}
/*
 * Règle → corps de recherche sur sa fenêtre de temps, et seuil. Le SQL rend la valeur évaluée et la décision
 * (colonne declenchee) ; la planification et les actions se recréent dans l’outil d’alerte cible.
 */
function ruleQuery(a, base, views, obj) {
  const p = a.params || {};
  const type = a.alertTypeId || a.rule_type_id || a.ruleTypeId;
  const issues = base.issues;
  const threshold = Array.isArray(p.threshold)
    ? p.threshold
    : p.threshold !== undefined && !isObj(p.threshold)
      ? [p.threshold]
      : [];
  const metric = () => (p.aggType && p.aggType !== 'count' ? { valeur: { [p.aggType]: { field: p.aggField } } } : null);
  // Groupes : les termSize premiers selon la mesure (croissante pour min), ou selon le nombre de documents, comme Kibana
  const grouped = aggs =>
    p.groupBy === 'top' && p.termField
      ? {
          groupe: Object.assign(
            {
              terms: Object.assign(
                { field: [].concat(p.termField)[0], size: p.termSize || 5 },
                aggs ? { order: { valeur: p.aggType === 'min' ? 'asc' : 'desc' } } : {}
              )
            },
            aggs ? { aggs } : {}
          )
        }
      : aggs;
  if ([].concat(p.termField || []).length > 1)
    issues.push({
      kind: 'review',
      label: fr`regroupement sur plusieurs champs`,
      detail: fr`La règle groupe par plusieurs champs ; la traduction groupe par le premier.`
    });
  const finish = (pattern, env, queries, filters, aggs, tf) => {
    const win = windowOf(p.timeWindowSize, p.timeWindowUnit);
    const q = queries.slice();
    if (win && tf) q.push({ range: { [tf]: { gte: win } } });
    const body = searchBody(Object.assign({}, env, { timeField: null }), {
      queries: q,
      filters,
      extra: Object.assign({ size: 0 }, aggs ? { aggs } : {})
    });
    return { pattern, body, threshold, comparator: COMPARATORS[p.thresholdComparator] || null };
  };
  if (type === '.es-query') {
    if (p.searchType === 'esqlQuery') {
      issues.push({
        kind: 'todo',
        label: fr`règle ES|QL`,
        detail: fr`La requête ES|QL de la règle se réécrit en SQL ClickHouse.${p.esqlQuery && p.esqlQuery.esql ? fr` Requête : ${p.esqlQuery.esql}` : ''}`
      });
      return null;
    }
    if (p.searchType === 'searchSource') {
      const sc = p.searchConfiguration || {};
      const ref = refOf(obj, 'param:kibanaSavedObjectMeta.searchSourceJSON.index');
      const id = (ref && ref.id) || (typeof sc.index === 'string' ? sc.index : null);
      const view = views.get(id) || (isObj(sc.index) ? readDataView(sc.index.id, sc.index) : null);
      if (!view) issues.push(missingView(id));
      const env = envFor(base, view);
      return finish(
        env.pattern,
        env,
        [queryDSL(sc.query, env, issues)],
        (sc.filter || []).map(f => filterDSL(f, issues)),
        grouped(metric()),
        p.timeField || env.timeField
      );
    }
    const q = jsonAttr(p.esQuery);
    if (!isObj(q)) {
      issues.push({ kind: 'todo', label: fr`requête de la règle`, detail: fr`esQuery n’est pas un JSON lisible.` });
      return null;
    }
    const pattern = [].concat(p.index || []).join(',');
    const env = envFor(base, { id: null, title: pattern, timeField: p.timeField, runtime: {}, fields: new Map() });
    const r = finish(pattern, env, [q.query || null], [], grouped(metric()), p.timeField);
    if (q.runtime_mappings) r.body.runtime_mappings = q.runtime_mappings;
    if (q.aggs || q.aggregations)
      issues.push({
        kind: 'review',
        label: fr`agrégations de la requête de la règle`,
        detail: fr`La règle évalue le nombre de documents (ou la mesure choisie) ; les agrégations écrites dans esQuery ne servent qu’au contexte des actions.`
      });
    return r;
  }
  if (type === '.index-threshold') {
    const pattern = [].concat(p.index || []).join(',');
    const env = envFor(base, { id: null, title: pattern, timeField: p.timeField, runtime: {}, fields: new Map() });
    return finish(
      pattern,
      env,
      [p.filterKuery ? queryDSL({ query: p.filterKuery, language: 'kuery' }, env, issues) : null],
      [],
      grouped(metric()),
      p.timeField
    );
  }
  if (type === 'logs.alert.document.count') {
    // Seuil de logs : la source (index) se règle dans l’application Logs, hors de la règle
    const pattern = 'logs-*,filebeat-*';
    issues.push({
      kind: 'review',
      label: fr`index de la règle de logs`,
      detail: fr`La règle lit la source de l’application Logs, configurée hors de la règle : ${pattern} (valeur par défaut de Kibana) est supposé.`
    });
    const env = envFor(base, { id: null, title: pattern, timeField: '@timestamp', runtime: {}, fields: new Map() });
    const crit = (p.criteria || [])
      .map(c => {
        const x = logCriterion(c);
        if (!x)
          issues.push({
            kind: 'todo',
            label: fr`critère ${c.comparator}`,
            detail: fr`Critère sur ${c.field} sans traduction automatique.`
          });
        return x;
      })
      .filter(Boolean);
    if (Array.isArray(p.criteria) && Array.isArray(p.criteria[0]))
      issues.push({
        kind: 'todo',
        label: fr`règle de logs par rapport`,
        detail: fr`Le rapport de deux requêtes (ratio) se calcule par countIf : à reprendre.`
      });
    const group = (p.groupBy || []).length ? { groupe: { terms: { field: p.groupBy[0], size: 100 } } } : null;
    if ((p.groupBy || []).length > 1)
      issues.push({
        kind: 'review',
        label: fr`regroupement sur plusieurs champs`,
        detail: fr`La règle groupe par plusieurs champs ; la traduction groupe par le premier.`
      });
    const win = windowOf(p.timeSize, p.timeUnit);
    const body = searchBody(Object.assign({}, env, { timeField: null }), {
      queries: crit.concat(win ? [{ range: { '@timestamp': { gte: win } } }] : []),
      filters: [],
      extra: Object.assign({ size: 0 }, group ? { aggs: group } : {})
    });
    return {
      pattern,
      body,
      threshold: p.count && p.count.value !== undefined ? [p.count.value] : [],
      comparator: p.count ? COMPARATORS[p.count.comparator] : null
    };
  }
  if (type === 'observability.rules.custom_threshold') {
    const cr = (p.criteria || [])[0] || {};
    const ms = cr.metrics || [];
    const sc = p.searchConfiguration || {};
    const id =
      (refOf(obj, 'param:kibanaSavedObjectMeta.searchSourceJSON.index') || {}).id ||
      (typeof sc.index === 'string' ? sc.index : null);
    const view = views.get(id) || (isObj(sc.index) ? readDataView(sc.index.id || 'adhoc', sc.index) : null);
    if ((p.criteria || []).length !== 1 || ms.length !== 1 || (cr.equation && cr.equation !== ms[0].name)) {
      issues.push({
        kind: 'todo',
        label: fr`seuil personnalisé à plusieurs mesures`,
        detail: fr`Les critères multiples et les équations entre mesures (A / B…) se réécrivent en SQL : à reprendre.`
      });
      return null;
    }
    if (!view) issues.push(missingView(id));
    const env = envFor(base, view);
    const m = ms[0];
    const agg =
      m.aggType === 'count'
        ? null
        : {
            valeur: {
              [{ avg: 'avg', sum: 'sum', min: 'min', max: 'max', cardinality: 'cardinality' }[m.aggType] || m.aggType]:
                { field: m.field }
            }
          };
    const fq = m.filter ? queryDSL({ query: m.filter, language: 'kuery' }, env, issues) : null;
    const group = (p.groupBy || []).length
      ? { groupe: Object.assign({ terms: { field: [].concat(p.groupBy)[0], size: 100 } }, agg ? { aggs: agg } : {}) }
      : agg;
    const win = windowOf(cr.timeSize, cr.timeUnit);
    const tf = env.timeField || '@timestamp';
    const body = searchBody(Object.assign({}, env, { timeField: null }), {
      queries: [queryDSL(sc.query, env, issues), fq, win ? { range: { [tf]: { gte: win } } } : null],
      filters: (sc.filter || []).map(f => filterDSL(f, issues)),
      extra: Object.assign({ size: 0 }, group ? { aggs: group } : {})
    });
    return {
      pattern: env.pattern,
      body,
      threshold: cr.threshold || [],
      comparator: COMPARATORS[cr.comparator] || null
    };
  }
  if (/^siem\./.test(type)) {
    issues.push({
      kind: 'todo',
      label: fr`logique de détection (Security)`,
      detail: fr`La règle ${type.replace(/^siem\./, '')} (seuils, séquences, suppression des doublons, signaux) se recrée dans l’outil cible ; seule sa requête est traduite.`
    });
    return securityQuery(p, base);
  }
  issues.push({
    kind: 'todo',
    label: fr`règle ${type || fr`de type inconnu`}`,
    detail: fr`Type de règle sans traduction automatique : ses critères se recréent dans l’outil d’alerte cible.`
  });
  return null;
}
// Requête d’une règle de détection (Security) : KQL ou Lucene sur ses index, depuis « from »
function securityQuery(p, base) {
  if (!p.query || !(p.language === 'kuery' || p.language === 'lucene' || !p.language)) return null;
  const pattern = [].concat(p.index || ['logs-*']).join(',');
  const env = envFor(base, { id: null, title: pattern, timeField: '@timestamp', runtime: {}, fields: new Map() });
  const q = queryDSL({ query: p.query, language: p.language || 'kuery' }, env, base.issues);
  const range = { range: { '@timestamp': { gte: p.from || 'now-6m' } } };
  const filters = (p.filters || []).map(f => filterDSL(f, base.issues));
  if (p.type === 'threshold' && isObj(p.threshold)) {
    const field = [].concat(p.threshold.field || [])[0];
    const aggs = field
      ? { groupe: { terms: { field, size: 100, min_doc_count: Math.max(1, +p.threshold.value || 1) } } }
      : null;
    const body = searchBody(Object.assign({}, env, { timeField: null }), {
      queries: [q, range],
      filters,
      extra: Object.assign({ size: 0 }, aggs ? { aggs } : {})
    });
    return { pattern, body, threshold: field ? [] : [p.threshold.value], comparator: field ? null : '>=' };
  }
  return {
    pattern,
    body: searchBody(Object.assign({}, env, { timeField: null }), {
      queries: [q, range],
      filters,
      extra: { size: 100, sort: [{ '@timestamp': 'desc' }] }
    }),
    threshold: [],
    comparator: null
  };
}
// Ajoute la décision de la règle à la requête : la valeur comparée au seuil
function ruleDecision(sql, rule) {
  if (!rule.comparator || !rule.threshold.length) return null;
  const value = /\bAS valeur\b/.test(sql)
    ? fr`valeur`
    : /\bAS count\b/.test(sql)
      ? 'count'
      : /\bAS doc_count\b/.test(sql)
        ? 'doc_count'
        : null;
  if (!value) return null;
  const t = rule.threshold.map(Number);
  if (!t.every(Number.isFinite)) return null;
  const cond = /BETWEEN/.test(rule.comparator)
    ? `${value} ${rule.comparator} ${t[0]} AND ${t[1]}`
    : `${value} ${rule.comparator} ${t[0]}`;
  return decisionWrap(sql, ['*', `${cond} AS declenchee`]);
}
// Décision d’une alerte (règle Kibana, watch) : des colonnes calculées sur le résultat de sa requête
export function decisionWrap(sql, select) {
  return `SELECT\n    ${select.join(',\n    ')}\nFROM\n(\n${indent(String(sql).replace(/;\s*$/, ''), '    ')}\n)`;
}

/* ---------- Inventaire ---------- */
export const KB_TYPES = lazy(() => ({
  'index-pattern': fr`Vue de données`,
  search: fr`Recherche`,
  query: fr`Requête enregistrée`,
  visualization: fr`Visualisation`,
  lens: 'Lens',
  map: fr`Carte`,
  links: fr`Liens`,
  dashboard: fr`Tableau de bord`,
  alert: fr`Règle d’alerte`,
  'security-rule': fr`Règle de détection`,
  action: fr`Connecteur`,
  'canvas-workpad': 'Canvas',
  'graph-workspace': fr`Graph`,
  other: fr`Autre`
}));
const KB_ORDER = [
  'index-pattern',
  'search',
  'query',
  'visualization',
  'lens',
  'map',
  'links',
  'dashboard',
  'alert',
  'security-rule',
  'action',
  'canvas-workpad',
  'graph-workspace',
  'other'
];
// Objets sans requête ni affichage à migrer : comptés à part
const KB_IGNORED = new Set([
  'config',
  'config-global',
  'tag',
  'url',
  'ui-metric',
  'telemetry',
  'space',
  'search-session',
  'core-usage-stats',
  'lens-ui-telemetry',
  'file',
  'fileShare',
  'usage-counters',
  'sample-data-telemetry',
  'legacy-url-alias',
  'event_loop_delays_daily'
]);
// Remarques qui relèvent de la configuration (une fois pour tout le parc), pas d’un objet
export const KB_PREREQ = /^(Index sans correspondance|Schéma des colonnes non fourni)/;
// Index sans correspondance : repris par la liste des tables à déclarer
export const KB_PREREQ_SHOWN = /^Schéma des colonnes non fourni/;
export const worstVerdict = list => list.reduce((w, v) => (VERDICT_RANK[v] > VERDICT_RANK[w] ? v : w), 'ready');
// Champs cités par un corps de recherche, pour le bilan par vue de données
function dslFields(dsl, out) {
  const add = f => {
    if (typeof f === 'string' && f && !f.startsWith('_') && !f.includes('{{') && f !== '*')
      out.add(f.replace(/\.keyword$/, ''));
  };
  const FIELD_KEYS = new Set([
    'term',
    'terms',
    'match',
    'match_phrase',
    'match_phrase_prefix',
    'match_bool_prefix',
    'range',
    'wildcard',
    'prefix',
    'regexp',
    'fuzzy'
  ]);
  const walk = v => {
    if (Array.isArray(v)) {
      v.forEach(walk);
      return;
    }
    if (!isObj(v)) return;
    for (const [k, x] of Object.entries(v)) {
      if (k === 'runtime_mappings' || k === 'script' || k === 'buckets_path') continue;
      if (k === 'field') add(x);
      else if (k === 'fields' && Array.isArray(x)) x.forEach(y => add(isObj(y) ? y.field : y));
      else if (k === '_source' && Array.isArray(x)) x.forEach(add);
      else if (k === 'sort')
        [].concat(x).forEach(s => (typeof s === 'string' ? add(s) : isObj(s) && Object.keys(s).forEach(add)));
      // Clause de requête ({ term: { champ: … } }), pas agrégation ({ terms: { field: … } })
      else if (FIELD_KEYS.has(k) && isObj(x) && typeof x.field !== 'string')
        Object.keys(x)
          .filter(f => !['boost', '_name', 'case_insensitive'].includes(f))
          .forEach(add);
      if (isObj(x) || Array.isArray(x)) walk(x);
    }
  };
  walk(dsl);
  return out;
}
function makeEntry(type, id, title, extra) {
  return Object.assign(
    {
      key: `${type}:${id}`,
      type: KB_TYPES[type] ? type : 'other',
      rawType: type,
      id,
      title: String(title || '').trim() || fr`(sans titre)`,
      kind: '',
      parent: null,
      byValue: false,
      views: [],
      tables: [],
      queries: [],
      issues: [],
      children: [],
      usedBy: [],
      fields: new Set(),
      verdict: 'ready'
    },
    extra || {}
  );
}
// Traduit un corps de recherche reconstruit et range le résultat dans l’objet
// board : garde aussi ce qu’il faut au rendu (forme du résultat, instructions séparées), que l’inventaire n’expose pas
export function addQuery(entry, src, cfg, decorate, board) {
  const time = cfg.time;
  // Rejoué, le panneau garde les marques de période (« asked ») : sa fenêtre se calcule à l’instant du rejeu
  const own = time ? Object.assign({ time }, board && { asked: src.esql === undefined ? src.dsl : src.filter }) : null;
  if (own) {
    const { time: _, ...plain } = cfg;
    cfg = plain;
    src = Object.assign({}, src, { own });
    if (src.dsl) src.dsl = ownBounds(src.dsl, time);
    if (src.filter) src.filter = ownBounds(src.filter, time);
    if (src.view) src.view = Object.assign({}, src.view, { time });
    const label = fr`période propre au panneau`;
    if (!entry.issues.some(x => x.label === label))
      entry.issues.push({
        kind: 'info',
        label,
        detail: fr`Ce panneau ne suit pas le sélecteur du tableau de bord : il montre toujours ${time.from} → ${time.to}. Son SQL porte cette période.`
      });
  }
  if (src.esql !== undefined) return addESQL(entry, src, cfg, board);
  const text = JSON.stringify(src.dsl, null, 2);
  const r = translateDSL(text, cfg, { index: src.pattern, view: src.view });
  const q = {
    title: src.title || fr`Requête`,
    pattern: src.pattern || '',
    table: r.table || null,
    matched: r.matched || null,
    dsl: src.dsl,
    verdict: verdictOf(r),
    coverage: r.stats ? coverage(r.stats) : null,
    notes: r.notes || [],
    error: r.error || null,
    sentence: r.sentence || '',
    parameters: r.parameters || [],
    sql: r.sql || '',
    // AI help : les trous de la requête, avec leur ancre dans ce SQL
    holes: r.holes || []
  };
  if (src.own) Object.assign(q, src.own);
  if (r.error)
    entry.issues.push({
      kind: 'todo',
      label: fr`requête refusée par la traduction`,
      detail: fr`${src.title || fr`Requête`} : ${r.error}`
    });
  if (decorate && r.statements && r.statements.length === 1) {
    const d = decorate(r.statements[0].sql);
    if (d) q.sql = fr`-- ${chComment(r.statements[0].title)}, avec la décision de la règle\n${d};`;
  }
  // Ce que Kibana ajoute à la réponse d’Elasticsearch, quand le panneau en dépend
  if (src.view && (src.view.table || ['other', 'auto', 'steps'].some(k => Object.keys(src.view[k] || {}).length)))
    q.view = src.view;
  if (board) Object.assign(q, { shape: src.shape || null, statements: r.statements || [] });
  dslFields(src.dsl, entry.fields);
  if (q.table && !entry.tables.includes(q.table)) entry.tables.push(q.table);
  if (src.pattern && !entry.views.includes(src.pattern)) entry.views.push(src.pattern);
  entry.queries.push(q);
  return q;
}
// Requête ES|QL d’un panneau, d’une recherche ou d’un contrôle. Ce que la traduction n’atteint pas reste « à reprendre »
function addESQL(entry, src, cfg, board) {
  const r = translateESQL(src.esql, cfg, {
    index: src.pattern,
    filter: src.filter,
    vars: src.vars,
    ...(src.own && { time: src.own.time })
  });
  const table = r.table || null;
  const why = r.error || r.unsupported;
  if (why) {
    entry.issues.push(
      Object.assign(
        { kind: 'todo', label: fr`requête ES|QL à reprendre`, detail: fr`${why} Requête : ${src.esql}` },
        textQuery({ cfg }, 'esql', src.esql, src.pattern)
      )
    );
    if (!board) return null;
  }
  const q = {
    title: src.title || 'ES|QL',
    pattern: src.pattern || '',
    table,
    matched: r.matched || null,
    esql: src.esql,
    filter: src.filter || null,
    vars: src.vars || {},
    dsl: src.filter ? { query: src.filter } : {},
    verdict: why ? 'todo' : verdictOf(r),
    coverage: r.stats ? coverage(r.stats) : null,
    notes: r.notes || [],
    error: why || null,
    sentence: '',
    parameters: r.parameters || [],
    sql: r.sql || '',
    holes: []
  };
  if (src.own) Object.assign(q, src.own);
  if (board) Object.assign(q, { shape: src.shape || null, statements: r.statements || [], columns: r.columns || [] });
  if (table && !entry.tables.includes(table)) entry.tables.push(table);
  if (src.pattern && !entry.views.includes(src.pattern)) entry.views.push(src.pattern);
  if (!why || board) entry.queries.push(q);
  return q;
}
// Recherche (searchSourceJSON) d’un objet : vue de données, requête, filtres
function searchSourceOf(o, a, prefix, views, issues) {
  const meta = a.kibanaSavedObjectMeta || {};
  const ss = jsonAttr(meta.searchSourceJSON) || {};
  let viewId = null;
  if (ss.indexRefName) {
    const r = refOf(o, ss.indexRefName, prefix);
    viewId = r ? r.id : null;
  } else if (typeof ss.index === 'string') viewId = ss.index;
  else {
    const r = refOf(o, 'kibanaSavedObjectMeta.searchSourceJSON.index', prefix);
    viewId = r ? r.id : null;
  }
  const adhoc = isObj(ss.index) ? readDataView(ss.index.id || 'adhoc', ss.index) : null;
  const view = (viewId && views.get(viewId)) || adhoc;
  if (viewId && !view) issues.push(missingView(viewId));
  return { view, viewId, query: ss.query, filters: ss.filter || [], ss };
}
// Liste de valeurs d’un contrôle (liste d’options, curseur) : la requête d’une variable de tableau de bord
function controlQueries(entry, controls, o, base, views, cfg, board, how = {}) {
  const vars = esqlVars(controls);
  for (const c of controls) {
    const field = c.fieldName;
    const title = c.title || c.label || field || fr`contrôle`;
    if (c.type === 'timeSlider' || c.type === 'timeSliderControl') {
      entry.issues.push({
        kind: 'review',
        label: fr`curseur de temps`,
        detail: c.slice
          ? fr`Le tableau de bord s’ouvre sur une partie de sa période, de ${c.slice[0]} % à ${c.slice[1]} % ; Passerelle le montre sur la période entière. Le curseur se remplace par le sélecteur de période de l’outil cible.`
          : fr`Le curseur de temps se remplace par le sélecteur de période de l’outil cible.`
      });
      continue;
    }
    if (c.type === 'esqlControl') {
      // Valeurs écrites dans le contrôle : rien à demander à la base
      if (c.esqlQuery)
        addQuery(
          entry,
          {
            title: fr`Contrôle « ${title} »`,
            esql: c.esqlQuery,
            pattern: esqlSource(c.esqlQuery),
            filter: null,
            vars,
            shape: { esql: true, dims: [], values: [], all: true }
          },
          cfg,
          null,
          board
        );
      else if (!c.options.length)
        entry.issues.push({
          kind: 'todo',
          label: fr`contrôle ES|QL « ${title} »`,
          detail: fr`Ses valeurs viennent d’ES|QL, mais sa requête n’est pas dans l’export : à recréer avec une variable de l’outil cible.`
        });
      continue;
    }
    // Un type de contrôle que Passerelle ne connaît pas reste visible : jamais perdu en silence
    if (!['optionsListControl', 'rangeSliderControl', 'list', 'range'].includes(c.type)) {
      entry.issues.push({
        kind: 'todo',
        label: fr`contrôle ${c.rawType || c.type || fr`sans type`}`,
        detail: fr`Type de contrôle sans traduction automatique${c.fieldName ? fr` (champ ${c.fieldName})` : ''} : à recréer avec une variable de l’outil cible.`
      });
      continue;
    }
    if (!field) {
      entry.issues.push({
        kind: 'review',
        label: fr`contrôle « ${title} » sans champ lisible`,
        detail: fr`Le contrôle ne dit pas quel champ il filtre (champ absent ou écrit dans un format que Passerelle ne lit pas) : sa liste de valeurs n’est pas traduite.`
      });
      continue;
    }
    const ref = c.ref ? refOf(o, c.ref, how.prefix) : null;
    const viewId = (ref && ref.id) || c.dataViewId || null;
    const view = viewId ? views.get(viewId) : null;
    if (viewId && !view) entry.issues.push(missingView(viewId));
    const env = envFor(base, view);
    const range = c.type === 'rangeSliderControl' || c.type === 'range';
    const aggs = range
      ? { minimum: { min: { field } }, maximum: { max: { field } } }
      : { valeurs: { terms: { field, size: Math.max(10, +c.size || 100), order: { _count: 'desc' } } } };
    addQuery(
      entry,
      {
        title: fr`Contrôle « ${title} »`,
        pattern: env.pattern,
        dsl: searchBody(env, { queries: [], filters: [], noTime: how.noTime, extra: { size: 0, aggs } }),
        shape: range
          ? {
              dims: [],
              values: [
                { path: 'minimum', label: fr`Minimum` },
                { path: 'maximum', label: fr`Maximum` }
              ]
            }
          : {
              dims: [{ name: 'valeurs', kind: 'category', label: title }],
              values: [{ path: '_count', label: fr`Documents` }]
            }
      },
      cfg,
      null,
      board
    );
    if ((c.selectedOptions || []).length || (Array.isArray(c.value) && c.value.some(v => v !== '' && v !== null)))
      entry.issues.push({
        kind: 'review',
        label: fr`valeur enregistrée du contrôle « ${title} »`,
        detail: fr`Le contrôle filtre le tableau de bord sur ${(c.selectedOptions || c.value).join(', ')} : valeur par défaut de la variable à recréer.`
      });
  }
}
// Variables ES|QL d’un tableau de bord (?nom, ??nom) : la sélection enregistrée dans ses contrôles
function esqlVars(controls) {
  const out = {};
  for (const c of controls) {
    if (c.type !== 'esqlControl' || !c.variable) continue;
    const picked = [].concat(c.selectedOptions || []);
    // Sans sélection : une chaîne vide, ou une liste vide quand le contrôle accepte plusieurs valeurs
    out[c.variable] = c.single === false ? picked : (picked[0] ?? '');
  }
  return out;
}
function kbEnv(ctx, view, defaultRange) {
  return Object.assign(viewEnv(ctx.cfg, view), {
    issues: [],
    cfg: ctx.cfg,
    defaultRange: defaultRange || 900,
    tz: ctx.tz
  });
}

/* ---------- Analyse par type d’objet ---------- */
function analyzeDataView(o, ctx) {
  const v = ctx.views.get(o.id);
  const e = makeEntry('index-pattern', o.id, v.title, {
    kind: v.timeField ? fr`champ de temps ${v.timeField}` : fr`sans champ de temps`
  });
  const env = kbEnv(ctx, v);
  e.views.push(v.title);
  e.tables.push(env.table);
  const rt = Object.keys(v.runtime);
  if (rt.length) {
    addQuery(
      e,
      {
        title: fr`Champs calculés (${rt.length})`,
        pattern: v.title,
        dsl: { size: 10, _source: false, fields: rt, runtime_mappings: clone(v.runtime) }
      },
      ctx.cfg
    );
  }
  if (v.fields.size) e.kind += fr`, ${v.fields.size} champs`;
  e.issues.push(...env.issues);
  return [e];
}
function analyzeSearch(o, ctx, opts) {
  const a = o.attributes;
  opts = opts || {};
  const e = makeEntry('search', opts.key || o.id, opts.title || a.title, {
    kind: 'Discover',
    parent: opts.parent || null,
    byValue: !!opts.parent
  });
  const tabs = Array.isArray(a.tabs) && a.tabs.length ? a.tabs : [{ id: null, label: null, attributes: a }];
  if (tabs.length > 1) e.kind = fr`Discover, ${tabs.length} onglets`;
  for (const tab of tabs) {
    const ta = tab.attributes || {};
    const base = kbEnv(ctx, null, opts.defaultRange);
    base.issues = e.issues;
    const src = searchSourceOf(o, ta, opts.prefix, ctx.views, e.issues);
    if (ta.isTextBasedQuery || (isObj(src.query) && src.query.esql !== undefined)) {
      const q = isObj(src.query) && src.query.esql ? String(src.query.esql) : '';
      if (!q) {
        e.issues.push({
          kind: 'todo',
          label: fr`recherche ES|QL`,
          detail: fr`La recherche n’a pas de requête lisible.`
        });
        continue;
      }
      const cols = (ta.columns || []).filter(c => c && c !== '_source');
      const env = Object.assign({}, base, { timeField: src.view ? src.view.timeField : '@timestamp' });
      addQuery(
        e,
        {
          title: tab.label ? fr`Onglet « ${tab.label} »` : 'ES|QL',
          esql: q,
          pattern: esqlSource(q),
          filter: searchBody(env, { queries: opts.queries || [], filters: opts.filters || [] }).query || null,
          vars: opts.vars || {},
          shape: { esql: true, dims: [], values: [], all: true, only: cols }
        },
        ctx.cfg,
        null,
        ctx.board
      );
      continue;
    }
    const env = envFor(base, src.view);
    const columns = (ta.columns || []).filter(c => c && c !== '_source');
    let sort = ta.sort || [];
    if (sort.length === 2 && typeof sort[0] === 'string') sort = [sort];
    const sortDSL = sort
      .filter(s => Array.isArray(s) && s[0] && s[0] !== '_score')
      .map(s => ({ [s[0]]: { order: String(s[1] || 'desc').toLowerCase() } }));
    if (!sortDSL.length && env.timeField) sortDSL.push({ [env.timeField]: { order: 'desc' } });
    const size = +ta.sampleSize || 500;
    const extra = { size, sort: sortDSL };
    const shown = columns.length
      ? (env.timeField && !columns.includes(env.timeField) ? [env.timeField] : []).concat(columns)
      : [];
    if (shown.length) {
      // Un champ calculé par la vue de données n’est pas dans le document : il se demande par fields
      extra._source = shown.filter(c => !env.runtime[c]);
      const computed = shown.filter(c => env.runtime[c]);
      if (computed.length) extra.fields = computed;
    }
    const body = searchBody(env, {
      queries: [queryDSL(src.query, env, e.issues)].concat(opts.queries || []),
      filters: src.filters.map(f => filterDSL(f, e.issues)).concat(opts.filters || []),
      extra
    });
    addQuery(
      e,
      {
        title: tab.label ? fr`Onglet « ${tab.label} »` : 'Documents',
        pattern: env.pattern,
        dsl: body,
        // docs : colonnes affichées ; read : les mêmes, dans l’ordre du SELECT (_source puis fields)
        shape: { docs: shown, read: (extra._source || []).concat(extra.fields || []) }
      },
      ctx.cfg,
      null,
      ctx.board
    );
    if (ta.grid && ta.grid.columns && Object.values(ta.grid.columns).some(c => c && c.width)) {
      /* mise en forme seule */
    }
  }
  return [e];
}
function analyzeSavedQuery(o, ctx) {
  const a = o.attributes;
  const e = makeEntry('query', o.id, a.title, {
    kind: isObj(a.query) && a.query.language === 'lucene' ? 'Lucene' : 'KQL'
  });
  const base = kbEnv(ctx, null);
  base.issues = e.issues;
  e.issues.push({
    kind: 'review',
    label: fr`requête sans vue de données`,
    detail: fr`Une requête enregistrée s’applique à la vue de données de l’écran qui la charge : la table par défaut est utilisée pour la vérifier.`
  });
  const body = searchBody(Object.assign({}, base, { timeField: null }), {
    queries: [queryDSL(a.query, base, e.issues)],
    filters: (a.filters || []).map(f => filterDSL(f, e.issues)),
    extra: { size: 0 }
  });
  addQuery(e, { title: fr`Condition`, pattern: '', dsl: body }, ctx.cfg);
  return [e];
}
function analyzeVisualization(o, ctx, opts) {
  const a = o.attributes;
  opts = opts || {};
  const vs = jsonAttr(a.visState) || {};
  const type = vs.type || a.type || '?';
  const title = opts.title || a.title || vs.title;
  const e = makeEntry('visualization', opts.key || o.id, title, {
    kind: VIS_TYPE_LABEL[type] || type,
    parent: opts.parent || null,
    byValue: !!opts.parent
  });
  const base = kbEnv(ctx, null, opts.defaultRange);
  base.issues = e.issues;
  const params = vs.params || {};
  const extra = { queries: opts.queries || [], filters: opts.filters || [] };
  if (type === 'markdown') return [e];
  // Vega et TSVB : la visualisation peut porter sa requête et ses filtres, que Kibana joint à ceux du tableau de bord
  if (type === 'vega' || type === 'metrics') {
    const own = searchSourceOf(o, a, opts.prefix, ctx.views, []);
    extra.queries = extra.queries.concat(queryDSL(own.query, base, e.issues) || []);
    extra.filters = extra.filters.concat(own.filters.map(f => filterDSL(f, e.issues)).filter(Boolean));
  }
  if (type === 'vega') {
    return analyzeVega(
      o,
      ctx,
      Object.assign({}, opts, extra, { title: e.title }),
      kit,
      params.spec !== undefined ? params.spec : a.spec
    );
  }
  if (type === 'timelion') {
    e.issues.push({
      kind: 'todo',
      label: 'expression Timelion',
      detail: fr`L’expression se réécrit en SQL (une requête par série) : ${String(params.expression || '').slice(0, 300)}`
    });
    return [e];
  }
  if (type === 'input_control_vis') {
    e.kind = fr`contrôles`;
    const controls = (params.controls || []).map(c => ({
      fieldName: c.fieldName,
      title: c.label,
      type: c.type === 'range' ? 'range' : 'list',
      size: c.options && c.options.size,
      ref: c.indexPatternRefName,
      dataViewId: c.indexPattern
    }));
    // Ces anciens contrôles ne suivent la période du tableau que si on le leur demande
    const noTime = params.useTimeFilter !== true;
    controlQueries(e, controls, o, base, ctx.views, ctx.cfg, ctx.board, { prefix: opts.prefix, noTime });
    return [e];
  }
  if (type === 'metrics') {
    e.kind = `TSVB ${params.type || 'timeseries'}`;
    // Un panneau qui ignore les filtres globaux ne reçoit pas ceux du tableau de bord quand on le rejoue
    const own = ctx.board && params.ignore_global_filter ? { queries: [], filters: [] } : extra;
    for (const q of tsvbQueries(params, base, o, opts.prefix, ctx.views, own)) addQuery(e, q, ctx.cfg, null, ctx.board);
    return [e];
  }
  // Visualisation agrégée : recherche de la visualisation, éventuellement héritée d’une recherche enregistrée
  let src = searchSourceOf(o, a, opts.prefix, ctx.views, e.issues);
  const queries = [];
  const filters = [];
  const ssRef = a.savedSearchRefName
    ? refOf(o, a.savedSearchRefName, opts.prefix)
    : a.savedSearchId
      ? { id: a.savedSearchId }
      : null;
  if (ssRef) {
    const ss = ctx.byKey.get(`search:${ssRef.id}`);
    if (!ss)
      e.issues.push({
        kind: 'review',
        label: fr`recherche enregistrée absente de l’export`,
        detail: fr`La visualisation part de la recherche ${ssRef.id}, absente du fichier : sa requête et ses filtres manquent. Exportez les objets avec leurs objets liés.`
      });
    else {
      const sa =
        Array.isArray(ss.attributes.tabs) && ss.attributes.tabs.length
          ? ss.attributes.tabs[0].attributes
          : ss.attributes;
      const s2 = searchSourceOf(ss, sa, null, ctx.views, e.issues);
      if (!src.view) src = Object.assign({}, src, { view: s2.view });
      queries.push(s2.query);
      filters.push(...s2.filters);
      e.kind += fr`, depuis une recherche`;
    }
  }
  const env = envFor(base, src.view);
  env.added = { other: {}, auto: {}, steps: {} };
  const qs = queries.map(q => queryDSL(q, env, e.issues)).concat([queryDSL(src.query, env, e.issues)], extra.queries);
  const fs = filters
    .concat(src.filters)
    .map(f => filterDSL(f, e.issues))
    .concat(extra.filters);
  const aggs = visAggsDSL(vs.aggs || [], env);
  if (/^(region_map|tile_map|enhanced_tilemap)$/.test(type))
    e.issues.push({
      kind: 'review',
      label: fr`carte ${VIS_TYPE_LABEL[type] || type}`,
      detail: fr`La carte se recrée dans l’outil cible (Geomap de Grafana) à partir des coordonnées ou des codes de région renvoyés.`
    });
  addQuery(
    e,
    {
      title: fr`Requête`,
      pattern: env.pattern,
      dsl: searchBody(env, { queries: qs, filters: fs, extra: Object.assign({ size: 0 }, aggs ? { aggs } : {}) }),
      shape: env.shape,
      view: env.added
    },
    ctx.cfg,
    null,
    ctx.board
  );
  return [e];
}
function analyzeLens(o, ctx, opts) {
  const a = o.attributes;
  opts = opts || {};
  const e = makeEntry('lens', opts.key || o.id, opts.title || a.title, {
    kind: LENS_KIND[a.visualizationType] || a.visualizationType || 'Lens',
    parent: opts.parent || null,
    byValue: !!opts.parent
  });
  const base = kbEnv(ctx, null, opts.defaultRange);
  base.issues = e.issues;
  base.vars = opts.vars || {};
  if (a.visualizationType === 'lnsChoropleth')
    e.issues.push({
      kind: 'review',
      label: fr`carte choroplèthe`,
      detail: fr`La carte se recrée dans l’outil cible (Geomap de Grafana) à partir des codes de région renvoyés.`
    });
  const st = a.state || {};
  const viz = st.visualization || {};
  if (Array.isArray(viz.layers) && viz.layers.some(l => l && l.layerType === 'annotations'))
    e.issues.push({
      kind: 'review',
      label: 'annotations Lens',
      detail: fr`Les annotations se recréent avec les annotations de Grafana.`
    });
  if (Array.isArray(viz.layers) && viz.layers.some(l => l && l.layerType === 'referenceLine'))
    e.issues.push({
      kind: 'info',
      label: fr`lignes de référence`,
      detail: fr`Le rendu les dessine ; dans Grafana, elles se recréent en seuils du panneau.`
    });
  for (const q of lensLayers(a, o, opts.prefix, ctx.views, base, {
    queries: opts.queries || [],
    filters: opts.filters || []
  }))
    addQuery(e, q, ctx.cfg, null, ctx.board);
  return [e];
}
function analyzeRule(o, ctx) {
  const a = o.attributes;
  const type = a.alertTypeId || a.rule_type_id || a.ruleTypeId || '?';
  const e = makeEntry('alert', o.id, a.name || a.title, { kind: type });
  const base = kbEnv(ctx, null);
  base.issues = e.issues;
  if (a.enabled === false) e.kind += fr`, désactivée`;
  const rule = ruleQuery(a, base, ctx.views, o);
  if (rule)
    addQuery(e, { title: fr`Condition`, pattern: rule.pattern, dsl: rule.body }, ctx.cfg, sql =>
      ruleDecision(sql, rule)
    );
  const iv = a.schedule && a.schedule.interval;
  const actions = a.actions || [];
  if (actions.length) {
    const kinds = [...new Set(actions.map(x => x.actionTypeId || x.action_type_id || '?'))];
    e.issues.push({
      kind: 'info',
      label: fr`${actions.length} action${actions.length > 1 ? 's' : ''} à recréer`,
      detail: fr`Notifications (${kinds.join(', ')}) à recréer dans l’outil d’alerte cible${iv ? fr`, avec la planification « toutes les ${iv} »` : ''}.`
    });
  } else if (iv)
    e.issues.push({
      kind: 'info',
      label: fr`planification`,
      detail: fr`La règle s’évalue toutes les ${iv} : à reproduire dans l’outil cible.`
    });
  return [e];
}
function analyzeSecurityRule(o, ctx) {
  const a = o.attributes;
  const e = makeEntry('security-rule', o.id, a.name, { kind: a.type || 'query' });
  const base = kbEnv(ctx, null);
  base.issues = e.issues;
  if (a.enabled === false) e.kind += fr`, désactivée`;
  const t = a.type || 'query';
  if (t === 'query' || t === 'saved_query' || t === 'threshold') {
    e.issues.push({
      kind: t === 'threshold' ? 'review' : 'review',
      label: fr`logique de détection à recréer`,
      detail: fr`Planification (${a.interval || '5m'}), gravité, suppression des doublons et création des signaux se recréent dans l’outil cible ; la requête est traduite.`
    });
    if (t === 'saved_query' && !a.query)
      e.issues.push({
        kind: 'todo',
        label: fr`requête enregistrée de la règle`,
        detail: fr`La règle lit la requête enregistrée ${a.saved_id || '?'} : exportez-la.`
      });
    const rule = securityQuery(a, base);
    if (rule)
      addQuery(e, { title: fr`Détection`, pattern: rule.pattern, dsl: rule.body }, ctx.cfg, sql =>
        ruleDecision(sql, rule)
      );
    if (t === 'threshold' && isObj(a.threshold) && [].concat(a.threshold.field || []).length > 1)
      e.issues.push({
        kind: 'review',
        label: fr`seuil sur plusieurs champs`,
        detail: fr`La traduction groupe par le premier champ.`
      });
    if (isObj(a.threshold) && Array.isArray(a.threshold.cardinality) && a.threshold.cardinality.length)
      e.issues.push({
        kind: 'todo',
        label: fr`seuil de cardinalité`,
        detail: fr`Le seuil porte sur un nombre de valeurs distinctes : HAVING uniqExact(…) à écrire.`
      });
  } else {
    const issue = {
      kind: 'todo',
      label: fr`règle de détection ${t}`,
      detail: fr`${{ eql: fr`Une séquence EQL`, esql: fr`Une requête ES|QL`, machine_learning: fr`Une détection par apprentissage automatique`, threat_match: fr`Une correspondance avec des indicateurs de menace`, new_terms: fr`Une détection de nouvelles valeurs` }[t] || fr`Ce type de règle`} se réécrit dans l’outil cible.${a.query ? fr` Requête : ${String(a.query).slice(0, 300)}` : ''}`
    };
    // AI help : une requête ES|QL ou EQL devient un trou ch.statement, sur la table de ses index (un SELECT sur base)
    if ((t === 'eql' || t === 'esql') && a.query)
      Object.assign(issue, textQuery(ctx, t, a.query, [].concat(a.index || []).join(',')));
    e.issues.push(issue);
  }
  return [e];
}
// L’index d’une requête ES|QL : FROM motif[, motif] | …
const esqlIndex = q => {
  const m = /^\s*FROM\s+([^|\s]+(?:\s*,\s*[^|\s]+)*)/i.exec(String(q));
  return m ? m[1].replace(/\s+/g, '') : '';
};
/*
 * AI help : la source d’un trou ES|QL ou EQL (le code de la requête, ses littéraux masqués à l’envoi) et la table de ses
 * index, lue par la CTE base du contrat ch.statement. Rend { source, table }, à joindre au blocage de l’objet.
 */
function textQuery(ctx, language, code, index) {
  const idx = index || (language === 'esql' ? esqlIndex(code) : '');
  const { table } = resolveTable({ cfg: ctx.cfg, notes: { add() {} } }, idx);
  return { source: { language, code: String(code), index: idx }, table };
}
/*
 * Panneaux de tableau de bord. Depuis Kibana 9.4, 21 types de panneaux changent de nom (embeddable/common/bwc/
 * transform_type.ts) : visualization devient legacy_vis, lens devient vis, search devient discover_session… Le moteur
 * raisonne avec les anciens noms, qui sont aussi ceux des objets sauvegardés : un export 9.4 et un export 8.x du même
 * tableau donnent la même analyse. Nouveau nom → ancien nom.
 */
export const KB_PANEL_ALIASES = Object.freeze({
  vis: 'lens',
  legacy_vis: 'visualization',
  markdown: 'DASHBOARD_MARKDOWN',
  time_slider_control: 'timeSlider',
  range_slider_control: 'rangeSliderControl',
  options_list_control: 'optionsListControl',
  esql_control: 'esqlControl',
  discover_session: 'search',
  log_stream: 'LOG_STREAM_EMBEDDABLE',
  aiops_change_point_chart: 'aiopsChangePointChart',
  aiops_pattern_analysis: 'aiopsPatternAnalysisEmbeddable',
  aiops_log_rate_analysis: 'aiopsLogRateAnalysisEmbeddable',
  apm_alerting_latency_chart: 'APM_ALERTING_LATENCY_CHART_EMBEDDABLE',
  apm_alerting_throughput_chart: 'APM_ALERTING_THROUGHPUT_CHART_EMBEDDABLE',
  apm_alerting_failed_transactions_chart: 'APM_ALERTING_FAILED_TRANSACTIONS_CHART_EMBEDDABLE',
  slo_overview: 'SLO_EMBEDDABLE',
  slo_alerts: 'SLO_ALERTS_EMBEDDABLE',
  slo_error_budget: 'SLO_ERROR_BUDGET_EMBEDDABLE',
  slo_burn_rate: 'SLO_BURN_RATE_EMBEDDABLE',
  synthetics_stats_overview: 'SYNTHETICS_STATS_OVERVIEW_EMBEDDABLE',
  synthetics_monitors: 'SYNTHETICS_MONITORS_EMBEDDABLE'
});
const PANEL_TYPES = new Map(Object.entries(KB_PANEL_ALIASES));
// Nom canonique (ancien nom) d’un type de panneau ; un type inconnu reste tel quel
export const kbPanelType = t => (typeof t === 'string' && PANEL_TYPES.has(t) ? PANEL_TYPES.get(t) : t);
// Panneaux dont Passerelle lit le contenu quand il est écrit dans le tableau de bord, et clé de configuration attendue
const PANEL_CONTENT = new Map([
  ['visualization', { kind: fr`Visualisation`, label: 'Visualize', expect: 'savedVis' }],
  ['lens', { kind: 'Lens', label: 'Lens', expect: 'attributes' }],
  ['search', { kind: 'Discover', label: 'Discover', expect: 'attributes' }]
]);
// Sections de l’API : { id, title, collapsed, grid, panels: […] } rangées au même niveau que les panneaux (un panneau,
// lui, porte toujours un type). Les panneaux des sections sont remontés, dans l’ordre.
function flattenPanels(list) {
  const out = [];
  for (const p of [].concat(list || [])) {
    if (!isObj(p)) continue;
    if (Array.isArray(p.panels) && !p.type) out.push(...flattenPanels(p.panels));
    else out.push(p);
  }
  return out;
}
/*
 * Un panneau, quelle que soit sa forme : stockée (panelsJSON : type, embeddableConfig, gridData, panelIndex, panelRefName)
 * ou écrite par l’API (type, config, grid, id). Renvoie son type canonique, sa configuration, son identifiant dans le
 * tableau de bord (préfixe des références « <panneau>:… »), son titre et l’objet enregistré qu’il cite, s’il en cite un.
 */
function normalizePanel(p, o, i) {
  const grid = (isObj(p.gridData) && p.gridData) || (isObj(p.grid) && p.grid) || null;
  // Forme de l’API : ni panelIndex ni gridData. Son « id » est celui du panneau, pas celui d’un objet enregistré.
  const stored = !!(p.panelIndex || p.gridData);
  const api = !stored && !!(p.grid || p.config !== undefined);
  const raw = p.embeddableConfig || p.panelConfig || p.config;
  const cfg = isObj(raw) ? raw : {};
  const prefix = p.panelIndex || (api && p.id) || (grid && grid.i) || String(i);
  const type = kbPanelType(p.type);
  const refs = o.references || [];
  let ref;
  // Une référence que le tableau de bord ne définit pas : Kibana ne sait pas l’afficher non plus
  if (p.panelRefName) ref = refOf(o, p.panelRefName, prefix) || { id: p.panelRefName, type };
  else {
    // « <panneau>:savedObjectRef » (versions récentes) ; savedObjectId ou ref_id écrits dans la configuration d’un panneau
    // qui ne porte pas son contenu ; id et type écrits dans le panneau (6.x)
    const inline = isObj(cfg.savedVis) || isObj(cfg.attributes);
    const cited = !inline && type && (cfg.savedObjectId || cfg.ref_id);
    ref =
      refs.find(r => r.name === `${prefix}:savedObjectRef`) ||
      (typeof cited === 'string' && cited ? { id: cited, type } : null) ||
      (!api && p.id && p.type ? { id: p.id, type } : null) ||
      (!api && !inline && type === 'search' && !cfg.tabs && !cfg.query ? { id: '?', type } : null);
  }
  return { type: type || (ref && ref.type), cfg, prefix, ref, title: cfg.title || p.title };
}
/*
 * Contrôles d’un tableau de bord. Jusqu’à Kibana 9.3, ils sont dans controlGroupInput : panelsJSON, un objet
 * { <id>: { type, order, explicitInput: { fieldName, dataViewId… } } }. Depuis la 9.4, ils sont des panneaux épinglés,
 * dans pinned_panels : { panels: { <id>: { type, order, grow, width, config } } } à l’état stocké, ou une liste
 * { id, type, config } dans la forme de l’API ; les types changent de nom (options_list_control…) et la configuration
 * s’écrit en snake_case (field_name, data_view_id) dans la forme de l’API. Les deux époques donnent la même liste,
 * avec les anciens noms de type, que controlQueries comprend.
 */
const snakeOf = k => k.replace(/[A-Z]/g, c => `_${c.toLowerCase()}`);
// Valeur d’une clé écrite en camelCase (stockage) ou en snake_case (API) : la première qui existe
const pickKey = (x, camel) => (x[camel] !== undefined ? x[camel] : x[snakeOf(camel)]);
// Noms de référence que les versions de Kibana donnent à la vue de données d’un contrôle
const CONTROL_REF_SUFFIXES = ['optionsListDataView', 'optionsListControlDataView', 'rangeSliderDataView'];
function controlViewRef(o, id, x) {
  const refs = o.references || [];
  const has = n => refs.some(r => r.name === n);
  const own = pickKey(x, 'dataViewRefName');
  const prefixes = [`controlGroup_${id}`, String(id)];
  const names = [].concat(
    typeof own === 'string' && own ? [own, ...prefixes.map(p => `${p}:${own}`)] : [],
    prefixes.flatMap(p => CONTROL_REF_SUFFIXES.map(s => `${p}:${s}`))
  );
  const found = names.find(has);
  if (found) return found;
  // Dernier recours : la vue de données que la référence rattache à ce contrôle, quel que soit le nom de sa clé
  const bound = refs.find(
    r =>
      (r.type === 'index-pattern' || r.type === 'index_pattern') &&
      prefixes.some(p => String(r.name).startsWith(`${p}:`))
  );
  return bound ? bound.name : null;
}
// Contrôles épinglés, et ceux posés parmi les panneaux (Kibana 9.4)
function allControls(o) {
  const inside = flattenPanels(jsonAttr((o.attributes || {}).panelsJSON) || (o.attributes || {}).panels)
    .filter(p => ['esqlControl', 'optionsListControl', 'rangeSliderControl'].includes(kbPanelType(p.type)))
    .map(p =>
      Object.assign({ type: p.type, id: p.panelIndex || p.id }, { config: p.embeddableConfig || p.config || {} })
    );
  return readControls(o).concat(readControls({ attributes: { pinned_panels: inside }, references: o.references }));
}
function readControls(o) {
  const a = o.attributes || {};
  // { panels: … } ou la liste directement ; un objet indexé par identifiant, ou une liste portant ses identifiants
  const pairsOf = v => {
    const j = jsonAttr(v);
    const panels = isObj(j) && j.panels !== undefined ? jsonAttr(j.panels) : j;
    if (Array.isArray(panels))
      return panels.map((c, i) => [isObj(c) && c.id !== undefined ? String(c.id) : String(i), c]);
    return isObj(panels) ? Object.entries(panels) : [];
  };
  const cg = isObj(a.controlGroupInput) ? a.controlGroupInput : null;
  let pairs = pairsOf(a.pinned_panels !== undefined ? a.pinned_panels : a.pinnedPanels);
  if (!pairs.length && cg) pairs = pairsOf(cg.panelsJSON !== undefined ? cg.panelsJSON : cg.panels);
  pairs = pairs.filter(([, c]) => isObj(c));
  // Kibana les affiche selon « order » ; le tri est stable, sans « order » l’ordre du fichier est gardé
  if (pairs.every(([, c]) => typeof c.order === 'number')) pairs.sort((p, q) => p[1].order - q[1].order);
  return pairs.map(([id, c]) => readControl(o, id, c));
}
// Curseur de temps enregistré sur une partie de la période : ses deux bornes, en pour cent
function timeSlice(x) {
  const [a, b] = ['timesliceStartAsPercentageOfTimeRange', 'timesliceEndAsPercentageOfTimeRange'].map(k =>
    pickKey(x, k)
  );
  if (typeof a !== 'number' || typeof b !== 'number') return null;
  const l = [a, b].map(v => Math.round(v * 100));
  return l[0] <= 0 && l[1] >= 100 ? null : l;
}
function readControl(o, id, c) {
  const x = Object.assign({}, isObj(c.explicitInput) ? c.explicitInput : {}, isObj(c.config) ? c.config : {}, c);
  const esqlQuery = pickKey(x, 'esqlQuery');
  const source = pickKey(x, 'valuesSource');
  // Un contrôle dont les valeurs viennent d’ES|QL n’a pas de champ à interroger : il se réécrit à la main
  const esql = kbPanelType(c.type) === 'esqlControl' || /^esql$/i.test(String(source)) || typeof esqlQuery === 'string';
  return {
    type: esql ? 'esqlControl' : kbPanelType(c.type),
    rawType: c.type,
    fieldName: pickKey(x, 'fieldName'),
    title: x.title,
    selectedOptions: pickKey(x, 'selectedOptions'),
    value: x.value,
    exists: !!pickKey(x, 'existsSelected'),
    exclude: x.exclude === true,
    dataViewId: pickKey(x, 'dataViewId'),
    ref: esql ? null : controlViewRef(o, id, x),
    esqlQuery: typeof esqlQuery === 'string' ? esqlQuery : null,
    variable: pickKey(x, 'variableName') || null,
    single: pickKey(x, 'singleSelect'),
    slice: timeSlice(x),
    options: pickKey(x, 'availableOptions') || []
  };
}
// Choix enregistrés dans les contrôles d’un tableau de bord : Kibana les ajoute aux filtres de chaque panneau
function controlFilters(controls) {
  return controls
    .map(c => {
      const field = c.fieldName;
      if (!field) return null;
      if (c.type === 'rangeSliderControl') {
        const [gte, lte] = [].concat(c.value || []).map(x => (x === '' || x === null ? undefined : Number(x)));
        const r = Object.assign({}, Number.isFinite(gte) ? { gte } : {}, Number.isFinite(lte) ? { lte } : {});
        return Object.keys(r).length ? { range: { [field]: r } } : null;
      }
      if (c.type !== 'optionsListControl') return null;
      const picked = [].concat(c.selectedOptions || []);
      if (!picked.length && !c.exists) return null;
      const any = c.exists
        ? [{ exists: { field } }]
        : picked.map(v => ({ match_phrase: { [field]: isObj(v) ? v.value : v } }));
      const f = any.length > 1 ? { bool: { should: any, minimum_should_match: 1 } } : any[0];
      return c.exclude ? { bool: { must_not: [f] } } : f;
    })
    .filter(Boolean);
}
// Période propre à un panneau (« Appliquer une période personnalisée ») : elle remplace celle du tableau de bord
function ownPeriod(config) {
  const t = config.timeRange || config.time_range;
  return isObj(t) && t.from && t.to ? { from: String(t.from), to: String(t.to) } : null;
}
// Le contexte d’un panneau : ses requêtes portent sa période
const withPeriod = (ctx, time) => (time ? Object.assign({}, ctx, { cfg: Object.assign({}, ctx.cfg, { time }) }) : ctx);
// {{time_from}} et {{time_to}} → la période du panneau ; « {{time_to}}||-900s » → « now-900s »
function ownBounds(dsl, { from, to }) {
  const at = v => {
    const m = /^\{\{time_(from|to)\}\}(\|\|.*)?$/.exec(v);
    if (!m) return v;
    const base = m[1] === 'from' ? from : to;
    return base + (m[2] ? (base.startsWith('now') ? m[2].slice(2) : m[2]) : '');
  };
  const walk = v =>
    typeof v === 'string'
      ? at(v)
      : Array.isArray(v)
        ? v.map(walk)
        : isObj(v)
          ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]))
          : v;
  return walk(dsl);
}
function analyzeDashboard(o, ctx) {
  const a = o.attributes;
  const views = ctx.views;
  const panels = flattenPanels(jsonAttr(a.panelsJSON) || a.panels);
  const e = makeEntry('dashboard', o.id, a.title, {
    kind: fr`${panels.length} panneau${panels.length > 1 ? 'x' : ''}`
  });
  const range = a.timeRestore ? rangeSeconds(a.timeFrom, a.timeTo) : 900;
  if (a.timeRestore) e.kind += fr`, période ${a.timeFrom || '?'} → ${a.timeTo || 'now'}`;
  // Requête et filtres du tableau de bord : appliqués à chaque panneau
  const src = searchSourceOf(o, a, null, ctx.views, e.issues);
  const base = kbEnv(ctx, null, range);
  base.issues = e.issues;
  const dq = queryDSL(src.query, base, e.issues);
  const chosen = controlFilters(allControls(o));
  const df = src.filters
    .map(f => filterDSL(f, e.issues))
    .filter(Boolean)
    .concat(chosen);
  if (chosen.length)
    e.issues.push({
      kind: 'info',
      label: fr`choix enregistrés dans les contrôles`,
      detail: fr`Le tableau de bord s’ouvre avec un choix déjà fait dans ses contrôles : ce filtre est dans le SQL de chaque panneau.`
    });
  const out = [e];
  const vars = esqlVars(allControls(o));
  let byRef = 0;
  panels.forEach((p, i) => {
    // Référence : panelRefName (7.x et 8.x), « <panneau>:savedObjectRef », savedObjectId ou ref_id (9.x), id et type écrits dans le panneau (6.x)
    const { type, cfg: cfgP, prefix, ref, title: ptitle } = normalizePanel(p, o, i);
    if (ref) {
      byRef++;
      const child = ctx.byKey.get(`${ref.type || type}:${ref.id}`);
      if (child) {
        e.children.push(`${child.type}:${child.id}`);
        const own = ownPeriod(cfgP);
        ctx.usedBy(child, e, own ? rangeSeconds(own.from, own.to) : range);
        if (own)
          e.issues.push({
            kind: 'review',
            label: fr`période propre à un panneau`,
            detail: fr`« ${ptitle || child.attributes.title || ref.id} » ne suit pas le sélecteur du tableau de bord : il montre toujours ${own.from} → ${own.to}. Fixez cette période dans sa requête.`
          });
      } else
        e.issues.push({
          kind: 'review',
          label: fr`panneau absent de l’export`,
          detail: fr`Le panneau${ptitle ? fr` « ${ptitle} »` : ''} (${ref.type || type} ${ref.id}) n’est pas dans le fichier. Exportez les objets avec leurs objets liés.`
        });
      return;
    }
    // Panneau par valeur : il vit dans le tableau de bord, qui lui transmet sa requête et ses filtres
    const key = `${o.id}/${prefix}`;
    const own = ownPeriod(cfgP);
    const mine = withPeriod(ctx, own);
    const opts = {
      key,
      parent: e.key,
      prefix,
      defaultRange: own ? rangeSeconds(own.from, own.to) : range,
      queries: dq ? [dq] : [],
      filters: df,
      vars,
      config: cfgP
    };
    const synth = (t, attrs, refs) => ({
      ...versionsOf(p, o),
      type: t,
      id: key,
      attributes: attrs,
      references: (refs && refs.length ? refs : []).concat(o.references || [])
    });
    let entries = null;
    if (type === 'visualization' && isObj(cfgP.savedVis)) {
      const sv = cfgP.savedVis;
      const data = sv.data || {};
      const attrs = {
        title: sv.title,
        visState: { type: sv.type, params: sv.params || {}, aggs: data.aggs || [] },
        kibanaSavedObjectMeta: { searchSourceJSON: data.searchSource || {} },
        savedSearchRefName: data.savedSearchRefName || sv.savedSearchRefName,
        savedSearchId: data.savedSearchId || sv.savedSearchId
      };
      entries = analyzeVisualization(
        synth('visualization', attrs),
        mine,
        Object.assign(opts, { title: ptitle || sv.title || fr`Panneau ${i + 1}` })
      );
    } else if (type === 'lens' && isObj(cfgP.attributes))
      entries = analyzeLens(
        synth('lens', cfgP.attributes, cfgP.attributes.references),
        mine,
        Object.assign(opts, { title: ptitle || cfgP.attributes.title || fr`Panneau ${i + 1}` })
      );
    else if (type === 'search' && isObj(cfgP.attributes))
      entries = analyzeSearch(
        synth('search', cfgP.attributes, cfgP.attributes.references),
        mine,
        Object.assign(opts, { title: ptitle || cfgP.attributes.title || fr`Panneau ${i + 1}` })
      );
    else if (type === 'vega')
      entries = analyzeVega(
        synth('vega', cfgP),
        mine,
        Object.assign(opts, { title: ptitle || fr`Panneau ${i + 1}` }),
        kit,
        isObj(cfgP.attributes) ? cfgP.attributes.spec : cfgP.spec
      );
    else if (OTHER_PANELS.has(type))
      entries = OTHER_PANELS.get(type)(
        synth(
          type,
          isObj(cfgP.attributes) ? cfgP.attributes : cfgP,
          isObj(cfgP.attributes) ? cfgP.attributes.references : null
        ),
        mine,
        Object.assign(opts, {
          title: ptitle || cfgP.panelTitle || (isObj(cfgP.attributes) && cfgP.attributes.title) || fr`Panneau ${i + 1}`
        }),
        kit
      );
    else if (CONTROL_PANELS.has(type))
      entries = analyzeControlPanel(
        synth(type, cfgP),
        mine,
        Object.assign(opts, { title: ptitle || cfgP.title || fr`Panneau ${i + 1}` })
      );
    // Texte, liens, image : du contenu, sans donnée à traduire ; le rendu du tableau de bord les affiche
    else if (type === 'links' || type === 'image' || type === 'DASHBOARD_MARKDOWN') return;
    else if (PANEL_CONTENT.has(type)) {
      // Type connu, mais sans le contenu qu’un export d’objets sauvegardés y écrit : à reprendre, pas « non reconnu »
      const spec = PANEL_CONTENT.get(type);
      const m = makeEntry(type, key, ptitle || fr`Panneau ${i + 1}`, { kind: spec.kind, parent: e.key, byValue: true });
      m.issues.push({
        kind: 'todo',
        label: fr`panneau ${spec.label} au format non lu`,
        detail: fr`La configuration du panneau (${p.type}) n’a pas l’objet « ${spec.expect} » d’un export d’objets sauvegardés : elle est écrite dans le format aplati de l’API (« as code ») ou dans un format que Passerelle ne lit pas encore, et sa requête n’est pas lue. Le panneau est à recréer.`
      });
      entries = [m];
    } else {
      const m = makeEntry('other', key, ptitle || fr`Panneau ${i + 1}`, {
        kind: p.type || fr`panneau`,
        parent: e.key,
        byValue: true
      });
      m.verdict = 'unrecognized';
      m.issues.push({
        kind: 'todo',
        label: fr`panneau ${p.type || fr`inconnu`}`,
        detail: fr`Type de panneau sans traduction automatique : à recréer.`
      });
      entries = [m];
    }
    for (const x of entries) {
      out.push(x);
      e.children.push(x.key);
    }
  });
  if ((dq || df.length) && byRef) {
    e.issues.push({
      kind: 'review',
      label: fr`filtre commun du tableau de bord`,
      detail: fr`Le tableau de bord ajoute sa requête et ses filtres à chaque panneau. Ils sont inclus dans le SQL des panneaux par valeur ; pour les panneaux par référence, ajoutez la condition ci-dessous à leur requête (ou recréez-la en variable).`
    });
    // Vue de données du filtre : celle d’une pastille (meta.index), sinon celle du premier panneau qui en cite une
    const filterView = src.filters
      .map(f => f && f.meta && (f.meta.indexRefName ? (refOf(o, f.meta.indexRefName) || {}).id : f.meta.index))
      .find(id => id && views.has(id));
    const childView = e.children
      .map(k => ctx.byKey.get(k))
      .filter(Boolean)
      .map(c => (c.references || []).find(r => r.type === 'index-pattern' && views.has(r.id)))
      .find(Boolean);
    const env = envFor(base, src.view || views.get(filterView || (childView && childView.id)) || null);
    addQuery(
      e,
      {
        title: fr`Filtre commun`,
        pattern: env.pattern,
        dsl: searchBody(Object.assign({}, env, { timeField: null }), { queries: [dq], filters: df, extra: { size: 0 } })
      },
      ctx.cfg
    );
  }
  // Contrôles : listes d’options, curseurs, curseur de temps, contrôles ES|QL
  const controls = readControls(o);
  if (controls.length) {
    controlQueries(e, controls, o, base, ctx.views, ctx.cfg);
    e.controls = controls.length;
  }
  e.panels = panels.length;
  return out;
}

// Outils que kibana-panels.js reçoit : la reconstruction des requêtes reste ici
const kit = {
  makeEntry,
  addQuery: (...x) => addQuery(...x),
  kbEnv,
  envFor: (...x) => envFor(...x),
  searchBody,
  queryDSL,
  filterDSL,
  refOf: (...x) => refOf(...x),
  missingView: (...x) => missingView(...x),
  autoStep: seconds => autoInterval(seconds)
};
// Panneaux qui portent leurs requêtes hors de Visualize et de Lens, par type (forme enregistrée et forme de l’API)
const OTHER_PANELS = new Map([
  ['map', analyzeMap],
  ['custom_content', analyzeCustom],
  ['ml_anomaly_swimlane', analyzeSwimlane],
  ['aiopsPatternAnalysisEmbeddable', analyzePatterns],
  ['aiops_pattern_analysis', analyzePatterns],
  ['aiopsLogRateAnalysisEmbeddable', analyzeLogRate],
  ['aiops_log_rate_analysis', analyzeLogRate]
]);
const STATIC_PANELS = new Set(['links', 'image']);
// Contrôle posé comme un panneau : sa liste de valeurs
const CONTROL_PANELS = new Set([
  'optionsListControl',
  'rangeSliderControl',
  'esqlControl',
  'timeSlider',
  'timeSliderControl',
  'options_list_control',
  'range_slider_control',
  'esql_control',
  'time_slider_control'
]);
function analyzeControlPanel(o, ctx, opts) {
  opts = opts || {};
  const e = makeEntry('other', opts.key || o.id, opts.title || o.attributes.title, {
    kind: fr`contrôles`,
    parent: opts.parent || null,
    byValue: !!opts.parent
  });
  const base = kbEnv(ctx, null, opts.defaultRange);
  base.issues = e.issues;
  controlQueries(
    e,
    [readControl(o, opts.prefix || '', Object.assign({}, o.attributes, { type: o.type }))],
    o,
    base,
    ctx.views,
    ctx.cfg,
    ctx.board
  );
  return [e];
}

/* ---------- Inventaire du parc ---------- */
// Lecture d’un ou plusieurs exports et contexte d’analyse : vues de données, fuseau, objets par clé
function kbContext(text, cfg, opts) {
  // Un ou plusieurs exports (un par espace, par exemple) : les objets s’ajoutent, un objet présent deux fois compte une fois
  const texts = Array.isArray(text) ? text : [text];
  const names = opts.names || texts.map((t, i) => fr`fichier ${i + 1}`);
  const parts = texts.map(kibanaObjects);
  const seen = new Set();
  const read = {
    objects: parts
      .flatMap(p => p.objects)
      .filter(o => {
        const k = `${o.type}:${o.id}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      }),
    errors: parts.flatMap((p, i) => p.errors.map(e => (texts.length > 1 ? `${names[i]}, ${e}` : e))),
    summary: parts.some(p => p.summary)
      ? {
          exportedCount: parts.reduce((n, p) => n + ((p.summary && p.summary.exportedCount) || 0), 0),
          missingRefCount: parts.reduce((n, p) => n + ((p.summary && p.summary.missingRefCount) || 0), 0)
        }
      : null
  };
  // Règles de détection exportées depuis Security : lignes sans attributs, rangées comme des objets
  const objects = read.objects;
  const views = dataViewsOf(objects);
  // Vue de données par défaut de l’espace (paramètre defaultIndex), ou la seule vue de l’export
  const conf = objects.find(
    o => o.type === 'config' && o.attributes.defaultIndex && views.has(o.attributes.defaultIndex)
  );
  views.defaultId = conf ? conf.attributes.defaultIndex : views.size === 1 ? [...views.keys()][0] : null;
  views.defaultFromConfig = !!conf;
  // Fuseau de Kibana : option, sinon paramètre dateFormat:tz exporté (Browser : celui du navigateur, inconnu ici)
  const tzConf = objects.find(
    o => o.type === 'config' && o.attributes['dateFormat:tz'] && o.attributes['dateFormat:tz'] !== 'Browser'
  );
  const tz = opts.timeZone || (tzConf ? tzConf.attributes['dateFormat:tz'] : null);
  const byKey = new Map(objects.map(o => [`${o.type}:${o.id}`, o]));
  const parentRange = new Map();
  const ctx = {
    cfg,
    views,
    byKey,
    tz,
    usedBy: (child, dash, range) => {
      const k = `${child.type}:${child.id}`;
      if (!parentRange.has(k)) parentRange.set(k, { range, dashboards: [] });
      parentRange.get(k).dashboards.push(dash.key);
    }
  };
  return { read, objects, parentRange, ctx };
}
export function kibanaInventory(text, cfg, opts) {
  opts = opts || {};
  const { read, objects, parentRange, ctx } = kbContext(text, cfg, opts);
  const ignored = {};
  const entries = [];
  // Les tableaux de bord d’abord : ils donnent la période par défaut des panneaux qu’ils citent
  const sorted = objects.slice().sort((x, y) => (x.type === 'dashboard' ? 0 : 1) - (y.type === 'dashboard' ? 0 : 1));
  for (const o of sorted) {
    const t = o.type;
    const pr = parentRange.get(`${t}:${o.id}`);
    const opt = pr ? { defaultRange: pr.range } : {};
    let list;
    try {
      if (t === 'index-pattern' || t === 'index_pattern') list = analyzeDataView(o, ctx);
      else if (t === 'search') list = analyzeSearch(o, ctx, opt);
      else if (t === 'query') list = analyzeSavedQuery(o, ctx);
      else if (t === 'visualization') list = analyzeVisualization(o, ctx, opt);
      else if (t === 'markdown' || t === 'vega') {
        // Visualisations enregistrées sous leur propre type (Kibana 9.x) : lues comme une visualisation de ce type
        const attrs = {
          title: o.attributes.title || o.attributes.name,
          spec: o.attributes.spec,
          visState: { type: t, params: o.attributes.params }
        };
        list = analyzeVisualization(
          { type: 'visualization', id: o.id, attributes: attrs, references: o.references },
          ctx,
          opt
        );
        // Un tableau de bord cite l’objet par son type : la clé de l’entrée suit
        for (const x of list) x.key = `${t}:${o.id}`;
      } else if (t === 'lens') list = analyzeLens(o, ctx, opt);
      else if (t === 'dashboard') list = analyzeDashboard(o, ctx);
      else if (t === 'alert' || t === 'rule') list = analyzeRule(o, ctx);
      else if (t === 'security-rule') list = analyzeSecurityRule(o, ctx);
      else if (t === 'map') {
        list = analyzeMap(o, ctx, opt, kit);
      } else if (t === 'canvas-workpad') {
        const m = makeEntry('canvas-workpad', o.id, o.attributes.name || o.attributes.title, {
          kind: `${(o.attributes.pages || []).length} page(s)`
        });
        m.issues.push({
          kind: 'todo',
          label: fr`classeur Canvas`,
          detail: fr`Les éléments Canvas (expressions, requêtes essql et esdocs) se recréent dans l’outil cible.`
        });
        list = [m];
      } else if (t === 'graph-workspace') {
        const m = makeEntry('graph-workspace', o.id, o.attributes.title, { kind: fr`Graph` });
        m.issues.push({
          kind: 'todo',
          label: fr`espace Graph`,
          detail: fr`L’exploration de relations (significant_terms en cascade) n’a pas d’équivalent direct.`
        });
        list = [m];
      } else if (t === 'links') {
        list = [
          makeEntry('links', o.id, o.attributes.title, { kind: fr`${(o.attributes.links || []).length} lien(s)` })
        ];
      } else if (t === 'action') {
        const m = makeEntry('action', o.id, o.attributes.name, { kind: o.attributes.actionTypeId || '' });
        m.issues.push({
          kind: 'info',
          label: fr`connecteur à recréer`,
          detail: fr`Le connecteur ${o.attributes.actionTypeId || ''} (destination des notifications) se recrée dans l’outil d’alerte cible ; ses secrets ne sont pas exportés.`
        });
        list = [m];
      } else if (KB_IGNORED.has(t)) {
        ignored[t] = (ignored[t] || 0) + 1;
        continue;
      } else {
        const m = makeEntry('other', o.id, o.attributes.title || o.attributes.name, { kind: t });
        m.verdict = 'unrecognized';
        m.issues.push({
          kind: 'todo',
          label: fr`type d’objet ${t}`,
          detail: fr`Type d’objet que Passerelle ne lit pas : à examiner.`
        });
        list = [m];
      }
    } catch (err) {
      const m = makeEntry(KB_TYPES[t] ? t : 'other', o.id, o.attributes.title || o.attributes.name, { kind: t });
      m.verdict = 'unrecognized';
      m.issues.push({
        kind: 'todo',
        label: fr`objet illisible`,
        detail: fr`L’objet n’a pas pu être analysé : ${err.message}`
      });
      list = [m];
    }
    entries.push(...list);
  }
  const byEntry = new Map(entries.map(x => [x.key, x]));
  for (const [k, v] of parentRange) {
    const x = byEntry.get(k);
    if (x) x.usedBy = v.dashboards.slice();
  }
  // Verdict de chaque objet
  for (const x of entries) scoreEntry(x);
  // Un tableau de bord vaut son plus mauvais panneau
  for (const x of entries.filter(y => y.type === 'dashboard')) {
    const kids = x.children.map(k => byEntry.get(k)).filter(Boolean);
    x.verdict = worstVerdict([x.verdict].concat(kids.map(k => k.verdict)));
  }
  entries.sort(
    (p, q) =>
      KB_ORDER.indexOf(p.type) - KB_ORDER.indexOf(q.type) ||
      (p.parent ? 1 : 0) - (q.parent ? 1 : 0) ||
      p.title.localeCompare(q.title, 'fr')
  );
  const inv = summarize(read, entries, ignored, cfg, opts);
  // AI help : un trou partagé par plusieurs objets ne se traite qu’une fois ; tri par nombre d’objets débloqués
  inv.holes = aihEntryHoles('kibana', entries, cfg);
  return inv;
}
/*
 * Un tableau de bord (ou une visualisation seule) prêt à être rejoué et dessiné (board.js) :
 *   { key, title, from, to, seconds, tz, notes, groups: [{ title, panels }] }
 *   panneau : { key, source, title, grid: { x, y, w, h }, chart, stacked, text, verdict, issues, queries }
 * À la différence de l’inventaire, chaque panneau reçoit la requête et les filtres du tableau de bord, qu’il soit écrit
 * dans le tableau ou cité par référence : c’est ce que Kibana exécute. L’analyse porte sur l’objet demandé seulement.
 *   opts.key      clé de l’inventaire (« dashboard:<id> », « lens:<id> »…)
 *   opts.seconds  durée de la période rejouée : l’intervalle automatique des histogrammes s’y règle
 */
export function kibanaBoard(text, cfg, opts) {
  opts = opts || {};
  const { objects, ctx } = kbContext(text, cfg, opts);
  ctx.board = true;
  const o = objects.find(x => `${x.type}:${x.id}` === opts.key);
  if (!o) return null;
  const a = o.attributes;
  const dash = o.type === 'dashboard';
  const seconds = opts.seconds || (dash && a.timeRestore ? rangeSeconds(a.timeFrom, a.timeTo) : 900);
  const board = {
    key: opts.key,
    title: a.title || fr`(sans titre)`,
    from: (dash && a.timeRestore && a.timeFrom) || 'now-15m',
    to: (dash && a.timeRestore && a.timeTo) || 'now',
    seconds,
    tz: ctx.tz || null,
    notes: [],
    groups: []
  };
  // Curseur de temps enregistré : le rendu montre la période entière, et le dit
  const slices = dash ? readControls(o).filter(c => /^timeSlider/.test(c.type || '')) : [];
  if (slices.length) board.slider = true;
  for (const { slice } of slices)
    if (slice)
      board.notes.push({
        kind: 'review',
        label: fr`curseur de temps`,
        detail: fr`Le tableau de bord s’ouvre sur une partie de sa période, de ${slice[0]} % à ${slice[1]} % ; Passerelle le montre sur la période entière. Le curseur se remplace par le sélecteur de période de l’outil cible.`
      });
  // Titre du tableau de bord que vise un lien sans libellé
  const linkTitle = refs => l => {
    const r = (refs || []).find(x => x.name === l.destinationRefName) || {};
    const d = ctx.byKey.get(`dashboard:${r.id || l.destination}`);
    return d ? d.attributes.title : '';
  };
  // Un panneau, quel que soit l’objet : son analyse, puis son apparence
  const draw = (obj, extra) => {
    const own = ownPeriod((extra && extra.config) || {});
    const run =
      {
        visualization: analyzeVisualization,
        markdown: analyzeVisualization,
        vega: analyzeVisualization,
        lens: analyzeLens,
        search: analyzeSearch
      }[obj.type] ||
      (OTHER_PANELS.has(obj.type) && ((x, c, y) => OTHER_PANELS.get(obj.type)(x, c, y, kit))) ||
      (CONTROL_PANELS.has(obj.type) && analyzeControlPanel);
    const src =
      obj.type === 'markdown' || obj.type === 'vega'
        ? Object.assign({}, obj, {
            attributes: {
              title: obj.attributes.title,
              spec: obj.attributes.spec,
              visState: { type: obj.type, params: obj.attributes.params }
            }
          })
        : obj;
    let e;
    try {
      e = run
        ? run(
            src,
            withPeriod(ctx, own),
            Object.assign({ defaultRange: own ? rangeSeconds(own.from, own.to) : seconds }, extra)
          )[0]
        : null;
    } catch (err) {
      e = makeEntry('other', obj.id, obj.attributes.title);
      e.issues.push({ kind: 'todo', label: fr`objet illisible`, detail: err.message });
    }
    if (!e) {
      e = makeEntry(obj.type, obj.id, (extra && extra.title) || obj.attributes.title);
      if (!STATIC_PANELS.has(obj.type))
        e.issues.push({ kind: 'todo', label: fr`panneau ${obj.type}`, detail: fr`Type à recréer.` });
    }
    scoreEntry(e);
    const look = boardLook(src, linkTitle);
    return {
      key: `${obj.type}:${obj.id}`,
      title: e.title,
      kind: e.kind,
      verdict: e.verdict,
      chart: e.queries.length || look.chart === 'text' || look.chart === 'map' ? look.chart : 'none',
      ...(look.form && { form: look.form }),
      stacked: look.stacked,
      text: look.text,
      template: look.template || undefined,
      ...(own && e.queries.length && { period: own }),
      issues: e.issues,
      // Le tracé des visualisations agrégées vient de l’objet ; celui de Lens et de TSVB, de chaque couche
      queries: e.queries.map(q =>
        look.mark && q.shape
          ? Object.assign(q, { shape: Object.assign(q.shape, { mark: look.mark, stacked: look.stacked }) })
          : q
      )
    };
  };
  if (!dash) {
    board.groups.push({ title: '', panels: [Object.assign(draw(o, {}), { grid: { x: 0, y: 0, w: 48, h: 20 } })] });
    return board;
  }
  const base = kbEnv(ctx, null, seconds);
  base.issues = [];
  const src = searchSourceOf(o, a, null, ctx.views, base.issues);
  const dq = queryDSL(src.query, base, base.issues);
  const df = src.filters
    .map(f => filterDSL(f, base.issues))
    .filter(Boolean)
    .concat(controlFilters(allControls(o)));
  const vars = esqlVars(allControls(o));
  board.notes.push(...base.issues);
  // Sections : écrites à part (sections, gridData.sectionId) ou portant leurs panneaux (forme de l’API)
  const raw = [].concat(jsonAttr(a.panelsJSON) || a.panels || []).filter(isObj);
  const sections = new Map([['', { title: '', panels: [] }]]);
  for (const s of [].concat(jsonAttr(a.sections) || []).filter(isObj))
    sections.set(String((s.gridData && s.gridData.i) || s.id), { title: s.title || '', panels: [] });
  for (const p of raw) {
    if (Array.isArray(p.panels) && !p.type)
      sections.set(`api:${sections.size}`, { title: p.title || '', panels: p.panels.filter(isObj) });
    else {
      const id = String((p.gridData && p.gridData.sectionId) || '');
      sections.get(sections.has(id) ? id : '').panels.push(p);
    }
  }
  let n = 0;
  const shared = jsonAttr(a.optionsJSON) || a.options || {};
  const hideAll = !!(shared.hidePanelTitles || shared.hide_panel_titles);
  for (const s of sections.values()) {
    if (!s.panels.length) continue;
    const panels = s.panels.map(p => {
      const i = n++;
      const { type, cfg: cp, prefix, ref, title } = normalizePanel(p, o, i);
      const g = p.gridData || p.grid || {};
      const num = (v, d) => (Number.isFinite(+v) && v !== null && v !== undefined ? +v : d);
      // Sans position lisible (6.x), deux panneaux par ligne
      const grid = { x: num(g.x, (i % 2) * 24), y: num(g.y, (i >> 1) * 15), w: num(g.w, 24), h: num(g.h, 15) };
      const target = ref ? ctx.byKey.get(`${ref.type || type}:${ref.id}`) : null;
      if (ref && !target)
        return {
          key: `${o.id}/${prefix}`,
          title: title || fr`Panneau ${i + 1}`,
          grid,
          chart: 'none',
          verdict: 'todo',
          issues: [{ kind: 'todo', label: fr`panneau absent de l’export`, detail: fr`Exportez les objets liés.` }],
          queries: []
        };
      let obj = target;
      if (!obj) {
        const sv = cp.savedVis;
        const data = (isObj(sv) && sv.data) || {};
        obj = {
          ...versionsOf(p, o),
          type: type === 'DASHBOARD_MARKDOWN' ? 'markdown' : type || 'other',
          id: `${o.id}/${prefix}`,
          references: ((isObj(cp.attributes) && cp.attributes.references) || []).concat(o.references || []),
          attributes: isObj(sv)
            ? {
                title: sv.title,
                visState: { type: sv.type, params: sv.params || {}, aggs: data.aggs || [] },
                kibanaSavedObjectMeta: { searchSourceJSON: data.searchSource || {} },
                savedSearchRefName: data.savedSearchRefName || sv.savedSearchRefName,
                savedSearchId: data.savedSearchId || sv.savedSearchId
              }
            : isObj(cp.attributes)
              ? cp.attributes
              : type === 'DASHBOARD_MARKDOWN' || type === 'markdown'
                ? { title, params: { markdown: cp.content } }
                : Object.assign({}, cp, { title: cp.title || cp.panelTitle })
        };
      }
      // Un texte sans titre n’en reçoit pas : Kibana l’affiche nu
      const plain =
        /^(markdown|DASHBOARD_MARKDOWN|links|image)$/.test(type) ||
        (isObj(cp.savedVis) && cp.savedVis.type === 'markdown');
      // Un titre vide, écrit comme tel, masque celui de l’objet
      const bare = !!(cp.hidePanelTitles || cp.hide_title || hideAll) || cp.title === '' || p.title === '';
      const d = draw(obj, {
        title: title || obj.attributes.title || (plain ? ' ' : fr`Panneau ${i + 1}`),
        prefix: target ? undefined : prefix,
        queries: dq ? [dq] : [],
        filters: df,
        vars,
        config: cp
      });
      // La clé de l’inventaire, pour ouvrir le panneau depuis son rendu ; un même objet peut paraître deux fois
      return Object.assign(d, plain && (bare || !title) ? { title: '' } : {}, {
        source: d.key,
        key: `${o.id}/${prefix}`,
        grid,
        // Titre que Kibana n’affiche pas : masqué, ou jamais donné. Un chiffre prend alors le nom de sa mesure
        hideTitle: bare || !(title || obj.attributes.title),
        ...(!(title || obj.attributes.title) && { untitled: true })
      });
    });
    board.groups.push({ title: s.title, panels });
  }
  return board;
}
// Apparence d’un objet : { chart, stacked, text }. chart : xy, hbar, pie, table, metric, heat, text, none
function boardLook(o, linkTitle) {
  const a = o.attributes;
  if (o.type === 'search') return { chart: 'table' };
  if (o.type === 'map') return { chart: 'map' };
  if (o.type === 'links') return { chart: 'text', text: linksText(a, linkTitle(o.references)) };
  if (o.type === 'image') return { chart: 'text', text: imageText(a) };
  if (/^aiops.?log/i.test(o.type) || o.type === 'ml_anomaly_swimlane') return { chart: 'xy' };
  if (OTHER_PANELS.has(o.type) || CONTROL_PANELS.has(o.type)) {
    const c = CONTROL_PANELS.has(o.type) ? readControl(o, '', Object.assign({}, a, { type: o.type })) : null;
    // Contrôle dont les choix sont écrits dans l’objet : rien à demander à la base
    return c && c.esqlQuery === null && c.options.length
      ? { chart: 'text', text: c.options.map(x => `- ${isObj(x) ? x.text || x.value || x.key : x}`).join('\n') }
      : { chart: 'table' };
  }
  if (o.type === 'lens') {
    const t = a.visualizationType;
    const form = ((a.state || {}).visualization || {}).shape;
    return {
      ...((form === 'treemap' || t === 'lnsTreemap') && { form: 'treemap' }),
      chart:
        {
          lnsXY: 'xy',
          lnsPie: 'pie',
          lnsDatatable: 'table',
          lnsMetric: 'metric',
          lnsLegacyMetric: 'metric',
          lnsGauge: 'metric',
          lnsHeatmap: 'heat',
          lnsTagcloud: 'hbar',
          lnsMosaic: 'pie',
          lnsWaffle: 'pie',
          lnsTreemap: 'pie'
        }[t] || 'table'
    };
  }
  const vs = jsonAttr(a.visState) || {};
  const p = vs.params || {};
  const mode = Array.isArray(p.seriesParams) && isObj(p.seriesParams[0]) ? p.seriesParams[0] : {};
  switch (vs.type) {
    case 'markdown':
      return { chart: 'text', text: String(p.markdown || '') };
    case 'metrics':
      if (p.type === 'markdown')
        return { chart: 'text', text: String(p.markdown || ''), template: /\{\{/.test(p.markdown || '') };
      return {
        chart:
          { timeseries: 'xy', top_n: 'hbar', gauge: 'metric', metric: 'metric', table: 'table' }[
            p.type || 'timeseries'
          ] || 'none'
      };
    case 'histogram':
    case 'line':
    case 'area': {
      const mark = { histogram: 'bar', line: 'line', area: 'area' }[mode.type || vs.type] || 'bar';
      return { chart: 'xy', mark, stacked: (mode.mode || (mark === 'line' ? 'normal' : 'stacked')) === 'stacked' };
    }
    case 'horizontal_bar':
    case 'tagcloud':
      return { chart: 'hbar' };
    case 'pie':
      return { chart: 'pie' };
    case 'heatmap':
      return { chart: 'heat' };
    case 'metric':
    case 'gauge':
    case 'goal':
      return { chart: 'metric' };
    case 'table':
    case 'vega':
    case 'input_control_vis':
    case 'region_map':
    case 'tile_map':
      return { chart: 'table' };
    default:
      return { chart: 'none' };
  }
}
function scoreEntry(x) {
  const seen = new Set();
  x.issues = x.issues.filter(i => {
    const k = `${i.kind}|${i.label}|${i.detail}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const verdicts = x.queries
    .map(q => (q.verdict === 'unrecognized' ? 'todo' : q.verdict))
    .concat(x.issues.filter(i => i.kind !== 'info').map(i => (i.kind === 'todo' ? 'todo' : 'review')));
  x.verdict = x.verdict === 'unrecognized' ? 'unrecognized' : worstVerdict(verdicts);
}
export const blockerLabel = s =>
  String(s)
    .replace(/«[^»]*»/g, '«…»')
    .replace(/“[^”]*”/g, '“…”')
    .replace(/\s+/g, ' ')
    .trim();
function summarize(read, entries, ignored, cfg, opts) {
  const byVerdict = { ready: 0, review: 0, todo: 0, unrecognized: 0 };
  const byType = {};
  for (const x of entries) {
    byVerdict[x.verdict]++;
    const t =
      byType[x.type] ||
      (byType[x.type] = {
        label: KB_TYPES[x.type],
        total: 0,
        ready: 0,
        review: 0,
        todo: 0,
        unrecognized: 0
      });
    t.total++;
    t[x.verdict]++;
  }
  // Obstacles : ce qui ne se traduit pas, regroupé par nature, du plus fréquent au moins fréquent
  const blockers = new Map();
  const bump = (label, kind, key) => {
    const k = `${kind}|${blockerLabel(label)}`;
    if (!blockers.has(k)) blockers.set(k, { label: blockerLabel(label), kind, objects: new Set() });
    blockers.get(k).objects.add(key);
  };
  const prereq = new Map();
  for (const x of entries) {
    for (const i of x.issues) if (i.kind === 'todo') bump(i.label, 'todo', x.key);
    for (const q of x.queries)
      for (const n of q.notes) {
        if (KB_PREREQ.test(french(n.title))) {
          if (!KB_PREREQ_SHOWN.test(french(n.title))) continue;
          const k = n.title.replace(/ [«“].*$/, '');
          if (!prereq.has(k)) prereq.set(k, { label: k, detail: n.detail, objects: new Set() });
          prereq.get(k).objects.add(x.key);
        } else if (n.level === 'err') bump(n.title, 'todo', x.key);
      }
  }
  // Tables à déclarer : motifs d’index sans correspondance dans clickhouse.index_mapping
  const guessed = new Map();
  for (const x of entries)
    for (const q of x.queries) if (q.pattern && !q.matched && q.table) guessed.set(q.pattern, q.table);
  const missing = entries.filter(x => x.issues.some(i => /absente? de l’export/.test(french(i.label)))).length;
  // Champs cités, par vue de données : les candidats de la clé de tri et des index
  const fieldsByView = new Map();
  for (const x of entries) {
    const v = x.views[0] || fr`(table par défaut)`;
    if (!fieldsByView.has(v)) fieldsByView.set(v, new Map());
    const m = fieldsByView.get(v);
    for (const f of x.fields) m.set(f, (m.get(f) || 0) + 1);
  }
  const dataViews = [...fieldsByView.entries()]
    .map(([title, m]) => {
      const view = [...entries].find(x => x.type === 'index-pattern' && x.title === title);
      const q = entries.flatMap(x => x.queries).find(y => y.pattern === title);
      return {
        title,
        table: (view && view.tables[0]) || (q && q.table) || null,
        matched: !guessed.has(title),
        objects: entries.filter(x => x.views[0] === title && x.type !== 'index-pattern').length,
        fields: [...m.entries()]
          .sort((p, q2) => q2[1] - p[1] || p[0].localeCompare(q2[0]))
          .map(([field, uses]) => ({ field, uses }))
      };
    })
    .filter(d => d.objects || d.fields.length);
  const out = {
    source: {
      objects: read.objects.length,
      exported: read.summary ? read.summary.exportedCount : null,
      missingRefs: read.summary && read.summary.missingRefCount ? read.summary.missingRefCount : 0,
      errors: read.errors,
      ignored
    },
    summary: {
      objects: entries.length,
      byVerdict,
      byType,
      queries: entries.reduce((n, x) => n + x.queries.length, 0)
    },
    prerequisites: [...prereq.values()]
      .map(p => ({ label: p.label, detail: p.detail, objects: p.objects.size }))
      .concat(
        guessed.size
          ? [
              {
                label: fr`Tables à déclarer`,
                detail: fr`${[...guessed.keys()].join(', ')} : aucune correspondance dans clickhouse.index_mapping, la table est devinée. Déclarez-les dans la configuration (passerelle schema ddl génère tables et profils depuis les mappings).`,
                objects: guessed.size
              }
            ]
          : []
      )
      .concat(
        missing
          ? [
              {
                label: fr`Objets liés absents`,
                detail: fr`Des objets citent une vue de données, une recherche ou un panneau absents du fichier : réexportez avec « Inclure les objets liés ».`,
                objects: missing
              }
            ]
          : []
      ),
    blockers: [...blockers.values()]
      .map(b => ({ label: b.label, kind: b.kind, objects: b.objects.size }))
      .sort((p, q) => q.objects - p.objects || p.label.localeCompare(q.label, 'fr'))
      .slice(0, 20),
    dataViews,
    entries: entries.map(x => Object.assign({}, x, { fields: [...x.fields].sort() }))
  };
  return out;
}

/* ---------- Rapports ---------- */
export const frNum = n => (Math.round(n * 100) / 100).toString().replace('.', ',');
export const kbVerdict = v => VERDICTS[v] || v;
export function kbFlat(s) {
  return String(s === undefined || s === null ? '' : s)
    .replace(/\s+/g, ' ')
    .trim();
}
export function inventoryMarkdown(inv) {
  const L = [];
  const s = inv.summary;
  const cell = v => kbFlat(v).replace(/\|/g, '\\|');
  L.push(fr`# Inventaire de migration Kibana vers ClickHouse`, '');
  L.push(
    fr`${s.objects} objet${s.objects > 1 ? 's' : ''} à migrer, ${s.queries} requête${s.queries > 1 ? 's' : ''} traduite${s.queries > 1 ? 's' : ''}.`,
    ''
  );
  const ign = Object.entries(inv.source.ignored);
  if (ign.length) L.push(fr`Non comptés (sans requête à migrer) : ${ign.map(([t, n]) => `${n} ${t}`).join(', ')}.`, '');
  if (inv.source.errors.length)
    L.push(
      fr`Lignes illisibles : ${inv.source.errors.length} (${inv.source.errors.slice(0, 3).join(fr` ; `)}${inv.source.errors.length > 3 ? fr` ; …` : ''}).`,
      ''
    );
  L.push(
    fr`## Synthèse`,
    '',
    fr`| Type | Objets | Prêts | À vérifier | À reprendre | Non reconnus |`,
    '|---|---:|---:|---:|---:|---:|'
  );
  for (const t of KB_ORDER) {
    const x = s.byType[t];
    if (x) L.push(`| ${x.label} | ${x.total} | ${x.ready} | ${x.review} | ${x.todo} | ${x.unrecognized} |`);
  }
  L.push(
    `| **Total** | **${s.objects}** | **${s.byVerdict.ready}** | **${s.byVerdict.review}** | **${s.byVerdict.todo}** | **${s.byVerdict.unrecognized}** |`,
    ''
  );
  L.push(
    fr`*Prête* : traduction directe. *À vérifier* : traduite, avec un écart de comportement à confirmer. *À reprendre* : une partie ne se traduit pas et s’écrit à la main. *Non reconnue* : objet que Passerelle ne lit pas.`,
    ''
  );
  if (inv.prerequisites.length) {
    L.push(fr`## Prérequis`, '');
    for (const p of inv.prerequisites)
      L.push(fr`- **${p.label}** (${p.objects} objet${p.objects > 1 ? 's' : ''}) : ${kbFlat(p.detail)}`);
    L.push('');
  }
  if (inv.blockers.length) {
    L.push(fr`## Principaux points à reprendre`, '', fr`| Point | Objets |`, '|---|---:|');
    for (const b of inv.blockers) L.push(`| ${cell(b.label)} | ${b.objects} |`);
    L.push('');
  }
  const dashes = inv.entries.filter(x => x.type === 'dashboard');
  if (dashes.length) {
    L.push(fr`## Tableaux de bord`, '', fr`| Tableau de bord | Panneaux | Verdict |`, '|---|---:|---|');
    for (const d of dashes) L.push(`| ${cell(d.title)} | ${d.panels || 0} | ${kbVerdict(d.verdict)} |`);
    L.push('');
  }
  L.push(fr`## Objets`, '', fr`| Type | Objet | Nature | Verdict |`, '|---|---|---|---|');
  const byKey = new Map(inv.entries.map(x => [x.key, x]));
  for (const x of inv.entries)
    L.push(
      `| ${KB_TYPES[x.type]} | ${cell(x.parent ? `${byKey.get(x.parent) ? byKey.get(x.parent).title : '?'} › ${x.title}` : x.title)} | ${cell(x.kind)} | ${kbVerdict(x.verdict)} |`
    );
  L.push('');
  if (inv.dataViews.length) {
    L.push(fr`## Champs cités, par vue de données`, '');
    for (const d of inv.dataViews) {
      L.push(
        fr`- **${d.title}** → ${d.table || '?'}${d.matched ? '' : fr` (table devinée)`} : ${d.objects} objet${d.objects > 1 ? 's' : ''}. ${d.fields
          .slice(0, 15)
          .map(f => `${f.field} (${f.uses})`)
          .join(', ')}${d.fields.length > 15 ? fr`, et ${d.fields.length - 15} autres` : ''}.`
      );
    }
    L.push('');
  }
  L.push(fr`## Détail par objet`, '');
  for (const x of inv.entries) {
    L.push(
      fr`### ${KB_TYPES[x.type]} : ${kbFlat(x.parent ? `${byKey.get(x.parent) ? byKey.get(x.parent).title : '?'} › ${x.title}` : x.title)}`,
      ''
    );
    L.push(
      fr`${kbVerdict(x.verdict).replace(/^./, c => c.toUpperCase())}. ${kbFlat(x.kind)}. Identifiant : \`${x.id}\`.${x.views.length ? fr` Vue de données : ${x.views.join(', ')}.` : ''}${x.tables.length ? fr` Table : ${x.tables.join(', ')}.` : ''}${x.usedBy.length ? fr` Utilisé par ${x.usedBy.length} tableau${x.usedBy.length > 1 ? 'x' : ''} de bord.` : ''}`,
      ''
    );
    for (const [kind, head] of [
      ['todo', fr`À reprendre`],
      ['review', fr`À vérifier`],
      ['info', fr`À noter`]
    ]) {
      const list = x.issues.filter(i => i.kind === kind);
      if (list.length) {
        L.push(fr`${head} :`);
        for (const i of list) L.push(fr`- **${kbFlat(i.label)}** : ${kbFlat(i.detail)}`);
        L.push('');
      }
    }
    for (const q of x.queries) {
      L.push(
        `**${kbFlat(q.title)}** — ${kbVerdict(q.verdict)}${q.coverage ? fr`, couverture ${q.coverage.percent} %` : ''}. ${kbFlat(q.sentence)}`,
        ''
      );
      const notes = q.notes.filter(n => n.level === 'err' || n.level === 'warn');
      for (const n of notes)
        L.push(
          fr`- ${n.level === 'err' ? fr`À reprendre` : fr`À vérifier`} : **${kbFlat(n.title)}** — ${kbFlat(n.detail)}`
        );
      if (notes.length) L.push('');
      if (q.sql) L.push('```sql', q.sql, '```', '');
      else if (q.error) L.push(`> ${kbFlat(q.error)}`, '');
    }
  }
  return L.join('\n');
}
export function inventoryCSV(inv) {
  const byKey = new Map(inv.entries.map(x => [x.key, x]));
  const rows = [
    [
      'Type',
      fr`Identifiant`,
      fr`Titre`,
      fr`Tableau de bord`,
      fr`Nature`,
      fr`Vue de données`,
      'Table',
      'Verdict',
      fr`Requêtes`,
      fr`Points à reprendre`,
      fr`Points à vérifier`
    ]
  ];
  for (const x of inv.entries) {
    const notesOf = lvl => [...new Set(x.queries.flatMap(r => r.notes.filter(n => n.level === lvl).map(n => n.title)))];
    rows.push([
      KB_TYPES[x.type],
      x.id,
      x.title,
      x.parent ? (byKey.get(x.parent) || {}).title || '' : '',
      x.kind,
      x.views.join(', '),
      x.tables.join(', '),
      kbVerdict(x.verdict),
      x.queries.length,
      x.issues
        .filter(i => i.kind === 'todo')
        .map(i => i.label)
        .concat(notesOf('err'))
        .join(fr` ; `),
      x.issues
        .filter(i => i.kind === 'review')
        .map(i => i.label)
        .concat(notesOf('warn'))
        .join(fr` ; `)
    ]);
  }
  // Point-virgule et BOM : le fichier s’ouvre tel quel dans un tableur réglé en français
  return '\uFEFF' + rows.map(r => r.map(v => csvCell(kbFlat(v))).join(';')).join('\r\n') + '\r\n';
}
// Feuille de style des rapports HTML (inventaire Kibana, watches) : thème clair et sombre
export const KB_CSS = `:root{--bg:#fbfbf9;--fg:#1d1d1b;--muted:#6b6b66;--line:#e3e2dc;--card:#fff;--ready:#2f7d4f;--review:#b7791f;--todo:#c0392b;--unrec:#7a7a7a;--code:#f3f2ee}
@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){--bg:#161615;--fg:#ecebe6;--muted:#a3a29b;--line:#34332f;--card:#1f1f1d;--ready:#5fbf86;--review:#e0a84a;--todo:#ec7063;--unrec:#a0a0a0;--code:#262624}}
:root[data-theme="dark"]{--bg:#161615;--fg:#ecebe6;--muted:#a3a29b;--line:#34332f;--card:#1f1f1d;--ready:#5fbf86;--review:#e0a84a;--todo:#ec7063;--unrec:#a0a0a0;--code:#262624}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:1100px;margin:0 auto;padding:32px 16px 64px}h1{font-size:26px;margin:0 0 4px}h2{font-size:19px;margin:36px 0 10px}h3{font-size:16px;margin:0 0 4px}
.muted{color:var(--muted)}.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin:20px 0}
.tile{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px}.tile b{display:block;font-size:24px}
.bar{display:flex;height:10px;border-radius:5px;overflow:hidden;margin:8px 0 18px;background:var(--line)}.seg.v-ready{background:var(--ready)}.seg.v-review{background:var(--review)}.seg.v-todo{background:var(--todo)}.seg.v-unrecognized{background:var(--unrec)}

.tw{overflow-x:auto;background:var(--card);border:1px solid var(--line);border-radius:10px}table{width:100%;border-collapse:collapse}tr:last-child td{border-bottom:0}th,td{padding:7px 10px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}th{font-weight:600;font-size:13px;color:var(--muted)}td.n,th.n{text-align:right;white-space:nowrap}
a{color:inherit}.v{display:inline-block;font-size:12px;font-weight:600;padding:1px 8px;border-radius:999px;border:1px solid currentColor;white-space:nowrap}
.v-ready{color:var(--ready)}.v-review{color:var(--review)}.v-todo{color:var(--todo)}.v-unrecognized{color:var(--unrec)}
.obj{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:16px;margin:12px 0}.obj ul{margin:6px 0 10px;padding-left:20px}
ul.todo li::marker,li.err::marker{color:var(--todo)}ul.review li::marker,li.warn::marker{color:var(--review)}
.q{border-top:1px dashed var(--line);margin-top:10px;padding-top:10px}pre{background:var(--code);border-radius:8px;padding:10px 12px;overflow-x:auto;font-size:12.5px;line-height:1.45}
.filters{display:flex;gap:8px;flex-wrap:wrap;margin:10px 0}.filters button{font:inherit;font-size:13px;border:1px solid var(--line);background:var(--card);color:var(--fg);border-radius:999px;padding:3px 12px;cursor:pointer}.filters button[aria-pressed="true"]{border-color:var(--fg)}
p.err{color:var(--todo)}`;
export const kbHtml = s =>
  String(s === undefined || s === null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
export function inventoryHTML(inv, title) {
  const s = inv.summary;
  const h = kbHtml;
  const byKey = new Map(inv.entries.map(x => [x.key, x]));
  const name = x => (x.parent ? `${(byKey.get(x.parent) || {}).title || '?'} › ${x.title}` : x.title);
  const badge = v => `<span class="v v-${v}">${h(kbVerdict(v))}</span>`;
  const total = s.objects || 1;
  const bar = ['ready', 'review', 'todo', 'unrecognized']
    .filter(v => s.byVerdict[v])
    .map(
      v =>
        `<span class="seg v-${v}" style="flex:${s.byVerdict[v]}" title="${fr`${h(kbVerdict(v))} : ${s.byVerdict[v]}`}"></span>`
    )
    .join('');
  const typeRows = KB_ORDER.filter(t => s.byType[t])
    .map(t => {
      const x = s.byType[t];
      return `<tr><td>${h(x.label)}</td><td class="n">${x.total}</td><td class="n">${x.ready}</td><td class="n">${x.review}</td><td class="n">${x.todo}</td><td class="n">${x.unrecognized}</td></tr>`;
    })
    .join('');
  const objRows = inv.entries
    .map(
      x =>
        `<tr data-v="${x.verdict}"><td>${h(KB_TYPES[x.type])}</td><td><a href="#o-${h(x.key.replace(/[^A-Za-z0-9_-]/g, '-'))}">${h(name(x))}</a></td><td>${h(x.kind)}</td><td>${badge(x.verdict)}</td></tr>`
    )
    .join('');
  const issueList = (list, cls) =>
    list.length
      ? `<ul class="${cls}">${list.map(i => `<li>${fr`<b>${h(i.label)}</b> : ${h(i.detail)}`}</li>`).join('')}</ul>`
      : '';
  const details = inv.entries
    .map(x => {
      const qs = x.queries
        .map(q => {
          const notes = q.notes.filter(n => n.level === 'err' || n.level === 'warn');
          return `<div class="q"><div class="qh"><b>${h(q.title)}</b> ${badge(q.verdict)}${q.coverage ? ` <span class="muted">${fr`couverture ${q.coverage.percent} %`}</span>` : ''}</div>${q.sentence ? `<p class="muted">${h(q.sentence)}</p>` : ''}${notes.length ? `<ul>${notes.map(n => `<li class="${n.level}">${fr`<b>${h(n.title)}</b> : ${h(n.detail)}`}</li>`).join('')}</ul>` : ''}${q.sql ? `<pre><code>${h(q.sql)}</code></pre>` : q.error ? `<p class="err">${h(q.error)}</p>` : ''}</div>`;
        })
        .join('');
      return `<section class="obj" id="o-${h(x.key.replace(/[^A-Za-z0-9_-]/g, '-'))}"><h3>${h(KB_TYPES[x.type])} · ${h(name(x))} ${badge(x.verdict)}</h3><p class="muted">${h(x.kind)} — <code>${h(x.id)}</code>${x.views.length ? fr` — vue de données ${h(x.views.join(', '))}` : ''}${x.tables.length ? ` → ${h(x.tables.join(', '))}` : ''}</p>${issueList(
        x.issues.filter(i => i.kind === 'todo'),
        'todo'
      )}${issueList(
        x.issues.filter(i => i.kind === 'review'),
        'review'
      )}${issueList(
        x.issues.filter(i => i.kind === 'info'),
        'info'
      )}${qs}</section>`;
    })
    .join('');
  const prereq = inv.prerequisites.length
    ? `<h2>${fr`Prérequis`}</h2><ul>${inv.prerequisites.map(p => `<li>${fr`<b>${h(p.label)}</b> (${p.objects}) : ${h(p.detail)}`}</li>`).join('')}</ul>`
    : '';
  const blockers = inv.blockers.length
    ? `<h2>${fr`Principaux points à reprendre`}</h2><div class="tw"><table><thead><tr><th>${fr`Point`}</th><th class="n">${fr`Objets`}</th></tr></thead><tbody>${inv.blockers.map(b => `<tr><td>${h(b.label)}</td><td class="n">${b.objects}</td></tr>`).join('')}</tbody></table></div>`
    : '';
  const dashes = inv.entries.filter(x => x.type === 'dashboard');
  const dashTable = dashes.length
    ? `<h2>${fr`Tableaux de bord`}</h2><div class="tw"><table><thead><tr><th>${fr`Tableau de bord`}</th><th class="n">${fr`Panneaux`}</th><th>${fr`Verdict`}</th></tr></thead><tbody>${dashes.map(d => `<tr><td><a href="#o-${h(d.key.replace(/[^A-Za-z0-9_-]/g, '-'))}">${h(d.title)}</a></td><td class="n">${d.panels || 0}</td><td>${badge(d.verdict)}</td></tr>`).join('')}</tbody></table></div>`
    : '';
  return `<!doctype html>
<html lang="${lang()}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${h(title || fr`Inventaire Kibana`)}</title>
<style>
${KB_CSS}
</style></head><body><main>
<h1>${fr`Inventaire de migration Kibana vers ClickHouse`}</h1>
<p class="muted">${fr`${s.objects} objets à migrer, ${s.queries} requêtes traduites.${
    Object.keys(inv.source.ignored).length
      ? fr` Non comptés (sans requête) : ${h(
          Object.entries(inv.source.ignored)
            .map(([t, n]) => `${n} ${t}`)
            .join(', ')
        )}.`
      : ''
  }`}</p>
<div class="tiles"><div class="tile"><b class="v-ready">${s.byVerdict.ready}</b><span class="muted">${fr`prêts`}</span></div><div class="tile"><b class="v-review">${s.byVerdict.review}</b><span class="muted">${fr`à vérifier`}</span></div><div class="tile"><b class="v-todo">${s.byVerdict.todo}</b><span class="muted">${fr`à reprendre`}</span></div>${s.byVerdict.unrecognized ? `<div class="tile"><b class="v-unrecognized">${s.byVerdict.unrecognized}</b><span class="muted">${fr`non reconnus`}</span></div>` : ''}</div>
<div class="bar" aria-label="${fr`Répartition des verdicts sur ${total} objets`}">${bar}</div>
<h2>${fr`Synthèse par type`}</h2><div class="tw"><table><thead><tr><th>Type</th><th class="n">${fr`Objets`}</th><th class="n">${fr`Prêts`}</th><th class="n">${fr`À vérifier`}</th><th class="n">${fr`À reprendre`}</th><th class="n">${fr`Non reconnus`}</th></tr></thead><tbody>${typeRows}</tbody></table></div>
${prereq}${blockers}${dashTable}
<h2>${fr`Objets`}</h2><div class="filters" role="group" aria-label="${fr`Filtrer par verdict`}"><button data-f="all" aria-pressed="true">${fr`Tous`}</button><button data-f="ready" aria-pressed="false">${fr`Prêts`}</button><button data-f="review" aria-pressed="false">${fr`À vérifier`}</button><button data-f="todo" aria-pressed="false">${fr`À reprendre`}</button></div>
<div class="tw"><table id="objs"><thead><tr><th>Type</th><th>${fr`Objet`}</th><th>${fr`Nature`}</th><th>${fr`Verdict`}</th></tr></thead><tbody>${objRows}</tbody></table></div>
<h2>${fr`Détail par objet`}</h2>${details}
</main><script>
document.querySelectorAll('.filters button').forEach(function(b){b.addEventListener('click',function(){var f=b.getAttribute('data-f');document.querySelectorAll('.filters button').forEach(function(x){x.setAttribute('aria-pressed',x===b?'true':'false')});document.querySelectorAll('#objs tbody tr').forEach(function(r){r.style.display=f==='all'||r.getAttribute('data-v')===f?'':'none'})})});
</script></body></html>
`;
}
// Fichiers SQL d’un inventaire, un par objet : nom lisible et unique
export function inventorySQLFiles(inv) {
  const used = new Set();
  const files = [];
  const slugOf = s =>
    String(s)
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || fr`objet`;
  for (const x of inv.entries) {
    if (!x.queries.some(q => q.sql)) continue;
    let base = `${x.type}-${slugOf(x.title)}`;
    let name = base;
    let i = 2;
    while (used.has(name)) name = `${base}-${i++}`;
    used.add(name);
    const head = fr`-- ${KB_TYPES[x.type]} : ${kbFlat(x.title)} (${kbFlat(x.id)})\n-- Verdict : ${kbVerdict(x.verdict)}\n`;
    files.push({
      name: `${name}.sql`,
      content:
        head +
        x.queries
          .filter(q => q.sql)
          .map(q => `\n-- ===== ${kbFlat(q.title)} (${kbVerdict(q.verdict)})\n${q.sql}\n`)
          .join('')
    });
  }
  return files;
}
