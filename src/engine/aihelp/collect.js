/*
 * Passerelle — AI help : trous des traducteurs à rapport (Kibana, Watcher, Grafana), partie pure du moteur.
 *
 * Ces traducteurs rangent leurs blocages dans des « issues » ({ kind: 'todo', label, detail }) et traduisent leurs
 * requêtes par translateDSL, dont les trous sont déjà typés. Les trous d’un rapport réunissent les deux :
 *   - ceux des requêtes DSL (avec leur ancre dans le SQL de la requête) ;
 *   - ceux des issues, triés par sorte (ES|QL et décalage temporel : le modèle peut proposer ; Vega, Maps, entrée http
 *     ou chaînée : explication seulement).
 * Un même trou partagé par plusieurs objets ne se traite qu’une fois : les occurrences sont réunies par empreinte,
 * et la liste est triée par nombre d’objets débloqués.
 */
import { french } from '../../i18n/index.js';
import { aihFingerprint, aihTableColumns } from './holes.js';

// Libellé d’une issue → sorte, emplacement et tri. Le premier motif qui convient l’emporte.
const AIH_ISSUE_TRIAGE = [
  [/ES\|QL/i, 'esql', 'ch.statement', 'model'],
  [/\bEQL\b/i, 'eql', 'ch.statement', 'model'],
  [/\bvega\b/i, 'vega', 'ch.statement', 'explain'],
  [/\bmaps?\b|\bcarte\b/i, 'maps', 'ch.statement', 'explain'],
  [/time shift|décalage temporel/i, 'time_shift', 'ch.statement', 'model'],
  [/plage de temps réduite/i, 'reduced_time_range', 'ch.statement', 'model'],
  [/entrée http/i, 'input_http', 'ch.statement', 'explain'],
  [/entrée précédente|entrée chaînée|\bchain\b/i, 'input_chain', 'ch.statement', 'explain'],
  [/transformation painless/i, 'transform_script', 'ch.expr', 'model'],
  [/condition.*(script|painless)|script.*condition|condition d’action/i, 'condition_script', 'ch.bool', 'model'],
  [/mesure (tsvb|lens)|colonne lens|opération/i, 'metric', 'ch.agg', 'model'],
  [/requête (kql|dsl|de la règle)|requête refusée|illisible/i, 'entrée illisible', 'input.fix', 'model']
];
export function aihIssueTriage(label) {
  const l = french(String(label || ''));
  for (const [re, kind, slot, assist] of AIH_ISSUE_TRIAGE) if (re.test(l)) return { kind, slot, assist };
  return { kind: l.replace(/«[^»]*»/g, '«…»').trim() || 'inconnu', slot: 'ch.statement', assist: 'explain' };
}

/*
 * Trous d’une liste d’objets (entrées de l’inventaire Kibana, watches) : { key, title, queries: [{ holes, sql }],
 * issues: [{ kind, label, detail }] }. Rend la liste réunie par empreinte, triée par nombre d’objets, avec ses occurrences.
 */
export function aihEntryHoles(domain, entries, cfg) {
  const groups = new Map();
  const add = (h, x, where) => {
    const fp = h.fingerprint || aihFingerprint(h);
    let g = groups.get(fp);
    if (!g) {
      g = Object.assign({}, h, { domain, fingerprint: fp, occurrences: [], objects: [] });
      delete g.id;
      groups.set(fp, g);
    }
    g.occurrences.push(Object.assign({ object: x.key, title: x.title }, where));
    if (!g.objects.includes(x.key)) g.objects.push(x.key);
  };
  for (const x of entries || []) {
    if (x.skipped) continue;
    (x.queries || []).forEach((q, qi) => {
      for (const h of q.holes || []) add(h, x, { query: qi, hole: h.id, marker: h.marker });
    });
    for (const i of x.issues || []) {
      if (i.kind !== 'todo') continue;
      const t = aihIssueTriage(i.label);
      const table = i.table || (x.tables && x.tables[0]) || '';
      // Une requête ES|QL ou EQL : un SELECT qui lit la CTE base (la table de ses index), avec ses colonnes
      const statement = t.slot === 'ch.statement' && i.source && i.source.code;
      add(
        {
          domain,
          kind: t.kind,
          slot: t.slot,
          assist: t.assist,
          source: i.source !== undefined ? i.source : i.detail || i.label,
          reason: i.detail || i.label,
          title: i.label,
          context: {
            table,
            columns: statement ? aihTableColumns(cfg, table) : {},
            cte: statement ? 'base' : '',
            neighbours: ''
          },
          marker: ''
        },
        x,
        { issue: i.label }
      );
    }
  }
  const list = [...groups.values()].sort(
    (a, b) =>
      b.objects.length - a.objects.length || french(String(a.title)).localeCompare(french(String(b.title)), 'fr')
  );
  list.forEach((h, i) => {
    h.id = `h${i + 1}`;
  });
  return list;
}
