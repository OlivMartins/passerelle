/*
 * Passerelle — AI help : retraduction par le service (partie pure du moteur).
 *
 * Le service ne croit pas un trou envoyé par le client : il retraduit l’entrée lui-même et recalcule les trous. La
 * configuration du moteur venue du navigateur est réduite à une liste blanche (schéma, correspondances, options de
 * génération) : jamais d’adresse, de compte ni de secret.
 */
import { clone, isObj, verdictOf } from '../base.js';
import { translateDSL } from '../dsl.js';
import { translateLogstash } from '../logstash.js';
import { translateIngest } from '../ingest.js';
import { logToVRL } from '../logvrl.js';
import { kibanaInventory } from '../kibana.js';
import { grafanaDashboard } from '../grafana.js';
import { watcherTranslate } from '../watcher.js';
import { schemaFromElastic } from '../schema.js';
import { anReport } from '../analysis.js';
import { assistTriage } from '../assist.js';
import { aihInputHole } from './holes.js';

// Clés de la configuration du moteur qu’un client peut fournir : ce qui change la traduction, rien qui se connecte
const AIH_ENGINE_KEYS = {
  clickhouse: [
    'database',
    'default_table',
    'time_field',
    'timezone',
    'text_fields',
    'index_mapping',
    'field_mapping',
    'columns',
    'empty_as_missing',
    'composite_mode',
    'text_match',
    'tables'
  ],
  vector: ['format', 'log_namespace', 'logstash_compat', 'ecs_compatibility', 'elasticsearch_output']
};
export function aihEngineConfig(serviceCfg, client) {
  const out = clone(serviceCfg);
  if (!isObj(client)) return out;
  for (const [sec, keys] of Object.entries(AIH_ENGINE_KEYS)) {
    const c = client[sec];
    if (!isObj(c)) continue;
    for (const k of keys) if (c[k] !== undefined) out[sec][k] = clone(c[k]);
  }
  return out;
}

const worst = byVerdict => ['unrecognized', 'todo', 'review', 'ready'].find(v => byVerdict && byVerdict[v]) || 'ready';
/*
 * Traduit une entrée d’un domaine et rend { verdict, holes, texts, error } : texts associe à chaque trou le texte où
 * figure son marqueur (le SQL, la configuration Vector, ou le SQL de la requête d’un objet Kibana, Grafana, Watcher).
 */
export function aihTranslate(domain, input, options, cfg) {
  const o = options || {};
  const text = String(input || '');
  const out = { verdict: 'unrecognized', holes: [], texts: {}, error: '' };
  const unreadable = reason => {
    out.error = reason;
    out.holes = aihInputHole(domain, text, reason);
    return out;
  };
  const one = (r, body) => {
    if (r.empty) return unreadable('entrée vide');
    if (r.error) return unreadable(r.error);
    out.verdict = verdictOf(r);
    out.holes = r.holes || [];
    for (const h of out.holes) out.texts[h.id] = body;
    return out;
  };
  switch (domain) {
    case 'dsl': {
      const r = translateDSL(text, cfg, { index: o.index || '' });
      return one(r, r.sql);
    }
    case 'logstash': {
      const r = translateLogstash(text, cfg);
      if (r.holes) assistTriage(r.holes, { ns: cfg.vector.log_namespace !== false });
      return one(r, r.yaml);
    }
    case 'ingest': {
      const r = translateIngest([{ name: o.name || 'pipeline', text }], cfg);
      return one(r, r.yaml);
    }
    case 'logs': {
      const r = logToVRL(text, cfg, {
        name: o.name || 'journal',
        convention: o.convention,
        timezone: o.timezone,
        format: o.format
      });
      return one(r, r.yaml);
    }
    case 'schema':
    case 'analyzers': {
      const r = schemaFromElastic(text, cfg, {});
      if (r.empty || r.error) return one(r, '');
      if (domain === 'schema') return one(r, r.sql);
      const rep = anReport(r.tables, o.text, o.field);
      out.verdict = rep.verdict;
      out.holes = rep.holes || [];
      return out;
    }
    case 'kibana':
    case 'watcher':
    case 'grafana': {
      let rep;
      let entries;
      if (domain === 'kibana') {
        rep = kibanaInventory(text, cfg, { timeZone: o.timezone || null });
        if (!rep.summary.objects) return unreadable('aucun objet sauvegardé lisible');
        entries = rep.entries;
        out.verdict = worst(rep.summary.byVerdict);
      } else if (domain === 'watcher') {
        rep = watcherTranslate(text, cfg, {});
        if (!rep.entries.length) return unreadable('aucune watch lisible');
        entries = rep.entries;
        out.verdict = worst(rep.summary.byVerdict);
      } else {
        rep = grafanaDashboard(text, cfg, { index: o.index || '' });
        if (rep.error || rep.empty) return unreadable(rep.error || 'aucune requête Elasticsearch');
        entries = rep.report.panels.flatMap(p =>
          p.targets.map(t => ({ key: `${p.id}:${t.refId}`, queries: [{ sql: t.sql }] }))
        );
        out.verdict = rep.verdict;
      }
      out.holes = rep.holes || [];
      const byKey = new Map(entries.map(x => [x.key, x]));
      for (const h of out.holes) {
        const occ = (h.occurrences || []).find(x => x.query !== undefined);
        const x = occ && byKey.get(occ.object);
        const q = x && x.queries && x.queries[occ.query];
        if (q && q.sql) {
          out.texts[h.id] = q.sql;
          // Le marqueur d’un trou réuni est celui de sa première occurrence, dans le SQL de cette requête
          h.marker = occ.marker;
        }
      }
      return out;
    }
    default:
      out.error = `domaine inconnu : ${domain}`;
      return out;
  }
}
