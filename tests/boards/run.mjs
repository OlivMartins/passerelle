#!/usr/bin/env node
/*
 * Banc des tableaux de bord : chaque panneau de examples/kibana/supervision_web.ndjson, puis chaque forme de formes.mjs,
 * rejoué comme Kibana l’exécute sur Elasticsearch (« avant ») et, traduit, sur ClickHouse (« après »), puis comparé.
 *
 *   node tests/boards/run.mjs [--es=URL] [--require]
 *
 *   ES_URL ou --es     un vrai Elasticsearch (tests/differential/es.sh up) ; sinon, la doublure (doublure.mjs), qui
 *                      éprouve le banc et le rendu mais ne prouve rien sur Elasticsearch
 *   CLICKHOUSE_LOCAL   commande ClickHouse locale ; sans elle, la comparaison est ignorée (échec avec --require)
 *
 * Deux contre-épreuves gardent le banc honnête : une traduction faussée exprès, et des documents en moins d’un côté,
 * doivent toutes deux donner « écart ».
 */
import '../francais.mjs';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as E from '../../src/engine/index.js';
import { boardRun, boardSummary } from '../../src/node/boards.js';
import { DAY, END, ES_INDEX, INDEX, WINDOW, chDDL, chRow, documents, nested } from './dataset.mjs';
import { doublure } from './doublure.mjs';
import * as FORMES from './formes.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const rd = p => readFileSync(join(ROOT, p), 'utf8');
const arg = n => (process.argv.find(a => a.startsWith(`--${n}=`)) || '').slice(n.length + 3);
const ES = (arg('es') || process.env.ES_URL || '').replace(/\/+$/, '');
let failed = 0;
const check = (ok, name, detail) => {
  console.log(`${ok ? '✓' : '✗'} ${name}${ok || detail === undefined ? '' : ` — ${detail}`}`);
  if (!ok) failed++;
};

const NDJSON = rd('examples/kibana/supervision_web.ndjson');
const cfg = E.mergeConfig(E.DEFAULT_CONFIG, E.parseYAMLConfig(rd('examples/kibana/passerelle.yaml')));
const DASH = 'dashboard:9c1f0a2e-0000-4000-8000-00000000d101';
const read = (key, o) => E.kibanaBoard([NDJSON], cfg, Object.assign({ key }, o));
const panelsOf = b => b.groups.flatMap(g => g.panels);
const byTitle = (b, t) => panelsOf(b).find(p => p.title.startsWith(t));

/* ---------- A. Lecture : disposition, formes, filtres ---------- */
console.log('A. Lecture d’un tableau de bord');
{
  const b = read(DASH);
  const P = panelsOf(b);
  check(
    b.title === 'Supervision du site web' && b.seconds === 86400 && P.length === 11,
    'onze panneaux, période de 24 h'
  );
  check(
    P.map(p => p.chart).join() === 'xy,xy,xy,metric,xy,table,pie,table,metric,pie,text',
    'type de graphique de chaque panneau',
    P.map(p => p.chart).join()
  );
  const g = byTitle(b, 'Taux d’erreur').grid;
  check(g.x === 30 && g.w === 9 && g.h === 7, 'position et taille reprises de gridData', JSON.stringify(g));
  const by = byTitle(b, 'Requêtes par service').queries[0];
  check(
    by.shape.dims.map(d => `${d.name}:${d.role}`).join() === 'periode:x,service_name:by' && by.shape.stacked,
    'histogramme : temps en abscisses, services en séries empilées',
    JSON.stringify(by.shape)
  );
  // Kibana ajoute la requête et les filtres du tableau de bord à chaque panneau, même cité par référence
  check(
    P.every(p => p.queries.every(q => /service\.environment = 'production'/.test(q.sql))) &&
      !/service\.environment/.test(
        E.kibanaInventory([NDJSON], cfg, {}).entries.find(e => e.title === 'Requêtes par service').queries[0].sql
      ),
    'filtres du tableau de bord dans le SQL de chaque panneau (l’inventaire, lui, les signale à part)'
  );
  const inv = JSON.stringify(E.kibanaInventory([NDJSON], cfg, {}).entries.map(e => e.queries));
  check(!/"shape"|"statements"/.test(inv), 'l’inventaire n’expose ni les formes ni les instructions du rendu');
  check(read('dashboard:absent') === null, 'objet absent de l’export : null');
  const one = read('lens:9c1f0a2e-0000-4000-8000-00000000l003');
  check(
    panelsOf(one).length === 1 && panelsOf(one)[0].grid.w === 48,
    'une visualisation seule : un panneau en pleine largeur'
  );
  // Mesures d’appoint (tri, numérateur, filtre) : jamais affichées
  check(
    byTitle(b, 'Débit sortant')
      .queries.map(q => q.shape.values.map(v => v.path).join())
      .join(' | ') === 'sum | filter_ratio' && byTitle(b, 'Taux d’erreur').queries[0].shape.values.length === 1,
    'mesures affichées seulement'
  );
}
{
  // Sections (Kibana 9) et titre hostile
  const vis = {
    type: 'metric',
    params: {},
    data: { aggs: [{ id: '1', type: 'count', params: {}, schema: 'metric' }], searchSource: {} }
  };
  const evil = '<img src=x onerror=alert(1)>"';
  const nd = JSON.stringify({
    type: 'dashboard',
    id: 's',
    references: [],
    attributes: {
      title: evil,
      sections: [{ title: 'Repliée', gridData: { i: 'sec', y: 0 } }],
      panelsJSON: JSON.stringify([
        {
          type: 'visualization',
          panelIndex: 'a',
          gridData: { x: 0, y: 0, w: 12, h: 8, i: 'a' },
          embeddableConfig: { savedVis: { ...vis, title: evil } }
        },
        {
          type: 'visualization',
          panelIndex: 'b',
          gridData: { x: 0, y: 0, w: 12, h: 8, i: 'b', sectionId: 'sec' },
          embeddableConfig: { savedVis: { ...vis, title: 'B' } }
        }
      ])
    }
  });
  const b = E.kibanaBoard([nd], cfg, { key: 'dashboard:s' });
  check(b.groups.length === 2 && b.groups[1].title === 'Repliée', 'sections : un groupe de panneaux chacune');
  const html = E.boardGrid(b, { width: 900, data: p => E.boardSample(b, p, END) });
  check(!/<img/.test(html) && /&lt;img/.test(html), 'titres d’un export tiers : échappés dans le rendu');
}

/* ---------- B. Rendu ---------- */
console.log('B. Rendu');
{
  const b = read(DASH);
  const opt = w => ({ width: w, data: p => E.boardSample(b, p, END) });
  const html = E.boardGrid(b, opt(1100));
  check(html === E.boardGrid(b, opt(1100)), 'données fictives : même panneau, mêmes valeurs');
  for (const w of [330, 640, 1100, 1800]) {
    const h = E.boardGrid(b, opt(w));
    check(
      !/NaN|undefined|Infinity/.test(h) && (h.match(/<svg class="bd-svg"/g) || []).length === 6,
      `largeur ${w} : six graphiques, aucune coordonnée illisible`
    );
  }
  check(/bd-flow/.test(E.boardGrid(b, opt(330))) && !/bd-flow/.test(html), 'écran étroit : panneaux l’un sous l’autre');
  const p = byTitle(b, 'Requêtes par service');
  const none = E.boardPanel(p, { queries: [{ ch: [] }] }, { w: 400, h: 200 });
  check(/Aucune donnée/.test(none), 'aucune ligne : dit en toutes lettres, pas un graphique vide');
  // Dix services : huit dessinés, tous dans la vue « Valeurs »
  const many = Array.from({ length: 10 }, (_, i) => ({
    periode: '2026-10-02T00:00:00Z',
    service_name: `s${i}`,
    doc_count: 10 + i
  }));
  const chart = E.boardPanel(p, { queries: [{ ch: many }] }, { w: 400, h: 200 });
  const table = E.boardPanel(p, { queries: [{ ch: many }] }, { w: 400, h: 200, table: true });
  check(
    /2 autres/.test(chart) && /"Autres"|Autres/.test(chart) && /s0/.test(table) && /s9/.test(table),
    'plus de huit séries empilées : le reste est réuni, et lisible en valeurs'
  );
  // Une couleur par nom : la même des deux côtés, même si l’ordre des lignes change
  const sides = E.boardPanel(
    p,
    { queries: [{ es: many.slice(0, 3), ch: many.slice(0, 3).reverse() }] },
    { w: 900, h: 200, side: 'both' }
  );
  const [l, r] = sides.split('>ClickHouse</p>').map(s => [...s.matchAll(/class="bd-s(\d)"/g)].map(m => m[1]).join());
  check(l === r && l.length > 2, 'avant et après : mêmes couleurs, même échelle', `${l} / ${r}`);
}

{
  // Les formes que l’exemple n’a pas : chaque type de Kibana donne un dessin lisible, ou dit pourquoi il n’en a pas
  const agg = (id, type, schema, params) => ({ id, enabled: true, type, schema, params: params || {} });
  const time = agg('2', 'date_histogram', 'segment', { field: '@timestamp', interval: 'auto', min_doc_count: 1 });
  const terms = (id, schema, field) => agg(id, 'terms', schema, { field, size: 5, orderBy: '1', order: 'desc' });
  const vis = (type, aggs, params) => ({
    type: 'visualization',
    id: type,
    attributes: {
      title: type,
      visState: JSON.stringify({ type, aggs, params: params || {} }),
      kibanaSavedObjectMeta: { searchSourceJSON: '{}' }
    },
    references: []
  });
  const count = agg('1', 'count', 'metric');
  const lens = (visualizationType, visualization, columns) => ({
    type: 'lens',
    id: visualizationType + (visualization.preferredSeriesType || ''),
    references: [],
    attributes: {
      title: visualizationType,
      visualizationType,
      state: {
        visualization,
        datasourceStates: { formBased: { layers: { l: { columnOrder: Object.keys(columns), columns } } } }
      }
    }
  });
  const T = {
    label: 'temps',
    dataType: 'date',
    operationType: 'date_histogram',
    sourceField: '@timestamp',
    isBucketed: true,
    params: { interval: 'auto' }
  };
  const S = {
    label: 'hôte',
    dataType: 'string',
    operationType: 'terms',
    sourceField: 'host.name',
    isBucketed: true,
    params: { size: 3, orderBy: { type: 'column', columnId: 'n' }, orderDirection: 'desc' }
  };
  const N = {
    label: 'octets',
    dataType: 'number',
    operationType: 'sum',
    sourceField: 'http.response.bytes',
    isBucketed: false,
    params: { format: { id: 'bytes' } }
  };
  const xy = t => ({
    preferredSeriesType: t,
    layers: [{ layerId: 'l', seriesType: t, xAccessor: 't', splitAccessor: 's', accessors: ['n'] }]
  });
  // Spécification Vega en HJSON, comme l’éditeur de Kibana l’écrit
  const SPEC = `{
  // un commentaire
  data: { url: {
    index: logs-web-*
    body: { size: 0, aggs: { hotes: { terms: { field: "host.name" } } } }
  } }
  mark: bar
}`;
  let nth = 0;
  const carte = layers => ({
    type: 'map',
    id: `carte${nth++}`,
    attributes: { title: 'carte', layerListJSON: JSON.stringify(layers) },
    references: []
  });
  const couche = (type, source) => ({
    type: 'GEOJSON_VECTOR',
    label: type,
    sourceDescriptor: { type, metrics: [{ type: 'count' }], ...source }
  });
  const cases = [
    [vis('area', [count, time, terms('3', 'group', 'service.name')]), 'class="bd-a0"'],
    [vis('horizontal_bar', [count, terms('2', 'segment', 'host.name')]), 'bd-vl'],
    [vis('tagcloud', [count, terms('2', 'segment', 'url.path')]), 'bd-vl'],
    [vis('heatmap', [count, time, terms('3', 'group', 'host.name')]), 'bd-cell'],
    [vis('gauge', [agg('1', 'avg', 'metric', { field: 'event.duration' })]), 'bd-nums'],
    [vis('table', [count, terms('2', 'bucket', 'host.name')]), '<table'],
    [
      vis('histogram', [count, time, terms('3', 'group', 'service.name')], {
        seriesParams: [{ type: 'histogram', mode: 'normal' }]
      }),
      'class="bd-s1"'
    ],
    [
      vis('metrics', [], {
        type: 'top_n',
        time_field: '@timestamp',
        series: [{ id: 's', split_mode: 'terms', terms_field: 'host.name', metrics: [{ id: 'm', type: 'count' }] }]
      }),
      'bd-vl'
    ],
    [lens('lnsXY', xy('area_stacked'), { t: T, s: S, n: N }), 'class="bd-a1"'],
    [lens('lnsXY', xy('line'), { s: S, t: T, n: N }), 'class="bd-l1"'],
    [lens('lnsPie', { layers: [{ layerId: 'l', primaryGroups: ['s'], metrics: ['n'] }] }, { s: S, n: N }), 'bd-arc'],
    [
      lens('lnsHeatmap', { layerId: 'l', xAccessor: 't', yAccessor: 's', valueAccessor: 'n' }, { t: T, s: S, n: N }),
      'bd-cell'
    ],
    [vis('vega', [], { spec: '{}' }), 'Vega'],
    [vis('vega', [], { spec: SPEC }), '<table'],
    [carte([]), 'bd-land'],
    [carte([couche('ES_GEO_GRID', { geoField: 'source.geo.location', requestType: 'point' })]), 'class="bd-dot bd-s0"'],
    [carte([couche('ES_GEO_GRID', { geoField: 'source.geo.location', requestType: 'heatmap' })]), 'class="bd-warm"'],
    [carte([couche('ES_SEARCH', { geoField: 'source.geo.location', scalingType: 'MVT' })]), 'class="bd-dot bd-s0"'],
    [
      carte([
        couche('ES_PEW_PEW', { sourceGeoField: 'source.geo.location', destGeoField: 'destination.geo.location' })
      ]),
      'class="bd-flow0"'
    ],
    [
      carte([
        couche('ES_GEO_LINE', { geoField: 'source.geo.location', splitField: 'host.name', sortField: '@timestamp' })
      ]),
      'class="bd-l0"'
    ],
    [
      carte([
        {
          type: 'GEOJSON_VECTOR',
          sourceDescriptor: { type: 'EMS_FILE', id: 'world_countries' },
          joins: [
            {
              leftField: 'iso2',
              right: { type: 'ES_TERM_SOURCE', term: 'source.geo.country_iso_code', metrics: [{ type: 'count' }] }
            }
          ]
        }
      ]),
      'class="bd-land bd-q'
    ],
    [
      {
        type: 'links',
        id: 'liens',
        attributes: {
          title: 'liens',
          links: [{ type: 'externalLink', destination: 'https://example.com', label: 'Guide' }]
        },
        references: []
      },
      '<p>Guide</p>'
    ]
  ];
  for (const [o, must] of cases) {
    const b = E.kibanaBoard([JSON.stringify(o)], cfg, { key: `${o.type}:${o.id}` });
    const html = E.boardGrid(b, { width: 700, data: p => E.boardSample(b, p, END) });
    check(
      html.includes(must) && !/NaN|undefined|Infinity/.test(html),
      `forme : ${o.attributes.title}${o.id.replace(o.attributes.title, ' ')}`,
      html.slice(0, 400)
    );
  }
}

// Dessins relevés dans un vrai Kibana : ce que chaque réglage de Lens change au rendu
{
  const at = i => `2026-10-02T0${i}:00:00Z`;
  const time = { name: 't', kind: 'time', label: 't', role: 'x' };
  const cat = (name, role) => ({ name, kind: 'category', label: name, ...(role && { role }) });
  const val = (path, more) => ({ path, label: path, ...more });
  const draw = (chart, shape, rows, more = {}, o = {}) =>
    E.boardPanel(
      { chart, key: 'k', title: 'T', issues: [], queries: [{ shape }], ...more },
      { queries: [{ ch: rows }] },
      { w: 600, h: 240, side: 'ch', ...o }
    );
  const heights = (html, c) =>
    [...html.matchAll(new RegExp(`class="${c}" d="M[\\d.]+ ([\\d.]+)`, 'g'))].map(m => +m[1]);
  // Réparti sur trois heures, une seule vide au milieu
  const rows = [
    { t: at(1), a: 4, b: 2 },
    { t: at(2), a: 0, b: -2 },
    { t: at(3), a: 2, b: 2 },
    { t: at(5), a: 2, b: 2 }
  ];
  const line = (fit, empty) =>
    draw('xy', { dims: [time], values: [val('a', { empty })], mark: 'line', ...(fit && { fit }) }, rows);
  const runs = html =>
    (html.match(/class="bd-l0"/g) || []).length + (html.match(/<circle class="bd-s0"/g) || []).length;
  check(runs(line()) === 2, 'courbe : une tranche sans document laisse un trou, à sa place sur l’axe');
  check(runs(line('Linear', true)) === 1, 'courbe : trous comblés quand Lens le demande (fittingFunction)');
  check(runs(line(null, true)) === 3, 'courbe : un compte vidé à zéro (emptyAsNull) est un trou');
  check((line().match(/class="bd-hit"/g) || []).length === 5, 'axe de temps : une place par tranche, même vide');
  const wide = draw(
    'xy',
    { dims: [time], values: [val('a')], mark: 'bar' },
    rows,
    {},
    {
      span: { from: Date.parse(at(0)), to: Date.parse(at(8)) }
    }
  );
  check((wide.match(/class="bd-hit"/g) || []).length === 8, 'axe de temps : toute la période, pas les seules données');
  const signed = draw('xy', { dims: [time], values: [val('a'), val('b')], mark: 'bar', stacked: true }, rows);
  check(/−2|-2/.test(signed) && /bd-zero/.test(signed), 'valeurs négatives : empilées sous le zéro, avec leur échelle');
  check(heights(signed, 'bd-s1').length === 4, 'valeurs négatives : dessinées, pas rabattues à zéro');
  const nested = [
    { x: 'a', y: 'u', n: 3 },
    { x: 'a', y: 'v', n: 1 },
    { x: 'b', y: 'u', n: 4 }
  ];
  const two = { dims: [cat('x'), cat('y')], values: [val('n')] };
  const pie = draw('pie', two, nested);
  check(
    (pie.match(/bd-r1/g) || []).length === 3 && (pie.match(/<li>/g) || []).length === 2 && /a › v/.test(pie),
    'secteurs à deux regroupements : deux couronnes, une couleur par valeur du premier'
  );
  const tree = draw('pie', two, nested, { form: 'treemap' });
  const boxes = [...tree.matchAll(/<rect class="bd-t\d" [^>]*width="([\d.]+)" height="([\d.]+)"/g)].map(
    m => (+m[1] + 2) * (+m[2] + 2)
  );
  const total = boxes.reduce((x, y) => x + y, 0);
  check(
    boxes.length === 3 && Math.abs(total / (600 * 240) - 1) < 0.01 && Math.abs(boxes[0] / total - 3 / 8) < 0.01,
    'compartimentage (treemap) : surfaces proportionnelles, sans vide',
    JSON.stringify(boxes)
  );
  const across = draw('table', { dims: [cat('x'), cat('y', 'col')], values: [val('n')] }, nested);
  check(
    />u<\/th>/.test(across) &&
      />v<\/th>/.test(across) &&
      (across.match(/<tr>/g) || []).length === 3 &&
      /–/.test(across),
    'tableau : un regroupement mis en travers donne une colonne par valeur'
  );
  check(
    /9[\s\u202f\u00a0]045[\s\u202f\u00a0]367/.test(
      draw('table', { dims: [cat('x')], values: [val('n')] }, [{ x: 'a', n: 9045367 }])
    ),
    'tableau : le nombre entier, pas « 9 M »'
  );
  const wideTable = {
    chart: 'table',
    key: 'k',
    queries: [
      {
        dsl: {},
        shape: { dims: Array.from({ length: 12 }, (_, i) => cat(`champ${i}`)), values: [val('_count')] }
      }
    ]
  };
  const sample = E.boardSample({ seconds: 900 }, wideTable, END).queries[0].ch;
  check(
    sample.length > 0 && sample.length <= 2000 && 'champ11' in sample[0],
    'données fictives : douze regroupements ne font pas des millions de lignes',
    String(sample.length)
  );
  // Deux couches : sur les mêmes axes si elles ont la même unité et le même côté, comme dans Lens
  const layers = (more, rows2 = rows) =>
    E.boardPanel(
      {
        chart: 'xy',
        key: 'k',
        title: 'T',
        issues: [],
        queries: [
          { title: 'Couche 1', shape: { dims: [time], values: [val('a')], mark: 'bar' } },
          { title: 'Couche 2', shape: { dims: [time], values: [val('b')], mark: 'line', ...more } }
        ]
      },
      { queries: [{ ch: rows }, { ch: rows2 }] },
      { w: 600, h: 240, side: 'ch' }
    );
  const svgs = html => (html.match(/<svg class="bd-svg"/g) || []).length;
  const both = layers();
  check(
    svgs(both) === 1 &&
      /class="bd-s0"/.test(both) &&
      /class="bd-l1"/.test(both) &&
      (both.match(/<li>/g) || []).length === 2,
    'deux couches de même unité : un seul graphique, barres et courbe'
  );
  check(svgs(layers({ axis: 'right' })) === 2, 'deux couches, une sur l’axe de droite : deux graphiques');
  check(
    svgs(layers({ values: [val('b', { format: 'bytes' })] })) === 2,
    'deux couches d’unités différentes : deux graphiques, jamais deux échelles sur un dessin'
  );
  check(
    (layers({}, [{ t: at(4), b: 3 }]).match(/class="bd-hit"/g) || []).length === 5,
    'deux couches : l’axe réunit leurs tranches'
  );
  const rounded = draw('table', { dims: [cat('x')], values: [val('n', { format: 'number.0' })] }, [
    { x: 'a', n: 96.75 }
  ]);
  check(/>97</.test(rounded), 'décimales : celles que le panneau demande');
  const flat = draw('xy', { dims: [cat('x', 'x'), cat('y', 'by')], values: [val('n')], mark: 'hbar' }, nested);
  check(
    (flat.match(/<rect class="bd-s/g) || []).length === 3,
    'barres horizontales de plusieurs séries : groupées par ligne'
  );
  const below = draw('xy', { dims: [cat('x', 'x')], values: [val('n')], mark: 'hbar' }, [
    { x: 'a', n: 6 },
    { x: 'b', n: -3 }
  ]);
  check(
    /matrix\(-1/.test(below) && /[-−]3</.test(below),
    'barres horizontales : une valeur négative va à gauche du zéro'
  );
  const kpi = E.boardPanel(
    {
      chart: 'metric',
      key: 'k',
      title: 'T',
      hideTitle: true,
      issues: [],
      queries: [
        { shape: { dims: [], values: [val('n')] } },
        { shape: { dims: [time], values: [val('a')], mark: 'area', trend: true } }
      ]
    },
    { queries: [{ ch: [{ n: 42 }] }, { ch: rows }] },
    { w: 260, h: 42, side: 'ch' }
  );
  check(
    />42</.test(kpi) && /bd-a0/.test(kpi) && !/bd-ax/.test(kpi),
    'chiffre et sa tendance : la courbe à côté, sans axes'
  );
}

/* ---------- Apparence : couleurs, seuils, jauges ---------- */
console.log('B bis. Apparence d’un panneau Lens');
{
  const at = (p, v, lo, hi) => E.paintAt(E.paintOf({ params: p }, 'cell'), v, lo, hi);
  // Palette « custom » : colorStops dit où chaque couleur commence
  const own = {
    rangeType: 'number',
    rangeMin: null,
    rangeMax: null,
    continuity: 'all',
    colorStops: [
      { color: '#00aa00', stop: null },
      { color: '#ffcc00', stop: 0.7 },
      { color: '#ff0000', stop: 0.9 }
    ],
    stops: [
      { color: '#00aa00', stop: 0.7 },
      { color: '#ffcc00', stop: 0.9 },
      { color: '#ff0000', stop: null }
    ]
  };
  check(
    [-3, 0.69, 0.7, 0.899, 0.9, 40].map(v => at(own, v)).join() === '#00aa00,#00aa00,#ffcc00,#ffcc00,#ff0000,#ff0000' &&
      at(own, null) === null,
    'palette par valeur : la borne appartient à la couleur du dessus'
  );
  const some = { ...own, continuity: 'above', rangeMin: 0.7, colorStops: own.colorStops.slice(1).map(x => ({ ...x })) };
  check(at(some, 0.5) === null && at(some, 0.7) === '#ffcc00', 'sous la première borne : aucune couleur');
  const under = { ...own, continuity: 'below', rangeMax: 1 };
  check(at(under, 1.1) === null && at(under, 0.95) === '#ff0000', 'au-dessus de la dernière : aucune couleur');
  // Palettes nommées : « stops » y est une borne haute, ou basse, selon la version de Kibana
  const upper = [2, 4, 6].map((stop, i) => ({ color: `#00000${i}`, stop }));
  const lower = [0, 2, 4].map((stop, i) => ({ color: `#00000${i}`, stop }));
  const named = { rangeType: 'number', rangeMin: 0, rangeMax: null, continuity: 'above', colorStops: [] };
  check(
    [1, 3, 5].every(
      (v, i) => at({ ...named, stops: upper }, v) === `#00000${i}` && at({ ...named, stops: lower }, v) === `#00000${i}`
    ),
    'palette nommée : bornes hautes et bornes basses, mêmes couleurs'
  );
  check(
    at({ ...named, rangeType: 'percent', stops: lower.map(x => ({ ...x, stop: x.stop * 20 })) }, 50, 0, 100) ===
      '#000001',
    'palette en parts : rapportée à l’étendue des valeurs'
  );
  check(E.inkOn('#FCD883') === '#101a20' && E.inkOn('#1b2a33') === '#ffffff', 'encre lisible sur chaque fond');
  check(
    [
      [0.123, 'percent.1'],
      [2048, 'bytes~/s'],
      [12.5, 'number.1~ ms'],
      [93780, 'duration:seconds'],
      [4500000, 'duration:nanoseconds']
    ]
      .map(([v, f]) => E.boardNumber(v, f).replace(/[\u00a0\u202f]/g, ' '))
      .join(' | ') === '12,3 % | 2 Kio/s | 12,5 ms | 1 j 2 h | 4,5 ms',
    'formats de Lens : décimales, texte après le nombre, durées'
  );
}
{
  // Un tableau de bord qui a tout : l’exemple de supervision, avec des valeurs choisies
  const text = rd('examples/supervision/tableaux.ndjson');
  const conf = E.mergeConfig(E.DEFAULT_CONFIG, E.parseYAMLConfig(rd('examples/supervision/passerelle.yaml')));
  const board = key => E.kibanaBoard([text], conf, { key: `dashboard:sre-${key}`, seconds: 86400 });
  const panel = (b, t) => panelsOf(b).find(p => p.title === t);
  const draw = (p, rows, o) =>
    E.boardPanel(p, { queries: rows.map(ch => ({ ch })) }, { w: 500, h: 220, tz: 'UTC', side: 'ch', ...o });
  const cpu = panel(board('cpu'), 'Les dix machines les plus occupées');
  const sh = cpu.queries[0].shape;
  check(
    cpu.queries.length === 1 && sh.refs.map(r => r.value).join() === '0.7,0.9' && sh.extent.join() === '0,1',
    'lignes de référence à valeur fixe : aucune requête de plus ; bornes de l’axe lues'
  );
  const [by, x] = [sh.dims.find(d => d.role === 'by').name, sh.dims.find(d => d.role === 'x').name];
  const rows = Array.from({ length: 12 }, (_, i) =>
    Array.from({ length: 10 }, (_, k) => ({
      [by]: `h${k}`,
      [x]: `2026-12-24 0${Math.floor(i / 2)}:${i % 2 ? '3' : '0'}0:00`,
      [sh.values[0].path]: 0.1 + k / 40
    }))
  ).flat();
  const svg = draw(cpu, [rows]);
  check(
    (svg.match(/class="bd-ref"/g) || []).length === 2 &&
      />Alerte</.test(svg) &&
      />100 %</.test(svg.replace(/[\u00a0\u202f]/g, ' ')),
    'les deux seuils et l’axe jusqu’à 100 %'
  );
  check(
    (svg.match(/bd-faint/g) || []).length === 2 && /2 autres/.test(svg),
    'au-delà de huit courbes : les suivantes en gris, et la légende les compte'
  );
  // Seuils serrés : chaque nom reste plus près de son trait que de l’autre, sans toucher ni l’un ni l’autre
  const tight = [105, 115, 130, 150, 260].map(h => {
    const low = draw(cpu, [rows], { h });
    const at = [
      ...low.matchAll(/class="bd-ref" d="M[\d.]+ ([\d.]+)H.*?<text class="bd-rl" x="([\d.]+)" y="([\d.]+)"/g)
    ].map(m => m.slice(1).map(Number));
    return (
      at.length === 2 &&
      at.every(([line, , row], i) => {
        const other = at[1 - i];
        const mid = row - 4;
        return (
          Math.abs(mid - line) < Math.abs(mid - other[0]) &&
          !(other[0] > row - 9 && other[0] < row + 2) &&
          (Math.abs(row - other[2]) >= 12 || at[0][1] !== at[1][1])
        );
      })
    );
  });
  check(!tight.includes(false), 'deux seuils serrés : chaque nom se lit avec son trait', tight);
  const state = panel(board('parc'), 'État de chaque machine sur la période');
  const q = state.queries[0].shape;
  const line = (host, p95) =>
    Object.fromEntries([
      ...q.dims.map(d => [d.name, host]),
      ...q.values.map(v => [v.path.split('.')[0], v.label === 'Processeur, p95' ? p95 : 0.05])
    ]);
  const table = draw(state, [[line('calme', 0.2), line('chaude', 0.95), line('vide', null), line('tiede', 0.75)]]);
  check(
    [...table.matchAll(/<tr><td>(\w+)/g)].map(m => m[1]).join() === 'chaude,tiede,calme,vide',
    'tableau rangé par la colonne choisie dans son en-tête, les cases vides en bas'
  );
  check(
    /<td class="n" style="background:#F6726A;color:#101a20">95/.test(table) &&
      (table.match(/background:/g) || []).length === 2,
    'cases colorées au-dessus des seuils, et elles seules',
    table.match(/<td class="n" style[^<]*/g)
  );
  const gauge = panel(board('machine'), 'Processeur');
  const g = draw(gauge, [[{ [gauge.queries[0].shape.values[0].path]: 0.93 }]], { w: 180, h: 120 });
  check(
    gauge.queries[0].shape.gauge.max === 1 && /style="fill:#F6726A"/.test(g) && /class="bd-track"/.test(g),
    'jauge : ses bornes, ses bandes, la couleur de la valeur'
  );
  const nothing = draw(panel(board('espace'), 'Les partitions les plus pleines'), [[]]);
  check(/bd-none/.test(nothing), 'barres horizontales sans aucune ligne : un message, pas une erreur');
}

/* ---------- C. Avant / après ---------- */
console.log(`C. Avant / après (${ES ? `Elasticsearch ${ES}` : 'doublure d’Elasticsearch'})`);
const [CH_BIN, ...CH_PRE] = (process.env.CLICKHOUSE_LOCAL || 'clickhouse-local').split(' ');
let hasCH = true;
try {
  execFileSync(CH_BIN, [...CH_PRE, '--version'], { stdio: 'ignore' });
} catch {
  hasCH = false;
}
if (!hasCH) {
  if (process.argv.includes('--require')) check(false, 'clickhouse local introuvable (CLICKHOUSE_LOCAL)');
  else console.log('- ignoré : clickhouse local introuvable (CLICKHOUSE_LOCAL)');
} else {
  const docs = documents();
  const dir = mkdtempSync(join(tmpdir(), 'passerelle-boards-'));
  const ch = sql =>
    execFileSync(
      CH_BIN,
      [
        ...CH_PRE,
        '--path',
        dir,
        '--multiquery',
        '--output-format=JSONEachRow',
        '--date_time_output_format=iso',
        '--output_format_json_quote_64bit_integers=0',
        '--output_format_json_quote_denormals=1'
      ],
      {
        input: sql,
        encoding: 'utf8',
        maxBuffer: 256e6,
        stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, TZ: 'UTC' }
      }
    );
  const sql = s => {
    try {
      return {
        rows: ch(s)
          .split('\n')
          .filter(Boolean)
          .map(l => JSON.parse(l))
      };
    } catch (e) {
      return {
        error: (/Code: \d+\. DB::Exception: [^\n]*/.exec(String(e.stderr)) || [String(e.message)])[0].slice(0, 260)
      };
    }
  };
  try {
    ch(
      `${chDDL(cfg.clickhouse.tables['logs.web'].columns)}\nINSERT INTO logs.web FORMAT JSONEachRow\n${docs.map(d => JSON.stringify(chRow(d))).join('\n')}\n`
    );
    let search;
    if (ES) {
      const call = async (path, method, body, type) => {
        const r = await fetch(ES + path, { method, headers: { 'content-type': type || 'application/json' }, body });
        return { status: r.status, body: await r.json().catch(() => ({})) };
      };
      await call(`/${INDEX}`, 'DELETE');
      const made = await call(`/${INDEX}`, 'PUT', JSON.stringify(ES_INDEX));
      if (made.status !== 200) throw new Error(`création de l’index : ${JSON.stringify(made.body).slice(0, 300)}`);
      for (let i = 0; i < docs.length; i += 5000) {
        const bulk = docs
          .slice(i, i + 5000)
          .map(d => `{"index":{}}\n${JSON.stringify(nested(d))}\n`)
          .join('');
        const r = await call(`/${INDEX}/_bulk?refresh=true`, 'POST', bulk, 'application/x-ndjson');
        if (r.status !== 200 || r.body.errors) throw new Error(`chargement : ${JSON.stringify(r.body).slice(0, 300)}`);
      }
      search = (_, dsl) => call(`/${INDEX}/_search`, 'POST', JSON.stringify({ track_total_hits: true, ...dsl }));
    } else {
      const play = doublure(docs);
      search = async (_, dsl) => play(dsl);
    }
    const run = async (io, title) => {
      const b = read(DASH, { seconds: DAY / 1000 });
      if (title) for (const g of b.groups) g.panels = g.panels.filter(p => p.title.startsWith(title));
      b.results = await boardRun(b, cfg, WINDOW, io);
      return b;
    };
    const b = await run({ search, sql });
    // Elasticsearch 8 et suivants : sur les tranches de 50 documents, le p95 suit une autre règle d’interpolation
    const LATENCY = 'Latence moyenne et p95 par heure';
    const major = ES ? parseInt((await (await fetch(ES)).json()).version.number, 10) : 7;
    const expected = {
      [LATENCY]: major >= 8 ? 'inconclusive' : 'identical'
    };
    for (const p of panelsOf(b)) {
      const r = b.results[p.key];
      if (p.chart === 'text') continue;
      const want = expected[p.title] || 'identical';
      const rows = r.queries.reduce((n, q) => n + (q.ch || []).length, 0);
      check(
        r.state === want && rows > 0,
        `${p.title} : ${E.BOARD_STATES[r.state]}, ${rows} ligne(s)`,
        `attendu ${want} ; ${r.reason} ${(r.diffs || []).join(' ; ')}`
      );
    }
    // Le total du graphique est celui des documents : aucune tranche ni aucun groupe perdu en route
    const total = docs.filter(d => {
      const t = Date.parse(d['@timestamp']);
      return (
        t >= WINDOW.from && t < WINDOW.to && d['service.environment'] === 'production' && d['url.path'] !== '/health'
      );
    }).length;
    const drawn = b.results[byTitle(b, 'Requêtes par service').key].queries[0].ch.reduce((n, r) => n + r.doc_count, 0);
    check(drawn === total, `Requêtes par service : ${total} documents dans le graphique`, drawn);

    // Les opérations de Lens et les visualisations que l’exemple n’a pas (formes.mjs). La doublure ne les connaît pas
    // toutes : sans Elasticsearch, seul le SQL est joué.
    const forms = E.kibanaBoard([FORMES.NDJSON], cfg, { key: FORMES.CLE, seconds: DAY / 1000 });
    check(panelsOf(forms).length === FORMES.PANNEAUX.length, `${FORMES.PANNEAUX.length} formes lues`);
    forms.results = await boardRun(forms, cfg, WINDOW, { search: ES ? search : null, sql });
    for (const p of panelsOf(forms)) {
      const r = forms.results[p.key];
      const errors = r.queries.map(q => q.chError || q.error).filter(Boolean);
      const rows = r.queries.reduce((n, q) => n + (q.ch || []).length, 0);
      const want = ES ? FORMES.attendu(p.title, major) : undefined;
      check(
        rows > 0 && !errors.length && r.state === want,
        `${p.title} : ${ES ? E.BOARD_STATES[r.state] : 'SQL joué'}, ${rows} ligne(s)`,
        `${want ? `attendu ${want} ; ` : ''}${r.reason || ''} ${(r.diffs || []).join(' ; ')} ${errors.join(' ; ')}`
      );
    }

    // Contre-épreuves
    const wrong = await run({ search, sql: s => sql(s.replace('>= 500', '> 500')) }, 'Taux d’erreur');
    check(
      panelsOf(wrong).every(p => wrong.results[p.key].state === 'different'),
      'contre-épreuve : un seuil faussé dans le SQL donne « écart »'
    );
    const es8 = doublure(docs, { es8: true });
    const other = await run({ search: async (_, d) => es8(d), sql }, LATENCY);
    check(
      panelsOf(other).every(
        p => other.results[p.key].state === 'inconclusive' && /autre estimateur/.test(other.results[p.key].reason)
      ),
      'centile interpolé autrement par Elasticsearch 8 : « non concluant », avec la raison'
    );
    const median = await run(
      { search: async (_, d) => es8(d), sql: s => sql(s.replace(/(quantiles\w+)\(0\.95\)/, '$1(0.5)')) },
      LATENCY
    );
    check(
      panelsOf(median).every(p => median.results[p.key].state === 'different'),
      'contre-épreuve : un autre centile dans le SQL reste un « écart »'
    );
    const less = doublure(docs.filter((d, i) => i % 97 || d['http.response.status_code'] < 500));
    const lost = await run({ search: async (_, d) => less(d), sql }, 'Erreurs 5xx récentes');
    check(
      panelsOf(lost).every(p => lost.results[p.key].state === 'different'),
      'contre-épreuve : des documents en moins d’un côté donnent « écart »'
    );
    const alone = await run({ search: null, sql }, 'Requêtes par service');
    check(
      panelsOf(alone).every(p => !alone.results[p.key].state && alone.results[p.key].queries[0].ch.length),
      'sans Elasticsearch : les lignes de ClickHouse, aucun état de comparaison'
    );

    const rep = {
      kind: 'dashboards',
      generated_at: new Date(END).toISOString(),
      passerelle: 'banc',
      engines: { Elasticsearch: ES || 'doublure', ClickHouse: 'local' },
      window: { from: new Date(WINDOW.from).toISOString(), to: new Date(WINDOW.to).toISOString() },
      notes: [],
      boards: [b],
      summary: boardSummary([b])
    };
    const html = E.boardReportHTML(rep);
    check(
      (html.match(/>Elasticsearch<\/p>/g) || []).length >= 10 &&
        !/NaN|undefined/.test(html.replace(/<script>[\s\S]*<\/script>/, '')) &&
        !/(src|href)="https?:/.test(html),
      `rapport HTML autonome : ${Math.round(html.length / 1024)} Kio, aucune ressource externe`
    );
  } catch (e) {
    check(false, 'banc avant / après', e.message);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
console.log(failed ? `\n${failed} vérification(s) en échec` : '\nTableaux de bord : tout passe.');
process.exit(failed ? 1 : 0);
