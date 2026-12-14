#!/usr/bin/env node
/*
 * Tests de l’aiguillage de l’accueil (src/engine/intent.js) : la barre est bornée et nettoyée ; elle propose des
 * phrases toutes faites, chacune menant à sa section ; des demandes en langage courant, avec ou sans fautes, mènent à
 * la bonne section ; chaque exemple de l’interface, collé tel quel, est reconnu comme contenu ; la réponse du modèle
 * d’AI help est bornée à la liste des destinations.
 *   node tests/intent/run.mjs
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  INTENT_DESTINATIONS,
  INTENT_EXAMPLES,
  INTENT_IDS,
  INTENT_MAX_CHARS,
  INTENT_PHRASES,
  intentClean,
  intentModelAnswer,
  intentModelRequest,
  intentRoute,
  intentSniff,
  intentSuggest
} from '../../src/engine/index.js';

const ROOT = join(import.meta.dirname, '..', '..');
let failures = 0;
const check = (ok, label, detail) => {
  process.stdout.write(`${ok ? '✓' : '✗'} ${label}${ok || !detail ? '' : ` — ${String(detail).slice(0, 400)}`}\n`);
  if (!ok) failures++;
};
const top = r => (r.results[0] || {}).id;
const brief = r =>
  `${r.input} ${r.confident ? 'nette' : 'hésitante'} : ${r.results.map(x => `${x.id}=${x.score}`).join(', ')}`;

// Les demandes d’Olivier, telles quelles : section, onglet à l’arrivée, et sans hésitation
for (const [q, id, tab] of [
  ['Je veux traduire mon Dashboard kibana en requête SQL', 'kibana', 'sql'],
  ['je veux traduire mon pipeline logstash en vrl', 'ingest-ls', null],
  ['tiens mon fichier de log créé moi une transformation vector avec un rendu', 'logs', 'preview']
]) {
  const r = intentRoute(q);
  check(
    r.input === 'sentence' && top(r) === id && r.confident && r.results[0].tab === tab,
    `« ${q} » → ${id}${tab ? ` (onglet ${tab})` : ''}`,
    brief(r)
  );
}
// Une demande par destination, des formulations variées
for (const [q, id] of [
  ['traduire une requête DSL', 'dsl'],
  ['expliquer ma requête dsl', 'dsl'],
  ['j’ai des logs nginx à parser', 'logs'],
  ['parser mes journaux java', 'logs'],
  ['convertir ma conf logstash', 'ingest-ls'],
  ['pipeline d’ingestion elastic vers vector', 'ingest-es'],
  ['mes processors elasticsearch', 'ingest-es'],
  ['générer du SQL depuis mes dashboards kibana', 'kibana'],
  ['inventaire de mes visualisations lens', 'kibana'],
  ['reprendre un dashboard grafana', 'grafana'],
  ['mes alertes', 'watcher'],
  ['convertir mes watches', 'watcher'],
  ['créer les tables clickhouse à partir de mes mappings', 'schema'],
  ['comment je fais pour mes index templates', 'schema'],
  ['recherche plein texte avec synonymes', 'analyzers'],
  ['brancher kafka', 'config'],
  ['configurer le modèle qwen', 'config-ai'],
  ['où mettre le jeton du modèle', 'config-ai'],
  ['automatiser dans gitlab ci', 'api'],
  ['appeler l’API avec curl', 'api'],
  ['quelle est l’architecture cible', 'arch'],
  ['préparer la bascule', 'arch'],
  ['translate my kibana dashboards to SQL', 'kibana'],
  ['convert logstash pipeline into vector', 'ingest-ls']
])
  check(top(intentRoute(q)) === id, `« ${q} » → ${id}`, brief(intentRoute(q)));
// Fautes de frappe
for (const [q, id] of [
  ['logsatsh vers vector', 'ingest-ls'],
  ['kibanna', 'kibana'],
  ['dashbord grafana', 'grafana'],
  ['mon pipline logstash', 'ingest-ls'],
  ['analyzeur', 'analyzers']
])
  check(top(intentRoute(q)) === id, `faute de frappe : « ${q} » → ${id}`, brief(intentRoute(q)));
// Le sens de la phrase : « en SQL » est la cible, « Kibana » la source
{
  const r = intentRoute('traduire mon tableau de bord kibana en requête SQL');
  const dsl = r.results.find(x => x.id === 'dsl');
  check(
    top(r) === 'kibana' && (!dsl || dsl.score < 1.5),
    'la cible (« en requête SQL ») pèse moins que la source',
    brief(r)
  );
}
// Demandes trop vagues : pas de décision nette, mais des pistes ; rien du tout pour une phrase sans rapport
{
  const r = intentRoute('pipeline');
  check(
    !r.confident && r.results.map(x => x.id).includes('ingest-ls') && r.results.map(x => x.id).includes('ingest-es'),
    '« pipeline » seul : hésitation entre Logstash et Elasticsearch',
    brief(r)
  );
  const n = intentRoute('bonjour, il fait beau');
  check(!n.confident && !n.results.length, 'phrase sans rapport : aucune destination', brief(n));
  check(intentRoute('   ').input === 'empty', 'demande vide');
}
// Les exemples de l’accueil sont des phrases, et chacun a une destination nette
for (const q of INTENT_EXAMPLES) {
  const r = intentRoute(q);
  check(r.input === 'sentence' && r.confident, `exemple de l’accueil : « ${q} »`, brief(r));
}

// La barre : bornée, et réduite aux lettres, chiffres et ponctuation simple
{
  const dirty = '<script>alert(1)</script> {"query": 1} $(rm -rf) `x` | a = b \\ ~ ^ [k]\nGET _search';
  const c = intentClean(dirty);
  check(
    !/[<>{}[\]"$`|=\\~^\n]/.test(c) && /script/.test(c) && /GET _search/.test(c),
    'barre : chevrons, accolades, crochets, guillemets droits, $, `, |, =, \\ retirés ; retours à la ligne en espaces',
    c
  );
  check(intentClean('x'.repeat(500)).length === INTENT_MAX_CHARS, `barre : ${INTENT_MAX_CHARS} caractères au plus`);
  check(
    intentClean('Traduire mon tableau de bord « Kibana » en SQL, d’abord !') ===
      'Traduire mon tableau de bord « Kibana » en SQL, d’abord !',
    'barre : une phrase ordinaire (accents, apostrophe typographique, guillemets français) passe intacte'
  );
}
// Phrases proposées : chacune mène à sa section par l’aiguillage libre aussi, et chacune tient dans la barre
for (const p of INTENT_PHRASES) {
  const r = intentRoute(p.text);
  check(
    top(r) === p.id && intentClean(p.text) === p.text && INTENT_IDS.includes(p.id),
    `phrase proposée : « ${p.text} » → ${p.id}`,
    brief(r)
  );
}
check(
  INTENT_EXAMPLES.length >= 4 && INTENT_EXAMPLES.every(q => INTENT_PHRASES.some(p => p.text === q)),
  'les exemples sous la barre sont des phrases du catalogue'
);
check(
  INTENT_IDS.every(id => INTENT_PHRASES.some(p => p.id === id)),
  'chaque destination a au moins une phrase proposée'
);
// Pendant la frappe : quelques lettres suffisent, les mots tapés sont marqués, la section désignée vient d’abord
{
  const sug = q => intentSuggest(q);
  const t = sug('trad');
  check(
    t.length >= 3 && t.length <= 5 && t.every(x => x.parts.some(p => p.hit && /^trad/i.test(p.t))),
    '« trad » : des phrases en « Traduire… », le mot tapé marqué',
    t.map(x => x.text).join(' | ')
  );
  const k = sug('Je veux traduire mon Dashboard kibana en requête SQL');
  check(
    k[0] && k[0].id === 'kibana' && k[0].tab === 'sql',
    'une phrase libre : la phrase proposée en premier mène à Kibana, onglet SQL',
    k.map(x => `${x.text} → ${x.id}`).join(' | ')
  );
  const l = sug('logsatsh');
  check(l[0] && l[0].id === 'ingest-ls', '« logsatsh » : les phrases de Logstash', l.map(x => x.text).join(' | '));
  const e = sug(INTENT_EXAMPLES[2]);
  check(
    e[0] && e[0].text === INTENT_EXAMPLES[2],
    'une phrase reprise telle quelle vient en premier',
    e[0] && e[0].text
  );
  check(!sug('').length && !sug('écrans de supervision').length, 'barre vide, ou mots inconnus : aucune phrase');
  const joined = sug('pipeline')[0]
    .parts.map(p => p.t)
    .join('');
  check(joined === sug('pipeline')[0].text, 'découpe pour l’affichage : le texte de la phrase, à l’identique', joined);
}

// Contenus collés : chaque exemple de l’interface est reconnu et mène à son banc
const KIND = {
  dsl: 'dsl',
  logs: 'logs',
  ls: 'ingest-ls',
  ingest: 'ingest-es',
  kibana: 'kibana',
  grafana: 'grafana',
  watcher: 'watcher',
  schema: 'schema',
  analyzers: 'analyzers'
};
const index = JSON.parse(readFileSync(join(ROOT, 'examples', 'index.json'), 'utf8'));
for (const [kind, list] of Object.entries(index)) {
  if (!KIND[kind]) continue;
  for (const ex of list) {
    const text = readFileSync(join(ROOT, 'examples', ex.file), 'utf8');
    const s = intentSniff(text);
    const r = intentRoute(text);
    check(
      s && s.id === KIND[kind] && r.input === 'content' && top(r) === KIND[kind],
      `contenu collé : ${ex.file} → ${KIND[kind]}`,
      s ? `${s.id} (${s.label})` : 'non reconnu'
    );
  }
}
for (const [line, id] of [
  ['127.0.0.1 - - [10/Oct/2000:13:55:36 -0700] "GET /apache_pb.gif HTTP/1.0" 200 2326', 'logs'],
  ['ts=2026-05-01T10:00:00Z level=info msg="démarrage" service=api', 'logs'],
  ['{ "query": { "match": { "message": "erreur" } } }', 'dsl'],
  ['input { kafka { topics => ["logs"] } }', 'ingest-ls']
])
  check(
    (intentSniff(line) || {}).id === id,
    `une ligne collée : ${line.slice(0, 50)}… → ${id}`,
    JSON.stringify(intentSniff(line))
  );
for (const q of ['je veux traduire mon log du 2026-05-01 10:00:00', 'Traduire mon tableau de bord Kibana en SQL'])
  check(intentSniff(q) === null, `une phrase n’est pas un contenu : « ${q} »`);

// Recours au modèle : la liste fermée des destinations, la phrase seule et bornée
{
  check(INTENT_MAX_CHARS === 100, 'barre et service : 100 caractères au plus');
  const req = intentModelRequest(`${'a'.repeat(INTENT_MAX_CHARS)}SECRET`);
  check(
    req.messages[1].content.length === INTENT_MAX_CHARS && !req.messages[1].content.includes('SECRET'),
    `demande au modèle : la phrase est coupée à ${INTENT_MAX_CHARS} caractères`
  );
  check(
    JSON.stringify(req.schema.properties.destination.enum) === JSON.stringify([...INTENT_IDS, 'none']),
    'demande au modèle : énumération fermée des destinations (et none)'
  );
  check(
    INTENT_IDS.every(id => req.messages[0].content.includes(`- ${id} :`)),
    'demande au modèle : chaque destination est décrite'
  );
}
for (const [raw, want, label] of [
  ['{"destination":"kibana","confidence":0.9,"reason":"Export Kibana"}', 'kibana', 'réponse juste'],
  ['```json\n{"destination":"logs","confidence":0.7,"reason":"journal"}\n```', 'logs', 'réponse entre balises de code'],
  ['{"destination":"none","confidence":0.2,"reason":"hors sujet"}', null, 'aucune section'],
  ['Voici : {"destination":"api","confidence":3,"reason":"ok"}', 'api', 'texte autour, confiance hors bornes']
]) {
  const a = intentModelAnswer(raw);
  check(
    a.ok && a.id === want && a.confidence >= 0 && a.confidence <= 1,
    `réponse du modèle : ${label}`,
    JSON.stringify(a)
  );
}
for (const [raw, label] of [
  ['{"destination":"https://exemple.invalid","confidence":1,"reason":"x"}', 'destination hors liste'],
  ['je pense que c’est Kibana', 'texte libre'],
  ['[1,2]', 'liste']
])
  check(!intentModelAnswer(raw).ok, `réponse du modèle refusée : ${label}`, JSON.stringify(intentModelAnswer(raw)));
{
  const a = intentModelAnswer(`{"destination":"dsl","confidence":0.5,"reason":"ligne\\u0007 ${'x'.repeat(400)}"}`);
  check(
    a.ok && a.reason.length === 200 && !/[\u0000-\u001f]/.test(a.reason),
    'réponse du modèle : raison nettoyée et bornée'
  );
}

// Chaque destination existe dans l’interface : sa vue, son outil, son ancre
{
  const html = readFileSync(join(ROOT, 'src', 'ui', 'index.html'), 'utf8');
  const app = readFileSync(join(ROOT, 'src', 'ui', 'app.js'), 'utf8');
  for (const d of INTENT_DESTINATIONS) {
    const ok =
      html.includes(`id="view-${d.to.view}"`) &&
      (!d.to.tool || new RegExp(`^  ${d.to.tool}: \\{`, 'm').test(app)) &&
      (!d.to.ingestTool || app.includes(`['${d.to.ingestTool}', `)) &&
      // Une section de la page Configuration : id « cfg-<id> » (renderConfigForm)
      (!d.to.anchor || app.includes(`id: '${d.to.anchor.replace(/^cfg-/, '')}'`));
    check(ok, `destination ${d.id} : ${d.path} existe dans l’interface`, JSON.stringify(d.to));
  }
}

process.stdout.write(failures ? `\n${failures} échec(s)\n` : '\nAiguillage de l’accueil : tout passe.\n');
process.exit(failures ? 1 : 0);
