#!/usr/bin/env node
/*
 * La clé de tri conseillée, confrontée à ce que ClickHouse lit vraiment (src/engine/tri.js estime, sans rien lire).
 *
 *   node tests/clickhouse/tri.mjs        CLICKHOUSE_LOCAL : commande ClickHouse locale (défaut clickhouse-local)
 *
 * Trois millions de lignes fabriquées, rangées de six façons. Pour chaque usage (surtout les derniers documents, surtout un
 * service, un hôte…), les mêmes requêtes traduites sont jouées sur les six tables : la clé conseillée doit lire à peu près
 * aussi peu que la meilleure des six. Les données sont régulières ; elles disent si le calcul classe bien les clés, pas ce
 * que coûtera une vraie table.
 */
import '../francais.mjs';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as E from '../../src/engine/index.js';

const [BIN, ...PRE] = (process.env.CLICKHOUSE_LOCAL || 'clickhouse-local').split(' ');
const DIR = mkdtempSync(join(process.env.PASSERELLE_CH_WORK || tmpdir(), 'passerelle-tri-'));
let failures = 0;
const check = (ok, label, detail) => {
  process.stdout.write(`${ok ? '✓' : '✗'} ${label}${ok || !detail ? '' : ` — ${detail}`}\n`);
  if (!ok) failures++;
};
const run = sql =>
  execFileSync(BIN, [...PRE, '--path', DIR, '--multiquery', '--output-format', 'JSON'], {
    encoding: 'utf8',
    input: sql,
    timeout: 300000,
    maxBuffer: 1 << 28
  });

const KEYS = [[], ['service'], ['host'], ['level'], ['service', 'host'], ['level', 'service']];
const COLUMNS = {
  timestamp: 'DateTime64(3)',
  service: 'LowCardinality(String)',
  host: 'LowCardinality(String)',
  level: 'LowCardinality(String)',
  message: 'String',
  duree: 'Nullable(Int64)'
};
const ROWS = 3000000;
const END = Date.UTC(2026, 11, 20);
const DDL = KEYS.map(
  (k, i) =>
    `CREATE TABLE t${i} (${Object.entries(COLUMNS)
      .map(([n, t]) => `${n} ${t}`)
      .join(', ')}) ENGINE = MergeTree ORDER BY (${[...k, 'timestamp'].join(', ')});
INSERT INTO t${i} SELECT fromUnixTimestamp64Milli(toInt64(${END - 30 * 864e5} + number * ${(30 * 864e5) / ROWS})),
  'svc-' || toString(cityHash64(number, 1) % 25), 'host-' || toString(cityHash64(number, 2) % 60),
  ['INFO', 'INFO', 'INFO', 'WARN', 'ERROR'][1 + cityHash64(number, 3) % 5],
  ['connexion fermee', 'delai depasse', 'tout va bien'][1 + cityHash64(number, 4) % 3], cityHash64(number, 5) % 1000
FROM numbers(${ROWS}) SETTINGS max_insert_block_size = 3000000, min_insert_block_size_rows = 3000000;
OPTIMIZE TABLE t${i} FINAL;`
);

const cfg = E.mergeConfig(E.DEFAULT_CONFIG, {
  clickhouse: {
    index_mapping: Object.fromEntries(KEYS.map((_, i) => [`t${i}`, `default.t${i}`])),
    tables: Object.fromEntries(KEYS.map((_, i) => [`default.t${i}`, { columns: COLUMNS, text_fields: ['message'] }]))
  }
});
const WEEK = { range: { '@timestamp': { gte: '2026-12-10T00:00:00Z', lt: '2026-12-17T00:00:00Z' } } };
const on = (filters, more) => ({ query: { bool: { filter: [WEEK, ...filters] } }, ...more });
const LAST = { size: 100, sort: [{ '@timestamp': 'desc' }] };
const HOURS = { size: 0, aggs: { h: { date_histogram: { field: '@timestamp', fixed_interval: '1h' } } } };
const top = f => ({ size: 0, aggs: { t: { terms: { field: f }, aggs: { d: { avg: { field: 'duree' } } } } } });
const S = { term: { service: 'svc-3' } };
const H = { term: { host: 'host-7' } };
const L = { term: { level: 'ERROR' } };
const QUERIES = {
  derniers: on([], LAST),
  derniers_texte: on([{ match: { message: 'delai' } }], LAST),
  derniers_service: on([S], LAST),
  derniers_erreurs: on([L], LAST),
  heures: on([], HOURS),
  heures_service: on([S], HOURS),
  heures_hote: on([H], HOURS),
  heures_service_hote: on([S, H], HOURS),
  heures_erreurs: on([L], HOURS),
  hotes_du_service: on([S], top('host')),
  services: on([], top('service'))
};
const USES = {
  'surtout les derniers documents': ['derniers', 'derniers_texte', 'derniers_erreurs', 'heures'],
  'surtout un service': ['heures_service', 'hotes_du_service', 'derniers_service', 'services', 'heures_service'],
  'un hôte à la fois': ['heures_hote', 'heures_hote', 'heures_service_hote'],
  'des erreurs, puis un service': ['heures_erreurs', 'heures_erreurs', 'derniers_erreurs', 'heures_service', 'services']
};

try {
  run(DDL.join('\n'));
  const names = Object.keys(QUERIES);
  const sql = names.flatMap(n =>
    KEYS.map((_, i) => {
      const t = E.translateDSL(JSON.stringify(QUERIES[n]), cfg, { index: `t${i}` });
      if (t.error || t.statements.length !== 1)
        throw new Error(`${n} : ${t.error || 'une seule instruction attendue'}`);
      return `${t.statements[0].sql};`;
    })
  );
  const read = [...run(sql.join('\n')).matchAll(/"rows_read": (\d+)/g)].map(m => Number(m[1]));
  if (read.length !== sql.length) throw new Error(`${read.length} mesures pour ${sql.length} requêtes`);
  const real = Object.fromEntries(names.map((n, i) => [n, read.slice(i * KEYS.length, (i + 1) * KEYS.length)]));

  const facts = { 'default.t0': { total: ROWS, rows: (ROWS * 7) / 30, distinct: { service: 25, host: 60, level: 3 } } };
  for (const [use, list] of Object.entries(USES)) {
    const usages = list.map(n => E.sortUsage({ dsl: QUERIES[n] }, cfg, 'default.t0'));
    const [advice] = E.sortKeyAdvice(usages, cfg, facts);
    const cost = KEYS.map((_, i) => list.reduce((a, n) => a + real[n][i], 0));
    const least = Math.min(...cost);
    const at = KEYS.findIndex(k => k.join() === advice.keys[0].columns.join());
    const said = E.sortKeySQL(advice.keys[0].columns, 'timestamp');
    check(
      at >= 0 && cost[at] <= least * 1.25,
      `${use} : ${said} lit ${E.eqCount(cost[at] || 0)} lignes, la meilleure des six ${E.eqCount(least)}`,
      KEYS.map((k, i) => `${k.join('+') || 'date'} ${cost[i]}`).join(', ')
    );
  }
  // La moyenne de grands entiers : juste, là où avg() de ClickHouse déborde sans le dire
  const big = E.translateDSL(
    JSON.stringify({ size: 0, aggs: { m: { avg: { field: 'duree' } }, s: { stats: { field: 'duree' } } } }),
    cfg,
    { index: 't0' }
  ).sql.replace(/default\.t0/g, '(SELECT toNullable(toInt64(4000000000000)) AS duree FROM numbers(3000000))');
  const [row] = JSON.parse(run(big)).data;
  check(
    Number(row.m) === 4e12 && Number(row.s_avg) === 4e12,
    'moyenne de trois millions de valeurs de 4 To : 4 To, sans débordement',
    JSON.stringify(row)
  );
} finally {
  rmSync(DIR, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} échec(s)` : '\nClé de tri : tout passe.');
process.exitCode = failures ? 1 : 0;
