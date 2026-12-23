/*
 * Passerelle — AI help : ligne de commande (passerelle ai-help …).
 *
 *   passerelle ai-help doctor  [--profile NOM] [--strict] [--format json]
 *   passerelle ai-help propose <dsl|kibana|grafana|watcher|logstash|ingest|logs|schema|analyzers> <entrées>...
 *                              [--dry-run] [--out DOSSIER] [--index MOTIF] [--ai-help ai-help/] [--consent lignes]
 *   passerelle ai-help accept  <rapport.json|dossier>... --into ai-help/ [--only gardée|compilée|exécutée|confirmée]
 *   passerelle ai-help check   ai-help/ [--fail-on stale|orphan] [--format json]
 *   passerelle ai-help eval    [--profile NOM]... [--out DOSSIER] [--max-tokens N] [--min-rate 0.6] [--min-confirmed 0.5]
 *
 * Codes de sortie : 0 tout va bien, 1 une étape échoue (ou un refus de configuration), 2 un avertissement avec --strict.
 * Le jeton ne se passe jamais en option (visible dans ps et l’historique) : model_token_file, --model-token-file ou
 * PASSERELLE_MODEL_TOKEN.
 */
import fs from 'node:fs';
import path from 'node:path';
import { AIH_DOMAINS, pipelinesFromYML } from '../../engine/index.js';
import { collect, fail, ingestInputs, outDir, SKIP_DIR } from '../common.js';
import { loadCfgOrFail } from '../config.js';
import { aihAcceptCommand, aihCheckCommand, aihCliSession } from './accept.js';
import { aihCheck } from './config.js';
import { aihDoctor, aihDoctorText } from './doctor.js';
import { aihEvalCommand } from './eval.js';
import { aihCreateJob, aihJobView } from './jobs.js';
import { aihWork } from './pool.js';
import { aihUsage } from './routes.js';
import { fr } from '../../i18n/index.js';

async function doctor(o) {
  if (o.format !== undefined && o.format !== 'json')
    fail(fr`--format attend json pour ai-help doctor, pas « ${o.format} »`);
  const cfg = loadCfgOrFail(o);
  const d = await aihDoctor({ cfg, profile: [].concat(o.profile || [])[0], cli: o, strict: !!o.strict });
  if (o.format === 'json') process.stdout.write(`${JSON.stringify(d, null, 2)}\n`);
  else process.stdout.write(`${aihDoctorText(d)}\n`);
  if (d.worst === 'err') process.exit(1);
  if (d.worst === 'warn' && o.strict) process.exit(2);
}

/*
 * Les entrées d’un domaine, découvertes comme le font les commandes de traduction : mêmes extensions, la configuration
 * de Passerelle et le dossier ai-help/ écartés, et les ensembles lus d’un bloc.
 *   - Logstash : un dossier qui porte pipelines.yml est traduit d’un bloc avec les fichiers qu’il désigne (liaisons entre
 *     pipelines) ; ses fragments (conf.d) ne sont pas traduits un par un.
 *   - Ingestion, schéma, analyseurs, Kibana, Watcher : les fichiers se lisent ensemble (un pipeline en appelle un autre, un modèle
 *     d’index complète un mapping).
 * Rend [{ label, files, input, options }].
 */
export const AIH_INPUTS = {
  dsl: /\.(json|txt|es)$/i,
  logstash: /\.(conf|cfg|logstash)$/i,
  ingest: /\.(ya?ml|json)(\.link)?$/i,
  logs: /\.(log|txt|out|json|ndjson)$/i,
  kibana: /\.(ndjson|json)$/i,
  grafana: /\.json$/i,
  watcher: /\.(json|txt|es|ndjson)$/i,
  schema: /\.(json|txt|es)$/i,
  analyzers: /\.(json|txt|es)$/i
};
const AIH_TOGETHER = new Set(['ingest', 'schema', 'analyzers', 'kibana', 'watcher']);
const PIPELINES_YML = /^pipelines\.ya?ml$/i;
const rel = f => path.relative(process.cwd(), path.resolve(f)).split(path.sep).join('/') || '.';
// Les fichiers qu’un pipelines.yml désigne, lus à côté de lui (path.config relatif ou absolu, comme ls2vector)
export function aihPipelineSet(yml) {
  const text = fs.readFileSync(yml, 'utf8');
  const dir = path.dirname(yml);
  const available = [];
  const walk = (d, r, depth) => {
    if (depth > 8 || available.length > 20000) return;
    for (const n of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const x = r ? `${r}/${n.name}` : n.name;
      if (n.isDirectory() && !SKIP_DIR.test(n.name)) walk(path.join(d, n.name), x, depth + 1);
      else if (n.isFile()) available.push(x);
    }
  };
  walk(dir, '', 0);
  const files = {};
  try {
    pipelinesFromYML(text, available, f => {
      files[f] = fs.readFileSync(path.join(dir, f), 'utf8');
      return files[f];
    });
  } catch {
    /* le moteur le redira, comme entrée illisible */
  }
  return { text, files, dir };
}
export function aihUnits(domain, inputs) {
  const units = [];
  const roots = [];
  if (domain === 'logstash') {
    const find = (p, explicit) => {
      let st;
      try {
        st = fs.statSync(p);
      } catch {
        return;
      }
      if (st.isFile()) {
        if (PIPELINES_YML.test(path.basename(p)) || (explicit && /\.ya?ml$/i.test(p))) roots.push(p);
        return;
      }
      if (!explicit && SKIP_DIR.test(path.basename(p))) return;
      const yml = ['pipelines.yml', 'pipelines.yaml'].map(n => path.join(p, n)).find(f => fs.existsSync(f));
      if (yml) return roots.push(yml);
      for (const n of fs.readdirSync(p).sort()) find(path.join(p, n), false);
    };
    inputs.forEach(p => find(p, true));
    for (const yml of roots) {
      const set = aihPipelineSet(yml);
      units.push({
        label: rel(yml),
        files: [rel(yml), ...Object.keys(set.files).map(f => rel(path.join(set.dir, f)))],
        input: set.text,
        options: { pipelines: true, files: set.files, name: path.basename(path.dirname(yml)) }
      });
    }
  }
  const under = f => roots.some(y => !path.relative(path.dirname(y), f).startsWith('..'));
  const files = collect(
    inputs.filter(p => !roots.includes(p)),
    AIH_INPUTS[domain]
  ).filter(f => !under(f));
  if (AIH_TOGETHER.has(domain) && files.length > 1) {
    const list =
      domain === 'ingest'
        ? ingestInputs(files)
        : files.map(f => ({ name: path.basename(f), text: fs.readFileSync(f, 'utf8') }));
    units.push({
      label: inputs.length === 1 ? rel(inputs[0]) : fr`${files.length} fichiers`,
      files: files.map(rel),
      input: list[0].text,
      options: { inputs: list, name: domain }
    });
  } else
    for (const f of files)
      units.push({
        label: rel(f),
        files: [rel(f)],
        input: domain === 'ingest' ? ingestInputs([f])[0].text : fs.readFileSync(f, 'utf8'),
        options: { name: path.basename(f).replace(/\.[^.]+$/, '') }
      });
  return units;
}

/*
 * propose : chaque entrée est traduite, ses trous préparés (masqués), puis — sauf --dry-run — remplis par le modèle et
 * jugés par les épreuves, comme dans le service. --dry-run montre ce qui partirait, sans rien envoyer.
 * Codes de sortie : 0 chaque trou envoyable a une proposition gardée, 2 au moins un refusé ou impossible, 1 une erreur.
 */
// Nom du rapport dans --out : le chemin de l’entrée, aplati (deux entrées de même nom ne s’écrasent pas)
const outName = f =>
  f
    .replace(/^(\.\.\/)+/, '')
    .replace(/[\\/]/g, '__')
    .replace(/[^\w.\-]+/g, '_') || 'entree';
async function propose(o) {
  const domain = o._.shift();
  if (!AIH_DOMAINS.includes(domain))
    fail(fr`domaine attendu : ${AIH_DOMAINS.join(', ')} (passerelle ai-help propose dsl requetes/)`);
  if (!o._.length) fail(fr`aucune entrée. Exemple : passerelle ai-help propose dsl requetes/ --dry-run`);
  if (o.replay)
    process.stderr.write(fr`note : --replay (banc Elasticsearch / ClickHouse) n’est pas encore joué par AI help
`);
  const cfg = loadCfgOrFail(o);
  const chk = aihCheck(cfg, { cli: o });
  const def = chk.profiles.get('default');
  if (!o['dry-run'] && chk.errors.length) fail(fr`configuration ai_help refusée :\n  - ${chk.errors.join('\n  - ')}`);
  if (!def.data.domains.includes(domain))
    fail(fr`domaine « ${domain} » exclu de ce qui part vers le modèle (ai_help.data.domains)`);
  if (domain === 'logs' && !o['dry-run'] && o.consent !== 'lignes' && o.consent !== 'lines')
    fail(
      fr`Log vers Vector : les lignes non reconnues partiraient vers le modèle (masquées). Voyez-les avec --dry-run, puis ajoutez --consent lignes.`
    );
  const units = aihUnits(domain, o._);
  if (!units.length) fail(fr`aucun fichier correspondant trouvé`);
  if (o.out) outDir(o.out);
  const ai = {
    literals: def.data.literals,
    redact: def.data.redact,
    schema: def.data.schema,
    max_request_bytes: def.data.max_request_bytes
  };
  let worst = 0;
  // --ai-help : les trous déjà acceptés (ai-help/) ne repartent pas vers le modèle
  const aih = aihCliSession(o);
  const done = new Set(aih ? aih.list.filter(a => a.hole.domain === domain).map(a => a.hole.fingerprint) : []);
  for (const u of units) {
    const f = u.label;
    const input = u.input;
    const options = Object.assign({ index: o.index || '' }, u.options);
    if (o['dry-run']) {
      const prep = aihWork({ op: 'prepare', domain, input, options, cfg, ai });
      const out = {
        file: f,
        files: u.files,
        verdict: prep.verdict,
        holes: prep.holes.map(h => ({
          id: h.id,
          kind: h.kind,
          slot: h.slot,
          assist: h.assist,
          fingerprint: h.fingerprint,
          request: prep.requests[h.id]
            ? {
                bytes: prep.requests[h.id].bytes,
                sha256: prep.requests[h.id].sha256,
                parameters: Object.keys(prep.requests[h.id].params),
                messages: prep.requests[h.id].messages
              }
            : null
        }))
      };
      const text = `${JSON.stringify(out, null, 2)}\n`;
      if (o.out) fs.writeFileSync(path.join(o.out, `${outName(f)}.ai-help-preview.json`), text);
      else process.stdout.write(text);
      continue;
    }
    let holes;
    if (done.size) {
      const prep = aihWork({ op: 'prepare', domain, input, options, cfg, ai });
      const open = prep.holes.filter(h => !done.has(h.fingerprint));
      if (open.length < prep.holes.length)
        process.stderr.write(
          fr`${f} : ${prep.holes.length - open.length} trou(s) déjà accepté(s) dans ${aih.dir}, non renvoyé(s) au modèle\n`
        );
      if (!open.length) continue;
      holes = open.map(h => h.id);
    }
    const job = await aihCreateJob(
      { domain, input, options, holes, consent: o.consent && 'lignes' },
      {
        cfg,
        check: Object.assign({}, chk, { enabled: true }),
        pool: { run: async task => aihWork(task) },
        usage: aihUsage,
        caller: 'cli',
        auditRequests: 'none'
      }
    );
    await new Promise(resolve => {
      if (job.state !== 'running') return resolve();
      job.listeners.add(ev => {
        if (ev.type === 'done') resolve();
      });
    });
    const view = Object.assign({ file: f, files: u.files, domain }, aihJobView(job));
    for (const h of view.holes) {
      const p = h.proposal;
      process.stderr.write(
        `${f} ${h.id} ${h.kind} (${h.slot}) → ${h.status}${p ? fr` : ${p.code.split('\n')[0].slice(0, 100)}` : h.reasonStatus ? ` (${h.reasonStatus})` : ''}\n`
      );
      if (['refusée', 'impossible'].includes(h.status)) worst = Math.max(worst, 2);
    }
    if (o.out) fs.writeFileSync(path.join(o.out, `${outName(f)}.ai-help.json`), `${JSON.stringify(view, null, 2)}\n`);
    else process.stdout.write(`${JSON.stringify(view, null, 2)}\n`);
  }
  process.exitCode = worst;
}

export function aiHelpCommand(o) {
  const sub = o._.shift();
  if (sub === 'doctor') return doctor(o).catch(e => fail(e.message));
  if (sub === 'propose') return propose(o).catch(e => fail(e.message));
  if (sub === 'accept') return aihAcceptCommand(o);
  if (sub === 'check') return aihCheckCommand(o, loadCfgOrFail(o), aihUnits);
  if (sub === 'eval') return aihEvalCommand(o, loadCfgOrFail(o)).catch(e => fail(e.message));
  return fail(fr`sous-commande inconnue : ai-help ${sub || ''}`.trim() + ' (doctor, propose, accept, check, eval)');
}
