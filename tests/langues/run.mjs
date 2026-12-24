#!/usr/bin/env node
/*
 * Passerelle — les deux langues : rien ne manque, rien ne change d’autre que les textes.
 *
 *   node tests/langues/run.mjs
 *
 * 1. Le code : chaque texte étiqueté fr`…` a son anglais, avec les mêmes valeurs ; aucun texte français ne reste sans
 *    étiquette, sauf les valeurs déclarées dans valeurs.json (états enregistrés, noms de variables VRL, consignes d’AI help).
 * 2. Le moteur : la même entrée, traduite dans les deux langues, donne le même verdict, les mêmes codes de remarque, les
 *    mêmes empreintes d’AI help et le même SQL ou VRL, aux commentaires et aux messages près.
 * 3. La barre de l’accueil : chaque phrase anglaise mène à la section de la phrase française.
 * 4. La ligne de commande et le service (--lang, PASSERELLE_LANG, Accept-Language, ?lang=).
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse } from 'acorn';
import * as E from '../../src/engine/index.js';
import { help } from '../../src/node/aide.js';
import { CASES } from '../differential/cases.mjs';
import { INDEX } from '../differential/dataset.mjs';
import { CASES as PIPELINES } from '../pipelines/cases.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const rd = p => readFileSync(join(ROOT, p), 'utf8');
let failures = 0;
function check(ok, title, detail) {
  if (!ok) failures++;
  process.stdout.write(`${ok ? '✓' : '✗'} ${title}${!ok && detail ? ` — ${detail}` : ''}\n`);
}
const some = (list, n = 8) =>
  `${list.slice(0, n).join(' ; ')}${list.length > n ? ` … et ${list.length - n} autres` : ''}`;

/* ---------- 1. Le code ---------- */
const EN = join(ROOT, 'src/i18n/en');
const catalogs = {};
for (const f of readdirSync(EN)) catalogs[f] = (await import(pathToFileURL(join(EN, f)).href)).default;
const ENGINE = Object.assign({}, catalogs['engine.js'], catalogs['engine-aihelp.js']);
// Ce que chaque partie du programme emporte avec elle
const catalogOf = rel =>
  rel.startsWith('src/engine')
    ? ENGINE
    : rel.startsWith('src/ui/aihelp')
      ? Object.assign({}, catalogs['engine-aihelp.js'], catalogs['aihelp.js'])
      : Object.assign({}, ENGINE, catalogs[rel.startsWith('src/ui') ? 'ui.js' : 'node.js']);

const files = readdirSync(join(ROOT, 'src'), { recursive: true })
  .map(f => `src/${f.split(sep).join('/')}`)
  .filter(f => f.endsWith('.js') && !f.startsWith('src/i18n/'));
const keyOf = quasi => quasi.quasis.map(q => q.value.cooked).reduce((k, s, i) => `${k}{${i - 1}}${s}`);
// Une valeur qui ne porte qu’une marque de pluriel ou de genre : l’anglais peut s’en passer
const isMark = e =>
  e.type === 'ConditionalExpression' &&
  [e.consequent, e.alternate].every(x => x.type === 'Literal' && String(x.value).length <= 2);
const FRENCH =
  /[àâçéèêëîïôûùœÀÂÇÉÈÊËÎÏÔÛÙŒ]|[«»]|(?:^|[\s('’])(?:le|la|les|des|une|du|dans|pour|avec|sans|est|sont|sur|aux|cette|votre|vos|aucune?|ne|pas|qui|que|dont)(?=$|[\s.,:;)'’])/;
// Et les mots du français des catalogues que l’anglais n’emploie jamais : ils repèrent un texte sans accent ni article
const inEnglish = new Set();
const inFrench = new Set();
for (const c of Object.values(catalogs))
  for (const [k, v] of Object.entries(c)) {
    for (const w of k.toLowerCase().match(/\p{L}{4,}/gu) || []) inFrench.add(w);
    for (const w of v.toLowerCase().match(/\p{L}{4,}/gu) || []) inEnglish.add(w);
  }
const PROSE = /^[\p{L}\p{N}\s.,:;!?'’()«»…·→{}%/-]+$/u;
// « titre : valeur » : la ponctuation à la française, dans un texte composé sans étiquette
const SPACED = /[\p{L})*\]}`] [:;](?=\s|$)/u;
const isFrench = t =>
  FRENCH.test(t) ||
  (t.includes('{}') && !t.includes('?') && SPACED.test(t)) ||
  (/\s/.test(t) &&
    PROSE.test(t) &&
    (t.toLowerCase().match(/\p{L}{4,}/gu) || []).some(w => inFrench.has(w) && !inEnglish.has(w)));
const LOGIC = new Set('includes startsWith endsWith indexOf test match split has get replace querySelector'.split(' '));
const declared = JSON.parse(rd('tests/langues/valeurs.json'));
const used = new Set();
const untranslated = [];
const holes = [];
const unlabelled = [];
const deaf = [];
const seenValues = new Set();
for (const rel of files) {
  const catalog = catalogOf(rel);
  const source = rd(rel);
  const visit = (n, parent, key) => {
    if (!n || typeof n.type !== 'string' || /^(Import|ExportAll)Declaration$/.test(n.type)) return;
    if (n.type === 'TaggedTemplateExpression' && n.tag.name === 'fr') {
      const k = keyOf(n.quasi);
      used.add(k);
      const en = catalog[k];
      if (en === undefined) untranslated.push(`${rel} : ${k.slice(0, 80)}`);
      else {
        const has = (text, i) => new RegExp(`\\{${i}(?:[?:][^{}|]*\\|[^{}|]*)?\\}`).test(text);
        n.quasi.expressions.forEach((e, i) => {
          if (!has(en, i) && !isMark(e) && !declared.sans_valeur.includes(k))
            holes.push(`{${i}} absent : ${en.slice(0, 80)}`);
        });
        for (const m of en.matchAll(/\{(\d+)[?:}]/g))
          if (Number(m[1]) >= n.quasi.expressions.length && !k.includes(m[0]))
            holes.push(`{${m[1]}} en trop : ${en.slice(0, 80)}`);
      }
      n.quasi.expressions.forEach(e => visit(e, n, 'value'));
      return;
    }
    // Une expression régulière qui cherche un mot français ne verrait rien dans un texte anglais : elle lit french(texte)
    if (n.type === 'Literal' && n.regex) {
      const words = n.regex.pattern.toLowerCase().match(/\p{L}{4,}/gu) || [];
      const around = source.slice(source.lastIndexOf('\n', n.start), source.indexOf('\n', n.end));
      const known = (declared.lectures[rel] || []).find(v => v === '*' || n.raw.startsWith(v));
      if (known) seenValues.add(`${rel} ${known}`);
      else if (words.some(w => inFrench.has(w) && !inEnglish.has(w)) && !/french\(|title\b/.test(around))
        deaf.push(`${rel} : ${n.raw.slice(0, 70)}`);
    }
    const text =
      n.type === 'Literal' && typeof n.value === 'string'
        ? n.value
        : n.type === 'TemplateLiteral'
          ? n.quasis.map(q => q.value.cooked).join('{}')
          : null;
    if (text !== null && /\p{L}{2}/u.test(text) && isFrench(text)) {
      const logic =
        (parent.type === 'Property' && key === 'key') ||
        (parent.type === 'BinaryExpression' && /^[!=]=/.test(parent.operator)) ||
        parent.type === 'SwitchCase' ||
        (parent.type === 'CallExpression' && parent.callee.property && LOGIC.has(parent.callee.property.name));
      const known = (declared.valeurs[rel] || [])
        .filter(v => text.startsWith(v))
        .sort((a, b) => b.length - a.length)[0];
      if (known !== undefined) seenValues.add(`${rel} ${known}`);
      else if (!logic && !(declared.fichiers || []).includes(rel))
        unlabelled.push(`${rel} : ${JSON.stringify(text.slice(0, 48))}`);
    }
    for (const k of Object.keys(n)) {
      if (k === 'type' || k === 'start' || k === 'end') continue;
      for (const c of [].concat(n[k])) if (c && typeof c.type === 'string') visit(c, n, k);
    }
  };
  visit(parse(source, { ecmaVersion: 'latest', sourceType: 'module' }), { type: '' }, '');
}
check(used.size > 2500, `code : ${used.size} textes étiquetés`);
check(!untranslated.length, 'code : chaque texte étiqueté a son anglais', some(untranslated));
check(!holes.length, 'code : l’anglais reprend chaque valeur du français', some(holes));
if (process.argv.includes('--liste')) process.stdout.write(`${unlabelled.join('\n')}\n`);
check(
  !unlabelled.length,
  'code : aucun texte français sans étiquette (sinon fr`…`, ou tests/langues/valeurs.json)',
  some(unlabelled)
);
check(
  !deaf.length,
  'code : aucune lecture qui ne reconnaîtrait que le français (sinon french(texte), ou « lectures » de valeurs.json)',
  some(deaf, 99)
);
const stale = [...Object.entries(declared.valeurs), ...Object.entries(declared.lectures)].flatMap(([f, l]) =>
  l.filter(v => !seenValues.has(`${f} ${v}`)).map(v => `${f} : ${v}`)
);
check(!stale.length, 'code : valeurs.json ne déclare que des valeurs présentes dans le code', some(stale));
const html = rd('src/ui/index.html').replace(/&nbsp;/g, '\u00a0');
const examples = JSON.parse(rd('examples/index.json'));
const titles = Object.values(examples).flatMap(l => l.map(e => e.title));
const orphans = Object.entries(catalogs).flatMap(([f, c]) =>
  Object.keys(c)
    .filter(k => !used.has(k) && !html.includes(k) && !titles.includes(k) && !declared.a_l_affichage.includes(k))
    .map(k => `${f} : ${k.slice(0, 60)}`)
);
check(!orphans.length, 'catalogues : aucun texte qui ne sert plus', some(orphans));
const meanings = new Map();
for (const [f, c] of Object.entries(catalogs))
  for (const [k, v] of Object.entries(c)) {
    if (!meanings.has(k)) meanings.set(k, new Map());
    meanings.get(k).set(v, f);
  }
const torn = [...meanings].filter(([, v]) => v.size > 1).map(([k, v]) => `${k} : ${[...v.keys()].join(' / ')}`);
check(!torn.length, 'catalogues : un texte français n’a qu’une traduction', some(torn));
// L’inverse : un anglais commun à deux textes français ne dit plus lequel relire (french). Admis pour un même mot accordé
// (prêt, prêtes), et pour les paires de valeurs.json, que rien ne relit
{
  const back = new Map();
  for (const c of Object.values(catalogs))
    for (const [k, v] of Object.entries(c)) back.set(v, (back.get(v) || new Set()).add(k));
  const root = k =>
    k
      .replace(/[^\p{L}]/gu, '')
      .toLowerCase()
      .slice(0, 3);
  const same = [...back]
    .filter(([v, ks]) => new Set([...ks].map(root)).size > 1 && !declared.meme_anglais.includes(v))
    .map(([v, ks]) => `${v.slice(0, 40)} : ${[...ks].map(k => k.slice(0, 40)).join(' / ')}`);
  check(!same.length, 'catalogues : deux textes français distincts n’ont pas le même anglais', some(same));
  const spaced = [...back.keys()].filter(v => (/[«»]/.test(v) || SPACED.test(v)) && !declared.ponctuation.includes(v));
  check(!spaced.length, 'catalogues : l’anglais suit sa ponctuation', some(spaced.map(v => v.slice(0, 70))));
}

// index.html : les textes sont relevés au chargement ; chacun doit être au catalogue
{
  const body = html.slice(html.indexOf('<body>')).replace(/<(script|style|svg)[\s\S]*?<\/\1>|<!--[\s\S]*?-->/g, ' ');
  const texts = [
    /<title>([^<]*)/.exec(html)[1],
    ...body.split(/<[^>]*>/),
    ...[...body.matchAll(/\b(?:title|aria-label|placeholder)="([^"]*)"/g)].map(m => m[1])
  ].map(t => t.trim());
  const page = Object.assign({}, ENGINE, catalogs['ui.js']);
  const missing = [...new Set(texts)].filter(t => FRENCH.test(t) && page[t] === undefined);
  check(!missing.length, 'index.html : chaque texte français a son anglais', some(missing));
  const absent = titles.filter(t => page[t] === undefined && FRENCH.test(t));
  check(!absent.length, 'exemples : chaque titre français a son anglais', some(absent));
}

/* ---------- 2. Le moteur ---------- */
// Ce qui dépend de la langue dans une sortie : commentaires, et messages des throwIf et des échecs
const bare = text =>
  String(text || '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|\s)(?:--|#).*$/gm, '')
    .replace(/COMMENT '(?:[^'\\]|\\.)*'/g, "COMMENT ''")
    .replace(/(log\.parse\.error"[\s,=]+)"[^"]*"/g, '$1""')
    .replace(/- name: '(?:reconnue : |recognized: |non reconnue : |unrecognized: )/g, "- name: '")
    .replace(/throwIf\(1, '(?:[^'\\]|\\.)*'/g, "throwIf(1, ''")
    // Groupe des valeurs hors du top : Kibana le nomme lui aussi dans sa langue
    .replace(/'(?:Autre|Other)'/g, "'Autre'")
    .replace(/"(?:[^"\\]|\\.)*"/g, s =>
      FRENCH.test(s) || / (?:expected|than|cannot|unrecognized|sort of)|^"ligne non reconnue/.test(s) ? '""' : s
    )
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{2,}/g, '\n');
const notes = r => (r.notes || []).map(n => `${n.level}:${n.id}`);
const facts = r => ({
  verdict: r.verdict || (r.stats && E.verdictOf(r)),
  stats: r.stats,
  notes: notes(r),
  holes: (r.holes || []).map(h => `${h.kind}|${h.slot}|${h.assist}|${h.fingerprint}`),
  text: bare(r.sql || r.yaml || r.toml || r.vrl),
  // « passerelle assist » relit les commentaires de la traduction : les mêmes cas dans les deux langues
  cases: r.config && r.config.transforms ? E.assistCases(r.config).map(c => [c.kind, c.transform, c.code]) : null,
  statements: (r.statements || []).map(s => bare(s.sql))
});
const inventory = r => ({
  entries: (r.entries || []).map(x => ({
    key: x.key,
    verdict: x.verdict,
    issues: (x.issues || []).map(i => i.kind),
    queries: (x.queries || []).map(q => [q.verdict, notes(q), bare(q.sql)])
  })),
  holes: (r.holes || []).map(h => `${h.kind}|${h.slot}|${h.assist}|${h.fingerprint}`),
  blockers: (r.blockers || r.summary?.blockers || []).map(b => b.objects)
});
const walk = dir =>
  readdirSync(join(ROOT, dir)).flatMap(f => {
    const p = `${dir}/${f}`;
    return statSync(join(ROOT, p)).isDirectory() ? walk(p) : [p];
  });
const C = E.DEFAULT_CONFIG;
const runs = [];
const add = (name, run, view = facts) => runs.push({ name, run, view });
for (const c of CASES) add(`banc ${c.id}`, () => E.translateDSL(JSON.stringify(c.dsl), C, { index: INDEX }));
for (const c of PIPELINES)
  for (const l of c.chain || [c])
    if (l.filter)
      add(`filtre ${c.id}`, () =>
        E.translateLogstash(`input { kafka { topics => ["a"] } } filter { ${l.filter} } output { }`, C)
      );
for (const f of walk('examples/dsl')) add(f, () => E.translateDSL(rd(f), C, {}));
for (const f of walk('examples/logstash').filter(x => x.endsWith('.conf'))) add(f, () => E.translateLogstash(rd(f), C));
for (const f of walk('examples/ingest').filter(x => /\.ya?ml$|\.json$/.test(x)))
  add(f, () => E.translateIngest([{ name: 'p', text: rd(f) }], C));
for (const f of walk('examples/logs')) add(f, () => E.logToVRL(rd(f), C, {}));
for (const f of walk('examples/schema').filter(x => /\.(json|txt)$/.test(x)))
  add(f, () => E.schemaFromElastic(rd(f), C, {}));
for (const e of examples.kibana)
  add(`examples/${e.file}`, () => E.kibanaInventory([rd(`examples/${e.file}`)], C, { names: ['x'] }), inventory);
for (const e of examples.watcher)
  add(`examples/${e.file}`, () => E.watcherTranslate(rd(`examples/${e.file}`), C, {}), inventory);
for (const e of examples.grafana)
  add(`examples/${e.file}`, () => E.grafanaDashboard(rd(`examples/${e.file}`), C, { index: 'logs-*' }));

const differ = [];
const leaks = [];
const guard = fn => {
  try {
    return fn();
  } catch (e) {
    return { thrown: true, message: e.message };
  }
};
const ACCENTS = /[àâçéèêëîïôûùœ]|«|»/;
for (const r of runs) {
  const [a, b] = E.LANGS.map(l => E.withLang(l, () => guard(() => r.run())));
  const [x, y] = [a, b].map(v => JSON.stringify(v.thrown ? v.thrown : r.view(v)));
  if (x !== y) {
    let i = 0;
    while (x && x[i] === y[i]) i++;
    differ.push(
      `${r.name} : ${(x || '').slice(Math.max(0, i - 40), i + 50)} / ${(y || '').slice(Math.max(0, i - 40), i + 50)}`
    );
  }
  // Une remarque anglaise ne cite de français que ce qui vient de l’entrée
  const source = JSON.stringify(a.notes || []);
  for (const n of b.notes || [])
    for (const w of `${n.title} ${n.detail}`.match(/[\p{L}’]*[àâçéèêëîïôûùœ][\p{L}’]*/gu) || [])
      if (!source.includes(w) || ACCENTS.test(w)) leaks.push(`${r.name} : ${n.title.slice(0, 60)} (${w})`);
}
check(runs.length > 600, `moteur : ${runs.length} entrées traduites dans les deux langues`);
check(!differ.length, 'moteur : même verdict, mêmes codes, mêmes empreintes, même SQL et même VRL', some(differ, 3));
const inputs = leaks.filter(l => !/bénéfice|É|é »|“é”|“É”/.test(l));
check(!inputs.length, 'moteur : aucune remarque anglaise ne garde de français', some([...new Set(inputs)], 6));
check(!E.missingTexts().length, 'moteur : aucun texte rendu faute de traduction', some(E.missingTexts()));

/* ---------- 3. La barre de l’accueil ---------- */
{
  const phrases = l => E.withLang(l, () => E.INTENT_PHRASES.map(p => ({ text: p.text, id: p.id, tab: p.tab || null })));
  const wrong = phrases('en').flatMap(p => {
    const top = E.intentRoute(p.text).results[0];
    return top && top.id === p.id ? [] : [`« ${p.text} » → ${top ? top.id : 'rien'} au lieu de ${p.id}`];
  });
  check(!wrong.length, 'accueil : chaque phrase anglaise mène à sa section', some(wrong));
  const tabs = phrases('en').flatMap(p => {
    const top = E.intentRoute(p.text).results[0];
    return !p.tab || (top && top.tab === p.tab) ? [] : [`« ${p.text} » → ${top && top.tab} au lieu de ${p.tab}`];
  });
  check(!tabs.length, 'accueil : et à son onglet', some(tabs));
  const sugg = E.withLang('en', () => E.intentSuggest('transl'));
  check(sugg.length > 0 && /^Translate/.test(sugg[0].text), 'accueil : « transl » propose des phrases anglaises');
}

/* ---------- 4. La ligne de commande et le service ---------- */
check(
  (() => {
    const options = l => [...new Set(E.withLang(l, help).match(/--[a-z][\w-]*|PASSERELLE_\w+/g))].sort().join();
    return options('fr') === options('en');
  })(),
  'aide : les deux langues citent les mêmes options'
);
const TMP = mkdtempSync(join(tmpdir(), 'passerelle-langues-'));
const CJS = join(TMP, 'passerelle.cjs');
const { bundleServer } = await import('../../scripts/bundle.mjs');
await bundleServer({ outfile: CJS });
writeFileSync(join(TMP, 'passerelle.html'), '<!DOCTYPE html><title>Passerelle</title>');
const env = extra =>
  Object.assign({}, process.env, { LC_ALL: '', LC_MESSAGES: '', LANG: 'C.UTF-8', PASSERELLE_LANG: '' }, extra);
const cli = (args, extra) =>
  spawnSync(process.execPath, [CJS, ...args], { encoding: 'utf8', env: env(extra), cwd: TMP });
writeFileSync(join(TMP, 'q.json'), '{"query":{"match":{"message":"timeout"}}}');
check(/Traduit par Passerelle/.test(cli(['dsl2sql', 'q.json']).stdout), 'commande : le français par défaut');
check(/Translated by Passerelle/.test(cli(['dsl2sql', 'q.json', '--lang', 'en']).stdout), 'commande : --lang en');
check(
  /Translated by Passerelle/.test(cli(['--lang=en', 'dsl2sql', 'q.json']).stdout),
  'commande : --lang=en, avant la commande aussi'
);
check(
  /Translated by Passerelle/.test(cli(['dsl2sql', 'q.json'], { PASSERELLE_LANG: 'en' }).stdout),
  'commande : PASSERELLE_LANG'
);
check(
  /Translated by Passerelle/.test(cli(['dsl2sql', 'q.json'], { LANG: 'en_US.UTF-8' }).stdout),
  'commande : la langue du système'
);
check(
  /Traduit par Passerelle/.test(cli(['dsl2sql', 'q.json', '--lang', 'fr'], { LANG: 'en_US.UTF-8' }).stdout),
  'commande : --lang fr l’emporte'
);
{
  const r = cli(['dsl2sql', 'q.json', '--lang', 'de']);
  check(
    r.status === 1 && /--lang attend fr ou en, pas « de »/.test(r.stderr),
    'commande : une autre langue est refusée',
    r.stderr
  );
  const u = cli(['dsl2sql', 'absent.json', '--lang', 'en']);
  check(u.status === 1 && /passerelle: not found/.test(u.stderr), 'commande : les erreurs aussi', u.stderr);
}
{
  const port = 18000 + (process.pid % 2000);
  const child = spawn(process.execPath, [CJS, 'serve', '--listen', `127.0.0.1:${port}`], {
    env: env(),
    cwd: TMP,
    stdio: 'ignore'
  });
  const url = `http://127.0.0.1:${port}`;
  try {
    for (let i = 0; i < 100; i++) {
      if (
        await fetch(`${url}/healthz`).then(
          r => r.ok,
          () => false
        )
      )
        break;
      await new Promise(r => setTimeout(r, 100));
    }
    const ask = async (path, headers = {}, body = '{"query":{"match":{"message":"timeout"}}}') => {
      const r = await fetch(`${url}${path}`, { method: 'POST', body, headers });
      return { lang: r.headers.get('content-language'), json: await r.json() };
    };
    const title = r => r.json.notes.find(n => n.id === 'TEXT_TOKENS').title;
    const en = await ask('/v1/translate/dsl', { 'accept-language': 'en-US,en;q=0.9,fr;q=0.5' });
    const fr = await ask('/v1/translate/dsl', { 'accept-language': 'fr-FR,en;q=0.5' });
    const none = await ask('/v1/translate/dsl', { 'accept-language': '*' });
    const forced = await ask('/v1/translate/dsl?lang=en', { 'accept-language': 'fr' });
    check(en.lang === 'en' && title(en) === 'Full-text search by tokens', 'API : Accept-Language: en');
    check(fr.lang === 'fr' && title(fr) === 'Recherche plein texte par tokens', 'API : Accept-Language: fr');
    check(none.lang === 'fr', 'API : sans préférence, la langue du service');
    check(forced.lang === 'en' && title(forced) === title(en), 'API : ?lang=en l’emporte');
    check(en.json.sql === fr.json.sql && en.json.verdict === fr.json.verdict, 'API : même SQL, même verdict');
    // Deux langues en même temps, petits et gros corps (les gros sont calculés dans un processus à part)
    const big = JSON.stringify({
      query: {
        bool: { should: Array.from({ length: 9000 }, (_, i) => ({ match: { message: `mot${i} ${'x'.repeat(40)}` } })) }
      }
    });
    const mixed = await Promise.all(
      Array.from({ length: 24 }, (_, i) => {
        const l = i % 2 ? 'en' : 'fr';
        return ask('/v1/translate/dsl', { 'accept-language': l }, i % 6 < 2 ? big : undefined).then(r => ({ l, r }));
      })
    );
    const crossed = mixed.filter(({ l, r }) => r.lang !== l || title(r) !== (l === 'en' ? title(en) : title(fr)));
    check(
      !crossed.length,
      'API : des requêtes simultanées gardent chacune leur langue',
      `${crossed.length} mélangées sur ${mixed.length}`
    );
    const bad = await fetch(`${url}/v1/translate/dsl`, { headers: { 'accept-language': 'en' } }).then(r => r.json());
    check(bad.error === 'method not allowed', 'API : les erreurs aussi', bad.error);
  } finally {
    child.kill();
  }
}
rmSync(TMP, { recursive: true, force: true });

process.stdout.write(failures ? `\n${failures} échec(s)\n` : '\nLangues : tout est conforme\n');
process.exit(failures ? 1 : 0);
