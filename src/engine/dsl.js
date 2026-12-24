/* Passerelle — moteur partie 2 : DSL Elasticsearch → SQL ClickHouse */
import { tableSQL } from './kibana-table.js';
import {
  andJoin,
  CH_KW,
  chComment,
  chIdent,
  chInt,
  chNum,
  chStr,
  chVal,
  columnType,
  ECS_ARRAYS,
  flatName,
  escRe,
  guessType,
  hasSchema,
  isObj,
  isWrapped,
  jsonDepth,
  luceneParse,
  makeNotes,
  MAX_DSL_DEPTH,
  orJoin,
  painlessToSQL,
  paren,
  pArg,
  parseColumnType,
  scanTop,
  simpleQueryParse,
  tableConfig,
  topHas,
  tzArg,
  versionKey,
  versionRank,
  zoneOf
} from './base.js';
import { aihHoles, aihSqlNull, aihSqlStop, aihTableColumns } from './aihelp/holes.js';
import { applyStrictIssues, checkDSL } from './dsl-strict.js';
import {
  bindGrafana,
  bindParams,
  consumeParam,
  extractTemplates,
  grafanaParamsInSQL,
  grafanaTime,
  isParamMark,
  paramsInSQL,
  paramSource,
  restoreDeep,
  restoreSQL,
  restoreTemplates
} from './dsl-params.js';
import { parseCIDR, parseIP } from './ip.js';
import { fr, french, lazy } from '../i18n/index.js';

const DM_UNIT = { y: 'YEAR', M: 'MONTH', w: 'WEEK', d: 'DAY', h: 'HOUR', H: 'HOUR', m: 'MINUTE', s: 'SECOND' };
const DM_ROUND = {
  y: 'toStartOfYear',
  M: 'toStartOfMonth',
  w: 'toMonday',
  d: 'toStartOfDay',
  h: 'toStartOfHour',
  H: 'toStartOfHour',
  m: 'toStartOfMinute'
};
const FR_UNIT = lazy(() => ({
  y: [fr`année`, fr`années`, 'f'],
  M: [fr`mois`, fr`mois`, 'm'],
  w: [fr`semaine`, fr`semaines`, 'f'],
  d: [fr`jour`, fr`jours`, 'm'],
  h: [fr`heure`, fr`heures`, 'f'],
  H: [fr`heure`, fr`heures`, 'f'],
  m: ['minute', fr`minutes`, 'f'],
  s: [fr`seconde`, fr`secondes`, 'f']
}));
const ISO_RE = /^\d{4}-\d{2}(-\d{2})?([T ][\d:.,]+)?(Z|[+-]\d{2}:?\d{2})?$/;

export function parseDateMath(v) {
  if (typeof v !== 'string') return null;
  const s = v.replace(/\s+/g, '');
  let base, rest;
  if (s.startsWith('now')) {
    base = { now: true };
    rest = s.slice(3);
  } else {
    const k = s.indexOf('||');
    if (k < 0) return ISO_RE.test(s) ? { abs: s, steps: [], ops: [], round: null } : null;
    base = { abs: s.slice(0, k) };
    rest = s.slice(k + 2);
  }
  // Suite d’opérations appliquées dans l’ordre : décalages (+1d, -2M) et arrondis (/d), l’arrondi pouvant être suivi d’un décalage
  if (!/^(?:[+-]\d+[yMwdhHms]|\/[yMwdhHms])*$/.test(rest)) return null;
  const steps = [...rest.matchAll(/([+-])(\d+)([yMwdhHms])|\/([yMwdhHms])/g)].map(x =>
    x[4] ? { round: x[4] } : { sign: x[1], n: +x[2], unit: x[3] }
  );
  const rounds = steps.filter(x => x.round);
  // ops : les décalages seuls ; round : unité du dernier arrondi (null s’il n’y en a pas)
  return Object.assign(base, {
    steps,
    ops: steps.filter(x => !x.round),
    round: rounds.length ? rounds[rounds.length - 1].round : null
  });
}
// Sur un champ date, « 2026 » est une année, pas un instant en millisecondes
const dateIn = v =>
  parseDateMath(v) ||
  (typeof v === 'string' && /^\d{4}$/.test(v.trim()) ? { abs: v.trim(), steps: [], ops: [], round: null } : null);
/*
 * Expression SQL d’une date « date math » d’Elasticsearch (now-7d/d, 2026-03-10||+1M/M…).
 * Décalages calendaires et arrondis se calculent dans le fuseau de la requête, UTC par défaut (voir zoneOf).
 * Le fuseau est porté par la valeur de départ, now('UTC') ou date analysée en UTC : les fonctions d’arrondi le reprennent.
 */
export function dateMathSQL(ctx, dm, tz, roundUp, scale) {
  const zone = zoneOf(ctx.cfg, tz);
  const calendar = !!dm.round || dm.ops.some(op => 'yMwd'.includes(op.unit));
  let e;
  if (dm.now) e = zone && calendar ? `now(${chStr(zone)})` : 'now()';
  else e = `parseDateTime64BestEffort(${chStr(dm.abs)}, ${scale || 3}${zone ? `, ${chStr(zone)}` : ''})`;
  for (const step of dm.steps || dm.ops) {
    if (!step.round) {
      e = `${e} ${step.sign} INTERVAL ${step.n} ${DM_UNIT[step.unit]}`;
      continue;
    }
    if (!DM_ROUND[step.round]) continue;
    e = `${DM_ROUND[step.round]}(${e})`;
    // Semaine, mois et année s’arrondissent en Date, que ClickHouse relirait ensuite dans le fuseau du serveur
    if (zone && 'yMw'.includes(step.round)) e = `toDateTime(${e}, ${chStr(zone)})`;
    // Borne haute : Elasticsearch va jusqu’à la fin de l’unité ; ici son début plus une unité, comparé strictement
    if (roundUp) e += ` + INTERVAL 1 ${DM_UNIT[step.round]}`;
  }
  return e;
}
/*
 * toStartOfMonth et ses pareilles rendent un Date ou un DateTime, qui commencent en 1970 : une naissance de 1955 y tomberait au
 * 1er janvier 1970. Une date qui n’est pas celle des événements, et que rien ne borne, s’arrondit donc en Date32. Le réglage
 * enable_extended_results_for_datetime_functions ferait de même, mais un compte en lecture seule (readonly = 1) le refuse.
 */
function mayPredate(ctx, field, f) {
  const cols = ctx.cfg.clickhouse.columns || {};
  const col = fieldColumn(ctx, field);
  const time = ctx.cfg.clickhouse.time_field;
  if (!time || col === time || ctx.dateFields.has(f)) return null;
  const wide =
    fieldTarget(ctx, field).kind === 'attr' ||
    /DateTime64|Date32/.test(String(cols[`${ctx.table}.${col}`] || cols[col] || ''));
  return wide ? 'known' : ctx.schema ? null : 'maybe';
}
// Début de la période du calendrier qui contient x, à toute date ; every : nombre de mois d’une tranche
export function oldStart(unit, x, zone, every) {
  const tz = zone ? `, ${chStr(zone)}` : '';
  const month = m => `makeDate32(toYear(${x}${tz}), ${m}, 1)`;
  switch (unit) {
    case 'DAY':
      return `toDate32(${x}${tz})`;
    case 'WEEK':
      return `toDate32(${x}${tz}) - toDayOfWeek(${x}, 0${tz || ", 'UTC'"}) + 1`;
    case 'MONTH':
      return month(every ? `intDiv(toMonth(${x}${tz}) - 1, ${every}) * ${every} + 1` : `toMonth(${x}${tz})`);
    case 'QUARTER':
      return month(`toQuarter(${x}${tz}) * 3 - 2`);
    default:
      return month(1);
  }
}
// Champ date_nanos : sa colonne garde neuf décimales, et la valeur comparée aussi
function dateScale(ctx, field) {
  const cols = ctx.cfg.clickhouse.columns || {};
  const col = fieldColumn(ctx, field);
  return /DateTime64\(9/.test(String(cols[`${ctx.table}.${col}`] || cols[col] || '')) ? 9 : 3;
}
/*
 * Ce que la date écrite ne précise pas : Elasticsearch le complète jusqu’au bout pour gt et lte. « 2026-03-10 » va jusqu’à
 * 23:59:59.999, « 10:00 » jusqu’à 10:00:59.999, « 10:00:05 » jusqu’à 10:00:05.999. Un mois ou un jour absent vaut le premier.
 * null : la date est écrite à la milliseconde.
 */
function dateGap(abs) {
  const m =
    /^\d{4}(?:-\d{2}(?:-\d{2}(?:[T ](\d{2})(:?\d{2})?(:?\d{2})?([.,]\d+)?)?)?)?(?:Z|[+-]\d{2}(?::?\d{2})?)?$/i.exec(
      String(abs).trim()
    );
  if (!m || m[4]) return null;
  return m[3] ? 'SECOND' : m[2] ? 'MINUTE' : m[1] ? 'HOUR' : 'DAY';
}
// Le champ est-il une date ? Faute de schéma : colonne temporelle de la configuration, champ runtime de type date, ou nom évocateur
function isDateField(ctx, field) {
  const base = String(field).replace(/\.keyword$/, '');
  if (ctx.runtime[base]) return ctx.runtime[base].type === 'date';
  const type = fieldType(ctx, field);
  if (type) return type.kind === 'date';
  return fieldColumn(ctx, field) === ctx.cfg.clickhouse.time_field || guessType(ctx, base) === 'date';
}
// Instant donné en epoch millis (le format par défaut d’un champ date accepte un nombre)
const isEpoch = v => typeof v === 'number' || /^\d{5,}$/.test(String(v));
const epochMillisSQL = v => `fromUnixTimestamp64Milli(toInt64(${chNum(v, fr`date en epoch millis`)}))`;
// Borne de date d’une agrégation (hard_bounds, date_range…) : epoch millis, date math ou date écrite en clair
function dateBoundSQL(ctx, v, tz) {
  if (isEpoch(v)) return epochMillisSQL(v);
  if (isParamMark(v) && ctx.opts && ctx.opts.grafana && grafanaTime(paramSource(ctx, v))) {
    consumeParam(ctx, v);
    return grafanaTime(paramSource(ctx, v));
  }
  return dateMathSQL(ctx, parseDateMath(String(v)) || { abs: String(v), steps: [], ops: [], round: null }, tz);
}
/*
 * Champ d’un regroupement par tranches ou par plages. missing : la valeur que prend un document qui n’en a pas. Sur un champ
 * multivalué, le document compte une fois dans chaque tranche où tombe au moins une de ses valeurs.
 */
const orNull = (body, list, sql) => (body.missing_bucket ? `if(empty(${list}), [NULL], ${sql})` : sql);
function binned(ctx, body, f, missing) {
  const t = typeof body.field === 'string' && !body.script ? fieldType(ctx, body.field) : null;
  const array = !!(t && t.array);
  const rt = ctx.runtime[String(body.field || '').replace(/\.keyword$/, '')];
  const nullable = rt ? rt.nullable !== false : fieldMayBeNull(ctx, body.field);
  const sql =
    missing === undefined
      ? f
      : array
        ? `if(empty(${f}), [${missing}], ${f})`
        : nullable
          ? `ifNull(${f}, ${missing})`
          : f;
  return {
    sql,
    array,
    // missing_bucket (source d’un composite) : les documents sans valeur forment un groupe, de clé null
    present: missing === undefined && !body.missing_bucket && !array && nullable ? `isNotNull(${f})` : null,
    // tranche d’une valeur, éventuellement limitée à celles que garde keep
    key: (bucket, keep) =>
      array
        ? `arrayJoin(${orNull(body, sql, `${keep ? `arrayFilter(k -> ${keep('k')}, ` : ''}arrayDistinct(arrayMap(v -> ${bucket('v')}, ${sql}))${keep ? ')' : ''}`)})`
        : bucket(sql),
    any: cond => (array ? `arrayExists(x -> ${cond('x')}, ${sql})` : cond(sql))
  };
}
/*
 * Elasticsearch rend les plages dans l’ordre de leur borne basse, puis de leur borne haute, quel que soit celui de la requête.
 * Une borne qui ne se lit pas ici (paramètre, format propre) laisse l’ordre écrit.
 */
function sortedRanges(ranges, type) {
  const DAYS = { y: 365, M: 30, w: 7, d: 1, h: 1 / 24, H: 1 / 24, m: 1 / 1440, s: 1 / 86400 };
  const at = v => {
    if (type === 'range' || typeof v === 'number') return Number(v);
    if (type === 'ip_range') {
      const ip = parseIP(String(v));
      return !ip ? Number.NaN : ip.family === 4 ? (0xffffn << 32n) | ip.value : ip.value;
    }
    const dm = dateIn(v);
    if (!dm) return Number.NaN;
    return dm.steps.reduce(
      (t, s) => (s.round ? t : t + (s.sign === '-' ? -1 : 1) * s.n * DAYS[s.unit] * 86400000),
      dm.now ? Date.now() : Date.parse(dm.abs)
    );
  };
  const bounds = ranges.map(r => {
    const net = r.mask && parseCIDR(r.mask);
    const { from, to } = net ? { from: net.first, to: net.last } : r;
    return [
      from === undefined || from === null ? -Infinity : at(from),
      to === undefined || to === null ? Infinity : at(to)
    ];
  });
  if (bounds.flat().some(x => Number.isNaN(x))) return ranges;
  return ranges
    .map((r, i) => ({ r, b: bounds[i] }))
    .sort((x, y) => (x.b[0] < y.b[0] ? -1 : x.b[0] > y.b[0] ? 1 : x.b[1] < y.b[1] ? -1 : x.b[1] > y.b[1] ? 1 : 0))
    .map(x => x.r);
}
/*
 * WITH FILL ne comble que de FROM à TO. Des documents qui débordent des bornes demandées étendent la série : elle part du
 * premier et va jusqu’au dernier, sauf si la requête filtre déjà ce champ sur cette borne.
 */
function fillReach(ctx, L, name, f, key, bounds, edge, step) {
  const [from, last] = [edge(bounds.min), edge(bounds.max)];
  // Le filtre s’arrête-t-il à la borne demandée, ou avant ? Deux valeurs écrites se comparent, le reste doit être identique
  const value = x => {
    const literal = /'([^']+)'/.exec(x);
    return literal
      ? Number.isNaN(Date.parse(literal[1]))
        ? literal[1]
        : Date.parse(literal[1])
      : Number.parseFloat(x);
  };
  const within = (way, limit, edge, raw) => {
    if (edge.includes(limit)) return true;
    const [a, b] = [value(limit), value(typeof raw === 'number' ? String(raw) : chStr(String(raw)))];
    if (typeof a === 'string' || typeof b === 'string') return a === b;
    return way === '>' ? a >= b : a <= b;
  };
  const bounded = (way, edge, raw) =>
    (ctx.baseWhere || []).some(
      w =>
        !topHas(w, /^\sOR\s/) &&
        w.split(/\s+AND\s+/).some(p => {
          const m = p.startsWith(`${f} ${way}`) && /^=? ?([\s\S]+)$/.exec(p.slice(f.length + way.length + 1));
          return m && within(way, m[1].trim(), edge, raw);
        })
    );
  const reach = (n, fn, edge, pick) => {
    ctx.constants.set(
      n,
      `${pick}(${edge}, ifNull((\n${sqlSelect({ select: [`${fn}OrNull(${key})`], from: ctx.table, where: (ctx.baseWhere || []).concat(L.where) }, '        ')}\n    ), ${edge}))`
    );
    return n;
  };
  if (from) L.fillFrom = bounded('>', from, bounds.min) ? from : reach(`debut_${rawAlias(name)}`, 'min', from, 'least');
  if (last)
    L.fillTo = `${bounded('<', last, bounds.max) ? last : reach(`fin_${rawAlias(name)}`, 'max', last, 'greatest')} + ${step}`;
}
// Valeur de curseur d’une clé de regroupement : la clé d’un date_histogram arrive d’Elasticsearch en epoch millis
function cursorValueSQL(key, v) {
  if (!key.date || !isEpoch(v)) return chVal(v);
  return key.date.asDate
    ? `${key.date.old ? 'toDate32' : 'toDate'}(${epochMillisSQL(v)}${key.date.zone ? `, ${chStr(key.date.zone)}` : ''})`
    : epochMillisSQL(v);
}
/* ---------- La période, en une phrase ---------- */
// Unités de la plus petite à la plus grande ; H et h désignent toutes deux l’heure
const UNIT_RANK = { s: 0, m: 1, h: 2, H: 2, d: 3, w: 4, M: 5, y: 6 };
const START_OF = lazy(() => ({
  y: fr`début de l’année`,
  M: fr`début du mois`,
  w: fr`début de la semaine`,
  d: fr`début du jour`,
  h: fr`début de l’heure`,
  m: fr`début de la minute`,
  s: fr`début de la seconde`
}));
const END_OF = lazy(() => ({
  y: fr`fin de l’année`,
  M: fr`fin du mois`,
  w: fr`fin de la semaine`,
  d: fr`fin du jour`,
  h: fr`fin de l’heure`,
  m: fr`fin de la minute`,
  s: fr`fin de la seconde`
}));
const CURRENT_UNIT = lazy(() => ({
  y: fr`l’année en cours`,
  M: fr`le mois en cours`,
  w: fr`la semaine en cours`,
  d: fr`la journée en cours`,
  h: fr`l’heure en cours`,
  m: fr`la minute en cours`,
  s: fr`la seconde en cours`
}));
const PREVIOUS_UNIT = lazy(() => ({
  y: fr`l’année précédente`,
  M: fr`le mois précédent`,
  w: fr`la semaine précédente`,
  d: fr`la journée précédente`,
  h: fr`l’heure précédente`,
  m: fr`la minute précédente`,
  s: fr`la seconde précédente`
}));
const unitKey = u => (u === 'H' ? 'h' : u);
/*
 * « now », suivi au plus d’un décalage puis d’un arrondi : { op, round }. Toute autre suite (now/d-6h, now-1M+2d) et une
 * date écrite en clair rendent null : la phrase cite alors l’expression telle quelle.
 */
function simpleNow(dm) {
  if (!dm || !dm.now || dm.steps.length > 2) return null;
  const [first, second] = dm.steps;
  if (second && (first.round || !second.round)) return null;
  return {
    op: first && !first.round ? first : null,
    round: second ? unitKey(second.round) : first && first.round ? unitKey(first.round) : null
  };
}
// Une borne qui tombe sur un début d’unité, comptée depuis l’unité en cours : { unit, at } ; now-2d/d (gte) → { d, -2 }.
// gt et lte vont jusqu’à la fin de l’unité arrondie, donc au début de la suivante.
function unitEdge({ op, dm }) {
  const p = simpleNow(dm);
  if (!p || !p.round || (p.op && unitKey(p.op.unit) !== p.round)) return null;
  const shift = p.op ? (p.op.sign === '-' ? -p.op.n : p.op.n) : 0;
  return { unit: p.round, at: shift + (op === 'gt' || op === 'lte' ? 1 : 0) };
}
// La période nommée (« les 7 derniers jours », « la semaine en cours »), ou null si aucune ne dit juste ce que lisent les bornes
function humanPeriod(lower, upper) {
  const from = simpleNow(lower.dm);
  if (!from) return null;
  const start = unitEdge(lower);
  const end = upper && unitEdge(upper);
  // Rien après maintenant n’est écarté : pas de borne haute, now, ou la fin de l’unité en cours
  const open = !upper || (upper.dm.now && !upper.dm.steps.length) || (end && end.at === 1);
  if (start && start.at === 0 && open) return CURRENT_UNIT[start.unit];
  if (start && end && start.unit === end.unit && end.at === 0 && start.at < 0) {
    if (start.at === -1) return PREVIOUS_UNIT[start.unit];
    const [, pl, g] = FR_UNIT[start.unit];
    return g === 'f' ? fr`les ${-start.at} dernières ${pl} complètes` : fr`les ${-start.at} derniers ${pl} complets`;
  }
  // « les 7 derniers jours » admet un arrondi au jour (now-7d/d), pas à la semaine ; « le dernier jour » n’en admet pas
  if (!open || !from.op || from.op.sign !== '-') return null;
  const { n, unit } = from.op;
  if (from.round && (lower.op !== 'gte' || n === 1 || UNIT_RANK[from.round] > UNIT_RANK[unit])) return null;
  const [sg, pl, g] = FR_UNIT[unit];
  if (n === 1) return g === 'f' ? fr`la dernière ${sg}` : fr`le dernier ${sg}`;
  return g === 'f' ? fr`les ${n} dernières ${pl}` : fr`les ${n} derniers ${pl}`;
}
// Une borne seule : « il y a 2 jours », « début du jour », « fin du mois (il y a 1 mois) »
function humanDate(v, op) {
  const p = simpleNow(parseDateMath(v));
  if (!p) return String(v);
  let ago = '';
  if (p.op) {
    const { n, unit, sign } = p.op;
    const name = FR_UNIT[unit][n > 1 ? 1 : 0];
    ago = sign === '-' ? fr`il y a ${n} ${name}` : fr`dans ${n} ${name}`;
  }
  if (!p.round) return ago || fr`maintenant`;
  const edge = (op === 'gt' || op === 'lte' ? END_OF : START_OF)[p.round];
  return ago ? fr`${edge} (${ago})` : edge;
}

export function makeDslCtx(cfg) {
  const notes = makeNotes();
  const ctx = {
    cfg,
    notes,
    stats: { ok: 0, approx: 0, ko: 0 },
    runtime: {},
    human: { period: null, filters: [], excludes: [], text: [], groups: [], metrics: [], hits: null, runtime: [] },
    cap: [],
    humanOff: 0,
    dateFields: new Set(),
    // Champs lus par une agrégation géographique de la requête
    points: new Set(),
    textCols: new Set(),
    groupCols: new Set(),
    leadingWildcard: false,
    // Schéma des colonnes : table en cours, colonnes Nullable rencontrées, et constructions dont la justesse en dépend
    table: null,
    schema: hasSchema(cfg),
    nullableCols: new Set(),
    // Colonnes Array lues par la requête : un champ multivalué d’Elasticsearch
    arrayCols: new Set(),
    schemaGaps: new Set(),
    // Listes de valeurs sorties du SQL (clickhouse.lists.threshold), par nom
    lists: new Map(),
    // Modèles remplacés par des marqueurs (dsl-params.js)
    params: [],
    // AI help : trous de la traduction, et pile des clauses en cours (la source d’un trou de condition)
    holes: aihHoles('dsl'),
    clauses: [],
    holeStatements: [],
    // Paramètres qu’Elasticsearch refuserait (HTTP 400) : la requête entière est « non reconnue », pas « à reprendre »
    invalid: []
  };
  ctx.mapField = f => mapField(ctx, f);
  ctx.kindOf = f => {
    const t = fieldType(ctx, f);
    return t ? t.kind : null;
  };
  // Scripts Painless : attribut sans type déclaré, converti en nombre quand le script le traite comme tel
  ctx.untyped = f => {
    const t = fieldTarget(ctx, f);
    return t.kind === 'attr' && !t.declared;
  };
  ctx.asNumber = sql => {
    ctx.stats.approx++;
    ctx.notes.add(
      'warn',
      fr`Attribut converti en nombre dans un script`,
      fr`Le script traite comme un nombre un attribut dont le type n’est pas déclaré : la valeur est convertie à la lecture (NULL si elle ne s’y prête pas). Déclarez-le dans clickhouse.attribute_types pour une conversion exacte, entière ou décimale.`
    );
    const conv = `accurateCastOrNull(${sql}, 'Float64')`;
    ctx.nullableCols.add(bareSQL(conv));
    return conv;
  };
  return ctx;
}
/*
 * Emplacement ClickHouse d’un champ Elasticsearch.
 *
 * Un champ devient une colonne (field_mapping, sinon son propre nom), ou la clé d’une colonne d’attributs, Map de
 * chaînes ou JSON, comme dans le schéma OpenTelemetry de ClickStack : LogAttributes['http.request.method'].
 * La clé vient de field_mapping (« LogAttributes['clé'] ») ou du motif le plus précis de clickhouse.attributes ;
 * une colonne déclarée dans clickhouse.columns l’emporte sur un motif. Le type des valeurs vient d’un chemin typé
 * de la colonne JSON, ou de clickhouse.attribute_types : il décide de la conversion, sans laquelle une Map de
 * chaînes comparerait « 99 » et 500 comme des textes (ClickHouse refuse d’ailleurs String >= UInt16).
 *
 * Attribut : { kind: 'attr', column, key, store: 'map' | 'json', sql, type, presence, absence }
 *   sql       valeur, convertie si son type est connu ; une conversion ratée ou une clé absente donnent NULL
 *   presence  le document a le champ (mapContains, chemin non NULL, liste des clés) ; null si on ne peut le savoir
 */
export const ATTR_REF = /^([A-Za-z_][A-Za-z0-9_]*)\[\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")\s*\]$/;
// labels.* rangé dans « labels », a.labels.* dans « a__labels » (voir mappingColumns) : la colonne tient l’objet entier
const ownKeys = (column, p) => p.endsWith('.*') && (p.slice(0, -2) === column || flatName(p.slice(0, -2)) === column);
// Une colonne nommée « x.keyword » dans le schéma se lit elle-même ; sinon ce n’est que le sous-champ exact de x
const ownKeyword = (ctx, field) => /\.keyword$/.test(field) && !!columnType(ctx.cfg, ctx.table, field);
function fieldTarget(ctx, field) {
  if (ownKeyword(ctx, String(field))) return { kind: 'column', column: String(field) };
  const name = String(field).replace(/\.keyword$/, '');
  if (!ctx.targets) ctx.targets = new Map();
  if (ctx.targets.has(name)) return ctx.targets.get(name);
  const ch = ctx.cfg.clickhouse;
  const fm = ch.field_mapping || {};
  const mapped = Object.prototype.hasOwnProperty.call(fm, name) && fm[name] ? String(fm[name]) : null;
  const ref = mapped ? ATTR_REF.exec(mapped) : null;
  let target;
  if (ref) target = attrTarget(ctx, ref[1], (ref[2] !== undefined ? ref[2] : ref[3]).replace(/\\(.)/g, '$1'), name);
  else if (mapped) target = { kind: 'column', column: mapped };
  else if (columnType(ctx.cfg, ctx.table, name)) target = { kind: 'column', column: name };
  else {
    // Motif le plus précis : la partie fixe la plus longue (host.* l’emporte sur *)
    let best = null;
    for (const [column, patterns] of Object.entries(isObj(ch.attributes) ? ch.attributes : {})) {
      for (const p of [].concat(patterns || []).map(String)) {
        if (p !== '*' && !new RegExp(globToRe(p)).test(name)) continue;
        const weight = p.replace(/\*/g, '').length;
        // labels: [labels.*] : la colonne porte le nom de l’objet, ses clés sont relatives (labels.env → labels['env'])
        if (!best || weight > best.weight)
          best = { column, weight, key: ownKeys(column, p) ? name.slice(p.length - 1) : name };
      }
    }
    target = best ? attrTarget(ctx, best.column, best.key, name) : { kind: 'column', column: name };
  }
  ctx.targets.set(name, target);
  return target;
}
// Colonne d’un champ, hors de toute traduction. cfg : la configuration de la table (tableConfig)
export function columnOf(cfg, table, field) {
  const t = fieldTarget({ cfg, table }, field);
  return {
    column: t.column,
    attr: t.kind === 'attr',
    type: t.kind === 'attr' ? t.type : columnType(cfg, table, t.column)
  };
}
// Chemin d’une colonne JSON : chaque segment est un identifiant (ClickHouse range « a.b » et { a: { b } } au même chemin)
const jsonPath = (column, key) =>
  `${chIdent(column)}.${String(key)
    .split('.')
    .map(s =>
      /^[A-Za-z_][A-Za-z0-9_]*$/.test(s) && !CH_KW.has(s.toLowerCase()) ? s : '`' + s.replace(/`/g, '\\`') + '`'
    )
    .join('.')}`;
// Conversion d’une valeur lue comme chaîne vers le type déclaré : NULL quand elle ne s’y prête pas
function convertSQL(expr, type) {
  const t = parseColumnType(type);
  if (t.kind === 'date') return `parseDateTime64BestEffortOrNull(${expr}, 3, 'UTC')`;
  if (t.kind === 'int' || t.kind === 'float' || t.kind === 'bool')
    return `accurateCastOrNull(${expr}, ${chStr(String(type).replace(/^Nullable\((.*)\)$/, '$1'))})`;
  return null;
}
function attrTarget(ctx, column, key, field) {
  const ch = ctx.cfg.clickhouse;
  const ct = columnType(ctx.cfg, ctx.table, column);
  const declared = isObj(ch.attribute_types) ? ch.attribute_types[field] || ch.attribute_types[key] : undefined;
  const keysColumn = columnType(ctx.cfg, ctx.table, `${column}Keys`) ? `${column}Keys` : null;
  const t = { kind: 'attr', column, key, field };
  if (ct && ct.kind === 'json') {
    t.store = 'json';
    const raw = jsonPath(column, key);
    const typed = ct.paths[key];
    const hasKey = keysColumn ? `has(${chIdent(keysColumn)}, ${chStr(key)})` : null;
    if (typed) {
      // Chemin typé : son type fait foi ; non Nullable, il vaut la valeur par défaut quand il est absent
      const pt = parseColumnType(typed);
      Object.assign(t, { sql: raw, type: pt, presence: pt.nullable ? `isNotNull(${raw})` : hasKey });
    } else {
      // Chemin dynamique : NULL quand il est absent ; converti vers le type déclaré, ou lu comme une chaîne
      const conv = declared ? convertSQL(`CAST(${raw} AS Nullable(String))`, declared) : null;
      const pt = declared ? parseColumnType(declared) : { kind: 'string' };
      Object.assign(t, {
        sql: conv || `CAST(${raw} AS Nullable(String))`,
        type: { array: false, nullable: true, kind: pt.kind },
        presence: hasKey || `isNotNull(${raw})`,
        dynamic: true
      });
    }
  } else {
    t.store = 'map';
    const raw = `${chIdent(column)}[${chStr(key)}]`;
    const vt = ct && ct.kind === 'map' ? ct.value : { kind: 'string' };
    const conv = declared && vt.kind === 'string' ? convertSQL(raw, declared) : null;
    const kind = conv ? parseColumnType(declared).kind : vt.kind;
    // Une clé absente d’une Map rend la valeur par défaut (chaîne vide, 0) : seul mapContains dit si le champ existe
    Object.assign(t, {
      sql: conv || raw,
      type: { array: false, nullable: !!conv, kind, wide: conv ? parseColumnType(declared).wide : vt.wide },
      presence: `mapContains(${chIdent(column)}, ${chStr(key)})`
    });
  }
  t.absence = t.presence ? negateWith(t.presence, false) : null;
  // declared : le type des valeurs est connu (chemin JSON typé, attribute_types, ou Map de nombres)
  t.declared = !!declared || (t.store === 'json' && !t.dynamic) || t.type.kind !== 'string';
  t.type.presence = t.presence;
  t.type.absence = t.absence;
  t.type.attr = true;
  t.type.store = t.store;
  t.type.declared = t.declared;
  return t;
}
// Colonne ClickHouse d’un champ Elasticsearch : sous-champ .keyword retiré, puis field_mapping (attribut : sa colonne)
function fieldColumn(ctx, field) {
  const t = fieldTarget(ctx, field);
  return t.column;
}
// Type de la colonne d’après clickhouse.columns ; null pour un champ runtime ou une colonne que le schéma ne décrit pas
export function fieldType(ctx, field) {
  if (ctx.runtime[String(field).replace(/\.keyword$/, '')]) return null;
  const t = fieldTarget(ctx, field);
  if (t.kind === 'attr') return t.type;
  const type = columnType(ctx.cfg, ctx.table, t.column);
  // Un champ que la convention ECS déclare multivalué : en colonne Array, il se lit autrement
  if (!type && !ctx.schema && ECS_ARRAYS.has(String(field).replace(/\.keyword$/, ''))) ctx.schemaGaps.add('multi');
  return type;
}
/*
 * Sans schéma, rien ne dit si une colonne est Nullable. Elle est traitée comme si elle l’était : le SQL est juste dans
 * les deux cas (isNotNull() d’une colonne qui ne l’est pas vaut toujours vrai, sans coût), au lieu de rendre un groupe
 * NULL ou d’écarter des lignes en silence. La colonne temporelle, clé de tri de la table, n’est pas concernée.
 */
const assumedNullable = (ctx, column) => !ctx.schema && column !== ctx.cfg.clickhouse.time_field;
const fieldMayBeNull = (ctx, field) => {
  const t = fieldType(ctx, field);
  return t ? t.nullable : assumedNullable(ctx, fieldColumn(ctx, field));
};
// Objets de premier niveau de la convention ECS : « exists: http » porte sur leurs champs
const ECS_OBJECTS = new Set(
  (
    'agent client cloud container data_stream destination device dns ecs email error event faas file geo group hash host http ' +
    'kubernetes log network observer orchestrator organization os package process registry related rule server service source ' +
    'span threat tls trace transaction url user user_agent vulnerability x509'
  ).split(' ')
);
// Colonnes d’un objet que la table range à plat : http → http.method, http.code
const columnsUnder = (ctx, column) => {
  const base = `${String(column).replace(/`/g, '')}.`;
  return Object.keys(ctx.cfg.clickhouse.columns || {}).filter(c => c.startsWith(base));
};
// Présence ou absence du champ : une colonne sans NULL ne la garde pas, et rien ne dit ici si c’est le cas
const absenceGap = (ctx, field) => {
  if (!ctx.schema && !ctx.runtime[String(field).replace(/\.keyword$/, '')]) ctx.schemaGaps.add('absence');
};
export const isArrayField = (ctx, field) => {
  const t = fieldType(ctx, field);
  return !!t && t.array;
};
/*
 * Valeur d’un champ lue pour un usage précis : nombre (mesure, plage numérique, histogramme) ou date. Un attribut dont
 * le type n’est pas déclaré est une chaîne : il est alors converti, avec une remarque, au lieu de laisser ClickHouse
 * refuser la comparaison ou, pire, comparer des textes.
 */
function fieldAs(ctx, field, want) {
  const f = mapField(ctx, field);
  const t = fieldTarget(ctx, field);
  if (ctx.runtime[String(field).replace(/\.keyword$/, '')] || t.kind !== 'attr' || t.type.kind !== 'string' || !want)
    return f;
  const type = want === 'date' ? 'DateTime64(3)' : 'Float64';
  ctx.notes.add(
    'warn',
    fr`Attribut ${t.key} converti en ${want === 'date' ? 'date' : fr`nombre`}`,
    fr`${t.column} range ses valeurs en chaînes et le type de « ${t.key} » n’est pas déclaré : la valeur est convertie à la lecture (NULL si elle ne s’y prête pas). Déclarez-le dans clickhouse.attribute_types pour une conversion exacte, ou typez le chemin de la colonne JSON.`
  );
  ctx.stats.approx++;
  const conv = convertSQL(t.store === 'json' && !t.dynamic ? `toString(${f})` : f, type);
  ctx.nullableCols.add(bareSQL(conv));
  return conv;
}
// Expression sans ses littéraux de chaîne, telle que mayBeNull la compare
const bareSQL = s => String(s).replace(/'(?:[^'\\]|\\.)*'/g, "''");
// Valeur littérale comparée à un attribut chaîne : Elasticsearch compare le texte de la valeur (500 et « 500 »)
// Colonne déclarée String : Elasticsearch y compare le texte de la valeur, ClickHouse refuse un nombre
const isTextColumn = (ctx, field) => {
  const t = fieldType(ctx, field);
  return !!t && t.kind === 'string' && !t.ip;
};
function valueFor(ctx, field, v) {
  const t = fieldTarget(ctx, field);
  if (
    (typeof v === 'number' || typeof v === 'boolean') &&
    !ctx.runtime[String(field).replace(/\.keyword$/, '')] &&
    (t.kind === 'attr' ? t.type.kind === 'string' : isTextColumn(ctx, field))
  )
    return chStr(String(v));
  return chVal(v);
}
/*
 * Valeur cherchée parmi celles d’une colonne Array : has() et hasAny() comparent sans convertir, là où « = » lit un texte
 * comme un nombre, une date ou un booléen.
 */
function itemFor(ctx, field, v) {
  const t = fieldType(ctx, field);
  const text = typeof v === 'string' ? v.trim() : null;
  if (t && text !== null) {
    if ((t.kind === 'int' || t.kind === 'float') && /^-?\d+(\.\d+)?$/.test(text))
      return t.kind === 'int' ? text.replace(/\.0+$/, '') : text;
    if (t.kind === 'bool' && /^(true|false)$/i.test(text)) return text.toLowerCase();
  }
  return valueFor(ctx, field, v);
}
/*
 * Une date égale à une valeur : Elasticsearch cherche l’intervalle que la valeur couvre (« 2026-03-10 » : tout le jour ;
 * « now/d » : la journée en cours), et non le seul instant où il commence. null : la valeur est un instant précis.
 */
function dateSpan(ctx, field, v) {
  if (typeof v !== 'string' || !isDateField(ctx, field) || isParamMark(v)) return null;
  const dm = dateIn(v);
  if (!dm || !(dm.now || dm.round || dateGap(dm.abs))) return null;
  const { ok } = ctx.stats;
  const { dateFields } = ctx;
  // Une égalité n’est pas la période de la requête : ni son résumé, ni son tri n’en dépendent
  ctx.dateFields = new Set();
  ctx.humanOff++;
  try {
    return rangeClause(ctx, field, { gte: v, lte: v });
  } finally {
    ctx.humanOff--;
    ctx.dateFields = dateFields;
    ctx.stats.ok = ok;
  }
}
// Instant écrit en nombre ou en clair, là où ClickHouse ne lit pas un texte comme une date (IN, has) ; null pour un autre champ
function dateItem(ctx, field, v) {
  if (!isDateField(ctx, field) || isParamMark(v)) return null;
  if (typeof v === 'number') return epochMillisSQL(v);
  const dm = parseDateMath(v);
  return dm ? dateMathSQL(ctx, dm, null, false, dateScale(ctx, field)) : null;
}
// Le champ vaut v, ou l’une de ses valeurs vaut v
function equals(ctx, field, f, v) {
  if (isArrayField(ctx, field)) return `has(${f}, ${dateItem(ctx, field, v) || itemFor(ctx, field, v)})`;
  if (typeof v === 'number' && isDateField(ctx, field)) return `${f} = ${epochMillisSQL(v)}`;
  const t = fieldType(ctx, field);
  // « 200.0 » sur une colonne entière : ClickHouse refuse le texte, Elasticsearch y lit 200
  if (t && t.kind === 'int' && typeof v === 'string' && /^-?\d+\.0+$/.test(v.trim()))
    return `${f} = ${itemFor(ctx, field, v)}`;
  return `${f} = ${valueFor(ctx, field, v)}`;
}
/*
 * « Le champ n’a pas de valeur » et son contraire, selon le type de la colonne :
 * tableau vide, chaîne vide quand elle représente l’absence (empty_as_missing), clé absente d’un attribut, NULL sinon.
 */
export function absentSQL(ctx, field) {
  const f = mapField(ctx, field);
  const t = fieldType(ctx, field);
  if (t && t.array) return `empty(${f})`;
  if (t && t.absence) return t.absence;
  return emptyIsMissing(ctx, t) ? `${f} = ''` : `isNull(${f})`;
}
export function presentSQL(ctx, field) {
  const f = mapField(ctx, field);
  const t = fieldType(ctx, field);
  if (t && t.array) return `notEmpty(${f})`;
  if (t && t.presence) return t.presence;
  return emptyIsMissing(ctx, t) ? `${f} != ''` : `isNotNull(${f})`;
}
/*
 * Applique un prédicat aux valeurs d’un champ. Un champ multivalué d’Elasticsearch est une colonne Array :
 * le document correspond dès qu’une de ses valeurs satisfait le prédicat.
 */
function onValues(ctx, field, predicate) {
  const f = mapField(ctx, field);
  return isArrayField(ctx, field) ? `arrayExists(x -> ${predicate('x')}, ${f})` : predicate(f);
}
/*
 * Champ comparé à des adresses. Une colonne IPv4 ou IPv6 se compare telle quelle. Sinon l’adresse est lue dans le texte
 * (toIPv6 range aussi les adresses IPv4, dans le même ordre qu’Elasticsearch) et rien ne dit que le champ est de type ip :
 * une remarque le signale, sauf pour un nom que la convention ECS réserve aux adresses (source.ip).
 */
function ipColumn(ctx, field, family, sure) {
  const t = fieldType(ctx, field);
  const name = String(field).replace(/\.keyword$/, '');
  const declared = sure || (t && t.ip) || (ctx.cfg.clickhouse.ip_fields || []).includes(name);
  if (!declared && !/(^|\.)ip$/.test(name)) {
    ctx.stats.approx++;
    ctx.notes.add(
      'warn',
      fr`Adresse IP supposée (${name})`,
      fr`La valeur est lue comme une adresse ou un réseau, ce que fait Elasticsearch sur un champ « ip ». Sur un champ « keyword », il comparerait le texte. Ajoutez le mapping de l’index, ou déclarez la colonne en IPv4 ou IPv6 dans clickhouse.columns.`
    );
  }
  const four = !!t && t.ip === 4 && family === 4;
  const read = x => {
    if (t && t.ip) return t.ip === 4 && family === 6 ? `toIPv6(${x})` : x;
    return `toIPv6OrNull(${ctx.schema || (t && t.kind === 'string') ? x : `toString(${x})`})`;
  };
  return { read, literal: v => `${four ? 'toIPv4' : 'toIPv6'}(${chStr(v)})` };
}
/*
 * Champ rangé en texte que l’ordre alphabétique trie mal : « 10.0.0.10 » y passe avant « 10.0.0.9 », « 1.10.0 » avant « 1.9.0 ».
 * rank donne l’expression à trier, value la valeur à lui comparer ; null pour tout autre champ.
 */
function collation(ctx, field) {
  const name = String(field || '').replace(/\.keyword$/, '');
  const t = fieldType(ctx, field);
  if (ctx.runtime[name] || (t && (t.kind !== 'string' || t.ip))) return null;
  const listed = key => (ctx.cfg.clickhouse[key] || []).includes(name);
  if (listed('ip_fields')) return { rank: x => `toIPv6OrNull(${x})`, value: v => `toIPv6(${chStr(v)})` };
  if (listed('version_fields')) return { rank: versionRank, value: v => chStr(versionKey(v)) };
  return null;
}
const isVersion = (ctx, field) =>
  (ctx.cfg.clickhouse.version_fields || []).includes(String(field).replace(/\.keyword$/, ''));
const keyRank = k => (k.ranked ? k.ranked.rank(k.alias) : k.alias);
function cidrClause(ctx, field, net) {
  const ip = ipColumn(ctx, field, net.family);
  return onValues(ctx, field, x => `${ip.read(x)} BETWEEN ${ip.literal(net.first)} AND ${ip.literal(net.last)}`);
}
// Réseau écrit dans une valeur de term ou de match (source.ip: "10.0.0.0/8"), sauf sur un champ texte, nombre ou date
function cidrOf(ctx, field, v) {
  const net = typeof v === 'string' && !ctx.runtime[String(field).replace(/\.keyword$/, '')] ? parseCIDR(v) : null;
  if (!net || isTextField(ctx, field)) return null;
  const t = fieldType(ctx, field);
  return !t || t.kind === 'string' ? net : null;
}
// Une chaîne vide représente-t-elle un champ absent dans cette colonne ? (convention clickhouse.empty_as_missing)
const emptyIsMissing = (ctx, t) =>
  !!t && !t.attr && !t.nullable && !t.array && t.kind === 'string' && !!ctx.cfg.clickhouse.empty_as_missing;
function H(ctx, kind, text) {
  if (ctx.humanOff) return;
  if (ctx.cap.length) {
    ctx.cap[ctx.cap.length - 1].push(text);
    return;
  }
  if (kind === 'period') {
    ctx.human.period = text;
    return;
  }
  ctx.human[kind].push(text);
}
export function mapField(ctx, field) {
  let name = String(field);
  if (name.endsWith('.keyword') && !ownKeyword(ctx, name)) {
    const base = name.slice(0, -8);
    ctx.notes.add(
      'info',
      fr`Suffixe .keyword retiré`,
      fr`« ${name} » devient « ${base} » : ClickHouse stocke la valeur brute, sans sous-champ analysé.`
    );
    name = base;
  }
  if (ctx.runtime[name] && !ctx.runtime[name].busy) {
    ctx.columns.add(ctx.runtime[name].alias);
    // Lu depuis une clause de requête : le champ runtime sert de filtre
    if (ctx.filtering) ctx.runtime[name].filtered = true;
    return ctx.runtime[name].alias;
  }
  const target = fieldTarget(ctx, name);
  if (target.kind === 'attr') {
    ctx.columns.add(target.column);
    if (!ctx.attrUsed) ctx.attrUsed = new Map();
    ctx.attrUsed.set(target.key, target);
    if (target.type.nullable) ctx.nullableCols.add(bareSQL(target.sql));
    if (!ctx.attrSeen) ctx.attrSeen = new Set();
    if (!ctx.attrSeen.has(target.column)) {
      ctx.attrSeen.add(target.column);
      ctx.notes.add(
        'info',
        fr`Attributs lus dans ${target.column}`,
        target.store === 'map'
          ? fr`Les champs sans colonne propre sont lus dans la Map ${target.column} : une clé absente y vaut la chaîne vide, l’existence se teste donc par mapContains(). Les valeurs y sont des chaînes ; celles dont le type est déclaré dans clickhouse.attribute_types sont converties à la lecture.`
          : fr`Les champs sans colonne propre sont lus dans la colonne JSON ${target.column}. Un chemin typé y garde son type ; un chemin dynamique est lu comme une chaîne, ou converti vers le type déclaré dans clickhouse.attribute_types.`
      );
    }
    return target.sql;
  }
  name = target.column;
  if (name === '_id')
    ctx.notes.add(
      'warn',
      fr`Champ _id`,
      fr`Elasticsearch génère _id ; dans ClickHouse il faut une colonne équivalente (par ex. un UUID ou un identifiant métier).`
    );
  ctx.columns.add(name);
  const type = columnType(ctx.cfg, ctx.table, name);
  if (type ? type.nullable : assumedNullable(ctx, name)) ctx.nullableCols.add(chIdent(name));
  if (type && type.array) ctx.arrayCols.add(chIdent(name));
  // Schéma déclaré : une colonne qu’il ne connaît pas ferait échouer la requête (UNKNOWN_IDENTIFIER)
  if (!type && ctx.schema && ctx.table) {
    if (!ctx.unknownCols) ctx.unknownCols = new Set();
    ctx.unknownCols.add(name);
  }
  return chIdent(name);
}
function isTextField(ctx, field) {
  const base = String(field).replace(/\.keyword$/, '');
  if (String(field).endsWith('.keyword')) return false;
  return (ctx.cfg.clickhouse.text_fields || []).includes(base);
}
function textIndexNote(ctx, col) {
  ctx.textCols.add(col);
}
// Colonne de regroupement, pour le conseil LowCardinality ; un attribut est plutôt à matérialiser (voir translateRequest)
function groupColumn(ctx, field) {
  const sql = mapField(ctx, field);
  if (fieldTarget(ctx, field).kind !== 'attr') ctx.groupCols.add(sql);
}
// Champ texte multivalué : un mot ou une phrase se cherche à l’intérieur d’une valeur, jamais à cheval sur deux
const inValues = (ctx, f, predicate) =>
  ctx.arrayCols.has(f) ? `arrayExists(x -> ${predicate('x')}, ${f})` : predicate(f);
const wordsOf = (ctx, f) =>
  ctx.arrayCols.has(f) ? `arrayFlatten(arrayMap(x -> tokens(lowerUTF8(x)), ${f}))` : `tokens(lowerUTF8(${f}))`;
// Le mot est cherché dans la colonne mise en minuscules : lowerUTF8() traite aussi les lettres accentuées, là où
// hasTokenCaseInsensitive() et lower() ne connaissent que l’ASCII (« échec » ne trouverait pas « Échec »)
function hasTok(f, t) {
  return `hasToken(lowerUTF8(${f}), ${chStr(t)})`;
}
/*
 * Élément à reprendre. Une clause non traduite ne doit pas laisser un SQL qui s’exécute et renvoie un résultat faux
 * (dans un must_not, l’ancien « 1 » écartait toutes les lignes) : throwIf arrête la requête avec un message explicite,
 * y compris sous EXPLAIN. Chaque élément devient aussi un trou d’AI help (aihelp/holes.js), dont l’ancre suit le marqueur.
 *   spec.slot    ch.bool (dans une clause, par défaut), ch.expr, ch.agg, ch.statement
 *   spec.emit    expr : rend le throwIf ancré ; null : rend un NULL ancré (mesure, champ calculé) ;
 *                statement : rien n’est rendu ici, une instruction-trou explicite s’ajoute sous son titre
 *   spec.kind    la sorte (more_like_this, scripted_metric…) ; spec.source : le fragment d’origine ; spec.assist : le tri
 */
// Une erreur qu’Elasticsearch ferait aussi (paramètre invalide, chemin inconnu) : l’entrée est à corriger, pas à traduire
const esRefusal = msg => Object.assign(new Error(msg), { esRefusal: true });
function todo(ctx, what, detail, spec) {
  if (spec && spec.invalid) ctx.invalid.push(detail || fr`${what} invalide`);
  ctx.stats.ko++;
  ctx.notes.add('err', fr`${what} non traduit`, detail);
  const s = spec || {};
  const clause = ctx.clauses.length ? ctx.clauses[ctx.clauses.length - 1] : null;
  const emit = s.emit || 'expr';
  const slot = s.slot || (emit === 'statement' ? 'ch.statement' : clause ? 'ch.bool' : 'ch.expr');
  const kind = s.kind || (clause && slot === 'ch.bool' ? Object.keys(clause)[0] : what);
  const h = ctx.holes.add({
    kind,
    slot,
    assist: s.assist || 'model',
    source: s.source !== undefined ? s.source : clause,
    reason: detail || fr`${what} non traduit`,
    title: what,
    marker: id =>
      emit === 'null'
        ? aihSqlNull(what, id)
        : emit === 'statement'
          ? `SELECT ${aihSqlStop(what, id)}`
          : aihSqlStop(what, id)
  });
  if (emit === 'statement')
    ctx.holeStatements.push({ title: chComment(fr`${what} : à reprendre (${h.id})`), sql: h.marker, hole: h });
  return emit === 'statement' ? '' : h.marker;
}
function fieldEntry(body) {
  const k = Object.keys(body).find(x => !['boost', '_name', 'queryName'].includes(x));
  return [k, body[k]];
}
function msmCount(msm, n) {
  if (msm === undefined || msm === null) return null;
  if (typeof msm === 'number') return msm < 0 ? Math.max(n + msm, 0) : Math.min(msm, n);
  const s = String(msm).trim();
  let m = /^(-?)(\d+)%$/.exec(s);
  if (m) {
    const k = Math.floor((n * +m[2]) / 100);
    return m[1] ? n - k : k;
  }
  if (/^-?\d+$/.test(s)) {
    const k = +s;
    return k < 0 ? Math.max(n + k, 0) : Math.min(k, n);
  }
  return null;
}
function likeEscape(v) {
  return String(v).replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}
// case_insensitive : Elasticsearch ne replie que les lettres ASCII, comme lower(). Les autres doivent correspondre telles quelles.
function asciiLower(v) {
  return String(v).replace(/[A-Z]+/g, m => m.toLowerCase());
}
/*
 * regexp avec case_insensitive : Elasticsearch replie la casse des caractères cités un à un, y compris dans une
 * classe, mais pas celle des intervalles : [a-z] ne trouve pas « A », [0-9a] le trouve. (?i) est donc activé pour
 * l’expression et coupé dans chaque classe, où les lettres isolées sont écrites dans leurs deux casses.
 */
function regexFoldCase(re) {
  const unit = (s, i) => (s[i] === '\\' ? s.slice(i, i + 2) : s[i]);
  let out = '(?i)';
  let i = 0;
  while (i < re.length) {
    if (re[i] !== '[') {
      const u = unit(re, i);
      out += u;
      i += u.length;
      continue;
    }
    let j = i + 1;
    let cls = '';
    if (re[j] === '^') {
      cls += '^';
      j++;
    }
    for (let first = true; j < re.length && (first || re[j] !== ']'); first = false) {
      const a = unit(re, j);
      j += a.length;
      if (re[j] === '-' && j + 1 < re.length && re[j + 1] !== ']') {
        const b = unit(re, j + 1);
        cls += `${a}-${b}`;
        j += 1 + b.length;
        continue;
      }
      cls += /^[A-Za-z]$/.test(a) ? a.toLowerCase() + a.toUpperCase() : a;
    }
    // Classe non fermée : l’expression est invalide, elle est rendue telle quelle pour que ClickHouse la refuse aussi
    if (j >= re.length) return `(?i)${re}`;
    out += `(?-i:[${cls}])`;
    i = j + 1;
  }
  return out;
}
/*
 * Expression rationnelle de Lucene → RE2. Lucene ne connaît ni ancres ni groupes (?…) : ^, $ et un « ? » sans rien devant
 * sont des caractères ordinaires. Il a ses propres opérateurs : @ (n’importe quelle chaîne), # (aucune), "texte" (tel
 * quel). Rend { re, left } ; left : opérateurs sans équivalent (~, &, <n-m>), laissés tels quels.
 */
function luceneRegex(v, flags) {
  const on = f => /(^|\|)ALL($|\|)/.test(flags) || flags.split('|').includes(f);
  let out = '';
  let left = false;
  // Rien à répéter : au début, après ( ou |
  let bare = true;
  for (let i = 0; i < v.length; i++) {
    const c = v[i];
    if (c === '\\' && i + 1 < v.length) {
      const e = v[++i];
      out += /[dDsSwW]/.test(e) || !/[A-Za-z0-9]/.test(e) ? `\\${e}` : e;
    } else if (c === '[') {
      let j = i + 1;
      if (v[j] === '^') j++;
      for (let first = true; j < v.length && (first || v[j] !== ']'); first = false) j += v[j] === '\\' ? 2 : 1;
      out += `[${v.slice(i + 1, j).replace(/\\.|\[/g, m => (m === '[' ? '\\[' : m))}${v[j] ?? ''}`;
      i = j;
    } else if (c === '(' || c === '|') {
      out += c;
      bare = true;
      continue;
    } else if (/[?*+{]/.test(c)) out += bare ? `\\${c}` : c;
    else if (c === '^' || c === '$') out += `\\${c}`;
    else if (c === '@' && on('ANYSTRING')) out += '(?:.*)';
    else if (c === '#' && on('EMPTY')) out += '[^\\x00-\\x{10FFFF}]';
    else if (c === '"' && v.indexOf('"', i + 1) > 0) {
      const end = v.indexOf('"', i + 1);
      out += `(?:${escRe(v.slice(i + 1, end))})`;
      i = end;
    } else {
      left =
        left ||
        (c === '~' && on('COMPLEMENT')) ||
        (c === '&' && on('INTERSECTION')) ||
        (on('INTERVAL') && /^<\d+-\d+>/.test(v.slice(i)));
      out += c;
    }
    bare = false;
  }
  return { re: out, left };
}
export function globToRe(g) {
  return '^' + String(g).split('*').map(escRe).join('.*') + '$';
}
/*
 * Champs d’une recherche qui n’en nomme pas (index.query.default_field: *). Avec un schéma : toutes ses colonnes de texte,
 * et ses nombres quand la valeur en est un. Sans schéma, ou s’il a trop de colonnes : les champs texte déclarés.
 */
const SEARCHED_MAX = 60;
function textFieldsOr(ctx, pattern, value) {
  const tf = ctx.cfg.clickhouse.text_fields || [];
  if (!ctx.schema) return tf.length ? tf : ['message'];
  const prefix = `${ctx.table}.`;
  const like = pattern && pattern !== '*' ? new RegExp(globToRe(pattern)) : null;
  const number = value !== undefined && /^-?\d+(\.\d+)?$/.test(String(value));
  const names = Object.keys(ctx.cfg.clickhouse.columns)
    .map(c => (c.startsWith(prefix) ? c.slice(prefix.length) : c))
    .filter(c => {
      const t = columnType(ctx.cfg, ctx.table, c);
      return (
        t && (!like || like.test(c)) && (t.kind === 'string' || (number && (t.kind === 'int' || t.kind === 'float')))
      );
    });
  if (names.length <= SEARCHED_MAX) return names.length ? names : ['message'];
  const known = tf.filter(f => names.includes(f) && (!like || like.test(f)));
  ctx.stats.approx++;
  ctx.notes.add(
    'warn',
    fr`Recherche sur tous les champs`,
    fr`La recherche ne nomme pas de champ. Elasticsearch regarde les ${names.length} colonnes de texte de la table ; le SQL se limite aux champs texte déclarés (${known.join(', ') || 'message'}). Nommez le champ dans la requête pour un résultat exact.`
  );
  return known.length ? known : ['message'];
}

/* ---------- Clauses de requête ---------- */
function splitTopAnd(s) {
  if (isWrapped(s) || /\bBETWEEN\b/.test(s) || topHas(s, /^ OR /)) return [s];
  const out = [];
  let last = 0;
  scanTop(s, i => {
    if (s.startsWith(' AND ', i)) {
      out.push(s.slice(last, i));
      last = i + 5;
    }
  });
  out.push(s.slice(last));
  return out.map(x => x.trim()).filter(Boolean);
}
/*
 * Le prédicat peut-il valoir NULL ? Oui s’il lit une colonne Nullable (d’après clickhouse.columns) ailleurs
 * que dans un test de nullité. Dans WHERE, NULL vaut faux, ce qui convient à un filtre positif. Mais
 * NOT NULL reste NULL : la ligne est écartée, alors qu’Elasticsearch garde un document qui n’a pas le champ.
 */
export function mayBeNull(ctx, s) {
  // toIPv6OrNull vaut NULL pour un texte qui n’est pas une adresse, même dans une colonne qui n’est pas Nullable
  if (/\btoIPv6OrNull\(/.test(s)) return true;
  if (!ctx.nullableCols.size) return false;
  const bare = String(s).replace(/'(?:[^'\\]|\\.)*'/g, "''");
  for (const col of ctx.nullableCols) {
    const c = escRe(col);
    const uses = bare.match(new RegExp(`(?<![A-Za-z0-9_.\`])${c}(?![A-Za-z0-9_.\`(])`, 'g')) || [];
    const guarded =
      bare.match(
        new RegExp(`\\b(?:isNull|isNotNull)\\(${c}\\)|\\bifNull\\(${c},|(?<![A-Za-z0-9_.\`])${c} IS (?:NOT )?NULL`, 'g')
      ) || [];
    if (uses.length > guarded.length) return true;
  }
  return false;
}
const OPPOSITE = { isNull: 'isNotNull', isNotNull: 'isNull', empty: 'notEmpty', notEmpty: 'empty' };
/* Négation d’un prédicat, fidèle à must_not : un document qui n’a pas le champ ne correspond pas à la clause, donc il est gardé */
function negate(ctx, s) {
  return negateWith(s, mayBeNull(ctx, s));
}
function negateWith(s, nullable) {
  if (!topHas(s, /^ (AND|OR) /) && !/^NOT /.test(s)) {
    const test = /^(isNull|isNotNull|empty|notEmpty)\((.*)\)$/.exec(s);
    if (test && isWrapped(`(${test[2]})`)) return `${OPPOSITE[test[1]]}(${test[2]})`;
    let eq = -1,
      cnt = 0,
      inn = -1;
    scanTop(s, i => {
      if (s.startsWith(' = ', i)) {
        eq = i;
        cnt++;
      }
      if (s.startsWith(' IN (', i)) inn = i;
    });
    if (cnt === 1 && inn < 0) {
      const lhs = s.slice(0, eq);
      const neg = `${lhs} != ${s.slice(eq + 3)}`;
      return nullable ? `(${neg} OR ${lhs} IS NULL)` : neg;
    }
    if (inn > 0 && cnt === 0) {
      const lhs = s.slice(0, inn);
      const neg = `${lhs} NOT IN (${s.slice(inn + 5)}`;
      return nullable ? `(${neg} OR ${lhs} IS NULL)` : neg;
    }
    let ne = -1,
      neCount = 0;
    scanTop(s, i => {
      if (s.startsWith(' != ', i)) {
        ne = i;
        neCount++;
      }
    });
    if (!nullable && cnt === 0 && inn < 0 && neCount === 1) return `${s.slice(0, ne)} = ${s.slice(ne + 4)}`;
    // Comparaison seule : a >= b devient a < b, plus lisible que NOT (a >= b)
    const FLIP = { ' >= ': ' < ', ' <= ': ' > ', ' > ': ' <= ', ' < ': ' >= ' };
    let at = -1,
      found = null,
      comparisons = 0;
    scanTop(s, i => {
      const op = Object.keys(FLIP).find(o => s.startsWith(o, i));
      if (op) {
        at = i;
        found = op;
        comparisons++;
      }
    });
    if (comparisons === 1 && cnt === 0 && inn < 0 && neCount === 0) {
      const lhs = s.slice(0, at);
      const neg = `${lhs}${FLIP[found]}${s.slice(at + found.length)}`;
      return nullable ? `(${neg} OR ${lhs} IS NULL)` : neg;
    }
  }
  if (nullable) return `NOT ifNull(${isWrapped(s) ? s.slice(1, -1) : s}, 0)`;
  // Un appel de fonction seul n’a pas besoin de parenthèses : NOT startsWith(host, 'db')
  const call = /^[A-Za-z_]\w*\(/.test(s) && isWrapped(s.slice(s.indexOf('(')));
  return `NOT ${isWrapped(s) || call ? s : '(' + s + ')'}`;
}
// Condition comptée dans une somme (minimum_should_match) : NULL ferait de toute la somme un NULL
const countable = (ctx, c) => (mayBeNull(ctx, c) ? `ifNull(${c}, 0)` : `(${c})`);
/* ---------- Filtre sur un champ runtime ---------- */
/*
 * Un champ runtime de classification émet une constante par branche :
 *     if (latence < 100) emit('rapide'); else if (latence < 1000) emit('normal'); else emit('lent');
 * Filtrer sur sa valeur (classe = 'lent') oblige ClickHouse à le calculer pour chaque ligne. Le filtre est
 * donc remonté aux colonnes sources (latence >= 1000) : même résultat, mais la clé de tri et les index
 * redeviennent utilisables. Renvoie undefined quand le script ne s’y prête pas (le filtre porte alors sur
 * l’alias), et null quand toutes les valeurs émises sont recherchées (il n’y a alors rien à filtrer).
 */
function runtimeFilter(ctx, field, values) {
  const rt = ctx.runtime[String(field).replace(/\.keyword$/, '')];
  if (!rt || rt.busy || !rt.tree) return undefined;
  const wanted = new Set(values.map(String));
  const constant = v =>
    v.lit !== undefined ? v.lit : v.ty === 'num' && /^-?\d+(\.\d+)?$/.test(v.sql) ? Number(v.sql) : undefined;
  // Expressions booléennes : true, false, une condition SQL, { and: [...] } ou { or: [...] }
  const both = (op, a, b) => ({ [op]: [a, b].flatMap(x => (isObj(x) && x[op] ? x[op] : [x])) });
  const and = (a, b) => (a === false || b === false ? false : a === true ? b : b === true ? a : both('and', a, b));
  const or = (a, b) => (a === true || b === true ? true : a === false ? b : b === false ? a : both('or', a, b));
  let leaves = 0;
  let invertible = true;
  // Condition sous laquelle la branche émet une valeur recherchée. Les simplifications suivent l’arbre :
  // « c OU (NON c ET suite) » se réduit à « c OU suite », comme le fait un lecteur du script.
  const match = (function walk(node) {
    if (node.k === 'none') return false; // branche qui n’émet rien : aucune valeur ne lui correspond
    if (node.k === 'val') {
      const value = constant(node.v);
      if (value === undefined) invertible = false;
      leaves++;
      return wanted.has(String(value));
    }
    const then = walk(node.t);
    const otherwise = walk(node.e);
    if (then === true && otherwise === true) return true;
    if (then === true) return or(node.c, otherwise);
    if (otherwise === true) return or(negate(ctx, node.c), then);
    return or(and(node.c, then), and(negate(ctx, node.c), otherwise));
  })(rt.tree);
  if (!invertible || leaves < 2) return undefined;
  if (match === false) return 'false';
  if (match === true) return null; // toutes les branches émettent une valeur recherchée : rien à filtrer
  // Rendu en SQL ; null signifie « toujours vrai »
  const conds = e => (isObj(e) && e.and ? tightenBounds(e.and.map(sqlOf).filter(x => x !== null)) : [sqlOf(e)]);
  function sqlOf(e) {
    if (typeof e === 'string') return e;
    if (e.and) return andJoin(conds(e));
    const lists = e.or.map(conds);
    if (lists.some(l => !l.length || l.includes(null))) return null;
    const branches = mergeIntervals(lists);
    return branches === null
      ? null
      : branches.length === 1
        ? andJoin(branches[0])
        : orJoin(branches.map(b => andJoin(b)));
  }
  const sql = sqlOf(match);
  if (sql === null) return null;
  if (sql.length > 400) return undefined;
  ctx.notes.add(
    'opt',
    fr`Filtre sur « ${rt.name} » remonté aux colonnes`,
    fr`Le champ runtime « ${rt.name} » classe les lignes selon des conditions simples. Le filtre sur sa valeur est réécrit avec ces conditions : ClickHouse n’a plus à calculer le champ pour chaque ligne, et peut s’appuyer sur la clé de tri et les index des colonnes sources.`
  );
  return sql;
}
const BOUND = /^(.+) (>=|>|<=|<) (-?\d+(?:\.\d+)?)$/;
// Parmi les comparaisons d’une même expression à des nombres, garde la borne basse et la borne haute les plus strictes
// (la même avec « OU la colonne est NULL » reste à part : elle garde les lignes sans valeur)
const BOUND_OR_NULL = /^\((.+) (>=|>|<=|<) (-?\d+(?:\.\d+)?) OR \1 IS NULL\)$/;
function tightenBounds(list) {
  // « x n’est pas NULL » dans la même conjonction : « … OU x est NULL » n’y ajoute rien
  const present = new Set(list.map(c => (/^isNotNull\((.+)\)$/.exec(c) || [])[1]).filter(Boolean));
  const conds = list.map(c => {
    const m = BOUND_OR_NULL.exec(c);
    return m && present.has(m[1]) ? `${m[1]} ${m[2]} ${m[3]}` : c;
  });
  const out = [];
  const bounds = new Map();
  for (const c of conds) {
    const orNull = BOUND_OR_NULL.exec(c);
    const m = orNull || (topHas(c, /^ (AND|OR) /) ? null : BOUND.exec(c));
    if (!m) {
      out.push(c);
      continue;
    }
    const lhs = orNull ? `${m[1]}?` : m[1];
    const lower = m[2][0] === '>';
    const strict = m[2].length === 1;
    const n = Number(m[3]);
    if (!bounds.has(lhs)) {
      bounds.set(lhs, { lo: null, hi: null });
      out.push({ lhs });
    }
    const side = lower ? 'lo' : 'hi';
    const cur = bounds.get(lhs)[side];
    const tighter = !cur || (lower ? n > cur.n : n < cur.n) || (n === cur.n && strict);
    if (tighter) bounds.get(lhs)[side] = { n, strict, sql: c };
  }
  return out.flatMap(x =>
    typeof x === 'string' ? [x] : [bounds.get(x.lhs).lo, bounds.get(x.lhs).hi].filter(Boolean).map(b => b.sql)
  );
}
// Réunit les branches qui sont des intervalles contigus d’une même expression : [100, 1000[ et [1000, +∞[ donnent [100, +∞[.
// Renvoie null si la réunion couvre toutes les valeurs : il n’y a alors rien à écrire de sûr.
function mergeIntervals(branches) {
  const interval = conds => {
    const ms = conds.map(c => BOUND.exec(c));
    if (!conds.length || conds.length > 2 || ms.some(m => !m) || new Set(ms.map(m => m[1])).size !== 1) return null;
    const iv = { lhs: ms[0][1], lo: null, hi: null };
    for (const m of ms) {
      const side = m[2][0] === '>' ? 'lo' : 'hi';
      if (iv[side]) return null;
      iv[side] = { n: Number(m[3]), strict: m[2].length === 1 };
    }
    return iv;
  };
  const items = branches.map(conds => ({ conds, iv: interval(conds) }));
  for (let changed = true; changed; ) {
    changed = false;
    search: for (let i = 0; i < items.length; i++) {
      for (let j = 0; j < items.length; j++) {
        const a = items[i].iv;
        const b = items[j].iv;
        // a finit là où b commence, et une seule des deux bornes inclut ce point
        if (
          i === j ||
          !a ||
          !b ||
          a.lhs !== b.lhs ||
          !a.hi ||
          !b.lo ||
          a.hi.n !== b.lo.n ||
          a.hi.strict === b.lo.strict
        )
          continue;
        items[i] = { iv: { lhs: a.lhs, lo: a.lo, hi: b.hi } };
        items.splice(j, 1);
        changed = true;
        break search;
      }
    }
  }
  const render = iv =>
    [
      iv.lo && `${iv.lhs} ${iv.lo.strict ? '>' : '>='} ${iv.lo.n}`,
      iv.hi && `${iv.lhs} ${iv.hi.strict ? '<' : '<='} ${iv.hi.n}`
    ].filter(Boolean);
  const out = items.map(x => (x.iv ? render(x.iv) : x.conds));
  return out.some(conds => !conds.length) ? null : out;
}

/* ---------- Listes de valeurs ---------- */
/*
 * Une liste noire ou blanche arrive de trois façons : un terms, une suite de should sur le même champ
 * (ce qu’écrit le filtre « est l’un de » de Kibana), ou des OR dans une query_string.
 * Elles sont réunies en un seul IN. Au-delà de clickhouse.lists.threshold valeurs, la liste quitte le SQL
 * pour une table : la requête la désigne par un nom tiré de l’empreinte de son contenu, si bien qu’une même
 * liste présente dans cent requêtes n’existe qu’une fois, et que le SQL reste lisible.
 */
const SQL_LITERAL = /^(?:'(?:[^'\\]|\\.)*'|-?\d+(?:\.\d+)?|true|false)$/;
// Découpe « 'a', 'b,c', 3 » en littéraux SQL ; null si un élément n’en est pas un
function literalList(text) {
  const out = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      cur += c;
      if (c === '\\') cur += text[++i] || '';
      else if (c === "'") quoted = false;
    } else if (c === "'") {
      quoted = true;
      cur += c;
    } else if (c === ',') {
      out.push(cur.trim());
      cur = '';
    } else cur += c;
  }
  out.push(cur.trim());
  return out.every(x => SQL_LITERAL.test(x)) ? out : null;
}
// « col = 'a' » ou « col IN ('a', 'b') » : renvoie { lhs, values } ; null pour toute autre forme
function equalityOf(s) {
  if (typeof s !== 'string' || topHas(s, /^ (AND|OR) /) || /^NOT /.test(s)) return null;
  let eq = -1,
    eqs = 0,
    inn = -1;
  scanTop(s, i => {
    if (s.startsWith(' = ', i)) {
      eq = i;
      eqs++;
    }
    if (s.startsWith(' IN (', i)) inn = i;
  });
  if (eqs === 1 && inn < 0) {
    const rhs = s.slice(eq + 3);
    return SQL_LITERAL.test(rhs) ? { lhs: s.slice(0, eq), values: [rhs] } : null;
  }
  if (eqs === 0 && inn > 0 && s.endsWith(')')) {
    const values = literalList(s.slice(inn + 5, -1));
    return values ? { lhs: s.slice(0, inn), values } : null;
  }
  return null;
}
// Empreinte d’une liste, indépendante de l’ordre des valeurs (deux FNV-1a de 32 bits, 12 chiffres hexadécimaux)
function listFingerprint(values) {
  const text = [...values].sort().join('\n');
  let a = 0x811c9dc5,
    b = 0x9747b28c;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995) ^ (b >>> 15);
  }
  return ((a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0')).slice(0, 12);
}
// « lhs IN (…) » : valeurs en clair, ou liste nommée au-delà du seuil. « values » sont des littéraux SQL.
function inList(ctx, lhs, values) {
  const unique = [...new Set(values)];
  if (unique.length === 1) return `${lhs} = ${unique[0]}`;
  const lists = ctx.cfg.clickhouse.lists || {};
  const threshold = Number(lists.threshold) || 0;
  const strings = unique.every(v => v[0] === "'");
  const integers = unique.every(v => /^-?\d+$/.test(v));
  // Une valeur remplie à l’exécution (modèle {{…}}) ne se range pas dans une table d’avance
  const template = unique.some(v => v.includes('\uE000'));
  if (!threshold || unique.length <= threshold || template || !(strings || integers))
    return `${lhs} IN (${unique.join(', ')})`;
  const fingerprint = listFingerprint(unique);
  const name = (isObj(lists.names) && lists.names[fingerprint]) || `l_${fingerprint}`;
  const table = lists.table || `${ctx.cfg.clickhouse.database || 'default'}.passerelle_lists`;
  if (!ctx.lists.has(name)) ctx.lists.set(name, { name, fingerprint, table, integers, values: unique });
  return `${lhs} IN (SELECT ${integers ? 'toInt64(value)' : 'value'} FROM ${table} WHERE name = ${chStr(name)})`;
}
// OU entre des conditions, en réunissant dans un même IN celles qui comparent une même colonne à des constantes
function anyOf(ctx, list) {
  if (!list.length || list.some(x => x === null || x === '1' || x === 'true')) return orJoin(list);
  const out = [];
  const groups = new Map();
  for (const s of list) {
    const e = equalityOf(s);
    if (!e) {
      out.push(s);
      continue;
    }
    if (!groups.has(e.lhs)) {
      groups.set(e.lhs, { lhs: e.lhs, values: [] });
      out.push(groups.get(e.lhs));
    }
    groups.get(e.lhs).values.push(...e.values);
  }
  return orJoin(out.map(x => (typeof x === 'string' ? x : inList(ctx, x.lhs, x.values))));
}
/*
 * Liste de motifs « *texte* » sur un même champ non analysé : une seule recherche multiple
 * (multiSearchAny) au lieu d’une suite de LIKE. Renvoie null si les clauses ne s’y prêtent pas.
 */
function containsAnyOf(ctx, clauses) {
  if (clauses.length < 2) return null;
  let field = null;
  let insensitive = null;
  const needles = [];
  for (const c of clauses) {
    if (!isObj(c) || Object.keys(c)[0] !== 'wildcard') return null;
    const [f, raw] = fieldEntry(c.wildcard);
    const pattern = String(isObj(raw) ? (raw.value !== undefined ? raw.value : raw.wildcard) : raw);
    const ci = isObj(raw) && !!raw.case_insensitive;
    const m = /^\*([^*?\\]+)\*$/.exec(pattern);
    if (!m || (field !== null && (f !== field || ci !== insensitive)) || isTextField(ctx, f) || isArrayField(ctx, f))
      return null;
    field = f;
    insensitive = ci;
    needles.push(m[1]);
  }
  ctx.stats.ok += clauses.length;
  H(ctx, 'filters', fr`${field} contient l’un de ${needles.length} motifs`);
  ctx.notes.add(
    'opt',
    fr`Liste de motifs → multiSearchAny`,
    fr`Les motifs *texte* sur un même champ sont cherchés en une passe par multiSearchAny, plutôt que par une suite de LIKE.`
  );
  return `multiSearchAny${insensitive ? 'CaseInsensitive' : ''}(${mapField(ctx, field)}, [${[...new Set(needles)].map(chStr).join(', ')}])`;
}
function conjunctsOf(ctx, q) {
  if (isObj(q) && Object.keys(q)[0] === 'bool') return boolParts(ctx, q.bool).flatMap(splitTopAnd);
  const s = tq(ctx, q);
  return s === null ? [] : splitTopAnd(s);
}
function boolParts(ctx, b) {
  const arr = v => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
  const must = arr(b.must),
    filter = arr(b.filter),
    not = arr(b.must_not),
    should = arr(b.should);
  const parts = [];
  for (const c of must.concat(filter)) parts.push(...conjunctsOf(ctx, c));
  if (not.length) {
    ctx.cap.push([]);
    const ns = not.map(c => tq(ctx, c));
    const caught = ctx.cap.pop();
    if (!ctx.humanOff)
      caught.forEach(x =>
        ctx.cap.length ? ctx.cap[ctx.cap.length - 1].push(fr`pas ` + x) : ctx.human.excludes.push(x)
      );
    // Chaque clause est niée séparément : (a != x) AND (b != y) se lit mieux que NOT (a = x OR b = y)
    if (ns.some(n => n === null)) parts.push('false');
    else parts.push(...[...new Set(ns)].map(n => negate(ctx, n)));
  }
  if (should.length) {
    let k = msmCount(b.minimum_should_match, should.length);
    if (k === null) k = must.length || filter.length ? 0 : 1;
    if (k === 0)
      ctx.notes.add(
        'info',
        fr`Clauses should ignorées`,
        fr`À côté de must/filter, les clauses should ne font que moduler le score de pertinence, qui n’existe pas en SQL.`
      );
    else {
      const searches = k === 1 ? containsAnyOf(ctx, should) : null;
      if (searches) {
        parts.push(searches);
        return parts;
      }
      ctx.cap.push([]);
      const cs = should.map(c => tq(ctx, c));
      const caught = ctx.cap.pop();
      if (caught.length)
        H(
          ctx,
          'filters',
          k === 1
            ? caught.length > 6
              ? fr`l’une de ${caught.length} conditions`
              : caught.join(fr` ou `)
            : fr`au moins ${k} parmi : ${caught.join(', ')}`
        );
      if (k === 1) {
        const o = anyOf(ctx, cs);
        if (o !== null) parts.push(o);
      } else if (k >= cs.length) parts.push(...cs.filter(x => x !== null));
      else parts.push(`${cs.map(c => (c === null ? '1' : countable(ctx, c))).join(' + ')} >= ${k}`);
    }
  }
  return parts;
}
function rangeClause(ctx, field, spec0) {
  const spec = Object.assign({}, spec0);
  if ('from' in spec || 'to' in spec) {
    if (spec.from !== undefined && spec.from !== null) spec[spec.include_lower === false ? 'gt' : 'gte'] = spec.from;
    if (spec.to !== undefined && spec.to !== null) spec[spec.include_upper === false ? 'lt' : 'lte'] = spec.to;
  }
  const tz = spec.time_zone;
  const fmt = spec.format || '';
  // Champ multivalué : il suffit qu’une valeur soit dans la plage
  const multi = isArrayField(ctx, field);
  const parts = [];
  let isDate = false;
  let lower = null,
    upper = null;
  const hum = [];
  const OPS = [
    ['gte', '>=', '≥'],
    ['gt', '>', '>'],
    ['lte', '<=', '≤'],
    ['lt', '<', '<']
  ];
  // Une version se compare par rang : 1.10.0 est après 1.9.0
  const ranks = isVersion(ctx, field) ? collation(ctx, field) : null;
  // Champ date : connu comme tel, ou comparé à une date. Un nombre y est alors un instant en epoch millis.
  const dateField =
    !ranks &&
    (isDateField(ctx, field) ||
      !!fmt ||
      OPS.some(([op]) => typeof spec[op] === 'string' && parseDateMath(spec[op]) !== null));
  // Attribut rangé en chaîne : converti en date ou en nombre selon les bornes, comme Elasticsearch compare selon le type du champ
  const numeric = OPS.some(
    ([op]) => typeof spec[op] === 'number' || (typeof spec[op] === 'string' && /^-?\d+(\.\d+)?$/.test(spec[op]))
  );
  const bounds = OPS.map(([op]) => spec[op]).filter(v => v !== undefined && v !== null);
  const addresses = bounds.map(v => (typeof v === 'string' ? parseIP(v) : null));
  const colType = fieldType(ctx, field);
  const ip =
    !dateField && bounds.length && addresses.every(Boolean) && (!colType || colType.kind === 'string')
      ? ipColumn(ctx, field, addresses.some(a => a.family === 6) ? 6 : 4)
      : null;
  const f = fieldAs(ctx, field, dateField ? 'date' : numeric && !ranks ? 'num' : null);
  // Tableau de bord Grafana : la période entière ($__from, $__to) devient la macro $__timeFilter du plugin ClickHouse,
  // à la milliseconde sur une colonne DateTime64
  const gt = v => (isParamMark(v) && ctx.opts && ctx.opts.grafana ? grafanaTime(paramSource(ctx, v)) : null);
  if (
    !multi &&
    gt(spec.gte) === '$__fromTime_ms' &&
    gt(spec.lte) === '$__toTime_ms' &&
    spec.gt === undefined &&
    spec.lt === undefined
  ) {
    consumeParam(ctx, spec.gte);
    consumeParam(ctx, spec.lte);
    const col = fieldColumn(ctx, field);
    const cols = ctx.cfg.clickhouse.columns || {};
    const raw = String(cols[`${ctx.table}.${col}`] || cols[col] || '');
    const macro = /^(Nullable\()?DateTime64/.test(raw) ? '$__timeFilter_ms' : '$__timeFilter';
    const parts2 = [`${macro}(${f})`];
    const timeKey = ctx.cfg.clickhouse.time_key;
    if (timeKey && col === ctx.cfg.clickhouse.time_field) parts2.push(`$__timeFilter(${chIdent(timeKey)})`);
    ctx.dateFields.add(f);
    H(ctx, 'period', fr`la période du tableau de bord`);
    ctx.stats.ok++;
    return andJoin(parts2);
  }
  for (const [op, sym, hs] of OPS) {
    const v = spec[op];
    if (v === undefined || v === null) continue;
    let sql,
      s = sym,
      date = false;
    const dm = dateField && (!fmt || /date_optional_time|year/.test(fmt)) ? dateIn(v) : parseDateMath(v);
    const pattern = customDateFormat(fmt);
    if (pattern && typeof v === 'string') {
      // Format personnalisé (dd/MM/yyyy) : ClickHouse lit la date avec le même motif. Sans heure dans le motif,
      // gt et lte vont jusqu’à la fin du jour, comme Elasticsearch.
      if (/\|\||^now/.test(v)) throw new Error(fr`calcul de date avec le format ${fmt} : à traduire à la main (${v})`);
      const zone = zoneOf(ctx.cfg, tz);
      sql = `parseDateTime64InJodaSyntax(${chStr(v)}, ${chStr(pattern)}${zone ? `, ${chStr(zone)}` : ''})`;
      const plain = pattern.replace(/'[^']*'/g, '');
      if ((op === 'gt' || op === 'lte') && !/[Hhkms]/.test(plain)) {
        if (!/d/.test(plain))
          throw new Error(
            fr`borne ${op} avec le format ${fmt} : l’arrondi au mois ou à l’année est à traduire à la main`
          );
        sql += ' + INTERVAL 1 DAY';
        s = op === 'gt' ? '>=' : '<';
      } else if ((op === 'gt' || op === 'lte') && !/S/.test(plain)) {
        sql += ` + INTERVAL 1 ${/s/.test(plain) ? 'SECOND' : /m/.test(plain) ? 'MINUTE' : 'HOUR'}`;
        s = op === 'gt' ? '>=' : '<';
      }
      date = true;
    } else if (dm) {
      // Bornes « gt » et « lte » : Elasticsearch arrondit vers le haut, jusqu’à la fin de l’unité arrondie (now/d)
      // ou de ce que la date ne précise pas (2026-03-10, 10:00). Avec « || », le calcul part de la date telle quelle.
      const upper2 = op === 'gt' || op === 'lte';
      const gap = upper2 && dm.abs && !dm.steps.length && !/\|\|/.test(v) ? dateGap(dm.abs) : null;
      sql = dateMathSQL(ctx, dm, tz, upper2 && !!dm.round, dateScale(ctx, field));
      if (gap) sql += ` + INTERVAL 1 ${gap}`;
      if (upper2 && (dm.round || gap)) s = op === 'gt' ? '>=' : '<';
      date = true;
      if (op[0] === 'g') lower = { op, dm };
      else upper = { op, dm };
    } else if (dateField && isParamMark(v) && ctx.opts && ctx.opts.grafana && grafanaTime(paramSource(ctx, v))) {
      // Tableau de bord Grafana : début ou fin de la période, macro du plugin ClickHouse
      consumeParam(ctx, v);
      sql = grafanaTime(paramSource(ctx, v));
      date = true;
    } else if (dateField && isParamMark(v)) {
      // Modèle (Watcher, Grafana) : la valeur arrive à l’exécution, lue selon le format de la requête. Elasticsearch
      // essaie les formats dans l’ordre (strict_date_optional_time||epoch_millis) : le premier décide.
      const zone = zoneOf(ctx.cfg, tz);
      const first = String(fmt).split('||')[0];
      sql = /epoch_millis/.test(first)
        ? `fromUnixTimestamp64Milli(toInt64(${chStr(v)}))`
        : /epoch_second/.test(first)
          ? `toDateTime(toInt64(${chStr(v)}))`
          : `parseDateTime64BestEffort(${chStr(v)}, 3${zone ? `, ${chStr(zone)}` : ''})`;
      date = true;
    } else if (dateField && isEpoch(v)) {
      sql =
        /epoch_second/.test(fmt) && !/epoch_millis/.test(fmt)
          ? `toDateTime(${chNum(v, fr`date en epoch secondes`)})`
          : epochMillisSQL(v);
      date = true;
    } else if (typeof v === 'string' && /^now|\|\|/.test(v.trim())) {
      // Elasticsearch refuse aussi une expression de date qu’il ne sait pas lire
      throw new Error(fr`expression de date non reconnue pour ${field} : ${v}`);
    } else
      sql = ip
        ? ip.literal(v)
        : ranks
          ? ranks.value(v)
          : ctx.runtime[String(field)] || colType?.presence
            ? chVal(v)
            : valueFor(ctx, field, v);
    if (date) isDate = true;
    const lhs = multi ? 'x' : f;
    parts.push(`${ip ? ip.read(lhs) : ranks ? ranks.rank(lhs) : lhs} ${s} ${sql}`);
    // time_key : colonne DateTime égale à toDateTime(time_field), placée dans la clé primaire (TimestampTime des anciens
    // schémas OpenTelemetry). La borne s’y reporte, arrondie à la seconde, pour que ClickHouse écarte les blocs hors période.
    const timeKey = ctx.cfg.clickhouse.time_key;
    if (date && timeKey && !multi && fieldColumn(ctx, field) === ctx.cfg.clickhouse.time_field)
      parts.push(`${chIdent(timeKey)} ${s[0] === '>' ? '>=' : '<='} toDateTime(${sql})`);
    hum.push(`${hs} ${date ? humanDate(v, op) : v}`);
  }
  if (isDate) {
    ctx.dateFields.add(f);
    // Une borne haute que rien n’a su lire (paramètre, epoch) : la phrase cite les deux bornes
    const plain = lower && (upper || bounds.length === 1) && humanPeriod(lower, upper);
    if (plain) H(ctx, 'period', plain);
    else H(ctx, 'period', `${field} ${hum.join(fr` et `)}`);
  } else H(ctx, 'filters', `${field} ${hum.join(fr` et `)}`);
  ctx.stats.ok++;
  if (multi) return `arrayExists(x -> ${parts.join(' AND ')}, ${f})`;
  if (parts.length === 2 && spec.gte !== undefined && spec.lte !== undefined && !isDate && !ip)
    return `${f} BETWEEN ${parts[0].slice(f.length + 4)} AND ${parts[1].slice(f.length + 4)}`;
  return andJoin(parts);
}
// Motif de date personnalisé (dd/MM/yyyy), par opposition aux formats nommés d’Elasticsearch
// (strict_date_optional_time, epoch_millis…) ; null s’il n’y en a pas
function customDateFormat(fmt) {
  if (!fmt) return null;
  const parts = String(fmt).split('||');
  const custom = parts.filter(p => !/^[a-z_]+$/.test(p) || /yy|dd|HH|mm|ss/.test(p));
  if (!custom.length) return null;
  if (parts.length > 1) throw new Error(fr`plusieurs formats de date (${fmt}) : à traduire à la main`);
  return custom[0];
}
/* ---------- Recherche plein texte ---------- */
/*
 * Un champ text d’Elasticsearch est découpé en mots par l’analyseur standard (règles Unicode UAX#29), puis mis
 * en minuscules. Ses mots ne sont pas ceux de hasToken() : pour lui, « user_id », « 10.0.0.1 », « 3.14s »,
 * « example.com » et « don't » sont chacun UN mot, alors que ClickHouse coupe sur tout caractère ASCII non
 * alphanumérique. Chercher « 10.0.0.1 » comme 10 OU 0 OU 1 ramène presque tout.
 *
 * esTokens() reproduit le découpage d’Elasticsearch sur le texte cherché. Chaque mot est ensuite cherché :
 *   - par hasToken() sur ses fragments, dans la colonne mise en minuscules : un index text construit sur
 *     lowerUTF8(colonne) sait l’exploiter ;
 *   - et, si le mot contient un séparateur ou si clickhouse.text_match vaut « strict », par une expression
 *     régulière qui vérifie que le mot apparaît bien entier.
 * En mode « tokens » (par défaut), un mot simple n’est cherché que par hasToken : « user » trouve aussi
 * « user_id », ce qu’Elasticsearch ne fait pas. Le mode « strict » ajoute la vérification à chaque mot.
 */
export function esTokens(text, keepCase) {
  const chars = [...(keepCase ? String(text) : String(text).toLowerCase())];
  const letter = c => /\p{L}/u.test(c);
  const digit = c => /\p{N}/u.test(c);
  const out = [];
  let cur = '';
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    if (letter(c) || digit(c) || c === '_') {
      cur += c;
      continue;
    }
    // Un point ou une apostrophe entre deux lettres, un point ou une virgule entre deux chiffres, ne coupent pas le mot
    const prev = cur ? chars[i - 1] : '';
    const next = chars[i + 1] || '';
    if (cur && ((/[.'’]/.test(c) && letter(prev) && letter(next)) || (/[.,']/.test(c) && digit(prev) && digit(next)))) {
      cur += c;
      continue;
    }
    if (cur) out.push(cur);
    cur = '';
  }
  if (cur) out.push(cur);
  return out.filter(t => /[\p{L}\p{N}]/u.test(t));
}
// Fragments d’un mot au sens de hasToken() : suites de caractères alphanumériques ASCII ou non ASCII
const hasTokenParts = token => token.split(/[\x00-\x2f\x3a-\x40\x5b-\x60\x7b-\x7f]+/).filter(Boolean);
const strictText = ctx => ctx.cfg.clickhouse.text_match === 'strict';
/*
 * Expression régulière (RE2) qui trouve une suite de mots entiers, séparés par autre chose que des lettres et
 * des chiffres. « strict » applique les règles de jonction d’Elasticsearch aux deux bouts et entre les mots :
 * « user » n’est pas trouvé dans « user_id » ni dans « user.name », « 3.14 » ne l’est pas dans « 3.14s ».
 * prefix : le dernier mot peut se prolonger (match_phrase_prefix).
 */
function wordsRegex(tokens, strict, prefix, slop) {
  const W = '\\p{L}\\p{N}_';
  const first = tokens[0];
  const last = tokens[tokens.length - 1];
  const digitFirst = /^\p{N}/u.test(first);
  const digitLast = /\p{N}$/u.test(last);
  let left = `(?:^|[^${W}])`;
  let right = `(?:$|[^${W}])`;
  let sep = '[^\\p{L}\\p{N}]+';
  if (strict) {
    left = digitFirst ? `(?:^|[^${W}.,']|(?:^|[^\\p{N}])[.,'])` : `(?:^|[^${W}.'’]|(?:^|[^\\p{L}_])[.'’])`;
    right = digitLast ? `(?:$|[^${W}.,']|[.,'](?:$|[^\\p{N}]))` : `(?:$|[^${W}.'’]|[.'’](?:$|[^\\p{L}_]))`;
    sep = `(?:[^${W}.,'’]|[.,'’](?:$|[^${W}]))[^${W}]*`;
  }
  // slop : jusqu’à slop mots entre deux mots cherchés, dans l’ordre
  const join = slop ? `${sep}(?:[${W}]+${sep}){0,${slop}}` : sep;
  return `(?i)${left}${tokens.map(escRe).join(join)}${prefix ? '' : right}`;
}
// Le document contient ce mot (au sens d’Elasticsearch)
function wordCond(ctx, f, token) {
  if (ctx.arrayCols.has(f)) return inValues(ctx, f, x => wordCond(ctx, x, token));
  const parts = hasTokenParts(token);
  const pre = [...new Set(parts)].map(p => hasTok(f, p));
  if (strictText(ctx)) return andJoin(pre.concat([`match(${f}, ${chStr(wordsRegex([token], true, false))})`]));
  // Mot simple : hasToken suffit. Mot à séparateurs : ses fragments doivent en plus se suivre.
  return parts.length === 1 && parts[0] === token
    ? pre[0]
    : andJoin(pre.concat([`positionCaseInsensitiveUTF8(${f}, ${chStr(token)}) > 0`]));
}
// Le document contient ces mots à la suite ; prefix : le dernier n’est qu’un début de mot
function phraseCond(ctx, f, tokens, prefix, slop) {
  if (ctx.arrayCols.has(f)) return inValues(ctx, f, x => phraseCond(ctx, x, tokens, prefix, slop));
  if (tokens.length === 1 && !prefix) return wordCond(ctx, f, tokens[0]);
  const complete = prefix ? tokens.slice(0, -1) : tokens;
  const pre = [...new Set(complete.flatMap(hasTokenParts))].map(p => hasTok(f, p));
  return andJoin(pre.concat([`match(${f}, ${chStr(wordsRegex(tokens, strictText(ctx), prefix, slop))})`]));
}
function matchClause(ctx, field, o, type) {
  const q = o.query;
  if (field === '*' || field === '_all') return orJoin(textFieldsOr(ctx).map(tf => matchClause(ctx, tf, o, type)));
  const f = mapField(ctx, field);
  if (!isTextField(ctx, field)) {
    ctx.stats.ok++;
    if (/prefix/.test(type)) {
      H(ctx, 'filters', fr`${field} commence par « ${q} »`);
      return onValues(ctx, field, x => `startsWith(${x}, ${chStr(q)})`);
    }
    H(ctx, 'filters', `${field} = ${q}`);
    const net = cidrOf(ctx, field, q);
    if (net) return cidrClause(ctx, field, net);
    const span = dateSpan(ctx, field, q);
    if (span) return span;
    return equals(ctx, field, f, q);
  }
  textIndexNote(ctx, f);
  const words = esTokens(q);
  // Aucun mot après analyse : aucun document, sauf zero_terms_query: all
  if (!words.length) {
    ctx.stats.ok++;
    return o.zero_terms_query === 'all' ? null : 'false';
  }
  if (!strictText(ctx))
    ctx.notes.add(
      'info',
      fr`Recherche plein texte par tokens`,
      fr`Chaque mot est cherché par hasToken() dans la colonne mise en minuscules, ce qu’un index text sait exploiter. Un mot simple trouve aussi ses occurrences collées à un autre par « _ », « . » ou une apostrophe (user dans user_id), ce qu’Elasticsearch ne fait pas. Pour une équivalence stricte, clickhouse.text_match: strict ajoute à chaque mot une vérification par expression régulière.`
    );
  if (type === 'match') {
    const unique = [...new Set(words)];
    const fuzzy = o.fuzziness !== undefined && String(o.fuzziness) !== '0';
    if (!fuzzy) ctx.stats.ok++;
    // Tolérance aux fautes : chaque mot se cherche à une ou deux lettres près, comme dans une clause fuzzy
    const near = w => {
      const spec = { value: w, fuzziness: o.fuzziness };
      if (o.prefix_length !== undefined) spec.prefix_length = o.prefix_length;
      if (o.fuzzy_transpositions !== undefined) spec.transpositions = o.fuzzy_transpositions;
      ctx.humanOff++;
      try {
        return clauseSQL(ctx, { fuzzy: { [field]: spec } });
      } finally {
        ctx.humanOff--;
      }
    };
    const conds = unique.map(w => (fuzzy ? near(w) : wordCond(ctx, f, w)));
    const op = String(o.operator || 'or').toLowerCase();
    H(ctx, 'text', fr`${field} contient ${unique.map(t => fr`« ${t} »`).join(op === 'and' ? fr` et ` : fr` ou `)}`);
    if (op === 'and') return andJoin(conds);
    const k = msmCount(o.minimum_should_match, conds.length);
    if (k && k > 1)
      return k >= conds.length ? andJoin(conds) : `${conds.map(c => countable(ctx, c)).join(' + ')} >= ${k}`;
    return orJoin(conds);
  }
  ctx.stats.ok++;
  if (type === 'match_phrase') {
    H(ctx, 'text', fr`${field} contient « ${String(q).trim()} »`);
    const slop = o.slop !== undefined ? chInt(o.slop, 'slop') : 0;
    // Mots dans l’ordre, avec au plus slop mots entre deux : exact pour deux mots et slop 1. Elasticsearch accepte
    // aussi les mots inversés (dès slop 2), et compte le slop sur toute la phrase, pas entre chaque paire.
    if (slop && words.length > 1 && (slop >= 2 || words.length > 2)) {
      ctx.stats.ok--;
      ctx.stats.approx++;
      ctx.notes.add(
        'warn',
        fr`Proximité (slop ${slop}) sur ${field}`,
        fr`Les mots sont cherchés dans l’ordre, avec au plus ` +
          slop +
          fr` mots entre deux. Elasticsearch trouve aussi les mots inversés et répartit le slop sur toute la phrase.`
      );
    }
    return phraseCond(ctx, f, words, false, slop);
  }
  H(ctx, 'text', fr`${field} contient « ${String(q).trim()}… »`);
  if (type === 'match_phrase_prefix') return phraseCond(ctx, f, words, true);
  // match_bool_prefix : chaque mot peut suffire, le dernier n’étant qu’un début de mot
  return orJoin(
    words
      .slice(0, -1)
      .map(w => wordCond(ctx, f, w))
      .concat([phraseCond(ctx, f, words.slice(-1), true)])
  );
}
export function tq(ctx, q) {
  // « filtering » signale à mapField qu’un champ est lu depuis une clause de requête
  ctx.filtering = (ctx.filtering || 0) + 1;
  ctx.clauses.push(q);
  try {
    return maskable(ctx, q);
  } finally {
    ctx.filtering--;
    ctx.clauses.pop();
  }
}
/*
 * Évaluation d’AI help (opts.mask : les sortes de clauses à masquer) : la clause est traduite, puis remplacée par un
 * trou qui porte la traduction attendue (h.expected). Le modèle la remplit, le banc compare au SQL du moteur. Les
 * comptes et les remarques restent ceux d’une traduction ordinaire ; seule la première clause de chaque sorte est
 * masquée, pour un trou par cas.
 */
function maskable(ctx, q) {
  const mask = ctx.opts && Array.isArray(ctx.opts.mask) ? ctx.opts.mask : null;
  const type = isObj(q) ? Object.keys(q)[0] : '';
  if (!mask || ctx.masking || !mask.includes(type) || (ctx.masked && ctx.masked.has(type))) return clauseSQL(ctx, q);
  const stats = { ...ctx.stats };
  ctx.masking = true;
  let expected;
  try {
    expected = clauseSQL(ctx, q);
  } finally {
    ctx.masking = false;
  }
  if (expected === null || expected === undefined || ctx.stats.ko > stats.ko || ctx.stats.approx > stats.approx) {
    Object.assign(ctx.stats, stats);
    return clauseSQL(ctx, q);
  }
  Object.assign(ctx.stats, stats);
  ctx.masked = ctx.masked || new Set();
  ctx.masked.add(type);
  const marker = todo(ctx, type, fr`clause ${type} masquée pour l’évaluation d’AI help`, { kind: type, source: q });
  ctx.holes.list[ctx.holes.list.length - 1].expected = expected;
  return marker;
}
/*
 * _index dans une requête : l’index d’où vient le document. Une table n’en garde pas la trace, mais le nom d’un flux de
 * données dit son type, son jeu de données et son espace de noms, qui sont aussi dans le document (data_stream.*).
 */
const INDEX_CLAUSES = new Set(['term', 'terms', 'match', 'match_phrase', 'wildcard', 'prefix']);
function indexCond(ctx, type, raw) {
  const v = isObj(raw) ? (raw.value ?? raw.query ?? raw.wildcard) : raw;
  if (v !== undefined && v === ctx.indexRead) {
    ctx.stats.ok++;
    return null;
  }
  const list = (Array.isArray(v) ? v : [v]).map(x => String(x) + (type === 'prefix' ? '*' : ''));
  const known = f => !ctx.schema || !!fieldType(ctx, f);
  const conds = list.map(name => {
    const m = /^(?:\.ds-)?(logs|metrics|traces|synthetics|profiling)-([^-]+)(?:-(.+))?$/.exec(name);
    if (!m || !known('data_stream.dataset')) return null;
    const parts = [
      ['data_stream.type', m[1]],
      ['data_stream.dataset', m[2]],
      ...(m[3] && !name.startsWith('.ds-') ? [['data_stream.namespace', m[3]]] : [])
    ];
    return {
      bool: {
        filter: parts
          .filter(([f, x]) => x !== '*' && known(f))
          .map(([f, x]) => (/\*/.test(x) ? { wildcard: { [f]: { value: x } } } : { term: { [f]: { value: x } } }))
      }
    };
  });
  if (conds.includes(null))
    return todo(
      ctx,
      fr`filtre sur _index`,
      fr`« ${list.join(', ')} » désigne un index : la table ne garde pas l’index d’origine de ses lignes. Ajoutez une colonne qui le porte, ou filtrez sur un champ qui distingue ces documents.`,
      { kind: '_index' }
    );
  ctx.notes.add(
    'warn',
    fr`_index lu dans data_stream.*`,
    fr`La table ne garde pas l’index d’origine de ses lignes : le filtre sur ${list.join(', ')} porte sur les champs data_stream.* du document. Il est juste pour un flux de données ; un index de destination (transform, _latest) porte un autre nom que son jeu de données : donnez-lui sa table dans clickhouse.index_mapping.`
  );
  ctx.stats.approx++;
  return tq(ctx, conds.length === 1 ? conds[0] : { bool: { should: conds, minimum_should_match: 1 } });
}
function clauseSQL(ctx, q) {
  if (!isObj(q) || !Object.keys(q).length) return null;
  const type = Object.keys(q)[0];
  const body = q[type];
  if (INDEX_CLAUSES.has(type) && isObj(body) && body._index !== undefined && !fieldType(ctx, '_index'))
    return indexCond(ctx, type, body._index);
  switch (type) {
    case 'match_all':
      ctx.stats.ok++;
      return null;
    case 'match_none':
      ctx.stats.ok++;
      return 'false';
    case 'bool':
      return andJoin(boolParts(ctx, body));
    case 'term': {
      const [field, raw] = fieldEntry(body);
      let v = raw,
        ci = false;
      if (isObj(raw)) {
        v = raw.value;
        ci = !!raw.case_insensitive;
      }
      if (v === null) throw esRefusal(fr`term sans valeur pour ${field}`);
      H(ctx, 'filters', `${field} = ${v}`);
      const sources = ci ? undefined : runtimeFilter(ctx, field, [v]);
      if (sources !== undefined) {
        ctx.stats.ok++;
        return sources;
      }
      const f = mapField(ctx, field);
      ctx.stats.ok++;
      // Champ texte : term compare la valeur, sans l’analyser, à chacun des mots (en minuscules) du champ
      if (isTextField(ctx, field) && !ci) {
        textIndexNote(ctx, f);
        const t = esTokens(String(v));
        return t.length === 1 && t[0] === String(v) ? wordCond(ctx, f, t[0]) : 'false';
      }
      const net = cidrOf(ctx, field, v);
      if (net) return cidrClause(ctx, field, net);
      if (ci) return onValues(ctx, field, x => `lower(${x}) = ${chStr(asciiLower(v))}`);
      const span = dateSpan(ctx, field, v);
      if (span) return span;
      // Attribut d’une Map : la chaîne vide est aussi la valeur d’une clé absente
      const ft = fieldType(ctx, field);
      if (v === '' && ft && ft.presence) return `${ft.presence} AND ${f} = ''`;
      return equals(ctx, field, f, v);
    }
    case 'terms': {
      const [field, vals] = fieldEntry(body);
      if (!Array.isArray(vals))
        return todo(
          ctx,
          fr`terms lookup`,
          fr`La recherche de termes dans un autre index demande une sous-requête ClickHouse (IN (SELECT …)) écrite à la main.`,
          { assist: 'explain' }
        );
      if (vals.includes(null)) throw esRefusal(fr`terms avec une valeur null pour ${field}`);
      if (!vals.length) {
        ctx.stats.ok++;
        return 'false';
      }
      H(ctx, 'filters', `${field} ∈ {${vals.slice(0, 4).join(', ')}${vals.length > 4 ? '…' : ''}}`);
      const sources = runtimeFilter(ctx, field, vals);
      if (sources !== undefined) {
        ctx.stats.ok++;
        return sources;
      }
      // Champ texte : comme term, chaque valeur se compare à un mot, pas au texte entier
      if (isTextField(ctx, field)) {
        const found = vals.map(v => clauseSQL(ctx, { term: { [field]: v } })).filter(x => x !== 'false');
        return found.length ? orJoin(found) : 'false';
      }
      const f = mapField(ctx, field);
      const nets = vals.map(v => cidrOf(ctx, field, v));
      if (nets.some(Boolean)) {
        const alone = vals.filter((_, i) => !nets[i]);
        const clauses = nets.filter(Boolean).map(net => cidrClause(ctx, field, net));
        if (alone.length) clauses.unshift(tq(ctx, { terms: { [field]: alone } }));
        else ctx.stats.ok++;
        return orJoin(clauses);
      }
      const spans = vals.map(v => dateSpan(ctx, field, v));
      if (spans.some(Boolean)) {
        const alone = vals.filter((_, i) => !spans[i]);
        const clauses = spans.filter(Boolean);
        if (alone.length) clauses.unshift(tq(ctx, { terms: { [field]: alone } }));
        else ctx.stats.ok++;
        return orJoin(clauses);
      }
      ctx.stats.ok++;
      if (isArrayField(ctx, field)) {
        if (vals.length === 1) return equals(ctx, field, f, vals[0]);
        return `hasAny(${f}, [${vals.map(v => dateItem(ctx, field, v) || itemFor(ctx, field, v)).join(', ')}])`;
      }
      const ft = fieldType(ctx, field);
      const listed = inList(
        ctx,
        f,
        vals.map(v => dateItem(ctx, field, v) || valueFor(ctx, field, v))
      );
      // Attribut d’une Map : la chaîne vide est aussi la valeur d’une clé absente
      return vals.includes('') && ft && ft.presence ? `${ft.presence} AND ${paren(listed, 'AND')}` : listed;
    }
    case 'range': {
      const [field, spec] = fieldEntry(body);
      return rangeClause(ctx, field, spec);
    }
    case 'exists': {
      // Un objet existe dès qu’un de ses champs a une valeur
      const parts =
        !ctx.schema || ctx.runtime[body.field] || fieldType(ctx, body.field)
          ? []
          : columnsUnder(ctx, fieldColumn(ctx, body.field));
      if (parts.length) return orJoin(parts.map(c => clauseSQL(ctx, { exists: { field: c } })));
      const f = mapField(ctx, body.field);
      const type = fieldType(ctx, body.field);
      H(ctx, 'filters', fr`${body.field} renseigné`);
      // Un champ existe s’il a au moins une valeur : tableau non vide, colonne non NULL, ou chaîne non vide selon la convention
      if (type && type.array) {
        ctx.stats.ok++;
        return `notEmpty(${f})`;
      }
      // Attribut : clé présente dans la Map, chemin JSON renseigné
      if (type && type.presence) {
        ctx.stats.ok++;
        const at = fieldTarget(ctx, body.field);
        if (at.kind !== 'attr' || !ECS_OBJECTS.has(at.key)) return type.presence;
        // Un objet n’a pas de clé à lui : ce sont celles de ses champs qui le disent présent
        const keys = columnType(ctx.cfg, ctx.table, `${at.column}Keys`)
          ? chIdent(`${at.column}Keys`)
          : `${at.store === 'json' ? 'JSONAllPaths' : 'mapKeys'}(${chIdent(at.column)})`;
        return `(${type.presence} OR arrayExists(k -> startsWith(k, ${chStr(`${at.key}.`)}), ${keys}))`;
      }
      if (type && !type.nullable && emptyIsMissing(ctx, type)) {
        ctx.stats.ok++;
        return `${f} != ''`;
      }
      if (isPoint(ctx, body.field)) {
        ctx.stats.ok++;
        return located(ctx, body.field);
      }
      if (type && !type.nullable) {
        ctx.stats.approx++;
        ctx.notes.add(
          'warn',
          fr`exists sur ${body.field}`,
          fr`La colonne n’est pas Nullable : un champ absent y prend la valeur par défaut et ne se distingue plus d’un champ renseigné, la condition est donc toujours vraie. Si la chaîne vide représente l’absence, activez clickhouse.empty_as_missing.`
        );
        return `isNotNull(${f})`;
      }
      ctx.stats.ok++;
      if (!type) absenceGap(ctx, body.field);
      return `isNotNull(${f})`;
    }
    case 'prefix': {
      const [field, raw] = fieldEntry(body);
      const v = isObj(raw) ? raw.value : raw;
      const ci = isObj(raw) && raw.case_insensitive;
      ctx.stats.ok++;
      H(ctx, 'filters', fr`${field} commence par « ${v} »`);
      // Champ texte : l’un des mots commence par la valeur, comme pour fuzzy
      if (isTextField(ctx, field)) {
        const f = mapField(ctx, field);
        return `arrayExists(t -> startsWith(t, ${chStr(ci ? asciiLower(v) : v)}), ${wordsOf(ctx, f)})`;
      }
      return onValues(ctx, field, x =>
        ci ? `startsWith(lower(${x}), ${chStr(asciiLower(v))})` : `startsWith(${x}, ${chStr(v)})`
      );
    }
    case 'wildcard': {
      const [field, raw] = fieldEntry(body);
      const v = String(isObj(raw) ? (raw.value !== undefined ? raw.value : raw.wildcard) : raw);
      const ci = isObj(raw) && raw.case_insensitive;
      const f = mapField(ctx, field);
      // \x désigne le caractère x lui-même, joker compris (Kibana échappe ainsi les caractères réservés)
      const toks = [];
      for (let i = 0; i < v.length; i++) {
        if (v[i] === '\\' && i + 1 < v.length) toks.push({ lit: v[++i] });
        else if (v[i] === '*' || v[i] === '?') toks.push({ wild: v[i] });
        else toks.push({ lit: v[i] });
      }
      const wild = toks.some(t => t.wild);
      const plain = toks.map(t => t.lit || '').join('');
      if (toks.length === 1 && toks[0].wild === '*') return tq(ctx, { exists: { field } });
      H(ctx, 'filters', `${field} ~ ${v}`);
      if (!wild && ci) {
        ctx.stats.ok++;
        return onValues(ctx, field, x => `lower(${x}) = ${chStr(asciiLower(plain))}`);
      }
      if (!wild) {
        ctx.stats.ok++;
        return isArrayField(ctx, field) ? `has(${f}, ${chStr(plain)})` : `${f} = ${chStr(plain)}`;
      }
      const prefixOnly = toks.length > 1 && toks[toks.length - 1].wild === '*' && toks.slice(0, -1).every(t => !t.wild);
      if (prefixOnly && !ci && !isTextField(ctx, field)) {
        ctx.stats.ok++;
        return onValues(ctx, field, x => `startsWith(${x}, ${chStr(plain)})`);
      }
      const like = toks.map(t => (t.wild ? (t.wild === '*' ? '%' : '_') : likeEscape(t.lit))).join('');
      if (toks[0].wild) ctx.leadingWildcard = f;
      if (isTextField(ctx, field)) {
        // Elasticsearch confronte le motif à chaque mot du champ : * et ? ne débordent pas du mot
        ctx.stats.ok++;
        textIndexNote(ctx, f);
        const W = '[\\p{L}\\p{N}_]';
        const pattern = toks
          .map(t => (t.wild === '*' ? `${W}*` : t.wild === '?' ? W : escRe(t.lit.toLowerCase())))
          .join('');
        return inValues(
          ctx,
          f,
          x => `match(${x}, ${chStr(`(?i)(?:^|[^\\p{L}\\p{N}_])${pattern}(?:$|[^\\p{L}\\p{N}_])`)})`
        );
      }
      ctx.stats.ok++;
      // ILIKE replie aussi les lettres accentuées, ce qu’Elasticsearch ne fait pas : un motif qui en contient passe par lower()
      if (ci && /[^\x00-\x7f]/.test(v)) return onValues(ctx, field, x => `lower(${x}) LIKE ${chStr(asciiLower(like))}`);
      return onValues(ctx, field, x => `${x} ${ci ? 'ILIKE' : 'LIKE'} ${chStr(like)}`);
    }
    case 'regexp': {
      const [field, raw] = fieldEntry(body);
      const v = String(isObj(raw) ? raw.value : raw);
      const ci = isObj(raw) && raw.case_insensitive;
      const f = mapField(ctx, field);
      const { re: plain, left } = luceneRegex(v, String((isObj(raw) && raw.flags) || 'ALL').toUpperCase());
      if (left) {
        ctx.stats.approx++;
        ctx.notes.add(
          'warn',
          fr`Syntaxe regexp Lucene`,
          fr`Les opérateurs Lucene & ~ <n-m> n’existent pas en RE2 : vérifiez l’expression.`
        );
      } else if (ci && /[^\x00-\x7f]/.test(v)) {
        ctx.stats.approx++;
        ctx.notes.add(
          'warn',
          fr`regexp insensible à la casse`,
          fr`ClickHouse replie la casse des lettres accentuées du motif. Elasticsearch le fait selon sa version : oui en 9.5, non en 7.17 et 8.19, où « É » ne trouve pas « é ».`
        );
      } else ctx.stats.ok++;
      H(ctx, 'filters', fr`${field} correspond à /${v}/`);
      const re = chStr('^(?:' + (ci ? regexFoldCase(plain) : plain) + ')$');
      // Champ texte : l’expression porte sur chacun des mots, comme pour fuzzy
      if (isTextField(ctx, field)) return `arrayExists(t -> match(t, ${re}), ${wordsOf(ctx, f)})`;
      return onValues(ctx, field, x => `match(${x}, ${re})`);
    }
    case 'fuzzy': {
      const [field, raw] = fieldEntry(body);
      const o = isObj(raw) ? raw : {};
      const v = String(isObj(raw) ? raw.value : raw);
      const len = [...v].length;
      // AUTO, ou AUTO:bas,haut : distance 0 sous « bas » caractères, 1 sous « haut », 2 au-delà
      const fz = String(o.fuzziness !== undefined ? o.fuzziness : 'AUTO');
      const auto = /^AUTO(?::(\d+),(\d+))?$/i.exec(fz);
      const lo = auto && auto[1] ? +auto[1] : 3;
      const hi = auto && auto[2] ? +auto[2] : 6;
      // prefix_length : les n premiers caractères doivent être identiques ; au-delà de la longueur, la valeur exacte
      const n = +o.prefix_length || 0;
      const d = n >= len ? 0 : /^\d+$/.test(fz) ? +fz : len < lo ? 0 : len < hi ? 1 : 2;
      const f = mapField(ctx, field);
      ctx.stats.approx++;
      ctx.notes.add(
        'info',
        fr`fuzzy → distance d’édition`,
        fr`Distance calculée à la volée (editDistanceUTF8 et damerauLevenshteinDistance) : coûteux sur de gros volumes, à combiner avec un filtre sélectif. L’inversion de deux lettres accentuées compte pour deux modifications, pour une seule chez Elasticsearch. max_expansions est sans objet : tous les termes proches sont trouvés.`
      );
      H(ctx, 'filters', `${field} ≈ ${v}`);
      // Elasticsearch compte l’inversion de deux lettres voisines pour une modification (transpositions: true par défaut).
      // damerauLevenshteinDistance le fait mais compte en octets : least() garde editDistanceUTF8 pour les lettres
      // accentuées, où une transposition reste comptée deux fois.
      const dist = (a, b) =>
        o.transpositions === false
          ? `editDistanceUTF8(${a}, ${b})`
          : `least(editDistanceUTF8(${a}, ${b}), damerauLevenshteinDistance(${a}, ${b}))`;
      // Avec un préfixe commun, la distance des termes entiers est celle des suffixes : startsWith() suffit
      const near = (x, val) =>
        (n > 0 && d > 0 ? `startsWith(${x}, ${chStr([...val].slice(0, n).join(''))}) AND ` : '') +
        `${dist(x, chStr(val))} <= ${d}`;
      if (isTextField(ctx, field)) return `arrayExists(t -> ${near('t', v.toLowerCase())}, ${wordsOf(ctx, f)})`;
      return onValues(ctx, field, x => near(x, v));
    }
    case 'ids': {
      ctx.stats.ok++;
      if (!(body.values || []).length) return 'false';
      return `${mapField(ctx, '_id')} IN (${body.values.map(chVal).join(', ')})`;
    }
    case 'match':
    case 'match_phrase':
    case 'match_phrase_prefix':
    case 'match_bool_prefix': {
      const [field, raw] = fieldEntry(body);
      return matchClause(ctx, field, isObj(raw) ? raw : { query: raw }, type);
    }
    case 'multi_match':
    case 'combined_fields': {
      let fields = (body.fields || ['*']).map(f => String(f).replace(/\^[\d.]+$/, ''));
      if (!ctx.schema && fields.some(f => f.includes('*') && f !== '*'))
        ctx.notes.add(
          'warn',
          fr`Champs à motif`,
          fr`Les noms de champs avec * sont remplacés par les champs texte de la configuration.`
        );
      fields = [...new Set(fields.flatMap(f => (f.includes('*') ? textFieldsOr(ctx, f, body.query) : [f])))];
      const mtype = body.type || 'best_fields';
      const op = String(body.operator || 'or').toLowerCase();
      if (/phrase/.test(mtype))
        return orJoin(
          fields.map(f =>
            matchClause(ctx, f, { query: body.query }, mtype === 'phrase' ? 'match_phrase' : 'match_phrase_prefix')
          )
        );
      // bool_prefix : chaque mot peut suffire, dans n’importe quel champ, le dernier n’étant qu’un début de mot
      if (mtype === 'bool_prefix')
        return orJoin(fields.map(f => matchClause(ctx, f, { query: body.query }, 'match_bool_prefix')));
      // cross_fields et combined_fields : les mots peuvent se répartir entre les champs.
      // best_fields et most_fields avec and : tous les mots dans un même champ (branche finale).
      if (type === 'combined_fields' || (op === 'and' && mtype === 'cross_fields')) {
        const toks = [...new Set(esTokens(body.query))];
        const tf = fields.filter(f => isTextField(ctx, f));
        const kf = fields.filter(f => !isTextField(ctx, f));
        ctx.stats.ok++;
        tf.forEach(f => textIndexNote(ctx, mapField(ctx, f)));
        // Sans mot à chercher, aucun document, sauf zero_terms_query: all
        if (tf.length && !toks.length && !kf.length) return body.zero_terms_query === 'all' ? null : 'false';
        H(
          ctx,
          'text',
          fr`${fields.join(', ')} contiennent ${toks.map(t => fr`« ${t} »`).join(op === 'and' ? fr` et ` : fr` ou `)}`
        );
        const conds = tf.length ? toks.map(t => orJoin(tf.map(f => wordCond(ctx, mapField(ctx, f), t)))) : [];
        const k = op === 'and' ? conds.length : msmCount(body.minimum_should_match, conds.length) || 1;
        const tokConds = !conds.length
          ? null
          : k >= conds.length
            ? andJoin(conds)
            : k > 1
              ? `${conds.map(c => countable(ctx, c)).join(' + ')} >= ${k}`
              : orJoin(conds);
        return orJoin(
          [tokConds].concat(kf.map(f => `${mapField(ctx, f)} = ${chVal(body.query)}`)).filter(x => x !== null)
        );
      }
      return orJoin(
        fields.map(f =>
          matchClause(
            ctx,
            f,
            {
              query: body.query,
              operator: body.operator,
              minimum_should_match: body.minimum_should_match,
              fuzziness: body.fuzziness,
              zero_terms_query: body.zero_terms_query
            },
            'match'
          )
        )
      );
    }
    case 'query_string':
    case 'simple_query_string': {
      const defFields = body.default_field
        ? body.default_field === '*'
          ? textFieldsOr(ctx)
          : [body.default_field]
        : body.fields
          ? body.fields.map(f => String(f).replace(/\^[\d.]+$/, ''))
          : textFieldsOr(ctx);
      const simple = type === 'simple_query_string';
      // « * » seul, sur tous les champs (défaut d’Elasticsearch, index.query.default_field: *) : tous les documents
      if (
        !body.fields &&
        (!body.default_field || body.default_field === '*') &&
        /^\s*\*\s*$/.test(String(body.query || ''))
      ) {
        ctx.stats.ok++;
        return null;
      }
      let ast;
      try {
        ast = simple
          ? simpleQueryParse(body.query, body.default_operator)
          : luceneParse(body.query, body.default_operator);
      } catch (e) {
        // Une erreur de syntaxe : Elasticsearch refuse aussi la requête (HTTP 400, « Failed to parse query »). La limite
        // d’imbrication est celle de Passerelle, et simple_query_string ne refuse jamais une syntaxe : à reprendre.
        return todo(ctx, 'query_string', fr`${e.message} — requête : ${body.query}`, {
          assist: 'none',
          invalid: !simple && !/imbriquée sur plus de/.test(french(e.message))
        });
      }
      if (ast === null) {
        ctx.stats.ok++;
        return 'false';
      }
      ctx.cap.push([]);
      // Options des termes « mot~ » : transmises à chaque fuzzy produit
      const outer = ctx.fuzzyOpts;
      ctx.fuzzyOpts = {
        prefix_length: body.fuzzy_prefix_length,
        transpositions: body.fuzzy_transpositions,
        fuzziness: simple ? undefined : body.fuzziness
      };
      const out = luceneSQL(
        ctx,
        ast,
        defFields,
        simple ? (c, f, tok) => simpleLeaf(c, f, tok, body.default_operator) : luceneLeaf
      );
      ctx.fuzzyOpts = outer;
      ctx.cap.pop();
      H(ctx, 'text', fr`la recherche « ${body.query} » est satisfaite`);
      return out;
    }
    case 'nested': {
      ctx.stats.approx++;
      ctx.notes.add(
        'warn',
        fr`Requête nested (${body.path})`,
        fr`Les objets nested deviennent des colonnes Array ou Nested : remplacez la condition à plat par arrayExists((x, y) -> …, col.x, col.y) pour garder la corrélation entre sous-champs.`
      );
      return tq(ctx, body.query);
    }
    case 'constant_score':
      return tq(ctx, body.filter);
    case 'dis_max':
      return anyOf(
        ctx,
        (body.queries || []).map(x => tq(ctx, x))
      );
    case 'function_score':
    case 'script_score':
      ctx.notes.add(
        'info',
        fr`${type} : score ignoré`,
        fr`Le calcul de score n’a pas d’équivalent : seule la requête filtrante est conservée.`
      );
      return tq(ctx, body.query || { match_all: {} });
    case 'boosting':
      ctx.notes.add(
        'info',
        fr`boosting : partie négative ignorée`,
        fr`La partie negative ne fait que baisser le score ; seule la partie positive filtre.`
      );
      return tq(ctx, body.positive);
    case 'script': {
      const sc = body.script || body;
      const src = typeof sc === 'string' ? sc : sc.source;
      try {
        const r = painlessToSQL(ctx, src, { mode: 'expr', params: sc.params || {} });
        ctx.stats.ok++;
        H(ctx, 'filters', fr`condition scriptée`);
        return r.sql;
      } catch (e) {
        return todo(ctx, fr`script de requête`, e.message);
      }
    }
    case 'geo_distance': {
      const field = Object.keys(body).find(
        k => !['distance', 'distance_type', 'validation_method', '_name', 'boost', 'ignore_unmapped'].includes(k)
      );
      let pt = body[field];
      let lat, lon;
      if (Array.isArray(pt)) [lon, lat] = pt;
      else if (isObj(pt)) ({ lat, lon } = pt);
      else if (typeof pt === 'string') [lat, lon] = pt.split(',').map(Number);
      lat = chNum(lat, 'geo_distance (latitude)');
      lon = chNum(lon, 'geo_distance (longitude)');
      const meters = geoMeters(body.distance);
      const gt = fieldTarget(ctx, field);
      // Un attribut (Map ou JSON) n'est pas un Point : .1 et .2 y échoueraient à l'exécution
      if (gt.kind === 'attr')
        return todo(
          ctx,
          'geo_distance',
          fr`« ${field} » est un attribut (${gt.column}) : une position n’y est pas un Point ClickHouse. Rangez-la dans une colonne Point (lon, lat) ou dans deux colonnes, et adaptez la requête.`,
          { assist: 'explain' }
        );
      const f = mapField(ctx, field);
      ctx.stats.approx++;
      ctx.notes.add(
        'warn',
        'geo_distance',
        fr`Suppose une colonne Point (lon, lat) « ${field} ». Adaptez si la position est stockée en deux colonnes.`
      );
      H(ctx, 'filters', fr`${field} à moins de ${body.distance}`);
      // Formule d’Elasticsearch (haversine, rayon moyen de 6 371 008,7714 m) : geoDistance() suit l’ellipsoïde
      // et greatCircleDistance() un autre rayon, d’où des points en bord de cercle classés autrement.
      // distance_type: plane ne change pas le résultat de la requête dans Elasticsearch (vérifié par le banc)
      const rad = x => `radians(${x})`;
      return `2 * 6371008.7714 * asin(sqrt(pow(sin((${rad(`${f}.2`)} - ${rad(lat)}) / 2), 2) + cos(${rad(lat)}) * cos(${rad(`${f}.2`)}) * pow(sin((${rad(`${f}.1`)} - ${rad(lon)}) / 2), 2))) <= ${meters}`;
    }
    default:
      return todo(ctx, type, fr`La clause « ${type} » n’a pas d’équivalent automatique en SQL.`);
  }
}
function luceneSQL(ctx, n, defFields, leaf) {
  // « a OR b OR c » est analysé en ((a OR b) OR c) : les opérandes sont remis à plat avant d’être réunis
  const operands = op =>
    (function flat(x) {
      return x.op === op ? x.a.flatMap(flat) : [x];
    })(n).map(x => luceneSQL(ctx, x, defFields, leaf));
  if (n.op === 'and') return andJoin(operands('and'));
  if (n.op === 'or') return anyOf(ctx, operands('or'));
  if (n.op === 'not') {
    const s = luceneSQL(ctx, n.a[0], defFields, leaf);
    return s === null ? 'false' : negate(ctx, s);
  }
  const fields = n.field ? [n.field] : defFields;
  return orJoin(fields.map(f => leaf(ctx, f, n.tok)));
}
/*
 * Champ geo_point : une colonne Point, rangée (longitude, latitude). Sans schéma, le nom fait foi, comme dans ECS
 * (source.geo.location, client.geo.location…), ou l’agrégation géographique de la même requête qui le lit.
 */
export const GEO_NAME = /(^|[._])(geo[._]?(location|point)|location[._]geo|geoip[._]location|coordinates)$/i;
export function isPoint(ctx, field) {
  if (fieldTarget(ctx, field).kind === 'attr') return false;
  const t = fieldType(ctx, field);
  if (t) return !!t.point;
  return ctx.points.has(String(field)) || GEO_NAME.test(String(field));
}
// Un document sans position y prend la valeur par défaut de la colonne, (0, 0), sauf si elle accepte NULL
function located(ctx, field) {
  const at = fieldTarget(ctx, field);
  // Un attribut (Map ou JSON) n’est pas un Point : .1 et .2 y échoueraient à l’exécution
  if (at.kind === 'attr')
    throw new Error(
      fr`« ${field} » est un attribut (${at.column}) : une position n’y est pas un Point ClickHouse. Rangez-la dans une colonne Point (lon, lat) ou dans deux colonnes, et adaptez la requête.`
    );
  const f = mapField(ctx, field);
  const t = fieldType(ctx, field);
  if (t && t.nullable) return `isNotNull(${f})`;
  ctx.notes.add(
    'info',
    fr`position absente : (0, 0)`,
    fr`Une colonne Point ne garde pas l’absence : un document sans position y prend la valeur par défaut, (0, 0), que le SQL écarte. Un vrai point à la longitude 0 et à la latitude 0 le serait aussi ; une colonne Nullable(Point) lève l’ambiguïté.`
  );
  return `${f} != (0, 0)`;
}
/*
 * Tuile « zoom/x/y » de geotile_grid (projection Web Mercator), calculée comme Elasticsearch (GeoTileUtils) : au-delà
 * des bords, la dernière tuile.
 */
function geotile(f, zoom) {
  const n = 2 ** zoom;
  const clamp = x => `toUInt32(greatest(0, least(${n - 1}, floor(${x} * ${n}))))`;
  const sin = `sin(radians(${f}.2))`;
  return `concat('${zoom}/', toString(${clamp(`(${f}.1 + 180) / 360`)}), '/', toString(${clamp(`(0.5 - log((1 + ${sin}) / (1 - ${sin})) / (4 * pi()))`)}))`;
}
// Distance de geo_distance en mètres, lue comme Elasticsearch (DistanceUnit) : nombre, suffixe d’unité facultatif
// (mètres par défaut) ; une unité inconnue fait refuser la requête, comme Elasticsearch la refuse
const GEO_UNITS = [
  [['in', 'inch'], 0.0254],
  [['yd', 'yards'], 0.9144],
  [['ft', 'feet'], 0.3048],
  [['km', 'kilometers'], 1000],
  [['NM', 'nmi', 'nauticalmiles'], 1852],
  [['mm', 'millimeters'], 0.001],
  [['cm', 'centimeters'], 0.01],
  [['mi', 'miles'], 1609.344],
  [['m', 'meters'], 1]
];
function geoMeters(distance) {
  if (typeof distance === 'number' && Number.isFinite(distance)) return distance;
  const s = String(distance).trim();
  let num = s,
    factor = 1;
  for (const [names, f] of GEO_UNITS) {
    const u = names.find(n => s.endsWith(n));
    if (u) {
      num = s.slice(0, -u.length).trim();
      factor = f;
      break;
    }
  }
  if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(num))
    throw new Error(
      fr`geo_distance : distance illisible ${JSON.stringify(distance)} (unités : ${GEO_UNITS.flatMap(u => u[0]).join(', ')})`
    );
  return Number((Number(num) * factor).toPrecision(12));
}
// Terme « mot~n » : la distance écrite l’emporte sur l’option fuzziness de la requête
function fuzzyTerm(ctx, value, n) {
  const o = { value };
  for (const [k, x] of Object.entries(ctx.fuzzyOpts || {})) if (x !== undefined) o[k] = x;
  if (n !== null && n !== undefined) o.fuzziness = n;
  return o;
}
// Terme d’une requête simple_query_string : pas de syntaxe champ:valeur, d’intervalle ni de joker interne
function simpleLeaf(ctx, field, tok, defaultOp) {
  if (tok.t === 'phrase')
    return tq(ctx, { match_phrase: { [field]: tok.slop ? { query: tok.v, slop: tok.slop } : tok.v } });
  if (tok.t === 'fuzzy') return tq(ctx, { fuzzy: { [field]: fuzzyTerm(ctx, tok.v, tok.n) } });
  if (tok.t === 'prefix') return tq(ctx, { wildcard: { [field]: { value: tok.v + '*' } } });
  if (isTextField(ctx, field)) return tq(ctx, { match: { [field]: { query: tok.v, operator: defaultOp || 'or' } } });
  return tq(ctx, { term: { [field]: /^-?\d+(\.\d+)?$/.test(tok.v) ? Number(tok.v) : tok.v } });
}
function luceneLeaf(ctx, field, tok) {
  if (field === '_exists_') return tq(ctx, { exists: { field: tok.v } });
  if (tok.t === 'words') {
    if (isTextField(ctx, field))
      return tq(ctx, { match: { [field]: tok.and ? { query: tok.v, operator: 'and' } : { query: tok.v } } });
    // Un mot-clé n’est pas découpé : ses mots se cherchent d’un bloc. Sans schéma, rien ne dit que c’en est un
    const type = fieldType(ctx, field);
    if (type && type.kind === 'string') return tq(ctx, { term: { [field]: tok.v } });
    ctx.stats.approx++;
    ctx.notes.add(
      'warn',
      fr`Mots sans opérateur sur ${field}`,
      type
        ? fr`Elasticsearch lit « ${tok.v} » comme une seule valeur : sur un nombre, une date ou un booléen, il refuse la requête ou ne trouve rien. La traduction cherche chaque valeur. Écrivez l’opérateur : ${field}:(${tok.list.map(t => t.v).join(' OR ')}).`
        : fr`Elasticsearch cherche « ${tok.v} » d’un bloc dans un mot-clé, et mot à mot dans un champ texte. Sans schéma, rien ne dit lequel : la traduction cherche chaque mot. Mettez des guillemets pour le bloc, ou fournissez le mapping.`
    );
    const each = tok.list.map(t => luceneLeaf(ctx, field, t));
    return tok.and ? andJoin(each) : anyOf(ctx, each);
  }
  if (tok.t === 'phrase')
    return tq(ctx, { match_phrase: { [field]: tok.slop ? { query: tok.v, slop: tok.slop } : tok.v } });
  if (tok.t === 'regex') return tq(ctx, { regexp: { [field]: tok.v } });
  if (tok.t === 'range') {
    const m = /^\s*(\S+)\s+TO\s+(\S+)\s*$/i.exec(tok.v);
    if (!m) return todo(ctx, fr`intervalle Lucene`, tok.v, { assist: 'none' });
    const spec = {};
    const num = x => (/^-?\d+(\.\d+)?$/.test(x) ? Number(x) : x);
    if (m[1] !== '*') spec[tok.lo ? 'gte' : 'gt'] = num(m[1]);
    if (m[2] !== '*') spec[tok.hi ? 'lte' : 'lt'] = num(m[2]);
    return tq(ctx, { range: { [field]: spec } });
  }
  let v = String(tok.v).replace(/\^[\d.]+$/, '');
  const fz = /~(\d*)$/.exec(v);
  if (fz) return tq(ctx, { fuzzy: { [field]: fuzzyTerm(ctx, v.slice(0, fz.index), fz[1] || null) } });
  if (v === '*') return tq(ctx, { exists: { field } });
  const m = /^(>=|<=|>|<)(.+)$/.exec(v);
  if (m) {
    const op = { '>=': 'gte', '<=': 'lte', '>': 'gt', '<': 'lt' }[m[1]];
    const x = /^-?\d+(\.\d+)?$/.test(m[2]) ? Number(m[2]) : m[2];
    return tq(ctx, { range: { [field]: { [op]: x } } });
  }
  if (tok.wild) return tq(ctx, { wildcard: { [field]: { value: tok.pat.replace(/\^[\d.]+$/, '') } } });
  if (isTextField(ctx, field)) return tq(ctx, { match: { [field]: { query: v } } });
  return tq(ctx, { term: { [field]: /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v } });
}

/* ---------- Construction SQL ---------- */
export function sqlSelect(o, ind) {
  ind = ind || '';
  const I = ind + '    ';
  const L = [];
  if (o.with && o.with.length) L.push(ind + 'WITH', o.with.map(w => I + w).join(',\n'));
  L.push(ind + 'SELECT', o.select.map(s => I + s).join(',\n'));
  L.push(ind + 'FROM ' + o.from);
  if (o.where && o.where.length) L.push(ind + 'WHERE ' + o.where.map(w => paren(w, 'AND')).join(`\n${ind}  AND `));
  if (o.groupBy && o.groupBy.length) L.push(ind + 'GROUP BY ' + o.groupBy.join(', '));
  if (o.having && o.having.length) L.push(ind + 'HAVING ' + o.having.map(h => paren(h, 'AND')).join(' AND '));
  if (o.orderBy && o.orderBy.length) L.push(ind + 'ORDER BY ' + o.orderBy.join(', '));
  if (o.limitBy)
    L.push(
      ind + `LIMIT ${o.limitBy.n}${o.limitBy.offset ? ' OFFSET ' + o.limitBy.offset : ''} BY ${o.limitBy.by.join(', ')}`
    );
  if (o.limit !== undefined && o.limit !== null)
    L.push(ind + `LIMIT ${o.limit}${o.offset ? ' OFFSET ' + o.offset : ''}`);
  if (o.settings && o.settings.length) L.push(ind + 'SETTINGS ' + o.settings.join(', '));
  return L.join('\n');
}
export function indent(s, pre) {
  return s
    .split('\n')
    .map(l => pre + l)
    .join('\n');
}

/* ---------- Agrégations ---------- */
const METRIC_TYPES = new Set([
  'avg',
  'sum',
  'min',
  'max',
  'value_count',
  'cardinality',
  'stats',
  'extended_stats',
  'percentiles',
  'percentile_ranks',
  'weighted_avg',
  'top_metrics',
  'median_absolute_deviation',
  'geo_bounds',
  'geo_centroid',
  'geo_line',
  'scripted_metric',
  'string_stats',
  'boxplot',
  'rate',
  't_test',
  'matrix_stats'
]);
const PIPE_TYPES = new Set([
  'bucket_selector',
  'bucket_sort',
  'bucket_script',
  'cumulative_sum',
  'derivative',
  'moving_fn',
  'moving_avg',
  'serial_diff',
  'cumulative_cardinality',
  'normalize',
  'inference'
]);
const SIBLING_PIPES = new Set([
  'avg_bucket',
  'sum_bucket',
  'min_bucket',
  'max_bucket',
  'stats_bucket',
  'extended_stats_bucket',
  'percentiles_bucket'
]);
const CAL = lazy(() => ({
  minute: ['toStartOfMinute', 'MINUTE', 'minute'],
  '1m': ['toStartOfMinute', 'MINUTE', 'minute'],
  hour: ['toStartOfHour', 'HOUR', fr`heure`],
  '1h': ['toStartOfHour', 'HOUR', fr`heure`],
  day: ['toStartOfDay', 'DAY', fr`jour`],
  '1d': ['toStartOfDay', 'DAY', fr`jour`],
  week: ['toMonday', 'WEEK', fr`semaine`],
  '1w': ['toMonday', 'WEEK', fr`semaine`],
  month: ['toStartOfMonth', 'MONTH', fr`mois`],
  '1M': ['toStartOfMonth', 'MONTH', fr`mois`],
  quarter: ['toStartOfQuarter', 'QUARTER', fr`trimestre`],
  '1q': ['toStartOfQuarter', 'QUARTER', fr`trimestre`],
  year: ['toStartOfYear', 'YEAR', fr`année`],
  '1y': ['toStartOfYear', 'YEAR', fr`année`]
}));
const FIXED_UNIT = { ms: 'MILLISECOND', s: 'SECOND', m: 'MINUTE', h: 'HOUR', d: 'DAY' };
const FIXED_LABEL = lazy(() => ({ ms: 'ms', s: 's', m: 'min', h: 'h', d: fr`j` }));
const aggType = def => Object.keys(def).find(k => !['aggs', 'aggregations', 'meta'].includes(k));
const aggChildren = def => def.aggs || def.aggregations || {};
/*
 * Alias de colonne de résultat.
 *
 * ClickHouse préfère un alias de SELECT à la colonne du même nom, dans toute la requête. Une agrégation
 * « host » posée sur le champ service donnerait « service AS host » : un filtre WHERE host = … porterait
 * alors sur service, en silence. De même sum(bytes) AS bytes rend illégal tout autre usage de bytes.
 * Un alias qui porte le nom d’une colonne citée par la requête reçoit donc le suffixe _agg.
 * translateDSL relève ces colonnes par une première passe, puis traduit pour de bon.
 */
const aliasGuard = { columns: new Set(), renamed: new Map() };
export function rawAlias(name) {
  return String(name)
    .replace(/[^A-Za-z0-9_]/g, '_')
    .replace(/^(\d)/, '_$1');
}
function aliasOf(name) {
  const raw = rawAlias(name);
  if (!aliasGuard.columns.has(raw)) return chIdent(raw);
  aliasGuard.renamed.set(String(name), `${raw}_agg`);
  return chIdent(`${raw}_agg`);
}

// want : 'num' pour une mesure numérique (un attribut rangé en chaîne est alors converti)
function valueExpr(ctx, body, want) {
  let e;
  if (body.script) {
    const sc = body.script;
    const src = typeof sc === 'string' ? sc : sc.source;
    // Script de valeur (champ et script) : _value est la valeur du champ, que le script transforme
    const valueSQL =
      typeof body.field === 'string' ? (want ? fieldAs(ctx, body.field, want) : mapField(ctx, body.field)) : undefined;
    e = painlessToSQL(
      ctx,
      src,
      Object.assign({ mode: 'expr', params: sc.params || {} }, valueSQL ? { valueSQL } : {})
    ).sql;
  } else e = want ? fieldAs(ctx, body.field, want) : mapField(ctx, body.field);
  if (body.missing !== undefined) e = `ifNull(${e}, ${chVal(body.missing)})`;
  return e;
}
const HM = lazy(() => ({
  avg: fr`moyenne`,
  sum: fr`somme`,
  min: 'minimum',
  max: 'maximum',
  value_count: fr`nombre de valeurs`,
  cardinality: fr`nombre distinct`,
  stats: fr`statistiques`,
  extended_stats: fr`statistiques étendues`,
  percentiles: 'percentiles',
  percentile_ranks: fr`rangs centiles`,
  weighted_avg: fr`moyenne pondérée`,
  top_metrics: fr`dernière valeur`
}));
/*
 * Appel d’agrégat. « cond » ajoute le combinateur -If. « mayBeEmpty » signale un calcul qui peut ne porter
 * sur aucune ligne (mesure globale, sous-filtre, tranche ajoutée par WITH FILL) : Elasticsearch répond alors
 * null pour min, max, avg… là où ClickHouse répond 0 ou nan. Le combinateur -OrNull rétablit le null.
 */
const NULL_WHEN_EMPTY = new Set(['min', 'max', 'avg', 'varPop', 'stddevPop', 'avgWeighted']);
const EMPTY_SORT = { min: 'high', avg: 'high', varPop: 'high', stddevPop: 'high', quantile: 'high', max: 'low' };
function aggCall(fn, args, cond, mayBeEmpty) {
  const orNull = mayBeEmpty && NULL_WHEN_EMPTY.has(fn.replace(/Array$/, '')) ? 'OrNull' : '';
  return cond ? `${fn}If${orNull}(${args}, ${cond})` : `${fn}${orNull}(${args})`;
}
/*
 * Elasticsearch calcule sommes et moyennes en Float64. ClickHouse additionne un entier de 64 bits dans 64 bits, et repart de
 * l’autre bout sans le dire : la moyenne d’une taille de disque de 4 To est fausse dès 2,3 millions de documents, la somme
 * de durées en nanosecondes après 292 ans cumulés. Une moyenne se calcule donc en Float64, une somme aussi quand le nom du
 * champ dit une durée ; une autre somme (des octets) n’atteint pas ces grandeurs, et reste écrite simplement.
 */
export const LONG_SUM = /duration|nanos|(?:^|[._])ns$/i;
const isRuntime = (ctx, field) => !!ctx.runtime[String(field).replace(/\.keyword$/, '')];
const asFloat = (x, array) => (array ? `arrayMap(v -> toFloat64(v), ${x})` : `toFloat64(${x})`);
// Mesures d’un champ histogram (des valeurs et leur poids) : chaque valeur compte autant que son poids
function histogramMetric(alias, type, x) {
  const total = `arraySum((v, n) -> v * n, ${x}.values, ${x}.counts)`;
  const count = `arraySum(${x}.counts)`;
  const render = {
    sum: c => aggCall('sum', total, c),
    value_count: c => aggCall('sum', count, c),
    avg: c => `${aggCall('sum', total, c)} / nullIf(${aggCall('sum', count, c)}, 0)`,
    // Un histogramme peut être vide : sans aucune valeur, Elasticsearch rend null
    min: c => aggCall('min', `arrayMin(${x}.values)`, andJoin([c, `notEmpty(${x}.values)`].filter(Boolean)), true),
    max: c => aggCall('max', `arrayMax(${x}.values)`, andJoin([c, `notEmpty(${x}.values)`].filter(Boolean)), true)
  }[type];
  return [{ alias, render }];
}
/* Renvoie [{alias, render(cond, mayBeEmpty)}] */
function metricDef(ctx, name, type, body, parent) {
  const A = aliasOf(name);
  const colType =
    typeof body.field === 'string' && !body.script && body.missing === undefined ? fieldType(ctx, body.field) : null;
  // Valeur de tri d’un groupe sans valeur : voir pathOrder. sum et les comptages valent 0 et ne sont jamais NULL
  const emptySort = (fn, x) =>
    EMPTY_SORT[fn]
      ? {
          empty: EMPTY_SORT[fn],
          nan: fn !== 'min' && fn !== 'max',
          nullable: mayBeNull(ctx, x) || !!(colType && (colType.histogram || colType.array))
        }
      : {};
  // Sur un champ multivalué, avg, sum, min et max portent sur toutes les valeurs : combinateur -Array
  const simple = (fn, x) => [
    {
      alias: A,
      ...emptySort(fn, x),
      render: (c, e) => aggCall(colType && colType.array && /^(avg|sum|min|max)$/.test(fn) ? `${fn}Array` : fn, x, c, e)
    }
  ];
  const fieldName = body.field || (body.script ? 'script' : '?');
  const own = typeof body.field === 'string' && !body.script ? fieldType(ctx, body.field) : null;
  // Type inconnu : peut-être un entier de 64 bits
  const wide = own
    ? !!own.wide
    : typeof body.field === 'string' && !body.script && !isRuntime(ctx, body.field) && !isDateField(ctx, body.field);
  const inFloat = (fn, x) => {
    if (!wide || !(fn === 'avg' || (fn === 'sum' && LONG_SUM.test(body.field)))) return x;
    ctx.notes.add(
      'info',
      fr`Moyennes et sommes en Float64`,
      fr`Elasticsearch calcule ses moyennes et ses sommes en Float64. ClickHouse additionne un entier de 64 bits dans 64 bits et repart de l’autre bout quand il déborde, sans le dire : la moyenne d’une taille de disque de 4 To est fausse dès 2,3 millions de documents. toFloat64() l’évite ; sur une colonne de 32 bits ou déjà décimale, il ne change rien et peut être retiré.`
    );
    return asFloat(x, own && own.array);
  };
  if (HM[type]) H(ctx, 'metrics', fr`${HM[type]} de ${fieldName}`);
  switch (type) {
    case 'avg':
    case 'sum':
    case 'min':
    case 'max': {
      ctx.stats.ok++;
      const x = valueExpr(ctx, body, 'num');
      if (colType && colType.histogram) return histogramMetric(A, type, x);
      // Une somme sans valeur vaut 0 pour Elasticsearch ; sum() d’une expression Nullable rend NULL
      const v = type === 'sum' && !(colType && colType.array) && mayBeNull(ctx, x) ? `ifNull(${x}, 0)` : x;
      return [{ ...simple(type, v)[0], render: simple(type, inFloat(type, v))[0].render }];
    }
    case 'value_count': {
      if (fieldName !== 'script' && body.missing === undefined && !fieldType(ctx, fieldName))
        absenceGap(ctx, fieldName);
      // Nombre de valeurs : chaque élément d’un tableau compte, un champ absent ne compte pas
      ctx.stats.ok++;
      const x = valueExpr(ctx, body);
      if (colType && colType.histogram) return histogramMetric(A, type, x);
      if (colType && colType.array) return [{ alias: A, render: c => aggCall('sum', `length(${x})`, c) }];
      if (emptyIsMissing(ctx, colType))
        return [{ alias: A, render: c => `countIf(${x} != ''${c ? ` AND ${c}` : ''})` }];
      // Attribut : une clé absente ne compte pas, même si la Map rend une chaîne vide
      if (colType && colType.presence && !colType.nullable)
        return [{ alias: A, render: c => `countIf(${colType.presence}${c ? ` AND ${c}` : ''})` }];
      return simple('count', x);
    }
    case 'cardinality':
      ctx.stats.ok++;
      ctx.notes.add(
        'info',
        'cardinality → uniq()',
        fr`uniq() est approximatif comme HyperLogLog d’Elasticsearch (erreur < 2 %). Utilisez uniqExact() pour un compte exact, plus coûteux en mémoire.`
      );
      if (colType && colType.array) return simple('uniqArray', valueExpr(ctx, body));
      if (emptyIsMissing(ctx, colType)) {
        const x = valueExpr(ctx, body);
        return [{ alias: A, render: c => `uniqIf(${x}, ${x} != ''${c ? ` AND ${c}` : ''})` }];
      }
      if (colType && colType.presence && !colType.nullable) {
        const x = valueExpr(ctx, body);
        return [{ alias: A, render: c => `uniqIf(${x}, ${colType.presence}${c ? ` AND ${c}` : ''})` }];
      }
      return simple('uniq', valueExpr(ctx, body));
    case 'stats':
    case 'extended_stats': {
      ctx.stats.ok++;
      const x = valueExpr(ctx, body, 'num');
      // Champ multivalué : chaque valeur compte (combinateur -Array), count est le nombre de valeurs
      const arr = !!(colType && colType.array);
      const cols = [
        ['count', 'count'],
        ['min', 'min'],
        ['max', 'max'],
        ['avg', 'avg'],
        ['sum', 'sum']
      ];
      if (type === 'extended_stats') cols.push(['varPop', 'variance'], ['stddevPop', 'std_deviation']);
      const sumArg = !arr && mayBeNull(ctx, x) ? `ifNull(${x}, 0)` : x;
      const out = cols.map(([fn, suf]) => ({
        alias: aliasOf(`${name}_${suf}`),
        ...emptySort(fn, x),
        render: (c, e) =>
          arr && fn === 'count'
            ? aggCall('sum', `length(${x})`, c)
            : aggCall(arr ? `${fn}Array` : fn, inFloat(fn, fn === 'sum' ? sumArg : x), c, e)
      }));
      // Sans document, Elasticsearch renvoie 0 pour sum mais null pour sum_of_squares
      // pow rend un Float64, comme Elasticsearch : le carré d’un entier de 64 bits (durée en nanosecondes) déborderait
      const square = arr ? `arrayMap(v -> pow(v, 2), ${x})` : `pow(${x}, 2)`;
      if (type === 'extended_stats')
        out.push({
          alias: aliasOf(`${name}_sum_of_squares`),
          render: (c, e) => aggCall(`${arr ? 'sumArray' : 'sum'}${e ? 'OrNull' : ''}`, square, c, false)
        });
      return out;
    }
    case 'percentiles': {
      ctx.stats.ok++;
      const value = valueExpr(ctx, body, 'num');
      // Champ histogram : des valeurs et leur poids. Une colonne Decimal se lit en Float64
      const pre = !!(colType && colType.histogram);
      const x = pre
        ? `${value}.values, ${value}.counts`
        : colType && colType.decimal && !colType.array
          ? `toFloat64(${value})`
          : value;
      const ps = (body.percents || [1, 5, 25, 50, 75, 95, 99]).map(percentFraction);
      if (!pre)
        ctx.notes.add(
          'info',
          'percentiles → quantilesTDigest()',
          fr`Même algorithme (t-digest) qu’Elasticsearch : résultats comparables. Le résultat est un tableau dans l’ordre des percentiles demandés.`
        );
      const fnq = pre
        ? 'quantilesExactWeightedInterpolatedArray'
        : colType && colType.array
          ? 'quantilesTDigestArray'
          : 'quantilesTDigest';
      // Groupe qui peut être vide (mesure globale ou filtrée) : quantilesTDigest rend nan là où Elasticsearch rend null
      return [
        {
          alias: A,
          percents: ps,
          ...emptySort('quantile', x),
          render: (c, e) => {
            const q = c ? `${fnq}If(${ps.join(', ')})(${x}, ${c})` : `${fnq}(${ps.join(', ')})(${x})`;
            return e ? `arrayMap(v -> if(isNaN(v), NULL, v), ${q})` : q;
          }
        }
      ];
    }
    case 'percentile_ranks': {
      ctx.stats.ok++;
      const x = valueExpr(ctx, body, 'num');
      return (body.values || [])
        .map(v => chNum(v, 'percentile_ranks.values'))
        .map(v => ({
          alias: aliasOf(`${name}_${String(v).replace(/\W/g, '_')}`),
          ...emptySort('quantile', x),
          render: c =>
            c
              ? `round(100 * countIf(${pArg(x)} <= ${v} AND ${c}) / countIf(${x}, ${c}), 3)`
              : `round(100 * countIf(${pArg(x)} <= ${v}) / count(${x}), 3)`
        }));
    }
    case 'weighted_avg': {
      ctx.stats.ok++;
      const v = valueExpr(ctx, body.value || {}, 'num');
      const w = valueExpr(ctx, body.weight || {}, 'num');
      return [
        { alias: A, ...emptySort('avg', `${v}, ${w}`), render: (c, e) => aggCall('avgWeighted', `${v}, ${w}`, c, e) }
      ];
    }
    case 'geo_centroid': {
      ctx.stats.ok++;
      const f = mapField(ctx, body.field);
      const has = located(ctx, body.field);
      ctx.notes.add(
        'info',
        'geo_centroid → avg()',
        fr`Moyenne des longitudes et moyenne des latitudes, comme Elasticsearch pour des points. Le résultat est une paire (longitude, latitude).`
      );
      return [
        {
          alias: A,
          render: c => {
            // La grille qui regroupe a déjà écarté les documents sans position
            const kept = [...(ctx.baseWhere || []), ...((parent && parent.where) || [])].some(w => w.includes(has));
            const w = [c, kept ? null : has].filter(Boolean).join(' AND ');
            return w ? `(avgIf(${f}.1, ${w}), avgIf(${f}.2, ${w}))` : `(avg(${f}.1), avg(${f}.2))`;
          }
        }
      ];
    }
    case 'geo_line': {
      ctx.stats.ok++;
      const f = mapField(ctx, body.point && body.point.field);
      const has = located(ctx, body.point && body.point.field);
      const by = mapField(ctx, body.sort && body.sort.field);
      const n = chInt(body.size || 10000, 'geo_line.size');
      const desc = String(body.sort_order || 'asc').toLowerCase() === 'desc';
      ctx.notes.add(
        'info',
        'geo_line → groupArray()',
        fr`Les positions de l’entité, triées : le tracé est un tableau de paires (longitude, latitude).`
      );
      return [
        {
          alias: A,
          render: c =>
            `arrayMap(x -> x.2, arraySlice(${desc ? 'arrayReverseSort' : 'arraySort'}(x -> x.1, groupArrayIf((${by}, ${f}), ${c ? `${c} AND ${has}` : has})), 1, ${n}))`
        }
      ];
    }
    case 'top_metrics': {
      ctx.stats.ok++;
      const ms = [].concat(body.metrics || []);
      // Tri écrit en objet ou en liste d’un seul tri, comme dans une recherche (Grafana envoie une liste)
      if (Array.isArray(body.sort) && body.sort.length !== 1)
        throw esRefusal(
          fr`top_metrics : un seul tri attendu, ${body.sort.length} reçus (Elasticsearch le refuse aussi)`
        );
      const sort = (Array.isArray(body.sort) ? body.sort[0] : body.sort) || {};
      const sf = isObj(sort) ? Object.keys(sort)[0] : String(sort);
      const dir = isObj(sort) ? String(isObj(sort[sf]) ? sort[sf].order : sort[sf]).toLowerCase() : 'asc';
      const fn = dir === 'desc' ? 'argMax' : 'argMin';
      const n = body.size !== undefined ? chInt(body.size, 'top_metrics.size') : 1;
      // size > 1 : les n valeurs, dans l’ordre du tri. groupArraySorted garde les n plus petites clés sans charger
      // le groupe ; pour un tri décroissant, la clé (nombre ou date) change de signe. Clé de type inconnu : groupArray trié.
      const st0 = fieldType(ctx, sf);
      // Attribut sans type déclaré : un tri de top_metrics porte forcément sur un nombre ou une date, il est converti
      const st =
        st0 && st0.attr && st0.kind === 'string' && !st0.declared ? Object.assign({}, st0, { kind: 'float' }) : st0;
      const s = st !== st0 ? fieldAs(ctx, sf, 'num') : mapField(ctx, sf);
      const kind = isDateField(ctx, sf) ? 'date' : st && (st.kind === 'int' || st.kind === 'float') ? 'num' : null;
      if (st && !kind)
        throw esRefusal(
          fr`top_metrics : tri sur ${sf}, qui n’est ni un nombre ni une date (Elasticsearch le refuse aussi)`
        );
      const key = kind === 'date' ? `toUnixTimestamp64Milli(toDateTime64(${s}, 3))` : s;
      const topN = (f, c) => {
        const tuple = `(${dir === 'desc' && kind ? `-${pArg(key)}` : s}, ${f})`;
        if (kind) return `arrayMap(t -> t.2, groupArraySorted${c ? 'If' : ''}(${n})(${tuple}${c ? `, ${c}` : ''}))`;
        return `arrayMap(t -> t.2, arraySlice(${dir === 'desc' ? 'arrayReverseSort' : 'arraySort'}(t -> t.1, groupArray${c ? 'If' : ''}(${tuple}${c ? `, ${c}` : ''})), 1, ${n}))`;
      };
      return ms.map(m => {
        const mt = fieldType(ctx, m.field);
        // Champ multivalué : Elasticsearch n’en rend que la première valeur, dans l’ordre
        const list = mt && mt.array && n === 1 ? mapField(ctx, m.field) : null;
        const f = list ? `if(empty(${list}), NULL, arrayMin(${list}))` : mapField(ctx, m.field);
        /*
         * Elasticsearch retient un document, puis y lit le champ : null s’il ne le porte pas. argMax, lui, saute les NULL et
         * rendrait la valeur d’un document plus ancien : rangée dans un tuple, elle n’est plus sautée.
         */
        const one = c => {
          // Sans schéma, la colonne est supposée Nullable
          const kept =
            (mt
              ? list || (mt.nullable && !mt.array)
              : assumedNullable(ctx, fieldColumn(ctx, m.field)) && !ctx.runtime[String(m.field)]) &&
            ![c || '', ...(ctx.baseWhere || []), ...((parent && parent.where) || [])].some(w =>
              w.includes(list ? `notEmpty(${list})` : `isNotNull(${f})`)
            );
          const call = `${fn}${c ? 'If' : ''}(${kept ? `tuple(${f})` : f}, ${s}${c ? `, ${c}` : ''})`;
          return kept ? `${call}.1` : call;
        };
        return {
          alias: aliasOf(ms.length > 1 ? `${name}_${m.field}` : name),
          // Dans un tri, Elasticsearch veut le nom de la mesure lue : nom[champ]. Un groupe sans valeur y vaut NaN
          named: m.field,
          empty: 'high',
          nan: true,
          nullable: true,
          render: c => (n > 1 ? topN(f, c) : one(c))
        };
      });
    }
    case 'rate': {
      // rate : valeur par unité de temps, dans les tranches d’un date_histogram parent. Elasticsearch divise la somme (ou le
      // nombre de valeurs, ou de documents sans champ) par la durée de la tranche exprimée dans l’unité demandée ;
      // une tranche calendaire (mois) n’a pas toujours la même durée, d’où dateDiff. Le date_histogram peut être un
      // ancêtre plus lointain (date_histogram › terms › rate) : Elasticsearch retient le plus proche.
      const anc =
        parent && parent.rateInfo
          ? parent
          : (ctx.levelAncestors || [])
              .slice()
              .reverse()
              .find(l => l.rateInfo);
      const B = anc && anc.rateInfo;
      if (!B) throw esRefusal(fr`rate ne se calcule que sous un date_histogram (Elasticsearch le refuse ailleurs)`);
      const SEC = { second: 1, minute: 60, hour: 3600, day: 86400, week: 604800 };
      const MONTHS = { month: 1, quarter: 3, year: 12 };
      const CAL_SEC = { MINUTE: 60, HOUR: 3600, DAY: 86400, WEEK: 604800 };
      const CAL_MONTHS = { MONTH: 1, QUARTER: 3, YEAR: 12 };
      const unit = body.unit === undefined ? null : String(body.unit);
      if (unit !== null && !SEC[unit] && !MONTHS[unit])
        throw esRefusal(fr`rate : unité inconnue « ${unit} » (second, minute, hour, day, week, month, quarter, year)`);
      const bucketMonths = B.kind === 'calendar' ? CAL_MONTHS[B.unit] : undefined;
      let divisor = null;
      if (unit && MONTHS[unit]) {
        if (!bucketMonths)
          throw esRefusal(
            fr`rate : l’unité ${unit} demande un date_histogram au mois, au trimestre ou à l’année (Elasticsearch le refuse sinon)`
          );
        divisor = bucketMonths / MONTHS[unit];
      } else if (unit) {
        if (bucketMonths) divisor = `(dateDiff('second', ${B.key}, ${B.key} + ${B.step}) / ${SEC[unit]})`;
        else if (B.kind === 'calendar') divisor = CAL_SEC[B.unit] / SEC[unit];
        else if (B.kind === 'fixed') divisor = B.seconds / SEC[unit];
        else divisor = `($__interval_s / ${SEC[unit]})`;
      }
      const mode = String(body.mode || 'sum');
      if (mode !== 'sum' && mode !== 'value_count')
        throw esRefusal(fr`rate : mode inconnu « ${mode} » (sum ou value_count)`);
      const counted = !body.field && !body.script;
      const x = counted ? null : valueExpr(ctx, body, mode === 'sum' ? 'num' : undefined);
      const base = c =>
        counted
          ? c
            ? `countIf(${c})`
            : 'count()'
          : mode === 'value_count'
            ? aggCall('count', x, c)
            : aggCall('sum', mayBeNull(ctx, x) ? `ifNull(${x}, 0)` : x, c);
      ctx.stats.ok++;
      H(
        ctx,
        'metrics',
        fr`taux${body.field ? fr` de ${body.field}` : fr` de documents`}${unit ? fr` par ${{ second: fr`seconde`, minute: 'minute', hour: fr`heure`, day: fr`jour`, week: fr`semaine`, month: fr`mois`, quarter: fr`trimestre`, year: fr`année` }[unit]}` : ''}`
      );
      // Une fraction de tranche (taux par an d’une tranche mensuelle) s’écrit en multiplication : × 12 plutôt que / 0,0833…
      const scaled = c => {
        if (divisor === null || divisor === 1) return `toFloat64(${base(c)})`;
        if (typeof divisor !== 'number') return `${base(c)} / ${divisor}`;
        if (divisor < 1 && Number.isInteger(+(1 / divisor).toFixed(9)))
          return `${base(c)} * ${+(1 / divisor).toFixed(9)}`;
        return `${base(c)} / ${Number.isInteger(divisor) ? divisor : +divisor.toFixed(12)}`;
      };
      return [{ alias: A, render: c => scaled(c) }];
    }
    case 'boxplot': {
      ctx.stats.ok++;
      ctx.notes.add(
        'info',
        fr`boxplot « ${name} » : cinq valeurs`,
        fr`La colonne donne [minimum, q1, médiane, q3, maximum]. Les moustaches lower et upper d’Elasticsearch n’y sont pas : elles se déduisent de q1 et q3 (1,5 fois leur écart).`
      );
      const x = valueExpr(ctx, body, 'num');
      return [
        {
          alias: A,
          render: c =>
            c
              ? `quantilesTDigestIf(0, 0.25, 0.5, 0.75, 1)(${x}, ${c})`
              : `quantilesTDigest(0, 0.25, 0.5, 0.75, 1)(${x})`
        }
      ];
    }
    default: {
      const m = todo(ctx, fr`agrégation ${type}`, fr`« ${name} » (${type}) n’a pas d’équivalent automatique.`, {
        slot: 'ch.agg',
        emit: 'null',
        kind: type,
        source: { [name]: { [type]: body } }
      });
      return [{ alias: A, render: () => m }];
    }
  }
}
/*
 * Chemin vers une sous-agrégation, pour trier des groupes ou nourrir un pipeline. Elasticsearch le lit ainsi (AggregationPath) :
 *     f>g>m        les regroupements à un seul groupe traversés, puis la cible
 *     f>s.avg      une valeur d’une mesure qui en a plusieurs
 *     f>p[99.9]    la même chose entre crochets, quand la clé contient un point
 * Le nombre de documents d’un filtre s’écrit f>_count ou f._count dans un pipeline, f ou f.doc_count dans un tri.
 */
function parseAggPath(path) {
  const steps = String(path).split('>');
  let last = steps.pop();
  let key = null;
  const bracket = /^([^[]+)\[([^\]]*)\]$/.exec(last);
  const dot = last.lastIndexOf('.');
  if (bracket) [, last, key] = bracket;
  else if (dot > 0) [last, key] = [last.slice(0, dot), last.slice(dot + 1)];
  if (last === '_count' && key === null && steps.length) key = '_count';
  else steps.push(last);
  return { steps, key, count: key === '_count' || key === 'doc_count' };
}
// Suffixe de colonne d’une clé : 500.0 et 500 désignent le même rang de centile
const pathKeySuffix = key => String(Number.isFinite(Number(key)) ? Number(key) : key).replace(/\W/g, '_');
const percentFraction = p => +(chNum(p, 'percentiles.percents') / 100).toFixed(4);
const SINGLE_BUCKET_TYPES = new Set([
  'filter',
  'missing',
  'nested',
  'reverse_nested',
  'sampler',
  'diversified_sampler'
]);
/*
 * Ce que désigne un chemin sur un niveau :
 *   sql       l’expression à écrire dans la requête du niveau, qui voit ses alias
 *   inline    la même sans alias, pour la sous-requête qui choisit les premiers groupes
 *   empty     valeur de tri d’un groupe qui peut rester sans valeur : high ou low (voir pathOrder)
 */
function pathTarget(ctx, L, path, loose) {
  const { steps, key, count } = parseAggPath(path);
  const column = suffix => L.metrics.find(m => m.alias === aliasOf([...steps, ...(suffix ? [suffix] : [])].join('_')));
  const fromColumn = (m, element = '') => ({
    sql: `${m.alias}${element}`,
    inline: `${m.render(null)}${element}`,
    empty: m.nullable ? m.empty : undefined,
    nan: m.nan
  });
  if (count) {
    const c = column('doc_count');
    return c ? fromColumn(c) : computedTarget(ctx, L, path, { steps, key, count });
  }
  const keyed = key !== null && column(pathKeySuffix(key));
  if (keyed) return fromColumn(keyed);
  const whole = column();
  if (whole && whole.named && key === null && !loose)
    throw esRefusal(fr`chemin « ${path} » : top_metrics se lit par le nom de sa mesure (${path}[${whole.named}])`);
  if (whole && !whole.percents) return fromColumn(whole);
  if (whole && key !== null) {
    const i = whole.percents.indexOf(percentFraction(key));
    if (i >= 0) return fromColumn(whole, `[${i + 1}]`);
  }
  // Un filtre seul : Elasticsearch trie sur son nombre de documents
  const filterCount = !whole && key === null && column('doc_count');
  if (filterCount) return fromColumn(filterCount);
  return computedTarget(ctx, L, path, { steps, key, count });
}
/*
 * Cible sans colonne sur ce niveau, calculée pour le tri ou le pipeline : un filtre qui porte aussi un regroupement, ou
 * un filtre dans un filtre, ont leur propre requête. Les conditions traversées deviennent celle d’un combinateur -If.
 * Les niveaux et les mesures relus ici sont déjà comptés dans la couverture, là où ils sont vraiment traduits.
 */
function computedTarget(ctx, L, path, { steps, key, count }) {
  if (steps.length === 1 && L.pipes.some(p => p.name === steps[0])) {
    const alias = aliasOf(steps[0]);
    return { sql: alias, inline: alias };
  }
  const stats = { ...ctx.stats };
  ctx.humanOff++;
  try {
    const conds = [];
    let aggs = L.subAggs;
    for (const [i, name] of steps.entries()) {
      const def = aggs[name];
      const type = def && aggType(def);
      if (!type) throw esRefusal(fr`chemin « ${path} » : « ${name} » n’est pas une sous-agrégation de « ${L.name} »`);
      if (METRIC_TYPES.has(type) && i === steps.length - 1 && !count)
        return metricTarget(ctx, L, path, steps.join('_'), type, def[type], key, andJoin(conds));
      if (!SINGLE_BUCKET_TYPES.has(type))
        throw esRefusal(
          fr`chemin « ${path} » : « ${name} » (${type}) ne se traverse pas, seulement les regroupements à un seul groupe (filter, missing, nested…)`
        );
      conds.push(...buildLevel(ctx, name, { [type]: def[type] }).where);
      aggs = aggChildren(def);
    }
    if (key !== null && !count)
      throw esRefusal(fr`chemin « ${path} » : « ${steps.at(-1)} » ne se lit que par son nombre de documents`);
    const c = andJoin(conds);
    const sql = c ? `countIf(${c})` : 'count()';
    return { sql, inline: sql, computed: true };
  } finally {
    ctx.humanOff--;
    Object.assign(ctx.stats, stats);
  }
}
function metricTarget(ctx, L, path, name, type, body, key, cond) {
  // Elasticsearch calcule le centile ou le rang demandé, même absent de la liste de la mesure
  const list = { percentiles: 'percents', percentile_ranks: 'values' }[type];
  const source = list && key !== null ? { ...body, [list]: [Number(key)] } : body;
  const metrics = metricDef(ctx, name, type, source, L);
  const single = metrics.length === 1 && (!list || key !== null);
  const m = single
    ? metrics[0]
    : metrics.find(x => key !== null && x.alias === aliasOf(`${name}_${pathKeySuffix(key)}`));
  if (!m) throw esRefusal(fr`chemin « ${path} » : la mesure ${type} se lit par l’une de ses valeurs (nom.clé)`);
  const sql = `${m.render(cond, true)}${type === 'percentiles' ? '[1]' : ''}`;
  return { sql, inline: sql, computed: true, empty: cond || m.nullable ? m.empty : undefined, nan: m.nan };
}
function resolveBucketsPath(ctx, L, path) {
  const p = String(path);
  if (p === '_count') return 'doc_count';
  if (p === '_key') return L.keys.length ? L.keys[L.keys.length - 1].alias : 'NULL';
  return pathTarget(ctx, L, p).sql;
}
/*
 * Sens d’un tri sur un chemin. Elasticsearch 8 et suivants classent les groupes par Double.compare : un groupe sans valeur
 * vaut NaN ou +∞ (avg, min, centile : high), en tête d’un tri décroissant, ou −∞ (max : low), en tête d’un tri croissant.
 * ClickHouse place NULL et NaN en dernier, sauf avec NULLS FIRST. Elasticsearch 7.17 mettait NaN en dernier dans les deux sens.
 * bucket_sort lit ces valeurs comme des trous : voir bucketStage.
 */
function pathOrder(target, dir, sql) {
  const first = (target.empty === 'high' && dir === 'desc') || (target.empty === 'low' && dir === 'asc');
  return `${sql} ${dir.toUpperCase()}${first ? ' NULLS FIRST' : ''}`;
}
// Nombre de groupes que chaque shard propose : shard_size, ou une fois et demie la taille demandée, plus dix
const shardSize = (size, body) =>
  body.shard_size === undefined ? Math.floor(size * 1.5) + 10 : Math.max(size, chInt(body.shard_size, 'shard_size'));
/*
 * Tri décroissant sur une mesure qui peut manquer (NaN) : Elasticsearch choisit en deux temps. Chaque shard garde ses
 * shard_size meilleurs groupes, ceux sans valeur en dernier ; la réunion les remet en tête. Au-delà de shard_size groupes,
 * le top N est donc fait de groupes qui ont une valeur. Rend le tri concerné, ou null.
 *
 * Exception relevée sur les versions 8.19 et 9.5 : un terms qui n’est sous aucune autre agrégation et porte sur un champ
 * keyword, sans valeur de remplacement, garde les groupes sans valeur en tête dès le shard.
 */
const emptyGroups = (ctx, L) => (L.top && L.ordinals ? null : emptyOrder(ctx, L));
function emptyOrder(ctx, L) {
  if (!L.limitable || L.size === null || !L.shard) return null;
  return L.order.find(x => {
    const t = x.dir === 'desc' && !x.raw && !x.by.startsWith('_') ? pathTarget(ctx, L, x.by) : null;
    return t && t.nan && t.empty === 'high';
  });
}
const nullsLast = list => list.map(x => x.replace(/ NULLS FIRST$/, ''));
function noteEmptyGroups(ctx, L) {
  const o = emptyOrder(ctx, L);
  if (!o) return;
  ctx.notes.add(
    'info',
    fr`Groupes sans valeur en tête du tri (${L.name})`,
    L.top && L.ordinals
      ? fr`Un groupe sans aucune valeur pour ${o.by} sort en premier, comme dans Elasticsearch 8 et 9 ; la version 7 le met en dernier. Pour écarter ces groupes, filtrez les documents qui ont le champ.`
      : fr`Un groupe sans aucune valeur pour ${o.by} sort en premier, comme dans Elasticsearch 8 et 9 ; la version 7 le met en dernier. Au-delà de ${L.shard} groupes (shard_size), ceux qui ont une valeur passent d’abord. Pour écarter les autres, filtrez les documents qui ont le champ.`
  );
}
// Accepte les trois écritures d’Elasticsearch : "champ", { champ: "desc" } et { champ: { order: "desc" } }
function parseOrder(order, def) {
  if (!order) return def;
  const arr = Array.isArray(order)
    ? order
    : typeof order === 'string'
      ? [order]
      : Object.entries(order).map(([k, v]) => ({ [k]: v }));
  return arr.map(o => {
    if (typeof o === 'string') return { by: o === '_term' ? '_key' : o, dir: 'asc' };
    const k = Object.keys(o)[0];
    const dir = String(isObj(o[k]) ? o[k].order || 'asc' : o[k]).toLowerCase();
    if (dir !== 'asc' && dir !== 'desc') throw esRefusal(fr`sens de tri inconnu pour ${k} : ${JSON.stringify(o[k])}`);
    return { by: k === '_term' ? '_key' : k, dir };
  });
}
// terms, multi_terms et histogrammes : Elasticsearch départage toujours les égalités par clé croissante, même avec un order explicite
const withKeyTiebreak = order => (order.some(o => o.by === '_key') ? order : [...order, { by: '_key', dir: 'asc' }]);
// Elasticsearch écrit les bornes d’une plage comme des doubles Java : 100 devient « 100.0 »
export function javaDouble(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return String(v);
  return Number.isInteger(n) && Math.abs(n) < 1e7 ? `${n}.0` : String(n);
}
/*
 * Groupes définis par des conditions (range, date_range, ip_range, filters).
 *
 * Elasticsearch renvoie un groupe par condition, même vide. La requête du niveau lui-même les calcule donc
 * par agrégation conditionnelle (bucketsQuery) : un countIf par condition, en une passe, sans rien construire
 * pour chaque ligne. La clé ci-dessous ne sert que lorsque le niveau est le parent d’un autre regroupement
 * ou porte un pipeline : un multiIf si une ligne n’appartient qu’à un groupe, sinon un arrayJoin qui la
 * recopie dans chacun de ses groupes.
 */
function setBuckets(L, alias, items, disjoint) {
  L.buckets = items;
  const names = `[${items.map(i => chStr(i.key)).join(', ')}]`;
  if (disjoint) {
    L.keys.push({ sql: `multiIf(${items.map(i => `${i.cond}, ${chStr(i.key)}`).join(', ')}, '')`, alias });
    L.keyWhere = `${alias} != ''`;
  } else
    L.keys.push({
      sql: `arrayJoin(arrayFilter(x -> x != '', [${items.map(i => `if(${i.cond}, ${chStr(i.key)}, '')`).join(', ')}]))`,
      alias
    });
  L.order = [{ by: `indexOf(${names}, ${alias})`, dir: 'asc', raw: true }];
}
function buildLevel(ctx, name, def) {
  const type = aggType(def);
  const body = def[type] || {};
  const L = {
    name,
    type,
    keys: [],
    where: [],
    having: [],
    order: [
      { by: '_count', dir: 'desc' },
      { by: '_key', dir: 'asc' }
    ],
    size: null,
    limitable: false,
    top: !(ctx.levelAncestors || []).length,
    fill: null,
    global: false,
    metrics: [],
    pipes: [],
    windows: []
  };
  // Un regroupement qui porte le nom de son propre champ (service: terms service) ne masque rien : pas de suffixe
  const ownColumn =
    typeof body.field === 'string' &&
    !body.script &&
    body.missing === undefined &&
    /^(terms|significant_terms|rare_terms|significant_text)$/.test(type) &&
    !isArrayField(ctx, body.field)
      ? mapField(ctx, body.field)
      : null;
  // Un booléen n’a que deux valeurs : sans coupe possible, le groupe « Autre » n’existe jamais
  const twoValues =
    typeof body.field === 'string' &&
    !body.script &&
    (body.size ?? 10) >= (body.missing === undefined ? 2 : 3) &&
    (fieldType(ctx, body.field) || {}).kind === 'bool';
  const other = (!twoValues && ctx.view && ctx.view.other && ctx.view.other[name]) || null;
  // La clé d’un groupe « Autre » n’est plus la colonne : elle ne peut pas en garder le nom
  const A =
    ownColumn !== null && ownColumn === chIdent(rawAlias(name))
      ? other
        ? chIdent(`${rawAlias(name)}_groupe`)
        : ownColumn
      : aliasOf(name);
  if (other) L.other = other;
  const incl = (k, inc, neg) => {
    if (inc === undefined) return;
    let c;
    if (typeof inc === 'string') c = `match(${k}, ${chStr('^(?:' + inc + ')$')})`;
    else if (Array.isArray(inc)) c = `${k} IN (${inc.map(chVal).join(', ')})`;
    else if (isObj(inc) && inc.num_partitions)
      c = `cityHash64(${k}) % ${chInt(inc.num_partitions, 'num_partitions')} = ${chInt(inc.partition || 0, 'partition')}`;
    // Les documents sans le champ sont déjà écartés du regroupement : la négation simple suffit
    if (c) L.picked = (L.picked || []).concat(neg ? negateWith(c, false) : c);
  };
  switch (type) {
    case 'terms':
    case 'significant_terms':
    case 'rare_terms':
    case 'significant_text': {
      // Destination d’une carte de flux : Kibana regroupe sur le texte « latitude, longitude » du point
      const point =
        body.script &&
        /^doc\[(['"])([^'"]+)\1\]\.value\.toString\(\)$/.exec(String(body.script.source || body.script).trim());
      let k =
        point && isPoint(ctx, point[2])
          ? (p => `concat(toString(${p}.2), ', ', toString(${p}.1))`)(mapField(ctx, point[2]))
          : body.script
            ? painlessToSQL(ctx, body.script.source || body.script, {
                mode: 'expr',
                params: (body.script && body.script.params) || {}
              }).sql
            : mapField(ctx, body.field);
      if (body.field && !ctx.runtime[String(body.field).replace(/\.keyword$/, '')]) groupColumn(ctx, body.field);
      const computed = !!body.script || !!ctx.runtime[String(body.field || '').replace(/\.keyword$/, '')];
      const colType = computed ? null : fieldType(ctx, body.field);
      // Absence qui ne se lit pas comme un NULL : chaîne vide (empty_as_missing), clé absente d’un attribut
      const attrAbsent = colType && colType.absence && !colType.nullable ? colType.absence : null;
      const absent = emptyIsMissing(ctx, colType) ? `${k} = ''` : attrAbsent;
      if (colType && colType.array) {
        if (body.missing === undefined) L.list = k;
        // Champ multivalué : un document compte dans le groupe de chacune de ses valeurs ; un tableau vide ne compte nulle part
        k =
          body.missing !== undefined
            ? `arrayJoin(if(empty(${k}), [${chVal(body.missing)}], ${k}))`
            : `arrayJoin(${orNull(body, k, k)})`;
      } else if (body.missing !== undefined)
        k = absent
          ? `if(${absent}, ${valueFor(ctx, body.field, body.missing)}, ${k})`
          : `ifNull(${k}, ${chVal(body.missing)})`;
      else if (body.missing_bucket && attrAbsent) k = `if(${attrAbsent}, NULL, ${k})`;
      else if (body.missing_bucket && absent) k = `nullIf(${k}, '')`;
      L.keys.push({
        sql: k,
        alias: A,
        text: !!colType && colType.kind === 'string',
        ranked: body.script ? null : collation(ctx, body.field)
      });
      // Elasticsearch ne crée pas de groupe pour les documents qui n’ont pas le champ,
      // sauf missing_bucket (source d’un composite), qui les réunit sous une clé null
      if (body.missing === undefined && !body.missing_bucket) {
        // Un champ runtime qui émet toujours une valeur n’a pas besoin de ce filtre
        const rtField = body.script ? null : ctx.runtime[String(body.field || '').replace(/\.keyword$/, '')];
        if (point && isPoint(ctx, point[2])) L.where.push(located(ctx, point[2]));
        else if (body.script || (rtField ? rtField.nullable !== false : fieldMayBeNull(ctx, body.field)))
          L.where.push(`isNotNull(${k})`);
        else if (attrAbsent) L.where.push(colType.presence);
        else if (absent) L.where.push(`${k} != ''`);
      }
      incl(k, body.include, false);
      incl(k, body.exclude, true);
      L.where.push(...(L.picked || []));
      if (type === 'rare_terms') {
        L.having.push(`doc_count <= ${chInt(body.max_doc_count || 1, 'max_doc_count')}`);
        L.order = [
          { by: '_count', dir: 'asc' },
          { by: '_key', dir: 'asc' }
        ];
        ctx.stats.ok++;
        H(ctx, 'groups', fr`valeurs rares de ${body.field}`);
      } else {
        L.size = body.size !== undefined ? chInt(body.size, 'terms.size') : 10;
        L.shard = shardSize(L.size, body);
        const typed = colType ? colType.kind : null;
        L.ordinals =
          type === 'terms' &&
          !computed &&
          !['int', 'float', 'decimal', 'date', 'bool'].includes(typed) &&
          body.missing === undefined &&
          body.execution_hint !== 'map';
        // Tous les groupes d’un booléen tiennent dans la taille demandée : rien à couper
        if (twoValues && ctx.view) L.size = null;
        L.limitable = true;
        L.order = withKeyTiebreak(parseOrder(body.order, L.order));
        if ((body.min_doc_count || 1) > 1) L.having.push(`doc_count >= ${chInt(body.min_doc_count, 'min_doc_count')}`);
        if (body.min_doc_count === 0)
          ctx.notes.add(
            'warn',
            'min_doc_count: 0',
            fr`Les valeurs sans document ne peuvent pas apparaître via GROUP BY : il faudrait une jointure avec la liste des valeurs attendues.`
          );
        const score = type === 'significant_terms' ? significance(ctx, name, k, A, body) : null;
        if (score) {
          L.order = [
            { by: score, dir: 'desc', raw: true, score: true },
            { by: A, dir: 'asc', raw: true }
          ];
          L.having = [`count() >= ${chInt(body.min_doc_count ?? 3, 'min_doc_count')}`, `${score} > 0`];
          ctx.stats.ok++;
        } else if (type !== 'terms') {
          ctx.stats.approx++;
          ctx.notes.add(
            'warn',
            fr`${type} approximé`,
            fr`Le score de significativité n’est pas calculé : regroupement simple par fréquence.`
          );
        } else ctx.stats.ok++;
        H(ctx, 'groups', fr`par ${body.field || 'script'} (${L.size} premiers)`);
      }
      break;
    }
    case 'multi_terms': {
      (body.terms || []).forEach(t => {
        const ct = fieldType(ctx, t.field);
        const given = t.missing === undefined ? undefined : valueFor(ctx, t.field, t.missing);
        const bins = binned(ctx, t, mapField(ctx, t.field), given);
        const absent =
          given === undefined || bins.array
            ? null
            : emptyIsMissing(ctx, ct)
              ? `${bins.sql} = ''`
              : ct && !ct.nullable && ct.absence
                ? ct.absence
                : null;
        // Champ multivalué : un groupe par combinaison de valeurs, comme dans terms
        const k = bins.array ? `arrayJoin(${bins.sql})` : absent ? `if(${absent}, ${given}, ${bins.sql})` : bins.sql;
        groupColumn(ctx, t.field);
        L.keys.push({
          sql: k,
          alias: aliasOf(`${name}_${t.field}`),
          text: !!ct && ct.kind === 'string',
          ranked: collation(ctx, t.field)
        });
        // Comme terms : un document sans l’un des champs ne forme pas de groupe
        const rt = ctx.runtime[String(t.field).replace(/\.keyword$/, '')];
        if (given !== undefined) return;
        if (rt ? rt.nullable !== false : fieldMayBeNull(ctx, t.field)) L.where.push(`isNotNull(${k})`);
        else if (ct && ct.presence) L.where.push(ct.presence);
        else if (emptyIsMissing(ctx, ct)) L.where.push(`${k} != ''`);
      });
      L.size = body.size !== undefined ? chInt(body.size, 'multi_terms.size') : 10;
      if ((body.min_doc_count || 1) > 1) L.having.push(`doc_count >= ${chInt(body.min_doc_count, 'min_doc_count')}`);
      L.shard = shardSize(L.size, body);
      L.limitable = true;
      L.order = withKeyTiebreak(parseOrder(body.order, L.order));
      ctx.stats.ok++;
      H(ctx, 'groups', fr`par ${(body.terms || []).map(t => t.field).join(' + ')} (${L.size} premiers)`);
      break;
    }
    case 'date_histogram':
    case 'auto_date_histogram': {
      const f = fieldAs(ctx, body.field, 'date');
      const old = mayPredate(ctx, body.field, f);
      const tz = body.time_zone;
      const tzA = tzArg(ctx.cfg, tz);
      let ci = body.calendar_interval || (body.interval && CAL[body.interval] ? body.interval : null);
      let fi = body.fixed_interval || (!ci && body.interval) || null;
      if (type === 'auto_date_histogram') {
        ci = 'hour';
        ctx.stats.approx++;
        ctx.notes.add(
          'warn',
          'auto_date_histogram',
          fr`L’intervalle automatique (${body.buckets || 10} tranches) est fixé à l’heure : ajustez selon la période.`
        );
      } else ctx.stats.ok++;
      // bucket(x) : début de la tranche qui contient x, pour la colonne comme pour les bornes de extended_bounds
      let bucket, step, hum;
      // Un intervalle qu’Elasticsearch refuse ne devient pas une tranche d’une heure en silence
      if (body.calendar_interval && !CAL[ci])
        throw esRefusal(
          fr`intervalle calendaire inconnu : ${JSON.stringify(body.calendar_interval)} (minute, hour, day, week, month, quarter, year ou 1m, 1h, 1d, 1w, 1M, 1q, 1y)`
        );
      // Tableau de bord Grafana : l’intervalle vient du tableau de bord ($__interval), rendu en secondes par le plugin ClickHouse
      const autoStep = !(ctx.opts && ctx.opts.grafana) && ctx.view && ctx.view.auto && ctx.view.auto[name];
      const dashboardIv =
        !!(ctx.opts && ctx.opts.grafana) &&
        [body.fixed_interval, body.interval, body.calendar_interval].some(
          x => isParamMark(x) && /^\$__interval(_ms)?$/.test(paramSource(ctx, x))
        );
      if (dashboardIv) {
        [body.fixed_interval, body.interval, body.calendar_interval]
          .filter(isParamMark)
          .forEach(x => consumeParam(ctx, x));
        bucket = x => `toStartOfInterval(${x}, INTERVAL $__interval_s SECOND${tzA})`;
        step = 'INTERVAL $__interval_s SECOND';
        hum = fr`par intervalle du tableau de bord`;
        L.rateInfo = { kind: 'dashboard' };
      } else if (autoStep) {
        const zone = zoneOf(ctx.cfg, tz);
        const pas = autoStep.min ? `pas_${autoStep.min}` : 'pas';
        ctx.constants.set(pas, autoStepSQL(ctx, tz, autoStep.min));
        // Heures et jours repartent de minuit dans le fuseau affiché
        bucket = x =>
          !zone || zone === 'UTC'
            ? `toStartOfInterval(${x}, toIntervalSecond(${pas})${tzA})`
            : `multiIf(${pas} < 3600, toStartOfInterval(${x}, toIntervalSecond(${pas})${tzA}), ${pas} = 86400, toStartOfDay(${x}${tzA}), toStartOfInterval(${x}, toIntervalHour(greatest(1, intDiv(${pas}, 3600)))${tzA}))`;
        step = `toIntervalSecond(${pas})`;
        hum = fr`par tranche dont la durée suit la période`;
        L.rateInfo = { kind: 'auto' };
      } else if (ci && CAL[ci]) {
        const [fn, unit, every] = CAL[ci];
        const zone = zoneOf(ctx.cfg, tz);
        bucket =
          old && !/^(MINUTE|HOUR)$/.test(unit)
            ? x => (unit === 'DAY' ? `toDateTime64(${oldStart(unit, x, zone)}, 3${tzA})` : oldStart(unit, x, zone))
            : old === 'known' && (zone || 'UTC') === 'UTC'
              ? x => `toStartOfInterval(${x}, toIntervalMillisecond(${unit === 'HOUR' ? 3600000 : 60000})${tzA})`
              : x => `${fn}(${x}${tzA})`;
        step = `INTERVAL 1 ${unit}`;
        hum = fr`par ${every}`;
        L.rateInfo = { kind: 'calendar', unit };
      } else {
        const m = /^(\d+)(ms|s|m|h|d)$/.exec(String(fi || '1h'));
        if (!m) throw esRefusal(fr`intervalle fixe inconnu : ${JSON.stringify(fi)} (unités ms, s, m, h, d)`);
        let n = +m[1],
          u = m[2];
        hum = fr`par tranche de ${n} ${FIXED_LABEL[u]}`;
        // toStartOfInterval repart de minuit pour les heures ; Elasticsearch aligne les tranches sur l’epoch.
        // Un nombre d’heures qui ne divise pas 24 s’écrit donc en minutes, alignées sur l’epoch.
        if (u === 'h' && 24 % n !== 0) {
          n *= 60;
          u = 'm';
        }
        const ms = n * { ms: 1, s: 1000, m: 60000, h: 3600000, d: 86400000 }[u];
        // À la milliseconde, ClickHouse arrondit aussi avant 1970, mais sans tenir compte du fuseau
        bucket =
          old === 'known' && (zoneOf(ctx.cfg, tz) || 'UTC') === 'UTC'
            ? x => `toStartOfInterval(${x}, toIntervalMillisecond(${ms})${tzA})`
            : x => `toStartOfInterval(${x}, INTERVAL ${n} ${FIXED_UNIT[u]}${tzA})`;
        step = `INTERVAL ${n} ${FIXED_UNIT[u]}`;
        L.rateInfo = { kind: 'fixed', seconds: n * { ms: 0.001, s: 1, m: 60, h: 3600, d: 86400 }[u] };
      }
      const plain = bucket;
      let shift = '';
      // offset : les tranches commencent plus tard (ou plus tôt) ; la clé est le début décalé de la tranche
      const off = body.offset ? /^([+-]?)(\d+)(ms|s|m|h|d)$/.exec(String(body.offset)) : null;
      if (body.offset && !off) throw esRefusal(fr`offset inconnu : ${JSON.stringify(body.offset)}`);
      if (off) {
        const base = plain,
          by = `INTERVAL ${off[2]} ${FIXED_UNIT[off[3]]}`,
          [minus, plus] = off[1] === '-' ? ['+', '-'] : ['-', '+'];
        shift = ` ${plus} ${by}`;
        bucket = x => `${base(`${x} ${minus} ${by}`)}${shift}`;
      }
      const bins = binned(ctx, body, f, body.missing === undefined ? undefined : dateBoundSQL(ctx, body.missing, tz));
      // Un document sans cette date n’a pas de tranche : ClickHouse en ferait une, de clé NULL
      if (bins.present) L.where.push(bins.present);
      // hard_bounds : les tranches de la borne basse à la borne haute, celle-ci non comprise ; l’offset n’y change rien
      const hard = body.hard_bounds || {};
      const inside = x =>
        andJoin([
          hard.min === undefined ? null : `${x} >= ${plain(dateBoundSQL(ctx, hard.min, tz))}`,
          hard.max === undefined ? null : `${x} < ${plain(dateBoundSQL(ctx, hard.max, tz))}`
        ]);
      const limited = hard.min !== undefined || hard.max !== undefined;
      const key = bins.key(bucket, limited && bins.array ? inside : null);
      // Sans offset, la date elle-même se compare aux bornes : ClickHouse écarte alors des blocs par la clé de tri
      if (limited && !bins.array) L.where.push(inside(off ? key : bins.sql));
      // Semaine, mois, trimestre et année donnent une clé de type Date ; les autres intervalles, un DateTime
      L.keys.push({
        sql: key,
        alias: A,
        date: {
          asDate:
            !dashboardIv &&
            !off &&
            !!(ci && CAL[ci]) &&
            /^(toMonday|toStartOfMonth|toStartOfQuarter|toStartOfYear)$/.test(CAL[ci][0]),
          old: !!old,
          zone: zoneOf(ctx.cfg, tz)
        }
      });
      Object.assign(L.rateInfo, { key: A, step });
      L.order = withKeyTiebreak(parseOrder(body.order, [{ by: '_key', dir: 'asc' }]));
      if ((body.min_doc_count || 0) === 0) {
        L.fill = step;
        // extended_bounds étend la série de tranches au-delà des données (Kibana y met la période affichée)
        const eb = body.extended_bounds || {};
        const edge = v => (v === undefined || v === null ? null : plain(dateBoundSQL(ctx, v, tz)) + shift);
        fillReach(ctx, L, name, f, key, eb, edge, step);
      } else if (body.min_doc_count > 1) L.having.push(`doc_count >= ${chInt(body.min_doc_count, 'min_doc_count')}`);
      H(ctx, 'groups', hum);
      break;
    }
    case 'histogram': {
      const f = fieldAs(ctx, body.field, 'num');
      const auto = (ctx.view && ctx.view.steps && ctx.view.steps[name]) || null;
      const iv = auto ? numberStep(ctx, name, f, auto) : chNum(body.interval || 1, 'histogram.interval');
      const off = chNum(body.offset || 0, 'histogram.offset');
      const bucket = x => (off ? `floor((${x} - ${off}) / ${iv}) * ${iv} + ${off}` : `floor(${x} / ${iv}) * ${iv}`);
      const bins = binned(
        ctx,
        body,
        f,
        body.missing === undefined ? undefined : chNum(body.missing, 'histogram.missing')
      );
      if (bins.present) L.where.push(bins.present);
      // hard_bounds : les tranches dont le début, offset non compris, est entre les bornes
      const hard = body.hard_bounds || {};
      const inside = x =>
        andJoin([
          hard.min === undefined ? null : `${x} >= ${chNum(hard.min, 'hard_bounds.min')}`,
          hard.max === undefined ? null : `${x} <= ${chNum(hard.max, 'hard_bounds.max')}`
        ]);
      const limited = hard.min !== undefined || hard.max !== undefined;
      const start = x => (off ? `${x} - ${off}` : x);
      const key = bins.key(bucket, limited && bins.array ? k => inside(start(k)) : null);
      if (limited && !bins.array) L.where.push(inside(start(key)));
      L.keys.push({ sql: key, alias: A });
      L.order = withKeyTiebreak(parseOrder(body.order, [{ by: '_key', dir: 'asc' }]));
      if ((body.min_doc_count || 0) === 0) {
        L.fill = String(iv);
        const eb = body.extended_bounds || {};
        const edge = v => (v === undefined || v === null ? null : bucket(chNum(v, 'extended_bounds')));
        fillReach(ctx, L, name, f, key, eb, edge, iv);
      } else if (body.min_doc_count > 1) L.having.push(`doc_count >= ${chInt(body.min_doc_count, 'min_doc_count')}`);
      ctx.stats.ok++;
      H(ctx, 'groups', fr`par tranches de ${iv} sur ${body.field}`);
      break;
    }
    case 'range':
    case 'date_range':
    case 'ip_range': {
      const f =
        type === 'ip_range' ? mapField(ctx, body.field) : fieldAs(ctx, body.field, type === 'range' ? 'num' : 'date');
      const tz = body.time_zone;
      const bound = v => {
        if (type !== 'date_range') return ip ? ip.literal(v) : chVal(v);
        return dateBoundSQL(ctx, v, tz);
      };
      const sixes = (body.ranges || []).some(r => [r.from, r.to, r.mask].some(v => /:/.test(String(v))));
      const ip = type === 'ip_range' ? ipColumn(ctx, body.field, sixes ? 6 : 4, true) : null;
      const bins = binned(
        ctx,
        body,
        f,
        body.missing === undefined
          ? undefined
          : type === 'date_range'
            ? dateBoundSQL(ctx, body.missing, tz)
            : chVal(body.missing)
      );
      const read = x => (ip ? ip.read(x) : x);
      // Clé par défaut d’une plage numérique : Elasticsearch écrit ses bornes comme des doubles (« *-100.0 »)
      const edge = v => (v === undefined || v === null ? '*' : type === 'range' ? javaDouble(v) : v);
      const items = sortedRanges(body.ranges || [], type).map(r => {
        const key = r.key || (r.mask ? r.mask : `${edge(r.from)}-${edge(r.to)}`);
        let cond;
        if (r.mask) {
          const net = parseCIDR(r.mask);
          if (!net) throw esRefusal(fr`ip_range : « ${r.mask} » n’est pas un réseau (adresse/préfixe)`);
          cond = bins.any(x => `${read(x)} BETWEEN ${ip.literal(net.first)} AND ${ip.literal(net.last)}`);
        } else {
          const edges = [
            [r.from, '>='],
            [r.to, '<']
          ].filter(([v]) => v !== undefined && v !== null);
          // Sans borne : tous les documents qui ont une valeur
          cond = edges.length
            ? bins.any(x => edges.map(([v, op]) => `${read(x)} ${op} ${bound(v)}`).join(' AND '))
            : bins.present || (bins.array ? `notEmpty(${bins.sql})` : '1');
        }
        return { key, cond };
      });
      if (type === 'date_range' && (body.ranges || []).some(r => !r.key))
        ctx.notes.add(
          'warn',
          fr`Clé de plage de dates`,
          fr`Sans « key », Elasticsearch nomme une plage d’après ses bornes mises au format du champ. La traduction reprend les bornes telles qu’écrites : donnez une clé explicite à chaque plage pour garder le même nom.`
        );
      // Plages numériques qui ne se chevauchent pas : une ligne appartient à une seule plage
      const numeric =
        type === 'range' &&
        (body.ranges || []).every(r =>
          [r.from, r.to].every(v => v === undefined || v === null || typeof v === 'number')
        );
      const sorted = numeric
        ? (body.ranges || [])
            .slice()
            .sort(
              (a, b) =>
                (a.from === undefined || a.from === null ? -Infinity : a.from) -
                (b.from === undefined || b.from === null ? -Infinity : b.from)
            )
        : [];
      const disjoint =
        !bins.array &&
        numeric &&
        sorted.every(
          (r, i) =>
            i === 0 ||
            (sorted[i - 1].to !== undefined &&
              sorted[i - 1].to !== null &&
              r.from !== undefined &&
              r.from !== null &&
              r.from >= sorted[i - 1].to)
        );
      setBuckets(L, A, items, disjoint);
      ctx.stats.ok++;
      H(ctx, 'groups', fr`par plages de ${body.field}`);
      break;
    }
    case 'filters': {
      ctx.humanOff++;
      const entries = Array.isArray(body.filters)
        ? body.filters.map((q, i) => [String(i), q])
        : // Elasticsearch range les filtres nommés par leur nom, quel que soit l’ordre de la requête
          Object.entries(body.filters || {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      const items = entries.map(([k, q]) => ({ key: k, cond: tq(ctx, q) || '1' }));
      if (body.other_bucket || body.other_bucket_key)
        items.push({
          key: body.other_bucket_key || '_other_',
          cond: (any => (any === null ? 'false' : negate(ctx, any)))(orJoin(items.map(i => i.cond)))
        });
      ctx.humanOff--;
      setBuckets(L, A, items, false);
      H(ctx, 'groups', fr`par filtres (${items.map(i => i.key).join(', ')})`);
      break;
    }
    case 'filter': {
      ctx.humanOff++;
      const c = tq(ctx, body);
      ctx.humanOff--;
      if (c) L.where.push(c);
      H(ctx, 'groups', fr`sous-ensemble « ${name} »`);
      break;
    }
    case 'missing': {
      const f = mapField(ctx, body.field);
      const colType = fieldType(ctx, body.field);
      if (!colType) absenceGap(ctx, body.field);
      // « Sans le champ » : tableau vide, chaîne vide selon la convention, ou NULL
      if (colType && colType.array) L.where.push(`empty(${f})`);
      else if (colType && colType.absence) L.where.push(colType.absence);
      else if (emptyIsMissing(ctx, colType)) L.where.push(`${f} = ''`);
      else L.where.push(`isNull(${f})`);
      if (colType && !colType.array && !colType.nullable && !colType.absence && !emptyIsMissing(ctx, colType)) {
        ctx.stats.approx++;
        ctx.notes.add(
          'warn',
          fr`missing sur ${body.field}`,
          fr`La colonne n’est pas Nullable : un champ absent y prend la valeur par défaut, isNull() n’est donc jamais vrai. Si la chaîne vide représente l’absence, activez clickhouse.empty_as_missing.`
        );
      } else ctx.stats.ok++;
      H(ctx, 'groups', fr`${body.field} absent`);
      break;
    }
    case 'global': {
      L.global = true;
      ctx.stats.ok++;
      ctx.notes.add(
        'info',
        fr`Agrégation global`,
        fr`Cette branche ignore le filtre de la requête principale, comme dans Elasticsearch.`
      );
      break;
    }
    case 'sampler':
    case 'diversified_sampler':
      ctx.stats.approx++;
      ctx.notes.add(
        'info',
        fr`${type} ignoré`,
        fr`Pour échantillonner, ajoutez SAMPLE 0.1 si la table déclare une clé d’échantillonnage (SAMPLE BY).`
      );
      break;
    case 'nested':
    case 'reverse_nested':
      ctx.stats.approx++;
      ctx.notes.add(
        'warn',
        fr`Agrégation ${type}`,
        fr`Les objets nested deviennent des tableaux : utilisez ARRAY JOIN sur la colonne concernée pour agréger par élément.`
      );
      break;
    case 'composite': {
      (body.sources || []).forEach(src => {
        const sn = Object.keys(src)[0];
        const st = Object.keys(src[sn])[0];
        const sb = src[sn][st];
        const sub = buildLevel(ctx, sn, { [st]: sb });
        const desc = String(sb.order || 'asc').toLowerCase() === 'desc';
        // Clé null (missing_bucket) : en tête en ordre croissant, en queue en ordre décroissant, sauf missing_order
        const nullable = !!sb.missing_bucket;
        const nullsFirst = sb.missing_order === 'first' || (sb.missing_order !== 'last' && !desc);
        sub.keys.forEach(k => L.keys.push(Object.assign({ source: sn, desc, nullable, nullsFirst }, k)));
        L.where.push(...sub.where);
      });
      L.composite = true;
      ctx.stats.ok++;
      if (ctx.cfg.clickhouse.composite_mode === 'stream') {
        // Export complet : une seule requête, sans page ni tri, que le client lit en flux
        L.size = null;
        L.order = [];
        if (body.after)
          ctx.notes.add(
            'warn',
            fr`composite : after ignoré`,
            fr`En mode stream (clickhouse.composite_mode), la requête renvoie tous les groupes d’un coup : le client ne doit plus boucler sur after_key.`
          );
        ctx.notes.add(
          'opt',
          fr`composite → export en une requête`,
          fr`La pagination composite existe parce qu’Elasticsearch ne renvoie pas un nombre illimité de groupes. ClickHouse les diffuse en flux : une seule lecture de la table au lieu d’une par page. Pour un très grand nombre de groupes, fixez max_bytes_before_external_group_by afin que l’agrégation déborde sur disque.`
        );
        break;
      }
      L.size = chInt(body.size || 10, 'composite.size');
      L.order = L.keys.map(k => ({
        by: `${keyRank(k)} ${k.desc ? 'DESC' : 'ASC'}${k.nullable && k.nullsFirst ? ' NULLS FIRST' : ''}`,
        raw: true
      }));
      if (body.after) L.where.push(compositeCursor(L.keys, body.after));
      ctx.notes.add(
        'info',
        fr`composite → pagination par curseur`,
        fr`La page suivante se lit en passant les dernières clés dans after. Le curseur est une condition WHERE écrite clé par clé, que ClickHouse peut confronter à la clé de tri de la table (une comparaison de tuples ne le permet pas).`
      );
      ctx.notes.add(
        'opt',
        fr`composite : une lecture par page`,
        fr`Chaque page relit et regroupe les lignes situées après le curseur. Pour parcourir tous les groupes, clickhouse.composite_mode: stream produit une seule requête sans pagination. Si les sources suivent l’ordre de la clé de tri de la table, le curseur écarte d’emblée les blocs déjà parcourus, et optimize_aggregation_in_order = 1 laisse ClickHouse regrouper au fil de la lecture.`
      );
      break;
    }
    case 'geohash_grid':
    case 'geohex_grid':
    case 'geotile_grid': {
      const f = mapField(ctx, body.field);
      const p = body.precision;
      const key =
        type === 'geotile_grid'
          ? geotile(f, chInt(p === undefined ? 7 : p, 'precision'))
          : type === 'geohash_grid'
            ? `geohashEncode(${f}.1, ${f}.2, ${chInt(p === undefined ? 5 : p, 'precision')})`
            : `h3ToString(geoToH3(${f}.2, ${f}.1, ${chInt(p === undefined ? 6 : p, 'precision')}))`;
      if (type === 'geohex_grid')
        ctx.notes.add(
          'info',
          'geohex_grid → geoToH3()',
          fr`Même grille hexagonale H3 qu’Elasticsearch. Les arguments de geoToH3 sont (latitude, longitude, précision) depuis ClickHouse 25.5 ; avant, la longitude vient en premier.`
        );
      L.keys.push({ sql: key, alias: A, text: true });
      L.where.push(located(ctx, body.field));
      L.size = chInt(body.size || 10000, 'size');
      L.shard = shardSize(L.size, body);
      L.limitable = true;
      L.order = withKeyTiebreak(L.order);
      if (type === 'geotile_grid') ctx.stats.ok++;
      else {
        ctx.stats.approx++;
        ctx.notes.add(
          'warn',
          type,
          fr`Même découpage que ClickHouse, mais ce regroupement n’a pas été comparé à Elasticsearch : contrôlez-le sur vos données.`
        );
      }
      H(ctx, 'groups', fr`par zone de ${body.field}`);
      break;
    }
    default:
      todo(ctx, fr`agrégation ${type}`, fr`« ${name} » (${type}) n’a pas d’équivalent automatique.`, {
        emit: 'statement',
        kind: type,
        source: { [name]: def }
      });
  }
  // Elasticsearch ne lit _count sur un sous-filtre que dans un pipeline (HTTP 400 dans un tri) : le nombre de documents
  // d’un filtre s’y écrit f ou f.doc_count. La traduction refuse comme lui et indique l’écriture valide.
  for (const o of L.order)
    if (!o.raw && /[>.]_count$/.test(o.by)) {
      const filter = o.by.replace(/[>.]_count$/, '');
      throw esRefusal(
        fr`tri sur « ${o.by} » : Elasticsearch le refuse dans un tri (HTTP 400). Le nombre de documents d’un filtre s’y écrit « ${filter} » ou « ${filter}.doc_count » ; « _count » ne s’écrit que dans un pipeline.`
      );
    }
  // Enfants
  const kids = aggChildren(def);
  L.subAggs = kids;
  L.children = [];
  for (const [cn, cdef] of Object.entries(kids)) {
    const ct = aggType(cdef);
    const cb = cdef[ct] || {};
    if (METRIC_TYPES.has(ct))
      L.metrics.push(...metricDef(ctx, cn, ct, cb, L).map(m => Object.assign(m, { cond: null })));
    else if (PIPE_TYPES.has(ct)) L.pipes.push({ name: cn, type: ct, body: cb });
    else if (ct === 'top_hits') (L.topHits = L.topHits || []), L.topHits.push({ name: cn, body: cb });
    else if (ct === 'filter' && Object.values(aggChildren(cdef)).every(d => METRIC_TYPES.has(aggType(d)))) {
      ctx.humanOff++;
      const c = tq(ctx, cb) || '1';
      ctx.humanOff--;
      // « outer » : condition du groupe quand le niveau est calculé par agrégation conditionnelle (bucketsQuery)
      const within = outer => (outer ? andJoin([c, outer]) : c);
      L.metrics.push({ alias: aliasOf(`${cn}_doc_count`), render: outer => `countIf(${within(outer)})` });
      for (const [mn, md] of Object.entries(aggChildren(cdef))) {
        const mt = aggType(md);
        metricDef(ctx, `${cn}_${mn}`, mt, md[mt] || {}, L).forEach(m =>
          L.metrics.push({ ...m, nullable: true, render: outer => m.render(within(outer), true) })
        );
      }
      ctx.stats.ok++;
      ctx.notes.add(
        'opt',
        fr`Filtre « ${cn} » fusionné`,
        fr`Plutôt qu’une requête de plus, le sous-filtre est calculé dans la même passe grâce aux combinateurs -If (countIf, avgIf…).`
      );
    } else L.children.push({ name: cn, def: cdef });
  }
  return L;
}
/*
 * Curseur d’une agrégation composite : les groupes situés après la clé « after », dans l’ordre des sources.
 * C’est une comparaison lexicographique, écrite branche par branche plutôt qu’en tuples :
 *     k1 > v1  OR  (k1 = v1 AND k2 > v2)  OR  (k1 = v1 AND k2 = v2 AND k3 > v3)  …
 * Cette forme accepte un sens par source (< pour une source décroissante), les clés null de missing_bucket,
 * et laisse ClickHouse utiliser la clé primaire, ce qu’il ne fait pas d’une comparaison de tuples.
 */
function compositeCursor(keys, after) {
  const value = k => after[k.source];
  const isNull = k => value(k) === null || value(k) === undefined;
  const equals = k => (isNull(k) ? `${k.alias} IS NULL` : `${k.alias} = ${cursorValueSQL(k, value(k))}`);
  // Groupes strictement après la valeur du curseur pour cette source, null compris ; null si aucun ne peut l’être
  const beyond = k => {
    if (isNull(k)) return k.nullable && k.nullsFirst ? `${k.alias} IS NOT NULL` : null;
    const at = k.ranked ? k.ranked.value(value(k)) : cursorValueSQL(k, value(k));
    const cmp = `${keyRank(k)} ${k.desc ? '<' : '>'} ${at}`;
    return k.nullable && !k.nullsFirst ? `(${cmp} OR ${k.alias} IS NULL)` : cmp;
  };
  const branches = [];
  keys.forEach((k, i) => {
    const next = beyond(k);
    if (next === null) return;
    const prefix = keys.slice(0, i).map(equals);
    branches.push(prefix.length ? `(${prefix.concat([next]).join(' AND ')})` : next);
  });
  if (!branches.length) return 'false';
  if (branches.length === 1) return branches[0];
  return `(\n         ${branches.join('\n      OR ')}\n  )`;
}
function levelOrder(ctx, L) {
  return L.order
    .map(o => {
      if (o.raw) return o.dir ? `${o.by} ${o.dir.toUpperCase()}` : o.by;
      if (o.by === '_count') return `doc_count ${o.dir.toUpperCase()}`;
      if (o.by === '_key') return L.keys.map(k => `${keyRank(k)} ${o.dir.toUpperCase()}`).join(', ');
      const t = pathTarget(ctx, L, o.by);
      return pathOrder(t, o.dir, t.sql);
    })
    .filter(Boolean);
}
function orderInSub(ctx, L) {
  // Ordre exprimé avec des agrégats, pour les sous-requêtes de restriction
  return L.order.map(o => {
    if (o.raw) return o.dir ? `${o.by} ${o.dir.toUpperCase()}` : o.by;
    if (o.by === '_count') return `count() ${o.dir.toUpperCase()}`;
    if (o.by === '_key') return L.keys.map(k => `${keyRank(k)} ${o.dir.toUpperCase()}`).join(', ');
    const t = pathTarget(ctx, L, o.by);
    return pathOrder(t, o.dir, t.inline);
  });
}
function keyLevels(path) {
  return path.filter(l => l.keys.length);
}
// « x AS x » est inutile, et ClickHouse le refuse quand x est déjà un champ runtime défini par WITH (alias déclaré deux fois)
function selectAs(k) {
  return k.sql === k.alias ? k.sql : `${k.sql} AS ${k.alias}`;
}
// Pipelines qui choisissent ou rangent les groupes : Elasticsearch les applique après le top N du regroupement
const STAGE_PIPES = new Set(['bucket_selector', 'bucket_sort']);
// Pipelines dont les premières tranches n’ont pas de valeur
const LAGGED = new Set(['derivative', 'serial_diff', 'moving_fn', 'moving_avg']);
// Script d’un bucket_script ou d’un bucket_selector, ses variables lues par « read »
function pipeScript(ctx, L, p, read) {
  const { script: sc, buckets_path: bp } = p.body;
  // Un Decimal divisé garde son nombre de décimales dans ClickHouse (1.00 / 3 = 0.33) : le calcul se fait en Float64
  const value = path => (valueTraits(ctx, L, String(path)).decimal ? `toFloat64(${read(path)})` : read(path));
  const map = isObj(bp) ? Object.fromEntries(Object.entries(bp).map(([v, path]) => [v, value(path)])) : {};
  return painlessToSQL(ctx, typeof sc === 'string' ? sc : sc.source, {
    mode: 'expr',
    paramSQL: map,
    params: (isObj(sc) && sc.params) || {}
  }).sql;
}
/*
 * bucket_selector et bucket_sort d’un niveau, réunis : { where, order, n, offset, columns, names }, ou null.
 *   apart    pour la CTE d’un parent, qui ne porte que ses clés : chaque valeur lue devient une colonne de « columns ».
 *            Sinon, la requête du niveau a déjà les siennes, et seules les valeurs sans colonne s’ajoutent.
 */
function bucketStage(ctx, L, apart) {
  const pipes = L.pipes.filter(p => STAGE_PIPES.has(p.type));
  if (!pipes.length) return null;
  // Un top N passe par une sous-requête : une valeur sans colonne y est calculée. Ailleurs, elle s’écrit sur place
  const nested = apart || ((L.limitable || L.composite) && L.size !== null);
  const found = new Map();
  const inline = path => {
    if (path === '_count') return 'count()';
    if (path === '_key') return L.keys[L.keys.length - 1].alias;
    const script = L.pipes.find(p => p.type === 'bucket_script' && p.name === path);
    return script ? pipeScript(ctx, L, script, x => inline(String(x))) : pathTarget(ctx, L, path).inline;
  };
  const read = path => {
    const p = String(path);
    if (p === '_count') return 'doc_count';
    if (p === '_key') return L.keys.length ? L.keys[L.keys.length - 1].alias : 'NULL';
    const t = pathTarget(ctx, L, p);
    if (!nested || !(apart || t.computed)) return t.sql;
    if (!found.has(p)) found.set(p, { name: aliasOf(`valeur_${found.size + 1}`), sql: apart ? inline(p) : t.inline });
    return found.get(p).name;
  };
  const out = { where: [], order: null, n: null, offset: 0 };
  const stats = { ...ctx.stats };
  let pipe = null;
  ctx.humanOff++;
  try {
    for (pipe of pipes) {
      const b = pipe.body;
      if (pipe.type === 'bucket_selector') {
        out.where.push(pipeScript(ctx, L, pipe, read));
        if (!apart)
          ctx.notes.add(
            'opt',
            fr`bucket_selector « ${pipe.name} » → ${nested ? 'WHERE' : 'HAVING'}`,
            fr`Le filtrage des groupes se fait côté serveur, sans transférer les groupes écartés.`
          );
        continue;
      }
      if (b.sort) {
        const sort = parseOrder(b.sort);
        const targets = sort.map(o => (o.by === '_key' || o.by === '_count' ? null : pathTarget(ctx, L, o.by)));
        out.order = sort.map(o => `${read(o.by)} ${o.dir.toUpperCase()}`);
        // gap_policy skip, le défaut : le groupe qui n’a aucune de ses valeurs de tri est écarté
        const skip = String(b.gap_policy || 'skip').toLowerCase() === 'skip';
        if (skip && targets.length && targets.every(t => t && t.empty))
          out.where.push(orJoin(sort.map(o => `isNotNull(${read(o.by)})`)));
      }
      if (b.size !== undefined) out.n = chInt(b.size, 'bucket_sort.size');
      out.offset = chInt(b.from || 0, 'bucket_sort.from');
      // Un départ sans taille : tout ce qui suit
      if (out.offset && out.n === null) out.n = L.size !== null && L.size !== undefined ? L.size : 65536;
    }
    pipe = pipes[0];
    // Sans tri propre, l’ordre du niveau est gardé
    if (!out.order)
      out.order = L.order.map(o =>
        o.raw
          ? o.dir
            ? `${o.by} ${o.dir.toUpperCase()}`
            : o.by
          : o.by === '_key'
            ? L.keys.map(k => `${keyRank(k)} ${o.dir.toUpperCase()}`).join(', ')
            : o.by === '_count'
              ? `doc_count ${o.dir.toUpperCase()}`
              : pathOrder(pathTarget(ctx, L, o.by), o.dir, read(o.by))
      );
  } catch (e) {
    e.pipe = pipe;
    throw e;
  } finally {
    ctx.humanOff--;
    Object.assign(ctx.stats, stats);
  }
  const extra = [...found.values()];
  return { ...out, columns: extra.map(c => `${c.sql} AS ${c.name}`), names: extra.map(c => c.name) };
}
/*
 * Portée d’une requête d’agrégation imbriquée.
 *
 * Le top N d’un regroupement parent se calcule par une première requête, que la requête principale consulte.
 * Plutôt que de recopier le filtre de la requête dans chacune, il est nommé une fois (CTE « base »), et chaque
 * top N aussi (« top_<nom> ») : le SQL se lit de haut en bas, sans sous-requête à dérouler.
 * ClickHouse recopie une CTE à chaque emploi : c’est une affaire de lisibilité, le nombre de lectures
 * de la table reste le même que sans CTE.
 *
 * upto : niveau le plus profond dont le top N restreint la requête.
 * ordered : la requête range ses lignes dans l’ordre des parents (top_hits les laisse par clé).
 */
function nestedScope(ctx, env, path, upto, ordered = true) {
  const scope = {
    ordered,
    from: env.table,
    filtered: false,
    ctes: [],
    names: new Set(['base']),
    groups: new Map(),
    ranks: new Map()
  };
  if (!path.some(l => l.other) && !path.slice(0, upto + 1).some((l, i) => restricts(l) || (ordered && ranked(path, i))))
    return scope;
  // Une agrégation global ignore le filtre de la requête pour une partie du chemin : il reste alors dans chaque requête
  scope.filtered = env.baseWhere.length > 0 && !path.some(l => l.global);
  // Les champs runtime deviennent des colonnes de « base » : définis une fois, là où la table est lue, chaque CTE les lit comme des colonnes ordinaires
  const runtime = Object.values(ctx.runtime).some(r => r.sql);
  if (!scope.filtered && !runtime) return scope;
  scope.from = 'base';
  scope.ctes.push(
    `base AS (\n${sqlSelect({ select: [`*${RUNTIME_COLUMNS}`], from: env.table, where: scope.filtered ? env.baseWhere : [] }, '        ')}\n    )`
  );
  return scope;
}
// Emplacement, dans la CTE « base », des champs runtime dont la requête se sert (rempli par withClause)
const RUNTIME_COLUMNS = '/*@@*/';
function pathWhere(env, path, upto, scope) {
  let start = 0;
  for (let i = 0; i <= upto; i++) if (path[i].global) start = i;
  const base = (scope && scope.filtered) || path.slice(0, upto + 1).some(l => l.global) ? [] : env.baseWhere.slice();
  for (let i = start; i <= upto; i++) {
    base.push(...path[i].where);
    // Clé multiIf d’un niveau à conditions : les lignes qui n’entrent dans aucun groupe sont écartées
    if (path[i].keyWhere) base.push(path[i].keyWhere);
  }
  return base;
}
// Un niveau dont Elasticsearch ne garde pas tous les groupes : les sous-groupes des autres n’existent pas non plus
const restricts = L =>
  L.keys.length > 0 &&
  !L.other &&
  (((L.limitable || L.composite) && L.size !== null) ||
    L.having.length > 0 ||
    L.pipes.some(p => STAGE_PIPES.has(p.type)));
// Ordre dit par la clé, ou par la déclaration des plages et des filtres : il se lit dans chaque ligne
const ordersByKey = L =>
  !L.pipes.some(p => p.type === 'bucket_sort') && L.order.every(o => (o.raw && !o.score) || o.by === '_key');
// Un parent rangé par nombre de documents ou par mesure : la requête de l’enfant n’a pas toutes ses lignes (champ absent,
// filtre, champ multivalué, niveau limité), elle ne peut pas recalculer cet ordre. Il se lit dans la liste de ses groupes
const ranked = (path, i) => i < path.length - 1 && path[i].keys.length > 0 && !ordersByKey(path[i]);
/*
 * Pas automatique de Kibana (calcAutoIntervalNear) : la durée ronde la plus proche d’un cinquantième de la période. Il se
 * calcule dans la requête, sur la période qu’elle reçoit. Au-delà du jour, Kibana prend la semaine, le mois puis l’année.
 */
const AUTO_BOUNDS = [
  [5, 1],
  [7.5, 5],
  [15, 10],
  [45, 30],
  [180, 60],
  [540, 300],
  [1200, 600],
  [2700, 1800],
  [7200, 3600],
  [21600, 10800],
  [86400, 43200]
];
export const autoStepSeconds = seconds => {
  const hit = AUTO_BOUNDS.find(([bound]) => seconds / 50 < bound);
  return hit ? hit[1] : 86400;
};
/*
 * Pas choisi dans le panneau : Kibana l’élargit quand la période en ferait plus de mille tranches (histogram:maxBars),
 * à la plus longue durée ronde qui tient (calcAutoIntervalLessThan).
 */
const wider = min =>
  AUTO_BOUNDS.map(([, step]) => step)
    .concat(86400)
    .filter(step => step > min)
    .reverse();
export const scaledStepSeconds = (seconds, min) => wider(min).find(step => step * 1000 <= seconds) || min;
function autoStepSQL(ctx, tz, min) {
  const [a, b] = [ctx.period.from, ctx.period.to].map(x => dateBoundSQL(ctx, x, tz));
  // Durée de la période, en millisecondes
  ctx.constants.set('duree', `dateDiff('millisecond', ${a}, ${b})`);
  const d = 'duree';
  if (min)
    return `multiIf(${wider(min)
      .map(step => `${d} >= ${step * 1000000}, ${step}`)
      .join(', ')}, ${min})`;
  return `multiIf(${AUTO_BOUNDS.map(([bound, step]) => `${d} < ${bound * 50000}, ${step}`).join(', ')}, 86400)`;
}
/*
 * Pas automatique d’un histogramme de nombres : Kibana lit d’abord le minimum et le maximum, puis prend une puissance de
 * dix, son double ou son quintuple, pour tenir dans le nombre de barres demandé.
 */
function numberStep(ctx, name, f, auto) {
  const n = `pas_${rawAlias(name)}`;
  const spread = `etendue_${rawAlias(name)}`;
  const t = fieldType(ctx, auto.field);
  ctx.constants.set(
    spread,
    // Le résultat d’une sous-requête est Nullable ; un pas de WITH FILL ne peut pas l’être
    `assumeNotNull((\n${sqlSelect({ select: [`toFloat64(max(${f}) - min(${f}))`], from: ctx.table, where: ctx.baseWhere || [] }, '        ')}\n    ))`
  );
  const low = `exp10(floor(log10(${spread} / ${auto.maxBars})))`;
  const integer = !!t && t.kind === 'int';
  // Pour rejouer le même calcul à côté d’Elasticsearch (kibana-replay.js)
  ctx.integers.set(auto.field, integer);
  const small = integer ? `${spread} < ${auto.maxBars}, 1, ` : '';
  ctx.constants.set(
    n,
    `multiIf(${spread} = 0, 1, ${small}${spread} / ${low} <= ${auto.maxBars}, ${low}, ${spread} / ${low} / 2 <= ${auto.maxBars}, ${low} * 2, ${spread} / ${low} / 5 <= ${auto.maxBars}, ${low} * 5, ${low} * 10)`
  );
  return n;
}
/*
 * significant_terms : les valeurs nettement plus fréquentes dans les documents retenus que dans toute la table. Le score
 * est celui d’Elasticsearch (JLH) : (part ici - part partout) × (part ici ÷ part partout). null pour une autre formule.
 */
function significance(ctx, name, key, alias, body) {
  if (body.background_filter) return null;
  if (['mutual_information', 'chi_square', 'gnd', 'percentage', 'script_heuristic'].some(h => body[h])) return null;
  const n = rawAlias(name);
  const pad = '        ';
  const scalar = q => `(\n${sqlSelect(q, pad)}\n    )`;
  // Une table des effectifs par valeur, lue ensuite comme valeurs['x']
  const counts = (value, where) =>
    scalar({
      select: ["CAST((groupArray(valeur), groupArray(nombre)), 'Map(String, UInt64)')"],
      from: `(\n${sqlSelect({ select: [`toString(${value}) AS valeur`, 'count() AS nombre'], from: ctx.table, where, groupBy: ['valeur'], having: ['isNotNull(valeur)'] }, `${pad}    `)}\n${pad})`
    });
  // Dans un regroupement, la part se compte dans chaque groupe parent
  const above = (ctx.levelAncestors || []).flatMap(l => l.keys);
  const within = (ctx.baseWhere || []).concat((ctx.levelAncestors || []).flatMap(l => l.where));
  const tuple = list => (list.length > 1 ? `(${list.join(', ')})` : list[0]);
  ctx.constants.set(
    `total_${n}`,
    above.length
      ? counts(tuple(above.map(k => k.sql)), within)
      : scalar({ select: ['count()'], from: ctx.table, where: within })
  );
  ctx.constants.set(`total_${n}_partout`, scalar({ select: ['count()'], from: ctx.table }));
  ctx.constants.set(`partout_${n}`, counts(key, []));
  const here = `count() / total_${n}${above.length ? `[toString(${tuple(above.map(k => k.alias))})]` : ''}`;
  const everywhere = `partout_${n}[toString(${alias})] / total_${n}_partout`;
  return `(${here} - ${everywhere}) * (${here}) / (${everywhere})`;
}
/*
 * Groupe « Autre » : Kibana le demande par une seconde requête, sur les documents hors du top. Ici, la clé de ces documents
 * devient « Autre » avant le regroupement, si bien que les niveaux suivants s’y calculent comme dans un groupe ordinaire.
 */
function withOther(ctx, env, path, scope) {
  if (!path.some(L => L.other)) return path;
  const out = path.slice();
  out.forEach((L, i) => {
    if (!L.other) return;
    const rank = rankOf(ctx, env, out, i, scope);
    const parents = keyLevels(out.slice(0, i)).flatMap(l => l.keys.map(k => k.alias));
    const label = chStr(L.other.label);
    const text = L.keys.map(k => (k.text ? k.sql : `toString(${k.sql})`));
    const item = L.keys[0].text ? 'x' : 'toString(x)';
    const known = own => `has(${rank}, ${groupKey([...parents, ...own])})`;
    const keys = L.list
      ? [
          {
            alias: L.keys[0].alias,
            sql: `arrayJoin(if(arrayExists(x -> ${known([item])}, ${L.list}), arrayFilter(x -> ${known(['x'])}, ${L.keys[0].text ? L.list : `arrayMap(x -> toString(x), ${L.list})`}), [${label}]))`
          }
        ]
      : L.keys.map((k, n) => ({ alias: k.alias, sql: `if(${known(text)}, ${text[n]}, ${n ? "''" : label})` }));
    const at = `indexOf(${rank}, ${groupKey([...parents, ...keys.map(k => k.alias)])})`;
    let where = L.where;
    /*
     * « Autre » réunit tout ce qui n’est pas dans le top, y compris les valeurs que include ou exclude écartent. Kibana ne
     * le demande que s’il reste au moins une valeur retenue hors du top.
     */
    if (L.picked) {
      const more = chIdent(`reste_${rawAlias(L.name)}`);
      const q = sqlSelect(
        { select: ['count() > 0'], from: scope.from, where: [...pathWhere(env, path, i, scope), `NOT ${known(text)}`] },
        '        '
      );
      scope.ctes.push(`(\n${q}\n    ) AS ${more}`);
      const kept = L.list ? `arrayExists(x -> ${known([item])}, ${L.list})` : L.picked.join(' AND ');
      where = where.filter(w => !L.picked.includes(w)).concat(`(${kept} OR ${more})`);
    }
    out[i] = Object.assign({}, L, {
      other: null,
      keys,
      where: L.list ? where.filter(w => !/^isNotNull\(arrayJoin/.test(w)).concat(`notEmpty(${L.list})`) : where,
      size: null,
      limitable: false,
      order: [
        { raw: true, by: `${at} = 0` },
        { raw: true, by: at }
      ].concat(keys.map(k => ({ raw: true, by: k.alias })))
    });
  });
  return out;
}
/*
 * CTE des groupes d’un niveau, dans leur ordre : « top_<nom> » pour un top N, « groupes_<nom> » sinon.
 * bucket_selector et bucket_sort s’appliquent ensuite aux groupes retenus, comme dans Elasticsearch.
 */
function groupsCte(ctx, env, path, j, scope) {
  if (scope.groups.has(j)) return scope.groups.get(j);
  const L = path[j];
  const keys = keyLevels(path.slice(0, j + 1)).flatMap(l => l.keys);
  const parentKeys = keyLevels(path.slice(0, j)).flatMap(l => l.keys);
  const where = pathWhere(env, path, j, scope);
  const inner = restriction(ctx, env, path, j - 1, scope);
  if (inner) where.push(inner);
  const names = keys.map(k => k.alias);
  const by = parentKeys.map(k => k.alias);
  const cut = (n, offset) =>
    n === null ? {} : by.length ? { limitBy: { n, offset, by } } : { limit: n, offset: offset || undefined };
  const stage = bucketStage(ctx, L, true);
  const pad = '        ';
  const byValue = !stage && emptyGroups(ctx, L);
  const ranking = orderInSub(ctx, L);
  const deep = stage || byValue ? `${pad}    ` : pad;
  // La mesure du tri, nommée pour être relue par le second temps
  const measured = byValue ? L.order.indexOf(byValue) : -1;
  const rank = aliasOf(`tri_${L.name}`);
  const value = byValue ? ranking[measured].replace(/ DESC( NULLS FIRST)?$/, '') : null;
  if (byValue) ranking[measured] = `${rank} DESC NULLS FIRST`;
  let sub = sqlSelect(
    {
      select: keys
        .map(selectAs)
        .concat(stage ? ['count() AS doc_count', ...stage.columns] : byValue ? [`${value} AS ${rank}`] : []),
      from: scope.from,
      where,
      groupBy: names,
      having: L.having.map(h => h.replace(/\bdoc_count\b/g, 'count()')),
      orderBy: byValue ? nullsLast(ranking) : ranking,
      ...cut(byValue ? L.shard : L.size)
    },
    deep
  );
  if (byValue) sub = sqlSelect({ select: names, from: `(\n${sub}\n${pad})`, orderBy: ranking, ...cut(L.size) }, pad);
  if (stage)
    sub = sqlSelect(
      {
        select: names,
        from: `(\n${sub}\n${pad})`,
        where: stage.where,
        orderBy: stage.order,
        ...cut(stage.n, stage.offset)
      },
      pad
    );
  const bare = `${L.limitable ? 'top' : 'groupes'}_${names[names.length - 1].replace(/`/g, '')}`;
  let name = bare;
  for (let n = 2; scope.names.has(name); n++) name = `${bare}_${n}`;
  scope.names.add(name);
  scope.ctes.push(`${name} AS (\n${sub}\n    )`);
  scope.groups.set(j, name);
  return name;
}
/*
 * Rang des groupes d’un parent : la liste de sa CTE, dans son ordre, calculée une fois. Elle sert à la fois à restreindre
 * la requête de l’enfant et à la ranger, sans relire la table pour l’ordre.
 */
const groupKey = names => (names.length > 1 ? `(${names.join(', ')})` : names[0]);
function rankOf(ctx, env, path, j, scope) {
  if (scope.ranks.has(j)) return scope.ranks.get(j);
  const L = path[j];
  const names = keyLevels(path.slice(0, j)).flatMap(l => l.keys.map(k => k.alias));
  names.push(...L.keys.map(k => (L.other && !k.text ? `toString(${k.alias})` : k.alias)));
  const from = groupsCte(ctx, env, path, j, scope);
  const rank = `ordre_${from.replace(/^(top|groupes)_/, '')}`;
  scope.ctes.push(`(SELECT groupArray(${groupKey(names)}) FROM ${from}) AS ${rank}`);
  scope.ranks.set(j, rank);
  return rank;
}
function restriction(ctx, env, path, upto, scope) {
  // Le parent le plus profond qui ne garde pas tous ses groupes
  let j = upto;
  while (j >= 0 && !restricts(path[j])) j--;
  if (j < 0) return null;
  const keys = keyLevels(path.slice(0, j + 1)).flatMap(l => l.keys);
  if (scope.ordered && ranked(path, j))
    return `${groupKey(keys.map(k => k.sql))} IN (SELECT arrayJoin(${rankOf(ctx, env, path, j, scope)}))`;
  const name = groupsCte(ctx, env, path, j, scope);
  // Clé null d’un composite (missing_bucket) : IN ne la trouverait pas
  const test = (k, sql) => (k.nullable ? `ifNull(toString(${sql}), '\\0')` : sql);
  const lhs = groupKey(keys.map(k => test(k, k.sql)));
  return `${lhs} IN (SELECT ${keys.map(k => test(k, k.alias)).join(', ')} FROM ${name})`;
}
// Ordre des regroupements parents dans la requête d’un enfant : par clé, ou par le rang du groupe (rankOf)
function parentOrdering(ctx, env, path, scope) {
  const order = [];
  path.slice(0, -1).forEach((pl, i) => {
    const own = pl.keys.map(x => x.alias);
    if (ranked(path, i)) {
      const group = groupKey(keyLevels(path.slice(0, i + 1)).flatMap(l => l.keys.map(x => x.alias)));
      order.push(`indexOf(${rankOf(ctx, env, path, i, scope)}, ${group})`, ...own);
    } else if (pl.order.some(o => o.raw)) {
      // La clé s’ajoute si l’ordre ne la désigne pas déjà,
      // ou qu’une date suit : WITH FILL ne comble les tranches d’un groupe que si l’ordre nomme ce groupe
      const filled = path[path.length - 1].fill;
      const said = x =>
        pl.order.some(o => o.by === x || o.by.startsWith(`${x} `) || (!filled && o.by.startsWith('indexOf([')));
      order.push(...pl.order.map(o => o.by), ...own.filter(x => !said(x)));
    } else order.push(...own.map(x => `${x} ${pl.order[0] ? pl.order[0].dir.toUpperCase() : 'ASC'}`));
  });
  return order;
}
/*
 * Requête d’un niveau à conditions (range, filters) par agrégation conditionnelle :
 *
 *     SELECT r, doc_count, lat
 *     FROM (
 *         SELECT
 *             [countIf(c1), countIf(c2)] AS doc_count_values,
 *             [avgIfOrNull(x, c1), avgIfOrNull(x, c2)] AS lat_values
 *         FROM t
 *     )
 *     ARRAY JOIN ['bas', 'haut'] AS r, doc_count_values AS doc_count, lat_values AS lat
 *
 * La table est lue une fois, chaque condition est comptée au passage, puis ARRAY JOIN déplie le résultat en
 * une ligne par groupe, groupes vides compris, comme le fait Elasticsearch.
 */
// Tranches sans document d’un histogramme parent : tous les groupes y sont, vides
function emptySteps(H, keys, columns) {
  if (
    !H ||
    !H.fill ||
    H.pipes.length ||
    !H.keys.length ||
    !H.order[0] ||
    H.order[0].by !== '_key' ||
    H.order[0].dir !== 'asc'
  )
    return {};
  const own = H.keys[H.keys.length - 1].alias;
  const bounds = `${H.fillFrom ? ` FROM ${H.fillFrom}` : ''}${H.fillTo ? ` TO ${H.fillTo}` : ''}`;
  const none = v => (/^(count|sum|uniq|round\()/.test(v) ? '0' : /^(arrayMap|quantiles)/.test(v) ? '[NULL]' : 'NULL');
  return {
    orderBy: [
      ...keys.slice(0, -1).map(k => `${k.alias} ASC`),
      `${own} ASC WITH FILL${bounds} STEP ${H.fill}\n    INTERPOLATE (${columns.map(c => `${c.alias.replace(/`/g, '')}_values AS [${c.values.map(none).join(', ')}]`).join(', ')})`
    ]
  };
}
function bucketsQuery(ctx, env, path) {
  const k = path.length - 1;
  const scope = nestedScope(ctx, env, path, k - 1);
  path = withOther(ctx, env, path, scope);
  const L = path[k];
  const parentKL = keyLevels(path.slice(0, k));
  const parentKeys = parentKL.flatMap(l => l.keys);
  const where = pathWhere(env, path, k - 1, scope).concat(L.where);
  const r = restriction(ctx, env, path, k - 1, scope);
  if (r) where.push(r);
  const key = L.keys[0].alias;
  const bare = a => a.replace(/`/g, '');
  const columns = [{ alias: 'doc_count', values: L.buckets.map(b => `countIf(${b.cond})`) }].concat(
    L.metrics.map(m => ({ alias: m.alias, values: L.buckets.map(b => m.render(b.cond, true)) }))
  );
  const parents = parentOrdering(ctx, env, path, scope);
  const inner = sqlSelect(
    {
      select: parentKeys
        .map(selectAs)
        .concat(
          columns.map(c => `[\n            ${c.values.join(',\n            ')}\n        ] AS ${bare(c.alias)}_values`)
        ),
      from: scope.from,
      where,
      groupBy: parentKeys.map(x => x.alias),
      ...emptySteps(path[k - 1], parentKeys, columns)
    },
    '    '
  );
  const lines = [];
  const table = tableFor(ctx, path);
  if (scope.ctes.length && !table) lines.push('WITH', scope.ctes.map(c => `    ${c}`).join(',\n'));
  lines.push(
    'SELECT',
    parentKeys
      .map(x => x.alias)
      .concat(
        [key],
        columns.map(c => c.alias)
      )
      .map(s => `    ${s}`)
      .join(',\n')
  );
  lines.push('FROM (', inner, ')', 'ARRAY JOIN');
  lines.push(
    [`[${L.buckets.map(b => chStr(b.key)).join(', ')}] AS ${key}`]
      .concat(columns.map(c => `${bare(c.alias)}_values AS ${c.alias}`))
      .map(s => `    ${s}`)
      .join(',\n')
  );
  // Sans regroupement parent, les groupes sortent dans l’ordre du tableau
  if (parentKeys.length && !table) lines.push(`ORDER BY ${parents.concat(levelOrder(ctx, L)).join(', ')}`);
  ctx.notes.add(
    'opt',
    fr`Groupes « ${L.name} » par agrégation conditionnelle`,
    fr`Chaque plage ou filtre est compté par un countIf dans une seule lecture de la table, sans rien construire pour chaque ligne. ARRAY JOIN déplie ensuite le résultat en une ligne par groupe, groupes vides compris, comme le fait Elasticsearch.`
  );
  if (table) {
    // L’ordre des filtres et des plages est celui de leur déclaration
    const rank = `indexOf([${L.buckets.map(b => chStr(b.key)).join(', ')}], ${key})`;
    return tableQuery(ctx, table, { ctes: scope.ctes, core: lines.join('\n'), path, order: parents.concat(rank) });
  }
  return lines.join('\n');
}
// La table de Kibana porte sur le regroupement le plus profond du panneau
function tableFor(ctx, path) {
  const t = ctx.view && ctx.view.table;
  return t && path.length === t.path.length && path.every((l, i) => l.name === t.path[i]) ? t : null;
}
/*
 * Ce qu’un calcul doit savoir d’une valeur : peut-elle manquer (un comptage ou une somme, jamais), et est-ce une date (max
 * d’une date, dernière valeur d’une date) ? Kibana la compte alors en millisecondes.
 */
function valueTraits(ctx, L, path) {
  const { steps, count } = parseAggPath(path);
  let aggs = L.subAggs || {};
  let type = null;
  let def = null;
  for (const n of steps) {
    def = aggs[n];
    type = def && aggType(def);
    if (!type) return { nul: true };
    aggs = aggChildren(def) || {};
  }
  if (count || ['value_count', 'cardinality'].includes(type)) return { nul: false };
  const b = def[type];
  const date =
    type === 'max' || type === 'min'
      ? typeof b.field === 'string' && isDateField(ctx, b.field)
      : type === 'top_metrics' && [].concat(b.metrics || []).some(m => m && isDateField(ctx, m.field));
  const read = type === 'top_metrics' ? ([].concat(b.metrics || [])[0] || {}).field : b.field;
  const t = !date && typeof read === 'string' && !b.script ? fieldType(ctx, read) : null;
  return { nul: type !== 'sum', ...(date && { date }), ...(t && t.decimal && { decimal: true }) };
}
/*
 * Colonnes calculées par Kibana, posées sur la requête du regroupement : « lignes » est ce qu’Elasticsearch rend, les
 * SELECT suivants sont ce que Kibana en fait. from, core : CTE et requête du regroupement ; order : ordre des lignes.
 */
function tableQuery(ctx, table, { ctes, core, path, order }) {
  const levels = keyLevels(path || []);
  const date = levels.find(l => l.rateInfo);
  const keys = levels.flatMap(l => l.keys.map(k => k.alias));
  const last = path && path.length ? path[path.length - 1] : null;
  const tz = undefined;
  const [from, to] = [ctx.period.from, ctx.period.to].map(x => dateBoundSQL(ctx, x, tz));
  const env = {
    from,
    to,
    date: date ? date.keys[0].alias : null,
    step: date ? date.rateInfo.step : null,
    by: levels.filter(l => l !== date).flatMap(l => l.keys.map(k => k.alias)),
    order: order.length ? order : ['1'],
    name: id => chIdent(rawAlias(`calcul_${id}`)),
    read: p => {
      if (p === '_count') return { sql: 'doc_count', nul: false };
      const t = pathTarget(ctx, last || ctx.rootLevel, p, true);
      return Object.assign({ sql: t.sql }, valueTraits(ctx, last || ctx.rootLevel, p));
    }
  };
  const { layers, shown } = tableSQL(
    table,
    env,
    table.show.map(x => x.id)
  );
  /*
   * Kibana écarte la première et la dernière tranche quand la période ne les couvre pas en entier, sauf si le graphique
   * n’en a qu’une.
   */
  const only = !date
    ? null
    : date.fillFrom && date.fillTo
      ? `${date.fillFrom} + ${env.step} = ${date.fillTo}`
      : 'tranches = 1';
  const where =
    table.partial && date ? [`((${env.date} >= ${from} AND ${env.date} + ${env.step} <= ${to}) OR ${only})`] : [];
  if (where.length && only === 'tranches = 1') {
    const outer = levels.slice(0, levels.indexOf(date)).flatMap(l => l.keys.map(k => k.alias));
    const many = levels[levels.length - 1] === date ? 'count()' : `uniqExact(${env.date})`;
    core = core.replace(
      /^SELECT\n/m,
      `SELECT\n    ${many} OVER (${outer.length ? `PARTITION BY ${outer.join(', ')}` : ''}) AS tranches,\n`
    );
  }
  let source = 'lignes';
  const parts = ctes.concat(`lignes AS (\n${indent(core, '        ')}\n    )`);
  layers.forEach((cols, i) => {
    const n = `calculs_${i + 1}`;
    parts.push(
      `${n} AS (\n${sqlSelect({ select: ['*', ...cols], from: source, where: i ? [] : where }, '        ')}\n    )`
    );
    source = n;
  });
  const select = keys.concat(
    table.show.map(({ id, name }) => {
      const e = shown.get(id);
      const a = chIdent(rawAlias(name));
      return e.sql === a ? a : `${e.sql} AS ${a}`;
    })
  );
  const shownFrom = { from: source, where: layers.length ? [] : where };
  if (!table.folds) return sqlSelect({ with: parts, select, ...shownFrom, orderBy: order });
  /*
   * Groupes repliés (« Collapse by » de Lens) : Kibana réunit les lignes affichées, dans l’ordre où il les a reçues. Une
   * étape par repli ; la première numérote les lignes quand ni une date ni une ligne unique ne donne l’ordre.
   */
  const names = table.show.map(x => chIdent(rawAlias(x.name)));
  const left = ({ by }) => levels.filter(l => by.includes(l.name)).flatMap(l => l.keys.map(k => k.alias));
  const end = table.folds[table.folds.length - 1];
  const time = date && end.by.includes(date.name) ? date.keys[0].alias : null;
  const ranked = end.by.length > 0 && !time;
  const rank = order.length ? `row_number() OVER (ORDER BY ${order.join(', ')}) AS position` : '1 AS position';
  let at = 'affichage';
  parts.push(
    `${at} AS (\n${sqlSelect({ select: select.concat(ranked ? [rank] : []), ...shownFrom }, '        ')}\n    )`
  );
  const step = (f, more) => ({
    select: left(f).concat(
      names.map(n => `${f.fn}(${at}.${n}) AS ${n}`),
      more && ranked ? [`min(${at}.position) AS position`] : []
    ),
    from: at,
    groupBy: left(f),
    having: f.by.length ? [] : ['count() > 0']
  });
  table.folds.slice(0, -1).forEach((f, i) => {
    const next = `affichage_${i + 2}`;
    parts.push(`${next} AS (\n${sqlSelect(step(f, true), '        ')}\n    )`);
    at = next;
  });
  const orderBy = time
    ? [`${time} ASC`, ...left(end).filter(k => k !== time)]
    : ranked
      ? [`min(${at}.position)`]
      : undefined;
  return sqlSelect({ with: parts, ...step(end, false), orderBy });
}
function aggQuery(ctx, env, path) {
  const k = path.length - 1;
  if (path[k].buckets && !path[k].pipes.length) return bucketsQuery(ctx, env, path);
  const scope = nestedScope(ctx, env, path, k - 1);
  path = withOther(ctx, env, path, scope);
  const L = path[k];
  const kl = keyLevels(path);
  const keys = kl.flatMap(l => l.keys);
  const where = pathWhere(env, path, k, scope);
  const r = restriction(ctx, env, path, k - 1, scope);
  if (r) where.push(r);
  // Les tranches vides d’un histogramme sont ajoutées par WITH FILL, sur sa clé triée en ordre croissant.
  // Pas avec un pipeline : une fonction de fenêtre est calculée avant l’ajout et ne verrait pas ces lignes.
  const fills =
    !!L.fill &&
    !L.pipes.length &&
    L.keys.length > 0 &&
    L.order.length > 0 &&
    L.order[0].by === '_key' &&
    L.order[0].dir === 'asc';
  const mayBeEmpty = keys.length === 0 || fills;
  const select = keys
    .map(selectAs)
    .concat(['count() AS doc_count'])
    .concat(L.metrics.map(m => `${m.render(null, mayBeEmpty)} AS ${m.alias}`));
  const parentKL = keyLevels(path.slice(0, k));
  const parents = parentOrdering(ctx, env, path, scope);
  const order = parents.slice();
  // Pipelines
  const having = L.having.slice();
  let stage = null;
  try {
    stage = bucketStage(ctx, L, false);
  } catch (e) {
    const p = e.pipe;
    todo(ctx, `pipeline ${p.name}`, e.message, {
      invalid: e.esRefusal,
      emit: 'statement',
      kind: p.type,
      source: { [p.name]: { [p.type]: p.body } }
    });
  }
  const partKeys = parentKL.flatMap(l => l.keys).map(x => x.alias);
  const ownKey = L.keys.length ? L.keys[L.keys.length - 1].alias : null;
  const win = rows =>
    `OVER (${partKeys.length ? 'PARTITION BY ' + partKeys.join(', ') + ' ' : ''}ORDER BY ${ownKey} ${rows})`;
  for (const p of L.pipes) {
    const b = p.body;
    const bp = b.buckets_path;
    const res = x => resolveBucketsPath(ctx, L, x);
    try {
      if (STAGE_PIPES.has(p.type)) {
        if (stage) ctx.stats.ok++;
      } else if (p.type === 'bucket_script') {
        let sql = pipeScript(ctx, L, p, res);
        // gap_policy skip, le défaut : un groupe dont une des valeurs manque n’a pas de résultat. Une opération rend déjà
        // NULL sur NULL ; une condition, elle, prendrait la branche « sinon »
        if (/\b(if|multiIf|ifNull)\(/.test(sql) && String(b.gap_policy || 'skip').toLowerCase() === 'skip') {
          const gaps = Object.values(isObj(b.buckets_path) ? b.buckets_path : {})
            .map(String)
            .filter(
              x =>
                x[0] !== '_' && (L.pipes.some(q => q.name === x && LAGGED.has(q.type)) || pathTarget(ctx, L, x).empty)
            );
          if (gaps.length) sql = `if(${[...new Set(gaps)].map(x => `isNull(${res(x)})`).join(' OR ')}, NULL, ${sql})`;
        }
        select.push(`${sql} AS ${aliasOf(p.name)}`);
        ctx.stats.ok++;
      } else if (['cumulative_sum', 'derivative', 'serial_diff', 'moving_fn', 'moving_avg'].includes(p.type)) {
        if (!ownKey) throw new Error(fr`pipeline sans clé d’ordre`);
        const m = res(bp);
        const src = m === 'doc_count' ? 'count()' : m;
        let e;
        if (p.type === 'cumulative_sum') e = `sum(${src}) ${win('ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW')}`;
        else if (p.type === 'derivative' || p.type === 'serial_diff') {
          // Les premiers points n’ont pas de prédécesseur : null dans Elasticsearch. Sur une valeur Nullable,
          // lagInFrame renvoie NULL hors de la fenêtre (et non 0), donc la différence aussi.
          const lag = chInt(b.lag || 1, 'lag');
          e = `${src} - lagInFrame(toNullable(${src}), ${lag}) ${win(`ROWS BETWEEN ${lag} PRECEDING AND CURRENT ROW`)}`;
        } else {
          const w = chInt(b.window || 5, 'window');
          const sh = chInt(b.shift || 0, 'shift');
          const fnm = /max\(/.test(b.script || '')
            ? 'max'
            : /min\(/.test(b.script || '')
              ? 'min'
              : /sum\(/.test(b.script || '')
                ? 'sum'
                : /stdDev/.test(b.script || '')
                  ? 'stddevPop'
                  : 'avg';
          if (/linearWeightedAvg|ewma|holt/.test(b.script || '') || p.type === 'moving_avg')
            ctx.notes.add(
              'warn',
              fr`${p.name} : moyenne simple`,
              fr`Les moyennes pondérées (linéaire, ewma, holt) sont remplacées par une moyenne simple sur la fenêtre.`
            );
          // Fenêtre vide (premières tranches) : null dans Elasticsearch, sauf pour une somme qui vaut 0
          const arg = fnm === 'sum' ? src : `toNullable(${src})`;
          e = `${fnm}(${arg}) ${win(`ROWS BETWEEN ${w - sh} PRECEDING AND ${sh > 0 ? sh - 1 + ' FOLLOWING' : '1 PRECEDING'}`)}`;
        }
        select.push(`${e} AS ${aliasOf(p.name)}`);
        ctx.stats.ok++;
      } else
        todo(ctx, `pipeline ${p.type}`, fr`« ${p.name} » n’a pas d’équivalent automatique.`, {
          emit: 'statement',
          kind: p.type,
          source: { [p.name]: { [p.type]: p.body } }
        });
    } catch (e) {
      todo(ctx, `pipeline ${p.name}`, e.message, {
        invalid: e.esRefusal,
        emit: 'statement',
        kind: p.type,
        source: { [p.name]: { [p.type]: p.body } }
      });
    }
  }
  // Un top N se choisit d’abord ; bucket_selector et bucket_sort passent ensuite, sur les seuls groupes retenus
  const twoSteps = stage && (L.limitable || L.composite) && L.size !== null;
  if (stage && !twoSteps) having.push(...stage.where);
  order.push(...(stage && !twoSteps ? stage.order : levelOrder(ctx, L)));
  noteEmptyGroups(ctx, L);
  const orderBy = order.filter(Boolean);
  if (fills) {
    // WITH FILL porte sur la dernière colonne de tri. Les colonnes qui la précèdent (regroupements parents)
    // délimitent des séries complétées séparément, chacune entre sa première et sa dernière tranche.
    const bounds = (L.fillFrom ? `\n    FROM ${L.fillFrom}` : '') + (L.fillTo ? `\n    TO ${L.fillTo}` : '');
    orderBy[orderBy.length - 1] = `${ownKey} ASC WITH FILL${bounds}${bounds ? '\n   ' : ''} STEP ${L.fill}`;
    ctx.notes.add(
      'opt',
      fr`Tranches vides comblées (WITH FILL)`,
      fr`Comme un histogramme avec min_doc_count: 0, les intervalles sans document sont générés par ClickHouse au lieu d’être comblés côté client. Avec extended_bounds, la série est étendue jusqu’aux bornes demandées.`
    );
  } else if (L.fill && L.pipes.length) {
    ctx.stats.approx++;
    ctx.notes.add(
      'warn',
      fr`Tranches vides non comblées (${L.name})`,
      fr`Avec un pipeline d’agrégation, les tranches sans document ne sont pas ajoutées : le calcul porte sur les tranches présentes, alors qu’Elasticsearch compte aussi les tranches vides.`
    );
  }
  const cut = (n, offset) =>
    n === null || n === undefined
      ? {}
      : partKeys.length
        ? { limitBy: { n, offset, by: partKeys } }
        : { limit: n, offset };
  const table = tableFor(ctx, path);
  // Premier temps d’un top N sur une mesure qui peut manquer : les shard_size meilleurs groupes, puis le tri d’Elasticsearch
  const best = (!stage && emptyGroups(ctx, L)) || null;
  const pick = q => {
    if (!best) return sqlSelect(Object.assign({ from: scope.from }, q));
    // Un tri qui n’est pas une colonne du résultat est nommé : le second temps ne lit plus la table
    const extra = [];
    const order = orderBy.map(x => {
      const m = /^([\s\S]*?)( (?:ASC|DESC)(?: NULLS FIRST)?)$/.exec(x);
      if (!m || /^(?:\w+|`[^`]+`)(?:\[\d+\])?$/.test(m[1])) return x;
      const name = aliasOf(`tri_${L.name}${extra.length ? extra.length + 1 : ''}`);
      extra.push([m[1], name]);
      return name + m[2];
    });
    const first = sqlSelect(
      {
        ...q,
        select: q.select.concat(extra.map(([e, n]) => `${e} AS ${n}`)),
        from: scope.from,
        with: undefined,
        orderBy: nullsLast(order),
        ...cut(L.shard, 0)
      },
      '    '
    );
    const all = extra.length ? `* EXCEPT (${extra.map(x => x[1]).join(', ')})` : '*';
    return sqlSelect({ with: q.with, select: [all], from: `(\n${first}\n)`, orderBy: order, ...cut(L.size, 0) });
  };
  if (table && !twoSteps) {
    const limits = stage ? cut(stage.n, stage.offset) : L.limitable || L.composite ? cut(L.size, 0) : {};
    const sorted = fills || Object.keys(limits).length;
    const core = pick({
      select,
      where,
      groupBy: keys.map(x => x.alias),
      having,
      orderBy: sorted ? orderBy : [],
      ...limits
    });
    return tableQuery(ctx, table, { ctes: scope.ctes, core, path, order: order.filter(Boolean) });
  }
  if (!twoSteps)
    return pick({
      with: scope.ctes,
      select,
      where,
      groupBy: keys.map(x => x.alias),
      having,
      orderBy,
      ...(stage ? cut(stage.n, stage.offset) : L.limitable || L.composite ? cut(L.size, 0) : {})
    });
  const top = sqlSelect(
    {
      select: select.concat(stage.columns),
      from: scope.from,
      where,
      groupBy: keys.map(x => x.alias),
      having,
      orderBy: levelOrder(ctx, L),
      ...cut(L.size, 0)
    },
    '    '
  );
  ctx.notes.add(
    'info',
    fr`Top N, puis pipeline (${L.name})`,
    fr`Elasticsearch retient d’abord les ${L.size} premiers groupes, et n’applique bucket_selector et bucket_sort qu’à eux. D’où la sous-requête.`
  );
  return sqlSelect({
    with: scope.ctes,
    select: [stage.columns.length ? `* EXCEPT (${stage.names.join(', ')})` : '*'],
    from: `(\n${top}\n)`,
    where: stage.where,
    orderBy: parents.concat(stage.order),
    ...cut(stage.n, stage.offset)
  });
}
function walkAggs(ctx, env, aggs, parentPath, out) {
  for (const [name, def] of Object.entries(aggs || {})) {
    const t = aggType(def);
    if (!t) continue;
    // Elasticsearch refuse une agrégation global ailleurs qu’au premier niveau
    if (t === 'global' && parentPath.length) {
      todo(
        ctx,
        fr`agrégation ${name}`,
        fr`Une agrégation global ne peut être définie qu’au premier niveau des agrégations.`,
        { emit: 'statement', kind: 'global', assist: 'none', source: { [name]: def }, invalid: true }
      );
      continue;
    }
    let L;
    // Niveaux englobants : rate cherche son date_histogram parmi eux, comme Elasticsearch
    ctx.levelAncestors = parentPath;
    try {
      L = buildLevel(ctx, name, def);
    } catch (e) {
      todo(ctx, fr`agrégation ${name}`, e.message, {
        emit: 'statement',
        kind: t,
        source: { [name]: def },
        invalid: e.esRefusal
      });
      continue;
    }
    const path = parentPath.concat([L]);
    // Dans un panneau, seul le regroupement le plus profond s’affiche : la mesure posée plus haut ne sert qu’au tri
    const needSelf = ctx.view && L.children.length ? false : L.metrics.length || L.pipes.length || !L.children.length;
    if (needSelf && !(t === 'sampler' && !L.metrics.length && L.children.length)) {
      try {
        out.push({
          title: fr`Agrégation ${path.map(p => p.name).join(' › ')}`,
          sql: aggQuery(ctx, env, path),
          path: path.map(p => p.name),
          keyAlias: L.keys.length ? L.keys[L.keys.length - 1].alias : null,
          level: L
        });
      } catch (e) {
        todo(ctx, fr`agrégation ${name}`, e.message, {
          emit: 'statement',
          kind: t,
          source: { [name]: def },
          invalid: e.esRefusal
        });
      }
    }
    if (L.topHits)
      L.topHits.forEach(th => {
        try {
          out.push({
            title: fr`Top hits ${path.map(p => p.name).join(' › ')} › ${th.name}`,
            sql: topHitsQuery(ctx, env, path, th)
          });
        } catch (e) {
          todo(ctx, fr`agrégation ${th.name}`, e.message, {
            invalid: e.esRefusal,
            emit: 'statement',
            kind: 'top_hits',
            source: { [th.name]: th.def || th.body || null }
          });
        }
      });
    const kidAggs = {};
    L.children.forEach(c => (kidAggs[c.name] = c.def));
    walkAggs(ctx, env, kidAggs, path, out);
  }
}
function topHitsQuery(ctx, env, path, th) {
  const b = th.body;
  const keys = keyLevels(path).flatMap(l => l.keys);
  const scope = nestedScope(ctx, env, path, path.length - 1, false);
  const where = pathWhere(env, path, path.length - 1, scope);
  const r = restriction(ctx, env, path, path.length - 1, scope);
  const cols = selectList(ctx, b);
  const order = sortList(ctx, b.sort);
  ctx.stats.ok++;
  const n = chInt(b.size ?? 3, 'top_hits.size');
  const offset = chInt(b.from || 0, 'top_hits.from') || undefined;
  relevanceNote(ctx, b.sort, n);
  /*
   * Lecture légère d’abord : les clés de regroupement et de tri disent quelles lignes garder, puis les autres colonnes ne
   * sont lues que pour elles. Trier d’emblée des lignes entières les lirait toutes. Une ligne à égalité avec la dernière
   * retenue passe aussi le filtre : le tri et LIMIT BY, refaits à la fin, tranchent comme avant. IN ne trouve pas une
   * valeur nulle : sans certitude sur les clés, la forme simple reste.
   */
  const sortKeys = (order.keys || []).map(k => k.expr);
  const light =
    keys.length > 0 &&
    sortKeys.length > 0 &&
    sortKeys.length === order.length &&
    !order.some(o => /NULLS/.test(o)) &&
    keys.every(k => !k.nullable && !/arrayJoin/.test(k.sql)) &&
    !sortKeys.some(e => mayBeNull(ctx, e));
  const ctes = scope.ctes.slice();
  if (light) {
    const id = [...new Set([...keys.map(k => k.sql), ...sortKeys])];
    const pad = '        ';
    let name = `lignes_${aliasOf(th.name).replace(/`/g, '')}`;
    while (scope.names.has(name)) name += '_2';
    ctes.push(
      `${name} AS (\n${sqlSelect(
        {
          select: keys.map(selectAs).concat(id.filter(x => !keys.some(k => k.sql === x))),
          from: scope.from,
          where: r ? where.concat(r) : where,
          orderBy: keys.map(k => k.alias).concat(order),
          limitBy: { n: n + (offset || 0), by: keys.map(k => k.alias) }
        },
        pad
      )}\n    )`
    );
    where.push(`${groupKey(id)} IN (SELECT * FROM ${name})`);
  } else if (r) where.push(r);
  ctx.notes.add(
    'opt',
    fr`top_hits « ${th.name} » → LIMIT n BY`,
    light
      ? fr`LIMIT n BY renvoie les n meilleurs documents de chaque groupe. Une première lecture, limitée aux colonnes de regroupement et de tri, choisit les lignes ; les autres colonnes ne sont lues que pour elles. Les groupes sortent par clé : leur classement est celui de la requête du regroupement.`
      : fr`LIMIT n BY renvoie les n meilleurs documents de chaque groupe. Les groupes sortent par clé : leur classement est celui de la requête du regroupement.`
  );
  return sqlSelect({
    with: ctes,
    select: keys.map(selectAs).concat(cols),
    from: scope.from,
    where,
    orderBy: keys.map(k => k.alias).concat(order),
    limitBy: keys.length ? { n, offset, by: keys.map(k => k.alias) } : null,
    limit: keys.length ? null : n,
    offset: keys.length ? undefined : offset
  });
}
/*
 * Agrégation sur les groupes d’une autre (avg_bucket, percentiles_bucket…) : les colonnes à calculer et la requête des
 * groupes qui les nourrit. Le chemin se lit comme partout ailleurs (nom.clé, nom[centile], filtre>mesure) ; une mesure
 * sans colonne dans cette requête lui est ajoutée.
 */
function siblingPipe(ctx, env, s, out) {
  const bp = String(s.body.buckets_path || '');
  const [, aggName, count, metric] = /^([^>]+?)(?:(\._count)|>(.+))?$/.exec(bp) || [];
  const target = out.find(q => q.level && q.path.length === 1 && q.path[0] === aggName);
  if (!target) throw new Error(fr`buckets_path « ${bp} » ne mène pas à un regroupement traduit du premier niveau.`);
  const L = target.level;
  const A = aliasOf(s.name);
  let from = target.sql;
  let col = 'doc_count';
  if (!count && metric && metric !== '_count') {
    const t = pathTarget(ctx, L, metric);
    col = t.sql;
    if (t.computed) {
      col = aliasOf(`${s.name}_source`);
      const stats = { ...ctx.stats };
      ctx.humanOff++;
      from = aggQuery(ctx, env, [{ ...L, metrics: [...L.metrics, { alias: col, render: () => t.inline }] }]);
      ctx.humanOff--;
      Object.assign(ctx.stats, stats);
    }
    // Un groupe sans document n’a pas de valeur, même pour une somme : Elasticsearch le saute, ou le compte pour 0
    const zero = String(s.body.gap_policy || 'skip').toLowerCase() === 'insert_zeros';
    if (zero) col = `ifNull(if(doc_count > 0, ${col}, NULL), 0)`;
    else if (L.buckets || (L.fill && !L.pipes.length)) col = `if(doc_count > 0, ${col}, NULL)`;
  }
  const key = target.keyAlias || aliasOf(aggName);
  const as = (suffix, sql) => `${sql} AS ${aliasOf(`${s.name}_${suffix}`)}`;
  const stats = [
    as('count', `count(${col})`),
    as('min', `min(${col})`),
    as('max', `max(${col})`),
    as('avg', `avg(${col})`),
    as('sum', `sum(${col})`)
  ];
  // Elasticsearch n’interpole pas entre les groupes : il prend la valeur du groupe de rang arrondi
  const rank = p => `toUInt32(floor(${chNum(p, 'percents')} / 100 * (count(${col}) - 1) + 0.5)) + 1`;
  const sel = {
    avg_bucket: () => [`avg(${col}) AS ${A}`],
    sum_bucket: () => [`sum(${col}) AS ${A}`],
    min_bucket: () => [`min(${col}) AS ${A}`, as('key', `argMin(${key}, ${col})`)],
    max_bucket: () => [`max(${col}) AS ${A}`, as('key', `argMax(${key}, ${col})`)],
    stats_bucket: () => stats,
    extended_stats_bucket: () => [
      ...stats,
      as('variance', `varPop(${col})`),
      as('std_deviation', `stddevPop(${col})`),
      as('sum_of_squares', `sum(pow(${col}, 2))`)
    ],
    percentiles_bucket: () => [
      `[\n${(s.body.percents || [1, 5, 25, 50, 75, 95, 99])
        .map(p => `        arraySort(groupArray(${col}))[${rank(p)}]`)
        .join(',\n')}\n    ] AS ${A}`
    ]
  }[s.type]();
  return { sel, from };
}
function rootAggs(ctx, env, aggs) {
  const out = [];
  const metrics = [];
  const rest = {};
  const siblings = [];
  for (const [name, def] of Object.entries(aggs || {})) {
    const t = aggType(def);
    const b = def[t] || {};
    if (METRIC_TYPES.has(t)) metrics.push(...metricDef(ctx, name, t, b));
    else if (SIBLING_PIPES.has(t)) siblings.push({ name, type: t, body: b });
    else if (t === 'filter' && Object.values(aggChildren(def)).every(d => METRIC_TYPES.has(aggType(d)))) {
      ctx.humanOff++;
      const c = tq(ctx, b) || '1';
      ctx.humanOff--;
      metrics.push({ alias: aliasOf(`${name}_doc_count`), render: () => `countIf(${c})` });
      for (const [mn, md] of Object.entries(aggChildren(def))) {
        const mt = aggType(md);
        metricDef(ctx, `${name}_${mn}`, mt, md[mt] || {}).forEach(m =>
          metrics.push({ alias: m.alias, render: () => m.render(c, true) })
        );
      }
      ctx.stats.ok++;
    } else rest[name] = def;
  }
  const table = ctx.view && ctx.view.table && !ctx.view.table.path.length ? ctx.view.table : null;
  if (table) {
    ctx.rootLevel = { name: '', metrics, pipes: [], keys: [], subAggs: aggs || {} };
    const core = sqlSelect({
      select: ['count() AS doc_count'].concat(metrics.map(m => `${m.render(null, true)} AS ${m.alias}`)),
      from: env.table,
      where: env.baseWhere
    });
    out.push({ title: fr`Mesures globales`, sql: tableQuery(ctx, table, { ctes: [], core, path: [], order: [] }) });
    return out;
  }
  if (metrics.length)
    out.push({
      title: fr`Mesures globales`,
      sql: sqlSelect({
        select: metrics.map(m => `${m.render(null, true)} AS ${m.alias}`),
        from: env.table,
        where: env.baseWhere
      })
    });
  walkAggs(ctx, env, rest, [], out);
  for (const s of siblings) {
    let sel, from;
    try {
      ({ sel, from } = siblingPipe(ctx, env, s, out));
    } catch (e) {
      todo(ctx, `pipeline ${s.type}`, e.message, {
        invalid: e.esRefusal,
        emit: 'statement',
        kind: s.type,
        source: { [s.name]: { [s.type]: s.body } }
      });
      continue;
    }
    out.push({
      title: fr`Pipeline ${s.name}`,
      sql: `SELECT\n${sel.map(x => '    ' + x).join(',\n')}\nFROM (\n${indent(from, '    ')}\n)`
    });
    ctx.stats.ok++;
  }
  return out;
}

/* ---------- Documents (hits) ---------- */
function selectList(ctx, dsl) {
  const cols = [];
  const src = dsl._source;
  // « * » est toutes les colonnes ; un motif (http.*) devient COLUMNS('regex'), jamais un nom de colonne entre accents graves
  const addField = f => {
    const name = String(f).replace(/\.keyword$/, '');
    let col;
    if (name === '*') col = '*';
    else if (name.includes('*')) {
      col = `COLUMNS(${chStr(globToRe(name))})`;
      ctx.notes.add(
        'opt',
        fr`Motif de champs → COLUMNS()`,
        fr`COLUMNS('regex') sélectionne dynamiquement les colonnes dont le nom correspond.`
      );
    } else col = mapField(ctx, f);
    if (!cols.includes(col)) cols.push(col);
  };
  if (src === false) {
    /* rien */
  } else if (typeof src === 'string') addField(src);
  else if (Array.isArray(src)) src.forEach(addField);
  else if (isObj(src)) {
    [].concat(src.includes || src.include || []).forEach(addField);
    const ex = [].concat(src.excludes || src.exclude || []);
    if (ex.length) {
      // Elasticsearch exclut un champ avec ses sous-champs, et accepte des motifs : une seule expression régulière,
      // que EXCEPT('regex') applique. Une liste de noms ignorerait en silence un motif ou un nom absent.
      const raw = c => (c.startsWith('`') ? c.slice(1, -1).replace(/\\(.)/g, '$1') : c);
      const re =
        '^(?:' +
        ex
          .map(f =>
            String(f).includes('*') ? String(f).split('*').map(escRe).join('.*') : escRe(raw(mapField(ctx, f)))
          )
          .join('|') +
        ')(?:\\..*)?$';
      const kept = cols
        .filter(c => c.startsWith('COLUMNS(') || c === '*' || !new RegExp(re).test(raw(c)))
        .map(c => (c.startsWith('COLUMNS(') || c === '*' ? `${c} EXCEPT (${chStr(re)})` : c));
      cols.splice(0, cols.length, ...(cols.length ? kept : [`* EXCEPT (${chStr(re)})`]));
      ctx.stats.ok++;
    }
  }
  for (const f of [].concat(
    dsl.fields || [],
    dsl.docvalue_fields || [],
    (dsl.stored_fields || []).filter(x => x !== '_none_')
  ))
    addField(isObj(f) ? f.field : f);
  // Discover demande « * » et @timestamp : * couvre déjà toutes les colonnes
  if (cols.includes('*')) cols.splice(0, cols.length, '*');
  for (const [n, sf] of Object.entries(dsl.script_fields || {})) {
    try {
      const sc = sf.script || sf;
      const r = painlessToSQL(ctx, typeof sc === 'string' ? sc : sc.source, { mode: 'expr', params: sc.params || {} });
      cols.push(`${r.sql} AS ${aliasOf(n)}`);
      ctx.stats.ok++;
    } catch (e) {
      const m = todo(ctx, `script_field ${n}`, e.message, {
        emit: 'null',
        kind: 'script_fields',
        source: { [n]: sf }
      });
      cols.push(`${m} AS ${aliasOf(n)}`);
    }
  }
  if (!cols.length || cols[0] === '*') {
    if (!cols.length) cols.push('*');
    ctx.notes.add(
      'opt',
      fr`SELECT * sur une base colonnaire`,
      fr`ClickHouse lit chaque colonne séparément : listez uniquement les champs utiles dans _source pour réduire fortement les lectures disque.`
    );
  }
  return cols;
}
function sortList(ctx, sort) {
  if (!sort) return Object.assign([], { keys: [] });
  const arr = Array.isArray(sort) ? sort : [sort];
  const out = [];
  out.keys = [];
  for (const s of arr) {
    let f,
      o = {};
    if (typeof s === 'string') {
      f = s;
      o = { order: s === '_score' ? 'desc' : 'asc' };
    } else {
      f = Object.keys(s)[0];
      o = isObj(s[f]) ? s[f] : { order: s[f] };
    }
    if (f === '_score') {
      ctx.notes.add('info', fr`Tri par _score ignoré`, fr`Pas de score de pertinence en SQL.`);
      continue;
    }
    if (f === '_doc' || f === '_shard_doc') continue;
    // Le sens est recopié dans le SQL : comme pour les agrégations (parseOrder), seuls asc et desc passent
    const dir = String(o.order || 'asc').toLowerCase();
    if (dir !== 'asc' && dir !== 'desc')
      throw new Error(fr`sens de tri inconnu pour ${f} : ${JSON.stringify(o.order)}`);
    if (f === '_script') {
      try {
        const sc = o.script;
        const r = painlessToSQL(ctx, typeof sc === 'string' ? sc : sc.source, {
          mode: 'expr',
          params: sc.params || {}
        });
        out.push(`${r.sql} ${dir.toUpperCase()}`);
        out.keys.push({ expr: r.sql, desc: dir === 'desc', index: arr.indexOf(s), field: null });
        ctx.stats.ok++;
      } catch (e) {
        const m = todo(ctx, fr`tri scripté`, e.message, { emit: 'null', kind: 'script_sort', source: s });
        out.push(`${m} ${dir.toUpperCase()}`);
      }
      continue;
    }
    if (f === '_geo_distance') {
      const m = todo(ctx, fr`tri _geo_distance`, fr`Utilisez ORDER BY geoDistance(lon, lat, x, y).`, {
        emit: 'null',
        kind: '_geo_distance',
        source: s
      });
      out.push(m);
      continue;
    }
    let e = mapField(ctx, f);
    // Champ multivalué : Elasticsearch trie sur le minimum en croissant, le maximum en décroissant (ou selon mode) ;
    // un document sans valeur va à la fin
    const ft = fieldType(ctx, f);
    if (ft && ft.array) {
      const mode = { min: 'arrayMin', max: 'arrayMax', avg: 'arrayAvg', sum: 'arraySum' }[
        o.mode || (dir === 'desc' ? 'max' : 'min')
      ];
      if (!mode) throw new Error(fr`mode de tri inconnu pour ${f} : ${JSON.stringify(o.mode)}`);
      const by = collation(ctx, f);
      const list = by ? `arrayMap(x -> ${by.rank('x')}, ${e})` : e;
      e = `if(empty(${e}), NULL, ${mode}(${list}))`;
    }
    const ranked = collation(ctx, f);
    // Chaîne vide qui dit l’absence (empty_as_missing) : NULL la renvoie à la fin
    if (emptyIsMissing(ctx, ft)) e = `nullIf(${e}, '')`;
    // Attribut d’une Map : une clé absente vaut la chaîne vide, qui passerait en tête ; NULL la renvoie à la fin, comme Elasticsearch
    if (ft && ft.presence && !ft.nullable) e = `if(${ft.presence}, ${e}, NULL)`;
    if (ft && ft.attr && ft.kind === 'string' && !ft.declared)
      ctx.notes.add(
        'warn',
        fr`Tri sur l’attribut ${f}`,
        fr`Son type n’est pas déclaré : les valeurs sont triées comme des chaînes (« 100 » avant « 99 »). Déclarez-le dans clickhouse.attribute_types si c’est un nombre ou une date.`
      );
    if (o.missing !== undefined && o.missing !== '_last' && o.missing !== '_first')
      e = `ifNull(${e}, ${valueFor(ctx, f, o.missing)})`;
    if (ranked && !(ft && ft.array)) e = ranked.rank(e);
    out.push(`${e} ${dir.toUpperCase()}${o.missing === '_first' ? ' NULLS FIRST' : ''}`);
    // Clé de tri et position de sa valeur dans search_after (_score, _doc et _shard_doc n’ont pas de colonne)
    out.keys.push({
      expr: e,
      desc: dir === 'desc',
      index: arr.indexOf(s),
      field: f,
      ranked,
      nullsFirst: o.missing === '_first',
      nullable: mayBeNull(ctx, e) || /\bNULL\b|\bnullIf\(/.test(e)
    });
  }
  return out;
}
// Clauses dont le score départage les documents : du texte cherché, ou plusieurs conditions facultatives. Un filtre n’en a pas
const SCORED =
  /^(match|match_phrase|match_phrase_prefix|match_bool_prefix|multi_match|combined_fields|query_string|simple_query_string|more_like_this|function_score|script_score|rank_feature|distance_feature|fuzzy|semantic|knn|rrf)$/;
function scored(q, depth = 0) {
  if (!isObj(q) || depth > MAX_DSL_DEPTH) return false;
  const [type] = Object.keys(q);
  const body = q[type];
  if (SCORED.test(type)) return true;
  if (!isObj(body)) return false;
  const list = x => (x === undefined ? [] : [].concat(x));
  if (type === 'bool')
    return list(body.should).length > 1 || [...list(body.must), ...list(body.should)].some(x => scored(x, depth + 1));
  if (type === 'dis_max') return list(body.queries).some(x => scored(x, depth + 1));
  if (type === 'nested' || type === 'has_child' || type === 'has_parent') return scored(body.query, depth + 1);
  if (type === 'boosting') return scored(body.positive, depth + 1);
  return false;
}
// Le premier critère d’Elasticsearch est le score : sans lui, les documents gardés par LIMIT ne sont pas les mêmes
function relevanceNote(ctx, sort, size) {
  const first = [].concat(sort || '_score')[0];
  if ((first !== '_score' && !(isObj(first) && '_score' in first)) || !scored(ctx.query)) return;
  ctx.stats.approx++;
  ctx.notes.add(
    'warn',
    fr`Documents choisis par pertinence`,
    fr`Elasticsearch rend les ${size} documents les mieux notés pour cette recherche. SQL n’a pas de score : la traduction trouve les mêmes documents, mais en garde d’autres dès qu’il y en a plus de ${size}. Ajoutez un tri (sort) si l’ordre ne dépend pas du score.`
  );
}
function hitsQuery(ctx, env, dsl, where) {
  const size = dsl.size !== undefined ? chInt(dsl.size, 'size') : 10;
  const from = chInt(dsl.from || 0, 'from');
  if (!size) return null;
  const cols = selectList(ctx, dsl);
  let order = sortList(ctx, dsl.sort);
  if (dsl.size !== undefined || !(dsl.aggs || dsl.aggregations)) relevanceNote(ctx, dsl.sort, size);
  const tf = [...ctx.dateFields][0] || (ctx.cfg.clickhouse.time_field ? chIdent(ctx.cfg.clickhouse.time_field) : null);
  if (!order.length && tf) {
    order = [`${tf} DESC`];
    ctx.notes.add(
      'info',
      fr`Tri par défaut`,
      fr`Sans tri explicite, Elasticsearch classe par pertinence. Ici : ${tf} décroissant, le plus proche d’un usage « logs récents ».`
    );
  }
  const w = where.slice();
  let limitBy = null;
  if (dsl.search_after && dsl.sort) {
    // Chaque valeur du curseur est rapportée à sa clé de tri : celles de _score, _doc et _shard_doc sont écartées avec leur clé
    const keys = order.keys || [];
    // Elasticsearch renvoie la valeur de tri d’une date en epoch millis
    const val = k => {
      const v = dsl.search_after[k.index];
      if (k.ranked) return k.ranked.value(v);
      return typeof v === 'number' && k.field && isDateField(ctx, k.field) ? epochMillisSQL(v) : chVal(v);
    };
    // Un document sans la valeur de tri : Elasticsearch donne null pour un texte, et la plus grande ou la plus petite
    // valeur de 64 bits pour un nombre ou une date
    const none = k => {
      const v = dsl.search_after[k.index];
      return v === null || v === undefined || (typeof v === 'number' && Math.abs(v) >= 9223372036854775807);
    };
    const same = k => (none(k) ? `isNull(${k.expr})` : `${k.expr} = ${val(k)}`);
    const after = k => {
      if (none(k)) return k.nullsFirst ? `isNotNull(${k.expr})` : null;
      const cmp = `${k.expr} ${k.desc ? '<' : '>'} ${val(k)}`;
      return k.nullable && !k.nullsFirst ? `(${cmp} OR isNull(${k.expr}))` : cmp;
    };
    if (keys.some(k => k.nullable || none(k))) {
      // Une valeur absente n’est ni avant ni après une autre pour ClickHouse : ses documents se cherchent à part
      const branches = keys
        .map((k, i) =>
          after(k) === null
            ? null
            : andJoin(
                keys
                  .slice(0, i)
                  .map(same)
                  .concat([after(k)])
              )
        )
        .filter(Boolean);
      w.push(branches.length ? orJoin(branches) : 'false');
    } else if (keys.length && keys.every(k => k.desc === keys[0].desc)) {
      w.push(`(${keys.map(k => k.expr).join(', ')}) ${keys[0].desc ? '<' : '>'} (${keys.map(val).join(', ')})`);
    } else if (keys.length) {
      // Sens mélangés : la comparaison de tuples ne s’applique plus, on développe clé par clé
      w.push(
        orJoin(
          keys.map((k, i) =>
            andJoin(
              keys
                .slice(0, i)
                .map(p => `${p.expr} = ${val(p)}`)
                .concat([`${k.expr} ${k.desc ? '<' : '>'} ${val(k)}`])
            )
          )
        )
      );
    }
    ctx.stats.ok++;
  }
  if (dsl.collapse && dsl.collapse.field) {
    limitBy = { n: 1, by: [mapField(ctx, dsl.collapse.field)] };
    ctx.stats.ok++;
    ctx.notes.add(
      'opt',
      'collapse → LIMIT 1 BY',
      fr`Un seul document par valeur de ${dsl.collapse.field}, en une passe (inner_hits non repris).`
    );
  }
  const settings = [];
  if (dsl.timeout) {
    const m = /^(\d+)(ms|s|m)?$/.exec(String(dsl.timeout));
    if (m)
      settings.push(`max_execution_time = ${Math.max(1, Math.ceil(+m[1] * { ms: 0.001, s: 1, m: 60 }[m[2] || 's']))}`);
  }
  if (dsl.terminate_after)
    ctx.notes.add(
      'info',
      'terminate_after',
      fr`Pas d’équivalent exact ; max_rows_to_read peut borner le volume lu (la requête échoue alors au lieu de tronquer).`
    );
  if (dsl.highlight)
    ctx.notes.add('info', fr`highlight ignoré`, fr`La mise en évidence se fait côté application en SQL.`);
  const human =
    fr`renvoie ${size} document${size > 1 ? 's' : ''}` +
    (order.length ? fr` triés par ${order[0].replace(/ DESC.*/, fr` (décroissant)`).replace(/ ASC.*/, '')}` : '') +
    (dsl.collapse ? fr`, un par ${dsl.collapse.field}` : '');
  ctx.human.hits = human;
  return sqlSelect({
    select: cols,
    from: env.table,
    where: w,
    orderBy: order,
    limitBy,
    limit: size,
    offset: from,
    settings
  });
}

/* ---------- Entrée principale ---------- */
/*
 * Une requête sur logs-* qui filtre sur _index ne lit en fait que cet index. S’il a sa propre table dans la configuration,
 * c’est elle qui est lue, et le filtre n’a plus d’objet.
 */
function narrowedTable(ctx, dsl, index) {
  const map = Object.entries(ctx.cfg.clickhouse.index_mapping || {});
  const names = new Set();
  const visit = q => {
    if (Array.isArray(q)) return q.forEach(visit);
    if (!isObj(q)) return undefined;
    if (isObj(q.bool)) return [q.bool.filter, q.bool.must].forEach(visit);
    for (const t of ['term', 'match', 'match_phrase', 'wildcard']) {
      const raw = isObj(q[t]) ? q[t]._index : undefined;
      const v = isObj(raw) ? (raw.value ?? raw.query ?? raw.wildcard) : raw;
      if (typeof v === 'string') names.add(v);
    }
    return undefined;
  };
  visit(dsl.query);
  if (names.size !== 1) return null;
  const [name] = names;
  const own = map.find(([pat]) => pat === name);
  if (!own || own[1] === resolveTable({ cfg: ctx.cfg, notes: { add() {} } }, index).table) return null;
  ctx.indexRead = name;
  return { table: own[1], index: name, matched: own[0] };
}
export function resolveTable(ctx, index) {
  const ch = ctx.cfg.clickhouse;
  const parts = String(index || '')
    .split(',')
    .map(x => x.trim())
    .filter(Boolean);
  const map = Object.entries(ch.index_mapping || {});
  // Le motif entier, tel qu’il est écrit dans la configuration, l’emporte sur un motif plus large
  const whole = parts.join(',');
  const exact = map.find(([pat]) => pat.replace(/\s/g, '') === whole);
  if (exact) return { table: exact[1], index: whole, matched: exact[0] };
  const idx = parts[0] || '';
  if (idx) {
    const tables = new Set(
      parts.map(x => (map.find(([pat]) => pat === x || new RegExp(globToRe(pat)).test(x)) || [])[1])
    );
    if (tables.size > 1)
      ctx.notes.add(
        'warn',
        fr`Plusieurs index, plusieurs tables`,
        fr`« ${whole} » réunit des index rangés dans des tables différentes ; le SQL ne lit que la première. Donnez au motif entier sa propre entrée dans clickhouse.index_mapping (une vue qui réunit les tables, ou une table de moteur Merge).`
      );
    for (const [pat, table] of Object.entries(ch.index_mapping || {})) {
      if (pat === idx || new RegExp(globToRe(pat)).test(idx)) return { table, index: idx, matched: pat };
    }
    const guess = `${ch.database || 'default'}.${
      idx
        .replace(/\*$/, '')
        .replace(/[^A-Za-z0-9_]+/g, '_')
        .replace(/_+$/, '') || 'events'
    }`;
    ctx.notes.add(
      'warn',
      fr`Index sans correspondance`,
      fr`« ${idx} » n’a pas de table associée dans la configuration : ${guess} est utilisée par défaut.`
    );
    return { table: guess, index: idx, matched: null };
  }
  return { table: ch.default_table || `${ch.database}.events`, index: '', matched: null };
}
export function preprocessDSL(text) {
  return text.replace(/"""([\s\S]*?)"""/g, (m, inner) => JSON.stringify(inner.replace(/^\n+|\s+$/g, '')));
}
/*
 * Place les champs runtime dont la requête se sert : en colonnes de la CTE « base » quand elle existe
 * (chaque CTE les lit alors comme des colonnes ordinaires), sinon en expressions WITH.
 */
function withClause(ctx, sql) {
  const rts = Object.values(ctx.runtime).filter(r => r.sql);
  const bare = r => r.alias.replace(/`/g, '');
  const used = new Set();
  const visit = s => {
    for (const r of rts) {
      if (used.has(bare(r)) || !new RegExp('(^|[^A-Za-z0-9_.])' + escRe(bare(r)) + '($|[^A-Za-z0-9_])').test(s))
        continue;
      used.add(bare(r));
      visit(r.sql);
    }
  };
  visit(sql);
  const defs = rts.filter(r => used.has(bare(r))).map(r => `${r.sql} AS ${r.alias}`);
  const cites = (s, n) => new RegExp(`(^|[^A-Za-z0-9_.])${n}($|[^A-Za-z0-9_])`).test(s);
  // Valeurs constantes de la requête (pas automatique) : en tête, chacune avant celles qui la lisent
  const consts = [...(ctx.constants || [])];
  const kept = consts.filter(
    ([n], i) => cites(sql, n) || consts.slice(i + 1).some(([m, x]) => cites(sql, m) && cites(x, n))
  );
  const head = kept.map(([n, x]) => `${x} AS ${n}`);
  if (sql.includes(RUNTIME_COLUMNS)) {
    sql = sql.replace(RUNTIME_COLUMNS, () => defs.map(d => `,\n            ${d}`).join(''));
    defs.length = 0;
  }
  defs.unshift(...head);
  if (!defs.length) return sql;
  // Une seule clause WITH : les champs runtime d’abord, puis les CTE de la requête
  const list = defs.map(d => `    ${d}`).join(',\n');
  return sql.startsWith('WITH\n') ? `WITH\n${list},\n${sql.slice(5)}` : `WITH\n${list}\n${sql}`;
}
function sentence(h) {
  const parts = [];
  const where = h.filters.concat(h.text);
  let s = '';
  if (where.length) s += fr`garde les documents où ${where.join(', ')}`;
  if (h.excludes.length) s += where.length ? fr`, sauf ${h.excludes.join(', ')}` : fr`écarte ${h.excludes.join(', ')}`;
  if (s) parts.push(s);
  if (h.groups.length)
    parts.push(
      `${parts.length ? fr`puis regroupe` : fr`regroupe`} ${h.groups.join(fr`, puis `)}${h.metrics.length ? fr`, avec ${h.metrics.join(', ')}` : ''}`
    );
  else if (h.metrics.length) parts.push(`${parts.length ? fr`puis calcule` : fr`calcule`} ${h.metrics.join(', ')}`);
  if (h.hits) parts.push(`${parts.length ? fr`et ` : ''}${h.hits}`);
  let out = parts
    .join(', ')
    .replace(/^puis /, '')
    .replace(/^et /, '');
  if (!out) return h.period ? fr`Sur ${h.period}, renvoie tous les documents.` : fr`Renvoie tous les documents.`;
  if (h.period) out = fr`Sur ${h.period}, ${out}`;
  out = out.charAt(0).toUpperCase() + out.slice(1);
  return out.replace(/\s+,/g, ',') + '.';
}

// Un champ runtime sert s’il est cité ailleurs dans la requête, ou si « fields » demande un motif qui le couvre
function runtimeUsed(name, dsl) {
  const others = Object.entries(dsl.runtime_mappings || {}).filter(([k]) => k !== name);
  const text = JSON.stringify(Object.assign({}, dsl, { runtime_mappings: others }));
  if (text.includes(name)) return true;
  return []
    .concat(dsl.fields || [])
    .map(f => (isObj(f) ? f.field : f))
    .some(
      f => typeof f === 'string' && f.includes('*') && new RegExp(`^${escRe(f).replace(/\\\*/g, '.*')}$`).test(name)
    );
}
export function translateDSL(input, cfg, opts) {
  // Première passe à blanc : elle relève les colonnes citées, que les alias de la seconde passe éviteront
  const columns = new Set();
  aliasGuard.columns = new Set();
  aliasGuard.renamed = new Map();
  try {
    const first = translateRequest(input, cfg, opts, columns);
    aliasGuard.columns = columns;
    aliasGuard.renamed = new Map();
    const lostParams = first && first.lostParams && first.lostParams.length ? first.lostParams : null;
    return translateRequest(input, cfg, lostParams ? Object.assign({}, opts, { lostParams }) : opts, new Set());
  } catch (e) {
    // Garde-fou : une construction hors de portée (pile épuisée) devient un refus, pas une erreur interne
    if (e instanceof RangeError) return { error: fr`Requête trop imbriquée pour être traduite.` };
    throw e;
  } finally {
    aliasGuard.columns = new Set();
    aliasGuard.renamed = new Map();
  }
}
function translateRequest(input, cfg, opts, columns) {
  opts = opts || {};
  const ctx = makeDslCtx(cfg);
  ctx.columns = columns;
  ctx.opts = opts;
  // Ce que Kibana ajoute à la requête (kibana-table.js) : groupe « Autre », pas automatique, colonnes calculées
  ctx.view = opts.view || null;
  ctx.constants = new Map();
  ctx.integers = new Map();
  let text = String(input || '').trim();
  let index = opts.index || '';
  let endpoint = '_search';
  if (!text) return { empty: true };
  const m = /^(GET|POST)\s+(\S+)[^\n]*\n?/i.exec(text);
  if (m) {
    const segs = m[2].replace(/^\//, '').split('/');
    if (segs[0] && !segs[0].startsWith('_')) {
      index = segs[0];
      endpoint = segs[1] || '_search';
    } else endpoint = segs[0] || '_search';
    text = text.slice(m[0].length).trim();
  }
  let dsl;
  try {
    dsl = text ? JSON.parse(preprocessDSL(text)) : {};
  } catch (e) {
    return { error: fr`JSON invalide : ${e.message}` };
  }
  if (!isObj(dsl)) return { error: fr`La requête doit être un objet JSON.` };
  if (dsl.params && isObj(dsl.params.body)) {
    index = index || dsl.params.index || '';
    dsl = dsl.params.body;
  } else if (isObj(dsl.body) && (dsl.index || Object.keys(dsl).length <= 3)) {
    index = index || dsl.index || '';
    dsl = dsl.body;
  }
  // Au-delà, la traduction récursive épuiserait la pile ; Elasticsearch limite lui aussi l’imbrication
  if (jsonDepth(dsl) > MAX_DSL_DEPTH)
    return { error: fr`Requête refusée : imbriquée sur plus de ${MAX_DSL_DEPTH} niveaux.` };
  for (const [, f] of JSON.stringify(dsl.aggs || dsl.aggregations || {}).matchAll(
    /"(?:geo(?:tile|hash|hex)_grid|geo_centroid|geo_bounds|point)":\{"field":"([^"]+)"/g
  ))
    ctx.points.add(f);
  const check = checkDSL(dsl);
  if (check.errors.length) {
    const more = check.errors.length - 1;
    return {
      error: fr`Requête refusée, comme Elasticsearch la refuserait : ${check.errors[0]}${more ? fr` (et ${more} autre${more > 1 ? 's' : ''} erreur${more > 1 ? 's' : ''})` : ''}.`
    };
  }
  const period = ctx.view ? ctx.view.time || { from: '{{time_from}}', to: '{{time_to}}' } : null;
  const tpl = extractTemplates(period ? { dsl, period } : dsl);
  dsl = period ? tpl.dsl.dsl : tpl.dsl;
  ctx.params = tpl.params;
  if (period) {
    ctx.period = tpl.dsl.period;
    // La période ne figure dans le SQL que si un calcul s’en sert
    for (const v of Object.values(ctx.period)) consumeParam(ctx, v);
  }
  const fail = msg => ({ error: restoreTemplates(msg, ctx.params) });
  const lost = (opts.lostParams || []).map(p => ({
    kind: 'todo',
    label: fr`modèle « ${p.source} »`,
    detail: fr`La valeur n’est connue qu’à l’exécution, mais cet emplacement (recherche plein texte, intervalle, taille…) demande une valeur fixée à la traduction.`
  }));
  const guards = applyStrictIssues(ctx, check.issues.concat(tpl.issues, lost));
  const { table, matched } = narrowedTable(ctx, dsl, index) || resolveTable(ctx, index);
  ctx.table = table;
  // Profil de la table visée (clickhouse.tables) : schéma, renommages, attributs
  try {
    ctx.cfg = tableConfig(cfg, table);
  } catch (e) {
    return fail(e.message);
  }
  ctx.schema = hasSchema(ctx.cfg);
  ctx.targets = new Map();
  ctx.query = dsl.query;
  const env = { table, baseWhere: [] };
  // Champs runtime
  // Kibana joint à chaque requête tous les champs runtime de la vue de données : ceux que rien ne lit n’y changent rien
  const all = dsl.runtime_mappings || {};
  const idle = new Set(Object.keys(all).filter(name => !runtimeUsed(name, dsl)));
  const rtm = Object.fromEntries(Object.entries(all).filter(([name]) => !idle.has(name)));
  if (idle.size)
    ctx.notes.add(
      'info',
      idle.size > 1 ? fr`Champs runtime inutilisés` : fr`Champ runtime inutilisé`,
      fr`${[...idle].join(', ')} : aucune partie de la requête ne lit ce champ calculé, il n’est donc pas traduit.`
    );
  for (const name of Object.keys(rtm))
    ctx.runtime[name] = { alias: chIdent(rawAlias(name)), type: rtm[name].type, sql: null };
  for (const [name, def] of Object.entries(rtm)) {
    const r = ctx.runtime[name];
    if (!def.script) {
      ctx.notes.add(
        'info',
        fr`Champ runtime « ${name} » sans script`,
        fr`Il masque simplement un champ existant : la colonne est lue directement.`
      );
      delete ctx.runtime[name];
      continue;
    }
    const sc = def.script;
    const src = typeof sc === 'string' ? sc : sc.source;
    r.busy = true;
    try {
      const out = painlessToSQL(ctx, src, { mode: 'emit', params: (isObj(sc) && sc.params) || {}, rtType: def.type });
      r.sql = out.sql;
      r.tree = out.tree;
      r.name = name;
      // Le script lit une colonne du même nom que le champ : l’alias est distingué (hors chaînes, qui ne sont pas des colonnes)
      if (
        new RegExp('(^|[^A-Za-z0-9_])' + escRe(r.alias) + '($|[^A-Za-z0-9_])').test(
          out.sql.replace(/'(?:[^'\\]|\\.)*'/g, "''")
        )
      )
        r.alias = chIdent(rawAlias(name + '_rt'));
      // Le champ runtime vaut NULL s’il lit une colonne Nullable, ou quand le script n’émet rien
      r.nullable = mayBeNull(ctx, r.sql) || /\bNULL\b/.test(r.sql.replace(/'(?:[^'\\]|\\.)*'/g, "''"));
      if (r.nullable) ctx.nullableCols.add(r.alias);
      ctx.stats.ok++;
      H(ctx, 'runtime', name);
    } catch (e) {
      ctx.stats.ko++;
      ctx.notes.add('err', fr`Champ runtime « ${name} » non traduit`, fr`Painless : ${e.message}.`, src);
      r.sql = ctx.holes.add({
        kind: 'runtime_mappings',
        slot: 'ch.expr',
        source: { [name]: def },
        reason: fr`Painless : ${e.message}.`,
        title: fr`champ runtime ${name}`,
        marker: id => aihSqlNull(fr`champ runtime ${name}`, id)
      }).marker;
    }
    r.busy = false;
  }
  // Requête
  let where = [];
  try {
    where = dsl.query ? conjunctsOf(ctx, dsl.query) : [];
  } catch (e) {
    return fail(fr`Requête non analysable : ${e.message}`);
  }
  // Élément à reprendre hors des clauses (option, paramètre, modèle) : la requête s’arrête sur throwIf
  where = where.concat(guards);
  env.baseWhere = where;
  const statements = [];
  try {
    if (endpoint === '_count') {
      statements.push({ title: fr`Comptage`, sql: sqlSelect({ select: ['count() AS count'], from: table, where }) });
      ctx.human.hits = fr`compte les documents`;
    } else {
      const aggs = dsl.aggs || dsl.aggregations || (ctx.view && ctx.view.table ? {} : null);
      if (aggs) {
        ctx.aggMode = true;
        ctx.baseWhere = where;
        statements.push(...rootAggs(ctx, env, aggs));
      }
      let hw = where;
      if (dsl.post_filter) {
        ctx.humanOff++;
        hw = where.concat(conjunctsOf(ctx, dsl.post_filter));
        ctx.humanOff--;
        ctx.notes.add(
          'info',
          'post_filter',
          fr`Appliqué uniquement à la liste des documents, pas aux agrégations, comme dans Elasticsearch.`
        );
      }
      const hq = hitsQuery(ctx, env, dsl, hw);
      if (hq) {
        statements.push({ title: 'Documents', sql: hq });
        if (dsl.size === undefined && (dsl.aggs || dsl.aggregations))
          ctx.notes.add(
            'info',
            fr`size absent`,
            fr`Elasticsearch renvoie aussi 10 documents par défaut. Ajoutez "size": 0 pour ne garder que les agrégations.`
          );
      }
      if (dsl.track_total_hits === true)
        statements.push({
          title: fr`Total (track_total_hits)`,
          sql: sqlSelect({ select: ['count() AS total'], from: table, where: hw })
        });
    }
  } catch (e) {
    // Paramètre invalide (taille, sens de tri…) ou construction hors de portée : mieux vaut refuser
    // la requête, comme Elasticsearch le fait d’un paramètre invalide, que renvoyer un SQL douteux
    return fail(fr`Traduction impossible : ${e.message}`);
  }
  // Elasticsearch refuserait la requête (HTTP 400) : elle est « non reconnue », comme une requête que la vérification
  // stricte refuse. Il n’y a rien à traduire, et AI help propose de corriger l’entrée (input.fix), pas de la remplir.
  if (ctx.invalid.length) {
    const more = ctx.invalid.length - 1;
    return fail(
      fr`Requête refusée, comme Elasticsearch la refuserait : ${ctx.invalid[0]}${more ? fr` (et ${more} autre${more > 1 ? 's' : ''} erreur${more > 1 ? 's' : ''})` : ''}.`
    );
  }
  if (!statements.length)
    statements.push({ title: fr`Comptage`, sql: sqlSelect({ select: ['count() AS count'], from: table, where }) });
  // AI help : une construction non traduite qui ne laissait aucun SQL (agrégation, pipeline) devient une instruction-trou
  // explicite sous son titre. Elle lit la CTE base (le filtre commun), comme le demandera le contrat ch.statement.
  const baseCte = `base AS (\n${sqlSelect({ select: ['*'], from: table, where }, '    ')}\n)`;
  for (const hs of ctx.holeStatements) statements.push({ title: hs.title, sql: `WITH ${baseCte}\n${hs.sql}` });
  // Conseils
  if (ctx.dateFields.size) {
    const tf = [...ctx.dateFields][0];
    ctx.notes.add(
      'opt',
      fr`Filtre temporel et clé de tri`,
      fr`Le filtre sur ${tf} n’élague les données que si la table est partitionnée par date et si ${tf} figure dans la clé de tri, après les colonnes de faible cardinalité les plus filtrées.`,
      fr`-- Exemple de schéma adapté\nPARTITION BY toYYYYMMDD(${tf})\nORDER BY (${[...ctx.groupCols][0] || 'service'}, ${tf})`
    );
  }
  for (const col of ctx.textCols) {
    const base = col.replace(/[`.]/g, '_');
    ctx.notes.add(
      'opt',
      fr`Index plein texte sur ${col}`,
      fr`hasToken(lowerUTF8(${col}), …) exploite un index text construit sur la même expression : les blocs sans le mot sont sautés sans être lus. Le découpage splitByNonAlpha est celui de hasToken(). La taille de l’index dépend du nombre de mots distincts (identifiants, adresses IP) : mesurez-la dans system.data_skipping_indices. Un index tokenbf_v1 sur la même expression, de taille fixe par bloc, reste possible.`,
      `ALTER TABLE ${table}\n    ADD INDEX idx_${base}_text lowerUTF8(${col}) TYPE text(tokenizer = splitByNonAlpha);\nALTER TABLE ${table} MATERIALIZE INDEX idx_${base}_text;`
    );
  }
  if (ctx.leadingWildcard)
    ctx.notes.add(
      'opt',
      fr`Joker en tête de motif`,
      fr`Un motif qui commence par * impose de lire toute la colonne ${ctx.leadingWildcard}. Un index text à trigrammes sert LIKE '%motif%' dès 4 caractères (vérifié sur ClickHouse 26.9) : les blocs sans les trigrammes du motif sont sautés.`,
      `ALTER TABLE ${table}\n    ADD INDEX idx_${String(ctx.leadingWildcard).replace(/[^A-Za-z0-9_]/g, '_')}_ngram ${ctx.leadingWildcard} TYPE text(tokenizer = ngrams(3));\nALTER TABLE ${table} MATERIALIZE INDEX idx_${String(ctx.leadingWildcard).replace(/[^A-Za-z0-9_]/g, '_')}_ngram;`
    );
  if (ctx.attrUsed && ctx.attrUsed.size) {
    // Un attribut lu par la requête se lit dans toute la Map ou la colonne JSON : une colonne matérialisée se lit seule,
    // se compresse mieux et peut entrer dans la clé de tri. L’absence y reste un NULL, comme dans Elasticsearch.
    const attrs = [...ctx.attrUsed.values()].slice(0, 8);
    const colName = a => rawAlias(a.key).replace(/^_+/, '') || 'attribut';
    const typeOf = a =>
      a.type.kind === 'string'
        ? 'LowCardinality(Nullable(String))'
        : `Nullable(${a.type.kind === 'int' ? 'Int64' : a.type.kind === 'float' ? 'Float64' : a.type.kind === 'date' ? 'DateTime64(3)' : a.type.kind === 'bool' ? 'Bool' : 'String'})`;
    const expr = a => (a.presence && !a.type.nullable ? `if(${a.presence}, ${a.sql}, NULL)` : a.sql);
    const ddl = attrs
      .map(
        a =>
          `ALTER TABLE ${table}\n    ADD COLUMN ${chIdent(colName(a))} ${typeOf(a)} MATERIALIZED ${expr(a)};\nALTER TABLE ${table} MATERIALIZE COLUMN ${chIdent(colName(a))};`
      )
      .join('\n');
    const yaml = attrs.map(a => `--   ${a.field}: ${colName(a)}`).join('\n');
    ctx.notes.add(
      'opt',
      fr`Matérialiser les attributs les plus lus`,
      fr`${attrs.map(a => a.key).join(', ')} : chaque lecture d’un attribut parcourt toute la colonne ${[...new Set(attrs.map(a => a.column))].join(fr` et `)}. Une colonne MATERIALIZED se lit seule, se compresse mieux et peut entrer dans la clé de tri. La clé absente y devient NULL : exists et les exclusions gardent le sens d’Elasticsearch. Déclarez ensuite la colonne dans field_mapping, pour que la traduction la lise.`,
      fr`${ddl}\n-- puis, dans le profil de la table (clickhouse.tables, field_mapping) :\n${yaml}`
    );
  }
  if (ctx.groupCols.size)
    ctx.notes.add(
      'opt',
      fr`LowCardinality pour les regroupements`,
      fr`${[...ctx.groupCols].join(', ')} : si le nombre de valeurs distinctes reste sous ~10 000, le type LowCardinality(String) accélère nettement GROUP BY et réduit le stockage.`
    );
  if (statements.some(s => /\btop_\w+ AS \(\n/.test(s.sql)))
    ctx.notes.add(
      'info',
      fr`Top N imbriqués`,
      fr`Les terms imbriqués d’Elasticsearch (top N par parent) sont reproduits en deux temps : une CTE top_<nom> retient les N premiers groupes du parent, puis la requête principale s’y limite, avec des comptes exacts là où Elasticsearch les estime par shard. Le filtre commun est nommé une fois (CTE base). ordre_<nom> garde le rang des groupes du parent quand il ne se lit pas dans la ligne. ClickHouse recopie une CTE à chaque emploi : la table est lue une fois par CTE top_ et une fois par la requête principale. Une lecture unique demanderait d’agréger d’emblée tous les groupes : plus lent, et bien plus gourmand en mémoire dès qu’ils sont nombreux.`
    );
  // Modèles : marqueurs des littéraux → {nom:String} ; un marqueur hors littéral redevient lisible
  const grafana = !!opts.grafana;
  const finish = s =>
    restoreSQL(grafana ? bindGrafana(s, ctx.params, opts.variables) : bindParams(s, ctx.params), ctx.params);
  const statementsOut = statements.map(s => ({
    title: restoreTemplates(s.title, ctx.params),
    sql: finish(withClause(ctx, s.sql))
  }));
  // Le titre d’une instruction vient de la requête (nom d’agrégation) : il ne doit pas sortir de son commentaire
  const sql = statementsOut.map(s => `-- ${chComment(s.title)}\n${s.sql};`).join('\n\n');
  const params = (grafana ? grafanaParamsInSQL : paramsInSQL)(
    statementsOut.map(s => s.sql),
    ctx.params
  );
  if (params.found.length && grafana)
    ctx.notes.add(
      'info',
      fr`Variables Grafana`,
      fr`${params.found.map(p => p.source).join(', ')} : interpolées par Grafana (\${variable:singlequote}), une liste quand plusieurs valeurs sont choisies.`
    );
  else if (params.found.length) {
    const first = params.found[0].name;
    ctx.notes.add(
      'info',
      fr`Paramètres de requête`,
      fr`${params.found.map(p => `${p.source} → {${p.name}:${p.types.join(' | ')}}`).join(', ')}. La valeur est fournie à l’exécution : param_${first}=… dans l’URL de l’interface HTTP, --param_${first}=… avec clickhouse-client.`
    );
  }
  // Champs runtime : conseil de matérialisation, avec un index quand le champ sert de filtre
  for (const r of Object.values(ctx.runtime)) {
    if (!r.tree) continue;
    const chType =
      { keyword: 'String', long: 'Int64', double: 'Float64', date: 'DateTime64(3)', boolean: 'Bool', ip: 'String' }[
        r.type
      ] || 'String';
    const column = `ALTER TABLE ${table}\n    ADD COLUMN ${r.alias} ${r.nullable ? `Nullable(${chType})` : chType} MATERIALIZED ${r.sql};`;
    const bare = r.alias.replace(/`/g, '');
    const index = `ALTER TABLE ${table}\n    ADD INDEX idx_${bare} ${r.alias} TYPE bloom_filter GRANULARITY 4;\nALTER TABLE ${table} MATERIALIZE INDEX idx_${bare};`;
    if (r.filtered)
      ctx.notes.add(
        'opt',
        fr`Matérialiser et indexer « ${r.name} »`,
        fr`Ce champ runtime sert de filtre. Calculé à la volée, il oblige ClickHouse à lire chaque ligne : ni la clé de tri ni les index ne peuvent l’aider, ce qui pèse d’autant plus qu’il est comparé à une longue liste. Stocké comme colonne MATERIALIZED, il est calculé une fois à l’insertion ; un index de saut permet alors d’écarter des blocs entiers.`,
        `${column}\n${index}`
      );
    else
      ctx.notes.add(
        'opt',
        fr`Matérialiser « ${r.name} »`,
        fr`Un champ runtime est recalculé à chaque requête. Stocké comme colonne MATERIALIZED, il est calculé une fois à l’insertion et peut être indexé.`,
        column
      );
  }
  // Listes nommées : la table à créer et les lignes à y insérer accompagnent le SQL
  const lists = [...ctx.lists.values()].map(l => {
    const rows = l.values.map(v => `(${chStr(l.name)}, ${l.integers ? `'${v}'` : v})`);
    const create = `CREATE TABLE IF NOT EXISTS ${l.table}\n(\n    name LowCardinality(String),\n    value String\n)\nENGINE = ReplacingMergeTree\nORDER BY (name, value);`;
    const insert = shown => `INSERT INTO ${l.table} (name, value) VALUES\n    ${shown.join(',\n    ')};`;
    const preview =
      rows.length > 20
        ? fr`${insert(rows.slice(0, 20)).slice(0, -1)},\n    -- … ${rows.length - 20} autres valeurs : liste complète dans le champ « lists » de l’API, ou dans le fichier .lists.sql écrit par la CLI`
        : insert(rows);
    ctx.notes.add(
      'opt',
      fr`Liste nommée ${l.name} (${l.values.length} valeurs)`,
      fr`La liste est sortie du SQL et rangée dans ${l.table} sous le nom ${l.name}. Ce nom est l’empreinte de son contenu : la même liste dans une autre requête désigne la même ligne de table. Pour lui donner un nom lisible, déclarez clickhouse.lists.names: { ${l.fingerprint}: mon_nom }. Un IN sur sous-requête garde l’usage de la clé primaire d’un IN en clair.`,
      `${create}\n\n${preview}`
    );
    return {
      name: l.name,
      fingerprint: l.fingerprint,
      table: l.table,
      count: l.values.length,
      sql: `${create}\n\n${insert(rows)}`
    };
  });
  // Au-delà de max_query_size (256 Kio par défaut), ClickHouse refuse la requête
  const longest = statementsOut.reduce((n, s) => Math.max(n, s.sql.length), 0);
  if (longest > 262144)
    ctx.notes.add(
      'warn',
      fr`Requête trop longue pour ClickHouse`,
      fr`Une requête fait ${Math.round(longest / 1024)} Kio. Au-delà de 256 Kio, ClickHouse la refuse par défaut (max_query_size). Si une longue liste de valeurs en est la cause, clickhouse.lists.threshold la sort du SQL pour une table nommée.`
    );
  if (ctx.unknownCols && ctx.unknownCols.size) {
    ctx.stats.approx++;
    const list = [...ctx.unknownCols];
    ctx.notes.add(
      'warn',
      fr`Colonne${list.length > 1 ? 's' : ''} absente${list.length > 1 ? 's' : ''} du schéma`,
      fr`${list.join(', ')} : le schéma déclaré de ${table} (clickhouse.columns, profil de la table) ne ${list.length > 1 ? fr`les` : fr`la`} connaît pas. ClickHouse refusera la requête si la table ne ${list.length > 1 ? fr`les a` : fr`l’a`} pas : ajoutez ${list.length > 1 ? fr`ces colonnes` : fr`la colonne`} au schéma, ou une correspondance dans field_mapping.`
    );
  }
  if (!ctx.schema && ctx.schemaGaps.size) {
    const why = {
      absence: fr`La requête teste ou compte la présence d’un champ (exists, missing, value_count). Une colonne Nullable la garde ; dans une autre, un champ absent vaut la valeur par défaut et compte comme présent.`,
      multi: fr`La convention ECS déclare un des champs multivalué (tags, host.ip…). Si sa colonne est un Array, filtre et regroupement s’écrivent autrement.`
    };
    ctx.notes.add(
      'warn',
      fr`Schéma des colonnes non fourni`,
      fr`${[...ctx.schemaGaps].map(g => why[g]).join(' ')} Fournissez le mapping de l’index (section Schéma) ou renseignez clickhouse.columns : la traduction suivra le type réel.`
    );
  }
  for (const [name, alias] of aliasGuard.renamed)
    ctx.notes.add(
      'warn',
      fr`Agrégation « ${name} » renommée ${alias}`,
      fr`${rawAlias(name)} est aussi une colonne citée par la requête : un alias du même nom la masquerait partout, y compris dans WHERE. La colonne de résultat s’appelle donc ${alias}.`
    );
  const order = { err: 0, warn: 1, opt: 2, info: 3 };
  ctx.notes.list.sort((a, b) => order[a.level] - order[b.level]);
  // Textes affichés : le marqueur d’un modèle redevient le modèle d’origine
  const human = restoreDeep(ctx.human, ctx.params);
  // Trous d’AI help : ceux dont le marqueur figure dans le SQL rendu, avec la table et ses seules colonnes
  const columnsOfTable = aihTableColumns(ctx.cfg, table);
  const holes = ctx.holes.finish(sql, h => {
    h.source = restoreDeep(h.source, ctx.params);
    return { table, columns: columnsOfTable, cte: h.slot === 'ch.statement' ? finish(baseCte) : '' };
  });
  return {
    sql,
    statements: statementsOut,
    holes,
    lists,
    // Le code d’une remarque se copie comme le reste du SQL : un modèle y est échappé pour l’endroit où il se trouve
    notes: ctx.notes.list.map(n =>
      Object.assign(restoreDeep(n, ctx.params), n.code ? { code: restoreSQL(n.code, ctx.params) } : {})
    ),
    stats: ctx.stats,
    table,
    index,
    matched,
    human,
    sentence: sentence(human),
    parameters: params.found,
    lostParams: params.lost.filter(p => !p.consumed),
    integers: ctx.integers
  };
}
