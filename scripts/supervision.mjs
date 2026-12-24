#!/usr/bin/env node
/*
 * Fabrique les tableaux de bord de examples/supervision : un export Kibana en français, un en anglais.
 *
 *   node scripts/supervision.mjs            écrit tableaux.ndjson et tableaux.en.ndjson
 *   node scripts/supervision.mjs --check    échoue si les fichiers ne correspondent plus à ce script
 *
 * Kibana 8.15 et suivants. Les champs sont ceux des intégrations System et Linux d’Elastic, et de Metricbeat.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { formulaColumns } from '../src/engine/kibana-formula.js';

const VUE = 'passerelle-supervision';
const MOTIF = 'metrics-system.*,metrics-linux.*';
let anglais = false;
const T = (fr, en) => (anglais ? en : fr);

/* ---------- Champs ---------- */
const CPU = 'system.cpu.total.norm.pct';
const MEM = 'system.memory.actual.used.pct';
const SWAP = 'system.memory.swap.used.pct';
const LOAD = 'system.load.norm.5';
const FS = 'system.filesystem.used.pct';
const HOTE = 'host.name';
const mode = x => `system.cpu.${x}.norm.pct`;
const jeu = (...l) => l.map(x => `metricset.name : "${x}"`).join(' or ');

/* ---------- Couleurs et seuils ---------- */
const VERT = '#24C292';
const JAUNE = '#FCD883';
const ROUGE = '#F6726A';
const ENCRE = {
  user: '#61A2FF',
  system: '#16C5C0',
  iowait: '#FF995E',
  steal: '#EE72A6',
  softirq: '#B9A888',
  libre: '#CAD3E2'
};
const palette = (couleurs, plus) => ({
  type: 'palette',
  name: 'custom',
  params: {
    name: 'custom',
    reverse: false,
    rangeType: 'number',
    progression: 'fixed',
    maxSteps: 5,
    steps: couleurs.length,
    colorStops: couleurs.map(([color, stop]) => ({ color, stop })),
    stops: couleurs.map(([color], i) => ({ color, stop: i + 1 < couleurs.length ? couleurs[i + 1][1] : null })),
    rangeMin: couleurs[0][1],
    rangeMax: null,
    continuity: couleurs[0][1] === null ? 'all' : 'above',
    ...plus
  }
});
// Trois états ; dans un tableau, seulement ce qui demande une action
const etats = (attention, alerte) =>
  palette([
    [VERT, null],
    [JAUNE, attention],
    [ROUGE, alerte]
  ]);
const alertes = (attention, alerte) =>
  palette([
    [JAUNE, attention],
    [ROUGE, alerte]
  ]);
// Seulement ce qui est sous une borne : rien au-dessus
const sous = (borne, ...couleurs) => {
  const p = palette(couleurs, { rangeMax: borne, continuity: 'below' });
  p.params.stops[p.params.stops.length - 1].stop = borne;
  return p;
};
// Moins il en reste, plus c’est grave
const reserve = (attention, alerte) =>
  palette([
    [ROUGE, null],
    [JAUNE, alerte],
    [VERT, attention]
  ]);
// Les deux premières teintes sont transparentes : le calme se fond dans la page, claire ou sombre
const chaleur = (...bornes) =>
  palette([`${VERT}26`, `${VERT}73`, JAUNE, '#F9A66C', '#E7584C'].map((c, i) => [c, i ? bornes[i - 1] : null]));

/* ---------- Colonnes Lens ---------- */
const F = {
  pct: { id: 'percent', params: { decimals: 1 } },
  pct0: { id: 'percent', params: { decimals: 0 } },
  octets: { id: 'bytes', params: { decimals: 1 } },
  debit: { id: 'bytes', params: { decimals: 1, suffix: '/s' } },
  n0: { id: 'number', params: { decimals: 0 } },
  n1: { id: 'number', params: { decimals: 1 } },
  n2: { id: 'number', params: { decimals: 2 } },
  ms: { id: 'number', params: { decimals: 1, suffix: ' ms' } },
  parS: { id: 'number', params: { decimals: 1, suffix: '/s' } }
};
const jours = () => ({ id: 'number', params: { decimals: 0, suffix: T(' j', ' d') } });
// Une mesure : m('average', champ, libellé, format, { kql, last: '5m', shift: '1d', color, palette })
const m = (op, champ, label, format, o = {}) => ({ op, champ, label, format, ...o });
const f = (formule, label, format, o = {}) => ({ op: 'formula', formule, label, format, ...o });
const kuery = q => ({ language: 'kuery', query: q });
function colonnes(id, c) {
  const base = {
    label: c.label,
    customLabel: true,
    dataType: c.type || 'number',
    isBucketed: false,
    ...(c.kql && { filter: kuery(c.kql) }),
    ...(c.last && { reducedTimeRange: c.last }),
    ...(c.shift && { timeShift: c.shift })
  };
  const format = c.format && { format: c.format };
  if (c.op === 'formula') {
    const col = {
      ...base,
      operationType: 'formula',
      scale: 'ratio',
      params: { formula: c.formule, isFormulaBroken: false, ...format }
    };
    const { cols, root } = formulaColumns(id, col);
    return { ...cols, [id]: { ...col, references: [root] } };
  }
  if (c.op === 'last_value')
    return {
      [id]: {
        ...base,
        operationType: 'last_value',
        scale: c.type === 'string' ? 'ordinal' : 'ratio',
        sourceField: c.champ,
        filter: kuery(`"${c.champ}": *`),
        params: { sortField: '@timestamp', showArrayValues: false, ...format }
      }
    };
  return {
    [id]: {
      ...base,
      operationType: c.op,
      scale: 'ratio',
      sourceField: c.champ || '___records___',
      params: {
        ...(c.op === 'percentile' && { percentile: c.rang || 95 }),
        ...(/^(count|unique_count|sum)$/.test(c.op) && { emptyAsNull: false }),
        ...format
      }
    }
  };
}
const temps = (pas = 'auto') => ({
  label: '@timestamp',
  dataType: 'date',
  operationType: 'date_histogram',
  sourceField: '@timestamp',
  isBucketed: true,
  scale: 'interval',
  params: { interval: pas, includeEmptyRows: true, dropPartials: false }
});
// Regroupement : par(champ ou [champs], taille, libellé, [opération, champ de tri], sens)
const par = (champ, size, label, tri, sens = 'desc', plus) => ({
  champ: [].concat(champ),
  size,
  label,
  tri,
  sens,
  ...plus
});
const groupe = g => ({
  label: g.label,
  customLabel: true,
  dataType: 'string',
  operationType: 'terms',
  scale: 'ordinal',
  sourceField: g.champ[0],
  isBucketed: true,
  params: {
    size: g.size,
    orderBy: g.tri ? { type: 'custom' } : { type: 'alphabetical', fallback: false },
    ...(g.tri && {
      orderAgg: {
        label: g.tri[0],
        dataType: 'number',
        operationType: g.tri[0],
        sourceField: g.tri[1],
        isBucketed: false,
        scale: 'ratio',
        params: g.tri[0] === 'percentile' ? { percentile: 95 } : { emptyAsNull: true }
      }
    }),
    orderDirection: g.tri ? g.sens : 'asc',
    otherBucket: false,
    missingBucket: false,
    parentFormat: { id: g.champ.length > 1 ? 'multi_terms' : 'terms' },
    include: [],
    exclude: [],
    includeIsRegex: false,
    excludeIsRegex: false,
    ...(g.champ.length > 1 && { secondaryFields: g.champ.slice(1) })
  }
});
const couche = (parts, plus) => ({
  columns: Object.assign({}, ...parts),
  columnOrder: parts.flatMap(p => Object.keys(p)),
  incompleteColumns: {},
  sampling: 1,
  ignoreGlobalFilters: false,
  ...plus
});
const lens = (title, type, visualization, layers, kql, plus = {}) => ({
  title,
  type: 'lens',
  attributes: {
    title: '',
    description: plus.description || '',
    visualizationType: type,
    type: 'lens',
    references: [],
    state: {
      visualization,
      query: kuery(kql || ''),
      filters: [],
      datasourceStates: { formBased: { layers } },
      internalReferences: [],
      adHocDataViews: {}
    }
  },
  vues: Object.keys(layers).map(l => `indexpattern-datasource-layer-${l}`),
  ...plus
});

/* ---------- Panneaux ---------- */
// Un chiffre ; tendance : la même mesure au fil du temps, derrière lui ; par : une tuile par valeur
function chiffre(title, kql, mesure, o = {}) {
  const parts = [
    ...(o.par ? [{ g: groupe(o.par) }] : []),
    colonnes('v', mesure),
    ...(o.second ? [colonnes('s', o.second)] : []),
    ...(o.max !== undefined ? [{ x: fixe(o.max, T('Maximum', 'Maximum')) }] : [])
  ];
  return lens(
    title,
    'lnsMetric',
    {
      layerId: 'c',
      layerType: 'data',
      metricAccessor: 'v',
      ...(o.second && { secondaryMetricAccessor: 's', secondaryPrefix: o.second.label }),
      ...(o.par && { breakdownByAccessor: 'g', maxCols: o.colonnes || 8 }),
      ...(o.max !== undefined && { maxAccessor: 'x', showBar: true, progressDirection: 'horizontal' }),
      ...(o.palette ? { palette: o.palette } : { color: '#FFFFFF' }),
      ...(o.sous && { subtitle: o.sous }),
      ...(o.tendance !== false &&
        !o.par &&
        o.max === undefined && {
          trendlineLayerId: 'd',
          trendlineLayerType: 'metricTrendline',
          trendlineTimeAccessor: 't',
          trendlineMetricAccessor: 'w'
        })
    },
    {
      c: couche(parts),
      ...(o.tendance !== false &&
        !o.par &&
        o.max === undefined && {
          d: couche([{ t: temps() }, colonnes('w', { ...mesure, last: undefined })], { linkToLayers: ['c'] })
        })
    },
    kql,
    o
  );
}
const fixe = (valeur, label) => ({
  label,
  customLabel: true,
  dataType: 'number',
  operationType: 'static_value',
  isStaticValue: true,
  isBucketed: false,
  scale: 'ratio',
  params: { value: String(valeur) },
  references: []
});
// Une jauge en arc, de 0 à max, avec ses bandes de couleur
const jauge = (title, kql, mesure, pal, o = {}) =>
  lens(
    title,
    'lnsGauge',
    {
      layerId: 'c',
      layerType: 'data',
      shape: o.forme || 'semiCircle',
      metricAccessor: 'v',
      minAccessor: 'n',
      maxAccessor: 'x',
      palette: pal,
      colorMode: 'palette',
      ticksPosition: 'bands',
      labelMajorMode: 'none'
    },
    { c: couche([colonnes('v', mesure), { n: fixe(0, 'Minimum') }, { x: fixe(o.max || 1, 'Maximum') }]) },
    kql,
    o
  );
/*
 * Courbes, aires ou barres. o : { par, pas, seuils: [[valeur, libellé, couleur]], bornes: [bas, haut], replie: 'sum',
 * x: regroupement au lieu du temps, legende }
 */
function courbes(title, kql, marque, mesures, o = {}) {
  const ids = mesures.map((_, i) => `m${i}`);
  const x = o.x ? { x: groupe(o.x) } : o.tranches ? { x: o.tranches } : { x: temps(o.pas) };
  const horizontal = /horizontal/.test(marque);
  const layers = {
    c: couche([...(o.par ? [{ p: groupe(o.par) }] : []), x, ...mesures.map((c, i) => colonnes(ids[i], c))])
  };
  const viz = [
    {
      layerId: 'c',
      layerType: 'data',
      seriesType: marque,
      xAccessor: 'x',
      accessors: ids,
      ...(o.par && { splitAccessor: 'p' }),
      ...(o.replie && { collapseFn: o.replie }),
      yConfig: mesures
        .map((c, i) => ({ forAccessor: ids[i], ...(c.color && { color: c.color }) }))
        .filter(y => y.color),
      showGridlines: false,
      position: 'top'
    }
  ];
  (o.seuils || []).forEach(([valeur, libelle, couleur], i) => {
    layers[`r${i}`] = couche([{ [`s${i}`]: fixe(valeur, libelle) }], { linkToLayers: ['c'] });
    viz.push({
      layerId: `r${i}`,
      layerType: 'referenceLine',
      accessors: [`s${i}`],
      yConfig: [
        {
          forAccessor: `s${i}`,
          axisMode: 'left',
          color: couleur,
          lineStyle: 'dashed',
          lineWidth: 2,
          fill: 'none',
          // Kibana écrit ce nom de côté et le coupe à une lettre : la couleur suffit
          textVisibility: false
        }
      ]
    });
  });
  return lens(
    title,
    'lnsXY',
    {
      layers: viz,
      preferredSeriesType: marque,
      legend: {
        isVisible: o.legende !== false && (mesures.length > 1 || (!!o.par && !o.replie)),
        position: o.cote || 'right',
        showSingleSeries: false
      },
      valueLabels: horizontal ? 'show' : 'hide',
      fittingFunction: 'Linear',
      axisTitlesVisibilitySettings: { x: false, yLeft: false, yRight: false },
      tickLabelsVisibilitySettings: { x: true, yLeft: true, yRight: true },
      gridlinesVisibilitySettings: { x: false, yLeft: true, yRight: false },
      labelsOrientation: { x: 0, yLeft: 0, yRight: 0 },
      ...(o.bornes && { yLeftExtent: { mode: 'custom', lowerBound: o.bornes[0], upperBound: o.bornes[1] } })
    },
    layers,
    kql,
    o
  );
}
const tableau = (title, kql, groupes, mesures, o = {}) =>
  lens(
    title,
    'lnsDatatable',
    {
      layerId: 'c',
      layerType: 'data',
      columns: [
        ...groupes.map((g, i) => ({
          columnId: `g${i}`,
          isTransposed: false,
          isMetric: false,
          alignment: 'left',
          ...(g.replie && { collapseFn: g.replie })
        })),
        ...mesures.map((c, i) => ({
          columnId: `m${i}`,
          isTransposed: false,
          isMetric: true,
          alignment: c.type === 'string' ? 'left' : 'right',
          ...(c.palette && { colorMode: 'cell', palette: c.palette }),
          ...(c.replie && { collapseFn: c.replie })
        }))
      ],
      ...(o.tri && { sorting: { columnId: `m${o.tri[0]}`, direction: o.tri[1] } }),
      paging: { size: 20, enabled: !!o.pages },
      rowHeight: 'single',
      rowHeightLines: 1,
      headerRowHeight: 'auto'
    },
    {
      c: couche([
        ...groupes.map((g, i) => ({ [`g${i}`]: g.temps || groupe(g) })),
        ...mesures.map((c, i) => colonnes(`m${i}`, c))
      ])
    },
    kql,
    o
  );
// Un débit se lit d’une tranche à la suivante. Un tableau n’en a pas : la date y entre, puis Lens en fait la moyenne. « max
// moins min » serait faux dès qu’une machine redémarre, ses compteurs repartant de zéro.
const moyenne = () => ({ temps: temps(), replie: 'avg' });
const carte = (title, kql, g, mesure, pal, o = {}) =>
  lens(
    title,
    'lnsHeatmap',
    {
      layerId: 'c',
      layerType: 'data',
      shape: 'heatmap',
      xAccessor: 'x',
      yAccessor: 'g',
      valueAccessor: 'v',
      palette: { ...pal, accessor: 'v' },
      legend: { isVisible: true, position: 'right', type: 'lens_heatmap_legendConfig' },
      gridConfig: {
        type: 'lens_heatmap_grid',
        isCellLabelVisible: false,
        isXAxisLabelVisible: true,
        isXAxisTitleVisible: false,
        isYAxisLabelVisible: true,
        isYAxisTitleVisible: false
      }
    },
    { c: couche([{ g: groupe(g) }, { x: temps(o.pas) }, colonnes('v', mesure)]) },
    kql,
    o
  );
const texte = markdown => ({
  type: 'visualization',
  title: '',
  savedVis: {
    type: 'markdown',
    title: '',
    description: '',
    params: { fontSize: 12, openLinksInNewTab: false, markdown },
    data: { aggs: [], searchSource: { query: kuery(''), filter: [] } }
  }
});
// Un tableau ES|QL : colonnes [nom, libellé, type, palette]
const esql = (title, requete, cols, o = {}) => ({
  title,
  type: 'lens',
  attributes: {
    title: '',
    description: o.description || '',
    visualizationType: 'lnsDatatable',
    type: 'lens',
    references: [],
    state: {
      visualization: {
        layerId: 'e',
        layerType: 'data',
        columns: cols.map(([nom, , type, pal]) => ({
          columnId: nom,
          isTransposed: false,
          isMetric: type === 'number',
          alignment: type === 'number' ? 'right' : 'left',
          ...(pal && { colorMode: 'cell', palette: pal })
        }))
      },
      query: { esql: requete },
      filters: [],
      datasourceStates: {
        textBased: {
          layers: {
            e: {
              index: `${VUE}-esql`,
              query: { esql: requete },
              timeField: '@timestamp',
              columns: cols.map(([nom, label, type]) => ({
                columnId: nom,
                fieldName: nom,
                label,
                customLabel: true,
                meta: { type },
                ...(type === 'number' && { inMetricDimension: true })
              }))
            }
          }
        }
      },
      internalReferences: [],
      adHocDataViews: {
        [`${VUE}-esql`]: {
          id: `${VUE}-esql`,
          title: MOTIF,
          name: MOTIF,
          timeFieldName: '@timestamp',
          type: 'esql',
          fieldFormats: {},
          runtimeFieldMap: {},
          sourceFilters: [],
          allowNoIndex: false,
          allowHidden: false
        }
      }
    }
  },
  vues: [],
  ...o
});

/* ---------- Les tableaux de bord ---------- */
const rang = (h, ...panneaux) => {
  const libre = 48 - panneaux.reduce((t, p) => t + (p.w || 0), 0);
  const sans = panneaux.filter(p => !p.w).length;
  return { h, panneaux: panneaux.map(p => ({ ...p, w: p.w || Math.floor(libre / sans) })) };
};
const debit = (champ, n = 1) => `normalize_by_unit(counter_rate(max(${champ})), unit='s')${n === 1 ? '' : ` / ${n}`}`;
const seuil = (valeur, attention) => [
  valeur,
  attention ? T('Attention', 'Warning') : T('Alerte', 'Alert'),
  attention ? '#C28A00' : '#D6362B'
];

function tableaux() {
  const machine = T('Machine', 'Host');
  const hotes = (n = 10, tri = ['average', CPU]) => par(HOTE, n, machine, tri);
  const partitions = (n = 10, tri = ['max', FS]) =>
    par([HOTE, 'system.filesystem.mount_point'], n, T('Machine et partition', 'Host and mount point'), tri);
  const disques = (n = 10) =>
    par([HOTE, 'system.diskio.name'], n, T('Machine et disque', 'Host and disk'), ['max', 'system.diskio.io.time']);
  const c = {
    cpu: jeu('cpu'),
    mem: jeu('memory'),
    load: jeu('load'),
    fs: jeu('filesystem'),
    io: jeu('diskio'),
    net: jeu('network'),
    sock: jeu('socket_summary'),
    proc: jeu('process'),
    etats: jeu('process_summary'),
    uptime: jeu('uptime'),
    coeurs: jeu('core'),
    raid: jeu('raid')
  };
  const vms = q => `labels.machine : "vm" and (${q})`;
  const physiques = q => `labels.machine : "physical" and (${q})`;
  const modes = [
    m('average', mode('user'), T('Applications', 'User'), F.pct0, { color: ENCRE.user }),
    m('average', mode('system'), T('Noyau', 'System'), F.pct0, { color: ENCRE.system }),
    m('average', mode('softirq'), T('Interruptions', 'Soft IRQ'), F.pct0, { color: ENCRE.softirq }),
    m('average', mode('iowait'), T('Attente disque', 'I/O wait'), F.pct0, { color: ENCRE.iowait }),
    m('average', mode('steal'), T('Volé', 'Steal'), F.pct0, { color: ENCRE.steal })
  ];
  const quand = { last: '5m' };
  const inodes = '1 - average(system.filesystem.free_files) / average(system.filesystem.files)';
  const nbHotes = (kql, label) => f(`unique_count(host.name, kql='${kql}')`, label, F.n0);

  return [
    {
      id: 'parc',
      court: T('Parc', 'Fleet'),
      titre: T('Vue d’ensemble du parc', 'Fleet overview'),
      note: T(
        'Où regarder en premier : ce qui est en alerte maintenant, puis sur la période.',
        'Where to look first: what is alerting now, then over the period.'
      ),
      rangs: [
        rang(
          7,
          chiffre(T('Machines vues', 'Hosts seen'), '', m('unique_count', HOTE, T('Machines', 'Hosts'), F.n0), {
            tendance: false
          }),
          chiffre(T('Processeur moyen', 'Average CPU'), c.cpu, m('average', CPU, T('Processeur', 'CPU'), F.pct), {
            palette: etats(0.7, 0.9)
          }),
          chiffre(T('Mémoire moyenne', 'Average memory'), c.mem, m('average', MEM, T('Mémoire', 'Memory'), F.pct), {
            palette: etats(0.8, 0.92)
          }),
          chiffre(
            T('Charge par cœur, au pire', 'Worst load per core'),
            c.load,
            m('max', LOAD, T('Charge par cœur', 'Load per core'), F.n2),
            { palette: etats(0.8, 1.2) }
          ),
          chiffre(
            T('Partition la plus pleine', 'Fullest partition'),
            c.fs,
            m('max', FS, T('Espace occupé', 'Space used'), F.pct),
            { palette: etats(0.8, 0.9), tendance: false }
          ),
          chiffre(
            T('Machines au swap', 'Hosts swapping'),
            c.mem,
            nbHotes(`${SWAP} >= 0.5`, T('Swap à plus de 50 %', 'Swap above 50%')),
            { palette: etats(1, 3), tendance: false }
          )
        ),
        rang(
          9,
          chiffre(
            T('Processeur par machine, 5 dernières minutes', 'CPU per host, last 5 minutes'),
            c.cpu,
            m('average', CPU, T('Processeur', 'CPU'), F.pct0, quand),
            {
              par: hotes(16),
              palette: etats(0.7, 0.9)
            }
          )
        ),
        rang(
          19,
          tableau(
            T('État de chaque machine sur la période', 'State of every host over the period'),
            jeu('cpu', 'memory', 'load', 'filesystem'),
            [hotes(50), par('labels.role', 1, T('Rôle', 'Role'))],
            [
              m('average', CPU, T('Processeur', 'CPU'), F.pct, { palette: alertes(0.7, 0.9) }),
              m('percentile', CPU, T('Processeur, p95', 'CPU, p95'), F.pct, { palette: alertes(0.7, 0.9) }),
              m('max', LOAD, T('Charge par cœur, max', 'Load per core, max'), F.n2, { palette: alertes(0.8, 1.2) }),
              m('max', MEM, T('Mémoire, max', 'Memory, max'), F.pct, { palette: alertes(0.8, 0.92) }),
              m('max', SWAP, T('Swap, max', 'Swap, max'), F.pct, { palette: alertes(0.3, 0.6) }),
              m('max', mode('iowait'), T('Attente disque, max', 'I/O wait, max'), F.pct, {
                palette: alertes(0.1, 0.25)
              }),
              m('max', FS, T('Partition la plus pleine', 'Fullest partition'), F.pct, { palette: alertes(0.8, 0.9) })
            ],
            { tri: [1, 'desc'], detail: true }
          )
        ),
        rang(
          16,
          carte(
            T('Processeur, machine par machine', 'CPU, host by host'),
            c.cpu,
            hotes(20),
            m('average', CPU, T('Processeur', 'CPU'), F.pct0),
            chaleur(0.3, 0.6, 0.75, 0.9)
          ),
          carte(
            T('Mémoire, machine par machine', 'Memory, host by host'),
            c.mem,
            hotes(20, ['average', MEM]),
            m('average', MEM, T('Mémoire', 'Memory'), F.pct0),
            chaleur(0.5, 0.7, 0.8, 0.92)
          )
        ),
        rang(
          12,
          courbes(T('À quoi sert le processeur', 'Where CPU time goes'), c.cpu, 'area_stacked', modes),
          courbes(
            T('Machines en alerte', 'Hosts alerting'),
            jeu('cpu', 'memory', 'load', 'filesystem'),
            'bar_stacked',
            [
              nbHotes(`${CPU} >= 0.9`, T('Processeur ≥ 90 %', 'CPU ≥ 90%')),
              nbHotes(`${MEM} >= 0.92`, T('Mémoire ≥ 92 %', 'Memory ≥ 92%')),
              nbHotes('system.load.norm.5 >= 1.2', T('Charge ≥ 1,2 par cœur', 'Load ≥ 1.2 per core')),
              nbHotes(`${FS} >= 0.9`, T('Partition ≥ 90 %', 'Partition ≥ 90%'))
            ]
          )
        )
      ]
    },
    {
      id: 'use',
      court: 'USE',
      titre: T('Méthode USE : utilisation, saturation, erreurs', 'USE method: utilization, saturation, errors'),
      note: T(
        'Une ligne par ressource. Une saturation sans forte utilisation désigne souvent le vrai goulot. Trait rouge : seuil d’alerte.',
        'One row per resource. Saturation without high utilization often points at the real bottleneck. Red line: alert threshold.'
      ),
      rangs: [
        rang(
          12,
          courbes(
            T('Processeur · utilisation', 'CPU · utilization'),
            c.cpu,
            'line',
            [m('average', CPU, T('Processeur', 'CPU'), F.pct0)],
            { par: hotes(8), seuils: [seuil(0.9)], bornes: [0, 1] }
          ),
          courbes(
            T('Processeur · saturation (charge par cœur)', 'CPU · saturation (load per core)'),
            c.load,
            'line',
            [m('average', 'system.load.norm.1', T('Charge par cœur', 'Load per core'), F.n2)],
            { par: hotes(8, ['max', LOAD]), seuils: [seuil(1)] }
          ),
          courbes(
            T('Processeur · temps volé aux machines virtuelles', 'CPU · time stolen from VMs'),
            vms(c.cpu),
            'line',
            [m('average', mode('steal'), T('Volé', 'Steal'), F.pct0)],
            { par: hotes(6, ['max', mode('steal')]), seuils: [seuil(0.1)] }
          )
        ),
        rang(
          12,
          courbes(
            T('Mémoire · utilisation', 'Memory · utilization'),
            c.mem,
            'line',
            [m('average', MEM, T('Mémoire', 'Memory'), F.pct0)],
            { par: hotes(8, ['max', MEM]), seuils: [seuil(0.92)], bornes: [0, 1] }
          ),
          courbes(
            T('Mémoire · saturation (swap)', 'Memory · saturation (swap)'),
            c.mem,
            'line',
            [m('average', SWAP, T('Swap', 'Swap'), F.pct0)],
            { par: hotes(6, ['max', SWAP]), seuils: [seuil(0.5)], bornes: [0, 1] }
          ),
          courbes(
            T('Mémoire · connexions jamais refermées (CLOSE_WAIT)', 'Memory · connections never closed (CLOSE_WAIT)'),
            c.sock,
            'line',
            [m('max', 'system.socket.summary.tcp.all.close_wait', 'CLOSE_WAIT', F.n0)],
            { par: hotes(6, ['max', 'system.socket.summary.tcp.all.close_wait']) }
          )
        ),
        rang(
          12,
          courbes(
            T('Disque · utilisation (temps occupé)', 'Disk · utilization (busy time)'),
            c.io,
            'line',
            [f(debit('system.diskio.io.time', 1000), T('Occupé', 'Busy'), F.pct0)],
            { par: disques(8), seuils: [seuil(0.9)], bornes: [0, 1] }
          ),
          courbes(
            T('Disque · saturation (file d’attente)', 'Disk · saturation (queue length)'),
            c.io,
            'line',
            [
              f(
                `(${debit('system.diskio.read.time')} + ${debit('system.diskio.write.time')}) / 1000`,
                T('Requêtes en attente', 'Queued requests'),
                F.n1
              )
            ],
            { par: disques(8) }
          ),
          courbes(
            T('Disque · erreurs (disques RAID en panne)', 'Disk · errors (failed RAID disks)'),
            c.raid,
            'bar_stacked',
            [m('max', 'system.raid.disks.failed', T('En panne', 'Failed'), F.n0, { color: ROUGE })],
            { par: par([HOTE, 'system.raid.name'], 6, T('Grappe', 'Array'), ['max', 'system.raid.disks.failed']) }
          )
        ),
        rang(
          12,
          courbes(
            T('Réseau · débit reçu', 'Network · inbound throughput'),
            c.net,
            'line',
            [f(debit('system.network.in.bytes'), T('Reçu', 'In'), F.debit)],
            { par: hotes(8, ['max', 'system.network.in.bytes']) }
          ),
          courbes(
            T('Réseau · saturation (paquets perdus)', 'Network · saturation (dropped packets)'),
            c.net,
            'bar_stacked',
            [f(debit('system.network.in.dropped'), T('Perdus', 'Dropped'), F.parS)],
            { par: hotes(50, ['max', 'system.network.in.dropped']) }
          ),
          courbes(
            T('Réseau · erreurs', 'Network · errors'),
            c.net,
            'bar_stacked',
            [f(debit('system.network.in.errors'), T('Erreurs', 'Errors'), F.parS)],
            { par: hotes(50, ['max', 'system.network.in.errors']) }
          )
        )
      ]
    },
    {
      id: 'machine',
      court: T('Machine', 'Host'),
      titre: T('Détail d’une machine', 'Host details'),
      note: T(
        'Choisis la machine dans la liste, en haut : tout le tableau suit.',
        'Pick the host in the list at the top: the whole dashboard follows.'
      ),
      hote: 'db-phy-01',
      rangs: [
        rang(
          9,
          jauge(T('Processeur', 'CPU'), c.cpu, m('average', CPU, T('Processeur', 'CPU'), F.pct), etats(0.7, 0.9)),
          jauge(T('Mémoire', 'Memory'), c.mem, m('average', MEM, T('Mémoire', 'Memory'), F.pct), etats(0.8, 0.92)),
          jauge(T('Swap', 'Swap'), c.mem, m('max', SWAP, T('Swap', 'Swap'), F.pct), etats(0.3, 0.6)),
          jauge(
            T('Charge par cœur, max', 'Load per core, max'),
            c.load,
            m('max', LOAD, T('Charge par cœur', 'Load per core'), F.n2),
            etats(0.8, 1.2),
            { max: 2 }
          ),
          jauge(
            T('Partition la plus pleine', 'Fullest partition'),
            c.fs,
            m('max', FS, T('Espace occupé', 'Space used'), F.pct),
            etats(0.8, 0.9)
          ),
          chiffre(
            T('Allumée depuis', 'Up for'),
            c.uptime,
            f('max(system.uptime.duration.ms) / 86400000', T('Allumée depuis', 'Up for'), jours()),
            { tendance: false }
          )
        ),
        rang(
          13,
          courbes(T('Processeur par usage', 'CPU by mode'), c.cpu, 'area_stacked', modes, { bornes: [0, 1] }),
          courbes(
            T('Charge à 1, 5 et 15 minutes, par cœur', 'Load over 1, 5 and 15 minutes, per core'),
            c.load,
            'line',
            [
              m('average', 'system.load.norm.1', T('1 minute', '1 minute'), F.n2),
              m('average', 'system.load.norm.5', T('5 minutes', '5 minutes'), F.n2),
              m('average', 'system.load.norm.15', T('15 minutes', '15 minutes'), F.n2)
            ],
            { seuils: [[1, T('Un processus par cœur', 'One process per core'), '#D6362B']] }
          )
        ),
        rang(
          13,
          courbes(T('Mémoire', 'Memory'), c.mem, 'area_stacked', [
            m('average', 'system.memory.actual.used.bytes', T('Processus', 'Processes'), F.octets, {
              color: ENCRE.user
            }),
            f(
              'average(system.memory.used.bytes) - average(system.memory.actual.used.bytes)',
              T('Cache', 'Cache'),
              F.octets,
              { color: ENCRE.system }
            ),
            m('average', 'system.memory.free', T('Libre', 'Free'), F.octets, { color: ENCRE.libre })
          ]),
          carte(
            T('Processeur, cœur par cœur', 'CPU, core by core'),
            c.coeurs,
            par('system.core.id', 32, T('Cœur', 'Core')),
            f('1 - average(system.core.idle.pct)', T('Occupé', 'Busy'), F.pct0),
            chaleur(0.3, 0.6, 0.75, 0.9)
          )
        ),
        rang(
          10,
          tableau(
            T('Partitions', 'Partitions'),
            c.fs,
            [par('system.filesystem.mount_point', 20, T('Montage', 'Mount point'), ['max', FS])],
            [
              m('last_value', 'system.filesystem.total', T('Taille', 'Size'), F.octets),
              m('last_value', 'system.filesystem.used.bytes', T('Occupé', 'Used'), F.octets),
              m('last_value', FS, T('Part', 'Share'), F.pct, { palette: alertes(0.8, 0.9) }),
              f(inodes, 'Inodes', F.pct, { palette: alertes(0.8, 0.9) })
            ]
          ),
          tableau(
            T('Processus', 'Processes'),
            c.proc,
            [par('process.name', 10, T('Processus', 'Process'), ['average', 'system.process.cpu.total.norm.pct'])],
            [
              m('average', 'system.process.cpu.total.norm.pct', T('Processeur', 'CPU'), F.pct, {
                palette: alertes(0.5, 0.8)
              }),
              m('max', 'system.process.memory.rss.bytes', T('Mémoire, max', 'Memory, max'), F.octets),
              m('max', 'system.process.fd.open', T('Fichiers ouverts', 'Open files'), F.n0),
              m('max', 'system.process.num_threads', T('Fils', 'Threads'), F.n0)
            ]
          )
        ),
        rang(
          12,
          courbes(
            T('Disque : lu et écrit', 'Disk: read and written'),
            c.io,
            'line',
            [
              f(debit('system.diskio.read.bytes'), T('Lu', 'Read'), F.debit),
              f(debit('system.diskio.write.bytes'), T('Écrit', 'Written'), F.debit)
            ],
            {
              par: par('system.diskio.name', 10, T('Disque', 'Disk'), ['max', 'system.diskio.write.bytes']),
              replie: 'sum'
            }
          ),
          courbes(
            T('Disque : attente par opération', 'Disk: latency per operation'),
            c.io,
            'line',
            [
              f(
                'counter_rate(max(system.diskio.read.time)) / counter_rate(max(system.diskio.read.count))',
                T('Lecture', 'Read'),
                F.ms
              ),
              f(
                'counter_rate(max(system.diskio.write.time)) / counter_rate(max(system.diskio.write.count))',
                T('Écriture', 'Write'),
                F.ms
              )
            ],
            {
              par: par('system.diskio.name', 4, T('Disque', 'Disk'), ['max', 'system.diskio.write.bytes']),
              seuils: [seuil(20)]
            }
          ),
          courbes(T('Réseau : reçu et émis', 'Network: in and out'), c.net, 'area', [
            f(debit('system.network.in.bytes'), T('Reçu', 'In'), F.debit, { color: ENCRE.system }),
            f(`0 - ${debit('system.network.out.bytes')}`, T('Émis (sous zéro)', 'Out (below zero)'), F.debit, {
              color: ENCRE.user
            })
          ])
        )
      ]
    },
    {
      id: 'cpu',
      court: 'CPU',
      titre: T('Processeur', 'CPU'),
      rangs: [
        rang(
          7,
          chiffre(T('Moyenne', 'Average'), c.cpu, m('average', CPU, T('Processeur', 'CPU'), F.pct), {
            palette: etats(0.7, 0.9)
          }),
          chiffre(T('95 % du temps sous', '95% of the time below'), c.cpu, m('percentile', CPU, 'p95', F.pct), {
            palette: etats(0.7, 0.9)
          }),
          chiffre(
            T('Attente disque, au pire', 'Worst I/O wait'),
            c.cpu,
            m('max', mode('iowait'), T('Attente disque', 'I/O wait'), F.pct),
            { palette: etats(0.1, 0.25) }
          ),
          chiffre(T('Temps volé, au pire', 'Worst steal'), c.cpu, m('max', mode('steal'), T('Volé', 'Steal'), F.pct), {
            palette: etats(0.05, 0.1)
          }),
          chiffre(
            T('Machines à plus de 90 %', 'Hosts above 90%'),
            c.cpu,
            nbHotes(`${CPU} >= 0.9`, T('Machines', 'Hosts')),
            { palette: etats(1, 3) }
          )
        ),
        rang(
          13,
          courbes(
            T('Les dix machines les plus occupées', 'The ten busiest hosts'),
            c.cpu,
            'line',
            [m('average', CPU, T('Processeur', 'CPU'), F.pct0)],
            { par: hotes(10), seuils: [seuil(0.7, true), seuil(0.9)], bornes: [0, 1] }
          )
        ),
        rang(
          13,
          courbes(T('Temps processeur par usage', 'CPU time by mode'), c.cpu, 'area_stacked', modes),
          courbes(
            T('Répartition des mesures', 'Distribution of the measurements'),
            c.cpu,
            'bar',
            [m('count', null, T('Mesures', 'Samples'), F.n0)],
            {
              tranches: {
                label: T('Processeur occupé', 'CPU used'),
                customLabel: true,
                dataType: 'string',
                operationType: 'range',
                scale: 'ordinal',
                sourceField: CPU,
                isBucketed: true,
                params: {
                  type: 'range',
                  maxBars: 'auto',
                  parentFormat: { id: 'range', params: { template: 'arrow_right', replaceInfinity: true } },
                  ranges: Array.from({ length: 10 }, (_, i) => ({
                    from: i / 10,
                    to: i === 9 ? 1.01 : (i + 1) / 10,
                    label: `${i * 10}–${i * 10 + 10} %`
                  }))
                }
              }
            }
          )
        ),
        rang(
          13,
          courbes(
            T('Attente disque', 'I/O wait'),
            c.cpu,
            'line',
            [m('average', mode('iowait'), T('Attente disque', 'I/O wait'), F.pct0)],
            { par: hotes(6, ['max', mode('iowait')]), seuils: [seuil(0.25)] }
          ),
          courbes(
            T('Temps volé par l’hyperviseur', 'Time stolen by the hypervisor'),
            vms(c.cpu),
            'line',
            [m('average', mode('steal'), T('Volé', 'Steal'), F.pct0)],
            { par: hotes(6, ['max', mode('steal')]), seuils: [seuil(0.1)] }
          )
        ),
        rang(
          15,
          tableau(
            T('Par machine', 'By host'),
            c.cpu,
            [hotes(50)],
            [
              m('last_value', 'system.cpu.cores', T('Cœurs', 'Cores'), F.n0),
              m('average', CPU, T('Moyenne', 'Average'), F.pct, { palette: alertes(0.7, 0.9) }),
              m('percentile', CPU, 'p95', F.pct, { palette: alertes(0.7, 0.9) }),
              m('max', CPU, T('Maximum', 'Maximum'), F.pct, { palette: alertes(0.7, 0.9) }),
              m('max', mode('iowait'), T('Attente disque, max', 'I/O wait, max'), F.pct, {
                palette: alertes(0.1, 0.25)
              }),
              m('max', mode('steal'), T('Volé, max', 'Steal, max'), F.pct, { palette: alertes(0.05, 0.1) })
            ],
            { tri: [2, 'desc'] }
          ),
          tableau(
            T('Un cœur plein, les autres au repos', 'One core pegged, the others idle'),
            c.coeurs,
            [
              par([HOTE, 'system.core.id'], 12, T('Machine et cœur', 'Host and core'), [
                'average',
                'system.core.user.pct'
              ])
            ],
            [
              f('1 - average(system.core.idle.pct)', T('Ce cœur', 'This core'), F.pct, { palette: alertes(0.7, 0.9) }),
              f('1 - percentile(system.core.idle.pct, percentile=5)', 'p95', F.pct, { palette: alertes(0.7, 0.9) })
            ],
            {
              description: T(
                'Un programme à un seul fil sature un cœur sans que la moyenne de la machine bouge.',
                'A single-threaded program saturates one core without moving the host average.'
              )
            }
          )
        )
      ]
    },
    {
      id: 'memoire',
      court: T('Mémoire', 'Memory'),
      titre: T('Mémoire et swap', 'Memory and swap'),
      note: T(
        '« Occupée » ne compte pas le cache, que Linux rend dès qu’un processus en a besoin.',
        '“Used” leaves out the cache, which Linux gives back as soon as a process needs it.'
      ),
      rangs: [
        rang(
          7,
          chiffre(T('Occupée en moyenne', 'Average use'), c.mem, m('average', MEM, T('Mémoire', 'Memory'), F.pct), {
            palette: etats(0.8, 0.92)
          }),
          chiffre(T('Machine la plus remplie', 'Fullest host'), c.mem, m('max', MEM, T('Mémoire', 'Memory'), F.pct), {
            palette: etats(0.8, 0.92)
          }),
          chiffre(T('Swap, au pire', 'Worst swap'), c.mem, m('max', SWAP, T('Swap', 'Swap'), F.pct), {
            palette: etats(0.3, 0.6)
          }),
          chiffre(
            T('Machines à plus de 92 %', 'Hosts above 92%'),
            c.mem,
            nbHotes(`${MEM} >= 0.92`, T('Machines', 'Hosts')),
            { palette: etats(1, 3) }
          )
        ),
        rang(
          13,
          courbes(
            T('Mémoire occupée par machine', 'Memory used by host'),
            c.mem,
            'line',
            [m('average', MEM, T('Mémoire', 'Memory'), F.pct0)],
            { par: hotes(10, ['max', MEM]), seuils: [seuil(0.8, true), seuil(0.92)], bornes: [0, 1] }
          ),
          courbes(
            T('Swap par machine', 'Swap by host'),
            c.mem,
            'area',
            [m('average', SWAP, T('Swap', 'Swap'), F.pct0)],
            { par: hotes(5, ['max', SWAP]), seuils: [seuil(0.6)], bornes: [0, 1] }
          )
        ),
        rang(
          13,
          courbes(
            T('Fuite de mémoire ? Les processus, au fil du temps', 'Memory leak? Processes over time'),
            c.proc,
            'line',
            [m('max', 'system.process.memory.rss.pct', T('Part de la mémoire', 'Share of memory'), F.pct0)],
            {
              par: par([HOTE, 'process.name'], 8, T('Machine et processus', 'Host and process'), [
                'max',
                'system.process.memory.rss.pct'
              ])
            }
          ),
          courbes(
            T('Les processus les plus gourmands', 'Hungriest processes'),
            c.proc,
            'bar_horizontal',
            [m('max', 'system.process.memory.rss.bytes', T('Mémoire', 'Memory'), F.octets)],
            {
              x: par([HOTE, 'process.name'], 10, T('Machine et processus', 'Host and process'), [
                'max',
                'system.process.memory.rss.bytes'
              ])
            }
          )
        ),
        rang(
          16,
          tableau(
            T('Par machine', 'By host'),
            c.mem,
            [hotes(50, ['max', MEM])],
            [
              m('last_value', 'system.memory.total', T('Installée', 'Installed'), F.octets),
              m('average', 'system.memory.actual.used.bytes', T('Occupée', 'Used'), F.octets),
              m('min', 'system.memory.actual.free', T('Disponible, au pire', 'Available, worst'), F.octets),
              m('average', MEM, T('Part, moyenne', 'Share, average'), F.pct, { palette: alertes(0.8, 0.92) }),
              m('max', MEM, T('Part, max', 'Share, max'), F.pct, { palette: alertes(0.8, 0.92) }),
              m('max', SWAP, T('Swap, max', 'Swap, max'), F.pct, { palette: alertes(0.3, 0.6) })
            ],
            { tri: [4, 'desc'] }
          )
        )
      ]
    },
    {
      id: 'charge',
      court: T('Charge', 'Load'),
      titre: T('Charge (load average)', 'Load average'),
      note: T(
        'Au-dessus de 1 par cœur, des processus attendent. Le processeur est calme ? Ils attendent le disque.',
        'Above 1 per core, processes are waiting. CPU is calm? They are waiting for the disk.'
      ),
      rangs: [
        rang(
          7,
          chiffre(
            T('Charge par cœur, moyenne', 'Load per core, average'),
            c.load,
            m('average', LOAD, T('Charge par cœur', 'Load per core'), F.n2),
            { palette: etats(0.8, 1.2) }
          ),
          chiffre(
            T('Charge par cœur, au pire', 'Worst load per core'),
            c.load,
            m('max', LOAD, T('Charge par cœur', 'Load per core'), F.n2),
            { palette: etats(0.8, 1.2) }
          ),
          chiffre(
            T('Machines surchargées', 'Overloaded hosts'),
            c.load,
            nbHotes('system.load.norm.5 >= 1', T('Machines', 'Hosts')),
            { palette: etats(1, 3) }
          ),
          chiffre(
            T('Tendance : 1 min contre 15 min', 'Trend: 1 min against 15 min'),
            c.load,
            f(
              'average(system.load.1) / average(system.load.15)',
              T('Au-dessus de 1, la charge monte', 'Above 1, load is rising'),
              F.n2,
              { last: '15m' }
            ),
            { palette: etats(1.2, 1.6), tendance: false }
          )
        ),
        rang(
          13,
          courbes(
            T('Charge par cœur, par machine', 'Load per core, by host'),
            c.load,
            'line',
            [m('average', LOAD, T('Charge par cœur', 'Load per core'), F.n2)],
            {
              par: hotes(10, ['max', LOAD]),
              seuils: [[1, T('Un processus par cœur', 'One process per core'), '#D6362B']]
            }
          )
        ),
        rang(
          15,
          carte(
            T('Qui est saturé, et quand', 'Who is saturated, and when'),
            c.load,
            hotes(20, ['max', LOAD]),
            m('average', LOAD, T('Charge par cœur', 'Load per core'), F.n2),
            chaleur(0.4, 0.8, 1, 1.4)
          ),
          tableau(
            T('Par machine', 'By host'),
            c.load,
            [hotes(50, ['max', LOAD])],
            [
              m('last_value', 'system.load.cores', T('Cœurs', 'Cores'), F.n0),
              m('last_value', 'system.load.1', '1 min', F.n2),
              m('last_value', 'system.load.5', '5 min', F.n2),
              m('last_value', 'system.load.15', '15 min', F.n2),
              m('average', LOAD, T('Par cœur, moyenne', 'Per core, average'), F.n2, { palette: alertes(0.8, 1.2) }),
              m('max', LOAD, T('Par cœur, max', 'Per core, max'), F.n2, { palette: alertes(0.8, 1.2) })
            ],
            { tri: [5, 'desc'] }
          )
        ),
        rang(
          12,
          courbes(
            T('Processus en cours d’exécution', 'Running processes'),
            c.etats,
            'line',
            [m('average', 'system.process.summary.running', T('En cours', 'Running'), F.n0)],
            { par: hotes(8, ['max', 'system.process.summary.running']) }
          ),
          courbes(
            T('Le disque est-il en cause ? Attente disque', 'Is the disk to blame? I/O wait'),
            c.cpu,
            'line',
            [m('average', mode('iowait'), T('Attente disque', 'I/O wait'), F.pct0)],
            { par: hotes(8, ['max', mode('iowait')]) }
          )
        )
      ]
    },
    {
      id: 'espace',
      court: T('Espace', 'Space'),
      titre: T('Stockage : espace et inodes', 'Storage: space and inodes'),
      rangs: [
        rang(
          7,
          chiffre(
            T('Partition la plus pleine', 'Fullest partition'),
            c.fs,
            m('max', FS, T('Espace occupé', 'Space used'), F.pct, quand),
            { palette: etats(0.8, 0.9), tendance: false }
          ),
          chiffre(
            T('Machines avec une partition à plus de 80 %', 'Hosts with a partition above 80%'),
            c.fs,
            nbHotes(`${FS} >= 0.8`, T('Machines', 'Hosts')),
            { palette: etats(1, 5), tendance: false }
          ),
          chiffre(
            T('Machines avec une partition à plus de 90 %', 'Hosts with a partition above 90%'),
            c.fs,
            nbHotes(`${FS} >= 0.9`, T('Machines', 'Hosts')),
            { palette: etats(1, 2), tendance: false }
          ),
          chiffre(
            T('Plus petite réserve', 'Smallest headroom'),
            c.fs,
            m('min', 'system.filesystem.available', T('Disponible', 'Available'), F.octets, quand),
            { palette: reserve(20 * 1024 ** 3, 5 * 1024 ** 3), tendance: false }
          )
        ),
        rang(
          13,
          courbes(
            T('Les partitions les plus pleines', 'Fullest partitions'),
            c.fs,
            'bar_horizontal',
            [m('last_value', FS, T('Espace occupé', 'Space used'), F.pct)],
            { x: partitions(12), bornes: [0, 1] }
          ),
          courbes(
            T('Remplissage au fil du temps', 'Filling over time'),
            c.fs,
            'line',
            [m('average', FS, T('Espace occupé', 'Space used'), F.pct0)],
            { par: partitions(8), seuils: [seuil(0.8, true), seuil(0.9)], bornes: [0, 1] }
          )
        ),
        rang(
          18,
          tableau(
            T('Toutes les partitions', 'Every partition'),
            c.fs,
            [
              hotes(50, ['max', FS]),
              par('system.filesystem.mount_point', 20, T('Montage', 'Mount point'), ['max', FS])
            ],
            [
              m('last_value', 'system.filesystem.type', T('Type', 'Type'), null, { type: 'string' }),
              m('last_value', 'system.filesystem.total', T('Taille', 'Size'), F.octets),
              m('last_value', 'system.filesystem.available', T('Disponible', 'Available'), F.octets),
              m('last_value', FS, T('Occupé', 'Used'), F.pct, { palette: alertes(0.8, 0.9) }),
              f(inodes, T('Inodes occupés', 'Inodes used'), F.pct, { palette: alertes(0.8, 0.9) }),
              f(
                'max(system.filesystem.used.bytes) - min(system.filesystem.used.bytes)',
                T('Écart sur la période', 'Change over the period'),
                F.octets
              )
            ],
            { tri: [3, 'desc'] }
          )
        ),
        rang(
          12,
          courbes(
            T('Inodes : la panne d’espace qui ne se voit pas', 'Inodes: the full disk nobody sees'),
            c.fs,
            'line',
            [f(inodes, T('Inodes occupés', 'Inodes used'), F.pct0)],
            { par: partitions(6, ['max', 'system.filesystem.files']), seuils: [seuil(0.9)], bornes: [0, 1] }
          ),
          courbes(
            T('Espace occupé, au total', 'Total space used'),
            c.fs,
            'area',
            [m('average', 'system.filesystem.used.bytes', T('Occupé', 'Used'), F.octets)],
            { par: partitions(100, ['max', 'system.filesystem.used.bytes']), replie: 'sum' }
          )
        )
      ]
    }
  ].concat(suite({ c, machine, hotes, partitions, disques, vms, physiques, modes, quand, inodes, nbHotes }));
}
function suite({ c, machine, hotes, partitions, disques, vms, physiques, modes, quand, nbHotes }) {
  const tous = par([HOTE, 'system.diskio.name'], 200, T('Machine et disque', 'Host and disk'), [
    'max',
    'system.diskio.write.bytes'
  ]);
  const processus = (n, champ) =>
    par([HOTE, 'process.name'], n, T('Machine et processus', 'Host and process'), ['average', champ]);
  const TCP = 'system.socket.summary.tcp.all';
  const long = { periode: { from: 'now-14d', to: 'now' } };
  return [
    {
      id: 'es',
      court: T('E/S', 'I/O'),
      titre: T('Stockage : entrées et sorties', 'Storage: disk I/O'),
      rangs: [
        rang(
          13,
          courbes(
            T('Débit de tout le parc', 'Fleet throughput'),
            c.io,
            'area',
            [
              f(debit('system.diskio.read.bytes'), T('Lu', 'Read'), F.debit, { color: ENCRE.system }),
              f(`0 - ${debit('system.diskio.write.bytes')}`, T('Écrit (sous zéro)', 'Written (below zero)'), F.debit, {
                color: ENCRE.user
              })
            ],
            { par: tous, replie: 'sum' }
          ),
          courbes(
            T('Opérations par seconde de tout le parc', 'Fleet operations per second'),
            c.io,
            'area_stacked',
            [
              f(debit('system.diskio.read.count'), T('Lectures', 'Reads'), F.parS, { color: ENCRE.system }),
              f(debit('system.diskio.write.count'), T('Écritures', 'Writes'), F.parS, { color: ENCRE.user })
            ],
            { par: tous, replie: 'sum' }
          )
        ),
        rang(
          13,
          courbes(
            T('Temps occupé, par disque', 'Busy time, by disk'),
            c.io,
            'line',
            [f(debit('system.diskio.io.time', 1000), T('Occupé', 'Busy'), F.pct0)],
            { par: disques(8), seuils: [seuil(0.7, true), seuil(0.9)], bornes: [0, 1] }
          ),
          courbes(
            T('Attente par écriture', 'Latency per write'),
            c.io,
            'line',
            [
              f(
                'counter_rate(max(system.diskio.write.time)) / counter_rate(max(system.diskio.write.count))',
                T('Attente', 'Latency'),
                F.ms
              )
            ],
            { par: disques(8), seuils: [seuil(20)] }
          )
        ),
        rang(
          13,
          courbes(
            T('File d’attente', 'Queue length'),
            c.io,
            'line',
            [
              f(
                `(${debit('system.diskio.read.time')} + ${debit('system.diskio.write.time')}) / 1000`,
                T('Requêtes en attente', 'Queued requests'),
                F.n1
              )
            ],
            { par: disques(8) }
          ),
          tableau(
            T('Par disque, sur la période', 'By disk, over the period'),
            c.io,
            [
              par(HOTE, 50, machine, ['max', 'system.diskio.write.bytes']),
              par('system.diskio.name', 10, T('Disque', 'Disk'), ['max', 'system.diskio.write.bytes']),
              moyenne()
            ],
            [
              f(debit('system.diskio.read.bytes'), T('Lu', 'Read'), F.debit),
              f(debit('system.diskio.write.bytes'), T('Écrit', 'Written'), F.debit),
              f(debit('system.diskio.write.count'), T('Écritures', 'Writes'), F.parS),
              f(debit('system.diskio.io.time', 1000), T('Occupé', 'Busy'), F.pct, { palette: alertes(0.5, 0.8) })
            ],
            { tri: [3, 'desc'] }
          )
        )
      ]
    },
    {
      id: 'reseau',
      court: T('Réseau', 'Network'),
      titre: T('Réseau et connexions', 'Network and connections'),
      rangs: [
        rang(
          13,
          courbes(
            T('Débit de tout le parc', 'Fleet throughput'),
            c.net,
            'area',
            [
              f(debit('system.network.in.bytes'), T('Reçu', 'In'), F.debit, { color: ENCRE.system }),
              f(`0 - ${debit('system.network.out.bytes')}`, T('Émis (sous zéro)', 'Out (below zero)'), F.debit, {
                color: ENCRE.user
              })
            ],
            {
              par: par([HOTE, 'system.network.name'], 200, T('Machine et carte', 'Host and interface'), [
                'max',
                'system.network.in.bytes'
              ]),
              replie: 'sum'
            }
          ),
          courbes(
            T('Débit émis, par machine', 'Outbound throughput, by host'),
            c.net,
            'line',
            [f(debit('system.network.out.bytes'), T('Émis', 'Out'), F.debit)],
            { par: hotes(8, ['max', 'system.network.out.bytes']) }
          )
        ),
        rang(
          12,
          courbes(
            T('Paquets perdus', 'Dropped packets'),
            c.net,
            'bar_stacked',
            [f(debit('system.network.in.dropped'), T('Perdus', 'Dropped'), F.parS)],
            { par: hotes(50, ['max', 'system.network.in.dropped']) }
          ),
          courbes(
            T('Paquets en erreur', 'Packets in error'),
            c.net,
            'bar_stacked',
            [f(debit('system.network.in.errors'), T('Erreurs', 'Errors'), F.parS)],
            { par: hotes(50, ['max', 'system.network.in.errors']) }
          )
        ),
        rang(
          13,
          courbes(T('Connexions TCP par état', 'TCP connections by state'), c.sock, 'area_stacked', [
            m('average', `${TCP}.established`, T('Établies', 'Established'), F.n0),
            m('average', `${TCP}.time_wait`, 'TIME_WAIT', F.n0),
            m('average', `${TCP}.close_wait`, 'CLOSE_WAIT', F.n0)
          ]),
          courbes(
            T('Connexions jamais refermées (CLOSE_WAIT)', 'Connections never closed (CLOSE_WAIT)'),
            c.sock,
            'line',
            [m('max', `${TCP}.close_wait`, 'CLOSE_WAIT', F.n0)],
            { par: hotes(6, ['max', `${TCP}.close_wait`]), seuils: [seuil(200)] }
          )
        ),
        rang(
          15,
          tableau(
            T('Par carte, sur la période', 'By interface, over the period'),
            c.net,
            [
              par(HOTE, 50, machine, ['max', 'system.network.in.bytes']),
              par('system.network.name', 5, T('Carte', 'Interface'), ['max', 'system.network.in.bytes']),
              moyenne()
            ],
            [
              f(debit('system.network.in.bytes'), T('Reçu', 'In'), F.debit),
              f(debit('system.network.out.bytes'), T('Émis', 'Out'), F.debit),
              f(debit('system.network.in.packets'), T('Paquets reçus', 'Packets in'), F.parS),
              f(debit('system.network.in.dropped'), T('Perdus', 'Dropped'), F.parS, { palette: alertes(0.1, 1) }),
              f(debit('system.network.in.errors'), T('En erreur', 'In error'), F.parS, { palette: alertes(0.1, 1) })
            ],
            { tri: [1, 'desc'] }
          )
        )
      ]
    },
    {
      id: 'processus',
      court: T('Processus', 'Processes'),
      titre: T('Processus', 'Processes'),
      rangs: [
        rang(
          14,
          courbes(
            T('Processeur : les plus gourmands', 'CPU: hungriest'),
            c.proc,
            'bar_horizontal',
            [m('average', 'system.process.cpu.total.norm.pct', T('Processeur', 'CPU'), F.pct)],
            { x: processus(12, 'system.process.cpu.total.norm.pct') }
          ),
          courbes(
            T('Mémoire : les plus gourmands', 'Memory: hungriest'),
            c.proc,
            'bar_horizontal',
            [m('average', 'system.process.memory.rss.bytes', T('Mémoire', 'Memory'), F.octets)],
            { x: processus(12, 'system.process.memory.rss.bytes') }
          )
        ),
        rang(
          13,
          courbes(
            T('Processeur au fil du temps', 'CPU over time'),
            c.proc,
            'line',
            [m('average', 'system.process.cpu.total.norm.pct', T('Processeur', 'CPU'), F.pct0)],
            { par: processus(8, 'system.process.cpu.total.norm.pct') }
          ),
          courbes(
            T('Processus par état, en moyenne par machine', 'Processes by state, average per host'),
            c.etats,
            'area_stacked',
            [
              m('average', 'system.process.summary.running', T('En cours', 'Running'), F.n0),
              m('average', 'system.process.summary.sleeping', T('Endormis', 'Sleeping'), F.n0),
              m('average', 'system.process.summary.idle', T('Inactifs', 'Idle'), F.n0)
            ]
          )
        ),
        rang(
          12,
          courbes(
            T('Zombies', 'Zombies'),
            c.etats,
            'bar_stacked',
            [m('max', 'system.process.summary.zombie', 'Zombies', F.n0)],
            { par: hotes(5, ['max', 'system.process.summary.zombie']) }
          ),
          courbes(
            T('Fichiers ouverts, part de la limite', 'Open files, share of the limit'),
            c.proc,
            'line',
            [
              f(
                'max(system.process.fd.open) / max(system.process.fd.limit.soft)',
                T('Part de la limite', 'Share of the limit'),
                F.pct0
              )
            ],
            {
              par: par([HOTE, 'process.name'], 6, T('Machine et processus', 'Host and process'), [
                'max',
                'system.process.fd.open'
              ]),
              seuils: [seuil(0.9)],
              bornes: [0, 1]
            }
          )
        ),
        rang(
          18,
          tableau(
            T('Détail', 'Details'),
            c.proc,
            [processus(25, 'system.process.cpu.total.norm.pct'), par('user.name', 1, T('Compte', 'User'))],
            [
              m('average', 'system.process.cpu.total.norm.pct', T('Processeur', 'CPU'), F.pct, {
                palette: alertes(0.5, 0.8)
              }),
              m('max', 'system.process.cpu.total.norm.pct', T('Processeur, max', 'CPU, max'), F.pct, {
                palette: alertes(0.5, 0.8)
              }),
              m('max', 'system.process.memory.rss.bytes', T('Mémoire, max', 'Memory, max'), F.octets),
              m('max', 'system.process.num_threads', T('Fils', 'Threads'), F.n0),
              m('unique_count', 'process.pid', T('Redémarrages + 1', 'Restarts + 1'), F.n0, { palette: alertes(2, 5) })
            ],
            { tri: [0, 'desc'] }
          )
        )
      ]
    },
    {
      id: 'vm',
      court: 'VM',
      titre: T('Machines virtuelles', 'Virtual machines'),
      note: T(
        'Le temps volé dit qu’un voisin prend le processeur : la machine attend sans pouvoir le voir dans son propre usage.',
        'Steal time means a neighbour takes the CPU: the VM waits without seeing it in its own usage.'
      ),
      rangs: [
        rang(
          7,
          chiffre(
            T('Machines virtuelles', 'Virtual machines'),
            vms(c.cpu),
            m('unique_count', HOTE, T('Machines', 'Hosts'), F.n0),
            { tendance: false }
          ),
          chiffre(
            T('Temps volé, moyenne', 'Average steal'),
            vms(c.cpu),
            m('average', mode('steal'), T('Volé', 'Steal'), F.pct),
            { palette: etats(0.03, 0.08) }
          ),
          chiffre(
            T('Temps volé, au pire', 'Worst steal'),
            vms(c.cpu),
            m('max', mode('steal'), T('Volé', 'Steal'), F.pct),
            { palette: etats(0.05, 0.1) }
          ),
          chiffre(
            T('Machines privées de processeur', 'Starved VMs'),
            vms(c.cpu),
            nbHotes(`${mode('steal')} >= 0.1`, T('Volé ≥ 10 %', 'Steal ≥ 10%')),
            { palette: etats(1, 3) }
          )
        ),
        rang(
          13,
          courbes(
            T('Temps volé, par machine', 'Steal, by VM'),
            vms(c.cpu),
            'line',
            [m('average', mode('steal'), T('Volé', 'Steal'), F.pct0)],
            { par: hotes(8, ['max', mode('steal')]), seuils: [seuil(0.05, true), seuil(0.1)] }
          ),
          courbes(
            T('Temps volé, par hyperviseur', 'Steal, by hypervisor'),
            vms(c.cpu),
            'area',
            [m('average', mode('steal'), T('Volé', 'Steal'), F.pct0)],
            { par: par('labels.hypervisor', 5, T('Hyperviseur', 'Hypervisor'), ['max', mode('steal')]) }
          )
        ),
        rang(
          13,
          tableau(
            T('Les machines de chaque hyperviseur', 'VMs of every hypervisor'),
            vms(jeu('cpu', 'memory')),
            [par('labels.hypervisor', 10, T('Hyperviseur', 'Hypervisor')), hotes(50)],
            [
              m('last_value', 'system.cpu.cores', 'vCPU', F.n0),
              m('last_value', 'system.memory.total', T('Mémoire', 'Memory'), F.octets),
              m('average', CPU, T('Processeur', 'CPU'), F.pct, { palette: alertes(0.7, 0.9) }),
              m('max', mode('steal'), T('Volé, max', 'Steal, max'), F.pct, { palette: alertes(0.05, 0.1) }),
              m('average', MEM, T('Mémoire occupée', 'Memory used'), F.pct, { palette: alertes(0.8, 0.92) })
            ]
          ),
          tableau(
            T('Trop grandes pour leur usage ?', 'Too large for what they do?'),
            vms(jeu('cpu', 'memory')),
            [par(HOTE, 10, machine, ['percentile', CPU], 'asc')],
            [
              m('last_value', 'system.cpu.cores', 'vCPU', F.n0),
              m('percentile', CPU, T('Processeur, p95', 'CPU, p95'), F.pct),
              m('last_value', 'system.memory.total', T('Mémoire', 'Memory'), F.octets),
              m('percentile', MEM, T('Mémoire, p95', 'Memory, p95'), F.pct)
            ],
            {
              description: T(
                '95 % du temps sous ces valeurs : les premières lignes peuvent perdre des cœurs ou de la mémoire.',
                'Below these values 95% of the time: the first rows can give back cores or memory.'
              )
            }
          )
        ),
        rang(
          12,
          courbes(
            T('Processeur des hyperviseurs', 'Hypervisor CPU'),
            `labels.role : "hypervisor" and ${c.cpu}`,
            'line',
            [m('average', CPU, T('Processeur', 'CPU'), F.pct0)],
            { par: hotes(5), seuils: [seuil(0.9)], bornes: [0, 1] }
          ),
          courbes(
            T('Virtuelles et physiques, processeur moyen', 'Virtual and physical, average CPU'),
            c.cpu,
            'line',
            [m('average', CPU, T('Processeur', 'CPU'), F.pct0)],
            { par: par('labels.machine', 2, T('Genre', 'Kind')), bornes: [0, 1] }
          )
        )
      ]
    },
    {
      id: 'physique',
      court: T('Physiques', 'Physical'),
      titre: T('Machines physiques', 'Physical machines'),
      rangs: [
        rang(
          7,
          chiffre(
            T('Machines physiques', 'Physical machines'),
            physiques(c.cpu),
            m('unique_count', HOTE, T('Machines', 'Hosts'), F.n0),
            { tendance: false, w: 8 }
          ),
          chiffre(
            T('Machines à disques RAID', 'Hosts with RAID disks'),
            c.raid,
            m('unique_count', HOTE, T('Machines', 'Hosts'), F.n0),
            { tendance: false, w: 7 }
          ),
          chiffre(
            T('Disques en panne sur la période', 'Failed disks over the period'),
            c.raid,
            m('max', 'system.raid.disks.failed', T('Disques', 'Disks'), F.n0),
            { palette: etats(1, 2), w: 9 }
          ),
          chiffre(
            T('Part reconstruite de chaque grappe', 'How much of each array is rebuilt'),
            c.raid,
            f(
              'min(system.raid.blocks.synced) / max(system.raid.blocks.total)',
              T('Reconstruit', 'Rebuilt'),
              F.pct,
              quand
            ),
            {
              max: 1,
              palette: reserve(0.99, 0.5),
              par: par([HOTE, 'system.raid.name'], 4, T('Grappe', 'Array'), ['max', 'system.raid.disks.failed']),
              colonnes: 4,
              w: 24
            }
          )
        ),
        rang(
          10,
          tableau(
            T('État des grappes RAID', 'RAID array state'),
            c.raid,
            [par(HOTE, 20, machine), par('system.raid.name', 10, T('Grappe', 'Array'))],
            [
              m('last_value', 'system.raid.level', T('Niveau', 'Level'), null, { type: 'string' }),
              m('last_value', 'system.raid.status', T('État', 'Status'), null, { type: 'string' }),
              m('last_value', 'system.raid.sync_action', T('Opération', 'Action'), null, { type: 'string' }),
              m('last_value', 'system.raid.disks.total', T('Disques', 'Disks'), F.n0),
              m('min', 'system.raid.disks.active', T('Actifs, au pire', 'Active, worst'), F.n0),
              m('max', 'system.raid.disks.failed', T('En panne, max', 'Failed, max'), F.n0, { palette: alertes(1, 2) })
            ],
            { w: 29 }
          ),
          courbes(
            T('Reconstruction des grappes', 'Array rebuild'),
            c.raid,
            'line',
            [
              f(
                'average(system.raid.blocks.synced) / average(system.raid.blocks.total)',
                T('Reconstruit', 'Rebuilt'),
                F.pct0
              )
            ],
            {
              par: par([HOTE, 'system.raid.name'], 6, T('Grappe', 'Array'), ['max', 'system.raid.blocks.total']),
              bornes: [0, 1]
            }
          )
        ),
        rang(
          13,
          courbes(
            T('Processeur', 'CPU'),
            physiques(c.cpu),
            'line',
            [m('average', CPU, T('Processeur', 'CPU'), F.pct0)],
            { par: hotes(8), seuils: [seuil(0.9)], bornes: [0, 1] }
          ),
          courbes(
            T('Charge par cœur', 'Load per core'),
            physiques(c.load),
            'line',
            [m('average', LOAD, T('Charge par cœur', 'Load per core'), F.n2)],
            { par: hotes(8, ['max', LOAD]), seuils: [seuil(1)] }
          )
        ),
        rang(
          13,
          courbes(
            T('Mémoire occupée', 'Memory used'),
            physiques(c.mem),
            'line',
            [m('average', MEM, T('Mémoire', 'Memory'), F.pct0)],
            { par: hotes(8, ['max', MEM]), seuils: [seuil(0.92)], bornes: [0, 1] }
          ),
          courbes(
            T('Disques : temps occupé', 'Disks: busy time'),
            physiques(c.io),
            'line',
            [f(debit('system.diskio.io.time', 1000), T('Occupé', 'Busy'), F.pct0)],
            { par: disques(8), seuils: [seuil(0.9)], bornes: [0, 1] }
          )
        )
      ]
    },
    {
      id: 'disponibilite',
      court: T('Dispo', 'Uptime'),
      titre: T('Disponibilité et agents muets', 'Availability and silent agents'),
      note: T(
        'Une machine qui n’envoie plus rien n’est en alerte nulle part ailleurs : c’est ici qu’elle se voit.',
        'A host that stops reporting alerts nowhere else: this is where it shows.'
      ),
      rangs: [
        rang(
          7,
          chiffre(
            T('Machines vues sur la période', 'Hosts seen over the period'),
            c.cpu,
            m('unique_count', HOTE, T('Machines', 'Hosts'), F.n0),
            { tendance: false }
          ),
          chiffre(
            T('Machines vues depuis 5 minutes', 'Hosts seen in the last 5 minutes'),
            c.cpu,
            m('unique_count', HOTE, T('Machines', 'Hosts'), F.n0, quand),
            { tendance: false }
          ),
          chiffre(
            T('Machines muettes', 'Silent hosts'),
            c.cpu,
            f("unique_count(host.name) - unique_count(host.name, reducedTimeRange='5m')", T('Muettes', 'Silent'), F.n0),
            { palette: etats(1, 3), tendance: false }
          ),
          chiffre(
            T('Redémarrée le plus récemment', 'Most recently rebooted'),
            c.uptime,
            f(
              'min(system.uptime.duration.ms) / 3600000',
              T('Allumée depuis', 'Up for'),
              { id: 'number', params: { decimals: 1, suffix: ' h' } },
              // Metricbeat ne relève l’allumage que tous les quarts d’heure
              { last: '30m' }
            ),
            { palette: reserve(24, 1), tendance: false }
          )
        ),
        rang(
          14,
          esql(
            T('Silence de chaque agent', 'Silence of every agent'),
            `FROM ${MOTIF}\n| STATS dernier = MAX(@timestamp) BY host.name\n| EVAL silence = DATE_DIFF("minute", dernier, ?_tend)\n| SORT silence DESC, host.name\n| LIMIT 50`,
            [
              ['host.name', machine, 'string'],
              ['dernier', T('Dernière mesure', 'Last sample'), 'date'],
              ['silence', T('Silence, en minutes', 'Silence, in minutes'), 'number', alertes(5, 15)]
            ]
          ),
          carte(
            T('Mesures reçues : un trou est une panne', 'Samples received: a gap is an outage'),
            c.cpu,
            par(HOTE, 30, machine),
            m('count', null, T('Mesures', 'Samples'), F.n0),
            palette([
              ['#E7584C', null],
              [`${VERT}73`, 1]
            ])
          )
        ),
        rang(
          13,
          tableau(
            T('Allumée depuis', 'Up for'),
            c.uptime,
            [
              par(HOTE, 50, machine, ['min', 'system.uptime.duration.ms'], 'asc'),
              par('host.os.name', 1, T('Système', 'System'))
            ],
            [
              f('last_value(system.uptime.duration.ms) / 86400000', T('Jours', 'Days'), F.n1, {
                palette: sous(1, [JAUNE, null])
              }),
              m('last_value', 'host.os.version', T('Version', 'Version'), null, { type: 'string' })
            ]
          ),
          courbes(
            T('Durée d’allumage : une chute est un redémarrage', 'Uptime: a drop is a reboot'),
            c.uptime,
            'line',
            [f('max(system.uptime.duration.ms) / 86400000', T('Jours', 'Days'), jours())],
            { par: par(HOTE, 6, machine, ['min', 'system.uptime.duration.ms'], 'asc') }
          )
        )
      ]
    },
    {
      id: 'capacite',
      court: T('Capacité', 'Capacity'),
      titre: T('Prévoir : capacité sur 14 jours', 'Plan ahead: capacity over 14 days'),
      note: T(
        'Ces panneaux portent leur propre période, quatorze jours, quelle que soit celle du tableau.',
        'These panels carry their own fourteen-day period, whatever the dashboard shows.'
      ),
      rangs: [
        rang(
          16,
          tableau(
            T('Jours avant saturation, au rythme des 14 derniers', 'Days until full, at the pace of the last 14'),
            c.fs,
            [partitions(20)],
            [
              m('last_value', 'system.filesystem.total', T('Taille', 'Size'), F.octets),
              m('last_value', FS, T('Occupé', 'Used'), F.pct, { palette: alertes(0.8, 0.9) }),
              f(
                '(max(system.filesystem.used.bytes) - min(system.filesystem.used.bytes)) / (time_range() / 86400000)',
                T('Croissance par jour', 'Growth per day'),
                F.octets
              ),
              f(
                'last_value(system.filesystem.free) / ((max(system.filesystem.used.bytes) - min(system.filesystem.used.bytes)) / (time_range() / 86400000))',
                T('Plein dans', 'Full in'),
                jours(),
                {
                  palette: sous(45, [ROUGE, null], [JAUNE, 14])
                }
              )
            ],
            { tri: [3, 'asc'], ...long }
          )
        ),
        rang(
          13,
          courbes(
            T('Espace occupé, jour après jour', 'Space used, day after day'),
            c.fs,
            'line',
            [m('average', FS, T('Occupé', 'Used'), F.pct0)],
            { par: partitions(8), pas: '1d', seuils: [seuil(0.9)], bornes: [0, 1], ...long }
          ),
          courbes(
            T('Processeur : le pic de chaque jour (p95)', 'CPU: each day’s peak (p95)'),
            c.cpu,
            'line',
            [m('percentile', CPU, 'p95', F.pct0)],
            { par: hotes(8, ['percentile', CPU]), pas: '1d', seuils: [seuil(0.7, true)], bornes: [0, 1], ...long }
          )
        ),
        rang(
          14,
          courbes(
            T('Mémoire : le pic de chaque jour (p95)', 'Memory: each day’s peak (p95)'),
            c.mem,
            'line',
            [m('percentile', MEM, 'p95', F.pct0)],
            { par: hotes(8, ['percentile', MEM]), pas: '1d', seuils: [seuil(0.8, true)], bornes: [0, 1], ...long }
          ),
          tableau(
            T('Marge de chaque machine', 'Headroom of every host'),
            jeu('cpu', 'memory', 'load'),
            [hotes(50, ['percentile', CPU])],
            [
              m('percentile', CPU, T('Processeur, p95', 'CPU, p95'), F.pct, { palette: alertes(0.6, 0.8) }),
              m('percentile', MEM, T('Mémoire, p95', 'Memory, p95'), F.pct, { palette: alertes(0.75, 0.9) }),
              m('percentile', LOAD, T('Charge par cœur, p95', 'Load per core, p95'), F.n2, { palette: alertes(0.7, 1) })
            ],
            { tri: [0, 'desc'], ...long }
          )
        )
      ]
    },
    {
      id: 'hier',
      court: T('Hier', 'Yesterday'),
      titre: T('Aujourd’hui contre hier', 'Today against yesterday'),
      note: T(
        'Après une mise en production : la même heure, la veille.',
        'After a release: the same time, the day before.'
      ),
      rangs: [
        rang(
          13,
          courbes(
            T('Processeur', 'CPU'),
            c.cpu,
            'line',
            [
              m('average', CPU, T('Aujourd’hui', 'Today'), F.pct0, { color: ENCRE.user }),
              m('average', CPU, T('Hier', 'Yesterday'), F.pct0, { shift: '1d', color: '#98A2B3' })
            ],
            { pas: '1h' }
          ),
          courbes(
            T('Mémoire', 'Memory'),
            c.mem,
            'line',
            [
              m('average', MEM, T('Aujourd’hui', 'Today'), F.pct0, { color: ENCRE.user }),
              m('average', MEM, T('Hier', 'Yesterday'), F.pct0, { shift: '1d', color: '#98A2B3' })
            ],
            { pas: '1h' }
          )
        ),
        rang(
          13,
          courbes(
            T('Charge par cœur', 'Load per core'),
            c.load,
            'line',
            [
              m('average', LOAD, T('Aujourd’hui', 'Today'), F.n2, { color: ENCRE.user }),
              m('average', LOAD, T('Hier', 'Yesterday'), F.n2, { shift: '1d', color: '#98A2B3' })
            ],
            { pas: '1h' }
          ),
          courbes(
            T('Attente disque', 'I/O wait'),
            c.cpu,
            'line',
            [
              m('average', mode('iowait'), T('Aujourd’hui', 'Today'), F.pct, { color: ENCRE.user }),
              m('average', mode('iowait'), T('Hier', 'Yesterday'), F.pct, { shift: '1d', color: '#98A2B3' })
            ],
            { pas: '1h' }
          )
        ),
        rang(
          16,
          tableau(
            T('Aujourd’hui, par machine', 'Today, by host'),
            jeu('cpu', 'memory', 'load'),
            [par(HOTE, 50, machine)],
            [
              m('average', CPU, T('Processeur', 'CPU'), F.pct, { palette: alertes(0.7, 0.9) }),
              m('average', MEM, T('Mémoire', 'Memory'), F.pct, { palette: alertes(0.8, 0.92) }),
              m('average', LOAD, T('Charge par cœur', 'Load per core'), F.n2, { palette: alertes(0.8, 1.2) })
            ]
          ),
          tableau(
            T('Hier, par machine', 'Yesterday, by host'),
            jeu('cpu', 'memory', 'load'),
            [par(HOTE, 50, machine)],
            [
              m('average', CPU, T('Processeur', 'CPU'), F.pct, { shift: '1d', palette: alertes(0.7, 0.9) }),
              m('average', MEM, T('Mémoire', 'Memory'), F.pct, { shift: '1d', palette: alertes(0.8, 0.92) }),
              m('average', LOAD, T('Charge par cœur', 'Load per core'), F.n2, {
                shift: '1d',
                palette: alertes(0.8, 1.2)
              })
            ]
          )
        )
      ]
    },
    {
      id: 'seuils',
      court: T('Seuils', 'Thresholds'),
      titre: T('Temps passé au-dessus des seuils', 'Time spent above thresholds'),
      note: T(
        'Une pointe isolée ne vaut pas une alerte : ce tableau dit quelle part du temps chaque machine a passée en faute.',
        'A lone spike is not an alert: this dashboard shows how much of the time each host was in breach.'
      ),
      rangs: [
        rang(
          18,
          tableau(
            T('Part du temps en faute, par machine', 'Share of time in breach, by host'),
            jeu('cpu', 'memory', 'load'),
            [par(HOTE, 50, machine)],
            [
              f(`count(kql='${CPU} >= 0.9') / count(${CPU})`, T('Processeur ≥ 90 %', 'CPU ≥ 90%'), F.pct, {
                palette: alertes(0.01, 0.05)
              }),
              f(
                `count(kql='${mode('iowait')} >= 0.25') / count(${CPU})`,
                T('Attente disque ≥ 25 %', 'I/O wait ≥ 25%'),
                F.pct,
                { palette: alertes(0.01, 0.05) }
              ),
              f(`count(kql='${mode('steal')} >= 0.1') / count(${CPU})`, T('Volé ≥ 10 %', 'Steal ≥ 10%'), F.pct, {
                palette: alertes(0.01, 0.05)
              }),
              f(`count(kql='${MEM} >= 0.92') / count(${MEM})`, T('Mémoire ≥ 92 %', 'Memory ≥ 92%'), F.pct, {
                palette: alertes(0.01, 0.05)
              }),
              f(`count(kql='${LOAD} >= 1') / count(${LOAD})`, T('Charge ≥ 1 par cœur', 'Load ≥ 1 per core'), F.pct, {
                palette: alertes(0.01, 0.05)
              })
            ]
          )
        ),
        rang(
          13,
          courbes(
            T('Machines en faute, par seuil', 'Hosts in breach, by threshold'),
            jeu('cpu', 'memory', 'load'),
            'bar_stacked',
            [
              nbHotes(`${CPU} >= 0.9`, T('Processeur', 'CPU')),
              nbHotes(`${mode('iowait')} >= 0.25`, T('Attente disque', 'I/O wait')),
              nbHotes(`${mode('steal')} >= 0.1`, T('Volé', 'Steal')),
              nbHotes(`${MEM} >= 0.92`, T('Mémoire', 'Memory')),
              nbHotes(`${LOAD} >= 1`, T('Charge', 'Load'))
            ]
          ),
          chiffre(
            T('Temps passé sous tous les seuils', 'Time spent below every threshold'),
            c.cpu,
            f(
              `count(kql='${CPU} < 0.9 and ${mode('iowait')} < 0.25 and ${mode('steal')} < 0.1') / count(${CPU})`,
              T('Objectif : 99 %', 'Target: 99%'),
              { id: 'percent', params: { decimals: 1 } }
            ),
            {
              par: hotes(16),
              colonnes: 4,
              palette: palette([
                [ROUGE, null],
                [JAUNE, 0.95],
                [VERT, 0.99]
              ])
            }
          )
        )
      ]
    }
  ];
}

/* ---------- L’export ---------- */
const CONTROLES = () => [
  [HOTE, T('Machine', 'Host')],
  ['labels.machine', T('Physique ou virtuelle', 'Physical or virtual')],
  ['labels.role', T('Rôle', 'Role')]
];
function objet(t, tous) {
  const id = x => `sre-${x}${anglais ? '-en' : ''}`;
  const references = [];
  const panneaux = [];
  let y = 0;
  const pose = (p, x, w, h, i) => {
    const grille = { x, y, w, h, i };
    if (p.type === 'links') {
      panneaux.push({
        type: 'links',
        gridData: grille,
        panelIndex: i,
        embeddableConfig: {
          attributes: {
            layout: 'horizontal',
            links: tous.map((a, n) => ({
              id: `l${n}`,
              type: 'dashboardLink',
              label: a.court,
              order: n,
              destinationRefName: `link_l${n}_dashboard`
            }))
          },
          enhancements: {}
        }
      });
      tous.forEach((a, n) => references.push({ name: `${i}:link_l${n}_dashboard`, type: 'dashboard', id: id(a.id) }));
      return;
    }
    if (p.type === 'visualization') {
      panneaux.push({
        type: 'visualization',
        gridData: grille,
        panelIndex: i,
        embeddableConfig: { savedVis: p.savedVis, enhancements: {} }
      });
      return;
    }
    const actions = p.detail
      ? {
          dynamicActions: {
            events: [
              {
                eventId: `${i}-detail`,
                triggers: ['FILTER_TRIGGER'],
                action: {
                  factoryId: 'DASHBOARD_TO_DASHBOARD_DRILLDOWN',
                  name: T('Ouvrir le détail de la machine', 'Open host details'),
                  config: { openInNewTab: false, useCurrentDateRange: true, useCurrentFilters: true }
                }
              }
            ]
          }
        }
      : {};
    if (p.detail)
      references.push({
        name: `${i}:drilldown:DASHBOARD_TO_DASHBOARD_DRILLDOWN:${i}-detail:dashboardId`,
        type: 'dashboard',
        id: id('machine')
      });
    // Kibana 9 lit la vue de données dans le panneau, les versions d’avant dans les références du tableau : les deux
    const vues = p.vues.map(name => ({ name, type: 'index-pattern', id: VUE }));
    for (const v of vues) references.push({ ...v, name: `${i}:${v.name}` });
    panneaux.push({
      type: 'lens',
      title: p.title,
      gridData: grille,
      panelIndex: i,
      embeddableConfig: {
        attributes: { ...p.attributes, references: vues },
        enhancements: actions,
        ...(p.periode && { timeRange: p.periode })
      }
    });
  };
  pose({ type: 'links' }, 0, 48, 2, 'nav');
  y += 2;
  if (t.note) {
    pose(texte(t.note), 0, 48, 3, 'note');
    y += 3;
  }
  t.rangs.forEach((r, n) => {
    let x = 0;
    r.panneaux.forEach((p, k) => {
      pose(p, x, k === r.panneaux.length - 1 ? 48 - x : p.w, r.h, `p${n + 1}${k + 1}`);
      x += p.w;
    });
    y += r.h;
  });
  const controles = {};
  CONTROLES().forEach(([champ, title], order) => {
    const c = `c${order}`;
    const choix = champ === HOTE && t.hote ? [t.hote] : [];
    controles[c] = {
      type: 'optionsListControl',
      order,
      grow: true,
      width: 'medium',
      explicitInput: {
        id: c,
        fieldName: champ,
        title,
        searchTechnique: 'prefix',
        selectedOptions: choix,
        singleSelect: !!t.hote && champ === HOTE,
        sort: { by: '_key', direction: 'asc' }
      }
    };
    references.push({ name: `controlGroup_${c}:optionsListDataView`, type: 'index-pattern', id: VUE });
  });
  return {
    id: id(t.id),
    type: 'dashboard',
    attributes: {
      title: `SRE · ${t.titre}`,
      description: t.note || '',
      version: 3,
      timeRestore: true,
      timeFrom: 'now-24h',
      timeTo: 'now',
      refreshInterval: { pause: true, value: 60000 },
      optionsJSON: JSON.stringify({
        useMargins: true,
        syncColors: false,
        syncCursor: true,
        syncTooltips: false,
        hidePanelTitles: false
      }),
      panelsJSON: JSON.stringify(panneaux),
      kibanaSavedObjectMeta: { searchSourceJSON: JSON.stringify({ query: kuery(''), filter: [] }) },
      controlGroupInput: {
        chainingSystem: 'HIERARCHICAL',
        controlStyle: 'oneLine',
        showApplySelections: false,
        ignoreParentSettingsJSON: JSON.stringify({
          ignoreFilters: false,
          ignoreQuery: false,
          ignoreTimerange: false,
          ignoreValidations: false
        }),
        panelsJSON: JSON.stringify(controles)
      }
    },
    references,
    coreMigrationVersion: '8.8.0',
    typeMigrationVersion: '10.2.0'
  };
}
export function exporter(langue = 'fr') {
  anglais = langue === 'en';
  const liste = tableaux();
  const vue = {
    id: VUE,
    type: 'index-pattern',
    attributes: {
      title: MOTIF,
      name: T('Supervision des machines', 'Host monitoring'),
      timeFieldName: '@timestamp',
      allowNoIndex: true,
      fieldAttrs: '{}',
      fieldFormatMap: '{}',
      fields: '[]',
      runtimeFieldMap: '{}',
      sourceFilters: '[]'
    },
    references: [],
    coreMigrationVersion: '8.8.0',
    typeMigrationVersion: '8.0.0'
  };
  return `${[vue, ...liste.map(t => objet(t, liste))].map(o => JSON.stringify(o)).join('\n')}\n`;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let vieux = 0;
  for (const [langue, nom] of [
    ['fr', 'tableaux.ndjson'],
    ['en', 'tableaux.en.ndjson']
  ]) {
    const fichier = new URL(`../examples/supervision/${nom}`, import.meta.url);
    const contenu = exporter(langue);
    if (!process.argv.includes('--check')) writeFileSync(fichier, contenu);
    else if (readFileSync(fichier, 'utf8') !== contenu) {
      console.error(
        `examples/supervision/${nom} ne correspond plus à scripts/supervision.mjs : relancer « node scripts/supervision.mjs »`
      );
      vieux++;
    }
  }
  process.exit(vieux ? 1 : 0);
}
