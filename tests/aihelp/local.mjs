/*
 * Banc d’AI help contre un modèle local (deploy/model/local : Ollama sur 127.0.0.1:11434) :
 *   npm run test:ai-help:local
 * Le modèle n’est pas joignable : le banc se déclare « ignoré » et sort en 0 (ni la CI ni un poste sans GPU n’en ont).
 * Joignable : diagnostic (ai-help doctor), puis évaluation (ai-help eval) sur les trous réels et synthétiques.
 * Variables : PASSERELLE_LOCAL_MODEL_ENDPOINT (http://127.0.0.1:11434), PASSERELLE_LOCAL_MODEL
 * (passerelle-qwen3-coder), PASSERELLE_LOCAL_MODEL_API (ollama), AIH_MIN_RATE (taux gardé minimal, facultatif).
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bundleServer } from '../../scripts/bundle.mjs';

const endpoint = process.env.PASSERELLE_LOCAL_MODEL_ENDPOINT || 'http://127.0.0.1:11434';
const model = process.env.PASSERELLE_LOCAL_MODEL || 'passerelle-qwen3-coder';
const api = process.env.PASSERELLE_LOCAL_MODEL_API || 'ollama';
const u = new URL(endpoint);
if (!['127.0.0.1', 'localhost', '[::1]', '::1'].includes(u.hostname)) {
  process.stderr.write(`${endpoint} n’est pas sur la boucle locale : ce banc ne vise qu’un modèle local\n`);
  process.exit(1);
}
try {
  const r = await fetch(new URL(api === 'ollama' ? '/api/tags' : '/v1/models', endpoint), {
    signal: AbortSignal.timeout(3000)
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
} catch (e) {
  process.stdout.write(
    `ignoré : aucun modèle local joignable sur ${endpoint} (${e.cause ? e.cause.code || e.cause.message : e.message})\n`
  );
  process.exit(0);
}
const TMP = mkdtempSync(join(tmpdir(), 'aih-local-'));
const BIN = join(TMP, 'passerelle.cjs');
await bundleServer({ outfile: BIN });
const cfg = join(TMP, 'passerelle.yaml');
writeFileSync(
  cfg,
  `ai_help:\n  enabled: true\n  endpoint: ${endpoint}\n  api: ${api}\n  model: ${model}\n  timeout: 300\n`
);
const run = args => spawnSync(process.execPath, [BIN, ...args], { stdio: 'inherit', env: process.env });
const doc = run(['ai-help', 'doctor', '--config', cfg]);
if (doc.status === 1) {
  rmSync(TMP, { recursive: true, force: true });
  process.exit(1);
}
const args = ['ai-help', 'eval', '--config', cfg, '--out', join(process.cwd(), 'ai-help-eval-local')];
if (process.env.AIH_MIN_RATE) args.push('--min-rate', process.env.AIH_MIN_RATE);
const ev = run(args);
rmSync(TMP, { recursive: true, force: true });
process.exit(ev.status === null ? 1 : ev.status);
