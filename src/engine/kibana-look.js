/*
 * L’apparence d’un panneau Lens : couleurs choisies, seuils, lignes de référence, bornes d’axe, tri d’un tableau. Rien de
 * tout cela ne change la requête ; le rendu en a besoin pour montrer ce que Kibana montre.
 *
 *   mesure.color   '#24c292'                          couleur fixe d’une série ou d’un chiffre
 *   mesure.paint   { on, bands: [[depuis, couleur]…], from, to, share }   couleur selon la valeur
 *   forme.refs     [{ value, label, color, dash, fill }]
 *   forme.extent   [bas, haut] ou 'data'
 *   forme.sort     { by: rang de la colonne affichée, desc }
 *   forme.gauge    { arc, min, max, goal }
 */
import { isObj } from './base.js';

const HEX = /^#[0-9a-f]{3,8}$/i;
const hex = c => (typeof c === 'string' && HEX.test(c) ? c : undefined);
/*
 * Une palette par valeur → ses bandes, de la plus basse à la plus haute ; null pour « sans borne ». Une palette « custom »
 * dit où chaque couleur commence (colorStops) ; une palette nommée n’a que « stops », qui disent selon la version de
 * Kibana où la couleur commence ou où elle finit.
 */
export function paintOf(palette, on) {
  const p = isObj(palette) && isObj(palette.params) ? palette.params : null;
  if (!p) return undefined;
  const num = v => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  const list = l => (Array.isArray(l) ? l.filter(x => isObj(x) && hex(x.color)) : []);
  const starts = list(p.colorStops);
  const stops = list(p.stops);
  const low = num(p.rangeMin);
  const high = num(p.rangeMax);
  let bands;
  if (starts.length) bands = starts.map((x, i) => [i ? num(x.stop) : low, x.color]);
  else if (stops.length > 1 && num(stops[0].stop) === (low ?? 0)) bands = stops.map(x => [num(x.stop), x.color]);
  else bands = stops.map((x, i) => [i ? num(stops[i - 1].stop) : low, x.color]);
  if (!bands.length) return undefined;
  const open = String(p.continuity || 'above');
  if (/^(below|all)$/.test(open)) bands[0] = [null, bands[0][1]];
  return {
    on,
    bands,
    ...(/^(below|none)$/.test(open) && high !== null && { to: high }),
    // Une part de l’étendue des valeurs affichées, et non une valeur
    ...(p.rangeType !== 'number' && { share: true })
  };
}
// Couleur d’une valeur ; lo et hi : l’étendue à laquelle une palette en parts se rapporte
export function paintAt(paint, value, lo, hi) {
  if (!paint || typeof value !== 'number' || !Number.isFinite(value)) return null;
  const v = paint.share ? (hi > lo ? ((value - lo) / (hi - lo)) * 100 : 100) : value;
  if (paint.to !== undefined && v > paint.to) return null;
  let out = null;
  for (const [from, color] of paint.bands) if (from === null || v >= from) out = color;
  return out;
}
// Encre lisible sur un fond : la plus contrastée des deux
export function inkOn(color) {
  const h = color.replace('#', '');
  const full = h.length < 6 ? [...h].map(c => c + c).join('') : h;
  const [r, g, b] = [0, 2, 4].map(i => {
    const c = Number.parseInt(full.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.2 ? '#101a20' : '#ffffff';
}

// Valeur fixe d’une colonne : « static_value », ou une formule qui n’est qu’un nombre
export function constantOf(col) {
  if (!isObj(col)) return null;
  const p = isObj(col.params) ? col.params : {};
  const v = col.operationType === 'static_value' ? p.value : col.operationType === 'formula' ? p.formula : undefined;
  return v === undefined || v === null || String(v).trim() === '' || !Number.isFinite(Number(v)) ? null : Number(v);
}

// Couleur, ou palette, d’une mesure du panneau
export function measureLook(type, viz, layer, id) {
  if (type === 'lnsXY') {
    const y = (layer.yConfig || []).find(x => isObj(x) && x.forAccessor === id);
    return y && hex(y.color) ? { color: y.color } : {};
  }
  if (type === 'lnsDatatable') {
    const c = (viz.columns || []).find(x => isObj(x) && x.columnId === id);
    const on = c && /^(cell|text|badge)$/.test(c.colorMode) ? c.colorMode : null;
    const paint = on && paintOf(c.palette, on);
    return paint ? { paint } : {};
  }
  if (type === 'lnsHeatmap') {
    const paint = paintOf(viz.palette, 'cell');
    return paint ? { paint } : {};
  }
  if (type === 'lnsGauge') {
    const paint = viz.colorMode === 'none' ? undefined : paintOf(viz.palette, 'cell');
    return id === viz.metricAccessor && paint ? { paint } : {};
  }
  if (/^lns(Legacy)?Metric$/.test(type)) {
    if (id !== (viz.metricAccessor || viz.accessor)) return {};
    const old = type === 'lnsLegacyMetric';
    if (old && !/^(Background|Labels)$/.test(viz.colorMode)) return {};
    const on = viz.applyColorTo === 'value' || viz.colorMode === 'Labels' ? 'text' : 'cell';
    const paint = paintOf(viz.palette, on);
    if (paint) return { paint };
    // Le blanc et le noir de Kibana sont ses fonds par défaut
    return hex(viz.color) && !/^#(f{3,8}|0{3,8})$/i.test(viz.color) ? { color: viz.color, tint: on } : {};
  }
  return {};
}

// Ce que le panneau entier demande : bornes de l’axe, jauge, tuiles, tri
export function panelLook(type, viz, columns, valueIds) {
  const out = {};
  const fixed = id => (id ? constantOf(columns[id]) : null);
  if (type === 'lnsXY') {
    const e = isObj(viz.yLeftExtent) ? viz.yLeftExtent : null;
    if (e && e.mode === 'custom' && Number.isFinite(Number(e.upperBound)) && e.upperBound !== null)
      out.extent = [Number(e.lowerBound) || 0, Number(e.upperBound)];
    if (e && e.mode === 'dataBounds') out.extent = 'data';
  }
  if (type === 'lnsGauge') {
    out.gauge = { form: String(viz.shape || 'horizontalBullet') };
    for (const [k, id] of [
      ['min', viz.minAccessor],
      ['max', viz.maxAccessor],
      ['goal', viz.goalAccessor]
    ]) {
      const v = fixed(id);
      if (v !== null) out.gauge[k] = v;
    }
  }
  if (type === 'lnsMetric') {
    const most = fixed(viz.maxAccessor);
    if (most !== null) out.most = most;
    if (viz.breakdownByAccessor) out.tiles = Number(viz.maxCols) || 3;
    if (typeof viz.subtitle === 'string' && viz.subtitle) out.subtitle = viz.subtitle;
  }
  if (type === 'lnsDatatable' && isObj(viz.sorting) && /^(asc|desc)$/.test(viz.sorting.direction))
    out.sort = { id: viz.sorting.columnId, desc: viz.sorting.direction === 'desc' };
  return out;
}
// Mesures dont le panneau tire une borne ou un but, et qu’il n’écrit pas : { max: colonne… }
export const boundIds = (type, viz, columns) =>
  type === 'lnsGauge' || type === 'lnsMetric'
    ? [
        ['min', viz.minAccessor],
        ['max', viz.maxAccessor],
        ['goal', viz.goalAccessor]
      ].filter(([, id]) => id && columns[id] && constantOf(columns[id]) === null)
    : [];

/*
 * Lignes de référence d’une couche : une par mesure de la couche. Rend { refs, open } : open nomme les mesures que la base
 * doit calculer, faute d’une valeur fixe.
 */
export function referenceLines(layer, columns) {
  const refs = [];
  const open = [];
  for (const id of layer.accessors || []) {
    const y = (layer.yConfig || []).find(x => isObj(x) && x.forAccessor === id) || {};
    const col = columns[id];
    if (!col) continue;
    const value = constantOf(col);
    const look = {
      label: String(col.label || ''),
      color: hex(y.color) || '#69707d',
      ...(/^(dashed|dotted)$/.test(y.lineStyle) && { dash: y.lineStyle }),
      ...(Number(y.lineWidth) > 0 && { width: Math.min(4, Number(y.lineWidth)) }),
      ...(/^(above|below)$/.test(y.fill) && { fill: y.fill }),
      ...(y.axisMode === 'right' && { axis: 'right' })
    };
    // Un repère vertical porte sur l’axe horizontal : le rendu ne le place pas
    if (y.axisMode === 'bottom') continue;
    if (value === null) open.push({ id, ...look });
    else refs.push({ value, ...look });
  }
  return { refs, open };
}
