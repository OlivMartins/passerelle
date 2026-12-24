/* Passerelle — moteur : lecture d’une spécification Vega de Kibana, écrite en HJSON ou en JSON */
import { fr } from '../i18n/index.js';

/*
 * HJSON (hjson.github.io), la syntaxe de l’éditeur Vega de Kibana : du JSON où les commentaires sont permis, les virgules
 * facultatives en fin de ligne, les clés et les textes d’une ligne écrits sans guillemets, et les textes longs entre '''.
 */
export function parseHJSON(text) {
  const s = String(text || '');
  let i = 0;
  let depth = 0;
  const bad = what => {
    throw new Error(fr`spécification illisible, ligne ${s.slice(0, i).split('\n').length} : ${what}`);
  };
  const blank = () => {
    for (;;) {
      while (i < s.length && /[\s\uFEFF]/.test(s[i])) i++;
      if (s[i] === '#' || s.startsWith('//', i)) while (i < s.length && s[i] !== '\n') i++;
      else if (s.startsWith('/*', i)) {
        const end = s.indexOf('*/', i + 2);
        i = end < 0 ? s.length : end + 2;
      } else return;
    }
  };
  const quoted = q => {
    let out = '';
    for (i++; i < s.length && s[i] !== q; i++) {
      if (s[i] !== '\\') {
        out += s[i];
        continue;
      }
      const c = s[++i];
      if (c === 'u') {
        out += String.fromCharCode(parseInt(s.slice(i + 1, i + 5), 16));
        i += 4;
      } else out += { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f' }[c] || c;
    }
    if (i >= s.length) bad(fr`guillemet non fermé`);
    i++;
    return out;
  };
  // Texte sur plusieurs lignes : le retrait de sa première ligne est ôté de toutes
  const long = () => {
    const line = s.lastIndexOf('\n', i) + 1;
    const indent = i - line;
    const end = s.indexOf("'''", i + 3);
    if (end < 0) bad(fr`texte ''' non fermé`);
    const body = s.slice(i + 3, end);
    i = end + 3;
    const lines = body.split('\n');
    if (!lines[0].trim()) lines.shift();
    if (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    return lines.map(l => (l.slice(0, indent).trim() ? l : l.slice(indent))).join('\n');
  };
  const bare = () => {
    const start = i;
    while (i < s.length && s[i] !== '\n') i++;
    const raw = s.slice(start, i);
    // Nombre, booléen ou null suivi d’une virgule, d’une fermeture ou d’un commentaire
    const m = /^(true|false|null|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\s*(?=$|[,\]}#]|\/\/|\/\*)/.exec(raw.trimEnd());
    if (m) {
      i = start + m[0].length;
      return JSON.parse(m[1]);
    }
    if (!raw.trim() || /^[,\]}]/.test(raw)) bad(fr`valeur attendue`);
    return raw.trim();
  };
  const key = () => {
    if (s[i] === '"' || s[i] === "'") return quoted(s[i]);
    const m = /^[^\s:,[\]{}]+/.exec(s.slice(i, i + 200));
    if (!m) bad(fr`clé attendue`);
    i += m[0].length;
    return m[0];
  };
  const value = () => {
    blank();
    if (s.startsWith("'''", i)) return long();
    if (s[i] === '"' || s[i] === "'") return quoted(s[i]);
    if (s[i] === '{') return object('}');
    if (s[i] === '[') {
      if (++depth > 200) bad(fr`trop imbriquée`);
      const out = [];
      i++;
      for (;;) {
        blank();
        if (s[i] === ',') i++;
        else if (s[i] === ']') {
          i++;
          depth--;
          return out;
        } else if (i >= s.length) bad(fr`liste non fermée`);
        else out.push(value());
      }
    }
    return bare();
  };
  const object = close => {
    if (++depth > 200) bad(fr`trop imbriquée`);
    const out = {};
    if (close) i++;
    for (;;) {
      blank();
      if (s[i] === ',') i++;
      else if (close ? s[i] === close : i >= s.length) {
        if (close) i++;
        depth--;
        return out;
      } else if (i >= s.length) bad(fr`objet non fermé`);
      else {
        const k = key();
        blank();
        if (s[i] !== ':') bad(fr`« : » attendu après ${k}`);
        i++;
        const v = value();
        if (k !== '__proto__') out[k] = v;
      }
    }
  };
  blank();
  // L’accolade du document est facultative
  return s[i] === '{' ? object('}') : object('');
}
