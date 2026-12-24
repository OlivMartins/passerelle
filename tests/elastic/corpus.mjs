/*
 * Les tableaux de bord qu’Elastic publie avec ses intégrations (dépôt elastic/integrations), lus sur place : objets
 * Kibana et champs déclarés de chaque paquet. Rien n’en est copié dans ce dépôt.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as E from '../../src/engine/index.js';

const ls = d => (existsSync(d) ? readdirSync(d).sort() : []);
export const packages = src =>
  ls(join(src, 'packages')).filter(p => existsSync(join(src, 'packages', p, 'kibana/dashboard')));

/* ---------- Objets Kibana ---------- */
// Le dépôt garde en clair des attributs que Kibana exporte en texte JSON : l’export que rendrait Kibana est reconstitué
const KINDS = ['dashboard', 'search', 'visualization', 'lens', 'map', 'index_pattern', 'tag'];
function saved(o) {
  const a = o.attributes || {};
  const text = (x, k) => {
    if (x && x[k] !== undefined && typeof x[k] !== 'string') x[k] = JSON.stringify(x[k]);
  };
  for (const k of Object.keys(a)) if (/JSON$/.test(k) || k === 'visState') text(a, k);
  text(a.kibanaSavedObjectMeta, 'searchSourceJSON');
  for (const k of Object.keys(a.controlGroupInput || {})) if (/JSON$/.test(k)) text(a.controlGroupInput, k);
  return o;
}
// Vues de données que Kibana tient lui-même (Fleet, solution Sécurité) : elles ne sont dans aucun paquet
const view = id => ({
  type: 'index-pattern',
  id,
  attributes: { title: id, timeFieldName: '@timestamp' },
  references: []
});
export function objects(src, pkg) {
  const out = [];
  for (const k of KINDS) {
    const dir = join(src, 'packages', pkg, 'kibana', k);
    for (const f of ls(dir)) if (f.endsWith('.json')) out.push(saved(JSON.parse(readFileSync(join(dir, f), 'utf8'))));
  }
  const known = new Set(out.filter(o => o.type === 'index-pattern').map(o => o.id));
  for (const id of ['logs-*', 'metrics-*', 'security-solution-default'])
    if (!known.has(id) && known.add(id)) out.push(view(id));
  for (const o of out.slice())
    for (const r of o.references || [])
      if (r.type === 'index-pattern' && !known.has(r.id) && known.add(r.id)) out.push(view(r.id));
  return out;
}

/* ---------- Champs ---------- */
export function ecsFields(file) {
  const out = new Map();
  if (!file || !existsSync(file)) return out;
  for (const line of readFileSync(file, 'utf8').split('\n').slice(1)) {
    const c = line.split(',');
    if (c[3]) out.set(c[3], { type: c[4], multi: c[6] === 'array' });
  }
  return out;
}
// fields/*.yml : noms à points, groupes emboîtés, renvois à ECS (external: ecs)
function flatten(list, prefix, ecs, out) {
  for (const f of Array.isArray(list) ? list : []) {
    if (!f || typeof f !== 'object' || !f.name) continue;
    const name = prefix ? `${prefix}.${f.name}` : String(f.name);
    if (Array.isArray(f.fields) && f.type !== 'nested') {
      flatten(f.fields, name, ecs, out);
      continue;
    }
    const known = f.external === 'ecs' ? ecs.get(name) : null;
    const type = f.type || (known && known.type) || (f.external ? null : 'keyword');
    if (!type || type === 'group') continue;
    out.push({
      name,
      type: type === 'object' ? (f.object_type ? `object:${f.object_type}` : 'object') : type,
      path: f.path,
      dimension: f.dimension === true || f.dimension === 'true',
      metric: f.metric_type || null,
      scale: f.scaling_factor,
      multi: !!(known && known.multi),
      subs: [].concat(f.multi_fields || []).filter(m => m && m.name)
    });
  }
}
export function declared(src, pkg, ecs) {
  const root = join(src, 'packages', pkg);
  const files = [];
  const walk = d => {
    for (const e of existsSync(d) ? readdirSync(d, { withFileTypes: true }) : [])
      if (e.isDirectory()) walk(join(d, e.name));
      else if (/[\\/]fields$/.test(d) && e.name.endsWith('.yml')) files.push(join(d, e.name));
  };
  walk(root);
  const seen = new Map();
  for (const f of files.sort()) {
    let list;
    try {
      list = E.parseYAMLConfig(readFileSync(f, 'utf8'));
    } catch {
      continue;
    }
    const flat = [];
    flatten(list, '', ecs, flat);
    for (const x of flat) {
      if (!seen.has(x.name)) seen.set(x.name, []);
      seen.get(x.name).push(x);
    }
  }
  // Un champ déclaré par plusieurs flux : le type le plus fréquent
  const out = new Map();
  for (const [name, list] of seen) {
    const n = new Map();
    for (const x of list) n.set(x.type, (n.get(x.type) || 0) + 1);
    const type = [...n].sort((a, b) => b[1] - a[1])[0][0];
    const best = list.find(x => x.type === type);
    out.set(
      name,
      Object.assign({}, best, {
        dimension: list.some(x => x.dimension),
        metric: (list.find(x => x.metric) || {}).metric || null
      })
    );
  }
  return out;
}
