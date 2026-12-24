/*
 * Jeu de données du banc différentiel, chargé à l’identique dans Elasticsearch et dans ClickHouse.
 *
 * Il est déterministe (aucun appel à l’horloge ni au hasard du système) et contient exprès
 * les situations où les deux moteurs divergent facilement : champs absents, chaînes vides,
 * champs multivalués, documents autour de minuit (UTC et Europe/Paris), textes avec
 * ponctuation, accents et casse mixte.
 */
export const BASE = Date.UTC(2026, 2, 8); // 2026-03-08T00:00:00Z
export const DAY = 86400000;
export const DOCS = 3000;
export const INDEX = 'logs-test';
export const TABLE = 'logs.events';

function generator(seed) {
  let s = seed >>> 0;
  return () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
}

// Douze places : la dernière est un champ absent
export const SALES = [
  'dit "oui"',
  "l'été",
  'C:\\temp\\log',
  '100%_sûr',
  'deux\nlignes',
  'tab\tici',
  '😀 ok',
  'NULL',
  ' bords ',
  'a*b?c',
  '{x:1} 5 $'
];

export function dataset() {
  const rnd = generator(42);
  const pick = list => list[Math.floor(rnd() * list.length)];
  const docs = [];
  for (let i = 0; i < DOCS; i++) {
    // Un document toutes les 115 secondes environ, sur quatre jours
    const ts = BASE + Math.floor((i * 4 * DAY) / DOCS) + Math.floor(rnd() * 1000);
    const k = Math.floor(rnd() * 9) + 1;
    const user = i % 3 === 0 ? undefined : i % 7 === 1 ? '' : pick(['alice', 'bob', 'Carol', 'dave']);
    const messages = [
      `Connection reset by peer from 10.0.0.${k}`,
      `connection-reset upstream timeout after ${k * 100}ms`,
      `GET /index.html user_id=${k} took 3.14s`,
      `user ${user || 'anonymous'} logged in`,
      'Échec réseau: délai dépassé',
      "can't parse payload; don't retry",
      'Connection   Reset (double space)',
      `disk usage 9${k}% on /dev/sda1`,
      'TIMEOUT waiting for payment-service',
      `request id=abc-12${k} ok`
    ];
    docs.push({
      _id: String(i),
      '@timestamp': new Date(ts).toISOString(),
      // « Search » est volontairement rare : ses histogrammes ont des tranches vides
      service: i % 50 === 7 ? 'Search' : pick(['checkout', 'checkout', 'payment', 'cart', 'api', 'api', 'api']),
      host: pick(['web-1', 'web-2', 'web-3', 'web-4', 'web-5', 'web-6', 'Web-A', 'élan-1', 'db_01']),
      env: i % 5 === 0 ? undefined : pick(['prod', 'prod', 'staging', 'dev']),
      level: pick(['INFO', 'INFO', 'INFO', 'WARN', 'ERROR', 'DEBUG']),
      status: pick([200, 200, 200, 201, 301, 404, 500, 503]),
      latency_ms: Math.floor(rnd() * 3000),
      bytes: Math.floor(rnd() * 100000),
      ratio: Math.round(rnd() * 10000) / 10000,
      user,
      tags:
        i % 4 === 0 ? undefined : i % 4 === 1 ? [] : i % 4 === 2 ? ['a'] : pick([['a', 'b'], ['b', 'c', 'a'], ['c']]),
      method: pick(['GET', 'POST', 'PUT']),
      message: messages[i % 10],
      // Les champs suivants sont tirés de i et non de rnd() : les valeurs des champs précédents ne bougent pas.
      // Tableau numérique : absent, vide, une ou deux valeurs
      nums: i % 6 === 0 ? undefined : i % 6 === 1 ? [] : i % 6 === 2 ? [i % 13] : [i % 13, (i * 7) % 29],
      // Entier facultatif, 0 compris : avec des valeurs par défaut, 0 ne se distingue plus d’un absent
      retries: i % 4 === 0 ? undefined : (i * 3) % 5,
      // Second champ plein texte : un mot peut être dans message et l’autre dans title
      title: [
        'payment failed',
        'upstream timeout',
        'cart updated',
        'Payment Timeout',
        'user login',
        'disk alert',
        'retry scheduled'
      ][i % 7],
      // Adresse : quarante valeurs de part et d’autre d’un réseau /28, absente d’un document sur neuf
      client_ip: i % 9 === 4 ? undefined : `10.0.${i % 2}.${(i * 11) % 40}`,
      // Valeurs que l’échappement abîme : guillemets, antislash, jokers de LIKE, saut de ligne, emoji, espaces, faux null
      sale: SALES[i % 12],
      // Mesure signée : une division entière tronque vers zéro là où Elasticsearch arrondit vers le bas
      delta: ((i * 37) % 1001) - 500,
      // Position : à quelques kilomètres du centre de Paris, ou à Londres (à 344 km, où les formules de distance divergent)
      location:
        i % 97 === 3
          ? { lat: 51.5074, lon: -0.1278 }
          : { lat: 48.8566 + (((i * 37) % 201) - 100) * 0.0005, lon: 2.3522 + (((i * 53) % 199) - 99) * 0.0007 },
      // Mot-clé de plusieurs mots, absent d’un document sur sept
      poste: ['Support Engineer', 'Tech Lead', 'Support', 'Engineer', 'support engineer', 'Lead', undefined][i % 7],
      // Adresse rangée en texte (le type que le mapping donne par défaut) : 10.0.0.9 y passe après 10.0.0.10
      pair_ip: i % 11 === 6 ? undefined : i % 11 === 7 ? '2001:db8::7' : `192.168.${i % 3}.${(i * 7) % 23}`,
      // Version : 1.10.0 après 1.9.0, la préversion avant la version
      release: ['1.9.0', '1.10.0', '1.10.0-beta', '2.0.0', '1.2.11', '10.0.1', undefined][(i * 3) % 7],
      // Date sans rapport avec les événements, souvent d’avant 1970
      embauche:
        i % 13 === 5
          ? undefined
          : new Date(Date.UTC(1948 + (i % 60), (i * 5) % 12, 1 + (i % 28), i % 24, 30)).toISOString(),
      // Texte à plusieurs valeurs
      notes: [
        undefined,
        ['payment refused'],
        ['card expired', 'Payment retried'],
        [],
        ['disk failed'],
        ['retry payment later', 'ok']
      ][i % 6]
    });
  }
  return docs;
}

export const ES_INDEX = {
  settings: { number_of_shards: 1, number_of_replicas: 0 },
  mappings: {
    properties: {
      '@timestamp': { type: 'date' },
      service: { type: 'keyword' },
      host: { type: 'keyword' },
      env: { type: 'keyword' },
      level: { type: 'keyword' },
      status: { type: 'integer' },
      latency_ms: { type: 'long' },
      bytes: { type: 'long' },
      ratio: { type: 'double' },
      user: { type: 'keyword' },
      tags: { type: 'keyword' },
      http: { properties: { method: { type: 'keyword' } } },
      message: { type: 'text', fields: { keyword: { type: 'keyword', ignore_above: 1024 } } },
      nums: { type: 'long' },
      retries: { type: 'long' },
      title: { type: 'text' },
      client_ip: { type: 'ip' },
      sale: { type: 'keyword' },
      delta: { type: 'long' },
      location: { type: 'geo_point' },
      poste: { type: 'keyword' },
      pair_ip: { type: 'ip' },
      release: { type: 'version' },
      embauche: { type: 'date' },
      notes: { type: 'text' }
    }
  }
};

/*
 * Deux conventions de schéma ClickHouse, toutes deux courantes :
 *   N : les champs facultatifs sont Nullable (absent = NULL) ;
 *   D : les champs facultatifs ont une valeur par défaut (absent = chaîne vide).
 * Une traduction fiable doit donner le même résultat qu’Elasticsearch dans les deux cas.
 */
export const VARIANTS = {
  N: 'colonnes Nullable',
  D: 'valeurs par défaut',
  // Un nouvel utilisateur : la table de la variante N, mais une traduction qui ne connaît pas ses colonnes
  S: 'colonnes Nullable, schéma inconnu de la traduction'
};

export function columns(variant) {
  return {
    _id: 'String',
    timestamp: 'DateTime64(3)',
    service: 'LowCardinality(String)',
    host: 'String',
    env: variant !== 'D' ? 'LowCardinality(Nullable(String))' : 'LowCardinality(String)',
    level: 'LowCardinality(String)',
    status: 'UInt16',
    latency_ms: 'Int64',
    bytes: 'Int64',
    ratio: 'Float64',
    user: variant !== 'D' ? 'Nullable(String)' : 'String',
    tags: 'Array(String)',
    'http.method': 'LowCardinality(String)',
    message: 'String',
    nums: 'Array(Int64)',
    retries: variant !== 'D' ? 'Nullable(Int64)' : 'Int64',
    title: 'String',
    client_ip: 'Nullable(IPv4)',
    sale: variant !== 'D' ? 'Nullable(String)' : 'String',
    delta: 'Int64',
    location: 'Point',
    poste: variant !== 'D' ? 'Nullable(String)' : 'String',
    pair_ip: 'Nullable(String)',
    release: 'Nullable(String)',
    embauche: "Nullable(DateTime64(3, 'UTC'))",
    notes: 'Array(String)'
  };
}

export function clickhouseDDL(variant) {
  const cols = Object.entries(columns(variant))
    .map(([name, type]) => `    \`${name}\` ${type}`)
    .join(',\n');
  // L’index text est celui que la traduction recommande : la recherche plein texte est vérifiée index compris
  const index = '    INDEX idx_message_text lowerUTF8(message) TYPE text(tokenizer = splitByNonAlpha)';
  return `CREATE DATABASE IF NOT EXISTS logs;\nCREATE TABLE ${TABLE} (\n${cols},\n${index}\n) ENGINE = MergeTree ORDER BY (service, timestamp);`;
}

/*
 * Configuration Passerelle utilisée par le banc (une par schéma) et par les instantanés (schéma N).
 * Le schéma des colonnes est fourni : c’est lui qui permet une traduction fidèle sur les champs facultatifs,
 * les tableaux et les entiers. Avec le schéma D, la chaîne vide représente un champ absent.
 */
export function configOverride(variant = 'N') {
  const o = {
    clickhouse: {
      default_table: TABLE,
      time_field: 'timestamp',
      text_fields: ['message', 'title', 'notes'],
      ip_fields: ['pair_ip'],
      version_fields: ['release'],
      index_mapping: { 'logs-*': TABLE },
      field_mapping: { '@timestamp': 'timestamp' },
      columns: columns(variant),
      empty_as_missing: variant === 'D'
    }
  };
  if (variant === 'S') delete o.clickhouse.columns;
  return o;
}

export function esDocument(d) {
  const o = {};
  for (const [k, v] of Object.entries(d)) {
    if (v === undefined || k === '_id') continue;
    if (k === 'method') o.http = { method: v };
    else o[k] = v;
  }
  return o;
}

export function clickhouseRow(d) {
  const o = {};
  for (const [k, v] of Object.entries(d)) {
    if (v === undefined) continue;
    if (k === '@timestamp') o.timestamp = v;
    else if (k === 'method') o['http.method'] = v;
    else if (k === 'location')
      o.location = [v.lon, v.lat]; // Point : (longitude, latitude)
    else o[k] = v;
  }
  return o;
}
