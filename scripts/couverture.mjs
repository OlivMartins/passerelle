#!/usr/bin/env node
/*
 * Ce que Passerelle traduit, et ce que ses bancs vérifient : les chiffres de docs/COUVERTURE.md et de sa version
 * anglaise, et la phrase de chaque README
 * qui les résume. Ils ne s'écrivent pas à la main.
 *
 *   traduit   les tables du moteur : types de requêtes (QUERY_SPECS) et agrégations (AGG_SPECS) de src/engine/dsl-strict.js,
 *             filtres Logstash (méthodes f_* de la classe VrlGen), processeurs d'ingestion (INGEST_OPTIONS)
 *   vérifié   rejoué par un banc qui compare avec le moteur d'origine, sans écart :
 *               requêtes et agrégations : les cas de tests/differential/cases.mjs (Elasticsearch contre ClickHouse) ;
 *               filtres Logstash : les cas de tests/pipelines/cases.mjs (Logstash contre Vector).
 *             Un cas qui diverge dans tous les schémas (known écrit en texte) ou dont la construction est hors de portée
 *             (unsupported) ne prouve pas l'équivalence : il ne compte pas. Un écart limité à un schéma ou à un fuseau
 *             (known écrit en objet) laisse le cas égal dans les autres : il compte. Le banc Watcher, qui compare la
 *             décision d'une condition et non un résultat, n'est pas compté. Les processeurs d'ingestion n'ont pas de banc de ce genre en local (Vector
 *             compile leur VRL ; la CI rejoue ceux de quelques intégrations Elastic, tests/ingest/integrations.txt) : ils ne sont pas comptés.
 *
 *   node scripts/couverture.mjs             le bilan, avec les noms que les bancs ne rejouent pas
 *   node scripts/couverture.mjs --ecrire    réécrit le bloc de docs/COUVERTURE.md et la phrase du README
 *   node scripts/couverture.mjs --verifier  code 1 si l’un des deux ne dit plus ce que le moteur et les bancs montrent
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CASES as DSL_CASES } from '../tests/differential/cases.mjs';
import { CASES as PIPELINE_CASES } from '../tests/pipelines/cases.mjs';
import { ADMIS } from '../tests/admis.mjs';
import { NDJSON as FORMES, PANNEAUX } from '../tests/boards/formes.mjs';
import { AGG_SPECS, INGEST_OPTIONS, LOGSTASH_FILTERS, QUERY_SPECS } from '../src/engine/index.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const README = join(ROOT, 'README.md');
const README_EN = join(ROOT, 'README.en.md');
const GUIDE = join(ROOT, 'docs', 'COUVERTURE.md');
const GUIDE_EN = join(ROOT, 'docs', 'COUVERTURE.en.md');
const BEGIN = '<!-- couverture:début (généré par scripts/couverture.mjs --ecrire : ne pas modifier à la main) -->';
const END = '<!-- couverture:fin -->';

/* ---------- Ce que les bancs jouent ---------- */

const arr = x => (Array.isArray(x) ? x : x === undefined || x === null ? [] : [x]);
const isObj = x => x !== null && typeof x === 'object' && !Array.isArray(x);

// Les clauses contenues dans une clause : bool, constant_score, dis_max, boosting, function_score, script_score, nested
function clauseTypes(q, out) {
  for (const c of arr(q)) {
    if (!isObj(c)) continue;
    for (const [type, body] of Object.entries(c)) {
      out.queries.add(type);
      if (!isObj(body)) continue;
      switch (type) {
        case 'bool':
          for (const k of ['must', 'filter', 'should', 'must_not']) clauseTypes(body[k], out);
          break;
        case 'constant_score':
          clauseTypes(body.filter, out);
          break;
        case 'dis_max':
          clauseTypes(body.queries, out);
          break;
        case 'boosting':
          clauseTypes(body.positive, out);
          clauseTypes(body.negative, out);
          break;
        case 'function_score':
          clauseTypes(body.query, out);
          for (const f of arr(body.functions)) if (isObj(f)) clauseTypes(f.filter, out);
          break;
        case 'script_score':
        case 'nested':
          clauseTypes(body.query, out);
          break;
      }
    }
  }
}

// Les agrégations d'un objet « aggs », et ce qu'elles contiennent : sous-agrégations, filtres des agrégations filter et filters
function aggTypes(aggs, out) {
  if (!isObj(aggs)) return;
  for (const def of Object.values(aggs)) {
    if (!isObj(def)) continue;
    for (const [type, body] of Object.entries(def)) {
      if (type === 'meta') continue;
      if (type === 'aggs' || type === 'aggregations') {
        aggTypes(body, out);
        continue;
      }
      out.aggs.add(type);
      if (!isObj(body)) continue;
      if (type === 'filter') clauseTypes(body, out);
      if (type === 'filters') for (const f of Object.values(body.filters || {})) clauseTypes(f, out);
    }
  }
}

// Les types de requêtes et d'agrégations que jouent les cas du banc différentiel, avec ou sans écart dans tous les schémas
export function playedByDifferential(cases = DSL_CASES) {
  const clean = { queries: new Set(), aggs: new Set() };
  const diverging = { queries: new Set(), aggs: new Set() };
  for (const c of cases) {
    const out = typeof c.known === 'string' || c.unsupported ? diverging : clean;
    const dsl = c.dsl;
    if (!isObj(dsl)) continue;
    clauseTypes(dsl.query, out);
    clauseTypes(dsl.post_filter, out);
    aggTypes(dsl.aggs || dsl.aggregations, out);
  }
  return { clean, diverging };
}

// Les filtres Logstash que jouent les cas du banc d'équivalence : « nom {  » dans le bloc filter du cas
export function playedByPipelines(names, cases = PIPELINE_CASES) {
  const clean = new Set();
  const diverging = new Set();
  for (const c of cases) {
    const texts = c.chain ? c.chain.map(l => l.filter) : [c.filter];
    const into = c.known ? diverging : clean;
    for (const t of texts) {
      for (const name of names) if (new RegExp(`(?<![\\w.])${name}\\s*\\{`).test(t || '')) into.add(name);
    }
  }
  return { clean, diverging };
}

/* ---------- Le bilan ---------- */

const sorted = set => [...set].sort();
const minus = (a, b) => sorted(a).filter(x => !b.has(x));

export function couverture() {
  const translated = {
    queries: new Set(Object.keys(QUERY_SPECS)),
    aggs: new Set(Object.keys(AGG_SPECS)),
    filters: new Set(LOGSTASH_FILTERS),
    processors: new Set(Object.keys(INGEST_OPTIONS))
  };
  const dsl = playedByDifferential();
  const pipelines = playedByPipelines([...translated.filters]);
  const verified = {
    queries: new Set([...dsl.clean.queries].filter(x => translated.queries.has(x))),
    aggs: new Set([...dsl.clean.aggs].filter(x => translated.aggs.has(x))),
    filters: pipelines.clean
  };
  return {
    translated,
    verified,
    unverified: {
      queries: minus(translated.queries, verified.queries),
      aggs: minus(translated.aggs, verified.aggs),
      filters: minus(translated.filters, verified.filters)
    },
    cases: { differential: DSL_CASES.length, pipelines: PIPELINE_CASES.length }
  };
}

/* ---------- Le guide et le README ---------- */

const code = names => names.map(n => `\`${n}\``).join(', ');
const fr = n => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');

// Le bloc généré : une phrase de chiffres, puis ce que les bancs ne rejouent pas
// Documents des intégrations Elastic rejoués en CI : tests/ingest/integrations.txt donne le nombre attendu de chaque flux
const integrations = () => {
  const flux = [
    ...readFileSync(join(ROOT, 'tests', 'ingest', 'integrations.txt'), 'utf8').matchAll(/^([a-z]\S*)\s+(\d+)\/(\d+)/gm)
  ];
  const sum = k => flux.reduce((n, m) => n + Number(m[k]), 0);
  return { n: flux.length, same: sum(2), total: sum(3), list: flux.map(m => `\`${m[1]}\` ${m[2]}/${m[3]}`).join(', ') };
};
// Panneaux Kibana comparés à Elasticsearch par le banc des tableaux de bord : opérations de Lens et types de visualisation
const kibana = () => {
  const ops = new Set();
  const types = new Set();
  const seen = v => {
    if (typeof v === 'string' && /^[[{]/.test(v)) {
      try {
        return seen(JSON.parse(v));
      } catch {
        return;
      }
    }
    if (!v || typeof v !== 'object') return;
    // Une valeur fixe n’est pas dans le SQL : il n’y a rien à comparer
    if (typeof v.operationType === 'string' && v.operationType !== 'static_value') ops.add(v.operationType);
    if (typeof v.visualizationType === 'string') types.add(v.visualizationType);
    const aggs = v.aggs || (v.data && v.data.aggs);
    if (typeof v.type === 'string' && ((Array.isArray(aggs) && aggs.length) || (v.params && v.params.series)))
      types.add(v.type === 'metrics' ? 'TSVB' : v.type);
    Object.values(v).forEach(seen);
  };
  const example = readFileSync(join(ROOT, 'examples', 'kibana', 'supervision_web.ndjson'), 'utf8');
  for (const l of `${example}\n${FORMES}`.split('\n').filter(Boolean)) seen(l);
  // Dix panneaux comparés dans l’exemple public : onze, moins un texte
  return { n: PANNEAUX.length + 10, ops: code([...ops].sort()), types: code([...types].sort()) };
};
const ecarts = (langue, sep, fin) => {
  const list = [...ADMIS.dsl, ...ADMIS.logstash, ...ADMIS.ingest].map(a => a[langue]);
  return list.map((x, i) => `- ${x}${i < list.length - 1 ? sep : fin}`);
};
export function blocGuide(c = couverture()) {
  const t = c.translated;
  const v = c.verified;
  const u = c.unverified;
  const i = integrations();
  const k = kibana();
  const lines = [
    `**${t.queries.size}** types de requêtes, **${t.aggs.size}** agrégations, **${t.filters.size}** filtres Logstash, **${t.processors.size}** processeurs d’ingestion, avec les langages qui vont avec : Painless, syntaxe Lucene et grok. Les cas approchés sont signalés « à vérifier », les cas non traduits « à reprendre », sans jamais passer inaperçus.`,
    '',
    `« Traduit » ne veut pas dire « vérifié ». Le banc différentiel (${fr(c.cases.differential)} cas, décrit juste après) rejoue sur Elasticsearch et sur ClickHouse **${v.queries.size}** de ces types de requêtes et **${v.aggs.size}** de ces agrégations, avec le même résultat. Le banc d’équivalence Logstash / Vector (${fr(c.cases.pipelines)} cas) rejoue **${v.filters.size}** de ces filtres. Les autres sont traduits, couverts par les instantanés de \`tests/snapshots\`, mais pas comparés au moteur d’origine :`,
    '',
    `- requêtes : ${u.queries.length ? code(u.queries) : 'aucune'} ;`,
    `- agrégations : ${u.aggs.length ? code(u.aggs) : 'aucune'} ;`,
    `- filtres Logstash : ${u.filters.length ? code(u.filters) : 'aucun'} ;`,
    `- processeurs d’ingestion : Vector compile le VRL de chacun (\`vector validate\`), et la CI rejoue les tests de pipeline de ${i.n} flux des intégrations Elastic. ${i.same} documents sur ${i.total} sortent identiques à ceux d’Elasticsearch (${i.list}). \`system/auth\` et \`auditd/log\` sont annoncés « à reprendre » : la traduction dit quels processeurs manquent ;`,
    `- panneaux Kibana : ${k.n} sont rejoués sur Elasticsearch et sur ClickHouse. Opérations de Lens : ${k.ops}. Types de visualisation : ${k.types}.`,
    '',
    '« Prêt » promet le même résultat, et les bancs échouent sur un écart qui n’est pas signalé. Les seuls écarts connus d’une traduction annoncée « prête », gardés parce qu’ils sont rares ou tiennent à un réglage :',
    '',
    ...ecarts('fr', ' ;', '.')
  ];
  return `${BEGIN}\n${lines.join('\n')}\n${END}`;
}
export function blocGuideEn(c = couverture()) {
  const t = c.translated;
  const v = c.verified;
  const u = c.unverified;
  const i = integrations();
  const k = kibana();
  const list = names => (names.length ? code(names) : 'none');
  const lines = [
    `**${t.queries.size}** query types, **${t.aggs.size}** aggregations, **${t.filters.size}** Logstash filters, **${t.processors.size}** ingest processors, with the languages that go with them: Painless, Lucene syntax and grok. Approximate cases are reported as “to review”, untranslated ones as “to rework”; none goes unnoticed.`,
    '',
    `“Translated” does not mean “verified”. The differential bench (${c.cases.differential.toLocaleString('en-GB')} cases, described just below) replays **${v.queries.size}** of these query types and **${v.aggs.size}** of these aggregations on Elasticsearch and on ClickHouse, with the same result. The Logstash / Vector equivalence bench (${c.cases.pipelines.toLocaleString('en-GB')} cases) replays **${v.filters.size}** of these filters. The others are translated and covered by the snapshots of \`tests/snapshots\`, but not compared with the original engine:`,
    '',
    `- queries: ${list(u.queries)};`,
    `- aggregations: ${list(u.aggs)};`,
    `- Logstash filters: ${list(u.filters)};`,
    `- ingest processors: Vector compiles the VRL of each one (\`vector validate\`), and the CI replays the pipeline tests of ${i.n} data streams from the Elastic integrations. ${i.same} documents out of ${i.total} come out identical to those of Elasticsearch (${i.list}). \`system/auth\` and \`auditd/log\` are reported as “to rework”: the translation says which processors are missing;`,
    `- Kibana panels: ${k.n} are played on Elasticsearch and on ClickHouse. Lens operations: ${k.ops}. Visualization types: ${k.types}.`,
    '',
    '“Ready” promises the same result, and the benches fail on a difference that is not reported. The only known differences of a translation reported as “ready”, kept because they are rare or come from a setting:',
    '',
    ...ecarts('en', ';', '.')
  ];
  return `${BEGIN}\n${lines.join('\n')}\n${END}`;
}
// Chaque page de couverture, et le bloc qu’elle doit porter
const PAGES = [
  [GUIDE, blocGuide],
  [GUIDE_EN, blocGuideEn]
];

// La phrase de chaque README, et sa forme quels que soient les chiffres
const PHRASES = [
  [
    README,
    t =>
      `${t.queries.size} types de requêtes, ${t.aggs.size} agrégations, ${t.filters.size} filtres Logstash et ${t.processors.size} processeurs d’ingestion`,
    /\d+ types de requêtes, \d+ agrégations, \d+ filtres Logstash et \d+ processeurs d’ingestion/
  ],
  [
    README_EN,
    t =>
      `${t.queries.size} query types, ${t.aggs.size} aggregations, ${t.filters.size} Logstash filters and ${t.processors.size} ingest processors`,
    /\d+ query types, \d+ aggregations, \d+ Logstash filters and \d+ ingest processors/
  ]
];

// Le tableau « Couverture détaillée » doit lister exactement ce que le moteur traduit
const ROWS = {
  queries: ['Requêtes', 'Queries'],
  aggs: ['Métriques', 'Regroupements', 'Pipelines d’agrégation', 'Metrics', 'Groupings', 'Pipeline aggregations'],
  filters: ['Filtres Logstash', 'Logstash filters'],
  processors: ['Pipelines d’ingestion Elasticsearch', 'Elasticsearch ingest pipelines']
};

export function tableNames(guide) {
  const rows = {};
  for (const l of guide.split('\n')) {
    const cells = l.split('|');
    if (l.startsWith('| ') && cells.length > 3)
      rows[cells[1].trim()] = [...cells[2].matchAll(/`([a-z_0-9]+)`/g)].map(m => m[1]);
  }
  return Object.fromEntries(Object.entries(ROWS).map(([k, labels]) => [k, labels.flatMap(label => rows[label] || [])]));
}

// Les écarts entre ces deux textes et ce que le moteur et les bancs montrent ; vide si tout est à jour
export function drift(c = couverture()) {
  const problems = [];
  for (const [file, phrase] of PHRASES)
    if (!readFileSync(file, 'utf8').includes(phrase(c.translated)))
      problems.push(`${basename(file)} n’annonce pas « ${phrase(c.translated)} »`);
  const labels = {
    queries: 'requêtes',
    aggs: 'agrégations',
    filters: 'filtres Logstash',
    processors: 'processeurs d’ingestion'
  };
  for (const [file, bloc] of PAGES) {
    const page = `docs/${basename(file)}`;
    const guide = readFileSync(file, 'utf8');
    const b = guide.indexOf(BEGIN);
    const e = guide.indexOf(END);
    if (b < 0 || e < b) problems.push(`${page} n’a plus le bloc « couverture:début … couverture:fin »`);
    else if (guide.slice(b, e + END.length) !== bloc(c)) {
      problems.push(
        `le bloc de chiffres de ${page} n’est plus celui que le moteur et les bancs donnent : node scripts/couverture.mjs --ecrire`
      );
    }
    const listed = tableNames(guide);
    for (const k of Object.keys(ROWS)) {
      const inTable = new Set(listed[k]);
      const missing = minus(c.translated[k], inTable);
      const extra = minus(inTable, c.translated[k]);
      if (missing.length)
        problems.push(`le tableau de ${page} omet ces ${labels[k]} que le moteur traduit : ${missing.join(', ')}`);
      if (extra.length)
        problems.push(
          `le tableau de ${page} liste ces ${labels[k]} que le moteur ne traduit pas : ${extra.join(', ')}`
        );
    }
  }
  return problems;
}

/* ---------- En ligne de commande ---------- */

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const mode = process.argv[2];
  const c = couverture();
  if (mode === '--ecrire') {
    const texts = PAGES.map(([file]) => readFileSync(file, 'utf8'));
    const bad = t => t.indexOf(BEGIN) < 0 || t.indexOf(END) < t.indexOf(BEGIN);
    if (texts.some(bad) || PHRASES.some(([file, , re]) => !re.test(readFileSync(file, 'utf8')))) {
      console.error(
        'le bloc « couverture:début … couverture:fin » d’une page de couverture, ou la phrase d’un README, est introuvable'
      );
      process.exit(1);
    }
    PAGES.forEach(([file, bloc], i) => {
      const t = texts[i];
      writeFileSync(file, t.slice(0, t.indexOf(BEGIN)) + bloc(c) + t.slice(t.indexOf(END) + END.length));
    });
    for (const [file, phrase, re] of PHRASES)
      writeFileSync(file, readFileSync(file, 'utf8').replace(re, phrase(c.translated)));
    console.log('docs/COUVERTURE.md, docs/COUVERTURE.en.md, README.md et README.en.md : chiffres réécrits');
  } else if (mode === '--verifier') {
    const problems = drift(c);
    for (const p of problems) console.error(`✗ ${p}`);
    if (problems.length) process.exit(1);
    console.log(
      '✓ les README et les pages de couverture disent ce que le moteur traduit et ce que les bancs vérifient'
    );
  } else {
    const t = c.translated;
    const v = c.verified;
    const row = (label, k) =>
      console.log(
        `${label.padEnd(24)} traduits ${String(t[k].size).padStart(3)}   vérifiés ${k in v ? String(v[k].size).padStart(3) : '  —'}`
      );
    row('types de requêtes', 'queries');
    row('agrégations', 'aggs');
    row('filtres Logstash', 'filters');
    row('processeurs d’ingestion', 'processors');
    for (const [k, names] of Object.entries(c.unverified))
      console.log(`\nnon rejoués (${k}) : ${names.join(' ') || '—'}`);
    const problems = drift(c);
    if (problems.length) console.log(`\nDocumentation en écart :\n${problems.map(p => `  - ${p}`).join('\n')}`);
  }
}
