/*
 * Jeu du banc de la chaîne complète : un index Elasticsearch, le pipeline Logstash qui le remplit, les lignes qu’il lit
 * et les requêtes qu’on lui pose. Tout est déterministe : ni horloge, ni hasard du système.
 */
export const INDEX = 'acces-web';
export const LIGNES = 2000;
const DEBUT = Date.UTC(2026, 2, 8);

export const MAPPING = {
  mappings: {
    dynamic: false,
    properties: {
      '@timestamp': { type: 'date' },
      client: { properties: { ip: { type: 'ip' } } },
      user: { properties: { name: { type: 'keyword' } } },
      http: {
        properties: { method: { type: 'keyword' }, status: { type: 'integer' }, bytes: { type: 'long' } }
      },
      url: { properties: { path: { type: 'keyword' } } },
      duree: { type: 'double' },
      equipe: { type: 'keyword' },
      tentatives: { type: 'integer' },
      cache: { type: 'boolean' },
      gravite: { type: 'keyword' },
      tags: { type: 'keyword' },
      message: { type: 'text' }
    }
  }
};

// Les filtres d’un pipeline d’accès courant : grok, date, kv, mutate, conditions, drop
export const FILTRES = String.raw`
  grok {
    match => { "message" => '%{IP:[client][ip]} - (?:%{USER:[user][name]}|-) \[%{HTTPDATE:horodatage}\] "%{WORD:[http][method]} %{URIPATH:[url][path]}(?:%{URIPARAM:[url][query]})?" %{INT:[http][status]:int} (?:%{INT:[http][bytes]:int}|-) %{NUMBER:duree:float}(?: %{GREEDYDATA:reste})?' }
  }
  if "_grokparsefailure" not in [tags] {
    date { match => ["horodatage", "dd/MMM/yyyy:HH:mm:ss Z"] remove_field => ["horodatage"] }
    kv { source => "reste" remove_field => ["reste"] }
    if [url][path] =~ /^\/sante/ { drop { } }
    mutate {
      lowercase => ["equipe"]
      gsub => ["[url][path]", "/[0-9]+", "/N"]
    }
    if [http][status] >= 500 { mutate { add_field => { "gravite" => "haute" } add_tag => ["erreur", "%{[http][method]}"] } }
    else if [http][status] >= 400 { mutate { add_field => { "gravite" => "moyenne" } } }
  } else {
    date { match => ["message", "ISO8601"] tag_on_failure => ["sans_date"] }
    mutate { add_field => { "gravite" => "inconnue" } }
  }
`;

const MOIS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function lignes() {
  let s = 7;
  const rnd = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
  const pick = list => list[Math.floor(rnd() * list.length)];
  const deux = n => String(n).padStart(2, '0');
  const out = [];
  for (let i = 0; i < LIGNES; i++) {
    // Une ligne toutes les 86 secondes environ, sur deux jours, écrite à l’heure de Paris en hiver (+0100)
    const d = new Date(DEBUT + i * 86400 + Math.floor(rnd() * 1000) + 3600000);
    const quand = `${deux(d.getUTCDate())}/${MOIS[d.getUTCMonth()]}/${d.getUTCFullYear()}:${deux(d.getUTCHours())}:${deux(d.getUTCMinutes())}:${deux(d.getUTCSeconds())} +0100`;
    const ip = i % 11 === 3 ? '2001:db8::1' : `10.0.${i % 3}.${(i * 7) % 50}`;
    const user = i % 4 === 0 ? '-' : pick(['alice', 'bob', 'Carol', 'dave']);
    const path = pick([
      '/',
      '/panier',
      `/article/${i % 90}`,
      '/a-propos',
      '/sante',
      '/api/v1/commande',
      '/recherche?q=a+b'
    ]);
    const status = pick([200, 200, 200, 200, 201, 304, 404, 404, 500, 503]);
    const bytes = status === 304 ? '-' : Math.floor(rnd() * 90000);
    const duree = (Math.floor(rnd() * 4000) / 1000).toFixed(3);
    const kv = pick([
      '',
      ' equipe=Paiement tentatives=3',
      ' equipe=PANIER cache=true',
      ' equipe="Équipe client" tentatives=0 cache=false',
      ' tentatives=12'
    ]);
    out.push(`${ip} - ${user} [${quand}] "${pick(['GET', 'GET', 'POST'])} ${path}" ${status} ${bytes} ${duree}${kv}`);
  }
  // Deux lignes que le motif ne lit pas : la première est une date, la seconde n’en est pas une
  out.push('2026-03-08T12:00:00Z', 'ligne illisible');
  return out;
}

const total = query => ({ size: 0, track_total_hits: true, query });
const terme = (champ, sub) => ({
  size: 0,
  aggs: { g: { terms: { field: champ, size: 50 }, ...(sub ? { aggs: sub } : {}) } }
});
// La ligne sans date reçoit celle de son ingestion, différente des deux côtés : les tranches de temps l’excluent
const PERIODE = { range: { '@timestamp': { gte: '2026-03-08T00:00:00Z', lt: '2026-03-11T00:00:00Z' } } };
export const REQUETES = [
  { id: 'nombre_de_documents', dsl: total({ match_all: {} }) },
  { id: 'par_code', dsl: terme('http.status') },
  { id: 'par_chemin', dsl: terme('url.path', { d: { avg: { field: 'duree' } }, o: { sum: { field: 'http.bytes' } } }) },
  { id: 'par_equipe', dsl: terme('equipe', { t: { sum: { field: 'tentatives' } } }) },
  { id: 'par_gravite', dsl: terme('gravite') },
  { id: 'par_etiquette', dsl: terme('tags') },
  { id: 'par_cache', dsl: terme('cache') },
  {
    id: 'par_heure',
    dsl: {
      size: 0,
      query: PERIODE,
      aggs: {
        h: {
          date_histogram: { field: '@timestamp', calendar_interval: 'hour', time_zone: 'Europe/Paris' },
          aggs: { max: { max: { field: 'duree' } }, ips: { cardinality: { field: 'client.ip' } } }
        }
      }
    }
  },
  {
    id: 'erreurs_par_jour',
    dsl: {
      size: 0,
      query: { bool: { filter: [PERIODE, { range: { 'http.status': { gte: 500 } } }] } },
      aggs: {
        j: {
          date_histogram: { field: '@timestamp', fixed_interval: '1d' },
          aggs: { m: { terms: { field: 'http.method' } } }
        }
      }
    }
  },
  { id: 'sans_utilisateur', dsl: total({ bool: { must_not: [{ exists: { field: 'user.name' } }] } }) },
  { id: 'sans_octets', dsl: total({ bool: { must_not: [{ exists: { field: 'http.bytes' } }] } }) },
  { id: 'reseau', dsl: total({ term: { 'client.ip': '10.0.1.0/28' } }) },
  { id: 'reseau_ipv6', dsl: total({ term: { 'client.ip': '2001:db8::/32' } }) },
  { id: 'texte', dsl: total({ match: { message: 'panier' } }) },
  { id: 'illisibles', dsl: total({ term: { tags: '_grokparsefailure' } }) },
  { id: 'lues_malgre_tout', dsl: total({ bool: { filter: [PERIODE, { term: { gravite: 'inconnue' } }] } }) },
  {
    id: 'centiles',
    tol: 0.05,
    dsl: {
      size: 0,
      aggs: { p: { percentiles: { field: 'duree', percents: [50, 95] } }, s: { stats: { field: 'duree' } } }
    }
  }
];
