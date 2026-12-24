/*
 * Passerelle — les deux langues, français et anglais, de tout ce qu’une personne lit.
 *
 * Le code reste écrit en français. Un texte destiné à être lu est étiqueté :
 *
 *   fr`${n} panneau${n > 1 ? 'x' : ''} à vérifier`
 *
 * En français, l’étiquette rend le texte tel quel. En anglais, elle cherche « {0} panneau{1} à vérifier » dans les
 * catalogues de src/i18n/en/ ; la clé est le texte français, chaque valeur y est numérotée. Un texte anglais s’écrit :
 *
 *   {0}               la valeur 0, telle quelle
 *   {0:panel|panels}  selon la valeur 0, un nombre : le singulier pour 1, sinon le pluriel
 *   {1?are|is}        selon la valeur 1 : le premier texte si elle n’est pas vide, sinon le second
 *
 * Un texte sans traduction s’affiche en français ; scripts/test.mjs refuse qu’il en reste.
 *
 * Ce qui n’est pas étiqueté est une valeur, pas un texte : identifiants, états enregistrés dans des fichiers, codes de
 * remarque. La logique ne lit jamais un texte traduit : elle passe par french(), qui rend le français d’origine, ou par
 * readBack(), qui relit un texte composé.
 *
 * Aucune API de Node.js ni du navigateur ici : le service pose la langue de chaque requête avec langSource().
 */
export const LANGS = ['fr', 'en'];
export const isLang = l => LANGS.includes(l);

let current = 'fr';
let source = null;
// La langue en cours : celle qu’une source donne (une requête du service), sinon celle posée par setLang
export const lang = () => (source && source()) || current;
export function setLang(l) {
  current = isLang(l) ? l : 'fr';
  return current;
}
export function langSource(fn) {
  source = fn;
}
// Exécute fn dans une langue, puis rend la main dans la langue d’avant ; fn ne doit rien attendre
export function withLang(l, fn) {
  const before = [current, source];
  current = l;
  source = null;
  try {
    return fn();
  } finally {
    [current, source] = before;
  }
}
// Langue d’un en-tête Accept-Language ou d’une variable LANG : la première des deux que Passerelle parle, sinon null
export function pickLang(text) {
  const wanted = String(text || '')
    .split(',')
    .map(x => {
      const [tag, ...params] = x.trim().split(';');
      const q = params.map(p => /^\s*q=([\d.]+)/.exec(p)).find(Boolean);
      return { tag: tag.toLowerCase().slice(0, 2), q: q ? Number(q[1]) : 1 };
    })
    .filter(x => isLang(x.tag) && x.q > 0)
    .sort((a, b) => b.q - a.q);
  return wanted.length ? wanted[0].tag : null;
}
// Pour Intl : l’anglais garde le jour avant le mois et l’heure sur 24 heures, comme le français
export const locale = () => (lang() === 'en' ? 'en-GB' : 'fr-FR');

/* ---------- Catalogues ---------- */
const PLAIN = Object.create(null);
const HASHED = Object.create(null);
// La page et le binaire portent une empreinte à la place du texte français : la construction la calcule de même
export function textHash(text) {
  let a = 0x811c9dc5;
  let b = 0x1b873593;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995);
    b ^= b >>> 13;
  }
  return (((a ^ (a >>> 15)) >>> 0) * 1024 + ((b >>> 0) & 1023)).toString(36);
}
export function catalogue(texts, hashed) {
  Object.assign(hashed ? HASHED : PLAIN, texts);
  return texts;
}
const missing = new Set();
export const missingTexts = () => [...missing];
function english(key) {
  const hit = PLAIN[key] ?? HASHED[textHash(key)];
  if (hit === undefined) missing.add(key);
  return hit;
}

/* ---------- Gabarits ---------- */
const HOLE = /\{(\d+)(?:([?:])([^{}|]*)\|([^{}|]*))?\}/g;
// Un texte et ses trous : [texte, trou, texte, trou… texte]. count : nombre de valeurs ; {3} n’est un trou que s’il en a une
function compile(text, count) {
  const out = [];
  let at = 0;
  for (const m of text.matchAll(HOLE)) {
    if (Number(m[1]) >= count) continue;
    out.push(text.slice(at, m.index), { i: Number(m[1]), how: m[2], a: m[3], b: m[4] });
    at = m.index + m[0].length;
  }
  out.push(text.slice(at));
  return out;
}
const countOf = v => (typeof v === 'number' ? v : Number(String(v).replace(/<[^>]*>|[^\d.]/g, '')));
function render(parts, values) {
  let out = '';
  for (const p of parts) {
    if (typeof p === 'string') out += p;
    else if (!p.how) out += values[p.i];
    else if (p.how === ':') out += countOf(values[p.i]) === 1 ? p.a : p.b;
    else out += values[p.i] ? p.a : p.b;
  }
  return out;
}
const plain = (strings, values) => {
  let out = strings[0];
  for (let i = 0; i < values.length; i++) out += values[i] + strings[i + 1];
  return out;
};
export const keyOf = strings => strings.reduce((k, s, i) => `${k}{${i - 1}}${s}`);

/* ---------- Le français d’origine ---------- */
// Deux générations : la mémoire reste bornée, et un texte récent se retrouve toujours
const KEPT = 40000;
let recent = new Map();
let older = new Map();
function keep(text, original) {
  if (text === original || text.length > 2000) return;
  if (recent.size >= KEPT) {
    older = recent;
    recent = new Map();
  }
  recent.set(text, original);
}
// Le français d’un texte rendu plus tôt par ce programme ; un texte inconnu est rendu tel quel
export const french = text => recent.get(text) ?? older.get(text) ?? text;

/* ---------- Texte sans ses valeurs ---------- */
/*
 * Un texte affiché mêle les mots de Passerelle et des valeurs (un nom de champ, un message d’erreur). Pour un rapport qui
 * quitte l’entreprise, seuls les premiers sont sûrs. traceTexts(true) retient le gabarit de chaque texte rendu ;
 * withoutValues(texte) rend ses mots, en français, et « … » à la place de chaque valeur. Un texte qui ne vient pas d’un
 * gabarit est une valeur tout entière. keepValue(v) laisse passer celles d’un vocabulaire public (une option du DSL).
 */
let traced = null;
export function traceTexts(on) {
  traced = on ? traced || [new Map(), new Map()] : null;
}
function trace(text, strings, values) {
  if (traced[0].size >= KEPT) traced = [new Map(), traced[0]];
  traced[0].set(text, { strings, values });
}
export function withoutValues(text, keepValue) {
  const from = t => traced && (traced[0].get(t) || traced[1].get(t));
  const strip = (v, depth) => {
    if (v === '' || v === null || v === undefined) return '';
    const hit = typeof v === 'string' && depth < 6 ? from(v) : null;
    if (hit) return hit.strings.reduce((out, s, i) => `${out}${strip(hit.values[i - 1], depth + 1)}${s}`);
    return keepValue && keepValue(v) ? String(v) : '…';
  };
  return strip(text, 0);
}

/* ---------- Étiquettes ---------- */
const compiled = new WeakMap();
export function fr(strings, ...values) {
  const out = label(strings, values);
  if (traced) trace(out, strings, values);
  return out;
}
function label(strings, values) {
  if (lang() === 'fr') return plain(strings, values);
  let parts = compiled.get(strings);
  if (parts === undefined) {
    const text = english(keyOf(strings));
    parts = text === undefined ? null : compile(text, values.length);
    compiled.set(strings, parts);
  }
  if (!parts) return plain(strings, values);
  const out = render(parts, values);
  keep(
    out,
    plain(
      strings,
      values.map(v => (typeof v === 'string' ? french(v) : v))
    )
  );
  return out;
}
// Un texte connu seulement à l’exécution (un état enregistré, un texte de la page) : rendu tel quel s’il n’a pas de traduction
export function tr(text) {
  if (lang() === 'fr') return text;
  const hit = PLAIN[text] ?? HASHED[textHash(text)];
  if (hit === undefined) return text;
  keep(hit, text);
  return hit;
}
/*
 * Relit un texte composé, dans la langue en cours : readBack('Contrôle « {0} »', titre) rend [ce que {0} portait], ou null
 * si le texte ne vient pas de ce gabarit. Sert là où le français d’origine n’est plus connu (texte reçu d’un travailleur).
 */
export function readBack(key, text) {
  const pattern = lang() === 'fr' ? key : (PLAIN[key] ?? HASHED[textHash(key)] ?? key);
  const re = compile(pattern, Infinity)
    .map(p => (typeof p === 'string' ? p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : '([\\s\\S]*)'))
    .join('');
  const m = new RegExp(`^${re}$`).exec(text);
  return m ? m.slice(1) : null;
}
/*
 * Une table de textes posée au chargement d’un module, avant que la langue soit connue : make est rejouée une fois par
 * langue, et la table se lit comme un objet ou un tableau ordinaire.
 */
export function lazy(make) {
  const by = {};
  const now = () => {
    const l = lang();
    if (!by[l]) by[l] = withLang(l, make);
    return by[l];
  };
  by.fr = withLang('fr', make);
  return new Proxy(by.fr, {
    get: (_, k) => Reflect.get(now(), k),
    set: (_, k, v) => {
      for (const l of Object.keys(by)) by[l][k] = v;
      return true;
    },
    has: (_, k) => Reflect.has(now(), k),
    getOwnPropertyDescriptor: (_, k) => Reflect.getOwnPropertyDescriptor(now(), k)
  });
}
