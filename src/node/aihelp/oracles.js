/*
 * Passerelle — AI help : les épreuves d’une proposition, de la moins chère à la plus probante.
 *
 *   Garde        règles du moteur (aihGuard), avant toute compilation
 *   Compilation  SQL : clickhouse local, tables vides créées depuis le schéma de Passerelle, EXPLAIN PLAN — jamais le
 *                ClickHouse de production ; VRL : vector validate
 *   Exécution    SQL : clickhouse local sur un jeu synthétique tiré des types (generateRandom, graine fixe)
 *   Banc         comparaison avec Elasticsearch (verify) : pas encore jouée par AI help (voir le CHANGELOG)
 *
 * Chaque épreuve rend { step, status: ok|err|skip, detail } ; une erreur est rendue au modèle pour l’essai suivant.
 * clickhouse local est un processus fils (execFile, sans interpréteur de commandes), avec délai et limite de sortie.
 */
import { execFile } from 'node:child_process';
import { aihGuard, AIH_SLOTS, chIdent, toYAML } from '../../engine/index.js';
import { opsWithSpan } from '../ops.js';
import { validateVector } from '../vector.js';
import { fr, lazy } from '../../i18n/index.js';

/* ---------- clickhouse local ---------- */
// PASSERELLE_CLICKHOUSE_LOCAL (ou CLICKHOUSE_LOCAL, comme les bancs du dépôt) : « /chemin/clickhouse local »
function chLocalCommand() {
  const raw = process.env.PASSERELLE_CLICKHOUSE_LOCAL || process.env.CLICKHOUSE_LOCAL || '';
  if (!raw.trim()) return null;
  const parts = raw.trim().split(/\s+/);
  return { bin: parts[0], args: parts.slice(1) };
}
function chLocal(sql, timeoutMs) {
  const cmd = chLocalCommand();
  return new Promise(resolve => {
    execFile(
      cmd.bin,
      cmd.args.concat(['--multiquery', '--max_execution_time', '10', '--query', sql]),
      { timeout: timeoutMs || 20000, maxBuffer: 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        if (err && err.code === 'ENOENT')
          return resolve({ ok: false, missing: true, error: fr`binaire introuvable : ${cmd.bin}` });
        if (err && err.killed) return resolve({ ok: false, error: fr`délai dépassé` });
        const msg = String(stderr || '').trim();
        resolve(err ? { ok: false, error: firstError(msg || err.message) } : { ok: true, out: String(stdout) });
      }
    );
  });
}
const firstError = msg =>
  String(msg)
    .split('\n')
    .map(l => l.trim())
    .find(l => /Code: \d+|Exception|Error/i.test(l))
    ?.replace(/\(version [^)]*\)/, '')
    .slice(0, 400) || String(msg).slice(0, 400);

// Tables vides depuis le schéma de Passerelle (clickhouse.columns) ; sans schéma, la compilation ne prouve rien
function ddlFor(table, columns) {
  const cols = Object.entries(columns || {});
  if (!table || !cols.length) return null;
  const [db, name] = String(table).includes('.') ? String(table).split('.') : ['default', table];
  return {
    ddl: `CREATE DATABASE IF NOT EXISTS ${chIdent(db)};\nCREATE TABLE ${chIdent(db)}.${chIdent(name)} (${cols.map(([c, t]) => `${chIdent(c)} ${t}`).join(', ')}) ENGINE = Memory;`,
    structure: cols.map(([c, t]) => `${chIdent(c)} ${t}`).join(', '),
    full: `${chIdent(db)}.${chIdent(name)}`
  };
}
// Paramètres de modèle restés dans le SQL ({time_from:String}…) : une valeur neutre par type, pour l’épreuve seulement
const neutral = sql =>
  String(sql).replace(/\{[A-Za-z_]\w*:([A-Za-z0-9_()]+)\}/g, (m, t) =>
    /String/.test(t) ? "''" : /Date/.test(t) ? 'now()' : /Int|Float|Decimal/.test(t) ? '0' : 'NULL'
  );
// Les autres trous du même texte, neutralisés pour l’épreuve : leur arrêt (throwIf) ne doit pas masquer celle-ci
export function aihNeutralize(text, holes, keep) {
  let out = String(text);
  for (const h of holes || []) {
    if (!h.marker || h.id === keep) continue;
    if (h.slot === 'ch.bool') out = out.split(h.marker).join('1');
    else if (h.slot !== 'ch.statement') out = out.split(h.marker).join('NULL');
  }
  return out;
}
// Instructions d’un texte SQL rendu par le moteur : « -- titre\nSQL; » séparées par une ligne vide
const statements = sql =>
  String(sql)
    .split(/;\s*\n\n(?=--)/)
    .map(s => s.replace(/;\s*$/, '').trim())
    .filter(s => s && !/throwIf\(1, 'Passerelle ?: /.test(s));

/* ---------- Les épreuves ---------- */
export function aihOracleGuard(hole, code) {
  const g = aihGuard(hole.slot, code, { columns: hole.context && hole.context.columns, cte: 'base' });
  return { step: 'guard', status: g.ok ? 'ok' : 'err', detail: g.ok ? fr`règles respectées` : g.errors.join(fr` ; `) };
}
/*
 * Compilation et exécution d’une proposition SQL. applied : le texte de la traduction où la proposition a remplacé le
 * marqueur (null pour un trou sans marqueur : la proposition seule, sur la CTE base). Rend [compile, execute].
 */
export async function aihOracleSql(hole, code, applied, holes) {
  const cmd = chLocalCommand();
  const skip = why => [
    { step: 'compile', status: 'skip', detail: why },
    { step: 'execute', status: 'skip', detail: why }
  ];
  if (!cmd) return skip(fr`clickhouse local non disponible (PASSERELLE_CLICKHOUSE_LOCAL) : seule la garde a jugé`);
  const ctx = hole.context || {};
  // Un type de colonne : une table d’essai qui le porte
  if (hole.slot === 'ch.type') {
    const t = await chLocal(
      `CREATE TABLE aih_essai (c ${code}) ENGINE = Memory; INSERT INTO aih_essai SELECT * FROM generateRandom('c ${String(code).replace(/'/g, "\\'")}', 7, 16, 3) LIMIT 50;`
    );
    if (t.missing) return skip(t.error);
    return [
      t.ok
        ? { step: 'compile', status: 'ok', detail: fr`clickhouse local : table d’essai créée` }
        : { step: 'compile', status: 'err', detail: t.error },
      t.ok
        ? { step: 'execute', status: 'ok', detail: fr`valeurs synthétiques insérées` }
        : { step: 'execute', status: 'skip', detail: fr`compilation en échec` }
    ];
  }
  const d = ddlFor(ctx.table, ctx.columns);
  if (!d) return skip(fr`schéma de la table inconnu (clickhouse.columns) : rien à compiler contre`);
  let list;
  if (applied) list = statements(neutral(aihNeutralize(applied, holes, hole.id)));
  else
    list = [
      neutral(
        hole.slot === 'ch.statement'
          ? `WITH base AS (SELECT * FROM ${d.full}) ${code}`
          : `SELECT ${hole.slot === 'ch.agg' ? code : `count() FROM ${d.full} WHERE ${code}`}${hole.slot === 'ch.agg' ? ` FROM ${d.full}` : ''}`
      )
    ];
  if (!list.length) return skip(fr`aucune instruction à éprouver`);
  // Un span par épreuve (traces OpenTelemetry), sans le SQL : l’emplacement, l’étape et l’issue
  const attrs = step => ({
    'passerelle.ai_help.step': step,
    'passerelle.ai_help.slot': hole.slot,
    'db.system': 'clickhouse'
  });
  const plan = await opsWithSpan('ai_help.compile', 1, attrs('compile'), () =>
    chLocal(`${d.ddl}\n${list.map(s => `EXPLAIN PLAN ${s};`).join('\n')}`)
  );
  if (plan.missing) return skip(plan.error);
  if (!plan.ok)
    return [
      { step: 'compile', status: 'err', detail: plan.error },
      { step: 'execute', status: 'skip', detail: fr`compilation en échec` }
    ];
  const compile = {
    step: 'compile',
    status: 'ok',
    detail: fr`clickhouse local : ${list.length} instruction${list.length > 1 ? 's' : ''}, tables vides`
  };
  const run = await opsWithSpan('ai_help.execute', 1, attrs('execute'), () =>
    chLocal(
      `${d.ddl}\nINSERT INTO ${d.full} SELECT * FROM generateRandom('${d.structure.replace(/'/g, "\\'")}', 7, 16, 3) LIMIT 200;\n${list.map(s => `SELECT count() FROM (${s});`).join('\n')}`
    )
  );
  return [
    compile,
    run.ok
      ? { step: 'execute', status: 'ok', detail: fr`jeu synthétique de 200 lignes tiré des types, sans erreur` }
      : { step: 'execute', status: 'err', detail: run.error }
  ];
}
// Compilation d’une proposition VRL : la configuration où elle a pris la place du commentaire, jugée par vector validate
export async function aihOracleVrl(hole, applied, config) {
  if (!applied)
    return [{ step: 'compile', status: 'skip', detail: fr`proposition sans marqueur dans la configuration` }];
  try {
    const text = config ? `${toYAML(config)}\n` : applied;
    const v = await validateVector(text, 'yaml');
    return [
      v.valid
        ? { step: 'compile', status: 'ok', detail: 'vector validate' }
        : { step: 'compile', status: 'err', detail: firstError(v.output || fr`refusée par Vector`) },
      {
        step: 'execute',
        status: 'skip',
        detail: fr`rejeu d’un échantillon : passerelle assist --sample, ou verify pipelines`
      }
    ];
  } catch (e) {
    return [
      { step: 'compile', status: 'skip', detail: fr`Vector non disponible (${e.message})` },
      { step: 'execute', status: 'skip', detail: fr`Vector non disponible` }
    ];
  }
}
export const AIH_BENCH_SKIP = lazy(() => ({
  step: 'replay',
  status: 'skip',
  detail: fr`banc Elasticsearch / ClickHouse : pas encore joué par AI help`
}));
export const aihLang = slot => (AIH_SLOTS[slot] || {}).lang || 'sql';

/*
 * Évaluation : une proposition (déjà reliée à ses valeurs) contre la traduction du moteur, pour un trou synthétique
 * (ch.bool). Les deux conditions sont jugées ligne à ligne sur un jeu synthétique tiré des types, enrichi des valeurs
 * citées par la source (sans elles, une égalité serait fausse partout, des deux côtés). Rend
 * { state: confirmée|différente|non comparée, detail }.
 */
export async function aihCompareSql(hole, proposal, expected, literals) {
  const ctx = hole.context || {};
  const norm = x =>
    String(x)
      .replace(/\s+/g, ' ')
      .replace(/^\((.*)\)$/, '$1')
      .trim();
  if (norm(proposal) === norm(expected)) return { state: 'confirmée', detail: fr`même SQL que le moteur` };
  const cmd = chLocalCommand();
  const d = ddlFor(ctx.table, ctx.columns);
  if (!cmd || !d || hole.slot !== 'ch.bool')
    return {
      state: 'non comparée',
      detail: !cmd ? fr`clickhouse local non disponible` : !d ? fr`schéma inconnu` : `emplacement ${hole.slot}`
    };
  const cols = Object.entries(ctx.columns);
  const str = cols.filter(([, t]) => /String/.test(t)).map(([c]) => c);
  const num = cols.filter(([, t]) => /Int|Float|Decimal/.test(t) && !/Array/.test(t)).map(([c]) => c);
  const q = v => `'${String(v).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  const rows = [];
  for (const v of (literals || []).slice(0, 12)) {
    if (typeof v === 'number' || /^-?\d+(\.\d+)?$/.test(String(v)))
      for (const c of num)
        for (const n of [Number(v) - 1, Number(v), Number(v) + 1]) rows.push(`(${chIdent(c)}) VALUES (${n})`);
    else for (const c of str) rows.push(`(${chIdent(c)}) VALUES (${q(v)})`);
  }
  const sql = [
    d.ddl,
    `INSERT INTO ${d.full} SELECT * FROM generateRandom('${d.structure.replace(/'/g, "\\'")}', 7, 16, 3) LIMIT 300;`,
    ...rows.slice(0, 400).map(r => `INSERT INTO ${d.full} ${r};`),
    `SELECT count(), countIf(ifNull(toUInt8(${expected}), 2) != ifNull(toUInt8(${proposal}), 2)) FROM ${d.full} FORMAT TSV;`
  ].join('\n');
  const r = await opsWithSpan(
    'ai_help.bench',
    1,
    { 'passerelle.ai_help.step': 'bench', 'db.system': 'clickhouse' },
    () => chLocal(sql)
  );
  if (!r.ok) return { state: 'non comparée', detail: r.error };
  const [n, diff] = r.out.trim().split('\n').pop().split('\t').map(Number);
  return diff === 0
    ? { state: 'confirmée', detail: fr`même résultat que le moteur sur ${n} lignes synthétiques` }
    : { state: 'différente', detail: fr`${diff} ligne(s) sur ${n} jugées autrement que par le moteur` };
}
