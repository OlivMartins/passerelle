/*
 * Second tableau de bord du banc : les opérations de Lens et les types de visualisation que l’exemple public n’a pas.
 * Chaque panneau est rejoué comme Kibana l’exécute sur Elasticsearch, puis, traduit, sur ClickHouse. Les colonnes et les
 * agrégations ont la forme qu’écrit Kibana 8.
 */
const DATA_VIEW = 'vue-journaux';
const F = 'event.duration';

/* ---------- Lens ---------- */
const TEMPS = {
  label: 'heure',
  dataType: 'date',
  operationType: 'date_histogram',
  sourceField: '@timestamp',
  isBucketed: true,
  scale: 'interval',
  params: { interval: '1h' }
};
const mesure = (operationType, sourceField, o = {}) => ({
  label: `${operationType} ${sourceField || ''}`.trim(),
  dataType: 'number',
  isBucketed: false,
  operationType,
  ...(sourceField ? { sourceField } : {}),
  ...o
});
const nombre = o => mesure('count', '___records___', o);
const groupes = (sourceField, size, columnId, o = {}) => ({
  label: sourceField,
  dataType: 'string',
  operationType: 'terms',
  sourceField,
  isBucketed: true,
  params: {
    size,
    orderBy: columnId ? { type: 'column', columnId } : { type: 'alphabetical' },
    orderDirection: columnId ? 'desc' : 'asc',
    otherBucket: false,
    missingBucket: false,
    ...o
  }
});
const lens = (title, visualizationType, visualization, columns) => ({
  type: 'lens',
  title,
  config: {
    attributes: {
      title,
      visualizationType,
      references: [{ type: 'index-pattern', id: DATA_VIEW, name: 'indexpattern-datasource-layer-l' }],
      state: {
        query: { language: 'kuery', query: '' },
        filters: [],
        visualization,
        datasourceStates: { formBased: { layers: { l: { columnOrder: Object.keys(columns), columns } } } }
      }
    }
  }
});
const courbe = (title, columns, accessors = ['m']) =>
  lens(
    title,
    'lnsXY',
    {
      preferredSeriesType: 'line',
      layers: [{ layerId: 'l', layerType: 'data', seriesType: 'line', xAccessor: 't', accessors }]
    },
    { t: TEMPS, ...columns }
  );
const tableau = (title, columns) =>
  lens(title, 'lnsDatatable', { layerId: 'l', columns: Object.keys(columns).map(columnId => ({ columnId })) }, columns);
const SOMME = mesure('sum', F);

/* ---------- Visualisations « agrégation » ---------- */
const agg = (id, type, schema, params) => ({ id, enabled: true, type, schema, params: params || {} });
const parHeure = (id, schema) =>
  agg(id, 'date_histogram', schema, { field: '@timestamp', interval: 'h', min_doc_count: 1, drop_partials: false });
const parTerme = (id, schema, field, size = 5) =>
  agg(id, 'terms', schema, { field, size, orderBy: '1', order: 'desc', otherBucket: false, missingBucket: false });
const NOMBRE = agg('1', 'count', 'metric');
const vis = (title, type, aggs, params) => ({
  type: 'visualization',
  title,
  config: {
    savedVis: {
      title,
      type,
      params: params || {},
      data: { aggs, searchSource: { index: DATA_VIEW, query: { language: 'kuery', query: '' }, filter: [] } }
    }
  }
});

export const PANNEAUX = [
  courbe('Lens : moyenne', { m: mesure('average', F) }),
  courbe('Lens : minimum et maximum', { m: mesure('min', F), n: mesure('max', F) }, ['m', 'n']),
  courbe('Lens : écart type', { m: mesure('standard_deviation', F) }),
  courbe('Lens : médiane', { m: mesure('median', F) }),
  courbe('Lens : 95e centile', { m: mesure('percentile', F, { params: { percentile: 95 } }) }),
  courbe('Lens : rang d’une valeur', { m: mesure('percentile_rank', F, { params: { value: 100000000 } }) }),
  courbe('Lens : moyenne mobile', {
    r: SOMME,
    m: mesure('moving_average', null, { references: ['r'], params: { window: 5 } })
  }),
  courbe('Lens : somme cumulée', { r: SOMME, m: mesure('cumulative_sum', null, { references: ['r'] }) }),
  courbe('Lens : différences', { r: SOMME, m: mesure('differences', null, { references: ['r'] }) }),
  courbe('Lens : débit d’un compteur', {
    r: mesure('max', 'http.response.bytes'),
    m: mesure('counter_rate', null, { references: ['r'], timeScale: 's' })
  }),
  courbe('Lens : valeur fixe', { m: nombre(), v: mesure('static_value', null, { params: { value: '100' } }) }, [
    'm',
    'v'
  ]),
  courbe('Lens : par seconde', { m: nombre({ timeScale: 's' }) }),
  courbe('Lens : filtre propre à la mesure', {
    m: mesure('average', F, { filter: { language: 'kuery', query: 'http.response.status_code >= 500' } })
  }),
  tableau('Lens : groupes par nom', { s: groupes('service.name', 3), m: nombre() }),
  tableau('Lens : deux niveaux de groupes', {
    s: groupes('service.name', 3, 'm'),
    h: groupes('host.name', 2, 'm'),
    m: nombre(),
    a: mesure('average', 'http.response.bytes')
  }),
  tableau('Lens : valeurs distinctes', { s: groupes('service.name', 5, 'm'), m: mesure('unique_count', 'user.name') }),
  tableau('Lens : intervalles', {
    i: {
      label: 'octets',
      dataType: 'number',
      operationType: 'range',
      sourceField: 'http.response.bytes',
      isBucketed: true,
      scale: 'interval',
      params: {
        type: 'range',
        ranges: [
          { from: 0, to: 1000, label: '' },
          { from: 1000, to: 5000, label: '' },
          { from: 5000, to: null, label: '' }
        ]
      }
    },
    m: nombre()
  }),
  tableau('Lens : filtres', {
    f: {
      label: 'issue',
      dataType: 'string',
      operationType: 'filters',
      isBucketed: true,
      scale: 'ordinal',
      params: {
        filters: [
          { label: 'erreurs', input: { language: 'kuery', query: 'event.outcome : failure' } },
          { label: 'lentes', input: { language: 'kuery', query: 'event.duration > 150000000' } }
        ]
      }
    },
    m: nombre()
  }),
  lens(
    'Lens : jauge',
    'lnsGauge',
    { layerId: 'l', shape: 'horizontalBullet', metricAccessor: 'm' },
    { m: mesure('average', F) }
  ),
  lens('Lens : ancienne métrique', 'lnsLegacyMetric', { layerId: 'l', accessor: 'm' }, { m: nombre() }),
  lens(
    'Lens : carte de chaleur',
    'lnsHeatmap',
    { layerId: 'l', shape: 'heatmap', xAccessor: 't', yAccessor: 's', valueAccessor: 'm' },
    { t: TEMPS, s: groupes('service.name', 5, 'm'), m: nombre() }
  ),
  lens(
    'Lens : nuage de mots',
    'lnsTagcloud',
    { layerId: 'l', tagAccessor: 's', valueAccessor: 'm' },
    { s: groupes('url.path', 10, 'm'), m: nombre() }
  ),
  vis('Aires empilées', 'area', [NOMBRE, parHeure('2', 'segment'), parTerme('3', 'group', 'service.name')]),
  vis('Barres horizontales', 'horizontal_bar', [NOMBRE, parTerme('2', 'segment', 'host.name')]),
  vis('Nuage de mots', 'tagcloud', [NOMBRE, parTerme('2', 'segment', 'url.path', 10)]),
  vis('Carte de chaleur', 'heatmap', [NOMBRE, parHeure('2', 'segment'), parTerme('3', 'group', 'host.name')]),
  vis('Jauge', 'gauge', [agg('1', 'avg', 'metric', { field: F })]),
  vis('Objectif', 'goal', [agg('1', 'cardinality', 'metric', { field: 'user.name' })]),
  vis('Tableau à deux niveaux', 'table', [
    NOMBRE,
    agg('4', 'max', 'metric', { field: 'http.response.bytes' }),
    parTerme('2', 'bucket', 'service.name', 3),
    parTerme('3', 'bucket', 'http.request.method', 2)
  ]),
  vis('Tranches numériques', 'histogram', [
    NOMBRE,
    agg('2', 'histogram', 'segment', { field: 'http.response.bytes', interval: 1000, min_doc_count: true })
  ])
];

// État attendu d’un panneau comparé à Elasticsearch
export const attendu = () => 'identical';

export const CLE = 'dashboard:formes';
export const NDJSON = [
  {
    type: 'index-pattern',
    id: DATA_VIEW,
    references: [],
    attributes: {
      title: 'logs-web-*',
      timeFieldName: '@timestamp',
      fields: '[]',
      fieldAttrs: '{}',
      runtimeFieldMap: '{}'
    }
  },
  {
    type: 'dashboard',
    id: 'formes',
    references: [],
    attributes: {
      title: 'Formes',
      timeRestore: true,
      timeFrom: 'now-24h',
      timeTo: 'now',
      panelsJSON: JSON.stringify(
        PANNEAUX.map((p, i) => ({
          type: p.type,
          panelIndex: `f${i}`,
          title: p.title,
          gridData: { x: (i % 3) * 16, y: Math.floor(i / 3) * 10, w: 16, h: 10, i: `f${i}` },
          embeddableConfig: { ...p.config, title: p.title }
        }))
      ),
      kibanaSavedObjectMeta: { searchSourceJSON: '{"query":{"language":"kuery","query":""},"filter":[]}' }
    }
  }
]
  .map(o => JSON.stringify(o))
  .join('\n');
