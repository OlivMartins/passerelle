/* Passerelle — serveur HTTP (interface + API) et ligne de commande */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import sea from 'node:sea';
import { parseArgs as utilParseArgs } from 'node:util';
import {
  chComment,
  anReport,
  clone,
  configToYAML,
  coverage,
  DEFAULT_CONFIG,
  eqEsError,
  grafanaDashboard,
  grafanaReportMarkdown,
  inventoryCSV,
  inventoryHTML,
  inventoryMarkdown,
  inventorySQLFiles,
  kibanaInventory,
  eventJSON,
  logToVRL,
  pipelinesFromYML,
  profilesFromSystem,
  schemaPullQueries,
  shareInventory,
  sortKeyAdvice,
  batchConfig,
  toYAML,
  translateDSL,
  translateIngest,
  translateLogstash,
  translatePipelines,
  VERDICT_RANK,
  verdictOf,
  VERDICTS,
  watcherReportCSV,
  watcherReportHTML,
  watcherReportMarkdown,
  watcherScrub,
  watcherSQLFiles,
  watcherTranslate,
  watchFromSource
} from './engine/index.js';
import {
  collect,
  ENV_REF,
  expand,
  fail,
  HttpError,
  ingestInputs,
  jobs,
  log,
  outDir,
  VERSION,
  withoutDelay
} from './node/common.js';
import {
  opsActionOf,
  opsAuditOpen,
  opsAuth,
  opsBegin,
  opsBody,
  opsContext,
  opsEnd,
  opsHeaderRef,
  opsInc,
  opsListenRefusal,
  opsMetricsInit,
  opsNote,
  opsPeerRefusal,
  opsRender,
  opsRouteOf,
  opsRuntime,
  opsScopeOf,
  opsShown,
  opsShutdown,
  opsTraceConfigure,
  opsTraceparent,
  opsWithSpan
} from './node/ops.js';
import { loadCfgOrFail, loadConfig } from './node/config.js';
import { validateVector } from './node/vector.js';
import { usagesOf } from './node/usages.js';
import { esClient, verifyCommand } from './node/verify.js';
import { assistCommand } from './node/assist.js';
import { aiHelpCommand } from './node/aihelp/cli.js';
import { aihCliApply, aihCliEnd, aihCliSession, aihLoadAcceptances } from './node/aihelp/accept.js';
import { mcpServe } from './node/mcp.js';
import { aihCheck } from './node/aihelp/config.js';
import { aihConfigure, aihHandle, aihStop } from './node/aihelp/routes.js';
import { aihWorkerMain } from './node/aihelp/pool.js';
import { calculMain, calculPool } from './node/calcul.js';
import {
  aihEnvelope,
  aiHelpFiller,
  HEAVY_ROUTES,
  heavyReply,
  schemaFromDocuments,
  validTimeZone
} from './node/routes.js';
// Le module d’AI help de l’interface, assemblé par scripts/bundle.mjs et servi à la demande (/ui/aihelp.js)
import AIH_UI from 'passerelle:aihelp-ui';
import { isMainThread, parentPort } from 'node:worker_threads';
import { fr, french, lang, traceTexts } from './i18n/index.js';
import './i18n/en/node.js';
import { help } from './node/aide.js';
import { commandLang, inLang, requestLang } from './node/langue.js';

/* ---------- Journalisation JSON (lue par journald) ---------- */

/* ---------- Configuration ---------- */
function configWarnings(cfg) {
  const w = [];
  for (const [sec, key] of [
    ['clickhouse', 'password'],
    ['clickhouse', 'sink_password'],
    ['kafka', 'password'],
    ['elasticsearch', 'password'],
    ['elasticsearch', 'api_key']
  ]) {
    const v = cfg[sec][key];
    if (v && !ENV_REF.test(v))
      w.push(
        fr`${sec}.${key} est écrit en clair : remplacez-le par une référence \${VARIABLE} définie dans le fichier d’environnement.`
      );
  }
  if (!cfg.clickhouse.endpoint) w.push(fr`clickhouse.endpoint est vide : /v1/validate/sql sera indisponible.`);
  cfg.server.tokens.forEach((t, i) => {
    if (t.token && !ENV_REF.test(t.token))
      w.push(
        fr`server.tokens[${i}] (${t.name}) : le jeton est écrit en clair : remplacez-le par une référence \${VARIABLE} définie dans le fichier d’environnement.`
      );
  });
  for (const [k, v] of Object.entries(cfg.server.tracing.headers))
    if (!opsHeaderRef(v))
      w.push(
        fr`server.tracing.headers.${k} est écrit en clair : remplacez-le par une référence \${VARIABLE} définie dans le fichier d’environnement.`
      );
  if (cfg.server.identity_header && !cfg.server.trusted_proxies.length)
    w.push(
      fr`server.identity_header est renseigné sans server.trusted_proxies : l’en-tête sera toujours ignoré, car n’importe quel client peut en écrire un.`
    );
  // AI help : avertissements de la section ai_help ; ses refus, quand elle est activée, empêchent le démarrage (serve)
  const aih = aihCheck(cfg);
  w.push(...aih.warnings);
  if (!aih.enabled && aih.profiles.get('default').endpoint)
    w.push(
      ...aih.errors.map(e => fr`${e} (AI help est désactivé : ce refus empêchera le démarrage quand il sera activé)`)
    );
  return w;
}
// Refus de la section ai_help quand AI help est activé : le service ne démarre pas, le message donne le correctif
// AI help : acceptations du service (ai_help.accepted_dir), rejouées sur chaque traduction, sans modèle. Un fichier
// illisible est écarté et signalé, jamais appliqué à moitié.
function acceptedOf(cfg) {
  const dir = cfg.ai_help && cfg.ai_help.accepted_dir ? expand(cfg.ai_help.accepted_dir) : '';
  if (!dir) return [];
  const { list, errors } = aihLoadAcceptances(dir);
  errors.forEach(e => log('warn', fr`ai_help.accepted_dir : ${e.file} écarté (${e.error})`));
  if (list.length) log('info', fr`AI help : ${list.length} acceptation(s) rejouée(s) depuis ${dir}`);
  return list;
}
/*
 * Enveloppe d’une requête de traduction : { "ai_help": { "input": "<entrée>" | {…}, "accepted": [ acceptation, … ] } }.
 * Un corps qui n’est pas cette enveloppe passe tel quel. Rend { body, accepted, error }.
 */
function aiHelpRefusal(check) {
  if (!check.enabled || !check.errors.length) return '';
  return fr`AI help est activé mais sa configuration est refusée :\n  - ${check.errors.join('\n  - ')}\nCorrigez la section ai_help de passerelle.yaml, ou désactivez-la (ai_help.enabled: false).`;
}
// Section ai_help montrée par check-config : un jeton en clair ou un en-tête secret n’y paraît jamais
function aiHelpShown(a) {
  const c = clone(a);
  const hide = v => (v && !ENV_REF.test(v) ? fr`(en clair, masqué)` : v);
  c.model_token = hide(c.model_token);
  for (const k of Object.keys(c.headers || {}))
    if (!/\$\{[A-Za-z_][A-Za-z0-9_]*\}/.test(c.headers[k])) c.headers[k] = fr`(masqué)`;
  for (const p of Object.values(c.profiles || {})) if (p && p.model_token) p.model_token = hide(p.model_token);
  return c;
}
/* Configuration diffusée (interface, GET /v1/config) : aucun secret en clair */
function publicConfig(cfg) {
  const c = clone(cfg);
  if (c.clickhouse.password && !ENV_REF.test(c.clickhouse.password)) c.clickhouse.password = '${CLICKHOUSE_PASSWORD}';
  if (c.clickhouse.sink_password && !ENV_REF.test(c.clickhouse.sink_password))
    c.clickhouse.sink_password = '${CLICKHOUSE_SINK_PASSWORD}';
  if (c.kafka.password && !ENV_REF.test(c.kafka.password)) c.kafka.password = '${KAFKA_PASSWORD}';
  if (c.elasticsearch.password && !ENV_REF.test(c.elasticsearch.password)) c.elasticsearch.password = '${ES_PASSWORD}';
  if (c.elasticsearch.api_key && !ENV_REF.test(c.elasticsearch.api_key)) c.elasticsearch.api_key = '${ES_API_KEY}';
  // L’interface est servie sans authentification : ni noms de jetons, ni réseau des proxys, ni chemin du journal d’audit,
  // ni service de modèle (AI help : son état passe par /v1/ai-help/status, protégé par la portée ai_help)
  delete c.server;
  delete c.assist;
  delete c.ai_help;
  return c;
}

/* ---------- Interface embarquée ---------- */
function loadUIHtml() {
  try {
    if (sea.isSea()) return sea.getAsset('index.html', 'utf8');
  } catch {
    /* hors binaire */
  }
  const p = process.env.PASSERELLE_UI || path.join(import.meta.dirname, 'passerelle.html');
  return fs.readFileSync(p, 'utf8');
}
function buildUI(cfg) {
  const raw = loadUIHtml();
  const data = JSON.stringify(publicConfig(cfg)).replace(/</g, '\\u003c');
  // Deux pages : avec la configuration, ou sans elle, et l’interface propose alors de la charger avec un jeton
  const page = (attr, json) =>
    raw.replace(
      '<script>',
      () => `<script type="application/json" id="server-config"${attr}>${json}</script>\n<script>`
    );
  const html = page('', data);
  const hashes = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)]
    .map(m => m[1])
    // AI help : le module chargé à la demande s’exécute comme un script en ligne, autorisé par son empreinte
    .concat([AIH_UI])
    .map(t => `'sha256-${crypto.createHash('sha256').update(t, 'utf8').digest('base64')}'`);
  const csp = [
    "default-src 'none'",
    `script-src ${hashes.join(' ')}`,
    "style-src 'unsafe-inline'",
    "img-src 'self' data:",
    "connect-src 'self'",
    // Un gros export Kibana est calculé par un travailleur, lancé avec le script de la page (src/ui/inventaire.js)
    'worker-src blob:',
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'"
  ].join('; ');
  return { html, locked: page(' data-locked="1"', '{}'), csp };
}

/* ---------- Outils HTTP ---------- */
const SEC_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'cache-control': 'no-store'
};
function send(res, status, body, headers) {
  const own = { 'content-language': lang(), 'content-length': Buffer.byteLength(body) };
  res.writeHead(status, Object.assign({}, SEC_HEADERS, headers || {}, own));
  res.end(body);
}
function json(res, status, obj) {
  if (res.opsRq) opsNote(res.opsRq, obj);
  send(res, status, JSON.stringify(obj, null, 2) + '\n', { 'content-type': 'application/json; charset=utf-8' });
}
// raw : les octets, pour un corps que le service ne décodera pas lui-même
function readBody(req, limit, raw) {
  const tooBig = () => new HttpError(413, fr`corps de requête limité à ${Math.round(limit / 1024)} Kio`);
  if (+req.headers['content-length'] > limit) return Promise.reject(tooBig());
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let over = false;
    req.on('data', c => {
      if (over) return;
      size += c.length;
      if (size > limit) {
        over = true;
        chunks.length = 0;
        reject(tooBig());
      } else chunks.push(c);
    });
    req.on('end', () => {
      if (!over) resolve(raw ? Buffer.concat(chunks) : Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', reject);
  });
}
// Le client a lu ce qui attendait, ou il est parti
function drained(res) {
  return new Promise(ok => {
    const done = () => {
      res.off('drain', done);
      res.off('close', done);
      ok();
    };
    res.on('drain', done);
    res.on('close', done);
  });
}
function isLoopback(host) {
  return host === '127.0.0.1' || host === '::1' || host === 'localhost';
}
// Une page web ouverte sur le poste ne doit pas pouvoir appeler l’API : requête intersite (CSRF),
// ou nom de domaine qui pointe soudain vers 127.0.0.1 (DNS rebinding), ce que seul un jeton empêchait.
function crossSiteRefusal(req, rt) {
  const site = req.headers['sec-fetch-site'];
  if (site === 'cross-site' || site === 'same-site') return fr`requête intersite refusée`;
  return localRefusal(req, rt);
}
function localRefusal(req, rt) {
  if (rt.authRequired) return '';
  // Sans jeton, la connexion elle-même doit venir de la boucle locale : l’en-tête Host est écrit par le client,
  // il n’arrête qu’un navigateur (DNS rebinding), pas un client du réseau (audit de sécurité n° 2)
  const peer = opsPeerRefusal(rt, req);
  if (peer) return peer;
  const m = /^(\[[^\]]*\]|[^:]*)(?::\d+)?$/.exec(req.headers.host || '');
  const host = m ? m[1].replace(/^\[|\]$/g, '').toLowerCase() : '';
  return isLoopback(host)
    ? ''
    : fr`sans jeton configuré (PASSERELLE_TOKEN ou server.tokens), l’API ne répond qu’aux requêtes adressées à localhost, 127.0.0.1 ou [::1]`;
}

/*
 * La page est servie à tous, mais sa configuration nomme des tables, des adresses et des comptes : elle ne part qu’à qui
 * la lirait par /v1/config (jeton de portée translate), ou à un utilisateur que le proxy de confiance a authentifié.
 */
function mayReadConfig(req, rq, rt) {
  if (!rt.authRequired) return !localRefusal(req, rt);
  if (rq.identity) return true;
  const a = opsAuth(req, rt);
  return a.ok && a.scopes.has('translate');
}

/* ---------- Validation par les moteurs réels ---------- */
// Validations Vector et SQL confondues : chacune occupe un processus ou une requête ClickHouse jusqu’à son délai
const MAX_JOBS = 2;
async function limited(job) {
  if (jobs.running >= MAX_JOBS) {
    opsInc('passerelle_validation_rejected_total');
    throw new HttpError(429, fr`trop de validations en cours, réessayez dans quelques secondes`);
  }
  jobs.running++;
  try {
    return await job();
  } finally {
    jobs.running--;
  }
}
function withoutStrings(s) {
  return s
    .replace(/'(?:[^'\\]|\\.)*'/g, "''")
    .replace(/`(?:[^`\\]|\\.)*`/g, '``')
    .replace(/--[^\n]*/g, '');
}
/*
 * EXPLAIN indexes = 1 évalue les sous-requêtes scalaires et imprime leur valeur dans le plan : sans garde,
 * la validation lirait toute table accessible au compte du service (vérifié sur ClickHouse 26.9).
 * La requête est donc d’abord analysée par EXPLAIN AST, qui ne lit aucune donnée : seules les tables de la
 * configuration (index_mapping, default_table, listes nommées) et les CTE de la requête sont acceptées,
 * sans fonction de table (url, file, remote…) ni lecture hors requête (dictGet, joinGet, file).
 */
function allowedTables(cfg) {
  const ch = cfg.clickhouse;
  const db = expand(ch.database) || 'default';
  const qualify = t => (String(t).includes('.') ? String(t) : `${db}.${t}`);
  return new Set(
    [
      ...Object.values(ch.index_mapping || {}),
      ch.default_table,
      (ch.lists && ch.lists.table) || `${db}.passerelle_lists`
    ]
      .filter(Boolean)
      .map(qualify)
  );
}
function parseAST(text) {
  const root = { text: '', children: [] };
  const stack = [{ indent: -1, node: root }];
  for (const line of String(text).split('\n')) {
    if (!line.trim()) continue;
    const indent = line.length - line.trimStart().length;
    const node = { text: line.trim(), children: [] };
    while (stack[stack.length - 1].indent >= indent) stack.pop();
    stack[stack.length - 1].node.children.push(node);
    stack.push({ indent, node });
  }
  return root;
}
function astReferences(root) {
  const refs = [];
  const todo = [[root, null]];
  while (todo.length) {
    const [n, parent] = todo.pop();
    let m;
    if ((m = /^TableIdentifier (\S+)/.exec(n.text))) refs.push({ kind: 'table', name: m[1] });
    else if ((m = /^Function (\w+)/.exec(n.text))) {
      if (parent && parent.text.startsWith('TableExpression')) refs.push({ kind: 'function', name: m[1] });
      // Fonctions qui lisent hors de la requête : dictionnaires, tables Join, fichiers du serveur
      else if (/^(dict\w*|joinGet\w*|file)$/i.test(m[1])) refs.push({ kind: 'reader', name: m[1] });
      else if (/^(global)?(not)?(null)?in$/i.test(m[1])) {
        // x IN db.table : la table est un simple identifiant à droite de IN
        const args = n.children[0] ? n.children[0].children : [];
        if (args[1] && /^Identifier \S+$/.test(args[1].text.replace(/ \(alias .*\)$/, '')))
          refs.push({ kind: 'table', name: args[1].text.split(' ')[1] });
      }
    }
    for (const c of n.children) todo.push([c, n]);
  }
  return refs;
}
async function clickhouseQuery(cfg, body, params) {
  const ep = expand(cfg.clickhouse.endpoint).replace(/\/+$/, '');
  const url = new URL(ep + '/');
  url.searchParams.set('database', expand(cfg.clickhouse.database) || 'default');
  // readonly=1 et non 2 : en 2, la requête peut changer ses réglages (SETTINGS max_execution_time = 0)
  // et appeler d’autres hôtes par url() ; vérifié sur ClickHouse 26.9
  url.searchParams.set('readonly', '1');
  url.searchParams.set('max_execution_time', '15');
  for (const [k, v] of params) url.searchParams.set(k, v);
  const headers = { 'content-type': 'text/plain; charset=utf-8' };
  const user = expand(cfg.clickhouse.user);
  if (user) {
    headers['x-clickhouse-user'] = user;
    headers['x-clickhouse-key'] = expand(cfg.clickhouse.password);
  }
  // L’appel à ClickHouse est un span enfant (ni SQL ni requête dans ses attributs) ; ClickHouse reprend le traceparent
  return opsWithSpan(
    'clickhouse.query',
    3,
    {
      'db.system.name': 'clickhouse',
      'server.address': url.hostname,
      'server.port': Number(url.port) || (url.protocol === 'https:' ? 443 : 80)
    },
    async span => {
      const traceparent = opsTraceparent(span);
      if (traceparent) headers.traceparent = traceparent;
      let r;
      try {
        r = await fetch(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(20000) });
      } catch (e) {
        throw new HttpError(502, fr`ClickHouse injoignable : ${e.cause ? e.cause.code || e.cause.message : e.message}`);
      }
      if (span) span.attrs['http.response.status_code'] = r.status;
      return { ok: r.ok, status: r.status, text: (await r.text()).trim() };
    }
  );
}
async function validateSQL(cfg, sql, query) {
  if (!expand(cfg.clickhouse.endpoint)) throw new HttpError(503, fr`clickhouse.endpoint n’est pas configuré`);
  const stmt = withoutDelay(String(sql).trim().replace(/;\s*$/, ''));
  const bare = withoutStrings(stmt);
  if (/;/.test(bare)) throw new HttpError(400, fr`une seule requête à la fois`);
  if (!/^\s*(WITH|SELECT)\b/i.test(bare.replace(/^(\s*--[^\n]*\n)*/, '')))
    throw new HttpError(400, fr`seules les requêtes SELECT (éventuellement précédées de WITH) sont acceptées`);
  // Paramètres de requête ({nom:Type}) : param_nom=… dans l’adresse de l’appel, transmis à ClickHouse
  const params = [...query].filter(([k]) => /^param_[A-Za-z_][A-Za-z0-9_]*$/.test(k));
  const ast = await clickhouseQuery(cfg, `EXPLAIN AST ${stmt}`, params);
  if (!ast.ok) return { valid: false, status: ast.status, plan: ast.text };
  const db = expand(cfg.clickhouse.database) || 'default';
  const allowed = allowedTables(cfg);
  const ctes = new Set([...bare.matchAll(/(?:\bWITH\b|,)\s*`?([A-Za-z_][A-Za-z0-9_]*)`?\s+AS\s*\(/gi)].map(m => m[1]));
  for (const ref of astReferences(parseAST(ast.text))) {
    if (ref.kind === 'function') throw new HttpError(400, fr`fonction de table refusée : ${ref.name}()`);
    if (ref.kind === 'reader')
      throw new HttpError(400, fr`fonction refusée : ${ref.name}() lit des données hors de la requête`);
    const name = ref.name.replace(/`/g, '');
    if (!name.includes('.') && ctes.has(name)) continue;
    const table = name.includes('.') ? name : `${db}.${name}`;
    if (!allowed.has(table))
      throw new HttpError(
        400,
        fr`table ${table} hors de la configuration : la validation ne lit que ${[...allowed].join(', ')} (clickhouse.index_mapping, default_table, lists.table)`
      );
  }
  const r = await clickhouseQuery(cfg, `EXPLAIN indexes = 1 ${stmt} FORMAT TSVRaw`, params);
  return { valid: r.ok, status: r.status, plan: r.text };
}

/* ---------- Serveur ---------- */
// Entier d’une variable d’environnement, borné ; absente ou vide : la valeur par défaut
function envInt(name, def, min, max) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return def;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max)
    throw new Error(fr`${name} attend un entier de ${min} à ${max}, pas « ${raw} »`);
  return n;
}
function parseListen(s) {
  const m = /^\[([^\]]+)\]:(\d+)$/.exec(s) || /^([^:]+):(\d+)$/.exec(s) || /^()(\d+)$/.exec(s);
  if (!m) throw new Error(fr`adresse d’écoute invalide : ${s} (attendu hôte:port)`);
  return { host: m[1] || '127.0.0.1', port: +m[2] };
}
function serve(opts) {
  const cfgFile = opts.config || process.env.PASSERELLE_CONFIG || null;
  let cfg = loadConfig(cfgFile);
  let ui = buildUI(cfg);
  let ops = opsRuntime(cfg);
  try {
    opsAuditOpen(ops.auditLog);
  } catch (e) {
    throw new Error(
      fr`server.audit_log : ${ops.auditLog} ne s’ouvre pas en écriture (${e.code || e.message}). Le service ne démarre pas sans son journal d’audit.`
    );
  }
  opsTraceConfigure(ops);
  opsMetricsInit();
  const { host, port } = parseListen(opts.listen || process.env.PASSERELLE_LISTEN || '127.0.0.1:8080');
  // Sans jeton, le service n’écoute que sur la boucle locale : il refuse de démarrer plutôt que d’ouvrir l’API au réseau
  const refusal = opsListenRefusal(ops, host, port);
  if (refusal) throw new Error(refusal);
  // AI help : contrôles au démarrage, en échec fermé ; le diagnostic du modèle tourne ensuite en arrière-plan
  let aih = aihConfigure(cfg);
  const aihRefused = aiHelpRefusal(aih.check);
  if (aihRefused) throw new Error(aihRefused);
  aih.adopt();
  let serviceAccepted = acceptedOf(cfg);
  const LIMIT = 2 * 1024 * 1024;
  // Un export Kibana complet ou un gros tableau de bord dépassent vite 2 Mio : leurs routes acceptent davantage, et un
  // gros corps est calculé par un processus à part, pas par le fil qui répond à /healthz (src/node/calcul.js)
  const INVENTORY_LIMIT = 32 * 1024 * 1024;
  const IN_PLACE = 128 * 1024;
  const calcul = calculPool({
    size: envInt('PASSERELLE_CALCUL_PROCESSES', 1, 1, 16),
    memoryMb: envInt('PASSERELLE_CALCUL_MEMORY_MB', 512, 128, 32768),
    timeoutMs: envInt('PASSERELLE_CALCUL_TIMEOUT_S', 100, 1, 3600) * 1000
  });
  async function heavy(req, res, rq, url) {
    const body = await readBody(req, INVENTORY_LIMIT, true);
    opsBody(rq, body);
    if (body.length <= IN_PLACE) {
      const r = heavyReply(url.pathname, url.search, body.toString('utf8'), cfg, serviceAccepted);
      opsNote(rq, r);
      return send(res, r.status, [...r.body].join(''), r.headers);
    }
    try {
      await calcul.run(
        { path: url.pathname, search: url.search, body, cfg, accepted: serviceAccepted },
        {
          head: r => {
            opsNote(rq, r);
            res.writeHead(r.status, Object.assign({}, SEC_HEADERS, r.headers));
          },
          write: piece => (res.write(piece) ? null : drained(res)),
          onGone: fn => res.once('close', () => res.writableFinished || fn())
        }
      );
      res.end();
    } catch (e) {
      // La réponse a commencé : la couper dit au client qu’elle est incomplète
      if (res.headersSent) {
        log('error', fr`réponse interrompue`, { error: e.message, request_id: rq.id });
        return res.destroy();
      }
      throw e;
    }
  }
  configWarnings(cfg).forEach(w => log('warn', w));
  if (!ops.authRequired)
    log(
      'info',
      fr`aucun jeton (PASSERELLE_TOKEN, server.tokens) : l’API /v1 est accessible sans authentification, aux seules connexions de la boucle locale`,
      { listen: `${host}:${port}` }
    );
  log('info', 'exploitation', {
    jetons: ops.tokens.map(t => t.name),
    metrics: ops.metrics,
    audit: ops.auditLog || fr`journal du service`,
    traces: ops.tracing ? ops.tracing.endpoint.replace(/^(\w+:\/\/)[^/@]*@/, '$1') : false,
    identite: ops.identityHeader || false,
    proxys_de_confiance: Boolean(ops.proxies)
  });

  const handle = async (req, res, rq) => {
    const rt = rq.rt;
    let url;
    // Une adresse comme « // » ne s’analyse pas : sans cette garde, l’exception arrêterait le processus
    try {
      url = new URL(req.url, 'http://localhost');
    } catch {
      return json(res, 400, { error: fr`adresse de requête invalide` });
    }
    rq.path = url.pathname;
    rq.route = opsRouteOf(url.pathname);
    rq.action = opsActionOf(url.pathname);
    // Origine de la requête, jeton, puis portée du jeton. Vrai quand la réponse de refus est partie.
    const denied = scope => {
      const refusal = crossSiteRefusal(req, rt);
      if (refusal) {
        rq.refused = 'intersite';
        json(res, 403, { error: refusal });
        return true;
      }
      const a = opsAuth(req, rt);
      if (!a.ok) {
        rq.refused = a.reason;
        json(res, 401, { error: fr`jeton absent ou invalide (Authorization: Bearer …)` });
        return true;
      }
      rq.token = a.name;
      if (scope && !a.scopes.has(scope)) {
        rq.refused = 'portee';
        json(res, 403, { error: fr`ce jeton n’a pas la portée « ${scope} » que demande cette route` });
        return true;
      }
      return false;
    };
    try {
      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html'))
        return send(res, 200, mayReadConfig(req, rq, rt) ? ui.html : ui.locked, {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'private, no-cache',
          'content-security-policy': ui.csp
        });
      if (req.method === 'GET' && url.pathname === '/ui/aihelp.js')
        return send(res, 200, AIH_UI, {
          'content-type': 'text/javascript; charset=utf-8',
          'cache-control': 'no-cache'
        });
      if (req.method === 'GET' && url.pathname === '/healthz')
        return json(res, 200, { status: 'ok', version: VERSION });
      if (url.pathname === '/metrics') {
        if (!rt.metrics) return json(res, 404, { error: fr`ressource inconnue` });
        if (denied('metrics')) return;
        if (req.method !== 'GET') return json(res, 405, { error: fr`méthode non autorisée` });
        return send(res, 200, opsRender(), { 'content-type': 'text/plain; version=0.0.4; charset=utf-8' });
      }
      if (!url.pathname.startsWith('/v1/')) return json(res, 404, { error: fr`ressource inconnue` });
      if (denied(opsScopeOf(url.pathname))) return;
      if (req.method === 'GET' && url.pathname === '/v1/config') return json(res, 200, publicConfig(cfg));
      if (
        url.pathname.startsWith('/v1/ai-help/') &&
        (await aihHandle(req, res, url, { json, readBody: r => readBody(r, LIMIT), rq }))
      )
        return;
      if (req.method !== 'POST') return json(res, 405, { error: fr`méthode non autorisée` });
      if (HEAVY_ROUTES.has(url.pathname)) return await heavy(req, res, rq, url);
      let body = await readBody(req, LIMIT);
      opsBody(rq, body);
      // AI help : acceptations jointes à la requête (enveloppe { "ai_help": { "input": …, "accepted": […] } }), en plus
      // de celles du service (ai_help.accepted_dir). Rejouées sans modèle, garde comprise.
      const env = aihEnvelope(body);
      if (env.error) return json(res, 400, { error: env.error });
      body = env.body;
      const aihServe = aiHelpFiller(env, serviceAccepted);
      switch (url.pathname) {
        case '/v1/translate/dsl': {
          const r = translateDSL(body, cfg, { index: url.searchParams.get('index') || '' });
          if (r.empty) return json(res, 400, { error: fr`requête vide`, verdict: 'unrecognized' });
          if (r.error) return json(res, 422, { error: r.error, verdict: 'unrecognized' });
          const aihOut = aihServe('dsl', r);
          return json(res, 200, {
            verdict: verdictOf(r),
            table: r.table,
            sql: r.sql,
            statements: r.statements,
            parameters: r.parameters,
            lists: r.lists,
            notes: r.notes,
            coverage: coverage(r.stats),
            summary: r.sentence,
            ai_help: aihOut
          });
        }
        case '/v1/translate/logstash': {
          const fmt = url.searchParams.get('format') === 'toml' ? 'toml' : 'yaml';
          const r = translateLogstash(body, cfg);
          if (r.empty) return json(res, 400, { error: fr`pipeline vide`, verdict: 'unrecognized' });
          if (r.error) return json(res, 422, { error: r.error, verdict: 'unrecognized' });
          const aihOut = aihServe('logstash', r);
          return json(res, 200, {
            verdict: verdictOf(r),
            format: fmt,
            config: r[fmt],
            notes: r.notes,
            coverage: coverage(r.stats),
            topology: r.graph,
            env: r.env,
            summary: r.sentence,
            ai_help: aihOut
          });
        }
        case '/v1/translate/log': {
          // Corps : quelques lignes d’un journal. Paramètres : convention (otel, ecs), timezone, log_format (auto ou un
          // format), name (nom du journal), keep_original=false, format (yaml, toml) de la configuration renvoyée
          const fmt = url.searchParams.get('format') === 'toml' ? 'toml' : 'yaml';
          const r = logToVRL(body, cfg, {
            convention: url.searchParams.get('convention') || 'otel',
            timezone: url.searchParams.get('timezone') || 'UTC',
            format: url.searchParams.get('log_format') || 'auto',
            name: url.searchParams.get('name') || 'journal',
            keepOriginal: url.searchParams.get('keep_original') !== 'false'
          });
          if (r.empty) return json(res, 400, { error: fr`aucune ligne de journal`, verdict: 'unrecognized' });
          if (r.error) return json(res, 400, { error: r.error });
          const aihOut = aihServe('logs', r);
          return json(res, 200, {
            verdict: verdictOf(r),
            log_format: r.format,
            convention: r.convention,
            format: fmt,
            config: r[fmt],
            vrl: r.vrl,
            transform: r.transform,
            fields: r.fields,
            events: r.events.map(e => ({ text: e.text, recognized: e.recognized, event: eventJSON(e.event) })),
            tests: r.tests,
            notes: r.notes,
            coverage: coverage(r.stats),
            summary: r.sentence,
            ai_help: aihOut
          });
        }
        case '/v1/validate/vector':
          return json(res, 200, await limited(() => validateVector(body, url.searchParams.get('format') || 'yaml')));
        case '/v1/validate/sql':
          return json(res, 200, await limited(() => validateSQL(cfg, body, url.searchParams)));
        default:
          return json(res, 404, { error: fr`ressource inconnue` });
      }
    } catch (e) {
      if (e instanceof HttpError) {
        if (e.status === 413) {
          res.setHeader('connection', 'close');
          res.on('finish', () => req.socket.destroy());
        }
        return json(res, e.status, { error: e.message });
      }
      log('error', fr`erreur interne`, { error: e.message, stack: e.stack, request_id: rq.id });
      return json(res, 500, { error: fr`erreur interne` });
    }
  };
  const server = http.createServer((req, res) => {
    const rq = opsBegin(req, res, ops);
    res.on('finish', () => opsEnd(rq, res));
    res.on('close', () => opsEnd(rq, res));
    inLang(requestLang(req), () => opsContext.run(rq, () => handle(req, res, rq))).catch(e =>
      log('error', fr`erreur interne`, { error: e.message, request_id: rq.id })
    );
  });
  server.requestTimeout = 120000;
  server.headersTimeout = 15000;
  server.keepAliveTimeout = 5000;
  server.on('error', e => {
    log('error', fr`écoute impossible sur ${host}:${port}`, { error: e.code || e.message });
    process.exit(1);
  });
  server.listen(port, host, () =>
    log('info', fr`Passerelle démarrée`, {
      version: VERSION,
      listen: `${host}:${port}`,
      config: cfgFile || fr`(valeurs par défaut)`,
      node: process.version
    })
  );
  process.on('SIGHUP', () => {
    // Tout est préparé avant d’être adopté : un rechargement refusé ne change rien. Le fichier d’audit est rouvert,
    // ce qui est le signal d’une rotation (logrotate : postrotate → systemctl reload passerelle).
    try {
      const next = loadConfig(cfgFile);
      const nextUi = buildUI(next);
      const nextOps = opsRuntime(next);
      // Un rechargement qui retire le dernier jeton d’un service ouvert au réseau est refusé, comme au démarrage
      const reloadRefusal = opsListenRefusal(nextOps, host, port);
      if (reloadRefusal) throw new Error(reloadRefusal);
      const nextAih = aihConfigure(next);
      const aihReload = aiHelpRefusal(nextAih.check);
      if (aihReload) throw new Error(aihReload);
      const nextAccepted = acceptedOf(next);
      try {
        opsAuditOpen(nextOps.auditLog);
      } catch (e) {
        throw new Error(fr`server.audit_log : ${nextOps.auditLog} ne s’ouvre pas en écriture (${e.code || e.message})`);
      }
      cfg = next;
      ui = nextUi;
      ops = nextOps;
      aih = nextAih;
      aih.adopt();
      serviceAccepted = nextAccepted;
      opsTraceConfigure(ops);
      configWarnings(cfg).forEach(w => log('warn', w));
      opsInc('passerelle_config_reloads_total', { result: 'ok' });
      log('info', fr`configuration rechargée`, { config: cfgFile });
    } catch (e) {
      opsInc('passerelle_config_reloads_total', { result: 'refused' });
      log('error', fr`rechargement refusé, configuration précédente conservée`, { error: e.message });
    }
  });
  // À l’arrêt, les traces en attente partent avant la sortie
  const stop = sig => {
    log('info', fr`arrêt demandé`, { signal: sig });
    aihStop();
    calcul.close();
    server.close(() => {
      opsShutdown().then(() => process.exit(0));
    });
    setTimeout(() => process.exit(0), 8000).unref();
  };
  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('SIGINT', () => stop('SIGINT'));
}

/* ---------- Ligne de commande ---------- */
// Une remarque sur la sortie d’erreur ; son code, stable, est au bout de la ligne pour un script qui la lit
const noteLine = n => `    [${n.level}] ${n.title}${n.detail ? ` — ${n.detail}` : ''} (${n.id})\n`;
// Options déclarées : une option mal écrite ou une valeur inconnue est une erreur, pas une option ignorée
// (« --fail-on todos » désactivait en silence le contrôle d’une intégration continue).
const OPTIONS = {
  config: { type: 'string' },
  listen: { type: 'string' },
  index: { type: 'string' },
  out: { type: 'string' },
  format: { type: 'string' },
  'fail-on': { type: 'string' },
  'ai-help': { type: 'string' },
  into: { type: 'string' },
  only: { type: 'string' },
  quiet: { type: 'boolean' },
  verbose: { type: 'boolean' },
  preset: { type: 'string' },
  compact: { type: 'boolean' },
  json: { type: 'boolean' },
  table: { type: 'string', multiple: true },
  timezone: { type: 'string' },
  convention: { type: 'string' },
  'log-format': { type: 'string' },
  'no-original': { type: 'boolean' },
  text: { type: 'string' },
  field: { type: 'string' },
  from: { type: 'string' },
  to: { type: 'string' },
  last: { type: 'string' },
  lag: { type: 'string' },
  es: { type: 'string' },
  sample: { type: 'string' },
  reference: { type: 'string' },
  'logstash-bin': { type: 'string' },
  'vector-bin': { type: 'string' },
  ecs: { type: 'string' },
  examples: { type: 'string' },
  timeout: { type: 'string' },
  'max-queries': { type: 'string' },
  queries: { type: 'string', multiple: true },
  'no-values': { type: 'boolean' },
  'no-window': { type: 'boolean' },
  'no-es': { type: 'boolean' },
  title: { type: 'string' },
  keep: { type: 'boolean' },
  strict: { type: 'boolean' },
  'local-model': { type: 'boolean' },
  'model-endpoint': { type: 'string' },
  'model-name': { type: 'string' },
  'model-api': { type: 'string' },
  model: { type: 'string' },
  'model-token-file': { type: 'string' },
  profile: { type: 'string', multiple: true },
  'max-tokens': { type: 'string' },
  'min-rate': { type: 'string' },
  'min-confirmed': { type: 'string' },
  consent: { type: 'string' },
  'dry-run': { type: 'boolean' },
  replay: { type: 'boolean' },
  ignore: { type: 'string', multiple: true },
  help: { type: 'boolean', short: 'h' }
};
function parseArgs(argv) {
  let r;
  try {
    r = utilParseArgs({ args: argv, options: OPTIONS, allowPositionals: true, strict: true });
  } catch (e) {
    const opt = /'(-[^' ]+)/.exec(e.message);
    if (!opt) fail(fr`option invalide : ${e.message}`);
    fail(
      fr`${e.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION' ? fr`option inconnue` : fr`option sans sa valeur, ou avec une valeur en trop`} : ${opt[1]} (passerelle --help)`
    );
  }
  const o = Object.assign({ _: r.positionals }, r.values);
  // stale : une acceptation d’AI help périmée (--ai-help) ; orphan : seulement pour passerelle ai-help check
  if (o['fail-on'] !== undefined) {
    const list = String(o['fail-on']).split(',');
    const one = ['todo', 'review', 'stale', 'orphan'].includes(o['fail-on']);
    const pair = list.length > 1 && list.every(v => v === 'stale' || v === 'orphan');
    if (!one && !pair) fail(fr`--fail-on attend todo ou review (ou stale, avec --ai-help), pas « ${o['fail-on']} »`);
  }
  if (o.format !== undefined && !['yaml', 'toml', 'sql', 'md', 'html', 'csv', 'json'].includes(o.format))
    fail(
      fr`--format attend yaml ou toml (pipelines, ingest), sql ou yaml (schéma), md, html, csv ou json (inventaire), pas « ${o.format} »`
    );
  return o;
}
// --format : chaque commande n’accepte que ses propres formats
function formatFor(o, allowed, what) {
  if (o.format !== undefined && !allowed.includes(o.format))
    fail(
      fr`--format attend ${allowed.slice(0, -1).join(', ')}${allowed.length > 1 ? fr` ou ` : ''}${allowed[allowed.length - 1]} pour ${what}, pas « ${o.format} »`
    );
  return o.format;
}
/*
 * pipelines.yml et les fichiers de configuration qu’il désigne. path.config est cherché à côté de pipelines.yml :
 * tel quel s’il est relatif, par ses fins successives s’il est absolu (/etc/logstash/conf.d/web/*.conf → conf.d/web/*.conf,
 * web/*.conf, puis *.conf), ce qui permet de copier l’arborescence de la machine Logstash telle quelle.
 */
function pipelineSet(file, cfg) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    return { fatal: fr`lecture impossible (${e.code || e.message})` };
  }
  const dir = path.dirname(file);
  const available = [];
  const walk = (d, rel, depth) => {
    if (depth > 8 || available.length > 20000) return;
    let names;
    try {
      names = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const n of names.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (n.name.startsWith('.') || n.name === 'node_modules') continue;
      const r = rel ? `${rel}/${n.name}` : n.name;
      if (n.isDirectory()) walk(path.join(d, n.name), r, depth + 1);
      else if (n.isFile()) available.push(r);
    }
  };
  walk(dir, '', 0);
  let list;
  try {
    list = pipelinesFromYML(text, available, f => fs.readFileSync(path.join(dir, f), 'utf8'));
  } catch (e) {
    return { fatal: e.message };
  }
  const r = translatePipelines(list, cfg);
  r.pipelines.forEach((p, k) =>
    Object.assign(p, { from: list[k] && list[k].from, matched: list[k] && list[k].matched })
  );
  return r;
}
function batch(kind, o) {
  if (kind === 'ls') formatFor(o, ['yaml', 'toml'], 'ls2vector');
  else if (o.format !== undefined) fail(fr`--format ne s’applique pas à dsl2sql`);
  if (!o._.length)
    fail(
      fr`aucun fichier à traduire. Exemple : passerelle ${kind === 'dsl' ? fr`dsl2sql requetes/` : 'ls2vector pipelines/'}`
    );
  let cfg;
  try {
    cfg = loadConfig(o.config || process.env.PASSERELLE_CONFIG || null);
  } catch (e) {
    fail(e.message);
  }
  const fmt = kind === 'ls' ? o.format || cfg.vector.format : 'sql';
  const aih = aihCliSession(o);
  // pipelines.yml : l’ensemble est traduit d’un bloc, avec les liaisons pipeline { send_to }
  const sets = kind === 'ls' ? o._.filter(p => /\.ya?ml$/i.test(p)) : [];
  const files = collect(
    o._.filter(p => !sets.includes(p)),
    kind === 'dsl' ? /\.(json|txt|es)$/i : /\.(conf|cfg|logstash)$/i
  );
  if (!files.length && !sets.length) fail(fr`aucun fichier correspondant trouvé`);
  // Un dossier qui porte pipelines.yml : chaque fichier traduit seul perd les liaisons entre pipelines
  if (kind === 'ls')
    for (const p of o._.filter(x => !sets.includes(x))) {
      let dir = false;
      try {
        dir = fs.statSync(p).isDirectory();
      } catch {
        /* signalé par collect */
      }
      const yml = ['pipelines.yml', 'pipelines.yaml'].map(n => path.join(p, n)).find(f => dir && fs.existsSync(f));
      if (yml)
        process.stderr.write(
          fr`ℹ ${p} contient ${path.basename(yml)} : « passerelle ls2vector ${yml} » traduit l’ensemble avec les liaisons entre pipelines.\n`
        );
    }
  if (o.out) outDir(o.out);
  let errors = 0,
    failing = 0;
  const threshold = o['fail-on'] ? VERDICT_RANK[o['fail-on']] : Infinity;
  const MARK = { ready: '✓', review: '~', todo: '!', unrecognized: '✗' };
  for (const set of sets) {
    const r = pipelineSet(set, cfg);
    if (r.fatal) {
      errors++;
      process.stderr.write(fr`✗ ${set} (non reconnu) : ${r.fatal}\n`);
      continue;
    }
    aihCliApply(aih, 'logstash', r, [set]);
    const cov = coverage(r.stats);
    const verdict = r.error ? 'unrecognized' : verdictOf(r);
    if (verdict === 'unrecognized') errors++;
    else if (VERDICT_RANK[verdict] >= threshold) failing++;
    const summary = fr`${VERDICTS[verdict]} : ${r.pipelines.length} pipeline${r.pipelines.length > 1 ? 's' : ''}, ${cov.percent} % traduit, ${r.stats.approx} à vérifier, ${r.stats.ko} à reprendre`;
    if (o.out) {
      const target = path.join(o.out, path.basename(set).replace(/\.[^.]+$/, '') + `.${fmt}`);
      fs.writeFileSync(target, r[fmt]);
      process.stderr.write(`${MARK[verdict]} ${set} → ${target} (${summary})\n`);
    } else {
      process.stdout.write(r[fmt]);
      process.stderr.write(`${MARK[verdict]} ${set} (${summary})\n`);
    }
    for (const p of r.pipelines) {
      const where =
        p.from === 'config.string'
          ? 'config.string'
          : Array.isArray(p.from)
            ? fr`${p.matched}, ${p.from.length} fichier${p.from.length > 1 ? 's' : ''}`
            : '';
      const links = [
        p.addresses.length ? fr`écoute ${p.addresses.join(', ')}` : '',
        p.sendTo.length ? fr`envoie vers ${p.sendTo.join(', ')}` : ''
      ]
        .filter(Boolean)
        .join(fr` ; `);
      process.stderr.write(
        `    ${p.error ? '✗' : MARK[p.verdict]} ${p.id || fr`(sans pipeline.id)`}${where ? ` (${where})` : ''}${p.error ? fr` : ${p.error}` : ''}${links ? ` — ${links}` : ''}\n`
      );
    }
    if (o.verbose) r.notes.forEach(n => process.stderr.write(noteLine(n)));
  }
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8');
    const r = kind === 'dsl' ? translateDSL(text, cfg, { index: o.index || '' }) : translateLogstash(text, cfg);
    if (r.error || r.empty) {
      errors++;
      process.stderr.write(fr`✗ ${f} (non reconnue) : ${r.error || fr`fichier vide`}\n`);
      continue;
    }
    aihCliApply(aih, kind === 'dsl' ? 'dsl' : 'logstash', r, [f]);
    const cov = coverage(r.stats);
    const verdict = verdictOf(r);
    if (VERDICT_RANK[verdict] >= threshold) failing++;
    const params =
      kind === 'dsl' && r.parameters.length
        ? fr`-- Paramètres : ${chComment(r.parameters.map(p => `{${p.name}} ← ${p.source}`).join(', '))}\n`
        : '';
    const content =
      kind === 'dsl'
        ? fr`-- Traduit par Passerelle ${VERSION} depuis ${chComment(path.basename(f))}\n-- Table ClickHouse : ${r.table}\n-- Verdict : ${VERDICTS[verdict]}\n${params}\n${r.sql}\n`
        : r[fmt];
    const summary = fr`${VERDICTS[verdict]} : ${cov.percent} % traduit, ${r.stats.approx} à vérifier, ${r.stats.ko} à reprendre`;
    if (o.out) {
      const target = path.join(o.out, path.basename(f).replace(/\.[^.]+$/, '') + (kind === 'dsl' ? '.sql' : `.${fmt}`));
      fs.writeFileSync(target, content);
      // Listes nommées : la table et ses lignes, à exécuter avant la requête
      const lists = kind === 'dsl' ? r.lists : [];
      if (lists.length)
        fs.writeFileSync(target.replace(/\.sql$/, '.lists.sql'), lists.map(l => l.sql).join('\n\n') + '\n');
      process.stderr.write(
        `${MARK[verdict]} ${f} → ${target} (${summary}${lists.length ? fr`, ${lists.length} liste(s) nommée(s)` : ''})\n`
      );
    } else {
      process.stdout.write(content + (files.length > 1 ? '\n' : ''));
      process.stderr.write(`${MARK[verdict]} ${f} (${summary})\n`);
      if (kind === 'dsl' && r.lists.length)
        process.stderr.write(
          fr`    ${r.lists.length} liste(s) nommée(s) : ajoutez --out pour écrire leur fichier .lists.sql\n`
        );
    }
    if (o.verbose) r.notes.forEach(n => process.stderr.write(noteLine(n)));
  }
  aihCliEnd(aih, o);
  if (errors) process.exit(1);
  if (failing) {
    process.stderr.write(
      fr`${failing} fichier(s) ${o['fail-on'] === 'todo' ? fr`à reprendre` : fr`à vérifier ou à reprendre`}.\n`
    );
    process.exit(2);
  }
}
/* ---------- Pipelines d’ingestion Elasticsearch (passerelle ingest) ---------- */
function ingestConvert(o) {
  if (!o._.length) fail(fr`aucun pipeline à traduire. Exemple : passerelle ingest pipelines/ --out ingest/`);
  formatFor(o, ['yaml', 'toml'], 'ingest');
  const cfg = loadCfgOrFail(o);
  const fmt = o.format || cfg.vector.format;
  const files = collect(o._, /\.(ya?ml|json)(\.link)?$/i);
  if (!files.length) fail(fr`aucun fichier .yml, .yaml ou .json trouvé`);
  const r = translateIngest(ingestInputs(files), cfg);
  const MARK = { ready: '✓', review: '~', todo: '!', unrecognized: '✗' };
  if (r.error) {
    r.notes.forEach(n => process.stderr.write(noteLine(n)));
    fail(fr`aucun pipeline traduit : ${r.error}`);
  }
  const aih = aihCliSession(o);
  aihCliApply(aih, 'ingest', r, files);
  const verdict = verdictOf(r);
  const cov = coverage(r.stats);
  if (o.out) {
    outDir(o.out);
    const target = path.join(o.out, `ingest.${fmt}`);
    fs.writeFileSync(target, r[fmt]);
    // Un fichier .vrl par transform, pour les rejouer avec « vector vrl »
    const vrlDir = path.join(o.out, 'vrl');
    outDir(vrlDir);
    for (const p of r.pipelines)
      p.chain.forEach((id, k) => fs.writeFileSync(path.join(vrlDir, `${id}.vrl`), p.vrls[k]));
    process.stderr.write(
      fr`${MARK[verdict]} ${files.length} fichier(s) → ${target} et ${vrlDir}/ (${VERDICTS[verdict]} : ${r.pipelines.length} pipeline(s), ${cov.percent} % traduit, ${r.stats.approx} à vérifier, ${r.stats.ko} à reprendre)\n`
    );
  } else {
    process.stdout.write(r[fmt]);
    process.stderr.write(
      fr`${MARK[verdict]} ${files.length} fichier(s) (${VERDICTS[verdict]} : ${r.pipelines.length} pipeline(s), ${cov.percent} % traduit, ${r.stats.approx} à vérifier, ${r.stats.ko} à reprendre)\n`
    );
  }
  for (const p of r.pipelines)
    process.stderr.write(
      fr`    ${MARK[p.verdict]} ${p.name} — ${p.processors} processeur(s)${p.chain.length > 1 ? `, ${p.chain.length} transforms` : ''}${p.calls.length ? fr`, appelle ${p.calls.join(', ')}` : ''}\n`
    );
  const shown = r.notes.filter(n => o.verbose || n.level === 'err' || n.level === 'warn');
  shown.forEach(n => process.stderr.write(noteLine(n)));
  aihCliEnd(aih, o);
  if (o['fail-on'] && VERDICT_RANK[verdict] >= VERDICT_RANK[o['fail-on']]) process.exit(2);
}

/* ---------- Journaux vers pipelines VRL (passerelle log2vector) ---------- */
function logConvert(o) {
  if (!o._.length) fail(fr`aucun journal à lire. Exemple : passerelle log2vector journaux/nginx.log --out vector/`);
  formatFor(o, ['yaml', 'toml'], 'log2vector');
  const cfg = loadCfgOrFail(o);
  const fmt = o.format || cfg.vector.format;
  const files = collect(o._, /\.(log|txt|out|json|ndjson)$/i);
  if (!files.length) fail(fr`aucun fichier .log, .txt, .out, .json ou .ndjson trouvé`);
  const MARK = { ready: '✓', review: '~', todo: '!', unrecognized: '✗' };
  const threshold = o['fail-on'] ? VERDICT_RANK[o['fail-on']] : Infinity;
  let failing = 0;
  if (o.out) outDir(o.out);
  const aih = aihCliSession(o);
  for (const f of files) {
    const r = logToVRL(fs.readFileSync(f, 'utf8'), cfg, {
      convention: o.convention || 'otel',
      timezone: o.timezone || 'UTC',
      format: o['log-format'] || 'auto',
      keepOriginal: !o['no-original'],
      name: path.basename(f)
    });
    if (r.error) fail(r.error);
    if (r.empty) {
      process.stderr.write(fr`✗ ${f} : fichier vide\n`);
      failing++;
      continue;
    }
    aihCliApply(aih, 'logs', r, [f]);
    const verdict = verdictOf(r);
    if (VERDICT_RANK[verdict] >= threshold) failing++;
    const summary = fr`${VERDICTS[verdict]} : ${r.format.label}, ${r.fields.length} champ(s), ${r.tests} test(s)${r.stats.approx ? fr`, ${r.stats.approx} à vérifier` : ''}`;
    if (o.out) {
      const b = path.join(o.out, path.basename(f).replace(/\.[^.]+$/, ''));
      fs.writeFileSync(`${b}.${fmt}`, r[fmt]);
      fs.writeFileSync(`${b}.vrl`, r.vrl);
      process.stderr.write(fr`${MARK[verdict]} ${f} → ${b}.${fmt} et ${b}.vrl (${summary})\n`);
    } else {
      process.stdout.write(r[fmt] + (files.length > 1 ? '\n' : ''));
      process.stderr.write(`${MARK[verdict]} ${f} (${summary})\n`);
    }
    const shown = r.notes.filter(n => o.verbose || n.level === 'err' || n.level === 'warn');
    shown.forEach(n => process.stderr.write(noteLine(n)));
  }
  aihCliEnd(aih, o);
  if (failing) process.exit(2);
}

/* ---------- Schéma (passerelle schema ddl | pull) ---------- */
function schemaDDL(o) {
  if (!o._.length) fail(fr`aucun fichier à lire. Exemple : passerelle schema ddl modeles/ --out build/schema`);
  formatFor(o, ['sql', 'yaml'], fr`schema ddl`);
  const cfg = loadCfgOrFail(o);
  const files = collect(o._, /\.(json|txt|es)$/i);
  if (!files.length) fail(fr`aucun fichier correspondant trouvé`);
  // Les documents d’une même migration se complètent (modèle, composants, politique ILM) : ils sont lus ensemble
  const texts = files.map(f => fs.readFileSync(f, 'utf8').trim());
  const opts = { preset: o.preset, compact: !!o.compact, json: !!o.json, table: o.table && o.table[0] };
  let r = schemaFromDocuments(texts, cfg, opts);
  if (r.error || r.empty) fail(r.error || fr`aucun mapping lisible`);
  if (o.queries) {
    // Un préréglage OpenTelemetry garde la clé de son exportateur
    if (o.preset)
      fail(fr`--queries ne s’applique pas à --preset : la table garde la clé de l’exportateur OpenTelemetry`);
    const found = collect(o.queries, /\.(json|txt|es|ndjson)$/i);
    if (!found.length) fail(fr`--queries : aucun fichier .json, .txt, .es ou .ndjson trouvé`);
    const known = batchConfig(cfg, r.profiles);
    const usages = usagesOf(found, known ? known.cfg : cfg, o.index);
    const advice = sortKeyAdvice(usages, known ? known.cfg : cfg);
    for (const t of r.tables)
      if (!t.error && !advice.some(a => a.table === t.table))
        process.stderr.write(
          fr`attention : ${t.table} : moins de deux requêtes la lisent, sa clé de tri n’en tient pas compte\n`
        );
    r = schemaFromDocuments(texts, cfg, {
      ...opts,
      sortKeys: Object.fromEntries(advice.map(a => [a.table, a]))
    });
  }
  const aih = aihCliSession(o);
  aihCliApply(aih, 'schema', r, files);
  const verdict = verdictOf(r);
  if (o.out) {
    outDir(o.out);
    fs.writeFileSync(
      path.join(o.out, 'schema.sql'),
      fr`-- Généré par Passerelle ${VERSION} — verdict : ${VERDICTS[verdict]}\n\n${r.sql}`
    );
    fs.writeFileSync(path.join(o.out, 'passerelle.tables.yaml'), r.yaml);
    process.stderr.write(
      fr`${r.tables.length} table(s) → ${path.join(o.out, 'schema.sql')} et ${path.join(o.out, 'passerelle.tables.yaml')} (${VERDICTS[verdict]})\n`
    );
  } else process.stdout.write(o.format === 'yaml' ? r.yaml : `${r.sql}`);
  for (const t of r.tables)
    process.stderr.write(`${t.error ? '✗' : '✓'} ${t.table}${t.error ? fr` : ${t.error}` : ''}\n`);
  if (o.verbose || verdict !== 'ready')
    r.notes
      .filter(n => o.verbose || n.level === 'warn' || n.level === 'err')
      .forEach(n => process.stderr.write(noteLine(n)));
  aihCliEnd(aih, o);
  if (o['fail-on'] && VERDICT_RANK[verdict] >= VERDICT_RANK[o['fail-on']]) process.exit(2);
}
/*
 * passerelle schema analyzers : pour chaque champ text dont l'analyseur est déclaré dans les réglages de l'index,
 * le plan ClickHouse (colonne de mots, index, requêtes) et, avec --text, ce qu'Elasticsearch indexerait pour ce texte.
 */
function schemaAnalyzers(o) {
  if (!o._.length)
    fail(
      fr`aucun fichier à lire. Exemple : passerelle schema analyzers modeles/catalogue.txt --text "Les téléviseurs d'été"`
    );
  formatFor(o, ['md', 'json', 'sql'], fr`schema analyzers`);
  const cfg = loadCfgOrFail(o);
  const files = collect(o._, /\.(json|txt|es)$/i);
  if (!files.length) fail(fr`aucun fichier correspondant trouvé`);
  const r = schemaFromDocuments(
    files.map(f => fs.readFileSync(f, 'utf8').trim()),
    cfg,
    {}
  );
  if (r.error || r.empty) fail(r.error || fr`aucun mapping lisible`);
  const rep = anReport(r.tables, o.text, o.field);
  const aih = aihCliSession(o);
  aihCliApply(aih, 'analyzers', rep, files);
  const fmt = o.format || 'md';
  const body =
    fmt === 'json'
      ? JSON.stringify(rep.plans, null, 2) + '\n'
      : fmt === 'sql'
        ? rep.plans
            .filter(p => p.plan.ddl)
            .map(
              p =>
                `-- ${chComment(fr`${p.plan.table} · ${p.plan.field} · analyseur ${p.plan.name}`)} (${VERDICTS[rep.verdict === p.plan.verdict ? p.plan.verdict : p.plan.verdict]})\n${p.plan.ddl.join('\n')}\n`
            )
            .join('\n')
        : rep.markdown;
  if (o.out) {
    outDir(o.out);
    const file = path.join(
      o.out,
      fmt === 'sql' ? 'analyseurs.sql' : fmt === 'json' ? 'analyseurs.json' : 'analyseurs.md'
    );
    fs.writeFileSync(file, body);
    process.stderr.write(fr`${rep.plans.length} analyseur(s) → ${file}\n`);
  } else process.stdout.write(body);
  for (const p of rep.plans)
    process.stderr.write(
      fr`${p.plan.verdict === 'todo' ? '✗' : p.plan.verdict === 'review' ? '≈' : '✓'} ${p.plan.table} · ${p.plan.field} (${p.plan.name}) : ${VERDICTS[p.plan.verdict]}\n`
    );
  aihCliEnd(aih, o);
  if (o['fail-on'] && VERDICT_RANK[rep.verdict] >= VERDICT_RANK[o['fail-on']]) process.exit(2);
}
// Corps d'une route schema : un seul document, ou { "files": { nom: contenu } } ; null si « files » est mal formé
async function schemaPull(o) {
  const cfg = loadCfgOrFail(o);
  if (!expand(cfg.clickhouse.endpoint)) fail(fr`clickhouse.endpoint n’est pas configuré`);
  const ch = cfg.clickhouse;
  const tables =
    o.table && o.table.length
      ? o.table
      : [...new Set([...Object.values(ch.index_mapping || {}), ch.default_table].filter(Boolean))];
  const Q = schemaPullQueries(tables);
  const rows = async q => {
    let r;
    try {
      r = await clickhouseQuery(cfg, q, []);
    } catch (e) {
      fail(e.message);
    }
    if (!r.ok) fail(fr`ClickHouse répond ${r.status} : ${r.text.slice(0, 300)}`);
    return r.text
      .split('\n')
      .filter(Boolean)
      .map(l => JSON.parse(l));
  };
  const out = profilesFromSystem(await rows(Q.columns), await rows(Q.tables), await rows(Q.indices), tables, cfg);
  process.stdout.write(out.yaml);
  out.notes.forEach(n => process.stderr.write(fr`attention : ${n}\n`));
  process.stderr.write(fr`${Object.keys(out.profiles).length} table(s) décrite(s) sur ${tables.length}.\n`);
  if (Object.keys(out.profiles).length < tables.length) process.exit(1);
}

/* ---------- Inventaire Kibana (passerelle kibana) ---------- */
function kibanaReport(o) {
  if (o.timezone !== undefined && !validTimeZone(o.timezone))
    fail(fr`--timezone attend un fuseau IANA (Europe/Paris) ou un décalage en heures (+02:00), pas « ${o.timezone} »`);
  if (!o._.length) fail(fr`aucun export à lire. Exemple : passerelle kibana export.ndjson --out inventaire/`);
  const fmt = formatFor(o, ['md', 'html', 'csv', 'json'], 'kibana') || 'md';
  const cfg = loadCfgOrFail(o);
  const files = collect(o._, /\.(ndjson|json)$/i);
  if (!files.length) fail(fr`aucun fichier .ndjson trouvé`);
  // Le rapport sans données ne garde des textes que les mots de Passerelle : il faut les suivre dès la traduction
  traceTexts(!!o.out);
  const inv = kibanaInventory(
    files.map(f => fs.readFileSync(f, 'utf8')),
    cfg,
    { names: files.map(f => path.basename(f)), timeZone: o.timezone || null }
  );
  if (!inv.summary.objects && !Object.keys(inv.source.ignored).length)
    fail(fr`aucun objet sauvegardé lisible${inv.source.errors.length ? ` (${inv.source.errors[0]})` : ''}`);
  const share = o.out ? `${JSON.stringify(shareInventory(inv, cfg, VERSION), null, 1)}\n` : '';
  const aih = aihCliSession(o);
  aihCliApply(aih, 'kibana', inv, files);
  const title = fr`Inventaire Kibana — ${files.map(f => path.basename(f)).join(', ')}`;
  const render = f =>
    f === 'md'
      ? inventoryMarkdown(inv)
      : f === 'html'
        ? inventoryHTML(inv, title)
        : f === 'csv'
          ? inventoryCSV(inv)
          : JSON.stringify(inv, null, 2) + '\n';
  if (o.out) {
    outDir(path.join(o.out, 'sql'));
    for (const f of ['md', 'html', 'csv', 'json']) fs.writeFileSync(path.join(o.out, `inventaire.${f}`), render(f));
    const sqlFiles = inventorySQLFiles(inv);
    for (const f of sqlFiles) fs.writeFileSync(path.join(o.out, 'sql', f.name), f.content);
    process.stderr.write(
      fr`inventaire → ${path.join(o.out, 'inventaire.{md,html,csv,json}')}, ${sqlFiles.length} fichier(s) SQL dans ${path.join(o.out, 'sql')}\n`
    );
    const file = path.join(o.out, 'a-partager.json');
    fs.writeFileSync(file, share);
    process.stderr.write(fr`rapport sans données, à partager → ${file}\n`);
  } else process.stdout.write(render(fmt));
  const s = inv.summary;
  const v = s.byVerdict;
  process.stderr.write(
    fr`${s.objects} objet(s) : ${v.ready} prêt(s), ${v.review} à vérifier, ${v.todo} à reprendre${v.unrecognized ? fr`, ${v.unrecognized} non reconnu(s)` : ''}.\n`
  );
  inv.source.errors.forEach(e => process.stderr.write(fr`attention : ${e}\n`));
  aihCliEnd(aih, o);
  if (o['fail-on'] && inv.entries.some(x => VERDICT_RANK[x.verdict] >= VERDICT_RANK[o['fail-on']])) process.exit(2);
}

/* ---------- Tableaux de bord Grafana (passerelle grafana) ---------- */
function grafanaConvert(o) {
  if (!o._.length)
    fail(
      fr`aucun tableau de bord à convertir. Exemple : passerelle grafana tableau.json --index logs-* --out grafana/`
    );
  if (o.format !== undefined)
    fail(fr`--format ne s’applique pas à grafana (le résultat est un tableau de bord JSON et son rapport)`);
  const cfg = loadCfgOrFail(o);
  const files = collect(o._, /\.json$/i);
  if (!files.length) fail(fr`aucun fichier .json trouvé`);
  if (files.length > 1 && !o.out) fail(fr`plusieurs tableaux de bord : précisez --out DOSSIER`);
  if (o.out) outDir(o.out);
  let errors = 0,
    failing = 0;
  const MARK = { ready: '✓', review: '~', todo: '!', unrecognized: '✗' };
  const aih = aihCliSession(o);
  for (const f of files) {
    const r = grafanaDashboard(fs.readFileSync(f, 'utf8'), cfg, { index: o.index || '' });
    if (r.error) {
      errors++;
      process.stderr.write(fr`✗ ${f} (non reconnu) : ${r.error}\n`);
      continue;
    }
    if (r.empty) {
      errors++;
      process.stderr.write(fr`✗ ${f} : aucune requête Elasticsearch dans ce tableau de bord\n`);
      continue;
    }
    aihCliApply(aih, 'grafana', r, [f]);
    const v = r.summary.byVerdict;
    const summary = fr`${VERDICTS[r.verdict]} : ${r.summary.panels} panneau(x), ${v.ready} prêt(s), ${v.review} à vérifier, ${v.todo} à reprendre`;
    if (o.out) {
      const base = path.join(o.out, path.basename(f).replace(/\.json$/i, ''));
      fs.writeFileSync(`${base}.clickhouse.json`, JSON.stringify(r.dashboard, null, 2) + '\n');
      fs.writeFileSync(`${base}.rapport.md`, grafanaReportMarkdown(r, path.basename(f)));
      process.stderr.write(fr`${MARK[r.verdict]} ${f} → ${base}.clickhouse.json, ${base}.rapport.md (${summary})\n`);
    } else {
      process.stdout.write(JSON.stringify(r.dashboard, null, 2) + '\n');
      process.stderr.write(`${MARK[r.verdict]} ${f} (${summary})\n`);
    }
    for (const n of r.report.notes) process.stderr.write(`    ${n}\n`);
    if (o.verbose)
      for (const p of r.report.panels)
        process.stderr.write(
          `    ${MARK[p.verdict]} ${p.title} — ${[...new Set(p.targets.flatMap(t => t.issues.map(i => i.label).concat(t.notes.map(n => n.title))))].join(fr` ; `) || VERDICTS[p.verdict]}\n`
        );
    if (o['fail-on'] && VERDICT_RANK[r.verdict] >= VERDICT_RANK[o['fail-on']]) failing++;
  }
  aihCliEnd(aih, o);
  if (errors) process.exit(1);
  if (failing) process.exit(2);
}

/* ---------- Watches Elasticsearch (passerelle watcher) ---------- */
// Rapport d’un ensemble de watches : sur la sortie standard, ou dans --out (rapport, un .sql par watch, export lu)
function watcherOutput(rep, o, exportText) {
  const fmt = formatFor(o, ['md', 'html', 'csv', 'json'], 'watcher') || 'md';
  const title = fr`Watches Elasticsearch`;
  const render = f =>
    f === 'md'
      ? watcherReportMarkdown(rep)
      : f === 'html'
        ? watcherReportHTML(rep, title)
        : f === 'csv'
          ? watcherReportCSV(rep)
          : JSON.stringify(rep, null, 2) + '\n';
  if (o.out) {
    outDir(path.join(o.out, 'sql'));
    for (const f of ['md', 'html', 'csv', 'json']) fs.writeFileSync(path.join(o.out, `rapport.${f}`), render(f));
    const sqlFiles = watcherSQLFiles(rep);
    for (const f of sqlFiles) fs.writeFileSync(path.join(o.out, 'sql', f.name), f.content);
    // L’export lu sur le cluster, secrets masqués : il se relit hors ligne (passerelle watcher export-watches.json)
    if (exportText) fs.writeFileSync(path.join(o.out, 'export-watches.json'), exportText, { mode: 0o600 });
    process.stderr.write(
      fr`rapport → ${path.join(o.out, 'rapport.{md,html,csv,json}')}, ${sqlFiles.length} fichier(s) SQL dans ${path.join(o.out, 'sql')}${exportText ? fr`, export des watches dans ${path.join(o.out, 'export-watches.json')}` : ''}\n`
    );
  } else process.stdout.write(render(fmt));
  const s = rep.summary;
  const v = s.byVerdict;
  process.stderr.write(
    fr`${s.watches} watch(es) : ${v.ready} prête(s), ${v.review} à vérifier, ${v.todo} à reprendre${v.unrecognized ? fr`, ${v.unrecognized} non reconnue(s)` : ''}${s.skipped ? fr` ; ${s.skipped} de Stack Monitoring, sans objet` : ''}.\n`
  );
  rep.source.errors.forEach(e => process.stderr.write(fr`attention : ${e}\n`));
  if (o['fail-on'] && rep.entries.some(x => !x.skipped && VERDICT_RANK[x.verdict] >= VERDICT_RANK[o['fail-on']]))
    process.exit(2);
}
function watcherFiles(o) {
  if (!o._.length)
    fail(
      fr`aucune watch à lire. Exemple : passerelle watcher watches.json --out watches/ (ou passerelle watcher pull pour lire le cluster)`
    );
  if (o.es !== undefined) fail(fr`--es s’emploie avec passerelle watcher pull`);
  const cfg = loadCfgOrFail(o);
  const files = collect(o._, /\.(json|txt|es|ndjson)$/i);
  if (!files.length) fail(fr`aucun fichier .json, .txt, .es ou .ndjson trouvé`);
  const rep = watcherTranslate(
    files.map(f => fs.readFileSync(f, 'utf8')),
    cfg,
    { names: files.map(f => path.basename(f)), origin: files.map(f => path.basename(f)).join(', ') }
  );
  if (!rep.entries.length)
    fail(fr`aucune watch lisible${rep.source.errors.length ? ` (${rep.source.errors[0]})` : ''}`);
  const aih = aihCliSession(o);
  aihCliApply(aih, 'watcher', rep, files);
  aihCliEnd(aih, o);
  watcherOutput(rep, o, null);
}
/*
 * Lecture des watches d’un cluster : GET / puis POST _watcher/_query/watches page par page (Elasticsearch 7.11 et
 * suivants, privilège monitor_watcher), en lecture seule. Avant 7.11, l’index .watches est lu par _search.
 */
async function watcherPull(o) {
  if (o._.length)
    fail(
      fr`passerelle watcher pull lit le cluster, pas des fichiers (${o._.join(', ')}) : retirez-les, ou employez passerelle watcher <fichiers>`
    );
  const cfg = loadCfgOrFail(o);
  let es;
  try {
    es = esClient(cfg, o.es);
  } catch (e) {
    fail(e.message);
  }
  const info = await es.info();
  if (info.status !== 200) fail(fr`Elasticsearch ne répond pas sur ${es.endpoint} : ${eqEsError(info)}`);
  const version = (info.body.version && info.body.version.number) || '?';
  const PAGE = 100;
  const MAX = 10000;
  const watches = [];
  let total = null;
  for (let from = 0; from < MAX; from += PAGE) {
    const r = await es.queryWatches({ from, size: PAGE });
    if (r.status !== 200) {
      // Avant 7.11 : pas d’API _query/watches, l’index .watches se lit directement
      if (from === 0 && (r.status === 400 || r.status === 404 || r.status === 405)) {
        const old = await es.search('.watches', { size: MAX, query: { match_all: {} } });
        if (old.status !== 200)
          fail(fr`lecture des watches impossible : ${eqEsError(r)} ; index .watches : ${eqEsError(old)}`);
        for (const h of (old.body.hits && old.body.hits.hits) || []) {
          const x = watchFromSource(h._source || {});
          watches.push({ _id: h._id, watch: x.watch, status: x.status });
        }
        total = watches.length;
        break;
      }
      fail(
        fr`lecture des watches impossible (page ${from / PAGE + 1}) : ${eqEsError(r)}${r.status === 403 ? fr` — le compte doit avoir le privilège de cluster monitor_watcher` : ''}`
      );
    }
    total = r.body.count;
    const page = r.body.watches || [];
    watches.push(...page);
    if (page.length < PAGE || watches.length >= total) break;
  }
  if (total !== null && total > watches.length)
    process.stderr.write(
      fr`attention : ${total} watches sur le cluster, ${watches.length} lues (au-delà de ${MAX}, la pagination de _query/watches s’arrête)\n`
    );
  const exported = {
    count: watches.length,
    watches: watches.map(w => ({ _id: w._id, watch: watcherScrub(w.watch), status: w.status || null }))
  };
  const where = es.endpoint.replace(/\/\/[^/@]*@/, '//');
  const origin = fr`cluster ${info.body.cluster_name || '?'} (${where}, Elasticsearch ${version}), lu le ${new Date().toISOString().replace(/\.\d+Z$/, 'Z')}`;
  process.stderr.write(fr`${watches.length} watch(es) lue(s) sur ${where} (Elasticsearch ${version})\n`);
  if (!watches.length) {
    process.stderr.write(fr`aucune watch sur ce cluster
`);
    return;
  }
  const rep = watcherTranslate(JSON.stringify(exported), cfg, { names: ['cluster'], origin });
  watcherOutput(rep, o, JSON.stringify(exported, null, 2) + '\n');
}
function watcherCommand(o) {
  if (o._[0] === 'pull') {
    o._.shift();
    return watcherPull(o).catch(e => fail(e.message));
  }
  return watcherFiles(o);
}

function main(args) {
  const [cmd, ...rest] = commandLang(args);
  // Travailleur du pool de calcul d’AI help (worker_threads, ou processus fils du binaire autonome)
  if (cmd === '__aih-worker') return aihWorkerMain(isMainThread ? null : parentPort);
  // Processus de calcul des gros corps (src/node/calcul.js)
  if (cmd === '__calcul' && process.send) return calculMain();
  const o = parseArgs(rest);
  if (!cmd || cmd === 'help' || cmd === '-h' || cmd === '--help' || o.help) {
    process.stdout.write(help() + '\n');
    return;
  }
  switch (cmd) {
    case 'version':
    case '--version':
    case '-v':
      process.stdout.write(`passerelle ${VERSION} (node ${process.version})\n`);
      return;
    case 'serve':
      try {
        serve(o);
      } catch (e) {
        fail(e.message);
      }
      return;
    case 'dsl2sql':
      return batch('dsl', o);
    case 'schema': {
      const sub = o._.shift();
      if (o.preset !== undefined && !['otel', 'otel-json'].includes(o.preset))
        fail(fr`--preset attend otel ou otel-json, pas « ${o.preset} »`);
      if (sub === 'ddl') return schemaDDL(o);
      if (sub === 'pull') return schemaPull(o).catch(e => fail(e.message));
      if (sub === 'analyzers') return schemaAnalyzers(o);
      return fail(fr`sous-commande inconnue : schema ${sub || ''}`.trim() + fr` (ddl, pull ou analyzers)`);
    }
    case 'ls2vector':
      return batch('ls', o);
    case 'ingest':
      return ingestConvert(o);
    case 'log2vector':
      if (o.convention !== undefined && !['otel', 'ecs'].includes(o.convention))
        fail(fr`--convention attend otel ou ecs, pas « ${o.convention} »`);
      return logConvert(o);
    case 'kibana':
      return kibanaReport(o);
    case 'grafana':
      return grafanaConvert(o);
    case 'watcher':
      return watcherCommand(o);
    case 'verify':
      return verifyCommand(o);
    case 'assist':
      return assistCommand(o);
    case 'ai-help':
      return aiHelpCommand(o);
    // Serveur MCP sur l’entrée et la sortie standard : les trous et l’épreuve des propositions, sans modèle
    case 'mcp':
      return mcpServe(loadCfgOrFail(o));
    case 'check-config': {
      const file = o.config || process.env.PASSERELLE_CONFIG || null;
      let cfg;
      try {
        cfg = loadConfig(file);
      } catch (e) {
        fail(e.message);
      }
      const w = configWarnings(cfg);
      if (!o.quiet) {
        const pub = publicConfig(cfg);
        process.stdout.write(configToYAML(pub));
        // Sections de passerelle verify : montrées quand elles sont renseignées ou modifiées
        const extra = {};
        if (pub.elasticsearch.endpoint) extra.elasticsearch = pub.elasticsearch;
        if (JSON.stringify(pub.verify) !== JSON.stringify(DEFAULT_CONFIG.verify)) extra.verify = pub.verify;
        if (JSON.stringify(cfg.assist) !== JSON.stringify(DEFAULT_CONFIG.assist)) extra.assist = cfg.assist;
        if (JSON.stringify(cfg.ai_help) !== JSON.stringify(DEFAULT_CONFIG.ai_help))
          extra.ai_help = aiHelpShown(cfg.ai_help);
        if (JSON.stringify(cfg.server) !== JSON.stringify(DEFAULT_CONFIG.server)) extra.server = opsShown(cfg.server);
        if (Object.keys(extra).length) process.stdout.write(toYAML(extra) + '\n');
      }
      // Les variables des jetons, comme le fera « serve » : une variable absente est signalée ici, pas à la première requête
      try {
        opsRuntime(cfg);
      } catch (e) {
        w.push(e.message);
      }
      // AI help : un refus est une erreur quand la section est activée ; --strict fait aussi échouer ses avertissements
      const aih = aihCheck(cfg, { strict: !!o.strict });
      const errs = aih.errors.filter(e => aih.enabled || (o.strict && /en clair/.test(french(e))));
      const fatalWarn = o.strict ? aih.warnings : [];
      w.forEach(x =>
        process.stderr.write(fr`${fatalWarn.includes(x) || errs.includes(x) ? fr`erreur` : fr`attention`} : ${x}\n`)
      );
      errs.filter(x => !w.includes(x)).forEach(x => process.stderr.write(fr`erreur : ${x}\n`));
      if (errs.length || fatalWarn.length) {
        process.stderr.write(fr`${file || fr`(valeurs par défaut)`} : configuration refusée (section ai_help).\n`);
        process.exit(1);
      }
      process.stderr.write(
        fr`${file || fr`(valeurs par défaut)`} : configuration lisible${w.length ? fr`, ${w.length} avertissement(s)` : ''}.\n`
      );
      return;
    }
    default:
      fail(fr`commande inconnue : ${cmd}\n\n${help()}`);
  }
}
main(process.argv.slice(2));
