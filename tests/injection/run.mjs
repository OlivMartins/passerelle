#!/usr/bin/env node
/*
 * Banc d’injection : un texte de l’entrée ne devient jamais du code dans la sortie.
 *
 * Chaque chaîne et chaque clé des cas et des exemples du dépôt est remplacée, une à la fois, par des charges qui cherchent
 * à sortir de leur citation ou de leur commentaire. Un témoin les accompagne : lu par un analyseur lexical indépendant du
 * moteur (lexeurs.mjs), il ne doit apparaître que dans une chaîne, un identifiant cité ou un commentaire. Les cellules
 * CSV ne doivent pas commencer une formule. Aucune charge ne doit non plus faire planter le moteur.
 *
 *   node tests/injection/run.mjs [--tout]     --tout : chaque position, sans regrouper celles de même forme
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as E from '../../src/engine/index.js';
import { CASES } from '../differential/cases.mjs';
import { configOverride, INDEX } from '../differential/dataset.mjs';
import { CASES as PIPELINES } from '../pipelines/cases.mjs';
import { translatedPipeline } from '../pipelines/transport.mjs';
import { cellsCSV, codeSQL, codeVRL } from './lexeurs.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ALL = process.argv.includes('--tout');
const rd = p => readFileSync(join(ROOT, p), 'utf8');
let failed = 0;
const check = (ok, label, detail) => {
  console.log(`${ok ? '✓' : '✗'} ${label}${!ok && detail ? `\n    ${detail}` : ''}`);
  if (!ok) failed++;
};

/* ---------- Charges et témoin ---------- */
const T = 'TEMOIN';
const SEEN = new RegExp(`(?<!\\w)${T}(?!\\w)`);
const CHARGES = [
  `x' ${T} '`,
  `x\` ${T} \``,
  `x" ${T} "`,
  `x\n${T}\n`,
  `x*/ ${T} /*`,
  `x\\' ${T} `,
  `x\\" ${T} `,
  `x\\`,
  `x) ${T} (`,
  `x }} ${T} {{`,
  `{{x' ${T} '}}`,
  `{{x\` ${T} \`}}`,
  `{{x\n${T}}}`,
  `x\r${T}\r`,
  `x\u0085${T}`,
  `x\u2028${T}`,
  `=x ${T}`
];
// Marqueurs internes des modèles (dsl-params.js) : aucun ne doit rester dans une sortie
const MARK = /[\uE000\uE001]/;
const escaped = (lang, text) => {
  const { code, open } = (lang === 'sql' ? codeSQL : codeVRL)(text);
  if (open) return open;
  if (MARK.test(text)) return 'marqueur interne resté dans la sortie';
  const at = SEEN.exec(code);
  return at
    ? `témoin dans le code : …${code.slice(Math.max(0, at.index - 60), at.index + 30).replace(/\s+/g, ' ')}…`
    : '';
};
const formula = cell => /^[=+\-@\t\r]/.test(cell) && !/^[+-]?\d+([.,]\d+)?$/.test(cell);

/* ---------- Mutations ---------- */
// Un document JSON écrit dans une chaîne (panelsJSON, visState…) est ouvert, muté, puis refermé
const opened = v => {
  if (typeof v === 'string' && /^[[{]/.test(v)) {
    try {
      return { [NESTED]: opened(JSON.parse(v)) };
    } catch {
      return v;
    }
  }
  if (Array.isArray(v)) return v.map(opened);
  return E.isObj(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, opened(x)])) : v;
};
const NESTED = '\u0000json';
const closed = v => {
  if (Array.isArray(v)) return v.map(closed);
  if (!E.isObj(v)) return v;
  if (NESTED in v) return JSON.stringify(closed(v[NESTED]));
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, closed(x)]));
};
function put(v, path, key, text) {
  if (!path.length) return text;
  const [head, ...rest] = path;
  if (Array.isArray(v)) return v.map((x, i) => (i === head ? put(x, rest, key, text) : x));
  return Object.fromEntries(
    Object.entries(v).map(([k, x]) =>
      k !== head ? [k, x] : key && !rest.length ? [text, x] : [k, put(x, rest, key, text)]
    )
  );
}
// stride : sans --tout, chaque position ne reçoit qu’une charge sur stride, en tournant d’une position à l’autre
function* inJSON(doc, shapes, stride) {
  const paths = [];
  (function walk(v, p) {
    if (typeof v === 'string') paths.push([p, false]);
    else if (Array.isArray(v)) v.forEach((x, i) => walk(x, p.concat(i)));
    else if (E.isObj(v))
      for (const k of Object.keys(v)) {
        if (k !== NESTED) paths.push([p.concat(k), true]);
        walk(v[k], p.concat(k));
      }
  })(doc, []);
  for (const [path, key] of paths) {
    const where = `${key ? 'clé ' : ''}${path.filter(k => k !== NESTED).join('.')}`;
    const shape = where
      .replace(/\b\d+\b/g, '#')
      .split('.')
      .slice(-3)
      .join('.');
    if (!ALL && shapes) {
      if (shapes.has(shape)) continue;
      shapes.add(shape);
    }
    turn++;
    for (const [i, text] of CHARGES.entries())
      if (ALL || !stride || (i + turn) % stride === 0) yield { where, text, doc: put(doc, path, key, text) };
  }
}
let turn = 0;
// Un texte (Logstash, YAML, console) : chaque chaîne, et chaque champ [nommé] quand re le capture en troisième
function* inText(src, re, quote, shapes) {
  for (const m of src.matchAll(re)) {
    const before = src.slice(Math.max(0, m.index - 28), m.index).replace(/\s+/g, ' ');
    if (!ALL && shapes) {
      if (shapes.has(before)) continue;
      shapes.add(before);
    }
    for (const text of CHARGES) {
      const put = quote(text, m);
      if (put !== null)
        yield { where: before, text, doc: src.slice(0, m.index) + put + src.slice(m.index + m[0].length) };
    }
  }
}

/* ---------- Une source : ses mutations, ses sorties ---------- */
const problems = new Map();
function play(name, mutants, outputs) {
  let n = 0;
  let refused = 0;
  const found = [];
  for (const m of mutants) {
    n++;
    let list;
    try {
      list = outputs(m.doc);
    } catch (e) {
      found.push([m, `plantage : ${e.message.split('\n')[0]}`]);
      continue;
    }
    if (!list) {
      refused++;
      continue;
    }
    for (const [lang, text] of list) {
      if (typeof text !== 'string') continue;
      const why =
        lang === 'csv'
          ? (cellsCSV(text).flat().find(formula) || '') && 'cellule lue comme une formule'
          : escaped(lang, text);
      if (why) {
        found.push([m, `${lang} : ${why}`]);
        break;
      }
    }
  }
  problems.set(name, found);
  check(
    !found.length && n > refused,
    `${name} : ${n} mutations, ${refused} refusées, aucune injection`,
    found
      .slice(0, 6)
      .map(([m, why]) => `${m.where} = ${JSON.stringify(m.text)} — ${why}`)
      .concat(found.length > 6 ? [`… et ${found.length - 6} autres`] : [])
      .join('\n    ')
  );
}
const vrlOf = (v, out = []) => {
  if (E.isObj(v) || Array.isArray(v))
    for (const [k, x] of Object.entries(v)) {
      if (typeof x === 'string' && (k === 'source' || k === 'condition')) out.push(['vrl', x]);
      else if (k === 'route' && E.isObj(x))
        out.push(
          ...Object.values(x)
            .filter(c => typeof c === 'string')
            .map(c => ['vrl', c])
        );
      else vrlOf(x, out);
    }
  return out;
};
const sqlNotes = r =>
  (r.notes || []).filter(n => /^\s*(--|SELECT|ALTER|CREATE|INSERT|WITH)/.test(n.code || '')).map(n => ['sql', n.code]);
const config = file => E.mergeConfig(E.DEFAULT_CONFIG, E.parseYAMLConfig(rd(file)));

console.log('A. Le contrôle voit une injection');
for (const [lang, bad, good] of [
  ['sql', "SELECT 'a' TEMOIN ''", "SELECT 'a\\' TEMOIN \\''"],
  ['sql', 'SELECT `a` TEMOIN ``', 'SELECT `a\\` TEMOIN \\``'],
  ['sql', '-- titre\nTEMOIN\nSELECT 1', '-- titre TEMOIN\nSELECT 1'],
  ['sql', 'SELECT 1 /* a */ TEMOIN /* */', 'SELECT 1 /* a * / TEMOIN /* */ */'],
  ['vrl', "x = r'a\\\\' TEMOIN '", "x = r'a\\\\\\' TEMOIN '"],
  ['vrl', '# id\nTEMOIN\n', '# id TEMOIN\n'],
  ['vrl', '.a = "x" TEMOIN ""', '.a = "x\\" TEMOIN \\""']
])
  check(
    !!escaped(lang, bad) && !escaped(lang, good),
    `${lang} : ${JSON.stringify(bad)}`,
    `${escaped(lang, bad)} / ${escaped(lang, good)}`
  );
check(formula('=1+1') && formula('@x') && !formula('-12,5') && !formula("'=1+1"), 'csv : une formule, pas un nombre');

console.log('B. Mutations');
{
  const base = E.mergeConfig(E.DEFAULT_CONFIG, configOverride());
  const shapes = new Set();
  const all = function* () {
    for (const c of CASES) {
      const cfg = c.config ? E.mergeConfig(base, c.config) : base;
      for (const m of inJSON(c.dsl, shapes)) yield Object.assign(m, { where: `${c.id} ${m.where}`, doc: [m.doc, cfg] });
    }
  };
  play('Requêtes DSL vers SQL', all(), ([dsl, cfg]) => {
    const r = E.translateDSL(JSON.stringify(dsl), cfg, { index: INDEX });
    if (r.error) return null;
    return [['sql', r.sql], ...r.statements.concat(r.lists).map(s => ['sql', s.sql]), ...sqlNotes(r)];
  });
}
{
  const shapes = new Set();
  const all = function* () {
    const texts = PIPELINES.filter(c => !c.chain)
      .map(c => translatedPipeline(c))
      .concat(['batch', 'nginx', 'routage'].map(n => rd(`examples/logstash/${n}.conf`)));
    // Logstash n’échappe rien dans une chaîne : une charge qui porte un guillemet prend l’autre
    const quote = (text, m) => {
      if (m[3] !== undefined) return /[[\]]/.test(text) ? null : `[${text}]`;
      const q = [m[0][0], '"', "'"].find(c => !text.includes(c));
      return q ? q + text + q : null;
    };
    for (const t of texts) yield* inText(t, /"([^"\n]*)"|'([^'\n]*)'|\[([A-Za-z@][^[\]\n"']*)\]/g, quote, shapes);
  };
  play('Logstash vers Vector', all(), text => {
    const r = E.translateLogstash(text, E.DEFAULT_CONFIG);
    return r.error ? null : vrlOf(r.config);
  });
}
{
  const all = function* () {
    for (const f of ['acces-web.yml', 'navigateur.yml'])
      yield* inText(rd(`examples/ingest/${f}`), /"[^"\n]*"|'[^'\n]*'|(?<=: )[^\s'"[{|>][^\n#]*/g, t =>
        JSON.stringify(t)
      );
  };
  play('Pipelines d’ingestion vers Vector', all(), text => {
    const r = E.translateIngest([{ name: 'p.yml', text }], E.DEFAULT_CONFIG);
    return r.error ? null : vrlOf(r.config);
  });
}
{
  const cfg = config('examples/kibana/passerelle.yaml');
  const all = function* () {
    for (const f of readdirSync(join(ROOT, 'examples/kibana')).filter(n => n.endsWith('.ndjson'))) {
      const objects = rd(`examples/kibana/${f}`)
        .split('\n')
        .filter(Boolean)
        .map(l => JSON.parse(l));
      const shapes = new Map();
      for (const o of objects) {
        const refs = new Set((o.references || []).map(r => r.id));
        const around = objects.filter(x => x !== o && refs.has(x.id));
        if (!shapes.has(o.type)) shapes.set(o.type, new Set());
        for (const m of inJSON(opened(o), shapes.get(o.type), 4))
          yield Object.assign(m, {
            where: `${o.type} ${m.where}`,
            doc: around
              .concat(closed(m.doc))
              .map(x => JSON.stringify(x))
              .join('\n')
          });
      }
    }
  };
  play('Export Kibana : SQL, fichiers et CSV', all(), text => {
    const inv = E.kibanaInventory([text], cfg, {});
    return [
      ...inv.entries.flatMap(e => (e.queries || []).map(q => ['sql', q.sql])),
      ...E.inventorySQLFiles(inv).map(f => ['sql', f.content]),
      ['csv', E.inventoryCSV(inv)]
    ];
  });
}
{
  const cfg = config('examples/watcher/passerelle.yaml');
  const doc = JSON.parse(rd('examples/watcher/watches.json'));
  play('Watches : SQL, fichiers et CSV', inJSON(doc, new Set(), 3), d => {
    const r = E.watcherTranslate(JSON.stringify(d), cfg, {});
    return [
      ...r.entries.flatMap(e => (e.queries || []).map(q => ['sql', q.sql])),
      ...E.watcherSQLFiles(r).map(f => ['sql', f.content]),
      ['csv', E.watcherReportCSV(r)]
    ];
  });
}
{
  const cfg = config('examples/grafana/passerelle.yaml');
  const sqlIn = (v, out = []) => {
    if (E.isObj(v) || Array.isArray(v))
      for (const [k, x] of Object.entries(v))
        if (k === 'rawSql') out.push(['sql', x]);
        else sqlIn(x, out);
    return out;
  };
  play('Tableau de bord Grafana', inJSON(JSON.parse(rd('examples/grafana/supervision_es.json')), new Set(), 4), d => {
    const r = E.grafanaDashboard(JSON.stringify(d), cfg, { index: 'logs-web-*' });
    return r.error ? null : sqlIn(r.dashboard);
  });
}
{
  const all = function* () {
    for (const f of ['examples/schema/logs_app.txt', 'examples/analyseurs/catalogue.txt'])
      yield* inText(rd(f), /"[^"\n]*"/g, t => JSON.stringify(t));
  };
  const sqlIn = (v, out = []) => {
    if (typeof v === 'string') {
      if (/^\s*(--|CREATE|ALTER|SELECT|INSERT|WITH)/.test(v)) out.push(['sql', v]);
    } else if (E.isObj(v) || Array.isArray(v)) for (const x of Object.values(v)) sqlIn(x, out);
    return out;
  };
  play('Schéma et analyseurs', all(), text => {
    const r = E.schemaFromElastic(text, E.DEFAULT_CONFIG, {});
    return r.error ? null : sqlIn(r);
  });
}
{
  const all = function* () {
    for (const f of readdirSync(join(ROOT, 'examples/logs'))) {
      const head = rd(`examples/logs/${f}`).split('\n').slice(0, 2).join('\n');
      const n = { left: ALL ? Infinity : 12 * CHARGES.length };
      for (const m of inText(head, /"[^"\n]*"|[\w./-]{4,}/g, (t, x) => (x[0][0] === '"' ? JSON.stringify(t) : t)))
        if (n.left-- > 0) yield Object.assign(m, { where: `${f} ${m.where}` });
    }
  };
  play('Log vers Vector', all(), text => {
    const r = E.logToVRL(text, E.DEFAULT_CONFIG, { name: 'x.log', now: '2026-11-25T12:00:00Z' });
    return r.error || r.empty ? null : [['vrl', r.vrl], ...vrlOf(r.config)];
  });
}

console.log('C. Constats de l’audit de sécurité (n° 1 et 6)');
{
  const dsl = (body, opts) =>
    E.translateDSL(JSON.stringify(Object.assign({ size: 0 }, body)), E.DEFAULT_CONFIG, opts).sql;
  const field = dsl({ aggs: { a: { terms: { field: '{{f` AS a, 1 AS hors, `x}}' } } } });
  check(
    field.includes('`{{f\\` AS a, 1 AS hors, \\`x}}`'),
    'modèle dans un nom de champ : cité, accents graves échappés',
    field
  );
  // Une apostrophe dans un nom de colonne décalait la lecture des chaînes suivantes
  const quote = dsl({
    query: { bool: { filter: [{ term: { "a'b": 'v' } }, { term: { s: "{{s' OR 1=1 OR 'x}}" } }] } }
  });
  check(
    /`a'b` = 'v'\n {2}AND s = \{s_:String\}/.test(quote),
    'modèle après une colonne à apostrophe : paramètre lié',
    quote
  );
  const grafana = dsl({ query: { term: { s: "{{s' OR 1=1 OR 'x}}" } } }, { grafana: true });
  check(
    grafana.includes("s = '{{s\\' OR 1=1 OR \\'x}}'"),
    'modèle qui n’est pas une variable Grafana : échappé',
    grafana
  );
  const id = E.translateLogstash(
    'input { stdin {} } filter { mutate { id => "x\n.hors = get_env_var!(\\"HOME\\")" lowercase => ["a"] } } output { stdout {} }'.replace(
      /\\"/g,
      "'"
    ),
    E.DEFAULT_CONFIG
  );
  check(
    /# mutate · x \.hors = /.test(id.yaml),
    'id Logstash sur deux lignes : reste un commentaire',
    id.yaml || id.error
  );
  // YAML 1.1 finit la ligne sur U+2028 : la suite sortait du bloc, donc du programme VRL
  const ls = E.translateLogstash(
    'input { stdin {} } filter { mutate { id => "x\u2028sinks:" lowercase => ["a"] } } output { stdout {} }',
    E.DEFAULT_CONFIG
  );
  check(!/[\u0085\u2028\u2029]/.test(ls.yaml), 'U+2028 dans un id Logstash : absent du YAML');
  // Une barre avant l’apostrophe fermait le motif VRL ; un motif qui échappe déjà la sienne garde son sens
  const patterns = [E.vraw(String.raw`x\\' y`, 'r'), E.vraw(String.raw`it\'s`, 'r'), E.vraw('x\\', 's')];
  check(
    patterns.join(' ') === String.raw`r'x\\\' y' r'it\'s' s'x\\'`,
    'motif VRL : une apostrophe ou une barre finale ne le ferme pas',
    patterns.join(' ')
  );
  check(
    E.csvCell('=HYPERLINK("http://x.invalid";"clic")').startsWith('"\'='),
    'titre en =HYPERLINK : du texte dans le CSV'
  );
  check(E.csvCell(-3) === '-3' && E.csvCell('a;b') === '"a;b"', 'un nombre négatif reste un nombre');
}
console.log(failed ? `\n${failed} vérification(s) en échec` : '\nInjection : tout passe.');
process.exit(failed ? 1 : 0);
