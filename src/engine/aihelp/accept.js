/*
 * Passerelle — AI help : acceptations versionnées (partie pure du moteur).
 *
 * > Le modèle propose, Passerelle juge, l’humain accepte, Git retient.
 *
 * Une proposition acceptée devient un fichier YAML du dossier ai-help/ (ai-help/<domaine>/<source>/<sorte>-<empreinte>.yaml).
 * Rejouée par la CLI, l’API ou l’interface, elle s’applique sans modèle :
 *   - au trou dont l’empreinte est la sienne (forme canonique du fragment, emplacement, table, colonnes, contrat) ;
 *     une source ou un schéma modifiés changent l’empreinte, et l’acceptation devient « périmée » ;
 *   - la garde est rejouée : un fichier modifié à la main, ou glissé dans une contribution, ne contourne rien ;
 *   - les valeurs reviennent de la source, masquées de la même façon qu’à l’envoi : elles ne sont jamais recopiées
 *     dans le fichier (parameters: { p1: from_source }) ;
 *   - une entrée corrigée (input.fix) ne s’applique jamais sans clic.
 */
import { AIH_ANCHOR, AIH_DOMAINS, AIH_SLOTS } from './holes.js';
import { AIH_PROMPT_VERSION, aihApply, aihBind, aihGuard, aihMask, aihUnboundParams } from './request.js';
import { fr, french } from '../../i18n/index.js';

export const AIH_ACCEPT_VERSION = 'passerelle.ai-help/v1';
// États d’une proposition jugée, du plus faible au plus fort
export const AIH_GOOD_STATES = ['gardée', 'compilée', 'exécutée', 'confirmée'];
const FP = /^sha256:[0-9a-f]{64}$/;

const isObj = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const slug = s =>
  String(s || 'trou')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9_.-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'trou';

/*
 * L’acceptation d’une proposition jugée. proposal : celle d’un travail (code masqué, état, preuves, origine, masquage) ;
 * meta : { source (chemin de l’entrée), state, note, at }.
 */
export function aihAcceptance(hole, proposal, meta) {
  const m = meta || {};
  const p = proposal || {};
  const code = String(p.masked || p.code || '').trim();
  const params = aihUnboundParams(code);
  const ev = p.evidence || {};
  const step = k => (ev[k] ? (ev[k].status === 'ok' ? 'ok' : ev[k].status) : 'non jouée');
  const masking = p.masking || {};
  return {
    version: AIH_ACCEPT_VERSION,
    hole: {
      domain: hole.domain,
      source: m.source || '',
      kind: hole.kind,
      slot: hole.slot,
      fingerprint: hole.fingerprint
    },
    proposal: {
      code,
      parameters: Object.fromEntries(params.map(k => [k, 'from_source'])),
      assumptions: (p.assumptions || []).map(String),
      masking: {
        literals: masking.literals === 'keep' ? 'keep' : 'mask',
        redact: Array.isArray(masking.redact) ? masking.redact.map(String) : []
      },
      origin: Object.assign(
        { prompt: `${hole.slot}@${AIH_PROMPT_VERSION}`, at: m.at || '' },
        Object.fromEntries(
          Object.entries(p.origin || {}).filter(
            ([k, v]) => ['profile', 'host', 'model', 'fingerprint'].includes(k) && typeof v === 'string'
          )
        )
      )
    },
    evidence: {
      state: m.state || p.status || 'gardée',
      guard: step('guard'),
      compile: step('compile'),
      execute: step('execute'),
      bench: step('replay')
    },
    review: { note: m.note || '' }
  };
}

// Chemin de l’acceptation dans le dossier ai-help/
export function aihAcceptancePath(a) {
  const src = String(a.hole.source || '_')
    .replace(/\\/g, '/')
    .replace(/^(\.\.?\/)+/, '')
    .split('/')
    .filter(x => x && x !== '..')
    .join('/');
  return `${a.hole.domain}/${src || '_'}/${slug(a.hole.kind)}-${a.hole.fingerprint.replace(/^sha256:/, '').slice(0, 12)}.yaml`;
}

/* ---------- YAML : un émetteur réduit au schéma fixe d’une acceptation ---------- */
const PLAIN = /^[A-Za-z0-9_][A-Za-z0-9_.@/:-]*$/;
const RESERVED = /^(true|false|yes|no|on|off|null|~|[-+]?[0-9.]+(e[-+]?\d+)?)$/i;
const scalar = v => {
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  const s = String(v);
  return PLAIN.test(s) && !RESERVED.test(s) ? s : JSON.stringify(s);
};
function emit(v, ind) {
  const pad = ' '.repeat(ind);
  const lines = [];
  for (const [k, x] of Object.entries(v)) {
    if (isObj(x)) {
      if (!Object.keys(x).length) lines.push(`${pad}${k}: {}`);
      else lines.push(`${pad}${k}:`, emit(x, ind + 2));
    } else if (Array.isArray(x)) {
      if (!x.length) lines.push(`${pad}${k}: []`);
      else lines.push(`${pad}${k}:`, ...x.map(e => `${pad}  - ${scalar(e)}`));
    } else if (k === 'code' && typeof x === 'string' && x.includes('\n'))
      lines.push(`${pad}${k}: |-`, ...x.split('\n').map(l => (l ? `${pad}  ${l}` : '')));
    else lines.push(`${pad}${k}: ${scalar(x)}`);
  }
  return lines.join('\n');
}
export function aihAcceptanceYAML(a) {
  return fr`# AI help : proposition acceptée. Passerelle la rejoue sans modèle, garde comprise (docs/AI-HELP.md).\n${emit(a, 0)}\n`;
}

/*
 * Lecture d’une acceptation déjà analysée (YAML ou JSON). Rend { ok, acceptance, error } : le fichier est refusé s’il ne
 * suit pas le format, plutôt qu’appliqué à moitié.
 */
export function aihReadAcceptance(obj) {
  const bad = error => ({ ok: false, acceptance: null, error });
  if (!isObj(obj)) return bad(fr`un objet YAML attendu`);
  if (obj.version !== AIH_ACCEPT_VERSION) return bad(fr`version attendue : ${AIH_ACCEPT_VERSION}`);
  const h = obj.hole;
  const p = obj.proposal;
  if (!isObj(h) || !isObj(p)) return bad(fr`sections hole et proposal attendues`);
  if (!AIH_DOMAINS.includes(h.domain)) return bad(fr`domaine inconnu : ${h.domain}`);
  if (!AIH_SLOTS[h.slot]) return bad(fr`emplacement inconnu : ${h.slot}`);
  if (!FP.test(String(h.fingerprint || ''))) return bad(fr`empreinte attendue : sha256:<64 caractères hexadécimaux>`);
  if (typeof p.code !== 'string' || !p.code.trim()) return bad(fr`proposal.code attendu`);
  const masking = isObj(p.masking) ? p.masking : {};
  const ev = isObj(obj.evidence) ? obj.evidence : {};
  const state = AIH_GOOD_STATES.includes(ev.state) ? ev.state : 'gardée';
  return {
    ok: true,
    error: '',
    acceptance: {
      version: obj.version,
      hole: {
        domain: h.domain,
        source: typeof h.source === 'string' ? h.source : '',
        kind: String(h.kind || ''),
        slot: h.slot,
        fingerprint: h.fingerprint
      },
      proposal: {
        code: p.code.trim(),
        parameters: isObj(p.parameters) ? p.parameters : {},
        assumptions: Array.isArray(p.assumptions) ? p.assumptions.map(String) : [],
        masking: {
          literals: masking.literals === 'keep' ? 'keep' : 'mask',
          redact: Array.isArray(masking.redact) ? masking.redact.map(String) : []
        },
        origin: isObj(p.origin) ? p.origin : {}
      },
      evidence: Object.assign({}, ev, { state }),
      review: isObj(obj.review) ? obj.review : { note: '' }
    }
  };
}

/* ---------- Application ---------- */
// Une configuration Vector (YAML ou TOML) double les $ du VRL ; un programme VRL seul, non
const VECTOR_CONFIG = /^\s*(\[?(sources|transforms|sinks|enrichment_tables)\b|data_dir\s*[:=])/m;
// Remplace le marqueur dans toutes les chaînes du résultat (SQL, instructions, configurations, requêtes des objets)
function fillDeep(v, hole, code, label, seen) {
  if (typeof v === 'string') {
    if (!v.includes(hole.marker)) return v;
    // Les $ du VRL se doublent dans une configuration Vector, pas dans un programme VRL seul
    const out = aihApply(v, hole, code, label, !VECTOR_CONFIG.test(v));
    if (out === null) return v;
    seen.n++;
    return out;
  }
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) v[i] = fillDeep(v[i], hole, code, label, seen);
    return v;
  }
  if (isObj(v)) {
    for (const k of Object.keys(v)) if (k !== 'holes' && k !== 'notes') v[k] = fillDeep(v[k], hole, code, label, seen);
    return v;
  }
  return v;
}

/*
 * Applique des acceptations à un résultat de traduction (r.holes et ses textes), sans modèle. Le résultat est modifié :
 * chaque trou rempli passe de « à reprendre » à « à vérifier » (une proposition n’est jamais une traduction), et sa
 * remarque aussi. Rend { filled: [{ id, fingerprint, state, file }], refused: [{ id, fingerprint, why, file }] }.
 * Les marqueurs des trous d’un inventaire (Kibana, Watcher, Grafana) sont ceux de chaque occurrence.
 */
export function aihFill(r, acceptances) {
  const out = { filled: [], refused: [] };
  if (!r || !Array.isArray(r.holes) || !r.holes.length || !acceptances || !acceptances.length) return out;
  const byFp = new Map();
  for (const a of acceptances) if (a && a.hole && !byFp.has(a.hole.fingerprint)) byFp.set(a.hole.fingerprint, a);
  for (const h of r.holes) {
    const a = byFp.get(h.fingerprint);
    if (!a || h.slot === 'input.fix') continue;
    const refuse = why => out.refused.push({ id: h.id, fingerprint: h.fingerprint, why, file: a.file || '' });
    if (a.hole.slot !== h.slot) {
      refuse(fr`emplacement ${a.hole.slot} ≠ ${h.slot}`);
      continue;
    }
    const lang = (AIH_SLOTS[h.slot] || {}).lang || 'sql';
    const ctx = h.context || {};
    const code = a.proposal.code;
    const guard = aihGuard(h.slot, code, { columns: ctx.columns, cte: ctx.cte });
    if (!guard.ok) {
      refuse(fr`garde : ${guard.errors.join(fr` ; `)}`);
      continue;
    }
    // Les valeurs viennent de la source, masquée comme à l’envoi : mêmes paramètres, mêmes valeurs factices
    const req = aihMask(h.source, a.proposal.masking);
    const unknown = aihUnboundParams(code).filter(k => !(k in req.params));
    if (unknown.length) {
      refuse(fr`paramètre inconnu de la source : ${unknown.join(', ')}`);
      continue;
    }
    const bound = aihBind(code, req, lang);
    const state = a.evidence.state || 'gardée';
    const label = `AI · ${state}`;
    const markers = [h.marker].concat((h.occurrences || []).map(o => o.marker)).filter(Boolean);
    const seen = { n: 0 };
    for (const marker of [...new Set(markers)]) fillDeep(r, Object.assign({}, h, { marker }), bound, label, seen);
    // Un objet d’inventaire sans requête traduite (règle ES|QL ou EQL, watch) : l’instruction proposée s’y ajoute
    if (!seen.n && h.slot === 'ch.statement' && Array.isArray(r.entries))
      for (const o of h.occurrences || []) {
        const e = r.entries.find(x => x.key === o.object);
        if (!e) continue;
        e.queries = e.queries || [];
        const ctx2 = h.context || {};
        e.queries.push({
          title: fr`${h.kind} : proposition AI help (${h.id})`,
          verdict: 'review',
          notes: [{ level: 'warn', title: fr`Proposition AI help acceptée, à vérifier`, detail: h.reason }],
          // La CTE base que le contrat ch.statement promet : la table des index de l’objet
          sql: `${ctx2.table ? `WITH base AS (\n    SELECT *\n    FROM ${ctx2.table}\n)\n` : ''}${bound.trim()} /* ✦ ${label} */`,
          holes: []
        });
        seen.n++;
      }
    if (!seen.n) {
      refuse(fr`le marqueur du trou est absent du texte traduit`);
      continue;
    }
    h.accepted = state;
    h.filled = { state, file: a.file || '', code: bound };
    out.filled.push({ id: h.id, fingerprint: h.fingerprint, state, file: a.file || '' });
  }
  if (!out.filled.length) return out;
  aihSettle(r, out.filled.length);
  if (Array.isArray(r.entries)) settleInventory(r);
  return out;
}

const worse = (a, b) =>
  ['unrecognized', 'todo', 'review', 'ready'].indexOf(a) <= ['unrecognized', 'todo', 'review', 'ready'].indexOf(b)
    ? a
    : b;
// Inventaire (Kibana, Watcher) : la requête, le blocage et l’objet d’un trou rempli passent « à vérifier »
function settleInventory(r) {
  const of = (note, h) => note.detail === h.reason || french(note.title) === `${french(h.title)} non traduit`;
  for (const h of r.holes.filter(x => x.accepted)) {
    for (const o of h.occurrences || []) {
      const e = r.entries.find(x => x.key === o.object);
      if (!e) continue;
      const q = o.query !== undefined && e.queries ? e.queries[o.query] : null;
      if (q) {
        for (const qh of q.holes || []) if (qh.fingerprint === h.fingerprint) qh.accepted = h.accepted;
        q.notes = (q.notes || []).map(n =>
          n.level === 'err' && of(n, h)
            ? Object.assign({}, n, { level: 'warn', title: fr`${n.title} : proposition AI help acceptée, à vérifier` })
            : n
        );
        if (q.verdict === 'todo' && !(q.holes || []).some(x => !x.accepted) && !q.notes.some(n => n.level === 'err'))
          q.verdict = 'review';
      }
      for (const i of e.issues || [])
        if (i.kind === 'todo' && (i.label === o.issue || i.detail === h.reason)) {
          i.kind = 'review';
          i.label = fr`${i.label} : proposition AI help acceptée, à vérifier`;
        }
      if (
        e.verdict === 'todo' &&
        !(e.issues || []).some(i => i.kind === 'todo') &&
        !(e.queries || []).some(x => x.verdict === 'todo' || x.verdict === 'unrecognized')
      ) {
        const v = (e.queries || []).reduce((acc, x) => worse(acc, x.verdict || 'review'), 'review');
        // Les comptes du bilan suivent l’objet, sans recompter ce que l’inventaire a choisi de compter
        const sum = r.summary || {};
        for (const c of [sum.byVerdict, sum.byType && sum.byType[e.type]])
          if (c && typeof c.todo === 'number' && typeof c[v] === 'number') {
            c.todo--;
            c[v]++;
          }
        e.verdict = v;
      }
    }
  }
}

/*
 * Après application : chaque trou rempli compte « à vérifier » au lieu de « à reprendre », et sa remarque aussi (tant
 * qu’un trou de même raison reste ouvert, elle reste bloquante). Partagé par la CLI, l’API et l’interface.
 */
export function aihSettle(r, n) {
  r.aihAccepted = (r.aihAccepted || 0) + n;
  if (r.stats && typeof r.stats.ko === 'number') {
    const k = Math.min(n, r.stats.ko);
    r.stats = Object.assign({}, r.stats, { ko: r.stats.ko - k, approx: (r.stats.approx || 0) + k });
  }
  const of = (note, h) => note.detail === h.reason || french(note.title) === `${french(h.title)} non traduit`;
  r.notes = (r.notes || []).map(note => {
    if (note.level !== 'err') return note;
    const mine = r.holes.filter(h => h.accepted && of(note, h));
    if (!mine.length || r.holes.some(h => !h.accepted && of(note, h))) return note;
    return Object.assign({}, note, {
      level: 'warn',
      title: fr`${note.title} : proposition AI help acceptée (${mine.map(h => h.id).join(', ')}), à vérifier`
    });
  });
  return r;
}

// Un trou est-il resté ouvert (à reprendre) après application ?
export const aihOpenHoles = r => ((r && r.holes) || []).filter(h => !h.accepted && h.assist !== 'none');
// L’ancre est-elle encore dans un texte (trou non rempli) ?
export const aihHasAnchor = text => String(text || '').includes(AIH_ANCHOR);
