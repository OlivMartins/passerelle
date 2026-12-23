/*
 * Passerelle — AI help : l’orchestrateur. Un travail par demande de l’interface (ou de la CLI) ; dans un travail, un
 * essai par trou, jugé par les épreuves (oracles.js), avec l’erreur rendue au modèle entre deux essais (max_attempts).
 *
 *   état d’un trou : proposée → gardée → compilée → exécutée → confirmée | différente
 *                    ou refusée, impossible, indisponible
 *
 * Le travail survit à la fermeture du navigateur ; il s’annule (DELETE) par AbortController. Concurrence par profil,
 * file bornée (429), requests_per_minute, tokens_per_day. Le service retraduit lui-même l’entrée (pool de calcul) et
 * recalcule les trous : il ne croit pas un trou envoyé par le client.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  aihApply,
  aihBind,
  aihEngineConfig,
  aihUnboundParams,
  assistRuby,
  DEFAULT_CONFIG
} from '../../engine/index.js';
import { expand, HttpError, log } from '../common.js';
import { opsAuditEvent, opsInc, opsObserve, opsWithSpan } from '../ops.js';
import { aihChat } from './client.js';
import { aihShown } from './config.js';
import { AIH_BENCH_SKIP, aihLang, aihOracleGuard, aihOracleSql, aihOracleVrl } from './oracles.js';
import { aihWork } from './pool.js';
import { fr } from '../../i18n/index.js';

const JOBS = new Map();
const MAX_JOBS = 200;
const JOB_TTL = 3600 * 1000;
const STAGE_RANK = { proposée: 1, gardée: 2, compilée: 3, exécutée: 4, confirmée: 5 };

/* ---------- Quotas et concurrence, par profil ---------- */
const lanes = new Map();
function lane(p) {
  let l = lanes.get(p.name);
  if (!l) lanes.set(p.name, (l = { running: 0, waiting: [], calls: [] }));
  return l;
}
async function acquire(p, signal) {
  const l = lane(p);
  if (l.running < p.concurrency) {
    l.running++;
    return;
  }
  if (l.waiting.length >= 64)
    throw new HttpError(429, fr`trop de demandes en attente pour ce profil, réessayez plus tard`);
  await new Promise((resolve, reject) => {
    const w = { resolve, reject };
    l.waiting.push(w);
    if (signal)
      signal.addEventListener('abort', () => {
        const i = l.waiting.indexOf(w);
        if (i >= 0) l.waiting.splice(i, 1);
        reject(new Error('annulé'));
      });
  });
  l.running++;
}
function release(p) {
  const l = lane(p);
  l.running--;
  const w = l.waiting.shift();
  if (w) w.resolve();
}
// requests_per_minute : fenêtre glissante d’une minute ; tokens_per_day : la consommation du jour.
// Aussi pour l’aiguillage de l’accueil (intent.js) : un seul compteur par profil, quelle que soit la route
function quota(p, usage) {
  const l = lane(p);
  const now = Date.now();
  l.calls = l.calls.filter(t => now - t < 60000);
  if (p.requests_per_minute && l.calls.length >= p.requests_per_minute)
    return fr`quota de ${p.requests_per_minute} demandes par minute atteint, reprise dans ${Math.ceil((60000 - (now - l.calls[0])) / 1000)} s`;
  if (p.tokens_per_day && usage.tokens >= p.tokens_per_day)
    return fr`budget de ${p.tokens_per_day} jetons par jour épuisé (ai_help.tokens_per_day)`;
  l.calls.push(now);
  return '';
}

export const aihQuota = quota;

/* ---------- Cache à adresse de contenu ---------- */
const CACHE = new Map();
function cacheKey(p, req, hole) {
  return crypto
    .createHash('sha256')
    .update([req.key, p.name, p.api, p.model, aihShown(p).host, hole.fingerprint].join('|'))
    .digest('hex');
}
function cacheGet(p, key) {
  if (CACHE.has(key)) return CACHE.get(key);
  if (!p.cache_dir) return null;
  try {
    const v = JSON.parse(fs.readFileSync(path.join(expand(p.cache_dir), `${key}.json`), 'utf8'));
    CACHE.set(key, v);
    return v;
  } catch {
    return null;
  }
}
function cachePut(p, key, v) {
  CACHE.set(key, v);
  if (CACHE.size > 2000) CACHE.delete(CACHE.keys().next().value);
  if (!p.cache_dir) return;
  try {
    fs.mkdirSync(expand(p.cache_dir), { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(expand(p.cache_dir), `${key}.json`), JSON.stringify(v), { mode: 0o600 });
  } catch (e) {
    log('warn', fr`AI help : cache illisible ou en lecture seule`, { error: e.code || e.message });
  }
}

/* ---------- Le travail ---------- */
function emit(job, type, data) {
  const ev = { seq: job.events.length + 1, type, data, at: Date.now() };
  job.events.push(ev);
  for (const fn of job.listeners) fn(ev);
}
function publicHole(h) {
  return {
    id: h.id,
    kind: h.kind,
    slot: h.slot,
    assist: h.assist,
    title: h.title,
    reason: h.reason,
    table: h.context ? h.context.table : '',
    fingerprint: h.fingerprint,
    objects: h.objects ? h.objects.length : undefined
  };
}
export function aihJobView(job) {
  return {
    id: job.id,
    domain: job.domain,
    state: job.state,
    created: new Date(job.created).toISOString(),
    profile: job.profile,
    verdict: job.verdict,
    usage: job.usage,
    holes: job.items.map(it =>
      Object.assign(publicHole(it.hole), {
        status: it.status,
        reasonStatus: it.why || '',
        attempts: it.attempts,
        proposal: it.proposal
      })
    )
  };
}
export const aihJob = id => JOBS.get(id) || null;
/*
 * Log vers Vector : un trou vrl.parse enverrait des lignes de journal (masquées). Il faut deux accords : l’exploitant
 * met « logs » dans ai_help.data.domains, et l’utilisateur consent à chaque demande (consent: "lignes").
 */
export function aihConsent(b) {
  if (b && b.domain === 'logs' && b.consent !== 'lignes' && b.consent !== 'lines')
    throw new HttpError(
      403,
      fr`Log vers Vector : les lignes non reconnues partiraient vers le modèle (masquées : adresses, courriels, secrets remplacés). Renvoyez la demande avec consent: "lignes" si l’utilisateur y consent.`
    );
}
function sweep() {
  const now = Date.now();
  for (const [id, j] of JOBS) if (j.state !== 'running' && now - j.created > JOB_TTL) JOBS.delete(id);
  while (JOBS.size > MAX_JOBS) JOBS.delete(JOBS.keys().next().value);
}

/*
 * Crée un travail. body : { domain, input, options, engine_config, holes? (identifiants à remplir) }.
 * ctx : { cfg, check, pool, usage, caller, audit (requests: none|digest|full) }. Rend le travail (202 côté HTTP).
 */
export async function aihCreateJob(body, ctx) {
  const b = body || {};
  const chk = ctx.check;
  if (!chk || !chk.enabled)
    throw new HttpError(503, fr`AI help est désactivé dans la configuration du service (ai_help.enabled)`);
  if (chk.errors.length) throw new HttpError(503, fr`configuration ai_help refusée : ${chk.errors[0]}`);
  const def = chk.profiles.get('default');
  if (typeof b.domain !== 'string' || !b.domain)
    throw new HttpError(
      400,
      fr`domain attendu (dsl, kibana, grafana, watcher, logstash, ingest, logs, schema, analyzers)`
    );
  if (!def.data.domains.includes(b.domain))
    throw new HttpError(403, fr`domaine « ${b.domain} » exclu de ce qui part vers le modèle (ai_help.data.domains)`);
  aihConsent(b);
  if (typeof b.input !== 'string' || !b.input.trim()) throw new HttpError(400, fr`input attendu : le texte à traduire`);
  // Règle anti-SSRF : aucune adresse de modèle ne vient de la requête ; seule la configuration du service compte
  const cfg = aihEngineConfig(ctx.cfg, b.engine_config);
  sweep();
  const prep = await ctx.pool.run({
    op: 'prepare',
    domain: b.domain,
    input: b.input,
    options: b.options || {},
    cfg,
    ai: {
      literals: def.data.literals,
      redact: def.data.redact,
      schema: def.data.schema,
      max_request_bytes: def.data.max_request_bytes
    }
  });
  const wanted = Array.isArray(b.holes) && b.holes.length ? new Set(b.holes.map(String)) : null;
  const job = {
    id: crypto.randomUUID(),
    domain: b.domain,
    // Le masquage de la demande : une acceptation le rejoue pour relier les mêmes paramètres aux mêmes valeurs
    masking: { literals: def.data.literals, redact: def.data.redact },
    created: Date.now(),
    state: 'running',
    verdict: prep.verdict,
    profile: aihShown(def),
    usage: { input: 0, output: 0 },
    items: prep.holes
      .filter(h => !wanted || wanted.has(h.id))
      .map(h => ({
        hole: h,
        req: prep.requests[h.id] || null,
        text: prep.texts[h.id] || null,
        status: 'en attente',
        attempts: [],
        proposal: null
      })),
    allHoles: prep.holes,
    // « Autre proposition » : sans le cache, avec une graine et une température qui changent
    vary: Number.isInteger(b.vary) && b.vary > 0 ? Math.min(b.vary, 20) : 0,
    events: [],
    listeners: new Set(),
    abort: new AbortController(),
    caller: ctx.caller || null
  };
  JOBS.set(job.id, job);
  opsInc('passerelle_ai_help_jobs_created_total', { domain: job.domain });
  run(job, ctx).catch(e => log('error', fr`AI help : travail interrompu`, { job: job.id, error: e.message }));
  return job;
}
export function aihCancel(job) {
  if (job.state !== 'running') return false;
  job.abort.abort();
  job.state = 'cancelled';
  emit(job, 'done', { state: 'cancelled' });
  return true;
}

async function run(job, ctx) {
  for (const it of job.items) {
    if (job.abort.signal.aborted) break;
    try {
      await runHole(job, it, ctx);
    } catch (e) {
      it.status = e.message === 'annulé' ? 'annulée' : 'indisponible';
      it.why = e.message;
    }
    opsInc('passerelle_ai_help_jobs_total', { domain: job.domain, slot: it.hole.slot, outcome: it.status });
    emit(job, 'result', { hole: it.hole.id, status: it.status, why: it.why || '', proposal: it.proposal });
  }
  if (job.state === 'running') {
    job.state = 'done';
    emit(job, 'done', { state: 'done' });
  }
}
// Le profil d’un trou : la route de sa sorte (esql, eql…), sinon celle de son emplacement, sinon le profil par défaut
function profileFor(ctx, slot, kind) {
  const chk = ctx.check;
  // L’évaluation (CLI) impose un profil nommé ; le service suit les routes
  if (ctx.profile) return chk.profiles.get(ctx.profile) || chk.profiles.get('default');
  const routes = (chk.profiles.get('default') && ctx.cfg.ai_help.routes) || {};
  const name = (kind && routes[kind]) || routes[slot] || 'default';
  return chk.profiles.get(name) || chk.profiles.get('default');
}

async function runHole(job, it, ctx) {
  const h = it.hole;
  const stage = s => emit(job, 'stage', { hole: h.id, stage: s });
  if (h.assist === 'explain' || h.assist === 'none') {
    it.status = 'indisponible';
    it.why =
      h.assist === 'none'
        ? fr`rien à proposer : c’est l’entrée qui est à corriger`
        : fr`explication seulement (Expliquer)`;
    return;
  }
  if (!it.req) {
    it.status = 'indisponible';
    it.why = fr`demande impossible à préparer`;
    return;
  }
  if (it.req.error) {
    it.status = 'refusée';
    it.why = it.req.error;
    return;
  }
  const p = profileFor(ctx, h.slot, h.kind);
  const lang = aihLang(h.slot);
  // Règles d’abord, quand elles savent (sous-ensemble de Ruby) : aucun appel au modèle
  if (h.assist === 'rules' && h.kind === 'ruby' && typeof h.source === 'string') {
    const r = assistRuby(h.source, { ns: true, tag: h.id });
    if (!r.error) {
      const done = await judge(
        job,
        it,
        ctx,
        r.vrl,
        { assumptions: r.notes || [], origin: { source: 'règles' } },
        p,
        lang
      );
      if (done) return;
    }
  }
  let feedback = '';
  const attempts = Math.max(1, Math.min(10, p.max_attempts));
  for (let n = 1; n <= attempts; n++) {
    if (job.abort.signal.aborted) throw new Error('annulé');
    const messages = it.req.messages.slice();
    if (feedback)
      messages.push({
        role: 'user',
        content: `Ta proposition précédente a été refusée par Passerelle : ${feedback}\nCorrige-la. Même format de réponse.`
      });
    const key = cacheKey(p, it.req, h);
    let answer = n === 1 && !job.vary ? cacheGet(p, key) : null;
    const cached = !!answer;
    if (cached) opsInc('passerelle_ai_help_cache_hits_total');
    if (!answer) {
      const why = quota(p, ctx.usage());
      if (why) {
        it.status = 'indisponible';
        it.why = why;
        return;
      }
      await acquire(p, job.abort.signal);
      const t0 = Date.now();
      let res;
      try {
        stage('demande');
        const pv = job.vary
          ? Object.assign({}, p, { seed: p.seed + job.vary, temperature: Math.max(p.temperature, 0.4) })
          : p;
        // Trace OpenTelemetry selon les conventions GenAI : le modèle, l’hôte, les jetons ; jamais le contenu
        const shown = aihShown(pv);
        const [addr, port] = shown.host.split(/:(?=\d+$)/);
        res = await opsWithSpan(
          `chat ${pv.model}`,
          3,
          {
            'gen_ai.operation.name': 'chat',
            'gen_ai.system': pv.api === 'ollama' ? 'ollama' : 'openai',
            'gen_ai.provider.name': pv.api === 'ollama' ? 'ollama' : 'openai',
            'gen_ai.request.model': pv.model,
            'gen_ai.request.temperature': pv.temperature,
            'gen_ai.request.seed': pv.seed,
            'gen_ai.request.max_tokens': pv.max_output_tokens,
            'server.address': addr,
            'server.port': port ? Number(port) : undefined,
            'passerelle.ai_help.profile': p.name,
            'passerelle.ai_help.slot': h.slot,
            'passerelle.ai_help.attempt': n
          },
          async span => {
            const out = await aihChat(pv, {
              messages,
              schema: it.req.schema,
              signal: job.abort.signal,
              onToken: t => emit(job, 'token', { hole: h.id, text: t })
            });
            if (span)
              Object.assign(span.attrs, {
                'gen_ai.response.model': out.model,
                'gen_ai.usage.input_tokens': out.usage.input,
                'gen_ai.usage.output_tokens': out.usage.output
              });
            return out;
          }
        );
      } catch (e) {
        opsInc('passerelle_ai_help_upstream_errors_total', { class: e.cls || 'autre' });
        audit(ctx, job, h, p, it.req, null, Date.now() - t0, fr`erreur ${e.cls || ''}`.trim(), messages);
        if (e.cls === 'aborted') throw new Error('annulé');
        it.status = 'indisponible';
        it.why = e.message;
        return;
      } finally {
        release(p);
      }
      const ms = Date.now() - t0;
      opsObserve('passerelle_ai_help_upstream_seconds', { profile: p.name }, ms / 1000);
      opsInc('passerelle_ai_help_tokens_total', { profile: p.name, direction: 'input' }, res.usage.input);
      opsInc('passerelle_ai_help_tokens_total', { profile: p.name, direction: 'output' }, res.usage.output);
      const u = ctx.usage();
      u.tokens += res.usage.input + res.usage.output;
      u.requests++;
      job.usage.input += res.usage.input;
      job.usage.output += res.usage.output;
      audit(ctx, job, h, p, it.req, res, ms, 'ok', messages);
      answer = { json: res.json, text: res.text, usage: res.usage, model: res.model, fingerprint: res.fingerprint, ms };
    }
    const j = answer.json;
    const attempt = {
      n,
      cached,
      ms: answer.ms,
      tokens: answer.usage,
      code: j && typeof j.code === 'string' ? j.code : '',
      checks: []
    };
    it.attempts.push(attempt);
    if (!j || typeof j.code !== 'string' || !['ok', 'impossible'].includes(j.status)) {
      feedback = fr`réponse hors du format demandé ({"status":"ok"|"impossible","code":"…","assumptions":[…]})`;
      attempt.error = feedback;
      emit(job, 'check', { hole: h.id, attempt: n, step: 'format', status: 'err', detail: feedback });
      continue;
    }
    if (j.status === 'impossible') {
      it.status = 'impossible';
      it.why = (j.assumptions || []).join(fr` ; `) || fr`le modèle juge l’emplacement impossible à remplir fidèlement`;
      return;
    }
    stage('proposée');
    const origin = {
      source: 'modèle',
      profile: p.name,
      host: aihShown(p).host,
      model: answer.model,
      fingerprint: answer.fingerprint,
      at: new Date().toISOString()
    };
    const ok = await judge(
      job,
      it,
      ctx,
      j.code,
      { assumptions: Array.isArray(j.assumptions) ? j.assumptions.map(String).slice(0, 8) : [], origin, attempt },
      p,
      lang
    );
    if (ok) {
      if (!cached && !job.vary) cachePut(p, key, answer);
      return;
    }
    feedback = attempt.error;
  }
  it.status = 'refusée';
  it.why = fr`aucune proposition n’a passé les épreuves en ${attempts} essai${attempts > 1 ? 's' : ''} : ${feedback}`;
}

// Les épreuves d’une proposition ; rend vrai si elle est gardée (au moins), faux si elle est refusée
async function judge(job, it, ctx, rawCode, meta, p, lang) {
  const h = it.hole;
  const attempt = meta.attempt || { checks: [] };
  const check = c => {
    attempt.checks.push(c);
    emit(job, 'check', Object.assign({ hole: h.id, attempt: attempt.n || 0 }, c));
    return c.status !== 'err';
  };
  const code = String(rawCode).trim();
  const guard = await opsWithSpan(
    'ai_help.guard',
    1,
    { 'passerelle.ai_help.step': 'guard', 'passerelle.ai_help.slot': h.slot },
    async span => {
      const g = aihOracleGuard(h, code);
      if (span) span.attrs['passerelle.ai_help.outcome'] = g.status;
      return g;
    }
  );
  if (!check(guard)) {
    attempt.error = attempt.checks.at(-1).detail;
    return false;
  }
  const unknown = aihUnboundParams(code).filter(k => !(it.req.params || {})[k]);
  if (unknown.length) {
    attempt.error = fr`paramètre inconnu : ${unknown.join(', ')} (seuls ${Object.keys(it.req.params || {}).join(', ') || fr`aucun`} existent)`;
    check({ step: 'guard', status: 'err', detail: attempt.error });
    return false;
  }
  emit(job, 'stage', { hole: h.id, stage: 'gardée' });
  // Les valeurs reviennent APRÈS la garde
  const bound = aihBind(code, it.req, lang);
  const applied = it.text ? aihApply(it.text, h, bound) : null;
  if (it.text && applied === null) {
    attempt.error = fr`le marqueur du trou est absent du texte traduit`;
    check({ step: 'apply', status: 'err', detail: attempt.error });
    return false;
  }
  const results =
    lang === 'vrl'
      ? await aihOracleVrl(h, applied)
      : lang === 'sql'
        ? await aihOracleSql(h, bound, applied, job.allHoles)
        : [];
  for (const r of results) {
    if (!check(r)) {
      attempt.error = fr`${r.step === 'compile' ? 'compilation' : fr`exécution`} : ${r.detail}`;
      return false;
    }
  }
  check(AIH_BENCH_SKIP);
  const reached = results.filter(r => r.status === 'ok').map(r => (r.step === 'compile' ? 'compilée' : 'exécutée'));
  const status = reached.length ? reached[reached.length - 1] : 'gardée';
  emit(job, 'stage', { hole: h.id, stage: status });
  it.status = status;
  it.proposal = {
    code: bound,
    masked: code,
    parameters: Object.keys(it.req.params || {}),
    // Valeurs masquées à l’envoi, remises après la garde : celles de l’entrée du client, qui les connaît déjà
    values: Object.assign({}, it.req.params || {}),
    assumptions: meta.assumptions,
    origin: meta.origin,
    masking: job.masking || { literals: 'mask', redact: [] },
    evidence: Object.fromEntries(attempt.checks.map(c => [c.step, { status: c.status, detail: c.detail }])),
    applied
  };
  return STAGE_RANK[status] >= 2;
}

/*
 * Modifier : une proposition écrite (ou corrigée) par l’utilisateur passe les mêmes épreuves, sans appel au modèle.
 * body : { domain, input, options, engine_config, hole, code }. Rend { status, proposal, checks }.
 */
export async function aihJudgeCode(body, ctx) {
  const b = body || {};
  const def = ctx.check.profiles.get('default');
  if (!def.data.domains.includes(b.domain))
    throw new HttpError(403, fr`domaine « ${b.domain} » exclu de ce qui part vers le modèle (ai_help.data.domains)`);
  if (typeof b.code !== 'string' || !b.code.trim())
    throw new HttpError(400, fr`code attendu : la proposition à éprouver`);
  const prep = await ctx.pool.run({
    op: 'prepare',
    domain: String(b.domain),
    input: String(b.input || ''),
    options: b.options || {},
    cfg: aihEngineConfig(ctx.cfg, b.engine_config),
    ai: {
      literals: def.data.literals,
      redact: def.data.redact,
      schema: def.data.schema,
      max_request_bytes: def.data.max_request_bytes
    }
  });
  const h = prep.holes.find(x => x.id === String(b.hole));
  if (!h) throw new HttpError(404, fr`trou inconnu dans cette traduction : ${b.hole}`);
  // Le code de l’utilisateur porte ses valeurs en clair : rien à relier ni à rétablir à l’application
  const job = {
    id: 'modifier',
    domain: b.domain,
    masking: { literals: 'keep', redact: [] },
    events: [],
    listeners: new Set(),
    allHoles: prep.holes
  };
  const it = {
    hole: h,
    req: prep.requests[h.id] || { params: {}, redactions: {} },
    text: prep.texts[h.id] || null,
    status: 'en attente',
    attempts: []
  };
  // Le code de l’utilisateur porte déjà ses valeurs : aucun paramètre à relier
  const attempt = { n: 1, checks: [], code: b.code };
  const ok = await judge(
    job,
    it,
    ctx,
    b.code,
    { assumptions: [], origin: { source: 'utilisateur' }, attempt },
    def,
    aihLang(h.slot)
  );
  return {
    status: ok ? it.status : 'refusée',
    why: ok ? '' : attempt.error,
    proposal: it.proposal,
    checks: attempt.checks
  };
}

/*
 * Éprouver un code proposé hors du service (outil MCP passerelle_check_proposal) : les mêmes épreuves que pour une
 * proposition du modèle, sans modèle ni configuration ai_help. Le code peut porter ses valeurs, ou les paramètres
 * {pN:String} de la source masquée (passerelle_holes), reliés après la garde. Rend { status, why, proposal, checks, hole }.
 */
export async function aihProve(b, cfg, data) {
  const d = Object.assign({}, DEFAULT_CONFIG.ai_help.data, data || {});
  const prep = aihWork({
    op: 'prepare',
    domain: String(b.domain || ''),
    input: String(b.input || ''),
    options: b.options || {},
    cfg,
    ai: { literals: d.literals, redact: d.redact, schema: d.schema, max_request_bytes: d.max_request_bytes }
  });
  const h = prep.holes.find(x => x.id === String(b.hole));
  if (!h) return { status: 'refusée', why: fr`trou inconnu dans cette traduction : ${b.hole}`, checks: [], hole: null };
  if (h.slot === 'input.fix' || typeof b.code !== 'string' || !b.code.trim())
    return {
      status: 'refusée',
      why: h.slot === 'input.fix' ? fr`une entrée corrigée se traduit, elle ne s’éprouve pas` : fr`code attendu`,
      checks: [],
      hole: h
    };
  const placeholders = aihUnboundParams(b.code).length > 0;
  const job = {
    id: 'mcp',
    domain: b.domain,
    masking: placeholders ? { literals: d.literals, redact: d.redact } : { literals: 'keep', redact: [] },
    events: [],
    listeners: new Set(),
    allHoles: prep.holes
  };
  const it = {
    hole: h,
    req: prep.requests[h.id] || { params: {}, redactions: {} },
    text: prep.texts[h.id] || null,
    status: 'en attente',
    attempts: []
  };
  const attempt = { n: 1, checks: [], code: b.code };
  const ok = await judge(
    job,
    it,
    {},
    b.code,
    { assumptions: [], origin: { source: 'mcp' }, attempt },
    null,
    aihLang(h.slot)
  );
  return {
    status: ok ? it.status : 'refusée',
    why: ok ? '' : attempt.error,
    proposal: it.proposal,
    checks: attempt.checks,
    hole: h
  };
}

// Journal d’audit : une ligne par appel (jeton appelant, profil, hôte, domaine, emplacement, empreintes, tailles, durée)
function audit(ctx, job, h, p, req, res, ms, outcome, messages) {
  const entry = {
    action: 'ai-help.model',
    token: job.caller,
    profile: p.name,
    host: aihShown(p).host,
    domain: job.domain,
    slot: h.slot,
    hole_fingerprint: h.fingerprint,
    request_bytes: req.bytes,
    request_sha256: req.sha256.slice(0, 16),
    tokens_in: res ? res.usage.input : 0,
    tokens_out: res ? res.usage.output : 0,
    ms,
    outcome,
    job: job.id
  };
  if (ctx.auditRequests === 'full') entry.request = messages;
  if (ctx.auditRequests !== 'none') opsAuditEvent(entry);
}
