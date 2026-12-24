# Ce que Passerelle sait traduire

[English version](COUVERTURE.en.md)

<!-- couverture:début (généré par scripts/couverture.mjs --ecrire : ne pas modifier à la main) -->
**28** types de requêtes, **52** agrégations, **25** filtres Logstash, **35** processeurs d’ingestion, avec les langages qui vont avec : Painless, syntaxe Lucene et grok. Les cas approchés sont signalés « à vérifier », les cas non traduits « à reprendre », sans jamais passer inaperçus.

« Traduit » ne veut pas dire « vérifié ». Le banc différentiel (475 cas, décrit juste après) rejoue sur Elasticsearch et sur ClickHouse **27** de ces types de requêtes et **44** de ces agrégations, avec le même résultat. Le banc d’équivalence Logstash / Vector (280 cas) rejoue **23** de ces filtres. Les autres sont traduits, couverts par les instantanés de `tests/snapshots`, mais pas comparés au moteur d’origine :

- requêtes : `nested` ;
- agrégations : `auto_date_histogram`, `diversified_sampler`, `geohash_grid`, `moving_avg`, `nested`, `reverse_nested`, `sampler`, `significant_text` ;
- filtres Logstash : `environment`, `geoip` ;
- processeurs d’ingestion : Vector compile le VRL de chacun (`vector validate`), et la CI rejoue les tests de pipeline de 13 flux des intégrations Elastic. 743 documents sur 847 sortent identiques à ceux d’Elasticsearch (`admin_by_request_epm/auditlog` 1/1, `apache/access` 35/35, `auditd/log` 1/90, `aws/elb_logs` 10/10, `azure_app_service/app_service_logs` 11/11, `cisa_kevs/vulnerability` 6/6, `cloudflare_logpush/access_request` 3/3, `nagios_xi/events` 1/1, `nginx/access` 21/21, `oracle_weblogic/domain` 15/15, `proofpoint_tap/clicks_blocked` 5/5, `system/auth` 232/247, `system/syslog` 402/402). `system/auth` et `auditd/log` sont annoncés « à reprendre » : la traduction dit quels processeurs manquent ;
- panneaux Kibana : 40 sont rejoués sur Elasticsearch et sur ClickHouse. Opérations de Lens : `average`, `count`, `counter_rate`, `cumulative_sum`, `date_histogram`, `differences`, `filters`, `formula`, `last_value`, `math`, `max`, `median`, `min`, `moving_average`, `percentile`, `percentile_rank`, `range`, `standard_deviation`, `sum`, `terms`, `unique_count`. Types de visualisation : `TSVB`, `area`, `gauge`, `goal`, `heatmap`, `histogram`, `horizontal_bar`, `line`, `lnsDatatable`, `lnsGauge`, `lnsHeatmap`, `lnsLegacyMetric`, `lnsMetric`, `lnsPie`, `lnsTagcloud`, `lnsXY`, `pie`, `table`, `tagcloud`.

« Prêt » promet le même résultat, et les bancs échouent sur un écart qui n’est pas signalé. Les seuls écarts connus d’une traduction annoncée « prête », gardés parce qu’ils sont rares ou tiennent à un réglage :

- match sur un champ de texte, en mode tokens (par défaut) : « user » trouve aussi « user_id », et « html » trouve « index.html ». Le mode strict rend le même résultat qu’Elasticsearch, sans index de texte ;
- table dont les colonnes ne sont pas Nullable : une valeur vide ou nulle et un champ absent ne se distinguent plus (exists, missing, value_count, tri) ;
- terms trié par une mesure, avec un groupe sans valeur : la traduction le place comme Elasticsearch 8 et 9, Elasticsearch 7 le met en dernier ;
- l’horodatage posé à l’ingestion a neuf décimales dans Logstash, trois dans la traduction ;
- add_field sous un champ qui est déjà une valeur simple : Logstash refuse et pose _mutate_error, la traduction remplace la valeur ;
- %{champ} sur un nombre à virgule de plus de seize chiffres : même valeur, autre écriture (1.0E21, 1e+21) ;
- grok sur un champ qui contient un tableau : Logstash essaie chaque élément, la traduction pose _grokparsefailure ;
- date avec un fuseau, pendant l’heure qui existe deux fois au passage à l’heure d’hiver : Logstash prend la première, la traduction pose _dateparsefailure ;
- urldecode sur un octet qui n’est pas de l’UTF-8 : « \xE9 » pour Logstash, « � » pour la traduction ;
- script Painless qui range un même objet sous deux champs : pour Elasticsearch, un processeur suivant qui modifie l’un modifie aussi l’autre, pas pour la traduction ;
- processeur fingerprint sur un objet à plusieurs niveaux : l’empreinte n’est pas celle d’Elasticsearch, elle reste la même d’un document à l’autre.
<!-- couverture:fin -->

Le SQL généré vise ClickHouse 26.9 et les versions suivantes. Un [banc différentiel](../tests/README.md) exécute les mêmes requêtes sur Elasticsearch 7.17, 8.19 et 9.5 et sur ClickHouse, puis compare les résultats : la CI le joue sur les trois versions à chaque changement et avant chaque release.

## Couverture détaillée

| Domaine | Pris en charge |
|---|---|
| Requêtes | `bool`, `term`, `terms`, `range` (date math, fuseaux), `exists`, `prefix`, `wildcard`, `regexp`, `fuzzy`, `ids`, `match`, `match_phrase`, `match_phrase_prefix`, `match_bool_prefix`, `multi_match`, `combined_fields`, `query_string`, `simple_query_string`, `constant_score`, `dis_max`, `boosting`, `function_score`, `script_score`, `script`, `nested`, `geo_distance`, `match_all`, `match_none` |
| Métriques | `avg`, `sum`, `min`, `max`, `value_count`, `cardinality`, `stats`, `extended_stats`, `percentiles`, `percentile_ranks`, `weighted_avg`, `top_metrics`, `boxplot`, `rate` |
| Regroupements | `terms` (imbriqués, top N par parent), `multi_terms`, `rare_terms`, `significant_terms`, `significant_text`, `date_histogram`, `auto_date_histogram`, `histogram`, `range`, `date_range`, `ip_range`, `filter`, `filters`, `missing`, `global`, `composite` (pagination), `top_hits`, `geohash_grid`, `geotile_grid`, `nested`, `reverse_nested`, `sampler`, `diversified_sampler` |
| Pipelines d’agrégation | `bucket_selector`, `bucket_script`, `bucket_sort`, `cumulative_sum`, `derivative`, `serial_diff`, `moving_fn`, `moving_avg`, `avg_bucket`, `sum_bucket`, `min_bucket`, `max_bucket`, `stats_bucket`, `extended_stats_bucket`, `percentiles_bucket` |
| Requête complète | `runtime_mappings`, `script_fields`, `_source`, `sort` (y compris scripté), `search_after`, `collapse`, `post_filter`, `track_total_hits`, `timeout`, format console Kibana |
| Painless | Conditions, variables, `params`, dates et fuseaux (`ZonedDateTime`, `ChronoUnit`), chaînes, `Math`, conversions, `grok()` et `dissect()` |
| Filtres Logstash | `grok` (60 motifs intégrés et motifs personnalisés), `dissect`, `date`, `mutate` (15 opérations), `json`, `kv`, `csv`, `xml`, `useragent`, `geoip`, `translate`, `fingerprint`, `uuid`, `urldecode`, `split`, `truncate`, `cidr`, `drop`, `prune`, `de_dot`, `syslog_pri`, `clone`, `throttle`, `environment`, `bytes` |
| Pipelines d’ingestion Elasticsearch | `append`, `bytes`, `community_id`, `convert`, `csv`, `date`, `dissect`, `dot_expander`, `drop`, `fail`, `fingerprint`, `foreach`, `geoip`, `grok`, `gsub`, `html_strip`, `join`, `json`, `kv`, `lowercase`, `pipeline`, `registered_domain`, `remove`, `rename`, `reroute`, `script`, `set`, `sort`, `split`, `terminate`, `trim`, `uppercase`, `uri_parts`, `urldecode`, `user_agent` |
| Analyseurs | char_filters, tokenizers et filtres listés dans [ANALYSEURS.md](ANALYSEURS.md) |
| Journaux (Log vers Vector) | accès `combined` et `common`, erreurs nginx et Apache, Logback, Log4j 2, Spring Boot, Python `logging` et Gunicorn, Go `log`, klog, zap, Elasticsearch 7, Kafka, ClickHouse, hclog (Nomad, Vault, Consul), syslog BSD, RFC 5424 et ISO 8601, `dmesg`, auditd, JSON, logfmt ; voir [LOG-VERS-VECTOR.md](LOG-VERS-VECTOR.md) |
| Entrées et sorties | Kafka en entrée et en sortie (SASL, TLS, clés de message, compression) ; aussi `beats`, `tcp`, `udp`, `http`, `file`, `elasticsearch`, `stdout` |
| Conditions Logstash | `if` / `else if` / `else`, `and`, `or`, `xor`, `nand`, `not`, `in`, `not in`, `=~`, `!~`, comparaisons |

## Limites connues

Dans une requête, les boucles Painless (`for`, `while` à compteur, `break`, `continue`, `return`) deviennent des `arrayFold()` : le SQL est juste, mais long. Une boucle sans borne lisible, `do`, `switch` et `try` sont à reprendre. Dans un pipeline d’ingestion, les scripts sont traduits avec leurs boucles (`for`, `while`, bornées), lambdas, flux `stream()`, expressions régulières, références vers les objets de `ctx`, tris, dates et fonctions récursives (bornées en profondeur) ; une anticipation dans une expression régulière, `DateTimeFormatter`, `TreeSet` ou une variable rattachée à des objets différents au fil d’une boucle sont à reprendre. Les filtres `ruby` et `aggregate` sont signalés « à reprendre », avec le code d’origine recopié en commentaire et la piste à suivre dans Vector.
