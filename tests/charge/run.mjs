#!/usr/bin/env node
/*
 * Banc de charge : un export Kibana de 30 Mio envoyé au service. Pendant le calcul, /healthz doit répondre et la mémoire
 * totale (service et processus de calcul) doit tenir sous le MemoryMax de l’unité systemd (1 Gio).
 *
 *   node tests/charge/run.mjs          30 Mio
 *   node tests/charge/run.mjs 10       autre taille, en Mio
 */
import '../francais.mjs';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bundleServer } from '../../scripts/bundle.mjs';
import { exportKibana } from './export.mjs';

const MIO = Number(process.argv[2]) || 30;
const HEALTHZ_MS = 200; // 99 sondages sur 100
const HEALTHZ_PIRE_MS = 1000;
const MEMOIRE_MIO = 1000;

const tmp = mkdtempSync(join(tmpdir(), 'passerelle-charge-'));
const bin = join(tmp, 'passerelle.cjs');
await bundleServer({ outfile: bin });
writeFileSync(join(tmp, 'ui.html'), '<script></script>');
const port = await new Promise(ok => {
  const s = net.createServer().listen(0, '127.0.0.1', () => {
    const p = s.address().port;
    s.close(() => ok(p));
  });
});
const service = spawn(process.execPath, [bin, 'serve', '--listen', `127.0.0.1:${port}`], {
  env: { PATH: process.env.PATH, PASSERELLE_UI: join(tmp, 'ui.html') },
  stdio: ['ignore', 'ignore', 'inherit']
});
const call = (method, path, body) =>
  new Promise((ok, ko) => {
    const req = http.request({ host: '127.0.0.1', port, method, path }, res => {
      let bytes = 0;
      let tail = '';
      res.on('data', c => {
        bytes += c.length;
        tail = c.toString('latin1').slice(-200);
      });
      res.on('end', () => ok({ status: res.statusCode, bytes, tail }));
      res.on('error', ko);
    });
    req.on('error', ko);
    req.end(body);
  });
const sleep = ms => new Promise(ok => setTimeout(ok, ms));
// Mémoire résidente du service, puis de ses processus fils, en Mio (Linux)
function memory() {
  try {
    const children = readFileSync(`/proc/${service.pid}/task/${service.pid}/children`, 'utf8').trim().split(' ');
    return [service.pid, ...children.filter(Boolean)].map(pid => {
      try {
        return Math.round(Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, 'utf8'))[1]) / 1024);
      } catch {
        return 0;
      }
    });
  } catch {
    return [];
  }
}

let failures = 0;
const check = (ok, name, detail) => {
  if (!ok) failures++;
  console.log(`${ok ? '✓' : '✗'} ${name} — ${detail}`);
};
try {
  for (let i = 0; ; i++) {
    try {
      await call('GET', '/healthz');
      break;
    } catch (e) {
      if (i > 100) throw e;
      await sleep(50);
    }
  }
  const body = Buffer.from(exportKibana(MIO));
  for (const format of ['csv', 'json']) {
    const latencies = [];
    let peak = 0;
    let parts = [];
    let done = false;
    const start = Date.now();
    const pending = call('POST', `/v1/inventory/kibana?format=${format}`, body).finally(() => {
      done = true;
    });
    while (!done) {
      const t = performance.now();
      await call('GET', '/healthz');
      latencies.push(performance.now() - t);
      const now = memory();
      const total = now.reduce((a, b) => a + b, 0);
      if (total > peak) [peak, parts] = [total, now];
      await sleep(20);
    }
    const r = await pending;
    latencies.sort((a, b) => a - b);
    const p99 = latencies[Math.floor(latencies.length * 0.99)] ?? 0;
    const worst = latencies.at(-1) ?? 0;
    const name = `export de ${Math.round(body.length / 1048576)} Mio, ${format}`;
    check(
      r.status === 200 && (format === 'csv' || r.tail.endsWith('\n}\n')),
      `${name} : réponse complète`,
      `statut ${r.status}, ${(r.bytes / 1048576).toFixed(1)} Mio en ${((Date.now() - start) / 1000).toFixed(1)} s`
    );
    check(
      latencies.length > 20 && p99 < HEALTHZ_MS && worst < HEALTHZ_PIRE_MS,
      `${name} : /healthz répond pendant le calcul`,
      `${latencies.length} sondages, p99 ${Math.round(p99)} ms, pire ${Math.round(worst)} ms`
    );
    check(
      peak < MEMOIRE_MIO,
      `${name} : mémoire du service et du calcul`,
      `pic ${peak} Mio (service ${parts[0]}, calcul ${parts.slice(1).join(' + ')})`
    );
  }
} finally {
  service.kill();
  rmSync(tmp, { recursive: true, force: true });
}
console.log(failures ? `\n${failures} échec(s).` : '\nLe service reste disponible.');
process.exit(failures ? 1 : 0);
