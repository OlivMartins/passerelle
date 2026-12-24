/*
 * Passerelle — éléments communs au serveur et à la ligne de commande : version, journal, sortie en erreur,
 * références ${VAR}, erreur HTTP, compteur de validations, processus externes, lecture de dossiers.
 * Ne dépend de rien d'autre que de Node.js : les autres fichiers de src/node en dépendent.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fr } from '../i18n/index.js';

export const VERSION = '1.16.1';
export function log(level, msg, extra) {
  const line = Object.assign({ ts: new Date().toISOString(), level, msg }, extra || {});
  (level === 'error' || level === 'warn' ? process.stderr : process.stdout).write(JSON.stringify(line) + '\n');
}
export function fail(msg, code) {
  process.stderr.write(fr`passerelle : ${msg}\n`);
  process.exit(code || 1);
}
export const ENV_REF = /^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/;
export function expand(s) {
  return String(s || '').replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (m, v) => process.env[v] || '');
}
// Validations en cours : le serveur en limite le nombre, l'exploitation le publie (métrique passerelle_validation_jobs_running)
export const jobs = { running: 0 };
export class HttpError extends Error {
  constructor(status, msg) {
    super(msg);
    this.status = status;
  }
}
export function runProcess(bin, args, env, timeout) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { env, timeout, maxBuffer: 4 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      if (err && err.code === 'ENOENT')
        return reject(
          new HttpError(503, fr`binaire introuvable : ${bin}. Installez Vector ou définissez PASSERELLE_VECTOR_BIN.`)
        );
      if (err && err.killed) return reject(new HttpError(504, fr`validation interrompue : délai dépassé`));
      resolve({
        code: err ? (typeof err.code === 'number' ? err.code : 1) : 0,
        stdout: String(stdout),
        stderr: String(stderr)
      });
    });
  });
}
// En parcourant un dossier, ni la configuration de Passerelle ni le dossier des acceptations d’AI help ne sont des
// entrées à traduire (un fichier nommé explicitement reste lu)
export const SKIP_FILE = /^passerelle\.ya?ml$/i;
export const SKIP_DIR = /^(ai-help|node_modules|\..+)$/;
export function collect(inputs, exts) {
  const out = [];
  const walk = (p, explicit) => {
    let st;
    try {
      st = fs.statSync(p);
    } catch {
      fail(fr`introuvable : ${p}`);
    }
    if (st.isDirectory()) {
      if (!explicit && SKIP_DIR.test(path.basename(p))) return;
      fs.readdirSync(p)
        .sort()
        .forEach(n => walk(path.join(p, n), false));
    } else if (explicit || (exts.test(p) && !SKIP_FILE.test(path.basename(p)))) out.push(p);
  };
  inputs.forEach(p => walk(p, true));
  return out;
}
// Dossier de sortie (--out) : une erreur lisible plutôt qu’une pile Node.js
export function outDir(dir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch (e) {
    fail(
      fr`--out : impossible de créer le dossier ${dir} (${e.code === 'EEXIST' || e.code === 'ENOTDIR' ? fr`un fichier porte ce nom` : e.code || e.message})`
    );
  }
}
// Les pipelines d’un même dossier s’appellent entre eux (processeur pipeline) : ils sont lus ensemble. Un fichier
// « .yml.link » d’une intégration Elastic (elastic-package) désigne un pipeline partagé : on lit le fichier désigné.
export function ingestInputs(files) {
  return files.map(f => {
    const name = path.basename(f).replace(/\.(ya?ml|json)(\.link)?$/i, '');
    if (!/\.link$/i.test(f)) return { name, text: fs.readFileSync(f, 'utf8') };
    const target = path.resolve(path.dirname(f), fs.readFileSync(f, 'utf8').trim().split(/\s+/)[0] || '');
    if (!fs.existsSync(target)) fail(fr`${f} désigne ${target}, introuvable`);
    return { name, text: fs.readFileSync(target, 'utf8') };
  });
}
/*
 * Le délai d’une recherche (« timeout ») devient SETTINGS max_execution_time à la fin du SQL. Sous readonly = 1, ClickHouse
 * refuse toute la requête pour cette clause : elle est retirée, et c’est le délai de l’appel qui vaut.
 */
export const withoutDelay = sql => String(sql).replace(/\s+SETTINGS max_execution_time = \d+(\s*;?\s*)$/, '$1');
