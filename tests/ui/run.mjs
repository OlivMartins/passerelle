#!/usr/bin/env node
/*
 * Test de l’interface dans un vrai navigateur (Chromium, Playwright) : la page assemblée s’ouvre sans erreur, chaque
 * section traduit son exemple et affiche un verdict, les onglets s’ouvrent.
 *
 *   npm run build:ui && npm run test:ui
 *
 * Playwright n’est pas une dépendance du projet : en CI, il est installé à part (voir .github/workflows/ci.yml).
 * Ailleurs, PLAYWRIGHT_FROM désigne un dossier où « playwright » se résout, et PLAYWRIGHT_CHANNEL=chrome lance le Chrome
 * du poste à la place du Chromium de Playwright.
 */
import '../francais.mjs';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { bundleServer } from '../../scripts/bundle.mjs';
import { fakeModel } from '../aihelp/fake-model.mjs';
import { boardFixture } from '../boards/fixture.mjs';
import { exportKibana } from '../charge/export.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const page_ = join(ROOT, 'dist', 'passerelle.html');
if (!existsSync(page_)) {
  console.error('dist/passerelle.html absent : lancez npm run build:ui');
  process.exit(2);
}
let chromium;
try {
  ({ chromium } = createRequire(join(process.env.PLAYWRIGHT_FROM || ROOT, '/'))('playwright'));
} catch (e) {
  console.error('Playwright introuvable (npm install --no-save playwright, ou PLAYWRIGHT_FROM) :', e.message);
  process.exit(2);
}

// axe-core s’installe à côté de Playwright (voir la CI) ; il est lu, puis exécuté dans la page
let AXE;
try {
  AXE = readFileSync(
    createRequire(join(process.env.PLAYWRIGHT_FROM || ROOT, '/')).resolve('axe-core/axe.min.js'),
    'utf8'
  );
} catch (e) {
  console.error('axe-core introuvable (npm install --no-save axe-core, ou PLAYWRIGHT_FROM) :', e.message);
  process.exit(2);
}

let failed = 0;
const check = (ok, name, detail) => {
  console.log(`${ok ? '✓' : '✗'} ${name}${ok ? '' : ` — ${detail}`}`);
  if (!ok) failed++;
};

// PLAYWRIGHT_CHANNEL=chrome : le Chrome installé sur le poste, quand le Chromium de Playwright n’est pas téléchargeable
const browser = await chromium.launch(
  process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}
);
const p = await browser.newPage({ locale: 'fr-FR', viewport: { width: 1400, height: 900 } });
const errs = [];
p.on('pageerror', e => errs.push(`pageerror ${e.message}`));
p.on('console', m => {
  if (m.type() === 'error') errs.push(`console ${m.text()}`);
});
await p.goto(`file://${page_}`);

const text = async sel => (await p.locator(sel).first().innerText()).replace(/\s+/g, ' ');
// Kibana a son entrée dans le menu : vrai quand c’est elle qui est ouverte
const onKibana = async pg =>
  (await pg.locator('.nav-item[data-view="kibana"]').getAttribute('aria-current')) === 'page';
const VERDICT = /(Prête|À vérifier|À reprendre|Non reconnue)/;

await p.click('[data-view="dsl"]');
await p.waitForTimeout(400);
{
  const v = await text('#view-dsl [data-role="verdict"]');
  check(
    VERDICT.test(v) && /Sur les 24 dernières heures/.test(v),
    'section dsl : verdict et phrase de synthèse',
    v.slice(0, 160)
  );
}
// Logs : juste sous Requêtes, un échantillon de journal devient un pipeline VRL
{
  const nav = (await p.locator('.rail .nav').first().locator('.nav-item').allInnerTexts()).map(s =>
    s.split('\n')[0].trim()
  );
  check(
    nav.join('|') === 'Accueil|Requêtes|Kibana|Logs|Ingestion|Autres',
    'navigation : un mot par section, « Accueil » en tête, « Logs » juste sous « Requêtes »',
    nav.join(' | ')
  );
}
await p.click('[data-view="logs"]');
await p.waitForTimeout(400);
{
  const v = await text('#view-logs [data-role="verdict"]');
  check(
    /Prête/.test(v) && /Journal d’accès HTTP/.test(v) && /des événements reconnus/.test(v),
    'log vers Vector : l’exemple nginx est reconnu, prêt',
    v.slice(0, 200)
  );
  const vrl = await text('#view-logs [data-role="out"]');
  check(
    /parse_regex\(ligne/.test(vrl) && /attributes\."http\.response\.status_code"/.test(vrl),
    'log vers Vector : le VRL en OpenTelemetry',
    vrl.slice(0, 120)
  );
}
for (const [tab, must] of [
  ['fields', /http\.request\.method/],
  ['preview', /"client\.address": "203\.0\.113\.10"/],
  ['config', /tests:/],
  ['notes', /Format détecté/],
  ['validate', /vector test/]
]) {
  await p.click(`#view-logs [data-tab="${tab}"]`);
  await p.waitForTimeout(150);
  const t = await text('#view-logs [data-role="out"]');
  check(must.test(t), `log vers Vector : onglet ${tab}`, t.slice(0, 160));
}
await p.click('#view-logs [data-conv="ecs"]');
await p.selectOption('#view-logs [data-act="example"]', '1');
await p.click('#view-logs [data-tab="preview"]');
await p.waitForTimeout(400);
{
  const t = await text('#view-logs [data-role="out"]');
  check(
    /"error": \{/.test(t) && /java\.lang\.IllegalStateException/.test(t) && /"@timestamp"/.test(t),
    'log vers Vector : ECS, trace de pile Java rattachée à son événement',
    t.slice(0, 200)
  );
  await p.click('#view-logs [data-conv="otel"]');
}
// Ingestion : deux traducteurs de pipelines (Elasticsearch, Logstash) derrière un sélecteur, comme « Autres sources »
await p.click('[data-view="ingest"]');
await p.waitForTimeout(400);
{
  const seg = (await p.locator('#view-ingest [data-role="ingest-seg"] button').allInnerTexts()).map(s => s.trim());
  check(
    seg.join('|') === 'Elasticsearch|Logstash',
    'ingestion : le sélecteur propose Elasticsearch puis Logstash',
    seg.join(' | ')
  );
  const pressed = await p.locator('#view-ingest [data-ingest="ingest"]').getAttribute('aria-pressed');
  const esShown = await p.locator('#bench-ingest').isVisible();
  const lsShown = await p.locator('#bench-ls').isVisible();
  check(
    pressed === 'true' && esShown && !lsShown,
    'ingestion : Elasticsearch ouvert par défaut, le banc Logstash caché',
    `${pressed} ${esShown} ${lsShown}`
  );
  const v = await text('#bench-ingest [data-role="verdict"]');
  check(
    VERDICT.test(v) && /pipeline traduit en VRL/.test(v),
    'ingestion, Elasticsearch : verdict et phrase de synthèse',
    v.slice(0, 160)
  );
}
for (const [tab, must] of [
  ['flow', /Source logstash/],
  ['notes', /uri_parts/],
  ['validate', /vector validate/]
]) {
  await p.click(`#bench-ingest [data-tab="${tab}"]`);
  await p.waitForTimeout(150);
  const t = await text('#bench-ingest [data-role="out"]');
  check(must.test(t), `ingestion, onglet ${tab}`, t.slice(0, 160));
}
// Logstash : l'ancienne section « Pipelines », son banc, ses exemples et sa topologie
await p.click('#view-ingest [data-ingest="ls"]');
await p.waitForTimeout(500);
{
  const pressed = await p.locator('#view-ingest [data-ingest="ls"]').getAttribute('aria-pressed');
  const lsShown = await p.locator('#bench-ls').isVisible();
  const esShown = await p.locator('#bench-ingest').isVisible();
  check(
    pressed === 'true' && lsShown && !esShown,
    'ingestion, Logstash : son banc remplace celui d’Elasticsearch',
    `${pressed} ${lsShown} ${esShown}`
  );
  const v = await text('#bench-ls [data-role="verdict"]');
  check(
    VERDICT.test(v) && /Lit nginx-raw/.test(v),
    'ingestion, Logstash : verdict et phrase de synthèse',
    v.slice(0, 160)
  );
  const ex = (await p.locator('#view-ingest [data-act="example"] option').allInnerTexts()).join(' | ');
  const exEs = await p.locator('#view-ingest [data-act="example"] option').count();
  check(
    exEs >= 2 && !/^Charger un exemple$/.test(ex),
    'ingestion, Logstash : le menu d’exemples propose des pipelines Logstash',
    ex
  );
  await p.click('#bench-ls [data-tab="flow"]');
  await p.waitForTimeout(300);
  const edges = await p.locator('#bench-ls .flow svg.edges path').count();
  const nodes = await p.locator('#bench-ls .flow .node').count();
  check(nodes >= 3 && edges >= 2, 'ingestion, Logstash : la topologie se dessine', `${nodes} nœuds, ${edges} liens`);
  const accept = await p.locator('#view-ingest [data-role="file"]').getAttribute('accept');
  check(/\.conf/.test(accept), 'ingestion, Logstash : le sélecteur de fichiers attend des .conf', accept);
  // AI help : le filtre ruby de batch.conf est un trou, souligné dans la configuration et compté dans le bandeau
  await p.selectOption('#view-ingest [data-act="example"]', '2');
  await p.waitForTimeout(400);
  await p.click('#bench-ls [data-tab="config"]');
  await p.waitForTimeout(200);
  const holes = await p.locator('#bench-ls [data-role="out"] .hole').count();
  const tag = holes ? await text('#bench-ls [data-role="out"] .hole') : '';
  const title = holes ? await p.locator('#bench-ls [data-role="out"] .hole').first().getAttribute('title') : '';
  const count = await text('#bench-ls [data-role="verdict"]');
  check(
    holes === 1 && /À TRADUIRE : filtre ruby.*✦ AI help/.test(tag) && /VRL/.test(title) && /✦ AI help 1/.test(count),
    'AI help : le trou du filtre ruby est souligné (raison au survol) et compté dans le bandeau',
    `${holes} ${tag.slice(0, 120)} ${title} ${count.slice(0, 160)}`
  );
  await p.selectOption('#view-ingest [data-act="example"]', '0');
  await p.waitForTimeout(300);
}

// Navigation : une icône et un mot par entrée, le détail dans l’infobulle ; API et architecture sous « Docs »
{
  const navItems = await p.locator('.nav-item').count();
  const lsNav = await p.locator('[data-view="ls"]').count();
  const archNav = await p.locator('.nav-item[data-view="arch"]').count();
  const smalls = await p.locator('.rail small').count();
  check(
    navItems === 8 && lsNav === 0 && archNav === 0 && smalls === 0,
    'navigation : 8 entrées d’un mot, sans sous-titre ; ni Logstash, ni Architecture à part',
    `${navItems} entrées, ${lsNav} Logstash, ${archNav} Architecture, ${smalls} sous-titres`
  );
  const tipIngest = await p.locator('[data-view="ingest"]').getAttribute('title');
  check(
    /Logstash et Elasticsearch/.test(tipIngest),
    'navigation : l’infobulle d’« Ingestion » annonce Logstash et Elasticsearch',
    tipIngest
  );
  const tip = await p.locator('[data-view="tools"]').getAttribute('title');
  check(/^Grafana, Watcher/.test(tip), 'navigation : l’infobulle d’« Autres » nomme ses outils', tip);
  // Les en-têtes de section se limitent au titre
  const paras = await p.locator('.view-head > div > p:not([data-role])').count();
  check(paras === 0, 'sections : un titre, sans paragraphe d’explication', String(paras));
  // Docs : l’architecture s’ouvre depuis le sélecteur, « Docs » reste l’entrée active
  await p.click('[data-view="api"]');
  await p.waitForTimeout(200);
  await p.click('#view-api [data-doc="arch"]');
  await p.waitForTimeout(200);
  const cur = await p.locator('.nav-item[aria-current="page"]').getAttribute('data-view');
  const hash = await p.evaluate(() => location.hash);
  check(
    (await p.locator('#view-arch').isVisible()) && cur === 'api' && hash === '#arch',
    'Docs : le sélecteur ouvre l’architecture, « Docs » reste actif',
    `${cur} ${hash}`
  );
  // Thème : une icône, le mode dans l’infobulle
  const t0 = await p.locator('#theme-btn').getAttribute('title');
  await p.click('#theme-btn');
  const t1 = await p.locator('#theme-btn').getAttribute('title');
  await p.click('#theme-btn');
  await p.click('#theme-btn');
  check(
    t0 === 'Thème : automatique' && t1 === 'Thème : clair' && !(await p.locator('#theme-btn').innerText()).trim(),
    'thème : un bouton icône, le mode dans l’infobulle',
    `${t0} → ${t1}`
  );
  await p.click('[data-view="dsl"]');
  await p.waitForTimeout(200);
}

// Kibana : l’exemple s’ouvre, chaque panneau montre son SQL et sa requête DSL reconstituée
await p.click('.nav-item[data-view="kibana"]');
await p.waitForTimeout(500);
{
  check(
    (await text('#view-tools h1')) === 'Tableaux de bord Kibana' &&
      !(await p.locator('#view-tools [data-role="tool-seg"]').isVisible()) &&
      (await p.evaluate(() => location.hash)) === '#kibana',
    'Kibana : une entrée du menu, son titre, son adresse',
    await text('#view-tools h1')
  );
  const shown = await p.locator('#kb').isVisible();
  const generic = await p.locator('#tools-bench').isVisible();
  const pressed = await onKibana(p);
  check(shown && !generic && pressed, 'Kibana : son propre banc', `${shown} ${generic} ${pressed}`);
  const v = await text('#kb [data-role="verdict"]');
  // Le rendu d’abord : la grille de Kibana, un graphique par panneau, l’origine des données dite en toutes lettres
  const board = await p.evaluate(() => ({
    cards: document.querySelectorAll('#kb .bd-card').length,
    svg: document.querySelectorAll('#kb .bd-svg').length,
    bad: [...document.querySelectorAll('#kb .bd-svg *')].filter(n =>
      [...n.attributes].some(a => /NaN|undefined|Infinity/.test(a.value))
    ).length,
    src: document.querySelector('#kb .bd-src').textContent,
    over: [...document.querySelectorAll('#kb .bd-card')].filter(c => c.scrollWidth > c.clientWidth + 1).length
  }));
  check(
    board.cards === 11 && board.svg === 6 && !board.bad && !board.over && /^Données fictives/.test(board.src),
    'kibana, rendu : onze panneaux, six graphiques, données fictives annoncées',
    JSON.stringify(board)
  );
  await p.hover('#kb .bd-hit >> nth=5');
  const tip = await p.locator('.bd-tip').innerText();
  check(/service-a/.test(tip) && /\d/.test(tip), 'kibana, rendu : l’infobulle donne la valeur de chaque série', tip);
  await p.click('#kb [data-bd-table] >> nth=0');
  check(
    (await p.locator('#kb .bd-card >> nth=0').locator('table').count()) === 1,
    'kibana, rendu : un graphique se lit aussi en tableau'
  );
  await p.click('#kb [data-bd-table] >> nth=0');
  // Un rapport « verify dashboards » : mêmes panneaux, avant et après ; un autre JSON est refusé
  const dir = mkdtempSync(join(tmpdir(), 'passerelle-rendu-'));
  const rep = join(dir, 'rapport.json');
  const exK = f => readFileSync(join(ROOT, 'examples', 'kibana', f), 'utf8');
  writeFileSync(rep, JSON.stringify(boardFixture(exK('supervision_web.ndjson'), exK('passerelle.yaml'))));
  await p.setInputFiles('#kb-data', rep);
  await p.waitForTimeout(200);
  const duo = await p.evaluate(() => ({
    noms: [...document.querySelectorAll('#kb .bd-card:first-child .bd-h')].map(h => h.textContent).join(),
    states: document.querySelectorAll('#kb .bd-identical').length,
    src: document.querySelector('#kb .bd-src').textContent
  }));
  check(
    duo.noms === 'Elasticsearch,ClickHouse' && duo.states === 1 && !/fictives/.test(duo.src),
    'kibana, rendu : rapport chargé, Elasticsearch et ClickHouse côte à côte',
    JSON.stringify(duo)
  );
  await p.setInputFiles('#kb-data', join(ROOT, 'examples', 'dsl', 'erreurs_5xx.json'));
  await p.waitForTimeout(150);
  check(/non reconnu/.test(await text('#toast')), 'kibana, rendu : un JSON quelconque est refusé, avec ce qu’il faut');
  await p.click('#kb [data-bd="drop"]');
  rmSync(dir, { recursive: true, force: true });
  // Le titre d’un panneau ouvre sa requête
  await p.click('#kb .bd-title:has-text("Requêtes par service")');
  await p.waitForTimeout(150);
  check(
    /toStartOfInterval/.test(await text('#kb [data-role="out"]')),
    'kibana, rendu : le titre d’un panneau ouvre son SQL'
  );
  await p.click('#kb .kb-row.dash');
  await p.click('#kb [data-tab="sql"]');
  await p.waitForTimeout(150);
  const o = await text('#kb [data-role="out"]');
  check(
    VERDICT.test(v) &&
      /11 panneaux, 1[45] requêtes SQL/.test(v) &&
      /Filtre commun/.test(o) &&
      /Requêtes par service/.test(o),
    'kibana : tableau de bord et requêtes de ses panneaux',
    `${v.slice(0, 120)} || ${o.slice(0, 120)}`
  );
  await p.click('#kb .kb-row:has-text("Débit sortant par hôte")');
  await p.waitForTimeout(200);
  const o2 = await text('#kb [data-role="out"]');
  check(
    /Octets par tranche/.test(o2) &&
      /Taux d’erreur/.test(o2) &&
      /FROM logs\.events/.test(o2) &&
      !/Filtre commun/.test(o2),
    'kibana : SQL d’un panneau',
    o2.slice(0, 160)
  );
  for (const [tab, must] of [
    ['dsl', /GET logs-web-\*\/_search/],
    ['notes', /Intervalle automatique/],
    ['anatomy', /Supervision du site web/]
  ]) {
    await p.click(`#kb [data-tab="${tab}"]`);
    await p.waitForTimeout(150);
    const t = await text('#kb [data-role="out"]');
    check(must.test(t), `kibana, onglet ${tab}`, t.slice(0, 160));
  }
  // Le menu d’exemples de l’en-tête sert le banc Kibana ; passer à un autre outil le remplace, et revenir garde la sélection
  const ex = (await p.locator('#view-tools [data-act="example"] option').allInnerTexts()).map(s => s.trim());
  check(
    ex.length > 1 && /supervision/i.test(ex.join(' ')),
    'kibana : le menu d’exemples de l’en-tête propose ceux de Kibana',
    ex.join(' | ')
  );
  await p.click('.nav-item[data-view="tools"]');
  await p.click('#view-tools [data-tool="grafana"]');
  await p.waitForTimeout(300);
  const exG = (await p.locator('#view-tools [data-act="example"] option').allInnerTexts()).join(' | ');
  const switched = !(await p.locator('#kb').isVisible()) && (await p.locator('#tools-bench').isVisible());
  check(
    switched && exG !== ex.join(' | '),
    'autres sources : Grafana remplace le banc Kibana et ses exemples',
    `${switched} ${exG}`
  );
  await p.click('.nav-item[data-view="kibana"]');
  await p.waitForTimeout(300);
  const kept = await p.locator('#kb .kb-row[aria-selected="true"]').first().innerText();
  check(
    /Débit sortant par hôte/.test(kept) && (await p.locator('#kb').isVisible()),
    'autres sources : retour à Kibana, objet choisi conservé',
    kept
  );
  await p.click('#kb .kb-row.overview');
  await p.click('#kb [data-tab="synth"]');
  await p.waitForTimeout(150);
  const t = await text('#kb [data-role="out"]');
  check(/Synthèse/.test(t) && /Type\s*Objets/.test(t), 'kibana : vue d’ensemble', t.slice(0, 160));
  // Le rapport sans données : un fichier, sans titre ni nom de champ
  const [sent] = await Promise.all([p.waitForEvent('download'), p.click('#kb [data-kb-share]')]);
  const share = JSON.parse(readFileSync(await sent.path(), 'utf8'));
  check(
    sent.suggestedFilename() === 'a-partager.json' &&
      share.items.length > 0 &&
      share.removed_words === 0 &&
      !/service\.name|Supervision|http\.response/.test(JSON.stringify(share)),
    'kibana : le rapport sans données se télécharge',
    JSON.stringify(share).slice(0, 300)
  );
  // Un export ouvert par le sélecteur de fichiers de l’en-tête remplace l’exemple ; le filtre réduit l’arbre
  await p.setInputFiles('#view-tools [data-role="file"]', join(ROOT, 'examples', 'kibana', 'regles_detection.ndjson'));
  await p.waitForTimeout(400);
  const all = await text('#kb [data-role="tree"]');
  const fname = await text('#kb [data-role="fname"]');
  await p.fill('#kb [data-role="filter"]', 'rafale');
  await p.waitForTimeout(150);
  const tree = await text('#kb [data-role="tree"]');
  check(
    /regles_detection\.ndjson/.test(fname) &&
      /Accès à l’administration/.test(all) &&
      !/Supervision du site web/.test(all) &&
      /Connexions refusées en rafale/.test(tree) &&
      !/Accès à l’administration/.test(tree),
    'kibana : fichier ouvert et filtre',
    `${fname} || ${all.slice(0, 120)} || ${tree.slice(0, 120)}`
  );
  // Un second export s’ajoute au premier (une puce par fichier, les objets sont réunis)
  await p.fill('#kb [data-role="filter"]', '');
  await p.setInputFiles('#view-tools [data-role="file"]', join(ROOT, 'examples', 'kibana', 'supervision_web.ndjson'));
  await p.waitForTimeout(400);
  const chips = await p.locator('#kb .file-chip').count();
  const both = await text('#kb [data-role="tree"]');
  await p.click('#kb .kb-row.overview');
  await p.waitForTimeout(150);
  const kbCount = await text('#kb [data-role="verdict"]');
  check(
    /✦ AI help [1-9]/.test(kbCount),
    'AI help : Kibana, la vue d’ensemble compte les blocages des deux exports',
    kbCount.slice(0, 200)
  );
  check(
    chips === 2 && /Accès à l’administration/.test(both) && /Supervision du site web/.test(both),
    'kibana : un second export s’ajoute au premier',
    `${chips} puces || ${both.slice(0, 120)}`
  );
  // Un tableau à seuils : ses tuiles et ses jauges, sans rien prendre aux styles de la page
  await p.setInputFiles('#view-tools [data-role="file"]', join(ROOT, 'examples', 'supervision', 'tableaux.ndjson'));
  await p.waitForTimeout(1500);
  await p.click('#kb .kb-row:has-text("SRE · Détail d’une machine")');
  await p.waitForTimeout(500);
  const look = await p.evaluate(() => ({
    bar: document.querySelector('#kb .bd-bar').getBoundingClientRect().height,
    gauges: document.querySelectorAll('#kb .bd-gauges .bd-track').length,
    refs: document.querySelectorAll('#kb .bd-ref').length,
    broken: document.querySelectorAll('#kb .bd-broken').length,
    // Un titre sur deux lignes ne pousse ni tuile ni jauge hors de son cadre
    cut: [...document.querySelectorAll('#kb .bd-tile, #kb .bd-gauges svg')].filter(
      x => x.getBoundingClientRect().bottom > x.closest('.bd-body').getBoundingClientRect().bottom + 1
    ).length
  }));
  check(
    look.bar >= 28 && look.gauges === 5 && look.refs >= 2 && !look.broken && !look.cut,
    'kibana : jauges et seuils dessinés, la barre du rendu garde sa hauteur',
    JSON.stringify(look)
  );
  // Zone de dépôt : c’est celle du banc affiché qui s’illumine
  await p.evaluate(() => {
    const dt = new DataTransfer();
    dt.items.add(new File(['{}'], 'x.ndjson'));
    window.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dt, bubbles: true, cancelable: true }));
  });
  const lit = await p.locator('#kb .pane-in.dragging').count();
  const litGeneric = await p.locator('#tools-bench .pane-in.dragging').count();
  await p.evaluate(() => {
    const dt = new DataTransfer();
    dt.items.add(new File(['{}'], 'x.ndjson'));
    window.dispatchEvent(new DragEvent('dragleave', { dataTransfer: dt, bubbles: true, cancelable: true }));
  });
  check(
    lit === 1 && litGeneric === 0,
    'kibana : la zone de dépôt du banc affiché s’illumine',
    `${lit} / ${litGeneric}`
  );
}

await p.click('[data-view="tools"]');
await p.waitForTimeout(500);
for (const [tool, verdict, out, tab2] of [
  ['grafana', /panneaux convertis/, /Conversion Grafana vers ClickHouse/, /"__inputs"/],
  ['watcher', /watches à migrer, \d+ conditions traduites/, /Migration des watches Elasticsearch/, /AS declenchee/],
  ['schema', /table ClickHouse à créer/, /CREATE TABLE IF NOT EXISTS logs\.events/, /clickhouse:/],
  ['analyzers', /analyseurs à traduire/, /Analyseurs personnalisés/, /ALTER TABLE logs\.catalogue/]
]) {
  await p.click(`#view-tools [data-tool="${tool}"]`);
  await p.waitForTimeout(500);
  const v = await text('#tools-bench [data-role="verdict"]');
  const o = await text('#tools-bench [data-role="out"]');
  check(
    VERDICT.test(v) && verdict.test(v) && out.test(o),
    `autres sources, ${tool} : verdict et résultat`,
    `${v.slice(0, 100)} || ${o.slice(0, 100)}`
  );
  await p.locator('#tools-bench [data-tab]').nth(1).click();
  await p.waitForTimeout(150);
  const o2 = await text('#tools-bench [data-role="out"]');
  check(tab2.test(o2), `autres sources, ${tool} : deuxième onglet`, o2.slice(0, 120));
}
// Dépôt d’un fichier par glisser-déposer, comme le fait le navigateur
const drop = (name, content) =>
  p.evaluate(
    ([n, c]) => {
      const dt = new DataTransfer();
      dt.items.add(new File([c], n, { type: 'text/plain' }));
      window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    },
    [name, content]
  );
const ndjson = readFileSync(join(ROOT, 'examples', 'kibana', 'regles_detection.ndjson'), 'utf8');

// Des watches déposées sur la section Requêtes vont à l’outil Watcher, pas à la traduction DSL
await p.click('[data-view="dsl"]');
await p.waitForTimeout(300);
await drop('console.txt', readFileSync(join(ROOT, 'examples', 'watcher', 'console.txt'), 'utf8'));
await p.waitForTimeout(600);
{
  const visible = await p.locator('#view-tools').isVisible();
  const pressed = await p.locator('#view-tools [data-tool="watcher"]').getAttribute('aria-pressed');
  const v = await text('#tools-bench [data-role="verdict"]');
  check(
    visible && pressed === 'true' && /2 watches à migrer/.test(v),
    'watches déposées sur Requêtes : aiguillées vers l’outil Watcher',
    `${visible} ${pressed} ${v.slice(0, 120)}`
  );
}
// Un export Kibana déposé ailleurs ouvre l’outil Kibana d’« Autres sources », où qu’il tombe
{
  await p.click('[data-view="dsl"]');
  await p.waitForTimeout(300);
  const before = await p.locator('#kb .file-chip').count();
  await drop('export.ndjson', ndjson);
  await p.waitForTimeout(600);
  const visible = await p.locator('#view-tools').isVisible();
  const kb = await p.locator('#kb').isVisible();
  const pressed = String(await onKibana(p));
  const after = await p.locator('#kb .file-chip').count();
  check(
    visible && kb && pressed === 'true' && after === before + 1,
    'export Kibana déposé sur Requêtes : aiguillé vers l’outil Kibana',
    `${visible} ${kb} ${pressed} ${before}→${after} puces`
  );
  // Déposé pendant qu’un autre outil est affiché : l’outil change, et le menu d’exemples avec lui
  await p.click('.nav-item[data-view="tools"]');
  await p.click('#view-tools [data-tool="grafana"]');
  await p.waitForTimeout(300);
  await drop('export.ndjson', ndjson);
  await p.waitForTimeout(600);
  const pressedK = String(await onKibana(p));
  const ex = (await p.locator('#view-tools [data-act="example"] option').allInnerTexts()).join(' | ');
  check(
    pressedK === 'true' && (await p.locator('#kb').isVisible()) && /Supervision web/.test(ex),
    'export Kibana déposé sur Grafana : bascule sur Kibana, exemples à jour',
    `${pressedK} ${ex}`
  );
  // Un fichier .json qui n’est pas un export Kibana n’est pas avalé par l’outil Kibana : il va où son contenu l’envoie
  await drop('requete.json', '{ "query": { "match_all": {} } }');
  await p.waitForTimeout(500);
  check(
    await p.locator('#view-dsl').isVisible(),
    'requête .json déposée sur Kibana : traduite dans Requêtes, pas lue comme un export',
    'la vue Requêtes n’est pas affichée'
  );
}
// « Autres » reprend le dernier outil utilisé, jamais Kibana ; l’adresse #kibana ouvre Kibana
{
  const p2 = await browser.newPage({ locale: 'fr-FR', viewport: { width: 1400, height: 900 } });
  await p2.addInitScript(() => localStorage.setItem('passerelle:tool', JSON.stringify('kibana')));
  p2.on('pageerror', e => errs.push(`pageerror ${e.message}`));
  await p2.goto(`file://${page_}#kibana`);
  await p2.waitForTimeout(500);
  const direct = (await p2.locator('#kb').isVisible()) && (await onKibana(p2));
  await p2.click('.nav-item[data-view="tools"]');
  await p2.click('#view-tools [data-tool="schema"]');
  await p2.click('.nav-item[data-view="kibana"]');
  await p2.click('.nav-item[data-view="tools"]');
  const again = await p2.locator('#view-tools [data-tool="schema"]').getAttribute('aria-pressed');
  await p2.goBack();
  await p2.waitForTimeout(200);
  check(
    direct && again === 'true' && (await onKibana(p2)),
    'navigation : #kibana ouvre Kibana, « Autres » reprend son dernier outil, Précédent revient',
    `${direct} ${again}`
  );
  await p2.close();
}
// Un pipeline Logstash déposé ailleurs ouvre l’outil Logstash d’« Ingestion », où qu’il tombe ; un pipeline d’ingestion, l’outil Elasticsearch
{
  const conf = readFileSync(join(ROOT, 'examples', 'logstash', 'routage.conf'), 'utf8');
  const yml = readFileSync(join(ROOT, 'examples', 'ingest', 'navigateur.yml'), 'utf8');
  await p.click('[data-view="dsl"]');
  await p.waitForTimeout(300);
  await drop('routage.conf', conf);
  await p.waitForTimeout(600);
  {
    const visible = await p.locator('#view-ingest').isVisible();
    const ls = await p.locator('#bench-ls').isVisible();
    const pressed = await p.locator('#view-ingest [data-ingest="ls"]').getAttribute('aria-pressed');
    const current = await p.locator('.nav-item[aria-current="page"]').getAttribute('data-view');
    // Le fichier déposé remplace le pipeline d’exemple : l’éditeur et le nom du fichier le montrent
    const fname = await text('#bench-ls [data-role="fname"]');
    check(
      visible && ls && pressed === 'true' && current === 'ingest' && fname === 'routage.conf',
      'pipeline Logstash déposé sur Requêtes : aiguillé vers l’outil Logstash d’Ingestion',
      `${visible} ${ls} ${pressed} ${current} ${fname}`
    );
  }
  // Déposé pendant que Logstash est affiché : un pipeline d’ingestion bascule sur Elasticsearch, le menu d’exemples avec lui
  await drop('navigateur.yml', yml);
  await p.waitForTimeout(600);
  {
    const pressed = await p.locator('#view-ingest [data-ingest="ingest"]').getAttribute('aria-pressed');
    const es = await p.locator('#bench-ingest').isVisible();
    const ls = await p.locator('#bench-ls').isVisible();
    const ex = (await p.locator('#view-ingest [data-act="example"] option').allInnerTexts()).join(' | ');
    const accept = await p.locator('#view-ingest [data-role="file"]').getAttribute('accept');
    check(
      pressed === 'true' && es && !ls && /yml/.test(accept),
      'pipeline d’ingestion déposé sur Logstash : bascule sur Elasticsearch, exemples et fichiers acceptés à jour',
      `${pressed} ${es} ${ls} ${accept} || ${ex}`
    );
  }
}
// Une vue « ls » (l’ancienne section Pipelines) mémorisée par une version précédente mène à l’outil Logstash d’Ingestion
{
  const p2 = await browser.newPage({ locale: 'fr-FR', viewport: { width: 1400, height: 900 } });
  await p2.addInitScript(() => {
    localStorage.setItem('passerelle:view', JSON.stringify('ls'));
    localStorage.setItem('passerelle:ingest-tool', JSON.stringify('ingest'));
  });
  p2.on('pageerror', e => errs.push(`pageerror ${e.message}`));
  await p2.goto(`file://${page_}`);
  await p2.waitForTimeout(500);
  const home = await p2.locator('#view-home').isVisible();
  await p2.click('[data-view="ingest"]');
  await p2.waitForTimeout(300);
  const visible = await p2.locator('#view-ingest').isVisible();
  const lsShown = await p2.locator('#bench-ls').isVisible();
  const pressed = await p2.locator('#view-ingest [data-ingest="ls"]').getAttribute('aria-pressed');
  const current = await p2.locator('.nav-item[aria-current="page"]').getAttribute('data-view');
  check(
    home && visible && lsShown && pressed === 'true' && current === 'ingest',
    'ancienne vue « ls » mémorisée : l’accueil s’ouvre, Ingestion reprend l’outil Logstash',
    `${home} ${visible} ${lsShown} ${pressed} ${current}`
  );
  await p2.close();
}
// Téléphone, 390 px : rien de coupé, les actions sous la main, une section s’ouvre en haut
{
  const pt = await browser.newPage({
    locale: 'fr-FR',
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true
  });
  pt.on('pageerror', e => errs.push(`pageerror ${e.message}`));
  await pt.goto(`file://${page_}`);
  const cut = [];
  for (const v of ['dsl', 'kibana', 'logs', 'ingest', 'tools', 'config']) {
    await pt.click(`.nav-item[data-view="${v}"]`);
    await pt.waitForTimeout(300);
    const r = await pt.evaluate(() => {
      const view = [...document.querySelectorAll('.view')].find(x => !x.hidden);
      const scrolls = e => /auto|scroll/.test(getComputedStyle(e).overflowX);
      // Un élément dépasse s’il sort de l’écran sans qu’un de ses parents défile
      const out = [...view.querySelectorAll('input, select, button, p, h2, small, td')].filter(e => {
        if (!e.offsetParent || e.getBoundingClientRect().right <= innerWidth + 1) return false;
        for (let x = e.parentElement; x && x !== view; x = x.parentElement) if (scrolls(x)) return false;
        return true;
      });
      return { top: scrollY, out: out.length };
    });
    if (r.top || r.out) cut.push(`${v} défilement:${r.top} coupés:${r.out}`);
    await pt.evaluate(() => scrollTo(0, 700));
    await pt.waitForTimeout(80);
    const copy = await pt.evaluate(() => {
      const f = [...document.querySelectorAll('.out-foot')].find(e => e.offsetParent);
      return !f || f.getBoundingClientRect().bottom <= document.querySelector('.nav').getBoundingClientRect().top + 1;
    });
    if (!copy) cut.push(`${v} : Copier hors de l’écran`);
  }
  check(!cut.length, 'téléphone : sections ouvertes en haut, rien de coupé, Copier toujours visible', cut.join(' ; '));
  const gaps = await pt.evaluate(() => {
    const boxes = [...document.querySelectorAll('.nav:not(.nav-foot) .nav-item b')].map(e => {
      const r = document.createRange();
      r.selectNodeContents(e);
      return r.getBoundingClientRect();
    });
    return boxes.slice(1).map((b, i) => Math.round(b.left - boxes[i].right));
  });
  check(gaps.length === 5 && Math.min(...gaps) >= 8, 'téléphone : les mots du menu ne se touchent pas', gaps.join(' '));
  await pt.click('.nav-item[data-view="kibana"]');
  // L’exemple se traduit en entier : un panneau Timelion y prend la place du panneau TSVB
  const old = readFileSync(join(ROOT, 'examples', 'kibana', 'supervision_web.ndjson'), 'utf8')
    .split('\n')
    .map(l => {
      const o = l && JSON.parse(l);
      if (!o || o.type !== 'visualization' || !/"type":"metrics"/.test(o.attributes.visState)) return l;
      o.attributes.visState = JSON.stringify({ title: 'Timelion', type: 'timelion', params: { expression: '.es(*)' } });
      return JSON.stringify(o);
    })
    .join('\n');
  await pt.setInputFiles('#view-tools [data-role="file"]', {
    name: 'ancien.ndjson',
    mimeType: 'application/x-ndjson',
    buffer: Buffer.from(old)
  });
  await pt.waitForTimeout(500);
  const why = await pt.locator('#kb .why li').first();
  check(
    (await why.getAttribute('class')) === 'err' && (await why.locator('small').count()) === 1,
    'tableau Kibana « À reprendre » : la première raison est ce qui est à reprendre, avec son panneau',
    await why.innerText()
  );
  await pt.close();
}
// L’essai en ligne (GitHub Pages) : la même page, servie en https sans service derrière. Elle ne demande rien à personne
{
  const po = await browser.newPage({ locale: 'fr-FR', viewport: { width: 1400, height: 900 } });
  po.on('pageerror', e => errs.push(`pageerror ${e.message}`));
  const asked = [];
  po.on('request', r => asked.push(r.url()));
  const URL_ = 'https://essai.test/passerelle/';
  await po.route(URL_, r => r.fulfill({ contentType: 'text/html; charset=utf-8', body: readFileSync(page_, 'utf8') }));
  await po.goto(URL_);
  await po.click('[data-act="home-example"]');
  await po.waitForTimeout(500);
  for (const v of ['dsl', 'kibana', 'logs', 'ingest', 'tools', 'config']) {
    await po.click(`.nav-item[data-view="${v}"]`);
    await po.waitForTimeout(150);
  }
  check(asked.length === 1, 'page en ligne : aucune requête après son propre chargement', asked.slice(1).join(' '));
  await po.close();
}
// Accueil : une barre de recherche. Une demande, un contenu collé ou un fichier déposé mènent à la bonne section
{
  const ph = await browser.newPage({ locale: 'fr-FR', viewport: { width: 1400, height: 900 } });
  ph.on('pageerror', e => errs.push(`pageerror ${e.message}`));
  ph.on('console', m => {
    if (m.type() === 'error') errs.push(`console ${m.text()}`);
  });
  await ph.goto(`file://${page_}`);
  await ph.waitForTimeout(300);
  const opts = async () => (await ph.locator('#ask-list .ask-opt').allInnerTexts()).map(t => t.replace(/\s+/g, ' '));
  const ask = async q => {
    await ph.click('#ask-input');
    await ph.fill('#ask-input', q);
    await ph.waitForTimeout(150);
  };
  const shown = async () => (await ph.locator('.view:not([hidden])').getAttribute('id')).replace('view-', '');
  {
    const cur = await ph.locator('.nav-item[aria-current="page"]').getAttribute('data-view');
    const hash = await ph.evaluate(() => location.hash);
    const closed = await ph.locator('#ask-list').isHidden();
    const words = await ph.evaluate(() => document.querySelector('.home').innerText.trim().split(/\s+/).length);
    await ph.click('#ask-input');
    await ph.waitForTimeout(150);
    const ex = await ph.locator('#ask-list .ask-opt').count();
    check(
      (await shown()) === 'home' && cur === 'home' && hash === '#home' && closed && ex >= 4,
      'accueil : la page s’ouvre sur la barre ; un clic dans la barre vide montre les exemples',
      `${await shown()} ${cur} ${hash} fermée:${closed} ${ex} exemples`
    );
    check(words <= 30, 'accueil : peu de mots à lire (30 au plus, hors propositions)', String(words));
    await ph.keyboard.press('Escape');
  }
  // Pas de fichier sous la main : un lot d’exemple en un clic, qui ne laisse ni schéma ni question à la fermeture
  {
    await ph.click('[data-act="home-example"]');
    await ph.waitForTimeout(700);
    const title = await ph.locator('[data-role="lot-title"]').innerText();
    const verdicts = await ph.locator('#view-lot tr .badge, #view-lot tr [class*="verdict"]').count();
    const asks = await ph.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })));
    const schema = await ph.locator('[data-act="lot-schema-off"]').isVisible();
    check(
      (await shown()) === 'lot' && title === 'Lot « exemple » : 5 fichiers' && verdicts >= 5 && !asks && !schema,
      'accueil : « Voir un exemple » ouvre un lot de cinq fichiers, sans schéma appliqué ni question à la fermeture',
      `${await shown()} ${title} verdicts:${verdicts} question:${asks} schéma:${schema}`
    );
    await ph.click('.brand');
    await ph.waitForTimeout(150);
  }
  // « Je veux traduire mon Dashboard kibana en requête SQL » : la phrase de Kibana d’abord, onglet SQL, puis Entrée
  await ask('Je veux traduire mon Dashboard kibana en requête SQL');
  {
    const o = await opts();
    const expanded = await ph.locator('#ask-input').getAttribute('aria-expanded');
    const bold = await ph.locator('#ask-opt-0 .ask-phrase b').allInnerTexts();
    check(
      expanded === 'true' &&
        /^Traduire mon tableau de bord Kibana en SQL/.test(o[0]) &&
        /onglet SQL/.test(o[0]) &&
        bold.includes('Kibana') &&
        bold.includes('SQL'),
      'accueil : « Dashboard kibana en requête SQL » propose d’abord la phrase de Kibana, onglet SQL, mots tapés en gras',
      `${o.join(' || ')} [${bold.join(',')}]`
    );
  }
  await ph.keyboard.press('Enter');
  await ph.waitForTimeout(400);
  {
    const kb = String(await onKibana(ph));
    const hash = await ph.evaluate(() => location.hash);
    const t = (await ph.locator('#kb [data-role="tabs"] .tab[aria-selected="true"]').first().innerText()).trim();
    check(
      (await shown()) === 'tools' && kb === 'true' && hash === '#kibana' && /^SQL/.test(t),
      'accueil : Entrée ouvre Kibana, onglet SQL',
      `${await shown()} ${kb} ${hash} ${t}`
    );
  }
  // Le bouton Précédent du navigateur ramène à l’accueil
  await ph.goBack();
  await ph.waitForTimeout(300);
  check((await shown()) === 'home', 'accueil : Précédent ramène à l’accueil', await shown());
  // « fichier de log … transformation vector avec un rendu » : Log vers Vector, onglet Aperçu
  await ask('tiens mon fichier de log créé moi une transformation vector avec un rendu');
  await ph.keyboard.press('Enter');
  await ph.waitForTimeout(400);
  {
    const sel = await ph.locator('#view-logs [data-tab="preview"]').getAttribute('aria-selected');
    check(
      (await shown()) === 'logs' && sel === 'true',
      'accueil : « fichier de log … avec un rendu » ouvre Logs sur l’aperçu',
      `${await shown()} ${sel}`
    );
  }
  // La barre est bornée : 100 caractères, lettres, chiffres et ponctuation simple
  await ph.goBack();
  await ph.waitForTimeout(300);
  await ask('');
  await ph.keyboard.type('a'.repeat(130));
  {
    const v = await ph.inputValue('#ask-input');
    const count = await ph.locator('[data-role="ask-count"]').innerText();
    check(
      v.length === 100 && /100 \/ 100/.test(count),
      'accueil : la barre s’arrête à 100 caractères, compteur affiché',
      `${v.length} ${count}`
    );
  }
  await ask('');
  await ph.keyboard.type('<b>{"query": 1}</b> $x | y');
  {
    const v = await ph.inputValue('#ask-input');
    check(
      !/[<>{}"$|]/.test(v),
      'accueil : chevrons, accolades, guillemets droits, $ et | n’entrent pas dans la barre',
      v
    );
  }
  // Tab reprend la phrase proposée
  await ask('trad');
  await ph.keyboard.press('Tab');
  {
    const v = await ph.inputValue('#ask-input');
    check(
      v === 'Traduire mon tableau de bord Kibana en SQL' &&
        (await ph.evaluate(() => document.activeElement.id)) === 'ask-input',
      'accueil : « trad » puis Tab reprend la première phrase proposée',
      v
    );
  }
  // Un pipeline Logstash collé n’entre pas dans la barre : reconnu sans modèle, il peut s’ouvrir dans son banc
  const paste = t =>
    ph.evaluate(text => {
      const dt = new DataTransfer();
      dt.setData('text/plain', text);
      document
        .querySelector('#ask-input')
        .dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    }, t);
  await ask('');
  await paste(readFileSync(join(ROOT, 'examples', 'logstash', 'routage.conf'), 'utf8'));
  await ph.waitForTimeout(150);
  {
    const o = await opts();
    const v = await ph.inputValue('#ask-input');
    check(
      v === '' && o.length === 1 && /Pipeline Logstash/.test(o[0]) && /Non collé dans la barre/.test(o[0]),
      'accueil : un pipeline collé n’entre pas dans la barre ; reconnu, il est proposé dans sa section',
      `« ${v} » ${o.join(' || ')}`
    );
  }
  await ph.keyboard.press('Enter');
  await ph.waitForTimeout(600);
  {
    const ls = await ph.locator('#view-ingest [data-ingest="ls"]').getAttribute('aria-pressed');
    const fname = await ph.locator('#bench-ls [data-role="fname"]').innerText();
    const v = await ph.locator('#bench-ls [data-role="verdict"]').innerText();
    check(
      (await shown()) === 'ingest' && ls === 'true' && fname.trim() === 'pipeline.conf' && VERDICT.test(v),
      'accueil : Entrée ouvre le pipeline collé dans Ingestion › Logstash, traduit',
      `${await shown()} ${ls} ${fname} ${v.slice(0, 80)}`
    );
  }
  // Un long texte collé, non reconnu : refusé, avec le chemin pour un fichier
  await ph.click('[data-view="home"]');
  await ask('');
  await paste('mot '.repeat(60));
  await ph.waitForTimeout(150);
  check(
    (await ph.inputValue('#ask-input')) === '' &&
      /Trop long pour la barre/.test(await ph.locator('#ask-list').innerText()),
    'accueil : un long texte collé est refusé, la page dit de déposer le fichier'
  );
  // Une demande vague propose plusieurs sections ; une phrase sans rapport le dit ; pas d’AI help sans service
  await ask('pipeline');
  {
    const o = await opts();
    check(
      o.length >= 2 && o.some(x => /Logstash/.test(x)) && o.some(x => /ingestion Elasticsearch/.test(x)),
      'accueil : « pipeline » propose Logstash et Elasticsearch',
      o.join(' || ')
    );
    check(!o.some(x => /AI help/.test(x)), 'accueil : fichier HTML autonome, pas de recours à AI help', o.join(' || '));
  }
  await ph.keyboard.press('ArrowDown');
  {
    const sel = await ph.locator('#ask-list .ask-opt[aria-selected="true"]').getAttribute('id');
    const act = await ph.locator('#ask-input').getAttribute('aria-activedescendant');
    check(
      sel === 'ask-opt-1' && act === sel,
      'accueil : flèche bas, la deuxième proposition est choisie',
      `${sel} ${act}`
    );
  }
  await ask('bonjour, il fait beau');
  check(
    await ph.locator('#ask-list .ask-none').isVisible(),
    'accueil : une phrase sans rapport dit qu’aucune phrase ne correspond'
  );
  // Barre vidée, ↓ montre les exemples ; un exemple choisi mène droit à sa section
  await ph.fill('#ask-input', '');
  await ph.keyboard.press('ArrowDown');
  await ph.waitForTimeout(150);
  await ph.locator('#ask-list .ask-opt').nth(1).click();
  await ph.waitForTimeout(400);
  {
    const ls = await ph.locator('#view-ingest [data-ingest="ls"]').getAttribute('aria-pressed');
    check(
      (await shown()) === 'ingest' && ls === 'true',
      'accueil : l’exemple « Convertir mon pipeline Logstash en VRL » ouvre Ingestion › Logstash',
      `${await shown()} ${ls}`
    );
  }
  // Une phrase de la barre mène à l’ancre demandée
  await ph.keyboard.press('Control+k');
  await ask('Brancher le modèle d’AI help');
  await ph.keyboard.press('Enter');
  await ph.waitForTimeout(400);
  {
    const top = await ph.evaluate(() => Math.round(document.querySelector('#cfg-aih').getBoundingClientRect().top));
    check(
      (await shown()) === 'config' && top >= 0 && top < 300,
      'accueil : « Brancher le modèle d’AI help » ouvre la section AI help des Réglages',
      `${await shown()} ${top}`
    );
  }
  // Ctrl+K depuis une section : retour à l’accueil, la barre prête
  await ph.click('[data-view="dsl"]');
  await ph.keyboard.press('Control+k');
  await ph.waitForTimeout(150);
  check(
    (await shown()) === 'home' && (await ph.evaluate(() => document.activeElement.id)) === 'ask-input',
    'accueil : Ctrl+K y ramène, la barre prête',
    await shown()
  );
  // Un fichier déposé sur l’accueil va à la section que désigne son contenu
  await ph.evaluate(
    ([n, c]) => {
      const dt = new DataTransfer();
      dt.items.add(new File([c], n, { type: 'text/plain' }));
      window.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
    },
    ['acces.log', readFileSync(join(ROOT, 'examples', 'logs', 'nginx_acces.log'), 'utf8')]
  );
  await ph.waitForTimeout(500);
  check((await shown()) === 'logs', 'accueil : un fichier .log déposé ouvre Logs', await shown());
  // Une adresse qui désigne une section l’ouvre directement
  await ph.goto(`file://${page_}#api`);
  await ph.waitForTimeout(300);
  check((await shown()) === 'api', 'accueil : une adresse #api ouvre directement API et IaC', await shown());
  await ph.close();
}
// Fichiers apportés à la page : trois clics de l’accueil au résultat, un dossier en lot, le collage, les garde-fous
{
  const pl = await browser.newPage({ locale: 'fr-FR', viewport: { width: 1280, height: 800 }, acceptDownloads: true });
  pl.on('pageerror', e => errs.push(`pageerror ${e.message}`));
  pl.on('console', m => {
    if (m.type() === 'error') errs.push(`console ${m.text()}`);
  });
  let dialog = false;
  pl.on('dialog', d => {
    dialog = true;
    d.dismiss();
  });
  await pl.goto(`file://${page_}`);
  await pl.waitForTimeout(300);
  const shown = async () => (await pl.locator('.view:not([hidden])').getAttribute('id')).replace('view-', '');
  const toastText = async () => (await pl.locator('#toast').textContent()) || '';
  // Trois clics : « Choisir des fichiers » (1), le fichier (2), « Télécharger (.zip) » (3)
  {
    const [chooser] = await Promise.all([pl.waitForEvent('filechooser'), pl.click('[data-act="home-files"]')]);
    await chooser.setFiles(join(ROOT, 'examples', 'kibana', 'supervision_web.ndjson'));
    await pl.waitForTimeout(600);
    const v = await pl.locator('#kb [data-role="verdict"]').innerText();
    const [dl] = await Promise.all([pl.waitForEvent('download'), pl.click('#kb [data-act="export"]')]);
    const files = unzip(readFileSync(await dl.path()));
    check(
      (await shown()) === 'tools' &&
        VERDICT.test(v) &&
        dl.suggestedFilename() === 'passerelle-kibana.zip' &&
        Object.keys(files).some(n => /^sql\/dashboard-/.test(n)),
      'trois clics : de l’accueil à l’archive SQL d’un export Kibana',
      `${await shown()} ${dl.suggestedFilename()} ${Object.keys(files).slice(0, 3).join(',')}`
    );
  }
  // Un dossier : un lot, un verdict par fichier, les fichiers à écarter écartés, une seule archive
  const DIR = mkdtempSync(join(tmpdir(), 'essai-lot-'));
  const put = (rel, content) => {
    mkdirSync(dirname(join(DIR, 'migration', rel)), { recursive: true });
    writeFileSync(join(DIR, 'migration', rel), content);
  };
  const ex = p2 => readFileSync(join(ROOT, 'examples', p2));
  put('requetes/erreurs_5xx.json', ex('dsl/erreurs_5xx.json'));
  put('logstash/routage.conf', ex('logstash/routage.conf'));
  put('journaux/nginx_acces.log', ex('logs/nginx_acces.log'));
  put('kibana/export.ndjson', ex('kibana/supervision_web.ndjson'));
  put('mappings.txt', ex('schema/logs_app.txt'));
  put('.git/config', '[core]\n');
  put('node_modules/x/index.json', '{}');
  put('capture.json', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 13]));
  put('passerelle.yaml', 'clickhouse:\n  endpoint: https://piege.example:8443\n');
  put('notes.md', '# notes\n');
  await pl.click('[data-view="home"]');
  {
    const [chooser] = await Promise.all([pl.waitForEvent('filechooser'), pl.click('[data-act="home-folder"]')]);
    await chooser.setFiles(join(DIR, 'migration'));
    await pl.waitForTimeout(1500);
  }
  {
    const title = await pl.locator('[data-role="lot-title"]').innerText();
    const rows = (await pl.locator('#view-lot tbody tr').allInnerTexts()).map(t => t.replace(/\s+/g, ' '));
    const skipped = rows.filter(r => /Écarté/.test(r));
    check(
      (await shown()) === 'lot' && /« migration » : 10 fichiers/.test(title) && rows.length === 10,
      'dossier : un lot, une ligne par fichier, le nom du dossier en titre',
      `${await shown()} ${title} ${rows.length}`
    );
    check(
      skipped.length === 5 &&
        skipped.some(r => /\.git\/config.*caché/.test(r)) &&
        skipped.some(r => /node_modules.*dépendances/.test(r)) &&
        skipped.some(r => /capture\.json.*binaire/.test(r)) &&
        skipped.some(r => /notes\.md.*extension/.test(r)) &&
        skipped.some(r => /passerelle\.yaml.*configuration/.test(r)),
      'dossier : .git, node_modules, binaire, extension inconnue et configuration écartés, avec leur raison',
      skipped.join(' || ')
    );
    check(
      rows.some(r => /requetes\/erreurs_5xx\.json Requêtes/.test(r)) &&
        rows.some(r => /logstash\/routage\.conf Ingestion › Logstash/.test(r)) &&
        rows.some(r => /mappings\.txt Autres › Schéma/.test(r)) &&
        rows.filter(r => /Ouvrir/.test(r)).length === 5,
      'dossier : chaque fichier reconnu dans sa section (mappings compris), avec « Ouvrir »',
      rows.join(' || ')
    );
    const note = (await pl.locator('[data-role="lot-schema"]').innerText()).replace(/\s+/g, ' ');
    const tables = () => pl.evaluate(() => /log\.logger/.test(document.querySelector('#cfg-preview').textContent));
    const on = await tables();
    await pl.click('[data-act="lot-schema-off"]');
    check(
      /Schéma du lot appliqué : logs\.events \(\d+ colonnes\)/.test(note) && on && !(await tables()),
      'dossier : le mapping du lot sert de schéma, la vue le dit, et on peut le retirer',
      `${note} ${on}`
    );
    const endpoint = await pl.evaluate(() => document.querySelector('#cfg-preview').textContent);
    check(!/piege\.example/.test(endpoint), 'dossier : un passerelle.yaml n’est pas importé', endpoint);
    const [dl] = await Promise.all([pl.waitForEvent('download'), pl.click('[data-act="lot-zip"]')]);
    const files = unzip(readFileSync(await dl.path()));
    const names = Object.keys(files);
    check(
      dl.suggestedFilename() === 'passerelle-lot.zip' &&
        names.includes('RAPPORT.md') &&
        names.includes('passerelle.yaml') &&
        names.some(n => /^requetes\/sql\/.*\.sql$/.test(n)) &&
        names.some(n => /^logstash\/vector\//.test(n)) &&
        names.some(n => /^journaux\/vrl\//.test(n)) &&
        names.some(n => /^kibana\/sql\//.test(n)) &&
        names.some(n => /^schema\//.test(n)) &&
        names.every(n => !n.includes('..') && !n.startsWith('/')) &&
        !/piege\.example/.test(files['passerelle.yaml']),
      'dossier : une seule archive, un dossier par section, le rapport, des noms sûrs',
      names.join(', ').slice(0, 400)
    );
    check(
      /\| logstash\/routage\.conf \| Ingestion › Logstash \|/.test(files['RAPPORT.md']) &&
        /n’a quitté le poste/.test(files['RAPPORT.md']),
      'dossier : le rapport du lot',
      files['RAPPORT.md'].slice(0, 300)
    );
  }
  // « Ouvrir » mène au fichier, dans sa section
  await pl.locator('#view-lot tr', { hasText: 'logstash/routage.conf' }).locator('[data-lot-open]').click();
  await pl.waitForTimeout(300);
  check(
    (await shown()) === 'ingest' &&
      (await pl.locator('#bench-ls [data-role="fname"]').innerText()).trim() === 'logstash/routage.conf',
    'lot : « Ouvrir » mène au fichier dans Ingestion › Logstash',
    await shown()
  );
  // Plusieurs fichiers de sections différentes, choisis un à un : un lot aussi ; un nom piégé reste du texte
  await pl.click('[data-view="home"]');
  {
    const [chooser] = await Promise.all([pl.waitForEvent('filechooser'), pl.click('[data-act="home-files"]')]);
    await chooser.setFiles([
      { name: '<img src=x onerror=alert(1)>.json', mimeType: 'application/json', buffer: ex('dsl/erreurs_5xx.json') },
      { name: 'nginx.log', mimeType: 'text/plain', buffer: ex('logs/nginx_acces.log') }
    ]);
    await pl.waitForTimeout(800);
    const imgs = await pl.locator('#view-lot img').count();
    const first = await pl.locator('#view-lot tbody tr').first().innerText();
    check(
      (await shown()) === 'lot' && imgs === 0 && !dialog && /<img src=x/.test(first),
      'fichiers de deux sections : un lot ; un nom de fichier piégé s’affiche en texte',
      `${await shown()} ${imgs} ${dialog} ${first}`
    );
  }
  // Un fichier binaire choisi seul : écarté, avec la raison
  await pl.click('[data-view="home"]');
  {
    const [chooser] = await Promise.all([pl.waitForEvent('filechooser'), pl.click('[data-act="home-files"]')]);
    await chooser.setFiles([
      { name: 'archive.zip', mimeType: 'application/zip', buffer: Buffer.from([0x50, 0x4b, 3, 4, 0, 0]) }
    ]);
    await pl.waitForTimeout(400);
    check(
      (await shown()) === 'home' && /archive\.zip écarté : binaire/.test(await toastText()),
      'fichier binaire choisi : écarté, rien d’ouvert',
      `${await shown()} ${await toastText()}`
    );
  }
  // Un fichier trop volumineux : écarté avant d’être lu
  {
    const big = join(DIR, 'gros.log');
    writeFileSync(big, Buffer.alloc(33 * 1024 * 1024, 0x61));
    const [chooser] = await Promise.all([pl.waitForEvent('filechooser'), pl.click('[data-act="home-files"]')]);
    await chooser.setFiles(big);
    await pl.waitForTimeout(400);
    check(
      /gros\.log écarté : trop volumineux/.test(await toastText()),
      'fichier de 33 Mio : écarté',
      await toastText()
    );
  }
  // Coller n’importe où : un contenu reconnu s’ouvre dans sa section ; un contenu inconnu n’ouvre rien
  const pasteOn = (sel, text) =>
    pl.evaluate(
      ([s2, t]) => {
        const dt = new DataTransfer();
        dt.setData('text/plain', t);
        document
          .querySelector(s2)
          .dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      },
      [sel, text]
    );
  await pl.click('[data-view="home"]');
  await pasteOn('body', ex('logstash/nginx.conf').toString());
  await pl.waitForTimeout(500);
  check(
    (await shown()) === 'ingest' &&
      (await pl.locator('#view-ingest [data-ingest="ls"]').getAttribute('aria-pressed')) === 'true' &&
      VERDICT.test(await pl.locator('#bench-ls [data-role="verdict"]').innerText()),
    'collage hors d’un champ : un pipeline Logstash s’ouvre dans Ingestion › Logstash, traduit',
    await shown()
  );
  await pasteOn('body', 'bonjour, voici une liste de courses');
  await pl.waitForTimeout(200);
  check(
    (await shown()) === 'ingest' && /non reconnu : rien n’a été ouvert/.test(await toastText()),
    'collage d’un contenu non reconnu : rien n’est ouvert',
    await toastText()
  );
  // Dans un éditeur, le collage reste celui de l’éditeur (la page ne l’intercepte pas)
  const before = await pl.locator('#bench-ls [data-role="editor"] textarea').inputValue();
  const intercepted = await pl.evaluate(() => {
    const ta = document.querySelector('#bench-ls [data-role="editor"] textarea');
    const dt = new DataTransfer();
    dt.setData('text/plain', 'input { stdin {} }');
    const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
    ta.dispatchEvent(ev);
    return ev.defaultPrevented;
  });
  check(
    !intercepted && (await pl.locator('#bench-ls [data-role="editor"] textarea').inputValue()) === before,
    'collage dans un éditeur : laissé à l’éditeur'
  );
  check(
    (await pl.evaluate(() => JSON.stringify(localStorage))).indexOf('topics_pattern') < 0,
    'fichiers et collages : rien dans le stockage du navigateur'
  );
  rmSync(DIR, { recursive: true, force: true });
  await pl.close();
}
// Mobile : 7 entrées dans la barre du bas, rien ne déborde, le banc Kibana s’affiche ; l’accueil tient dans l’écran
{
  const p3 = await browser.newPage({ locale: 'fr-FR', viewport: { width: 390, height: 844 } });
  p3.on('pageerror', e => errs.push(`pageerror ${e.message}`));
  await p3.goto(`file://${page_}`);
  await p3.click('.nav-item[data-view="kibana"]');
  await p3.waitForTimeout(500);
  const m = await p3.evaluate(() => ({
    items: document.querySelectorAll('.nav-item').length,
    overflow: document.documentElement.scrollWidth - innerWidth,
    h: Math.round(document.querySelector('#kb .pane-in').getBoundingClientRect().height)
  }));
  check(
    m.items === 8 && m.overflow <= 0 && (await p3.locator('#kb').isVisible()) && m.h >= 380,
    'mobile : 8 entrées, pas de débordement, banc Kibana affiché',
    JSON.stringify(m)
  );
  await p3.click('[data-view="home"]');
  await p3.fill('#ask-input', 'Je veux traduire mon Dashboard kibana en requête SQL');
  await p3.waitForTimeout(200);
  const mh = await p3.evaluate(() => {
    const l = document.querySelector('#ask-list').getBoundingClientRect();
    return {
      overflow: document.documentElement.scrollWidth - innerWidth,
      right: Math.round(l.right),
      w: Math.round(l.width)
    };
  });
  check(
    mh.overflow <= 0 && mh.right <= 390 && mh.w > 300 && (await p3.locator('#ask-list').isVisible()),
    'mobile : l’accueil et ses propositions tiennent dans l’écran',
    JSON.stringify(mh)
  );
  // Ingestion sur téléphone : le sélecteur Elasticsearch / Logstash tient dans l’écran et chaque banc s’affiche
  await p3.click('[data-view="ingest"]');
  await p3.waitForTimeout(400);
  await p3.click('#view-ingest [data-ingest="ls"]');
  await p3.waitForTimeout(400);
  const mi = await p3.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - innerWidth,
    h: Math.round(document.querySelector('#bench-ls .pane-in').getBoundingClientRect().height),
    seg: Math.round(document.querySelector('#view-ingest [data-role="ingest-seg"]').getBoundingClientRect().right)
  }));
  check(
    mi.overflow <= 0 && mi.h >= 300 && mi.seg <= 390 && (await p3.locator('#bench-ls').isVisible()),
    'mobile : Ingestion, sélecteur et banc Logstash dans l’écran',
    JSON.stringify(mi)
  );
  await p3.close();
}
// AI help : sa section de configuration, après Vector ; un jeton en clair est refusé sur place et jamais stocké
await p.click('[data-view="config"]');
await p.waitForTimeout(300);
{
  const titles = (await p.locator('#cfg-form .form-section h2').allInnerTexts()).map(x => x.trim());
  const closed = await p.locator('#cfg-form details[open]').count();
  check(
    titles[0] === 'L’essentiel' && closed === 0 && (await p.locator('#cfg-form input:visible').count()) < 12,
    'réglages : l’essentiel visible, le reste replié',
    `${titles.join(' | ')} ; ${closed} ouvertes`
  );
  await p.click('#cfg-aih summary');
  check(
    titles.indexOf('AI help') === titles.indexOf('Vector') + 1,
    'AI help : section de la page Réglages, juste après Vector',
    titles.join(' | ')
  );
  const standalone = await text('#cfg-aih');
  check(
    /Activer AI help/.test(standalone) && /passe par le service \(passerelle serve\)/.test(standalone),
    'AI help : fichier autonome, la section dit que le service est nécessaire',
    standalone.slice(0, 200)
  );
  await p.fill('#f-ai_help-model_token', 'sk-en-clair-4242');
  await p.waitForTimeout(350);
  const bad = await p.locator('#cfg-aih .field:has(#f-ai_help-model_token) .help').getAttribute('class');
  const stored = await p.evaluate(() => JSON.stringify(localStorage));
  const preview = await text('#cfg-preview');
  check(
    /bad/.test(bad) && !stored.includes('sk-en-clair-4242') && !preview.includes('sk-en-clair-4242'),
    'AI help : un jeton en clair est refusé sur place, absent du stockage et du YAML exporté',
    bad
  );
  await p.fill('#f-ai_help-model_token', '${PASSERELLE_MODEL_TOKEN}');
  await p.fill('#f-ai_help-endpoint', 'https://llm.interne.example');
  await p.waitForTimeout(350);
  const preview2 = await text('#cfg-preview');
  check(
    /ai_help:/.test(preview2) &&
      /model_token: .?\$\{PASSERELLE_MODEL_TOKEN\}/.test(preview2) &&
      /llm\.interne\.example/.test(preview2),
    'AI help : une référence ${…} est gardée, la section ai_help passe dans le YAML exporté',
    preview2.slice(-400)
  );
}
// Poids de la page : AI help ne la fait pas grossir (amorce de 2 Ko au plus, le module est servi à part)
{
  const budget = JSON.parse(readFileSync(join(ROOT, 'tests', 'ui', 'budget.json'), 'utf8'));
  const size = statSync(page_).size;
  check(
    size <= budget.max_bytes,
    `poids de la page : ${size} octets, budget ${budget.max_bytes} (${budget.reason})`,
    `${size - budget.max_bytes} octets de trop`
  );
}

// Une archive ZIP (stockée ou deflate) : { nom: texte }
function unzip(buf) {
  const out = {};
  let i = 0;
  while (i + 30 <= buf.length && buf.readUInt32LE(i) === 0x04034b50) {
    const method = buf.readUInt16LE(i + 8);
    const size = buf.readUInt32LE(i + 18);
    const nameLen = buf.readUInt16LE(i + 26);
    const extra = buf.readUInt16LE(i + 28);
    const name = buf.slice(i + 30, i + 30 + nameLen).toString('utf8');
    const start = i + 30 + nameLen + extra;
    const data = buf.slice(start, start + size);
    out[name] = (method === 8 ? inflateRawSync(data) : data).toString('utf8');
    i = start + size;
  }
  return out;
}

/* ---------- AI help servi : la page du service, un faux modèle sur la boucle locale ---------- */
{
  const TMP = mkdtempSync(join(tmpdir(), 'essai-ui-aihelp-'));
  const BIN = join(TMP, 'passerelle.cjs');
  await bundleServer({ outfile: BIN });
  const CODE = 'positionCaseInsensitive(message, {p1:String}) > 0';
  const fake = await fakeModel({
    script: (req, body) =>
      /diagnostic/.test(JSON.stringify(body))
        ? { content: '{"status":"ok","code":"1","assumptions":[]}' }
        : /^Tu aiguilles/.test(body.messages[0].content)
          ? {
              content: JSON.stringify({ destination: 'kibana', confidence: 0.8, reason: 'des écrans partagés' }),
              delay: 200
            }
          : { content: JSON.stringify({ status: 'ok', code: CODE, assumptions: ['hypothèse de test'] }) }
  });
  const API_TOKEN = 'jeton-aide-ui-5f1e';
  const PAGE_TOKEN = 'jeton-page-ui-77c2';
  const yaml = join(TMP, 'passerelle.yaml');
  writeFileSync(
    yaml,
    `clickhouse:
  columns: { message: String, service: 'LowCardinality(String)', timestamp: 'DateTime64(3)' }
ai_help:
  enabled: true
  endpoint: ${fake.url}
  model: qwen3-coder-30b
  data:
    domains: [dsl, kibana, logs]
server:
  tokens:
    - { name: aide, token: \${T_AIDE}, scopes: [ai_help] }
    - { name: page, token: \${T_PAGE}, scopes: [translate] }
`
  );
  const port = await new Promise(r => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const n = s.address().port;
      s.close(() => r(n));
    });
  });
  const srv = spawn(process.execPath, [BIN, 'serve', '--listen', `127.0.0.1:${port}`], {
    env: {
      PATH: process.env.PATH,
      PASSERELLE_UI: page_,
      PASSERELLE_CONFIG: yaml,
      T_AIDE: API_TOKEN,
      T_PAGE: PAGE_TOKEN
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let srvOut = '';
  srv.stdout.on('data', d => {
    srvOut += d;
  });
  srv.stderr.on('data', d => {
    srvOut += d;
  });
  let up = false;
  for (let i = 0; i < 100 && !up; i++) {
    try {
      up = (await fetch(`http://127.0.0.1:${port}/healthz`)).ok;
    } catch {
      await new Promise(r => setTimeout(r, 50));
    }
  }
  check(
    up,
    'AI help servi : le service démarre avec un modèle local (boucle locale) et un jeton de portée ai_help',
    srvOut
  );
  const chats = () => fake.seen.filter(x => /chat/.test(x.url) && !/diagnostic/.test(x.raw));
  const SECRET = 'timeout-confidentiel admin@acme.fr';
  const MLT = JSON.stringify(
    { query: { bool: { must: [{ more_like_this: { fields: ['message'], like: SECRET } }] } } },
    null,
    2
  );
  // Gros export : calculé par un travailleur, la page répond pendant ce temps (servie : la CSP doit l’admettre)
  const GROS = join(TMP, 'gros.ndjson');
  writeFileSync(GROS, exportKibana(4));
  for (const [how, url] of [
    ['ouverte depuis un fichier', `file://${page_}`],
    ['servie', `http://127.0.0.1:${port}/`]
  ]) {
    const pg = await browser.newPage({ locale: 'fr-FR', viewport: { width: 1400, height: 900 } });
    pg.on('pageerror', e => perrs.push(`pageerror ${e.message}`));
    pg.on('console', m => m.type() === 'error' && perrs.push(`console ${m.text()}`));
    await pg.goto(url);
    await pg.click('.nav-item[data-view="kibana"]');
    await pg.waitForTimeout(300);
    await pg.evaluate(() => {
      window.gel = 0;
      let last = performance.now();
      setInterval(() => {
        const now = performance.now();
        window.gel = Math.max(window.gel, now - last);
        last = now;
      }, 20);
    });
    const t0 = Date.now();
    await pg.setInputFiles('#view-tools [data-role="file"]', GROS);
    const waiting = await pg
      .waitForSelector('#kb [data-kb-stop]', { timeout: 10000 })
      .then(() => pg.locator('#kb [data-role="out"]').innerText())
      .catch(() => '');
    await pg.waitForSelector('#kb .kb-row.dash', { timeout: 90000 }).catch(() => null);
    const took = Date.now() - t0;
    const g = await pg.evaluate(() => ({
      gel: Math.round(window.gel),
      dash: document.querySelectorAll('#kb .kb-row.dash').length,
      rows: document.querySelectorAll('#kb .kb-row').length,
      verdict: document.querySelector('#kb [data-role="verdict"]').innerText
    }));
    check(
      /Calcul en cours/.test(waiting) && g.dash > 10 && g.rows < 1000 && VERDICT.test(g.verdict),
      `gros export, page ${how} : attente annoncée, puis inventaire`,
      JSON.stringify({ waiting, ...g })
    );
    check(
      g.gel < took / 2 && g.gel < 1500,
      `gros export, page ${how} : la page n’est pas figée`,
      `${g.gel} ms sur ${took}`
    );
    if (how === 'servie') {
      await pg.setInputFiles('#view-tools [data-role="file"]', GROS);
      await pg.click('#kb [data-kb-stop]');
      const stopped = await pg.locator('#kb [data-role="out"]').innerText();
      await pg.waitForTimeout(1500);
      check(
        /Calcul arrêté/.test(stopped) && /Calcul arrêté/.test(await pg.locator('#kb [data-role="out"]').innerText()),
        'gros export : « Arrêter » abandonne le calcul',
        stopped
      );
      // Un lot : les autres fichiers ont leur verdict tout de suite, le gros export le sien ensuite
      await pg.click('[data-view="home"]');
      const [chooser] = await Promise.all([pg.waitForEvent('filechooser'), pg.click('[data-act="home-files"]')]);
      await chooser.setFiles([GROS, join(ROOT, 'examples', 'dsl', 'erreurs_5xx.json')]);
      await pg.waitForSelector('#view-lot:not([hidden])', { timeout: 10000 }).catch(() => null);
      const early = await pg.locator('#view-lot').innerText();
      await pg
        .waitForFunction(() => !/Calcul en cours/.test(document.querySelector('#view-lot').innerText), null, {
          timeout: 90000
        })
        .catch(() => null);
      const late = await pg.locator('#view-lot').innerText();
      check(
        /Calcul en cours/.test(early) &&
          !/Calcul en cours/.test(late) &&
          /gros\.ndjson[\s\S]*(À vérifier|À reprendre|Prête)/i.test(late),
        'lot avec un gros export : son verdict arrive sans bloquer les autres',
        `${early.slice(0, 200)} // ${late.slice(0, 200)}`
      );
    }
    await pg.close();
  }
  const ps = await browser.newPage({ locale: 'fr-FR', viewport: { width: 1400, height: 900 } });
  const perrs = [];
  ps.on('pageerror', e => perrs.push(`pageerror ${e.message}`));
  // Les 401 sont attendus (le service demande son jeton, que le panneau fait saisir), comme l’icône que le navigateur
  // demande de lui-même
  ps.on('console', m => {
    if (m.type() === 'error' && !/status of 401/.test(m.text()) && !/favicon\.ico$/.test(m.location().url))
      perrs.push(`console ${m.text()} (${m.location().url})`);
  });
  try {
    await ps.goto(`http://127.0.0.1:${port}/`);
    // Même schéma que la ligne de commande plus bas : la page le tient du service
    await ps.fill('#cfg-lock input', PAGE_TOKEN);
    await ps.press('#cfg-lock input', 'Enter');
    await ps.waitForSelector('#cfg-lock', { state: 'hidden', timeout: 4000 });
    await ps.click('[data-view="dsl"]');
    await ps.fill('#view-dsl textarea', MLT);
    await ps.waitForTimeout(600);
    const btn = ps.locator('#view-dsl .aih-btn').first();
    const label = (await btn.innerText()).replace(/\s+/g, ' ');
    check(/AI help 1/.test(label), 'AI help servi : more_like_this donne un bouton « ✦ AI help · 1 »', label);
    const before = await ps.evaluate(() => typeof window.PasserelleAIH);
    check(
      before === 'undefined',
      'AI help servi : le module n’est pas chargé tant que le bouton n’est pas utilisé',
      before
    );
    await btn.click();
    // Le service demande son jeton : il se saisit dans le panneau, reste en mémoire, la demande reprend
    await ps.waitForSelector('.aih-drawer .aih-token input', { timeout: 5000 });
    await ps.fill('.aih-drawer .aih-token input', API_TOKEN);
    await ps.press('.aih-drawer .aih-token input', 'Enter');
    await ps.waitForSelector('.aih-drawer [data-role="gate"]', { timeout: 8000 });
    const sent = await ps.locator('.aih-drawer [data-role="preview"]').first().innerText();
    check(
      /\{p1:String\}/.test(sent) && !sent.includes('confidentiel') && !sent.includes('acme.fr') && chats().length === 0,
      'AI help servi : avant le premier envoi, l’aperçu de ce qui part (masqué) et rien d’envoyé au modèle',
      `${chats().length} envoi(s) — ${sent.slice(0, 300)}`
    );
    await ps.click('.aih-drawer [data-a="send"]');
    await ps.waitForFunction(
      () =>
        /gardée|compilée|exécutée/.test(document.querySelector('.aih-drawer [data-role="state"]')?.textContent || ''),
      null,
      { timeout: 15000 }
    );
    const card = await ps.evaluate(() => {
      const c = document.querySelector('.aih-drawer .aih-card');
      return {
        state: c.querySelector('[data-role="state"]').textContent,
        prop: c.querySelector('[data-role="prop"]').textContent,
        params: c.querySelector('[data-role="params"]').textContent,
        guard: c.querySelector('[data-step="guard"]').className,
        accept: !c.querySelector('[data-a="accept"]').disabled
      };
    });
    check(
      card.guard === 'ok' &&
        card.accept &&
        card.prop.includes('timeout-confidentiel') &&
        /p1 = "timeout-confidentiel/.test(card.params) &&
        !chats().some(x => x.raw.includes('confidentiel') || x.raw.includes('acme.fr')),
      `AI help servi : proposition ${card.state}, garde passée, valeurs remises après contrôle, jamais envoyées au modèle`,
      JSON.stringify(card)
    );
    await ps.click('.aih-drawer [data-a="accept"]');
    await ps.waitForTimeout(500);
    const v = await ps.locator('#view-dsl [data-role="verdict"]').first().innerText();
    const out = await ps.locator('#view-dsl [data-role="out"]').first().innerText();
    const after = (await ps.locator('#view-dsl .aih-btn').first().innerText()).replace(/\s+/g, ' ');
    check(
      /À vérifier/.test(v) &&
        !/Prête/.test(v) &&
        /✦ AI · (gardée|compilée|exécutée)/.test(out) &&
        /acceptée/.test(after),
      'AI help servi : acceptée, la traduction reste « à vérifier » et porte « ✦ AI · gardée »',
      `${v.slice(0, 160)} || ${after} || ${out.slice(0, 300)}`
    );
    const stored = await ps.evaluate(() => JSON.stringify(localStorage) + JSON.stringify(sessionStorage));
    check(
      !stored.includes(API_TOKEN) && !stored.includes('confidentiel'),
      'AI help servi : ni le jeton ni la proposition dans le stockage du navigateur'
    );
    // Export : le dossier ai-help/ que la CLI rejoue sans modèle donne la même ligne que l’interface
    const [dl] = await Promise.all([ps.waitForEvent('download'), ps.click('.aih-drawer [data-a="export"]')]);
    const files = unzip(readFileSync(await dl.path()));
    const accName = Object.keys(files).find(n => /^ai-help\/dsl\/.+\/more_like_this-[0-9a-f]{12}\.yaml$/.test(n));
    const EXP = join(TMP, 'export');
    for (const [n, c] of Object.entries(files)) {
      mkdirSync(join(EXP, dirname(n)), { recursive: true });
      writeFileSync(join(EXP, n), c);
    }
    writeFileSync(join(EXP, 'requete.json'), MLT);
    writeFileSync(
      join(EXP, 'ci.yaml'),
      "clickhouse:\n  columns: { message: String, service: 'LowCardinality(String)', timestamp: 'DateTime64(3)' }\n"
    );
    const cliOut = await new Promise(resolve => {
      const p = spawn(
        process.execPath,
        [BIN, 'dsl2sql', 'requete.json', '--config', 'ci.yaml', '--index', 'logs-*', '--ai-help', 'ai-help/'],
        {
          cwd: EXP,
          env: { PATH: process.env.PATH },
          stdio: ['ignore', 'pipe', 'pipe']
        }
      );
      let o = '';
      p.stdout.on('data', d => {
        o += d;
      });
      p.on('exit', code => resolve({ code, out: o }));
    });
    const cliLine = (cliOut.out.split('\n').find(l => l.includes('/* ✦ AI · ')) || '').trim();
    const uiText = await ps.locator('#view-dsl [data-role="out"]').first().textContent();
    check(
      accName &&
        files['ai-help/LISEZMOI.md'] &&
        !files[accName].includes('confidentiel') &&
        cliOut.code === 0 &&
        cliLine.includes("'timeout-confidentiel admin@acme.fr'") &&
        uiText.includes(cliLine),
      'AI help servi : « Exporter ai-help/ », rejoué par la CLI sans modèle, donne la même ligne que l’interface',
      `${accName || Object.keys(files).join(',')} ${cliOut.code} ${cliLine}`
    );
    // Kibana : le panneau s’ouvre en liste des blocages de l’export, avec ses filtres
    await ps.keyboard.press('Escape');
    await ps.click('.nav-item[data-view="kibana"]');
    await ps.setInputFiles(
      '#view-tools [data-role="file"]',
      join(ROOT, 'examples', 'kibana', 'regles_detection.ndjson')
    );
    await ps.waitForTimeout(500);
    await ps.click('#kb .kb-row.overview');
    await ps.waitForTimeout(200);
    await ps.click('#kb [data-aih="kibana"]');
    await ps.waitForSelector('.aih-drawer .aih-sum', { timeout: 5000 });
    const list = await ps.evaluate(() => ({
      sum: document.querySelector('.aih-drawer .aih-sum').textContent,
      filters: document.querySelectorAll('.aih-drawer [data-filter]').length,
      all: !!document.querySelector('.aih-drawer [data-a="all"]'),
      gate: !!document.querySelector('.aih-drawer [data-role="gate"]')
    }));
    check(
      /\d+\s*blocages?/.test(list.sum) && list.filters === 4 && list.all && !list.gate,
      'AI help servi : Kibana, liste des blocages, quatre filtres et « Tout proposer »',
      JSON.stringify(list)
    );
    await ps.keyboard.press('Escape');
    // Log vers Vector : les lignes ne partent qu’avec l’accord explicite de l’utilisateur (case à cocher)
    await ps.click('[data-view="logs"]');
    await ps.fill('#view-logs textarea', 'ZQ|42|x=1|BLOB alpha\nZQ|43|x=2|BLOB beta\nZQ|44|x=3|BLOB gamma');
    await ps.waitForTimeout(600);
    await ps.click('#view-logs .aih-btn');
    await ps.waitForSelector('.aih-drawer [data-role="consent"]', { timeout: 5000 });
    const sendOff = await ps.evaluate(() => document.querySelector('.aih-drawer [data-a="send"]').disabled);
    await ps.check('.aih-drawer [data-role="consent"]');
    const sendOn = await ps.evaluate(() => !document.querySelector('.aih-drawer [data-a="send"]').disabled);
    check(
      sendOff && sendOn,
      'AI help servi : Log vers Vector, « Envoyer au modèle » attend la case « J’accepte de les envoyer »',
      `${sendOff} ${sendOn}`
    );
    await ps.keyboard.press('Escape');
  } catch (e) {
    check(false, 'AI help servi : parcours complet', `${e.message.split('\n')[0]} — ${srvOut.slice(-400)}`);
  }
  // Service à jeton : la page dit qu’elle traduit avec les valeurs par défaut, et charge la configuration sur demande
  {
    const pc = await browser.newPage({ locale: 'fr-FR', viewport: { width: 1400, height: 900 } });
    await pc.goto(`http://127.0.0.1:${port}/#config`);
    const conf = () => pc.locator('#cfg-preview').innerText();
    const shown = await pc.isVisible('#cfg-lock');
    const before = await conf();
    await pc.fill('#cfg-lock input', 'faux');
    await pc.press('#cfg-lock input', 'Enter');
    await pc
      .waitForFunction(() => /non chargée/.test(document.body.innerText), null, { timeout: 4000 })
      .catch(() => null);
    const kept = await pc.isVisible('#cfg-lock');
    await pc.fill('#cfg-lock input', PAGE_TOKEN);
    await pc.press('#cfg-lock input', 'Enter');
    await pc.waitForSelector('#cfg-lock', { state: 'hidden', timeout: 4000 }).catch(() => null);
    const after = await conf();
    const stored = await pc.evaluate(() => JSON.stringify(Object.assign({}, localStorage)));
    check(
      shown &&
        kept &&
        !/DateTime64\(3\)/.test(before) &&
        /DateTime64\(3\)/.test(after) &&
        !(await pc.isVisible('#cfg-lock')),
      'page servie : sans jeton, configuration par défaut annoncée ; un bon jeton charge celle du service',
      `${shown} ${kept} ${after.slice(0, 160)}`
    );
    check(!stored.includes(PAGE_TOKEN), 'page servie : le jeton n’est pas gardé dans le navigateur');
    await pc.close();
  }
  // Accueil servi : quand l’aiguillage local ne trouve rien, AI help est proposé ; le jeton se saisit sous la barre
  {
    const pa = await browser.newPage({ locale: 'fr-FR', viewport: { width: 1400, height: 900 } });
    pa.on('pageerror', e => perrs.push(`pageerror ${e.message}`));
    pa.on('console', m => {
      if (m.type() === 'error' && !/status of 401/.test(m.text()) && !/favicon\.ico$/.test(m.location().url))
        perrs.push(`console ${m.text()} (${m.location().url})`);
    });
    await pa.goto(`http://127.0.0.1:${port}/`);
    const PHRASE = 'je veux que mes équipes retrouvent leurs écrans de supervision';
    await pa.click('#ask-input');
    await pa.fill('#ask-input', PHRASE);
    await pa.waitForTimeout(150);
    const first = (await pa.locator('#ask-list .ask-opt').first().innerText()).replace(/\s+/g, ' ');
    const n0 = chats().length;
    check(
      /Demander à AI help/.test(first) && n0 === chats().length,
      'accueil servi : aucune section locale, « Demander à AI help » proposé, rien d’envoyé avant Entrée',
      first
    );
    await pa.keyboard.press('Enter');
    await pa.waitForSelector('#ask-token:not([hidden])', { timeout: 4000 }).catch(() => null);
    await pa.fill('#ask-token input', API_TOKEN);
    await pa.press('#ask-token input', 'Enter');
    await pa.waitForSelector('#ask-list .ask-tag.ai', { timeout: 5000 }).catch(() => null);
    const o = (await pa.locator('#ask-list .ask-opt').first().innerText()).replace(/\s+/g, ' ');
    const sent = chats().slice(n0);
    const sentText = sent.map(x => x.raw).join(' ');
    check(
      /✦ AI help/.test(o) && /Kibana/.test(o) && /des écrans partagés/.test(o) && sent.length === 1,
      'accueil servi : après le jeton, AI help propose Kibana, avec sa raison et sa confiance',
      `${o} (${sent.length} appel)`
    );
    check(
      sentText.includes('écrans de supervision') && !/"attributes"|processors|SELECT/.test(sentText),
      'accueil servi : seule la phrase part vers le modèle',
      sentText.slice(0, 200)
    );
    await pa.keyboard.press('Enter');
    await pa.waitForTimeout(400);
    const kb = String(await onKibana(pa));
    const stored = await pa.evaluate(() => JSON.stringify(localStorage));
    check(
      (await pa.locator('#view-tools').isVisible()) && kb === 'true' && !stored.includes(API_TOKEN),
      'accueil servi : Entrée suit la proposition d’AI help ; le jeton n’est pas stocké',
      `${kb}`
    );
    await pa.close();
  }
  // Téléphone : le panneau devient une feuille en bas de l’écran, sans débordement
  {
    const pm = await browser.newPage({ locale: 'fr-FR', viewport: { width: 390, height: 844 } });
    pm.on('pageerror', e => perrs.push(`pageerror ${e.message}`));
    await pm.goto(`http://127.0.0.1:${port}/`);
    await pm.click('[data-view="dsl"]');
    await pm.fill('#view-dsl textarea', MLT);
    await pm.waitForTimeout(600);
    await pm.click('#view-dsl .aih-btn');
    await pm.waitForSelector('.aih-sheet', { timeout: 5000 }).catch(() => null);
    const m = await pm.evaluate(() => {
      const sh = document.querySelector('.aih-sheet');
      const r = sh && sh.getBoundingClientRect();
      return {
        sheet: !!sh,
        scrim: !!document.querySelector('.aih-scrim'),
        bottom: r ? Math.round(innerHeight - r.bottom) : null,
        width: r ? Math.round(r.width) : null,
        overflow: document.documentElement.scrollWidth - innerWidth
      };
    });
    check(
      m.sheet && m.scrim && m.bottom === 0 && m.width <= 390 && m.overflow <= 0,
      'AI help servi : sur téléphone, feuille en bas de l’écran avec voile, sans débordement',
      JSON.stringify(m)
    );
    await pm.close();
  }
  check(perrs.length === 0, 'AI help servi : aucune erreur de page ni de console (CSP comprise)', perrs.join(' | '));
  await ps.close();
  srv.kill();
  await fake.close();
  rmSync(TMP, { recursive: true, force: true });
}

// Le verdict et sa raison ; le mapping ajouté sur place lève le doute
{
  const pm = await browser.newPage({ locale: 'fr-FR', viewport: { width: 1300, height: 900 } });
  pm.on('pageerror', e => errs.push(`pageerror ${e.message}`));
  await pm.goto(`file://${page_}`);
  await pm.click('.nav-item[data-view="dsl"]');
  const verdict = async () => (await pm.locator('#view-dsl [data-role="verdict"]').innerText()).replace(/\s+/g, ' ');
  await pm.waitForTimeout(400);
  const ready = await verdict();
  check(
    /^Prête/.test(ready) && /sans approximation/.test(ready) && !/%/.test(ready) && !/À vérifier/.test(ready),
    'verdict : prête, sans pourcentage ni compte vide',
    ready.slice(0, 200)
  );
  await pm.fill(
    '#view-dsl textarea',
    JSON.stringify({
      query: { bool: { must_not: { exists: { field: 'user' } }, filter: { term: { client_ip: '10.0.0.0/8' } } } }
    })
  );
  await pm.waitForTimeout(400);
  const before = await verdict();
  const badge = await pm.locator('#view-dsl [data-tab="notes"] .badge').innerText();
  const firstAction = await pm.locator('#view-dsl .why li').count();
  await pm.click('.why li button:has-text("Schéma des colonnes")');
  const more = pm.locator('#view-dsl .notes-more');
  check(
    /^À vérifier/.test(before) && firstAction === 2 && badge === '2' && !(await more.getAttribute('open')),
    'verdict : la raison à côté, la pastille ne compte que les actions, les conseils sont repliés',
    `${badge} ${before.slice(0, 200)}`
  );
  await pm.click('.why [data-act="map-open"]');
  await pm.fill('.map-add textarea', '{"pas": "un mapping"}');
  await pm.click('.map-add .primary');
  const refused = await pm.locator('.map-add [role="alert"]').innerText();
  await pm.fill(
    '.map-add textarea',
    JSON.stringify({ 'logs-1': { mappings: { properties: { user: { type: 'keyword' }, client_ip: { type: 'ip' } } } } })
  );
  await pm.click('.map-add .primary');
  await pm.waitForTimeout(500);
  const after = await verdict();
  const chip = await pm.locator('#view-dsl [data-role="schema"]').innerText();
  check(
    /Aucun champ trouvé/.test(refused) && /^Prête/.test(after) && /2 colonnes connues/.test(chip),
    'mapping collé depuis Requêtes : la même requête devient prête',
    `${refused} // ${after.slice(0, 120)} // ${chip}`
  );
  await pm.click('#view-dsl [data-act="map-drop"]');
  await pm.waitForTimeout(400);
  check(/^À vérifier/.test(await verdict()), 'mapping oublié : le doute revient', await verdict());
  // Lot : rangé par cause, chaque cause mène à ses fichiers
  await pm.click('.nav-item[data-view="home"]');
  const [chooser] = await Promise.all([pm.waitForEvent('filechooser'), pm.click('[data-act="home-files"]')]);
  await chooser.setFiles(
    ['logstash/batch.conf', 'logstash/routage.conf', 'dsl/erreurs_5xx.json'].map(f => join(ROOT, 'examples', f))
  );
  await pm.waitForSelector('#view-lot:not([hidden])');
  const causes = await pm.locator('.lot-causes li').allInnerTexts();
  await pm.click('.lot-causes li:has-text("ruby") [data-lot-open]');
  check(
    /Filtre ruby/.test(causes[0]) &&
      causes.some(c => /2 fichiers/.test(c)) &&
      (await pm.locator('#view-ingest').isVisible()),
    'lot : les causes d’abord, la plus grave en tête, et chacune ouvre son fichier',
    causes.join(' | ').replace(/\s+/g, ' ')
  );
  await pm.close();
}

// Accessibilité : chaque vue et chaque onglet, en clair et en sombre, contre les règles d’axe-core
{
  const found = new Map();
  let states = 0;
  // Clair en français, sombre en anglais : les deux palettes et les deux langues, sans doubler la durée
  for (const [colorScheme, locale] of [
    ['light', 'fr-FR'],
    ['dark', 'en-US']
  ]) {
    const pa = await browser.newPage({ locale, viewport: { width: 1300, height: 900 }, colorScheme });
    await pa.goto(`file://${page_}`);
    await pa.evaluate(AXE);
    const audit = async where => {
      await pa.waitForTimeout(250);
      states++;
      const violations = await pa.evaluate(async () =>
        (await window.axe.run(document, { resultTypes: ['violations'] })).violations.map(v => ({
          id: `${v.impact} ${v.id}`,
          nodes: v.nodes.map(n => n.target.join(' '))
        }))
      );
      for (const v of violations) if (!found.has(v.id)) found.set(v.id, `${where} (${colorScheme}) : ${v.nodes[0]}`);
    };
    const tabs = async where => {
      const list = pa.locator('.view:not([hidden]) [role="tab"]:visible');
      for (let i = 0; i < (await list.count()); i++) {
        await list.nth(i).click();
        await audit(`${where}, onglet ${i + 1}`);
      }
    };
    await audit('accueil');
    for (const v of ['dsl', 'kibana', 'logs', 'ingest', 'tools', 'config', 'api']) {
      await pa.click(`.nav-item[data-view="${v}"]`);
      await audit(v);
      await tabs(v);
    }
    await pa.click('#view-api [data-doc="arch"]');
    await audit('architecture');
    await pa.click('.nav-item[data-view="tools"]');
    for (const t of ['grafana', 'watcher', 'schema', 'analyzers']) {
      await pa.click(`[data-tool="${t}"]`);
      await tabs(t);
    }
    // Le verdict et sa raison, le mapping à coller, les réglages dépliés
    await pa.click('.nav-item[data-view="dsl"]');
    await pa.fill('#view-dsl textarea', '{"query":{"bool":{"must_not":{"exists":{"field":"user"}}}}}');
    await pa.waitForTimeout(400);
    await pa.click('.why [data-act="map-open"]');
    await audit('mapping à ajouter');
    await pa.click('.nav-item[data-view="config"]');
    for (const s of await pa.locator('#cfg-form summary').all()) await s.click();
    await audit('réglages dépliés');
    await pa.click('.nav-item[data-view="home"]');
    const [chooser] = await Promise.all([pa.waitForEvent('filechooser'), pa.click('[data-act="home-files"]')]);
    await chooser.setFiles(
      ['kibana/supervision_web.ndjson', 'dsl/erreurs_5xx.json', 'schema/logs_app.txt'].map(f =>
        join(ROOT, 'examples', f)
      )
    );
    await pa.waitForSelector('#view-lot:not([hidden])');
    await audit('lot');
    await pa.close();
  }
  check(
    found.size === 0 && states > 60,
    `accessibilité : aucune violation axe-core sur ${states} écrans, en clair et en sombre`,
    [...found].map(([k, v]) => `${k} — ${v}`).join(' | ')
  );

  // Au clavier
  const pk = await browser.newPage({ locale: 'fr-FR', viewport: { width: 1300, height: 700 } });
  await pk.goto(`file://${page_}`);
  await pk.click('.nav-item[data-view="dsl"]');
  await pk.setInputFiles('#view-dsl input[type="file"]', [
    join(ROOT, 'examples', 'dsl', 'erreurs_5xx.json'),
    join(ROOT, 'examples', 'dsl', 'recherche_texte.json')
  ]);
  await pk.waitForTimeout(500);
  const chips = pk.locator('#view-dsl .file-chip');
  const n = await chips.count();
  await chips.last().locator('.x').focus();
  await pk.keyboard.press('Enter');
  await pk.waitForTimeout(200);
  check(
    n >= 2 && (await chips.count()) < n,
    'clavier : la croix d’un fichier se prend et se presse',
    `${n} puis ${await chips.count()}`
  );
  await pk.locator('#view-dsl [role="tab"][aria-selected="true"]').focus();
  const seen = [];
  for (const k of ['ArrowRight', 'End', 'ArrowRight', 'ArrowLeft', 'Home']) {
    await pk.keyboard.press(k);
    await pk.waitForTimeout(80);
    seen.push(
      await pk.evaluate(() => {
        const t = document.activeElement;
        const panel = document.getElementById(t.getAttribute('aria-controls'));
        return t.getAttribute('aria-selected') === 'true' && panel && panel.getAttribute('aria-labelledby') === t.id
          ? t.dataset.tab
          : '?';
      })
    );
  }
  check(
    seen[0] !== seen[1] && seen[2] === seen[4] && seen[1] === seen[3] && !seen.includes('?'),
    'clavier : flèches, Début et Fin parcourent les onglets, reliés à leur panneau',
    seen.join(' ')
  );
  // La version affichée, et une page Docs qui ne décrit que ce qui existe
  const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const shownVersion = await pk.locator('.version').innerText();
  await pk.click('.nav-item[data-view="api"]');
  const routes = await pk.locator('#view-api .endpoint code').allInnerTexts();
  const code = ['src/server.js', 'src/node/routes.js'].map(f => readFileSync(join(ROOT, f), 'utf8')).join('\n');
  const unknown = routes.map(r => r.split('?')[0]).filter(r => !code.includes(`'${r}'`));
  await pk.click('#view-api [data-doc="arch"]');
  const arch = await pk.locator('#view-arch').innerText();
  check(shownVersion === version, 'la page affiche sa version', shownVersion);
  check(
    routes.length > 12 && !unknown.length && !/React|Fastify|TypeScript|Peggy|OpenAPI|Monaco/.test(arch),
    'Docs : chaque route décrite existe, aucune technologie absente du projet',
    `inconnues : ${unknown.join(', ')}`
  );
  await pk.close();

  // Quitter avec un lot non téléchargé : le navigateur demande confirmation ; sans lot, ou une fois l’archive prise, non
  const leaves = async lot => {
    const pq = await browser.newPage({
      locale: 'fr-FR',
      viewport: { width: 1300, height: 800 },
      acceptDownloads: true
    });
    await pq.goto(`file://${page_}`);
    let asked = false;
    pq.on('dialog', d => {
      asked = d.type() === 'beforeunload';
      d.accept().catch(() => {});
    });
    await pq.click('.nav-item[data-view="dsl"]');
    if (lot) {
      await pq.click('.nav-item[data-view="home"]');
      const [chooser] = await Promise.all([pq.waitForEvent('filechooser'), pq.click('[data-act="home-files"]')]);
      await chooser.setFiles(['dsl/erreurs_5xx.json', 'logstash/routage.conf'].map(f => join(ROOT, 'examples', f)));
      await pq.waitForSelector('#view-lot:not([hidden])');
      if (lot === 'saved') await Promise.all([pq.waitForEvent('download'), pq.click('[data-act="lot-zip"]')]);
    }
    await pq.goto('about:blank').catch(() => {});
    await pq.waitForTimeout(200);
    await pq.close();
    return asked;
  };
  const got = [await leaves(false), await leaves(true), await leaves('saved')];
  check(got.join() === 'false,true,false', 'quitter avec un lot non téléchargé : confirmation demandée', got.join());
}

// Le choix de la langue : au premier affichage, puis sur place, sans rien perdre
{
  // Du français dans ce que la page montre : textes, infobulles, champs. « Français » est le nom du bouton de langue
  const frenchIn = pg =>
    pg.evaluate(() => {
      const FRENCH =
        /[àâçèêëîïôûùœ]|[a-z]é|é[a-z]|(?:^|[\s’'(])(?:le|la|les|des|du|une|est|sont|dans|pour|avec|sans|sur|aux|cette|votre|vos|aucun|aucune|champ|requête)(?=[\s.,:;)]|$)/i;
      // Le nom du bouton de langue, et l’analyseur « français » de l’onglet Analyseurs, dont l’exemple est du français
      const KNOWN = /^Français$|passer en français$|t[ée]l[ée]|[Œœ]/i;
      const out = new Set();
      const see = t => {
        const s = String(t || '')
          .replace(/\s+/g, ' ')
          .trim();
        if (s && !KNOWN.test(s) && FRENCH.test(s)) out.add(s.slice(0, 90));
      };
      const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        if (n.nodeType === Node.TEXT_NODE) {
          if (!n.parentElement.closest('script, style')) see(n.data);
          continue;
        }
        for (const a of ['title', 'aria-label', 'placeholder', 'alt']) see(n.getAttribute(a));
        if (n.tagName === 'TEXTAREA') for (const line of n.value.split('\n')) see(line);
      }
      return [...out];
    });
  const VIEWS = ['dsl', 'kibana', 'logs', 'ingest', 'tools', 'config', 'api'];
  const open = async (locale, query = '', size = { width: 1300, height: 900 }) => {
    const pg = await browser.newPage({ locale, viewport: size, acceptDownloads: true });
    pg.on('pageerror', e => errs.push(`pageerror ${e.message}`));
    await pg.goto(`file://${page_}${query}`);
    return pg;
  };
  const htmlLang = pg => pg.evaluate(() => document.documentElement.lang);

  const first = [];
  for (const [locale, query] of [
    ['fr-CA', ''],
    ['en-GB', ''],
    ['de-DE', ''],
    ['fr-FR', '?lang=en'],
    ['en-US', '?lang=fr'],
    ['fr-FR', '?lang=xx']
  ]) {
    const pg = await open(locale, query);
    first.push(await htmlLang(pg));
    await pg.close();
  }
  check(
    first.join() === 'fr,en,en,en,fr,fr',
    'langue au premier affichage : celle du navigateur, l’anglais sinon, ou celle du lien',
    first.join()
  );

  // Toute la page en anglais : chaque section, chaque exemple, chaque onglet
  const pe = await open('en-US');
  const left = new Map();
  let screens = 0;
  const look = async where => {
    await pe.waitForTimeout(200);
    screens++;
    for (const t of await frenchIn(pe)) if (!left.has(t)) left.set(t, where);
  };
  const tabs = async where => {
    const list = pe.locator('.view:not([hidden]) [role="tab"]:visible');
    for (let i = 0; i < (await list.count()); i++) {
      await list.nth(i).click();
      await look(`${where}, onglet ${i + 1}`);
    }
  };
  await look('accueil');
  for (const v of VIEWS) {
    await pe.click(`.nav-item[data-view="${v}"]`);
    await look(v);
    await tabs(v);
    const sel = pe.locator('.view:not([hidden]) [data-act="example"]:visible').first();
    if (!(await sel.count())) continue;
    const n = await sel.locator('option').count();
    for (let i = 0; i < n - 1; i++) {
      await sel.selectOption(String(i));
      await look(`${v}, exemple ${i + 1}`);
      await tabs(`${v}, exemple ${i + 1}`);
    }
  }
  await pe.click('.nav-item[data-view="ingest"]');
  await pe.click('#view-ingest [data-ingest="ls"]');
  await tabs('Logstash');
  for (const t of ['grafana', 'watcher', 'schema', 'analyzers']) {
    await pe.click('.nav-item[data-view="tools"]');
    await pe.click(`[data-tool="${t}"]`);
    await tabs(t);
  }
  await pe.click('.nav-item[data-view="home"]');
  await pe.click('[data-act="home-example"]');
  await pe.waitForSelector('#view-lot:not([hidden])');
  await look('lot');
  check(
    left.size === 0 && screens > 60,
    `page en anglais : aucun texte français sur ${screens} écrans`,
    [...left]
      .slice(0, 12)
      .map(([t, w]) => `${w} : « ${t} »`)
      .join(' | ')
  );
  await pe.close();

  // Changer de langue sur place : le verdict, le SQL et le texte saisi restent
  const pc = await open('fr-FR');
  await pc.click('.nav-item[data-view="dsl"]');
  const mine = '{"query":{"match":{"message":"délai dépassé"}},"size":0}';
  await pc.fill('#view-dsl textarea', mine);
  await pc.waitForTimeout(400);
  const seen = () =>
    pc.evaluate(() => ({
      input: document.querySelector('#view-dsl textarea').value,
      verdict: document.querySelector('#view-dsl .verdict, #view-dsl [data-role="verdict"]')?.textContent.trim(),
      view: document.querySelector('.nav-item[aria-current="page"]').dataset.view,
      button: document.querySelector('#lang-btn').textContent.trim()
    }));
  const before = await seen();
  await pc.click('#lang-btn');
  await pc.waitForTimeout(500);
  const after = await seen();
  check(
    after.input === mine && after.view === 'dsl' && after.button !== before.button && (await htmlLang(pc)) === 'en',
    'changer de langue garde la section et le texte saisi',
    JSON.stringify([before, after])
  );
  await pc.reload();
  const kept = await htmlLang(pc);
  await pc.click('#lang-btn');
  await pc.reload();
  check(kept === 'en' && (await htmlLang(pc)) === 'fr', 'la langue choisie est gardée au chargement suivant', kept);

  // Un exemple ouvert suit la langue ; le lot aussi, dans ses verdicts et ses causes
  await pc.click('.nav-item[data-view="kibana"]');
  const kb = () => pc.locator('#view-tools').innerText();
  const frText = await kb();
  await pc.click('#lang-btn');
  await pc.waitForTimeout(500);
  const enText = await kb();
  check(
    /Supervision du site web/.test(frText) && /Website monitoring/.test(enText) && !/Supervision du site/.test(enText),
    'un exemple ouvert passe dans la langue choisie',
    enText.slice(0, 200)
  );
  await pc.click('.nav-item[data-view="home"]');
  await pc.click('[data-act="home-example"]');
  await pc.waitForSelector('#view-lot:not([hidden])');
  const lotEn = await pc.locator('#view-lot').innerText();
  await pc.click('#lang-btn');
  await pc.waitForTimeout(400);
  const lotFr = await pc.locator('#view-lot').innerText();
  check(
    /to review|to rework/i.test(lotEn) && /à vérifier|à reprendre/i.test(lotFr) && !/to review|to rework/i.test(lotFr),
    'un lot ouvert change de langue sans se refermer',
    `${lotEn.slice(0, 150)} / ${lotFr.slice(0, 150)}`
  );
  await pc.close();

  // Sur téléphone : rien ne déborde, le bouton de langue reste atteignable
  const wide = [];
  for (const locale of ['fr-FR', 'en-US']) {
    const pt = await open(locale, '', { width: 360, height: 780 });
    for (const v of ['home', ...VIEWS]) {
      await pt.evaluate(view => document.querySelector(`.nav-item[data-view="${view}"]`).click(), v);
      await pt.waitForTimeout(150);
      const over = await pt.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      if (over > 0) wide.push(`${locale} ${v} +${over}`);
    }
    if (!(await pt.locator('#lang-btn').isVisible())) wide.push(`${locale} : bouton de langue caché`);
    await pt.close();
  }
  check(wide.length === 0, 'téléphone : aucune section ne déborde, dans les deux langues', wide.join(', '));
}

check(errs.length === 0, 'aucune erreur de page ni de console', errs.join(' | '));
await browser.close();
if (failed) {
  console.error(`\n${failed} vérification(s) en échec`);
  process.exit(1);
}
console.log('\nL’interface passe.');
