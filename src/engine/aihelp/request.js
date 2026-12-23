/*
 * Passerelle — AI help : demandes au modèle, masquage, règles de garde et application (partie pure du moteur).
 *
 *   aihMask(source, opts)          les littéraux deviennent des paramètres typés {p1:String} ; les motifs (regexp,
 *                                  joker, grok) sont gardés mais filtrés (redact, qui garde la forme)
 *   aihRequest(hole, opts)         la demande : contrat de l’emplacement, colonnes de la seule table, voisinage, raison,
 *                                  2 ou 3 exemples, source masquée ; plafond de taille
 *   aihGuard(slot, code, ctx)      règles de garde, avant toute compilation : une expression ou un SELECT sur base,
 *                                  colonnes du schéma, ni fonction de table ni accès externe, ni SETTINGS, FORMAT…
 *   aihBind(code, request)         les paramètres reliés à leur valeur, APRÈS la garde
 *   aihApply(text, hole, code)     la proposition remplace le marqueur exact du trou
 *
 * Réponse attendue du modèle : { "status": "ok" | "impossible", "code": "…", "assumptions": ["…"] }. Aucune confiance
 * n’est demandée au modèle : ce sont les épreuves de Passerelle qui jugent.
 */
import { aihCanonical, aihSha256, AIH_SLOTS } from './holes.js';
import { fr, lang, withLang } from '../../i18n/index.js';

// Version des gabarits de demande : elle entre dans la clé du cache
export const AIH_PROMPT_VERSION = 1;
export const AIH_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    status: { type: 'string', enum: ['ok', 'impossible'] },
    code: { type: 'string' },
    assumptions: { type: 'array', items: { type: 'string' } }
  },
  required: ['status', 'code', 'assumptions'],
  additionalProperties: false
};

/* ---------- Littéraux (mêmes règles que chStr et vq du moteur) ---------- */
const chStr = s => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const vrlStr = s =>
  JSON.stringify(String(s))
    .replace(/\\u([0-9a-fA-F]{4})/g, '\\u{$1}')
    .replace(/\{(?=\{)/g, '\\{');

/* ---------- Masquage ---------- */
// Clés dont la valeur décrit la requête (champ, type, option), pas les données : elles restent en clair
const KEEP_KEYS = new Set(
  'field fields type operator default_operator analyzer format time_zone calendar_interval fixed_interval interval order unit lang minimum_should_match default_field sort mode script_lang buckets_path gap_policy distance_type validation_method zero_terms_query rewrite flags fuzziness execution_hint collect_mode language index'.split(
    ' '
  )
);
// Clés dont la valeur est un motif : gardé (le modèle doit le lire), filtré par redact
const PATTERN_KEYS = new Set(['regexp', 'wildcard', 'prefix', 'pattern', 'patterns', 'match', 'grok', 'value_pattern']);
// Filtres qui gardent la forme : chaque valeur remplacée par une valeur factice unique, rétablie après la garde
const REDACT = {
  url_credentials: [
    /\b([a-z][a-z0-9+.-]*:\/\/)([^\s:/@]+):([^\s@/]+)@/gi,
    (n, m) => `${m[1]}utilisateur${n}:masque${n}@`
  ],
  jwt: [
    /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
    n => `eyJmasque${n}.eyJmasque.signature${n}`
  ],
  api_keys: [
    /\b(?:sk-[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{20,}|xox[abpr]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{30,})\b/g,
    n => `cle-masquee-${n}`
  ],
  email: [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, n => `utilisateur${n}@exemple.invalid`],
  ipv4: [/\b(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}\b/g, n => `192.0.2.${n % 250}`],
  ipv6: [/\b(?:[0-9a-f]{1,4}:){2,7}[0-9a-f]{1,4}\b/gi, n => `2001:db8::${n.toString(16)}`],
  long_secrets: [/\b[A-Za-z0-9+/_=-]{32,}\b/g, n => `secret-masque-${n}`]
};
export const AIH_REDACT_ORDER = ['url_credentials', 'jwt', 'api_keys', 'email', 'ipv4', 'ipv6', 'long_secrets'];
// Filtre une chaîne : rend le texte et ajoute les correspondances factice → valeur d’origine
export function aihRedact(text, kinds, map) {
  let out = String(text);
  for (const k of AIH_REDACT_ORDER) {
    if (!kinds.includes(k)) continue;
    const [re, fake] = REDACT[k];
    out = out.replace(re, (...args) => {
      const m = args.slice(0, -2);
      const original = m[0];
      if (/^utilisateur\d+|masque|exemple\.invalid|^192\.0\.2\.|^2001:db8::/.test(original)) return original;
      for (const [f, o] of Object.entries(map)) if (o === original) return f;
      const n = Object.keys(map).length + 1;
      const f = fake(n, m);
      map[f] = original;
      return f;
    });
  }
  return out;
}
// Littéraux d’un code (Painless, Ruby…) : chaînes entre guillemets → {pN:String}
function maskCode(code, state, keep) {
  return String(code).replace(/'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"/g, lit => {
    const value = lit.slice(1, -1).replace(/\\(.)/g, '$1');
    if (keep || value.length < 2) return lit;
    return `${lit[0]}${param(state, value)}${lit[0]}`;
  });
}
function param(state, value) {
  for (const [k, v] of Object.entries(state.params)) if (v === value) return `{${k}:String}`;
  const k = `p${Object.keys(state.params).length + 1}`;
  state.params[k] = value;
  return `{${k}:String}`;
}
/*
 * Masque la source d’un trou. opts : { literals: mask|keep, redact: [...] }. Rend { source, params: { p1: valeur },
 * redactions: { factice: valeur } }. Les noms de champs (clés) et les options restent en clair : ils sont le schéma de
 * la requête, pas ses données.
 */
export function aihMask(source, opts) {
  const o = opts || {};
  const state = { params: {}, redactions: {} };
  const keep = o.literals === 'keep';
  const kinds = o.redact || AIH_REDACT_ORDER;
  const walk = (v, key, inPattern) => {
    if (typeof v === 'string') {
      if (KEEP_KEYS.has(key)) return v;
      if (inPattern || PATTERN_KEYS.has(key)) return aihRedact(v, kinds, state.redactions);
      if (/^(source|script|code|inline|init_script|map_script|combine_script|reduce_script)$/.test(key))
        return aihRedact(maskCode(v, state, keep), kinds, state.redactions);
      return keep ? aihRedact(v, kinds, state.redactions) : param(state, v);
    }
    if (Array.isArray(v)) return v.map(x => walk(x, key, inPattern));
    if (v && typeof v === 'object') {
      const out = {};
      for (const [k, x] of Object.entries(v)) out[k] = walk(x, k, inPattern || PATTERN_KEYS.has(k));
      return out;
    }
    return v;
  };
  const masked =
    typeof source === 'string'
      ? aihRedact(maskCode(source, state, keep), kinds, state.redactions)
      : walk(source, '', false);
  return { source: masked, params: state.params, redactions: state.redactions };
}

/* ---------- Exemples (tirés des instantanés du dépôt) ---------- */
const EXAMPLES = {
  sql: [
    [
      'ch.bool',
      '{"match_phrase":{"message":"{p1:String}"}}',
      '{"status":"ok","code":"positionCaseInsensitive(message, {p1:String}) > 0","assumptions":["la phrase est cherchée sans tenir compte de la casse"]}'
    ],
    [
      'ch.agg',
      '{"m":{"scripted_metric":{"map_script":"state.n += doc[\'bytes\'].value"}}}',
      '{"status":"ok","code":"sum(bytes)","assumptions":["le script additionne bytes sur chaque document"]}'
    ],
    [
      'ch.statement',
      '{"mx":{"max_bucket":{"buckets_path":"svc>_count"}}}',
      '{"status":"ok","code":"SELECT service AS svc, count() AS doc_count FROM base GROUP BY svc ORDER BY doc_count DESC LIMIT 1","assumptions":["svc est un terms sur service"]}'
    ]
  ],
  type: [
    [
      'ch.type',
      '{"q":{"type":"percolator"}}',
      '{"status":"ok","code":"String CODEC(ZSTD(3))","assumptions":["la requête stockée est gardée en JSON texte"]}'
    ]
  ],
  vrl: [
    [
      'vrl.block',
      "event.set('total', event.get('qty').to_i * event.get('price').to_f)",
      '{"status":"ok","code":".total = to_int!(.qty) * to_float!(.price)","assumptions":["qty et price sont présents et numériques"]}'
    ]
  ],
  text: [
    [
      'input.fix',
      '{"query": {"term": {"service": "api"}}',
      '{"status":"ok","code":"{\\"query\\": {\\"term\\": {\\"service\\": \\"api\\"}}}","assumptions":["une accolade fermante manquait"]}'
    ]
  ]
};
// ES|QL et EQL (trous ch.statement des règles et recherches Kibana) : des exemples de la même langue source
const KIND_EXAMPLES = {
  esql: [
    [
      'ch.statement',
      '{"language":"esql","code":"FROM logs-* | WHERE status >= 500 | STATS n = COUNT(*) BY service | SORT n DESC | LIMIT 5","index":"logs-*"}',
      '{"status":"ok","code":"SELECT service, count() AS n FROM base WHERE status >= 500 GROUP BY service ORDER BY n DESC LIMIT 5","assumptions":["SORT et LIMIT gardés tels quels"]}'
    ]
  ],
  eql: [
    [
      'ch.statement',
      '{"language":"eql","code":"sequence by user.name with maxspan=5m [authentication where event.outcome == {p1:String}] [authentication where event.outcome == {p2:String}]","index":"logs-*"}',
      '{"status":"ok","code":"SELECT `user.name`, windowFunnel(300)(toDateTime(`@timestamp`), `event.category` = \'authentication\' AND `event.outcome` = {p1:String}, `event.category` = \'authentication\' AND `event.outcome` = {p2:String}) AS etapes FROM base GROUP BY `user.name` HAVING etapes = 2","assumptions":["la catégorie EQL est event.category","maxspan devient la fenêtre de windowFunnel, en secondes"]}'
    ]
  ]
};
const LANG_LABEL = { sql: 'SQL ClickHouse', vrl: 'VRL (Vector Remap Language)', text: 'texte' };

/*
 * La demande pour un trou. opts : { literals, redact, schema (table|none), max_request_bytes, explain }.
 * Rend { messages, schema, params, redactions, bytes, sha256, masked } ; error si la demande dépasse le plafond.
 */
export function aihRequest(hole, opts) {
  // La consigne reste celle qui a été évaluée, en français ; ce que la personne lira suit sa langue
  const answer = lang();
  return withLang('fr', () => writeRequest(hole, opts || {}, answer));
}
function writeRequest(hole, o, answer) {
  const slot = AIH_SLOTS[hole.slot] || AIH_SLOTS['ch.expr'];
  const m = aihMask(hole.source, { literals: o.literals, redact: o.redact });
  const ctx = hole.context || {};
  const cols = o.schema === 'none' ? {} : ctx.columns || {};
  const colText = Object.keys(cols).length
    ? Object.entries(cols)
        .map(([k, v]) => `${k} ${v}`)
        .join(', ')
    : '(schéma non déclaré : n’emploie que les colonnes citées par la source)';
  const lines = [];
  if (o.explain) {
    lines.push(
      'Tu expliques à un ingénieur pourquoi Passerelle n’a pas traduit cet élément, et comment le reprendre à la main. Réponds ' +
        (answer === 'en' ? 'en anglais' : 'en français') +
        ', en quelques phrases, sans bloc de code applicable.'
    );
  } else {
    lines.push(
      `Tu remplis un emplacement laissé vide par le traducteur Passerelle (Elasticsearch/Logstash vers ClickHouse/Vector). Écris ${LANG_LABEL[slot.lang]}.`,
      `Contrat de l’emplacement ${hole.slot} : ${slot.contract}.`,
      'Réponds uniquement par un objet JSON : {"status":"ok","code":"…","assumptions":["…"]}. Si l’emplacement ne peut pas être rempli fidèlement, {"status":"impossible","code":"","assumptions":["la raison"]}.',
      'Règles : les valeurs masquées s’écrivent telles quelles, {p1:String}, sans guillemets autour ; les valeurs factices (192.0.2.x, exemple.invalid) se recopient à l’identique ; aucune fonction de table ni accès externe (url, file, s3, remote, mysql, executable…), ni SETTINGS, ni FORMAT, ni point-virgule ; pas de commentaire dans le code.'
    );
    if (slot.lang === 'vrl')
      lines[3] =
        'Règles : les valeurs masquées s’écrivent {p1:String} à la place d’une chaîne VRL ; aucune fonction qui lit l’environnement, le réseau ou des fichiers (get_env_var, get_secret, http_request, dns_lookup…) ; pas de commentaire.';
  }
  if (answer === 'en' && !o.explain) lines.push('Écris les hypothèses (assumptions) en anglais.');
  const ex = (
    KIND_EXAMPLES[hole.kind] ||
    EXAMPLES[slot.lang === 'sql' && hole.slot === 'ch.type' ? 'type' : slot.lang] ||
    []
  ).slice(0, 3);
  const user = [
    `Emplacement : ${hole.slot}${ctx.table ? ` (${slot.label.toLowerCase()} sur ${ctx.table})` : ''}`,
    `Sorte : ${hole.kind}`,
    ctx.table ? `Table : ${ctx.table}` : '',
    slot.lang === 'sql' ? `Colonnes : ${colText}` : '',
    hole.slot === 'ch.statement' && ctx.cte ? `CTE fournie (ne lis qu’elle) :\nWITH ${ctx.cte}` : '',
    ctx.neighbours ? `Voisinage traduit :\n${ctx.neighbours}` : '',
    `Raison du traducteur : ${hole.reason}`,
    `Source :\n${typeof m.source === 'string' ? m.source : JSON.stringify(m.source, null, 2)}`
  ]
    .filter(Boolean)
    .join('\n');
  const system = [
    lines.join('\n'),
    ex.length && !o.explain
      ? `Exemples :\n${ex.map(([s, src, ans]) => `- ${s}, source ${src}\n  réponse ${ans}`).join('\n')}`
      : ''
  ]
    .filter(Boolean)
    .join('\n\n');
  const messages = [
    { role: 'system', content: system },
    { role: 'user', content: user }
  ];
  const text = messages.map(x => x.content).join('\n');
  const bytes = aihUtf8Length(text);
  const out = {
    messages,
    schema: o.explain ? null : AIH_RESPONSE_SCHEMA,
    params: m.params,
    redactions: m.redactions,
    masked: m.source,
    bytes,
    sha256: aihSha256(text),
    key: aihSha256(
      aihCanonical({
        v: AIH_PROMPT_VERSION,
        fp: hole.fingerprint,
        literals: o.literals || 'mask',
        explain: !!o.explain,
        ...(answer === 'en' ? { lang: 'en' } : {})
      })
    )
  };
  if (o.max_request_bytes && bytes > o.max_request_bytes)
    out.error = withLang(
      answer,
      () => fr`demande de ${bytes} octets, au-delà de ai_help.data.max_request_bytes (${o.max_request_bytes})`
    );
  return out;
}
const aihUtf8Length = s => {
  let n = 0;
  for (const ch of String(s)) {
    const c = ch.codePointAt(0);
    n += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
  }
  return n;
};

/* ---------- Lexeur SQL (chaînes, identifiants cités, commentaires) ---------- */
function sqlTokens(sql) {
  const toks = [];
  const s = String(sql);
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < s.length && s[j] !== c) j += s[j] === '\\' ? 2 : 1;
      if (j >= s.length) return { error: fr`chaîne ou identifiant non fermé` };
      toks.push({ t: c === "'" ? 'str' : 'qid', v: s.slice(i + 1, j) });
      i = j + 1;
      continue;
    }
    if (s.startsWith('--', i) || s.startsWith('/*', i) || c === '#') toks.push({ t: 'comment', v: s.slice(i, i + 2) });
    if (s.startsWith('--', i) || c === '#') {
      const j = s.indexOf('\n', i);
      i = j < 0 ? s.length : j;
      continue;
    }
    if (s.startsWith('/*', i)) {
      const j = s.indexOf('*/', i + 2);
      if (j < 0) return { error: fr`commentaire non fermé` };
      i = j + 2;
      continue;
    }
    if (c === '{') {
      const m = /^\{([A-Za-z_][A-Za-z0-9_]*):([A-Za-z0-9_()]+)\}/.exec(s.slice(i));
      if (m) {
        toks.push({ t: 'param', v: m[1], type: m[2] });
        i += m[0].length;
        continue;
      }
    }
    const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(i));
    if (id) {
      toks.push({ t: 'id', v: id[0] });
      i += id[0].length;
      continue;
    }
    const num = /^\d+(\.\d+)?([eE][+-]?\d+)?/.exec(s.slice(i));
    if (num) {
      toks.push({ t: 'num', v: num[0] });
      i += num[0].length;
      continue;
    }
    toks.push({ t: 'op', v: c });
    i++;
  }
  return { toks };
}
// Fonctions de table et accès hors de la requête : refusés partout
const SQL_FORBIDDEN_FN =
  /^(url|urlCluster|file|fileCluster|s3|s3Cluster|gcs|azureBlobStorage|azureBlobStorageCluster|hdfs|hdfsCluster|remote|remoteSecure|cluster|clusterAllReplicas|mysql|postgresql|mongodb|redis|sqlite|jdbc|odbc|executable|executablePool|input|deltaLake|hudi|iceberg|icebergS3|merge|dictionary|dictGet\w*|dictHas|dictIsIn|joinGet\w*|sleep|sleepEachRow|getMacro|getSetting|currentUser|currentProfiles|currentRoles|hostName|fqdn|uptime|version|serverUUID|filesystemAvailable|filesystemCapacity|filesystemUnreserved|throwIf|globalVariable|loadFile|getServerPort|tcpPort|initialQueryID|queryID)$/i;
const SQL_FORBIDDEN_KW =
  /^(SETTINGS|FORMAT|INTO|OUTFILE|INSERT|ALTER|DROP|CREATE|SYSTEM|KILL|OPTIMIZE|GRANT|REVOKE|ATTACH|DETACH|RENAME|TRUNCATE|SET|USE|EXCHANGE|DESCRIBE|SHOW|EXPLAIN|WATCH|LIVE|BACKUP|RESTORE|UNDROP)$/i;
// Noms de types (CAST(x AS Nullable(String)), toTypeName…) : ni colonnes ni fonctions
const CH_TYPE =
  /^(U?Int\d+|Float\d+|Decimal\d*|Date(Time)?(32|64)?|String|FixedString|UUID|IPv[46]|Bool|Boolean|Nullable|LowCardinality|Array|Map|Tuple|JSON|Enum\d*|Nothing|Dynamic|Variant)$/;
const SQL_KW = new Set(
  'select from where and or not as in is null like ilike between case when then else end with having group by order limit offset asc desc distinct over partition rows range unbounded preceding following current row interval true false array tuple map join inner left right full outer cross on using union all any nulls first last global date timestamp second minute hour day week month quarter year filter'.split(
    ' '
  )
);
/*
 * Règles de garde d’une proposition SQL ou VRL, avant toute compilation. ctx : { columns, cte } (colonnes de la table ;
 * le nom de la CTE fournie, base). Rend { ok, errors }.
 */
export function aihGuard(slot, code, ctx) {
  const c = ctx || {};
  const errors = [];
  const text = String(code || '').trim();
  if (!text) return { ok: false, errors: [fr`proposition vide`] };
  if (text.length > 20000) return { ok: false, errors: [fr`proposition trop longue (plus de 20 000 caractères)`] };
  const lang = (AIH_SLOTS[slot] || {}).lang;
  if (lang === 'vrl') {
    const bad =
      /\b(get_env_var|get_secret|set_secret|remove_secret|http_request|dns_lookup|reverse_dns|get_hostname|get_enrichment_table_record|find_enrichment_table_records|parse_groks?_file)\s*!?\s*\(/.exec(
        text
      );
    if (bad)
      errors.push(
        fr`fonction refusée : ${bad[1]}() lit hors de l’événement (environnement, secrets, réseau ou fichiers)`
      );
    if (/\$\{|\$[A-Za-z_]/.test(text))
      errors.push(fr`interpolation $… refusée : Vector la résoudrait depuis son environnement`);
    return { ok: !errors.length, errors };
  }
  if (lang === 'text') return { ok: true, errors };
  if (slot === 'ch.type') {
    if (!/^[A-Za-z][A-Za-z0-9_]*(\(.*\))?(\s+CODEC\(.*\))?(\s+DEFAULT\s+.*)?$/s.test(text) || /;/.test(text))
      errors.push(fr`un type ClickHouse attendu, par exemple LowCardinality(String) ou String CODEC(ZSTD(3))`);
    if (/\b(url|file|s3|remote|executable)\s*\(/i.test(text)) errors.push(fr`fonction refusée dans un type`);
    return { ok: !errors.length, errors };
  }
  const lx = sqlTokens(text);
  if (lx.error) return { ok: false, errors: [lx.error] };
  const toks = lx.toks;
  const statement = slot === 'ch.statement';
  if (toks.some(t => t.t === 'comment')) errors.push(fr`commentaire refusé dans le code proposé`);
  if (toks.some(t => t.t === 'op' && t.v === ';')) errors.push(fr`une seule expression : point-virgule refusé`);
  const first = toks.find(t => t.t === 'id');
  if (statement && (!first || !/^SELECT$/i.test(first.v)))
    errors.push(fr`un seul SELECT attendu, qui lit la CTE base fournie (contrat ch.statement)`);
  const known = new Set(Object.keys(c.columns || {}).map(k => k.toLowerCase()));
  // Alias (AS x) et paramètres de lambda (x -> …) : des noms que la proposition définit elle-même
  const aliases = new Set();
  toks.forEach((t, i) => {
    if (t.t === 'id' && /^AS$/i.test(t.v) && toks[i + 1] && (toks[i + 1].t === 'id' || toks[i + 1].t === 'qid'))
      aliases.add(toks[i + 1].v.toLowerCase());
    if (t.t === 'id' && toks[i + 1] && toks[i + 1].v === '-' && toks[i + 2] && toks[i + 2].v === '>')
      aliases.add(t.v.toLowerCase());
  });
  const unknown = new Set();
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t.t !== 'id' && t.t !== 'qid') continue;
    const next = toks[i + 1];
    const prev = toks[i - 1];
    const isCall = next && next.t === 'op' && next.v === '(' && t.t === 'id';
    if (isCall && SQL_FORBIDDEN_FN.test(t.v)) errors.push(fr`fonction refusée : ${t.v}()`);
    if (t.t === 'id' && SQL_FORBIDDEN_KW.test(t.v)) errors.push(fr`mot clé refusé : ${t.v.toUpperCase()}`);
    if (t.t === 'id' && /^system$/i.test(t.v) && next && next.v === '.') errors.push(fr`tables system.* refusées`);
    if (t.t === 'id' && /^(SELECT|FROM|JOIN|ARRAY JOIN)$/i.test(t.v) && !statement)
      errors.push(fr`${t.v.toUpperCase()} refusé : le contrat ${slot} attend une expression, pas une requête`);
    // FROM / JOIN : seulement la CTE fournie (base), ou une sous-requête
    if (t.t === 'id' && /^(FROM|JOIN)$/i.test(t.v) && statement) {
      const tgt = toks[i + 1];
      if (tgt && !(tgt.t === 'op' && tgt.v === '(') && String(tgt.v).toLowerCase() !== (c.cte || 'base'))
        errors.push(fr`${t.v.toUpperCase()} ${tgt.v} refusé : la requête ne lit que la CTE ${c.cte || 'base'}`);
      if (tgt && toks[i + 2] && toks[i + 2].v === '.')
        errors.push(fr`table qualifiée refusée après ${t.v.toUpperCase()}`);
    }
    // Colonnes : une colonne du schéma, une fonction, un mot clé, un alias de la proposition
    if (known.size && !isCall && !(prev && prev.t === 'op' && prev.v === '.')) {
      const v = t.v.toLowerCase();
      if (
        !known.has(v) &&
        !SQL_KW.has(v) &&
        !aliases.has(v) &&
        v !== (c.cte || 'base') &&
        !/^(nan|inf)$/.test(v) &&
        !CH_TYPE.test(t.v)
      )
        unknown.add(t.v);
    }
  }
  if (unknown.size)
    errors.push(
      fr`colonne${unknown.size > 1 ? 's' : ''} absente${unknown.size > 1 ? 's' : ''} du schéma : ${[...unknown].slice(0, 6).join(', ')}`
    );
  return { ok: !errors.length, errors: [...new Set(errors)] };
}

/* ---------- Paramètres et application ---------- */
// Les paramètres reliés à leur valeur (chStr en SQL, chaîne VRL), et les valeurs factices rétablies. APRÈS la garde.
export function aihBind(code, req, lang) {
  let out = String(code);
  for (const [k, v] of Object.entries((req && req.params) || {}))
    out = out.split(`{${k}:String}`).join(lang === 'vrl' ? vrlStr(v) : chStr(v));
  for (const [fake, original] of Object.entries((req && req.redactions) || {})) out = out.split(fake).join(original);
  return out;
}
// Paramètres non reliés : un {pN:String} que la demande ne connaît pas
export const aihUnboundParams = code =>
  [...String(code).matchAll(/\{([A-Za-z_]\w*):[A-Za-z0-9_()]+\}/g)].map(m => m[1]);

/*
 * Applique une proposition (déjà gardée et reliée) au texte d’une traduction : le marqueur exact du trou est remplacé.
 * ch.bool, ch.expr et ch.agg : entre parenthèses ; ch.statement : l’instruction entière ; vrl.block : le commentaire
 * d’en-tête devient l’étiquette de la proposition, suivie du code, le code d’origine restant en commentaire. Rend le texte,
 * ou null si le marqueur n’y est pas (proposition périmée).
 */
export function aihApply(text, hole, code, label, raw) {
  const src = String(text);
  if (!hole.marker || !src.includes(hole.marker)) return null;
  const tag = label || `AI · ${hole.id}`;
  if (hole.slot === 'vrl.block' || hole.slot === 'vrl.parse') {
    // Dans une configuration Vector, les $ du code VRL sont doublés (Vector interpole ${VAR} et $VAR dans tout le
    // fichier) ; dans un programme VRL seul (raw), ils restent simples
    if (!raw) code = String(code).replace(/\$/g, '$$$$');
    return src
      .split('\n')
      .map(line => {
        const at = line.indexOf(hole.marker);
        if (at < 0) return line;
        const ind = line.slice(0, at);
        return [fr`${ind}# ✦ ${tag} (proposition, à vérifier) — ${hole.marker.replace(/^#\s*/, '')}`]
          .concat(
            String(code)
              .split('\n')
              .map(l => ind + l)
          )
          .join('\n');
      })
      .join('\n');
  }
  const body =
    hole.slot === 'ch.statement' ? `${String(code).trim()} /* ✦ ${tag} */` : `(${String(code).trim()}) /* ✦ ${tag} */`;
  return src.split(hole.marker).join(body);
}
