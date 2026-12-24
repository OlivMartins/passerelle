#!/usr/bin/env node
/*
 * Banc ES|QL : les tests d’Elasticsearch lui-même (x-pack/plugin/esql/qa/testFixtures, fichiers .csv-spec), avec leurs jeux
 * de données et leurs résultats attendus, rejoués par la traduction sur ClickHouse.
 *
 *   ELASTICSEARCH_SRC=…/elasticsearch CLICKHOUSE_URL=http://127.0.0.1:8123 node tests/esql/run.mjs [filtre] [--tout] [--ecarts]
 *
 * Une requête que la traduction refuse (fonction hors de portée) est comptée, jamais acceptée comme juste. Les fichiers et
 * leurs données restent dans le dépôt d’Elastic : le banc les lit, il n’en copie rien ici.
 * admis.txt liste les écarts connus ; --admettre le réécrit.
 */
import '../francais.mjs';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as E from '../../src/engine/index.js';

const SRC = process.env.ELASTICSEARCH_SRC;
const URL_ = process.env.CLICKHOUSE_URL;
if (!SRC || !URL_) {
  console.log('Banc ES|QL ignoré : ELASTICSEARCH_SRC et CLICKHOUSE_URL sont nécessaires.');
  process.exit(process.argv.includes('--require') ? 1 : 0);
}
const HERE = dirname(fileURLToPath(import.meta.url));
const RES = join(SRC, 'x-pack/plugin/esql/qa/testFixtures/src/main/resources');
const only = process.argv.slice(2).find(a => !a.startsWith('--'));
const verbose = process.argv.includes('--ecarts');

async function ch(sql, body) {
  const url = `${URL_}/?database=esql_oracle&output_format_json_quote_64bit_integers=0&output_format_json_quote_denormals=0${body !== undefined ? `&query=${encodeURIComponent(sql)}` : ''}`;
  const r = await fetch(url, { method: 'POST', body: body !== undefined ? body : sql });
  const text = await r.text();
  if (!r.ok) throw new Error(text.split('\n')[0].slice(0, 400));
  return text;
}

/* ---------- Jeux de données ---------- */
const CH = t =>
  /^(counter_)?(long|integer|short|byte|unsigned_long)$/.test(t)
    ? 'Int64'
    : /^(counter_)?(double|float|half_float|scaled_float)$/.test(t)
      ? 'Float64'
      : /^(date|datetime|date_nanos)$/.test(t)
        ? "DateTime64(3, 'UTC')"
        : t === 'boolean'
          ? 'Bool'
          : 'String';
// Ligne d’un CSV d’Elasticsearch : virgules échappées par une barre, listes entre crochets, guillemets
function cells(line) {
  const out = [];
  let cur = '';
  let q = false;
  let depth = 0;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '\\' && i + 1 < line.length) cur += c + line[++i];
    else if (c === '"') {
      q = !q;
      cur += c;
    } else if (!q && c === '[') depth++, (cur += c);
    else if (!q && c === ']') depth--, (cur += c);
    else if (c === ',' && !q && depth <= 0) {
      out.push(cur);
      cur = '';
    } else cur += c;
  }
  out.push(cur);
  return out.map(x => x.trim());
}
const clean = s =>
  s
    .replace(/^"([\s\S]*)"$/, '$1')
    .replace(/""/g, '"')
    .replace(/\\([,|[\]])/g, '$1');
function value(s, t) {
  if (s === '' || s === undefined || s === 'null') return null;
  const x = clean(s);
  if (/Int|Float/.test(CH(t))) return Number(x);
  if (/^Date/.test(CH(t)))
    return /^\d+$/.test(x)
      ? Number(x) / 1000
      : x
          .replace('T', ' ')
          .replace(/(\.\d{3})\d*/, '$1')
          .replace('Z', '');
  if (t === 'boolean') return x === 'true';
  return x;
}
const list = s => cells(s.slice(1, -1));
const tables = new Map();
// Jeux d’histogrammes, de vecteurs ou de champs flattened : leurs types n’ont pas d’équivalent dans une table plate
const odd = new Set();
const config = { index_mapping: {}, tables: {} };
async function load() {
  await fetch(`${URL_}/`, { method: 'POST', body: 'CREATE DATABASE IF NOT EXISTS esql_oracle' });
  const have = new Set(
    (await ch("SELECT name FROM system.tables WHERE database = 'esql_oracle' AND total_rows > 0")).split('\n')
  );
  for (const f of readdirSync(join(RES, 'data')).filter(f => f.endsWith('.csv'))) {
    const name = f.slice(0, -4);
    const lines = readFileSync(join(RES, 'data', f), 'utf8')
      .split('\n')
      .filter(l => l.trim() && !l.startsWith('//'));
    const head = cells(lines[0]).map(h => {
      const [, n, t] = /^"?(.+?)"?\s*:\s*([\w]+)$/.exec(h) || [];
      return { n, t };
    });
    if (head.some(h => !h.n)) continue;
    if (head.some(h => /histogram|digest|vector|flattened|aggregate_metric|range|semantic/.test(h.t))) odd.add(name);
    const rows = lines.slice(1).map(l => cells(l));
    const multi = head.map((h, i) =>
      rows.some(
        r => r[i] && r[i][0] === '[' && r[i].endsWith(']') && !/geo|shape|vector|histogram|digest|flattened/.test(h.t)
      )
    );
    const columns = Object.fromEntries(
      head.map((h, i) => [
        h.n === '@timestamp' ? 'timestamp' : h.n,
        multi[i] ? `Array(${CH(h.t)})` : `Nullable(${CH(h.t)})`
      ])
    );
    const table = name.replace(/[^\w]/g, '_');
    tables.set(name, table);
    const mapping = join(RES, 'index/mappings', `${{ k8s: 'k8s-mappings' }[name] || `mapping-${name}`}.json`);
    let dimensions = [];
    if (existsSync(mapping)) {
      const walk = (p, pre) =>
        Object.entries(p || {}).flatMap(([k, v]) =>
          v.properties ? walk(v.properties, `${pre}${k}.`) : v.time_series_dimension ? [`${pre}${k}`] : []
        );
      const m = JSON.parse(readFileSync(mapping, 'utf8'));
      dimensions = walk(m.properties || (m.mappings || {}).properties, '');
    }
    config.index_mapping[name] = `esql_oracle.${table}`;
    config.tables[`esql_oracle.${table}`] = Object.assign(
      { columns, text_fields: head.filter(h => h.t === 'text').map(h => h.n) },
      dimensions.length ? { dimensions } : {}
    );
    if (have.has(table)) continue;
    await ch(
      `CREATE OR REPLACE TABLE ${table} (${Object.entries(columns)
        .map(([c, t]) => `\`${c}\` ${t}`)
        .join(', ')}) ENGINE = Memory`
    );
    const json = rows
      .map(r =>
        JSON.stringify(
          Object.fromEntries(
            head.map((h, i) => {
              const c = h.n === '@timestamp' ? 'timestamp' : h.n;
              if (multi[i])
                return [
                  c,
                  !r[i]
                    ? []
                    : r[i][0] === '['
                      ? list(r[i])
                          .map(x => value(x, h.t))
                          .filter(x => x !== null)
                      : [value(r[i], h.t)]
                ];
              return [c, value(r[i], h.t)];
            })
          )
        )
      )
      .join('\n');
    await ch(`INSERT INTO ${table} SETTINGS date_time_input_format='best_effort' FORMAT JSONEachRow`, json);
  }
}

/* ---------- Tests ---------- */
function specs(file) {
  const out = [];
  let state = 'name';
  let cur = null;
  for (const line of readFileSync(join(RES, file), 'utf8').split('\n')) {
    if (state !== 'query' && line.startsWith('//')) continue;
    if (state === 'name') {
      if (!line.trim()) continue;
      cur = { name: line.trim().replace(/#.*/, ''), query: '', out: [], loose: false, warn: false };
      state = 'query';
      continue;
    }
    if (state === 'query') {
      if (/^required_capability:/.test(line)) continue;
      if (/^\s*\/\/ /.test(line) && !cur.query) continue;
      cur.query += `${line}\n`;
      if (/;\s*$/.test(line) && !/^\s*SET /i.test(cur.query.trim().split('\n').pop())) state = 'result';
      continue;
    }
    if (line.trim() === ';') {
      out.push(cur);
      state = 'name';
      continue;
    }
    if (/^warning/i.test(line)) cur.warn = true;
    else if (/^ignoreOrder:true/i.test(line)) cur.loose = true;
    else if (/^ignoreValue/i.test(line)) cur.skip = true;
    else if (line.trim()) cur.out.push(line);
  }
  return out;
}
const split = l => l.split(/(?<!\\)\|/).map(x => x.trim().replace(/\\\|/g, '|'));
function expected(t, c) {
  if (c === 'null' || c === '') return null;
  if (c[0] === '[' && c.endsWith(']') && !/geo|shape|vector/.test(t))
    return c
      .slice(1, -1)
      .split(/(?<!\\),\s*/)
      .map(x => expected(t, x.trim()));
  const x = c.replace(/^"([\s\S]*)"$/, '$1').replace(/\\([,|])/g, '$1');
  if (/long|integer|double|float|short|byte/.test(t)) return Number(x);
  if (/^date/.test(t)) return Date.parse(/T\d\d:\d\d/.test(x) ? x.replace(/(\.\d{3})\d*/, '$1') : x);
  if (t === 'boolean') return x === 'true';
  return x;
}
function got(t, v) {
  if (v === null || v === undefined) return null;
  if (Array.isArray(v)) return v.length === 0 ? null : v.length === 1 ? got(t, v[0]) : v.map(x => got(t, x));
  if (/long|integer|double|float/.test(t)) return Number(v);
  if (/^date/.test(t))
    return typeof v === 'number' ? v : Date.parse(`${String(v).replace(' ', 'T')}${/Z$/.test(v) ? '' : 'Z'}`);
  if (t === 'boolean') return v === true || v === 1 || v === 'true';
  return String(v);
}
const same = (a, b, t) => {
  if (Array.isArray(a) || Array.isArray(b)) {
    const x = [].concat(a).map(String).sort();
    const y = [].concat(b).map(String).sort();
    return (
      x.length === y.length &&
      x.every((v, i) => v === y[i] || Math.abs(Number(v) - Number(y[i])) <= 1e-6 * Math.abs(Number(v)))
    );
  }
  if (a === null || b === null) return a === b;
  if (typeof a === 'number')
    return (
      a === b ||
      Math.abs(a - b) <= Math.max(1e-9, (/double|float/.test(t) ? 1e-6 : 0) * Math.max(Math.abs(a), Math.abs(b)))
    );
  return a === b;
};
const key = r =>
  JSON.stringify(r.map(v => (typeof v === 'number' ? +v.toPrecision(7) : Array.isArray(v) ? v.map(String).sort() : v)));

await load();
const cfg = E.mergeConfig(E.DEFAULT_CONFIG, { clickhouse: config });
const admis = new Map(
  (existsSync(join(HERE, 'admis.txt')) ? readFileSync(join(HERE, 'admis.txt'), 'utf8') : '')
    .split('\n')
    .filter(l => l.trim() && !l.startsWith('#'))
    .map(l => l.split('\t'))
);
const seen = new Map();
const nature = bad =>
  /^ClickHouse/.test(bad)
    ? `refusé par ClickHouse${(/Code: (\d+)/.exec(bad) || ['', ''])[1] ? ` (code ${/Code: (\d+)/.exec(bad)[1]})` : ''}`
    : /lignes au lieu/.test(bad)
      ? 'nombre de lignes'
      : /^colonnes/.test(bad)
        ? 'noms de colonnes'
        : 'valeurs';
const HEAD = `# Écarts connus entre la traduction ES|QL et les résultats que les tests d’Elasticsearch attendent, un par ligne :
# fichier/test, tabulation, nature de l’écart. Écrit par « node tests/esql/run.mjs --admettre ».
#
# Ils ne sont pas triés un à un. Les familles principales : champs à plusieurs valeurs (moyenne pondérée, recherche plein
# texte, IN), débordement d’un entier de 64 bits (Elasticsearch rend null), entiers non signés et demi-flottants, objets
# JSON et champs flattened, CATEGORIZE et USER_AGENT (approchés), LOOKUP JOIN dont les deux tables partagent des colonnes.
# Le banc échoue sur tout écart qui n’est pas ici, et sur tout écart d’ici qui a disparu.`;
const sum = { ok: 0, ecart: 0, refus: 0, hors: 0, admis: 0 };
const why = new Map();
for (const f of readdirSync(RES).filter(f => f.endsWith('.csv-spec'))) {
  if (only && !f.includes(only) && !only.startsWith(f.replace('.csv-spec', ''))) continue;
  for (const t of specs(f)) {
    const id = `${f.replace('.csv-spec', '')}/${t.name}`;
    if (only && only.includes('/') && only !== id) continue;
    if (t.skip || !t.out.length) {
      sum.hors++;
      continue;
    }
    const head = split(t.out[0]).map(h => {
      const i = h.lastIndexOf(':');
      return { n: h.slice(0, i).trim(), t: h.slice(i + 1).trim() };
    });
    let q;
    try {
      const src = E.esqlSource(t.query.replace(/;\s*$/, ''));
      const names = src.split(',').filter(Boolean);
      // Un seul jeu à la fois, présent dans data/, et d’un type que ClickHouse a aussi
      const cited = [...t.query.matchAll(/\b(?:from|ts|join)\s+([\w*.,"-]+)/gi)].flatMap(m =>
        m[1].replace(/"/g, '').split(',')
      );
      if (
        /\bpromql\b/i.test(t.query) ||
        names.length > 1 ||
        cited.some(n => n && !tables.has(n)) ||
        cited.some(n => odd.has(n)) ||
        /\b_(index|id|version|score|source|ignored|index_mode|tier|size)\b/.test(t.query)
      ) {
        sum.hors++;
        continue;
      }
      q = E.translateESQL(t.query.trim().replace(/;\s*$/, ''), cfg, {});
    } catch (e) {
      console.log(`✗ ${id} : exception ${e.stack.split('\n').slice(0, 3).join(' ')}`);
      sum.ecart++;
      continue;
    }
    if (!q.sql) {
      sum.refus++;
      const k = String(q.error || q.unsupported).replace(/« [^»]* »/g, '« … »');
      why.set(k, (why.get(k) || 0) + 1);
      continue;
    }
    let bad = null;
    try {
      // Centiles : même calcul, estimateur exact, pour ne comparer que la traduction
      const text = await ch(
        `${q.statements[0].sql.replace(/quantileTDigest\(/g, 'quantileExactInclusive(').replace(/quantileTDigest(?=\w*\()/g, 'quantileExactInclusive')}\nFORMAT JSONCompact`
      );
      const j = JSON.parse(text);
      const cols = j.meta.map(m => m.name);
      const at = head.map(h => {
        const n = h.n.replace(/^`|`$/g, '');
        return cols.includes(n) || n !== '@timestamp' ? cols.indexOf(n) : cols.indexOf('timestamp');
      });
      const exp = t.out.slice(1).map(l => split(l).map((c, i) => expected((head[i] || {}).t || '', c)));
      if (at.some(i => i < 0)) bad = `colonnes ${cols.join(', ')} au lieu de ${head.map(h => h.n).join(', ')}`;
      else {
        const rows = j.data.map(r => at.map((i, k) => got(head[k].t, r[i])));
        const eq = (a, b) => a.length === b.length && a.every((v, i) => same(v, b[i], head[i].t));
        if (rows.length !== exp.length) bad = `${rows.length} lignes au lieu de ${exp.length}`;
        else if (t.loose || !q.order) {
          const x = exp.slice().sort((a, b) => (key(a) < key(b) ? -1 : 1));
          const y = rows.slice().sort((a, b) => (key(a) < key(b) ? -1 : 1));
          const i = x.findIndex((r, k) => !eq(r, y[k]));
          if (i >= 0) bad = `attendu ${JSON.stringify(x[i])}, rendu ${JSON.stringify(y[i])}`;
        } else {
          const i = exp.findIndex((r, k) => !eq(r, rows[k]));
          if (i >= 0) bad = `ligne ${i + 1} : attendu ${JSON.stringify(exp[i])}, rendu ${JSON.stringify(rows[i])}`;
        }
      }
    } catch (e) {
      bad = `ClickHouse : ${e.message}`;
    }
    if (bad) seen.set(id, nature(bad));
    if (!bad) sum.ok++;
    else if (admis.has(id)) sum.admis++;
    else {
      sum.ecart++;
      if (verbose || only)
        console.log(
          `✗ ${id} : ${bad.slice(0, 500)}${only && only.includes('/') ? `\n${t.query}\n${q.statements[0].sql}` : ''}`
        );
      else console.log(`✗ ${id}`);
    }
  }
}
if (process.argv.includes('--refus'))
  for (const [k, n] of [...why].sort((a, b) => b[1] - a[1]).slice(0, 60)) console.log(`${String(n).padStart(5)} ${k}`);
console.log(
  `Bilan ES|QL : ${sum.ok} identiques, ${sum.ecart} écarts, ${sum.admis} écarts connus, ${sum.refus} hors de portée de la traduction, ${sum.hors} sans jeu ou sans attendu.`
);
// Un écart admis qui a disparu se retire de la liste : elle dit ce qui reste, pas ce qui fut
const gone = only ? [] : [...admis.keys()].filter(id => !seen.has(id));
if (process.argv.includes('--admettre')) {
  const lines = [...seen].sort(([a], [b]) => (a < b ? -1 : 1)).map(([id, why]) => `${id}\t${why}`);
  writeFileSync(join(HERE, 'admis.txt'), `${HEAD}\n${lines.join('\n')}\n`);
  console.log(`admis.txt : ${lines.length} écarts`);
  process.exit(0);
}
if (gone.length)
  console.log(
    `À retirer de admis.txt (plus d’écart) : ${gone.slice(0, 20).join(', ')}${gone.length > 20 ? ` et ${gone.length - 20} autres` : ''}`
  );
process.exit(sum.ecart || gone.length ? 1 : 0);
