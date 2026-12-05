/*
 * Passerelle — AI help : diagnostic du service de modèle (passerelle ai-help doctor, GET /v1/ai-help/status).
 *
 * Étapes, dans l’ordre : configuration, DNS, TCP, TLS (validité, autorité, jours avant expiration), jeton (liste des
 * modèles), présence du modèle, essai complet sur un trou témoin (sortie structurée, durée, jetons, débit). Une étape
 * qui échoue arrête les suivantes. Aucun secret dans le résultat.
 */
import dns from 'node:dns';
import fs from 'node:fs';
import net from 'node:net';
import tls from 'node:tls';
import { expand } from '../common.js';
import { aihChat, aihModels } from './client.js';
import { aihCheck, aihLocalHost, aihShown } from './config.js';

// Trou témoin : petit, sans donnée de client, d’un emplacement simple
const WITNESS_SCHEMA = {
  type: 'object',
  properties: {
    status: { type: 'string', enum: ['ok', 'impossible'] },
    code: { type: 'string' },
    assumptions: { type: 'array', items: { type: 'string' } }
  },
  required: ['status', 'code', 'assumptions'],
  additionalProperties: false
};
const WITNESS = [
  {
    role: 'system',
    content:
      'Tu écris une expression ClickHouse pour Passerelle. Réponds uniquement par un objet JSON : {"status":"ok"|"impossible","code":"…","assumptions":["…"]}. code : une expression booléenne ClickHouse, sans point-virgule, sans SELECT.'
  },
  {
    role: 'user',
    content:
      'Emplacement : ch.bool (condition sur logs.events). Colonnes : message String, service LowCardinality(String). Source Elasticsearch : {"match_phrase":{"message":"délai dépassé"}}. Raison : essai de diagnostic.'
  }
];

const step = (id, label, status, detail, ms) => ({ id, label, status, detail, ms: ms === undefined ? null : ms });

function tcpProbe(host, port, ms) {
  return new Promise(resolve => {
    const t0 = Date.now();
    const s = net.connect({ host, port });
    const done = (ok, detail) => {
      s.destroy();
      resolve({ ok, detail, ms: Date.now() - t0 });
    };
    s.setTimeout(ms, () => done(false, `délai de connexion dépassé (${ms / 1000} s)`));
    s.once('connect', () => done(true, `${host}:${port}`));
    s.once('error', e =>
      done(false, e.code === 'ECONNREFUSED' ? `connexion refusée sur ${host}:${port}` : e.code || e.message)
    );
  });
}
function tlsProbe(p, host, port, ms) {
  return new Promise(resolve => {
    const t0 = Date.now();
    const c = p.tls || {};
    const o = { host, port, rejectUnauthorized: false, minVersion: 'TLSv1.2' };
    try {
      if (c.ca_file) o.ca = fs.readFileSync(expand(c.ca_file));
      if (c.crt_file) o.cert = fs.readFileSync(expand(c.crt_file));
      if (c.key_file) o.key = fs.readFileSync(expand(c.key_file));
    } catch (e) {
      resolve({ ok: false, detail: `fichier TLS illisible (${e.code || e.message})`, ms: 0 });
      return;
    }
    const sni = c.server_name || (net.isIP(host) ? '' : host);
    if (sni) o.servername = sni;
    // rejectUnauthorized: false seulement pour lire le certificat et dire pourquoi il est refusé ; le client, lui,
    // vérifie toujours (aucune option ne permet de s’en passer)
    const s = tls.connect(o);
    const done = r => {
      s.destroy();
      resolve(Object.assign({ ms: Date.now() - t0 }, r));
    };
    s.setTimeout(ms, () => done({ ok: false, detail: `délai de négociation TLS dépassé (${ms / 1000} s)` }));
    s.once('secureConnect', () => {
      const cert = s.getPeerCertificate();
      const days = cert && cert.valid_to ? Math.floor((Date.parse(cert.valid_to) - Date.now()) / 86400000) : null;
      const issuer = cert && cert.issuer ? cert.issuer.O || cert.issuer.CN || '' : '';
      if (!s.authorized) {
        const why = String(s.authorizationError || '');
        const hint = /SELF_SIGNED|UNABLE_TO|LOCAL_ISSUER/.test(why)
          ? 'certificat non reconnu : renseignez tls.ca_file'
          : /EXPIRED/.test(why)
            ? 'certificat expiré'
            : /ALTNAME|HOST/i.test(why)
              ? 'le certificat ne couvre pas ce nom : vérifiez l’adresse ou tls.server_name'
              : why;
        return done({ ok: false, detail: hint, days, issuer });
      }
      done({
        ok: true,
        warn: days !== null && days < 21,
        detail: `${s.getProtocol()}, émis par ${issuer || '?'}${days !== null ? `, expire dans ${days} jour${days > 1 ? 's' : ''}` : ''}`,
        days,
        issuer,
        expiry: cert && cert.valid_to ? Date.parse(cert.valid_to) : null
      });
    });
    s.once('error', e => done({ ok: false, detail: e.code || e.message }));
  });
}

/*
 * Diagnostic d’un profil. opts : { cfg, profile (nom), env, cli, witness (essai complet, vrai par défaut), signal }.
 * Rend { at, profile, local, worst, steps, usage, tls }.
 */
export async function aihDoctor(opts) {
  const o = opts || {};
  const chk = aihCheck(o.cfg, { env: o.env, cli: o.cli, strict: o.strict });
  const name = o.profile || 'default';
  const p = chk.profiles.get(name);
  const out = {
    at: new Date().toISOString(),
    profile: p ? aihShown(p) : { name },
    local: false,
    steps: [],
    usage: null
  };
  const add = s => {
    out.steps.push(s);
    return s.status !== 'err';
  };
  if (!p) {
    add(
      step(
        'config',
        'Configuration',
        'err',
        `profil inconnu : ${name} (profils : ${[...chk.profiles.keys()].join(', ')})`
      )
    );
    return finish(out);
  }
  const prefix = name === 'default' ? 'ai_help' : `ai_help.profiles.${name}`;
  const mine = chk.errors.filter(e => e.startsWith(`${prefix}.`) || !e.startsWith('ai_help.profiles.'));
  if (mine.length) {
    add(step('config', 'Configuration', 'err', mine.join(' ; ')));
    return finish(out);
  }
  const warns = chk.warnings.filter(w => w.startsWith(prefix) || !w.startsWith('ai_help.'));
  add(step('config', 'Configuration', warns.length ? 'warn' : 'ok', warns.join(' ; ') || 'lisible, aucun refus'));
  const u = new URL(expand(p.endpoint));
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const port = Number(u.port) || (u.protocol === 'https:' ? 443 : 80);
  out.local = aihLocalHost(host);
  const cms = (Number(p.connect_timeout) || 10) * 1000;
  // DNS
  let addr = host;
  if (net.isIP(host)) add(step('dns', 'DNS', 'skip', 'adresse IP, sans résolution'));
  else {
    const t0 = Date.now();
    try {
      const all = await dns.promises.lookup(host, { all: true });
      addr = (all.find(a => a.family === 4) || all[0]).address;
      add(step('dns', 'DNS', 'ok', `${host} → ${all.map(a => a.address).join(', ')}`, Date.now() - t0));
    } catch (e) {
      add(step('dns', 'DNS', 'err', `nom introuvable : ${host} (${e.code || e.message})`, Date.now() - t0));
      return finish(out);
    }
  }
  // TCP (direct, ou vers le proxy quand il y en a un)
  if (p.proxy && !out.local)
    add(step('tcp', 'TCP', 'skip', `par le proxy (${p.proxy === 'env' ? 'HTTPS_PROXY' : 'configuré'})`));
  else {
    const tcp = await tcpProbe(addr, port, cms);
    if (!add(step('tcp', 'TCP', tcp.ok ? 'ok' : 'err', tcp.detail, tcp.ms))) return finish(out);
  }
  // TLS
  if (u.protocol === 'https:' && !(p.proxy && !out.local)) {
    const t = await tlsProbe(p, host, port, cms);
    out.tls = { days: t.days === undefined ? null : t.days, issuer: t.issuer || '', expiry: t.expiry || null };
    if (!add(step('tls', 'TLS', t.ok ? (t.warn ? 'warn' : 'ok') : 'err', t.detail, t.ms))) return finish(out);
  } else if (u.protocol === 'http:')
    add(step('tls', 'TLS', 'skip', 'http:// sur la boucle locale : modèle local (tests)'));
  // Jeton et modèle : la liste des modèles du service
  let models = [];
  {
    const t0 = Date.now();
    try {
      models = await aihModels(p, o.signal);
      add(
        step(
          'token',
          'Jeton',
          'ok',
          out.local && !p.model_token && !p.model_token_file ? 'aucun (boucle locale)' : 'accepté',
          Date.now() - t0
        )
      );
    } catch (e) {
      add(step('token', 'Jeton', 'err', e.message, Date.now() - t0));
      return finish(out);
    }
  }
  const has = models.some(m => m === p.model || m === `${p.model}:latest` || m.replace(/:latest$/, '') === p.model);
  if (
    !add(
      step(
        'model',
        'Modèle',
        has ? 'ok' : 'err',
        has
          ? `${p.model} présent`
          : `${p.model} absent du service${models.length ? ` (disponibles : ${models.slice(0, 8).join(', ')}${models.length > 8 ? '…' : ''})` : ''}`
      )
    )
  )
    return finish(out);
  // Essai complet sur un trou témoin
  if (o.witness !== false) {
    const t0 = Date.now();
    try {
      const r = await aihChat(p, { messages: WITNESS, schema: WITNESS_SCHEMA, signal: o.signal });
      const ms = Date.now() - t0;
      const ok = r.json && typeof r.json.code === 'string' && r.json.code.trim() && /message/.test(r.json.code);
      const rate = r.usage.output && ms ? Math.round((r.usage.output * 1000) / ms) : null;
      out.usage = { input: r.usage.input, output: r.usage.output, ms, model: r.model, mode: r.mode };
      add(
        step(
          'trial',
          'Essai',
          ok ? (r.mode === 'none' ? 'warn' : 'ok') : 'warn',
          `${ok ? 'réponse conforme' : 'réponse hors contrat'}, ${(ms / 1000).toFixed(1)} s, ${r.usage.input} + ${r.usage.output} jetons${rate ? `, ${rate} jetons/s` : ''}, sortie ${r.mode === 'json_schema' ? 'structurée (json_schema)' : r.mode === 'json' ? 'JSON' : 'libre, analysée'}`,
          ms
        )
      );
    } catch (e) {
      add(step('trial', 'Essai', 'err', e.message, Date.now() - t0));
    }
  }
  return finish(out);
}
function finish(out) {
  const rank = { ok: 0, skip: 0, warn: 1, err: 2 };
  const worst = out.steps.reduce((w, s) => (rank[s.status] > rank[w] ? s.status : w), 'ok');
  out.worst = worst;
  out.ok = worst !== 'err';
  return out;
}
// Lignes lisibles d’un diagnostic (ligne de commande, bloc à chasse fixe de l’interface)
export function aihDoctorText(d) {
  const mark = { ok: '✓', warn: '!', err: '✗', skip: '·' };
  const head = `${d.profile.name} : ${d.profile.api || '?'} · ${d.profile.model || '?'} · ${d.profile.host || '?'}${d.local ? ' — modèle local (tests)' : ''}`;
  return [head]
    .concat(
      d.steps.map(s => `${mark[s.status]} ${s.label.padEnd(13)} ${s.detail}${s.ms !== null ? ` (${s.ms} ms)` : ''}`)
    )
    .join('\n');
}
