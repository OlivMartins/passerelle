/*
 * Jeu de données du banc des tableaux de bord : les journaux d’accès web que lit examples/kibana/supervision_web.ndjson.
 * Déterministe (graine fixe), deux jours, avec un creux nocturne et une panne d’une heure : de quoi distinguer deux
 * graphiques qui se ressemblent. Les mêmes documents vont dans Elasticsearch (imbriqués) et dans ClickHouse (à plat).
 */
// Pas de « logs-*-* » : ce nom relève du modèle intégré d’Elasticsearch, réservé aux flux de données
export const INDEX = 'passerelle-tableaux';
export const TABLE = 'logs.web';
export const END = Date.UTC(2026, 9, 3); // 2026-10-03T00:00:00Z
export const DAY = 86400000;
export const WINDOW = { from: END - DAY, to: END };

function prng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (r, list) => {
  let x = r() * list.reduce((n, [, w]) => n + w, 0);
  for (const [v, w] of list) if ((x -= w) < 0) return v;
  return list[0][0];
};

export function documents() {
  const r = prng(20261003);
  const out = [];
  for (let t = END - 2 * DAY; t < END; t += 20000) {
    const hour = (t % DAY) / 3600000;
    // Trafic en cloche, au plus haut vers 15 h ; de 9 h à 10 h le second jour, le paiement tombe
    const load = 0.25 + 0.75 * Math.max(0, Math.sin(((hour - 6) / 18) * Math.PI));
    const down = t >= END - DAY + 9 * 3600000 && t < END - DAY + 10 * 3600000;
    const n = Math.floor(load * 3.4 + r());
    for (let i = 0; i < n; i++) {
      const service = pick(r, [
        ['catalogue', 5],
        ['checkout', 3],
        ['panier', 2.5],
        ['compte', 1],
        ['recherche', 0.8]
      ]);
      const bad = r() < (down && service === 'checkout' ? 0.7 : 0.03);
      const status = bad
        ? pick(r, [
            [500, 3],
            [502, 1],
            [503, 2]
          ])
        : pick(r, [
            [200, 20],
            [201, 2],
            [301, 1],
            [404, 1.4],
            [403, 0.3]
          ]);
      const path = {
        catalogue: '/api/produits',
        checkout: '/api/paiement',
        panier: '/api/panier',
        compte: '/compte',
        recherche: '/recherche'
      }[service];
      out.push({
        '@timestamp': new Date(t + Math.floor(r() * 20000)).toISOString(),
        'service.name': service,
        'service.environment': r() < 0.9 ? 'production' : 'recette',
        'host.name': `web-${1 + Math.floor(r() * r() * 7)}`,
        'url.path': r() < 0.06 ? '/health' : r() < 0.25 ? `${path}/${1 + Math.floor(r() * 9)}` : path,
        'http.request.method': pick(r, [
          ['GET', 7],
          ['POST', 2],
          ['PUT', 0.6],
          ['DELETE', 0.2]
        ]),
        'http.response.status_code': status,
        'http.response.bytes': Math.round(200 + 9000 * r() * r()),
        'event.duration': Math.round((down ? 900 : 120) * 1e6 * (0.6 + 0.5 * r() + (r() < 0.3 ? r() : 0))),
        'event.category': 'web',
        'event.outcome': bad ? 'failure' : 'success',
        'user.name': r() < 0.1 ? '-' : `u${1 + Math.floor(r() * 60)}`,
        'source.ip': `10.0.${Math.floor(r() * 4)}.${1 + Math.floor(r() * 40)}`,
        message: bad ? 'upstream timeout after 30s' : 'requête servie'
      });
    }
  }
  return out.sort((a, b) => (a['@timestamp'] < b['@timestamp'] ? -1 : 1));
}

const KEYWORDS = [
  'service.name',
  'service.environment',
  'host.name',
  'url.path',
  'http.request.method',
  'event.category',
  'event.outcome',
  'user.name'
];
export const ES_INDEX = {
  settings: { number_of_shards: 1, number_of_replicas: 0 },
  mappings: {
    properties: Object.assign(
      {
        '@timestamp': { type: 'date' },
        'http.response.status_code': { type: 'integer' },
        'http.response.bytes': { type: 'long' },
        'event.duration': { type: 'long' },
        'source.ip': { type: 'ip' },
        message: { type: 'text' }
      },
      Object.fromEntries(KEYWORDS.map(k => [k, { type: 'keyword' }]))
    )
  }
};
// { "service.name": "x" } → { service: { name: "x" } }
export function nested(doc) {
  const out = {};
  for (const [k, v] of Object.entries(doc)) {
    const parts = k.split('.');
    let o = out;
    for (const p of parts.slice(0, -1)) o = o[p] = o[p] || {};
    o[parts[parts.length - 1]] = v;
  }
  return out;
}
export const chRow = doc =>
  Object.fromEntries(
    Object.entries(doc).map(([k, v]) =>
      k === '@timestamp' ? ['timestamp', v.replace('T', ' ').replace('Z', '')] : [k, v]
    )
  );
export const chDDL = cols =>
  `CREATE DATABASE IF NOT EXISTS logs; CREATE TABLE ${TABLE} (${Object.entries(cols)
    .map(([n, t]) => `\`${n}\` ${t}`)
    .join(', ')}) ENGINE = MergeTree ORDER BY timestamp;`;
