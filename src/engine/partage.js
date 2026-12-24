/*
 * Passerelle — moteur : rapport sans données.
 *
 * Ce qu’il faut pour corriger une traduction de loin : la forme de la requête, les types des colonnes qu’elle lit, le
 * verdict, les remarques, l’écart constaté et le temps passé. Rien d’autre : ni nom, ni valeur, ni titre, ni adresse de
 * serveur. Les requêtes passent par masque.js ; un texte affiché n’y laisse que les mots de Passerelle (withoutValues) ; un
 * message d’erreur, que son code et les mots d’une liste publique.
 *
 *   shareQuery(q, cfg, mask)   une requête { dsl } ou { esql, filter, vars }, avec sa vue Kibana : { query, table }
 *   shareReport(rep, cfg)      le rapport entier, à écrire en JSON
 *   scripts/partage.mjs        relit un rapport reçu et retraduit ses requêtes
 */
import { ECS_ARRAYS, isObj, tableConfig } from './base.js';
import { resolveTable } from './dsl.js';
import { Mask, publicWord, sieve } from './masque.js';
import { fr, withoutValues } from '../i18n/index.js';

export const SHARE_FORMAT = 'passerelle-partage/1';

/* ---------- Messages d’erreur ---------- */
const list = s => new Set(s.split(/\s+/).filter(Boolean));
// Mots des messages de ClickHouse et d’Elasticsearch : ceux qui disent la cause, jamais un nom
const ERROR_WORDS = list(`
  a an and any are argument arguments array as at be because been between bucket by cannot cast code column columns compare
  comparison constant convert create data date different does doesn elements empty equal error exceeded exception execution
  expected expression failed few field fielddata fields find first for format from function functions get got greater group
  has have identifier identifiers if illegal implicit in incorrect index integer into invalid is it large least length less
  limit literal long lower many matching maximum memory method missing more must name negative no non not nested null number
  of on one only operation or order out over parameter parameters parse parsing prefix query range read reason requires
  resolve result returned row rows script second setting settings shard shards should size some sort string subquery support
  supported syntax table text than that the there this time timeout to too type types under unknown unsupported use used
  using value values was when while window with within without wrong zero division overflow aggregation aggregations
  all disabled default optimised optimized operations keyword instead set true loading uninverting compile runtime
  accumulator aggregate aggregator buckets max open readonly mode modify access denied privileges necessary grant
  authentication required connection refused reset closed host resolve
  equals notEquals greaterOrEquals lessOrEquals plus minus multiply divide modulo like ilike match has hasAny hasToken
  hasAnyTokens hasAllTokens lower lowerUTF8 upper toString toDateTime64 toDateTime toDate toFloat64 toInt64 toUInt64
  toIPv4 toIPv6 toIPv6OrNull toStartOfInterval toStartOfDay toStartOfHour toTimeZone parseDateTime64BestEffort dateDiff
  count countIf sum sumIf avg avgIf min max uniq uniqExact uniqCombined64 quantile quantiles quantilesTDigest
  quantileTDigest argMin argMax arrayExists arrayJoin arrayMap arrayFilter arraySort groupArray isNull isNotNull ifNull
  coalesce if multiIf in notIn tuple tupleElement throwIf JSONExtract extract replaceRegexpAll round floor intDiv
  accurateCast accurateCastOrNull CAST WITH FILL LIMIT GROUP ORDER BY HAVING WHERE SELECT FROM JOIN UNION
  String FixedString Nullable LowCardinality Array Map Tuple JSON Dynamic Variant Nothing Bool Date Date32 DateTime
  DateTime64 IPv4 IPv6 UUID Enum8 Enum16 UInt8 UInt16 UInt32 UInt64 UInt128 UInt256 Int8 Int16 Int32 Int64 Int128 Int256
  Float32 Float64 Decimal Point DB Exception UTC ES CH`);
function errorWords(message) {
  return String(message)
    .replace(
      /\b(?:In scope|while executing|While processing|Stack trace|Query:|Maybe you meant|Settings:)[\s\S]*$/i,
      ''
    )
    .replace(/'[^']*'|`[^`]*`|"[^"]*"|“[^”]*”|«[^»]*»|\[[^\]]*\]|\{[^}]*\}/g, ' … ')
    .replace(/[^\s(),:;=]+/g, w =>
      w === '…' || [w, w.toLowerCase()].some(x => ERROR_WORDS.has(x.replace(/[.:]+$/, ''))) ? w : '…'
    )
    .replace(/…(?:[\s,:;=]*…)+/g, '…')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}
export function shareError(engine, text) {
  const s = String(text || '');
  if (engine === 'clickhouse') {
    const m = /Code: (\d+)\. DB::Exception: ([\s\S]*)/.exec(s);
    if (m) {
      const name = /\(([A-Z][A-Z0-9_]{3,})\)/.exec(m[2]);
      return {
        engine,
        code: Number(m[1]),
        ...(name && { name: name[1] }),
        text: errorWords(m[2].replace(/\([A-Z][A-Z0-9_]{3,}\)[\s\S]*$/, ''))
      };
    }
    const http = /^HTTP (\d{3})/.exec(s);
    return { engine, ...(http && { status: Number(http[1]) }), text: errorWords(s) };
  }
  const m = /^HTTP (\d{1,3}) ([a-z_]+(?:_exception|_error)?) : ([\s\S]*)$/.exec(s);
  if (!m) return { engine, text: errorWords(s) };
  return {
    engine,
    status: Number(m[1]),
    ...(/_exception$/.test(m[2]) && { name: m[2] }),
    text: errorWords(m[3])
  };
}

/* ---------- Requêtes et schéma ---------- */
const shareText = text => withoutValues(text, publicWord);
/*
 * Une requête masquée, telle qu’une traduction la relit : { index, table, dsl } ou { index, table, esql, filter, vars }.
 * Une requête illisible (ES|QL mal écrit) ne se masque pas : rien n’en sort.
 */
export function shareQuery(q, table, mask) {
  const out = { index: mask.index(q.index || ''), table: mask.table(table || '') };
  try {
    if (q.esql !== undefined) {
      out.esql = mask.esql(q.esql);
      if (q.filter) out.filter = mask.dsl({ query: q.filter }).query;
      if (q.vars && Object.keys(q.vars).length)
        out.vars = Object.fromEntries(
          Object.entries(q.vars).map(([k, v]) => [mask.ident(k), mask.variable(q.esql, k, v)])
        );
    } else out.dsl = mask.dsl(q.dsl);
    if (mask.long) out.long_lists = mask.long;
    if (isObj(q.view)) {
      const { time: _, ...view } = q.view;
      out.view = mask.once(() => mask.view(view));
    }
  } catch {
    return { index: out.index, table: out.table, unreadable: true };
  }
  return out;
}
// Index qu’une requête lit : ceux de son motif, et ceux que cite ES|QL (FROM, TS, LOOKUP JOIN)
function indexesOf(q) {
  const out = String((q && q.index) || '').split(',');
  if (q && q.esql !== undefined)
    for (const m of String(q.esql).matchAll(/\b(?:from|ts|join)\s+((?:["\w*.:-]+\s*,\s*)*["\w*.:-]+)/gi))
      out.push(...m[1].replace(/"/g, '').split(','));
  return out.map(x => x.trim()).filter(Boolean);
}
// Tables lues, chacune avec les seules colonnes que les requêtes citent
export function shareConfig(cfg, tables, mask) {
  const out = { index_mapping: {}, tables: {} };
  for (const [pattern, table] of Object.entries(cfg.clickhouse.index_mapping || {}))
    if (tables.has(table)) out.index_mapping[mask.index(pattern)] = mask.table(table);
  for (const t of tables) out.tables[mask.table(t)] = mask.schema(tableConfig(cfg, t).clickhouse);
  if (cfg.clickhouse.composite_mode !== 'page') out.composite_mode = String(cfg.clickhouse.composite_mode);
  if (cfg.clickhouse.lists && cfg.clickhouse.lists.threshold)
    out.lists = { threshold: Number(cfg.clickhouse.lists.threshold) || 0 };
  // Champs lus que la convention ECS déclare multivalués : leur nom masqué ne le dit plus, et la traduction en dépend
  const arrays = [...mask.fields].filter(f => ECS_ARRAYS.has(f)).map(f => mask.ident(f));
  return { clickhouse: out, ...(arrays.length && { ecs_arrays: arrays }) };
}

/* ---------- Rapport ---------- */
// Une remarque qui pèse sur le verdict : son code, et son titre sans les noms qu’il cite
function shareNotes(notes) {
  const seen = new Map();
  for (const n of notes || []) {
    if (n.level !== 'err' && n.level !== 'warn') continue;
    const title = shareText(n.title);
    seen.set(`${n.id}|${title}`, { code: n.id, level: n.level, title });
  }
  return [...seen.values()];
}
// Un écart : sa nature et sa taille. where : l’agrégation ou la colonne, masquée ; gap : écart relatif le plus grand
function shareDiff(d, mask) {
  return {
    kind: d.kind || 'other',
    ...(d.where !== undefined && {
      where: String(d.where)
        .split(' › ')
        .map(w => mask.path(w))
        .join(' › ')
    }),
    ...(d.n !== undefined && { count: d.n }),
    ...(d.of !== undefined && { of: d.of }),
    ...(d.rows && { rows: d.rows }),
    ...(d.gap !== undefined && { largest_gap_percent: Math.round(d.gap * 1e6) / 1e4 }),
    ...(d.columns && { columns: d.columns.map(c => mask.path(c)) })
  };
}
/*
 * rep : { kind, passerelle, engines, summary, days, items }
 * item : { board, panel, chart, issues, state, reason, docs, queries: [{ q, table, verdict, notes, state, reason, diffs, cost,
 *   errors }] }
 */
export function shareReport(rep, cfg) {
  const mask = new Mask();
  const tables = new Set();
  const items = rep.items.map((it, i) => {
    const { queries, issues, reason, ...rest } = it;
    return {
      n: i + 1,
      ...rest,
      ...(reason && { reason: shareText(reason) }),
      ...(issues &&
        issues.length && {
          issues: issues.map(x => ({ kind: x.kind, label: shareText(x.label), detail: shareText(x.detail) }))
        }),
      queries: queries.map(x => {
        if (x.table) tables.add(x.table);
        // Un motif peut réunir plusieurs index, et une jointure en lire d’autres
        for (const name of indexesOf(x.q)) {
          const { table, matched } = resolveTable({ cfg, notes: { add() {} } }, name);
          if (matched) tables.add(table);
        }
        const c = x.cost;
        return {
          verdict: x.verdict,
          ...(x.state && { state: x.state }),
          ...(x.reason && { reason: shareText(x.reason) }),
          remarks: shareNotes(x.notes),
          // Un panneau cite trois valeurs fausses ; la première porte la mesure de toutes (n, gap)
          ...(x.diffs &&
            x.diffs.length && {
              diffs: x.diffs.filter(d => d.kind !== 'value' || d.n !== undefined).map(d => shareDiff(d, mask))
            }),
          ...(x.errors && x.errors.length && { errors: x.errors.map(e => shareError(e.engine, e.text)) }),
          ...(c && { cost: c }),
          query: x.q && (x.q.dsl || x.q.esql !== undefined) ? shareQuery(x.q, x.table, mask) : null
        };
      })
    };
  });
  const removed = new Set();
  const schema = sieve(shareConfig(cfg, tables, mask), removed);
  for (const it of items) for (const q of it.queries) if (q.query) q.query = sieve(q.query, removed);
  return {
    format: SHARE_FORMAT,
    about: rep.about,
    passerelle: rep.passerelle,
    kind: rep.kind,
    engines: rep.engines,
    ...(rep.days !== undefined && { days: rep.days }),
    summary: rep.summary,
    // Mots que la dernière relecture a retirés : leur nombre, pour savoir si une requête masquée a perdu un morceau
    removed_words: removed.size,
    config: schema,
    items
  };
}

export const shareAbout = () =>
  fr`Rapport sans données, à partager : noms de champs, d’index et de tables, valeurs, titres et adresses sont remplacés (c1, i1, t1, v1…) ou retirés. Restent la forme des requêtes, les types des colonnes, les verdicts, les remarques, les écarts en pourcentage, les durées et des comptes (documents trouvés, lignes lues). Relisez-le avant de l’envoyer : c’est du texte.`;
/*
 * Un inventaire Kibana (kibanaInventory), sans moteur : de quoi corriger ce qui ne se traduit pas. L’inventaire doit avoir été
 * fait avec traceTexts(true), sans quoi ses textes se réduisent à « … ».
 */
export function shareInventory(inv, cfg, version) {
  return shareReport(
    {
      about: shareAbout(),
      passerelle: version,
      kind: 'kibana',
      engines: {},
      summary: { objects: inv.summary.objects, queries: inv.summary.queries, by_verdict: inv.summary.byVerdict },
      items: inv.entries
        .filter(e => e.queries.length || e.issues.length)
        .map(e => ({
          type: e.type,
          form: shareText(e.kind || ''),
          verdict: e.verdict,
          issues: e.issues,
          queries: e.queries.map(q => ({
            q: { index: q.pattern, dsl: q.dsl, esql: q.esql, filter: q.filter, vars: q.vars, view: q.view },
            table: q.table,
            verdict: q.verdict,
            reason: q.error || '',
            notes: q.notes
          }))
        }))
    },
    cfg
  );
}
