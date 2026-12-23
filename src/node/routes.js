/*
 * Passerelle — routes lourdes du service : celles qui acceptent un corps jusqu’à 32 Mio. Aucune entrée-sortie ici.
 *
 * Un export Kibana de 30 Mo demande une vingtaine de secondes de calcul. Fait par le fil qui sert les requêtes, il
 * retenait /healthz, /metrics et les autres traductions tout ce temps. Ces routes sont donc calculées par un processus à
 * part (src/node/calcul.js) ; un petit corps l’est sur place, avec le même code.
 *
 * Une route reçoit le corps, les paramètres et la configuration, et rend { status, json } ou { status, text, headers }.
 */
import {
  aihFill,
  aihReadAcceptance,
  anReport,
  coverage,
  grafanaDashboard,
  grafanaReportMarkdown,
  inventoryCSV,
  inventoryHTML,
  inventoryMarkdown,
  isObj,
  kibanaInventory,
  pipelinesFromYML,
  schemaFromElastic,
  translateIngest,
  translatePipelines,
  verdictOf,
  VERDICTS,
  watcherReportCSV,
  watcherReportHTML,
  watcherReportMarkdown,
  watcherTranslate
} from '../engine/index.js';
import { VERSION } from './common.js';
import { fr } from '../i18n/index.js';

/* ---------- Partagé avec la ligne de commande ---------- */
export function schemaBlocks(body) {
  let j = null;
  if (/^\s*\{/.test(body)) {
    try {
      j = JSON.parse(body);
    } catch {
      j = null;
    }
  }
  if (j && Object.prototype.hasOwnProperty.call(j, 'files')) {
    if (
      typeof j.files !== 'object' ||
      j.files === null ||
      Array.isArray(j.files) ||
      Object.values(j.files).some(x => typeof x !== 'string')
    )
      return null;
    return Object.values(j.files).map(x => x.trim());
  }
  return [body.trim()];
}
// Plusieurs fichiers JSON (réponses d’API) : chacun est lu pour lui-même, puis tous sont traduits ensemble
export function schemaFromDocuments(blocks, cfg, opts) {
  const wrapped = blocks.map(b => (/^(GET|PUT|POST)\s/i.test(b) ? b : `POST _passerelle\n${b}`)).join('\n\n');
  return schemaFromElastic(wrapped, cfg, opts);
}
// Fuseau IANA (Europe/Paris) ou décalage en heures entières (+02:00), comme le paramètre time_zone d’Elasticsearch
export function validTimeZone(tz) {
  if (/^[+-]\d{2}:?00$/.test(tz)) return true;
  try {
    new Intl.DateTimeFormat('fr', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/* ---------- AI help : acceptations rejouées, sans modèle ---------- */
export function aihEnvelope(body) {
  const out = { body, accepted: [], error: '' };
  if (!/^\s*\{\s*"ai_help"\s*:/.test(body)) return out;
  let j;
  try {
    j = JSON.parse(body);
  } catch {
    return out;
  }
  if (!j || typeof j !== 'object' || Object.keys(j).length !== 1 || !j.ai_help || typeof j.ai_help !== 'object')
    return out;
  const e = j.ai_help;
  if (e.input === undefined) return Object.assign(out, { error: fr`ai_help.input attendu : l’entrée à traduire` });
  if (e.accepted !== undefined && !Array.isArray(e.accepted))
    return Object.assign(out, { error: fr`ai_help.accepted attend une liste d’acceptations` });
  out.body = typeof e.input === 'string' ? e.input : JSON.stringify(e.input);
  for (const [i, a] of (e.accepted || []).entries()) {
    const r = aihReadAcceptance(a);
    if (!r.ok) return Object.assign(out, { error: fr`ai_help.accepted[${i}] : ${r.error}` });
    out.accepted.push(Object.assign(r.acceptance, { file: fr`requête[${i}]` }));
  }
  return out;
}
// Remplit les trous d’une traduction avec les acceptations jointes à la requête, puis celles du service
export const aiHelpFiller = (env, serviceAccepted) => (domain, r) => {
  const mine = env.accepted.filter(a => a.hole.domain === domain);
  const res = aihFill(r, serviceAccepted.filter(a => a.hole.domain === domain).concat(mine));
  const fps = new Set((r.holes || []).map(h => h.fingerprint));
  return {
    holes: r.holes,
    filled: res.filled,
    refused: res.refused,
    // Périmée : jointe à cette requête, mais son trou n’y est plus tel quel
    stale: mine
      .filter(a => !fps.has(a.hole.fingerprint))
      .map(a => ({ kind: a.hole.kind, source: a.hole.source, fingerprint: a.hole.fingerprint }))
  };
};

/* ---------- Routes ---------- */
const json = (status, obj) => ({ status, json: obj });
const text = (status, body, headers) => ({ status, text: body, headers });

const ROUTES = {
  '/v1/translate/logstash/pipelines': (body, sp, cfg, aihServe) => {
    // Corps : pipelines.yml seul (config.string), ou JSON { "pipelines": "<pipelines.yml>", "files": { "chemin": "contenu" } }
    const fmt = sp.get('format') === 'toml' ? 'toml' : 'yaml';
    let yml = body;
    let files = {};
    if (/^\s*\{/.test(body)) {
      let j;
      try {
        j = JSON.parse(body);
      } catch (e) {
        return json(400, { error: fr`JSON invalide : ${e.message}` });
      }
      if (typeof j.pipelines !== 'string')
        return json(400, { error: fr`champ « pipelines » attendu : le texte de pipelines.yml` });
      if (
        j.files !== undefined &&
        (typeof j.files !== 'object' ||
          Array.isArray(j.files) ||
          Object.values(j.files).some(x => typeof x !== 'string'))
      )
        return json(400, { error: fr`« files » attend un objet { chemin: contenu }` });
      yml = j.pipelines;
      files = j.files || {};
    }
    let list;
    try {
      list = pipelinesFromYML(yml, Object.keys(files), f => files[f]);
    } catch (e) {
      return json(422, { error: e.message, verdict: 'unrecognized' });
    }
    const r = translatePipelines(list, cfg);
    if (r.error) return json(422, { error: r.error, verdict: 'unrecognized', notes: r.notes, pipelines: r.pipelines });
    r.pipelines.forEach((p, k) => Object.assign(p, { from: list[k].from, matched: list[k].matched }));
    const aihOut = aihServe('logstash', r);
    return json(200, {
      verdict: verdictOf(r),
      format: fmt,
      config: r[fmt],
      notes: r.notes,
      coverage: coverage(r.stats),
      topology: r.graph,
      env: r.env,
      summary: r.sentence,
      pipelines: r.pipelines,
      ai_help: aihOut
    });
  },

  '/v1/translate/ingest': (body, sp, cfg, aihServe) => {
    // Corps : un pipeline (YAML, JSON, ou requête PUT _ingest/pipeline de la console Kibana), ou JSON { "files": { "nom": "contenu" } }
    const fmt = sp.get('format') === 'toml' ? 'toml' : 'yaml';
    let inputs;
    try {
      const j = JSON.parse(body);
      inputs =
        isObj(j) && isObj(j.files)
          ? Object.entries(j.files).map(([name, text]) => ({
              name: name.replace(/^.*\//, '').replace(/\.(ya?ml|json)$/i, ''),
              text: String(text)
            }))
          : null;
    } catch {
      inputs = null;
    }
    if (!inputs) inputs = [{ name: sp.get('name') || 'pipeline', text: body }];
    if (!inputs.length) return json(400, { error: fr`aucun pipeline`, verdict: 'unrecognized' });
    const r = translateIngest(inputs, cfg);
    if (r.error) return json(422, { error: r.error, verdict: 'unrecognized', notes: r.notes });
    const aihOut = aihServe('ingest', r);
    return json(200, {
      verdict: verdictOf(r),
      format: fmt,
      config: r[fmt],
      notes: r.notes,
      coverage: coverage(r.stats),
      topology: r.graph,
      summary: r.sentence,
      pipelines: r.pipelines.map(({ vrl, ...p }) => p),
      ai_help: aihOut
    });
  },

  '/v1/inventory/kibana': (body, sp, cfg, aihServe) => {
    const fmt = sp.get('format') || 'json';
    if (!['json', 'md', 'html', 'csv'].includes(fmt))
      return json(400, { error: fr`format inconnu « ${fmt} » (json, md, html ou csv)` });
    const tz = sp.get('timezone') || null;
    if (tz && !validTimeZone(tz)) return json(400, { error: fr`fuseau inconnu « ${tz} »` });
    const inv = kibanaInventory(body, cfg, { timeZone: tz });
    if (!inv.summary.objects && !Object.keys(inv.source.ignored).length)
      return json(422, {
        error: fr`aucun objet sauvegardé lisible${inv.source.errors.length ? ` (${inv.source.errors[0]})` : ''}`
      });
    inv.ai_help = aihServe('kibana', inv);
    if (fmt === 'md') return text(200, inventoryMarkdown(inv), { 'content-type': 'text/markdown; charset=utf-8' });
    if (fmt === 'html')
      return text(200, inventoryHTML(inv, fr`Inventaire Kibana`), {
        'content-type': 'text/html; charset=utf-8',
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'"
      });
    if (fmt === 'csv')
      return text(200, inventoryCSV(inv), {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': 'attachment; filename="inventaire.csv"'
      });
    return json(200, inv);
  },

  '/v1/translate/watcher': (body, sp, cfg, aihServe) => {
    const fmt = sp.get('format') || 'json';
    if (!['json', 'md', 'html', 'csv'].includes(fmt))
      return json(400, { error: fr`format inconnu « ${fmt} » (json, md, html ou csv)` });
    const rep = watcherTranslate(body, cfg, {});
    if (!rep.entries.length)
      return json(422, {
        error: fr`aucune watch lisible${rep.source.errors.length ? ` (${rep.source.errors[0]})` : ''}`
      });
    rep.ai_help = aihServe('watcher', rep);
    if (fmt === 'md') return text(200, watcherReportMarkdown(rep), { 'content-type': 'text/markdown; charset=utf-8' });
    if (fmt === 'html')
      return text(200, watcherReportHTML(rep, fr`Watches Elasticsearch`), {
        'content-type': 'text/html; charset=utf-8',
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'"
      });
    if (fmt === 'csv')
      return text(200, watcherReportCSV(rep), {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': 'attachment; filename="watches.csv"'
      });
    return json(200, rep);
  },

  '/v1/translate/grafana': (body, sp, cfg, aihServe) => {
    const r = grafanaDashboard(body, cfg, { index: sp.get('index') || '' });
    if (r.error) return json(422, { error: r.error, verdict: 'unrecognized' });
    if (r.empty)
      return json(422, {
        error: fr`aucune requête Elasticsearch dans ce tableau de bord`,
        verdict: 'unrecognized'
      });
    const aihOut = aihServe('grafana', r);
    if (aihOut.filled.length && r.verdict === 'todo' && r.holes.every(h => h.accepted)) r.verdict = 'review';
    if (sp.get('format') === 'md')
      return text(200, grafanaReportMarkdown(r), { 'content-type': 'text/markdown; charset=utf-8' });
    return json(200, {
      verdict: r.verdict,
      summary: r.summary,
      report: r.report,
      dashboard: r.dashboard,
      ai_help: aihOut
    });
  },

  '/v1/schema/ddl': (body, sp, cfg, aihServe) => {
    // Corps : un mapping, un modèle d'index ou une réponse d'API (texte ou JSON), ou JSON { "files": { "nom": "contenu" } }
    const fmt = sp.get('format') === 'sql' ? 'sql' : 'json';
    const blocks = schemaBlocks(body);
    if (!blocks) return json(400, { error: fr`« files » attend un objet { nom: contenu }` });
    const r = schemaFromDocuments(blocks, cfg, {
      preset: sp.get('preset') || undefined,
      compact: sp.get('compact') === 'true',
      json: sp.get('json') === 'true',
      table: sp.get('table') || undefined
    });
    if (r.empty) return json(400, { error: fr`aucun mapping lisible`, verdict: 'unrecognized' });
    if (r.error) return json(422, { error: r.error, verdict: 'unrecognized' });
    if (fmt === 'sql')
      return text(200, fr`-- Généré par Passerelle ${VERSION} — verdict : ${VERDICTS[verdictOf(r)]}\n\n${r.sql}`, {
        'content-type': 'text/plain; charset=utf-8'
      });
    const aihOut = aihServe('schema', r);
    return json(200, {
      verdict: verdictOf(r),
      sql: r.sql,
      profiles: r.yaml,
      tables: r.tables.map(t => ({ table: t.table, error: t.error || null })),
      notes: r.notes,
      coverage: coverage(r.stats),
      summary: r.sentence,
      ai_help: aihOut
    });
  },

  '/v1/schema/analyzers': (body, sp, cfg, aihServe) => {
    const blocks = schemaBlocks(body);
    if (!blocks) return json(400, { error: fr`« files » attend un objet { nom: contenu }` });
    const r = schemaFromDocuments(blocks, cfg, {});
    if (r.empty) return json(400, { error: fr`aucun mapping lisible`, verdict: 'unrecognized' });
    if (r.error) return json(422, { error: r.error, verdict: 'unrecognized' });
    const rep = anReport(r.tables, sp.get('text') || undefined, sp.get('field') || undefined);
    if (sp.get('format') === 'md') return text(200, rep.markdown, { 'content-type': 'text/markdown; charset=utf-8' });
    const aihOut = aihServe('analyzers', rep);
    if (aihOut.filled.length && rep.verdict === 'todo' && rep.holes.every(h => h.accepted)) rep.verdict = 'review';
    return json(200, { verdict: rep.verdict, plans: rep.plans, ai_help: aihOut });
  }
};
export const HEAVY_ROUTES = new Set(Object.keys(ROUTES));

/* ---------- Réponse par morceaux ---------- */
/*
 * Le même texte que JSON.stringify(value, null, 2), en morceaux : l’inventaire d’un export de 30 Mo fait 130 Mo de JSON,
 * et l’écrire d’un bloc doublait la mémoire du calcul. Seuls les niveaux du haut sont parcourus ; une feuille est écrite
 * d’un coup, puis décalée (un saut de ligne n’apparaît jamais dans une chaîne JSON).
 */
export function* jsonChunks(value, pad = '', depth = 3) {
  const whole = v => JSON.stringify(v, null, 2);
  const plain = v => v !== null && typeof v === 'object' && typeof v.toJSON !== 'function';
  const entries = !plain(value)
    ? []
    : Array.isArray(value)
      ? value.map(v => ['', v === undefined || typeof v === 'function' ? null : v])
      : Object.entries(value)
          .filter(([, v]) => v !== undefined && typeof v !== 'function')
          .map(([k, v]) => [`${JSON.stringify(k)}: `, v]);
  if (!depth || !entries.length) {
    yield whole(value).replaceAll('\n', `\n${pad}`);
    return;
  }
  const [open, close] = Array.isArray(value) ? '[]' : '{}';
  yield open;
  for (const [i, [key, v]] of entries.entries()) {
    yield `${i ? ',' : ''}\n${pad}  ${key}`;
    yield* jsonChunks(v, `${pad}  `, depth - 1);
  }
  yield `\n${pad}${close}`;
}
const PIECE = 256 * 1024;
// Regroupe les morceaux : une écriture par quart de Mio environ, pas une par ligne
export function* pieces(chunks) {
  let held = '';
  for (const c of chunks) {
    held += c;
    if (held.length < PIECE) continue;
    yield held;
    held = '';
  }
  if (held) yield held;
}

/*
 * Calcule une route lourde : { status, headers, verdict, body }, où body est un itérable de textes. verdict est ce que le
 * journal d’audit et les métriques retiennent de la réponse (opsNote).
 */
export function heavyReply(pathname, search, input, cfg, serviceAccepted) {
  const env = aihEnvelope(input);
  const r = env.error
    ? json(400, { error: env.error })
    : ROUTES[pathname](env.body, new URLSearchParams(search), cfg, aiHelpFiller(env, serviceAccepted));
  if (r.json === undefined) return { status: r.status, headers: r.headers, body: pieces([r.text]) };
  return {
    status: r.status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
    verdict: r.json.verdict,
    body: pieces(
      (function* () {
        yield* jsonChunks(r.json);
        yield '\n';
      })()
    )
  };
}
