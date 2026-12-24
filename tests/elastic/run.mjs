#!/usr/bin/env node
/*
 * Banc avant / après sur les tableaux de bord qu’Elastic publie avec ses intégrations : chaque panneau est rejoué comme
 * Kibana l’exécute sur Elasticsearch (« avant »), et sa traduction sur ClickHouse (« après »), sur les mêmes documents.
 *
 *   ELASTIC_INTEGRATIONS=…/integrations ELASTIC_ECS=…/ecs CLICKHOUSE_URL=http://127.0.0.1:8123 ES_URL=http://127.0.0.1:9200 \
 *     node tests/elastic/run.mjs [paquet…] [--part=1/4] [--ecarts] [--bilan=FICHIER] [--garde=DOSSIER] [--rejeu=DOSSIER]
 *
 *   --garde   écrit les réponses d’Elasticsearch, pour rejouer la comparaison sans lui (--rejeu)
 *   --panneau=CLÉ montre les requêtes et les lignes des deux côtés pour un seul panneau
 *   --sans-es exécute le SQL seul : dit ce que ClickHouse refuse, ne prouve rien de plus
 *
 * Les documents sont fabriqués (donnees.mjs) : ils passent les filtres des panneaux, ils n’imitent pas une vraie
 * production. Un panneau sans donnée des deux côtés est compté à part, jamais comme identique.
 */
import '../francais.mjs';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync, gzipSync } from 'node:zlib';
import * as E from '../../src/engine/index.js';
import { boardRun } from '../../src/node/boards.js';
import { declared, ecsFields, objects, packages } from './corpus.mjs';
import { Maker, Usage, choose, esqlOf, mappingOf, seedOf, useDSL, useESQL } from './donnees.mjs';

const opt = n => (process.argv.find(a => a.startsWith(`--${n}=`)) || '').slice(n.length + 3);
const flag = n => process.argv.includes(`--${n}`);
const SRC = process.env.ELASTIC_INTEGRATIONS;
const CH = process.env.CLICKHOUSE_URL;
const ES = process.env.ES_URL;
const REJEU = opt('rejeu');
const GARDE = opt('garde');
if (!SRC || !CH || !(ES || REJEU || flag('sans-es'))) {
  if (process.argv[1] === fileURLToPath(import.meta.url))
    console.log(
      'Banc des tableaux d’Elastic ignoré : ELASTIC_INTEGRATIONS, CLICKHOUSE_URL et ES_URL sont nécessaires.'
    );
  if (process.argv[1] === fileURLToPath(import.meta.url)) process.exit(flag('require') ? 1 : 0);
}
const ecs = ecsFields(process.env.ELASTIC_ECS ? join(process.env.ELASTIC_ECS, 'generated/csv/fields.csv') : '');
const MULTI = new Set([...E.ECS_ARRAYS]);
const DB = 'elastic_public';
const INSTANT = '2026-12-15T10:07:00Z';

/* ---------- Les deux moteurs ---------- */
async function ch(sql, body) {
  const q = new URLSearchParams({
    database: DB,
    default_format: 'JSONEachRow',
    date_time_output_format: 'iso',
    output_format_json_quote_64bit_integers: '0',
    output_format_json_quote_denormals: '1',
    max_execution_time: '30',
    ...(body !== undefined && { query: sql, date_time_input_format: 'best_effort', input_format_null_as_default: '1' })
  });
  const r = await fetch(`${CH}/?${q}`, { method: 'POST', body: body !== undefined ? body : sql });
  const text = await r.text();
  if (!r.ok) return { error: (/Code: \d+\. DB::Exception: [^\n]*/.exec(text) || [text])[0].slice(0, 700) };
  return {
    rows: text
      ? text
          .trim()
          .split('\n')
          .filter(Boolean)
          .map(l => JSON.parse(l))
      : []
  };
}
async function es(method, path, body, type) {
  for (let essai = 0; ; essai++)
    try {
      const r = await fetch(ES + path, {
        method,
        headers: { 'content-type': type || 'application/json' },
        body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
        signal: AbortSignal.timeout(60000)
      });
      return { status: r.status, body: await r.json() };
    } catch (e) {
      if (essai >= 2)
        return {
          status: 0,
          body: {
            error: {
              type: 'connexion',
              reason: `${e.message}${e.cause ? ` (${e.cause.code || e.cause.message})` : ''}, ${method} ${path.slice(0, 200)}, ${String(body && JSON.stringify(body)).length} octets`
            }
          }
        };
    }
}

/* ---------- Un paquet ---------- */
// Types que les panneaux Lens disent de leurs champs
function lensHints(list) {
  const out = new Map();
  const walk = o => {
    if (typeof o === 'string' && /^[{[]/.test(o) && o.length > 20)
      try {
        return walk(JSON.parse(o));
      } catch {
        return undefined;
      }
    if (!o || typeof o !== 'object') return undefined;
    if (o.sourceField && o.dataType && o.operationType && !/^(count|unique_count)$/.test(o.operationType))
      out.set(o.sourceField.replace(/\.keyword$/, ''), o.dataType);
    for (const x of Object.values(o)) walk(x);
    return undefined;
  };
  list.forEach(o => walk(o.attributes));
  return out;
}
const WINDOWS = [900, 3600, 86400, 604800];
const HEAD =
  /^((?:\s*(?:\/\/[^\n]*\n|\/\*[\s\S]*?\*\/|SET[^;]*;))*\s*(?:FROM|TS)\s+)((?:"[^"]*"|[^\s|,])+(?:\s*,\s*[^\s|,]+)*)/i;

// naming(motif) : nom de l’index qui reçoit les documents du motif (kibana.mjs veut des noms que ses vues retrouvent)
export function prepare(pkg, now, naming) {
  const list = objects(SRC, pkg);
  const text = list.map(o => JSON.stringify(o)).join('\n');
  // Tranches d’un jour privées de leurs bords (dropPartials) : il n’en reste une que sur plus de deux jours
  const days = /"dropPartials":true[^{}]*"interval":"1d"|"interval":"1d"[^{}]*"dropPartials":true/.test(text);
  const seconds = days ? 604800 : WINDOWS[seedOf(pkg) % WINDOWS.length];
  const win = { from: now - seconds * 1000, to: now + 1, now };
  const dashes = list.filter(o => o.type === 'dashboard').map(o => `dashboard:${o.id}`);
  const read = cfg => {
    const boards = dashes.map(key => E.kibanaBoard([text], cfg, { key, seconds })).filter(Boolean);
    for (const b of boards) {
      const qs = b.groups
        .flatMap(g => g.panels)
        .flatMap(p => p.queries)
        .filter(q => q.esql !== undefined);
      const asts = qs.map(q => esqlOf(q.esql)).filter(Boolean);
      const vars = choose(asts, Object.assign({}, ...qs.map(q => q.vars)));
      for (const q of qs) q.vars = vars;
    }
    return boards;
  };
  const first = read(E.DEFAULT_CONFIG);
  const known = declared(SRC, pkg, ecs);
  const hints = lensHints(list);
  const sources = new Map();
  for (const b of first)
    for (const q of b.groups.flatMap(g => g.panels).flatMap(p => p.queries)) {
      // Sans index : la vue de données par défaut de Kibana. ROW, lui, ne lit rien
      if (!q.pattern && q.esql !== undefined) continue;
      if (!sources.has(q.pattern))
        sources.set(q.pattern, { pattern: q.pattern, u: new Usage(), queries: [], ts: false });
      const s = sources.get(q.pattern);
      const own = q.time ? E.eqPanelWindow(q, win) : null;
      const at = own || win;
      const ask = q.esql === undefined ? q.asked || q.dsl : q.filter ? { query: q.asked || q.filter } : {};
      const dsl = E.eqBindTime(ask, at.from, at.to);
      const ast = q.esql !== undefined ? esqlOf(q.esql) : null;
      s.queries.push({ dsl, ast, vars: q.vars || {}, own });
      useDSL(s.u, dsl);
      if (/"_index"/.test(JSON.stringify(dsl)))
        ['data_stream.type', 'data_stream.dataset'].forEach(f => s.u.want(f, 'str'));
      if (ast) {
        useESQL(s.u, ast, q.vars || {});
        if (ast.commands[0].cmd === 'ts') s.ts = true;
      }
    }
  // Un tableau lit logs-* en filtrant sur _index, un autre lit cet index directement : ce sont les mêmes documents
  const inside = new Map();
  for (const s of [...sources.values()])
    for (const name of new Set(
      s.queries.flatMap(q => [...JSON.stringify(q.dsl || {}).matchAll(/"_index":"([^"]+)"/g)].map(m => m[1]))
    )) {
      const own = sources.get(name);
      if (!own || own === s) continue;
      for (const q of own.queries) {
        s.queries.push({
          ...q,
          dsl: {
            ...q.dsl,
            query: {
              bool: { filter: [(q.dsl && q.dsl.query) || { match_all: {} }, { match_phrase: { _index: name } }] }
            }
          }
        });
        useDSL(s.u, q.dsl);
        if (q.ast) useESQL(s.u, q.ast, q.vars);
      }
      sources.delete(name);
      inside.set(name, s);
    }
  const indexName = pattern => pattern.replace(/\*/g, 'x').toLowerCase();
  let n = 0;
  for (const s of sources.values()) {
    const id = `${pkg.replace(/\W/g, '_')}_${n++}`;
    s.index = (naming && naming(s.pattern)) || `pub-${id.toLowerCase()}`;
    s.table = `${DB}.${id}`;
    s.mapping = mappingOf(s.u, known, ecs, hints, s.ts);
    if (s.ts) s.mapping.properties['passerelle.serie'] = { type: 'keyword', time_series_dimension: true };
    s.docs = documents(s, win, seedOf(id));
    const dates = s.docs.map(d => Date.parse(d['@timestamp']));
    s.body = {
      settings: Object.assign(
        { number_of_shards: 1, number_of_replicas: 0, 'mapping.total_fields.limit': 5000, max_result_window: 50000 },
        s.ts && {
          mode: 'time_series',
          routing_path: ['passerelle.serie'],
          'time_series.start_time': new Date(Math.min(win.from, ...dates) - 86400000).toISOString(),
          'time_series.end_time': new Date(now + 86400000).toISOString()
        }
      ),
      mappings: s.mapping
    };
  }
  // Tables de référence (LOOKUP JOIN) : un document par valeur de la clé, avec le champ que la requête y prend
  for (const ast of [...sources.values()].flatMap(s => s.queries.map(q => q.ast)).filter(Boolean))
    for (const [i, c] of ast.commands.entries()) {
      if (c.cmd !== 'join' || sources.has(c.index)) continue;
      const key = c.on[0].v;
      const taken = new Set(
        [...JSON.stringify(ast.commands.slice(i + 1)).matchAll(/"t":"field","v":"([^"]+)"/g)]
          .map(m => m[1])
          .filter(f => f !== key && f.includes('.'))
      );
      const mapping = {
        subobjects: false,
        properties: Object.fromEntries([key, ...taken].map(f => [f, { type: 'keyword' }]))
      };
      const values = /_key$/.test(key)
        ? [...'abcdef'].flatMap(a => [...'abcde'].map(b => `id-${a}::id-${b}`))
        : [...'abcdef'].map(a => `id-${a}`);
      const name = `${pkg.replace(/\W/g, '_')}_${n++}`;
      sources.set(c.index, {
        pattern: c.index,
        index: c.index,
        table: `${DB}.${name}`,
        queries: [],
        mapping,
        docs: values.map((v, k) =>
          Object.assign(
            { [key]: v },
            Object.fromEntries([...taken].map(f => [f, `${f.split('.').pop()}-ref-${k % 7}`]))
          )
        ),
        body: { settings: { 'index.mode': 'lookup' }, mappings: mapping }
      });
    }
  // La table et son profil sont tirés du mapping par Passerelle, comme le ferait un utilisateur
  const conf = { index_mapping: {}, tables: {} };
  for (const s of sources.values()) {
    const r = E.schemaFromElastic(
      JSON.stringify({ [s.index]: { mappings: s.mapping } }),
      E.mergeConfig(E.DEFAULT_CONFIG, { clickhouse: { index_mapping: { [s.index]: s.table } } }),
      {}
    );
    const t = (r.tables || [])[0];
    if (!t || t.error) throw new Error(`${s.pattern} : ${r.error || (t && t.error)}`);
    s.ddl = t.sql;
    if (s.pattern) conf.index_mapping[s.pattern] = s.table;
    else conf.default_table = s.table;
    conf.tables[s.table] = t.profile;
    s.profile = t.profile;
    // Index de destination d’un transform : sa propre table, avec les seuls documents qu’il reçoit
    s.apart = [
      ...new Set(
        s.docs
          .map(d => d.__index)
          .filter(n => /_latest/.test(n || '') || [...inside.keys()].some(k => indexName(k) === n))
      )
    ].map((name, i) => {
      const table = `${s.table}_apart${i}`;
      const pattern = s.queries
        .flatMap(q => [...JSON.stringify(q.dsl).matchAll(/"_index":"([^"]+)"/g)].map(m => m[1]))
        .find(p => indexName(p) === name);
      conf.index_mapping[pattern] = table;
      conf.tables[table] = t.profile;
      return { name, table };
    });
  }
  const cfg = E.mergeConfig(E.DEFAULT_CONFIG, { clickhouse: conf });
  return {
    pkg,
    seconds,
    win,
    sources: [...sources.values()],
    inside: [...inside.keys()].map(k => [k, { index: indexName(k) }]),
    cfg,
    boards: read(cfg)
  };
}

/* ---------- Documents ---------- */
function documents(s, win, seed) {
  const m = new Maker(seed, s.mapping, s.u, win, MULTI);
  const fields = Object.keys(s.mapping.properties).filter(f => f !== '@timestamp' && f !== 'passerelle.serie');
  const out = [];
  const usage = s.queries.map(q => {
    const u = new Usage();
    useDSL(u, q.dsl);
    if (q.ast) useESQL(u, q.ast, q.vars);
    return new Set([...u.fields.keys()]);
  });
  const scenario = (q, mine) => {
    const doc = {};
    for (const f of fields)
      if (m.r() < (mine.has(f) ? 0.96 : 0.35)) {
        const v = m.random(f);
        if (v !== undefined) doc[f] = v;
      }
    if (q.dsl.aggs) m.branches(q.dsl.aggs, doc);
    if (q.ast) m.scenario(q.ast, q.vars, doc);
    if (q.dsl.query) m.dsl(q.dsl.query, doc, true);
    // Date de tri d’un top_metrics : toujours là. Sans elle, Elasticsearch 9.5.4 coupe la connexion en écrivant sa réponse
    for (const [, f] of JSON.stringify(q.dsl.aggs || {}).matchAll(/"top_metrics":\{[^}]*\}\],"sort":\{"([^"]+)"/g))
      if (doc[f] === undefined && s.mapping.properties[f] && s.mapping.properties[f].type === 'date')
        doc[f] = m.random(f);
    delete doc['@timestamp'];
    m.stream(doc);
    return doc;
  };
  const span = win.now - win.from;
  if (!s.ts) {
    const shifts = new Map();
    const owns = new Map();
    const per = Math.max(4, Math.min(14, Math.floor(2400 / Math.max(1, s.queries.length))));
    s.queries.forEach((q, i) => {
      // Période décalée (« la veille ») : ses documents tombent dans la fenêtre décalée
      const back = /"gte":"[^"|]+\|\|-(\d+)([smhdw])"/.exec(JSON.stringify(q.dsl.query || {}));
      const by = back ? Number(back[1]) * { s: 1e3, m: 6e4, h: 36e5, d: 864e5, w: 6048e5 }[back[2]] : 0;
      for (let k = 0; k < per; k++) {
        const d = scenario(q, usage[i]);
        shifts.set(d, by);
        // Période propre au panneau : ses documents y tombent, sans remonter au-delà de trois ans
        if (q.own) owns.set(d, [Math.max(q.own.from, win.now - 3 * 31536e6), q.own.to]);
        out.push(d);
      }
    });
    // Instants tous différents, plus denses vers la fin ; un document sur trente tombe avant la fenêtre
    out.forEach(d => {
      const old = m.r() < 1 / 30;
      d['@timestamp'] = old
        ? win.from - 1 - Math.floor(m.r() * span)
        : win.now - 1 - Math.floor(m.r() ** 1.3 * (span - 2));
      d['@timestamp'] -= shifts.get(d);
      if (owns.has(d) && !old) {
        const [a, b] = owns.get(d);
        d['@timestamp'] = b - 2 - Math.floor(((win.now - 1 - d['@timestamp'] - shifts.get(d)) / span) * (b - a - 3));
      }
    });
    const used = new Set();
    for (const d of out) {
      while (used.has(d['@timestamp'])) d['@timestamp']--;
      used.add(d['@timestamp']);
      d['@timestamp'] = new Date(d['@timestamp']).toISOString();
    }
    return out;
  }
  // Séries temporelles : les dimensions ne bougent pas, les compteurs montent (et repartent parfois de zéro)
  const props = s.mapping.properties;
  const metric = fields.filter(f => props[f].time_series_metric);
  const seen = new Set();
  const series = [];
  s.queries.forEach((q, i) => {
    for (let k = 0; k < 3; k++) {
      const doc = scenario(q, usage[i]);
      const id = JSON.stringify(Object.fromEntries(Object.entries(doc).filter(([f]) => !props[f].time_series_metric)));
      if (seen.has(id)) continue;
      seen.add(id);
      series.push({ doc, mine: usage[i] });
    }
  });
  const steps = Math.max(6, Math.min(16, Math.floor(4000 / Math.max(1, series.length))));
  const used = new Set();
  series.forEach(({ doc, mine }, n) => {
    const level = {};
    const here = metric.filter(f => doc[f] !== undefined || mine.has(f));
    for (const f of here) level[f] = props[f].time_series_metric === 'counter' ? Math.floor(m.r() * 5000) : null;
    for (let k = 0; k < steps; k++) {
      let t = win.from + Math.floor(((k + 0.15 + 0.7 * m.r()) / steps) * span);
      while (used.has(t)) t++;
      used.add(t);
      const d = { '@timestamp': new Date(Math.min(t, win.now - 1)).toISOString(), 'passerelle.serie': `s${n}` };
      for (const f of Object.keys(doc)) if (!props[f].time_series_metric) d[f] = doc[f];
      for (const f of here) {
        if (m.r() < 0.05) continue;
        if (level[f] !== null) {
          level[f] = m.r() < 0.06 ? Math.floor(m.r() * 40) : level[f] + Math.floor(m.r() * 900);
          d[f] = level[f];
        } else
          d[f] = k === 0 && doc[f] !== undefined ? doc[f] : k % 4 === 0 && doc[f] !== undefined ? doc[f] : m.random(f);
      }
      out.push(d);
    }
  });
  return out;
}
// Histogramme exponentiel → une valeur par tranche, celle qui minimise l’erreur relative, et son poids
function weights({ scale, positive }) {
  const base = 2 ** (2 ** -scale);
  return { values: positive.indices.map(i => (base ** i * 2 * base) / (1 + base)), counts: positive.counts };
}
// Document d’Elasticsearch → ligne de la table
function rowOf(doc, s) {
  const p = s.profile;
  const out = {};
  for (const [f, v] of Object.entries(doc)) {
    if (f === '__index') continue;
    const col = (p.field_mapping || {})[f] || f;
    const t = p.columns[col];
    if (t === undefined) continue;
    out[col] = /^Array\(/.test(t)
      ? [].concat(v)
      : t === 'Point'
        ? [v.lon, v.lat]
        : v && v.scale !== undefined
          ? weights(v)
          : v;
  }
  return JSON.stringify(out);
}

/* ---------- Exécution ---------- */
const id = x => createHash('sha1').update(JSON.stringify(x)).digest('base64url').slice(0, 16);
const slim = b => {
  const o = {};
  for (const k of ['aggregations', 'hits', 'columns', 'values', 'error', 'status']) if (b[k] !== undefined) o[k] = b[k];
  if (o.hits && o.hits.hits)
    o.hits = { total: o.hits.total, hits: o.hits.hits.map(h => ({ _source: h._source, fields: h.fields })) };
  return o;
};
async function pool(list, n, fn) {
  const it = list[Symbol.iterator]();
  await Promise.all(
    Array.from({ length: n }, async () => {
      for (const x of it) await fn(x);
    })
  );
}
function show(x, r, p) {
  console.log(`## ${x.title} — ${x.kind}, ${x.verdict} : ${r.state} ${r.reason || ''}\n${(r.diffs || []).join('\n')}`);
  x.queries.forEach((q, i) => {
    const win = E.eqPanelWindow(q, p.win);
    console.log(
      q.esql !== undefined ? `${q.esql}\n${JSON.stringify(q.vars)}` : JSON.stringify(q.dsl),
      '\nvue',
      JSON.stringify(q.view),
      '\nforme',
      JSON.stringify(q.shape)
    );
    const time = { from: new Date(win.from).toISOString(), to: new Date(win.to - 1).toISOString() };
    const t =
      q.esql !== undefined
        ? E.translateESQL(q.esql, p.cfg, {
            index: q.pattern,
            filter: q.filter ? E.eqBindTime(q.asked || q.filter, win.from, win.to) : null,
            vars: q.vars,
            bindVars: true,
            time
          })
        : E.translateDSL(JSON.stringify(E.eqBindTime(q.asked || q.dsl, win.from, win.to)), p.cfg, {
            index: q.pattern,
            view: q.view ? { ...q.view, time } : undefined
          });
    console.log(t.sql || t.error || t.unsupported);
    const out = r.queries[i] || {};
    for (const k of ['es', 'ch'])
      console.log(
        k,
        (out[k] || []).length,
        out[`${k}_error`] || '',
        '\n' +
          (out[k] || [])
            .slice(0, +(process.env.LIGNES || 8))
            .map(l => JSON.stringify(l))
            .join('\n')
      );
  });
}
export async function runPackage(pkg, now, kept, hooks = {}) {
  await fetch(`${CH}/`, { method: 'POST', body: `CREATE DATABASE IF NOT EXISTS ${DB}` });
  const p = prepare(pkg, now, hooks.naming);
  const iso = new Date(now).toISOString();
  const tape = kept || {};
  for (const s of p.sources) {
    await ch(`DROP TABLE IF EXISTS ${s.table}`);
    const made = await ch(s.ddl.replace(/;\s*$/, ''));
    if (made.error) throw new Error(`${pkg} ${s.pattern} : table refusée : ${made.error}`);
    if (s.docs.length) {
      const put = await ch(`INSERT INTO ${s.table} FORMAT JSONEachRow`, s.docs.map(d => rowOf(d, s)).join('\n'));
      if (put.error) throw new Error(`${pkg} ${s.pattern} : insertion refusée : ${put.error}`);
    }
    for (const x of s.apart) {
      await ch(`DROP TABLE IF EXISTS ${x.table}`);
      await ch(`CREATE TABLE ${x.table} AS ${s.table}`);
      await ch(
        `INSERT INTO ${x.table} FORMAT JSONEachRow`,
        s.docs
          .filter(d => d.__index === x.name)
          .map(d => rowOf(d, s))
          .join('\n')
      );
    }
    if (!ES) continue;
    await es('DELETE', `/${s.index}`);
    s.others = [...new Set(s.docs.map(d => d.__index).filter(Boolean))];
    for (const name of [s.index, ...s.others]) {
      if (name !== s.index) await es('DELETE', `/${name}`);
      const c = await es('PUT', `/${name}`, s.body);
      if (c.status !== 200)
        throw new Error(`${pkg} ${s.pattern} : index refusé : ${JSON.stringify(c.body.error).slice(0, 500)}`);
    }
    for (let i = 0; i < s.docs.length; i += 1000) {
      const lines = s.docs
        .slice(i, i + 1000)
        .map(
          d =>
            `{"create":{"_index":"${d.__index || s.index}"}}\n${JSON.stringify(Object.assign({}, d, { __index: undefined }))}\n`
        );
      const r = await es('POST', `/${s.index}/_bulk`, lines.join(''), 'application/x-ndjson');
      if (r.body.errors !== false) {
        const bad = (r.body.items || []).map(x => x.create).filter(x => x.error);
        throw new Error(
          `${pkg} ${s.pattern} : ${bad.length} documents refusés, ex. ${JSON.stringify(bad[0] || r.body).slice(0, 500)}`
        );
      }
    }
    await es('POST', `/${[s.index, ...s.others].join(',')}/_refresh`);
  }
  const at = new Map([...p.sources.map(s => [s.pattern, s]), ...p.inside]);
  const ask = async (key, call) => {
    // Une copie : le rejeu complète la réponse sur place (groupe « Autre »)
    if (tape[key]) return structuredClone(tape[key]);
    if (!ES) return { status: 0, body: { error: { type: 'rejeu', reason: 'requête absente de l’enregistrement' } } };
    const r = await call();
    if (GARDE) tape[key] = structuredClone({ status: r.status, body: slim(r.body) });
    return r;
  };
  const io = {
    // now est figé des deux côtés : les deux moteurs ne reçoivent pas la requête au même instant
    sql: sql =>
      ch(
        sql.replace(/\bnow(?:64)?\((?:3|'([^']+)')?\)/g, (_, zone) => {
          const at = `toDateTime64('${iso.replace('T', ' ').replace('Z', '')}', 3, 'UTC')`;
          return zone && zone !== 'UTC' ? `toTimeZone(${at}, '${zone}')` : at;
        })
      ),
    search: flag('sans-es')
      ? null
      : (pattern, dsl) => {
          const s = at.get(pattern);
          const body = Object.assign({ track_total_hits: true }, E.eqPinNow(dsl, now).dsl);
          return ask(id([s.index, body]), () =>
            es('POST', `/${[s.index, ...(s.others || [])].join(',')}/_search?allow_partial_search_results=false`, body)
          );
        },
    esql: async body => {
      const query = body.query
        .replace(HEAD, (_, a, b) => {
          const whole = at.get(b.replace(/["\s]/g, ''));
          return (
            a +
            (whole
              ? whole.index
              : b
                  .split(',')
                  .map(x => (at.get(x.trim().replace(/"/g, '')) || { index: x }).index)
                  .join(','))
          );
        })
        .replace(/\bNOW\(\)/gi, `TO_DATETIME("${iso}")`);
      const run = async q => {
        const full = Object.assign({}, body, { query: q });
        return ask(id(['esql', full]), () => es('POST', '/_query?allow_partial_results=false', full));
      };
      const r = await run(query);
      // Elasticsearch 9.5.4 échoue (500, class_cast_exception) sur LAST(x, CASE(x IS NOT NULL, date, NULL)) : même mesure, écrite avec WHERE
      if (r.status !== 500 || !/class_cast/.test(JSON.stringify(r.body))) return r;
      return run(query.replace(/LAST\(([^(),]+), CASE\(([^(),]+), ([\w.`@]+), NULL\)\)/g, 'LAST($1, $3) WHERE $2'));
    }
  };
  const lines = [];
  if (hooks.ready) await hooks.ready(p);
  const one = opt('panneau');
  if (one) {
    for (const b of p.boards)
      for (const g of b.groups) g.panels = g.panels.filter(x => x.key.includes(one) || x.title === one);
    p.boards = p.boards.filter(b => b.groups.some(g => g.panels.length));
  }
  await pool(p.boards, hooks.board ? 1 : ES ? 6 : 4, async b => {
    const res = await boardRun(b, p.cfg, p.win, io);
    b.results = res;
    if (opt('rapport')) report(pkg, b, p);
    if (hooks.board) await hooks.board(b, p);
    for (const x of b.groups.flatMap(g => g.panels)) {
      const r = res[x.key];
      if (one) show(x, r, p);
      lines.push({
        pkg,
        board: b.title,
        key: x.key,
        title: x.title,
        kind: x.kind,
        chart: x.chart,
        verdict: x.verdict,
        state: r.state || (x.chart === 'text' ? 'text' : 'not_compared'),
        reason: r.reason || '',
        diffs: (r.diffs || []).slice(0, 2),
        rows: r.queries.map(q => [q.es ? q.es.length : null, q.ch ? q.ch.length : null]),
        err: r.queries.map(q => q.ch_error).filter(Boolean)[0],
        issues: x.issues.filter(i => i.kind === 'todo').map(i => i.label)
      });
    }
  });
  for (const s of p.sources) {
    if (ES) await es('DELETE', `/${[s.index, ...(s.others || [])].join(',')}`);
    if (!flag('laisse')) for (const t of [s.table, ...s.apart.map(x => x.table)]) await ch(`DROP TABLE IF EXISTS ${t}`);
  }
  if (GARDE) {
    mkdirSync(GARDE, { recursive: true });
    writeFileSync(join(GARDE, `${pkg}.json.gz`), gzipSync(JSON.stringify({ now, tape }), { level: 9 }));
  }
  return { p, lines };
}

// Rapport avant / après d’un tableau, le même que celui de « passerelle verify dashboards »
function report(pkg, b, p) {
  const byState = {};
  for (const r of Object.values(b.results)) if (r.state) byState[r.state] = (byState[r.state] || 0) + 1;
  mkdirSync(opt('rapport'), { recursive: true });
  writeFileSync(
    join(opt('rapport'), `${pkg}--${b.key.replace(/^dashboard:/, '')}.html`),
    E.boardReportHTML({
      generated_at: new Date(p.win.now).toISOString(),
      passerelle: process.env.npm_package_version || 'dev',
      engines: { Elasticsearch: process.env.ES_VERSION || '9.5.4', ClickHouse: process.env.CH_VERSION || '26.9' },
      window: { from: new Date(p.win.from).toISOString(), to: new Date(p.win.to).toISOString() },
      summary: { byState },
      notes: [],
      boards: [b]
    })
  );
}
// Écarts expliqués, un par panneau : « clé, tabulation, raison ». Ils viennent d’Elasticsearch, du paquet, ou d’un ordre
// que ClickHouse ne reproduit pas ; tout écart absent de la liste fait échouer le banc
const accepted = () => {
  const f = join(dirname(fileURLToPath(import.meta.url)), 'admis.txt');
  const lines = existsSync(f) ? readFileSync(f, 'utf8').split('\n') : [];
  return new Map(lines.filter(l => l && !l.startsWith('#')).map(l => l.split('\t')));
};
async function main() {
  const names = process.argv.slice(2).filter(a => !a.startsWith('--'));
  let list = names.length ? names : packages(SRC);
  if (opt('part')) {
    const [i, n] = opt('part').split('/').map(Number);
    list = list.filter((_, k) => k % n === i - 1);
  }
  const all = [];
  const broken = [];
  // Un instant fixe rend les documents, donc les résultats, identiques d’un passage à l’autre ; « maintenant » en explore d’autres
  const base =
    opt('instant') === 'maintenant' ? Math.floor(Date.now() / 60000) * 60000 : Date.parse(opt('instant') || INSTANT);
  for (const pkg of list) {
    let now = base;
    let kept = null;
    if (REJEU) {
      const f = join(REJEU, `${pkg}.json.gz`);
      if (!existsSync(f)) continue;
      const k = JSON.parse(gunzipSync(readFileSync(f)));
      now = k.now;
      kept = k.tape;
    }
    try {
      const { lines } = await runPackage(pkg, now, kept);
      all.push(...lines);
      const n = s => lines.filter(l => l.state === s).length;
      console.log(
        `${pkg} : ${lines.length} panneaux, ${n('identical')} identiques, ${n('different')} différents, ${n('error')} erreurs, ${n('inconclusive')} sans conclusion, ${n('not_compared')} non comparés, ${n('text')} textes`
      );
    } catch (e) {
      broken.push(`${pkg} : ${e.message}`);
      console.log(`✗ ${pkg} : ${process.env.TRACE ? e.stack : e.message}`);
    }
  }
  const known = accepted();
  const stale = [];
  for (const l of all) {
    const why = known.get(l.key);
    if (why && (l.state === 'different' || l.state === 'error')) {
      l.was = l.state;
      l.state = 'accepted';
      l.why = why;
    } else if (why && l.state === 'identical') stale.push(l.key);
  }
  if (opt('bilan')) writeFileSync(opt('bilan'), JSON.stringify(all));
  const count = {};
  for (const l of all) count[l.state] = (count[l.state] || 0) + 1;
  if (flag('ecarts'))
    for (const l of all)
      if (l.state === 'different' || l.state === 'error')
        console.log(
          `${l.state === 'error' ? '✗' : '≠'} ${l.pkg} › ${l.board} › ${l.title} [${l.key}] : ${l.reason || l.diffs.map(d => d.slice(0, 300)).join(' || ')}`
        );
  console.log(
    `Bilan : ${all.length} panneaux ${JSON.stringify(count)}${broken.length ? `, ${broken.length} paquets en échec` : ''}`
  );
  if (stale.length) console.log(`À relire dans admis.txt, sans écart cette fois : ${stale.join(', ')}`);
  process.exit(broken.length || count.different || (count.error && !flag('sans-es')) ? 1 : 0);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
