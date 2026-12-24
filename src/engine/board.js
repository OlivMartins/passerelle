/* Passerelle — moteur : rendu d’un tableau de bord Kibana traduit, et comparaison visuelle avant / après */
import { isObj, VERDICTS } from './base.js';
import { rawAlias } from './dsl.js';
import { eqAddCosts, eqBucketRows, eqCostText, eqGap, eqLeafMetrics, speedHTML } from './equivalence.js';
import { paintAt } from './kibana-look.js';
import { sortKeysHTML } from './tri.js';
import { WORLD } from './monde.js';
import {
  boardNumber,
  clip,
  drawGauge,
  drawTiles,
  escHTML,
  f1,
  fullNumber,
  heatScale,
  svg,
  tipAttr,
  tintOf,
  unitOf
} from './board-chiffres.js';
import { fr, lang, lazy, locale } from '../i18n/index.js';

/*
 * kibanaBoard (kibana.js) lit la disposition et la forme de chaque panneau ; ce module met les lignes en graphiques.
 * Les mêmes fonctions servent la page, le rapport HTML de « passerelle verify dashboards » et les bancs : le SVG est
 * écrit à la main, sans bibliothèque ni ressource externe.
 *
 * Les données ont trois origines, toujours nommées à l’écran :
 *   sample  fictives, tirées d’un générateur à graine fixe : la forme du tableau, jamais ses valeurs ;
 *   ch      les lignes que ClickHouse rend pour le SQL traduit (« après ») ;
 *   es      la réponse d’Elasticsearch à la requête d’origine, mise dans les mêmes colonnes (« avant »).
 * Pur : ni API du navigateur, ni de Node (boardHover, seule fonction qui touche une page, reçoit la sienne).
 */

/* ---------- Des lignes aux valeurs ---------- */
// Colonne SQL d’un chemin d’agrégation : « m », « m.95 », « filtre>m », « filtre._count », « m.std_deviation »
function columnOf(path) {
  const m = /^([^.>[#]+)[.>](.+)$/.exec(path);
  if (path === '_count') return 'doc_count';
  if (/#/.test(path)) return path.replace(/#(.*)$/, (_, v) => `_${String(Number(v)).replace(/\W/g, '_')}`);
  if (!m) return path.replace(/\[.*$/, '');
  if (/^(std_deviation|variance|sum_of_squares)$/.test(m[2])) return `${m[1]}_${m[2]}`;
  return path.includes('>') || m[2] === '_count' ? `${m[1]}_${columnOf(m[2])}` : m[1];
}
// Valeur d’une colonne ; la traduction suffixe _agg une agrégation qui porte le nom d’une colonne de la table
const cell = (row, name) =>
  name in row ? row[name] : `${name}_agg` in row ? row[`${name}_agg`] : row[`${name}_groupe`];
// Valeur d’un chemin d’agrégation dans une ligne rendue par Elasticsearch
export const boardColumn = (row, path) => {
  const v = rawValueOf(row, { path });
  return v === undefined ? null : v;
};
function rawValueOf(row, v) {
  // Colonne nommée telle quelle (ES|QL)
  if (v.column !== undefined) return row[v.column] ?? null;
  let x = cell(row, columnOf(v.path));
  // Sans regroupement, le nombre de documents a sa propre requête (« Comptage », « Total »)
  if (x === undefined && v.path === '_count') x = row.count !== undefined ? row.count : row.total;
  // Position ou tracé : la paire entière
  if (v.geo) return isObj(x) && x.geo ? x.geo : (x ?? null);
  if (Array.isArray(x)) x = x[v.index || 0];
  // Valeurs non finies : ClickHouse les écrit entre guillemets
  return x === undefined || x === 'nan' || x === 'inf' || x === '-inf' ? null : x;
}
const timeOf = v => {
  if (typeof v === 'number') return v;
  const s = String(v);
  return Date.parse(/[zZ]$|[+-]\d\d:?\d\d$/.test(s) || s.length <= 10 ? s : `${s.replace(' ', 'T')}Z`);
};
function keyOf(row, d) {
  if (d.column !== undefined) {
    const k = row[d.column];
    if (k === null || k === undefined || k === '') return d.kind === 'time' ? NaN : fr`(vide)`;
    return d.kind === 'time'
      ? timeOf(k)
      : d.kind === 'number'
        ? Number(k)
        : Array.isArray(k)
          ? k.join(', ')
          : String(k);
  }
  if (d.fields)
    return (
      d.fields
        .map(f => cell(row, `${d.name}_${rawAlias(f)}`) ?? cell(row, `${d.name}_${f}`))
        .map(x => (x === null || x === undefined ? '—' : x))
        // Groupe « Autre » : une seule étiquette pour tous les champs
        .filter((x, i) => !i || x !== '')
        .join(' › ')
    );
  const k = cell(row, d.name);
  // Période décalée : sa tranche se pose sur celle qu’elle éclaire
  if (d.kind === 'time') return timeOf(k) + (d.shift || 0);
  return k === null || k === undefined || k === '' ? fr`(vide)` : d.kind === 'number' ? Number(k) : String(k);
}
/*
 * L’instruction SQL dont le panneau affiche le résultat : celle du regroupement le plus profond, sinon les mesures
 * globales, le comptage ou les documents. null quand la traduction n’en a pas produit.
 */
export function boardStatement(q) {
  const st = q.statements || [];
  const sh = q.shape || {};
  const by = t => st.find(s => s.title === t);
  if (sh.esql) return st[0] || null;
  if (sh.top) return by(fr`Top hits ${sh.top[0]} › ${sh.top[1]}`) || null;
  if (sh.docs) return by('Documents') || null;
  const path = sh.path || (sh.dims || []).map(d => d.name);
  if (path.length) return by(fr`Agrégation ${path.join(' › ')}`) || null;
  return by(fr`Mesures globales`) || st.find(s => s.title === fr`Comptage` || /^Total \(/.test(s.title)) || null;
}
// Réponse d’Elasticsearch → lignes portant les colonnes du SQL traduit
export function boardEsRows(q, body) {
  const sh = q.shape || {};
  if (sh.docs) {
    const get = (o, f) => (f in o ? o[f] : f.split('.').reduce((x, k) => (isObj(x) ? x[k] : undefined), o));
    const hits = sh.top
      ? ((body.aggregations && body.aggregations[sh.top[0]].buckets) || []).flatMap(b => b[sh.top[1]].hits.hits)
      : (body.hits && body.hits.hits) || [];
    return hits.map(h =>
      Object.fromEntries(sh.docs.map(f => [f, (h.fields && h.fields[f]) ?? get(h._source || {}, f) ?? null]))
    );
  }
  const defs = q.dsl.aggs || {};
  const total = body.hits && isObj(body.hits.total) ? body.hits.total.value : 0;
  const path = sh.path || (sh.dims || []).map(d => d.name);
  if (!path.length) return [Object.assign({ doc_count: total }, eqLeafMetrics(body.aggregations || {}, defs))];
  return eqBucketRows(body.aggregations || {}, defs, path).map(r =>
    Object.assign({}, r.keys, { doc_count: r.doc_count }, r.m)
  );
}
// Ligne d’un SELECT de documents → valeurs sous les noms de champs : la table peut nommer ses colonnes autrement
export function docRow(sh, row) {
  const read = [...new Set(sh.read || sh.docs)];
  if (read.every(f => f in row)) return row;
  // Derniers documents par entité : la clé de l’entité vient en premier, en plus des colonnes demandées
  const values = Object.entries(row)
    .filter(([k]) => !sh.top || k !== sh.top[0])
    .map(([, v]) => v);
  return Object.fromEntries(read.map((f, i) => [f, values[i]]));
}
/*
 * Position (longitude, latitude) sous ses écritures : { lat, lon }, GeoJSON, « lat,lon », texte WKT d’ES|QL, ou la paire
 * d’une colonne Point, où (0, 0) dit l’absence.
 */
export function pointOf(v) {
  const x = Array.isArray(v) && v.length === 1 ? v[0] : v;
  const pair = (lon, lat) =>
    Number.isFinite(+lon) && Number.isFinite(+lat) && lon !== null && lat !== null && (+lon || +lat)
      ? [+lon, +lat]
      : null;
  if (Array.isArray(x)) return x.length === 2 && !Array.isArray(x[0]) ? pair(x[0], x[1]) : null;
  if (isObj(x)) return Array.isArray(x.coordinates) ? pair(...x.coordinates) : pair(x.lon, x.lat);
  const wkt = /^POINT\s*\((-?[\d.eE+-]+) (-?[\d.eE+-]+)\)$/.exec(String(x));
  if (wkt) return pair(wkt[1], wkt[2]);
  const text = /^(-?\d[\d.eE-]*), ?(-?\d[\d.eE-]*)$/.exec(String(x));
  return text ? pair(text[2], text[1]) : null;
}
const pointText = v => {
  const p = pointOf(v);
  return p ? p.map(n => n.toFixed(4)).join(' ') : null;
};
/*
 * Documents comparés par les colonnes affichées (la table n’a pas l’identifiant d’Elasticsearch), sans tenir compte de
 * l’ordre des documents de même date. Rend la liste des écarts, au format de verify.
 */
export function boardCompareDocs(q, es, ch) {
  const out = [];
  if (es.length !== ch.length) {
    const text = `ES ${es.length} documents / CH ${ch.length}`;
    out.push({ text, safe: text, kind: 'rows', rows: [es.length, ch.length] });
  }
  if (!(q.shape.docs || []).length || !es.length) return out;
  const norm = v => {
    const x = Array.isArray(v) && v.length === 1 ? v[0] : v;
    if (typeof x === 'string' && /^\d{4}-\d\d-\d\d[T ]/.test(x)) return timeOf(x);
    return x === undefined || x === '' || (isObj(x) && !Object.keys(x).length) || (Array.isArray(x) && !x.length)
      ? null
      : x;
  };
  const geo = new Set(q.shape.geo || []);
  const line = row => JSON.stringify(q.shape.docs.map(c => (geo.has(c) ? pointText(row[c]) : norm(row[c]))));
  const seen = new Map();
  for (const r of ch.map(r => docRow(q.shape, r))) seen.set(line(r), (seen.get(line(r)) || 0) + 1);
  const missing = es.map(line).filter(k => !seen.get(k) || !seen.set(k, seen.get(k) - 1));
  if (missing.length)
    out.push({
      text: fr`${missing.length} documents absents côté CH, ex. ${missing[0].slice(0, 160)}`,
      safe: fr`${missing.length} documents absents côté CH`,
      kind: 'missing',
      n: missing.length,
      of: es.length
    });
  return out;
}

/*
 * Lignes d’un panneau comparées une à une, par leurs clés affichées, puis dans leur ordre. Une valeur absente et un zéro
 * que Kibana masque (emptyAsNull) se valent. Rend la liste des écarts, au format de verify.
 */
// Aucun document : ClickHouse comble quand même les tranches de la période, sans nom de groupe et sans valeur
export const boardBlank = (q, rows) =>
  rows.every(
    r =>
      (q.shape.dims || []).every(d => d.kind === 'time' || [null, undefined, '', 0].includes(cell(r, d.name))) &&
      boardBlankRow(q, r)
  );
// counted : la ligne dit combien de documents elle réunit ; un tableau à calculs, lui, n’a que ses valeurs
const boardBlankRow = (q, r, counted = true) =>
  (!counted || !Number(cell(r, 'doc_count') || 0)) &&
  (q.shape.values || []).every(v => [].concat(rawValueOf(r, v)).every(x => !Number(x)));
/*
 * Tranches vides (ni document, ni valeur) qui ne disent rien de juste ou de faux : sans filtre de période, Elasticsearch
 * comble chaque groupe entre ses propres dates, et ClickHouse entre celles de toute la table ; deux dates imbriquées se
 * comblent l’une dans l’autre dans Elasticsearch, et pas dans ClickHouse.
 */
export const boardLoose = q =>
  !/time_from/.test(JSON.stringify((q.dsl && q.dsl.query) || '')) ||
  (q.shape.dims || []).filter(d => d.kind === 'time').length > 1;
export function boardCompareRows(q, es, ch, tol) {
  const counted = !ch.length || 'doc_count' in ch[0];
  if (boardLoose(q)) {
    es = es.filter(r => !boardBlankRow(q, r, counted));
    ch = ch.filter(r => !boardBlankRow(q, r, counted));
  }
  const sh = q.shape || {};
  const out = [];
  const add = (text, safe, more) => out.push({ text, safe: safe || text, ...more });
  const count = {
    text: fr`ES ${es.length} lignes / CH ${ch.length}`,
    safe: fr`ES ${es.length} lignes / CH ${ch.length}`,
    kind: 'rows',
    rows: [es.length, ch.length]
  };
  const values = sh.values || [];
  const key = r => JSON.stringify((sh.dims || []).map(d => keyOf(r, d)));
  const at = new Map();
  ch.forEach(r => at.set(key(r), (at.get(key(r)) || []).concat(r)));
  let missing = [];
  let wrong = 0;
  const gaps = [];
  for (const r of es) {
    const c = (at.get(key(r)) || []).shift();
    if (!c) {
      missing.push(r);
      continue;
    }
    for (const v of values) {
      const [a, b] = [rawValueOf(r, v), rawValueOf(c, v)].map(x => (Array.isArray(x) && x.length === 1 ? x[0] : x));
      if (sameValue(a, b, v, v.approx ? Math.max(tol, 0.05) : tol)) continue;
      gaps.push(eqGap(a, b));
      if (++wrong <= 3)
        add(
          fr`${key(r)} ${v.label} : ES ${JSON.stringify(a)} / CH ${JSON.stringify(b)}`,
          fr`${v.label} : valeurs différentes`,
          { kind: 'value', where: v.path || v.label }
        );
    }
  }
  if (wrong > 3) add(fr`${wrong} valeurs différentes`, undefined, { kind: 'value' });
  // La mesure de tous les écarts, sur le premier : le rapport sans données ne garde que lui
  const known = gaps.filter(g => g !== null);
  if (wrong)
    Object.assign(out[0], { n: wrong, of: es.length * values.length }, known.length && { gap: Math.max(...known) });
  // Un groupe sans aucun document daté : Elasticsearch lui donne des tranches vides, le GROUP BY n’en fait pas de ligne
  const group = r => JSON.stringify((sh.dims || []).filter(d => d.kind !== 'time').map(d => keyOf(r, d)));
  // et ne compte pas dans l’ordre des groupes
  const blank = new Set(es.map(group));
  for (const r of es) if (!boardBlankRow(q, r, counted)) blank.delete(group(r));
  for (const r of ch) blank.delete(group(r));
  missing = missing.filter(r => !blank.has(group(r))).map(key);
  const listed = es.filter(r => !blank.has(group(r)));
  if (listed.length !== ch.length) out.unshift(count);
  if (missing.length)
    add(
      fr`${missing.length} absentes côté CH, ex. ${missing.slice(0, 3).join(' ')}`,
      fr`${missing.length} absentes côté CH`,
      { kind: 'missing', n: missing.length, of: es.length }
    );
  if (!out.length && !(sh.dims || []).some(d => d.tied) && listed.map(key).join() !== ch.map(key).join()) {
    const i = listed.findIndex((r, n) => key(r) !== key(ch[n]));
    // Deux groupes que rien ne départage peuvent sortir dans un ordre ou dans l’autre
    if (!values.some(v => v.approx))
      add(fr`ordre différent à partir de la ligne ${i + 1} : ES ${key(listed[i])} / CH ${key(ch[i])}`, undefined, {
        kind: 'order'
      });
  }
  return out;
}
function sameValue(a, b, v, tol) {
  const none = x =>
    x === null || x === undefined || x === '' || (Array.isArray(x) && !x.length) || (v.empty && Number(x) === 0);
  if (none(a) || none(b)) return none(a) && none(b);
  if (Array.isArray(a) || Array.isArray(b)) {
    const [x, y] = [[].concat(a), [].concat(b)].map(l => l.map(z => String(z)).sort());
    return (
      x.length === y.length &&
      x.every((z, i) => z === y[i] || Math.abs(Number(z) - Number(y[i])) <= tol * Math.abs(Number(z)))
    );
  }
  if (typeof a === 'boolean' || typeof b === 'boolean') return String(a) === String(b);
  if (typeof a === 'string' && /^\d{4}-\d\d-\d\d[T ]/.test(a)) return timeOf(a) === timeOf(b);
  if (typeof b === 'string' && /^\d{4}-\d\d-\d\d[T ]/.test(b)) return timeOf(a) === timeOf(b);
  const [x, y] = [Number(a), Number(b)];
  if (Number.isNaN(x) || Number.isNaN(y)) return String(a) === String(b);
  return x === y || Math.abs(x - y) <= tol * Math.max(Math.abs(x), Math.abs(y)) || Math.abs(x - y) < 1e-12;
}

// Réponse de POST /_query → lignes nommées
export const esqlRows = body =>
  (body.values || []).map(v => Object.fromEntries((body.columns || []).map((c, i) => [c.name, v[i]])));
/*
 * Résultats d’une requête ES|QL, toutes colonnes comprises. L’ordre ne compte que si la requête se termine triée ; deux
 * lignes à égalité peuvent alors s’échanger.
 */
export function boardCompareEsql(columns, es, ch, ordered, tol) {
  const out = [];
  const add = (text, safe, more) => out.push({ text, safe: safe || text, ...more });
  // Le sous-champ .keyword d’un texte n’est pas une colonne de plus : c’est la même valeur
  const names = columns
    .map(c => c.name)
    .filter((n, _, all) => !(n.endsWith('.keyword') && all.includes(n.slice(0, -8)) && ch.length && !(n in ch[0])));
  const absent = ch.length ? names.filter(n => !(n in ch[0])) : [];
  if (absent.length)
    add(fr`colonnes absentes côté CH : ${absent.join(', ')}`, undefined, { kind: 'columns', columns: absent });
  if (es.length !== ch.length)
    add(fr`ES ${es.length} lignes / CH ${ch.length}`, undefined, { kind: 'rows', rows: [es.length, ch.length] });
  if (out.length) return out;
  const plain = v => {
    const x = Array.isArray(v) && v.length === 1 ? v[0] : v;
    if (x === undefined || x === null || (Array.isArray(x) && !x.length)) return null;
    if (typeof x === 'string' && /^\d{4}-\d\d-\d\d[T ]\d\d:/.test(x)) return timeOf(x);
    if (typeof x === 'string' && x.startsWith('POINT')) return pointText(x);
    if (Array.isArray(x)) return x.map(plain).map(String).sort();
    return typeof x === 'string' && x !== '' && !Number.isNaN(Number(x))
      ? Number(x)
      : typeof x === 'boolean'
        ? String(x)
        : x;
  };
  const key = r =>
    JSON.stringify(names.map(n => plain(r[n])).map(x => (typeof x === 'number' ? +x.toPrecision(6) : x)));
  const near = (a, b) => names.every(n => sameValue(plain(a[n]), plain(b[n]), {}, tol));
  const show = r => JSON.stringify(names.map(n => r[n] ?? null)).slice(0, 200);
  // D’abord les lignes identiques à l’arrondi près, puis les restantes, comparées une à une avec la tolérance
  const at = new Map();
  ch.forEach((r, i) => at.set(key(r), (at.get(key(r)) || []).concat(i)));
  const used = new Set();
  const place = [];
  const rest = [];
  es.forEach((r, i) => {
    const j = (at.get(key(r)) || []).shift();
    if (j === undefined) rest.push(i);
    else {
      used.add(j);
      place[i] = j;
    }
  });
  const free = ch.map((_, i) => i).filter(i => !used.has(i));
  const wrong = [];
  for (const i of rest) {
    const j = free.findIndex(k => near(es[i], ch[k]));
    if (j < 0) wrong.push(i);
    else place[i] = free.splice(j, 1)[0];
  }
  if (wrong.length) {
    add(
      fr`${wrong.length} lignes différentes, ex. ES ${show(es[wrong[0]])} / CH ${show(ch[free[0]])}`,
      fr`${wrong.length} lignes différentes`,
      { kind: 'values', n: wrong.length, of: es.length }
    );
    return out;
  }
  if (ordered) {
    const moved = place.findIndex((j, i) => j !== i);
    if (moved >= 0) out.moved = moved;
  }
  return out;
}

/*
 * La coupe d’un LIMIT tombe au milieu de lignes à égalité : chaque moteur en garde d’autres. peers : toutes les lignes de
 * ClickHouse sans la coupe, avec leur rang. Le résultat d’Elasticsearch est juste si chacune de ses lignes existe, au rang
 * que sa place demande.
 */
export function boardPeers(columns, es, peers, limit, ordered, tol) {
  if (es.length !== Math.min(limit, peers.length)) return false;
  const rank = peers.map(r => Number(r.passerelle_rang));
  const byRank = new Map();
  peers.forEach((r, i) => byRank.set(rank[i], (byRank.get(rank[i]) || []).concat(r)));
  const want = new Map();
  es.forEach((r, i) => want.set(ordered ? rank[i] : 1, (want.get(ordered ? rank[i] : 1) || []).concat(r)));
  for (const [k, rows] of want) {
    const pool = [...(byRank.get(k) || [])];
    for (const r of rows) {
      const j = pool.findIndex(p => !boardCompareEsql(columns, [r], [p], false, tol).length);
      if (j < 0) return false;
      pool.splice(j, 1);
    }
  }
  return true;
}

/* ---------- Des valeurs au graphique ---------- */
const MAX_SERIES = 8;
const visible = dims => (dims || []).filter(d => !d.hidden);
/*
 * Ce qu’un panneau dessine à partir des lignes d’une requête :
 *   { type: 'xy', x: { kind, keys }, series: [{ name, values, format }], mark, stacked }
 *   { type: 'items', items: [{ name, value, format }] }        barres horizontales, secteurs, chiffres
 *   { type: 'heat', x, y, cells, format }
 *   { type: 'table', head, num, rows }
 */
function pictureOf(panel, q, rows, asTable, span) {
  const sh = q.shape || {};
  if (panel.chart === 'map' && !asTable && sh.map)
    return { type: 'layer', kind: sh.map.kind, look: sh.map, marks: layerMarks(sh, rows) };
  if (sh.docs) {
    const head = sh.docs.length ? sh.docs : Object.keys(rows[0] || {}).slice(0, 6);
    return {
      type: 'table',
      head,
      num: [],
      rows: rows.map(r => (sh.docs.length ? docRow(sh, r) : r)).map(r => head.map(h => r[h]))
    };
  }
  if (sh.esql && sh.all) {
    const head = Object.keys(rows[0] || {}).filter(k => !sh.only || !sh.only.length || sh.only.includes(k));
    return { type: 'table', head, num: head.map(() => null), rows: rows.map(r => head.map(k => r[k])) };
  }
  const dims = visible(sh.dims);
  // Une mesure « bound » donne une borne à la jauge ou à la tuile : elle ne s’affiche pas
  const vals = (sh.values || []).filter(v => !v.bound);
  // Une somme ou un compte que Kibana vide quand il vaut zéro (emptyAsNull)
  const valueOf = (r, v) => {
    const x = rawValueOf(r, v);
    return v.empty && Number(x) === 0 ? null : x;
  };
  const num = v => (v === null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
  let list = rows;
  // TSVB hors courbes : la valeur affichée est celle de la dernière tranche qui a des documents
  if (sh.last && dims.length) {
    const t = dims.find(d => d.kind === 'time');
    if (t) {
      const end = Math.max(...rows.filter(r => cell(r, 'doc_count') !== 0).map(r => keyOf(r, t)));
      list = rows.filter(r => keyOf(r, t) === end);
      dims.splice(dims.indexOf(t), 1);
    }
  }
  const across = panel.chart === 'table' ? dims.filter(d => d.role === 'col') : [];
  if (across.length && across.length < dims.length) return pivot(dims, across, vals, list, valueOf);
  if (panel.chart === 'table' || panel.chart === 'map')
    return {
      type: 'table',
      head: dims.map(d => d.label).concat(vals.map(v => v.label)),
      num: dims.map(() => null).concat(vals.map(v => v.format || 'number')),
      time: dims.map(d => d.kind === 'time'),
      paints: vals.some(v => v.paint) ? dims.map(() => null).concat(vals.map(v => v.paint || null)) : undefined,
      rows: sortedRows(
        list.map(r => dims.map(d => keyOf(r, d)).concat(vals.map(v => valueOf(r, v)))),
        sh.sort &&
          (sh.sort.dim
            ? dims.findIndex(d => d.name === sh.sort.dim)
            : dims.length + vals.findIndex(v => v.path === sh.sort.path)),
        sh.sort
      )
    };
  const xi = Math.max(
    0,
    dims.some(d => d.role === 'x') ? dims.findIndex(d => d.role === 'x') : dims.findIndex(d => d.kind === 'time')
  );
  const xd = dims[xi];
  const by = dims.filter(d => d !== xd);
  if ((panel.chart === 'xy' || sh.trend) && xd) {
    let keys = [...new Set(list.map(r => keyOf(r, xd)))];
    if (xd.kind !== 'category') keys.sort((a, b) => a - b);
    if (xd.kind === 'time') keys = evenly(keys, xd.shift ? null : span);
    const at = new Map(keys.map((k, i) => [k, i]));
    const series = new Map();
    for (const r of list)
      for (const v of vals) {
        const parts = by.map(d => String(keyOf(r, d)));
        if (vals.length > 1 || !parts.length) parts.push(v.label);
        const name = parts.join(' › ');
        if (!series.has(name))
          series.set(name, {
            name,
            format: v.format,
            // Avec un découpage, Kibana donne ses couleurs aux valeurs, et non à la mesure
            ...(v.color && !parts.slice(0, by.length).length && { color: v.color }),
            values: keys.map(() => null)
          });
        series.get(name).values[at.get(keyOf(r, xd))] = num(valueOf(r, v));
      }
    if (sh.fit && /^(line|area)$/.test(sh.mark)) for (const s of series.values()) s.fit = filled(s.values, sh.fit);
    return {
      // Les mesures gardent l’ordre du panneau, des filtres celui de leur liste ; le reste se range par total
      order: !by.length ? [...series.keys()] : by.length === 1 && vals.length === 1 ? by[0].keys : undefined,
      type: sh.mark === 'hbar' && xd.kind === 'category' && series.size === 1 ? 'items' : 'xy',
      x: { kind: xd.kind, keys },
      series: [...series.values()],
      items: [...series.values()]
        .slice(0, 1)
        .flatMap(s => keys.map((k, i) => ({ name: String(k), value: s.values[i], format: s.format, color: s.color }))),
      mark: sh.mark === 'hbar' ? 'bar' : sh.mark || 'bar',
      flat: sh.mark === 'hbar' && xd.kind === 'category',
      stacked: !!sh.stacked
    };
  }
  if (panel.chart === 'heat' && dims.length > 1) {
    const x = [...new Set(list.map(r => keyOf(r, xd)))];
    if (xd.kind !== 'category') x.sort((a, b) => a - b);
    const y = [...new Set(list.map(r => by.map(d => keyOf(r, d)).join(' › ')))];
    const cells = list.map(r => ({
      x: x.indexOf(keyOf(r, xd)),
      y: y.indexOf(by.map(d => keyOf(r, d)).join(' › ')),
      value: num(valueOf(r, vals[0]))
    }));
    return { type: 'heat', x: { kind: xd.kind, keys: x }, y, cells, format: vals[0].format, paint: vals[0].paint };
  }
  // Secteurs emboîtés : une couronne par regroupement, une couleur par valeur du premier
  if (panel.chart === 'pie' && dims.length > 1 && vals.length === 1 && dims.every(d => d.kind !== 'time')) {
    const leaves = list
      .map(r => ({ path: dims.map(d => String(keyOf(r, d))), value: num(valueOf(r, vals[0])), format: vals[0].format }))
      .filter(l => l.value > 0);
    const first = new Map();
    for (const l of leaves) first.set(l.path[0], (first.get(l.path[0]) || 0) + l.value);
    return {
      type: 'items',
      leaves,
      items: [...first].map(([name, value]) => ({ name, value, format: vals[0].format }))
    };
  }
  const itemOf = (r, v, alone) => {
    const raw = valueOf(r, v);
    const name = dims.map(d => (d.kind === 'time' ? new Date(keyOf(r, d)).toISOString() : keyOf(r, d)));
    if (!alone || !name.length) name.push(v.label);
    return { name: name.join(' › '), value: num(raw) === null ? raw : num(raw), format: v.format };
  };
  // Borne ou but que la base calcule : { max: valeur }
  const bounds = r =>
    Object.fromEntries(
      (sh.values || [])
        .filter(v => v.bound)
        .map(v => [v.bound, num(rawValueOf(r, v))])
        .filter(([, x]) => x !== null)
    );
  const lead = vals[0];
  const coloured = lead && (lead.paint || lead.color);
  const items = list.flatMap(r => vals.map(v => itemOf(r, v, vals.length === 1)));
  if (panel.chart === 'metric' && lead && list.length) {
    if (sh.gauge)
      return {
        type: 'items',
        items,
        gauge: list.map(r => ({ ...itemOf(r, lead, true), paint: lead.paint, g: { ...sh.gauge, ...bounds(r) } }))
      };
    const most = r => bounds(r).max ?? sh.most;
    if (sh.tiles || coloured || most(list[0]) !== undefined)
      return {
        type: 'items',
        items,
        cols: sh.tiles,
        subtitle: sh.subtitle,
        tiles: list.map(r => ({
          ...itemOf(r, lead, true),
          paint: lead.paint,
          color: lead.color,
          tint: lead.tint,
          most: most(r),
          also: vals.slice(1).map(v => ({ ...itemOf(r, v), name: v.label }))
        }))
      };
  }
  return { type: 'items', items };
}
// Tri choisi dans l’en-tête d’un tableau ; les cases vides restent en bas
function sortedRows(rows, at, by) {
  if (!by || !(at >= 0)) return rows;
  const empty = v => v === null || v === undefined || v === '';
  const way = by.desc ? -1 : 1;
  return rows
    .map((r, i) => [r, i])
    .sort(([a, i], [b, j]) => {
      const [x, y] = [a[at], b[at]];
      if (empty(x) || empty(y)) return empty(x) - empty(y) || i - j;
      const [m, n] = [Number(x), Number(y)];
      const d = Number.isNaN(m) || Number.isNaN(n) ? String(x).localeCompare(String(y)) : m - n;
      return d * way || i - j;
    })
    .map(([r]) => r);
}

/*
 * Tranches de temps que la requête n’a pas rendues, faute de documents : l’axe leur garde leur place, d’un bout à l’autre
 * de la période (span : { from, to }) quand elle est connue. Rien pour des dates qui ne tombent pas à pas régulier.
 */
const MAX_SLOTS = 3000;
function evenly(keys, span) {
  if (keys.length < 2) return keys;
  const gap = Math.min(...keys.slice(1).map((k, i) => k - keys[i]));
  // Mois et années n’ont pas de pas fixe
  if (!(gap > 0) || gap >= 28 * DAY || !keys.every(k => Number.isFinite(k))) return keys;
  const [a, b] = [keys[0], keys[keys.length - 1]];
  const from = span ? Math.max(span.from - gap, a - MAX_SLOTS * gap) : a;
  const to = span ? Math.min(span.to, b + MAX_SLOTS * gap) : b;
  if ((to - from) / gap > MAX_SLOTS) return keys;
  const out = [];
  for (let t = a - gap; t > from; t -= gap) out.unshift(t);
  keys.forEach((k, i) => {
    out.push(k);
    const next = i + 1 < keys.length ? keys[i + 1] : null;
    if (next !== null) for (let t = k + gap; t < next - gap * 0.5; t += gap) out.push(t);
  });
  for (let t = b + gap; t < to; t += gap) out.push(t);
  return out;
}
// Tableau dont un regroupement passe en travers : une colonne par valeur, comme dans Lens
function pivot(dims, across, vals, list, valueOf) {
  const down = dims.filter(d => !across.includes(d));
  const rows = new Map();
  const cols = new Map();
  for (const r of list) {
    const key = JSON.stringify(down.map(d => keyOf(r, d)));
    if (!rows.has(key)) rows.set(key, { head: down.map(d => keyOf(r, d)), at: new Map() });
    const name = across.map(d => (d.kind === 'time' ? new Date(keyOf(r, d)).toISOString() : keyOf(r, d))).join(' › ');
    vals.forEach((v, i) => {
      const id = `${name}\n${i}`;
      if (!cols.has(id)) cols.set(id, { name: vals.length > 1 ? `${name} › ${v.label}` : name, format: v.format });
      rows.get(key).at.set(id, valueOf(r, v));
    });
  }
  return {
    type: 'table',
    head: down.map(d => d.label).concat([...cols.values()].map(c => c.name)),
    num: down.map(() => null).concat([...cols.values()].map(c => c.format || 'number')),
    time: down.map(d => d.kind === 'time'),
    rows: [...rows.values()].map(r => r.head.concat([...cols.keys()].map(id => r.at.get(id) ?? null)))
  };
}
// Trous d’une courbe comblés comme le panneau le demande. L’infobulle, elle, garde les vraies valeurs
function filled(values, how) {
  const seen = values.map((v, i) => (v === null ? -1 : i)).filter(i => i >= 0);
  return values.map((v, i) => {
    if (v !== null) return v;
    if (how === 'Zero') return 0;
    const a = seen.findLast(k => k < i);
    const b = seen.find(k => k > i);
    if (how === 'Carry') return a === undefined ? null : values[a];
    if (how === 'Lookahead') return b === undefined ? null : values[b];
    if (a === undefined || b === undefined) return null;
    if (how === 'Average') return (values[a] + values[b]) / 2;
    if (how === 'Nearest') return i - a <= b - i ? values[a] : values[b];
    return values[a] + ((values[b] - values[a]) * (i - a)) / (b - a);
  });
}

/*
 * Marques d’une couche de carte, en longitude et latitude :
 *   { at: [lon, lat], value, name }          zone d’une grille, document
 *   { from, to, value, name }                flux
 *   { line: [[lon, lat]…], name }            tracé
 *   { zone: 'FR', value, name }              pays
 */
function layerMarks(sh, rows) {
  const m = sh.map;
  const vals = (sh.values || []).filter(v => !v.geo);
  const of = r => {
    const v = vals.length ? Number(rawValueOf(r, vals[0])) : NaN;
    return Number.isFinite(v) ? v : null;
  };
  const tip = r => vals.map(v => [v.label, boardNumber(rawValueOf(r, v), v.format)]);
  const at = r => pointOf(rawValueOf(r, { path: m.at, geo: true }));
  if (sh.docs || sh.esql)
    return rows
      .map(r => (sh.docs ? docRow(sh, r) : r))
      .map(r => ({
        at: pointOf(r[m.at]),
        value: null,
        name: m.label,
        tip: Object.entries(r)
          .filter(([k, v]) => k !== m.at && v !== null && v !== '')
          .slice(0, 4)
          .map(([k, v]) => [k, clip(String(v), 40)])
      }))
      .filter(x => x.at);
  if (m.kind === 'path')
    return rows
      .map(r => ({
        line: []
          .concat(rawValueOf(r, { path: m.at, geo: true }) || [])
          .map(pointOf)
          .filter(Boolean),
        name: String(keyOf(r, sh.dims[0])),
        value: of(r),
        tip: tip(r)
      }))
      .filter(x => x.line.length);
  if (m.kind === 'flow')
    return rows
      .map(r => ({
        from: at(r),
        to: pointOf(cell(r, m.to)),
        value: of(r),
        name: fr`vers ${keyOf(r, sh.dims[0])}`,
        tip: tip(r)
      }))
      .filter(x => x.from && x.to);
  if (m.kind === 'area')
    return rows.map(r => ({
      zone: String(keyOf(r, sh.dims[0])),
      by: m.by,
      value: of(r),
      name: String(keyOf(r, sh.dims[0])),
      tip: tip(r)
    }));
  return rows.map(r => ({ at: at(r), value: of(r), name: m.label, tip: tip(r) })).filter(x => x.at);
}

/* ---------- Écriture des dates ---------- */
function dateText(ms, o, tz) {
  const opt = Object.assign({ hourCycle: 'h23' }, o);
  try {
    return new Intl.DateTimeFormat(locale(), Object.assign({ timeZone: tz || 'UTC' }, opt)).format(ms);
  } catch {
    return new Intl.DateTimeFormat(locale(), Object.assign({ timeZone: 'UTC' }, opt)).format(ms);
  }
}
const keyText = (k, kind, tz, span) =>
  kind !== 'time'
    ? typeof k === 'number'
      ? boardNumber(k)
      : String(k)
    : span === undefined
      ? dateText(k, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }, tz)
      : span <= 172800000
        ? dateText(k, { hour: '2-digit', minute: '2-digit' }, tz)
        : dateText(
            k,
            span > 400 * 864e5 ? { month: 'short', year: 'numeric' } : { day: 'numeric', month: 'short' },
            tz
          );
// Graduations rondes : au plus n intervalles, zéro compris
// whole : des valeurs entières n’ont pas de repère entre deux entiers
function ticksOf(max, n, bytes, whole) {
  if (!(max > 0)) return [0, 1];
  // Octets : des graduations rondes dans l’unité affichée (Kio, Mio…)
  const unit = bytes ? 1024 ** Math.max(0, Math.floor(Math.log2(max) / 10)) : 1;
  if (unit > 1) return ticksOf(max / unit, n).map(t => t * unit);
  const raw = max / n;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw * 0.999 && (!whole || Number.isInteger(s))) || 1;
  const out = [];
  for (let t = 0; t < max + step * 0.999; t += step) out.push(+t.toPrecision(12));
  return out;
}
// Avec des valeurs sous zéro : le même pas de part et d’autre
function ticksBetween(low, max, n, bytes, whole) {
  if (!(low < 0)) return ticksOf(max, n, bytes, whole);
  const step = ticksOf(Math.max(0, max) - low, n, bytes, whole)[1];
  const out = [];
  for (let k = Math.floor(low / step + 0.001); k * step < max + step * 0.999 || k <= 0; k++)
    out.push(+(k * step).toPrecision(12));
  return out;
}
// Entre deux bornes imposées : des graduations rondes, sans dépasser
function ticksWithin(low, high, n, bytes) {
  if (!(high > low)) return [low];
  const step = ticksOf(high - low, n, bytes)[1];
  const out = [];
  for (let k = Math.ceil(low / step - 1e-9); k * step <= high + step * 1e-9; k++) out.push(+(k * step).toPrecision(12));
  return out.length > 1 ? out : [low, high];
}
// Décalage d’un fuseau à un instant, en millisecondes
function zoneShift(ms, tz) {
  if (!tz || tz === 'UTC') return 0;
  try {
    return Date.parse(`${new Date(ms).toLocaleString('sv-SE', { timeZone: tz }).replace(' ', 'T')}Z`) - ms;
  } catch {
    return 0;
  }
}
const MIN = 60000;
const DAY = 1440 * MIN;
const TIME_STEPS = [1 / 60, 1 / 12, 1 / 6, 1 / 2, 1, 2, 5, 10, 15, 30, 60, 120, 180, 360, 720]
  .map(m => m * MIN)
  .concat([1, 2, 3, 7, 14, 30, 61, 91, 182, 365, 730].map(d => d * DAY));
// Repères de temps ronds (l’heure pile, minuit) : les rangs des tranches qui en portent un, au plus « most »
function timeTicks(keys, tz, most) {
  const span = keys[keys.length - 1] - keys[0];
  const gap = Math.min(...keys.slice(1).map((k, i) => k - keys[i]));
  // Au-delà de deux jours, le repère n’écrit que le jour : un seul par jour
  const step = TIME_STEPS.find(x => x >= gap * 0.999 && (span <= 2 * DAY || x >= DAY) && span / x < most);
  if (!step) return [];
  const rank = k => Math.floor((k + zoneShift(k, tz)) / step);
  return keys
    .map((k, i) => ((i ? rank(k) !== rank(keys[i - 1]) : rank(k) !== rank(k - gap * 0.999)) ? i : -1))
    .filter(i => i >= 0);
}

/* ---------- Tracés SVG ---------- */
// Barre aux deux coins du bout arrondis, carrée à la base
const column = (x, y, w, h, r) =>
  `M${f1(x)} ${f1(y + h)}V${f1(y + r)}q0 ${-r} ${r} ${-r}h${f1(w - 2 * r)}q${r} 0 ${r} ${r}V${f1(y + h)}z`;
// La même, sous la ligne de zéro
const columnDown = (x, y, w, h, r) =>
  `M${f1(x)} ${f1(y)}V${f1(y + h - r)}q0 ${r} ${r} ${r}h${f1(w - 2 * r)}q${r} 0 ${r} ${-r}V${f1(y)}z`;
/*
 * Couches d’un même graphique : chacune a son tracé et son empilement, toutes partagent les axes. Un graphique d’une seule
 * requête n’en a qu’une.
 */
const partsOf = pic =>
  pic.parts ? pic.parts.map((p, i) => Object.assign({}, p, { series: pic.series.filter(s => s.part === i) })) : [pic];
// Plusieurs couches réunies, comme Lens les superpose ; null si elles n’ont pas le même axe, ou trop de séries
function merged(pics, titles) {
  const kind = pics[0].x && pics[0].x.kind;
  if (!pics.every(p => p.type === 'xy' && !p.flat && p.x.kind === kind)) return null;
  const all = pics.flatMap((p, part) => (p.order ? inOrder(p) : p.series).map(s => ({ s, p, part })));
  if (all.length > MAX_SERIES) return null;
  const keys = [...new Set(pics.flatMap(p => p.x.keys))];
  if (kind !== 'category') keys.sort((a, b) => a - b);
  const twice = new Set(all.map(x => x.s.name).filter((n, i, l) => l.indexOf(n) !== i));
  const series = all.map(({ s, p, part }) => {
    const at = new Map(p.x.keys.map((k, i) => [k, i]));
    const spread = l => l && keys.map(k => (at.has(k) ? l[at.get(k)] : null));
    const name = twice.has(s.name) ? `${s.name} · ${titles[part]}` : s.name;
    return {
      name,
      format: s.format,
      ...(s.color && { color: s.color }),
      values: spread(s.values),
      ...(s.fit && { fit: spread(s.fit) }),
      part
    };
  });
  if (new Set(series.map(s => s.name)).size < series.length) return null;
  return {
    type: 'xy',
    x: { kind, keys },
    series,
    order: series.map(s => s.name),
    parts: pics.map(p => ({ mark: p.mark, stacked: p.stacked }))
  };
}
const inOrder = pic => {
  const rank = s => {
    const i = pic.order.indexOf(s.name);
    return i < 0 ? pic.order.length : i;
  };
  return pic.series.slice().sort((a, b) => rank(a) - rank(b));
};
// Suites de points sans trou : leurs rangs
function runsOf(points) {
  const runs = [];
  points.forEach((v, i) => {
    if (v === null) return;
    if (!i || points[i - 1] === null) runs.push([]);
    runs[runs.length - 1].push(i);
  });
  return runs;
}
function drawXY(pic, colors, o) {
  const { w, h, tz } = o;
  const { keys, kind } = pic.x;
  // L’ordre des couleurs est aussi celui de l’empilement : le même des deux côtés d’une comparaison
  const shown = pic.series.filter(s => colors(s.name) >= 0).sort((a, b) => colors(a.name) - colors(b.name));
  const n = keys.length;
  if (!n || !shown.length) return '';
  // Ce qui se dessine : la courbe comblée quand le panneau le demande. Les valeurs négatives s’empilent sous zéro
  const line = s => s.fit || s.values;
  const top = topOf(Object.assign({}, pic, { series: shown }));
  const low = Math.min(lowOf(Object.assign({}, pic, { series: shown })), o.min || 0);
  const max = Math.max(top, o.max || 0);
  // Bornes que le panneau impose à l’axe ; « data » : celles des valeurs, pour des courbes seulement
  const only = shown.flatMap(s => line(s).filter(v => v !== null));
  const fixed = Array.isArray(o.extent)
    ? o.extent
    : o.extent === 'data' && only.length && partsOf(pic).every(p => p.mark === 'line')
      ? [Math.min(...only), Math.max(...only)]
      : null;
  const bytes = pic.series.every(s => unitOf(s.format) === 'bytes');
  const ticks = fixed
    ? ticksWithin(fixed[0], fixed[1], h < 130 ? 2 : 4, bytes)
    : ticksBetween(
        low,
        max,
        h < 130 ? 2 : 4,
        bytes,
        pic.series.every(
          s => /^(number|)$/.test(unitOf(s.format)) && s.values.every(v => v === null || Number.isInteger(v))
        )
      );
  const yMin = fixed ? fixed[0] : ticks[0];
  const yMax = fixed ? fixed[1] : ticks[ticks.length - 1];
  const fmt = shown[0].format;
  const labels = ticks.map(t => boardNumber(t, fmt));
  const L = Math.max(...labels.map(t => t.length)) * 6.3 + 10;
  const T = 8;
  const B = 20;
  const W = w - L - 8;
  const H = h - T - B;
  const y = v => T + H - ((Math.min(yMax, Math.max(yMin, v)) - yMin) / (yMax - yMin || 1)) * H;
  const band = W / n;
  const cx = i => L + band * (i + 0.5);
  const out = [];
  ticks.forEach((t, i) =>
    out.push(
      `<path class="bd-grid${yMin < 0 && t === 0 ? ' bd-zero' : ''}" d="M${f1(L)} ${f1(y(t)) + 0.5}H${f1(w - 8)}"/><text class="bd-ax" x="${f1(L - 6)}" y="${f1(y(t) + 3.5)}" text-anchor="end">${escHTML(labels[i])}</text>`
    )
  );
  // Dates : autant de repères que la largeur en porte, sans se toucher
  const span = kind === 'time' && n > 1 ? keys[n - 1] - keys[0] : undefined;
  const text = i =>
    clip(keyText(keys[i], kind, tz, kind === 'time' ? span || 0 : undefined), kind === 'category' ? 14 : 20);
  const need = Math.max(...[0, n >> 1, n - 1].map(i => text(i).length)) * 6.3 + 18;
  const every = Math.max(1, Math.ceil(need / band));
  const round = span ? timeTicks(keys, tz, Math.max(2, W / need)) : [];
  const marks = round.length > 1 ? round : keys.map((_, i) => i).filter(i => i % every === (every - 1) >> 1);
  for (const i of marks)
    if (cx(i) + text(i).length * 3.1 <= w)
      out.push(`<text class="bd-ax" x="${f1(cx(i))}" y="${h - 5}" text-anchor="middle">${escHTML(text(i))}</text>`);
  const layers = partsOf(Object.assign({}, pic, { series: shown })).map(p =>
    Object.assign({}, p, { stack: p.stacked && p.series.length > 1, drawn: p.series.map(line) })
  );
  // Les barres de toutes les couches se partagent la tranche ; courbes et aires passent par-dessus
  const bars = layers.filter(p => p.mark === 'bar' && p.series.length);
  const groups = bars.reduce((t, p) => t + (p.stack ? 1 : p.series.length), 0);
  const bw = Math.min(
    24,
    Math.max(1, (band - (band > 5 ? 2 : 0.5)) / (groups || 1) - (groups > 1 && band > 12 ? 1 : 0))
  );
  let place = 0;
  for (const { series, drawn, stack } of bars) {
    const first = place;
    place += stack ? 1 : series.length;
    for (let i = 0; i < n; i++)
      for (const sign of yMin < 0 ? [1, -1] : [1]) {
        let base = 0;
        const last = drawn.reduce((k, l, j) => (sign * l[i] > 0 ? j : k), -1);
        series.forEach((s, j) => {
          const v = sign * drawn[j][i];
          if (!(v > 0)) return;
          const from = stack ? base : 0;
          base += v;
          // Deux pixels de fond entre deux segments empilés
          const space = stack && from > 0 ? (band > 5 ? 2 : 0.6) : 0;
          const hh = Math.max(0.8, Math.abs(y(sign * (from + v)) - y(sign * from)) - space);
          const at = first + (stack ? 0 : j);
          const x = groups === 1 ? cx(i) - bw / 2 : cx(i) - (bw * groups + groups - 1) / 2 + at * (bw + 1);
          const r = f1(!stack || j === last ? Math.min(4, bw / 2, hh) : 0);
          const d = sign > 0 ? column(x, y(from + v), bw, hh, r) : columnDown(x, y(-from) + space, bw, hh, r);
          out.push(`<path class="bd-s${colors(s.name)}" d="${d}"/>`);
        });
      }
  }
  // Au-delà de huit courbes, les suivantes restent visibles, en gris et sans nom : Kibana les dessine toutes
  const faint = stackable(pic) ? [] : pic.series.filter(s => colors(s.name) < 0 && s.name !== REST);
  const quiet = faint.filter(s => (pic.parts ? pic.parts[s.part] : pic).mark !== 'bar');
  for (const s of quiet)
    for (const run of runsOf(line(s)))
      if (run.length > 1)
        out.push(
          `<path class="bd-l8 bd-faint" d="${run.map((i, k) => `${k ? 'L' : 'M'}${f1(cx(i))} ${f1(y(line(s)[i]))}`).join('')}"/>`
        );
  for (const { series, drawn, stack, mark } of layers.filter(p => p.mark !== 'bar')) {
    const piles = { 1: keys.map(() => 0), '-1': keys.map(() => 0) };
    const area = mark === 'area';
    for (const [j, s] of series.entries()) {
      // Empilée et toujours nulle : son trait cacherait celui de la série du dessous
      if (stack && drawn[j].every(v => !v)) continue;
      const c = colors(s.name);
      const floor = drawn[j].map((v, i) => (stack ? piles[v < 0 ? -1 : 1][i] : 0));
      const pts = drawn[j].map((v, i) => (v === null ? null : v + floor[i]));
      for (const run of runsOf(pts)) {
        const d = run.map((i, k) => `${k ? 'L' : 'M'}${f1(cx(i))} ${f1(y(pts[i]))}`).join('');
        if (area) {
          const back = run
            .slice()
            .reverse()
            .map(i => `L${f1(cx(i))} ${f1(y(floor[i]))}`)
            .join('');
          out.push(`<path class="bd-a${c}" d="${d}${back}z"/>`);
        }
        // Un point seul entre deux trous : un marqueur, sinon il n’aurait pas de trait
        out.push(
          run.length > 1
            ? `<path class="bd-l${c}" d="${d}"/>`
            : `<circle class="bd-s${c}" cx="${f1(cx(run[0]))}" cy="${f1(y(pts[run[0]]))}" r="3"/>`
        );
      }
      if (stack)
        drawn[j].forEach((v, i) => {
          piles[v < 0 ? -1 : 1][i] += v || 0;
        });
    }
  }
  // Lignes de référence, par-dessus les courbes ; leur nom au bout, au-dessus du trait
  const refs = (o.refs || [])
    .filter(r => r.value >= yMin && r.value <= yMax)
    .map(r => ({ r, at: y(r.value) }))
    .sort((a, b) => a.at - b.at);
  const said = [];
  for (const { r, at } of refs) {
    // Le nom colle à son trait : au-dessus, sinon dessous, sinon à l’autre bout, là où il ne touche ni un autre nom ni un autre trait
    const spots = [at - 4, at + 12].filter(row => row >= 9);
    const free = (row, left) =>
      !said.some(v => v.left === left && Math.abs(v.row - row) < 12) &&
      !refs.some(x => x.at !== at && x.at > row - 14 && x.at < row + 3);
    const [row, left] = [false, true]
      .flatMap(left => spots.map(row => [row, left]))
      .find(([row, left]) => free(row, left)) || [spots[0], said.some(v => !v.left && Math.abs(v.row - spots[0]) < 12)];
    said.push({ row, left });
    if (r.fill)
      out.push(
        `<rect x="${f1(L)}" y="${f1(r.fill === 'above' ? T : at)}" width="${f1(W)}" height="${f1(Math.max(0, r.fill === 'above' ? at - T : T + H - at))}" fill="${r.color}" opacity=".1"/>`
      );
    out.push(
      `<path class="bd-ref" d="M${f1(L)} ${f1(at)}H${f1(w - 8)}" stroke="${r.color}"${r.dash ? ` stroke-dasharray="${r.dash === 'dotted' ? '2 3' : '6 4'}"` : ''}/><text class="bd-rl" x="${f1(left ? L + 4 : w - 10)}" y="${f1(row)}" text-anchor="${left ? 'start' : 'end'}">${escHTML(clip(r.label, Math.floor(W / 14)))}</text>`
    );
  }
  // Une infobulle par tranche ; à plusieurs centaines, seulement là où il y a une valeur
  for (let i = 0; i < n; i++)
    if (n <= 200 || shown.some(s => s.values[i] !== null))
      out.push(
        `<g class="bd-hit" ${tipAttr(
          keyText(keys[i], kind, tz),
          shown
            .map(s => [nameOf(s), boardNumber(s.values[i], s.format), colors(s.name)])
            // Des courbes grises, les trois plus hautes à cet instant
            .concat(
              quiet
                .filter(s => s.values[i] !== null)
                .sort((a, b) => b.values[i] - a.values[i])
                .slice(0, 3)
                .map(s => [nameOf(s), boardNumber(s.values[i], s.format), 8])
            )
        )}><rect x="${f1(L + band * i)}" y="${T}" width="${f1(band)}" height="${f1(H)}"/><path d="M${f1(cx(i))} ${T}V${f1(T + H)}"/></g>`
      );
  return svg(
    w,
    h,
    out,
    fr`${shown.length} série${shown.length > 1 ? 's' : ''}, ${n} points, maximum ${boardNumber(top, fmt)}`
  );
}
function drawBars(items, o) {
  if (!items.length) return '';
  const { w, h } = o;
  const top = Array.isArray(o.extent) ? o.extent[1] : 0;
  const rowH = Math.min(28, Math.max(15, (h - 4) / Math.max(1, items.length)));
  const fits = Math.max(1, Math.floor((h - 4) / rowH + 0.001));
  // Tout ne tient pas : la dernière ligne dit combien il en reste
  const list = items.slice(0, items.length > fits ? Math.max(1, fits - 1) : fits);
  const more = items.length - list.length;
  const value = i => (typeof i.value === 'number' ? i.value : 0);
  const max = Math.max(...list.map(value), o.max || 0, top, 0);
  const low = Math.min(...list.map(value), 0);
  const all = max - low || 1;
  const chars = Math.floor((w * 0.4) / 6.6);
  const L = Math.min(w * 0.4, Math.max(...list.map(i => i.name.length)) * 7 + 2) + 10;
  const vals = list.map(i => boardNumber(i.value, i.format));
  const R = Math.max(...vals.map(v => v.length)) * 6.6 + 10;
  const bh = Math.min(18, rowH - 5);
  const out = list.map((it, i) => {
    const y = 2 + i * rowH;
    const scale = (w - L - R) / all;
    const len = Math.max(1, Math.abs(value(it)) * scale);
    const zero = L - low * scale;
    const r = Math.min(4, len / 2);
    // Sous zéro, la même barre retournée
    const flip = value(it) < 0 ? ` transform="matrix(-1 0 0 1 ${f1(2 * zero)} 0)"` : '';
    return `<g class="bd-hit" ${tipAttr(it.name, [['', vals[i], 0]])}><rect x="0" y="${f1(y)}" width="${w}" height="${f1(rowH)}"/><text class="bd-lb" x="${f1(L - 8)}" y="${f1(y + rowH / 2 + 4)}" text-anchor="end">${escHTML(clip(it.name, chars))}</text><path class="bd-s0"${flip} d="M${f1(zero)} ${f1(y + (rowH - bh) / 2)}h${f1(len - r)}q${f1(r)} 0 ${f1(r)} ${f1(r)}v${f1(bh - 2 * r)}q0 ${f1(r)} ${f1(-r)} ${f1(r)}h${f1(r - len)}z"/><text class="bd-vl" x="${f1(zero + (value(it) < 0 ? 0 : len) + 6)}" y="${f1(y + rowH / 2 + 4)}">${escHTML(vals[i])}</text></g>`;
  });
  if (more > 0)
    out.push(
      `<text class="bd-ax" x="${f1(L)}" y="${f1(2 + (list.length + 0.5) * rowH + 4)}">${escHTML(fr`et ${more} autre${more > 1 ? 's' : ''}`)}</text>`
    );
  return svg(
    w,
    h,
    out,
    fr`${items.length} valeurs, la plus grande : ${boardNumber(Math.max(...list.map(value)), list[0] && list[0].format)}`
  );
}
// Barres horizontales de plusieurs séries, groupées ou empilées : une ligne par valeur de l’axe
function drawRows(pic, colors, o) {
  const { w, h } = o;
  const { keys } = pic.x;
  const shown = pic.series.filter(s => colors(s.name) >= 0).sort((a, b) => colors(a.name) - colors(b.name));
  if (!shown.length || !keys.length) return '';
  const each = pic.stacked ? 1 : shown.length;
  const rowH = Math.min(46, Math.max(Math.max(15, each * 3 + 4), (h - 4) / keys.length));
  const fits = Math.max(1, Math.floor((h - 4) / rowH + 0.001));
  const n = keys.length > fits ? Math.max(1, fits - 1) : keys.length;
  const at = (s, i) => s.values[i] || 0;
  // De part et d’autre du zéro : ce que chaque ligne y occupe
  const reach = (sign, i) => {
    const l = shown.map(s => Math.max(0, sign * at(s, i)));
    return pic.stacked ? l.reduce((t, v) => t + v, 0) : Math.max(0, ...l);
  };
  const over = keys.map((_, i) => reach(1, i));
  const under = keys.map((_, i) => reach(-1, i));
  const totals = keys.map((_, i) =>
    pic.stacked ? over[i] - under[i] : over[i] || under[i] ? (over[i] >= under[i] ? over[i] : -under[i]) : 0
  );
  const max = Math.max(...over, o.max || 0);
  const low = Math.max(...under);
  const names = keys.map(k => String(k));
  const L = Math.min(w * 0.4, Math.max(...names.map(k => k.length)) * 7 + 2) + 10;
  const text = totals.map(t => boardNumber(t, shown[0].format));
  const R = Math.max(...text.map(t => t.length)) * 6.6 + 10;
  const scale = (w - L - R) / (max + low || 1);
  const zero = L + low * scale;
  const bh = Math.min(18, (rowH - 5) / each);
  const out = keys.slice(0, n).map((_, i) => {
    const y = 2 + i * rowH;
    const x = { 1: zero, '-1': zero };
    const bars = shown.map((s, j) => {
      const sign = at(s, i) < 0 ? -1 : 1;
      const len = Math.abs(at(s, i)) * scale;
      if (!(len > 0)) return '';
      const top = y + (rowH - bh * each) / 2 + (pic.stacked ? 0 : j * bh);
      const d = `<rect class="bd-s${colors(s.name)}" x="${f1(sign > 0 ? x[1] : x[-1] - len)}" y="${f1(top)}" width="${f1(Math.max(1, len - (pic.stacked ? 1.5 : 0)))}" height="${f1(Math.max(1, bh - (each > 1 ? 1 : 0)))}" rx="${each > 1 ? 1 : 2}"/>`;
      if (pic.stacked) x[sign] += sign * len;
      return d;
    });
    return `<g class="bd-hit" ${tipAttr(
      names[i],
      shown.map(s => [nameOf(s), boardNumber(s.values[i], s.format), colors(s.name)])
    )}><rect x="0" y="${f1(y)}" width="${w}" height="${f1(rowH)}"/><text class="bd-lb" x="${f1(L - 8)}" y="${f1(y + rowH / 2 + 4)}" text-anchor="end">${escHTML(clip(names[i], Math.floor((w * 0.4) / 6.6)))}</text>${bars.join('')}<text class="bd-vl" x="${f1(zero + over[i] * scale + 6)}" y="${f1(y + rowH / 2 + 4)}">${escHTML(text[i])}</text></g>`;
  });
  const more = keys.length - n;
  if (more > 0)
    out.push(
      `<text class="bd-ax" x="${f1(L)}" y="${f1(2 + (n + 0.5) * rowH + 4)}">${escHTML(fr`et ${more} autre${more > 1 ? 's' : ''}`)}</text>`
    );
  return svg(
    w,
    h,
    out,
    fr`${shown.length} série${shown.length > 1 ? 's' : ''}, ${keys.length} points, maximum ${boardNumber(max, shown[0].format)}`
  );
}
// Un anneau, ou une part d’anneau : [a0, a1] en radians, entre les rayons r et R, autour du centre c
function slice(c, r, R, a0, a1) {
  const at = (rad, a) => `${f1(c + rad * Math.cos(a))} ${f1(c + rad * Math.sin(a))}`;
  // Une part unique est un anneau : un arc qui revient à son départ ne se dessine pas
  const ring = (rad, turn) =>
    `M${f1(c - rad)} ${f1(c)}a${f1(rad)} ${f1(rad)} 0 1 ${turn} ${f1(2 * rad)} 0a${f1(rad)} ${f1(rad)} 0 1 ${turn} ${f1(-2 * rad)} 0z`;
  if (a1 - a0 > 2 * Math.PI * 0.9999) return ring(R, 1) + ring(r, 0);
  const big = a1 - a0 > Math.PI ? 1 : 0;
  return `M${at(R, a0)}A${f1(R)} ${f1(R)} 0 ${big} 1 ${at(R, a1)}L${at(r, a1)}A${f1(r)} ${f1(r)} 0 ${big} 0 ${at(r, a0)}z`;
}
// Parts d’un tout : les plus grandes ont leur couleur, les autres sont réunies
function sharesOf(items, colors) {
  const list = items.filter(i => i.value > 0 && colors(i.name) >= 0);
  const all = items.reduce((t, i) => t + Math.max(0, i.value || 0), 0);
  const rest = all - list.reduce((t, i) => t + i.value, 0);
  const parts = list
    .map(i => [i, colors(i.name)])
    .concat(rest > all * 1e-9 ? [[{ name: fr`Autres`, value: rest }, 8]] : []);
  return { all, parts };
}
function drawPie(pic, colors, o) {
  const items = pic.items.filter(i => i.value !== null);
  const { all, parts } = sharesOf(items, colors);
  if (!all) return '';
  const size = Math.min(o.h - 4, o.w * (o.w < 260 ? 0.42 : 0.5), 260);
  const R = size / 2;
  const depth = pic.leaves ? Math.max(...pic.leaves.map(l => l.path.length)) : 1;
  const r = R * (depth > 1 ? 0.36 : 0.58);
  const wide = (R - r) / depth;
  const share = v => boardNumber(v / all, 'percent');
  const out = [];
  let a0 = -Math.PI / 2;
  const turn = v => (v / all) * 2 * Math.PI;
  for (const [it, c] of parts) {
    out.push(
      `<path class="bd-arc bd-s${c}" ${tipAttr(it.name, [[share(it.value), boardNumber(it.value, it.format), c]])} d="${slice(R, r, r + wide, a0, a0 + turn(it.value))}"/>`
    );
    // Couronnes suivantes : la même couleur, plus légère, pour chaque valeur du regroupement
    const inside = (pic.leaves || []).filter(l => (c === 8 ? colors(l.path[0]) < 0 : l.path[0] === it.name));
    for (let k = 1; k < depth; k++) {
      let a = a0;
      const groups = new Map();
      for (const l of inside) {
        const name = l.path.slice(0, k + 1).join(' › ');
        groups.set(name, (groups.get(name) || 0) + l.value);
      }
      for (const [name, value] of groups) {
        out.push(
          `<path class="bd-arc bd-s${c} bd-r${Math.min(2, k)}" ${tipAttr(name, [[share(value), boardNumber(value, it.format), c]])} d="${slice(R, r + k * wide, r + (k + 1) * wide, a, a + turn(value))}"/>`
        );
        a += turn(value);
      }
    }
    a0 += turn(it.value);
  }
  const legend = parts
    .map(
      ([it, c]) => `<li><i class="bd-k${c}"></i><span>${escHTML(it.name)}</span><b>${escHTML(share(it.value))}</b></li>`
    )
    .join('');
  return `<div class="bd-pie">${svg(f1(size), f1(size), out, fr`${parts.length} parts, total ${boardNumber(all, items[0].format)}`)}<ul>${legend}</ul></div>`;
}
/*
 * Compartimentage (treemap) : des surfaces proportionnelles aux valeurs, posées rangée par rangée le long du petit côté,
 * tant que les cases restent proches du carré. Deux regroupements : une zone par valeur du premier, découpée ensuite.
 */
function squarify(values, x, y, w, h) {
  const out = [];
  let left = values.map((v, i) => [v, i]);
  let sum = values.reduce((t, v) => t + v, 0);
  while (left.length) {
    const side = Math.min(w, h);
    const area = v => (v / sum) * w * h;
    let n = 0;
    let row = 0;
    let worst = Infinity;
    while (n < left.length) {
      const next = row + area(left[n][0]);
      const thick = next / side;
      const bad = Math.max(
        ...left.slice(0, n + 1).map(([v]) => {
          const len = area(v) / thick;
          return Math.max(len / thick, thick / len);
        })
      );
      if (n && bad > worst) break;
      worst = bad;
      row = next;
      n++;
    }
    const thick = row / side;
    let at = 0;
    const taken = left.slice(0, n);
    for (const [v, i] of taken) {
      const len = area(v) / thick;
      out[i] = w >= h ? [x, y + at, thick, len] : [x + at, y, len, thick];
      at += len;
    }
    if (w >= h) {
      x += thick;
      w -= thick;
    } else {
      y += thick;
      h -= thick;
    }
    sum -= taken.reduce((t, [v]) => t + v, 0);
    left = left.slice(n);
  }
  return out;
}
function drawTreemap(pic, colors, o) {
  const items = pic.items.filter(i => i.value !== null);
  const { all, parts } = sharesOf(items, colors);
  if (!all) return '';
  const share = v => boardNumber(v / all, 'percent');
  const boxes = squarify(
    parts.map(([it]) => it.value),
    0,
    0,
    o.w,
    o.h
  );
  const cellOf = (name, value, format, c, [x, y, w, h]) => {
    const fits = w > 46 && h > 20;
    const chars = Math.floor((w - 12) / 6.4);
    return `<g class="bd-box" ${tipAttr(name, [[share(value), boardNumber(value, format), c]])}><rect class="bd-t${c}" x="${f1(x + 1)}" y="${f1(y + 1)}" width="${f1(Math.max(0.5, w - 2))}" height="${f1(Math.max(0.5, h - 2))}" rx="3"/>${
      fits
        ? `<text class="bd-lb" x="${f1(x + 7)}" y="${f1(y + 16)}">${escHTML(clip(name, chars))}</text>${h > 36 ? `<text class="bd-ax" x="${f1(x + 7)}" y="${f1(y + 31)}">${escHTML(share(value))}</text>` : ''}`
        : ''
    }</g>`;
  };
  const out = parts.map(([it, c], i) => {
    const inside = (pic.leaves || []).filter(l => (c === 8 ? colors(l.path[0]) < 0 : l.path[0] === it.name));
    if (inside.length < 2) return cellOf(it.name, it.value, it.format, c, boxes[i]);
    const [x, y, w, h] = boxes[i];
    return squarify(
      inside.map(l => l.value),
      x,
      y,
      w,
      h
    )
      .map((b, k) => cellOf(inside[k].path.join(' › '), inside[k].value, it.format, c, b))
      .join('');
  });
  return svg(f1(o.w), f1(o.h), out, fr`${parts.length} parts, total ${boardNumber(all, items[0].format)}`);
}
function drawHeat(pic, o) {
  const { w, h, tz } = o;
  const max = Math.max(...pic.cells.map(c => c.value || 0), o.max || 0) || 1;
  const L = Math.min(w * 0.35, Math.max(...pic.y.map(s => s.length)) * 6.6) + 10;
  const cw = (w - L - 4) / pic.x.keys.length;
  const ch = Math.min(32, (h - 24) / pic.y.length);
  const gap = cw > 6 ? 2 : 0.5;
  const span = pic.x.kind === 'time' ? pic.x.keys[pic.x.keys.length - 1] - pic.x.keys[0] : undefined;
  const text = i => clip(keyText(pic.x.keys[i], pic.x.kind, tz, span), 14);
  const every = Math.max(1, Math.ceil((text(0).length * 6.3 + 18) / cw));
  const vals = pic.cells.map(c => c.value).filter(v => v !== null);
  const [lo, hi] = [Math.min(...vals), Math.max(...vals)];
  const shade = c => {
    if (!pic.paint) return `class="bd-cell bd-q${c.value === null ? 0 : Math.max(1, Math.ceil((c.value / max) * 6))}"`;
    const color = paintAt(pic.paint, c.value, lo, hi);
    return `class="bd-cell bd-q0"${color ? ` style="fill:${color}"` : ''}`;
  };
  const out = pic.cells.map(
    c =>
      `<rect ${shade(c)} ${tipAttr(`${pic.y[c.y]}, ${keyText(pic.x.keys[c.x], pic.x.kind, tz)}`, [['', boardNumber(c.value, pic.format), 0]])} x="${f1(L + c.x * cw)}" y="${f1(2 + c.y * ch)}" width="${f1(Math.max(0.5, cw - gap))}" height="${f1(Math.max(1, ch - 2))}" rx="2"/>`
  );
  pic.y.forEach((s, i) =>
    out.push(
      `<text class="bd-lb"${ch < 12 ? ` style="font-size:${f1(Math.max(7, ch))}px"` : ''} x="${f1(L - 8)}" y="${f1(2 + i * ch + ch / 2 + 3)}" text-anchor="end">${escHTML(clip(s, Math.floor((w * 0.35) / 6.6)))}</text>`
    )
  );
  for (let i = Math.floor((every - 1) / 2); i < pic.x.keys.length; i += every)
    out.push(
      `<text class="bd-ax" x="${f1(L + (i + 0.5) * cw)}" y="${f1(Math.min(h - 4, 2 + pic.y.length * ch + 14))}" text-anchor="middle">${escHTML(text(i))}</text>`
    );
  return svg(w, h, out, fr`carte de chaleur, ${pic.y.length} lignes, maximum ${boardNumber(max, pic.format)}`);
}
// Contours des pays, lus une fois : [{ iso2, iso3, name, rings: [[lon, lat]…] }]
let countries = null;
const COUNTRIES = () => {
  countries ||= WORLD.trim()
    .split('\n')
    .map(line => {
      const [iso2, iso3, name, rings] = line.split('|');
      return {
        iso2,
        iso3,
        name,
        rings: rings.split(';').map(r => {
          let x = 0;
          let y = 0;
          return r.split(' ').map(p => {
            const [dx, dy] = p.split(',').map(n => parseInt(n, 36));
            return [(x += dx) / 2, (y += dy) / 2];
          });
        })
      };
    });
  return countries;
};
const mercator = lat => {
  const a = (Math.max(-84, Math.min(84, lat)) * Math.PI) / 180;
  return (Math.log(Math.tan(Math.PI / 4 + a / 2)) * 180) / Math.PI;
};
/*
 * Une carte : les couches d’un panneau, sur les contours des pays, dans la projection de Kibana (Web Mercator). La vue est
 * celle qui contient toutes les marques, la même des deux côtés d’une comparaison (o.bounds).
 */
export function mapBounds(layers) {
  const pts = layers.flatMap(l =>
    l.kind === 'area' ? [] : l.marks.flatMap(m => m.line || [m.at, m.from, m.to].filter(Boolean))
  );
  if (!pts.length) return { x0: -170, x1: 190, y0: mercator(-56), y1: mercator(74) };
  const xs = pts.map(p => p[0]);
  const ys = pts.map(p => mercator(p[1]));
  const [a, b, c, d] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const w = Math.max(70, (b - a) * 1.15);
  const h = Math.max(40, (d - c) * 1.2);
  return { x0: (a + b - w) / 2, x1: (a + b + w) / 2, y0: (c + d - h) / 2, y1: (c + d + h) / 2 };
}
function drawMap(layers, o) {
  const { w, h } = o;
  const b = o.bounds || mapBounds(layers);
  const k = Math.min(w / (b.x1 - b.x0), h / (b.y1 - b.y0));
  const [cx, cy] = [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2];
  const X = lon => f1(w / 2 + (lon - cx) * k);
  const Y = lat => f1(h / 2 - (mercator(lat) - cy) * k);
  const inView = p => p[0] > -60 && p[0] < w + 60 && p[1] > -60 && p[1] < h + 60;
  const areas = layers.filter(l => l.kind === 'area');
  const top = Math.max(0, ...areas.flatMap(l => l.marks.map(m => m.value || 0)));
  const byZone = new Map(areas.flatMap(l => l.marks.map(m => [m.zone.toLowerCase(), m])));
  const land = COUNTRIES()
    .map(c => {
      const m =
        byZone.get(c.iso2.toLowerCase()) || byZone.get(c.iso3.toLowerCase()) || byZone.get(c.name.toLowerCase());
      // Un panneau large montre le monde plus d’une fois, comme dans Kibana
      const d = [-360, 0, 360]
        .flatMap(by => c.rings.map(r => r.map(([x, y]) => [X(x + by), Y(y)])))
        .filter(r => r.some(inView))
        .map(r => `M${r.map(p => p.join(' ')).join('L')}z`)
        .join('');
      if (!d) return '';
      const q = m && m.value ? Math.max(1, Math.ceil((m.value / top) * 6)) : 0;
      return q
        ? `<path class="bd-land bd-q${q}" ${tipAttr(c.name, m.tip)} d="${d}"/>`
        : `<path class="bd-land" d="${d}"/>`;
    })
    .join('');
  const marks = layers.map((l, i) => {
    if (l.kind === 'area') return '';
    const max = Math.max(0, ...l.marks.map(m => m.value || 0));
    const share = m => (max ? Math.sqrt((m.value || 0) / max) : 0.3);
    // Au-delà, les points se recouvrent sans rien ajouter à l’image ; le tableau les garde
    const list = l.marks.slice(0, 1500);
    if (l.kind === 'path')
      return list
        .map(
          m =>
            `<path class="bd-l${i % 8}" ${tipAttr(m.name, m.tip)} d="M${m.line.map(p => `${X(p[0])} ${Y(p[1])}`).join('L')}"/>`
        )
        .join('');
    if (l.kind === 'flow')
      return list
        .map(m => {
          const [x1, y1, x2, y2] = [X(m.from[0]), Y(m.from[1]), X(m.to[0]), Y(m.to[1])];
          const up = Math.min(60, Math.hypot(x2 - x1, y2 - y1) * 0.25);
          return `<path class="bd-flow${i % 8}" style="stroke-width:${f1(0.8 + share(m) * 3)}" ${tipAttr(m.name, m.tip)} d="M${x1} ${y1}Q${f1((x1 + x2) / 2)} ${f1((y1 + y2) / 2 - up)} ${x2} ${y2}"/><circle class="bd-s${i % 8}" cx="${x2}" cy="${y2}" r="2.5"/>`;
        })
        .join('');
    const r = m => (l.kind === 'heat' ? 6 + share(m) * 14 : m.value === null ? 4 : 3.5 + share(m) * 9);
    return list
      .map(
        m =>
          `<circle class="${l.kind === 'heat' ? 'bd-warm' : `bd-dot bd-s${i % 8}`}" ${tipAttr(m.name, m.tip)} cx="${X(m.at[0])}" cy="${Y(m.at[1])}" r="${f1(r(m))}"/>`
      )
      .join('');
  });
  const n = layers.reduce((t, l) => t + l.marks.length, 0);
  return svg(w, h, [land, ...marks], fr`Carte, ${n} marques`).replace('bd-svg', 'bd-svg bd-map');
}
function drawTable(pic, tz, limit) {
  const isNum = pic.head.map((_, j) => !!pic.num[j] && pic.rows.some(r => typeof r[j] === 'number'));
  const text = (v, j) =>
    pic.time && pic.time[j]
      ? keyText(v, 'time', tz)
      : v === null || v === undefined
        ? '–'
        : typeof v === 'string' && /^\d{4}-\d\d-\d\d[T ]\d\d:/.test(v)
          ? dateText(
              timeOf(v),
              { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' },
              tz
            )
          : Array.isArray(v) && v.length === 2 && v[0] === 0 && v[1] === 0
            ? '–' // position absente : une colonne Point n’a pas de valeur nulle
            : Array.isArray(v) && v.every(x => typeof x !== 'object')
              ? v.join(', ') || '–'
              : typeof v === 'object'
                ? JSON.stringify(v)
                : v;
  // Étendue d’une colonne, pour une palette qui parle en parts
  const span = (pic.paints || []).map((x, j) => {
    const l = x && x.share ? pic.rows.map(r => r[j]).filter(v => typeof v === 'number') : [];
    return [Math.min(...l), Math.max(...l)];
  });
  const td = (v, j) => {
    if (!isNum[j]) return `<td>${escHTML(text(v, j))}</td>`;
    const paint = pic.paints && pic.paints[j];
    const said = escHTML(fullNumber(v, pic.num[j]));
    if (!paint) return `<td class="n">${said}</td>`;
    if (paint.on === 'cell') return `<td class="n"${tintOf(paint, v, ...span[j])}>${said}</td>`;
    const c = paintAt(paint, v, ...span[j]);
    return paint.on === 'text'
      ? `<td class="n"${c ? ` style="color:${c}"` : ''}>${said}</td>`
      : `<td class="n"><span class="bd-badge"${tintOf(paint, v, ...span[j])}>${said}</span></td>`;
  };
  const more = pic.rows.length - limit;
  return `<div class="bd-tw" tabindex="0"><table><thead><tr>${pic.head.map((x, j) => `<th${isNum[j] ? ' class="n"' : ''}>${escHTML(x)}</th>`).join('')}</tr></thead><tbody>${pic.rows
    .slice(0, limit)
    .map(r => `<tr>${r.map(td).join('')}</tr>`)
    .join('')}</tbody></table>${more > 0 ? `<p>${fr`… et ${more} ligne${more > 1 ? 's' : ''}`}</p>` : ''}</div>`;
}
// N’importe quel graphique en tableau : les mêmes valeurs, lisibles sans couleur ni survol
function tableOf(pic) {
  if (pic.type === 'table') return pic;
  if (pic.leaves)
    return {
      head: ['', fr`Valeur`],
      num: [null, pic.leaves[0] ? pic.leaves[0].format || 'number' : 'number'],
      rows: pic.leaves.map(l => [l.path.join(' › '), l.value])
    };
  if (pic.type === 'items')
    return {
      head: ['', fr`Valeur`],
      num: [null, (pic.items[0] && pic.items[0].format) || 'number'],
      rows: pic.items.map(i => [i.name, i.value])
    };
  if (pic.type === 'heat')
    return {
      head: [''].concat(pic.y),
      num: [null].concat(pic.y.map(() => pic.format || 'number')),
      time: [pic.x.kind === 'time'],
      rows: pic.x.keys.map((k, i) =>
        [k].concat(pic.y.map((_, j) => (pic.cells.find(c => c.x === i && c.y === j) || { value: null }).value))
      )
    };
  return {
    head: [''].concat(pic.series.map(s => s.name)),
    num: [null].concat(pic.series.map(s => s.format || 'number')),
    time: [pic.x.kind === 'time'],
    rows: pic.x.keys.map((k, i) => [k].concat(pic.series.map(s => s.values[i])))
  };
}

/* ---------- Un panneau ---------- */
const pileOf = (pic, sign) =>
  partsOf(pic).flatMap(p => {
    const lines = p.series.map(s => s.fit || s.values);
    return p.stacked && lines.length > 1
      ? pic.x.keys.map((_, i) => lines.reduce((t, l) => t + Math.max(0, sign * (l[i] || 0)), 0))
      : lines.flatMap(l => l.map(v => sign * (v || 0)));
  });
const topOf = pic =>
  pic.type === 'xy'
    ? Math.max(0, ...pileOf(pic, 1))
    : pic.type === 'items'
      ? Math.max(0, ...pic.items.map(i => (typeof i.value === 'number' ? i.value : 0)))
      : pic.type === 'heat'
        ? Math.max(0, ...pic.cells.map(c => c.value || 0))
        : 0;
const lowOf = pic => (pic.type === 'xy' ? -Math.max(0, ...pileOf(pic, -1)) : 0);
/*
 * Une couleur par nom, la même des deux côtés d’une comparaison : l’ordre est celui des totaux du premier côté. Au-delà
 * de huit séries, les plus petites ne sont pas dessinées ; le tableau les garde toutes.
 */
function colorsOf(pics) {
  const names = [];
  for (const pic of pics) {
    const list = pic.type === 'xy' ? pic.series : pic.type === 'items' ? pic.items : [];
    for (const n of pic.order || []) if (list.some(x => x.name === n) && !names.includes(n)) names.push(n);
    const total = x => (x.values ? x.values.reduce((t, v) => t + (v || 0), 0) : +x.value || 0);
    for (const x of list.slice().sort((a, b) => total(b) - total(a))) if (!names.includes(x.name)) names.push(x.name);
  }
  const kept = names.slice(0, MAX_SERIES);
  return Object.assign(n => (n === REST ? 8 : kept.indexOf(n)), { kept, more: names.length - kept.length });
}
// Empilement de plus de huit séries : les plus petites sont réunies, sinon la hauteur des piles serait fausse
const REST = Symbol('autres');
const stackable = pic => pic.type === 'xy' && pic.stacked && pic.series.length > 1;
function gathered(pic, colors) {
  if (!colors.more || !stackable(pic)) return pic;
  const [big, small] = [pic.series.filter(s => colors(s.name) >= 0), pic.series.filter(s => colors(s.name) < 0)];
  if (!small.length) return pic;
  const values = pic.x.keys.map((_, i) => {
    const l = small.map(s => (s.fit || s.values)[i]).filter(v => v !== null);
    return l.length ? l.reduce((t, v) => t + v, 0) : null;
  });
  return Object.assign({}, pic, { series: big.concat({ name: REST, format: big[0] && big[0].format, values }) });
}
const nameOf = s => (s.name === REST ? fr`Autres` : s.name);
// Titre d’un panneau : quand Kibana le masque, un chiffre porte le nom de sa mesure
function titleOf(p) {
  if (!p.hideTitle || (p.chart !== 'metric' && !p.untitled)) return p.title;
  const q = p.queries.find(
    x =>
      x.shape && !x.shape.trend && (p.untitled || !visible(x.shape.dims).length) && (x.shape.values || []).length === 1
  );
  const first = q || (p.chart === 'metric' && p.queries.find(x => x.shape && (x.shape.values || []).length));
  return (first && first.shape.values[0].label) || p.title;
}
// Chiffres : le premier en grand. Son nom ne se répète pas sous le titre ; dans un panneau bas, il passe à côté
function drawNumbers(panel, items, o) {
  const title = titleOf(panel);
  const low = o.h < 64;
  const alike = items.every(i => i.format === items[0].format) && items.length > 2;
  // Tout tient sur une ligne : la place que prennent les libellés et les nombres. Dans un panneau bas, les mesures
  // d’appoint gardent leur corps, leur nom au-dessus
  const words = items.slice(0, 12).map((i, k) => ({
    chars: boardNumber(i.value, i.format).length,
    label: i.name === title ? 0 : i.name.length * 6.6 + 8,
    also: k > 0 && !alike
  }));
  const side = low ? words.filter(x => x.also).reduce((t, x) => t + Math.max(x.label, x.chars * 9), 0) : 0;
  const main = low ? words.filter(x => !x.also) : words;
  const room = o.w - side - (low ? main.reduce((t, x) => t + x.label, 0) : 0) - 28 * (words.length - 1);
  const one = low
    ? Math.min(o.h * 0.62, room / (main.reduce((t, x) => t + x.chars, 0) * 0.6))
    : Math.min(o.h * 0.5, o.w / (Math.max(...words.map(x => x.chars * (x.also ? 0.66 : 1))) * 0.6));
  // Trop étroit pour deux chiffres côte à côte : l’un sous l’autre, dans la hauteur
  const wide = words.reduce(
    (t, x) => t + Math.max(x.chars * (x.also ? 0.4 : 0.6) * one, x.label),
    28 * (words.length - 1)
  );
  const pile = !low && words.length === 2 && wide > o.w ? (o.h - 30) / 1.85 : Infinity;
  const size = Math.max(low ? 15 : 18, Math.min(38, Math.floor(Math.min(one, pile))));
  return `<div class="bd-nums${low ? ' bd-low' : ''}${o.h < 34 ? ' bd-flat' : ''}" style="--n:${size}px">${items
    .slice(0, 12)
    .map(
      (i, k) =>
        `<div${k && !alike ? ' class="bd-also"' : ''}><b>${escHTML(boardNumber(i.value, i.format))}</b>${i.name === title ? '' : `<span>${escHTML(i.name)}</span>`}</div>`
    )
    .join('')}</div>`;
}
// La tendance d’un chiffre : sa courbe seule, sans axes, à côté de lui
function drawSpark(pic, w, h, plain) {
  const v = ((pic && pic.type === 'xy' && pic.series[0] && pic.series[0].values) || []).map(x => x || 0);
  const top = Math.max(...v, 0);
  if (v.length < 2 || !(top > 0)) return '';
  const x = i => (i / (v.length - 1)) * w;
  const y = n => h - 1 - (Math.max(0, n) / top) * (h - 4);
  const d = v.map((n, i) => `${i ? 'L' : 'M'}${f1(x(i))} ${f1(y(n))}`).join('');
  return svg(
    w,
    h,
    [
      `<path class="${plain ? 'bd-sa' : 'bd-a0'}" d="${d}L${w} ${h}L0 ${h}z"/><path class="${plain ? 'bd-sl' : 'bd-l0'}" style="stroke-width:1.5" d="${d}"/>`
    ],
    fr`Tendance, ${v.length} points, maximum ${boardNumber(top, pic.series[0].format)}`
  );
}
// Avant et après : côte à côte, ou l’un sous l’autre quand la place manque
// Un graphique garde 120 pixels au moins ; un chiffre tient dans ce qu’il a
const sideWidth = (o, sides, least = 120) => {
  const n = o.pile ? 1 : sides.length;
  return Math.max(least, Math.floor((o.w - (n - 1) * 16) / n));
};
const sidesOf = (o, list) =>
  `<div class="bd-sides${o.pile && list.length > 1 ? ' bd-stack' : ''}">${list.join('')}</div>`;
function kpiPanel(panel, drawn, sides, o, none) {
  const w = sideWidth(o, sides, 40);
  const h = Math.floor(o.h) - (sides.length > 1 ? 21 : 0);
  const main = drawn.filter(x => !x.q.shape.trend);
  const trend = drawn.find(x => x.q.shape.trend);
  const col = s => {
    const head = sides.length > 1 ? `<p class="bd-h">${s === 'es' ? 'Elasticsearch' : 'ClickHouse'}</p>` : '';
    const past = Array.isArray(trend.d[s]) ? pictureOf(panel, trend.q, trend.d[s]) : null;
    const lead = main.length === 1 && Array.isArray(main[0].d[s]) ? pictureOf(panel, main[0].q, main[0].d[s]) : null;
    // Tuile colorée : la tendance passe derrière le chiffre, comme dans Kibana
    if (lead && lead.tiles)
      return `<div class="bd-side">${head}${drawPicture(panel, lead, colorsOf([lead]), { w, h, tz: o.tz, ...(past && lead.tiles.length === 1 && { spark: (a, b) => drawSpark(past, a, b, true) }) })}</div>`;
    const nums = main
      .map(({ q, d }) => {
        if (!Array.isArray(d[s])) return none(d[`${s}_error`] || fr`Pas de résultat.`);
        const pic = pictureOf(panel, q, d[s]);
        return (
          drawPicture(panel, pic, colorsOf([pic]), { w: w * 0.55, h, tz: o.tz }) ||
          none(fr`Aucune donnée sur la période.`)
        );
      })
      .join('');
    const spark = past ? drawSpark(past, Math.max(40, Math.floor(w * 0.5)), Math.min(54, h)) : '';
    return `<div class="bd-side">${head}<div class="bd-kpi">${nums}${spark}</div></div>`;
  };
  return sidesOf(o, sides.map(col));
}
function drawPicture(panel, pic, colors, o) {
  if (pic.type === 'table') return drawTable(pic, o.tz, o.rows || 100);
  if (pic.type === 'xy') return pic.flat ? drawRows(pic, colors, o) : drawXY(pic, colors, o);
  if (pic.type === 'heat') return drawHeat(pic, o);
  const items = pic.items.filter(i => i.value !== null);
  if (!items.length) return '';
  if (panel.chart === 'pie') return panel.form === 'treemap' ? drawTreemap(pic, colors, o) : drawPie(pic, colors, o);
  if (pic.gauge) {
    const l = pic.gauge.slice(0, 12);
    const n = Math.min(l.length, Math.max(1, Math.floor(o.w / 130)));
    const size = { w: Math.floor(o.w / n) - 4, h: Math.floor(o.h / Math.ceil(l.length / n)), title: titleOf(panel) };
    return `<div class="bd-gauges">${l.map(x => drawGauge(x, x.g, size)).join('')}</div>`;
  }
  if (pic.tiles)
    return drawTiles(pic.tiles, Object.assign({ cols: pic.cols, title: titleOf(panel), subtitle: pic.subtitle }, o));
  if (panel.chart === 'metric') return drawNumbers(panel, items, o);
  return drawBars(items, o);
}
// Nom de variable qu’un texte TSVB donne à un libellé (snakeCase de lodash)
const snake = t =>
  String(t || '')
    .replace(/([a-z\d])([A-Z])/g, '$1_$2')
    .replace(/([A-Za-z])(\d)/g, '$1_$2')
    .replace(/(\d)([A-Za-z])/g, '$1_$2')
    .replace(/[^A-Za-z\d]+/g, '_')
    .replace(/^_|_$/g, '')
    .toLowerCase();
/*
 * Variables d’un texte TSVB : la dernière valeur de chaque série, sous « libellé.nom.last ». _all les réunit, par libellé.
 */
function textVars(panel, data, side) {
  const all = {};
  panel.queries.forEach((q, i) => {
    const rows = ((data.queries || [])[i] || {})[side];
    const sh = q.shape || {};
    if (!Array.isArray(rows) || !(sh.values || []).length) return;
    const dims = visible(sh.dims);
    const t = dims.find(d => d.kind === 'time');
    const by = dims.filter(d => d !== t);
    const groups = new Map();
    for (const r of rows) {
      const v = rawValueOf(r, sh.values[0]);
      if (v === null || v === undefined || (sh.last && cell(r, 'doc_count') === 0)) continue;
      const name = by.length ? by.map(d => keyOf(r, d)).join(' › ') : sh.label;
      const at = t ? keyOf(r, t) : 0;
      if (!groups.has(name) || groups.get(name).at <= at) groups.set(name, { at, v });
    }
    for (const [name, { v }] of groups) {
      const last = { raw: v, formatted: boardNumber(v, sh.values[0].format) };
      const own = (all[snake(name)] = Object.assign(all[snake(name)] || {}, { label: name }));
      if (sh.variable) own[snake(sh.variable)] = { last };
      else own.last = last;
    }
  });
  return Object.assign({ _all: all }, all);
}
// Le sous-ensemble de Handlebars que Kibana documente pour ces textes : {{ chemin }}, #each, #with, #if, ../
export function fillText(text, vars) {
  const parts = String(text || '').split(/(\{\{\{?[^{}]*\}?\}\})/);
  let i = 0;
  const find = (path, stack) => {
    let up = 0;
    let p = path.trim().replace(/^this\.?/, '');
    while (p.startsWith('../')) {
      up++;
      p = p.slice(3);
    }
    const from = stack[stack.length - 1 - up];
    return p ? p.split('.').reduce((x, k) => (isObj(x) || Array.isArray(x) ? x[k] : undefined), from) : from;
  };
  const block = (stack, live) => {
    let out = '';
    while (i < parts.length) {
      const m = /^\{\{\{?\s*([#/]?)\s*([^{}]*?)\s*\}?\}\}$/.exec(parts[i]);
      if (!m) {
        if (live) out += parts[i];
        i++;
        continue;
      }
      i++;
      if (m[1] === '/') return out;
      if (m[1] === '#') {
        const [, op, path] = /^(\w+)\s*(.*)$/.exec(m[2]) || [null, '', ''];
        const v = live ? find(path, stack) : undefined;
        const start = i;
        const list = op === 'each' ? Object.values(v || {}) : v ? [op === 'with' ? v : null] : [];
        if (!list.length) block(stack, false);
        for (const x of list) {
          i = start;
          out += block(x === null ? stack : stack.concat([x]), live);
        }
        continue;
      }
      const v = live ? find(m[2], stack) : null;
      if (live) out += v === undefined || v === null ? '' : isObj(v) ? '' : String(v);
    }
    return out;
  };
  return block([vars], true);
}
// Texte d’un panneau Markdown : paragraphes, titres, gras et listes ; le reste est rendu tel quel, échappé
function boardText(md) {
  return `<div class="bd-text">${String(md || '')
    .split(/\n{2,}/)
    .map(p => {
      const t = escHTML(p.trim())
        .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
      // Titre, puces ou texte : des lignes de même nature se suivent, même sans ligne vide entre elles
      const kind = l => (/^\s*[-*] /.test(l) ? 'li' : /^#{1,6}\s/.test(l) ? 'h4' : 'p');
      const runs = [];
      for (const l of t.split('\n')) {
        const last = runs[runs.length - 1];
        if (last && last.k === kind(l) && last.k !== 'h4') last.l.push(l);
        else runs.push({ k: kind(l), l: [l] });
      }
      return runs
        .map(({ k, l }) =>
          k === 'li'
            ? `<ul>${l.map(x => `<li>${x.replace(/^\s*[-*] /, '')}</li>`).join('')}</ul>`
            : k === 'h4'
              ? `<h4>${l[0].replace(/^#+\s*/, '')}</h4>`
              : `<p>${l.join('<br>')}</p>`
        )
        .join('');
    })
    .join('')}</div>`;
}
export const BOARD_STATES = lazy(() => ({
  identical: fr`identique`,
  different: fr`écart`,
  error: fr`erreur`,
  inconclusive: fr`non concluant`,
  not_compared: fr`non comparé`
}));
/*
 * Le contenu d’un panneau : graphique(s), légende, ou la raison de son absence.
 *   data  { queries: [{ ch: lignes, es: lignes }], state, reason, diffs }
 *   o     { w, h, tz, table: les valeurs plutôt que le graphique, side: 'ch' | 'es' | 'both' }
 */
// Une date qu’Elasticsearch rend en millisecondes s’affiche comme celle que ClickHouse écrit en toutes lettres
function alignDates(pics) {
  const isDate = v => typeof v === 'string' && /^\d{4}-\d\d-\d\d[T ]\d\d:/.test(v);
  const late = v => (typeof v === 'number' && v > 1e11 ? new Date(v).toISOString() : v);
  const all = Object.values(pics);
  const tables = all.filter(p => p.type === 'table');
  for (const j of tables.length > 1 ? tables[0].head.keys() : [])
    if (tables.some(p => p.rows.some(r => isDate(r[j]))))
      for (const p of tables) p.rows = p.rows.map(r => r.map((v, i) => (i === j ? late(v) : v)));
  const items = all.filter(p => p.type === 'items');
  if (items.length > 1 && items.some(p => p.items.some(i => isDate(i.value))))
    for (const p of items) p.items = p.items.map(i => Object.assign({}, i, { value: late(i.value) }));
}
export function boardPanel(panel, data, o) {
  if (panel.chart === 'text' && panel.template) {
    const sides = o.side === 'both' ? ['es', 'ch'] : [o.side || 'ch'];
    const col = s =>
      `<div class="bd-side">${sides.length > 1 ? `<p class="bd-h">${s === 'es' ? 'Elasticsearch' : 'ClickHouse'}</p>` : ''}${boardText(fillText(panel.text, textVars(panel, data, s)))}</div>`;
    return sidesOf(o, sides.map(col));
  }
  if (panel.chart === 'text') return boardText(panel.text);
  const none = text => `<p class="bd-none">${escHTML(text)}</p>`;
  const todo = (panel.issues || []).find(i => i.kind === 'todo');
  const all = panel.queries.map((q, i) => ({ q, d: (data.queries || [])[i] || {} })).filter(x => x.q.shape);
  // Lignes de référence : à valeur fixe, ou calculées par une requête qui n’a pas d’autre graphique
  const lined = all.filter(x => x.q.shape.reference);
  const drawn = lined.length < all.length ? all.filter(x => !x.q.shape.reference) : all;
  const refsOf = s =>
    drawn
      .flatMap(x => x.q.shape.refs || [])
      .concat(
        lined.flatMap(({ q, d }) =>
          q.shape.reference.flatMap((r, i) => {
            const v = q.shape.values[i];
            const row = Array.isArray(d[s]) && d[s][0];
            const value = v && row ? Number(rawValueOf(row, v)) : NaN;
            return Number.isFinite(value) ? [Object.assign({ value }, r)] : [];
          })
        )
      )
      .filter(r => r.axis !== 'right');
  const said = todo || (panel.issues || []).find(i => i.kind === 'info' || i.kind === 'review');
  // Carte sans couche de données : son fond
  if (panel.chart === 'map' && !drawn.length && !todo) return drawMap([], { w: Math.floor(o.w), h: Math.floor(o.h) });
  if (!drawn.length || panel.chart === 'none')
    return none(said ? fr`${said.label} : ${said.detail}` : fr`Ce panneau n’a pas de rendu.`);
  const sides = o.side === 'both' ? ['es', 'ch'] : [o.side || 'ch'];
  if (panel.chart === 'map' && !o.table) return mapPanel(panel, drawn, sides, o, none);
  if (panel.chart === 'metric' && !o.table && drawn.some(x => x.q.shape.trend) && !drawn.every(x => x.q.shape.trend))
    return kpiPanel(panel, drawn, sides, o, none);
  // La tendance d’un chiffre passe après lui
  drawn.sort((a, b) => !!a.q.shape.trend - !!b.q.shape.trend);
  const cells = layered(
    drawn.map(({ q, d }) => ({
      title: q.title,
      trend: q.shape.trend,
      axis: `${q.shape.axis || ''}/${(q.shape.values || []).map(v => unitOf(v.format).replace('number', ''))[0]}`,
      errors: Object.fromEntries(sides.map(s => [s, d[`${s}_error`]])),
      pics: Object.fromEntries(
        sides
          .filter(s => Array.isArray(d[s]))
          .map(s => [s, pictureOf(panel, q, d[s], !!o.table, panel.period ? null : o.span)])
      )
    })),
    panel.chart === 'xy' && !o.table
  );
  const heads = cells.filter(x => !x.trend).length > 1;
  const xy = panel.chart === 'xy';
  const extent = xy ? (drawn.find(x => x.q.shape.extent) || { q: { shape: {} } }).q.shape.extent : undefined;
  const n = cells.length;
  const w = sideWidth(o, sides, panel.chart === 'metric' ? 40 : 120);
  const parts = cells.map(({ title, trend, errors, pics }) => {
    alignDates(pics);
    const list = Object.values(pics);
    const colors = colorsOf(list);
    const named = !o.table && list[0] && list[0].type === 'xy' && colors.kept.length > 1;
    const drawnAll = named && (stackable(list[0]) || (!list[0].flat && partsOf(list[0]).every(p => p.mark !== 'bar')));
    const rest =
      !named || colors.more <= 0
        ? ''
        : drawnAll
          ? fr`${colors.more} autre${colors.more > 1 ? 's' : ''}`
          : fr`+ ${colors.more} non dessinée${colors.more > 1 ? 's' : ''}`;
    const heat = list[0] && list[0].type === 'heat' && list[0].paint && !o.table && o.h > 150 ? list[0] : null;
    const seen = heat ? list.flatMap(p => p.cells.map(c => c.value)).filter(v => v !== null) : [];
    // Légende : [pastille, texte]
    const keys = named
      ? colors.kept
          .map((name, i) => [`class="bd-k${i}"`, name])
          .concat(rest ? [[drawnAll ? 'class="bd-k8"' : null, rest]] : [])
      : seen.length
        ? heatScale(heat.paint, heat.format, Math.min(...seen), Math.max(...seen)).map(x => [
            `style="background:${x.color}"`,
            x.text
          ])
        : [];
    // Une légende qui déborde cache des séries : elle prend les lignes qu’il lui faut, dans un tiers du panneau
    const lines = legendLines(
      keys.map(k => k[1]),
      o.w,
      Math.max(1, Math.floor(o.h / 60))
    );
    const legend = keys.length
      ? `<ul class="bd-legend"${lines > 1 ? ` style="max-height:${lines * 20}px"` : ''}>${keys.map(([k, text]) => `<li>${k ? `<i ${k}></i>` : ''}${escHTML(text)}</li>`).join('')}</ul>`
      : '';
    const refs = Object.fromEntries(sides.map(s => [s, xy ? refsOf(s) : []]));
    const marks = Object.values(refs).flatMap(l => l.map(r => r.value));
    const max = Math.max(0, ...list.map(topOf), ...marks);
    const min = Math.min(0, ...list.map(lowOf), ...marks);
    const h = Math.max(
      44,
      Math.floor((o.h - 8 * (n - 1)) / n) -
        (legend ? 2 + 20 * lines : 0) -
        (heads ? 21 : 0) -
        (sides.length > 1 ? 21 : 0)
    );
    const col = s => {
      const pic = pics[s];
      const head =
        sides.length > 1 && !trend ? `<p class="bd-h">${s === 'es' ? 'Elasticsearch' : 'ClickHouse'}</p>` : '';
      const body = pic
        ? (o.table
            ? drawTable(tableOf(pic), o.tz, 200)
            : drawPicture(panel, gathered(pic, colors), colors, { w, h, tz: o.tz, max, min, extent, refs: refs[s] })) ||
          none(fr`Aucune donnée sur la période.`)
        : none(errors[s] || fr`Pas de résultat.`);
      return `<div class="bd-side" style="max-height:${h + (sides.length > 1 ? 21 : 0)}px">${head}${body}</div>`;
    };
    return `<div class="bd-part"${tintsOf(list, colors)}>${heads && !trend ? `<p class="bd-h">${escHTML(title)}</p>` : ''}${o.table ? '' : legend}${sidesOf(o, sides.map(col))}</div>`;
  });
  return parts.join('');
}

// Lignes que prend une légende dans cette largeur, au plus « most »
function legendLines(names, w, most) {
  let n = 1;
  let x = 0;
  for (const name of names) {
    const l = name.length * 6.6 + 26;
    if (x && x + l > w) {
      n++;
      x = 0;
    }
    x += l;
  }
  return Math.min(n, most);
}
// Couleurs choisies dans le panneau : elles remplacent celles du rendu, série par série
function tintsOf(pics, colors) {
  const out = new Map();
  for (const p of pics)
    for (const x of p.type === 'xy'
      ? p.series
      : p.type === 'items' && !p.tiles && !p.gauge
        ? p.items.slice(0, 1)
        : []) {
      const i = p.type === 'xy' ? colors(x.name) : 0;
      if (x.color && i >= 0) out.set(i, x.color);
    }
  return out.size ? ` data-tint style="${[...out].map(([i, c]) => `--bd${i}:${c}`).join(';')}"` : '';
}

/*
 * Couches d’un graphique posées sur les mêmes axes, comme dans Kibana, quand elles ont la même unité et le même côté.
 * Sinon un graphique chacune, plutôt que deux échelles sur un même dessin.
 */
function layered(cells, able) {
  if (!able || cells.length < 2) return cells;
  const groups = new Map();
  for (const c of cells) groups.set(c.axis, (groups.get(c.axis) || []).concat(c));
  return [...groups.values()].flatMap(list => {
    const sides = Object.keys(list[0].pics);
    if (list.length < 2 || !sides.length || !list.every(c => sides.every(s => c.pics[s]))) return list;
    const titles = list.map(c => c.title);
    const pics = Object.fromEntries(
      sides.map(s => [
        s,
        merged(
          list.map(c => c.pics[s]),
          titles
        )
      ])
    );
    return sides.every(s => pics[s]) ? [{ title: titles.join(' + '), errors: {}, pics }] : list;
  });
}
// Une carte réunit les couches de ses requêtes sur un même fond
function mapPanel(panel, drawn, sides, o, none) {
  const w = sideWidth(o, sides);
  const layers = Object.fromEntries(
    sides.map(s => [
      s,
      drawn
        .filter(x => Array.isArray(x.d[s]) && x.q.shape.map && !x.q.shape.map.hidden)
        .map(x => pictureOf(panel, x.q, x.d[s]))
    ])
  );
  const all = sides.flatMap(s => layers[s]);
  const bounds = mapBounds(all);
  const names = [...new Set(drawn.filter(x => x.q.shape.map && !x.q.shape.map.hidden).map(x => x.q.shape.map.label))];
  const legend =
    names.length > 1
      ? `<ul class="bd-legend">${names.map((n, i) => `<li><i class="bd-k${i % 8}"></i>${escHTML(n)}</li>`).join('')}</ul>`
      : '';
  const h = Math.max(60, Math.floor(o.h) - (legend ? 22 : 0) - (sides.length > 1 ? 21 : 0));
  const col = s => {
    const head = sides.length > 1 ? `<p class="bd-h">${s === 'es' ? 'Elasticsearch' : 'ClickHouse'}</p>` : '';
    const errors = drawn.map(x => x.d[`${s}_error`]).filter(Boolean);
    const body = layers[s].length
      ? layers[s].some(l => l.marks.length)
        ? drawMap(layers[s], { w, h, bounds })
        : none(fr`Aucune donnée sur la période.`)
      : none(errors[0] || fr`Pas de résultat.`);
    return `<div class="bd-side">${head}${body}</div>`;
  };
  return `<div class="bd-part">${legend}${sidesOf(o, sides.map(col))}</div>`;
}

/* ---------- Données fictives ---------- */
// Villes d’exemple d’une carte, (longitude, latitude), et pays
const SAMPLE_PLACES = [
  [2.35, 48.86],
  [-74, 40.71],
  [-46.63, -23.55],
  [139.69, 35.69],
  [151.21, -33.87],
  [28.04, -26.2],
  [8.68, 50.11],
  [103.82, 1.35],
  [-0.13, 51.51],
  [72.88, 19.08],
  [-122.42, 37.77],
  [31.24, 30.04]
];
const SAMPLE_COUNTRIES = {
  iso2: ['US', 'FR', 'BR', 'DE', 'IN', 'AU'],
  iso3: ['USA', 'FRA', 'BRA', 'DEU', 'IND', 'AUS'],
  name: ['United States of America', 'France', 'Brazil', 'Germany', 'India', 'Australia']
};
const SAMPLE_NAMES = lazy(() => [
  [/method/i, ['GET', 'POST', 'PUT', 'DELETE']],
  [/status|code/i, ['200', '404', '500', '301', '503']],
  [/level|severity/i, ['info', 'warn', 'error', 'debug']],
  [/path|url|uri/i, [fr`/accueil`, fr`/recherche`, fr`/panier`, fr`/compte`, '/api']],
  [/host|node|instance/i, [1, 2, 3, 4, 5].map(i => fr`hote-${i}`)],
  [/service|app/i, ['service-a', 'service-b', 'service-c', 'service-d']],
  [/user/i, ['u-01', 'u-02', 'u-03', 'u-04', 'u-05']]
]);
/*
 * Lignes fictives pour chaque requête d’un panneau, dans les colonnes du SQL traduit. Même panneau, mêmes valeurs :
 * le générateur part de la clé du panneau. end : fin de la période, en millisecondes.
 */
export function boardSample(board, panel, end) {
  let seed = 7;
  for (const c of panel.key) seed = (Math.imul(seed, 31) + c.charCodeAt(0)) >>> 0;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const span = (board.seconds || 900) * 1000;
  return {
    queries: panel.queries.map(q => {
      const sh = q.shape;
      if (!sh) return {};
      if (sh.docs) {
        const cols = sh.docs.length ? sh.docs : ['@timestamp', 'message'];
        const value = (f, i) =>
          (sh.geo || []).includes(f)
            ? SAMPLE_PLACES[i % SAMPLE_PLACES.length]
            : /time|date/i.test(f)
              ? new Date(end - i * 61000).toISOString()
              : ((SAMPLE_NAMES.find(([re]) => re.test(f)) || [])[1] || [fr`exemple`])[Math.floor(rnd() * 3) % 3] ||
                fr`exemple`;
        return { ch: Array.from({ length: 12 }, (_, i) => Object.fromEntries(cols.map(f => [f, value(f, i)]))) };
      }
      const keysOf = d => {
        const body = Object.values(aggOf(q.dsl.aggs, sh.dims, d) || {})[0] || {};
        if (d.hidden) return [fr`tout`];
        if (d.point) return SAMPLE_PLACES.slice(0, 3).map(([lon, lat]) => `${lat}, ${lon}`);
        if (sh.map && sh.map.by) return SAMPLE_COUNTRIES[sh.map.by];
        if (sh.map && sh.map.kind !== 'area') return SAMPLE_PLACES.map((_, i) => `3/${i}/0`);
        if (d.kind === 'time') return Array.from({ length: 48 }, (_, i) => end - span + (i * span) / 48);
        if (d.kind === 'number') return Array.from({ length: 12 }, (_, i) => i * (Number(body.interval) || 1));
        if (isObj(body.filters)) return Object.keys(body.filters);
        if (Array.isArray(body.ranges)) return body.ranges.map(r => r.key || `${r.from ?? '*'}-${r.to ?? '*'}`);
        const names = (SAMPLE_NAMES.find(([re]) => re.test(d.fields ? d.fields[0] : `${d.name} ${body.field || ''}`)) ||
          [])[1];
        const size = Math.min(+body.size || 5, names ? names.length : 6);
        return Array.from({ length: size }, (_, i) => (names ? names[i] : fr`valeur ${i + 1}`));
      };
      let rows = [{ row: {}, k: 1, t: 0.5 }];
      for (const d of sh.dims) {
        const keys = keysOf(d);
        const weight = keys.map((_, i) => (d.kind === 'category' ? 1 / (i + 1.4) + rnd() * 0.15 : 1));
        // Un tableau à dix colonnes de regroupement n’a pas toutes leurs combinaisons : deux mille lignes au plus
        const room = Math.max(1, Math.floor(2000 / rows.length));
        const some = n => (keys.length > room ? Array.from({ length: room }, (_, j) => (n + j) % keys.length) : null);
        rows = rows.flatMap((r, n) =>
          (some(n) || keys.map((_, i) => i))
            .map(i => ({ i, k: keys[i] }))
            .map(({ k, i }) => ({
              row: Object.assign(
                {},
                r.row,
                d.fields
                  ? Object.fromEntries(d.fields.map((f, j) => [`${d.name}_${rawAlias(f)}`, j ? fr`exemple` : k]))
                  : { [d.name]: k }
              ),
              k: r.k * weight[i],
              t: d.kind === 'time' ? i / keys.length : r.t
            }))
        );
      }
      return {
        ch: rows.map(({ row, k, t }) => {
          const wave = 0.65 + 0.35 * Math.sin(t * 6.28 + (seed % 7) / 7) + (rnd() - 0.5) * 0.22;
          const out = Object.assign({}, row, { doc_count: Math.round(900 * k * wave) });
          sh.values.forEach((v, i) => {
            const c = columnOf(v.path);
            const top = scaleOf(v, sh);
            const x = top
              ? top * (0.18 + 0.62 * wave * Math.min(1, 0.45 + k) + 0.3 * rnd())
              : unitOf(v.format) === 'percent' || /(^|\W)(ratio|taux|rate)\b/i.test(v.label)
                ? 0.02 + 0.04 * wave * rnd()
                : 420 * k * wave;
            if (c === 'doc_count') return;
            if (v.geo) {
              const n = Number(String(Object.values(row).pop()).split('/')[1]) || 0;
              const near = j => SAMPLE_PLACES[(n + j) % SAMPLE_PLACES.length];
              out[c] = sh.map.kind === 'path' ? [near(0), near(3), near(6)] : near(0);
              return;
            }
            const last = /^(Derni|Last )/.test(v.label)
              ? fr`/exemple`
              : /distinct/i.test(v.label)
                ? Math.ceil(x / 40)
                : top
                  ? x
                  : x * (1 + i * 0.9);
            if (v.index === undefined) out[c] = last;
            else (out[c] = out[c] || [])[v.index] = last;
          });
          return out;
        })
      };
    })
  };
}
// Un panneau à seuils dit l’ordre de grandeur de ses valeurs : borne de l’axe, dernière couleur, ligne la plus haute
function scaleOf(v, sh) {
  if (Array.isArray(sh.extent)) return sh.extent[1] / (sh.stacked ? sh.values.length : 1);
  if (sh.gauge && sh.gauge.max) return sh.gauge.max;
  const marks = (v.paint && !v.paint.share ? v.paint.bands.map(b => b[0]) : []).concat(
    (sh.refs || []).map(r => r.value)
  );
  return Math.max(0, ...marks.filter(x => x !== null));
}
// Définition d’une agrégation le long des dimensions : { type: corps }
function aggOf(aggs, dims, d) {
  let cur = aggs;
  for (const x of dims) {
    const def = cur && cur[x.name];
    if (!def) return null;
    if (x === d) return Object.fromEntries(Object.entries(def).filter(([k]) => k !== 'aggs'));
    cur = def.aggs;
  }
  return null;
}

/* ---------- Le tableau entier ---------- */
const ICON = {
  table: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 3.5h12v9H2zM2 6.5h12M2 9.5h12M6.5 6.5v6"/></svg>',
  chart: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 13.5h11M4.5 11V8M8 11V3.5M11.5 11V6"/></svg>'
};
/*
 * o : { width, data(panneau) → données, tz, side, span: { from, to } la période montrée, tables: Set des panneaux montrés en tableau, open: lien vers le détail }
 * Au-dessous de 560 pixels, les panneaux passent l’un sous l’autre, dans l’ordre de lecture.
 */
// Hauteur que demandent, hors de la grille, des tuiles ou une carte de chaleur : leurs lignes doivent rester lisibles
function tallOf(p, d, w) {
  const q = p.queries.find(x => x.shape && !x.shape.trend);
  const got = (d.queries || [])[p.queries.indexOf(q)] || {};
  const rows = got.ch || got.es;
  if (!q || !Array.isArray(rows) || !(q.shape.tiles || p.chart === 'heat')) return 0;
  if (q.shape.tiles)
    return Math.min(420, Math.ceil(rows.length / Math.min(q.shape.tiles, Math.max(1, Math.floor(w / 96)))) * 52);
  const pic = pictureOf(p, q, rows);
  return pic.type === 'heat' ? Math.min(560, pic.y.length * 15 + 70) : 0;
}
// Un panneau qui échoue ne prive pas des autres : il dit pourquoi, à sa place
function panelBody(p, d, o) {
  try {
    return boardPanel(p, d, o);
  } catch (e) {
    return `<p class="bd-none bd-broken">${escHTML(fr`Panneau impossible à dessiner : ${e.message}`)}</p>`;
  }
}
export function boardGrid(board, o) {
  const narrow = o.width < 560;
  const both = o.side === 'both';
  const unit = o.width / 48;
  // La hauteur d’une ligne de la grille de Kibana
  const ROW = 20;
  return board.groups
    .map(g => {
      const list = g.panels.slice().sort((a, b) => a.grid.y - b.grid.y || a.grid.x - b.grid.x);
      const cards = list.map(p => {
        const d = o.data(p) || {};
        const { x, y, w, h } = p.grid;
        const name = titleOf(p);
        const small = p.chart === 'text' || p.chart === 'metric';
        const px = narrow || both ? o.width - 28 : Math.floor(w * unit) - 36;
        // Hors de la grille, la hauteur suit le nombre de graphiques ; dedans, celle de Kibana fait foi
        const more =
          Math.max(0, p.queries.filter(q => q.shape && !q.shape.trend && !q.shape.reference).length - 1) *
          (small ? 70 : 200);
        // Un titre long passe sur deux lignes dans un panneau étroit (même largeur que dans BOARD_CSS)
        const room = px - 18 - (d.state ? 34 : 0) - (px > 200 && o.actions !== false ? 30 : 0);
        const lines = !narrow && !both && px <= 300 && (name || '').length * 7.6 > room ? 15 : 0;
        const py =
          narrow || both
            ? Math.max((small ? 90 : both ? 230 : 210) + more, tallOf(p, d, both && !narrow ? px / 2 : px))
            : h * ROW - 58 - lines;
        const pos =
          narrow || both ? '' : ` style="grid-column:${x + 1}/span ${Math.min(w, 48 - x)};grid-row:${y + 1}/span ${h}"`;
        const state = d.state
          ? `<span class="bd-state bd-${d.state}" title="${escHTML(d.reason || (d.diffs || []).join(fr` ; `))}">${BOARD_STATES[d.state]}</span>`
          : '';
        const table = (o.tables || new Set()).has(p.key);
        const act = p.queries.some(q => q.shape)
          ? `<button type="button" class="bd-act" data-bd-table="${escHTML(p.key)}" aria-pressed="${table}" aria-label="${escHTML(fr`Voir ${table ? fr`le graphique` : fr`les valeurs`} : ${name}`)}" title="${table ? fr`Voir le graphique` : fr`Voir les valeurs`}">${table ? ICON.chart : ICON.table}</button>`
          : '';
        const title = o.open
          ? `<button type="button" class="bd-title" data-go="${escHTML(p.source || p.key)}" title="${fr`${escHTML(name)} : voir la requête`}">${escHTML(name)}</button>`
          : `<span class="bd-title" title="${escHTML(name)}">${escHTML(name)}</span>`;
        // Dans la grille, un petit panneau n’a pas la place de la raison : elle reste dans l’infobulle de l’état
        const why =
          (narrow || both || h >= 12) && d.state && d.state !== 'identical' && (d.reason || (d.diffs || []).length)
            ? `<p class="bd-why">${escHTML(
                [d.reason]
                  .concat(d.diffs || [])
                  .filter(Boolean)
                  .join(fr` ; `)
              )}</p>`
            : '';
        const cost = narrow || both ? eqAddCosts((d.queries || []).map(q => q.cost)) : null;
        const spent = cost ? `<p class="bd-why">${escHTML(eqCostText(cost))}</p>` : '';
        // Période propre au panneau : Kibana l’affiche aussi à côté du titre
        const own = p.period
          ? `<span class="bd-own" title="${escHTML(fr`Période propre au panneau`)}">${escHTML(`${p.period.from} → ${p.period.to}`)}</span>`
          : '';
        return `<article class="bd-card${!name && h <= 3 ? ' bd-thin' : ''}"${pos}>${name ? `<header><i class="dot v-${p.verdict}" role="img" aria-label="${VERDICTS[p.verdict] || ''}" title="${VERDICTS[p.verdict] || ''}"></i>${title}${own}${state}${o.actions === false ? '' : act}</header>` : ''}<div class="bd-body">${panelBody(p, d, { w: px, h: Math.max(40, py), tz: o.tz || board.tz, side: o.side, table, span: o.span, pile: narrow && both })}</div>${why}${spent}</article>`;
      });
      return `${g.title ? `<h3 class="bd-sec">${escHTML(g.title)}</h3>` : ''}<div class="bd-grid48${narrow || both ? ' bd-flow' : ''}">${cards.join('')}</div>`;
    })
    .join('');
}

/*
 * Infobulle : une seule pour toute la zone, posée sur l’élément data-tip survolé. Écrite sans dépendre du reste du
 * module : le rapport HTML l’embarque telle quelle.
 */
export function boardHover(root) {
  const doc = root.ownerDocument;
  let box = null;
  const hide = () => {
    if (box) box.hidden = true;
  };
  root.addEventListener('pointerleave', hide);
  root.addEventListener('click', hide, true);
  root.addEventListener('scroll', hide, true);
  // Un nouveau tracé retire l’élément visé : son infobulle ne lui survit pas
  new doc.defaultView.MutationObserver(() => {
    if (box && !box.src.isConnected) hide();
  }).observe(root, { childList: true, subtree: true });
  root.addEventListener('pointermove', e => {
    const t = e.target.closest('[data-tip]');
    if (!t) {
      hide();
      return;
    }
    if (!box) {
      box = doc.createElement('div');
      box.className = 'bd-tip';
      doc.body.append(box);
    }
    if (box.src !== t) {
      box.src = t;
      // L’infobulle est hors du panneau : elle reprend ses couleurs
      const own = t.closest('[data-tint]');
      for (let i = 0; i < 9; i++) box.style.setProperty(`--bd${i}`, own ? own.style.getPropertyValue(`--bd${i}`) : '');
      const d = JSON.parse(t.dataset.tip);
      const head = doc.createElement('strong');
      head.textContent = d.t;
      box.replaceChildren(
        head,
        ...d.l.map(l => {
          const row = doc.createElement('div');
          const key = doc.createElement('i');
          if (l[2] >= 0) key.className = `bd-k${l[2]}`;
          const val = doc.createElement('b');
          val.textContent = l[1];
          const name = doc.createElement('span');
          name.textContent = l[0];
          row.append(key, val, name);
          return row;
        })
      );
    }
    box.hidden = false;
    const w = box.offsetWidth;
    const h = box.offsetHeight;
    const W = doc.documentElement.clientWidth;
    box.style.left = `${Math.max(8, e.clientX + 14 + w > W ? e.clientX - w - 14 : e.clientX + 14)}px`;
    box.style.top = `${Math.max(8, e.clientY - h - 12)}px`;
  });
}

/* ---------- Feuille de style ---------- */
/*
 * Couleurs des séries : ordre fixe, éprouvé pour les daltonismes entre voisins sur les fonds clair (#FAFBF7) et sombre
 * (#172229) de la page. Quatre teintes claires passent sous 3:1 : la légende, l’infobulle et la vue « Valeurs » les
 * doublent toujours.
 */
const HUES = [
  ['#257de0', '#338ced'],
  ['#f47230', '#e76624'],
  ['#00b894', '#00a888'],
  ['#f2a600', '#d28e05'],
  ['#ee7fac', '#e24d8b'],
  ['#008a17', '#0aac23'],
  ['#6a4ce2', '#9887ef'],
  ['#ec4647', '#eb6263'],
  ['#a9b3ae', '#5b6a72']
];
const HEAT = [
  ['#e2e6dd', '#1f2b32'],
  ['#cce3fd', '#0e3d7e'],
  ['#9dc8f7', '#1757ac'],
  ['#6aabf1', '#2370cd'],
  ['#338ced', '#338ced'],
  ['#1b64be', '#6aabf1'],
  ['#0e3d7e', '#b6d5f8']
];
const vars = i =>
  HUES.map((h, k) => `--bd${k}:${h[i]}`)
    .concat(HEAT.map((h, k) => `--bq${k}:${h[i]}`))
    .join(';');
const INK = [
  '--panel:#FAFBF7;--ink:#1B2A33;--ink-2:#53636B;--line:#D0D6CC;--line-2:#E2E6DD;--bg:#E6E9E2;--ok:#1E7A68;--warn:#9A6400;--err:#B23B3B;color-scheme:light',
  '--panel:#172229;--ink:#E3E9E6;--ink-2:#9DAAB0;--line:#2A3841;--line-2:#1F2B32;--bg:#10181D;--ok:#4DB39E;--warn:#E3A63B;--err:#E27272;color-scheme:dark'
];
const BOARD_PAGE_CSS = `:root{${INK[0]}}@media (prefers-color-scheme:dark){:root{${INK[1]}}}
.bd-toc{display:flex;flex-wrap:wrap;gap:6px;margin:14px 0 0;padding:0;list-style:none}.bd-toc a{display:block;padding:3px 10px;border:1px solid var(--line);border-radius:999px;background:var(--panel);color:var(--ink);font-size:13px;text-decoration:none}.bd-toc a:hover,.bd-toc a:focus-visible{border-color:var(--ink-2)}@media (max-width:700px){.bd-page>header,.bd-page>main{padding-left:10px;padding-right:10px}.bd-toc{flex-wrap:nowrap;overflow-x:auto;padding-bottom:4px}.bd-toc a{white-space:nowrap}}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.5 system-ui,-apple-system,'Segoe UI',Roboto,Arial,sans-serif}
.bd-page>header,.bd-page>main{max-width:1180px;margin:0 auto;padding:24px 20px 0}.bd-page>main{padding-top:0;padding-bottom:40px}
h1{font-size:25px;line-height:1.2;margin:0 0 6px}h2{font-size:18px;margin:22px 0 10px}header p{margin:0 0 8px;color:var(--ink-2)}
.dot{width:8px;height:8px;border-radius:50%;background:currentColor;flex:none}.v-ready{color:var(--ok)}.v-review{color:var(--warn)}.v-todo,.v-unrecognized{color:var(--err)}
`;
export const BOARD_CSS = `:root{${vars(0)}}@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){${vars(1)}}}:root[data-theme="dark"]{${vars(1)}}
.bd-grid48{display:grid;grid-template-columns:repeat(48,minmax(0,1fr));grid-auto-rows:20px}.bd-grid48.bd-flow{display:flex;flex-direction:column}
.bd-card{container-type:inline-size;position:relative;display:flex;flex-direction:column;min-width:0;margin:4px;padding:9px 13px 10px;border:1px solid var(--line);border-radius:9px;background:var(--panel);overflow:hidden}
.bd-flow .bd-card{margin:0 0 10px}.bd-thin{padding:3px 13px}.bd-thin .bd-text{overflow:visible}.bd-thin .bd-text p{margin:0}
.bd-card>header{display:flex;align-items:center;gap:8px;min-height:24px;margin-bottom:5px;padding:0;max-width:none}
.bd-title{min-width:0;flex:0 1 auto;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;border:0;background:none;padding:0;font:600 13.5px/1.4 inherit;font-family:inherit;color:var(--ink);text-align:left}
button.bd-title{cursor:pointer}button.bd-title:hover{text-decoration:underline;text-underline-offset:3px}
.bd-own{flex:none;font:500 11px/1.5 inherit;font-family:inherit;color:var(--ink-2);white-space:nowrap}
.bd-act{flex:none;display:grid;place-items:center;width:26px;height:24px;margin-left:auto;padding:0;border:0;border-radius:6px;background:none;color:var(--ink-2);cursor:pointer}.bd-act svg{width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:1.4;stroke-linecap:round;stroke-linejoin:round}.bd-act:hover,.bd-act:focus-visible,.bd-act[aria-pressed="true"]{background:var(--line-2);color:var(--ink)}@media (hover:hover){.bd-act[aria-pressed="false"]{opacity:.45}.bd-card:hover .bd-act,.bd-act:focus-visible{opacity:1}}
@container (max-width:300px){.bd-title{white-space:normal;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;line-height:1.25}}
@container (max-width:200px){.bd-act{position:absolute;top:5px;right:5px;background:var(--panel)}.bd-act[aria-pressed="false"]{opacity:0}.bd-card:hover .bd-act,.bd-act:focus-visible,.bd-act[aria-pressed="true"]{opacity:1}}
.bd-body{flex:1;min-height:0;display:flex;flex-direction:column;gap:8px;overflow:hidden}.bd-part{flex:1 1 auto;min-height:0;display:flex;flex-direction:column}
.bd-sides{flex:1 1 auto;display:flex;gap:16px;min-height:0}.bd-side{flex:1 1 0;min-width:0;min-height:0;overflow:hidden;display:flex;flex-direction:column}
.bd-card .bd-h{margin:0 0 3px;font-size:12px;font-weight:600;color:var(--ink-2)}.bd-card h4{margin:0 0 4px;font-size:15px}
.bd-svg{display:block;max-width:100%;height:auto;overflow:visible}
.bd-svg text{font-size:11px;fill:var(--ink-2)}.bd-svg .bd-ax{font-variant-numeric:tabular-nums}.bd-svg .bd-lb,.bd-svg .bd-vl{font-size:12px;fill:var(--ink)}
.bd-grid{stroke:var(--line-2);stroke-width:1;fill:none}
.bd-hit rect:not([class]){fill:transparent}.bd-hit path:not([class]){stroke:var(--ink-2);stroke-width:1;opacity:0}.bd-hit:hover path:not([class]){opacity:.55}.bd-hit:hover path[class]{filter:brightness(1.1)}
.bd-arc{stroke:var(--panel);stroke-width:2}.bd-arc:hover,.bd-cell:hover{filter:brightness(1.1)}
.bd-legend{display:flex;flex-wrap:wrap;gap:2px 12px;margin:0 0 4px;padding:0;list-style:none;font-size:12px;color:var(--ink-2);max-height:18px;overflow:hidden}.bd-legend li{display:flex;align-items:center;gap:5px;white-space:nowrap}
.bd-legend i,.bd-pie li i{width:9px;height:9px;border-radius:2px;flex:none}
.bd-pie{display:flex;align-items:center;gap:18px;min-height:0;margin:auto 0}.bd-pie svg{flex:none}.bd-pie ul{flex:1;min-width:0;margin:0;padding:0;list-style:none;font-size:12.5px;max-height:100%;overflow:auto}.bd-pie li{display:flex;align-items:center;gap:7px;padding:2px 0}.bd-pie li span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.bd-pie li span{min-width:3ch}.bd-pie li b{margin-left:auto;font-weight:600;font-variant-numeric:tabular-nums}
.bd-nums{display:flex;flex-wrap:wrap;gap:10px 28px;align-items:center;align-content:center;height:100%}.bd-nums b{display:block;font-size:var(--n);line-height:1.1;letter-spacing:-.02em}.bd-nums span{font-size:13px;color:var(--ink-2)}.bd-nums .bd-also b{font-size:calc(var(--n)*.66)}
.bd-low>div{display:flex;align-items:baseline;gap:8px;min-width:0}.bd-low span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.bd-low>.bd-also{flex-direction:column-reverse;align-items:flex-start;gap:0}.bd-low>.bd-also b{font-size:14px;line-height:1.25}.bd-low>.bd-also span{font-size:11.5px;line-height:1.25}.bd-low{flex-wrap:nowrap}.bd-flat{gap:10px 16px}.bd-flat>.bd-also{flex-direction:row;align-items:baseline;gap:6px}.bd-kpi{display:flex;align-items:center;gap:18px;height:100%;min-height:0}.bd-kpi .bd-nums{flex:none;max-width:60%}.bd-kpi .bd-svg{flex:1 1 0;min-width:0}
.bd-tiles{display:grid;gap:6px;height:100%;overflow:auto}.bd-tile{position:relative;display:flex;flex-direction:column;min-width:0;padding:8px 11px;border-radius:8px;background:var(--line-2);color:var(--ink);overflow:hidden}.bd-tile>*{position:relative}.bd-tile p{margin:0;font-size:12.5px;font-weight:600;line-height:1.3;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.bd-tile small{font-size:11.5px;line-height:1.3;opacity:.8;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.bd-tile b{margin-top:auto;text-align:right;font-size:var(--n);line-height:1.1;letter-spacing:-.02em;white-space:nowrap}
.bd-tile.bd-low{flex-direction:row;align-items:center;gap:8px;flex-wrap:nowrap}.bd-tile.bd-low p{flex:1;min-width:0}.bd-tile.bd-low small{display:none}.bd-tile.bd-low b{margin:0}.bd-tile svg{position:absolute;left:0;right:0;bottom:0;width:100%;max-width:none}.bd-tile.bd-low .bd-prog{position:absolute;left:0;right:0;bottom:0;margin:0;border-radius:0}
.bd-tile.bd-tight{padding:5px 9px}.bd-tight .bd-prog{position:absolute;left:0;right:0;bottom:0;margin:0;border-radius:0}
.bd-sa{fill:currentColor;opacity:.13}.bd-sl{stroke:currentColor;fill:none;opacity:.4}.bd-prog{display:block;height:6px;margin-top:6px;border-radius:3px;background:color-mix(in srgb,currentColor 16%,transparent);overflow:hidden}.bd-prog i{display:block;height:100%;background:var(--bd0)}
.bd-gauges{display:flex;flex-wrap:wrap;gap:4px;justify-content:center}.bd-track{fill:var(--line-2)}.bd-goal{stroke:var(--ink);stroke-width:2;fill:none}.bd-svg .bd-gn{fill:var(--ink);font-weight:700;letter-spacing:-.02em}
.bd-svg .bd-faint{stroke-width:1.2;opacity:.75}.bd-ref{stroke-width:1.5;fill:none}.bd-svg .bd-rl{font-size:11px;font-weight:600;fill:var(--ink);paint-order:stroke;stroke:var(--panel);stroke-width:3px;stroke-linejoin:round}
.bd-badge{display:inline-block;padding:0 7px;border-radius:999px}.bd-tw td[style]{padding-left:9px}.bd-stack{flex-direction:column}
.bd-zero{stroke:var(--line)}.bd-r1{fill-opacity:.62}.bd-r2{fill-opacity:.38}.bd-box:hover{filter:brightness(1.06)}
.bd-tw{overflow:auto;min-height:0;font-size:12.5px}.bd-tw table{width:100%;border-collapse:collapse}.bd-tw th,.bd-tw td{padding:4px 9px 4px 0;text-align:left;border-top:1px solid var(--line-2);white-space:nowrap;max-width:38ch;overflow:hidden;text-overflow:ellipsis}.bd-tw th{border-top:0;position:sticky;top:0;background:var(--panel);color:var(--ink-2);font-weight:600}.bd-tw .n{text-align:right;font-variant-numeric:tabular-nums}.bd-tw p{margin:6px 0 0;color:var(--ink-2)}
.bd-text{font-size:14px;overflow:auto}.bd-text p{margin:0 0 6px}.bd-none{margin:auto 0;color:var(--ink-2);font-size:13px}.bd-why{margin:6px 0 0;font-size:12.5px;color:var(--ink-2);overflow-wrap:anywhere}
.bd-map{overflow:hidden;border-radius:6px;background:color-mix(in srgb,var(--line-2) 35%,var(--panel))}.bd-land{fill:var(--line);stroke:var(--panel);stroke-width:.6}.bd-dot{opacity:.78;stroke:var(--panel);stroke-width:1}.bd-dot:hover,.bd-warm:hover{opacity:1}.bd-warm{fill:var(--bq5);opacity:.3}.bd-map path[data-tip]:hover{filter:brightness(1.1)}
.bd-text ul{margin:0;padding-left:18px}
.bd-sec{margin:18px 4px 6px;font-size:15px}
.bd-state{flex:none;padding:0 7px;border:1px solid currentColor;border-radius:999px;font-size:11.5px;font-weight:600;line-height:17px;color:var(--ink-2)}.bd-identical{color:color-mix(in srgb,var(--ok) 78%,var(--ink))}.bd-different,.bd-error{color:var(--err)}.bd-inconclusive{color:color-mix(in srgb,var(--warn) 72%,var(--ink))}
@container (max-width:340px){.bd-identical{font-size:0;padding:0 5px}.bd-identical::before{content:'✓';font-size:11.5px}}
@container (max-width:290px){.bd-pie{gap:12px}.bd-pie li b{display:none}}
.bd-tip{position:fixed;z-index:60;pointer-events:none;max-width:320px;padding:8px 11px;border:1px solid var(--line);border-radius:8px;background:var(--panel);color:var(--ink);font-size:12.5px;box-shadow:0 6px 20px rgb(0 0 0/.16)}.bd-tip[hidden]{display:none}.bd-tip strong{display:block;margin-bottom:3px;font-weight:600}.bd-tip div{display:flex;align-items:center;gap:7px}.bd-tip i{width:12px;height:3px;border-radius:2px;flex:none}.bd-tip span{color:var(--ink-2);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
${HUES.map((_, i) => `.bd-s${i}{fill:var(--bd${i})}.bd-flow${i}{stroke:var(--bd${i});fill:none;opacity:.6}.bd-l${i}{stroke:var(--bd${i});stroke-width:2;fill:none;stroke-linejoin:round;stroke-linecap:round}.bd-a${i}{fill:var(--bd${i});opacity:.16}.bd-t${i}{fill:var(--bd${i});fill-opacity:.34}.bd-k${i}{background:var(--bd${i})}`).join('')}${HEAT.map((_, i) => `.bd-q${i}{fill:var(--bq${i})}`).join('')}
`;

/* ---------- Rapport HTML autonome ---------- */
/*
 * rep : { generated_at, passerelle, engines, window, boards: [{ …kibanaBoard, results: { clé: données } }] }
 * Le fichier produit n’appelle aucune ressource externe.
 */
export function boardReportHTML(rep) {
  const s = rep.summary;
  const long = t => dateText(Date.parse(t), { dateStyle: 'long', timeStyle: 'short' }, 'UTC');
  const both = rep.boards.some(b =>
    Object.values(b.results).some(r => (r.queries || []).some(q => q.es || q.es_error))
  );
  const many = {
    identical: fr`identiques`,
    different: fr`écarts`,
    error: fr`erreurs`,
    inconclusive: fr`non concluants`,
    not_compared: fr`non comparés`
  };
  const line = Object.keys(BOARD_STATES)
    .filter(k => s.byState[k])
    .map(k => `<span class="bd-state bd-${k}">${s.byState[k]} ${(s.byState[k] > 1 ? many : BOARD_STATES)[k]}</span>`)
    .join(' ');
  const title = escHTML(rep.boards.map(b => b.title).join(', '));
  const engines = escHTML(
    Object.entries(rep.engines)
      .map(([k, v]) => `${k} ${v}`)
      .join(' · ')
  );
  // Les noms des tableaux partagent souvent un préfixe : le sommaire s’en passe
  const names = rep.boards.map(b => b.title);
  const lead = names.length > 1 ? names.reduce((p, n) => p.slice(0, [...p].findIndex((c, i) => c !== n[i]) >>> 0)) : '';
  const skip = /^.*[·:|›\]–-]\s*/.exec(lead);
  const toc =
    names.length > 1
      ? `<ul class="bd-toc">${names.map((n, i) => `<li><a href="#t${i + 1}">${escHTML(skip ? n.slice(skip[0].length) : n)}</a></li>`).join('')}</ul>`
      : '';
  const span = { from: Date.parse(rep.window.from), to: Date.parse(rep.window.to) };
  const gridOf = (b, width) =>
    boardGrid(b, { width, span, side: both ? 'both' : 'ch', data: p => b.results[p.key], actions: false });
  const about = fr`${engines}<br>Du ${escHTML(long(rep.window.from))} au ${escHTML(long(rep.window.to))} (UTC). Passerelle ${escHTML(rep.passerelle)}, rapport du ${escHTML(long(rep.generated_at))}.`;
  return `<!DOCTYPE html>
<html lang="${lang()}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${fr`${title} : ${both ? fr`avant et après` : fr`après migration`}`}</title>
<style>${BOARD_PAGE_CSS}${BOARD_CSS}</style></head><body class="bd-page">
<header><h1>${both ? fr`Elasticsearch et ClickHouse, panneau par panneau` : fr`Tableaux de bord sur ClickHouse`}</h1>
<p>${about}</p>
<p>${line}</p>${rep.notes.map(n => `<p class="bd-why">${escHTML(n)}</p>`).join('')}${toc}</header>
<main id="bd">${rep.boards
    .map(
      (b, i) =>
        `<section id="t${i + 1}"><h2>${escHTML(b.title)}</h2>${b.tz && b.tz !== 'UTC' ? `<p class="bd-why">${fr`Heures des graphiques : ${escHTML(b.tz)}, le fuseau du tableau de bord.`}</p>` : ''}<div class="bd-fit">${gridOf(b, 1180)}</div><template>${gridOf(b, 370)}</template></section>`
    )
    .join(
      ''
    )}${rep.items ? `<section class="bd-more">${speedHTML(rep.items)}${sortKeysHTML(rep.sort_keys)}</section>` : ''}</main>
<script>if(innerWidth<700)for(const t of document.querySelectorAll('.bd-fit+template'))t.previousElementSibling.replaceChildren(t.content);(${boardHover})(document.getElementById('bd'))</script></body></html>
`;
}
