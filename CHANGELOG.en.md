# Changelog

[Version française](CHANGELOG.md)

The notable changes of Passerelle. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow [semantic versioning](https://semver.org/). English notes start with 1.13.0; the earlier versions are described in French in [CHANGELOG.md](CHANGELOG.md).

## [1.13.0] - 2026-12-23

**Passerelle in English or in French, everywhere.** The page, the notes, the verdicts, the comments in the SQL and the VRL, the reports, the command line, the API, the installer and the guides.

### Choosing the language

- **Page**: an `EN` / `FR` button at the bottom of the left column. The page first follows the language of the browser, then keeps your choice; `?lang=en` in the address sets it. Changing the language keeps the open files, the settings and the section.
- **Command line**: `--lang fr|en` on any command, or `PASSERELLE_LANG`. Otherwise the language of the system, and French by default.
- **API**: `?lang=en` or `Accept-Language`, otherwise the language of the service. The response carries `Content-Language`.
- **Installation**: `./install.sh --lang en` writes English example files and sets the service. Helm: `lang: en`.
- **Guides**: each one exists in both languages, with a link from one to the other.
- **Examples of the page**: translated too, titles and field names included.

### Before you upgrade

- **The translation does not change**: same verdicts, same SQL and same VRL in both languages. Only comments and messages differ.
- **On a machine set to English** (`LANG=en_…`), the command line and the service now answer in English. `PASSERELLE_LANG=fr` keeps French.
- **A script reads codes, not texts**: the codes of the notes, the JSON fields, the file names, the columns of a watch (`declenchee`) and the states of AI help (`gardée`) are the same in both languages.
- `consent: "lines"` and `--consent lines` are accepted like `"lignes"` for Log to Vector.

### Fixed

- **CI example of AI help** (`deploy/ci/ai-help.yml`): the folder added to the `PATH` was not the one of the binary, and the `passerelle` command could not be found.

### Also in this version

- Version 1.12.2 was not published on its own; its changes come with this one: the page on a phone (readable settings, Copy and Download always visible), and each reason of the verdict explained in one sentence.

### Benches

- `npm run test:langues`: each text of the code has its English, and some 770 inputs give the same verdict, the same codes, the same SQL and the same VRL in both languages.
- `npm run test:ui`: no French text in the English page, on some 150 screens; accessibility in both languages; nothing overflows on a phone.
- One more development dependency, for these checks: `acorn`. The delivered program still has no dependency.
- The page weighs 1.8 MB instead of 1.6 (504 KB compressed instead of 420).

[1.13.0]: https://github.com/OlivMartins/passerelle/compare/v1.12.1...v1.13.0
