#!/usr/bin/env node
/*
 * Fuzz : des entrées abîmées au hasard, sur chaque traducteur. Les bancs jouent des entrées correctes ; ici, une valeur
 * change de type, une clé disparaît, une ligne est coupée. Trois fautes sont cherchées, quelle que soit l’entrée :
 *   - une exception qui s’échappe du moteur, au lieu d’un refus ;
 *   - une traduction qui dure (plus de deux secondes pour une entrée de quelques Kio) ;
 *   - un SQL annoncé « prêt » que ClickHouse ne sait pas analyser (erreur de syntaxe, colonne inventée).
 * Une valeur refusée par le type d’une colonne n’en est pas une : Elasticsearch la refuserait aussi.
 *
 *   node tests/fuzz/run.mjs                      2 000 entrées, graine 1
 *   node tests/fuzz/run.mjs --n 50000 --seed 7   davantage, autre graine
 *   node tests/fuzz/run.mjs --seed jour          graine du jour (la CI de nuit)
 *
 * CLICKHOUSE_LOCAL (« clickhouse local ») active le troisième contrôle. La graine et l’entrée fautive sont affichées : la
 * même commande la retrouve.
 */
import '../francais.mjs';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as E from '../../src/engine/index.js';
import { CASES } from '../differential/cases.mjs';
import { clickhouseDDL, configOverride, INDEX } from '../differential/dataset.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const arg = (name, d) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const N = Number(arg('n', 2000));
const SEED = arg('seed', '1') === 'jour' ? Math.floor(Date.now() / 86400000) : Number(arg('seed', '1'));
const SLOW_MS = 2000;

let state = SEED >>> 0;
const rnd = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
const pick = list => list[Math.floor(rnd() * list.length)];

/* ---------- Entrées abîmées ---------- */
const ODD = [
  () => null,
  () => true,
  () => 0,
  () => -1,
  () => 1e21,
  () => 0.1,
  () => '',
  () => ' ',
  () => '*',
  () => 'a.b.c',
  () => 'l\'été "oui" \\ `x`',
  () => '2026-02-30',
  () => 'now-1x/d',
  () => '10.0.0.0/8',
  () => '😀',
  () => [],
  () => [null],
  () => [[1, 'a']],
  () => ({}),
  () => ({ value: null }),
  () => ({ query: {} }),
  () => 'x'.repeat(3000)
];
const isNode = v => v !== null && typeof v === 'object';
// Une à trois fautes dans une copie du document : valeur remplacée, clé retirée, renommée, dupliquée, sous-arbre déplacé
function damage(doc) {
  const out = structuredClone(doc);
  for (let k = 1 + Math.floor(rnd() * 3); k > 0; k--) {
    const spots = [];
    (function walk(v) {
      for (const key of Object.keys(v)) {
        spots.push([v, key]);
        if (isNode(v[key])) walk(v[key]);
      }
    })(out);
    if (!spots.length) break;
    const [parent, key] = pick(spots);
    const op = rnd();
    if (op < 0.55) parent[key] = pick(ODD)();
    else if (op < 0.7) {
      if (Array.isArray(parent)) parent.splice(Number(key), 1);
      else delete parent[key];
    } else if (op < 0.8 && !Array.isArray(parent)) {
      const v = parent[key];
      delete parent[key];
      parent[pick(['', 'inconnu', '__proto__x', 'a b', "a'b", ...Object.keys(parent)])] = v;
    } else if (op < 0.9) parent[key] = [parent[key], parent[key]];
    else {
      const [p2, k2] = pick(spots);
      if (isNode(p2)) parent[key] = structuredClone(p2[k2]) ?? null;
    }
  }
  return out;
}
// Un texte (Logstash, YAML, journal) : morceau coupé, doublé, déplacé, ou caractère glissé
function damageText(text) {
  let s = text;
  for (let k = 1 + Math.floor(rnd() * 3); k > 0; k--) {
    const a = Math.floor(rnd() * s.length);
    const b = Math.min(s.length, a + Math.floor(rnd() * 60));
    const op = rnd();
    if (op < 0.35) s = s.slice(0, a) + s.slice(b);
    else if (op < 0.55) s = s.slice(0, b) + s.slice(a);
    else if (op < 0.65) s = s.slice(0, a);
    else
      s =
        s.slice(0, a) +
        pick(['"', "'", '{', '}', '[', ']', '=>', '\\', '%{', '\n', '\0', '#', '/', ':', '😀', '(']) +
        s.slice(a);
  }
  return s;
}

/* ---------- Traducteurs ---------- */
const files = dir =>
  readdirSync(join(ROOT, 'examples', dir), { withFileTypes: true })
    .filter(f => f.isFile() && !/^passerelle\./.test(f.name))
    .map(f => readFileSync(join(ROOT, 'examples', dir, f.name), 'utf8'));
const cfg = E.mergeConfig(E.DEFAULT_CONFIG, configOverride('N'));
const requests = CASES.map(c => c.dsl);
const logstash = files('logstash');
const ingest = files('ingest');
const logs = files('logs').map(t => t.split('\n').slice(0, 6).join('\n'));
const schemas = files('schema');
const kibana = files('kibana').map(t =>
  t
    .split('\n')
    .filter(Boolean)
    .map(l => JSON.parse(l))
);
const grafana = files('grafana').flatMap(t => {
  try {
    return [JSON.parse(t)];
  } catch {
    return [];
  }
});
const TARGETS = [
  [8, 'requête', () => JSON.stringify(damage(pick(requests))), t => E.translateDSL(t, cfg, { index: INDEX })],
  [3, 'logstash', () => damageText(pick(logstash)), t => E.translateLogstash(t, E.DEFAULT_CONFIG)],
  [2, 'ingestion', () => damageText(pick(ingest)), t => E.translateIngest([{ name: 'p', text: t }], E.DEFAULT_CONFIG)],
  [2, 'journal', () => damageText(pick(logs)), t => E.logToVRL(t, E.DEFAULT_CONFIG, {})],
  [1, 'schéma', () => damageText(pick(schemas)), t => E.schemaFromElastic(t, E.DEFAULT_CONFIG, {})],
  [
    1,
    'kibana',
    () => {
      const objects = pick(kibana);
      const i = Math.floor(rnd() * objects.length);
      return objects.map((o, j) => JSON.stringify(j === i ? damage(o) : o)).join('\n');
    },
    t => E.kibanaInventory(t, cfg, {})
  ],
  [1, 'grafana', () => JSON.stringify(damage(pick(grafana))), t => E.grafanaDashboard(t, cfg, { index: 'logs-*' })]
];
const wheel = TARGETS.flatMap(t => Array(t[0]).fill(t));

/* ---------- Passage ---------- */
const faults = new Map();
const fault = (kind, name, why, input) => {
  const key = `${kind} | ${name} | ${why}`;
  const f = faults.get(key) || { n: 0, input };
  f.n++;
  if (input.length < f.input.length) f.input = input;
  faults.set(key, f);
};
const count = {};
const ready = [];
const t0 = Date.now();
for (let i = 0; i < N; i++) {
  const [, name, make, run] = pick(wheel);
  const input = make();
  count[name] = (count[name] || 0) + 1;
  const t = performance.now();
  try {
    const r = run(input);
    if (name === 'requête' && !r.error && !r.empty && E.verdictOf(r) === 'ready')
      for (const s of r.statements) ready.push({ sql: s.sql, input });
  } catch (e) {
    const at = (/src\/engine\/(\S+?):\d+\)?$/m.exec(e.stack || '') || [])[1] || '';
    fault('exception', name, `${e.message.slice(0, 90)} (${at})`, input);
  }
  const ms = performance.now() - t;
  if (ms > SLOW_MS) fault('lenteur', name, `plus de ${SLOW_MS} ms`, input);
}

/* ---------- Ce que ClickHouse ne sait pas analyser ---------- */
const CH = process.env.CLICKHOUSE_LOCAL ? process.env.CLICKHOUSE_LOCAL.split(' ') : null;
if (CH) {
  const dir = mkdtempSync(join(tmpdir(), 'passerelle-fuzz-'));
  const ch = (args, input) =>
    execFileSync(CH[0], [...CH.slice(1), '--path', dir, ...args], {
      input,
      encoding: 'utf8',
      maxBuffer: 1 << 28,
      stdio: ['pipe', 'pipe', 'pipe']
    });
  ch(['--multiquery'], clickhouseDDL('N'));
  const unique = [...new Map(ready.map(r => [r.sql, r])).values()];
  // EXPLAIN analyse sans exécuter ; une requête paramétrée ({nom:Type}) n’a pas de valeur ici
  const plain = unique.filter(r => !/\{\w+:\w/.test(r.sql));
  for (let i = 0; i < plain.length; i += 200) {
    const batch = plain.slice(i, i + 200);
    const script = batch.map((r, j) => `SELECT 'debut ${j}';\nEXPLAIN QUERY TREE ${r.sql};`).join('\n');
    let err = '';
    try {
      execFileSync('sh', ['-c', `"$@" 2>&1`, 'sh', ...CH, '--path', dir, '--multiquery', '--ignore-error'], {
        input: script,
        encoding: 'utf8',
        maxBuffer: 1 << 28
      })
        .split(/^debut (\d+)$/m)
        .forEach((part, k, all) => {
          const m = /Code: (\d+)\. DB::Exception: ([^\n]*)/.exec(part);
          // 62 : syntaxe ; 47 : identifiant inconnu ; 46 : fonction inconnue
          if (k % 2 === 0 && k > 0 && m && ['62', '47', '46'].includes(m[1])) {
            const r = batch[Number(all[k - 1])];
            fault('SQL prêt refusé', 'requête', `${m[1]} ${m[2].replace(/`?\w{12,}`?/g, '…').slice(0, 110)}`, r.input);
          }
        });
    } catch (e) {
      err = String(e.stdout || e.message);
    }
    if (err) fault('banc', 'clickhouse', err.slice(0, 200), '');
  }
  rmSync(dir, { recursive: true, force: true });
  console.log(`${plain.length} requêtes prêtes analysées par ClickHouse`);
}

console.log(
  `graine ${SEED}, ${N} entrées en ${Math.round((Date.now() - t0) / 1000)} s : ${Object.entries(count)
    .map(([k, v]) => `${k} ${v}`)
    .join(', ')}`
);
for (const [key, f] of [...faults].sort((a, b) => b[1].n - a[1].n).slice(0, 40))
  console.log(`✗ ${key} — ${f.n} fois\n    ${f.input.slice(0, 600).replace(/\n/g, '\\n')}`);
console.log(faults.size ? `\n${faults.size} faute(s).` : '\nAucune faute.');
process.exit(faults.size ? 1 : 0);
