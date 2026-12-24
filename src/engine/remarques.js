/*
 * Passerelle — code stable de chaque remarque. Le titre et le détail s’adressent à une personne et peuvent être réécrits ;
 * le code s’adresse à un script (API, rapports JSON, MCP, règles de CI) et ne change pas d’une version à l’autre.
 *
 * Le code dit la cause, pas l’endroit : « agrégation x non traduite » et « agrégation y non traduite » ont le même. Une
 * remarque nouvelle prend un code ici ; scripts/test.mjs refuse celle qui n’en a pas. Un code publié ne se renomme pas.
 *
 * L’ordre compte : le premier motif qui lit le titre donne le code. Le plus précis passe donc avant le plus large.
 */
import { french } from '../i18n/index.js';

const CODES = [
  /* Requêtes : schéma et types */
  ['SCHEMA_MISSING', /^Schéma des colonnes non fourni/],
  ['COLUMN_UNKNOWN', /^Colonnes? (?:absentes?|inconnues?) du schéma/],
  ['INDEX_UNMAPPED', /^Index sans correspondance/],
  ['INDEX_FIELD', /^_index lu dans/],
  ['MULTIPLE_TABLES', /^Plusieurs index, plusieurs tables/],
  ['IP_ASSUMED', /^Adresse IP supposée/],
  ['ATTRIBUTE_TYPE_UNKNOWN', /^Attribut .*converti en|^Tri sur l’attribut/],
  ['ATTRIBUTES_READ', /^Attributs lus dans/],
  ['FIELD_PRESENCE', /^(?:exists|missing) sur /],
  ['DOCUMENT_ID', /^Champ _id/],
  ['KEYWORD_SUFFIX', /^Suffixe \.keyword retiré/],
  ['ALIAS_RENAMED', /^Agrégation « .* » renommée/],
  /* Requêtes : options */
  ['OPTION_NOT_TRANSLATED', /^Option.* : à reprendre$/],
  ['OPTION_NOT_APPLIED', /^Option.* non appliquée$/],
  ['OPTION_WITHOUT_EFFECT', /^Options sans effet/],
  [
    'SCORE_IGNORED',
    /score ignoré|partie négative ignorée|^Clauses should ignorées|^Tri par _score|^Documents choisis par pertinence/
  ],
  ['HIGHLIGHT_IGNORED', /^highlight ignoré/],
  ['TERMINATE_AFTER', /^terminate_after/],
  ['POST_FILTER', /^post_filter/],
  ['SIZE_DEFAULT', /^size absent/],
  ['SORT_DEFAULT', /^Tri par défaut/],
  ['QUERY_TOO_LONG', /^Requête trop longue/],
  ['QUERY_PARAMETERS', /^Paramètres de requête|^Variables Grafana/],
  ['NAMED_LIST', /^Liste nommée/],
  /* Requêtes : texte et motifs */
  ['TEXT_TOKENS', /^Recherche plein texte par tokens/],
  ['FUZZINESS_IGNORED', /^Fuzziness ignorée/],
  ['FUZZY_EDIT_DISTANCE', /^fuzzy → /],
  ['PHRASE_SLOP', /^Proximité \(slop/],
  ['REGEXP_SYNTAX', /^Syntaxe regexp Lucene|^regexp insensible|^Assertion regex|^Séparateur avec anticipation/],
  ['FIELD_PATTERN', /^Champs à motif|^Motif de champs/],
  ['MULTI_PATTERN_SEARCH', /^Liste de motifs/],
  ['ALL_FIELDS_SEARCH', /^Recherche sur tous les champs/],
  ['WORDS_WITHOUT_OPERATOR', /^Mots sans opérateur sur/],
  ['LEADING_WILDCARD', /^Joker en tête/],
  ['TEXT_INDEX', /^Index plein texte sur|^Index text sur|^Champs wildcard/],
  /* Requêtes : agrégations */
  ['APPROXIMATE_COUNT_DISTINCT', /^cardinality → /],
  ['APPROXIMATE_PERCENTILES', /^percentiles → /],
  ['BOXPLOT_WHISKERS', /^boxplot /],
  ['SIGNIFICANCE_NOT_COMPUTED', /^significant_\w+ approximé/],
  ['EMPTY_BUCKETS_MISSING', /^Tranches vides non comblées|^min_doc_count: 0/],
  ['EMPTY_BUCKETS_FILLED', /^Tranches vides comblées/],
  ['FLOAT_AVERAGES', /^Moyennes et sommes en Float64/],
  ['AUTO_INTERVAL', /^auto_date_histogram/],
  ['RANGE_KEY', /^Clé de plage de dates/],
  ['WEIGHTED_AVERAGE', / : moyenne simple$/],
  ['GEO_GRID', /^geo(?:hash|tile|hex)_grid/],
  ['GEO_POINT_ASSUMED', /^geo_distance$/],
  ['GEO_POINT_ABSENT', /^position absente/],
  ['GEO_CENTROID', /^geo_centroid →/],
  ['GEO_LINE', /^geo_line →/],
  ['SAMPLING_IGNORED', /sampler ignoré$|^Mesures exactes au lieu d’approchées/],
  ['GLOBAL_AGGREGATION', /^Agrégation global$/],
  ['NESTED_OBJECTS', /^Requête nested|^Agrégation (?:reverse_)?nested|champ nested|sous-champ nested/],
  ['COMPOSITE_PAGINATION', /^composite/],
  ['TOP_N_FIRST', /^Top N, puis pipeline/],
  ['EMPTY_GROUPS_FIRST', /^Groupes sans valeur en tête du tri/],
  [
    'SINGLE_PASS',
    /^Filtre « .* » fusionné|^Groupes « |^bucket_selector|^top_hits|^collapse|^Top N imbriqués|^Filtre sur « /
  ],
  ['JOIN_NUMERIC_TYPES', /^Jointure entre deux types numériques/],
  /* Scripts */
  ['SCRIPT_DIVISION', /^Division dans un script|^Painless : division/],
  ['SCRIPT_CONTAINS_KEY', /^doc\.containsKey/],
  ['SCRIPT_MULTIPLE_EMIT', /^Plusieurs emit/],
  ['SCRIPT_EXTRACT', /^grok\/dissect → extract/],
  ['SCRIPT_CLEANUP', /^Script de nettoyage/],
  ['SCRIPT_SEMANTICS', /^Painless : /],
  /* ES|QL */
  ['HISTOGRAM_FIELD', /^Histogramme lu en valeurs/],
  ['LOOKUP_JOIN', /^LOOKUP JOIN/],
  ['CATEGORIZE', /^CATEGORIZE/],
  ['DIVISION_TYPE_UNKNOWN', /^Division sans type connu/],
  ['TIME_SERIES_DIMENSIONS', /^Série temporelle lue|^Dimensions des séries/],
  ['COLUMN_RENAMED', /^Colonnes à plusieurs valeurs renommées/],
  ['RUNTIME_FIELD', /^Champ runtime « .* » sans script|champ runtime sans script/],
  /* Conseils de stockage */
  ['SORT_KEY_ADVICE', /^Filtre temporel et clé de tri/],
  ['MATERIALIZE_ADVICE', /^Matérialiser/],
  ['LOW_CARDINALITY_ADVICE', /^LowCardinality/],
  ['SELECT_ALL_ADVICE', /^SELECT \*/],
  /* Pipelines : ce qui manque */
  ['TOKEN_OR_KEY_TO_PROVIDE', /hors configuration$|^Clé d’API Elasticsearch/],
  ['TLS_MISSING', /sans TLS$/],
  ['TLS_NOT_VERIFIED', /non vérifié$/],
  [
    'TLS_CERTIFICATES',
    /^TLS de l’entrée|^Truststore Java|^Plusieurs autorités|^Certificats? clients?|^Suites et protocoles TLS/
  ],
  ['GEOIP_DATABASE', /^geoip/],
  ['DICTIONARY', /^Dictionnaire externe|^Grand dictionnaire/],
  ['GROK_PATTERNS', /^patterns_dir|^grok |^Captures grok/],
  ['DATE_WITHOUT_YEAR', /sans année$/],
  ['DATE_WITHOUT_TIMEZONE', /sans fuseau$/],
  ['DATE_LOCALE', /^date locale|^Format TAI64N|^Format de date$/],
  ['DISSECT_REGEX', /^dissect/],
  ['KV_SEPARATORS', /^kv : /],
  ['TYPE_CONVERSION', /^convert|^Conversion impossible|^bytes$|^Comparaison à un nombre/],
  ['ARRAY_FIELDS', /^Tableaux dans/],
  ['USER_AGENT', /^USER_AGENT approché|^user_?agent/],
  ['XML', /^Forme de l’objet XML|^xml /],
  ['TRANSLATE_REGEX', /^translate regex/],
  ['HTML_STRIP', /^html_strip/],
  ['JSON_PARSING', /^json/],
  ['URI_PARTS', /^uri_parts|^urldecode|^registered_domain/],
  ['COMMUNITY_ID', /^community_id/],
  ['FINGERPRINT', /^fingerprint/],
  ['SORT_ORDER', /^sort$/],
  ['CSV', /^csv/],
  ['KEY_RENAMING', /^de_dot/],
  ['MULTIPLE_EVENTS', /^split|^clone/],
  ['SAMPLING', /^drop percentage|^throttle/],
  ['ENVIRONMENT', /^environment|^Symbole \$ doublé|^Vector [\d.]+ et suivants/],
  ['OPTION_IGNORED', /option.*non reprise|^Option .* non reprise|: options? /],
  ['DYNAMIC_FIELD', /^Nom de champ dynamique|tiré d’un champ$/],
  /* Pipelines : entrées, sorties, exécution */
  ['OUTPUT_MISSING', /^Aucune sortie/],
  ['INPUT_MISSING', /^Aucune entrée/],
  ['INPUT_CONDITION', /^Condition dans input/],
  ['INPUT_TO_CHECK', /^Entrée \S+$/],
  ['OUTPUT_ROUTING', /^Conditions de sortie|^reroute|^Aiguillage/],
  ['INPUT_CODEC', /^Entrée .* : codec /],
  ['OUTPUT_CODEC', /^Codec de sortie|^Sortie .* : codec |^Sortie http : envoi|^message_key/],
  ['OUTPUT_CONSOLE', /^Sortie console|^Documents en échec/],
  ['INDEX_IGNORED', /^index ignoré/],
  ['KAFKA_SETTINGS', /^max_poll_records|^consumer_threads|^decorate_events|^kafka\./],
  ['TIMESTAMP_FIELD', /^Champ timestamp/],
  ['END_TO_END_ACKS', /^Accusés de réception/],
  ['SHADOW_MODE', /^Mode shadow/],
  ['LOG_NAMESPACE', /^Namespace de logs/],
  ['VECTOR_API', /^API Vector/],
  ['DURABILITY', /^File persistante|^File des lettres mortes/],
  ['EXECUTION_SETTINGS', /^Réglages d’exécution/],
  ['PIPELINE_LINKS', /^pipeline \{ send_to \}|^Pipelines appelés seulement/],
  [
    'PIPELINE_INCONSISTENT',
    /^Pipeline sans pipeline\.id|(?:déclaré|défini) deux fois$|^Configuration introuvable|^Table d’enrichissement|^Adresse « |^send_to « |^Boucle entre|^(?:Entrée|Sortie) pipeline sans/
  ],
  ['UNREADABLE', /^Lecture impossible|^Document illisible/],
  /* Journaux */
  ['LOG_FORMAT_DETECTED', /^Format détecté|^Convention |^Enrichissement : /],
  ['LOG_FORMAT_UNKNOWN', /^Format non reconnu|^Format générique|événements? non reconnus?$/],
  ['LOG_TIMESTAMP', /^Plusieurs formes d’horodatage|^Horodatage non reconnu|^Pas d’horodatage/],
  ['LOG_SAMPLE_TRUNCATED', /^Échantillon tronqué/],
  ['LOG_MULTILINE', /^Événements sur plusieurs lignes/],
  ['LOG_NATIVE_SOURCE', /^Fonction native|^Source journald/],
  /* Schéma */
  ['RETENTION', /ILM|^Phases warm/],
  ['NO_DATE_COLUMN', /^Aucune colonne de date/],
  ['SORT_KEY', /^Clé de tri/],
  ['MULTIVALUED_FIELDS', /^Champs multivalués/],
  ['NULLABLE_COLUMNS', /^Colonnes Nullable/],
  ['COPY_TO', /^copy_to/],
  ['DYNAMIC_MAPPING', /^Modèles dynamiques|^dynamic: |^ecs@mappings/],
  ['TEMPLATE_COMPONENT_MISSING', /^Composant .* non fourni/],
  ['COMPRESSION', /^index\.codec/],
  ['OPENTELEMETRY_SCHEMA', /^Schéma de l’exportateur|^Chemins JSON typés|^Types des attributs/],
  [
    'FIELD_TYPE',
    / : (?:objet |champ (?!runtime)|geo_|dense_vector|histogram|aggregate_metric|shape|point|type \S+ inconnu)/
  ],
  /* Analyseurs */
  ['ANALYZER', /^max_token_length|^Positions|^Sous-champ/],
  /* En dernier : tout ce qui n’a pas de traduction */
  ['AGGREGATION_NOT_TRANSLATED', /^agrégation .* non traduit/i],
  ['PIPELINE_AGGREGATION_NOT_TRANSLATED', /^pipeline .* non traduit$/],
  ['RUNTIME_UNUSED', /^Champs? runtime inutilisé/],
  ['SCRIPT_NOT_TRANSLATED', /(?:script\w*|scripté|runtime) .*non traduit|champ runtime non traduit/i],
  ['FILTER_NOT_TRANSLATED', /^Filtre .* non traduit/],
  ['INPUT_OUTPUT_NOT_TRANSLATED', /^(?:Entrée|Sortie) .* non traduit|^cloud_id|^action « |^Mise à jour de documents/],
  ['NOT_TRANSLATED', /non traduite?(?:$| \()|^Pipeline non traduit/]
];
export const UNCLASSIFIED = 'UNCLASSIFIED';
export const REMARK_CODES = CODES.map(([code]) => code);

// Un titre peut porter le pipeline concerné devant lui : « [paiements] Aucune sortie »
export function remarkCode(title) {
  const t = french(String(title || '')).replace(/^\[[^\]]*\]\s*/, '');
  const hit = CODES.find(([, re]) => re.test(t));
  return hit ? hit[0] : UNCLASSIFIED;
}
// Une remarque : { id, level, title, detail, code }. id est le code stable ; code est un extrait à recopier, s’il y en a un
export const remark = (level, title, detail, code) => ({
  id: remarkCode(title),
  level,
  title,
  detail: detail || '',
  code: code || ''
});
