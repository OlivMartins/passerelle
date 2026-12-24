/* Passerelle — moteur : lecture d’une requête ES|QL (lexique et arbre), sans traduction */
import { fr } from '../i18n/index.js';

/*
 * esqlParse(texte) → { set, commands }
 *   set       options posées par SET, { unmapped_fields: 'nullify' }
 *   commands  la source, puis les étapes : { cmd: 'from' | 'ts' | 'row' | 'where' | 'stats' | …, … }
 *
 * Expression : { t, s, … }, « s » étant le texte d’origine (une mesure sans nom s’appelle comme elle s’écrit)
 *   num v · str v · bool v · null · param v (?nom) · name v (??nom) · field v · span n unit · list items
 *   call name args · bin op a b · not a · neg a · in a list neg · isnull a neg · like a list neg kind · cast a type
 */
export class EsqlError extends Error {}
const OTHER_COMMANDS = new Set(
  'change_point completion fuse highlight insist metrics_info mmr promql rerank sample score show ts_info'.split(' ')
);

const UNITS = new Map(
  Object.entries({
    ms: 'ms millisecond milliseconds',
    s: 's sec second seconds',
    m: 'm min minute minutes',
    h: 'h hour hours',
    d: 'd day days',
    w: 'w week weeks',
    M: 'mo month months',
    q: 'q quarter quarters',
    y: 'y yr year years'
  }).flatMap(([u, names]) => names.split(' ').map(n => [n, u]))
);
export const esqlUnit = name => UNITS.get(String(name).toLowerCase()) || null;

/* ---------- Lexique ---------- */
const ESC = { n: '\n', r: '\r', t: '\t', '"': '"', '\\': '\\' };
const OPS = [
  '==',
  '!=',
  '=~',
  '<=',
  '>=',
  '::',
  '??',
  '<',
  '>',
  '=',
  '+',
  '-',
  '*',
  '/',
  '%',
  '(',
  ')',
  '[',
  ']',
  ',',
  '|',
  ':',
  ';',
  '.',
  '?',
  '{',
  '}'
];
// Lexèmes { k: num | str | quoted | id | op, v, from, to } : pour l’analyse, et pour masquer une requête (masque.js)
export function esqlTokens(src) {
  const out = [];
  let i = 0;
  const push = (k, v, from) => out.push({ k, v, from, to: i });
  while (i < src.length) {
    const c = src[i];
    const from = i;
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (src.startsWith('//', i)) {
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    if (src.startsWith('/*', i)) {
      const end = src.indexOf('*/', i + 2);
      if (end < 0) throw new EsqlError(fr`commentaire non fermé`);
      i = end + 2;
      continue;
    }
    if (src.startsWith('"""', i)) {
      let end = src.indexOf('"""', i + 3);
      if (end < 0) throw new EsqlError(fr`chaîne non fermée`);
      // """a""""" : les guillemets en trop appartiennent à la chaîne
      while (src[end + 3] === '"') end++;
      i = end + 3;
      push('str', src.slice(from + 3, end), from);
      continue;
    }
    if (c === '"') {
      let v = '';
      i++;
      for (;;) {
        if (i >= src.length || src[i] === '\n') throw new EsqlError(fr`chaîne non fermée`);
        if (src[i] === '\\') {
          if (!(src[i + 1] in ESC)) throw new EsqlError(fr`échappement « \\${src[i + 1] || ''} » inconnu`);
          v += ESC[src[i + 1]];
          i += 2;
        } else if (src[i] === '"') break;
        else v += src[i++];
      }
      i++;
      push('str', v, from);
      continue;
    }
    if (c === '`') {
      let v = '';
      i++;
      for (;;) {
        if (i >= src.length) throw new EsqlError(fr`nom entre accents graves non fermé`);
        if (src[i] === '`') {
          if (src[i + 1] !== '`') break;
          i++;
        }
        v += src[i++];
      }
      i++;
      push('quoted', v, from);
      continue;
    }
    const num = /^(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i));
    if (num) {
      i += num[0].length;
      push('num', num[0], from);
      continue;
    }
    const id = /^[A-Za-z_@][A-Za-z0-9_@]*/.exec(src.slice(i));
    if (id) {
      i += id[0].length;
      push('id', id[0], from);
      continue;
    }
    const op = OPS.find(o => src.startsWith(o, i));
    if (!op) throw new EsqlError(fr`caractère « ${c} » inattendu`);
    i += op.length;
    push('op', op, from);
  }
  return out;
}

/* ---------- Arbre ---------- */
const MAX_DEPTH = 200;
export function esqlParse(text) {
  const src = String(text || '');
  const T = esqlTokens(src);
  let p = 0;
  let depth = 0;
  const at = (k, v, n = 0) => {
    const t = T[p + n];
    return !!t && t.k === k && (v === undefined || (k === 'id' ? t.v.toLowerCase() === v : t.v === v));
  };
  const op = (v, n) => at('op', v, n);
  const kw = (v, n) => at('id', v, n);
  const take = (k, v) => (at(k, v) ? T[p++] : null);
  const near = () => (T[p] ? fr` près de « ${src.slice(T[p].from, T[p].from + 30).split('\n')[0]} »` : fr` à la fin`);
  const need = (k, v) => {
    const t = take(k, v);
    if (!t) throw new EsqlError(fr`« ${v || k} » attendu${near()}`);
    return t;
  };
  const deeper = fn => {
    if (++depth > MAX_DEPTH) throw new EsqlError(fr`expression trop imbriquée`);
    try {
      return fn();
    } finally {
      depth--;
    }
  };
  const from = () => (T[p] ? T[p].from : src.length);
  const mk = (start, node) => Object.assign(node, { s: src.slice(start, T[p - 1] ? T[p - 1].to : start) });

  // Nom de champ : a.b.`c d`.e, avec ou sans motif (KEEP a.*)
  function name(glob) {
    const start = from();
    const seg = () => {
      if (at('quoted')) return { v: T[p++].v, quoted: true };
      let v = '';
      // Un motif colle ses étoiles aux lettres : foo*, *.bar
      while (at('id') || at('num') || (glob && op('*'))) {
        if (v && T[p].from !== T[p - 1].to) break;
        v += T[p++].v;
      }
      if (!v) throw new EsqlError(fr`nom de champ attendu${near()}`);
      return { v };
    };
    const parts = [seg()];
    while (op('.')) {
      p++;
      parts.push(seg());
    }
    const node = mk(start, { t: 'field', v: parts.map(x => x.v).join('.') });
    if (glob && parts.some(x => !x.quoted && x.v.includes('*'))) node.glob = true;
    return node;
  }
  const param = () => {
    const start = from();
    const id = op('??');
    p++;
    const t = T[p++];
    if (!t || (t.k !== 'id' && t.k !== 'num')) throw new EsqlError(fr`nom de paramètre attendu${near()}`);
    return mk(start, { t: id ? 'name' : 'param', v: t.v });
  };
  function primary() {
    const start = from();
    const t = T[p];
    if (!t) throw new EsqlError(fr`expression attendue${near()}`);
    if (t.k === 'num') {
      p++;
      // « 15 minutes », « 30days »
      if (at('id') && esqlUnit(T[p].v) && /^\d+$/.test(t.v))
        return mk(start, { t: 'span', n: +t.v, unit: esqlUnit(T[p++].v) });
      return mk(start, { t: 'num', v: t.v });
    }
    if (t.k === 'str') {
      p++;
      return mk(start, { t: 'str', v: t.v });
    }
    if (op('?') || op('??')) return param();
    if (op('(')) {
      p++;
      const e = expr();
      need('op', ')');
      return mk(start, Object.assign({}, e, { par: true }));
    }
    if (op('[')) {
      p++;
      const items = [];
      while (!op(']')) {
        items.push(expr());
        if (!take('op', ',')) break;
      }
      need('op', ']');
      return mk(start, { t: 'list', items });
    }
    if (op('*')) {
      p++;
      return mk(start, { t: 'star' });
    }
    if (t.k === 'id' && !op('.', 1)) {
      const low = t.v.toLowerCase();
      if (!op('(', 1)) {
        if (low === 'true' || low === 'false') {
          p++;
          return mk(start, { t: 'bool', v: low === 'true' });
        }
        if (low === 'null') {
          p++;
          return mk(start, { t: 'null' });
        }
      }
    }
    if (((t.k === 'id' || t.k === 'quoted') && op('(', 1)) || (op('??') && op('(', 2))) {
      p += 2;
      return mk(start, call(t.v.toLowerCase()));
    }
    if (t.k === 'id' || t.k === 'quoted') return name(false);
    throw new EsqlError(fr`expression attendue${near()}`);
  }
  // Arguments d’un appel, parenthèse ouvrante déjà lue
  function call(fn) {
    const args = [];
    let options = null;
    while (!op(')')) {
      if (op('{')) options = map();
      else args.push(expr());
      if (!take('op', ',')) break;
    }
    need('op', ')');
    return { t: 'call', name: fn, args, ...(options && { options }) };
  }
  function map() {
    const out = {};
    need('op', '{');
    while (!op('}')) {
      const k = need('str').v;
      need('op', ':');
      const v = expr();
      out[k] = v.v !== undefined ? v.v : v;
      if (!take('op', ',')) break;
    }
    need('op', '}');
    return out;
  }
  function postfix() {
    const start = from();
    let e = primary();
    if (e.t === 'name' && op('(')) {
      p++;
      e = mk(start, Object.assign(call(''), { fn: e }));
    }
    while (op('::')) {
      p++;
      e = mk(start, { t: 'cast', a: e, type: need('id').v.toLowerCase() });
    }
    return e;
  }
  function unary() {
    const start = from();
    if (op('-') || op('+')) {
      const neg = T[p++].v === '-';
      const a = deeper(unary);
      if (a.t === 'num') return mk(start, { t: 'num', v: !neg ? a.v : a.v[0] === '-' ? a.v.slice(1) : `-${a.v}` });
      return neg ? mk(start, { t: 'neg', a }) : a;
    }
    return postfix();
  }
  const binary = (next, ops) => () => {
    const start = from();
    let a = next();
    while (T[p] && T[p].k === 'op' && ops.includes(T[p].v)) {
      const o = T[p++].v;
      const b = next();
      a = mk(start, { t: 'bin', op: o, a, b });
    }
    return a;
  };
  const mul = binary(unary, ['*', '/', '%']);
  const add = binary(mul, ['+', '-']);
  function patterns() {
    const one = () => {
      const x = primary();
      if (x.t !== 'str' && x.t !== 'param') throw new EsqlError(fr`motif attendu${near()}`);
      return x;
    };
    if (!take('op', '(')) return [one()];
    const list = [one()];
    while (take('op', ',')) list.push(one());
    need('op', ')');
    return list;
  }
  function comparison() {
    const start = from();
    const a = add();
    if (T[p] && T[p].k === 'op' && ['==', '!=', '=~', '<', '<=', '>', '>='].includes(T[p].v)) {
      const o = T[p++].v;
      return mk(start, { t: 'bin', op: o, a, b: add() });
    }
    // champ:"mots" — opérateur de recherche
    if (op(':') && a.t !== 'num') {
      p++;
      return mk(start, { t: 'match', a, b: primary() });
    }
    if (kw('is')) {
      p++;
      const neg = !!take('id', 'not');
      need('id', 'null');
      return mk(start, { t: 'isnull', a, neg });
    }
    const neg = kw('not') && (kw('in', 1) || kw('like', 1) || kw('rlike', 1)) ? !!T[p++] : false;
    if (kw('in')) {
      p++;
      need('op', '(');
      if (kw('from') || kw('ts') || kw('row')) {
        const q = pipeline();
        need('op', ')');
        return mk(start, { t: 'insub', a, q, neg });
      }
      const list = [expr()];
      while (take('op', ',')) list.push(expr());
      need('op', ')');
      return mk(start, { t: 'in', a, list, neg });
    }
    if (kw('like') || kw('rlike')) {
      const kind = T[p++].v.toLowerCase();
      return mk(start, { t: 'like', kind, a, list: patterns(), neg });
    }
    return a;
  }
  function negation() {
    const start = from();
    if (kw('not')) {
      p++;
      return mk(start, { t: 'not', a: deeper(negation) });
    }
    return comparison();
  }
  const logic = (next, word) => () => {
    const start = from();
    let a = next();
    while (kw(word)) {
      p++;
      a = mk(start, { t: 'bin', op: word, a, b: next() });
    }
    return a;
  };
  const conj = logic(negation, 'and');
  const disj = logic(conj, 'or');
  function expr() {
    return deeper(disj);
  }
  // « nom = expression » ou « expression » ; filter : WHERE admis derrière chaque mesure
  function item(filter) {
    const start = from();
    let as = null;
    const save = p;
    if (at('id') || at('quoted') || op('??')) {
      try {
        const n = op('??') ? param() : name(false);
        if (op('=')) {
          p++;
          as = n;
        } else p = save;
      } catch {
        p = save;
      }
    }
    const from0 = from();
    const e = expr();
    const out = { as: as ? as.v : null, e, text: src.slice(from0, T[p - 1].to), s: src.slice(start, T[p - 1].to) };
    if (as && as.t === 'name') out.asParam = as.v;
    if (filter && kw('where')) {
      p++;
      out.where = expr();
      out.text = src.slice(from0, T[p - 1].to);
    }
    return out;
  }
  const list = fn => {
    const out = [fn()];
    while (take('op', ',')) out.push(fn());
    return out;
  };
  // Motifs d’index : ce qui se touche, jusqu’à une virgule, une barre ou METADATA
  function indices() {
    const names = [];
    const subs = [];
    do {
      if (op('(')) {
        p++;
        subs.push(pipeline());
        need('op', ')');
        continue;
      }
      if (at('str')) {
        names.push(...T[p++].v.split(',').map(x => x.trim()));
        continue;
      }
      let end = null;
      const s = from();
      while (T[p] && !op(',') && !op('|') && !op(')') && (end === null || T[p].from === end)) end = T[p++].to;
      if (end === null) throw new EsqlError(fr`nom d’index attendu${near()}`);
      names.push(src.slice(s, end).replace(/"/g, ''));
    } while (take('op', ','));
    let metadata = [];
    if (take('id', 'metadata')) metadata = list(() => name(false).v);
    return { indices: names, metadata, subs };
  }
  const by = () => (take('id', 'by') ? list(() => item(false)) : []);
  function command() {
    const start = from();
    const t = need('id');
    const c = t.v.toLowerCase();
    const done = o => mk(start, Object.assign({ cmd: c }, o));
    switch (c) {
      case 'from':
      case 'ts':
        return done(indices());
      case 'row':
        return done({ items: list(() => item(false)) });
      case 'where':
        return done({ e: expr() });
      case 'eval':
        return done({ items: list(() => item(false)) });
      case 'stats':
        return done({ items: kw('by') ? [] : list(() => item(true)), by: by() });
      case 'inline':
      case 'inlinestats':
        if (c === 'inline') need('id', 'stats');
        return Object.assign(done({ items: list(() => item(true)), by: by() }), { cmd: 'inline' });
      case 'sort':
        return done({
          items: list(() => {
            const e = expr();
            const dir = take('id', 'desc') ? 'desc' : take('id', 'asc') ? 'asc' : 'asc';
            let nulls = null;
            if (take('id', 'nulls')) nulls = need('id').v.toLowerCase();
            return { e, dir, nulls };
          })
        });
      case 'limit': {
        const n = primary();
        return done({ n: n.t === 'num' ? +n.v : n, by: by() });
      }
      case 'keep':
      case 'drop':
        return done({ fields: list(() => (op('??') ? param() : name(true))) });
      case 'rename':
        return done({
          items: list(() => {
            const a = name(true);
            if (take('op', '=')) return { from: name(true).v, to: a.v };
            need('id', 'as');
            return { from: a.v, to: name(true).v };
          })
        });
      case 'mv_expand':
        return done({ field: name(false) });
      case 'grok':
      case 'dissect': {
        const e = primary();
        const patterns = list(() => need('str').v);
        let sep = '';
        if (take('id', 'append_separator')) {
          need('op', '=');
          sep = need('str').v;
        }
        return done({ e, patterns, sep });
      }
      case 'user_agent':
      case 'uri_parts':
      case 'registered_domain': {
        const prefix = name(false).v;
        need('op', '=');
        const e = expr();
        const options = take('id', 'with') ? map() : {};
        return done({ prefix, e, options });
      }
      case 'fork': {
        const branches = [];
        while (take('op', '(')) {
          const steps = [command()];
          while (take('op', '|')) steps.push(command());
          need('op', ')');
          branches.push(steps);
        }
        return done({ branches });
      }
      case 'lookup':
      case 'left':
      case 'inner': {
        need('id', 'join');
        const { indices: idx } = joinIndex();
        need('id', 'on');
        return Object.assign(done({ index: idx, on: list(expr) }), { cmd: 'join' });
      }
      case 'enrich': {
        const policy = need('id').v;
        const on = take('id', 'on') ? name(false).v : null;
        const fields = take('id', 'with') ? list(() => item(false)) : [];
        return done({ policy, on, fields });
      }
      default:
        // Une commande d’ES|QL que Passerelle ne traduit pas n’est pas une faute de frappe
        if (OTHER_COMMANDS.has(String(t.v).toLowerCase()))
          throw Object.assign(new EsqlError(String(t.v)), { command: String(t.v).toUpperCase() });
        throw new EsqlError(fr`commande « ${t.v} » inconnue`);
    }
  }
  function joinIndex() {
    let end = null;
    const s = from();
    while (T[p] && (end === null || T[p].from === end)) end = T[p++].to;
    // LOOKUP JOIN "table" ou """table"""
    return { indices: src.slice(s, end).replace(/^"+|"+$/g, '') };
  }
  function pipeline() {
    const out = [command()];
    if (!['from', 'ts', 'row'].includes(out[0].cmd))
      throw new EsqlError(fr`une requête commence par FROM, TS ou ROW, pas par ${out[0].cmd.toUpperCase()}`);
    while (take('op', '|')) out.push(command());
    return out;
  }
  const set = {};
  while (kw('set')) {
    p++;
    const k = need('id').v.toLowerCase();
    need('op', '=');
    const v = primary();
    set[k] = v.v;
    need('op', ';');
  }
  const commands = pipeline();
  take('op', ';');
  if (T[p]) throw new EsqlError(fr`texte inattendu${near()}`);
  return { set, commands };
}
