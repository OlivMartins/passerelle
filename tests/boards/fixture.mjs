/* Un rapport « verify dashboards » minimal, pour le test de l’interface : le premier panneau de l’exemple, vu deux fois */
import * as E from '../../src/engine/index.js';
import { WINDOW, documents } from './dataset.mjs';
import { doublure } from './doublure.mjs';

export function boardFixture(ndjson, config) {
  const cfg = E.mergeConfig(E.DEFAULT_CONFIG, E.parseYAMLConfig(config));
  const board = E.kibanaBoard([ndjson], cfg, { key: 'dashboard:9c1f0a2e-0000-4000-8000-00000000d101', seconds: 86400 });
  const p = board.groups[0].panels[0];
  const q = Object.assign({}, p.queries[0], { dsl: E.eqBindTime(p.queries[0].dsl, WINDOW.from, WINDOW.to) });
  const rows = E.boardEsRows(q, doublure(documents())(q.dsl).body);
  const iso = t => new Date(t).toISOString();
  return {
    kind: 'dashboards',
    window: { from: iso(WINDOW.from), to: iso(WINDOW.to) },
    boards: [
      {
        key: board.key,
        title: board.title,
        results: { [p.key]: { state: 'identical', queries: [{ es: rows, ch: rows }] } }
      }
    ]
  };
}
