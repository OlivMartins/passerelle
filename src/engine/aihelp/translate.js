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
import { pipelinesFromYML, translatePipelines } from '../pipelines.js';
import { translateIngest } from '../ingest.js';
import { logToVRL } from '../logvrl.js';
import { kibanaInventory } from '../kibana.js';
import { grafanaDashboard } from '../grafana.js';
import { watcherTranslate } from '../watcher.js';
import { schemaFromElastic } from '../schema.js';
import { anReport } from '../analysis.js';
import { assistTriage } from '../assist.js';
import { aihInputHole } from './holes.js';
import { fr } from '../../i18n/index.js';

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
 *
 * Comme les commandes de traduction, certaines entrées se lisent ensemble :
 *   - options.pipelines : l’entrée est un pipelines.yml, options.files { chemin: contenu } les fichiers qu’il désigne
 *     (Logstash, avec les liaisons entre pipelines) ;
 *   - options.inputs [{ name, text }] : plusieurs fichiers d’un même ensemble (pipelines d’ingestion qui s’appellent,
 *     documents d’un même schéma, exports Kibana).
 */
// Ce qui empêche une traduction d’être prête, une fois par cause : { id, level, title }
function remarksOf(results) {
  const seen = new Map();
  for (const n of results.flatMap(r => r.notes || []))
    if ((n.level === 'err' || n.level === 'warn') && !seen.has(n.title))
      seen.set(n.title, { id: n.id, level: n.level, title: n.title });
  return [...seen.values()];
}
export function aihTranslate(domain, input, options, cfg) {
  const o = options || {};
  const text = String(input || '');
  const out = { verdict: 'unrecognized', holes: [], remarks: [], texts: {}, error: '' };
  const unreadable = reason => {
    out.error = reason;
    out.holes = aihInputHole(domain, text, reason);
    return out;
  };
  const one = (r, body) => {
    if (r.empty) return unreadable(fr`entrée vide`);
    if (r.error) return unreadable(r.error);
    out.verdict = verdictOf(r);
    out.holes = r.holes || [];
    out.remarks = remarksOf([r]);
    for (const h of out.holes) out.texts[h.id] = body;
    return out;
  };
  const inputs =
    Array.isArray(o.inputs) && o.inputs.length
      ? o.inputs.map(x => ({ name: String(x.name || ''), text: String(x.text || '') }))
      : null;
  switch (domain) {
    case 'dsl': {
      // mask : l’évaluation d’AI help masque des clauses que le moteur sait traduire (trous « synthétiques »)
      const mask = Array.isArray(o.mask) ? o.mask.filter(x => typeof x === 'string').slice(0, 16) : undefined;
      const r = translateDSL(text, cfg, { index: o.index || '', mask });
      return one(r, r.sql);
    }
    case 'logstash': {
      if (o.pipelines) {
        const files = isObj(o.files) ? o.files : {};
        let list;
        try {
          list = pipelinesFromYML(text, Object.keys(files), f => {
            if (typeof files[f] !== 'string') throw new Error(fr`fichier absent : ${f}`);
            return files[f];
          });
        } catch (e) {
          return unreadable(e.message);
        }
        const r = translatePipelines(list, cfg);
        if (r.holes) assistTriage(r.holes, { ns: cfg.vector.log_namespace !== false });
        return one(r, r.yaml);
      }
      const r = translateLogstash(text, cfg);
      if (r.holes) assistTriage(r.holes, { ns: cfg.vector.log_namespace !== false });
      return one(r, r.yaml);
    }
    case 'ingest': {
      const r = translateIngest(inputs || [{ name: o.name || 'pipeline', text }], cfg);
      return one(r, r.yaml);
    }
    case 'logs': {
      // Les options absentes gardent leur valeur par défaut (une clé undefined l’écraserait : « format inconnu »)
      const lo = { name: o.name || 'journal' };
      for (const k of ['convention', 'timezone', 'format']) if (typeof o[k] === 'string' && o[k]) lo[k] = o[k];
      const r = logToVRL(text, cfg, lo);
      return one(r, r.yaml);
    }
    case 'schema':
    case 'analyzers': {
      // Plusieurs documents d’une même migration se complètent (modèle, composants, politique ILM), comme dans la CLI
      const r = schemaFromElastic(
        inputs
          ? inputs
              .map(x => x.text.trim())
              .map(b => (/^(GET|PUT|POST)\s/i.test(b) ? b : `POST _passerelle\n${b}`))
              .join('\n\n')
          : text,
        cfg,
        {}
      );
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
        rep = kibanaInventory(inputs ? inputs.map(x => x.text) : text, cfg, {
          timeZone: o.timezone || null,
          names: inputs ? inputs.map(x => x.name) : undefined
        });
        if (!rep.summary.objects) return unreadable(fr`aucun objet sauvegardé lisible`);
        entries = rep.entries;
        out.verdict = worst(rep.summary.byVerdict);
      } else if (domain === 'watcher') {
        rep = watcherTranslate(inputs ? inputs.map(x => x.text) : text, cfg, {
          names: inputs ? inputs.map(x => x.name) : undefined
        });
        if (!rep.entries.length) return unreadable(fr`aucune watch lisible`);
        entries = rep.entries;
        out.verdict = worst(rep.summary.byVerdict);
      } else {
        rep = grafanaDashboard(text, cfg, { index: o.index || '' });
        if (rep.error || rep.empty) return unreadable(rep.error || fr`aucune requête Elasticsearch`);
        entries = rep.report.panels.flatMap(p =>
          p.targets.map(t => ({ key: `${p.id}:${t.refId}`, queries: [{ sql: t.sql, notes: t.notes }] }))
        );
        out.verdict = rep.verdict;
      }
      out.holes = rep.holes || [];
      out.remarks = remarksOf(entries.flatMap(x => x.queries || []));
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
      out.error = fr`domaine inconnu : ${domain}`;
      return out;
  }
}
