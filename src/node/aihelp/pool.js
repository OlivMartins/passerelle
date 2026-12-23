/*
 * Passerelle — AI help : petit pool de calcul, pour ne jamais bloquer la boucle d’événements du service.
 *
 * Le service est node:http sur une seule boucle ; l’audit d’octobre a mesuré /healthz bloqué 48,9 s derrière un gros
 * export. Les appels au modèle sont des entrées-sorties, mais la retraduction (un export Kibana entier), le masquage et la
 * comparaison sont du calcul : ils passent par ici. Chaque tâche a un délai et des limites de mémoire ; la file est bornée.
 *
 * Exécution : worker_threads sur le fichier du service (node passerelle.cjs, image conteneur). Le binaire autonome
 * (Node SEA) n’a pas de fichier JavaScript à donner à un worker : un processus fils du même binaire prend alors le relais,
 * par IPC, avec le même protocole (« passerelle __aih-worker »).
 */
import { fork, spawn } from 'node:child_process';
import sea from 'node:sea';
import { Worker } from 'node:worker_threads';
import { aihRequest, aihTranslate } from '../../engine/index.js';
import { fr, lang, setLang } from '../../i18n/index.js';

const isSea = (() => {
  try {
    return sea.isSea();
  } catch {
    return false;
  }
})();

/* ---------- Côté travailleur ---------- */
// Une tâche : { op: 'prepare', domain, input, options, cfg, ai } → { verdict, holes, requests, texts, error }
export function aihWork(task) {
  if (task.op === 'prepare') {
    const t = aihTranslate(task.domain, task.input, task.options, task.cfg);
    const requests = {};
    for (const h of t.holes) {
      if (h.assist === 'none') continue;
      requests[h.id] = aihRequest(h, task.ai);
      if (task.explain) requests[h.id].explain = aihRequest(h, Object.assign({}, task.ai, { explain: true }));
    }
    return Object.assign(t, { requests });
  }
  throw new Error(fr`tâche inconnue : ${task.op}`);
}
// Boucle du travailleur : worker_threads (parentPort) ou processus fils (process.send)
export function aihWorkerMain(port) {
  const reply = m => (port ? port.postMessage(m) : process.send(m));
  const on = fn => (port ? port.on('message', fn) : process.on('message', fn));
  on(msg => {
    try {
      setLang(msg.lang);
      reply({ id: msg.id, ok: true, result: aihWork(msg.task) });
    } catch (e) {
      reply({ id: msg.id, ok: false, error: e.message });
    }
  });
  if (!port) process.on('disconnect', () => process.exit(0));
}

/* ---------- Côté service ---------- */
export function aihPool(opts) {
  const o = Object.assign({ size: 2, queue: 32, timeout: 30000, memoryMb: 256 }, opts || {});
  const workers = [];
  const waiting = [];
  let seq = 0;
  const script = process.argv[1];
  const spawnWorker = () => {
    let w;
    if (isSea) {
      // Binaire autonome : le même exécutable, en processus fils, relié par IPC
      w = spawn(process.execPath, ['__aih-worker'], {
        stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
        env: Object.assign({}, process.env, { NODE_OPTIONS: `--max-old-space-size=${o.memoryMb}` })
      });
      w.post = m => w.send(m);
      w.stop = () => w.kill('SIGKILL');
    } else if (script && /\.(c?js|mjs)$/.test(script) && !/server\.js$/.test(script)) {
      w = new Worker(script, {
        argv: ['__aih-worker'],
        resourceLimits: { maxOldGenerationSizeMb: o.memoryMb, maxYoungGenerationSizeMb: 32 },
        stdout: false,
        stderr: false
      });
      w.post = m => w.postMessage(m);
      w.stop = () => w.terminate();
    } else {
      // Sources non assemblées (node src/server.js) : un processus fils qui charge le même point d’entrée
      w = fork(script, ['__aih-worker'], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] });
      w.post = m => w.send(m);
      w.stop = () => w.kill('SIGKILL');
    }
    w.busy = null;
    w.on('message', m => {
      const job = w.busy;
      if (!job || m.id !== job.id) return;
      clearTimeout(job.timer);
      w.busy = null;
      if (m.ok) job.resolve(m.result);
      else job.reject(new Error(m.error));
      next();
    });
    const lost = e => {
      const i = workers.indexOf(w);
      if (i >= 0) workers.splice(i, 1);
      if (w.busy) {
        clearTimeout(w.busy.timer);
        w.busy.reject(new Error(e && e.message ? fr`calcul interrompu : ${e.message}` : fr`calcul interrompu`));
        w.busy = null;
      }
      next();
    };
    w.on('error', lost);
    w.on('exit', () => lost(null));
    workers.push(w);
    return w;
  };
  const next = () => {
    while (waiting.length) {
      let w = workers.find(x => !x.busy);
      if (!w && workers.length < o.size) w = spawnWorker();
      if (!w) return;
      const job = waiting.shift();
      w.busy = job;
      job.timer = setTimeout(() => {
        // Délai dépassé : le travailleur est arrêté (une boucle infinie ne bloque rien d’autre), un autre le remplace
        job.reject(new Error(fr`calcul trop long (plus de ${Math.round(o.timeout / 1000)} s)`));
        w.busy = null;
        w.stop();
      }, o.timeout);
      w.post({ id: job.id, lang: job.lang, task: job.task });
    }
  };
  return {
    run(task) {
      if (waiting.length >= o.queue)
        return Promise.reject(Object.assign(new Error(fr`file de calcul pleine`), { status: 429 }));
      return new Promise((resolve, reject) => {
        waiting.push({ id: ++seq, lang: lang(), task, resolve, reject });
        next();
      });
    },
    stats: () => ({ workers: workers.length, busy: workers.filter(w => w.busy).length, waiting: waiting.length }),
    close() {
      for (const w of workers.splice(0)) w.stop();
    }
  };
}
