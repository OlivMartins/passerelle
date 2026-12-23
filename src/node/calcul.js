/*
 * Passerelle — calcul des gros corps hors du service : un processus fils du même programme (« passerelle __calcul »).
 *
 * Un processus plutôt qu’un worker_thread : quand la mémoire d’un worker s’épuise pendant une grosse allocation native,
 * V8 abat tout le programme. Ici, seul le calcul tombe ; la requête reçoit une erreur claire et le service continue. Cela
 * vaut aussi pour le binaire autonome, qui n’a pas de fichier à donner à un worker.
 *
 * - Le processus naît au premier gros corps, sert les suivants, et s’arrête après une minute sans travail, ou aussitôt
 *   après un corps de plus de 4 Mio : sa mémoire revient au système.
 * - Il ne reçoit ni les secrets de l’environnement, ni accès à autre chose que le corps et la configuration.
 * - Au-delà de son délai, ou si le client est parti, il est arrêté ; un autre le remplace à la demande.
 * - La réponse revient par morceaux, au rythme où le client la lit.
 */
import { spawn } from 'node:child_process';
import sea from 'node:sea';
import { HttpError, log } from './common.js';
import { heavyReply } from './routes.js';
import { inLang } from './langue.js';
import { fr, lang, setLang } from '../i18n/index.js';

const isSea = (() => {
  try {
    return sea.isSea();
  } catch {
    return false;
  }
})();

/* ---------- Côté calcul ---------- */
export function calculMain() {
  let read = null; // le service a écrit le morceau précédent
  const send = m => new Promise((ok, ko) => process.send(m, e => (e ? ko(e) : ok())));
  process.on('disconnect', () => process.exit(0));
  process.on('message', async m => {
    if (m.read) return read && read();
    try {
      const { path, search, cfg, accepted } = m;
      setLang(m.lang); // un seul calcul à la fois dans ce processus
      const input = Buffer.from(m.body).toString('utf8');
      m.body = null; // les octets ne servent plus : trente Mio de moins pendant le calcul
      const r = heavyReply(path, search, input, cfg, accepted);
      await send({ head: { status: r.status, headers: r.headers, verdict: r.verdict } });
      for (const piece of r.body) {
        const written = new Promise(ok => {
          read = ok;
        });
        await send({ piece: Buffer.from(piece, 'utf8') });
        await written;
      }
      await send({ end: true });
    } catch (e) {
      await send({ error: e.message, stack: e.stack });
    }
  });
  process.send({ ready: true });
}

/* ---------- Côté service ---------- */
const LARGE = 4 * 1024 * 1024;
export function calculPool({ size = 1, memoryMb = 512, timeoutMs = 100000, queueMax = 16, idleMs = 60000 } = {}) {
  const children = new Set();
  const waiting = [];
  let broken = false;
  let closed = false;

  const settle = (child, how, value) => {
    const { job } = child;
    if (!job) return;
    child.job = null;
    clearTimeout(job.timer);
    job[how](value);
  };
  const stop = child => {
    children.delete(child);
    clearTimeout(child.idle);
    child.proc.kill('SIGKILL');
  };
  function start() {
    // Le tas des objets jeunes grandit avec le nombre de cœurs : borné, la mémoire ne dépend plus de la machine
    const env = { NODE_OPTIONS: `--max-old-space-size=${memoryMb} --max-semi-space-size=16` };
    for (const k of ['PATH', 'TZ', 'LANG', 'LC_ALL', 'SystemRoot']) if (process.env[k]) env[k] = process.env[k];
    const child = { proc: null, job: null, ready: false, idle: null };
    child.proc = spawn(process.execPath, isSea ? ['__calcul'] : [process.argv[1], '__calcul'], {
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      serialization: 'advanced',
      env
    });
    children.add(child);
    child.proc.on('message', m => onMessage(child, m));
    child.proc.on('error', e => lost(child, e.code || e.message));
    child.proc.on('exit', (code, signal) => lost(child, signal || `code ${code}`));
    return child;
  }
  async function onMessage(child, m) {
    if (m.ready) {
      child.ready = true;
      return next();
    }
    const { job } = child;
    if (!job) return;
    if (m.head) return job.sink.head(m.head);
    if (m.piece) {
      await job.sink.write(m.piece);
      if (child.job === job && child.proc.connected) child.proc.send({ read: true });
      return;
    }
    if (m.error !== undefined) settle(child, 'reject', Object.assign(new Error(m.error), { stack: m.stack }));
    else settle(child, 'resolve');
    // Après un très gros corps, le processus garde des centaines de Mio : il s’arrête aussitôt, le suivant repart à neuf
    if (job.large) stop(child);
    else {
      child.idle = setTimeout(() => stop(child), idleMs);
      child.idle.unref();
    }
    next();
  }
  function lost(child, why) {
    if (!children.delete(child)) return;
    clearTimeout(child.idle);
    if (!child.ready) {
      // Il n’a jamais démarré : cet environnement ne le permet pas. Le calcul se fait sur place, comme avant
      if (!broken)
        log('warn', fr`calcul des gros corps : le processus ne démarre pas, le service calcule lui-même`, { why });
      broken = true;
    } else
      settle(
        child,
        'reject',
        /^SIG(ABRT|KILL|TRAP|ILL)$|^code 134$/.test(why)
          ? new HttpError(
              413,
              fr`contenu trop volumineux pour la mémoire du calcul (${memoryMb} Mio, PASSERELLE_CALCUL_MEMORY_MB) : découpez-le, ou augmentez cette limite et MemoryMax`
            )
          : new Error(fr`calcul interrompu (${why})`)
      );
    next();
  }
  function next() {
    while (waiting.length && !closed) {
      if (broken) {
        inPlace(waiting.shift());
        continue;
      }
      const child = [...children].find(c => c.ready && !c.job);
      if (!child) {
        if (children.size < size) start();
        return;
      }
      assign(child, waiting.shift());
    }
  }
  function assign(child, job) {
    child.job = job;
    clearTimeout(child.idle);
    job.timer = setTimeout(() => {
      settle(child, 'reject', new HttpError(503, fr`calcul interrompu après ${Math.round(timeoutMs / 1000)} s`));
      stop(child);
      next();
    }, timeoutMs);
    child.proc.send(job.task);
    job.task = null; // le corps est parti : le service ne le garde pas en mémoire
  }
  function inPlace(job) {
    const compute = async () => {
      try {
        const { path, search, body, cfg, accepted } = job.task;
        const r = heavyReply(path, search, body.toString('utf8'), cfg, accepted);
        job.sink.head(r);
        for (const piece of r.body) await job.sink.write(piece);
        job.resolve();
      } catch (e) {
        job.reject(e);
      }
    };
    setImmediate(() => inLang(job.task.lang, compute));
  }

  return {
    // task : { path, search, body (Buffer), cfg, accepted } ; sink : { head(réponse), write(morceau) }
    run(task, sink) {
      if (closed) return Promise.reject(new HttpError(503, fr`le service s’arrête`));
      if (waiting.length >= queueMax)
        return Promise.reject(
          new HttpError(429, fr`trop de gros calculs en attente, réessayez dans quelques secondes`)
        );
      return new Promise((resolve, reject) => {
        const job = {
          task: Object.assign({ lang: lang() }, task),
          sink,
          resolve,
          reject,
          timer: null,
          large: task.body.length > LARGE
        };
        // Le client est parti : inutile de finir
        sink.onGone(() => {
          const i = waiting.indexOf(job);
          if (i >= 0) waiting.splice(i, 1);
          for (const c of [...children])
            if (c.job === job) {
              c.job = null;
              clearTimeout(job.timer);
              stop(c);
            }
          resolve();
          next();
        });
        waiting.push(job);
        next();
      });
    },
    stats: () => ({
      processes: children.size,
      busy: [...children].filter(c => c.job).length,
      waiting: waiting.length,
      broken
    }),
    close() {
      closed = true;
      for (const c of [...children]) {
        settle(c, 'reject', new HttpError(503, fr`le service s’arrête`));
        stop(c);
      }
    }
  };
}
