/*
 * Exemples de la page (examples/index.json), dans la langue en cours. Leurs fichiers sont en français ; examples/en.json
 * donne, par section, les noms et les textes à remplacer : un seul jeu de fichiers, le même pour les deux langues.
 */
import FILES from 'passerelle:examples';
import { lang, tr } from '../i18n/index.js';
import { exampleTranslator } from './mots.js';

const cache = {};
function inLanguage(kind, l) {
  const key = `${kind} ${l}`;
  if (!cache[key]) {
    const put = l === 'en' ? exampleTranslator(FILES.en[kind]) : t => t;
    cache[key] = FILES[kind].map(e => ({ file: put(e.file), text: put(e.text) }));
  }
  return cache[key];
}
// Les exemples d’une section : [{ title, file, text }]
export const examplesOf = kind => FILES[kind].map((e, i) => ({ title: tr(e.title), ...inLanguage(kind, lang())[i] }));
// L’exemple ouvert dans l’autre langue, repris dans celle-ci ; null si le texte n’est pas celui d’un exemple
export function sameExample(kind, text) {
  for (const l of ['fr', 'en']) {
    const i = inLanguage(kind, l).findIndex(e => e.text === text);
    if (i >= 0) return inLanguage(kind, lang())[i];
  }
  return null;
}
