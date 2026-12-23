/*
 * Passerelle — AI help : trous typés (partie pure du moteur, sans API de Node ni du navigateur).
 *
 * Un trou est ce qu’un traducteur n’a pas su produire, là où il compte un élément « à reprendre » (stats.ko) :
 *
 *   { id, domain, kind, slot, assist, source, reason, context, fingerprint, marker, title }
 *
 *   id           h1, h2… dans l’ordre de la traduction (stable d’une exécution à l’autre pour une même entrée)
 *   domain       dsl, logs, ingest, logstash, kibana, grafana, watcher, schema, analyzers
 *   kind         la sorte de blocage (more_like_this, scripted_metric, ruby, esql…)
 *   slot         l’emplacement à remplir, et donc le contrat de la réponse (AIH_SLOTS)
 *   assist       model (le modèle peut proposer), rules (des règles le savent), explain (explication seulement),
 *                none (rien à proposer : l’entrée elle-même est fausse)
 *   source       le fragment d’origine (objet JSON de la clause, code du script…)
 *   reason       ce que dit le traducteur
 *   context      { table, columns, cte, neighbours } : ce dont l’emplacement a besoin, rien de plus
 *   fingerprint  sha256:… de la forme canonique de la source, du contexte et de la version du contrat
 *   marker       le texte exact laissé dans la sortie (avec son ancre « ✦ AI help hN ») : l’application d’une
 *                proposition remplace ce texte, jamais un texte retrouvé par expression régulière
 *
 * Une proposition n’est jamais une traduction : au mieux « à vérifier » (voir docs/AI-HELP.md).
 */
import { french, fr, lazy } from '../../i18n/index.js';

// Ce module ne dépend d’aucun autre : base.js et le DSL l’importent, il ne doit pas entrer dans leur cycle.
// Mêmes règles que chStr et chComment de base.js : un littéral ClickHouse, un commentaire qui ne se referme pas.
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const chStr = s => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const chComment = s =>
  String(s)
    .replace(/\*\//g, '* /')
    .replace(/[\r\n]+/g, ' ');

// Version du contrat des emplacements : elle entre dans l’empreinte, une proposition acceptée sous un autre contrat est périmée
export const AIH_CONTRACT = 1;

/*
 * Emplacements : ce que la réponse du modèle doit être. label : ce que l’interface affiche (« Condition sur logs.events »).
 */
export const AIH_SLOTS = lazy(() => ({
  'ch.bool': { lang: 'sql', label: fr`Condition`, contract: 'une expression booléenne ClickHouse' },
  'ch.expr': { lang: 'sql', label: fr`Expression`, contract: 'une expression ClickHouse du type attendu' },
  'ch.agg': { lang: 'sql', label: fr`Mesure`, contract: 'une expression d’agrégat ClickHouse' },
  'ch.statement': {
    lang: 'sql',
    label: fr`Requête`,
    contract: 'un seul SELECT ClickHouse qui ne lit que la CTE base fournie'
  },
  'ch.type': { lang: 'sql', label: fr`Type de colonne`, contract: 'un type ClickHouse (et son codec éventuel)' },
  'vrl.block': { lang: 'vrl', label: fr`Bloc VRL`, contract: 'un bloc VRL pour un transform remap' },
  'vrl.parse': {
    lang: 'vrl',
    label: fr`Découpage VRL`,
    contract:
      'un bloc VRL pour les lignes que le format retenu ne lit pas : il découpe .message en champs, sans fonction qui avorte (parse_regex et non parse_regex!, avec ??), et, s’il y parvient, efface la marque d’échec posée juste avant (del(.error) et l’étiquette _vrl_parse_failure, ou l’attribut log.parse.error)'
  },
  'input.fix': {
    lang: 'text',
    label: fr`Entrée corrigée`,
    contract: 'l’entrée corrigée, dans le même format, traduite ensuite par le moteur'
  }
}));
export const AIH_ASSIST = ['model', 'rules', 'explain', 'none'];
export const AIH_DOMAINS = ['dsl', 'logs', 'ingest', 'logstash', 'kibana', 'grafana', 'watcher', 'schema', 'analyzers'];
// Ancre lisible dans la sortie, devant l’identifiant du trou
export const AIH_ANCHOR = '✦ AI help';

/* ---------- SHA-256 (FIPS 180-4), sur le texte encodé en UTF-8 ---------- */
const AIH_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98,
  0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8,
  0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819,
  0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
];
function aihUtf8(s) {
  const out = [];
  for (const ch of String(s)) {
    let c = ch.codePointAt(0);
    if (c >= 0xd800 && c <= 0xdfff) c = 0xfffd; // demi-paire isolée : le caractère de remplacement, comme TextEncoder
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return out;
}
export function aihSha256(text) {
  const bytes = aihUtf8(text);
  const bits = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  // Longueur sur 64 bits, gros-boutiste (les textes traités restent loin de 2^32 bits)
  bytes.push(0, 0, 0, 0, (bits >>> 24) & 255, (bits >>> 16) & 255, (bits >>> 8) & 255, bits & 255);
  const h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const w = new Array(64);
  const rot = (x, n) => (x >>> n) | (x << (32 - n));
  for (let i = 0; i < bytes.length; i += 64) {
    for (let t = 0; t < 16; t++)
      w[t] =
        (bytes[i + 4 * t] << 24) | (bytes[i + 4 * t + 1] << 16) | (bytes[i + 4 * t + 2] << 8) | bytes[i + 4 * t + 3];
    for (let t = 16; t < 64; t++) {
      const s0 = rot(w[t - 15], 7) ^ rot(w[t - 15], 18) ^ (w[t - 15] >>> 3);
      const s1 = rot(w[t - 2], 17) ^ rot(w[t - 2], 19) ^ (w[t - 2] >>> 10);
      w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, k] = h;
    for (let t = 0; t < 64; t++) {
      const t1 = (k + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & f) ^ (~e & g)) + AIH_K[t] + w[t]) | 0;
      const t2 = ((rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      k = g;
      g = f;
      f = e;
      e = (d + t1) | 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) | 0;
    }
    h[0] = (h[0] + a) | 0;
    h[1] = (h[1] + b) | 0;
    h[2] = (h[2] + c) | 0;
    h[3] = (h[3] + d) | 0;
    h[4] = (h[4] + e) | 0;
    h[5] = (h[5] + f) | 0;
    h[6] = (h[6] + g) | 0;
    h[7] = (h[7] + k) | 0;
  }
  return h.map(x => (x >>> 0).toString(16).padStart(8, '0')).join('');
}

/* ---------- Forme canonique : clés triées, sans espace ; un texte garde ses fins de ligne normalisées ---------- */
export function aihCanonical(v) {
  if (v === undefined) return 'null';
  if (typeof v === 'string') return JSON.stringify(v.replace(/\r\n?/g, '\n'));
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(aihCanonical).join(',')}]`;
  return `{${Object.keys(v)
    .sort()
    .filter(k => v[k] !== undefined)
    .map(k => `${JSON.stringify(k)}:${aihCanonical(v[k])}`)
    .join(',')}}`;
}

/*
 * Empreinte d’un trou : la source canonique, l’emplacement, la table et ses colonnes (le schéma qui la rend juste),
 * et la version du contrat. Une virgule ou une indentation de l’entrée ne la changent pas ; un changement de schéma, si.
 */
export function aihFingerprint(h) {
  const ctx = h.context || {};
  return `sha256:${aihSha256(
    aihCanonical({
      contract: AIH_CONTRACT,
      domain: h.domain,
      kind: h.kind,
      slot: h.slot,
      // La source d’un trou sans code est un texte de Passerelle : l’empreinte est la même dans les deux langues
      source: typeof h.source === 'string' ? french(h.source) : h.source,
      table: ctx.table || '',
      columns: ctx.columns || {}
    })
  )}`;
}

// Le commentaire d’ancre d’un trou, dans la langue de la sortie
export const aihAnchor = (lang, id) =>
  lang === 'vrl' || lang === 'yaml' ? `# ${AIH_ANCHOR} ${id}` : `/* ${AIH_ANCHOR} ${id} */`;

/*
 * Collecteur des trous d’une traduction. add() rend le trou enregistré (avec son identifiant et son marqueur) ;
 * finish(text) ne garde que les trous dont le marqueur figure dans la sortie (une branche essayée puis écartée ne laisse
 * pas de trou fantôme), et calcule les empreintes.
 */
export function aihHoles(domain, prefix) {
  const list = [];
  // prefix : distingue les trous de plusieurs traductions réunies dans une même sortie (pipelines.yml : web-h1, api-h1)
  const pre = String(prefix || '').replace(/[^A-Za-z0-9_-]/g, '_');
  return {
    list,
    add(spec) {
      const id = `${pre}h${list.length + 1}`;
      const slot = AIH_SLOTS[spec.slot] ? spec.slot : 'ch.expr';
      const h = {
        id,
        domain: spec.domain || domain,
        kind: french(String(spec.kind || 'inconnu')), // il entre dans l’empreinte : le même dans les deux langues
        slot,
        assist: AIH_ASSIST.includes(spec.assist) ? spec.assist : 'model',
        source: spec.source === undefined ? null : spec.source,
        reason: String(spec.reason || ''),
        title: String(spec.title || spec.kind || ''),
        context: Object.assign({ table: '', columns: {}, cte: '', neighbours: '' }, spec.context || {}),
        marker: '',
        fingerprint: ''
      };
      h.marker = typeof spec.marker === 'function' ? spec.marker(id) : String(spec.marker || aihAnchor('sql', id));
      list.push(h);
      return h;
    },
    finish(text, extra) {
      const out = String(text || '');
      const kept = list.filter(h => h.keep || out.includes(h.marker));
      for (const h of kept) {
        if (extra) h.context = Object.assign({}, h.context, extra(h));
        h.fingerprint = aihFingerprint(h);
        delete h.keep;
      }
      return kept;
    }
  };
}

/* ---------- Marqueurs SQL ---------- */
// Expression qui arrête la requête (throwIf), suivie de son ancre : une clause non traduite ne rend jamais un résultat faux
export const aihSqlStop = (what, id) =>
  `throwIf(1, ${chStr(fr`Passerelle : ${what} à traduire`)}) ${aihAnchor('sql', chComment(id))}`;
// Mesure non traduite : NULL, comme avant, avec son ancre
export const aihSqlNull = (what, id) =>
  `NULL /* ${chComment(fr`${what} à traduire`)} · ${AIH_ANCHOR} ${chComment(id)} */`;

/* ---------- Colonnes de la seule table concernée ---------- */
export function aihTableColumns(cfg, table) {
  const cols = (cfg && cfg.clickhouse && cfg.clickhouse.columns) || {};
  if (!isObj(cols)) return {};
  const out = {};
  const t = String(table || '');
  for (const [k, v] of Object.entries(cols)) {
    if (t && k.startsWith(`${t}.`)) out[k.slice(t.length + 1)] = v;
    else if (!/^[^.]+\.[^.]+\./.test(k) && !out[k]) out[k] = v;
  }
  return out;
}

/*
 * Trous génériques : les remarques « à reprendre » d’une traduction qui n’a pas (encore) enregistré de trou typé
 * deviennent des trous « explication seulement » — chaque élément à reprendre a ainsi son trou, ou un tri justifié.
 */
export function aihHolesFromNotes(domain, notes, opts) {
  const o = opts || {};
  const holes = aihHoles(domain);
  for (const n of notes || []) {
    if (n.level !== 'err') continue;
    const h = holes.add({
      kind: o.kind ? o.kind(n) : n.title,
      slot: o.slot || 'ch.expr',
      assist: o.assist ? o.assist(n) : 'explain',
      source: n.code || null,
      reason: n.detail || n.title,
      title: n.title,
      context: o.context || {},
      marker: ''
    });
    h.keep = true;
  }
  return holes.finish('');
}

/*
 * Entrée illisible (verdict « non reconnue ») : un seul trou input.fix. Le modèle peut l’expliquer ou proposer une
 * entrée corrigée, que le moteur traduit ensuite : c’est le moteur qui produit la traduction, jamais le modèle.
 */
export function aihInputHole(domain, input, reason) {
  const holes = aihHoles(domain);
  const h = holes.add({
    kind: 'entrée illisible',
    slot: 'input.fix',
    assist: 'model',
    source: String(input || ''),
    reason: String(reason || ''),
    title: fr`Entrée non reconnue`,
    marker: ''
  });
  h.keep = true;
  return holes.finish('');
}

// Libellé d’un emplacement pour l’interface : « Condition sur logs.events »
export function aihSlotLabel(h) {
  const s = AIH_SLOTS[h.slot] || { label: h.slot };
  const t = h.context && h.context.table;
  return t ? fr`${s.label} sur ${t}` : s.label;
}

// Résumé des trous d’une traduction : nombre envoyable au modèle, nombre d’explications seulement
export function aihSummary(holes) {
  const list = holes || [];
  return {
    total: list.length,
    model: list.filter(h => h.assist === 'model' || h.assist === 'rules').length,
    explain: list.filter(h => h.assist === 'explain').length,
    none: list.filter(h => h.assist === 'none').length
  };
}
