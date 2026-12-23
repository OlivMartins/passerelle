# Contributing

[Version française](CONTRIBUTING.md)

## Building from source

```bash
npm ci
npm test                 # translates every example and checks the result
npm run check            # formatting and lint (Biome), as in the CI; “npm run format” fixes the formatting
npm run test:diff        # compares the results of ClickHouse with those of Elasticsearch (see tests/README.en.md)
npm run test:pipelines   # compares the events of Vector with those of Logstash (see tests/README.en.md)
npm run test:logs        # replays each log sample in Vector (vector test, complete events)
npm run test:langues     # checks that French and English say the same thing, and give the same SQL and VRL
npm run build:ui         # dist/passerelle.html: the standalone interface
npm run build:server     # interface and dist/passerelle.cjs, without a binary (container image)
npm run build            # interface, Linux x86_64 binary and release archive
npm run demo             # images of the README and the guide: demo GIF and still images, light and dark (Playwright and ffmpeg); add “-- --lang en” for English
npm run demo:ai-help     # AI help GIF, with a scripted model
npm run test:ai-help:local   # AI help bench against a local model (deploy/model/local), “skipped” without it
```

You need Node.js 24. The binary is built on Linux x86_64. The code is organized as follows:

- `src/engine/` is the translation engine: ES modules gathered by the façade `src/engine/index.js`, which import nothing from Node.js or the browser;
- `src/node/` holds the inputs and outputs of the command line, `src/server.js` the server and the CLI, `src/ui/` the interface;
- `packaging/` holds the systemd unit and the installer.

`scripts/bundle.mjs` (esbuild) gathers these modules in a single file for the page, the binary and the container image. `node scripts/couverture.mjs --ecrire` rewrites the figures of the READMEs and of the coverage pages (`npm run couverture` prints them). `npm run check` runs Biome (120-column formatting and lint rules: undeclared variable, unused import or variable, dead code); the CI runs it before the tests.

## Writing a text the person will read

The code, its comments and its texts are written in French; English lives in `src/i18n/en/`.

1. Write the text in French with the `fr` tag: `` fr`${n} fichier${n > 1 ? 's' : ''} lu${n > 1 ? 's' : ''}` ``.
2. Add its English to the catalog of the module: the key is the French text, with `{0}`, `{1}` in place of the values: `'{0} fichier{1} lu{2}': '{0} {0:file|files} read'`.
3. Run `npm run test:langues`. It names every text without English, every text without a tag, and every translation that changes with the language.

The code never decides on a translated text: it reads the French original with `french(text)`.
