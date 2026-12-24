/* Passerelle — moteur : écrire une valeur dans un rapport (durée, nombre, cellule Markdown, HTML) */
import { locale } from '../i18n/index.js';

// Une durée ou un nombre de lignes, en clair : 85 ms, 1,2 s ; 850, 1,2 M
export const eqMs = ms =>
  ms >= 1000
    ? `${(ms / 1000).toLocaleString(locale(), { maximumFractionDigits: 1 })} s`
    : `${ms < 10 ? ms.toLocaleString(locale(), { maximumFractionDigits: 1 }) : Math.round(ms)} ms`;
export const eqCount = n =>
  n >= 1e4 ? n.toLocaleString(locale(), { notation: 'compact', maximumFractionDigits: 1 }) : n.toLocaleString(locale());
export const eqMd = s =>
  String(s === undefined || s === null ? '' : s)
    .replace(/\|/g, '\\|')
    .replace(/\n/g, ' ');
export const eqHtml = s =>
  String(s === undefined || s === null ? '' : s).replace(
    /[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );
