# Contribuer

[English version](CONTRIBUTING.en.md)

## Construire depuis les sources

```bash
npm ci
npm test                 # traduit chaque exemple et vérifie le résultat
npm run check            # mise en forme et lint (Biome), comme la CI ; « npm run format » corrige la mise en forme
npm run test:diff        # compare les résultats de ClickHouse à ceux d’Elasticsearch (voir tests/README.md)
npm run test:pipelines   # compare les événements de Vector à ceux de Logstash (voir tests/README.md)
npm run test:logs        # rejoue chaque échantillon de journal dans Vector (vector test, événements complets)
npm run test:langues     # vérifie que le français et l’anglais disent la même chose, et donnent le même SQL et le même VRL
npm run build:ui         # dist/passerelle.html : l’interface autonome
npm run build:server     # interface et dist/passerelle.cjs, sans binaire (image conteneur)
npm run build            # interface, binaire Linux x86_64 et archive de release
npm run demo             # images du README et du guide : GIF de démonstration et images fixes, clair et sombre (Playwright et ffmpeg) ; « -- --lang en » pour l’anglais
npm run demo:ai-help     # GIF d’AI help, avec un modèle scripté
npm run test:ai-help:local   # banc d’AI help contre un modèle local (deploy/model/local), « ignoré » sans lui
```

Il faut Node.js 24. La construction du binaire se fait sous Linux x86_64. Le code est organisé ainsi : `src/engine/` pour le moteur de traduction (des modules ES, réunis par la façade `src/engine/index.js` ; il n’importe rien de Node.js ni du navigateur), `src/node/` pour les entrées-sorties de la ligne de commande, `src/server.js` pour le serveur et la CLI, `src/ui/` pour l’interface, `packaging/` pour l’unité systemd et l’installeur. `scripts/bundle.mjs` (esbuild) réunit ces modules en un seul fichier pour la page, le binaire et l’image conteneur. `node scripts/couverture.mjs --ecrire` réécrit les chiffres du README et de `docs/COUVERTURE.md` (`npm run couverture` en donne le bilan). `npm run check` lance Biome (formatage sur 120 colonnes et règles de lint : variable non déclarée, import ou variable inutilisés, code mort) ; la CI le lance avant les tests.

## Écrire un texte que la personne lira

Le code, ses commentaires et ses textes sont en français ; l’anglais est dans `src/i18n/en/`.

1. Écrivez le texte en français avec l’étiquette `fr` : `` fr`${n} fichier${n > 1 ? 's' : ''} lu${n > 1 ? 's' : ''}` ``.
2. Ajoutez son anglais au catalogue du module : la clé est le texte français, avec `{0}`, `{1}` à la place des valeurs : `'{0} fichier{1} lu{2}': '{0} {0:file|files} read'`.
3. Lancez `npm run test:langues`. Il nomme chaque texte sans anglais, chaque texte sans étiquette, et chaque traduction qui change avec la langue.

Le code ne décide jamais d’après un texte traduit : il relit le français d’origine avec `french(texte)`.
