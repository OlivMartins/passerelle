/*
 * Passerelle — AI help : client du modèle, sur node:http et node:https, sans SDK ni dépendance d’exécution.
 *
 * Protocoles : openai (/v1/chat/completions, /v1/models : vLLM, llama.cpp, LM Studio, LiteLLM, fournisseurs) et ollama
 * (/api/chat, /api/tags). Ce que le client garantit :
 *   - le jeton part dans l’en-tête configuré, jamais dans l’adresse ; le fichier de jeton est relu à chaque appel ;
 *   - TLS toujours vérifié (autorité privée par tls.ca_file, mTLS, SNI) ; http:// seulement vers la boucle locale ;
 *   - délais de connexion et total séparés ; rejeux sur 429, 502, 503, 504 et coupure (attente exponentielle,
 *     Retry-After) ; aucune redirection suivie ; type de contenu vérifié ; réponse plafonnée ; jamais de « tools » ;
 *   - la fenêtre de contexte est contrôlée avant l’envoi, et envoyée (num_ctx) à chaque appel Ollama ;
 *   - sortie contrainte (json_schema, json) quand le service la connaît, analyse tolérante en repli.
 * Les messages d’erreur disent quoi faire (jeton refusé, modèle absent, quota, certificat non reconnu, délai).
 */
import dns from 'node:dns';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import { expand, VERSION } from '../common.js';
import { aihLocalHost, aihLoopbackIp, aihToken } from './config.js';
import { fr, lazy } from '../../i18n/index.js';

const MAX_RESPONSE = 4 * 1024 * 1024;

export class AihError extends Error {
  // cls : config, dns, connect, tls, timeout, auth, model, quota, upstream, format, too_big, aborted, cut, http
  constructor(cls, message, extra) {
    super(message);
    this.cls = cls;
    Object.assign(this, extra || {});
  }
}

/* ---------- Adresse, proxy, TLS ---------- */
function target(p) {
  let u;
  try {
    u = new URL(expand(p.endpoint).trim());
  } catch {
    throw new AihError('config', fr`adresse du modèle illisible (ai_help.endpoint)`);
  }
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const local = aihLocalHost(host);
  // Défense en profondeur : même si les contrôles de démarrage étaient contournés, rien ne part en clair sur le réseau
  if (u.protocol === 'http:' && !local)
    throw new AihError('config', fr`http:// n’est admis que sur la boucle locale (${u.host}) : utilisez https://`);
  if (u.protocol !== 'http:' && u.protocol !== 'https:')
    throw new AihError('config', fr`${u.protocol}// n’est pas admis pour le modèle`);
  return {
    u,
    host,
    local,
    secure: u.protocol === 'https:',
    port: Number(u.port) || (u.protocol === 'https:' ? 443 : 80),
    base: u.pathname.replace(/\/+$/, '')
  };
}
// Proxy à employer, ou null : jamais pour la boucle locale ; « env » lit HTTPS_PROXY / HTTP_PROXY et NO_PROXY
function proxyFor(p, t) {
  if (!p.proxy || t.local) return null;
  let raw = p.proxy;
  if (raw === 'env') {
    const env = process.env;
    raw = t.secure ? env.HTTPS_PROXY || env.https_proxy : env.HTTP_PROXY || env.http_proxy;
    const no = String(env.NO_PROXY || env.no_proxy || '')
      .split(',')
      .map(x => x.trim().toLowerCase())
      .filter(Boolean);
    const h = t.host.toLowerCase();
    if (no.some(n => n === '*' || h === n.replace(/^\./, '') || h.endsWith(n.startsWith('.') ? n : `.${n}`)))
      return null;
  }
  if (!raw) return null;
  const u = new URL(expand(raw));
  return { host: u.hostname.replace(/^\[|\]$/g, ''), port: Number(u.port) || (u.protocol === 'https:' ? 443 : 80), u };
}
function tlsOptions(p, t) {
  const o = { rejectUnauthorized: true, minVersion: 'TLSv1.2' };
  const c = p.tls || {};
  if (c.ca_file) o.ca = fs.readFileSync(expand(c.ca_file));
  if (c.crt_file) o.cert = fs.readFileSync(expand(c.crt_file));
  if (c.key_file) o.key = fs.readFileSync(expand(c.key_file));
  const sni = c.server_name || (net.isIP(t.host) ? '' : t.host);
  if (sni) o.servername = sni;
  return o;
}
// Tunnel CONNECT à travers un proxy http(s) : rend la socket, sur laquelle TLS est ensuite négocié de bout en bout
function tunnel(px, t, ms, signal) {
  return new Promise((resolve, reject) => {
    const mod = px.u.protocol === 'https:' ? https : http;
    const headers = { host: `${t.host}:${t.port}` };
    if (px.u.username)
      headers['proxy-authorization'] =
        `Basic ${Buffer.from(`${decodeURIComponent(px.u.username)}:${decodeURIComponent(px.u.password)}`).toString('base64')}`;
    const req = mod.request({
      host: px.host,
      port: px.port,
      method: 'CONNECT',
      path: `${t.host}:${t.port}`,
      headers,
      agent: false,
      signal
    });
    const timer = setTimeout(() => req.destroy(new AihError('timeout', fr`délai de connexion dépassé (proxy)`)), ms);
    req.on('connect', (res, socket) => {
      clearTimeout(timer);
      if (res.statusCode !== 200) {
        socket.destroy();
        return reject(
          new AihError('connect', fr`le proxy refuse le tunnel vers ${t.host}:${t.port} (HTTP ${res.statusCode})`)
        );
      }
      resolve(socket);
    });
    req.on('error', e => {
      clearTimeout(timer);
      reject(e instanceof AihError ? e : new AihError('connect', fr`proxy injoignable (${e.code || e.message})`));
    });
    req.end();
  });
}

/* ---------- Une requête HTTP, sans rejeu ---------- */
const TLS_CODES = lazy(() => ({
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: fr`certificat non reconnu : renseignez tls.ca_file (autorité qui l’a signé)`,
  UNABLE_TO_GET_ISSUER_CERT_LOCALLY: fr`certificat non reconnu : renseignez tls.ca_file (autorité qui l’a signé)`,
  SELF_SIGNED_CERT_IN_CHAIN: fr`certificat non reconnu (autorité privée) : renseignez tls.ca_file`,
  DEPTH_ZERO_SELF_SIGNED_CERT: fr`certificat autosigné non reconnu : renseignez tls.ca_file`,
  CERT_HAS_EXPIRED: fr`certificat du service de modèle expiré`,
  CERT_NOT_YET_VALID: fr`certificat du service de modèle pas encore valide`,
  ERR_TLS_CERT_ALTNAME_INVALID: fr`le certificat ne couvre pas ce nom : vérifiez l’adresse ou tls.server_name`
}));
function netError(e, t) {
  if (e instanceof AihError) return e;
  const code = e.code || '';
  if (code === 'ABORT_ERR' || e.name === 'AbortError') return new AihError('aborted', fr`demande annulée`);
  if (TLS_CODES[code]) return new AihError('tls', TLS_CODES[code], { code });
  if (code === 'ECONNREFUSED')
    return new AihError('connect', fr`connexion refusée sur ${t.u.host} (le service de modèle tourne-t-il ?)`, {
      code
    });
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN')
    return new AihError('dns', fr`nom introuvable : ${t.host} (DNS)`, { code });
  if (code === 'ECONNRESET' || code === 'EPIPE' || /socket hang up/.test(e.message))
    return new AihError('cut', fr`coupure de la connexion par le service de modèle`, { code });
  if (/^ERR_TLS|^ERR_SSL|EPROTO/.test(code) || /certificate|SSL/i.test(e.message))
    return new AihError('tls', fr`échec de la négociation TLS (${code || e.message})`, { code });
  return new AihError('connect', `${code || e.message}`, { code });
}
async function once(p, t, { method, path, body, accept, signal, onData }) {
  const headers = { accept, 'user-agent': `passerelle/${VERSION}` };
  for (const [k, v] of Object.entries(p.headers || {})) headers[k.toLowerCase()] = expand(v);
  let token = '';
  try {
    token = aihToken(p);
  } catch (e) {
    throw new AihError('config', fr`jeton illisible (model_token_file : ${e.code || e.message})`);
  }
  if (token)
    headers[String(p.auth_header || 'Authorization').toLowerCase()] = p.auth_scheme
      ? `${p.auth_scheme} ${token}`
      : token;
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
    headers['content-length'] = Buffer.byteLength(body);
  }
  headers.host = t.u.host;
  const connectMs = (Number(p.connect_timeout) || 10) * 1000;
  const totalMs = (Number(p.timeout) || 120) * 1000;
  const px = proxyFor(p, t);
  let socket = null;
  if (px) socket = await tunnel(px, t, connectMs, signal);
  // Nom résolu une seule fois ; pour http://localhost, toutes les adresses doivent être celles de la boucle locale
  let address = p._target ? p._target.addr : t.host;
  if (!socket && !p._target && !net.isIP(t.host)) {
    try {
      const all = await dns.promises.lookup(t.host, { all: true });
      if (!t.secure && !all.every(a => aihLoopbackIp(a.address)))
        throw new AihError('config', fr`${t.host} ne désigne pas la boucle locale : http:// refusé`);
      address = (all.find(a => a.family === 4) || all[0]).address;
    } catch (e) {
      throw netError(e, t);
    }
  }
  const options = {
    host: address,
    port: p._target ? p._target.port : t.port,
    method,
    path: `${t.base}${path}`,
    headers,
    agent: false,
    signal
  };
  if (t.secure) Object.assign(options, tlsOptions(p, t));
  if (socket)
    options.createConnection = () => (t.secure ? tls.connect(Object.assign({ socket }, tlsOptions(p, t))) : socket);
  const mod = t.secure ? https : http;
  const started = Date.now();
  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = e => {
      if (settled) return;
      settled = true;
      clearTimeout(total);
      clearTimeout(connectTimer);
      reject(netError(e, t));
    };
    const req = mod.request(options, res => {
      clearTimeout(connectTimer);
      const status = res.statusCode;
      const ctype = String(res.headers['content-type'] || '');
      // Aucune redirection : un service qui renvoie ailleurs ne reçoit ni jeton ni demande de plus
      if (status >= 300 && status < 400) {
        res.resume();
        return fail(
          new AihError(
            'http',
            fr`redirection refusée (HTTP ${status} vers ${res.headers.location || '?'}) : corrigez ai_help.endpoint`
          )
        );
      }
      const chunks = [];
      let size = 0;
      let got = false;
      res.on('data', d => {
        size += d.length;
        if (size > MAX_RESPONSE) {
          req.destroy(new AihError('format', fr`réponse trop longue`));
          return;
        }
        // got : des données déjà livrées au fil de l’eau, après quoi une demande ne se rejoue plus
        if (onData && status === 200) {
          got = true;
          onData(d);
        } else chunks.push(d);
      });
      res.on('end', () => {
        if (settled) return;
        settled = true;
        clearTimeout(total);
        resolve({
          status,
          ctype,
          headers: res.headers,
          text: Buffer.concat(chunks).toString('utf8'),
          got,
          ms: Date.now() - started
        });
      });
      res.on('error', fail);
    });
    // Délai de connexion : jusqu’à la socket prête (TLS compris), puis délai total
    const connectTimer = setTimeout(
      () =>
        req.destroy(new AihError('timeout', fr`délai de connexion dépassé (${connectMs / 1000} s) vers ${t.u.host}`)),
      connectMs
    );
    const total = setTimeout(
      () =>
        req.destroy(
          new AihError('timeout', fr`délai dépassé (${totalMs / 1000} s) : le modèle n’a pas répondu à temps`)
        ),
      totalMs
    );
    req.on('socket', s => {
      const ready = () => clearTimeout(connectTimer);
      // Tunnel déjà établi : en clair, la socket est prête ; en TLS, on attend la négociation de bout en bout
      if (socket && !t.secure) return ready();
      if (t.secure) s.once('secureConnect', ready);
      else s.once('connect', ready);
    });
    req.on('error', fail);
    req.end(body);
  });
}

/* ---------- Requête avec rejeux ---------- */
const RETRY_STATUS = new Set([429, 502, 503, 504]);
const sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    if (signal)
      signal.addEventListener(
        'abort',
        () => {
          clearTimeout(t);
          reject(new AihError('aborted', fr`demande annulée`));
        },
        { once: true }
      );
  });
const retryAfter = h => {
  const v = h && h['retry-after'];
  if (!v) return null;
  const n = Number(v);
  if (Number.isFinite(n)) return Math.max(0, n * 1000);
  const d = Date.parse(v);
  return Number.isFinite(d) ? Math.max(0, d - Date.now()) : null;
};
function statusError(r) {
  const excerpt = r.text.slice(0, 160).replace(/\s+/g, ' ').trim();
  if (r.status === 401 || r.status === 403)
    return new AihError('auth', fr`jeton refusé par le service de modèle (HTTP ${r.status}) : vérifiez model_token`, {
      status: r.status
    });
  if (r.status === 404)
    return new AihError('model', fr`modèle ou route absent (HTTP 404) : vérifiez ai_help.model et ai_help.endpoint`, {
      status: 404
    });
  if (r.status === 429) {
    const ra = retryAfter(r.headers);
    return new AihError(
      'quota',
      fr`quota du service de modèle atteint (HTTP 429)${ra !== null ? fr`, reprise dans ${Math.ceil(ra / 1000)} s` : ''}`,
      { status: 429, retryAfter: ra }
    );
  }
  if (r.status >= 500)
    return new AihError('upstream', `HTTP ${r.status}${excerpt ? ` ${excerpt}` : ''}`, { status: r.status });
  return new AihError('http', `HTTP ${r.status}${excerpt ? ` ${excerpt}` : ''}`, { status: r.status, body: r.text });
}
export async function aihRequest(p, req) {
  const t = target(p);
  const retries = Math.max(0, Number.isInteger(p.retries) ? p.retries : 2);
  let last = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (req.signal && req.signal.aborted) throw new AihError('aborted', fr`demande annulée`);
    let r;
    try {
      r = await once(p, t, req);
    } catch (e) {
      last = e;
      // Une coupure se rejoue, tant que rien n’a été reçu ; le reste remonte tel quel
      if (e.cls === 'cut' && attempt < retries) {
        await sleep(Math.min(8000, 500 * 2 ** attempt), req.signal);
        continue;
      }
      throw e;
    }
    if (r.status === 200) {
      const ok = (req.accepts || [/json/]).some(re => re.test(r.ctype));
      if (!ok)
        throw new AihError(
          'format',
          fr`type de contenu inattendu (${r.ctype || fr`absent`}) : ce n’est pas une API de modèle`
        );
      return r;
    }
    last = statusError(r);
    if (RETRY_STATUS.has(r.status) && attempt < retries && !r.got) {
      const ra = retryAfter(r.headers);
      const wait = ra !== null ? ra : Math.min(8000, 500 * 2 ** attempt + Math.floor(Math.random() * 200));
      if (wait > (Number(p.timeout) || 120) * 1000) throw last;
      await sleep(wait, req.signal);
      continue;
    }
    throw last;
  }
  throw last;
}

/* ---------- Modèles du service ---------- */
export async function aihModels(p, signal) {
  const t = target(p);
  const path = p.api === 'ollama' ? '/api/tags' : `${t.base.endsWith('/v1') ? '' : '/v1'}/models`;
  const r = await aihRequest(p, { method: 'GET', path, accept: 'application/json', signal });
  let j;
  try {
    j = JSON.parse(r.text);
  } catch {
    throw new AihError('format', fr`réponse illisible (liste des modèles)`);
  }
  const list = p.api === 'ollama' ? (j.models || []).map(m => m.name || m.model) : (j.data || []).map(m => m.id);
  return list.filter(x => typeof x === 'string');
}

/* ---------- Conversation ---------- */
// Estimation prudente du nombre de jetons d’un texte (≈ 3,2 caractères par jeton, du code et du français)
export const aihEstimate = s => Math.ceil(String(s || '').length / 3.2);
// Mode de sortie retenu par service et modèle quand structured_output vaut auto (sondé une fois)
const STRUCTURED = new Map();
const thinkless = s =>
  String(s || '')
    .replace(/<think>[\s\S]*?<\/think>/g, '')
    .trim();
// Analyse tolérante : le JSON entier, sinon un bloc ```json, sinon le premier objet équilibré
export function aihParseJSON(text) {
  const s = thinkless(text);
  try {
    return JSON.parse(s);
  } catch {
    /* repli */
  }
  const fence = /```(?:json)?\s*\n([\s\S]*?)```/.exec(s);
  if (fence) {
    try {
      return JSON.parse(fence[1]);
    } catch {
      /* repli */
    }
  }
  const i = s.indexOf('{');
  if (i < 0) return null;
  let depth = 0;
  let inStr = false;
  for (let k = i; k < s.length; k++) {
    const c = s[k];
    if (inStr) {
      if (c === '\\') k++;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) {
      try {
        return JSON.parse(s.slice(i, k + 1));
      } catch {
        return null;
      }
    }
  }
  return null;
}
function chatBody(p, messages, mode, schema, stream) {
  if (p.api === 'ollama') {
    const b = {
      model: p.model,
      messages,
      stream,
      options: { temperature: p.temperature, seed: p.seed, num_ctx: p.context, num_predict: p.max_output_tokens }
    };
    // Chez Ollama, sortie contrainte et raisonnement s’excluent : reasoning: true passe en sortie libre analysée
    if (p.reasoning) b.think = true;
    else if (mode === 'json_schema' && schema) b.format = schema;
    else if (mode === 'json') b.format = 'json';
    return b;
  }
  const b = { model: p.model, messages, temperature: p.temperature, max_tokens: p.max_output_tokens, stream };
  if (Number.isInteger(p.seed)) b.seed = p.seed;
  if (stream) b.stream_options = { include_usage: true };
  if (mode === 'json_schema' && schema)
    b.response_format = { type: 'json_schema', json_schema: { name: 'reponse', strict: true, schema } };
  else if (mode === 'json') b.response_format = { type: 'json_object' };
  return b;
}
/*
 * Une demande au modèle. messages : [{ role, content }] (system et user ; jamais de tools). schema : le schéma JSON de la
 * réponse attendue (sortie contrainte). onToken : texte reçu au fil de l’eau (SSE / NDJSON). structured : impose un mode
 * (none pour une réponse libre). Rend { text, json, usage: { input, output }, model, fingerprint, ms, mode }.
 */
export async function aihChat(p, { messages, schema, onToken, signal, structured }) {
  const prompt = messages.map(m => m.content).join('\n');
  const need = aihEstimate(prompt) + 16 * messages.length;
  if (need > p.context - p.max_output_tokens)
    throw new AihError(
      'too_big',
      fr`demande trop longue pour la fenêtre du modèle : ≈ ${need} jetons, pour ${p.context - p.max_output_tokens} disponibles (context − max_output_tokens)`
    );
  const t = target(p);
  const key = `${t.u.host}|${p.model}|${p.api}`;
  let mode = structured || p.structured_output;
  if (mode === 'auto') mode = STRUCTURED.get(key) || (schema ? 'json_schema' : 'none');
  if (!schema && mode !== 'json') mode = 'none';
  const path = p.api === 'ollama' ? '/api/chat' : `${t.base.endsWith('/v1') ? '' : '/v1'}/chat/completions`;
  const stream = !!onToken;
  for (;;) {
    let text = '';
    const usage = { input: 0, output: 0 };
    let model = p.model;
    let fingerprint = '';
    let buf = '';
    const handle = line => {
      const l = line.trim();
      if (!l) return;
      let j;
      if (p.api === 'ollama') {
        try {
          j = JSON.parse(l);
        } catch {
          return;
        }
        const c = j.message && typeof j.message.content === 'string' ? j.message.content : '';
        if (c) {
          text += c;
          onToken(c);
        }
        if (j.model) model = j.model;
        if (j.done) {
          usage.input = j.prompt_eval_count || 0;
          usage.output = j.eval_count || 0;
        }
        return;
      }
      if (!l.startsWith('data:')) return;
      const data = l.slice(5).trim();
      if (data === '[DONE]') return;
      try {
        j = JSON.parse(data);
      } catch {
        return;
      }
      const c = j.choices && j.choices[0] && j.choices[0].delta ? j.choices[0].delta.content || '' : '';
      if (c) {
        text += c;
        onToken(c);
      }
      if (j.model) model = j.model;
      if (j.system_fingerprint) fingerprint = j.system_fingerprint;
      if (j.usage) {
        usage.input = j.usage.prompt_tokens || 0;
        usage.output = j.usage.completion_tokens || 0;
      }
    };
    let r;
    try {
      r = await aihRequest(p, {
        method: 'POST',
        path,
        body: JSON.stringify(chatBody(p, messages, mode, schema, stream)),
        accept: stream ? (p.api === 'ollama' ? 'application/x-ndjson' : 'text/event-stream') : 'application/json',
        accepts: stream ? [/json|ndjson|event-stream/] : [/json/],
        signal,
        onData: stream
          ? d => {
              buf += d.toString('utf8');
              const lines = buf.split('\n');
              buf = lines.pop();
              lines.forEach(handle);
            }
          : null
      });
    } catch (e) {
      // Sortie contrainte inconnue du service (400, 422) : on redescend d’un cran, une fois par service et modèle
      if (
        p.structured_output === 'auto' &&
        !structured &&
        e.cls === 'http' &&
        (e.status === 400 || e.status === 422) &&
        mode !== 'none'
      ) {
        mode = mode === 'json_schema' ? 'json' : 'none';
        STRUCTURED.set(key, mode);
        continue;
      }
      throw e;
    }
    if (stream) {
      if (buf) handle(buf);
    } else {
      let j;
      try {
        j = JSON.parse(r.text);
      } catch {
        throw new AihError('format', fr`réponse illisible`);
      }
      if (p.api === 'ollama') {
        text = j.message && typeof j.message.content === 'string' ? j.message.content : null;
        usage.input = j.prompt_eval_count || 0;
        usage.output = j.eval_count || 0;
      } else {
        const msg = j.choices && j.choices[0] && j.choices[0].message;
        text = msg && typeof msg.content === 'string' ? msg.content : null;
        if (j.usage) {
          usage.input = j.usage.prompt_tokens || 0;
          usage.output = j.usage.completion_tokens || 0;
        }
        if (j.system_fingerprint) fingerprint = j.system_fingerprint;
      }
      if (j.model) model = j.model;
      if (typeof text !== 'string') throw new AihError('format', fr`réponse illisible (contenu absent)`);
    }
    if (p.structured_output === 'auto' && !STRUCTURED.has(key)) STRUCTURED.set(key, mode);
    const clean = thinkless(text);
    return {
      text: clean,
      raw: text,
      json: mode === 'none' && !schema ? null : aihParseJSON(clean),
      usage,
      model,
      fingerprint,
      ms: r.ms,
      mode
    };
  }
}
