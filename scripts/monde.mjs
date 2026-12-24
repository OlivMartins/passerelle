#!/usr/bin/env node
/*
 * Contours des pays pour les cartes : écrit src/engine/monde.js depuis le TopoJSON « countries-110m » de world-atlas
 * (Natural Earth, domaine public ; world-atlas, licence ISC) et la table ISO 3166 de i18n-iso-countries (MIT).
 *
 *   npm pack world-atlas@2.0.2 i18n-iso-countries@7.14.0   (à décompresser)
 *   node scripts/monde.mjs …/countries-110m.json …/codes.json > src/engine/monde.js
 *
 * Coordonnées arrondies au demi-degré : assez pour situer un point, et un fichier de quelques dizaines de kilo-octets.
 */
import { readFileSync } from 'node:fs';

const [atlas, iso] = process.argv.slice(2).map(f => JSON.parse(readFileSync(f, 'utf8')));
const codes = new Map(iso.map(([a2, a3, n]) => [n, [a2, a3]]));
const { scale, translate } = atlas.transform;
const arcs = atlas.arcs.map(arc => {
  let x = 0;
  let y = 0;
  return arc.map(([dx, dy]) => [(x += dx) * scale[0] + translate[0], (y += dy) * scale[1] + translate[1]]);
});
const ring = list => {
  const pts = [];
  for (const i of list) pts.push(...(i < 0 ? [...arcs[~i]].reverse() : arcs[i]));
  const out = [];
  // Un contour qui passe l’antiméridien (Russie, Fidji) continue au-delà de 180°, sans revenir de l’autre côté
  for (let i = 1; i < pts.length; i++) {
    const turn = Math.round((pts[i][0] - pts[i - 1][0]) / 360) * 360;
    if (turn) pts[i] = [pts[i][0] - turn, pts[i][1]];
  }
  for (const [x, y] of pts) {
    const p = [Math.round(x * 2), Math.round(y * 2)];
    const last = out[out.length - 1];
    if (!last || last[0] !== p[0] || last[1] !== p[1]) out.push(p);
  }
  return out;
};
// Écarts successifs en base 36, « x,y » : le premier point est absolu
const code = pts =>
  pts
    .map(([x, y], i) => (i ? [x - pts[i - 1][0], y - pts[i - 1][1]] : [x, y]).map(n => n.toString(36)).join(','))
    .join(' ');
const lines = atlas.objects.countries.geometries
  // L’Antarctique n’a pas de contour fermé dans cette projection, et rien ne s’y connecte
  .filter(g => g.id !== '010')
  .map(g => {
    const [a2, a3] = codes.get(g.id) || ['', ''];
    const polygons = g.type === 'Polygon' ? [g.arcs] : g.arcs;
    // Les trous et les îles de moins de quatre points ne se voient pas à cette échelle
    const rings = polygons.map(p => ring(p[0])).filter(r => r.length > 3);
    return { a2, a3, name: g.properties.name, rings };
  })
  .filter(c => c.rings.length)
  .sort((a, b) => a.name.localeCompare(b.name, 'en'));
process.stdout.write(`/*
 * Contours des pays, écrits par scripts/monde.mjs. Données Natural Earth (domaine public), par world-atlas.
 * Une ligne par pays : code à deux lettres | code à trois lettres | nom anglais | contours, au demi-degré.
 */
export const WORLD = \`
${lines.map(c => [c.a2, c.a3, c.name.replace(/\`/g, '’'), c.rings.map(code).join(';')].join('|')).join('\n')}
\`;
`);
