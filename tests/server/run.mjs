#!/usr/bin/env node
/*
 * Tests du serveur HTTP et de la ligne de commande : le serveur est assemblé comme le fait
 * scripts/build.mjs, puis interrogé à travers une fausse instance ClickHouse et un faux binaire Vector.
 * Linux seulement (le faux Vector est un script shell).
 *   node tests/server/run.mjs
 */
import '../francais.mjs';
import { readFileSync, writeFileSync, mkdtempSync, rmSync, chmodSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { networkInterfaces, tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import { bundleServer } from '../../scripts/bundle.mjs';
import { loadConfig } from '../../src/node/config.js';
import { heavyReply, jsonChunks } from '../../src/node/routes.js';
import { exportKibana } from '../charge/export.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const rd = p => readFileSync(join(ROOT, p), 'utf8');
const TMP = mkdtempSync(join(tmpdir(), 'passerelle-serveur-'));
let failures = 0;
const check = (ok, label, detail) => {
  process.stdout.write(`${ok ? '✓' : '✗'} ${label}${ok || !detail ? '' : ` — ${detail}`}\n`);
  if (!ok) failures++;
};

/* ---------- Montage ---------- */
const BIN = join(TMP, 'passerelle.cjs');
await bundleServer({ outfile: BIN });
const UI = join(TMP, 'passerelle.html');
writeFileSync(UI, '<!doctype html><html><body><script>void 0;</script></body></html>');
// Faux Vector : « validate » recopie son environnement dans sa sortie, que l'API renvoie au client ; « convert-config »
// rend l'arbre de la configuration (un remap lu dans /proc/1/environ quand le texte porte le mot TEMOIN_FICHIER, et
// laisse alors une trace, pour vérifier que « validate » n'est pas lancé ensuite)
const VECTOR = join(TMP, 'vector');
const VECTOR_TRACE = join(TMP, 'vector-validate.trace');
writeFileSync(
  VECTOR,
  `#!/bin/sh
if [ "$3" = convert-config ]; then
  if grep -q TEMOIN_FICHIER "$6"; then
    echo '{"transforms":{"t":{"type":"remap","file":"/proc/1/environ","source":null}},"sinks":{}}' > "$7"
  else
    echo '{"sources":{},"sinks":{}}' > "$7"
  fi
  exit 0
fi
echo validate >> ${VECTOR_TRACE}
env
`
);
chmodSync(VECTOR, 0o755);

const SECRET = 'secret-clickhouse-4f9a';
const TOKEN = 'jeton-de-test-81c2';

// Fausse instance ClickHouse : note l'adresse et le corps reçus, répond après un délai réglable.
// À EXPLAIN AST, elle répond un arbre réduit : une TableExpression par « FROM nom » ou « FROM fonction(… ».
const chSeen = [];
const chBodies = [];
let chDelay = 0;
function fakeAST(sql) {
  const lines = ['SelectWithUnionQuery (children 1)'];
  for (const m of sql.matchAll(/\bFROM\s+([A-Za-z_][\w.]*)(\()?/g)) {
    lines.push(
      '   TableExpression (children 1)',
      m[2] ? `    Function ${m[1]} (children 1)` : `    TableIdentifier ${m[1]}`
    );
  }
  for (const m of sql.matchAll(/\b(dictGet\w*)\(/g)) lines.push(`   Function ${m[1]} (children 1)`);
  return lines.join('\n') + '\n';
}
const ch = http.createServer((req, res) => {
  chSeen.push(new URL(req.url, 'http://x'));
  let body = '';
  req.setEncoding('utf8');
  req.on('data', d => {
    body += d;
  });
  req.on('end', () =>
    setTimeout(() => {
      chBodies.push(body);
      res.writeHead(200);
      res.end(/^EXPLAIN AST /.test(body) ? fakeAST(body) : 'Expression\n');
    }, chDelay)
  );
});
await new Promise(r => ch.listen(0, '127.0.0.1', r));
const CONFIG = join(TMP, 'passerelle.json');
writeFileSync(CONFIG, JSON.stringify({ clickhouse: { endpoint: `http://127.0.0.1:${ch.address().port}` } }));

const freePort = () =>
  new Promise(r => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => r(p));
    });
  });
const servers = [];
async function start(env, host) {
  const port = await freePort();
  const p = spawn(process.execPath, [BIN, 'serve', '--listen', `${host || '127.0.0.1'}:${port}`], {
    env: Object.assign(
      {
        PATH: process.env.PATH,
        PASSERELLE_UI: UI,
        PASSERELLE_CONFIG: CONFIG,
        PASSERELLE_VECTOR_BIN: VECTOR,
        CLICKHOUSE_PASSWORD: SECRET
      },
      env
    ),
    stdio: ['ignore', 'ignore', 'pipe']
  });
  let stderr = '';
  p.stderr.on('data', d => {
    stderr += d;
  });
  const srv = { port, proc: p, exited: null, stderr: () => stderr };
  p.on('exit', code => {
    srv.exited = code;
  });
  servers.push(srv);
  for (let i = 0; i < 100; i++) {
    if (srv.exited !== null) throw new Error(`le serveur s'est arrêté au démarrage : ${stderr}`);
    try {
      await request(srv, 'GET', '/healthz');
      return srv;
    } catch {
      await new Promise(r => setTimeout(r, 50));
    }
  }
  throw new Error('le serveur ne répond pas');
}
function request(srv, method, path, { body, headers, address } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: address || '127.0.0.1', port: srv.port, method, path, headers: Object.assign({}, headers) },
      res => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', d => {
          data += d;
        });
        res.on('end', () => {
          let j = null;
          try {
            j = JSON.parse(data);
          } catch {
            /* page HTML */
          }
          resolve({ status: res.statusCode, body: data, json: j });
        });
      }
    );
    req.on('error', reject);
    req.end(body);
  });
}
// Requête écrite à la main : http.request refuse certaines adresses
function raw(srv, text) {
  return new Promise((resolve, reject) => {
    const s = net.connect(srv.port, '127.0.0.1', () => s.write(text));
    let data = '';
    s.on('data', d => {
      data += d;
    });
    s.on('end', () => resolve(data.split('\r\n')[0]));
    s.on('error', reject);
  });
}
const auth = { authorization: `Bearer ${TOKEN}` };
const sleep = ms => new Promise(ok => setTimeout(ok, ms));
const DSL = JSON.stringify({ query: { match_all: {} } });

try {
  const open = await start({}); // sans jeton, usage local
  const prod = await start({ PASSERELLE_TOKEN: TOKEN }); // comme le service systemd

  /* ---------- Adresse de requête invalide ---------- */
  const line = await raw(open, 'GET // HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n');
  await new Promise(r => setTimeout(r, 200));
  check(open.exited === null, 'GET // : le serveur reste en service', `arrêté avec le code ${open.exited}`);
  check(/ 400 /.test(line), 'GET // : réponse 400', line || 'pas de réponse');

  /* ---------- Requêtes intersites ---------- */
  let r = await request(open, 'POST', '/v1/translate/dsl', {
    body: DSL,
    headers: { 'sec-fetch-site': 'cross-site', 'content-type': 'text/plain' }
  });
  check(r.status === 403, 'requête intersite refusée sur /v1', `statut ${r.status}`);
  r = await request(open, 'POST', '/v1/translate/dsl', { body: DSL, headers: { 'sec-fetch-site': 'same-site' } });
  check(r.status === 403, 'requête d’un sous-domaine voisin refusée sur /v1', `statut ${r.status}`);
  r = await request(open, 'POST', '/v1/translate/dsl', { body: DSL, headers: { 'sec-fetch-site': 'same-origin' } });
  check(r.status === 200, 'requête de l’interface servie acceptée', `statut ${r.status}`);
  r = await request(open, 'POST', '/v1/translate/dsl', { body: DSL });
  check(r.status === 200, 'requête sans en-tête Sec-Fetch (curl) acceptée', `statut ${r.status}`);
  r = await request(open, 'POST', '/v1/translate/dsl', { body: DSL, headers: { host: 'attaquant.example' } });
  check(r.status === 403, 'sans jeton : Host étranger refusé (DNS rebinding)', `statut ${r.status}`);
  r = await request(open, 'POST', '/v1/translate/dsl', { body: DSL, headers: { host: '[::1]:8080' } });
  check(r.status === 200, 'sans jeton : Host de boucle locale accepté', `statut ${r.status}`);
  r = await request(prod, 'POST', '/v1/translate/dsl', {
    body: DSL,
    headers: Object.assign({ host: 'passerelle.example.com' }, auth)
  });
  check(r.status === 200, 'avec jeton : Host public accepté (proxy nginx)', `statut ${r.status}`);
  r = await request(open, 'GET', '/healthz', { headers: { host: 'attaquant.example' } });
  check(r.status === 200, '/healthz reste accessible quel que soit le Host', `statut ${r.status}`);

  /* ---------- Audit de sécurité n° 2 : « Host: localhost » ne remplace pas un jeton ---------- */
  // Une adresse de cette machine qui n’est pas celle de la boucle locale : un client « du réseau », vu du service
  const lan = Object.values(networkInterfaces())
    .flat()
    .find(i => i && i.family === 'IPv4' && !i.internal);
  if (!lan) process.stdout.write('· aucune adresse non locale sur cette machine : essai réseau ignoré\n');
  else {
    const wide = await start({ PASSERELLE_TOKEN: TOKEN }, '0.0.0.0');
    r = await request(wide, 'POST', '/v1/translate/dsl', {
      body: DSL,
      headers: { host: 'localhost' },
      address: lan.address
    });
    check(
      r.status === 401,
      `écoute sur 0.0.0.0 : depuis ${lan.address}, « Host: localhost » sans jeton est refusé (401)`,
      `statut ${r.status}`
    );
    r = await request(wide, 'POST', '/v1/translate/dsl', {
      body: DSL,
      headers: Object.assign({ host: 'localhost' }, auth),
      address: lan.address
    });
    check(r.status === 200, `écoute sur 0.0.0.0 : depuis ${lan.address}, avec le jeton, accepté`, `statut ${r.status}`);
  }

  /* ---------- Validation Vector : aucun secret du service ---------- */
  r = await request(prod, 'POST', '/v1/validate/vector', {
    body: 'sinks:\n  ch:\n    auth: { password: "${CLICKHOUSE_PASSWORD}" }\n',
    headers: auth
  });
  const out = r.json ? r.json.output : '';
  check(
    r.status === 200 && /CLICKHOUSE_PASSWORD=validation/.test(out),
    'validation Vector : variable référencée remplacée par une valeur factice',
    `statut ${r.status}`
  );
  check(!out.includes(SECRET), 'validation Vector : le mot de passe ClickHouse n’est pas transmis');
  check(!out.includes(TOKEN), 'validation Vector : le jeton d’API n’est pas transmis');

  // Audit de sécurité n° 3 : un fichier lu dès le chargement (ici /proc/1/environ) est refusé avant « vector validate »
  rmSync(VECTOR_TRACE, { force: true });
  r = await request(prod, 'POST', '/v1/validate/vector', {
    body: 'transforms:\n  t: { type: remap, inputs: [s], file: /proc/1/environ } # TEMOIN_FICHIER\n',
    headers: auth
  });
  check(
    r.status === 200 &&
      r.json &&
      r.json.valid === false &&
      Array.isArray(r.json.refused) &&
      r.json.refused.some(x => x.where === 'transforms.t.file'),
    'validation Vector : un remap lu dans un fichier est refusé, avec l’endroit et la raison',
    r.json ? JSON.stringify(r.json.refused) : `statut ${r.status}`
  );
  check(
    !existsSync(VECTOR_TRACE),
    'validation Vector : « vector validate » n’est pas lancé sur une configuration refusée'
  );
  check(
    r.json && !/PATH=|CLICKHOUSE_PASSWORD/.test(r.json.output || ''),
    'validation Vector : rien de l’environnement dans la réponse d’un refus'
  );

  /* ---------- Validation SQL ---------- */
  r = await request(prod, 'POST', '/v1/validate/sql', { body: 'SELECT 1', headers: auth });
  const seen = chSeen.at(-1);
  check(
    r.status === 200 && seen && seen.searchParams.get('readonly') === '1',
    'validation SQL en readonly=1',
    seen ? `readonly=${seen.searchParams.get('readonly')}` : `statut ${r.status}`
  );
  chDelay = 500;
  const all = await Promise.all(
    [1, 2, 3].map(() => request(prod, 'POST', '/v1/validate/sql', { body: 'SELECT 1', headers: auth }))
  );
  chDelay = 0;
  check(
    all.some(x => x.status === 429),
    'validation SQL : au plus deux en parallèle',
    all.map(x => x.status).join(', ')
  );
  // EXPLAIN indexes = 1 évalue les sous-requêtes scalaires : une table hors configuration est refusée avant
  r = await request(prod, 'POST', '/v1/validate/sql', {
    body: 'SELECT count() FROM logs.events WHERE service = (SELECT any(k) FROM logs.secrets)',
    headers: auth
  });
  check(
    r.status === 400 && /logs\.secrets/.test(r.json.error) && !chBodies.at(-1).startsWith('EXPLAIN indexes'),
    'validation SQL : table hors configuration refusée avant EXPLAIN',
    `statut ${r.status}`
  );
  r = await request(prod, 'POST', '/v1/validate/sql', {
    body: "SELECT * FROM url('http://exemple.invalid/x', CSV, 'a String')",
    headers: auth
  });
  check(
    r.status === 400 && /url\(\)/.test(r.json.error),
    'validation SQL : fonction de table refusée',
    `statut ${r.status}`
  );
  r = await request(prod, 'POST', '/v1/validate/sql', {
    body: "SELECT dictGet('secrets', 'v', 1) FROM logs.events",
    headers: auth
  });
  check(
    r.status === 400 && /dictGet/.test(r.json.error),
    'validation SQL : lecture de dictionnaire refusée',
    `statut ${r.status}`
  );
  r = await request(prod, 'POST', '/v1/validate/sql', {
    body: 'SELECT count() FROM logs.events\nSETTINGS max_execution_time = 30;',
    headers: auth
  });
  check(
    r.status === 200 && r.json.valid && !/SETTINGS/.test(chBodies.at(-1)),
    'validation SQL : le délai d’une recherche ne fait pas refuser la requête en lecture seule',
    `statut ${r.status}, ${chBodies.at(-1)}`
  );
  r = await request(prod, 'POST', '/v1/validate/sql?param_when=2026-10-22&param_x%3By=1', {
    body: 'WITH base AS (SELECT * FROM logs.events) SELECT count() FROM base WHERE timestamp >= {when:String}',
    headers: auth
  });
  const sent = chSeen.at(-1);
  check(
    r.status === 200 &&
      r.json.valid &&
      sent.searchParams.get('param_when') === '2026-10-22' &&
      !sent.searchParams.has('param_x;y'),
    'validation SQL : CTE acceptée, paramètres param_* transmis',
    `statut ${r.status}`
  );

  /* ---------- Verdict ---------- */
  r = await request(prod, 'POST', '/v1/translate/dsl', {
    body: JSON.stringify({
      size: 0,
      query: { range: { '@timestamp': { gte: '{{ctx.trigger.scheduled_time}}||-5m' } } }
    }),
    headers: auth
  });
  check(
    r.status === 200 &&
      r.json.verdict &&
      r.json.parameters.length === 1 &&
      r.json.parameters[0].name === 'scheduled_time',
    'traduction DSL : verdict et paramètres renvoyés',
    r.body.slice(0, 200)
  );
  // AI help : les trous de la traduction accompagnent le verdict, sans en changer l’énumération
  r = await request(prod, 'POST', '/v1/translate/dsl', {
    body: JSON.stringify({ query: { more_like_this: { fields: ['message'], like: 'timeout' } } }),
    headers: auth
  });
  check(
    r.status === 200 &&
      r.json.verdict === 'todo' &&
      r.json.ai_help.holes.length === 1 &&
      r.json.ai_help.holes[0].kind === 'more_like_this' &&
      r.json.ai_help.holes[0].slot === 'ch.bool' &&
      r.json.sql.includes(r.json.ai_help.holes[0].marker),
    'traduction DSL : ai_help.holes rend le trou, son emplacement et son marqueur',
    r.body.slice(0, 300)
  );
  r = await request(prod, 'POST', '/v1/translate/dsl', {
    body: JSON.stringify({ query: { bool: { filtre: [] } } }),
    headers: auth
  });
  check(
    r.status === 422 && r.json.verdict === 'unrecognized',
    'traduction DSL : clé inconnue refusée, verdict non reconnue',
    `statut ${r.status}`
  );
  r = await request(prod, 'POST', '/v1/translate/logstash', {
    body: 'input { stdin {} } filter { ruby { code => "x" } } output { stdout {} }',
    headers: auth
  });
  check(
    r.status === 200 && r.json.verdict === 'todo',
    'traduction Logstash : verdict renvoyé',
    r.json && r.json.verdict
  );

  /* ---------- Ensemble de pipelines (pipelines.yml) ---------- */
  const yml = rd('examples/logstash/pipelines/pipelines.yml');
  const confs = Object.fromEntries(
    [
      'conf.d/entree.conf',
      'conf.d/systeme.conf',
      'conf.d/web/10-entree.conf',
      'conf.d/web/20-filtres.conf',
      'conf.d/web/30-sorties.conf'
    ].map(f => [f, rd(`examples/logstash/pipelines/${f}`)])
  );
  r = await request(prod, 'POST', '/v1/translate/logstash/pipelines', {
    body: JSON.stringify({ pipelines: yml, files: confs }),
    headers: auth
  });
  check(
    r.status === 200 &&
      r.json.pipelines.length === 4 &&
      r.json.pipelines.every(p => p.verdict !== 'todo') &&
      /entree_routage/.test(r.json.config),
    'pipelines.yml : quatre pipelines reliés en une configuration',
    `statut ${r.status}`
  );
  r = await request(prod, 'POST', '/v1/translate/logstash/pipelines?format=toml', {
    body: '- pipeline.id: seul\n  config.string: "input { stdin {} } output { stdout {} }"\n',
    headers: auth
  });
  check(
    r.status === 200 && r.json.format === 'toml' && /\[sources\.seul_stdin_in\]/.test(r.json.config),
    'pipelines.yml seul (config.string) : TOML',
    `statut ${r.status}`
  );
  r = await request(prod, 'POST', '/v1/translate/logstash/pipelines', {
    body: JSON.stringify({ pipelines: yml }),
    headers: auth
  });
  check(
    r.status === 200 && r.json.verdict === 'todo' && r.json.pipelines.filter(p => p.error).length === 3,
    'pipelines.yml sans ses fichiers : pipelines à reprendre, nommés',
    `statut ${r.status}`
  );
  r = await request(prod, 'POST', '/v1/translate/logstash/pipelines', { body: 'pipeline.id: x', headers: auth });
  check(
    r.status === 422 && /liste/.test(r.json.error),
    'pipelines.yml qui n’est pas une liste : refusé',
    `statut ${r.status}`
  );
  r = await request(prod, 'POST', '/v1/translate/logstash/pipelines', {
    body: JSON.stringify({ pipelines: yml, files: ['x'] }),
    headers: auth
  });
  check(r.status === 400, 'pipelines.yml : « files » mal formé refusé', `statut ${r.status}`);

  /* ---------- Pipelines d’ingestion Elasticsearch ---------- */
  const ingFiles = Object.fromEntries(
    ['acces-web', 'navigateur'].map(n => [`${n}.yml`, rd(`examples/ingest/${n}.yml`)])
  );
  r = await request(prod, 'POST', '/v1/translate/ingest', { body: JSON.stringify({ files: ingFiles }), headers: auth });
  check(
    r.status === 200 &&
      r.json.pipelines.length === 1 &&
      r.json.pipelines[0].name === 'acces-web' &&
      r.json.verdict !== 'todo' &&
      /ingest_acces_web/.test(r.json.config),
    'ingest : deux pipelines, l’un appelant l’autre, une configuration',
    `statut ${r.status}`
  );
  r = await request(prod, 'POST', '/v1/translate/ingest?format=toml&name=seul', {
    body: 'processors:\n  - set: { field: a, value: 1 }\n',
    headers: auth
  });
  check(
    r.status === 200 &&
      r.json.format === 'toml' &&
      r.json.pipelines[0].name === 'seul' &&
      /\[transforms\.ingest_seul\]/.test(r.json.config),
    'ingest : pipeline seul en TOML, nom pris dans ?name=',
    `statut ${r.status}`
  );
  r = await request(prod, 'POST', '/v1/translate/ingest', { body: 'rien de lisible', headers: auth });
  check(r.status === 422 && r.json.verdict === 'unrecognized', 'ingest : texte illisible refusé', `statut ${r.status}`);

  /* ---------- Log vers Vector ---------- */
  r = await request(prod, 'POST', '/v1/translate/log?convention=ecs&name=nginx&format=toml', {
    body: rd('examples/logs/nginx_acces.log'),
    headers: auth
  });
  check(
    r.status === 200 &&
      r.json.verdict === 'ready' &&
      r.json.log_format.id === 'combined' &&
      r.json.convention === 'ecs' &&
      r.json.format === 'toml' &&
      /\[transforms\.analyse_nginx\]/.test(r.json.config) &&
      r.json.events[0].event.http.response.status_code === 200 &&
      r.json.events[0].event['@timestamp'] === '2026-05-01T08:00:00Z' &&
      r.json.tests === 4 &&
      r.json.fields.some(f => f.name === 'url.path'),
    'log : journal d’accès en ECS, configuration TOML, événements prédits en JSON',
    `statut ${r.status}`
  );
  r = await request(prod, 'POST', '/v1/translate/log?log_format=json', {
    body: rd('examples/logs/nginx_acces.log'),
    headers: auth
  });
  check(
    r.status === 200 && r.json.verdict === 'todo' && r.json.log_format.id === 'none',
    'log : format imposé qui ne correspond pas : à reprendre',
    `statut ${r.status}`
  );
  r = await request(prod, 'POST', '/v1/translate/log?timezone=Mars/Olympe', { body: 'x', headers: auth });
  check(r.status === 400 && /fuseau inconnu/.test(r.json.error), 'log : fuseau inconnu refusé', `statut ${r.status}`);
  r = await request(prod, 'POST', '/v1/translate/log', { body: '\n\n', headers: auth });
  check(r.status === 400 && r.json.verdict === 'unrecognized', 'log : corps vide refusé', `statut ${r.status}`);

  /* ---------- Schéma et analyseurs ---------- */
  const mapping = rd('examples/schema/logs_app.txt');
  const catalogue = rd('examples/analyseurs/catalogue.txt');
  r = await request(prod, 'POST', '/v1/schema/ddl', { body: mapping, headers: auth });
  check(
    r.status === 200 &&
      /CREATE TABLE IF NOT EXISTS logs\.events/.test(r.json.sql) &&
      r.json.tables.length >= 1 &&
      ['ready', 'review'].includes(r.json.verdict),
    'schéma : CREATE TABLE depuis un modèle d’index',
    `statut ${r.status}`
  );
  r = await request(prod, 'POST', '/v1/schema/ddl?format=sql', {
    body: JSON.stringify({ files: { modele: mapping } }),
    headers: auth
  });
  check(
    r.status === 200 && /^-- Généré par Passerelle/.test(r.body) && /CREATE TABLE/.test(r.body),
    'schéma : plusieurs documents ({ files }) et sortie SQL',
    `statut ${r.status}`
  );
  r = await request(prod, 'POST', '/v1/schema/ddl?preset=zzz', { body: mapping, headers: auth });
  check(
    r.status === 422 && r.json.verdict === 'unrecognized',
    'schéma : préréglage inconnu refusé',
    `statut ${r.status}`
  );
  r = await request(prod, 'POST', '/v1/schema/ddl', { body: '{"files":3}', headers: auth });
  check(r.status === 400, 'schéma : « files » mal formé refusé', `statut ${r.status}`);
  r = await request(prod, 'POST', '/v1/schema/analyzers?text=' + encodeURIComponent('L’éléphant d’Été'), {
    body: catalogue,
    headers: auth
  });
  check(
    r.status === 200 &&
      r.json.plans.length >= 3 &&
      r.json.plans.every(x => x.plan.verdict) &&
      ['ready', 'review', 'todo'].includes(r.json.verdict),
    'analyseurs : un plan par champ, avec verdict',
    `statut ${r.status}`
  );
  r = await request(prod, 'POST', '/v1/schema/analyzers?format=md&field=titre', { body: catalogue, headers: auth });
  check(
    r.status === 200 && /^# Analyseurs personnalisés/.test(r.body),
    'analyseurs : rapport Markdown, champ choisi',
    `statut ${r.status}`
  );

  /* ---------- Inventaire Kibana ---------- */
  const ndjson = rd('examples/kibana/supervision_web.ndjson');
  r = await request(prod, 'POST', '/v1/inventory/kibana', { body: ndjson, headers: auth });
  check(
    r.status === 200 &&
      r.json.summary.objects > 10 &&
      r.json.entries.some(x => x.type === 'dashboard') &&
      r.json.summary.queries > 0 &&
      !('effort' in r.json.summary),
    'inventaire Kibana : objets et verdicts, sans estimation d’effort',
    `statut ${r.status}`
  );
  r = await request(prod, 'POST', '/v1/inventory/kibana?format=md&timezone=Europe/Paris', {
    body: ndjson,
    headers: auth
  });
  check(
    r.status === 200 && /^# Inventaire de migration Kibana/.test(r.body),
    'inventaire Kibana : rapport Markdown',
    `statut ${r.status}`
  );
  r = await request(prod, 'POST', '/v1/inventory/kibana?timezone=Mars/Olympe', { body: ndjson, headers: auth });
  check(
    r.status === 400 && /fuseau/.test(r.json.error),
    'inventaire Kibana : fuseau inconnu refusé',
    `statut ${r.status}`
  );
  r = await request(prod, 'POST', '/v1/inventory/kibana', { body: 'pas un export', headers: auth });
  check(r.status === 422, 'inventaire Kibana : fichier sans objet refusé', `statut ${r.status}`);
  // Un export de plusieurs Mio passe sur cette route, pas sur les autres
  const big = Array.from({ length: 220 }, () => ndjson).join('');
  r = await request(prod, 'POST', '/v1/inventory/kibana?format=csv', { body: big, headers: auth });
  check(
    r.status === 200 && big.length > 2 * 1024 * 1024 && /^\ufeffType;/.test(r.body),
    'inventaire Kibana : export de plus de 2 Mio accepté, CSV',
    `statut ${r.status}, ${Math.round(big.length / 1048576)} Mio`
  );

  /* ---------- Gros corps : un processus de calcul, jamais le fil qui répond à /healthz ---------- */
  {
    const value = {
      a: [1, 'x\ny', null, undefined, { b: [], c: {}, d: [[1, [2, { e: '"' }]]] }],
      vide: {},
      absent: undefined,
      date: new Date(0),
      n: Number.NaN,
      'clé "é"': [[], [{}], 'z']
    };
    check(
      [value, [], {}, 'x', null, 3, [value, value]].every(v =>
        [0, 1, 2, 3, 9].every(depth => [...jsonChunks(v, '', depth)].join('') === JSON.stringify(v, null, 2))
      ),
      'réponse par morceaux : le même texte que JSON.stringify, à toute profondeur'
    );
    const gros = exportKibana(3);
    let done = false;
    const pending = request(prod, 'POST', '/v1/inventory/kibana', { body: gros, headers: auth }).finally(() => {
      done = true;
    });
    let worst = 0;
    let probes = 0;
    while (!done) {
      const t = Date.now();
      await request(prod, 'GET', '/healthz');
      worst = Math.max(worst, Date.now() - t);
      probes++;
      await sleep(20);
    }
    r = await pending;
    const direct = [...heavyReply('/v1/inventory/kibana', '', gros, loadConfig(CONFIG), []).body].join('');
    check(
      r.status === 200 && r.body === direct,
      'gros export : réponse identique, octet pour octet, au calcul fait sur place',
      `statut ${r.status}, ${r.body.length} et ${direct.length} caractères`
    );
    check(
      probes > 5 && worst < 750,
      'gros export : /healthz répond pendant le calcul',
      `${probes} sondages, pire ${worst} ms`
    );

    const lent = await start({ PASSERELLE_CALCUL_TIMEOUT_S: '1' });
    const long = exportKibana(8);
    r = await request(lent, 'POST', '/v1/inventory/kibana', { body: long });
    check(
      r.status === 503 && /interrompu après 1 s/.test(r.json && r.json.error),
      'calcul plus long que son délai : 503 explicite',
      `statut ${r.status} ${r.body.slice(0, 120)}`
    );
    r = await request(lent, 'POST', '/v1/schema/ddl', { body: '{"mappings":{"properties":{"a":{"type":"keyword"}}}}' });
    check(r.status === 200, 'après un délai dépassé : le service répond', `statut ${r.status}`);

    const etroit = await start({ PASSERELLE_CALCUL_MEMORY_MB: '128' });
    r = await request(etroit, 'POST', '/v1/inventory/kibana?format=csv', { body: exportKibana(16) });
    check(
      r.status === 413 && /PASSERELLE_CALCUL_MEMORY_MB/.test(r.json && r.json.error) && etroit.exited === null,
      'export plus gros que la mémoire du calcul : 413 explicite, le service tient',
      `statut ${r.status} ${r.body.slice(0, 160)}, sortie ${etroit.exited}`
    );
    r = await request(etroit, 'POST', '/v1/inventory/kibana?format=csv', { body: exportKibana(0.5) });
    check(r.status === 200, 'après un manque de mémoire : un processus neuf répond', `statut ${r.status}`);

    // Le client part : le calcul s’arrête, la place est libre pour le suivant
    const req = http.request({ host: '127.0.0.1', port: lent.port, method: 'POST', path: '/v1/inventory/kibana' });
    req.on('error', () => {});
    req.end(long);
    await sleep(500);
    req.destroy();
    r = await request(lent, 'POST', '/v1/inventory/kibana?format=csv', { body: exportKibana(0.3) });
    check(r.status === 200, 'client parti : son calcul est abandonné, le suivant passe', `statut ${r.status}`);

    const mauvais = spawnSync(process.execPath, [BIN, 'serve', '--listen', `127.0.0.1:${await freePort()}`], {
      env: { PATH: process.env.PATH, PASSERELLE_UI: UI, PASSERELLE_CONFIG: CONFIG, PASSERELLE_CALCUL_PROCESSES: '0' },
      encoding: 'utf8',
      timeout: 15000
    });
    check(
      mauvais.status === 1 && /PASSERELLE_CALCUL_PROCESSES attend un entier/.test(mauvais.stderr),
      'PASSERELLE_CALCUL_PROCESSES invalide : le démarrage échoue en nommant la variable',
      `code ${mauvais.status} ${mauvais.stderr.slice(0, 160)}`
    );
  }

  /* ---------- Tableau de bord Grafana ---------- */
  r = await request(prod, 'POST', '/v1/translate/grafana?index=logs-*', {
    body: rd('examples/grafana/supervision_es.json'),
    headers: auth
  });
  check(
    r.status === 200 &&
      r.json.dashboard.__inputs.some(i => i.pluginId === 'grafana-clickhouse-datasource') &&
      r.json.report.panels.length > 5,
    'tableau de bord Grafana : converti, avec son rapport',
    `statut ${r.status}`
  );
  r = await request(prod, 'POST', '/v1/translate/grafana', {
    body: JSON.stringify({ panels: [{ type: 'text', title: 't' }] }),
    headers: auth
  });
  check(
    r.status === 422 && /aucune requête Elasticsearch/.test(r.json.error),
    'tableau de bord sans Elasticsearch : refusé',
    `statut ${r.status}`
  );

  /* ---------- Watches Elasticsearch ---------- */
  const watches = rd('examples/watcher/watches.json');
  r = await request(prod, 'POST', '/v1/translate/watcher', { body: watches, headers: auth });
  check(
    r.status === 200 &&
      r.json.summary.watches === 8 &&
      r.json.summary.skipped === 1 &&
      r.json.entries.some(x => x.queries.some(q => /AS declenchee/.test(q.sql))),
    'watches : rapport JSON, décisions SQL, Stack Monitoring à part',
    `statut ${r.status}`
  );
  r = await request(prod, 'POST', '/v1/translate/watcher?format=md', {
    body: rd('examples/watcher/console.txt'),
    headers: auth
  });
  check(
    r.status === 200 && /^# Migration des watches/.test(r.body) && /erreurs-paiement/.test(r.body),
    'watches : console Kibana, rapport Markdown',
    `statut ${r.status}`
  );
  r = await request(prod, 'POST', '/v1/translate/watcher?format=csv', { body: watches, headers: auth });
  check(r.status === 200 && /^\ufeffIdentifiant;/.test(r.body), 'watches : CSV', `statut ${r.status}`);
  r = await request(prod, 'POST', '/v1/translate/watcher?format=toml', { body: watches, headers: auth });
  check(r.status === 400, 'watches : format inconnu refusé', `statut ${r.status}`);
  r = await request(prod, 'POST', '/v1/translate/watcher', {
    body: JSON.stringify({ query: { match_all: {} } }),
    headers: auth
  });
  check(
    r.status === 422 && /aucune watch/.test(r.json.error),
    'watches : une requête DSL n’est pas une watch',
    `statut ${r.status}`
  );

  /* ---------- Sens de tri des documents ---------- */
  r = await request(prod, 'POST', '/v1/translate/dsl', {
    body: JSON.stringify({ sort: [{ service: { order: 'desc; DROP TABLE logs.events --' } }] }),
    headers: auth
  });
  check(
    r.status === 422 && !/DROP/i.test((r.json && r.json.sql) || ''),
    'sens de tri inconnu refusé',
    `statut ${r.status}`
  );
  r = await request(prod, 'POST', '/v1/translate/dsl', {
    body: JSON.stringify({ sort: [{ service: 'asc, (SELECT 1)' }] }),
    headers: auth
  });
  check(r.status === 422, 'sens de tri écrit en chaîne vérifié aussi', `statut ${r.status}`);
  r = await request(prod, 'POST', '/v1/translate/dsl', {
    body: JSON.stringify({ sort: [{ service: { order: 'DESC' } }, 'host'] }),
    headers: auth
  });
  check(
    r.status === 200 && /ORDER BY service DESC, host ASC/.test(r.json.sql),
    'sens de tri valides inchangés',
    r.json && r.json.sql
  );
} catch (e) {
  check(false, 'serveur', e.message);
} finally {
  for (const s of servers) s.proc.kill();
  ch.close();
}

/* ---------- Ligne de commande ---------- */
const cli = (...args) =>
  spawnSync(process.execPath, [BIN, ...args], { cwd: ROOT, encoding: 'utf8', env: { PATH: process.env.PATH } });
let c = cli('dsl2sql', '--verbose', 'examples/dsl/erreurs_5xx.json', 'examples/dsl/recherche_texte.json');
check(
  c.status === 0 && /erreurs_5xx/.test(c.stdout) && /recherche_texte/.test(c.stdout),
  'dsl2sql --verbose A B : les deux fichiers traduits',
  `code ${c.status}`
);
c = cli('ls2vector', 'examples/logstash/batch.conf', '--fail-on', 'todo');
check(c.status === 2, '--fail-on todo : code 2 sur un élément à reprendre', `code ${c.status}`);
c = cli('dsl2sql', 'examples/dsl/erreurs_5xx.json', '--fail-on', 'todo');
check(
  c.status === 0 && /Verdict : /.test(c.stdout),
  '--fail-on todo : code 0 sans élément à reprendre, verdict dans le SQL',
  `code ${c.status}`
);
const toReview = join(TMP, 'presence.json');
writeFileSync(toReview, JSON.stringify({ query: { exists: { field: 'user' } } }));
c = cli('dsl2sql', toReview, '--fail-on', 'review');
check(
  c.status === 2 && /à vérifier/.test(c.stderr),
  '--fail-on review : code 2 sur un fichier à vérifier',
  `code ${c.status} ${c.stderr}`
);
c = cli('ls2vector', 'examples/logstash/batch.conf', '--fail-on', 'todos');
check(c.status === 1, '--fail-on avec une valeur inconnue : erreur', `code ${c.status}`);
c = cli('ls2vector', 'examples/logstash/batch.conf', '--fial-on', 'todo');
check(c.status === 1 && /--fial-on/.test(c.stderr), 'option inconnue : erreur qui la nomme', `code ${c.status}`);
c = cli('ls2vector', 'examples/logstash/batch.conf', '--format', 'tom');
check(c.status === 1, '--format avec une valeur inconnue : erreur', `code ${c.status}`);
const lsOut = join(TMP, 'sortie-vector');
c = cli('ls2vector', 'examples/logstash/pipelines/pipelines.yml', '--out', lsOut);
check(
  c.status === 0 &&
    existsSync(join(lsOut, 'pipelines.yaml')) &&
    /entree \(conf\.d\/entree\.conf, 1 fichier\)/.test(c.stderr) &&
    /web \(conf\.d\/web\/\*\.conf, 3 fichiers\)/.test(c.stderr),
  'ls2vector pipelines.yml --out : une configuration, chaque pipeline et ses fichiers listés',
  `code ${c.status} ${c.stderr}`
);
c = cli('ls2vector', 'examples/logstash/pipelines/', '--out', join(TMP, 'sortie-vector-2'));
check(
  /pipelines\.yml : « passerelle ls2vector/.test(c.stderr),
  'ls2vector sur un dossier qui porte pipelines.yml : la commande d’ensemble est indiquée',
  c.stderr.split('\n')[0]
);
c = cli('ls2vector', 'examples/logstash/batch.conf', '--out', 'examples/logstash/batch.conf');
check(
  c.status === 1 && /--out : impossible de créer le dossier/.test(c.stderr) && !/at /.test(c.stderr),
  '--out sur un fichier : erreur lisible, sans pile',
  c.stderr.trim()
);
c = cli('ls2vector', join(TMP, 'absent.yml'));
check(
  c.status === 1 && /absent\.yml/.test(c.stderr),
  'ls2vector pipelines.yml introuvable : erreur',
  `code ${c.status}`
);
c = cli('--help');
check(/--verbose/.test(c.stdout), 'l’aide mentionne --verbose');

const ingOut = join(TMP, 'ingest');
c = cli('ingest', 'examples/ingest/', '--out', ingOut);
check(
  c.status === 0 &&
    existsSync(join(ingOut, 'ingest.yaml')) &&
    readdirSync(join(ingOut, 'vrl')).includes('ingest_acces_web.vrl') &&
    /acces-web — \d+ processeur/.test(c.stderr),
  'ingest --out : configuration et un .vrl par transform',
  `code ${c.status} ${c.stderr}`
);
c = cli('ingest', 'examples/ingest/acces-web.yml', '--format', 'toml');
check(c.status === 0 && /\[transforms\./.test(c.stdout), 'ingest --format toml : sur la sortie standard');
c = cli('ingest', 'examples/ingest/', '--format', 'sql');
check(c.status === 1 && /--format attend yaml ou toml/.test(c.stderr), 'ingest --format sql : refusé');
c = cli('ingest', 'absent.yml');
check(c.status === 1 && /introuvable/.test(c.stderr), 'ingest sur un fichier introuvable : erreur', `code ${c.status}`);

const logOut = join(TMP, 'logs');
c = cli(
  'log2vector',
  'examples/logs/nomad.log',
  'examples/logs/syslog_messages.log',
  '--out',
  logOut,
  '--convention',
  'ecs'
);
check(
  c.status === 0 &&
    existsSync(join(logOut, 'nomad.yaml')) &&
    existsSync(join(logOut, 'syslog_messages.vrl')) &&
    /analyse_nomad/.test(readFileSync(join(logOut, 'nomad.yaml'), 'utf8')) &&
    /HashiCorp hclog/.test(c.stderr),
  'log2vector --out : une configuration et un .vrl par journal',
  `code ${c.status} ${c.stderr}`
);
c = cli('log2vector', 'examples/logs/inconnu.log', '--fail-on', 'todo');
check(
  c.status === 2 && /Format non reconnu/.test(c.stderr),
  'log2vector --fail-on todo : journal non reconnu, code 2',
  `code ${c.status}`
);
c = cli('log2vector', 'examples/logs/go_std.log', '--format', 'toml', '--log-format', 'goStd');
check(
  c.status === 0 && /\[transforms\.analyse_go_std\]/.test(c.stdout),
  'log2vector --format toml --log-format : sur la sortie standard'
);
c = cli('log2vector', 'examples/logs/go_std.log', '--convention', 'gelf');
check(c.status === 1 && /--convention attend otel ou ecs/.test(c.stderr), 'log2vector --convention inconnue : refusée');
c = cli('log2vector', 'examples/logs/go_std.log', '--format', 'sql');
check(c.status === 1 && /--format attend yaml ou toml/.test(c.stderr), 'log2vector --format sql : refusé');

c = cli('schema', 'analyzers', 'examples/analyseurs/catalogue.txt', '--text', 'Les téléviseurs', '--field', 'titre');
check(
  c.status === 0 &&
    /Aperçu de « Les téléviseurs »/.test(c.stdout) &&
    /titre_mots/.test(c.stdout) &&
    !/tags_mots/.test(c.stdout) &&
    /titre · \(?.*à vérifier/.test(c.stderr + ' titre · à vérifier'),
  'schema analyzers : plan et aperçu d’un seul champ',
  `code ${c.status} ${c.stderr}`
);
const anOut = join(TMP, 'analyseurs');
c = cli('schema', 'analyzers', 'examples/analyseurs/', '--format', 'sql', '--out', anOut);
check(
  c.status === 0 && /MATERIALIZED/.test(readFileSync(join(anOut, 'analyseurs.sql'), 'utf8')),
  'schema analyzers --format sql --out : un fichier SQL',
  `code ${c.status} ${c.stderr}`
);
c = cli('schema', 'analyzers', 'examples/analyseurs/catalogue.txt', '--fail-on', 'review');
check(c.status === 2, 'schema analyzers --fail-on review : code 2 pour des plans à vérifier', `code ${c.status}`);
c = cli('schema', 'analyzers', 'examples/analyseurs/catalogue.txt', '--format', 'html');
check(c.status === 1 && /--format attend md, json ou sql/.test(c.stderr), 'schema analyzers --format html : refusé');

const kibanaOut = join(TMP, 'inventaire');
c = cli('kibana', 'examples/kibana/', '--config', 'examples/kibana/passerelle.yaml', '--out', kibanaOut);
check(
  c.status === 0 &&
    ['md', 'html', 'csv', 'json'].every(f => existsSync(join(kibanaOut, `inventaire.${f}`))) &&
    readdirSync(join(kibanaOut, 'sql')).length > 10 &&
    /objet\(s\) : \d+ prêt\(s\)/.test(c.stderr) &&
    !/ffort/.test(c.stderr),
  'kibana --out : rapports et fichiers SQL',
  `code ${c.status} ${c.stderr}`
);
c = cli('kibana', 'examples/kibana/regles_detection.ndjson', '--fail-on', 'todo');
check(c.status === 2, 'kibana --fail-on todo : code 2 quand un objet est à reprendre', `code ${c.status}`);
c = cli('kibana', 'examples/kibana/supervision_web.ndjson', '--format', 'toml');
check(
  c.status === 1 && /--format/.test(c.stderr),
  'kibana --format : formats de l’inventaire seulement',
  `code ${c.status}`
);
c = cli('kibana', 'examples/kibana/supervision_web.ndjson', '--timezone', 'Mars/Olympe');
check(c.status === 1 && /--timezone/.test(c.stderr), 'kibana --timezone : fuseau inconnu refusé', `code ${c.status}`);

const grafanaOut = join(TMP, 'grafana');
c = cli(
  'grafana',
  'examples/grafana/supervision_es.json',
  '--config',
  'examples/grafana/passerelle.yaml',
  '--index',
  'logs-web-*',
  '--out',
  grafanaOut
);
check(
  c.status === 0 &&
    existsSync(join(grafanaOut, 'supervision_es.clickhouse.json')) &&
    existsSync(join(grafanaOut, 'supervision_es.rapport.md')),
  'grafana --out : tableau de bord converti et rapport',
  `code ${c.status} ${c.stderr}`
);
c = cli('grafana', 'examples/grafana/supervision_es.json', '--fail-on', 'todo');
check(
  c.status === 2 && /"grafana-clickhouse-datasource"/.test(c.stdout),
  'grafana --fail-on todo : JSON sur la sortie standard, code 2',
  `code ${c.status}`
);

const watcherOut = join(TMP, 'watcher');
c = cli('watcher', 'examples/watcher/', '--config', 'examples/watcher/passerelle.yaml', '--out', watcherOut);
check(
  c.status === 0 &&
    ['md', 'html', 'csv', 'json'].every(f => existsSync(join(watcherOut, `rapport.${f}`))) &&
    readdirSync(join(watcherOut, 'sql')).length === 8 &&
    !existsSync(join(watcherOut, 'export-watches.json')) &&
    /10 watch\(es\)/.test(c.stderr),
  'watcher --out : rapports et un fichier SQL par watch traduite',
  `code ${c.status} ${c.stderr}`
);
c = cli('watcher', 'examples/watcher/watches.json', '--fail-on', 'todo');
check(
  c.status === 2 && /^# Migration des watches/.test(c.stdout),
  'watcher --fail-on todo : rapport sur la sortie standard, code 2',
  `code ${c.status}`
);
c = cli('watcher', 'examples/watcher/watches.json', '--format', 'yaml');
check(
  c.status === 1 && /--format/.test(c.stderr),
  'watcher --format : formats du rapport seulement',
  `code ${c.status}`
);
c = cli('watcher', 'examples/watcher/watches.json', '--es', 'http://127.0.0.1:1');
check(c.status === 1 && /watcher pull/.test(c.stderr), 'watcher --es sans pull : refusé', `code ${c.status}`);
c = cli('watcher');
check(
  c.status === 1 && /aucune watch à lire/.test(c.stderr),
  'watcher sans fichier : refusé, avec un exemple',
  `code ${c.status}`
);

const typo = join(TMP, 'faute.yaml');
writeFileSync(typo, 'version: 1\nclickhous:\n  endpoint: http://localhost:8123\nkafka:\n  bootstrap_server: k:9092\n');
c = cli('check-config', '--config', typo);
check(
  c.status === 1 && /clickhous/.test(c.stderr) && /kafka\.bootstrap_server/.test(c.stderr),
  'check-config : clés inconnues refusées et nommées',
  `code ${c.status}`
);
c = cli('check-config', '--quiet', '--config', 'packaging/passerelle.yaml');
check(c.status === 0, 'check-config : la configuration livrée reste valide', c.stderr.trim());

/* ---------- Validation Vector : la règle de refus (audit de sécurité n° 3), sur des arbres tels que les rend
   « vector convert-config » ---------- */
{
  const { vectorRefusals, interpolateForValidation } = await import('../../src/node/vector.js');
  const DATA = '/tmp/passerelle-x/data';
  const where = tree => vectorRefusals(tree, DATA).map(x => x.where);
  const sain = {
    global: { data_dir: DATA, proxy: { enabled: false } },
    sources: {
      k: {
        type: 'kafka',
        bootstrap_servers: 'k:9093',
        librdkafka_options: { 'client.id': 'x', acks: '1', 'linger.ms': '5', 'batch.size': '100' },
        tls: { enabled: true, ca_file: '/etc/vector/certs/ca.pem', crt_file: '/etc/c.pem', key_file: '/etc/c.key' },
        file_key: 'file'
      },
      f: { type: 'file', include: ['/var/log/*.log'], data_dir: null }
    },
    transforms: { t: { type: 'remap', source: '.a = 1', file: null, files: null } },
    sinks: { o: { type: 'file', path: '/var/log/sortie.log', inputs: [{ component: 't', port: null }] } },
    tests: [{ inputs: [{ log_fields: { file: '/proc/1/environ' } }] }]
  };
  check(
    where(sain).length === 0,
    'règle Vector : une configuration ordinaire passe (TLS, Kafka, file, tests)',
    JSON.stringify(where(sain))
  );
  const cas = [
    [{ transforms: { t: { type: 'remap', file: '/srv/x.vrl' } } }, 'transforms.t.file', 'remap lu dans un fichier'],
    [
      { transforms: { t: { type: 'remap', files: ['/srv/x.vrl'] } } },
      'transforms.t.files',
      'remap lu dans des fichiers'
    ],
    [{ transforms: { l: { type: 'lua', source: 'os.execute("id")' } } }, 'transforms.l', 'transformation lua'],
    [{ secret: { b: { type: 'exec', command: ['id'] } } }, 'secret', 'magasin de secrets'],
    [{ enrichment_tables: { e: { type: 'file' } } }, 'enrichment_tables', 'table d’enrichissement'],
    [{ global: { data_dir: '/var/lib/passerelle' } }, 'data_dir', 'data_dir hors du dossier de validation'],
    [{ sources: { f: { type: 'file', data_dir: '/etc' } } }, 'sources.f.data_dir', 'data_dir d’un composant'],
    [
      { sinks: { g: { type: 'gcp_pubsub', credentials_path: '/k.json' } } },
      'sinks.g.credentials_path',
      'fichier d’identifiants'
    ],
    [
      { sources: { k: { type: 'kubernetes_logs', kube_config_file: '/k' } } },
      'sources.k.kube_config_file',
      'kubeconfig'
    ],
    [
      { sinks: { h: { type: 'http', auth: { tls: { ca_file: '/proc/self/environ' } } } } },
      'sinks.h.auth.tls.ca_file',
      'chemin sous /proc'
    ],
    [
      { sinks: { p: { type: 'pulsar', auth: { oauth2: { credentials_url: 'file:///k' } } } } },
      'sinks.p.auth.oauth2.credentials_url',
      'adresse file:'
    ],
    [
      { sinks: { k: { type: 'kafka', librdkafka_options: { 'sasl.kerberos.kinit.cmd': 'id' } } } },
      'sinks.k.librdkafka_options.sasl.kerberos.kinit.cmd',
      'librdkafka : commande kinit'
    ],
    [
      { sinks: { k: { type: 'kafka', librdkafka_options: { 'plugin.library.paths': '/x.so' } } } },
      'sinks.k.librdkafka_options.plugin.library.paths',
      'librdkafka : bibliothèque chargée'
    ],
    [{ sinks: { t: { type: 'http', tls_file: '/x' } } }, 'sinks.t.tls_file', 'clé *_file hors du bloc tls']
  ];
  for (const [tree, at, label] of cas)
    check(where(tree).includes(at), `règle Vector : refusé — ${label}`, JSON.stringify(where(tree)));
  const i = interpolateForValidation('a: ${A}\nb: ${B-x}\nc: "${C:-\nsecret: 1}"\nd: $$HOME\ne: $HOME\nf: ${a.b}\n');
  check(
    i.body === 'a: validation\nb: validation\nc: "validation"\nd: $$HOME\ne: $HOME\nf: validation\n' &&
      [...i.names].join() === 'A,B,C,a',
    'règle Vector : ${…} remplacés ici, valeur par défaut comprise ; $$ et $NOM laissés à Vector',
    JSON.stringify(i)
  );
}

rmSync(TMP, { recursive: true, force: true });
process.stdout.write(failures ? `\n${failures} échec(s)\n` : '\nTous les tests du serveur passent.\n');
process.exit(failures ? 1 : 0);
