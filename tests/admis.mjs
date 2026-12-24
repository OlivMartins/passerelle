/*
 * Écarts admis : la traduction est annoncée « prête », sans remarque « à vérifier », et le résultat diffère pourtant.
 *
 * « Prêt » promet le même résultat. Les bancs échouent donc sur tout écart connu (known) que la traduction ne signale
 * pas, sauf s’il est écrit ici, avec la raison de ne pas le signaler. La liste est recopiée dans les deux pages de
 * couverture par « node scripts/couverture.mjs --ecrire » : l’utilisateur doit pouvoir la lire.
 *
 *   cas        noms des cas de tests/pipelines/cases.mjs (logstash) ou de tests/differential/cases.mjs (dsl)
 *   variante   dsl : l’écart n’est admis que dans ce schéma (D) ou pour cette version d’Elasticsearch (es7)
 */
export const ADMIS = {
  logstash: [
    {
      cas: ['transport_horodatage_ingestion'],
      fr: 'l’horodatage posé à l’ingestion a neuf décimales dans Logstash, trois dans la traduction',
      en: 'the timestamp set at ingestion has nine decimals in Logstash, three in the translation'
    },
    {
      cas: ['commun_add_field_sous_champ_de_scalaire'],
      fr: 'add_field sous un champ qui est déjà une valeur simple : Logstash refuse et pose _mutate_error, la traduction remplace la valeur',
      en: 'add_field under a field that already holds a plain value: Logstash refuses and adds _mutate_error, the translation replaces the value'
    },
    {
      cas: ['sprintf_tres_grand_nombre'],
      fr: '%{champ} sur un nombre à virgule de plus de seize chiffres : même valeur, autre écriture (1.0E21, 1e+21)',
      en: '%{field} on a decimal number of more than sixteen digits: same value, written differently (1.0E21, 1e+21)'
    },
    {
      cas: ['grok_source_tableau'],
      fr: 'grok sur un champ qui contient un tableau : Logstash essaie chaque élément, la traduction pose _grokparsefailure',
      en: 'grok on a field that holds an array: Logstash tries each element, the translation adds _grokparsefailure'
    },
    {
      cas: ['date_fuseau_heure_double'],
      fr: 'date avec un fuseau, pendant l’heure qui existe deux fois au passage à l’heure d’hiver : Logstash prend la première, la traduction pose _dateparsefailure',
      en: 'date with a time zone, during the hour that occurs twice when clocks go back: Logstash takes the first one, the translation adds _dateparsefailure'
    },
    {
      cas: ['urldecode_octet_invalide'],
      fr: 'urldecode sur un octet qui n’est pas de l’UTF-8 : « \\xE9 » pour Logstash, « � » pour la traduction',
      en: 'urldecode on a byte that is not UTF-8: “\\xE9” for Logstash, “�” for the translation'
    }
  ],
  // Processeurs d’ingestion : relevés sur les tests de pipeline des intégrations Elastic
  ingest: [
    {
      cas: ['tetragon/log'],
      fr: 'script Painless qui range un même objet sous deux champs : pour Elasticsearch, un processeur suivant qui modifie l’un modifie aussi l’autre, pas pour la traduction',
      en: 'Painless script that stores the same object under two fields: in Elasticsearch, a later processor that changes one also changes the other, not in the translation'
    },
    {
      cas: ['gcp/compute'],
      fr: 'processeur fingerprint sur un objet à plusieurs niveaux : l’empreinte n’est pas celle d’Elasticsearch, elle reste la même d’un document à l’autre',
      en: 'fingerprint processor on an object with several levels: the fingerprint is not the one of Elasticsearch, it stays the same from one document to the next'
    }
  ],
  dsl: [
    {
      cas: ['texte_match_mot_compose', 'texte_match_fragment'],
      fr: 'match sur un champ de texte, en mode tokens (par défaut) : « user » trouve aussi « user_id », et « html » trouve « index.html ». Le mode strict rend le même résultat qu’Elasticsearch, sans index de texte',
      en: 'match on a text field, in tokens mode (the default): “user” also finds “user_id”, and “html” finds “index.html”. Strict mode returns the same result as Elasticsearch, without a text index'
    },
    {
      variante: 'D',
      cas: [
        'agg_terms_chaine_vide',
        'suite_valeur_absente',
        'histogramme_absents',
        'plages_absents',
        'plages_sans_borne',
        'multi_terms_absents',
        'composite_histogramme_absent',
        'agg_metriques_globales',
        'agg_rate_tranche_fixe',
        'filtre_exists',
        'tri_champ_absent_asc',
        'audit_terms_ordre_explicite_egalites',
        'audit_terms_imbrique_egalites'
      ],
      fr: 'table dont les colonnes ne sont pas Nullable : une valeur vide ou nulle et un champ absent ne se distinguent plus (exists, missing, value_count, tri)',
      en: 'table whose columns are not Nullable: an empty or zero value and a missing field can no longer be told apart (exists, missing, value_count, sort)'
    },
    {
      variante: 'es7',
      cas: [
        'agg_terms_tri_vide_shard_avg',
        'agg_terms_tri_vide_shard_centile',
        'agg_terms_tri_vide_avg_desc',
        'agg_terms_tri_vide_stats_avg_desc',
        'agg_terms_tri_vide_centile_desc'
      ],
      fr: 'terms trié par une mesure, avec un groupe sans valeur : la traduction le place comme Elasticsearch 8 et 9, Elasticsearch 7 le met en dernier',
      en: 'terms sorted by a metric, with a group that has no value: the translation places it as Elasticsearch 8 and 9 do, Elasticsearch 7 puts it last'
    }
  ]
};
// L’écart de ce cas est-il admis ? variantes : schéma et version d’Elasticsearch du banc DSL
export const estAdmis = (banc, cas, variantes = []) =>
  ADMIS[banc].some(a => a.cas.includes(cas) && (!a.variante || variantes.includes(a.variante)));
