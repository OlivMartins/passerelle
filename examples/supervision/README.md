# Superviser des machines physiques et des VM

[English version](README.en.md)

Seize tableaux de bord Kibana pour SRE, 140 panneaux : processeur, mémoire, disque, charge, réseau, processus. Et les mêmes, dessinés par Passerelle avec ClickHouse derrière. Un parc fabriqué de seize machines, avec ses pannes, permet de tout essayer sans rien brancher.

| Dans Kibana, sur Elasticsearch | Dans Passerelle, sur ClickHouse |
|---|---|
| ![Vue d’ensemble du parc dans Kibana 9.5](../../docs/assets/supervision-kibana.jpg) | ![La même, rendue par Passerelle](../../docs/assets/supervision-clickhouse.jpg) |

## Essayer

Avec ClickHouse seul :

```bash
node examples/supervision/parc.mjs --clickhouse=http://localhost:8123
passerelle verify dashboards examples/supervision/tableaux.ndjson \
  --config examples/supervision/passerelle.yaml --no-es --last 24h --lag 0m --out rendu/
```

Ouvrez le fichier `.html` écrit dans `rendu/`. Attention : `parc.mjs` crée la table `metrics.systeme` et la **vide** avant de la remplir.

Avec Elasticsearch et Kibana en plus :

```bash
node examples/supervision/parc.mjs --elasticsearch=http://localhost:9200
```

Puis, dans Kibana 8.19 ou 9 : Gestion › Objets enregistrés › Importer, et `tableaux.ndjson`. Commencez par « SRE · Vue d’ensemble du parc ». Sans `--no-es`, `verify` compare alors chaque panneau des deux côtés.

## Les tableaux

| Tableau | La question à laquelle il répond |
|---|---|
| Vue d’ensemble du parc | Qu’est-ce qui est en alerte, et sur quelle machine ? |
| Méthode USE | Quelle ressource est utilisée, saturée, en erreur ? |
| Détail d’une machine | Que se passe-t-il sur cette machine ? |
| Processeur | Qui l’occupe, et à quoi : calcul, attente du disque, temps volé, un seul cœur plein ? |
| Mémoire et swap | Qui en manque ? Un processus fuit-il ? |
| Charge (load average) | Des processus attendent-ils, et est-ce la faute du disque ? |
| Stockage : espace et inodes | Quelle partition se remplit ? Reste-t-il des inodes ? |
| Stockage : entrées et sorties | Quel disque est saturé, avec quelle latence ? |
| Réseau et connexions | Des paquets se perdent-ils ? Des connexions restent-elles ouvertes ? |
| Processus | Lesquels sont gourmands, zombies, proches de leur limite de fichiers ? |
| Machines virtuelles | Un voisin vole-t-il du processeur ? Quelle VM est trop grande ? |
| Machines physiques | Une grappe RAID est-elle dégradée ? |
| Disponibilité et agents muets | Quelle machine n’envoie plus rien ? Laquelle a redémarré ? |
| Prévoir : capacité sur 14 jours | Dans combien de jours ce disque sera-t-il plein ? |
| Aujourd’hui contre hier | Qu’est-ce qui a changé depuis la mise en production ? |
| Temps passé au-dessus des seuils | Pointe isolée, ou vrai problème ? |

Les pannes du parc fabriqué, pour vérifier que chaque tableau les montre : une sauvegarde qui sature le disque de `db-phy-01`, une fuite de mémoire sur `app-vm-02`, du temps volé sur les VM de `hv-par-02`, des compilations qui occupent tout `ci-vm-01` et épuisent ses inodes, un disque de `sto-phy-01` à reconstruire, `web-vm-04` muette, `app-vm-03` redémarrée, des paquets perdus sur `cache-vm-01`.

## Avec vos machines

Les champs sont ceux des intégrations **System** et **Linux** d’Elastic Agent, et ceux de Metricbeat (modules `system` et `linux`). Trois réglages :

- **Metricbeat** : dans Kibana, la vue de données « Supervision des machines » vise `metrics-system.*,metrics-linux.*`. Remplacez ce motif par `metricbeat-*`, et faites de même dans `passerelle.yaml`.
- **Physique, virtuelle, rôle** : aucun agent ne le dit. Ajoutez trois étiquettes à sa configuration ; sans elles, les tableaux « Machines virtuelles » et « Machines physiques » restent presque vides.

  ```yaml
  processors:
    - add_labels:
        labels: { machine: vm, hypervisor: hv-par-01, role: web }   # machine: physical ou vm
  ```

- **Jeux de métriques** : dans Metricbeat, `core`, `diskio` et `raid` sont à activer, les autres le sont d’origine. Dans Elastic Agent, vérifiez-le dans l’intégration System ; `raid` vient de l’intégration Linux.

Pour écrire ces métriques dans ClickHouse, `vector.yaml` reçoit Metricbeat et remplit `metrics.systeme`.

## Les fichiers

| Fichier | Rôle |
|---|---|
| `tableaux.ndjson`, `tableaux.en.ndjson` | L’export Kibana, en français et en anglais. Fabriqués par `scripts/supervision.mjs` |
| `table.sql` | La table ClickHouse. Sa clé de tri est celle que conseille `passerelle schema ddl --queries tableaux.ndjson` |
| `passerelle.yaml` | La configuration de Passerelle pour cette table |
| `vector.yaml` | La collecte : Metricbeat, Vector, ClickHouse |
| `parc.mjs` | Le parc fabriqué |
| `modele-elasticsearch.json` | Le modèle d’index du parc fabriqué |

## À savoir

- `npm run test:supervision` rejoue tout. En CI, chaque panneau est comparé entre Elasticsearch et ClickHouse, et chaque requête à celle que Kibana envoie, en 8.19 et en 9.5.
- Seul le parc fabriqué a été essayé, pas de vraies machines. La chaîne `vector.yaml` a été jouée avec ses mesures, sans Metricbeat.
- Les seuils (processeur 70 et 90 %, mémoire 80 et 92 %, disque 80 et 90 %…) sont un point de départ : ils se changent dans chaque panneau, ou d’un coup dans `scripts/supervision.mjs`.
- Une machine muette garde une tuile grise dans Passerelle. Kibana la peint en vert, avec « N/A » : fiez-vous au tableau « Disponibilité ».
