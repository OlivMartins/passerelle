/*
 * Lecteurs lexicaux de ClickHouse et de VRL : ils rendent le texte réduit à son code. Chaînes, identifiants cités et
 * commentaires y sont remplacés par une marque. Écrits pour le banc, sans rien reprendre du moteur : un défaut de
 * citation dans le moteur ne doit pas se retrouver dans son contrôle.
 */
const blank = (out, mark) => out.push(' ', mark, ' ');

// Chaîne ou identifiant cité, de s[i] (le délimiteur) à sa fermeture : \x échappe, et le délimiteur doublé aussi en SQL
function quoted(s, i, doubled) {
  const q = s[i];
  let j = i + 1;
  for (; j < s.length; j++) {
    if (s[j] === '\\') j++;
    else if (s[j] === q) {
      if (doubled && s[j + 1] === q) j++;
      else return j + 1;
    }
  }
  return -1;
}

// ClickHouse : 'chaîne', `nom`, "nom", -- et # jusqu’à la fin de la ligne, /* … */ (imbriqués, comme dans ClickHouse)
export function codeSQL(s) {
  const out = [];
  for (let i = 0; i < s.length; ) {
    const c = s[i];
    if (c === "'" || c === '`' || c === '"') {
      const end = quoted(s, i, true);
      if (end < 0) return { code: out.join(''), open: `${c} ouvert et jamais refermé` };
      blank(out, c === "'" ? '§s' : '§i');
      i = end;
    } else if ((c === '-' && s[i + 1] === '-') || (c === '#' && (s[i + 1] === ' ' || s[i + 1] === '!'))) {
      const end = s.indexOf('\n', i);
      if (end < 0) break;
      i = end;
    } else if (c === '/' && s[i + 1] === '*') {
      let depth = 1;
      let j = i + 2;
      for (; j < s.length && depth; j++) {
        if (s[j] === '*' && s[j + 1] === '/') {
          depth--;
          j++;
        } else if (s[j] === '/' && s[j + 1] === '*') {
          depth++;
          j++;
        }
      }
      if (depth) return { code: out.join(''), open: 'commentaire jamais refermé' };
      blank(out, '');
      i = j;
    } else {
      out.push(c);
      i++;
    }
  }
  return { code: out.join('') };
}

// VRL : "chaîne" (et chemin cité), s'brute', r'motif', t'date', # jusqu’à la fin de la ligne
export function codeVRL(s) {
  const out = [];
  for (let i = 0; i < s.length; ) {
    const c = s[i];
    const raw = /[srt]/.test(c) && s[i + 1] === "'" && !/[\w@]/.test(s[i - 1] || '');
    if (c === '"' || raw) {
      const end = quoted(s, raw ? i + 1 : i, false);
      if (end < 0) return { code: out.join(''), open: `${raw ? `${c}'` : c} ouvert et jamais refermé` };
      blank(out, '§s');
      i = end;
    } else if (c === '#') {
      const end = s.indexOf('\n', i);
      if (end < 0) break;
      i = end;
    } else {
      out.push(c);
      i++;
    }
  }
  return { code: out.join('') };
}

// Lignes d’un CSV à point-virgule, cellules décodées
export function cellsCSV(s) {
  const rows = [[]];
  let cell = '';
  let inside = false;
  const text = s.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inside) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else inside = false;
    } else if (c === '"') inside = true;
    else if (c === ';' || c === ',' || c === '\n') {
      rows[rows.length - 1].push(cell);
      cell = '';
      if (c === '\n') rows.push([]);
    } else if (c !== '\r') cell += c;
  }
  rows[rows.length - 1].push(cell);
  return rows;
}
