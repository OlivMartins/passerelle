/*
 * Passerelle — textes anglais : le moteur (src/engine) : remarques, verdicts, erreurs, commentaires du SQL et des configurations, rapports.
 * La clé est le texte français étiqueté fr`…` dans le code, avec {0}, {1}… à la place des valeurs. Voir src/i18n/index.js.
 */
import { catalogue } from '../index.js';

export default catalogue({
  // src/engine/analysis.js
  'analyseur custom sans tokenizer': 'custom analyzer without a tokenizer',
  'analyseur prédéfini « {0} » : non pris en charge (langues, fingerprint…)':
    'built-in analyzer “{0}”: not supported (languages, fingerprint…)',
  'filtre elision : articles_path (fichier) non lu': 'elision filter: articles_path (file) not read',
  'filtre elision : Elasticsearch refuse un filtre défini sans articles ni articles_path':
    'elision filter: Elasticsearch refuses a filter defined without articles or articles_path',
  'fichier ou ensemble de synonymes non lu': 'synonym file or set not read',
  'synonyme de plusieurs mots non traduit': 'multi-word synonym not translated',
  'règle « a => b, c » non traduite (un mot devient plusieurs)':
    'rule “a => b, c” not translated (one word becomes several)',
  '{0} : « {1} » utilise une construction (anticipation, rétroréférence, quantificateur possessif) non reproduite':
    '{0}: “{1}” uses a construct (lookahead, backreference, possessive quantifier) that is not reproduced',
  '{0} : drapeau {1} non reproduit': '{0}: flag {1} not reproduced',
  '{0} : liste « {1} » non reproduite (seules _english_ et _none_ le sont ; donnez la liste des mots)':
    '{0}: list “{1}” not reproduced (only _english_ and _none_ are; give the list of words)',
  '{0} : « {1} » n’est ni une classe ni un caractère': '{0}: “{1}” is neither a class nor a character',
  'Le texte contient des caractères chinois, japonais ou coréens : le découpage UAX#29 d’Elasticsearch (un mot par idéogramme) n’est pas reproduit.':
    'The text contains Chinese, Japanese or Korean characters: Elasticsearch’s UAX#29 splitting (one word per ideograph) is not reproduced.',
  'tokenizer pattern': 'tokenizer pattern',
  'tokenizer {0} : min_gram et max_gram incohérents': 'tokenizer {0}: inconsistent min_gram and max_gram',
  'index.max_ngram_diff vaut 1 par défaut : Elasticsearch refuse cet analyseur sauf si le réglage est relevé.':
    'index.max_ngram_diff defaults to 1: Elasticsearch refuses this analyzer unless the setting is raised.',
  'tokenizer path_hierarchy : reverse, replacement et skip non reproduits':
    'tokenizer path_hierarchy: reverse, replacement and skip not reproduced',
  'tokenizer « {0} » non pris en charge': 'tokenizer “{0}” not supported',
  'filtre lowercase : langue spécifique non reproduite': 'lowercase filter: specific language not reproduced',
  'filtre asciifolding : preserve_original non reproduit': 'asciifolding filter: preserve_original not reproduced',
  'asciifolding : la table de Lucene compte plus d’un millier de remplacements ; sont reproduits ici les lettres accentuées (décomposition Unicode) et æ œ ß ø đ ł þ ð ı.':
    'asciifolding: Lucene’s table holds more than a thousand replacements; reproduced here are accented letters (Unicode decomposition) and æ œ ß ø đ ł þ ð ı.',
  'filtre stop': 'stop filter',
  'filtre edge_ngram : side: back non reproduit': 'edge_ngram filter: side: back not reproduced',
  'filtre pattern_replace': 'pattern_replace filter',
  'filtre synonym : fichier ou ensemble de synonymes non lu': 'synonym filter: synonym file or set not read',
  'filtre synonym : synonyme de plusieurs mots non reproduit': 'synonym filter: multi-word synonym not reproduced',
  'filtre « {0} »{1}': 'filter “{0}”{1}',
  ' : pas d’aperçu (Lucene non reproduit ici)': ': no preview (Lucene is not reproduced here)',
  ' non pris en charge': ' not supported',
  'html_strip : balises retirées et entités courantes décodées ; le traitement de Lucene (scripts, commentaires, retours à la ligne des blocs) est plus complet.':
    'html_strip: tags removed and common entities decoded; Lucene’s handling (scripts, comments, line breaks of blocks) is more complete.',
  'char_filter mapping : « {0} » n’est pas « a => b »': 'char_filter mapping: “{0}” is not “a => b”',
  'char_filter mapping : fichier non lu': 'char_filter mapping: file not read',
  'char_filter « {0} » non pris en charge': 'char_filter “{0}” not supported',
  'filtre {0}': '{0} filter',
  '{0} : « {1} » utilise une construction (anticipation, rétroréférence, quantificateur possessif) que RE2 n’a pas':
    '{0}: “{1}” uses a construct (lookahead, backreference, possessive quantifier) that RE2 does not have',
  'Analyseur non traduit': 'Analyzer not translated',
  '{0} non traduit': '{0} not translated',
  'drapeaux de l’expression non repris': 'flags of the expression not carried over',
  'mappings illisibles ou dans un fichier': 'mappings unreadable or kept in a file',
  'des clés se recouvrent : Lucene applique la plus longue en une passe, les remplacements se suivent ici':
    'some keys overlap: Lucene applies the longest one in a single pass, here the replacements run one after the other',
  'html_strip de Lucene gère aussi scripts, commentaires et entités numériques':
    'Lucene’s html_strip also handles scripts, comments and numeric entities',
  'tokenizer standard': 'tokenizer standard',
  'découpage UAX#29 approché par une expression : « a1.b » reste un mot ici, deux en Elasticsearch ; les idéogrammes ne sont pas séparés':
    'UAX#29 splitting approximated by an expression: “a1.b” stays one word here, two in Elasticsearch; ideographs are not separated',
  'max_token_length n’est pas appliqué par le plan.': 'max_token_length is not applied by the plan.',
  'tokenizer whitespace': 'tokenizer whitespace',
  'tokenizer letter': 'tokenizer letter',
  'tokenizer lowercase': 'tokenizer lowercase',
  'tokenizer keyword': 'tokenizer keyword',
  'reverse, replacement et skip non repris': 'reverse, replacement and skip not carried over',
  'délimiteur final et chemins vides : comportement de Lucene non vérifié ici':
    'trailing delimiter and empty paths: Lucene’s behavior not checked here',
  'langue spécifique non reprise': 'specific language not carried over',
  'upperUTF8 applique les correspondances multi-lettres (ß → SS) que Lucene ignore : seuls les mots avec ß ou ligatures diffèrent':
    'upperUTF8 applies the multi-letter mappings (ß → SS) that Lucene ignores: only words with ß or ligatures differ',
  'preserve_original non repris': 'preserve_original not carried over',
  'accents et æ œ ß ø đ ł þ ð ı ; la table de Lucene est plus large':
    'accents and æ œ ß ø đ ł þ ð ı; Lucene’s table is wider',
  'only_on_same_position non repris': 'only_on_same_position not carried over',
  'longueur comptée en caractères (Elasticsearch : unités UTF-16, identique hors caractères hors plan de base)':
    'length counted in characters (Elasticsearch: UTF-16 units, the same except outside the basic plane)',
  'les positions des mots retirés ne sont pas conservées (match_phrase : voir les notes)':
    'the positions of removed words are not kept (match_phrase: see the notes)',
  'side: back non repris': 'side: back not carried over',
  'drapeaux non repris': 'flags not carried over',
  'les mots sont ramenés à un terme canonique, à l’indexation comme à la recherche : mêmes résultats, mais les mots indexés ne sont pas ceux d’Elasticsearch':
    'words are reduced to a canonical term, at index time as at search time: same results, but the indexed words are not those of Elasticsearch',
  de: 'from',
  'stemmer « {0} » sans équivalent dans stem() de ClickHouse (Snowball)':
    'stemmer “{0}” has no equivalent in ClickHouse’s stem() (Snowball)',
  "stem(mot, '{0}') suit Snowball{1}{2} : certains mots n’ont pas la même racine, comparez sur vos données. Demande allow_experimental_nlp_functions = 1":
    "stem(word, '{0}') follows Snowball{1}{2}: some words do not have the same root, compare on your data. Requires allow_experimental_nlp_functions = 1",
  ' alors que le stemmer « ': ' whereas Elasticsearch’s “ ',
  ' » d’Elasticsearch est le Porter d’origine': ' ” stemmer is the original Porter',
  'filtre « {0} » non pris en charge': 'filter “{0}” not supported',
  Positions: 'Positions',
  'Les mots vides retirés laissent un trou dans les positions d’Elasticsearch ; dans la colonne de mots, un match_phrase par hasSubstr() ne les saute pas : une phrase contenant un mot vide doit être cherchée sans lui.':
    'Removed stop words leave a hole in Elasticsearch’s positions; in the words column, a match_phrase through hasSubstr() does not skip them: search for a phrase containing a stop word without that word.',
  '« {0} » est un sous-champ de « {1} » dans le mapping : il n’a pas de colonne, ses mots sont calculés depuis « {2} ».':
    '“{0}” is a subfield of “{1}” in the mapping: it has no column, its words are computed from “{2}”.',
  '# Analyseurs personnalisés : plan ClickHouse': '# Custom analyzers: ClickHouse plan',
  'Aucun analyseur personnalisé trouvé : les champs text suivent l’analyseur standard, que la traduction des requêtes reproduit déjà.':
    'No custom analyzer found: text fields follow the standard analyzer, which the query translation already reproduces.',
  prêt: 'ready',
  'à vérifier': 'to review',
  'à reprendre': 'to rework',
  '## {0} · {1} · analyseur « {2} » — {3}': '## {0} · {1} · analyzer “{2}” — {3}',
  'Aperçu de « {0} » : impossible — {1}': 'Preview of “{0}”: impossible — {1}',
  'Aperçu de « {0} » (ce qu’Elasticsearch indexerait) :': 'Preview of “{0}” (what Elasticsearch would index):',
  '(aucun mot)': '(no words)',
  'Recherche de la même phrase :': 'Searching for the same phrase:',
  '-- match (tous les mots)\n{0}': '-- match (all words)\n{0}',
  '-- match (un des mots)\n{0}': '-- match (any word)\n{0}',
  // src/engine/assist.js
  'construction Ruby non reprise : {0}': 'Ruby construct not covered: {0}',
  'chaîne non terminée': 'unterminated string',
  'interpolation non terminée': 'unterminated interpolation',
  'expression régulière non terminée': 'unterminated regular expression',
  'expression régulière interpolée': 'interpolated regular expression',
  'symbole Ruby non repris': 'Ruby symbol not covered',
  'variable d’instance ou globale non reprise (une capture $1 non plus)':
    'instance or global variable not covered (nor is a $1 capture)',
  'caractère non reconnu : {0}': 'unrecognized character: {0}',
  '« {0} » attendu': '“{0}” expected',
  'syntaxe Ruby non reprise près de « {0} »': 'Ruby syntax not covered near “{0}”',
  '« end » attendu': '“end” expected',
  'affectation à autre chose qu’une variable locale': 'assignment to something other than a local variable',
  'nom de méthode attendu': 'method name expected',
  'paramètre de bloc attendu': 'block parameter expected',
  'appel de fonction Ruby non repris : {0}(…)': 'Ruby function call not covered: {0}(…)',
  'table (hash) Ruby non reprise': 'Ruby hash not covered',
  'Ruby lève une exception (étiquette _rubyexception) quand une méthode s’applique à nil ; la proposition prend alors une valeur neutre ("" ou 0) et continue.':
    'Ruby raises an exception (_rubyexception tag) when a method is called on nil; the proposal then takes a neutral value ("" or 0) and carries on.',
  'nom de champ calculé : seul un texte fixe est repris dans event.get / event.set':
    'computed field name: only a fixed text is covered in event.get / event.set',
  'un texte, une liste ou un booléen est employé comme un nombre': 'a text, a list or a boolean is used as a number',
  'to_i sur autre chose qu’un texte ou un nombre': 'to_i on something other than a text or a number',
  'to_f sur autre chose qu’un texte ou un nombre': 'to_f on something other than a text or a number',
  'un texte ou un nombre est employé comme une liste': 'a text or a number is used as a list',
  'expression régulière sans équivalent dans VRL (anticipation, rétrospection, référence arrière ou ancre propre à Ruby)':
    'regular expression with no equivalent in VRL (lookahead, lookbehind, backreference or Ruby-only anchor)',
  'variable ou constante inconnue : {0}': 'unknown variable or constant: {0}',
  'expression régulière hors d’une comparaison (=~, match?, sub, gsub, split)':
    'regular expression outside a comparison (=~, match?, sub, gsub, split)',
  'intervalle hors d’un index': 'range outside an index',
  'expression non reprise': 'expression not covered',
  '=~ avec autre chose qu’une expression régulière littérale':
    '=~ with something other than a literal regular expression',
  'texte + autre chose qu’un texte : Ruby lève une exception':
    'text + something other than a text: Ruby raises an exception',
  '« + » entre deux champs de type inconnu : texte ou nombre ? Précisez avec .to_s ou .to_i / .to_f':
    '“+” between two fields of unknown type: text or number? Make it explicit with .to_s or .to_i / .to_f',
  '« + » entre une liste et autre chose': '“+” between a list and something else',
  'comparaison de textes non reprise': 'text comparison not covered',
  'opérateur « {0} » non repris': 'operator “{0}” not covered',
  'Division entière de Ruby : le résultat est arrondi vers le bas.':
    'Ruby integer division: the result is rounded down.',
  'division dont on ne sait pas si elle est entière ou décimale (Ruby : 7 / 2 vaut 3) : précisez avec .to_f ou .to_i':
    'division that may be integer or decimal (Ruby: 7 / 2 is 3): make it explicit with .to_f or .to_i',
  '« % » hors de deux entiers connus': '“%” outside two known integers',
  'tranche de liste non reprise': 'list slice not covered',
  'tranche dont les bornes ne sont pas des entiers littéraux': 'slice whose bounds are not literal integers',
  'Tranche de texte : nil en Ruby (null ici) quand le début dépasse la fin du texte.':
    'Text slice: nil in Ruby (null here) when the start is past the end of the text.',
  'clé d’une table calculée : seul un champ ou une variable est repris':
    'computed hash key: only a field or a variable is covered',
  'caractère d’un texte non repris (utilisez une tranche)': 'character of a text not covered (use a slice)',
  'index qui n’est pas un entier littéral': 'index that is not a literal integer',
  '{0} sans argument': '{0} without an argument',
  '{0} avec trop d’arguments': '{0} with too many arguments',
  'round avec une précision qui n’est pas un entier': 'round with a precision that is not an integer',
  '{0} avec plusieurs préfixes ou suffixes': '{0} with several prefixes or suffixes',
  'match? avec autre chose qu’une expression régulière littérale':
    'match? with something other than a literal regular expression',
  'split sans séparateur (espaces) ou avec limite': 'split without a separator (spaces) or with a limit',
  'join sur un texte': 'join on a text',
  'first(n) non repris': 'first(n) not covered',
  'last(n) non repris': 'last(n) not covered',
  '{0} avec un bloc ou une table de remplacement': '{0} with a block or a replacement table',
  '{0} dont le remplacement n’est pas un texte fixe': '{0} whose replacement is not a fixed text',
  'méthode Ruby non reprise : {0}': 'Ruby method not covered: {0}',
  'bloc sur {0} non repris': 'block on {0} not covered',
  '{0} avec {1} paramètres de bloc': '{0} with {1} block parameters',
  'le bloc de {0} doit tenir en une expression': 'the block of {0} must fit in one expression',
  'event.get attend un nom de champ': 'event.get expects a field name',
  'event.include? attend un nom de champ': 'event.include? expects a field name',
  'event.{0} employé comme une valeur': 'event.{0} used as a value',
  'event.{0} non repris': 'event.{0} not covered',
  'instruction sans effet sur l’événement (seuls event.set, remove, tag, cancel et les affectations locales sont repris)':
    'statement with no effect on the event (only event.set, remove, tag, cancel and local assignments are covered)',
  '« << » sur une variable dont le type (liste ou texte) n’est pas connu':
    '“<<” on a variable whose type (list or text) is unknown',
  'event.set attend un champ et une valeur': 'event.set expects a field and a value',
  'event.remove attend un champ': 'event.remove expects a field',
  'event.cancel : l’événement est écarté (abort), comme Logstash le fait.':
    'event.cancel: the event is dropped (abort), as Logstash does.',
  'event.tag attend un texte': 'event.tag expects a text',
  'event.tag avec un texte calculé': 'event.tag with a computed text',
  '{0} ||= sans valeur de départ': '{0} ||= without an initial value',
  '&&= non repris': '&&= not covered',
  '{0} {1} sans valeur de départ': '{0} {1} without an initial value',
  'each_with_index attend deux paramètres de bloc': 'each_with_index expects two block parameters',
  'each sans paramètre de bloc': 'each without a block parameter',
  'le filtre ne contient aucune instruction': 'the filter contains no statement',
  'filtre ruby, ligne {0}': 'ruby filter, line {0}',
  'script Painless': 'Painless script',
  '{0}# PROPOSITION À VÉRIFIER ({1}) — {2}': '{0}# PROPOSAL TO REVIEW ({1}) — {2}',
  '{0}# Elle n’est pas une traduction : à relire, puis à confirmer par « passerelle assist » sur un échantillon. Code d’origine :':
    '{0}# This is not a translation: read it, then confirm it with “passerelle assist” on a sample. Original code:',
  'The code is an Elasticsearch ingest `script` processor in Painless. `ctx` is the document: ctx.a.b is `.a.b`; ctx.remove("x") deletes a field. Loops over lists become `for_each(...) -> |_i, item| { ... }` in VRL.':
    'The code is an Elasticsearch ingest `script` processor in Painless. `ctx` is the document: ctx.a.b is `.a.b`; ctx.remove("x") deletes a field. Loops over lists become `for_each(...) -> |_i, item| { ... }` in VRL.',
  'le modèle annonce qu’il ne peut pas garder le comportement': 'the model says it cannot keep the behavior',
  'la réponse du modèle ne contient pas de bloc de code': 'the model’s answer contains no code block',
  'bloc de code vide': 'empty code block',
  'proposition trop longue pour être relue': 'proposal too long to be read',
  'proposition refusée : {0}() lit hors de l’événement': 'proposal refused: {0}() reads outside the event',
  'confirmée sur l’échantillon': 'confirmed on the sample',
  différente: 'different',
  'non concluante': 'inconclusive',
  'non rejouée': 'not replayed',
  'sans proposition': 'no proposal',
  'rien à reprendre': 'nothing to rework',
  'en erreur': 'failed',
  proposée: 'proposed',
  'Une proposition n’est pas une traduction : elle est à relire. « Confirmée » veut dire identique à la référence sur l’échantillon rejoué, pas sur toutes les données.':
    'A proposal is not a translation: it has to be read. “Confirmed” means identical to the reference on the replayed sample, not on all the data.',
  'Aucun {0} lu.': 'No {0} read.',
  '{0} confirmé{1}': '{0} confirmed',
  '{0} différent{1}': '{0} different',
  '{0} en erreur': '{0} failed',
  '{0} non concluant{1}': '{0} inconclusive',
  '{0} non rejoué{1}': '{0} not replayed',
  '{0} sans proposition': '{0} without a proposal',
  '{0} sans cas à reprendre': '{0} with nothing to rework',
  'filtres ruby de Logstash': 'Logstash ruby filters',
  'pipeline d’ingestion': 'ingest pipeline',
  '# Aide aux cas « à reprendre » — {0}': '# Help with the cases “to rework” — {0}',
  '**Daté du {0}** · Passerelle {1}': '**Dated {0}** · Passerelle {1}',
  '- Échantillon : {0}': '- Sample: {0}',
  '- Modèle local : {0}': '- Local model: {0}',
  '| État | Nombre |': '| Status | Count |',
  '## Détail par {0}': '## Details by {0}',
  '| {0}{1} | Cas | Propositions | État | Événements |': '| {0}{1} | Cases | Proposals | Status | Events |',
  '## À lire': '## Notes',
  'Source : `{0}`': 'Source: `{0}`',
  ' ({0}, **à vérifier**)': ' ({0}, **to review**)',
  'Les valeurs des données sont masquées : le rapport ne contient que des comptes et le code des propositions.':
    'Data values are masked: the report only contains counts and the code of the proposals.',
  'Ce rapport peut citer des valeurs des données comparées. Relancez avec --no-values avant de le partager hors de l’organisation.':
    'This report may quote values from the compared data. Run it again with --no-values before sharing it outside the organization.',
  '({0}, à vérifier)': '({0}, to review)',
  'Échantillon : {0}': 'Sample: {0}',
  'Modèle local : {0}': 'Local model: {0}',
  'Aide aux cas à reprendre': 'Help with the cases to rework',
  'Aide aux cas « à reprendre » — {0}': 'Help with the cases “to rework” — {0}',
  'Daté du {0} · Passerelle {1}': 'Dated {0} · Passerelle {1}',
  'Détail par {0}': 'Details by {0}',
  Propositions: 'Proposals',
  État: 'Status',
  Événements: 'Events',
  'À lire': 'Notes',
  // src/engine/base.js
  'préréglage inconnu pour {0} : {1} ({2})': 'unknown preset for {0}: {1} ({2})',
  ' ou ': ' or ',
  'fuseau {0} : ClickHouse ne connaît que les décalages en heures entières (Etc/GMT±H)':
    'time zone {0}: ClickHouse only knows whole-hour offsets (Etc/GMT±H)',
  prête: 'ready',
  'non reconnue': 'unrecognized',
  '{0} : nombre attendu, reçu {1}': '{0}: number expected, got {1}',
  '{0} : entier positif attendu, reçu {1}': '{0}: positive integer expected, got {1}',
  'motif grok trop imbriqué': 'grok pattern nested too deep',
  'motif grok inconnu : {0}': 'unknown grok pattern: {0}',
  'modificateur « {0} » de dissect ignoré ({1})': 'dissect modifier “{0}” ignored ({1})',
  '« {0} » attendu dans le script': '“{0}” expected in the script',
  'instruction « {0} » non prise en charge': 'statement “{0}” not supported',
  'expression incomplète': 'incomplete expression',
  'littéral Map non pris en charge': 'Map literal not supported',
  '« new » non pris en charge': '“new” not supported',
  'symbole inattendu « {0} »': 'unexpected symbol “{0}”',
  'nom de membre attendu': 'member name expected',
  'fin de script inattendue près de « {0} »': 'unexpected end of script near “{0}”',
  'valeur vide': 'empty value',
  'expression « {0} » inutilisable comme valeur': 'expression “{0}” cannot be used as a value',
  'paramètre params.{0} introuvable': 'parameter params.{0} not found',
  'variable inconnue « {0} »': 'unknown variable “{0}”',
  'nom de champ dynamique non pris en charge': 'dynamic field name not supported',
  'paramètre dynamique': 'dynamic parameter',
  'Le motif est converti en expression régulière RE2 et évalué par extract(). Pour un volume élevé, matérialisez la colonne à l’ingestion.':
    'The pattern is converted to an RE2 regular expression and evaluated by extract(). For large volumes, materialize the column at ingestion.',
  'accès « .{0} » non pris en charge': 'access “.{0}” not supported',
  '{0}() attend un motif littéral': '{0}() expects a literal pattern',
  'emit() imbriqué dans une expression': 'emit() nested in an expression',
  'fonction « {0}() » non prise en charge': 'function “{0}()” not supported',
  'construction de script non prise en charge': 'script construct not supported',
  'Division dans un script': 'Division in a script',
  'Le type des opérandes n’est pas connu. Entre deux entiers, Painless fait une division entière (7 / 2 = 3) alors que ClickHouse renvoie 3.5 : il faudrait intDiv(). Renseignez clickhouse.columns pour que le bon opérateur soit choisi.':
    'The type of the operands is unknown. Between two integers, Painless performs an integer division (7 / 2 = 3) while ClickHouse returns 3.5: intDiv() would be needed. Fill in clickhouse.columns so that the right operator is chosen.',
  'opérateur « {0} » non pris en charge': 'operator “{0}” not supported',
  'argument littéral attendu pour {0}()': 'literal argument expected for {0}()',
  'En SQL la présence d’une colonne est garantie par le schéma ; les valeurs absentes se testent avec isNull().':
    'In SQL the schema guarantees that a column exists; missing values are tested with isNull().',
  'unité ChronoUnit.{0} non prise en charge': 'unit ChronoUnit.{0} not supported',
  '{0}.{1}() non pris en charge': '{0}.{1}() not supported',
  'fuseau attendu (ZoneId.of)': 'time zone expected (ZoneId.of)',
  'format attendu (DateTimeFormatter.ofPattern)': 'format expected (DateTimeFormatter.ofPattern)',
  'unité de troncature non prise en charge': 'truncation unit not supported',
  'méthode « .{0}() » non prise en charge': 'method “.{0}()” not supported',
  'script trop ramifié (conditions successives) pour une expression SQL lisible':
    'script with too many branches (chained conditions) for a readable SQL expression',
  'emit() à plusieurs arguments (champ composite) non pris en charge':
    'emit() with several arguments (composite field) not supported',
  'Un champ runtime qui émet plusieurs valeurs devient un tableau dans Elasticsearch ; seule la première est gardée ici.':
    'A runtime field that emits several values becomes an array in Elasticsearch; only the first one is kept here.',
  'guillemet non fermé': 'unclosed quote',
  'intervalle non fermé': 'unclosed range',
  'expression régulière non fermée': 'unclosed regular expression',
  'requête imbriquée sur plus de {0} niveaux': 'query nested more than {0} levels deep',
  'requête query_string incomplète': 'incomplete query_string query',
  'parenthèse non fermée': 'unclosed parenthesis',
  'parenthèse fermante inattendue': 'unexpected closing parenthesis',
  'opérateur {0} inattendu': 'unexpected operator {0}',
  'parenthèse fermante en trop': 'extra closing parenthesis',
  // src/engine/batch.js
  'Ingestion › Logstash': 'Ingest › Logstash',
  'Ingestion › Elasticsearch': 'Ingest › Elasticsearch',
  'Autres › Grafana': 'Other › Grafana',
  'Autres › Watcher': 'Other › Watcher',
  'Autres › Schéma': 'Other › Schema',
  'Autres › Analyseurs': 'Other › Analyzers',
  'dossier caché ou de dépendances': 'hidden or dependency folder',
  'fichier caché': 'hidden file',
  'extension non lue dans un dossier': 'extension not read in a folder',
  'trop volumineux ({0}, {1} au plus)': 'too large ({0}, {1} at most)',
  vide: 'empty',
  fichier: 'file',
  'non reconnu': 'unrecognized',
  écarté: 'skipped',
  ', et {0} autre{1} du même genre': ', and {0} other{1} of the same kind',
  '# Lot traduit par Passerelle{0}': '# Batch translated by Passerelle{0}',
  '{0} fichier{1} : {2} prêt{3}, {4} à vérifier, {5} à reprendre, {6} non reconnu{7}, {8} écarté{9}.':
    '{0} {0:file|files}: {2} ready, {4} to review, {5} to rework, {6} unrecognized, {8} skipped.',
  'Chaque section a son dossier dans cette archive, avec ses traductions et ses remarques. Un verdict « à vérifier » ou « à reprendre » renvoie aux remarques de la section.':
    'Each section has its own folder in this archive, with its translations and its notes. A “to review” or “to rework” verdict points to the notes of the section.',
  '| Fichier | Section | Verdict | Détail |': '| File | Section | Verdict | Details |',
  '## Par cause': '## By cause',
  '| Cause | Code | Fichiers |': '| Cause | Code | Files |',
  ', et {0} autres': ', and {0} more',
  'Traduction faite dans le navigateur : aucun de ces fichiers n’a quitté le poste.':
    'Translated in the browser: none of these files left the computer.',
  // src/engine/board.js
  '(vide)': '(empty)',
  'Agrégation {0}': 'Aggregation {0}',
  'Mesures globales': 'Global metrics',
  '{0} documents absents côté CH, ex. {1}': '{0} documents missing on the CH side, e.g. {1}',
  '{0} documents absents côté CH': '{0} documents missing on the CH side',
  '{0} série{1}, {2} points, maximum {3}': '{0} {0:series|series}, {2} points, maximum {3}',
  '{0} valeurs, la plus grande : {1}': '{0} values, the largest: {1}',
  Autres: 'Other',
  'carte de chaleur, {0} lignes, maximum {1}': 'heat map, {0} rows, maximum {1}',
  '… et {0} ligne{1}': '… and {0} more {0:row|rows}',
  Valeur: 'Value',
  écart: 'difference',
  erreur: 'error',
  'non concluant': 'inconclusive',
  'non comparé': 'not compared',
  'Ce panneau n’a pas de rendu.': 'This panel has no rendering.',
  '+ {0} non dessinée{1}': '+ {0} not drawn',
  'Aucune donnée sur la période.': 'No data for this period.',
  'Pas de résultat.': 'No results.',
  exemple: 'example',
  tout: 'all',
  'valeur {0}': 'value {0}',
  'Voir {0} : {1}': 'View {0}: {1}',
  'le graphique': 'the chart',
  'les valeurs': 'the values',
  'Voir le graphique': 'View the chart',
  'Voir les valeurs': 'View the values',
  '{0} : voir la requête': '{0}: see the query',
  écarts: 'differences',
  erreurs: 'errors',
  'non concluants': 'inconclusive',
  'non comparés': 'not compared',
  'avant et après': 'before and after',
  'après migration': 'after migration',
  'Elasticsearch et ClickHouse, panneau par panneau': 'Elasticsearch and ClickHouse, panel by panel',
  'Tableaux de bord sur ClickHouse': 'Dashboards on ClickHouse',
  '{0}<br>Du {1} au {2} (UTC). Passerelle {3}, rapport du {4}.':
    '{0}<br>From {1} to {2} (UTC). Passerelle {3}, report of {4}.',
  'Heures des graphiques : {0}, le fuseau du tableau de bord.':
    'Times in the charts: {0}, the time zone of the dashboard.',
  // src/engine/dsl-params.js
  'modèle « {0} »': 'template “{0}”',
  'Les sections et inclusions Mustache décident de la forme de la requête : elles se traduisent à la main.':
    'Mustache sections and partials decide the shape of the query: they are translated by hand.',
  // src/engine/dsl-strict.js
  'La recherche vectorielle (knn) n’a pas d’équivalent automatique : écrivez-la avec une fonction de distance (L2Distance, cosineDistance) et un index vector_similarity.':
    'Vector search (knn) has no automatic equivalent: write it with a distance function (L2Distance, cosineDistance) and a vector_similarity index.',
  'Les retrievers (combinaison de recherches, RRF) n’ont pas d’équivalent en SQL.':
    'Retrievers (combined searches, RRF) have no equivalent in SQL.',
  'Le classement par fusion (rank, RRF) n’a pas d’équivalent en SQL.':
    'Rank fusion (rank, RRF) has no equivalent in SQL.',
  'Les sous-recherches combinées n’ont pas d’équivalent en SQL.': 'Combined sub-searches have no equivalent in SQL.',
  'Le seuil de score écarte des documents, mais le score de pertinence n’existe pas en SQL.':
    'The score threshold drops documents, but the relevance score does not exist in SQL.',
  'Elasticsearch s’arrête après N documents par shard : le résultat dépend de la répartition, ClickHouse lit tout.':
    'Elasticsearch stops after N documents per shard: the result depends on how they are distributed, ClickHouse reads everything.',
  'Les suggestions (correction orthographique, complétion) n’ont pas d’équivalent en SQL.':
    'Suggestions (spelling correction, completion) have no equivalent in SQL.',
  'Le découpage en tranches (slice) d’un parcours parallèle est à réécrire, par exemple avec cityHash64(clé) % N.':
    'Splitting a parallel scan into slices (slice) has to be rewritten, for example with cityHash64(key) % N.',
  'Les extensions de plugin (ext) n’ont pas d’équivalent.': 'Plugin extensions (ext) have no equivalent.',
  'paramètre « {0} » ({1})': 'parameter “{0}” ({1})',
  'Paramètre inconnu : Elasticsearch le refuserait s’il ne le connaît pas, et la traduction ne l’applique pas. Corrigez son nom ou retirez-le.':
    'Unknown parameter: Elasticsearch would refuse it if it does not know it, and the translation does not apply it. Fix its name or remove it.',
  'option « {0} » ({1})': 'option “{0}” ({1})',
  'L’option {0} change le résultat et n’est pas traduite.': 'Option {0} changes the result and is not translated.',
  'L’option {0} n’est pas appliquée : vérifiez que le résultat n’en dépend pas.':
    'Option {0} is not applied: check that the result does not depend on it.',
  '{0} : une clause est un objet, pas {1}': '{0}: a clause is an object, not {1}',
  '{0} : une clause par objet, trouvé {1}': '{0}: one clause per object, found {1}',
  '{0} : clause vide': '{0}: empty clause',
  '{0} dans {1}': '{0} in {1}',
  '{0} : un objet est attendu, pas {1}': '{0}: an object is expected, not {1}',
  '{0} : clé « {1} » inconnue (must, filter, should, must_not, minimum_should_match)':
    '{0}: unknown key “{1}” (must, filter, should, must_not, minimum_should_match)',
  '{0} : un seul champ par clause, trouvé {1}': '{0}: a single field per clause, found {1}',
  '{0}, champ {1}': '{0}, field {1}',
  '{0} : les bornes de {1} s’écrivent dans un objet': '{0}: the bounds of {1} are written in an object',
  '{0} : un objet est attendu': '{0}: an object is expected',
  '{0} : définition d’agrégation attendue': '{0}: aggregation definition expected',
  '{0} : deux types d’agrégation ({1})': '{0}: two aggregation types ({1})',
  '{0} : type d’agrégation absent': '{0}: missing aggregation type',
  '{0} : aggs et aggregations ensemble': '{0}: aggs and aggregations together',
  '{0}.sources.{1} : un type de source attendu': '{0}.sources.{1}: a source type is expected',
  'source {0} de {1}': 'source {0} of {1}',
  'objet sauvegardé Kibana ({0}), pas une requête de recherche. Importez l’export .ndjson dans l’inventaire Kibana (passerelle kibana), ou copiez la requête depuis Inspect > Request dans Kibana':
    'Kibana saved object ({0}), not a search query. Import the .ndjson export into the Kibana inventory (passerelle kibana), or copy the query from Inspect > Request in Kibana',
  'requête Kibana en {0} (searchSource), pas une requête DSL. Importez l’export .ndjson dans l’inventaire Kibana (passerelle kibana), ou copiez la requête depuis Inspect > Request dans Kibana':
    'Kibana query in {0} (searchSource), not a DSL query. Import the .ndjson export into the Kibana inventory (passerelle kibana), or copy the query from Inspect > Request in Kibana',
  'option « {0} »': 'option “{0}”',
  'clé « {0} » inconnue dans le corps de la recherche': 'unknown key “{0}” in the search body',
  'aggs et aggregations ensemble': 'aggs and aggregations together',
  'option « inner_hits » de collapse': '“inner_hits” option of collapse',
  'Les documents internes de chaque groupe ne sont pas reproduits : un seul document par valeur.':
    'The inner documents of each group are not reproduced: a single document per value.',
  'sort : un champ, un objet ou une liste est attendu, pas {0}':
    'sort: a field, an object or a list is expected, not {0}',
  'runtime_mappings : un objet est attendu, avec une définition par champ':
    'runtime_mappings: an object is expected, with one definition per field',
  '{0}{1} : à reprendre': '{0}{1}: to rework',
  'Passerelle : {0} à reprendre': 'Passerelle: {0} to rework',
  '{0}{1} non appliquée': '{0}{1} not applied',
  'Options sans effet sur le résultat': 'Options with no effect on the result',
  '{0} : ignorées, elles ne changent ni les documents renvoyés ni les agrégats.':
    '{0}: ignored, they change neither the returned documents nor the aggregates.',
  // src/engine/dsl.js
  année: 'year',
  années: 'years',
  mois: 'month',
  semaine: 'week',
  semaines: 'weeks',
  jour: 'day',
  jours: 'days',
  heure: 'hour',
  heures: 'hours',
  minutes: 'minutes',
  secondes: 'seconds',
  'date en epoch millis': 'date in epoch millis',
  'la dernière {0}': 'the last {0}',
  'le dernier {0}': 'the last {0}',
  'les {0} dernières {1}': 'the last {0} {1}',
  'les {0} derniers {1}': 'the last {0} {1}',
  'Attribut converti en nombre dans un script': 'Attribute converted to a number in a script',
  'Le script traite comme un nombre un attribut dont le type n’est pas déclaré : la valeur est convertie à la lecture (NULL si elle ne s’y prête pas). Déclarez-le dans clickhouse.attribute_types pour une conversion exacte, entière ou décimale.':
    'The script treats as a number an attribute whose type is not declared: the value is converted on read (NULL if it does not fit). Declare it in clickhouse.attribute_types for an exact conversion, integer or decimal.',
  'Attribut {0} converti en {1}': 'Attribute {0} converted to {1}',
  nombre: 'number',
  '{0} range ses valeurs en chaînes et le type de « {1} » n’est pas déclaré : la valeur est convertie à la lecture (NULL si elle ne s’y prête pas). Déclarez-le dans clickhouse.attribute_types pour une conversion exacte, ou typez le chemin de la colonne JSON.':
    '{0} stores its values as strings and the type of “{1}” is not declared: the value is converted on read (NULL if it does not fit). Declare it in clickhouse.attribute_types for an exact conversion, or type the path in the JSON column.',
  'Adresse IP supposée ({0})': 'IP address assumed ({0})',
  'La valeur est lue comme une adresse ou un réseau, ce que fait Elasticsearch sur un champ « ip ». Sur un champ « keyword », il comparerait le texte. Ajoutez le mapping de l’index, ou déclarez la colonne en IPv4 ou IPv6 dans clickhouse.columns.':
    'The value is read as an address or a network, which is what Elasticsearch does on an “ip” field. On a “keyword” field, it would compare the text. Add the mapping of the index, or declare the column as IPv4 or IPv6 in clickhouse.columns.',
  'Suffixe .keyword retiré': '.keyword suffix removed',
  '« {0} » devient « {1} » : ClickHouse stocke la valeur brute, sans sous-champ analysé.':
    '“{0}” becomes “{1}”: ClickHouse stores the raw value, without an analyzed subfield.',
  'Attributs lus dans {0}': 'Attributes read from {0}',
  'Les champs sans colonne propre sont lus dans la Map {0} : une clé absente y vaut la chaîne vide, l’existence se teste donc par mapContains(). Les valeurs y sont des chaînes ; celles dont le type est déclaré dans clickhouse.attribute_types sont converties à la lecture.':
    'Fields without a column of their own are read from the Map {0}: a missing key is the empty string there, so existence is tested with mapContains(). Values are strings; those whose type is declared in clickhouse.attribute_types are converted on read.',
  'Les champs sans colonne propre sont lus dans la colonne JSON {0}. Un chemin typé y garde son type ; un chemin dynamique est lu comme une chaîne, ou converti vers le type déclaré dans clickhouse.attribute_types.':
    'Fields without a column of their own are read from the JSON column {0}. A typed path keeps its type; a dynamic path is read as a string, or converted to the type declared in clickhouse.attribute_types.',
  'Champ _id': '_id field',
  'Elasticsearch génère _id ; dans ClickHouse il faut une colonne équivalente (par ex. un UUID ou un identifiant métier).':
    'Elasticsearch generates _id; ClickHouse needs an equivalent column (for example a UUID or a business identifier).',
  '{0} : à reprendre ({1})': '{0}: to rework ({1})',
  'Filtre sur « {0} » remonté aux colonnes': 'Filter on “{0}” moved up to the columns',
  'Le champ runtime « {0} » classe les lignes selon des conditions simples. Le filtre sur sa valeur est réécrit avec ces conditions : ClickHouse n’a plus à calculer le champ pour chaque ligne, et peut s’appuyer sur la clé de tri et les index des colonnes sources.':
    'The runtime field “{0}” sorts rows into classes with simple conditions. The filter on its value is rewritten with those conditions: ClickHouse no longer has to compute the field for each row, and can rely on the sorting key and the indexes of the source columns.',
  '{0} contient l’un de {1} motifs': '{0} contains one of {1} patterns',
  'Liste de motifs → multiSearchAny': 'List of patterns → multiSearchAny',
  'Les motifs *texte* sur un même champ sont cherchés en une passe par multiSearchAny, plutôt que par une suite de LIKE.':
    '*text* patterns on the same field are searched in one pass by multiSearchAny, rather than by a series of LIKE.',
  'pas ': 'not ',
  'Clauses should ignorées': 'should clauses ignored',
  'À côté de must/filter, les clauses should ne font que moduler le score de pertinence, qui n’existe pas en SQL.':
    'Next to must/filter, should clauses only adjust the relevance score, which does not exist in SQL.',
  'l’une de {0} conditions': 'one of {0} conditions',
  'au moins {0} parmi : {1}': 'at least {0} of: {1}',
  'la période du tableau de bord': 'the time range of the dashboard',
  'calcul de date avec le format {0} : à traduire à la main ({1})':
    'date math with the {0} format: to translate by hand ({1})',
  'borne {0} avec le format {1} : l’arrondi au mois ou à l’année est à traduire à la main':
    'bound {0} with the {1} format: rounding to the month or the year is to be translated by hand',
  'date en epoch secondes': 'date in epoch seconds',
  'expression de date non reconnue pour {0} : {1}': 'unrecognized date expression for {0}: {1}',
  ' et ': ' and ',
  'plusieurs formats de date ({0}) : à traduire à la main': 'several date formats ({0}): to translate by hand',
  '{0} commence par « {1} »': '{0} starts with “{1}”',
  'Recherche plein texte par tokens': 'Full-text search by tokens',
  'Chaque mot est cherché par hasToken() dans la colonne mise en minuscules, ce qu’un index text sait exploiter. Un mot simple trouve aussi ses occurrences collées à un autre par « _ », « . » ou une apostrophe (user dans user_id), ce qu’Elasticsearch ne fait pas. Pour une équivalence stricte, clickhouse.text_match: strict ajoute à chaque mot une vérification par expression régulière.':
    'Each word is searched by hasToken() in the lowercased column, which a text index can use. A plain word also matches where it is joined to another one by “_”, “.” or an apostrophe (user in user_id), which Elasticsearch does not do. For strict equivalence, clickhouse.text_match: strict adds a regular expression check to each word.',
  '{0} contient « {1} »': '{0} contains “{1}”',
  'Proximité (slop {0}) sur {1}': 'Proximity (slop {0}) on {1}',
  'Les mots sont cherchés dans l’ordre, avec au plus ': 'Words are searched in order, with at most ',
  ' mots entre deux. Elasticsearch trouve aussi les mots inversés et répartit le slop sur toute la phrase.':
    ' words in between. Elasticsearch also finds swapped words and spreads the slop over the whole phrase.',
  '{0} contient « {1}… »': '{0} contains “{1}…”',
  'clause {0} masquée pour l’évaluation d’AI help': 'clause {0} masked for the AI help evaluation',
  'terms lookup': 'terms lookup',
  'La recherche de termes dans un autre index demande une sous-requête ClickHouse (IN (SELECT …)) écrite à la main.':
    'Looking up terms in another index requires a ClickHouse subquery (IN (SELECT …)) written by hand.',
  '{0} renseigné': '{0} is set',
  'exists sur {0}': 'exists on {0}',
  'La colonne n’est pas Nullable : un champ absent y prend la valeur par défaut et ne se distingue plus d’un champ renseigné, la condition est donc toujours vraie. Si la chaîne vide représente l’absence, activez clickhouse.empty_as_missing.':
    'The column is not Nullable: a missing field takes the default value there and can no longer be told from a field that is set, so the condition is always true. If the empty string stands for absence, enable clickhouse.empty_as_missing.',
  'Syntaxe regexp Lucene': 'Lucene regexp syntax',
  'Les opérateurs Lucene & ~ <n-m> n’existent pas en RE2 : vérifiez l’expression.':
    'The Lucene operators & ~ <n-m> do not exist in RE2: check the expression.',
  'regexp insensible à la casse': 'case-insensitive regexp',
  'ClickHouse replie la casse des lettres accentuées du motif. Elasticsearch le fait selon sa version : oui en 9.5, non en 7.17 et 8.19, où « É » ne trouve pas « é ».':
    'ClickHouse folds the case of accented letters in the pattern. Elasticsearch does so depending on its version: yes in 9.5, no in 7.17 and 8.19, where “É” does not match “é”.',
  '{0} correspond à /{1}/': '{0} matches /{1}/',
  'fuzzy → distance d’édition': 'fuzzy → edit distance',
  'Distance calculée à la volée (editDistanceUTF8 et damerauLevenshteinDistance) : coûteux sur de gros volumes, à combiner avec un filtre sélectif. L’inversion de deux lettres accentuées compte pour deux modifications, pour une seule chez Elasticsearch. max_expansions est sans objet : tous les termes proches sont trouvés.':
    'Distance computed on the fly (editDistanceUTF8 and damerauLevenshteinDistance): expensive on large volumes, combine it with a selective filter. Swapping two accented letters counts as two edits, only one in Elasticsearch. max_expansions does not apply: every close term is found.',
  'Champs à motif': 'Fields given by a pattern',
  'Les noms de champs avec * sont remplacés par les champs texte de la configuration.':
    'Field names with * are replaced by the text fields of the configuration.',
  '{0} — requête : {1}': '{0} — query: {1}',
  'la recherche « {0} » est satisfaite': 'the search “{0}” is satisfied',
  'Requête nested ({0})': 'nested query ({0})',
  'Les objets nested deviennent des colonnes Array ou Nested : remplacez la condition à plat par arrayExists((x, y) -> …, col.x, col.y) pour garder la corrélation entre sous-champs.':
    'Nested objects become Array or Nested columns: replace the flat condition with arrayExists((x, y) -> …, col.x, col.y) to keep the correlation between subfields.',
  '{0} : score ignoré': '{0}: score ignored',
  'Le calcul de score n’a pas d’équivalent : seule la requête filtrante est conservée.':
    'Score computation has no equivalent: only the filtering query is kept.',
  'boosting : partie négative ignorée': 'boosting: negative part ignored',
  'La partie negative ne fait que baisser le score ; seule la partie positive filtre.':
    'The negative part only lowers the score; only the positive part filters.',
  'condition scriptée': 'scripted condition',
  'script de requête': 'query script',
  '« {0} » est un attribut ({1}) : une position n’y est pas un Point ClickHouse. Rangez-la dans une colonne Point (lon, lat) ou dans deux colonnes, et adaptez la requête.':
    '“{0}” is an attribute ({1}): a position is not a ClickHouse Point there. Store it in a Point column (lon, lat) or in two columns, and adapt the query.',
  'Suppose une colonne Point (lon, lat) « {0} ». Adaptez si la position est stockée en deux colonnes.':
    'Assumes a Point column (lon, lat) “{0}”. Adapt it if the position is stored in two columns.',
  '{0} à moins de {1}': '{0} within {1}',
  'La clause « {0} » n’a pas d’équivalent automatique en SQL.': 'The “{0}” clause has no automatic equivalent in SQL.',
  'geo_distance : distance illisible {0} (unités : {1})': 'geo_distance: unreadable distance {0} (units: {1})',
  'nombre de valeurs': 'number of values',
  'nombre distinct': 'distinct count',
  'statistiques étendues': 'extended statistics',
  'rangs centiles': 'percentile ranks',
  'moyenne pondérée': 'weighted average',
  'dernière valeur': 'last value',
  '{0} de {1}': '{0} of {1}',
  'uniq() est approximatif comme HyperLogLog d’Elasticsearch (erreur < 2 %). Utilisez uniqExact() pour un compte exact, plus coûteux en mémoire.':
    'uniq() is approximate, like Elasticsearch’s HyperLogLog (error < 2%). Use uniqExact() for an exact count, which takes more memory.',
  'Même algorithme (t-digest) qu’Elasticsearch : résultats comparables. Le résultat est un tableau dans l’ordre des percentiles demandés.':
    'Same algorithm (t-digest) as Elasticsearch: comparable results. The result is an array in the order of the requested percentiles.',
  'top_metrics : un seul tri attendu, {0} reçus (Elasticsearch le refuse aussi)':
    'top_metrics: a single sort is expected, got {0} (Elasticsearch refuses it too)',
  'top_metrics : tri sur {0}, qui n’est ni un nombre ni une date (Elasticsearch le refuse aussi)':
    'top_metrics: sort on {0}, which is neither a number nor a date (Elasticsearch refuses it too)',
  'rate ne se calcule que sous un date_histogram (Elasticsearch le refuse ailleurs)':
    'rate is only computed under a date_histogram (Elasticsearch refuses it elsewhere)',
  'rate : unité inconnue « {0} » (second, minute, hour, day, week, month, quarter, year)':
    'rate: unknown unit “{0}” (second, minute, hour, day, week, month, quarter, year)',
  'rate : l’unité {0} demande un date_histogram au mois, au trimestre ou à l’année (Elasticsearch le refuse sinon)':
    'rate: the unit {0} requires a date_histogram by month, quarter or year (Elasticsearch refuses it otherwise)',
  'rate : mode inconnu « {0} » (sum ou value_count)': 'rate: unknown mode “{0}” (sum or value_count)',
  ' de {0}': ' of {0}',
  ' de documents': ' of documents',
  ' par {0}': ' per {0}',
  'boxplot « {0} » : cinq valeurs': 'boxplot “{0}”: five values',
  'La colonne donne [minimum, q1, médiane, q3, maximum]. Les moustaches lower et upper d’Elasticsearch n’y sont pas : elles se déduisent de q1 et q3 (1,5 fois leur écart).':
    'The column gives [minimum, q1, median, q3, maximum]. Elasticsearch’s lower and upper whiskers are not included: they derive from q1 and q3 (1.5 times their difference).',
  'agrégation {0}': 'aggregation {0}',
  '« {0} » ({1}) n’a pas d’équivalent automatique.': '“{0}” ({1}) has no automatic equivalent.',
  'chemin « {0} » : « {1} » n’est pas une sous-agrégation de « {2} »':
    'path “{0}”: “{1}” is not a sub-aggregation of “{2}”',
  'chemin « {0} » : « {1} » ({2}) ne se traverse pas, seulement les regroupements à un seul groupe (filter, missing, nested…)':
    'path “{0}”: “{1}” ({2}) cannot be traversed, only single-bucket aggregations can (filter, missing, nested…)',
  'chemin « {0} » : « {1} » ne se lit que par son nombre de documents':
    'path “{0}”: “{1}” can only be read through its document count',
  'chemin « {0} » : la mesure {1} se lit par l’une de ses valeurs (nom.clé)':
    'path “{0}”: metric {1} is read through one of its values (name.key)',
  'Groupes sans valeur en tête du tri ({0})': 'Groups without a value sorted first ({0})',
  'sens de tri inconnu pour {0} : {1}': 'unknown sort direction for {0}: {1}',
  'valeurs rares de {0}': 'rare values of {0}',
  'Les valeurs sans document ne peuvent pas apparaître via GROUP BY : il faudrait une jointure avec la liste des valeurs attendues.':
    'Values without documents cannot appear through GROUP BY: a join with the list of expected values would be needed.',
  '{0} approximé': '{0} approximated',
  'Le score de significativité n’est pas calculé : regroupement simple par fréquence.':
    'The significance score is not computed: plain grouping by frequency.',
  'par {0} ({1} premiers)': 'by {0} (top {1})',
  'L’intervalle automatique ({0} tranches) est fixé à l’heure : ajustez selon la période.':
    'The automatic interval ({0} buckets) is set to one hour: adjust it to the time range.',
  'intervalle calendaire inconnu : {0} (minute, hour, day, week, month, quarter, year ou 1m, 1h, 1d, 1w, 1M, 1q, 1y)':
    'unknown calendar interval: {0} (minute, hour, day, week, month, quarter, year or 1m, 1h, 1d, 1w, 1M, 1q, 1y)',
  'par intervalle du tableau de bord': 'by the interval of the dashboard',
  'par {0}': 'by {0}',
  'intervalle fixe inconnu : {0} (unités ms, s, m, h, d)': 'unknown fixed interval: {0} (units ms, s, m, h, d)',
  'par tranche de {0} {1}': 'in buckets of {0} {1}',
  'offset inconnu : {0}': 'unknown offset: {0}',
  'par tranches de {0} sur {1}': 'in buckets of {0} on {1}',
  'ip_range : « {0} » n’est pas un réseau (adresse/préfixe)': 'ip_range: “{0}” is not a network (address/prefix)',
  'Clé de plage de dates': 'Date range key',
  'Sans « key », Elasticsearch nomme une plage d’après ses bornes mises au format du champ. La traduction reprend les bornes telles qu’écrites : donnez une clé explicite à chaque plage pour garder le même nom.':
    'Without a “key”, Elasticsearch names a range after its bounds, written in the format of the field. The translation keeps the bounds as written: give each range an explicit key to keep the same name.',
  'par plages de {0}': 'by ranges of {0}',
  'par filtres ({0})': 'by filters ({0})',
  'sous-ensemble « {0} »': 'subset “{0}”',
  'missing sur {0}': 'missing on {0}',
  'La colonne n’est pas Nullable : un champ absent y prend la valeur par défaut, isNull() n’est donc jamais vrai. Si la chaîne vide représente l’absence, activez clickhouse.empty_as_missing.':
    'The column is not Nullable: a missing field takes the default value there, so isNull() is never true. If the empty string stands for absence, enable clickhouse.empty_as_missing.',
  '{0} absent': '{0} missing',
  'Agrégation global': 'Global aggregation',
  'Cette branche ignore le filtre de la requête principale, comme dans Elasticsearch.':
    'This branch ignores the filter of the main query, as in Elasticsearch.',
  '{0} ignoré': '{0} ignored',
  'Pour échantillonner, ajoutez SAMPLE 0.1 si la table déclare une clé d’échantillonnage (SAMPLE BY).':
    'To sample, add SAMPLE 0.1 if the table declares a sampling key (SAMPLE BY).',
  'Les objets nested deviennent des tableaux : utilisez ARRAY JOIN sur la colonne concernée pour agréger par élément.':
    'Nested objects become arrays: use ARRAY JOIN on the column to aggregate per element.',
  'composite : after ignoré': 'composite: after ignored',
  'En mode stream (clickhouse.composite_mode), la requête renvoie tous les groupes d’un coup : le client ne doit plus boucler sur after_key.':
    'In stream mode (clickhouse.composite_mode), the query returns all the groups at once: the client no longer has to loop on after_key.',
  'composite → export en une requête': 'composite → export in one query',
  'La pagination composite existe parce qu’Elasticsearch ne renvoie pas un nombre illimité de groupes. ClickHouse les diffuse en flux : une seule lecture de la table au lieu d’une par page. Pour un très grand nombre de groupes, fixez max_bytes_before_external_group_by afin que l’agrégation déborde sur disque.':
    'Composite pagination exists because Elasticsearch does not return an unlimited number of groups. ClickHouse streams them: a single read of the table instead of one per page. For a very large number of groups, set max_bytes_before_external_group_by so that the aggregation spills to disk.',
  'composite → pagination par curseur': 'composite → cursor pagination',
  'La page suivante se lit en passant les dernières clés dans after. Le curseur est une condition WHERE écrite clé par clé, que ClickHouse peut confronter à la clé de tri de la table (une comparaison de tuples ne le permet pas).':
    'The next page is read by passing the last keys in after. The cursor is a WHERE condition written key by key, which ClickHouse can match against the sorting key of the table (a tuple comparison does not allow it).',
  'composite : une lecture par page': 'composite: one read per page',
  'Chaque page relit et regroupe les lignes situées après le curseur. Pour parcourir tous les groupes, clickhouse.composite_mode: stream produit une seule requête sans pagination. Si les sources suivent l’ordre de la clé de tri de la table, le curseur écarte d’emblée les blocs déjà parcourus, et optimize_aggregation_in_order = 1 laisse ClickHouse regrouper au fil de la lecture.':
    'Each page reads and groups again the rows located after the cursor. To go through all the groups, clickhouse.composite_mode: stream produces a single query without pagination. If the sources follow the order of the table’s sorting key, the cursor skips the blocks already read, and optimize_aggregation_in_order = 1 lets ClickHouse group as it reads.',
  'tri sur « {0} » : Elasticsearch le refuse dans un tri (HTTP 400). Le nombre de documents d’un filtre s’y écrit « {1} » ou « {2}.doc_count » ; « _count » ne s’écrit que dans un pipeline.':
    'sort on “{0}”: Elasticsearch refuses it in a sort (HTTP 400). The document count of a filter is written “{1}” or “{2}.doc_count” there; “_count” is only valid in a pipeline.',
  'Filtre « {0} » fusionné': 'Filter “{0}” merged',
  'Plutôt qu’une requête de plus, le sous-filtre est calculé dans la même passe grâce aux combinateurs -If (countIf, avgIf…).':
    'Instead of one more query, the sub-filter is computed in the same pass thanks to the -If combinators (countIf, avgIf…).',
  'bucket_selector « {0} » → {1}': 'bucket_selector “{0}” → {1}',
  'Le filtrage des groupes se fait côté serveur, sans transférer les groupes écartés.':
    'Groups are filtered on the server, without transferring the ones left out.',
  'Groupes « {0} » par agrégation conditionnelle': 'Groups “{0}” by conditional aggregation',
  'Chaque plage ou filtre est compté par un countIf dans une seule lecture de la table, sans rien construire pour chaque ligne. ARRAY JOIN déplie ensuite le résultat en une ligne par groupe, groupes vides compris, comme le fait Elasticsearch.':
    'Each range or filter is counted by a countIf in a single read of the table, without building anything per row. ARRAY JOIN then unfolds the result into one row per group, empty groups included, as Elasticsearch does.',
  'pipeline sans clé d’ordre': 'pipeline without an ordering key',
  '{0} : moyenne simple': '{0}: simple average',
  'Les moyennes pondérées (linéaire, ewma, holt) sont remplacées par une moyenne simple sur la fenêtre.':
    'Weighted averages (linear, ewma, holt) are replaced by a simple average over the window.',
  '« {0} » n’a pas d’équivalent automatique.': '“{0}” has no automatic equivalent.',
  'Tranches vides comblées (WITH FILL)': 'Empty buckets filled (WITH FILL)',
  'Comme un histogramme avec min_doc_count: 0, les intervalles sans document sont générés par ClickHouse au lieu d’être comblés côté client. Avec extended_bounds, la série est étendue jusqu’aux bornes demandées.':
    'As in a histogram with min_doc_count: 0, intervals without documents are generated by ClickHouse instead of being filled in by the client. With extended_bounds, the series is extended to the requested bounds.',
  'Tranches vides non comblées ({0})': 'Empty buckets not filled ({0})',
  'Avec un pipeline d’agrégation, les tranches sans document ne sont pas ajoutées : le calcul porte sur les tranches présentes, alors qu’Elasticsearch compte aussi les tranches vides.':
    'With a pipeline aggregation, buckets without documents are not added: the computation covers the buckets that exist, while Elasticsearch also counts the empty ones.',
  'Top N, puis pipeline ({0})': 'Top N, then pipeline ({0})',
  'Elasticsearch retient d’abord les {0} premiers groupes, et n’applique bucket_selector et bucket_sort qu’à eux. D’où la sous-requête.':
    'Elasticsearch first keeps the top {0} groups, and applies bucket_selector and bucket_sort only to them. Hence the subquery.',
  'Une agrégation global ne peut être définie qu’au premier niveau des agrégations.':
    'A global aggregation can only be defined at the top level of the aggregations.',
  'Top hits {0} › {1}': 'Top hits {0} › {1}',
  'top_hits « {0} » → LIMIT n BY': 'top_hits “{0}” → LIMIT n BY',
  'LIMIT n BY renvoie les n meilleurs documents de chaque groupe. Une première lecture, limitée aux colonnes de regroupement et de tri, choisit les lignes ; les autres colonnes ne sont lues que pour elles. Les groupes sortent par clé : leur classement est celui de la requête du regroupement.':
    'LIMIT n BY returns the n best documents of each group. A first read, limited to the grouping and sorting columns, chooses the rows; the other columns are only read for those. Groups come out by key: their ranking is the one of the grouping query.',
  'LIMIT n BY renvoie les n meilleurs documents de chaque groupe. Les groupes sortent par clé : leur classement est celui de la requête du regroupement.':
    'LIMIT n BY returns the n best documents of each group. Groups come out by key: their ranking is the one of the grouping query.',
  'buckets_path « {0} » ne mène pas à un regroupement traduit du premier niveau.':
    'buckets_path “{0}” does not lead to a translated top-level grouping.',
  'Pipeline {0}': 'Pipeline {0}',
  'Motif de champs → COLUMNS()': 'Field pattern → COLUMNS()',
  "COLUMNS('regex') sélectionne dynamiquement les colonnes dont le nom correspond.":
    "COLUMNS('regex') dynamically selects the columns whose name matches.",
  'SELECT * sur une base colonnaire': 'SELECT * on a columnar database',
  'ClickHouse lit chaque colonne séparément : listez uniquement les champs utiles dans _source pour réduire fortement les lectures disque.':
    'ClickHouse reads each column separately: list only the useful fields in _source to cut disk reads sharply.',
  'Tri par _score ignoré': 'Sort by _score ignored',
  'Pas de score de pertinence en SQL.': 'There is no relevance score in SQL.',
  'tri scripté': 'scripted sort',
  'tri _geo_distance': '_geo_distance sort',
  'mode de tri inconnu pour {0} : {1}': 'unknown sort mode for {0}: {1}',
  'Tri sur l’attribut {0}': 'Sort on attribute {0}',
  'Son type n’est pas déclaré : les valeurs sont triées comme des chaînes (« 100 » avant « 99 »). Déclarez-le dans clickhouse.attribute_types si c’est un nombre ou une date.':
    'Its type is not declared: values are sorted as strings (“100” before “99”). Declare it in clickhouse.attribute_types if it is a number or a date.',
  'Tri par défaut': 'Default sort',
  'Sans tri explicite, Elasticsearch classe par pertinence. Ici : {0} décroissant, le plus proche d’un usage « logs récents ».':
    'Without an explicit sort, Elasticsearch ranks by relevance. Here: {0} descending, the closest to a “recent logs” use.',
  'Un seul document par valeur de {0}, en une passe (inner_hits non repris).':
    'A single document per value of {0}, in one pass (inner_hits not carried over).',
  'Pas d’équivalent exact ; max_rows_to_read peut borner le volume lu (la requête échoue alors au lieu de tronquer).':
    'No exact equivalent; max_rows_to_read can cap the volume read (the query then fails instead of truncating).',
  'highlight ignoré': 'highlight ignored',
  'La mise en évidence se fait côté application en SQL.': 'With SQL, highlighting is done by the application.',
  ' triés par {0}': ' sorted by {0}',
  ' (décroissant)': ' (descending)',
  ', un par {0}': ', one per {0}',
  'Index sans correspondance': 'Index without a mapping',
  '« {0} » n’a pas de table associée dans la configuration : {1} est utilisée par défaut.':
    '“{0}” has no table in the configuration: {1} is used by default.',
  'garde les documents où {0}': 'keeps the documents where {0}',
  'écarte {0}': 'leaves out {0}',
  'puis regroupe': 'then groups',
  ', puis ': ', then ',
  ', avec {0}': ', with {0}',
  'puis calcule': 'then computes',
  'et ': 'and ',
  'Sur {0}, renvoie tous les documents.': 'Over {0}, returns all the documents.',
  'Renvoie tous les documents.': 'Returns all the documents.',
  'Sur {0}, {1}': 'Over {0}, {1}',
  'Requête trop imbriquée pour être traduite.': 'Query nested too deep to be translated.',
  'La requête doit être un objet JSON.': 'The query must be a JSON object.',
  'Requête refusée : imbriquée sur plus de {0} niveaux.': 'Query refused: nested more than {0} levels deep.',
  'Requête refusée, comme Elasticsearch la refuserait : {0}{1}.':
    'Query refused, as Elasticsearch would refuse it: {0}{1}.',
  ' (et {0} autre{1} erreur{2})': ' (and {0} more {0:error|errors})',
  'La valeur n’est connue qu’à l’exécution, mais cet emplacement (recherche plein texte, intervalle, taille…) demande une valeur fixée à la traduction.':
    'The value is only known at run time, but this place (full-text search, interval, size…) requires a value fixed at translation time.',
  'Champ runtime « {0} » sans script': 'Runtime field “{0}” without a script',
  'Il masque simplement un champ existant : la colonne est lue directement.':
    'It simply hides an existing field: the column is read directly.',
  'Champ runtime « {0} » non traduit': 'Runtime field “{0}” not translated',
  'Painless : {0}.': 'Painless: {0}.',
  'champ runtime {0}': 'runtime field {0}',
  'Requête non analysable : {0}': 'Query cannot be parsed: {0}',
  Comptage: 'Document count',
  'compte les documents': 'counts the documents',
  'Appliqué uniquement à la liste des documents, pas aux agrégations, comme dans Elasticsearch.':
    'Applied only to the list of documents, not to the aggregations, as in Elasticsearch.',
  'size absent': 'size missing',
  'Elasticsearch renvoie aussi 10 documents par défaut. Ajoutez "size": 0 pour ne garder que les agrégations.':
    'Elasticsearch also returns 10 documents by default. Add "size": 0 to keep only the aggregations.',
  'Total (track_total_hits)': 'Total (track_total_hits)',
  'Traduction impossible : {0}': 'Translation impossible: {0}',
  'Filtre temporel et clé de tri': 'Time filter and sorting key',
  'Le filtre sur {0} n’élague les données que si la table est partitionnée par date et si {1} figure dans la clé de tri, après les colonnes de faible cardinalité les plus filtrées.':
    'The filter on {0} only prunes data if the table is partitioned by date and if {1} is part of the sorting key, after the most filtered low-cardinality columns.',
  '-- Exemple de schéma adapté\nPARTITION BY toYYYYMMDD({0})\nORDER BY ({1}, {2})':
    '-- Example of a suitable schema\nPARTITION BY toYYYYMMDD({0})\nORDER BY ({1}, {2})',
  'Index plein texte sur {0}': 'Full-text index on {0}',
  'hasToken(lowerUTF8({0}), …) exploite un index text construit sur la même expression : les blocs sans le mot sont sautés sans être lus. Le découpage splitByNonAlpha est celui de hasToken(). La taille de l’index dépend du nombre de mots distincts (identifiants, adresses IP) : mesurez-la dans system.data_skipping_indices. Un index tokenbf_v1 sur la même expression, de taille fixe par bloc, reste possible.':
    'hasToken(lowerUTF8({0}), …) uses a text index built on the same expression: blocks without the word are skipped without being read. The splitByNonAlpha tokenizer is the one of hasToken(). The size of the index depends on the number of distinct words (identifiers, IP addresses): measure it in system.data_skipping_indices. A tokenbf_v1 index on the same expression, with a fixed size per block, is still possible.',
  'Joker en tête de motif': 'Leading wildcard in a pattern',
  "Un motif qui commence par * impose de lire toute la colonne {0}. Un index text à trigrammes sert LIKE '%motif%' dès 4 caractères (vérifié sur ClickHouse 26.9) : les blocs sans les trigrammes du motif sont sautés.":
    "A pattern starting with * forces a read of the whole column {0}. A trigram text index serves LIKE '%pattern%' from 4 characters up (checked on ClickHouse 26.9): blocks without the trigrams of the pattern are skipped.",
  'Matérialiser les attributs les plus lus': 'Materialize the most read attributes',
  '{0} : chaque lecture d’un attribut parcourt toute la colonne {1}. Une colonne MATERIALIZED se lit seule, se compresse mieux et peut entrer dans la clé de tri. La clé absente y devient NULL : exists et les exclusions gardent le sens d’Elasticsearch. Déclarez ensuite la colonne dans field_mapping, pour que la traduction la lise.':
    '{0}: each read of an attribute goes through the whole column {1}. A MATERIALIZED column is read on its own, compresses better and can be part of the sorting key. A missing key becomes NULL there: exists and exclusions keep the meaning they have in Elasticsearch. Then declare the column in field_mapping, so that the translation reads it.',
  '{0}\n-- puis, dans le profil de la table (clickhouse.tables, field_mapping) :\n{1}':
    '{0}\n-- then, in the table profile (clickhouse.tables, field_mapping):\n{1}',
  'LowCardinality pour les regroupements': 'LowCardinality for the groupings',
  '{0} : si le nombre de valeurs distinctes reste sous ~10 000, le type LowCardinality(String) accélère nettement GROUP BY et réduit le stockage.':
    '{0}: if the number of distinct values stays under ~10,000, the LowCardinality(String) type speeds up GROUP BY noticeably and reduces storage.',
  'Top N imbriqués': 'Nested top N',
  'Les terms imbriqués d’Elasticsearch (top N par parent) sont reproduits en deux temps : une CTE top_<nom> retient les N premiers groupes du parent, puis la requête principale s’y limite, avec des comptes exacts là où Elasticsearch les estime par shard. Le filtre commun est nommé une fois (CTE base). ordre_<nom> garde le rang des groupes du parent quand il ne se lit pas dans la ligne. ClickHouse recopie une CTE à chaque emploi : la table est lue une fois par CTE top_ et une fois par la requête principale. Une lecture unique demanderait d’agréger d’emblée tous les groupes : plus lent, et bien plus gourmand en mémoire dès qu’ils sont nombreux.':
    'Elasticsearch’s nested terms (top N per parent) are reproduced in two steps: a CTE top_<name> keeps the first N groups of the parent, then the main query is limited to them, with exact counts where Elasticsearch estimates them per shard. The common filter is named once (CTE base). ordre_<name> keeps the rank of the parent’s groups when it cannot be read from the row. ClickHouse copies a CTE each time it is used: the table is read once per top_ CTE and once by the main query. A single read would require aggregating every group up front: slower, and much heavier in memory as soon as there are many.',
  'Variables Grafana': 'Grafana variables',
  '{0} : interpolées par Grafana (${variable:singlequote}), une liste quand plusieurs valeurs sont choisies.':
    '{0}: interpolated by Grafana (${variable:singlequote}), a list when several values are selected.',
  'Paramètres de requête': 'Query parameters',
  '{0}. La valeur est fournie à l’exécution : param_{1}=… dans l’URL de l’interface HTTP, --param_{2}=… avec clickhouse-client.':
    '{0}. The value is supplied at run time: param_{1}=… in the URL of the HTTP interface, --param_{2}=… with clickhouse-client.',
  'Matérialiser et indexer « {0} »': 'Materialize and index “{0}”',
  'Ce champ runtime sert de filtre. Calculé à la volée, il oblige ClickHouse à lire chaque ligne : ni la clé de tri ni les index ne peuvent l’aider, ce qui pèse d’autant plus qu’il est comparé à une longue liste. Stocké comme colonne MATERIALIZED, il est calculé une fois à l’insertion ; un index de saut permet alors d’écarter des blocs entiers.':
    'This runtime field is used as a filter. Computed on the fly, it forces ClickHouse to read every row: neither the sorting key nor the indexes can help, which weighs all the more when it is compared to a long list. Stored as a MATERIALIZED column, it is computed once at insertion; a skipping index can then rule out whole blocks.',
  'Matérialiser « {0} »': 'Materialize “{0}”',
  'Un champ runtime est recalculé à chaque requête. Stocké comme colonne MATERIALIZED, il est calculé une fois à l’insertion et peut être indexé.':
    'A runtime field is computed again on every query. Stored as a MATERIALIZED column, it is computed once at insertion and can be indexed.',
  '{0},\n    -- … {1} autres valeurs : liste complète dans le champ « lists » de l’API, ou dans le fichier .lists.sql écrit par la CLI':
    '{0},\n    -- … {1} more values: full list in the “lists” field of the API, or in the .lists.sql file written by the CLI',
  'Liste nommée {0} ({1} valeurs)': 'Named list {0} ({1} values)',
  'La liste est sortie du SQL et rangée dans {0} sous le nom {1}. Ce nom est l’empreinte de son contenu : la même liste dans une autre requête désigne la même ligne de table. Pour lui donner un nom lisible, déclarez clickhouse.lists.names: { {2}: mon_nom }. Un IN sur sous-requête garde l’usage de la clé primaire d’un IN en clair.':
    'The list is taken out of the SQL and stored in {0} under the name {1}. This name is the fingerprint of its content: the same list in another query points to the same table row. To give it a readable name, declare clickhouse.lists.names: { {2}: my_name }. An IN on a subquery uses the primary key just as a plain IN does.',
  'Requête trop longue pour ClickHouse': 'Query too long for ClickHouse',
  'Une requête fait {0} Kio. Au-delà de 256 Kio, ClickHouse la refuse par défaut (max_query_size). Si une longue liste de valeurs en est la cause, clickhouse.lists.threshold la sort du SQL pour une table nommée.':
    'One query is {0} KiB long. Above 256 KiB, ClickHouse refuses it by default (max_query_size). If a long list of values is the cause, clickhouse.lists.threshold moves it out of the SQL into a named table.',
  'Colonne{0} absente{1} du schéma': 'Column{0} missing from the schema',
  '{0} : le schéma déclaré de {1} (clickhouse.columns, profil de la table) ne {2} connaît pas. ClickHouse refusera la requête si la table ne {3} pas : ajoutez {4} au schéma, ou une correspondance dans field_mapping.':
    '{0}: the declared schema of {1} (clickhouse.columns, table profile) does not know {2}. ClickHouse will refuse the query if the table does not have {2}: add {4} to the schema, or a mapping in field_mapping.',
  les: 'them',
  la: 'it',
  'les a': 'them',
  'ces colonnes': 'these columns',
  'la colonne': 'the column',
  'La requête teste ou compte la présence d’un champ (exists, missing, value_count). Une colonne Nullable la garde ; dans une autre, un champ absent vaut la valeur par défaut et compte comme présent.':
    'The query tests or counts the presence of a field (exists, missing, value_count). A Nullable column keeps it; in any other column, a missing field holds the default value and counts as present.',
  'La convention ECS déclare un des champs multivalué (tags, host.ip…). Si sa colonne est un Array, filtre et regroupement s’écrivent autrement.':
    'The ECS convention declares one of the fields as multivalued (tags, host.ip…). If its column is an Array, filters and groupings are written differently.',
  'Schéma des colonnes non fourni': 'Column schema not supplied',
  '{0} Fournissez le mapping de l’index (section Schéma) ou renseignez clickhouse.columns : la traduction suivra le type réel.':
    '{0} Supply the mapping of the index (Schema section) or fill in clickhouse.columns: the translation will follow the actual type.',
  'Agrégation « {0} » renommée {1}': 'Aggregation “{0}” renamed {1}',
  '{0} est aussi une colonne citée par la requête : un alias du même nom la masquerait partout, y compris dans WHERE. La colonne de résultat s’appelle donc {1}.':
    '{0} is also a column used by the query: an alias with the same name would hide it everywhere, including in WHERE. The result column is therefore called {1}.',
  // src/engine/equivalence.js
  'ES {0} lignes / CH {1}': 'ES {0} rows / CH {1}',
  '{0} absentes côté CH, ex. {1}': '{0} missing on the CH side, e.g. {1}',
  '{0} absentes côté CH': '{0} missing on the CH side',
  '{0} en trop côté CH, ex. {1}': '{0} extra on the CH side, e.g. {1}',
  '{0} en trop côté CH': '{0} extra on the CH side',
  '{0} valeurs ≠, ex. {1}': '{0} values ≠, e.g. {1}',
  '{0} valeurs ≠': '{0} values ≠',
  'ordre différent': 'different order',
  'mêmes documents, ordre différent': 'same documents, different order',
  'documents différents': 'different documents',
  'documents différents (ES {0}, CH {1})': 'different documents (ES {0}, CH {1})',
  '[{0}] ClickHouse : erreur': '[{0}] ClickHouse: error',
  '[mesures] {0}': '[metrics] {0}',
  'Documents (sans _id)': 'Documents (without _id)',
  '[total] comptes différents': '[total] different counts',
  'plus de {0} pages côté Elasticsearch : comparaison interrompue':
    'more than {0} pages on the Elasticsearch side: comparison interrupted',
  'pagination bouclée : la page {0} recommence à la première clé {1}':
    'pagination loop: page {0} starts again at the first key {1}',
  'pagination bouclée côté ClickHouse': 'pagination loop on the ClickHouse side',
  'plus de {0} pages côté ClickHouse : comparaison interrompue':
    'more than {0} pages on the ClickHouse side: comparison interrupted',
  ' ({0} groupes ES, {1} pages CH)': ' ({0} ES groups, {1} CH pages)',
  'traduction à reprendre : le SQL s’arrête sur une construction sans équivalent':
    'translation to rework: the SQL stops on a construct with no equivalent',
  'liste {0} : {1}': 'list {0}: {1}',
  ' ; Elasticsearch refuse aussi ({0})': '; Elasticsearch refuses it too ({0})',
  'refusée des deux côtés : {0}': 'refused on both sides: {0}',
  '{0} — la traduction produit pourtant du SQL sans rien signaler':
    '{0} — yet the translation produces SQL without flagging anything',
  'réponse partielle d’Elasticsearch ({0})': 'partial response from Elasticsearch ({0})',
  'délai dépassé': 'timed out',
  '{0} shard(s) en échec': '{0} failed {0:shard|shards}',
  'déclarée à reprendre, le SQL s’arrête': 'declared to rework, the SQL stops',
  'attendu : à reprendre et SQL arrêté ; obtenu ko={0}, {1}': 'expected: to rework and SQL stopped; got ko={0}, {1}',
  'exécution sans erreur': 'run without error',
  'la fenêtre attend des dates ISO 8601 (2026-10-28T10:00:00Z)':
    'the window expects ISO 8601 dates (2026-10-28T10:00:00Z)',
  'le début de la fenêtre doit précéder sa fin': 'the start of the window must come before its end',
  'la longueur et le retard de la fenêtre s’écrivent 90s, 15m, 2h ou 7d':
    'the length and the delay of the window are written 90s, 15m, 2h or 7d',
  différent: 'different',
  'aucun document dans la fenêtre : deux résultats vides sont égaux sans rien prouver':
    'no document in the window: two empty results are equal without proving anything',
  'instruction non comparée : {0}': 'statement not compared: {0}',
  'Elasticsearch annonce une marge d’erreur sur ses terms (doc_count_error_upper_bound jusqu’à {0}) : un écart peut venir de cette estimation par shard, pas de la traduction. Relancez avec un shard_size plus grand pour le savoir.':
    'Elasticsearch reports a margin of error on its terms (doc_count_error_upper_bound up to {0}): a difference may come from this per-shard estimate, not from the translation. Run again with a larger shard_size to find out.',
  'Elasticsearch : {0}': 'Elasticsearch: {0}',
  'Aucun {0} comparé.': 'No {0} compared.',
  '{0} non comparé{1}': '{0} not compared',
  requête: 'query',
  '# Rapport d’équivalence — {0}': '# Equivalence report — {0}',
  requêtes: 'queries',
  '## Conditions de la comparaison': '## Conditions of the comparison',
  '- Fenêtre de temps : du {0} au {1} (fin exclue), champ `{2}`{3}.':
    '- Time window: from {0} to {1} (end excluded), field `{2}`{3}.',
  ', {0} se terminant {1} avant le lancement': ', {0} ending {1} before the run',
  '| Pipeline | Traduction | État | Événements | Durée |': '| Pipeline | Translation | Status | Events | Duration |',
  'Les valeurs des données (clés de groupe, identifiants, champs) sont masquées : le rapport ne contient que des comptes.':
    'Data values (group keys, identifiers, fields) are masked: the report only contains counts.',
  'Ce rapport peut citer des valeurs des données comparées (clés de groupe, identifiants, champs). Relancez avec --no-values avant de le partager hors de l’organisation.':
    'This report may quote values from the compared data (group keys, identifiers, fields). Run it again with --no-values before sharing it outside the organization.',
  'Fenêtre de temps : du {0} au {1} (fin exclue), champ <code>{2}</code>':
    'Time window: from {0} to {1} (end excluded), field <code>{2}</code>',
  'Rapport d’équivalence': 'Equivalence report',
  'Rapport d’équivalence — {0}': 'Equivalence report — {0}',
  'Conditions de la comparaison': 'Conditions of the comparison',
  Pipeline: 'Pipeline',
  Traduction: 'Translation',
  Durée: 'Duration',
  'Les valeurs des données sont masquées : le rapport ne contient que des comptes.':
    'Data values are masked: the report only contains counts.',
  // src/engine/grafana.js
  'Le tableau de bord doit être un objet JSON.': 'The dashboard must be a JSON object.',
  'Tableau de bord au schéma v2 (dashboard.grafana.app/v2) : exportez-le au format JSON classique (Exporter > Exporter au format JSON, modèle classique).':
    'Dashboard in schema v2 (dashboard.grafana.app/v2): export it in the classic JSON format (Export > Export as JSON, classic model).',
  'Aucun panneau : ce JSON n’est pas un tableau de bord Grafana.': 'No panel: this JSON is not a Grafana dashboard.',
  'requête {0}': 'query {0}',
  'La requête se réécrit en SQL ClickHouse : {0}': 'The query has to be rewritten in ClickHouse SQL: {0}',
  'requête DSL illisible': 'unreadable DSL query',
  'agrégations du DSL brut': 'raw DSL aggregations',
  'Les agrégations écrites à la main dans le DSL brut de Grafana se recréent dans le SQL.':
    'Aggregations written by hand in Grafana’s raw DSL have to be recreated in the SQL.',
  'Elasticsearch estime le nombre de valeurs distinctes (HyperLogLog++) ; ClickHouse le calcule selon la configuration (uniq approché, uniqExact exact).':
    'Elasticsearch estimates the number of distinct values (HyperLogLog++); ClickHouse computes it according to the configuration (approximate uniq, exact uniqExact).',
  'Top Metrics sans champ': 'Top Metrics without a field',
  'La mesure ne nomme aucun champ à renvoyer.': 'The metric names no field to return.',
  'Top Metrics sans tri': 'Top Metrics without a sort',
  'Elasticsearch refuse top_metrics sans tri : choisissez le champ de tri.':
    'Elasticsearch refuses top_metrics without a sort: choose the sort field.',
  'Top Metrics {0}': 'Top Metrics {0}',
  '{0} sans mesure': '{0} without a metric',
  'Le calcul porte sur une mesure absente de la requête.': 'The computation relies on a metric missing from the query.',
  'moyenne mobile {0}': 'moving average {0}',
  'moving_avg n’existe plus dans Elasticsearch 8 ; ce modèle devient une moyenne simple sur la fenêtre.':
    'moving_avg no longer exists in Elasticsearch 8; this model becomes a simple average over the window.',
  'dérivée par {0}': 'derivative per {0}',
  'Grafana affiche la dérivée ramenée à l’unité (normalized_value) ; la traduction donne la différence par tranche.':
    'Grafana shows the derivative per unit (normalized_value); the translation gives the difference per bucket.',
  'Bucket Script incomplet': 'Incomplete Bucket Script',
  'Variables ou script manquants : Grafana n’envoie pas ce calcul.':
    'Missing variables or script: Grafana does not send this computation.',
  'Champ ou regroupement manquant : Grafana n’envoie pas ce calcul.':
    'Missing field or grouping: Grafana does not send this computation.',
  'mesure {0}': 'metric {0}',
  'La mesure « {0} » n’a pas de traduction automatique.': 'The “{0}” metric has no automatic translation.',
  'Grafana masque les premières et dernières tranches ; le SQL les renvoie.':
    'Grafana hides the first and last buckets; the SQL returns them.',
  'tri des groupes': 'sort of the groups',
  'Le tri porte sur une mesure absente ({0}) : tri par nombre de documents.':
    'The sort relies on a missing metric ({0}): sorted by document count.',
  'tri des groupes par un centile': 'sort of the groups by a percentile',
  'Les groupes sont triés par {0} : le tri se réécrit à la main.':
    'Groups are sorted by {0}: the sort has to be rewritten by hand.',
  'tri des groupes par un calcul': 'sort of the groups by a computation',
  'Les groupes sont triés par {0} : à reprendre.': 'Groups are sorted by {0}: to rework.',
  filtre: 'filter',
  'filtres vides': 'empty filters',
  'Grafana n’envoie pas un regroupement Filters sans filtre : il est ignoré.':
    'Grafana does not send a Filters grouping without a filter: it is ignored.',
  'Les documents imbriqués se lisent par ARRAY JOIN : à reprendre.':
    'Nested documents are read with ARRAY JOIN: to rework.',
  'Le regroupement « {0} » n’a pas de traduction automatique.': 'The “{0}” grouping has no automatic translation.',
  'calcul sans histogramme': 'computation without a histogram',
  'Dérivées, cumuls et moyennes mobiles demandent un histogramme de dates (Elasticsearch les refuse sinon).':
    'Derivatives, cumulative sums and moving averages require a date histogram (Elasticsearch refuses them otherwise).',
  'aucune mesure affichée': 'no metric displayed',
  'Toutes les mesures sont masquées : le panneau n’affiche rien.':
    'All the metrics are hidden: the panel shows nothing.',
  'requête de variable illisible : {0}': 'unreadable variable query: {0}',
  'requête de variable illisible': 'unreadable variable query',
  valeur: 'valeur',
  'SELECT valeur\nFROM\n(\n{0}\n)': 'SELECT valeur\nFROM\n(\n{0}\n)',
  'La liste des champs d’Elasticsearch devient celle des colonnes de la table.':
    'The list of Elasticsearch fields becomes the list of the table’s columns.',
  'variable « {0} » : seules les listes de valeurs (terms) et de champs (fields) se traduisent':
    'variable “{0}”: only lists of values (terms) and of fields (fields) are translated',
  'tableau de bord mal formé : un champ n’a pas le type attendu par Grafana':
    'malformed dashboard: a field does not have the type Grafana expects',
  'requête refusée par la traduction': 'query refused by the translation',
  'Passerelle : {0}': 'Passerelle: {0}',
  'colonnes du panneau de journaux': 'columns of the logs panel',
  'Le plugin lit timestamp, body et level : body vient de {0} (premier champ de clickhouse.text_fields) ; ajoutez « … AS level » pour colorer les niveaux.':
    'The plugin reads timestamp, body and level: body comes from {0} (first field of clickhouse.text_fields); add “… AS level” to color the levels.',
  'requête introuvable': 'query not found',
  'La traduction ne donne pas de requête pour tous les regroupements.':
    'The translation gives no query covering all the groupings.',
  "SELECT throwIf(1, 'Passerelle : requête à traduire')": "SELECT throwIf(1, 'Passerelle: query to translate')",
  '(sans titre)': '(untitled)',
  'alerte du panneau': 'panel alert',
  'Les alertes des anciens panneaux Graph se recréent en règles d’alerte Grafana.':
    'Alerts of the old Graph panels have to be recreated as Grafana alert rules.',
  '{0}Passerelle : {1}{2}.': '{0}Passerelle: {1}{2}.',
  'source de données ClickHouse': 'ClickHouse data source',
  'Filtres ad hoc : le plugin ClickHouse les ajoute à chaque requête (ClickHouse 22.7 ou plus récent).':
    'Ad hoc filters: the ClickHouse plugin adds them to every query (ClickHouse 22.7 or later).',
  'Variable {0} : la valeur « All » personnalisée ({1}) est retirée ; $__conditionalAll lève la condition quand tout est sélectionné.':
    'Variable {0}: the custom “All” value ({1}) is removed; $__conditionalAll lifts the condition when everything is selected.',
  'liste de valeurs': 'list of values',
  'requête d’annotations (time, text, tags)': 'annotation query (time, text, tags)',
  'Source de données ClickHouse (remplace Elasticsearch)': 'ClickHouse data source (replaces Elasticsearch)',
  'Aucun index précisé : le tableau de bord ne le contient pas (il est réglé dans la source de données Elasticsearch). La table par défaut {0} est utilisée ; précisez l’index (--index) pour viser la table de clickhouse.index_mapping.':
    'No index given: the dashboard does not contain it (it is set in the Elasticsearch data source). The default table {0} is used; give the index (--index) to target the table of clickhouse.index_mapping.',
  'Table{0} interrogée{1} : {2}.': 'Table{0} queried: {2}.',
  'Verdict : **{0}**. {1} panneau{2} converti{3} ({4} prêt{5}, {6} à vérifier, {7} à reprendre), {8} requête{9}.':
    'Verdict: **{0}**. {1} {1:panel|panels} converted ({4} ready, {6} to review, {7} to rework), {8} {8:query|queries}.',
  'Le tableau de bord converti s’importe dans Grafana (Tableaux de bord > Nouveau > Importer) : choisissez la source ClickHouse demandée. Les requêtes utilisent les macros du plugin ClickHouse ($__timeFilter, $__interval_s, $__conditionalAll) et les variables du tableau de bord.':
    'The converted dashboard is imported into Grafana (Dashboards > New > Import): choose the ClickHouse source it asks for. The queries use the macros of the ClickHouse plugin ($__timeFilter, $__interval_s, $__conditionalAll) and the variables of the dashboard.',
  '## Panneaux': '## Panels',
  '| Panneau | Type | Verdict | Points |': '| Panel | Type | Verdict | Points |',
  '## Détail': '## Details',
  '{0}. Panneau {1}.': '{0}. Panel {1}.',
  '**Requête {0}** — {1}{2}.': '**Query {0}** — {1}{2}.',
  'À reprendre': 'To rework',
  'À vérifier': 'To review',
  'À noter': 'To note',
  // src/engine/ingest.js
  'YAML, ligne {0} : {1}': 'YAML, line {0}: {1}',
  'séquence d’échappement inconnue \\{0}': 'unknown escape sequence \\{0}',
  '« ] » attendu': '“]” expected',
  '« } » attendu': '“}” expected',
  'texte inattendu après la collection : « {0} »': 'unexpected text after the collection: “{0}”',
  'chaîne entre guillemets non terminée': 'unterminated double-quoted string',
  'chaîne entre apostrophes non terminée': 'unterminated single-quoted string',
  'ancres, alias et balises YAML ({0}) ne sont pas pris en charge':
    'YAML anchors, aliases and tags ({0}) are not supported',
  '« clé: valeur » attendu, trouvé « {0} »': '“key: value” expected, found “{0}”',
  'clé « {0} » en double': 'duplicate key “{0}”',
  'indentation inattendue': 'unexpected indentation',
  'contenu inattendu après le document': 'unexpected content after the document',
  '{0} : définition de pipeline attendue': '{0}: pipeline definition expected',
  '{0} : liste processors absente': '{0}: missing processors list',
  '{0} : objet JSON attendu': '{0}: JSON object expected',
  '{0} : ni processors, ni pipelines nommés': '{0}: neither processors nor named pipelines',
  'ligne {0} : corps JSON illisible ({1})': 'line {0}: unreadable JSON body ({1})',
  'ligne {0}': 'line {0}',
  'élément {0}': 'element {0}',
  'document vide': 'empty document',
  'anticipation (?=…) ou (?!…)': 'lookahead (?=…) or (?!…)',
  'rétrospection (?<=…) ou (?<!…)': 'lookbehind (?<=…) or (?<!…)',
  'groupe atomique (?>…)': 'atomic group (?>…)',
  'référence arrière \\{0}': 'backreference \\{0}',
  'référence arrière nommée \\k<…>': 'named backreference \\k<…>',
  'quantificateur possessif': 'possessive quantifier',
  'l’expression régulière « {0} » utilise une {1}, que le moteur d’expressions de VRL (Rust) n’accepte pas : à reprendre à la main':
    'the regular expression “{0}” uses a {1}, which VRL’s regular expression engine (Rust) does not accept: to rework by hand',
  '« {0} » attendu{1}': '“{0}” expected{1}',
  ', trouvé « {0} »': ', found “{0}”',
  'boucle for : initialisation non prise en charge': 'for loop: initialization not supported',
  'boucle for à plusieurs compteurs non prise en charge': 'for loop with several counters not supported',
  'boucle for : seul un pas « i++ », « i-- », « i += k » ou « i -= k » est pris en charge':
    'for loop: only a step “i++”, “i--”, “i += k” or “i -= k” is supported',
  'boucle for : le pas ne porte pas sur le compteur': 'for loop: the step does not apply to the counter',
  'boucle for à compteur non prise en charge (seule « for (x : liste) » l’est)':
    'for loop with a counter not supported (only “for (x : list)” is)',
  'fonction « {0} » : parenthèse fermante absente': 'function “{0}”: missing closing parenthesis',
  'fonction « {0} » déclarée deux fois (surcharge non prise en charge)':
    'function “{0}” declared twice (overloading not supported)',
  'affectation à une expression qui n’est pas un champ ou une variable':
    'assignment to an expression that is neither a field nor a variable',
  'littéral mêlant liste et table': 'literal mixing a list and a map',
  'type attendu après new': 'type expected after new',
  '« new {0} » non pris en charge': '“new {0}” not supported',
  'lambda non prise en charge': 'lambda not supported',
  '# À REPRENDRE : {0} · {1} {2}': '# TO REWORK: {0} · {1} {2}',
  'À REPRENDRE : {0}': 'TO REWORK: {0}',
  'nom de champ vide': 'empty field name',
  'chemin « {0} » invalide : Elasticsearch échoue (path [{1}] is not valid)':
    'invalid path “{0}”: Elasticsearch fails (path [{1}] is not valid)',
  '_ingest._value hors d’un foreach': '_ingest._value outside a foreach',
  '_ingest._key hors d’un foreach sur une table': '_ingest._key outside a foreach over a map',
  'métadonnée d’ingestion « {0} » inconnue': 'unknown ingest metadata “{0}”',
  'champ invalide': 'invalid field',
  'Modèle Mustache': 'Mustache template',
  'la section {0} n’est pas prise en charge (seules les valeurs {{champ}} le sont)':
    'section {0} is not supported (only {{field}} values are)',
  'section {{/{0}}} sans ouverture correspondante': 'section {{/{0}}} without a matching opening',
  'section {{#{0}}} non fermée': 'section {{#{0}}} not closed',
  'Painless : HashSet': 'Painless: HashSet',
  'L’ordre des éléments d’un HashSet n’est pas défini en Java ; la traduction garde l’ordre d’insertion (les doublons sont retirés).':
    'The order of the elements of a HashSet is undefined in Java; the translation keeps the insertion order (duplicates are removed).',
  'clé de table non littérale': 'non-literal map key',
  'expression régulière employée hors de matcher()': 'regular expression used outside matcher()',
  'Matcher employé autrement que par ses méthodes': 'Matcher used other than through its methods',
  'instanceof {0} non pris en charge': 'instanceof {0} not supported',
  'lambda hors de forEach ou removeIf': 'lambda outside forEach or removeIf',
  'exception employée hors de throw': 'exception used outside throw',
  '++ et -- ne sont pris en charge qu’en instruction': '++ and -- are only supported as statements',
  'if is_integer({0}) && int!({1}) > {2} { fail = "tableau de plus de {3} cases" }':
    'if is_integer({0}) && int!({1}) > {2} { fail = "array of more than {3} cells" }',
  'expression régulière hors d’un =~': 'regular expression outside a =~',
  'expression « {0} » non prise en charge': 'expression “{0}” not supported',
  '=~ attend une expression régulière littérale': '=~ expects a literal regular expression',
  'opérateur « {0} » sans décalage constant non pris en charge':
    'operator “{0}” without a constant shift not supported',
  'Painless : opérateur >>>': 'Painless: operator >>>',
  'Le décalage non signé est traduit comme >> : identique pour les entiers positifs, pas pour les négatifs.':
    'The unsigned shift is translated as >>: identical for positive integers, not for negative ones.',
  'opérateur « {0} » sans masque constant non pris en charge': 'operator “{0}” without a constant mask not supported',
  'masque binaire hors de 0..2^62 non pris en charge': 'bit mask outside 0..2^62 not supported',
  'Painless : opérateur &': 'Painless: operator &',
  'Le masque binaire est calculé par divisions et restes : exact pour des entiers positifs, pas pour des négatifs.':
    'The bit mask is computed with divisions and remainders: exact for positive integers, not for negative ones.',
  'Matcher.{0} non pris en charge': 'Matcher.{0} not supported',
  'ChronoUnit.{0} non pris en charge': 'ChronoUnit.{0} not supported',
  'Painless : dates': 'Painless: dates',
  'Une date illisible fait échouer le script en Painless (le document part en on_failure) ; la traduction donne null et continue.':
    'An unreadable date makes the Painless script fail (the document goes to on_failure); the translation gives null and carries on.',
  'Painless : Json.dump': 'Painless: Json.dump',
  'encode_json écrit les clés dans l’ordre alphabétique ; Json.dump les écrit dans l’ordre du document. Le contenu est le même, pas le texte.':
    'encode_json writes keys in alphabetical order; Json.dump writes them in the order of the document. The content is the same, not the text.',
  'méthode {0}.{1} non prise en charge': 'method {0}.{1} not supported',
  'méthode {0} non prise en charge': 'method {0} not supported',
  'StringTokenizer utilisé sans variable locale': 'StringTokenizer used without a local variable',
  'méthode StringTokenizer.{0} non prise en charge': 'method StringTokenizer.{0} not supported',
  'Painless : ZonedDateTime.toString': 'Painless: ZonedDateTime.toString',
  'La date est écrite en UTC au format ISO (comme un Instant) ; Java garde le fuseau d’origine et omet les secondes nulles.':
    'The date is written in UTC in ISO format (like an Instant); Java keeps the original time zone and omits zero seconds.',
  'méthode « remove » non prise en charge': '“remove” method not supported',
  'split avec une limite calculée non pris en charge': 'split with a computed limit not supported',
  'méthode « {0} » non prise en charge': 'method “{0}” not supported',
  'boucle for à compteur ou while non prise en charge hors d’un script de processeur':
    'for loop with a counter, or while, not supported outside a processor script',
  'boucle de plus de {0} tours : non traduite au-delà': 'loop of more than {0} iterations: not translated beyond',
  'tri : seul un comparateur « (a, b) -> clé(a).compareTo(clé(b)) » est pris en charge':
    'sort: only a comparator “(a, b) -> key(a).compareTo(key(b))” is supported',
  'Painless : tri': 'Painless: sort',
  'Les textes sont comparés octet par octet (UTF-8) ; Java compare des unités UTF-16 : l’ordre ne diffère que pour les caractères au-delà de U+FFFF.':
    'Texts are compared byte by byte (UTF-8); Java compares UTF-16 units: the order only differs for characters beyond U+FFFF.',
  'if !{0} { fail = "tri d’une liste de valeurs non comparables (ClassCastException)" }':
    'if !{0} { fail = "sort of a list of values that cannot be compared (ClassCastException)" }',
  'Matcher.find(début) non pris en charge': 'Matcher.find(start) not supported',
  'Matcher.group avec un groupe calculé non pris en charge': 'Matcher.group with a computed group not supported',
  'Matcher.{0}(groupe) non pris en charge': 'Matcher.{0}(group) not supported',
  'Matcher.{0}() après plusieurs find() non pris en charge': 'Matcher.{0}() after several find() not supported',
  'String.format : argument manquant': 'String.format: missing argument',
  'String.format : format non pris en charge': 'String.format: format not supported',
  '{0} : lambda à un paramètre attendue': '{0}: a lambda with one parameter is expected',
  'collect : seuls Collectors.toList, toSet et joining sont pris en charge':
    'collect: only Collectors.toList, toSet and joining are supported',
  'stream().{0} non pris en charge': 'stream().{0} not supported',
  'throw non pris en charge ici': 'throw not supported here',
  'Painless : try/catch': 'Painless: try/catch',
  'Le bloc try est traduit, pas le catch : là où Painless lèverait une exception (conversion impossible, valeur nulle), la traduction donne une valeur nulle et continue.':
    'The try block is translated, the catch is not: where Painless would raise an exception (impossible conversion, null value), the translation gives a null value and carries on.',
  '{0} hors d’une boucle': '{0} outside a loop',
  'StringBuilder.{0} non pris en charge': 'StringBuilder.{0} not supported',
  'lambda avec return, break ou continue non prise en charge': 'lambda with return, break or continue not supported',
  'lambda à plus de deux paramètres non prise en charge': 'lambda with more than two parameters not supported',
  'lambda avec break, continue ou throw non prise en charge': 'lambda with break, continue or throw not supported',
  'removeIf : lambda à un paramètre attendue': 'removeIf: a lambda with one parameter is expected',
  'ctx ne peut pas être remplacé': 'ctx cannot be replaced',
  'affectation à une métadonnée par une clé calculée non prise en charge':
    'assignment to a metadata field through a computed key not supported',
  'affectation non prise en charge': 'assignment not supported',
  'la variable « {0} » désigne un objet différent selon le chemin suivi : la modifier n’est pas pris en charge':
    'the variable “{0}” points to a different object depending on the path taken: modifying it is not supported',
  'chaîne de références trop longue': 'chain of references too long',
  'fonction « {0} » non prise en charge': 'function “{0}” not supported',
  'fonction « {0} » récursive : non prise en charge hors d’un script de processeur':
    'recursive function “{0}”: not supported outside a processor script',
  'fonction « {0} » récursive : la recopier sur {1} niveaux dépasse ce que Vector compile raisonnablement':
    'recursive function “{0}”: copying it over {1} levels exceeds what Vector compiles in reasonable time',
  'fonction {0} : document plus profond que les {1} niveaux traduits':
    'function {0}: document deeper than the {1} translated levels',
  'Painless : récursion bornée': 'Painless: bounded recursion',
  'Une fonction récursive du script est recopiée sur un nombre borné de niveaux d’imbrication (une table ou une liste dans une autre). Au-delà, le processeur échoue au lieu de traiter le document : une donnée plus profonde est refusée, jamais traitée de travers.':
    'A recursive function of the script is copied over a bounded number of nesting levels (a map or a list inside another). Beyond that, the processor fails instead of handling the document: deeper data is refused, never handled wrongly.',
  'fonction « {0} » appelée avec {1} argument(s) pour {2} attendu(s)':
    'function “{0}” called with {1} argument(s), {2} expected',
  '{0} sur une expression qui n’est ni un champ ni une variable':
    '{0} on an expression that is neither a field nor a variable',
  '{0} sur ctx non pris en charge': '{0} on ctx not supported',
  '{0} non pris en charge': '{0} not supported',
  'une liste de processeurs est attendue': 'a list of processors is expected',
  'un processeur est un objet à une seule clé, son type': 'a processor is an object with a single key, its type',
  'condition Painless « {0} » : {1}': 'Painless condition “{0}”: {1}',
  'cannot convert null to boolean (condition « {0} »)': 'cannot convert null to boolean (condition “{0}”)',
  'début du pipeline {0}': 'start of pipeline {0}',
  'fin du pipeline {0}': 'end of pipeline {0}',
  'Painless : accès sans ?.': 'Painless: access without ?.',
  'Une condition ou un script lit ctx.a.b sans l’opérateur ?. : Painless échoue si ctx.a est absent (le document part en on_failure), la traduction tient la valeur pour nulle et continue.':
    'A condition or a script reads ctx.a.b without the ?. operator: Painless fails if ctx.a is missing (the document goes to on_failure), the translation takes the value as null and carries on.',
  'Painless : comparaisons': 'Painless: comparisons',
  'Une comparaison <, >, <= ou >= entre valeurs qui ne sont pas des nombres fait échouer Painless ; la traduction la tient pour fausse.':
    'A <, >, <= or >= comparison between values that are not numbers makes Painless fail; the translation takes it as false.',
  'processeur {0} inconnu de la traduction': 'processor {0} unknown to the translation',
  '{0} : {1} {2} par la traduction.': '{0}: {1} {2} by the translation.',
  'ne sont pas reprises': 'are not carried over',
  'n’est pas reprise': 'is not carried over',
  'enrich interroge un index d’enrichissement d’Elasticsearch : à remplacer par une table d’enrichissement Vector (CSV, MaxMind) ou un dictionnaire ClickHouse.':
    'enrich queries an Elasticsearch enrich index: replace it with a Vector enrichment table (CSV, MaxMind) or a ClickHouse dictionary.',
  'inference appelle un modèle de machine learning d’Elasticsearch : aucun équivalent dans Vector.':
    'inference calls an Elasticsearch machine learning model: no equivalent in Vector.',
  'attachment extrait le texte de documents (Tika) : aucun équivalent dans Vector.':
    'attachment extracts the text of documents (Tika): no equivalent in Vector.',
  'set_security_user lit l’utilisateur authentifié par Elasticsearch : sans objet hors d’Elasticsearch.':
    'set_security_user reads the user authenticated by Elasticsearch: not applicable outside Elasticsearch.',
  'circle convertit des formes géographiques : aucun équivalent dans Vector.':
    'circle converts geographic shapes: no equivalent in Vector.',
  'geo_grid calcule des cellules géographiques : aucun équivalent dans Vector.':
    'geo_grid computes geographic cells: no equivalent in Vector.',
  'network_direction classe les adresses selon des réseaux nommés : à reprendre avec ip_cidr_contains.':
    'network_direction classifies addresses by named networks: to rework with ip_cidr_contains.',
  'redact masque des motifs grok : à reprendre avec redact ou replace en VRL.':
    'redact masks grok patterns: to rework with redact or replace in VRL.',
  'cef lit le format Common Event Format : à reprendre avec parse_cef.':
    'cef reads the Common Event Format: to rework with parse_cef.',
  'date_index_name calcule le nom d’index : sans objet avec ClickHouse, la table est fixée par la configuration.':
    'date_index_name computes the index name: not applicable with ClickHouse, the table is set by the configuration.',
  'ip_location : à reprendre avec une table d’enrichissement geoip de Vector.':
    'ip_location: to rework with a Vector geoip enrichment table.',
  'normalize_for_stream réécrit le document au format OpenTelemetry : à reprendre.':
    'normalize_for_stream rewrites the document in the OpenTelemetry format: to rework.',
  'recover_failure_document reprend un document du failure store : sans objet.':
    'recover_failure_document takes a document back from the failure store: not applicable.',
  'option {0} absente : Elasticsearch refuse le processeur': 'option {0} missing: Elasticsearch refuses the processor',
  'keep « {0} »': 'keep “{0}”',
  'option field absente': 'option field missing',
  'URLDecoder de Java lit + comme une espace, ce que fait la traduction ; une séquence %xx invalide fait échouer Elasticsearch, VRL la garde.':
    'Java’s URLDecoder reads + as a space, and so does the translation; an invalid %xx sequence makes Elasticsearch fail, VRL keeps it.',
  'Les balises sont retirées par une expression régulière : Elasticsearch décode aussi les entités (&amp;…) et retire le contenu des <script> et <style>.':
    'Tags are removed by a regular expression: Elasticsearch also decodes entities (&amp;…) and removes the content of <script> and <style>.',
  'Une valeur décimale (1.5kb) est acceptée par Elasticsearch avec un avertissement de dépréciation, et tronquée à l’octet : la traduction fait de même.':
    'A decimal value (1.5kb) is accepted by Elasticsearch with a deprecation warning, and truncated to the byte: the translation does the same.',
  'type « {0} » inconnu': 'unknown type “{0}”',
  'convert float': 'convert float',
  'Elasticsearch convertit en float (32 bits) : la traduction garde la précision d’un double, l’écart n’apparaît qu’au-delà de sept chiffres significatifs.':
    'Elasticsearch converts to float (32 bits): the translation keeps the precision of a double, the difference only shows beyond seven significant digits.',
  'option separator absente': 'option separator missing',
  'options pattern et replacement obligatoires': 'options pattern and replacement required',
  'order « {0} » : asc ou desc attendu': 'order “{0}”: asc or desc expected',
  'add_to_root et target_field ensemble : Elasticsearch refuse le processeur':
    'add_to_root and target_field together: Elasticsearch refuses the processor',
  'Elasticsearch ne lit que la première valeur et ignore la suite ; parse_json de VRL refuse un texte qui n’est pas entièrement du JSON.':
    'Elasticsearch only reads the first value and ignores the rest; VRL’s parse_json refuses a text that is not entirely JSON.',
  'json : clés en double': 'json: duplicate keys',
  'Elasticsearch refuse un objet dont une clé apparaît deux fois (allow_duplicate_keys: false) ; parse_json garde la dernière.':
    'Elasticsearch refuses an object where a key appears twice (allow_duplicate_keys: false); parse_json keeps the last one.',
  'option formats absente': 'option formats missing',
  'date locale': 'date locale',
  'Les noms de mois et de jours en « {0} » ne sont pas reconnus : parse_timestamp ne lit que l’anglais.':
    'Month and day names in “{0}” are not recognized: parse_timestamp only reads English.',
  'Format de date': 'Date format',
  'Dans « {0} », {1} n’a pas d’équivalent dans parse_timestamp : la date ne sera pas lue.':
    'In “{0}”, {1} has no equivalent in parse_timestamp: the date will not be read.',
  'Dans « {0} », le fuseau est un nom : la traduction lit GMT, UTC et les abréviations des États-Unis (EST, PDT…). Un autre nom fait échouer la lecture de la date.':
    'In “{0}”, the time zone is a name: the translation reads GMT, UTC and the abbreviations of the United States (EST, PDT…). Any other name makes the date unreadable.',
  'Date sans année': 'Date without a year',
  'Le format « {0} » n’a pas d’année : comme Elasticsearch, la traduction prend l’année en cours.':
    'The format “{0}” has no year: like Elasticsearch, the translation takes the current year.',
  'option patterns absente': 'option patterns missing',
  'Les motifs ECS d’Elasticsearch (v1) diffèrent des motifs historiques de VRL pour quelques noms de champs (SYSLOGBASE, HTTPD…).':
    'Elasticsearch’s ECS patterns (v1) differ from VRL’s historical patterns for a few field names (SYSLOGBASE, HTTPD…).',
  'motifs personnalisés en boucle': 'custom patterns in a loop',
  'grok : plusieurs motifs': 'grok: several patterns',
  'Elasticsearch réunit les motifs en une seule alternative et garde la correspondance la plus à gauche du texte ; la traduction essaie d’abord chaque motif au début du texte, puis n’importe où, dans l’ordre. Les résultats ne diffèrent que si aucun ne correspond au début et qu’un motif suivant correspond plus tôt dans le texte.':
    'Elasticsearch joins the patterns into a single alternation and keeps the leftmost match in the text; the translation first tries each pattern at the start of the text, then anywhere, in order. The results only differ if none matches at the start and a later pattern matches earlier in the text.',
  'option pattern absente': 'option pattern missing',
  'Le motif dissect est converti en expression régulière ancrée avec groupes nommés.':
    'The dissect pattern is converted to an anchored regular expression with named groups.',
  'options field_split et value_split obligatoires': 'options field_split and value_split required',
  'drop dans un foreach': 'drop inside a foreach',
  'option message absente': 'option message missing',
  'option name absente': 'option name missing',
  'pipeline dont le nom est calculé ({0}) : le pipeline appelé n’est connu qu’à l’exécution':
    'pipeline whose name is computed ({0}): the called pipeline is only known at run time',
  'pipeline {0} absent, ignoré (ignore_missing_pipeline)': 'pipeline {0} missing, ignored (ignore_missing_pipeline)',
  'le pipeline « {0} » n’est pas dans les fichiers fournis : ajoutez sa définition pour qu’il soit traduit en place':
    'the pipeline “{0}” is not in the supplied files: add its definition so that it is translated in place',
  'appel circulaire de pipelines ({0}) : Elasticsearch le refuse':
    'circular pipeline call ({0}): Elasticsearch refuses it',
  'option processor absente': 'option processor missing',
  sortie: 'output',
  'script enregistré « {0} » : copiez sa source dans le processeur pour qu’il soit traduit':
    'stored script “{0}”: copy its source into the processor so that it is translated',
  'script en langage {0}': 'script in the {0} language',
  'option source absente': 'option source missing',
  'script Painless : {0}': 'Painless script: {0}',
  'Séparateur avec anticipation': 'Separator with a lookaround',
  'Le séparateur « {0} » est rendu sans anticipation ni rétrospection, à l’aide de caractères de contrôle (\u001d, \u001e) : un texte qui en contient serait mal découpé.':
    'The separator “{0}” is rendered without a lookaround, with the help of control characters (\u001d, \u001e): a text that contains them would be split wrongly.',
  'Le découpage suit la RFC 3986, comme java.net.URI, et à défaut java.net.URL. Une adresse mal formée peut donner un résultat différent.':
    'The split follows RFC 3986, like java.net.URI, and otherwise java.net.URL. A malformed address may give a different result.',
  'La liste des suffixes publics de VRL peut différer de celle d’Elasticsearch selon les versions : un suffixe récent peut être classé autrement.':
    'VRL’s list of public suffixes may differ from Elasticsearch’s depending on the versions: a recent suffix may be classified differently.',
  'Le calcul suit la spécification Community ID v1 (fonction community_id de VRL) ; pour l’ICMP, Elasticsearch apparie les types requête/réponse avant le calcul, ce que la traduction ne fait pas.':
    'The computation follows the Community ID v1 specification (VRL’s community_id function); for ICMP, Elasticsearch pairs the request/reply types before computing, which the translation does not do.',
  'Les deux s’appuient sur les expressions d’uap-core, mais dans des versions qui peuvent différer : vérifiez les navigateurs récents. properties et regex_file ne sont pas repris.':
    'Both rely on the expressions of uap-core, but in versions that may differ: check recent browsers. properties and regex_file are not carried over.',
  'propriété{0} {1} inconnue{2} pour une base {3} (Elasticsearch refuse ce pipeline)':
    '{0?properties|property} {1} unknown for a {3} database (Elasticsearch refuses this pipeline)',
  'La table d’enrichissement de Vector ne donne pas le réseau (CIDR) de la plage MaxMind : la propriété network n’est pas écrite.':
    'Vector’s enrichment table does not give the network (CIDR) of the MaxMind range: the network property is not written.',
  'geoip → table d’enrichissement': 'geoip → enrichment table',
  'Une table geoip ({0}) est déclarée dans enrichment_tables : montez la base MaxMind dans le conteneur Vector : sans elle, Vector refuse la configuration (error[E401]) ; le nom du continent est déduit de son code).':
    'A geoip table ({0}) is declared in enrichment_tables: mount the MaxMind database in the Vector container; without it, Vector refuses the configuration (error[E401]). The name of the continent is derived from its code.',
  'option target_fields absente': 'option target_fields missing',
  'caractère de citation « {0} » : parse_csv de VRL ne connaît que "':
    'quote character “{0}”: VRL’s parse_csv only knows "',
  'parse_csv de VRL suit le format CSV standard ; Elasticsearch tolère moins les guillemets au milieu d’une cellule.':
    'VRL’s parse_csv follows the standard CSV format; Elasticsearch is less tolerant of quotes in the middle of a cell.',
  'Le document change de destination (%_index, data_stream.*) et le pipeline s’arrête ; Elasticsearch jouerait ensuite le pipeline par défaut de la nouvelle destination, ce que la traduction ne fait pas.':
    'The document changes destination (%_index, data_stream.*) and the pipeline stops; Elasticsearch would then run the default pipeline of the new destination, which the translation does not do.',
  'option fields absente': 'option fields missing',
  'méthode {0} : VRL n’a pas de MurmurHash3': 'method {0}: VRL has no MurmurHash3',
  'L’empreinte est calculée comme par Elasticsearch pour le texte, les entiers, les booléens et les listes ou tables de premier niveau ; un nombre décimal, une date ou une imbrication plus profonde donnent une empreinte différente (mais stable).':
    'The fingerprint is computed as Elasticsearch does for text, integers, booleans and top-level lists or maps; a decimal number, a date or deeper nesting gives a different (but stable) fingerprint.',
  'L’empreinte servait d’identifiant de document (_id) à Elasticsearch : elle est rangée dans %_id, que la table ClickHouse ne reçoit pas ; une table ReplacingMergeTree peut s’en servir pour dédoublonner si vous l’écrivez dans une colonne.':
    'The fingerprint was used as the document identifier (_id) by Elasticsearch: it is stored in %_id, which the ClickHouse table does not receive; a ReplacingMergeTree table can use it to deduplicate if you write it to a column.',
  'Pipeline d’ingestion {0}{1}': 'Ingest pipeline {0}{1}',
  'Échec non rattrapé : Elasticsearch refuse le document ; il est rendu tel qu’il est arrivé, avec la cause':
    'Uncaught failure: Elasticsearch refuses the document; it is returned as it came in, with the cause',
  entrée: 'input',
  'Pipeline « {0} » défini deux fois': 'Pipeline “{0}” defined twice',
  'La dernière définition lue est gardée, comme le ferait un second PUT.':
    'The last definition read is kept, as a second PUT would do.',
  'Lecture impossible': 'Cannot be read',
  'aucun pipeline d’ingestion lisible': 'no readable ingest pipeline',
  'Pipeline trop imbriqué': 'Pipeline nested too deep',
  'La traduction a dépassé la profondeur permise.': 'The translation exceeded the allowed depth.',
  '\n# ---- transform suivant ----\n': '\n# ---- next transform ----\n',
  'Métadonnées _index, _id…': 'Metadata _index, _id…',
  'Les métadonnées du document (ctx._index…) sont rangées dans celles de l’événement Vector (%_index…), sans être écrites dans la table.':
    'The metadata of the document (ctx._index…) is stored in the metadata of the Vector event (%_index…), without being written to the table.',
  'Un document supprimé par drop n’est pas écrit : le programme s’arrête (abort) et Vector écarte l’événement.':
    'A document removed by drop is not written: the program stops (abort) and Vector drops the event.',
  'Pipelines appelés seulement': 'Pipelines that are only called',
  '{0} : appelé{1} par un pipeline qui n’est pas traduit.': '{0}: called by a pipeline that is not translated.',
  'Certificats clients de la source': 'Client certificates of the source',
  'Aucune ca_file : Vector vérifiera les certificats clients avec les autorités du système.':
    'No ca_file: Vector will check client certificates against the system authorities.',
  'Source Elastic Agent sans TLS': 'Elastic Agent source without TLS',
  'Vector écoute sur {0} en clair : tout hôte qui atteint ce port peut y envoyer des documents. Renseignez vector.ingest_source.tls (crt_file et key_file, et verify_client avec ca_file pour exiger un certificat des agents), restreignez vector.ingest_source.address, et activez ssl dans la sortie Logstash d’Elastic Agent.':
    'Vector listens on {0} in clear text: any host that reaches this port can send documents to it. Fill in vector.ingest_source.tls (crt_file and key_file, and verify_client with ca_file to require a certificate from the agents), restrict vector.ingest_source.address, and enable ssl in the Logstash output of Elastic Agent.',
  'Elastic Agent, Beats': 'Elastic Agent, Beats',
  'Aiguillage de « {0} »': 'Routing of “{0}”',
  'Ce nom ne suit pas la convention des intégrations (logs-<dataset>-<version>) : seuls les événements dont @metadata.pipeline vaut « {0} » y passent. Elastic Agent choisit le pipeline par le modèle d’index du data stream : adaptez la condition au besoin.':
    'This name does not follow the convention of the integrations (logs-<dataset>-<version>): only events whose @metadata.pipeline is “{0}” go through it. Elastic Agent chooses the pipeline through the index template of the data stream: adapt the condition if needed.',
  Aiguillage: 'Routing',
  Bilan: 'Summary',
  'échecs à part': 'failures set aside',
  Sortie: 'Output',
  'Mise en forme ClickHouse': 'ClickHouse formatting',
  'colonnes de la table': 'table columns',
  'Documents en échec': 'Failed documents',
  'Un document qu’Elasticsearch aurait refusé est écrit dans /var/lib/vector/ingest-echecs-*.ndjson tel qu’il est arrivé, avec la cause dans les métadonnées (%ingest_failure) : remplacez cette sortie par la vôtre.':
    'A document that Elasticsearch would have refused is written to /var/lib/vector/ingest-echecs-*.ndjson as it came in, with the cause in the metadata (%ingest_failure): replace this output with your own.',
  'Sortie console': 'Console output',
  'Les documents traités sont écrits sur la sortie standard : remplacez le sink « sortie » par la destination voulue, ou choisissez vector.elasticsearch_output: clickhouse pour écrire dans ClickHouse.':
    'Processed documents are written to standard output: replace the “sortie” sink with the destination you want, or choose vector.elasticsearch_output: clickhouse to write to ClickHouse.',
  'depuis {0} pipeline{1} d’ingestion Elasticsearch': 'from {0} Elasticsearch ingest {0:pipeline|pipelines}',
  '{0} pipeline{1} traduit{2} en VRL{3}.': '{0} {0:pipeline|pipelines} translated to VRL{3}.',
  ', {0} appelé{1} en place': ', {0} called in place',
  'Script reconnu : valeurs vides retirées à toute profondeur':
    'Script recognized: empty values removed at every depth',
  'Script de nettoyage': 'Cleaning script',
  '{0} : les valeurs retirées diffèrent entre objets et listes ; la traduction retire les mêmes partout.':
    '{0}: the removed values differ between objects and lists; the translation removes the same ones everywhere.',
  '{0} : le script ne retire les valeurs que des objets ; compact de VRL les retire aussi des listes (un null dans une liste disparaît).':
    '{0}: the script only removes values from objects; VRL’s compact also removes them from lists (a null in a list disappears).',
  'Script de nettoyage reconnu': 'Cleaning script recognized',
  'Le script Painless qui retire les valeurs vides à toute profondeur devient compact (et map_values pour les valeurs sentinelles) en VRL.':
    'The Painless script that removes empty values at every depth becomes compact (and map_values for sentinel values) in VRL.',
  // src/engine/kibana.js
  'ligne {0} : JSON invalide ({1})': 'line {0}: invalid JSON ({1})',
  'objet sans type ni attributs{0}': 'object without a type or attributes{0}',
  'filtre {0}{1}': 'filter {0}{1}',
  inconnu: 'unknown',
  ' sur {0}': ' on {0}',
  'Forme de filtre non reconnue : à reprendre à la main.': 'Unrecognized filter form: to rework by hand.',
  'filtre géographique': 'geographic filter',
  'Les filtres de carte (forme, polygone, rectangle) supposent une colonne géographique : vérifiez leur traduction.':
    'Map filters (shape, polygon, rectangle) assume a geographic column: check their translation.',
  'requête en {0}': 'query in {0}',
  'Seuls KQL et Lucene se traduisent ; une requête ES|QL ou SQL se réécrit en SQL ClickHouse.':
    'Only KQL and Lucene are translated; an ES|QL or SQL query has to be rewritten in ClickHouse SQL.',
  'requête KQL': 'KQL query',
  'intervalle « {0} »': 'interval “{0}”',
  'intervalle « {0} » (multiple d’une unité calendaire)': 'interval “{0}” (multiple of a calendar unit)',
  'Elasticsearch n’accepte pas un multiple de semaine, de mois ou d’année : intervalle à choisir à la main.':
    'Elasticsearch does not accept a multiple of a week, a month or a year: choose an interval by hand.',
  'fuseau des tranches de jours': 'time zone of the day buckets',
  'Kibana découpe les jours dans le fuseau de son paramètre dateFormat:tz, celui du navigateur par défaut ; la traduction les découpe en UTC. Indiquez le fuseau (option --timezone, ou le paramètre exporté avec les objets) pour des tranches identiques.':
    'Kibana cuts days in the time zone of its dateFormat:tz setting, the browser’s by default; the translation cuts them in UTC. Give the time zone (--timezone option, or the setting exported with the objects) to get identical buckets.',
  'intervalle automatique': 'automatic interval',
  'Kibana calcule l’intervalle d’après la période affichée. La traduction retient {0}, l’intervalle de la période par défaut du tableau de bord ({1}) ; dans Grafana, $__interval le recalcule à chaque affichage.':
    'Kibana computes the interval from the displayed time range. The translation uses {0}, the interval for the default time range of the dashboard ({1}); in Grafana, $__interval computes it again on each display.',
  filtres: 'filters',
  'Un rectangle de carte suppose une colonne géographique : vérifiez la traduction de la condition sur les coordonnées.':
    'A map rectangle assumes a geographic column: check the translation of the condition on the coordinates.',
  'mesure single_percentile_rank sans valeur': 'single_percentile_rank metric without a value',
  'Le rang de centile de {0} n’a pas de valeur lisible : la mesure est à recréer.':
    'The percentile rank of {0} has no readable value: the metric has to be recreated.',
  'la mesure': 'the metric',
  'mesure filtered_metric illisible': 'unreadable filtered_metric metric',
  'La mesure filtrée n’a pas son filtre ou sa mesure (customBucket, customMetric) : elle est à recréer avec une agrégation conditionnelle (avgIf, countIf…).':
    'The filtered metric lacks its filter or its metric (customBucket, customMetric): recreate it with a conditional aggregation (avgIf, countIf…).',
  'top_hits agrégé ({0})': 'aggregated top_hits ({0})',
  'Kibana combine les valeurs des documents retenus ; la traduction renvoie les documents.':
    'Kibana combines the values of the retained documents; the translation returns the documents.',
  'Les mesures géographiques se réécrivent avec les fonctions de ClickHouse (min et max des coordonnées, moyenne).':
    'Geographic metrics are rewritten with ClickHouse functions (min and max of the coordinates, average).',
  'La mesure « {0} » de Kibana n’a pas de traduction automatique.':
    'Kibana’s “{0}” metric has no automatic translation.',
  'Le regroupement par préfixe d’adresse IP{0} n’a pas de traduction automatique : la clé se calcule avec IPv4CIDRToRange (ou IPv6CIDRToRange) et la longueur de préfixe. Le niveau est absent du SQL produit.':
    'Grouping by IP address prefix{0} has no automatic translation: the key is computed with IPv4CIDRToRange (or IPv6CIDRToRange) and the prefix length. The level is missing from the SQL produced.',
  'Le regroupement par série temporelle (identifiant _tsid d’un index en mode time series) n’a pas de traduction automatique : sur ClickHouse, regroupez par les colonnes qui identifient une série (les dimensions de la clé de tri). Le niveau est absent du SQL produit.':
    'Grouping by time series (the _tsid identifier of an index in time series mode) has no automatic translation: on ClickHouse, group by the columns that identify a series (the dimensions of the sorting key). The level is missing from the SQL produced.',
  'Le calcul porte sur un histogramme : la visualisation n’en a pas au dernier niveau.':
    'The computation relies on a histogram: the visualization has none at its last level.',
  'Le {0} n’a pas de regroupement ou de mesure lisible (customBucket, customMetric) : à réécrire par une sous-requête sur les groupes.':
    'The {0} has no readable grouping or metric (customBucket, customMetric): rewrite it with a subquery over the groups.',
  'Le moteur calcule la moyenne, la somme, le minimum ou le maximum des groupes à la racine seulement ; ici le pipeline est sous un autre regroupement. Le SQL des groupes est produit, le résultat du pipeline s’obtient par une sous-requête dessus.':
    'The engine computes the average, sum, minimum or maximum of the groups at the root only; here the pipeline sits under another grouping. The SQL of the groups is produced; get the result of the pipeline with a subquery over it.',
  Nombre: 'Count',
  'Nombre de': 'Count of',
  'Moyenne de': 'Average of',
  'Somme de': 'Sum of',
  'Minimum de': 'Minimum of',
  'Maximum de': 'Maximum of',
  'Valeurs distinctes de': 'Distinct values of',
  'Médiane de': 'Median of',
  'Taux de': 'Rate of',
  'Écart type de': 'Standard deviation of',
  'Dernière valeur de': 'Last value of',
  'barres verticales': 'vertical bars',
  'barres horizontales': 'horizontal bars',
  tableau: 'table',
  métrique: 'metric',
  'carte de chaleur': 'heat map',
  'nuage de mots': 'word cloud',
  'carte de régions': 'region map',
  'carte de tuiles': 'tile map',
  contrôles: 'controls',
  'vue de données absente de l’export': 'data view missing from the export',
  'L’objet lit la vue de données {0}, qui n’est pas dans le fichier : la table est devinée et les types des champs sont inconnus. Exportez les objets avec leurs objets liés.':
    'The object reads the data view {0}, which is not in the file: the table is guessed and the types of the fields are unknown. Export the objects with their related objects.',
  'mesure TSVB {0}': 'TSVB metric {0}',
  'La mesure « {0} » de TSVB se réécrit à la main.': 'The TSVB metric “{0}” has to be rewritten by hand.',
  'Les bornes de l’écart type (upper, lower, band) se calculent à partir de la moyenne et de l’écart type.':
    'The bounds of the standard deviation (upper, lower, band) are computed from the average and the standard deviation.',
  'dérivée par {0} (TSVB)': 'derivative per {0} (TSVB)',
  'TSVB ramène la dérivée à {0} ; la traduction donne la différence par tranche : divisez par la durée de la tranche exprimée en {1}.':
    'TSVB scales the derivative to {0}; the translation gives the difference per bucket: divide by the length of the bucket expressed in {1}.',
  'moyenne mobile {0} (TSVB)': 'moving average {0} (TSVB)',
  'La traduction calcule une moyenne mobile simple.': 'The translation computes a simple moving average.',
  'taux par {0} (TSVB)': 'rate per {0} (TSVB)',
  'TSVB ramène le taux à {0} ; la traduction donne l’accroissement par tranche : divisez par la durée de la tranche exprimée en {1}.':
    'TSVB scales the rate to {0}; the translation gives the increase per bucket: divide by the length of the bucket expressed in {1}.',
  'Le rapport porte sur {0} de {1} sous deux filtres : à écrire avec {2}If.':
    'The ratio applies {0} of {1} under two filters: write it with {2}If.',
  'Formule TinyMath « {0} » : seules les quatre opérations sur params.x se traduisent automatiquement.':
    'TinyMath formula “{0}”: only the four operations on params.x are translated automatically.',
  'top_hit combiné ({0})': 'combined top_hit ({0})',
  'TSVB combine les valeurs des documents retenus ; la traduction renvoie le premier.':
    'TSVB combines the values of the retained documents; the translation returns the first one.',
  'L’agrégation entre séries se calcule sur le résultat de chaque série : à reprendre.':
    'The aggregation across series is computed on the result of each series: to rework.',
  'Le texte et ses variables se recréent dans un panneau texte ; les séries sont traduites ci-dessous.':
    'The text and its variables have to be recreated in a text panel; the series are translated below.',
  '{0} annotation(s) à recréer (requête d’annotations de Grafana).':
    '{0} annotation(s) to recreate (Grafana annotation query).',
  'TSVB sur la vue de données par défaut': 'TSVB on the default data view',
  'Le panneau ne nomme pas d’index : Kibana lit la vue de données par défaut de l’espace, {0}.':
    'The panel names no index: Kibana reads the default data view of the space, {0}.',
  '{0} d’après les paramètres exportés': '{0} according to the exported settings',
  'supposée être {0}, la seule vue de l’export': 'assumed to be {0}, the only view in the export',
  'Le panneau ne nomme pas d’index : Kibana lit la vue de données par défaut de l’espace, inconnue ici. La table par défaut est utilisée.':
    'The panel names no index: Kibana reads the default data view of the space, unknown here. The default table is used.',
  'valeur de la dernière tranche (TSVB)': 'value of the last bucket (TSVB)',
  'Le panneau affiche la valeur de la dernière tranche de temps : le SQL renvoie toutes les tranches, retenez la dernière (ORDER BY … DESC LIMIT 1).':
    'The panel shows the value of the last time bucket: the SQL returns every bucket, keep the last one (ORDER BY … DESC LIMIT 1).',
  'filtres globaux ignorés (TSVB)': 'global filters ignored (TSVB)',
  'Le panneau ignore la requête et les filtres du tableau de bord.':
    'The panel ignores the query and the filters of the dashboard.',
  'TSVB sans champ de temps': 'TSVB without a time field',
  'Ni le panneau ni la vue de données ne nomment le champ de temps des tranches.':
    'Neither the panel nor the data view names the time field of the buckets.',
  'intervalle minimal {0} (TSVB)': 'minimum interval {0} (TSVB)',
  'TSVB choisit l’intervalle d’après la période, sans descendre sous ce minimum.':
    'TSVB chooses the interval from the time range, without going below this minimum.',
  'tri des groupes TSVB': 'sort of the TSVB groups',
  'Les groupes sont triés par la mesure {0}, recalculée sur la période : la traduction les trie par nombre de documents.':
    'Groups are sorted by the metric {0}, computed again over the time range: the translation sorts them by document count.',
  'valeur fixe (TSVB)': 'fixed value (TSVB)',
  'La série « {0} » affiche la valeur {1} : une constante à recréer dans le panneau.':
    'The series “{0}” shows the value {1}: a constant to recreate in the panel.',
  'dernière tranche écartée (TSVB)': 'last bucket dropped (TSVB)',
  'TSVB masque par défaut la dernière tranche, incomplète ; le SQL la renvoie.':
    'TSVB hides the last bucket by default, as it is incomplete; the SQL returns it.',
  'Série {0}': 'Series {0}',
  'carte choroplèthe': 'choropleth map',
  mosaïque: 'mosaic',
  'fonction de formule « {0} » sans traduction automatique': 'formula function “{0}” without an automatic translation',
  ' Requête : {0}': ' Query: {0}',
  'Lens sans couche de données': 'Lens without a data layer',
  'L’état de la visualisation ne contient aucune couche formBased ou indexpattern.':
    'The state of the visualization contains no formBased or indexpattern layer.',
  'colonne Lens « {0} »': 'Lens column “{0}”',
  '« {0} » demande un histogramme de dates': '“{0}” requires a date histogram',
  'formule sans arbre de calcul (tinymathAst)': 'formula without a computation tree (tinymathAst)',
  'opération « {0} » sans traduction automatique': 'operation “{0}” without an automatic translation',
  'décalage temporel (time shift)': 'time shift',
  '« {0} » compare à la période décalée de {1} : une seconde requête sur cette période est nécessaire.':
    '“{0}” compares with the time range shifted by {1}: a second query over that range is needed.',
  '« {0} » n’a pas de traduction automatique.': '“{0}” has no automatic translation.',
  'Couche {0}': 'Layer {0}',
  'regroupement sur plusieurs champs': 'grouping on several fields',
  'La règle groupe par plusieurs champs ; la traduction groupe par le premier.':
    'The rule groups by several fields; the translation groups by the first one.',
  'règle ES|QL': 'ES|QL rule',
  'La requête ES|QL de la règle se réécrit en SQL ClickHouse.{0}':
    'The ES|QL query of the rule has to be rewritten in ClickHouse SQL.{0}',
  'requête de la règle': 'query of the rule',
  'esQuery n’est pas un JSON lisible.': 'esQuery is not readable JSON.',
  'agrégations de la requête de la règle': 'aggregations of the rule’s query',
  'La règle évalue le nombre de documents (ou la mesure choisie) ; les agrégations écrites dans esQuery ne servent qu’au contexte des actions.':
    'The rule evaluates the number of documents (or the chosen metric); the aggregations written in esQuery only feed the context of the actions.',
  'index de la règle de logs': 'index of the logs rule',
  'La règle lit la source de l’application Logs, configurée hors de la règle : {0} (valeur par défaut de Kibana) est supposé.':
    'The rule reads the source of the Logs application, configured outside the rule: {0} (Kibana’s default value) is assumed.',
  'critère {0}': 'criterion {0}',
  'Critère sur {0} sans traduction automatique.': 'Criterion on {0} without an automatic translation.',
  'règle de logs par rapport': 'ratio logs rule',
  'Le rapport de deux requêtes (ratio) se calcule par countIf : à reprendre.':
    'The ratio of two queries is computed with countIf: to rework.',
  'seuil personnalisé à plusieurs mesures': 'custom threshold with several metrics',
  'Les critères multiples et les équations entre mesures (A / B…) se réécrivent en SQL : à reprendre.':
    'Multiple criteria and equations between metrics (A / B…) have to be rewritten in SQL: to rework.',
  'logique de détection (Security)': 'detection logic (Security)',
  'La règle {0} (seuils, séquences, suppression des doublons, signaux) se recrée dans l’outil cible ; seule sa requête est traduite.':
    'The {0} rule (thresholds, sequences, duplicate suppression, signals) has to be recreated in the target tool; only its query is translated.',
  'règle {0}': 'rule {0}',
  'de type inconnu': 'of unknown type',
  'Type de règle sans traduction automatique : ses critères se recréent dans l’outil d’alerte cible.':
    'Rule type without an automatic translation: its criteria have to be recreated in the target alerting tool.',
  'Vue de données': 'Data view',
  Recherche: 'Search',
  'Requête enregistrée': 'Saved query',
  Visualisation: 'Visualization',
  Carte: 'Map',
  Liens: 'Links',
  'Tableau de bord': 'Dashboard',
  'Règle d’alerte': 'Alert rule',
  'Règle de détection': 'Detection rule',
  Connecteur: 'Connector',
  Graph: 'Graph',
  Autre: 'Other',
  '-- {0}, avec la décision de la règle\n{1};': '-- {0}, with the decision of the rule\n{1};',
  contrôle: 'control',
  'curseur de temps': 'time slider',
  'Le curseur de temps se remplace par le sélecteur de période de l’outil cible.':
    'The time slider is replaced by the time range picker of the target tool.',
  'contrôle ES|QL « {0} »': 'ES|QL control “{0}”',
  'contrôle {0}': 'control {0}',
  'sans type': 'without a type',
  'Type de contrôle sans traduction automatique{0} : à recréer avec une variable de l’outil cible.':
    'Control type without an automatic translation{0}: recreate it with a variable of the target tool.',
  ' (champ {0})': ' (field {0})',
  'contrôle « {0} » sans champ lisible': 'control “{0}” without a readable field',
  'Le contrôle ne dit pas quel champ il filtre (champ absent ou écrit dans un format que Passerelle ne lit pas) : sa liste de valeurs n’est pas traduite.':
    'The control does not say which field it filters (field missing or written in a format Passerelle does not read): its list of values is not translated.',
  'Contrôle « {0} »': 'Control “{0}”',
  'valeur enregistrée du contrôle « {0} »': 'saved value of the control “{0}”',
  'Le contrôle filtre le tableau de bord sur {0} : valeur par défaut de la variable à recréer.':
    'The control filters the dashboard on {0}: default value of the variable to recreate.',
  'champ de temps {0}': 'time field {0}',
  'sans champ de temps': 'without a time field',
  'Champs calculés ({0})': 'Computed fields ({0})',
  ', {0} champs': ', {0} fields',
  'Onglet « {0} »': 'Tab “{0}”',
  'requête sans vue de données': 'query without a data view',
  'Une requête enregistrée s’applique à la vue de données de l’écran qui la charge : la table par défaut est utilisée pour la vérifier.':
    'A saved query applies to the data view of the screen that loads it: the default table is used to check it.',
  'L’expression se réécrit en SQL (une requête par série) : {0}':
    'The expression has to be rewritten in SQL (one query per series): {0}',
  'recherche enregistrée absente de l’export': 'saved search missing from the export',
  'La visualisation part de la recherche {0}, absente du fichier : sa requête et ses filtres manquent. Exportez les objets avec leurs objets liés.':
    'The visualization starts from the search {0}, missing from the file: its query and its filters are lacking. Export the objects with their related objects.',
  ', depuis une recherche': ', from a search',
  'La carte se recrée dans l’outil cible (Geomap de Grafana) à partir des coordonnées ou des codes de région renvoyés.':
    'The map has to be recreated in the target tool (Grafana Geomap) from the returned coordinates or region codes.',
  'La carte se recrée dans l’outil cible (Geomap de Grafana) à partir des codes de région renvoyés.':
    'The map has to be recreated in the target tool (Grafana Geomap) from the returned region codes.',
  'Les annotations se recréent avec les annotations de Grafana.': 'Annotations are recreated with Grafana annotations.',
  'lignes de référence': 'reference lines',
  ', désactivée': ', disabled',
  '{0} action{1} à recréer': '{0} {0:action|actions} to recreate',
  'Notifications ({0}) à recréer dans l’outil d’alerte cible{1}.':
    'Notifications ({0}) to recreate in the target alerting tool{1}.',
  ', avec la planification « toutes les {0} »': ', with the schedule “every {0}”',
  'La règle s’évalue toutes les {0} : à reproduire dans l’outil cible.':
    'The rule is evaluated every {0}: reproduce this in the target tool.',
  'logique de détection à recréer': 'detection logic to recreate',
  'Planification ({0}), gravité, suppression des doublons et création des signaux se recréent dans l’outil cible ; la requête est traduite.':
    'Schedule ({0}), severity, duplicate suppression and signal creation have to be recreated in the target tool; the query is translated.',
  'requête enregistrée de la règle': 'saved query of the rule',
  'La règle lit la requête enregistrée {0} : exportez-la.': 'The rule reads the saved query {0}: export it.',
  Détection: 'Detection',
  'seuil sur plusieurs champs': 'threshold on several fields',
  'La traduction groupe par le premier champ.': 'The translation groups by the first field.',
  'seuil de cardinalité': 'cardinality threshold',
  'Le seuil porte sur un nombre de valeurs distinctes : HAVING uniqExact(…) à écrire.':
    'The threshold applies to a number of distinct values: HAVING uniqExact(…) to write.',
  'règle de détection {0}': 'detection rule {0}',
  '{0} se réécrit dans l’outil cible.{1}': '{0} has to be rewritten in the target tool.{1}',
  'Une séquence EQL': 'An EQL sequence',
  'Une requête ES|QL': 'An ES|QL query',
  'Une détection par apprentissage automatique': 'A machine learning detection',
  'Une correspondance avec des indicateurs de menace': 'A threat indicator match',
  'Une détection de nouvelles valeurs': 'A detection of new values',
  'Ce type de règle': 'This type of rule',
  '{0} panneau{1}': '{0} {0:panel|panels}',
  ', période {0} → {1}': ', time range {0} → {1}',
  'panneau absent de l’export': 'panel missing from the export',
  'Le panneau{0} ({1} {2}) n’est pas dans le fichier. Exportez les objets avec leurs objets liés.':
    'The panel{0} ({1} {2}) is not in the file. Export the objects with their related objects.',
  'Panneau {0}': 'Panel {0}',
  'panneau {0}': 'panel {0}',
  'panneau {0} au format non lu': 'panel {0} in a format that is not read',
  'La configuration du panneau ({0}) n’a pas l’objet « {1} » d’un export d’objets sauvegardés : elle est écrite dans le format aplati de l’API (« as code ») ou dans un format que Passerelle ne lit pas encore, et sa requête n’est pas lue. Le panneau est à recréer.':
    'The configuration of the panel ({0}) does not have the “{1}” object of a saved objects export: it is written in the flattened format of the API (“as code”) or in a format Passerelle does not read yet, and its query is not read. The panel has to be recreated.',
  panneau: 'panel',
  'Type de panneau sans traduction automatique : à recréer.':
    'Panel type without an automatic translation: to recreate.',
  'filtre commun du tableau de bord': 'common filter of the dashboard',
  'Le tableau de bord ajoute sa requête et ses filtres à chaque panneau. Ils sont inclus dans le SQL des panneaux par valeur ; pour les panneaux par référence, ajoutez la condition ci-dessous à leur requête (ou recréez-la en variable).':
    'The dashboard adds its query and its filters to each panel. They are included in the SQL of panels by value; for panels by reference, add the condition below to their query (or recreate it as a variable).',
  'Filtre commun': 'Common filter',
  'fichier {0}': 'file {0}',
  'Les éléments Canvas (expressions, requêtes essql et esdocs) se recréent dans l’outil cible.':
    'Canvas elements (expressions, essql and esdocs queries) have to be recreated in the target tool.',
  'L’exploration de relations (significant_terms en cascade) n’a pas d’équivalent direct.':
    'Exploring relations (cascading significant_terms) has no direct equivalent.',
  'connecteur à recréer': 'connector to recreate',
  'Le connecteur {0} (destination des notifications) se recrée dans l’outil d’alerte cible ; ses secrets ne sont pas exportés.':
    'The connector {0} (destination of the notifications) has to be recreated in the target alerting tool; its secrets are not exported.',
  'type d’objet {0}': 'object type {0}',
  'Type d’objet que Passerelle ne lit pas : à examiner.': 'Object type that Passerelle does not read: to examine.',
  'objet illisible': 'unreadable object',
  'L’objet n’a pas pu être analysé : {0}': 'The object could not be parsed: {0}',
  'Type à recréer.': 'Type to recreate.',
  'Exportez les objets liés.': 'Export the related objects.',
  '(table par défaut)': '(default table)',
  'Tables à déclarer': 'Tables to declare',
  '{0} : aucune correspondance dans clickhouse.index_mapping, la table est devinée. Déclarez-les dans la configuration (passerelle schema ddl génère tables et profils depuis les mappings).':
    '{0}: no mapping in clickhouse.index_mapping, the table is guessed. Declare them in the configuration (passerelle schema ddl generates tables and profiles from the mappings).',
  'Objets liés absents': 'Missing related objects',
  'Des objets citent une vue de données, une recherche ou un panneau absents du fichier : réexportez avec « Inclure les objets liés ».':
    'Some objects refer to a data view, a search or a panel missing from the file: export again with “Include related objects”.',
  '# Inventaire de migration Kibana vers ClickHouse': '# Kibana to ClickHouse migration inventory',
  '{0} objet{1} à migrer, {2} requête{3} traduite{4}.':
    '{0} {0:object|objects} to migrate, {2} {2:query|queries} translated.',
  'Non comptés (sans requête à migrer) : {0}.': 'Not counted (no query to migrate): {0}.',
  'Lignes illisibles : {0} ({1}{2}).': 'Unreadable lines: {0} ({1}{2}).',
  '## Synthèse': '## Summary',
  '| Type | Objets | Prêts | À vérifier | À reprendre | Non reconnus |':
    '| Type | Objects | Ready | To review | To rework | Unrecognized |',
  '*Prête* : traduction directe. *À vérifier* : traduite, avec un écart de comportement à confirmer. *À reprendre* : une partie ne se traduit pas et s’écrit à la main. *Non reconnue* : objet que Passerelle ne lit pas.':
    '*Ready*: direct translation. *To review*: translated, with a difference in behavior to confirm. *To rework*: a part cannot be translated and has to be written by hand. *Unrecognized*: an object that Passerelle does not read.',
  '## Prérequis': '## Prerequisites',
  '- **{0}** ({1} objet{2}) : {3}': '- **{0}** ({1} {1:object|objects}): {3}',
  '## Principaux points à reprendre': '## Main points to rework',
  '| Point | Objets |': '| Point | Objects |',
  '## Tableaux de bord': '## Dashboards',
  '| Tableau de bord | Panneaux | Verdict |': '| Dashboard | Panels | Verdict |',
  '## Objets': '## Objects',
  '| Type | Objet | Nature | Verdict |': '| Type | Object | Kind | Verdict |',
  '## Champs cités, par vue de données': '## Fields used, by data view',
  '- **{0}** → {1}{2} : {3} objet{4}. {5}{6}.': '- **{0}** → {1}{2}: {3} {3:object|objects}. {5}{6}.',
  ' (table devinée)': ' (table guessed)',
  '## Détail par objet': '## Details by object',
  ' Vue de données : {0}.': ' Data view: {0}.',
  ' Table : {0}.': ' Table: {0}.',
  ' Utilisé par {0} tableau{1} de bord.': ' Used by {0} {0:dashboard|dashboards}.',
  Identifiant: 'Identifier',
  Titre: 'Title',
  'Points à reprendre': 'Points to rework',
  'Points à vérifier': 'Points to review',
  ' — vue de données {0}': ' — data view {0}',
  Prérequis: 'Prerequisites',
  'Principaux points à reprendre': 'Main points to rework',
  Point: 'Point',
  Objets: 'Objects',
  'Tableaux de bord': 'Dashboards',
  Panneaux: 'Panels',
  Verdict: 'Verdict',
  'Inventaire Kibana': 'Kibana inventory',
  'Inventaire de migration Kibana vers ClickHouse': 'Kibana to ClickHouse migration inventory',
  '{0} objets à migrer, {1} requêtes traduites.{2}':
    '{0} {0:object|objects} to migrate, {1} {1:query|queries} translated.{2}',
  ' Non comptés (sans requête) : {0}.': ' Not counted (no query): {0}.',
  prêts: 'ready',
  'non reconnus': 'unrecognized',
  'Répartition des verdicts sur {0} objets': 'Verdicts across {0} {0:object|objects}',
  'Synthèse par type': 'Summary by type',
  Prêts: 'Ready',
  'Non reconnus': 'Unrecognized',
  'Filtrer par verdict': 'Filter by verdict',
  Tous: 'All',
  Objet: 'Object',
  'Détail par objet': 'Details by object',
  objet: 'object',
  // src/engine/kql.js
  '« ) » attendue': '“)” expected',
  '« } » attendue': '“}” expected',
  'valeur attendue après l’opérateur de comparaison': 'value expected after the comparison operator',
  'requête incomplète': 'incomplete query',
  'caractère inattendu « {0} »': 'unexpected character “{0}”',
  'valeur attendue': 'value expected',
  'fin de requête attendue, trouvé « {0} »': 'end of query expected, found “{0}”',
  'champ à motif « {0} »': 'pattern field “{0}”',
  'Kibana remplace un nom de champ à motif par les champs de la vue de données qui y correspondent. La liste des champs n’est pas dans l’export : écrivez les champs voulus.':
    'Kibana replaces a pattern field name with the matching fields of the data view. The list of fields is not in the export: write the fields you want.',
  'recherche sans nom de champ': 'search without a field name',
  'Kibana cherche une valeur sans champ dans tous les champs (index.query.default_field, * par défaut) ; la traduction la cherche dans les champs texte de la configuration (text_fields).':
    'Kibana searches a value without a field in all the fields (index.query.default_field, * by default); the translation searches it in the text fields of the configuration (text_fields).',
  'KQL : nœud {0} inconnu': 'KQL: unknown node {0}',
  // src/engine/logstash.js
  'Ligne {0} : {1}': 'Line {0}: {1}',
  'imbrication sur plus de {0} niveaux': 'nested more than {0} levels deep',
  ' (trouvé « {0} »)': ' (found “{0}”)',
  'identifiant attendu': 'identifier expected',
  '« } » attendu pour {0}': '“}” expected for {0}',
  '« { » attendu après « {0} »': '“{” expected after “{0}”',
  'section inconnue « {0} » (input, filter ou output attendu)':
    'unknown section “{0}” (input, filter or output expected)',
  'Nom de champ dynamique': 'Dynamic field name',
  'add_field « {0} » : un nom calculé n’est pas pris en charge, champ ignoré.':
    'add_field “{0}”: a computed name is not supported, field ignored.',
  'Logstash capture ses champs sous des noms ECS ; la traduction garde les noms historiques de parse_grok. Vérifiez les noms attendus en aval, ou passez le filtre en ecs_compatibility => disabled.':
    'Logstash captures its fields under ECS names; the translation keeps the historical names of parse_grok. Check the names expected downstream, or switch the filter to ecs_compatibility => disabled.',
  'Mode ECS : captures renommées comme dans les motifs ecs-v1 de Logstash':
    'ECS mode: captures renamed as in Logstash’s ecs-v1 patterns',
  'Filtre {0} non traduit (ligne {1})': 'Filter {0} not translated (line {1})',
  'À TRADUIRE : filtre {0}, ligne {1} du pipeline Logstash':
    'TO TRANSLATE: filter {0}, line {1} of the Logstash pipeline',
  'filtre {0} non traduit': 'filter {0} not translated',
  'filtre {0} (ligne {1})': 'filter {0} (line {1})',
  'Comparaison à un nombre': 'Comparison with a number',
  'Quand le champ comparé est absent ou n’est pas un nombre, Logstash jette l’événement (avec un avertissement dans son journal). La traduction le garde et tient la condition pour fausse.':
    'When the compared field is missing or is not a number, Logstash drops the event (with a warning in its log). The translation keeps it and takes the condition as false.',
  'Assertion regex': 'Regex assertion',
  'L’expression /{0}/ utilise une assertion (lookahead/lookbehind) non prise en charge par le moteur regex de Vector.':
    'The expression /{0}/ uses an assertion (lookahead/lookbehind) that Vector’s regex engine does not support.',
  'Le filtre « {0} » n’a pas d’équivalent automatique.': 'The “{0}” filter has no automatic equivalent.',
  'Les motifs grok personnalisés stockés dans des fichiers doivent être recopiés dans pattern_definitions pour être intégrés au programme VRL.':
    'Custom grok patterns stored in files must be copied into pattern_definitions to be included in the VRL program.',
  'grok sans option match.': 'grok without a match option.',
  'Captures grok imbriquées': 'Nested grok captures',
  'Les noms [a][b] sont capturés sous un nom temporaire puis déplacés, car parse_grok produit des clés plates.':
    'Names such as [a][b] are captured under a temporary name and then moved, because parse_grok produces flat keys.',
  'date sans option match complète.': 'date without a complete match option.',
  'Format TAI64N': 'TAI64N format',
  'Non pris en charge par parse_timestamp : format ignoré.': 'Not supported by parse_timestamp: format ignored.',
  'Le format « {0} » n’a pas d’année : comme Logstash, la traduction prend l’année en cours, celle d’avant pour un événement de décembre lu en janvier, celle d’après pour un événement de janvier lu en décembre.':
    'The format “{0}” has no year: like Logstash, the translation takes the current year, the previous one for a December event read in January, the next one for a January event read in December.',
  'Tableaux dans mutate': 'Arrays in mutate',
  'Sur un champ qui contient un tableau, Logstash applique l’opération à chaque élément ; la traduction laisse le tableau tel quel.':
    'On a field that contains an array, Logstash applies the operation to each element; the translation leaves the array as it is.',
  'Type « {0} » inconnu pour {1}.': 'Unknown type “{0}” for {1}.',
  'Le format numérique européen (virgule décimale) n’est pas géré : remplacez la virgule avant la conversion.':
    'The European number format (decimal comma) is not handled: replace the comma before the conversion.',
  'Conversion impossible dans mutate': 'Impossible conversion in mutate',
  'Une valeur qui ne se convertit pas reste telle quelle. Logstash pose en plus _mutate_error et n’applique pas la suite du mutate (add_field, add_tag…) ; la traduction l’applique.':
    'A value that cannot be converted stays as it is. Logstash also sets _mutate_error and does not apply the rest of the mutate (add_field, add_tag…); the translation applies it.',
  'kv : séparateurs multiples': 'kv: multiple separators',
  'Logstash traite « {0} » comme un ensemble de caractères ; seul le premier est utilisé par parse_key_value.':
    'Logstash treats “{0}” as a set of characters; only the first one is used by parse_key_value.',
  'kv : plusieurs séparateurs de champs': 'kv: several field separators',
  'Chaque caractère de « {0} » sépare les champs, comme dans Logstash : ils sont ramenés au premier avant l’analyse. Une valeur entre guillemets qui contiendrait l’un d’eux le verrait remplacé.':
    'Each character of “{0}” separates the fields, as in Logstash: they are all turned into the first one before parsing. A quoted value containing one of them would have it replaced.',
  'kv : séparateurs regex': 'kv: regex separators',
  'field_split_pattern / value_split_pattern ne sont pas repris.':
    'field_split_pattern / value_split_pattern are not carried over.',
  'dissect sans mapping.': 'dissect without a mapping.',
  'drop percentage': 'drop percentage',
  'L’échantillonnage aléatoire n’est pas repris : utilisez le transform sample de Vector.':
    'Random sampling is not carried over: use Vector’s sample transform.',
  'La structure produite diffère (browser.family, os.family, device.category) : adaptez les consommateurs ou remappez les champs.':
    'The structure produced differs (browser.family, os.family, device.category): adapt the consumers or remap the fields.',
  'geoip : base MaxMind à fournir': 'geoip: MaxMind database to supply',
  'La table geoip lit {0} au démarrage : montez ce fichier dans le conteneur Vector. Sans lui, Vector refuse la configuration (error[E401] invalid enum variant, sur get_enrichment_table_record). Les noms de champs suivent le format MaxMind (city_name, country_code…).':
    'The geoip table reads {0} at startup: mount this file in the Vector container. Without it, Vector refuses the configuration (error[E401] invalid enum variant, on get_enrichment_table_record). Field names follow the MaxMind format (city_name, country_code…).',
  'translate regex': 'translate regex',
  'Les clés regex ne sont pas reprises : correspondance exacte uniquement.':
    'Regex keys are not carried over: exact match only.',
  'translate sans dictionnaire.': 'translate without a dictionary.',
  'Dictionnaire externe': 'External dictionary',
  '{0} doit être converti en {1}, un CSV avec l’en-tête key,value, pour la table d’enrichissement « {2} ».':
    '{0} must be converted to {1}, a CSV with the key,value header, for the enrichment table “{2}”.',
  'Grand dictionnaire': 'Large dictionary',
  'Au-delà de quelques dizaines d’entrées, une table d’enrichissement CSV est plus lisible et plus rapide qu’une cascade de if.':
    'Beyond a few dozen entries, a CSV enrichment table is easier to read and faster than a cascade of if.',
  'MurmurHash3 n’existe pas en VRL : aucune fonction ne reproduit l’empreinte de Logstash. Choisissez une autre méthode des deux côtés, ou calculez-la en aval.':
    'MurmurHash3 does not exist in VRL: no function reproduces Logstash’s fingerprint. Choose another method on both sides, or compute it downstream.',
  'Clé HMAC hors configuration': 'HMAC key kept out of the configuration',
  'La clé de fingerprint est lue dans la variable d’environnement FINGERPRINT_KEY plutôt que stockée en clair dans la configuration.':
    'The fingerprint key is read from the environment variable FINGERPRINT_KEY rather than stored in clear text in the configuration.',
  'split dans une condition': 'split inside a condition',
  'Après unnest, la racine de l’événement devient un tableau : placez les filtres suivants dans une étape séparée.':
    'After unnest, the root of the event becomes an array: put the next filters in a separate step.',
  'unnest() crée un événement par élément du tableau, comme le filtre split.':
    'unnest() creates one event per element of the array, like the split filter.',
  'Tableaux dans truncate': 'Arrays in truncate',
  'Sur un champ qui contient un tableau, Logstash tronque chaque élément ; la traduction laisse le tableau tel quel.':
    'On a field that contains an array, Logstash truncates each element; the translation leaves the array as it is.',
  'prune avec interpolate : les expressions régulières calculées pour chaque événement n’existent pas en VRL, qui compile ses expressions à l’avance.':
    'prune with interpolate: regular expressions computed for each event do not exist in VRL, which compiles its expressions ahead of time.',
  'de_dot : le séparateur ne peut pas contenir de point (Logstash refuse la configuration).':
    'de_dot: the separator cannot contain a dot (Logstash refuses the configuration).',
  'de_dot avec fields et recursive : à reprendre en VRL (map_keys sur les champs voulus).':
    'de_dot with fields and recursive: to rework in VRL (map_keys on the fields you want).',
  'de_dot : le champ « {0} » a un point dans un nom parent ; Logstash déplace alors tout le parent, à reprendre en VRL.':
    'de_dot: the field “{0}” has a dot in a parent name; Logstash then moves the whole parent, to rework in VRL.',
  'de_dot nested sur des champs nommés': 'de_dot nested on named fields',
  'Un parent qui n’est pas un objet fait échouer le filtre dans Logstash (_de_dot_error) ; la traduction le remplace par un objet.':
    'A parent that is not an object makes the filter fail in Logstash (_de_dot_error); the translation replaces it with an object.',
  'de_dot nested : ordre des clés': 'de_dot nested: order of the keys',
  'Logstash renomme les clés dans leur ordre d’arrivée et s’arrête au premier échec ; la traduction les parcourt dans l’ordre alphabétique. Le résultat ne diffère que si un renommage échoue.':
    'Logstash renames keys in the order they arrive and stops at the first failure; the translation goes through them in alphabetical order. The result only differs if a renaming fails.',
  'Les clés sont renommées jusqu’à 10 niveaux d’objets imbriqués ; au-delà, elles restent telles quelles. Si une clé renommée rencontre une clé du même nom (a.b et a_b), la valeur gardée peut différer de Logstash, qui suit l’ordre d’arrivée des clés.':
    'Keys are renamed down to 10 levels of nested objects; beyond that, they stay as they are. If a renamed key meets a key with the same name (a.b and a_b), the value kept may differ from Logstash, which follows the order in which keys arrive.',
  'de_dot avec nested et recursive : à reprendre en VRL.': 'de_dot with nested and recursive: to rework in VRL.',
  'clone sans copie': 'clone without a copy',
  'clones est vide : Logstash ne crée aucune copie.': 'clones is empty: Logstash creates no copy.',
  'clone dans une condition': 'clone inside a condition',
  'Après clone, la racine de l’événement devient une liste : placez les filtres suivants de la branche dans une étape séparée.':
    'After clone, the root of the event becomes a list: put the next filters of the branch in a separate step.',
  'clone → plusieurs événements': 'clone → several events',
  'Le programme rend la liste [original, copies] : Vector émet un événement par élément, qui traverse la suite du pipeline.':
    'The program returns the list [original, copies]: Vector emits one event per element, which goes through the rest of the pipeline.',
  'Vector lit la variable dans son propre environnement, au moment du traitement : définissez-la dans le service Vector.':
    'Vector reads the variable from its own environment, when the event is processed: define it in the Vector service.',
  'bytes sans target : Logstash n’a pas de champ cible par défaut et ne peut pas poser la valeur.':
    'bytes without target: Logstash has no default target field and cannot set the value.',
  'bytes : decimal_separator « {0} » invalide (Logstash n’accepte que . et ,).':
    'bytes: invalid decimal_separator “{0}” (Logstash only accepts . and ,).',
  'throttle sous condition : le transform throttle de Vector s’applique à tout un flux. Sortez le filtre de la condition, ou routez d’abord les événements concernés (transform route).':
    'throttle under a condition: Vector’s throttle transform applies to a whole stream. Take the filter out of the condition, or route the events first (route transform).',
  'Forme de l’objet XML': 'Shape of the XML object',
  'parse_xml de Vector ne rend pas l’objet comme Logstash (attributs, texte des éléments, valeurs en tableaux) : vérifiez la forme attendue par la suite du traitement.':
    'Vector’s parse_xml does not return the object as Logstash does (attributes, element text, values as arrays): check the shape expected by the rest of the processing.',
  'Les expressions XPath ne sont pas reprises : naviguez dans l’objet parsé.':
    'XPath expressions are not carried over: navigate the parsed object.',
  'Le code Ruby doit être réécrit en VRL (fonctions intégrées, closures for_each / map_values). Le code d’origine est recopié en commentaire.':
    'The Ruby code must be rewritten in VRL (built-in functions, for_each / map_values closures). The original code is copied as a comment.',
  'L’agrégation d’événements corrélés se fait avec le transform reduce de Vector (group_by, merge_strategies, ends_when).':
    'Correlated events are aggregated with Vector’s reduce transform (group_by, merge_strategies, ends_when).',
  'Utilisez le transform log_to_metric de Vector.': 'Use Vector’s log_to_metric transform.',
  'Les requêtes vers Elasticsearch pendant le traitement n’ont pas d’équivalent ; préférez une table d’enrichissement.':
    'Queries to Elasticsearch during processing have no equivalent; prefer an enrichment table.',
  'Préférez une table d’enrichissement (fichier CSV mis à jour périodiquement) aux requêtes SQL par événement.':
    'Prefer an enrichment table (CSV file updated periodically) to one SQL query per event.',
  'Exportez la table de référence en CSV et déclarez-la comme table d’enrichissement.':
    'Export the reference table to CSV and declare it as an enrichment table.',
  'Les appels HTTP par événement n’ont pas d’équivalent dans un transform Vector.':
    'HTTP calls per event have no equivalent in a Vector transform.',
  'Pas d’équivalent : préférez une table d’enrichissement.': 'No equivalent: prefer an enrichment table.',
  'Pas d’équivalent : inutile dans Vector.': 'No equivalent: not needed in Vector.',
  'Secrets Kafka hors configuration': 'Kafka secrets kept out of the configuration',
  'Les identifiants présents dans sasl_jaas_config ne sont pas recopiés : ils sont lus depuis des variables d’environnement (${KAFKA_USERNAME}, ${KAFKA_PASSWORD}).':
    'The credentials found in sasl_jaas_config are not copied: they are read from environment variables (${KAFKA_USERNAME}, ${KAFKA_PASSWORD}).',
  'Truststore Java': 'Java truststore',
  '{0} (JKS) doit être converti en PEM pour Vector : keytool -exportcert -rfc.':
    '{0} (JKS) must be converted to PEM for Vector: keytool -exportcert -rfc.',
  'Entrée pipeline non traduite (ligne {0})': 'Pipeline input not translated (line {0})',
  'Les événements de l’adresse « {0} » viennent d’un autre pipeline : traduisez l’ensemble depuis pipelines.yml (passerelle ls2vector pipelines.yml), qui relie les pipelines entre eux.':
    'The events of the address “{0}” come from another pipeline: translate the whole set from pipelines.yml (passerelle ls2vector pipelines.yml), which links the pipelines together.',
  'Entrée pipeline sans adresse (ligne {0})': 'Pipeline input without an address (line {0})',
  'address est obligatoire : Logstash refuse la configuration.':
    'address is required: Logstash refuses the configuration.',
  'liaison entre pipelines': 'link between pipelines',
  'Pas d’équivalent direct : le débit se règle via fetch_wait_max_ms et librdkafka_options.':
    'No direct equivalent: throughput is tuned with fetch_wait_max_ms and librdkafka_options.',
  'Logstash lisait avec {0} threads : avec Vector, le parallélisme vient du nombre de réplicas du même groupe (au plus une par partition).':
    'Logstash was reading with {0} threads: with Vector, parallelism comes from the number of replicas in the same group (at most one per partition).',
  'Les métadonnées Kafka sont disponibles sous %kafka.topic, %kafka.partition, %kafka.offset, sans polluer l’événement.':
    'Kafka metadata is available under %kafka.topic, %kafka.partition, %kafka.offset, without cluttering the event.',
  'Les métadonnées Kafka sont copiées dans des champs _kafka_* supprimés avant l’écriture.':
    'Kafka metadata is copied into _kafka_* fields that are removed before writing.',
  'groupe {0}': 'group {0}',
  'Entrée {0} non traduite (ligne {1})': 'Input {0} not translated (line {1})',
  'Aucune source Vector équivalente n’a été choisie automatiquement.':
    'No equivalent Vector source was chosen automatically.',
  'Entrée {0}': 'Input {0}',
  'Traduite en source {0}. Le sujet de la migration étant Kafka, vérifiez les options réseau.':
    'Translated to a {0} source. The migration is about Kafka: check the network options.',
  'Entrée {0} (ligne {1})': 'Input {0} (line {1})',
  'Filtre {0} (ligne {1})': 'Filter {0} (line {1})',
  'Sortie {0} (ligne {1})': 'Output {0} (line {1})',
  'Sortie kafka (ligne {0})': 'Output kafka (line {0})',
  '{0}, codec {1}': '{0}, codec {1}',
  '{0} : option non reprise': '{0}: option not carried over',
  '{0} : options non reprises': '{0}: options not carried over',
  '{0} : la traduction n’en tient pas compte. Vérifiez que le résultat n’en dépend pas.':
    '{0}: the translation ignores this. Check that the result does not depend on it.',
  '{0} : codec {1} non traduit': '{0}: codec {1} not translated',
  'Vector écrit ici en JSON. Choisissez le codec du sink (encoding.codec) qui correspond.':
    'Vector writes JSON here. Choose the matching codec of the sink (encoding.codec).',
  'Chaque ligne devient un événement. Réglez l’option multiline de la source Vector (file), ou assemblez les lignes avec le transform reduce.':
    'Each line becomes an event. Set the multiline option of the Vector source (file), or join the lines with the reduce transform.',
  'Les données arrivent telles quelles dans message. Choisissez le codec de la source Vector (decoding.codec) qui correspond.':
    'The data arrives as is in message. Choose the matching codec of the Vector source (decoding.codec).',
  '{0} : codec {1} sans format': '{0}: codec {1} without format',
  'Sans format, Logstash écrit la date, l’hôte et le message ; Vector n’écrit que le message.':
    'Without format, Logstash writes the date, the host and the message; Vector writes only the message.',
  'grok named_captures_only': 'grok named_captures_only',
  'Avec named_captures_only => false, Logstash garde aussi les motifs sans nom ; la traduction ne garde que les captures nommées.':
    'With named_captures_only => false, Logstash also keeps unnamed patterns; the translation only keeps named captures.',
  'Entrée {0} sans TLS': 'Input {0} without TLS',
  'Vector écoutera sur {0} en clair, comme le pipeline d’origine : tout hôte qui atteint ce port peut y envoyer des événements. Activez ssl_enabled (ssl_certificate, ssl_key) côté Logstash, ou limitez l’adresse d’écoute et le pare-feu.':
    'Vector will listen on {0} in clear text, like the original pipeline: any host that reaches this port can send events to it. Enable ssl_enabled (ssl_certificate, ssl_key) on the Logstash side, or restrict the listening address and the firewall.',
  'TLS de l’entrée {0} : certificat à fournir': 'TLS of the {0} input: certificate to supply',
  '{0} (JKS ou PKCS12) se convertit en PEM pour Vector (keytool -importkeystore puis openssl pkcs12 -nodes) ; renseignez ensuite tls.crt_file et tls.key_file, posés ici sur {1} et {2}.':
    '{0} (JKS or PKCS12) is converted to PEM for Vector (keytool -importkeystore then openssl pkcs12 -nodes); then fill in tls.crt_file and tls.key_file, set here to {1} and {2}.',
  'ssl_certificate et ssl_key (PEM) sont nécessaires : tls.crt_file et tls.key_file sont posés sur {0} et {1}.':
    'ssl_certificate and ssl_key (PEM) are needed: tls.crt_file and tls.key_file are set to {0} and {1}.',
  'Phrase secrète de la clé TLS': 'Passphrase of the TLS key',
  'Plusieurs autorités de certification': 'Several certificate authorities',
  'Vector lit un seul fichier : concaténez {0} en un seul PEM.':
    'Vector reads a single file: concatenate {0} into one PEM.',
  'Certificats clients de l’entrée {0}': 'Client certificates of the {0} input',
  'Aucune ssl_certificate_authorities : Vector vérifiera les certificats clients avec les autorités du système.':
    'No ssl_certificate_authorities: Vector will check client certificates against the system authorities.',
  'Certificat client de l’entrée {0}': 'Client certificate of the {0} input',
  'Logstash acceptait aussi les clients sans certificat (optional) ; Vector n’a pas ce mode : le certificat client est exigé.':
    'Logstash also accepted clients without a certificate (optional); Vector has no such mode: the client certificate is required.',
  'Suites et protocoles TLS de l’entrée {0}': 'TLS suites and protocols of the {0} input',
  'ssl_cipher_suites et ssl_supported_protocols ne sont pas repris : Vector applique ses valeurs par défaut (TLS 1.2 et suivants).':
    'ssl_cipher_suites and ssl_supported_protocols are not carried over: Vector applies its defaults (TLS 1.2 and later).',
  'Topic tiré d’un champ': 'Topic taken from a field',
  'Le topic « {0} » vient entièrement de l’événement : Vector 0.57 et suivants l’exigent explicitement (dangerously_allow_unconfined_template_resolution). Un événement peut ainsi écrire dans n’importe quel topic ; ajoutez un préfixe fixe si possible.':
    'The topic “{0}” comes entirely from the event: Vector 0.57 and later requires this to be explicit (dangerously_allow_unconfined_template_resolution). An event can then write to any topic; add a fixed prefix if possible.',
  'Une clé mixte (texte + champ) n’est pas reprise : Vector utilise un champ comme clé.':
    'A mixed key (text + field) is not carried over: Vector uses a field as the key.',
  'Codec de sortie absent': 'Output codec missing',
  'Logstash utilise le codec plain par défaut ; Vector écrit ici en JSON, format le plus courant pour Kafka → Kafka.':
    'Logstash uses the plain codec by default; Vector writes JSON here, the most common format for Kafka → Kafka.',
  'Sortie pipeline non traduite (ligne {0})': 'Pipeline output not translated (line {0})',
  'Les événements partent vers {0} : traduisez l’ensemble depuis pipelines.yml (passerelle ls2vector pipelines.yml), qui relie les pipelines entre eux.':
    'The events go to {0}: translate the whole set from pipelines.yml (passerelle ls2vector pipelines.yml), which links the pipelines together.',
  'un autre pipeline': 'another pipeline',
  'Sortie pipeline sans send_to (ligne {0})': 'Pipeline output without send_to (line {0})',
  'send_to est obligatoire : Logstash refuse la configuration.':
    'send_to is required: Logstash refuses the configuration.',
  'Option {0} non reprise (sortie ClickHouse)': 'Option {0} not carried over (ClickHouse output)',
  'L’option {0} de la sortie elasticsearch n’a pas d’équivalent dans l’écriture ClickHouse : chaque événement est ajouté à la table (INSERT), sans identifiant de document.':
    'Option {0} of the elasticsearch output has no equivalent when writing to ClickHouse: each event is added to the table (INSERT), without a document identifier.',
  'Sortie elasticsearch': 'elasticsearch output',
  'Sortie {0} non traduite (ligne {1})': 'Output {0} not translated (line {1})',
  'Aucun sink Vector équivalent n’a été choisi automatiquement.': 'No equivalent Vector sink was chosen automatically.',
  'Sortie {0} : option{1} non reprise{2} (ligne {3})': 'Output {0}: option{1} not carried over (line {3})',
  '{0} : sans équivalent automatique dans le sink Vector. Vérifiez que l’écriture n’en dépend pas.':
    '{0}: no automatic equivalent in the Vector sink. Check that writing does not depend on it.',
  '{0} hors configuration': '{0} kept out of the configuration',
  'La valeur écrite dans le pipeline n’est pas recopiée : elle est lue dans la variable d’environnement {0}.':
    'The value written in the pipeline is not copied: it is read from the environment variable {0}.',
  'cloud_id non traduit': 'cloud_id not translated',
  'Vector ne connaît pas l’identifiant Elastic Cloud : renseignez dans endpoints l’URL Elasticsearch du déploiement.':
    'Vector does not know the Elastic Cloud identifier: fill in endpoints with the Elasticsearch URL of the deployment.',
  'Clé d’API Elasticsearch': 'Elasticsearch API key',
  'Logstash attend « id:clé » et l’encode lui-même. La variable doit contenir la forme encodée : echo -n "id:clé" | base64.':
    'Logstash expects “id:key” and encodes it itself. The variable must hold the encoded form: echo -n "id:key" | base64.',
  'Mot de passe Elasticsearch': 'Elasticsearch password',
  'index ignoré': 'index ignored',
  'En mode data stream, la destination est type-dataset-namespace : index est ignoré, comme par Logstash.':
    'In data stream mode, the destination is type-dataset-namespace: index is ignored, as Logstash does.',
  'Logstash choisit le mode selon Elasticsearch et les autres options ; la traduction écrit dans un index. Si la destination est un data stream, passez le sink en mode: data_stream.':
    'Logstash chooses the mode from Elasticsearch and the other options; the translation writes to an index. If the destination is a data stream, switch the sink to mode: data_stream.',
  'Index tiré d’un champ': 'Index taken from a field',
  'L’index « {0} » vient entièrement de l’événement : Vector 0.57 et suivants l’exigent explicitement (dangerously_allow_unconfined_template_resolution). Un événement peut ainsi écrire dans n’importe quel index ; ajoutez un préfixe fixe si possible.':
    'The index “{0}” comes entirely from the event: Vector 0.57 and later requires this to be explicit (dangerously_allow_unconfined_template_resolution). An event can then write to any index; add a fixed prefix if possible.',
  'action « {0} » non traduite': 'action “{0}” not translated',
  'Le sink Vector écrit avec index ou create ; une mise à jour ou une suppression de documents se réécrit à la main.':
    'The Vector sink writes with index or create; updating or deleting documents has to be rewritten by hand.',
  'document_id non repris': 'document_id not carried over',
  '« {0} » {1} : calculez-le dans un champ de l’événement par une étape VRL, puis désignez ce champ par id_key.':
    '“{0}” {1}: compute it in a field of the event with a VRL step, then point to this field with id_key.',
  'vient d’une métadonnée': 'comes from a metadata field',
  'mêle texte et champs': 'mixes text and fields',
  'pipeline tiré d’un champ': 'pipeline taken from a field',
  '« {0} » : le sink Vector prend un nom de pipeline d’ingestion fixe.':
    '“{0}”: the Vector sink takes a fixed ingest pipeline name.',
  'routing non repris': 'routing not carried over',
  '« {0} » : le sink Vector ne choisit pas le shard de destination ; les requêtes qui passent routing doivent s’en passer.':
    '“{0}”: the Vector sink does not choose the destination shard; queries that pass routing will have to do without it.',
  'Certificat Elasticsearch non vérifié': 'Elasticsearch certificate not verified',
  'Repris du pipeline d’origine : à corriger avant la production.':
    'Carried over from the original pipeline: to fix before production.',
  'Magasins de certificats Java': 'Java certificate stores',
  'keystore et truststore (JKS, PKCS12) se convertissent en PEM pour Vector : tls.crt_file, tls.key_file, tls.ca_file.':
    'keystore and truststore (JKS, PKCS12) are converted to PEM for Vector: tls.crt_file, tls.key_file, tls.ca_file.',
  'Modèles d’index et ILM': 'Index templates and ILM',
  'Logstash installe le modèle d’index et la politique ILM au démarrage ; Vector ne le fait pas. Installez-les une fois avec l’API d’Elasticsearch.':
    'Logstash installs the index template and the ILM policy at startup; Vector does not. Install them once with the Elasticsearch API.',
  'Mise à jour de documents non traduite': 'Document update not translated',
  '{0} : le sink Vector ajoute des documents, il ne les met pas à jour.':
    '{0}: the Vector sink adds documents, it does not update them.',
  'Sortie http : envoi par lots': 'http output: sent in batches',
  'Vector envoie les événements par lots, un JSON par ligne ; Logstash ({0}) {1}. Vérifiez que le destinataire l’accepte.':
    'Vector sends events in batches, one JSON per line; Logstash ({0}) {1}. Check that the receiver accepts it.',
  'envoie un événement par requête': 'sends one event per request',
  'envoie un tableau JSON': 'sends a JSON array',
  'Sortie http : format « {0} » non traduit': 'http output: format “{0}” not translated',
  'Seuls json et json_batch ont un équivalent : le corps de la requête est à réécrire.':
    'Only json and json_batch have an equivalent: the body of the request has to be rewritten.',
  'Filtre throttle non traduit (ligne {0})': 'throttle filter not translated (line {0})',
  'before_count marque les premiers événements de chaque tranche : le transform throttle de Vector ne sait que limiter ceux qui dépassent un seuil.':
    'before_count marks the first events of each window: Vector’s throttle transform can only limit those that exceed a threshold.',
  'throttle sans after_count : rien n’est marqué, aucun équivalent à produire.':
    'throttle without after_count: nothing is marked, no equivalent to produce.',
  'period calculée pour chaque événement : la fenêtre du transform throttle est fixe.':
    'period computed for each event: the window of the throttle transform is fixed.',
  'Logstash étiquette{0} les événements au-delà de {1} par {2} s sans les supprimer, et la suite du pipeline les garde. Le transform throttle de Vector les supprimerait : il est proposé ici, à n’activer que si ces événements doivent disparaître.':
    'Logstash tags{0} the events beyond {1} per {2} s without removing them, and the rest of the pipeline keeps them. Vector’s throttle transform would remove them: it is proposed here, to be enabled only if these events must disappear.',
  'throttle → transform throttle': 'throttle → transform throttle',
  'Les événements au-delà de {0} par {1} s{2} sont supprimés par Vector, comme le faisait le drop sur l’étiquette {3}. Différence : Vector compte sur une fenêtre glissante, à l’heure de traitement, là où Logstash découpe des tranches fixes selon l’horodatage des événements.':
    'Events beyond {0} per {1} s{2} are removed by Vector, as the drop on the {3} tag did. Difference: Vector counts over a sliding window, at processing time, where Logstash cuts fixed windows from the timestamp of the events.',
  ' et par {0}': ' and per {0}',
  'Vector gère seul la mémoire de ses compteurs : ces réglages n’ont pas d’équivalent.':
    'Vector manages the memory of its counters by itself: these settings have no equivalent.',
  'Pipeline trop imbriqué pour être traduit.': 'Pipeline nested too deep to be translated.',
  'Condition dans input': 'Condition in input',
  'Les conditions de la section input sont ignorées.': 'Conditions in the input section are ignored.',
  'source par défaut': 'default source',
  'Aucune entrée': 'No input',
  'Une source Kafka par défaut a été ajoutée.': 'A default Kafka source was added.',
  'Événement reçu d’un autre pipeline : @timestamp redevient une date, comme dans Logstash':
    'Event received from another pipeline: @timestamp becomes a date again, as in Logstash',
  'Codec plain : le message brut devient le champ message, comme dans Logstash':
    'plain codec: the raw message becomes the message field, as in Logstash',
  'Codec json : décodage de la ligne (invalide : gardée dans message, avec _jsonparsefailure)':
    'json codec: the line is decoded (invalid: kept in message, with _jsonparsefailure)',
  'Garantit un objet à la racine (un JSON scalaire est rangé dans message)':
    'Guarantees an object at the root (a scalar JSON is stored in message)',
  'Compatibilité Logstash : @timestamp et @version présents sur chaque événement':
    'Logstash compatibility: @timestamp and @version present on each event',
  Préparation: 'Preparation',
  'compatibilité Logstash': 'Logstash compatibility',
  '{0} par {1} s{2}': '{0} per {1} s{2}',
  ', par {0}': ', per {0}',
  '@timestamp venu du document : lu comme par Logstash ; illisible, rangé dans _@timestamp':
    '@timestamp from the document: read as Logstash does; if unreadable, stored in _@timestamp',
  'Format de date identique à Logstash (millisecondes, UTC)': 'Date format identical to Logstash (milliseconds, UTC)',
  'Retire les champs techniques ajoutés par la source Kafka': 'Removes the technical fields added by the Kafka source',
  'Champ timestamp': 'timestamp field',
  'Sans namespace de logs, Vector ajoute un champ timestamp (horodatage Kafka) qui peut écraser un champ du même nom. Activez log_namespace pour l’éviter.':
    'Without the log namespace, Vector adds a timestamp field (Kafka timestamp) that may overwrite a field with the same name. Enable log_namespace to avoid it.',
  Finalisation: 'Finalization',
  'format de sortie': 'output format',
  'sous condition': 'under a condition',
  Routage: 'Routing',
  '{0} règle{1}': '{0} {0:rule|rules}',
  'Conditions de sortie → route': 'Output conditions → route',
  'Les if/else de la section output deviennent un transform route ; chaque branche est une condition VRL exclusive.':
    'The if/else of the output section become a route transform; each branch is an exclusive VRL condition.',
  'Aucune sortie': 'No output',
  'Le pipeline n’a pas de sortie traduisible.': 'The pipeline has no output that can be translated.',
  'Lit {0}{1}, applique {2} étape{3}{4}, puis écrit {5}.':
    'Reads {0}{1}, applies {2} {2:step|steps}{4}, then writes {5}.',
  ' (groupe {0})': ' (group {0})',
  'selon des conditions vers {0} ou {1}': 'according to conditions to {0} or {1}',
  'Symbole $ doublé': '$ symbol doubled',
  'Vector remplace $VAR et ${VAR} par des variables d’environnement dans tout le fichier : les $ du code VRL sont écrits $$ pour rester littéraux.':
    'Vector replaces $VAR and ${VAR} with environment variables throughout the file: the $ of the VRL code are written $$ to stay literal.',
  'Vector 0.57 et suivants : interpolation à activer': 'Vector 0.57 and later: interpolation to enable',
  'Ce fichier utilise des variables d’environnement ${VAR} ou des $ doublés. Lancez Vector avec --dangerously-allow-env-var-interpolation, ou VECTOR_DANGEROUSLY_ALLOW_ENV_VAR_INTERPOLATION=true dans son environnement.':
    'This file uses ${VAR} environment variables or doubled $. Start Vector with --dangerously-allow-env-var-interpolation, or VECTOR_DANGEROUSLY_ALLOW_ENV_VAR_INTERPOLATION=true in its environment.',
  'API Vector sur la boucle locale': 'Vector API on the loopback',
  'L’API de Vector (vector top, santé) écoute sur 127.0.0.1:8686 : elle n’a pas d’authentification et ne doit pas être joignable du réseau. Dans un conteneur, pour l’atteindre depuis l’hôte, remplacez l’adresse par 0.0.0.0:8686 et ne publiez le port que sur une interface de confiance.':
    'The Vector API (vector top, health) listens on 127.0.0.1:8686: it has no authentication and must not be reachable from the network. In a container, to reach it from the host, replace the address with 0.0.0.0:8686 and publish the port only on a trusted interface.',
  'l’écriture dans le topic de sortie': 'the write to the output topic',
  'l’écriture par les sorties': 'the write by the outputs',
  'Les offsets Kafka ne sont validés qu’après {0} : aucun message perdu en cas d’arrêt brutal.':
    'Kafka offsets are only committed after {0}: no message lost in case of a sudden stop.',
  'Les sources n’accusent réception qu’après {0}': 'Sources only acknowledge after {0}',
  ' ; {0} n’ont pas d’accusé de réception et peuvent perdre des événements en cas d’arrêt brutal.':
    '; {0} have no acknowledgement and may lose events in case of a sudden stop.',
  ' : aucun événement perdu en cas d’arrêt brutal.': ': no event lost in case of a sudden stop.',
  'Accusés de réception de bout en bout': 'End-to-end acknowledgements',
  'Mode shadow': 'Shadow mode',
  'Le groupe de consommateurs et les topics de sortie sont suffixés par -shadow : Vector tourne en parallèle de Logstash sans lui prendre de partitions.':
    'The consumer group and the output topics get the -shadow suffix: Vector runs alongside Logstash without taking partitions from it.',
  'Namespace de logs': 'Log namespace',
  'log_namespace isole les métadonnées Kafka (topic, offset, clé) de la charge utile : les messages écrits restent identiques à ceux de Logstash.':
    'log_namespace keeps the Kafka metadata (topic, offset, key) apart from the payload: the messages written stay identical to those of Logstash.',
  'Configuration Vector générée par Passerelle {0}\nVérification complète (VRL compilé) : vector validate --skip-healthchecks <fichier>{1}{2}{3}':
    'Vector configuration generated by Passerelle {0}\nFull check (VRL compiled): vector validate --skip-healthchecks <file>{1}{2}{3}',
  '\nVector 0.57 et suivants : lancer avec --dangerously-allow-env-var-interpolation (variables d’environnement, symboles $ doublés)':
    '\nVector 0.57 and later: start with --dangerously-allow-env-var-interpolation (environment variables, doubled $ symbols)',
  '\nVariables d’environnement attendues : {0}': '\nExpected environment variables: {0}',
  '\nBase{0} geoip à fournir : {1} (sans {2}, Vector refuse le VRL : error[E401])':
    '\ngeoip database{0} to supply: {1} (without {2}, Vector refuses the VRL: error[E401])',
  'table en ligne illisible : {0}': 'unreadable inline table: {0}',
  '# Configuration Passerelle — à versionner avec vos pipelines (infrastructure as code)\n# Les secrets restent des variables d’environnement ${…}, résolues au déploiement.\n\n':
    '# Passerelle configuration — version it with your pipelines (infrastructure as code)\n# Secrets stay ${…} environment variables, resolved at deployment.\n\n',
  // src/engine/logvrl.js
  'ISO 8601 avec fuseau': 'ISO 8601 with a time zone',
  'date, heure et décalage séparés': 'date, time and offset separated',
  'ISO 8601 sans fuseau': 'ISO 8601 without a time zone',
  'format ctime (Apache)': 'ctime format (Apache)',
  'syslog BSD, sans année': 'BSD syslog, without a year',
  'klog, sans année': 'klog, without a year',
  'secondes Unix (texte)': 'Unix seconds (text)',
  'microsecondes Unix (texte)': 'Unix microseconds (text)',
  'Linux auditd (audit.log)': 'Linux auditd (audit.log)',
  'Syslog RFC 5424': 'Syslog RFC 5424',
  'Syslog BSD (/var/log/messages, syslog, auth.log, kern.log)':
    'Syslog BSD (/var/log/messages, syslog, auth.log, kern.log)',
  'Syslog horodaté ISO 8601 (rsyslog, journalctl -o short-iso)':
    'Syslog with ISO 8601 timestamps (rsyslog, journalctl -o short-iso)',
  'Noyau Linux (dmesg)': 'Linux kernel (dmesg)',
  'Journal d’accès HTTP (combined ou common : nginx, Apache)': 'HTTP access log (combined or common: nginx, Apache)',
  'parse_nginx_log ou parse_apache_log': 'parse_nginx_log or parse_apache_log',
  'Journal d’erreurs nginx': 'nginx error log',
  'Journal d’erreurs Apache httpd': 'Apache httpd error log',
  'Java Spring Boot (format par défaut)': 'Java Spring Boot (default format)',
  'Java Logback ou Log4j 2 (date [thread] NIVEAU logger - message)':
    'Java Logback or Log4j 2 (date [thread] LEVEL logger - message)',
  'Java Log4j 2 ou Logback (date NIVEAU [thread] logger - message)':
    'Java Log4j 2 or Logback (date LEVEL [thread] logger - message)',
  'Apache Kafka (log4j : [date] NIVEAU message (classe))': 'Apache Kafka (log4j: [date] LEVEL message (class))',
  'Elasticsearch, journal texte (versions 7 et antérieures)': 'Elasticsearch, text log (versions 7 and earlier)',
  'ClickHouse, journal du serveur (texte)': 'ClickHouse, server log (text)',
  'Go zap, format console (collecteur OpenTelemetry…)': 'Go zap, console format (OpenTelemetry Collector…)',
  'Python logging (date - logger - NIVEAU - message)': 'Python logging (date - logger - LEVEL - message)',
  'Python logging, basicConfig (NIVEAU:logger:message)': 'Python logging, basicConfig (LEVEL:logger:message)',
  'Python Gunicorn': 'Python Gunicorn',
  'Go klog ou glog (Kubernetes)': 'Go klog or glog (Kubernetes)',
  'Go, paquet log standard': 'Go, standard log package',
  'JSON (un objet par ligne)': 'JSON (one object per line)',
  'logfmt (clé=valeur)': 'logfmt (key=value)',
  'Format générique (horodatage, niveau, message)': 'Generic format (timestamp, level, message)',
  'commandes sudo': 'sudo commands',
  'horloge du noyau ([secondes depuis le démarrage])': 'kernel clock ([seconds since boot])',
  'klog structuré ("message" clé=valeur…)': 'structured klog ("message" key=value…)',
  'Docker (pilote json-file)': 'Docker (json-file driver)',
  'audit de Vault': 'Vault audit',
  'Elasticsearch 8 et ECS': 'Elasticsearch 8 and ECS',
  'ClickHouse (format JSON du serveur)': 'ClickHouse (server JSON format)',
  'Node.js pino ou bunyan': 'Node.js pino or bunyan',
  'Logback (logstash-logback-encoder)': 'Logback (logstash-logback-encoder)',
  'Python (python-json-logger)': 'Python (python-json-logger)',
  'Plusieurs formes d’horodatage': 'Several timestamp forms',
  'L’échantillon mêle plusieurs écritures de la date ({0}) : seule la première est lue ({1}).':
    'The sample mixes several ways of writing the date ({0}): only the first one is read ({1}).',
  'Horodatage non reconnu': 'Unrecognized timestamp',
  '« {0} » n’est pas une forme de date que Passerelle sait lire : le champ timestamp garde l’heure d’arrivée dans Vector. Ajoutez parse_timestamp avec le bon format strptime.':
    '“{0}” is not a date form that Passerelle can read: the timestamp field keeps the time of arrival in Vector. Add parse_timestamp with the right strptime format.',
  'opération inconnue {0}': 'unknown operation {0}',
  '# Date à plus d’un jour dans le futur : elle est de l’année précédente (journal de décembre lu en janvier)':
    '# Date more than one day in the future: it belongs to the previous year (December log read in January)',
  'Pas d’horodatage reconnu': 'No timestamp recognized',
  'Aucune clé de l’objet {0} ne porte une date lisible : le champ timestamp garde l’heure d’arrivée dans Vector.':
    'No key of the {0} object holds a readable date: the timestamp field keeps the time of arrival in Vector.',
  '# {0} : clé {1}': '# {0}: key {1}',
  Horodatage: 'Timestamp',
  Niveau: 'Level',
  'Rôle ': 'Role ',
  '# Passerelle — analyse des lignes au format « {0} »': '# Passerelle — parsing of lines in the “{0}” format',
  '# Écrit à partir d’un échantillon de {0} événement{1} ({2} reconnu{3}). Convention : {4}.':
    '# Written from a sample of {0} {0:event|events} ({2} recognized). Convention: {4}.',
  '# Forme des événements de la source opentelemetry de Vector : .message (corps), .attributes, .resources, .severity_text.':
    '# Shape of the events from Vector’s opentelemetry source: .message (body), .attributes, .resources, .severity_text.',
  '# À REPRENDRE : lignes non reconnues — {0} {1}': '# TO REWORK: unrecognized lines — {0} {1}',
  'ligne non reconnue : format « {0} » attendu': 'unrecognized line: “{0}” format expected',
  'ligne non reconnue : {0} attendu': 'unrecognized line: {0} expected',
  'un objet JSON': 'a JSON object',
  'des paires clé=valeur (logfmt)': 'key=value pairs (logfmt)',
  '# Les autres clés deviennent des attributs': '# The other keys become attributes',
  '# Les autres clés sont recopiées à la racine de l’événement': '# The other keys are copied to the root of the event',
  'convention inconnue « {0} » (otel ou ecs)': 'unknown convention “{0}” (otel or ecs)',
  'format inconnu « {0} » ({1})': 'unknown format “{0}” ({1})',
  'fuseau inconnu « {0} »': 'unknown time zone “{0}”',
  'Échantillon tronqué': 'Sample truncated',
  'Seules les {0} premières lignes sont analysées.': 'Only the first {0} lines are analyzed.',
  'Format non reconnu': 'Unrecognized format',
  'Aucune ligne ne correspond au format « {0} ». Essayez la détection automatique.':
    'No line matches the “{0}” format. Try automatic detection.',
  'Aucun format connu ne correspond à ces lignes : ni JSON, ni logfmt, ni un journal reconnu, ni un horodatage en tête. Le pipeline garde le message tel quel ; écrivez l’expression avec parse_regex ou parse_grok.':
    'No known format matches these lines: neither JSON, nor logfmt, nor a recognized log, nor a leading timestamp. The pipeline keeps the message as it is; write the expression with parse_regex or parse_grok.',
  '# Le journal ne donne pas l’année : celle du jour, ou la précédente pour une date dans le futur':
    '# The log does not give the year: the current one, or the previous one for a date in the future',
  '# Format non reconnu : la ligne reste dans .message. À compléter avec parse_regex ou parse_grok.':
    '# Unrecognized format: the line stays in .message. To be completed with parse_regex or parse_grok.',
  'format non reconnu par Passerelle': 'format not recognized by Passerelle',
  'Configuration Vector générée par Passerelle depuis un échantillon de journaux ({0})':
    'Vector configuration generated by Passerelle from a log sample ({0})',
  'Tests : vector test <fichier> rejoue les {0} ligne{1} de l’échantillon et vérifie chaque champ':
    'Tests: vector test <file> replays the {0} {0:line|lines} of the sample and checks each field',
  'Essai : placez l’échantillon dans ./echantillon.log, créez /var/lib/vector, puis vector --config <fichier>':
    'Try it: put the sample in ./echantillon.log, create /var/lib/vector, then vector --config <file>',
  'Essai : vector --config <fichier> < echantillon.log': 'Try it: vector --config <file> < echantillon.log',
  'En production : remplacez la source « journaux » (file, kafka, journald, opentelemetry…) et la sortie « sortie »':
    'In production: replace the “journaux” source (file, kafka, journald, opentelemetry…) and the “sortie” sink',
  'format inconnu': 'unknown format',
  'lignes hors du format {0}': 'lines outside the {0} format',
  '{0} ligne{1} non reconnue{2}': '{0} unrecognized {0:line|lines}',
  'format non reconnu': 'unrecognized format',
  'lignes non reconnues': 'unrecognized lines',
  'Aucun format reconnu sur {0} ligne{1} : le pipeline est à écrire.':
    'No format recognized on {0} {0:line|lines}: the pipeline has to be written.',
  '{0} événement{1} sur {2}': '{0} of {2} events',
  '{0} : {1} découpé{2} en {3} champ{4}, nommés selon {5}.':
    '{0}: {1} split into {3} {3:field|fields}, named after {5}.',
  'Format détecté': 'Format detected',
  ' : {0} événement{1} sur {2} correspondent': ': {0} of {2} events match',
  ' Autres formats possibles : {0}.': ' Other possible formats: {0}.',
  '{0} événement{1} non reconnu{2}': '{0} unrecognized {0:event|events}',
  'Ces lignes ne suivent pas le format retenu ; le VRL les laisse passer avec {0}. Première ligne concernée : {1}':
    'These lines do not follow the chosen format; the VRL lets them through with {0}. First line concerned: {1}',
  'l’attribut log.parse.error': 'the log.parse.error attribute',
  'l’étiquette _vrl_parse_failure et error.message': 'the _vrl_parse_failure tag and error.message',
  'Format générique': 'Generic format',
  'Aucun format connu ne décrit ces lignes : Passerelle lit l’horodatage et le niveau en tête, le reste devient le message. Vérifiez le découpage, et complétez-le avec parse_regex si le message porte d’autres champs.':
    'No known format describes these lines: Passerelle reads the leading timestamp and level, the rest becomes the message. Check the split, and complete it with parse_regex if the message holds other fields.',
  'Horodatage sans année': 'Timestamp without a year',
  'Le journal n’écrit pas l’année : le VRL prend celle du jour, ou la précédente si la date tombe à plus d’un jour dans le futur (un journal de décembre lu en janvier). Rejouer de vieux journaux leur donnerait une année fausse. Les tests vérifient le mois, le jour et l’heure.':
    'The log does not write the year: the VRL takes the current one, or the previous one if the date falls more than one day in the future (a December log read in January). Replaying old logs would give them a wrong year. The tests check the month, the day and the time.',
  'Horodatage sans fuseau': 'Timestamp without a time zone',
  'Les dates du journal n’indiquent pas de fuseau : elles sont lues dans le fuseau {0}{1} (paramètre timezone de parse_timestamp).':
    'The dates of the log do not state a time zone: they are read in the {0} time zone{1} (timezone parameter of parse_timestamp).',
  ', à changer dans les options si le serveur écrit en heure locale':
    ', to be changed in the options if the server writes local time',
  'Événements sur plusieurs lignes': 'Events over several lines',
  'Des traces de pile suivent certains messages : la source file de la configuration les regroupe (multiline, mode halt_before) avant le VRL, qui range la première ligne dans le message et la suite dans la trace de l’exception. Avec une autre source (Kafka, OpenTelemetry), le regroupement doit être fait en amont.':
    'Stack traces follow some messages: the file source of the configuration groups them (multiline, halt_before mode) before the VRL, which puts the first line in the message and the rest in the stack trace of the exception. With another source (Kafka, OpenTelemetry), the grouping must be done upstream.',
  'Fonction native de VRL': 'Native VRL function',
  'VRL a {0}, plus rapide qu’une expression régulière, mais aux noms de champs imposés. Passerelle écrit parse_regex pour nommer les champs selon {1} et pour que les tests vérifient chaque valeur ; la fonction native reste une option une fois le pipeline validé.':
    'VRL has {0}, faster than a regular expression, but with imposed field names. Passerelle writes parse_regex to name the fields after {1} and so that the tests check each value; the native function remains an option once the pipeline is validated.',
  'Source journald': 'journald source',
  'Ces lignes viennent de journalctl -o json. En production, la source journald de Vector lit le journal directement, sans cette étape ; ce VRL sert à rejouer des exports.':
    'These lines come from journalctl -o json. In production, Vector’s journald source reads the journal directly, without this step; this VRL is for replaying exports.',
  'Enrichissement : {0}': 'Enrichment: {0}',
  'Les messages concernés de l’échantillon sont découpés en champs supplémentaires (utilisateur, adresse, commande…).':
    'The matching messages of the sample are split into additional fields (user, address, command…).',
  'Convention {0}': '{0} convention',
  'Les champs suivent les conventions sémantiques d’OpenTelemetry, dans la forme de la source opentelemetry de Vector : attributs et ressources sont des tables à clés pointées, qu’une sortie OTLP ou ClickHouse (LogAttributes, ResourceAttributes de ClickStack) reprend telles quelles.':
    'Fields follow the OpenTelemetry semantic conventions, in the shape of Vector’s opentelemetry source: attributes and resources are maps with dotted keys, which an OTLP or ClickHouse output (LogAttributes, ResourceAttributes of ClickStack) takes as they are.',
  'Les champs suivent ECS, en objets imbriqués, comme les écrirait un pipeline d’ingestion Elasticsearch ou Logstash. Les sources de Vector ajoutent un champ host en texte (le nom de la machine qui lit), contraire à ECS où host est un objet : réglez log_schema.host_key sur host.name dans la configuration globale de Vector.':
    'Fields follow ECS, as nested objects, as an Elasticsearch ingest or Logstash pipeline would write them. Vector’s sources add a host field as text (the name of the machine that reads), contrary to ECS where host is an object: set log_schema.host_key to host.name in Vector’s global configuration.',
  // src/engine/pipelines.js
  'pipelines.yml, ligne {0} : {1}': 'pipelines.yml, line {0}: {1}',
  'liste [ … ] non terminée': 'unterminated list [ … ]',
  'pipelines.yml est une liste : chaque pipeline commence par « - pipeline.id: … »':
    'pipelines.yml is a list: each pipeline starts with “- pipeline.id: …”',
  '{0} entrées Kafka dans l’ensemble : ces réglages de la configuration ne visent qu’une entrée unique, chaque entrée garde ses topics et son groupe.':
    '{0} Kafka inputs overall: these configuration settings only target a single input, each input keeps its topics and its group.',
  '{0} sorties Kafka dans l’ensemble : ce réglage de la configuration ne vise qu’une sortie unique, chaque sortie garde son topic.':
    '{0} Kafka outputs overall: this configuration setting only targets a single output, each output keeps its topic.',
  'pipeline.id absent': 'pipeline.id missing',
  'Pipeline sans pipeline.id': 'Pipeline without pipeline.id',
  '{0} n’a pas d’identifiant : Logstash refuse de démarrer.': '{0} has no identifier: Logstash refuses to start.',
  'Une entrée de pipelines.yml': 'An entry of pipelines.yml',
  'Pipeline « {0} » déclaré deux fois': 'Pipeline “{0}” declared twice',
  'Logstash refuse deux pipelines du même identifiant : seul le premier est traduit.':
    'Logstash refuses two pipelines with the same identifier: only the first one is translated.',
  'configuration vide': 'empty configuration',
  '[{0}] Pipeline non traduit': '[{0}] Pipeline not translated',
  'Lecture impossible : {0}': 'Cannot be read: {0}',
  'La configuration ne contient ni entrée, ni filtre, ni sortie.':
    'The configuration contains no input, no filter and no output.',
  '[{0}] Table d’enrichissement « {1} »': '[{0}] Enrichment table “{1}”',
  'Un autre pipeline déclare une table du même nom avec d’autres réglages : renommez l’une des deux.':
    'Another pipeline declares a table with the same name and other settings: rename one of them.',
  '[{0}] Réglages d’exécution': '[{0}] Execution settings',
  '{0} : Vector règle seul son parallélisme et ses lots, ces réglages n’ont pas d’équivalent.':
    '{0}: Vector tunes its parallelism and its batches by itself, these settings have no equivalent.',
  'queue.type: persisted gardait les événements sur disque entre l’entrée et les filtres. Avec Vector, donnez aux sorties de ce pipeline un tampon disque (buffer: { type: disk, max_size: … }).':
    'queue.type: persisted kept events on disk between the input and the filters. With Vector, give the outputs of this pipeline a disk buffer (buffer: { type: disk, max_size: … }).',
  '[{0}] File des lettres mortes': '[{0}] Dead letter queue',
  'La DLQ de Logstash recevait les documents refusés par Elasticsearch : Vector n’en a pas. Les refus restent visibles dans les métriques et le journal de Vector.':
    'Logstash’s DLQ received the documents refused by Elasticsearch: Vector has none. Refusals stay visible in Vector’s metrics and log.',
  'Adresse « {0} » écoutée par plusieurs pipelines': 'Address “{0}” listened to by several pipelines',
  '{0} : Logstash n’accepte qu’une entrée par adresse et refuse de démarrer le second.':
    '{0}: Logstash accepts a single input per address and refuses to start the second one.',
  'Adresse « {0} » sans expéditeur': 'Address “{0}” without a sender',
  'Aucun pipeline n’envoie vers « {0} » (send_to) : l’entrée de {1} ne reçoit rien, ses étapes sont retirées de la configuration.':
    'No pipeline sends to “{0}” (send_to): the input of {1} receives nothing, its steps are removed from the configuration.',
  'send_to « {0} » sans destinataire': 'send_to “{0}” without a receiver',
  '{0} envoie vers « {1} », qu’aucun pipeline n’écoute : Logstash bloquerait l’envoi (ensure_delivery) ou jetterait les événements ; la traduction ne les envoie nulle part.':
    '{0} sends to “{1}”, which no pipeline listens to: Logstash would block the sending (ensure_delivery) or drop the events; the translation sends them nowhere.',
  'Boucle entre pipelines': 'Loop between pipelines',
  'Les événements reviennent à leur point de départ ({0}) : Vector refuse une configuration cyclique. Coupez la boucle, par exemple avec une condition sur une étiquette.':
    'Events come back to where they started ({0}): Vector refuses a cyclic configuration. Break the loop, for example with a condition on a tag.',
  'L’ensemble des pipelines n’a pas de sortie traduisible.':
    'The set of pipelines has no output that can be translated.',
  'pipeline { send_to } → liaisons directes': 'pipeline { send_to } → direct links',
  'Les sorties pipeline relient les étapes du pipeline expéditeur à celles du destinataire, sans file intermédiaire : comme ensure_delivery, un destinataire lent ralentit l’expéditeur (contre-pression).':
    'Pipeline outputs connect the steps of the sending pipeline to those of the receiving one, without an intermediate queue: as with ensure_delivery, a slow receiver slows the sender down (backpressure).',
  '{0} pipeline{1} sur {2} traduit{3}, {4} source{5}, {6} sortie{7}{8}.':
    '{0} of {2} {2:pipeline|pipelines} translated, {4} {4:source|sources}, {6} {6:output|outputs}{8}.',
  ', {0} liaison{1} entre pipelines': ', {0} {0:link|links} between pipelines',
  'aucun pipeline traduisible': 'no pipeline that can be translated',
  'pipelines.yml ne déclare aucun pipeline': 'pipelines.yml declares no pipeline',
  'pipelines.yml, ligne {0}': 'pipelines.yml, line {0}',
  'aucun fichier ne correspond à path.config « {0} » ; placez les fichiers à côté de pipelines.yml (même arborescence, ou leur seul nom)':
    'no file matches path.config “{0}”; put the files next to pipelines.yml (same tree, or just their names)',
  // src/engine/replay.js
  '<ingestion, {0} décimales>': '<ingestion, {0} decimals>',
  '{0}{1} événement(s) côté {2}, {3} côté {4}': '{0}{1} event(s) on the {2} side, {3} on the {4} side',
  '{0}[événement {1}] sans équivalent côté {2} : {3}': '{0}[event {1}] no equivalent on the {2} side: {3}',
  '{0}[événement {1}] sans équivalent côté {2}': '{0}[event {1}] no equivalent on the {2} side',
  '{0}[événement {1}] {2} : {3} {4} / {5} {6}': '{0}[event {1}] {2}: {3} {4} / {5} {6}',
  absent: 'missing',
  '{0}[événement {1}] {2} : valeurs différentes': '{0}[event {1}] {2}: different values',
  'accolade non fermée': 'unclosed brace',
  'pipeline illisible : {0}': 'unreadable pipeline: {0}',
  'aucun bloc input': 'no input block',
  'aucun bloc output': 'no output block',
  'pipeline relié à d’autres pipelines (send_to, address) : à rejouer avec l’ensemble, ce que cette commande ne fait pas encore':
    'pipeline linked to other pipelines (send_to, address): to replay with the whole set, which this command does not do yet',
  'Les métadonnées Kafka ([@metadata][kafka], decorate_events) ne sont pas rejouées : un filtre qui s’en sert ne voit rien.':
    'Kafka metadata ([@metadata][kafka], decorate_events) is not replayed: a filter that uses it sees nothing.',
  'Le filtre cite des variables d’environnement ${…} : elles doivent avoir la même valeur pour Logstash et pour Vector.':
    'The filter refers to ${…} environment variables: they must have the same value for Logstash and for Vector.',
  'aucune sortie reconnue dans le bloc output': 'no recognized output in the output block',
  '[sortie {0}] ': '[output {0}] ',
  // src/engine/schema.js
  'Rollover sans max_age (taille ou nombre de documents) : la durée réelle de conservation dépend du volume ; le TTL compte depuis l’horodatage du document.':
    'Rollover without max_age (size or number of documents): the actual retention depends on the volume; the TTL counts from the timestamp of the document.',
  'Rollover à {0} : Elasticsearch efface un document entre {1} et {2} après sa date. Le TTL retient {3}, pour ne rien effacer plus tôt.':
    'Rollover at {0}: Elasticsearch deletes a document between {1} and {2} after its date. The TTL uses {3}, so that nothing is deleted earlier.',
  'wait_for_snapshot : la suppression attendait une sauvegarde ; planifiez les sauvegardes ClickHouse (BACKUP) avant l’échéance du TTL.':
    'wait_for_snapshot: deletion was waiting for a snapshot; schedule ClickHouse backups (BACKUP) before the TTL expires.',
  'Phase {0} : action{1} {2} sans équivalent.': 'Phase {0}: {1?actions|action} {2} without an equivalent.',
  'Phase {0} : le sous-échantillonnage (downsample) se reproduit par une vue matérialisée d’agrégats (AggregatingMergeTree), avec son propre TTL.':
    'Phase {0}: downsampling (downsample) is reproduced with a materialized view of aggregates (AggregatingMergeTree), with its own TTL.',
  '{0} : objet {1}': '{0}: {1} object',
  'sans propriétés déclarées': 'without declared properties',
  'Ses sous-champs, inconnus à l’avance, sont rangés dans une colonne {0} et se lisent par leur nom complet. Déclarez la colonne dans clickhouse.attributes pour que la traduction y cherche ces champs.':
    'Its subfields, unknown in advance, are stored in a {0} column and are read by their full name. Declare the column in clickhouse.attributes so that the translation looks for these fields there.',
  'Map de chaînes': 'Map of strings',
  '{0}.{1} : sous-champ nested ignoré': '{0}.{1}: nested subfield ignored',
  'Type {0} imbriqué dans un champ nested : à décrire à la main.':
    'Type {0} inside a nested field: to describe by hand.',
  '{0} : champ nested vide': '{0}: empty nested field',
  'Aucun sous-champ exploitable.': 'No usable subfield.',
  '{0} : champ nested': '{0}: nested field',
  'Les objets deviennent des tableaux parallèles ({0}). Une requête nested qui exige que deux conditions portent sur le même objet se réécrit avec arrayExists((a, b) -> …, {1}.a, {2}.b).':
    'Objects become parallel arrays ({0}). A nested query that requires two conditions on the same object is rewritten with arrayExists((a, b) -> …, {1}.a, {2}.b).',
  '{0} : champ {1}': '{0}: {1} field',
  'Rangé en Tuple(gte, lte). Les requêtes range sur un champ d’intervalle (relation intersects, contains, within) se réécrivent à la main.':
    'Stored as Tuple(gte, lte). Range queries on an interval field (intersects, contains, within relations) have to be rewritten by hand.',
  'Colonne Point, rangée (longitude, latitude) comme le suppose la traduction de geo_distance. Un point écrit en chaîne « lat,lon » ou en geohash est à convertir à l’ingestion.':
    'Point column, stored as (longitude, latitude) as the translation of geo_distance assumes. A point written as a “lat,lon” string or as a geohash has to be converted at ingestion.',
  'Rangé en texte (GeoJSON ou WKT). Les requêtes géométriques se réécrivent avec les fonctions de ClickHouse (pointInPolygon, polygonsIntersection…).':
    'Stored as text (GeoJSON or WKT). Geometric queries are rewritten with ClickHouse functions (pointInPolygon, polygonsIntersection…).',
  'Colonne Array(Float32){0}. La recherche kNN se réécrit avec L2Distance ou cosineDistance, accélérée par un index vector_similarity.':
    'Array(Float32) column{0}. The kNN search is rewritten with L2Distance or cosineDistance, sped up by a vector_similarity index.',
  ' de {0} dimensions': ' with {0} dimensions',
  'Rangé en Tuple ; une table AggregatingMergeTree est souvent le meilleur équivalent.':
    'Stored as a Tuple; an AggregatingMergeTree table is often the best equivalent.',
  '{0} : type {1} non traduit': '{0}: type {1} not translated',
  'Pas d’équivalent automatique dans une colonne ClickHouse.': 'No automatic equivalent in a ClickHouse column.',
  '{0} : type {1} inconnu': '{0}: unknown type {1}',
  'Type de champ non reconnu : colonne à décrire à la main.': 'Unrecognized field type: column to describe by hand.',
  'Le champ cible n’est pas un champ texte ou keyword du mapping : {0} y sont copiés par Elasticsearch, à reproduire à la main.':
    'The target field is not a text or keyword field of the mapping: {0} are copied to it by Elasticsearch, to reproduce by hand.',
  'La colonne {0} est calculée à l’insertion (MATERIALIZED) depuis {1}, comme Elasticsearch la remplit à l’indexation.':
    'The column {0} is computed at insertion (MATERIALIZED) from {1}, just as Elasticsearch fills it at index time.',
  'Modèles dynamiques (dynamic_templates)': 'Dynamic templates (dynamic_templates)',
  'Ils typent les champs inconnus à leur arrivée ; ClickHouse n’ajoute pas de colonne en route. Les champs qui ne sont pas des colonnes peuvent être rangés dans une Map ou une colonne JSON{0} déclarée dans clickhouse.attributes.':
    'They give a type to unknown fields as they arrive; ClickHouse does not add columns along the way. Fields that are not columns can be stored in a Map or a JSON column{0} declared in clickhouse.attributes.',
  'Elasticsearch refusait un champ inconnu ; ClickHouse refuse lui aussi une colonne inconnue, sauf input_format_skip_unknown_fields.':
    'Elasticsearch refused an unknown field; ClickHouse also refuses an unknown column, unless input_format_skip_unknown_fields is set.',
  '{0} : champ runtime sans script': '{0}: runtime field without a script',
  'Il ne fait que relire un champ existant.': 'It only reads an existing field again.',
  '{0} : champ runtime non traduit': '{0}: runtime field not translated',
  'aucun champ dans le mapping': 'no field in the mapping',
  'Aucune colonne de date': 'No date column',
  'Le mapping n’a pas de champ date : la table n’est ni partitionnée ni conservée par date, et la traduction n’a pas de colonne temporelle par défaut.':
    'The mapping has no date field: the table is neither partitioned nor retained by date, and the translation has no default time column.',
  'Elasticsearch : {0} ({1})': 'Elasticsearch: {0} ({1})',
  'champ runtime Elasticsearch {0}': 'Elasticsearch runtime field {0}',
  'Clé de tri reprise du tri de l’index': 'Sorting key taken from the index sort',
  'index.sort.field ({0}) devient la clé de tri, sens compris : ClickHouse trie en croissant et lit à rebours pour un tri décroissant.':
    'index.sort.field ({0}) becomes the sorting key, direction included: ClickHouse sorts in ascending order and reads backwards for a descending sort.',
  'Politique ILM {0}': 'ILM policy {0}',
  'Phases warm et cold': 'warm and cold phases',
  'Les phases {0} peuvent déplacer les parties anciennes vers un stockage moins cher. Déclarez une politique de stockage (storage_policy) avec ces volumes, puis ajoutez au TTL :':
    'The {0} phases can move old parts to cheaper storage. Declare a storage policy (storage_policy) with these volumes, then add to the TTL:',
  'Politique ILM {0} non fournie': 'ILM policy {0} not supplied',
  'Ajoutez sa définition (GET _ilm/policy/': 'Add its definition (GET _ilm/policy/',
  ') aux fichiers lus pour en tirer le TTL.': ') to the files read, to derive the TTL from it.',
  'Aucune politique ILM': 'No ILM policy',
  'Sans durée de conservation connue, la table n’a pas de TTL et la partition est mensuelle. Ajoutez TTL timestamp + INTERVAL n DAY DELETE si les données expirent.':
    'Without a known retention period, the table has no TTL and the partition is monthly. Add TTL timestamp + INTERVAL n DAY DELETE if the data expires.',
  'Index text sur les champs plein texte': 'Text index on the full-text fields',
  'Chaque champ text reçoit un index text construit sur lowerUTF8(colonne), l’expression qu’emploie la traduction de match et query_string : un bloc sans le mot cherché est sauté sans être lu.':
    'Each text field gets a text index built on lowerUTF8(column), the expression used by the translation of match and query_string: a block without the searched word is skipped without being read.',
  'Champs wildcard': 'wildcard fields',
  "Un index text à trigrammes (ngrams(3)) accélère LIKE '%motif%', l’équivalent des requêtes wildcard que ce type de champ servait.":
    "A trigram text index (ngrams(3)) speeds up LIKE '%pattern%', the equivalent of the wildcard queries this field type was used for.",
  'LowCardinality supposé': 'LowCardinality assumed',
  '{0} : leur nom suggère peu de valeurs distinctes. Au-delà de quelques dizaines de milliers, String convient mieux ; vérifiez avec l’agrégation cardinality ci-dessous.':
    '{0}: their name suggests few distinct values. Beyond a few tens of thousands, String fits better; check with the cardinality aggregation below.',
  'Champs multivalués': 'Multivalued fields',
  '{0} : la convention ECS les déclare multivalués, ils deviennent des colonnes Array. Un autre champ qui reçoit des tableaux doit être déclaré Array(…) à la main : un mapping Elasticsearch ne le dit pas.':
    '{0}: the ECS convention declares them multivalued, they become Array columns. Any other field that receives arrays must be declared Array(…) by hand: an Elasticsearch mapping does not say so.',
  'Un mapping Elasticsearch ne dit pas quels champs reçoivent des tableaux. Ceux qui en reçoivent doivent être déclarés Array(…) à la main, dans la table et dans le profil.':
    'An Elasticsearch mapping does not say which fields receive arrays. Those that do must be declared Array(…) by hand, in the table and in the profile.',
  'Colonnes Nullable': 'Nullable columns',
  'Un champ facultatif reste NULL quand il est absent, comme dans Elasticsearch : exists, must_not et les moyennes gardent leur sens. L’option --compact retire Nullable des chaînes (la chaîne vide vaut alors absence) pour un stockage plus léger.':
    'An optional field stays NULL when it is missing, as in Elasticsearch: exists, must_not and averages keep their meaning. The --compact option removes Nullable from strings (the empty string then stands for absence) for lighter storage.',
  'Clé de tri Nullable': 'Nullable sorting key',
  '{0} : Nullable pour garder l’absence d’un champ, la colonne entre dans la clé de tri avec allow_nullable_key = 1.':
    '{0}: Nullable to keep the absence of a field, the column enters the sorting key with allow_nullable_key = 1.',
  'Les codecs ZSTD des colonnes de texte jouent ce rôle ; ZSTD(3) compresse davantage, au prix du temps d’insertion.':
    'The ZSTD codecs of the text columns play this role; ZSTD(3) compresses more, at the cost of insertion time.',
  'Table tirée {0} {1}{2}': 'Table derived {0} {1}{2}',
  'du modèle d’index': 'from the index template',
  'du modèle d’index hérité': 'from the legacy index template',
  'de l’index': 'from the index',
  '-- Table OpenTelemetry ({0}) pour {1}': '-- OpenTelemetry table ({0}) for {1}',
  'Schéma de l’exportateur OpenTelemetry': 'Schema of the OpenTelemetry exporter',
  'Colonnes, clé de tri et partition de l’exportateur ClickHouse d’OpenTelemetry (ClickStack). L’index de Body est construit sur lowerUTF8(Body), l’expression qu’emploie la traduction : l’index idx_lower_body de l’exportateur, sur lower(Body), ne la sert pas.':
    'Columns, sorting key and partition of OpenTelemetry’s ClickHouse exporter (ClickStack). The index on Body is built on lowerUTF8(Body), the expression used by the translation: the exporter’s idx_lower_body index, on lower(Body), does not serve it.',
  'Chemins JSON typés': 'Typed JSON paths',
  'Types des attributs': 'Attribute types',
  '{0} champ{1} numérique{2}, booléen{3} ou date{4} du mapping deviennent des chemins typés de LogAttributes, Nullable pour qu’un champ absent reste absent.':
    '{0} numeric, boolean or date {0:field|fields} of the mapping become typed paths of LogAttributes, Nullable so that a missing field stays missing.',
  'Les attributs numériques, booléens et dates du mapping sont déclarés dans attribute_types : la traduction les convertit à la lecture, la Map ne gardant que des chaînes.':
    'The numeric, boolean and date attributes of the mapping are declared in attribute_types: the translation converts them on read, as the Map only keeps strings.',
  'Champs multivalués en colonnes': 'Multivalued fields as columns',
  '{0} : la convention ECS les déclare multivalués. Une Map de chaînes ne garde pas un tableau : ils deviennent des colonnes Array à côté du schéma OpenTelemetry, déclarées dans le profil.':
    '{0}: the ECS convention declares them multivalued. A Map of strings does not keep an array: they become Array columns next to the OpenTelemetry schema, declared in the profile.',
  'préréglage inconnu : {0} ({1})': 'unknown preset: {0} ({1})',
  'Document illisible': 'Unreadable document',
  'Composant {0} non fourni': 'Component {0} not supplied',
  'Le modèle {0} le compose ; ajoutez-le (GET _component_template/{1}) pour que ses champs deviennent des colonnes.':
    'The template {0} includes it; add it (GET _component_template/{1}) so that its fields become columns.',
  'Ce composant type les champs ECS par des modèles dynamiques : seuls les champs déclarés dans le mapping deviennent des colonnes.':
    'This component types ECS fields through dynamic templates: only the fields declared in the mapping become columns.',
  'Une politique ILM seule ne décrit pas de table : ajoutez le modèle d’index ou le mapping qui l’emploie.':
    'An ILM policy alone does not describe a table: add the index template or the mapping that uses it.',
  'Aucun mapping ni modèle d’index dans les documents fournis.':
    'No mapping or index template in the supplied documents.',
  'Politique ILM associée d’office': 'ILM policy associated by default',
  'Le modèle ne nomme pas de politique (index.lifecycle.name) : la seule politique fournie, {0}, lui est appliquée.':
    'The template names no policy (index.lifecycle.name): the only policy supplied, {0}, is applied to it.',
  'sans nom': 'unnamed',
  '# Profils de table générés par Passerelle : à reporter dans passerelle.yaml (section clickhouse)\n{0}\n':
    '# Table profiles generated by Passerelle: to copy into passerelle.yaml (clickhouse section)\n{0}\n',
  '{0}.{1} : table introuvable, ou sans droit de lecture sur system.columns':
    '{0}.{1}: table not found, or no permission to read system.columns',
  '{0}.{1} : colonne{2} {3} de type Map ou JSON : déclarez dans clickhouse.attributes les champs qu’elle{4} range{5}.':
    '{0}.{1}: column{2} {3} of type Map or JSON: declare in clickhouse.attributes the fields stored there.',
  '{0}.{1} : aucune colonne de date, time_field reste à définir':
    '{0}.{1}: no date column, time_field remains to be defined',
  '# Profils lus dans ClickHouse (system.columns) : à reporter dans passerelle.yaml (section clickhouse)\n{0}\n':
    '# Profiles read from ClickHouse (system.columns): to copy into passerelle.yaml (clickhouse section)\n{0}\n',
  // src/engine/sink.js
  'Index « {0} » sans table': 'Index “{0}” without a table',
  'Aucun motif de clickhouse.index_mapping ne correspond : la sortie écrit dans {0}, la table par défaut.':
    'No pattern of clickhouse.index_mapping matches: the output writes to {0}, the default table.',
  '{0} → table selon l’index': '{0} → table according to the index',
  'L’index est calculé pour chaque événement et confronté aux motifs de clickhouse.index_mapping ({0}) ; sans correspondance, {1}.':
    'The index is computed for each event and matched against the patterns of clickhouse.index_mapping ({0}); without a match, {1}.',
  'Compte d’écriture de la sortie ClickHouse': 'Write account of the ClickHouse output',
  'Le puits écrit avec clickhouse.user, qui sert aussi à la validation et n’a en principe que SELECT : donnez à Vector un compte qui a INSERT avec clickhouse.sink_user et clickhouse.sink_password.':
    'The sink writes with clickhouse.user, which is also used for validation and should only have SELECT: give Vector an account that has INSERT with clickhouse.sink_user and clickhouse.sink_password.',
  'Sortie ClickHouse': 'ClickHouse output',
  'Les événements sont écrits en JSONEachRow dans {0} : champs inconnus de la table ignorés (skip_unknown_fields), dates lues au mieux (date_time_best_effort).':
    'Events are written as JSONEachRow to {0}: fields unknown to the table are ignored (skip_unknown_fields), dates are read as best as possible (date_time_best_effort).',
  // src/engine/watcher.js
  'seuil (interface Watcher de Kibana)': 'threshold (Kibana’s Watcher interface)',
  'Stack Monitoring': 'Stack Monitoring',
  '{0} : définition de watch attendue (trigger, input, condition, actions)':
    '{0}: watch definition expected (trigger, input, condition, actions)',
  '{0}, élément {1} : objet attendu': '{0}, element {1}: object expected',
  '{0}, document {1} : _source absent': '{0}, document {1}: _source missing',
  '{0} : ni watch, ni liste de watches (GET _watcher/_query/watches, GET _watcher/watch/<id>)':
    '{0}: neither a watch nor a list of watches (GET _watcher/_query/watches, GET _watcher/watch/<id>)',
  février: 'February',
  août: 'August',
  décembre: 'December',
  'tous les': 'every',
  'toutes les': 'every',
  'toutes les {0} secondes': 'every {0} seconds',
  '« {0} » n’est pas un cron Quartz (6 ou 7 champs)': '“{0}” is not a Quartz cron expression (6 or 7 fields)',
  '« {0} » limite l’année ({1}) : un cron à 5 champs ne le permet pas':
    '“{0}” restricts the year ({1}): a 5-field cron does not allow it',
  '« {0} » emploie L, W ou # (dernier jour, jour ouvré le plus proche, n-ième jour du mois) : à reproduire à la main':
    '“{0}” uses L, W or # (last day, nearest weekday, nth day of the month): to reproduce by hand',
  '« {0} » se déclenche plusieurs fois par minute (secondes {1}) : un cron à 5 champs ne le permet pas':
    '“{0}” fires several times per minute (seconds {1}): a 5-field cron does not allow it',
  aucune: 'none',
  'planification absente': 'schedule missing',
  'La watch n’a pas de schedule : elle ne s’exécute que sur demande (_execute).':
    'The watch has no schedule: it only runs on demand (_execute).',
  'planification illisible': 'unreadable schedule',
  '{0} : à reproduire à la main dans l’outil cible.': '{0}: to reproduce by hand in the target tool.',
  'Un intervalle Watcher part de l’activation de la watch ; le cron proposé ({0}) est aligné sur l’horloge.':
    'A Watcher interval starts when the watch is activated; the proposed cron ({0}) is aligned with the clock.',
  'Un intervalle de {0} ne s’écrit pas en cron : utilisez un intervalle d’évaluation (Grafana, par exemple).':
    'An interval of {0} cannot be written as a cron: use an evaluation interval (Grafana, for example).',
  'planification hourly': 'hourly schedule',
  'toutes les heures, à la minute {0}': 'every hour, at minute {0}',
  'planification daily': 'daily schedule',
  'tous les jours à {0}': 'every day at {0}',
  'planification weekly': 'weekly schedule',
  'chaque {0} à {1}': 'every {0} at {1}',
  'planification monthly': 'monthly schedule',
  'le {0} de chaque mois à {1}': 'on day {0} of each month at {1}',
  'planification yearly': 'yearly schedule',
  'le {0} {1} à {2}': 'on {0} {1} at {2}',
  'secondes du cron': 'seconds of the cron',
  '« {0} » se déclenche à la seconde {1} ; le cron à 5 champs se déclenche à la seconde 0.':
    '“{0}” fires at second {1}; the 5-field cron fires at second 0.',
  'fuseau de la planification': 'time zone of the schedule',
  'Les heures s’entendent dans le fuseau {0} (CRON_TZ={1} pour un cron).':
    'Times are in the {0} time zone (CRON_TZ={1} for a cron).',
  'index en date math': 'date math index',
  '{0} désigne l’index du jour de l’exécution ; la traduction lit {1}, c’est-à-dire toute la table : la fenêtre de temps de la requête doit suffire à limiter la lecture.':
    '{0} refers to the index of the day of the run; the translation reads {1}, that is the whole table: the time window of the query must be enough to limit the read.',
  'modèle de recherche stocké': 'stored search template',
  '{0} lit le modèle de recherche « {1} », qui n’est pas dans la watch : exportez-le (GET _scripts/{2}) et placez sa source dans la watch.':
    '{0} reads the search template “{1}”, which is not in the watch: export it (GET _scripts/{2}) and put its source in the watch.',
  'modèle de recherche': 'search template',
  '{0} : après remplacement des valeurs connues, la source du modèle n’est pas un JSON ({1}). Les sections Mustache ({{#…}}) se traduisent à la main.':
    '{0}: once the known values are replaced, the source of the template is not JSON ({1}). Mustache sections ({{#…}}) are translated by hand.',
  '{0} : la source du modèle n’est pas un objet JSON.': '{0}: the source of the template is not a JSON object.',
  '{0} : les paramètres du modèle ({1}) sont remplacés par leur valeur avant la traduction.':
    '{0}: the parameters of the template ({1}) are replaced by their value before the translation.',
  'Il ne change que le calcul des scores, que ClickHouse ne reproduit pas.':
    'It only changes the computation of scores, which ClickHouse does not reproduce.',
  '{0} règle l’expansion des motifs et les index absents ({1}) : sans objet pour une table ClickHouse.':
    '{0} sets the expansion of patterns and missing indices ({1}): not applicable to a ClickHouse table.',
  '{0} ne garde que {1} dans le payload : les actions n’ont que ces valeurs.':
    '{0} only keeps {1} in the payload: the actions only have these values.',
  'script stocké': 'stored script',
  'La condition appelle le script stocké « {0} », qui n’est pas dans la watch : exportez-le (GET _scripts/{1}).':
    'The condition calls the stored script “{0}”, which is not in the watch: export it (GET _scripts/{1}).',
  'script {0}': '{0} script',
  'Seul Painless est lu.': 'Only Painless is read.',
  'Le script de la condition ne correspond pas aux formes que Passerelle reconnaît (comparaison d’une valeur du payload, taille d’une liste, boucle sur des groupes) : sa logique se réécrit en SQL sur le résultat de la requête. Script : {0}':
    'The script of the condition does not match the forms Passerelle recognizes (comparison of a payload value, size of a list, loop over groups): rewrite its logic in SQL over the result of the query. Script: {0}',
  'condition compare': 'compare condition',
  'Condition compare illisible : un chemin et une comparaison (eq, not_eq, gt, gte, lt, lte) sont attendus.':
    'Unreadable compare condition: a path and a comparison (eq, not_eq, gt, gte, lt, lte) are expected.',
  'Condition array_compare illisible : un chemin, path et une comparaison sont attendus.':
    'Unreadable array_compare condition: a path, path and a comparison are expected.',
  'Quantificateur « {0} » inconnu (some ou all).': 'Unknown quantifier “{0}” (some or all).',
  'Type de condition que Passerelle ne lit pas.': 'Condition type that Passerelle does not read.',
  '{0} et {1}': '{0} and {1}',
  'aucune (toujours vraie)': 'none (always true)',
  'always (toujours vraie)': 'always (always true)',
  'never (jamais vraie)': 'never (never true)',
  ' (seuil de l’interface Watcher)': ' (threshold of the Watcher interface)',
  ' (script)': ' (script)',
  'taille de {0} {1} {2}{3}': 'size of {0} {1} {2}{3}',
  '{0} éléments de {1} : {2} {3} {4}{5}': '{0} elements of {1}: {2} {3} {4}{5}',
  'au moins un des': 'at least one of the',
  '{0} n’est ni hits.total ni une valeur d’agrégation': '{0} is neither hits.total nor an aggregation value',
  'agrégation « {0} » absente de la requête': 'aggregation “{0}” missing from the query',
  'centile {0} absent de « {1} »': 'percentile {0} missing from “{1}”',
  '{0} désigne un groupe précis : la condition se réécrit sur le résultat groupé':
    '{0} refers to a specific group: rewrite the condition over the grouped result',
  '{0} : valeur d’agrégation {1} que Passerelle ne relie pas à une colonne':
    '{0}: aggregation value {1} that Passerelle does not link to a column',
  '{0} : colonne {1} absente de la traduction': '{0}: column {1} missing from the translation',
  '{0} : seuls les champs de _source se relient à une colonne': '{0}: only _source fields are linked to a column',
  '{0} n’est ni hits.hits ni la liste des groupes d’une agrégation':
    '{0} is neither hits.hits nor the list of groups of an aggregation',
  '« {0} » ({1}) n’est pas une agrégation à groupes que Passerelle relie':
    '“{0}” ({1}) is not a bucket aggregation that Passerelle links',
  '« {0} » contient des sous-groupes : la condition se réécrit sur le résultat groupé':
    '“{0}” contains sub-groups: rewrite the condition over the grouped result',
  'regroupement « {0} » absent de la traduction': 'grouping “{0}” missing from the translation',
  '{0} : élément des groupes de « {1} » que Passerelle ne relie pas à une colonne':
    '{0}: element of the groups of “{1}” that Passerelle does not link to a column',
  'chemin de la condition': 'path of the condition',
  '{0} ne lit pas le payload de l’entrée.': '{0} does not read the payload of the input.',
  '{0} ne désigne aucune des entrées de la chaîne ({1}).': '{0} refers to none of the inputs of the chain ({1}).',
  'condition sur une entrée non traduite': 'condition on an input that is not translated',
  'La condition ({0}) lit une valeur de l’entrée {1}{2}, qui n’a pas de traduction SQL : elle se recrée avec cette entrée.':
    'The condition ({0}) reads a value of the input {1}{2}, which has no SQL translation: recreate it with this input.',
  'valeur comparée lue dans le payload': 'compared value read from the payload',
  'La condition compare à {{{0}}}, une autre valeur du résultat : la comparaison se réécrit en SQL.':
    'The condition compares with {{{0}}}, another value of the result: rewrite the comparison in SQL.',
  'date math dans la condition': 'date math in the condition',
  "La condition compare à <{{0}}>, une date calculée à l’exécution : la comparaison se réécrit en SQL (now64(3, 'UTC') - INTERVAL …).":
    "The condition compares with <{{0}}>, a date computed at run time: rewrite the comparison in SQL (now64(3, 'UTC') - INTERVAL …).",
  'seuil entre guillemets': 'quoted threshold',
  'La condition compare à « {0} », un texte : Watcher compare alors en texte (10 est inférieur à « 5 »), et la traduction aussi. Si le seuil est un nombre, retirez les guillemets dans la watch.':
    'The condition compares with “{0}”, a text: Watcher then compares as text (10 is lower than “5”), and so does the translation. If the threshold is a number, remove the quotes in the watch.',
  'bornes du seuil « entre »': 'bounds of the “between” threshold',
  'La traduction exclut les bornes ({0}) : vérifiez le comportement de la watch d’origine sur une valeur égale à une borne.':
    'The translation excludes the bounds ({0}): check how the original watch behaves on a value equal to a bound.',
  'condition non reliée': 'condition not linked',
  'hits.total.value dans une watch': 'hits.total.value in a watch',
  'Dans une watch, hits.total est un entier (rest_total_hits_as_int vaut true par défaut) : ctx.payload.hits.total.value est vide, et la condition d’origine ne se déclenche jamais (sauf not_eq). La traduction suit l’intention, le nombre de documents : vérifiez l’historique de la watch (status.last_met_condition).':
    'In a watch, hits.total is an integer (rest_total_hits_as_int defaults to true): ctx.payload.hits.total.value is empty, and the original condition never fires (except not_eq). The translation follows the intent, the number of documents: check the history of the watch (status.last_met_condition).',
  'hits.total objet': 'hits.total object',
  'La recherche demande rest_total_hits_as_int: false : hits.total est un objet ({ value, relation }), qu’une comparaison numérique ne satisfait pas. La traduction suit l’intention, le nombre de documents.':
    'The search asks for rest_total_hits_as_int: false: hits.total is an object ({ value, relation }), which a numeric comparison does not satisfy. The translation follows the intent, the number of documents.',
  'décompte plafonné': 'capped count',
  'Sans track_total_hits: true, Elasticsearch arrête le décompte à {0} : la watch d’origine compare un total plafonné, la traduction le nombre exact.':
    'Without track_total_hits: true, Elasticsearch stops counting at {0}: the original watch compares a capped total, the translation the exact number.',
  'décompte de la condition': 'count of the condition',
  'Le décompte des documents n’a pas pu être traduit.': 'The document count could not be translated.',
  'liste vide': 'empty list',
  'La recherche ne renvoie aucun document (size: 0) : la condition a toujours la même valeur.':
    'The search returns no document (size: 0): the condition always has the same value.',
  '{0} : l’élément comparé (path) n’est pas précisé.': '{0}: the compared element (path) is not given.',
  'destinataires par défaut': 'default recipients',
  ', objet « {0} »': ', subject “{0}”',
  'compte par défaut': 'default account',
  'alerte de Stack Monitoring': 'Stack Monitoring alert',
  'Watch créée par la supervision d’Elasticsearch (alertes de cluster) : elle surveille le cluster Elasticsearch lui-même et disparaît avec lui. Sans objet pour la migration.':
    'Watch created by Elasticsearch monitoring (cluster alerts): it watches the Elasticsearch cluster itself and disappears with it. Not applicable to the migration.',
  'L’entrée « {0} »': 'The input “{0}”',
  'L’entrée': 'The input',
  'référence à une entrée précédente': 'reference to a previous input',
  '{0} se sert du résultat d’une entrée précédente ({{ctx.payload.…}}) : la valeur devient un paramètre, à fournir par l’outil qui enchaîne les requêtes.':
    '{0} uses the result of a previous input ({{ctx.payload.…}}): the value becomes a parameter, to be supplied by the tool that chains the queries.',
  'Entrée « {0} »': 'Input “{0}”',
  'entrée http': 'http input',
  '{0} appelle {1}{2} : la donnée surveillée se récupère autrement dans l’outil cible.':
    '{0} calls {1}{2}: get the monitored data another way in the target tool.',
  ' (état du cluster Elasticsearch : sans équivalent après la migration ; la santé de ClickHouse se lit dans ses tables system.*)':
    ' (state of the Elasticsearch cluster: no equivalent after the migration; the health of ClickHouse is read from its system.* tables)',
  'entrée simple': 'simple input',
  '{0} fournit des valeurs fixes ({1}) : rien à interroger.': '{0} supplies fixed values ({1}): nothing to query.',
  'entrée {0}': '{0} input',
  '{0} est de type {1}, que Passerelle ne lit pas.': '{0} is of type {1}, which Passerelle does not read.',
  'seuil de l’interface Watcher': 'threshold of the Watcher interface',
  'metadata.watcherui ne correspond pas à la requête : la condition est lue dans son script.':
    'metadata.watcherui does not match the query: the condition is read from its script.',
  'condition toujours vraie': 'condition always true',
  'Les actions partent à chaque exécution : la requête traduite fournit les données de la notification.':
    'The actions fire on every run: the translated query supplies the data of the notification.',
  'condition jamais vraie': 'condition never true',
  'La condition never empêche toute action : la watch ne sert peut-être plus.':
    'The never condition prevents any action: the watch may no longer be used.',
  'Décision : {0}.': 'Decision: {0}.',
  'La transformation': 'The transform',
  'Le script de transformation prépare les données des notifications : à réécrire (SQL ou modèle de message de l’outil cible).':
    'The transform script prepares the data of the notifications: to rewrite (SQL or message template of the target tool).',
  'Type de transformation que Passerelle ne lit pas.': 'Transform type that Passerelle does not read.',
  ', relance au plus toutes les {0}': ', repeated at most every {0}',
  '{0}. Les comptes (e-mail, Slack, PagerDuty, Jira) sont déclarés dans elasticsearch.yml, pas dans la watch.':
    '{0}. Accounts (email, Slack, PagerDuty, Jira) are declared in elasticsearch.yml, not in the watch.',
  'action index': 'index action',
  'L’action {0} écrit dans l’index Elasticsearch {1} : à remplacer (table ClickHouse, ou rien) selon l’usage de cet index.':
    'The action {0} writes to the Elasticsearch index {1}: to be replaced (a ClickHouse table, or nothing) depending on how this index is used.',
  'condition d’action': 'action condition',
  'L’action {0} a sa propre condition : à recréer dans la politique de notification de l’outil cible.':
    'The action {0} has its own condition: recreate it in the notification policy of the target tool.',
  'transformation Painless d’action': 'Painless action transform',
  'L’action {0} transforme les données par un script : à réécrire dans le modèle du message.':
    'The action {0} transforms the data with a script: rewrite it in the message template.',
  'action foreach': 'foreach action',
  'L’action {0} part une fois par élément de {1} : une notification par ligne du résultat, à reproduire dans l’outil cible.':
    'The action {0} fires once per element of {1}: one notification per row of the result, to reproduce in the target tool.',
  'Type d’action que Passerelle ne décrit pas ({0}).': 'Action type that Passerelle does not describe ({0}).',
  'aucune action': 'no action',
  'La watch n’a pas d’action : elle ne prévient personne.': 'The watch has no action: it notifies nobody.',
  'Une notification au plus toutes les {0} : à reproduire (Grafana : intervalle de répétition de la politique de notification).':
    'At most one notification every {0}: to reproduce (Grafana: repeat interval of the notification policy).',
  'watch désactivée': 'watch disabled',
  'La watch est désactivée : migrez-la seulement si elle sert encore.':
    'The watch is disabled: migrate it only if it is still used.',
  'watch illisible': 'unreadable watch',
  'La watch n’a pas pu être analysée : {0}': 'The watch could not be parsed: {0}',
  'sans objet': 'not applicable',
  désactivée: 'disabled',
  'l’heure prévue de l’exécution': 'the scheduled time of the run',
  'l’heure du déclenchement': 'the time of the trigger',
  'l’heure réelle de l’exécution': 'the actual time of the run',
  'Les requêtes attendent {0}, connue{1} à l’exécution seulement. Le planificateur la fournit à chaque passage : `--param_{2}="$(date -u +%Y-%m-%dT%H:%M:%SZ)"` avec clickhouse-client, `param_{3}=…` dans l’URL de l’interface HTTP.':
    'The queries expect {0}, only known at run time. The scheduler supplies it on each run: `--param_{2}="$(date -u +%Y-%m-%dT%H:%M:%SZ)"` with clickhouse-client, `param_{3}=…` in the URL of the HTTP interface.',
  '{0} : valeur{1} lue{2} dans le résultat d’une entrée précédente, à fournir par l’outil qui enchaîne les requêtes.':
    '{0}: {1?values|value} read from the result of a previous input, to be supplied by the tool that chains the queries.',
  '# Migration des watches Elasticsearch vers ClickHouse': '# Elasticsearch watches to ClickHouse migration',
  'Source : {0}.': 'Source: {0}.',
  '{0} watch{1} à migrer{2}, {3} requête{4} traduite{5}, {6} condition{7} traduite{8} en décision SQL.':
    '{0} {0:watch|watches} to migrate{2}, {3} {3:query|queries} translated, {6} {6:condition|conditions} translated into an SQL decision.',
  ' (dont {0} désactivée{1})': ' ({0} of them disabled)',
  '{0} watch{1} de Stack Monitoring, sans objet après la migration : non comptée{2}.':
    '{0} Stack Monitoring {0:watch|watches}, not applicable after the migration: not counted.',
  'Éléments illisibles : {0} ({1}{2}).': 'Unreadable elements: {0} ({1}{2}).',
  '| Watches | Prêtes | À vérifier | À reprendre | Non reconnues |':
    '| Watches | Ready | To review | To rework | Unrecognized |',
  '*Prête* : requête et condition traduites directement. *À vérifier* : traduites, avec un écart de comportement à confirmer. *À reprendre* : une partie ne se traduit pas et s’écrit à la main. Dans tous les cas, la planification et les notifications se recréent dans l’outil d’alerte cible.':
    '*Ready*: query and condition translated directly. *To review*: translated, with a difference in behavior to confirm. *To rework*: a part cannot be translated and has to be written by hand. In every case, the schedule and the notifications have to be recreated in the target alerting tool.',
  'Actions à recréer : {0}.': 'Actions to recreate: {0}.',
  '| Watch | État | Planification | Condition | Actions | Verdict |':
    '| Watch | Status | Schedule | Condition | Actions | Verdict |',
  '## Exécuter les requêtes': '## Running the queries',
  '## Détail par watch': '## Details by watch',
  'Sans objet': 'Not applicable',
  ' Index : {0}.': ' Index: {0}.',
  '- **Entrée** : {0}.': '- **Input**: {0}.',
  '- **Condition** : {0}.': '- **Condition**: {0}.',
  '- **{0}** : {1}': '- **{0}**: {1}',
  '- **Condition remplie pour la dernière fois** : {0}.': '- **Condition last met**: {0}.',
  décision: 'decision',
  Planification: 'Schedule',
  '<b>Planification</b> : {0}{1}': '<b>Schedule</b>: {0}{1}',
  '<b>Entrée</b> : {0}': '<b>Input</b>: {0}',
  'Watches Elasticsearch': 'Watches Elasticsearch',
  'Migration des watches Elasticsearch vers ClickHouse': 'Elasticsearch watches to ClickHouse migration',
  '{0}{1} watches à migrer, {2} requêtes et {3} conditions traduites.{4}':
    '{0}{1} {1:watch|watches} to migrate, {2} {2:query|queries} and {3} {3:condition|conditions} translated.{4}',
  ' {0} watch(es) de Stack Monitoring, sans objet.': ' {0} Stack Monitoring watch(es), not applicable.',
  prêtes: 'ready',
  'Répartition des verdicts sur {0} watches': 'Verdicts across {0} {0:watch|watches}',
  Toutes: 'All',
  Prêtes: 'Ready',
  'Exécuter les requêtes': 'Running the queries',
  'Détail par watch': 'Details by watch',
  // src/engine/intent.js
  'l’export .ndjson des objets sauvegardés (Stack Management › Saved Objects › Export)':
    'the .ndjson export of the saved objects (Stack Management › Saved Objects › Export)',
  'Traduire des tableaux de bord Kibana en SQL': 'Translate Kibana dashboards into SQL',
  'Traduire une requête Elasticsearch en SQL ClickHouse': 'Translate an Elasticsearch query into ClickHouse SQL',
  Requêtes: 'Queries',
  'une requête DSL (.json) ou une requête de la console Kibana (GET index/_search)':
    'a DSL query (.json) or a Kibana console request (GET index/_search)',
  'Écrire le pipeline Vector (VRL) d’un fichier de log': 'Write the Vector pipeline (VRL) of a log file',
  'quelques lignes de journal ou un fichier .log': 'a few log lines or a .log file',
  'Traduire un pipeline Logstash en configuration Vector (VRL)':
    'Translate a Logstash pipeline into a Vector configuration (VRL)',
  'un ou plusieurs fichiers .conf': 'one or more .conf files',
  'Traduire un pipeline d’ingestion Elasticsearch en VRL': 'Translate an Elasticsearch ingest pipeline into VRL',
  'le pipeline en YAML ou en JSON, ou la requête PUT _ingest/pipeline':
    'the pipeline in YAML or JSON, or the PUT _ingest/pipeline request',
  'Reprendre un tableau de bord Grafana sur ClickHouse': 'Move a Grafana dashboard to ClickHouse',
  'l’export JSON du tableau de bord': 'the JSON export of the dashboard',
  'Traduire des alertes Watcher': 'Translate Watcher alerts',
  'les watches (console Kibana ou GET _watcher/_query/watches)':
    'the watches (Kibana console or GET _watcher/_query/watches)',
  'Créer les tables ClickHouse à partir des mappings': 'Create the ClickHouse tables from the mappings',
  'un modèle d’index ou des mappings (GET index/_mapping)': 'an index template or mappings (GET index/_mapping)',
  'Reprendre la recherche plein texte (analyseurs)': 'Carry over full-text search (analyzers)',
  'la définition d’un index avec ses analyseurs personnalisés': 'the definition of an index with its custom analyzers',
  'Configurer ClickHouse, Kafka et Vector': 'Configure ClickHouse, Kafka and Vector',
  Réglages: 'Settings',
  'les adresses, les topics, ou un passerelle.yaml': 'the addresses, the topics, or a passerelle.yaml',
  'Brancher le modèle d’AI help': 'Connect the AI help model',
  'Réglages › AI help': 'Settings › AI help',
  'l’endpoint, le modèle et son jeton (model_token)': 'the endpoint, the model and its token (model_token)',
  'Automatiser les traductions (API, CLI, CI)': 'Automate the translations (API, CLI, CI)',
  'Docs › API et IaC': 'Docs › API and IaC',
  'Préparer l’architecture cible et la bascule': 'Prepare the target architecture and the cutover',
  'Docs › Architecture': 'Docs › Architecture',
  'Traduire mon tableau de bord Kibana en SQL': 'Translate my Kibana dashboard into SQL',
  'Convertir mon pipeline Logstash en VRL': 'Convert my Logstash pipeline to VRL',
  'Créer une transformation Vector depuis mon fichier de log, avec un rendu':
    'Create a Vector transform from my log file, with a preview',
  'Créer les tables ClickHouse à partir de mes mappings': 'Create the ClickHouse tables from my mappings',
  'Reprendre mes alertes Watcher': 'Migrate my Watcher alerts',
  'Automatiser les traductions dans ma CI': 'Automate the translations in my CI',
  'Traduire une requête Elasticsearch en SQL': 'Translate an Elasticsearch query into SQL',
  'Traduire une requête de la console Kibana en SQL': 'Translate a Kibana console query into SQL',
  'Comprendre la traduction de ma requête DSL': 'Understand the translation of my DSL query',
  'Valider ma requête DSL traduite sur ClickHouse': 'Validate my translated DSL query on ClickHouse',
  'Inventorier mon export Kibana': 'Take stock of my Kibana export',
  'Traduire mes visualisations Lens en SQL': 'Translate my Lens visualizations into SQL',
  'Reprendre mes règles de détection Kibana': 'Migrate my Kibana detection rules',
  'Écrire le pipeline Vector de mon fichier de log': 'Write the Vector pipeline of my log file',
  'Voir le rendu de mes logs découpés par Vector': 'Preview my logs once parsed by Vector',
  'Découper mes logs nginx en champs': 'Split my nginx logs into fields',
  'Parser mes logs Java avec leurs traces de pile': 'Parse my Java logs with their stack traces',
  'Traduire ma configuration Logstash pour Vector': 'Translate my Logstash configuration for Vector',
  'Voir la topologie de mon pipeline Logstash': 'See the topology of my Logstash pipeline',
  'Traduire mon pipeline d’ingestion Elasticsearch en VRL': 'Translate my Elasticsearch ingest pipeline into VRL',
  'Convertir mes processeurs d’ingestion pour Vector': 'Convert my ingest processors for Vector',
  'Reprendre mon tableau de bord Grafana sur ClickHouse': 'Move my Grafana dashboard to ClickHouse',
  'Traduire mes watches Elasticsearch': 'Translate my Elasticsearch watches',
  'Traduire mon modèle d’index en tables ClickHouse': 'Translate my index template into ClickHouse tables',
  'Reprendre ma recherche plein texte': 'Carry over my full-text search',
  'Traduire mes analyseurs et synonymes': 'Translate my analyzers and synonyms',
  'Importer mon fichier passerelle.yaml': 'Import my passerelle.yaml file',
  'Configurer mon modèle Qwen ou Ollama': 'Configure my Qwen or Ollama model',
  'Appeler l’API de Passerelle avec curl': 'Call the Passerelle API with curl',
  'Utiliser la ligne de commande': 'Use the command line',
  'Planifier la double ingestion': 'Plan the dual ingestion',
  'Pipeline Logstash': 'Logstash pipeline',
  'Export Kibana (objets sauvegardés)': 'Kibana export (saved objects)',
  'Export Kibana (règles de détection)': 'Kibana export (detection rules)',
  'Tableau de bord Grafana': 'Grafana dashboard',
  'Pipeline d’ingestion Elasticsearch': 'Elasticsearch ingest pipeline',
  'Requête de la console Kibana': 'Kibana console query',
  'Index avec analyseurs': 'Index with analyzers',
  'Mappings ou modèle d’index': 'Mappings or index template',
  'Journal ({0} lignes)': 'Log ({0} lines)',
  'Ligne de journal': 'Log line',
  'Requête DSL': 'DSL query',
  'réponse du modèle hors format (JSON attendu)': 'model response outside the format (JSON expected)',
  'réponse du modèle hors format (objet attendu)': 'model response outside the format (object expected)',
  'destination inconnue dans la réponse du modèle : « {0} »': 'unknown destination in the model response: “{0}”',
  // mots seuls, et textes ajoutés avec les deux langues
  ' « {0} »': ' “{0}”',
  '# Conversion Grafana vers ClickHouse{0}': '# Grafana to ClickHouse conversion{0}',
  '# Enrichissement : {0}': '# Enrichment: {0}',
  '## Bilan': '## Summary',
  '## Propositions': '## Proposals',
  ', couverture {0} %': ', coverage {0}%',
  ', sauf {0}': ', except {0}',
  ', vers {0}': ', to {0}',
  '- **Planification** : {0}{1}.': '- **Schedule**: {0}{1}.',
  '-- Watch : {0} ({1})\n-- Verdict : {2}\n-- Planification : {3}{4}\n-- Condition : {5}\n':
    '-- Watch: {0} ({1})\n-- Verdict: {2}\n-- Schedule: {3}{4}\n-- Condition: {5}\n',
  Cas: 'Cases',
  'Discover, {0} onglets': 'Discover, {0} tabs',
  'JSON illisible : {0}': 'unreadable JSON: {0}',
  'JSON invalide (position {0})': 'invalid JSON (position {0})',
  'JSON invalide : {0}': 'invalid JSON: {0}',
  Nature: 'Kind',
  Nom: 'Name',
  'Plusieurs emit()': 'Several emit()',
  'Sous-champ': 'Subfield',
  Transformation: 'Transform',
  'Utilisez ORDER BY geoDistance(lon, lat, x, y).': 'Use ORDER BY geoDistance(lon, lat, x, y).',
  '[{0}] Configuration introuvable': '[{0}] Configuration not found',
  '[{0}] File persistante': '[{0}] Persistent queue',
  aires: 'area',
  avril: 'April',
  calcule: 'computes',
  carte: 'map',
  'carte {0}': '{0} map',
  'classeur Canvas': 'Canvas workpad',
  'compte {0}': 'account {0}',
  'condition en langage {0}': 'condition in the {0} language',
  'connexions SSH (sshd)': 'SSH connections (sshd)',
  'copy_to vers {0}': 'copy_to to {0}',
  courbes: 'line',
  'couverture {0} %': 'coverage {0}%',
  'depuis un pipeline Logstash': 'from a Logstash pipeline',
  'depuis {0} pipeline{1} Logstash (pipelines.yml)': 'from {0} Logstash {0:pipeline|pipelines} (pipelines.yml)',
  dimanche: 'Sunday',
  'doc.containsKey() toujours vrai': 'doc.containsKey() always true',
  elle: 'it',
  elles: 'them',
  'emplacement {0} ≠ {1}': 'slot {0} ≠ {1}',
  entre: 'between',
  'espace Graph': 'Graph workspace',
  'garde : {0}': 'guard: {0}',
  gaufre: 'waffle',
  'graphique XY': 'XY chart',
  'identifiant en double': 'duplicate identifier',
  identique: 'identical',
  identiques: 'identical',
  'il y a {0} {1}': '{0} {1} ago',
  // la période d’une requête, en une phrase
  'début de l’année': 'start of the year',
  'fin de l’année': 'end of the year',
  'l’année en cours': 'the current year',
  'l’année précédente': 'the previous year',
  'début du mois': 'start of the month',
  'fin du mois': 'end of the month',
  'le mois en cours': 'the current month',
  'le mois précédent': 'the previous month',
  'début de la semaine': 'start of the week',
  'fin de la semaine': 'end of the week',
  'la semaine en cours': 'the current week',
  'la semaine précédente': 'the previous week',
  'début du jour': 'start of the day',
  'fin du jour': 'end of the day',
  'la journée en cours': 'the current day',
  'la journée précédente': 'the previous day',
  'début de l’heure': 'start of the hour',
  'fin de l’heure': 'end of the hour',
  'l’heure en cours': 'the current hour',
  'l’heure précédente': 'the previous hour',
  'début de la minute': 'start of the minute',
  'fin de la minute': 'end of the minute',
  'la minute en cours': 'the current minute',
  'la minute précédente': 'the previous minute',
  'début de la seconde': 'start of the second',
  'fin de la seconde': 'end of the second',
  'la seconde en cours': 'the current second',
  'la seconde précédente': 'the previous second',
  'les {0} dernières {1} complètes': 'the last {0} full {1}',
  'les {0} derniers {1} complets': 'the last {0} full {1}',
  'dans {0} {1}': 'in {0} {1}',
  '{0} ({1})': '{0} ({1})',
  intervalle: 'interval',
  'intervalle Lucene': 'Lucene range',
  janvier: 'January',
  jauge: 'gauge',
  j: 'd',
  '/accueil': '/home',
  '/recherche': '/search',
  '/panier': '/cart',
  '/compte': '/account',
  '/exemple': '/example',
  'hote-{0}': 'host-{0}',
  Référence: 'Reference',
  jeudi: 'Thursday',
  juillet: 'July',
  juin: 'June',
  lundi: 'Monday',
  'l’a': 'it',
  mai: 'May',
  maintenant: 'now',
  mardi: 'Tuesday',
  mars: 'March',
  mercredi: 'Wednesday',
  moyenne: 'average',
  'niveau {0}': 'level {0}',
  novembre: 'November',
  objectif: 'goal',
  octobre: 'October',
  'pipeline {0} sous un regroupement': '{0} pipeline under a grouping',
  planification: 'schedule',
  'planification {0}': '{0} schedule',
  'projet {0}': 'project {0}',
  'recherche ES|QL': 'ES|QL search',
  reconnue: 'recognized',
  regroupe: 'groups',
  'regroupement Lens {0}': 'Lens {0} grouping',
  'regroupement Nested': 'Nested grouping',
  'regroupement ip_prefix': 'ip_prefix grouping',
  'regroupement time_series': 'time_series grouping',
  'regroupement {0}': '{0} grouping',
  'renvoie {0} document{1}': 'returns {0} {0:document|documents}',
  samedi: 'Saturday',
  seconde: 'second',
  secteurs: 'pie',
  septembre: 'September',
  'si … alors': 'if … then',
  somme: 'sum',
  statistiques: 'statistics',
  'taux{0}{1}': 'rate{0}{1}',
  'traducteur : {0}': 'translator: {0}',
  'traducteur : {0}{1}': 'translator: {0}{1}',
  'traduction : {0}': 'translation: {0}',
  'transformation Painless': 'Painless transform',
  'transformation {0}': '{0} transform',
  trimestre: 'quarter',
  vendredi: 'Friday',
  'vers {0}': 'to {0}',
  'visualisation Vega': 'Vega visualization',
  '{0} : JSON illisible ({1})': '{0}: unreadable JSON ({1})',
  '{0} : JSON invalide ({1})': '{0}: invalid JSON ({1})',
  '{0} : proposition AI help ({1})': '{0}: AI help proposal ({1})',
  '{0} : watch {1} introuvable (found: false)': '{0}: watch {1} not found (found: false)',
  '{0} Kio': '{0} KiB',
  '{0} Mio': '{0} MiB',
  '{0} contiennent {1}': '{0} contain {1}',
  '{0} contient {1}': '{0} contains {1}',
  '{0} destinataire{1}': '{0} {0:recipient|recipients}',
  '{0} identique{1}': '{0} identical',
  '{0} incomplet': 'incomplete {0}',
  '{0} invalide': 'invalid {0}',
  '{0} lien(s)': '{0} link(s)',
  '{0} processeur{1}{2}': '{0} {0:processor|processors}{2}',
  '{0}. {1}, {2}. Identifiant : `{3}`.{4}{5}': '{0}. {1}, {2}. Identifier: `{3}`.{4}{5}',
  '{0}. {1}. Identifiant : `{2}`.{3}{4}{5}': '{0}. {1}. Identifier: `{2}`.{3}{4}{5}',
  '{0}[{1} seul]': '{0}[{1} only]',
  '{0}[{1} seul] {2}': '{0}[{1} only] {2}',
  '| Annotation | Verdict | Traduction |': '| Annotation | Verdict | Translation |',
  '| Variable | Verdict | Traduction |': '| Variable | Verdict | Translation |',
  '« {0} »': '“{0}”',
  // la ponctuation, qui diffère d’une langue à l’autre
  ' ; ': '; ',
  '{0} : « {1} » : {2}': '{0}: “{1}”: {2}',
  '- {0} : {1}': '- {0}: {1}',
  '{0} : {1}.': '{0}: {1}.',
  '{0} : {1}': '{0}: {1}',
  '[{0}] {1} : ES {2}… / CH {3}…': '[{0}] {1}: ES {2}… / CH {3}…',
  'HTTP {0} {1} : {2}': 'HTTP {0} {1}: {2}',
  '[{0}] ClickHouse : {1}': '[{0}] ClickHouse: {1}',
  'ClickHouse : {0}': 'ClickHouse: {0}',
  '{0} {1}{2} : {3}.': '{0} {1}{2}: {3}.',
  ' : {0}': ': {0}',
  '- {0} : **{1}** — {2}': '- {0}: **{1}** — {2}',
  '{0} : option{1} {2}': '{0}: option{1} {2}',
  'geoip : network': 'geoip: network',
  ' ; …': '; …',
  '### {0} : {1}': '### {0}: {1}',
  '{0} :': '{0}:',
  '<b>{0}</b> : {1}': '<b>{0}</b>: {1}',
  '<b>{0}</b> ({1}) : {2}': '<b>{0}</b> ({1}): {2}',
  '-- {0} : {1} ({2})\n-- Verdict : {3}\n': '-- {0}: {1} ({2})\n-- Verdict: {3}\n',
  'KQL : {0} (position {1})': 'KQL: {0} (position {1})',
  'throttle : max_age, max_counters': 'throttle: max_age, max_counters',
  '{0} : {1}{2}': '{0}: {1}{2}',
  '{0} : geo_point': '{0}: geo_point',
  '{0} : dense_vector': '{0}: dense_vector',
  '{0} : histogram': '{0}: histogram',
  '{0} : aggregate_metric_double': '{0}: aggregate_metric_double',
  '-- Condition : {0}\n{1};': '-- Condition: {0}\n{1};',
  '{0} : {1}{2}{3}{4}': '{0}: {1}{2}{3}{4}',
  '- **{0}** ({1} watch{2}) : {3}': '- **{0}** ({1} watch{2}): {3}',
  '` ; `': '`; `',
  '<b>Condition</b> : {0}': '<b>Condition</b>: {0}',
  // src/engine/board.js
  '{0} {1} : ES {2} / CH {3}': '{0} {1}: ES {2} / CH {3}',
  '{0} : valeurs différentes': '{0}: different values',
  '{0} valeurs différentes': '{0} different values',
  'ordre différent à partir de la ligne {0} : ES {1} / CH {2}': 'different order from row {0}: ES {1} / CH {2}',
  'colonnes absentes côté CH : {0}': 'columns missing on the CH side: {0}',
  '{0} lignes différentes, ex. ES {1} / CH {2}': '{0} different rows, e.g. ES {1} / CH {2}',
  '{0} lignes différentes': '{0} different rows',
  'Carte, {0} marques': 'Map, {0} marks',
  // src/engine/dsl.js
  'Recherche sur tous les champs': 'Search across all fields',
  'La recherche ne nomme pas de champ. Elasticsearch regarde les {0} colonnes de texte de la table ; le SQL se limite aux champs texte déclarés ({1}). Nommez le champ dans la requête pour un résultat exact.':
    'The search names no field. Elasticsearch looks at the table’s {0} text columns; the SQL keeps to the declared text fields ({1}). Name the field in the query for an exact result.',
  'filtre sur _index': 'filter on _index',
  '« {0} » désigne un index : la table ne garde pas l’index d’origine de ses lignes. Ajoutez une colonne qui le porte, ou filtrez sur un champ qui distingue ces documents.':
    '“{0}” names an index: the table does not keep the index its rows came from. Add a column that holds it, or filter on a field that tells these documents apart.',
  '_index lu dans data_stream.*': '_index read in data_stream.*',
  'La table ne garde pas l’index d’origine de ses lignes : le filtre sur {0} porte sur les champs data_stream.* du document. Il est juste pour un flux de données ; un index de destination (transform, _latest) porte un autre nom que son jeu de données : donnez-lui sa table dans clickhouse.index_mapping.':
    'The table does not keep the index its rows came from: the filter on {0} applies to the document’s data_stream.* fields. This is right for a data stream; a destination index (transform, _latest) has another name than its dataset: give it its own table in clickhouse.index_mapping.',
  'position absente : (0, 0)': 'missing position: (0, 0)',
  'Une colonne Point ne garde pas l’absence : un document sans position y prend la valeur par défaut, (0, 0), que le SQL écarte. Un vrai point à la longitude 0 et à la latitude 0 le serait aussi ; une colonne Nullable(Point) lève l’ambiguïté.':
    'A Point column does not keep absence: a document without a position gets the default value, (0, 0), which the SQL leaves out. A real point at longitude 0 and latitude 0 would be left out too; a Nullable(Point) column removes the ambiguity.',
  'Moyenne des longitudes et moyenne des latitudes, comme Elasticsearch pour des points. Le résultat est une paire (longitude, latitude).':
    'Mean of the longitudes and mean of the latitudes, as Elasticsearch does for points. The result is a (longitude, latitude) pair.',
  'Les positions de l’entité, triées : le tracé est un tableau de paires (longitude, latitude).':
    'The positions of the entity, sorted: the track is an array of (longitude, latitude) pairs.',
  'chemin « {0} » : top_metrics se lit par le nom de sa mesure ({1}[{2}])':
    'path “{0}”: top_metrics is read by the name of its metric ({1}[{2}])',
  'Un groupe sans aucune valeur pour {0} sort en premier, comme dans Elasticsearch 8 et 9 ; la version 7 le met en dernier. Au-delà de {1} groupes (shard_size), ceux qui ont une valeur passent d’abord. Pour écarter les autres, filtrez les documents qui ont le champ.':
    'A group without any value for {0} comes first, as in Elasticsearch 8 and 9; version 7 puts it last. Beyond {1} groups (shard_size), those with a value go first. To leave the others out, filter on documents that have the field.',
  'par tranche dont la durée suit la période': 'by bucket whose length follows the time range',
  'Même grille hexagonale H3 qu’Elasticsearch. Les arguments de geoToH3 sont (latitude, longitude, précision) depuis ClickHouse 25.5 ; avant, la longitude vient en premier.':
    'Same H3 hexagonal grid as Elasticsearch. The arguments of geoToH3 are (latitude, longitude, resolution) since ClickHouse 25.5; before that, longitude comes first.',
  'Même découpage que ClickHouse, mais ce regroupement n’a pas été comparé à Elasticsearch : contrôlez-le sur vos données.':
    'Same split as ClickHouse, but this grouping has not been compared with Elasticsearch: check it on your data.',
  'par zone de {0}': 'by zone of {0}',
  'Plusieurs index, plusieurs tables': 'Several indices, several tables',
  '« {0} » réunit des index rangés dans des tables différentes ; le SQL ne lit que la première. Donnez au motif entier sa propre entrée dans clickhouse.index_mapping (une vue qui réunit les tables, ou une table de moteur Merge).':
    '“{0}” covers indices stored in different tables; the SQL reads only the first one. Give the whole pattern its own entry in clickhouse.index_mapping (a view that joins the tables, or a Merge table).',
  // src/engine/esql-parse.js
  'chaîne non fermée': 'unclosed string',
  'échappement « \\{0} » inconnu': 'unknown escape “\\{0}”',
  'nom entre accents graves non fermé': 'unclosed backquoted name',
  'caractère « {0} » inattendu': 'unexpected character “{0}”',
  ' près de « {0} »': ' near “{0}”',
  ' à la fin': ' at the end',
  'expression trop imbriquée': 'expression nested too deeply',
  'nom de champ attendu{0}': 'field name expected{0}',
  'nom de paramètre attendu{0}': 'parameter name expected{0}',
  'expression attendue{0}': 'expression expected{0}',
  'motif attendu{0}': 'pattern expected{0}',
  'nom d’index attendu{0}': 'index name expected{0}',
  'commande « {0} » inconnue': 'unknown command “{0}”',
  'une requête commence par FROM, TS ou ROW, pas par {0}': 'a query starts with FROM, TS or ROW, not with {0}',
  'texte inattendu{0}': 'unexpected text{0}',
  // src/engine/esql.js
  'colonne « {0} » inconnue à cette étape': 'column “{0}” unknown at this stage',
  'la variable ??{0} désigne un champ ou une fonction, et le tableau de bord ne donne pas sa valeur':
    'variable ??{0} stands for a field or a function, and the dashboard does not give its value',
  'un motif LIKE lu dans une variable': 'a LIKE pattern read from a variable',
  'une expression régulière à options': 'a regular expression with options',
  'l’opérateur « : » sur une expression': 'the “:” operator on an expression',
  'expression « {0} »': 'expression “{0}”',
  'la recherche plein texte sur une valeur calculée': 'full-text search on a computed value',
  'une opération entre deux durées': 'an operation between two durations',
  'Histogramme lu en valeurs et poids': 'Histogram read as values and weights',
  '{0} est attendu en Tuple(values Array(Float64), counts Array(UInt64)) : pour un histogramme exponentiel, une valeur par tranche non vide et son nombre d’observations. Les histogrammes d’une même tranche de temps s’additionnent (temporalité delta).':
    '{0} is expected as Tuple(values Array(Float64), counts Array(UInt64)): for an exponential histogram, one value per non-empty bucket and its number of observations. Histograms of the same time bucket add up (delta temporality).',
  'la conversion vers {0}': 'conversion to {0}',
  'une tranche automatique sans début ni fin': 'an automatic bucket without start or end',
  'un nombre de tranches calculé': 'a computed number of buckets',
  'des bornes de tranche calculées': 'computed bucket bounds',
  'une tranche de plusieurs mois ou années': 'a bucket of several months or years',
  'une limite lue dans une variable': 'a limit read from a variable',
  'la commande {0}': 'the {0} command',
  'STATS sans mesure ni regroupement': 'STATS without metric or grouping',
  'la mesure {0} hors de STATS': 'metric {0} outside STATS',
  'la fonction {0}': 'function {0}',
  'TS suivi d’une limite avant STATS': 'TS followed by a limit before STATS',
  'deux tranches de temps dans un même STATS': 'two time buckets in the same STATS',
  'la fenêtre glissante de {0}': 'the sliding window of {0}',
  'une mesure de série sans mesure d’ensemble ({0})': 'a per-series metric without an overall metric ({0})',
  'plusieurs motifs GROK': 'several GROK patterns',
  'une clé de DISSECT lue dans le texte': 'a DISSECT key read from the text',
  'USER_AGENT approché': 'Approximate USER_AGENT',
  'Elasticsearch lit l’en-tête avec la base de ua-parser ; la traduction reconnaît les navigateurs et les systèmes courants par leurs marques. Pour une base complète, chargez ua-parser dans un dictionnaire regexp_tree de ClickHouse.':
    'Elasticsearch reads the header with the ua-parser database; the translation recognizes common browsers and systems by their marks. For a full database, load ua-parser into a ClickHouse regexp_tree dictionary.',
  'une jointure sur une condition': 'a join on a condition',
  'LOOKUP JOIN sans schéma': 'LOOKUP JOIN without schema',
  'Les colonnes de {0}, chargée avec les documents de l’index {1}, ne sont pas connues : toutes sont ajoutées. Un champ présent des deux côtés est ambigu ; déclarez clickhouse.tables.{2}.columns pour que celui de la table de référence l’emporte, comme dans ES|QL.':
    'The columns of {0}, loaded with the documents of index {1}, are not known: all of them are added. A field present on both sides is ambiguous; declare clickhouse.tables.{2}.columns so that the one from the lookup table wins, as in ES|QL.',
  'LOOKUP JOIN sans le schéma de la table de référence (clickhouse.tables.{0}.columns)':
    'LOOKUP JOIN without the schema of the lookup table (clickhouse.tables.{0}.columns)',
  'La table de référence {0} remplace l’index {1} : chargez-y ses documents.':
    'Lookup table {0} replaces index {1}: load its documents into it.',
  'la mesure {0} d’un histogramme': 'metric {0} of a histogram',
  'un centile calculé': 'a computed percentile',
  'ST_CENTROID_AGG sur un champ dont la colonne n’est pas un Point':
    'ST_CENTROID_AGG on a field whose column is not a Point',
  'TOP qui rend un autre champ': 'TOP that returns another field',
  'un arrondi à un nombre de décimales calculé': 'rounding to a computed number of decimals',
  'REPLACE avec un motif calculé': 'REPLACE with a computed pattern',
  'FIELD_EXTRACT avec une clé calculée': 'FIELD_EXTRACT with a computed key',
  'CATEGORIZE : regroupement approché': 'CATEGORIZE: approximate grouping',
  'Elasticsearch réunit les messages dont les mots se ressemblent à 70 %. Le SQL réunit ceux qui ont les mêmes mots, dans le même ordre, une fois ôtés ceux qui portent un chiffre : des catégories plus fines, sous la même forme de motif.':
    'Elasticsearch groups messages whose words are 70% alike. The SQL groups those that have the same words, in the same order, once those containing a digit are removed: finer categories, in the same pattern form.',
  'DATE_TRUNC avec une durée calculée': 'DATE_TRUNC with a computed duration',
  'DATE_DIFF en « {0} »': 'DATE_DIFF in “{0}”',
  'DATE_FORMAT avec un format calculé': 'DATE_FORMAT with a computed format',
  'DATE_EXTRACT de « {0} »': 'DATE_EXTRACT of “{0}”',
  'MV_SLICE avec des bornes calculées': 'MV_SLICE with computed bounds',
  'une durée calculée': 'a computed duration',
  'Requête ES|QL illisible : {0}.': 'Unreadable ES|QL query: {0}.',
  'Division sans type connu': 'Division without a known type',
  'ES|QL rend un entier quand il divise deux entiers. Sans schéma, la traduction divise en décimal : fournissez le mapping de l’index pour qu’elle suive le type réel.':
    'ES|QL returns an integer when it divides two integers. Without a schema, the translation divides as decimal: provide the index mapping so that it follows the real type.',
  'Série temporelle lue dans _tsid': 'Time series read in _tsid',
  'TS calcule une mesure par série temporelle, et rien ne dit quelles colonnes de {0} identifient une série. La traduction lit une colonne _tsid. Fournissez le mapping de l’index (time_series_dimension) ou clickhouse.tables.{1}.dimensions pour qu’elle nomme les dimensions, ou ajoutez cette colonne.':
    'TS computes one metric per time series, and nothing says which columns of {0} identify a series. The translation reads a _tsid column. Provide the index mapping (time_series_dimension) or clickhouse.tables.{1}.dimensions so that it names the dimensions, or add this column.',
  'Dimensions des séries non déclarées': 'Series dimensions not declared',
  'TS calcule une mesure par série temporelle. La table ne dit pas quelles colonnes identifient une série : toutes ses colonnes de texte sont prises. Déclarez-les dans clickhouse.tables.{0}.dimensions (time_series_dimension dans le mapping).':
    'TS computes one metric per time series. The table does not say which columns identify a series: all its text columns are taken. Declare them in clickhouse.tables.{0}.dimensions (time_series_dimension in the mapping).',
  // src/engine/hjson.js
  'spécification illisible, ligne {0} : {1}': 'unreadable specification, line {0}: {1}',
  "texte ''' non fermé": "unclosed ''' text",
  'clé attendue': 'key expected',
  'trop imbriquée': 'nested too deeply',
  'liste non fermée': 'unclosed list',
  'objet non fermé': 'unclosed object',
  '« : » attendu après {0}': '“:” expected after {0}',
  // src/engine/kibana-panels.js
  Documents: 'Documents',
  Position: 'Position',
  Zone: 'Zone',
  Destination: 'Destination',
  'Zone source': 'Source zone',
  'Position source': 'Source position',
  'carte, couche « {0} »': 'map, layer “{0}”',
  'Les tracés par série temporelle (time_series) ne sont pas traduits : choisissez le champ qui identifie chaque entité.':
    'Tracks by time series (time_series) are not translated: choose the field that identifies each entity.',
  Tracé: 'Track',
  'Source de carte {0} sans traduction automatique : à recréer.':
    'Map source {0} has no automatic translation: rebuild it.',
  'Jointure {0} sans traduction automatique : à recréer.': 'Join {0} has no automatic translation: rebuild it.',
  'cadrage de la carte': 'map view',
  'Kibana ne demande que ce que montre la fenêtre de la carte, et affine la grille quand on zoome. La requête traduite porte sur le monde entier, au zoom enregistré ({0}).':
    'Kibana only asks for what the map window shows, and refines the grid when you zoom. The translated query covers the whole world, at the saved zoom level ({0}).',
  'carte sans données': 'map without data',
  'Aucune couche de cette carte ne lit Elasticsearch : il n’y a pas de requête à traduire.':
    'No layer of this map reads Elasticsearch: there is no query to translate.',
  'La spécification n’est pas dans l’export.': 'The specification is not in the export.',
  'Source {0}': 'Source {0}',
  'source Vega « {0} »': 'Vega source “{0}”',
  'Source de type {0} : elle ne lit pas Elasticsearch, à recréer.':
    'Source of type {0}: it does not read Elasticsearch, rebuild it.',
  'dessin Vega': 'Vega drawing',
  'Les données de la spécification sont traduites, une requête par source. Le dessin lui-même se garde tel quel dans un outil qui lit Vega (Grafana, avec le greffon Vega) : remplacez chaque source « url » par le résultat de sa requête. Le rendu de Passerelle montre les données, pas le dessin.':
    'The data of the specification is translated, one query per source. The drawing itself stays as it is in a tool that reads Vega (Grafana, with the Vega plugin): replace each “url” source with the result of its query. Passerelle’s rendering shows the data, not the drawing.',
  'dessin Vega sans données': 'Vega drawing without data',
  'La spécification ne lit pas Elasticsearch : il n’y a pas de requête à traduire.':
    'The specification does not read Elasticsearch: there is no query to translate.',
  'contenu libre': 'custom content',
  'Requête {0}': 'Query {0}',
  'gabarit HTML': 'HTML template',
  'Les données du panneau sont traduites ; son gabarit HTML (Liquid) se recrée dans l’outil cible (panneau Text ou HTML de Grafana). Le rendu de Passerelle montre les données en tableau.':
    'The panel’s data is translated; its HTML template (Liquid) is to be rebuilt in the target tool (Grafana’s Text or HTML panel). Passerelle’s rendering shows the data as a table.',
  'Image{0}{1}': 'Image{0}{1}',
  'anomalies (apprentissage automatique)': 'anomalies (machine learning)',
  'Scores d’anomalie': 'Anomaly scores',
  'Score d’anomalie': 'Anomaly score',
  'résultats d’apprentissage automatique': 'machine learning results',
  'Le panneau lit les résultats que les tâches {0} d’Elastic écrivent dans .ml-anomalies-*. La lecture est traduite, si vous copiez cet index ; le calcul des anomalies, lui, n’a pas d’équivalent dans ClickHouse et se remplace par votre propre détection.':
    'The panel reads the results that Elastic’s jobs {0} write to .ml-anomalies-*. Reading them is translated, if you copy that index; computing the anomalies has no equivalent in ClickHouse and is to be replaced with your own detection.',
  'motifs de journaux': 'log patterns',
  'Motifs de {0}': 'Patterns of {0}',
  'débit des journaux': 'log rate',
  'Documents par tranche': 'Documents per bucket',
  'analyse du débit': 'log rate analysis',
  'Le débit des journaux est traduit. La recherche des champs qui expliquent un pic, que Kibana lance à la demande, ne l’est pas.':
    'The log rate is translated. The search for the fields that explain a spike, which Kibana runs on demand, is not.',
  // src/engine/kibana.js
  'Au-delà de trois jours affichés, les tranches automatiques s’alignent sur le jour, découpé ici en UTC ; Kibana le découpe dans le fuseau de son paramètre dateFormat:tz, absent de l’export. Indiquez-le avec l’option --timezone.':
    'Beyond three days on screen, automatic buckets align on the day, cut here in UTC; Kibana cuts it in the time zone of its dateFormat:tz setting, missing from the export. Give it with the --timezone option.',
  'colonne citée introuvable': 'referenced column not found',
  '{0}, période décalée de {1}': '{0}, time range shifted by {1}',
  'requête ES|QL à reprendre': 'ES|QL query to rework',
  '{0} Requête : {1}': '{0} Query: {1}',
  'Ses valeurs viennent d’ES|QL, mais sa requête n’est pas dans l’export : à recréer avec une variable de l’outil cible.':
    'Its values come from ES|QL, but its query is not in the export: rebuild it with a variable of the target tool.',
  Minimum: 'Minimum',
  Maximum: 'Maximum',
  'La recherche n’a pas de requête lisible.': 'The search has no readable query.',
  // src/engine/schema.js
  'Rangé en Tuple(values, counts) : des valeurs et leur poids, que lisent les mesures traduites (centiles, moyenne, somme, comptage). Pour un histogramme exponentiel, écrivez une valeur par tranche non vide.':
    'Stored as Tuple(values, counts): values and their weight, which the translated metrics read (percentiles, average, sum, count). For an exponential histogram, write one value per non-empty bucket.',
  'Colonnes à plusieurs valeurs renommées': 'Multi-value columns renamed',
  '{0} : ClickHouse prend des colonnes Array ou Map de même préfixe pour une seule structure Nested, et refuse une ligne où leurs tailles diffèrent. Le profil garde la correspondance : les requêtes traduites et la configuration Vector écrivent dans la bonne colonne.':
    '{0}: ClickHouse takes Array or Map columns that share a prefix for a single Nested structure, and refuses a row where their sizes differ. The profile keeps the mapping: translated queries and the Vector configuration write to the right column.',
  // src/engine/base.js
  'boucle « while » sans borne lisible (un compteur comparé à une limite)':
    '“while” loop without a readable bound (a counter compared to a limit)',
  'variable « {0} » modifiée dans une boucle': 'variable “{0}” modified inside a loop',
  'boucle sur autre chose qu’une liste': 'loop over something other than a list',
  'valeur émise d’un type non pris en charge dans une boucle': 'value of an unsupported type emitted inside a loop',
  // src/engine/dsl.js
  'Champs runtime inutilisés': 'Unused runtime fields',
  'Champ runtime inutilisé': 'Unused runtime field',
  '{0} : aucune partie de la requête ne lit ce champ calculé, il n’est donc pas traduit.':
    '{0}: no part of the query reads this computed field, so it is not translated.',
  // src/engine/kibana.js
  'choix enregistrés dans les contrôles': 'choices saved in the controls',
  'Le tableau de bord s’ouvre avec un choix déjà fait dans ses contrôles : ce filtre est dans le SQL de chaque panneau.':
    'The dashboard opens with a choice already made in its controls: that filter is in the SQL of each panel.',
  // src/engine/dsl.js
  'Un groupe sans aucune valeur pour {0} sort en premier, comme dans Elasticsearch 8 et 9 ; la version 7 le met en dernier. Pour écarter ces groupes, filtrez les documents qui ont le champ.':
    'A group without any value for {0} comes first, as in Elasticsearch 8 and 9; version 7 puts it last. To leave these groups out, filter the documents that have the field.',
  // src/engine/kibana-formula.js
  'formule illisible : « {0} » attendu': 'unreadable formula: “{0}” expected',
  'formule illisible : texte incomplet': 'unreadable formula: incomplete text',
  'formule illisible : « {0} » inattendu': 'unreadable formula: unexpected “{0}”',
  'formule illisible : texte en trop': 'unreadable formula: extra text',
  'formule illisible : « {0} » hors d’une fonction': 'unreadable formula: “{0}” outside a function',
  'formule illisible : {0}() attend un champ': 'unreadable formula: {0}() expects a field',
  'formule illisible : une mesure est attendue': 'unreadable formula: a metric is expected',
  // src/engine/kibana.js
  'période propre au panneau': 'period specific to this panel',
  'Ce panneau ne suit pas le sélecteur du tableau de bord : il montre toujours {0} → {1}. Son SQL porte cette période.':
    'This panel does not follow the dashboard time picker: it always shows {0} → {1}. Its SQL carries that period.',
  'période propre à un panneau': 'period specific to a panel',
  '« {0} » ne suit pas le sélecteur du tableau de bord : il montre toujours {1} → {2}. Fixez cette période dans sa requête.':
    '“{0}” does not follow the dashboard time picker: it always shows {1} → {2}. Set that period in its query.',
  'Le tableau de bord s’ouvre sur une partie de sa période, de {0} % à {1} % ; Passerelle le montre sur la période entière. Le curseur se remplace par le sélecteur de période de l’outil cible.':
    'The dashboard opens on part of its period, from {0}% to {1}%; Passerelle shows the whole period. Replace the slider with the target tool’s time picker.',
  // src/engine/board.js
  'Période propre au panneau': 'Period specific to this panel',
  'et {0} autre{1}': 'and {0} more',
  '{0} parts, total {1}': '{0} slices, total {1}',
  'Tendance, {0} points, maximum {1}': 'Trend, {0} points, maximum {1}',
  '{0} autre{1}': '{0} more',
  // src/engine/kibana.js
  échantillonnage: 'sampling',
  'Kibana lit ici {0} % des documents et estime le total. Le SQL les lit tous : ses valeurs sont exactes, un peu différentes de celles de Kibana.':
    'Kibana reads {0}% of the documents here and estimates the total. The SQL reads them all: its values are exact, and slightly different from Kibana’s.',
  // src/engine/kibana.js
  'groupes repliés': 'collapsed groups',
  'Lens réunit les groupes de {0} après la requête (« Collapse by ») : le SQL le fait aussi.':
    'Lens merges the groups of {0} after the query (“Collapse by”): the SQL does it too.',
  // src/engine/dsl.js
  'term sans valeur pour {0}': 'term without a value for {0}',
  'terms avec une valeur null pour {0}': 'terms with a null value for {0}',
  'Mots sans opérateur sur {0}': 'Words without an operator on {0}',
  'Elasticsearch lit « {0} » comme une seule valeur : sur un nombre, une date ou un booléen, il refuse la requête ou ne trouve rien. La traduction cherche chaque valeur. Écrivez l’opérateur : {1}:({2}).':
    'Elasticsearch reads “{0}” as a single value: on a number, a date or a boolean, it refuses the query or finds nothing. The translation searches for each value. Write the operator: {1}:({2}).',
  'Elasticsearch cherche « {0} » d’un bloc dans un mot-clé, et mot à mot dans un champ texte. Sans schéma, rien ne dit lequel : la traduction cherche chaque mot. Mettez des guillemets pour le bloc, ou fournissez le mapping.':
    'Elasticsearch searches for “{0}” as a whole in a keyword, and word by word in a text field. Without a schema, nothing says which one it is: the translation searches for each word. Add quotes to search for the whole, or provide the mapping.',
  'Documents choisis par pertinence': 'Documents chosen by relevance',
  'Elasticsearch rend les {0} documents les mieux notés pour cette recherche. SQL n’a pas de score : la traduction trouve les mêmes documents, mais en garde d’autres dès qu’il y en a plus de {1}. Ajoutez un tri (sort) si l’ordre ne dépend pas du score.':
    'Elasticsearch returns the {0} best-scored documents for this search. SQL has no score: the translation finds the same documents, but keeps different ones as soon as there are more than {1}. Add a sort if the order does not depend on the score.',
  // src/engine/esql.js
  '« {0} », dont le type change d’une branche à l’autre': '“{0}”, whose type changes from one branch to another',
  'la métadonnée {0}, qu’une table ClickHouse ne garde pas': 'the {0} metadata, which a ClickHouse table does not keep',
  'une sous-requête qui rend un autre type que la valeur cherchée':
    'a subquery that returns a type other than the searched value',
  'une recherche dont le texte est calculé ({0})': 'a search whose text is computed ({0})',
  'des branches dont les colonnes diffèrent, sans schéma pour les nommer':
    'branches whose columns differ, without a schema to name them',
  'une ligne par objet (champ flattened)': 'one row per object (flattened field)',
  'INLINE STATS regroupé par un champ multivalué': 'INLINE STATS grouped by a multivalued field',
  '{0} avec {1} argument(s)': '{0} with {1} argument(s)',
  'l’option « {0} » de {1}': 'the “{0}” option of {1}',
  '{0} sur un objet entier (champ flattened)': '{0} on a whole object (flattened field)',
  'une mesure de série sur un champ multivalué': 'a series metric on a multivalued field',
  '{0} sur un champ multivalué': '{0} on a multivalued field',
  'un nom converti et répété dans GROK': 'a name both converted and repeated in GROK',
  'l’option « {0} » de USER_AGENT': 'the “{0}” option of USER_AGENT',
  'une jointure sur une valeur calculée': 'a join on a computed value',
  '« {0} », dont la lecture demande un calcul, dans une table de référence':
    '“{0}”, which needs a computation to be read, in a reference table',
  'une jointure entre deux types différents': 'a join between two different types',
  'Jointure entre deux types numériques': 'Join between two numeric types',
  '{0} et {1} n’ont pas le même type. Elasticsearch convertit l’un dans le type de l’autre et peut rapprocher deux nombres voisins ; ClickHouse ne rapproche que des valeurs égales. Donnez le même type aux deux colonnes si elles portent la même clé.':
    '{0} and {1} do not have the same type. Elasticsearch converts one to the type of the other and may match two neighbouring numbers; ClickHouse only matches equal values. Give both columns the same type if they carry the same key.',
  'un centile hors de 0 à 100': 'a percentile outside 0 to 100',
  'TOP avec un nombre ou un ordre calculé': 'TOP with a computed number or order',
  'un ordre qui ne range rien ({0})': 'an order that sorts nothing ({0})',
  '{0} d’adresses ou de versions': '{0} of addresses or versions',
  'SPLIT avec un séparateur calculé': 'SPLIT with a computed separator',
  'JSON_EXTRACT avec un chemin calculé': 'JSON_EXTRACT with a computed path',
  'le chemin « {0} » de JSON_EXTRACT': 'the path “{0}” of JSON_EXTRACT',
  'CIDR_MATCH avec un réseau calculé': 'CIDR_MATCH with a computed network',
  '{0} dans une autre base que 10': '{0} in a base other than 10',
  'TO_IP qui relit les zéros de tête': 'TO_IP that rereads leading zeros',
  'DATE_PARSE avec un fuseau écrit x, X, V, O ou z': 'DATE_PARSE with a time zone written x, X, V, O or z',
  'DATE_PARSE avec un format calculé': 'DATE_PARSE with a computed format',
  'DATE_PARSE avec un jour sans mois': 'DATE_PARSE with a day but no month',
  'MV_SORT avec un ordre calculé': 'MV_SORT with a computed order',
  'MV_CONCAT avec un séparateur calculé': 'MV_CONCAT with a computed separator',
  '{0} sur une expression': '{0} on an expression',
  'le format de date nommé « {0} »': 'the named date format “{0}”',
  'l’option SET {0}': 'the SET option {0}',
  'Mesures exactes au lieu d’approchées': 'Exact measures instead of approximate ones',
  'SET approximation demande une estimation sur un échantillon, avec un intervalle de confiance par mesure. La traduction lit toutes les lignes : ses valeurs sont exactes, et les colonnes d’intervalle manquent. Pour aller plus vite, lisez un échantillon avec SAMPLE sur une table MergeTree qui a une clé d’échantillonnage.':
    'SET approximation asks for an estimate on a sample, with a confidence interval for each measure. The translation reads every row: its values are exact, and the interval columns are missing. To go faster, read a sample with SAMPLE on a MergeTree table that has a sampling key.',
  'Colonnes inconnues du schéma': 'Columns unknown to the schema',
  '{0} : le schéma de {1} ne les décrit pas, et ClickHouse refusera la requête si elles n’existent pas. Complétez clickhouse.columns, ou vérifiez leur nom.':
    '{0}: the schema of {1} does not describe them, and ClickHouse will refuse the query if they do not exist. Complete clickhouse.columns, or check their name.',
  // src/engine/dsl.js
  'Moyennes et sommes en Float64': 'Averages and sums in Float64',
  'Elasticsearch calcule ses moyennes et ses sommes en Float64. ClickHouse additionne un entier de 64 bits dans 64 bits et repart de l’autre bout quand il déborde, sans le dire : la moyenne d’une taille de disque de 4 To est fausse dès 2,3 millions de documents. toFloat64() l’évite ; sur une colonne de 32 bits ou déjà décimale, il ne change rien et peut être retiré.':
    'Elasticsearch computes its averages and sums in Float64. ClickHouse adds up a 64-bit integer in 64 bits and wraps around when it overflows, without saying so: the average of a 4 TB disk size is wrong from 2.3 million documents on. toFloat64() avoids it; on a 32-bit or already decimal column it changes nothing and can be removed.',
  // src/engine/equivalence.js
  ', {0} ligne{1} lue{2}': ', {0} {0:row|rows} read',
  '{0} {1} sur ClickHouse.': '{0} {1} on ClickHouse.',
  'sont nettement plus lentes': 'are clearly slower',
  'est nettement plus lente': 'is clearly slower',
  'Aucune n’est nettement plus lente sur ClickHouse.': 'None is clearly slower on ClickHouse.',
  'Temps cumulé de {0} requête{1} : Elasticsearch {2}, ClickHouse {3}{4}. {5}':
    'Total time of {0} {0:query|queries}: Elasticsearch {2}, ClickHouse {3}{4}. {5}',
  'Durées annoncées par chaque moteur (took, elapsed), une seule exécution, l’un après l’autre : un ordre de grandeur, que les caches font varier. « Nettement plus lente » : deux fois plus, et au moins 100 ms de plus.':
    'Durations reported by each engine (took, elapsed), a single run, one engine after the other: an order of magnitude, which caches make vary. “Clearly slower”: twice as long, and at least 100 ms more.',
  '| Requête | Traduction | État | Documents | Elasticsearch | ClickHouse | Lignes lues |':
    '| Query | Translation | State | Documents | Elasticsearch | ClickHouse | Rows read |',
  '## Vitesse': '## Speed',
  Vitesse: 'Speed',
  'Lignes lues': 'Rows read',
  // src/engine/partage.js
  'Rapport sans données, à partager : noms de champs, d’index et de tables, valeurs, titres et adresses sont remplacés (c1, i1, t1, v1…) ou retirés. Restent la forme des requêtes, les types des colonnes, les verdicts, les remarques, les écarts en pourcentage, les durées et des comptes (documents trouvés, lignes lues). Relisez-le avant de l’envoyer : c’est du texte.':
    'Data-free report, to share: the names of fields, indices and tables, the values, titles and addresses are replaced (c1, i1, t1, v1…) or removed. What remains: the shape of the queries, the column types, the verdicts, the remarks, the differences in percent, the durations and some counts (documents found, rows read). Read it before sending it: it is plain text.',
  // src/engine/schema.js
  'Clé de tri d’après vos requêtes': 'Sorting key based on your queries',
  'Le nombre de valeurs de chaque colonne est supposé : passerelle verify le mesure une fois la table chargée.':
    'The number of values in each column is assumed: passerelle verify measures it once the table is loaded.',
  // src/engine/tri.js
  'autant de lignes lues': 'as many rows read',
  'environ {0} fois plus de lignes lues': 'about {0} times as many rows read',
  'environ {0} lignes lues en tout': 'about {0} rows read in all',
  'La clé en place, {0}, convient à ces {1} requêtes.': 'The current key, {0}, suits these {1} queries.',
  'Clé conseillée pour ces {0} requêtes : {1}{2}.': 'Recommended key for these {0} queries: {1}{2}.',
  'Avec la clé en place, {0} : {1}. En changer oblige à recopier la table.':
    'With the current key, {0}: {1}. Changing it means copying the table.',
  'Avec {0} : {1}.': 'With {0}: {1}.',
  '{0} de ces requêtes demandent les derniers documents : sans filtre sur {1}, elles lisent toute la période.':
    '{0} of these queries ask for the latest documents: without a filter on {1}, they read the whole period.',
  'Une de ces requêtes demande les derniers documents : sans filtre sur {0}, elle lit toute la période.':
    'One of these queries asks for the latest documents: without a filter on {0}, it reads the whole period.',
  '{0} requête{1}': '{0} {0:query|queries}',
  '{0} valeurs': '{0} values',
  '{0} valeurs supposées': '{0} assumed values',
  'Colonnes filtrées par valeur : {0}.': 'Columns filtered by value: {0}.',
  'Estimation d’après le nombre de valeurs de chaque colonne sur la période ; chaque requête compte une fois, quelle que soit sa fréquence.':
    'Estimate based on the number of values in each column over the period; each query counts once, however often it runs.',
  'Estimation sans vos données : le nombre de valeurs de chaque colonne est supposé d’après son type. passerelle verify le mesure sur ClickHouse.':
    'Estimate without your data: the number of values in each column is assumed from its type. passerelle verify measures it on ClickHouse.',
  '## Clé de tri': '## Sorting key',
  'Clé de tri': 'Sorting key',
  // src/engine/board-chiffres.js
  'toute valeur': 'any value',
  // src/engine/kibana.js
  'Le rendu les dessine ; dans Grafana, elles se recréent en seuils du panneau.':
    'The rendering draws them; in Grafana, recreate them as panel thresholds.',
  // src/engine/board.js
  'Panneau impossible à dessiner : {0}': 'This panel cannot be drawn: {0}'
});
