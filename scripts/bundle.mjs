/*
 * Assemblage des modules de src/ par esbuild (la seule dépendance de construction, avec postject pour le binaire).
 *
 *   bundleUI()      le script de l'interface : src/ui/app.js et ce qu'il importe du moteur, en un IIFE sans dépendance.
 *                   scripts/build.mjs l'insère dans src/ui/index.html.
 *   bundleServer()  le serveur et la ligne de commande : src/server.js, src/node/ et le moteur, en un seul fichier
 *                   CommonJS (celui du binaire autonome et de l'image conteneur). Les tests des commandes le construisent
 *                   de la même façon, pour éprouver ce qui est livré.
 *
 * Le moteur (src/engine) n'importe rien d'autre que ses propres modules et les textes des deux langues (src/i18n) : il
 * tourne dans l'un comme dans l'autre.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build, transformSync } from 'esbuild';
import { textHash } from '../src/i18n/index.js';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const rd = p => readFileSync(join(ROOT, p), 'utf8');

// Exemples de l'interface : examples/index.json et les fichiers qu'il désigne
function examples() {
  const index = JSON.parse(rd('examples/index.json'));
  const out = {};
  for (const [kind, list] of Object.entries(index)) {
    out[kind] = list.map(e => ({ title: e.title, file: basename(e.file), text: rd(join('examples', e.file)) }));
  }
  // Le même exemple en anglais : les noms et les textes à remplacer, par section (src/ui/exemples.js)
  out.en = JSON.parse(rd('examples/en.json'));
  return out;
}

/*
 * Les catalogues anglais (src/i18n/en/) ont pour clé le texte français, déjà présent dans le code : le fichier livré
 * n’en garde qu’une empreinte (textHash), quatre fois plus courte.
 */
const catalogPlugin = {
  name: 'passerelle-catalogues',
  setup(b) {
    b.onLoad({ filter: /src[\\/]i18n[\\/]en[\\/][\w-]+\.js$/ }, async args => {
      const texts = Object.entries((await import(pathToFileURL(args.path).href)).default);
      const short = Object.fromEntries(texts.map(([k, v]) => [textHash(k), v]));
      if (Object.keys(short).length !== texts.length)
        throw new Error(`${args.path} : deux textes ont la même empreinte`);
      return {
        contents: `import { catalogue } from '../index.js';\nexport default catalogue(${JSON.stringify(short)}, true);`,
        loader: 'js'
      };
    });
  }
};

async function bundle({ plugins = [], ...options }) {
  const result = await build({
    absWorkingDir: ROOT,
    bundle: true,
    write: false,
    charset: 'utf8',
    legalComments: 'none',
    logLevel: 'silent',
    plugins: [catalogPlugin, ...plugins],
    ...options
  });
  return result.outputFiles[0].text;
}

// « import EXAMPLES from 'passerelle:examples' » : les exemples, lus au moment de la construction
const examplesPlugin = {
  name: 'passerelle-examples',
  setup(b) {
    b.onResolve({ filter: /^passerelle:examples$/ }, () => ({ path: 'examples', namespace: 'passerelle' }));
    b.onLoad({ filter: /.*/, namespace: 'passerelle' }, () => ({
      contents: `export default ${JSON.stringify(examples())};`,
      loader: 'js'
    }));
  }
};

// Un texte livré dans la page, sans ses espaces ni ses commentaires (un cinquième de son poids). Les noms restent : une
// erreur signalée par un utilisateur dit encore la fonction en cause
export const slimCSS = css => transformSync(css, { loader: 'css', minifyWhitespace: true, charset: 'utf8' }).code;

// Les modules ES sont toujours en mode strict ; esbuild n'écrit pas la directive dans un IIFE ou un fichier CommonJS
const STRICT = "'use strict';";

export function bundleUI() {
  return bundle({
    entryPoints: ['src/ui/app.js'],
    format: 'iife',
    platform: 'browser',
    target: 'esnext',
    banner: { js: STRICT },
    minifyWhitespace: true,
    plugins: [examplesPlugin]
  });
}

/*
 * Le module d’AI help de l’interface (src/ui/aihelp/), chargé à la demande : la page autonome n’en reçoit qu’une amorce.
 * Il est servi par le service (/ui/aihelp.js), qui l’embarque (import AIH_UI from 'passerelle:aihelp-ui').
 */
export function bundleAihUI() {
  return bundle({
    entryPoints: ['src/ui/aihelp/index.js'],
    format: 'iife',
    platform: 'browser',
    target: 'esnext',
    banner: { js: STRICT },
    minifyWhitespace: true,
    loader: { '.css': 'text' }
  });
}

/*
 * version : celle de package.json, qui remplace la version écrite en dur dans src/node/common.js.
 * outfile : si donné, le fichier est aussi écrit là.
 */
export async function bundleServer({ version, outfile } = {}) {
  const versionPlugin = {
    name: 'passerelle-version',
    setup(b) {
      if (!version) return;
      b.onLoad({ filter: /src[\\/]node[\\/]common\.js$/ }, args => {
        const src = readFileSync(args.path, 'utf8');
        const out = src.replace(/^export const VERSION = '[^']*';$/m, `export const VERSION = '${version}';`);
        if (!out.includes(`export const VERSION = '${version}';`)) {
          throw new Error('src/node/common.js : la ligne « export const VERSION = … » est introuvable');
        }
        return { contents: out, loader: 'js' };
      });
    }
  };
  const aihUI = await bundleAihUI();
  const aihPlugin = {
    name: 'passerelle-aihelp-ui',
    setup(b) {
      b.onResolve({ filter: /^passerelle:aihelp-ui$/ }, () => ({ path: 'aihelp-ui', namespace: 'passerelle-aih' }));
      b.onLoad({ filter: /.*/, namespace: 'passerelle-aih' }, () => ({
        contents: `export default ${JSON.stringify(aihUI)};`,
        loader: 'js'
      }));
    }
  };
  const js = await bundle({
    entryPoints: ['src/server.js'],
    format: 'cjs',
    platform: 'node',
    target: 'node24',
    // Dans un fichier CommonJS, import.meta.dirname est __dirname : le dossier où le binaire ou le paquet est posé
    define: { 'import.meta.dirname': '__dirname' },
    banner: { js: `${STRICT}\n/* Passerelle — binaire autonome : moteur de traduction + serveur + CLI */` },
    plugins: [versionPlugin, aihPlugin]
  });
  if (outfile) writeFileSync(outfile, js);
  return js;
}
