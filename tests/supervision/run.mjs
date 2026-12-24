#!/usr/bin/env node
/*
 * Les tableaux de bord de examples/supervision : seize tableaux Kibana pour superviser des machines physiques et des
 * machines virtuelles, sur un parc fabriqué (parc.mjs).
 *
 *   node tests/supervision/run.mjs [--require] [--sortie=DOSSIER]
 *
 *   sans rien                    l’export correspond à son script, tout se traduit, tout se dessine, en français et en anglais
 *   CLICKHOUSE_URL               le parc y est écrit, chaque requête s’y exécute
 *   CLICKHOUSE_URL et ES_URL     chaque panneau est joué des deux côtés, et comparé
 *   … KIBANA_URL                 l’export est importé dans Kibana, chaque tableau ouvert et photographié, et les requêtes que
 *                                Kibana envoie comparées à celles que Passerelle reconstruit
 *
 * --sortie : le rapport avant / après, celui de ClickHouse seul, et les images. --require : échec si ClickHouse ou
 * Elasticsearch manque.
 */
import '../francais.mjs';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parc, versClickHouse, versElasticsearch } from '../../examples/supervision/parc.mjs';
import * as E from '../../src/engine/index.js';
import { boardRun, boardSummary } from '../../src/node/boards.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const rd = p => readFileSync(join(ROOT, p), 'utf8');
const opt = n => (process.argv.find(a => a.startsWith(`--${n}=`)) || '').slice(n.length + 3);
const need = process.argv.includes('--require');
const url = v => (process.env[v] || '').replace(/\/+$/, '');
const [CH, ES, KB] = ['CLICKHOUSE_URL', 'ES_URL', 'KIBANA_URL'].map(url);
const OUT = opt('sortie') || (KB ? 'supervision-sortie' : '');
let failed = 0;
const check = (ok, name, detail) => {
  console.log(`${ok ? '✓' : '✗'} ${name}${ok || detail === undefined ? '' : ` — ${detail}`}`);
  if (!ok) failed++;
};
const cfg = E.mergeConfig(E.DEFAULT_CONFIG, E.parseYAMLConfig(rd('examples/supervision/passerelle.yaml')));
const panelsOf = b => b.groups.flatMap(g => g.panels);

/* ---------- Lecture et dessin ---------- */
console.log('A. Traduction et rendu');
try {
  execFileSync(process.execPath, [join(ROOT, 'scripts/supervision.mjs'), '--check'], { stdio: 'pipe' });
  check(true, 'l’export correspond à scripts/supervision.mjs');
} catch (e) {
  check(false, 'l’export correspond à scripts/supervision.mjs', String(e.stderr).trim());
}
{
  // Une colonne de la table, une ligne du profil : la configuration ne peut pas parler d’une autre table
  const table = [...rd('examples/supervision/table.sql').matchAll(/^ {4}`?([\w.]+)`? \S/gm)].map(m => m[1]);
  const profile = Object.keys(cfg.clickhouse.tables['metrics.systeme'].columns);
  check(table.join() === profile.join(), 'table.sql et passerelle.yaml ont les mêmes colonnes');
  const model = Object.keys(
    JSON.parse(rd('examples/supervision/modele-elasticsearch.json')).template.mappings.properties
  );
  check(
    model
      .map(f => (f === '@timestamp' ? 'timestamp' : f))
      .sort()
      .join() === table.slice().sort().join(),
    'le modèle d’index d’Elasticsearch aussi'
  );
}
const read = file => {
  const text = rd(`examples/supervision/${file}`);
  const inv = E.kibanaInventory([text], cfg, { names: [file] });
  const boards = inv.entries
    .filter(e => e.type === 'dashboard')
    .map(e => E.kibanaBoard([text], cfg, { key: e.key, names: [file], seconds: 86400 }));
  return { text, inv, boards };
};
const FR = read('tableaux.ndjson');
for (const [file, { inv, boards }] of [
  ['tableaux.ndjson', FR],
  ['tableaux.en.ndjson', read('tableaux.en.ndjson')]
]) {
  const bad = inv.entries.filter(e => e.verdict === 'todo' || e.verdict === 'unrecognized');
  check(!bad.length, `${file} : rien à reprendre`, bad.map(e => e.title).join(', '));
  const lens = boards.flatMap(b => panelsOf(b).filter(p => p.chart !== 'text'));
  check(
    boards.length === 16 && lens.length === 140,
    `${file} : 16 tableaux, 140 panneaux`,
    `${boards.length}, ${lens.length}`
  );
  const wrong = [];
  for (const b of boards)
    for (const width of [370, 1180])
      if (
        /NaN|undefined|Infinity|bd-broken/.test(E.boardGrid(b, { width, data: p => E.boardSample(b, p, Date.now()) }))
      )
        wrong.push(`${b.title} (${width})`);
  check(!wrong.length, `${file} : dessiné en grand et en petit, sans coordonnée illisible`, wrong.join(', '));
}
const french = /[àâçéèêëîïôûùœ]|\b(machine|disque|mémoire|charge|réseau)\b/i;
const left = panelsOf({ groups: read('tableaux.en.ndjson').boards.flatMap(b => b.groups) })
  .flatMap(p => [
    p.title,
    p.text,
    ...p.queries.flatMap(q => (q.shape ? [...q.shape.dims, ...q.shape.values].map(x => x.label) : []))
  ])
  .filter(t => t && french.test(t));
check(!left.length, 'l’export anglais ne garde aucun texte français', [...new Set(left)].join(', '));

if (!CH || !ES) {
  console.log(
    `  ${CH ? 'ES_URL' : 'CLICKHOUSE_URL'} absent : ${CH ? 'aucune comparaison' : 'les requêtes ne sont pas jouées'}`
  );
  if (need) failed++;
}
if (CH) await play();
console.log(failed ? `\n${failed} échec(s)` : '\nTout passe');
process.exit(failed ? 1 : 0);

/* ---------- Sur les moteurs ---------- */
async function play() {
  console.log(`B. Sur ClickHouse${ES ? ' et Elasticsearch' : ''}`);
  const to = Math.floor(Date.now() / 60000) * 60000;
  const win = { from: to - 864e5, to, now: to };
  const docs = () => parc({ fin: to });
  const n = await versClickHouse(CH, docs());
  const json = { 'content-type': 'application/json' };
  if (ES) check((await versElasticsearch(ES, docs())) === n, `${n} mesures, les mêmes des deux côtés`);
  const version = async (u, pick) => pick(await (await fetch(u)).text());
  const engines = {
    ...(ES && { Elasticsearch: await version(ES, t => JSON.parse(t).version.number) }),
    ClickHouse: (await version(`${CH}/?query=SELECT%20version()`, t => t)).trim()
  };
  const ask = async (path, body) => {
    const r = await fetch(`${ES}${path}`, { method: 'POST', headers: json, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  const io = {
    search: ES ? (index, dsl) => ask(`/${encodeURIComponent(index)}/_search?ignore_unavailable=true`, dsl) : null,
    esql: ES ? body => ask('/_query', body) : null,
    sql: async s => {
      const q = 'readonly=1&output_format_json_quote_64bit_integers=0&date_time_output_format=iso';
      const r = await fetch(`${CH}/?${q}`, { method: 'POST', body: `${s}\nFORMAT JSON` });
      const text = await r.text();
      return r.ok ? { rows: JSON.parse(text).data } : { error: text.slice(0, 600) };
    }
  };
  const total = { panels: 0, loose: 0 };
  for (const b of FR.boards) {
    b.results = await boardRun(b, cfg, win, io);
    const states = panelsOf(b)
      .filter(p => p.chart !== 'text')
      .map(p => [p, b.results[p.key]]);
    // Un centile est estimé des deux côtés : « sans conclusion » quand le même calcul exact, lui, tombe juste
    const near = r => !!ES && r.state === 'inconclusive' && /quantilesExactInclusive/.test(r.reason);
    const good = r => (ES ? r.state === 'identical' || near(r) : !r.queries.some(q => q.ch_error));
    const bad = states.filter(([, r]) => !good(r));
    const loose = states.filter(([, r]) => near(r));
    total.panels += states.length;
    total.loose += loose.length;
    check(
      !bad.length,
      `${b.title} : ${states.length - bad.length - loose.length}/${states.length} panneaux ${ES ? 'identiques' : 'joués'}${loose.length ? `, ${loose.length} centile(s) estimé(s) autrement : ${loose.map(([p]) => p.title).join(', ')}` : ''}`,
      bad
        .map(
          ([p, r]) =>
            `\n    ${p.title} : ${r.state || 'erreur'} ${[r.reason, ...(r.diffs || []), ...r.queries.map(q => q.ch_error)].filter(Boolean).join(' ; ')}`
        )
        .join('')
    );
    const empty = states.filter(([, r]) => r.queries.some(q => q.ch && !q.ch.length));
    check(!empty.length, `${b.title} : aucun panneau vide`, empty.map(([p]) => p.title).join(', '));
  }
  if (ES)
    check(
      total.loose <= 4,
      `${total.panels - total.loose} panneaux identiques sur ${total.panels}, ${total.loose} centiles estimés autrement`
    );
  const report = es => {
    const boards = FR.boards.map(b => ({
      ...b,
      results: es
        ? b.results
        : Object.fromEntries(
            Object.entries(b.results).map(([k, r]) => [
              k,
              { queries: r.queries.map(({ ch, ch_error }) => ({ ch, ch_error })) }
            ])
          )
    }));
    return E.boardReportHTML({
      kind: 'dashboards',
      generated_at: new Date(to).toISOString(),
      passerelle: JSON.parse(rd('package.json')).version,
      engines: es ? engines : { ClickHouse: engines.ClickHouse },
      window: { from: new Date(win.from).toISOString(), to: new Date(win.to).toISOString() },
      notes: [],
      summary: boardSummary(boards),
      boards
    });
  };
  if (OUT) {
    mkdirSync(OUT, { recursive: true });
    writeFileSync(join(OUT, 'clickhouse.html'), report(false));
    if (ES) writeFileSync(join(OUT, 'avant-apres.html'), report(true));
  }
  check(!/class="bd-none bd-broken"/.test(report(!!ES)), 'aucun panneau impossible à dessiner');
  if (KB) await look(win);
}

/* ---------- Dans un vrai Kibana ---------- */
async function look(win) {
  console.log('C. Dans Kibana');
  const { importer, rapprocher, visiter } = await import('../elastic/navigateur.mjs');
  const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM || import.meta.url)('playwright');
  const r = await importer(KB, FR.text.trim().split('\n'));
  check(
    r.ok && !r.bad.length && r.count === 17,
    'l’export s’importe sans refus',
    `${r.count} objets, ${r.bad.slice(0, 5).join(' ; ')}`
  );
  const browser = await chromium.launch();
  const all = { asked: 0, same: 0 };
  for (const b of FR.boards) {
    const rows = Math.max(...panelsOf(b).map(p => p.grid.y + p.grid.h));
    const page = await browser.newPage({
      viewport: { width: 1500, height: Math.min(4000, rows * 28 + 80) },
      locale: 'fr-FR',
      timezoneId: 'UTC'
    });
    const name = b.key.replace(/^dashboard:/, '');
    const seen = await visiter(page, KB, b, win, join(OUT, `${name}.kibana.jpg`), { quality: 88 });
    // Rien de demandé : le tableau ne s’est pas ouvert. La page dit pourquoi
    if (!seen.length)
      check(
        false,
        `${b.title} : s’ouvre dans Kibana`,
        await page.evaluate(() => `${location.href}\n    ${document.body.innerText.replace(/\s+/g, ' ').slice(0, 900)}`)
      );
    // Un panneau que Kibana ne sait pas dessiner montre une erreur à la place du graphique
    const errors = await page.evaluate(() =>
      [
        ...document.querySelectorAll(
          '[data-test-subj="embeddableStackError"],[data-test-subj="embeddableError"],[data-test-subj*="lens-failure"],[data-test-subj="expression-renderer-error"],[data-test-subj="lens-message-list-error"],.embPanel__error'
        )
      ].map(e => `${(e.closest('.embPanel, [data-test-embeddable-id]') || e).textContent}`.slice(0, 260))
    );
    check(!errors.length, `${b.title} : Kibana dessine chaque panneau`, errors.join(' | '));
    const q = rapprocher(b, seen, win);
    all.asked += q.asked;
    all.same += q.same.length;
    check(
      !q.missing.length,
      `${b.title} : ${q.same.length}/${q.asked} requêtes sont exactement celles de Kibana`,
      q.missing
        .slice(0, 3)
        .map(([c, t]) => `\n    − ${t[0]} : ${c.slice(0, 700)}`)
        .concat(q.extra.slice(0, 3).map(c => `\n    + ${c.slice(0, 700)}`))
        .join('')
    );
    await page.close();
  }
  console.log(`  ${all.same}/${all.asked} requêtes identiques à celles de Kibana`);
  const page = await browser.newPage({ viewport: { width: 1240, height: 900 } });
  await page.goto(pathToFileURL(resolve(OUT, 'clickhouse.html')).href);
  const list = await page.$$('main > section');
  for (const [i, b] of FR.boards.entries())
    if (list[i]) await list[i].screenshot({ path: join(OUT, `${b.key.replace(/^dashboard:/, '')}.passerelle.png`) });
  await browser.close();
}
