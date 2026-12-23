# AI help

[English version](AI-HELP.en.md)

> Le modèle propose, Passerelle juge, l’humain accepte, Git retient.

Quand une traduction bloque, AI help demande à un modèle de langage ce que le moteur n’a pas su produire. Passerelle juge ensuite la proposition, avant que vous ne l’acceptiez. Une proposition n’est jamais une traduction : au mieux, elle est « à vérifier », jamais « prête ».

Une proposition acceptée s’écrit dans le dossier `ai-help/` du dépôt et se rejoue ensuite **sans modèle** : la génération dépend du modèle, l’application jamais.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/ai-help-dark.gif">
  <img src="assets/ai-help-light.gif" width="100%" alt="Démonstration d’AI help : une requête avec more_like_this bloque ; le bouton « ✦ AI help · 1 » ouvre le panneau, qui montre d’abord ce qui partirait vers le modèle, masqué ; la proposition passe la garde, la valeur cherchée est remise après contrôle, et une fois acceptée la ligne passe au vert, le verdict restant « à vérifier »">
</picture>

<sub>La démonstration emploie un modèle scripté.</sub>

Sommaire : [Configuration](#configuration) · [Propositions](#propositions--ce-qui-part-les-épreuves-lapi) · [Dans l’interface](#dans-linterface) · [Acceptations versionnées](#acceptations-versionnées--le-dossier-ai-help) · [Évaluation](#évaluation) · [Déploiement](#déploiement) · [Options](#options--esql-et-eql-log-vers-vector-mcp) · [Les trous](#les-trous)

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

Codes de sortie : 0, 1 si une étape échoue, 2 si un avertissement reste avec `--strict`. `--format json` rend le résultat structuré, `--profile NOM` diagnostique un profil nommé. Le service lance le même diagnostic en arrière-plan au démarrage, sans attendre, puis toutes les 5 minutes. Son résultat est dans `GET /v1/ai-help/status`, qui demande un jeton de portée `ai_help`. Sur la page Réglages, « Tester la connexion » l’affiche, et signale quand les valeurs de la page diffèrent de celles du service.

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

Les consignes données au modèle sont en français quelle que soit votre langue, pour que changer de langue ne change pas ce qu’il propose. Ses hypothèses et ses explications reviennent dans votre langue.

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
| POST | `/v1/ai-help/jobs` | `{ domain, input, options, engine_config, holes?, vary?, consent? }` → `202 { job }` (`consent: "lignes"` pour Log vers Vector) |
| GET | `/v1/ai-help/jobs/{id}` | état et propositions |
| GET | `/v1/ai-help/jobs/{id}/events` | SSE : `stage`, `token`, `check`, `result`, `done` (reprise par `Last-Event-ID`) |
| DELETE | `/v1/ai-help/jobs/{id}` | annulation |
| POST | `/v1/ai-help/explain` | explication en texte libre (SSE), jamais de code applicable |
| POST | `/v1/ai-help/check` | `{ domain, input, options, hole, code }` : éprouve un code modifié à la main (mêmes épreuves, sans appel au modèle) |
| POST | `/v1/ai-help/intent` | `{ text }` : la section de l’interface qui traite une demande de l’accueil → `{ destination, confidence, reason, local }` (voir [L’accueil](#laccueil)) |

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

AI help s’utilise dans la page servie par `passerelle serve`. Le fichier autonome (`dist/passerelle.html`) n’a pas de service derrière lui : son bouton mène à la section AI help de la page Réglages, qui dit comment le démarrer.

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
- L’application est celle du moteur (`aihFill`), la même que la CLI et l’API : garde rejouée, valeurs reprises de l’entrée.
- **« Exporter ai-help/ »**, dans le pied du panneau, télécharge les acceptations de la page en archive : le dossier `ai-help/` à verser au dépôt (voir [Acceptations versionnées](#acceptations-versionnées--le-dossier-ai-help)). Rien n’est gardé dans le navigateur.

### L’accueil

La page s’ouvre sur une barre de recherche courte : une ligne, 100 caractères au plus, lettres, chiffres et ponctuation simple. Elle propose des phrases toutes faites, chacune liée à sa section, et aiguille aussi une phrase libre. L’aiguillage est **local** (`src/engine/intent.js`) : vocabulaire pondéré, fautes de frappe, sens de la phrase (« en SQL » désigne la cible, « Kibana » la source). Un contenu collé n’entre pas dans la barre : reconnu, il peut s’ouvrir dans son banc. Tout cela tourne aussi dans le fichier autonome.

Quand l’aiguillage hésite, la page servie propose **« Demander à AI help »**, sur action de l’utilisateur seulement :

- ne part que la phrase, masquée selon `ai_help.data.redact`, avec la borne et les caractères de la barre : au-delà, 413 ; un caractère que la barre retire (chevrons, accolades, guillemets droits…), 400. Un contenu reconnu (requête, pipeline, journal) est refusé (400) et n’est jamais envoyé ;
- le modèle choisit dans l’**énumération fermée** des destinations, ou `none`. Toute autre réponse est refusée (502) : pas de chat libre ;
- la proposition s’affiche avec sa raison et sa confiance, et n’est suivie qu’après Entrée ou un clic ;
- quota (`requests_per_minute`), budget du jour (`tokens_per_day`), métriques et journal d’audit (`action: ai-help.intent`) sont ceux des travaux.

### Page Réglages

La section AI help exporte la section `ai_help` de `passerelle.yaml`. Un jeton en clair y est refusé sur place : seule une référence `${VARIABLE}` est gardée. Servie par le service, la section propose « Tester la connexion ». Le diagnostic décrit la configuration **du service**, à comparer avec celle que la page exporte, et le service n’en prend jamais d’autre.

## Acceptations versionnées : le dossier ai-help/

> La génération dépend du modèle ; l’application, jamais.

Une proposition acceptée devient un fichier YAML du dossier `ai-help/` du dépôt, relu en revue de code comme le reste, et rejoué par la CLI, l’API et l’interface **sans modèle ni réseau**.

```yaml
# ai-help/dsl/requetes/erreurs_5xx.json/more_like_this-fed02834ef99.yaml
version: passerelle.ai-help/v1
hole:
  domain: dsl
  source: requetes/erreurs_5xx.json
  kind: more_like_this
  slot: ch.bool
  fingerprint: sha256:fed02834ef99…
proposal:
  code: "positionCaseInsensitive(message, {p1:String}) > 0"
  parameters:
    p1: from_source
  assumptions:
    - "more_like_this approché par une recherche de la phrase"
  masking: { literals: mask, redact: [ipv4, email, …] }
  origin: { prompt: ch.bool@1, at: …, profile: default, host: llm.interne.example, model: qwen3-coder-30b }
evidence: { state: exécutée, guard: ok, compile: ok, execute: ok, bench: non jouée }
review:
  note: ""
```

Les valeurs de `evidence` sont les mêmes dans les deux langues : une acceptation écrite en français se rejoue dans une traduction anglaise, et l’inverse.

- **Application par empreinte** : l’acceptation remplit le trou dont l’empreinte est la sienne. L’empreinte porte sur la forme canonique du fragment, l’emplacement, la table, ses colonnes et la version du contrat : une source ou un schéma modifiés la changent.
- **Périmée** : sa source est traduite, mais ne porte plus ce trou tel quel. Le trou redevient « à reprendre ». **Orpheline** : sa source n’existe plus.
- **La garde est rejouée** à chaque application. Un fichier modifié à la main, ou glissé dans une contribution, ne contourne rien : il est refusé, et rien n’est appliqué.
- **Les valeurs restent dans la source** : `{p1:String}` se relie à la valeur de l’entrée, masquée comme à l’envoi (`masking`). Elles ne sont jamais recopiées dans le fichier.
- **Une entrée corrigée** (`input.fix`) ne s’applique jamais sans clic.
- Le chemin `ai-help/<domaine>/<source>/<sorte>-<empreinte>.yaml` n’est qu’un rangement : c’est l’empreinte qui désigne le trou.

### Ligne de commande

```
passerelle ai-help propose dsl requetes/ --out propositions/       # propositions jugées, un rapport par entrée
passerelle ai-help accept propositions/ --into ai-help/            # celles gardées ou mieux deviennent des acceptations
passerelle ai-help accept propositions/ --into ai-help/ --only exécutée
passerelle ai-help check ai-help/ --fail-on stale,orphan           # applicable, périmée, orpheline ou refusée
passerelle dsl2sql requetes/ --ai-help ai-help/ --fail-on todo     # rejouées sans modèle, garde comprise
passerelle dsl2sql requetes/ --ai-help ai-help/ --fail-on stale    # échoue si une acceptation est périmée ou refusée
passerelle ai-help propose dsl requetes/ --ai-help ai-help/        # les trous déjà acceptés ne repartent pas
```

`--ai-help` s’emploie avec toutes les commandes de traduction (`dsl2sql`, `ls2vector`, `ingest`, `log2vector`, `schema ddl`, `schema analyzers`, `kibana`, `grafana`, `watcher`). `propose`, `check` et ces commandes découvrent les entrées de la même façon : mêmes extensions, `passerelle.yaml` et `ai-help/` écartés, un `pipelines.yml` traduit d’un bloc avec ses fichiers, les pipelines d’ingestion, documents de schéma, exports Kibana et watches d’un dossier lus ensemble.

### En intégration continue

[`deploy/ci/ai-help.yml`](../deploy/ci/ai-help.yml) est un exemple de workflow pour le dépôt qui porte vos requêtes et pipelines. Il vérifie les acceptations (`check --fail-on stale,orphan`), puis traduit avec `--ai-help ai-help/ --fail-on todo`. Il n’a ni modèle, ni secret, ni réseau.

### API et service

- **Par requête** : une enveloppe `{ "ai_help": { "input": <entrée>, "accepted": [ <acceptation>, … ] } }` sur les routes `/v1/translate/*`, `/v1/schema/*` et `/v1/inventory/kibana`. La réponse rend `ai_help: { holes, filled, refused, stale }`. Une acceptation jointe est périmée quand son trou n’est pas dans l’entrée.
- **Pour toutes les traductions du service** : `ai_help.accepted_dir` (par exemple `/etc/passerelle/ai-help`), lu au démarrage et à chaque rechargement. Un fichier illisible est écarté et signalé. Le modèle n’est pas nécessaire : `ai_help.enabled` peut rester à `false`.

## Évaluation

```
passerelle ai-help eval [--profile NOM]... [--out DOSSIER] [--max-tokens N] [--min-rate 0.6] [--min-confirmed 0.5]
```

- **Trous réels** : `more_like_this`, `scripted_metric`, pipeline au chemin profond, script Painless, filtre `ruby`.
- **Trous synthétiques** : le moteur masque une clause qu’il sait traduire (`term`, `range`, `match`, `prefix`, `exists`, `terms`, `wildcard`, `match_phrase`). Le modèle la remplit, et le banc compare la proposition au SQL du moteur : même SQL, ou même résultat ligne à ligne sur un jeu synthétique (`clickhouse local`), d’où « confirmée » ou « différente ».
- **Rapport** par profil et par emplacement (`ai-help-eval.json`, `ai-help-eval.md`) : taux gardé, compilé, exécuté, confirmé ; essais ; latence p50 et p95 ; jetons.
- **Codes de sortie** : 0 ; 2 sous un seuil (`--min-rate` pour le taux gardé, `--min-confirmed` pour les trous synthétiques) ; 1 en cas d’erreur. `--max-tokens` borne le coût.
- **Workflow** [`.github/workflows/ai-help-eval.yml`](../.github/workflows/ai-help-eval.yml) : chaque semaine ou à la main, sur `main` seulement, dans l’environnement protégé `ai-help-eval`, qui porte les secrets du modèle (`PASSERELLE_MODEL_ENDPOINT`, `PASSERELLE_MODEL`, `PASSERELLE_MODEL_TOKEN`). Les contributions extérieures n’y ont jamais accès. Le rapport est joint en artefact, et `AI_HELP_MIN_RATE` (variable de l’environnement) fixe le seuil de régression.
- **Modèle local** : `npm run test:ai-help:local` lance le diagnostic puis l’évaluation contre `deploy/model/local` (Ollama sur `127.0.0.1:11434`). S’il n’est pas joignable, le banc se déclare « ignoré ».

## Déploiement

Le jeton du modèle passe toujours par un fichier, jamais par une variable d’environnement ni une option de ligne de commande. Un fichier de jeton lisible par d’autres comptes est refusé. Le groupe est admis s’il est celui du service (secret Kubernetes monté en `0440` avec `fsGroup`).

| Cible | Fichiers | Jeton du modèle |
|---|---|---|
| systemd | `packaging/ai-help.conf`, installé dans `/usr/local/share/doc/passerelle/` | `LoadCredential=model_token:…`, et `model_token_file: ${CREDENTIALS_DIRECTORY}/model_token` ; cache dans `CacheDirectory=passerelle` |
| Image | `docker build --target ai-help -t passerelle:ai-help .` | ajoute `clickhouse local` (binaire de l’image officielle, à figer par empreinte : `--build-arg CLICKHOUSE_IMAGE=…@sha256:…`) et Vector (archive vérifiée par SHA-256) |
| Docker Compose | [`deploy/docker/`](../deploy/docker/) | secret en fichier (`/run/secrets/model_token`) |
| Kubernetes | chart [`deploy/helm/passerelle`](../deploy/helm/passerelle/) (`aiHelp.enabled: false` par défaut) | `Secret` monté en fichier ; `NetworkPolicy` de sortie limitée au DNS, au service du modèle, à Elasticsearch et à ClickHouse |
| Modèle de référence | [`deploy/model/`](../deploy/model/) | Ollama derrière un proxy TLS (Caddy) qui exige un jeton ; `Modelfile` versionné (`num_ctx`, température 0, graine) |
| Modèle local (tests) | [`deploy/model/local/`](../deploy/model/local/) | aucun : `http://127.0.0.1:11434`, admis parce que sur la boucle locale |

```bash
helm install passerelle deploy/helm/passerelle \
  --set apiToken.existingSecret=passerelle-api \
  --set aiHelp.enabled=true --set aiHelp.endpoint=https://llm.interne.example --set aiHelp.model=qwen3-coder-30b \
  --set aiHelp.tokenSecret.name=passerelle-modele
```

### Traces

Avec `server.tracing` (collecteur OTLP/HTTP), chaque appel au modèle est un span `chat <modèle>` aux conventions GenAI d’OpenTelemetry : `gen_ai.operation.name`, `gen_ai.provider.name`, `gen_ai.request.model`, `gen_ai.response.model`, `gen_ai.usage.input_tokens` et `output_tokens`, `server.address`. Chaque épreuve a son span : `ai_help.guard`, `ai_help.compile`, `ai_help.execute`, `ai_help.bench`, et `vector.validate`. Le contenu d’une demande n’y figure jamais.

## Options : ES|QL et EQL, Log vers Vector, MCP

### ES|QL et EQL, vers un profil « raisonnement »

Les règles de détection, recherches et visualisations Lens écrites en ES|QL ou en EQL deviennent des trous `ch.statement` : un `SELECT` qui lit la CTE `base`, c’est-à-dire la table de leurs index, avec ses colonnes. Le code de la requête part, ses littéraux masqués, avec des exemples de la même langue. Une proposition acceptée s’ajoute à l’objet de l’inventaire, avec sa CTE.

Ces requêtes demandent souvent plus de raisonnement. Les routes acceptent une sorte de trou, en plus d’un emplacement :

```yaml
ai_help:
  profiles:
    raisonnement: { model: qwen3-235b-a22b-thinking, reasoning: true, timeout: 600, max_output_tokens: 8192 }
  routes: { esql: raisonnement, eql: raisonnement }   # la sorte d’abord, puis l’emplacement (ch.statement…)
```

### Log vers Vector

Quand aucun format ne lit un journal, le trou `vrl.parse` a sa place dans le VRL, juste après la marque d’échec : `# À REPRENDRE : lignes non reconnues — ✦ AI help h1`. Le bloc proposé découpe `.message` et, s’il y parvient, efface la marque. Les lignes partiraient vers le modèle, masquées (adresses, courriels, secrets remplacés). Il faut donc deux accords :

- **l’exploitant** ajoute `logs` à `ai_help.data.domains` (absent par défaut) ;
- **l’utilisateur** consent à chaque demande : une case « J’accepte de les envoyer » dans le panneau, `consent: "lignes"` dans l’API, `--consent lignes` en ligne de commande. L’aperçu (`--dry-run`, « Voir ce qui part ») n’envoie rien et n’en demande pas.

### Serveur MCP

```
passerelle mcp [--config FICHIER]
```

Un serveur [MCP](https://modelcontextprotocol.io) sur l’entrée et la sortie standard (JSON-RPC 2.0, sans SDK), pour un agent qui propose lui-même :

- **`passerelle_holes`** : les trous d’une traduction, avec l’emplacement et son contrat, la table et ses colonnes, la source et sa forme masquée (`{pN:String}`), l’empreinte ;
- **`passerelle_check_proposal`** : un code proposé pour un trou, éprouvé comme une proposition d’AI help (garde, compilation, exécution). S’il passe, l’outil rend l’acceptation YAML à écrire dans `ai-help/`.

Aucun modèle n’est appelé : c’est l’agent qui propose, et Passerelle qui juge.

```json
{ "mcpServers": { "passerelle": { "command": "passerelle", "args": ["mcp", "--config", "passerelle.yaml"] } } }
```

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
| `fingerprint` | L’empreinte SHA-256 de la forme canonique de la source, de l’emplacement, de la table, de ses colonnes et de la version du contrat. Une indentation, l’ordre des clés ou la langue ne la changent pas ; un changement de schéma, si. |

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

### Une entrée qu’Elasticsearch refuserait n’est pas un trou

Une requête qu’Elasticsearch refuse lui-même (HTTP 400) est « non reconnue » : il n’y a rien à traduire. Par exemple, un chemin de tri inconnu ou invalide (`svc>absent`, `f>_count`, une mesure multiple sans sa clé), une `query_string` mal formée, une agrégation `global` imbriquée, un intervalle inconnu, un sens ou un mode de tri inconnu. AI help n’y propose pas de traduction : il propose de corriger l’entrée (`input.fix`), que le moteur traduit ensuite.

### Par onglet

| Onglet | Trous | Emplacements | Tri |
|---|---|---|---|
| Requêtes | clauses non traduites (`more_like_this`, script…), agrégations et pipelines sans équivalent, `script_fields`, tris scriptés, champs runtime | `ch.bool`, `ch.expr`, `ch.agg`, `ch.statement` | intervalle Lucene illisible, `query_string` trop imbriquée : `none` ; `terms` lookup, `geo_distance` sur un attribut : `explain` |
| Log vers Vector | lignes qu’aucun format ne lit | `vrl.parse` | exclu par défaut de ce qui part vers le modèle ; avec `logs` dans `data.domains`, chaque envoi demande le consentement de l’utilisateur |
| Ingestion › Elasticsearch | Painless, processeurs sans équivalent | `vrl.block` | option absente ou refusée par Elasticsearch : `none` ; pipeline appelé absent : `explain` |
| Ingestion › Logstash | `ruby`, plugins sans équivalent | `vrl.block` | Ruby que les règles savent lire : `rules` |
| Kibana | ES\|QL, EQL (sur la table de leurs index), décalage temporel, mesure Lens inconnue, et les trous du DSL de chaque panneau | `ch.statement`, `ch.agg`… | Vega, Maps : `explain` |
| Autres › Grafana | requête de panneau non traduite (trous du DSL) | comme le DSL | |
| Autres › Watcher | condition et transformation en script, et les trous du DSL | `ch.bool`, `ch.expr` | entrée `http`, entrée chaînée : `explain` |
| Autres › Schéma | type de mapping sans équivalent direct (`percolator`, `join`…) | `ch.type` | |
| Autres › Analyseurs | analyseur ou filtre sans équivalent | `ch.expr` | langue, racinisation, dictionnaire : `explain` |
| Tous | entrée illisible (verdict « non reconnue ») | `input.fix` | jamais appliquée sans clic |

Kibana, Watcher et Grafana réunissent leurs trous par empreinte : un même trou partagé par plusieurs objets ne se traite qu’une fois, et la liste est triée par nombre d’objets débloqués (`objects`, `occurrences`).
