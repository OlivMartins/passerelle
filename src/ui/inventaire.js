/*
 * Inventaire d’un gros export Kibana, hors du fil de la page : 30 Mo demandent une vingtaine de secondes, pendant
 * lesquelles l’onglet ne répondait plus. Le travailleur reçoit le script de la page elle-même : rien ne s’ajoute à
 * son poids, et cela marche aussi quand elle est ouverte depuis un fichier.
 */
import { kibanaInventory, lang, setLang, shareInventory, traceTexts } from '../engine/index.js';

const LARGE = 1024 * 1024;
export const isLarge = files => files.reduce((n, f) => n + f.text.length, 0) > LARGE;

const compute = (files, cfg) =>
  kibanaInventory(
    files.map(f => f.text),
    cfg,
    { names: files.map(f => f.name) }
  );

// Le même inventaire, sans aucune donnée : refait, car ses textes doivent être suivis dès leur écriture
const share = (files, cfg, version) => {
  traceTexts(true);
  try {
    return shareInventory(compute(files, cfg), cfg, version);
  } finally {
    traceTexts(false);
  }
};

/* ---------- Côté travailleur ---------- */
const STOP = 'passerelle : travailleur prêt';
/*
 * Appelée au tout début de src/ui/app.js quand il n’y a pas de document. Elle pose le calcul, puis lève une exception :
 * la suite du script, l’interface, touche au document et ne doit pas s’exécuter ici. Un travailleur survit à une
 * exception de son script ; celle-ci est retenue des deux côtés.
 */
export function inventoryWorker() {
  self.onmessage = ({ data }) => {
    try {
      setLang(data.lang);
      self.postMessage({
        inv: data.share ? share(data.files, data.cfg, data.version) : compute(data.files, data.cfg)
      });
    } catch (e) {
      self.postMessage({ error: e.message });
    }
  };
  self.addEventListener('error', e => e.message.includes(STOP) && e.preventDefault());
  throw new Error(STOP);
}

/* ---------- Côté page ---------- */
function startWorker() {
  // Le plus long script sans type : celui de la page (les autres portent la configuration du service)
  const code = [...document.scripts]
    .filter(s => !s.src && !s.type)
    .reduce((a, s) => (s.textContent.length > a.length ? s.textContent : a), '');
  const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
  try {
    return new Worker(url);
  } finally {
    // Le navigateur a déjà lu l’adresse ; la libérer aussitôt interrompt le chargement dans certains d’entre eux
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
}
let running = null; // { key, worker, promise }
/*
 * Rend une promesse de l’inventaire. Une demande identique partage le calcul en cours (la vue Kibana et la vue Lot lisent
 * souvent le même export) ; une autre attend son tour.
 */
export function inventoryAsync(files, cfg) {
  const same = r =>
    r.lang === lang() &&
    r.cfg === cfg &&
    r.texts.length === files.length &&
    r.texts.every((t, i) => t === files[i].text);
  if (running && same(running)) return running.promise;
  const job = { cfg, lang: lang(), texts: files.map(f => f.text) };
  const before = running ? running.promise.catch(() => {}) : Promise.resolve();
  job.promise = before
    .then(() => (job.stopped ? null : inWorker(job, files, cfg)))
    .finally(() => {
      if (running === job) running = null;
    });
  running = job;
  return job.promise;
}
// Rapport sans données d’un export : au calme pour un gros fichier, sur place sinon. Rend une promesse
export const shareAsync = (files, cfg, version) =>
  isLarge(files) ? inWorker({}, files, cfg, { version }) : Promise.resolve().then(() => share(files, cfg, version));
function inWorker(job, files, cfg, shared) {
  const inPlace = () => (shared ? share(files, cfg, shared.version) : compute(files, cfg));
  return new Promise((resolve, reject) => {
    let worker;
    try {
      worker = startWorker();
    } catch {
      // Un navigateur ou une politique qui refuse les travailleurs : calcul sur place, comme avant
      return resolve(inPlace());
    }
    job.stop = () => {
      worker.terminate();
      resolve(null);
    };
    worker.onmessage = ({ data }) => {
      worker.terminate();
      if (data.error) reject(new Error(data.error));
      else resolve(data.inv);
    };
    worker.onerror = e => {
      e.preventDefault();
      if (e.message && e.message.includes(STOP)) return;
      worker.terminate();
      try {
        resolve(inPlace());
      } catch (err) {
        reject(err);
      }
    };
    worker.postMessage({
      files: files.map(f => ({ name: f.name, text: f.text })),
      cfg,
      lang: lang(),
      ...(shared && { share: true, version: shared.version })
    });
  });
}
// Abandonne le calcul en cours : sa promesse rend null
export function inventoryStop() {
  if (!running) return;
  running.stopped = true;
  if (running.stop) running.stop();
  running = null;
}
