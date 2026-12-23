/*
 * Passerelle — serveur MCP (Model Context Protocol), sans SDK : JSON-RPC 2.0, un message par ligne, sur l’entrée et la
 * sortie standard.
 *
 *   passerelle mcp [--config FICHIER]
 *
 * Outils, sans modèle : c’est le client MCP (un agent) qui propose, et Passerelle qui juge.
 *   passerelle_holes           les trous d’une traduction : sorte, emplacement et son contrat, table et colonnes, source
 *                              masquée et ses paramètres {pN:String}, empreinte
 *   passerelle_check_proposal  un code proposé pour un trou, éprouvé comme une proposition d’AI help (garde,
 *                              compilation, exécution) ; s’il passe, l’acceptation YAML à écrire dans ai-help/
 * Le journal va sur la sortie d’erreur : la sortie standard ne porte que le protocole.
 */
import readline from 'node:readline';
import {
  AIH_DOMAINS,
  AIH_SLOTS,
  aihAcceptance,
  aihAcceptancePath,
  aihAcceptanceYAML,
  aihMask,
  aihTranslate,
  DEFAULT_CONFIG
} from '../engine/index.js';
import { aihProve } from './aihelp/jobs.js';
import { VERSION } from './common.js';
import { fr, lazy } from '../i18n/index.js';

const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const INPUT = lazy(() => ({
  domain: { type: 'string', enum: AIH_DOMAINS, description: fr`banc de traduction (dsl, logstash, ingest, kibana…)` },
  input: { type: 'string', description: fr`l’entrée à traduire : requête DSL, pipeline, export…` },
  options: {
    type: 'object',
    description: fr`options du banc, par exemple { "index": "logs-*" } pour une requête DSL`,
    additionalProperties: true
  }
}));
export const MCP_TOOLS = lazy(() => [
  {
    name: 'passerelle_holes',
    title: fr`Trous d’une traduction Passerelle`,
    description: fr`Traduit une entrée (Elasticsearch DSL, Logstash, ingestion, Kibana, Watcher, Grafana, schéma, journaux) et rend les éléments que le moteur n’a pas su produire : pour chacun, l’emplacement à remplir et son contrat, la table et ses colonnes, la source (et sa forme masquée, avec des paramètres {pN:String}), l’empreinte. remarks dit ce qui empêche la traduction d’être prête, chaque cause avec un code stable (SCHEMA_MISSING, IP_ASSUMED…). Aucun modèle n’est appelé.`,
    inputSchema: { type: 'object', properties: INPUT, required: ['domain', 'input'] },
    annotations: { readOnlyHint: true, openWorldHint: false }
  },
  {
    name: 'passerelle_check_proposal',
    title: fr`Éprouver une proposition pour un trou`,
    description: fr`Éprouve un code proposé pour un trou (son identifiant, rendu par passerelle_holes) comme Passerelle juge une proposition d’AI help : garde (fonctions, tables, colonnes autorisées), puis compilation et exécution par clickhouse local ou vector validate quand ils sont installés. Le code peut employer les paramètres {pN:String} de la source masquée. Rend l’état (gardée, compilée, exécutée ou refusée), les épreuves, le texte traduit avec la proposition et, si elle passe, l’acceptation YAML à écrire dans ai-help/ (rejouée sans modèle par passerelle … --ai-help ai-help/). Une proposition n’est jamais une traduction : au mieux « à vérifier ».`,
    inputSchema: {
      type: 'object',
      properties: Object.assign({}, INPUT, {
        hole: { type: 'string', description: fr`identifiant du trou (h1, h2…)` },
        code: { type: 'string', description: fr`le code proposé, selon le contrat de l’emplacement` },
        source: {
          type: 'string',
          description: fr`facultatif : chemin de l’entrée dans le dépôt (hole.source de l’acceptation)`
        }
      }),
      required: ['domain', 'input', 'hole', 'code']
    },
    annotations: { readOnlyHint: true, openWorldHint: false }
  }
]);

const text = v => (typeof v === 'string' ? v : JSON.stringify(v));
function argsOf(a) {
  if (!a || typeof a !== 'object') throw new Error(fr`arguments attendus`);
  if (!AIH_DOMAINS.includes(a.domain)) throw new Error(fr`domain attendu : ${AIH_DOMAINS.join(', ')}`);
  if (typeof a.input !== 'string' || !a.input.trim()) throw new Error(fr`input attendu : l’entrée à traduire`);
  const options = a.options && typeof a.options === 'object' && !Array.isArray(a.options) ? a.options : {};
  return { domain: a.domain, input: a.input, options };
}

export async function mcpCall(name, args, cfg) {
  if (name === 'passerelle_holes') {
    const a = argsOf(args);
    const t = aihTranslate(a.domain, a.input, a.options, cfg);
    const data = DEFAULT_CONFIG.ai_help.data;
    return {
      verdict: t.verdict,
      error: t.error || undefined,
      remarks: t.remarks,
      holes: t.holes.map(h => {
        const m = aihMask(h.source, data);
        return {
          id: h.id,
          kind: h.kind,
          slot: h.slot,
          contract: (AIH_SLOTS[h.slot] || {}).contract,
          assist: h.assist,
          reason: h.reason,
          table: (h.context && h.context.table) || '',
          columns: (h.context && h.context.columns) || {},
          cte: (h.context && h.context.cte) || '',
          source: h.source,
          masked: m.source,
          parameters: Object.keys(m.params),
          fingerprint: h.fingerprint
        };
      })
    };
  }
  if (name === 'passerelle_check_proposal') {
    const a = argsOf(args);
    if (typeof args.hole !== 'string' || typeof args.code !== 'string') throw new Error(fr`hole et code attendus`);
    const r = await aihProve(Object.assign({}, a, { hole: args.hole, code: args.code }), cfg);
    const good = !!r.proposal && r.status !== 'refusée';
    const acc = good
      ? aihAcceptance(Object.assign({ domain: a.domain }, r.hole), r.proposal, {
          source: typeof args.source === 'string' ? args.source : '',
          state: r.status,
          at: new Date().toISOString()
        })
      : null;
    return {
      status: r.status,
      why: r.why || undefined,
      checks: r.checks,
      code: r.proposal ? r.proposal.code : undefined,
      applied: r.proposal ? r.proposal.applied : undefined,
      acceptance: acc ? { path: `ai-help/${aihAcceptancePath(acc)}`, yaml: aihAcceptanceYAML(acc) } : undefined
    };
  }
  throw Object.assign(new Error(fr`outil inconnu : ${name}`), { rpc: -32602 });
}

export function mcpServe(cfg, io) {
  const input = (io && io.input) || process.stdin;
  const output = (io && io.output) || process.stdout;
  const send = m => output.write(`${JSON.stringify(Object.assign({ jsonrpc: '2.0' }, m))}\n`);
  const reply = (id, result) => send({ id, result });
  const error = (id, code, message) => send({ id: id === undefined ? null : id, error: { code, message } });
  const rl = readline.createInterface({ input, crlfDelay: Infinity });
  rl.on('line', async line => {
    if (!line.trim()) return;
    let m;
    try {
      m = JSON.parse(line);
    } catch {
      return error(null, -32700, fr`JSON illisible`);
    }
    if (!m || m.jsonrpc !== '2.0' || typeof m.method !== 'string')
      return error(m && m.id, -32600, fr`requête JSON-RPC 2.0 attendue`);
    const notification = m.id === undefined;
    try {
      switch (m.method) {
        case 'initialize': {
          const asked = m.params && m.params.protocolVersion;
          return reply(m.id, {
            protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: 'passerelle', title: 'Passerelle', version: VERSION },
            instructions: fr`Passerelle traduit Elasticsearch/Logstash vers ClickHouse/Vector. passerelle_holes liste ce que le moteur n’a pas su traduire ; proposez un code selon le contrat de l’emplacement, puis éprouvez-le avec passerelle_check_proposal. Une proposition n’est jamais une traduction : au mieux « à vérifier ».`
          });
        }
        case 'notifications/initialized':
        case 'notifications/cancelled':
          return;
        case 'ping':
          return reply(m.id, {});
        case 'tools/list':
          return reply(m.id, { tools: MCP_TOOLS });
        case 'tools/call': {
          const p = m.params || {};
          try {
            const out = await mcpCall(p.name, p.arguments, cfg);
            return reply(m.id, {
              content: [{ type: 'text', text: text(out) }],
              structuredContent: out,
              isError: false
            });
          } catch (e) {
            if (e.rpc) return error(m.id, e.rpc, e.message);
            // Une erreur d’outil (argument invalide…) se rend dans le résultat, pour que l’agent la lise et corrige
            return reply(m.id, { content: [{ type: 'text', text: e.message }], isError: true });
          }
        }
        default:
          if (!notification) return error(m.id, -32601, fr`méthode inconnue : ${m.method}`);
      }
    } catch (e) {
      if (!notification) error(m.id, -32603, e.message);
    }
  });
  return new Promise(resolve => rl.on('close', resolve));
}
