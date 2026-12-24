/* Passerelle — moteur : ce que Kibana calcule lui-même, entre la réponse d’Elasticsearch et le panneau */
import { fr } from '../i18n/index.js';

/*
 * Un panneau Lens n’affiche pas la réponse d’Elasticsearch telle quelle : Kibana calcule formules, écarts, cumuls, moyennes
 * mobiles et taux par unité de temps sur le tableau reçu, écarte les tranches partielles et ajoute le groupe « Autre ».
 * Ces calculs sont décrits une fois (« vue ») et écrits deux fois : en SQL, pour la traduction, et sur des lignes, pour
 * rejouer ce que Kibana affiche à partir d’une vraie réponse d’Elasticsearch.
 *
 *   vue = {
 *     other: { regroupement: { label } },          groupe « Autre » d’un top N
 *     auto:  { regroupement: true },               pas automatique d’un histogramme de dates
 *     steps: { regroupement: { field, maxBars } }, pas automatique d’un histogramme de nombres
 *     table: { by, date, partial, cols }           colonnes calculées, dans l’ordre
 *   }
 *   colonne = { id, op, … } :
 *     path        path, empty     valeur rendue par Elasticsearch ; empty : zéro s’affiche comme absent (emptyAsNull)
 *     const       value
 *     math        ast             { fn, args }, { ref } ou un nombre
 *     differences, cumulative_sum, moving_average (window), counter_rate, overall (fn)     of
 *     scale       of, unit, last  par unité de temps ; last : secondes lues (plage de temps réduite)
 *     now, interval, range        millisecondes
 */
export const UNIT_SECONDS = { s: 1, m: 60, h: 3600, d: 86400 };
const FN = {
  add: a => a.reduce((x, y) => x + y),
  subtract: ([x, y]) => x - y,
  multiply: ([x, y]) => x * y,
  divide: ([x, y]) => (y === 0 ? null : x / y),
  abs: ([x]) => Math.abs(x),
  cbrt: ([x]) => Math.cbrt(x),
  ceil: ([x]) => Math.ceil(x),
  floor: ([x]) => Math.floor(x),
  fix: ([x]) => Math.trunc(x),
  exp: ([x]) => Math.exp(x),
  sqrt: ([x]) => (x < 0 ? null : Math.sqrt(x)),
  square: ([x]) => x * x,
  cube: ([x]) => x * x * x,
  pow: ([x, y]) => x ** y,
  mod: ([x, y]) => (y === 0 ? null : x % y),
  log: ([x, y]) => (x < 0 ? null : y === undefined ? Math.log(x) : Math.log(x) / Math.log(y)),
  log10: ([x]) => (x < 0 ? null : Math.log10(x)),
  round: ([x, d = 0]) => Math.round(x * 10 ** d) / 10 ** d,
  clamp: ([x, lo, hi]) => (lo > hi ? null : Math.min(Math.max(x, lo), hi)),
  pick_max: a => Math.max(...a),
  pick_min: a => Math.min(...a),
  max: a => Math.max(...a),
  min: a => Math.min(...a),
  lt: ([x, y]) => x < y,
  lte: ([x, y]) => x <= y,
  gt: ([x, y]) => x > y,
  gte: ([x, y]) => x >= y,
  eq: ([x, y]) => x === y
};
export const knownMath = name => name in FN || name === 'defaults' || name === 'ifelse';

/* ---------- Sur des lignes ---------- */
function mathValue(n, row) {
  if (typeof n === 'number') return n;
  if (n.ref !== undefined) {
    const v = row[n.ref] ?? null;
    // Kibana compte une date en millisecondes, et un booléen comme 0 ou 1
    if (typeof v === 'boolean') return Number(v);
    if (typeof v !== 'string') return v;
    const t = Number(new Date(v));
    return Number.isNaN(t) ? Number(v) : t;
  }
  const a = n.args.map(x => mathValue(x, row));
  if (n.fn === 'defaults') return a[0] ?? a[1];
  if (n.fn === 'ifelse') return typeof a[0] !== 'boolean' || a[1] === null || a[2] === null ? null : a[0] ? a[1] : a[2];
  // Une valeur absente rend toute la formule absente
  if (a.some(x => typeof x !== 'number' || Number.isNaN(x))) return null;
  const v = FN[n.fn](a);
  return typeof v === 'number' && Number.isNaN(v) ? null : v;
}
/*
 * rows : lignes { regroupement: clé, …, read(path) } dans l’ordre de Kibana. Rend les mêmes, plus une valeur par colonne.
 *   env = { from, to, step, steps } : bornes en millisecondes, largeur d’une tranche à partir de sa clé, et nombre de tranches
 *   de l’histogramme sous les groupes donnés
 */
export function tableRows(rows, table, env) {
  let list = rows.map(r => Object.assign({}, r));
  const keyOf = r => JSON.stringify(table.by.map(d => r[d] ?? null));
  if (table.partial && table.date) {
    // Un histogramme d’une seule tranche la garde, même entamée
    const outer = table.path.slice(0, table.path.indexOf(table.date));
    list = list.filter(
      r =>
        env.steps(outer.map(d => r[d] ?? null)) <= 1 ||
        (r[table.date] >= env.from && r[table.date] + env.step(r[table.date]) <= env.to)
    );
  }
  for (const c of table.cols) {
    const past = new Map();
    const whole = new Map();
    const group = r => ((c.op === 'overall' || c.op === 'cumulative_sum') && !table.date ? '' : keyOf(r));
    if (c.op === 'overall')
      for (const r of list) {
        const v = r[c.of];
        if (v === null || v === undefined) continue;
        const g = whole.get(group(r)) || { sum: 0, n: 0, min: Infinity, max: -Infinity };
        whole.set(group(r), { sum: g.sum + v, n: g.n + 1, min: Math.min(g.min, v), max: Math.max(g.max, v) });
      }
    for (const r of list) {
      const x = c.of === undefined ? null : (r[c.of] ?? null);
      const g = group(r);
      const prev = past.has(g) ? past.get(g) : null;
      let v = null;
      switch (c.op) {
        case 'path':
          v = r.read(c.path);
          v = v === undefined || (c.empty && v === 0) ? null : v;
          break;
        case 'const':
          v = c.value;
          break;
        case 'now':
          v = env.now;
          break;
        case 'range':
          v = env.to - env.from;
          break;
        case 'interval':
          v = env.step(table.date ? r[table.date] : env.from);
          break;
        case 'math':
          v = mathValue(c.ast, r);
          break;
        case 'differences':
          v = x !== null && prev !== null ? x - prev : null;
          past.set(g, x);
          break;
        case 'counter_rate':
          v = x !== null && prev !== null ? (x >= prev ? x - prev : x) : null;
          past.set(g, x);
          break;
        case 'cumulative_sum':
          v = (prev || 0) + (x || 0);
          past.set(g, v);
          break;
        case 'moving_average': {
          const last = prev || [];
          v = x !== null && last.length ? last.reduce((p, q) => p + q, 0) / last.length : null;
          if (x !== null) past.set(g, [...last, x].slice(-c.window));
          break;
        }
        case 'overall': {
          const w = whole.get(g);
          v = w ? (c.fn === 'average' ? w.sum / w.n : w[c.fn]) : null;
          break;
        }
        case 'scale': {
          let a = env.from;
          let b = env.to;
          if (table.date) {
            a = Math.max(a, r[table.date]);
            b = Math.min(b, r[table.date] + env.step(r[table.date]));
          } else if (c.last) a = Math.max(a, b - c.last * 1000);
          v = x === null || b === a ? null : x / ((b - a) / 1000 / UNIT_SECONDS[c.unit]);
          break;
        }
      }
      r[c.id] = v;
    }
  }
  return list;
}

/* ---------- En SQL ---------- */
const P = { cmp: 4, add: 5, mul: 6, atom: 9 };
const E = (sql, p, nul, win) => ({ sql, p: p || P.atom, nul: !!nul, win: !!win });
const wrap = (e, p) => (e.p < p ? `(${e.sql})` : e.sql);
const ms = x => `toUnixTimestamp64Milli(toDateTime64(${x}, 3))`;
// Une date entre dans un calcul en millisecondes, comme dans la réponse d’Elasticsearch
const number = e =>
  e.date ? E(ms(e.sql), P.atom, e.nul, e.win) : e.decimal ? E(`toFloat64(${e.sql})`, P.atom, e.nul, e.win) : e;
// Fonctions qui citent deux fois leurs arguments : NULL se teste à part
const TWICE = new Set(['sqrt', 'log', 'log10', 'max', 'min', 'pick_max', 'pick_min', 'ifelse', 'defaults']);
function mathSQL(n, cols) {
  if (typeof n === 'number') return E(String(n), n < 0 ? P.add : P.atom);
  if (n.ref !== undefined) return number(cols.get(n.ref));
  const a = n.args.map(x => mathSQL(x, cols));
  const nul = a.some(x => x.nul);
  const win = a.some(x => x.win);
  const some = list => list.filter(x => x.nul).map(x => `isNull(${x.sql})`);
  const call = (f, more) =>
    E(
      `${f}(${a
        .map(x => x.sql)
        .concat(more || [])
        .join(', ')})`,
      P.atom,
      nul,
      win
    );
  const bin = (o, p) =>
    E(a.map((x, i) => wrap(x, p + (i && o !== '+' && o !== '*' ? 1 : 0))).join(` ${o} `), p, nul, win);
  switch (n.fn) {
    case 'add':
      return a.length === 1 ? a[0] : bin('+', P.add);
    case 'subtract':
      return bin('-', P.add);
    case 'multiply':
      return bin('*', P.mul);
    case 'divide': {
      const zero = !(typeof n.args[1] === 'number' && n.args[1] !== 0);
      return E(
        `${wrap(a[0], P.mul)} / ${zero ? `nullIf(${a[1].sql}, 0)` : wrap(a[1], P.atom)}`,
        P.mul,
        nul || zero,
        win
      );
    }
    case 'mod':
      return E(`${wrap(a[0], P.mul)} % nullIf(${a[1].sql}, 0)`, P.mul, true, win);
    case 'abs':
    case 'cbrt':
    case 'exp':
    case 'pow':
      return call(n.fn);
    case 'ceil':
    case 'floor':
      return call(n.fn);
    case 'fix':
      return call('trunc');
    case 'square':
      return E(`pow(${a[0].sql}, 2)`, P.atom, nul, win);
    case 'cube':
      return E(`pow(${a[0].sql}, 3)`, P.atom, nul, win);
    case 'sqrt':
      return E(`if(${wrap(a[0], P.add)} < 0, NULL, sqrt(${a[0].sql}))`, P.atom, true, win);
    case 'log10':
      return E(`if(${wrap(a[0], P.add)} < 0, NULL, log10(${a[0].sql}))`, P.atom, true, win);
    case 'log':
      return E(
        `if(${wrap(a[0], P.add)} < 0, NULL, log(${a[0].sql})${a[1] ? ` / log(${a[1].sql})` : ''})`,
        P.atom,
        true,
        win
      );
    case 'round': {
      // Kibana arrondit la demie vers le haut, ClickHouse au pair le plus proche
      const k = typeof n.args[1] === 'number' ? 10 ** n.args[1] : 1;
      return k === 1
        ? E(`floor(${wrap(a[0], P.add)} + 0.5)`, P.atom, nul, win)
        : E(`floor(${wrap(a[0], P.mul)} * ${k} + 0.5) / ${k}`, P.mul, nul, win);
    }
    case 'clamp':
      return E(`least(greatest(${a[0].sql}, ${a[1].sql}), ${a[2].sql})`, P.atom, nul, win);
    case 'pick_max':
    case 'max':
    case 'pick_min':
    case 'min': {
      // greatest et least laissent de côté une valeur NULL ; Kibana rend toute la formule absente
      const f = `${/max/.test(n.fn) ? 'greatest' : 'least'}(${a.map(x => x.sql).join(', ')})`;
      return E(nul ? `if(${some(a).join(' OR ')}, NULL, ${f})` : f, P.atom, nul, win);
    }
    case 'lt':
    case 'lte':
    case 'gt':
    case 'gte':
    case 'eq':
      return E(
        `${wrap(a[0], P.add)} ${{ lt: '<', lte: '<=', gt: '>', gte: '>=', eq: '=' }[n.fn]} ${wrap(a[1], P.add)}`,
        P.cmp,
        nul,
        win
      );
    case 'defaults':
      return a[0].nul ? E(`ifNull(${a[0].sql}, ${a[1].sql})`, P.atom, a[1].nul, win) : a[0];
    case 'ifelse': {
      const absent = some(a);
      return absent.length
        ? E(`multiIf(${absent.join(' OR ')}, NULL, ${a[0].sql}, ${a[1].sql}, ${a[2].sql})`, P.atom, true, win)
        : E(`if(${a[0].sql}, ${a[1].sql}, ${a[2].sql})`, P.atom, false, win);
    }
  }
  throw new Error(fr`fonction de formule « ${n.fn} » sans traduction automatique`);
}
/*
 * Colonnes calculées d’une vue, en couches de SELECT : une fonction de fenêtre ne peut pas en lire une autre dans le même.
 *   env = {
 *     read(path)   { sql, nul } d’une valeur du SELECT de départ
 *     date         clé de la tranche ; by : clés des autres regroupements ; order : ordre des lignes, sans tranche de temps
 *     from, to     bornes de la période ; step : intervalle SQL d’une tranche ; seconds : sa durée en secondes, si elle est fixe
 *     name(id)     nom donné à une colonne
 *   }
 * Rend { layers: [[« expr AS nom »]…], shown: Map id → { sql, nul } } ; la dernière couche porte les colonnes affichées.
 */
export function tableSQL(table, env, wanted) {
  const cols = new Map();
  const layers = [];
  let current = [];
  const put = (id, e) => cols.set(id, Object.assign(e, { made: true }));
  const over = (c, rows) => {
    const free = (c.op === 'overall' || c.op === 'cumulative_sum') && !table.date;
    const by = free ? [] : env.by;
    const order = table.date ? [`${env.date} ASC`] : env.order;
    return `OVER (${by.length ? `PARTITION BY ${by.join(', ')}` : ''}${rows ? `${by.length ? ' ' : ''}ORDER BY ${order.join(', ')} ${rows}` : ''})`;
  };
  // Une couche de plus : chaque colonne déjà calculée y devient une colonne simple
  const deeper = () => {
    layers.push(current);
    current = [];
    for (const [id, e] of cols) {
      if (/^\w+$/.test(e.sql) || !e.made) continue;
      const n = env.name(id);
      layers[layers.length - 1].push(`${e.sql} AS ${n}`);
      cols.set(id, Object.assign(E(n, P.atom, e.nul), e.date && { date: true }, e.decimal && { decimal: true }));
    }
  };
  // Un calcul long que le suivant cite plusieurs fois reçoit un nom dans la couche d’avant
  const long = e => e && e.made && e.sql.length > 60;
  let extra = 0;
  const hoist = n => {
    if (typeof n === 'number' || n.ref !== undefined) return n;
    const args = n.args.map(hoist);
    if (!TWICE.has(n.fn)) return Object.assign({}, n, { args });
    let deep = false;
    const named = args.map(a => {
      if (typeof a === 'number') return a;
      if (a.ref !== undefined) {
        deep = deep || (long(cols.get(a.ref)) && cols.get(a.ref).nul);
        return a;
      }
      const e = mathSQL(a, cols);
      if (!e.nul || e.sql.length <= 60) return a;
      const id = `x${++extra}`;
      put(id, e);
      deep = true;
      return { ref: id };
    });
    if (deep) deeper();
    return Object.assign({}, n, { args: named });
  };
  for (const c of table.cols) {
    if (c.of !== undefined && c.op !== 'scale' && (cols.get(c.of).win || long(cols.get(c.of)))) deeper();
    const x = c.of === undefined ? null : number(cols.get(c.of));
    const w = rows => over(c, rows);
    switch (c.op) {
      case 'path': {
        const v = env.read(c.path);
        put(
          c.id,
          c.empty
            ? E(`nullIf(${v.sql}, 0)`, P.atom, true)
            : Object.assign(E(v.sql, P.atom, v.nul), v.date && { date: true }, v.decimal && { decimal: true })
        );
        break;
      }
      case 'const':
        put(c.id, E(String(c.value), c.value < 0 ? P.add : P.atom));
        break;
      case 'now':
        put(c.id, E('toUnixTimestamp64Milli(now64(3))'));
        break;
      case 'range':
        put(c.id, E(`(${ms(env.to)} - ${ms(env.from)})`));
        break;
      case 'interval':
        put(c.id, E(`(${ms(`${env.date} + ${env.step}`)} - ${ms(env.date)})`));
        break;
      case 'math':
        put(c.id, mathSQL(hoist(c.ast), cols));
        break;
      case 'differences': {
        const prev = `lagInFrame(toNullable(${x.sql})) ${w('ROWS BETWEEN 1 PRECEDING AND CURRENT ROW')}`;
        put(c.id, E(`${wrap(x, P.add)} - ${prev}`, P.add, true, true));
        break;
      }
      case 'counter_rate': {
        // Un compteur qui baisse est reparti de zéro. La valeur précédente reçoit un nom : elle est citée trois fois
        if (!/^\w+$/.test(x.sql)) deeper();
        const v = number(cols.get(c.of));
        const before = `${c.id}_avant`;
        put(
          before,
          E(`lagInFrame(toNullable(${v.sql})) ${w('ROWS BETWEEN 1 PRECEDING AND CURRENT ROW')}`, P.atom, true, true)
        );
        deeper();
        const prev = cols.get(before).sql;
        const now = number(cols.get(c.of));
        put(
          c.id,
          E(
            `multiIf(${now.nul ? `isNull(${now.sql}) OR ` : ''}isNull(${prev}), NULL, ${wrap(now, P.add)} >= ${prev}, ${wrap(now, P.add)} - ${prev}, ${now.sql})`,
            P.atom,
            true
          )
        );
        break;
      }
      case 'cumulative_sum':
        put(
          c.id,
          E(
            `sum(${x.nul ? `ifNull(${x.sql}, 0)` : x.sql}) ${w('ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW')}`,
            P.atom,
            false,
            true
          )
        );
        break;
      case 'moving_average':
        // Moyenne des dernières valeurs connues, celle de la tranche exclue
        put(
          c.id,
          x.nul
            ? E(
                `if(isNull(${x.sql}), NULL, arrayReduce('avgOrNull', arraySlice(groupArray(${x.sql}) ${w('ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING')}, -${c.window})))`,
                P.atom,
                true,
                true
              )
            : E(
                `avg(toNullable(${x.sql})) ${w(`ROWS BETWEEN ${c.window} PRECEDING AND 1 PRECEDING`)}`,
                P.atom,
                true,
                true
              )
        );
        break;
      case 'overall':
        put(c.id, E(`${c.fn === 'average' ? 'avg' : c.fn}(${x.sql}) ${w('')}`, P.atom, x.nul, true));
        break;
      case 'scale': {
        const unit = UNIT_SECONDS[c.unit];
        // Durée affichée de la tranche : celles des bords de la période sont incomplètes
        const a = table.date
          ? `greatest(${ms(env.date)}, ${ms(env.from)})`
          : c.last
            ? `greatest(${ms(env.from)}, ${ms(env.to)} - ${c.last * 1000})`
            : ms(env.from);
        const b = table.date ? `least(${ms(`${env.date} + ${env.step}`)}, ${ms(env.to)})` : ms(env.to);
        put(c.id, E(`${wrap(x, P.mul)} / nullIf((${b} - ${a}) / ${unit * 1000}, 0)`, P.mul, true, x.win));
        break;
      }
    }
  }
  const last = [];
  for (const id of wanted) last.push([id, cols.get(id)]);
  return { layers, shown: new Map(last) };
}
