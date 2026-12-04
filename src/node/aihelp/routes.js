/*
 * Passerelle — AI help : routes /v1/ai-help/* du service et état partagé (diagnostic, consommation du jour).
 *
 * src/server.js délègue ici, après l’authentification et la portée « ai_help » (mêmes jetons, même journal d’audit que
 * les autres routes). Règle anti-SSRF : aucune route ne prend d’adresse de modèle ; seule la configuration du service compte.
 */
import { log } from '../common.js';
import { aihCheck, aihShown } from './config.js';
import { aihDoctor } from './doctor.js';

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
        log('warn', 'AI help : le service de modèle ne répond pas comme attendu', {
          etape: (d.steps.find(s => s.status === 'err') || {}).label,
          detail: (d.steps.find(s => s.status === 'err') || {}).detail
        });
      return d;
    })
    .catch(e => log('error', 'AI help : diagnostic interrompu', { error: e.message }))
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

/*
 * Une requête /v1/ai-help/*. io : { json(res, status, obj) }. Rend true si la route a répondu.
 */
export async function aihHandle(req, res, url, io) {
  const p = url.pathname;
  if (p === '/v1/ai-help/status') {
    if (req.method !== 'GET') {
      io.json(res, 405, { error: 'méthode non autorisée' });
      return true;
    }
    // ?refresh=1 : relance le diagnostic et attend son résultat (bouton « Tester la connexion »)
    if (url.searchParams.get('refresh') === '1' && aihState.check && aihState.check.enabled) await aihRunDoctor();
    io.json(res, 200, aihStatus());
    return true;
  }
  return false;
}
