#!/usr/bin/env node
/*
 * Ce que la documentation dit de télécharger existe-t-il ? La 1.11.1 a été fusionnée et citée par le
 * README huit jours avant d’être publiée : la commande d’installation répondait 404, et la version téléchargeable
 * gardait une faille corrigée.
 *
 *   node scripts/publication.mjs                contrôle les liens de téléchargement du dépôt, l’archive de la version et
 *                                               la page en ligne
 *   node scripts/publication.mjs --tag v1.2.3   contrôle que l’étiquette porte la version de package.json (release.yml)
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const rd = p => readFileSync(join(ROOT, p), 'utf8');
const { version } = JSON.parse(rd('package.json'));
const fail = msg => {
  console.error(`✗ ${msg}`);
  process.exitCode = 1;
};

// Un fichier présent renvoie vers le stockage de GitHub, un absent répond 404 : rien n’est téléchargé
async function reach(url) {
  for (let next = url, hops = 0; hops < 5; hops++) {
    const r = await fetch(next, { method: 'HEAD', redirect: 'manual' });
    if (r.status < 300 || r.status >= 400) return r.status;
    next = new URL(r.headers.get('location'), next);
    if (next.hostname !== 'github.com') return 200;
  }
  return 'trop de redirections';
}

const at = process.argv.indexOf('--tag');
if (at >= 0) {
  const tag = process.argv[at + 1];
  if (tag === `v${version}`) console.log(`✓ étiquette ${tag} : version ${version}`);
  else fail(`étiquette ${tag}, mais package.json dit ${version} : l’archive porterait un autre nom que sa release`);
} else {
  const BASE = 'https://github.com/OlivMartins/passerelle/releases';
  const ONLINE = 'https://olivmartins.github.io/passerelle/';
  const files = [
    'README.md',
    'README.en.md',
    ...readdirSync(join(ROOT, 'docs'))
      .filter(f => f.endsWith('.md'))
      .map(f => `docs/${f}`)
  ];
  const links = new Map();
  let missing = false;
  for (const f of files)
    for (const [url] of rd(f).matchAll(
      /https:\/\/(?:github\.com\/OlivMartins\/passerelle\/releases\/[\w./-]*download\/[\w./-]+|olivmartins\.github\.io\/passerelle\/)/g
    ))
      links.set(url, (links.get(url) || new Set()).add(f));
  const archive = `${BASE}/download/v${version}/passerelle-${version}-linux-x86_64.tar.gz`;
  for (const url of [archive, `${archive}.sha256`]) links.set(url, (links.get(url) || new Set()).add('package.json'));
  for (const [url, from] of links) {
    let status;
    try {
      status = await reach(url);
      // Après une release, la page en ligne se déploie en même temps que ce contrôle : trois minutes lui sont laissées
      for (let n = 0; status !== 200 && url === ONLINE && n < 6; n++) {
        await new Promise(res => setTimeout(res, 30000));
        status = await reach(url);
      }
    } catch (e) {
      status = e.cause ? e.cause.code || e.cause.message : e.message;
    }
    const where = `${url.replace(`${BASE}/`, '')} (${[...from].join(', ')})`;
    if (status === 200) console.log(`✓ ${where}`);
    else if (url === ONLINE) fail(`${where} : ${status}. Voir .github/workflows/pages.yml`);
    else {
      fail(`${where} : ${status}`);
      missing = true;
    }
  }
  if (missing)
    console.error(
      `\nLa version ${version} est annoncée mais ne se télécharge pas : publiez sa release (étiquette v${version}).`
    );
}
