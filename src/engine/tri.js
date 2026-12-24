/*
 * Passerelle — moteur : la clé de tri d’une table, d’après toutes les requêtes qui la lisent.
 *
 * ClickHouse range une table dans l’ordre de sa clé (ORDER BY) et n’en lit que les blocs utiles. Une clé qui sert une
 * requête en dessert une autre : (service, date) lit peu quand on choisit un service, et toute la période pour les 100
 * derniers documents ; la date seule fait l’inverse. Le choix se fait donc sur l’ensemble, et avant de charger les données :
 * changer une clé oblige à recopier la table.
 *
 *   sortUsage(q, cfg, table)       ce qu’une requête demande à la table : égalités, période, derniers documents
 *   sortKeyAdvice(usages, facts)   par table : chaque clé candidate, avec les lignes que l’ensemble lirait
 *
 * Les lignes lues sont estimées, pas mesurées : une colonne de tête filtrée garde sa part des lignes ; une colonne de tête
 * que la requête ne filtre pas coûte un bloc par valeur ; les derniers documents se lisent dans l’ordre si tout ce qui
 * précède la date est fixé. tests/clickhouse/tri.mjs confronte ce calcul à ce que ClickHouse lit vraiment.
 */
import { isObj, tableConfig } from './base.js';
import { columnOf } from './dsl.js';
import { esqlParse } from './esql-parse.js';
import { eqCount, eqHtml, eqMd } from './texte.js';
import { fr } from '../i18n/index.js';

const GRANULE = 8192;
// Clauses qui fixent une colonne à quelques valeurs
const EQUALS = new Set(['term', 'terms', 'match_phrase', 'match']);
const list = v => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);

/*
 * Conditions que tout document rendu remplit : { eq: { colonne: nombre de valeurs }, range, other }.
 *   range   la colonne de date est bornée ; other : d’autres conditions, que la clé n’aide pas
 */
class Conditions {
  constructor(cfg, table) {
    this.cfg = tableConfig(cfg, table);
    this.table = table;
    this.time = this.cfg.clickhouse.time_field;
    this.eq = {};
    this.range = false;
    this.other = 0;
  }
  equals(field, n) {
    const c = columnOf(this.cfg, this.table, field);
    if (c.column === this.time) this.range = true;
    else if (c.attr || /^_/.test(c.column) || (c.type && (c.type.array || c.type.kind === 'float'))) this.other++;
    else this.eq[c.column] = Math.min(this.eq[c.column] ?? Infinity, n);
  }
  bound(field) {
    if (columnOf(this.cfg, this.table, field).column === this.time) this.range = true;
    else this.other++;
  }
  clause(q) {
    if (Array.isArray(q)) return q.forEach(x => this.clause(x));
    if (!isObj(q)) return undefined;
    const [type, b] = Object.entries(q)[0] || [];
    if (type === 'bool' && isObj(b)) {
      this.clause(list(b.filter));
      this.clause(list(b.must));
      const should = list(b.should);
      const needed = should.length && (b.minimum_should_match || (!list(b.filter).length && !list(b.must).length));
      // « service est l’un de » : Kibana l’écrit en should, une clause par valeur
      const same = needed ? this.oneField(should) : null;
      if (same) this.equals(same.field, same.n);
      else if (needed && should.length === 1) this.clause(should[0]);
      else if (needed) this.other++;
      if (list(b.must_not).length) this.other++;
      return undefined;
    }
    if (type === 'constant_score' && isObj(b)) return this.clause(b.filter);
    if (type === 'match_all' || type === undefined) return undefined;
    if (type === 'range' && isObj(b)) return this.bound(Object.keys(b)[0]);
    const eq = this.oneField([q]);
    if (eq) return this.equals(eq.field, eq.n);
    this.other++;
    return undefined;
  }
  // Des clauses d’égalité sur un seul champ : { field, n }, ou null
  oneField(clauses) {
    let field = null;
    let n = 0;
    for (const q of clauses) {
      const [type, b] = Object.entries(isObj(q) ? q : {})[0] || [];
      if (
        type === 'bool' &&
        isObj(b) &&
        Object.keys(b).every(k => /^(?:should|filter|minimum_should_match)$/.test(k))
      ) {
        const inner = this.oneField([...list(b.should), ...list(b.filter)]);
        if (!inner || (field && inner.field !== field)) return null;
        field = inner.field;
        n += inner.n;
        continue;
      }
      if (!EQUALS.has(type) || !isObj(b)) return null;
      const f = Object.keys(b).find(k => k !== 'boost' && k !== '_name');
      if (!f || (field && f !== field) || this.isText(f)) return null;
      field = f;
      n += type === 'terms' ? list(b[f]).length : 1;
    }
    return field ? { field, n: Math.max(1, n) } : null;
  }
  isText(f) {
    const { column } = columnOf(this.cfg, this.table, f);
    return !/\.keyword$/.test(f) && (this.cfg.clickhouse.text_fields || []).some(t => t === f || t === column);
  }
  // Condition ES|QL
  where(n) {
    if (n.t === 'bin' && n.op === 'and') {
      this.where(n.a);
      this.where(n.b);
    } else if (n.t === 'bin' && n.op === '==' && n.a.t === 'field') this.equals(n.a.v, 1);
    else if (n.t === 'in' && !n.neg && n.a.t === 'field') this.equals(n.a.v, n.list.length);
    else if (n.t === 'match' && n.a.t === 'field' && !this.isText(n.a.v)) this.equals(n.a.v, 1);
    else if (n.t === 'bin' && /^[<>]=?$/.test(n.op) && n.a.t === 'field') this.bound(n.a.v);
    else this.other++;
  }
}
/*
 * q : { dsl } ou { esql, filter }. Rend { table, eq, range, other, recent, limit } : recent, les documents les plus récents
 * (ou les plus anciens), sans agrégation ; null si la requête ne se lit pas.
 */
export function sortUsage(q, cfg, table) {
  const c = new Conditions(cfg, table);
  const out = more => ({
    table,
    time: c.time,
    eq: c.eq,
    range: c.range,
    other: c.other,
    recent: false,
    limit: 0,
    ...more
  });
  const isTime = f => columnOf(c.cfg, table, f).column === c.time;
  if (q.esql !== undefined) {
    let tree;
    try {
      tree = esqlParse(q.esql);
    } catch {
      return null;
    }
    if (q.filter) c.clause(q.filter);
    const steps = tree.commands.slice(1);
    let first = true;
    let sorted = null;
    for (const s of steps) {
      // Une condition posée après un calcul ou un regroupement ne porte plus sur la table
      if (s.cmd === 'where' && first && s.e) c.where(s.e);
      else if (s.cmd === 'sort' && sorted === null && first)
        sorted = !!s.items && s.items[0].e.t === 'field' && isTime(s.items[0].e.v);
      else if (s.cmd === 'limit') return out(sorted ? { recent: true, limit: Number(s.n) || 1000 } : {});
      else if (!/^(?:where|sort|keep|drop|rename|eval)$/.test(s.cmd)) {
        first = false;
        sorted = false;
      }
    }
    return out(sorted ? { recent: true, limit: 1000 } : {});
  }
  const dsl = q.dsl;
  if (!isObj(dsl)) return null;
  c.clause(dsl.query);
  if (dsl.post_filter) c.other++;
  const size = dsl.size === undefined ? 10 : Number(dsl.size);
  const aggs = dsl.aggs || dsl.aggregations;
  const sort = list(dsl.sort)[0];
  const by = typeof sort === 'string' ? sort : isObj(sort) ? Object.keys(sort)[0] : null;
  const recent = size > 0 && !aggs && !!by && isTime(by);
  return out(recent ? { recent, limit: size + (Number(dsl.from) || 0) } : {});
}

// Valeurs distinctes supposées, quand ClickHouse n’a pas été interrogé
function guessed(cfg, table, column) {
  const t = String((tableConfig(cfg, table).clickhouse.columns || {})[column] || '');
  if (/Bool/.test(t)) return 2;
  if (/LowCardinality|Enum/.test(t)) return 20;
  return 1000;
}
/*
 * Lignes que lirait une requête avec cette clé (colonnes placées avant la date). f : { rows : lignes de la période, total :
 * lignes de la table, distinct(colonne) }.
 */
export function sortKeyRows(u, key, f) {
  const base = u.range ? f.rows : f.total;
  let share = 1;
  let ranges = 1;
  let fixed = true;
  const left = new Set(Object.keys(u.eq));
  for (const k of key) {
    const d = Math.max(1, f.distinct(k));
    if (u.eq[k]) {
      share *= Math.min(1, u.eq[k] / d);
      ranges *= Math.min(u.eq[k], d);
      if (u.eq[k] > 1) fixed = false;
      left.delete(k);
    } else {
      ranges *= d;
      fixed = false;
    }
  }
  if (u.recent && fixed) {
    // Lecture dans l’ordre : elle s’arrête dès que la limite est atteinte, d’autant plus tard que les filtres écartent
    let keep = u.other ? 0.1 : 1;
    for (const c of left) keep *= Math.min(1, u.eq[c] / Math.max(1, f.distinct(c)));
    return Math.min(base * share, u.limit / keep + GRANULE);
  }
  return Math.min(f.total, base * share + ranges * GRANULE);
}
// Colonnes dont le nombre de valeurs décide de la clé, par table : { table: { time, columns } }, huit colonnes au plus
export function sortKeyColumns(usages) {
  const out = {};
  for (const u of usages) {
    if (!u) continue;
    const t = (out[u.table] = out[u.table] || { time: u.time, uses: new Map() });
    for (const c of Object.keys(u.eq)) t.uses.set(c, (t.uses.get(c) || 0) + 1);
  }
  return Object.fromEntries(
    Object.entries(out).map(([table, t]) => [table, { time: t.time, columns: mostUsed(t.uses) }])
  );
}
const mostUsed = uses => [...uses.keys()].sort((a, b) => uses.get(b) - uses.get(a) || a.localeCompare(b)).slice(0, 8);
/*
 * usages : ce que rend sortUsage, pour toutes les requêtes. facts : { [table]: { total, rows, distinct: { colonne: n },
 * sorting_key } }, ce que ClickHouse en dit, ou rien. Rend, par table lue par deux requêtes au moins :
 *   { table, time, requests, recent, columns: [{ name, uses, distinct }], measured, keys: [{ columns, rows }], current }
 * keys : les meilleures d’abord, trois au plus ; rows : lignes lues par l’ensemble des requêtes. current : la clé en place.
 */
export function sortKeyAdvice(usages, cfg, facts) {
  const byTable = new Map();
  for (const u of usages) if (u) byTable.set(u.table, (byTable.get(u.table) || []).concat(u));
  const out = [];
  for (const [table, list_] of byTable) {
    if (list_.length < 2) continue;
    const known = (facts || {})[table] || {};
    const uses = new Map();
    for (const u of list_) for (const c of Object.keys(u.eq)) uses.set(c, (uses.get(c) || 0) + 1);
    const distinct = c => (known.distinct || {})[c] || guessed(cfg, table, c);
    // Sans mesure, l’ordre des clés ne dépend que des proportions : cent millions de lignes, dont un quart dans la période
    // Une table Distributed ne dit pas combien elle a de lignes
    const total = known.total || (known.rows || 0) * 4 || 1e8;
    const f = { total, rows: known.rows || total / 4, distinct };
    const cols = mostUsed(uses);
    const candidates = [[], ...cols.map(c => [c])];
    for (const a of cols.slice(0, 5)) for (const b of cols.slice(0, 5)) if (a !== b) candidates.push([a, b]);
    const cost = key => Math.round(list_.reduce((n, u) => n + sortKeyRows(u, key, f), 0));
    const keys = candidates.map(columns => ({ columns, rows: cost(columns) })).sort((a, b) => a.rows - b.rows);
    // À 10 % près, la clé la plus courte : elle se compresse et se comprend mieux
    const best = keys.filter(k => k.rows <= keys[0].rows * 1.1).sort((a, b) => a.columns.length - b.columns.length)[0];
    const others = keys.filter(k => k !== best && k.columns.length <= 1).slice(0, 2);
    const now = currentKey(known.sorting_key, list_[0].time);
    out.push({
      table,
      time: list_[0].time,
      requests: list_.length,
      recent: list_.filter(u => u.recent).length,
      columns: cols.map(name => ({ name, uses: uses.get(name), distinct: distinct(name) })),
      measured: !!known.distinct,
      keys: [best, ...others],
      ...(now && { current: { columns: now, rows: cost(now) } })
    });
  }
  return out;
}
// Colonnes placées avant la date dans la clé en place ; null si la date n’y est pas, ou si une expression la précède
function currentKey(text, time) {
  if (!text) return null;
  const parts = String(text)
    .split(',')
    .map(x => x.trim().replace(/`/g, ''));
  const at = parts.indexOf(time);
  const before = at < 0 ? null : parts.slice(0, at);
  return before && before.every(c => /^[\w.@-]+$/.test(c)) ? before : null;
}

const ident = c => (/^[A-Za-z_]\w*$/.test(c) ? c : `\`${c}\``);
export const sortKeySQL = (columns, time) => {
  const all = [...columns, time].map(ident);
  return `ORDER BY ${all.length > 1 ? `(${all.join(', ')})` : all[0]}`;
};
/*
 * Ce que dit le conseil, en phrases. code(texte) : la mise en forme d’un extrait. Sans mesure, les lignes lues ne sont que des
 * proportions : elles s’écrivent en « fois plus », jamais en nombre.
 */
export function sortKeyLines(a, code) {
  const [best, ...others] = a.keys;
  const key = k => code(sortKeySQL(k.columns, a.time));
  const more = k => {
    const x = k.rows / Math.max(1, best.rows);
    return x < 1.1
      ? fr`autant de lignes lues`
      : fr`environ ${eqCount(x < 10 ? Math.round(x * 10) / 10 : Math.round(x))} fois plus de lignes lues`;
  };
  const amount = k => (a.measured ? fr`environ ${eqCount(k.rows)} lignes lues en tout` : more(k));
  const out = [];
  // En changer coûte une copie de la table : le conseil ne le propose que si l’ensemble lit au moins deux fois moins
  const same = a.current && a.current.rows <= best.rows * 2;
  if (same) out.push(fr`La clé en place, ${key(a.current)}, convient à ces ${a.requests} requêtes.`);
  else {
    const said = a.measured ? ` : ${amount(best)}` : '';
    out.push(fr`Clé conseillée pour ces ${a.requests} requêtes : ${key(best)}${said}.`);
    if (a.current)
      out.push(
        fr`Avec la clé en place, ${key(a.current)} : ${amount(a.current)}. En changer oblige à recopier la table.`
      );
    for (const k of others)
      if (!a.current || k.columns.join() !== a.current.columns.join()) out.push(fr`Avec ${key(k)} : ${amount(k)}.`);
  }
  const shown = same ? a.current : best;
  if (shown.columns.length && a.recent)
    out.push(
      a.recent > 1
        ? fr`${a.recent} de ces requêtes demandent les derniers documents : sans filtre sur ${code(shown.columns[0])}, elles lisent toute la période.`
        : fr`Une de ces requêtes demande les derniers documents : sans filtre sur ${code(shown.columns[0])}, elle lit toute la période.`
    );
  if (a.columns.length) {
    const cols = a.columns.slice(0, 5).map(c => {
      const uses = fr`${c.uses} requête${c.uses > 1 ? 's' : ''}`;
      return `${code(c.name)} (${uses}, ${a.measured ? fr`${eqCount(c.distinct)} valeurs` : fr`${eqCount(c.distinct)} valeurs supposées`})`;
    });
    out.push(fr`Colonnes filtrées par valeur : ${cols.join(', ')}.`);
  }
  return out;
}
const note = measured =>
  measured
    ? fr`Estimation d’après le nombre de valeurs de chaque colonne sur la période ; chaque requête compte une fois, quelle que soit sa fréquence.`
    : fr`Estimation sans vos données : le nombre de valeurs de chaque colonne est supposé d’après son type. passerelle verify le mesure sur ClickHouse.`;
export function sortKeysMarkdown(advice) {
  if (!(advice || []).length) return [];
  const L = [fr`## Clé de tri`, ''];
  for (const a of advice) {
    L.push(`### ${eqMd(a.table)}`, '');
    for (const l of sortKeyLines(a, x => `\`${eqMd(x)}\``)) L.push(`- ${l}`);
    L.push('');
  }
  L.push(note(advice.every(a => a.measured)), '');
  return L;
}
export function sortKeysHTML(advice) {
  if (!(advice || []).length) return '';
  const body = advice
    .map(
      a =>
        `<h3>${eqHtml(a.table)}</h3><ul>${sortKeyLines(a, x => `<code>${eqHtml(x)}</code>`)
          .map(l => `<li>${l}</li>`)
          .join('')}</ul>`
    )
    .join('');
  return `<h2>${fr`Clé de tri`}</h2>${body}<p class="muted">${note(advice.every(a => a.measured))}</p>`;
}
