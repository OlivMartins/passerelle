/* Passerelle — Node.js : ce que des fichiers de requêtes demandent aux tables (passerelle schema ddl --queries) */
import fs from 'node:fs';
import path from 'node:path';
import { kibanaBoard, kibanaInventory, resolveTable, sortUsage } from '../engine/index.js';
import { verifyParseQuery } from './verify.js';

/*
 * Requêtes DSL (.json, .txt, .es) et exports Kibana (.ndjson). Un tableau de bord est lu comme Kibana l’exécute : chaque
 * panneau reçoit les filtres du tableau, qui décident souvent de la clé. Un objet qu’aucun tableau ne cite compte seul.
 */
export function usagesOf(files, cfg, index) {
  const out = [];
  const add = (q, table) => out.push(sortUsage(q, cfg, table));
  const kibana = files.filter(f => /\.ndjson$/i.test(f));
  for (const f of files.filter(x => !kibana.includes(x))) {
    const q = verifyParseQuery(fs.readFileSync(f, 'utf8'), index);
    if (!q.error) add(q, resolveTable({ cfg, notes: { add() {} } }, q.index).table);
  }
  if (kibana.length) {
    const texts = kibana.map(f => fs.readFileSync(f, 'utf8'));
    const names = kibana.map(f => path.basename(f));
    const { entries } = kibanaInventory(texts, cfg, { names, timeZone: null });
    const read = q => q.table && (q.dsl || q.esql !== undefined) && add(q, q.table);
    for (const e of entries) {
      if (e.type === 'dashboard')
        for (const g of kibanaBoard(texts, cfg, { key: e.key, names, timeZone: null }).groups)
          for (const p of g.panels) p.queries.forEach(read);
      else if (!e.parent && !(e.usedBy || []).length) e.queries.forEach(read);
    }
  }
  return out.filter(Boolean);
}
