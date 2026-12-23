/*
 * Passerelle — la langue côté Node.js : celle d’une commande, et celle de chaque requête du service.
 *
 *   commande   --lang fr|en, sinon PASSERELLE_LANG, sinon la langue du système (LC_ALL, LC_MESSAGES, LANG), sinon fr
 *   requête    ?lang=fr|en, sinon Accept-Language, sinon la langue du processus
 *
 * Le service traite plusieurs requêtes à la fois : chacune garde sa langue dans son contexte asynchrone.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { fr, isLang, lang, langSource, pickLang, setLang } from '../i18n/index.js';
import { fail } from './common.js';

const context = new AsyncLocalStorage();
langSource(() => context.getStore());

export const inLang = (l, fn) => context.run(isLang(l) ? l : lang(), fn);

export function requestLang(req) {
  const asked = /[?&]lang=(\w+)/.exec(req.url || '');
  if (asked && isLang(asked[1])) return asked[1];
  return pickLang(req.headers['accept-language']) || lang();
}

// Avant tout message : les erreurs d’une commande sont déjà dans la bonne langue. Rend les arguments sans --lang.
export function commandLang(argv, env = process.env) {
  setLang(pickLang(env.PASSERELLE_LANG) || pickLang(env.LC_ALL || env.LC_MESSAGES || env.LANG) || 'fr');
  const rest = [];
  for (let i = 0; i < argv.length; i++) {
    const inline = /^--lang=(.*)$/.exec(argv[i]);
    if (!inline && argv[i] !== '--lang') {
      rest.push(argv[i]);
      continue;
    }
    const l = inline ? inline[1] : argv[++i];
    if (!isLang(l)) fail(fr`--lang attend fr ou en, pas « ${l === undefined ? '' : l} »`);
    setLang(l);
  }
  return rest;
}
