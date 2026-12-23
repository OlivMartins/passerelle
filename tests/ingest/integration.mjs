#!/usr/bin/env node
/*
 * Joue les tests de pipeline d’un data stream des intégrations Elastic (entrées .log ou .json, attendus
 * *-expected.json produits par Elasticsearch) dans la traduction Vector, et compare champ par champ.
 * Les champs déclarés dynamic_fields sont ignorés, comme le fait elastic-package.
 *
 *   ELASTIC_INTEGRATIONS=… node tests/ingest/integration.mjs packages/nginx/data_stream/access [--notes]
 *   ELASTIC_INTEGRATIONS=… node tests/ingest/integration.mjs --tous     les flux d’integrations.txt et leur nombre attendu
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { E, INTEGRATIONS, needs, play, flat, pipelineInputs } from './commun.mjs';

needs('ELASTIC_INTEGRATIONS', INTEGRATIONS);
const [ds, ...flags] = process.argv.slice(2);
if (ds === '--tous') {
  const flux = readFileSync(new URL('./integrations.txt', import.meta.url), 'utf8')
    .split('\n')
    .map(l => /^([a-z]\S*)\s+(\d+)\/(\d+)/.exec(l))
    .filter(Boolean);
  let bad = 0;
  for (const [, name, want, size] of flux) {
    const [pkg, stream] = name.split('/');
    const run = spawnSync(process.execPath, [
      fileURLToPath(import.meta.url),
      join('packages', pkg, 'data_stream', stream)
    ]);
    const out = `${run.stdout}${run.stderr}`;
    const m = /^(\d+)\/(\d+) documents identiques$/m.exec(out);
    const ok = !!m && +m[1] >= +want && m[2] === size;
    if (!ok) bad++;
    console.log(`${ok ? '✓' : '✗'} ${name} : ${m ? m[0] : 'aucun résultat'} (attendu ${want}/${size})`);
    if (!ok) console.log(out);
    else if (+m[1] > +want)
      console.log(`  mieux qu’attendu : écrivez ${m[1]}/${size} dans tests/ingest/integrations.txt`);
  }
  process.exit(bad ? 1 : 0);
}
if (!ds) {
  console.error('usage : node tests/ingest/integration.mjs packages/<paquet>/data_stream/<flux>');
  process.exit(2);
}
const root = join(INTEGRATIONS, ds);
const pdir = join(root, 'elasticsearch', 'ingest_pipeline');
const inputs = pipelineInputs(pdir);
const r = E.translateIngest(inputs, E.DEFAULT_CONFIG);
if (r.error) {
  console.error(`Erreur : ${r.error}`);
  process.exit(1);
}
console.log(
  r.pipelines
    .map(p => `${p.name} : ${p.verdict}, ${p.stats.ok} ok, ${p.stats.approx} approx, ${p.stats.ko} ko`)
    .join('\n')
);
if (flags.includes('--notes'))
  console.log(
    r.notes
      .filter(n => n.level === 'err' || n.level === 'warn')
      .map(n => `  [${n.level}] ${n.title} — ${n.detail}`)
      .join('\n')
  );

const tdir = join(root, '_dev', 'test', 'pipeline');
if (!existsSync(tdir)) {
  console.log('Ce data stream n’a pas de tests de pipeline.');
  process.exit(0);
}
// elastic-package pose les « fields » du test dans chaque document, les clés pointées (input.type) devenant des objets
function expand(o) {
  if (Array.isArray(o)) return o.map(expand);
  if (!o || typeof o !== 'object') return o;
  const out = {};
  for (const [k, v] of Object.entries(o)) {
    const segs = k.split('.');
    let cur = out;
    segs.slice(0, -1).forEach(s => {
      if (!cur[s] || typeof cur[s] !== 'object') cur[s] = {};
      cur = cur[s];
    });
    const last = segs[segs.length - 1];
    cur[last] =
      cur[last] && typeof cur[last] === 'object' && v && typeof v === 'object'
        ? Object.assign(cur[last], expand(v))
        : expand(v);
  }
  return out;
}
// Les « fields » du test sont posés sur le document, objet par objet : event.module ne remplace pas event
function merge(into, fields) {
  for (const [k, v] of Object.entries(fields))
    into[k] =
      v &&
      typeof v === 'object' &&
      !Array.isArray(v) &&
      into[k] &&
      typeof into[k] === 'object' &&
      !Array.isArray(into[k])
        ? merge(into[k], v)
        : v;
  return into;
}
const yml = f => (existsSync(f) ? E.yamlLoad(readFileSync(f, 'utf8')) || {} : {});
const common = yml(join(tdir, 'test-common-config.yml'));
let total = 0,
  same = 0;
const diffs = {};
const files = [];
for (const f of readdirSync(tdir).filter(x => /\.(log|json)$/.test(x) && !/expected|config/.test(x))) {
  const exp = JSON.parse(readFileSync(join(tdir, `${f}-expected.json`), 'utf8')).expected;
  const own = yml(join(tdir, `${f.replace(/\.(log|json)$/, '')}-config.yml`));
  const own2 = yml(join(tdir, `${f}-config.yml`));
  const conf = Object.assign({}, common, own, own2);
  const fields = expand(Object.assign({}, common.fields || {}, own.fields || {}, own2.fields || {}));
  for (const k of Object.keys(fields)) if (fields[k] === null) delete fields[k];
  const dyn = Object.assign({}, common.dynamic_fields || {}, own.dynamic_fields || {}, own2.dynamic_fields || {});
  let docs;
  if (f.endsWith('.json'))
    docs = JSON.parse(readFileSync(join(tdir, f), 'utf8')).events.map(d =>
      merge(d, JSON.parse(JSON.stringify(fields)))
    );
  else {
    // Une ligne par document, ou des événements multilignes selon multiline.first_line_pattern
    const ml =
      conf.multiline && conf.multiline.first_line_pattern ? new RegExp(conf.multiline.first_line_pattern) : null;
    // elastic-package saute les lignes vides, sauf dans un événement multiligne, dont elles font partie
    const text = readFileSync(join(tdir, f), 'utf8').replace(/\r\n/g, '\n');
    const lines = (ml ? text.replace(/\n$/, '') : text).split('\n').filter(l => ml || l.length);
    const msgs = [];
    for (const l of lines) {
      if (ml && msgs.length && !ml.test(l)) msgs[msgs.length - 1] += '\n' + l;
      else msgs.push(l);
    }
    docs = msgs.map(m => Object.assign({ message: m }, JSON.parse(JSON.stringify(fields))));
  }
  // Un document que le pipeline supprime vaut null dans l’attendu
  files.push({ f, exp: exp.filter(Boolean), dyn, docs });
}
// Un seul Vector joue tous les fichiers : il met plusieurs secondes à démarrer sur un grand pipeline. Si le nombre
// de documents produits n’est pas celui attendu, chaque fichier est joué à part, pour situer l’écart.
const all = play(
  r,
  files.flatMap(x => x.docs)
);
let at = 0;
const whole = all.length === files.reduce((n, x) => n + x.exp.length, 0);
for (const { f, exp, dyn, docs } of files) {
  const got = whole ? all.slice(at, (at += exp.length)) : play(r, docs);
  exp.forEach((e, k) => {
    total++;
    const a = flat(e);
    const b = flat(got[k] || {});
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(
      x => !Object.keys(dyn).some(d => x === d || x.startsWith(d + '.'))
    );
    const bad = keys.filter(x => a[x] !== b[x]);
    if (!bad.length) same++;
    for (const x of bad)
      (diffs[x.replace(/\.\d+$/, '')] = diffs[x.replace(/\.\d+$/, '')] || []).push(
        `${f}#${k} : ES ${a[x] === undefined ? 'absent' : a[x]} / Vector ${b[x] === undefined ? 'absent' : b[x]}`
      );
  });
}
console.log(`${same}/${total} documents identiques`);
for (const [k, v] of Object.entries(diffs).sort((x, y) => y[1].length - x[1].length))
  console.log(`  ${k} (${v.length}) : ${v[0].slice(0, 220)}`);
process.exit(same === total ? 0 : 1);
