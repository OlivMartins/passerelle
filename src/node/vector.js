/* Passerelle — validation d’une configuration Vector par « vector validate » */
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runProcess } from './common.js';
import { opsWithSpan } from './ops.js';
import { fr } from '../i18n/index.js';

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);

/*
 * Ce que la validation refuse avant d’appeler « vector validate » (audit de sécurité n° 3).
 * Vector tourne sous le compte du service et sa sortie revient à l’appelant. Tout ce qui lui fait lire un fichier,
 * lancer une commande ou exécuter du code dès le chargement est donc refusé : un fichier lu peut être
 * /proc/<pid du service>/environ (le jeton d’API, le mot de passe ClickHouse), ou un fichier de jeton.
 * La règle porte sur l’arbre que Vector lui-même tire du texte (« vector convert-config ») : pas d’écart de lecture
 * entre ce qui est contrôlé et ce qui est validé.
 */
const TLS_FILES = new Set(['ca_file', 'crt_file', 'key_file']);
const KAFKA_RISKY = /location|cmd|plugin|library|engine|keytab|interceptor|file|path|dir/i;
const SYSTEM_PATH = /^\/(proc|sys)(\/|$)/;
export function vectorRefusals(tree, dataDir) {
  const out = [];
  const refuse = (where, why) => {
    if (!out.some(r => r.where === where)) out.push({ where, why });
  };
  if (!isObj(tree)) return [{ where: '(configuration)', why: fr`Vector n’en a tiré aucun objet` }];
  if (isObj(tree.secret) && Object.keys(tree.secret).length)
    refuse('secret', fr`magasin de secrets : Vector lance une commande ou lit un fichier dès le chargement`);
  if (isObj(tree.enrichment_tables) && Object.keys(tree.enrichment_tables).length)
    refuse('enrichment_tables', fr`table d’enrichissement : Vector lit le fichier (CSV, base GeoIP) dès le chargement`);
  const g = isObj(tree.global) ? tree.global : {};
  if (g.data_dir != null && g.data_dir !== dataDir)
    refuse('data_dir', fr`le service fixe data_dir pendant la validation`);
  const walk = (node, where, parent) => {
    if (Array.isArray(node)) return node.forEach((x, i) => walk(x, `${where}[${i}]`, parent));
    if (typeof node === 'string') {
      if (/^file:/i.test(node)) refuse(where, fr`adresse file: (lecture d’un fichier)`);
      else if (SYSTEM_PATH.test(node)) refuse(where, fr`chemin sous /proc ou /sys`);
      return;
    }
    if (!isObj(node)) return;
    for (const [k, v] of Object.entries(node)) {
      if (v === null || v === undefined) continue;
      const at = `${where}.${k}`;
      if (k === 'file' || k === 'files') refuse(at, fr`programme lu dans un fichier : mettez le VRL dans « source »`);
      else if (k === 'data_dir') refuse(at, fr`data_dir de composant : le service le fixe pendant la validation`);
      else if (/_(file|path)$/.test(k) && !(TLS_FILES.has(k) && parent === 'tls'))
        refuse(at, fr`fichier lu dès le chargement (identifiants, configuration)`);
      if (k === 'librdkafka_options' && isObj(v)) {
        for (const o of Object.keys(v))
          if (KAFKA_RISKY.test(o))
            refuse(
              `${at}.${o}`,
              fr`option librdkafka qui lit un fichier, charge une bibliothèque ou lance une commande`
            );
        continue;
      }
      walk(v, at, k);
    }
  };
  for (const kind of ['sources', 'transforms', 'sinks']) {
    const comps = isObj(tree[kind]) ? tree[kind] : {};
    for (const [id, c] of Object.entries(comps)) {
      if (isObj(c) && c.type === 'lua')
        refuse(`${kind}.${id}`, fr`transformation lua : son code s’exécute dès la validation`);
      walk(c, `${kind}.${id}`, kind);
    }
  }
  // Le reste de la racine, hors tests (que « vector validate » ne joue pas) et hors ce qui est déjà jugé
  for (const [k, v] of Object.entries(tree))
    if (!['sources', 'transforms', 'sinks', 'tests', 'secret', 'enrichment_tables'].includes(k))
      walk(k === 'global' && isObj(v) ? Object.assign({}, v, { data_dir: null }) : v, k, k);
  return out;
}

// Les références ${…} sont remplacées ici par la valeur factice « validation », valeur par défaut comprise
// (${NOM:-x}, ${NOM-x}, ${NOM:?x}, ${NOM?x}) : une valeur par défaut, écrite par l’appelant, pourrait sinon ajouter
// des clés que « convert-config » n’aurait pas vues (il n’interpole pas). « $$ » reste l’échappement de Vector, et un
// $NOM sans accolades reste à Vector, qui le signale s’il manque (un « $ » du VRL oublié sans « $$ »).
export function interpolateForValidation(text) {
  const names = new Set();
  const body = String(text).replace(/\$\$|\$\{[^}]*\}/g, m => {
    if (m === '$$') return m;
    const name = /^\$\{(\w+)/.exec(m);
    if (name) names.add(name[1]);
    return 'validation';
  });
  return { body, names };
}

const clean = (s, dir) =>
  String(s)
    .replace(/\x1b\[[0-9;]*m/g, '')
    .split('\n')
    .filter(l => l.trim() && !/librdkafka|rdkafka::|base_producer|Log level is enabled/.test(l))
    .join('\n')
    .replaceAll(dir, '<tmp>');

export async function validateVector(text, format) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'passerelle-'));
  try {
    const dataDir = path.join(dir, 'data');
    await fsp.mkdir(dataDir);
    let ext = format === 'toml' ? 'toml' : format === 'json' ? 'json' : 'yaml';
    const { body: interpolated, names } = interpolateForValidation(text);
    let body = interpolated;
    // JSON : relu ici, puis écrit en YAML (le JSON en est un sous-ensemble) : « convert-config » ne relit pas un
    // fichier déjà au format demandé, et Vector valide ensuite le même texte
    if (ext === 'json') {
      let o;
      try {
        o = JSON.parse(body);
      } catch (e) {
        return { valid: false, exit_code: null, output: fr`JSON illisible : ${e.message}` };
      }
      if (!isObj(o)) return { valid: false, exit_code: null, output: fr`JSON : un objet est attendu` };
      body = JSON.stringify(Object.assign(o, { data_dir: dataDir }), null, 2);
      ext = 'yaml';
    } else if (ext === 'yaml')
      body = /^data_dir:/m.test(body)
        ? body.replace(/^data_dir:.*$/m, `data_dir: ${dataDir}`)
        : `data_dir: ${dataDir}\n${body}`;
    if (ext === 'toml')
      body = /^data_dir\s*=/m.test(body)
        ? body.replace(/^data_dir\s*=.*$/m, `data_dir = ${JSON.stringify(dataDir)}`)
        : `data_dir = ${JSON.stringify(dataDir)}\n${body}`;
    const file = path.join(dir, `vector.${ext}`);
    await fsp.writeFile(file, body, { mode: 0o600 });
    // Vector ne reçoit aucun secret du service : sa sortie revient au client. Les variables citées valent
    // « validation » : on valide la structure, pas les secrets.
    const env = {};
    for (const [k, v] of Object.entries(process.env))
      if (k === 'PATH' || k === 'HOME' || k === 'TZ' || k.startsWith('VECTOR_')) env[k] = v;
    for (const n of names) env[n] = 'validation';
    // Vector 0.57 et suivants : l’interpolation que demande l’en-tête des configurations générées (sauf réglage contraire du service)
    if (env.VECTOR_DANGEROUSLY_ALLOW_ENV_VAR_INTERPOLATION === undefined)
      env.VECTOR_DANGEROUSLY_ALLOW_ENV_VAR_INTERPOLATION = 'true';
    const bin = process.env.PASSERELLE_VECTOR_BIN || 'vector';
    const span = { 'process.executable.name': path.basename(bin) };
    // 1. Vector lit la configuration sans rien charger ni exécuter, et rend son arbre : la règle s’y applique
    const tree = path.join(dir, 'arbre.json');
    const conv = await opsWithSpan('vector.convert-config', 1, span, () =>
      runProcess(bin, ['--color', 'never', 'convert-config', '--output-format', 'json', file, tree], env, 30000)
    );
    let parsed = null;
    try {
      parsed = JSON.parse(await fsp.readFile(tree, 'utf8'));
    } catch {
      parsed = null;
    }
    if (conv.code !== 0 || parsed === null) {
      const said = clean(`${conv.stdout}\n${conv.stderr}`, dir)
        .split('\n')
        .filter(l => !/^Converting /.test(l))
        .join('\n');
      const output = /unrecognized subcommand/.test(said)
        ? fr`validation refusée : ce Vector ne connaît pas « convert-config », dont le service a besoin pour lire la configuration avant de la valider. Installez une version récente de Vector (0.59 est celle de la CI).`
        : said || fr`Vector n’a pas pu lire la configuration.`;
      return { valid: false, exit_code: conv.code || 1, output };
    }
    const refused = vectorRefusals(parsed, dataDir);
    if (refused.length)
      return {
        valid: false,
        exit_code: null,
        refused,
        output: [
          fr`Refusé par Passerelle avant toute exécution de Vector : la validation du service ne lit aucun fichier, ne lance aucune commande et n’exécute aucun code.`,
          ...refused.map(r => fr`- ${r.where} : ${r.why}`),
          fr`Validez ces éléments sur la machine de Vector (vector validate), ou avec passerelle verify pipelines.`
        ].join('\n')
      };
    // 2. La validation elle-même, sur le texte contrôlé
    const r = await opsWithSpan('vector.validate', 1, span, () =>
      runProcess(bin, ['--color', 'never', 'validate', '--skip-healthchecks', file], env, 90000)
    );
    return { valid: r.code === 0, exit_code: r.code, output: clean(r.stdout + '\n' + r.stderr, dir) };
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
}
