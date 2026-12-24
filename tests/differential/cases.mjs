/*
 * Cas du banc différentiel.
 *
 * Chaque cas est une requête DSL exécutée telle quelle sur Elasticsearch ; sa traduction est exécutée
 * sur ClickHouse et les deux résultats doivent être identiques.
 *
 *   known      écart connu, avec sa raison. Le cas doit alors diverger : s’il devient identique,
 *              le banc échoue pour rappeler de retirer la mention. Formes acceptées :
 *                'raison'                       quel que soit le schéma et le fuseau
 *                { N: 'raison' }                seulement avec le schéma Nullable (D : valeurs par défaut)
 *                { '@Europe/Paris': 'raison' }  seulement quand le serveur ClickHouse est dans ce fuseau
 *                { es7: 'raison' }              seulement sur cette version majeure d’Elasticsearch
 *   unsupported  construction valide pour Elasticsearch mais hors de portée de la traduction : le cas
 *              réussit si elle est déclarée « à reprendre » et si le SQL s’arrête au lieu de répondre
 *   tz         fuseaux du serveur ClickHouse à essayer (défaut : UTC seul)
 *   composite  nom de l’agrégation composite à paginer jusqu’au bout des deux côtés
 *   tol        tolérance relative pour les mesures approchées (cardinality, percentiles)
 *   config     options de configuration propres au cas, fusionnées avec celles du banc
 *   sansSchema raison d’un résultat faux et non signalé quand la traduction ne connaît pas les colonnes (variante S)
 *   pit        requête jouée sous un point-in-time côté Elasticsearch (tri sur _shard_doc)
 */
import { BASE, DAY, dataset, SALES } from './dataset.mjs';

const TS = '@timestamp';
const T10 = BASE + 2 * DAY; // 2026-03-10T00:00:00Z
const PARIS = ['UTC', 'Europe/Paris'];
const STRICT = { clickhouse: { text_match: 'strict' } };
const total = query => ({ size: 0, track_total_hits: true, query });
const perDay = aggs => ({ size: 0, aggs: { d: { date_histogram: { field: TS, calendar_interval: 'day' }, aggs } } });
const EPOCH = k => Date.parse(dataset()[k]['@timestamp']); // horodatage exact du document k
// Tri des groupes sur un chemin vers une sous-agrégation
const LATENCE = { avg: { field: 'latency_ms' } };
// Garde les groupes dont la latence moyenne (lat) dépasse 1500 ms
const PLUS_LENT = { buckets_path: { v: 'lat' }, script: 'params.v > 1500' };
const ERREURS = { range: { status: { gte: 500 } } };
// Filtre vide pour un seul service (api) : sa place dans le tri ne dépend pas d’un départage
const SAUF_API = { bool: { must_not: [{ term: { service: 'api' } }] } };
const triService = (order, aggs, size) => ({
  size: 0,
  aggs: { svc: { terms: { field: 'service', order, ...(size ? { size } : {}) }, aggs } }
});
const sousErreurs = aggs => ({ f: { filter: ERREURS, aggs } });
const sansApi = aggs => ({ f: { filter: SAUF_API, aggs } });
const NAN_ES7 = {
  es7: 'Elasticsearch 7.17 met NaN en dernier dans les deux sens ; 8 et 9 le mettent en tête d’un tri décroissant'
};
const CLASSE =
  "if (doc['latency_ms'].value < 100) { emit('rapide'); } else if (doc['latency_ms'].value < 1000) { emit('normal'); } else { emit('lent'); }";

export const CASES = [
  /* ---------- Regroupements ---------- */
  {
    id: 'agg_terms_metriques',
    dsl: {
      size: 0,
      aggs: {
        svc: {
          terms: { field: 'service' },
          aggs: { lat: { avg: { field: 'latency_ms' } }, mx: { max: { field: 'bytes' } } }
        }
      }
    }
  },
  { id: 'agg_terms_nom_du_champ', dsl: { size: 0, aggs: { service: { terms: { field: 'service' } } } } },
  // Agrégations nommées comme une colonne citée ailleurs dans la requête : l’alias ne doit pas la masquer
  {
    id: 'agg_alias_masque_colonne',
    dsl: { size: 0, query: { term: { host: 'web-1' } }, aggs: { host: { terms: { field: 'service' } } } }
  },
  {
    id: 'agg_metrique_nom_du_champ',
    dsl: {
      size: 0,
      query: { range: { bytes: { gte: 50000 } } },
      aggs: {
        svc: {
          terms: { field: 'service' },
          aggs: { bytes: { sum: { field: 'bytes' } }, moy: { avg: { field: 'bytes' } } }
        }
      }
    }
  },
  {
    id: 'agg_terms_imbriques',
    dsl: {
      size: 0,
      aggs: {
        svc: {
          terms: { field: 'service', size: 3 },
          aggs: { h: { terms: { field: 'host', size: 2 }, aggs: { lat: { avg: { field: 'latency_ms' } } } } }
        }
      }
    }
  },
  {
    id: 'agg_terms_3_niveaux',
    dsl: {
      size: 0,
      aggs: {
        svc: {
          terms: { field: 'service', size: 3 },
          aggs: { lvl: { terms: { field: 'level', size: 2 }, aggs: { st: { terms: { field: 'status', size: 2 } } } } }
        }
      }
    }
  },
  // Agrégations imbriquées avec filtre : le filtre commun et chaque top N sont nommés (CTE)
  {
    id: 'agg_imbrique_filtre',
    dsl: {
      size: 0,
      query: {
        bool: {
          filter: [{ range: { [TS]: { gte: '2026-03-08T12:00:00Z' } } }],
          must_not: [{ term: { env: 'staging' } }]
        }
      },
      aggs: {
        svc: {
          terms: { field: 'service', size: 3 },
          aggs: {
            h: {
              terms: { field: 'host', size: 2 },
              aggs: { lat: { avg: { field: 'latency_ms' } }, m: { terms: { field: 'http.method', size: 2 } } }
            }
          }
        }
      }
    }
  },
  {
    id: 'agg_imbrique_runtime',
    dsl: {
      size: 0,
      runtime_mappings: { hote: { type: 'keyword', script: "emit(doc['host'].value.toLowerCase())" } },
      query: { bool: { must_not: [{ prefix: { hote: 'db' } }] } },
      aggs: {
        svc: {
          terms: { field: 'service', size: 2 },
          aggs: {
            h: {
              terms: { field: 'hote', size: 3 },
              aggs: { derniers: { top_hits: { size: 1, sort: [{ [TS]: 'desc' }] } } }
            }
          }
        }
      }
    }
  },
  {
    id: 'agg_imbrique_global',
    dsl: {
      size: 0,
      query: { term: { level: 'ERROR' } },
      aggs: {
        svc: {
          terms: { field: 'service', size: 2 },
          aggs: {
            tous: {
              global: {},
              aggs: { h: { terms: { field: 'host', size: 2 }, aggs: { lvl: { terms: { field: 'level', size: 2 } } } } }
            }
          }
        }
      }
    }
  },
  {
    id: 'agg_global_imbrique',
    dsl: {
      size: 0,
      query: { term: { level: 'ERROR' } },
      aggs: {
        tous: {
          global: {},
          aggs: { svc: { terms: { field: 'service', size: 2 }, aggs: { h: { terms: { field: 'host', size: 2 } } } } }
        },
        svc: { terms: { field: 'service', size: 2 }, aggs: { h: { terms: { field: 'host', size: 2 } } } }
      }
    }
  },
  {
    id: 'agg_global_runtime',
    dsl: {
      size: 0,
      runtime_mappings: { hote: { type: 'keyword', script: "emit(doc['host'].value.toLowerCase())" } },
      query: { term: { level: 'ERROR' } },
      aggs: {
        tous: {
          global: {},
          aggs: { svc: { terms: { field: 'service', size: 2 }, aggs: { h: { terms: { field: 'hote', size: 2 } } } } }
        }
      }
    }
  },
  {
    id: 'agg_imbrique_date',
    dsl: {
      size: 0,
      query: { range: { status: { gte: 400 } } },
      aggs: {
        svc: {
          terms: { field: 'service', size: 3 },
          aggs: {
            d: {
              date_histogram: { field: TS, calendar_interval: 'day' },
              aggs: { h: { terms: { field: 'host', size: 2 } } }
            }
          }
        }
      }
    }
  },
  {
    id: 'agg_imbrique_pipeline',
    dsl: {
      size: 0,
      query: { range: { status: { gte: 400 } } },
      aggs: {
        svc: {
          terms: { field: 'service', size: 3 },
          aggs: { h: { terms: { field: 'host', size: 3 }, aggs: { s: { sum: { field: 'bytes' } } } } }
        },
        mx: { max_bucket: { buckets_path: 'svc>_count' } }
      }
    }
  },
  {
    id: 'agg_terms_tri_metrique',
    dsl: {
      size: 0,
      aggs: {
        h: {
          terms: { field: 'host', size: 5, order: { lat: 'desc' } },
          aggs: { lat: { avg: { field: 'latency_ms' } } }
        }
      }
    }
  },
  {
    id: 'agg_terms_tri_cle',
    dsl: { size: 0, aggs: { h: { terms: { field: 'host', size: 20, order: { _key: 'asc' } } } } }
  },
  // Tri sur un chemin : mesure sous un filtre, valeur d’une mesure multiple, nombre de documents du filtre
  { id: 'agg_terms_tri_filtre_mesure', dsl: triService({ 'f>m': 'desc' }, sousErreurs({ m: LATENCE })) },
  {
    id: 'agg_terms_tri_filtre_stats',
    dsl: triService({ 'f>s.avg': 'asc' }, sousErreurs({ s: { stats: { field: 'latency_ms' } } }))
  },
  { id: 'agg_terms_tri_filtre_seul', dsl: triService({ f: 'desc' }, sousErreurs({})) },
  { id: 'agg_terms_tri_filtre_doc_count', dsl: triService({ 'f.doc_count': 'asc' }, sousErreurs({ m: LATENCE })) },
  {
    id: 'agg_terms_tri_mesure_value',
    dsl: triService({ 'lat.value': 'desc' }, { lat: LATENCE })
  },
  // Elasticsearch ne lit _count sur un filtre que dans un pipeline (HTTP 400 dans un tri : f ou f.doc_count) ; la
  // traduction refuse de même, avec l’écriture valide dans son message
  { id: 'agg_terms_tri_filtre_chemin_count', dsl: triService({ 'f>_count': 'desc' }, sousErreurs({ m: LATENCE })) },
  { id: 'agg_terms_tri_filtre_point_count', dsl: triService({ 'f._count': 'desc' }, sousErreurs({ m: LATENCE })) },
  // Groupe vide : NaN pour avg et les centiles, +∞ pour min, −∞ pour max, 0 pour sum. Elasticsearch 8 et 9 les classent
  // par Double.compare : NaN et +∞ en tête d’un tri décroissant, −∞ en tête d’un tri croissant
  // shard_size : 1 ne change rien à cet ordre dans Elasticsearch 8 et 9 : le shard garde le groupe sans valeur (issue 29)
  ...[
    ['avg', { m: LATENCE }, 'f>m'],
    ['centile', { p: { percentiles: { field: 'latency_ms', percents: [50] } } }, 'f>p.50']
  ].map(([id, aggs, path]) => ({
    id: `agg_terms_tri_vide_shard_${id}`,
    known: NAN_ES7,
    tol: 0.05,
    dsl: {
      size: 0,
      aggs: {
        svc: { terms: { field: 'service', size: 1, shard_size: 1, order: { [path]: 'desc' } }, aggs: sansApi(aggs) }
      }
    }
  })),
  // Sous une autre agrégation, ou en multi_terms, le shard écarte d’abord les groupes sans valeur : au-delà de shard_size,
  // ils n’ont pas leur place dans le top N
  ...[
    [
      'imbrique',
      agg => ({ e: { terms: { field: 'env', size: 5, order: { _key: 'asc' } }, aggs: { svc: agg } } }),
      { field: 'service' }
    ],
    ['remplacement', agg => ({ svc: agg }), { field: 'service', missing: 'aucun' }]
  ].map(([id, place, on]) => ({
    id: `agg_terms_tri_vide_${id}`,
    tol: 0.05,
    dsl: {
      size: 0,
      aggs: place({
        terms: { ...on, size: 2, shard_size: 2, order: { 'f>m': 'desc' } },
        aggs: sansApi({ m: LATENCE })
      })
    }
  })),
  { id: 'agg_terms_tri_vide_avg_desc', known: NAN_ES7, dsl: triService({ 'f>m': 'desc' }, sansApi({ m: LATENCE })) },
  {
    id: 'agg_terms_tri_vide_stats_avg_desc',
    known: NAN_ES7,
    dsl: triService({ 'f>s.avg': 'desc' }, sansApi({ s: { stats: { field: 'bytes' } } }))
  },
  {
    id: 'agg_terms_tri_vide_centile_desc',
    known: NAN_ES7,
    tol: 0.05,
    dsl: triService({ 'f>p.50': 'desc' }, sansApi({ p: { percentiles: { field: 'latency_ms', percents: [50] } } }), 1)
  },
  { id: 'agg_terms_tri_vide_avg_asc', dsl: triService({ 'f>m': 'asc' }, sansApi({ m: LATENCE })) },
  { id: 'agg_terms_tri_vide_sum_asc', dsl: triService({ 'f>m': 'asc' }, sansApi({ m: { sum: { field: 'bytes' } } })) },
  {
    id: 'agg_terms_tri_vide_min_desc',
    dsl: triService({ 'f>m': 'desc' }, sansApi({ m: { min: { field: 'bytes' } } }))
  },
  { id: 'agg_terms_tri_vide_min_asc', dsl: triService({ 'f>m': 'asc' }, sansApi({ m: { min: { field: 'bytes' } } })) },
  { id: 'agg_terms_tri_vide_max_asc', dsl: triService({ 'f>m': 'asc' }, sansApi({ m: { max: { field: 'bytes' } } })) },
  {
    id: 'agg_terms_tri_vide_max_desc',
    dsl: triService({ 'f>m': 'desc' }, sansApi({ m: { max: { field: 'bytes' } } }))
  },
  {
    id: 'agg_terms_tri_vide_stats_min_desc',
    dsl: triService({ 'f>s.min': 'desc' }, sansApi({ s: { stats: { field: 'bytes' } } }))
  },
  {
    id: 'agg_terms_tri_vide_stats_max_asc',
    dsl: triService({ 'f>s.max': 'asc' }, sansApi({ s: { stats: { field: 'bytes' } } }))
  },
  // Plusieurs groupes vides : départagés par clé croissante, en tête
  {
    id: 'agg_terms_tri_vides_departages',
    dsl: triService(
      { 'f>m': 'desc' },
      { f: { filter: { term: { service: 'Search' } }, aggs: { m: { min: { field: 'bytes' } } } } }
    )
  },
  // Le top N choisi par le chemin restreint les requêtes des niveaux inférieurs. Les parents y sortent par clé, pas par
  // la mesure : ces cas retiennent des groupes dont les deux ordres coïncident
  {
    id: 'agg_terms_tri_filtre_avec_enfant',
    dsl: triService({ 'f>m': 'desc' }, { ...sousErreurs({ m: LATENCE }), h: { terms: { field: 'host', size: 2 } } }, 2)
  },
  // Filtre qui porte aussi un regroupement, filtres imbriqués, missing : la cible n’a pas de colonne sur le niveau trié
  {
    id: 'agg_terms_tri_filtre_mixte',
    dsl: triService(
      { 'f>m': 'desc' },
      { f: { filter: { term: { level: 'ERROR' } }, aggs: { m: LATENCE, h: { terms: { field: 'host', size: 2 } } } } },
      2
    )
  },
  {
    id: 'agg_terms_tri_filtre_mixte_seul',
    dsl: triService({ f: 'desc' }, { f: { filter: ERREURS, aggs: { h: { terms: { field: 'host', size: 2 } } } } }, 2)
  },
  {
    id: 'agg_terms_tri_filtres_imbriques',
    dsl: triService(
      { 'f1>f2>m': 'asc' },
      {
        f1: {
          filter: { term: { level: 'ERROR' } },
          aggs: { f2: { filter: ERREURS, aggs: { m: LATENCE } } }
        }
      },
      2
    )
  },
  {
    id: 'agg_terms_tri_missing',
    dsl: triService({ 'absent>m': 'asc' }, { absent: { missing: { field: 'env' }, aggs: { m: LATENCE } } }, 1)
  },
  // Centiles et rangs : la clé désigne un élément, pas le tableau, dont le premier centile déciderait du classement.
  // size: 1 retient un écart net entre les deux moteurs ; les centiles sont en ordre croissant, comme Elasticsearch les rend
  {
    id: 'agg_terms_tri_centile_cle',
    tol: 0.05,
    dsl: triService({ 'p.99': 'asc' }, { p: { percentiles: { field: 'latency_ms', percents: [50, 99] } } }, 1)
  },
  {
    id: 'agg_terms_tri_centile_crochets',
    tol: 0.05,
    dsl: triService({ 'p[37.5]': 'desc' }, { p: { percentiles: { field: 'latency_ms', percents: [37.5, 99] } } }, 1)
  },
  {
    id: 'agg_terms_tri_centile_hors_liste',
    tol: 0.05,
    dsl: triService({ 'p.70': 'desc' }, { p: { percentiles: { field: 'latency_ms', percents: [99] } } }, 1)
  },
  {
    id: 'agg_terms_tri_filtre_centile',
    tol: 0.1,
    dsl: triService(
      { 'f>p.99': 'asc' },
      sousErreurs({ p: { percentiles: { field: 'latency_ms', percents: [50, 99] } } }),
      1
    )
  },
  {
    id: 'agg_terms_tri_rang_cle',
    tol: 0.05,
    dsl: triService({ 'r.1500': 'asc' }, { r: { percentile_ranks: { field: 'latency_ms', values: [1500] } } }, 1)
  },
  {
    id: 'agg_terms_tri_rang_crochets',
    tol: 0.05,
    dsl: triService({ 'r[1500.5]': 'asc' }, { r: { percentile_ranks: { field: 'latency_ms', values: [1500.5] } } }, 1)
  },
  // Le même chemin sur les autres regroupements triables
  {
    id: 'agg_histogram_tri_filtre',
    dsl: {
      size: 0,
      aggs: {
        s: {
          histogram: { field: 'status', interval: 100, order: { 'f>m': 'desc' } },
          aggs: { f: { filter: { term: { level: 'ERROR' } }, aggs: { m: LATENCE } } }
        }
      }
    }
  },
  {
    id: 'agg_date_histogram_tri_filtre',
    dsl: {
      size: 0,
      aggs: {
        d: {
          date_histogram: { field: TS, calendar_interval: 'day', order: { 'f>m': 'asc' } },
          aggs: sousErreurs({ m: LATENCE })
        }
      }
    }
  },
  // Chemins qu’Elasticsearch refuse dans un tri : la traduction les déclare « à reprendre »
  { id: 'agg_terms_tri_inconnu', dsl: triService({ absent: 'desc' }, { lat: LATENCE }) },
  { id: 'agg_terms_tri_chemin_inconnu', dsl: triService({ 'f>absent': 'desc' }, sousErreurs({ m: LATENCE })) },
  {
    id: 'agg_terms_tri_sous_terms',
    dsl: triService({ 'h>m': 'desc' }, { h: { terms: { field: 'host' }, aggs: { m: LATENCE } } })
  },
  { id: 'agg_terms_tri_stats_sans_cle', dsl: triService({ s: 'desc' }, { s: { stats: { field: 'bytes' } } }) },
  {
    id: 'agg_terms_tri_stats_cle_inconnue',
    dsl: triService({ 's.absente': 'desc' }, { s: { stats: { field: 'bytes' } } })
  },
  {
    id: 'agg_terms_tri_centiles_sans_cle',
    dsl: triService({ p: 'desc' }, { p: { percentiles: { field: 'latency_ms', percents: [50] } } })
  },
  { id: 'agg_terms_tri_filtre_cle', dsl: triService({ 'f.avg': 'desc' }, sousErreurs({ m: LATENCE })) },
  {
    id: 'agg_terms_include',
    dsl: { size: 0, aggs: { h: { terms: { field: 'host', include: ['web-1', 'web-2', 'Web-A'] } } } }
  },
  { id: 'agg_terms_exclude_regex', dsl: { size: 0, aggs: { h: { terms: { field: 'host', exclude: 'web-.*' } } } } },
  { id: 'agg_terms_missing', dsl: { size: 0, aggs: { e: { terms: { field: 'env', missing: 'N/A' } } } } },
  { id: 'agg_terms_champ_absent', dsl: { size: 0, aggs: { e: { terms: { field: 'env' } } } } },
  {
    id: 'agg_terms_chaine_vide',
    known: { D: 'valeur par défaut : une chaîne vide réelle ne se distingue plus d’un champ absent' },
    dsl: { size: 0, aggs: { u: { terms: { field: 'user' } } } }
  },
  {
    id: 'agg_terms_exclude_champ_absent',
    dsl: { size: 0, aggs: { e: { terms: { field: 'env', exclude: ['dev'] } } } }
  },
  {
    id: 'agg_filters_champ_absent',
    dsl: { size: 0, aggs: { f: { filters: { other_bucket: true, filters: { prod: { term: { env: 'prod' } } } } } } }
  },
  {
    id: 'agg_mesures_champ_absent',
    dsl: { size: 0, aggs: { n: { value_count: { field: 'env' } }, u: { cardinality: { field: 'env' } } } }
  },
  { id: 'agg_histogramme', dsl: { size: 0, aggs: { h: { histogram: { field: 'latency_ms', interval: 500 } } } } },
  {
    id: 'agg_filters_autres',
    dsl: {
      size: 0,
      aggs: {
        f: {
          filters: {
            other_bucket: true,
            filters: { err: { range: { status: { gte: 500 } } }, slow: { range: { latency_ms: { gt: 2000 } } } }
          }
        }
      }
    }
  },
  {
    id: 'agg_filter_sous_terms',
    dsl: {
      size: 0,
      aggs: { err: { filter: { range: { status: { gte: 500 } } }, aggs: { svc: { terms: { field: 'service' } } } } }
    }
  },
  {
    id: 'agg_global',
    dsl: {
      size: 0,
      query: { term: { level: 'ERROR' } },
      aggs: {
        svc: { terms: { field: 'service' } },
        tous: { global: {}, aggs: { svc: { terms: { field: 'service' } } } }
      }
    }
  },
  { id: 'agg_missing', dsl: { size: 0, aggs: { sans_env: { missing: { field: 'env' } } } } },
  {
    id: 'agg_top_hits',
    dsl: {
      size: 0,
      aggs: {
        svc: {
          terms: { field: 'service', size: 3 },
          aggs: { derniers: { top_hits: { size: 2, sort: [{ [TS]: 'desc' }] } } }
        }
      }
    }
  },
  {
    id: 'agg_range_plage_vide',
    dsl: {
      size: 0,
      aggs: {
        r: {
          range: {
            field: 'latency_ms',
            ranges: [
              { key: 'bas', to: 100 },
              { key: 'milieu', from: 100, to: 3000 },
              { key: 'haut', from: 5000 }
            ]
          }
        }
      }
    }
  },
  {
    id: 'agg_range_cles',
    dsl: { size: 0, aggs: { r: { range: { field: 'latency_ms', ranges: [{ to: 100 }, { from: 100, to: 3000 }] } } } }
  },
  {
    id: 'agg_range_mesures',
    dsl: {
      size: 0,
      aggs: {
        r: {
          range: {
            field: 'latency_ms',
            ranges: [
              { key: 'bas', to: 100 },
              { key: 'milieu', from: 100, to: 3000 },
              { key: 'haut', from: 5000 }
            ]
          },
          aggs: {
            moy: { avg: { field: 'bytes' } },
            mx: { max: { field: 'bytes' } },
            s: { sum: { field: 'bytes' } },
            err: { filter: { range: { status: { gte: 500 } } }, aggs: { lat: { avg: { field: 'latency_ms' } } } }
          }
        }
      }
    }
  },
  {
    id: 'agg_range_chevauchement',
    dsl: {
      size: 0,
      aggs: {
        r: {
          range: {
            field: 'latency_ms',
            ranges: [
              { key: 'tout', from: 0 },
              { key: 'lent', from: 1000 },
              { key: 'tres_lent', from: 2500 }
            ]
          }
        }
      }
    }
  },
  {
    id: 'agg_range_sous_terms',
    dsl: {
      size: 0,
      query: { range: { status: { gte: 300 } } },
      aggs: {
        svc: {
          terms: { field: 'service', size: 3 },
          aggs: {
            r: {
              range: {
                field: 'latency_ms',
                ranges: [{ to: 500 }, { from: 500, to: 2000 }, { from: 2000, to: 2500 }, { from: 9000 }]
              },
              aggs: { moy: { avg: { field: 'bytes' } } }
            }
          }
        }
      }
    }
  },
  {
    id: 'agg_range_parent',
    dsl: {
      size: 0,
      aggs: {
        r: {
          range: {
            field: 'latency_ms',
            ranges: [
              { key: 'bas', to: 1000 },
              { key: 'haut', from: 1000 },
              { key: 'vide', from: 9000 }
            ]
          },
          aggs: { svc: { terms: { field: 'service', size: 2 } } }
        }
      }
    }
  },
  {
    id: 'agg_range_chevauchement_parent',
    dsl: {
      size: 0,
      aggs: {
        r: {
          range: {
            field: 'latency_ms',
            ranges: [
              { key: 'tout', from: 0 },
              { key: 'lent', from: 1000 }
            ]
          },
          aggs: { svc: { terms: { field: 'service', size: 2 } } }
        }
      }
    }
  },
  {
    id: 'agg_range_champ_absent',
    dsl: {
      size: 0,
      aggs: {
        r: {
          range: { field: 'bytes', ranges: [{ to: 50000 }, { from: 50000 }] },
          aggs: { envs: { cardinality: { field: 'env' } } }
        }
      }
    }
  },
  {
    id: 'agg_date_range',
    tz: PARIS,
    dsl: {
      size: 0,
      aggs: {
        r: {
          date_range: {
            field: TS,
            ranges: [
              { key: 'avant', to: '2026-03-09T00:00:00Z' },
              { key: 'pendant', from: '2026-03-09T00:00:00Z', to: '2026-03-10' },
              { key: 'apres', from: '2026-03-10||/d' },
              { key: 'jamais', from: '2027-01-01' }
            ]
          }
        }
      }
    }
  },
  {
    id: 'agg_filters_mesures',
    dsl: {
      size: 0,
      aggs: {
        f: {
          filters: {
            other_bucket_key: 'reste',
            filters: {
              err: { range: { status: { gte: 500 } } },
              lent: { range: { latency_ms: { gt: 2000 } } },
              aucun: { term: { level: 'AUCUN' } }
            }
          },
          aggs: { moy: { avg: { field: 'bytes' } }, n: { value_count: { field: 'env' } } }
        }
      }
    }
  },
  {
    id: 'agg_filters_sous_terms',
    dsl: {
      size: 0,
      aggs: {
        svc: {
          terms: { field: 'service', size: 2 },
          aggs: {
            f: {
              filters: {
                filters: {
                  err: { range: { status: { gte: 500 } } },
                  sans_env: { bool: { must_not: [{ exists: { field: 'env' } }] } }
                }
              }
            }
          }
        }
      }
    }
  },
  {
    id: 'agg_filters_parent',
    dsl: {
      size: 0,
      aggs: {
        f: {
          filters: {
            filters: { err: { range: { status: { gte: 500 } } }, lent: { range: { latency_ms: { gt: 2000 } } } }
          },
          aggs: { svc: { terms: { field: 'service', size: 2 } } }
        }
      }
    }
  },

  /* ---------- Histogrammes de dates ---------- */
  {
    id: 'agg_date_jour',
    tz: PARIS,
    dsl: { size: 0, aggs: { d: { date_histogram: { field: TS, calendar_interval: 'day' } } } }
  },
  {
    id: 'agg_date_6h',
    tz: PARIS,
    dsl: { size: 0, aggs: { d: { date_histogram: { field: TS, fixed_interval: '6h' } } } }
  },
  {
    id: 'agg_date_fuseau_explicite',
    tz: PARIS,
    dsl: {
      size: 0,
      aggs: { d: { date_histogram: { field: TS, calendar_interval: 'day', time_zone: 'Europe/Paris' } } }
    }
  },
  {
    id: 'agg_date_semaine',
    tz: PARIS,
    dsl: { size: 0, aggs: { d: { date_histogram: { field: TS, calendar_interval: 'week' } } } }
  },
  {
    id: 'agg_date_mois',
    tz: PARIS,
    dsl: { size: 0, aggs: { d: { date_histogram: { field: TS, calendar_interval: 'month' } } } }
  },
  {
    id: 'agg_date_semaine_fuseau',
    tz: PARIS,
    dsl: {
      size: 0,
      aggs: { d: { date_histogram: { field: TS, calendar_interval: 'week', time_zone: 'Europe/Paris' } } }
    }
  },
  {
    id: 'agg_date_heure_fuseau',
    tz: PARIS,
    dsl: {
      size: 0,
      query: { range: { [TS]: { lt: '2026-03-08T06:00:00Z' } } },
      aggs: { d: { date_histogram: { field: TS, calendar_interval: 'hour', time_zone: 'Asia/Kolkata' } } }
    }
  },
  {
    id: 'agg_date_extended_bounds',
    dsl: {
      size: 0,
      query: { range: { [TS]: { gte: '2026-03-09T00:00:00Z', lt: '2026-03-10T00:00:00Z' } } },
      aggs: {
        d: {
          date_histogram: {
            field: TS,
            fixed_interval: '12h',
            extended_bounds: { min: '2026-03-08T00:00:00Z', max: '2026-03-10T23:59:59Z' }
          }
        }
      }
    }
  },
  {
    id: 'agg_date_imbrique_tranches_vides',
    dsl: {
      size: 0,
      aggs: {
        svc: {
          terms: { field: 'service', size: 10 },
          aggs: { d: { date_histogram: { field: TS, fixed_interval: '1h' } } }
        }
      }
    }
  },
  {
    id: 'agg_date_bornes_mesures',
    tz: PARIS,
    dsl: {
      size: 0,
      query: { range: { [TS]: { gte: '2026-03-09T00:00:00Z', lt: '2026-03-10T00:00:00Z' } } },
      aggs: {
        d: {
          date_histogram: {
            field: TS,
            fixed_interval: '12h',
            extended_bounds: { min: BASE, max: '2026-03-10T23:59:59Z' }
          },
          aggs: {
            lat: { avg: { field: 'latency_ms' } },
            mn: { min: { field: 'latency_ms' } },
            s: { sum: { field: 'bytes' } }
          }
        }
      }
    }
  },
  {
    id: 'agg_date_bornes_jour',
    tz: PARIS,
    dsl: {
      size: 0,
      query: { range: { [TS]: { gte: '2026-03-09T00:00:00Z', lt: '2026-03-10T00:00:00Z' } } },
      aggs: {
        d: {
          date_histogram: {
            field: TS,
            calendar_interval: 'day',
            extended_bounds: { min: '2026-03-07', max: '2026-03-12' }
          }
        }
      }
    }
  },
  {
    id: 'agg_date_imbrique_bornes',
    dsl: {
      size: 0,
      query: { range: { [TS]: { gte: '2026-03-09T00:00:00Z', lt: '2026-03-10T00:00:00Z' } } },
      aggs: {
        svc: {
          terms: { field: 'service', size: 3 },
          aggs: {
            d: {
              date_histogram: {
                field: TS,
                fixed_interval: '12h',
                extended_bounds: { min: '2026-03-08T00:00:00Z', max: '2026-03-10T23:59:59Z' }
              },
              aggs: { lat: { avg: { field: 'latency_ms' } } }
            }
          }
        }
      }
    }
  },
  {
    id: 'agg_date_trous_mesure',
    dsl: {
      size: 0,
      query: { term: { service: 'Search' } },
      aggs: {
        d: {
          date_histogram: { field: TS, fixed_interval: '1h' },
          aggs: { lat: { avg: { field: 'latency_ms' } }, mx: { max: { field: 'bytes' } } }
        }
      }
    }
  },
  {
    id: 'agg_histogramme_bornes',
    dsl: {
      size: 0,
      aggs: {
        h: {
          histogram: { field: 'latency_ms', interval: 500, extended_bounds: { min: 0, max: 4999 } },
          aggs: { lat: { avg: { field: 'bytes' } } }
        }
      }
    }
  },

  /* ---------- Mesures ---------- */
  {
    id: 'agg_metriques_globales',
    known: { D: 'valeur par défaut : une chaîne vide réelle ne se distingue plus d’un champ absent (value_count)' },
    dsl: {
      size: 0,
      aggs: {
        st: { stats: { field: 'latency_ms' } },
        es: { extended_stats: { field: 'bytes' } },
        vc: { value_count: { field: 'user' } },
        wa: { weighted_avg: { value: { field: 'latency_ms' }, weight: { field: 'bytes' } } }
      }
    }
  },
  {
    id: 'agg_metriques_sans_document',
    dsl: {
      size: 0,
      query: { term: { service: 'aucun' } },
      aggs: {
        mn: { min: { field: 'latency_ms' } },
        mx: { max: { field: 'latency_ms' } },
        av: { avg: { field: 'latency_ms' } },
        sm: { sum: { field: 'latency_ms' } },
        vc: { value_count: { field: 'latency_ms' } }
      }
    }
  },
  {
    id: 'agg_filtre_sans_document',
    dsl: {
      size: 0,
      aggs: {
        svc: {
          terms: { field: 'service', size: 2 },
          aggs: {
            vide: {
              filter: { term: { level: 'AUCUN' } },
              aggs: { mx: { max: { field: 'latency_ms' } }, av: { avg: { field: 'latency_ms' } } }
            }
          }
        }
      }
    }
  },
  {
    id: 'agg_stats_sans_document',
    dsl: {
      size: 0,
      query: { term: { service: 'aucun' } },
      aggs: {
        st: { stats: { field: 'latency_ms' } },
        es: { extended_stats: { field: 'bytes' } },
        wa: { weighted_avg: { value: { field: 'latency_ms' }, weight: { field: 'bytes' } } }
      }
    }
  },
  {
    id: 'agg_filter_vide_metriques',
    dsl: {
      size: 0,
      aggs: {
        vide: {
          filter: { term: { level: 'AUCUN' } },
          aggs: { h: { terms: { field: 'host' } }, mx: { max: { field: 'latency_ms' } } }
        }
      }
    }
  },
  {
    id: 'agg_approx',
    tol: 0.05,
    dsl: {
      size: 0,
      aggs: {
        c: { cardinality: { field: 'latency_ms' } },
        p: { percentiles: { field: 'latency_ms', percents: [50, 95, 99] } },
        rangs: { percentile_ranks: { field: 'latency_ms', values: [100, 1500] } }
      }
    }
  },

  /* ---------- Pipelines d’agrégation ---------- */
  {
    id: 'pipeline_cumul_script',
    dsl: perDay({
      s: { sum: { field: 'bytes' } },
      cs: { cumulative_sum: { buckets_path: 's' } },
      bs: { bucket_script: { buckets_path: { a: 's', n: '_count' }, script: 'params.a / params.n' } }
    })
  },
  {
    id: 'pipeline_derivative',
    dsl: perDay({ s: { sum: { field: 'bytes' } }, dv: { derivative: { buckets_path: 's' } } })
  },
  // rate : valeur par unité de temps ; une tranche mensuelle compte ses jours, une tranche fixe sa durée
  {
    id: 'agg_rate_mois_jour',
    dsl: {
      size: 0,
      aggs: {
        m: {
          date_histogram: { field: TS, calendar_interval: 'month' },
          aggs: { octets_jour: { rate: { field: 'bytes', unit: 'day' } }, docs_an: { rate: { unit: 'year' } } }
        }
      }
    }
  },
  {
    id: 'agg_rate_tranche_fixe',
    known: { D: 'valeur par défaut : 0 compte aussi les documents sans retries (mode value_count)' },
    dsl: {
      size: 0,
      aggs: {
        t: {
          date_histogram: { field: TS, fixed_interval: '6h' },
          aggs: {
            docs_heure: { rate: { unit: 'hour' } },
            valeurs_minute: { rate: { field: 'retries', mode: 'value_count', unit: 'minute' } }
          }
        }
      }
    }
  },
  { id: 'agg_rate_sans_unite', dsl: perDay({ octets: { rate: { field: 'bytes' } } }) },
  {
    id: 'agg_rate_semaine',
    dsl: {
      size: 0,
      aggs: {
        w: {
          date_histogram: { field: TS, calendar_interval: 'week' },
          aggs: { octets_jour: { rate: { field: 'bytes', unit: 'day' } } }
        }
      }
    }
  },
  // rate sous un terms, lui-même sous le date_histogram : Elasticsearch divise par la tranche de l’ancêtre (graphiques Lens ventilés)
  {
    id: 'agg_rate_sous_terms',
    dsl: {
      size: 0,
      aggs: {
        d: {
          date_histogram: { field: TS, fixed_interval: '6h' },
          aggs: { svc: { terms: { field: 'service', size: 3 }, aggs: { par_minute: { rate: { unit: 'minute' } } } } }
        }
      }
    }
  },
  {
    id: 'pipeline_serial_diff',
    dsl: perDay({ s: { sum: { field: 'bytes' } }, sd: { serial_diff: { buckets_path: 's', lag: 2 } } })
  },
  {
    id: 'pipeline_moving_avg',
    dsl: perDay({
      s: { sum: { field: 'bytes' } },
      mv: { moving_fn: { buckets_path: 's', window: 2, script: 'MovingFunctions.unweightedAvg(values)' } }
    })
  },
  {
    id: 'pipeline_moving_max',
    dsl: perDay({
      s: { sum: { field: 'bytes' } },
      mv: { moving_fn: { buckets_path: 's', window: 2, script: 'MovingFunctions.max(values)' } }
    })
  },
  {
    id: 'pipeline_moving_sum',
    dsl: perDay({
      s: { sum: { field: 'bytes' } },
      mv: { moving_fn: { buckets_path: 's', window: 2, script: 'MovingFunctions.sum(values)' } }
    })
  },
  {
    id: 'pipeline_bucket_script_premiere_tranche',
    dsl: perDay({
      m: { max: { field: 'bytes' } },
      dv: { derivative: { buckets_path: 'm' } },
      hausse: { bucket_script: { buckets_path: { d: 'dv', m: 'm' }, script: 'params.d >= 0 ? params.d : params.m' } }
    })
  },
  { id: 'pipeline_derivative_compte', dsl: perDay({ dv: { derivative: { buckets_path: '_count' } } }) },
  {
    id: 'pipeline_avec_tranches_vides',
    known: 'avec un pipeline, les tranches vides ne sont pas ajoutées : Elasticsearch les compte dans le calcul',
    dsl: {
      size: 0,
      query: { term: { service: 'Search' } },
      aggs: {
        d: {
          date_histogram: { field: TS, fixed_interval: '1h' },
          aggs: {
            s: { sum: { field: 'bytes' } },
            cs: { cumulative_sum: { buckets_path: 's' } },
            dv: { derivative: { buckets_path: 's' } }
          }
        }
      }
    }
  },
  {
    id: 'pipeline_max_bucket',
    dsl: {
      size: 0,
      aggs: {
        svc: { terms: { field: 'service' }, aggs: { s: { sum: { field: 'bytes' } } } },
        mx: { max_bucket: { buckets_path: 'svc>s' } }
      }
    }
  },
  {
    id: 'pipeline_bucket_selector',
    dsl: {
      size: 0,
      aggs: {
        h: {
          terms: { field: 'host', size: 20 },
          aggs: {
            lat: { avg: { field: 'latency_ms' } },
            garde: { bucket_selector: { buckets_path: { v: 'lat' }, script: 'params.v > 1500' } }
          }
        }
      }
    }
  },
  // Chemin filtre._count : le nombre de documents d’un sous-filtre (formules Lens, filter_ratio de TSVB)
  {
    id: 'pipeline_bucket_script_filtre_count',
    dsl: {
      size: 0,
      aggs: {
        svc: {
          terms: { field: 'service' },
          aggs: {
            err: { filter: { range: { status: { gte: 500 } } } },
            part: { bucket_script: { buckets_path: { e: 'err._count', t: '_count' }, script: 'params.e / params.t' } }
          }
        }
      }
    }
  },
  // Chemins vers une mesure ou un nombre de documents sous un filtre
  {
    id: 'pipeline_bucket_script_filtre_chemin',
    dsl: triService(
      { _key: 'asc' },
      {
        ...sousErreurs({ m: LATENCE }),
        part: {
          bucket_script: {
            buckets_path: { e: 'f>_count', l: 'f>m', t: '_count' },
            script: 'params.e * params.l / params.t'
          }
        }
      }
    )
  },
  {
    id: 'pipeline_bucket_selector_filtre_chemin',
    dsl: triService(
      { _key: 'asc' },
      {
        ...sousErreurs({ m: LATENCE }),
        garde: { bucket_selector: { buckets_path: { v: 'f>m' }, script: 'params.v > 1500' } }
      }
    )
  },
  {
    id: 'pipeline_bucket_sort_filtre_mesure',
    dsl: triService(
      { _key: 'asc' },
      { ...sousErreurs({ m: LATENCE }), top: { bucket_sort: { sort: [{ 'f>m': { order: 'desc' } }], size: 3 } } }
    )
  },
  {
    id: 'pipeline_bucket_sort_filtre_count',
    dsl: triService(
      { _key: 'asc' },
      { ...sousErreurs({ m: LATENCE }), top: { bucket_sort: { sort: [{ 'f>_count': { order: 'asc' } }], size: 3 } } }
    )
  },
  // bucket_sort lit NaN et les infinis d’un groupe vide comme des trous : le groupe est écarté (gap_policy skip) ; sum vaut 0
  {
    id: 'pipeline_bucket_sort_vide_min_desc',
    dsl: triService(
      { _key: 'asc' },
      { ...sansApi({ m: { min: { field: 'bytes' } } }), top: { bucket_sort: { sort: [{ 'f>m': { order: 'desc' } }] } } }
    )
  },
  {
    id: 'pipeline_bucket_sort_vide_avg_desc',
    dsl: triService(
      { _key: 'asc' },
      { ...sansApi({ m: LATENCE }), top: { bucket_sort: { sort: [{ 'f>m': { order: 'desc' } }] } } }
    )
  },
  {
    id: 'pipeline_bucket_sort_vide_sum_desc',
    dsl: triService(
      { _key: 'asc' },
      { ...sansApi({ m: { sum: { field: 'bytes' } } }), top: { bucket_sort: { sort: [{ 'f>m': { order: 'desc' } }] } } }
    )
  },
  {
    id: 'pipeline_derivative_filtre_chemin',
    dsl: perDay({ ...sousErreurs({ m: LATENCE }), dv: { derivative: { buckets_path: 'f>m' } } })
  },
  {
    id: 'pipeline_cumulative_sum_filtre_count',
    dsl: perDay({ ...sousErreurs({}), cs: { cumulative_sum: { buckets_path: 'f>_count' } } })
  },
  {
    id: 'pipeline_bucket_sort',
    dsl: {
      size: 0,
      aggs: {
        h: {
          terms: { field: 'host', size: 20 },
          aggs: {
            lat: { avg: { field: 'latency_ms' } },
            top: { bucket_sort: { sort: [{ lat: { order: 'desc' } }], size: 3 } }
          }
        }
      }
    }
  },

  /* ---------- Filtres ---------- */
  {
    id: 'filtre_bool_documents',
    dsl: {
      size: 20,
      sort: [{ [TS]: 'desc' }],
      query: { bool: { filter: [{ term: { level: 'ERROR' } }, { range: { status: { gte: 500 } } }] } }
    }
  },
  { id: 'filtre_wildcard', dsl: total({ wildcard: { host: 'web-*' } }) },
  // « * » seul sur tous les champs : tous les documents, y compris sans message (requête par défaut des panneaux Grafana)
  { id: 'filtre_query_string_etoile', dsl: total({ query_string: { query: '*', analyze_wildcard: true } }) },
  { id: 'filtre_prefix', dsl: total({ prefix: { host: 'web' } }) },
  { id: 'filtre_regexp', dsl: total({ regexp: { host: 'web-[1-3]' } }) },
  { id: 'filtre_term_insensible', dsl: total({ term: { service: { value: 'search', case_insensitive: true } } }) },
  // case_insensitive : Elasticsearch ne replie que les lettres ASCII. « ÉLAN-1 » ne trouve pas « élan-1 », « éLAN-1 » le trouve.
  { id: 'filtre_term_insensible_accent', dsl: total({ term: { host: { value: 'ÉLAN-1', case_insensitive: true } } }) },
  { id: 'filtre_term_insensible_ascii', dsl: total({ term: { host: { value: 'éLAN-1', case_insensitive: true } } }) },
  { id: 'filtre_prefixe_insensible_accent', dsl: total({ prefix: { host: { value: 'ÉL', case_insensitive: true } } }) },
  { id: 'filtre_prefixe_insensible_ascii', dsl: total({ prefix: { host: { value: 'éL', case_insensitive: true } } }) },
  { id: 'filtre_joker_insensible', dsl: total({ wildcard: { host: { value: 'WEB-?', case_insensitive: true } } }) },
  {
    id: 'filtre_joker_insensible_accent',
    dsl: total({ wildcard: { host: { value: 'ÉL*', case_insensitive: true } } })
  },
  {
    id: 'filtre_joker_insensible_ascii',
    dsl: total({ wildcard: { host: { value: 'éL?N*', case_insensitive: true } } })
  },
  // regexp : la casse des caractères cités un à un est repliée, y compris dans une classe, pas celle des intervalles
  { id: 'filtre_regexp_insensible', dsl: total({ regexp: { host: { value: 'WEB-[0-9]', case_insensitive: true } } }) },
  {
    id: 'filtre_regexp_insensible_groupe',
    dsl: total({ regexp: { host: { value: '(WEB|DB).[0-9a]+', case_insensitive: true } } })
  },
  {
    id: 'filtre_regexp_insensible_intervalle',
    dsl: total({ regexp: { host: { value: 'web-[A-Z]', case_insensitive: true } } })
  },
  {
    id: 'filtre_regexp_intervalle_sensible',
    dsl: total({ regexp: { host: { value: 'web-[a-z]', case_insensitive: true } } })
  },
  {
    id: 'filtre_regexp_insensible_negation',
    dsl: total({ regexp: { host: { value: 'web-[^a1-3]', case_insensitive: true } } })
  },
  {
    id: 'filtre_query_string',
    dsl: total({ query_string: { query: 'status:[500 TO 599] AND NOT service:api AND message:timeout' } })
  },
  // Requêtes qu’Elasticsearch refuse (HTTP 400) : la traduction doit les refuser ou les déclarer « à reprendre »
  { id: 'filtre_query_string_invalide', dsl: total({ query_string: { query: 'status:500) AND service:api' } }) },
  {
    id: 'filtre_query_string_operateur_double',
    dsl: total({ query_string: { query: 'status:500 OR OR status:404' } })
  },
  { id: 'filtre_query_string_guillemet', dsl: total({ query_string: { query: '"connection reset' } }) },
  { id: 'requete_size_invalide', dsl: { size: '10; DROP TABLE x' } },
  // Clause valide pour Elasticsearch mais hors de portée : la traduction doit s’arrêter, pas renvoyer un résultat faux
  {
    id: 'filtre_clause_non_traduite',
    unsupported: 'more_like_this',
    dsl: total({
      bool: {
        must_not: [{ more_like_this: { fields: ['message'], like: 'timeout', min_term_freq: 1, min_doc_freq: 1 } }]
      }
    })
  },
  {
    id: 'filtre_liste_terms',
    dsl: total({
      bool: {
        filter: [{ terms: { host: ['web-1', 'web-2', 'web-3', 'Web-A', 'élan-1', 'inconnu'] } }],
        must_not: [{ terms: { status: [404, 503] } }]
      }
    })
  },
  {
    id: 'filtre_liste_should',
    dsl: total({
      bool: {
        should: [
          { match_phrase: { host: 'web-1' } },
          { match_phrase: { host: 'web-2' } },
          { term: { host: 'db_01' } },
          { terms: { host: ['Web-A', 'web-6'] } }
        ],
        minimum_should_match: 1
      }
    })
  },
  // Listes : égalités réunies en un IN, puis liste nommée au-delà du seuil (ici 3 valeurs)
  {
    id: 'liste_or_query_string',
    dsl: total({ query_string: { query: 'host:web-1 OR host:web-2 OR status:500 OR host:db_01 OR status:503' } })
  },
  {
    id: 'liste_nommee_exclusion',
    config: { clickhouse: { lists: { threshold: 3 } } },
    dsl: total({
      bool: {
        filter: [{ terms: { status: [200, 201, 404, 500, 503] } }],
        must_not: [{ terms: { host: ['web-1', 'web-2', 'web-3', 'Web-A', 'élan-1', 'inconnu'] } }]
      }
    })
  },
  {
    id: 'liste_nommee_should',
    config: { clickhouse: { lists: { threshold: 3 } } },
    dsl: total({
      bool: {
        should: [
          { match_phrase: { host: 'web-1' } },
          { match_phrase: { host: 'web-2' } },
          { term: { host: 'db_01' } },
          { terms: { host: ['Web-A', 'web-6'] } }
        ],
        minimum_should_match: 1
      }
    })
  },
  {
    id: 'liste_nommee_champ_absent',
    config: { clickhouse: { lists: { threshold: 1 } } },
    dsl: total({ bool: { must_not: [{ terms: { env: ['staging', 'dev'] } }] } })
  },
  {
    id: 'liste_nommee_runtime',
    config: { clickhouse: { lists: { threshold: 2 } } },
    dsl: {
      size: 0,
      runtime_mappings: { hote: { type: 'keyword', script: "emit(doc['host'].value.toLowerCase())" } },
      query: { bool: { must_not: [{ terms: { hote: ['web-1', 'web-a', 'db_01', 'web-9'] } }] } },
      aggs: { svc: { terms: { field: 'service', size: 3 }, aggs: { h: { terms: { field: 'hote', size: 2 } } } } }
    }
  },
  {
    id: 'liste_nommee_renommee',
    config: { clickhouse: { lists: { threshold: 2, names: { '000000000000': 'jamais_utilise' } } } },
    dsl: total({ terms: { level: ['ERROR', 'WARN', 'DEBUG'] } })
  },
  {
    id: 'liste_motifs',
    dsl: total({
      bool: {
        should: [{ wildcard: { host: '*eb-1*' } }, { wildcard: { host: '*lan*' } }, { wildcard: { host: '*b_0*' } }],
        minimum_should_match: 1
      }
    })
  },
  {
    id: 'liste_motifs_insensible',
    dsl: total({
      bool: {
        should: [
          { wildcard: { host: { value: '*WEB-1*', case_insensitive: true } } },
          { wildcard: { host: { value: '*ÉLAN*', case_insensitive: true } } }
        ]
      }
    })
  },
  {
    id: 'filtre_should_minimum',
    dsl: total({
      bool: {
        should: [{ term: { env: 'prod' } }, { term: { level: 'ERROR' } }, { range: { latency_ms: { gte: 2000 } } }],
        minimum_should_match: 2
      }
    })
  },
  {
    id: 'filtre_should_negation',
    dsl: total({
      bool: {
        should: [{ bool: { must_not: [{ term: { env: 'prod' } }] } }, { term: { level: 'ERROR' } }],
        minimum_should_match: 1
      }
    })
  },
  { id: 'filtre_must_not_term', dsl: total({ bool: { must_not: [{ term: { env: 'staging' } }] } }) },
  { id: 'filtre_must_not_terms', dsl: total({ bool: { must_not: [{ terms: { user: ['alice', 'bob'] } }] } }) },
  {
    id: 'filtre_exists',
    known: { D: 'valeur par défaut : une chaîne vide réelle ne se distingue plus d’un champ absent' },
    dsl: total({ exists: { field: 'user' } })
  },
  { id: 'filtre_exists_tableau', dsl: total({ exists: { field: 'tags' } }) },
  { id: 'filtre_exists_env', dsl: total({ exists: { field: 'env' } }) },
  { id: 'filtre_must_not_exists', dsl: total({ bool: { must_not: [{ exists: { field: 'env' } }] } }) },
  {
    id: 'filtre_must_not_plusieurs',
    dsl: total({
      bool: {
        must_not: [{ term: { env: 'staging' } }, { term: { level: 'DEBUG' } }, { range: { status: { gte: 500 } } }]
      }
    })
  },
  {
    id: 'filtre_must_not_groupe',
    dsl: total({ bool: { must_not: [{ bool: { must: [{ term: { env: 'prod' } }, { term: { level: 'INFO' } }] } }] } })
  },
  { id: 'filtre_not_query_string', dsl: total({ query_string: { query: 'NOT env:prod AND level:ERROR' } }) },
  { id: 'filtre_must_not_prefix', dsl: total({ bool: { must_not: [{ prefix: { env: 'pr' } }] } }) },
  { id: 'multivalue_term', dsl: total({ term: { tags: 'a' } }) },
  { id: 'multivalue_terms_agg', dsl: { size: 0, aggs: { t: { terms: { field: 'tags' } } } } },
  { id: 'multivalue_terms', dsl: total({ terms: { tags: ['a', 'c'] } }) },
  { id: 'multivalue_must_not', dsl: total({ bool: { must_not: [{ term: { tags: 'a' } }] } }) },
  { id: 'multivalue_prefix', dsl: total({ prefix: { tags: 'b' } }) },
  {
    id: 'multivalue_mesures',
    dsl: { size: 0, aggs: { n: { value_count: { field: 'tags' } }, u: { cardinality: { field: 'tags' } } } }
  },
  { id: 'multivalue_terms_missing', dsl: { size: 0, aggs: { t: { terms: { field: 'tags', missing: 'aucun' } } } } },
  {
    id: 'multivalue_terms_imbrique',
    dsl: { size: 0, aggs: { t: { terms: { field: 'tags' }, aggs: { svc: { terms: { field: 'service', size: 2 } } } } } }
  },

  /* ---------- Dates ---------- */
  {
    id: 'date_plage_kibana',
    tz: PARIS,
    dsl: total({
      bool: {
        filter: [
          {
            range: {
              [TS]: {
                gte: '2026-03-09T00:00:00.000Z',
                lte: '2026-03-10T23:59:59.999Z',
                format: 'strict_date_optional_time'
              }
            }
          },
          { match_phrase: { service: 'api' } }
        ]
      }
    })
  },
  {
    id: 'date_arrondi_bornes',
    dsl: total({ range: { [TS]: { gt: '2026-03-09T10:00:00Z||/d', lte: '2026-03-10T10:00:00Z||/d' } } })
  },
  { id: 'date_epoch_millis', dsl: total({ range: { [TS]: { gte: T10, lt: T10 + DAY } } }) },
  {
    id: 'date_arrondi_fuseau',
    tz: PARIS,
    dsl: {
      size: 3,
      sort: [{ [TS]: 'asc' }],
      query: { range: { [TS]: { gte: '2026-03-10T12:00:00Z||/d', lt: '2026-03-10T12:00:00Z||+1d/d' } } }
    }
  },
  {
    id: 'date_sans_fuseau',
    tz: PARIS,
    dsl: { size: 3, sort: [{ [TS]: 'asc' }], query: { range: { [TS]: { gte: '2026-03-10', lt: '2026-03-11' } } } }
  },
  // Borne écrite sans heure : « lte » et « gt » vont jusqu’à la fin du jour
  { id: 'date_borne_jour', tz: PARIS, dsl: total({ range: { [TS]: { gte: '2026-03-09', lte: '2026-03-10' } } }) },
  {
    id: 'date_borne_jour_exclusive',
    tz: PARIS,
    dsl: total({ range: { [TS]: { gt: '2026-03-09', lt: '2026-03-11' } } })
  },
  { id: 'date_borne_mois', tz: PARIS, dsl: total({ range: { [TS]: { gte: '2026-03', lte: '2026-03' } } }) },
  { id: 'date_epoch_chaine', dsl: total({ range: { [TS]: { gte: String(T10), lt: String(T10 + DAY) } } }) },
  {
    id: 'date_arrondi_semaine',
    tz: PARIS,
    dsl: {
      size: 3,
      sort: [{ [TS]: 'asc' }],
      query: { range: { [TS]: { gte: '2026-03-10T12:00:00Z||/w', lt: '2026-03-10T12:00:00Z||/M+1M' } } }
    }
  },
  {
    id: 'date_fuseau_requete',
    tz: PARIS,
    dsl: {
      size: 3,
      sort: [{ [TS]: 'asc' }],
      query: { range: { [TS]: { gte: '2026-03-10||/d', lt: '2026-03-10||+1d/d', time_zone: 'Asia/Tokyo' } } }
    }
  },

  /* ---------- Recherche plein texte ---------- */
  { id: 'texte_multi_match', dsl: total({ multi_match: { query: 'timeout', fields: ['message', 'level'] } }) },
  { id: 'texte_match_et', dsl: total({ match: { message: { query: 'upstream timeout', operator: 'and' } } }) },
  { id: 'texte_match_casse', dsl: total({ match: { message: 'RESET' } }) },
  { id: 'texte_match_accent', dsl: total({ match: { message: 'RÉSEAU' } }) },
  { id: 'texte_match_apostrophe', dsl: total({ match: { message: "don't" } }) },
  { id: 'texte_match_ip', dsl: total({ match: { message: '10.0.0.1' } }) },
  {
    id: 'texte_match_mot_compose',
    known:
      'mode tokens : « user » trouve aussi « user_id », qu’Elasticsearch tient pour un seul mot (voir le cas _strict)',
    dsl: total({ match: { message: 'user' } })
  },
  { id: 'texte_match_identifiant', dsl: total({ match: { message: 'user_id' } }) },
  { id: 'texte_match_decimal', dsl: total({ match: { message: '3.14' } }) },
  { id: 'texte_match_phrase', dsl: total({ match_phrase: { message: 'connection reset' } }) },
  { id: 'texte_phrase_prefixe', dsl: total({ match_phrase_prefix: { message: 'connection res' } }) },
  { id: 'texte_match_fichier', dsl: total({ match: { message: 'index.html' } }) },
  {
    id: 'texte_match_fragment',
    known:
      'mode tokens : « html » est trouvé dans « index.html », qu’Elasticsearch tient pour un seul mot (voir le cas _strict)',
    dsl: total({ match: { message: 'html' } })
  },
  { id: 'texte_match_trait_union', dsl: total({ match: { message: 'payment-service' } }) },
  { id: 'texte_match_apostrophe_seule', dsl: total({ match: { message: "can't" } }) },
  {
    id: 'texte_match_minimum',
    dsl: total({ match: { message: { query: 'connection reset peer upstream', minimum_should_match: 3 } } })
  },
  { id: 'texte_phrase_trait_union', dsl: total({ match_phrase: { message: 'payment service' } }) },
  { id: 'texte_phrase_trois_mots', dsl: total({ match_phrase: { message: 'reset by peer' } }) },
  { id: 'texte_phrase_prefixe_long', dsl: total({ match_phrase_prefix: { message: 'upstream timeout aft' } }) },
  { id: 'texte_bool_prefixe', dsl: total({ match_bool_prefix: { message: 'peer upstr' } }) },
  {
    id: 'texte_joker_query_string',
    dsl: total({ query_string: { query: 'message:conn* AND NOT message:"by peer"' } })
  },
  { id: 'texte_joker_interne', dsl: total({ wildcard: { message: 't?meo*' } }) },
  {
    id: 'texte_multi_match_et',
    dsl: total({ multi_match: { query: 'connection upstream', fields: ['message'], operator: 'and' } })
  },
  // Mode strict : chaque mot est vérifié par une expression régulière qui suit le découpage d’Elasticsearch
  { id: 'texte_match_mot_compose_strict', config: STRICT, dsl: total({ match: { message: 'user' } }) },
  { id: 'texte_match_decimal_strict', config: STRICT, dsl: total({ match: { message: '3.14' } }) },
  { id: 'texte_match_fragment_strict', config: STRICT, dsl: total({ match: { message: 'html' } }) },
  { id: 'texte_match_ip_strict', config: STRICT, dsl: total({ match: { message: '10.0.0.1' } }) },
  { id: 'texte_match_identifiant_strict', config: STRICT, dsl: total({ match: { message: 'user_id' } }) },
  { id: 'texte_match_fichier_strict', config: STRICT, dsl: total({ match: { message: 'index.html' } }) },
  { id: 'texte_match_apostrophe_strict', config: STRICT, dsl: total({ match: { message: "don't" } }) },
  { id: 'texte_match_accent_strict', config: STRICT, dsl: total({ match: { message: 'RÉSEAU délai' } }) },
  { id: 'texte_match_nombre_strict', config: STRICT, dsl: total({ match: { message: '3' } }) },
  { id: 'texte_phrase_strict', config: STRICT, dsl: total({ match_phrase: { message: 'connection reset' } }) },
  {
    id: 'texte_phrase_prefixe_strict',
    config: STRICT,
    dsl: total({ match_phrase_prefix: { message: 'connection res' } })
  },
  {
    id: 'texte_phrase_ponctuation_strict',
    config: STRICT,
    dsl: total({ match_phrase: { message: "payload don't retry" } })
  },
  {
    id: 'texte_query_string_strict',
    config: STRICT,
    dsl: total({ query_string: { query: 'message:(user OR id) AND NOT message:html' } })
  },
  // simple_query_string : opérateurs appliqués de gauche à droite, négation combinée par l’opérateur par défaut, rien n’est refusé
  {
    id: 'texte_sqs_negation',
    dsl: total({ simple_query_string: { query: 'timeout -upstream', fields: ['message'] } })
  },
  { id: 'texte_sqs_ou', dsl: total({ simple_query_string: { query: 'timeout | reset', fields: ['message'] } }) },
  { id: 'texte_sqs_et', dsl: total({ simple_query_string: { query: 'timeout +upstream', fields: ['message'] } }) },
  {
    id: 'texte_sqs_groupe',
    dsl: total({ simple_query_string: { query: '(timeout | reset) +upstream', fields: ['message'] } })
  },
  {
    id: 'texte_sqs_parenthese_en_trop',
    dsl: total({ simple_query_string: { query: 'timeout) reset', fields: ['message'] } })
  },
  {
    id: 'texte_sqs_operateur_et',
    dsl: total({
      simple_query_string: { query: 'upstream timeout -reset', fields: ['message'], default_operator: 'and' }
    })
  },
  { id: 'texte_sqs_flou', dsl: total({ simple_query_string: { query: 'conection~1', fields: ['message'] } }) },
  // Casse des lettres accentuées : les documents contiennent « Échec », la requête le cherche en minuscules
  { id: 'texte_majuscule_accentuee', dsl: total({ match: { message: 'échec' } }) },
  { id: 'texte_majuscule_accentuee_strict', config: STRICT, dsl: total({ match: { message: 'échec' } }) },
  { id: 'texte_majuscule_accentuee_phrase', dsl: total({ match_phrase: { message: 'échec réseau' } }) },
  { id: 'texte_majuscule_accentuee_prefixe', dsl: total({ match_phrase_prefix: { message: 'échec rés' } }) },
  { id: 'texte_majuscule_accentuee_joker', dsl: total({ wildcard: { message: 'éch*' } }) },
  { id: 'texte_majuscule_accentuee_flou', dsl: total({ fuzzy: { message: { value: 'échc', fuzziness: 1 } } }) },
  {
    id: 'texte_majuscule_accentuee_query_string',
    dsl: total({ query_string: { query: 'message:(échec AND NOT timeout)' } })
  },

  /* ---------- Tri et pagination des documents ---------- */
  { id: 'tri_search_after', dsl: { size: 10, sort: [{ [TS]: 'desc' }], search_after: [T10] } },
  { id: 'tri_collapse', dsl: { size: 5, sort: [{ [TS]: 'desc' }], collapse: { field: 'host' } } },
  {
    id: 'tri_champ_absent_asc',
    known: { D: 'valeur par défaut : la chaîne vide trie en premier, Elasticsearch place les absents en dernier' },
    dsl: { size: 30, sort: [{ user: 'asc' }, { [TS]: 'asc' }] }
  },
  { id: 'tri_champ_absent_desc', dsl: { size: 30, sort: [{ user: 'desc' }, { [TS]: 'asc' }] } },

  /* ---------- Champs runtime ---------- */
  {
    id: 'runtime_classe',
    dsl: {
      size: 0,
      runtime_mappings: { classe: { type: 'keyword', script: CLASSE } },
      query: { term: { classe: 'lent' } },
      aggs: { svc: { terms: { field: 'service' } }, c: { terms: { field: 'classe' } } }
    }
  },
  {
    id: 'runtime_liste_noire',
    dsl: {
      size: 0,
      runtime_mappings: {
        classe: { type: 'keyword', script: CLASSE },
        hote: { type: 'keyword', script: "emit(doc['host'].value.toLowerCase())" }
      },
      query: {
        bool: {
          filter: [{ terms: { classe: ['normal', 'lent'] } }],
          must_not: [{ terms: { hote: ['web-1', 'web-a', 'db_01'] } }]
        }
      },
      aggs: { h: { terms: { field: 'hote', size: 20 } } }
    }
  },
  // Filtre sur un champ runtime de classification : remonté aux colonnes sources
  {
    id: 'runtime_filtre_plusieurs_classes',
    dsl: {
      size: 0,
      runtime_mappings: { classe: { type: 'keyword', script: CLASSE } },
      query: { terms: { classe: ['normal', 'lent'] } },
      aggs: { svc: { terms: { field: 'service' } } }
    }
  },
  {
    id: 'runtime_filtre_exclusion',
    dsl: {
      size: 0,
      runtime_mappings: { classe: { type: 'keyword', script: CLASSE } },
      query: { bool: { must_not: [{ term: { classe: 'normal' } }] } },
      aggs: { c: { terms: { field: 'classe' } } }
    }
  },
  {
    id: 'runtime_filtre_toutes_classes',
    dsl: {
      size: 0,
      runtime_mappings: { classe: { type: 'keyword', script: CLASSE } },
      query: { terms: { classe: ['rapide', 'normal', 'lent'] } },
      aggs: { c: { terms: { field: 'classe' } } }
    }
  },
  {
    id: 'runtime_filtre_classe_inconnue',
    dsl: {
      size: 0,
      track_total_hits: true,
      runtime_mappings: { classe: { type: 'keyword', script: CLASSE } },
      query: { term: { classe: 'inconnu' } }
    }
  },
  {
    id: 'runtime_filtre_deux_colonnes',
    dsl: {
      size: 0,
      runtime_mappings: {
        gravite: {
          type: 'keyword',
          script:
            "if (doc['status'].value >= 500 && doc['level'].value == 'ERROR') { emit('critique'); } else if (doc['status'].value >= 400) { emit('erreur'); } else { emit('ok'); }"
        }
      },
      query: { terms: { gravite: ['critique', 'erreur'] } },
      aggs: { g: { terms: { field: 'gravite' } } }
    }
  },
  {
    id: 'runtime_filtre_numerique',
    dsl: {
      size: 0,
      runtime_mappings: {
        palier: {
          type: 'long',
          script:
            "if (doc['bytes'].value < 1000) { emit(1); } else if (doc['bytes'].value < 50000) { emit(2); } else { emit(3); }"
        }
      },
      query: { term: { palier: 2 } },
      aggs: { p: { terms: { field: 'palier' } } }
    }
  },
  {
    id: 'runtime_filtre_champ_absent',
    dsl: {
      size: 0,
      runtime_mappings: {
        zone: {
          type: 'keyword',
          script:
            "if (doc['env'].size() == 0) { emit('inconnu'); } else if (doc['env'].value == 'prod') { emit('prod'); } else { emit('hors prod'); }"
        }
      },
      query: { bool: { must_not: [{ term: { zone: 'prod' } }] } },
      aggs: { z: { terms: { field: 'zone' } } }
    }
  },
  {
    id: 'runtime_filtre_sans_emission',
    dsl: {
      size: 0,
      runtime_mappings: {
        lent: {
          type: 'keyword',
          script:
            "if (doc['latency_ms'].value >= 2000) { emit('tres lent'); } else if (doc['latency_ms'].value >= 1000) { emit('lent'); }"
        }
      },
      query: { bool: { must_not: [{ term: { lent: 'lent' } }] } },
      aggs: { l: { terms: { field: 'lent' } } }
    }
  },
  {
    id: 'runtime_division_entiere',
    dsl: {
      size: 0,
      runtime_mappings: { tranche: { type: 'long', script: "emit(doc['latency_ms'].value / 100)" } },
      aggs: { b: { terms: { field: 'tranche', size: 40, order: { _key: 'asc' } } } }
    }
  },
  {
    id: 'runtime_division_decimale',
    dsl: {
      size: 0,
      runtime_mappings: { moitie: { type: 'double', script: "emit(doc['latency_ms'].value / 2.0)" } },
      aggs: { m: { max: { field: 'moitie' } }, s: { sum: { field: 'moitie' } } }
    }
  },
  {
    id: 'runtime_division_accesseur',
    tz: PARIS,
    dsl: {
      size: 0,
      runtime_mappings: { quart: { type: 'long', script: "emit(doc['@timestamp'].value.getHour() / 6)" } },
      aggs: { q: { terms: { field: 'quart', order: { _key: 'asc' } } } }
    }
  },
  {
    id: 'runtime_champ_absent',
    dsl: {
      size: 0,
      runtime_mappings: {
        milieu: { type: 'keyword', script: "if (doc['env'].size() != 0) { emit(doc['env'].value.toUpperCase()) }" }
      },
      query: { bool: { must_not: [{ term: { milieu: 'PROD' } }] } },
      aggs: { m: { terms: { field: 'milieu' } } }
    }
  },
  // Java replie la casse de toutes les lettres, accentuées comprises : « Échec » devient « échec », « élan-1 » devient « ÉLAN-1 »
  {
    id: 'runtime_minuscules_accent',
    dsl: {
      size: 0,
      track_total_hits: true,
      runtime_mappings: { m: { type: 'keyword', script: "emit(doc['message.keyword'].value.toLowerCase())" } },
      query: { term: { m: 'échec réseau: délai dépassé' } }
    }
  },
  {
    id: 'runtime_majuscules_accent',
    dsl: {
      size: 0,
      runtime_mappings: { hote: { type: 'keyword', script: "emit(doc['host'].value.toUpperCase())" } },
      aggs: { h: { terms: { field: 'hote', size: 20, order: { _key: 'asc' } } } }
    }
  },
  {
    id: 'runtime_egalite_insensible',
    dsl: {
      size: 0,
      runtime_mappings: {
        elan: {
          type: 'keyword',
          script: "if (doc['host'].value.equalsIgnoreCase('ÉLAN-1')) { emit('oui'); } else { emit('non'); }"
        }
      },
      aggs: { e: { terms: { field: 'elan' } } }
    }
  },
  {
    id: 'runtime_alias_agregation',
    dsl: {
      size: 0,
      runtime_mappings: { b: { type: 'long', script: "emit(doc['status'].value)" } },
      aggs: { b: { terms: { field: 'b', size: 40, order: { _key: 'asc' } } } }
    }
  },
  {
    id: 'runtime_heure_fuseau',
    tz: PARIS,
    dsl: {
      size: 0,
      runtime_mappings: { heure: { type: 'long', script: "emit(doc['@timestamp'].value.getHour())" } },
      query: { range: { [TS]: { lt: '2026-03-08T03:00:00Z' } } },
      aggs: { h: { terms: { field: 'heure', size: 24, order: { _key: 'asc' } } } }
    }
  },
  {
    id: 'runtime_jour_semaine',
    tz: PARIS,
    dsl: {
      size: 0,
      runtime_mappings: {
        jour: { type: 'long', script: "emit(doc['@timestamp'].value.getDayOfWeekEnum().getValue())" }
      },
      aggs: { j: { terms: { field: 'jour', size: 7, order: { _key: 'asc' } } } }
    }
  },
  {
    id: 'runtime_heure_locale',
    tz: PARIS,
    dsl: {
      size: 0,
      runtime_mappings: {
        heure: {
          type: 'long',
          script: "emit(doc['@timestamp'].value.withZoneSameInstant(ZoneId.of('Asia/Tokyo')).getHour())"
        }
      },
      query: { range: { [TS]: { lt: '2026-03-08T03:00:00Z' } } },
      aggs: { h: { terms: { field: 'heure', size: 24, order: { _key: 'asc' } } } }
    }
  },
  // ChronoUnit.between compte les jours entiers écoulés, pas les changements de date
  {
    id: 'runtime_jours_ecoules',
    tz: PARIS,
    dsl: {
      size: 0,
      runtime_mappings: {
        reste: {
          type: 'long',
          script:
            "emit(ChronoUnit.DAYS.between(doc['@timestamp'].value.toInstant(), Instant.ofEpochMilli(1773273600000L)))"
        }
      },
      aggs: { r: { terms: { field: 'reste', size: 10, order: { _key: 'asc' } } } }
    }
  },

  /* ---------- Agrégation composite, paginée jusqu’au bout ---------- */
  {
    id: 'composite_2_sources',
    composite: 'c',
    dsl: {
      size: 0,
      aggs: {
        c: {
          composite: {
            size: 7,
            sources: [{ svc: { terms: { field: 'service' } } }, { lvl: { terms: { field: 'level' } } }]
          },
          aggs: { lat: { avg: { field: 'latency_ms' } } }
        }
      }
    }
  },
  {
    id: 'composite_5_sources',
    composite: 'c',
    dsl: {
      size: 0,
      aggs: {
        c: {
          composite: {
            size: 400,
            sources: [
              { svc: { terms: { field: 'service' } } },
              { h: { terms: { field: 'host' } } },
              { lvl: { terms: { field: 'level' } } },
              { st: { terms: { field: 'status' } } },
              { m: { terms: { field: 'http.method' } } }
            ]
          }
        }
      }
    }
  },
  {
    id: 'composite_cle_date',
    composite: 'c',
    dsl: {
      size: 0,
      aggs: {
        c: {
          composite: {
            size: 6,
            sources: [
              { h: { terms: { field: 'host' } } },
              { d: { date_histogram: { field: TS, calendar_interval: 'day' } } }
            ]
          }
        }
      }
    }
  },
  {
    id: 'composite_cle_semaine',
    composite: 'c',
    tz: PARIS,
    dsl: {
      size: 0,
      aggs: {
        c: {
          composite: {
            size: 4,
            sources: [
              { w: { date_histogram: { field: TS, calendar_interval: 'week' } } },
              { svc: { terms: { field: 'service' } } }
            ]
          }
        }
      }
    }
  },
  {
    id: 'composite_ordre_desc',
    composite: 'c',
    dsl: {
      size: 0,
      aggs: {
        c: {
          composite: {
            size: 25,
            sources: [
              { svc: { terms: { field: 'service' } } },
              { env: { terms: { field: 'env' } } },
              { lvl: { terms: { field: 'level', order: 'desc' } } },
              { st: { terms: { field: 'status' } } }
            ]
          }
        }
      }
    }
  },
  {
    id: 'composite_missing_bucket',
    composite: 'c',
    dsl: {
      size: 0,
      aggs: {
        c: {
          composite: {
            size: 10,
            sources: [
              { env: { terms: { field: 'env', missing_bucket: true } } },
              { svc: { terms: { field: 'service' } } }
            ]
          }
        }
      }
    }
  },
  {
    id: 'composite_missing_desc',
    composite: 'c',
    dsl: {
      size: 0,
      aggs: {
        c: {
          composite: {
            size: 4,
            sources: [
              { env: { terms: { field: 'env', missing_bucket: true, order: 'desc' } } },
              { svc: { terms: { field: 'service' } } }
            ]
          }
        }
      }
    }
  },
  {
    id: 'composite_missing_order',
    composite: 'c',
    dsl: {
      size: 0,
      aggs: {
        c: {
          composite: {
            size: 4,
            sources: [
              { svc: { terms: { field: 'service' } } },
              { env: { terms: { field: 'env', missing_bucket: true, missing_order: 'last' } } },
              { lvl: { terms: { field: 'level', order: 'desc' } } }
            ]
          }
        }
      }
    }
  },
  // Six sources, sens mélangés, clé null, clé date et mesure : le cas d’usage type d’un export paginé
  {
    id: 'composite_6_sources',
    composite: 'c',
    tz: PARIS,
    dsl: {
      size: 0,
      query: { range: { [TS]: { gte: '2026-03-08T12:00:00Z' } } },
      aggs: {
        c: {
          composite: {
            size: 150,
            sources: [
              { svc: { terms: { field: 'service' } } },
              { env: { terms: { field: 'env', missing_bucket: true, order: 'desc' } } },
              { lvl: { terms: { field: 'level', order: 'desc' } } },
              { st: { terms: { field: 'status' } } },
              { d: { date_histogram: { field: TS, calendar_interval: 'day' } } },
              { m: { terms: { field: 'http.method' } } }
            ]
          },
          aggs: { lat: { avg: { field: 'latency_ms' } }, octets: { sum: { field: 'bytes' } } }
        }
      }
    }
  },
  // Une page prise au milieu : le curseur « after » tel que le client le renvoie, avec une clé null et une clé date
  {
    id: 'composite_page_suivante',
    tz: PARIS,
    dsl: {
      size: 0,
      aggs: {
        c: {
          composite: {
            size: 20,
            after: { svc: 'cart', env: null, lvl: 'INFO', st: 404, d: 1773014400000, m: 'POST' },
            sources: [
              { svc: { terms: { field: 'service' } } },
              { env: { terms: { field: 'env', missing_bucket: true, order: 'desc' } } },
              { lvl: { terms: { field: 'level', order: 'desc' } } },
              { st: { terms: { field: 'status' } } },
              { d: { date_histogram: { field: TS, calendar_interval: 'day' } } },
              { m: { terms: { field: 'http.method' } } }
            ]
          },
          aggs: { lat: { avg: { field: 'latency_ms' } } }
        }
      }
    }
  },
  {
    id: 'composite_page_simple',
    dsl: {
      size: 0,
      aggs: {
        c: {
          composite: {
            size: 10,
            after: { svc: 'cart', h: 'web-3' },
            sources: [{ svc: { terms: { field: 'service' } } }, { h: { terms: { field: 'host' } } }]
          }
        }
      }
    }
  },
  {
    id: 'composite_histogramme',
    composite: 'c',
    dsl: {
      size: 0,
      aggs: {
        c: {
          composite: {
            size: 9,
            sources: [
              { tranche: { histogram: { field: 'latency_ms', interval: 500 } } },
              { svc: { terms: { field: 'service', order: 'desc' } } }
            ]
          }
        }
      }
    }
  },
  {
    id: 'composite_export_complet',
    composite: 'c',
    config: { clickhouse: { composite_mode: 'stream' } },
    dsl: {
      size: 0,
      aggs: {
        c: {
          composite: {
            size: 400,
            sources: [
              { svc: { terms: { field: 'service' } } },
              { h: { terms: { field: 'host' } } },
              { lvl: { terms: { field: 'level' } } },
              { st: { terms: { field: 'status' } } },
              { m: { terms: { field: 'http.method' } } }
            ]
          },
          aggs: { lat: { avg: { field: 'latency_ms' } } }
        }
      }
    }
  },
  {
    id: 'composite_multivalue',
    composite: 'c',
    dsl: {
      size: 0,
      aggs: {
        c: {
          composite: {
            size: 10,
            sources: [{ t: { terms: { field: 'tags' } } }, { svc: { terms: { field: 'service' } } }]
          }
        }
      }
    }
  },

  /* ---------- Écarts relevés par l’audit du 2026-10-21 : filtres et texte ---------- */
  // term, prefix et regexp sur un champ texte portent sur les mots analysés, pas sur la valeur entière
  { id: 'audit_term_champ_texte', dsl: total({ term: { message: 'timeout' } }) },
  { id: 'audit_prefix_champ_texte', dsl: total({ prefix: { message: 'time' } }) },
  // Valeur non analysée : les mots du champ sont en minuscules, une majuscule ne trouve rien
  { id: 'audit_term_champ_texte_majuscule', dsl: total({ term: { message: 'Timeout' } }) },
  { id: 'audit_prefix_champ_texte_majuscule', dsl: total({ prefix: { message: 'Time' } }) },
  { id: 'audit_regexp_champ_texte', dsl: total({ regexp: { message: 'time.*' } }) },
  // best_fields (défaut) avec operator and : tous les mots dans un même champ
  {
    id: 'audit_multi_match_et_deux_champs',
    dsl: total({ multi_match: { query: 'timeout payment', fields: ['message', 'title'], operator: 'and' } })
  },
  // bool_prefix : le dernier mot est un préfixe, « upstr » doit trouver « upstream » dans title
  {
    id: 'audit_multi_match_bool_prefix',
    dsl: total({ multi_match: { query: 'connection upstr', type: 'bool_prefix', fields: ['message', 'title'] } })
  },
  // « Connection reset by peer » : peer est à deux positions de l’endroit attendu
  { id: 'audit_phrase_slop', dsl: total({ match_phrase: { message: { query: 'connection peer', slop: 2 } } }) },
  { id: 'audit_phrase_slop_un', dsl: total({ match_phrase: { message: { query: 'reset peer', slop: 1 } } }) },
  {
    id: 'audit_phrase_slop_inversion',
    known: 'proximité : les mots inversés ne sont pas trouvés (signalé « à vérifier »)',
    dsl: total({ match_phrase: { message: { query: 'peer connection', slop: 6 } } })
  },
  { id: 'audit_query_string_proximite', dsl: total({ query_string: { query: 'message:"connection peer"~2' } }) },
  // Aucun mot après analyse : zero_terms_query vaut none par défaut, aucun document
  { id: 'audit_match_sans_mot', dsl: total({ match: { message: '!!!' } }) },
  // Deux lettres inversées comptent pour une seule modification (transpositions: true par défaut)
  { id: 'audit_flou_transposition', dsl: total({ fuzzy: { message: { value: 'tiemout', fuzziness: 1 } } }) },
  // prefix_length : les premiers caractères doivent être identiques (« ti » oui, « tie » non pour timeout)
  {
    id: 'audit_flou_prefixe',
    dsl: total({ fuzzy: { message: { value: 'tiemout', fuzziness: 1, prefix_length: 2 } } })
  },
  {
    id: 'audit_flou_prefixe_exclu',
    dsl: total({ fuzzy: { message: { value: 'tiemout', fuzziness: 1, prefix_length: 3 } } })
  },
  {
    id: 'audit_flou_prefixe_mot_cle',
    dsl: total({
      bool: {
        should: [
          { fuzzy: { service: { value: 'cxrt', fuzziness: 1, prefix_length: 1 } } },
          { fuzzy: { service: { value: 'xpi', fuzziness: 1, prefix_length: 1 } } }
        ]
      }
    })
  },
  {
    id: 'audit_flou_prefixe_entier',
    dsl: total({ fuzzy: { service: { value: 'apu', fuzziness: 1, prefix_length: 3 } } })
  },
  // AUTO:7,10 : un mot de six lettres doit être exact
  { id: 'audit_flou_auto_bornes', dsl: total({ fuzzy: { message: { value: 'timout', fuzziness: 'AUTO:7,10' } } }) },
  // « mot~1 » de query_string : la distance écrite compte (AUTO en donnerait 2 pour neuf lettres)
  { id: 'audit_qs_flou_distance', dsl: total({ query_string: { query: 'conectoin~1', default_field: 'message' } }) },
  {
    id: 'audit_qs_flou_option',
    dsl: total({ query_string: { query: 'conectoin~', default_field: 'message', fuzziness: 1 } })
  },
  {
    id: 'audit_qs_flou_prefixe',
    dsl: total({ query_string: { query: 'message:tiemout~1 OR message:conection~1', fuzzy_prefix_length: 3 } })
  },
  {
    id: 'audit_sqs_flou_prefixe',
    dsl: total({
      simple_query_string: { query: 'tiemout~1 | conection~1', fields: ['message'], fuzzy_prefix_length: 3 }
    })
  },
  {
    id: 'audit_qs_flou_sans_transposition',
    dsl: total({ query_string: { query: 'tiemout~1', default_field: 'message', fuzzy_transpositions: false } })
  },
  { id: 'audit_term_epoch', dsl: total({ term: { [TS]: EPOCH(5) } }) },
  { id: 'audit_terms_epoch', dsl: total({ terms: { [TS]: [EPOCH(5), EPOCH(6)] } }) },
  {
    id: 'audit_plage_format',
    dsl: total({ range: { [TS]: { gte: '09/03/2026', lt: '10/03/2026', format: 'dd/MM/yyyy' } } })
  },
  // Sans heure dans le motif, lte va jusqu’à la fin du jour
  {
    id: 'audit_plage_format_borne_incluse',
    tz: PARIS,
    dsl: total({ range: { [TS]: { gt: '08/03/2026', lte: '09/03/2026', format: 'dd/MM/yyyy' } } })
  },
  {
    id: 'audit_plage_format_heure',
    dsl: total({ range: { [TS]: { gte: '09/03/2026 06:30', lt: '09/03/2026 18:00', format: 'dd/MM/yyyy HH:mm' } } })
  },
  {
    id: 'audit_ids',
    dsl: { size: 5, sort: [{ [TS]: 'asc' }], query: { ids: { values: ['3', '10', '2999', 'abc'] } } }
  },
  { id: 'audit_ids_vide', dsl: total({ ids: { values: [] } }) },

  /* ---------- geo_distance : unités, formes du point, formule ---------- */
  { id: 'geo_rayon_km', dsl: total({ geo_distance: { distance: '3km', location: { lat: 48.8566, lon: 2.3522 } } }) },
  { id: 'geo_rayon_miles_tableau', dsl: total({ geo_distance: { distance: '1.2mi', location: [2.3522, 48.8566] } }) },
  {
    id: 'geo_rayon_milles_marins_chaine',
    dsl: total({ geo_distance: { distance: '1.5nmi', location: '48.8566,2.3522' } })
  },
  { id: 'geo_rayon_NM', dsl: total({ geo_distance: { distance: '1.4NM', location: { lat: 48.86, lon: 2.35 } } }) },
  { id: 'geo_rayon_nombre', dsl: total({ geo_distance: { distance: 2500, location: { lat: 48.8566, lon: 2.3522 } } }) },
  {
    id: 'geo_rayon_pieds',
    dsl: total({ geo_distance: { distance: '6000ft', location: { lat: 48.8566, lon: 2.3522 } } })
  },
  {
    id: 'geo_rayon_yards',
    dsl: total({ geo_distance: { distance: '2000yd', location: { lat: 48.8566, lon: 2.3522 } } })
  },
  {
    id: 'geo_rayon_centimetres',
    dsl: total({ geo_distance: { distance: '250000cm', location: { lat: 48.8566, lon: 2.3522 } } })
  },
  {
    id: 'geo_rayon_pouces',
    dsl: total({ geo_distance: { distance: '120000in', location: { lat: 48.8566, lon: 2.3522 } } })
  },
  {
    id: 'geo_rayon_mots',
    dsl: total({ geo_distance: { distance: '2.5kilometers', location: { lat: 48.8566, lon: 2.3522 } } })
  },
  {
    id: 'geo_rayon_exposant',
    dsl: total({ geo_distance: { distance: '2.5e3m', location: { lat: 48.8566, lon: 2.3522 } } })
  },
  {
    id: 'geo_rayon_decimal',
    dsl: total({ geo_distance: { distance: '1800.5m', location: { lat: 48.8566, lon: 2.3522 } } })
  },
  // Londres est à 343 556 m du centre par la formule d’Elasticsearch, à 343 604 m par greatCircleDistance et à 343 974 m par geoDistance
  {
    id: 'geo_londres_formule',
    dsl: total({ geo_distance: { distance: '343.58km', location: { lat: 48.8566, lon: 2.3522 } } })
  },
  {
    id: 'geo_londres_plane',
    dsl: total({
      geo_distance: { distance: '343.58km', distance_type: 'plane', location: { lat: 48.8566, lon: 2.3522 } }
    })
  },
  {
    id: 'geo_unite_inconnue',
    dsl: total({ geo_distance: { distance: '3furlongs', location: { lat: 48.8566, lon: 2.3522 } } })
  },

  /* ---------- Écarts relevés par l’audit du 2026-10-21 : agrégations ---------- */
  // Les cinq valeurs de retries ont exactement 450 documents : Elasticsearch départage par clé croissante
  {
    id: 'audit_terms_ordre_explicite_egalites',
    known: { D: 'valeur par défaut : 0 compte aussi les documents sans retries' },
    dsl: { size: 0, aggs: { r: { terms: { field: 'retries', size: 2, order: { _count: 'desc' } } } } }
  },
  {
    id: 'audit_terms_imbrique_egalites',
    known: { D: 'valeur par défaut : 0 compte aussi les documents sans retries' },
    dsl: {
      size: 0,
      aggs: {
        r: {
          terms: { field: 'retries', size: 2, order: { _count: 'desc' } },
          aggs: { lvl: { terms: { field: 'level', size: 2 } } }
        }
      }
    }
  },
  // 5 h ne divise pas 24 : Elasticsearch aligne les tranches sur l’epoch, pas sur minuit
  { id: 'audit_date_5h', dsl: { size: 0, aggs: { d: { date_histogram: { field: TS, fixed_interval: '5h' } } } } },
  {
    id: 'audit_date_offset',
    dsl: { size: 0, aggs: { d: { date_histogram: { field: TS, calendar_interval: 'day', offset: '+6h' } } } }
  },
  {
    id: 'audit_date_fuseau_decalage',
    dsl: { size: 0, aggs: { d: { date_histogram: { field: TS, calendar_interval: 'day', time_zone: '+01:00' } } } }
  },
  {
    id: 'audit_plage_fuseau_decalage',
    tz: PARIS,
    dsl: {
      size: 3,
      sort: [{ [TS]: 'asc' }],
      query: { range: { [TS]: { gte: '2026-03-10||/d', lt: '2026-03-10||+1d/d', time_zone: '+09:00' } } }
    }
  },
  // Elasticsearch refuse un intervalle calendaire multiple : la traduction doit le refuser aussi
  {
    id: 'audit_date_intervalle_invalide',
    dsl: { size: 0, aggs: { d: { date_histogram: { field: TS, calendar_interval: '2d' } } } }
  },
  { id: 'audit_mesures_tableau', dsl: { size: 0, aggs: { s: { stats: { field: 'nums' } } } } },
  {
    id: 'audit_extended_stats_tableau',
    dsl: { size: 0, query: { range: { status: { gte: 500 } } }, aggs: { s: { extended_stats: { field: 'nums' } } } }
  },
  {
    id: 'audit_mesures_tableau_par_groupe',
    dsl: {
      size: 0,
      aggs: {
        svc: {
          terms: { field: 'service' },
          aggs: { s: { stats: { field: 'nums' } }, p: { percentiles: { field: 'nums', percents: [50] } } }
        }
      }
    },
    tol: 0.05
  },
  {
    id: 'audit_percentiles_tableau',
    tol: 0.05,
    dsl: { size: 0, aggs: { p: { percentiles: { field: 'nums', percents: [50, 90] } } } }
  },
  { id: 'audit_histogramme_tableau', dsl: { size: 0, aggs: { h: { histogram: { field: 'nums', interval: 5 } } } } },
  {
    id: 'audit_percentiles_sans_document',
    dsl: {
      size: 0,
      query: { term: { service: 'inconnu' } },
      aggs: { p: { percentiles: { field: 'latency_ms', percents: [50] } } }
    }
  },
  {
    id: 'audit_multi_terms_absent',
    dsl: { size: 0, aggs: { m: { multi_terms: { terms: [{ field: 'service' }, { field: 'env' }], size: 30 } } } }
  },
  /* ---------- Écarts relevés par l’audit du 2026-10-21 : tri et pagination ---------- */
  {
    id: 'audit_search_after_deux_cles',
    dsl: { size: 10, sort: [{ status: 'asc' }, { [TS]: 'asc' }], search_after: [404, T10] }
  },
  {
    id: 'audit_search_after_sens_mixtes',
    dsl: { size: 10, sort: [{ [TS]: 'desc' }, { host: 'asc' }], search_after: [T10, 'web-3'] }
  },
  // Forme recommandée par Elasticsearch : point-in-time et départage par _shard_doc
  {
    id: 'audit_search_after_shard_doc',
    pit: true,
    dsl: { size: 10, sort: [{ [TS]: 'desc' }, { _shard_doc: 'asc' }], search_after: [T10, 100] }
  },
  // Tri sur un champ multivalué : Elasticsearch prend le minimum en croissant ; un document sans valeur va à la fin
  {
    id: 'audit_tri_tableau',
    sansSchema: 'nums est un tableau hors convention ECS : rien ne le laisse deviner',
    dsl: { size: 10, sort: [{ nums: 'asc' }, { [TS]: 'asc' }] }
  },
  {
    id: 'audit_tri_tableau_desc',
    sansSchema: 'nums est un tableau hors convention ECS : rien ne le laisse deviner',
    dsl: { size: 10, sort: [{ nums: 'desc' }, { [TS]: 'asc' }] }
  },
  // Tri sur l’horodatage, unique dans le jeu de données : sur latency_ms, deux documents de payment sont ex æquo
  // (10 ms) ; Elasticsearch ne définit pas leur ordre (il dépend des segments), le cas échouait au hasard
  {
    id: 'audit_top_metrics_size_croissant',
    dsl: {
      size: 0,
      aggs: {
        svc: {
          terms: { field: 'service' },
          aggs: { t: { top_metrics: { metrics: { field: 'bytes' }, sort: { [TS]: 'asc' }, size: 2 } } }
        }
      }
    }
  },
  // Tri en liste d’un seul élément, comme l’envoie Grafana : même sens que l’objet
  {
    id: 'audit_top_metrics_tri_liste',
    dsl: {
      size: 0,
      aggs: {
        svc: {
          terms: { field: 'service' },
          aggs: { t: { top_metrics: { metrics: [{ field: 'status' }], sort: [{ [TS]: 'desc' }], size: '1' } } }
        }
      }
    }
  },
  // Script de valeur : _value est la valeur du champ (scripts en ligne de Grafana et de Kibana)
  {
    id: 'agg_avg_script_valeur',
    dsl: {
      size: 0,
      aggs: {
        svc: {
          terms: { field: 'service' },
          aggs: { a: { avg: { field: 'latency_ms', script: { source: '_value * 0.1' } } } }
        }
      }
    }
  },
  // Elasticsearch refuse un tri de top_metrics sur un champ keyword : la traduction aussi
  {
    id: 'audit_top_metrics_size_chaine',
    sansSchema: 'Elasticsearch refuse de trier sur une chaîne : sans schéma, rien ne dit que host en est une',
    dsl: {
      size: 0,
      query: { term: { service: 'Search' } },
      aggs: { t: { top_metrics: { metrics: { field: 'latency_ms' }, sort: { host: 'desc' }, size: 3 } } }
    }
  },
  {
    id: 'audit_top_metrics_size',
    dsl: {
      size: 0,
      query: { term: { service: 'Search' } },
      aggs: { t: { top_metrics: { metrics: { field: 'latency_ms' }, sort: { [TS]: 'desc' }, size: 3 } } }
    }
  },

  /*
   * Formes que rien ne comparait à Elasticsearch jusqu’à la 1.11.2, alors que Passerelle les disait « prêtes ».
   * scripts/test.mjs refuse désormais une telle forme sans cas ici, ou sans raison écrite (NON_COMPARES).
   */
  {
    id: 'q_constant_score',
    dsl: { size: 0, query: { constant_score: { filter: { term: { env: 'prod' } }, boost: 2 } } }
  },
  {
    id: 'q_dis_max',
    dsl: {
      size: 0,
      query: { dis_max: { queries: [{ match: { title: 'payment' } }, { term: { status: 503 } }], tie_breaker: 0.3 } }
    }
  },
  {
    id: 'q_boosting',
    dsl: {
      size: 0,
      query: {
        boosting: { positive: { term: { env: 'prod' } }, negative: { term: { level: 'DEBUG' } }, negative_boost: 0.2 }
      }
    }
  },
  {
    id: 'q_function_score',
    dsl: {
      size: 0,
      query: {
        function_score: {
          query: { term: { level: 'ERROR' } },
          functions: [{ filter: { term: { service: 'api' } }, weight: 3 }],
          boost_mode: 'multiply'
        }
      }
    }
  },
  {
    id: 'q_script_score',
    dsl: {
      size: 0,
      query: { script_score: { query: { term: { user: 'alice' } }, script: { source: "doc['bytes'].value" } } }
    }
  },
  {
    id: 'q_combined_fields_et',
    dsl: {
      size: 0,
      query: { combined_fields: { query: 'timeout payment', fields: ['message', 'title'], operator: 'and' } }
    }
  },
  {
    id: 'q_combined_fields_ou',
    dsl: { size: 0, query: { combined_fields: { query: 'reset disk', fields: ['message', 'title'] } } }
  },
  {
    id: 'q_combined_fields_minimum',
    dsl: {
      size: 0,
      query: {
        combined_fields: {
          query: 'timeout payment upstream',
          fields: ['message', 'title'],
          minimum_should_match: 2
        }
      }
    }
  },
  {
    id: 'q_combined_fields_sans_mot',
    dsl: { size: 0, query: { combined_fields: { query: '--', fields: ['message', 'title'] } } }
  },
  {
    id: 'q_match_none',
    dsl: { size: 0, query: { bool: { should: [{ match_none: {} }, { term: { service: 'cart' } }] } } }
  },
  { id: 'q_match_all', dsl: { size: 0, query: { match_all: {} } } },
  { id: 'q_ip_cidr', dsl: { size: 0, query: { term: { client_ip: '10.0.0.0/28' } } } },
  { id: 'q_ip_exclue', dsl: { size: 0, query: { bool: { must_not: { term: { client_ip: '10.0.0.0/28' } } } } } },
  { id: 'q_ip_liste', dsl: { size: 0, query: { terms: { client_ip: ['10.0.1.17', '10.0.0.0/30', '10.0.1.32/29'] } } } },
  { id: 'q_ip_match', dsl: { size: 0, query: { match_phrase: { client_ip: '10.0.1.0/24' } } } },
  {
    id: 'q_ip_query_string',
    dsl: {
      size: 0,
      query: { query_string: { query: 'client_ip:"10.0.0.0/28" OR client_ip:[10.0.1.30 TO 10.0.1.33]' } }
    }
  },
  { id: 'q_ip_plage', dsl: { size: 0, query: { range: { client_ip: { gte: '10.0.0.9', lt: '10.0.1.3' } } } } },
  {
    id: 'agg_ip_range',
    dsl: {
      size: 0,
      aggs: {
        r: {
          ip_range: {
            field: 'client_ip',
            ranges: [{ to: '10.0.0.9' }, { from: '10.0.0.9', to: '10.0.1.0' }, { from: '10.0.1.0' }]
          },
          aggs: { b: { sum: { field: 'bytes' } } }
        }
      }
    }
  },
  {
    id: 'agg_ip_range_masque',
    dsl: {
      size: 0,
      aggs: { r: { ip_range: { field: 'client_ip', ranges: [{ mask: '10.0.0.0/28' }, { mask: '10.0.1.16/28' }] } } }
    }
  },
  {
    id: 'agg_rare_terms',
    dsl: {
      size: 0,
      query: { range: { latency_ms: { lt: 60 } } },
      aggs: { r: { rare_terms: { field: 'host', max_doc_count: 6 } } }
    }
  },
  { id: 'agg_boxplot', tol: 0.02, dsl: { size: 0, aggs: { b: { boxplot: { field: 'latency_ms' } } } } },
  ...['avg', 'sum', 'min', 'max', 'stats', 'extended_stats', 'percentiles'].map(t => ({
    id: `pipeline_${t}_bucket_moyenne`,
    dsl: {
      size: 0,
      aggs: {
        h: { terms: { field: 'host', size: 20 }, aggs: { lat: { avg: { field: 'latency_ms' } } } },
        z: { [`${t}_bucket`]: { buckets_path: 'h>lat' } }
      }
    }
  })),
  // Tranches sans document : Elasticsearch les saute, même pour une somme, ou les compte pour 0 avec insert_zeros
  ...['skip', 'insert_zeros'].map(gap => ({
    id: `pipeline_stats_bucket_tranches_vides_${gap}`,
    dsl: {
      size: 0,
      query: { term: { service: 'Search' } },
      aggs: {
        h: {
          date_histogram: { field: TS, fixed_interval: '1h', min_doc_count: 0 },
          aggs: { s: { sum: { field: 'bytes' } } }
        },
        z: { stats_bucket: { buckets_path: 'h>s', gap_policy: gap } },
        n: { stats_bucket: { buckets_path: 'h>_count' } }
      }
    }
  })),
  // Chemin vers une valeur d’une mesure à plusieurs valeurs
  {
    id: 'pipeline_max_bucket_stats_avg',
    dsl: {
      size: 0,
      aggs: {
        h: { terms: { field: 'host', size: 20 }, aggs: { st: { stats: { field: 'latency_ms' } } } },
        z: { max_bucket: { buckets_path: 'h>st.avg' } }
      }
    }
  },
  {
    id: 'pipeline_max_bucket_centile',
    tol: 0.05,
    dsl: {
      size: 0,
      aggs: {
        h: {
          terms: { field: 'service', size: 20 },
          aggs: { p: { percentiles: { field: 'latency_ms', percents: [50, 95] } } }
        },
        z: { stats_bucket: { buckets_path: 'h>p[95.0]' } }
      }
    }
  },
  {
    id: 'pipeline_sum_bucket_filtre',
    dsl: {
      size: 0,
      aggs: {
        h: {
          terms: { field: 'host', size: 20 },
          aggs: { f: { filter: { term: { level: 'ERROR' } }, aggs: { b: { sum: { field: 'bytes' } } } } }
        },
        z: { sum_bucket: { buckets_path: 'h>f>b' } },
        n: { sum_bucket: { buckets_path: 'h>f>_count' } }
      }
    }
  },
  {
    id: 'q_script_filtre',
    dsl: {
      size: 0,
      query: {
        bool: { filter: { script: { script: { source: "doc['bytes'].value > 50000 && doc['status'].value >= 400" } } } }
      }
    }
  },

  /* ---------- Données sales : échappement et valeurs négatives ---------- */
  { id: 'sale_terms', dsl: { size: 0, aggs: { v: { terms: { field: 'sale', size: 20 } } } } },
  ...SALES.map((v, i) => ({ id: `sale_term_${i}`, dsl: { size: 0, query: { term: { sale: v } } } })),
  { id: 'sale_exclue', dsl: { size: 0, query: { bool: { must_not: { terms: { sale: SALES.slice(0, 5) } } } } } },
  { id: 'sale_prefix_antislash', dsl: { size: 0, query: { prefix: { sale: 'C:\\te' } } } },
  { id: 'sale_prefix_pourcent', dsl: { size: 0, query: { prefix: { sale: '100%_' } } } },
  { id: 'sale_wildcard_joker', dsl: { size: 0, query: { wildcard: { sale: '*%_s*' } } } },
  { id: 'sale_wildcard_echappe', dsl: { size: 0, query: { wildcard: { sale: 'a\\*b\\?c' } } } },
  { id: 'sale_wildcard_saut_de_ligne', dsl: { size: 0, query: { wildcard: { sale: 'deux*lignes' } } } },
  { id: 'sale_wildcard_emoji', dsl: { size: 0, query: { wildcard: { sale: '? ok' } } } },
  { id: 'sale_regexp', dsl: { size: 0, query: { regexp: { sale: '\\{x:[0-9]\\} 5 \\$' } } } },
  { id: 'sale_regexp_emoji', dsl: { size: 0, query: { regexp: { sale: '. ok' } } } },
  {
    id: 'sale_query_string',
    dsl: { size: 0, query: { query_string: { query: 'sale:"C:\\\\temp\\\\log" OR sale:"l\'été"' } } }
  },
  {
    id: 'negatif_histogram',
    dsl: {
      size: 0,
      aggs: { h: { histogram: { field: 'delta', interval: 150 }, aggs: { s: { stats: { field: 'delta' } } } } }
    }
  },
  {
    id: 'negatif_histogram_offset',
    dsl: { size: 0, aggs: { h: { histogram: { field: 'delta', interval: 100, offset: 30 } } } }
  },
  {
    id: 'negatif_range',
    dsl: { size: 0, query: { range: { delta: { gt: -120, lte: -7 } } }, aggs: { s: { sum: { field: 'delta' } } } }
  },
  {
    id: 'negatif_range_agg',
    dsl: {
      size: 0,
      aggs: { r: { range: { field: 'delta', ranges: [{ to: -100 }, { from: -100, to: 0 }, { from: 0 }] } } }
    }
  },
  {
    id: 'negatif_tri',
    dsl: { size: 5, query: { term: { service: 'cart' } }, sort: [{ delta: 'asc' }, { [TS]: 'asc' }] }
  },
  {
    id: 'negatif_script',
    dsl: { size: 0, aggs: { m: { max: { field: 'delta', script: { source: 'Math.abs(_value)' } } } } }
  },

  /* ---------- Changement d’heure : à New York, le 8 mars 2026 n’a que 23 heures (2 h devient 3 h, à 7 h UTC) ---------- */
  ...['day', 'hour', 'week', 'month'].map(unit => ({
    id: `heure_ete_calendar_${unit}`,
    dsl: {
      size: 0,
      aggs: {
        d: {
          date_histogram: { field: TS, calendar_interval: unit, time_zone: 'America/New_York' },
          aggs: { b: { sum: { field: 'bytes' } } }
        }
      }
    }
  })),
  {
    id: 'heure_ete_fixed_1h',
    dsl: {
      size: 0,
      aggs: { d: { date_histogram: { field: TS, fixed_interval: '1h', time_zone: 'America/New_York' } } }
    }
  },
  {
    id: 'heure_ete_jour_entier',
    dsl: {
      size: 0,
      query: { range: { [TS]: { gte: '2026-03-08||/d', lt: '2026-03-08||+1d/d', time_zone: 'America/New_York' } } }
    }
  },
  {
    id: 'heure_ete_bornes_de_part_et_d_autre',
    dsl: {
      size: 0,
      query: {
        range: { [TS]: { gte: '2026-03-08T01:30:00', lt: '2026-03-08T03:30:00', time_zone: 'America/New_York' } }
      }
    }
  },
  {
    id: 'heure_ete_plages',
    dsl: {
      size: 0,
      aggs: {
        r: {
          date_range: {
            field: TS,
            time_zone: 'America/New_York',
            ranges: [
              { key: 'avant', to: '2026-03-08||/d' },
              { key: 'jour', from: '2026-03-08||/d', to: '2026-03-09||/d' },
              { key: 'apres', from: '2026-03-09||/d' }
            ]
          }
        }
      }
    }
  },

  /*
   * Une requête enfant ne porte que les groupes que son parent garde, dans l’ordre du parent. Chaque tri est choisi pour ne
   * pas coïncider avec l’ordre des clés : c’est ce qui cachait le défaut (issue 28).
   */
  ...[
    ['mesure_asc', { terms: { field: 'service', size: 3, order: { lat: 'asc' } } }],
    ['mesure_desc', { terms: { field: 'service', size: 4, order: { lat: 'desc' } } }],
    ['deux_criteres', { terms: { field: 'service', size: 5, order: [{ lat: 'desc' }, { _key: 'asc' }] } }],
    ['valeur_absente', { terms: { field: 'env', missing: 'aucun', size: 5, order: { lat: 'desc' } } }],
    [
      'multi_terms',
      { multi_terms: { terms: [{ field: 'service' }, { field: 'level' }], size: 5, order: { lat: 'desc' } } }
    ],
    ['jour_par_mesure', { date_histogram: { field: TS, calendar_interval: 'day', order: { lat: 'desc' } } }],
    ['jour_par_nombre', { date_histogram: { field: TS, calendar_interval: 'day', order: { _count: 'desc' } } }]
  ].map(([id, parent]) => ({
    id: `parent_ordre_${id}`,
    dsl: { size: 0, aggs: { p: { ...parent, aggs: { lat: LATENCE, h: { terms: { field: 'host', size: 2 } } } } } }
  })),
  // Par nombre de documents, l’ordre par défaut : les lignes que l’enfant écarte ou répète ne comptent pas
  ...[
    ['champ_absent', { u: { terms: { field: 'user', size: 2 } } }],
    ['multivalue', { t: { terms: { field: 'tags', size: 2 } } }],
    [
      'sous_filtre',
      { f: { filter: { range: { status: { gte: 500 } } }, aggs: { s: { terms: { field: 'service' } } } } }
    ],
    [
      'trois_niveaux',
      { s: { terms: { field: 'service', size: 1 }, aggs: { c: { terms: { field: 'status', size: 2 } } } } }
    ],
    ['filtres', { f: { filters: { filters: { bon: { term: { status: 200 } }, erreur: { term: { status: 500 } } } } } }],
    ['jours', { j: { date_histogram: { field: TS, calendar_interval: 'day' } } }]
  ].map(([id, aggs]) => ({
    id: `parent_nombre_${id}`,
    dsl: { size: 0, aggs: { p: { terms: { field: 'host', size: 10 }, aggs } } }
  })),
  {
    id: 'parent_ordre_trois_niveaux',
    dsl: {
      size: 0,
      aggs: {
        p: {
          terms: { field: 'host', size: 10, order: { lat: 'desc' } },
          aggs: {
            lat: LATENCE,
            s: {
              terms: { field: 'service', size: 2, order: { lat: 'asc' } },
              aggs: { lat: LATENCE, c: { terms: { field: 'status', size: 2 } } }
            }
          }
        }
      }
    }
  },
  // Groupes que le parent écarte : leurs sous-groupes n’existent pas non plus
  ...[
    ['rare_terms', { rare_terms: { field: 'service', max_doc_count: 100 } }],
    ['min_doc_count', { terms: { field: 'host', size: 20, min_doc_count: 300 } }],
    ['histogramme_min_doc_count', { date_histogram: { field: TS, fixed_interval: '7h', min_doc_count: 215 } }],
    ['composite', { composite: { size: 3, sources: [{ h: { terms: { field: 'host' } } }] } }],
    [
      'composite_cle_nulle',
      { composite: { size: 3, sources: [{ e: { terms: { field: 'env', missing_bucket: true } } }] } }
    ],
    ['selector', { terms: { field: 'host', size: 4 } }, { g: { bucket_selector: PLUS_LENT } }],
    ['sort', { terms: { field: 'host', size: 4 } }, { g: { bucket_sort: { sort: [{ lat: 'desc' }], size: 2 } } }],
    ['sort_seul', { terms: { field: 'host', size: 6 } }, { g: { bucket_sort: { from: 1, size: 3 } } }]
  ].map(([id, parent, pipe]) => ({
    id: `parent_retenu_${id}`,
    dsl: {
      size: 0,
      aggs: {
        p: { ...parent, aggs: { ...(pipe && { lat: LATENCE, ...pipe }), s: { terms: { field: 'service', size: 2 } } } }
      }
    }
  })),
  /*
   * bucket_selector et bucket_sort passent après le top N du regroupement : ils choisissent parmi les groupes retenus,
   * pas parmi tous. Les cas d’avant demandaient plus de groupes qu’il n’en existe.
   */
  ...[
    ['selector', { g: { bucket_selector: PLUS_LENT } }],
    ['sort', { g: { bucket_sort: { sort: [{ lat: { order: 'desc' } }] } } }],
    ['sort_taille', { g: { bucket_sort: { sort: [{ lat: { order: 'desc' } }], size: 2 } } }],
    ['sort_depart', { g: { bucket_sort: { sort: [{ lat: { order: 'asc' } }], from: 1, size: 5 } } }],
    ['taille_seule', { g: { bucket_sort: { from: 2, size: 5 } } }],
    [
      'selector_puis_sort',
      { a: { bucket_selector: PLUS_LENT }, b: { bucket_sort: { sort: [{ lat: 'asc' }], size: 1 } } }
    ],
    [
      'sort_script',
      {
        d: { bucket_script: { buckets_path: { l: 'lat', n: '_count' }, script: 'params.l * params.n' } },
        g: { bucket_sort: { sort: [{ d: { order: 'desc' } }], size: 2 } }
      }
    ]
  ].map(([id, pipes]) => ({
    id: `top_puis_${id}`,
    dsl: { size: 0, aggs: { h: { terms: { field: 'host', size: 4 }, aggs: { lat: LATENCE, ...pipes } } } }
  })),
  {
    id: 'top_puis_sort_sous_un_parent',
    dsl: {
      size: 0,
      aggs: {
        svc: {
          terms: { field: 'service', size: 3, order: { lat: 'desc' } },
          aggs: {
            lat: LATENCE,
            h: {
              terms: { field: 'host', size: 3 },
              aggs: { lat: LATENCE, g: { bucket_sort: { sort: [{ lat: { order: 'desc' } }], size: 2 } } }
            }
          }
        }
      }
    }
  },

  /*
   * Cartes et termes significatifs, que les tableaux publics d’Elastic demandent : grille de tuiles et centre de chaque
   * zone, tracé d’une entité, score JLH. L’ordre des zones à égalité ne porte pas de sens.
   */
  {
    id: 'agg_geotile_centre',
    dsl: {
      size: 0,
      aggs: {
        z: {
          geotile_grid: { field: 'location', precision: 12 },
          aggs: { c: { geo_centroid: { field: 'location' } }, lat: LATENCE }
        }
      }
    }
  },
  {
    id: 'agg_geotile_large',
    dsl: { size: 0, aggs: { z: { geotile_grid: { field: 'location', precision: 3, size: 100 } } } }
  },
  {
    id: 'agg_geo_line',
    dsl: {
      size: 0,
      query: { term: { level: 'ERROR' } },
      aggs: {
        h: {
          terms: { field: 'host', size: 5 },
          aggs: { l: { geo_line: { point: { field: 'location' }, sort: { field: '@timestamp' } } } }
        }
      }
    }
  },
  // Boucles Painless : liste, table, compteur, sortie anticipée, empreinte Java, motif et ses groupes
  ...[
    [
      'boucle_mot_long',
      `String mieux = '';
      for (String mot : doc['message.keyword'].value.splitOnToken(' ')) {
        if (mot.length() < 3) { continue; }
        if (mot.startsWith('user')) { break; }
        if (mot.length() > mieux.length()) { mieux = mot; }
      }
      emit(mieux);`
    ],
    [
      'boucle_table',
      `Map vus = new HashMap();
      String[] mots = doc['message.keyword'].value.toLowerCase().splitOnToken(' ');
      int n = 0;
      for (String mot : mots) {
        if (mot.isEmpty()) continue;
        if (!vus.containsKey(mot)) { vus.put(mot, mot.contains('e')); n++; }
      }
      int avec = 0;
      for (int i = 0; i < mots.length; i++) {
        if (vus.containsKey(mots[i]) && vus.get(mots[i])) { avec += 1; }
      }
      emit(n + '/' + avec);`
    ],
    [
      'boucle_retour',
      `if (doc['message.keyword'].size() == 0) { return; }
      String m = doc['message.keyword'].value;
      for (String mot : m.splitOnToken(' ')) {
        int chiffres = 0;
        while (chiffres < mot.length() && Character.isDigit(mot.charAt(chiffres))) { chiffres++; }
        if (chiffres > 1) { emit('nombre ' + mot.substring(0, chiffres)); return; }
      }
      emit('aucun');`
    ],
    [
      'empreinte_java',
      `String m = doc['message.keyword'].value;
      emit(String.valueOf(m.hashCode()).encodeBase64() + ' ' + m.substring(m.lastIndexOf(' ') + 1));`
    ],
    [
      'motif_java',
      `def motif = /^(\\S+) .*?(\\d+)(ms|s|%)?.*/;
      def lu = motif.matcher(doc['message.keyword'].value.replaceAll(/\\d/, (c) -> '7'));
      if (lu.matches()) { emit(lu.group(1) + ' ' + lu.group(2)); } else { emit('rien'); }`
    ]
  ].map(([id, script]) => ({
    id: `runtime_${id}`,
    dsl: {
      size: 0,
      runtime_mappings: { calcul: { type: 'keyword', script } },
      aggs: { v: { terms: { field: 'calcul', size: 40, order: { _key: 'asc' } } } }
    }
  })),
  {
    id: 'agg_significant_terms',
    dsl: {
      size: 0,
      query: { term: { level: 'ERROR' } },
      aggs: { s: { significant_terms: { field: 'service', size: 10 } } }
    }
  },
  {
    id: 'agg_significant_terms_sous_groupe',
    dsl: {
      size: 0,
      aggs: { e: { terms: { field: 'env' }, aggs: { s: { significant_terms: { field: 'service', size: 3 } } } } }
    }
  },

  /*
   * Requêtes mal formées : Elasticsearch les refuse. La traduction les ignorait, et rendait un SQL sans filtre, annoncé
   * « prêt ». Trouvé par tests/fuzz.
   */
  { id: 'mal_forme_query_texte', dsl: { size: 0, query: '*' } },
  { id: 'mal_forme_query_liste', dsl: { size: 0, query: [] } },
  { id: 'mal_forme_query_vide', dsl: { size: 0, query: {} } },
  { id: 'mal_forme_bool_texte', dsl: { size: 0, query: { bool: 'x' } } },
  { id: 'mal_forme_must_texte', dsl: { size: 0, query: { bool: { must: 'x' } } } },
  { id: 'mal_forme_filter_null', dsl: { size: 0, query: { bool: { filter: [null] } } } },
  { id: 'mal_forme_clause_vide', dsl: { size: 0, query: { bool: { filter: [{}] } } } },
  { id: 'mal_forme_term_texte', dsl: { size: 0, query: { term: 'x' } } },
  { id: 'mal_forme_aggs_texte', dsl: { size: 0, aggs: 'xxx' } },
  { id: 'mal_forme_sort_nombre', dsl: { size: 5, sort: 5 } },

  /* ---------- 1.16.1 : fiabilité ---------- */
  // query_string n’a pas de priorité entre AND et OR : un terme obligatoire rend les autres facultatifs
  { id: 'qs_ou_et', dsl: total({ query_string: { query: 'level:ERROR OR service:api AND env:prod' } }) },
  { id: 'qs_et_ou', dsl: total({ query_string: { query: 'service:api AND env:prod OR level:ERROR' } }) },
  { id: 'qs_non_ou', dsl: total({ query_string: { query: 'NOT env:prod OR level:ERROR' } }) },
  { id: 'qs_plus', dsl: total({ query_string: { query: 'reset +upstream', default_field: 'message' } }) },
  { id: 'qs_moins', dsl: total({ query_string: { query: 'reset timeout -upstream', default_field: 'message' } }) },
  {
    id: 'qs_ou_defaut_et',
    dsl: total({
      query_string: { query: 'service:api OR level:ERROR env:prod', default_operator: 'AND' }
    })
  },
  { id: 'qs_groupe_nie', dsl: total({ query_string: { query: 'service:api AND NOT (level:ERROR env:prod)' } }) },
  // Des mots qui se suivent forment un seul texte : d’un bloc sur un mot-clé, mot à mot sur un texte
  { id: 'qs_mots_cle', dsl: total({ query_string: { query: 'poste:(Support Engineer)' } }) },
  { id: 'qs_mots_cle_et', dsl: total({ query_string: { query: 'poste:(Support Engineer) AND service:api' } }) },
  { id: 'qs_mots_cle_ou', dsl: total({ query_string: { query: 'poste:(Tech Lead OR Support)' } }) },
  { id: 'qs_mots_cle_joker', dsl: total({ query_string: { query: 'poste:(Support Eng*)' } }) },
  { id: 'qs_mots_texte', dsl: total({ query_string: { query: 'title:(payment timeout)' } }) },
  {
    id: 'qs_mots_deux_champs_et',
    dsl: total({ query_string: { query: 'payment timeout', fields: ['message', 'title'], default_operator: 'AND' } })
  },
  {
    id: 'qs_mots_deux_champs_sans',
    dsl: total({ query_string: { query: 'payment timeout -failed', fields: ['message', 'title'] } })
  },
  { id: 'qs_joker_echappe', dsl: total({ query_string: { query: 'sale:a\\*b\\?c' } }) },
  { id: 'qs_joker_reel', dsl: total({ query_string: { query: 'sale:a*b?c' } }) },
  // Tolérance aux fautes de frappe d’un match, mot par mot
  { id: 'match_flou', dsl: total({ match: { message: { query: 'conection tiemout', fuzziness: 'AUTO' } } }) },
  {
    id: 'match_flou_et',
    dsl: total({ match: { message: { query: 'conection rest', fuzziness: 'AUTO', operator: 'and' } } })
  },
  { id: 'match_flou_un', dsl: total({ match: { title: { query: 'paymant', fuzziness: 1, prefix_length: 2 } } }) },
  {
    id: 'multi_match_flou',
    dsl: total({ multi_match: { query: 'paymnt', fields: ['message', 'title'], fuzziness: 'AUTO' } })
  },
  // Texte à plusieurs valeurs : une colonne Array
  {
    id: 'notes_match',
    sansSchema: 'notes est un tableau hors convention ECS : rien ne le laisse deviner',
    dsl: total({ match: { notes: 'payment' } })
  },
  {
    id: 'notes_match_et',
    sansSchema: 'notes est un tableau hors convention ECS : rien ne le laisse deviner',
    dsl: total({ match: { notes: { query: 'payment card', operator: 'and' } } })
  },
  {
    id: 'notes_phrase',
    sansSchema: 'notes est un tableau hors convention ECS : rien ne le laisse deviner',
    dsl: total({ match_phrase: { notes: 'payment retried' } })
  },
  {
    id: 'notes_qs',
    sansSchema: 'notes est un tableau hors convention ECS : rien ne le laisse deviner',
    dsl: total({ query_string: { query: 'notes:(payment AND NOT card)' } })
  },
  { id: 'notes_absentes', dsl: total({ bool: { must_not: { exists: { field: 'notes' } } } }) },
  // Valeurs typées dans une colonne Array
  {
    id: 'nums_texte',
    sansSchema: 'nums est un tableau hors convention ECS : rien ne le laisse deviner',
    dsl: total({ term: { nums: '3' } })
  },
  {
    id: 'nums_liste_texte',
    sansSchema: 'nums est un tableau hors convention ECS : rien ne le laisse deviner',
    dsl: total({ terms: { nums: ['3', '5.0'] } })
  },
  {
    id: 'statut_decimal',
    sansSchema: 'rien ne dit que status est un entier : ClickHouse refuse « 200.0 »',
    dsl: total({ term: { status: '200.0' } })
  },
  // Une date incomplète désigne toute la durée qu’elle couvre
  { id: 'date_jour', tz: PARIS, dsl: total({ term: { [TS]: '2026-03-10' } }) },
  { id: 'date_heure', dsl: total({ term: { [TS]: '2026-03-10T10' } }) },
  { id: 'date_minute', dsl: total({ match: { [TS]: '2026-03-10T10:02' } }) },
  { id: 'date_liste', dsl: total({ terms: { [TS]: ['2026-03-09', '2026-03-11'] } }) },
  { id: 'date_qs', dsl: total({ query_string: { query: `\\@timestamp:"2026-03-10"` } }) },
  { id: 'date_borne_minute', dsl: total({ range: { [TS]: { gte: '2026-03-10', lte: '2026-03-10T10:00' } } }) },
  {
    id: 'date_borne_seconde',
    dsl: total({ range: { [TS]: { gt: '2026-03-10T09:58:00', lte: '2026-03-10T10:02:30' } } })
  },
  // Adresses rangées en texte : triées comme des adresses, y compris pour départager les égalités
  { id: 'ip_texte_terms', dsl: { size: 0, aggs: { ip: { terms: { field: 'pair_ip', size: 12 } } } } },
  {
    id: 'ip_texte_cle',
    dsl: { size: 0, aggs: { ip: { terms: { field: 'pair_ip', size: 15, order: { _key: 'desc' } } } } }
  },
  {
    id: 'ip_texte_imbrique',
    dsl: {
      size: 0,
      aggs: {
        s: { terms: { field: 'service', size: 3 }, aggs: { ip: { terms: { field: 'pair_ip', size: 4 } } } }
      }
    }
  },
  {
    id: 'ip_texte_composite',
    composite: 'c',
    dsl: { size: 0, aggs: { c: { composite: { size: 17, sources: [{ ip: { terms: { field: 'pair_ip' } } }] } } } }
  },
  { id: 'ip_texte_tri', dsl: { size: 10, sort: [{ pair_ip: 'desc' }, { [TS]: 'asc' }] } },
  {
    id: 'ip_texte_suite',
    dsl: { size: 10, sort: [{ pair_ip: 'asc' }, { [TS]: 'asc' }], search_after: ['192.168.0.9', T10] }
  },
  // Versions
  { id: 'version_plage', dsl: total({ range: { release: { gte: '1.10.0', lt: '10' } } }) },
  { id: 'version_preversion', dsl: total({ range: { release: { gt: '1.9.0', lt: '1.10.0' } } }) },
  { id: 'version_cle', dsl: { size: 0, aggs: { v: { terms: { field: 'release', order: { _key: 'asc' } } } } } },
  { id: 'version_tri', dsl: { size: 10, sort: [{ release: 'desc' }, { [TS]: 'asc' }] } },
  // Pagination : les documents sans la valeur de tri viennent après tous les autres
  {
    id: 'suite_valeur_absente',
    known: { D: 'sans Nullable, une valeur absente vaut 0' },
    dsl: { size: 20, sort: [{ retries: 'desc' }, { [TS]: 'asc' }], search_after: [0, EPOCH(2990)] }
  },
  {
    id: 'suite_apres_absente',
    dsl: { size: 10, sort: [{ poste: 'asc' }, { [TS]: 'asc' }], search_after: [null, T10] }
  },
  { id: 'tri_texte_absent', dsl: { size: 10, sort: [{ poste: 'asc' }, { [TS]: 'desc' }], from: 2566 } },
  // Dates d’avant 1970
  {
    id: 'date_ancienne_annee',
    dsl: { size: 0, aggs: { a: { date_histogram: { field: 'embauche', calendar_interval: 'year' } } } }
  },
  {
    id: 'date_ancienne_mois',
    dsl: {
      size: 0,
      aggs: { a: { date_histogram: { field: 'embauche', calendar_interval: 'month', min_doc_count: 1 } } }
    }
  },
  {
    id: 'date_ancienne_fixe',
    sansSchema: 'rien ne dit que embauche est une DateTime64 : la tranche s’arrête alors à 1970',
    dsl: { size: 0, aggs: { a: { date_histogram: { field: 'embauche', fixed_interval: '30d', min_doc_count: 1 } } } }
  },
  {
    id: 'date_ancienne_groupe',
    dsl: {
      size: 0,
      aggs: {
        s: {
          terms: { field: 'service', size: 2 },
          aggs: { a: { date_histogram: { field: 'embauche', calendar_interval: 'year', min_doc_count: 1 } } }
        }
      }
    }
  },
  {
    id: 'date_annee',
    sansSchema: 'rien ne dit que embauche est une date, ni que 1955 est une année',
    dsl: total({ range: { embauche: { gte: '1955', lte: '1960' } } })
  },
  {
    id: 'date_annee_seule',
    sansSchema: 'rien ne dit que embauche est une date, ni que 1955 est une année',
    dsl: total({ term: { embauche: '1955' } })
  },
  // terms sur un texte compare des mots ; une liste vide ne trouve rien, une valeur null est refusée
  { id: 'terms_texte', dsl: total({ terms: { message: ['reset', 'Timeout', 'payload'] } }) },
  {
    id: 'terms_texte_notes',
    sansSchema: 'notes est un tableau hors convention ECS : rien ne le laisse deviner',
    dsl: total({ terms: { notes: ['card', 'ok'] } })
  },
  { id: 'terms_vide', dsl: total({ terms: { service: [] } }) },
  { id: 'terms_null', dsl: total({ terms: { service: ['api', null] } }) },
  { id: 'term_null', dsl: total({ term: { service: null } }) },
  { id: 'exists_objet', dsl: total({ exists: { field: 'http' } }) },
  { id: 'fuzzy_tableau', dsl: total({ fuzzy: { tags: { value: 'ab', fuzziness: 1 } } }) },
  // Options d’agrégation acceptées, et longtemps ignorées sans le dire (tests/options)
  {
    id: 'histogramme_absents',
    known: { D: 'sans Nullable, une valeur absente vaut 0' },
    dsl: { size: 0, aggs: { h: { histogram: { field: 'retries', interval: 2, missing: 9 } } } }
  },
  {
    id: 'histogramme_bornes_dures',
    dsl: {
      size: 0,
      aggs: { h: { histogram: { field: 'latency_ms', interval: 250, hard_bounds: { min: 500, max: 1500 } } } }
    }
  },
  {
    id: 'histogramme_bornes_dures_decalage',
    dsl: {
      size: 0,
      aggs: {
        h: { histogram: { field: 'latency_ms', interval: 250, offset: 100, hard_bounds: { min: 500, max: 1500 } } }
      }
    }
  },
  {
    id: 'histogramme_bornes_dures_tableau',
    dsl: { size: 0, aggs: { h: { histogram: { field: 'nums', interval: 5, hard_bounds: { min: 5, max: 15 } } } } }
  },
  {
    id: 'histogramme_seuil',
    dsl: { size: 0, aggs: { h: { histogram: { field: 'nums', interval: 5, min_doc_count: 400 } } } }
  },
  {
    id: 'histogramme_deborde',
    dsl: {
      size: 0,
      query: { bool: { should: [{ range: { delta: { lt: -450 } } }, { range: { delta: { gt: 450 } } }] } },
      aggs: { h: { histogram: { field: 'delta', interval: 100, extended_bounds: { min: -200, max: 200 } } } }
    }
  },
  {
    id: 'date_histogramme_absents',
    dsl: {
      size: 0,
      aggs: {
        h: { date_histogram: { field: 'embauche', calendar_interval: 'year', missing: '2010-05-01', min_doc_count: 1 } }
      }
    }
  },
  {
    id: 'date_histogramme_bornes_dures',
    tz: PARIS,
    dsl: {
      size: 0,
      aggs: {
        h: {
          date_histogram: {
            field: TS,
            fixed_interval: '6h',
            hard_bounds: { min: '2026-03-09T08:00:00Z', max: '2026-03-10T15:00:00Z' }
          }
        }
      }
    }
  },
  {
    id: 'date_histogramme_bornes_dures_decalage',
    dsl: {
      size: 0,
      aggs: {
        h: {
          date_histogram: {
            field: TS,
            fixed_interval: '6h',
            offset: '+2h',
            hard_bounds: { min: '2026-03-09T08:00:00Z', max: '2026-03-10T15:00:00Z' }
          }
        }
      }
    }
  },
  {
    id: 'date_histogramme_bornes_decalage',
    dsl: {
      size: 0,
      query: { range: { [TS]: { gte: '2026-03-09T10:00:00Z', lt: '2026-03-10T04:00:00Z' } } },
      aggs: {
        h: {
          date_histogram: {
            field: TS,
            calendar_interval: 'day',
            offset: '+6h',
            extended_bounds: { min: '2026-03-07T03:00:00Z', max: '2026-03-12T03:00:00Z' }
          }
        }
      }
    }
  },
  {
    id: 'plages_tableau',
    dsl: { size: 0, aggs: { p: { range: { field: 'nums', ranges: [{ to: 5 }, { from: 5, to: 15 }, { from: 15 }] } } } }
  },
  {
    id: 'plages_absents',
    known: { D: 'sans Nullable, une valeur absente vaut 0' },
    dsl: { size: 0, aggs: { p: { range: { field: 'retries', missing: 3, ranges: [{ to: 2 }, { from: 2 }] } } } }
  },
  {
    id: 'plages_sans_borne',
    known: { D: 'sans Nullable, une valeur absente vaut 0' },
    dsl: { size: 0, aggs: { p: { range: { field: 'retries', ranges: [{ key: 'tout' }, { to: 2 }] } } } }
  },
  {
    id: 'plages_desordre',
    dsl: {
      size: 0,
      aggs: {
        p: {
          range: { field: 'latency_ms', ranges: [{ from: 1000 }, { from: 100, to: 1000 }, { to: 100 }, { from: 100 }] }
        }
      }
    }
  },
  {
    id: 'plages_dates_desordre',
    dsl: {
      size: 0,
      aggs: {
        p: {
          date_range: {
            field: TS,
            ranges: [
              { key: 'fin', from: '2026-03-10' },
              { key: 'milieu', from: '2026-03-09', to: '2026-03-10||+12h' },
              { key: 'debut', to: '2026-03-09' }
            ]
          }
        }
      }
    }
  },
  {
    id: 'plages_ip_desordre',
    dsl: {
      size: 0,
      aggs: {
        p: {
          ip_range: {
            field: 'pair_ip',
            ranges: [{ from: '192.168.1.0' }, { from: '192.168.0.9', to: '192.168.0.20' }, { to: '192.168.0.9' }]
          }
        }
      }
    }
  },
  {
    id: 'plages_dates_absents',
    dsl: {
      size: 0,
      aggs: {
        p: {
          date_range: {
            field: 'embauche',
            missing: '1950-01-01',
            ranges: [
              { key: 'avant', to: '1970' },
              { key: 'depuis', from: '1970' }
            ]
          }
        }
      }
    }
  },
  {
    id: 'multi_terms_absents',
    known: { D: 'sans Nullable, une valeur absente vaut 0' },
    dsl: {
      size: 0,
      aggs: { m: { multi_terms: { terms: [{ field: 'service' }, { field: 'retries', missing: 8 }], size: 40 } } }
    }
  },
  {
    id: 'multi_terms_absents_texte',
    dsl: {
      size: 0,
      aggs: { m: { multi_terms: { terms: [{ field: 'env', missing: 'aucun' }, { field: 'level' }], size: 40 } } }
    }
  },
  {
    id: 'multi_terms_seuil',
    dsl: {
      size: 0,
      aggs: { m: { multi_terms: { terms: [{ field: 'service' }, { field: 'level' }], size: 40, min_doc_count: 150 } } }
    }
  },
  {
    id: 'top_hits_decalage',
    dsl: {
      size: 0,
      aggs: {
        s: {
          terms: { field: 'service' },
          aggs: { t: { top_hits: { from: 2, size: 2, sort: [{ [TS]: 'desc' }] } } }
        }
      }
    }
  },
  {
    id: 'composite_date_absente',
    composite: 'c',
    dsl: {
      size: 0,
      aggs: {
        c: {
          composite: {
            size: 7,
            sources: [{ d: { date_histogram: { field: 'embauche', calendar_interval: 'year', missing_bucket: true } } }]
          }
        }
      }
    }
  },
  {
    id: 'composite_histogramme_absent',
    composite: 'c',
    known: { D: 'sans Nullable, une valeur absente vaut 0' },
    dsl: {
      size: 0,
      aggs: {
        c: {
          composite: {
            size: 2,
            sources: [{ r: { histogram: { field: 'retries', interval: 2, missing_bucket: true } } }]
          }
        }
      }
    }
  },
  {
    id: 'composite_tableau_absent',
    composite: 'c',
    dsl: {
      size: 0,
      aggs: { c: { composite: { size: 2, sources: [{ t: { terms: { field: 'tags', missing_bucket: true } } }] } } }
    }
  },
  { id: 'date_ancienne_plage', dsl: total({ range: { embauche: { gte: '1955', lt: '1960-06' } } }) }
];
