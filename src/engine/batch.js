/*
 * Passerelle — fichiers apportés à la page : bornes, tri, noms sûrs, rapport d’un lot.
 *
 * Les fichiers déposés, choisis (un à un ou par dossier) ou collés sont traduits dans le navigateur : rien ne part
 * vers le service ni vers un modèle. Ces règles protègent la page elle-même et ce qu’elle produit :
 *   - bornes de nombre et de taille, pour qu’un dossier géant ou un fichier énorme ne bloque pas l’onglet ;
 *   - fichiers binaires refusés (archives, images, exécutables) : la page ne lit que du texte ;
 *   - dans un dossier, les dossiers cachés (.git…) et de dépendances sont écartés, et seules les extensions connues
 *     sont lues ;
 *   - noms nettoyés avant d’entrer dans une archive (pas de « .. », de chemin absolu ni de caractère de contrôle) ;
 *   - rapport en Markdown, noms échappés.
 * Pur : ni API du navigateur, ni de Node.
 */
import { fr, lazy } from '../i18n/index.js';

export const BATCH_LIMITS = {
  // Fichiers lus pour un dépôt, un choix ou un dossier
  files: 200,
  // Un fichier : la borne des routes du service qui acceptent le plus (exports Kibana)
  fileBytes: 32 * 1024 * 1024,
  // L’ensemble d’un dépôt
  totalBytes: 64 * 1024 * 1024,
  // Un collage hors d’un champ
  pasteBytes: 5 * 1024 * 1024,
  // Profondeur d’un dossier parcouru
  depth: 8
};
// Extensions lues dans un dossier (un fichier choisi un à un est lu quelle que soit son extension, s’il est du texte)
export const BATCH_EXTENSIONS = ['json', 'ndjson', 'txt', 'es', 'conf', 'cfg', 'logstash', 'yml', 'yaml', 'log', 'out'];
const SKIP_DIR = /^(?:\.|node_modules$|__pycache__$|vendor$|dist$|build$)/;
// Un dossier qu’on ne parcourt pas : caché (.git…) ou de dépendances
export const batchSkipDir = name => SKIP_DIR.test(String(name || ''));

// Sections de la page, et dossier de chacune dans l’archive d’un lot
export const BATCH_SECTIONS = lazy(() => ({
  dsl: { dir: 'requetes', label: fr`Requêtes` },
  logs: { dir: 'journaux', label: 'Logs' },
  ls: { dir: 'logstash', label: fr`Ingestion › Logstash` },
  ingest: { dir: 'ingestion', label: fr`Ingestion › Elasticsearch` },
  kibana: { dir: 'kibana', label: 'Kibana' },
  grafana: { dir: 'grafana', label: fr`Autres › Grafana` },
  watcher: { dir: 'watcher', label: fr`Autres › Watcher` },
  schema: { dir: 'schema', label: fr`Autres › Schéma` },
  analyzers: { dir: 'analyseurs', label: fr`Autres › Analyseurs` }
}));

export const fileSize = n =>
  n >= 1024 * 1024 ? fr`${Math.round(n / (1024 * 1024))} Mio` : fr`${Math.round(n / 1024)} Kio`;

/*
 * Un fichier avant lecture : rend la raison de l’écarter, ou '' pour le lire.
 * path : chemin relatif (dossier) ou nom ; size : octets ; folder : vient d’un dossier parcouru.
 */
export function batchSkip(path, size, folder) {
  const parts = String(path || '')
    .split(/[\\/]+/)
    .filter(Boolean);
  const name = parts[parts.length - 1] || '';
  if (folder && parts.slice(0, -1).some(batchSkipDir)) return fr`dossier caché ou de dépendances`;
  if (folder && name.startsWith('.')) return fr`fichier caché`;
  if (folder && !BATCH_EXTENSIONS.includes((/\.([^.]+)$/.exec(name) || [])[1]?.toLowerCase()))
    return fr`extension non lue dans un dossier`;
  if (size > BATCH_LIMITS.fileBytes)
    return fr`trop volumineux (${fileSize(size)}, ${fileSize(BATCH_LIMITS.fileBytes)} au plus)`;
  if (!size) return fr`vide`;
  return '';
}

// Début d’un fichier : binaire s’il contient un octet nul, ou trop d’octets de contrôle pour du texte
export function batchBinary(bytes) {
  const b = bytes || [];
  let ctrl = 0;
  for (let i = 0; i < b.length; i++) {
    const c = b[i];
    if (c === 0) return true;
    if (c < 9 || (c > 13 && c < 32) || c === 127) ctrl++;
  }
  return b.length > 0 && ctrl / b.length > 0.1;
}

/*
 * Nom sûr pour une archive : segments réduits à lettres, chiffres, point, tiret et soulignement ; ni « .. », ni « . »,
 * ni chemin absolu ; 120 caractères au plus. Rend 'fichier' si rien ne reste.
 */
export function batchSafeName(path) {
  const out = String(path || '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .split(/[\\/]+/)
    .map(p => p.replace(/[^\w.-]+/g, '_').replace(/^\.+/, ''))
    .filter(p => p && p !== '_')
    .join('/');
  return out.slice(-120).replace(/^\/+/, '') || fr`fichier`;
}
// Noms uniques dans une archive : « a.sql », « a-2.sql »…
export function batchUnique(files) {
  const seen = new Set();
  return files.map(f => {
    let name = f.name;
    for (let n = 2; seen.has(name); n++) name = f.name.replace(/(\.[^./]+)?$/, m => `-${n}${m}`);
    seen.add(name);
    return Object.assign({}, f, { name });
  });
}

/*
 * Configuration d’un lot qui apporte ses mappings : les tables et colonnes qu’ils décrivent s’ajoutent à celles de la
 * page. profiles : ce que rend schemaFromElastic. Un motif du lot, plus précis, passe avant ceux de la configuration ;
 * une table déjà décrite par la configuration garde sa description. Rend null si les mappings n’apportent rien.
 */
export function batchConfig(cfg, profiles) {
  const ch = (profiles && profiles.clickhouse) || {};
  const known = cfg.clickhouse.tables || {};
  const added = Object.entries(ch.tables || {}).filter(([name]) => !known[name]);
  if (!added.length) return null;
  const out = JSON.parse(JSON.stringify(cfg));
  out.clickhouse.tables = Object.assign({}, known, Object.fromEntries(added));
  out.clickhouse.index_mapping = Object.assign({}, ch.index_mapping, cfg.clickhouse.index_mapping);
  return {
    cfg: out,
    tables: added.map(([name, t]) => ({ name, columns: Object.keys(t.columns || {}).length }))
  };
}

const VERDICT_LABEL = lazy(() => ({
  ready: fr`prêt`,
  review: fr`à vérifier`,
  todo: fr`à reprendre`,
  unrecognized: fr`non reconnu`,
  skipped: fr`écarté`
}));
// Une cellule de tableau Markdown : ni barre, ni retour à la ligne, ni balise
const cell = s =>
  String(s === undefined || s === null ? '' : s)
    .replace(/[\r\n]+/g, ' ')
    .replace(/[|\\`]/g, c => `\\${c}`)
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

/*
 * Causes d’un lot : ce qui empêche ses fichiers d’être prêts, une ligne par cause (code de la remarque), avec les rangs des
 * fichiers concernés. Les éléments à reprendre d’abord, puis du plus répandu au plus rare.
 */
export function batchCauses(rows) {
  const by = new Map();
  rows.forEach((r, i) => {
    const mine = new Set();
    for (const c of r.causes || []) {
      if (!by.has(c.id)) by.set(c.id, { id: c.id, level: c.level, titles: new Set(), files: [] });
      const e = by.get(c.id);
      e.titles.add(c.title);
      if (c.level === 'err') e.level = 'err';
      if (!mine.has(c.id)) e.files.push(i);
      mine.add(c.id);
    }
  });
  return [...by.values()]
    .map(({ titles, ...e }) => {
      const [first, ...others] = titles;
      const more = others.length ? fr`, et ${others.length} autre${others.length > 1 ? 's' : ''} du même genre` : '';
      return { ...e, title: `${first}${more}` };
    })
    .sort((a, b) => (a.level === 'err' ? 0 : 1) - (b.level === 'err' ? 0 : 1) || b.files.length - a.files.length);
}

/*
 * Rapport d’un lot. rows : [{ name, kind, verdict, reason }] (kind absent pour un fichier écarté).
 * Rend { counts, markdown }.
 */
export function batchReport(rows, meta) {
  const counts = { ready: 0, review: 0, todo: 0, unrecognized: 0, skipped: 0, pending: 0 };
  rows.forEach(r => {
    counts[r.kind ? r.verdict : 'skipped']++;
  });
  const lines = [
    fr`# Lot traduit par Passerelle${meta && meta.version ? ` ${meta.version}` : ''}`,
    '',
    fr`${rows.length} fichier${rows.length > 1 ? 's' : ''} : ${counts.ready} prêt${counts.ready > 1 ? 's' : ''}, ${counts.review} à vérifier, ${counts.todo} à reprendre, ${counts.unrecognized} non reconnu${counts.unrecognized > 1 ? 's' : ''}, ${counts.skipped} écarté${counts.skipped > 1 ? 's' : ''}.`,
    '',
    fr`Chaque section a son dossier dans cette archive, avec ses traductions et ses remarques. Un verdict « à vérifier » ou « à reprendre » renvoie aux remarques de la section.`,
    '',
    fr`| Fichier | Section | Verdict | Détail |`,
    '|---|---|---|---|'
  ];
  for (const r of rows)
    lines.push(
      `| ${cell(r.name)} | ${cell(r.kind ? BATCH_SECTIONS[r.kind].label : '—')} | ${cell(VERDICT_LABEL[r.kind ? r.verdict : 'skipped'])} | ${cell(r.reason || (r.kind ? `${BATCH_SECTIONS[r.kind].dir}/` : ''))} |`
    );
  const causes = batchCauses(rows);
  if (causes.length) {
    lines.push('', fr`## Par cause`, '', fr`| Cause | Code | Fichiers |`, '|---|---|---|');
    for (const c of causes) {
      const names = c.files.map(i => rows[i].name);
      lines.push(
        `| ${cell(c.title)} | ${cell(/^[A-Z_]+$/.test(c.id) ? c.id : '—')} | ${cell(names.slice(0, 10).join(', '))}${names.length > 10 ? fr`, et ${names.length - 10} autres` : ''} |`
      );
    }
  }
  lines.push('', fr`Traduction faite dans le navigateur : aucun de ces fichiers n’a quitté le poste.`, '');
  return { counts, markdown: lines.join('\n') };
}
