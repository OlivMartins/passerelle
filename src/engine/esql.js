/* Passerelle — moteur : requête ES|QL → SELECT ClickHouse */
import {
  andJoin,
  chComment,
  chIdent,
  chInt,
  chStr,
  grokRegex,
  dissectRegex,
  hasSchema,
  isObj,
  isWrapped,
  parseColumnType,
  tableConfig,
  topHas,
  zoneOf
} from './base.js';
import {
  dateMathSQL,
  fieldType,
  indent,
  makeDslCtx,
  mapField,
  parseDateMath,
  rawAlias,
  resolveTable,
  sqlSelect,
  tq
} from './dsl.js';
import { bindParams, extractTemplates, paramsInSQL, restoreDeep, restoreSQL } from './dsl-params.js';
import { EsqlError, esqlParse, esqlUnit } from './esql-parse.js';
import { kqlTranslate } from './kql.js';
import { fr, french } from '../i18n/index.js';

/*
 * translateESQL(texte, cfg, opts) → même forme que translateDSL, avec « columns » : les colonnes du résultat, dans l’ordre.
 *   opts.filter   requête DSL ajoutée par Kibana à côté du texte (période, filtres du tableau de bord)
 *   opts.vars     valeur des variables ?nom et ??nom : { nom: valeur }
 *   opts.time     { from, to } : dates fixées, au lieu des paramètres {time_from} et {time_to}
 *
 * Une requête ES|QL est une suite d’étapes ; un SELECT en porte plusieurs, dans l’ordre où ClickHouse les évalue. Une étape
 * qui n’y tient plus (un filtre après une limite, une mesure sur des mesures) ouvre une CTE « etape_N ». Une valeur calculée
 * est nommée une fois et reprise par son nom.
 *
 * Valeur traduite : { sql, t, nul, arr, p }
 *   t    int · float · string · bool · date · span · null · any (type inconnu, faute de schéma)
 *   nul  peut valoir NULL ; arr : tableau (champ multivalué) ; p : priorité, pour les parenthèses
 */
const P = { or: 1, and: 2, not: 3, cmp: 4, add: 5, mul: 6, neg: 7, atom: 9 };
const V = (sql, t, o) => Object.assign({ sql, t, nul: false, arr: false, p: P.atom }, o);
// Nom donné à une valeur : entre accents graves dès qu’il porte un point, que ClickHouse lirait comme un chemin
const label = n => (/\./.test(n) ? `\`${String(n).replace(/\\/g, '\\\\').replace(/`/g, '\\`')}\`` : chIdent(n));
const bareName = r => String(r).replace(/^`|`$/g, '');
const wrap = (v, p) => (v.p < p ? `(${v.sql})` : v.sql);
const NULL = () => V('NULL', 'null', { nul: true });
const UNIT = {
  ms: 'Millisecond',
  s: 'Second',
  m: 'Minute',
  h: 'Hour',
  d: 'Day',
  w: 'Week',
  M: 'Month',
  q: 'Quarter',
  y: 'Year'
};
const SECONDS = { ms: 0.001, s: 1, m: 60, h: 3600, d: 86400, w: 604800 };
const span = v => `toInterval${UNIT[v.unit]}(${v.n})`;
const unsupported = what => {
  throw new EsqlError(what);
};

/* ---------- Un SELECT en cours ---------- */
class Layer {
  constructor(q, from, cols, open) {
    this.q = q;
    this.from = from;
    this.where = [];
    // Valeurs nommées de ce SELECT : alias → SQL, dans l’ordre
    this.defs = new Map();
    // Colonnes visibles : nom ES|QL → { ref, t, nul, arr, win }
    this.cols = cols || new Map();
    // open : la source garde ses autres colonnes, que la requête n’a pas citées
    this.open = !!open;
    this.dropped = new Set();
    // Noms que le SELECT lit : un alias ne peut pas les reprendre
    this.names = new Set([...this.cols.values()].map(c => c.ref));
    this.group = null;
    this.having = [];
    this.order = [];
    this.limit = null;
    this.limitBy = null;
    this.win = false;
    // Mesures de ce SELECT, et STATS sans regroupement : une seule ligne, même quand aucune mesure n’est affichée
    this.aggs = new Set();
    this.global = false;
  }
}

const PEER = 'passerelle_rang';
const PEER_ROWS = 200000;

/* ---------- La requête ---------- */
class Query {
  constructor(ctx, ast, opts) {
    this.ctx = ctx;
    this.ast = ast;
    this.opts = opts;
    this.ctes = [];
    this.used = new Set();
    this.steps = 0;
    this.zone = zoneOf(ctx.cfg) || '';
    this.fields = new Set();
    this.nullify = String(ast.set.unmapped_fields || '').toLowerCase() === 'nullify';
  }
  /* -- Noms -- */
  alias(name, layer) {
    const bare = rawAlias(String(name).normalize('NFC'));
    const plain = String(name);
    // Un nom ES|QL se garde tel quel quand rien ne le lit déjà : c’est lui que le tableau affiche
    let a = label(plain);
    const taken = x =>
      this.used.has(x) || (layer && (layer.names.has(x) || layer.names.has(bareName(x)))) || this.isColumn(x);
    if (taken(a)) {
      const base = bare.replace(/^_+/, '') || 'valeur';
      let i = 2;
      while (taken((a = label(`${base}_${i}`)))) i++;
    }
    this.used.add(a);
    return a;
  }
  isColumn(ref) {
    if (this.fields.has(ref) || this.fields.has(bareName(ref))) return true;
    const cols = this.ctx.cfg.clickhouse.columns || {};
    const name = ref.replace(/^`|`$/g, '');
    return name in cols || `${this.ctx.table}.${name}` in cols;
  }
  cte(name, sql) {
    let n = name;
    for (let i = 2; this.used.has(n); i++) n = `${name}_${i}`;
    this.used.add(n);
    this.ctes.push(`${n} AS (\n${indent(sql, '    ')}\n)`);
    return n;
  }
  define(layer, name, v, o) {
    // Une colonne lue telle quelle n’a pas besoin d’un second nom
    if (v.col && !(o && o.force))
      return { ref: v.sql, t: v.t, nul: v.nul, arr: v.arr, win: v.win, spec: v.spec, dec: v.dec };
    const a = this.alias(name, layer);
    layer.defs.set(a, v.sql);
    if (v.win) layer.win = true;
    return { ref: a, t: v.t, nul: v.nul, arr: v.arr, win: v.win, spec: v.spec, dec: v.dec };
  }

  /* -- Lecture d’un champ -- */
  field(layer, name) {
    if (layer.cols.has(name)) {
      const c = layer.cols.get(name);
      return V(c.ref, c.t, {
        nul: c.nul,
        arr: c.arr,
        win: c.win,
        col: true,
        made: true,
        spec: c.spec,
        dec: c.dec,
        name
      });
    }
    if (!layer.open || layer.dropped.has(name)) {
      if (this.nullify) return NULL();
      unsupported(fr`colonne « ${name} » inconnue à cette étape`);
    }
    return this.source(name);
  }
  source(name) {
    const ctx = this.ctx;
    if (name === '_index' || name === '_id') ctx.stats.approx++;
    const type = fieldType(ctx, name);
    if (!type && ctx.schema && this.nullify && name !== '@timestamp') return NULL();
    let sql = mapField(ctx, name);
    this.fields.add(sql);
    const isTime = name === (this.opts.timeField || '@timestamp');
    if (!type) {
      this.untyped = true;
      return V(sql, isTime ? 'date' : 'any', { nul: !isTime, col: true, name });
    }
    // Position : le texte WKT que rend ES|QL, « POINT (longitude latitude) » ; (0, 0) y dit l’absence
    if (type.point && !type.array)
      return V(
        `if(${sql} != (0, 0), concat('POINT (', toString(${sql}.1), ' ', toString(${sql}.2), ')'), NULL)`,
        'geo',
        { nul: true, point: sql, name }
      );
    const t = type.histogram
      ? 'hist'
      : { int: 'int', float: 'float', string: 'string', date: 'date', bool: 'bool' }[type.kind] || 'any';
    let nul = !!type.nullable;
    let col = true;
    if (t === 'string' && !nul && !type.array && !type.attr && ctx.cfg.clickhouse.empty_as_missing) {
      sql = `nullIf(${sql}, '')`;
      nul = true;
      col = false;
    }
    return V(sql, t, { nul: nul || !!type.absence, arr: !!type.array, col, dec: !!type.decimal && !type.array, name });
  }
  // Champ multivalué lu comme une valeur : ES|QL rend NULL dès qu’il y en a plusieurs
  scalar(v) {
    if (!v.arr) return v;
    return V(`if(length(${v.sql}) = 1, ${v.sql}[1], NULL)`, v.t, { nul: true });
  }
  array(v) {
    if (v.arr) return v;
    if (v.t === 'null') return V('[]', 'any', { arr: true });
    return V(v.nul ? `if(isNull(${v.sql}), [], [assumeNotNull(${v.sql})])` : `[${v.sql}]`, v.t, { arr: true });
  }

  /* -- Dates de la période -- */
  bound(which) {
    const v = this.marks[which];
    // Période propre à un panneau : « now-7d/d », et non une date fixe
    const dm = /^now/.test(v) ? parseDateMath(v) : null;
    if (dm)
      return V(`toDateTime64(${dateMathSQL({ cfg: this.ctx.cfg }, dm, null, which === 'to')}, 3)`, 'date', {
        konst: true
      });
    return V(`parseDateTime64BestEffort(${chStr(v)}, 3${this.zone ? `, ${chStr(this.zone)}` : ", 'UTC'"})`, 'date', {
      konst: true
    });
  }
  param(node) {
    if (node.v === '_tstart') return this.bound('from');
    if (node.v === '_tend') return this.bound('to');
    const vars = this.opts.vars || {};
    const v = vars[node.v];
    if (Array.isArray(v))
      return V(
        `[${v.map(x => (typeof x === 'number' ? x : chStr(x))).join(', ')}]`,
        typeof v[0] === 'number' ? 'int' : 'string',
        { arr: true }
      );
    if (typeof v === 'number') return V(String(v), Number.isInteger(v) ? 'int' : 'float');
    // Valeur choisie dans un contrôle du tableau de bord : un paramètre de la requête
    const mark = this.marks[`var:${node.v}`];
    return V(chStr(mark !== undefined ? mark : v !== undefined ? v : ''), 'string', { konst: true });
  }
  identifier(node) {
    const v = (this.opts.vars || {})[node.v];
    if (typeof v !== 'string' || !v)
      unsupported(
        fr`la variable ??${node.v} désigne un champ ou une fonction, et le tableau de bord ne donne pas sa valeur`
      );
    return v;
  }

  /* -- Expressions -- */
  ex(n, layer, agg) {
    const one = x => this.scalar(this.ex(x, layer, agg));
    switch (n.t) {
      case 'num':
        return V(n.v, /[.eE]/.test(n.v) ? 'float' : 'int', { konst: true, p: n.v[0] === '-' ? P.neg : P.atom });
      case 'str':
        return V(chStr(n.v), 'string', { konst: true, text: n.v });
      case 'bool':
        return V(String(n.v), 'bool', { konst: true });
      case 'null':
        return NULL();
      case 'span':
        return V(span(n), 'span', { konst: true, span: n });
      case 'param':
        return this.param(n);
      case 'name':
        return this.field(layer, this.identifier(n));
      case 'field':
        return this.field(layer, n.v);
      case 'ref':
        return n.value;
      case 'list': {
        const items = n.items.map(one);
        return V(`[${items.map(x => x.sql).join(', ')}]`, items.length ? items[0].t : 'any', { arr: true });
      }
      case 'neg': {
        const a = one(n.a);
        if (a.span)
          return V(span(Object.assign({}, a.span, { n: -a.span.n })), 'span', {
            span: Object.assign({}, a.span, { n: -a.span.n })
          });
        return V(a.sql[0] === '-' ? `-(${a.sql})` : `-${wrap(a, P.neg)}`, a.t, { nul: a.nul, p: P.neg, win: a.win });
      }
      case 'not': {
        const a = one(n.a);
        return V(`NOT ${wrap(a, P.cmp)}`, 'bool', { nul: a.nul, p: P.not, win: a.win });
      }
      case 'bin':
        return n.op === 'and' || n.op === 'or' ? this.logic(n, layer, agg) : this.binary(n, one(n.a), one(n.b));
      case 'isnull': {
        const a = this.ex(n.a, layer, agg);
        if (a.arr) return V(`${n.neg ? 'notEmpty' : 'empty'}(${a.sql})`, 'bool', { win: a.win });
        if (a.t === 'hist')
          return V(`${n.neg ? 'notEmpty' : 'empty'}(tupleElement(${a.sql}, 1))`, 'bool', { win: a.win });
        if (a.point) return V(`${a.point} ${n.neg ? '!=' : '='} (0, 0)`, 'bool', { p: P.cmp });
        return V(`${n.neg ? 'isNotNull' : 'isNull'}(${a.sql})`, 'bool', { win: a.win });
      }
      case 'in': {
        const a = one(n.a);
        const items = n.list.map(x => this.ex(x, layer, agg));
        const win = a.win || items.some(x => x.win);
        if (items.length === 1 && items[0].arr)
          return V(`${n.neg ? 'NOT ' : ''}has(${items[0].sql}, ${a.sql})`, 'bool', {
            nul: a.nul,
            win,
            p: n.neg ? P.not : P.atom
          });
        const vals = items.map(x => this.like(a, this.scalar(x)).sql);
        if (items.every(x => x.konst))
          return V(`${wrap(a, P.add)} ${n.neg ? 'NOT IN' : 'IN'} (${vals.join(', ')})`, 'bool', {
            nul: a.nul,
            p: P.cmp,
            win
          });
        const any = vals.map(x => `${wrap(a, P.add)} = ${x}`).join(' OR ');
        return V(n.neg ? `NOT (${any})` : any, 'bool', { nul: true, p: n.neg ? P.not : P.or, win });
      }
      case 'insub': {
        const a = one(n.a);
        const sub = this.sub(n.q);
        return V(`${wrap(a, P.add)} ${n.neg ? 'NOT IN' : 'IN'} (\n${indent(sub, '        ')}\n    )`, 'bool', {
          nul: a.nul,
          p: P.cmp
        });
      }
      case 'like': {
        const a = one(n.a);
        const text = a.t === 'string' || a.t === 'any' ? a.sql : `toString(${a.sql})`;
        const tests = n.list.map(x => {
          if (x.t !== 'str') unsupported(fr`un motif LIKE lu dans une variable`);
          if (n.kind === 'rlike' && /\(\?/.test(x.v)) unsupported(fr`une expression régulière à options`);
          if (n.kind === 'rlike') return `match(${text}, ${chStr(`^(?:${rlike(x.v)})$`)})`;
          const p = likePattern(x.v);
          return p.exact !== undefined
            ? `${wrap(a, P.add)} = ${chStr(p.exact)}`
            : `${wrap(a, P.add)} LIKE ${chStr(p.like)}`;
        });
        const any = tests.join(' OR ');
        const many = tests.length > 1;
        return V(n.neg ? `NOT (${any})` : any, 'bool', {
          nul: a.nul,
          p: n.neg ? P.not : many ? P.or : P.cmp,
          win: a.win
        });
      }
      case 'match': {
        if (n.a.t !== 'field') unsupported(fr`l’opérateur « : » sur une expression`);
        const v = n.b.t === 'num' ? Number(n.b.v) : n.b.v;
        return this.clause(layer, n.a.v, { match: { [n.a.v]: v } });
      }
      case 'cast':
        return this.cast(this.ex(n.a, layer, agg), n.type);
      case 'call':
        return this.call(n, layer, agg);
      case 'star':
        return V('*', 'any');
    }
    return unsupported(fr`expression « ${n.s} »`);
  }
  // Clause de recherche écrite en DSL (match, KQL, réseau CIDR), sur les colonnes de la source seulement
  clause(layer, field, q) {
    if (field && (!layer.open || layer.cols.has(field)))
      unsupported(fr`la recherche plein texte sur une valeur calculée`);
    const sql = tq(this.ctx, q) || '1';
    return V(sql, 'bool', {
      p: topHas(sql, /^OR$/i) ? P.or : topHas(sql, /^AND$/i) ? P.and : isWrapped(sql) ? P.atom : P.cmp
    });
  }
  logic(n, layer, agg) {
    const a = this.scalar(this.ex(n.a, layer, agg));
    const b = this.scalar(this.ex(n.b, layer, agg));
    const p = n.op === 'and' ? P.and : P.or;
    return V(`${wrap(a, p)} ${n.op.toUpperCase()} ${wrap(b, p)}`, 'bool', {
      nul: a.nul || b.nul,
      p,
      win: a.win || b.win
    });
  }
  // Une valeur écrite prend le type de ce à quoi elle se compare
  like(a, b) {
    if (!b.konst || b.text === undefined) return b;
    if (a.t === 'date')
      return V(`parseDateTime64BestEffort(${b.sql}, 3${this.zone ? `, ${chStr(this.zone)}` : ", 'UTC'"})`, 'date', {
        konst: true
      });
    if ((a.t === 'int' || a.t === 'float') && /^-?\d+(\.\d+)?$/.test(b.text)) return V(b.text, a.t, { konst: true });
    if (a.t === 'bool' && /^(true|false)$/i.test(b.text)) return V(b.text.toLowerCase(), 'bool', { konst: true });
    return b;
  }
  binary(n, a, b) {
    const win = a.win || b.win;
    const nul = a.nul || b.nul;
    if (['==', '!=', '<', '<=', '>', '>=', '=~'].includes(n.op)) {
      const x = this.like(b, a);
      const y = this.like(a, b);
      if (n.op === '=~') return V(`lowerUTF8(${x.sql}) = lowerUTF8(${y.sql})`, 'bool', { nul, p: P.cmp, win });
      const o = { '==': '=' }[n.op] || n.op;
      return V(`${wrap(x, P.add)} ${o} ${wrap(y, P.add)}`, 'bool', { nul, p: P.cmp, win });
    }
    if (a.t === 'span' || b.t === 'span' || a.t === 'date' || b.t === 'date') {
      if (a.t === 'span' && b.t === 'span') return unsupported(fr`une opération entre deux durées`);
      const t = a.t === 'span' ? 'date' : a.t;
      return V(`${wrap(a, P.add)} ${n.op} ${wrap(b, P.mul)}`, t, { nul, p: P.add, win });
    }
    // Un Decimal garde son nombre de décimales dans une division (1.00 / 3 = 0.33) : le calcul se fait en Float64
    if (a.dec) a = Object.assign({}, a, { sql: `toFloat64(${a.sql})`, dec: false, p: P.atom });
    if (b.dec) b = Object.assign({}, b, { sql: `toFloat64(${b.sql})`, dec: false, p: P.atom });
    const int = a.t === 'int' && b.t === 'int';
    const t = int ? 'int' : a.t === 'float' || b.t === 'float' ? 'float' : 'any';
    if (n.op === '+' || n.op === '-')
      return V(`${wrap(a, P.add)} ${n.op} ${wrap(b, P.mul)}`, t, { nul, p: P.add, win });
    if (n.op === '*') return V(`${wrap(a, P.mul)} * ${wrap(b, P.neg)}`, t, { nul, p: P.mul, win });
    // Division par zéro : NULL dans ES|QL, infini ou erreur dans ClickHouse
    const zero = !(b.konst && Number(b.sql) !== 0);
    const d = zero ? `nullIf(${b.sql}, 0)` : wrap(b, P.neg);
    if (n.op === '%') return V(`${wrap(a, P.mul)} % ${d}`, t, { nul: nul || zero, p: P.mul, win });
    if (int) return V(`intDiv(${a.sql}, ${zero ? d : b.sql})`, 'int', { nul: nul || zero, win });
    if (t === 'any' && a.t !== 'null' && b.t !== 'null') this.guessed('/');
    return V(`${wrap(a, P.mul)} / ${d}`, t === 'any' ? 'float' : t, { nul: nul || zero, p: P.mul, win });
  }
  guessed() {
    this.divided = true;
  }
  cast(v, type) {
    if (v.arr) {
      const x = this.cast(V('x', v.t), type);
      if (x.sql === 'x') return v;
      const list = `arrayMap(x -> ${x.sql}, ${v.sql})`;
      return V(x.nul ? `arrayFilter(x -> isNotNull(x), ${list})` : list, x.t, { arr: true, win: v.win });
    }
    const one = this.scalar(v);
    const o = { nul: one.nul, win: one.win };
    const parse = one.t === 'string' || one.t === 'any';
    const lax = { nul: true, win: one.win };
    if (one.t === 'null') return one;
    switch (type) {
      case 'string':
      case 'keyword':
      case 'text':
      case 'version':
        return this.text(one);
      case 'double':
      case 'float':
        if (one.t === 'float') return one;
        if (one.t === 'date') return V(`toFloat64(toUnixTimestamp64Milli(${one.sql}))`, 'float', o);
        return parse
          ? V(`accurateCastOrNull(${one.sql}, 'Float64')`, 'float', lax)
          : V(`toFloat64(${one.sql})`, 'float', Object.assign({ konst: one.konst }, o));
      case 'long':
      case 'integer':
      case 'int':
      case 'unsigned_long':
        if (one.t === 'int') return one;
        if (one.t === 'date') return V(`toUnixTimestamp64Milli(${this.ms(one)})`, 'int', o);
        // ES|QL arrondit au plus proche, ClickHouse tronque
        if (one.t === 'float') return V(`toInt64(floor(${one.sql} + 0.5))`, 'int', o);
        return parse ? V(`toInt64OrNull(toString(${one.sql}))`, 'int', lax) : V(`toInt64(${one.sql})`, 'int', o);
      case 'boolean':
      case 'bool':
        if (one.t === 'bool') return one;
        return one.t === 'int' || one.t === 'float'
          ? V(`${wrap(one, P.add)} != 0`, 'bool', Object.assign({ p: P.cmp }, o))
          : V(`lower(${one.sql}) = 'true'`, 'bool', Object.assign({ p: P.cmp }, o));
      case 'datetime':
      case 'date':
      case 'date_nanos':
        if (one.t === 'date') return one;
        if (one.t === 'int') return V(`fromUnixTimestamp64Milli(toInt64(${one.sql}))`, 'date', o);
        if (one.t === 'float') return V(`fromUnixTimestamp64Milli(toInt64(${one.sql}))`, 'date', o);
        return V(
          `parseDateTime64BestEffortOrNull(${one.sql}, 3${this.zone ? `, ${chStr(this.zone)}` : ", 'UTC'"})`,
          'date',
          lax
        );
      case 'ip':
        return one;
      // Des valeurs et leur poids : voir schema.js pour la colonne
      case 'histogram':
      case 'exponential_histogram':
      case 'tdigest':
        this.ctx.notes.add(
          'info',
          fr`Histogramme lu en valeurs et poids`,
          fr`${v.sql} est attendu en Tuple(values Array(Float64), counts Array(UInt64)) : pour un histogramme exponentiel, une valeur par tranche non vide et son nombre d’observations. Les histogrammes d’une même tranche de temps s’additionnent (temporalité delta).`
        );
        return Object.assign({}, one, { t: 'hist', nul: false });
    }
    return unsupported(fr`la conversion vers ${type}`);
  }
  // Texte d’une valeur, écrit comme Elasticsearch l’écrit
  text(v) {
    const o = { nul: v.nul, win: v.win };
    if (v.t === 'string') return v;
    if (v.t === 'date')
      return V(`formatDateTimeInJodaSyntax(${v.sql}, 'yyyy-MM-dd\\'T\\'HH:mm:ss.SSS\\'Z\\'', 'UTC')`, 'string', o);
    if (v.t === 'float')
      return V(
        `toString(${v.sql}) || if(${wrap(v, P.add)} = floor(${v.sql}), '.0', '')`,
        'string',
        Object.assign({ p: P.add }, o)
      );
    return V(`toString(${v.sql})`, 'string', o);
  }
  ms(v) {
    return this.time64 === false ? `toDateTime64(${v.sql}, 3)` : v.sql;
  }

  /* -- Tranches de temps -- */
  /*
   * BUCKET(champ, n, début, fin) : la plus petite des durées rondes qui donne au plus n tranches. La période n’est connue
   * qu’à l’exécution : le pas se calcule dans la requête.
   */
  bucket(v, args, layer) {
    const spec = args[0];
    if (spec.t === 'span') {
      const u = spec.span;
      return V(this.floor(v, u.n, u.unit), 'date', { nul: v.nul, spec: { n: u.n, unit: u.unit } });
    }
    const width = args.length === 1 && spec.konst && /^-?[\d.]+$/.test(spec.sql) && v.t !== 'date';
    if (!width && (v.t === 'date' || v.t === 'any')) {
      const [from, to] = args.slice(1).map(x => this.expand(layer, x));
      if (!from || !to) return unsupported(fr`une tranche automatique sans début ni fin`);
      if (!spec.konst) return unsupported(fr`un nombre de tranches calculé`);
      const step = this.autoStep(Number(spec.sql), this.like({ t: 'date' }, from), this.like({ t: 'date' }, to));
      return V(this.floor(v, step, 'auto'), 'date', { nul: v.nul, spec: { step } });
    }
    // Nombres : BUCKET(x, largeur), ou BUCKET(x, n, min, max)
    if (args.length === 1)
      return V(`floor(${wrap(v, P.mul)} / ${wrap(spec, P.neg)}) * ${wrap(spec, P.neg)}`, 'float', {
        nul: v.nul,
        p: P.mul
      });
    const [n, lo, hi] = args.map(x => Number(x.sql));
    if (![n, lo, hi].every(Number.isFinite)) return unsupported(fr`des bornes de tranche calculées`);
    // Même choix qu’Elasticsearch : la puissance de dix, puis sa moitié, son cinquième ou son dixième
    const raw = (hi - lo) / n;
    const pow = 10 ** Math.ceil(Math.log10(raw));
    const half = pow / 2;
    const w =
      Math.ceil(hi / half) - Math.floor(lo / half) <= n
        ? Math.ceil(hi / (half / 1)) - Math.floor(lo / half) <= n
          ? half
          : pow
        : pow;
    return V(`floor(${wrap(v, P.mul)} / ${w}) * ${w}`, 'float', { nul: v.nul, p: P.mul });
  }
  // Valeur constante nommée plus haut (EVAL, ROW) : écrite en entier, là où son nom n’existe pas
  expand(layer, v) {
    let sql = v.sql;
    for (let i = 0; i < 8; i++) {
      const next = sql.replace(/`(?:[^`\\]|\\.)*`|'(?:[^'\\]|\\.)*'|[A-Za-z_][\w.]*/g, x =>
        layer.defs.has(x) ? `(${layer.defs.get(x)})` : x
      );
      if (next === sql) break;
      sql = next;
    }
    return Object.assign({}, v, { sql });
  }
  floor(v, n, unit) {
    const tz = this.zone ? `, ${chStr(this.zone)}` : '';
    if (unit === 'auto') {
      const z = tz || ", 'UTC'";
      // Une tranche déjà arrondie est un DateTime, que toStartOfInterval refuse d’arrondir à la milliseconde
      if (!v.col || v.made) v = Object.assign({}, v, { sql: `toDateTime64(${v.sql}, 3${z})` });
      return `multiIf(${n} <= 86400000, toStartOfInterval(${v.sql}, toIntervalMillisecond(least(${n}, 86400000))${z}), ${n} = 604800000, toDateTime64(toMonday(${v.sql}${z}), 3${z}), ${n} = 2592000000, toDateTime64(toStartOfMonth(${v.sql}${z}), 3${z}), toDateTime64(toStartOfYear(${v.sql}${z}), 3${z}))`;
    }
    const one = {
      s: 'toStartOfSecond',
      m: 'toStartOfMinute',
      h: 'toStartOfHour',
      d: 'toStartOfDay',
      w: 'toMonday',
      M: 'toStartOfMonth',
      q: 'toStartOfQuarter',
      y: 'toStartOfYear'
    }[unit];
    if (n === 1 && 'mh'.includes(unit)) return `${one}(${v.sql})`;
    if (n === 1 && 'dwMqy'.includes(unit)) {
      const start = `${one}(${v.sql}${tz || ", 'UTC'"})`;
      return unit === 'd' ? start : `toDateTime(${start}${tz || ", 'UTC'"})`;
    }
    // Elasticsearch compte plusieurs semaines en jours depuis 1970, plusieurs mois depuis janvier
    if (n > 1 && unit === 'w') return this.floor(v, 7 * n, 'd');
    if (n > 1 && unit === 'q') return this.floor(v, 3 * n, 'M');
    if (n === 3 && unit === 'M') return this.floor(v, 1, 'q');
    if (n > 1 && unit === 'M' && 12 % n === 0)
      return `toDateTime(toStartOfInterval(${v.sql}, toIntervalMonth(${n})${tz || ", 'UTC'"})${tz || ", 'UTC'"})`;
    if (n > 1 && 'My'.includes(unit)) unsupported(fr`une tranche de plusieurs mois ou années`);
    // Une durée qui ne divise pas le jour se compte depuis 1970, comme dans Elasticsearch
    const sec = n * SECONDS[unit];
    if (unit !== 'd' && 86400 % sec)
      return `toStartOfInterval(${v.sql}, ${sec % 1 ? `toIntervalMillisecond(${sec * 1000})` : `toIntervalSecond(${sec})`}${tz || ", 'UTC'"})`;
    return `toStartOfInterval(${v.sql}, ${span({ n, unit })}${tz || ", 'UTC'"})`;
  }
  autoStep(n, from, to) {
    const key = `${n}|${from.sql}|${to.sql}`;
    if (!this.stepNames) this.stepNames = new Map();
    if (this.stepNames.has(key)) return this.stepNames.get(key);
    const name = this.stepNames.size ? `pas_${this.stepNames.size + 1}` : 'pas';
    this.used.add(name);
    const tz = chStr(this.zone || 'UTC');
    const a = `toUnixTimestamp64Milli(${from.sql})`;
    const b = `toUnixTimestamp64Milli(${to.sql})`;
    // En millisecondes jusqu’au jour ; au-delà, une semaine, un mois ou une année du calendrier, comptés en jours
    this.ctes.unshift(
      `(\n    SELECT multiIf(\n        fixe > 0, fixe,\n        dateDiff('week', ${from.sql}, ${to.sql} - toIntervalMillisecond(1), ${tz}) < ${n}, 604800000,\n        dateDiff('month', ${from.sql}, ${to.sql} - toIntervalMillisecond(1), ${tz}) < ${n}, 2592000000,\n        31536000000\n    )\n    FROM (\n        SELECT arrayFirst(\n            p -> intDiv(${b} - 1, p) - intDiv(${a}, p) < ${n},\n            [${AUTO_MS.join(', ')}]\n        ) AS fixe\n    )\n) AS ${name}`
    );
    this.stepNames.set(key, name);
    return name;
  }

  /* -- Une étape de plus -- */
  flush(layer, name, avoid) {
    const out = new Map();
    const select = layer.open ? ['*'] : [];
    const as = new Map();
    // Nom de sortie d’une valeur : le sien, sauf s’il doit rester libre pour l’étape suivante
    const put = c => {
      if (as.has(c.ref)) return as.get(c.ref);
      const def = layer.defs.get(c.ref);
      let ref = c.ref;
      if ((avoid && avoid.has(ref)) || (!def && !/^(?:`(?:[^`\\]|\\.)*`|[A-Za-z_][\w.]*)$/.test(ref)))
        ref = this.alias(`${ref.replace(/[`()]/g, '').split(/[\s,]/)[0]}_source`, layer);
      if (def) select.push(`${def} AS ${ref}`);
      else if (!layer.open || ref !== c.ref) select.push(ref === c.ref ? ref : `${c.ref} AS ${ref}`);
      as.set(c.ref, ref);
      return ref;
    };
    for (const [n, c] of layer.cols) out.set(n, Object.assign({}, c, { ref: c.star ? c.ref : put(c), win: false }));
    // Une clé de tri qui n’est pas affichée suit, si l’ordre est à redire
    const order = layer.order.map(o => {
      if (!as.has(o.ref) && layer.open && !layer.defs.has(o.ref) && !(avoid && avoid.has(o.ref))) return o;
      return { ref: put(o), way: o.way };
    });
    if (layer.global && !select.some(x => [...layer.aggs].some(a => tokens(x).has(a) || x.endsWith(` AS ${a}`))))
      select.push(`count() AS ${this.alias('lignes', layer)}`);
    const shown = new Set([...as].filter(([r, x]) => r === x).map(([r]) => r));
    const sql = this.render(layer, select.length ? select : ['1 AS vide'], this.hidden(layer, shown, select));
    const next = new Layer(this, this.cte(name || 'etape', sql), out, layer.open);
    next.dropped = new Set(layer.dropped);
    next.except = layer.except;
    next.inner = new Set([...(layer.inner || []), ...[...as.values()].filter(r => !this.isColumn(r))]);
    for (const r of as.values()) next.names.add(r);
    next.order = order;
    return next;
  }
  // Valeurs nommées dont une autre se sert, sans être affichées
  hidden(layer, shown, more) {
    const need = new Set();
    const text = [
      ...layer.where,
      ...layer.having,
      ...layer.order.map(o => o.ref),
      ...(layer.group || []),
      ...(more || [])
    ];
    for (const [a, sql] of layer.defs) if (shown.has(a)) text.push(sql);
    const cites = (s, a) => tokens(s).has(a);
    let grew = true;
    while (grew) {
      grew = false;
      for (const [a, sql] of layer.defs) {
        if (shown.has(a) || need.has(a)) continue;
        if (text.some(s => cites(s, a))) {
          need.add(a);
          text.push(sql);
          grew = true;
        }
      }
    }
    return [...layer.defs].filter(([a]) => need.has(a)).map(([a, sql]) => `${sql} AS ${a}`);
  }
  render(layer, select, hidden) {
    return sqlSelect({
      with: hidden,
      select,
      from: layer.from,
      where: layer.where,
      groupBy: layer.group || [],
      having: layer.having,
      orderBy: layer.order.map(o => o.ref + o.way),
      limitBy: layer.limitBy || undefined,
      limit: layer.limit
    });
  }
  sub(commands) {
    // Sous-requête : ses étapes ont leurs propres CTE, écrites dans la même clause WITH
    const l = this.run(commands);
    return this.finish(l);
  }

  /* -- Les commandes -- */
  run(commands) {
    let l = null;
    for (const [i, c] of commands.entries()) {
      this.rest = commands.slice(i + 1);
      l = this.step(l, c);
      this.ctx.stats.ok++;
    }
    return l;
  }
  step(l, c) {
    switch (c.cmd) {
      case 'from':
      case 'ts':
        return this.from(c);
      case 'row': {
        const layer = new Layer(this, 'system.one', new Map(), false);
        for (const it of c.items) {
          const v = this.ex(it.e, layer);
          layer.cols.set(it.as || it.text, this.define(layer, it.as || it.text, v, { force: true }));
        }
        return layer;
      }
      case 'where':
        return this.where(l, c.e);
      case 'eval':
        for (const it of c.items) {
          const name = it.asParam ? this.identifier({ v: it.asParam }) : it.as || it.text;
          const v = this.ex(it.e, l);
          l.cols.delete(name);
          l.cols.set(name, this.define(l, name, v));
        }
        return l;
      case 'stats':
        return this.stats(l, c);
      case 'inline':
        return this.inline(l, c);
      case 'sort': {
        if (l.limit !== null || l.limitBy) l = this.flush(l);
        // Trier par une constante ne range rien
        l.order = c.items.filter(o => !this.ex(o.e, l).konst).map(o => this.sortKey(l, o));
        return l;
      }
      case 'limit': {
        if (typeof c.n !== 'number') unsupported(fr`une limite lue dans une variable`);
        if (c.by && c.by.length) {
          if (l.limit !== null || l.limitBy) l = this.flush(l);
          // Une constante ne distingue aucun groupe, et ClickHouse la lirait comme un rang de colonne
          const by = c.by.map(it => this.ex(it.e, l)).filter(v => !v.konst && !/^-?\d+$/.test(v.sql));
          l.limitBy = by.length ? { n: c.n, by: by.map(v => v.sql) } : null;
          if (!by.length) l.limit = c.n;
          return l;
        }
        l.limit = l.limit === null ? c.n : Math.min(l.limit, c.n);
        return l;
      }
      case 'keep':
        return this.keep(l, c.fields);
      case 'drop':
        for (const f of c.fields) {
          if (f.glob) {
            const re = globRe(f.v);
            for (const n of [...l.cols.keys()]) if (re.test(n)) l.cols.delete(n);
            if (l.open) l.except = (l.except || []).concat(re);
          } else {
            l.cols.delete(f.v);
            l.dropped.add(f.v);
          }
        }
        return l;
      case 'rename':
        for (const it of c.items) {
          const v = this.field(l, it.from);
          const entries = [...l.cols];
          const col = v.col ? { ref: v.sql, t: v.t, nul: v.nul, arr: v.arr, win: v.win } : this.define(l, it.to, v);
          // Le nom change, pas la place
          l.cols = new Map(
            entries.some(([n]) => n === it.from)
              ? entries
                  .filter(([n]) => n !== it.to || n === it.from)
                  .map(([n, x]) => (n === it.from ? [it.to, col] : [n, x]))
              : entries.filter(([n]) => n !== it.to).concat([[it.to, col]])
          );
          l.dropped.add(it.from);
        }
        return l;
      case 'mv_expand': {
        const name = c.field.v;
        if (l.limit !== null || l.win) l = this.flush(l);
        const v = this.field(l, name);
        if (!v.arr) return l;
        const entries = [...l.cols];
        const col = this.define(
          l,
          name,
          V(`arrayJoin(if(empty(${v.sql}), [NULL], arrayMap(x -> toNullable(x), ${v.sql})))`, v.t, { nul: true })
        );
        l.cols = new Map(
          entries.some(([n]) => n === name)
            ? entries.map(([n, x]) => [n, n === name ? col : x])
            : entries.concat([[name, col]])
        );
        return this.flush(l);
      }
      case 'grok':
      case 'dissect':
        return this.extract(l, c);
      case 'user_agent':
        return this.userAgent(l, c);
      case 'fork':
        return this.fork(l, c);
      case 'join':
        return this.join(l, c);
    }
    return unsupported(fr`la commande ${c.cmd.toUpperCase()}`);
  }
  from(c) {
    const ctx = this.ctx;
    if (c.subs.length) {
      const parts = c.subs.map(s => this.finishLayer(this.run(s)));
      if (c.indices.length) unsupported(fr`un index et une sous-requête dans le même FROM`);
      return this.union(parts, null);
    }
    const l = new Layer(this, ctx.table, new Map(), true);
    l.ts = c.cmd === 'ts';
    l.source = true;
    if (this.ast.source !== c) this.ast.source = c;
    if (this.opts.filter) {
      const sql = tq(ctx, this.opts.filter);
      if (sql && sql !== '1') l.where.push(sql);
    }
    return l;
  }
  where(l, e) {
    const conds = [];
    const split = n => (n.t === 'bin' && n.op === 'and' ? [...split(n.a), ...split(n.b)] : [n]);
    const list = split(e);
    // Un filtre posé après une fenêtre ne doit pas changer ce qu’elle a lu
    if (l.limit !== null || l.limitBy || l.win) l = this.flush(l);
    for (const n of list) {
      const v = this.scalar(this.ex(n, l));
      if (v.sql === '1' || v.sql === 'true') continue;
      conds.push(v.sql);
    }
    (l.group ? l.having : l.where).push(...conds);
    return l;
  }
  sortKey(l, o) {
    const v = this.scalar(this.ex(o.e, l));
    const nulls = o.nulls || (o.dir === 'asc' ? 'last' : 'first');
    // ClickHouse range toujours les NULL à la fin
    const place = v.nul && nulls === 'first' ? ' NULLS FIRST' : '';
    return { ref: v.sql, way: `${o.dir === 'desc' ? ' DESC' : ' ASC'}${place}` };
  }
  keep(l, fields) {
    const out = new Map();
    const known = l.open ? this.sourceFields() : null;
    for (const f of fields) {
      const name = f.t === 'name' ? this.identifier(f) : f.v;
      if (!f.glob) {
        const v = this.field(l, name);
        out.delete(name);
        out.set(
          name,
          v.col
            ? { ref: v.sql, t: v.t, nul: v.nul, arr: v.arr, win: v.win, spec: v.spec }
            : l.cols.get(name) || this.define(l, name, v)
        );
        continue;
      }
      const re = globRe(name);
      for (const [n, c] of l.cols) if (re.test(n) && !out.has(n)) out.set(n, c);
      if (known)
        for (const n of known)
          if (re.test(n) && !out.has(n) && !l.dropped.has(n)) {
            const v = this.source(n);
            out.set(n, v.col ? { ref: v.sql, t: v.t, nul: v.nul, arr: v.arr } : this.define(l, n, v));
          }
      if (l.open && !known) {
        // Sans schéma, ClickHouse développe le motif lui-même
        out.set(name, { ref: `COLUMNS(${chStr(re.source)})`, t: 'any', nul: true, arr: false, star: true });
      }
    }
    l.cols = out;
    l.open = false;
    return l;
  }
  // Champs de la source, d’après le schéma ; null sans schéma
  sourceFields() {
    const ch = this.ctx.cfg.clickhouse;
    if (!hasSchema(this.ctx.cfg)) return null;
    const back = new Map(Object.entries(ch.field_mapping || {}).map(([f, c]) => [String(c), f]));
    const prefix = `${this.ctx.table}.`;
    return Object.keys(ch.columns)
      .map(c => (c.startsWith(prefix) ? c.slice(prefix.length) : c))
      .map(c => back.get(c) || c);
  }

  /* -- Mesures -- */
  stats(l, c) {
    if (l.ts && !l.group) return this.series(l, c);
    if (l.group || l.limit !== null || l.limitBy || l.win) l = this.flush(l);
    l.order = [];
    const keys = this.keys(l, c.by);
    const cols = new Map();
    const grouped = c.by.length > 0;
    // Une mesure peut citer une clé par son nom : la clé l’emporte sur un champ du même nom
    for (const [n, k] of keys) l.cols.set(n, k);
    for (const it of c.items) {
      const name = it.as || it.text;
      const v = this.ex(it.e, l, { cond: it.where ? this.scalar(this.ex(it.where, l)) : null, grouped });
      cols.delete(name);
      const d = this.define(l, name, v, { force: true });
      l.aggs.add(d.ref);
      cols.set(name, d);
    }
    for (const [n, k] of keys) {
      cols.delete(n);
      cols.set(n, k);
    }
    l.cols = cols;
    l.open = false;
    l.group = [...keys.values()].map(k => k.ref);
    l.global = !keys.size;
    if (!c.items.length && !keys.size) unsupported(fr`STATS sans mesure ni regroupement`);
    return l;
  }
  keys(l, by) {
    const keys = new Map();
    for (const it of by) {
      const name = it.as || (it.e.t === 'field' ? it.e.v : it.e.t === 'name' ? this.identifier(it.e) : it.text);
      let v = this.ex(it.e, l);
      if (v.arr)
        v = V(`arrayJoin(if(empty(${v.sql}), [NULL], arrayMap(x -> toNullable(x), ${v.sql})))`, v.t, { nul: true });
      if (v.t === 'null') v = V("CAST(NULL, 'Nullable(String)')", 'string', { nul: true });
      keys.set(name, this.define(l, name, v));
    }
    return keys;
  }
  inline(l, c) {
    if (l.limit !== null || l.limitBy || l.win) l = this.flush(l);
    // Une clé de regroupement déjà posée par STATS se lit comme une valeur
    const keys = this.keys(l, c.by);
    const part = [...keys.values()].map(k => k.ref);
    const over = `OVER (${part.length ? `PARTITION BY ${part.join(', ')}` : ''})`;
    for (const it of c.items) {
      const name = it.as || it.text;
      const v = this.ex(it.e, l, { cond: it.where ? this.scalar(this.ex(it.where, l)) : null, grouped: false, over });
      l.cols.delete(name);
      l.cols.set(name, this.define(l, name, v, { force: true }));
    }
    // Comme Elasticsearch, les clés passent en dernier et l’emportent sur une colonne du même nom
    for (const [n, k] of keys) {
      l.cols.delete(n);
      l.cols.set(n, k);
    }
    return l;
  }
  call(n, layer, agg) {
    const name = n.fn ? this.identifier(n.fn).toLowerCase() : n.name;
    const A = AGG[name];
    if (A) {
      if (!agg) return unsupported(fr`la mesure ${name.toUpperCase()} hors de STATS`);
      return A(this, n.args, layer, agg, n);
    }
    const f = FN[name];
    if (!f) return unsupported(fr`la fonction ${name.toUpperCase()}`);
    const args = f.raw
      ? n.args
      : n.args.map(a => (f.arr ? this.ex(a, layer, agg) : this.scalar(this.ex(a, layer, agg))));
    const out = (f.fn || f)(this, args, layer, agg, n);
    if (!f.raw && args.some(a => a && a.win)) out.win = true;
    return out;
  }

  /* -- Séries temporelles (TS) -- */
  /*
   * TS … | STATS somme(taux(compteur)) BY hôte, tranche : une mesure par série d’abord, puis une mesure des séries.
   * Une série est une combinaison de dimensions ; ClickHouse ne les connaît pas, le profil de la table les liste.
   */
  dimensions() {
    const ch = this.ctx.cfg.clickhouse;
    const list = [].concat(ch.dimensions || []);
    if (list.length) return list.map(d => mapField(this.ctx, d));
    // Sans déclaration, les colonnes de texte courtes identifient la série
    if (hasSchema(this.ctx.cfg)) {
      const prefix = `${this.ctx.table}.`;
      const text = new Set(ch.text_fields || []);
      const cols = Object.entries(ch.columns)
        .map(([c, t]) => [c.startsWith(prefix) ? c.slice(prefix.length) : c, parseColumnType(t)])
        .filter(([c, t]) => t.kind === 'string' && !t.array && !text.has(c))
        .map(([c]) => c);
      this.assumed = true;
      return cols.map(chIdent);
    }
    // Sans schéma, une colonne _tsid est supposée : l’empreinte des dimensions, comme dans un index time series
    this.tsid = true;
    return ['_tsid'];
  }
  series(l, c) {
    // Aucune mesure : une liste de valeurs, sans calcul par série
    if (!c.items.length) {
      l.ts = false;
      return this.stats(l, c);
    }
    if (l.limit !== null || l.limitBy || l.win) unsupported(fr`TS suivi d’une limite avant STATS`);
    l.order = [];
    const dims = this.dimensions();
    // Elasticsearch ne lit que les documents qui portent au moins une des mesures citées : une série sans aucune valeur
    // dans une tranche n’y a pas de ligne
    const metrics = new Set();
    const cited = n => {
      if (!isObj(n)) return;
      // Une mesure compte quand la fonction d’agrégation la lit telle quelle : dans un CASE, elle est calculée avant
      const arg = n.t === 'call' ? n.args[0] : null;
      const direct = arg && arg.t === 'cast' && /histogram|tdigest/.test(arg.type) ? arg.a : arg;
      if (
        direct &&
        direct.t === 'field' &&
        // Un KEEP cite la colonne telle quelle ; un EVAL la calcule, et ce n’est plus la mesure
        (!l.cols.has(direct.v) || this.field(l, direct.v).sql === this.source(direct.v).sql) &&
        direct.v !== (this.opts.timeField || '@timestamp')
      ) {
        const v = this.field(l, direct.v);
        if (['int', 'float', 'any', 'hist'].includes(v.t) && !v.arr && !dims.includes(v.sql))
          metrics.add(v.t === 'hist' ? `notEmpty(tupleElement(${v.sql}, 1))` : `isNotNull(${v.sql})`);
      }
      if (n.t === 'call' && !AGG[n.name] && !n.fn && !hasAgg(n)) return;
      for (const x of [n.a, n.b, ...(n.args || []), ...(n.list || []), ...(n.items || [])]) cited(x);
    };
    // Une mesure que la suite n’emploie pas n’est pas calculée, et ne retient donc aucun document
    // et le filtre d’une mesure compte autant qu’elle
    const measured = n => {
      if (isObj(n) && n.t === 'field') cited({ t: 'call', name: 'max', args: [n] });
      else if (isObj(n))
        for (const x of [n.a, n.b, ...(n.args || []), ...(n.list || []), ...(n.items || [])]) measured(x);
    };
    for (const it of c.items)
      if (usedLater(it.as || it.text, this.rest)) {
        cited(it.e);
        measured(it.where);
      }
    if (metrics.size) {
      const all = [...metrics].filter(m => !l.where.includes(m));
      if (all.length === metrics.size) l.where.push(all.length > 1 ? `(${all.join(' OR ')})` : all[0]);
    }
    const inner = new Map();
    const pts = new Map();
    let rates = false;
    const keyCols = new Map();
    let bucket = null;
    // Clés : la tranche de temps, et ce que BY nomme, qui ne dépend que de la série
    const keyDefs = [];
    for (const it of c.by) {
      const name = it.as || (it.e.t === 'field' ? it.e.v : it.e.t === 'name' ? this.identifier(it.e) : it.text);
      const v = this.ex(it.e, l);
      const timed = !!v.spec;
      if (timed) {
        if (bucket) unsupported(fr`deux tranches de temps dans un même STATS`);
        bucket = this.define(l, name, v);
        bucket.spec = v.spec;
        keyCols.set(name, bucket);
      } else {
        const x = v.t === 'null' ? V("CAST(NULL, 'Nullable(String)')", 'string', { nul: true }) : v;
        const agg = x.arr ? V(`any(${x.sql})`, x.t, { arr: true }) : V(`any(${x.sql})`, x.t, { nul: x.nul });
        const d = this.define(l, name, agg, { force: true });
        keyDefs.push(d);
        keyCols.set(name, d);
      }
    }
    const time = this.source(this.opts.timeField || '@timestamp');
    // Mesure par série : une seule fois chacune, même citée plusieurs fois
    const per = (key, label, make) => {
      if (!inner.has(key)) {
        const v = make();
        const a = this.alias(label, l);
        l.defs.set(a, v.sql);
        inner.set(key, { ref: a, t: v.t, nul: v.nul, arr: v.arr });
      }
      const x = inner.get(key);
      return { t: 'ref', s: x.ref, value: V(x.ref, x.t, { nul: x.nul, arr: x.arr }) };
    };
    const condOf = w => (w ? this.scalar(this.ex(w, l)) : null);
    const rewrite = (n, w) => {
      if (!isObj(n)) return n;
      if (n.t === 'call' && OVER_TIME[n.name || '']) {
        const fn = OVER_TIME[n.name];
        if (n.args.length > (n.name === 'percentile_over_time' ? 2 : 1))
          unsupported(fr`la fenêtre glissante de ${n.name.toUpperCase()}`);
        const key = `${n.name}|${JSON.stringify(n.args.map(a => a.s))}|${w ? w.s : ''}`;
        const cond = condOf(w);
        if (fn.points) {
          rates = true;
          const v = this.scalar(this.ex(n.args[0], l));
          const k2 = `pts|${n.args[0].s}|${w ? w.s : ''}`;
          const p = per(k2, `points_${(n.args[0].v || 'x').split('.').pop()}`, () => {
            const ok = [v.nul ? `isNotNull(${v.sql})` : null, cond ? cond.sql : null].filter(Boolean);
            const pair = `(toUnixTimestamp64Milli(${this.ms(time)}), toFloat64(${v.nul ? `assumeNotNull(${v.sql})` : v.sql}))`;
            return V(
              `arraySort(${ok.length ? `groupArrayIf(${pair}, ${ok.join(' AND ')})` : `groupArray(${pair})`})`,
              'any',
              { arr: true }
            );
          });
          if (!pts.has(key)) {
            pts.set(key, {
              points: p.s,
              int: v.t === 'int',
              kind: n.name,
              label: `${n.name}_${(n.args[0].v || 'x').split('.').pop()}`,
              node: { t: 'ref', s: '', value: null }
            });
          }
          return pts.get(key).node;
        }
        return per(key, `${n.name}_${(n.args[0] && n.args[0].v ? n.args[0].v : 'x').split('.').pop()}`, () =>
          fn(this, n.args, l, { cond, grouped: true }, time)
        );
      }
      if (n.t === 'field' || (n.t === 'cast' && n.a.t === 'field')) {
        const h = this.ex(n, l);
        // Les histogrammes d’une série s’additionnent : leurs valeurs et leurs poids se suivent
        if (h.t === 'hist')
          return per(
            `hist|${n.s}|${w ? w.s : ''}`,
            `histo_${String(n.v || n.a.v)
              .split('.')
              .pop()}`,
            () => {
              const cond = condOf(w);
              const all = i =>
                `groupArrayArray${cond ? 'If' : ''}(tupleElement(${h.sql}, ${i})${cond ? `, ${cond.sql}` : ''})`;
              return V(`(${all(1)}, ${all(2)})`, 'hist');
            }
          );
      }
      if (n.t === 'field' || (n.t === 'cast' && n.a.t === 'field'))
        return per(
          `last|${n.s}|${w ? w.s : ''}`,
          `derniere_${String(n.v || n.a.v)
            .split('.')
            .pop()}`,
          () => OVER_TIME.last_over_time(this, [n], l, { cond: condOf(w), grouped: true }, time)
        );
      const out = Object.assign({}, n);
      for (const k of ['a', 'b']) if (isObj(n[k])) out[k] = rewrite(n[k], w);
      if (n.args) out.args = n.args.map((a, i) => (i && AGG[n.name] ? a : rewrite(a, w)));
      if (n.list) out.list = n.list.map(x => rewrite(x, w));
      return out;
    };
    const items = c.items.map(it => {
      const e = rewrite(it.e, it.where);
      if (!hasAgg(e)) unsupported(fr`une mesure de série sans mesure d’ensemble (${it.text})`);
      return { name: it.as || it.text, e };
    });
    // Première passe : une ligne par série et par tranche
    const serie = this.alias('serie', l);
    l.defs.set(serie, dims.length === 1 ? dims[0] : `(${dims.join(', ')})`);
    l.cols = new Map([
      ...(rates ? [['serie', { ref: serie, t: 'any' }]] : []),
      ...keyCols,
      ...[...inner].map(([k, x]) => [`\u0000${k}`, x])
    ]);
    l.open = false;
    l.group = [serie].concat(bucket ? [bucket.ref] : []);
    if (!l.cols.size) l.cols.set('serie', { ref: serie, t: 'any' });
    let s = this.flush(l, 'series');
    if (rates) s = this.rates(s, pts, serie, bucket);
    s.ts = false;
    // Seconde passe : la mesure des séries
    const cols = new Map();
    const keys = new Map();
    for (const [n, k] of keyCols) {
      const kv = s.cols.get(n);
      const v = V(kv.ref, kv.t, { nul: kv.nul, arr: kv.arr, col: true });
      keys.set(
        n,
        v.arr
          ? this.define(
              s,
              n,
              V(`arrayJoin(if(empty(${v.sql}), [NULL], arrayMap(x -> toNullable(x), ${v.sql})))`, v.t, { nul: true })
            )
          : Object.assign({}, k, { ref: kv.ref })
      );
    }
    for (const it of items) {
      const v = this.ex(it.e, s, { cond: null, grouped: keys.size > 0 });
      cols.delete(it.name);
      cols.set(it.name, this.define(s, it.name, v, { force: true }));
    }
    for (const [n, k] of keys) {
      cols.delete(n);
      cols.set(n, k);
    }
    s.cols = cols;
    s.open = false;
    s.group = [...keys.values()].map(k => k.ref);
    s.global = !keys.size;
    s.aggs = new Set([...cols].filter(([n]) => !keys.has(n)).map(([, c]) => c.ref));
    return s;
  }
  /*
   * RATE, INCREASE et DELTA d’une série dans une tranche, calculés comme Elasticsearch 9 : la hausse du compteur, remises à
   * zéro comprises. Sans tranche, entre le premier et le dernier point. Avec une tranche, la valeur aux deux bords est
   * interpolée avec la tranche voisine quand elle a des points, sinon extrapolée (règle de Prometheus).
   */
  rates(s, pts, serie, bucket) {
    const points = [...new Set([...pts.values()].map(x => x.points))];
    const state = new Map();
    const cols = new Map([...s.cols].filter(([, x]) => !points.includes(x.ref)));
    const keep = new Map(cols);
    for (const p of points) {
      const base = p.replace(/^`|`$/g, '').replace(/^points_/, '');
      const nm = x => this.alias(`${x}_${base}`, s);
      const a = { n: nm('n'), t1: nm('t1'), v1: nm('v1'), t2: nm('t2'), v2: nm('v2'), r: nm('remises') };
      const add = (k, sql) => {
        s.defs.set(a[k], sql);
        keep.set(`\u0000${a[k]}`, { ref: a[k], t: 'any' });
      };
      add('n', `length(${p})`);
      add('t1', `${p}[1].1 / 1000`);
      add('v1', `${p}[1].2`);
      add('t2', `${p}[-1].1 / 1000`);
      add('v2', `${p}[-1].2`);
      // Remise à zéro : la valeur d’avant la chute s’ajoute
      add('r', `arraySum(i -> if(${p}[i].2 > ${p}[i + 1].2, ${p}[i].2, 0), range(1, length(${p})))`);
      a.int = [...pts.values()].some(x => x.points === p && x.int);
      state.set(p, a);
    }
    s.cols = keep;
    s = this.flush(s, 'compteurs');
    if (bucket) {
      const spec = bucket.spec;
      const start = this.alias('debut', s);
      const end = this.alias('fin', s);
      const sec = spec.step ? `${spec.step} / 1000` : SECONDS[spec.unit] ? String(spec.n * SECONDS[spec.unit]) : null;
      const at = `toUnixTimestamp64Milli(toDateTime64(${bucket.ref}, 3)) / 1000`;
      s.defs.set(start, at);
      s.defs.set(
        end,
        sec ? `${start} + ${sec}` : `toUnixTimestamp(${bucket.ref} + toInterval${UNIT[spec.unit]}(${spec.n}))`
      );
      const bounds = [start, end];
      for (const p of points) {
        const a = state.get(p);
        const w = `OVER (PARTITION BY ${serie} ORDER BY ${bucket.ref} ROWS BETWEEN 1 PRECEDING AND 1 FOLLOWING)`;
        const near = (k, fn) => `${fn}(${a[k]}, 1) ${w}`;
        // La tranche voisine compte seulement si elle touche celle-ci
        const nb = x => this.alias(`${x}_${a.n.replace(/^`|`$/g, '').replace(/^n_/, '')}`, s);
        const prev = nb('avant');
        const next = nb('apres');
        s.defs.set(
          prev,
          `if(lagInFrame(toNullable(${start}), 1) ${w} = ${start} - (${end} - ${start}) AND ${near('n', 'lagInFrame')} > 0, (${near('t2', 'lagInFrame')}, ${near('v2', 'lagInFrame')}), NULL)`
        );
        s.defs.set(
          next,
          `if(leadInFrame(toNullable(${start}), 1) ${w} = ${end} AND ${near('n', 'leadInFrame')} > 0, (${near('t1', 'leadInFrame')}, ${near('v1', 'leadInFrame')}), NULL)`
        );
        a.prev = prev;
        a.next = next;
        s.cols.set(`\u0000${prev}`, { ref: prev, t: 'any' });
        s.cols.set(`\u0000${next}`, { ref: next, t: 'any' });
      }
      for (const b of bounds) s.cols.set(`\u0000${b}`, { ref: b, t: 'any' });
      s.win = true;
      s = this.flush(s, 'voisines');
      for (const x of pts.values()) x.sql = rateSQL(x.kind, state.get(x.points), start, end);
    } else for (const x of pts.values()) x.sql = rateSQL(x.kind, state.get(x.points), null, null);
    s.cols = new Map([...s.cols].filter(([n, x]) => cols.has(n) && x));
    for (const x of pts.values()) {
      const a = this.alias(x.label, s);
      s.defs.set(a, x.sql);
      s.cols.set(`\u0000${a}`, { ref: a, t: 'float', nul: true });
      x.node.value = V(a, 'float', { nul: true });
      x.node.s = a;
    }
    return this.flush(s, 'taux');
  }

  /* -- Texte découpé -- */
  extract(l, c) {
    const v = this.scalar(this.ex(c.e, l));
    const text = v.t === 'string' || v.t === 'any' ? v.sql : `toString(${v.sql})`;
    if (c.patterns.length > 1) unsupported(fr`plusieurs motifs GROK`);
    const pattern = c.patterns[0];
    const targets = [];
    let re;
    if (c.cmd === 'grok') {
      const typed = new Map();
      const src = pattern.replace(/%\{(\w+):([^:}]+):(\w+)\}/g, (m, p, f, t) => {
        typed.set(f, t);
        return `%{${p}:${f}}`;
      });
      const names = [];
      // Les noms à points (geo.city) ne sont pas des noms de groupe : ils sont numérotés
      const flat = src
        .replace(/%\{(\w+):([^:}]+)\}/g, (m, p, f) => `(?<g${names.push(f)}>%{${p}})`)
        .replace(/\(\?<(?!g\d+>)([\w.]+)>/g, (m, f) => `(?<g${names.push(f)}>`);
      re = grokRegex(flat, null).replace(/\(\?P<g(\d+)>/g, '(?P<g$1>');
      // Rang de chaque groupe nommé parmi tous les groupes capturants
      let rank = 0;
      re.replace(/\\.|\[(?:\\.|[^\]\\])*\]|\((\?P<g(\d+)>|\?)?/g, (m, open, i) => {
        if (m[0] !== '(') return m;
        if (!open) rank++;
        else if (i) targets.push({ name: names[i - 1], at: ++rank, type: typed.get(names[i - 1]) });
        return m;
      });
    } else {
      // %{a} · %{+a/2} (suite, à son rang) · %{?a} et %{} (ignorés) · %{*a} et %{&a} (le nom vient du texte)
      let n = 0;
      const parts = [];
      const plain = pattern.replace(/%\{([^}]*)\}/g, (m, body) => {
        const pad = body.endsWith('->') ? '->' : '';
        let k = pad ? body.slice(0, -2) : body;
        if (/^[*&]/.test(k)) unsupported(fr`une clé de DISSECT lue dans le texte`);
        if (k === '' || k[0] === '?') return m;
        const more = k[0] === '+';
        if (more) k = k.slice(1);
        const [, name, rank] = /^(.*?)(?:\/(\d+))?$/.exec(k);
        parts.push({ name, rank: rank ? +rank : null, id: `d${++n}` });
        return `%{d${n}${pad}}`;
      });
      for (const x of parts) x.sql = `extract(${text}, ${chStr(dissectRegex(plain, x.id, false).regex)})`;
      for (const name of new Set(parts.map(x => x.name))) {
        const own = parts.filter(x => x.name === name).sort((x, y) => (x.rank ?? -1) - (y.rank ?? -1));
        targets.push({
          name,
          sql: own.length > 1 ? `concat(${own.map(x => x.sql).join(`, ${chStr(c.sep || '')}, `)})` : own[0].sql
        });
      }
      // Rien ne correspond : aucune valeur, au lieu d’une chaîne vide
      const all = chStr(dissectRegex(plain, null, false).regex);
      for (const t of targets) t.sql = `if(match(${text}, ${all}), ${t.sql}, NULL)`;
    }
    let groups = null;
    if (c.cmd === 'grok') {
      groups = this.alias('morceaux', l);
      l.defs.set(groups, `extractGroups(${v.nul ? `assumeNotNull(${text})` : text}, ${chStr(re)})`);
    }
    const by = new Map();
    for (const t of targets) by.set(t.name, (by.get(t.name) || []).concat(t));
    for (const [name, list] of by) {
      const raw = groups ? `if(empty(${groups}), NULL, ${groups}[${list[0].at}])` : list[0].sql;
      const type = list[0].type;
      const sql =
        type === 'int' || type === 'long'
          ? `toInt64OrNull(${raw})`
          : type === 'float' || type === 'double'
            ? `toFloat64OrNull(${raw})`
            : raw;
      l.cols.delete(name);
      l.cols.set(
        name,
        this.define(l, name, V(sql, type ? (/int|long/.test(type) ? 'int' : 'float') : 'string', { nul: true }))
      );
    }
    return l;
  }
  // Navigateur et système, reconnus par leurs marques dans l’en-tête : les familles les plus courantes
  userAgent(l, c) {
    const v = this.scalar(this.ex(c.e, l));
    const ua = v.sql;
    this.ctx.stats.approx++;
    this.ctx.notes.add(
      'info',
      fr`USER_AGENT approché`,
      fr`Elasticsearch lit l’en-tête avec la base de ua-parser ; la traduction reconnaît les navigateurs et les systèmes courants par leurs marques. Pour une base complète, chargez ua-parser dans un dictionnaire regexp_tree de ClickHouse.`
    );
    const pick = list =>
      `multiIf(${list.map(([re, name]) => `match(${ua}, ${chStr(re)}), ${chStr(name)}`).join(', ')}, isNull(${ua}), NULL, 'Other')`;
    const version = list =>
      `multiIf(${list.map(([re, , at]) => `match(${ua}, ${chStr(re)}), extract(${ua}, ${chStr(at)})`).join(', ')}, NULL)`;
    const out = {
      name: V(pick(UA_BROWSER), 'string', { nul: v.nul }),
      version: V(version(UA_BROWSER.filter(x => x[2])), 'string', { nul: true }),
      'os.name': V(pick(UA_OS), 'string', { nul: v.nul }),
      'os.version': V(version(UA_OS.filter(x => x[2])), 'string', { nul: true }),
      'device.name': V(pick(UA_DEVICE), 'string', { nul: v.nul })
    };
    for (const [k, x] of Object.entries(out)) {
      const name = `${c.prefix}.${k}`;
      l.cols.set(name, this.define(l, name, x));
    }
    return l;
  }

  /* -- Plusieurs branches, jointures -- */
  fork(l, c) {
    // TS : chaque branche calcule ses séries depuis la table ; ailleurs, elles partent d’une étape commune
    const series = l.ts && !l.group && l.limit === null && !l.limitBy && !l.win;
    const base = series ? l : this.flush(l, 'commun');
    const parts = c.branches.map(steps => {
      let b = new Layer(this, base.from, new Map(base.cols), base.open);
      b.dropped = new Set(base.dropped);
      if (series)
        Object.assign(b, {
          ts: true,
          source: true,
          where: [...base.where],
          defs: new Map(base.defs),
          names: new Set(base.names)
        });
      for (const s of steps) b = this.step(b, s);
      return b;
    });
    return this.union(parts, '_fork');
  }
  union(parts, mark) {
    const names = [...new Set(parts.flatMap(b => [...b.cols.keys()]))];
    const open = parts.every(b => b.open);
    if (!open && parts.some(b => b.open)) unsupported(fr`des branches dont une seule choisit ses colonnes`);
    const cols = new Map();
    const alias = new Map();
    for (const n of names) {
      const seen = parts.map(b => b.cols.get(n)).filter(Boolean);
      const a = this.alias(n, null);
      alias.set(n, a);
      cols.set(n, {
        ref: a,
        t: (seen.find(x => x.t !== 'null') || seen[0]).t,
        nul: seen.length < parts.length || seen.some(x => x.nul),
        arr: seen.some(x => x.arr)
      });
    }
    const m = mark ? this.alias(mark, null) : null;
    // Une branche qui ne garde aucune mesure rend quand même une ligne, pas une par document
    const bare = parts.some(b => b.global && !names.some(n => b.cols.has(n) && b.aggs.has(b.cols.get(n).ref)));
    const lines = bare ? this.alias('lignes', null) : null;
    const sql = parts.map((b, i) => {
      const select = [
        ...(open ? ['*'] : []),
        ...names.map(n => {
          const x = b.cols.get(n);
          return `${x ? (b.defs.has(x.ref) ? b.defs.get(x.ref) : x.ref) : 'NULL'} AS ${alias.get(n)}`;
        }),
        ...(m ? [`${chStr(`fork${i + 1}`)} AS ${m}`] : [])
      ];
      // Une valeur affichée sous un autre nom reste citable sous le sien
      if (bare) select.push(`${b.global ? 'count()' : 'toUInt64(1)'} AS ${lines}`);
      return this.render(b, select, this.hidden(b, new Set(), select));
    });
    if (m) cols.set(mark, { ref: m, t: 'string' });
    const next = new Layer(
      this,
      this.cte(mark ? 'branches' : 'reunion', sql.map(s => `(\n${indent(s, '    ')}\n)`).join('\nUNION ALL\n')),
      cols,
      open
    );
    return next;
  }
  join(l, c) {
    if (!c.on.every(e => e.t === 'field')) unsupported(fr`une jointure sur une condition`);
    const { table } = resolveTable({ cfg: this.ctx.cfg0, notes: this.ctx.notes }, c.index);
    let ch = {};
    try {
      ch = tableConfig(this.ctx.cfg0, table).clickhouse;
    } catch {
      /* préréglage inconnu : la table de référence se lit sans schéma */
    }
    const columns =
      isObj((ch.tables || {})[table]) && isObj(ch.tables[table].columns) ? ch.tables[table].columns : null;
    const base = this.flush(l);
    const keys = c.on.map(e => e.v);
    // Sans schéma, les seuls champs connus de la table de référence sont ceux que la suite de la requête cite
    const later = columns ? Object.keys(columns).filter(n => !keys.includes(n)) : null;
    const on = keys.map(k => `g.${this.field(base, k).sql} = d.${chIdent(k)}`);
    if (!later) {
      this.ctx.stats.approx++;
      this.ctx.notes.add(
        'warn',
        fr`LOOKUP JOIN sans schéma`,
        fr`Les colonnes de ${table}, chargée avec les documents de l’index ${c.index}, ne sont pas connues : toutes sont ajoutées. Un champ présent des deux côtés est ambigu ; déclarez clickhouse.tables.${table}.columns pour que celui de la table de référence l’emporte, comme dans ES|QL.`
      );
      if (!base.open)
        unsupported(fr`LOOKUP JOIN sans le schéma de la table de référence (clickhouse.tables.${table}.columns)`);
      const all = sqlSelect({
        select: ['g.*', `d.* EXCEPT (${keys.map(k => quoted(this.field(base, k).sql)).join(', ')})`],
        from: `${base.from} AS g\nLEFT JOIN ${table} AS d ON ${on.join(' AND ')}`,
        settings: ['join_use_nulls = 1']
      });
      const open = new Layer(this, this.cte('jointe', all), new Map(base.cols), true);
      open.dropped = new Set(base.dropped);
      open.inner = new Set(base.inner || []);
      return open;
    }
    const out = new Map();
    const select = [];
    if (base.open) {
      const twice = later.filter(n => this.known(n) !== null && this.isColumn(chIdent(n)));
      select.push(twice.length ? `g.* EXCEPT (${twice.map(n => quoted(this.known(n))).join(', ')})` : 'g.*');
    }
    for (const [n, x] of base.cols) {
      if (later.includes(n)) continue;
      out.set(n, x);
      if (!base.open) select.push(`g.${x.ref} AS ${label(bareName(x.ref))}`);
    }
    for (const n of later) {
      const t = parseColumnType(columns[n]);
      const a = this.alias(n, base);
      select.push(`d.${chIdent(n)} AS ${a}`);
      out.set(n, {
        ref: a,
        t: { int: 'int', float: 'float', string: 'string', date: 'date', bool: 'bool' }[t.kind] || 'any',
        nul: !t.array,
        arr: t.array
      });
    }
    this.ctx.notes.add(
      'info',
      'LOOKUP JOIN',
      fr`La table de référence ${table} remplace l’index ${c.index} : chargez-y ses documents.`
    );
    const sql = sqlSelect({
      select,
      from: `${base.from} AS g\nLEFT JOIN ${table} AS d ON ${on.join(' AND ')}`,
      settings: ['join_use_nulls = 1']
    });
    const next = new Layer(this, this.cte('jointe', sql), out, base.open);
    next.dropped = new Set(base.dropped);
    next.inner = new Set([...(base.inner || []), ...[...out.values()].map(x => x.ref).filter(r => !this.isColumn(r))]);
    return next;
  }

  /* -- Le SELECT final -- */
  finishLayer(l) {
    return l;
  }
  finish(l, last) {
    if (last) {
      if (l.ts && !l.order.length && !l.group)
        l.order = [this.sortKey(l, { e: { t: 'field', v: this.opts.timeField || '@timestamp' }, dir: 'desc' })];
      if (l.limit === null) l.limit = 1000;
      this.kept = l.limit;
      if (this.opts.peers) l.limit = PEER_ROWS;
    }
    // Un nom affiché que ce SELECT lit déjà pour autre chose : une étape de plus pose les noms
    const want = new Map(
      [...l.cols].filter(([, c]) => !c.star).map(([n, c]) => [label(n), bareName(c.ref) === n ? label(n) : c.ref])
    );
    const read = r => l.names.has(r) || l.names.has(bareName(r)) || l.defs.has(r) || this.isColumn(r);
    const clash = [...want].some(([w, ref]) => w !== ref && read(w));
    const bare =
      l.global &&
      ![...l.cols.values()].some(
        c => l.aggs.has(c.ref) || [...l.aggs].some(a => tokens(l.defs.get(c.ref) || '').has(a))
      );
    if (clash || bare) {
      const { limit, order } = l;
      const free = new Set([...want].filter(([w, ref]) => w !== ref).map(([w]) => w));
      l = this.flush(l, 'etape', free);
      if (order.length) l.limit = limit;
      else l.order = [];
    }
    const select = [];
    if (l.open) {
      const redone = clash ? [...want].filter(([w, ref]) => w !== ref).map(([w]) => w) : [];
      const inner = [...(l.inner || [])].filter(r => ![...l.cols].some(([n, c]) => c.ref === r && label(n) === r));
      // Un champ rangé sous un autre nom de colonne (@timestamp → timestamp) garde le sien dans le résultat
      const known = last && l.source ? this.sourceFields() : null;
      const moved = known
        ? known.filter(n => !l.cols.has(n) && !l.dropped.has(n) && this.known(n) !== n && this.known(n))
        : [];
      const out = [
        ...new Set([
          ...redone,
          ...inner,
          ...[...l.dropped].map(n => this.known(n)).filter(Boolean),
          ...moved.map(n => this.known(n))
        ])
      ];
      select.push(out.length ? `* EXCEPT (${out.map(quoted).join(', ')})` : '*');
      for (const n of moved) select.push(`${chIdent(this.known(n))} AS ${label(n)}`);
    }
    const shown = new Set();
    // Une comparaison vaut 1 ou 0 dans ClickHouse : au résultat, un booléen s’affiche true ou false, comme dans ES|QL
    const said = (sql, c) =>
      last && c.t === 'bool' && !c.arr && !c.col && !/^to_?bool\(/i.test(sql) ? `toBool(${sql})` : sql;
    for (const [n, c] of l.cols) {
      const w = label(n);
      if (c.star) select.push(c.ref);
      else if (bareName(c.ref) === n) {
        shown.add(c.ref);
        // Déjà dans « * »
        if (l.defs.has(c.ref)) select.push(`${said(l.defs.get(c.ref), c)} AS ${w}`);
        else if (!l.open) select.push(said(c.ref, c) === c.ref ? c.ref : `${said(c.ref, c)} AS ${w}`);
      } else select.push(`${said(c.ref, c)} AS ${w}`);
    }
    this.columns = [...l.cols].map(([n, c]) => ({ name: n, type: c.t, array: !!c.arr }));
    this.last = l;
    // Rang de chaque ligne dans l’ordre demandé, sans la coupe : de quoi reconnaître les ex æquo
    if (last && this.opts.peers)
      select.push(
        `${l.order.length ? `dense_rank() OVER (ORDER BY ${l.order.map(o => o.ref + o.way).join(', ')})` : '1'} AS ${PEER}`
      );
    return this.render(l, select.length ? select : ['1'], this.hidden(l, shown, select));
  }
  known(name) {
    const type = fieldType(this.ctx, name);
    return type || !this.ctx.schema ? mapField(this.ctx, name) : null;
  }
}

/* ---------- Calcul d’un taux ---------- */
function rateSQL(kind, a, start, end) {
  if (kind === 'delta') {
    const inc = `${a.v2} - ${a.v1}`;
    if (!start) return `if(${a.n} < 2, NULL, ${inc})`;
    // DELTA d’une jauge : la différence, prolongée jusqu’aux bords de la tranche s’ils sont proches des points
    const every = `((${a.t2} - ${a.t1}) / ${a.n})`;
    const gap = d => `if(${d} > ${every} * 1.1, ${every} / 2, ${d})`;
    // Elasticsearch calcule la pente en entiers quand la mesure est entière, par milliseconde : elle y vaut presque toujours zéro
    const slope = a.int
      ? `intDiv(toInt64(${inc}), toInt64((${a.t2} - ${a.t1}) * 1000)) * 1000`
      : `(${inc}) / (${a.t2} - ${a.t1})`;
    return `if(${a.n} < 2 OR ${a.t2} = ${a.t1}, NULL, ${inc} + ${slope} * (${gap(`(${a.t1} - ${start})`)} + ${gap(`(${end} - ${a.t2})`)}))`;
  }
  const over = kind === 'increase' ? '' : null;
  if (!start) {
    const up = `${a.v2} + ${a.r} - ${a.v1}`;
    return over === '' ? `if(${a.n} < 2, NULL, ${up})` : `if(${a.n} < 2, NULL, (${up}) / (${a.t2} - ${a.t1}))`;
  }
  const mean = `((${a.t2} - ${a.t1}) / ${a.n})`;
  const slope = `((${a.v2} + ${a.r} - ${a.v1}) / (${a.t2} - ${a.t1}))`;
  const gap = d => `if(${d} > ${mean} * 1.1, ${mean} / 2, ${d})`;
  const jump = (x, y) => `if(${y} >= ${x}, ${y} - ${x}, ${y})`;
  // Valeur au début : interpolée avec la tranche d’avant, extrapolée, ou celle du seul point
  const P1 = `${a.prev}.1`;
  const V1 = `${a.prev}.2`;
  const N1 = `${a.next}.1`;
  const N2 = `${a.next}.2`;
  const first = `multiIf(isNotNull(${P1}), if(${a.v1} >= ${V1}, ${V1}, 0) + ${jump(V1, a.v1)} / (${a.t1} - ${P1}) * (${start} - ${P1}), ${a.n} = 1, ${a.v1}, ${a.t1} > ${start}, greatest(0, ${a.v1} - ${gap(`(${a.t1} - ${start})`)} * ${slope}), ${a.v1})`;
  const last = `multiIf(isNotNull(${N1}), ${a.v2} + ${jump(a.v2, N2)} / (${N1} - ${a.t2}) * (${end} - ${a.t2}) + ${a.r}, ${a.n} = 1, ${a.v2} + ${a.r}, ${end} > ${a.t2}, ${a.v2} + ${a.r} + ${gap(`(${end} - ${a.t2})`)} * ${slope}, ${a.v2} + ${a.r})`;
  const from = `if(isNull(${P1}) AND ${a.n} = 1, ${a.t1}, ${start})`;
  const to = `if(isNull(${N1}) AND ${a.n} = 1, ${a.t2}, ${end})`;
  // Aucun point dans la tranche : pas de taux
  if (over === '')
    return `multiIf(${a.n} = 0, NULL, ${to} = ${from}, if(${a.n} = 1 AND isNotNull(${P1}), 0, NULL), ${last} - ${first})`;
  return `multiIf(${a.n} = 0, NULL, ${to} = ${from}, if(${a.n} = 1 AND isNotNull(${P1}), ${jump(V1, a.v1)} / (${a.t1} - ${P1}), NULL), (${last} - ${first}) / nullIf(${to} - ${from}, 0))`;
}

/* ---------- Mesures ---------- */
// Étapes qui rendent chaque ligne telle qu’elle arrive
const ROWWISE = new Set(['keep', 'drop', 'rename', 'eval', 'limit']);
const sortedBefore = (commands, i) => {
  for (let k = i - 1; k >= 0; k--) {
    if (commands[k].cmd === 'sort') return true;
    if (!ROWWISE.has(commands[k].cmd) && commands[k].cmd !== 'where') return false;
  }
  return false;
};
/** Une colonne sert-elle encore ? Un STATS ou un KEEP qui ne la nomme pas l’abandonne. */
function usedLater(name, rest) {
  for (const c of rest || []) {
    const text = JSON.stringify(c);
    if (text.includes(JSON.stringify(name)) || (/^(keep|drop)$/.test(c.cmd) && text.includes('*')) || c.cmd === 'fork')
      return true;
    if (c.cmd === 'stats' || c.cmd === 'keep') return false;
  }
  return true;
}
// Un entier qui rejoint un nombre d’un autre type dans la même colonne ; un littéral, lui, se convertit seul
const numeric = (x, to) => (x.dec || (x.t === 'int' && !/^-?\d+$/.test(x.sql)) ? `${to}(${x.sql})` : x.sql);
const hasAgg = n =>
  isObj(n) &&
  ((n.t === 'call' && (!!AGG[n.name] || !!n.fn)) ||
    ['a', 'b'].some(k => hasAgg(n[k])) ||
    (n.args || []).some(hasAgg) ||
    (n.list || []).some(hasAgg));
/*
 * Une mesure ClickHouse : combinateur If pour le filtre, OrNull quand le groupe peut n’avoir aucune valeur (ES|QL rend
 * alors NULL, ClickHouse zéro), Array pour un champ multivalué, OVER pour INLINE STATS.
 */
function aggSQL(q, fn, args, v, agg, o) {
  o = o || {};
  const [, name, params] = /^(\w+)(\(.*\))?$/.exec(fn);
  let f = name;
  const list = args.slice();
  // Tableaux tous vides : aucune valeur, donc NULL et non zéro
  if (v && v.arr) f += o.zero ? 'Array' : 'OrNullArray';
  if (agg.cond) {
    f += 'If';
    list.push(agg.cond.sql);
  }
  const empty = !o.zero && (agg.cond || (!agg.grouped && !(v && v.nul && !v.arr)) || (v && v.arr));
  if (empty && !(v && v.arr)) f += 'OrNull';
  const nul = !o.zero && (!!empty || !!(v && v.nul));
  return V(`${f}${params || ''}(${list.join(', ')})${agg.over ? ` ${agg.over}` : ''}`, o.t || (v ? v.t : 'int'), {
    nul,
    win: !!agg.over,
    arr: !!o.arr,
    dec: !!(v && v.dec) && /^(sum|min|max|any)/.test(name)
  });
}
const arg = (q, n, l) => q.ex(n, l);
// Longitude (1) ou latitude (2) d’une position : la colonne Point quand elle est à portée, sinon son texte WKT
const lonOf = (v, i) =>
  v.point
    ? `if(${v.point} != (0, 0), ${v.point}.${i}, NULL)`
    : `toFloat64OrNull(extract(ifNull(${v.sql}, ''), '^POINT .${i === 1 ? '(\\\\S+) ' : '\\\\S+ ([^)]+)'}'))`;
// Mesures d’un histogramme : chaque valeur compte autant que son poids
const HIST = {
  count: (x, c) => [`arraySum(${c})`, 'sum'],
  sum: (x, c) => [`arraySum((v, n) -> v * n, ${x}, ${c})`, 'sum'],
  min: x => [`arrayMin(${x})`, 'min'],
  max: x => [`arrayMax(${x})`, 'max']
};
function histAgg(q, fn, v, agg) {
  const [x, c] = [`tupleElement(${v.sql}, 1)`, `tupleElement(${v.sql}, 2)`];
  const cond = Object.assign({}, agg, { cond: agg.cond || null });
  if (/^quantileTDigest/.test(fn)) {
    const p = /\(.*\)$/.exec(fn)[0];
    const some = agg.cond ? 'If' : '';
    const sql = `quantileExactWeightedInterpolatedArray${some}${p}(${x}, ${c}${agg.cond ? `, ${agg.cond.sql}` : ''})`;
    return V(`nanToNull(${sql})`.replace(/^nanToNull\((.*)\)$/s, 'if(isNaN($1), NULL, $1)'), 'float', { nul: true });
  }
  if (fn === 'avg') {
    const [n, d] = ['sum', 'count'].map(
      k => aggSQL(q, HIST[k](x, c)[1], [HIST[k](x, c)[0]], null, cond, { zero: true, t: 'float' }).sql
    );
    return V(`${n} / nullIf(${d}, 0)`, 'float', { nul: true, p: P.mul });
  }
  const h = HIST[fn];
  if (!h) return unsupported(fr`la mesure ${fn} d’un histogramme`);
  const [e, f] = h(x, c);
  return aggSQL(q, f, [e], V(e, fn === 'count' ? 'int' : 'float'), cond, { zero: fn === 'count' });
}
const simple = (fn, o) => (q, a, l, agg) => {
  const v = arg(q, a[0], l);
  if (v.t === 'null') return NULL();
  if (v.t === 'hist') return histAgg(q, fn, v, agg);
  return aggSQL(q, fn, [v.sql], v, agg, typeof o === 'function' ? o(v) : o);
};
const pct = (q, n) => {
  const v = Number(n.t === 'num' ? n.v : NaN);
  if (!Number.isFinite(v)) unsupported(fr`un centile calculé`);
  return +(v / 100).toPrecision(12);
};
const AGG = {
  count: (q, a, l, agg) => {
    if (!a.length || a[0].t === 'star' || a[0].t === 'num' || a[0].t === 'str' || a[0].t === 'bool')
      return aggSQL(q, 'count', [], null, agg, { zero: true });
    const v = arg(q, a[0], l);
    if (v.t === 'null') return V('0', 'int');
    if (v.t === 'hist') return histAgg(q, 'count', v, agg);
    if (v.arr) return aggSQL(q, 'sum', [`length(${v.sql})`], null, agg, { zero: true });
    return aggSQL(q, 'count', v.nul ? [v.sql] : [], null, agg, { zero: true });
  },
  count_distinct: (q, a, l, agg) => {
    const v = arg(q, a[0], l);
    if (v.t === 'null') return V('0', 'int');
    return aggSQL(q, 'uniqExact', [v.sql], v, agg, { zero: true, t: 'int' });
  },
  sum: simple('sum'),
  avg: simple('avg', { t: 'float' }),
  min: simple('min'),
  max: simple('max'),
  std_dev: simple('stddevPop', { t: 'float' }),
  variance: simple('varPop', { t: 'float' }),
  median: simple('quantileTDigest(0.5)', { t: 'float' }),
  // Centre de positions : moyenne des longitudes et des latitudes, comme Elasticsearch
  st_centroid_agg: (q, a, l, agg) => {
    const v = arg(q, a[0], l);
    if (v.t !== 'geo') unsupported(fr`ST_CENTROID_AGG sur un champ dont la colonne n’est pas un Point`);
    const [x, y] = [lonOf(v, 1), lonOf(v, 2)].map(s => aggSQL(q, 'avg', [s], null, agg, { t: 'float' }).sql);
    return V(`if(isFinite(${x}), concat('POINT (', toString(${x}), ' ', toString(${y}), ')'), NULL)`, 'geo', {
      nul: true
    });
  },
  percentile: (q, a, l, agg) => simple(`quantileTDigest(${pct(q, a[1])})`, { t: 'float' })(q, a, l, agg),
  sample: (q, a, l, agg) => {
    const v = arg(q, a[0], l);
    if (v.t === 'null') return NULL();
    const n = a[1] && a[1].t === 'num' ? Number(a[1].v) : 1;
    if (n === 1) return aggSQL(q, 'any', [v.sql], v, agg);
    return aggSQL(q, `groupArraySample(${n})`, [v.sql], v, agg, { zero: true, arr: true });
  },
  values: (q, a, l, agg) => {
    const v = arg(q, a[0], l);
    if (v.t === 'null') return NULL();
    const o = aggSQL(q, 'groupUniqArray', [v.sql], v, agg, { zero: true, arr: true });
    return V(`arraySort(${o.sql})`, v.t, { arr: true, win: o.win });
  },
  top: (q, a, l, agg) => {
    const v = arg(q, a[0], l);
    if (a.length > 3) unsupported(fr`TOP qui rend un autre champ`);
    const n = chInt(a[1].v, 'TOP');
    const desc = !!a[2] && String(a[2].v).toLowerCase() === 'desc';
    const o = aggSQL(q, 'groupArray', [v.sql], v, agg, { zero: true, arr: true });
    return V(`arraySlice(${desc ? 'arrayReverseSort' : 'arraySort'}(${o.sql}), 1, ${n})`, v.t, {
      arr: true,
      win: o.win
    });
  },
  last: (q, a, l, agg) => byTime('argMax', q, a, l, agg),
  first: (q, a, l, agg) => byTime('argMin', q, a, l, agg),
  latest: (q, a, l, agg) => byTime('argMax', q, a, l, agg),
  earliest: (q, a, l, agg) => byTime('argMin', q, a, l, agg),
  present: (q, a, l, agg) => {
    const v = AGG.count(q, a, l, agg);
    return V(`${v.sql} > 0`, 'bool', { p: P.cmp, win: v.win });
  },
  absent: (q, a, l, agg) => {
    const v = AGG.count(q, a, l, agg);
    return V(`${v.sql} = 0`, 'bool', { p: P.cmp, win: v.win });
  },
  weighted_avg: (q, a, l, agg) => {
    const v = arg(q, a[0], l);
    const w = arg(q, a[1], l);
    return aggSQL(q, 'sum', [`${wrap(v, P.mul)} * ${wrap(w, P.neg)}`], V('', 'float', { nul: v.nul || w.nul }), agg, {
      t: 'float'
    }).sql
      ? V(
          `${aggSQL(q, 'sum', [`${wrap(v, P.mul)} * ${wrap(w, P.neg)}`], V('', 'float', { nul: v.nul || w.nul }), agg, { t: 'float' }).sql} / ${aggSQL(q, 'sum', [w.sql], w, agg, { t: 'float' }).sql}`,
          'float',
          { nul: true, p: P.mul }
        )
      : NULL();
  }
};
function byTime(fn, q, a, l, agg) {
  const v = arg(q, a[0], l);
  const t = a[1] ? arg(q, a[1], l) : q.source(q.opts.timeField || '@timestamp');
  if (v.t === 'null') return NULL();
  // LAST et FIRST lisent un document, null compris ; argMax sauterait les NULL, sauf rangés dans un tuple
  if (v.nul && !v.arr) {
    const o = aggSQL(q, fn, [`tuple(${v.sql})`, t.sql], V('', v.t), agg, { zero: true });
    return V(`${o.sql}.1`, v.t, { nul: true, win: o.win });
  }
  const x = v.arr ? V(v.sql, v.t, { arr: false }) : v;
  return aggSQL(q, fn, [x.sql, t.sql], V('', v.t, { nul: v.nul || t.nul }), agg, { arr: v.arr });
}
const edge = (fn, q, a, l, agg, time) => {
  const v = q.ex(a[0], l);
  if (v.t === 'null') return NULL();
  return aggSQL(q, fn, [v.sql, time.sql], v.arr ? V('', v.t) : v, agg, { arr: v.arr });
};
// Mesures d’une série dans une tranche
const OVER_TIME = {
  last_over_time: (q, a, l, agg, time) => edge('argMax', q, a, l, agg, time),
  first_over_time: (q, a, l, agg, time) => edge('argMin', q, a, l, agg, time),
  avg_over_time: (q, a, l, agg) => AGG.avg(q, a, l, agg),
  sum_over_time: (q, a, l, agg) => AGG.sum(q, a, l, agg),
  min_over_time: (q, a, l, agg) => AGG.min(q, a, l, agg),
  max_over_time: (q, a, l, agg) => AGG.max(q, a, l, agg),
  count_over_time: (q, a, l, agg) => AGG.count(q, a, l, agg),
  count_distinct_over_time: (q, a, l, agg) => AGG.count_distinct(q, a, l, agg),
  stddev_over_time: (q, a, l, agg) => AGG.std_dev(q, a, l, agg),
  variance_over_time: (q, a, l, agg) => AGG.variance(q, a, l, agg),
  percentile_over_time: (q, a, l, agg) => AGG.percentile(q, a, l, agg),
  present_over_time: (q, a, l, agg) => AGG.present(q, a, l, agg),
  rate: { points: true },
  increase: { points: true },
  delta: { points: true }
};

/* ---------- Fonctions ---------- */
const nulOf = a => ({ nul: a.some(x => x.nul), win: a.some(x => x.win) });
const f1 = (fn, t) => (q, a) =>
  a.some(x => x.t === 'null') ? NULL() : V(`${fn}(${a.map(x => x.sql).join(', ')})`, t || a[0].t, nulOf(a));
const str = (q, v) => (v.t === 'string' || v.t === 'any' ? v : q.text(v));
const s1 = (fn, t) => (q, a) => f1(fn, t || 'string')(q, [str(q, a[0]), ...a.slice(1)]);
const merge = list => {
  const ts = new Set(list.map(x => x.t).filter(t => t !== 'null'));
  if (ts.size === 1) return [...ts][0];
  if (ts.has('float') && [...ts].every(t => t === 'float' || t === 'int')) return 'float';
  return ts.size ? 'any' : 'null';
};
const mvOrNull = (sql, t) => ({
  arr: true,
  fn: (q, a) => {
    const x = q.array(a[0]).sql;
    return V(`if(empty(${x}), NULL, ${sql(x)})`, t || a[0].t, { nul: true });
  }
});
const FN = {
  // Conditions
  case: {
    arr: true,
    fn: (q, a) => {
      const pairs = [];
      const vals = [];
      for (let i = 0; i + 1 < a.length; i += 2) {
        pairs.push([q.scalar(a[i]), a[i + 1]]);
        vals.push(a[i + 1]);
      }
      const other = a.length % 2 ? a[a.length - 1] : NULL();
      vals.push(other);
      const t = merge(vals);
      const arr = vals.some(x => x.arr);
      // Un nombre signé et un compte n’ont pas de type commun dans ClickHouse : tous passent en Int64
      const signed =
        t === 'int' &&
        !arr &&
        vals.some(x => /(^|[\s(])-/.test(x.sql)) &&
        vals.some(x => /[a-z]/i.test(x.sql) && x.t === 'int');
      const put = x =>
        arr ? q.array(x).sql : signed ? numeric(x, 'toInt64') : t === 'float' ? numeric(x, 'toFloat64') : x.sql;
      const sql =
        pairs.length === 1
          ? `if(${pairs[0][0].sql}, ${put(vals[0])}, ${put(other)})`
          : `multiIf(${pairs.map(([c, v]) => `${c.sql}, ${put(v)}`).join(', ')}, ${put(other)})`;
      return V(sql, t, { nul: !arr && vals.some(x => x.nul), arr, win: a.some(x => x.win) });
    }
  },
  coalesce: {
    arr: true,
    fn: (q, a) => {
      const list = a.filter(x => x.t !== 'null');
      if (!list.length) return NULL();
      if (list.some(x => x.arr)) {
        const arrs = list.map(x => q.array(x).sql);
        const last = arrs.pop();
        return V(
          arrs.length ? `multiIf(${arrs.map(x => `notEmpty(${x}), ${x}`).join(', ')}, ${last})` : last,
          merge(list),
          { arr: true }
        );
      }
      const cut = list.findIndex(x => !x.nul);
      const use = cut < 0 ? list : list.slice(0, cut + 1);
      if (use.length === 1) return use[0];
      const t = merge(list);
      const sqls = use.map(x => (t === 'float' ? numeric(x, 'toFloat64') : x.sql)).join(', ');
      return V(use.length === 2 ? `ifNull(${sqls})` : `coalesce(${sqls})`, t, {
        nul: cut < 0,
        win: use.some(x => x.win)
      });
    }
  },
  nullif: (q, a) => V(`nullIf(${a[0].sql}, ${a[1].sql})`, a[0].t, { nul: true }),
  greatest: (q, a) => f1('greatest', merge(a))(q, a),
  least: (q, a) => f1('least', merge(a))(q, a),
  // Nombres
  abs: f1('abs'),
  ceil: (q, a) => (a[0].t === 'int' ? a[0] : f1('ceil')(q, a)),
  floor: (q, a) => (a[0].t === 'int' ? a[0] : f1('floor')(q, a)),
  round: (q, a) => {
    if (a[0].t === 'int' && (!a[1] || Number(a[1].sql) >= 0)) return a[0];
    // ES|QL arrondit la demie en s’éloignant de zéro, ClickHouse au pair le plus proche
    const n = a[1] ? Number(a[1].sql) : 0;
    if (!Number.isFinite(n)) unsupported(fr`un arrondi à un nombre de décimales calculé`);
    const k = 10 ** n;
    const x = a[0];
    const m = n ? `${wrap(x, P.mul)} * ${k}` : x.sql;
    return V(
      n ? `sign(${x.sql}) * floor(abs(${m}) + 0.5) / ${k}` : `sign(${x.sql}) * floor(abs(${x.sql}) + 0.5)`,
      x.t === 'any' ? 'float' : x.t,
      { nul: x.nul, p: P.mul, win: x.win }
    );
  },
  round_to: (q, a) => {
    const pts = a.slice(1);
    return V(
      `multiIf(${pts
        .slice(1)
        .map((p, i) => `${wrap(a[0], P.add)} < ${p.sql}, ${pts[i].sql}`)
        .join(', ')}, ${pts[pts.length - 1].sql})`,
      pts[0].t,
      { nul: a[0].nul }
    );
  },
  pow: f1('pow', 'float'),
  sqrt: f1('sqrt', 'float'),
  cbrt: f1('cbrt', 'float'),
  exp: f1('exp', 'float'),
  log: (q, a) =>
    a.length > 1
      ? V(`log(${a[1].sql}) / log(${a[0].sql})`, 'float', Object.assign({ p: P.mul }, nulOf(a)))
      : f1('log', 'float')(q, a),
  log10: f1('log10', 'float'),
  signum: f1('sign', 'float'),
  sin: f1('sin', 'float'),
  cos: f1('cos', 'float'),
  tan: f1('tan', 'float'),
  atan2: f1('atan2', 'float'),
  pi: () => V('pi()', 'float'),
  e: () => V('e()', 'float'),
  // Textes
  concat: (q, a) => V(`concat(${a.map(x => str(q, x).sql).join(', ')})`, 'string', nulOf(a)),
  length: s1('lengthUTF8', 'int'),
  byte_length: s1('length', 'int'),
  left: s1('leftUTF8'),
  right: s1('rightUTF8'),
  // La position 0 y vaut la première lettre
  substring: (q, a) =>
    V(
      `substringUTF8(${[str(q, a[0]), ...a.slice(1)].map((x, i) => (i === 1 && x.sql === '0' ? '1' : x.sql)).join(', ')})`,
      'string',
      nulOf(a)
    ),
  trim: s1('trimBoth'),
  ltrim: s1('trimLeft'),
  rtrim: s1('trimRight'),
  to_lower: s1('lowerUTF8'),
  to_upper: s1('upperUTF8'),
  reverse: s1('reverseUTF8'),
  repeat: s1('repeat'),
  space: (q, a) => V(`repeat(' ', ${a[0].sql})`, 'string', nulOf(a)),
  starts_with: s1('startsWith', 'bool'),
  ends_with: s1('endsWith', 'bool'),
  contains: (q, a) =>
    V(`position(${str(q, a[0]).sql}, ${a[1].sql}) > 0`, 'bool', Object.assign({ p: P.cmp }, nulOf(a))),
  locate: (q, a) =>
    V(
      `positionUTF8(${a.map((x, i) => (i === 2 ? `greatest(1, ${x.sql})` : i ? x.sql : str(q, x).sql)).join(', ')})`,
      'int',
      nulOf(a)
    ),
  replace: (q, a) => {
    if (a[1].text === undefined) unsupported(fr`REPLACE avec un motif calculé`);
    const to =
      a[2].text === undefined ? a[2].sql : chStr(a[2].text.replace(/\\(?!\$)/g, '\\\\').replace(/\$(\d)/g, '\\$1'));
    return V(`replaceRegexpAll(${str(q, a[0]).sql}, ${chStr(a[1].text)}, ${to})`, 'string', nulOf(a));
  },
  split: (q, a) =>
    V(
      a[0].nul
        ? `if(isNull(${a[0].sql}), [], splitByString(${a[1].sql}, ifNull(${a[0].sql}, '')))`
        : `splitByString(${a[1].sql}, ${a[0].sql})`,
      'string',
      { arr: true }
    ),
  md5: (q, a) => V(`lower(hex(MD5(${str(q, a[0]).sql})))`, 'string', nulOf(a)),
  sha1: (q, a) => V(`lower(hex(SHA1(${str(q, a[0]).sql})))`, 'string', nulOf(a)),
  sha256: (q, a) => V(`lower(hex(SHA256(${str(q, a[0]).sql})))`, 'string', nulOf(a)),
  to_base64: s1('base64Encode'),
  from_base64: s1('base64Decode'),
  url_encode: s1('encodeURLComponent'),
  url_decode: s1('decodeURLComponent'),
  json_extract: (q, a) =>
    V(
      `JSON_VALUE(${a[0].sql}, ${a[1].text !== undefined ? chStr(a[1].text.startsWith('$') ? a[1].text : `$.${a[1].text}`) : a[1].sql})`,
      'string',
      { nul: true }
    ),
  // Adresses
  cidr_match: (q, a) => {
    const nets = a.slice(1).map(x => `isIPAddressInRange(${a[0].sql}, ${x.sql})`);
    const any = nets.join(' OR ');
    return V(a[0].nul ? `isNotNull(${a[0].sql}) AND (${any})` : any, 'bool', {
      p: a[0].nul ? P.and : nets.length > 1 ? P.or : P.atom
    });
  },
  // Conversions
  ...Object.fromEntries(
    Object.entries({
      to_string: 'keyword',
      to_str: 'keyword',
      to_text: 'keyword',
      to_version: 'version',
      to_ver: 'version',
      to_double: 'double',
      to_dbl: 'double',
      to_long: 'long',
      to_integer: 'integer',
      to_int: 'integer',
      to_unsigned_long: 'long',
      to_ul: 'long',
      to_boolean: 'boolean',
      to_bool: 'boolean',
      to_datetime: 'datetime',
      to_dt: 'datetime',
      to_date_nanos: 'datetime',
      to_ip: 'ip',
      to_gauge: 'double'
    }).map(([f, t]) => [f, { arr: true, fn: (q, a) => q.cast(a[0], t) }])
  ),
  to_dateperiod: spanOf,
  to_timeduration: spanOf,
  // Dates
  now: () => V('now64(3)', 'date', { konst: true }),
  field_extract: {
    raw: true,
    // Clé d’un champ flattened : une entrée de sa colonne Map
    fn: (q, a, l) => {
      if (a[0].t !== 'field' || a[1].t !== 'str') return unsupported(fr`FIELD_EXTRACT avec une clé calculée`);
      return q.field(l, `${a[0].v}.${a[1].v}`);
    }
  },
  st_x: (q, a) => V(lonOf(a[0], 1), 'float', { nul: true }),
  st_y: (q, a) => V(lonOf(a[0], 2), 'float', { nul: true }),
  categorize: (q, a) => {
    q.ctx.stats.approx++;
    q.ctx.notes.add(
      'warn',
      fr`CATEGORIZE : regroupement approché`,
      fr`Elasticsearch réunit les messages dont les mots se ressemblent à 70 %. Le SQL réunit ceux qui ont les mêmes mots, dans le même ordre, une fois ôtés ceux qui portent un chiffre : des catégories plus fines, sous la même forme de motif.`
    );
    const motif = `concat('.*?', arrayStringConcat(arrayFilter(x -> NOT match(x, '\\\\d'), extractAll(${a[0].nul ? `ifNull(${a[0].sql}, '')` : a[0].sql}, '[\\\\w][\\\\w.-]*')), '.+?'), '.*?')`;
    return V(a[0].nul ? `if(isNull(${a[0].sql}), NULL, ${motif})` : motif, 'string', { nul: a[0].nul });
  },
  date_trunc: (q, a) => {
    // La durée s’écrit aussi en texte : DATE_TRUNC("5 minutes", champ)
    const m = !a[0].span && /^\s*(\d+)?\s*([a-z]+)\s*$/i.exec(a[0].text || '');
    if (m && esqlUnit(m[2])) a[0] = V('', 'span', { konst: true, span: { n: +(m[1] || 1), unit: esqlUnit(m[2]) } });
    if (!a[0].span) unsupported(fr`DATE_TRUNC avec une durée calculée`);
    const v = q.like({ t: 'date' }, a[1]);
    return V(q.floor(v, a[0].span.n, a[0].span.unit), 'date', {
      nul: v.nul,
      win: v.win,
      ...(v.name === (q.opts.timeField || '@timestamp') ? { spec: { n: a[0].span.n, unit: a[0].span.unit } } : {})
    });
  },
  bucket: (q, a, l) => {
    const v = q.bucket(a[0], a.slice(1), l);
    if (a[0].name !== (q.opts.timeField || '@timestamp') && v.spec) delete v.spec;
    return v;
  },
  tbucket: (q, a, l) => {
    const t = q.source(q.opts.timeField || '@timestamp');
    // TBUCKET(n) seul : la période est celle du filtre de la requête
    const args = a.length === 1 && a[0].t !== 'span' ? [a[0], q.bound('from'), q.bound('to')] : a;
    return q.bucket(t, args, l);
  },
  trange: (q, a) => {
    const t = q.source(q.opts.timeField || '@timestamp');
    if (a.length === 1) return V(`${t.sql} > now64(3) - ${a[0].sql}`, 'bool', { p: P.cmp });
    const [x, y] = a.map(v => q.like({ t: 'date' }, v));
    return V(`${t.sql} > ${x.sql} AND ${t.sql} <= ${y.sql}`, 'bool', { p: P.and });
  },
  date_diff: (q, a) => {
    const unit = DIFF_UNIT[String(a[0].text || '').toLowerCase()];
    if (!unit) unsupported(fr`DATE_DIFF en « ${a[0].text} »`);
    const [x, y] = a.slice(1).map(v => q.like({ t: 'date' }, v));
    return V(`age('${unit}', ${x.sql}, ${y.sql})`, 'int', nulOf([x, y]));
  },
  date_format: (q, a) => {
    const [f, d] = a.length > 1 ? [a[0].text, a[1]] : ["yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", a[0]];
    if (f === undefined) unsupported(fr`DATE_FORMAT avec un format calculé`);
    const x = q.like({ t: 'date' }, d).sql;
    const zone = chStr(q.zone || 'UTC');
    // « e » : le jour de la semaine compté depuis dimanche, que ClickHouse compte depuis lundi
    const parts = String(f)
      .split(/('[^']*')|(e+)/)
      .filter(Boolean)
      .map(p =>
        /^e+$/.test(p)
          ? `toString(toDayOfWeek(${x}, 3, ${zone}))`
          : `formatDateTimeInJodaSyntax(${x}, ${chStr(joda(p))}, ${zone})`
      );
    const split = /(^|[^e'])e|^e/.test(String(f).replace(/'[^']*'/g, '')) && parts.length;
    return V(
      !split
        ? `formatDateTimeInJodaSyntax(${x}, ${chStr(joda(f))}, ${zone})`
        : parts.length === 1
          ? parts[0]
          : `concat(${parts.join(', ')})`,
      'string',
      {
        nul: d.nul,
        win: d.win
      }
    );
  },
  date_parse: (q, a) =>
    V(`parseDateTime64InJodaSyntaxOrNull(${a[1].sql}, ${chStr(joda(a[0].text || ''))}, 'UTC')`, 'date', { nul: true }),
  date_extract: (q, a) => {
    const f = EXTRACT[String(a[0].text || '').toLowerCase()];
    if (!f) unsupported(fr`DATE_EXTRACT de « ${a[0].text} »`);
    const d = q.like({ t: 'date' }, a[1]);
    return V(f(d.sql, q.zone || 'UTC'), 'int', { nul: d.nul });
  },
  // Champs multivalués
  mv_count: { arr: true, fn: (q, a) => V(`nullIf(length(${q.array(a[0]).sql}), 0)`, 'int', { nul: true }) },
  mv_first: mvOrNull(x => `${x}[1]`),
  mv_last: mvOrNull(x => `${x}[-1]`),
  mv_min: mvOrNull(x => `arrayMin(${x})`),
  mv_max: mvOrNull(x => `arrayMax(${x})`),
  mv_sum: mvOrNull(x => `arraySum(${x})`),
  mv_avg: mvOrNull(x => `arrayAvg(${x})`, 'float'),
  mv_median: mvOrNull(x => `arrayReduce('quantileExactInclusive(0.5)', ${x})`, 'float'),
  mv_sort: {
    arr: true,
    fn: (q, a) =>
      V(
        `${a[1] && String(a[1].text).toLowerCase() === 'desc' ? 'arrayReverseSort' : 'arraySort'}(${q.array(a[0]).sql})`,
        a[0].t,
        { arr: true, win: a[0].win }
      )
  },
  mv_dedupe: {
    arr: true,
    fn: (q, a) => V(`arrayDistinct(${q.array(a[0]).sql})`, a[0].t, { arr: true, win: a[0].win })
  },
  mv_append: {
    arr: true,
    fn: (q, a) =>
      V(`arrayConcat(${a.map(x => q.array(x).sql).join(', ')})`, merge(a), { arr: true, win: a.some(x => x.win) })
  },
  mv_concat: {
    arr: true,
    fn: (q, a) =>
      V(a[0].arr ? `if(empty(${a[0].sql}), NULL, arrayStringConcat(${a[0].sql}, ${a[1].sql}))` : a[0].sql, 'string', {
        nul: true,
        win: a[0].win
      })
  },
  mv_slice: {
    arr: true,
    fn: (q, a) => {
      const [i, j] = [a[1], a[2] || a[1]].map(x => Number(x.sql));
      if (![i, j].every(Number.isInteger)) unsupported(fr`MV_SLICE avec des bornes calculées`);
      const x = q.array(a[0]).sql;
      const from = i >= 0 ? i + 1 : i;
      return V(
        i >= 0 === j >= 0
          ? `arraySlice(${x}, ${from}, ${j - i + 1})`
          : `arraySlice(${x}, ${from}, length(${x}) ${j < 0 ? `- ${-j - 1}` : `+ ${j + 1}`} - ${i})`,
        a[0].t,
        { arr: true, win: a[0].win }
      );
    }
  },
  mv_contains: { arr: true, fn: (q, a) => V(`hasAll(${q.array(a[0]).sql}, ${q.array(a[1]).sql})`, 'bool') },
  mv_intersects: { arr: true, fn: (q, a) => V(`hasAny(${q.array(a[0]).sql}, ${q.array(a[1]).sql})`, 'bool') },
  mv_zip: {
    arr: true,
    fn: (q, a) =>
      V(
        `arrayMap((x, y) -> concat(x, ${a[2] ? a[2].sql : "','"}, y), ${q.array(a[0]).sql}, ${q.array(a[1]).sql})`,
        'string',
        { arr: true }
      )
  },
  // Recherche
  match: { raw: true, fn: (q, a, l) => q.clause(l, a[0].v, { match: { [a[0].v]: a[1].v } }) },
  match_phrase: { raw: true, fn: (q, a, l) => q.clause(l, a[0].v, { match_phrase: { [a[0].v]: a[1].v } }) },
  qstr: { raw: true, fn: (q, a, l) => q.clause(l, null, { query_string: { query: a[0].v } }) },
  kql: { raw: true, fn: (q, a, l) => q.clause(l, null, kqlTranslate(a[0].v, {})) }
};
function spanOf(q, a) {
  const m = /^\s*(\d+)\s*([A-Za-z]+)\s*$/.exec(a[0].text || '');
  const unit = m && esqlUnit(m[2]);
  if (!unit) return unsupported(fr`une durée calculée`);
  const s = { n: +m[1], unit };
  return V(span(s), 'span', { konst: true, span: s });
}
const DIFF_UNIT = Object.fromEntries(
  Object.entries({
    year: 'year years yy yyyy',
    quarter: 'quarter quarters qq q',
    month: 'month months mm m',
    day: 'day days dd d dayofyear dy y weekday weekdays dw',
    week: 'week weeks wk ww',
    hour: 'hour hours hh',
    minute: 'minute minutes mi n',
    second: 'second seconds ss s',
    millisecond: 'millisecond milliseconds ms',
    microsecond: 'microsecond microseconds mcs',
    nanosecond: 'nanosecond nanoseconds ns'
  }).flatMap(([u, l]) => l.split(' ').map(x => [x, u]))
);
const EXTRACT = {
  year: (d, z) => `toYear(${d}, '${z}')`,
  month_of_year: (d, z) => `toMonth(${d}, '${z}')`,
  day_of_month: (d, z) => `toDayOfMonth(${d}, '${z}')`,
  day_of_week: (d, z) => `toDayOfWeek(${d}, 0, '${z}')`,
  day_of_year: (d, z) => `toDayOfYear(${d}, '${z}')`,
  hour_of_day: (d, z) => `toHour(${d}, '${z}')`,
  minute_of_hour: d => `toMinute(${d})`,
  second_of_minute: d => `toSecond(${d})`
};
// Motif de date Java → Joda : mêmes lettres, à deux près (e : jour de la semaine)
const joda = f => String(f).replace(/u/g, 'y');
const AUTO_MS = [
  1, 10, 50, 100, 1000, 5000, 10000, 30000, 60000, 300000, 600000, 1800000, 3600000, 10800000, 43200000, 86400000
];

/* ---------- Motifs ---------- */
function likePattern(p) {
  let like = '';
  let exact = '';
  let wild = false;
  for (let i = 0; i < p.length; i++) {
    let c = p[i];
    if (c === '\\' && i + 1 < p.length) c = p[++i];
    else if (c === '*' || c === '?') {
      like += c === '*' ? '%' : '_';
      wild = true;
      continue;
    }
    like += /[%_\\]/.test(c) ? `\\${c}` : c;
    exact += c;
  }
  return wild ? { like } : { exact };
}
// Expression régulière de Lucene : sans ancre, « . » y vaut tout caractère, retours à la ligne compris
const rlike = p => `(?s)${p}`;
const quoted = r => (r[0] === '`' ? r : `\`${r}\``);
const globRe = g =>
  new RegExp(
    `^${String(g)
      .split('*')
      .map(x => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
      .join('.*')}$`
  );
// Noms cités par un morceau de SQL, chaînes exclues
const TOKENS = new Map();
function tokens(s) {
  if (TOKENS.has(s)) return TOKENS.get(s);
  const out = new Set(
    String(s)
      .replace(/'(?:[^'\\]|\\.)*'/g, "''")
      .match(/`(?:[^`\\]|\\.)*`|[A-Za-z_][\w.]*/g) || []
  );
  if (TOKENS.size > 4000) TOKENS.clear();
  TOKENS.set(s, out);
  return out;
}

/* ---------- Agents ---------- */
const UA_BROWSER = [
  ['(?i)curl/', 'curl', 'curl/([\\d.]+)'],
  ['Googlebot', 'Googlebot', 'Googlebot/([\\d.]+)'],
  ['Edg(e|A|iOS)?/', 'Edge', 'Edg(?:e|A|iOS)?/([\\d.]+)'],
  ['OPR/', 'Opera', 'OPR/([\\d.]+)'],
  ['Firefox/', 'Firefox', 'Firefox/([\\d.]+)'],
  ['Chrome/.*Mobile', 'Chrome Mobile', 'Chrome/([\\d.]+)'],
  ['Chrome/', 'Chrome', 'Chrome/([\\d.]+)'],
  ['iPhone.*Version/.*Safari/', 'Mobile Safari', 'Version/([\\d.]+)'],
  ['Version/.*Safari/', 'Safari', 'Version/([\\d.]+)'],
  ['python-requests/', 'Python Requests', 'python-requests/([\\d.]+)'],
  ['Go-http-client/', 'Go-http-client', 'Go-http-client/([\\d.]+)'],
  ['okhttp/', 'okhttp', 'okhttp/([\\d.]+)']
];
const UA_OS = [
  ['Windows NT 10', 'Windows', 'Windows NT ([\\d]+)'],
  ['Windows', 'Windows', 'Windows NT ([\\d.]+)'],
  ['Android', 'Android', 'Android ([\\d.]+)'],
  ['(iPhone|iPad|iPod)', 'iOS', 'OS ([\\d_]+)'],
  ['Mac OS X', 'Mac OS X', 'Mac OS X ([\\d_.]+)'],
  ['CrOS', 'Chrome OS', 'CrOS \\w+ ([\\d.]+)'],
  ['Ubuntu', 'Ubuntu'],
  ['Linux', 'Linux']
];
const UA_DEVICE = [
  ['Googlebot|bot|spider|crawler', 'Spider'],
  ['iPhone', 'iPhone'],
  ['iPad', 'iPad'],
  ['Macintosh', 'Mac']
];

/* ---------- Entrée ---------- */
// Index d’une requête ES|QL : ce que lit sa première commande
export function esqlSource(text) {
  try {
    const c = esqlParse(text).commands[0];
    return (c.indices || []).join(',');
  } catch {
    return '';
  }
}
export function translateESQL(text, cfg, opts) {
  opts = opts || {};
  const src = String(text || '').trim();
  if (!src) return { empty: true };
  let ast;
  try {
    ast = esqlParse(src);
  } catch (e) {
    if (e.command)
      return { unsupported: fr`la commande ${e.command}`, table: '', matched: null, index: opts.index || '' };
    if (e instanceof EsqlError) return { error: fr`Requête ES|QL illisible : ${e.message}.` };
    throw e;
  }
  const ctx = makeDslCtx(cfg);
  ctx.columns = new Set();
  ctx.opts = {};
  ctx.cfg0 = cfg;
  const index = opts.index || (ast.commands[0].indices || []).join(',');
  const { table, matched } = resolveTable(ctx, index);
  ctx.table = table;
  try {
    ctx.cfg = tableConfig(cfg, table);
  } catch (e) {
    return { error: e.message };
  }
  ctx.schema = hasSchema(ctx.cfg);
  ctx.targets = new Map();
  // Période, variables et filtres du tableau de bord : les mêmes paramètres que pour une requête DSL
  const vars = opts.vars || {};
  const names = [...new Set([...src.matchAll(/(?<!\?)\?([A-Za-z]\w*)/g)].map(m => m[1]))].filter(
    n => typeof vars[n] === 'string' || vars[n] === undefined
  );
  const tpl = extractTemplates({
    filter: opts.filter || null,
    from: opts.time ? opts.time.from : '{{time_from}}',
    to: opts.time ? opts.time.to : '{{time_to}}',
    ...Object.fromEntries(names.map(n => [`var:${n}`, opts.bindVars ? (vars[n] ?? '') : `{{${n}}}`]))
  });
  ctx.params = tpl.params;
  const q = new Query(ctx, ast, Object.assign({}, opts, { filter: tpl.dsl.filter }));
  q.marks = tpl.dsl;
  let sql;
  try {
    const l = q.run(ast.commands);
    sql = q.finish(l, true);
    if (q.ctes.length) {
      const pre = q.ctes.map(c => indent(c, '    ')).join(',\n');
      sql = sql.startsWith('WITH\n') ? `WITH\n${pre},\n${sql.slice(5)}` : `WITH\n${pre}\n${sql}`;
    }
  } catch (e) {
    if (e instanceof EsqlError || /motif grok/.test(french(e.message)))
      return { unsupported: e.message, table, matched, index };
    if (e instanceof RangeError) return { error: fr`Requête trop imbriquée pour être traduite.` };
    return { unsupported: e.message, table, matched, index };
  }
  if (q.divided && !ctx.schema) {
    ctx.stats.approx++;
    ctx.notes.add(
      'warn',
      fr`Division sans type connu`,
      fr`ES|QL rend un entier quand il divise deux entiers. Sans schéma, la traduction divise en décimal : fournissez le mapping de l’index pour qu’elle suive le type réel.`
    );
  }
  if (q.tsid) {
    ctx.stats.approx++;
    ctx.notes.add(
      'warn',
      fr`Série temporelle lue dans _tsid`,
      fr`TS calcule une mesure par série temporelle, et rien ne dit quelles colonnes de ${table} identifient une série. La traduction lit une colonne _tsid. Fournissez le mapping de l’index (time_series_dimension) ou clickhouse.tables.${table}.dimensions pour qu’elle nomme les dimensions, ou ajoutez cette colonne.`,
      `ALTER TABLE ${table}\n    ADD COLUMN _tsid UInt64 MATERIALIZED cityHash64(/* dimensions */);`
    );
  }
  if (q.assumed) {
    ctx.stats.approx++;
    ctx.notes.add(
      'warn',
      fr`Dimensions des séries non déclarées`,
      fr`TS calcule une mesure par série temporelle. La table ne dit pas quelles colonnes identifient une série : toutes ses colonnes de texte sont prises. Déclarez-les dans clickhouse.tables.${table}.dimensions (time_series_dimension dans le mapping).`
    );
  }
  const finish = s => restoreSQL(bindParams(s, ctx.params), ctx.params);
  sql = finish(sql);
  const params = paramsInSQL([sql], ctx.params);
  if (params.found.length) {
    const first = params.found[0].name;
    ctx.notes.add(
      'info',
      fr`Paramètres de requête`,
      fr`${params.found.map(p => `${p.source} → {${p.name}:${p.types.join(' | ')}}`).join(', ')}. La valeur est fournie à l’exécution : param_${first}=… dans l’URL de l’interface HTTP, --param_${first}=… avec clickhouse-client.`
    );
  }
  const title = 'ES|QL';
  return {
    sql: `-- ${chComment(title)}\n${sql};`,
    statements: [{ title, sql }],
    holes: [],
    lists: [],
    notes: restoreDeep(ctx.notes.list, ctx.params),
    stats: ctx.stats,
    table,
    index,
    matched,
    sentence: '',
    parameters: params.found,
    lostParams: [],
    columns: q.columns,
    order: q.last.order.length > 0,
    limit: q.kept,
    // VALUES rend un ensemble : ce que MV_FIRST ou MV_LAST en tire dépend du moteur
    random: /"name":"(sample|categorize)"/.test(JSON.stringify(ast)),
    unordered:
      /"name":"values"/.test(JSON.stringify(ast)) && /"name":"mv_(first|last|slice)"/.test(JSON.stringify(ast)),
    // Un LIMIT sans SORT avant une autre étape : les lignes gardées dépendent du moteur
    loose: ast.commands.some(
      (c, i) =>
        c.cmd === 'limit' && ast.commands.slice(i + 1).some(x => !ROWWISE.has(x.cmd)) && !sortedBefore(ast.commands, i)
    )
  };
}
export { andJoin as esqlAnd };
