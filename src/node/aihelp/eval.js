/*
 * Passerelle — AI help : évaluation (passerelle ai-help eval).
 *
 *   passerelle ai-help eval [--profile NOM]... [--out DOSSIER] [--max-tokens N] [--min-rate 0.6] [--min-confirmed 0.5]
 *
 * Deux sortes de trous, jugés comme dans le service (garde, compilation, exécution) :
 *   - réels : des constructions que le moteur ne traduit pas (more_like_this, scripted_metric, pipeline au chemin
 *     profond, script Painless, filtre ruby) ;
 *   - synthétiques : le moteur masque une clause qu’il sait traduire (opts.mask) ; le modèle la remplit, et le banc
 *     compare la proposition au SQL du moteur (clickhouse local, sur un jeu synthétique), d’où « confirmée » ou
 *     « différente ».
 * Rapport par profil et par emplacement : taux gardé, compilé, exécuté, confirmé ; essais ; latence p50 et p95 ;
 * jetons. Codes de sortie : 0, 2 sous un seuil (--min-rate, --min-confirmed), 1 une erreur. Le budget de jetons
 * (--max-tokens) arrête l’évaluation proprement.
 */
import fs from 'node:fs';
import path from 'node:path';
import { aihMask, aihTranslate, mergeConfig } from '../../engine/index.js';
import { fail, outDir } from '../common.js';
import { aihCheck } from './config.js';
import { aihCreateJob, aihJobView } from './jobs.js';
import { aihCompareSql } from './oracles.js';
import { aihWork } from './pool.js';
import { aihUsage } from './routes.js';
import { fr, lazy } from '../../i18n/index.js';

// Le schéma de l’évaluation : les colonnes que citent ses cas
const EVAL_COLUMNS = {
  timestamp: 'DateTime64(3)',
  message: 'String',
  service: 'LowCardinality(String)',
  host: 'String',
  level: 'LowCardinality(String)',
  status: 'UInt16',
  path: 'String',
  user: 'Nullable(String)',
  bytes: 'UInt64',
  latency_ms: 'Float64'
};
const REAL = lazy(() => [
  {
    id: 'dsl-more_like_this',
    domain: 'dsl',
    input: {
      query: {
        bool: { must: [{ more_like_this: { fields: ['message'], like: fr`connexion refusée par le serveur` } }] }
      }
    }
  },
  {
    id: 'dsl-scripted_metric',
    domain: 'dsl',
    input: {
      size: 0,
      aggs: {
        m: {
          scripted_metric: {
            init_script: 'state.n = 0',
            map_script: "state.n += doc['bytes'].value",
            combine_script: 'return state.n',
            reduce_script: 'double s = 0; for (n in states) { s += n } return s'
          }
        }
      }
    }
  },
  {
    id: 'dsl-max_bucket',
    domain: 'dsl',
    input: {
      size: 0,
      aggs: {
        svc: { terms: { field: 'service' }, aggs: { h: { terms: { field: 'host' } } } },
        top: { max_bucket: { buckets_path: 'svc>h>_count' } }
      }
    }
  },
  {
    id: 'dsl-script',
    domain: 'dsl',
    input: {
      query: {
        script: {
          script: {
            source: "def x = doc['latency_ms'].value; for (int i = 0; i < 3; i++) { x = x * 2 } return x > 100"
          }
        }
      }
    }
  },
  {
    id: 'logstash-ruby',
    domain: 'logstash',
    input:
      "filter { ruby { code => \"event.set('total', event.get('qty').to_i * event.get('price').to_f); event.set('tags', (event.get('tags') || []) + ['calc']) if event.get('qty').to_i > 10\" } }"
  }
]);
// Une requête qui porte une clause de chaque sorte : chaque cas synthétique en masque une
const SYNTH_QUERY = {
  query: {
    bool: {
      filter: [
        { term: { service: 'paiement' } },
        { range: { status: { gte: 500 } } },
        { match: { message: 'timeout' } },
        { prefix: { host: 'web-' } },
        { exists: { field: 'user' } },
        { terms: { level: ['ERROR', 'WARN'] } },
        { wildcard: { path: '*/login' } },
        { match_phrase: { message: 'connection reset' } }
      ]
    }
  }
};
const SYNTH = ['term', 'range', 'match', 'prefix', 'exists', 'terms', 'wildcard', 'match_phrase'].map(t => ({
  id: fr`synthétique-${t}`,
  domain: 'dsl',
  synthetic: true,
  input: SYNTH_QUERY,
  options: { mask: [t] }
}));
export const AIH_EVAL_CASES = REAL.concat(SYNTH);

const GOOD = ['gardée', 'compilée', 'exécutée', 'confirmée', 'différente'];
const pct = (n, d) => (d ? Math.round((1000 * n) / d) / 10 : null);
const quantile = (xs, q) => {
  if (!xs.length) return null;
  const s = xs.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
};

export async function aihEvalCommand(o, baseCfg) {
  const cfg = mergeConfig(baseCfg, { clickhouse: { columns: EVAL_COLUMNS, default_table: 'logs.events' } });
  const chk = aihCheck(cfg, { cli: o });
  if (chk.errors.length) fail(fr`configuration ai_help refusée :\n  - ${chk.errors.join('\n  - ')}`);
  const profiles = o.profile ? [].concat(o.profile) : ['default'];
  for (const p of profiles) if (!chk.profiles.get(p)) fail(fr`profil inconnu : ${p} (ai_help.profiles)`);
  const maxTokens = o['max-tokens'] ? Number(o['max-tokens']) : 0;
  if (o['max-tokens'] && !(maxTokens > 0)) fail(fr`--max-tokens attend un nombre de jetons positif`);
  const minRate = o['min-rate'] !== undefined ? Number(o['min-rate']) : null;
  const minConfirmed = o['min-confirmed'] !== undefined ? Number(o['min-confirmed']) : null;
  for (const [k, v] of [
    ['--min-rate', minRate],
    ['--min-confirmed', minConfirmed]
  ])
    if (v !== null && !(v >= 0 && v <= 1)) fail(fr`${k} attend un taux de 0 à 1`);
  if (o.out) outDir(o.out);
  const def = chk.profiles.get('default');
  const ai = {
    literals: def.data.literals,
    redact: def.data.redact,
    schema: def.data.schema,
    max_request_bytes: def.data.max_request_bytes
  };
  const results = [];
  let tokens = 0;
  let stopped = '';
  for (const profile of profiles) {
    for (const c of AIH_EVAL_CASES) {
      if (maxTokens && tokens >= maxTokens) {
        stopped = fr`budget de ${maxTokens} jetons atteint`;
        break;
      }
      const input = typeof c.input === 'string' ? c.input : JSON.stringify(c.input);
      const options = Object.assign({ index: 'logs-*' }, c.options || {});
      // La traduction de référence : ses trous, et la traduction attendue d’un trou synthétique
      const ref = aihTranslate(c.domain, input, options, cfg);
      const holes = ref.holes.filter(h => h.assist === 'model' || h.assist === 'rules');
      if (!holes.length) {
        results.push({ profile, case: c.id, synthetic: !!c.synthetic, hole: null, status: 'sans trou' });
        continue;
      }
      const job = await aihCreateJob(
        { domain: c.domain, input, options, holes: holes.map(h => h.id) },
        {
          cfg,
          check: Object.assign({}, chk, { enabled: true }),
          pool: { run: async task => aihWork(task) },
          usage: aihUsage,
          caller: 'eval',
          auditRequests: 'none',
          profile
        }
      );
      await new Promise(resolve => {
        if (job.state !== 'running') return resolve();
        job.listeners.add(ev => {
          if (ev.type === 'done') resolve();
        });
      });
      const view = aihJobView(job);
      tokens += view.usage.input + view.usage.output;
      for (const vh of view.holes) {
        const h = holes.find(x => x.id === vh.id);
        let status = vh.status;
        let bench = null;
        if (c.synthetic && h && h.expected && vh.proposal && GOOD.includes(status)) {
          const literals = Object.values(aihMask(h.source, ai).params);
          bench = await aihCompareSql(h, vh.proposal.code, h.expected, literals);
          if (bench.state !== 'non comparée') status = bench.state;
        }
        results.push({
          profile,
          case: c.id,
          synthetic: !!c.synthetic,
          hole: vh.id,
          kind: vh.kind,
          slot: vh.slot,
          status,
          why: vh.reasonStatus || '',
          bench,
          attempts: (vh.attempts || []).length,
          ms: (vh.attempts || []).reduce((s, a) => s + (a.ms || 0), 0),
          tokens: (vh.attempts || []).reduce((s, a) => s + ((a.tokens && a.tokens.input + a.tokens.output) || 0), 0),
          proposal: vh.proposal ? vh.proposal.masked : ''
        });
        process.stderr.write(
          `${profile} ${c.id} ${vh.id} (${vh.slot}) → ${status}${bench ? ` (${bench.detail})` : ''}${vh.reasonStatus ? fr` : ${vh.reasonStatus}` : ''}\n`
        );
      }
    }
    if (stopped) break;
  }
  // Agrégats par profil et par emplacement
  const groups = new Map();
  for (const r of results.filter(x => x.hole)) {
    const key = `${r.profile}\u0000${r.slot}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  const rows = [...groups.entries()].map(([key, rs]) => {
    const [profile, slot] = key.split('\u0000');
    const n = rs.length;
    const synth = rs.filter(r => r.synthetic);
    const share = states => pct(rs.filter(r => states.includes(r.status)).length, n);
    return {
      profile,
      slot,
      holes: n,
      guarded: share(GOOD),
      compiled: share(['compilée', 'exécutée', 'confirmée', 'différente']),
      executed: share(['exécutée', 'confirmée', 'différente']),
      confirmed: synth.length ? pct(synth.filter(r => r.status === 'confirmée').length, synth.length) : null,
      attempts: Math.round((10 * rs.reduce((s, r) => s + r.attempts, 0)) / n) / 10,
      p50_ms: quantile(
        rs.map(r => r.ms),
        0.5
      ),
      p95_ms: quantile(
        rs.map(r => r.ms),
        0.95
      ),
      tokens: rs.reduce((s, r) => s + r.tokens, 0)
    };
  });
  const all = results.filter(x => x.hole);
  const synthAll = all.filter(r => r.synthetic);
  const summary = {
    holes: all.length,
    guarded: pct(all.filter(r => GOOD.includes(r.status)).length, all.length),
    confirmed: synthAll.length ? pct(synthAll.filter(r => r.status === 'confirmée').length, synthAll.length) : null,
    tokens,
    stopped
  };
  const report = { at: new Date().toISOString(), profiles, summary, rows, results };
  const md = [
    fr`# Évaluation d’AI help`,
    '',
    fr`${summary.holes} trous, ${summary.guarded ?? 0} % gardés au moins${summary.confirmed !== null ? fr`, ${summary.confirmed} % des trous synthétiques confirmés` : ''}, ${tokens} jetons${stopped ? fr` (arrêt : ${stopped})` : ''}.`,
    '',
    fr`| Profil | Emplacement | Trous | Gardé % | Compilé % | Exécuté % | Confirmé % | Essais | p50 ms | p95 ms | Jetons |`,
    '|---|---|---|---|---|---|---|---|---|---|---|',
    ...rows.map(
      r =>
        `| ${r.profile} | ${r.slot} | ${r.holes} | ${r.guarded ?? '—'} | ${r.compiled ?? '—'} | ${r.executed ?? '—'} | ${r.confirmed ?? '—'} | ${r.attempts} | ${r.p50_ms ?? '—'} | ${r.p95_ms ?? '—'} | ${r.tokens} |`
    ),
    ''
  ].join('\n');
  if (o.out) {
    fs.writeFileSync(path.join(o.out, 'ai-help-eval.json'), `${JSON.stringify(report, null, 2)}\n`);
    fs.writeFileSync(path.join(o.out, 'ai-help-eval.md'), md);
    process.stderr.write(fr`rapport → ${path.join(o.out, 'ai-help-eval.{json,md}')}\n`);
  } else process.stdout.write(md);
  const below = [];
  if (minRate !== null && (summary.guarded ?? 0) < minRate * 100)
    below.push(fr`taux gardé ${summary.guarded ?? 0} % < ${minRate * 100} %`);
  if (minConfirmed !== null && summary.confirmed !== null && summary.confirmed < minConfirmed * 100)
    below.push(fr`taux confirmé ${summary.confirmed} % < ${minConfirmed * 100} %`);
  if (below.length) {
    process.stderr.write(fr`sous le seuil : ${below.join(fr` ; `)}\n`);
    process.exitCode = 2;
  }
  return report;
}
