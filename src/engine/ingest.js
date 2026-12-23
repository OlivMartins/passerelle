/* Passerelle — moteur partie 5 : ingest pipelines Elasticsearch → VRL */
import {
  dissectRegex,
  escRe,
  isObj,
  makeNotes,
  oneLine,
  P_ANG,
  P_TYPES,
  ptokens,
  segName,
  verdictOf,
  vq,
  vraw
} from './base.js';
import {
  compName,
  isoParse,
  dateArgs,
  dateLetters,
  joda2strf,
  lsList,
  uniq,
  vectorDocument,
  zoneNote
} from './logstash.js';
import { clickhouseOutput } from './sink.js';
import { aihHoles, AIH_ANCHOR } from './aihelp/holes.js';
import { fr, french, lazy } from '../i18n/index.js';

// VRL ne lit pas la notation 1e18 : le flottant est écrit en décimal
// Plafond de lignes recopiées pour un groupe de fonctions récursives : au-delà, Vector consomme des gigaoctets à compiler
const INLINE_LINES = 2500;
// Blocs imbriqués au plus dans une copie récursive : la mémoire de compilation de Vector croît très vite avec l’imbrication
// (≈ 0,5 Go à 26 niveaux, plus de 5 Go à 50)
const INLINE_NEST = 34;
const INLINE_NEST_MANY = 24;
// Lignes recopiées au plus par l’ensemble des fonctions récursives d’un script
const SCRIPT_INLINE_LINES = 3000;
// Niveaux recopiés au moins pour qu’une fonction récursive soit traduite
const REC_MIN = 3;
// Tours au plus d’une boucle dont le nombre de tours n’est pas connu à l’entrée (while, for à condition quelconque)
const LOOP_MAX = 1024;
class InlineTooBig extends Error {}
// Groupes de fonctions récursives d’un script : composantes fortement connexes du graphe des appels (Tarjan). Chaque
// fonction d’un cycle reçoit fn.group = { sites } : nombre d’appels internes au groupe, qui fixe la profondeur recopiable.
function plRecursion(fns) {
  if (fns.analysed) return;
  fns.analysed = true;
  const calls = new Map();
  for (const [name, fn] of fns) {
    const out = [];
    const walk = x => {
      if (Array.isArray(x)) x.forEach(walk);
      else if (x && typeof x === 'object') {
        if (x.k === 'call' && fns.has(x.name)) out.push(x.name);
        Object.values(x).forEach(walk);
      }
    };
    walk(fn.body);
    calls.set(name, out);
  }
  let index = 0;
  const idx = new Map();
  const low = new Map();
  const stack = [];
  const on = new Set();
  const strong = v => {
    idx.set(v, index);
    low.set(v, index);
    index++;
    stack.push(v);
    on.add(v);
    for (const w of new Set(calls.get(v))) {
      if (!idx.has(w)) {
        strong(w);
        low.set(v, Math.min(low.get(v), low.get(w)));
      } else if (on.has(w)) low.set(v, Math.min(low.get(v), idx.get(w)));
    }
    if (low.get(v) === idx.get(v)) {
      const comp = [];
      let w;
      do {
        w = stack.pop();
        on.delete(w);
        comp.push(w);
      } while (w !== v);
      const members = new Set(comp);
      const sites = comp.reduce((n, m) => n + calls.get(m).filter(c => members.has(c)).length, 0);
      if (sites > 0) {
        const g = { sites };
        for (const m of comp) fns.get(m).group = g;
      }
    }
  };
  for (const name of fns.keys()) if (!idx.has(name)) strong(name);
}
// Types Painless sans identité d’objet : une variable de ces types n’est jamais une référence
const PL_SCALAR = new Set(['str', 'int', 'num', 'bool', 'null', 're', 'ts', 'tok', 'cidr']);
// Chemin dont la base (une conversion de type) est remplacée par l’expression convertie
// Origine de x = x.a.b : le chemin relatif à x, posé sur l’ancienne origine de x
function rebaseLv(lv, name, base) {
  if (lv.k === 'member' || lv.k === 'index') return Object.assign({}, lv, { obj: rebaseLv(lv.obj, name, base) });
  return lv.k === 'id' && lv.v === name ? base : lv;
}
function rebase(t, inner) {
  return t.k === 'member' || t.k === 'index' ? Object.assign({}, t, { obj: rebase(t.obj, inner) }) : inner;
}
function vrlExp(lit) {
  const n = Number(lit);
  if (!Number.isFinite(n)) return lit;
  let t = String(n);
  if (/e/i.test(t)) t = Math.abs(n) >= 1 ? BigInt(n).toString() : n.toFixed(30).replace(/0+$/, '');
  return t.includes('.') ? t : `${t}.0`;
}
/*
 * YAML des paquets d’intégration Elastic (elasticsearch/ingest_pipeline/default.yml) : tables et listes en blocs,
 * listes « - clé: valeur », scalaires simples ou entre guillemets, blocs | et >, collections [a, b] et {a: b},
 * commentaires. Ancres, alias et balises ne sont pas lus : le texte les garde tels quels.
 */
export function yamlLoad(text) {
  const src = String(text)
    .replace(/\r\n?/g, '\n')
    .replace(/^\uFEFF/, '')
    .replace(/\t/g, '  ')
    .split('\n');
  const L = src.map((t, i) => ({ n: i + 1, raw: t }));
  let i = 0;
  const fail = (n, m) => {
    throw new Error(fr`YAML, ligne ${n} : ${m}`);
  };
  const indentOf = s => s.length - s.replace(/^ +/, '').length;
  // Fin de la partie utile : un # précédé d’un blanc, hors guillemets
  const code = s => {
    let q = null;
    for (let k = 0; k < s.length; k++) {
      const c = s[k];
      if (q) {
        if (c === q) {
          if (q === "'" && s[k + 1] === "'") k++;
          else q = null;
        } else if (q === '"' && c === '\\') k++;
      } else if ((c === '"' || c === "'") && (k === 0 || /[\s:\-\[,{]/.test(s[k - 1]))) q = c;
      else if (c === '#' && (k === 0 || /\s/.test(s[k - 1]))) return s.slice(0, k).replace(/\s+$/, '');
    }
    return s.replace(/\s+$/, '');
  };
  const blank = k =>
    k >= L.length || code(L[k].raw).trim() === '' || /^\s*---\s*$/.test(L[k].raw) || /^\s*\.\.\.\s*$/.test(L[k].raw);
  const skip = () => {
    while (i < L.length && blank(i)) i++;
  };
  function dq(s, n) {
    return s.replace(/\\(?:x([0-9a-fA-F]{2})|u([0-9a-fA-F]{4})|U([0-9a-fA-F]{8})|(.))/g, (m, x, u, U, e) => {
      if (x || u || U) return String.fromCodePoint(parseInt(x || u || U, 16));
      const map = {
        n: '\n',
        t: '\t',
        r: '\r',
        0: '\0',
        '"': '"',
        '\\': '\\',
        '/': '/',
        b: '\b',
        f: '\f',
        ' ': ' ',
        e: '\x1b',
        N: '\u0085',
        _: '\u00a0',
        L: '\u2028',
        P: '\u2029'
      };
      if (map[e] === undefined) fail(n, fr`séquence d’échappement inconnue \\${e}`);
      return map[e];
    });
  }
  function plain(v) {
    if (/^(~|null|Null|NULL)$/.test(v)) return null;
    if (/^(true|True|TRUE)$/.test(v)) return true;
    if (/^(false|False|FALSE)$/.test(v)) return false;
    if (/^[-+]?\d+$/.test(v)) return Number(v);
    if (/^0x[0-9a-fA-F]+$/.test(v)) return parseInt(v, 16);
    if (/^[-+]?(\d+\.\d*|\.\d+|\d+)([eE][-+]?\d+)?$/.test(v)) return Number(v);
    return v;
  }
  // Collection [ … ] ou { … }, éventuellement sur plusieurs lignes
  function flow(s, n) {
    let k = 0;
    const ws = () => {
      while (k < s.length && /\s/.test(s[k])) k++;
    };
    const item = stop => {
      ws();
      if (s[k] === '[') {
        k++;
        const out = [];
        ws();
        while (s[k] !== ']') {
          if (k >= s.length) fail(n, fr`« ] » attendu`);
          out.push(item(',]'));
          ws();
          if (s[k] === ',') k++;
          ws();
        }
        k++;
        return out;
      }
      if (s[k] === '{') {
        k++;
        const out = {};
        ws();
        while (s[k] !== '}') {
          if (k >= s.length) fail(n, fr`« } » attendu`);
          const key = item(':,}');
          ws();
          let val = null;
          if (s[k] === ':') {
            k++;
            val = item(',}');
          }
          out[String(key)] = val;
          ws();
          if (s[k] === ',') k++;
          ws();
        }
        k++;
        return out;
      }
      if (s[k] === '"') {
        let j = k + 1;
        while (j < s.length && s[j] !== '"') {
          if (s[j] === '\\') j++;
          j++;
        }
        const v = dq(s.slice(k + 1, j), n);
        k = j + 1;
        return v;
      }
      if (s[k] === "'") {
        let j = k + 1;
        while (j < s.length && !(s[j] === "'" && s[j + 1] !== "'")) {
          if (s[j] === "'") j++;
          j++;
        }
        const v = s.slice(k + 1, j).replace(/''/g, "'");
        k = j + 1;
        return v;
      }
      let j = k;
      while (
        j < s.length &&
        !stop.includes(s[j]) &&
        !(s[j] === ':' && /\s/.test(s[j + 1] || ' ') && stop.includes(':'))
      )
        j++;
      const v = s.slice(k, j).trim();
      k = j;
      return plain(v);
    };
    const v = item('');
    ws();
    if (k < s.length) fail(n, fr`texte inattendu après la collection : « ${s.slice(k)} »`);
    return v;
  }
  // Valeur écrite sur la ligne d’une clé (ou d’un tiret), avec ses lignes de continuation
  function inline(v, n, parentIndent) {
    v = v.trim();
    if (/^[|>][-+0-9]*$/.test(v)) return block(v, parentIndent);
    if (v[0] === '[' || v[0] === '{') {
      let s = v;
      const open = v[0];
      const close = open === '[' ? ']' : '}';
      const depth = t => {
        let d = 0;
        let q = null;
        for (const c of t) {
          if (q) {
            if (c === q) q = null;
          } else if (c === '"' || c === "'") q = c;
          else if (c === '[' || c === '{') d++;
          else if (c === ']' || c === '}') d--;
        }
        return d;
      };
      while (depth(s) > 0 && i < L.length) {
        s += ' ' + code(L[i].raw).trim();
        i++;
      }
      if (depth(s) !== 0) fail(n, fr`« ${close} » attendu`);
      return flow(s, n);
    }
    if (v[0] === '"') {
      let s = v;
      while (!/^"(?:[^"\\]|\\.)*"$/.test(s) && i < L.length) {
        const t = L[i].raw.trim();
        s = s.endsWith('\\') ? s.slice(0, -1) + t : s + (t === '' ? '\n' : ' ' + t);
        i++;
      }
      const m = /^"((?:[^"\\]|\\.)*)"$/.exec(s);
      if (!m) fail(n, fr`chaîne entre guillemets non terminée`);
      return dq(m[1], n);
    }
    if (v[0] === "'") {
      let s = v;
      while (!/^'(?:[^']|'')*'$/.test(s) && i < L.length) {
        const t = L[i].raw.trim();
        s += t === '' ? '\n' : ' ' + t;
        i++;
      }
      const m = /^'((?:[^']|'')*)'$/.exec(s);
      if (!m) fail(n, fr`chaîne entre apostrophes non terminée`);
      return m[1].replace(/''/g, "'");
    }
    if (v[0] === '&' || v[0] === '*' || v[0] === '!')
      fail(n, fr`ancres, alias et balises YAML (${v[0]}) ne sont pas pris en charge`);
    // Scalaire simple sur plusieurs lignes : les lignes plus indentées le prolongent
    // Toute ligne plus indentée que la clé (ou que le tiret) prolonge le scalaire ; une ligne vide y fait un saut de ligne
    let s = v;
    while (i < L.length) {
      const raw = L[i].raw;
      if (raw.trim() === '') {
        let j = i;
        while (j < L.length && L[j].raw.trim() === '') j++;
        if (j < L.length && indentOf(L[j].raw) > parentIndent && code(L[j].raw).trim() !== '') {
          s += '\n'.repeat(j - i);
          i = j;
          continue;
        }
        break;
      }
      if (indentOf(raw) <= parentIndent || code(raw).trim() === '') break;
      s += (s.endsWith('\n') ? '' : ' ') + code(raw).trim();
      i++;
    }
    return plain(s);
  }
  function block(ind, keyIndent) {
    const body = [];
    let base = null;
    while (i < L.length) {
      const l = L[i].raw;
      if (l.trim() === '') {
        body.push('');
        i++;
        continue;
      }
      const k = indentOf(l);
      if (k <= keyIndent) break;
      if (base === null) base = k;
      body.push(l.slice(Math.min(base, k)));
      i++;
    }
    while (body.length && body[body.length - 1] === '') body.pop();
    const chomp = ind.includes('-') ? 'strip' : ind.includes('+') ? 'keep' : 'clip';
    let out;
    if (ind[0] === '>') {
      out = '';
      body.forEach((l, k) => {
        if (l === '') out += '\n';
        else if (k && body[k - 1] !== '' && !/^\s/.test(l) && !/^\s/.test(body[k - 1])) out += ' ' + l;
        else out += (k && body[k - 1] !== '' ? '\n' : '') + l;
      });
    } else out = body.join('\n');
    return chomp === 'strip' ? out : out + '\n';
  }
  const KEY = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s"'#\-?:,\[\]{}][^#]*?|-[^\s#][^#]*?)\s*:(?:\s+(.*)|$)/;
  function node(indent) {
    skip();
    if (i >= L.length) return null;
    const l = code(L[i].raw);
    const k = indentOf(l);
    if (k < indent) return null;
    if (/^\s*-(\s|$)/.test(l)) return seq(k);
    if (KEY.test(l.trim())) return map(k);
    const n = L[i].n;
    i++;
    return inline(l.trim(), n, k - 1);
  }
  function seq(indent) {
    const out = [];
    for (;;) {
      skip();
      if (i >= L.length) break;
      const l = code(L[i].raw);
      const k = indentOf(l);
      if (k !== indent || !/^\s*-(\s|$)/.test(l)) break;
      const n = L[i].n;
      const rest = l.slice(k + 1).replace(/^ +/, '');
      const at = k + 1 + (l.slice(k + 1).length - l.slice(k + 1).replace(/^ +/, '').length);
      i++;
      if (rest === '') out.push(node(indent + 1));
      else if (KEY.test(rest) && !/^["'[{]/.test(rest)) out.push(map(at, { text: rest, n }));
      else if (/^-(\s|$)/.test(rest)) {
        L.splice(i, 0, { n, raw: ' '.repeat(at) + rest });
        out.push(seq(at));
      } else out.push(inline(rest, n, k));
    }
    return out;
  }
  function map(indent, first) {
    const out = {};
    const entry = (text, n) => {
      const m = KEY.exec(text);
      if (!m) fail(n, fr`« clé: valeur » attendu, trouvé « ${text} »`);
      let key = m[1];
      if (key[0] === '"') key = dq(key.slice(1, -1), n);
      else if (key[0] === "'") key = key.slice(1, -1).replace(/''/g, "'");
      else key = key.trim();
      if (Object.prototype.hasOwnProperty.call(out, key)) fail(n, fr`clé « ${key} » en double`);
      const val = (m[2] || '').trim();
      if (val === '') {
        skip();
        if (i < L.length) {
          const nl = code(L[i].raw);
          const k = indentOf(nl);
          if (k > indent || (k === indent && /^\s*-(\s|$)/.test(nl))) {
            out[key] = node(k === indent ? indent : indent + 1);
            return;
          }
        }
        out[key] = null;
      } else out[key] = inline(val, n, indent);
    };
    if (first) entry(first.text, first.n);
    for (;;) {
      skip();
      if (i >= L.length) break;
      const l = code(L[i].raw);
      const k = indentOf(l);
      if (k < indent) break;
      if (k > indent) fail(L[i].n, fr`indentation inattendue`);
      if (/^\s*-(\s|$)/.test(l)) break;
      const n = L[i].n;
      i++;
      entry(l.trim(), n);
    }
    return out;
  }
  const v = node(0);
  skip();
  if (i < L.length) fail(L[i].n, fr`contenu inattendu après le document`);
  return v;
}

/*
 * Lecture des pipelines : corps JSON d’un PUT _ingest/pipeline/<nom> (console Kibana, plusieurs requêtes à la suite),
 * réponse de GET _ingest/pipeline ({ nom: définition }), définition seule ({ processors: […] }), requête
 * _simulate ({ pipeline: … }) ou YAML d’un paquet d’intégration.
 *   name : nom par défaut d’une définition seule (le nom du fichier)
 */
export function ingestRead(text, name) {
  const out = [];
  const errors = [];
  const s = String(text).replace(/^\uFEFF/, '');
  const add = (n, def, origin) => {
    if (!isObj(def)) {
      errors.push(fr`${origin} : définition de pipeline attendue`);
      return;
    }
    if (!Array.isArray(def.processors)) {
      errors.push(fr`${origin} : liste processors absente`);
      return;
    }
    out.push({ name: n, def, origin });
  };
  const fromObject = (o, origin) => {
    if (!isObj(o)) {
      errors.push(fr`${origin} : objet JSON attendu`);
      return;
    }
    if (Array.isArray(o.processors)) return add(o.name || name || 'pipeline', o, origin);
    if (isObj(o.pipeline) && Array.isArray(o.pipeline.processors)) return add(name || 'simulation', o.pipeline, origin);
    const entries = Object.entries(o);
    if (entries.length && entries.every(([, d]) => isObj(d) && Array.isArray(d.processors))) {
      entries.forEach(([n, d]) => add(n, d, `${origin}, pipeline ${n}`));
      return;
    }
    errors.push(fr`${origin} : ni processors, ni pipelines nommés`);
  };
  // Console : « PUT _ingest/pipeline/nom » suivi de son corps JSON
  if (/^\s*(PUT|POST)\s+\/?_ingest\/pipeline\//m.test(s)) {
    const re = /^[ \t]*(GET|PUT|POST|DELETE|HEAD)[ \t]+(\S+)[^\n]*$/gm;
    const reqs = [];
    let m;
    while ((m = re.exec(s)))
      reqs.push({
        verb: m[1],
        path: m[2],
        at: m.index,
        end: re.lastIndex,
        line: s.slice(0, m.index).split('\n').length
      });
    reqs.forEach((r, k) => {
      const body = s.slice(r.end, k + 1 < reqs.length ? reqs[k + 1].at : s.length).trim();
      const pm = /^\/?_ingest\/pipeline\/([^/?\s]+)(?:\/_simulate)?/.exec(r.path);
      if (!pm || r.verb === 'GET' || r.verb === 'DELETE' || r.verb === 'HEAD') return;
      if (/\/_simulate/.test(r.path)) return;
      let o;
      try {
        o = JSON.parse(body);
      } catch (e) {
        errors.push(fr`ligne ${r.line} : corps JSON illisible (${e.message})`);
        return;
      }
      add(decodeURIComponent(pm[1]), o, fr`ligne ${r.line}`);
    });
    return { pipelines: out, errors };
  }
  if (/^\s*[{[]/.test(s)) {
    let o;
    try {
      o = JSON.parse(s);
    } catch (e) {
      errors.push(fr`JSON illisible : ${e.message}`);
      return { pipelines: out, errors };
    }
    if (Array.isArray(o)) o.forEach((d, k) => fromObject(d, fr`élément ${k + 1}`));
    else fromObject(o, name || 'document');
    return { pipelines: out, errors };
  }
  let y;
  try {
    y = yamlLoad(s);
  } catch (e) {
    errors.push(e.message);
    return { pipelines: out, errors };
  }
  if (y === null || y === undefined) errors.push(fr`document vide`);
  else fromObject(y, name || 'document');
  return { pipelines: out, errors };
}

/*
 * Expression régulière Java (gsub, split, kv, Painless) → moteur regex de VRL (Rust). \w, \d et \s ne prennent
 * que l’ASCII en Java comme en Ruby ; \h désigne les blancs horizontaux ; \p{Alpha} et ses voisines sont ASCII.
 * ^ et $ gardent leur sens (sans (?m), le début et la fin du texte).
 */
const JAVA_POSIX = {
  Lower: 'a-z',
  Upper: 'A-Z',
  ASCII: '\\x00-\\x7F',
  Alpha: 'a-zA-Z',
  Digit: '0-9',
  Alnum: 'a-zA-Z0-9',
  Punct: '!-/:-@\\[-`{-~',
  Graph: '!-~',
  Print: ' -~',
  Blank: ' \\t',
  Cntrl: '\\x00-\\x1F\\x7F',
  XDigit: '0-9a-fA-F',
  Space: ' \\t\\n\\x0B\\f\\r'
};
const JAVA_CLASSES = {
  w: '0-9A-Za-z_',
  d: '0-9',
  s: ' \\t\\n\\x0B\\f\\r',
  h: ' \\t\\xA0\\x{1680}\\x{180e}\\x{2000}-\\x{200a}\\x{202f}\\x{205f}\\x{3000}'
};
// Construction que la traduction ne sait pas rendre : le processeur n’est pas traduit, avec cette raison
class IngestUnsupported extends Error {}
// Ce que le moteur d’expressions de VRL (crate regex de Rust, sans retour arrière) n’accepte pas
function javaReUnsupported(re, i, c, n, depth) {
  if (c === '(' && !depth && re[i + 1] === '?') {
    if (re[i + 2] === '=' || re[i + 2] === '!') return fr`anticipation (?=…) ou (?!…)`;
    if (re[i + 2] === '<' && (re[i + 3] === '=' || re[i + 3] === '!')) return fr`rétrospection (?<=…) ou (?<!…)`;
    if (re[i + 2] === '>') return fr`groupe atomique (?>…)`;
  }
  if (c === '\\' && /[1-9]/.test(n || '')) return fr`référence arrière \\${n}`;
  if (c === '\\' && n === 'k' && re[i + 2] === '<') return fr`référence arrière nommée \\k<…>`;
  if (!depth && c === '+' && i > 0 && /[*+?}]/.test(re[i - 1]) && re[i - 2] !== '\\')
    return fr`quantificateur possessif`;
  return null;
}
function javaRe(re) {
  re = String(re);
  let out = '';
  let depth = 0;
  for (let i = 0; i < re.length; i++) {
    const c = re[i];
    const bad = javaReUnsupported(re, i, c, re[i + 1], depth);
    if (bad)
      throw new IngestUnsupported(
        fr`l’expression régulière « ${re.length > 70 ? re.slice(0, 70) + '…' : re} » utilise une ${bad}, que le moteur d’expressions de VRL (Rust) n’accepte pas : à reprendre à la main`
      );
    if (c === '\\') {
      const n = re[i + 1];
      i++;
      if (n === undefined) {
        out += '\\\\';
        break;
      }
      if (n === 'Q') {
        const e = re.indexOf('\\E', i + 1);
        const lit = re.slice(i + 1, e < 0 ? re.length : e);
        out += lit.replace(/[.*+?^${}()|[\]\\\-]/g, '\\$&');
        i = e < 0 ? re.length : e + 1;
        continue;
      }
      const k = n.toLowerCase();
      if (JAVA_CLASSES[k]) {
        const set = JAVA_CLASSES[k];
        const neg = n !== k;
        out += depth ? (neg ? `[^${set}]` : set) : `[${neg ? '^' : ''}${set}]`;
        continue;
      }
      if ((n === 'p' || n === 'P') && re[i + 1] === '{') {
        const e = re.indexOf('}', i + 2);
        const nm = re.slice(i + 2, e).replace(/^Is/, '');
        if (JAVA_POSIX[nm]) {
          const neg = n === 'P';
          out += depth ? (neg ? `[^${JAVA_POSIX[nm]}]` : JAVA_POSIX[nm]) : `[${neg ? '^' : ''}${JAVA_POSIX[nm]}]`;
          i = e;
          continue;
        }
        out += '\\' + n + re.slice(i + 1, e + 1);
        i = e;
        continue;
      }
      out += '\\' + n;
      continue;
    }
    if (depth) {
      if (c === '[') depth++;
      else if (c === ']') depth--;
      else if (c === '&' && re[i + 1] === '&') {
        out += '&&';
        i++;
        continue;
      }
      out += c;
      continue;
    }
    if (c === '[') {
      depth = 1;
      out += c;
      if (re[i + 1] === '^') {
        out += '^';
        i++;
      }
      if (re[i + 1] === ']') {
        out += '\\]';
        i++;
      }
      continue;
    }
    out += c;
  }
  return out;
}
// Remplacement de Matcher.replaceAll (Java) → replace de VRL : $1 et ${nom} gardés, \x littéral, $ seul doublé
function javaReplacement(r) {
  let out = '';
  r = String(r);
  for (let i = 0; i < r.length; i++) {
    const c = r[i];
    if (c === '\\' && i + 1 < r.length) {
      const n = r[++i];
      out += n === '$' ? '$$' : n;
      continue;
    }
    if (c === '$') {
      const g = /^\$(\d+)|^\$\{([A-Za-z][A-Za-z0-9]*)\}/.exec(r.slice(i));
      if (g) {
        out += `\${${g[1] !== undefined ? g[1] : g[2]}}`;
        i += g[0].length - 1;
        continue;
      }
      out += '$$';
      continue;
    }
    out += c;
  }
  return out;
}

/*
 * Modèles Mustache des processeurs ({{champ}}, {{{champ}}}) → expression VRL de type chaîne. Comme dans
 * Elasticsearch, {{x}} échappe la valeur à la manière d’une chaîne JSON, {{{x}}} la recopie ; une valeur absente
 * donne une chaîne vide.
 */
function mustacheParts(t) {
  const parts = [];
  const re = /\{\{\{\s*([^}]+?)\s*\}\}\}|\{\{\s*([&]?)\s*([^}]+?)\s*\}\}/g;
  let last = 0;
  let m;
  t = String(t);
  while ((m = re.exec(t))) {
    if (m.index > last) parts.push({ lit: t.slice(last, m.index) });
    const raw = m[1] !== undefined || m[2] === '&';
    const name = (m[1] !== undefined ? m[1] : m[3]).trim();
    parts.push({ ref: name, raw, tag: m[0] });
    last = re.lastIndex;
  }
  if (last < t.length) parts.push({ lit: t.slice(last) });
  return parts;
}
const hasMustache = t => typeof t === 'string' && t.includes('{{');
// Nom de pipeline d’un paquet d’intégration : « {{ IngestPipeline "nom" }} », résolu à l’installation vers le fichier nom.yml voisin
const ingestPipelineRef = n => {
  const m = /^\s*\{\{\s*IngestPipeline\s+"([^"]+)"\s*\}\}\s*$/.exec(String(n));
  return m ? m[1] : null;
};

/*
 * Painless des conditions (if) et des scripts : analyse d’un sous-ensemble — instructions, affectations de champs,
 * if/else, boucles for (x : liste), return ; expressions, appels de méthodes courants, littéraux de listes et de
 * tables. Le reste (lambdas, try, while, classes) est refusé avec la raison.
 */
function ingPainless(src) {
  const toks = ptokens(String(src));
  let p = 0;
  const peek = k => toks[p + (k || 0)];
  const is = (v, k) => {
    const t = toks[p + (k || 0)];
    return !!t && t.t !== 'str' && t.t !== 'num' && t.v === v;
  };
  const next = () => toks[p++];
  const expect = v => {
    if (!is(v)) throw new Error(fr`« ${v} » attendu${peek() ? fr`, trouvé « ${peek().v} »` : ''}`);
    p++;
  };
  const BIN = {
    '<<': 8.5,
    '>>': 8.5,
    '>>>': 8.5,
    '||': 2,
    '&&': 3,
    '|': 4,
    '^': 5,
    '&': 6,
    '==': 7,
    '!=': 7,
    '===': 7,
    '!==': 7,
    '<': 8,
    '>': 8,
    '<=': 8,
    '>=': 8,
    '=~': 8,
    '==~': 8,
    instanceof: 8,
    '+': 9,
    '-': 9,
    '*': 10,
    '/': 10,
    '%': 10
  };
  const fns = new Map();
  function block() {
    const out = [];
    while (p < toks.length && !is('}')) out.push(stmt());
    return out;
  }
  const endStmt = () => {
    if (is(';')) p++;
  };
  const isType = k => {
    const t = peek(k);
    return t && t.t === 'id' && (P_TYPES.has(t.v) || /^[A-Z]\w*$/.test(t.v));
  };
  // Nombre de jetons d’un type à partir de k : Map.Entry, List<Map<String, Object>>, String[]
  const typeLen = k0 => {
    let k = k0 + 1;
    while (is('.', k) && peek(k + 1) && peek(k + 1).t === 'id') k += 2;
    if (is('<', k)) {
      let d = 0;
      do {
        if (is('<', k)) d++;
        else d -= P_ANG(peek(k));
        k++;
      } while (d > 0 && p + k < toks.length);
    }
    while (is('[', k) && is(']', k + 1)) k += 2;
    return k - k0;
  };
  function stmt() {
    if (is('{')) {
      next();
      const b = block();
      expect('}');
      return { k: 'block', body: b };
    }
    if (is(';')) {
      next();
      return { k: 'nop' };
    }
    const t = peek();
    if (t.t === 'id' && t.v === 'if') {
      next();
      expect('(');
      const c = expr(0);
      expect(')');
      const th = stmt();
      let el = null;
      if (peek() && peek().t === 'id' && peek().v === 'else') {
        next();
        el = stmt();
      }
      return { k: 'if', c, th, el };
    }
    if (t.t === 'id' && t.v === 'for') {
      next();
      expect('(');
      // Boucle à trois clauses : for (init; condition; pas)
      let semi = false;
      for (let k = 0, d = 0; p + k < toks.length; k++) {
        if (is('(', k)) d++;
        else if (is(')', k)) {
          if (d === 0) break;
          d--;
        } else if (is(';', k) && d === 0) {
          semi = true;
          break;
        }
      }
      if (semi) {
        let init = null;
        let name = null;
        if (isType(0) && peek(1) && peek(1).t === 'id' && is('=', 2)) {
          next();
          name = next().v;
          next();
          init = { decl: true, v: expr(0) };
        } else if (peek() && peek().t === 'id' && is('=', 1)) {
          name = next().v;
          next();
          init = { decl: false, v: expr(0) };
        } else if (!is(';')) throw new Error(fr`boucle for : initialisation non prise en charge`);
        if (is(',')) throw new Error(fr`boucle for à plusieurs compteurs non prise en charge`);
        expect(';');
        const c = is(';') ? null : expr(0);
        expect(';');
        // Pas : i++, ++i, i--, --i, i += k, i -= k
        let upd = null;
        let step = null;
        if (!is(')')) {
          const u1 = next();
          const u2 = peek();
          if (u1.t === 'op' && (u1.v === '++' || u1.v === '--') && u2 && u2.t === 'id') {
            next();
            upd = u2.v;
            step = u1.v === '++' ? 1 : -1;
          } else if (u1.t === 'id' && u2 && (u2.v === '++' || u2.v === '--')) {
            next();
            upd = u1.v;
            step = u2.v === '++' ? 1 : -1;
          } else if (
            u1.t === 'id' &&
            u2 &&
            (u2.v === '+=' || u2.v === '-=') &&
            peek(1) &&
            peek(1).t === 'num' &&
            peek(1).int
          ) {
            next();
            const k = Number(next().v);
            upd = u1.v;
            step = u2.v === '+=' ? k : -k;
          } else
            throw new Error(fr`boucle for : seul un pas « i++ », « i-- », « i += k » ou « i -= k » est pris en charge`);
        }
        expect(')');
        const body = stmt();
        if (upd && !name) name = upd;
        if (upd && upd !== name) throw new Error(fr`boucle for : le pas ne porte pas sur le compteur`);
        // for (int i = A; i < liste.size() [- K]; i++) : les éléments de la liste (ou les caractères du texte)
        let bound = c && c.k === 'bin' && c.op === '<' && c.l.k === 'id' && c.l.v === name ? c.r : null;
        let trim = 0;
        if (bound && bound.k === 'bin' && bound.op === '-' && bound.r.k === 'num' && bound.r.int) {
          trim = Number(bound.r.v);
          bound = bound.l;
        }
        const list =
          bound &&
          (bound.k === 'mcall' && (bound.name === 'size' || bound.name === 'length') && !bound.args.length
            ? bound.obj
            : bound.k === 'member' && bound.name === 'length'
              ? bound.obj
              : null);
        if (init && init.decl && list && step === 1 && init.v.k === 'num' && init.v.int)
          return { k: 'forIdx', name, list, from: Number(init.v.v), trim, body };
        return { k: 'forCount', name, init, cond: c, step, body };
      }
      // for (def x : liste) ou for (x in liste)
      let name;
      const tl = isType(0) ? typeLen(0) : 0;
      if (tl && peek(tl) && peek(tl).t === 'id') {
        p += tl;
        name = next().v;
      } else name = next().v;
      if (is(':')) next();
      else if (peek() && peek().t === 'id' && peek().v === 'in') next();
      else throw new Error(fr`boucle for à compteur non prise en charge (seule « for (x : liste) » l’est)`);
      const list = expr(0);
      expect(')');
      return { k: 'for', name, list, body: stmt() };
    }
    if (t.t === 'id' && t.v === 'return') {
      next();
      if (!peek() || is(';') || is('}')) {
        endStmt();
        return { k: 'ret' };
      }
      const v = expr(0);
      endStmt();
      return { k: 'ret', v };
    }
    if (t.t === 'id' && t.v === 'try') {
      next();
      expect('{');
      const body = block();
      expect('}');
      let fin = [];
      while (peek() && peek().t === 'id' && peek().v === 'catch') {
        next();
        expect('(');
        while (!is(')')) next();
        expect(')');
        expect('{');
        block();
        expect('}');
      }
      if (peek() && peek().t === 'id' && peek().v === 'finally') {
        next();
        expect('{');
        fin = block();
        expect('}');
      }
      return { k: 'try', body, fin };
    }
    if (t.t === 'id' && (t.v === 'break' || t.v === 'continue')) {
      next();
      endStmt();
      return { k: t.v };
    }
    if (t.t === 'id' && t.v === 'while') {
      next();
      expect('(');
      const c = expr(0);
      expect(')');
      return { k: 'forCount', name: null, init: null, cond: c, step: null, body: stmt() };
    }
    if (t.t === 'id' && t.v === 'throw') {
      next();
      const v = expr(0);
      endStmt();
      return { k: 'throw', v };
    }
    if (t.t === 'id' && ['while', 'do', 'switch'].includes(t.v))
      throw new Error(fr`instruction « ${t.v} » non prise en charge`);
    // Fonction déclarée dans le script : « type nom(…) { … } »
    if (
      (isType(0) || (peek() && peek().t === 'id' && peek().v === 'void')) &&
      peek(1) &&
      peek(1).t === 'id' &&
      is('(', 2)
    ) {
      let k = 3;
      let d = 1;
      while (p + k < toks.length && d > 0) {
        if (is('(', k)) d++;
        else if (is(')', k)) d--;
        k++;
      }
      if (is('{', k)) {
        next();
        const name = next().v;
        expect('(');
        const params = [];
        let cur = null;
        let ang = 0;
        while (!is(')') || ang > 0) {
          if (p >= toks.length) throw new Error(fr`fonction « ${name} » : parenthèse fermante absente`);
          if (is('<')) ang++;
          else if (P_ANG(peek())) ang -= P_ANG(peek());
          else if (is(',') && ang === 0) {
            if (cur) params.push(cur);
            cur = null;
            next();
            continue;
          }
          const t = next();
          if (t.t === 'id') cur = t.v;
        }
        if (cur) params.push(cur);
        expect(')');
        expect('{');
        const body = block();
        expect('}');
        if (fns.has(name)) throw new Error(fr`fonction « ${name} » déclarée deux fois (surcharge non prise en charge)`);
        fns.set(name, { params, body });
        return { k: 'nop' };
      }
    }
    // Déclaration : type (générique compris) puis nom
    if (isType(0)) {
      const k = typeLen(0);
      const nt = peek(k);
      if (nt && nt.t === 'id' && (is('=', k + 1) || is(';', k + 1))) {
        p += k;
        const name = next().v;
        let v = null;
        if (is('=')) {
          next();
          v = expr(0);
        }
        endStmt();
        return { k: 'let', name, v };
      }
    }
    const e = expr(0);
    if (e.k === 'incdec') {
      endStmt();
      return { k: 'set', target: e.e, v: { k: 'bin', op: e.op[0], l: e.e, r: { k: 'num', v: '1', int: true } } };
    }
    if (is('=') || is('+=') || is('-=') || is('*=') || is('/=')) {
      const op = next().v;
      const r = expr(0);
      endStmt();
      if (!['id', 'member', 'index'].includes(e.k))
        throw new Error(fr`affectation à une expression qui n’est pas un champ ou une variable`);
      return { k: 'set', target: e, v: op === '=' ? r : { k: 'bin', op: op[0], l: e, r } };
    }
    endStmt();
    return { k: 'expr', e };
  }
  function expr(min) {
    let l = unary();
    for (;;) {
      const t = peek();
      if (!t || t.t === 'str' || t.t === 'num' || t.t === 're') break;
      if (t.v === '?' && min <= 1) {
        next();
        const a = expr(0);
        expect(':');
        const b = expr(1);
        l = { k: 'tern', c: l, a, b };
        continue;
      }
      if (t.v === '?:' && min <= 1) {
        next();
        const b = expr(1);
        l = { k: 'elvis', a: l, b };
        continue;
      }
      const pr = BIN[t.v];
      if (!pr || pr <= min) break;
      next();
      if (t.v === 'instanceof') {
        const ty = next();
        l = { k: 'inst', e: l, type: ty.v };
        continue;
      }
      const r = expr(pr);
      l = { k: 'bin', op: t.v, l, r };
    }
    return l;
  }
  function unary() {
    const t = peek();
    if (t && t.t === 'op' && ['!', '-', '+'].includes(t.v)) {
      next();
      return { k: 'un', op: t.v, e: unary() };
    }
    if (t && t.t === 'op' && t.v === '(' && peek(1) && peek(1).t === 'id' && P_TYPES.has(peek(1).v) && is(')', 2)) {
      const type = peek(1).v;
      p += 3;
      return { k: 'cast', type, e: unary() };
    }
    // (Number) x, (List<String>) x, (String[]) x : un nom de classe Java entre parenthèses, suivi d’une valeur
    if (t && t.t === 'op' && t.v === '(' && peek(1) && peek(1).t === 'id' && /^[A-Z][\w.]*$/.test(peek(1).v)) {
      let k = 2;
      if (is('<', k)) {
        let d = 0;
        do {
          if (is('<', k)) d++;
          else d -= P_ANG(peek(k));
          k++;
        } while (d > 0 && p + k < toks.length);
      }
      while (is('[', k) && is(']', k + 1)) k += 2;
      const after = peek(k + 1);
      if (
        is(')', k) &&
        after &&
        (after.t === 'id' ||
          after.t === 'num' ||
          after.t === 'str' ||
          (after.t === 'op' && ['(', '!'].includes(after.v)))
      ) {
        const type = peek(1).v;
        p += k + 1;
        return { k: 'cast', type, e: unary() };
      }
    }
    return postfix(primary());
  }
  // Lambda « x -> … » ou « (k, v) -> … », corps expression ou bloc ; employée par forEach et removeIf
  function lambdaAhead() {
    if (peek() && peek().t === 'id' && is('->', 1)) return true;
    if (!is('(')) return false;
    let k = 1;
    while (peek(k) && peek(k).t === 'id' && (is(',', k + 1) || is(')', k + 1))) {
      if (is(')', k + 1)) return is('->', k + 2);
      k += 2;
    }
    return false;
  }
  function lambda() {
    const params = [];
    if (peek().t === 'id') params.push(next().v);
    else {
      next();
      while (!is(')')) {
        params.push(next().v);
        if (is(',')) next();
      }
      next();
    }
    expect('->');
    let body;
    if (is('{')) {
      next();
      body = block();
      expect('}');
    } else body = [stmt()];
    return { k: 'lambda', params, body };
  }
  function args() {
    const a = [];
    while (!is(')')) {
      a.push(lambdaAhead() ? lambda() : expr(0));
      if (is(',')) next();
      else break;
    }
    expect(')');
    return a;
  }
  function primary() {
    const t = next();
    if (!t) throw new Error(fr`expression incomplète`);
    if (t.t === 'num') return { k: 'num', v: t.v, int: t.int };
    if (t.t === 'str') return { k: 'str', v: t.v };
    if (t.t === 're') return { k: 're', v: t.v };
    if (t.t === 'op' && t.v === '(') {
      const e = expr(0);
      expect(')');
      return e;
    }
    if (t.t === 'op' && t.v === '[') {
      if (is(':')) {
        next();
        expect(']');
        return { k: 'map', items: [] };
      }
      const items = [];
      let pairs = null;
      while (!is(']')) {
        const a = expr(0);
        if (is(':')) {
          next();
          const b = expr(0);
          (pairs = pairs || []).push([a, b]);
        } else items.push(a);
        if (is(',')) next();
        else break;
      }
      expect(']');
      if (pairs && items.length) throw new Error(fr`littéral mêlant liste et table`);
      return pairs ? { k: 'map', items: pairs } : { k: 'list', items };
    }
    if (t.t === 'id') {
      if (t.v === 'true' || t.v === 'false') return { k: 'bool', v: t.v === 'true' };
      if (t.v === 'null') return { k: 'null' };
      if (t.v === 'new') {
        const ty = next();
        if (!ty || ty.t !== 'id') throw new Error(fr`type attendu après new`);
        if (is('<')) {
          let d = 0;
          do {
            if (is('<')) d++;
            else d -= P_ANG(peek());
            next();
          } while (d > 0 && p < toks.length);
        }
        // Tableau : new T[n] (n cases nulles) ou new T[] { a, b }
        if (is('[')) {
          next();
          if (is(']')) {
            next();
            expect('{');
            const items = [];
            while (!is('}')) {
              items.push(expr(0));
              if (is(',')) next();
              else break;
            }
            expect('}');
            return { k: 'list', items };
          }
          const size = expr(0);
          expect(']');
          return { k: 'newarr', size };
        }
        expect('(');
        const a = args();
        if (/^(ArrayList|LinkedList|List)$/.test(ty.v)) return { k: 'list', items: [], from: a[0] || null };
        if (/^(HashSet|LinkedHashSet|Set)$/.test(ty.v)) return { k: 'list', items: [], from: a[0] || null, set: true };
        if (/(Exception|Error)$/.test(ty.v)) return { k: 'exc', type: ty.v, args: a };
        if (ty.v === 'StringBuilder' && a.length <= 1) return { k: 'sbnew', arg: a[0] || null };
        if (/^(HashMap|LinkedHashMap|TreeMap|Map)$/.test(ty.v)) return { k: 'map', items: [], from: a[0] || null };
        if (ty.v === 'CIDR' && a.length === 1) return { k: 'cidr', arg: a[0] };
        if (ty.v === 'StringTokenizer' && (a.length === 1 || a.length === 2))
          return { k: 'tok', str: a[0], delims: a[1] || null };
        throw new Error(fr`« new ${ty.v} » non pris en charge`);
      }
      if (is('(')) {
        next();
        return { k: 'call', name: t.v, args: args() };
      }
      return { k: 'id', v: t.v };
    }
    throw new Error(fr`symbole inattendu « ${t.v} »`);
  }
  function postfix(e) {
    for (;;) {
      if (is('.') || is('?.')) {
        const safe = next().v === '?.';
        const nm = next();
        if (!nm || nm.t !== 'id') throw new Error(fr`nom de membre attendu`);
        if (is('(')) {
          next();
          e = { k: 'mcall', obj: e, name: nm.v, args: args(), safe };
        } else e = { k: 'member', obj: e, name: nm.v, safe };
        continue;
      }
      if (is('[')) {
        next();
        const idx = expr(0);
        expect(']');
        e = { k: 'index', obj: e, idx };
        continue;
      }
      if (is('++') || is('--')) {
        e = { k: 'incdec', e, op: next().v };
        continue;
      }
      if (is('->') || is('::')) throw new Error(fr`lambda non prise en charge`);
      break;
    }
    return e;
  }
  const prog = block();
  if (p < toks.length) throw new Error(fr`symbole inattendu « ${toks[p].v} »`);
  prog.fns = fns;
  return prog;
}

/*
 * Séparateur de split ou de kv qui emploie une anticipation ou une rétrospection, que le moteur de VRL n’a pas.
 * Deux formes sont rendues exactement :
 *  - (?<!\\)c : c non précédé d’une barre oblique inverse. Les « \c » sont d’abord masqués, puis rétablis dans chaque morceau.
 *  - X(?=Y) : X suivi de Y. On remplace X(Y) par une marque suivie de Y, puis on découpe sur la marque ; exact quand aucun
 *    X ne peut commencer dans le texte reconnu par Y (le premier caractère de X n’est accepté par aucun élément de Y).
 * Les marques sont des caractères de contrôle (\x1D, \x1E) : un texte qui en contient serait mal découpé.
 */
const SEP_WS = [' ', '\t', '\n', '\r', '\x0B', '\f'];
function sepAtoms(re) {
  const atoms = [];
  let i = 0;
  while (i < re.length) {
    const c = re[i];
    if (c === '[') {
      let j = i + 1;
      if (re[j] === '^') j++;
      if (re[j] === ']') j++;
      while (j < re.length && re[j] !== ']') j += re[j] === '\\' ? 2 : 1;
      if (j >= re.length) return null;
      atoms.push({ cls: re.slice(i + 1, j) });
      i = j + 1;
    } else if (c === '\\') {
      atoms.push({ esc: re[i + 1] });
      i += 2;
    } else if ('(|)'.includes(c)) return null;
    else if ('+*?'.includes(c)) i++;
    else if (c === '{') {
      const j = re.indexOf('}', i);
      if (j < 0) return null;
      i = j + 1;
    } else {
      atoms.push({ lit: c });
      i++;
    }
  }
  return atoms;
}
function sepEscMatches(e, ch) {
  if (e === 's') return SEP_WS.includes(ch);
  if (e === 'S') return !SEP_WS.includes(ch);
  if (e === 'w') return /[0-9A-Za-z_]/.test(ch);
  if (e === 'W') return !/[0-9A-Za-z_]/.test(ch);
  if (e === 'd') return /[0-9]/.test(ch);
  if (e === 'D') return !/[0-9]/.test(ch);
  return e === ch;
}
function sepClassMatches(cls, ch) {
  let neg = false;
  let i = 0;
  if (cls[0] === '^') {
    neg = true;
    i = 1;
  }
  let hit = false;
  while (i < cls.length) {
    let a;
    if (cls[i] === '\\') {
      const e = cls[i + 1];
      i += 2;
      if (/[sSwWdD]/.test(e)) {
        if (sepEscMatches(e, ch)) hit = true;
        continue;
      }
      a = e;
    } else a = cls[i++];
    if (cls[i] === '-' && i + 1 < cls.length && cls[i + 1] !== ']') {
      let b = cls[i + 1];
      i += 2;
      if (b === '\\') {
        b = cls[i++];
      }
      if (ch >= a && ch <= b) hit = true;
      continue;
    }
    if (a === ch) hit = true;
  }
  return neg ? !hit : hit;
}
function sepAtomMatches(a, ch) {
  return a.lit !== undefined
    ? a.lit === ch
    : a.esc !== undefined
      ? sepEscMatches(a.esc, ch)
      : sepClassMatches(a.cls, ch);
}
function javaSepPlan(pat) {
  let p = String(pat);
  const plan = { steps: [], restore: null, re: null };
  const NEG_BS = '(?<!\\\\)';
  if (p.startsWith(NEG_BS)) {
    const c = p[NEG_BS.length];
    if (!c || /[\\.*+?^$()[\]{}|]/.test(c)) return null;
    plan.steps.push({ re: '\\\\' + c, rep: '\x1D' });
    plan.restore = { from: '\x1D', to: '\\' + c };
    p = p.slice(NEG_BS.length);
  }
  const la = /^(.*?)\(\?=(.*)\)$/s.exec(p);
  if (la) {
    const X = la[1];
    const Y = la[2];
    const xa = sepAtoms(X);
    const ya = sepAtoms(Y);
    if (!xa || !ya || !xa.length || !ya.length) return null;
    const firsts = xa[0].lit !== undefined ? [xa[0].lit] : xa[0].esc === 's' ? SEP_WS : null;
    if (!firsts || firsts.some(ch => ya.some(a => sepAtomMatches(a, ch)))) return null;
    plan.steps.push({ re: `${javaRe(X)}(?P<la_>${javaRe(Y)})`, rep: '\x1E${la_}' });
    plan.re = '\\x1E';
  } else plan.re = javaRe(p);
  return plan;
}

/* ---------- Génération du programme VRL ---------- */
// Métadonnées du document (ctx._index…) : rangées dans les métadonnées de l’événement Vector
const INGEST_META = [
  '_index',
  '_id',
  '_routing',
  '_version',
  '_version_type',
  '_if_seq_no',
  '_if_primary_term',
  '_op_type',
  '_dynamic_templates'
];
// Métadonnées d’ingestion lisibles dans les modèles et les scripts : variables du programme
const INGEST_VARS = {
  timestamp: 'ingest_timestamp',
  on_failure_message: 'ingest_on_failure_message',
  on_failure_processor_type: 'ingest_on_failure_processor_type',
  on_failure_processor_tag: 'ingest_on_failure_processor_tag',
  on_failure_pipeline: 'ingest_on_failure_pipeline',
  pipeline: 'ingest_pipeline',
  _grok_match_index: 'ingest_grok_match_index'
};
// Marque d’un échec d’accès dont le message reste à établir (voir pathFailure) : un caractère nul ne vient d’aucun message
const PATH_FAIL = '"\\u{0}chemin"';
// Élément de chemin qu’Elasticsearch lit comme un index quand le parent est une liste (Integer.parseInt)
const isIndexSeg = s => /^[+-]?\d+$/.test(s);
// Texte d’une valeur, comme Object.toString de Java pour les cas courants, sans opération faillible (E651)
const jstrOf = x =>
  `if is_string(${x}) { string!(${x}) } else if is_timestamp(${x}) { format_timestamp!(timestamp!(${x}), format: "%Y-%m-%dT%H:%M:%S%.3fZ") } else { encode_json(${x}) }`;
/*
 * Coût de compilation de VRL : le compilateur recalcule le typage d’un bloc à chaque niveau d’imbrication qui le
 * contient, et chaque calcul copie la connaissance accumulée sur l’événement. Une chaîne « else if » de n branches
 * coûte donc n fois plus qu’une suite de n « if » au même niveau : les diagnostics sont écrits à plat, et ceux des
 * chemins sont établis une fois, à la fin du processeur, au lieu de l’être au plus profond de chaque accès.
 */
class IngestGen {
  constructor(t, pipeline) {
    this.t = t;
    this.pipeline = pipeline;
    this.lines = [];
    this.ind = 0;
    this.value = null;
    this.key = null; // _ingest._value et _ingest._key dans un foreach
    this.diags = []; // processeurs en cours : diagnostic de chemin différé (w_d)
    this.marks = []; // lignes où un transform peut finir et le suivant commencer
  }
  // Classe Java de x dans la variable v, en instructions à plat (scalar : x n’est ni une table ni une liste)
  jtype(v, x, scalar) {
    this.emit(`${v} = "null"`);
    this.emit(`if is_string(${x}) { ${v} = "java.lang.String" }`);
    this.emit(`if is_boolean(${x}) { ${v} = "java.lang.Boolean" }`);
    this.emit(`if is_float(${x}) { ${v} = "java.lang.Double" }`);
    this.emit(
      `if is_integer(${x}) { ${v} = if int!(${x}) > 2147483647 || int!(${x}) < -2147483648 { "java.lang.Long" } else { "java.lang.Integer" } }`
    );
    this.emit(`if is_timestamp(${x}) { ${v} = "java.time.ZonedDateTime" }`);
    if (!scalar) {
      this.emit(`if is_array(${x}) { ${v} = "java.util.ArrayList" }`);
      this.emit(`if is_object(${x}) { ${v} = "java.util.HashMap" }`);
    }
  }
  emit(l) {
    this.lines.push('  '.repeat(this.ind) + l);
  }
  open(l) {
    this.emit(l + ' {');
    this.ind++;
  }
  // Retire le bloc ouvert à la ligne k (sa première et sa dernière ligne) et désindente son contenu
  unwrap(k) {
    const last = this.lines.length - 1;
    if (!/^\s*if !brk_\d+ \{$/.test(this.lines[k] || '') || this.lines[last].trim() !== '}') return;
    const body = this.lines
      .slice(k + 1, last)
      .filter(l => l.trim() !== 'null' || last - k > 2)
      .map(l => l.replace(/^ {2}/, ''));
    this.lines.splice(k, last - k + 1, ...(body.length ? body : []));
  }
  // Imbrication maximale des lignes émises depuis start, par rapport au niveau ind
  nestSince(start, ind) {
    let m = 0;
    for (let i = start; i < this.lines.length; i++) {
      const n = (this.lines[i].length - this.lines[i].trimStart().length) / 2;
      if (n > m) m = n;
    }
    return m - ind;
  }
  // Un bloc vide est refusé par VRL : null y tient lieu d’instruction
  close(l) {
    let k = this.lines.length - 1;
    while (k >= 0 && /^\s*(#|$)/.test(this.lines[k])) k--;
    if (k >= 0 && this.lines[k].trim().endsWith('{')) this.emit('null');
    this.ind--;
    this.emit(l || '}');
  }
  comment(c) {
    String(c)
      .split(/\r?\n/)
      .forEach(l => this.emit('# ' + oneLine(l)));
  }
  tmp(base) {
    return `${base}_${++this.t.k}`;
  }
  note(level, title, detail, code) {
    this.t.notes.add(level, title, detail, code);
  }
  approx(title, detail) {
    this.t.stats.approx++;
    this.note('warn', title, detail);
  }
  // code : la source d'un script, recopiée en commentaire sous l'avertissement (passerelle assist la retrouve à cet endroit)
  ko(where, why, code) {
    this.t.stats.ko++;
    this.t.todo = true;
    this.note('err', fr`${where} non traduit`, why, code);
    const flat = french(String(why)).replace(/[\r\n]+/g, ' ');
    // Tri : un script ou un processeur sans équivalent, le modèle peut proposer ; une option absente ou refusée par
    // Elasticsearch, c’est l’entrée qui est fausse (none) ; un pipeline appelé absent des fichiers, une explication
    const painless = !!code || /painless|script/i.test(`${where} ${why}`);
    const assist = painless
      ? 'model'
      : /absente|obligatoire|refuse|inconnu|attendu|sans ouverture|non fermée|une seule clé/i.test(flat)
        ? 'none'
        : /pipeline «/.test(flat)
          ? 'explain'
          : 'model';
    const h = this.t.holes
      ? this.t.holes.add({
          kind: painless ? 'painless' : french(String(where)).replace(/^.*\]\s*/, '') || String(where),
          slot: 'vrl.block',
          assist,
          source: code || where,
          reason: flat,
          title: `${where}${this.t.pipeline ? ` (${this.t.pipeline})` : ''}`,
          marker: id => fr`# À REPRENDRE : ${flat} · ${AIH_ANCHOR} ${id}`
        })
      : null;
    this.comment(h ? h.marker.slice(2) : fr`À REPRENDRE : ${why}`);
    if (code)
      String(code)
        .split('\n')
        .forEach(l => this.comment('  ' + l));
  }

  /* Référence de champ (« a.b.c », « _ingest._value », « _index », « {{nom}} ») */
  ref(name) {
    let n = String(name === undefined || name === null ? '' : name);
    if (hasMustache(n)) return { kind: 'dyn', expr: this.tpl(n), path: n };
    const full = n;
    if (n.startsWith('_source.')) n = n.slice(8);
    if (n === '') return { kind: 'bad', why: fr`nom de champ vide` };
    // String.split de Java : les éléments vides de fin disparaissent, un élément vide ailleurs rend le chemin invalide
    const split = x => {
      const a = x.split('.');
      while (a.length && a[a.length - 1] === '') a.pop();
      return a;
    };
    const invalid = {
      kind: 'bad',
      why: fr`chemin « ${full} » invalide : Elasticsearch échoue (path [${full}] is not valid)`
    };
    if (n.startsWith('_ingest.')) {
      const k = n.slice(8);
      if (k === '_value' || k.startsWith('_value.')) {
        if (!this.value) return { kind: 'bad', why: fr`_ingest._value hors d’un foreach` };
        const rest = k === '_value' ? [] : split(k.slice(7));
        if (rest.some(x => x === '')) return invalid;
        return rest.length
          ? { kind: 'sub', base: this.value, segs: rest, path: full, num: rest.some(isIndexSeg) }
          : { kind: 'var', vrl: this.value, path: full };
      }
      if (k === '_key')
        return this.key
          ? { kind: 'var', vrl: this.key, path: full, key: true }
          : { kind: 'bad', why: fr`_ingest._key hors d’un foreach sur une table` };
      if (INGEST_VARS[k]) {
        if (k === 'timestamp') this.t.uses.timestamp = true;
        return { kind: 'var', vrl: INGEST_VARS[k], path: full, readonly: true };
      }
      return { kind: 'bad', why: fr`métadonnée d’ingestion « ${full} » inconnue` };
    }
    if (INGEST_META.includes(n)) {
      this.t.uses.meta = true;
      return { kind: 'meta', vrl: `%${n}`, path: full };
    }
    const segs = split(n);
    if (!segs.length || segs.some(x => x === '')) return invalid;
    return { kind: 'field', segs, path: full, num: segs.some(isIndexSeg) };
  }
  // Chemin VRL : un nombre JavaScript est un index de liste (Painless : l[0]), une chaîne toujours une clé
  vpath(segs, base) {
    let out = base || '';
    segs.forEach(s => {
      out += typeof s === 'number' ? `[${s}]` : '.' + segName(s);
    });
    return out || '.';
  }
  arr(segs) {
    return `[${segs.map(s => (typeof s === 'number' ? String(s) : vq(s))).join(', ')}]`;
  }
  /*
   * Parcours d’un chemin comme le fait IngestDocument : une table est lue par clé, une liste par index (« a.0.b »),
   * avec les messages d’erreur d’Elasticsearch. Le chemin d’accès VRL (clés et index) est reconstruit au passage.
   *   read   : resolve() de getFieldValue et hasField ; rend la valeur, ou l’erreur
   *   remove : resolve() jusqu’au parent, puis les règles de removeField pour la feuille
   *   set    : setFieldValue ; les tables manquantes seront créées, un index doit exister
   * Rend les noms des variables : err (message ou null), val (lecture), rp (chemin VRL).
   */
  walk(mode, r) {
    const id = ++this.t.k;
    const W = { err: `w_err_${id}`, val: `w_val_${id}`, rp: `w_rp_${id}` };
    const P = r.kind === 'dyn' ? 'w_path' : vq(r.path);
    if (r.kind === 'dyn') {
      this.emit(`w_path = ${r.expr}`);
      this.emit('w_sp = split(w_path, ".")');
    } else this.emit(`w_sp = [${r.segs.map(vq).join(', ')}]`);
    this.emit(`w_cur = ${r.kind === 'sub' ? `get!(${r.base}, [])` : 'get!(., [])'}`); // type inconnu, voir pathFailure
    this.emit(`${W.err} = null`);
    this.emit(`${W.rp} = []`);
    if (mode === 'set') this.emit('w_libre = false');
    const S = '" + seg + "';
    const leaf = 'i == length(w_sp) - 1';
    this.open('for_each(w_sp) -> |i, seg|');
    this.open(`if ${W.err} == null`);
    if (mode === 'set') {
      this.emit(`if w_libre { ${W.rp} = push(${W.rp}, seg) } else if is_object(w_cur) {`);
      this.ind++;
    } else this.open('if is_object(w_cur)');
    if (mode === 'set') {
      this.emit(`${W.rp} = push(${W.rp}, seg)`);
      this.emit(
        `if !(${leaf}) { if includes(keys(object!(w_cur)), seg) { w_cur = get!(w_cur, [seg]) } else { w_libre = true } }`
      );
    } else {
      this.emit(
        `if includes(keys(object!(w_cur)), seg) { w_cur = get!(w_cur, [seg]); ${W.rp} = push(${W.rp}, seg) } else { ${W.err} = "field [${S}] not present as part of path [" + ${P} + "]" }`
      );
    }
    this.close('} else if is_array(w_cur) {');
    this.ind++;
    // Integer.parseInt : un signe est accepté, la valeur doit tenir sur 32 bits
    this.emit("w_ix = if match(seg, r'^[+-]?[0-9]+$') { to_int(seg) ?? null } else { null }");
    this.emit('if w_ix != null && (int!(w_ix) > 2147483647 || int!(w_ix) < -2147483648) { w_ix = null }');
    this.open('if w_ix == null');
    this.emit(`${W.err} = "[${S}] is not an integer, cannot be used as an index as part of path [" + ${P} + "]"`);
    this.close('} else if int!(w_ix) < 0 || int!(w_ix) >= length(array!(w_cur)) {');
    this.ind++;
    this.emit(
      `${W.err} = "[" + to_string(int!(w_ix)) + "] is out of bounds for array with length [" + to_string(length(array!(w_cur))) + "] as part of path [" + ${P} + "]"`
    );
    this.close('} else {');
    this.ind++;
    this.emit(`${W.rp} = push(${W.rp}, int!(w_ix))`);
    this.emit('w_cur = get!(w_cur, [int!(w_ix)])');
    this.close();
    this.close('} else {');
    this.ind++;
    this.diagnose(W.err, 'w_cur', 'seg', mode === 'read' ? false : leaf, mode, P, false);
    this.close();
    this.close();
    this.close();
    if (mode === 'read') this.emit(`${W.val} = if ${W.err} == null { w_cur } else { null }`);
    return W;
  }
  /*
   * Message d’Elasticsearch pour un parent de chemin (cur) qui n’est pas une table : liste (index attendu), valeur
   * nulle ou scalaire (classe Java). seg : élément refusé ; leaf : ce parent est celui de la feuille (set et remove,
   * condition VRL ou booléen connu) ; mode : "set", "remove" ou "read" (texte connu, ou expression VRL si dynamic).
   */
  diagnose(target, cur, seg, leaf, mode, P, dynamic) {
    this.jtype('w_of', cur, true);
    this.emit('if w_of != "null" { w_of = "object of type [" + w_of + "]" }');
    const S = `" + ${seg} + "`;
    const isMode = m => (dynamic ? `${mode} == "${m}"` : mode === m ? 'true' : 'false');
    const when = (m, extra) => {
      if (!dynamic && mode !== m) return null;
      const c = [leaf === true ? null : leaf, dynamic ? isMode(m) : null, extra].filter(Boolean);
      if (leaf === false) return null;
      return c.length ? c.join(' && ') : 'true';
    };
    this.emit(`${target} = "cannot resolve [${S}] from " + w_of`);
    const set1 = when('set');
    const set0 = when('set', 'w_of == "null"');
    const rm = when('remove');
    if (set1)
      this.emit(
        set1 === 'true'
          ? `${target} = "cannot set [${S}] with parent " + w_of`
          : `if ${set1} { ${target} = "cannot set [${S}] with parent " + w_of }`
      );
    if (set0) this.emit(`if ${set0} { ${target} = "cannot set [${S}] with null parent" }`);
    if (rm)
      this.emit(
        rm === 'true'
          ? `${target} = "cannot remove [${S}] from " + w_of`
          : `if ${rm} { ${target} = "cannot remove [${S}] from " + w_of }`
      );
    this.emit(`if is_array(${cur}) { ${target} = "[${S}] is not an integer, cannot be used as an index" }`);
    this.emit(`${target} = ${target} + " as part of path [" + ${P} + "]"`);
  }
  /*
   * Échec d’accès à un chemin fait de clés seulement (le cas courant). Le message d’Elasticsearch dépend du premier
   * parent qui n’est pas une table et de sa classe Java : l’établir ici coûterait une vingtaine d’instructions au plus
   * profond de chaque accès, que VRL type et retype à chaque niveau d’imbrication. L’accès ne note donc que le chemin
   * (w_d) et marque l’échec (PATH_FAIL) ; le message est établi là où il devient lisible : avant les on_failure d’un
   * processeur ou d’un pipeline, et en fin de programme (materialize). D’ici là le document ne change pas, puisqu’un
   * échec arrête le pipeline. Sous ignore_failure, le message n’est jamais lu.
   */
  pathFailure(mode, r) {
    const ctx = this.diags[this.diags.length - 1];
    if (ctx && ctx.quiet) {
      this.emit(`fail = ${vq(`cannot access [${r.path}]`)}`);
      return;
    }
    if (r.kind === 'sub') {
      this.pathFailureNow(mode, r);
      return;
    }
    this.t.sites = (this.t.sites || 0) + 1;
    this.emit(`fail = ${PATH_FAIL}`);
    this.emit(`w_d = { "m": ${vq(mode)}, "p": ${vq(r.path)}, "s": ${this.arr(r.segs)} }`);
  }
  // Variante immédiate, pour un chemin sous _ingest._value (dans un foreach, la valeur n’est pas dans le document)
  pathFailureNow(mode, r) {
    const segs = r.segs,
      n = segs.length,
      base = r.base;
    this.emit(
      `fail = ${vq(mode === 'set' ? `cannot set [${r.path}]` : `field [${segs[n - 1]}] not present as part of path [${r.path}]`)}`
    );
    this.emit('w_s = false');
    this.emit('w_cur = null');
    this.emit('w_k = 0');
    for (let j = 1; j < n; j++) {
      const P = this.vpath(segs.slice(0, j), base);
      const d = `w_s = true; w_k = ${j}; w_cur = get(${base}, ${this.arr(segs.slice(0, j))}) ?? null`;
      if (mode === 'set') this.emit(`if !w_s && exists(${P}) && !is_object(${P}) { ${d} }`);
      else {
        this.emit(
          `if !w_s && !exists(${P}) { w_s = true; fail = ${vq(`field [${segs[j - 1]}] not present as part of path [${r.path}]`)} }`
        );
        this.emit(`if !w_s && !is_object(${P}) { ${d} }`);
      }
    }
    this.open('if w_k > 0');
    this.emit(`w_seg = string!(get!([${segs.slice(1).map(vq).join(', ')}], [w_k - 1]))`);
    this.diagnose('fail', 'w_cur', 'w_seg', `w_k == ${n - 1}`, mode, vq(r.path), false);
    this.close();
  }
  /*
   * Message d’un échec d’accès noté par pathFailure, rendu dans chacune des variables qui portent encore la marque.
   * Le chemin est parcouru comme le fait IngestDocument (resolve, puis la feuille selon set, remove ou lecture).
   */
  materialize(vars) {
    if (!this.t.sites) return;
    this.open(`if w_d != null && (${vars.map(v => `${v} == ${PATH_FAIL}`).join(' || ')})`);
    this.emit('w_m = string!(w_d.m)');
    this.emit('w_p = string!(w_d.p)');
    this.emit('w_sp = array!(w_d.s)');
    this.emit('w_cur = get!(., [])');
    this.emit('w_msg = null');
    this.emit('w_libre = false');
    this.open('for_each(w_sp) -> |i, seg|');
    this.open('if w_msg == null && !w_libre');
    this.emit('w_seg = string!(seg)');
    this.emit('w_leaf = i == length(w_sp) - 1');
    this.open('if is_object(w_cur)');
    this.emit('w_has = includes(keys(object!(w_cur)), w_seg)');
    this.emit('if !w_has && w_m == "set" { w_libre = true }');
    this.emit(
      'if !w_has && w_m != "set" { w_msg = "field [" + w_seg + "] not present as part of path [" + w_p + "]" }'
    );
    this.emit('if w_has { w_cur = get!(w_cur, [w_seg]) }');
    this.close('} else {');
    this.ind++;
    this.diagnose('w_msg', 'w_cur', 'w_seg', 'w_leaf', 'w_m', 'w_p', true);
    this.close();
    this.close();
    this.close();
    this.emit(
      'if w_msg == null { w_msg = if w_m == "set" { "cannot set [" + w_p + "]" } else { "field [" + w_p + "] not present as part of path [" + w_p + "]" } }'
    );
    vars.forEach(v => this.emit(`if ${v} == ${PATH_FAIL} { ${v} = w_msg }`));
    this.emit('w_d = null');
    this.close();
  }
  // Valeur lue (type inconnu pour VRL, ce qui évite les erreurs E651 quand une étape précédente l’a écrite)
  get(r) {
    if (r.num || r.kind === 'dyn') return this.walk('read', r).val;
    switch (r.kind) {
      case 'field':
        return `get!(., ${this.arr(r.segs)})`;
      case 'sub':
        return `get(${r.base}, ${this.arr(r.segs)}) ?? null`;
      case 'meta':
      case 'var':
        return r.vrl;
    }
    return 'null';
  }
  has(r) {
    if (r.num || r.kind === 'dyn') return `${this.walk('read', r).err} == null`;
    switch (r.kind) {
      case 'field':
        return `exists(${this.vpath(r.segs)})`;
      case 'sub':
        return `exists(${this.vpath(r.segs, r.base)})`;
      case 'meta':
        return `exists(${r.vrl})`;
      case 'var':
        return `${r.vrl} != null`;
    }
    return 'false';
  }
  // Lecture d’un champ obligatoire : sa valeur dans une variable, le message d’Elasticsearch sinon
  read(r, v, ignoreMissing) {
    if (r.num || r.kind === 'dyn') {
      const W = this.walk('read', r);
      this.emit(`${v} = ${W.val}`);
      if (!ignoreMissing) this.emit(`if ${W.err} != null { fail = ${W.err} }`);
      return;
    }
    this.emit(`${v} = ${this.get(r)}`);
    if (ignoreMissing) return;
    this.open(`if !(${this.has(r)})`);
    this.notPresent(r);
    this.close();
  }
  // Champ introuvable : une seule clé ne peut qu’être absente ; au-delà, le parcours donne la cause exacte
  notPresent(r) {
    if (r.num || r.kind === 'dyn') {
      const W = this.walk('read', r);
      this.emit(
        `fail = if ${W.err} == null { ${vq(`field [${r.path}] not present as part of path [${r.path}]`)} } else { ${W.err} }`
      );
      return;
    }
    if ((r.kind === 'field' || r.kind === 'sub') && r.segs.length > 1) {
      this.pathFailure('read', r);
      return;
    }
    const leaf = r.segs ? r.segs[r.segs.length - 1] : r.path;
    this.emit(`fail = ${vq(`field [${leaf}] not present as part of path [${r.path}]`)}`);
  }
  failCast(v, path, target) {
    this.jtype('jt', v);
    this.emit(`fail = "field [" + ${vq(path)} + "] of type [" + jt + "] cannot be cast to [${target}]"`);
  }
  // Écriture : les parents manquants sont créés ; un parent qui n’est pas un objet fait échouer, comme dans Elasticsearch
  set(r, expr) {
    if (r.kind === 'var') {
      if (r.readonly) {
        this.emit(`fail = ${vq(`cannot set [${r.path}]`)}`);
        return;
      }
      this.emit(`${r.vrl} = ${expr}`);
      return;
    }
    if (r.kind === 'meta') {
      this.emit(`${r.vrl} = ${expr}`);
      return;
    }
    if (r.kind !== 'field' && r.kind !== 'sub' && r.kind !== 'dyn') {
      this.emit(`fail = ${vq(r.why || fr`champ invalide`)}`);
      return;
    }
    const root = r.kind === 'sub' ? r.base : '.';
    const write = () => {
      const W = this.walk('set', r);
      this.emit(`if ${W.err} == null { ${root} = set!(${root}, ${W.rp}, ${expr}) } else { fail = ${W.err} }`);
    };
    if (r.num || r.kind === 'dyn') {
      write();
      return;
    }
    const segs = r.segs;
    if (segs.length === 1) {
      this.emit(`${this.vpath(segs, r.kind === 'sub' ? r.base : '')} = ${expr}`);
      return;
    }
    // Chemin de clés : écriture directe si chaque parent est absent ou une table, parcours d’Elasticsearch sinon
    const guard = segs
      .slice(0, -1)
      .map((s, j) => {
        const p = this.vpath(segs.slice(0, j + 1), r.kind === 'sub' ? r.base : '');
        return `(!exists(${p}) || is_object(${p}))`;
      })
      .join(' && ');
    this.open(`if ${guard}`);
    this.emit(`${this.vpath(segs, r.kind === 'sub' ? r.base : '')} = ${expr}`);
    this.close('} else {');
    this.ind++;
    this.pathFailure('set', r);
    this.close();
  }
  del(r, ignoreMissing) {
    if (r.kind === 'meta') {
      this.emit(`del(${r.vrl})`);
      return;
    }
    if (r.kind === 'field' || r.kind === 'sub' || r.kind === 'dyn') {
      const root = r.kind === 'sub' ? r.base : '.';
      const walked = () => {
        const W = this.walk('remove', r);
        this.emit(
          `if ${W.err} == null { ${root} = remove!(${root}, ${W.rp}) }${ignoreMissing ? '' : ` else { fail = ${W.err} }`}`
        );
      };
      if (r.num || r.kind === 'dyn') {
        walked();
        return;
      }
      const p = this.vpath(r.segs, r.kind === 'sub' ? r.base : '');
      if (ignoreMissing) {
        this.emit(`del(${p})`);
        return;
      }
      this.open(`if exists(${p})`);
      this.emit(`del(${p})`);
      this.close('} else {');
      this.ind++;
      if (r.segs.length === 1)
        this.emit(`fail = ${vq(`field [${r.segs[0]}] not present as part of path [${r.path}]`)}`);
      else this.pathFailure('remove', r);
      this.close();
      return;
    }
    // _ingest._value ou _ingest._key dans un foreach : la valeur est retirée (un rename vers _ingest._value.data la recrée)
    if (r.kind === 'var' && !r.readonly) {
      if (!ignoreMissing)
        this.emit(`if ${r.vrl} == null { fail = ${vq(`field [${r.path}] not present as part of path [${r.path}]`)} }`);
      this.emit(`${r.vrl} = parse_json!("null")`);
      return;
    }
    this.emit(`fail = ${vq(`cannot remove [${r.path}]`)}`);
  }

  /* Modèle Mustache → expression chaîne */
  tpl(t) {
    if (/\{\{\s*[#^]/.test(String(t))) return this.tplSections(String(t));
    const parts = mustacheParts(t);
    const out = [];
    for (const p of parts) {
      if (p.lit !== undefined) {
        if (p.lit) out.push(vq(p.lit));
        continue;
      }
      if (/^[#^/!>=]/.test(p.ref)) {
        this.ko(
          fr`Modèle Mustache`,
          fr`la section ${p.tag} n’est pas prise en charge (seules les valeurs {{champ}} le sont)`
        );
        out.push('""');
        continue;
      }
      const r = this.ref(p.ref);
      if (r.kind === 'bad' || r.kind === 'dyn') {
        out.push('""');
        continue;
      }
      const v = this.tmp('t');
      // Texte de la valeur : une chaîne telle quelle, un nombre ou un booléen en texte, une liste ou une table en JSON
      this.emit(`${v} = ${this.get(r)}`);
      this.emit(`${v} = if ${v} == null { "" } else { ${jstrOf(v)} }`);
      if (!p.raw) this.emit(`${v} = slice!(encode_json(${v}), 1, -1)`);
      out.push(v);
    }
    if (parts.some(p => p.ref && !/^_ingest\.on_failure|^_ingest\.timestamp|^_ingest\.pipeline/.test(p.ref)))
      this.t.uses.template = true;
    return out.length ? out.join(' + ') : '""';
  }
  // Texte d’une référence Mustache, échappé à la manière d’une chaîne JSON sauf {{{x}}}
  tplValue(ref, raw) {
    const r = this.ref(ref);
    if (r.kind === 'bad' || r.kind === 'dyn') return '""';
    const v = this.tmp('t');
    this.emit(`${v} = ${this.get(r)}`);
    this.emit(`${v} = if ${v} == null { "" } else { ${jstrOf(v)} }`);
    if (!raw) this.emit(`${v} = slice!(encode_json(${v}), 1, -1)`);
    return v;
  }
  /*
   * Sections {{#x}}…{{/x}} (rendue si x n’est ni absent, ni faux, ni vide) et {{^x}}…{{/x}} (l’inverse) : le texte
   * est assemblé dans une variable, instruction par instruction.
   */
  tplSections(t) {
    const re = /\{\{\{\s*([^}]+?)\s*\}\}\}|\{\{\s*([#^/&]?)\s*([^}]+?)\s*\}\}/g;
    const root = { children: [] };
    const stack = [root];
    let last = 0;
    let m;
    while ((m = re.exec(t))) {
      const top = stack[stack.length - 1];
      if (m.index > last) top.children.push({ lit: t.slice(last, m.index) });
      last = re.lastIndex;
      if (m[1] !== undefined) {
        top.children.push({ ref: m[1].trim(), raw: true });
        continue;
      }
      const sig = m[2];
      const name = m[3].trim();
      if (sig === '#' || sig === '^') {
        const sec = { section: name, inverted: sig === '^', children: [] };
        top.children.push(sec);
        stack.push(sec);
        continue;
      }
      if (sig === '/') {
        if (stack.length < 2 || top.section !== name) {
          this.ko(fr`Modèle Mustache`, fr`section {{/${name}}} sans ouverture correspondante`);
          return '""';
        }
        stack.pop();
        continue;
      }
      top.children.push({ ref: name, raw: sig === '&' });
    }
    if (last < t.length) stack[stack.length - 1].children.push({ lit: t.slice(last) });
    if (stack.length > 1) {
      this.ko(fr`Modèle Mustache`, fr`section {{#${stack[stack.length - 1].section}}} non fermée`);
      return '""';
    }
    const acc = this.tmp('texte');
    this.emit(`${acc} = ""`);
    const walk = nodes =>
      nodes.forEach(n => {
        if (n.lit !== undefined) {
          if (n.lit) this.emit(`${acc} = ${acc} + ${vq(n.lit)}`);
          return;
        }
        if (n.ref !== undefined) {
          const v = this.tplValue(n.ref, n.raw);
          this.emit(`${acc} = ${acc} + ${v}`);
          return;
        }
        const r = this.ref(n.section);
        const sv = this.tmp('section');
        this.emit(`${sv} = ${r.kind === 'bad' || r.kind === 'dyn' ? 'null' : this.get(r)}`);
        const truthy = `(${sv} != null && ${sv} != false && ${sv} != "" && ${sv} != [])`;
        this.open(`if ${n.inverted ? `!${truthy}` : truthy}`);
        walk(n.children);
        this.close();
      });
    walk(root.children);
    return acc;
  }
  // Valeur d’un processeur (set, append) : littéral, avec les modèles résolus dans les chaînes, à toute profondeur
  valueSource(v) {
    if (typeof v === 'string') return hasMustache(v) ? this.tpl(v) : vq(v);
    if (typeof v === 'number')
      return Number.isInteger(v)
        ? String(v)
        : String(v).includes('.') || /e/i.test(String(v))
          ? String(v)
          : String(v) + '.0';
    if (typeof v === 'boolean') return String(v);
    if (v === null || v === undefined) return 'null';
    if (Array.isArray(v)) return `[${v.map(x => this.valueSource(x)).join(', ')}]`;
    return `{ ${Object.entries(v)
      .map(([k, x]) => `${vq(k)}: ${this.valueSource(x)}`)
      .join(', ')} }`;
  }
}

/*
 * Painless → VRL. Une expression compilée est { c: code, t: type } avec t parmi bool, str, int, num, null, list,
 * map ou any (inconnu). Le type évite les erreurs de compilation de VRL : une opération faillible sur une valeur
 * de type inconnu reçoit son « ?? », jamais une opération qui ne peut pas échouer (E651).
 */
const PL_INST = {
  double: 'is_float',
  float: 'is_float',
  long: 'is_integer',
  int: 'is_integer',
  short: 'is_integer',
  boolean: 'is_boolean',
  String: 'is_string',
  CharSequence: 'is_string',
  Map: 'is_object',
  HashMap: 'is_object',
  LinkedHashMap: 'is_object',
  List: 'is_array',
  ArrayList: 'is_array',
  Collection: 'is_array',
  Integer: 'is_integer',
  Long: 'is_integer',
  Short: 'is_integer',
  Double: 'is_float',
  Float: 'is_float',
  Boolean: 'is_boolean'
};
Object.assign(IngestGen.prototype, {
  // Texte d’une valeur : « to_string(x) ?? "" » est refusé (E651) quand Vector sait déjà x chaîne ou nombre ; cette forme passe pour tous les types
  // Texte, liste ou table d’une valeur de type inconnu, vide si la valeur n’en est pas un. Sans fusion d’erreur (?? "") :
  // VRL la refuse (E651) quand il connaît déjà le type de la variable, ce que le traducteur ne sait pas toujours
  plS(e) {
    if (e.t === 'str') return e.c;
    const x = /^\w+$/.test(e.c) ? e.c : this.plTmp(e.c).c;
    return this.plTmp(`if is_string(${x}) { string!(${x}) } else { "" }`, 'str').c;
  },
  plA(e) {
    if (e.t === 'list') return e.c;
    const x = /^\w+$/.test(e.c) ? e.c : this.plTmp(e.c).c;
    return this.plTmp(`if is_array(${x}) { array!(${x}) } else { [] }`, 'list').c;
  },
  plO(e) {
    if (e.t === 'map') return e.c;
    const x = /^\w+$/.test(e.c) ? e.c : this.plTmp(e.c).c;
    return this.plTmp(`if is_object(${x}) { object!(${x}) } else { {} }`, 'map').c;
  },
  plStr(e) {
    if (e.t === 'str') return e.c;
    if (e.t === 'null') return '""';
    if (['int', 'num', 'bool'].includes(e.t)) return `to_string(${e.c})`;
    const x = /^[\w.]+$/.test(e.c) ? e.c : this.plTmp(e.c).c;
    return this.plTmp(
      `if is_string(${x}) { string!(${x}) } else if is_null(${x}) { "" } else { encode_json(${x}) }`,
      'str'
    ).c;
  },
  plBool(e) {
    return e.t === 'bool' ? e.c : `(${e.c} == true)`;
  },
  // Opération sur deux valeurs de type inconnu : entiers entre eux restent entiers, sinon flottants, sinon `other`. Écrite
  // avec des assertions (!) plutôt qu’une fusion d’erreur (?? null), que VRL refuse (E651) quand il connaît déjà les types
  plNum(op, a, b, other = 'null') {
    const simple = x => (/^[\w]+$/.test(x.c) ? x.c : this.plTmp(x.c).c);
    const A = simple(a);
    const B = simple(b);
    return `if is_integer(${A}) && is_integer(${B}) { int!(${A}) ${op} int!(${B}) } else if (is_integer(${A}) || is_float(${A})) && (is_integer(${B}) || is_float(${B})) { to_float!(${A}) ${op} to_float!(${B}) } else { ${other} }`;
  },
  /*
   * Division de Java : entre deux entiers, un entier tronqué vers zéro ; sinon un nombre décimal. VRL n’a que la division
   * décimale : le reste est retiré avant, pour qu’un grand entier (des nanosecondes) ne soit pas arrondi au voisin.
   * Un diviseur nul, que Java refuse entre entiers, donne null.
   */
  plDiv(a, b, literal) {
    const A = this.plTmp(a.c).c;
    if (literal) {
      const L = b.c;
      const whole = `to_int(round((int!(${A}) - mod(int!(${A}), ${L})) / ${L}))`;
      return this.plTmp(
        b.t === 'int'
          ? `if is_integer(${A}) { ${whole} } else if is_float(${A}) { to_float!(${A}) / ${L} } else { null }`
          : `if is_integer(${A}) || is_float(${A}) { to_float!(${A}) / ${L} } else { null }`
      );
    }
    const B = this.plTmp(b.c).c;
    const whole = `to_int(round((int!(${A}) - (mod(int!(${A}), int!(${B})) ?? 0)) / int!(${B}) ?? 0.0))`;
    return this.plTmp(
      `if is_integer(${A}) && is_integer(${B}) { if int!(${B}) == 0 { null } else { ${whole} } } else if (is_integer(${A}) || is_float(${A})) && (is_integer(${B}) || is_float(${B})) { (to_float!(${A}) / to_float!(${B})) ?? null } else { null }`
    );
  },
  // Conversion d’une valeur de type inconnu en entier ou en flottant (null si impossible), sans fusion d’erreur
  plCast(kind, a) {
    const X = /^[\w]+$/.test(a.c) ? a.c : this.plTmp(a.c).c;
    const code =
      kind === 'int'
        ? `if is_integer(${X}) { int!(${X}) } else if is_float(${X}) { to_int!(${X}) } else if is_string(${X}) { to_int(string!(${X})) ?? null } else { null }`
        : `if is_float(${X}) { float!(${X}) } else if is_integer(${X}) { to_float!(${X}) } else if is_string(${X}) { to_float(string!(${X})) ?? null } else { null }`;
    return this.plTmp(code);
  },
  plTmp(code, t) {
    const v = this.tmp('p');
    this.emit(`${v} = ${code}`);
    return { c: v, t: t || 'any' };
  },
  // Chemin de ctx : ctx.a.b, ctx['a.b'], ctx.a?.b ; null si l’expression n’en est pas un
  plPath(e) {
    const segs = [];
    let x = e;
    let unsafe = false;
    while (x.k === 'member' || x.k === 'index') {
      if (x.k === 'member') segs.unshift(x.name);
      else if (x.idx.k === 'str') segs.unshift(x.idx.v);
      else if (x.idx.k === 'num' && x.idx.int)
        segs.unshift(Number(x.idx.v)); // index de liste
      else return null;
      if (x.k === 'member' && !x.safe && (x.obj.k === 'member' || x.obj.k === 'index')) unsafe = true;
      x = x.obj;
    }
    if (x.k !== 'id' || x.v !== 'ctx') return null;
    return { segs, unsafe };
  },
  plRef(segs) {
    return segs.length === 1 && INGEST_META.includes(segs[0])
      ? ((this.t.uses.meta = true), { kind: 'meta', vrl: `%${segs[0]}`, path: segs[0] })
      : { kind: 'field', segs, path: segs.join('.') };
  },
  plExpr(e, env) {
    const self = this;
    const X = n => self.plExpr(n, env);
    switch (e.k) {
      case 'num':
        return {
          c: e.int
            ? String(Number(e.v))
            : /[eE]/.test(e.v)
              ? vrlExp(e.v)
              : /\./.test(e.v)
                ? /^\d/.test(e.v)
                  ? e.v
                  : '0' + e.v
                : e.v + '.0',
          t: e.int ? 'int' : 'num'
        };
      case 'str':
        return { c: vq(e.v), t: 'str' };
      case 'bool':
        return { c: String(e.v), t: 'bool' };
      case 'null':
        return { c: 'null', t: 'null' };
      case 'list': {
        if (e.from) {
          const f = X(e.from);
          const arr = this.plA(f);
          if (e.set) {
            this.approx(
              fr`Painless : HashSet`,
              fr`L’ordre des éléments d’un HashSet n’est pas défini en Java ; la traduction garde l’ordre d’insertion (les doublons sont retirés).`
            );
            return { c: `unique(${arr})`, t: 'list' };
          }
          return { c: arr, t: 'list' };
        }
        return { c: `[${e.items.map(i => X(i).c).join(', ')}]`, t: 'list' };
      }
      case 'map': {
        if (e.from) {
          const f = X(e.from);
          return { c: this.plO(f), t: 'map' };
        }
        return {
          c: `{ ${e.items
            .map(([k, v]) => {
              if (k.k !== 'str') throw new Error(fr`clé de table non littérale`);
              return `${vq(k.v)}: ${X(v).c}`;
            })
            .join(', ')} }`,
          t: 'map'
        };
      }
      case 'id': {
        // object!(.) : VRL ne tient pas la racine pour une table, les fonctions qui en exigent une seraient faillibles
        if (e.v === 'ctx') return { c: 'object!(.)', t: 'map' };
        if (env.locals.has(e.v)) {
          if (env.locals.get(e.v) === 're') throw new Error(fr`expression régulière employée hors de matcher()`);
          if (env.locals.get(e.v) === 'matcher') throw new Error(fr`Matcher employé autrement que par ses méthodes`);
          return { c: `p_${e.v}`, t: env.locals.get(e.v) || 'any' };
        }
        if (e.v === 'params') {
          env.usesParams = true;
          return { c: 'p_params', t: 'map' };
        }
        throw new Error(fr`variable inconnue « ${e.v} »`);
      }
      case 'member':
      case 'index': {
        const path = this.plPath(e);
        if (path) {
          if (path.unsafe) env.unsafe = true;
          // ctx.a.length : la taille d’une liste (comme en Painless), sinon le champ « length » d’une table
          const parent = e.k === 'member' && e.name === 'length' ? this.plPath(e.obj) : null;
          if (parent && parent.segs.length) {
            if (parent.unsafe) env.unsafe = true;
            const pv = this.plTmp(this.get(this.plRef(parent.segs)));
            const lv = this.plTmp(this.get(this.plRef(path.segs)));
            return this.plTmp(`if is_array(${pv.c}) { length(array!(${pv.c})) } else { ${lv.c} }`);
          }
          return { c: this.get(this.plRef(path.segs)), t: 'any' };
        }
        const o = X(e.obj);
        if (e.k === 'member' && e.name === 'length')
          return ['list', 'map'].includes(o.t)
            ? { c: `length(${o.c})`, t: 'int' }
            : this.plTmp(
                `if is_array(${o.c}) { length(array!(${o.c})) } else if is_object(${o.c}) { length(object!(${o.c})) } else if is_string(${o.c}) { strlen(string!(${o.c})) } else { null }`
              );
        const key =
          e.k === 'member'
            ? vq(e.name)
            : (() => {
                const i = X(e.idx);
                return i.t === 'int' ? i.c : i.t === 'str' ? i.c : `${i.c}`;
              })();
        return { c: `(get(${o.c}, [${key}]) ?? null)`, t: 'any' };
      }
      case 'un': {
        const a = X(e.e);
        if (e.op === '!') return { c: a.t === 'bool' ? `!${a.c}` : `!(${a.c} == true)`, t: 'bool' };
        if (e.op === '-')
          return a.t === 'int' || a.t === 'num' ? { c: `-${a.c}`, t: a.t } : { c: `((0 - ${a.c}) ?? null)`, t: 'any' };
        return a;
      }
      case 'inst': {
        const a = X(e.e);
        const fn = PL_INST[e.type];
        if (e.type === 'Number') return { c: `(is_integer(${a.c}) || is_float(${a.c}))`, t: 'bool' };
        if (e.type === 'Object' || e.type === 'def') return { c: `(${a.c} != null)`, t: 'bool' };
        if (!fn) throw new Error(fr`instanceof ${e.type} non pris en charge`);
        return { c: `${fn}(${a.c})`, t: 'bool' };
      }
      case 'cast': {
        const a = X(e.e);
        if (['int', 'long', 'short', 'byte', 'Integer', 'Long'].includes(e.type))
          return a.t === 'int' ? a : a.t === 'num' ? { c: `to_int(${a.c})`, t: 'int' } : this.plCast('int', a);
        if (['double', 'float', 'Double', 'Float'].includes(e.type))
          return a.t === 'num' ? a : a.t === 'int' ? { c: `to_float(${a.c})`, t: 'num' } : this.plCast('float', a);
        return a;
      }
      case 'tern': {
        const c = X(e.c);
        const a = X(e.a);
        const b = X(e.b);
        return this.plTmp(`if ${this.plBool(c)} { ${a.c} } else { ${b.c} }`, a.t === b.t ? a.t : 'any');
      }
      case 'elvis': {
        const a = X(e.a);
        const b = X(e.b);
        return this.plTmp(`if ${a.c} != null { ${a.c} } else { ${b.c} }`);
      }
      case 'bin':
        return this.plBin(e, env);
      case 'mcall':
        return this.plCall(e, env);
      case 'call':
        return this.plInline(e, env);
      case 'tok': {
        // StringTokenizer : la liste des mots (délimiteurs : chacun des caractères du second argument, espaces par défaut) et la position
        const st = this.plTmp(this.plStr(X(e.str)));
        const dl = e.delims ? this.plTmp(this.plStr(X(e.delims))) : { c: '" \\t\\n\\r\\f"' };
        const first = this.tmp('p');
        const work = this.tmp('p');
        this.emit(`${first} = slice(${dl.c}, 0, 1) ?? ""`);
        this.emit(`${work} = ${st.c}`);
        this.open(`for_each(split(${dl.c}, "")) -> |_i, _c|`);
        this.emit(`if _c != "" { ${work} = replace(${work}, string!(_c), ${first}) }`);
        this.close();
        const toks = this.tmp('p');
        this.emit(`${toks} = []`);
        this.open(`if ${first} != ""`);
        this.open(`for_each(split(${work}, ${first})) -> |_i, _w|`);
        this.emit(`if _w != "" { ${toks} = push(${toks}, _w) }`);
        this.close();
        this.close();
        return { c: `{ "t": ${toks}, "i": 0 }`, t: 'tok' };
      }
      case 'cidr': {
        const a = X(e.arg);
        return { c: this.plStr(a), t: 'cidr' };
      }
      case 'vrl':
        return { c: e.c, t: e.t || 'any' };
      case 'lambdaValue':
        return this.plLambdaValue(e.lam, env);
      case 'lambda':
        throw new Error(fr`lambda hors de forEach ou removeIf`);
      case 'exc':
        throw new Error(fr`exception employée hors de throw`);
      case 'incdec':
        throw new Error(fr`++ et -- ne sont pris en charge qu’en instruction`);
      case 'sbnew':
        return { c: e.arg ? this.plStr(X(e.arg)) : '""', t: 'str' };
      case 'newarr': {
        // new T[n] : n cases nulles (au plus LOOP_MAX)
        const n = this.plTmp(this.plCast('int', X(e.size)).c);
        if (env.canFail)
          this.emit(
            fr`if is_integer(${n.c}) && int!(${n.c}) > ${LOOP_MAX} { fail = "tableau de plus de ${LOOP_MAX} cases" }`
          );
        return this.plTmp(
          `if is_integer(${n.c}) { map_values(chunks(truncate(${this.plRng(LOOP_MAX)}, int!(${n.c})), 1)) -> |_c| { null } } else { [] }`,
          'list'
        );
      }
      case 're':
        throw new Error(fr`expression régulière hors d’un =~`);
    }
    throw new Error(fr`expression « ${e.k} » non prise en charge`);
  },
  plBin(e, env) {
    const op = e.op;
    if (op === '&&' || op === '||') {
      const a = this.plExpr(e.l, env);
      const b = this.plExpr(e.r, env);
      return { c: `(${this.plBool(a)} ${op} ${this.plBool(b)})`, t: 'bool' };
    }
    if (op === '=~' || op === '==~') {
      const a = this.plExpr(e.l, env);
      if (e.r.k !== 're' && e.r.k !== 'str') throw new Error(fr`=~ attend une expression régulière littérale`);
      env.regex = true;
      const re = javaRe(e.r.v);
      const full = op === '==~' ? `^(?:${re})$` : re;
      return {
        c:
          a.t === 'str'
            ? `match(${a.c}, ${vraw(full, 'r')})`
            : `(is_string(${a.c}) && match(string!(${a.c}), ${vraw(full, 'r')}))`,
        t: 'bool'
      };
    }
    if (op === '>>' || op === '>>>' || op === '<<') {
      // Décalage d’un nombre constant de bits : division (arrondie vers le bas, comme >> en Java) ou multiplication
      if (e.r.k !== 'num' || !e.r.int || Number(e.r.v) > 62)
        throw new Error(fr`opérateur « ${op} » sans décalage constant non pris en charge`);
      const f = 1n << BigInt(e.r.v);
      const x = this.plTmp(this.plExpr(e.l, env).c);
      if (op === '>>>')
        this.approx(
          fr`Painless : opérateur >>>`,
          fr`Le décalage non signé est traduit comme >> : identique pour les entiers positifs, pas pour les négatifs.`
        );
      return this.plTmp(
        op === '<<'
          ? `if is_integer(${x.c}) { int!(${x.c}) * ${f} } else { null }`
          : `if is_integer(${x.c}) { to_int(floor(int!(${x.c}) / ${f})) } else { null }`
      );
    }
    if (op === '&' || op === '|' || op === '^') {
      // Masque constant seulement : VRL n’a pas d’opérateur sur les bits ; chaque bit du masque est extrait par division et reste
      const k = e.r.k === 'num' && e.r.int ? e.r : e.l.k === 'num' && e.l.int ? e.l : null;
      if (op !== '&' || !k) throw new Error(fr`opérateur « ${op} » sans masque constant non pris en charge`);
      const m = BigInt(k.v);
      if (m < 0n || m >= 1n << 62n) throw new Error(fr`masque binaire hors de 0..2^62 non pris en charge`);
      this.approx(
        fr`Painless : opérateur &`,
        fr`Le masque binaire est calculé par divisions et restes : exact pour des entiers positifs, pas pour des négatifs.`
      );
      const x = this.plTmp(this.plExpr(k === e.r ? e.l : e.r, env).c);
      if (m === 0n) return { c: '0', t: 'int' };
      const terms = [];
      if (((m + 1n) & m) === 0n) terms.push(`mod(int!(${x.c}), ${m + 1n})`);
      else
        for (let b = 0n; 1n << b <= m; b++)
          if ((m >> b) & 1n) terms.push(`mod(to_int(floor(int!(${x.c}) / ${1n << b})), 2) * ${1n << b}`);
      return this.plTmp(`if is_integer(${x.c}) { ${terms.join(' + ')} } else { null }`);
    }
    const a = this.plExpr(e.l, env);
    const b = this.plExpr(e.r, env);
    if (op === '==' || op === '===') return { c: `(${a.c} == ${b.c})`, t: 'bool' };
    if (op === '!=' || op === '!==') return { c: `(${a.c} != ${b.c})`, t: 'bool' };
    const num = x => x.t === 'int' || x.t === 'num';
    const known = num(a) && num(b);
    if (['<', '>', '<=', '>='].includes(op)) {
      env.compare = true;
      return known ? { c: `(${a.c} ${op} ${b.c})`, t: 'bool' } : this.plTmp(this.plNum(op, a, b, 'false'), 'bool');
    }
    if (op === '+') {
      if (a.t === 'str' || b.t === 'str') return { c: `(${this.plStr(a)} + ${this.plStr(b)})`, t: 'str' };
      if (known) return { c: `(${a.c} + ${b.c})`, t: a.t === 'int' && b.t === 'int' ? 'int' : 'num' };
      return this.plTmp(
        `if is_string(${a.c}) || is_string(${b.c}) { ${this.plStr(a)} + ${this.plStr(b)} } else ${this.plNum('+', a, b)}`
      );
    }
    if (['-', '*'].includes(op) && !known) return this.plTmp(this.plNum(op, a, b));
    if (['-', '*', '/', '%'].includes(op)) {
      if (op === '/') return this.plDiv(a, b, e.r.k === 'num' && Number(e.r.v) !== 0);
      // VRL n’a pas d’opérateur % : le reste est la fonction mod()
      if (op === '%') {
        // Entiers connus et diviseur littéral non nul : mod() ne peut pas échouer, une fusion d’erreur serait refusée (E651)
        if (a.t === 'int' && e.r.k === 'num' && e.r.int && Number(e.r.v) !== 0)
          return { c: `mod(${a.c}, ${b.c})`, t: 'int' };
        const A = this.plTmp(a.c).c;
        const B = this.plTmp(b.c).c;
        return this.plTmp(
          `if is_integer(${A}) && is_integer(${B}) && int!(${B}) != 0 { mod(int!(${A}), int!(${B})) ?? null } else if (is_integer(${A}) || is_float(${A})) && (is_integer(${B}) || is_float(${B})) { mod(to_float!(${A}), to_float!(${B})) ?? null } else { null }`
        );
      }
      return { c: `(${a.c} ${op} ${b.c})`, t: a.t === 'int' && b.t === 'int' ? 'int' : 'num' };
    }
    throw new Error(fr`opérateur « ${op} » non pris en charge`);
  },
  plCall(e, env) {
    const name = e.name;
    const args = () => e.args.map(a => this.plExpr(a, env));
    // /motif/.matcher(texte).replaceAll(…) | replaceFirst(…) | matches() | find()
    const reOf = x =>
      x.k === 're'
        ? x
        : x.k === 'id' && env.reLocals && env.reLocals.get(x.v)
          ? env.reLocals.get(x.v)
          : x.k === 'mcall' &&
              x.name === 'compile' &&
              x.obj.k === 'id' &&
              x.obj.v === 'Pattern' &&
              x.args.length === 1 &&
              x.args[0].k === 'str'
            ? { k: 're', v: x.args[0].v }
            : null;
    // Matcher gardé dans une variable : m.find(), m.group(1)…
    if (e.obj.k === 'id' && env.matchers && env.matchers.has(e.obj.v) && env.locals.get(e.obj.v) === 'matcher')
      return this.plMatcherCall(e.obj.v, name, e.args, env);
    // Pattern.split(texte), /motif/.split(texte)
    if (name === 'split' && e.args.length === 1 && reOf(e.obj)) {
      env.regex = true;
      return this.plJavaSplit(this.plStr(this.plExpr(e.args[0], env)), vraw(javaRe(reOf(e.obj).v), 'r'));
    }
    const reNode = e.obj.k === 'mcall' && e.obj.name === 'matcher' && e.obj.args.length === 1 ? reOf(e.obj.obj) : null;
    if (reNode) {
      env.regex = true;
      const re = javaRe(reNode.v);
      const s = this.plTmp(this.plStr(this.plExpr(e.obj.args[0], env)), 'str');
      if (name === 'matches') return { c: `match(${s.c}, ${vraw(`^(?:${re})$`, 'r')})`, t: 'bool' };
      if (name === 'find') return { c: `match(${s.c}, ${vraw(re, 'r')})`, t: 'bool' };
      if ((name === 'replaceAll' || name === 'replaceFirst') && e.args.length === 1 && e.args[0].k === 'str') {
        // $1 de Java → ${1} : en Rust, « $1_ » désignerait le groupe nommé « 1_ »
        const rep = this.plExpr({ k: 'str', v: e.args[0].v.replace(/\$(\d+)/g, '${$1}') }, env);
        return {
          c: `replace(${s.c}, ${vraw(re, 'r')}, ${rep.c}${name === 'replaceFirst' ? ', count: 1' : ''})`,
          t: 'str'
        };
      }
      throw new Error(fr`Matcher.${name} non pris en charge`);
    }
    // ChronoUnit.NANOS.between(début, fin)
    if (
      name === 'between' &&
      e.obj.k === 'member' &&
      e.obj.obj.k === 'id' &&
      e.obj.obj.v === 'ChronoUnit' &&
      e.args.length === 2
    ) {
      const f = {
        NANOS: 1,
        MICROS: 1000,
        MILLIS: 1000000,
        SECONDS: 1000000000,
        MINUTES: 60000000000,
        HOURS: 3600000000000,
        DAYS: 86400000000000
      }[e.obj.name];
      if (!f) throw new Error(fr`ChronoUnit.${e.obj.name} non pris en charge`);
      const a = args();
      const x = this.plTmp(a[0].c);
      const y = this.plTmp(a[1].c);
      const d = `to_unix_timestamp(timestamp!(${y.c}), unit: "nanoseconds") - to_unix_timestamp(timestamp!(${x.c}), unit: "nanoseconds")`;
      return this.plTmp(
        `if is_timestamp(${x.c}) && is_timestamp(${y.c}) { ${f === 1 ? d : `to_int((${d}) / ${f})`} } else { null }`
      );
    }
    // Méthodes statiques courantes
    if (e.obj.k === 'id' && !env.locals.has(e.obj.v) && e.obj.v !== 'ctx' && e.obj.v !== 'params') {
      const cls = e.obj.v;
      const a = args();
      if ((cls === 'Integer' && name === 'parseInt') || (cls === 'Long' && name === 'parseLong'))
        return { c: `(to_int(${this.plStr(a[0])}) ?? null)`, t: 'any' };
      if ((cls === 'Double' && name === 'parseDouble') || (cls === 'Float' && name === 'parseFloat'))
        return { c: `(to_float(${this.plStr(a[0])}) ?? null)`, t: 'any' };
      if (cls === 'String' && name === 'valueOf') return { c: this.plStr(a[0]), t: 'str' };
      if (cls === 'Math' && ['abs', 'floor', 'ceil', 'round'].includes(name))
        return { c: `(${name === 'round' ? 'round' : name}(${a[0].c}) ?? null)`, t: 'any' };
      if (cls === 'Math' && (name === 'max' || name === 'min'))
        return this.plTmp(
          `if ((${a[0].c} ${name === 'max' ? '>=' : '<='} ${a[1].c}) ?? false) { ${a[0].c} } else { ${a[1].c} }`
        );
      if (cls === 'Character' && a.length >= 1) {
        const ch = this.plTmp(this.plStr(a[0]), 'str');
        const is = re => {
          env.regex = true;
          return { c: `match(${ch.c}, ${vraw(re, 'r')})`, t: 'bool' };
        };
        if (name === 'isUpperCase') return is('^\\p{Lu}$');
        if (name === 'isLowerCase') return is('^\\p{Ll}$');
        if (name === 'isDigit') return is('^\\p{Nd}$');
        if (name === 'isLetter') return is('^\\p{L}$');
        if (name === 'isLetterOrDigit') return is('^[\\p{L}\\p{Nd}]$');
        if (name === 'isWhitespace') return is('^\\s$');
        if (name === 'toLowerCase') return { c: `downcase(${ch.c})`, t: 'str' };
        if (name === 'toUpperCase') return { c: `upcase(${ch.c})`, t: 'str' };
      }
      if (
        (cls === 'Integer' || cls === 'Long' || cls === 'Double' || cls === 'Float' || cls === 'Boolean') &&
        name === 'toString' &&
        a.length === 1
      )
        return { c: this.plStr(a[0]), t: 'str' };
      if (cls === 'String' && name === 'join' && a.length === 2)
        return this.plTmp(`join!(map_values(${this.plA(a[1])}) -> |x| { ${jstrOf('x')} }, ${this.plStr(a[0])})`, 'str');
      if (
        (cls === 'ZonedDateTime' || cls === 'Instant' || cls === 'OffsetDateTime') &&
        name === 'parse' &&
        a.length === 1
      ) {
        this.approx(
          fr`Painless : dates`,
          fr`Une date illisible fait échouer le script en Painless (le document part en on_failure) ; la traduction donne null et continue.`
        );
        const s = this.plTmp(a[0].c);
        return this.plTmp(
          `if is_string(${s.c}) { parse_timestamp(string!(${s.c}), "%+") ?? null } else { null }`,
          'ts'
        );
      }
      if (cls === 'Instant' && (name === 'ofEpochMilli' || name === 'ofEpochSecond') && a.length === 1) {
        this.approx(
          fr`Painless : dates`,
          fr`Une date illisible fait échouer le script en Painless (le document part en on_failure) ; la traduction donne null et continue.`
        );
        return Object.assign(
          this.plTmp(
            `if is_integer(${a[0].c}) { from_unix_timestamp(int!(${a[0].c}), unit: "${name === 'ofEpochMilli' ? 'milliseconds' : 'seconds'}") ?? null } else { null }`,
            'ts'
          ),
          { inst: true }
        );
      }
      if (cls === 'Instant' && name === 'ofEpochSecond' && a.length === 2) {
        return Object.assign(
          this.plTmp(
            `if is_integer(${a[0].c}) && is_integer(${a[1].c}) { from_unix_timestamp(int!(${a[0].c}) * 1000000000 + int!(${a[1].c}), unit: "nanoseconds") ?? null } else { null }`,
            'ts'
          ),
          { inst: true }
        );
      }
      // Collections, Arrays, List.of : des listes et des tables ordinaires
      if (cls === 'Collections' && (name === 'emptyList' || name === 'emptySet') && !a.length)
        return { c: '[]', t: 'list' };
      if (cls === 'Collections' && name === 'emptyMap' && !a.length) return { c: '{}', t: 'map' };
      if (cls === 'Collections' && name === 'singletonList' && a.length === 1) return { c: `[${a[0].c}]`, t: 'list' };
      if (cls === 'Collections' && /^unmodifiable(List|Map|Set|Collection)$/.test(name) && a.length === 1) return a[0];
      if ((cls === 'Arrays' && name === 'asList') || ((cls === 'List' || cls === 'Set') && name === 'of')) {
        // Un seul argument qui est un tableau : ses éléments (varargs de Java)
        const l =
          a.length === 1 && a[0].t === 'list'
            ? a[0]
            : a.length === 1 && !PL_SCALAR.has(a[0].t)
              ? this.plTmp(`if is_array(${a[0].c}) { array!(${a[0].c}) } else { [${a[0].c}] }`, 'list')
              : { c: `[${a.map(x => x.c).join(', ')}]`, t: 'list' };
        return cls === 'Set' ? { c: `unique(${l.c})`, t: 'list' } : l;
      }
      if (cls === 'Boolean' && name === 'parseBoolean' && a.length === 1)
        return { c: `(downcase(${this.plS(a[0])}) == "true")`, t: 'bool' };
      if (cls === 'Integer' && name === 'parseUnsignedInt' && a.length === 1) {
        // Au-delà de 2^31 - 1, l’entier Java est négatif (complément à deux sur 32 bits)
        const x = this.plTmp(`to_int(${this.plS(a[0])}) ?? null`);
        return this.plTmp(
          `if is_integer(${x.c}) && int!(${x.c}) >= 0 && int!(${x.c}) <= 4294967295 { if int!(${x.c}) > 2147483647 { int!(${x.c}) - 4294967296 } else { int!(${x.c}) } } else { null }`
        );
      }
      if (cls === 'String' && name === 'format' && e.args.length >= 1 && e.args[0].k === 'str')
        return this.plFormat(e.args[0].v, a.slice(1));
      if (cls === 'Json' && name === 'dump' && a.length === 1) {
        this.approx(
          fr`Painless : Json.dump`,
          fr`encode_json écrit les clés dans l’ordre alphabétique ; Json.dump les écrit dans l’ordre du document. Le contenu est le même, pas le texte.`
        );
        return { c: `encode_json(${a[0].c})`, t: 'str' };
      }
      if (cls === 'Long' && name === 'decode' && a.length === 1) {
        // Long.decode : 0x… ou #… en hexadécimal, 0… en octal, sinon décimal ; un texte illisible lève une exception en Painless, donne null ici
        const x = this.plTmp(`replace(strip_whitespace(${this.plStr(a[0])}), r'^([+-]?)#', "${'${1}'}0x")`, 'str');
        return this.plTmp(
          `if match(${x.c}, r'^[+-]?0[xX][0-9a-fA-F]+$') { parse_int(${x.c}) ?? null } else if match(${x.c}, r'^[+-]?0[0-7]+$') { parse_int(${x.c}, base: 8) ?? null } else if match(${x.c}, r'^[+-]?[0-9]+$') { parse_int(${x.c}, base: 10) ?? null } else { null }`
        );
      }
      if (
        cls === 'Integer' &&
        (name === 'toOctalString' || name === 'toHexString' || name === 'toBinaryString') &&
        a.length === 1
      ) {
        const x = this.plTmp(a[0].c);
        return this.plTmp(
          `if is_integer(${x.c}) { format_int(int!(${x.c}), ${{ toOctalString: 8, toHexString: 16, toBinaryString: 2 }[name]}) ?? null } else { null }`,
          'any'
        );
      }
      if (cls === 'Objects' && name === 'isNull') return { c: `(${a[0].c} == null)`, t: 'bool' };
      if (cls === 'Objects' && name === 'nonNull') return { c: `(${a[0].c} != null)`, t: 'bool' };
      throw new Error(fr`méthode ${cls}.${name} non prise en charge`);
    }
    // ctx.containsKey('a'), ctx.a.containsKey('b')
    const path = this.plPath(e.obj);
    const isRoot = e.obj.k === 'id' && e.obj.v === 'ctx';
    if ((isRoot || path) && name === 'containsKey' && e.args[0] && e.args[0].k === 'str') {
      const segs = (path ? path.segs : []).concat(e.args[0].v);
      return { c: `exists(${this.vpath(segs)})`, t: 'bool' };
    }
    if (name === 'getClass' || name === 'hashCode') throw new Error(fr`méthode ${name} non prise en charge`);
    const r = this.plExpr(e.obj, env);
    // Les arguments d’une méthode de flux (lambdas, Collectors) sont lus par plStreamCall
    const STREAM = [
      'filter',
      'map',
      'anyMatch',
      'allMatch',
      'noneMatch',
      'collect',
      'distinct',
      'count',
      'limit',
      'skip',
      'findFirst',
      'findAny',
      'sorted'
    ];
    const a = STREAM.includes(name) && (r.t === 'list' || r.stream) ? [] : args();
    const str = this.plStr(r);
    if (r.t === 'tok') {
      if (!(e.obj.k === 'id' && env.locals.has(e.obj.v)))
        throw new Error(fr`StringTokenizer utilisé sans variable locale`);
      const L = r.c;
      if (name === 'nextToken') {
        const ix = this.plTmp(`get(${L}, ["i"]) ?? 0`);
        const lst = this.plTmp(`array(get(${L}, ["t"]) ?? []) ?? []`);
        const tk = this.plTmp(`get(${lst.c}, [${ix.c}]) ?? null`);
        this.emit(`${L} = set!(${L}, ["i"], int!(${ix.c}) + 1)`);
        return tk;
      }
      if (name === 'hasMoreTokens')
        return { c: `((get(${L}, ["i"]) ?? 0) < length(array(get(${L}, ["t"]) ?? []) ?? []))`, t: 'bool' };
      if (name === 'countTokens')
        return { c: `(length(array(get(${L}, ["t"]) ?? []) ?? []) - (int(get(${L}, ["i"]) ?? 0) ?? 0))`, t: 'any' };
      throw new Error(fr`méthode StringTokenizer.${name} non prise en charge`);
    }
    if (e.safe && path) env.safeCall = true;
    switch (name) {
      case 'contains':
        if (r.t === 'cidr')
          return { c: `((is_string(${a[0].c}) && ip_cidr_contains(${r.c}, string!(${a[0].c}))) ?? false)`, t: 'bool' };
        if (r.t === 'str') return { c: `contains(${r.c}, ${this.plStr(a[0])})`, t: 'bool' };
        if (r.t === 'list') return { c: `includes(${r.c}, ${a[0].c})`, t: 'bool' };
        return {
          c: `((is_array(${r.c}) && includes(array!(${r.c}), ${a[0].c})) || (is_string(${r.c}) && contains(string!(${r.c}), ${this.plStr(a[0])})))`,
          t: 'bool'
        };
      case 'startsWith':
      case 'endsWith': {
        const fn = name === 'startsWith' ? 'starts_with' : 'ends_with';
        return {
          c:
            r.t === 'str'
              ? `${fn}(${r.c}, ${this.plStr(a[0])})`
              : `(is_string(${r.c}) && ${fn}(string!(${r.c}), ${this.plStr(a[0])}))`,
          t: 'bool'
        };
      }
      case 'equals':
        return { c: `(${r.c} == ${a[0].c})`, t: 'bool' };
      case 'equalsIgnoreCase':
        return {
          c: `(is_string(${r.c}) && is_string(${a[0].c}) && downcase(string!(${r.c})) == downcase(string!(${a[0].c})))`,
          t: 'bool'
        };
      case 'isEmpty':
        if (r.opt) return { c: `(${r.c} == null)`, t: 'bool' };
        return {
          c: `((is_string(${r.c}) && string!(${r.c}) == "") || (is_array(${r.c}) && length(array!(${r.c})) == 0) || (is_object(${r.c}) && length(object!(${r.c})) == 0))`,
          t: 'bool'
        };
      case 'size':
        return ['list', 'map'].includes(r.t)
          ? { c: `length(${r.c})`, t: 'int' }
          : this.plTmp(
              `if is_array(${r.c}) { length(array!(${r.c})) } else if is_object(${r.c}) { length(object!(${r.c})) } else { null }`
            );
      case 'length':
        return { c: `strlen(${this.plS(r)})`, t: 'int' };
      case 'toLowerCase':
        return { c: `downcase(${this.plS(r)})`, t: 'str' };
      case 'toUpperCase':
        return { c: `upcase(${this.plS(r)})`, t: 'str' };
      case 'trim':
        return { c: `replace(${this.plS(r)}, r'^[\\x00-\\x20]+|[\\x00-\\x20]+$', "")`, t: 'str' };
      case 'toString':
        if (r.t === 'ts') {
          // Instant.toString (ISO_INSTANT) : secondes toujours écrites, fraction de 0, 3, 6 ou 9 chiffres, « Z »
          if (!r.inst)
            this.approx(
              fr`Painless : ZonedDateTime.toString`,
              fr`La date est écrite en UTC au format ISO (comme un Instant) ; Java garde le fuseau d’origine et omet les secondes nulles.`
            );
          return this.plTmp(
            `if is_timestamp(${r.c}) { format_timestamp!(timestamp!(${r.c}), "%Y-%m-%dT%H:%M:%S%.fZ") } else { "" }`,
            'str'
          );
        }
        return { c: str, t: 'str' };
      case 'toInstant':
        return Object.assign({}, r, { t: 'ts', inst: true });
      case 'toZonedDateTime':
        if (r.t === 'ts') return r;
        break;
      case 'toEpochSecond':
      case 'toEpochMilli': {
        const x = this.plTmp(r.c);
        return this.plTmp(
          `if is_timestamp(${x.c}) { to_unix_timestamp(timestamp!(${x.c}), unit: "${name === 'toEpochMilli' ? 'milliseconds' : 'seconds'}") } else { null }`
        );
      }
      case 'remove':
      case 'removeKey': {
        if (name === 'remove' && a.length === 1 && !(e.args[0].k === 'str' && (path || isRoot))) {
          // def v = m.remove(k) : la valeur enlevée est rendue ; liste.remove(i) rend l’élément d’indice i
          const k = this.plTmp(a[0].c);
          const old = this.tmp('p');
          this.emit(
            `${old} = if is_object(${r.c}) && is_string(${k.c}) { get!(${r.c}, [string!(${k.c})]) } else if is_array(${r.c}) && is_integer(${k.c}) { get!(${r.c}, [int!(${k.c})]) } else { null }`
          );
          this.plMutate({ k: 'mcall', obj: e.obj, name: 'remove', args: [{ k: 'vrl', c: k.c, t: a[0].t }] }, env);
          return { c: old, t: 'any' };
        }
        // def v = ctx.a.remove('b') : la valeur est lue puis le champ supprimé
        if (a.length !== 1 || e.args[0].k !== 'str' || !(path || isRoot))
          throw new Error(fr`méthode « remove » non prise en charge`);
        const segs = (path ? path.segs : []).concat(e.args[0].v);
        const v = this.plTmp(this.get(this.plRef(segs)));
        this.emit(`del(${this.vpath(segs)})`);
        return v;
      }
      case 'plusDays':
      case 'plusHours':
      case 'plusMinutes':
      case 'plusSeconds':
      case 'minusDays':
      case 'minusHours':
      case 'minusMinutes':
      case 'minusSeconds': {
        const f = { Days: 86400, Hours: 3600, Minutes: 60, Seconds: 1 }[name.replace(/^(plus|minus)/, '')];
        const sg = name.startsWith('minus') ? '-' : '+';
        const x = this.plTmp(r.c);
        const n = this.plTmp(a[0].c);
        return this.plTmp(
          `if is_timestamp(${x.c}) && is_integer(${n.c}) { from_unix_timestamp(to_unix_timestamp(timestamp!(${x.c})) ${sg} int!(${n.c}) * ${f}) ?? null } else { null }`,
          'ts'
        );
      }
      case 'isAfter':
      case 'isBefore': {
        const x = this.plTmp(r.c);
        const y = this.plTmp(a[0].c);
        return this.plTmp(
          `if is_timestamp(${x.c}) && is_timestamp(${y.c}) { to_unix_timestamp(timestamp!(${x.c}), unit: "nanoseconds") ${name === 'isAfter' ? '>' : '<'} to_unix_timestamp(timestamp!(${y.c}), unit: "nanoseconds") } else { false }`,
          'bool'
        );
      }
      case 'sha1':
        return { c: `sha1(${this.plStr(r)})`, t: 'str' };
      case 'decodeBase64':
        return { c: `(decode_base64(${this.plStr(r)}) ?? null)`, t: 'any' };
      case 'toArray':
        return { c: this.plA(r), t: 'list' };
      case 'stream':
        return { c: this.plA(r), t: 'list', stream: true };
      case 'filter':
      case 'map':
      case 'anyMatch':
      case 'allMatch':
      case 'noneMatch':
      case 'collect':
      case 'distinct':
      case 'count':
      case 'limit':
      case 'skip':
      case 'findFirst':
      case 'findAny':
      case 'sorted':
        if (r.t === 'list' || r.stream) return this.plStreamCall(e, env, r);
        break;
      case 'toList':
        if (r.stream || r.t === 'list') return { c: this.plA(r), t: 'list' };
        break;
      // Optional (findFirst) : une valeur ou null
      case 'orElse':
        return this.plTmp(`if ${r.c} != null { ${r.c} } else { ${a[0].c} }`);
      case 'isPresent':
        return { c: `(${r.c} != null)`, t: 'bool' };

      case 'subList':
        return { c: `(slice(${this.plA(r)}, ${a[0].c}, ${a[1].c}) ?? [])`, t: 'list' };
      case 'substring':
        return { c: `(slice(${this.plS(r)}, ${a.map(x => x.c).join(', ')}) ?? null)`, t: 'any' };
      // find() est typé « entier ou null » par VRL : int() rend la comparaison infaillible
      case 'indexOf':
        return { c: `(int(find(${this.plS(r)}, ${this.plStr(a[0])})) ?? -1)`, t: 'int' };
      case 'replace':
        return { c: `replace(${this.plS(r)}, ${this.plStr(a[0])}, ${this.plStr(a[1])})`, t: 'str' };
      case 'split': {
        env.regex = true;
        const sep = a[0].t === 'str' && e.args[0].k === 'str' ? vraw(javaRe(e.args[0].v), 'r') : a[0].c;
        if (a.length === 2) {
          // split(motif, n) : n < 0 garde les éléments vides de fin, n > 0 coupe en n parties au plus
          if (e.args[1].k === 'un' && e.args[1].op === '-' && e.args[1].e.k === 'num')
            return { c: `split(${this.plS(r)}, ${sep})`, t: 'list' };
          if (e.args[1].k === 'num' && e.args[1].int && Number(e.args[1].v) > 0)
            return { c: `split(${this.plS(r)}, ${sep}, limit: ${Number(e.args[1].v)})`, t: 'list' };
          if (!(e.args[1].k === 'num' && Number(e.args[1].v) === 0))
            throw new Error(fr`split avec une limite calculée non pris en charge`);
        }
        return this.plJavaSplit(this.plS(r), sep);
      }
      case 'get':
        return { c: `(get(${r.c}, [${a[0].c}]) ?? null)`, t: 'any' };
      case 'keySet':
        return { c: `keys(${this.plO(r)})`, t: 'list' };
      case 'values':
        return { c: `values(${this.plO(r)})`, t: 'list' };
      case 'containsKey':
        return { c: `(is_object(${r.c}) && includes(keys(object!(${r.c})), ${a[0].c}))`, t: 'bool' };
      case 'entrySet': {
        const v = this.tmp('p');
        this.emit(`${v} = []`);
        this.open(`for_each(${this.plO(r)}) -> |_k, _v|`);
        this.emit(`${v} = push(${v}, { "key": _k, "value": _v })`);
        this.close();
        return { c: v, t: 'list' };
      }
      case 'getKey':
        return { c: `(get(${r.c}, ["key"]) ?? null)`, t: 'any' };
      case 'getValue':
        return { c: `(get(${r.c}, ["value"]) ?? null)`, t: 'any' };
      case 'splitOnToken':
        return { c: `split(${this.plS(r)}, ${this.plStr(a[0])})`, t: 'list' };
      case 'lastIndexOf': {
        const sv = this.plTmp(this.plS(r), 'str');
        const xv = this.plTmp(this.plStr(a[0]), 'str');
        const parts = this.plTmp(`split(${sv.c}, ${xv.c})`, 'list');
        return this.plTmp(
          `if length(${parts.c}) > 1 { strlen(${sv.c}) - strlen(${xv.c}) - strlen(string(${parts.c}[-1]) ?? "") } else { -1 }`,
          'any'
        );
      }
      case 'charAt': {
        // Indice rangé dans un entier que VRL connaît comme tel : ni fusion d’erreur inutile, ni argument faillible
        const c0 = this.plTmp(this.plCast('int', a[0]).c);
        const i = this.plTmp(`if is_integer(${c0.c}) { int!(${c0.c}) } else { 0 }`, 'int');
        return { c: `(slice(${this.plS(r)}, ${i.c}, ${i.c} + 1) ?? null)`, t: 'any' };
      }
      case 'intValue':
      case 'longValue':
        return this.plCast('int', r);
      case 'getOrDefault':
        return this.plTmp(
          `if (get(${r.c}, [${a[0].c}]) ?? null) != null { get(${r.c}, [${a[0].c}]) ?? null } else { ${a[1].c} }`
        );
    }
    throw new Error(fr`méthode « ${name} » non prise en charge`);
  },

  /* Instructions d’un script */
  // Chaîne de n caractères déclarée en tête du script : chunks() en tire une liste de n éléments pour les boucles
  plRng(n) {
    const h = this.flagHome;
    const key = `rng${n}`;
    if (h && h[key]) return h[key];
    const v = this.tmp('rng');
    const line = `${v} = ${vq('x'.repeat(n))}`;
    if (h) {
      this.lines.splice(h.at, 0, '  '.repeat(h.ind) + line);
      this.hoisted = (this.hoisted || 0) + 1;
      h[key] = v;
    } else this.emit(line);
    return v;
  },
  // Nombre de tours d’une boucle for (i = A; i < B; i += k) dont ni i ni B ne changent dans le corps ; null sinon
  plTripCount(s, env) {
    if (!s.name || !s.step || !s.init || !s.cond || s.cond.k !== 'bin' || !['<', '<=', '>', '>='].includes(s.cond.op))
      return null;
    const FLIP = { '<': '>', '<=': '>=', '>': '<', '>=': '<=' };
    let op = s.cond.op;
    let B = null;
    if (s.cond.l.k === 'id' && s.cond.l.v === s.name) B = s.cond.r;
    else if (s.cond.r.k === 'id' && s.cond.r.v === s.name) {
      B = s.cond.l;
      op = FLIP[op];
    }
    if (!B) return null;
    const up = s.step > 0;
    if (up !== (op === '<' || op === '<=')) return null;
    // Variables affectées dans le corps : ni le compteur ni la borne ne doivent en faire partie
    const assigned = new Set();
    const used = new Set();
    const walk = x => {
      if (Array.isArray(x)) return x.forEach(walk);
      if (!x || typeof x !== 'object') return;
      if (x.k === 'set' && x.target.k === 'id') assigned.add(x.target.v);
      if (x.k === 'let' || x.k === 'for' || x.k === 'forIdx' || x.k === 'forCount') assigned.add(x.name);
      Object.values(x).forEach(walk);
    };
    walk(s.body);
    const ids = x => {
      if (Array.isArray(x)) return x.forEach(ids);
      if (!x || typeof x !== 'object') return;
      if (x.k === 'id') used.add(x.v);
      if (x.k === 'mcall' || x.k === 'call') used.add('#call');
      Object.values(x).forEach(ids);
    };
    ids(B);
    if (
      assigned.has(s.name) ||
      (used.has('#call') &&
        /"k":"mcall","obj":\{"k":"id","v":"[^"]*"\},"name":"(add|remove|put|clear|addAll)"/.test(
          JSON.stringify(s.body)
        ))
    )
      return null;
    for (const v of used) if (assigned.has(v)) return null;
    const a0 = this.plTmp(this.plCast('int', { c: `p_${s.name}`, t: env.locals.get(s.name) || 'any' }).c);
    const b = this.plTmp(this.plCast('int', this.plExpr(B, env)).c);
    const k = Math.abs(s.step);
    const A = `int!(${a0.c})`;
    const Bc = `int!(${b.c})`;
    const n =
      op === '<'
        ? `if ${Bc} > ${A} { to_int(ceil((${Bc} - ${A}) / ${k})) } else { 0 }`
        : op === '<='
          ? `if ${Bc} >= ${A} { to_int(floor((${Bc} - ${A}) / ${k})) + 1 } else { 0 }`
          : op === '>'
            ? `if ${A} > ${Bc} { to_int(ceil((${A} - ${Bc}) / ${k})) } else { 0 }`
            : `if ${A} >= ${Bc} { to_int(floor((${A} - ${Bc}) / ${k})) + 1 } else { 0 }`;
    const cnt = this.plTmp(`if is_integer(${a0.c}) && is_integer(${b.c}) { ${n} } else { 0 }`, 'int');
    return { cnt: cnt.c, a0: a0.c };
  },
  // Boucle for à trois clauses ou while : un nombre de tours connu à l’entrée quand c’est possible, sinon au plus
  // LOOP_MAX tours ; une boucle qui tournerait davantage fait échouer le processeur au lieu de s’arrêter en silence
  plCountLoop(s, env) {
    if (!env.canFail)
      throw new Error(fr`boucle for à compteur ou while non prise en charge hors d’un script de processeur`);
    const name = s.name;
    if (s.init) {
      if (s.init.decl) this.plStmtInner({ k: 'let', name, v: s.init.v }, env);
      else this.plAssign({ k: 'id', v: name }, this.plExpr(s.init.v, env), env);
    }
    if (name) env.locals.set(name, 'any');
    const trip = this.plTripCount(s, env);
    if (trip) env.locals.set(name, 'int');
    env.loops = env.loops || [];
    const loop = { brk: this.tmp('brk'), cnt: this.tmp('cnt') };
    const rng = this.plRng(LOOP_MAX);
    this.emit(`${loop.brk} = false`);
    if (trip)
      this.emit(
        `if ${trip.cnt} > ${LOOP_MAX} { fail = ${vq(fr`boucle de plus de ${LOOP_MAX} tours : non traduite au-delà`)} }`
      );
    const k = this.tmp('_k');
    this.open(`for_each(chunks(${trip ? `truncate(${rng}, ${trip.cnt})` : rng}, 1)) -> |${k}, _c|`);
    this.emit(`${loop.cnt} = false`);
    env.loops.push(loop);
    const mk = this.plMark(env);
    this.open(`if !${loop.brk}`);
    if (trip) {
      this.emit(`p_${name} = int!(${trip.a0}) + ${k} * ${s.step}`);
      this.plStmt(s.body, env);
    } else {
      const c = s.cond ? this.plExpr(s.cond, env) : { c: 'true', t: 'bool' };
      this.open(`if !${this.plBool(c)}`);
      this.emit(`${loop.brk} = true`);
      this.close('} else {');
      this.ind++;
      this.plStmt(s.body, env);
      // Le pas s’applique après un continue, pas après un break ou un return
      if (s.step) {
        this.open(`if !${loop.brk}`);
        this.plAssign(
          { k: 'id', v: name },
          this.plTmp(this.plNum('+', { c: `p_${name}`, t: 'any' }, { c: String(s.step), t: 'int' })),
          env
        );
        this.close();
      }
      this.close();
    }
    this.close();
    env.loops.pop();
    this.plMerge(
      env,
      mk,
      [
        { st: this.plRestore(env, mk), v: 0 },
        { st: mk.o, v: 0 }
      ],
      null
    );
    this.close();
    if (trip && s.init && !s.init.decl) this.emit(`p_${name} = int!(${trip.a0}) + ${trip.cnt} * ${s.step}`);
    if (!trip)
      this.emit(`if !${loop.brk} { fail = ${vq(fr`boucle de plus de ${LOOP_MAX} tours : non traduite au-delà`)} }`);
  },
  // Tri par insertion (VRL n’a pas de tri) : stable, comme Collections.sort. key(x) donne la clé comparée ; une liste
  // qui mêle textes et nombres laisse ok à false (ClassCastException en Java)
  plSortStmt(listAst, cmp, env) {
    let desc = false;
    let keyOf = null;
    if (cmp) {
      // Comparateur (a, b) -> f(a).compareTo(f(b)) : tri selon la clé f ; (a, b) -> f(b).compareTo(f(a)) : ordre inverse
      const bad = () =>
        new Error(fr`tri : seul un comparateur « (a, b) -> clé(a).compareTo(clé(b)) » est pris en charge`);
      if (
        cmp.k === 'mcall' &&
        cmp.obj.k === 'id' &&
        cmp.obj.v === 'Collections' &&
        cmp.name === 'reverseOrder' &&
        !cmp.args.length
      )
        desc = true;
      else {
        if (cmp.k !== 'lambda' || cmp.params.length !== 2 || cmp.body.length !== 1) throw bad();
        const b0 = cmp.body[0];
        const ex = b0.k === 'expr' ? b0.e : b0.k === 'ret' ? b0.v : null;
        if (!ex || ex.k !== 'mcall' || ex.name !== 'compareTo' || ex.args.length !== 1) throw bad();
        const [pa, pb] = cmp.params;
        const ren = (x, from, to) =>
          JSON.parse(JSON.stringify(x).split(`{"k":"id","v":"${from}"}`).join(`{"k":"id","v":"${to}"}`));
        const refs = (x, n) => JSON.stringify(x).includes(`{"k":"id","v":"${n}"}`);
        let keyAst;
        if (JSON.stringify(ren(ex.obj, pa, pb)) === JSON.stringify(ex.args[0]) && !refs(ex.obj, pb)) keyAst = ex.obj;
        else if (JSON.stringify(ren(ex.obj, pb, pa)) === JSON.stringify(ex.args[0]) && !refs(ex.obj, pa)) {
          keyAst = ren(ex.obj, pb, pa);
          desc = true;
        } else throw bad();
        if (!(keyAst.k === 'id' && keyAst.v === pa)) {
          keyOf = v => {
            const prev = env.locals.get(pa);
            env.locals.set(pa, 'any');
            this.emit(`p_${pa} = ${v}`);
            const c = this.plTmp(this.plExpr(keyAst, env).c).c;
            if (prev === undefined) env.locals.delete(pa);
            else env.locals.set(pa, prev);
            return c;
          };
        }
      }
    }
    this.approx(
      fr`Painless : tri`,
      fr`Les textes sont comparés octet par octet (UTF-8) ; Java compare des unités UTF-16 : l’ordre ne diffère que pour les caractères au-delà de U+FFFF.`
    );
    const cur = this.plExpr(listAst, env);
    const r = this.plSortList(this.plA(cur), desc, keyOf);
    if (env.canFail)
      this.emit(fr`if !${r.ok} { fail = "tri d’une liste de valeurs non comparables (ClassCastException)" }`);
    return this.plAssign(listAst, { c: r.c, t: 'list' }, env, { mutation: true });
  },
  plSortList(arr, desc, key) {
    const out = this.tmp('p');
    const ok = this.tmp('ok');
    this.emit(`${out} = []`);
    this.emit(`${ok} = true`);
    const x = this.tmp('x');
    const y = this.tmp('y');
    this.open(`for_each(${arr}) -> |_i, ${x}|`);
    this.emit(`ins = false`);
    this.emit(`nxt = []`);
    const kx = key ? key(x) : x;
    this.open(`for_each(${out}) -> |_j, ${y}|`);
    this.open('if !ins');
    const ky = key ? key(y) : y;
    const [l, r] = desc ? [ky, kx] : [kx, ky];
    this.emit(
      `lt = if is_string(${l}) && is_string(${r}) { string!(${l}) < string!(${r}) } else if (is_integer(${l}) || is_float(${l})) && (is_integer(${r}) || is_float(${r})) { to_float!(${l}) < to_float!(${r}) } else { ${ok} = false; false }`
    );
    this.emit(`if lt { nxt = push(nxt, ${x}); ins = true }`);
    this.close();
    this.emit(`nxt = push(nxt, ${y})`);
    this.close();
    this.emit(`if !ins { nxt = push(nxt, ${x}) }`);
    this.emit(`${out} = nxt`);
    this.close();
    return { c: out, ok };
  },
  // Matcher gardé dans une variable : { s: texte, ms: correspondances, i: rang de la dernière, cur: groupes courants }
  plMatcherNew(name, reNode, sAst, env) {
    env.regex = true;
    const re = javaRe(reNode.v);
    const s = this.plTmp(this.plStr(this.plExpr(sAst, env)), 'str');
    this.emit(
      `p_${name} = { "s": ${s.c}, "ms": parse_regex_all(${s.c}, ${vraw(re, 'r')}, numeric_groups: true) ?? [], "i": -1, "cur": null }`
    );
    (env.matchers = env.matchers || new Map()).set(name, { re, depth: (env.loops || []).length, multi: false });
    env.locals.set(name, 'matcher');
  },
  plMatcherCall(name, method, args, env) {
    const m = env.matchers.get(name);
    const v = `p_${name}`;
    switch (method) {
      case 'matches':
        this.emit(
          `${v}.cur = parse_regex(string!(${v}.s), ${vraw(`^(?:${m.re})$`, 'r')}, numeric_groups: true) ?? null`
        );
        return { c: `(${v}.cur != null)`, t: 'bool' };
      case 'lookingAt':
        this.emit(
          `${v}.cur = parse_regex(string!(${v}.s), ${vraw(`^(?:${m.re})`, 'r')}, numeric_groups: true) ?? null`
        );
        return { c: `(${v}.cur != null)`, t: 'bool' };
      case 'find':
        if (args.length) throw new Error(fr`Matcher.find(début) non pris en charge`);
        if ((env.loops || []).length > m.depth) m.multi = true;
        this.emit(`${v}.i = int!(${v}.i) + 1`);
        this.emit(`${v}.cur = get!(${v}.ms, [${v}.i])`);
        return { c: `(${v}.cur != null)`, t: 'bool' };
      case 'group': {
        const g = !args.length
          ? '"0"'
          : args[0].k === 'num' && args[0].int
            ? vq(String(Number(args[0].v)))
            : args[0].k === 'str'
              ? vq(args[0].v)
              : null;
        if (!g) throw new Error(fr`Matcher.group avec un groupe calculé non pris en charge`);
        return { c: `(get(${v}.cur, [${g}]) ?? null)`, t: 'any' };
      }
      case 'groupCount':
        return { c: `(length(object(${v}.cur) ?? {}) - 1)`, t: 'any' };
      case 'start':
      case 'end': {
        // Début de la première correspondance : le plus court préfixe suivi du motif (recherche la plus à gauche, comme Java)
        if (args.length) throw new Error(fr`Matcher.${method}(groupe) non pris en charge`);
        if (m.multi) throw new Error(fr`Matcher.${method}() après plusieurs find() non pris en charge`);
        const pre = this.plTmp(
          `strlen(string(get(parse_regex(string!(${v}.s), ${vraw(`^(?s)(?P<pre_>.*?)(?:${m.re})`, 'r')}) ?? {}, ["pre_"]) ?? null) ?? "")`,
          'int'
        );
        if (method === 'start') return pre;
        return this.plTmp(`${pre.c} + strlen(string(get(${v}.cur, ["0"]) ?? null) ?? "")`, 'int');
      }
    }
    throw new Error(fr`Matcher.${method} non pris en charge`);
  },
  // String.format : %s, %d, %x, %X, avec remplissage par des zéros ou des espaces (%05d, %08X, %3s), %%
  plFormat(fmt, args) {
    const parts = [];
    let k = 0;
    const re = /%(0?)(\d*)([sdxX%])/g;
    let last = 0;
    let m;
    while ((m = re.exec(fmt))) {
      if (m.index > last) parts.push(vq(fmt.slice(last, m.index)));
      last = re.lastIndex;
      if (m[3] === '%') {
        parts.push('"%"');
        continue;
      }
      const a = args[k++];
      if (!a) throw new Error(fr`String.format : argument manquant`);
      let v;
      if (m[3] === 's') v = this.plStr(a);
      else {
        const n = this.plTmp(this.plCast('int', a).c);
        v =
          m[3] === 'd'
            ? this.plTmp(`if is_integer(${n.c}) { to_string(int!(${n.c})) } else { "" }`, 'str').c
            : this.plTmp(
                `if is_integer(${n.c}) { ${m[3] === 'X' ? 'upcase' : 'downcase'}(format_int!(int!(${n.c}), 16)) } else { "" }`,
                'str'
              ).c;
      }
      if (m[2]) {
        const w = Number(m[2]);
        const pad = (m[1] === '0' ? '0' : ' ').repeat(w);
        v = this.plTmp(`if strlen(${v}) < ${w} { slice!(${vq(pad)} + ${v}, strlen(${v})) } else { ${v} }`, 'str').c;
      }
      parts.push(v);
    }
    if (/%[^sdxX%]/.test(fmt.replace(/%(0?)(\d*)([sdxX%])/g, '')))
      throw new Error(fr`String.format : format non pris en charge`);
    if (last < fmt.length) parts.push(vq(fmt.slice(last)));
    return { c: parts.length ? `(${parts.join(' + ')})` : '""', t: 'str' };
  },
  // String.split / Pattern.split de Java : les éléments vides de fin disparaissent ; un texte vide donne [""]
  plJavaSplit(sCode, sepCode) {
    const parts = this.plTmp(`split(${sCode}, ${sepCode})`, 'list');
    const last = this.tmp('p');
    this.emit(`${last} = -1`);
    this.emit(`for_each(${parts.c}) -> |_i, _x| { if _x != "" { ${last} = _i } }`);
    return this.plTmp(`if ${sCode} == "" { [""] } else { slice(${parts.c}, 0, ${last} + 1) ?? [] }`, 'list');
  },
  // Flux Java (stream()) : traités comme des listes ; filter, map, collect, anyMatch… deviennent des boucles
  plStreamCall(e, env, r) {
    const name = e.name;
    const lam = e.args[0];
    const each = fn => {
      if (!lam || lam.k !== 'lambda' || lam.params.length !== 1)
        throw new Error(fr`${name} : lambda à un paramètre attendue`);
      const n = lam.params[0];
      const prev = env.locals.get(n);
      env.locals.set(n, 'any');
      const src = this.plA(r);
      const x = this.tmp('x');
      const res = fn('start');
      this.open(`for_each(${src}) -> |_i, ${x}|`);
      this.emit(`p_${n} = ${x}`);
      const val = this.plLambdaValue(lam, env);
      fn('body', val, x);
      this.close();
      if (prev === undefined) env.locals.delete(n);
      else env.locals.set(n, prev);
      return res;
    };
    switch (name) {
      case 'filter': {
        let out;
        each((ph, val, x) => {
          if (ph === 'start') {
            out = this.tmp('p');
            this.emit(`${out} = []`);
            return out;
          }
          this.emit(`if ${this.plBool(val)} { ${out} = push(${out}, ${x}) }`);
        });
        return { c: out, t: 'list' };
      }
      case 'map': {
        let out;
        each((ph, val) => {
          if (ph === 'start') {
            out = this.tmp('p');
            this.emit(`${out} = []`);
            return out;
          }
          this.emit(`${out} = push(${out}, ${val.c})`);
        });
        return { c: out, t: 'list' };
      }
      case 'anyMatch':
      case 'allMatch':
      case 'noneMatch': {
        let out;
        each((ph, val) => {
          if (ph === 'start') {
            out = this.tmp('p');
            this.emit(`${out} = ${name === 'anyMatch' ? 'false' : 'true'}`);
            return out;
          }
          if (name === 'anyMatch') this.emit(`if ${this.plBool(val)} { ${out} = true }`);
          else if (name === 'allMatch') this.emit(`if !${this.plBool(val)} { ${out} = false }`);
          else this.emit(`if ${this.plBool(val)} { ${out} = false }`);
        });
        return { c: out, t: 'bool' };
      }
      case 'collect': {
        const c = e.args[0];
        if (c && c.k === 'mcall' && c.obj.k === 'id' && c.obj.v === 'Collectors') {
          if (c.name === 'toList' || c.name === 'toCollection') return { c: this.plA(r), t: 'list' };
          if (c.name === 'toSet') return { c: `unique(${this.plA(r)})`, t: 'list' };
          if (c.name === 'joining')
            return this.plTmp(
              `join!(map_values(${this.plA(r)}) -> |x| { ${jstrOf('x')} }, ${c.args.length ? this.plStr(this.plExpr(c.args[0], env)) : '""'})`,
              'str'
            );
        }
        throw new Error(fr`collect : seuls Collectors.toList, toSet et joining sont pris en charge`);
      }
      case 'toList':
        return { c: this.plA(r), t: 'list' };
      case 'distinct':
        return { c: `unique(${this.plA(r)})`, t: 'list' };
      case 'count':
        return { c: `length(${this.plA(r)})`, t: 'int' };
      case 'limit':
        return { c: `(slice(${this.plA(r)}, 0, ${this.plExpr(e.args[0], env).c}) ?? [])`, t: 'list' };
      case 'skip':
        return { c: `(slice(${this.plA(r)}, ${this.plExpr(e.args[0], env).c}) ?? [])`, t: 'list' };
      case 'findFirst':
      case 'findAny':
        return { c: this.plTmp(`get!(${this.plA(r)}, [0])`).c, t: 'any', opt: true };
      case 'sorted':
        if (!e.args.length) return { c: this.plSortList(this.plA(r), false, null).c, t: 'list' };
        break;
    }
    throw new Error(fr`stream().${name} non pris en charge`);
  },
  // Une grande table de paramètres est rangée sans son type : VRL recopie le type exact de chaque variable à chaque if,
  // et une table de correspondance de vingt kilo-octets rendait la compilation interminable
  plParams(params) {
    const v = this.valueSource(params);
    return v.length > 1000 ? `object!(get!({ "v": ${v} }, ["v"]))` : v;
  },
  plStmts(list, env) {
    for (const s of list) this.plStmt(s, env);
  },
  /*
   * Après un return, un break ou un continue possibles, les instructions suivantes sont gardées par leur drapeau. Une
   * instruction déjà sous ce garde, sans return, break ni continue écrit depuis, n’est pas gardée une seconde fois :
   * le temps de compilation de Vector double à chaque niveau d’imbrication (auditd : six minutes, contre une seconde).
   */
  plStmt(s, env) {
    const g = [];
    if (env.retVar && env.retPossible) g.push(`!${env.retVar}`);
    const loop = env.loops && env.loops[env.loops.length - 1];
    if (loop && loop.brkPossible) g.push(`!${loop.brk}`);
    if (loop && loop.cntPossible) g.push(`!${loop.cnt}`);
    const held = env.held;
    if (held && held.stops === this.stops && g.every(x => held.g.includes(x))) return this.plStmtInner(s, env);
    if (g.length && s.k === 'let') this.emit(`p_${s.name} = null`);
    if (g.length && s.k !== 'nop') {
      this.open(`if ${g.join(' && ')}`);
      env.held = { g, stops: this.stops };
      this.plStmtInner(s, env);
      env.held = held;
      this.close();
      if (s.k === 'let') env.locals.set(s.name, 'any');
    } else this.plStmtInner(s, env);
  },
  // origin(iv) : origine de la variable de boucle (référence vers l’élément parcouru), selon le nom de l’indice VRL
  plLoop(s, env, listCode, idx, guard, origin) {
    env.loops = env.loops || [];
    const loop = { brk: this.tmp('brk'), cnt: this.tmp('cnt') };
    const prev = env.locals.get(s.name);
    env.locals.set(s.name, idx ? 'int' : 'any');
    const iv = this.tmp('_i');
    this.emit(`${loop.brk} = false`);
    this.open(`for_each(${listCode}) -> |${idx ? `p_${s.name}, _v` : `${iv}, p_${s.name}`}|`);
    this.emit(`${loop.cnt} = false`);
    const mk = this.plMark(env);
    if (origin) this.plBind(s.name, origin(iv), env);
    env.loops.push(loop);
    const gl = this.lines.length;
    const h0 = this.hoisted || 0;
    this.open(`if !${loop.brk}${guard ? ` && ${guard}` : ''}`);
    this.plStmt(s.body, env);
    this.close();
    // Ni break ni return dans le corps : le garde ne sert à rien et chaque bloc imbriqué coûte cher à compiler.
    // Les lignes hissées en tête du script entre-temps décalent l’indice du garde.
    if (!guard && !loop.brkPossible) this.unwrap(gl + (this.hoisted || 0) - h0);
    env.loops.pop();
    this.plMerge(
      env,
      mk,
      [
        { st: this.plRestore(env, mk), v: 0 },
        { st: mk.o, v: 0 }
      ],
      null
    );
    this.close();
    this.plUnbind(s.name, env);
    if (prev === undefined) env.locals.delete(s.name);
    else env.locals.set(s.name, prev);
  },
  plStmtInner(s, env) {
    switch (s.k) {
      case 'nop':
        return;
      case 'block':
        return this.plStmts(s.body, env);
      case 'let': {
        // Pattern.compile('…') ou /…/ : l’expression régulière est retenue, pas calculée
        let sv = s.v;
        if (
          sv &&
          sv.k === 'mcall' &&
          sv.name === 'compile' &&
          sv.obj.k === 'id' &&
          sv.obj.v === 'Pattern' &&
          sv.args.length === 1 &&
          sv.args[0].k === 'str'
        )
          sv = { k: 're', v: sv.args[0].v };
        if (sv && sv.k === 're') {
          (env.reLocals = env.reLocals || new Map()).set(s.name, sv);
          env.locals.set(s.name, 're');
          return;
        }
        if (sv && sv.k === 'mcall' && sv.name === 'matcher' && sv.args.length === 1) {
          const ro =
            sv.obj.k === 're'
              ? sv.obj
              : sv.obj.k === 'id' && env.reLocals && env.reLocals.get(sv.obj.v)
                ? env.reLocals.get(sv.obj.v)
                : sv.obj.k === 'mcall' &&
                    sv.obj.name === 'compile' &&
                    sv.obj.obj.k === 'id' &&
                    sv.obj.obj.v === 'Pattern' &&
                    sv.obj.args.length === 1 &&
                    sv.obj.args[0].k === 'str'
                  ? { k: 're', v: sv.obj.args[0].v }
                  : null;
          if (ro) return this.plMatcherNew(s.name, ro, sv.args[0], env);
        }
        if (sv && sv.k === 'sbnew') (env.sbs = env.sbs || new Set()).add(s.name);
        if (sv && sv.k === 'list' && sv.set) (env.sets = env.sets || new Set()).add(s.name);
        const v = s.v ? this.plExpr(s.v, env) : { c: 'null', t: 'null' };
        env.locals.set(
          s.name,
          v.t === 'null' ? 'any' : v.t
        ); /* null d’un type opaque : VRL ne doit pas déduire « null » pour une variable que la boucle réaffecte */
        this.emit(`p_${s.name} = ${v.t === 'null' ? 'parse_json!("null")' : v.c}`);
        // def x = ctx.a : x désigne le même objet que ctx.a ; ses modifications y seront recopiées
        this.plUnbind(s.name, env);
        if (s.v && !PL_SCALAR.has(v.t)) {
          const lv = this.plLv(s.v, env);
          if (lv) this.plBind(s.name, lv, env);
        }
        return;
      }
      case 'set': {
        const v = this.plExpr(s.v, env);
        let lv = s.target.k === 'id' && s.v.k !== 'bin' && !PL_SCALAR.has(v.t) ? this.plLv(s.v, env) : null;
        // x = x.get('a') : la nouvelle origine se calcule sur l’ancienne, avant que x ne change
        let derived = null;
        if (lv && this.plDesc(lv).root === s.target.v) {
          const old = this.plOrigin(s.target.v, env);
          const name = s.target.v;
          const own = lv;
          const literal =
            !JSON.stringify(own).includes('"k":"id","v":"') ||
            !JSON.stringify(own).replace(`"k":"id","v":"${name}"`, '').includes('"k":"id"');
          derived = !old
            ? null
            : old.ambiguous || old.leaves.some(l => l.env !== env && !literal)
              ? { ambiguous: true }
              : { leaves: old.leaves.map(l => ({ conds: l.conds, lv: rebaseLv(own, name, l.lv), env: l.env })) };
          lv = null;
        }
        this.plAssign(s.target, v, env);
        if (derived) (env.origins = env.origins || new Map()).set(s.target.v, derived);
        else if (lv) this.plBind(s.target.v, lv, env);
        return;
      }
      case 'if': {
        const c = this.plExpr(s.c, env);
        const at = this.lines.length;
        const ind0 = this.ind;
        const h0 = this.hoisted || 0;
        this.open(`if ${this.plBool(c)}`);
        const before = env.retPossible;
        // Une variable rattachée à un autre objet dans une branche : un indicateur retient la branche suivie
        const mk = this.plMark(env);
        const flag = this.tmp('al');
        let used = false;
        const differs = st => [...mk.l].some(k => st.get(k) !== mk.o.get(k));
        this.plStmt(s.th, env);
        const e1 = env.origins || new Map();
        const f1 = differs(e1);
        if (f1) {
          this.emit(`${flag} = 1`);
          used = true;
        }
        this.plRestore(env, mk);
        let e2 = mk.o;
        let f2 = false;
        if (s.el) {
          this.close('} else {');
          this.ind++;
          this.plStmt(s.el, env);
          e2 = env.origins || new Map();
          f2 = differs(e2) || f1;
          if (f2) {
            this.emit(`${flag} = 2`);
            used = true;
          }
          this.plRestore(env, mk);
        }
        // L’indicateur est déclaré en tête du script (une branche imbriquée le lit après la fin du bloc qui l’a posé) et
        // remis à zéro devant le if, à chaque passage (dans une boucle, le tour précédent ne doit pas compter)
        if (used) {
          const home = this.flagHome;
          if (home) {
            this.lines.splice(home.at, 0, '  '.repeat(home.ind) + `${flag} = 0`);
            this.hoisted = (this.hoisted || 0) + 1;
          }
          this.lines.splice(at + (this.hoisted || 0) - h0, 0, '  '.repeat(ind0) + `${flag} = 0`);
        }
        this.plMerge(
          env,
          mk,
          [
            { st: e1, v: f1 ? 1 : 0 },
            { st: e2, v: f2 ? 2 : 0 }
          ],
          used ? flag : null
        );
        this.close();
        if (env.retPossible && !before) env.retPossible = true;
        return;
      }
      case 'for':
      case 'forIdx': {
        const l = this.plExpr(s.list, env);
        // Une table parcourue (map.values(), keySet()) l’est comme une liste ; un ctx.a qui n’est pas une liste : aucun tour
        if (s.k === 'forIdx') {
          // for (int i = A; i < liste.length - K; i++) : les éléments d’indice A à longueur - K - 1 ; pour un texte, ses caractères
          const chars = x => `filter(split(${x}, "")) -> |_i, _c| { _c != "" }`;
          const src =
            l.t === 'list'
              ? this.plTmp(l.c, 'list').c
              : l.t === 'str'
                ? this.plTmp(chars(l.c), 'list').c
                : this.plTmp(
                    `if is_string(${l.c}) { ${chars(`string!(${l.c})`)} } else if is_array(${l.c}) { array!(${l.c}) } else { [] }`,
                    'list'
                  ).c;
          const guards = [];
          if (s.from > 0) guards.push(`p_${s.name} >= ${s.from}`);
          if (s.trim > 0) guards.push(`p_${s.name} < length(${src}) - ${s.trim}`);
          return this.plLoop(s, env, src, true, guards.join(' && '));
        }
        // Variable de boucle : référence vers l’élément (liste, values() d’une table, entrySet())
        const L = s.list;
        if (L.k === 'mcall' && L.name === 'values' && !L.args.length) {
          const mlv = this.plLv(L.obj, env);
          if (mlv) {
            const ks = this.plTmp(`keys(${this.plO(this.plExpr(L.obj, env))})`, 'list');
            return this.plLoop(s, env, this.plA(l), false, null, iv => ({
              k: 'index',
              obj: mlv,
              idx: { k: 'vrl', c: `string!(get!(${ks.c}, [${iv}]))`, t: 'str' }
            }));
          }
        }
        if (L.k === 'mcall' && L.name === 'entrySet' && !L.args.length) {
          const mlv = this.plLv(L.obj, env);
          if (mlv) {
            (env.entries = env.entries || new Map()).set(s.name, mlv);
          }
          return this.plLoop(s, env, this.plA(l), false);
        }
        const llv = L.k === 'mcall' ? null : this.plLv(L, env);
        return this.plLoop(
          s,
          env,
          this.plA(l),
          false,
          null,
          llv ? iv => ({ k: 'index', obj: llv, idx: { k: 'vrl', c: iv, t: 'int' } }) : null
        );
      }
      case 'forCount':
        return this.plCountLoop(s, env);
      case 'throw': {
        // throw : le script s’arrête et le processeur échoue avec le message de l’exception
        if (!env.canFail || !s.v || s.v.k !== 'exc') throw new Error(fr`throw non pris en charge ici`);
        const msg = s.v.args.length ? this.plStr(this.plExpr(s.v.args[0], env)) : '""';
        this.emit(`fail = ${msg}`);
        this.emit(`${env.retVar} = true`);
        this.stops = (this.stops || 0) + 1;
        env.retPossible = true;
        for (const loop of env.loops || []) {
          this.emit(`${loop.brk} = true`);
          loop.brkPossible = true;
        }
        return;
      }
      case 'try': {
        this.approx(
          fr`Painless : try/catch`,
          fr`Le bloc try est traduit, pas le catch : là où Painless lèverait une exception (conversion impossible, valeur nulle), la traduction donne une valeur nulle et continue.`
        );
        this.plStmts(s.body, env);
        this.plStmts(s.fin, env);
        return;
      }
      case 'break':
      case 'continue': {
        const loop = env.loops && env.loops[env.loops.length - 1];
        if (!loop) throw new Error(fr`${s.k} hors d’une boucle`);
        this.emit(`${s.k === 'break' ? loop.brk : loop.cnt} = true`);
        this.stops = (this.stops || 0) + 1;
        if (s.k === 'break') loop.brkPossible = true;
        else loop.cntPossible = true;
        return;
      }
      case 'ret': {
        if (env.res || env.cond) {
          const v = s.v ? this.plExpr(s.v, env) : { c: 'null', t: 'null' };
          this.emit(`${env.res || env.cond} = ${v.c}`);
        }
        this.emit(`${env.retVar} = true`);
        this.stops = (this.stops || 0) + 1;
        env.retPossible = true;
        // Un return dans une boucle l’arrête, ainsi que les boucles qui l’entourent
        for (const loop of env.loops || []) {
          this.emit(`${loop.brk} = true`);
          loop.brkPossible = true;
        }
        return;
      }
      case 'expr': {
        const e = s.e;
        if (e.k === 'mcall' && ['append', 'insert', 'setLength', 'deleteCharAt', 'reverse'].includes(e.name)) {
          const chain = [];
          let b = e;
          while (b.k === 'mcall' && b.name === 'append' && b.args.length === 1) {
            chain.unshift(b.args[0]);
            b = b.obj;
          }
          if (b.k === 'id' && env.sbs && env.sbs.has(b.v)) {
            if (chain.length) {
              this.emit(
                `p_${b.v} = ${[`p_${b.v}`].concat(chain.map(x => this.plStr(this.plExpr(x, env)))).join(' + ')}`
              );
              return;
            }
          }
          if (e.obj.k === 'id' && env.sbs && env.sbs.has(e.obj.v)) {
            const v = `p_${e.obj.v}`;
            if (e.name === 'setLength' && e.args.length === 1 && e.args[0].k === 'num' && e.args[0].v === '0') {
              this.emit(`${v} = ""`);
              return;
            }
            if (e.name === 'insert' && e.args.length === 2 && e.args[0].k === 'num' && e.args[0].v === '0') {
              this.emit(`${v} = ${this.plStr(this.plExpr(e.args[1], env))} + ${v}`);
              return;
            }
            throw new Error(fr`StringBuilder.${e.name} non pris en charge`);
          }
        }
        // Collections.sort(l), Collections.sort(l, cmp), l.sort(null), l.sort((a, b) -> clé(a).compareTo(clé(b)))
        const sortCall =
          e.k === 'mcall' &&
          e.name === 'sort' &&
          (e.obj.k === 'id' && e.obj.v === 'Collections' && !env.locals.has('Collections')
            ? { list: e.args[0], cmp: e.args[1] || null }
            : e.args.length === 1
              ? { list: e.obj, cmp: e.args[0].k === 'null' ? null : e.args[0] }
              : null);
        if (sortCall && sortCall.list) return this.plSortStmt(sortCall.list, sortCall.cmp, env);
        // liste.set(i, v) : affectation de l’élément ; entry.setValue(v) : affectation dans la table parcourue
        if (e.k === 'mcall' && e.name === 'set' && e.args.length === 2)
          return this.plAssign({ k: 'index', obj: e.obj, idx: e.args[0] }, this.plExpr(e.args[1], env), env);
        if (
          e.k === 'mcall' &&
          e.name === 'setValue' &&
          e.args.length === 1 &&
          e.obj.k === 'id' &&
          env.entries &&
          env.entries.has(e.obj.v)
        ) {
          const v = this.plTmp(this.plExpr(e.args[0], env).c);
          this.emit(`p_${e.obj.v} = set!(p_${e.obj.v}, ["value"], ${v.c})`);
          return this.plAssign(this.plEntryLv(e.obj.v, env), v, env);
        }
        if (e.k === 'mcall' && e.name === 'forEach' && e.args.length === 1 && e.args[0].k === 'lambda')
          return this.plForEach(e, env);
        if (e.k === 'mcall' && e.name === 'removeIf' && e.args.length === 1 && e.args[0].k === 'lambda')
          return this.plRemoveIf(e, env);
        if (e.k === 'mcall' && ['add', 'put', 'remove', 'addAll', 'clear', 'putAll'].includes(e.name))
          return this.plMutate(e, env);
        if (env.cond && !env.res) {
          const v = this.plExpr(e, env);
          this.emit(`${env.cond} = ${v.c}`);
          return;
        }
        // Une expression sans effet (appel de méthode qui ne modifie rien) : évaluée pour rien en Painless
        this.plExpr(e, env);
        return;
      }
    }
    throw new Error(fr`instruction « ${s.k} » non prise en charge`);
  },
  // obj.forEach(x -> …) sur une liste, obj.forEach((k, v) -> …) sur une table : boucle sur place
  plForEach(e, env) {
    const lam = e.args[0];
    if (/"k":"(ret|break|continue)"/.test(JSON.stringify(lam.body)))
      throw new Error(fr`lambda avec return, break ou continue non prise en charge`);
    if (lam.params.length > 2) throw new Error(fr`lambda à plus de deux paramètres non prise en charge`);
    const o = this.plExpr(e.obj, env);
    const two = lam.params.length === 2;
    const src = two ? this.plO(o) : this.plA(o);
    const prev = lam.params.map(n => env.locals.get(n));
    lam.params.forEach((n, i) => env.locals.set(n, two && i === 0 ? 'str' : 'any'));
    const iv = this.tmp('_i');
    const olv = this.plLv(e.obj, env);
    const mk = this.plMark(env);
    this.open(`for_each(${src}) -> |${two ? `p_${lam.params[0]}, p_${lam.params[1]}` : `${iv}, p_${lam.params[0]}`}|`);
    if (olv)
      this.plBind(
        two ? lam.params[1] : lam.params[0],
        {
          k: 'index',
          obj: olv,
          idx: two ? { k: 'vrl', c: `p_${lam.params[0]}`, t: 'str' } : { k: 'vrl', c: iv, t: 'int' }
        },
        env
      );
    this.plStmts(lam.body, env);
    this.plMerge(
      env,
      mk,
      [
        { st: this.plRestore(env, mk), v: 0 },
        { st: mk.o, v: 0 }
      ],
      null
    );
    this.close();
    lam.params.forEach((n, i) => {
      this.plUnbind(n, env);
      if (prev[i] === undefined) env.locals.delete(n);
      else env.locals.set(n, prev[i]);
    });
  },
  // liste.removeIf(x -> condition) : la liste est reconstruite sans les éléments qui vérifient la condition
  // Condition d’une lambda : une expression, ou un bloc dont le return donne la valeur
  plLambdaValue(lam, env) {
    const b = lam.body;
    const single = b.length === 1 ? (b[0].k === 'expr' ? b[0].e : b[0].k === 'ret' ? b[0].v : null) : null;
    if (single) return this.plExpr(single, env);
    if (/"k":"(break|continue|throw)"/.test(JSON.stringify(b)))
      throw new Error(fr`lambda avec break, continue ou throw non prise en charge`);
    const sub = Object.assign({}, env, {
      res: this.tmp('res'),
      retVar: this.tmp('ret'),
      retPossible: false,
      loops: [],
      cond: undefined
    });
    this.emit(`${sub.res} = null`);
    this.emit(`${sub.retVar} = false`);
    this.plStmts(b, sub);
    if (sub.usesParams) env.usesParams = true;
    if (sub.unsafe) env.unsafe = true;
    return { c: sub.res, t: 'any' };
  },
  plRemoveIf(e, env) {
    const lam = e.args[0];
    if (lam.params.length !== 1) throw new Error(fr`removeIf : lambda à un paramètre attendue`);
    const cond = { k: 'lambdaValue', lam };
    const n = lam.params[0];
    const prev = env.locals.get(n);
    env.locals.set(n, 'any');
    const restore = () => {
      this.plUnbind(n, env);
      if (env.entries) env.entries.delete(n);
      if (prev === undefined) env.locals.delete(n);
      else env.locals.set(n, prev);
    };
    if (e.obj.k === 'mcall' && (e.obj.name === 'entrySet' || e.obj.name === 'values') && !e.obj.args.length) {
      // table.entrySet().removeIf(e -> …), table.values().removeIf(v -> …) : la table est reconstruite sans les entrées
      // qui vérifient la condition ; une valeur que la condition modifie (fonction qui la nettoie) est gardée modifiée
      const ent = e.obj.name === 'entrySet';
      const m = this.plExpr(e.obj.obj, env);
      const out = this.tmp('p');
      this.emit(`${out} = {}`);
      this.open(`for_each(${this.plO(m)}) -> |_k, _v|`);
      if (ent) {
        this.emit(`p_${n} = { "key": _k, "value": _v }`);
        (env.entries = env.entries || new Map()).set(n, {
          k: 'member',
          obj: { k: 'id', v: n },
          name: 'value',
          self: true
        });
      } else this.emit(`p_${n} = _v`);
      const c = this.plExpr(cond, env);
      this.emit(`if !${this.plBool(c)} { ${out} = set!(${out}, [_k], ${ent ? `p_${n}.value` : `p_${n}`}) }`);
      this.close();
      restore();
      return this.plAssign(e.obj.obj, { c: out, t: 'map' }, env, { mutation: true });
    }
    const cur = this.plExpr(e.obj, env);
    const out = this.tmp('p');
    this.emit(`${out} = []`);
    this.open(`for_each(${this.plA(cur)}) -> |_i, p_${n}|`);
    const c = this.plExpr(cond, env);
    this.emit(`if !${this.plBool(c)} { ${out} = push(${out}, p_${n}) }`);
    this.close();
    restore();
    this.plAssign(e.obj, { c: out, t: 'list' }, env, { mutation: true });
  },
  // opt.mutation : le contenu de la cible change (removeIf, tri), c’est toujours le même objet ; opt.wb : recopie d’une
  // variable vers son origine (opt.wb est le nom de la variable recopiée)
  plAssign(target, v, env, opt = {}) {
    // ctx tout entier modifié par référence (handleMap(ctx)) : la copie redevient le document
    if (target.k === 'id' && target.v === 'ctx') {
      if (!(opt.wb || opt.mutation)) throw new Error(fr`ctx ne peut pas être remplacé`);
      this.emit(`if is_object(${v.c}) { . = object!(${v.c}) }`);
      this.plEvent({ root: 'ctx', segs: [] }, 'wb', env, opt.wb);
      return;
    }
    const path = this.plPath(target);
    if (path) {
      if (path.unsafe) env.unsafe = true;
      this.set(this.plRef(path.segs), v.c);
      this.plEvent({ root: 'ctx', segs: path.segs }, opt.wb || opt.mutation ? 'wb' : 'replace', env, opt.wb);
      return;
    }
    if (target.k === 'id') {
      if (target.v === 'ctx') throw new Error(fr`ctx ne peut pas être remplacé`);
      // Un type n’est gardé que si chaque valeur affectée le respecte : sinon la variable devient inconnue (« any »)
      if (!env.locals.has(target.v)) env.locals.set(target.v, v.t === 'null' ? 'any' : v.t);
      else if (env.locals.get(target.v) !== v.t) env.locals.set(target.v, 'any');
      this.emit(`p_${target.v} = ${v.c}`);
      if (opt.mutation || opt.wb) return this.plLocalMutated(target.v, env, [], opt.wb, true);
      // x = autre chose : x ne désigne plus le même objet ; ce qui désignait une partie de l’ancien objet s’en détache
      this.plUnbind(target.v, env);
      this.plEvent({ root: target.v, segs: [] }, 'replace', env, null);
      return;
    }
    let y = target;
    const parts = [];
    const desc = [];
    while (y.k === 'member' || y.k === 'index') {
      if (y.k === 'member') {
        parts.unshift(vq(y.name));
        desc.unshift(y.name);
      } else if (y.idx.k === 'num' && y.idx.int) {
        parts.unshift(String(Number(y.idx.v)));
        desc.unshift(Number(y.idx.v));
      } else if (y.idx.k === 'str') {
        parts.unshift(vq(y.idx.v));
        desc.unshift(y.idx.v);
      } else {
        const iv = this.plExpr(y.idx, env);
        parts.unshift(iv.t === 'int' ? iv.c : this.plStr(iv));
        desc.unshift('*');
      }
      y = y.obj;
    }
    if (y.k === 'cast') return this.plAssign(rebase(target, y.e), v, env, opt);
    // ctx.a[clé] = v avec une clé calculée : chemin construit à l’exécution
    if (y.k === 'id' && y.v === 'ctx' && parts.length) {
      if (INGEST_META.some(m => parts[0] === vq(m)))
        throw new Error(fr`affectation à une métadonnée par une clé calculée non prise en charge`);
      env.unsafe = true;
      this.emit(`. = set!(., [${parts.join(', ')}], ${v.c})`);
      this.plEvent({ root: 'ctx', segs: desc }, opt.wb || opt.mutation ? 'wb' : 'replace', env, opt.wb);
      return;
    }
    // Variable locale de type table ou liste : m.k = v, m['k'] = v, l[0] = v, m[clé] = v
    if (y.k === 'id' && env.locals.has(y.v) && parts.length) {
      this.emit(`p_${y.v} = set!(p_${y.v}, [${parts.join(', ')}], ${v.c})`);
      return this.plLocalMutated(y.v, env, desc, opt.wb, opt.mutation);
    }
    throw new Error(fr`affectation non prise en charge`);
  },

  /* ---------- Références ----------
   * Une variable Painless désigne un objet ; la traduction en tient une copie. Chaque variable qui désigne une partie
   * d’un autre objet (ctx.a, x.get('b'), l[i], un argument de fonction, l’élément d’une boucle) garde son origine :
   * modifier la variable recopie sa valeur vers l’origine, de proche en proche jusqu’à ctx ; modifier l’origine relit
   * les variables qui en désignent une partie ; réaffecter la variable, ou remplacer son origine, la détache. */
  plLv(e, env) {
    switch (e.k) {
      case 'id':
        return e.v === 'ctx' || (env.locals.has(e.v) && env.locals.get(e.v) !== 're') ? e : null;
      case 'member': {
        const b = this.plLv(e.obj, env);
        return b ? { k: 'member', obj: b, name: e.name, safe: e.safe } : null;
      }
      case 'index': {
        const b = this.plLv(e.obj, env);
        return b ? { k: 'index', obj: b, idx: this.plFreeze(e.idx) } : null;
      }
      case 'cast':
        return this.plLv(e.e, env);
      case 'mcall':
        if (e.name === 'get' && e.args.length === 1) {
          const b = this.plLv(e.obj, env);
          return b ? { k: 'index', obj: b, idx: this.plFreeze(e.args[0]) } : null;
        }
        if (e.name === 'getValue' && !e.args.length && e.obj.k === 'id' && env.entries && env.entries.has(e.obj.v))
          return this.plEntryLv(e.obj.v, env);
        return null;
    }
    return null;
  },
  // Valeur d’une entrée de entrySet() : la case de la table parcourue (dans removeIf, la valeur de l’entrée elle-même)
  plEntryLv(name, env) {
    const m = env.entries.get(name);
    if (m.self) return m;
    return { k: 'index', obj: m, idx: { k: 'vrl', c: `string!(p_${name}.key)`, t: 'str' } };
  },
  // Une clé calculée est réévaluée au moment de la recopie (une variable VRL créée dans un bloc n’existe plus à sa sortie)
  plFreeze(idx) {
    return idx;
  },
  // Les origines créées dans un bloc (branche de if, corps de boucle, lambda) disparaissent avec lui, comme ses variables
  // Une variable rattachée autrement selon la branche suivie (ou selon que la boucle a tourné) devient « ambiguë » :
  // la modifier ensuite est refusé plutôt que recopié au mauvais endroit
  plMark(env) {
    return { o: new Map(env.origins || []), e: new Map(env.entries || []), l: new Set(env.locals.keys()) };
  },
  plRestore(env, m) {
    const end = env.origins || new Map();
    env.origins = new Map(m.o);
    env.entries = new Map(m.e);
    return end;
  },
  plMerge(env, m, ends, flag) {
    for (const k of m.l) {
      const before = m.o.get(k);
      if (ends.every(x => x.st.get(k) === before)) continue;
      if (!flag || ends.some(x => x.st.get(k) && x.st.get(k).ambiguous)) {
        env.origins.set(k, { ambiguous: true });
        continue;
      }
      const seen = new Set();
      const leaves = [];
      for (const x of ends) {
        if (seen.has(x.v)) continue;
        seen.add(x.v);
        const o = x.st.get(k);
        if (!o) continue;
        for (const l of o.leaves) leaves.push({ conds: l.conds.concat([[flag, x.v]]), lv: l.lv, env: l.env });
      }
      if (leaves.length) env.origins.set(k, { leaves });
      else env.origins.delete(k);
    }
  },
  // Code émis sous les conditions d’une origine (indicateurs de branche)
  plUnder(conds, fn) {
    if (!conds.length) return fn();
    this.open(`if ${conds.map(([f, v]) => `${f} == ${v}`).join(' && ')}`);
    fn();
    this.close();
  },
  plBind(name, lv, env) {
    if (lv.k === 'id' && lv.v === name) return;
    (env.origins = env.origins || new Map()).set(name, { leaves: [{ conds: [], lv, env }] });
  },
  plUnbind(name, env) {
    if (env.origins) env.origins.delete(name);
  },
  plOrigin(name, env) {
    for (let e = env; e; e = e.parent) if (e.origins && e.origins.has(name)) return e.origins.get(name);
    return null;
  },
  // Racine (ctx ou une variable) et cases d’une origine ; « * » pour une clé calculée
  plDesc(lv) {
    const segs = [];
    let x = lv;
    while (x.k === 'member' || x.k === 'index') {
      segs.unshift(
        x.k === 'member' ? x.name : x.idx.k === 'str' ? x.idx.v : x.idx.k === 'num' && x.idx.int ? Number(x.idx.v) : '*'
      );
      x = x.obj;
    }
    return { root: x.v === 'ctx' ? 'ctx' : x.v, segs };
  },
  // La case (racine, segs) vient de changer. 'replace' (une autre valeur) : ce qui désignait l’ancienne valeur ou une de
  // ses parties s’en détache, ce qui la contient est relu. 'wb' (même objet, contenu changé) : tout ce qui la touche est relu.
  plEvent(desc, kind, env, except) {
    const rel = (Q, P) => {
      for (let i = 0; i < Math.min(Q.length, P.length); i++) {
        if (Q[i] === '*' || P[i] === '*') return 'maybe';
        if (Q[i] !== P[i]) return 'none';
      }
      return Q.length === P.length ? 'eq' : Q.length > P.length ? 'under' : 'above';
    };
    for (let e = env; e; e = e.parent) {
      if (!e.origins) continue;
      for (const [name, o] of [...e.origins]) {
        if (name === except || o.ambiguous) continue;
        const keep = [];
        for (const leaf of o.leaves) {
          const Q = this.plDesc(leaf.lv);
          const r = Q.root !== desc.root ? 'none' : rel(Q.segs, desc.segs);
          if (r === 'none') {
            keep.push(leaf);
            continue;
          }
          if (kind === 'replace' && (r === 'eq' || r === 'under')) continue;
          keep.push(leaf);
          if (kind === 'replace' && r === 'maybe') continue;
          if (!e.locals.has(name)) continue;
          // Relue, la variable n’a plus de type connu de VRL
          this.plUnder(leaf.conds, () => this.emit(`p_${name} = ${this.plExpr(leaf.lv, leaf.env).c}`));
          e.locals.set(name, 'any');
        }
        if (keep.length !== o.leaves.length) {
          if (keep.length) e.origins.set(name, { leaves: keep });
          else e.origins.delete(name);
        }
      }
    }
  },
  // La variable name (ou sa partie segs) vient d’être modifiée : recopie vers son origine
  plLocalMutated(name, env, segs, except, whole) {
    this.plEvent({ root: name, segs }, except || whole ? 'wb' : 'replace', env, except);
    const o = this.plOrigin(name, env);
    if (!o) return;
    if (o.ambiguous)
      throw new Error(
        fr`la variable « ${name.replace(/_f\d+$/, '')} » désigne un objet différent selon le chemin suivi : la modifier n’est pas pris en charge`
      );
    this.wbDepth = (this.wbDepth || 0) + 1;
    if (this.wbDepth > 64) throw new Error(fr`chaîne de références trop longue`);
    try {
      for (const leaf of o.leaves)
        this.plUnder(leaf.conds, () =>
          this.plAssign(leaf.lv, { c: `p_${name}`, t: env.locals.get(name) || 'any' }, leaf.env, { wb: name })
        );
    } finally {
      this.wbDepth--;
    }
  },
  // Appel d’une fonction déclarée dans le script : son corps est recopié sur place, variables renommées
  plInline(e, env) {
    const fn = env.fns && env.fns.get(e.name);
    if (!fn) throw new Error(fr`fonction « ${e.name} » non prise en charge`);
    plRecursion(env.fns);
    // Entrée dans un groupe de fonctions récursives (une fonction qui s’appelle, ou plusieurs qui s’appellent entre elles) :
    // on garde le plus grand nombre de niveaux dont la copie reste de taille raisonnable
    const g = fn.group;
    if (g && !(env.stack || []).some(n => env.fns.get(n).group === g)) {
      if (!env.canFail)
        throw new Error(fr`fonction « ${e.name} » récursive : non prise en charge hors d’un script de processeur`);
      const start0 = this.lines.length;
      const ind = this.ind;
      const outer = this.inlineBudget;
      const h0 = this.hoisted || 0;
      // Les indicateurs déclarés en tête du script décalent le début de la copie
      const startNow = () => start0 + (this.hoisted || 0) - h0;
      // Moins de trois niveaux, la plupart des documents réels seraient refusés : mieux vaut « à reprendre »
      for (let d = g.sites <= 1 ? 5 : 4; d >= REC_MIN; d--) {
        g.limit = d;
        const start = startNow();
        // Budget de la copie : le plafond par groupe, et ce qui reste du plafond du script (plusieurs appels se cumulent)
        const max = Math.min(INLINE_LINES, Math.max(200, SCRIPT_INLINE_LINES - (this.inlineUsed || 0)));
        this.inlineBudget = { start, max, ind0: ind };
        try {
          const r = this.plInline1(e, env);
          const used = this.lines.length - startNow();
          const nest = this.nestSince(startNow(), ind);
          // Les copies très imbriquées coûtent le plus à compiler : au-delà de quatre dans un script, la borne se resserre
          const nestMax = (this.deepUsed || 0) >= 4 ? INLINE_NEST_MANY : INLINE_NEST;
          if (used <= max && nest <= nestMax) {
            this.inlineBudget = outer;
            this.inlineUsed = (this.inlineUsed || 0) + used;
            if (nest > INLINE_NEST_MANY) this.deepUsed = (this.deepUsed || 0) + 1;
            return r;
          }
        } catch (err) {
          if (!(err instanceof InlineTooBig)) {
            this.inlineBudget = outer;
            throw err;
          }
        }
        this.lines.length = startNow();
        this.ind = ind;
      }
      this.inlineBudget = outer;
      throw new Error(
        fr`fonction « ${e.name} » récursive : la recopier sur ${REC_MIN} niveaux dépasse ce que Vector compile raisonnablement`
      );
    }
    return this.plInline1(e, env);
  },
  plInline1(e, env) {
    const fn = env.fns.get(e.name);
    if (
      this.inlineBudget &&
      (this.lines.length - this.inlineBudget.start > this.inlineBudget.max + 200 ||
        this.ind - this.inlineBudget.ind0 > INLINE_NEST + 4)
    )
      throw new InlineTooBig();
    // Profondeur : nombre de fonctions du même groupe récursif déjà en cours de recopie
    const inStack = fn.group ? (env.stack || []).filter(x => env.fns.get(x).group === fn.group).length : 0;
    let terminal = !!env.terminal;
    let limitGuard = null;
    if (inStack > 0) {
      // Appel récursif : la fonction est recopiée sur un nombre borné de niveaux ; au-delà, un conteneur (table ou liste) fait
      // échouer le processeur, un texte ou un nombre passe par une dernière copie où tout nouvel appel récursif échoue.
      if (!env.canFail)
        throw new Error(fr`fonction « ${e.name} » récursive : non prise en charge hors d’un script de processeur`);
      const msg = fr`fonction ${e.name} : document plus profond que les ${fn.group.limit} niveaux traduits`;
      if (terminal) {
        this.emit(`fail = ${vq(msg)}`);
        return { c: 'null', t: 'null' };
      }
      if (inStack >= fn.group.limit) {
        terminal = true;
        limitGuard = msg;
      }
      this.approx(
        fr`Painless : récursion bornée`,
        fr`Une fonction récursive du script est recopiée sur un nombre borné de niveaux d’imbrication (une table ou une liste dans une autre). Au-delà, le processeur échoue au lieu de traiter le document : une donnée plus profonde est refusée, jamais traitée de travers.`
      );
    }
    if (e.args.length !== fn.params.length)
      throw new Error(
        fr`fonction « ${e.name} » appelée avec ${e.args.length} argument(s) pour ${fn.params.length} attendu(s)`
      );
    const args = e.args.map(a => this.plExpr(a, env));
    const n = ++this.t.k;
    const names = new Set(fn.params);
    const collect = x => {
      if (Array.isArray(x)) x.forEach(collect);
      else if (x && typeof x === 'object') {
        if ((x.k === 'let' || x.k === 'for' || x.k === 'forIdx') && x.name) names.add(x.name);
        Object.values(x).forEach(collect);
      }
    };
    collect(fn.body);
    const ren = x =>
      Array.isArray(x)
        ? x.map(ren)
        : x && typeof x === 'object'
          ? Object.fromEntries(
              Object.entries(x).map(([k, v]) => [
                k,
                (k === 'v' && x.k === 'id' && names.has(v)) ||
                (k === 'name' && ['let', 'for', 'forIdx'].includes(x.k) && names.has(v))
                  ? `${v}_f${n}`
                  : ren(v)
              ])
            )
          : x;
    const body = ren(fn.body);
    const env2 = {
      locals: new Map(),
      retVar: this.tmp('ret'),
      res: this.tmp('res'),
      fns: env.fns,
      stack: (env.stack || []).concat(e.name),
      loops: [],
      canFail: env.canFail,
      terminal,
      parent: env,
      sbs: env.sbs,
      sets: env.sets
    };
    this.emit(`${env2.res} = null`);
    this.emit(`${env2.retVar} = false`);
    if (limitGuard) {
      const subject = this.plTmp(args[0] ? args[0].c : 'null');
      this.open(`if is_object(${subject.c}) || is_array(${subject.c})`);
      this.emit(`fail = ${vq(limitGuard)}`);
      this.close('} else {');
      this.ind++;
    }
    fn.params.forEach((x, i) => {
      env2.locals.set(`${x}_f${n}`, args[i].t === 'null' ? 'any' : args[i].t);
      this.emit(`p_${x}_f${n} = ${args[i].c}`);
      // Un objet passé en argument est le même objet dans la fonction : ses modifications sont recopiées vers l’argument
      if (!PL_SCALAR.has(args[i].t)) {
        const lv = this.plLv(e.args[i], env);
        if (lv) env2.origins = (env2.origins || new Map()).set(`${x}_f${n}`, { leaves: [{ conds: [], lv, env }] });
      }
    });
    this.plStmts(body, env2);
    if (limitGuard) this.close();
    if (env2.usesParams) env.usesParams = true;
    if (env2.unsafe) env.unsafe = true;
    return { c: env2.res, t: 'any' };
  },
  plMutate(e, env) {
    const a = e.args.map(x => this.plExpr(x, env));
    let obj = e.obj;
    while (obj.k === 'cast') obj = obj.e;
    const path = this.plPath(obj);
    const isRoot = obj.k === 'id' && obj.v === 'ctx';
    const local = obj.k === 'id' && env.locals.has(obj.v) ? `p_${obj.v}` : null;
    const key =
      e.args[0] && e.args[0].k === 'str'
        ? e.args[0].v
        : e.args[0] && e.args[0].k === 'num' && e.args[0].int
          ? Number(e.args[0].v)
          : '*';
    if (!path && !isRoot && !local) {
      // Partie d’une variable (x.liste.add(v), m[k].put(…)) ou chemin de ctx à clé calculée : la valeur est lue, modifiée,
      // puis remise à sa place
      const lv = this.plLv(obj, env);
      if (!lv) throw new Error(fr`${e.name} sur une expression qui n’est ni un champ ni une variable`);
      const cur = this.plTmp(this.plExpr(lv, env).c);
      const nv = this.plMutValue(e.name, cur, a);
      return this.plAssign(lv, nv, env, { mutation: true });
    }
    const segs = path ? path.segs : [];
    const target = local || (isRoot ? '.' : this.vpath(segs));
    // Une clé calculée sur un chemin de ctx : même traitement, par la valeur
    if (path && !local && ['put', 'remove'].includes(e.name) && key === '*') {
      const cur = this.plTmp(this.get(this.plRef(segs)));
      return this.plAssign(obj, this.plMutValue(e.name, cur, a), env, { mutation: true });
    }
    const done = whole => {
      if (local) return this.plLocalMutated(obj.v, env, whole ? [] : [key], undefined, whole);
      this.plEvent({ root: 'ctx', segs: whole ? segs : segs.concat(key) }, whole ? 'wb' : 'replace', env, null);
    };
    switch (e.name) {
      case 'add': {
        if (isRoot) break;
        const cur = this.plTmp(local || this.get(this.plRef(segs)));
        const arr = this.tmp('p');
        this.emit(`${arr} = if is_array(${cur.c}) { array!(${cur.c}) } else { [] }`);
        this.emit(
          `${target} = ${local && env.sets && env.sets.has(obj.v) ? `if includes(${arr}, ${a[0].c}) { ${arr} } else { push(${arr}, ${a[0].c}) }` : `push(${arr}, ${a[0].c})`}`
        );
        return done(true);
      }
      case 'addAll': {
        if (isRoot) break;
        const cur = this.plTmp(local || this.get(this.plRef(segs)));
        const arr = this.tmp('p');
        const add = this.tmp('p');
        this.emit(`${arr} = if is_array(${cur.c}) { array!(${cur.c}) } else { [] }`);
        this.emit(`${add} = if is_array(${a[0].c}) { array!(${a[0].c}) } else { [] }`);
        this.emit(
          `${target} = ${local && env.sets && env.sets.has(obj.v) ? `unique(append(${arr}, ${add}))` : `append(${arr}, ${add})`}`
        );
        return done(true);
      }
      case 'clear':
        if (isRoot) break;
        this.emit(`${target} = if is_array(${target}) { [] } else { {} }`);
        return done(true);
      case 'put': {
        if (local) {
          this.emit(`${local} = set!(${local}, [${this.plStr(a[0])}], ${a[1].c})`);
          return done(false);
        }
        this.set(this.plRef(segs.concat(e.args[0].v)), a[1].c);
        return done(false);
      }
      case 'putAll':
        if (local) {
          this.emit(`${local} = merge(${this.plO({ c: local, t: 'any' })}, ${this.plO(a[0])})`);
          return done(true);
        }
        this.emit(`${target} = merge(object(${this.get(this.plRef(segs))}) ?? {}, object(${a[0].c}) ?? {})`);
        return done(true);
      case 'remove': {
        if (local) {
          this.emit(`${local} = remove!(${local}, [${a[0].c}])`);
          return done(false);
        }
        this.emit(`del(${this.vpath(segs.concat(e.args[0].v))})`);
        return done(false);
      }
    }
    throw new Error(fr`${e.name} sur ctx non pris en charge`);
  },
  // Nouvelle valeur d’une table ou d’une liste après add, addAll, clear, put, putAll ou remove
  plMutValue(name, cur, a) {
    const arr = () => this.plA(cur);
    const obj = () => this.plO(cur);
    switch (name) {
      case 'add':
        return this.plTmp(`push(${arr()}, ${a[0].c})`, 'list');
      case 'addAll':
        return this.plTmp(`append(${arr()}, ${this.plA(a[0])})`, 'list');
      case 'clear':
        return this.plTmp(`if is_array(${cur.c}) { [] } else { {} }`);
      case 'put':
        return this.plTmp(`set!(${obj()}, [${this.plStr(a[0])}], ${a[1].c})`, 'map');
      case 'putAll':
        return this.plTmp(`merge(${obj()}, ${this.plO(a[0])})`, 'map');
      case 'remove':
        return this.plTmp(`remove!(${cur.c}, [${a[0].t === 'int' ? a[0].c : this.plStr(a[0])}])`);
    }
    throw new Error(fr`${name} non pris en charge`);
  },
  // Condition « if » d’un processeur : expression ou script, rendue dans une variable booléenne
  plCondition(src) {
    const home = this.flagHome;
    this.flagHome = { at: this.lines.length, ind: this.ind };
    try {
      return this.plCondition1(src);
    } finally {
      this.flagHome = home;
    }
  },
  plCondition1(src) {
    const prog = ingPainless(src);
    const env = { locals: new Map(), cond: this.tmp('cond'), retVar: this.tmp('ret'), fns: prog.fns };
    const single =
      prog.length === 1 && prog[0].k === 'expr'
        ? prog[0].e
        : prog.length === 1 && prog[0].k === 'ret' && prog[0].v
          ? prog[0].v
          : null;
    if (single) {
      const v = this.plExpr(single, env);
      // Une condition qui rend null (appel ?. sur une valeur absente) fait échouer le processeur dans Elasticsearch
      this.emit(`${env.cond} = ${v.c}`);
      return { v: env.cond, env, nullable: single.k === 'mcall' && single.safe && v.t === 'bool' ? single : null };
    }
    this.emit(`${env.cond} = null`);
    this.emit(`${env.retVar} = false`);
    this.plStmts(prog, env);
    return { v: env.cond, env };
  }
});

// Fuseau d’un processeur date à la manière de Java (GMT-0200, UTC+2, +02:00, Z) → nom que Vector comprend (heures pleines)
function ingZone(z) {
  if (z === 'Z' || z === 'GMT' || z === 'UT') return 'UTC';
  const m = /^(?:GMT|UTC|UT)?([+-])(\d{1,2})(?::?00)?$/.exec(z);
  return m ? `Etc/GMT${m[1] === '+' ? '-' : '+'}${Number(m[2])}` : z;
}
/* ---------- Processeurs ---------- */
// Options communes à tous les processeurs, lues par la séquence
const INGEST_COMMON = ['if', 'ignore_failure', 'on_failure', 'tag', 'description'];
Object.assign(IngestGen.prototype, {
  /*
   * Une suite de processeurs. ok dit si le pipeline continue ; sur un échec non rattrapé, ok passe à false et
   * failVar reçoit le message. Chaque processeur écrit son échec éventuel dans fail.
   */
  seq(list, where, okVar, failVar) {
    if (list !== undefined && list !== null && !Array.isArray(list))
      return this.ko(where, fr`une liste de processeurs est attendue`);
    (list || []).forEach((p, k) => this.processor(p, `${where}[${k}]`, okVar, failVar));
  },
  processor(p, where, okVar, failVar) {
    if (!isObj(p) || Object.keys(p).length !== 1) {
      this.ko(where, fr`un processeur est un objet à une seule clé, son type`);
      return;
    }
    const [type, o0] = Object.entries(p)[0];
    const o = isObj(o0) ? o0 : {};
    const tag = o.tag !== undefined ? String(o.tag) : null;
    const label = `${where} ${type}${tag ? ` (${tag})` : ''}`;
    this.t.processors++;
    if (this.ind === 0) this.marks.push(this.lines.length); // point de coupure possible entre deux transforms
    this.emit('');
    this.comment(`${label}${o.description ? ` — ${String(o.description).split('\n')[0]}` : ''}`);
    // Appel de pipeline au niveau de la suite principale : ses processeurs sont écrits à plat, à la suite, pour
    // pouvoir être répartis sur plusieurs transforms ; la garde est portée par ok_N (faux tant que l’appel n’a pas lieu)
    const flat = type === 'pipeline' && this.ind === 0 ? this.flatPipelineInfo(o) : null;
    if (flat) {
      this.emit(`${flat.ok} = false`);
      this.emit(`${flat.ech} = null`);
    }
    this.open(`if ${okVar}`);
    this.emit('fail = null');
    const ctx = { quiet: o.ignore_failure === true || o.ignore_failure === 'true' };
    this.diags.push(ctx);
    // Condition : une erreur du script ou un résultat nul font échouer le processeur, comme dans Elasticsearch
    let condOpen = false;
    if (o.if !== undefined && o.if !== null) {
      const src = isObj(o.if) ? o.if.source : o.if;
      if (isObj(o.if) && o.if.lang && o.if.lang !== 'painless') {
        this.ko(label, fr`condition en langage ${o.if.lang}`);
        this.diags.pop();
        this.close();
        return;
      }
      if (isObj(o.if) && isObj(o.if.params)) this.emit(`p_params = ${this.plParams(o.if.params)}`);
      let c;
      const at = this.lines.length;
      try {
        c = this.plCondition(String(src));
      } catch (e) {
        this.ko(label, fr`condition Painless « ${String(src).slice(0, 120)} » : ${e.message}`);
        this.diags.pop();
        this.close();
        return;
      }
      this.condNotes(c.env);
      if (c.env.usesParams && !(isObj(o.if) && isObj(o.if.params)))
        this.lines.splice(at, 0, '  '.repeat(this.ind) + 'p_params = {}');
      if (c.nullable) {
        const recv = this.plPath(c.nullable.obj);
        if (recv)
          this.emit(
            `if ${this.get(this.plRef(recv.segs))} == null { fail = ${vq(fr`cannot convert null to boolean (condition « ${String(src)} »)`)} }`
          );
      }
      this.open(`if fail == null && ${c.v} == true`);
      condOpen = true;
    }
    const before = this.t.stats.ko;
    if (flat) this.pipelineEnter(flat);
    else this.dispatch(type, o, label, okVar, failVar);
    if (condOpen) this.close();
    this.diags.pop();
    if (flat) {
      this.close();
      this.pipelineFlat(flat);
      this.open(`if ${okVar}`);
      this.emit(`ingest_pipeline = ${vq(this.pipeline)}`);
      this.emit(`fail = ${flat.ech}`);
    }
    const translated = this.t.stats.ko === before;
    // Échec : ignoré, rattrapé par on_failure, ou remonté au pipeline
    if (translated) {
      this.open('if fail != null');
      if (o.ignore_failure === true || o.ignore_failure === 'true') this.emit('fail = null');
      else {
        this.emit('ingest_on_failure_message = fail');
        this.emit(`ingest_on_failure_processor_type = ${vq(type)}`);
        this.emit(`ingest_on_failure_processor_tag = ${tag === null ? 'null' : vq(tag)}`);
        this.emit(`ingest_on_failure_pipeline = ${vq(this.pipeline)}`);
        if (Array.isArray(o.on_failure) && o.on_failure.length) {
          this.materialize(['fail']);
          this.emit('ingest_on_failure_message = fail');
          const ok2 = this.tmp('ok');
          const f2 = this.tmp('echec');
          this.emit(`${ok2} = true`);
          this.emit(`${f2} = null`);
          this.seq(o.on_failure, `${where}.on_failure`, ok2, f2);
          this.emit(`if !${ok2} { ${okVar} = false; ${failVar} = ${f2} }`);
        } else {
          this.emit(`${okVar} = false`);
          this.emit(`${failVar} = fail`);
        }
      }
      this.close();
    }
    this.close();
  },
  // Appel de pipeline traduisible à plat : le pipeline est connu et ne s’appelle pas lui-même
  flatPipelineInfo(o) {
    if (o.name === undefined) return null;
    const pkgRef = ingestPipelineRef(o.name);
    if (!pkgRef && hasMustache(o.name)) return null;
    const name = pkgRef || String(o.name);
    const def = this.t.defs.get(name);
    if (!def || this.t.stack.includes(name)) return null;
    const ok = this.tmp('ok');
    const ech = this.tmp('echec');
    (this.t.carry = this.t.carry || []).push({ v: ok, kind: 'bool' }, { v: ech, kind: 'str' });
    return { name, def, ok, ech };
  },
  pipelineEnter(f) {
    this.comment(fr`début du pipeline ${f.name}`);
    this.emit(`${f.ok} = true`);
    this.emit(`${f.ech} = null`);
    this.emit(`ingest_pipeline = ${vq(f.name)}`);
  },
  pipelineFlat(f) {
    this.t.called.add(f.name);
    this.t.stack.push(f.name);
    const prev = this.pipeline;
    this.pipeline = f.name;
    this.seq(f.def.processors, `${f.name}.processors`, f.ok, f.ech);
    this.pipelineFailure(f.def, f.name, f.ok, f.ech, 'fail');
    this.comment(fr`fin du pipeline ${f.name}`);
    this.pipeline = prev;
    this.t.stack.pop();
    this.t.stats.ok++;
  },
  condNotes(env) {
    if (env.unsafe)
      this.approx(
        fr`Painless : accès sans ?.`,
        fr`Une condition ou un script lit ctx.a.b sans l’opérateur ?. : Painless échoue si ctx.a est absent (le document part en on_failure), la traduction tient la valeur pour nulle et continue.`
      );
    if (env.compare)
      this.note(
        'info',
        fr`Painless : comparaisons`,
        fr`Une comparaison <, >, <= ou >= entre valeurs qui ne sont pas des nombres fait échouer Painless ; la traduction la tient pour fausse.`
      );
  },
  dispatch(type, o, label, okVar, failVar) {
    const fn = this[`p_${type}`];
    if (!fn) {
      this.ko(label, INGEST_UNSUPPORTED[type] || fr`processeur ${type} inconnu de la traduction`);
      return;
    }
    const known = INGEST_OPTIONS[type];
    if (known) {
      const extra = Object.keys(o).filter(k => !INGEST_COMMON.includes(k) && !known.includes(k));
      if (extra.length)
        this.approx(
          fr`${type} : option${extra.length > 1 ? 's' : ''} ${extra.join(', ')}`,
          fr`${label} : ${extra.join(', ')} ${extra.length > 1 ? fr`ne sont pas reprises` : fr`n’est pas reprise`} par la traduction.`
        );
    }
    // Une construction non rendable lève IngestUnsupported : ce qui a été écrit pour ce processeur est retiré
    const at = this.lines.length;
    const saved = {
      ind: this.ind,
      diags: this.diags.length,
      stack: this.t.stack.length,
      value: this.value,
      key: this.key,
      pipeline: this.pipeline,
      marks: this.marks.length
    };
    try {
      fn.call(this, o, label, okVar, failVar);
    } catch (e) {
      if (!(e instanceof IngestUnsupported)) throw e;
      this.lines.length = at;
      this.ind = saved.ind;
      this.diags.length = saved.diags;
      this.t.stack.length = saved.stack;
      this.value = saved.value;
      this.key = saved.key;
      this.pipeline = saved.pipeline;
      this.marks.length = saved.marks;
      this.ko(label, e.message);
    }
  }
});
// Options lues par chaque processeur traduit (les autres sont signalées)
export const INGEST_OPTIONS = {
  set: ['field', 'value', 'copy_from', 'override', 'ignore_empty_value', 'media_type'],
  remove: ['field', 'keep', 'ignore_missing'],
  sort: ['field', 'order', 'target_field'],
  rename: ['field', 'target_field', 'ignore_missing', 'override'],
  append: ['field', 'value', 'copy_from', 'allow_duplicates', 'ignore_empty_values', 'media_type'],
  convert: ['field', 'type', 'target_field', 'ignore_missing'],
  lowercase: ['field', 'target_field', 'ignore_missing'],
  uppercase: ['field', 'target_field', 'ignore_missing'],
  trim: ['field', 'target_field', 'ignore_missing'],
  urldecode: ['field', 'target_field', 'ignore_missing'],
  html_strip: ['field', 'target_field', 'ignore_missing'],
  split: ['field', 'separator', 'target_field', 'ignore_missing', 'preserve_trailing'],
  gsub: ['field', 'pattern', 'replacement', 'target_field', 'ignore_missing'],
  join: ['field', 'separator', 'target_field'],
  json: [
    'field',
    'target_field',
    'add_to_root',
    'add_to_root_conflict_strategy',
    'allow_duplicate_keys',
    'strict_json_parsing'
  ],
  date: ['field', 'target_field', 'formats', 'timezone', 'locale', 'output_format'],
  grok: ['field', 'patterns', 'pattern_definitions', 'ignore_missing', 'trace_match', 'ecs_compatibility'],
  dissect: ['field', 'pattern', 'append_separator', 'ignore_missing'],
  kv: [
    'field',
    'field_split',
    'value_split',
    'target_field',
    'include_keys',
    'exclude_keys',
    'ignore_missing',
    'prefix',
    'trim_key',
    'trim_value',
    'strip_brackets'
  ],
  dot_expander: ['field', 'path', 'override'],
  drop: [],
  fail: ['message'],
  terminate: [],
  pipeline: ['name', 'ignore_missing_pipeline'],
  foreach: ['field', 'processor', 'ignore_missing'],
  bytes: ['field', 'target_field', 'ignore_missing'],
  script: ['source', 'lang', 'params', 'id'],
  uri_parts: ['field', 'target_field', 'keep_original', 'remove_if_successful', 'ignore_missing'],
  registered_domain: ['field', 'target_field', 'ignore_missing'],
  community_id: [
    'source_ip',
    'source_port',
    'destination_ip',
    'destination_port',
    'iana_number',
    'icmp_type',
    'icmp_code',
    'transport',
    'target_field',
    'seed',
    'ignore_missing'
  ],
  user_agent: ['field', 'target_field', 'properties', 'ignore_missing', 'extract_device_type', 'regex_file'],
  geoip: [
    'field',
    'target_field',
    'database_file',
    'properties',
    'ignore_missing',
    'first_only',
    'download_database_on_pipeline_creation'
  ],
  csv: ['field', 'target_fields', 'separator', 'quote', 'trim', 'empty_value', 'ignore_missing'],
  reroute: ['destination', 'dataset', 'namespace'],
  fingerprint: ['fields', 'target_field', 'method', 'salt', 'ignore_missing']
};
// Processeurs sans traduction : la raison donnée au rapport
const INGEST_UNSUPPORTED = lazy(() => ({
  enrich: fr`enrich interroge un index d’enrichissement d’Elasticsearch : à remplacer par une table d’enrichissement Vector (CSV, MaxMind) ou un dictionnaire ClickHouse.`,
  inference: fr`inference appelle un modèle de machine learning d’Elasticsearch : aucun équivalent dans Vector.`,
  attachment: fr`attachment extrait le texte de documents (Tika) : aucun équivalent dans Vector.`,
  set_security_user: fr`set_security_user lit l’utilisateur authentifié par Elasticsearch : sans objet hors d’Elasticsearch.`,
  circle: fr`circle convertit des formes géographiques : aucun équivalent dans Vector.`,
  geo_grid: fr`geo_grid calcule des cellules géographiques : aucun équivalent dans Vector.`,
  network_direction: fr`network_direction classe les adresses selon des réseaux nommés : à reprendre avec ip_cidr_contains.`,
  redact: fr`redact masque des motifs grok : à reprendre avec redact ou replace en VRL.`,
  cef: fr`cef lit le format Common Event Format : à reprendre avec parse_cef.`,
  date_index_name: fr`date_index_name calcule le nom d’index : sans objet avec ClickHouse, la table est fixée par la configuration.`,
  ip_location: fr`ip_location : à reprendre avec une table d’enrichissement geoip de Vector.`,
  normalize_for_stream: fr`normalize_for_stream réécrit le document au format OpenTelemetry : à reprendre.`,
  recover_failure_document: fr`recover_failure_document reprend un document du failure store : sans objet.`,
  terminate: null
}));
Object.assign(IngestGen.prototype, {
  field(o, label, name) {
    const n = name || 'field';
    if (o[n] === undefined || o[n] === null || o[n] === '') {
      this.ko(label, fr`option ${n} absente : Elasticsearch refuse le processeur`);
      return null;
    }
    const r = this.ref(o[n]);
    if (r.kind === 'bad') {
      this.ko(label, r.why);
      return null;
    }
    return r;
  },
  bool(v, dflt) {
    return v === undefined || v === null ? dflt : v === true || v === 'true';
  },

  p_set(o, label) {
    const r = this.field(o, label);
    if (!r) return;
    const override = this.bool(o.override, true);
    const ignoreEmpty = this.bool(o.ignore_empty_value, false);
    if (o.copy_from === undefined && o.value === undefined) return this.ko(label, 'ni value ni copy_from');
    const write = () => {
      if (o.copy_from !== undefined) {
        // getFieldValue(copy_from, Object.class, ignore_empty_value) : un champ absent ne fait échouer que sans ignore_empty_value
        this.read(this.ref(o.copy_from), 'v', ignoreEmpty);
        this.open(ignoreEmpty ? 'if fail == null && v != null && v != ""' : 'if fail == null');
        this.set(r, 'v');
        this.close();
      } else {
        const templated = hasMustache(JSON.stringify(o.value));
        const expr = this.valueSource(o.value);
        if (ignoreEmpty && templated) {
          this.emit(`v = ${expr}`);
          this.open('if v != null && v != ""');
          this.set(r, 'v');
          this.close();
        } else this.set(r, expr);
      }
    };
    if (override) write();
    else {
      this.open(`if !(${this.has(r)}) || ${this.get(r)} == null`);
      write();
      this.close();
    }
    this.t.stats.ok++;
  },
  p_remove(o, label) {
    if (o.keep !== undefined) {
      const keep = lsList(o.keep).map(String);
      // keep : tout champ qui n’est ni gardé ni sur le chemin d’un champ gardé est retiré
      this.emit(`kept = {}`);
      for (const k of keep) {
        const r = this.ref(k);
        if (r.kind !== 'field') return this.ko(label, fr`keep « ${k} »`);
        this.emit(`if ${this.has(r)} { kept = set!(kept, ${this.arr(r.segs)}, ${this.get(r)}) }`);
      }
      this.emit('. = kept');
      this.t.stats.ok++;
      return;
    }
    const fields = lsList(o.field);
    if (!fields.length) return this.ko(label, fr`option field absente`);
    const ignore = this.bool(o.ignore_missing, false);
    for (const f of fields) {
      const r = this.ref(f);
      if (r.kind === 'bad') return this.ko(label, r.why);
      if (fields.length > 1 && !ignore) {
        this.open('if fail == null');
        this.del(r, ignore);
        this.close();
      } else this.del(r, ignore);
    }
    this.t.stats.ok++;
  },
  p_rename(o, label) {
    const r = this.field(o, label);
    if (!r) return;
    const tr = this.field(o, label, 'target_field');
    if (!tr) return;
    const ignore = this.bool(o.ignore_missing, false);
    const override = this.bool(o.override, false);
    // has() peut émettre des instructions (chemin pointé) : elles précèdent le if, pas une de ses branches
    const hasR = this.has(r);
    const hasT = override ? 'false' : this.has(tr);
    this.open(`if !(${hasR})`);
    if (!ignore) this.emit(`fail = ${vq(`field [${r.path}] doesn't exist`)}`);
    this.close(`} else if ${hasT} {`);
    this.ind++;
    this.emit(`fail = ${vq(`field [${tr.path}] already exists`)}`);
    this.close('} else {');
    this.ind++;
    this.emit(`v = ${this.get(r)}`);
    this.del(r, true);
    this.set(tr, 'v');
    // Écriture impossible : la valeur retourne à sa place, comme dans Elasticsearch
    this.open('if fail != null');
    this.set(r, 'v');
    this.close();
    this.close();
    this.t.stats.ok++;
  },
  p_append(o, label) {
    const r = this.field(o, label);
    if (!r) return;
    const dup = this.bool(o.allow_duplicates, true);
    const ignoreEmpty = this.bool(o.ignore_empty_values, false);
    if (o.copy_from !== undefined) {
      const src = this.ref(o.copy_from);
      this.read(src, 'add');
    } else if (o.value === undefined) return this.ko(label, 'ni value ni copy_from');
    else this.emit(`add = ${this.valueSource(o.value)}`);
    this.open('if fail == null');
    this.emit('adds = if is_array(add) { array!(add) } else { [add] }');
    this.emit(`old = ${this.get(r)}`);
    this.emit(`had = ${this.has(r)}`);
    this.emit('list = if had { if is_array(old) { array!(old) } else { [old] } } else { [] }');
    this.emit('n = length(list)');
    this.open('for_each(adds) -> |_i, x|');
    this.emit(
      `if ${dup ? 'true' : '!includes(list, x)'} && ${ignoreEmpty ? '(x != null && x != "")' : 'true'} { list = push(list, x) }`
    );
    this.close();
    // Rien d’ajouté (doublons, valeurs vides) : le champ reste tel quel
    this.open('if length(list) != n');
    this.set(r, 'list');
    this.close();
    this.close();
    this.t.stats.ok++;
  },
  // Lecture commune des processeurs « une valeur, chaîne ou liste de chaînes »
  strProc(o, label, fn) {
    const r = this.field(o, label);
    if (!r) return;
    const tr = o.target_field !== undefined ? this.ref(o.target_field) : r;
    const ignore = this.bool(o.ignore_missing, false);
    this.read(r, 'v', ignore);
    this.open('if fail == null');
    this.emit('out = null');
    this.open('if v == null');
    if (!ignore) this.emit(`fail = ${vq(`field [${r.path}] is null, cannot process it.`)}`);
    this.close('} else if is_string(v) {');
    this.ind++;
    this.emit(`out = ${fn('string!(v)')}`);
    this.close('} else if is_array(v) {');
    this.ind++;
    this.emit('out = []');
    this.open('for_each(array!(v)) -> |_i, x|');
    this.open('if fail == null');
    this.open('if is_string(x)');
    this.emit(`one = ${fn('string!(x)')}`);
    this.emit('if fail == null { out = push(out, one) }');
    this.close('} else {');
    this.ind++;
    this.jtype('jt', 'x');
    this.emit(`xs = ${jstrOf('x')}`);
    this.emit(
      `fail = "value [" + xs + "] of type [" + jt + "] in list field [" + ${vq(r.path)} + "] cannot be cast to [java.lang.String]"`
    );
    this.close();
    this.close();
    this.close();
    this.close('} else {');
    this.ind++;
    this.failCast('v', r.path, 'java.lang.String');
    this.close();
    this.emit('if fail == null && v != null {');
    this.ind++;
    this.set(tr, 'out');
    this.close();
    this.close();
  },
  p_lowercase(o, label) {
    this.strProc(o, label, x => `downcase(${x})`);
    this.t.stats.ok++;
  },
  p_uppercase(o, label) {
    this.strProc(o, label, x => `upcase(${x})`);
    this.t.stats.ok++;
  },
  // String.trim de Java : retire les caractères de code inférieur ou égal à l’espace
  p_trim(o, label) {
    this.strProc(o, label, x => `replace(${x}, r'^[\\x00-\\x20]+|[\\x00-\\x20]+$', "")`);
    this.t.stats.ok++;
  },
  p_urldecode(o, label) {
    this.strProc(o, label, x => `decode_percent(replace(${x}, "+", " "))`);
    this.note(
      'info',
      'urldecode → decode_percent',
      fr`URLDecoder de Java lit + comme une espace, ce que fait la traduction ; une séquence %xx invalide fait échouer Elasticsearch, VRL la garde.`
    );
    this.t.stats.ok++;
  },
  p_html_strip(o, label) {
    this.strProc(o, label, x => `replace(${x}, r'<[^>]*>', "")`);
    this.approx(
      'html_strip',
      fr`Les balises sont retirées par une expression régulière : Elasticsearch décode aussi les entités (&amp;…) et retire le contenu des <script> et <style>.`
    );
  },
  // ByteSizeValue : un nombre suivi d’une unité (b, kb, mb, gb, tb, pb ou leur initiale), puissances de 1024 ;
  // 0 et -1 s’écrivent sans unité. Une valeur décimale est tronquée, comme le fait Elasticsearch.
  p_bytes(o, label) {
    this.strProc(o, label, x => {
      this.emit(
        `bm = parse_regex(downcase(strip_whitespace(${x})), r'^(?P<n>-?\d+(?:\.\d+)?)\s*(?P<u>b|kb|k|mb|m|gb|g|tb|t|pb|p)?$') ?? null`
      );
      this.emit(`bn = null`);
      this.open('if bm == null || (bm.u == null && bm.n != "0" && bm.n != "-1")');
      this.emit(
        `fail = "failed to parse setting [Ingest Field] with value [" + ${x} + "] as a size in bytes: unit is missing or unrecognized"`
      );
      this.close('} else {');
      this.ind++;
      this.emit(
        'mult = if bm.u == null { 1 } else { get!({ "b": 1, "k": 1024, "kb": 1024, "m": 1048576, "mb": 1048576, "g": 1073741824, "gb": 1073741824, "t": 1099511627776, "tb": 1099511627776, "p": 1125899906842624, "pb": 1125899906842624 }, [bm.u]) }'
      );
      this.emit('bn = to_int((to_float(bm.n) ?? 0.0) * (to_float(mult) ?? 1.0))');
      this.close();
      return 'bn';
    });
    this.note(
      'info',
      'bytes',
      fr`Une valeur décimale (1.5kb) est acceptée par Elasticsearch avec un avertissement de dépréciation, et tronquée à l’octet : la traduction fait de même.`
    );
    this.t.stats.ok++;
  },
  p_convert(o, label) {
    const r = this.field(o, label);
    if (!r) return;
    const type = String(o.type || '');
    if (!['integer', 'long', 'float', 'double', 'string', 'boolean', 'ip', 'auto'].includes(type))
      return this.ko(label, fr`type « ${type} » inconnu`);
    const tr = o.target_field !== undefined ? this.ref(o.target_field) : r;
    const ignore = this.bool(o.ignore_missing, false);
    this.read(r, 'v', ignore);
    this.open('if fail == null');
    this.emit('res = null');
    this.open('if v == null');
    if (!ignore) this.emit(`fail = ${vq(`Field [${r.path}] is null, cannot be converted to type [${type}]`)}`);
    this.close('} else {');
    this.ind++;
    // Conversion d’une valeur (x) vers y ; un échec écrit fail
    const one = (x, y) => {
      // Texte de la valeur comme Object.toString de Java (un flottant entier s’écrit « 1.0 »)
      this.emit(`s = ${jstrOf(x)}`);
      const intConv = (max, word) => {
        this.emit(
          `n = if starts_with(s, "0x") || starts_with(s, "-0x") { parse_int(replace(s, "0x", ""), base: 16) ?? null } else if match(s, r'^[+-]?[0-9]+$') { to_int(s) ?? null } else { null }`
        );
        // Les entiers de VRL ont 64 bits : la borne d’un long est celle de to_int
        this.emit(
          max
            ? `if n == null { fail = "unable to convert [" + s + "] to ${word}" } else if int!(n) > ${max} || int!(n) < ${-max - 1} { fail = "unable to convert [" + s + "] to ${word}" } else { ${y} = n }`
            : `if n == null { fail = "unable to convert [" + s + "] to ${word}" } else { ${y} = n }`
        );
      };
      switch (type) {
        case 'integer':
          intConv(2147483647, 'integer');
          break;
        case 'long':
          intConv(0, 'long');
          break;
        case 'float':
        case 'double':
          // Double.parseDouble : blancs de bord tolérés, suffixe f ou d accepté
          this.emit(`n = to_float(replace(strip_whitespace(s), r'[fFdD]$', "")) ?? null`);
          this.emit(`if n == null { fail = "unable to convert [" + s + "] to ${type}" } else { ${y} = n }`);
          break;
        case 'boolean':
          this.emit(
            `if downcase(s) == "true" { ${y} = true } else if downcase(s) == "false" { ${y} = false } else { fail = "[" + s + "] is not a boolean value, cannot convert to boolean" }`
          );
          break;
        case 'string':
          this.emit(`${y} = s`);
          break;
        case 'ip':
          this.emit(
            `if is_string(${x}) && (is_ipv4(s) || is_ipv6(s)) { ${y} = ${x} } else { fail = "'" + s + "' is not an IP string literal." }`
          );
          break;
        case 'auto':
          this.open(`if !is_string(${x})`);
          this.emit(`${y} = ${x}`);
          this.close(`} else if downcase(s) == "true" || downcase(s) == "false" {`);
          this.ind++;
          this.emit(`${y} = downcase(s) == "true"`);
          this.close(`} else if match(s, r'^[+-]?[0-9]+$') && (to_int(s) ?? null) != null {`);
          this.ind++;
          this.emit(`${y} = to_int!(s)`);
          this.close(`} else if (to_float(replace(strip_whitespace(s), r'[fFdD]$', "")) ?? null) != null {`);
          this.ind++;
          this.emit(`${y} = to_float!(replace(strip_whitespace(s), r'[fFdD]$', ""))`);
          this.close('} else {');
          this.ind++;
          this.emit(`${y} = ${x}`);
          this.close();
          break;
      }
    };
    this.open('if is_array(v)');
    this.emit('outs = []');
    this.open('for_each(array!(v)) -> |_i, x|');
    this.open('if fail == null');
    this.emit('y = null');
    one('x', 'y');
    this.emit('outs = push(outs, y)');
    this.close();
    this.close();
    this.emit('res = outs');
    this.close('} else {');
    this.ind++;
    this.emit('y = null');
    one('v', 'y');
    this.emit('res = y');
    this.close();
    this.close();
    this.emit('if fail == null && v != null {');
    this.ind++;
    this.set(tr, 'res');
    this.close();
    this.close();
    if (type === 'float')
      this.note(
        'info',
        fr`convert float`,
        fr`Elasticsearch convertit en float (32 bits) : la traduction garde la précision d’un double, l’écart n’apparaît qu’au-delà de sept chiffres significatifs.`
      );
    this.t.stats.ok++;
  },
  p_split(o, label) {
    const r = this.field(o, label);
    if (!r) return;
    if (o.separator === undefined) return this.ko(label, fr`option separator absente`);
    const tr = o.target_field !== undefined ? this.ref(o.target_field) : r;
    const ignore = this.bool(o.ignore_missing, false);
    const keepTrail = this.bool(o.preserve_trailing, false);
    this.read(r, 'v', ignore);
    this.open('if fail == null');
    this.open('if v == null');
    if (!ignore) this.emit(`fail = ${vq(`field [${r.path}] is null, cannot split.`)}`);
    this.close('} else if !is_string(v) {');
    this.ind++;
    this.failCast('v', r.path, 'java.lang.String');
    this.close('} else {');
    this.ind++;
    this.splitParts('string!(v)', o.separator);
    if (!keepTrail) {
      // String.split de Java : les éléments vides de fin sont retirés (une chaîne vide donne [""])
      this.emit('last = -1');
      this.emit('for_each(parts) -> |i, x| { if x != "" { last = i } }');
      this.emit('if string!(v) != "" { parts = slice!(parts, 0, last + 1) }');
    }
    this.set(tr, 'parts');
    this.close();
    this.close();
    this.t.stats.ok++;
  },
  p_gsub(o, label) {
    if (o.pattern === undefined || o.replacement === undefined)
      return this.ko(label, fr`options pattern et replacement obligatoires`);
    const rep = javaReplacement(o.replacement);
    // « (..)(?!$) » remplacé par « $1- » (adresse MAC) : l’anticipation signifie « sauf le dernier groupe ». On remplace tous
    // les groupes de deux caractères, puis on retire le séparateur de queue quand le texte est de longueur paire.
    const sep =
      o.pattern === '(..)(?!$)' && /^\$1[^$\\]*$/.test(String(o.replacement)) ? String(o.replacement).slice(2) : null;
    if (sep) {
      this.strProc(
        o,
        label,
        x =>
          `if strlen(${x}) > 0 && mod(strlen(${x}), 2) == 0 { slice(replace(${x}, r'(..)', ${vq('${1}' + sep)}), 0, -${[...sep].length}) ?? "" } else { replace(${x}, r'(..)', ${vq('${1}' + sep)}) }`
      );
      this.t.stats.ok++;
      return;
    }
    this.strProc(o, label, x => `replace(${x}, ${vraw(javaRe(o.pattern), 'r')}, ${vq(rep)})`);
    this.t.stats.ok++;
  },
  // sort : tri par insertion, stable comme Collections.sort ; textes et nombres mêlés : ClassCastException en Java
  p_sort(o, label) {
    const r = this.field(o, label);
    if (!r) return;
    const order = o.order === undefined ? 'asc' : String(o.order);
    if (order !== 'asc' && order !== 'desc') return this.ko(label, fr`order « ${order} » : asc ou desc attendu`);
    const tr = o.target_field !== undefined ? this.ref(o.target_field) : r;
    this.read(r, 'v');
    this.open('if fail == null');
    this.open('if v == null');
    this.emit(`fail = ${vq(`field [${r.path}] is null, cannot sort.`)}`);
    this.close('} else if !is_array(v) {');
    this.ind++;
    this.failCast('v', r.path, 'java.util.List');
    this.close('} else {');
    this.ind++;
    const sorted = this.plSortList('array!(v)', order === 'desc', null);
    this.open(`if !${sorted.ok}`);
    this.emit('fail = "class java.lang.String cannot be cast to class java.lang.Number"');
    this.close('} else {');
    this.ind++;
    this.set(tr, sorted.c);
    this.close();
    this.close();
    this.close();
    this.approx(
      'sort',
      fr`Les textes sont comparés octet par octet (UTF-8) ; Java compare des unités UTF-16 : l’ordre ne diffère que pour les caractères au-delà de U+FFFF.`
    );
    this.t.stats.ok++;
  },
  p_join(o, label) {
    const r = this.field(o, label);
    if (!r) return;
    if (o.separator === undefined) return this.ko(label, fr`option separator absente`);
    const tr = o.target_field !== undefined ? this.ref(o.target_field) : r;
    this.read(r, 'v');
    this.open('if fail == null');
    this.open('if v == null');
    this.emit(`fail = ${vq(`field [${r.path}] is null, cannot join.`)}`);
    this.close('} else if !is_array(v) {');
    this.ind++;
    this.failCast('v', r.path, 'java.util.List');
    this.close('} else {');
    this.ind++;
    this.emit(`out = join!(map_values(array!(v)) -> |x| { ${jstrOf('x')} }, ${vq(o.separator)})`);
    this.set(tr, 'out');
    this.close();
    this.close();
    this.t.stats.ok++;
  },
  p_json(o, label) {
    const r = this.field(o, label);
    if (!r) return;
    const root = this.bool(o.add_to_root, false);
    if (root && o.target_field !== undefined)
      return this.ko(label, fr`add_to_root et target_field ensemble : Elasticsearch refuse le processeur`);
    const tr = o.target_field !== undefined ? this.ref(o.target_field) : r;
    const strict = this.bool(o.strict_json_parsing, true);
    const merge = String(o.add_to_root_conflict_strategy || 'replace') === 'merge';
    this.read(r, 'v');
    this.open('if fail == null');
    this.emit(`s = if v == null { "null" } else { ${jstrOf('v')} }`);
    if (strict) this.emit('parsed, err = parse_json(s)');
    else this.emit('parsed, err = parse_json(s, lossy: true)');
    this.open('if err != null');
    this.emit(
      strict
        ? 'fail = "The input " + s + " is not valid JSON and the strict_json_parsing parameter is true"'
        : 'fail = "Unrecognized token in [" + s + "]"'
    );
    this.close(root ? '} else if !is_object(parsed) {' : '} else {');
    this.ind++;
    if (root) {
      this.emit('fail = "cannot add non-map fields to root of document"');
      this.close('} else {');
      this.ind++;
      this.emit(
        merge ? '. = merge(object!(.), object!(parsed), deep: true)' : '. = merge(object!(.), object!(parsed))'
      );
    } else this.set(tr, 'parsed');
    this.close();
    this.close();
    if (!strict)
      this.approx(
        'json strict_json_parsing: false',
        fr`Elasticsearch ne lit que la première valeur et ignore la suite ; parse_json de VRL refuse un texte qui n’est pas entièrement du JSON.`
      );
    if (o.allow_duplicate_keys !== true)
      this.note(
        'info',
        fr`json : clés en double`,
        fr`Elasticsearch refuse un objet dont une clé apparaît deux fois (allow_duplicate_keys: false) ; parse_json garde la dernière.`
      );
    this.t.stats.ok++;
  }
});
Object.assign(IngestGen.prototype, {
  /*
   * date : formats essayés dans l’ordre (ISO8601, UNIX, UNIX_MS, TAI64N, motifs Java), fuseau UTC par défaut ;
   * le résultat est écrit en texte, au format output_format, avec le décalage du fuseau (Z pour UTC).
   */
  p_date(o, label) {
    const r = this.field(o, label);
    if (!r) return;
    const formats = lsList(o.formats).map(String);
    if (!formats.length) return this.ko(label, fr`option formats absente`);
    const tr = this.ref(o.target_field !== undefined ? o.target_field : '@timestamp');
    // Fuseau : littéral, ou modèle ({{event.timezone}}) calculé pour chaque document
    let tz = '"UTC"';
    if (o.timezone !== undefined) {
      tz = hasMustache(o.timezone) ? this.tpl(String(o.timezone)) : vq(ingZone(String(o.timezone)));
      this.emit(`tz = ${tz}`);
      tz = 'tz';
      if (hasMustache(o.timezone)) {
        this.emit('if tz == "" { tz = "UTC" }');
        // Décalages à la Java (GMT-0200, UTC+2, +02:00) : Vector attend un nom de fuseau, Etc/GMT± en heures pleines
        this.emit(`tzm = parse_regex(tz, r'^(?:GMT|UTC|UT)?(?P<s>[+-])(?P<h>[0-9]{1,2})(?::?00)?$') ?? null`);
        this.open('if tzm != null');
        this.emit('tzs = "-"');
        this.emit('if tzm.s == "-" { tzs = "+" }');
        this.emit('tz = "Etc/GMT" + tzs + to_string(to_int(tzm.h) ?? 0)');
        this.close('} else if tz == "Z" || tz == "GMT" || tz == "UT" {');
        this.ind++;
        this.emit('tz = "UTC"');
        this.close();
      }
    }
    if (o.locale !== undefined && !/^(en|ENGLISH|ROOT)/i.test(String(o.locale)) && formats.some(f => /MMM|EEE/.test(f)))
      this.approx(
        fr`date locale`,
        fr`Les noms de mois et de jours en « ${o.locale} » ne sont pas reconnus : parse_timestamp ne lit que l’anglais.`
      );
    this.read(r, 'v');
    this.open('if fail == null');
    this.emit(`s = if v == null { null } else { ${jstrOf('v')} }`);
    this.emit('ts = null');
    this.open('if s != null');
    // Formats nommés d’Elasticsearch qui disent la même chose que les noms du processeur
    const NAMED = [
      [/^(iso8601|(strict_)?date(_optional)?_time(_nanos)?|(strict_)?date(_optional_time)?)$/, 'ISO8601'],
      [/^epoch_second$/, 'UNIX'],
      [/^epoch_millis$/, 'UNIX_MS']
    ];
    for (const f0 of formats) {
      const f = (NAMED.find(([re]) => re.test(f0)) || [])[1] || f0;
      this.open('if ts == null');
      if (f === 'ISO8601') {
        // Contrairement à Logstash, Elasticsearch n’accepte pas une espace à la place du T
        this.emit('iso = if contains(string!(s), " ") { "" } else { replace(string!(s), ",", ".") }');
        this.emit(`ts = ${isoParse('iso', `, timezone: ${tz}`)}`);
      } else if (f === 'UNIX') {
        // Double.parseDouble × 1000, tronqué à la milliseconde
        this.emit('n = to_float(strip_whitespace(string!(s))) ?? null');
        this.emit(
          'if n != null { ts = from_unix_timestamp(to_int(float!(n) * 1000.0), unit: "milliseconds") ?? null }'
        );
      } else if (f === 'UNIX_MS') {
        this.emit("n = if match(string!(s), r'^[+-]?[0-9]+$') { to_int(string!(s)) ?? null } else { null }");
        this.emit('if n != null { ts = from_unix_timestamp(int!(n), unit: "milliseconds") ?? null }');
      } else if (f === 'TAI64N') {
        this.emit('t64 = replace(string!(s), r\'^@\', "")');
        this.open('if strlen(t64) >= 24');
        this.emit('hi = parse_int(slice!(t64, 1, 16), base: 16) ?? null');
        this.emit('lo = parse_int(slice!(t64, 16, 24), base: 16) ?? null');
        this.emit(
          'if hi != null && lo != null { ts = from_unix_timestamp(int!(hi) * 1000 - 10000 + to_int(floor(int!(lo) / 1000000)), unit: "milliseconds") ?? null }'
        );
        this.close();
      } else {
        const pat = f.replace(/^8/, '');
        // java.time : ZZ et ZZZ valent Z, ZZZZZ vaut XXX ; seuls X, XX et XXX lisent « Z »
        const offsets = pat.replace(/Z{5}/g, 'XXX').replace(/Z{2,3}(?!Z)/g, 'Z');
        let sf = joda2strf(offsets);
        const zulu = /X/.test(offsets.replace(/'[^']*'/g, ''));
        // Elasticsearch ne vérifie pas que le jour de la semaine va avec la date ; parse_timestamp refuserait la date
        const day = /^%[aA]/.test(sf);
        const text = day ? `replace(string!(s), r'^[A-Za-z]+', "")` : 'string!(s)';
        if (day) sf = sf.slice(2);
        const odd = dateLetters(offsets);
        if (odd.length)
          this.approx(
            fr`Format de date`,
            fr`Dans « ${f} », ${odd.join(', ')} n’a pas d’équivalent dans parse_timestamp : la date ne sera pas lue.`
          );
        if (sf.includes('%Z')) this.approx(fr`Format de date`, zoneNote(f));
        if (!/%[Yy]/.test(sf)) {
          // Sans année : l’année en cours (UTC), sans correction autour du 1er janvier
          this.emit(
            `ts = parse_timestamp(${dateArgs(`format_timestamp!(now(), format: "%Y", timezone: "UTC") + " " + ${text}`, '%Y ' + sf, zulu)}, timezone: ${tz}) ?? null`
          );
          this.note(
            'info',
            fr`Date sans année`,
            fr`Le format « ${f} » n’a pas d’année : comme Elasticsearch, la traduction prend l’année en cours.`
          );
        } else this.emit(`ts = parse_timestamp(${dateArgs(text, sf, zulu)}, timezone: ${tz}) ?? null`);
      }
      this.close();
    }
    this.close();
    this.open('if ts == null');
    this.emit('sd = if s == null { "null" } else { string!(s) }');
    this.emit('fail = "unable to parse date [" + sd + "]"');
    this.close('} else {');
    this.ind++;
    const out = o.output_format !== undefined ? joda2strf(String(o.output_format)) : '%Y-%m-%dT%H:%M:%S%.3f%:z';
    this.emit(`out = format_timestamp!(ts, format: ${vq(out)}, timezone: ${tz})`);
    // Le motif XXX de Java écrit Z pour un décalage nul
    if (/%:z/.test(out)) this.emit('out = replace(out, r\'\\+00:00$\', "Z")');
    this.set(tr, 'out');
    this.close();
    this.close();
    this.t.stats.ok++;
  },
  p_grok(o, label) {
    const r = this.field(o, label);
    if (!r) return;
    const pats = lsList(o.patterns).map(String);
    if (!pats.length) return this.ko(label, fr`option patterns absente`);
    const custom = isObj(o.pattern_definitions) ? o.pattern_definitions : {};
    if (o.ecs_compatibility === 'v1')
      this.approx(
        'grok ecs_compatibility: v1',
        fr`Les motifs ECS d’Elasticsearch (v1) diffèrent des motifs historiques de VRL pour quelques noms de champs (SYSLOGBASE, HTTPD…).`
      );
    const types = [];
    // Motifs personnalisés : remplacés par leur définition (qui peut en appeler d’autres) ; types :int, :long… relevés
    const expand = (x, depth) => {
      if (depth > 20) throw new Error(fr`motifs personnalisés en boucle`);
      // %{NOM:champ:type}, type vide admis ; « @ » d’un nom de champ (@timestamp) est refusé par le grok de VRL : il est
      // écrit _x40_ dans le motif et rétabli sur les captures
      return x.replace(/%\{(\w+)(?::([^:}]+))?(?::(\w*))?\}/g, (m, name, f, t) => {
        if (t) types.push([f, t]);
        const g = f ? f.replace(/@/g, '_x40_') : f;
        if (Object.prototype.hasOwnProperty.call(custom, name)) {
          const def = expand(String(custom[name]), depth + 1);
          return g ? `(?<${g}>${def})` : `(?:${def})`;
        }
        return g ? `%{${name}:${g}}` : `%{${name}}`;
      });
    };
    let compiled;
    try {
      compiled = pats.map(x => expand(x, 0));
    } catch (e) {
      return this.ko(label, e.message);
    }
    // « %{ » sans accolade fermante : du texte pour Elasticsearch, une erreur pour le grok de VRL ; on l’écrit littéral
    compiled = compiled.map(x => String(x).replace(/%\{(?![^{}]*\})/g, '%\\{'));
    const ignore = this.bool(o.ignore_missing, false);
    this.read(r, 'v', ignore);
    this.open('if fail == null');
    this.open('if v == null');
    if (!ignore) this.emit(`fail = ${vq(`field [${r.path}] is null, cannot process it.`)}`);
    this.close('} else if !is_string(v) {');
    this.ind++;
    this.failCast('v', r.path, 'java.lang.String');
    this.close('} else {');
    this.ind++;
    this.emit('m = null');
    this.emit('gi = null');
    // Elasticsearch réunit les motifs en une alternative : la correspondance la plus à gauche du texte l’emporte, puis l’ordre
    // des motifs. Ceux qui correspondent dès le début du texte passent donc avant ceux qui correspondent plus loin.
    const free = x => x !== '' && !/^(\^|\\A)/.test(x);
    const several = compiled.length > 1 && compiled.some(free);
    const tries = compiled.map((x, k) => [several && free(x) ? `\\A(?:${x})` : x, k]);
    if (several) compiled.forEach((x, k) => free(x) && tries.push([x, k]));
    tries.forEach(([x, k], n) => {
      this.open(n ? 'if m == null' : 'if true');
      // Un motif vide correspond à tout texte, sans capture
      if (x === '') this.emit(`m = {}`), this.emit(`gi = ${vq(String(k))}`);
      else {
        // (?'nom'…) d’Oniguruma s’écrit (?<nom>…) : l’apostrophe ne peut pas figurer dans une chaîne brute s'…' de VRL
        this.emit(`m, err = parse_grok(string!(v), ${vraw(String(x).replace(/\(\?'([^']+)'/g, '(?<$1>'), 's')})`);
        this.emit(`if err == null { gi = ${vq(String(k))} } else { m = null }`);
      }
      this.close();
    });
    this.open('if m == null');
    this.emit('fail = "Provided Grok expressions do not match field value: [" + string!(v) + "]"');
    this.close('} else {');
    this.ind++;
    // Captures : posées à leur chemin (les points font des objets), converties selon leur type, les absentes ignorées
    const conv = { int: 'to_int', long: 'to_int', float: 'to_float', double: 'to_float' };
    // Un nom capturé plusieurs fois donne « nom », « nom[1]»… côté VRL : seules les captures présentes comptent, la dernière l’emporte
    this.open('for_each(object!(m)) -> |k0, val|');
    this.open('if val != null && fail == null');
    this.emit(`k = replace(k0, r'\\[[0-9]+\\]$', "")`);
    if (compiled.some(x => String(x).includes('_x40_'))) this.emit('k = replace(k, "_x40_", "@")');
    this.emit('cv = val');
    for (const [f, t] of types) {
      if (t === 'boolean') this.emit(`if k == ${vq(f)} { cv = downcase(string!(val)) == "true" }`);
      else if (conv[t])
        this.emit(
          `if k == ${vq(f)} { n = ${conv[t]}(string!(val)) ?? null; if n == null { fail = "For input string: \\"" + string!(val) + "\\"" } else { cv = n } }`
        );
    }
    this.emit('if fail == null { . = set!(., split(k, "."), cv) }');
    this.close();
    this.close();
    if (this.bool(o.trace_match, false)) this.emit(`ingest_grok_match_index = gi`);
    this.close();
    this.close();
    this.close();
    if (pats.length > 1 && pats.some(x => !/^\^/.test(x)))
      this.note(
        'info',
        fr`grok : plusieurs motifs`,
        fr`Elasticsearch réunit les motifs en une seule alternative et garde la correspondance la plus à gauche du texte ; la traduction essaie d’abord chaque motif au début du texte, puis n’importe où, dans l’ordre. Les résultats ne diffèrent que si aucun ne correspond au début et qu’un motif suivant correspond plus tôt dans le texte.`
      );
    this.t.stats.ok++;
  },
  p_dissect(o, label) {
    const r = this.field(o, label);
    if (!r) return;
    if (!o.pattern) return this.ko(label, fr`option pattern absente`);
    const d = dissectRegex(String(o.pattern), null, true);
    if (d.warnings.length) return this.ko(label, d.warnings.join(fr` ; `));
    const ignore = this.bool(o.ignore_missing, false);
    this.read(r, 'v', ignore);
    this.open('if fail == null');
    this.open('if v == null');
    if (!ignore) this.emit(`fail = ${vq(`field [${r.path}] is null, cannot process it.`)}`);
    this.close('} else if !is_string(v) {');
    this.ind++;
    this.failCast('v', r.path, 'java.lang.String');
    this.close('} else {');
    this.ind++;
    this.emit(`m, err = parse_regex(string!(v), ${vraw(d.regex, 'r')})`);
    this.open('if err != null');
    this.emit(
      `fail = "Unable to find match for dissect pattern: " + ${vq(o.pattern)} + " against source: " + string!(v)`
    );
    this.close('} else {');
    this.ind++;
    d.fields.forEach(f => this.set(this.ref(f.field), `m.${f.group}`));
    this.close();
    this.close();
    this.close();
    this.note(
      'info',
      'dissect → parse_regex',
      fr`Le motif dissect est converti en expression régulière ancrée avec groupes nommés.`
    );
    this.t.stats.ok++;
  },
  p_kv(o, label) {
    const r = this.field(o, label);
    if (!r) return;
    if (o.field_split === undefined || o.value_split === undefined)
      return this.ko(label, fr`options field_split et value_split obligatoires`);
    const ignore = this.bool(o.ignore_missing, false);
    const prefix = (o.target_field ? `${o.target_field}.` : '') + (o.prefix || '');
    const inc = o.include_keys !== undefined ? lsList(o.include_keys).map(String) : null;
    const exc = o.exclude_keys !== undefined ? lsList(o.exclude_keys).map(String) : null;
    const trim = c => (c ? `replace(KEY, ${vraw(`^[${javaRe(c)}]+|[${javaRe(c)}]+$`, 'r')}, "")` : 'KEY');
    this.open(`if !(${this.has(r)})`);
    if (!ignore) this.emit(`fail = ${vq(`field [${r.path}] doesn't exist`)}`);
    this.close('} else {');
    this.ind++;
    this.emit(`v = ${this.get(r)}`);
    this.open('if v == null');
    if (!ignore) this.emit(`fail = ${vq(`field [${r.path}] is null, cannot extract key-value pairs.`)}`);
    this.close('} else if !is_string(v) {');
    this.ind++;
    this.failCast('v', r.path, 'java.lang.String');
    this.close('} else {');
    this.ind++;
    this.splitParts('string!(v)', o.field_split);
    // String.split : éléments vides de fin retirés
    this.emit('last = -1');
    this.emit('for_each(parts) -> |i, x| { if x != "" { last = i } }');
    this.emit('if string!(v) != "" { parts = slice!(parts, 0, last + 1) }');
    this.open('for_each(parts) -> |_i, part|');
    this.open('if fail == null');
    this.emit(`kv = split(part, ${vraw(javaRe(o.value_split), 'r')}, limit: 2)`);
    this.open('if length(kv) != 2');
    this.emit(`fail = ${vq(`field [${r.path}] does not contain value_split [${o.value_split}]`)}`);
    this.close('} else {');
    this.ind++;
    this.emit(`key = ${trim(o.trim_key).replace('KEY', () => 'string!(kv[0])')}`);
    let val = 'string!(kv[1])';
    if (this.bool(o.strip_brackets, false)) val = `replace(${val}, r'^[\\(\\[<"\\']|[\\]\\)>"\\']$', "")`;
    this.emit(`val = ${trim(o.trim_value).replace('KEY', () => val)}`); // () => : un « $' » du texte n’est pas un motif de remplacement
    const keep =
      [
        inc ? `includes([${inc.map(vq).join(', ')}], key)` : '',
        exc ? `!includes([${exc.map(vq).join(', ')}], key)` : ''
      ]
        .filter(Boolean)
        .join(' && ') || 'true';
    this.open(`if ${keep}`);
    this.emit(`path = split(${vq(prefix)} + key, ".")`);
    this.emit('old = get!(., path)');
    this.emit('oldl = if is_array(old) { array!(old) } else { [old] }');
    this.emit('. = if old == null { set!(., path, val) } else { set!(., path, push(oldl, val)) }');
    this.close();
    this.close();
    this.close();
    this.close();
    this.close();
    this.close();
    this.t.stats.ok++;
  },
  p_dot_expander(o, label) {
    if (o.field === undefined) return this.ko(label, fr`option field absente`);
    const base = o.path ? o.path.split('.') : [];
    const override = this.bool(o.override, false);
    // Chemin complet : en VRL, + ne concatène pas deux listes (append le fait)
    const cat = tail => (base.length ? `append(${this.arr(base)}, ${tail})` : tail);
    const expandOne = (keyExpr, segsExpr) => {
      this.emit(`segs = ${segsExpr}`);
      this.emit(`cur = get!(., segs)`);
      this.open('if cur != null');
      this.emit(`x = get!(., ${cat(`[${keyExpr}]`)})`);
      this.emit(`. = remove!(., ${cat(`[${keyExpr}]`)})`);
      this.emit('curl = if is_array(cur) { array!(cur) } else { [cur] }');
      this.emit('xl = if is_array(x) { array!(x) } else { [x] }');
      this.emit(override ? '. = set!(., segs, x)' : '. = set!(., segs, append(curl, xl))');
      this.close('} else {');
      this.ind++;
      // Un élément du chemin qui existe sans être un objet empêche l’expansion
      this.emit('acc = []');
      this.emit(
        `for_each(slice!(segs, 0, length(segs) - 1)) -> |_i, sg| { acc = push(acc, sg); p = get!(., acc); if fail == null && p != null && !is_object(p) { fail = "cannot expand [" + join!(segs, ".") + "], because [" + join!(acc, ".") + "] is not an object field, but a value field" } }`
      );
      this.open('if fail == null');
      this.emit(`x = get!(., ${cat(`[${keyExpr}]`)})`);
      this.emit(`. = remove!(., ${cat(`[${keyExpr}]`)})`);
      this.emit('. = set!(., segs, x)');
      this.close();
      this.close();
    };
    if (base.length) {
      this.emit(`basev = get!(., ${this.arr(base)})`);
      this.emit(`if !is_object(basev) { fail = ${vq(`field [${o.path}] not present as part of path [${o.path}]`)} }`);
    }
    if (String(o.field) === '*') {
      this.emit(`src = ${base.length ? 'object(basev) ?? {}' : '.'}`);
      this.open('for_each(keys(object!(src))) -> |_i, k0|');
      this.emit('k = string!(k0)');
      this.open('if fail == null && contains(k, ".") && !starts_with(k, ".")');
      expandOne('k', base.length ? `${cat('split(k, ".")')}` : 'split(k, ".")');
      this.close();
      this.close();
    } else {
      const f = String(o.field);
      this.open(
        `if fail == null && (get!(., ${cat(`[${vq(f)}]`)}) != null || exists(${this.vpath(base.concat([f]).map(x => x))}))`
      );
      expandOne(vq(f), `${cat(`[${f.split('.').map(vq).join(', ')}]`)}`);
      this.close();
    }
    this.t.stats.ok++;
  },
  p_drop(o, label) {
    if (this.inLoop) return this.ko(label, fr`drop dans un foreach`);
    this.t.uses.drop = true;
    this.emit('abort');
    this.t.stats.ok++;
  },
  p_fail(o, label) {
    if (o.message === undefined) return this.ko(label, fr`option message absente`);
    this.emit(`fail = ${hasMustache(o.message) ? this.tpl(String(o.message)) : vq(o.message)}`);
    this.t.stats.ok++;
  },
  p_terminate(o, label, okVar) {
    this.emit(`${okVar} = false`);
    this.t.stats.ok++;
  },
  p_pipeline(o, label) {
    if (o.name === undefined) return this.ko(label, fr`option name absente`);
    const pkgRef = ingestPipelineRef(o.name);
    if (!pkgRef && hasMustache(o.name))
      return this.ko(
        label,
        fr`pipeline dont le nom est calculé (${o.name}) : le pipeline appelé n’est connu qu’à l’exécution`
      );
    const name = pkgRef || String(o.name);
    const def = this.t.defs.get(name);
    if (!def) {
      if (this.bool(o.ignore_missing_pipeline, false)) {
        this.comment(fr`pipeline ${name} absent, ignoré (ignore_missing_pipeline)`);
        this.t.stats.ok++;
        return;
      }
      return this.ko(
        label,
        fr`le pipeline « ${name} » n’est pas dans les fichiers fournis : ajoutez sa définition pour qu’il soit traduit en place`
      );
    }
    if (this.t.stack.includes(name))
      return this.ko(
        label,
        fr`appel circulaire de pipelines (${this.t.stack.concat(name).join(' → ')}) : Elasticsearch le refuse`
      );
    this.t.called.add(name);
    this.t.stack.push(name);
    const prevPipe = this.pipeline;
    this.pipeline = name;
    const ok = this.tmp('ok');
    const ech = this.tmp('echec');
    this.comment(fr`début du pipeline ${name}`);
    this.emit(`${ok} = true`);
    this.emit(`${ech} = null`);
    this.emit(`ingest_pipeline = ${vq(name)}`);
    this.seq(def.processors, `${name}.processors`, ok, ech);
    this.pipelineFailure(def, name, ok, ech, 'fail');
    this.emit(`ingest_pipeline = ${vq(prevPipe)}`);
    this.comment(fr`fin du pipeline ${name}`);
    // L’échec du pipeline appelé, rattrapé ou non par son on_failure, devient celui du processeur pipeline
    this.emit(`fail = ${ech}`);
    this.pipeline = prevPipe;
    this.t.stack.pop();
    this.t.stats.ok++;
  },
  // Fin d’un pipeline : on_failure du pipeline s’il y en a un ; sinon l’échec part dans out (le message)
  pipelineFailure(def, name, ok, ech, out) {
    if (Array.isArray(def.on_failure) && def.on_failure.length) {
      this.open(`if !${ok} && ${ech} != null`);
      this.materialize([ech, 'ingest_on_failure_message']);
      const ok2 = this.tmp('ok');
      const f2 = this.tmp('echec');
      this.emit(`${ok2} = true`);
      this.emit(`${f2} = null`);
      this.seq(def.on_failure, `${name}.on_failure`, ok2, f2);
      this.emit(`${ech} = ${f2}`);
      this.close();
    }
    if (out !== 'fail') this.emit(`${out} = ${ech}`);
  },
  p_foreach(o, label) {
    const r = this.field(o, label);
    if (!r) return;
    if (!isObj(o.processor)) return this.ko(label, fr`option processor absente`);
    const ignore = this.bool(o.ignore_missing, false);
    const fv = this.tmp('liste');
    const outs = this.tmp('sortie');
    this.read(r, fv, ignore);
    this.open('if fail == null');
    this.open(`if ${fv} == null`);
    if (!ignore) this.emit(`fail = ${vq(`field [${r.path}] is null, cannot loop over its elements.`)}`);
    const item = this.tmp('valeur');
    const key = this.tmp('cle');
    const ok = this.tmp('ok');
    const ech = this.tmp('echec');
    const inner = mapMode => {
      // Sur une liste, _ingest._key n’existe pas : un modèle {{{_ingest._key}}} s’y rend en texte vide, comme dans Elasticsearch
      const prev = [this.value, this.key, this.inLoop];
      this.value = item;
      this.key = key;
      this.inLoop = true;
      if (!mapMode) this.emit(`${key} = null`);
      this.emit(`${ok} = true`);
      this.emit(`${ech} = null`);
      this.processor(o.processor, `${label} → processor`, ok, ech);
      this.emit(`if !${ok} { fail = ${ech} }`);
      [this.value, this.key, this.inLoop] = prev;
    };
    const ix = this.tmp('i');
    const kx = this.tmp('k');
    const vx = this.tmp('x');
    this.close(`} else if is_array(${fv}) {`);
    this.ind++;
    this.emit(`${outs} = []`);
    this.open(`for_each(array!(${fv})) -> |_${ix}, ${vx}|`);
    this.open('if fail == null');
    this.emit(`${item} = ${vx}`);
    inner(false);
    this.emit(`${outs} = push(${outs}, ${item})`);
    this.close();
    this.close();
    this.emit('if fail == null {');
    this.ind++;
    this.set(r, outs);
    this.close();
    this.close(`} else if is_object(${fv}) {`);
    this.ind++;
    this.emit(`${outs} = {}`);
    this.open(`for_each(object!(${fv})) -> |${kx}, ${vx}|`);
    this.open('if fail == null');
    this.emit(`${item} = ${vx}`);
    this.emit(`${key} = ${kx}`);
    inner(true);
    this.emit(`${outs} = set!(${outs}, [string!(${key})], ${item})`);
    this.close();
    this.close();
    this.emit('if fail == null {');
    this.ind++;
    this.set(r, outs);
    this.close();
    this.close('} else {');
    this.ind++;
    this.jtype('jt', fv);
    this.emit(`fail = "field [" + ${vq(r.path)} + "] of type [" + jt + "] cannot be cast to a list or map"`);
    this.close();
    this.close();
    this.t.stats.ok++;
  },
  p_script(o, label) {
    if (o.id !== undefined)
      return this.ko(
        label,
        fr`script enregistré « ${o.id} » : copiez sa source dans le processeur pour qu’il soit traduit`
      );
    if (o.lang && o.lang !== 'painless') return this.ko(label, fr`script en langage ${o.lang}`);
    if (typeof o.source !== 'string') return this.ko(label, fr`option source absente`);
    const idiom = ingestPruneIdiom(o.source);
    if (idiom && this.pruneIdiom(idiom, label)) {
      this.t.stats.ok++;
      return;
    }
    const env = { locals: new Map(), retVar: this.tmp('ret'), canFail: true };
    const start = this.lines.length;
    const ind = this.ind;
    const home = this.flagHome;
    this.flagHome = { at: start, ind };
    this.inlineUsed = 0;
    this.deepUsed = 0;
    try {
      const prog = ingPainless(o.source);
      env.fns = prog.fns;
      if (isObj(o.params)) this.emit(`p_params = ${this.plParams(o.params)}`);
      this.emit(`${env.retVar} = false`);
      this.plStmts(prog, env);
    } catch (e) {
      this.lines.length = start;
      this.ind = ind;
      this.flagHome = home;
      return this.ko(label, fr`script Painless : ${e.message}`, o.source);
    }
    this.flagHome = home;
    // params lus sans être déclarés : une table vide, comme dans Painless
    if (env.usesParams && !isObj(o.params)) this.lines.splice(start, 0, '  '.repeat(ind) + 'p_params = {}');
    this.condNotes(env);
    this.t.stats.ok++;
  }
});
Object.assign(IngestGen.prototype, {
  // parts = découpage de src (texte) selon le motif Java pat, anticipation et rétrospection comprises quand c’est exact
  splitParts(src, pat) {
    let plan = null;
    try {
      javaRe(pat);
    } catch (e) {
      if (!(e instanceof IngestUnsupported)) throw e;
      plan = javaSepPlan(pat);
      if (!plan) throw e;
    }
    if (!plan) {
      this.emit(`parts = split(${src}, ${vraw(javaRe(pat), 'r')})`);
      return;
    }
    this.emit(`sep_src = ${src}`);
    for (const st of plan.steps) this.emit(`sep_src = replace(sep_src, ${vraw(st.re, 'r')}, ${vq(st.rep)})`);
    this.emit(`parts = split(sep_src, ${vraw(plan.re, 'r')})`);
    if (plan.restore)
      this.emit(
        `parts = map_values(parts) -> |x| { replace(string!(x), ${vq(plan.restore.from)}, ${vq(plan.restore.to)}) }`
      );
    this.approx(
      fr`Séparateur avec anticipation`,
      fr`Le séparateur « ${pat} » est rendu sans anticipation ni rétrospection, à l’aide de caractères de contrôle (\x1D, \x1E) : un texte qui en contient serait mal découpé.`
    );
  },
  // uri_parts : découpage RFC 3986, parties décodées comme le fait java.net.URI
  p_uri_parts(o, label) {
    const r = this.field(o, label);
    if (!r) return;
    const tr = this.ref(o.target_field !== undefined ? o.target_field : 'url');
    const ignore = this.bool(o.ignore_missing, false);
    const keep = this.bool(o.keep_original, true);
    const rm = this.bool(o.remove_if_successful, false);
    this.read(r, 'v', ignore);
    this.open('if fail == null && v != null');
    this.open('if !is_string(v)');
    this.failCast('v', r.path, 'java.lang.String');
    this.close('} else {');
    this.ind++;
    this.emit(
      `m = parse_regex(string!(v), r'^(?:(?P<scheme>[A-Za-z][A-Za-z0-9+.-]*):)?(?://(?P<authority>[^/?#]*))?(?P<path>[^?#]*)(?:\\?(?P<query>[^#]*))?(?:#(?P<fragment>.*))?$') ?? null`
    );
    // Elasticsearch lit l’adresse avec java.net.URI, puis, si elle contient un caractère interdit, avec java.net.URL :
    // celle-ci ne connaît que quelques schémas et ne décode rien
    this.emit(
      "odd = match(string!(v), r'[\\s\"<>\\\\^`{|}]|%(?:[^0-9A-Fa-f]|[0-9A-Fa-f](?:[^0-9A-Fa-f]|\\z)|\\z)') || match(string(m.path) ?? \"\", r'[\\[\\]]')"
    );
    this.emit(
      'a = parse_regex(string(m.authority) ?? "", r\'^(?:(?P<ui>[^@]*)@)?(?P<host>\\[[^\\]]*\\]|[^:]*)(?::(?P<port>\\d*))?$\') ?? null'
    );
    this.open("if m == null || (odd && (a == null || !match(string!(v), r'^(?i:https?|ftp|file|jar):')))");
    this.emit('fail = "unable to parse URI [" + string!(v) + "]"');
    this.close('} else {');
    this.ind++;
    this.emit('u = {}');
    this.emit('a = object(a) ?? {}');
    const part = x => `if odd { ${x} } else { decode_percent(${x}) }`;
    this.emit('if a.host != null && a.host != "" { u.domain = a.host }');
    this.emit(`if m.fragment != null { u.fragment = ${part('string!(m.fragment)')} }`);
    this.emit(`p = ${part('(string(m.path) ?? "")')}`);
    this.emit('if m.authority != null || p != "" { u.path = p }');
    this.emit('last = replace(p, r\'^.*/\', "")');
    this.emit('if contains(p, "/") && contains(last, ".") { u.extension = replace(last, r\'^.*\\.\', "") }');
    this.emit('if a.port != null && a.port != "" { u.port = to_int(a.port) ?? null }');
    this.emit(`if m.query != null { u.query = ${part('string!(m.query)')} }`);
    this.emit('if m.scheme != null { u.scheme = m.scheme }');
    this.open('if a.ui != null');
    this.emit(`ui = ${part('string!(a.ui)')}`);
    this.emit('u.user_info = ui');
    this.emit(
      'if contains(ui, ":") { parts = split(ui, ":", limit: 2); u.username = parts[0]; u.password = parts[1] }'
    );
    this.close();
    if (keep) this.emit('u.original = v');
    if (rm && o.target_field !== undefined && o.target_field !== o.field) this.del(r, true);
    this.set(tr, 'u');
    this.close();
    this.close();
    this.close();
    this.approx(
      'uri_parts',
      fr`Le découpage suit la RFC 3986, comme java.net.URI, et à défaut java.net.URL. Une adresse mal formée peut donner un résultat différent.`
    );
  },
  p_registered_domain(o, label) {
    const r = this.field(o, label);
    if (!r) return;
    const pre = o.target_field ? `${o.target_field}.` : '';
    // Vrai par défaut, contrairement aux autres processeurs
    const ignore = this.bool(o.ignore_missing, true);
    this.read(r, 'v', ignore);
    this.open('if fail == null');
    this.emit('d = if is_string(v) { string!(v) } else { "" }');
    this.emit('e = if d != "" { parse_etld(d, plus_parts: 1) ?? null } else { null }');
    this.open('if e == null || e.etld_plus == e.etld');
    if (!ignore) this.emit('fail = "unable to set domain information for document"');
    this.close('} else {');
    this.ind++;
    this.set(this.ref(`${pre}domain`), 'd');
    // Elasticsearch rend ces deux parties en minuscules
    this.set(this.ref(`${pre}registered_domain`), 'downcase(string!(e.etld_plus))');
    this.set(this.ref(`${pre}top_level_domain`), 'downcase(string!(e.etld))');
    this.emit(
      'sub = if ends_with(d, "." + string!(e.etld_plus)) { slice!(d, 0, strlen(d) - strlen(string!(e.etld_plus)) - 1) } else { "" }'
    );
    this.emit('if sub != "" {');
    this.ind++;
    this.set(this.ref(`${pre}subdomain`), 'sub');
    this.close();
    this.close();
    this.close();
    this.note(
      'info',
      'registered_domain → parse_etld',
      fr`La liste des suffixes publics de VRL peut différer de celle d’Elasticsearch selon les versions : un suffixe récent peut être classé autrement.`
    );
    this.t.stats.ok++;
  },
  p_community_id(o, label) {
    const f = (k, d) => this.ref(o[k] !== undefined ? o[k] : d);
    const tr = f('target_field', 'network.community_id');
    const ignore = this.bool(o.ignore_missing, true);
    const g = (k, d) => this.get(f(k, d));
    this.emit(`sip = ${g('source_ip', 'source.ip')}`);
    this.emit(`dip = ${g('destination_ip', 'destination.ip')}`);
    this.emit(`sp = ${g('source_port', 'source.port')}`);
    this.emit(`dp = ${g('destination_port', 'destination.port')}`);
    this.emit(`iana = ${g('iana_number', 'network.iana_number')}`);
    this.emit(`tr = ${g('transport', 'network.transport')}`);
    this.emit(`it = ${g('icmp_type', 'icmp.type')}`);
    this.emit(`ic = ${g('icmp_code', 'icmp.code')}`);
    // Protocole : iana_number, sinon le nom du transport
    this.emit(
      'proto = if iana != null { to_int(iana) ?? null } else { get({ "icmp": 1, "igmp": 2, "tcp": 6, "udp": 17, "gre": 47, "ipv6-icmp": 58, "icmpv6": 58, "eigrp": 88, "ospf": 89, "pim": 103, "sctp": 132 }, [downcase(to_string(tr) ?? "")]) ?? null }'
    );
    this.open('if sip == null || dip == null || proto == null');
    if (!ignore) this.emit('fail = "missing fields for community_id"');
    this.close('} else {');
    this.ind++;
    this.emit('a = if proto == 1 || proto == 58 { to_int(it) ?? null } else { to_int(sp) ?? null }');
    this.emit('b = if proto == 1 || proto == 58 { to_int(ic) ?? null } else { to_int(dp) ?? null }');
    this.emit(
      `cid = community_id(source_ip: to_string(sip) ?? "", destination_ip: to_string(dip) ?? "", protocol: int!(proto), source_port: a, destination_port: b${o.seed !== undefined ? `, seed: ${Number(o.seed)}` : ''}) ?? null`
    );
    this.open('if cid == null');
    if (!ignore) this.emit('fail = "unable to compute community_id"');
    this.close('} else {');
    this.ind++;
    this.set(tr, 'cid');
    this.close();
    this.close();
    this.approx(
      'community_id',
      fr`Le calcul suit la spécification Community ID v1 (fonction community_id de VRL) ; pour l’ICMP, Elasticsearch apparie les types requête/réponse avant le calcul, ce que la traduction ne fait pas.`
    );
  },
  // user_agent : parse_user_agent (mode enriched, base uap-core comme Elasticsearch), champs renommés à la manière d’ECS
  p_user_agent(o, label) {
    const r = this.field(o, label);
    if (!r) return;
    const tr = this.ref(o.target_field !== undefined ? o.target_field : 'user_agent');
    const ignore = this.bool(o.ignore_missing, false);
    this.read(r, 'v', ignore);
    this.open('if fail == null && v != null');
    this.open('if !is_string(v)');
    this.failCast('v', r.path, 'java.lang.String');
    this.close('} else {');
    this.ind++;
    this.emit('ua = parse_user_agent(string!(v), mode: "enriched")');
    this.emit('out = { "original": v, "os": {}, "device": {} }');
    this.emit('ver = [ua.browser.major, ua.browser.minor, ua.browser.patch]');
    this.emit('out.name = if ua.browser.family == null { "Other" } else { ua.browser.family }');
    this.emit('vs = filter(ver) -> |_i, x| { x != null }');
    this.emit('if length(vs) > 0 { out.version = join!(vs, ".") }');
    // Quatrième nombre d’une version (84.0.4147.89) : uap-core le lit, VRL ne le donne que dans la version entière
    this.emit('full = parse_regex(string(ua.browser.version) ?? "", r\'^(?P<v>\\d+\\.\\d+\\.\\d+\\.\\d+)\') ?? null');
    this.emit(
      'if full != null && length(vs) == 3 && starts_with(string!(full.v), join!(vs, ".") + ".") { out.version = full.v }'
    );
    this.emit('if ua.os.family != null { out.os.name = ua.os.family }');
    this.emit('ov = filter([ua.os.major, ua.os.minor, ua.os.patch]) -> |_i, x| { x != null }');
    this.emit(
      'if length(ov) > 0 { out.os.version = join!(ov, "."); out.os.full = string!(ua.os.family) + " " + join!(ov, ".") }'
    );
    this.emit('out.device.name = if ua.device.family == null { "Other" } else { ua.device.family }');
    if (this.bool(o.extract_device_type, false))
      this.emit('if ua.device.category != null { out.device.type = ua.device.category }');
    this.emit('if length(out.os) == 0 { del(out.os) }');
    this.set(tr, 'out');
    this.close();
    this.close();
    this.approx(
      'user_agent → parse_user_agent',
      fr`Les deux s’appuient sur les expressions d’uap-core, mais dans des versions qui peuvent différer : vérifiez les navigateurs récents. properties et regex_file ne sont pas repris.`
    );
  },
  p_geoip(o, label) {
    const r = this.field(o, label);
    if (!r) return;
    const tr = this.ref(o.target_field !== undefined ? o.target_field : 'geoip');
    const ignore = this.bool(o.ignore_missing, false);
    const db = String(o.database_file || 'GeoLite2-City.mmdb');
    const table = compName('geoip_' + db.replace(/\.mmdb$/i, ''));
    this.t.enrich[table] = { type: 'geoip', path: `/etc/vector/${db}` };
    this.read(r, 'v', ignore);
    this.open('if fail == null && v != null');
    this.emit(`ip = if is_array(v) { array!(v)[0] } else { v }`);
    this.open('if !is_string(ip) || !(is_ipv4(string!(ip)) || is_ipv6(string!(ip)))');
    this.emit(`ips = ${jstrOf('ip')}`);
    this.emit(`fail = "'" + ips + "' is not an IP string literal."`);
    this.close('} else {');
    this.ind++;
    this.emit(`g = get_enrichment_table_record(${vq(table)}, { "ip": ip }) ?? null`);
    // Champs MaxMind de Vector → champs d’Elasticsearch ; une adresse absente de la base ne pose rien
    this.open('if g != null');
    this.emit('out = {}');
    // Propriétés demandées, ou celles qu’Elasticsearch écrit par défaut selon le type de base
    const kind = /asn/i.test(db) ? 'asn' : /country/i.test(db) ? 'country' : 'city';
    const DEFAULTS = {
      asn: ['ip', 'asn', 'organization_name'],
      country: ['continent_name', 'country_name', 'country_iso_code'],
      city: [
        'continent_name',
        'country_name',
        'country_iso_code',
        'region_iso_code',
        'region_name',
        'city_name',
        'location'
      ]
    };
    const KNOWN = {
      asn: ['ip', 'asn', 'organization_name', 'network'],
      country: ['ip', 'continent_code', 'continent_name', 'country_iso_code', 'country_name'],
      city: [
        'ip',
        'continent_code',
        'continent_name',
        'country_iso_code',
        'country_name',
        'region_iso_code',
        'region_name',
        'city_name',
        'timezone',
        'location',
        'postal_code'
      ]
    };
    const props = o.properties !== undefined ? lsList(o.properties).map(String) : DEFAULTS[kind];
    const bad = props.filter(p => !KNOWN[kind].includes(p));
    if (bad.length)
      return this.ko(
        label,
        fr`propriété${bad.length > 1 ? 's' : ''} ${bad.map(x => fr`« ${x} »`).join(', ')} inconnue${bad.length > 1 ? 's' : ''} pour une base ${kind} (Elasticsearch refuse ce pipeline)`
      );
    const CONT = `{ "AF": "Africa", "AN": "Antarctica", "AS": "Asia", "EU": "Europe", "NA": "North America", "OC": "Oceania", "SA": "South America" }`;
    const LINE = {
      ip: 'out.ip = ip',
      asn: 'if g.autonomous_system_number != null { out.asn = g.autonomous_system_number }',
      organization_name:
        'if g.autonomous_system_organization != null { out.organization_name = g.autonomous_system_organization }',
      continent_code: 'if g.continent_code != null { out.continent_code = g.continent_code }',
      continent_name: `if g.continent_code != null { cn = get(${CONT}, [string!(g.continent_code)]) ?? null; if cn != null { out.continent_name = cn } }`,
      country_name: 'if g.country_name != null { out.country_name = g.country_name }',
      country_iso_code: 'if g.country_code != null { out.country_iso_code = g.country_code }',
      region_name: 'if g.region_name != null { out.region_name = g.region_name }',
      region_iso_code:
        'if g.country_code != null && g.region_code != null { out.region_iso_code = string!(g.country_code) + "-" + string!(g.region_code) }',
      city_name: 'if g.city_name != null { out.city_name = g.city_name }',
      location:
        'if g.latitude != null && g.longitude != null { out.location = { "lat": g.latitude, "lon": g.longitude } }',
      timezone: 'if g.timezone != null { out.timezone = g.timezone }',
      postal_code: 'if g.postal_code != null { out.postal_code = g.postal_code }'
    };
    for (const p of props) if (LINE[p]) this.emit(LINE[p]);
    if (props.includes('network'))
      this.approx(
        fr`geoip : network`,
        fr`La table d’enrichissement de Vector ne donne pas le réseau (CIDR) de la plage MaxMind : la propriété network n’est pas écrite.`
      );
    this.emit('if length(out) > 0 {');
    this.ind++;
    this.set(tr, 'out');
    this.close();
    this.close();
    this.close();
    this.close();
    this.approx(
      fr`geoip → table d’enrichissement`,
      fr`Une table geoip (${db}) est déclarée dans enrichment_tables : montez la base MaxMind dans le conteneur Vector : sans elle, Vector refuse la configuration (error[E401]) ; le nom du continent est déduit de son code).`
    );
  },
  p_csv(o, label) {
    const r = this.field(o, label);
    if (!r) return;
    const cols = lsList(o.target_fields).map(String);
    if (!cols.length) return this.ko(label, fr`option target_fields absente`);
    const sep = String(o.separator === undefined ? ',' : o.separator);
    if (o.quote !== undefined && String(o.quote) !== '"')
      return this.ko(label, fr`caractère de citation « ${o.quote} » : parse_csv de VRL ne connaît que "`);
    const ignore = this.bool(o.ignore_missing, false);
    const trim = this.bool(o.trim, false);
    this.read(r, 'v', ignore);
    this.open('if fail == null');
    this.open('if v == null');
    if (!ignore) this.emit(`fail = ${vq(`field [${r.path}] is null, cannot process it.`)}`);
    this.close('} else if !is_string(v) {');
    this.ind++;
    this.failCast('v', r.path, 'java.lang.String');
    this.close('} else {');
    this.ind++;
    // Elasticsearch lit une cellule entre guillemets précédée d’espaces ; parse_csv garderait les guillemets dans la valeur
    if (/\s/.test(sep)) this.emit('line = string!(v)');
    else {
      const quoted = '"(?:[^"]|"")*"';
      const gap = `${escRe(sep)}[ \\t]+`;
      this.emit(
        `line = replace_with(string!(v), ${vraw(`${quoted}|${gap}${quoted}`, 'r')}) -> |m| { replace(m.string, ${vraw(`^${gap}`, 'r')}, ${vq(sep)}) }`
      );
    }
    this.emit(`row, err = parse_csv(line, delimiter: ${vq(sep)})`);
    this.open('if err != null');
    this.emit('fail = "Unmatched quote"');
    this.close('} else {');
    this.ind++;
    cols.forEach((c, k) => {
      this.emit(`cell = row[${k}]`);
      if (trim) this.emit('if cell != null { cell = strip_whitespace(string!(cell)) }');
      // Une cellule vide n’est pas écrite, sauf empty_value
      this.open(o.empty_value !== undefined ? 'if cell != null' : 'if cell != null && cell != ""');
      if (o.empty_value !== undefined)
        this.emit(`cell_out = if cell == "" { ${this.valueSource(o.empty_value)} } else { cell }`);
      this.set(this.ref(c), o.empty_value !== undefined ? 'cell_out' : 'cell');
      this.close();
    });
    this.close();
    this.close();
    this.close();
    this.approx(
      'csv → parse_csv',
      fr`parse_csv de VRL suit le format CSV standard ; Elasticsearch tolère moins les guillemets au milieu d’une cellule.`
    );
  },
  p_reroute(o, label, okVar) {
    // Le document change de destination et le pipeline s’arrête ; le pipeline par défaut de la destination n’est pas joué
    if (o.destination !== undefined) {
      this.t.uses.meta = true;
      this.emit(`%_index = ${hasMustache(o.destination) ? this.tpl(String(o.destination)) : vq(o.destination)}`);
    } else {
      // Premier candidat non vide de dataset et de namespace, nettoyé comme le fait Elasticsearch
      const pick = (k, d, dflt, bad) => {
        this.emit(`${k} = null`);
        for (const x of lsList(o[k] !== undefined ? o[k] : d).map(String)) {
          this.open(`if ${k} == null`);
          this.emit(`c = ${hasMustache(x) ? this.tpl(x) : vq(x)}`);
          this.emit(`if c != "" { ${k} = replace(downcase(c), r'${bad}', "_") }`);
          this.close();
        }
        this.emit(`if ${k} == null { ${k} = ${vq(dflt)} }`);
      };
      pick('dataset', '{{data_stream.dataset}}', 'generic', '[\\\\/*?"<>| ,#:-]');
      pick('namespace', '{{data_stream.namespace}}', 'default', '[\\\\/*?"<>| ,#:]');
      this.emit('.data_stream.dataset = dataset');
      this.emit('.data_stream.namespace = namespace');
      this.emit('.event.dataset = dataset');
      this.t.uses.meta = true;
      this.emit('%_index = (string(.data_stream.type) ?? "logs") + "-" + dataset + "-" + namespace');
    }
    this.emit(`${okVar} = false`);
    this.approx(
      'reroute',
      fr`Le document change de destination (%_index, data_stream.*) et le pipeline s’arrête ; Elasticsearch jouerait ensuite le pipeline par défaut de la nouvelle destination, ce que la traduction ne fait pas.`
    );
  },
  /*
   * fingerprint : l’empreinte d’Elasticsearch, octet pour octet. Le sel, puis pour chaque valeur un octet nul et ses
   * octets : texte en UTF-8, entier sur 4 octets (8 au-delà de 32 bits) petit-boutiste, booléen 1 ou 2 ; les listes
   * dans l’ordre, les tables par clé triée (clé puis valeur). Un nombre décimal ou une profondeur au-delà de deux
   * niveaux sont approchés (texte JSON), l’empreinte peut alors différer.
   */
  p_fingerprint(o, label) {
    const fields = lsList(o.fields).map(String).sort();
    if (!fields.length) return this.ko(label, fr`option fields absente`);
    const method = String(o.method || 'SHA-1').toUpperCase();
    const hash = {
      'SHA-1': 'sha1(fp)',
      MD5: 'md5(fp)',
      'SHA-256': 'sha2(fp, variant: "SHA-256")',
      'SHA-512': 'sha2(fp, variant: "SHA-512")'
    }[method];
    if (!hash) return this.ko(label, fr`méthode ${o.method} : VRL n’a pas de MurmurHash3`);
    const tr = this.ref(o.target_field !== undefined ? o.target_field : 'fingerprint');
    const ignore = this.bool(o.ignore_missing, false);
    // Valeur de départ lue par get : VRL évaluerait sinon sha1(fp) à la compilation, avec la valeur initiale
    // (les ajouts faits dans les boucles for_each ne sont pas suivis par sa propagation des constantes)
    this.emit(`fp = string!(get!({ "sel": ${vq(o.salt ? String(o.salt) : '')} }, ["sel"]))`);
    this.emit('fpv = []');
    for (const f of fields) {
      const r = this.ref(f);
      this.emit(`x = ${this.get(r)}`);
      this.emit(
        `if x == null { ${ignore ? 'null' : `fail = ${vq(`missing field [${f}] when calculating fingerprint`)}`} } else { fpv = push(fpv, x) }`
      );
    }
    const scalar = (x, w) => {
      // Octets d’une valeur simple, ajoutés à fp
      this.open(`if is_string(${x})`);
      this.emit(`fp = fp + "\\u{0}" + string!(${x})`);
      this.close(`} else if is_boolean(${x}) {`);
      this.ind++;
      this.emit(`fp = if bool!(${x}) { fp + "\\u{0}\\u{1}" } else { fp + "\\u{0}\\u{2}" }`);
      this.close(`} else if ${x} == null {`);
      this.ind++;
      this.emit('fp = fp + "\\u{0}"');
      this.close(`} else if is_integer(${x}) && int!(${x}) >= -2147483648 && int!(${x}) <= 2147483647 {`);
      this.ind++;
      this.emit(`u = int!(${x}); if u < 0 { u = u + 4294967296 }`);
      this.emit('h = "00000000" + format_int!(u, base: 16); h = slice!(h, strlen(h) - 8)');
      this.emit(
        'fp = fp + "\\u{0}" + decode_base16!(slice!(h, 6, 8) + slice!(h, 4, 6) + slice!(h, 2, 4) + slice!(h, 0, 2))'
      );
      this.close(`} else if is_integer(${x}) && int!(${x}) >= 0 {`);
      this.ind++;
      this.emit(`h = "0000000000000000" + format_int!(int!(${x}), base: 16); h = slice!(h, strlen(h) - 16)`);
      this.emit(
        'fp = fp + "\\u{0}" + decode_base16!(slice!(h, 14, 16) + slice!(h, 12, 14) + slice!(h, 10, 12) + slice!(h, 8, 10) + slice!(h, 6, 8) + slice!(h, 4, 6) + slice!(h, 2, 4) + slice!(h, 0, 2))'
      );
      this.close('} else {');
      this.ind++;
      this.emit(`fp = fp + "\\u{0}" + encode_json(${x})`);
      this.emit(`${w} = true`);
      this.close();
    };
    this.emit('approche = false');
    this.open('if fail == null && length(fpv) > 0');
    this.open('for_each(fpv) -> |_i, x1|');
    this.open('if is_array(x1)');
    this.open('for_each(array!(x1)) -> |_j, x2|');
    this.emit('if is_array(x2) || is_object(x2) { fp = fp + "\\u{0}" + encode_json(x2); approche = true } else {');
    this.ind++;
    scalar('x2', 'approche');
    this.close();
    this.close();
    this.close('} else if is_object(x1) {');
    this.ind++;
    this.open('for_each(keys(object!(x1))) -> |_j, k2|');
    this.emit('fp = fp + "\\u{0}" + k2');
    this.emit('x2 = get!(x1, [k2])');
    this.emit('if is_array(x2) || is_object(x2) { fp = fp + "\\u{0}" + encode_json(x2); approche = true } else {');
    this.ind++;
    scalar('x2', 'approche');
    this.close();
    this.close();
    this.close('} else {');
    this.ind++;
    scalar('x1', 'approche');
    this.close();
    this.close();
    this.emit(`out = encode_base64(decode_base16!(${hash}))`);
    this.set(tr, 'out');
    this.close();
    this.note(
      'info',
      'fingerprint',
      fr`L’empreinte est calculée comme par Elasticsearch pour le texte, les entiers, les booléens et les listes ou tables de premier niveau ; un nombre décimal, une date ou une imbrication plus profonde donnent une empreinte différente (mais stable).`
    );
    if (tr.kind === 'meta')
      this.note(
        'info',
        'fingerprint → _id',
        fr`L’empreinte servait d’identifiant de document (_id) à Elasticsearch : elle est rangée dans %_id, que la table ClickHouse ne reçoit pas ; une table ReplacingMergeTree peut s’en servir pour dédoublonner si vous l’écrivez dans une colonne.`
      );
    this.t.stats.ok++;
  }
});

/* ---------- Ensemble de pipelines d’ingestion → configuration Vector ---------- */
// Pipelines appelés par un processeur pipeline (à toute profondeur) : ils sont traduits en place chez l’appelant
function ingestCalls(def) {
  const out = new Set();
  (function walk(list) {
    for (const p of Array.isArray(list) ? list : []) {
      if (!isObj(p)) continue;
      for (const [type, o] of Object.entries(p)) {
        if (!isObj(o)) continue;
        if (type === 'pipeline' && typeof o.name === 'string') {
          const n = ingestPipelineRef(o.name) || (hasMustache(o.name) ? null : o.name);
          if (n) out.add(n);
        }
        if (type === 'foreach' && isObj(o.processor)) walk([o.processor]);
        walk(o.on_failure);
      }
    }
  })((def.processors || []).concat(def.on_failure || []));
  return out;
}
/*
 * Un pipeline → programme VRL. Les métadonnées d’échec sont des variables ; un échec que ni on_failure ni
 * ignore_failure ne rattrape rend le document d’origine, marqué %ingest_failure (message, processeur, pipeline),
 * comme le failure store d’Elasticsearch.
 */
/*
 * Variables qui traversent les processeurs de premier niveau : quand un pipeline est coupé en plusieurs transforms
 * remap, elles passent de l’un à l’autre par les métadonnées de l’événement (%ingest_etat). Les autres variables
 * sont locales à un processeur. Le type de chacune est rétabli à la lecture (VRL type %… comme « any »).
 */
const INGEST_STATE = [
  ['doc0', 'object!(%ingest_etat.doc0)'],
  ['ok', 'bool!(%ingest_etat.ok)'],
  ['echec', 'if %ingest_etat.echec == null { null } else { string!(%ingest_etat.echec) }'],
  ['fail', 'if %ingest_etat.fail == null { null } else { string!(%ingest_etat.fail) }'],
  ['ingest_on_failure_message', 'if %ingest_etat.message == null { null } else { string!(%ingest_etat.message) }'],
  ['ingest_on_failure_processor_type', 'if %ingest_etat.type == null { null } else { string!(%ingest_etat.type) }'],
  ['ingest_on_failure_processor_tag', 'if %ingest_etat.tag == null { null } else { string!(%ingest_etat.tag) }'],
  ['ingest_on_failure_pipeline', 'if %ingest_etat.pipeline == null { null } else { string!(%ingest_etat.pipeline) }'],
  ['ingest_pipeline', 'string!(%ingest_etat.nom)'],
  ['w_d', 'if %ingest_etat.diag == null { null } else { object!(%ingest_etat.diag) }'],
  ['ingest_timestamp', 'timestamp!(%ingest_etat.horodatage)'],
  ['ingest_grok_match_index', 'if %ingest_etat.grok == null { null } else { int!(%ingest_etat.grok) }']
];
const INGEST_STATE_KEY = {
  doc0: 'doc0',
  ok: 'ok',
  echec: 'echec',
  fail: 'fail',
  ingest_on_failure_message: 'message',
  ingest_on_failure_processor_type: 'type',
  ingest_on_failure_processor_tag: 'tag',
  ingest_on_failure_pipeline: 'pipeline',
  ingest_pipeline: 'nom',
  w_d: 'diag',
  ingest_timestamp: 'horodatage',
  ingest_grok_match_index: 'grok'
};
// Taille visée d’un transform : le compilateur de VRL retype chaque bloc à chaque niveau d’imbrication, et le coût
// croît comme le carré du nombre de champs écrits ; des transforms d’une trentaine de Ko compilent en quelques secondes.
const INGEST_CHUNK = 30000;

// Rend les programmes VRL du pipeline : un seul si court, sinon une suite de transforms qui se passent l’état
function ingestProgram(name, def, t) {
  const g = new IngestGen(t, name);
  g.comment(fr`Pipeline d’ingestion ${name}${def.description ? ` — ${String(def.description).split('\n')[0]}` : ''}`);
  g.emit('doc0 = .');
  g.emit('ok = true');
  g.emit('echec = null');
  g.emit('fail = null');
  ['message', 'processor_type', 'processor_tag', 'pipeline'].forEach(k => g.emit(`ingest_on_failure_${k} = null`));
  g.emit(`ingest_pipeline = ${vq(name)}`);
  g.emit('w_d = null');
  const body = new IngestGen(t, name);
  body.ind = g.ind;
  t.stack = [name];
  body.seq(def.processors, 'processors', 'ok', 'echec');
  body.pipelineFailure(def, name, 'ok', 'echec', 'echec');
  if (t.uses.timestamp) g.emit('ingest_timestamp = now()');
  if (t.uses.grok) g.emit('ingest_grok_match_index = null');
  if (body.lines.some(l => /ingest_grok_match_index/.test(l))) g.emit('ingest_grok_match_index = null');
  const head = g.lines.slice();
  g.lines = [];
  g.comment(
    fr`Échec non rattrapé : Elasticsearch refuse le document ; il est rendu tel qu’il est arrivé, avec la cause`
  );
  g.open('if echec != null');
  g.materialize(['echec', 'ingest_on_failure_message']);
  g.emit('. = doc0');
  g.emit(
    '%ingest_failure = { "message": echec, "processor_type": ingest_on_failure_processor_type, "processor_tag": ingest_on_failure_processor_tag, "pipeline": ingest_on_failure_pipeline }'
  );
  g.close();
  const tail = g.lines;
  const tidy = ls =>
    ls
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim() + '\n';
  const total = head.join('\n').length + body.lines.join('\n').length + tail.join('\n').length;
  if (total <= INGEST_CHUNK) return [tidy([...head, ...body.lines, '', ...tail])];

  // Coupure aux points de coupure de la suite principale (processeurs de premier niveau, appels de pipeline à plat)
  const marks = new Set(body.marks);
  const groups = [];
  let cur = [];
  let size = 0;
  body.lines.forEach((l, i) => {
    if (marks.has(i) && size >= INGEST_CHUNK) {
      groups.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(l);
    size += l.length + 1;
  });
  groups.push(cur);
  if (groups.length === 1) return [tidy([...head, ...body.lines, '', ...tail])];
  const mentions = (ls, v) => {
    const re = new RegExp(`(^|[^A-Za-z0-9_])${v}([^A-Za-z0-9_]|$)`);
    return ls.some(l => re.test(l));
  };
  // Variables portées d’un transform à l’autre : celles du pipeline, et celles des appels de pipeline à plat
  const statics = INGEST_STATE.filter(([v]) => mentions([...head, ...body.lines, ...tail], v));
  const dynamic = (t.carry || []).map(c => [
    c.v,
    c.kind === 'bool'
      ? `bool!(%ingest_etat.${c.v})`
      : `if %ingest_etat.${c.v} == null { null } else { string!(%ingest_etat.${c.v}) }`
  ]);
  const keyOf = v => INGEST_STATE_KEY[v] || v;
  const load = vars => vars.map(([v, e]) => `${v} = ${e}`);
  const store = vars => `%ingest_etat = { ${vars.map(([v]) => `${vq(keyOf(v))}: ${v}`).join(', ')} }`;
  // Une variable dynamique n’est portée qu’une fois déclarée : elle est écrite par le transform où elle apparaît
  const seen = new Set();
  const out = [];
  groups.forEach((ls, k) => {
    const last = k === groups.length - 1;
    const before = statics.concat(dynamic.filter(([v]) => seen.has(v)));
    dynamic.forEach(([v]) => {
      if (mentions(ls, v)) seen.add(v);
    });
    const after = statics.concat(dynamic.filter(([v]) => seen.has(v)));
    const parts = [];
    if (k === 0) parts.push(...head);
    else parts.push(...load(last ? before.filter(([v]) => mentions([...ls, ...tail], v)) : before));
    parts.push(...ls);
    if (last) {
      parts.push('', ...tail, 'del(%ingest_etat)');
    } else parts.push('', store(after));
    out.push(tidy(parts));
  });
  return out;
}
/*
 * inputs : [{ text, name }]. Chaque pipeline lu devient un programme VRL ; ceux qu’aucun autre n’appelle reçoivent
 * leur transform remap, aiguillé selon data_stream (Elastic Agent) ou @metadata.pipeline (modules Beats).
 */
export function translateIngest(inputs, cfg, opts) {
  opts = opts || {};
  const notes = makeNotes();
  const defs = new Map();
  const errors = [];
  for (const inp of [].concat(inputs)) {
    const r = ingestRead(inp.text, inp.name);
    r.errors.forEach(e => errors.push(fr`${inp.name || fr`entrée`} : ${e}`));
    for (const p of r.pipelines) {
      if (defs.has(p.name))
        notes.add(
          'warn',
          fr`Pipeline « ${p.name} » défini deux fois`,
          fr`La dernière définition lue est gardée, comme le ferait un second PUT.`
        );
      defs.set(p.name, p.def);
    }
  }
  errors.forEach(e => notes.add('err', fr`Lecture impossible`, e));
  if (!defs.size) return { error: errors[0] || fr`aucun pipeline d’ingestion lisible`, notes: notes.list };
  const called = new Set();
  for (const d of defs.values()) ingestCalls(d).forEach(n => called.add(n));
  let tops = [...defs.keys()].filter(n => !called.has(n));
  if (!tops.length) tops = [...defs.keys()];
  const pipelines = [];
  const enrich = {};
  const stats = { ok: 0, approx: 0, ko: 0 };
  const used = new Set(['agent_in', 'aiguillage', 'bilan', fr`sortie`, 'echecs']);
  // AI help : un script ou un processeur non traduit devient un trou (bloc VRL), ancré dans son commentaire « À REPRENDRE »
  const holes = aihHoles('ingest');
  for (const name of tops) {
    const pn = makeNotes();
    const t = {
      holes,
      pipeline: name,
      notes: pn,
      stats: { ok: 0, approx: 0, ko: 0 },
      defs,
      stack: [],
      called: new Set(),
      k: 0,
      uses: {},
      enrich,
      processors: 0
    };
    let vrls;
    try {
      vrls = ingestProgram(name, defs.get(name), t);
    } catch (e) {
      if (e instanceof RangeError) {
        pn.add('err', fr`Pipeline trop imbriqué`, fr`La traduction a dépassé la profondeur permise.`);
        vrls = [''];
      } else throw e;
    }
    const vrl = vrls.join(fr`
# ---- transform suivant ----
`);
    if (t.uses.meta)
      pn.add(
        'info',
        fr`Métadonnées _index, _id…`,
        fr`Les métadonnées du document (ctx._index…) sont rangées dans celles de l’événement Vector (%_index…), sans être écrites dans la table.`
      );
    if (t.uses.drop)
      pn.add(
        'info',
        'drop → abort',
        fr`Un document supprimé par drop n’est pas écrit : le programme s’arrête (abort) et Vector écarte l’événement.`
      );
    const r = { notes: pn.list, stats: t.stats };
    for (const k of Object.keys(stats)) stats[k] += t.stats[k];
    for (const n of pn.list) notes.add(n.level, tops.length > 1 ? `[${name}] ${n.title}` : n.title, n.detail);
    const tn = uniq(used, compName(`ingest_${name}`));
    // Un pipeline long devient une suite de transforms : tn en tête, puis tn_2, tn_3… (le dernier alimente le bilan)
    const chain = [tn];
    for (let k = 2; k <= vrls.length; k++) chain.push(uniq(used, `${tn}_${k}`));
    pipelines.push({
      name,
      transform: tn,
      chain,
      verdict: verdictOf(r),
      stats: t.stats,
      notes: pn.list.length,
      processors: t.processors,
      calls: [...t.called],
      vrl,
      vrls
    });
  }
  const unused = [...defs.keys()].filter(n => !tops.includes(n) && !pipelines.some(p => p.calls.includes(n)));
  if (unused.length)
    notes.add(
      'info',
      fr`Pipelines appelés seulement`,
      fr`${unused.join(', ')} : appelé${unused.length > 1 ? 's' : ''} par un pipeline qui n’est pas traduit.`
    );
  // Configuration Vector : Elastic Agent (sortie Logstash) ou Beats, puis les pipelines, puis le bilan des échecs
  const isrc = cfg.vector.ingest_source || {};
  const listen = isrc.address || '0.0.0.0:5044';
  const itls = isrc.tls || {};
  const sources = { agent_in: { type: 'logstash', address: listen } };
  if (itls.crt_file && itls.key_file) {
    sources.agent_in.tls = { enabled: true, crt_file: itls.crt_file, key_file: itls.key_file };
    if (itls.ca_file) sources.agent_in.tls.ca_file = itls.ca_file;
    if (itls.verify_client) {
      sources.agent_in.tls.verify_certificate = true;
      if (!itls.ca_file)
        notes.add(
          'info',
          fr`Certificats clients de la source`,
          fr`Aucune ca_file : Vector vérifiera les certificats clients avec les autorités du système.`
        );
    }
  } else {
    notes.add(
      'warn',
      fr`Source Elastic Agent sans TLS`,
      fr`Vector écoute sur ${listen} en clair : tout hôte qui atteint ce port peut y envoyer des documents. Renseignez vector.ingest_source.tls (crt_file et key_file, et verify_client avec ca_file pour exiger un certificat des agents), restreignez vector.ingest_source.address, et activez ssl dans la sortie Logstash d’Elastic Agent.`
    );
  }
  if (cfg.vector.log_namespace !== false) sources.agent_in.log_namespace = true;
  const transforms = {};
  const graph = {
    nodes: [
      {
        id: 'agent_in',
        kind: 'source',
        type: 'logstash',
        label: fr`Elastic Agent, Beats`,
        detail: `${listen}${sources.agent_in.tls ? ' (TLS)' : ''}`
      }
    ],
    edges: []
  };
  let feeds = ['agent_in'];
  if (pipelines.length > 1) {
    // Aiguillage : data_stream.type-data_stream.dataset (Elastic Agent) ou @metadata.pipeline (Beats vers Logstash)
    const route = {};
    for (const p of pipelines) {
      const m = /^(logs|metrics|traces|synthetics|profiling)-(.+?)-\d+\.\d+\.\d+(?:-.+)?$/.exec(p.name);
      const byMeta = `."@metadata".pipeline == ${vq(p.name)}`;
      route[p.transform] = m
        ? `(.data_stream.type == ${vq(m[1])} && .data_stream.dataset == ${vq(m[2])}) || ${byMeta}`
        : byMeta;
      if (!m)
        notes.add(
          'warn',
          fr`Aiguillage de « ${p.name} »`,
          fr`Ce nom ne suit pas la convention des intégrations (logs-<dataset>-<version>) : seuls les événements dont @metadata.pipeline vaut « ${p.name} » y passent. Elastic Agent choisit le pipeline par le modèle d’index du data stream : adaptez la condition au besoin.`
        );
    }
    transforms.aiguillage = { type: 'route', inputs: ['agent_in'], reroute_unmatched: true, route };
    graph.nodes.push({
      id: 'aiguillage',
      kind: 'transform',
      type: 'route',
      label: fr`Aiguillage`,
      detail: `${pipelines.length} pipelines`
    });
    graph.edges.push(['agent_in', 'aiguillage']);
    feeds = null;
  }
  for (const p of pipelines) {
    const inputs = feeds || [`aiguillage.${p.transform}`];
    p.chain.forEach((id, k) => {
      transforms[id] = { type: 'remap', inputs: k ? [p.chain[k - 1]] : inputs, drop_on_abort: true, source: p.vrls[k] };
    });
    graph.nodes.push({
      id: p.transform,
      kind: 'transform',
      type: 'remap',
      label: p.name,
      detail: fr`${p.processors} processeur${p.processors > 1 ? 's' : ''}${p.chain.length > 1 ? `, ${p.chain.length} transforms` : ''}`,
      todo: p.verdict === 'todo'
    });
    graph.edges.push([inputs[0].split('.')[0], p.transform]);
  }
  // Bilan : les documents en échec partent à part (failure store), les autres vers la sortie
  const bilanIn = pipelines
    .map(p => p.chain[p.chain.length - 1])
    .concat(pipelines.length > 1 ? ['aiguillage._unmatched'] : []);
  transforms.bilan = {
    type: 'route',
    inputs: bilanIn,
    reroute_unmatched: true,
    route: { echecs: 'exists(%ingest_failure)' }
  };
  graph.nodes.push({ id: 'bilan', kind: 'transform', type: 'route', label: fr`Bilan`, detail: fr`échecs à part` });
  pipelines.forEach(p => graph.edges.push([p.transform, 'bilan']));
  if (pipelines.length > 1) graph.edges.push(['aiguillage', 'bilan']);
  const v = { ns: cfg.vector.log_namespace !== false, env: new Set(), note: (l, t2, d) => notes.add(l, t2, d) };
  let sinks;
  const toCh = !opts.sinks && cfg.vector.elasticsearch_output === 'clickhouse';
  if (opts.sinks) sinks = opts.sinks(cfg, ['bilan._unmatched'], notes);
  else if (toCh) {
    // Destination d’Elasticsearch : _index si un processeur l’a posé, sinon le data stream type-dataset-namespace
    const index = {
      pre: [
        'ix = to_string(%_index) ?? ""',
        'ixd = (to_string(.data_stream.type) ?? "logs") + "-" + (to_string(.data_stream.dataset) ?? "generic") + "-" + (to_string(.data_stream.namespace) ?? "default")',
        'ixf = ixd',
        'if ix != "" {',
        '  ixf = ix',
        '}'
      ],
      expr: 'ixf'
    };
    const r = clickhouseOutput(v, cfg, index, fr`Sortie`);
    for (const [lv, t2, d] of r.notes) notes.add(lv, t2, d);
    transforms.sortie_lignes = { type: 'remap', inputs: ['bilan._unmatched'], source: r.shape };
    graph.nodes.push({
      id: 'sortie_lignes',
      kind: 'transform',
      type: 'remap',
      label: fr`Mise en forme ClickHouse`,
      detail: fr`colonnes de la table`
    });
    graph.edges.push(['bilan', 'sortie_lignes']);
    r.sink.inputs = ['sortie_lignes'];
    sinks = { sortie: r.sink };
  } else sinks = { sortie: { type: 'console', inputs: ['bilan._unmatched'], encoding: { codec: 'json' } } };
  sinks.echecs = {
    type: 'file',
    inputs: ['bilan.echecs'],
    path: '/var/lib/vector/ingest-echecs-%Y-%m-%d.ndjson',
    encoding: { codec: 'json' }
  };
  for (const [n, k] of Object.entries(sinks)) {
    graph.nodes.push({
      id: n,
      kind: 'sink',
      type: k.type,
      label: n === 'echecs' ? fr`Documents en échec` : fr`Sortie`,
      detail: k.type
    });
    graph.edges.push([k.inputs[0].split('.')[0], n]);
  }
  notes.add(
    'info',
    fr`Documents en échec`,
    fr`Un document qu’Elasticsearch aurait refusé est écrit dans /var/lib/vector/ingest-echecs-*.ndjson tel qu’il est arrivé, avec la cause dans les métadonnées (%ingest_failure) : remplacez cette sortie par la vôtre.`
  );
  if (!opts.sinks && !toCh)
    notes.add(
      'info',
      fr`Sortie console`,
      fr`Les documents traités sont écrits sur la sortie standard : remplacez le sink « sortie » par la destination voulue, ou choisissez vector.elasticsearch_output: clickhouse pour écrire dans ClickHouse.`
    );
  const doc = vectorDocument(
    v,
    { sources, transforms, sinks, enrich },
    cfg,
    fr`depuis ${defs.size} pipeline${defs.size > 1 ? 's' : ''} d’ingestion Elasticsearch`
  );
  const order = { err: 0, warn: 1, opt: 2, info: 3 };
  notes.list.sort((a, b) => order[a.level] - order[b.level]);
  const result = {
    config: doc.config,
    yaml: doc.yaml,
    toml: doc.toml,
    notes: notes.list,
    stats,
    graph,
    pipelines,
    holes: holes.finish(doc.yaml),
    env: [...v.env],
    sentence: fr`${pipelines.length} pipeline${pipelines.length > 1 ? 's' : ''} traduit${pipelines.length > 1 ? 's' : ''} en VRL${defs.size > pipelines.length ? fr`, ${defs.size - pipelines.length} appelé${defs.size - pipelines.length > 1 ? 's' : ''} en place` : ''}.`
  };
  return result;
}

/*
 * Scripts Painless reconnus à leur forme : le nettoyage récursif des valeurs vides, que la plupart des intégrations
 * Elastic recopient sous une variante (drop, dropEmptyFields, handleMap/handleList). Le script est lu jeton par
 * jeton : il ne doit contenir que des fonctions qui retirent des valeurs (removeIf), leur appel sur ctx, et des
 * comparaisons à null, à la chaîne vide ou à des chaînes fixes.
 */
const PRUNE_WORDS = new Set([
  'void',
  'boolean',
  'def',
  'Object',
  'Map',
  'List',
  'if',
  'else',
  'return',
  'true',
  'false',
  'null',
  'instanceof',
  'removeIf',
  'values',
  'size',
  'length',
  'isEmpty',
  'for',
  'ctx'
]);
function ingestPruneIdiom(src) {
  let toks;
  try {
    toks = ptokens(String(src));
  } catch {
    return null;
  }
  if (!toks.some(t => t.t === 'id' && t.v === 'removeIf')) return null;
  const names = new Set();
  // Fonctions déclarées : « type nom(type param) { »
  for (let k = 0; k + 2 < toks.length; k++) {
    const t = toks[k];
    if (
      t.t === 'id' &&
      ['void', 'boolean', 'def', 'Object'].includes(t.v) &&
      toks[k + 1].t === 'id' &&
      toks[k + 2].v === '('
    )
      names.add(toks[k + 1].v);
  }
  if (!names.size) return null;
  const sentinels = new Set();
  let nulls = false;
  let containers = false;
  let lists = false;
  for (let k = 0; k < toks.length; k++) {
    const t = toks[k];
    if (t.t === 'str') {
      const prev = toks[k - 1];
      if (!prev || prev.v !== '==') return null;
      sentinels.add(t.v);
      continue;
    }
    if (t.t === 'num') {
      if (t.v !== '0') return null;
      continue;
    }
    if (t.t === 'id') {
      if (t.v === 'null') {
        if (toks[k - 1] && toks[k - 1].v === '==') nulls = true;
        continue;
      }
      if (t.v === 'size' || t.v === 'isEmpty' || (t.v === 'length' && toks[k - 1] && toks[k - 1].v === '.'))
        containers = true;
      if (t.v === 'removeIf' && toks[k - 1].v === '.' && !(toks[k - 4] && toks[k - 4].v === 'values')) lists = true;
      continue;
    }
    if (t.t === 'op' && !['(', ')', '{', '}', ';', ',', '.', '==', '||', '&&', '->', ':', '!'].includes(t.v))
      return null;
    if (t.t === 're') return null;
  }
  // Seuls des mots du nettoyage et des noms locaux (fonctions, paramètres) : aucune autre méthode, aucune affectation
  const locals = new Set();
  for (let k = 0; k < toks.length; k++) {
    const t = toks[k];
    if (t.t !== 'id' || PRUNE_WORDS.has(t.v) || names.has(t.v)) continue;
    const prev = toks[k - 1];
    const next = toks[k + 1];
    // Paramètre de fonction, de lambda, ou variable de boucle
    if (
      (prev && prev.t === 'id' && ['Object', 'Map', 'List', 'def'].includes(prev.v)) ||
      (next && next.v === '->') ||
      (prev && prev.v === '(' && next && next.v === '->')
    ) {
      locals.add(t.v);
      continue;
    }
    if (!locals.has(t.v)) return null;
  }
  if (
    !toks.some(
      (t, k) =>
        t.t === 'id' && names.has(t.v) && toks[k + 1] && toks[k + 1].v === '(' && toks[k + 2] && toks[k + 2].v === 'ctx'
    )
  )
    return null;
  // Chaînes comparées dans chaque fonction : des listes différentes d’une fonction à l’autre ne sont pas reproduites
  const per = new Map();
  let fn = null;
  let depth = 0;
  for (let k = 0; k < toks.length; k++) {
    const t = toks[k];
    if (
      depth === 0 &&
      t.t === 'id' &&
      names.has(t.v) &&
      toks[k + 1] &&
      toks[k + 1].v === '(' &&
      toks[k - 1] &&
      toks[k - 1].t === 'id'
    ) {
      fn = t.v;
      per.set(fn, new Set());
    }
    if (t.v === '{' && t.t === 'op') depth++;
    if (t.v === '}' && t.t === 'op') {
      depth--;
      if (depth === 0) fn = null;
    }
    if (fn && t.t === 'str') per.get(fn).add(t.v);
  }
  const sets = [...per.values()].filter(x => x.size).map(x => [...x].sort().join('\u0000'));
  return {
    sentinels: [...sentinels],
    nulls,
    empty: sentinels.has(''),
    containers,
    lists,
    uneven: new Set(sets).size > 1
  };
}
Object.assign(IngestGen.prototype, {
  pruneIdiom(idiom, label) {
    const others = idiom.sentinels.filter(x => x !== '');
    if (!idiom.nulls && (others.length || idiom.empty)) return false;
    this.comment(fr`Script reconnu : valeurs vides retirées à toute profondeur`);
    if (others.length)
      this.emit(
        `. = map_values(object!(.), recursive: true) -> |pv| { if includes([${others.map(vq).join(', ')}], pv) { null } else { pv } }`
      );
    this.emit(
      `. = compact(object!(.), recursive: true, null: true, string: ${idiom.empty}, object: ${idiom.containers}, array: ${idiom.containers}, nullish: false)`
    );
    if (idiom.uneven)
      this.approx(
        fr`Script de nettoyage`,
        fr`${label} : les valeurs retirées diffèrent entre objets et listes ; la traduction retire les mêmes partout.`
      );
    else if (!idiom.lists)
      this.approx(
        fr`Script de nettoyage`,
        fr`${label} : le script ne retire les valeurs que des objets ; compact de VRL les retire aussi des listes (un null dans une liste disparaît).`
      );
    else
      this.note(
        'info',
        fr`Script de nettoyage reconnu`,
        fr`Le script Painless qui retire les valeurs vides à toute profondeur devient compact (et map_values pour les valeurs sentinelles) en VRL.`
      );
    return true;
  }
});
