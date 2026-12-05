/*
 * Passerelle — AI help : ligne de commande (passerelle ai-help …).
 *
 *   passerelle ai-help doctor [--profile NOM] [--strict] [--format json]
 *
 * Codes de sortie : 0 tout va bien, 1 une étape échoue (ou un refus de configuration), 2 un avertissement avec --strict.
 * Le jeton ne se passe jamais en option (visible dans ps et l’historique) : model_token_file, --model-token-file ou
 * PASSERELLE_MODEL_TOKEN.
 */
import { fail } from '../common.js';
import { loadCfgOrFail } from '../config.js';
import { aihDoctor, aihDoctorText } from './doctor.js';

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

export function aiHelpCommand(o) {
  const sub = o._.shift();
  if (sub === 'doctor') return doctor(o).catch(e => fail(e.message));
  return fail(`sous-commande inconnue : ai-help ${sub || ''}`.trim() + ' (doctor)');
}
