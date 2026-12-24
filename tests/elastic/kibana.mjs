#!/usr/bin/env node
/*
 * Les mêmes tableaux dans un vrai Kibana : une image de chaque côté, et les requêtes que Kibana envoie vraiment.
 *
 *   ELASTIC_INTEGRATIONS=… CLICKHOUSE_URL=… ES_URL=… KIBANA_URL=… PLAYWRIGHT_FROM=… \
 *     node tests/elastic/kibana.mjs --sortie=<dossier> [--images=N] [--ecarts] (--part=1/10 | paquet[/tableau]…)
 *
 * run.mjs compare la réponse d’Elasticsearch à une requête que Passerelle reconstruit : ce banc vérifie que cette requête
 * est bien celle de Kibana. Il importe les objets du paquet, ouvre chaque tableau sur la même fenêtre et les mêmes
 * documents, relève les recherches qui partent du navigateur et les met en forme canonique des deux côtés.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import * as E from '../../src/engine/index.js';
import { objects, packages } from './corpus.mjs';
import { runPackage } from './run.mjs';

const opt = n => (process.argv.find(a => a.startsWith(`--${n}=`)) || '').slice(n.length + 3);
const KB = process.env.KIBANA_URL;
const OUT = opt('sortie') || 'kibana-sortie';
const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM || import.meta.url)('playwright');
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);

/* ---------- Forme canonique d’une recherche ---------- */
const UNIT = { s: 1e3, m: 6e4, h: 36e5, d: 864e5, w: 6048e5 };
// « 2026-12-15T10:07:00.000Z||-120s » : Kibana envoie la date déjà calculée
const instant = v => {
  const [at, shift] = v.split('||');
  const m = /^([-+])(\d+)([smhdw])$/.exec(shift || '');
  return Date.parse(at) + (m ? (m[1] === '-' ? -1 : 1) * m[2] * UNIT[m[3]] : 0);
};
const sorted = v =>
  Array.isArray(v)
    ? v.map(sorted)
    : isObj(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map(k => [k, sorted(v[k])])
        )
      : v;
const text = v => JSON.stringify(sorted(v));
// Conditions à plat : bool imbriqués, must et filter confondus, écritures courtes
function clause(q) {
  if (!isObj(q)) return [];
  const [k] = Object.keys(q);
  const b = q[k];
  // Kibana ne demande que ce que montre la fenêtre de la carte ; la traduction porte sur le monde entier
  if (k === undefined || k === 'match_all' || k === 'geo_bounding_box') return [];
  if (k === 'bool') {
    const list = x => [].concat(b[x] || []);
    const all = [...list('must'), ...list('filter')].flatMap(clause);
    const not = list('must_not').map(x => `non ${clause(x).sort().join(' et ')}`);
    const any = list('should').map(x => clause(x).sort().join(' et '));
    if (any.length === 1) all.push(...list('should').flatMap(clause));
    else if (any.length) all.push(`ou(${any.sort().join(' | ')})`);
    return all.concat(not);
  }
  if (k === 'range') {
    const [f] = Object.keys(b);
    const { format, boost, time_zone, ...r } = b[f];
    const at = v =>
      typeof v !== 'string' ? v : /^\d{4}-\d\d-\d\dT/.test(v) ? instant(v) : /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v;
    return [text({ range: { [f]: Object.fromEntries(Object.entries(r).map(([x, v]) => [x, at(v)])) } })];
  }
  if (/^(match_phrase|match|term)$/.test(k)) {
    const [f] = Object.keys(b);
    const v = isObj(b[f]) ? (b[f].query ?? b[f].value) : b[f];
    return [text({ egal: { [f]: String(v) } })];
  }
  if (k === 'exists') return [text({ exists: { field: b.field } })];
  // Kibana protège le tiret d’un motif, qui n’a pas besoin de l’être
  if (k === 'wildcard') {
    const [f] = Object.keys(b);
    return [text({ wildcard: { [f]: String(isObj(b[f]) ? b[f].value : b[f]).replace(/\\([^*?\\])/g, '$1') } })];
  }
  if (k === 'query_string') return [text({ query_string: b.query })];
  return [text(q)];
}
// Agrégations : les noms disparaissent, une référence à une mesure devient la mesure elle-même
function aggs(a) {
  const own = {};
  for (const [name, d] of Object.entries(a || {})) own[name] = agg(d);
  return own;
}
function agg(raw) {
  let d = raw;
  // Dernière valeur : top_hits d’un document quand Kibana veut toutes les valeurs du champ, top_metrics sinon
  const h = d.top_hits;
  if (h && h.size === 1 && h.fields && h.fields.length === 1 && h._source === false) {
    const [[by, o]] = Object.entries([].concat(h.sort)[0]);
    d = { top_metrics: { metrics: { field: h.fields[0].field || h.fields[0] }, sort: { [by]: o.order || o } } };
  }
  const kids = aggs(d.aggs || d.aggregations);
  const t = Object.keys(d).find(k => !/^(aggs|aggregations|meta)$/.test(k));
  const ref = path => {
    const m = /^([^.>[]+)(.*)$/.exec(path);
    return m && kids[m[1]] ? `<${kids[m[1]]}>${/^[.[]/.test(m[2]) ? m[2] : ''}` : path;
  };
  let b = JSON.parse(JSON.stringify(d[t] || {}));
  if (t === 'filter') b = clause(b).sort();
  if (t === 'filters') b = Object.values(b.filters || {}).map(f => clause(f).sort());
  if (b.order)
    b.order = [].concat(b.order).map(o =>
      Object.entries(o)
        .map(([k, v]) => `${ref(k)} ${v}`)
        .join()
    );
  for (const k of ['shard_size', 'time_zone', 'format', 'keyed', 'precision_threshold', 'value_type']) delete b[k];
  if (b.extended_bounds)
    for (const k of ['min', 'max']) b.extended_bounds[k] = Date.parse(b.extended_bounds[k]) || b.extended_bounds[k];
  // 600s et 10m sont le même pas
  const step = /^(\d+)([smhdw])$/.exec(b.fixed_interval || '');
  if (step) b.fixed_interval = step[1] * UNIT[step[2]];
  // Une minute ou une heure de calendrier dure une minute ou une heure, en UTC
  const one = /^1([mh])$/.exec(b.calendar_interval || '');
  if (one) {
    b.fixed_interval = UNIT[one[1]];
    delete b.calendar_interval;
  }
  if (t === 'terms' && b.size === 10) delete b.size;
  if (t === 'range') b.ranges = (b.ranges || []).map(({ key, ...r }) => r);
  // Valeurs par défaut : 1 pour un terms, 0 pour un histogramme
  if (b.min_doc_count === (/histogram$/.test(t) ? 0 : 1)) delete b.min_doc_count;
  if (t === 'top_metrics') b.metrics = [].concat(b.metrics);
  if (t === 'top_metrics' && b.size === 1) delete b.size;
  if (/^geo\w+_grid$/.test(t)) delete b.bounds;
  // Pas automatique d’un histogramme de nombres : Kibana le tire du minimum et du maximum, la traduction aussi, en SQL
  if (t === 'histogram') for (const k of ['interval', 'extended_bounds', 'min_doc_count']) delete b[k];
  if (b.missing === '(vide)') b.missing = '__missing__';
  // Kibana réunit les centiles d’un même champ
  if (t === 'percentiles') delete b.percents;
  return `${t}${text(b)}{${[...new Set(Object.values(kids))].sort().join(',')}}`;
}
export function canonical(dsl) {
  const a = [...new Set(Object.values(aggs(dsl.aggs || dsl.aggregations)))].sort();
  return JSON.stringify({
    query: clause(dsl.query || {})
      .filter((x, i, l) => l.indexOf(x) === i)
      .sort(),
    ...(a.length
      ? { aggs: a }
      : {
          size: dsl.size,
          sort: []
            .concat(dsl.sort || [])
            .map(s => Object.keys(s)[0])
            .filter(f => f !== '_doc' && f !== '@timestamp')
        })
  });
}
// Mêmes requêtes à l’instant près : Kibana calcule « now-2d » quand il l’envoie, le banc à la minute où il a commencé
const near = (a, b, tolerance) => {
  const [x, y] = [a, b].map(t => t.match(/\b1[6-9]\d{11}\b/g) || []);
  const blank = t => t.replace(/\b1[6-9]\d{11}\b/g, '');
  return x.length === y.length && blank(a) === blank(b) && x.every((v, i) => Math.abs(v - y[i]) <= tolerance);
};

/* ---------- Kibana ---------- */
const recent = v => {
  const [a, b] = String(v || '0.0')
    .split('.')
    .map(Number);
  return a > 8 || (a === 8 && b >= 8);
};
async function importAll(pkg) {
  const list = objects(process.env.ELASTIC_INTEGRATIONS, pkg).map(o => {
    const { id, type, attributes, references, coreMigrationVersion, typeMigrationVersion, migrationVersion } = o;
    const a = Object.fromEntries(
      Object.entries(attributes).map(([k, v]) => [k, type === 'index-pattern' && isObj(v) ? JSON.stringify(v) : v])
    );
    return JSON.stringify({
      id,
      type,
      attributes: a,
      references: references || [],
      coreMigrationVersion,
      // Les deux formes de version ensemble : l’import refuse l’ancienne
      typeMigrationVersion:
        typeMigrationVersion || (recent(coreMigrationVersion) && (migrationVersion || {})[type]) || undefined,
      migrationVersion: recent(coreMigrationVersion) ? undefined : migrationVersion
    });
  });
  const form = new FormData();
  form.append('file', new Blob([`${list.join('\n')}\n`], { type: 'application/x-ndjson' }), 'export.ndjson');
  const r = await fetch(`${KB}/api/saved_objects/_import?overwrite=true`, {
    method: 'POST',
    headers: { 'kbn-xsrf': 'passerelle' },
    body: form
  });
  const b = await r.json();
  const bad = (b.errors || []).map(
    e =>
      `${e.type}:${e.id} ${e.error.type}${e.error.references ? ` ${e.error.references.map(x => x.id)}` : ''}${e.error.message ? ` ${e.error.message.slice(0, 200)}` : ''}`
  );
  console.log(
    `${pkg} : ${b.successCount} objets importés${bad.length ? `, refusés : ${bad.slice(0, 5).join(' ; ')}` : ''}${r.ok ? '' : ` HTTP ${r.status} ${JSON.stringify(b).slice(0, 300)}`}`
  );
}
const searches = post => {
  const b = JSON.parse(post);
  return (b.batch ? b.batch.map(x => x.request) : [b]).map(x => (x.params && x.params.body) || x.params || x);
};
async function visit(page, b, win, png) {
  const seen = [];
  const listen = q => {
    if (q.method() !== 'POST' || !/\/internal\/(b?search)/.test(q.url())) return;
    try {
      for (const s of searches(q.postData() || '{}'))
        seen.push({
          esql: typeof s.query === 'string' ? s.query : null,
          dsl: s,
          url: q.url().replace(/^.*\/internal/, '')
        });
    } catch {
      seen.push({ dsl: null, url: q.url() });
    }
  };
  page.on('request', listen);
  const iso = t => new Date(t).toISOString();
  const g = `(filters:!(),refreshInterval:(pause:!t,value:60000),time:(from:'${iso(win.from)}',to:'${iso(win.to - 1)}'))`;
  await page.goto(
    `${KB}/app/dashboards#/view/${encodeURIComponent(b.key.replace(/^dashboard:/, ''))}?embed=true&hide-filter-bar=true&_g=${encodeURIComponent(g)}`,
    { waitUntil: 'domcontentloaded' }
  );
  // Kibana dit combien de panneaux le tableau attend, et lesquels sont dessinés
  await page
    .waitForSelector('[data-shared-items-count], .dshDashboardViewport, .dashboardViewport', { timeout: 60000 })
    .catch(() => {});
  const total = b.groups.flatMap(x => x.panels).length;
  for (let i = 0, still = 0, last = -1; i < 60 && still < 4; i++) {
    await page.waitForTimeout(1000);
    const n = await page.evaluate(() => document.querySelectorAll('[data-render-complete="true"]').length);
    still = n === last && (n >= total || i > 12) ? still + 1 : 0;
    last = n;
  }
  if (png) {
    // Les messages de Kibana (sécurité, version) cachent des panneaux
    await page.addStyleTag({ content: '[data-test-subj="globalToastList"],.euiToast{display:none!important}' });
    await page.screenshot({ path: png, type: 'jpeg', quality: 72 });
  }
  page.off('request', listen);
  return seen;
}

let names = process.argv.slice(2).filter(a => !a.startsWith('--'));
if (opt('part')) {
  const [n, m] = opt('part').split('/').map(Number);
  names = packages(process.env.ELASTIC_INTEGRATIONS).filter((_, i) => i % m === n - 1);
}
const wanted = new Map();
for (const n of names) {
  const [pkg, id] = n.split('/');
  wanted.set(pkg, (wanted.get(pkg) || []).concat(id || []));
}
mkdirSync(OUT, { recursive: true });
// Un index au nom de flux de données (logs-x-y) : ce modèle, prioritaire, laisse le créer comme un index ordinaire
await fetch(`${process.env.ES_URL}/_index_template/passerelle-banc`, {
  method: 'PUT',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ index_patterns: ['logs-*', 'metrics-*', 'traces-*', 'synthetics-*'], priority: 5000 })
});
const browser = await chromium.launch();
let images = +(opt('images') || 0);
const total = { same: 0, missing: 0, esql: 0, esqlSame: 0, tiles: 0, boards: 0, apart: [] };
for (const [pkg, ids] of wanted) {
  const now = Math.floor(Date.now() / 60000) * 60000;
  // Un navigateur neuf par paquet : Kibana y garde la liste des champs d’une vue, et ignorerait ceux du paquet suivant
  const page = await browser.newPage({
    viewport: { width: 1500, height: 3000 },
    locale: 'fr-FR',
    timezoneId: 'UTC'
  });
  const taken = new Map();
  try {
    await runPackage(pkg, now, null, {
      // Deux motifs qui donneraient le même nom : le second index effacerait le premier
      naming: pattern => {
        const name = pattern
          ? pattern.split(',')[0].replace(/\*+/g, pkg.replace(/_/g, '')).toLowerCase()
          : `logs-${pkg.replace(/_/g, '')}`;
        const free = [name, ...Array.from({ length: 50 }, (_, i) => `${name}-${i + 2}`)].find(
          x => !taken.has(x) || taken.get(x) === pattern
        );
        taken.set(free, pattern);
        return free;
      },
      ready: () => importAll(pkg),
      board: async (b, p) => {
        const id = b.key.replace(/^dashboard:/, '');
        if (ids.length && !ids.some(x => id.includes(x))) return;
        const file = join(OUT, `${pkg}--${id}`);
        const shot = images > 0 && images-- > 0;
        const seen = await visit(page, b, p.win, shot ? `${file}.kibana.jpg` : null);
        const ours = b.groups
          .flatMap(g => g.panels)
          .flatMap(x => x.queries.map(q => ({ title: x.title, q, map: x.chart === 'map' || /^TSVB/.test(x.kind) })));
        const dsls = new Map();
        const owns = new Set();
        // Curseur de temps : Kibana n’interroge que la partie enregistrée de la période, Passerelle toute la période
        const slider = b.slider ? p.win.to - p.win.from : 0;
        const maps = new Set();
        for (const { title, q, map } of ours) {
          if (q.esql !== undefined) continue;
          const own = E.eqPanelWindow(q, p.win);
          const c = canonical(E.eqBindTime(q.asked || q.dsl, own.from, own.to));
          if (map) maps.add(c);
          if (q.time) owns.add(c);
          dsls.set(c, (dsls.get(c) || []).concat(title));
        }
        const theirs = new Set(
          seen.filter(x => x.dsl && !x.esql && (x.dsl.aggs || x.dsl.query)).map(x => canonical(x.dsl))
        );
        for (const c of dsls.keys()) {
          const tolerance = Math.max(slider, owns.has(c) ? 20 * 60000 : 0);
          const twin = !theirs.has(c) && tolerance && [...theirs].find(t => !dsls.has(t) && near(c, t, tolerance));
          if (twin) {
            theirs.delete(twin);
            theirs.add(c);
          }
        }
        const same = [...dsls].filter(([c]) => theirs.has(c));
        // Tuiles vectorielles d’une carte, TSVB : le serveur de Kibana écrit la requête, le navigateur ne la voit pas
        total.tiles += [...dsls].filter(([c]) => !theirs.has(c) && maps.has(c)).length;
        const missing = [...dsls].filter(([c]) => !theirs.has(c) && !maps.has(c));
        const extra = [...theirs].filter(c => !dsls.has(c));
        const esql = ours.filter(x => x.q.esql !== undefined);
        const flat = t => t.replace(/\s+/g, ' ').trim();
        const sent = new Set(seen.filter(x => x.esql).map(x => flat(x.esql)));
        const esqlSame = esql.filter(x => sent.has(flat(x.q.esql)));
        total.boards++;
        if (missing.length)
          total.apart.push({
            pkg,
            board: id,
            searches: seen.length,
            missing: missing.map(([c, t]) => [t[0], c]),
            extra
          });
        total.same += same.length;
        total.missing += missing.length;
        total.esql += esql.length;
        total.esqlSame += esqlSame.length;
        console.log(
          `${pkg} › ${b.title} : ${seen.length} recherches de Kibana ; ${same.length}/${dsls.size} requêtes reconstruites à l’identique${esql.length ? `, ES|QL ${esqlSame.length}/${esql.length}` : ''}`
        );
        if (process.argv.includes('--ecarts')) {
          for (const [c, t] of missing.slice(0, 6)) console.log(`  − ${t[0]} : ${c.slice(0, 900)}`);
          for (const c of extra.slice(0, 6)) console.log(`  + ${c.slice(0, 900)}`);
        }
      }
    });
  } catch (e) {
    console.log(`✗ ${pkg} : ${e.message.slice(0, 400)}`);
  }
  await page.close();
}
await browser.close();
writeFileSync(join(OUT, 'requetes.json'), JSON.stringify(total));
console.log(
  `Bilan : ${total.boards} tableaux ouverts, ${total.same} requêtes identiques à celles de Kibana, ${total.missing} non retrouvées, ${total.tiles} écrites par le serveur (tuiles de carte, TSVB) ; ES|QL ${total.esqlSame}/${total.esql}`
);
