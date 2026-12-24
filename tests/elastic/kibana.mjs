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
import { objects, packages } from './corpus.mjs';
import { importer, rapprocher, recent, visiter } from './navigateur.mjs';
import { runPackage } from './run.mjs';

const opt = n => (process.argv.find(a => a.startsWith(`--${n}=`)) || '').slice(n.length + 3);
const KB = process.env.KIBANA_URL;
const OUT = opt('sortie') || 'kibana-sortie';
const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM || import.meta.url)('playwright');
const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);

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
  const r = await importer(KB, list);
  console.log(
    `${pkg} : ${r.count} objets importés${r.bad.length ? `, refusés : ${r.bad.slice(0, 5).join(' ; ')}` : ''}${r.ok ? '' : ` HTTP ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`}`
  );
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
        const seen = await visiter(page, KB, b, p.win, shot ? `${file}.kibana.jpg` : null);
        const { asked, same, missing, extra, tiles, esql, esqlSame } = rapprocher(b, seen, p.win);
        total.tiles += tiles;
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
          `${pkg} › ${b.title} : ${seen.length} recherches de Kibana ; ${same.length}/${asked} requêtes reconstruites à l’identique${esql.length ? `, ES|QL ${esqlSame.length}/${esql.length}` : ''}`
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
