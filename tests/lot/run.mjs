#!/usr/bin/env node
/*
 * Tests des règles qui encadrent les fichiers apportés à la page (src/engine/batch.js) : bornes, tri d’un dossier,
 * fichiers binaires, noms sûrs dans une archive, rapport d’un lot.
 *   node tests/lot/run.mjs
 */
import {
  BATCH_EXTENSIONS,
  BATCH_LIMITS,
  BATCH_SECTIONS,
  batchBinary,
  batchConfig,
  batchReport,
  batchSafeName,
  batchSkip,
  batchUnique,
  DEFAULT_CONFIG,
  schemaFromElastic,
  translateDSL
} from '../../src/engine/index.js';

let failures = 0;
const check = (ok, label, detail) => {
  process.stdout.write(`${ok ? '✓' : '✗'} ${label}${ok || !detail ? '' : ` — ${String(detail).slice(0, 300)}`}\n`);
  if (!ok) failures++;
};

// Bornes et tri
check(batchSkip('requete.json', 1000, false) === '', 'un fichier choisi, de taille raisonnable : lu');
check(batchSkip('notes.md', 1000, false) === '', 'un fichier choisi un à un : lu quelle que soit son extension');
check(/extension/.test(batchSkip('projet/notes.md', 1000, true)), 'dans un dossier : extension inconnue écartée');
check(/caché ou de dépendances/.test(batchSkip('projet/.git/config', 100, true)), 'dans un dossier : .git écarté');
check(/caché ou de dépendances/.test(batchSkip('projet/node_modules/a/b.json', 100, true)), 'node_modules écarté');
check(/caché/.test(batchSkip('projet/.env.json', 100, true)), 'fichier caché écarté');
check(
  /trop volumineux/.test(batchSkip('export.ndjson', BATCH_LIMITS.fileBytes + 1, false)),
  `plus de ${BATCH_LIMITS.fileBytes} octets : écarté, avec la borne dans le message`,
  batchSkip('export.ndjson', BATCH_LIMITS.fileBytes + 1, false)
);
check(batchSkip('vide.json', 0, false) === 'vide', 'fichier vide écarté');
check(
  BATCH_EXTENSIONS.includes('ndjson') && BATCH_EXTENSIONS.includes('conf') && BATCH_EXTENSIONS.includes('log'),
  'extensions lues dans un dossier : exports, pipelines, journaux'
);
check(
  BATCH_LIMITS.files >= 100 && BATCH_LIMITS.totalBytes >= BATCH_LIMITS.fileBytes && BATCH_LIMITS.pasteBytes > 0,
  'bornes cohérentes'
);
// Binaire
const enc = new TextEncoder();
check(!batchBinary(enc.encode('{ "query": { "match_all": {} } }\n')), 'du JSON est du texte');
check(!batchBinary(enc.encode('2026-05-01 INFO démarré é à ü\tcolonne\r\n')), 'un journal accentué est du texte');
check(batchBinary(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00, 0x14])), 'une archive ZIP est binaire');
check(
  batchBinary(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13])),
  'une image PNG est binaire'
);
check(
  batchBinary(new Uint8Array(Array.from({ length: 100 }, (_, i) => (i % 3 ? 1 : 65)))),
  'trop d’octets de contrôle : binaire'
);
// Noms sûrs dans une archive
for (const [input, want] of [
  ['../../etc/passwd', 'etc/passwd'],
  ['/abs/chemin/requête été.json', 'abs/chemin/requete_ete.json'],
  ['C:\\Users\\moi\\pipeline.conf', 'C_/Users/moi/pipeline.conf'],
  ['dossier/./a.log', 'dossier/a.log'],
  ['<script>.json', '_script_.json'],
  ['', 'fichier'],
  ['....', 'fichier']
])
  check(batchSafeName(input) === want, `nom sûr : « ${input} » → « ${want} »`, batchSafeName(input));
check(batchSafeName('a/'.repeat(100) + 'b.json').length <= 120, 'nom sûr : 120 caractères au plus');
check(
  batchUnique([{ name: 'sql/a.sql' }, { name: 'sql/a.sql' }, { name: 'sql/a.sql' }, { name: 'NOTES.md' }])
    .map(f => f.name)
    .join(',') === 'sql/a.sql,sql/a-2.sql,sql/a-3.sql,NOTES.md',
  'noms uniques dans une archive'
);
// Rapport
{
  const { counts, markdown } = batchReport(
    [
      { name: 'requetes/a.json', kind: 'dsl', verdict: 'ready' },
      { name: 'b|`<img src=x>`.conf', kind: 'ls', verdict: 'review' },
      { name: 'export.ndjson', kind: 'kibana', verdict: 'todo' },
      { name: 'image.png', reason: 'binaire' }
    ],
    { version: '1.11.0' }
  );
  check(
    counts.ready === 1 && counts.review === 1 && counts.todo === 1 && counts.skipped === 1,
    'rapport : un compte par verdict, les fichiers écartés à part',
    JSON.stringify(counts)
  );
  check(
    markdown.includes('Passerelle 1.11.0') &&
      markdown.includes('Ingestion › Logstash') &&
      /\| binaire \|/.test(markdown),
    'rapport : version, section et raison d’un fichier écarté',
    markdown
  );
  check(
    markdown.includes('b\\|\\`&lt;img src=x&gt;\\`.conf') && !markdown.includes('<img'),
    'rapport : un nom de fichier ne casse pas le tableau ni n’injecte de balise',
    markdown
  );
  check(/aucun de ces fichiers n’a quitté le poste/.test(markdown), 'rapport : rien n’a quitté le poste');
}
// Mappings d’un lot : ils décrivent les tables des autres fichiers, sans rien retirer à la configuration
{
  const mapping = 'PUT /logs-app\n{"mappings":{"properties":{"@timestamp":{"type":"date"},"user":{"type":"keyword"}}}}';
  const { profiles } = schemaFromElastic(mapping, DEFAULT_CONFIG, {});
  const made = batchConfig(DEFAULT_CONFIG, profiles);
  const ask = cfg =>
    translateDSL('{"query":{"exists":{"field":"user"}}}', cfg, { index: 'logs-app' }).notes.some(n =>
      /Schéma des colonnes non fourni/.test(n.title)
    );
  check(
    made && made.tables.length === 1 && ask(DEFAULT_CONFIG) && !ask(made.cfg),
    'mapping du lot : ses requêtes connaissent le type des colonnes',
    JSON.stringify(made && made.tables)
  );
  check(
    Object.keys(DEFAULT_CONFIG.clickhouse.index_mapping).every(k => k in made.cfg.clickhouse.index_mapping),
    'mapping du lot : la correspondance d’index de la configuration reste'
  );
  check(batchConfig(made.cfg, profiles) === null, 'mapping du lot : une table déjà décrite garde sa description');
}
check(
  Object.values(BATCH_SECTIONS).every(s => /^[a-z]+$/.test(s.dir)),
  'dossiers des sections : noms simples'
);

process.stdout.write(failures ? `\n${failures} échec(s)\n` : '\nFichiers apportés à la page : tout passe.\n');
process.exit(failures ? 1 : 0);
