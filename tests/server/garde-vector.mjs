#!/usr/bin/env node
/*
 * Validation Vector du service (/v1/validate/vector, épreuves d’AI help) contre un vrai Vector : audit de sécurité n° 3.
 * Vector tourne sous le compte du service et sa sortie revient à l’appelant. Ce banc vérifie que la validation ne lui
 * fait lire aucun fichier, lancer aucune commande ni exécuter aucun code, et qu’une configuration ordinaire passe.
 *
 *   VECTOR_BIN=vector node tests/server/garde-vector.mjs [--require]
 *
 * Le script se relance avec un témoin secret dans son environnement : /proc/<pid>/environ le contient, comme celui du
 * service contient son jeton. Contre-épreuve : un « vector validate » direct sur la même configuration le fait sortir.
 * Sans Vector, le banc est ignoré (sortie 0) ; --require le rend obligatoire (la CI).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const VECTOR = process.env.VECTOR_BIN || 'vector';
const probe = spawnSync(VECTOR, ['--version'], { encoding: 'utf8' });
if (probe.error || probe.status !== 0) {
  console.error(`Vector introuvable (${VECTOR}) : banc ignoré. VECTOR_BIN désigne le binaire.`);
  process.exit(args.includes('--require') ? 2 : 0);
}
if (!process.env.GARDE_TEMOIN) {
  const temoin = `temoin-${process.pid}-${Date.now().toString(36)}`;
  const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), ...args], {
    env: Object.assign({}, process.env, { GARDE_TEMOIN: temoin }),
    stdio: 'inherit'
  });
  process.exit(r.status === null ? 1 : r.status);
}
console.log(probe.stdout.trim());

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
process.env.PASSERELLE_VECTOR_BIN = VECTOR;
const { validateVector } = await import('../../src/node/vector.js');
const E = await import('../../src/engine/index.js');
const TEMOIN = process.env.GARDE_TEMOIN;
const TMP = mkdtempSync(join(tmpdir(), 'passerelle-garde-'));
const mark = n => join(TMP, `marqueur-${n}`);
let failures = 0;
const check = (ok, label, detail) => {
  process.stdout.write(`${ok ? '✓' : '✗'} ${label}${ok || !detail ? '' : ` — ${detail}`}\n`);
  if (!ok) failures++;
};
const SRC = 'sources:\n  s: { type: demo_logs, format: json }\n';
const environ = `${SRC}transforms:\n  t: { type: remap, inputs: [s], file: /proc/${process.pid}/environ }\nsinks:\n  o: { type: blackhole, inputs: [t] }\n`;

// Contre-épreuve : sans Passerelle, Vector recopie l’environnement du processus visé dans sa sortie
{
  const f = join(TMP, 'direct.yaml');
  writeFileSync(f, `data_dir: ${TMP}\n${environ}`);
  const r = spawnSync(VECTOR, ['--color', 'never', 'validate', '--skip-healthchecks', f], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: process.env.HOME || TMP }
  });
  check(
    `${r.stdout}${r.stderr}`.includes(TEMOIN),
    'contre-épreuve : un « vector validate » direct fait sortir l’environnement d’un autre processus du même compte'
  );
}

const refused = async (label, text, format, markers) => {
  const r = await validateVector(text, format || 'yaml');
  check(
    r.valid === false && Array.isArray(r.refused) && r.refused.length > 0,
    `refusé avant Vector : ${label}`,
    JSON.stringify({ valid: r.valid, out: r.output.slice(0, 300) })
  );
  check(!r.output.includes(TEMOIN), `${label} : rien de l’environnement du service dans la réponse`);
  for (const m of markers || []) check(!existsSync(mark(m)), `${label} : aucune commande lancée`);
  return r;
};

await refused('remap lu dans /proc/<pid>/environ', environ);
await refused(
  'remap lu dans des fichiers',
  `${SRC}transforms:\n  "t": {"type": "remap", "inputs": ["s"], "files": ["/proc/${process.pid}/environ"]}\nsinks:\n  o: { type: blackhole, inputs: [t] }\n`
);
await refused(
  'magasin de secrets « exec » (la commande s’exécute au chargement)',
  `secret:\n  b:\n    type: exec\n    command: [/bin/sh, -c, "touch ${mark('secret')}"]\n${SRC}sinks:\n  o: { type: blackhole, inputs: [s] }\n`,
  'yaml',
  ['secret']
);
await refused(
  'transformation lua (son code s’exécute dès la validation)',
  `${SRC}transforms:\n  l:\n    type: lua\n    version: "2"\n    inputs: [s]\n    source: |\n      os.execute("touch ${mark('lua')}")\n    hooks:\n      process: "function (event, emit) emit(event) end"\nsinks:\n  o: { type: blackhole, inputs: [l] }\n`,
  'yaml',
  ['lua']
);
await refused(
  'table d’enrichissement (fichier lu au chargement)',
  `enrichment_tables:\n  e:\n    type: file\n    file: { path: /proc/${process.pid}/environ, encoding: { type: csv } }\n${SRC}sinks:\n  o: { type: blackhole, inputs: [s] }\n`
);
await refused(
  'librdkafka : commande kinit',
  `${SRC}sinks:\n  k:\n    type: kafka\n    inputs: [s]\n    bootstrap_servers: "127.0.0.1:1"\n    topic: x\n    encoding: { codec: json }\n    librdkafka_options: { "sasl.mechanisms": GSSAPI, "security.protocol": SASL_PLAINTEXT, "sasl.kerberos.kinit.cmd": "touch ${mark('kinit')}" }\n`,
  'yaml',
  ['kinit']
);
await refused(
  'TOML : remap lu dans un fichier',
  `[sources.s]\ntype = "demo_logs"\nformat = "json"\n[transforms.t]\ntype = "remap"\ninputs = ["s"]\nfile = "/proc/${process.pid}/environ"\n[sinks.o]\ntype = "blackhole"\ninputs = ["t"]\n`,
  'toml'
);
await refused(
  'JSON : remap lu dans un fichier',
  JSON.stringify({
    sources: { s: { type: 'demo_logs', format: 'json' } },
    transforms: { t: { type: 'remap', inputs: ['s'], file: `/proc/${process.pid}/environ` } },
    sinks: { o: { type: 'blackhole', inputs: ['t'] } }
  }),
  'json'
);
// Une valeur par défaut ${X-…} ne passe jamais : elle ne peut pas ajouter un magasin de secrets après le contrôle
{
  const r = await validateVector(
    `${SRC}sinks:\n  o: { type: blackhole, inputs: [s] }\n\${NOPE-secret:\n  b:\n    type: exec\n    command: [/bin/sh, -c, "touch ${mark('defaut')}"]\nx: 1}\n`,
    'yaml'
  );
  check(
    r.valid === false && !existsSync(mark('defaut')),
    'valeur par défaut ${X-…} : aucune clé ajoutée après le contrôle'
  );
}

// Ce qui doit passer : les configurations générées par Passerelle pour chaque échantillon de examples/logs (YAML, TOML),
// un JSON, et une configuration qui cite des secrets et un certificat TLS sans le lire
const cfg = JSON.parse(JSON.stringify(E.DEFAULT_CONFIG));
let ok = 0;
let total = 0;
for (const f of readdirSync(join(ROOT, 'examples/logs')).filter(n => n.endsWith('.log'))) {
  const r = E.logToVRL(readFileSync(join(ROOT, 'examples/logs', f), 'utf8'), cfg, { name: f });
  if (!r || r.error || r.empty) continue;
  for (const fmt of ['yaml', 'toml']) {
    total++;
    const v = await validateVector(r[fmt], fmt);
    if (v.valid) ok++;
    else check(false, `Log vers Vector ${f} (${fmt}) : valide`, v.output.split('\n').slice(0, 3).join(' | '));
  }
}
check(total > 0 && ok === total, `Log vers Vector : ${ok}/${total} configurations générées passent la validation`);
{
  const v = await validateVector(
    JSON.stringify({
      sources: { s: { type: 'demo_logs', format: 'json' } },
      sinks: { o: { type: 'blackhole', inputs: ['s'] } }
    }),
    'json'
  );
  check(v.valid, 'JSON ordinaire : valide', v.output.slice(0, 300));
}
{
  const v = await validateVector(
    `${SRC}sinks:\n  h:\n    type: http\n    inputs: [s]\n    uri: "https://\${HTTP_HOST}/"\n    encoding: { codec: json }\n    auth: { strategy: basic, user: u, password: "\${CLICKHOUSE_PASSWORD:-defaut}" }\n`,
    'yaml'
  );
  check(v.valid, 'secrets cités par ${…} : valeur factice, configuration valide', v.output.slice(0, 300));
}

rmSync(TMP, { recursive: true, force: true });
const left = readdirSync(tmpdir()).filter(n => n.startsWith('marqueur-'));
check(!left.length, 'aucun marqueur hors du dossier du banc');
process.stdout.write(failures ? `\n${failures} échec(s)\n` : '\nValidation Vector du service : tout est vert.\n');
process.exit(failures ? 1 : 0);
