/*
 * Passerelle — AI help : acceptations versionnées, côté entrées-sorties (dossier ai-help/, CLI, traductions).
 *
 *   passerelle ai-help accept <rapport.json|dossier>... --into ai-help/ [--only gardée|compilée|exécutée|confirmée]
 *   passerelle ai-help check  ai-help/ [--fail-on stale|orphan]
 *   passerelle <traduction> … --ai-help ai-help/ [--fail-on todo|review|stale]
 *
 * L’application elle-même est dans le moteur (aihFill) : la même pour la CLI, l’API et l’interface, sans modèle.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  AIH_GOOD_STATES,
  aihAcceptance,
  aihAcceptancePath,
  aihAcceptanceYAML,
  aihFill,
  aihReadAcceptance,
  aihTranslate,
  yamlLoad
} from '../../engine/index.js';
import { fail } from '../common.js';
import { fr } from '../../i18n/index.js';

const rel = f => path.relative(process.cwd(), path.resolve(f)).split(path.sep).join('/') || '.';
const posix = p => String(p || '').replace(/\\/g, '/');

/*
 * Lit les acceptations d’un dossier (ou d’un fichier). Rend { list, errors } : list porte, pour chaque acceptation,
 * le fichier d’où elle vient ; un fichier illisible est une erreur, jamais une acceptation appliquée à moitié.
 */
export function aihLoadAcceptances(dir) {
  const list = [];
  const errors = [];
  const files = [];
  const walk = p => {
    let st;
    try {
      st = fs.statSync(p);
    } catch {
      return errors.push({ file: rel(p), error: fr`introuvable` });
    }
    if (st.isDirectory())
      for (const n of fs.readdirSync(p).sort()) {
        if (!n.startsWith('.')) walk(path.join(p, n));
      }
    else if (/\.(ya?ml|json)$/i.test(p)) files.push(p);
  };
  walk(dir);
  for (const f of files) {
    let obj;
    try {
      const text = fs.readFileSync(f, 'utf8');
      obj = /\.json$/i.test(f) ? JSON.parse(text) : yamlLoad(text);
    } catch (e) {
      errors.push({ file: rel(f), error: e.message });
      continue;
    }
    const r = aihReadAcceptance(obj);
    if (!r.ok) errors.push({ file: rel(f), error: r.error });
    else list.push(Object.assign(r.acceptance, { file: rel(f) }));
  }
  return { list, errors };
}

/*
 * Pour une commande de traduction : charge --ai-help une fois, applique à chaque résultat, et retient ce qui est
 * périmé (une acceptation d’une source traduite dont l’empreinte ne correspond plus à aucun trou).
 */
export function aihCliSession(o) {
  if (o['fail-on'] === 'orphan') fail(fr`--fail-on orphan s’emploie avec passerelle ai-help check`);
  if (!o['ai-help']) {
    if (o['fail-on'] === 'stale')
      fail(fr`--fail-on stale s’emploie avec --ai-help DOSSIER (les acceptations d’AI help à rejouer)`);
    return null;
  }
  const dir = Array.isArray(o['ai-help']) ? o['ai-help'][0] : o['ai-help'];
  const loaded = aihLoadAcceptances(dir);
  if (loaded.errors.length)
    fail(
      fr`--ai-help ${dir} : fichier${loaded.errors.length > 1 ? 's' : ''} refusé${loaded.errors.length > 1 ? 's' : ''}\n  - ${loaded.errors.map(e => fr`${e.file} : ${e.error}`).join('\n  - ')}`
    );
  return { dir, list: loaded.list, filled: 0, stale: [], refused: [] };
}
/*
 * Applique les acceptations du domaine à un résultat r (traduit depuis files), et rend { filled, stale, refused }.
 * Les messages vont sur la sortie d’erreur, comme le reste du compte rendu des commandes.
 */
export function aihCliApply(session, domain, r, files) {
  if (!session || !r) return null;
  const mine = session.list.filter(a => a.hole.domain === domain);
  const res = aihFill(r, mine);
  const inputs = new Set((files || []).map(f => rel(f)));
  const dirs = [...inputs];
  const fps = new Set((r.holes || []).map(h => h.fingerprint));
  // Périmée : sa source est l’une des entrées traduites (le fichier, ou le dossier qui le contient), mais son trou
  // n’existe plus tel quel (source, schéma ou contrat modifiés)
  const stale = mine.filter(a => {
    const src = posix(a.hole.source);
    if (!src || fps.has(a.hole.fingerprint)) return false;
    return inputs.has(src) || dirs.some(f => f.startsWith(`${src.replace(/\/$/, '')}/`));
  });
  // Inventaire sans comptes (Grafana, analyseurs) : tous ses trous remplis, il passe « à vérifier »
  if (res.filled.length && !r.stats && r.verdict === 'todo' && (r.holes || []).every(h => h.accepted))
    r.verdict = 'review';
  session.filled += res.filled.length;
  session.stale.push(...stale);
  session.refused.push(...res.refused);
  for (const f of res.filled) process.stderr.write(fr`  ✦ AI help : ${f.id} rempli (${f.state}) par ${f.file}\n`);
  for (const f of res.refused) process.stderr.write(fr`  ✗ AI help : ${f.id} non rempli (${f.file}) : ${f.why}\n`);
  for (const a of stale)
    process.stderr.write(
      fr`  ! AI help : ${a.file} périmée : la source ${a.hole.source} ne porte plus ce trou (${a.hole.kind}, ${a.hole.fingerprint.slice(0, 19)}…)\n`
    );
  return Object.assign(res, { stale });
}
// Fin de commande : --fail-on stale échoue s’il reste une acceptation périmée
export function aihCliEnd(session, o) {
  if (!session) return;
  process.stderr.write(
    fr`AI help : ${session.filled} proposition${session.filled > 1 ? 's' : ''} appliquée${session.filled > 1 ? 's' : ''} depuis ${session.dir}${session.stale.length ? fr`, ${session.stale.length} périmée${session.stale.length > 1 ? 's' : ''}` : ''}${session.refused.length ? fr`, ${session.refused.length} refusée${session.refused.length > 1 ? 's' : ''}` : ''}\n`
  );
  if (o['fail-on'] === 'stale' && (session.stale.length || session.refused.length)) process.exitCode = 1;
}

/* ---------- passerelle ai-help accept ---------- */
const RANK = Object.fromEntries(AIH_GOOD_STATES.map((s, i) => [s, i]));
const ONLY = { guarded: 'gardée', compiled: 'compilée', executed: 'exécutée', confirmed: 'confirmée' };
export function aihAcceptCommand(o) {
  if (!o._.length) fail(fr`aucun rapport. Exemple : passerelle ai-help accept propositions/ --into ai-help/`);
  const into = o.into;
  if (!into) fail(fr`--into attendu : le dossier des acceptations (ai-help/)`);
  const only = o.only ? ONLY[o.only] || o.only : 'gardée';
  if (RANK[only] === undefined)
    fail(fr`--only attend ${AIH_GOOD_STATES.join(', ')} (ou guarded, compiled, executed, confirmed)`);
  const reports = [];
  const walk = p => {
    const st = fs.statSync(p);
    if (st.isDirectory()) for (const n of fs.readdirSync(p).sort()) walk(path.join(p, n));
    else if (/\.ai-help\.json$/i.test(p) || (o._.includes(p) && /\.json$/i.test(p))) reports.push(p);
  };
  for (const p of o._) {
    if (!fs.existsSync(p)) fail(fr`introuvable : ${p}`);
    walk(p);
  }
  if (!reports.length) fail(fr`aucun rapport .ai-help.json (passerelle ai-help propose … --out DOSSIER)`);
  let written = 0;
  let skipped = 0;
  for (const f of reports) {
    let view;
    try {
      view = JSON.parse(fs.readFileSync(f, 'utf8'));
    } catch (e) {
      fail(fr`${f} : JSON illisible (${e.message})`);
    }
    if (!view || !Array.isArray(view.holes) || !view.domain)
      fail(fr`${f} : rapport de passerelle ai-help propose attendu`);
    for (const h of view.holes) {
      const p = h.proposal;
      if (!p || RANK[h.status] === undefined || RANK[h.status] < RANK[only] || h.slot === 'input.fix') {
        skipped++;
        continue;
      }
      const a = aihAcceptance(Object.assign({ domain: view.domain }, h), p, {
        source: view.file || '',
        state: h.status,
        at: (p.origin && p.origin.at) || new Date().toISOString()
      });
      const target = path.join(into, aihAcceptancePath(a));
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, aihAcceptanceYAML(a));
      process.stderr.write(`✓ ${rel(target)} (${h.kind}, ${h.status})\n`);
      written++;
    }
  }
  process.stderr.write(
    fr`${written} acceptation${written > 1 ? 's' : ''} écrite${written > 1 ? 's' : ''} dans ${into}${skipped ? fr` ; ${skipped} trou${skipped > 1 ? 's' : ''} sans proposition ${only} ou mieux, laissé${skipped > 1 ? 's' : ''} de côté` : ''}\n`
  );
}

/* ---------- passerelle ai-help check ---------- */
/*
 * Rejoue chaque acceptation contre sa source : applicable (le trou existe, la garde passe), périmée (la source ne porte
 * plus ce trou), orpheline (la source n’existe plus), refusée (la garde ou les paramètres la refusent), sans source.
 * Rien n’est envoyé à un modèle. units : la découverte des entrées de la CLI (aihUnits).
 */
export function aihCheckCommand(o, cfg, units) {
  const dir = o._[0];
  if (!dir) fail(fr`dossier attendu. Exemple : passerelle ai-help check ai-help/ --fail-on stale`);
  const failOn = o['fail-on'] ? String(o['fail-on']).split(',') : [];
  for (const f of failOn)
    if (!['stale', 'orphan'].includes(f)) fail(fr`--fail-on attend stale ou orphan pour ai-help check, pas « ${f} »`);
  const { list, errors } = aihLoadAcceptances(dir);
  for (const e of errors) process.stderr.write(fr`✗ ${e.file} : ${e.error}\n`);
  const counts = { applicable: 0, stale: 0, orphan: 0, refused: 0, nosource: 0 };
  const cache = new Map();
  const results = [];
  for (const a of list) {
    const src = posix(a.hole.source);
    let state;
    let why = '';
    if (!src) state = 'nosource';
    else if (!fs.existsSync(src)) state = 'orphan';
    else {
      const key = `${a.hole.domain}\u0000${src}`;
      if (!cache.has(key))
        cache.set(
          key,
          units(a.hole.domain, [src]).map(u =>
            Object.assign(
              aihTranslate(a.hole.domain, u.input, Object.assign({ index: o.index || '' }, u.options), cfg),
              {
                unit: u
              }
            )
          )
        );
      const translated = cache.get(key);
      const t = translated.find(x => (x.holes || []).some(h => h.fingerprint === a.hole.fingerprint));
      if (!t) state = 'stale';
      else {
        // Une copie : la vérification n’écrit rien
        // (un objet d’inventaire sans requête traduite reçoit l’instruction proposée : ses objets y figurent)
        const copy = JSON.parse(
          JSON.stringify({
            holes: t.holes,
            texts: t.texts,
            entries: t.holes.flatMap(h => (h.occurrences || []).map(x => ({ key: x.object, queries: [], issues: [] })))
          })
        );
        const res = aihFill(copy, [a]);
        if (res.filled.length) state = 'applicable';
        else {
          state = 'refused';
          why = res.refused.map(x => x.why).join(fr` ; `) || fr`non appliquée`;
        }
      }
    }
    counts[state]++;
    results.push({ file: a.file, state, why });
    const label = {
      applicable: '✓ applicable',
      stale: fr`! périmée`,
      orphan: fr`! orpheline`,
      refused: fr`✗ refusée`,
      nosource: fr`~ sans source`
    }[state];
    process.stderr.write(
      `${label.padEnd(15)} ${a.file}${state === 'stale' ? fr` (${src} ne porte plus ce trou)` : state === 'orphan' ? fr` (${src} introuvable)` : why ? fr` : ${why}` : ''}\n`
    );
  }
  process.stderr.write(
    fr`${list.length} acceptation${list.length > 1 ? 's' : ''} : ${counts.applicable} applicable${counts.applicable > 1 ? 's' : ''}, ${counts.stale} périmée${counts.stale > 1 ? 's' : ''}, ${counts.orphan} orpheline${counts.orphan > 1 ? 's' : ''}, ${counts.refused} refusée${counts.refused > 1 ? 's' : ''}${counts.nosource ? fr`, ${counts.nosource} sans source` : ''}${errors.length ? fr` ; ${errors.length} fichier${errors.length > 1 ? 's' : ''} illisible${errors.length > 1 ? 's' : ''}` : ''}\n`
  );
  if (o.format === 'json') process.stdout.write(`${JSON.stringify({ counts, results, errors }, null, 2)}\n`);
  if (
    errors.length ||
    counts.refused ||
    (failOn.includes('stale') && counts.stale) ||
    (failOn.includes('orphan') && counts.orphan)
  )
    process.exitCode = 1;
}
