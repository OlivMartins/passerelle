/*
 * Remplace des mots et des phrases dans un exemple (examples/en.json). À part : scripts/demo.mjs s’en sert aussi.
 */
const escapeRe = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Du plus long au plus court, et sur des mots entiers : « Erreurs hier » avant « Erreurs »
export function exampleTranslator(words) {
  const keys = Object.keys(words || {}).sort((a, b) => b.length - a.length);
  if (!keys.length) return text => text;
  const re = new RegExp(`(?<![\\p{L}\\p{N}_])(?:${keys.map(escapeRe).join('|')})(?![\\p{L}\\p{N}_])`, 'gu');
  return text => text.replace(re, m => words[m]);
}
