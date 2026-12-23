/*
 * Passerelle — AI help : configuration du modèle (section ai_help de passerelle.yaml), contrôles et jeton.
 *
 * Par défaut, le modèle est un service distant, tiers, joint par le réseau : endpoint https://, model, model_token.
 * Un modèle local (Ollama, llama.cpp) est admis, notamment pour les tests : http:// et un jeton facultatif seulement sur
 * la boucle locale (127.0.0.1, ::1, localhost). Ce cas n’affaiblit aucune garantie du cas distant.
 *
 * Règle anti-SSRF : le service ne se connecte qu’à SA configuration. Aucune fonction de ce module ne prend un endpoint
 * venu d’une requête d’API ou du navigateur.
 */
import dns from 'node:dns';
import fs from 'node:fs';
import net from 'node:net';
import { AIH_DOMAINS, clone, DEFAULT_CONFIG, isObj, mergeConfig } from '../../engine/index.js';
import { ENV_REF, expand } from '../common.js';
import { fr } from '../../i18n/index.js';

const DEF = DEFAULT_CONFIG.ai_help;
// Clés d’un profil : toutes celles de ai_help, sauf les profils et les routes eux-mêmes
export const AIH_PROFILE_KEYS = Object.keys(DEF).filter(k => !['profiles', 'routes', 'accepted_dir'].includes(k));
const ENUMS = {
  api: ['openai', 'ollama'],
  structured_output: ['auto', 'json_schema', 'json', 'none'],
  auto: ['never', 'on-open', 'always'],
  apply: ['manual', 'confirmed']
};
const POSITIVE = ['connect_timeout', 'timeout', 'context', 'max_output_tokens', 'concurrency', 'max_attempts'];
const NON_NEGATIVE = ['requests_per_minute', 'tokens_per_day', 'retries', 'seed'];

/* ---------- Boucle locale ---------- */
export const aihLoopbackIp = a => (net.isIPv4(a) ? a.split('.')[0] === '127' : a === '::1');
const bareHost = u => u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
// Hôte de la boucle locale, sans résolution : une adresse de bouclage écrite telle quelle, ou « localhost »
export function aihLocalHost(host) {
  const h = String(host || '')
    .replace(/^\[|\]$/g, '')
    .toLowerCase();
  if (h === 'localhost') return true;
  if (net.isIP(h)) return aihLoopbackIp(h);
  // 127.1 : forme abrégée, lue comme 127.0.0.1 par l’analyseur d’URL de Node
  return false;
}

/*
 * Adresse d’un modèle de la boucle locale, refusée avant toute connexion sinon. « localhost » est résolu par le fichier
 * hosts, et toutes ses adresses doivent être locales. Sert à passerelle assist --local-model (modèle de ce poste).
 * Rend { addr, port, base, host }.
 */
const localRefused = () =>
  fr`le modèle local doit être sur la boucle locale de ce poste : utilisez http://127.0.0.1:PORT, http://[::1]:PORT ou http://localhost:PORT`;
export async function aihLoopbackTarget(endpoint) {
  const raw = expand(endpoint).trim();
  if (!raw)
    throw new Error(
      fr`le modèle n’a pas d’adresse : ai_help.endpoint (ou assist.model.endpoint), ou --model-endpoint (par exemple http://127.0.0.1:11434)`
    );
  let u;
  try {
    u = new URL(raw);
  } catch {
    throw new Error(fr`adresse du modèle illisible : ${raw}`);
  }
  if (u.protocol !== 'http:') throw new Error(fr`${localRefused()} (pas ${u.protocol}//)`);
  if (u.username || u.password) throw new Error(fr`l’adresse du modèle ne porte ni identifiant ni mot de passe`);
  const host = bareHost(u);
  let addr = host;
  if (!net.isIP(host)) {
    if (host !== 'localhost') throw new Error(fr`${localRefused()} (« ${host} » n’est pas une adresse de bouclage)`);
    const all = await dns.promises.lookup('localhost', { all: true });
    if (!all.length || !all.every(a => aihLoopbackIp(a.address)))
      throw new Error(fr`${localRefused()} (localhost ne désigne pas la boucle locale sur ce poste)`);
    addr = (all.find(a => a.family === 4) || all[0]).address;
  }
  if (!aihLoopbackIp(addr)) throw new Error(fr`${localRefused()} (« ${host} » n’est pas une adresse de bouclage)`);
  return { addr, port: Number(u.port) || 80, base: u.pathname.replace(/\/+$/, ''), host: u.host };
}

/* ---------- Profils ---------- */
// Un profil nommé hérite du profil de base, clé par clé ; tls, data, audit et headers se complètent
function inherit(base, over) {
  const out = clone(base);
  for (const [k, v] of Object.entries(over || {})) {
    if (v === undefined) continue;
    out[k] = isObj(v) && isObj(out[k]) && k !== 'headers' ? Object.assign({}, out[k], clone(v)) : clone(v);
  }
  return out;
}
/*
 * Profils effectifs : default (la section ai_help), puis chaque profil nommé. Les variables PASSERELLE_MODEL_ENDPOINT,
 * PASSERELLE_MODEL, PASSERELLE_MODEL_TOKEN et les options --model-endpoint, --model, --model-token-file s’imposent au
 * profil par défaut. L’ancienne section assist.model est lue (avec un avertissement) quand ai_help n’a pas d’adresse.
 */
export function aihProfiles(cfg, opts) {
  const o = opts || {};
  const env = o.env || process.env;
  const cli = o.cli || {};
  const a = mergeConfig({ ai_help: DEF }, { ai_help: cfg.ai_help || {} }).ai_help;
  const base = {};
  for (const k of AIH_PROFILE_KEYS) base[k] = clone(a[k]);
  let legacy = false;
  const am = (cfg.assist && cfg.assist.model) || {};
  if (!base.endpoint && am.endpoint) {
    legacy = true;
    base.endpoint = am.endpoint;
    base.api = am.api || base.api;
    base.model = base.model || am.model || '';
    if (am.timeout) base.timeout = am.timeout;
    if (am.max_attempts) base.max_attempts = am.max_attempts;
  }
  if (env.PASSERELLE_MODEL_ENDPOINT) base.endpoint = env.PASSERELLE_MODEL_ENDPOINT;
  if (env.PASSERELLE_MODEL) base.model = env.PASSERELLE_MODEL;
  if (env.PASSERELLE_MODEL_TOKEN) base.model_token = '${PASSERELLE_MODEL_TOKEN}';
  if (cli['model-endpoint']) base.endpoint = cli['model-endpoint'];
  if (cli.model) base.model = cli.model;
  if (cli['model-name']) base.model = cli['model-name'];
  if (cli['model-api']) base.api = cli['model-api'];
  if (cli['model-token-file']) base.model_token_file = cli['model-token-file'];
  const profiles = new Map([['default', Object.assign({ name: 'default' }, base)]]);
  for (const [name, p] of Object.entries(a.profiles || {}))
    if (name !== 'default') profiles.set(name, Object.assign(inherit(base, isObj(p) ? p : {}), { name }));
  return { enabled: !!a.enabled, profiles, routes: a.routes || {}, legacy, raw: a };
}
// Ce qu’un profil laisse voir (interface, /v1/ai-help/status, journaux) : jamais un secret
export function aihShown(p) {
  let host = '';
  let local = false;
  try {
    const u = new URL(expand(p.endpoint));
    host = u.host;
    local = aihLocalHost(bareHost(u));
  } catch {
    host = '';
  }
  return { name: p.name, api: p.api, model: p.model, host, local };
}

/* ---------- Jeton : relu à chaque appel (rotation sans redémarrage) ---------- */
export function aihToken(p) {
  if (p.model_token_file) {
    const f = expand(p.model_token_file);
    return fs.readFileSync(f, 'utf8').trim();
  }
  return expand(p.model_token).trim();
}

/* ---------- Contrôles (échec fermé) ---------- */
/*
 * Rend { errors, warnings }. Les erreurs empêchent le service de démarrer quand ai_help.enabled est vrai, et font
 * échouer check-config ; chacune dit le correctif. Il n’existe aucune option pour désactiver la vérification TLS.
 */
export function aihCheck(cfg, opts) {
  const o = opts || {};
  const r = aihProfiles(cfg, o);
  const errors = [];
  const warnings = [];
  const raw = r.raw;
  if (r.legacy)
    warnings.push(
      fr`assist.model est lu comme ai_help (endpoint, api, model) : déplacez ces clés dans la section ai_help, assist.model ne sera plus lu en 2.0.`
    );
  for (const [name, p] of Object.entries(raw.profiles || {})) {
    if (!isObj(p)) {
      errors.push(fr`ai_help.profiles.${name} attend une table de réglages (endpoint, model, model_token…)`);
      continue;
    }
    const unknown = Object.keys(p).filter(k => !AIH_PROFILE_KEYS.includes(k));
    if (unknown.length) errors.push(fr`ai_help.profiles.${name} : clé inconnue ${unknown.join(', ')}`);
  }
  for (const [slot, name] of Object.entries(raw.routes || {}))
    if (!r.profiles.has(String(name)))
      errors.push(
        fr`ai_help.routes.${slot} désigne le profil « ${name} », absent de ai_help.profiles (profils : ${[...r.profiles.keys()].join(', ')})`
      );
  for (const p of r.profiles.values()) {
    const at = p.name === 'default' ? 'ai_help' : `ai_help.profiles.${p.name}`;
    checkProfile(p, at, errors, warnings, o);
  }
  return { errors, warnings, enabled: r.enabled, profiles: r.profiles };
}
function checkProfile(p, at, errors, warnings, o) {
  const err = m => errors.push(`${at}.${m}`);
  for (const [k, list] of Object.entries(ENUMS))
    if (!list.includes(p[k])) err(fr`${k} attend ${list.join(', ')}, pas « ${p[k]} »`);
  for (const k of POSITIVE)
    if (!(Number.isInteger(p[k]) && p[k] > 0)) err(fr`${k} attend un entier strictement positif, pas « ${p[k]} »`);
  for (const k of NON_NEGATIVE)
    if (!(Number.isInteger(p[k]) && p[k] >= 0)) err(fr`${k} attend un entier positif ou nul`);
  if (!(typeof p.temperature === 'number' && p.temperature >= 0 && p.temperature <= 2))
    err(fr`temperature attend un nombre de 0 à 2`);
  if (typeof p.reasoning !== 'boolean') err(fr`reasoning attend true ou false`);
  if (Number.isInteger(p.max_output_tokens) && Number.isInteger(p.context) && p.max_output_tokens >= p.context)
    err(
      fr`max_output_tokens (${p.max_output_tokens}) doit rester sous context (${p.context}) : la demande n’aurait plus de place`
    );
  const d = p.data || {};
  if (!Array.isArray(d.domains) || d.domains.some(x => !AIH_DOMAINS.includes(x)))
    err(fr`data.domains attend une liste parmi ${AIH_DOMAINS.join(', ')}`);
  if (!['mask', 'keep'].includes(d.literals)) err(fr`data.literals attend mask ou keep`);
  if (!['table', 'none'].includes(d.schema)) err(fr`data.schema attend table ou none`);
  if (!Array.isArray(d.redact)) err(fr`data.redact attend une liste de filtres`);
  if (!(Number.isInteger(d.max_request_bytes) && d.max_request_bytes >= 1024))
    err(fr`data.max_request_bytes attend un entier d’au moins 1024`);
  const audit = (p.audit && p.audit.requests) || '';
  if (!['none', 'digest', 'full'].includes(audit)) err(fr`audit.requests attend none, digest ou full`);
  if (d.literals === 'keep')
    warnings.push(
      fr`${at}.data.literals: keep : les valeurs des requêtes (termes cherchés, adresses…) partent telles quelles vers le modèle.`
    );
  if (audit === 'full')
    warnings.push(
      fr`${at}.audit.requests: full : le contenu de chaque demande au modèle est écrit dans le journal d’audit.`
    );
  // Proxy : vide (direct), « env » (HTTPS_PROXY, NO_PROXY), ou une adresse http(s):// sans identifiant en clair
  if (p.proxy && p.proxy !== 'env') {
    let u = null;
    try {
      u = new URL(expand(p.proxy));
    } catch {
      u = null;
    }
    if (!u || !/^https?:$/.test(u.protocol))
      err(fr`proxy attend vide, env, ou une adresse http(s)://, pas « ${p.proxy} »`);
  }
  for (const [k, v] of Object.entries(p.headers || {})) {
    if (typeof v !== 'string') err(fr`headers.${k} attend une chaîne`);
    else if (/auth|key|token|secret|cookie/i.test(k) && !/\$\{[A-Za-z_][A-Za-z0-9_]*\}/.test(v))
      warnings.push(fr`${at}.headers.${k} est écrit en clair : remplacez-le par une référence \${VARIABLE}.`);
  }
  // TLS : certificat client et clé vont ensemble ; chaque fichier doit se lire
  const t = p.tls || {};
  if (!!t.crt_file !== !!t.key_file)
    err(
      fr`tls : ${t.crt_file ? fr`crt_file sans key_file` : fr`key_file sans crt_file`} ; le certificat client et sa clé vont ensemble`
    );
  for (const k of ['ca_file', 'crt_file', 'key_file']) {
    if (!t[k]) continue;
    try {
      fs.accessSync(expand(t[k]), fs.constants.R_OK);
    } catch (e) {
      err(fr`tls.${k} : ${expand(t[k])} est illisible (${e.code || e.message})`);
    }
  }
  // Adresse : https:// par défaut ; http:// seulement sur la boucle locale
  const ep = expand(p.endpoint).trim();
  if (!ep) {
    err(fr`endpoint est vide : renseignez l’adresse du service de modèle (https://…), ou PASSERELLE_MODEL_ENDPOINT`);
    return;
  }
  let u;
  try {
    u = new URL(ep);
  } catch {
    err(fr`endpoint : adresse illisible (${ep})`);
    return;
  }
  if (!/^https?:$/.test(u.protocol)) {
    err(
      fr`endpoint : ${u.protocol}// n’est pas admis ; https:// pour un service distant, http:// sur la boucle locale`
    );
    return;
  }
  if (u.username || u.password)
    err(
      fr`endpoint porte un identifiant : retirez-le de l’adresse et passez le jeton par model_token ou model_token_file`
    );
  if (u.search) err(fr`endpoint porte une chaîne de requête : retirez-la ; un jeton ne passe jamais par l’adresse`);
  const local = aihLocalHost(bareHost(u));
  if (u.protocol === 'http:' && !local)
    err(
      fr`endpoint : http:// vers ${u.host} enverrait le jeton et les demandes en clair sur le réseau. Utilisez https:// (un proxy TLS devant le modèle) ; http:// n’est admis que sur la boucle locale (127.0.0.1, ::1, localhost), pour un modèle local`
    );
  if (!p.model) err(fr`model est vide : le nom exact du modèle attendu par le service (ou PASSERELLE_MODEL)`);
  // Jeton : un fichier (l’emporte), ou une référence ${VARIABLE} ; facultatif seulement sur la boucle locale
  let hasToken = false;
  if (p.model_token_file) {
    const f = expand(p.model_token_file);
    try {
      const st = fs.statSync(f);
      fs.accessSync(f, fs.constants.R_OK);
      // Les autres comptes : jamais. Le groupe : seulement s’il est celui du service (fsGroup d’un pod Kubernetes, secret
      // monté en 0440), sinon un autre compte du groupe lirait le jeton
      const groups = process.platform === 'win32' ? [] : [process.getgid(), ...process.getgroups()];
      if (process.platform !== 'win32' && (st.mode & 0o007 || (st.mode & 0o070 && !groups.includes(st.gid))))
        err(
          fr`model_token_file : ${f} est lisible par d’autres que le compte du service (droits ${(st.mode & 0o777).toString(8)}) : chmod 600 ${f}`
        );
      hasToken = fs.readFileSync(f, 'utf8').trim().length > 0;
      if (!hasToken) err(fr`model_token_file : ${f} est vide`);
    } catch (e) {
      if (e.code) err(fr`model_token_file : ${f} est illisible (${e.code})`);
    }
  } else if (p.model_token) {
    if (!ENV_REF.test(p.model_token)) {
      const m = fr`${at}.model_token est écrit en clair : remplacez-le par une référence \${PASSERELLE_MODEL_TOKEN} (fichier d’environnement), ou par model_token_file.`;
      if (o.strict) errors.push(m);
      else warnings.push(m);
      hasToken = true;
    } else {
      hasToken = !!expand(p.model_token);
      if (!hasToken && !local)
        err(fr`model_token : la variable ${p.model_token} est absente ou vide, le jeton n’aurait aucune valeur`);
    }
  }
  if (!hasToken && !local && !p.model_token)
    err(
      fr`aucun jeton : un service de modèle distant demande model_token (\${PASSERELLE_MODEL_TOKEN}) ou model_token_file ; le jeton n’est facultatif que sur la boucle locale`
    );
}
