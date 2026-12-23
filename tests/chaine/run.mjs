#!/usr/bin/env node
/*
 * Banc de la chaîne complète : tout ce qu’un utilisateur migre, joué d’un bout à l’autre, avant et après.
 *
 *   avant   Logstash joue le pipeline et écrit dans Elasticsearch, avec le mapping de l’index ; Elasticsearch répond aux
 *           requêtes DSL.
 *   après   Passerelle traduit les trois. Du mapping vient la table, créée sur un serveur ClickHouse. Du pipeline vient la
 *           configuration de Vector, qui écrit dans cette table. Des requêtes DSL vient le SQL, exécuté sur la table.
 *
 * Les bancs voisins comparent un maillon à la fois, sur des données qu’ils écrivent eux-mêmes ; celui-ci vérifie que les
 * maillons vont ensemble : un nom de colonne, un type ou une date que l’un écrit et que l’autre ne lit pas ne se voit qu’ici.
 * Seul le transport est celui du banc : un fichier et l’entrée standard à la place de Kafka.
 *
 *   npm run test:chaine [-- --verbose]
 *
 *   ES_URL               Elasticsearch (défaut http://127.0.0.1:9200) : tests/differential/es.sh up
 *   LOGSTASH_VERSION     image de Logstash, jouée dans Docker sur le réseau de l’hôte (défaut 9.5.5)
 *   CLICKHOUSE_LOCAL     binaire ClickHouse (« ./clickhouse local ») : le banc lance le serveur du même binaire
 *   VECTOR_BIN           binaire Vector (défaut : vector)
 *   --apres-seul         sans Docker ni Elasticsearch : la moitié « après », sans comparaison
 *
 * Code de sortie : 0 si chaque requête rend le même résultat des deux côtés.
 */
import '../francais.mjs';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as E from '../../src/engine/index.js';
import { FILTRES, INDEX, lignes, MAPPING, REQUETES } from './jeu.mjs';

const VERBOSE = process.argv.includes('--verbose');
const APRES_SEUL = process.argv.includes('--apres-seul');
const ES = (process.env.ES_URL || 'http://127.0.0.1:9200').replace(/\/+$/, '');
const [CH_BIN] = (process.env.CLICKHOUSE_LOCAL || 'clickhouse local').split(' ');
const VECTOR = process.env.VECTOR_BIN || 'vector';
const LOGSTASH_VERSION = process.env.LOGSTASH_VERSION || '9.5.5';
const WORK = process.env.PASSERELLE_CHAINE_WORK || join(tmpdir(), 'passerelle-chaine');
const wait = ms => new Promise(r => setTimeout(r, ms));
let failures = 0;
const check = (ok, label, detail) => {
  console.log(`${ok ? '✓' : '✗'} ${label}${detail && (!ok || VERBOSE) ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
};

rmSync(WORK, { recursive: true, force: true });
for (const d of ['vector', 'clickhouse']) mkdirSync(join(WORK, d), { recursive: true });
const texte = `${lignes().join('\n')}\n`;
const pipeline = entree =>
  `input { ${entree} }\nfilter {${FILTRES}}\noutput {\n  elasticsearch { hosts => ["${ES}"] index => "${INDEX}" manage_template => false }\n}\n`;

/* ---------- Avant : Logstash et Elasticsearch ---------- */
async function es(path, body, method = 'POST') {
  const r = await fetch(ES + path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
async function avant() {
  const info = await es('/', undefined, 'GET').catch(() => null);
  if (!info || info.status !== 200) {
    console.error(`Elasticsearch injoignable sur ${ES}. Lancez « tests/differential/es.sh up » ou définissez ES_URL.`);
    process.exit(1);
  }
  await es(`/${INDEX}`, undefined, 'DELETE');
  const created = await es(`/${INDEX}`, MAPPING, 'PUT');
  if (created.status !== 200) throw new Error(`création de l’index : ${JSON.stringify(created.body)}`);
  const dir = join(WORK, 'logstash');
  mkdirSync(join(dir, 'pipeline'), { recursive: true, mode: 0o777 });
  writeFileSync(join(dir, 'lignes.log'), texte);
  writeFileSync(
    join(dir, 'pipeline', 'acces.conf'),
    pipeline(
      'file { path => "/work/lignes.log" mode => "read" exit_after_read => true sincedb_path => "/dev/null" file_completed_action => "log" file_completed_log_path => "/tmp/lus" }'
    )
  );
  const log = execFileSync(
    'docker',
    `run --rm --network host -v ${dir}:/work:ro -v ${dir}/pipeline:/usr/share/logstash/pipeline:ro -e XPACK_MONITORING_ENABLED=false docker.elastic.co/logstash/logstash:${LOGSTASH_VERSION} --log.level=warn`.split(
      ' '
    ),
    { encoding: 'utf8', timeout: 400000, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64e6 }
  );
  if (VERBOSE) console.log(log);
  await es(`/${INDEX}/_refresh`);
  console.log(`Avant : Logstash ${LOGSTASH_VERSION}, Elasticsearch ${info.body.version.number}`);
}

/* ---------- Après : Vector et ClickHouse ---------- */
const freePort = () =>
  new Promise(resolve => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
const port = await freePort();
const CH = `http://127.0.0.1:${port}/`;
const server = spawn(
  CH_BIN,
  [
    'server',
    '--',
    `--path=${join(WORK, 'clickhouse')}/`,
    `--http_port=${port}`,
    `--tcp_port=${await freePort()}`
  ].concat(
    ['mysql_port', 'postgresql_port', 'interserver_http_port'].map(p => `--${p}=0`),
    '--listen_host=127.0.0.1'
  ),
  { cwd: WORK, stdio: 'ignore' }
);
process.on('exit', () => server.kill('SIGKILL'));
async function sql(query) {
  const r = await fetch(
    `${CH}?default_format=JSONEachRow&date_time_output_format=iso&output_format_json_quote_64bit_integers=0&output_format_json_quote_denormals=1`,
    { method: 'POST', body: query }
  );
  const t = await r.text();
  if (!r.ok) return { error: t.slice(0, 400) };
  return {
    rows: t
      .split('\n')
      .filter(Boolean)
      .map(l => JSON.parse(l))
  };
}
const run = async query => {
  const r = await sql(query);
  if (r.error) throw new Error(r.error);
  return r.rows;
};

const schema = E.schemaFromElastic(JSON.stringify({ [INDEX]: MAPPING }), E.DEFAULT_CONFIG, {});
// La configuration est celle que rend la page Schéma, à laquelle l’utilisateur ajoute l’adresse de ClickHouse et la sortie
const cfg = E.mergeConfig(E.mergeConfig(E.DEFAULT_CONFIG, schema.profiles), {
  clickhouse: { endpoint: CH.replace(/\/$/, ''), user: '', password: '' },
  vector: { elasticsearch_output: 'clickhouse' }
});
async function apres() {
  for (let i = 0; i < 100; i++) {
    if (
      await fetch(`${CH}ping`).then(
        r => r.ok,
        () => false
      )
    )
      break;
    await wait(200);
  }
  const [{ v }] = await run('SELECT version() AS v');
  await run('CREATE DATABASE IF NOT EXISTS logs');
  for (const statement of schema.sql.split(/;\s*$/m).filter(x => /\S/.test(x.replace(/^--.*$/gm, ''))))
    await run(statement);
  const t = E.translateLogstash(pipeline('stdin { }'), cfg);
  if (t.error || t.stats.ko)
    throw new Error(`pipeline non traduit : ${t.error || t.notes.map(n => n.title).join(' ; ')}`);
  const file = join(WORK, 'vector', 'vector.yaml');
  writeFileSync(file, t.yaml.replace(/^data_dir:.*$/m, `data_dir: ${join(WORK, 'vector')}`));
  execFileSync(VECTOR, ['--quiet', '--color', 'never', '--config', file], {
    input: texte,
    encoding: 'utf8',
    timeout: 120000,
    stdio: ['pipe', 'pipe', 'pipe'],
    env: {
      ...process.env,
      VECTOR_DANGEROUSLY_ALLOW_ENV_VAR_INTERPOLATION: 'true',
      VECTOR_DATA_DIR: join(WORK, 'vector')
    }
  });
  const version = execFileSync(VECTOR, ['--version'], { encoding: 'utf8' }).split(' ')[1];
  console.log(`Après : Vector ${version}, ClickHouse ${v}\n`);
}

if (!APRES_SEUL) await avant();
await apres();
const [{ n }] = await run('SELECT count() AS n FROM logs.acces_web');
if (APRES_SEUL) {
  // Sans Elasticsearch, il reste à vérifier que chaque requête s’exécute et rend quelque chose
  check(n > 1500, `${n} lignes écrites par Vector dans ClickHouse`);
  for (const q of REQUETES) {
    const t = E.translateDSL(JSON.stringify(q.dsl), cfg, { index: INDEX });
    for (const s of t.statements) {
      const r = await sql(s.sql);
      check(
        !r.error && r.rows.length > 0,
        `${q.id} (${E.verdictOf(t)})`,
        r.error || JSON.stringify(r.rows).slice(0, 400)
      );
    }
  }
} else {
  const attendu = (await es(`/${INDEX}/_count`, undefined, 'GET')).body.count;
  check(
    n === attendu,
    'autant de lignes dans ClickHouse que de documents dans Elasticsearch',
    `${n} contre ${attendu}`
  );
  for (const q of REQUETES) {
    const res = await E.eqRunCase(q, {
      translate: dsl => E.translateDSL(JSON.stringify(dsl), cfg, { index: INDEX }),
      search: dsl => es(`/${INDEX}/_search`, dsl),
      sql
    });
    check(res.verdict === '=' && res.docs !== 0, q.id, `${res.verdict} ${res.detail || ''}`);
  }
}
server.kill('SIGTERM');
console.log(failures ? `\n${failures} écart(s) entre l’avant et l’après.` : '\nMême résultat avant et après.');
process.exit(failures ? 1 : 0);
