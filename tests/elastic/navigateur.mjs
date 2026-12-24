/*
 * Un vrai Kibana, vu d’un navigateur : importer des objets, ouvrir un tableau de bord sur une fenêtre donnée, relever les
 * recherches qui partent, et les mettre en forme canonique pour les comparer à celles que Passerelle reconstruit.
 */
import * as E from '../../src/engine/index.js';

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
export const near = (a, b, tolerance) => {
  const [x, y] = [a, b].map(t => t.match(/\b1[6-9]\d{11}\b/g) || []);
  const blank = t => t.replace(/\b1[6-9]\d{11}\b/g, '');
  return x.length === y.length && blank(a) === blank(b) && x.every((v, i) => Math.abs(v - y[i]) <= tolerance);
};

/* ---------- Kibana ---------- */
export const recent = v => {
  const [a, b] = String(v || '0.0')
    .split('.')
    .map(Number);
  return a > 8 || (a === 8 && b >= 8);
};
// Objets enregistrés : une ligne JSON chacun. Rend ce que Kibana refuse
export async function importer(kibana, lignes) {
  const form = new FormData();
  form.append('file', new Blob([`${lignes.join('\n')}\n`], { type: 'application/x-ndjson' }), 'export.ndjson');
  const r = await fetch(`${kibana}/api/saved_objects/_import?overwrite=true`, {
    method: 'POST',
    headers: { 'kbn-xsrf': 'passerelle' },
    body: form
  });
  const b = await r.json();
  return {
    ok: r.ok,
    count: b.successCount,
    bad: (b.errors || []).map(
      e =>
        `${e.type}:${e.id} ${e.error.type}${e.error.references ? ` ${e.error.references.map(x => x.id)}` : ''}${e.error.message ? ` ${e.error.message.slice(0, 200)}` : ''}`
    ),
    body: b,
    status: r.status
  };
}
const searches = post => {
  const b = JSON.parse(post);
  return (b.batch ? b.batch.map(x => x.request) : [b]).map(x => (x.params && x.params.body) || x.params || x);
};
/*
 * Des mesures décalées dans le temps (« la veille ») : Kibana réunit les périodes dans une requête, une par tranche d’un
 * « filters » ; Passerelle écrit une requête par période. Rend les secondes d’après la première, ou rien.
 */
const perPeriod = dsl => {
  const top = Object.values(dsl.aggs || {});
  const split = top.length === 1 && top[0].filters && isObj(top[0].filters.filters) ? top[0] : null;
  const ranges = split ? Object.values(split.filters.filters) : [];
  if (ranges.length < 2 || !split.aggs || !ranges.every(r => isObj(r) && isObj(r.range))) return [];
  const all = [].concat(((dsl.query || {}).bool || {}).filter || []);
  // La condition « l’une ou l’autre période » laisse la place à la période elle-même
  const rest = all.filter(
    f =>
      !(
        isObj(f.bool) &&
        Array.isArray(f.bool.should) &&
        f.bool.should.every(x => isObj(x.range) || JSON.stringify(x).includes('"range"'))
      )
  );
  return ranges.map(r => ({
    ...dsl,
    query: { bool: { ...dsl.query.bool, filter: rest.concat(r) } },
    aggs: split.aggs
  }));
};
// Sans les bornes d’un histogramme, que Kibana n’envoie pas dans ce cas
const unbounded = dsl => JSON.parse(JSON.stringify(dsl, (k, v) => (k === 'extended_bounds' ? undefined : v)));
export async function visiter(page, kibana, b, win, png, size) {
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
    `${kibana}/app/dashboards#/view/${encodeURIComponent(b.key.replace(/^dashboard:/, ''))}?embed=true&hide-filter-bar=true&_g=${encodeURIComponent(g)}`,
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
    await page.screenshot({ path: png, type: 'jpeg', quality: 72, ...size });
  }
  page.off('request', listen);
  return seen;
}

/*
 * Les requêtes d’un tableau, telles que Passerelle les reconstruit, face à celles que Kibana a envoyées. missing : [requête,
 * titres des panneaux]… ; extra : celles de Kibana que rien ne reconstruit.
 */
export function rapprocher(b, seen, win) {
  const ours = b.groups
    .flatMap(g => g.panels)
    .flatMap(x => x.queries.map(q => ({ title: x.title, q, map: x.chart === 'map' || /^TSVB/.test(x.kind) })));
  const dsls = new Map();
  const owns = new Set();
  // Curseur de temps : Kibana n’interroge que la partie enregistrée de la période, Passerelle toute la période
  const slider = b.slider ? win.to - win.from : 0;
  const maps = new Set();
  for (const { title, q, map } of ours) {
    if (q.esql !== undefined) continue;
    const own = E.eqPanelWindow(q, win);
    const c = canonical(E.eqBindTime(q.asked || q.dsl, own.from, own.to));
    if (map) maps.add(c);
    if (q.time) owns.add(c);
    dsls.set(c, (dsls.get(c) || []).concat(title));
  }
  const theirs = new Set(seen.filter(x => x.dsl && !x.esql && (x.dsl.aggs || x.dsl.query)).map(x => canonical(x.dsl)));
  for (const c of dsls.keys()) {
    const tolerance = Math.max(slider, owns.has(c) ? 20 * 60000 : 0);
    const twin = !theirs.has(c) && tolerance && [...theirs].find(t => !dsls.has(t) && near(c, t, tolerance));
    if (twin) {
      theirs.delete(twin);
      theirs.add(c);
    }
  }
  const shifted = new Set(
    seen.filter(x => x.dsl && !x.esql).flatMap(x => perPeriod(x.dsl).map(d => canonical(unbounded(d))))
  );
  if (shifted.size)
    for (const { q } of ours) {
      if (q.esql !== undefined) continue;
      const own = E.eqPanelWindow(q, win);
      const dsl = E.eqBindTime(q.asked || q.dsl, own.from, own.to);
      if (shifted.has(canonical(unbounded(dsl)))) theirs.add(canonical(dsl));
    }
  const same = [...dsls].filter(([c]) => theirs.has(c));
  // Tuiles vectorielles d’une carte, TSVB : le serveur de Kibana écrit la requête, le navigateur ne la voit pas
  const tiles = [...dsls].filter(([c]) => !theirs.has(c) && maps.has(c)).length;
  const missing = [...dsls].filter(([c]) => !theirs.has(c) && !maps.has(c));
  const extra = [...theirs].filter(c => !dsls.has(c));
  const esql = ours.filter(x => x.q.esql !== undefined);
  const flat = t => t.replace(/\s+/g, ' ').trim();
  const sent = new Set(seen.filter(x => x.esql).map(x => flat(x.esql)));
  const esqlSame = esql.filter(x => sent.has(flat(x.q.esql)));
  return { asked: dsls.size, same, missing, extra, tiles, esql, esqlSame };
}
