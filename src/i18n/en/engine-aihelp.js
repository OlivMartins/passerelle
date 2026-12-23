/*
 * Passerelle — textes anglais : la partie AI help du moteur (src/engine/aihelp), à part parce que le panneau d’AI help,
 * servi seul par le service, l’emploie sans le reste du moteur. Voir src/i18n/index.js.
 */
import { catalogue } from '../index.js';

export default catalogue({
  // src/engine/aihelp/accept.js
  '# AI help : proposition acceptée. Passerelle la rejoue sans modèle, garde comprise (docs/AI-HELP.md).\n{0}\n':
    '# AI help: accepted proposal. Passerelle replays it without a model, guard included (docs/AI-HELP.en.md).\n{0}\n',
  'un objet YAML attendu': 'a YAML object is expected',
  'version attendue : {0}': 'expected version: {0}',
  'sections hole et proposal attendues': 'the hole and proposal sections are expected',
  'domaine inconnu : {0}': 'unknown domain: {0}',
  'emplacement inconnu : {0}': 'unknown slot: {0}',
  'empreinte attendue : sha256:<64 caractères hexadécimaux>':
    'expected fingerprint: sha256:<64 hexadecimal characters>',
  'proposal.code attendu': 'proposal.code is expected',
  'paramètre inconnu de la source : {0}': 'parameter unknown to the source: {0}',
  'Proposition AI help acceptée, à vérifier': 'AI help proposal accepted, to review',
  'le marqueur du trou est absent du texte traduit': 'the marker of the gap is missing from the translated text',
  '{0} : proposition AI help acceptée, à vérifier': '{0}: AI help proposal accepted, to review',
  '{0} : proposition AI help acceptée ({1}), à vérifier': '{0}: AI help proposal accepted ({1}), to review',
  // src/engine/aihelp/holes.js
  Condition: 'Condition',
  Expression: 'Expression',
  Mesure: 'Metric',
  Requête: 'Query',
  'Type de colonne': 'Column type',
  'Bloc VRL': 'VRL block',
  'Découpage VRL': 'VRL parsing',
  'Entrée corrigée': 'Corrected input',
  'Passerelle : {0} à traduire': 'Passerelle: {0} to translate',
  '{0} à traduire': '{0} to translate',
  'Entrée non reconnue': 'Unrecognized input',
  '{0} sur {1}': '{0} on {1}',
  // src/engine/aihelp/request.js
  'demande de {0} octets, au-delà de ai_help.data.max_request_bytes ({1})':
    'request of {0} bytes, above ai_help.data.max_request_bytes ({1})',
  'chaîne ou identifiant non fermé': 'unclosed string or identifier',
  'commentaire non fermé': 'unclosed comment',
  'proposition vide': 'empty proposal',
  'proposition trop longue (plus de 20 000 caractères)': 'proposal too long (more than 20,000 characters)',
  'fonction refusée : {0}() lit hors de l’événement (environnement, secrets, réseau ou fichiers)':
    'function refused: {0}() reads outside the event (environment, secrets, network or files)',
  'interpolation $… refusée : Vector la résoudrait depuis son environnement':
    '$… interpolation refused: Vector would resolve it from its environment',
  'un type ClickHouse attendu, par exemple LowCardinality(String) ou String CODEC(ZSTD(3))':
    'a ClickHouse type is expected, for example LowCardinality(String) or String CODEC(ZSTD(3))',
  'fonction refusée dans un type': 'function refused in a type',
  'commentaire refusé dans le code proposé': 'comment refused in the proposed code',
  'une seule expression : point-virgule refusé': 'a single expression: semicolon refused',
  'un seul SELECT attendu, qui lit la CTE base fournie (contrat ch.statement)':
    'a single SELECT is expected, reading the supplied base CTE (ch.statement contract)',
  'fonction refusée : {0}()': 'function refused: {0}()',
  'mot clé refusé : {0}': 'keyword refused: {0}',
  'tables system.* refusées': 'system.* tables refused',
  '{0} refusé : le contrat {1} attend une expression, pas une requête':
    '{0} refused: the {1} contract expects an expression, not a query',
  '{0} {1} refusé : la requête ne lit que la CTE {2}': '{0} {1} refused: the query only reads the {2} CTE',
  'table qualifiée refusée après {0}': 'qualified table refused after {0}',
  'colonne{0} absente{1} du schéma : {2}': 'column{0?s|} missing from the schema: {2}',
  '{0}# ✦ {1} (proposition, à vérifier) — {2}': '{0}# ✦ {1} (proposal, to review) — {2}',
  // src/engine/aihelp/translate.js
  'entrée vide': 'empty input',
  'fichier absent : {0}': 'missing file: {0}',
  'aucun objet sauvegardé lisible': 'no readable saved object',
  'aucune watch lisible': 'no readable watch',
  'aucune requête Elasticsearch': 'no Elasticsearch query'
});
