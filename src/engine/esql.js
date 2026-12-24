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
  zoneOf,
  versionRank
} from './base.js';
import {
  dateMathSQL,
  fieldType,
  indent,
  LONG_SUM,
  makeDslCtx,
  mapField,
  oldStart,
  parseDateMath,
  rawAlias,
  resolveTable,
  sqlSelect,
  tq
} from './dsl.js';
import { bindParams, extractTemplates, paramsInSQL, restoreDeep, restoreSQL } from './dsl-params.js';
import { EsqlError, esqlParse, esqlUnit } from './esql-parse.js';
import { parseIP } from './ip.js';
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
// Le nom, sans ses accents graves ni leurs échappements
const bareName = r => {
  const x = String(r);
  return x[0] === '`' ? x.slice(1, -1).replace(/\\([`\\])/g, '$1') : x;
};
// Colonne visible qui porte une valeur : ce qu’il faut en savoir pour la relire plus loin
const asCol = (v, ref) => ({
  ref,
  t: v.t,
  nul: v.nul,
  arr: v.arr,
  win: v.win,
  spec: v.spec,
  dec: v.dec,
  k: v.k,
  w: v.w,
  u: v.u,
  f32: v.f32,
  sorted: v.sorted,
  // Une constante nommée se lit encore comme telle dans le même SELECT (voir flush)
  konst: v.konst,
  text: v.text
});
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
    // La table dont cette étape descend : une sous-requête peut en lire une autre
    this.ctx = q.ctx;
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

// Métadonnées d’un document qu’aucune colonne ne porte ; _index et _id suivent les règles du DSL
const META = new Set(['_score', '_source', '_version', '_ignored', '_index_mode', '_tier', '_size', '_slice']);
// Date ISO à la milliseconde, avec « Z » en UTC et son décalage (+01:00) ailleurs
const isoText = (x, nanos, zone) => {
  const form = `yyyy-MM-dd\\'T\\'HH:mm:ss.${nanos ? 'SSSSSSSSS' : 'SSS'}`;
  // Les zéros après la milliseconde ne s’écrivent pas
  const trim = sql => (nanos ? `replaceRegexpOne(${sql}, '([.][0-9]{3}[0-9]*?)0+(Z|[-+]|$)', '\\\\1\\\\2')` : sql);
  if (zone === 'UTC') return trim(`formatDateTimeInJodaSyntax(${x}, '${form}\\'Z\\'', 'UTC')`);
  const at = `formatDateTime(${x}, '%z', ${chStr(zone)})`;
  return trim(
    `concat(formatDateTimeInJodaSyntax(${x}, '${form}', ${chStr(zone)}), left(${at}, 3), ':', right(${at}, 2))`
  );
};
const PEER = 'passerelle_rang';
const PEER_ROWS = 200000;

/* ---------- La requête ---------- */
class Query {
  constructor(ctx, ast, opts) {
    this.ctx = ctx;
    this.root = ctx;
    this.ast = ast;
    this.opts = opts;
    this.ctes = [];
    this.used = new Set();
    this.steps = 0;
    this.zone = zoneOf(ctx.cfg) || '';
    this.zoned = !!ast.set.time_zone;
    this.fields = new Set();
    this.strangers = new Set();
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
    if (v.col && !(o && o.force)) return asCol(v, v.sql);
    const a = this.alias(name, layer);
    layer.defs.set(a, v.sql);
    if (v.win) layer.win = true;
    return asCol(v, a);
  }

  /* -- Lecture d’un champ -- */
  field(layer, name) {
    if (layer.cols.has(name)) {
      const c = layer.cols.get(name);
      if (c.clash) unsupported(fr`« ${name} », dont le type change d’une branche à l’autre`);
      if (c.t === 'null') return NULL();
      return V(c.ref, c.t, Object.assign({}, c, { ref: undefined, col: true, made: true, name }));
    }
    if (!layer.open || layer.dropped.has(name)) {
      if (this.nullify) return this.nullified(layer, name);
      unsupported(fr`colonne « ${name} » inconnue à cette étape`);
    }
    if (this.nullify && !layer.group && this.ctx.schema && !fieldType(this.ctx, name) && name !== '@timestamp')
      return this.nullified(layer, name);
    return this.source(name);
  }
  // unmapped_fields: nullify : le champ inconnu devient une colonne vide, visible dans le résultat
  nullified(layer, name) {
    if (!layer.group && !layer.dropped.has(name))
      layer.cols.set(name, this.define(layer, name, NULL(), { force: true }));
    return NULL();
  }
  source(name) {
    const ctx = this.ctx;
    if (name === '_index' || name === '_id') ctx.stats.approx++;
    const type = fieldType(ctx, name);
    if (!type && name === '_tsid') {
      const dims = this.dimensions();
      if (dims[0] !== '_tsid') return V(dims.length === 1 ? dims[0] : `(${dims.join(', ')})`, 'any', { name });
    }
    if (!type && (META.has(name) || /^_file\b/.test(name)))
      unsupported(fr`la métadonnée ${name}, qu’une table ClickHouse ne garde pas`);
    if (!type && ctx.schema && this.nullify && name !== '@timestamp') return NULL();
    let sql = mapField(ctx, name);
    this.fields.add(sql);
    const isTime = name === (this.opts.timeField || '@timestamp');
    if (!type) {
      this.untyped = true;
      if (ctx.schema && !name.startsWith('_')) this.strangers.add(name);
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
    // Un objet entier (champ flattened) : une Map, dont seules les clés se lisent
    if (type.kind === 'map' || (type.kind === 'json' && !type.attr))
      return V(sql, 'map', { nul: true, col: true, name });
    // Clé absente d’une Map : ClickHouse y lit une chaîne vide, ES|QL ne lit rien
    if (type.attr && type.presence && !type.nullable)
      return V(`if(${type.presence}, ${sql}, NULL)`, t, { nul: true, raw: sql, presence: type.presence, name });
    const bare = String(name).replace(/\.keyword$/, '');
    const listed = key => (ctx.cfg.clickhouse[key] || []).includes(bare);
    const k =
      type.ip || (t === 'string' && listed('ip_fields'))
        ? type.ip
          ? 'addr'
          : 'ip'
        : t === 'string' && listed('version_fields')
          ? 'version'
          : t === 'date' && this.nanos(name)
            ? 'nanos'
            : undefined;
    let nul = !!type.nullable;
    let col = true;
    if (t === 'string' && !nul && !type.array && !type.attr && ctx.cfg.clickhouse.empty_as_missing) {
      sql = `nullIf(${sql}, '')`;
      nul = true;
      col = false;
    }
    return V(sql, t, {
      nul: nul || !!type.absence,
      arr: !!type.array,
      col,
      dec: !!type.decimal && !type.array,
      ...(t === 'int' && this.width(name)),
      f32: t === 'float' && /Float32/.test(this.raw(name)),
      k,
      // Elasticsearch relit un champ multivalué trié, et un mot-clé sans doublon ; un texte garde son ordre
      sorted: type.array && !listed('text_fields') ? (t === 'string' ? 'set' : 'list') : undefined,
      name
    });
  }
  // Le temps de la requête : @timestamp tel que l’étape le voit, renommé ou recalculé
  time(layer) {
    return this.scalar(this.field(layer, this.opts.timeField || '@timestamp'));
  }
  // Type exact d’une colonne : 32 bits, sans signe, à la nanoseconde
  raw(name) {
    const cols = this.ctx.cfg.clickhouse.columns || {};
    const c = bareName(mapField(this.ctx, name));
    return String(cols[`${this.ctx.table}.${c}`] || cols[c] || '');
  }
  nanos(name) {
    return /DateTime64\(9/.test(this.raw(name));
  }
  width(name) {
    const m = /\b(U?)Int(\d+)\b/.exec(this.raw(name)) || [];
    return { w: +m[2] <= (m[1] ? 16 : 32) ? 32 : 64, u: !!m[1] };
  }
  // Champ multivalué lu comme une valeur : ES|QL rend NULL dès qu’il y en a plusieurs
  scalar(v) {
    if (!v.arr) return v;
    return V(`if(length(${v.sql}) = 1, ${v.sql}[1], NULL)`, v.t, { nul: true, k: v.k, win: v.win });
  }
  // Valeurs dans l’ordre où Elasticsearch les relit : triées, et sans doublon pour un mot-clé
  ordered(v) {
    const x = this.array(v).sql;
    if (!v.sorted) return x;
    const list = v.sorted === 'set' ? `arrayDistinct(${x})` : x;
    return v.k === 'ip' || v.k === 'version' ? `arraySort(x -> ${this.rank(v, 'x')}, ${list})` : `arraySort(${list})`;
  }
  // Ce qui range une valeur comme Elasticsearch : une adresse par ses octets, une version par ses nombres
  rank(v, sql) {
    const x = sql === undefined ? v.sql : sql;
    if (v.k === 'ip') return `toIPv6OrNull(${x})`;
    if (v.k === 'version') return versionRank(x);
    return x;
  }
  array(v) {
    if (v.arr) return v;
    if (v.t === 'null') return V('[]', 'any', { arr: true });
    return V(v.nul ? `if(isNull(${v.sql}), [], [assumeNotNull(${v.sql})])` : `[${v.sql}]`, v.t, { arr: true, k: v.k });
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
        { arr: true, many: true, konst: true }
      );
    if (typeof v === 'number') return V(String(v), Number.isInteger(v) ? 'int' : 'float');
    // Valeur choisie dans un contrôle du tableau de bord : un paramètre de la requête
    const mark = this.marks[`var:${node.v}`];
    const text = mark !== undefined ? mark : v !== undefined ? v : '';
    return V(chStr(text), 'string', { konst: true, text });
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
        // « .9 » s’écrit 0.9 dans ClickHouse
        return V(n.v.replace(/^(-?)\./, '$10.'), /[.eE]/.test(n.v) ? 'float' : 'int', {
          konst: true,
          p: n.v[0] === '-' ? P.neg : P.atom,
          w: Math.abs(Number(n.v)) < 2147483648 ? 32 : 64
        });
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
        return V(`[${items.map(x => x.sql).join(', ')}]`, items.length ? items[0].t : 'any', {
          arr: true,
          k: items.length ? items[0].k : undefined
        });
      }
      case 'neg': {
        const a = one(n.a);
        if (a.span)
          return V(span(Object.assign({}, a.span, { n: -a.span.n })), 'span', {
            span: Object.assign({}, a.span, { n: -a.span.n })
          });
        // « -- » ouvre un commentaire en SQL : une valeur déjà négative garde ses parenthèses
        const x = a.sql[0] === '-' ? `(${a.sql})` : wrap(a, P.neg);
        return V(`-${x}`, a.t, { nul: a.nul, p: P.neg, win: a.win });
      }
      case 'not': {
        const a = one(n.a);
        return V(`NOT ${wrap(a, P.cmp)}`, 'bool', { nul: a.nul, p: P.not, win: a.win });
      }
      case 'bin':
        return n.op === 'and' || n.op === 'or' ? this.logic(n, layer, agg) : this.binary(n, one(n.a), one(n.b));
      case 'isnull': {
        const a = this.ex(n.a, layer, agg);
        if (a.arr || a.t === 'map') return V(`${n.neg ? 'notEmpty' : 'empty'}(${a.sql})`, 'bool', { win: a.win });
        if (a.presence) return V(n.neg ? a.presence : `NOT ${a.presence}`, 'bool', { p: n.neg ? P.atom : P.not });
        if (a.t === 'hist')
          return V(`${n.neg ? 'notEmpty' : 'empty'}(tupleElement(${a.sql}, 1))`, 'bool', { win: a.win });
        if (a.point) return V(`${a.point} ${n.neg ? '!=' : '='} (0, 0)`, 'bool', { p: P.cmp });
        return V(`${n.neg ? 'isNotNull' : 'isNull'}(${a.sql})`, 'bool', { win: a.win });
      }
      case 'in': {
        const a = one(n.a);
        const items = n.list.map(x => this.ex(x, layer, agg));
        const win = a.win || items.some(x => x.win);
        // Plusieurs valeurs choisies dans un contrôle du tableau de bord
        if (items.length === 1 && items[0].many)
          return V(`${n.neg ? 'NOT ' : ''}has(${items[0].sql}, ${a.sql})`, 'bool', {
            nul: a.nul,
            win,
            p: n.neg ? P.not : P.atom
          });
        // NULL dans la liste : jamais égal, et la négation ne garde rien, comme dans ES|QL
        const none = items.some(x => x.t === 'null');
        const vals = items.filter(x => x.t !== 'null').map(x => this.like(a, this.scalar(x)));
        if (!vals.length) return NULL();
        if (vals.every(x => x.konst && !x.nul)) {
          // Un Decimal n’accepte dans la liste que des nombres de même précision
          const x = a.dec ? `toFloat64(${a.sql})` : wrap(a, P.add);
          const sql = `${x} ${n.neg && !none ? 'NOT IN' : 'IN'} (${vals.map(x => x.sql).join(', ')})`;
          if (none) return V(`if(${sql}, ${n.neg ? 'false' : 'true'}, NULL)`, 'bool', { nul: true, win });
          return V(sql, 'bool', { nul: a.nul, p: P.cmp, win });
        }
        const any = vals.map(x => `${wrap(a, P.add)} = ${wrap(x, P.add)}`).join(' OR ');
        const some = none ? `${any} OR NULL` : any;
        return V(n.neg ? `NOT (${some})` : some, 'bool', { nul: true, p: n.neg ? P.not : P.or, win });
      }
      case 'insub': {
        const a = one(n.a);
        const sub = this.sub(n.q);
        const col = this.columns.length === 1 ? this.columns[0] : null;
        if (col && a.t !== 'any' && col.type !== 'any' && a.t !== 'null' && col.type !== 'null') {
          const num = t => t === 'int' || t === 'float';
          if (a.t !== col.type && !(num(a.t) && num(col.type)))
            unsupported(fr`une sous-requête qui rend un autre type que la valeur cherchée`);
        }
        // Un NULL parmi les valeurs exclues : NOT IN ne garde plus rien. ClickHouse, lui, l’ignore
        if (n.neg && col && col.nul) {
          const out = this.cte('exclus', sub);
          return V(
            `${wrap(a, P.add)} NOT IN ${out} AND (SELECT count() FROM ${out} WHERE isNull(${label(col.name)})) = 0`,
            'bool',
            { nul: a.nul, p: P.and }
          );
        }
        return V(`${wrap(a, P.add)} ${n.neg ? 'NOT IN' : 'IN'} (\n${indent(sub, '        ')}\n    )`, 'bool', {
          nul: a.nul,
          p: P.cmp
        });
      }
      case 'like': {
        // « * » ou « .* » : Elasticsearch n’y lit que la présence du champ, même multivalué
        if (n.list.length === 1 && n.list[0].v === (n.kind === 'rlike' ? '.*' : '*'))
          return this.ex({ t: 'isnull', a: n.a, neg: !n.neg }, layer, agg);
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
        const field = n.a.t === 'cast' && n.a.a.t === 'field' ? n.a.a : n.a;
        if (field.t !== 'field') unsupported(fr`l’opérateur « : » sur une expression`);
        return this.clause(layer, field.v, { match: { [field.v]: this.constant(n.b) } });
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
  // Valeur connue avant l’exécution, telle qu’une clause DSL l’attend : écrite, convertie, ou assemblée par CONCAT
  constant(n) {
    const none = () => unsupported(fr`une recherche dont le texte est calculé (${n.s})`);
    if (n.t === 'num') return /^-?\d{16,}$/.test(n.v) ? n.v : Number(n.v);
    if (n.t === 'str' || n.t === 'bool') return n.v;
    if (n.t === 'cast') return this.constant(n.a);
    if (n.t === 'param') {
      const v = this.param(n);
      return v.text !== undefined ? v.text : v.t === 'string' || v.many ? none() : Number(v.sql);
    }
    if (n.t === 'call' && n.name === 'concat') return n.args.map(a => String(this.constant(a))).join('');
    if (n.t === 'call' && /^to_(string|str|version|ver|ip|datetime|dt|long|integer|int)$/.test(n.name))
      return this.constant(n.args[0]);
    return none();
  }
  // Clause de recherche écrite en DSL (match, KQL, réseau CIDR), sur les colonnes de la source seulement
  clause(layer, field, q) {
    // Une colonne de la source que KEEP a gardée, ou que l’étape précédente rend sous le même nom, se lit encore
    const same = n => {
      const c = layer.cols.get(n);
      return !!c && !layer.dropped.has(n) && c.ref === this.source(n).sql && !layer.defs.has(c.ref);
    };
    if (field ? !(layer.cols.has(field) ? same(field) : layer.open) : !layer.open)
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
      return V(
        `parseDateTime64BestEffort(${b.sql}, ${a.k === 'nanos' ? 9 : 3}${this.zone ? `, ${chStr(this.zone)}` : ", 'UTC'"})`,
        'date',
        { konst: true, k: a.k }
      );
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
      // Une clé absente vaut la chaîne vide : elle n’égale aucun texte, et la lire telle quelle suffit
      const plain = (u, v) => (n.op === '==' && u.raw && v.text ? Object.assign({}, u, { sql: u.raw, p: P.atom }) : u);
      if (n.op === '==' && (x.raw || y.raw) && (x.text || y.text)) {
        const [u, v] = [plain(x, y), plain(y, x)];
        return V(`${wrap(u, P.add)} = ${wrap(v, P.add)}`, 'bool', { nul, p: P.cmp, win });
      }
      if (n.op === '=~') return V(`lowerUTF8(${x.sql}) = lowerUTF8(${y.sql})`, 'bool', { nul, p: P.cmp, win });
      const o = { '==': '=' }[n.op] || n.op;
      const k = [a.k, b.k].find(z => z === 'ip' || z === 'version');
      if (k && /[<>]/.test(o)) {
        // L’ordre des adresses et des versions n’est pas celui de leur texte
        const [u, v] = [x, y].map(z => (z.t === 'string' ? this.rank({ k }, z.sql) : z.sql));
        return V(`${u} ${o} ${v}`, 'bool', { nul: true, p: P.cmp, win });
      }
      return V(`${wrap(x, P.add)} ${o} ${wrap(y, P.add)}`, 'bool', { nul, p: P.cmp, win });
    }
    if (a.t === 'span' || b.t === 'span' || a.t === 'date' || b.t === 'date') {
      if (a.t === 'span' && b.t === 'span') return unsupported(fr`une opération entre deux durées`);
      // Une date écrite en texte se lit comme une date
      const [x, y] = [a, b].map(v => (v.t === 'span' ? v : this.like({ t: 'date' }, v)));
      const d = x.t === 'span' ? y : x;
      return V(`${wrap(x, P.add)} ${n.op} ${wrap(y, P.mul)}`, 'date', { nul, p: P.add, win, k: d.k });
    }
    // Un Decimal garde son nombre de décimales dans une division (1.00 / 3 = 0.33) : le calcul se fait en Float64
    [a, b] = [a, b].map(v => (v.text !== undefined ? this.like({ t: 'float' }, v) : v));
    if (a.dec) a = Object.assign({}, a, { sql: `toFloat64(${a.sql})`, dec: false, p: P.atom });
    if (b.dec) b = Object.assign({}, b, { sql: `toFloat64(${b.sql})`, dec: false, p: P.atom });
    const int = a.t === 'int' && b.t === 'int';
    const t = int ? 'int' : a.t === 'float' || b.t === 'float' ? 'float' : 'any';
    if (n.op === '+' || n.op === '-')
      return V(`${wrap(a, P.add)} ${n.op} ${wrap(b, P.mul)}`, t, { nul, p: P.add, win });
    if (n.op === '*') return V(`${wrap(a, P.mul)} * ${wrap(b, P.neg)}`, t, { nul, p: P.mul, win });
    // Division par zéro : NULL dans ES|QL, infini ou erreur dans ClickHouse
    const zero = !(b.konst && /^-?[\d.]+([eE][-+]?\d+)?$/.test(b.sql) && Number(b.sql) !== 0);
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
      const x = this.cast(V('x', v.t, { k: v.k }), type);
      if (x.sql === 'x') return Object.assign({}, v, { t: x.t, k: x.k });
      const list = `arrayMap(x -> ${x.sql}, ${v.sql})`;
      return V(x.nul ? `arrayFilter(x -> isNotNull(x), ${list})` : list, x.t, { arr: true, win: v.win, k: x.k });
    }
    const one = this.scalar(v);
    const o = { nul: one.nul, win: one.win };
    const parse = one.t === 'string' || one.t === 'any';
    const lax = { nul: true, win: one.win };
    const zone = this.zone ? `, ${chStr(this.zone)}` : ", 'UTC'";
    // Un texte constant se lit dès la traduction
    const plain = one.text !== undefined ? String(one.text).trim() : null;
    if (one.t === 'null') return one;
    switch (type) {
      case 'string':
      case 'keyword':
      case 'text':
        return this.text(one);
      case 'version':
        return Object.assign({}, this.text(one), { k: 'version' });
      case 'double':
      case 'float':
        if (one.t === 'float') return one;
        if (plain !== null && /^-?\d+(\.\d+)?$/.test(plain)) return V(plain, 'float', { konst: true });
        if (one.t === 'date') return V(`toFloat64(${this.epoch(one)})`, 'float', o);
        return parse
          ? V(`accurateCastOrNull(${one.sql}, 'Float64')`, 'float', lax)
          : V(`toFloat64(${one.sql})`, 'float', Object.assign({ konst: one.konst }, o));
      case 'long':
      case 'integer':
      case 'int':
      case 'unsigned_long': {
        // Hors du type demandé, ES|QL rend NULL ; ClickHouse garderait les bits de poids faible
        const to = type === 'long' ? 'Int64' : type === 'unsigned_long' ? 'UInt64' : 'Int32';
        const small = to === 'Int32' && !(one.w === 32);
        if (plain !== null && /^-?\d{1,9}$/.test(plain)) return V(plain, 'int', { konst: true, w: 32 });
        if (one.t === 'int') {
          if (/^-?\d+$/.test(one.sql))
            return !small || Math.abs(Number(one.sql)) < 2147483648
              ? Object.assign({}, one, { w: small ? 32 : one.w })
              : NULL();
          if (!small && to !== 'UInt64') return one;
          return small || !one.u
            ? V(`accurateCastOrNull(${one.sql}, '${to}')`, 'int', Object.assign(lax, { w: 32 }))
            : one;
        }
        if (one.t === 'date') return V(this.epoch(one), 'int', o);
        // ES|QL arrondit au plus proche, ClickHouse tronque
        if (one.t === 'float')
          return V(
            `accurateCastOrNull(floor(${one.sql} + 0.5), '${to}')`,
            'int',
            Object.assign(lax, { w: small && 32 })
          );
        if (!parse) return V(`to${to}(${one.sql})`, 'int', o);
        // Un texte peut porter des décimales : « 12.7 » vaut 13
        const x = one.t === 'string' ? one.sql : `toString(${one.sql})`;
        return V(
          `ifNull(to${to}OrNull(${x}), accurateCastOrNull(floor(toFloat64OrNull(${x}) + 0.5), '${to}'))`,
          'int',
          Object.assign(lax, { w: small && 32 })
        );
      }
      case 'boolean':
      case 'bool':
        if (one.t === 'bool') return one;
        return one.t === 'int' || one.t === 'float'
          ? V(`${wrap(one, P.add)} != 0`, 'bool', Object.assign({ p: P.cmp }, o))
          : V(`lower(${one.sql}) = 'true'`, 'bool', Object.assign({ p: P.cmp }, o));
      case 'datetime':
      case 'date':
      case 'date_nanos': {
        const nanos = type === 'date_nanos';
        const k = nanos ? 'nanos' : undefined;
        if (one.t === 'date')
          return !nanos === !(one.k === 'nanos')
            ? one
            : V(`toDateTime64(${one.sql}, ${nanos ? 9 : 3}${zone})`, 'date', Object.assign({ k }, o));
        // Un nombre compte des millisecondes, ou des nanosecondes pour un date_nanos
        const from = `fromUnixTimestamp64${nanos ? 'Nano' : 'Milli'}`;
        if (one.t === 'int' || one.t === 'float')
          return V(`${from}(toInt64(${one.sql})${zone})`, 'date', Object.assign({ k }, o));
        return V(
          `parseDateTime64BestEffortOrNull(${one.sql}, ${nanos ? 9 : 3}${zone})`,
          'date',
          Object.assign({ k }, lax)
        );
      }
      case 'date_period':
      case 'time_duration':
        return spanOf(this, [one]);
      case 'ip': {
        if (one.k === 'ip' || one.k === 'addr') return one;
        const x = one.t === 'string' ? one.sql : `toString(${one.sql})`;
        if (plain !== null && parseIP(plain)) return Object.assign({}, one, { k: 'ip' });
        return V(`if(isIPv4String(${x}) OR isIPv6String(${x}), ${x}, NULL)`, 'string', Object.assign(lax, { k: 'ip' }));
      }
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
  // Date en nombre : des millisecondes, ou des nanosecondes pour un date_nanos
  epoch(v) {
    return v.k === 'nanos' ? `toUnixTimestamp64Nano(${v.sql})` : `toUnixTimestamp64Milli(${this.ms(v)})`;
  }
  // Texte d’une valeur, écrit comme Elasticsearch l’écrit
  text(v) {
    const o = { nul: v.nul, win: v.win };
    if (v.t === 'string')
      return v.k === 'addr' ? V(`toString(${v.sql})`, 'string', o) : Object.assign({}, v, { k: undefined });
    if (v.t === 'date') return V(isoText(v.sql, v.k === 'nanos', (this.zoned && this.zone) || 'UTC'), 'string', o);
    // Elasticsearch écrit un « float » comme un double : 2.03 y devient 2.0299999713897705
    if (v.f32) v = Object.assign({}, v, { sql: `toFloat64(${v.sql})`, f32: false, p: P.atom });
    if (v.t === 'float')
      return V(
        `toString(${v.sql}) || if(${wrap(v, P.add)} = floor(${v.sql}), '.0', '')`,
        'string',
        Object.assign({ p: P.add }, o)
      );
    // Une comparaison vaut 1 ou 0 dans ClickHouse
    if (v.t === 'bool' && !v.col) return V(`toString(toBool(${v.sql}))`, 'string', o);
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
    args = args.map(x => {
      const y = x.konst && !x.span ? this.expand(layer, x) : x;
      return Object.assign({}, y, { sql: y.sql.replace(/^\((-?[\d.]+)\)$/, '$1') });
    });
    const spec = args[0].text !== undefined && /[a-z]/i.test(args[0].text) ? spanOf(this, [args[0]]) : args[0];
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
    // Même choix qu’Elasticsearch : la puissance de dix au-dessus de la largeur exacte, ou sa moitié si elle suffit
    const exact = (hi - lo) / n;
    const pow = 10 ** Math.ceil(Math.log10(exact));
    const w = exact < pow / 2 ? pow / 2 : pow;
    if (!(w > 0) || !Number.isFinite(w)) return unsupported(fr`des bornes de tranche calculées`);
    return V(`floor(${wrap(v, P.mul)} / ${w}) * ${w}`, 'float', { nul: v.nul, p: P.mul });
  }
  // Valeur constante nommée plus haut (EVAL, ROW) : écrite en entier, là où son nom n’existe pas
  expand(layer, v) {
    if (v.text !== undefined) return V(chStr(v.text), 'string', { konst: true, text: v.text });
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
  /*
   * Les fonctions d’arrondi de ClickHouse rendent un DateTime, qui commence en 1970. Une autre date que celle des
   * événements (naissance, embauche) peut être plus ancienne : la requête demande alors les types étendus.
   */
  floor(v, n, unit) {
    const old = v.name !== (this.opts.timeField || '@timestamp');
    const zone = this.zone || 'UTC';
    const utc = zone === 'UTC';
    const early = (u, x, every) => `toDateTime64(${oldStart(u, x, zone, every)}, 3, ${chStr(zone)})`;
    const stamp = (x, z) => `toDateTime(${x}${z})`;
    const tz = this.zone ? `, ${chStr(this.zone)}` : '';
    if (unit === 'auto') {
      const z = tz || ", 'UTC'";
      // Une tranche déjà arrondie est un DateTime, que toStartOfInterval refuse d’arrondir à la milliseconde
      if (!v.col || v.made) v = Object.assign({}, v, { sql: `toDateTime64(${v.sql}, 3${z})` });
      return `multiIf(${n} <= 86400000, toStartOfInterval(${v.sql}, toIntervalMillisecond(least(${n}, 86400000))${z}), ${n} = 604800000, ${old ? early('WEEK', v.sql) : `toDateTime64(toMonday(${v.sql}${z}), 3${z})`}, ${n} = 2592000000, ${old ? early('MONTH', v.sql) : `toDateTime64(toStartOfMonth(${v.sql}${z}), 3${z})`}, ${old ? early('YEAR', v.sql) : `toDateTime64(toStartOfYear(${v.sql}${z}), 3${z})`})`;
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
    // Une date d’avant 1970 (naissance, embauche) : voir oldStart
    if (old && n === 1 && 'dwMqy'.includes(unit))
      return early({ d: 'DAY', w: 'WEEK', M: 'MONTH', q: 'QUARTER', y: 'YEAR' }[unit], v.sql);
    if (old && utc && SECONDS[unit] && !(n === 7 && unit === 'd') && unit !== 'w') {
      const x = /DateTime64/.test(v.col && !v.made ? this.raw(v.name) : '')
        ? v.sql
        : `toDateTime64(${v.sql}, 3, 'UTC')`;
      return `toStartOfInterval(${x}, toIntervalMillisecond(${n * SECONDS[unit] * 1000}), 'UTC')`;
    }
    if (n === 1 && 'mh'.includes(unit)) return `${one}(${v.sql}${this.zoned ? tz : ''})`;
    if (n === 1 && 'dwMqy'.includes(unit)) {
      const start = `${one}(${v.sql}${tz || ", 'UTC'"})`;
      return unit === 'd' ? start : stamp(start, tz || ", 'UTC'");
    }
    // Sept jours valent une semaine du calendrier, comme dans Elasticsearch
    if (n === 7 && unit === 'd') return this.floor(v, 1, 'w');
    // Elasticsearch compte plusieurs semaines en jours depuis 1970, plusieurs mois depuis janvier
    if (n > 1 && unit === 'w') return this.floor(v, 7 * n, 'd');
    if (n > 1 && unit === 'q') return this.floor(v, 3 * n, 'M');
    if (n === 3 && unit === 'M') return this.floor(v, 1, 'q');
    if (old && n > 1 && unit === 'M' && 12 % n === 0) return early('MONTH', v.sql, n);
    if (n > 1 && unit === 'M' && 12 % n === 0)
      return stamp(`toStartOfInterval(${v.sql}, toIntervalMonth(${n})${tz || ", 'UTC'"})`, tz || ", 'UTC'");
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
    for (const [n, c] of layer.cols)
      out.set(n, Object.assign({}, c, { ref: c.star ? c.ref : put(c), win: false, konst: false, text: undefined }));
    // Une clé de tri qui n’est pas affichée suit, si l’ordre est à redire
    const order = layer.order.map(o => {
      const cited = avoid && [...tokens(o.ref)].some(x => avoid.has(x));
      if (!as.has(o.ref) && layer.open && !layer.defs.has(o.ref) && !cited) return o;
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
  render(layer, select, hidden, settings) {
    return sqlSelect({
      settings,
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
  // Sous-requête : ses étapes ont leurs propres CTE, écrites dans la même clause WITH
  sub(commands) {
    return this.apart(() => this.finish(this.run(commands)));
  }
  // La suite d’une sous-requête n’est pas celle de la requête, ni sa table
  apart(fn) {
    const { ctx, rest } = this;
    try {
      return fn();
    } finally {
      this.ctx = ctx;
      this.rest = rest;
    }
  }
  // Table d’un FROM : celle de la requête, ou une autre, avec ses propres colonnes
  open(indices) {
    const index = indices.join(',');
    if (index === this.root.index || !index) return this.root;
    if (!this.others) this.others = new Map();
    if (!this.others.has(index)) {
      const { cfg0, notes, stats, params, columns, opts, targets, dateFields } = this.root;
      const ctx = Object.assign(makeDslCtx(cfg0), { cfg0, notes, stats, params, columns, opts, targets, dateFields });
      bindTable(ctx, index);
      this.others.set(index, ctx);
    }
    return this.others.get(index);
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
    if (l) this.ctx = l.ctx;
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
          const col = v.col ? asCol(v, v.sql) : this.define(l, it.to, v);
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
        const col = this.define(l, name, this.exploded(v, true));
        // Les valeurs d’un champ sortent dans leur ordre, à la suite de celui des lignes
        if (l.order.length && v.sorted && !v.k) l.order.push({ ref: col.ref, way: ' ASC' });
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
    if (c.subs.length) {
      const main = c.indices.length ? [this.apart(() => this.from(Object.assign({}, c, { subs: [] })))] : [];
      return this.union(main.concat(c.subs.map(s => this.apart(() => this.run(s)))), null);
    }
    this.ctx = this.open(c.indices);
    const ctx = this.ctx;
    const l = new Layer(this, ctx.table, new Map(), true);
    l.ts = c.cmd === 'ts';
    l.source = true;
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
    let v = this.ex(o.e, l);
    // Un champ multivalué se range par sa plus petite valeur, par sa plus grande en ordre décroissant
    if (v.arr) {
      const x = v.k === 'ip' || v.k === 'version' ? `arrayMap(x -> ${this.rank(v, 'x')}, ${v.sql})` : v.sql;
      v = V(`if(empty(${v.sql}), NULL, ${o.dir === 'desc' ? 'arrayMax' : 'arrayMin'}(${x}))`, v.t, { nul: true });
    } else v = Object.assign({}, v, { sql: this.rank(v) });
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
        out.set(name, l.cols.get(name) || (v.col ? asCol(v, v.sql) : this.define(l, name, v)));
        continue;
      }
      const re = globRe(name);
      for (const [n, c] of l.cols) if (re.test(n) && !out.has(n)) out.set(n, c);
      if (known)
        for (const n of known)
          if (re.test(n) && !out.has(n) && !l.dropped.has(n)) {
            const v = this.source(n);
            out.set(n, v.col ? asCol(v, v.sql) : this.define(l, n, v));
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
  // Remplace « * » par la liste des champs, que seul le schéma connaît
  close(l) {
    const known = this.apart(() => {
      this.ctx = l.ctx;
      return this.sourceFields();
    });
    if (!known) unsupported(fr`des branches dont les colonnes diffèrent, sans schéma pour les nommer`);
    this.apart(() => {
      this.ctx = l.ctx;
      this.keep(l, [{ t: 'field', v: '*', glob: true }]);
    });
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
    const before = new Map(l.cols);
    // Un champ multivalué regroupé sous son propre nom : une mesure lit encore toutes ses valeurs
    const whole = new Map(
      c.by.filter(it => !it.as && it.e.t === 'field' && keys.many.has(it.e.v)).map(it => [it.e.v, before.get(it.e.v)])
    );
    for (const [n, k] of keys) l.cols.set(n, k);
    for (const it of c.items) {
      const name = it.as || it.text;
      const v = this.ex(it.e, l, { cond: it.where ? this.scalar(this.ex(it.where, l)) : null, grouped, whole });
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
  // Une ligne par valeur, et une ligne sans valeur pour un champ absent ; un mot-clé en double ne compte qu’une fois
  exploded(v, inOrder) {
    if (v.t === 'map') unsupported(fr`une ligne par objet (champ flattened)`);
    const x = inOrder ? this.ordered(v) : v.sorted === 'set' ? `arrayDistinct(${v.sql})` : v.sql;
    return V(`arrayJoin(if(empty(${v.sql}), [NULL], arrayMap(x -> toNullable(x), ${x})))`, v.t, { nul: true, k: v.k });
  }
  keys(l, by, alone) {
    const keys = new Map();
    const many = new Set();
    for (const it of by) {
      const name = it.as || (it.e.t === 'field' ? it.e.v : it.e.t === 'name' ? this.identifier(it.e) : it.text);
      let v = this.ex(it.e, l);
      if (v.arr) {
        if (alone) unsupported(fr`INLINE STATS regroupé par un champ multivalué`);
        many.add(name);
        v = this.exploded(v);
      }
      // Une clé toujours vide : ClickHouse veut un type pour regrouper, les expressions la lisent comme NULL
      const none = v.t === 'null';
      if (none) v = V("CAST(NULL, 'Nullable(String)')", 'string', { nul: true });
      const key = this.define(l, name, v);
      keys.set(name, none ? Object.assign({}, key, { t: 'null' }) : key);
    }
    keys.many = many;
    return keys;
  }
  inline(l, c) {
    if (l.limit !== null || l.limitBy || l.win) l = this.flush(l);
    // Une clé de regroupement déjà posée par STATS se lit comme une valeur
    const keys = this.keys(l, c.by, true);
    const part = [...keys.values()].map(k => k.ref);
    const over = `OVER (${part.length ? `PARTITION BY ${part.join(', ')}` : ''})`;
    for (const [n, k] of keys) l.cols.set(n, k);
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
    const f = FN[name];
    if (!A && !f) return unsupported(fr`la fonction ${name.toUpperCase()}`);
    // Un argument que la traduction ne lit pas donnerait un autre résultat sans le dire
    const [min, max, options] = ARITY[name];
    if (n.args.length < min || n.args.length > max)
      unsupported(fr`${name.toUpperCase()} avec ${n.args.length} argument(s)`);
    for (const k of Object.keys(n.options || {}))
      if (!(options || []).includes(k)) unsupported(fr`l’option « ${k} » de ${name.toUpperCase()}`);
    if (A) {
      if (!agg) return unsupported(fr`la mesure ${name.toUpperCase()} hors de STATS`);
      const kept = [...(agg.whole || [])].map(([k]) => [k, layer.cols.get(k)]);
      for (const [k, c] of agg.whole || []) c ? layer.cols.set(k, c) : layer.cols.delete(k);
      try {
        const out = A(this, n.args, layer, agg, n);
        // Une mesure de rien reste une mesure : elle rend une ligne par groupe
        if (/[a-z]\w*\(/i.test(out.sql)) return out;
        const fn = out.t === 'int' ? 'sum' : 'any';
        return V(`${fn}(${out.sql})${agg.over ? ` ${agg.over}` : ''}`, out.t, { nul: out.nul, win: !!agg.over });
      } finally {
        for (const [k, c] of kept) layer.cols.set(k, c);
      }
    }
    const args = f.raw
      ? n.args
      : n.args.map(a => (f.arr ? this.ex(a, layer, agg) : this.scalar(this.ex(a, layer, agg))));
    if (!f.raw && name !== 'case' && args.some(a => a && a.t === 'map'))
      unsupported(fr`${name.toUpperCase()} sur un objet entier (champ flattened)`);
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
    const time = this.time(l);
    // Mesure par série : une seule fois chacune, même citée plusieurs fois
    const per = (key, label, make) => {
      if (!inner.has(key)) {
        const v = make();
        const a = this.alias(label, l);
        l.defs.set(a, v.sql);
        inner.set(key, asCol(v, a));
      }
      const x = inner.get(key);
      return { t: 'ref', s: x.ref, value: V(x.ref, x.t, { nul: x.nul, arr: x.arr, k: x.k }) };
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
        // La dernière valeur d’une liste, ou la pente entre deux listes : Elasticsearch choisit, rien ne dit laquelle ici
        if (/^(last|first)_|^(rate|increase|delta)$/.test(n.name) && this.ex(n.args[0], l).arr)
          unsupported(fr`une mesure de série sur un champ multivalué`);
        if (fn.points) {
          rates = true;
          const v = this.scalar(this.ex(n.args[0], l));
          const k2 = `pts|${n.args[0].s}|${w ? w.s : ''}`;
          const p = per(k2, `points_${(n.args[0].v || 'x').split('.').pop()}`, () => {
            const ok = [v.nul ? `isNotNull(${v.sql})` : null, cond ? cond.sql : null].filter(Boolean);
            const at =
              time.k === 'nanos'
                ? `toUnixTimestamp64Nano(${time.sql}) / 1000000`
                : `toUnixTimestamp64Milli(${this.ms(time)})`;
            const pair = `(${at}, toFloat64(${v.nul ? `assumeNotNull(${v.sql})` : v.sql}))`;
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
      if ((n.t === 'field' || (n.t === 'cast' && n.a.t === 'field')) && this.ex(n, l).arr)
        unsupported(fr`une mesure de série sur un champ multivalué`);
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
      // Une dimension à plusieurs valeurs reste entière : c’est elle, telle quelle, qui identifie la série
      keys.set(n, Object.assign({}, k, { ref: s.cols.get(n).ref }));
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
    const whole = this.ex(c.e, l);
    if (whole.arr) unsupported(fr`${c.cmd.toUpperCase()} sur un champ multivalué`);
    const v = whole.t === 'null' ? V("CAST(NULL, 'Nullable(String)')", 'string', { nul: true }) : whole;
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
        parts.push({ name, more, rank: rank ? +rank : null, id: `d${++n}` });
        return `%{d${n}${pad}}`;
      });
      for (const x of parts) x.sql = `extract(${text}, ${chStr(dissectRegex(plain, x.id, false).regex)})`;
      for (const name of new Set(parts.map(x => x.name))) {
        const all = parts.filter(x => x.name === name);
        // Un nom répété sans « + » : le dernier l’emporte
        const own = all.some(x => x.more) ? all.sort((x, y) => (x.rank ?? -1) - (y.rank ?? -1)) : all.slice(-1);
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
      const type = list[0].type;
      // Le même nom plusieurs fois : GROK en fait une liste
      if (groups && list.length > 1) {
        if (type) unsupported(fr`un nom converti et répété dans GROK`);
        const some = `arrayFilter(x -> x != '', [${list.map(x => `${groups}[${x.at}]`).join(', ')}])`;
        l.cols.delete(name);
        l.cols.set(name, this.define(l, name, V(`if(empty(${groups}), [], ${some})`, 'string', { arr: true })));
        continue;
      }
      // Une partie facultative que le motif n’a pas trouvée : rien, et non une chaîne vide
      const raw = groups ? `if(empty(${groups}), NULL, nullIf(${groups}[${list[0].at}], ''))` : list[0].sql;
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
    const o = c.options || {};
    for (const k of Object.keys(o))
      if (k !== 'properties' && k !== 'extract_device_type') unsupported(fr`l’option « ${k} » de USER_AGENT`);
    // Sans en-tête, ou sans marque connue pour le système : rien ; « Other » pour un navigateur que rien ne nomme
    const some = `${v.nul ? `isNull(${ua}) OR ` : ''}${ua} = ''`;
    const pick = (list, other) =>
      `multiIf(${some}, NULL, ${list.map(([re, name]) => `match(${ua}, ${chStr(re)}), ${chStr(name)}`).join(', ')}, ${other})`;
    const version = list =>
      `nullIf(replaceAll(multiIf(${some}, '', ${list.map(([re, , at]) => `match(${ua}, ${chStr(re)}), ${at ? `extract(${ua}, ${chStr(at)})` : "''"}`).join(', ')}, ''), '_', '.'), '')`;
    const os = pick(UA_OS, 'NULL');
    const at = version(UA_OS);
    const out = {
      name: ['name', pick(UA_BROWSER, "'Other'")],
      version: ['version', version(UA_BROWSER)],
      'os.name': ['os', os],
      'os.version': ['os', at],
      'os.full': ['os', `if(isNull(${at}), ${os}, concat(${os}, ' ', ${at}))`],
      'device.name': ['device', pick(UA_DEVICE, "'Other'")]
    };
    if (o.extract_device_type) out['device.type'] = ['device', pick(UA_TYPE, "'Desktop'")];
    const wanted = o.properties && [].concat(o.properties.items ? o.properties.items.map(x => x.v) : o.properties);
    for (const [k, [group, sql]] of Object.entries(out)) {
      if (wanted && !wanted.includes(group)) continue;
      const name = `${c.prefix}.${k}`;
      l.cols.set(name, this.define(l, name, V(sql, 'string', { nul: true })));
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
    // « * » ne vaut que si toutes les branches lisent les mêmes colonnes ; sinon chacune nomme les siennes
    const form = b =>
      [b.ctx.table, ...(b.inner || []), ...(b.gone || []), ...b.dropped, ...(b.except || [])].sort().join('|');
    const open = parts.every(b => b.open) && new Set(parts.map(form)).size === 1;
    if (!open) for (const b of parts) if (b.open) this.close(b);
    const names = [...new Set(parts.flatMap(b => [...b.cols.keys()]))];
    const cols = new Map();
    const alias = new Map();
    for (const n of names) {
      const seen = parts.map(b => b.cols.get(n)).filter(Boolean);
      const a = this.alias(n, null);
      alias.set(n, a);
      const real = seen.filter(x => x.t !== 'null');
      const one = real[0] || seen[0];
      const num = x => x.t === 'int' || x.t === 'float';
      // Un même nom, deux types : ES|QL n’en lit rien sans conversion, et la colonne sort vide
      const alike = x => (num(x) && num(one)) || (x.t === one.t && (x.k === one.k || x.t === 'date'));
      const clash = real.some(x => x.clash || !alike(x));
      cols.set(n, {
        ref: a,
        t: clash ? 'null' : real.some(x => x.t === 'float') ? 'float' : one.t,
        k: (real.find(x => x.k) || one).k,
        clash,
        nul: seen.length < parts.length || seen.some(x => x.nul),
        arr: !clash && real.some(x => x.arr)
      });
    }
    const put = (b, n) => {
      const [x, c] = [b.cols.get(n), cols.get(n)];
      if (!x || c.clash || x.t === 'null')
        return c.arr ? '[]' : c.t === 'map' ? "CAST(map(), 'Map(String, String)')" : 'NULL';
      const sql = b.defs.has(x.ref) ? b.defs.get(x.ref) : x.ref;
      if (c.arr && !x.arr) return this.array(V(sql, x.t, { nul: x.nul })).sql;
      return c.t === 'float' && x.t === 'int' ? `toFloat64(${sql})` : sql;
    };
    const m = mark ? this.alias(mark, null) : null;
    // Une branche qui ne garde aucune mesure rend quand même une ligne, pas une par document
    const bare = parts.some(b => b.global && !names.some(n => b.cols.has(n) && b.aggs.has(b.cols.get(n).ref)));
    const lines = bare ? this.alias('lignes', null) : null;
    const sql = parts.map((b, i) => {
      const select = [
        ...(open ? ['*'] : []),
        ...names.map(n => `${put(b, n)} AS ${alias.get(n)}`),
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
    next.ctx = parts[0].ctx;
    if (open) {
      const [b] = parts;
      next.dropped = new Set(b.dropped);
      next.except = b.except;
      next.inner = new Set([...(b.inner || []), ...[...cols.values()].map(x => x.ref).filter(r => !this.isColumn(r))]);
    }
    return next;
  }
  join(l, c) {
    if (!c.on.every(e => e.t === 'field')) unsupported(fr`une jointure sur une condition`);
    const base = this.flush(l);
    const ctx = this.open([c.index]);
    const table = ctx.table;
    const keys = c.on.map(e => e.v);
    // Colonnes de la table de référence, sous leur nom ES|QL ; sans schéma, seuls ses noms de clé sont connus
    const inRef = fn =>
      this.apart(() => {
        this.ctx = ctx;
        return fn();
      });
    const fields = inRef(() => (ctx.schema ? this.sourceFields() : null));
    const side = (t, x) => `${t}.${/\./.test(x) && x[0] !== '`' ? quoted(x) : x}`;
    // Une clé à plusieurs valeurs ne correspond à rien, comme dans ES|QL
    const one = (v, x) => (v.arr ? `if(length(${x}) = 1, ${x}[1], NULL)` : x);
    const pairs = keys.map(k => {
      const g = this.field(base, k);
      if (g.t === 'null') return null;
      const d = inRef(() => this.source(k));
      if (!g.col || !d.col) unsupported(fr`une jointure sur une valeur calculée`);
      return this.joinPair(g, one(g, side('g', g.sql)), d, one(d, side('d', d.sql)));
    });
    if (!fields) {
      this.root.stats.approx++;
      this.root.notes.add(
        'warn',
        fr`LOOKUP JOIN sans schéma`,
        fr`Les colonnes de ${table}, chargée avec les documents de l’index ${c.index}, ne sont pas connues : toutes sont ajoutées. Un champ présent des deux côtés est ambigu ; déclarez clickhouse.tables.${table}.columns pour que celui de la table de référence l’emporte, comme dans ES|QL.`
      );
      if (!base.open)
        unsupported(fr`LOOKUP JOIN sans le schéma de la table de référence (clickhouse.tables.${table}.columns)`);
    } else
      this.root.notes.add(
        'info',
        'LOOKUP JOIN',
        fr`La table de référence ${table} remplace l’index ${c.index} : chargez-y ses documents.`
      );
    // Une clé NULL ne correspond à aucune ligne
    const on = pairs.every(Boolean) ? pairs.join(' AND ') : '0 = 1';
    const from = `${base.from} AS g\nLEFT JOIN ${table} AS d ON ${on}`;
    const settings = ['join_use_nulls = 1'];
    if (!fields) {
      const refs = inRef(() => keys.map(k => quoted(this.source(k).sql)));
      const all = sqlSelect({ select: ['g.*', `d.* EXCEPT (${refs.join(', ')})`], from, settings });
      const open = new Layer(this, this.cte('jointe', all), new Map(base.cols), true);
      open.ctx = base.ctx;
      open.dropped = new Set(base.dropped);
      open.inner = new Set(base.inner || []);
      return open;
    }
    this.ctx = base.ctx;
    const later = fields.filter(n => !keys.includes(n));
    const out = new Map();
    const select = [];
    const gone = new Set();
    if (base.open) {
      // Un champ des deux côtés : celui de la table de référence l’emporte
      for (const n of later) {
        const own = this.known(n);
        if (own !== null && this.isColumn(own)) gone.add(bareName(own));
      }
      select.push(gone.size ? `g.* EXCEPT (${[...gone].map(quoted).join(', ')})` : 'g.*');
    }
    for (const [n, x] of base.cols) {
      if (later.includes(n)) continue;
      // Une valeur gardée sous un autre nom, dont la colonne d’origine s’efface
      if (base.open && gone.has(bareName(x.ref))) {
        const a = this.alias(n, base);
        select.push(`${side('g', x.ref)} AS ${a}`);
        out.set(n, Object.assign({}, x, { ref: a }));
        continue;
      }
      out.set(n, x);
      if (!base.open) select.push(`${side('g', x.ref)} AS ${label(bareName(x.ref))}`);
    }
    for (const n of later) {
      const v = inRef(() => this.source(n));
      if (!v.col) unsupported(fr`« ${n} », dont la lecture demande un calcul, dans une table de référence`);
      const a = this.alias(n, base);
      select.push(`${side('d', v.sql)} AS ${a}`);
      out.set(n, { ref: a, t: v.t, nul: !v.arr, arr: v.arr, dec: v.dec, kind: v.kind });
    }
    this.ctx = base.ctx;
    const next = new Layer(this, this.cte('jointe', sqlSelect({ select, from, settings })), out, base.open);
    next.dropped = new Set(base.dropped);
    next.gone = [...gone, ...(base.gone || [])];
    next.inner = new Set([...(base.inner || []), ...[...out.values()].map(x => x.ref).filter(r => !this.isColumn(r))]);
    return next;
  }
  // Égalité entre les deux tables : un nombre et un texte ne se comparent pas
  joinPair(g, x, d, y) {
    const num = t => t === 'int' || t === 'float';
    if (g.t !== d.t && !(num(g.t) && num(d.t)) && g.t !== 'any' && d.t !== 'any')
      unsupported(fr`une jointure entre deux types différents`);
    // Entier et décimal : ClickHouse ne leur trouve pas toujours de type commun
    const f = (v, sql) => (v.t === 'int' || v.dec ? `toFloat64(${sql})` : sql);
    if (num(g.t) && num(d.t) && (g.t !== d.t || !!g.f32 !== !!d.f32)) {
      // Elasticsearch arrondit la valeur au type de la table de référence avant de chercher, ClickHouse compare en décimal
      this.root.stats.approx++;
      this.root.notes.add(
        'warn',
        fr`Jointure entre deux types numériques`,
        fr`${x} et ${y} n’ont pas le même type. Elasticsearch convertit l’un dans le type de l’autre et peut rapprocher deux nombres voisins ; ClickHouse ne rapproche que des valeurs égales. Donnez le même type aux deux colonnes si elles portent la même clé.`
      );
      if (g.t !== d.t) return `${f(g, x)} = ${f(d, y)}`;
    }
    return `${x} = ${y}`;
  }

  /* -- Le SELECT final -- */
  finish(l, last) {
    this.ctx = l.ctx;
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
    this.columns = [...l.cols].map(([n, c]) => ({ name: n, type: c.t, array: !!c.arr, nul: !!c.nul }));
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
    k: v && !o.t && /^(min|max|any|arg|groupUniq|groupArray)/.test(name) ? v.k : undefined,
    dec: !!(v && v.dec) && /^(sum|min|max|any)/.test(name)
  });
}
const arg = (q, n, l) => q.ex(n, l);
// Longitude (1) ou latitude (2) d’une position : la colonne Point quand elle est à portée, sinon son texte WKT
const lonOf = (v, i) =>
  v.point
    ? `if(${v.point} != (0, 0), ${v.point}.${i}, NULL)`
    : `toFloat64OrNull(extract(ifNull(${v.sql}, ''), '^POINT ?.${i === 1 ? '(\\\\S+) ' : '\\\\S+ ([^)]+)'}'))`;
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
// La plus petite adresse ou version n’est pas le plus petit texte
function extreme(fn, q, a, l, agg) {
  const v = arg(q, a[0], l);
  if (v.k !== 'ip' && v.k !== 'version') return simple(fn)(q, a, l, agg);
  const by = v.arr ? `arrayMap(x -> ${q.rank(v, 'x')}, ${v.sql})` : q.rank(v);
  return Object.assign(aggSQL(q, fn === 'min' ? 'argMin' : 'argMax', [v.sql, by], v, agg), { k: v.k });
}
// Entier de 64 bits : une colonne déclarée telle, le résultat d’un calcul, ou peut-être une colonne de type inconnu
const isLong = (q, v) =>
  !v.konst && ((v.t === 'int' && (!v.name || q.width(v.name).w === 64)) || (v.t === 'any' && !!v.name));
const pct = (q, n) => {
  const v = Number(n.t === 'num' ? n.v : NaN);
  if (!Number.isFinite(v)) unsupported(fr`un centile calculé`);
  if (v < 0 || v > 100) unsupported(fr`un centile hors de 0 à 100`);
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
    if (v.t === 'map') return aggSQL(q, 'sum', [`notEmpty(${v.sql})`], null, agg, { zero: true });
    return aggSQL(q, 'count', v.nul ? [v.sql] : [], null, agg, { zero: true });
  },
  count_distinct: (q, a, l, agg) => {
    const v = arg(q, a[0], l);
    if (v.t === 'null') return V('0', 'int');
    return aggSQL(q, 'uniqExact', [v.sql], v, agg, { zero: true, t: 'int' });
  },
  // Une somme d’entiers de 64 bits qui déborde vaut NULL ; ClickHouse repartirait de l’autre bout. Seule une durée y arrive
  sum: (q, a, l, agg) => {
    const v = arg(q, a[0], l);
    if (v.t !== 'int' || !isLong(q, v) || v.arr || !v.name || !LONG_SUM.test(v.name) || q.width(v.name).u || agg.over)
      return simple('sum')(q, a, l, agg);
    const s = aggSQL(q, 'sum', [`toInt128(${v.sql})`], v, agg);
    return Object.assign(s, { sql: `accurateCastOrNull(${s.sql}, 'Int64')`, nul: true });
  },
  // Elasticsearch convertit un entier long avant de l’additionner : la moyenne ne déborde pas
  avg: (q, a, l, agg) => {
    const v = arg(q, a[0], l);
    if (!isLong(q, v)) return simple('avg', { t: 'float' })(q, a, l, agg);
    const x = v.arr ? `arrayMap(x -> toFloat64(x), ${v.sql})` : `toFloat64(${v.sql})`;
    return aggSQL(q, 'avg', [x], v, agg, { t: 'float' });
  },
  min: (q, a, l, agg) => extreme('min', q, a, l, agg),
  max: (q, a, l, agg) => extreme('max', q, a, l, agg),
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
    return V(`arraySort(${v.k === 'ip' || v.k === 'version' ? `x -> ${q.rank(v, 'x')}, ` : ''}${o.sql})`, v.t, {
      arr: true,
      win: o.win,
      k: v.k
    });
  },
  top: (q, a, l, agg) => {
    const v = arg(q, a[0], l);
    if (a.length > 3) unsupported(fr`TOP qui rend un autre champ`);
    if (a[1].t !== 'num' || (a[2] && a[2].t !== 'str')) unsupported(fr`TOP avec un nombre ou un ordre calculé`);
    const n = chInt(a[1].v, 'TOP');
    const desc = !!a[2] && String(a[2].v).toLowerCase() === 'desc';
    const o = aggSQL(q, 'groupArray', [v.sql], v, agg, { zero: true, arr: true });
    const by = v.k === 'ip' || v.k === 'version' ? `x -> ${q.rank(v, 'x')}, ` : '';
    return V(`arraySlice(${desc ? 'arrayReverseSort' : 'arraySort'}(${by}${o.sql}), 1, ${n})`, v.t, {
      arr: true,
      win: o.win,
      k: v.k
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
    const [x, y] = a.map(n => arg(q, n, l));
    if (x.t === 'null' || y.t === 'null') return NULL();
    // Le même poids partout : une moyenne simple, qui sait lire un champ multivalué
    if (y.konst && !y.arr && Number(y.sql) > 0) return AGG.avg(q, a, l, agg);
    // Une ligne sans valeur, sans poids, ou qui en a plusieurs ne compte pas
    const [v, w] = [x, y].map(z => q.scalar(z));
    const some = [v, w].filter(z => z.nul).map(z => `isNotNull(${z.sql})`);
    const cond = some.concat(agg.cond ? [wrap(agg.cond, P.and)] : []).join(' AND ');
    const by = Object.assign({}, agg, { cond: cond ? V(cond, 'bool', { p: P.and }) : null });
    const sum = z => aggSQL(q, 'sum', [z], null, by, { zero: true, t: 'float' }).sql;
    return V(`${sum(`${wrap(v, P.mul)} * ${wrap(w, P.neg)}`)} / nullIf(${sum(w.sql)}, 0)`, 'float', {
      nul: true,
      p: P.mul,
      win: !!agg.over
    });
  }
};
function byTime(fn, q, a, l, agg) {
  const v = arg(q, a[0], l);
  const by = a[1] ? arg(q, a[1], l) : q.field(l, q.opts.timeField || '@timestamp');
  // Plusieurs valeurs d’ordre dans un document : la première pour FIRST, la dernière pour LAST
  const pick = fn === 'argMin' ? 'arrayMin' : 'arrayMax';
  const one = by.arr
    ? V(`if(empty(${by.sql}), NULL, ${pick}(${by.sql}))`, by.t, { nul: true, k: by.k })
    : a[1]
      ? by
      : q.time(l);
  // Un groupe dont aucun document n’a de valeur d’ordre en rend un quand même ; ClickHouse les sauterait tous
  const t =
    one.nul && one.t !== 'null'
      ? V(`(${fn === 'argMin' ? 'isNull' : 'isNotNull'}(${one.sql}), ${one.sql})`, one.t)
      : one;
  if (v.t === 'null') return NULL();
  if (t.t === 'null') unsupported(fr`un ordre qui ne range rien (${a[1].s})`);
  // LAST et FIRST lisent un document, null compris ; argMax sauterait les NULL, sauf rangés dans un tuple
  if (v.nul && !v.arr) {
    const o = aggSQL(q, fn, [`tuple(${v.sql})`, t.sql], V('', v.t), agg, { zero: true });
    return V(`${o.sql}.1`, v.t, { nul: true, win: o.win });
  }
  const x = v.arr ? V(q.ordered(v), v.t, { arr: false }) : v;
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
// Un nombre écrit en texte se lit comme un nombre
const num = (q, v) => q.like({ t: 'float' }, v);
const fn1 = (name, t) => (q, a) =>
  f1(name, t)(
    q,
    a.map(x => num(q, x))
  );
// Logarithme de zéro, racine d’un négatif : ES|QL rend NULL, ClickHouse -inf ou nan
const finite = v => (v.t === 'null' ? v : V(`ifNotFinite(${v.sql}, NULL)`, 'float', { nul: true, win: v.win }));
const fn1f = name => (q, a) => finite(fn1(name, 'float')(q, a));
// Fonction de texte qu’ES|QL applique à chacune des valeurs d’un champ multivalué
const each = (sql, nul) => ({
  arr: true,
  fn: (q, a) => {
    const v = a[0];
    if (v.t === 'null') return NULL();
    if (!v.arr) {
      const x = str(q, v);
      return V(sql(x.sql), 'string', { nul: nul || x.nul, win: x.win });
    }
    const list = `arrayMap(x -> ${sql(v.t === 'string' ? 'x' : q.text(V('x', v.t)).sql)}, ${v.sql})`;
    return V(nul ? `arrayFilter(x -> isNotNull(x), ${list})` : list, 'string', { arr: true, win: v.win });
  }
});
const eachNumber = fn => ({
  arr: true,
  fn: (q, a) => (a[0].arr ? V(`arrayMap(x -> ${fn}(x), ${a[0].sql})`, 'float', { arr: true }) : fn1(fn, 'float')(q, a))
});
// Un nombre de fois négatif ne rend rien
const times = (q, x, n) => {
  if (x.t === 'null' || n.t === 'null') return NULL();
  const sql = `repeat(${x.sql}, ${n.sql})`;
  if (n.konst && Number(n.sql) >= 0) return V(sql, 'string', nulOf([x, n]));
  return V(`if(${wrap(n, P.add)} < 0, NULL, ${sql})`, 'string', { nul: true, win: x.win || n.win });
};
const textOf = (q, x, what) => (x.text === undefined ? unsupported(what) : x.text);
const s1 = (fn, t) => (q, a) => f1(fn, t || 'string')(q, [str(q, a[0]), ...a.slice(1)]);
// Des versions, des adresses ou des dates à la nanoseconde de part et d’autre : le résultat en est une aussi
const sameKind = list => {
  const kinds = new Set(list.filter(x => x.t !== 'null').map(x => x.k));
  return kinds.size === 1 ? [...kinds][0] : undefined;
};
const merge = list => {
  const ts = new Set(list.map(x => x.t).filter(t => t !== 'null'));
  if (ts.size === 1) return [...ts][0];
  if (ts.has('float') && [...ts].every(t => t === 'float' || t === 'int')) return 'float';
  return ts.size ? 'any' : 'null';
};
// GREATEST et LEAST : NULL dès qu’une valeur manque, là où ClickHouse la saute
function ends(fn, q, a) {
  if (a.some(x => x.t === 'null')) return NULL();
  const t = merge(a);
  const list = a.map(x =>
    x.arr
      ? V(`if(empty(${x.sql}), NULL, ${fn === 'least' ? 'arrayMin' : 'arrayMax'}(${x.sql}))`, x.t, { nul: true })
      : x
  );
  const k = (a.find(x => x.k) || {}).k;
  if (k === 'ip' || k === 'version') unsupported(fr`${fn.toUpperCase()} d’adresses ou de versions`);
  const sql = `${fn}(${list.map(x => (t === 'float' ? numeric(x, 'toFloat64') : x.sql)).join(', ')})`;
  const holes = [...new Set(list.filter(x => x.nul).map(x => `isNull(${x.sql})`))];
  return V(holes.length && list.length > 1 ? `if(${holes.join(' OR ')}, NULL, ${sql})` : sql, t, {
    nul: holes.length > 0,
    win: a.some(x => x.win),
    k
  });
}
const mvOrNull = (sql, t, sorted) => ({
  arr: true,
  fn: (q, a) => {
    if (a[0].t === 'null') return NULL();
    const x = sorted ? q.ordered(a[0]) : q.array(a[0]).sql;
    return V(`if(empty(${x}), NULL, ${sql(x, q, a[0])})`, t || a[0].t, { nul: true, win: a[0].win, k: a[0].k });
  }
});
// Valeurs rangées par leur rang, quand celui-ci n’est pas leur texte
const byRank = (q, v) => (v.k === 'ip' || v.k === 'version' ? `x -> ${q.rank(v, 'x')}, ` : '');
// Deux listes couplées : la plus longue garde ses valeurs seules
const zip = (x, y, sep) =>
  `arrayMap(i -> multiIf(i > length(${x}), ${y}[i], i > length(${y}), ${x}[i], concat(${x}[i], ${sep}, ${y}[i])), range(1, greatest(length(${x}), length(${y})) + 1))`;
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
      return V(sql, t, { nul: !arr && vals.some(x => x.nul), arr, win: a.some(x => x.win), k: sameKind(vals) });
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
      const k = sameKind(list);
      const cut = list.findIndex(x => !x.nul);
      const use = cut < 0 ? list : list.slice(0, cut + 1);
      if (use.length === 1) return use[0];
      const t = merge(list);
      const sqls = use.map(x => (t === 'float' ? numeric(x, 'toFloat64') : x.sql)).join(', ');
      return V(use.length === 2 ? `ifNull(${sqls})` : `coalesce(${sqls})`, t, {
        nul: cut < 0,
        win: use.some(x => x.win),
        k
      });
    }
  },
  nullif: (q, a) => V(`nullIf(${a[0].sql}, ${a[1].sql})`, a[0].t, { nul: true }),
  greatest: { arr: true, fn: (q, a) => ends('greatest', q, a) },
  least: { arr: true, fn: (q, a) => ends('least', q, a) },
  // Nombres
  abs: (q, a) => f1('abs')(q, [num(q, a[0])]),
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
    // Les paliers se rangent, qu’ils soient écrits dans l’ordre ou non ; une valeur absente n’en a pas
    const pts = a.slice(1);
    if (pts.every(p => /^-?[\d.]+$/.test(p.sql))) pts.sort((x, y) => Number(x.sql) - Number(y.sql));
    if (pts.length === 1)
      return V(a[0].nul ? `if(isNull(${a[0].sql}), NULL, ${pts[0].sql})` : pts[0].sql, pts[0].t, { nul: a[0].nul });
    return V(
      `multiIf(${a[0].nul ? `isNull(${a[0].sql}), NULL, ` : ''}${pts
        .slice(1)
        .map((p, i) => `${wrap(a[0], P.add)} < ${p.sql}, ${pts[i].sql}`)
        .join(', ')}, ${pts[pts.length - 1].sql})`,
      pts[0].t,
      { nul: a[0].nul }
    );
  },
  pow: fn1f('pow'),
  sqrt: fn1f('sqrt'),
  cbrt: fn1('cbrt', 'float'),
  exp: fn1f('exp'),
  log: (q, a) => {
    const x = a.map(v => num(q, v));
    if (x.some(v => v.t === 'null')) return NULL();
    if (x.length < 2) return fn1f('log')(q, x);
    return finite(V(`log(${x[1].sql}) / log(${x[0].sql})`, 'float', nulOf(x)));
  },
  log10: fn1f('log10'),
  signum: fn1('sign', 'float'),
  sin: fn1('sin', 'float'),
  cos: fn1('cos', 'float'),
  tan: fn1('tan', 'float'),
  atan2: fn1('atan2', 'float'),
  asin: fn1f('asin'),
  acos: fn1f('acos'),
  atan: fn1('atan', 'float'),
  sinh: fn1f('sinh'),
  cosh: fn1f('cosh'),
  tanh: fn1('tanh', 'float'),
  hypot: fn1('hypot', 'float'),
  to_degrees: eachNumber('degrees'),
  to_radians: eachNumber('radians'),
  tau: () => V('2 * pi()', 'float', { p: P.mul }),
  pi: () => V('pi()', 'float'),
  e: () => V('e()', 'float'),
  // Textes
  concat: (q, a) => {
    if (a.every(x => x.konst && x.text !== undefined)) {
      const text = a.map(x => x.text).join('');
      return V(chStr(text), 'string', { konst: true, text });
    }
    return V(`concat(${a.map(x => str(q, x).sql).join(', ')})`, 'string', nulOf(a));
  },
  length: s1('lengthUTF8', 'int'),
  byte_length: s1('length', 'int'),
  left: (q, a) => f1('leftUTF8', 'string')(q, [str(q, a[0]), num(q, a[1])]),
  right: (q, a) => f1('rightUTF8', 'string')(q, [str(q, a[0]), num(q, a[1])]),
  // La position 0 y vaut la première lettre
  substring: (q, a) =>
    V(
      `substringUTF8(${[str(q, a[0]), ...a.slice(1).map(x => num(q, x))].map((x, i) => (i === 1 && x.sql === '0' ? '1' : x.sql)).join(', ')})`,
      'string',
      nulOf(a)
    ),
  trim: s1('trimBoth'),
  ltrim: s1('trimLeft'),
  rtrim: s1('trimRight'),
  to_lower: each(x => `lowerUTF8(${x})`),
  to_upper: each(x => `upperUTF8(${x})`),
  reverse: s1('reverseUTF8'),
  repeat: (q, a) => times(q, str(q, a[0]), num(q, a[1])),
  space: (q, a) => times(q, V("' '", 'string'), num(q, a[0])),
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
  split: (q, a) => {
    textOf(q, a[1], fr`SPLIT avec un séparateur calculé`);
    return V(
      a[0].nul
        ? `if(isNull(${a[0].sql}), [], splitByString(${a[1].sql}, ifNull(${a[0].sql}, '')))`
        : `splitByString(${a[1].sql}, ${a[0].sql})`,
      'string',
      { arr: true, win: a[0].win }
    );
  },
  md5: (q, a) => V(`lower(hex(MD5(${str(q, a[0]).sql})))`, 'string', nulOf(a)),
  sha1: (q, a) => V(`lower(hex(SHA1(${str(q, a[0]).sql})))`, 'string', nulOf(a)),
  sha256: (q, a) => V(`lower(hex(SHA256(${str(q, a[0]).sql})))`, 'string', nulOf(a)),
  to_base64: each(x => `base64Encode(${x})`),
  // Un texte qui n’est pas du base64 : NULL, au lieu d’une erreur
  from_base64: each(x => `nullIf(tryBase64Decode(${x}), '')`, true),
  // « + » pour une espace ; URL_ENCODE_COMPONENT l’écrit %20
  url_encode: each(x => `encodeURLFormComponent(${x})`),
  url_encode_component: each(x => `encodeURLComponent(${x})`),
  url_decode: each(x => `decodeURLFormComponent(${x})`),
  // Un texte sort sans guillemets, un objet ou une liste en JSON ; clé absente, null ou texte qui n’est pas du JSON : NULL
  json_extract: (q, a) => {
    if (a.some(x => x.t === 'null')) return NULL();
    const path = jsonPath(textOf(q, a[1], fr`JSON_EXTRACT avec un chemin calculé`));
    if (!path) return unsupported(fr`le chemin « ${a[1].text} » de JSON_EXTRACT`);
    const at = [str(q, a[0]).sql, ...path].join(', ');
    return V(
      `multiIf(JSONType(${at}) = 'String', JSONExtractString(${at}), JSONType(${at}) = 'Null', NULL, JSONExtractRaw(${at}))`,
      'string',
      { nul: true }
    );
  },
  // Adresses
  cidr_match: (q, a) => {
    // Une adresse seule vaut un réseau d’une adresse
    const nets = a.slice(1).map(x => {
      const net = textOf(q, x, fr`CIDR_MATCH avec un réseau calculé`);
      if (/\//.test(net)) return `isIPAddressInRange(${a[0].sql}, ${chStr(net)})`;
      return `${wrap(a[0], P.add)} = ${chStr(net)}`;
    });
    const any = nets.join(' OR ');
    // isIPAddressInRange refuse NULL et la chaîne vide ; sans adresse, ES|QL rend NULL
    return V(a[0].nul ? `if(isNull(${a[0].sql}), NULL, ${any})` : any, 'bool', {
      nul: a[0].nul,
      p: a[0].nul ? P.atom : nets.length > 1 ? P.or : P.cmp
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
      to_unsigned_long: 'unsigned_long',
      to_ul: 'unsigned_long',
      to_ulong: 'unsigned_long',
      to_boolean: 'boolean',
      to_bool: 'boolean',
      to_datetime: 'datetime',
      to_dt: 'datetime',
      to_date_nanos: 'date_nanos',
      to_ip: 'ip',
      to_gauge: 'double'
    }).map(([f, t]) => [
      f,
      {
        arr: true,
        fn: (q, a, l, agg, n) => {
          if (a.length > 1 && String(a[1].text || a[1].sql) !== '10')
            unsupported(fr`${f.toUpperCase()} dans une autre base que 10`);
          // Les zéros de tête d’une adresse : refusés par défaut, comme isIPv4String
          const zeros = String(((n || {}).options || {}).leading_zeros || 'reject');
          if (zeros !== 'reject') unsupported(fr`TO_IP qui relit les zéros de tête`);
          return q.cast(a[0], t);
        }
      }
    ])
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
      const c = l.cols.get(a[0].v);
      if (c && c.t === 'map') {
        const here = `mapContains(${c.ref}, ${chStr(a[1].v)})`;
        const raw = `${c.ref}[${chStr(a[1].v)}]`;
        return V(`if(${here}, ${raw}, NULL)`, 'string', { nul: true, raw, presence: here });
      }
      return q.field(l, `${a[0].v}.${a[1].v}`);
    }
  },
  st_x: (q, a) => V(lonOf(a[0], 1), 'float', { nul: true }),
  st_y: (q, a) => V(lonOf(a[0], 2), 'float', { nul: true }),
  categorize: {
    arr: true,
    fn: (q, a) => {
      q.ctx.stats.approx++;
      q.ctx.notes.add(
        'warn',
        fr`CATEGORIZE : regroupement approché`,
        fr`Elasticsearch réunit les messages dont les mots se ressemblent à 70 %. Le SQL réunit ceux qui ont les mêmes mots, dans le même ordre, une fois ôtés ceux qui portent un chiffre : des catégories plus fines, sous la même forme de motif.`
      );
      if (a[0].t === 'null') return NULL();
      const words = x => `arrayFilter(x -> NOT match(x, '\\\\d'), extractAll(${x}, '[\\\\w][\\\\w.-]*'))`;
      // Sans aucun mot, pas de catégorie
      const motif = x => `nullIf(concat('.*?', arrayStringConcat(${words(x)}, '.+?'), '.*?'), '.*?.*?')`;
      if (!a[0].arr) return V(motif(a[0].nul ? `ifNull(${a[0].sql}, '')` : a[0].sql), 'string', { nul: true });
      return V(`arrayFilter(m -> isNotNull(m), arrayMap(v -> ${motif('v')}, ${a[0].sql}))`, 'string', { arr: true });
    }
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
    const t = q.time(l);
    // TBUCKET(n) seul : la période est celle du filtre de la requête
    const args = a.length === 1 && a[0].t !== 'span' ? [a[0], q.bound('from'), q.bound('to')] : a;
    return q.bucket(t, args, l);
  },
  trange: (q, a, l) => {
    const t = q.time(l);
    if (a.length === 1) {
      const d = a[0].t === 'span' ? a[0] : spanOf(q, [a[0]]);
      return V(`${t.sql} > now64(3) - ${d.sql}`, 'bool', { p: P.cmp });
    }
    // Un nombre y est une date en millisecondes
    const [x, y] = a.map(v => (v.t === 'int' ? q.cast(v, 'datetime') : q.like({ t: 'date' }, v)));
    return V(`${t.sql} > ${x.sql} AND ${t.sql} <= ${y.sql}`, 'bool', { p: P.and });
  },
  date_diff: (q, a) => {
    const unit = DIFF_UNIT[String(a[0].text || '').toLowerCase()];
    if (!unit) unsupported(fr`DATE_DIFF en « ${a[0].text} »`);
    const [x, y] = a.slice(1).map(v => q.like({ t: 'date' }, v));
    return V(`age('${unit}', ${x.sql}, ${y.sql})`, 'int', nulOf([x, y]));
  },
  date_format: (q, a) => {
    if (a.length > 1 && NAMED_ISO.test(a[0].text || '')) a = [a[1]];
    const [f, d] = a.length > 1 ? [a[0].text, a[1]] : ["yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", a[0]];
    if (f === undefined) unsupported(fr`DATE_FORMAT avec un format calculé`);
    if (d.t === 'null') return NULL();
    const x = q.like({ t: 'date' }, d).sql;
    const zone = chStr(q.zone || 'UTC');
    if (a.length < 2) return V(isoText(x, false, q.zone || 'UTC'), 'string', { nul: d.nul, win: d.win });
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
  date_parse: {
    raw: true,
    fn: (q, a, l, agg, n) => {
      const text = a.length > 1 ? a[1] : a[0];
      const v = q.scalar(q.ex(text, l, agg));
      const o = n.options || {};
      const zone = o.time_zone !== undefined ? String(o.time_zone) : q.zone || 'UTC';
      if (a.length < 2) return q.cast(v, 'datetime');
      if (v.t === 'null') return NULL();
      const f = q.scalar(q.ex(a[0], l, agg));
      const format = f.text !== undefined ? f.text : constantText(a[0]);
      if (/[xXVOz]/.test(String(format || '').replace(/'[^']*'/g, '')))
        unsupported(fr`DATE_PARSE avec un fuseau écrit x, X, V, O ou z`);
      if (format === undefined) unsupported(fr`DATE_PARSE avec un format calculé`);
      // Un jour sans mois (souvent « mm », les minutes, écrit pour « MM ») : Elasticsearch l’ignore, ClickHouse non
      const letters = String(format).replace(/'[^']*'/g, '');
      if (/d/.test(letters) && !/[ML]/.test(letters)) unsupported(fr`DATE_PARSE avec un jour sans mois`);
      return V(`parseDateTime64InJodaSyntaxOrNull(${v.sql}, ${chStr(joda(format))}, ${chStr(zone)})`, 'date', {
        nul: true,
        win: v.win
      });
    }
  },
  date_extract: (q, a) => {
    const f = EXTRACT[String(a[0].text || '').toLowerCase()];
    if (!f) unsupported(fr`DATE_EXTRACT de « ${a[0].text} »`);
    if (a[1].t === 'null') return NULL();
    const d = q.like({ t: 'date' }, a[1]);
    return V(f(d.sql, q.zone || 'UTC'), 'int', { nul: d.nul, win: d.win });
  },
  // Champs multivalués
  mv_count: { arr: true, fn: (q, a) => V(`nullIf(length(${q.array(a[0]).sql}), 0)`, 'int', { nul: true }) },
  mv_first: mvOrNull(x => `${x}[1]`, null, true),
  mv_last: mvOrNull(x => `${x}[-1]`, null, true),
  mv_min: mvOrNull((x, q, v) => (byRank(q, v) ? `arraySort(${byRank(q, v)}${x})[1]` : `arrayMin(${x})`)),
  mv_max: mvOrNull((x, q, v) => (byRank(q, v) ? `arraySort(${byRank(q, v)}${x})[-1]` : `arrayMax(${x})`)),
  mv_sum: mvOrNull(x => `arraySum(${x})`),
  mv_avg: mvOrNull(x => `arrayAvg(${x})`, 'float'),
  // La médiane d’entiers est un entier, arrondi vers le bas
  mv_median: {
    arr: true,
    fn: (q, a) => {
      if (a[0].t === 'null') return NULL();
      const x = q.array(a[0]).sql;
      const m = `arrayReduce('quantileExactInclusive(0.5)', ${x})`;
      return V(
        `if(empty(${x}), NULL, ${a[0].t === 'int' ? `toInt64(floor(${m}))` : m})`,
        a[0].t === 'int' ? 'int' : 'float',
        {
          nul: true,
          win: a[0].win
        }
      );
    }
  },
  mv_sort: {
    arr: true,
    fn: (q, a) =>
      V(
        `${a[1] && textOf(q, a[1], fr`MV_SORT avec un ordre calculé`).toLowerCase() === 'desc' ? 'arrayReverseSort' : 'arraySort'}(${byRank(q, a[0])}${q.array(a[0]).sql})`,
        a[0].t,
        { arr: true, win: a[0].win, k: a[0].k }
      )
  },
  mv_dedupe: {
    arr: true,
    fn: (q, a) => V(`arrayDistinct(${q.array(a[0]).sql})`, a[0].t, { arr: true, win: a[0].win, k: a[0].k })
  },
  mv_append: {
    arr: true,
    fn: (q, a) => {
      // Une valeur absente d’un côté : rien, et non l’autre côté
      if (a.some(x => x.t === 'null')) return NULL();
      const list = a.map(x => q.array(x).sql);
      const both = `arrayConcat(${list.join(', ')})`;
      const holes = a.map((x, i) =>
        x.arr && !/^\[/.test(x.sql) ? `empty(${list[i]})` : x.nul ? `isNull(${x.sql})` : null
      );
      const some = [...new Set(holes.filter(Boolean))];
      return V(some.length ? `if(${some.join(' OR ')}, [], ${both})` : both, merge(a), {
        arr: true,
        win: a.some(x => x.win),
        k: a[0].k
      });
    }
  },
  mv_concat: {
    arr: true,
    fn: (q, a) => {
      if (a[0].t === 'null' || a[1].t === 'null') return NULL();
      if (!a[0].arr) return Object.assign({}, str(q, a[0]), { col: false });
      textOf(q, a[1], fr`MV_CONCAT avec un séparateur calculé`);
      const x = q.ordered(a[0]);
      const list = a[0].t === 'string' ? x : `arrayMap(x -> ${q.text(V('x', a[0].t, { k: a[0].k })).sql}, ${x})`;
      return V(`if(empty(${a[0].sql}), NULL, arrayStringConcat(${list}, ${a[1].sql}))`, 'string', {
        nul: true,
        win: a[0].win
      });
    }
  },
  mv_slice: {
    arr: true,
    fn: (q, a) => {
      const [i, j] = [a[1], a[2] || a[1]].map(x => Number(x.sql));
      if (![i, j].every(Number.isInteger)) unsupported(fr`MV_SLICE avec des bornes calculées`);
      const x = q.ordered(a[0]);
      const from = i >= 0 ? i + 1 : i;
      return V(
        i >= 0 === j >= 0
          ? `arraySlice(${x}, ${from}, ${j - i + 1})`
          : `arraySlice(${x}, ${from}, length(${x}) ${j < 0 ? `- ${-j - 1}` : `+ ${j + 1}`} - ${i})`,
        a[0].t,
        { arr: true, win: a[0].win, k: a[0].k }
      );
    }
  },
  mv_contains: { arr: true, fn: (q, a) => V(`hasAll(${q.array(a[0]).sql}, ${q.array(a[1]).sql})`, 'bool') },
  mv_intersects: { arr: true, fn: (q, a) => V(`hasAny(${q.array(a[0]).sql}, ${q.array(a[1]).sql})`, 'bool') },
  mv_zip: {
    arr: true,
    fn: (q, a) =>
      V(zip(q.ordered(a[0]), q.ordered(a[1]), a[2] ? a[2].sql : "','"), 'string', {
        arr: true,
        win: a.some(x => x.win)
      })
  },
  // Recherche
  match: { raw: true, fn: (q, a, l, agg, n) => search('match', q, a, l, n) },
  match_phrase: { raw: true, fn: (q, a, l, agg, n) => search('match_phrase', q, a, l, n) },
  qstr: {
    raw: true,
    fn: (q, a, l, agg, n) =>
      q.clause(l, null, { query_string: Object.assign({ query: String(q.constant(a[0])) }, n.options) })
  },
  kql: { raw: true, fn: (q, a, l) => q.clause(l, null, kqlTranslate(String(q.constant(a[0])), {})) }
};
// MATCH(champ, texte, options) : la clause DSL du même nom, avec les mêmes options
function search(type, q, a, l, n) {
  const f = a[0].t === 'cast' && a[0].a.t === 'field' ? a[0].a : a[0];
  if (f.t !== 'field') return unsupported(fr`${type.toUpperCase()} sur une expression`);
  const query = q.constant(a[1]);
  const { boost, ...options } = n.options || {};
  return q.clause(l, f.v, {
    [type]: { [f.v]: Object.keys(options).length ? Object.assign({ query }, options) : query }
  });
}
// Texte d’une suite de constantes : CONCAT("yyyy-MM-dd", " Z")
function constantText(n) {
  if (n.t === 'str') return n.v;
  if (n.t !== 'call' || n.name !== 'concat') return undefined;
  const parts = n.args.map(constantText);
  return parts.includes(undefined) ? undefined : parts.join('');
}
/** Chemin d’un JSON_EXTRACT ($.a.b[0]['c.d']) en arguments de JSONExtract ; null quand il ne se lit pas. */
function jsonPath(text) {
  let rest = String(text).trim().replace(/^\$/, '');
  const out = [];
  while (rest) {
    const m =
      /^\[\s*(\d+)\s*\]/.exec(rest) ||
      /^\[\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")\s*\]/.exec(rest) ||
      (out.length || /^\./.test(rest) ? /^\.([^.[\]]+)/ : /^([^.[\]]+)/).exec(rest);
    if (!m) return null;
    if (m[0][0] === '[' && /^\d+$/.test(m[1] || '')) out.push(String(+m[1] + 1));
    else out.push(chStr((m[1] ?? m[2] ?? '').replace(/\\(.)/g, '$1')));
    rest = rest.slice(m[0].length);
  }
  return out;
}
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
// Format nommé d’Elasticsearch qui écrit une date ISO complète
const NAMED_ISO = /^(strict_)?date_(optional_)?time$|^iso8601$/;
// Motif de date Java → Joda : mêmes lettres, à deux près (e : jour de la semaine)
const joda = f => {
  if (/^[a-z]+(_[a-z]+)+$|^iso8601$/.test(f)) unsupported(fr`le format de date nommé « ${f} »`);
  return String(f).replace(/u/g, 'y');
};
const AUTO_MS = [
  1, 10, 50, 100, 1000, 5000, 10000, 30000, 60000, 300000, 600000, 1800000, 3600000, 10800000, 43200000, 86400000
];

/*
 * Arguments admis : [au moins, au plus, options]. Ce qu’une fonction accepte dans Elasticsearch et que la traduction ne lit
 * pas n’y figure pas : la requête est alors « à reprendre », au lieu de rendre un autre résultat sans le dire.
 */
const MANY = 99;
const MATCH_OPTIONS = [
  'operator',
  'minimum_should_match',
  'zero_terms_query',
  'fuzziness',
  'prefix_length',
  'boost',
  'lenient',
  'max_expansions'
];
const ARITY = Object.assign(
  Object.fromEntries(Object.keys(FN).map(f => [f, [1, 1]])),
  Object.fromEntries(Object.keys(AGG).map(f => [f, [1, 1]])),
  Object.fromEntries('pi e tau now'.split(' ').map(f => [f, [0, 0]])),
  Object.fromEntries(
    'nullif pow atan2 hypot left right repeat starts_with ends_with contains split json_extract field_extract date_trunc date_extract mv_append mv_concat mv_contains mv_intersects percentile weighted_avg'
      .split(' ')
      .map(f => [f, [2, 2]])
  ),
  {
    case: [2, MANY],
    coalesce: [1, MANY],
    greatest: [1, MANY],
    least: [1, MANY],
    concat: [1, MANY],
    round: [1, 2],
    round_to: [2, MANY],
    log: [1, 2],
    substring: [2, 3],
    locate: [2, 3],
    replace: [3, 3],
    cidr_match: [2, MANY],
    to_long: [1, 2],
    to_integer: [1, 2],
    to_int: [1, 2],
    to_ip: [1, 1, ['leading_zeros']],
    bucket: [2, 4],
    tbucket: [1, 3],
    trange: [1, 2],
    date_diff: [3, 3],
    date_format: [1, 2],
    date_parse: [1, 2, ['time_zone']],
    mv_sort: [1, 2],
    mv_slice: [2, 3],
    mv_zip: [2, 3],
    match: [2, 2, MATCH_OPTIONS],
    match_phrase: [2, 2, ['slop', 'zero_terms_query', 'boost']],
    qstr: [
      1,
      1,
      ['default_field', 'fields', 'default_operator', 'minimum_should_match', 'boost', 'lenient', 'analyze_wildcard']
    ],
    count: [0, 1],
    // Le deuxième argument de COUNT_DISTINCT règle la précision d’une estimation : le compte est exact ici
    count_distinct: [1, 2],
    sample: [1, 2],
    top: [2, 4],
    first: [1, 2],
    last: [1, 2],
    earliest: [1, 2],
    latest: [1, 2]
  }
);

// Noms des fonctions connues, en minuscules
export const ESQL_FUNCTIONS = [...Object.keys(ARITY), ...Object.keys(OVER_TIME)];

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
const UA_TYPE = [
  ['(?i)bot|spider|crawler', 'Robot'],
  ['iPad|Tablet', 'Tablet'],
  ['Mobile|iPhone|Android', 'Phone']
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
    const first = commands => {
      const c = commands[0];
      return (c.indices || []).join(',') || (c.subs && c.subs.length ? first(c.subs[0]) : '');
    };
    return first(esqlParse(text).commands);
  } catch {
    return '';
  }
}
// APPROXIMATION : la mesure est calculée en entier, sans intervalle de confiance
const SETTINGS = new Set(['unmapped_fields', 'time_zone', 'approximation']);
const isOn = v => v !== undefined && !/^(false|null)$/i.test(String(v));
const mergeZone = (cfg, zone) =>
  Object.assign({}, cfg, { clickhouse: Object.assign({}, cfg.clickhouse, { query_zone: zone }) });
function bindTable(ctx, index) {
  const { table, matched } = resolveTable(ctx, index);
  ctx.index = index;
  ctx.table = table;
  ctx.cfg = tableConfig(ctx.cfg0, table);
  ctx.schema = hasSchema(ctx.cfg);
  return { table, matched };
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
  for (const k of Object.keys(ast.set))
    if (!SETTINGS.has(k))
      return { unsupported: fr`l’option SET ${k}`, table: '', matched: null, index: opts.index || '' };
  if (ast.set.time_zone) {
    // Le fuseau de la requête vaut pour toutes ses dates : arrondis, lecture et écriture, recherches comprises
    try {
      cfg = mergeZone(cfg, zoneOf(cfg, String(ast.set.time_zone)) || 'UTC');
    } catch (e) {
      return { unsupported: e.message, table: '', matched: null, index: opts.index || '' };
    }
  }
  const ctx = makeDslCtx(cfg);
  ctx.columns = new Set();
  ctx.opts = {};
  ctx.cfg0 = cfg;
  const own = (ast.commands[0].indices || []).join(',');
  const index = opts.index || own || esqlSource(src);
  let table, matched;
  try {
    ({ table, matched } = bindTable(ctx, index));
  } catch (e) {
    return { error: e.message };
  }
  // Le motif donné par le tableau de bord tient lieu de celui de la requête
  if (own) ctx.index = own;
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
  if (isOn(ast.set.approximation) && ast.commands.some(c => c.cmd === 'stats')) {
    ctx.stats.approx++;
    ctx.notes.add(
      'warn',
      fr`Mesures exactes au lieu d’approchées`,
      fr`SET approximation demande une estimation sur un échantillon, avec un intervalle de confiance par mesure. La traduction lit toutes les lignes : ses valeurs sont exactes, et les colonnes d’intervalle manquent. Pour aller plus vite, lisez un échantillon avec SAMPLE sur une table MergeTree qui a une clé d’échantillonnage.`
    );
  }
  if (q.strangers.size) {
    ctx.stats.approx++;
    ctx.notes.add(
      'warn',
      fr`Colonnes inconnues du schéma`,
      fr`${[...q.strangers].join(', ')} : le schéma de ${table} ne les décrit pas, et ClickHouse refusera la requête si elles n’existent pas. Complétez clickhouse.columns, ou vérifiez leur nom.`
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
