#!/usr/bin/env node
/*
 * Banc ES|QL : les tests d’Elasticsearch lui-même (x-pack/plugin/esql/qa/testFixtures, fichiers .csv-spec), avec leurs jeux
 * de données et leurs résultats attendus, rejoués par la traduction sur ClickHouse.
 *
 *   ELASTICSEARCH_SRC=…/elasticsearch CLICKHOUSE_URL=http://127.0.0.1:8123 node tests/esql/run.mjs [filtre] [--ecarts] [--rapport=fichier.json]
 *
 * Une requête que la traduction refuse (fonction hors de portée) est comptée, jamais acceptée comme juste. Les fichiers et
 * leurs données restent dans le dépôt d’Elastic : le banc les lit, il n’en copie rien ici.
 * admis.txt liste les écarts connus, chacun avec sa raison ; --admettre le remet à jour sans toucher aux raisons.
 */
import '../francais.mjs';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as E from '../../src/engine/index.js';
import { expected, got, load, row, same, show, specs, typeName } from './jeux.mjs';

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
// Chaque écart et chaque refus avec sa requête et son SQL, connus compris : pour les trier par cause
const report = (process.argv.find(a => a.startsWith('--rapport=')) || '').slice(10);
const details = [];

// Les entiers de 64 bits sortent en texte : JavaScript les arrondirait
async function ch(sql, body, db = 'esql_oracle') {
  const url = `${URL_}/?database=${db}&output_format_json_quote_64bit_integers=1&output_format_json_quote_denormals=0&date_time_output_format=iso${body !== undefined ? `&query=${encodeURIComponent(sql)}` : ''}`;
  const r = await fetch(url, { method: 'POST', body: body !== undefined ? body : sql });
  const text = await r.text();
  if (!r.ok) throw new Error(text.split('\n')[0].slice(0, 400));
  return text;
}

const { tables, odd, config } = await load(RES, ch);
const cfg = E.mergeConfig(E.DEFAULT_CONFIG, { clickhouse: config });
// Écarts connus : fichier/test, verdict annoncé, et pourquoi ClickHouse ne rend pas la même chose
const UNEXPLAINED = 'à expliquer';
const admis = new Map(
  (existsSync(join(HERE, 'admis.txt')) ? readFileSync(join(HERE, 'admis.txt'), 'utf8') : '')
    .split('\n')
    .filter(l => l.trim() && !l.startsWith('#'))
    .map(l => l.split('\t'))
    .map(([id, verdict, reason]) => [id, { verdict, reason }])
);
const seen = new Map();
const VERDICT = { ready: 'prête', review: 'à vérifier', rework: 'à reprendre' };
const HEAD = `# Écarts connus entre la traduction ES|QL et les résultats que les tests d’Elasticsearch attendent, un par ligne :
# fichier/test, tabulation, verdict que Passerelle annonce, tabulation, raison de l’écart.
# « node tests/esql/run.mjs --admettre » ajoute les nouveaux et retire les disparus ; la raison s’écrit à la main.
#
# Le banc échoue sur tout écart qui n’est pas ici ou qui n’a pas de raison, sur tout écart d’ici qui a disparu, et sur
# tout écart dont le verdict a changé.`;
const sum = { ok: 0, ecart: 0, refus: 0, hors: 0, admis: 0 };
const why = new Map();
for (const f of readdirSync(RES).filter(f => f.endsWith('.csv-spec'))) {
  if (only && !f.includes(only) && !only.startsWith(f.replace('.csv-spec', ''))) continue;
  for (const t of specs(RES, f)) {
    const id = `${f.replace('.csv-spec', '')}/${t.name}`;
    if (only && only.includes('/') && only !== id) continue;
    if (t.skip || !t.out.length) {
      sum.hors++;
      continue;
    }
    const head = row(t.out[0]).map(h => {
      const i = h.lastIndexOf(':');
      return { n: h.slice(0, i).trim(), t: typeName(h.slice(i + 1)) };
    });
    let q;
    try {
      // Un seul jeu à la fois, présent dans data/, et d’un type que ClickHouse a aussi
      const lists = [...t.query.matchAll(/\b(?:from|ts|join)\s+((?:["\w*.:-]+\s*,\s*)*["\w*.:-]+)/gi)].map(m =>
        m[1]
          .replace(/"/g, '')
          .split(/\s*,\s*/)
          .filter(Boolean)
      );
      const cited = lists.flat();
      if (
        /\bpromql\b/i.test(t.query) ||
        lists.some(l => l.length > 1) ||
        cited.some(n => n && !tables.has(n)) ||
        cited.some(n => odd.has(n)) ||
        /\b_(index|id|version|score|source|ignored|index_mode|tier|size)\b/.test(t.query)
      ) {
        sum.hors++;
        continue;
      }
      const time = t.time && {
        time: t.time,
        filter: { range: { '@timestamp': { gte: t.time.from, lte: t.time.to } } }
      };
      q = E.translateESQL(t.query.trim(), cfg, time || {});
    } catch (e) {
      console.log(`✗ ${id} : exception ${e.stack.split('\n').slice(0, 3).join(' ')}`);
      sum.ecart++;
      continue;
    }
    if (!q.sql) {
      sum.refus++;
      const k = String(q.error || q.unsupported).replace(/« [^»]* »/g, '« … »');
      why.set(k, (why.get(k) || 0) + 1);
      if (report) details.push({ id, refus: String(q.error || q.unsupported), query: t.query });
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
      const exp = t.out.slice(1).map(l => row(l).map((c, i) => expected((head[i] || {}).t || '', c)));
      if (at.some(i => i < 0)) bad = `colonnes ${cols.join(', ')} au lieu de ${head.map(h => h.n).join(', ')}`;
      else {
        const rows = j.data.map(r => at.map((i, k) => got(head[k].t, r[i])));
        const eq = (a, b) => a.length === b.length && a.every((v, i) => same(v, b[i]));
        if (rows.length !== exp.length) bad = `${rows.length} lignes au lieu de ${exp.length}`;
        else {
          const free = t.loose || !q.order;
          const key = r => show(r.map(v => (Array.isArray(v) ? v.map(x => show(x)).sort() : v)));
          const by = l => (free ? l.slice().sort((a, b) => (key(a) < key(b) ? -1 : 1)) : l);
          const [x, y] = [by(exp), by(rows)];
          const i = x.findIndex((r, k) => !eq(r, y[k]));
          if (i >= 0) bad = `${free ? '' : `ligne ${i + 1} : `}attendu ${show(x[i])}, rendu ${show(y[i])}`;
        }
      }
    } catch (e) {
      bad = `ClickHouse : ${e.message}`;
    }
    if (bad) seen.set(id, VERDICT[E.verdictOf(q)] || E.verdictOf(q));
    if (bad && report)
      details.push({ id, bad, verdict: E.verdictOf(q), query: t.query, sql: q.statements[0].sql, out: t.out });
    if (!bad) sum.ok++;
    else if (
      admis.has(id) &&
      admis.get(id).verdict === seen.get(id) &&
      (admis.get(id).reason || UNEXPLAINED) !== UNEXPLAINED
    )
      sum.admis++;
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
if (report) writeFileSync(report, JSON.stringify(details, null, 1));
if (process.argv.includes('--refus'))
  for (const [k, n] of [...why].sort((a, b) => b[1] - a[1]).slice(0, 60)) console.log(`${String(n).padStart(5)} ${k}`);
console.log(
  `Bilan ES|QL : ${sum.ok} identiques, ${sum.ecart} écarts, ${sum.admis} écarts connus, ${sum.refus} hors de portée de la traduction, ${sum.hors} sans jeu ou sans attendu.`
);
// Un écart admis qui a disparu se retire de la liste : elle dit ce qui reste, pas ce qui fut
const gone = only ? [] : [...admis.keys()].filter(id => !seen.has(id));
if (process.argv.includes('--admettre')) {
  const lines = [...seen]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([id, verdict]) => `${id}\t${verdict}\t${(admis.get(id) || {}).reason || UNEXPLAINED}`);
  writeFileSync(join(HERE, 'admis.txt'), `${HEAD}\n${lines.join('\n')}\n`);
  console.log(`admis.txt : ${lines.length} écarts`);
  process.exit(0);
}
if (gone.length)
  console.log(
    `À retirer de admis.txt (plus d’écart) : ${gone.slice(0, 20).join(', ')}${gone.length > 20 ? ` et ${gone.length - 20} autres` : ''}`
  );
process.exit(sum.ecart || gone.length ? 1 : 0);
