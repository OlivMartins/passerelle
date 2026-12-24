/*
 * Passerelle — l’aide de la ligne de commande, dans les deux langues. Un texte entier par langue : les colonnes et les
 * exemples se lisent mieux ainsi que phrase par phrase. scripts/test.mjs vérifie que les deux citent les mêmes options.
 */
import { lang } from '../i18n/index.js';
import { VERSION } from './common.js';

const FRENCH = () => `Passerelle ${VERSION} — traduction Elasticsearch/Logstash vers ClickHouse/Vector

Utilisation :
  passerelle serve       [--config FICHIER] [--listen HÔTE:PORT]
  passerelle dsl2sql     <fichier|dossier>... [--config FICHIER] [--index MOTIF] [--out DOSSIER] [--fail-on todo|review] [--verbose]
  passerelle ls2vector   <fichier|dossier|pipelines.yml>... [--config FICHIER] [--format yaml|toml] [--out DOSSIER] [--fail-on todo|review] [--verbose]
  passerelle ingest      <fichier|dossier>... [--config FICHIER] [--format yaml|toml] [--out DOSSIER] [--fail-on todo|review] [--verbose]
  passerelle log2vector  <journal.log|dossier>... [--convention otel|ecs] [--timezone FUSEAU] [--log-format FORMAT] [--no-original] [--format yaml|toml] [--out DOSSIER] [--fail-on todo|review] [--verbose]
  passerelle schema ddl  <fichier|dossier>... [--config FICHIER] [--preset otel|otel-json] [--compact] [--json] [--table NOM] [--queries FICHIER|DOSSIER]... [--index MOTIF] [--format sql|yaml] [--out DOSSIER]
  passerelle schema pull [--config FICHIER] [--table NOM]...
  passerelle schema analyzers <fichier|dossier>... [--config FICHIER] [--text TEXTE] [--field CHAMP] [--format md|json|sql] [--out DOSSIER] [--fail-on todo|review]
  passerelle kibana      <export.ndjson>... [--config FICHIER] [--timezone FUSEAU] [--format md|html|csv|json] [--out DOSSIER] [--fail-on todo|review]
  passerelle grafana     <tableau.json>... [--config FICHIER] [--index MOTIF] [--out DOSSIER] [--fail-on todo|review]
  passerelle watcher     <watches.json|dossier>... [--config FICHIER] [--format md|html|csv|json] [--out DOSSIER] [--fail-on todo|review]
  passerelle watcher pull [--config FICHIER] [--es URL] [--format md|html|csv|json] [--out DOSSIER] [--fail-on todo|review]
  passerelle verify queries   <fichier|dossier|export.ndjson>... --index MOTIF [--config FICHIER] [--from DATE --to DATE | --last 1h --lag 10m] [--out DOSSIER] [--format md|html|csv|json] [--no-values] [--strict]
  passerelle verify dashboards <export.ndjson>... --out DOSSIER [--config FICHIER] [--title TEXTE] [--from DATE --to DATE | --last 24h --lag 10m] [--es URL | --no-es] [--timezone FUSEAU] [--strict]
  passerelle verify pipelines <pipeline.conf|dossier>... --sample FICHIER (--logstash-bin CHEMIN | --reference FICHIER|DOSSIER) [--ecs v8|disabled] [--config FICHIER] [--out DOSSIER] [--no-values] [--strict]
  passerelle assist ruby     <pipeline.conf|dossier>... [--sample FICHIER (--logstash-bin CHEMIN | --reference FICHIER|DOSSIER)] [--local-model] [--ignore CHAMP]... [--out DOSSIER] [--no-values] [--strict]
  passerelle assist painless <pipeline.yml|dossier>... [--sample FICHIER --reference FICHIER] [--local-model] [--ignore CHAMP]... [--out DOSSIER] [--no-values] [--strict]
  passerelle ai-help doctor  [--config FICHIER] [--profile NOM] [--strict] [--format json] [--model-endpoint URL] [--model NOM] [--model-token-file FICHIER]
  passerelle ai-help propose <dsl|kibana|grafana|watcher|logstash|ingest|logs|schema|analyzers> <entrées>... [--config FICHIER] [--dry-run] [--index MOTIF] [--out DOSSIER] [--ai-help ai-help/] [--consent lignes]
  passerelle ai-help accept  <rapport.ai-help.json|dossier>... --into ai-help/ [--only gardée|compilée|exécutée|confirmée]
  passerelle ai-help check   ai-help/ [--config FICHIER] [--fail-on stale|orphan] [--format json]
  passerelle ai-help eval    [--config FICHIER] [--profile NOM]... [--out DOSSIER] [--max-tokens N] [--min-rate 0.6] [--min-confirmed 0.5]
  passerelle mcp         [--config FICHIER]   serveur MCP (stdio) : outils passerelle_holes et passerelle_check_proposal
  passerelle check-config [--config FICHIER] [--quiet] [--strict]
  passerelle version

Langue des messages, des remarques et des rapports : --lang fr|en sur toute commande, ou PASSERELLE_LANG ;
sinon celle du système (LC_ALL, LC_MESSAGES, LANG), et le français par défaut. English: passerelle --help --lang en

Variables d’environnement :
  PASSERELLE_CONFIG      fichier de configuration (passerelle.yaml)
  PASSERELLE_LISTEN      adresse d’écoute, 127.0.0.1:8080 par défaut
  PASSERELLE_TOKEN       jeton exigé sur /v1/* et /metrics, toutes portées (Authorization: Bearer …) ; d’autres jetons, à portée, se déclarent dans server.tokens
  PASSERELLE_LANG        fr ou en
  PASSERELLE_VECTOR_BIN  binaire Vector pour /v1/validate/vector (vector par défaut)
  CLICKHOUSE_USER, CLICKHOUSE_PASSWORD, KAFKA_USERNAME, KAFKA_PASSWORD, ES_USER, ES_PASSWORD, ES_API_KEY : secrets référencés par la configuration
  PASSERELLE_MODEL_ENDPOINT, PASSERELLE_MODEL, PASSERELLE_MODEL_TOKEN : AI help, l’emportent sur ai_help.endpoint, model et model_token

Toute commande de traduction accepte --ai-help DOSSIER : les propositions d’AI help acceptées (ai-help/) sont rejouées
sans modèle, garde comprise, et --fail-on stale échoue si l’une d’elles est périmée (sa source a changé).

Verdict de chaque fichier : prête, à vérifier, à reprendre, non reconnue.
Codes de sortie : 0 succès, 1 erreur ou fichier non reconnu,
  2 fichier à reprendre (--fail-on todo), ou à vérifier ou à reprendre (--fail-on review).
  verify : 0 tout est identique, 2 au moins un écart (ou un résultat non concluant avec --strict), 1 au moins une erreur.
  assist : 0 aucune proposition n’est différente de la référence, 2 au moins une l’est (ou une proposition manque ou n’est pas rejouée avec --strict), 1 au moins une erreur.`;

const ENGLISH = () => `Passerelle ${VERSION} — Elasticsearch/Logstash to ClickHouse/Vector translation

Usage:
  passerelle serve       [--config FILE] [--listen HOST:PORT]
  passerelle dsl2sql     <file|folder>... [--config FILE] [--index PATTERN] [--out FOLDER] [--fail-on todo|review] [--verbose]
  passerelle ls2vector   <file|folder|pipelines.yml>... [--config FILE] [--format yaml|toml] [--out FOLDER] [--fail-on todo|review] [--verbose]
  passerelle ingest      <file|folder>... [--config FILE] [--format yaml|toml] [--out FOLDER] [--fail-on todo|review] [--verbose]
  passerelle log2vector  <file.log|folder>... [--convention otel|ecs] [--timezone ZONE] [--log-format FORMAT] [--no-original] [--format yaml|toml] [--out FOLDER] [--fail-on todo|review] [--verbose]
  passerelle schema ddl  <file|folder>... [--config FILE] [--preset otel|otel-json] [--compact] [--json] [--table NAME] [--queries FILE|FOLDER]... [--index PATTERN] [--format sql|yaml] [--out FOLDER]
  passerelle schema pull [--config FILE] [--table NAME]...
  passerelle schema analyzers <file|folder>... [--config FILE] [--text TEXT] [--field FIELD] [--format md|json|sql] [--out FOLDER] [--fail-on todo|review]
  passerelle kibana      <export.ndjson>... [--config FILE] [--timezone ZONE] [--format md|html|csv|json] [--out FOLDER] [--fail-on todo|review]
  passerelle grafana     <dashboard.json>... [--config FILE] [--index PATTERN] [--out FOLDER] [--fail-on todo|review]
  passerelle watcher     <watches.json|folder>... [--config FILE] [--format md|html|csv|json] [--out FOLDER] [--fail-on todo|review]
  passerelle watcher pull [--config FILE] [--es URL] [--format md|html|csv|json] [--out FOLDER] [--fail-on todo|review]
  passerelle verify queries   <file|folder|export.ndjson>... --index PATTERN [--config FILE] [--from DATE --to DATE | --last 1h --lag 10m] [--out FOLDER] [--format md|html|csv|json] [--no-values] [--strict]
  passerelle verify dashboards <export.ndjson>... --out FOLDER [--config FILE] [--title TEXT] [--from DATE --to DATE | --last 24h --lag 10m] [--es URL | --no-es] [--timezone ZONE] [--strict]
  passerelle verify pipelines <pipeline.conf|folder>... --sample FILE (--logstash-bin PATH | --reference FILE|FOLDER) [--ecs v8|disabled] [--config FILE] [--out FOLDER] [--no-values] [--strict]
  passerelle assist ruby     <pipeline.conf|folder>... [--sample FILE (--logstash-bin PATH | --reference FILE|FOLDER)] [--local-model] [--ignore FIELD]... [--out FOLDER] [--no-values] [--strict]
  passerelle assist painless <pipeline.yml|folder>... [--sample FILE --reference FILE] [--local-model] [--ignore FIELD]... [--out FOLDER] [--no-values] [--strict]
  passerelle ai-help doctor  [--config FILE] [--profile NAME] [--strict] [--format json] [--model-endpoint URL] [--model NAME] [--model-token-file FILE]
  passerelle ai-help propose <dsl|kibana|grafana|watcher|logstash|ingest|logs|schema|analyzers> <inputs>... [--config FILE] [--dry-run] [--index PATTERN] [--out FOLDER] [--ai-help ai-help/] [--consent lines]
  passerelle ai-help accept  <report.ai-help.json|folder>... --into ai-help/ [--only guarded|compiled|executed|confirmed]
  passerelle ai-help check   ai-help/ [--config FILE] [--fail-on stale|orphan] [--format json]
  passerelle ai-help eval    [--config FILE] [--profile NAME]... [--out FOLDER] [--max-tokens N] [--min-rate 0.6] [--min-confirmed 0.5]
  passerelle mcp         [--config FILE]   MCP server (stdio): tools passerelle_holes and passerelle_check_proposal
  passerelle check-config [--config FILE] [--quiet] [--strict]
  passerelle version

Language of the messages, the notes and the reports: --lang fr|en on any command, or PASSERELLE_LANG;
otherwise the system’s (LC_ALL, LC_MESSAGES, LANG), and French by default. Français : passerelle --help --lang fr

Environment variables:
  PASSERELLE_CONFIG      configuration file (passerelle.yaml)
  PASSERELLE_LISTEN      listening address, 127.0.0.1:8080 by default
  PASSERELLE_TOKEN       token required on /v1/* and /metrics, all scopes (Authorization: Bearer …); other, scoped tokens are declared in server.tokens
  PASSERELLE_LANG        fr or en
  PASSERELLE_VECTOR_BIN  Vector binary for /v1/validate/vector (vector by default)
  CLICKHOUSE_USER, CLICKHOUSE_PASSWORD, KAFKA_USERNAME, KAFKA_PASSWORD, ES_USER, ES_PASSWORD, ES_API_KEY: secrets referenced by the configuration
  PASSERELLE_MODEL_ENDPOINT, PASSERELLE_MODEL, PASSERELLE_MODEL_TOKEN: AI help, they override ai_help.endpoint, model and model_token

Every translation command accepts --ai-help FOLDER: accepted AI help proposals (ai-help/) are replayed
without a model, guard included, and --fail-on stale fails if one of them is stale (its source has changed).

Verdict of each file: ready, to review, to rework, unrecognized.
Exit codes: 0 success, 1 error or unrecognized file,
  2 file to rework (--fail-on todo), or to review or rework (--fail-on review).
  verify: 0 everything is identical, 2 at least one difference (or an inconclusive result with --strict), 1 at least one error.
  assist: 0 no proposal differs from the reference, 2 at least one does (or a proposal is missing or not replayed with --strict), 1 at least one error.`;

export const help = () => (lang() === 'en' ? ENGLISH() : FRENCH());
