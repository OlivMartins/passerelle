/*
 * Passerelle — AI help : routes /v1/ai-help/* du service et état partagé (diagnostic, consommation du jour).
 *
 * src/server.js délègue ici, après l’authentification et la portée « ai_help » (mêmes jetons, même journal d’audit que
 * les autres routes). Règle anti-SSRF : aucune route ne prend d’adresse de modèle ; seule la configuration du service compte.
 */
import { aihEngineConfig } from '../../engine/index.js';
import { HttpError, log } from '../common.js';
import { opsLiveRegister } from '../ops.js';
import { aihChat } from './client.js';
import { aihCheck, aihShown } from './config.js';
import { aihDoctor } from './doctor.js';
import { aihRouteIntent } from './intent.js';
import { aihCancel, aihConsent, aihCreateJob, aihJob, aihJobView, aihJudgeCode } from './jobs.js';
import { aihPool } from './pool.js';
import { fr } from '../../i18n/index.js';

const DOCTOR_EVERY = 5 * 60 * 1000;
// État du service : configuration en cours, dernier diagnostic, consommation du jour
export const aihState = {
  cfg: null,
  check: null,
  doctor: null,
  doctoring: null,
  timer: null,
  usage: { day: '', tokens: 0, requests: 0 }
};
const today = () => new Date().toISOString().slice(0, 10);
// Pool de calcul (retraduction, masquage), créé au premier besoin
let pool = null;
const poolOf = () => {
  if (!pool) pool = aihPool({ size: 2, queue: 32, timeout: 30000 });
  return pool;
};
export function aihStop() {
  if (pool) pool.close();
  pool = null;
}
// Métriques calculées au relevé : budget du jour restant, jours avant l’expiration du certificat du modèle
opsLiveRegister('passerelle_ai_help_budget_remaining', () => {
  const chk = aihState.check;
  if (!chk || !chk.enabled) return [];
  return [...chk.profiles.values()]
    .filter(p => p.tokens_per_day)
    .map(p => [`profile="${p.name}"`, Math.max(0, p.tokens_per_day - aihUsage().tokens)]);
});
opsLiveRegister('passerelle_ai_help_tls_expiry_seconds', () => {
  const d = aihState.doctor;
  return d && d.tls && d.tls.expiry
    ? [[`profile="${d.profile.name}"`, Math.round((d.tls.expiry - Date.now()) / 1000)]]
    : [];
});
export function aihUsage() {
  if (aihState.usage.day !== today()) aihState.usage = { day: today(), tokens: 0, requests: 0 };
  return aihState.usage;
}

// Diagnostic en arrière-plan : il ne bloque ni le démarrage ni une requête
export function aihRunDoctor() {
  if (aihState.doctoring || !aihState.check || !aihState.check.enabled) return aihState.doctoring;
  const cfg = aihState.cfg;
  aihState.doctoring = aihDoctor({ cfg })
    .then(d => {
      if (aihState.cfg === cfg) aihState.doctor = d;
      if (d.worst === 'err')
        log('warn', fr`AI help : le service de modèle ne répond pas comme attendu`, {
          etape: (d.steps.find(s => s.status === 'err') || {}).label,
          detail: (d.steps.find(s => s.status === 'err') || {}).detail
        });
      return d;
    })
    .catch(e => log('error', fr`AI help : diagnostic interrompu`, { error: e.message }))
    .finally(() => {
      aihState.doctoring = null;
    });
  return aihState.doctoring;
}

/*
 * Démarrage et rechargement (SIGHUP) : contrôles de la section ai_help. Rend { errors, warnings } ; le service refuse de
 * démarrer (ou de recharger) quand AI help est activé et qu’une erreur reste.
 */
export function aihConfigure(cfg) {
  const check = aihCheck(cfg);
  return {
    check,
    adopt() {
      aihState.cfg = cfg;
      aihState.check = check;
      aihState.doctor = null;
      if (aihState.timer) clearInterval(aihState.timer);
      aihState.timer = null;
      if (check.enabled && !check.errors.length) {
        setTimeout(aihRunDoctor, 50).unref();
        aihState.timer = setInterval(aihRunDoctor, DOCTOR_EVERY);
        aihState.timer.unref();
      }
    }
  };
}

// Couleur de l’état du service, pour le bouton de l’interface
function health(enabled, configured, d, usage, budget) {
  if (!enabled || !configured) return 'grey';
  if (!d) return 'pending';
  if (d.worst === 'err') return 'red';
  if (d.worst === 'warn' || (budget && usage.tokens > budget * 0.9)) return 'amber';
  return 'green';
}
export function aihStatus() {
  const chk = aihState.check;
  if (!chk) return { enabled: false, configured: false, health: 'grey' };
  const def = chk.profiles.get('default');
  const shown = aihShown(def);
  const usage = aihUsage();
  const budget = def.tokens_per_day || 0;
  const configured = !chk.errors.length;
  return {
    enabled: chk.enabled,
    configured,
    health: health(chk.enabled, configured, aihState.doctor, usage, budget),
    errors: chk.enabled ? chk.errors : [],
    profile: shown,
    profiles: [...chk.profiles.values()].map(aihShown),
    local: shown.local,
    doctor: aihState.doctor,
    usage: {
      day: usage.day,
      tokens: usage.tokens,
      requests: usage.requests,
      budget,
      remaining: budget ? Math.max(0, budget - usage.tokens) : null
    },
    settings: {
      auto: def.auto,
      apply: def.apply,
      literals: def.data.literals,
      domains: def.data.domains,
      max_attempts: def.max_attempts
    }
  };
}

// Corps JSON d’une requête POST (la lecture et sa limite de taille sont celles du service)
function parseBody(text) {
  try {
    const j = JSON.parse(text);
    if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error(fr`objet attendu`);
    return j;
  } catch (e) {
    throw new HttpError(400, fr`JSON invalide : ${e.message}`);
  }
}
function ready() {
  const chk = aihState.check;
  if (!chk || !chk.enabled)
    throw new HttpError(503, fr`AI help est désactivé dans la configuration du service (ai_help.enabled)`);
  if (chk.errors.length) throw new HttpError(503, fr`configuration ai_help refusée : ${chk.errors[0]}`);
  return chk;
}
// SSE : les événements passés, puis ceux qui arrivent ; un commentaire toutes les 15 s garde la connexion (proxys)
function sse(req, res, job) {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-store',
    'x-accel-buffering': 'no',
    'x-content-type-options': 'nosniff',
    connection: 'keep-alive'
  });
  const after = Number(req.headers['last-event-id']) || 0;
  const write = ev => res.write(`id: ${ev.seq}\nevent: ${ev.type}\ndata: ${JSON.stringify(ev.data)}\n\n`);
  for (const ev of job.events) if (ev.seq > after) write(ev);
  if (job.state !== 'running') return res.end();
  const fn = ev => {
    write(ev);
    if (ev.type === 'done') finish();
  };
  const beat = setInterval(() => res.write(': ok\n\n'), 15000);
  const finish = () => {
    clearInterval(beat);
    job.listeners.delete(fn);
    res.end();
  };
  job.listeners.add(fn);
  req.on('close', () => {
    clearInterval(beat);
    job.listeners.delete(fn);
  });
}

/*
 * Une requête /v1/ai-help/*. io : { json(res, status, obj), readBody(req), rq }. Rend true si la route a répondu.
 * Aucune route ne prend d’adresse de modèle : un champ endpoint dans un corps est ignoré (règle anti-SSRF).
 */
export async function aihHandle(req, res, url, io) {
  const p = url.pathname;
  const m = /^\/v1\/ai-help\/jobs\/([0-9a-f-]{36})(\/events)?$/.exec(p);
  if (p === '/v1/ai-help/status') {
    if (req.method !== 'GET') {
      io.json(res, 405, { error: fr`méthode non autorisée` });
      return true;
    }
    // ?refresh=1 : relance le diagnostic et attend son résultat (bouton « Tester la connexion »)
    if (url.searchParams.get('refresh') === '1' && aihState.check && aihState.check.enabled) await aihRunDoctor();
    io.json(res, 200, aihStatus());
    return true;
  }
  if (p === '/v1/ai-help/check') {
    if (req.method !== 'POST') {
      io.json(res, 405, { error: fr`méthode non autorisée` });
      return true;
    }
    const chk = ready();
    const body = parseBody(await io.readBody(req));
    io.json(res, 200, await aihJudgeCode(body, { cfg: aihState.cfg, check: chk, pool: poolOf() }));
    return true;
  }
  if (p === '/v1/ai-help/jobs' || p === '/v1/ai-help/preview' || p === '/v1/ai-help/explain') {
    if (req.method !== 'POST') {
      io.json(res, 405, { error: fr`méthode non autorisée` });
      return true;
    }
    const chk = ready();
    const body = parseBody(await io.readBody(req));
    if (p === '/v1/ai-help/jobs') {
      const job = await aihCreateJob(body, {
        cfg: aihState.cfg,
        check: chk,
        pool: poolOf(),
        usage: aihUsage,
        caller: io.rq ? io.rq.token : null,
        auditRequests: chk.profiles.get('default').audit.requests
      });
      io.json(res, 202, { job: aihJobView(job) });
      return true;
    }
    // Aperçu (ce qui part, masqué, sans envoi) et explication : la même préparation que pour un travail
    const def = chk.profiles.get('default');
    if (!def.data.domains.includes(body.domain))
      throw new HttpError(
        403,
        fr`domaine « ${body.domain} » exclu de ce qui part vers le modèle (ai_help.data.domains)`
      );
    // L’aperçu n’envoie rien : il montre justement ce que le consentement couvrirait ; l’explication, elle, envoie
    if (p === '/v1/ai-help/explain') aihConsent(body);
    const prep = await poolOf().run({
      op: 'prepare',
      domain: String(body.domain || ''),
      input: String(body.input || ''),
      options: body.options || {},
      cfg: aihEngineConfig(aihState.cfg, body.engine_config),
      explain: p === '/v1/ai-help/explain',
      ai: {
        literals: def.data.literals,
        redact: def.data.redact,
        schema: def.data.schema,
        max_request_bytes: def.data.max_request_bytes
      }
    });
    const pick = body.hole ? prep.holes.filter(h => h.id === String(body.hole)) : prep.holes;
    if (p === '/v1/ai-help/preview') {
      io.json(res, 200, {
        profile: aihShown(def),
        literals: def.data.literals,
        requests: pick
          .filter(h => prep.requests[h.id])
          .map(h => ({
            hole: h.id,
            slot: h.slot,
            bytes: prep.requests[h.id].bytes,
            sha256: prep.requests[h.id].sha256,
            parameters: Object.keys(prep.requests[h.id].params),
            messages: prep.requests[h.id].messages,
            error: prep.requests[h.id].error || null
          }))
      });
      return true;
    }
    // Expliquer : un trou (ou le premier), en texte libre, au fil de l’eau ; jamais de code applicable
    const h = pick[0];
    const req0 = h && prep.requests[h.id] && prep.requests[h.id].explain;
    if (!req0) throw new HttpError(404, fr`aucun élément à expliquer dans cette traduction`);
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      'x-accel-buffering': 'no'
    });
    const ac = new AbortController();
    req.on('close', () => ac.abort());
    try {
      const r = await aihChat(def, {
        messages: req0.messages,
        structured: 'none',
        signal: ac.signal,
        onToken: t => res.write(`event: token\ndata: ${JSON.stringify({ text: t })}\n\n`)
      });
      const u = aihUsage();
      u.tokens += r.usage.input + r.usage.output;
      u.requests++;
      res.end(`event: done\ndata: ${JSON.stringify({ hole: h.id, usage: r.usage })}\n\n`);
    } catch (e) {
      res.end(`event: error\ndata: ${JSON.stringify({ error: e.message })}\n\n`);
    }
    return true;
  }
  // Accueil : quelle section traite cette demande ? La phrase seule, masquée ; une destination de la liste fermée
  if (p === '/v1/ai-help/intent') {
    if (req.method !== 'POST') {
      io.json(res, 405, { error: fr`méthode non autorisée` });
      return true;
    }
    const chk = ready();
    const body = parseBody(await io.readBody(req));
    // La page a fermé la connexion avant la réponse : l’appel au modèle est abandonné
    const ac = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) ac.abort();
    });
    io.json(
      res,
      200,
      await aihRouteIntent(body, {
        check: chk,
        usage: aihUsage,
        caller: io.rq ? io.rq.token : null,
        auditRequests: chk.profiles.get('default').audit.requests,
        signal: ac.signal
      })
    );
    return true;
  }
  if (m) {
    const job = aihJob(m[1]);
    if (!job) {
      io.json(res, 404, { error: fr`travail inconnu (ou expiré)` });
      return true;
    }
    if (m[2]) {
      if (req.method !== 'GET') io.json(res, 405, { error: fr`méthode non autorisée` });
      else sse(req, res, job);
      return true;
    }
    if (req.method === 'GET') io.json(res, 200, aihJobView(job));
    else if (req.method === 'DELETE') io.json(res, 200, { cancelled: aihCancel(job), job: aihJobView(job) });
    else io.json(res, 405, { error: fr`méthode non autorisée` });
    return true;
  }
  return false;
}
