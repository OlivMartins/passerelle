#!/usr/bin/env node
/*
 * Relit un rapport sans données (a-partager-….json) : ses requêtes masquées, retraduites avec le moteur de ce dépôt.
 *
 *   node scripts/partage.mjs a-partager.json            une ligne par requête, et ce qui a changé depuis le rapport
 *   node scripts/partage.mjs a-partager.json --n=12     l’élément 12 : requête masquée, SQL, remarques, écarts, erreurs
 *
 * « changé » : le verdict ou les remarques ne sont plus ceux du rapport, soit que le moteur ait été corrigé depuis, soit que le
 * masquage ait perdu ce dont ils dépendaient.
 */
import '../tests/francais.mjs';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as E from '../src/engine/index.js';

export function shareReader(rep) {
  if (rep.format !== E.SHARE_FORMAT) throw new Error(`format ${rep.format} : ${E.SHARE_FORMAT} attendu`);
  const cfg = E.mergeConfig(E.DEFAULT_CONFIG, { clickhouse: rep.config.clickhouse });
  // Champs que la convention ECS dit multivalués : le masque a retiré leur nom, pas ce fait
  for (const f of [...E.ECS_ARRAYS]) if (/^c\d/.test(f)) E.ECS_ARRAYS.delete(f);
  for (const f of rep.config.ecs_arrays || []) E.ECS_ARRAYS.add(f);
  return q => {
    if (!q || q.unreadable) return null;
    const own = E.mergeConfig(cfg, { clickhouse: { default_table: q.table } });
    if (q.esql !== undefined)
      return E.translateESQL(q.esql, own, { index: q.index, filter: q.filter || null, vars: q.vars, bindVars: true });
    return E.translateDSL(JSON.stringify(q.dsl), own, { index: q.index, ...(q.view && { view: q.view }) });
  };
}
export const verdictNow = t =>
  !t ? null : t.error ? 'unrecognized' : t.unsupported ? 'todo' : t.sql ? E.verdictOf(t) : null;
export const codesNow = t =>
  [...new Set(((t && t.notes) || []).filter(n => n.level === 'err' || n.level === 'warn').map(n => n.id))].sort();

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [file] = process.argv.slice(2).filter(a => !a.startsWith('--'));
  const only = Number((process.argv.find(a => a.startsWith('--n=')) || '').slice(4));
  if (!file) {
    console.error('Usage : node scripts/partage.mjs a-partager.json [--n=12]');
    process.exit(1);
  }
  const rep = JSON.parse(readFileSync(file, 'utf8'));
  const read = shareReader(rep);
  console.log(
    `${rep.kind}, Passerelle ${rep.passerelle}, ${JSON.stringify(rep.engines)}, ${rep.items.length} éléments`
  );
  for (const it of rep.items) {
    if (only && it.n !== only) continue;
    for (const q of it.queries) {
      const t = read(q.query);
      const codes = [...new Set((q.remarks || []).map(r => r.code))].sort();
      const now = verdictNow(t);
      const changed = t && (now !== q.verdict || codes.join() !== codesNow(t).join());
      console.log(
        `${String(it.n).padStart(4)} ${(it.state || '').padEnd(13)} ${String(q.verdict).padEnd(12)}${changed ? ` changé : ${now}` : ''} ${codes.join(',')}`
      );
      if (!only) continue;
      console.log(JSON.stringify({ ...it, queries: undefined, ...q, query: undefined }, null, 1));
      console.log(JSON.stringify(q.query, null, 1));
      if (t) console.log(t.sql || t.error || t.unsupported);
    }
  }
}
