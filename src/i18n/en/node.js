/*
 * Passerelle — textes anglais : la ligne de commande et le service (src/server.js, src/node).
 * La clé est le texte français étiqueté fr`…` dans le code, avec {0}, {1}… à la place des valeurs. Voir src/i18n/index.js.
 */
import { catalogue } from '../index.js';

export default catalogue({
  // src/node/aihelp/accept.js
  '--fail-on orphan s’emploie avec passerelle ai-help check': '--fail-on orphan is used with passerelle ai-help check',
  '--fail-on stale s’emploie avec --ai-help DOSSIER (les acceptations d’AI help à rejouer)':
    '--fail-on stale is used with --ai-help FOLDER (the AI help acceptances to replay)',
  '--ai-help {0} : fichier{1} refusé{2}\n  - {3}': '--ai-help {0}: {1?files|file} refused\n  - {3}',
  '  ✦ AI help : {0} rempli ({1}) par {2}\n': '  ✦ AI help: {0} filled ({1}) by {2}\n',
  '  ✗ AI help : {0} non rempli ({1}) : {2}\n': '  ✗ AI help: {0} not filled ({1}): {2}\n',
  '  ! AI help : {0} périmée : la source {1} ne porte plus ce trou ({2}, {3}…)\n':
    '  ! AI help: {0} stale: the source {1} no longer has this gap ({2}, {3}…)\n',
  'AI help : {0} proposition{1} appliquée{2} depuis {3}{4}{5}\n':
    'AI help: {0} {0:proposal|proposals} applied from {3}{4}{5}\n',
  ', {0} périmée{1}': ', {0} stale',
  ', {0} refusée{1}': ', {0} refused',
  'aucun rapport. Exemple : passerelle ai-help accept propositions/ --into ai-help/':
    'no report. Example: passerelle ai-help accept proposals/ --into ai-help/',
  '--into attendu : le dossier des acceptations (ai-help/)':
    '--into expected: the folder of the acceptances (ai-help/)',
  '--only attend {0} (ou guarded, compiled, executed, confirmed)':
    '--only expects {0} (or guarded, compiled, executed, confirmed)',
  'aucun rapport .ai-help.json (passerelle ai-help propose … --out DOSSIER)':
    'no .ai-help.json report (passerelle ai-help propose … --out FOLDER)',
  '{0} : rapport de passerelle ai-help propose attendu': '{0}: a report from passerelle ai-help propose is expected',
  '{0} acceptation{1} écrite{2} dans {3}{4}\n': '{0} {0:acceptance|acceptances} written to {3}{4}\n',
  ' ; {0} trou{1} sans proposition {2} ou mieux, laissé{3} de côté':
    '; {0} {0:gap|gaps} without a proposal {2} or better, left aside',
  'dossier attendu. Exemple : passerelle ai-help check ai-help/ --fail-on stale':
    'folder expected. Example: passerelle ai-help check ai-help/ --fail-on stale',
  '--fail-on attend stale ou orphan pour ai-help check, pas « {0} »':
    '--fail-on expects stale or orphan for ai-help check, not “{0}”',
  'non appliquée': 'not applied',
  '! périmée': '! stale',
  '✗ refusée': '✗ refused',
  '~ sans source': '~ without a source',
  ' ({0} ne porte plus ce trou)': ' ({0} no longer has this gap)',
  '{0} acceptation{1} : {2} applicable{3}, {4} périmée{5}, {6} orpheline{7}, {8} refusée{9}{10}{11}\n':
    '{0} {0:acceptance|acceptances}: {2} applicable, {4} stale, {6} orphaned, {8} refused{10}{11}\n',
  ', {0} sans source': ', {0} without a source',
  ' ; {0} fichier{1} illisible{2}': '; {0} unreadable {0:file|files}',
  // src/node/aihelp/cli.js
  '--format attend json pour ai-help doctor, pas « {0} »': '--format expects json for ai-help doctor, not “{0}”',
  '{0} fichiers': '{0} files',
  'domaine attendu : {0} (passerelle ai-help propose dsl requetes/)':
    'expected domain: {0} (passerelle ai-help propose dsl queries/)',
  'aucune entrée. Exemple : passerelle ai-help propose dsl requetes/ --dry-run':
    'no input. Example: passerelle ai-help propose dsl queries/ --dry-run',
  'note : --replay (banc Elasticsearch / ClickHouse) n’est pas encore joué par AI help\n':
    'note: --replay (Elasticsearch / ClickHouse bench) is not run by AI help yet\n',
  'configuration ai_help refusée :\n  - {0}': 'ai_help configuration refused:\n  - {0}',
  'domaine « {0} » exclu de ce qui part vers le modèle (ai_help.data.domains)':
    'domain “{0}” excluded from what is sent to the model (ai_help.data.domains)',
  'Log vers Vector : les lignes non reconnues partiraient vers le modèle (masquées). Voyez-les avec --dry-run, puis ajoutez --consent lignes.':
    'Log to Vector: the unrecognized lines would be sent to the model (masked). See them with --dry-run, then add --consent lines.',
  'aucun fichier correspondant trouvé': 'no matching file found',
  '{0} : {1} trou(s) déjà accepté(s) dans {2}, non renvoyé(s) au modèle\n':
    '{0}: {1} gap(s) already accepted in {2}, not sent to the model again\n',
  'sous-commande inconnue : ai-help {0}': 'unknown subcommand: ai-help {0}',
  // src/node/aihelp/client.js
  'adresse du modèle illisible (ai_help.endpoint)': 'unreadable model address (ai_help.endpoint)',
  'http:// n’est admis que sur la boucle locale ({0}) : utilisez https://':
    'http:// is only allowed on the loopback ({0}): use https://',
  '{0}// n’est pas admis pour le modèle': '{0}// is not allowed for the model',
  'délai de connexion dépassé (proxy)': 'connection timed out (proxy)',
  'le proxy refuse le tunnel vers {0}:{1} (HTTP {2})': 'the proxy refuses the tunnel to {0}:{1} (HTTP {2})',
  'proxy injoignable ({0})': 'proxy unreachable ({0})',
  'certificat non reconnu : renseignez tls.ca_file (autorité qui l’a signé)':
    'unrecognized certificate: set tls.ca_file (the authority that signed it)',
  'certificat non reconnu (autorité privée) : renseignez tls.ca_file':
    'unrecognized certificate (private authority): set tls.ca_file',
  'certificat autosigné non reconnu : renseignez tls.ca_file': 'unrecognized self-signed certificate: set tls.ca_file',
  'certificat du service de modèle expiré': 'the certificate of the model service has expired',
  'certificat du service de modèle pas encore valide': 'the certificate of the model service is not valid yet',
  'le certificat ne couvre pas ce nom : vérifiez l’adresse ou tls.server_name':
    'the certificate does not cover this name: check the address or tls.server_name',
  'demande annulée': 'request cancelled',
  'connexion refusée sur {0} (le service de modèle tourne-t-il ?)':
    'connection refused on {0} (is the model service running?)',
  'nom introuvable : {0} (DNS)': 'name not found: {0} (DNS)',
  'coupure de la connexion par le service de modèle': 'connection cut by the model service',
  'échec de la négociation TLS ({0})': 'TLS negotiation failed ({0})',
  'jeton illisible (model_token_file : {0})': 'unreadable token (model_token_file: {0})',
  '{0} ne désigne pas la boucle locale : http:// refusé': '{0} is not on the loopback: http:// refused',
  'redirection refusée (HTTP {0} vers {1}) : corrigez ai_help.endpoint':
    'redirection refused (HTTP {0} to {1}): fix ai_help.endpoint',
  'réponse trop longue': 'response too long',
  'délai de connexion dépassé ({0} s) vers {1}': 'connection timed out ({0} s) to {1}',
  'délai dépassé ({0} s) : le modèle n’a pas répondu à temps': 'timed out ({0} s): the model did not answer in time',
  'jeton refusé par le service de modèle (HTTP {0}) : vérifiez model_token':
    'token refused by the model service (HTTP {0}): check model_token',
  'modèle ou route absent (HTTP 404) : vérifiez ai_help.model et ai_help.endpoint':
    'model or route missing (HTTP 404): check ai_help.model and ai_help.endpoint',
  'quota du service de modèle atteint (HTTP 429){0}': 'quota of the model service reached (HTTP 429){0}',
  ', reprise dans {0} s': ', resuming in {0} s',
  'type de contenu inattendu ({0}) : ce n’est pas une API de modèle':
    'unexpected content type ({0}): this is not a model API',
  'réponse illisible (liste des modèles)': 'unreadable response (list of models)',
  'demande trop longue pour la fenêtre du modèle : ≈ {0} jetons, pour {1} disponibles (context − max_output_tokens)':
    'request too long for the model’s window: ≈ {0} tokens, {1} available (context − max_output_tokens)',
  'réponse illisible': 'unreadable response',
  'réponse illisible (contenu absent)': 'unreadable response (content missing)',
  // src/node/aihelp/config.js
  'le modèle local doit être sur la boucle locale de ce poste : utilisez http://127.0.0.1:PORT, http://[::1]:PORT ou http://localhost:PORT':
    'the local model must be on the loopback of this machine: use http://127.0.0.1:PORT, http://[::1]:PORT or http://localhost:PORT',
  'le modèle n’a pas d’adresse : ai_help.endpoint (ou assist.model.endpoint), ou --model-endpoint (par exemple http://127.0.0.1:11434)':
    'the model has no address: ai_help.endpoint (or assist.model.endpoint), or --model-endpoint (for example http://127.0.0.1:11434)',
  'adresse du modèle illisible : {0}': 'unreadable model address: {0}',
  '{0} (pas {1}//)': '{0} (not {1}//)',
  'l’adresse du modèle ne porte ni identifiant ni mot de passe':
    'the address of the model carries neither a user name nor a password',
  '{0} (« {1} » n’est pas une adresse de bouclage)': '{0} (“{1}” is not a loopback address)',
  '{0} (localhost ne désigne pas la boucle locale sur ce poste)':
    '{0} (localhost does not point to the loopback on this machine)',
  'assist.model est lu comme ai_help (endpoint, api, model) : déplacez ces clés dans la section ai_help, assist.model ne sera plus lu en 2.0.':
    'assist.model is read like ai_help (endpoint, api, model): move these keys to the ai_help section, assist.model will no longer be read in 2.0.',
  'ai_help.profiles.{0} attend une table de réglages (endpoint, model, model_token…)':
    'ai_help.profiles.{0} expects a table of settings (endpoint, model, model_token…)',
  'ai_help.profiles.{0} : clé inconnue {1}': 'ai_help.profiles.{0}: unknown key {1}',
  'ai_help.routes.{0} désigne le profil « {1} », absent de ai_help.profiles (profils : {2})':
    'ai_help.routes.{0} names the profile “{1}”, missing from ai_help.profiles (profiles: {2})',
  '{0} attend {1}, pas « {2} »': '{0} expects {1}, not “{2}”',
  '{0} attend un entier strictement positif, pas « {1} »': '{0} expects a strictly positive integer, not “{1}”',
  '{0} attend un entier positif ou nul': '{0} expects a positive integer or zero',
  'temperature attend un nombre de 0 à 2': 'temperature expects a number from 0 to 2',
  'reasoning attend true ou false': 'reasoning expects true or false',
  'max_output_tokens ({0}) doit rester sous context ({1}) : la demande n’aurait plus de place':
    'max_output_tokens ({0}) must stay below context ({1}): the request would have no room left',
  'data.domains attend une liste parmi {0}': 'data.domains expects a list among {0}',
  'data.literals attend mask ou keep': 'data.literals expects mask or keep',
  'data.schema attend table ou none': 'data.schema expects table or none',
  'data.redact attend une liste de filtres': 'data.redact expects a list of filters',
  'data.max_request_bytes attend un entier d’au moins 1024':
    'data.max_request_bytes expects an integer of at least 1024',
  'audit.requests attend none, digest ou full': 'audit.requests expects none, digest or full',
  '{0}.data.literals: keep : les valeurs des requêtes (termes cherchés, adresses…) partent telles quelles vers le modèle.':
    '{0}.data.literals: keep: the values of the queries (searched terms, addresses…) are sent to the model as they are.',
  '{0}.audit.requests: full : le contenu de chaque demande au modèle est écrit dans le journal d’audit.':
    '{0}.audit.requests: full: the content of each request to the model is written to the audit log.',
  'proxy attend vide, env, ou une adresse http(s)://, pas « {0} »':
    'proxy expects empty, env, or an http(s):// address, not “{0}”',
  'headers.{0} attend une chaîne': 'headers.{0} expects a string',
  '{0}.headers.{1} est écrit en clair : remplacez-le par une référence ${VARIABLE}.':
    '{0}.headers.{1} is written in clear text: replace it with a ${VARIABLE} reference.',
  'tls : {0} ; le certificat client et sa clé vont ensemble':
    'tls: {0}; the client certificate and its key go together',
  'crt_file sans key_file': 'crt_file without key_file',
  'key_file sans crt_file': 'key_file without crt_file',
  'tls.{0} : {1} est illisible ({2})': 'tls.{0}: {1} cannot be read ({2})',
  'endpoint est vide : renseignez l’adresse du service de modèle (https://…), ou PASSERELLE_MODEL_ENDPOINT':
    'endpoint is empty: set the address of the model service (https://…), or PASSERELLE_MODEL_ENDPOINT',
  'endpoint : adresse illisible ({0})': 'endpoint: unreadable address ({0})',
  'endpoint : {0}// n’est pas admis ; https:// pour un service distant, http:// sur la boucle locale':
    'endpoint: {0}// is not allowed; https:// for a remote service, http:// on the loopback',
  'endpoint porte un identifiant : retirez-le de l’adresse et passez le jeton par model_token ou model_token_file':
    'endpoint carries credentials: remove them from the address and pass the token with model_token or model_token_file',
  'endpoint porte une chaîne de requête : retirez-la ; un jeton ne passe jamais par l’adresse':
    'endpoint carries a query string: remove it; a token never goes through the address',
  'endpoint : http:// vers {0} enverrait le jeton et les demandes en clair sur le réseau. Utilisez https:// (un proxy TLS devant le modèle) ; http:// n’est admis que sur la boucle locale (127.0.0.1, ::1, localhost), pour un modèle local':
    'endpoint: http:// to {0} would send the token and the requests in clear text over the network. Use https:// (a TLS proxy in front of the model); http:// is only allowed on the loopback (127.0.0.1, ::1, localhost), for a local model',
  'model est vide : le nom exact du modèle attendu par le service (ou PASSERELLE_MODEL)':
    'model is empty: the exact name of the model expected by the service (or PASSERELLE_MODEL)',
  'model_token_file : {0} est lisible par d’autres que le compte du service (droits {1}) : chmod 600 {2}':
    'model_token_file: {0} can be read by others than the service account (permissions {1}): chmod 600 {2}',
  'model_token_file : {0} est vide': 'model_token_file: {0} is empty',
  'model_token_file : {0} est illisible ({1})': 'model_token_file: {0} cannot be read ({1})',
  '{0}.model_token est écrit en clair : remplacez-le par une référence ${PASSERELLE_MODEL_TOKEN} (fichier d’environnement), ou par model_token_file.':
    '{0}.model_token is written in clear text: replace it with a ${PASSERELLE_MODEL_TOKEN} reference (environment file), or with model_token_file.',
  'model_token : la variable {0} est absente ou vide, le jeton n’aurait aucune valeur':
    'model_token: the variable {0} is missing or empty, the token would have no value',
  'aucun jeton : un service de modèle distant demande model_token (${PASSERELLE_MODEL_TOKEN}) ou model_token_file ; le jeton n’est facultatif que sur la boucle locale':
    'no token: a remote model service requires model_token (${PASSERELLE_MODEL_TOKEN}) or model_token_file; the token is only optional on the loopback',
  // src/node/aihelp/doctor.js
  'délai de connexion dépassé ({0} s)': 'connection timed out ({0} s)',
  'connexion refusée sur {0}:{1}': 'connection refused on {0}:{1}',
  'fichier TLS illisible ({0})': 'unreadable TLS file ({0})',
  'délai de négociation TLS dépassé ({0} s)': 'TLS negotiation timed out ({0} s)',
  'certificat non reconnu : renseignez tls.ca_file': 'unrecognized certificate: set tls.ca_file',
  'certificat expiré': 'expired certificate',
  '{0}, émis par {1}{2}': '{0}, issued by {1}{2}',
  ', expire dans {0} jour{1}': ', expires in {0} {0:day|days}',
  'profil inconnu : {0} (profils : {1})': 'unknown profile: {0} (profiles: {1})',
  'lisible, aucun refus': 'readable, nothing refused',
  'adresse IP, sans résolution': 'IP address, no name resolution',
  'nom introuvable : {0} ({1})': 'name not found: {0} ({1})',
  'par le proxy ({0})': 'through the proxy ({0})',
  configuré: 'configured',
  'http:// sur la boucle locale : modèle local (tests)': 'http:// on the loopback: local model (tests)',
  Jeton: 'Token',
  'aucun (boucle locale)': 'none (loopback)',
  accepté: 'accepted',
  Modèle: 'Model',
  '{0} présent': '{0} present',
  '{0} absent du service{1}': '{0} missing from the service{1}',
  Essai: 'Test',
  '{0}, {1} s, {2} + {3} jetons{4}, sortie {5}': '{0}, {1} s, {2} + {3} tokens{4}, {5} output',
  'réponse conforme': 'valid response',
  'réponse hors contrat': 'response outside the contract',
  'structurée (json_schema)': 'structured (json_schema)',
  'libre, analysée': 'free, parsed',
  ' — modèle local (tests)': ' — local model (tests)',
  // src/node/aihelp/eval.js
  'connexion refusée par le serveur': 'connection refused by the server',
  'synthétique-{0}': 'synthetic-{0}',
  'profil inconnu : {0} (ai_help.profiles)': 'unknown profile: {0} (ai_help.profiles)',
  '--max-tokens attend un nombre de jetons positif': '--max-tokens expects a positive number of tokens',
  '{0} attend un taux de 0 à 1': '{0} expects a rate from 0 to 1',
  'budget de {0} jetons atteint': 'budget of {0} tokens reached',
  '# Évaluation d’AI help': '# AI help evaluation',
  '{0} trous, {1} % gardés au moins{2}, {3} jetons{4}.': '{0} gaps, {1}% at least guarded{2}, {3} tokens{4}.',
  ', {0} % des trous synthétiques confirmés': ', {0}% of the synthetic gaps confirmed',
  ' (arrêt : {0})': ' (stopped: {0})',
  '| Profil | Emplacement | Trous | Gardé % | Compilé % | Exécuté % | Confirmé % | Essais | p50 ms | p95 ms | Jetons |':
    '| Profile | Slot | Gaps | Guarded % | Compiled % | Executed % | Confirmed % | Attempts | p50 ms | p95 ms | Tokens |',
  'taux gardé {0} % < {1} %': 'guarded rate {0}% < {1}%',
  'taux confirmé {0} % < {1} %': 'confirmed rate {0}% < {1}%',
  'sous le seuil : {0}\n': 'below the threshold: {0}\n',
  // src/node/aihelp/intent.js
  'text attendu : la demande tapée dans la barre de l’accueil':
    'text expected: the request typed in the bar of the home page',
  'demande trop longue : {0} caractères au plus': 'request too long: {0} characters at most',
  'contenu reconnu (requête, pipeline, journal) : il s’aiguille dans la page, sans modèle, et n’est pas envoyé':
    'content recognized (query, pipeline, log): it is routed within the page, without a model, and is not sent',
  'caractères non admis : lettres, chiffres et ponctuation simple seulement':
    'characters not allowed: letters, digits and simple punctuation only',
  'erreur {0}': 'error {0}',
  'service de modèle : {0}': 'model service: {0}',
  // src/node/aihelp/jobs.js
  'trop de demandes en attente pour ce profil, réessayez plus tard':
    'too many pending requests for this profile, try again later',
  'quota de {0} demandes par minute atteint, reprise dans {1} s':
    'quota of {0} requests per minute reached, resuming in {1} s',
  'budget de {0} jetons par jour épuisé (ai_help.tokens_per_day)':
    'budget of {0} tokens per day used up (ai_help.tokens_per_day)',
  'AI help : cache illisible ou en lecture seule': 'AI help: cache unreadable or read-only',
  'Log vers Vector : les lignes non reconnues partiraient vers le modèle (masquées : adresses, courriels, secrets remplacés). Renvoyez la demande avec consent: "lignes" si l’utilisateur y consent.':
    'Log to Vector: the unrecognized lines would be sent to the model (masked: addresses, emails, secrets replaced). Send the request again with consent: "lines" if the user agrees.',
  'AI help est désactivé dans la configuration du service (ai_help.enabled)':
    'AI help is disabled in the configuration of the service (ai_help.enabled)',
  'configuration ai_help refusée : {0}': 'ai_help configuration refused: {0}',
  'domain attendu (dsl, kibana, grafana, watcher, logstash, ingest, logs, schema, analyzers)':
    'domain expected (dsl, kibana, grafana, watcher, logstash, ingest, logs, schema, analyzers)',
  'input attendu : le texte à traduire': 'input expected: the text to translate',
  'AI help : travail interrompu': 'AI help: job interrupted',
  'rien à proposer : c’est l’entrée qui est à corriger': 'nothing to propose: the input itself has to be fixed',
  'explication seulement (Expliquer)': 'explanation only (Explain)',
  'demande impossible à préparer': 'request could not be prepared',
  'réponse hors du format demandé ({"status":"ok"|"impossible","code":"…","assumptions":[…]})':
    'response outside the requested format ({"status":"ok"|"impossible","code":"…","assumptions":[…]})',
  'le modèle juge l’emplacement impossible à remplir fidèlement': 'the model says the slot cannot be filled faithfully',
  'aucune proposition n’a passé les épreuves en {0} essai{1} : {2}':
    'no proposal passed the checks in {0} {0:attempt|attempts}: {2}',
  'paramètre inconnu : {0} (seuls {1} existent)': 'unknown parameter: {0} (only {1} exist)',
  aucun: 'none',
  exécution: 'execution',
  'code attendu : la proposition à éprouver': 'code expected: the proposal to check',
  'trou inconnu dans cette traduction : {0}': 'gap unknown in this translation: {0}',
  'une entrée corrigée se traduit, elle ne s’éprouve pas': 'a corrected input is translated, it is not checked',
  'code attendu': 'code expected',
  // src/node/aihelp/oracles.js
  'binaire introuvable : {0}': 'binary not found: {0}',
  'règles respectées': 'rules respected',
  'clickhouse local non disponible (PASSERELLE_CLICKHOUSE_LOCAL) : seule la garde a jugé':
    'clickhouse local not available (PASSERELLE_CLICKHOUSE_LOCAL): only the guard has judged',
  'clickhouse local : table d’essai créée': 'clickhouse local: test table created',
  'valeurs synthétiques insérées': 'synthetic values inserted',
  'compilation en échec': 'compilation failed',
  'schéma de la table inconnu (clickhouse.columns) : rien à compiler contre':
    'table schema unknown (clickhouse.columns): nothing to compile against',
  'aucune instruction à éprouver': 'no statement to check',
  'clickhouse local : {0} instruction{1}, tables vides': 'clickhouse local: {0} {0:statement|statements}, empty tables',
  'jeu synthétique de 200 lignes tiré des types, sans erreur':
    'synthetic set of 200 rows drawn from the types, without an error',
  'proposition sans marqueur dans la configuration': 'proposal without a marker in the configuration',
  'refusée par Vector': 'refused by Vector',
  'rejeu d’un échantillon : passerelle assist --sample, ou verify pipelines':
    'replay of a sample: passerelle assist --sample, or verify pipelines',
  'Vector non disponible ({0})': 'Vector not available ({0})',
  'Vector non disponible': 'Vector not available',
  'banc Elasticsearch / ClickHouse : pas encore joué par AI help':
    'Elasticsearch / ClickHouse bench: not run by AI help yet',
  'même SQL que le moteur': 'same SQL as the engine',
  'clickhouse local non disponible': 'clickhouse local not available',
  'schéma inconnu': 'unknown schema',
  'même résultat que le moteur sur {0} lignes synthétiques': 'same result as the engine on {0} synthetic rows',
  '{0} ligne(s) sur {1} jugées autrement que par le moteur': '{0} row(s) out of {1} judged differently from the engine',
  // src/node/aihelp/pool.js
  'tâche inconnue : {0}': 'unknown task: {0}',
  'calcul interrompu : {0}': 'computation interrupted: {0}',
  'calcul interrompu': 'computation interrupted',
  'calcul trop long (plus de {0} s)': 'computation too long (more than {0} s)',
  'file de calcul pleine': 'computation queue full',
  // src/node/aihelp/routes.js
  'AI help : le service de modèle ne répond pas comme attendu':
    'AI help: the model service does not answer as expected',
  'AI help : diagnostic interrompu': 'AI help: diagnosis interrupted',
  'objet attendu': 'object expected',
  'méthode non autorisée': 'method not allowed',
  'aucun élément à expliquer dans cette traduction': 'nothing to explain in this translation',
  'travail inconnu (ou expiré)': 'unknown (or expired) job',
  // src/node/assist.js
  'refus sans message': 'refused without a message',
  'règles : {0}': 'rules: {0}',
  règles: 'rules',
  'règles : Vector refuse la proposition ({0})': 'rules: Vector refuses the proposal ({0})',
  'aucune règle pour Painless': 'no rule for Painless',
  '{0} ; --local-model peut en demander une à un modèle de ce poste':
    '{0}; --local-model can ask a model on this machine for one',
  'modèle local : {0}': 'local model: {0}',
  'modèle local {0}': 'local model {0}',
  'Proposition d’un modèle : relisez-la ligne à ligne, le banc ne prouve que l’échantillon.':
    'Proposal from a model: read it line by line, the bench only proves the sample.',
  'modèle local : Vector refuse la proposition ({0}){1}': 'local model: Vector refuses the proposal ({0}){1}',
  ' après {0} essai{1}': ' after {0} {0:attempt|attempts}',
  '# PROPOSITIONS À VÉRIFIER (passerelle assist) : les blocs marqués « PROPOSITION À VÉRIFIER » ne sont pas des traductions.\n# Relisez-les, puis confirmez-les avec le rapport de « passerelle assist » avant tout usage.\n':
    '# PROPOSALS TO REVIEW (passerelle assist): the blocks marked “PROPOSAL TO REVIEW” are not translations.\n# Read them, then confirm them with the report of “passerelle assist” before any use.\n',
  'aucun événement en sortie : l’échantillon est vide ou entièrement écarté par le pipeline':
    'no event in the output: the sample is empty or entirely dropped by the pipeline',
  '{0} événement(s) sur {1} diffèrent de la référence': '{0} event(s) out of {1} differ from the reference',
  'traduction impossible : {0}': 'translation impossible: {0}',
  'résultat vide': 'empty result',
  'aucun filtre ruby à reprendre': 'no ruby filter to rework',
  'Vector refuse déjà la traduction, avant toute proposition ({0})':
    'Vector already refuses the translation, before any proposal ({0})',
  '{0} cas, aucune proposition': '{0} {0:case|cases}, no proposal',
  '{0} proposition{1} sur {2} cas, compilée{3} par Vector mais non rejouée{4} : {5}':
    '{0} {0:proposal|proposals} for {2} {2:case|cases}, compiled by Vector but not replayed: {5}',
  '{0} cas sur {1} sans proposition : le pipeline ne peut pas être comparé en entier':
    '{0} of {1} cases without a proposal: the pipeline cannot be compared as a whole',
  'pipeline non rejouable : {0}': 'pipeline cannot be replayed: {0}',
  'traduction du pipeline réduit impossible : {0}': 'translation of the reduced pipeline impossible: {0}',
  'les cas du pipeline réduit ne correspondent pas à ceux du pipeline entier':
    'the cases of the reduced pipeline do not match those of the full pipeline',
  référence: 'reference',
  'Vector avec la proposition': 'Vector with the proposal',
  '{0} pipelines d’ingestion': '{0} ingest pipelines',
  'aucun script Painless à reprendre': 'no Painless script to rework',
  '{0} cas sur {1} sans proposition : les pipelines ne peuvent pas être comparés en entier':
    '{0} of {1} cases without a proposal: the pipelines cannot be compared as a whole',
  'Vector : {0}': 'Vector: {0}',
  'référence illisible : {0}': 'unreadable reference: {0}',
  '--format attend md, html, csv ou json pour assist, pas « {0} »':
    '--format expects md, html, csv or json for assist, not “{0}”',
  '\npropositions (à vérifier) → {0}': '\nproposals (to review) → {0}',
  'aucun pipeline à lire. Exemple : passerelle assist ruby pipelines/web.conf --sample echantillon.ndjson --logstash-bin /usr/share/logstash/bin/logstash --out aide/':
    'no pipeline to read. Example: passerelle assist ruby pipelines/web.conf --sample sample.ndjson --logstash-bin /usr/share/logstash/bin/logstash --out help/',
  'aucun pipeline à lire. Exemple : passerelle assist painless pipelines/ --local-model --sample echantillon.ndjson --reference attendu.ndjson --out aide/':
    'no pipeline to read. Example: passerelle assist painless pipelines/ --local-model --sample sample.ndjson --reference expected.ndjson --out help/',
  '--ecs attend {0}, pas « {1} »': '--ecs expects {0}, not “{1}”',
  '--local-model demande le nom du modèle : --model-name ou assist.model.model':
    '--local-model requires the name of the model: --model-name or assist.model.model',
  '--model-api attend ollama ou openai, pas « {0} »': '--model-api expects ollama or openai, not “{0}”',
  '--sample et --logstash-bin (ou --reference) permettent de la rejouer':
    '--sample and --logstash-bin (or --reference) allow it to be replayed',
  '--sample et --reference permettent de la rejouer': '--sample and --reference allow it to be replayed',
  'échantillon introuvable : {0}': 'sample not found: {0}',
  '--logstash-bin et --reference sont deux références : choisissez l’une':
    '--logstash-bin and --reference are two references: choose one',
  '--logstash-bin ne sert qu’aux filtres ruby : pour Painless, la référence est un fichier (--reference)':
    '--logstash-bin only applies to ruby filters: for Painless, the reference is a file (--reference)',
  'échantillon vide : {0}': 'empty sample: {0}',
  'aucun fichier .conf trouvé': 'no .conf file found',
  'aucun fichier .yml, .yaml ou .json trouvé': 'no .yml, .yaml or .json file found',
  'fichiers de travail conservés : {0}\n': 'working files kept: {0}\n',
  'événements déjà produits ({0})': 'events already produced ({0})',
  'Logstash {0}, ecs_compatibility {1}': 'Logstash {0}, ecs_compatibility {1}',
  '{0} événement{1} ({2})': '{0} {0:event|events} ({2})',
  '{0}, modèle {1}, {2}:{3} (boucle locale ; il ne reçoit que le code des cas, jamais un événement)':
    '{0}, model {1}, {2}:{3} (loopback; it only receives the code of the cases, never an event)',
  'aucun : règles seules': 'none: rules only',
  'Aucune proposition n’a été rejouée : {0}.': 'No proposal was replayed: {0}.',
  'Un échantillon de moins de 100 événements ne dit rien des cas rares : élargissez-le avant de conclure.':
    'A sample of fewer than 100 events says nothing about rare cases: widen it before concluding.',
  'Champs écartés des deux côtés avant la comparaison : {0}.':
    'Fields left out on both sides before the comparison: {0}.',
  'jeu de pipelines': 'set of pipelines',
  'sous-commande inconnue : assist {0}': 'unknown subcommand: assist {0}',
  ' (ruby ou painless)': ' (ruby or painless)',
  // src/node/boards.js
  'centiles : même calcul, autre estimateur. Sur les tranches de peu de documents, quantilesTDigest s’écarte de plus de 5 % ; quantilesExactInclusive rend les valeurs d’Elasticsearch':
    'percentiles: same computation, another estimator. On buckets with few documents, quantilesTDigest is off by more than 5%; quantilesExactInclusive gives Elasticsearch’s values',
  'requête sans rendu': 'query without a rendering',
  'à reprendre : la traduction n’a pas de SQL pour ce panneau': 'to rework: the translation has no SQL for this panel',
  'aucun document dans la fenêtre': 'no document in the window',
  'traduction à reprendre': 'translation to rework',
  'partie traduite identique ; reste : {0}': 'translated part identical; remaining: {0}',
  'à {0} % près : centiles ou valeurs distinctes estimés des deux côtés':
    'within {0}%: percentiles or distinct values estimated on both sides',
  'aucune requête': 'no query',
  'aucun export Kibana (.ndjson). Exemple : passerelle verify dashboards export.ndjson --last 24h --out rapport/':
    'no Kibana export (.ndjson). Example: passerelle verify dashboards export.ndjson --last 24h --out report/',
  '--out DOSSIER est nécessaire : le rapport porte des données et des graphiques, il s’écrit en fichiers':
    '--out FOLDER is required: the report holds data and charts, it is written to files',
  'aucun tableau de bord dont le titre contient « {0} »': 'no dashboard whose title contains “{0}”',
  'aucun tableau de bord dans l’export': 'no dashboard in the export',
  ' ; --no-es dessine les tableaux sur ClickHouse seul': '; --no-es draws the dashboards on ClickHouse alone',
  'Elasticsearch ne répond pas sur {0} ({1})': 'Elasticsearch does not answer on {0} ({1})',
  'rapport → {0}.{html,json} (des données y figurent : fichiers lisibles par vous seul)\n':
    'report → {0}.{html,json} (it contains data: files readable by you only)\n',
  // src/node/calcul.js
  'calcul des gros corps : le processus ne démarre pas, le service calcule lui-même':
    'computation of large bodies: the process does not start, the service computes by itself',
  'contenu trop volumineux pour la mémoire du calcul ({0} Mio, PASSERELLE_CALCUL_MEMORY_MB) : découpez-le, ou augmentez cette limite et MemoryMax':
    'content too large for the memory of the computation ({0} MiB, PASSERELLE_CALCUL_MEMORY_MB): split it, or raise this limit and MemoryMax',
  'calcul interrompu ({0})': 'computation interrupted ({0})',
  'calcul interrompu après {0} s': 'computation interrupted after {0} s',
  'le service s’arrête': 'the service is stopping',
  'trop de gros calculs en attente, réessayez dans quelques secondes':
    'too many large computations pending, try again in a few seconds',
  // src/node/common.js
  'binaire introuvable : {0}. Installez Vector ou définissez PASSERELLE_VECTOR_BIN.':
    'binary not found: {0}. Install Vector or set PASSERELLE_VECTOR_BIN.',
  'validation interrompue : délai dépassé': 'validation interrupted: timed out',
  '--out : impossible de créer le dossier {0} ({1})': '--out: cannot create the folder {0} ({1})',
  'un fichier porte ce nom': 'a file already has this name',
  '{0} désigne {1}, introuvable': '{0} names {1}, not found',
  // src/node/config.js
  'configuration illisible ({0}) : {1}': 'unreadable configuration ({0}): {1}',
  'configuration invalide ({0})': 'invalid configuration ({0})',
  'clé{0} inconnue{1} dans {2} : {3}': 'unknown {0?keys|key} in {2}: {3}',
  'préréglage inconnu pour la table {0} dans {1} : {2} ({3})': 'unknown preset for the table {0} in {1}: {2} ({3})',
  'vector.elasticsearch_output attend elasticsearch ou clickhouse, pas « {0} » ({1})':
    'vector.elasticsearch_output expects elasticsearch or clickhouse, not “{0}” ({1})',
  // src/node/mcp.js
  'banc de traduction (dsl, logstash, ingest, kibana…)': 'translation domain (dsl, logstash, ingest, kibana…)',
  'l’entrée à traduire : requête DSL, pipeline, export…': 'the input to translate: DSL query, pipeline, export…',
  'options du banc, par exemple { "index": "logs-*" } pour une requête DSL':
    'options of the domain, for example { "index": "logs-*" } for a DSL query',
  'Trous d’une traduction Passerelle': 'Gaps of a Passerelle translation',
  'Traduit une entrée (Elasticsearch DSL, Logstash, ingestion, Kibana, Watcher, Grafana, schéma, journaux) et rend les éléments que le moteur n’a pas su produire : pour chacun, l’emplacement à remplir et son contrat, la table et ses colonnes, la source (et sa forme masquée, avec des paramètres {pN:String}), l’empreinte. remarks dit ce qui empêche la traduction d’être prête, chaque cause avec un code stable (SCHEMA_MISSING, IP_ASSUMED…). Aucun modèle n’est appelé.':
    'Translates an input (Elasticsearch DSL, Logstash, ingest, Kibana, Watcher, Grafana, schema, logs) and returns what the engine could not produce: for each gap, the slot to fill and its contract, the table and its columns, the source (and its masked form, with {pN:String} parameters), the fingerprint. remarks says what keeps the translation from being ready, each cause with a stable code (SCHEMA_MISSING, IP_ASSUMED…). No model is called.',
  'Éprouver une proposition pour un trou': 'Check a proposal for a gap',
  'Éprouve un code proposé pour un trou (son identifiant, rendu par passerelle_holes) comme Passerelle juge une proposition d’AI help : garde (fonctions, tables, colonnes autorisées), puis compilation et exécution par clickhouse local ou vector validate quand ils sont installés. Le code peut employer les paramètres {pN:String} de la source masquée. Rend l’état (gardée, compilée, exécutée ou refusée), les épreuves, le texte traduit avec la proposition et, si elle passe, l’acceptation YAML à écrire dans ai-help/ (rejouée sans modèle par passerelle … --ai-help ai-help/). Une proposition n’est jamais une traduction : au mieux « à vérifier ».':
    'Checks a proposed code for a gap (its identifier, returned by passerelle_holes) the way Passerelle judges an AI help proposal: guard (allowed functions, tables, columns), then compilation and execution by clickhouse local or vector validate when they are installed. The code can use the {pN:String} parameters of the masked source. Returns the state (gardée = guarded, compilée = compiled, exécutée = executed, or refusée = refused), the checks, the translated text with the proposal and, if it passes, the YAML acceptance to write to ai-help/ (replayed without a model by passerelle … --ai-help ai-help/). A proposal is never a translation: at best “to review”.',
  'identifiant du trou (h1, h2…)': 'identifier of the gap (h1, h2…)',
  'le code proposé, selon le contrat de l’emplacement': 'the proposed code, following the contract of the slot',
  'facultatif : chemin de l’entrée dans le dépôt (hole.source de l’acceptation)':
    'optional: path of the input in the repository (hole.source of the acceptance)',
  'arguments attendus': 'arguments expected',
  'domain attendu : {0}': 'domain expected: {0}',
  'input attendu : l’entrée à traduire': 'input expected: the input to translate',
  'hole et code attendus': 'hole and code expected',
  'outil inconnu : {0}': 'unknown tool: {0}',
  'requête JSON-RPC 2.0 attendue': 'JSON-RPC 2.0 request expected',
  'Passerelle traduit Elasticsearch/Logstash vers ClickHouse/Vector. passerelle_holes liste ce que le moteur n’a pas su traduire ; proposez un code selon le contrat de l’emplacement, puis éprouvez-le avec passerelle_check_proposal. Une proposition n’est jamais une traduction : au mieux « à vérifier ».':
    'Passerelle translates Elasticsearch/Logstash to ClickHouse/Vector. passerelle_holes lists what the engine could not translate; propose code following the contract of the slot, then check it with passerelle_check_proposal. A proposal is never a translation: at best “to review”.',
  'méthode inconnue : {0}': 'unknown method: {0}',
  // src/node/ops.js
  'server attend une table (tokens, trusted_proxies, identity_header, metrics, audit_log, tracing)':
    'server expects a table (tokens, trusted_proxies, identity_header, metrics, audit_log, tracing)',
  'server.tokens attend une liste de jetons (name, token, scopes)':
    'server.tokens expects a list of tokens (name, token, scopes)',
  '{0} : attendu name, token et scopes': '{0}: name, token and scopes expected',
  '{0} : clé inconnue {1}': '{0}: unknown key {1}',
  '{0}.name attend un nom de 1 à 64 caractères (lettres, chiffres, point, tiret, tiret bas)':
    '{0}.name expects a name of 1 to 64 characters (letters, digits, dot, hyphen, underscore)',
  '{0}.name « {1} » est déjà pris{2}': '{0}.name “{1}” is already taken{2}',
  ' (c’est le nom de PASSERELLE_TOKEN)': ' (it is the name of PASSERELLE_TOKEN)',
  "{0}.token attend une référence à une variable d’environnement, par exemple '${TOKEN_{1}}'":
    "{0}.token expects a reference to an environment variable, for example '${TOKEN_{1}}'",
  '{0}.scopes attend une liste parmi {1}': '{0}.scopes expects a list among {1}',
  'server.trusted_proxies attend une liste d’adresses IP ou de réseaux CIDR':
    'server.trusted_proxies expects a list of IP addresses or CIDR networks',
  'server.identity_header attend un nom d’en-tête HTTP, par exemple X-Forwarded-User':
    'server.identity_header expects an HTTP header name, for example X-Forwarded-User',
  'server.metrics attend true ou false': 'server.metrics expects true or false',
  'server.audit_log attend un chemin de fichier': 'server.audit_log expects a file path',
  'server.tracing attend une table (endpoint, headers, sample_ratio, service_name)':
    'server.tracing expects a table (endpoint, headers, sample_ratio, service_name)',
  'server.tracing.endpoint attend l’adresse d’un collecteur OTLP/HTTP':
    'server.tracing.endpoint expects the address of an OTLP/HTTP collector',
  'server.tracing.service_name ne peut pas être vide': 'server.tracing.service_name cannot be empty',
  'server.tracing.sample_ratio attend un nombre de 0 à 1': 'server.tracing.sample_ratio expects a number from 0 to 1',
  'server.tracing.headers attend une table nom: valeur': 'server.tracing.headers expects a table name: value',
  'server.trusted_proxies : « {0} » n’est ni une adresse IP ni un réseau CIDR (10.0.0.0/8)':
    'server.trusted_proxies: “{0}” is neither an IP address nor a CIDR network (10.0.0.0/8)',
  '{0} : la variable d’environnement est absente ou vide, le jeton « {1} » n’aurait aucune valeur':
    '{0}: the environment variable is missing or empty, the token “{1}” would have no value',
  '{0} a la même valeur que le jeton « {1} » : deux jetons ne peuvent pas être identiques':
    '{0} has the same value as the token “{1}”: two tokens cannot be identical',
  'server.tracing.endpoint : « {0} » n’est pas une adresse http:// ou https:// (collecteur OTLP/HTTP, par exemple http://collecteur:4318/v1/traces)':
    'server.tracing.endpoint: “{0}” is not an http:// or https:// address (OTLP/HTTP collector, for example http://collector:4318/v1/traces)',
  '(en clair, masqué)': '(in clear text, masked)',
  'écoute sur {0}:{1} sans jeton : définissez PASSERELLE_TOKEN (ou server.tokens), ou écoutez sur la boucle locale (127.0.0.1:{2}). Sans jeton, n’importe quelle machine qui joint ce port appellerait l’API.':
    'listening on {0}:{1} without a token: set PASSERELLE_TOKEN (or server.tokens), or listen on the loopback (127.0.0.1:{2}). Without a token, any machine that reaches this port could call the API.',
  'sans jeton configuré (PASSERELLE_TOKEN ou server.tokens), l’API n’accepte que les connexions de la boucle locale':
    'without a configured token (PASSERELLE_TOKEN or server.tokens), the API only accepts connections from the loopback',
  'écriture impossible dans le journal d’audit {0} : {1}': 'cannot write to the audit log {0}: {1}',
  'Version de Passerelle et de Node.js (valeur 1).': 'Version of Passerelle and Node.js (value 1).',
  'Requêtes HTTP traitées, par méthode, route et statut.': 'HTTP requests handled, by method, route and status.',
  'Durée de traitement des requêtes HTTP, par route.': 'Processing time of the HTTP requests, by route.',
  'Requêtes HTTP en cours.': 'HTTP requests in progress.',
  'Requêtes authentifiées, par nom de jeton.': 'Authenticated requests, by token name.',
  'Requêtes refusées avant traitement, par raison (absent, invalide, portee, intersite).':
    'Requests refused before processing, by reason (absent, invalide, portee, intersite).',
  'Traductions rendues, par action et verdict (ready, review, todo, unrecognized).':
    'Translations returned, by action and verdict (ready, review, todo, unrecognized).',
  'Validations par un moteur réel, par action (validate.sql, validate.vector) et résultat (valid, invalid, rejected, error).':
    'Validations by a real engine, by action (validate.sql, validate.vector) and result (valid, invalid, rejected, error).',
  'Validations en cours (le service en accepte deux à la fois).':
    'Validations in progress (the service accepts two at a time).',
  'Validations refusées parce que deux étaient déjà en cours.':
    'Validations refused because two were already in progress.',
  'Rechargements de la configuration (SIGHUP), par résultat.': 'Reloads of the configuration (SIGHUP), by result.',
  'Événements écrits dans le journal d’audit.': 'Events written to the audit log.',
  'Écritures du journal d’audit qui ont échoué.': 'Audit log writes that failed.',
  'Spans envoyés au collecteur OpenTelemetry.': 'Spans sent to the OpenTelemetry collector.',
  'Spans perdus : file pleine ou export échoué.': 'Spans lost: queue full or export failed.',
  'Envois au collecteur OpenTelemetry qui ont échoué.': 'Exports to the OpenTelemetry collector that failed.',
  'AI help : travaux créés, par domaine.': 'AI help: jobs created, by domain.',
  'AI help : trous traités, par domaine, emplacement et issue (gardée, compilée, exécutée, refusée, impossible, indisponible).':
    'AI help: gaps handled, by domain, slot and outcome (gardée, compilée, exécutée, refusée, impossible, indisponible).',
  'AI help : durée des appels au service de modèle, par profil.':
    'AI help: duration of the calls to the model service, by profile.',
  'AI help : appels au modèle en échec, par classe (auth, model, quota, upstream, timeout, tls, connect, format…).':
    'AI help: failed calls to the model, by class (auth, model, quota, upstream, timeout, tls, connect, format…).',
  'AI help : jetons consommés, par profil et sens (input, output).':
    'AI help: tokens used, by profile and direction (input, output).',
  'AI help : jetons restants du budget du jour (tokens_per_day), par profil.':
    'AI help: tokens left in the daily budget (tokens_per_day), by profile.',
  'AI help : secondes avant l’expiration du certificat du service de modèle, par profil.':
    'AI help: seconds before the certificate of the model service expires, by profile.',
  'AI help : réponses servies par le cache, sans appel au modèle.':
    'AI help: answers served from the cache, without calling the model.',
  'AI help : propositions acceptées.': 'AI help: accepted proposals.',
  'Démarrage du processus, en secondes depuis l’epoch Unix.': 'Start of the process, in seconds since the Unix epoch.',
  'Mémoire résidente du processus.': 'Resident memory of the process.',
  'Temps processeur utilisateur et système du processus.': 'User and system CPU time of the process.',
  'export des traces impossible vers {0} : {1}': 'trace export to {0} failed: {1}',
  // src/node/routes.js
  'ai_help.input attendu : l’entrée à traduire': 'ai_help.input expected: the input to translate',
  'ai_help.accepted attend une liste d’acceptations': 'ai_help.accepted expects a list of acceptances',
  'requête[{0}]': 'query[{0}]',
  'champ « pipelines » attendu : le texte de pipelines.yml': '“pipelines” field expected: the text of pipelines.yml',
  '« files » attend un objet { chemin: contenu }': '“files” expects an object { path: content }',
  'aucun pipeline': 'no pipeline',
  'format inconnu « {0} » (json, md, html ou csv)': 'unknown format “{0}” (json, md, html or csv)',
  'aucun objet sauvegardé lisible{0}': 'no readable saved object{0}',
  'aucune watch lisible{0}': 'no readable watch{0}',
  'aucune requête Elasticsearch dans ce tableau de bord': 'no Elasticsearch query in this dashboard',
  '« files » attend un objet { nom: contenu }': '“files” expects an object { name: content }',
  'aucun mapping lisible': 'no readable mapping',
  '-- Généré par Passerelle {0} — verdict : {1}\n\n{2}': '-- Generated by Passerelle {0} — verdict: {1}\n\n{2}',
  // src/node/vector.js
  'Vector n’en a tiré aucun objet': 'Vector could not get an object out of it',
  'magasin de secrets : Vector lance une commande ou lit un fichier dès le chargement':
    'secrets store: Vector runs a command or reads a file as soon as it loads',
  'table d’enrichissement : Vector lit le fichier (CSV, base GeoIP) dès le chargement':
    'enrichment table: Vector reads the file (CSV, GeoIP database) as soon as it loads',
  'le service fixe data_dir pendant la validation': 'the service sets data_dir during the validation',
  'adresse file: (lecture d’un fichier)': 'file: address (reads a file)',
  'chemin sous /proc ou /sys': 'path under /proc or /sys',
  'programme lu dans un fichier : mettez le VRL dans « source »': 'program read from a file: put the VRL in “source”',
  'data_dir de composant : le service le fixe pendant la validation':
    'component data_dir: the service sets it during the validation',
  'fichier lu dès le chargement (identifiants, configuration)':
    'file read as soon as it loads (credentials, configuration)',
  'option librdkafka qui lit un fichier, charge une bibliothèque ou lance une commande':
    'librdkafka option that reads a file, loads a library or runs a command',
  'transformation lua : son code s’exécute dès la validation': 'lua transform: its code runs during validation',
  'JSON : un objet est attendu': 'JSON: an object is expected',
  'validation refusée : ce Vector ne connaît pas « convert-config », dont le service a besoin pour lire la configuration avant de la valider. Installez une version récente de Vector (0.59 est celle de la CI).':
    'validation refused: this Vector does not have “convert-config”, which the service needs to read the configuration before validating it. Install a recent version of Vector (0.59 is the one used by CI).',
  'Vector n’a pas pu lire la configuration.': 'Vector could not read the configuration.',
  'Refusé par Passerelle avant toute exécution de Vector : la validation du service ne lit aucun fichier, ne lance aucune commande et n’exécute aucun code.':
    'Refused by Passerelle before running Vector at all: the validation of the service reads no file, runs no command and executes no code.',
  'Validez ces éléments sur la machine de Vector (vector validate), ou avec passerelle verify pipelines.':
    'Validate these elements on the Vector machine (vector validate), or with passerelle verify pipelines.',
  // src/node/verify.js
  'elasticsearch.endpoint n’est pas configuré (ou --es URL)': 'elasticsearch.endpoint is not configured (or --es URL)',
  'elasticsearch.endpoint illisible : {0}': 'unreadable elasticsearch.endpoint: {0}',
  'appel Elasticsearch refusé : {0} {1} (lecture seule : GET /, POST /':
    'Elasticsearch call refused: {0} {1} (read-only: GET /, POST /',
  'clickhouse.endpoint n’est pas configuré': 'clickhouse.endpoint is not configured',
  'réponse illisible de ClickHouse : {0}': 'unreadable response from ClickHouse: {0}',
  'la requête doit être un objet JSON': 'the query must be a JSON object',
  'aucun fichier .json, .txt, .es ou .ndjson trouvé': 'no .json, .txt, .es or .ndjson file found',
  'requête non reconstituée': 'query not rebuilt',
  '--format attend md, html, csv ou json pour verify, pas « {0} »':
    '--format expects md, html, csv or json for verify, not “{0}”',
  '… et {0} autre{1} écart{2}': '… and {0} more {0:difference|differences}',
  'aucune requête à comparer. Exemple : passerelle verify queries requetes/ --index "logs-*" --out rapport/':
    'no query to compare. Example: passerelle verify queries queries/ --index "logs-*" --out report/',
  '{0} requêtes, plus que --max-queries {1} : chacune pèse sur les deux moteurs':
    '{0} queries, more than --max-queries {1}: each one weighs on both engines',
  'index inconnu : précisez --index': 'unknown index: give --index',
  'la requête porte un point-in-time : à rejouer à la main':
    'the query carries a point-in-time: to be replayed by hand',
  'paramètres à fournir : {0}': 'parameters to supply: {0}',
  'agrégation composite avec d’autres agrégations : à comparer à la main':
    'composite aggregation with other aggregations: to be compared by hand',
  '« now » figé à {0} pour les deux moteurs.': '“now” frozen at {0} for both engines.',
  'Aucune fenêtre ajoutée : les requêtes sont comparées sur la période qu’elles décrivent, dernières minutes comprises.':
    'No window added: the queries are compared over the period they describe, last minutes included.',
  'lecture impossible : {0}': 'cannot be read: {0}',
  'référence introuvable : {0}': 'reference not found: {0}',
  'le pipeline a {0} sorties ({1}) : --reference attend un dossier avec un':
    'the pipeline has {0} outputs ({1}): --reference expects a folder with one',
  '.ndjson par sortie': '.ndjson per output',
  'Logstash : {0}': 'Logstash: {0}',
  'aucun pipeline à comparer. Exemple : passerelle verify pipelines pipelines/web.conf --sample echantillon.ndjson --logstash-bin /usr/share/logstash/bin/logstash':
    'no pipeline to compare. Example: passerelle verify pipelines pipelines/web.conf --sample sample.ndjson --logstash-bin /usr/share/logstash/bin/logstash',
  '--sample FICHIER est nécessaire : les événements d’entrée, un par ligne (un export du topic Kafka d’entrée)':
    '--sample FILE is required: the input events, one per line (an export of the input Kafka topic)',
  'la référence manque : --logstash-bin (le Logstash du client rejoue l’échantillon) ou --reference (les événements que son pipeline a produits)':
    'the reference is missing: --logstash-bin (the customer’s Logstash replays the sample) or --reference (the events their pipeline produced)',
  '{0} événement(s) sur {1} diffèrent': '{0} event(s) out of {1} differ',
  'sous-commande inconnue : verify {0}': 'unknown subcommand: verify {0}',
  ' (queries, dashboards ou pipelines)': ' (queries, dashboards or pipelines)',
  // src/server.js
  '{0}.{1} est écrit en clair : remplacez-le par une référence ${VARIABLE} définie dans le fichier d’environnement.':
    '{0}.{1} is written in clear text: replace it with a ${VARIABLE} reference defined in the environment file.',
  'clickhouse.endpoint est vide : /v1/validate/sql sera indisponible.':
    'clickhouse.endpoint is empty: /v1/validate/sql will be unavailable.',
  'server.tokens[{0}] ({1}) : le jeton est écrit en clair : remplacez-le par une référence ${VARIABLE} définie dans le fichier d’environnement.':
    'server.tokens[{0}] ({1}): the token is written in clear text: replace it with a ${VARIABLE} reference defined in the environment file.',
  'server.tracing.headers.{0} est écrit en clair : remplacez-le par une référence ${VARIABLE} définie dans le fichier d’environnement.':
    'server.tracing.headers.{0} is written in clear text: replace it with a ${VARIABLE} reference defined in the environment file.',
  'server.identity_header est renseigné sans server.trusted_proxies : l’en-tête sera toujours ignoré, car n’importe quel client peut en écrire un.':
    'server.identity_header is set without server.trusted_proxies: the header will always be ignored, because any client can write one.',
  '{0} (AI help est désactivé : ce refus empêchera le démarrage quand il sera activé)':
    '{0} (AI help is disabled: this will prevent the service from starting once it is enabled)',
  'ai_help.accepted_dir : {0} écarté ({1})': 'ai_help.accepted_dir: {0} skipped ({1})',
  'AI help : {0} acceptation(s) rejouée(s) depuis {1}': 'AI help: {0} acceptance(s) replayed from {1}',
  'AI help est activé mais sa configuration est refusée :\n  - {0}\nCorrigez la section ai_help de passerelle.yaml, ou désactivez-la (ai_help.enabled: false).':
    'AI help is enabled but its configuration is refused:\n  - {0}\nFix the ai_help section of passerelle.yaml, or disable it (ai_help.enabled: false).',
  '(masqué)': '(masked)',
  'corps de requête limité à {0} Kio': 'request body limited to {0} KiB',
  'requête intersite refusée': 'cross-site request refused',
  'sans jeton configuré (PASSERELLE_TOKEN ou server.tokens), l’API ne répond qu’aux requêtes adressées à localhost, 127.0.0.1 ou [::1]':
    'without a configured token (PASSERELLE_TOKEN or server.tokens), the API only answers requests addressed to localhost, 127.0.0.1 or [::1]',
  'trop de validations en cours, réessayez dans quelques secondes':
    'too many validations in progress, try again in a few seconds',
  'une seule requête à la fois': 'a single query at a time',
  'seules les requêtes SELECT (éventuellement précédées de WITH) sont acceptées':
    'only SELECT queries (possibly preceded by WITH) are accepted',
  'fonction de table refusée : {0}()': 'table function refused: {0}()',
  'fonction refusée : {0}() lit des données hors de la requête': 'function refused: {0}() reads data outside the query',
  'table {0} hors de la configuration : la validation ne lit que {1} (clickhouse.index_mapping, default_table, lists.table)':
    'table {0} outside the configuration: the validation only reads {1} (clickhouse.index_mapping, default_table, lists.table)',
  '{0} attend un entier de {1} à {2}, pas « {3} »': '{0} expects an integer from {1} to {2}, not “{3}”',
  'adresse d’écoute invalide : {0} (attendu hôte:port)': 'invalid listening address: {0} (host:port expected)',
  'server.audit_log : {0} ne s’ouvre pas en écriture ({1}). Le service ne démarre pas sans son journal d’audit.':
    'server.audit_log: {0} cannot be opened for writing ({1}). The service does not start without its audit log.',
  'réponse interrompue': 'response interrupted',
  'aucun jeton (PASSERELLE_TOKEN, server.tokens) : l’API /v1 est accessible sans authentification, aux seules connexions de la boucle locale':
    'no token (PASSERELLE_TOKEN, server.tokens): the /v1 API can be reached without authentication, from the loopback only',
  'journal du service': 'service log',
  'adresse de requête invalide': 'invalid request address',
  'jeton absent ou invalide (Authorization: Bearer …)': 'token missing or invalid (Authorization: Bearer …)',
  'ce jeton n’a pas la portée « {0} » que demande cette route':
    'this token does not have the “{0}” scope required by this route',
  'ressource inconnue': 'unknown resource',
  'requête vide': 'empty query',
  'pipeline vide': 'empty pipeline',
  'aucune ligne de journal': 'no log line',
  'erreur interne': 'internal error',
  'écoute impossible sur {0}:{1}': 'cannot listen on {0}:{1}',
  'Passerelle démarrée': 'Passerelle started',
  '(valeurs par défaut)': '(default values)',
  'server.audit_log : {0} ne s’ouvre pas en écriture ({1})': 'server.audit_log: {0} cannot be opened for writing ({1})',
  'configuration rechargée': 'configuration reloaded',
  'rechargement refusé, configuration précédente conservée': 'reload refused, previous configuration kept',
  'arrêt demandé': 'stop requested',
  'option invalide : {0}': 'invalid option: {0}',
  'option inconnue': 'unknown option',
  'option sans sa valeur, ou avec une valeur en trop': 'option without its value, or with an extra value',
  '--fail-on attend todo ou review (ou stale, avec --ai-help), pas « {0} »':
    '--fail-on expects todo or review (or stale, with --ai-help), not “{0}”',
  '--format attend yaml ou toml (pipelines, ingest), sql ou yaml (schéma), md, html, csv ou json (inventaire), pas « {0} »':
    '--format expects yaml or toml (pipelines, ingest), sql or yaml (schema), md, html, csv or json (inventory), not “{0}”',
  '--format attend {0}{1}{2} pour {3}, pas « {4} »': '--format expects {0}{1}{2} for {3}, not “{4}”',
  'lecture impossible ({0})': 'cannot be read ({0})',
  '--format ne s’applique pas à dsl2sql': '--format does not apply to dsl2sql',
  'aucun fichier à traduire. Exemple : passerelle {0}': 'no file to translate. Example: passerelle {0}',
  'ℹ {0} contient {1} : « passerelle ls2vector {2} » traduit l’ensemble avec les liaisons entre pipelines.\n':
    'ℹ {0} contains {1}: “passerelle ls2vector {2}” translates the whole set, with the links between pipelines.\n',
  '✗ {0} (non reconnu) : {1}\n': '✗ {0} (unrecognized): {1}\n',
  '{0} : {1} pipeline{2}, {3} % traduit, {4} à vérifier, {5} à reprendre':
    '{0}: {1} {1:pipeline|pipelines}, {3}% translated, {4} to review, {5} to rework',
  '{0}, {1} fichier{2}': '{0}, {1} {1:file|files}',
  'écoute {0}': 'listens to {0}',
  'envoie vers {0}': 'sends to {0}',
  '(sans pipeline.id)': '(without pipeline.id)',
  '✗ {0} (non reconnue) : {1}\n': '✗ {0} (unrecognized): {1}\n',
  'fichier vide': 'empty file',
  '-- Paramètres : {0}\n': '-- Parameters: {0}\n',
  '-- Traduit par Passerelle {0} depuis {1}\n-- Table ClickHouse : {2}\n-- Verdict : {3}\n{4}\n{5}\n':
    '-- Translated by Passerelle {0} from {1}\n-- ClickHouse table: {2}\n-- Verdict: {3}\n{4}\n{5}\n',
  '{0} : {1} % traduit, {2} à vérifier, {3} à reprendre': '{0}: {1}% translated, {2} to review, {3} to rework',
  ', {0} liste(s) nommée(s)': ', {0} named list(s)',
  '    {0} liste(s) nommée(s) : ajoutez --out pour écrire leur fichier .lists.sql\n':
    '    {0} named list(s): add --out to write their .lists.sql file\n',
  'à vérifier ou à reprendre': 'to review or to rework',
  'aucun pipeline à traduire. Exemple : passerelle ingest pipelines/ --out ingest/':
    'no pipeline to translate. Example: passerelle ingest pipelines/ --out ingest/',
  'aucun pipeline traduit : {0}': 'no pipeline translated: {0}',
  '{0} {1} fichier(s) → {2} et {3}/ ({4} : {5} pipeline(s), {6} % traduit, {7} à vérifier, {8} à reprendre)\n':
    '{0} {1} file(s) → {2} and {3}/ ({4}: {5} pipeline(s), {6}% translated, {7} to review, {8} to rework)\n',
  '{0} {1} fichier(s) ({2} : {3} pipeline(s), {4} % traduit, {5} à vérifier, {6} à reprendre)\n':
    '{0} {1} file(s) ({2}: {3} pipeline(s), {4}% translated, {5} to review, {6} to rework)\n',
  'aucun journal à lire. Exemple : passerelle log2vector journaux/nginx.log --out vector/':
    'no log to read. Example: passerelle log2vector logs/nginx.log --out vector/',
  'aucun fichier .log, .txt, .out, .json ou .ndjson trouvé': 'no .log, .txt, .out, .json or .ndjson file found',
  '✗ {0} : fichier vide\n': '✗ {0}: empty file\n',
  ', {0} à vérifier': ', {0} to review',
  '{0} {1} → {2}.{3} et {4}.vrl ({5})\n': '{0} {1} → {2}.{3} and {4}.vrl ({5})\n',
  'aucun fichier à lire. Exemple : passerelle schema ddl modeles/ --out build/schema':
    'no file to read. Example: passerelle schema ddl templates/ --out build/schema',
  'schema ddl': 'schema ddl',
  '{0} table(s) → {1} et {2} ({3})\n': '{0} table(s) → {1} and {2} ({3})\n',
  'aucun fichier à lire. Exemple : passerelle schema analyzers modeles/catalogue.txt --text "Les téléviseurs d\'été"':
    'no file to read. Example: passerelle schema analyzers templates/catalog.txt --text "The running televisions"',
  'schema analyzers': 'schema analyzers',
  'ClickHouse répond {0} : {1}': 'ClickHouse answers {0}: {1}',
  '{0} table(s) décrite(s) sur {1}.\n': '{0} table(s) described on {1}.\n',
  '--timezone attend un fuseau IANA (Europe/Paris) ou un décalage en heures (+02:00), pas « {0} »':
    '--timezone expects an IANA time zone (Europe/Paris) or an offset in hours (+02:00), not “{0}”',
  'aucun export à lire. Exemple : passerelle kibana export.ndjson --out inventaire/':
    'no export to read. Example: passerelle kibana export.ndjson --out inventory/',
  'aucun fichier .ndjson trouvé': 'no .ndjson file found',
  'Inventaire Kibana — {0}': 'Kibana inventory — {0}',
  'inventaire → {0}, {1} fichier(s) SQL dans {2}\n': 'inventory → {0}, {1} SQL file(s) in {2}\n',
  '{0} objet(s) : {1} prêt(s), {2} à vérifier, {3} à reprendre{4}.\n':
    '{0} object(s): {1} ready, {2} to review, {3} to rework{4}.\n',
  ', {0} non reconnu(s)': ', {0} unrecognized',
  'aucun tableau de bord à convertir. Exemple : passerelle grafana tableau.json --index logs-* --out grafana/':
    'no dashboard to convert. Example: passerelle grafana dashboard.json --index logs-* --out grafana/',
  '--format ne s’applique pas à grafana (le résultat est un tableau de bord JSON et son rapport)':
    '--format does not apply to grafana (the result is a JSON dashboard and its report)',
  'aucun fichier .json trouvé': 'no .json file found',
  'plusieurs tableaux de bord : précisez --out DOSSIER': 'several dashboards: give --out FOLDER',
  '✗ {0} : aucune requête Elasticsearch dans ce tableau de bord\n': '✗ {0}: no Elasticsearch query in this dashboard\n',
  '{0} : {1} panneau(x), {2} prêt(s), {3} à vérifier, {4} à reprendre':
    '{0}: {1} panel(s), {2} ready, {3} to review, {4} to rework',
  'rapport → {0}, {1} fichier(s) SQL dans {2}{3}\n': 'report → {0}, {1} SQL file(s) in {2}{3}\n',
  ', export des watches dans {0}': ', export of the watches in {0}',
  '{0} watch(es) : {1} prête(s), {2} à vérifier, {3} à reprendre{4}{5}.\n':
    '{0} watch(es): {1} ready, {2} to review, {3} to rework{4}{5}.\n',
  ', {0} non reconnue(s)': ', {0} unrecognized',
  ' ; {0} de Stack Monitoring, sans objet': '; {0} from Stack Monitoring, not applicable',
  'aucune watch à lire. Exemple : passerelle watcher watches.json --out watches/ (ou passerelle watcher pull pour lire le cluster)':
    'no watch to read. Example: passerelle watcher watches.json --out watches/ (or passerelle watcher pull to read the cluster)',
  '--es s’emploie avec passerelle watcher pull': '--es is used with passerelle watcher pull',
  'passerelle watcher pull lit le cluster, pas des fichiers ({0}) : retirez-les, ou employez passerelle watcher <fichiers>':
    'passerelle watcher pull reads the cluster, not files ({0}): remove them, or use passerelle watcher <files>',
  'Elasticsearch ne répond pas sur {0} : {1}': 'Elasticsearch does not answer on {0}: {1}',
  'lecture des watches impossible : {0} ; index .watches : {1}': 'cannot read the watches: {0}; .watches index: {1}',
  'lecture des watches impossible (page {0}) : {1}{2}': 'cannot read the watches (page {0}): {1}{2}',
  ' — le compte doit avoir le privilège de cluster monitor_watcher':
    ' — the account must have the monitor_watcher cluster privilege',
  'attention : {0} watches sur le cluster, {1} lues (au-delà de {2}, la pagination de _query/watches s’arrête)\n':
    'warning: {0} watches on the cluster, {1} read (beyond {2}, the pagination of _query/watches stops)\n',
  'cluster {0} ({1}, Elasticsearch {2}), lu le {3}': 'cluster {0} ({1}, Elasticsearch {2}), read on {3}',
  '{0} watch(es) lue(s) sur {1} (Elasticsearch {2})\n': '{0} watch(es) read on {1} (Elasticsearch {2})\n',
  'aucune watch sur ce cluster\n': 'no watch on this cluster\n',
  '--preset attend otel ou otel-json, pas « {0} »': '--preset expects otel or otel-json, not “{0}”',
  'sous-commande inconnue : schema {0}': 'unknown subcommand: schema {0}',
  ' (ddl, pull ou analyzers)': ' (ddl, pull or analyzers)',
  '--convention attend otel ou ecs, pas « {0} »': '--convention expects otel or ecs, not “{0}”',
  'erreur : {0}\n': 'error: {0}\n',
  '{0} : configuration refusée (section ai_help).\n': '{0}: configuration refused (ai_help section).\n',
  '{0} : configuration lisible{1}.\n': '{0}: configuration readable{1}.\n',
  'commande inconnue : {0}\n\n{1}': 'unknown command: {0}\n\n{1}',
  // mots seuls, et textes ajoutés avec les deux langues
  '    {0} {1} — {2} processeur(s){3}{4}\n': '    {0} {1} — {2} processor(s){3}{4}\n',
  ' (disponibles : {0}{1})': ' (available: {0}{1})',
  ' ({0} introuvable)': ' ({0} not found)',
  '! orpheline': '! orphaned',
  ', appelle {0}': ', calls {0}',
  ', {0} avertissement(s)': ', {0} warning(s)',
  ', {0} jetons/s': ', {0} tokens/s',
  '--lang attend fr ou en, pas « {0} »': '--lang expects fr or en, not “{0}”',
  'ClickHouse injoignable : {0}': 'ClickHouse unreachable: {0}',
  'JSON illisible': 'unreadable JSON',
  'attention : {0}\n': 'warning: {0}\n',
  attention: 'warning',
  'ai_help.accepted[{0}] : {1}': 'ai_help.accepted[{0}]: {1}',
  connexion: 'connection:',
  'dsl2sql requetes/': 'dsl2sql queries/',
  introuvable: 'not found',
  'introuvable : {0}': 'not found: {0}',
  'passerelle : {0}\n': 'passerelle: {0}\n',
  'rapport → {0}.{md,html,csv,json}{1}\n': 'report → {0}.{md,html,csv,json}{1}\n',
  'rapport → {0}.{md,html,csv,json}\n': 'report → {0}.{md,html,csv,json}\n',
  'rapport → {0}\n': 'report → {0}\n',
  '{0} : {1}, {2} champ(s), {3} test(s){4}': '{0}: {1}, {2} field(s), {3} test(s){4}',
  '{0} analyseur(s) → {1}\n': '{0} analyzer(s) → {1}\n',
  '{0} fichier(s) {1}.\n': '{0} file(s) {1}.\n',
  '{0} {1} → {2}.clickhouse.json, {3}.rapport.md ({4})\n': '{0} {1} → {2}.clickhouse.json, {3}.rapport.md ({4})\n',
  '{0} · {1} · analyseur {2}': '{0} · {1} · analyzer {2}',
  // la ponctuation, qui diffère d’une langue à l’autre
  '✗ {0} : {1}\n': '✗ {0}: {1}\n',
  '{0} : {1} · {2} · {3}{4}': '{0}: {1} · {2} · {3}{4}',
  '{0} {1} : {2}{3}\n': '{0} {1}: {2}{3}\n',
  '  {0} {1} : {2}{3}\n': '  {0} {1}: {2}{3}\n',
  '{0} : {1} (passerelle --help)': '{0}: {1} (passerelle --help)',
  '{0} {1} · {2} ({3}) : {4}\n': '{0} {1} · {2} ({3}): {4}\n',
  '{0} : {1}\n': '{0}: {1}\n',
  // src/node/boards.js
  'Elasticsearch estime ces comptes, à {0} près (doc_count_error_upper_bound) ; ClickHouse les compte tous':
    'Elasticsearch estimates these counts, within {0} (doc_count_error_upper_bound); ClickHouse counts them all',
  'SAMPLE tire au hasard, et CATEGORIZE est approché : deux résultats ne se comparent pas ligne à ligne':
    'SAMPLE draws at random, and CATEGORIZE is approximate: two results cannot be compared row by row',
  'VALUES n’a pas d’ordre : MV_FIRST et MV_LAST rendent l’une ou l’autre de ses valeurs':
    'VALUES has no order: MV_FIRST and MV_LAST return any of its values',
  'LIMIT sans SORT : chaque moteur garde d’autres documents': 'LIMIT without SORT: each engine keeps other documents',
  'un document par entité, sans ordre : chaque moteur garde le sien':
    'one document per entity, without order: each engine keeps its own',
  // src/node/verify.js
  '/_search, POST /_query et POST /_watcher/_query/watches)':
    '/_search, POST /_query and POST /_watcher/_query/watches)',
  // src/server.js
  '--queries ne s’applique pas à --preset : la table garde la clé de l’exportateur OpenTelemetry':
    '--queries does not apply with --preset: the table keeps the key of the OpenTelemetry exporter',
  '--queries : aucun fichier .json, .txt, .es ou .ndjson trouvé':
    '--queries: no .json, .txt, .es or .ndjson file found',
  'attention : {0} : moins de deux requêtes la lisent, sa clé de tri n’en tient pas compte\n':
    'warning: {0}: fewer than two queries read it, its sorting key ignores them\n',
  'rapport sans données, à partager → {0}\n': 'data-free report, to share → {0}\n'
});
