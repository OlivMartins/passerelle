/*
 * Passerelle — AI help : aiguillage de l’accueil (POST /v1/ai-help/intent).
 *
 * Quand l’aiguillage local de la page hésite, l’utilisateur peut demander au modèle d’AI help quelle section traite sa
 * demande. Ne part que la phrase tapée dans la barre : bornée (INTENT_MAX_CHARS), faite des seuls caractères qu’admet
 * la barre (intentClean, sinon refusée), masquée comme les autres demandes (ai_help.data.redact), jamais un contenu
 * collé, qui s’aiguille dans la page sans modèle. Le modèle choisit dans l’énumération fermée des destinations ; sa
 * réponse est contrôlée (intentModelAnswer) avant de repartir vers la page.
 * Quota, budget du jour, métriques et journal d’audit sont ceux des travaux.
 */
import crypto from 'node:crypto';
import {
  aihRedact,
  INTENT_MAX_CHARS,
  intentClean,
  INTENT_PROMPT_VERSION,
  intentModelAnswer,
  intentModelRequest,
  intentRoute,
  intentSniff
} from '../../engine/index.js';
import { HttpError } from '../common.js';
import { opsAuditEvent, opsInc, opsObserve } from '../ops.js';
import { aihChat } from './client.js';
import { aihShown } from './config.js';
import { aihQuota } from './jobs.js';
import { fr } from '../../i18n/index.js';

/*
 * body : { text }. ctx : { check, usage(), caller, auditRequests, signal }.
 * Rend { destination (identifiant ou null), confidence, reason, local, usage, prompt_version }.
 */
export async function aihRouteIntent(body, ctx) {
  const text = typeof body.text === 'string' ? body.text.trim() : '';
  if (!text) throw new HttpError(400, fr`text attendu : la demande tapée dans la barre de l’accueil`);
  if (text.length > INTENT_MAX_CHARS)
    throw new HttpError(413, fr`demande trop longue : ${INTENT_MAX_CHARS} caractères au plus`);
  if (intentSniff(text))
    throw new HttpError(
      400,
      fr`contenu reconnu (requête, pipeline, journal) : il s’aiguille dans la page, sans modèle, et n’est pas envoyé`
    );
  // La barre ne laisse passer que lettres, chiffres et ponctuation simple : le service n’accepte rien d’autre
  if (intentClean(text) !== text)
    throw new HttpError(400, fr`caractères non admis : lettres, chiffres et ponctuation simple seulement`);
  const p = ctx.check.profiles.get('default');
  const why = aihQuota(p, ctx.usage());
  if (why) throw new HttpError(429, why);
  const masked = aihRedact(text, p.data.redact, {});
  const req = intentModelRequest(masked);
  const sent = JSON.stringify(req.messages);
  const entry = {
    action: 'ai-help.intent',
    token: ctx.caller,
    profile: p.name,
    host: aihShown(p).host,
    request_bytes: Buffer.byteLength(sent),
    request_sha256: crypto.createHash('sha256').update(sent).digest('hex').slice(0, 16),
    tokens_in: 0,
    tokens_out: 0
  };
  if (ctx.auditRequests === 'full') entry.request = req.messages;
  const audit = (outcome, extra) => {
    if (ctx.auditRequests !== 'none') opsAuditEvent(Object.assign(entry, extra, { outcome }));
  };
  const t0 = Date.now();
  let res;
  try {
    res = await aihChat(p, { messages: req.messages, schema: req.schema, signal: ctx.signal });
  } catch (e) {
    opsInc('passerelle_ai_help_upstream_errors_total', { class: e.cls || 'autre' });
    audit(fr`erreur ${e.cls || ''}`.trim(), { ms: Date.now() - t0 });
    throw new HttpError(e.cls === 'aborted' ? 499 : 502, fr`service de modèle : ${e.message}`);
  }
  const ms = Date.now() - t0;
  opsObserve('passerelle_ai_help_upstream_seconds', { profile: p.name }, ms / 1000);
  opsInc('passerelle_ai_help_tokens_total', { profile: p.name, direction: 'input' }, res.usage.input);
  opsInc('passerelle_ai_help_tokens_total', { profile: p.name, direction: 'output' }, res.usage.output);
  const u = ctx.usage();
  u.tokens += res.usage.input + res.usage.output;
  u.requests++;
  const a = intentModelAnswer(res.text);
  audit(a.ok ? 'ok' : 'hors format', {
    ms,
    tokens_in: res.usage.input,
    tokens_out: res.usage.output,
    destination: a.ok ? a.id || 'none' : null
  });
  if (!a.ok) throw new HttpError(502, a.error);
  return {
    destination: a.id,
    confidence: a.confidence,
    reason: a.reason,
    // Ce que l’aiguillage local proposait, pour comparer (et pour l’évaluation)
    local: intentRoute(text)
      .results.slice(0, 3)
      .map(r => r.id),
    usage: res.usage,
    prompt_version: INTENT_PROMPT_VERSION
  };
}
