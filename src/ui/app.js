/* Passerelle — interface */
import {
  batchConfig,
  anReport,
  BATCH_LIMITS,
  BATCH_SECTIONS,
  batchBinary,
  batchCauses,
  batchReport,
  batchSafeName,
  batchSkip,
  batchSkipDir,
  batchUnique,
  BOARD_CSS,
  boardGrid,
  boardHover,
  boardSample,
  clone,
  configToYAML,
  coverage,
  DEFAULT_CONFIG,
  fileSize,
  grafanaDashboard,
  grafanaReportMarkdown,
  INTENT_MAX_CHARS,
  INTENT_PHRASES,
  intentClean,
  intentDestination,
  intentRoute,
  intentSniff,
  intentSuggest,
  inventoryCSV,
  inventoryHTML,
  inventoryMarkdown,
  inventorySQLFiles,
  KB_TYPES,
  kbFlat,
  kibanaBoard,
  kibanaInventory,
  kibanaObjects,
  LOG_FORMAT_LABELS,
  logToVRL,
  makeZip,
  mergeConfig,
  parseYAMLConfig,
  schemaFromElastic,
  translateDSL,
  translateIngest,
  translateLogstash,
  verdictOf,
  VERDICTS,
  watcherReportCSV,
  watcherReportHTML,
  watcherReportMarkdown,
  watcherSQLFiles,
  watcherTranslate
} from '../engine/index.js';
// Les exemples (examples/) sont lus à la construction, par scripts/bundle.mjs
import { inventoryAsync, inventoryStop, inventoryWorker, isLarge, shareAsync } from './inventaire.js';
import { examplesOf, sameExample } from './exemples.js';
import { fr, isLang, lang, lazy, locale, pickLang, readBack, setLang, tr } from '../i18n/index.js';
import '../i18n/en/ui.js';

// Ce script sert aussi de travailleur pour les gros exports : sans document, il s’arrête ici
if (typeof document === 'undefined') inventoryWorker();

const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => [...(r || document).querySelectorAll(s)];
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const verdictLabel = v =>
  v === 'pending' ? fr`Calcul en cours` : VERDICTS[v].charAt(0).toUpperCase() + VERDICTS[v].slice(1);
/*
 * AI help : les trous d’une traduction (moteur, aihelp/holes.js). La ligne d’un trou est soulignée dans le code produit,
 * avec la raison du traducteur au survol ; le bandeau du verdict compte les trous.
 */
const holeLines = (html, holes) => {
  if (!holes || !holes.length) return html;
  const byId = new Map(holes.map(h => [h.id, h]));
  return html
    .split('\n')
    .map(line => {
      // Proposition acceptée : la ligne passe au vert, avec son état (« ✦ AI · exécutée »)
      const a = /✦ AI · (\p{L}+)/u.exec(line);
      if (a) return `<span class="hole ok">${line}<span class="hole-tag">✦ AI · ${a[1]}</span></span>`;
      const m = /✦ AI help ([\w-]*h\d+)/.exec(line);
      const h = m && byId.get(m[1]);
      return h
        ? `<span class="hole" data-hole="${h.id}" title="${esc(h.reason)}">${line}<span class="hole-tag">✦ AI help</span></span>`
        : line;
    })
    .join('\n');
};
/*
 * AI help : amorce. Le bouton du bandeau de verdict ; le panneau, la liste et la configuration enrichie sont servis par
 * le service (/ui/aihelp.js, autorisé par empreinte dans la CSP) et chargés au premier clic. La page autonome ne
 * reçoit que ces lignes : sans service, le bouton mène à la section AI help de la page Configuration.
 */
const AIH = { token: '', mod: null, health: '' };
const aihBtn = (holes, where, unrec) => {
  const n = (holes || []).length;
  const done = (holes || []).filter(h => h.accepted).length;
  if (!n && !unrec) return '';
  const all = n && done === n;
  return `<button class="aih-btn${all ? ' done' : ''}" type="button" data-aih="${where}"><b>✦</b> ${unrec ? fr`AI help : expliquer / corriger l’entrée` : all ? fr`AI help · acceptée` : `AI help <span class="n">${n - done}</span>`}<i class="dot ${AIH.health || (SERVER_CFG ? 'pending' : 'grey')}"></i></button>`;
};
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-aih],[data-act="aih-test"]');
  if (!b) return;
  if (!SERVER_CFG) {
    show('config');
    openSection('aih');
    return;
  }
  try {
    if (!AIH.mod) {
      const r = await fetch('/ui/aihelp.js');
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const el = document.createElement('script');
      el.textContent = await r.text();
      document.head.append(el);
      AIH.mod = window.PasserelleAIH;
      AIH.mod.init(APP);
    }
    AIH.mod.open(b);
  } catch (err) {
    b.title = fr`AI help indisponible : ${err.message}`;
  }
});
const ICON_COPY =
  '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="5" y="5" width="8.5" height="8.5" rx="1.5"/><path d="M11 5V3.5A1 1 0 0 0 10 2.5H3.5a1 1 0 0 0-1 1V10a1 1 0 0 0 1 1H5"/></svg>';
const store = {
  get(k, d) {
    try {
      const v = localStorage.getItem('passerelle:' + k);
      return v ? JSON.parse(v) : d;
    } catch {
      return d;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem('passerelle:' + k, JSON.stringify(v));
    } catch {
      /* stockage indisponible */
    }
  }
};

/* ---------- Langue ---------- */
// ?lang= dans l’adresse (gardé), sinon le choix gardé, sinon la langue du navigateur ; l’anglais pour toute autre langue
function pageLang() {
  const asked = /[?&]lang=(\w+)/.exec(location.search);
  if (asked && isLang(asked[1])) store.set('lang', asked[1]);
  const saved = store.get('lang', null);
  if (isLang(saved)) return saved;
  return pickLang((navigator.languages || [navigator.language]).join(',')) || 'en';
}
// Ce qui ne se redessine pas tout seul : appelé tout de suite, puis à chaque changement de langue
const LABELS = [];
function onLang(paint) {
  LABELS.push(paint);
  paint();
}
function relabel() {
  document.documentElement.lang = lang();
  for (const paint of LABELS) paint();
}
// Les textes écrits dans index.html : relevés une fois, en français, avant tout rendu
function staticTexts() {
  const found = [];
  const add = (text, write) => {
    const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(text);
    if (/\p{L}{2}/u.test(m[2])) found.push(() => write(m[1] + tr(m[2]) + m[3]));
  };
  add(document.title, t => {
    document.title = t;
  });
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (n.nodeType === Node.TEXT_NODE) {
      if (!n.parentElement.closest('script, style, svg'))
        add(n.data, t => {
          n.data = t;
        });
      continue;
    }
    for (const a of ['title', 'aria-label', 'placeholder'])
      if (n.hasAttribute(a)) add(n.getAttribute(a), t => n.setAttribute(a, t));
  }
  onLang(() => found.forEach(write => write()));
}
setLang(pageLang());
document.documentElement.lang = lang();
staticTexts();

/* ---------- Coloration syntaxique ---------- */
const LANGS = {
  json: [
    ['str', '"""[\\s\\S]*?"""'],
    ['kw', '^(?:GET|POST|PUT)\\s.*$'],
    ['key', '"(?:[^"\\\\]|\\\\.)*"(?=\\s*:)'],
    ['str', '"(?:[^"\\\\]|\\\\.)*"'],
    ['num', '-?\\b\\d+(?:\\.\\d+)?(?:[eE][+-]?\\d+)?\\b'],
    ['kw', '\\b(?:true|false|null)\\b']
  ],
  sql: [
    ['com', '--.*$'],
    ['str', "'(?:[^'\\\\]|\\\\.)*'"],
    ['key', '`[^`]*`'],
    [
      'kw',
      '\\b(?:SELECT|FROM|WHERE|AND|OR|NOT|IN|AS|GROUP|BY|ORDER|LIMIT|OFFSET|HAVING|WITH|FILL|STEP|INTERVAL|ASC|DESC|NULLS|FIRST|LAST|BETWEEN|LIKE|ILIKE|OVER|PARTITION|ROWS|UNBOUNDED|PRECEDING|FOLLOWING|CURRENT|ROW|SETTINGS|ALTER|TABLE|ADD|COLUMN|INDEX|TYPE|GRANULARITY|MATERIALIZE|MATERIALIZED|EXCEPT|NULL|EXPLAIN|HOUR|DAY|MINUTE|SECOND|WEEK|MONTH|YEAR|QUARTER|MILLISECOND|Nullable|String|Int64|Float64|Bool)\\b'
    ],
    ['fn', '\\b[A-Za-z_][A-Za-z0-9_]*(?=\\()'],
    ['num', '\\b\\d+(?:\\.\\d+)?\\b']
  ],
  vrl: [
    ['com', '#.*$'],
    ['str', "[sr]'(?:[^'\\\\]|\\\\.)*'"],
    ['str', '"(?:[^"\\\\]|\\\\.)*"'],
    ['kw', '\\b(?:if|else|abort|null|true|false)\\b'],
    ['fn', '\\b[a-z_][a-z0-9_]*!?(?=\\()'],
    ['path', '(?<![\\w)\\]"])[.%](?:"[^"]*"|[A-Za-z_@][\\w@]*)(?:\\.(?:"[^"]*"|[A-Za-z_@][\\w@]*))*'],
    ['num', '\\b\\d+(?:\\.\\d+)?\\b']
  ],
  logstash: [
    ['com', '#.*$'],
    ['str', '"(?:[^"\\\\]|\\\\.)*"|\'(?:[^\'\\\\]|\\\\.)*\''],
    ['kw', '\\b(?:if|else|and|or|not|in|xor|nand)\\b'],
    ['path', '(?:\\[[^\\]\\s"\',]+\\])+'],
    ['fn', '\\b[a-z_][a-z0-9_]*(?=\\s*\\{)'],
    ['op', '=>|==|!=|=~|!~'],
    ['num', '\\b\\d+(?:\\.\\d+)?\\b']
  ],
  // Journaux : horodatages, niveaux, chaînes, clés de paires clé=valeur
  log: [
    [
      'com',
      '\\d{4}[-/.]\\d{2}[-/.]\\d{2}[T ]\\d{2}:\\d{2}:\\d{2}(?:[.,]\\d+)?(?:Z|[+-]\\d{2}:?\\d{2})?|\\b\\d{2}/[A-Z][a-z]{2}/\\d{4}:\\d{2}:\\d{2}:\\d{2} [+-]\\d{4}|\\b[A-Z][a-z]{2} [ \\d]\\d \\d{2}:\\d{2}:\\d{2}\\b'
    ],
    [
      'kw',
      '\\b(?:TRACE|DEBUG|INFO|NOTICE|WARN|WARNING|ERROR|ERR|CRIT|CRITICAL|FATAL|SEVERE|Trace|Debug|Information|Notice|Warning|Error|Fatal|trace|debug|info|notice|warn|warning|error|crit|fatal)\\b'
    ],
    ['str', '"(?:[^"\\\\\\n]|\\\\.)*"'],
    ['key', '[A-Za-z_@][\\w.@-]*(?==)'],
    ['num', '\\b\\d+(?:\\.\\d+)?\\b']
  ],
  bash: [
    ['com', '(?:^|\\s)#.*$'],
    ['str', '\'(?:[^\'])*\'|"(?:[^"\\\\]|\\\\.)*"'],
    ['env', '\\$\\{?[A-Z_][A-Z0-9_]*\\}?'],
    ['kw', '\\b(?:curl|vector|clickhouse|docker|kubectl|passerelle|jq|for|do|done|in)\\b'],
    ['fn', '(?<=\\s)--?[A-Za-z][\\w-]*']
  ]
};
const RE_CACHE = {};
function hlRules(text, lang) {
  const rules = LANGS[lang];
  if (!rules) return esc(text);
  const re = RE_CACHE[lang] || (RE_CACHE[lang] = new RegExp(rules.map(r => `(${r[1]})`).join('|'), 'gm'));
  re.lastIndex = 0;
  let out = '',
    last = 0,
    m;
  while ((m = re.exec(text))) {
    if (!m[0]) {
      re.lastIndex++;
      continue;
    }
    out += esc(text.slice(last, m.index));
    let gi = 1;
    while (gi < m.length && m[gi] === undefined) gi++;
    out += `<span class="t-${rules[gi - 1][0]}">${esc(m[0])}</span>`;
    last = re.lastIndex;
  }
  return out + esc(text.slice(last));
}
function hlYAML(text) {
  let block = -1;
  return text
    .split('\n')
    .map(line => {
      const ind = line.match(/^ */)[0].length;
      if (block >= 0) {
        if (!line.trim() || ind > block) return hlRules(line, 'vrl');
        block = -1;
      }
      if (/^\s*#/.test(line)) return `<span class="t-com">${esc(line)}</span>`;
      const m = /^(\s*(?:-\s+)?)((?:'[^']*'|[\w.\-@"]+))(:)(\s*)(.*)$/.exec(line);
      if (!m) return esc(line);
      if (/^\|[-+]?$/.test(m[5].trim())) block = ind;
      let val = m[5];
      let v = esc(val);
      if (/^'.*'$|^".*"$/.test(val.trim())) v = `<span class="t-str">${v}</span>`;
      else if (/^(true|false|null|\d+(\.\d+)?)$/.test(val.trim())) v = `<span class="t-num">${v}</span>`;
      v = v.replace(/\$\{[A-Z_][A-Z0-9_]*\}/g, x => `<span class="t-env">${x}</span>`);
      return `${esc(m[1])}<span class="t-key">${esc(m[2])}</span>${m[3]}${m[4]}${v}`;
    })
    .join('\n');
}
function hlTOML(text) {
  let inBlock = false;
  return text
    .split('\n')
    .map(line => {
      if (inBlock) {
        if (line.trim() === "'''") {
          inBlock = false;
          return "<span class=\"t-str\">'''</span>";
        }
        return hlRules(line, 'vrl');
      }
      if (/^\s*#/.test(line)) return `<span class="t-com">${esc(line)}</span>`;
      if (/^\s*\[.*\]\s*$/.test(line)) return `<span class="t-kw">${esc(line)}</span>`;
      const m = /^(\s*)([\w"\-.]+)(\s*=\s*)(.*)$/.exec(line);
      if (!m) return esc(line);
      if (m[4] === "'''") {
        inBlock = true;
        return `${esc(m[1])}<span class="t-key">${esc(m[2])}</span>${esc(m[3])}<span class="t-str">'''</span>`;
      }
      let v = hlRules(m[4], 'json').replace(/\$\{[A-Z_][A-Z0-9_]*\}/g, x => `<span class="t-env">${x}</span>`);
      return `${esc(m[1])}<span class="t-key">${esc(m[2])}</span>${esc(m[3])}${v}`;
    })
    .join('\n');
}
function hl(text, lang) {
  if (lang === 'yaml') return hlYAML(text);
  if (lang === 'toml') return hlTOML(text);
  return hlRules(text, lang);
}

/* ---------- Éditeur ---------- */
// Un fichier ouvert : deux boutons voisins, le choisir et le fermer (un bouton dans un bouton n’a pas de touche)
const fileChip = (f, i, active) =>
  `<span class="file-chip${i === active ? ' on' : ''}"><button type="button" data-file="${i}" aria-pressed="${i === active}"><i class="${f.status || 'ok'}"></i>${esc(f.name)}</button><button class="x" type="button" data-close="${i}" aria-label="${fr`Fermer ${esc(f.name)}`}">×</button></span>`;
// texts() : { label, placeholder }, relus quand la langue change
function makeEditor(host, lang, texts, onInput) {
  host.innerHTML =
    '<pre aria-hidden="true"><code></code></pre><textarea spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off"></textarea>';
  const pre = host.querySelector('pre');
  const code = pre.firstChild;
  const ta = host.querySelector('textarea');
  let why = '';
  onLang(() => {
    ta.setAttribute('aria-label', texts().label);
    ta.placeholder = why || texts().placeholder;
  });
  let tabTraps = true;
  const sync = () => {
    pre.scrollTop = ta.scrollTop;
    pre.scrollLeft = ta.scrollLeft;
  };
  const render = () => {
    const plain = ta.value.length > 512 * 1024;
    host.classList.toggle('plain', plain);
    code.innerHTML = plain ? '' : hl(ta.value, lang) + '\n\n';
    sync();
  };
  ta.addEventListener('input', () => {
    tabTraps = true;
    render();
    onInput(ta.value);
  });
  ta.addEventListener('scroll', sync);
  ta.addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      tabTraps = false;
      return;
    }
    if (e.key === 'Tab' && tabTraps && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      if (!document.execCommand || !document.execCommand('insertText', false, '  ')) {
        ta.setRangeText('  ', ta.selectionStart, ta.selectionEnd, 'end');
        render();
        onInput(ta.value);
      }
    }
  });
  return {
    get value() {
      return ta.value;
    },
    set value(v) {
      ta.value = v;
      ta.scrollTop = 0;
      ta.scrollLeft = 0;
      render();
    },
    focus() {
      ta.focus();
    },
    // Champ en lecture seule, avec la raison ; '' le rend modifiable
    lock(reason) {
      why = reason || '';
      ta.readOnly = !!why;
      ta.placeholder = why || texts().placeholder;
    }
  };
}

/* ---------- État ---------- */
// En mode serveur, la configuration de référence est fournie par le binaire (sans secrets en clair)
const SERVER_EL = document.getElementById('server-config');
const SERVER_CFG = (() => {
  try {
    return SERVER_EL ? JSON.parse(SERVER_EL.textContent) : null;
  } catch {
    return null;
  }
})();
let BASE_CFG = SERVER_CFG ? mergeConfig(DEFAULT_CONFIG, SERVER_CFG) : DEFAULT_CONFIG;
let cfg = mergeConfig(BASE_CFG, store.get(SERVER_CFG ? 'config-srv' : 'config', {}));
const CFG_KEY = SERVER_CFG ? 'config-srv' : 'config';
const exampleFile = e => ({ name: e.file, text: e.text, example: true });
const firstExample = kind => exampleFile(examplesOf(kind)[0]);
const S = {
  view: store.get('view', 'dsl'),
  dsl: {
    files: [firstExample('dsl')],
    active: 0,
    index: 'logs-*',
    tab: 'sql',
    res: null,
    ed: null,
    lang: 'json'
  },
  ls: {
    files: [firstExample('ls')],
    active: 0,
    tab: 'config',
    res: null,
    ed: null,
    lang: 'logstash'
  },
  ingest: {
    files: examplesOf('ingest').map(exampleFile),
    active: 0,
    tab: 'config',
    res: null,
    ed: null,
    lang: 'yaml'
  },
  // Log vers Vector : un échantillon de journal par onglet, ses options (convention, fuseau, format imposé)
  logs: {
    files: [firstExample('logs')],
    active: 0,
    tab: 'vrl',
    res: null,
    ed: null,
    lang: 'log',
    opts: Object.assign({ convention: 'otel', timezone: 'UTC', format: 'auto' }, store.get('logs-opts', {}))
  }
};
// « Ingestion » réunit les deux traducteurs de pipelines vers Vector (Elasticsearch, Logstash), sur le modèle d’« Autres sources »
const INGEST_TOOLS = [
  ['ingest', 'Elasticsearch'],
  ['ls', 'Logstash']
];
S.ingestTool = store.get('ingest-tool', 'ingest');
if (!INGEST_TOOLS.some(([k]) => k === S.ingestTool)) S.ingestTool = 'ingest';
// La racine d’un banc : Requêtes et Log vers Vector ont leur vue, les deux bancs d’Ingestion se partagent la leur
const benchRoot = kind => $(kind === 'dsl' || kind === 'logs' ? `#view-${kind}` : `#bench-${kind}`);
// Libellés propres à chaque banc de traduction
const BENCH = lazy(() => ({
  dsl: {
    file: 'requete.json',
    label: fr`Requête DSL Elasticsearch`,
    placeholder: fr`Collez ici une requête DSL, par exemple { "query": { "match_all": {} } }, ou une requête de la console Kibana (GET index/_search).`,
    empty: fr`Aucune requête à traduire`,
    emptyHint: fr`Collez une requête DSL à gauche ou déposez des fichiers .json.`,
    error: fr`Vérifiez les virgules et accolades du JSON, ou la ligne « GET index/_search » en tête.`,
    zip: 'passerelle-sql.zip',
    copy: 'SQL'
  },
  ls: {
    file: 'pipeline.conf',
    label: fr`Pipeline Logstash`,
    placeholder: fr`Collez ici un pipeline Logstash : input { kafka { … } } filter { … } output { kafka { … } }`,
    empty: fr`Aucun pipeline à traduire`,
    emptyHint: fr`Collez un pipeline Logstash à gauche ou déposez des fichiers .conf.`,
    error: fr`Vérifiez l’équilibre des accolades et la syntaxe des blocs input, filter et output.`,
    zip: 'passerelle-vector.zip',
    copy: 'Configuration'
  },
  ingest: {
    file: 'pipeline.yml',
    label: fr`Pipeline d’ingestion Elasticsearch`,
    placeholder: fr`Collez ici un pipeline d’ingestion : processors: [ { set: { field: …, value: … } } ], en YAML ou en JSON, ou la requête PUT _ingest/pipeline de la console Kibana.`,
    empty: fr`Aucun pipeline d’ingestion à traduire`,
    emptyHint: fr`Collez un pipeline d’ingestion à gauche ou déposez des fichiers .yml ou .json.`,
    error: fr`Vérifiez l’indentation du YAML (ou les accolades du JSON) et la liste processors.`,
    zip: 'passerelle-ingest.zip',
    copy: 'Configuration'
  },
  logs: {
    file: 'journal.log',
    label: fr`Échantillon de journal`,
    placeholder: fr`Collez ici quelques lignes d’un journal : accès nginx ou Apache, Java, Python, Go, Kafka, ClickHouse, Nomad, Vault, syslog, journald, JSON ou logfmt. Plus les lignes sont variées, plus le pipeline est juste.`,
    empty: fr`Aucune ligne à analyser`,
    emptyHint: fr`Collez des lignes de journal à gauche ou déposez des fichiers .log.`,
    error: fr`Vérifiez les options : convention, fuseau (nom IANA, par exemple Europe/Paris) et format imposé.`,
    zip: 'passerelle-log-vector.zip',
    copy: 'VRL',
    score: fr`des événements reconnus`,
    ok: [fr`reconnu`, fr`reconnus`]
  }
}));
let downloads = null;

function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.h);
  toast.h = setTimeout(() => t.classList.remove('show'), ms);
}
async function copyText(text, what) {
  let ok = false;
  try {
    await navigator.clipboard.writeText(text);
    ok = true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    ta.remove();
  }
  toast(
    ok
      ? fr`${what} copié${/configuration|requête/i.test(what) ? 'e' : ''} dans le presse-papiers`
      : fr`La copie a été bloquée par le navigateur : sélectionnez le texte à la main.`
  );
}
async function saveFile(filename, data) {
  if (!downloads) {
    toast(fr`Téléchargement indisponible dans cette vue : utilisez la copie.`);
    return;
  }
  try {
    await downloads.save({ filename, data });
    toast(fr`${filename} prêt`);
  } catch {
    toast(fr`Le téléchargement n’a pas abouti. Utilisez la copie.`);
  }
}

/* ---------- Traductions ---------- */
// Pastille d’un fichier : la couleur de son verdict (moteur, base.js)
function statusOf(r) {
  if (!r || r.empty) return 'ok';
  return { ready: 'ok', review: 'warn' }[verdictOf(r)] || 'err';
}
function translate(kind, file) {
  if (!file) return { empty: true };
  try {
    if (kind === 'ingest') {
      if (!file.text.trim()) return { empty: true };
      const pname = f =>
        String(f.name)
          .replace(/^.*[\\/]/, '')
          .replace(/\.(ya?ml|json|txt)$/i, '') || 'pipeline';
      const mine = { name: pname(file), text: file.text };
      // Les autres fichiers ouverts servent aux processeurs pipeline : le pipeline appelé est traduit en place
      const others = S.ingest.files
        .filter(f => f !== file && f.text.trim())
        .map(f => ({ name: pname(f), text: f.text }));
      const all = others.length ? translateIngest([mine, ...others], cfg) : null;
      if (all && !all.error && all.pipelines.some(p => p.name === mine.name)) return all;
      return translateIngest([mine], cfg);
    }
    if (kind === 'logs') return logToVRL(file.text, cfg, Object.assign({ name: file.name }, S.logs.opts));
    return kind === 'dsl' ? translateDSL(file.text, cfg, { index: S.dsl.index }) : translateLogstash(file.text, cfg);
  } catch (e) {
    return { error: fr`Erreur interne du traducteur : ${e.message}` };
  }
}
function run(kind, pulse) {
  const st = S[kind];
  const f = st.files[st.active];
  // AI help : les propositions acceptées se réappliquent à chaque traduction, tant que l’empreinte du trou correspond
  const r = AIH.mod ? AIH.mod.patch(kind, translate(kind, f)) : translate(kind, f);
  const changed =
    !st.res || JSON.stringify(st.res.sql || st.res.yaml || st.res.error) !== JSON.stringify(r.sql || r.yaml || r.error);
  st.res = r;
  if (f) f.status = statusOf(r);
  render(kind);
  if (pulse && changed && !r.error && !r.empty) pulseSeam(kind);
}
const debounced = {};
function runSoon(kind) {
  clearTimeout(debounced[kind]);
  debounced[kind] = setTimeout(() => run(kind, true), 180);
}
function pulseSeam(kind) {
  // Le banc Kibana n’est plus une vue : il vit dans « Autres sources », sous #kb
  const seam = $('.seam', kind === 'kibana' ? $('#kb') : benchRoot(kind));
  seam.classList.remove('run');
  void seam.offsetWidth;
  seam.classList.add('run');
}

/* ---------- Rendu des vues de traduction ---------- */
const TABS = lazy(() => ({
  dsl: [
    ['sql', 'SQL'],
    ['notes', fr`Remarques`],
    ['anatomy', fr`Lecture`],
    ['validate', fr`Valider`]
  ],
  ls: [
    ['config', 'Configuration'],
    ['flow', fr`Topologie`],
    ['notes', fr`Remarques`],
    ['validate', fr`Valider`]
  ],
  ingest: [
    ['config', 'Configuration'],
    ['flow', fr`Topologie`],
    ['notes', fr`Remarques`],
    ['validate', fr`Valider`]
  ],
  logs: [
    ['vrl', 'VRL'],
    ['fields', fr`Champs`],
    ['preview', fr`Aperçu`],
    ['config', 'Configuration'],
    ['notes', fr`Remarques`],
    ['validate', fr`Valider`]
  ]
}));
function render(kind) {
  const view = benchRoot(kind);
  const st = S[kind];
  const r = st.res || { empty: true };
  // fichiers
  const files = $('[data-role="files"]', view);
  files.hidden = st.files.length < 2;
  files.innerHTML = st.files.map((f, i) => fileChip(f, i, st.active)).join('');
  $('[data-role="fname"]', view).textContent = st.files[st.active] ? st.files[st.active].name : '';
  if (kind === 'dsl') {
    const table = r.table || cfg.clickhouse.default_table || '';
    $('[data-role="table"]', view).textContent = table;
    const known = knownColumns(table);
    $('[data-role="schema"]', view).innerHTML = known.all
      ? `<span>${fr`${known.all} colonne${known.all > 1 ? 's' : ''} connue${known.all > 1 ? 's' : ''}`}</span>${known.own ? `<button class="icon-btn" type="button" data-act="map-drop" title="${fr`Oublier ce mapping`}" aria-label="${fr`Oublier ce mapping`}">×</button>` : ''}`
      : `<button class="btn quiet small" type="button" data-act="map-open">${fr`Ajouter le mapping`}</button>`;
  }
  // verdict
  const v = $('[data-role="verdict"]', view);
  if (r.empty) {
    v.hidden = true;
  } else if (r.error) {
    v.hidden = false;
    v.innerHTML = `<div class="verdict-top"><span class="verdict-chip v-unrecognized"><i></i>${verdictLabel('unrecognized')}</span>${aihBtn(r.holes, kind, true)}</div><p class="sentence error">${esc(r.error)}</p>`;
  } else {
    v.hidden = false;
    const { ok, approx, ko } = r.stats;
    const verdict = verdictOf(r);
    // Le verdict, puis sa raison. Le compte des éléments vient en petit : « 97 % » à côté de « À vérifier » ne disait rien
    const okWord = BENCH[kind].ok || [fr`élément traduit`, fr`éléments traduits`];
    const count = (n, words, cls) => (n ? `<span><i class="c-${cls}"></i>${n} ${words[n > 1 ? 1 : 0]}</span>` : '');
    const byAI = r.aihAccepted ? fr`, dont ${r.aihAccepted} par AI help` : '';
    v.innerHTML = `<div class="verdict-top"><span class="verdict-chip v-${verdict}"><i></i>${verdictLabel(verdict)}</span>
      <span class="counts">${BENCH[kind].score ? `<span>${fr`${coverage(r.stats).percent} % ${BENCH[kind].score}`}</span>` : ''}${count(ok, okWord, 'ok')}${count(approx, [fr`à vérifier${byAI}`, fr`à vérifier${byAI}`], 'approx')}${count(ko, [fr`à reprendre`, fr`à reprendre`], 'ko')}</span>${aihBtn(r.holes, kind)}</div>
      ${whyHTML(verdict, r.notes, kind)}${kind === 'dsl' ? mappingHTML() : ''}
      <p class="sentence">${esc(r.sentence || '')}</p>`;
  }
  // onglets
  const tabs = $('[data-role="tabs"]', view);
  tabs.hidden = !!(r.empty || r.error);
  // La pastille compte ce qui demande une action, pas les conseils
  const actions = actionsOf(r.notes);
  const nErr = actions.filter(n => n.level === 'err').length;
  tabs.innerHTML = TABS[kind]
    .map(
      ([id, label]) =>
        `<button class="tab" role="tab" type="button" data-tab="${id}" aria-selected="${st.tab === id}">${label}${id === 'notes' && actions.length ? `<span class="badge ${nErr ? 'err' : ''}">${actions.length}</span>` : ''}</button>`
    )
    .join('');
  // corps
  const out = $('[data-role="out"]', view);
  const foot = $('.out-foot', view);
  foot.hidden = !!(r.empty || r.error);
  if (r.empty) {
    out.innerHTML = emptyState(kind);
    return;
  }
  if (r.error) {
    out.innerHTML = `<div class="empty">${fr`<strong>La saisie n’est pas encore analysable</strong>`}<span>${esc(BENCH[kind].error)}</span></div>`;
    return;
  }
  const tab = st.tab;
  if (tab === 'sql')
    out.innerHTML = r.statements
      .map(
        (s, i) =>
          `<div class="stmt"><div class="stmt-head"><span>${esc(s.title)}</span><button class="icon-btn" type="button" data-copy-stmt="${i}" title="${fr`Copier cette requête`}" aria-label="${fr`Copier cette requête`}">${ICON_COPY}</button></div><pre class="code">${holeLines(hl(s.sql + ';', 'sql'), r.holes)}</pre></div>`
      )
      .join('');
  else if (tab === 'config')
    out.innerHTML = `<div class="stmt"><div class="stmt-head"><span>vector.${cfg.vector.format}</span><div class="seg" role="group" aria-label="Format">${['yaml', 'toml'].map(f => `<button type="button" data-format="${f}" aria-pressed="${cfg.vector.format === f}">${f.toUpperCase()}</button>`).join('')}</div></div><pre class="code">${holeLines(hl(r[cfg.vector.format], cfg.vector.format), r.holes)}</pre></div>`;
  else if (tab === 'notes') out.innerHTML = notesHTML(r.notes);
  else if (tab === 'vrl')
    out.innerHTML = `<div class="stmt"><div class="stmt-head"><span>${esc(r.transform)}.vrl</span><button class="icon-btn" type="button" data-copy-raw="${esc(r.vrl)}" title="${fr`Copier le VRL`}" aria-label="${fr`Copier le VRL`}">${ICON_COPY}</button></div><pre class="code">${hl(r.vrl, 'vrl')}</pre></div>`;
  else if (tab === 'fields') out.innerHTML = logFieldsHTML(r);
  else if (tab === 'preview') out.innerHTML = logPreviewHTML(r);
  else if (tab === 'anatomy') out.innerHTML = anatomyHTML(r);
  else if (tab === 'validate')
    out.innerHTML = kind === 'dsl' ? validateDSL(r) : kind === 'logs' ? validateLogs(r) : validateLS(r, kind);
  else if (tab === 'flow') {
    out.innerHTML = flowHTML(r.graph);
    requestAnimationFrame(() => drawEdges(out, r.graph));
  }
}
// Ce qui empêche un résultat de partir tel quel, le plus grave d’abord
const actionsOf = notes =>
  (notes || [])
    .filter(n => n.level === 'err' || n.level === 'warn')
    .sort((x, y) => (x.level === 'err' ? 0 : 1) - (y.level === 'err' ? 0 : 1));
const WHY_SHOWN = 3;
// Première phrase d’une remarque, pour dire en une ligne ce que son titre nomme
const firstSentence = s =>
  (/^[\s\S]*?[.:!?](?=\s|$)/.exec(String(s || '')) || [String(s || '')])[0].replace(/ ?:$/, '.');
function whyHTML(verdict, notes, kind) {
  const list = actionsOf(notes);
  if (verdict === 'ready') return `<p class="why-ok">${fr`Traduction directe, sans approximation.`}</p>`;
  if (!list.length) return '';
  const item = n => {
    const why = n.where && n.where.length ? n.where.slice(0, 2).join(', ') : firstSentence(n.detail);
    return `<li class="${n.level}"><button type="button" data-tab="notes" title="${fr`Lire la remarque`}">${esc(n.title)}</button>${n.id === 'SCHEMA_MISSING' && kind === 'dsl' ? `<button class="btn small" type="button" data-act="map-open">${fr`Ajouter le mapping`}</button>` : why ? `<small>${esc(why)}</small>` : ''}</li>`;
  };
  const left = list.length - WHY_SHOWN;
  return `<ul class="why">${list.slice(0, WHY_SHOWN).map(item).join('')}${left > 0 ? `<li><button type="button" data-tab="notes">${fr`${left} autre${left > 1 ? 's' : ''}`}</button></li>` : ''}</ul>`;
}

/* ---------- Le mapping de l’index, ajouté depuis Requêtes ---------- */
// Colonnes connues de la table visée : son profil (tables), ou les types donnés pour toutes les tables
function knownColumns(table) {
  const profile = (cfg.clickhouse.tables || {})[table];
  const own = Object.keys((profile && profile.columns) || {}).length;
  return { own, all: own || Object.keys(cfg.clickhouse.columns || {}).length };
}
function mappingHTML() {
  const m = S.dsl.mapping;
  if (!m) return '';
  const cmd = `GET ${S.dsl.index || 'logs-*'}/_mapping`;
  return `<form class="map-add" data-role="map-add"><p>${fr`Dans Kibana, Dev Tools, lancez <code>${esc(cmd)}</code>`} <button class="icon-btn" type="button" data-copy-raw="${esc(cmd)}" title="${fr`Copier`}" aria-label="${fr`Copier la commande`}">${ICON_COPY}</button> ${fr`et collez la réponse ici. Elle reste dans votre navigateur.`}</p>
    <textarea rows="3" spellcheck="false" aria-label="${fr`Mapping de l’index`}" placeholder='{ "logs-000001": { "mappings": { "properties": { … } } } }'>${esc(m.text.length > 20000 ? '' : m.text)}</textarea>
    ${m.error ? `<p class="bad" role="alert">${esc(m.error)}</p>` : ''}
    <div><button class="btn primary" type="submit">${fr`Appliquer`}</button><button class="btn" type="button" data-act="map-file">${fr`Ouvrir un fichier`}</button><button class="btn quiet" type="button" data-act="map-close">${fr`Annuler`}</button></div></form>`;
}
function openMapping() {
  S.dsl.mapping = { text: '', error: '' };
  render('dsl');
  $('#view-dsl .map-add textarea').focus();
}
// Le mapping décrit les colonnes de la table que la requête lit, quel que soit le nom de l’index qui l’a rendu
function applyMapping(text) {
  const st = S.dsl;
  const table = (st.res && st.res.table) || cfg.clickhouse.default_table;
  const r = text.trim() ? schemaFromElastic(schemaText(text), cfg, { table }) : { empty: true };
  const made = !r.error && !r.empty && r.profiles.clickhouse && Object.values(r.profiles.clickhouse.tables || {})[0];
  if (!made || !Object.keys(made.columns || {}).length) {
    st.mapping = {
      text,
      error: r.error
        ? fr`Mapping illisible : ${r.error}`
        : fr`Aucun champ trouvé. La réponse attendue contient "mappings" et "properties".`
    };
    render('dsl');
    return;
  }
  st.mapping = null;
  const next = clone(cfg);
  next.clickhouse.tables = Object.assign({}, next.clickhouse.tables, { [table]: made });
  store.set(CFG_KEY, next);
  useConfig(next);
  const n = Object.keys(made.columns).length;
  toast(fr`${table} : ${n} colonne${n > 1 ? 's' : ''} connue${n > 1 ? 's' : ''}`);
}
function dropMapping() {
  const table = (S.dsl.res && S.dsl.res.table) || cfg.clickhouse.default_table;
  const next = clone(cfg);
  delete next.clickhouse.tables[table];
  store.set(CFG_KEY, next);
  useConfig(next);
}
function setupMapping() {
  const view = $('#view-dsl');
  const file = $('[data-role="map-file"]', view);
  view.addEventListener('click', e => {
    const b = e.target.closest('[data-act^="map-"]');
    if (!b) return;
    if (b.dataset.act === 'map-open') openMapping();
    else if (b.dataset.act === 'map-file') file.click();
    else if (b.dataset.act === 'map-drop') dropMapping();
    else if (b.dataset.act === 'map-close') {
      S.dsl.mapping = null;
      render('dsl');
    }
  });
  view.addEventListener('submit', e => {
    if (!e.target.matches('.map-add')) return;
    e.preventDefault();
    applyMapping($('textarea', e.target).value);
  });
  // Une réponse collée en entier s’applique aussitôt
  view.addEventListener('paste', e => {
    if (!e.target.closest('.map-add')) return;
    e.stopPropagation();
    const t = (e.clipboardData && e.clipboardData.getData('text')) || '';
    if (!/"(?:mappings|properties)"/.test(t)) return;
    e.preventDefault();
    applyMapping(t);
  });
  file.addEventListener('change', async () => {
    const [f] = await readFiles(file.files);
    file.value = '';
    if (f) applyMapping(f.text);
  });
}
function emptyState(kind) {
  const ex = examplesOf(kind);
  return `<div class="empty"><strong>${BENCH[kind].empty}</strong>
    <span>${BENCH[kind].emptyHint}</span>
    <div class="row">${ex.map((e, i) => `<button class="btn" type="button" data-load-example="${i}">${esc(e.title)}</button>`).join('')}</div></div>`;
}
const LEVEL = lazy(() => ({
  err: fr`À reprendre`,
  warn: fr`À vérifier`,
  opt: fr`Optimisation`,
  info: fr`Information`
}));
const noteItem = n =>
  `<li class="note ${n.level}"><span class="note-kind">${LEVEL[n.level]}</span><h2>${esc(n.title)}</h2>${n.detail ? `<p>${esc(n.detail)}</p>` : ''}${n.where && n.where.length ? `<p class="kb-where">${n.where.length > 1 || /›/.test(n.where[0]) || !/\d/.test(n.where[0]) ? fr`Concerne : ` : ''}${esc(n.where.join(fr` ; `))}</p>` : ''}${n.code ? `<pre class="code boxed">${hl(n.code, /^(ALTER|--|PARTITION)/.test(n.code) ? 'sql' : 'vrl')}</pre>` : ''}</li>`;
// Ce qui demande une action d’abord ; informations et conseils repliés, sauf s’il n’y a qu’eux
function notesHTML(notes) {
  if (!notes.length)
    return `<div class="empty">${fr`<strong>Aucune remarque</strong>`}<span>${fr`Traduction directe, sans approximation.`}</span></div>`;
  const todo = actionsOf(notes);
  const rest = notes.filter(n => !todo.includes(n));
  const list = l => `<ul class="notes">${l.map(noteItem).join('')}</ul>`;
  if (!todo.length) return `<p class="notes-none">${fr`Rien à vérifier. Pour information :`}</p>${list(rest)}`;
  return `${list(todo)}${rest.length ? `<details class="notes-more"><summary>${fr`${rest.length} information${rest.length > 1 ? 's' : ''} et conseil${rest.length > 1 ? 's' : ''}`}</summary>${list(rest)}</details>` : ''}`;
}
function anatomyHTML(r) {
  const h = r.human;
  const rows = [
    [fr`Table ClickHouse`, [r.table + (r.matched ? ` (index ${r.matched})` : '')]],
    [fr`Période`, h.period ? [h.period] : []],
    [fr`Filtres`, h.filters],
    [fr`Exclusions`, h.excludes],
    [fr`Recherche de texte`, h.text],
    [fr`Regroupements`, h.groups],
    [fr`Mesures`, h.metrics],
    [fr`Documents renvoyés`, h.hits ? [h.hits] : []],
    [fr`Champs calculés`, h.runtime]
  ].filter(([, v]) => v && v.length);
  return `<dl class="anatomy">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v.map(x => `<span class="chip">${esc(x)}</span>`).join('')}</dd>`).join('')}</dl>`;
}
function validateDSL(r) {
  const ep = (cfg.clickhouse.endpoint || 'https://clickhouse:8443').replace(/\/+$/, '');
  const first = r.statements[0];
  const cmd = fr`# 1. Contrôle syntaxique hors ligne, sans connexion
clickhouse format --multiquery < requete.sql

# 2. Plan d’exécution et index réellement utilisés, sur une base de recette
curl -sS -u "$CLICKHOUSE_USER:$CLICKHOUSE_PASSWORD" \\
  "${ep}/?database=${cfg.clickhouse.database || 'default'}" \\
  --data-binary @- <<'SQL'
EXPLAIN indexes = 1
${first.sql}
SQL`;
  return `<div class="prose"><p>${fr`Vérifiez chaque requête contre un ClickHouse de recette avant la mise en service. La sortie d’EXPLAIN indique les parts et granules écartés par la clé de tri et les index de saut.`}</p>
    <pre class="code boxed">${hl(cmd, 'bash')}</pre>
    <p>${r.statements.length > 1 ? fr`La commande porte sur la première des ${r.statements.length} requêtes ; répétez-la pour les suivantes.` : fr`Comparez ensuite quelques résultats avec Elasticsearch sur la même période : c’est le meilleur test de non-régression.`}</p></div>`;
}
function validateLS(r, kind) {
  const f = `vector.${cfg.vector.format}`;
  // Vector 0.57 et suivants ne remplacent ${VAR} (et $$) qu’avec cette option, que demande l’en-tête du fichier
  const interp = /^# Vector 0\.57 .*--dangerously-allow-env-var-interpolation/m.test(r.yaml || '');
  const env = (r.env || [])
    .map(e => `${e}=…`)
    .concat(interp ? ['VECTOR_DANGEROUSLY_ALLOW_ENV_VAR_INTERPOLATION=true'] : [])
    .join(' ');
  // La table geoip lit sa base MaxMind au démarrage : sans le fichier, Vector refuse le VRL (error[E401])
  const mmdb =
    r.config && r.config.enrichment_tables && r.config.enrichment_tables.geoip && r.config.enrichment_tables.geoip.path;
  const base = mmdb ? mmdb.split('/').pop() : '';
  const cmd = fr`# 1. Contrôle complet : syntaxe, topologie et compilation du VRL
#    (--no-environment ne compile pas le VRL : préférez --skip-healthchecks)${mmdb ? fr`\n#    La base geoip doit exister à ${mmdb}` : ''}
${env ? env + ' ' : ''}vector validate --skip-healthchecks ${f}

# 2. Rejouer une étape sur un événement réel extrait du topic source
vector vrl --input evenement.json --program etape.vrl --print-object

${kind === 'ingest' ? fr`# 3. Lancer : Elastic Agent ou Beats envoient leurs documents au port 5044 (sortie Logstash)` : fr`# 3. Lancer en parallèle de Logstash (mode shadow conseillé dans la configuration)`}
docker run --rm -v "$PWD/${f}:/etc/vector/vector.${cfg.vector.format}:ro" \\
  ${mmdb ? `-v "$PWD/${base}:${mmdb}:ro" \\\n  ` : ''}${(r.env || []).map(e => `-e ${e} `).join('')}${interp ? '-e VECTOR_DANGEROUSLY_ALLOW_ENV_VAR_INTERPOLATION=true ' : ''}timberio/vector:0.59.0-debian --config /etc/vector/vector.${cfg.vector.format}`;
  return `<div class="prose"><p>${fr`Cette configuration a été générée pour Vector 0.59 et suit ses règles de typage VRL : chaque appel faillible est traité explicitement.`}</p>
    <pre class="code boxed">${hl(cmd, 'bash')}</pre>
    <p>${fr`L’archive téléchargée contient aussi un squelette de test unitaire, exécutable avec vector test, à compléter avec un message réel.`}</p></div>`;
}
/* ---------- Log vers Vector : champs, aperçu, validation ---------- */
// Le type d’un champ, une valeur du moteur. « tableau » a deux sens : ici, une liste de valeurs, pas une table
const logType = t => (t === 'tableau' && lang() === 'en' ? 'array' : tr(t));
function logFieldsHTML(r) {
  if (!r.fields.length)
    return `<div class="empty">${fr`<strong>Aucun champ</strong>`}<span>${fr`Aucune ligne n’est reconnue : le pipeline garde le message tel quel.`}</span></div>`;
  const n = r.events.filter(e => e.recognized).length;
  const rows = r.fields
    .map(
      f =>
        `<tr><td>${logFieldName(f.name)}</td><td>${esc(logType(f.type))}</td><td class="ex">${esc(typeof f.example === 'string' ? f.example : JSON.stringify(f.example))}</td><td class="n">${f.count}/${n}</td></tr>`
    )
    .join('');
  return `<div class="prose md"><p>${fr`Les champs que le pipeline écrit, nommés selon ${r.convention === 'otel' ? fr`les conventions sémantiques d’OpenTelemetry (attributs et ressources à clés pointées, comme LogAttributes et ResourceAttributes de ClickStack)` : fr`ECS (Elastic Common Schema), en objets imbriqués`}. L’exemple est la valeur lue dans la première ligne qui porte le champ.`}</p><div class="tw"><table><thead><tr><th>${fr`Champ`}</th><th>Type</th><th>${fr`Exemple`}</th><th class="n">${fr`Événements`}</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
}
// attributes["http.request.method"] s’affiche http.request.method, avec sa nature (attribut, ressource)
function logFieldName(name) {
  const m = /^(attributes|resources)\["(.*)"\]$/.exec(name);
  return m
    ? `<code>${esc(m[2])}</code> <small class="kind">${m[1] === 'attributes' ? fr`attribut` : fr`ressource`}</small>`
    : `<code>${esc(name)}</code>`;
}
function logPreviewHTML(r) {
  const shown = r.events.slice(0, 20);
  return `<div class="prose md"><p>${fr`Ce que Vector produira pour ${shown.length < r.events.length ? fr`les ${shown.length} premiers des ${r.events.length} événements` : r.events.length > 1 ? fr`les ${r.events.length} événements` : fr`l’événement`} de l’échantillon. Les tests unitaires de la configuration vérifient ces valeurs dans Vector (vector test).`}</p>${shown
    .map(
      (e, i) =>
        `<div class="stmt"><div class="stmt-head"><span><span class="verdict-chip v-${e.recognized ? 'ready' : 'review'}"><i></i>${e.recognized ? 'reconnu' : fr`non reconnu`}</span>${fr`Événement ${i + 1}`}</span></div><pre class="code wrap">${hl(e.text, 'log')}</pre><pre class="code wrap">${hl(e.preview, 'json')}</pre></div>`
    )
    .join('')}</div>`;
}
function validateLogs(r) {
  const f = `vector.${cfg.vector.format}`;
  const cmd = fr`# 1. Rejouer l’échantillon : les tests unitaires du fichier vérifient chaque champ (sans source ni réseau)
vector test ${f}

# 2. Essayer le VRL seul sur des événements, une ligne JSON { "message": "…" } par événement
vector vrl --input evenements.ndjson --program ${r.transform}.vrl --print-object

# 3. Lancer sur le fichier : ${r.multiline ? fr`la source file regroupe les traces de pile (multiline)` : fr`chaque ligne de l’entrée standard est un événement`}
${
  r.multiline
    ? `mkdir -p /var/lib/vector && cp journal.log echantillon.log
vector --config ${f}`
    : `vector --config ${f} < journal.log`
}

# 4. Dans un conteneur
docker run --rm -i -v "$PWD/${f}:/etc/vector/${f}:ro" \\
  timberio/vector:0.59.0-debian test /etc/vector/${f}`;
  return `<div class="prose"><p>${fr`Le VRL suit les règles de typage de Vector 0.59 : chaque appel faillible est traité, une ligne d’un autre format passe sans être perdue, marquée ${r.convention === 'otel' ? fr`par l’attribut log.parse.error` : fr`par l’étiquette _vrl_parse_failure`}.`}</p>
    <pre class="code boxed">${hl(cmd, 'bash')}</pre>
    <p>${fr`L’archive téléchargée contient la configuration, le programme VRL, l’échantillon et ses événements au format attendu par vector vrl. En production, remplacez la source « journaux » (file, kafka, journald, opentelemetry…) et la sortie « sortie ».`}</p></div>`;
}
const KIND_LABEL = n =>
  n.kind === 'source'
    ? fr`Source ${n.type === 'kafka' ? 'Kafka' : n.type}`
    : n.kind === 'sink'
      ? fr`Destination ${n.type === 'kafka' ? 'Kafka' : n.type}`
      : n.type === 'route'
        ? fr`Aiguillage`
        : fr`Étape VRL`;
function flowHTML(g) {
  const incoming = {};
  g.edges.forEach(([a, b]) => (incoming[b] = incoming[b] || []).push(a));
  const lvl = {};
  const lv = id => {
    if (lvl[id] !== undefined) return lvl[id];
    lvl[id] = 0;
    const ins = incoming[id] || [];
    lvl[id] = ins.length ? Math.max(...ins.map(lv)) + 1 : 0;
    return lvl[id];
  };
  g.nodes.forEach(n => lv(n.id));
  const rows = [];
  g.nodes.forEach(n => (rows[lvl[n.id]] = rows[lvl[n.id]] || []).push(n));
  return `<div class="flow"><svg class="edges" aria-hidden="true"></svg>${rows.map(row => `<div class="flow-row">${row.map(n => `<div class="node ${n.kind}${n.todo ? ' todo' : ''}" data-node="${esc(n.id)}"><small>${KIND_LABEL(n)}</small><b>${esc(n.label || n.id)}</b>${n.todo ? `<span>${fr`contient un filtre à reprendre`}</span>` : n.drop ? `<span>${fr`peut écarter des événements`}</span>` : n.detail ? `<span>${esc(n.detail)}</span>` : ''}</div>`).join('')}</div>`).join('')}</div>`;
}
function drawEdges(out, g) {
  const flow = $('.flow', out);
  if (!flow) return;
  const svg = $('svg.edges', flow);
  const box = flow.getBoundingClientRect();
  const pos = id => {
    const el = flow.querySelector(`[data-node="${CSS.escape(id)}"]`);
    if (!el) return null;
    const b = el.getBoundingClientRect();
    return { x: b.left - box.left + b.width / 2, top: b.top - box.top, bottom: b.bottom - box.top };
  };
  svg.setAttribute('viewBox', `0 0 ${box.width} ${box.height}`);
  svg.innerHTML = g.edges
    .map(([a, b]) => {
      const p = pos(a),
        q = pos(b);
      if (!p || !q) return '';
      const y1 = p.bottom,
        y2 = q.top,
        dy = Math.max(12, (y2 - y1) / 2);
      return `<path d="M${p.x} ${y1} C${p.x} ${y1 + dy} ${q.x} ${y2 - dy} ${q.x} ${y2}"/>`;
    })
    .join('');
}

/* ---------- Exports ---------- */
const base = name =>
  String(name)
    .replace(/\.[^.]+$/, '')
    .replace(/[^\w.-]+/g, '_') || fr`fichier`;
function notesMD(title, list) {
  return list
    .map(
      ({ name, r }) =>
        `## ${name}\n\n${r.error ? fr`Erreur : ${r.error}\n` : r.notes.length ? r.notes.map(n => `- **${LEVEL[n.level]}** — ${n.title}${n.detail ? fr` : ${n.detail}` : ''}${n.code ? `\n\n\`\`\`\n${n.code}\n\`\`\`` : ''}`).join('\n') : fr`Traduction directe, aucune remarque.`}\n`
    )
    .join('\n')
    .replace(/^/, `# ${title}\n\n`);
}
// Les fichiers de l’archive d’un banc, pour les fichiers donnés (le banc entier, ou ceux d’un lot)
function kindFiles(kind, list) {
  const results = list.map(f => ({ name: f.name, r: translate(kind, f) })).filter(x => !x.r.empty);
  const files = [];
  if (kind === 'logs') {
    const fmt = cfg.vector.format;
    results.forEach(({ name, r }) => {
      if (r.error) return;
      const b = base(name);
      files.push({ name: `vector/${b}.${fmt}`, content: r[fmt] });
      files.push({ name: `vrl/${r.transform}.vrl`, content: r.vrl });
      files.push({ name: `echantillons/${b}.log`, content: r.events.map(e => e.text).join('\n') + '\n' });
      files.push({
        name: `echantillons/${b}.ndjson`,
        content: r.events.map(e => JSON.stringify({ message: e.text })).join('\n') + '\n'
      });
    });
    files.push({ name: 'NOTES.md', content: notesMD(fr`Remarques : journaux vers pipelines VRL`, results) });
    return files;
  }
  if (kind === 'dsl') {
    results.forEach(({ name, r }) => {
      if (!r.error)
        files.push({
          name: `sql/${base(name)}.sql`,
          content: fr`-- Traduit par Passerelle depuis ${name}\n-- Table ClickHouse : ${r.table}\n\n${r.sql}\n`
        });
    });
    files.push({ name: 'NOTES.md', content: notesMD(fr`Remarques de traduction DSL vers SQL`, results) });
  } else {
    const fmt = cfg.vector.format;
    results.forEach(({ name, r }) => {
      if (r.error) return;
      files.push({ name: `vector/${base(name)}.${fmt}`, content: r[fmt] });
      const tnames = Object.keys(r.config.transforms || {});
      const first = tnames.find(t => !/_init$/.test(t)) || tnames[0];
      const last = r.lastTransform || tnames[tnames.length - 1];
      if (first && kind === 'ls')
        files.push({
          name: `tests/${base(name)}.test.yaml`,
          content: `${fr`# Test unitaire : vector test vector/${base(name)}.${fmt} tests/${base(name)}.test.yaml\n# Remplacez le message par un événement réel du topic source.\ntests:\n  - name: '${base(name)} : événement de référence'\n    inputs:\n      - insert_at: ${first}\n        type: log\n        log_fields:\n          message: '`}${fr`<message réel>`}'\n    outputs:\n      - extract_from: ${last}\n        conditions:\n          - type: vrl\n            source: |\n              assert!(exists(."@timestamp"))\n`
        });
    });
    files.push({
      name: 'NOTES.md',
      content: notesMD(
        kind === 'ingest'
          ? fr`Remarques de traduction des pipelines d’ingestion vers Vector`
          : fr`Remarques de traduction Logstash vers Vector`,
        results
      )
    });
  }
  files.push({ name: 'passerelle.yaml', content: configToYAML(cfg) });
  return files;
}
function exportKind(kind) {
  saveFile(BENCH[kind].zip, makeZip(kindFiles(kind, S[kind].files)));
}

/* ---------- Fichiers et glisser-déposer ---------- */
/*
 * Tout fichier apporté à la page (déposé, choisi un à un ou par dossier) est lu ici, dans les bornes du moteur
 * (batch.js) : nombre, taille, texte seulement, dossiers cachés et de dépendances écartés. Il est traduit dans le
 * navigateur : rien ne part vers le service ni vers un modèle, et rien n’est gardé dans le stockage du navigateur.
 */
const readAs = (f, how) =>
  new Promise(res => {
    const reader = new FileReader();
    reader.onload = () => res(reader.result);
    reader.onerror = () => res(null);
    if (how === 'text') reader.readAsText(f);
    else reader.readAsArrayBuffer(f.slice(0, 8192));
  });
/*
 * Lit des fichiers dans les bornes. items : des File, ou des { file, path } (path : chemin relatif dans un dossier).
 * Rend { files: [{ name, text }], refused: [{ name, reason }] }.
 */
async function takeFiles(items, folder) {
  const files = [];
  const refused = [];
  let total = 0;
  for (const it of [...items]) {
    const file = it.file || it;
    const name = it.path || file.webkitRelativePath || file.name;
    // La raison est une fonction : elle se relit si la langue change
    let reason = null;
    if (files.length >= BATCH_LIMITS.files) reason = () => fr`au-delà de ${BATCH_LIMITS.files} fichiers`;
    else if (batchSkip(name, file.size, folder)) reason = () => batchSkip(name, file.size, folder);
    else if (total + file.size > BATCH_LIMITS.totalBytes)
      reason = () => fr`au-delà de ${Math.round(BATCH_LIMITS.totalBytes / 1048576)} Mio pour l’ensemble`;
    if (!reason) {
      const head = await readAs(file, 'head');
      if (!head || batchBinary(new Uint8Array(head))) reason = () => fr`binaire : seuls les fichiers texte sont lus`;
    }
    const text = reason ? null : await readAs(file, 'text');
    if (!reason && typeof text !== 'string') reason = () => fr`illisible`;
    if (reason)
      refused.push({
        name,
        get reason() {
          return reason();
        }
      });
    else {
      total += file.size;
      files.push({ name, text });
    }
  }
  return { files, refused };
}
// Les fichiers écartés, dits en un message (le nom passe par textContent)
function sayRefused(refused) {
  if (!refused.length) return;
  const r = refused[0];
  toast(
    refused.length === 1
      ? fr`${r.name} écarté : ${r.reason}.`
      : fr`${refused.length} fichiers écartés, dont ${r.name} : ${r.reason}.`,
    6500
  );
}
// Lecture pour les boutons « Ouvrir des fichiers » des sections : les mêmes bornes
async function readFiles(list) {
  const { files, refused } = await takeFiles(list, false);
  sayRefused(refused);
  return files;
}
function addFiles(kind, files) {
  const st = S[kind];
  if (st.files.length === 1 && (st.files[0].example || !st.files[0].text.trim())) st.files = [];
  files.forEach(f => st.files.push({ name: f.name, text: f.text }));
  st.active = st.files.length - files.length;
  st.files.forEach(f => {
    if (!f.status) f.status = statusOf(translate(kind, f));
  });
  st.ed.value = st.files[st.active].text;
  run(kind, true);
}
// Destination d’un contenu reconnu (moteur, intentSniff) : la section qui le lit
const SNIFF_KIND = {
  dsl: 'dsl',
  logs: 'logs',
  'ingest-ls': 'ls',
  'ingest-es': 'ingest',
  kibana: 'kibana',
  grafana: 'grafana',
  watcher: 'watcher',
  schema: 'schema',
  analyzers: 'analyzers'
};
// Chaque fichier va où son contenu le désigne : export Kibana, tableau Grafana, pipeline d’ingestion, pipeline Logstash, requête DSL
function fileKind(f) {
  const grafana = /"panels"\s*:|"rows"\s*:/.test(f.text) && /"(?:datasource|targets)"/.test(f.text);
  // Un export Kibana (.ndjson, ou une première ligne qui est un objet sauvegardé ou une règle de détection)
  // va à l’outil Kibana de la vue « autres sources », d’où qu’il soit déposé
  const firstLine = (/^\s*(\{.*)$/m.exec(f.text) || [])[1] || '';
  const savedObject =
    /"attributes"\s*:/.test(firstLine) && /"type"\s*:\s*"/.test(firstLine) && /"id"\s*:/.test(firstLine);
  const detectionRule = /"rule_id"\s*:/.test(firstLine) && /"(?:severity|risk_score)"\s*:/.test(firstLine);
  // Un journal (.log), ou tout fichier texte déposé dans « Log vers Vector », va à l’analyse de journaux
  if (
    !savedObject &&
    !detectionRule &&
    (/\.(log|out)$/i.test(f.name) || (S.view === 'logs' && !/\.(conf|cfg|ya?ml)$/i.test(f.name)))
  )
    return 'logs';
  if (/\.ndjson$/i.test(f.name) || savedObject || detectionRule) return 'kibana';
  // Des watches (console, export _query/watches, définition) vont à l’outil Watcher, d’où qu’elles soient déposées
  if (
    /^[ \t]*(?:PUT|POST)[ \t]+\/?_watcher\/watch\//m.test(f.text) ||
    /"watches"\s*:\s*\[/.test(f.text) ||
    (/"trigger"\s*:/.test(f.text) && /"input"\s*:/.test(f.text) && /"(?:condition|actions)"\s*:/.test(f.text))
  )
    return 'watcher';
  // Dans la vue « autres sources », un fichier .json ou .txt va à l’outil choisi (schéma, analyseurs), sauf un tableau Grafana reconnu ;
  // l’outil Kibana ne lit que les exports reconnus plus haut : tout autre fichier va où son contenu l’envoie
  if (S.view === 'tools' && !TOOLS[S.tools.tool].bench && /\.(json|txt|es)$/i.test(f.name) && !grafana) return 'tools';
  if (/\.(conf|cfg|logstash)$/i.test(f.name)) return 'ls';
  if (grafana) return 'grafana';
  if (/^\s*[{[]?\s*"?(?:processors|description)"?\s*:/m.test(f.text) && /"?processors"?\s*:/.test(f.text))
    return 'ingest';
  if (/\.ya?ml$/i.test(f.name)) return 'ingest';
  if (S.view === 'ingest' && S.ingestTool === 'ls' && !/\.json$/i.test(f.name)) return 'ls';
  // Sinon, ce que le contenu désigne (mappings, analyseurs, journal sans extension .log…), une requête par défaut
  const s = intentSniff(f.text);
  return (s && SNIFF_KIND[s.id]) || 'dsl';
}
const isConfigFile = f => /passerelle.*\.(ya?ml|json)$/i.test(f.name);
function handleFiles(files) {
  const cfgFile = files.find(f => isConfigFile(f) || (S.view === 'config' && /\.(ya?ml|json)$/i.test(f.name)));
  if (cfgFile) {
    importConfig(cfgFile);
    return;
  }
  const groups = {};
  files.forEach(f => {
    const k = fileKind(f);
    (groups[k] = groups[k] || []).push(f);
  });
  let last = null;
  for (const [k, list] of Object.entries(groups)) {
    if (k === 'tools') {
      S.tools.texts[S.tools.tool] = list[0].text;
      S.tools.ed.value = list[0].text;
      runTool();
      last = 'tools';
    } else if (k === 'kibana') {
      addKibanaFiles(list);
      S.tools.tool = 'kibana';
      last = 'tools';
    } else if (TOOLS[k]) {
      S.tools.tool = k;
      S.tools.texts[k] = list[0].text;
      S.tools.ed && (S.tools.ed.value = list[0].text);
      runTool();
      last = 'tools';
    } else {
      // Les deux traducteurs de pipelines vivent dans « Ingestion » : le dépôt ouvre celui que désigne le contenu
      if (k === 'ls' || k === 'ingest') {
        S.ingestTool = k;
        store.set('ingest-tool', k);
      }
      addFiles(k, list);
      last = k === 'ls' ? 'ingest' : k;
    }
  }
  if (last) show(last);
  toast(fr`${files.length} fichier${files.length > 1 ? 's' : ''} ajouté${files.length > 1 ? 's' : ''}`);
}
/*
 * Des fichiers lus : un dossier, ou des fichiers de plusieurs sections, forment un lot (une synthèse, une archive) ;
 * sinon, ils s’ouvrent dans leur section.
 */
function routeFiles(files, refused, folder) {
  if (!files.length) {
    if (refused.length) sayRefused(refused);
    else toast(fr`Aucun fichier lu.`);
    return;
  }
  const kinds = new Set(files.filter(f => !isConfigFile(f)).map(fileKind));
  if (folder || kinds.size > 1) {
    openLot(files, refused);
    return;
  }
  sayRefused(refused);
  handleFiles(files);
}
async function bringFiles(items, folder) {
  const { files, refused } = await takeFiles(items, folder);
  routeFiles(files, refused, folder);
}
/*
 * Un dépôt : des fichiers, ou un dossier parcouru dans la limite de profondeur et de nombre. Les entrées se lisent
 * pendant l’événement ; le parcours, ensuite.
 */
function handleDrop(dt) {
  const entries = [...(dt.items || [])]
    .map(i => (i.kind === 'file' && i.webkitGetAsEntry ? i.webkitGetAsEntry() : null))
    .filter(Boolean);
  const plain = [...dt.files];
  if (!entries.some(e => e.isDirectory)) {
    bringFiles(plain, false);
    return;
  }
  const items = [];
  const walk = async (entry, depth) => {
    if (items.length > BATCH_LIMITS.files || depth > BATCH_LIMITS.depth) return;
    if (entry.isFile) {
      const file = await new Promise(res => entry.file(res, () => res(null)));
      if (file) items.push({ file, path: entry.fullPath.replace(/^\/+/, '') });
    } else if (entry.isDirectory && !(depth > 0 && batchSkipDir(entry.name))) {
      const reader = entry.createReader();
      for (;;) {
        const batch = await new Promise(res => reader.readEntries(res, () => res([])));
        if (!batch.length) break;
        for (const e of batch) await walk(e, depth + 1);
      }
    }
  };
  (async () => {
    for (const e of entries) await walk(e, 0);
    bringFiles(items, true);
  })();
}
/*
 * Coller n’importe où (hors d’un champ, où le collage reste celui du champ) : un contenu reconnu s’ouvre dans sa
 * section, traduit ; un contenu non reconnu n’est ni ouvert ni gardé. Seul un Ctrl+V de l’utilisateur lit le
 * presse-papiers.
 */
document.addEventListener('paste', e => {
  const t = e.target;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable) return;
  const text = (e.clipboardData && e.clipboardData.getData('text')) || '';
  if (!text.trim()) return;
  e.preventDefault();
  if (text.length > BATCH_LIMITS.pasteBytes) {
    toast(fr`Contenu trop volumineux pour un collage : déposez plutôt le fichier.`, 5000);
    return;
  }
  const s = intentSniff(text);
  if (!s) {
    toast(
      fr`Contenu non reconnu : rien n’a été ouvert. Déposez le fichier, ou collez-le dans l’éditeur d’une section.`,
      6000
    );
    return;
  }
  askGo(s.id, { text });
});
let dragDepth = 0;
const hasFiles = e => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
// La zone de dépôt de la vue ouverte : dans « Autres sources », celle du banc affiché (Kibana ou générique) ; sur
// l’accueil, la carte de dépôt
const dropPane = () => $$(`#view-${S.view} .pane-in, #view-${S.view} .home-drop`).find(p => !p.closest('[hidden]'));
window.addEventListener('dragenter', e => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth++;
  const pane = dropPane();
  if (pane) pane.classList.add('dragging');
});
window.addEventListener('dragover', e => {
  if (hasFiles(e)) e.preventDefault();
});
window.addEventListener('dragleave', e => {
  if (!hasFiles(e)) return;
  dragDepth--;
  if (dragDepth <= 0) $$('.dragging').forEach(x => x.classList.remove('dragging'));
});
window.addEventListener('drop', e => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  $$('.dragging').forEach(x => x.classList.remove('dragging'));
  handleDrop(e.dataTransfer);
});

/* ---------- Configuration ---------- */
// Trois réglages changent vraiment le SQL : la table, le schéma, le fuseau. Le reste est replié.
const CFG_FORM = lazy(() => [
  {
    essential: true,
    title: fr`L’essentiel`,
    intro: fr`La table, ses colonnes et le fuseau : ce qui change le SQL. Le mapping s’ajoute aussi depuis Requêtes.`,
    fields: [
      ['clickhouse.default_table', fr`Table par défaut`, 'text'],
      ['clickhouse.time_field', fr`Colonne temporelle`, 'text', fr`Tri par défaut des documents.`],
      [
        'clickhouse.timezone',
        fr`Fuseau du serveur`,
        'text',
        fr`UTC si le serveur et les colonnes de date sont en UTC. Vide : le SQL précise « UTC » dans chaque calcul de date, comme le fait Elasticsearch.`
      ]
    ],
    maps: [
      [
        'clickhouse.index_mapping',
        fr`Index ou motif Elasticsearch`,
        fr`Table ClickHouse`,
        fr`Correspondance index → table`
      ],
      [
        'clickhouse.columns',
        fr`Colonne ClickHouse`,
        fr`Type, par exemple Nullable(String)`,
        fr`Types des colonnes : champs facultatifs (Nullable), multivalués (Array), entiers et dates`
      ]
    ]
  },
  {
    title: 'ClickHouse',
    intro: fr`Connexion, écriture par Vector et forme du SQL généré.`,
    fields: [
      ['clickhouse.endpoint', fr`Endpoint HTTP(S)`, 'text', fr`Port 8443 en TLS, 8123 en clair.`],
      ['clickhouse.database', fr`Base de données`, 'text'],
      ['clickhouse.user', fr`Utilisateur`, 'text', fr`Une variable \${…} est résolue au déploiement.`],
      ['clickhouse.password', fr`Mot de passe`, 'text', fr`Jamais en clair : gardez \${CLICKHOUSE_PASSWORD}.`],
      [
        'clickhouse.sink_user',
        fr`Utilisateur d’écriture (sortie Vector)`,
        'text',
        fr`Compte qui a INSERT, pour vector.elasticsearch_output: clickhouse. Vide : l’utilisateur ci-dessus.`
      ],
      ['clickhouse.sink_password', fr`Mot de passe d’écriture`, 'text', fr`Gardez \${CLICKHOUSE_SINK_PASSWORD}.`],
      ['clickhouse.cluster', fr`Cluster (optionnel)`, 'text', fr`Pour cibler des tables Distributed.`],
      [
        'clickhouse.composite_mode',
        fr`Agrégations composite`,
        'select',
        fr`page : une requête par page, avec curseur. stream : une seule requête sans pagination, à lire en flux.`,
        ['page', 'stream']
      ],
      [
        'clickhouse.text_match',
        fr`Recherche plein texte`,
        'select',
        fr`tokens : hasToken seul pour un mot simple, lisible et indexable. strict : chaque mot est vérifié par une expression régulière, pour le découpage exact d’Elasticsearch.`,
        ['tokens', 'strict']
      ],
      [
        'clickhouse.lists.threshold',
        fr`Seuil des listes nommées`,
        'text',
        fr`Au-delà de ce nombre de valeurs, une liste (terms, should…) quitte le SQL pour une table. 0 : jamais.`
      ],
      ['clickhouse.lists.table', fr`Table des listes`, 'text', fr`Vide : passerelle_lists dans la base de données.`],
      [
        'clickhouse.text_fields',
        fr`Champs plein texte`,
        'list',
        fr`Séparés par des virgules. Recherche par tokens (hasToken).`
      ]
    ],
    maps: [['clickhouse.field_mapping', fr`Champ Elasticsearch`, fr`Colonne ClickHouse`, fr`Renommage des champs`]],
    toggles: [
      [
        'clickhouse.empty_as_missing',
        fr`Chaîne vide = champ absent`,
        fr`Dans une colonne String non Nullable, une chaîne vide représente un champ absent : exists devient colonne != '' et les regroupements l’ignorent.`
      ]
    ]
  },
  {
    title: 'Kafka',
    intro: fr`Laissez un champ vide pour reprendre la valeur écrite dans le pipeline Logstash. Renseigné, il s’impose à tous les pipelines traduits.`,
    fields: [
      ['kafka.bootstrap_servers', fr`Bootstrap servers`, 'text', fr`hôte:port, séparés par des virgules.`],
      [
        'kafka.security_protocol',
        fr`Protocole de sécurité`,
        'select',
        '',
        ['', 'PLAINTEXT', 'SSL', 'SASL_PLAINTEXT', 'SASL_SSL']
      ],
      ['kafka.sasl_mechanism', fr`Mécanisme SASL`, 'select', '', ['PLAIN', 'SCRAM-SHA-256', 'SCRAM-SHA-512']],
      ['kafka.ca_file', fr`Certificat d’autorité (PEM)`, 'text'],
      ['kafka.username', fr`Utilisateur SASL`, 'text'],
      ['kafka.password', fr`Mot de passe SASL`, 'text', fr`Gardez \${KAFKA_PASSWORD}.`],
      ['kafka.consumer_group', fr`Groupe de consommateurs`, 'text', fr`Nom du consumer group lu par Vector.`],
      ['kafka.input_topics', fr`Topics d’entrée`, 'list', fr`Séparés par des virgules ; ^regex accepté.`],
      ['kafka.output_topic', fr`Topic de sortie`, 'text', fr`Appliqué quand le pipeline n’a qu’une sortie Kafka.`]
    ]
  },
  {
    title: 'Vector',
    intro: fr`Options de génération des configurations.`,
    toggles: [
      [
        'vector.log_namespace',
        fr`Isoler les métadonnées Kafka`,
        fr`Topic, offset et clé restent hors de la charge utile : les messages écrits sont identiques à ceux de Logstash.`
      ],
      [
        'vector.logstash_compat',
        fr`Compatibilité Logstash`,
        fr`Ajoute @timestamp et @version et reproduit le format de date de Logstash, pour ne rien changer côté consommateurs.`
      ],
      [
        'vector.acknowledgements',
        fr`Accusés de réception de bout en bout`,
        fr`L’offset Kafka n’est validé qu’une fois l’événement écrit dans le topic de sortie.`
      ],
      [
        'vector.shadow_mode',
        fr`Mode shadow`,
        fr`Suffixe -shadow sur le groupe et les topics de sortie : Vector tourne à côté de Logstash sans lui prendre de partitions, le temps de comparer.`
      ]
    ],
    fields: [
      ['vector.format', fr`Format de sortie`, 'select', '', ['yaml', 'toml']],
      [
        'vector.ecs_compatibility',
        fr`Compatibilité ECS`,
        'select',
        fr`v8 : comme Logstash 8 et suivants ([event][original], noms ECS des motifs grok, cibles de fingerprint et translate). disabled : pipelines d’avant ECS. Un réglage ecs_compatibility écrit dans le pipeline l’emporte.`,
        ['v8', 'disabled']
      ]
    ]
  },
  {
    id: 'aih',
    title: 'AI help',
    intro: fr`Un modèle propose ce que le moteur n’a pas su traduire, Passerelle juge la proposition avant que vous ne l’acceptiez. Le service de modèle est joint par passerelle serve, jamais par cette page. mTLS, en-têtes, proxy, profils, routes et masquage se règlent dans passerelle.yaml.`,
    toggles: [
      [
        'ai_help.enabled',
        fr`Activer AI help`,
        fr`Chaque onglet de traduction propose AI help dès qu’un élément est à reprendre.`
      ]
    ],
    fields: [
      [
        'ai_help.endpoint',
        'Endpoint',
        'text',
        fr`https:// pour un service distant ; http://127.0.0.1:11434 pour un modèle local (tests).`
      ],
      [
        'ai_help.api',
        fr`Protocole`,
        'select',
        fr`openai : vLLM, llama.cpp, LM Studio, LiteLLM. ollama : son API.`,
        ['openai', 'ollama']
      ],
      ['ai_help.model', fr`Modèle`, 'text', fr`Le nom exact attendu par le service.`],
      ['ai_help.model_token', fr`Jeton`, 'secret', fr`Jamais en clair : une variable \${…} ou un fichier.`],
      ['ai_help.tls.ca_file', fr`Autorité de certification`, 'text', fr`PEM de l’autorité privée du service.`],
      ['ai_help.context', fr`Fenêtre de contexte`, 'number', fr`En jetons.`],
      ['ai_help.timeout', fr`Délai par appel`, 'number', fr`En secondes.`],
      ['ai_help.concurrency', fr`Appels simultanés`, 'number'],
      ['ai_help.tokens_per_day', fr`Budget de jetons par jour`, 'number', fr`0 : sans limite.`],
      [
        'ai_help.data.literals',
        fr`Valeurs des requêtes envoyées`,
        'select',
        fr`Masquées : remplacées par des paramètres, remises après contrôle.`,
        [
          ['mask', fr`masquées`],
          ['keep', fr`telles quelles`]
        ]
      ],
      [
        'ai_help.auto',
        fr`Proposer automatiquement`,
        'select',
        '',
        [
          ['never', fr`jamais`],
          ['on-open', fr`à l’ouverture du panneau`],
          ['always', fr`dès qu’un blocage apparaît`]
        ]
      ],
      [
        'ai_help.apply',
        fr`Appliquer automatiquement`,
        'select',
        '',
        [
          ['manual', fr`jamais : un clic par proposition`],
          ['confirmed', fr`les propositions confirmées par le banc`]
        ]
      ]
    ]
  }
]);
const getPath = (o, p) => p.split('.').reduce((a, k) => (a ? a[k] : undefined), o);
const setPath = (o, p, v) => {
  const ks = p.split('.');
  const last = ks.pop();
  ks.reduce((a, k) => (a[k] = a[k] || {}), o)[last] = v;
};
// Sections avancées ouvertes : gardées quand le formulaire est redessiné
const CFG_OPEN = new Set();
function renderConfigForm() {
  $('#cfg-form').innerHTML = CFG_FORM.map(
    sec => `${sec.essential ? '<section class="form-section">' : `<details class="form-section"${sec.id ? ` id="cfg-${sec.id}"` : ''}${CFG_OPEN.has(sec.title) ? ' open' : ''} data-section="${sec.title}"><summary>`}<h2>${sec.title}</h2>${sec.essential ? '' : '</summary>'}<p>${sec.intro}</p>
    ${sec.toggles ? `<div class="toggles">${sec.toggles.map(([p, t, d]) => `<label class="toggle"><input type="checkbox" data-path="${p}" ${getPath(cfg, p) ? 'checked' : ''}><div><b>${t}</b><span>${d}</span></div></label>`).join('')}</div>` : ''}
    <div class="fields">${sec.fields
      .map(([p, label, type, help, opts]) => {
        const val = getPath(cfg, p);
        const id = 'f-' + p.replace(/\W/g, '-');
        const input =
          type === 'select'
            ? `<select id="${id}" data-path="${p}">${opts
                .map(o => (Array.isArray(o) ? o : [o, o || fr`repris du pipeline`]))
                .map(([o, l]) => `<option value="${o}" ${o === val ? 'selected' : ''}>${l}</option>`)
                .join('')}</select>`
            : `<input id="${id}" data-path="${p}" data-type="${type}" value="${esc(type === 'list' ? (val || []).join(', ') : type === 'secret' ? val || cfg.ai_help.model_token_file || '' : val === undefined ? '' : val)}" spellcheck="false" ${type === 'number' ? 'inputmode="numeric"' : ''} placeholder="${p.startsWith('kafka.') ? fr`repris du pipeline` : type === 'secret' ? '${PASSERELLE_MODEL_TOKEN}' : ''}">`;
        return `<div class="field ${type === 'list' && p.includes('topics') ? 'wide' : ''}"><label for="${id}">${label}</label>${input}${help ? `<span class="help">${esc(help)}</span>` : ''}</div>`;
      })
      .join('')}</div>
    ${(sec.maps || [])
      .map(
        ([p, a, b, t]) =>
          `<div class="field wide"><span>${t}</span><div class="map-rows" data-map="${p}">${Object.entries(
            getPath(cfg, p) || {}
          )
            .map(([k, v]) => mapRow(k, v, a, b))
            .join(
              ''
            )}</div><button class="btn quiet" type="button" data-add-map="${p}" data-a="${a}" data-b="${b}" style="justify-self:start">${p === 'clickhouse.columns' ? fr`Ajouter une colonne` : fr`Ajouter une correspondance`}</button></div>`
      )
      .join('')}
    ${sec.id === 'aih' ? aihConfigRow() : ''}
  ${sec.essential ? `</section><h2 class="cfg-more">${fr`Avancé`}</h2>` : '</details>'}`
  ).join('');
  renderConfigPreview();
}
// AI help, section de configuration : « Tester la connexion » (mode servi) charge le module, qui affiche le diagnostic
// du service ; la page ne joint jamais le modèle elle-même
const aihConfigRow = () =>
  SERVER_CFG
    ? `<div class="aih-testrow"><button class="btn" type="button" data-act="aih-test">${fr`Tester la connexion`}</button><small data-role="aih-said">${fr`Le diagnostic est celui du service : sa configuration, pas celle de cette page.`}</small></div><pre class="aih-diag" data-role="aih-diag" hidden></pre>`
    : `<p class="help">${fr`Fichier HTML autonome : AI help passe par le service (passerelle serve). Configurez ici la section ai_help à exporter.`}</p>`;
// Déplie une section des réglages et y mène
function openSection(id) {
  const sec = $(`#cfg-${id}`);
  if (!sec) return;
  sec.open = true;
  sec.scrollIntoView({ block: 'start' });
}
const mapRow = (k, v, a, b) =>
  `<div class="map-row"><input value="${esc(k)}" aria-label="${a}" placeholder="${a}" spellcheck="false"><span class="arrow" aria-hidden="true">→</span><input value="${esc(v)}" aria-label="${b}" placeholder="${b}" spellcheck="false"><button class="icon-btn" type="button" data-del-map aria-label="${fr`Supprimer la correspondance`}">×</button></div>`;
function readMaps() {
  $$('[data-map]').forEach(box => {
    const o = {};
    $$('.map-row', box).forEach(row => {
      const [k, v] = $$('input', row).map(i => i.value.trim());
      if (k) o[k] = v;
    });
    setPath(cfg, box.dataset.map, o);
  });
}
function renderConfigPreview() {
  $('#cfg-preview').innerHTML = hl(configToYAML(cfg), 'yaml');
  renderEnv();
}
function renderEnv() {
  $('#index-list').innerHTML = Object.keys(cfg.clickhouse.index_mapping || {})
    .map(k2 => `<option value="${esc(k2)}">`)
    .join('');
}
function configChanged() {
  store.set(CFG_KEY, cfg);
  renderConfigPreview();
  clearTimeout(configChanged.h);
  configChanged.h = setTimeout(() => {
    run('dsl');
    run('ls');
    run('ingest');
    run('logs');
    runKibana();
  }, 250);
}
// Service à jeton : la page arrive sans sa configuration, qui se charge par l’API. Le jeton n’est gardé nulle part.
function setupConfigLock() {
  const form = $('#cfg-lock');
  form.hidden = !(SERVER_EL && SERVER_EL.dataset.locked);
  $('[data-act="cfg-lock-close"]', form).addEventListener('click', () => (form.hidden = true));
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const field = $('input', form);
    const token = field.value.trim();
    if (!token) return field.focus();
    try {
      const r = await fetch('/v1/config', { headers: { authorization: `Bearer ${token}` } });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
      BASE_CFG = mergeConfig(DEFAULT_CONFIG, j);
      form.hidden = true;
      useConfig(mergeConfig(BASE_CFG, {}));
      toast(fr`Configuration du service chargée`);
    } catch (err) {
      toast(fr`Configuration non chargée : ${err.message}`, 5000);
      field.select();
    }
  });
}
// Configuration en vigueur dans l’onglet, sans l’enregistrer dans le navigateur
function useConfig(next) {
  cfg = next;
  renderConfigForm();
  for (const k of ['dsl', 'ls', 'ingest', 'logs']) run(k);
  runKibana();
}
function importConfig(f) {
  try {
    const parsed = /\.json$/i.test(f.name) ? JSON.parse(f.text) : parseYAMLConfig(f.text);
    const ai = parsed.ai_help;
    // Un jeton en clair d’un fichier importé n’est jamais gardé : seulement une référence ${VARIABLE}
    if (ai && ai.model_token && !/^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/.test(ai.model_token)) ai.model_token = '';
    cfg = mergeConfig(DEFAULT_CONFIG, {
      clickhouse: parsed.clickhouse,
      kafka: parsed.kafka,
      vector: parsed.vector,
      ai_help: ai
    });
    store.set(CFG_KEY, cfg);
    renderConfigForm();
    run('dsl');
    run('ls');
    run('ingest');
    run('logs');
    runKibana();
    toast(fr`Configuration importée depuis ${f.name}`);
  } catch (e) {
    toast(fr`${f.name} n’est pas lisible : ${e.message}`);
  }
}

/* ---------- Vues documentaires ---------- */
// API et architecture : une seule entrée « Docs », un sélecteur pour passer de l’une à l’autre
const docSeg = cur =>
  `<div class="head-actions"><div class="seg" role="group" aria-label="Documentation">${[
    ['api', fr`API et IaC`],
    ['arch', 'Architecture']
  ]
    .map(([v, l]) => `<button type="button" data-doc="${v}" aria-pressed="${v === cur}">${l}</button>`)
    .join('')}</div></div>`;
function renderAPI() {
  const ch = (cfg.clickhouse.endpoint || '').replace(/\/+$/, '');
  $('#view-api').innerHTML =
    `<header class="view-head"><div><h1>${fr`API et infrastructure as code`}</h1></div>${docSeg('api')}</header>
  <div class="doc">
    <section><h2>${fr`Contrat d’API`}</h2><p>${fr`Service sans état, protégé par des jetons à portée. Les réponses reprennent exactement ce qu’affiche l’interface : SQL ou configuration, remarques et taux de couverture.`}</p>
      <div class="endpoints">${[
        [
          'POST',
          '/v1/translate/dsl?index=logs-*',
          fr`Traduit une requête DSL (JSON brut ou format console Kibana). Renvoie verdict, sql, statements, parameters, notes et coverage.`
        ],
        [
          'POST',
          '/v1/translate/logstash?format=yaml',
          fr`Traduit un pipeline .conf. Renvoie le verdict, la configuration Vector, la topologie et les remarques.`
        ],
        [
          'POST',
          '/v1/translate/logstash/pipelines',
          fr`Traduit tout un parc de pipelines : pipelines.yml (ou { pipelines, files }) devient une seule configuration Vector, les sorties pipeline { send_to } reliées entre elles.`
        ],
        [
          'POST',
          '/v1/translate/ingest?format=yaml',
          fr`Traduit des pipelines d’ingestion Elasticsearch (YAML, JSON ou requête PUT _ingest/pipeline, ou { files }) en VRL, avec verdict par pipeline.`
        ],
        [
          'POST',
          '/v1/translate/log?convention=otel&timezone=UTC',
          fr`Lit quelques lignes d’un journal, reconnaît leur format et renvoie le VRL, la configuration Vector et ses tests unitaires, les champs et les événements prédits. convention : otel ou ecs ; log_format : imposer un format.`
        ],
        [
          'POST',
          '/v1/inventory/kibana?format=json',
          fr`Inventaire d’un export Kibana (.ndjson) : objets, requêtes traduites, verdict par objet. Formats json, md, html, csv.`
        ],
        [
          'POST',
          '/v1/translate/watcher?format=json',
          `${fr`Traduit des watches Elasticsearch (export _query/watches, GET _watcher/watch/`}<id> ${fr`ou console) : requête SQL, décision de la condition, planification et actions à recréer, verdict par watch. Formats json, md, html, csv.`}`
        ],
        [
          'POST',
          '/v1/translate/grafana?format=md',
          fr`Convertit un tableau de bord Grafana de la source Elasticsearch au plugin ClickHouse. Sans format, renvoie le tableau converti et son rapport.`
        ],
        [
          'POST',
          '/v1/schema/ddl?preset=otel&format=sql',
          fr`CREATE TABLE ClickHouse déduit d’un mapping ou d’un modèle d’index (ou { files }). Sans format, renvoie verdict, sql, profils par table et remarques.`
        ],
        [
          'POST',
          '/v1/schema/analyzers?text=…&field=…',
          fr`Plan ClickHouse des analyseurs personnalisés d’un mapping : colonne de mots, index, requêtes, et aperçu des mots pour le texte donné. format=md pour le rapport.`
        ],
        [
          'POST',
          '/v1/validate/sql',
          fr`Vérifie les tables lues (EXPLAIN AST), puis exécute EXPLAIN indexes = 1 sur le ClickHouse de recette et renvoie le plan. Paramètres : param_nom=… dans l’adresse.`
        ],
        ['POST', '/v1/validate/vector', fr`Compile la configuration et son VRL avec vector validate.`],
        ['GET', '/v1/config', fr`Configuration active, secrets masqués.`],
        ['GET', '/metrics', fr`Compteurs et durées au format Prometheus (portée metrics).`],
        ['GET', '/healthz', fr`État du service et sa version, sans jeton.`]
      ]
        .map(
          ([vb, p, d]) => `<div class="endpoint"><span class="verb">${vb}</span><code>${esc(p)}</code><p>${d}</p></div>`
        )
        .join('')}</div></section>
    <section><h2>${fr`Traduire depuis un script`}</h2>${codeCard(
      'curl',
      `curl -sS -X POST "https://passerelle.internal/v1/translate/dsl?index=logs-*" \\
  -H "Authorization: Bearer $PASSERELLE_TOKEN" \\
  -H "Content-Type: application/json" \\
  --data-binary @requetes/erreurs_5xx.json | jq -r .sql > sql/erreurs_5xx.sql

curl -sS -X POST "https://passerelle.internal/v1/translate/logstash?format=${cfg.vector.format}" \\
  -H "Authorization: Bearer $PASSERELLE_TOKEN" \\
  --data-binary @pipelines/nginx.conf | jq -r .config > vector/nginx.${cfg.vector.format}`,
      'bash'
    )}</section>
    <section><h2>${fr`CLI pour les dépôts Git`}</h2><p>${fr`La CLI lit passerelle.yaml, traduit des dossiers entiers et échoue si une traduction contient un élément à reprendre : les régressions sont bloquées avant la fusion.`}</p>${codeCard(
      'CLI',
      fr`passerelle dsl2sql requetes/ --config passerelle.yaml --out build/sql --fail-on todo
passerelle ls2vector pipelines/ --config passerelle.yaml --format ${cfg.vector.format} --out build/vector --fail-on todo
passerelle ingest ingest_pipelines/ --config passerelle.yaml --out build/ingest --fail-on todo
passerelle log2vector journaux/ --convention otel --timezone Europe/Paris --out build/journaux --fail-on todo
passerelle kibana export.ndjson --config passerelle.yaml --format md --out build/kibana
passerelle grafana tableaux/ --config passerelle.yaml --out build/grafana
passerelle watcher watches.json --config passerelle.yaml --out build/watcher
passerelle watcher pull --config passerelle.yaml --out build/watcher
passerelle schema ddl modeles/ --config passerelle.yaml --out build/schema
passerelle schema analyzers modeles/catalogue.txt --text "Les téléviseurs d’été" --out build/analyseurs`,
      'bash'
    )}</section>
    <section><h2>${fr`Chaîne d’intégration continue`}</h2><p>${fr`Exemple GitLab CI : traduction, validation avec les vrais moteurs, puis déploiement de la configuration Vector par ConfigMap, repris par Argo CD.`}</p>${codeCard(
      '.gitlab-ci.yml',
      fr`stages: [traduire, valider, deployer]

traduire:
  stage: traduire
  image: registry.internal/passerelle:1.11 # l’image du dépôt (Dockerfile)
  script:
    - passerelle dsl2sql requetes/ --config passerelle.yaml --out build/sql --fail-on todo
    - passerelle ls2vector pipelines/ --config passerelle.yaml --out build/vector --fail-on todo
  artifacts:
    paths: [build/]

valider_vector:
  stage: valider
  image: timberio/vector:0.59.0-debian
  script:
    - mkdir -p /var/lib/vector
    - for f in build/vector/*.${cfg.vector.format}; do vector validate --skip-healthchecks "$f"; done

valider_sql:
  stage: valider
  image: clickhouse/clickhouse-server:26.9
  script:
    - for f in build/sql/*.sql; do clickhouse format --multiquery < "$f" > /dev/null; done

deployer:
  stage: deployer
  when: manual
  script:
    - kubectl create configmap vector-pipelines --from-file=build/vector/ --dry-run=client -o yaml > gitops/vector-pipelines.yaml
    - git -C gitops commit -am "Pipelines Vector $CI_COMMIT_SHORT_SHA" && git -C gitops push`,
      'yaml'
    )}</section>
    <section><h2>${fr`Configuration de référence`}</h2><p>${fr`Endpoint ClickHouse actuel : ${esc(ch || fr`non renseigné`)}. Kafka : ${esc(cfg.kafka.bootstrap_servers || fr`repris des pipelines`)}. Modifiez ces valeurs dans Réglages ; les exemples ci-dessus suivent.`}</p></section>
  </div>`;
}
function codeCard(title, code, lang) {
  return `<div class="codecard"><div class="stmt-head"><span>${esc(title)}</span><button class="icon-btn" type="button" data-copy-raw="${esc(code)}" aria-label="${fr`Copier`}">${ICON_COPY}</button></div><pre class="code">${hl(code, lang)}</pre></div>`;
}
function renderArch() {
  const L = (name, sub, boxes, note) =>
    `<div class="layer"><div class="layer-name">${name}<small>${sub}</small></div><div class="boxes">${boxes.map(([b, s, core]) => `<div class="box${core ? ' core' : ''}"><b>${b}</b><span>${s}</span></div>`).join('')}</div>${note ? `<div class="layer-note">${note}</div>` : ''}</div>`;
  $('#view-arch').innerHTML = `<header class="view-head"><div><h1>Architecture</h1></div>${docSeg('arch')}</header>
  <div class="doc">
    <section class="layers">
      ${L(fr`Entrées`, fr`qui soumet`, [
        [fr`Interface web`, fr`Glisser-déposer, lecture en langage clair, revue des remarques.`],
        ['API REST', fr`Intégration aux outils existants, traductions à la demande.`],
        [fr`Dépôt Git`, fr`Requêtes, pipelines et passerelle.yaml versionnés ensemble.`]
      ])}
      ${L(
        fr`Moteur`,
        fr`bibliothèque JavaScript`,
        [
          [fr`Analyseurs`, fr`DSL, Lucene, Painless, grammaire Logstash.`, 1],
          [fr`Règles de traduction`, fr`Types des colonnes, champs absents, tableaux, fuseaux.`, 1],
          [fr`Générateurs`, fr`SQL ClickHouse optimisé, Vector et VRL typé.`, 1]
        ],
        fr`Le même code tourne dans le navigateur, l’API et la CLI : un résultat identique partout.`
      )}
      ${L('Validation', fr`avant déploiement`, [
        [fr`ClickHouse de recette`, fr`EXPLAIN AST, puis EXPLAIN indexes = 1.`],
        [fr`Vector CLI`, fr`vector validate compile le VRL ; vector test rejoue des événements.`],
        [
          fr`passerelle verify`,
          fr`Vos requêtes et vos pipelines rejoués sur les deux moteurs, en lecture seule, résultats comparés.`
        ]
      ])}
      ${L(fr`Exécution`, 'production', [
        ['ClickHouse', fr`MergeTree partitionné par jour, index de tokens pour le texte.`],
        [fr`Vector sur Kubernetes`, fr`Configuration en ConfigMap, déployée par Argo CD.`],
        ['Kafka', fr`Topics source et destination inchangés pour les consommateurs.`]
      ])}
    </section>
    <section><h2>${fr`Bascule sans interruption`}</h2><p>${fr`Kafka rend la migration réversible à chaque étape : Logstash et Vector peuvent lire les mêmes topics avec des groupes de consommateurs distincts.`}</p>
      <ol class="steps">
        <li>${fr`<b>Traduire</b>`}<span>${fr`Requêtes et pipelines passent dans Passerelle ; les éléments à reprendre sont traités en revue de code.`}</span></li>
        <li>${fr`<b>Valider</b>`}<span>${fr`La CI compile chaque configuration Vector et vérifie chaque requête SQL.`}</span></li>
        <li><b>${fr`Lancer en shadow`}</b><span>${fr`Vector lit avec son propre groupe et écrit dans des topics suffixés -shadow.`}</span></li>
        <li><b>${fr`Comparer`}</b><span>${fr`Les messages de Logstash et de Vector sont comparés champ à champ sur plusieurs jours.`}</span></li>
        <li><b>${fr`Basculer`}</b><span>${fr`Vector reprend le groupe et les topics de production ; Logstash reste prêt à redémarrer.`}</span></li>
        <li>${fr`<b>Décommissionner</b>`}<span>${fr`Logstash et les index Elasticsearch concernés sont arrêtés après la période d’observation.`}</span></li>
      </ol></section>
    <section><h2>${fr`Choix techniques`}</h2>
      <div class="table-wrap"><table class="stack"><thead><tr><th>${fr`Domaine`}</th><th>${fr`Choix`}</th><th>${fr`Pourquoi`}</th></tr></thead><tbody>
        <tr><td>${fr`Interface`}</td><td>${fr`Une page autonome, sans cadriciel`}</td><td>${fr`Elle s’ouvre depuis un fichier, hors ligne ; ce que vous y déposez ne quitte pas le navigateur.`}</td></tr>
        <tr><td>${fr`Moteur`}</td><td>${fr`Modules JavaScript purs, sans dépendance`}</td><td>${fr`Le même code pour la page, l’API et la ligne de commande.`}</td></tr>
        <tr><td>Service</td><td>${fr`Node.js 24 et ses seuls modules : binaire autonome, image conteneur ou chart Helm`}</td><td>${fr`Rien à installer à côté, peu à mettre à jour.`}</td></tr>
        <tr><td>${fr`Preuve`}</td><td>${fr`Bancs rejoués par la CI : Elasticsearch 7.17, 8.19 et 9.5 contre ClickHouse, Logstash contre Vector`}</td><td>${fr`« Prête » veut dire « même résultat », pas « ça compile ».`}</td></tr>
        <tr><td>${fr`Exploitation`}</td><td>${fr`Métriques Prometheus, traces OpenTelemetry, journal d’audit`}</td><td>${fr`Chaque traduction servie est comptée et attribuée à un jeton.`}</td></tr>
        <tr><td>${fr`Sécurité`}</td><td>${fr`Jetons à portée, identité transmise par un proxy de confiance, secrets en variables d’environnement`}</td><td>${fr`Aucun mot de passe dans les fichiers générés.`}</td></tr>
      </tbody></table></div></section>
  </div>`;
}

/* ---------- Accès au clavier et aux lecteurs d’écran ---------- */
/*
 * Après chaque rendu : l’onglet choisi désigne son panneau, et une zone qui défile entre dans l’ordre de tabulation, sans
 * quoi son contenu caché est hors d’atteinte au clavier. Une zone qui tient en entier n’ajoute pas d’arrêt.
 */
const SCROLLS = 'pre.code, .out-body, .tw, .table-wrap, .bd-table';
function linkRegions() {
  $$('[role="tablist"]').forEach((list, n) => {
    const panel = list.parentElement.querySelector('[data-role="out"]');
    const tabs = $$('[role="tab"]', list);
    if (!panel || !tabs.length) return;
    panel.id = panel.id || `panneau-${n}`;
    for (const t of tabs) {
      const on = t.getAttribute('aria-selected') === 'true';
      t.id = `onglet-${n}-${t.dataset.tab}`;
      t.tabIndex = on ? 0 : -1;
      if (on) {
        t.setAttribute('aria-controls', panel.id);
        panel.setAttribute('aria-labelledby', t.id);
      }
    }
    panel.setAttribute('role', 'tabpanel');
  });
  const zones = $$(SCROLLS).filter(z => z.offsetParent);
  // Toutes les mesures d’abord, les écritures ensuite : une seule mise en page
  const long = zones.map(z => z.scrollWidth > z.clientWidth + 1 || z.scrollHeight > z.clientHeight + 1);
  zones.forEach((z, i) => {
    if (long[i]) z.tabIndex = 0;
    else z.removeAttribute('tabindex');
  });
}
function setupRegions() {
  let due = 0;
  const soon = () => {
    if (!due)
      due = requestAnimationFrame(() => {
        due = 0;
        linkRegions();
      });
  };
  new MutationObserver(soon).observe(document.body, { childList: true, subtree: true, attributeFilter: ['hidden'] });
  window.addEventListener('resize', soon);
  soon();
  // Flèches, Début et Fin dans une liste d’onglets
  document.addEventListener('keydown', e => {
    const list = e.target.closest('[role="tablist"]');
    if (!list || !['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const ids = $$('[role="tab"]', list).map(t => t.dataset.tab);
    const i = ids.indexOf(($('[aria-selected="true"]', list) || e.target).dataset.tab);
    const j = { Home: 0, End: ids.length - 1, ArrowRight: i + 1, ArrowLeft: i - 1 + ids.length }[e.key];
    const id = ids[j % ids.length];
    $(`[data-tab="${id}"]`, list).click();
    // Le clic redessine la liste : le bouton d’avant n’existe plus
    const next = $(`[data-tab="${id}"]`, list);
    if (next) next.focus();
  });
}

/* ---------- Navigation et événements ---------- */
/* ---------- Autres sources : Kibana, Grafana, Watcher, schéma, analyseurs ---------- */
// Rendu minimal d’un rapport Markdown : titres, listes, tableaux, blocs de code, gras, italique, code
function mdInline(t) {
  return esc(t)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<i>$2</i>');
}
function mdHTML(md) {
  const L = String(md).split('\n');
  const out = [];
  let i = 0;
  while (i < L.length) {
    const l = L[i];
    if (/^```/.test(l)) {
      const lang = l.slice(3).trim();
      const buf = [];
      i++;
      while (i < L.length && !/^```/.test(L[i])) buf.push(L[i++]);
      i++;
      out.push(`<pre class="code boxed">${hl(buf.join('\n'), lang || 'sql')}</pre>`);
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(l);
    if (h) {
      out.push(`<h${h[1].length + 1}>${mdInline(h[2])}</h${h[1].length + 1}>`);
      i++;
      continue;
    }
    if (/^\|/.test(l) && /^\|[\s:|-]+\|?$/.test(L[i + 1] || '')) {
      const cells = r =>
        r
          .replace(/^\||\|$/g, '')
          .split(/(?<!\\)\|/)
          .map(c => c.trim().replace(/\\\|/g, '|'));
      // Colonnes alignées à droite (---:) : des nombres, gardés sur une ligne
      const head = cells(l);
      const num = cells(L[i + 1]).map(c => /-:$/.test(c));
      i += 2;
      const rows = [];
      while (i < L.length && /^\|/.test(L[i])) rows.push(cells(L[i++]));
      const td = (tag, c, j) => `<${tag}${num[j] ? ' class="n"' : ''}>${mdInline(c)}</${tag}>`;
      out.push(
        `<div class="tw"><table><thead><tr>${head.map((c, j) => td('th', c, j)).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, j) => td('td', c, j)).join('')}</tr>`).join('')}</tbody></table></div>`
      );
      continue;
    }
    if (/^\s*[-*]\s+/.test(l)) {
      const items = [];
      while (i < L.length && /^\s*[-*]\s+/.test(L[i])) items.push(L[i++].replace(/^\s*[-*]\s+/, ''));
      out.push(`<ul>${items.map(x => `<li>${mdInline(x)}</li>`).join('')}</ul>`);
      continue;
    }
    if (!l.trim()) {
      i++;
      continue;
    }
    const para = [];
    while (i < L.length && L[i].trim() && !/^(#{1,4}\s|```|\||\s*[-*]\s)/.test(L[i])) para.push(L[i++]);
    out.push(`<p>${mdInline(para.join(' '))}</p>`);
  }
  return `<div class="prose md">${out.join('')}</div>`;
}
// Le pire verdict d’une liste, du pire au meilleur : non reconnu, à reprendre, à vérifier, prêt
const worstOf = list => ['unrecognized', 'todo', 'review', 'ready'].find(v => list.includes(v)) || 'ready';
const schemaText = t => (/^\s*(GET|PUT|POST)\s/i.test(t) ? t : `POST _passerelle\n${t}`);
const notesMDList = notes =>
  notes.map(n => `- **${LEVEL[n.level] || n.level}** — ${n.title}${n.detail ? fr` : ${n.detail}` : ''}`).join('\n');
const TOOLS = lazy(() => ({
  // Kibana n’a pas de rapport générique : son banc (l’arbre des objets à gauche, les requêtes de l’objet choisi à droite)
  // est plus bas, avec le reste de son code (setupKibana, renderKibana)
  kibana: { label: 'Kibana', bench: 'kibana' },
  grafana: {
    label: fr`Tableau Grafana`,
    title: fr`Tableau de bord Grafana (JSON)`,
    file: 'tableau.json',
    hint: fr`Fichiers .json : l’export d’un tableau de bord (schéma classique)`,
    opts: [['index', 'Index', 'text', 'logs-*']],
    run(text) {
      const r = grafanaDashboard(text, cfg, { index: S.tools.opts.index || '' });
      if (r.error) return { error: r.error };
      if (r.empty) return { error: fr`Aucune requête Elasticsearch dans ce tableau de bord.` };
      const v = r.summary.byVerdict;
      const md = grafanaReportMarkdown(r);
      const json = JSON.stringify(r.dashboard, null, 2);
      return {
        holes: r.holes,
        verdict: r.verdict,
        counts: { ok: v.ready, approx: v.review, ko: v.todo + (v.unrecognized || 0) },
        sentence: fr`${r.summary.panels} panneau${r.summary.panels > 1 ? 'x' : ''} converti${r.summary.panels > 1 ? 's' : ''} pour le plugin ClickHouse.`,
        tabs: [
          ['rapport', fr`Rapport`, 'md', md],
          ['json', fr`Tableau converti`, 'json', json]
        ],
        files: [
          { name: 'grafana/tableau-clickhouse.json', content: json },
          { name: 'grafana/rapport.md', content: md }
        ],
        copy: json
      };
    }
  },
  watcher: {
    label: 'Watcher',
    title: fr`Watches Elasticsearch`,
    file: 'watches.json',
    hint: `${fr`Fichiers .json ou .txt : GET _watcher/_query/watches, GET _watcher/watch/`}<id> ${fr`ou PUT _watcher/watch/`}<id> ${fr`de la console`}`,
    run(text) {
      const rep = watcherTranslate(text, cfg, {});
      if (!rep.entries.length)
        return { error: fr`Aucune watch lisible${rep.source.errors.length ? ` (${rep.source.errors[0]})` : ''}.` };
      const s = rep.summary;
      const b = s.byVerdict;
      const md = watcherReportMarkdown(rep);
      const csv = watcherReportCSV(rep);
      const sqlFiles = watcherSQLFiles(rep);
      const sql = sqlFiles.map(f => f.content).join('\n') || fr`-- aucune requête traduite`;
      return {
        holes: rep.holes,
        verdict: s.watches ? worstOf(Object.keys(b).filter(k => b[k])) : 'ready',
        counts: { ok: b.ready, approx: b.review, ko: b.todo + b.unrecognized },
        sentence: fr`${nb(s.watches, fr`watch à migrer`, fr`watches à migrer`)}, ${nb(s.conditions, fr`condition traduite`, fr`conditions traduites`)} en décision SQL.${s.skipped ? fr` ${nb(s.skipped, fr`watch de Stack Monitoring`, fr`watches de Stack Monitoring`)}, sans objet.` : ''}`,
        tabs: [
          ['rapport', fr`Rapport`, 'md', md],
          ['sql', 'SQL', 'sql', sql],
          ['csv', 'CSV', 'text', csv]
        ],
        files: [
          { name: 'watcher/rapport.md', content: md },
          { name: 'watcher/rapport.csv', content: csv },
          { name: 'watcher/rapport.html', content: watcherReportHTML(rep, fr`Watches Elasticsearch`) }
        ].concat(sqlFiles.map(f => ({ name: `watcher/sql/${f.name}`, content: f.content }))),
        copy: md
      };
    }
  },
  schema: {
    label: fr`Schéma`,
    title: fr`Modèles d’index et mappings`,
    file: 'modele.txt',
    hint: fr`Fichiers .json ou .txt : PUT _index_template, PUT mon-index, GET _mapping, politique ILM`,
    opts: [
      [
        'preset',
        fr`Préréglage`,
        'select',
        '',
        [
          ['', fr`Aucun`],
          ['otel', 'OpenTelemetry'],
          ['otel-json', 'OpenTelemetry (JSON)']
        ]
      ]
    ],
    run(text) {
      const r = schemaFromElastic(schemaText(text), cfg, { preset: S.tools.opts.preset || undefined });
      if (r.error) return { error: r.error };
      if (r.empty) return { error: fr`Aucun mapping lisible.` };
      return {
        holes: r.holes,
        verdict: verdictOf(r),
        counts: r.stats,
        sentence: fr`${r.tables.length} table${r.tables.length > 1 ? 's' : ''} ClickHouse à créer.`,
        tabs: [
          ['ddl', 'CREATE TABLE', 'sql', r.sql],
          [fr`profils`, fr`Profils`, 'yaml', r.yaml],
          ['notes', fr`Remarques`, 'md', notesMDList(r.notes) || fr`Aucune remarque.`]
        ],
        files: [
          { name: 'schema/schema.sql', content: r.sql },
          { name: 'schema/passerelle.tables.yaml', content: r.yaml }
        ],
        copy: r.sql
      };
    }
  },
  analyzers: {
    label: fr`Analyseurs`,
    title: fr`Index avec analyseurs personnalisés`,
    file: 'catalogue.txt',
    hint: fr`Fichiers .json ou .txt : la définition de l’index (settings.analysis et mappings)`,
    opts: [
      ['field', fr`Champ`, 'text', fr`tous`],
      ['text', fr`Texte d’essai`, 'text', 'Les téléviseurs d’été']
    ],
    run(text) {
      const r = schemaFromElastic(schemaText(text), cfg, {});
      if (r.error) return { error: r.error };
      if (r.empty) return { error: fr`Aucun mapping lisible.` };
      const o = S.tools.opts;
      const rep = anReport(r.tables, o.text || undefined, o.field || undefined);
      const ps = rep.plans.map(p => p.plan.verdict);
      const sql = rep.plans
        .filter(p => p.plan.ddl)
        .map(p => fr`-- ${p.plan.table} · ${p.plan.field} · analyseur ${p.plan.name}\n${p.plan.ddl.join('\n')}`)
        .join('\n\n');
      return {
        holes: rep.holes,
        verdict: rep.verdict,
        counts: {
          ok: ps.filter(v => v === 'ready').length,
          approx: ps.filter(v => v === 'review').length,
          ko: ps.filter(v => v === 'todo').length
        },
        sentence: rep.plans.length
          ? fr`${rep.plans.length} analyseur${rep.plans.length > 1 ? 's' : ''} à traduire en colonne de mots et index de texte.`
          : fr`Aucun analyseur personnalisé : le standard est déjà reproduit par la traduction des requêtes.`,
        tabs: [
          ['rapport', 'Plan', 'md', rep.markdown],
          ['ddl', 'DDL', 'sql', sql || fr`-- aucun analyseur à traduire`]
        ],
        files: [
          { name: 'analyseurs/analyseurs.md', content: rep.markdown },
          { name: 'analyseurs/analyseurs.sql', content: sql + '\n' }
        ],
        copy: sql
      };
    }
  }
}));
S.tools = {
  tool: store.get('tool', 'kibana'),
  texts: {},
  opts: { index: 'logs-*', preset: '', field: '', text: 'Les téléviseurs d’été' },
  tab: {},
  res: null,
  ed: null
};
if (!TOOLS[S.tools.tool]) S.tools.tool = 'kibana';
Object.keys(TOOLS).forEach(k => {
  if (!TOOLS[k].bench) S.tools.texts[k] = examplesOf(k)[0].text;
  S.tools.tab[k] = null;
});
function runTool() {
  const st = S.tools;
  const t = TOOLS[st.tool];
  if (!t.bench) {
    const text = st.texts[st.tool] || '';
    try {
      st.res = text.trim() ? t.run(text) : { empty: true };
    } catch (e) {
      st.res = { error: fr`Erreur interne : ${e.message}` };
    }
  }
  renderTools();
}
function renderTools() {
  const st = S.tools;
  const t = TOOLS[st.tool];
  const view = $('#view-tools');
  if (!view) return;
  $$('[data-tool]', view).forEach(b => b.setAttribute('aria-pressed', b.dataset.tool === st.tool));
  // Kibana a son propre banc ; les autres outils se partagent le banc générique
  const kb = t.bench === 'kibana';
  $('h1', view).textContent = kb ? fr`Tableaux de bord Kibana` : fr`Grafana, Watcher, schéma et analyseurs`;
  $('[data-role="tool-seg"]', view).hidden = kb;
  $('#kb', view).hidden = !kb;
  $('#tools-bench', view).hidden = kb;
  $('[data-role="file"]', view).accept = kb ? '.ndjson,.json,.txt' : '';
  // Les exemples proposés suivent l’outil, qu’on l’ait choisi ou qu’un fichier déposé l’ait ouvert
  const sel = $('[data-act="example"]', view);
  if (sel.dataset.examplesFor !== `${st.tool} ${lang()}`) {
    sel.dataset.examplesFor = `${st.tool} ${lang()}`;
    sel.innerHTML = `<option value="">${fr`Charger un exemple`}</option>${examplesOf(st.tool)
      .map((e, i) => `<option value="${i}">${esc(e.title)}</option>`)
      .join('')}`;
  }
  if (kb) {
    renderKibana();
    return;
  }
  const bench = $('#tools-bench', view);
  $('[data-role="tool-title"]', bench).textContent = t.title;
  $('[data-role="drop-hint"]', bench).textContent = t.hint;
  $('[data-role="tool-opts"]', bench).innerHTML =
    (t.opts || [])
      .map(
        ([k, label, kind, ph, choices]) =>
          `<label for="tool-${k}">${esc(label)}</label>${kind === 'select' ? `<select id="tool-${k}" data-opt="${k}" class="btn" style="height:30px">${choices.map(([v, l]) => `<option value="${esc(v)}"${st.opts[k] === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>` : `<input id="tool-${k}" data-opt="${k}" value="${esc(st.opts[k] || '')}" placeholder="${esc(ph)}" spellcheck="false">`}`
      )
      .join('') +
    `<button class="btn quiet" data-act="clear" type="button" style="height:30px;padding:0 9px">${fr`Effacer`}</button>`;
  const r = st.res || { empty: true };
  const v = $('[data-role="verdict"]', bench);
  const tabs = $('[data-role="tabs"]', bench);
  const out = $('[data-role="out"]', bench);
  $('.out-foot', bench).hidden = !!(r.empty || r.error);
  if (r.empty) {
    v.hidden = true;
    tabs.hidden = true;
    out.innerHTML = `<div class="empty">${fr`<strong>Rien à analyser</strong>`}<span>${fr`${esc(t.hint)}. Collez le contenu à gauche ou chargez un exemple.`}</span><div class="row">${examplesOf(
      st.tool
    )
      .map((e, i) => `<button class="btn" type="button" data-load-example="${i}">${esc(e.title)}</button>`)
      .join('')}</div></div>`;
    return;
  }
  if (r.error) {
    v.hidden = false;
    v.innerHTML = `<div class="verdict-top"><span class="verdict-chip v-unrecognized"><i></i>${verdictLabel('unrecognized')}</span></div><p class="sentence error">${esc(r.error)}</p>`;
    tabs.hidden = true;
    out.innerHTML = '';
    $('.out-foot', bench).hidden = true;
    return;
  }
  const { ok, approx, ko } = r.counts;
  const total = ok + approx + ko || 1;
  v.hidden = false;
  v.innerHTML = `<div class="verdict-top"><span class="verdict-chip v-${r.verdict}"><i></i>${verdictLabel(r.verdict)}</span>
    <span class="counts"><span><i class="c-ok"></i>${fr`${ok} prêt${ok > 1 ? 's' : ''}`}</span><span><i class="c-approx"></i>${fr`${approx} à vérifier`}</span><span><i class="c-ko"></i>${fr`${ko} à reprendre`}</span></span>${aihBtn(r.holes, `tool:${st.tool}`)}</div>
    <div class="gauge" role="img" aria-label="${fr`${ok} prêts, ${approx} à vérifier, ${ko} à reprendre`}"><span class="c-ok" style="width:${(100 * ok) / total}%"></span><span class="c-approx" style="width:${(100 * approx) / total}%"></span><span class="c-ko" style="width:${(100 * ko) / total}%"></span></div>
    <p class="sentence">${esc(r.sentence)}</p>`;
  const cur = r.tabs.find(x => x[0] === st.tab[st.tool]) || r.tabs[0];
  st.tab[st.tool] = cur[0];
  tabs.hidden = r.tabs.length < 2;
  tabs.innerHTML = r.tabs
    .map(
      ([id, label]) =>
        `<button class="tab" role="tab" type="button" data-tab="${id}" aria-selected="${cur[0] === id}">${esc(label)}</button>`
    )
    .join('');
  const [, , kind, body] = cur;
  out.innerHTML =
    kind === 'md'
      ? mdHTML(body)
      : `<pre class="code">${kind === 'text' ? esc(body) : holeLines(hl(body, kind), r.holes)}</pre>`;
}
function setupTools() {
  const view = $('#view-tools');
  const st = S.tools;
  const bench = $('#tools-bench', view);
  st.ed = makeEditor(
    $('[data-role="editor"]', bench),
    'json',
    () => ({
      label: fr`Source à analyser`,
      placeholder: fr`Collez ici un tableau de bord Grafana, des watches, un modèle d’index ou la définition d’un index.`
    }),
    text => {
      st.texts[st.tool] = text;
      clearTimeout(setupTools.h);
      setupTools.h = setTimeout(runTool, 180);
    }
  );
  onLang(() => {
    $('[data-role="tool-seg"]', view).innerHTML = Object.entries(TOOLS)
      .filter(([, t]) => !t.bench)
      .map(
        ([k, t]) => `<button type="button" data-tool="${k}" aria-pressed="${k === st.tool}">${esc(t.label)}</button>`
      )
      .join('');
  });
  // L’en-tête (exemples, ouverture de fichiers) sert tous les outils : pour Kibana, il alimente le banc Kibana
  const isKb = () => !!TOOLS[st.tool].bench;
  const load = i => {
    if (isKb()) {
      loadKibanaExample(i);
      return;
    }
    const e = examplesOf(st.tool)[i];
    if (!e) return;
    st.texts[st.tool] = e.text;
    st.ed.value = e.text;
    runTool();
  };
  const sel = $('[data-act="example"]', view);
  sel.addEventListener('change', () => {
    load(+sel.value);
    sel.value = '';
  });
  const fi = $('[data-role="file"]', view);
  $('[data-act="open"]', view).addEventListener('click', () => fi.click());
  fi.addEventListener('change', async () => {
    const files = await readFiles(fi.files);
    if (files.length) isKb() ? addKibanaFiles(files) : handleFiles(files);
    fi.value = '';
  });
  $('[data-act="copy"]', bench).addEventListener('click', () => {
    const r = st.res;
    if (r && r.copy) copyText(r.copy, fr`Rapport`);
  });
  $('[data-act="export"]', bench).addEventListener('click', () => {
    const r = st.res;
    if (r && r.files) saveFile(`passerelle-${st.tool}.zip`, makeZip(r.files));
  });
  view.addEventListener('click', e => {
    if (e.target.closest('#kb')) return; // le banc Kibana a ses propres gestionnaires (setupKibana)
    const t = e.target.closest('[data-tool],[data-tab],[data-load-example],[data-act="clear"]');
    if (!t) return;
    if (t.dataset.tool) pickTool(t.dataset.tool);
    else if (t.dataset.tab) {
      st.tab[st.tool] = t.dataset.tab;
      renderTools();
    } else if (t.dataset.loadExample !== undefined) load(+t.dataset.loadExample);
    else if (t.dataset.act === 'clear') {
      st.texts[st.tool] = '';
      st.ed.value = '';
      runTool();
      st.ed.focus();
    }
  });
  view.addEventListener('input', e => {
    const o = e.target.closest('[data-opt]');
    if (!o) return;
    st.opts[o.dataset.opt] = o.value.trim();
    clearTimeout(setupTools.h2);
    setupTools.h2 = setTimeout(runTool, 180);
  });
  st.ed.value = st.texts[st.tool] || '';
  runTool();
}
/* ---------- Outil Kibana : un export, ses objets à gauche, leurs requêtes à droite ---------- */
// L’inventaire (moteur, kibana.js) fait l’analyse ; ce banc la parcourt objet par objet
const KB_OVERVIEW = '@ensemble';
const KB_LEVEL = { todo: 'err', review: 'warn', info: 'info' };
const KB_RANK = { err: 0, warn: 1, opt: 2, info: 3 };
const kbNorm = s =>
  String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
const nb = (n, one, many) => `${n} ${n > 1 ? many : one}`;
const ucfirst = s => String(s).charAt(0).toUpperCase() + String(s).slice(1);
S.kibana = {
  files: [firstExample('kibana')],
  active: 0,
  mode: 'tree',
  sel: null,
  // Le rendu d’abord, quand l’objet choisi en a un ; sinon son premier onglet (kbTab)
  tab: 'board',
  filter: '',
  // Rendu : tableau lu (kibanaBoard), données d’un rapport « verify dashboards », panneaux montrés en valeurs
  board: null,
  data: null,
  side: 'ch',
  tables: new Set(),
  wide: false,
  how: false,
  inv: null,
  error: null,
  byKey: new Map(),
  flat: [],
  ed: null
};
const kbEntry = k => S.kibana.byKey.get(k);
const kbKids = x => (x.children || []).map(kbEntry).filter(Boolean);
const kbDashboards = () => (S.kibana.inv ? S.kibana.inv.entries.filter(x => x.type === 'dashboard') : []);
const kbKind = x => [KB_TYPES[x.type], x.kind].filter(Boolean).join(' · ');
const kbOwners = x => (x.parent ? [x.parent] : x.usedBy || []).map(k => (kbEntry(k) || {}).title).filter(Boolean);
const kbFileStatus = f => {
  try {
    return kibanaObjects(f.text).objects.length ? 'ok' : 'err';
  } catch {
    return 'err';
  }
};

// Au-delà, le champ de texte n’affiche pas le fichier : le poser puis le mettre en page fige l’onglet
const KB_SHOWN = 4 * 1024 * 1024;
function kbShowSource() {
  const st = S.kibana;
  const f = st.files[st.active];
  const hidden = f.text.length > KB_SHOWN;
  st.ed.value = hidden ? '' : f.text;
  st.ed.lock(
    hidden ? fr`${f.name} : ${fileSize(f.text.length)}, trop long pour être affiché ici. Il est traduit en entier.` : ''
  );
}
function runKibana(pulse) {
  const st = S.kibana;
  const files = st.files.filter(f => f.text.trim());
  const before = st.inv ? st.inv.summary.queries + ':' + st.inv.summary.objects : '';
  st.inv = null;
  st.error = null;
  st.pending = null;
  st.stopped = false;
  const done = inv => {
    if (!inv.summary.objects && !Object.keys(inv.source.ignored).length)
      st.error = fr`Aucun objet sauvegardé lisible${inv.source.errors.length ? ` (${inv.source.errors[0]})` : ''}.`;
    else st.inv = inv;
  };
  const failed = e => {
    st.error = fr`Erreur interne de l’inventaire : ${e.message}`;
  };
  const finish = () => {
    st.byKey = new Map(st.inv ? st.inv.entries.map(x => [x.key, x]) : []);
    if (st.inv && st.sel !== KB_OVERVIEW && !kbEntry(st.sel)) st.sel = kbDefault();
    renderKibana();
    if (pulse && st.inv && before !== st.inv.summary.queries + ':' + st.inv.summary.objects) pulseSeam('kibana');
  };
  // Plusieurs exports (un par espace) : réunis, un objet présent deux fois compte une fois
  if (files.length && isLarge(files)) {
    const mine = { size: files.reduce((n, f) => n + f.text.length, 0) };
    st.pending = mine;
    finish();
    inventoryAsync(files, cfg)
      .then(inv => {
        if (st.pending === mine && inv) done(inv);
      }, failed)
      .then(() => {
        if (st.pending !== mine) return;
        st.pending = null;
        finish();
      });
    return;
  }
  if (files.length) {
    try {
      done(
        kibanaInventory(
          files.map(f => f.text),
          cfg,
          { names: files.map(f => f.name) }
        )
      );
    } catch (e) {
      failed(e);
    }
  }
  finish();
}
// Premier tableau de bord de l’export, sinon la vue d’ensemble
function kbDefault() {
  const d = kbDashboards()[0];
  return d ? d.key : KB_OVERVIEW;
}
function kbSelect(key, focus) {
  const st = S.kibana;
  if (st.sel === key) return;
  st.sel = key;
  renderKibana();
  pulseSeam('kibana');
  const view = $('#kb');
  $('[data-role="out"]', view).scrollTop = 0;
  if (focus) {
    const row = $(`.kb-row[data-key="${CSS.escape(key)}"]`, view);
    if (row) {
      row.focus();
      row.scrollIntoView({ block: 'nearest' });
    }
  }
}

/* Ce qui s’affiche à droite pour la sélection : verdict, comptes, phrase, et les objets dont on montre les requêtes */
function kbSelection() {
  const st = S.kibana;
  const inv = st.inv;
  const x = st.sel === KB_OVERVIEW ? null : kbEntry(st.sel);
  if (!x) {
    const s = inv.summary;
    const b = s.byVerdict;
    const dashes = kbDashboards();
    const ign = Object.entries(inv.source.ignored);
    return {
      overview: true,
      verdict: worstOf(Object.keys(b).filter(k => b[k])),
      title: fr`Vue d’ensemble`,
      counts: { ok: b.ready, approx: b.review, ko: b.todo + b.unrecognized },
      noun: [fr`objet`, fr`objets`],
      meta: [
        st.files.length > 1 ? fr`${st.files.length} exports réunis` : (st.files[0] || {}).name,
        ign.length ? fr`non comptés : ${ign.map(([t, n]) => `${n} ${t}`).join(', ')}` : ''
      ]
        .filter(Boolean)
        .join(' · '),
      sentence: fr`${nb(s.objects, fr`objet`, fr`objets`)} à migrer${dashes.length ? fr`, dont ${nb(dashes.length, fr`tableau de bord`, fr`tableaux de bord`)}` : ''} ; ${nb(s.queries, fr`requête traduite`, fr`requêtes traduites`)} en SQL ClickHouse.`,
      groups: inv.entries.filter(y => y.queries.length).map(y => ({ x: y, qs: y.queries, path: true }))
    };
  }
  if (x.type === 'dashboard') {
    const kids = kbKids(x);
    const c = { ok: 0, approx: 0, ko: 0 };
    kids.forEach(k => c[{ ready: 'ok', review: 'approx' }[k.verdict] || 'ko']++);
    const nq = x.queries.length + kids.reduce((n, k) => n + k.queries.length, 0);
    const manual = kids.filter(k => !k.queries.length && k.verdict !== 'ready');
    // Ce que le tableau de bord ajoute à ses panneaux : un filtre commun, des contrôles
    const ctrls = x.queries
      .map(q => readBack('Contrôle « {0} »', q.title))
      .filter(Boolean)
      .map(([name]) => name);
    const own = [
      x.queries.some(q => q.title === fr`Filtre commun`) ? fr`un filtre commun` : '',
      ctrls.length ? `${ctrls.length > 1 ? fr`${ctrls.length} contrôles` : fr`un contrôle`} (${ctrls.join(', ')})` : ''
    ].filter(Boolean);
    return {
      x,
      verdict: x.verdict,
      counts: kids.length ? c : null,
      noun: [fr`panneau`, fr`panneaux`],
      meta: [kbKind(x), [...new Set(kids.flatMap(k => k.views))].join(', ')].filter(Boolean).join(' · '),
      sentence: `${nb(x.panels || kids.length, fr`panneau`, fr`panneaux`)}, ${nb(nq, fr`requête SQL`, fr`requêtes SQL`)}.${own.length ? fr` Le tableau de bord ajoute ${own.join(fr` et `)}.` : ''}${manual.length ? fr` ${nb(manual.length, fr`panneau se recrée`, fr`panneaux se recréent`)} sans traduction : ${manual.map(k => k.title).join(', ')}.` : ''}`,
      groups: [x]
        .concat(kids)
        .map(y => ({ x: y, qs: y.queries, own: y === x }))
        .filter(g => !g.own || g.qs.length)
    };
  }
  const c = { ok: 0, approx: 0, ko: 0 };
  x.queries.forEach(q => c[{ ready: 'ok', review: 'approx' }[q.verdict] || 'ko']++);
  const owners = kbOwners(x);
  const firstTodo = x.issues.find(i => i.kind === 'todo');
  const sentence =
    x.queries.length === 1 && x.queries[0].sentence
      ? x.queries[0].sentence
      : x.queries.length
        ? fr`${nb(x.queries.length, fr`requête SQL`, fr`requêtes SQL`)} : ${x.queries.map(q => q.title).join(', ')}.`
        : firstTodo
          ? firstTodo.detail
          : fr`Aucune requête à traduire : l’objet se recrée tel quel dans l’outil cible.`;
  return {
    x,
    verdict: x.verdict,
    counts: x.queries.length ? c : null,
    noun: [fr`requête`, fr`requêtes`],
    meta: [
      kbKind(x),
      x.views.length ? `${x.views.join(', ')} → ${x.tables.join(', ') || '?'}` : '',
      owners.length ? fr`dans ${owners.map(t => fr`« ${t} »`).join(', ')}` : ''
    ]
      .filter(Boolean)
      .join(' · '),
    sentence,
    groups: [{ x, qs: x.queries }]
  };
}

function renderKibana() {
  const st = S.kibana;
  const view = $('#kb');
  if (!view) return;
  const files = $('[data-role="files"]', view);
  files.hidden = st.files.length < 2;
  files.innerHTML = st.files.map((f, i) => fileChip(f, i, st.active)).join('');
  $('[data-role="fname"]', view).textContent =
    st.files.length > 1 ? fr`${st.files.length} fichiers` : st.files[0] ? st.files[0].name : '';
  $$('[data-mode]', view).forEach(b => b.setAttribute('aria-pressed', b.dataset.mode === st.mode));
  $('[data-role="browse"]', view).hidden = st.mode !== 'tree';
  $('[data-role="editor"]', view).hidden = st.mode !== 'source';
  renderKbBrowse(view);
  renderKbOut(view);
}

const KB_ROWS = 400;
function renderKbBrowse(view) {
  const st = S.kibana;
  const inv = st.inv;
  const stats = $('[data-role="stats"]', view);
  const tree = $('[data-role="tree"]', view);
  $('.kb-search', view).hidden = !inv || !inv.entries.length;
  if (!inv) {
    stats.hidden = true;
    tree.innerHTML = st.pending
      ? ''
      : st.error
        ? `<div class="empty">${fr`<strong>Aucun objet à afficher</strong>`}<span>${fr`Passez sur NDJSON pour voir le fichier lu.`}</span></div>`
        : `<div class="empty">${fr`<strong>Aucun export</strong>`}<span>${fr`Déposez ici un fichier .ndjson exporté de Kibana, ou chargez un exemple.`}</span><div class="row">${examplesOf(
            'kibana'
          )
            .map((e, i) => `<button class="btn" type="button" data-load-example="${i}">${esc(e.title)}</button>`)
            .join('')}</div></div>`;
    return;
  }
  const s = inv.summary;
  const b = s.byVerdict;
  const total = s.objects || 1;
  const dashes = kbDashboards();
  stats.hidden = false;
  stats.innerHTML = `<div class="kb-figs"><span>${fr`<b>${s.objects}</b>objet${s.objects > 1 ? 's' : ''}`}</span><span>${fr`<b>${dashes.length}</b>tableau${dashes.length > 1 ? 'x' : ''} de bord`}</span><span>${fr`<b>${s.queries}</b>requête${s.queries > 1 ? 's' : ''} SQL`}</span></div>
    <div class="gauge" role="img" aria-label="${fr`${b.ready} objets prêts, ${b.review} à vérifier, ${b.todo + b.unrecognized} à reprendre`}"><span class="c-ok" style="width:${(100 * b.ready) / total}%"></span><span class="c-approx" style="width:${(100 * b.review) / total}%"></span><span class="c-ko" style="width:${(100 * (b.todo + b.unrecognized)) / total}%"></span></div>`;
  // Arbre : vue d’ensemble, tableaux de bord et leurs panneaux, puis les objets qu’aucun tableau de bord n’affiche
  const q = kbNorm(st.filter.trim());
  const match = x => !q || kbNorm(x.title).includes(q);
  const row = (x, child) => {
    const n = x.queries.length + (x.type === 'dashboard' ? kbKids(x).reduce((m, k) => m + k.queries.length, 0) : 0);
    return `<button type="button" class="kb-row${child ? ' child' : ''}${x.type === 'dashboard' ? ' dash' : ''}" role="option" data-key="${esc(x.key)}" aria-selected="${st.sel === x.key}" tabindex="-1"><i class="dot v-${x.verdict}" title="${esc(verdictLabel(x.verdict))}"></i><span class="kb-name"><b>${esc(x.title)}</b><small>${esc(kbKind(x))}</small></span>${n ? `<span class="kb-count" title="${nb(n, fr`requête SQL`, fr`requêtes SQL`)}">${n}</span>` : '<span></span>'}</button>`;
  };
  const html = [
    `<button type="button" class="kb-row overview" role="option" data-key="${KB_OVERVIEW}" aria-selected="${st.sel === KB_OVERVIEW}" tabindex="-1"><i class="dot v-${worstOf(Object.keys(b).filter(k => b[k]))}"></i><span class="kb-name">${fr`<b>Vue d’ensemble</b>`}<small>${fr`Inventaire, prérequis, points à reprendre`}</small></span><span></span></button>`
  ];
  const dashRows = [];
  // Au-delà de quelques centaines d’objets, seuls les panneaux du tableau choisi sont dépliés, et la liste est bornée :
  // des milliers de lignes figeaient l’onglet à chaque clic
  const many = inv.entries.length > KB_ROWS;
  const more = n =>
    n > 0 ? `<p class="kb-none">${fr`${nb(n, fr`autre`, fr`autres`)} : cherchez par titre pour les trouver.`}</p>` : '';
  const cur0 = kbEntry(st.sel);
  let hiddenDashes = 0;
  for (const d of dashes) {
    const kids = kbKids(d);
    const open = !many || d === cur0 || (cur0 && cur0.parent === d.key) || kids.includes(cur0);
    const shown = match(d) ? (open ? kids : []) : kids.filter(match);
    if (!match(d) && !shown.length) continue;
    if (dashRows.length >= KB_ROWS && !open) hiddenDashes++;
    else dashRows.push(row(d), ...shown.map(k => row(k, true)));
  }
  if (hiddenDashes) dashRows.push(more(hiddenDashes));
  if (dashRows.length)
    html.push(
      `<div class="kb-group"><span>${fr`Tableaux de bord`}</span><span>${dashes.length}</span></div>`,
      ...dashRows
    );
  const loose = inv.entries.filter(x => x.type !== 'dashboard' && !x.parent && !(x.usedBy || []).length);
  const looseShown = loose.filter(match);
  if (looseShown.length)
    html.push(
      `<div class="kb-group"><span>${dashes.length ? fr`Hors tableau de bord` : fr`Objets`}</span><span>${loose.length}</span></div>`,
      ...looseShown.slice(0, KB_ROWS).map(x => row(x)),
      more(looseShown.length - KB_ROWS)
    );
  if (q && !dashRows.length && !looseShown.length)
    html.push(`<p class="kb-none">${fr`Aucun titre ne contient « ${esc(st.filter.trim())} ».`}</p>`);
  tree.innerHTML = html.join('');
  const cur = $('.kb-row[aria-selected="true"]', tree) || $('.kb-row', tree);
  if (cur) cur.tabIndex = 0;
}

/* ---------- Rendu : le tableau de bord traduit, dessiné ---------- */
const KB_DRAWN = new Set(['dashboard', 'visualization', 'lens', 'search']);
const kbDrawn = x => !!x && KB_DRAWN.has(x.type) && (x.type === 'dashboard' || x.queries.length > 0);
const kbTabs = sel =>
  sel.overview ? KB_TABS.overview : KB_TABS.object.filter(([id]) => id !== 'board' || kbDrawn(sel.x));
// L’onglet montré : celui que l’utilisateur a choisi s’il existe pour cet objet, sinon le premier
const kbTab = sel => {
  const list = kbTabs(sel);
  return list.some(([id]) => id === S.kibana.tab) ? S.kibana.tab : list[0][0];
};
function kbBoard(x) {
  const st = S.kibana;
  const files = st.files.filter(f => f.text.trim());
  if (!st.board || st.board.inv !== st.inv || st.board.key !== x.key)
    st.board = {
      inv: st.inv,
      key: x.key,
      made: kibanaBoard(
        files.map(f => f.text),
        cfg,
        // Un panneau écrit dans un tableau de bord se lit avec lui
        { key: x.parent || x.key, names: files.map(f => f.name) }
      ),
      sample: new Map()
    };
  const b = st.board.made;
  if (!b || !x.parent) return b;
  const p = b.groups.flatMap(g => g.panels).find(y => y.source === x.key);
  return p
    ? Object.assign({}, b, {
        groups: [{ title: '', panels: [Object.assign({}, p, { grid: { x: 0, y: 0, w: 48, h: 20 } })] }]
      })
    : null;
}
// Résultats chargés pour ce tableau de bord, ou null : un rapport ne sert que les tableaux qu’il a rejoués
const kbLoaded = b => (S.kibana.data ? S.kibana.data.boards.find(y => y.key === b.key) || null : null);
const kbVerifyCmd = () =>
  fr`passerelle verify dashboards ${S.kibana.files
    .map(f => (/^[\w./-]+$/.test(f.name) ? f.name : `'${f.name.replace(/'/g, "'\\''")}'`))
    .join(' ')} --config passerelle.yaml --last 24h --out rapport/`;
function kbBoardHTML(sel, width) {
  const st = S.kibana;
  const board = kbBoard(sel.x);
  if (!board) return `<p class="kb-none">${fr`Cet objet n’a pas de rendu.`}</p>`;
  const real = kbLoaded(board);
  const both = !!real && Object.values(real.results).some(r => (r.queries || []).some(q => q.es));
  const side = both ? st.side : 'ch';
  // La période se lit dans le fuseau des graphiques, pas dans celui du navigateur
  const tz = board.tz || 'UTC';
  const day = t => new Date(t).toLocaleString(locale(), { dateStyle: 'medium', timeStyle: 'short', timeZone: tz });
  const btn = (id, label) =>
    `<button type="button" data-bd-side="${id}" aria-pressed="${side === id}">${label}</button>`;
  const bar = `<div class="bd-bar"><span class="bd-src${real ? ' real' : ''}">${real ? `${esc(day(st.data.window.from))} → ${esc(day(st.data.window.to))} (${esc(tz)})` : `${fr`<b>Données fictives</b> : la forme est la vôtre, pas les valeurs`}`}</span>${both ? `<span class="seg" role="group" aria-label="${fr`Moteur montré`}">${btn('es', fr`Avant`)}${btn('ch', fr`Après`)}${btn('both', fr`Côte à côte`)}</span>` : ''}<span class="bd-tools"><button class="btn quiet" type="button" data-bd="${real ? 'drop' : 'how'}"${real ? '' : ` aria-expanded="${st.how}"`}>${real ? fr`Retirer les données` : fr`Vos données`}</button><button class="btn quiet" type="button" data-bd="wide">${st.wide ? fr`Réduire` : fr`Agrandir`}</button></span></div>${
    st.how && !real
      ? `<div class="bd-how"><p>${fr`Rejouez ce tableau sur Elasticsearch et ClickHouse, en lecture seule, puis ouvrez le rapport ici :`}</p><pre class="code boxed">${hl(kbVerifyCmd(), 'bash')}</pre><div><button class="btn primary" type="button" data-bd="load">${fr`Ouvrir le rapport .json`}</button><button class="btn" type="button" data-bd="copy">${fr`Copier la commande`}</button></div></div>`
      : ''
  }`;
  const end = Date.now();
  const grid = boardGrid(board, {
    width,
    side,
    tables: st.tables,
    open: sel.x.type === 'dashboard',
    data: p => {
      if (real) return real.results[p.key];
      if (!st.board.sample.has(p.key)) st.board.sample.set(p.key, boardSample(board, p, end));
      return st.board.sample.get(p.key);
    }
  });
  return `${bar}<div class="bd-area">${grid}</div>`;
}
// Un rapport de « passerelle verify dashboards » : lu dans la page, jamais envoyé ni gardé
async function kbLoadData(file) {
  try {
    const rep = JSON.parse(await file.text());
    if (rep.kind !== 'dashboards' || !Array.isArray(rep.boards) || !rep.window) throw new Error('forme');
    S.kibana.data = rep;
    S.kibana.how = false;
    S.kibana.tab = 'board';
    const board = kbDrawn(kbEntry(S.kibana.sel)) && kbBoard(kbEntry(S.kibana.sel));
    S.kibana.side = 'both';
    if (!board || !kbLoaded(board)) toast(fr`Rapport lu, mais ce tableau de bord n’y figure pas.`, 5000);
    renderKibana();
  } catch {
    toast(fr`Fichier non reconnu : choisissez le .json écrit par « passerelle verify dashboards ».`, 6000);
  }
}
const KB_TABS = lazy(() => ({
  overview: [
    ['synth', fr`Synthèse`],
    ['sql', 'SQL'],
    ['notes', fr`Remarques`]
  ],
  object: [
    ['board', fr`Rendu`],
    ['sql', 'SQL'],
    ['dsl', fr`Requête DSL`],
    ['notes', fr`Remarques`],
    ['anatomy', fr`Lecture`]
  ]
}));
function renderKbOut(view) {
  const st = S.kibana;
  const v = $('[data-role="verdict"]', view);
  const tabs = $('[data-role="tabs"]', view);
  const out = $('[data-role="out"]', view);
  const foot = $('.out-foot', view);
  st.flat = [];
  if (!st.inv) {
    tabs.hidden = true;
    foot.hidden = true;
    if (st.pending || st.stopped) {
      v.hidden = true;
      out.innerHTML = st.pending
        ? `<div class="empty" role="status">${fr`<strong>Calcul en cours</strong>`}<span>${fr`${fileSize(st.pending.size)} à traduire, dans votre navigateur : comptez ${Math.max(1, Math.round((st.pending.size / 1048576) * 0.7))} s environ. La page reste utilisable.`}</span><div class="row"><button class="btn" type="button" data-kb-stop>${fr`Arrêter`}</button></div></div>`
        : `<div class="empty">${fr`<strong>Calcul arrêté</strong>`}<span>${fr`L’export est toujours là.`}</span><div class="row"><button class="btn primary" type="button" data-kb-retry>${fr`Traduire`}</button></div></div>`;
      return;
    }
    if (!st.error) {
      v.hidden = true;
      out.innerHTML = `<div class="empty">${fr`<strong>Aucun tableau de bord à traduire</strong>`}<span>${fr`Déposez un export .ndjson de Kibana (objets enregistrés, avec les objets liés) : chaque panneau donne ses requêtes SQL.`}</span><div class="row">${examplesOf(
        'kibana'
      )
        .map((e, i) => `<button class="btn" type="button" data-load-example="${i}">${esc(e.title)}</button>`)
        .join('')}</div></div>`;
      return;
    }
    v.hidden = false;
    v.innerHTML = `<div class="verdict-top"><span class="verdict-chip v-unrecognized"><i></i>${verdictLabel('unrecognized')}</span></div><p class="sentence error">${esc(st.error)}</p>`;
    out.innerHTML = `<div class="empty">${fr`<strong>L’export n’est pas lisible</strong>`}<span>${fr`Un export d’objets sauvegardés compte un objet JSON par ligne (type, id, attributes). Exportez-le depuis Gestion de la pile &gt; Objets enregistrés.`}</span></div>`;
    return;
  }
  const sel = kbSelection();
  const notes = kbNotes(sel);
  v.hidden = false;
  foot.hidden = false;
  const c = sel.counts;
  const total = c ? c.ok + c.approx + c.ko || 1 : 1;
  const [one, many] = sel.noun;
  const ready = n => fr`${n} ${n > 1 ? many : one} prêt${one === 'requête' ? 'e' : ''}${n > 1 ? 's' : ''}`;
  v.innerHTML = `<div class="verdict-top"><span class="verdict-chip v-${sel.verdict}"><i></i>${verdictLabel(sel.verdict)}</span>
    ${c ? `<span class="counts"><span><i class="c-ok"></i>${ready(c.ok)}</span><span><i class="c-approx"></i>${fr`${c.approx} à vérifier`}</span><span><i class="c-ko"></i>${fr`${c.ko} à reprendre`}</span></span>${aihBtn(kbHoles(sel), 'kibana')}` : ''}</div>
    ${c ? `<div class="gauge" role="img" aria-label="${fr`${ready(c.ok)}, ${c.approx} à vérifier, ${c.ko} à reprendre`}"><span class="c-ok" style="width:${(100 * c.ok) / total}%"></span><span class="c-approx" style="width:${(100 * c.approx) / total}%"></span><span class="c-ko" style="width:${(100 * c.ko) / total}%"></span></div>` : ''}
    <p class="kb-meta"><b>${esc(sel.overview ? sel.title : sel.x.title)}</b>${sel.meta ? ` · ${esc(sel.meta)}` : ''}</p>
    ${sel.overview ? '' : whyHTML(sel.verdict, notes, 'kibana')}
    <p class="sentence">${esc(sel.sentence)}</p>`;
  const list = kbTabs(sel);
  const tab = kbTab(sel);
  const actions = actionsOf(notes);
  const nErr = actions.filter(n => n.level === 'err').length;
  tabs.hidden = false;
  tabs.innerHTML = list
    .map(
      ([id, label]) =>
        `<button class="tab" role="tab" type="button" data-tab="${id}" aria-selected="${tab === id}">${label}${id === 'notes' && actions.length ? `<span class="badge ${nErr ? 'err' : ''}">${actions.length}</span>` : ''}</button>`
    )
    .join('');
  $('#kb').classList.toggle('kb-wide', st.wide && tab === 'board');
  if (tab === 'board') out.innerHTML = kbBoardHTML(sel, out.clientWidth - 24);
  else if (tab === 'sql') out.innerHTML = kbQueriesHTML(sel, 'sql');
  else if (tab === 'dsl') out.innerHTML = kbQueriesHTML(sel, 'dsl');
  else if (tab === 'notes') out.innerHTML = notesHTML(notes);
  else if (tab === 'anatomy') out.innerHTML = kbAnatomyHTML(sel);
  else if (tab === 'synth') out.innerHTML = kbShareHTML() + mdHTML(kbSynthesisMD(st.inv));
}
// AI help : les trous de la sélection (tous ceux de l’inventaire en vue d’ensemble, sinon ceux de l’objet et de ses panneaux)
function kbHoles(sel) {
  const inv = S.kibana.inv;
  if (!inv || !inv.holes) return [];
  if (sel.overview) return inv.holes;
  const keys = new Set([sel.x.key, ...(sel.x.children || [])]);
  return inv.holes.filter(h => h.objects.some(k => keys.has(k)));
}
// Corps de recherche reconstitué, au format de la console Kibana
const kbConsole = q => `GET ${q.pattern || '_all'}/_search\n${JSON.stringify(q.dsl, null, 2)}`;
// SQL (ou DSL) de chaque objet de la sélection ; un tableau de bord montre ses panneaux l’un après l’autre
function kbQueriesHTML(sel, what) {
  const st = S.kibana;
  const multi = sel.overview || sel.x.type === 'dashboard';
  const parts = [];
  if (what === 'dsl')
    parts.push(
      `<p class="kb-hint">${fr`Ce que Kibana envoie à Elasticsearch pour cet affichage, reconstitué depuis l’export. {{time_from}} et {{time_to}} tiennent la place de la période choisie ; ils deviennent les paramètres {time_from:String} et {time_to:String} du SQL.`}</p>`
    );
  // La vue d’ensemble d’un gros export porte des milliers de requêtes : les premières seulement, l’archive les a toutes
  const groups = sel.groups.slice(0, KB_ROWS);
  const left = sel.groups.length - groups.length;
  if (left)
    parts.push(
      `<p class="kb-hint">${fr`Les ${groups.length} premiers objets sont affichés. ${nb(left, fr`autre est`, fr`autres sont`)} dans l’archive (Télécharger).`}</p>`
    );
  for (const g of groups) {
    if (multi) {
      const path = g.path && g.x.parent && kbEntry(g.x.parent) ? `${kbEntry(g.x.parent).title} › ` : '';
      parts.push(
        `<div class="kb-sub"><i class="dot v-${g.x.verdict}"></i><b>${esc(g.own ? fr`Tableau de bord` : path + g.x.title)}</b><small>${esc(g.own ? fr`filtre commun et contrôles` : kbKind(g.x))}</small>${g.own ? '' : `<button class="btn quiet kb-go" type="button" data-go="${esc(g.x.key)}">${fr`Détail`}</button>`}</div>`
      );
    }
    if (!g.qs.length) {
      const todo = g.x.issues.find(i => i.kind === 'todo');
      parts.push(
        `<p class="kb-none${todo ? ' err' : ''}">${esc(todo ? fr`${ucfirst(todo.label)} : ${todo.detail}` : fr`Contenu sans requête (texte, image, liens) : à recréer tel quel.`)}</p>`
      );
      continue;
    }
    for (const q of g.qs) {
      const i = st.flat.push({ x: g.x, q }) - 1;
      const head = `<div class="stmt-head"><span class="kb-qtitle">${esc(q.title)}${what === 'dsl' && q.pattern ? ` <small>${esc(q.pattern)}</small>` : ''}<span class="vmini v-${q.verdict}">${esc(VERDICTS[q.verdict])}</span></span><span class="kb-acts">${what === 'dsl' ? `<button class="btn quiet kb-go" type="button" data-kb-bench="${i}" title="${fr`Traduire cette requête dans la section Requêtes`}">${fr`Ouvrir dans Requêtes`}</button>` : ''}<button class="icon-btn" type="button" data-kb-copy="${i}" data-what="${what}" title="${fr`Copier`}" aria-label="${fr`Copier ${what === 'dsl' ? fr`la requête DSL` : fr`le SQL`}`}">${ICON_COPY}</button></span></div>`;
      if (what === 'dsl')
        parts.push(`<div class="stmt">${head}<pre class="code">${hl(kbConsole(q), 'json')}</pre></div>`);
      else
        parts.push(
          `<div class="stmt">${head}${q.sql ? `<pre class="code">${holeLines(hl(q.sql, 'sql'), q.holes)}</pre>` : `<p class="kb-none err">${esc(q.error || fr`La traduction n’a pas produit de SQL.`)}</p>`}</div>`
        );
    }
  }
  return parts.join('');
}
// Remarques de la sélection : celles de l’objet et celles de ses requêtes, chaque remarque une fois avec les objets concernés
function kbNotes(sel) {
  const inv = S.kibana.inv;
  if (sel.overview) {
    return inv.prerequisites
      .map(p => ({ level: 'warn', title: p.label, detail: p.detail, where: [nb(p.objects, fr`objet`, fr`objets`)] }))
      .concat(
        inv.blockers.map(b => ({
          level: b.kind === 'todo' ? 'err' : 'warn',
          title: ucfirst(b.label),
          detail: '',
          where: [nb(b.objects, fr`objet`, fr`objets`)]
        }))
      )
      .concat(
        inv.source.errors.length
          ? [
              {
                level: 'warn',
                title: nb(inv.source.errors.length, fr`ligne illisible`, fr`lignes illisibles`),
                detail: inv.source.errors.slice(0, 5).join(fr` ; `),
                where: []
              }
            ]
          : []
      );
  }
  const multi = sel.x.type === 'dashboard';
  const map = new Map();
  const add = (level, title, detail, code, where) => {
    const k = `${level}|${title}|${detail}`;
    if (!map.has(k)) map.set(k, { level, title, detail, code, where: [] });
    if (where && !map.get(k).where.includes(where)) map.get(k).where.push(where);
  };
  for (const g of sel.groups) {
    const who = multi && !g.own ? g.x.title : '';
    for (const i of g.x.issues) add(KB_LEVEL[i.kind] || 'info', ucfirst(i.label), i.detail, null, who);
    for (const q of g.qs)
      for (const n of q.notes)
        add(
          n.level,
          n.title,
          n.detail,
          n.code,
          multi ? [who, q.title].filter(Boolean).join(' › ') : g.qs.length > 1 ? q.title : ''
        );
  }
  return [...map.values()].sort((a, b) => KB_RANK[a.level] - KB_RANK[b.level]);
}
function kbAnatomyHTML(sel) {
  const x = sel.x;
  const all = sel.groups.map(g => g.x);
  const uniq = list => [...new Set(list)];
  const params = uniq(
    all.flatMap(y =>
      y.queries.flatMap(q => (q.parameters || []).map(p => `{${p.name}:${(p.types || ['String'])[0]}} ← ${p.source}`))
    )
  );
  const rows = [
    [fr`Objet`, [kbKind(x)]],
    [fr`Identifiant`, [x.id]],
    [fr`Tableau de bord`, kbOwners(x)],
    [fr`Panneaux`, x.type === 'dashboard' ? kbKids(x).map(k => k.title) : []],
    [fr`Contrôles`, x.controls ? [nb(x.controls, fr`contrôle`, fr`contrôles`)] : []],
    [fr`Vue de données`, uniq(all.flatMap(y => y.views))],
    [fr`Table ClickHouse`, uniq(all.flatMap(y => y.tables))],
    [fr`Paramètres`, params],
    [fr`Champs cités`, uniq(all.flatMap(y => y.fields || [])).sort()]
  ].filter(([, list]) => list && list.length);
  return `<dl class="anatomy">${rows.map(([k, list]) => `<dt>${k}</dt><dd>${list.map(y => `<span class="chip">${esc(y)}</span>`).join('')}</dd>`).join('')}</dl>`;
}
// Le rapport sans données : le seul fichier de la page fait pour être envoyé
const kbShareHTML = () =>
  `<div class="kb-share"><p>${fr`Une traduction à faire corriger ? Ce rapport garde la forme des requêtes et les remarques, sans vos noms ni vos valeurs.`}</p><button class="btn" type="button" data-kb-share>${fr`Rapport sans données`}</button></div>`;
async function kbShare() {
  const st = S.kibana;
  const files = st.files.filter(f => f.text.trim());
  try {
    const version = ($('.version') || {}).textContent || '';
    const text = `${JSON.stringify(await shareAsync(files, cfg, version), null, 1)}\n`;
    if (downloads) saveFile('a-partager.json', text);
    else copyText(text, fr`Rapport`);
  } catch (e) {
    toast(fr`Erreur interne de l’inventaire : ${e.message}`);
  }
}
// Synthèse de l’inventaire : son rapport, sans le détail objet par objet que l’arbre montre déjà
function kbSynthesisMD(inv) {
  return inventoryMarkdown(inv)
    .split(/^(?=## )/m)
    .filter(sec => !/^## (Objets|Détail par objet|Objects|Details by object)\b/.test(sec))
    .join('')
    .replace(/^# .*\n+/, '');
}
function kbSQLText(sel) {
  return (
    sel.groups
      .filter(g => g.qs.some(q => q.sql))
      .map(
        g =>
          fr`-- ===== ${KB_TYPES[g.x.type]} : ${kbFlat(g.x.title)}\n${g.qs
            .filter(q => q.sql)
            .map(q => `-- ${kbFlat(q.title)} (${VERDICTS[q.verdict]})\n${q.sql}`)
            .join('\n\n')}`
      )
      .join('\n\n') + '\n'
  );
}
function addKibanaFiles(files) {
  const st = S.kibana;
  if (st.files.length === 1 && (st.files[0].example || !st.files[0].text.trim())) st.files = [];
  files.forEach(f => st.files.push({ name: f.name, text: f.text, status: kbFileStatus(f) }));
  st.active = st.files.length - files.length;
  st.sel = null;
  st.filter = '';
  $('#kb [data-role="filter"]').value = '';
  kbShowSource();
  runKibana(true);
}
function loadKibanaExample(i) {
  const e = examplesOf('kibana')[i];
  if (!e) return;
  const st = S.kibana;
  st.files = [exampleFile(e)];
  st.active = 0;
  st.sel = null;
  kbShowSource();
  runKibana(true);
}
function setupKibana() {
  const view = $('#kb');
  const st = S.kibana;
  st.ed = makeEditor(
    $('[data-role="editor"]', view),
    'json',
    () => ({
      label: fr`Export Kibana (NDJSON)`,
      placeholder: fr`Collez ici un export d’objets sauvegardés : un objet JSON par ligne, avec type, id et attributes.`
    }),
    text => {
      const f = st.files[st.active];
      if (f) {
        f.text = text;
        f.example = false;
        f.status = kbFileStatus(f);
      } else st.files.push({ name: 'export.ndjson', text });
      clearTimeout(setupKibana.h);
      setupKibana.h = setTimeout(() => runKibana(true), 300);
    }
  );
  st.ed.value = st.files[st.active].text;
  // Les exemples et l’ouverture de fichiers sont dans l’en-tête d’« Autres sources » (voir setupTools)
  $('[data-act="clear"]', view).addEventListener('click', () => {
    st.files = [{ name: 'export.ndjson', text: '' }];
    st.active = 0;
    st.mode = 'source';
    st.ed.value = '';
    runKibana();
    st.ed.focus();
  });
  $('[data-act="copy"]', view).addEventListener('click', () => {
    if (!st.inv) return;
    const t = kbSQLText(kbSelection());
    if (t.trim()) copyText(t, 'SQL');
    else toast(fr`Aucune requête SQL pour cet objet.`);
  });
  $('[data-act="export"]', view).addEventListener('click', () => {
    const inv = st.inv;
    if (!inv) return;
    const files = inventorySQLFiles(inv)
      .map(f => ({ name: `sql/${f.name}`, content: f.content }))
      .concat([
        { name: 'inventaire/inventaire.md', content: inventoryMarkdown(inv) },
        { name: 'inventaire/inventaire.csv', content: inventoryCSV(inv) },
        { name: 'inventaire/inventaire.html', content: inventoryHTML(inv, fr`Inventaire Kibana`) },
        { name: 'passerelle.yaml', content: configToYAML(cfg) }
      ]);
    saveFile('passerelle-kibana.zip', makeZip(files));
  });
  const filter = $('[data-role="filter"]', view);
  filter.addEventListener('input', () => {
    st.filter = filter.value;
    renderKbBrowse(view);
  });
  view.addEventListener('click', e => {
    const t = e.target.closest(
      '[data-bd],[data-bd-side],[data-bd-table],[data-key],[data-go],[data-tab],[data-mode],[data-file],[data-close],[data-kb-copy],[data-kb-bench],[data-load-example],[data-kb-stop],[data-kb-retry],[data-kb-share]'
    );
    if (!t) return;
    if (t.dataset.kbStop !== undefined) {
      st.pending = null;
      st.stopped = true;
      inventoryStop();
      renderKibana();
      return;
    }
    if (t.dataset.kbShare !== undefined) {
      kbShare();
      return;
    }
    if (t.dataset.kbRetry !== undefined) {
      runKibana(true);
      return;
    }
    if (t.dataset.close !== undefined) {
      e.stopPropagation();
      st.files.splice(+t.dataset.close, 1);
      if (!st.files.length) st.files.push({ name: 'export.ndjson', text: '' });
      st.active = Math.min(st.active, st.files.length - 1);
      kbShowSource();
      runKibana(true);
      return;
    }
    if (t.dataset.key) {
      kbSelect(t.dataset.key);
      if (matchMedia('(max-width: 900px)').matches)
        $('.pane-out', view).scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    if (t.dataset.go) {
      // Depuis le rendu, le titre d’un panneau ouvre sa requête
      if (t.classList.contains('bd-title')) st.tab = 'sql';
      kbSelect(t.dataset.go, true);
      return;
    }
    if (t.dataset.bdTable !== undefined) {
      const k = t.dataset.bdTable;
      if (!st.tables.delete(k)) st.tables.add(k);
      const top = $('[data-role="out"]', view).scrollTop;
      renderKbOut(view);
      $('[data-role="out"]', view).scrollTop = top;
      const b = $(`[data-bd-table="${CSS.escape(k)}"]`, view);
      if (b) b.focus();
      return;
    }
    if (t.dataset.bdSide) {
      st.side = t.dataset.bdSide;
      renderKbOut(view);
      return;
    }
    if (t.dataset.bd) {
      const act = t.dataset.bd;
      if (act === 'load') $('#kb-data').click();
      else if (act === 'copy') copyText(kbVerifyCmd(), fr`Commande`);
      else {
        if (act === 'drop') st.data = null;
        else if (act === 'how') st.how = !st.how;
        else st.wide = !st.wide;
        renderKbOut(view);
        const again = $(`[data-bd="${act}"]`, view);
        if (again) again.focus();
      }
      return;
    }
    if (t.dataset.tab) {
      st.tab = t.dataset.tab;
      renderKbOut(view);
      return;
    }
    if (t.dataset.mode) {
      st.mode = t.dataset.mode;
      renderKibana();
      if (st.mode === 'source') st.ed.focus();
      return;
    }
    if (t.dataset.file !== undefined) {
      st.active = +t.dataset.file;
      st.ed.value = st.files[st.active].text;
      renderKibana();
      return;
    }
    if (t.dataset.kbCopy !== undefined) {
      const it = st.flat[+t.dataset.kbCopy];
      if (it) t.dataset.what === 'dsl' ? copyText(kbConsole(it.q), fr`Requête`) : copyText(it.q.sql, 'SQL');
      return;
    }
    if (t.dataset.kbBench !== undefined) {
      // La requête reconstituée part dans la section Requêtes, où elle se modifie et se retraduit
      const it = st.flat[+t.dataset.kbBench];
      if (!it) return;
      const slug =
        kbNorm(`${it.x.title} ${it.x.queries.length > 1 ? it.q.title : ''}`)
          .replace(/[^a-z0-9]+/g, '_')
          .replace(/^_+|_+$/g, '')
          .slice(0, 50) || 'requete';
      if (it.q.pattern) {
        S.dsl.index = it.q.pattern;
        $('#view-dsl [data-role="index"]').value = it.q.pattern;
      }
      addFiles('dsl', [{ name: `${slug}.json`, text: kbConsole(it.q) }]);
      show('dsl');
      return;
    }
    if (t.dataset.loadExample !== undefined) loadKibanaExample(+t.dataset.loadExample);
  });
  // Clavier : flèches dans l’arbre, flèches entre les onglets
  $('[data-role="tree"]', view).addEventListener('keydown', e => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const rows = $$('.kb-row', view);
    if (!rows.length) return;
    e.preventDefault();
    const i = rows.findIndex(r => r === document.activeElement || r.getAttribute('aria-selected') === 'true');
    const j =
      e.key === 'Home'
        ? 0
        : e.key === 'End'
          ? rows.length - 1
          : Math.max(0, Math.min(rows.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)));
    kbSelect(rows[j].dataset.key, true);
  });
  // Rendu : feuille de style, infobulle, données d’un rapport, et tracé à la largeur du panneau
  const css = document.createElement('style');
  css.textContent = BOARD_CSS;
  document.head.append(css);
  boardHover($('[data-role="out"]', view));
  $('#kb-data').addEventListener('change', e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (f) kbLoadData(f);
  });
  let drawn = 0;
  new ResizeObserver(() => {
    const w = $('[data-role="out"]', view).clientWidth;
    if (!w || Math.abs(w - drawn) < 8 || !st.inv) return;
    drawn = w;
    if (kbTab(kbSelection()) === 'board') renderKbOut(view);
  }).observe($('[data-role="out"]', view));
  st.files.forEach(f => {
    f.status = kbFileStatus(f);
  });
  runKibana();
}

/* ---------- Accueil : une barre, la bonne section ---------- */
/*
 * La barre sert à dire ce qu’on veut faire : une ligne, INTENT_MAX_CHARS caractères au plus, lettres, chiffres et
 * ponctuation simple (moteur, intentClean). Pendant la frappe, elle propose des phrases toutes faites (intentSuggest),
 * chacune liée à sa section ; Tab en reprend une, Entrée ouvre sa section. Un contenu collé (requête, pipeline,
 * journal) n’entre pas dans la barre : reconnu (intentSniff), il peut s’ouvrir dans son banc ; un fichier se dépose.
 * En mode servi, AI help peut être consulté quand l’aiguillage hésite, sur demande seulement, et seule la phrase part
 * (POST /v1/ai-help/intent).
 */
const ASK = { text: '', route: intentRoute(''), phrases: [], pasted: null, sel: 0, opts: [], ai: null, browse: false };
// Barre vide, ouverte d’un clic ou de ↓ : les exemples, à choisir directement
const ASK_EXAMPLES = lazy(() =>
  INTENT_PHRASES.filter(p => p.ex).map(p => ({
    text: p.text,
    id: p.id,
    tab: p.tab,
    parts: [{ t: p.text, hit: false }]
  }))
);
// Le contenu collé s’ouvre dans le banc de sa section ; les autres outils reçoivent le texte tel quel
const ASK_BENCH = { dsl: 'dsl', logs: 'logs', 'ingest-ls': 'ls', 'ingest-es': 'ingest' };
// L’icône d’une destination : celle de sa section dans la navigation
const askIcon = id => {
  const s = $(`.nav-item[data-view="${id === 'kibana' ? 'kibana' : navOf(intentDestination(id).to.view)}"] svg`);
  return s ? s.outerHTML : '';
};
const askTabLabel = (id, tab) => {
  const kind = ASK_BENCH[id] || (id === 'kibana' ? 'kibana' : '');
  const list = kind === 'kibana' ? KB_TABS.object : TABS[kind] || [];
  const t = list.find(x => x[0] === tab);
  return t ? t[1] : '';
};
function askOptions() {
  const opts = [];
  if (ASK.pasted) {
    if (ASK.pasted.sniff) opts.push({ pasted: ASK.pasted, dest: ASK.pasted.sniff.id });
    return opts;
  }
  if (!ASK.text.trim()) return ASK.browse ? ASK_EXAMPLES.map(ph => ({ phrase: ph, dest: ph.id, tab: ph.tab })) : opts;
  const r = ASK.route;
  const ai = ASK.ai && ASK.ai.text === ASK.text ? ASK.ai : null;
  if (ai && ai.dest) opts.push({ dest: ai.dest, ai });
  for (const ph of ASK.phrases) opts.push({ phrase: ph, dest: ph.id, tab: ph.tab });
  // Sans phrase proposée, les sections que désigne l’aiguillage libre
  if (!ASK.phrases.length)
    for (const x of r.results.slice(0, 4)) if (!opts.some(o => o.dest === x.id)) opts.push({ dest: x.id, tab: x.tab });
  // AI help, quand l’aiguillage local hésite : en mode servi seulement (le navigateur ne joint jamais le modèle)
  if (SERVER_CFG && !r.confident && ASK.text.trim().length >= 4 && !(ai && (ai.done || ai.busy)))
    opts.push({ askAI: true });
  if (ai && (ai.busy || ai.error || (ai.done && !ai.dest))) opts.push({ aiState: ai });
  return opts;
}
function askOptionHTML(o, i) {
  const attrs = `class="ask-opt${o.ai || o.askAI || o.aiState ? ' ai' : ''}${o.pasted ? ' content' : ''}" role="option" id="ask-opt-${i}" aria-selected="${i === ASK.sel}" data-i="${i}"`;
  if (o.askAI)
    return `<li ${attrs}><span class="ask-opt-ico">✦</span><span>${fr`<b>Demander à AI help</b>`}<small>${fr`Aucune section ne se détache : le modèle d’AI help choisit parmi elles. Seule votre phrase part, masquée.`}</small></span><span class="ask-side"><kbd>↵</kbd></span></li>`;
  if (o.aiState) {
    const a = o.aiState;
    const body = a.busy
      ? `${fr`<b>AI help réfléchit…</b>`}<small>${fr`Le modèle choisit parmi les sections de Passerelle.`}</small>`
      : a.error
        ? `${fr`<b>AI help n’a pas pu répondre</b>`}<small>${esc(a.error)}</small>`
        : `${fr`<b>AI help ne voit pas de section pour cette demande</b>`}<small>${esc(a.reason || fr`Choisissez une phrase proposée.`)}</small>`;
    return `<li class="ask-opt ai" role="presentation" data-i="${i}"><span class="ask-opt-ico">${a.busy ? '<span class="ask-spin"></span>' : '✦'}</span><span>${body}</span><span></span></li>`;
  }
  const d = intentDestination(o.dest);
  const tab = o.tab ? askTabLabel(o.dest, o.tab) : '';
  let title;
  let extra;
  if (o.pasted) {
    title = `<span class="ask-tag">${esc(o.pasted.sniff.label)}</span>${fr`Ouvrir dans ${esc(d.path)}`}`;
    extra = fr`Non collé dans la barre : ${o.pasted.lines} ligne${o.pasted.lines > 1 ? 's' : ''} vont directement dans la section, traduites dans votre navigateur.`;
  } else if (o.phrase) {
    // La phrase proposée, les mots tapés en gras
    title = `<span class="ask-phrase">${o.phrase.parts.map(p => (p.hit ? `<b>${esc(p.t)}</b>` : esc(p.t))).join('')}</span>`;
    extra = d.needs ? fr`Il vous faudra ${d.needs}.` : '';
  } else if (o.ai) {
    title = `<span class="ask-tag ai">✦ AI help</span>${esc(d.title)}`;
    extra = fr`${o.ai.reason ? `${o.ai.reason} · ` : ''}confiance ${Math.round(o.ai.confidence * 100)} %`;
  } else {
    title = esc(d.title);
    extra = d.needs ? fr`Il vous faudra ${d.needs}.` : '';
  }
  const sub = `${o.phrase ? '→ ' : ''}${[d.path, tab && fr`onglet ${tab}`].filter(Boolean).join(' · ')}`;
  return `<li ${attrs}><span class="ask-opt-ico">${askIcon(o.dest)}</span><span><b>${title}</b><small>${esc(sub)}</small>${extra ? `<small class="need">${esc(extra)}</small>` : ''}</span><span class="ask-side">${o.phrase ? `${fr`<kbd title="Reprendre la phrase">Tab</kbd>`}${fr`Reprendre la phrase`}">Tab</kbd>` : ''}<kbd>↵</kbd></span></li>`;
}
function renderAsk() {
  const list = $('#ask-list');
  const input = $('#ask-input');
  ASK.opts = askOptions();
  if (ASK.sel >= ASK.opts.length) ASK.sel = 0;
  const open = (!!ASK.text.trim() || !!ASK.pasted || ASK.browse) && document.activeElement === input;
  let html = ASK.opts.map(askOptionHTML).join('');
  if (ASK.pasted && !ASK.pasted.sniff)
    html = `<li class="ask-none" role="presentation">${fr`<b>Trop long pour la barre</b> (${INTENT_MAX_CHARS} caractères au plus). Pour un fichier, déposez-le au-dessus.`}</li>`;
  else if (!ASK.opts.length && ASK.text.trim())
    html = `<li class="ask-none" role="presentation">${fr`<b>Aucune phrase ne correspond.</b> Essayez : requête, Kibana, journal, Logstash, mappings, alertes…`}</li>`;
  list.innerHTML = html;
  list.hidden = !open || !html;
  input.setAttribute('aria-expanded', String(!list.hidden));
  $('#ask').classList.toggle('open', !list.hidden);
  const cur = ASK.opts[ASK.sel];
  if (cur && !cur.aiState && !list.hidden) input.setAttribute('aria-activedescendant', `ask-opt-${ASK.sel}`);
  else input.removeAttribute('aria-activedescendant');
  // Compteur, quand la borne approche
  const n = ASK.text.length;
  const count = $('[data-role="ask-count"]');
  count.hidden = n < INTENT_MAX_CHARS * 0.7;
  count.textContent = `${n} / ${INTENT_MAX_CHARS}`;
}
function askInput() {
  const input = $('#ask-input');
  // Seuls lettres, chiffres et ponctuation simple restent, dans la borne (le service applique la même règle)
  const clean = intentClean(input.value);
  if (clean !== input.value) input.value = clean;
  ASK.text = clean;
  ASK.pasted = null;
  ASK.route = intentRoute(clean);
  ASK.phrases = intentSuggest(clean);
  ASK.sel = 0;
  renderAsk();
}
// Collage : une phrase courte entre (nettoyée) ; un contenu n’entre pas, la page propose de l’ouvrir dans sa section
function askPaste(e) {
  const t = (e.clipboardData && e.clipboardData.getData('text')) || '';
  const input = $('#ask-input');
  const room = INTENT_MAX_CHARS - input.value.length + (input.selectionEnd - input.selectionStart);
  if (!/[\r\n]/.test(t.trim()) && t.length <= room) return;
  e.preventDefault();
  const sniff = intentSniff(t);
  ASK.pasted = { sniff, text: sniff ? t : '', lines: t.split(/\r?\n/).filter(l => l.trim()).length };
  ASK.sel = 0;
  renderAsk();
}
// Ouvre une destination : l’outil ou le banc, le contenu apporté, l’onglet demandé ; sinon, ce qu’il faudra fournir
function askGo(id, o = {}) {
  const d = intentDestination(id);
  if (!d) return;
  const { view, tool, ingestTool, anchor } = d.to;
  if (ingestTool && S.ingestTool !== ingestTool) $(`#view-ingest [data-ingest="${ingestTool}"]`).click();
  if (tool && S.tools.tool !== tool) pickTool(tool);
  if (o.text) {
    if (ASK_BENCH[id]) addFiles(ASK_BENCH[id], [{ name: BENCH[ASK_BENCH[id]].file, text: o.text }]);
    else if (id === 'kibana') addKibanaFiles([{ name: 'export.ndjson', text: o.text }]);
    else if (tool) {
      S.tools.texts[tool] = o.text;
      S.tools.ed.value = o.text;
      runTool();
    }
  }
  const kind = ASK_BENCH[id];
  if (o.tab && kind && TABS[kind].some(t => t[0] === o.tab)) {
    S[kind].tab = o.tab;
    render(kind);
  } else if (o.tab && id === 'kibana') {
    S.kibana.tab = o.tab;
    renderKibana();
  }
  show(view);
  if (anchor) openSection(anchor.replace(/^cfg-/, ''));
  const pane = anchor ? $(`#${anchor}`) : dropPane();
  if (pane) {
    pane.classList.remove('arrive');
    void pane.offsetWidth;
    pane.classList.add('arrive');
  }
  toast(
    o.text ? fr`${d.path} : contenu ouvert et traduit` : d.needs ? fr`${d.path} : il vous faudra ${d.needs}.` : d.path,
    o.text || !d.needs ? 2600 : 6500
  );
}
async function askAI() {
  const text = ASK.text.trim();
  ASK.ai = { text: ASK.text, busy: true };
  renderAsk();
  const done = patch => {
    if (ASK.ai && ASK.ai.text === ASK.text) ASK.ai = Object.assign({ text: ASK.text, done: true }, patch);
    ASK.sel = 0;
    renderAsk();
  };
  try {
    const r = await fetch('/v1/ai-help/intent', {
      method: 'POST',
      headers: Object.assign(
        { 'content-type': 'application/json' },
        AIH.token ? { authorization: `Bearer ${AIH.token}` } : {}
      ),
      body: JSON.stringify({ text })
    });
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) {
      // Le jeton de portée ai_help se saisit une fois, comme dans le panneau d’AI help, et reste en mémoire seulement
      const form = $('#ask-token');
      form.hidden = false;
      $('input', form).focus();
      return done({ error: fr`le service demande un jeton de l’API (portée ai_help) : saisissez-le sous la barre.` });
    }
    if (r.status === 503)
      return done({ error: fr`${j.error || fr`AI help est désactivé`} — voir Réglages › AI help.` });
    if (!r.ok) return done({ error: j.error || `HTTP ${r.status}` });
    // Le service a déjà contrôlé la réponse ; une destination que la page ne connaît pas vaut « aucune »
    done({
      dest: intentDestination(j.destination) ? j.destination : null,
      confidence: Number(j.confidence) || 0,
      reason: String(j.reason || '')
    });
  } catch (e) {
    done({ error: e.message });
  }
}
function askActivate(i) {
  const o = ASK.opts[i === undefined ? ASK.sel : i];
  if (!o || o.aiState) return;
  if (o.askAI) {
    askAI();
    return;
  }
  const text = o.pasted ? o.pasted.text : '';
  if (o.pasted) {
    ASK.pasted = null;
    renderAsk();
  }
  askGo(o.dest, { text, tab: o.tab });
}
function setupHome() {
  const input = $('#ask-input');
  const list = $('#ask-list');
  input.maxLength = INTENT_MAX_CHARS;
  onLang(() => {
    input.placeholder = ASK_EXAMPLES[0].text;
  });
  // Exemples qui défilent dans la barre vide
  let ph = 0;
  setInterval(() => {
    if (S.view !== 'home' || input.value) return;
    ph = (ph + 1) % ASK_EXAMPLES.length;
    input.placeholder = ASK_EXAMPLES[ph].text;
  }, 3800);
  input.addEventListener('input', askInput);
  input.addEventListener('paste', askPaste);
  input.addEventListener('focus', renderAsk);
  input.addEventListener('pointerdown', () => {
    ASK.browse = true;
    setTimeout(renderAsk);
  });
  input.addEventListener('blur', () =>
    setTimeout(() => {
      if (document.activeElement !== input) ASK.browse = false;
      renderAsk();
    }, 150)
  );
  input.addEventListener('keydown', e => {
    const n = ASK.opts.length;
    const cur = ASK.opts[ASK.sel];
    if (e.key === 'ArrowDown' && list.hidden && !ASK.text.trim() && !ASK.pasted) {
      e.preventDefault();
      ASK.browse = true;
      ASK.sel = 0;
      renderAsk();
    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && n && !list.hidden) {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      // Les lignes d’état d’AI help ne se choisissent pas
      for (let k = 0; k < n; k++) {
        ASK.sel = (ASK.sel + step + n) % n;
        if (!ASK.opts[ASK.sel].aiState) break;
      }
      renderAsk();
      const li = $(`#ask-opt-${ASK.sel}`);
      if (li) li.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Tab' && !e.shiftKey && cur && cur.phrase && !list.hidden && input.value !== cur.phrase.text) {
      // Tab reprend la phrase proposée dans la barre, comme une complétion
      e.preventDefault();
      input.value = cur.phrase.text;
      askInput();
    } else if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      askActivate();
    } else if (e.key === 'Escape') {
      if (!list.hidden) {
        list.hidden = true;
        input.setAttribute('aria-expanded', 'false');
        $('#ask').classList.remove('open');
      } else {
        input.value = '';
        askInput();
      }
    }
  });
  // mousedown : le choix se fait avant que la barre ne perde le focus
  list.addEventListener('mousedown', e => {
    const li = e.target.closest('[data-i]');
    if (!li) return;
    e.preventDefault();
    ASK.sel = +li.dataset.i;
    askActivate();
  });
  $('[data-act="ask-go"]').addEventListener('click', () => {
    if (!ASK.text.trim() && !ASK.pasted) {
      input.focus();
      return;
    }
    if (!ASK.opts.length) ASK.opts = askOptions();
    askActivate();
  });
  $('#ask-token').addEventListener('submit', e => {
    e.preventDefault();
    const field = $('#ask-token input');
    AIH.token = field.value.trim();
    field.value = '';
    $('#ask-token').hidden = true;
    input.focus();
    if (AIH.token) askAI();
  });
  // L’action principale de l’accueil : des fichiers, ou un dossier (un lot)
  for (const [act, id, folder] of [
    ['home-files', '#home-files', false],
    ['home-folder', '#home-folder', true]
  ]) {
    const fi = $(id);
    $(`[data-act="${act}"]`).addEventListener('click', () => fi.click());
    fi.addEventListener('change', async () => {
      const items = [...fi.files];
      fi.value = '';
      if (items.length) await bringFiles(items, folder);
    });
  }
  // Pas de fichier sous la main : un petit lot, prêt à parcourir. Sans mapping, dont le schéma resterait ensuite pour les
  // vrais fichiers ; et sans question à la fermeture, il n’y a rien à perdre
  $('[data-act="home-example"]').addEventListener('click', () => {
    const pick = (kind, i) => examplesOf(kind)[i];
    const files = [pick('dsl', 0), pick('dsl', 2), pick('kibana', 0), pick('ls', 1), pick('logs', 0)];
    openLot(
      files.map(f => ({ name: `${fr`exemple`}/${f.file}`, text: f.text })),
      []
    );
    LOT.saved = true;
  });
  // Ctrl+K (ou Cmd+K), ou « / » hors d’un champ : retour à l’accueil, la barre prête
  document.addEventListener('keydown', e => {
    const field = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable;
    if (((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) || (e.key === '/' && !field && !e.ctrlKey)) {
      e.preventDefault();
      show('home');
      input.focus();
      input.select();
    }
  });
}

/* ---------- Lot : plusieurs fichiers, une synthèse, une archive ---------- */
/*
 * Un dossier, ou des fichiers de plusieurs sections : chaque fichier va aussi dans sa section (« Ouvrir » y mène,
 * traduit), et la vue Lot donne un verdict par fichier et une seule archive, un dossier par section et un rapport.
 * Un passerelle.yaml dans un lot n’est pas importé : la configuration se change sur sa page, explicitement.
 */
// saved : l’archive a été téléchargée ; quitter la page ne perd plus rien
const LOT = { rows: [], root: '', schema: null, saved: true };
// Causes d’un fichier : [{ id, level, title }], une fois chacune, pour ranger le lot par ce qui reste à faire
const kbCauses = inv =>
  inv.blockers
    .map(b => ({ id: b.label, level: 'err', title: ucfirst(b.label) }))
    .concat(actionsOf(inv.entries.flatMap(e => e.queries.flatMap(q => q.notes))));
const kbVerdict = inv => (inv.entries.length ? worstOf(inv.entries.map(e => e.verdict)) : 'unrecognized');
// Verdict de chaque fichier du lot. Un gros export Kibana a le sien plus tard, sans bloquer les autres.
function lotJudge() {
  const { rows } = LOT;
  for (const r of rows) {
    if (!r.kind) continue;
    if (r.kind !== 'kibana' || !isLarge([r.file])) {
      Object.assign(r, lotVerdict(r.kind, r.file));
      continue;
    }
    r.verdict = 'pending';
    r.causes = [];
    inventoryAsync([r.file], cfg).then(
      inv => {
        if (LOT.rows !== rows) return;
        Object.assign(r, inv ? { verdict: kbVerdict(inv), causes: kbCauses(inv) } : { verdict: 'unrecognized' });
        renderLot();
      },
      () => {
        r.verdict = 'unrecognized';
        if (LOT.rows === rows) renderLot();
      }
    );
  }
}
function lotVerdict(kind, f) {
  const of = r => ({ verdict: verdictOf(r), causes: actionsOf(r.notes) });
  try {
    if (BENCH[kind]) return of(translate(kind, f));
    if (kind === 'kibana') {
      const inv = kibanaInventory([f.text], cfg, { names: [f.name] });
      return { verdict: kbVerdict(inv), causes: kbCauses(inv) };
    }
    const r = TOOLS[kind].run(f.text);
    return { verdict: r.error ? 'unrecognized' : r.verdict || 'review', causes: actionsOf(r.notes) };
  } catch {
    return { verdict: 'unrecognized', causes: [] };
  }
}
// Le même manque dans vingt fichiers se règle une fois : les causes, de la plus répandue à la plus rare
const LOT_CAUSES = 5;
function lotCausesHTML() {
  const causes = batchCauses(LOT.rows);
  if (!causes.length) return '';
  const fileList = files =>
    files
      .slice(0, 3)
      .map(i => `<button type="button" data-lot-open="${i}">${esc(LOT.rows[i].name)}</button>`)
      .join('') +
    (files.length > 3 ? `<span>${fr`et ${files.length - 3} autre${files.length > 4 ? 's' : ''}`}</span>` : '');
  const item = c =>
    `<li class="${c.level}"><b>${esc(c.title)}</b><span class="n">${fr`${c.files.length} fichier${c.files.length > 1 ? 's' : ''}`}</span><span class="lot-files">${fileList(c.files)}</span></li>`;
  const rest = causes.slice(LOT_CAUSES);
  return `<h2>${fr`Par où commencer`}</h2><ol>${causes.slice(0, LOT_CAUSES).map(item).join('')}</ol>${rest.length ? `<details><summary>${fr`${rest.length} autre${rest.length > 1 ? 's' : ''}`}</summary><ol>${rest.map(item).join('')}</ol></details>` : ''}`;
}
function openLot(all, refusedAll) {
  // Un dossier : son nom en titre, retiré des chemins (affichage et archive)
  const tops = new Set(all.concat(refusedAll).map(f => (/^([^/]+)\//.exec(f.name) || [])[1] || ''));
  const root = tops.size === 1 ? [...tops][0] : '';
  const strip = n => (root ? n.slice(root.length + 1) : n);
  const files = all.map(f => ({ name: strip(f.name), text: f.text }));
  const refused = refusedAll.map(f => ({
    name: strip(f.name),
    get reason() {
      return f.reason;
    }
  }));
  const rows = [];
  const groups = {};
  for (const f of files) {
    if (isConfigFile(f)) {
      rows.push({
        name: f.name,
        get reason() {
          return fr`configuration : à importer depuis Réglages`;
        }
      });
      continue;
    }
    let k = fileKind(f);
    if (k === 'tools') k = S.tools.tool;
    (groups[k] = groups[k] || []).push(f);
    rows.push({ name: f.name, kind: k, file: f });
  }
  // Les mappings du lot disent le type des colonnes : ils servent aussitôt à ses requêtes, et la vue Lot le dit
  LOT.schema = null;
  if (groups.schema) {
    const r = schemaFromElastic(groups.schema.map(f => schemaText(f.text)).join('\n'), cfg, {});
    const made = r.error || r.empty ? null : batchConfig(cfg, r.profiles);
    if (made) {
      LOT.schema = { tables: made.tables, before: cfg };
      useConfig(made.cfg);
    }
  }
  // Chaque fichier entre aussi dans sa section ; un outil d’« Autres sources » ne garde que le dernier
  for (const [k, list] of Object.entries(groups)) {
    if (BENCH[k]) addFiles(k, list);
    else if (k === 'kibana') addKibanaFiles(list);
    else S.tools.texts[k] = list[list.length - 1].text;
  }
  rows.push(...refused);
  // Par section, dans l’ordre de la page, puis par nom ; les fichiers écartés à la fin
  const order = Object.keys(BATCH_SECTIONS);
  const rank = r => (r.kind ? order.indexOf(r.kind) : order.length);
  rows.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name, 'fr'));
  LOT.rows = rows;
  LOT.root = root;
  LOT.saved = false;
  lotJudge();
  renderLot();
  show('lot');
}
function renderLot() {
  const view = $('#view-lot');
  const { counts } = batchReport(LOT.rows);
  const n = LOT.rows.length;
  $('[data-role="lot-title"]', view).textContent = LOT.root
    ? fr`Lot « ${LOT.root} » : ${n} fichier${n > 1 ? 's' : ''}`
    : fr`Lot de ${n} fichier${n > 1 ? 's' : ''}`;
  $('[data-role="lot-sub"]', view).textContent = `${[
    [counts.ready, fr`prêt${counts.ready > 1 ? 's' : ''}`],
    [counts.review, fr`à vérifier`],
    [counts.todo, fr`à reprendre`],
    [counts.unrecognized, fr`non reconnu${counts.unrecognized > 1 ? 's' : ''}`],
    [counts.skipped, fr`écarté${counts.skipped > 1 ? 's' : ''}`],
    [counts.pending, fr`en cours de calcul`]
  ]
    .filter(([n]) => n)
    .map(([n, what]) => `${n} ${what}`)
    .join(', ')}.`;
  const total = n - counts.skipped || 1;
  $('[data-role="lot-gauge"]', view).innerHTML =
    `<span class="c-ok" style="width:${(100 * counts.ready) / total}%"></span><span class="c-approx" style="width:${(100 * counts.review) / total}%"></span><span class="c-ko" style="width:${(100 * (counts.todo + counts.unrecognized)) / total}%"></span>`;
  const causes = $('[data-role="lot-causes"]', view);
  causes.innerHTML = lotCausesHTML();
  causes.hidden = !causes.innerHTML;
  $('[data-role="lot-rows"]', view).innerHTML = LOT.rows
    .map((r, i) =>
      r.kind
        ? `<tr><td class="mono">${esc(r.name)}</td><td>${esc(BATCH_SECTIONS[r.kind].label)}</td><td><span class="verdict-chip v-${r.verdict}"><i></i>${verdictLabel(r.verdict)}</span></td><td><button class="btn quiet" type="button" data-lot-open="${i}">${fr`Ouvrir`}</button></td></tr>`
        : `<tr class="skipped"><td class="mono">${esc(r.name)}</td><td colspan="2">${fr`Écarté : ${esc(r.reason)}`}</td><td></td></tr>`
    )
    .join('');
  const box = $('[data-role="lot-schema"]', view);
  box.hidden = !LOT.schema;
  if (LOT.schema)
    $('span', box).innerHTML =
      `${fr`<b>Schéma du lot appliqué :</b> ${LOT.schema.tables.map(t => `${fr`<code>${esc(t.name)}</code> (${t.columns} colonne${t.columns > 1 ? 's' : ''})`}`).join(', ')}. Les traductions suivent le type réel des colonnes.`}`;
  $('[data-act="lot-zip"]', view).disabled = !LOT.rows.some(r => r.kind) || LOT.rows.some(r => r.verdict === 'pending');
}
// Ouvre un fichier du lot dans sa section
function lotOpen(i) {
  const r = LOT.rows[i];
  if (!r || !r.kind) return;
  const k = r.kind;
  if (BENCH[k]) {
    const st = S[k];
    const at = st.files.findIndex(f => f.name === r.file.name && f.text === r.file.text);
    if (at >= 0) st.active = at;
    st.ed.value = st.files[st.active].text;
    run(k);
    if (k === 'ls' || k === 'ingest') $(`#view-ingest [data-ingest="${k}"]`).click();
    show(k === 'ls' || k === 'ingest' ? 'ingest' : k);
    return;
  }
  if (k !== 'kibana') S.tools.texts[k] = r.file.text;
  // Le sélecteur d’« Autres sources » relit le texte de l’outil et le traduit
  if (S.tools.tool === k && k !== 'kibana') {
    S.tools.ed.value = r.file.text;
    runTool();
  } else pickTool(k);
  show('tools');
}
// L’archive du lot : un dossier par section (ses traductions, ses remarques), le rapport, la configuration
async function lotZip() {
  const files = [];
  const kinds = [...new Set(LOT.rows.filter(r => r.kind).map(r => r.kind))];
  for (const k of kinds) {
    const list = LOT.rows.filter(r => r.kind === k).map(r => r.file);
    const dir = BATCH_SECTIONS[k].dir;
    let part = [];
    if (BENCH[k]) part = kindFiles(k, list);
    else if (k === 'kibana') {
      const inv = isLarge(list)
        ? await inventoryAsync(list, cfg)
        : kibanaInventory(
            list.map(f => f.text),
            cfg,
            { names: list.map(f => f.name) }
          );
      if (!inv) return;
      part = inventorySQLFiles(inv)
        .map(f => ({ name: `sql/${f.name}`, content: f.content }))
        .concat([
          { name: 'inventaire/inventaire.md', content: inventoryMarkdown(inv) },
          { name: 'inventaire/inventaire.html', content: inventoryHTML(inv, fr`Inventaire Kibana`) }
        ]);
    } else
      for (const f of list) {
        const r = TOOLS[k].run(f.text);
        (r.files || []).forEach(x =>
          part.push({ name: `${base(f.name)}/${x.name.replace(/^[^/]+\//, '')}`, content: x.content })
        );
      }
    part
      .filter(x => x.name !== 'passerelle.yaml')
      .forEach(x => files.push({ name: batchSafeName(`${dir}/${x.name}`), content: x.content }));
  }
  files.push({ name: 'RAPPORT.md', content: batchReport(LOT.rows).markdown });
  files.push({ name: 'passerelle.yaml', content: configToYAML(cfg) });
  saveFile('passerelle-lot.zip', makeZip(batchUnique(files)));
  LOT.saved = true;
}
function setupLot() {
  // Rien n’est gardé dans le navigateur : fermer l’onglet perd le lot, sauf si son archive est téléchargée
  window.addEventListener('beforeunload', e => {
    if (!LOT.saved) e.preventDefault();
  });
  const view = $('#view-lot');
  view.addEventListener('click', e => {
    const b = e.target.closest('[data-lot-open],[data-act]');
    if (!b) return;
    if (b.dataset.lotOpen !== undefined) lotOpen(+b.dataset.lotOpen);
    else if (b.dataset.act === 'lot-zip') lotZip();
    else if (b.dataset.act === 'lot-schema-off') {
      useConfig(LOT.schema.before);
      LOT.schema = null;
      lotJudge();
      renderLot();
    } else if (b.dataset.act === 'lot-home') show('home');
  });
}

// Ce que le module d’AI help lit et appelle dans la page (src/ui/aihelp/) : l’état, la configuration, les rendus
const APP = {
  S,
  AIH,
  get cfg() {
    return cfg;
  },
  get lang() {
    return lang();
  },
  SERVER_CFG,
  run,
  render,
  renderTools,
  renderKbOut,
  show,
  esc,
  hl,
  holeLines,
  benchRoot,
  zip: makeZip,
  save: saveFile
};
const VIEWS = ['home', 'kibana', 'dsl', 'logs', 'ingest', 'tools', 'config', 'api', 'arch', 'lot'];
// L’entrée de navigation d’une vue : l’architecture est sous « Docs », un lot vient de l’accueil
// Kibana et « Autres sources » partagent une vue : l’outil choisi dit laquelle des deux entrées est ouverte
const NAV_OF = { arch: 'api', lot: 'home' };
const navOf = view => (view === 'tools' && S.tools.tool === 'kibana' ? 'kibana' : NAV_OF[view] || view);
// Ouvre l’une des deux entrées ; « Autres » reprend le dernier outil qui n’est pas Kibana
function pickTool(k) {
  const st = S.tools;
  st.tool = k;
  if (k !== 'kibana') store.set('tool', k);
  st.ed.value = st.texts[k] || '';
  runTool();
}
const otherTool = () => {
  const k = store.get('tool', 'grafana');
  return TOOLS[k] && k !== 'kibana' ? k : 'grafana';
};
// history : 'push' (défaut), 'replace' ou 'none'. L’adresse suit la section (#dsl, #tools…) : le bouton Précédent du
// navigateur ramène à l’accueil après un aiguillage, et un lien peut ouvrir une section précise
function show(view, history = 'push') {
  // Un lot n’existe que le temps de la session : une adresse #lot sans lot mène à l’accueil
  if (view === 'lot' && !LOT.rows.length) view = 'home';
  if (view === 'kibana') {
    if (S.tools.tool !== 'kibana') pickTool('kibana');
    view = 'tools';
  }
  const changed = S.view !== view;
  S.view = view;
  store.set('view', view);
  $$('.view').forEach(v => (v.hidden = v.id !== `view-${view}`));
  $$('.nav-item').forEach(b =>
    b.getAttribute('data-view') === navOf(view)
      ? b.setAttribute('aria-current', 'page')
      : b.removeAttribute('aria-current')
  );
  const hash = view === 'tools' ? navOf(view) : view;
  if (history !== 'none' && location.hash !== `#${hash}`)
    try {
      window.history[history === 'replace' ? 'replaceState' : 'pushState'](null, '', `#${hash}`);
    } catch {
      /* adresse non modifiable (aperçu dans un cadre) */
    }
  // Accueil : la barre prête, sauf sur écran tactile (le clavier virtuel couvrirait la page)
  if (view === 'home') {
    renderAsk();
    if (matchMedia('(pointer: fine)').matches) $('#ask-input').focus({ preventScroll: true });
  }
  // Sur téléphone, c’est la page entière qui défile : une section s’ouvre en haut, pas là où la précédente en était
  if (changed) scrollTo(0, 0);
  if (view === 'api') renderAPI();
  if (view === 'arch') renderArch();
  if (view === 'ingest') renderIngest();
  if (view === 'tools') renderTools();
}
// Charge un exemple dans le banc : il remplace le fichier d’exemple ou vide, sinon s’ajoute aux fichiers ouverts
function loadBenchExample(kind, i) {
  const st = S[kind];
  const e = examplesOf(kind)[i];
  if (!e) return;
  const f = exampleFile(e);
  if (st.files.length === 1 && (st.files[0].example || !st.files[0].text.trim())) st.files = [f];
  else st.files.push(f);
  st.active = st.files.indexOf(f);
  st.ed.value = f.text;
  run(kind, true);
}
function setupBench(kind) {
  const view = benchRoot(kind);
  const st = S[kind];
  st.ed = makeEditor(
    $('[data-role="editor"]', view),
    st.lang,
    () => BENCH[kind],
    text => {
      const f = st.files[st.active];
      if (f) {
        f.text = text;
        f.example = false;
      } else st.files.push({ name: BENCH[kind].file, text });
      runSoon(kind);
    }
  );
  st.ed.value = st.files[st.active].text;
  // Les en-têtes de Requêtes et de Log vers Vector servent leur banc ; celui d’Ingestion sert les deux (setupIngest)
  if (kind === 'dsl' || kind === 'logs') {
    const sel = $('[data-act="example"]', view);
    onLang(() => {
      sel.innerHTML = `<option value="">${fr`Charger un exemple`}</option>${examplesOf(kind)
        .map((e, i) => `<option value="${i}">${esc(e.title)}</option>`)
        .join('')}`;
    });
    sel.addEventListener('change', () => {
      loadBenchExample(kind, +sel.value);
      sel.value = '';
    });
    const fileInput = $('input[type="file"]', view);
    $('[data-act="open"]', view).addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', async () => {
      const files = await readFiles(fileInput.files);
      if (files.length) addFiles(kind, files);
      fileInput.value = '';
    });
  }
  $('[data-act="clear"]', view).addEventListener('click', () => {
    const f = st.files[st.active];
    if (f) f.text = '';
    st.ed.value = '';
    run(kind);
    st.ed.focus();
  });
  if (kind === 'dsl') {
    const ix = $('[data-role="index"]', view);
    ix.value = st.index;
    ix.addEventListener('input', () => {
      S.dsl.index = ix.value.trim();
      runSoon('dsl');
    });
  }
  $('[data-act="copy"]', view).addEventListener('click', () => {
    const r = st.res;
    if (!r || r.error || r.empty) return;
    copyText(kind === 'dsl' ? r.sql : kind === 'logs' ? r.vrl : r[cfg.vector.format], BENCH[kind].copy);
  });
  $('[data-act="export"]', view).addEventListener('click', () => exportKind(kind));
  view.addEventListener('click', e => {
    const t = e.target.closest(
      '[data-tab],[data-file],[data-close],[data-format],[data-copy-stmt],[data-load-example]'
    );
    if (!t) return;
    if (t.dataset.close !== undefined) {
      e.stopPropagation();
      const i = +t.dataset.close;
      st.files.splice(i, 1);
      if (!st.files.length) st.files.push({ name: BENCH[kind].file, text: '' });
      st.active = Math.min(st.active, st.files.length - 1);
      st.ed.value = st.files[st.active].text;
      run(kind);
      return;
    }
    if (t.dataset.tab) {
      st.tab = t.dataset.tab;
      render(kind);
      // Un autre onglet s’ouvre en haut, pas à la position de défilement du précédent
      $('[data-role="out"]', view).scrollTop = 0;
      return;
    }
    if (t.dataset.file !== undefined) {
      st.active = +t.dataset.file;
      st.ed.value = st.files[st.active].text;
      run(kind, true);
      return;
    }
    if (t.dataset.format) {
      cfg.vector.format = t.dataset.format;
      store.set(CFG_KEY, cfg);
      renderConfigPreview();
      render(kind);
      return;
    }
    if (t.dataset.copyStmt !== undefined) {
      const s = st.res.statements[+t.dataset.copyStmt];
      copyText(s.sql + ';', fr`Requête`);
      return;
    }
    if (t.dataset.loadExample !== undefined) loadBenchExample(kind, +t.dataset.loadExample);
  });
}
/* ---------- Ingestion : pipelines Elasticsearch et Logstash, un en-tête, deux bancs ---------- */
function renderIngest() {
  const view = $('#view-ingest');
  const k = S.ingestTool;
  $$('[data-ingest]', view).forEach(b => b.setAttribute('aria-pressed', b.dataset.ingest === k));
  INGEST_TOOLS.forEach(([t]) => {
    benchRoot(t).hidden = t !== k;
  });
  $('[data-role="file"]', view).accept = k === 'ls' ? '.conf,.cfg,.txt,.logstash' : '.yml,.yaml,.json,.txt';
  // Les exemples proposés suivent le banc affiché, qu’on l’ait choisi ou qu’un fichier déposé l’ait ouvert
  const sel = $('[data-act="example"]', view);
  if (sel.dataset.examplesFor !== `${k} ${lang()}`) {
    sel.dataset.examplesFor = `${k} ${lang()}`;
    sel.innerHTML = `<option value="">${fr`Charger un exemple`}</option>${examplesOf(k)
      .map((e, i) => `<option value="${i}">${esc(e.title)}</option>`)
      .join('')}`;
  }
  // La topologie se dessine une fois le banc visible
  if (S[k].tab === 'flow') render(k);
}
function setupIngest() {
  const view = $('#view-ingest');
  const seg = $('[data-role="ingest-seg"]', view);
  seg.innerHTML = INGEST_TOOLS.map(
    ([k, label]) => `<button type="button" data-ingest="${k}" aria-pressed="false">${esc(label)}</button>`
  ).join('');
  seg.addEventListener('click', e => {
    const b = e.target.closest('[data-ingest]');
    if (!b) return;
    S.ingestTool = b.dataset.ingest;
    store.set('ingest-tool', S.ingestTool);
    renderIngest();
  });
  const sel = $('[data-act="example"]', view);
  sel.addEventListener('change', () => {
    loadBenchExample(S.ingestTool, +sel.value);
    sel.value = '';
  });
  const fi = $('[data-role="file"]', view);
  $('[data-act="open"]', view).addEventListener('click', () => fi.click());
  fi.addEventListener('change', async () => {
    const files = await readFiles(fi.files);
    if (files.length) addFiles(S.ingestTool, files);
    fi.value = '';
  });
  renderIngest();
}
/* ---------- Log vers Vector : convention, format imposé, fuseau ---------- */
function setupLogs() {
  const view = $('#view-logs');
  const st = S.logs;
  const save = () => store.set('logs-opts', st.opts);
  const seg = $('[data-role="conv-seg"]', view);
  const paint = () =>
    $$('[data-conv]', seg).forEach(b => b.setAttribute('aria-pressed', b.dataset.conv === st.opts.convention));
  seg.innerHTML = [
    ['otel', 'OpenTelemetry'],
    ['ecs', 'ECS']
  ]
    .map(([k, l]) => `<button type="button" data-conv="${k}" aria-pressed="false">${l}</button>`)
    .join('');
  seg.addEventListener('click', e => {
    const b = e.target.closest('[data-conv]');
    if (!b) return;
    st.opts.convention = b.dataset.conv;
    save();
    paint();
    run('logs', true);
  });
  paint();
  const fmt = $('[data-role="format"]', view);
  onLang(() => {
    fmt.innerHTML = `<option value="auto">${fr`Format détecté`}</option>${Object.entries(LOG_FORMAT_LABELS)
      .map(([k, l]) => `<option value="${k}">${esc(l)}</option>`)
      .join('')}`;
    fmt.value = LOG_FORMAT_LABELS[st.opts.format] ? st.opts.format : 'auto';
  });
  fmt.addEventListener('change', () => {
    st.opts.format = fmt.value;
    save();
    run('logs', true);
  });
  const tz = $('[data-role="tz"]', view);
  tz.value = st.opts.timezone || 'UTC';
  tz.addEventListener('input', () => {
    st.opts.timezone = tz.value.trim() || 'UTC';
    save();
    runSoon('logs');
  });
}
function setupConfig() {
  renderConfigForm();
  const form = $('#cfg-form');
  form.addEventListener(
    'toggle',
    e => {
      const { section } = e.target.dataset;
      if (section) CFG_OPEN[e.target.open ? 'add' : 'delete'](section);
    },
    true
  );
  form.addEventListener('input', e => {
    const el = e.target;
    if (el.dataset.path) {
      const p = el.dataset.path;
      // Jeton du modèle : une référence ${VARIABLE} ou un chemin de fichier ; une valeur en clair est refusée sur place,
      // jamais écrite dans le stockage du navigateur ni dans le YAML exporté
      if (el.dataset.type === 'secret') {
        const t = el.value.trim();
        const ref = /^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/.test(t);
        const file = /^\/[^\s]+$/.test(t);
        const help = el.parentElement.querySelector('.help');
        help.classList.toggle('bad', !!t && !ref && !file);
        help.textContent =
          t && !ref && !file
            ? fr`Refusé : jamais de jeton en clair. Une variable \${PASSERELLE_MODEL_TOKEN} ou un fichier (/run/secrets/…).`
            : fr`Jamais en clair : une variable \${…} ou un fichier.`;
        if (t && !ref && !file) return;
        cfg.ai_help.model_token = ref ? t : '';
        cfg.ai_help.model_token_file = file ? t : '';
        configChanged();
        return;
      }
      const v =
        el.type === 'checkbox'
          ? el.checked
          : el.dataset.type === 'list'
            ? el.value
                .split(',')
                .map(x => x.trim())
                .filter(Boolean)
            : el.dataset.type === 'number'
              ? Math.max(0, Number.parseInt(el.value, 10) || 0)
              : el.value.trim();
      setPath(cfg, p, v);
    } else if (el.closest('[data-map]')) readMaps();
    configChanged();
  });
  form.addEventListener('change', e => {
    if (e.target.tagName === 'SELECT' || e.target.type === 'checkbox') {
      const el = e.target;
      setPath(cfg, el.dataset.path, el.type === 'checkbox' ? el.checked : el.value);
      configChanged();
    }
  });
  form.addEventListener('click', e => {
    const add = e.target.closest('[data-add-map]');
    if (add) {
      const box = $(`[data-map="${add.dataset.addMap}"]`);
      box.insertAdjacentHTML('beforeend', mapRow('', '', add.dataset.a, add.dataset.b));
      $$('input', box).slice(-2)[0].focus();
      return;
    }
    const del = e.target.closest('[data-del-map]');
    if (del) {
      del.closest('.map-row').remove();
      readMaps();
      configChanged();
    }
  });
  const fi = $('#cfg-file');
  $('[data-act="cfg-import"]').addEventListener('click', () => fi.click());
  fi.addEventListener('change', async () => {
    const [f] = await readFiles(fi.files);
    if (f) importConfig(f);
    fi.value = '';
  });
  $('[data-act="cfg-export"]').addEventListener('click', () =>
    saveFile('passerelle-config.zip', makeZip([{ name: 'passerelle.yaml', content: configToYAML(cfg) }]))
  );
  $('[data-act="cfg-copy"]').addEventListener('click', () => copyText(configToYAML(cfg), 'Configuration'));
  $('[data-act="cfg-reset"]').addEventListener('click', () => {
    cfg = mergeConfig(BASE_CFG, {});
    store.set(CFG_KEY, cfg);
    renderConfigForm();
    run('dsl');
    run('ls');
    run('ingest');
    run('logs');
    runKibana();
    toast(fr`Configuration réinitialisée`);
  });
}
function setupTheme() {
  const modes = ['auto', 'light', 'dark'];
  const labels = lazy(() => ({ auto: fr`automatique`, light: fr`clair`, dark: fr`sombre` }));
  const icons = {
    auto: '<circle cx="10" cy="10" r="6.5"/><path d="M10 3.5v13a6.5 6.5 0 0 0 0-13z" fill="currentColor" stroke="none"/>',
    light:
      '<circle cx="10" cy="10" r="3.4"/><path d="M10 2.5v1.8M10 15.7v1.8M2.5 10h1.8M15.7 10h1.8M4.7 4.7l1.3 1.3M14 14l1.3 1.3M4.7 15.3 6 14M14 6l1.3-1.3"/>',
    dark: '<path d="M16 12.2A6.6 6.6 0 0 1 7.8 4a6.6 6.6 0 1 0 8.2 8.2z"/>'
  };
  let mode = store.get('theme', 'auto');
  const apply = () => {
    if (mode === 'auto') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', mode);
    const b = $('#theme-btn');
    b.innerHTML = `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[mode]}</svg>`;
    b.title = fr`Thème : ${labels[mode]}`;
    b.setAttribute('aria-label', b.title);
  };
  $('#theme-btn').addEventListener('click', () => {
    mode = modes[(modes.indexOf(mode) + 1) % modes.length];
    store.set('theme', mode);
    apply();
  });
  onLang(apply);
}
/* ---------- Langue : français ou anglais ---------- */
function setupLang() {
  const b = $('#lang-btn');
  // Le bouton nomme l’autre langue, dans cette langue : on le reconnaît sans lire celle de la page
  onLang(() => {
    const en = lang() === 'en';
    b.textContent = en ? 'FR' : 'EN';
    b.title = en ? 'Français' : 'English';
    b.lang = en ? 'fr' : 'en';
    b.setAttribute('aria-label', en ? 'FR : passer en français' : 'EN: switch to English');
  });
  b.addEventListener('click', () => {
    const next = lang() === 'en' ? 'fr' : 'en';
    store.set('lang', next);
    changeLang(next);
  });
}
// Tout se retraduit sur place : les fichiers ouverts, les réglages et la section restent
function changeLang(next) {
  setLang(next);
  relabel();
  if (AIH.mod) {
    AIH.mod.close();
    AIH.mod.setLang(lang());
  }
  // Un exemple ouvert passe dans l’autre langue ; un fichier de la personne reste tel quel
  for (const kind of ['dsl', 'ls', 'ingest', 'logs', 'kibana']) {
    const st = S[kind];
    for (const f of st.files) {
      const same = f.example && sameExample(kind, f.text);
      if (same) Object.assign(f, { name: same.file, text: same.text });
    }
    const open = st.files[st.active];
    if (open && open.example && kind !== 'kibana') st.ed.value = open.text;
  }
  for (const kind of Object.keys(S.tools.texts)) {
    const same = sameExample(kind, S.tools.texts[kind]);
    if (same) S.tools.texts[kind] = same.text;
  }
  S.tools.ed.value = S.tools.texts[S.tools.tool] || '';
  kbShowSource();
  renderConfigForm();
  for (const k of ['dsl', 'ls', 'ingest', 'logs']) run(k);
  runTool();
  runKibana();
  if (LOT.rows.length) {
    lotJudge();
    renderLot();
  }
  show(S.view, 'none');
}
document.addEventListener('click', e => {
  const c = e.target.closest('[data-copy-raw]');
  if (c) copyText(c.getAttribute('data-copy-raw'), fr`Code`);
});
// Aller à une section depuis le menu ou l’adresse
function goTo(view, history) {
  if (view === 'tools' && S.tools.tool === 'kibana') pickTool(otherTool());
  show(view, history);
}
$$('.nav-item').forEach(b => b.addEventListener('click', () => goTo(b.getAttribute('data-view'))));
document.addEventListener('click', e => {
  const d = e.target.closest('[data-doc]');
  if (d && d.getAttribute('aria-pressed') !== 'true') show(d.getAttribute('data-doc'));
});
// La marque mène à l’accueil, au clic comme au clavier
$('.brand').addEventListener('click', () => show('home'));
$('.brand').addEventListener('keydown', e => {
  if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    show('home');
  }
});
window.addEventListener('popstate', () => {
  const v = location.hash.slice(1);
  goTo(VIEWS.includes(v) ? v : 'home', 'none');
});
window.addEventListener('resize', () => {
  const k = S.view === 'ingest' ? S.ingestTool : S.view;
  if ((k === 'ls' || k === 'ingest') && S[k].tab === 'flow' && S[k].res && S[k].res.graph)
    drawEdges($('[data-role="out"]', benchRoot(k)), S[k].res.graph);
});

setupTheme();
setupLang();
setupRegions();
setupBench('dsl');
setupBench('ls');
setupBench('ingest');
setupBench('logs');
setupLogs();
setupIngest();
setupKibana();
setupTools();
setupMapping();
setupConfig();
setupConfigLock();
setupHome();
setupLot();
run('dsl');
run('ls');
run('ingest');
run('logs');
// La section « Pipelines » est devenue l’outil Logstash d’« Ingestion » : une vue mémorisée par une version précédente y mène
if (S.view === 'ls') {
  S.view = 'ingest';
  S.ingestTool = 'ls';
  store.set('ingest-tool', 'ls');
  renderIngest();
}
// L’arrivée se fait sur l’accueil, sauf adresse qui désigne une section (#dsl, #tools…)
{
  const v = location.hash.slice(1);
  goTo(VIEWS.includes(v) ? v : 'home', 'replace');
}
// Téléchargement classique par le navigateur (page servie par le binaire ou ouverte en local)
downloads = {
  save: async ({ filename, data }) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([data], { type: 'application/zip' }));
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    return { status: 'saved' };
  }
};
$$('.dl').forEach(b => (b.hidden = false));
