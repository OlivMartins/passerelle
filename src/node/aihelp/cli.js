/*
 * Passerelle — AI help : ligne de commande (passerelle ai-help …).
 *
 *   passerelle ai-help doctor  [--profile NOM] [--strict] [--format json]
 *   passerelle ai-help propose <dsl|kibana|grafana|watcher|logstash|ingest|logs|schema|analyzers> <entrées>...
 *                              [--dry-run] [--out DOSSIER] [--index MOTIF]
 *
 * Codes de sortie : 0 tout va bien, 1 une étape échoue (ou un refus de configuration), 2 un avertissement avec --strict.
 * Le jeton ne se passe jamais en option (visible dans ps et l’historique) : model_token_file, --model-token-file ou
 * PASSERELLE_MODEL_TOKEN.
 */
import fs from 'node:fs';
import path from 'node:path';
import { AIH_DOMAINS } from '../../engine/index.js';
import { collect, fail, outDir } from '../common.js';
import { loadCfgOrFail } from '../config.js';
import { aihCheck } from './config.js';
import { aihDoctor, aihDoctorText } from './doctor.js';
import { aihCreateJob, aihJobView } from './jobs.js';
import { aihWork } from './pool.js';
import { aihUsage } from './routes.js';

async function doctor(o) {
  if (o.format !== undefined && o.format !== 'json')
    fail(`--format attend json pour ai-help doctor, pas « ${o.format} »`);
  const cfg = loadCfgOrFail(o);
  const d = await aihDoctor({ cfg, profile: o.profile, cli: o, strict: !!o.strict });
  if (o.format === 'json') process.stdout.write(`${JSON.stringify(d, null, 2)}\n`);
  else process.stdout.write(`${aihDoctorText(d)}\n`);
  if (d.worst === 'err') process.exit(1);
  if (d.worst === 'warn' && o.strict) process.exit(2);
}

/*
 * propose : chaque entrée est traduite, ses trous préparés (masqués), puis — sauf --dry-run — remplis par le modèle et
 * jugés par les épreuves, comme dans le service. --dry-run montre ce qui partirait, sans rien envoyer.
 * Codes de sortie : 0 chaque trou envoyable a une proposition gardée, 2 au moins un refusé ou impossible, 1 une erreur.
 */
async function propose(o) {
  const domain = o._.shift();
  if (!AIH_DOMAINS.includes(domain))
    fail(`domaine attendu : ${AIH_DOMAINS.join(', ')} (passerelle ai-help propose dsl requetes/)`);
  if (!o._.length) fail('aucune entrée. Exemple : passerelle ai-help propose dsl requetes/ --dry-run');
  if (o.replay)
    process.stderr.write('note : --replay (banc Elasticsearch / ClickHouse) n’est pas encore joué par AI help\n');
  const cfg = loadCfgOrFail(o);
  const chk = aihCheck(cfg, { cli: o });
  const def = chk.profiles.get('default');
  if (!o['dry-run'] && chk.errors.length) fail(`configuration ai_help refusée :\n  - ${chk.errors.join('\n  - ')}`);
  if (!def.data.domains.includes(domain))
    fail(`domaine « ${domain} » exclu de ce qui part vers le modèle (ai_help.data.domains)`);
  const files = collect(o._, /\.(json|ya?ml|conf|ndjson|txt|log)$/i);
  if (o.out) outDir(o.out);
  const ai = {
    literals: def.data.literals,
    redact: def.data.redact,
    schema: def.data.schema,
    max_request_bytes: def.data.max_request_bytes
  };
  let worst = 0;
  for (const f of files) {
    const input = fs.readFileSync(f, 'utf8');
    const options = { index: o.index || '', name: path.basename(f).replace(/\.[^.]+$/, '') };
    if (o['dry-run']) {
      const prep = aihWork({ op: 'prepare', domain, input, options, cfg, ai });
      const out = {
        file: f,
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
      if (o.out) fs.writeFileSync(path.join(o.out, `${path.basename(f)}.ai-help-preview.json`), text);
      else process.stdout.write(text);
      continue;
    }
    const job = await aihCreateJob(
      { domain, input, options },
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
    const view = aihJobView(job);
    for (const h of view.holes) {
      const p = h.proposal;
      process.stderr.write(
        `${f} ${h.id} ${h.kind} (${h.slot}) → ${h.status}${p ? ` : ${p.code.split('\n')[0].slice(0, 100)}` : h.reasonStatus ? ` (${h.reasonStatus})` : ''}\n`
      );
      if (['refusée', 'impossible'].includes(h.status)) worst = Math.max(worst, 2);
    }
    if (o.out)
      fs.writeFileSync(path.join(o.out, `${path.basename(f)}.ai-help.json`), `${JSON.stringify(view, null, 2)}\n`);
    else process.stdout.write(`${JSON.stringify(view, null, 2)}\n`);
  }
  process.exitCode = worst;
}

export function aiHelpCommand(o) {
  const sub = o._.shift();
  if (sub === 'doctor') return doctor(o).catch(e => fail(e.message));
  if (sub === 'propose') return propose(o).catch(e => fail(e.message));
  return fail(`sous-commande inconnue : ai-help ${sub || ''}`.trim() + ' (doctor, propose)');
}
