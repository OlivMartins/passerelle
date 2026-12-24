/* Passerelle — Node.js : tableaux de bord Kibana rejoués sur Elasticsearch et sur ClickHouse (passerelle verify dashboards) */
import fs from 'node:fs';
import path from 'node:path';
import {
  BOARD_STATES,
  boardBlank,
  boardCompareDocs,
  boardCompareEsql,
  boardPeers,
  boardCompareRows,
  boardLoose,
  boardEsRows,
  boardReportHTML,
  boardStatement,
  eqAddCosts,
  eqBindTime,
  eqPanelWindow,
  eqEsError,
  eqRunCase,
  eqSpeed,
  eqSpeedText,
  eqStateOf,
  eqWindow,
  esqlRows,
  kibanaBoard,
  kibanaInventory,
  kibanaReplay,
  shareAbout,
  shareReport,
  sortKeyAdvice,
  sortUsage,
  translateDSL,
  translateESQL,
  verdictOf
} from '../engine/index.js';
import { collect, expand, fail, outDir, VERSION } from './common.js';
import { loadCfgOrFail } from './config.js';
import { fr } from '../i18n/index.js';

/*
 * Chaque panneau est rejoué comme Kibana l’exécute, filtres du tableau de bord compris : la requête d’origine sur
 * Elasticsearch, son SQL sur ClickHouse, sur la même fenêtre close. Les résultats passent par le comparateur du banc
 * différentiel, puis sont dessinés côte à côte. Lecture seule des deux côtés (voir verify.js).
 */

// Centiles et valeurs distinctes : les deux moteurs les estiment, chacun à sa façon ; même marge que le banc différentiel
const APPROX = 0.05;
/*
 * Sur une tranche de peu de documents, l’écart dépasse cette marge sans que la traduction soit en cause : Elasticsearch 8
 * et suivants interpolent entre (n − 1) · q et son voisin, quantilesTDigest et Elasticsearch 7 autour de n · q − ½.
 * quantilesExactInclusive suit la première règle : s’il retrouve les valeurs d’Elasticsearch, seul l’estimateur diffère.
 */
const exactQuantiles = sql => sql.replace(/\bquantile(s?)TDigest(?=\w*\()/g, 'quantile$1ExactInclusive');
const estimator = () =>
  fr`centiles : même calcul, autre estimateur. Sur les tranches de peu de documents, quantilesTDigest s’écarte de plus de 5 % ; quantilesExactInclusive rend les valeurs d’Elasticsearch`;

const isoWindow = win => ({ from: new Date(win.from).toISOString(), to: new Date(win.to - 1).toISOString() });
// Une requête à laquelle Kibana ajoute du sien : pas automatique, groupe « Autre », colonnes calculées
async function viewRun(q, cfg, win, io, out) {
  win = eqPanelWindow(q, win);
  const time = isoWindow(win);
  const dsl = eqBindTime(q.asked || q.dsl, win.from, win.to);
  const t = translateDSL(JSON.stringify(dsl), cfg, { index: q.pattern, view: Object.assign({}, q.view, { time }) });
  if (t.error) {
    out.ch_error = t.error;
    return { state: 'error', reason: fr`traduction : ${t.error}` };
  }
  const main = boardStatement({ shape: q.shape, statements: t.statements });
  const got = main ? await io.sql(main.sql) : { error: fr`à reprendre : la traduction n’a pas de SQL pour ce panneau` };
  if (got.error) out.ch_error = got.error;
  else out.ch = got.rows;
  if (!io.search) return got.error ? { state: 'error', reason: got.error } : { state: 'not_compared', reason: '' };
  const es = await kibanaReplay(q, dsl, d => io.search(q.pattern, d), {
    from: Date.parse(time.from),
    to: Date.parse(time.to),
    now: win.now,
    integer: f => !!t.integers.get(f)
  });
  if (es.error) {
    out.es_error = es.error;
    // Refusée par Elasticsearch : Kibana affiche la même erreur
    return { state: 'error', reason: es.error };
  }
  out.es = es.rows;
  if (got.error) return { state: 'error', reason: got.error };
  if (!es.rows.length && boardBlank(q, got.rows))
    return { state: 'inconclusive', reason: fr`aucun document dans la fenêtre` };
  const approx = q.shape.values.some(v => v.approx);
  const diffs = boardCompareRows(q, es.rows, got.rows, 1e-9);
  if (diffs.length && exactQuantiles(main.sql) !== main.sql) {
    const again = await io.sql(exactQuantiles(main.sql));
    if (again.rows && !boardCompareRows(q, es.rows, again.rows, 1e-6).length)
      return { state: 'inconclusive', reason: estimator() };
  }
  // Un terms réparti sur plusieurs index : Elasticsearch additionne les meilleurs groupes de chacun et annonce sa marge
  if (diffs.length && es.estimate)
    return {
      state: 'inconclusive',
      reason: fr`Elasticsearch estime ces comptes, à ${es.estimate} près (doc_count_error_upper_bound) ; ClickHouse les compte tous`
    };
  return { state: diffs.length ? 'different' : 'identical', reason: '', diffs, approx };
}
// Une requête ES|QL, avec ce que Kibana y joint : période, filtres du tableau de bord et valeurs de ses contrôles
async function esqlRun(q, cfg, win, io, out) {
  win = eqPanelWindow(q, win);
  const time = isoWindow(win);
  const filter = q.filter ? eqBindTime(q.asked || q.filter, win.from, win.to) : null;
  const t = translateESQL(q.esql, cfg, { index: q.pattern, filter, vars: q.vars, bindVars: true, time });
  const why = t.error || t.unsupported;
  const got = why ? { error: why } : await io.sql(t.statements[0].sql);
  if (got.error) out.ch_error = got.error;
  else out.ch = got.rows;
  if (!io.search) return got.error ? { state: 'error', reason: got.error } : { state: 'not_compared', reason: '' };
  const params = [];
  const values = Object.assign({ _tstart: time.from, _tend: time.to }, q.vars);
  for (const [k, v] of Object.entries(values)) if (new RegExp(`\\?${k}\\b`).test(q.esql)) params.push({ [k]: v });
  const r = await io.esql({ query: q.esql, ...(filter && { filter }), ...(params.length && { params }) });
  if (r.status !== 200) {
    out.es_error = eqEsError(r);
    return { state: 'error', reason: out.es_error };
  }
  out.es = esqlRows(r.body);
  if (why) return { state: 'not_compared', reason: fr`traduction à reprendre` };
  if (got.error) return { state: 'error', reason: got.error };
  if (!out.es.length && !out.ch.length) return { state: 'inconclusive', reason: fr`aucun document dans la fenêtre` };
  // Une coordonnée d’Elasticsearch est rangée sur 32 bits
  const fine = /\bST_[XY]\b/i.test(q.esql) ? 1e-5 : 1e-6;
  let diffs = boardCompareEsql(r.body.columns, out.es, out.ch, t.order, fine);
  const sql = t.statements[0].sql;
  const exact = exactQuantiles(sql);
  if (diffs.length && exact !== sql) {
    const again = await io.sql(exact);
    if (again.rows && !boardCompareEsql(r.body.columns, out.es, again.rows, t.order, 1e-6).length)
      return { state: 'inconclusive', reason: estimator() };
  }
  const approx = /\buniq\w*\(/.test(sql);
  if (diffs.length && approx) diffs = boardCompareEsql(r.body.columns, out.es, out.ch, t.order, APPROX);
  if (diffs.length && out.es.length >= Math.min(t.limit, out.ch.length)) {
    const wide = translateESQL(q.esql, cfg, {
      index: q.pattern,
      filter,
      vars: q.vars,
      bindVars: true,
      time,
      peers: true
    });
    const all = wide.statements && (await io.sql(wide.statements[0].sql));
    if (all && all.rows && boardPeers(r.body.columns, out.es, all.rows, t.limit, t.order, approx ? APPROX : fine))
      diffs = [];
  }
  if (diffs.length && t.random)
    return {
      state: 'inconclusive',
      reason: fr`SAMPLE tire au hasard, et CATEGORIZE est approché : deux résultats ne se comparent pas ligne à ligne`
    };
  if (diffs.length && t.unordered)
    return {
      state: 'inconclusive',
      reason: fr`VALUES n’a pas d’ordre : MV_FIRST et MV_LAST rendent l’une ou l’autre de ses valeurs`
    };
  if (diffs.length && t.loose)
    return { state: 'inconclusive', reason: fr`LIMIT sans SORT : chaque moteur garde d’autres documents` };
  return { state: diffs.length ? 'different' : 'identical', reason: '', diffs, approx };
}

/*
 * Rejoue un tableau de bord. io : { search(index, dsl) ou null, esql(corps), sql(sql) } ; win : { from, to } en millisecondes.
 * Rend { clé du panneau: { state, reason, diffs, queries: [{ es, ch, es_error, ch_error }] } }.
 */
export async function boardRun(board, cfg, win, io, onPanel) {
  const results = {};
  // Ce que la requête en cours coûte à chaque moteur, si l’appelant le mesure (io.meter)
  let meter = null;
  const plain = io;
  io = !plain.meter
    ? plain
    : {
        search: plain.search && (async (index, d) => meter.es(await plain.search(index, d))),
        esql: plain.esql && (async b => meter.es(await plain.esql(b))),
        sql: async s => meter.ch(await plain.sql(s))
      };
  for (const group of board.groups)
    for (const p of group.panels) {
      const res = { queries: [] };
      const states = [];
      for (const [n, q] of p.queries.entries()) {
        const out = {};
        res.queries.push(out);
        // La requête d’avant a fini : ses mesures sont complètes
        if (n && meter) res.queries[n - 1].meter = meter;
        meter = plain.meter ? plain.meter() : null;
        if (!q.shape) {
          states.push({ state: 'not_compared', reason: fr`requête sans rendu` });
          continue;
        }
        if (q.esql !== undefined) {
          states.push(await esqlRun(q, cfg, win, io, out));
          continue;
        }
        if (q.view && !q.shape.docs) {
          states.push(await viewRun(q, cfg, win, io, out));
          continue;
        }
        const own = eqPanelWindow(q, win);
        const dsl = eqBindTime(q.asked || q.dsl, own.from, own.to);
        const translate = d => translateDSL(JSON.stringify(d), cfg, { index: q.pattern });
        const t = translate(dsl);
        if (t.error) {
          out.ch_error = t.error;
          states.push({ state: 'error', reason: fr`traduction : ${t.error}` });
          continue;
        }
        // Les réponses sont gardées au passage : elles servent à la comparaison, puis au dessin
        const rows = new Map();
        const sql = async s => {
          if (!rows.has(s)) rows.set(s, await io.sql(s));
          return rows.get(s);
        };
        let body = null;
        const asked = new Map();
        const search = async d => {
          const id = JSON.stringify(d);
          if (!asked.has(id)) asked.set(id, await io.search(q.pattern, d));
          const r = asked.get(id);
          if (r.status === 200) body = r.body;
          else out.es_error = eqEsError(r);
          return r;
        };
        const main = boardStatement({ shape: q.shape, statements: t.statements });
        const got = main
          ? await sql(main.sql)
          : { error: fr`à reprendre : la traduction n’a pas de SQL pour ce panneau` };
        if (got.error) out.ch_error = got.error;
        else out.ch = got.rows;
        if (!io.search) {
          states.push(got.error ? { state: 'error', reason: got.error } : { state: 'not_compared', reason: '' });
          continue;
        }
        const bound = Object.assign({}, q, { dsl });
        if (q.shape.docs) {
          const r = await search(dsl);
          if (body) out.es = boardEsRows(bound, body);
          const diffs = out.es && out.ch ? boardCompareDocs(q, out.es, out.ch) : [];
          states.push(
            r.status !== 200 || got.error
              ? { state: 'error', reason: out.es_error || got.error }
              : !out.es.length && !out.ch.length
                ? { state: 'inconclusive', reason: fr`aucun document dans la fenêtre` }
                : diffs.length && q.shape.top && !/"sort"/.test(JSON.stringify(dsl.aggs))
                  ? {
                      state: 'inconclusive',
                      reason: fr`un document par entité, sans ordre : chaque moteur garde le sien`
                    }
                  : { state: diffs.length ? 'different' : 'identical', reason: '', diffs }
          );
          continue;
        }
        const approx = (q.shape.values || []).some(v => v.approx);
        const compare = run =>
          eqRunCase(
            { dsl, tol: approx ? APPROX : 1e-9, skipTodo: false, noProbe: true },
            { translate, search, searchPit: search, sql: run }
          );
        const c = await compare(sql);
        if (body) out.es = boardEsRows(bound, body);
        let st = eqStateOf(c);
        if (st.state === 'different' && out.es && !out.es.length && out.ch && boardBlank(q, out.ch))
          st = { state: 'inconclusive', reason: fr`aucun document dans la fenêtre` };
        // Sans filtre de période, les tranches vides aux extrémités n’ont pas le même début ni la même fin
        if (
          st.state === 'different' &&
          out.es &&
          out.ch &&
          boardLoose(q) &&
          !boardCompareRows(q, out.es, out.ch, approx ? APPROX : 1e-9).length
        )
          st = { state: 'identical', reason: '' };
        if (st.state === 'different' && main && exactQuantiles(main.sql) !== main.sql) {
          const again = eqStateOf(await compare(s => sql(exactQuantiles(s))));
          if (again.state === 'identical') st = { state: 'inconclusive', reason: estimator() };
        }
        // Rien de comparable pour ce panneau : les autres instructions de la traduction ne prouvent rien
        if (got.error && st.state === 'identical') st = { state: 'error', reason: got.error };
        states.push(
          verdictOf(t) === 'todo' && st.state !== 'identical'
            ? { state: 'not_compared', reason: fr`traduction à reprendre` }
            : { state: st.state, reason: st.reason, diffs: c.diffs, approx }
        );
      }
      if (meter && res.queries.length) res.queries.at(-1).meter = meter;
      for (const [i, out] of res.queries.entries()) {
        if (!out.meter) continue;
        out.cost = out.meter.cost();
        // Pour le rapport sans données : l’état et les écarts de chaque requête, pas seulement ceux du panneau
        Object.defineProperty(out, 'told', {
          value: { ...states[i], errors: out.meter.errors },
          enumerable: false
        });
        delete out.meter;
      }
      // Le panneau vaut sa pire requête ; un panneau que la traduction laisse à reprendre n’est jamais « identique »
      const order = ['error', 'different', 'not_compared', 'inconclusive', 'identical'];
      const worst = order.map(s => states.find(x => x.state === s)).find(Boolean);
      const todo = p.issues.find(i => i.kind === 'todo');
      if (worst && io.search) {
        const partial = worst.state === 'identical' && todo;
        res.state = partial ? 'inconclusive' : worst.state;
        res.reason = partial
          ? fr`partie traduite identique ; reste : ${todo.label}`
          : worst.reason ||
            (worst.approx && worst.state === 'identical'
              ? fr`à ${APPROX * 100} % près : centiles ou valeurs distinctes estimés des deux côtés`
              : '');
        res.diffs = states.flatMap(s => (s.diffs || []).map(d => d.text)).slice(0, 3);
      } else if (worst && worst.state === 'error') Object.assign(res, { state: 'error', reason: worst.reason });
      else if (io.search && p.chart !== 'text')
        Object.assign(res, { state: 'not_compared', reason: todo ? todo.label : fr`aucune requête` });
      results[p.key] = res;
      if (onPanel) onPanel(p, res);
    }
  return results;
}

const MARK = { identical: '✓', different: '≠', error: '✗', inconclusive: '~', not_compared: '-' };
export function boardSummary(boards) {
  const byState = Object.fromEntries(Object.keys(BOARD_STATES).map(k => [k, 0]));
  let panels = 0;
  for (const b of boards)
    for (const r of Object.values(b.results)) {
      panels++;
      if (r.state) byState[r.state]++;
    }
  return { panels, byState };
}

// Les tableaux de bord pour le rapport sans données : un élément par panneau, sans titre
function sharedBoards(rep, boards, win) {
  return {
    about: shareAbout(),
    passerelle: rep.passerelle,
    kind: 'dashboards',
    engines: {
      ...(rep.engines.Elasticsearch && { elasticsearch: rep.engines.Elasticsearch }),
      clickhouse: rep.engines.ClickHouse.split(',')[0]
    },
    days: Math.round((win.to - win.from) / 864e4) / 10,
    summary: rep.summary,
    items: boards.flatMap((b, i) =>
      b.groups
        .flatMap(g => g.panels)
        .map((p, j) => {
          const res = b.results[p.key] || { queries: [] };
          return {
            board: i + 1,
            panel: j + 1,
            chart: p.chart,
            verdict: p.verdict,
            state: res.state || 'not_compared',
            reason: res.reason || '',
            issues: p.issues,
            queries: p.queries.map((q, n) => {
              const out = res.queries[n] || {};
              const told = out.told || {};
              return {
                q: { index: q.pattern, dsl: q.dsl, esql: q.esql, filter: q.filter, vars: q.vars, view: q.view },
                table: q.table,
                verdict: q.verdict,
                notes: q.notes,
                state: told.state,
                reason: told.reason,
                diffs: told.diffs,
                errors: told.errors,
                cost: out.cost
              };
            })
          };
        })
    )
  };
}
export async function verifyDashboards(o, { esClient, clickhouseReader, eqMeter, sortFacts, writeShare }) {
  const files = collect(o._, /\.ndjson$/i);
  if (!files.length)
    fail(
      fr`aucun export Kibana (.ndjson). Exemple : passerelle verify dashboards export.ndjson --last 24h --out rapport/`
    );
  if (!o.out)
    fail(fr`--out DOSSIER est nécessaire : le rapport porte des données et des graphiques, il s’écrit en fichiers`);
  const cfg = loadCfgOrFail(o);
  const now = Date.now();
  const win = eqWindow(
    { from: o.from, to: o.to, length: o.last || cfg.verify.window.length, lag: o.lag || cfg.verify.window.lag },
    now
  );
  if (win.error) fail(win.error);
  const texts = files.map(f => fs.readFileSync(f, 'utf8'));
  const names = files.map(f => path.basename(f));
  const inv = kibanaInventory(texts, cfg, { names, timeZone: o.timezone || null });
  const dashes = inv.entries
    .filter(e => e.type === 'dashboard')
    .filter(e => !o.title || e.title.toLowerCase().includes(String(o.title).toLowerCase()));
  if (!dashes.length)
    fail(
      o.title
        ? fr`aucun tableau de bord dont le titre contient « ${o.title} »`
        : fr`aucun tableau de bord dans l’export`
    );
  let es = null;
  let chr;
  const engines = {};
  try {
    chr = clickhouseReader(cfg);
    if (!o['no-es']) es = esClient(cfg, o.es);
  } catch (e) {
    fail(
      `${e.message}${/elasticsearch/.test(e.message) ? fr` ; --no-es dessine les tableaux sur ClickHouse seul` : ''}`
    );
  }
  if (es) {
    const info = await es.info();
    if (info.status !== 200) fail(fr`Elasticsearch ne répond pas sur ${es.endpoint} (${eqEsError(info)})`);
    engines.Elasticsearch = info.body.version ? info.body.version.number : '?';
  }
  const ver = await chr.query('SELECT version() AS v');
  if (ver.error) fail(ver.error);
  engines.ClickHouse = `${ver.rows[0] ? ver.rows[0].v : '?'}, base ${expand(cfg.clickhouse.database) || 'default'}`;
  const io = {
    search: es ? (index, dsl) => es.search(o.index || index, dsl) : null,
    esql: es && es.esql,
    sql: s => chr.query(s),
    meter: () => eqMeter(true)
  };
  const boards = [];
  for (const d of dashes) {
    process.stderr.write(`${d.title}\n`);
    const board = kibanaBoard(texts, cfg, {
      key: d.key,
      names,
      timeZone: o.timezone || null,
      seconds: (win.to - win.from) / 1000
    });
    board.results = await boardRun(board, cfg, win, io, (p, r) => {
      if (r.state)
        process.stderr.write(
          fr`  ${MARK[r.state]} ${BOARD_STATES[r.state]} : ${p.title}${r.reason ? ` — ${r.reason}` : ''}\n`
        );
    });
    boards.push(board);
  }
  const rep = {
    kind: 'dashboards',
    generated_at: new Date(now).toISOString(),
    passerelle: VERSION,
    engines,
    window: { from: new Date(win.from).toISOString(), to: new Date(win.to).toISOString() },
    notes: [...new Set(boards.flatMap(b => b.notes.map(n => fr`${n.label} : ${n.detail}`)))],
    boards
  };
  rep.summary = boardSummary(boards);
  // Le temps de chaque panneau : la somme de ses requêtes
  rep.items = boards.flatMap(b =>
    b.groups.flatMap(g =>
      g.panels.map(p => ({
        title: `${b.title} › ${p.title || p.key}`,
        cost: eqAddCosts((b.results[p.key] || { queries: [] }).queries.map(q => q.cost))
      }))
    )
  );
  const usages = boards.flatMap(b =>
    b.groups.flatMap(g => g.panels.flatMap(p => p.queries.filter(q => q.table).map(q => sortUsage(q, cfg, q.table))))
  );
  rep.sort_keys = sortKeyAdvice(usages, cfg, await sortFacts(chr, usages, win));
  const speed = eqSpeed(rep.items);
  if (speed) process.stderr.write(`${eqSpeedText(speed)}\n`);
  outDir(o.out);
  const base = path.join(o.out, `tableaux-${rep.generated_at.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}`);
  // Le JSON se rouvre dans la page (Autres › Kibana, onglet Rendu) : mêmes panneaux, mêmes valeurs
  const slim = (k, v) =>
    ['statements', 'holes', 'notes', 'coverage', 'parameters', 'sentence'].includes(k) && k !== '' ? undefined : v;
  fs.writeFileSync(`${base}.html`, boardReportHTML(rep), { mode: 0o600 });
  fs.writeFileSync(
    `${base}.json`,
    `${JSON.stringify(Object.assign({}, rep, { notes: undefined, remarks: rep.notes, items: undefined }), slim)}\n`,
    { mode: 0o600 }
  );
  process.stderr.write(fr`rapport → ${base}.{html,json} (des données y figurent : fichiers lisibles par vous seul)\n`);
  writeShare(o.out, shareReport(sharedBoards(rep, boards, win), cfg), rep.generated_at);
  const s = rep.summary.byState;
  if (s.different) process.exit(2);
  if (s.error) process.exit(1);
  if (o.strict && (s.inconclusive || s.not_compared)) process.exit(2);
}
