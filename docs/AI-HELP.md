# AI help

> Le modèle propose, Passerelle juge, l’humain accepte, Git retient.

Quand une traduction bloque, AI help demande à un modèle de langage ce que le moteur n’a pas su produire. Passerelle juge ensuite la proposition, avant que vous ne l’acceptiez. Une proposition n’est jamais une traduction : au mieux, elle est « à vérifier », jamais « prête ».

AI help se livre par étapes (voir le CHANGELOG). Ce guide décrit ce qui existe à ce jour.

## Configuration

La configuration du modèle se fait dans la section `ai_help` de `passerelle.yaml`, ou sur la page **Configuration** de l’interface (section « AI help », après Vector), qui l’exporte dans le même fichier. Le service ne joint jamais une adresse venue du navigateur ou d’un appel d’API : seule **sa** configuration compte. Sinon, un client pourrait viser une adresse à lui et récupérer le jeton.

```yaml
ai_help:
  enabled: true
  endpoint: https://llm.interne.example/v1   # http:// admis seulement sur la boucle locale (modèle local, tests)
  api: openai                                # openai (vLLM, llama.cpp, LM Studio, LiteLLM, fournisseurs) | ollama
  model: qwen3-coder-30b                     # nom exact attendu par le service
  model_token: ${PASSERELLE_MODEL_TOKEN}     # référence ; facultatif seulement sur la boucle locale
  model_token_file: ''                       # l’emporte sur model_token (secret Docker, Kubernetes, LoadCredential systemd)
  auth_header: Authorization                 # ou X-API-Key, api-key…
  auth_scheme: Bearer                        # vide si l’en-tête porte la clé brute
  headers: {}                                # en-têtes fixes ; valeurs secrètes en ${VARIABLE}
  tls: { ca_file: '', crt_file: '', key_file: '', server_name: '' }
  proxy: ''                                  # vide : direct ; env : HTTPS_PROXY/NO_PROXY ; ou une URL
  connect_timeout: 10
  timeout: 120
  context: 32768
  max_output_tokens: 2048
  temperature: 0
  seed: 7
  reasoning: false
  structured_output: auto                    # auto | json_schema | json | none
  concurrency: 2
  requests_per_minute: 0
  tokens_per_day: 0
  retries: 2
  max_attempts: 3
  data:
    domains: [dsl, kibana, grafana, watcher, logstash, ingest, schema, analyzers]   # logs absent : il enverrait des lignes de journal
    literals: mask                           # mask | keep
    redact: [ipv4, ipv6, email, url_credentials, jwt, api_keys, long_secrets]
    schema: table                            # table | none
    max_request_bytes: 32768
  audit: { requests: digest }                # none | digest | full
  profiles: {}                               # profils nommés, mêmes clés, hérités du profil de base
  routes: {}                                 # emplacement → profil (ex. ch.statement: raisonnement)
  auto: on-open                              # never | on-open | always
  apply: manual                              # manual | confirmed
  cache_dir: ''
```

Les variables `PASSERELLE_MODEL_ENDPOINT`, `PASSERELLE_MODEL` et `PASSERELLE_MODEL_TOKEN` l’emportent. En ligne de commande : `--model-endpoint`, `--model`, `--model-token-file`. Il n’existe **pas** de `--model-token`, qui serait visible dans `ps` et dans l’historique du shell. L’ancienne section `assist.model` est lue avec un avertissement jusqu’à la version 2.0.

**Modèle distant (par défaut).** `https://` et un jeton. Une autorité privée se déclare par `tls.ca_file`, un certificat client par `tls.crt_file` et `tls.key_file`. Il n’existe aucune option pour désactiver la vérification TLS.

**Modèle local (tests).** Ollama ou llama.cpp sur la machine de Passerelle : `endpoint: http://127.0.0.1:11434`, `api: ollama`, sans jeton. `http://` n’est admis que sur la boucle locale (`127.0.0.1`, `::1`, `localhost`). Ce cas n’affaiblit aucune garantie du cas distant.

### Contrôles au démarrage

Quand `ai_help.enabled` est vrai, le service refuse de démarrer, ou de recharger sa configuration par `SIGHUP`, si un de ces contrôles échoue. Le message donne le correctif. `passerelle check-config` fait les mêmes contrôles et sort en code 1.

| Refus | Pourquoi |
|---|---|
| endpoint illisible, avec un identifiant ou une chaîne de requête | un jeton ne passe jamais par l’adresse |
| `http://` hors de la boucle locale | le jeton et les demandes circuleraient en clair ; un proxy TLS devant le modèle coûte peu |
| aucun jeton hors de la boucle locale | |
| `model_token_file` illisible, vide, ou lisible par d’autres que le compte du service | `chmod 600` |
| `tls.crt_file` sans `tls.key_file`, ou l’inverse ; un fichier TLS illisible | |
| `max_output_tokens` ≥ `context` | la demande n’aurait plus de place |
| route vers un profil absent, clé inconnue dans un profil, valeur hors de son énumération | |

Avertissements : un jeton écrit en clair dans le YAML (un refus avec `check-config --strict`), `data.literals: keep`, `audit.requests: full`.

### Diagnostic

```
$ passerelle ai-help doctor
default : openai · qwen3-coder-30b · llm.interne.example
✓ Configuration lisible, aucun refus
✓ DNS           llm.interne.example → 10.20.0.14 (3 ms)
✓ TCP           10.20.0.14:443 (2 ms)
✓ TLS           TLSv1.3, émis par Interne CA, expire dans 211 jours (11 ms)
✓ Jeton         accepté (40 ms)
✓ Modèle        qwen3-coder-30b présent
✓ Essai         réponse conforme, 1.9 s, 214 + 38 jetons, 20 jetons/s, sortie structurée (json_schema)
```

Codes de sortie : 0, 1 si une étape échoue, 2 si un avertissement reste avec `--strict`. `--format json` rend le résultat structuré, `--profile NOM` diagnostique un profil nommé. Le service lance le même diagnostic en arrière-plan au démarrage, sans attendre, puis toutes les 5 minutes. Son résultat est dans `GET /v1/ai-help/status`, qui demande un jeton de portée `ai_help`. Sur la page Configuration, « Tester la connexion » l’affiche, et signale quand les valeurs de la page diffèrent de celles du service.

### Le client

Le client est écrit sur `node:https`, sans SDK ni dépendance d’exécution.

- Protocoles : `openai` (`/v1/chat/completions`, `/v1/models`) et `ollama` (`/api/chat`, `/api/tags`).
- **Jeton** : dans l’en-tête configuré, jamais dans l’adresse. Le fichier de jeton est relu à chaque appel, ce qui permet une rotation sans redémarrage.
- **Sortie** : contrainte quand le service la connaît (`json_schema`, sinon `json`) ; `auto` sonde une fois par service et par modèle, avec une analyse tolérante en repli.
- **Ollama** : la fenêtre de contexte part dans `num_ctx` à chaque appel, sans quoi Ollama tronque sans prévenir. La sortie contrainte et le raisonnement s’excluent : avec `reasoning: true`, la sortie est libre et analysée.
- **Délais** : délai de connexion et délai total séparés.
- **Rejeux** sur 429, 502, 503, 504 et coupure, avec une attente exponentielle et `Retry-After`.
- **Garde-fous** : aucune redirection suivie, type de contenu vérifié, réponse plafonnée à 4 Mio, jamais de `tools` envoyés. La fenêtre de contexte est contrôlée **avant** l’envoi.

## Propositions : ce qui part, les épreuves, l’API

### Ce qui part vers le modèle

Pour chaque trou, Passerelle prépare une demande qui contient :
- le contrat de l’emplacement ;
- les colonnes de la **seule** table concernée ;
- la CTE `base` pour une requête entière ;
- la raison du traducteur, deux ou trois exemples, et la source **masquée**.

Le masquage suit ces règles :
- **Littéraux** (termes cherchés, valeurs) : ils deviennent des paramètres ClickHouse typés `{p1:String}`. Le modèle les recopie tels quels, et leur valeur revient par `chStr` **après** la garde. Avec `data.literals: keep`, ils partent en clair, ce que signale un avertissement.
- **Motifs** (regexp, joker, grok) : ils sont gardés, car le modèle doit les lire, mais filtrés (`data.redact`).
- **Valeurs sensibles** (IPv4, IPv6, courriels, identifiants d’URL, JWT, clés d’API, longs secrets) : `redact` les remplace par des valeurs factices de même forme (`192.0.2.1`, `utilisateur1@exemple.invalid`), rétablies après la garde.

La demande est plafonnée (`data.max_request_bytes`). Jamais de données d’un index, de configuration ni de secret.

`POST /v1/ai-help/preview` et `passerelle ai-help propose … --dry-run` montrent la demande masquée, sans rien envoyer.

### La réponse

`{ "status": "ok" | "impossible", "code": "…", "assumptions": ["…"] }`. Aucune confiance n’est demandée au modèle : ce sont les épreuves qui jugent.

### Les épreuves

| Échelon | SQL | VRL | `input.fix` |
|---|---|---|---|
| Garde | expression ou `SELECT` sur `base` seulement ; colonnes du schéma ; refus des fonctions de table et d’accès externe (`url`, `file`, `s3`, `remote*`, `mysql`, `postgresql`, `executable`, `input`, `dictGet`…), de `SETTINGS`, `FORMAT`, `INTO OUTFILE`, `system.*`, `sleep*`, du point-virgule et des commentaires | fonctions refusées (`get_env_var`, `get_secret`, `http_request`, `dns_lookup`…), interpolation `$…` | même format que l’entrée |
| Compilation | `clickhouse local`, tables vides créées depuis `clickhouse.columns`, `EXPLAIN PLAN` ; jamais le ClickHouse de production | `vector validate` | le moteur la traduit |
| Exécution | `clickhouse local` sur 200 lignes synthétiques tirées des types (`generateRandom`, graine fixe) | rejeu d’un échantillon : `passerelle assist --sample`, `verify pipelines` | — |
| Banc | comparaison avec Elasticsearch : pas encore jouée par AI help | | |

Chaque épreuve peut rendre son erreur au modèle pour l’essai suivant (`max_attempts`). Les états d’un trou suivent l’ordre `proposée → gardée → compilée → exécutée`, ou finissent en `refusée`, `impossible` ou `indisponible` (explication seulement, quota, service injoignable).

`clickhouse local` se désigne par `PASSERELLE_CLICKHOUSE_LOCAL` (« /chemin/clickhouse local »). Sans lui, ou sans schéma déclaré, la compilation est notée « non jouée » avec sa raison, et seule la garde a jugé.

### Orchestration

- **Un travail par demande**, et un essai par trou dans le travail.
- **Retraduction côté service** : le service retraduit lui-même l’entrée et recalcule les trous. Il ne croit pas un trou envoyé par le client.
- **Configuration du navigateur** (`engine_config`) : elle est réduite à une liste blanche (schéma, correspondances, options de génération), sans adresse, compte ni secret.
- **Calcul hors de la boucle** : la retraduction et le masquage passent par un petit pool de calcul (`worker_threads`, ou un processus fils pour le binaire autonome), avec délai et limite de mémoire. `/healthz` n’attend jamais.
- **File et quotas** : concurrence par profil (`concurrency`), file bornée (429), `requests_per_minute`, `tokens_per_day`, annulation.
- **Cache** à adresse de contenu (empreinte du trou, profil, modèle, version du gabarit), en mémoire et dans `cache_dir`.
- **Ruby** : un filtre `ruby` que les règles de `passerelle assist` savent lire est proposé sans appel au modèle.

### API

Toutes les routes demandent un jeton de portée `ai_help`. Aucune ne prend d’adresse de modèle : un champ `endpoint` glissé dans un corps est ignoré.

| Méthode | Route | Rôle |
|---|---|---|
| GET | `/v1/ai-help/status` | diagnostic, consommation du jour, profils (sans secret) |
| POST | `/v1/ai-help/preview` | demande masquée, sans envoi |
| POST | `/v1/ai-help/jobs` | `{ domain, input, options, engine_config, holes? }` → `202 { job }` |
| GET | `/v1/ai-help/jobs/{id}` | état et propositions |
| GET | `/v1/ai-help/jobs/{id}/events` | SSE : `stage`, `token`, `check`, `result`, `done` (reprise par `Last-Event-ID`) |
| DELETE | `/v1/ai-help/jobs/{id}` | annulation |
| POST | `/v1/ai-help/explain` | explication en texte libre (SSE), jamais de code applicable |
| POST | `/v1/ai-help/check` | `{ domain, input, options, hole, code }` : éprouve un code modifié à la main (mêmes épreuves, sans appel au modèle) |

`POST /v1/ai-help/jobs` accepte aussi `vary` (entier, 1 à 20) : « Autre proposition ». Le cache est contourné, la graine décalée d’autant et la température portée à 0,4 au moins.

Derrière un reverse proxy, le flux SSE ne doit pas être mis en tampon. Le service envoie `X-Accel-Buffering: no` (nginx), et un commentaire toutes les 15 s.

### En ligne de commande

```
passerelle ai-help propose dsl requetes/ --dry-run        # ce qui partirait, masqué, sans envoi
passerelle ai-help propose dsl requetes/ --out aide/      # propositions jugées, un rapport JSON par entrée
```

Codes de sortie : 0 si chaque trou envoyable a une proposition gardée, 2 si au moins un trou est refusé ou impossible, 1 en cas d’erreur.

### Observabilité

- **Métriques** :
  - `passerelle_ai_help_jobs_total{domain,slot,outcome}` ;
  - `passerelle_ai_help_upstream_seconds{profile}` ;
  - `passerelle_ai_help_upstream_errors_total{class}` ;
  - `passerelle_ai_help_tokens_total{profile,direction}` ;
  - `passerelle_ai_help_budget_remaining{profile}` ;
  - `passerelle_ai_help_tls_expiry_seconds{profile}` ;
  - `passerelle_ai_help_cache_hits_total`.
- **Journal d’audit** : une ligne par appel au modèle. Elle donne le jeton appelant, le profil, l’hôte, le domaine, l’emplacement, l’empreinte du trou, la taille et le SHA-256 de la demande, les jetons, la durée et l’issue. Le contenu n’y figure qu’avec `audit.requests: full`.

## Dans l’interface

AI help s’utilise dans la page servie par `passerelle serve`. Le fichier autonome (`dist/passerelle.html`) n’a pas de service derrière lui : son bouton mène à la section AI help de la page Configuration, qui dit comment le démarrer.

### Le bouton et le panneau

- **Le bouton « ✦ AI help · N »** se place dans le bandeau du verdict de chaque onglet de traduction, avec le nombre de trous ouverts et une pastille d’état du modèle (vert : joignable, orange : à vérifier, rouge : en échec, gris : jeton à saisir). Sur un verdict « non reconnue », il propose d’expliquer ou de corriger l’entrée.
- **Le module est servi à part** (`GET /ui/aihelp.js`, autorisé par son empreinte dans la CSP de la page) et chargé au premier clic : la page ne grossit que de l’amorce, moins de 2 Ko.
- **Le jeton de l’API** (portée `ai_help`) se saisit dans le panneau quand le service le demande. Il reste en mémoire, jamais dans le stockage du navigateur.
- **Avant le premier envoi de la session**, le panneau montre ce qui partirait, masqué, et attend « Envoyer au modèle ». Ensuite, avec `auto: on-open`, l’ouverture du panneau lance les propositions.
- **Une carte par trou** : la source, la proposition, les valeurs remises après contrôle (`p1 = …`), l’échelle des épreuves (Garde, Compilation, Exécution, Banc), la raison d’une épreuve non jouée, les hypothèses du modèle, le nombre d’essais et le modèle. Actions : Accepter (⏎), Autre proposition (R), Modifier (E), Écarter, Expliquer, Voir ce qui part. Les raccourcis se coupent dans le pied du panneau.
- **Modifier** ouvre la proposition en édition ; le code modifié repasse par les mêmes épreuves (`POST /v1/ai-help/check`).
- **Kibana** : le panneau s’ouvre sur la liste des blocages de l’export, triée par objets débloqués, avec les filtres Tous, À proposer, À relire, Acceptés et « Tout proposer ».
- **Sur téléphone**, le panneau devient une feuille en bas de l’écran.

### Une proposition acceptée

- Elle remplace le marqueur dans le code produit. La ligne passe au vert, suivie de son état : `/* ✦ AI · gardée */`.
- Le verdict reste au mieux « à vérifier » : la remarque du trou passe de « à reprendre » à « à vérifier », et le bandeau dit combien d’éléments viennent d’AI help.
- Une entrée corrigée (`input.fix`) remplace celle de l’éditeur. C’est ensuite le moteur qui la traduit, jamais le modèle.
- L’acceptation vaut pour la page ouverte : elle n’est ni stockée ni partagée.

### Page Configuration

La section AI help exporte la section `ai_help` de `passerelle.yaml`. Un jeton en clair y est refusé sur place : seule une référence `${VARIABLE}` est gardée. Servie par le service, la section propose « Tester la connexion ». Le diagnostic décrit la configuration **du service**, à comparer avec celle que la page exporte, et le service n’en prend jamais d’autre.

## Les trous

Un **trou** est un élément qu’un traducteur n’a pas su produire, là où il compte un élément « à reprendre ». Chaque traduction rend ses trous : `holes` dans le moteur, et `ai_help.holes` dans les réponses de l’API `/v1/translate/*`, `/v1/schema/*`, `/v1/inventory/kibana` et `/v1/translate/watcher`.

```json
{
  "id": "h1",
  "domain": "dsl",
  "kind": "more_like_this",
  "slot": "ch.bool",
  "assist": "model",
  "source": { "more_like_this": { "fields": ["message"], "like": "timeout" } },
  "reason": "La clause « more_like_this » n’a pas d’équivalent automatique en SQL.",
  "context": { "table": "logs.events", "columns": {}, "cte": "", "neighbours": "" },
  "marker": "throwIf(1, 'Passerelle : more_like_this à traduire') /* ✦ AI help h1 */",
  "fingerprint": "sha256:…"
}
```

| Champ | Rôle |
|---|---|
| `kind` | La sorte de blocage : `more_like_this`, `scripted_metric`, `ruby`, `painless`, `esql`… |
| `slot` | L’emplacement à remplir, donc le contrat de la réponse (tableau ci-dessous). |
| `assist` | Le tri : `model` (le modèle peut proposer), `rules` (des règles de Passerelle savent le faire), `explain` (explication seulement), `none` (rien à proposer : c’est l’entrée qui est fausse). |
| `source` | Le fragment d’origine : la clause, l’agrégation, le code du script. |
| `context` | Ce dont l’emplacement a besoin, et rien de plus : la table, ses seules colonnes, la CTE `base` pour une requête entière. |
| `marker` | Le texte exact laissé dans la sortie, avec son ancre `✦ AI help hN`. Une proposition remplace ce texte, jamais un texte retrouvé par expression régulière. |
| `fingerprint` | L’empreinte SHA-256 de la forme canonique de la source, de l’emplacement, de la table, de ses colonnes et de la version du contrat. Une indentation ou l’ordre des clés ne la changent pas ; un changement de schéma, si. |

### Emplacements

| Emplacement | Ce que la réponse doit être |
|---|---|
| `ch.bool` | une expression booléenne ClickHouse |
| `ch.expr` | une expression ClickHouse du type attendu |
| `ch.agg` | une expression d’agrégat ClickHouse |
| `ch.statement` | un seul `SELECT` qui ne lit que la CTE `base` fournie |
| `ch.type` | un type ClickHouse (et son codec éventuel) |
| `vrl.block` | un bloc VRL pour un transform `remap` |
| `vrl.parse` | un bloc VRL qui découpe `.message` |
| `input.fix` | l’entrée corrigée, dans le même format, que le moteur traduit ensuite : c’est le moteur qui produit la traduction, jamais le modèle |

### Dans le code produit

Le code garde son marqueur, suivi de l’ancre :

```sql
WHERE throwIf(1, 'Passerelle : more_like_this à traduire') /* ✦ AI help h1 */
  AND service = 'api'
```

```yaml
# À TRADUIRE : filtre ruby, ligne 17 du pipeline Logstash · ✦ AI help h1
#   event.set('computed', event.get('[body][items][qty]').to_i * 2)
```

Une agrégation ou un pipeline non traduits ne laissaient aucun SQL. Ils deviennent une instruction explicite sous leur titre, qui s’arrête sur `throwIf` et lit la CTE `base` (le filtre commun), comme le demande le contrat `ch.statement` :

```sql
-- pipeline max_bucket : à reprendre (h1)
WITH base AS (
    SELECT * FROM logs.events WHERE status >= 400
)
SELECT throwIf(1, 'Passerelle : pipeline max_bucket à traduire') /* ✦ AI help h1 */;
```

Dans l’interface, la ligne d’un trou est soulignée dans le code produit, avec la raison du traducteur au survol, et le bouton « ✦ AI help · N » du bandeau compte les trous ouverts.

### Par onglet

| Onglet | Trous | Emplacements | Tri |
|---|---|---|---|
| Requêtes | clauses non traduites (`more_like_this`, script…), agrégations et pipelines sans équivalent, `script_fields`, tris scriptés, champs runtime | `ch.bool`, `ch.expr`, `ch.agg`, `ch.statement` | `query_string` invalide, intervalle Lucene illisible : `none` ; `terms` lookup, `geo_distance` sur un attribut : `explain` |
| Log vers Vector | lignes qu’aucun format ne lit | `vrl.parse` | exclu par défaut de ce qui part vers le modèle : il enverrait des lignes de journal |
| Ingestion › Elasticsearch | Painless, processeurs sans équivalent | `vrl.block` | option absente ou refusée par Elasticsearch : `none` ; pipeline appelé absent : `explain` |
| Ingestion › Logstash | `ruby`, plugins sans équivalent | `vrl.block` | Ruby que les règles savent lire : `rules` |
| Autres › Kibana | ES\|QL, EQL, décalage temporel, mesure Lens inconnue, et les trous du DSL de chaque panneau | `ch.statement`, `ch.agg`… | Vega, Maps : `explain` |
| Autres › Grafana | requête de panneau non traduite (trous du DSL) | comme le DSL | |
| Autres › Watcher | condition et transformation en script, et les trous du DSL | `ch.bool`, `ch.expr` | entrée `http`, entrée chaînée : `explain` |
| Autres › Schéma | type de mapping sans équivalent direct (`percolator`, `join`…) | `ch.type` | |
| Autres › Analyseurs | analyseur ou filtre sans équivalent | `ch.expr` | langue, racinisation, dictionnaire : `explain` |
| Tous | entrée illisible (verdict « non reconnue ») | `input.fix` | jamais appliquée sans clic |

Kibana, Watcher et Grafana réunissent leurs trous par empreinte : un même trou partagé par plusieurs objets ne se traite qu’une fois, et la liste est triée par nombre d’objets débloqués (`objects`, `occurrences`).
