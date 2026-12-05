# AI help

> Le modèle propose, Passerelle juge, l’humain accepte, Git retient.

Quand une traduction bloque, AI help demande à un modèle de langage ce que le moteur n’a pas su produire. Passerelle juge ensuite la proposition, avant que vous ne l’acceptiez. Une proposition n’est jamais une traduction : au mieux, elle est « à vérifier », jamais « prête ».

AI help se livre par étapes (voir le CHANGELOG). Ce guide décrit ce qui existe à ce jour.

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

Dans l’interface, la ligne d’un trou est soulignée dans le code produit, avec la raison du traducteur au survol, et le bandeau du verdict compte les blocages.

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
