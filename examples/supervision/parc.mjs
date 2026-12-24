#!/usr/bin/env node
/*
 * Un parc fabriqué, machines physiques et machines virtuelles : les métriques que l’agent d’Elastic (intégrations System
 * et Linux) ou Metricbeat enverrait, avec les pannes qu’un SRE rencontre. Mêmes options, mêmes valeurs.
 *
 *   node parc.mjs --clickhouse=http://localhost:8123           crée metrics.systeme et la remplit
 *   node parc.mjs --elasticsearch=http://localhost:9200        crée le flux metrics-system.parc-demo et le remplit
 *   node parc.mjs > mesures.ndjson                             un document par ligne
 *
 *   --fin=2026-12-24T10:00:00Z   dernière mesure (maintenant)
 *   --heures=24                  durée relevée à chaque pas
 *   --pas=60                     secondes entre deux relevés
 *   --jours=14                   avant cette durée, processeur, mémoire, charge et disques relevés toutes les heures
 *   --cle=CLÉ                    clé d’API d’Elasticsearch ; pour ClickHouse, --utilisateur=NOM et CLICKHOUSE_PASSWORD
 */
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const Go = 1024 ** 3;
const Mo = 1024 ** 2;
const Ko = 1024;
const MINUTE = 60;
const HEURE = 3600;

/* ---------- Le parc ---------- */
const machine = (nom, role, coeurs, memoire, plus) => ({
  nom,
  role,
  coeurs,
  memoire: memoire * Go,
  genre: 'physical',
  carte: 'bond0',
  partitions: [
    ['/', '/dev/sda2', 'xfs', 60, 0.41, 0.09],
    ['/var', '/dev/sda3', 'xfs', 120, 0.52, 0.12]
  ],
  disques: ['sda'],
  ...plus
});
const vm = (nom, role, coeurs, memoire, hyperviseur, plus) =>
  machine(nom, role, coeurs, memoire, {
    genre: 'vm',
    hyperviseur,
    carte: 'eth0',
    partitions: [['/', '/dev/vda1', 'ext4', 40, 0.47, 0.14]],
    disques: ['vda'],
    ...plus
  });
// partitions : [montage, périphérique, type, taille en Go, part occupée, part des inodes]
export const PARC = [
  machine('hv-par-01', 'hypervisor', 32, 256, { cpu: 0.4, mem: 0.71 }),
  machine('hv-par-02', 'hypervisor', 32, 256, { cpu: 0.5, mem: 0.78 }),
  machine('db-phy-01', 'database', 16, 128, {
    cpu: 0.34,
    mem: 0.74,
    disques: ['sda', 'nvme0n1'],
    partitions: [
      ['/', '/dev/sda2', 'xfs', 60, 0.38, 0.08],
      ['/var/lib/postgresql', '/dev/nvme0n1p1', 'xfs', 1800, 0.71, 0.01]
    ],
    raid: [['md0', 'raid1', 2]]
  }),
  machine('db-phy-02', 'database', 16, 128, {
    cpu: 0.18,
    mem: 0.69,
    disques: ['sda', 'nvme0n1'],
    partitions: [
      ['/', '/dev/sda2', 'xfs', 60, 0.36, 0.08],
      ['/var/lib/postgresql', '/dev/nvme0n1p1', 'xfs', 1800, 0.7, 0.01]
    ],
    raid: [['md0', 'raid1', 2]]
  }),
  machine('sto-phy-01', 'storage', 12, 64, {
    cpu: 0.16,
    mem: 0.55,
    disques: ['sda', 'md1'],
    partitions: [
      ['/', '/dev/sda2', 'xfs', 60, 0.33, 0.07],
      ['/srv/backup', '/dev/md1', 'xfs', 24000, 0.83, 0.03]
    ],
    raid: [
      ['md0', 'raid1', 2],
      ['md1', 'raid6', 8]
    ]
  }),
  vm('web-vm-01', 'web', 4, 8, 'hv-par-01', { cpu: 0.27, mem: 0.48 }),
  vm('web-vm-02', 'web', 4, 8, 'hv-par-01', { cpu: 0.25, mem: 0.47 }),
  vm('web-vm-03', 'web', 4, 8, 'hv-par-02', { cpu: 0.28, mem: 0.49 }),
  vm('web-vm-04', 'web', 4, 8, 'hv-par-02', { cpu: 0.26, mem: 0.46 }),
  vm('app-vm-01', 'application', 8, 32, 'hv-par-01', { cpu: 0.38, mem: 0.62 }),
  vm('app-vm-02', 'application', 8, 32, 'hv-par-02', { cpu: 0.36, mem: 0.55, swap: 4 }),
  vm('app-vm-03', 'application', 8, 32, 'hv-par-01', { cpu: 0.4, mem: 0.6 }),
  vm('cache-vm-01', 'cache', 8, 64, 'hv-par-02', { cpu: 0.14, mem: 0.81 }),
  vm('mq-vm-01', 'messaging', 4, 16, 'hv-par-01', {
    cpu: 0.22,
    mem: 0.58,
    partitions: [
      ['/', '/dev/vda1', 'ext4', 40, 0.44, 0.13],
      ['/var/lib/kafka', '/dev/vdb1', 'xfs', 500, 0.76, 0.01]
    ],
    disques: ['vda', 'vdb']
  }),
  vm('ci-vm-01', 'ci', 8, 16, 'hv-par-02', {
    cpu: 0.12,
    mem: 0.42,
    partitions: [['/', '/dev/vda1', 'ext4', 160, 0.68, 0.88]]
  }),
  vm('batch-vm-01', 'batch', 8, 32, 'hv-par-01', { cpu: 0.05, mem: 0.16 })
];
// Processus : [nom, utilisateur, part du processeur occupé, part de la mémoire occupée, descripteurs ouverts, fils]
const PROCESSUS = {
  hypervisor: [
    ['qemu-kvm', 'libvirt', 0.82, 0.9, 420, 74],
    ['libvirtd', 'root', 0.03, 0.004, 96, 22]
  ],
  database: [
    ['postgres', 'postgres', 0.84, 0.72, 1850, 1],
    ['pgbouncer', 'postgres', 0.05, 0.004, 930, 1],
    ['patroni', 'postgres', 0.01, 0.002, 41, 9]
  ],
  storage: [
    ['nfsd', 'root', 0.42, 0.02, 64, 1],
    ['restic', 'backup', 0.31, 0.11, 210, 18],
    ['md1_raid6', 'root', 0.16, 0, 8, 1]
  ],
  web: [
    ['nginx', 'www-data', 0.62, 0.21, 2300, 1],
    ['php-fpm', 'www-data', 0.24, 0.38, 180, 1]
  ],
  application: [
    ['java', 'app', 0.86, 0.78, 1240, 212],
    ['filebeat', 'root', 0.03, 0.01, 88, 14]
  ],
  cache: [
    ['redis-server', 'redis', 0.88, 0.94, 5200, 5],
    ['redis-sentinel', 'redis', 0.03, 0.001, 38, 4]
  ],
  messaging: [
    ['java', 'kafka', 0.88, 0.71, 6400, 148],
    ['kafka-exporter', 'kafka', 0.02, 0.006, 24, 11]
  ],
  ci: [
    ['gitlab-runner', 'gitlab', 0.04, 0.02, 60, 24],
    ['cc1plus', 'gitlab', 0.71, 0.4, 12, 1],
    ['node', 'gitlab', 0.18, 0.28, 74, 22]
  ],
  batch: [['python3', 'batch', 0.7, 0.34, 46, 8]]
};
const COMMUNS = [
  ['metricbeat', 'root', 0.02, 0.006, 52, 16],
  ['systemd-journald', 'root', 0.015, 0.004, 120, 1],
  ['sshd', 'root', 0.002, 0.001, 12, 1]
];

/* ---------- Hasard reproductible ---------- */
const melange = (a, b) => {
  let t = (Math.imul(a ^ (a >>> 15), 0x2c1b3c6d) ^ Math.imul(b ^ (b >>> 13), 0x297a2d39)) >>> 0;
  t = Math.imul(t ^ (t >>> 12), 0x5bd1e995) >>> 0;
  return ((t ^ (t >>> 15)) >>> 0) / 4294967296;
};
const graine = s => [...s].reduce((h, c) => (Math.imul(h, 31) + c.codePointAt(0)) >>> 0, 17);
const cache = new Map();
const de = s => {
  if (!cache.has(s)) cache.set(s, graine(s));
  return cache.get(s);
};
// Bruit lisse entre −1 et 1 : des valeurs tirées tous les « large » secondes, reliées sans à-coup
function onde(nom, t, large) {
  const x = t / large;
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  const g = de(nom);
  return (melange(g, i) * (1 - u) + melange(g, i + 1) * u) * 2 - 1;
}
const grain = (nom, t) => melange(de(nom), Math.round(t)) * 2 - 1;
const borne = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const arrondi = (x, n = 3) => +x.toFixed(n);

/* ---------- Les incidents, en heures avant la fin ---------- */
const pendant = (t, fin, debut, duree) => {
  const h = (fin - t) / HEURE;
  return h <= debut && h > debut - duree;
};
const INCIDENTS = {
  // Sauvegarde de la base : le disque sature, les processus attendent, la charge monte sans le processeur
  sauvegarde: (m, t, fin) => m.nom === 'db-phy-01' && pendant(t, fin, 7.2, 1.1),
  // Fuite de mémoire de l’application, puis redémarrage du service
  fuite: (m, t, fin) => (m.nom === 'app-vm-02' ? borne(1 - ((fin - t) / HEURE - 2.4) / 11) : 0),
  fuiteFinie: (t, fin) => (fin - t) / HEURE < 2.4,
  // Un voisin trop gourmand sur hv-par-02 : du temps processeur volé à ses machines
  voisin: (m, t, fin) => m.hyperviseur === 'hv-par-02' && pendant(t, fin, 4.6, 1.7),
  // Machine redémarrée : trois minutes sans mesure, compteurs remis à zéro
  redemarrage: { nom: 'app-vm-03', h: 9.5 },
  // Agent muet depuis vingt-six minutes
  muette: (m, t, fin) => m.nom === 'web-vm-04' && fin - t < 26 * MINUTE,
  // Carte réseau qui perd des paquets
  pertes: (m, t, fin) => m.nom === 'cache-vm-01' && pendant(t, fin, 3.1, 0.7),
  // Compilation : par vagues, aux heures de bureau
  compilation: (m, t) => m.nom === 'ci-vm-01' && onde('vagues-ci', t, 2700) > 0.12 && jour(t) > 0.3,
  // Disque de md1 perdu il y a cinq heures, remplacé une heure et demie après
  raid: (t, fin) => {
    const h = (fin - t) / HEURE;
    return h > 5 ? 0 : h > 3.5 ? 1 : 2;
  }
};
// Activité de la journée, entre 0 et 1 : creux la nuit, deux bosses le jour
function jour(t) {
  const h = (t / HEURE) % 24;
  const bosse = (c, l) => Math.exp(-(((h - c) / l) ** 2));
  return borne(0.12 + 0.88 * Math.max(bosse(10.5, 3), bosse(15.5, 3.2), bosse(20.5, 2.2) * 0.6));
}
const SUIT_LE_JOUR = { web: 1, application: 0.9, database: 0.7, cache: 0.6, messaging: 0.6, hypervisor: 0.45 };

function etat(m, t, fin) {
  const suit = SUIT_LE_JOUR[m.role] || 0;
  const vie = 1 - suit + suit * 1.5 * jour(t);
  let occupe = m.cpu * vie * (1 + 0.22 * onde(`${m.nom}/c`, t, 1500)) + 0.025 * grain(`${m.nom}/g`, t);
  let attente = 0.006 + 0.01 * Math.max(0, onde(`${m.nom}/a`, t, 2400));
  let vole = m.genre === 'vm' ? 0.004 + 0.006 * Math.max(0, onde(`${m.nom}/v`, t, 3000)) : 0;
  let disque = 0.05 + 0.1 * vie * (1 + 0.5 * onde(`${m.nom}/d`, t, 1800));
  let memoire = m.mem * (1 + 0.05 * onde(`${m.nom}/m`, t, 9000));
  let swap = m.swap ? 0.04 : 0.01;
  if (m.role === 'storage') disque += 0.22;
  if (INCIDENTS.sauvegarde(m, t, fin)) {
    attente += 0.31 + 0.06 * grain('sv', t);
    disque = 0.95 + 0.04 * grain('sd', t);
  }
  if (INCIDENTS.voisin(m, t, fin)) {
    vole += 0.13 + 0.05 * onde('vol', t, 700);
    occupe += 0.08;
  }
  if (INCIDENTS.compilation(m, t)) {
    occupe = 0.93 + 0.06 * grain('ci', t);
    disque += 0.25;
  }
  const fuite = INCIDENTS.fuite(m, t, fin);
  if (fuite) {
    memoire = INCIDENTS.fuiteFinie(t, fin) ? 0.42 : m.mem + 0.4 * fuite;
    swap = INCIDENTS.fuiteFinie(t, fin) ? 0.31 : 0.04 + 0.86 * borne((fuite - 0.55) / 0.45);
  }
  if (m.nom === 'batch-vm-01' && Math.floor(t / HEURE) % 24 === 2) occupe = 0.71;
  occupe = borne(occupe, 0.01, 0.995 - vole - attente);
  return { occupe, attente, vole, disque: borne(disque, 0.01, 1), memoire: borne(memoire, 0.05, 0.985), swap: borne(swap) };
}
// Un disque se remplit : la part occupée à l’instant t, d’après celle de la fin et un rythme par jour
const RYTHME = { '/srv/backup': 0.0085, '/var/lib/kafka': 0.0062, '/var/lib/postgresql': 0.0019, '/var': 0.0021, '/': 0.0011 };
function occupation(m, p, t, fin) {
  const j = (fin - t) / (24 * HEURE);
  const base = p[4] + (p[0] === '/srv/backup' ? 0.105 : p[0] === '/var/lib/kafka' ? 0.11 : 0);
  return borne(base - j * RYTHME[p[0]] + 0.002 * onde(`${m.nom}${p[0]}`, t, 14400), 0.02, 0.995);
}

/* ---------- Les documents ---------- */
const OS = { physical: ['Red Hat Enterprise Linux', '9.6'], vm: ['Debian GNU/Linux', '13'] };
/*
 * Toutes les mesures, machine par machine. fin et debut en secondes ; pas : secondes entre deux relevés ; complet : tous
 * les jeux de métriques, ou les quatre que garde l’historique.
 */
function* releves(m, debut, fin, pas, complet, terme) {
  const ici = graine(m.nom);
  const decale = (ici % 50) + 0.001 * (ici % 997);
  const reste = { 1: 0, 5: 0, 15: 0 };
  const compteurs = {};
  const depuis = { t: terme - (8 + (ici % 240)) * 24 * HEURE };
  const { h } = INCIDENTS.redemarrage;
  const panne = m.nom === INCIDENTS.redemarrage.nom ? terme - h * HEURE : null;
  const ajoute = (cle, x) => {
    // Un compteur grandit depuis le démarrage : au premier relevé, il porte déjà des jours d’activité
    if (compteurs[cle] === undefined) compteurs[cle] = Math.round(((x * (debut - depuis.t)) / pas) * 0.8);
    compteurs[cle] += Math.max(0, Math.round(x));
    return compteurs[cle];
  };
  let premier = true;
  for (let t0 = debut; t0 < fin; t0 += pas) {
    const t = t0 + (complet ? decale : 0);
    if (t >= fin) return;
    const e = etat(m, t, terme);
    // Charge : moyenne amortie des processus en cours ou en attente du disque
    const file = m.coeurs * (e.occupe * (e.occupe > 0.9 ? 1.35 : 1.04) + e.attente * 1.9 + e.vole * 1.5);
    for (const k of [1, 5, 15]) {
      const a = premier ? 1 : 1 - Math.exp(-pas / (k * MINUTE));
      reste[k] += a * (file * (1 + 0.12 * grain(`${m.nom}/l${k}`, t)) - reste[k]);
    }
    premier = false;
    if (INCIDENTS.muette(m, t, terme)) return;
    if (panne && complet && t >= panne) {
      if (t < panne + 3 * MINUTE) continue;
      if (depuis.t < panne) {
        depuis.t = panne + 2 * MINUTE;
        for (const k of Object.keys(compteurs)) compteurs[k] = 0;
      }
    }
    const commun = {
      '@timestamp': new Date(Math.round(t * 1000)).toISOString(),
      'host.name': m.nom,
      'host.os.name': OS[m.genre][0],
      'host.os.version': OS[m.genre][1],
      'labels.machine': m.genre,
      'labels.role': m.role,
      ...(m.hyperviseur && { 'labels.hypervisor': m.hyperviseur })
    };
    const doc = (jeu, plus) => ({ ...commun, 'metricset.name': jeu, ...plus });
    yield* mesures(m, t, e, { doc, ajoute, reste, pas, complet, terme, depuis, ici });
  }
}
function* mesures(m, t, e, o) {
  const { doc, ajoute, reste, pas, complet, terme } = o;
  const systeme = e.occupe * (m.role === 'storage' ? 0.55 : 0.21);
  const doux = e.occupe * (m.role === 'web' || m.role === 'cache' ? 0.07 : 0.02);
  const modes = {
    user: arrondi(e.occupe - systeme - doux),
    system: arrondi(systeme),
    nice: 0,
    irq: 0,
    softirq: arrondi(doux),
    iowait: arrondi(e.attente),
    steal: arrondi(e.vole)
  };
  const total = arrondi(modes.user + modes.system + modes.softirq + modes.steal);
  modes.idle = arrondi(Math.max(0, 1 - total - modes.iowait));
  yield doc('cpu', {
    'system.cpu.cores': m.coeurs,
    'system.cpu.total.norm.pct': total,
    ...Object.fromEntries(Object.entries(modes).map(([k, v]) => [`system.cpu.${k}.norm.pct`, v]))
  });
  const utile = Math.round(m.memoire * e.memoire);
  const dispo = m.memoire - utile;
  const libre = Math.round(dispo * (0.18 + 0.1 * onde(`${m.nom}/f`, t, 7200)));
  const swap = (m.swap || 2) * Go;
  yield doc('memory', {
    'system.memory.total': m.memoire,
    'system.memory.free': libre,
    'system.memory.used.bytes': m.memoire - libre,
    'system.memory.used.pct': arrondi((m.memoire - libre) / m.memoire),
    'system.memory.actual.free': dispo,
    'system.memory.actual.used.bytes': utile,
    'system.memory.actual.used.pct': arrondi(utile / m.memoire),
    'system.memory.swap.total': swap,
    'system.memory.swap.used.bytes': Math.round(swap * e.swap),
    'system.memory.swap.free': swap - Math.round(swap * e.swap),
    'system.memory.swap.used.pct': arrondi(e.swap)
  });
  yield doc('load', {
    'system.load.cores': m.coeurs,
    ...Object.fromEntries(
      [1, 5, 15].flatMap(k => [
        [`system.load.${k}`, arrondi(reste[k], 2)],
        [`system.load.norm.${k}`, arrondi(reste[k] / m.coeurs)]
      ])
    )
  });
  for (const p of m.partitions) {
    const taille = p[3] * Go;
    const part = occupation(m, p, t, terme);
    const pris = Math.round(taille * part);
    const inodes = Math.round((taille / (16 * Ko)) * (p[2] === 'ext4' ? 1 : 0.5));
    // Les artefacts de compilation épuisent les inodes avant l’espace
    const usage = borne(p[5] + (m.role === 'ci' ? 0.07 - (0.011 * (terme - t)) / (24 * HEURE) : 0), 0, 1);
    yield doc('filesystem', {
      'system.filesystem.device_name': p[1],
      'system.filesystem.mount_point': p[0],
      'system.filesystem.type': p[2],
      'system.filesystem.total': taille,
      'system.filesystem.used.bytes': pris,
      'system.filesystem.used.pct': arrondi(pris / taille),
      'system.filesystem.free': taille - pris,
      'system.filesystem.available': Math.round((taille - pris) * 0.95),
      'system.filesystem.files': inodes,
      'system.filesystem.free_files': Math.round(inodes * (1 - usage))
    });
  }
  if (!complet) return;
  for (const [i, nom] of m.disques.entries()) {
    const donnees = i === m.disques.length - 1;
    const actif = donnees ? e.disque : 0.04 + 0.02 * grain(`${m.nom}/s`, t);
    const lent = nom === 'md1' && INCIDENTS.raid(t, terme) ? 2.6 : 1;
    const rapide = nom.startsWith('nvme') ? 9 : nom === 'md1' ? 3 : 1;
    const lectures = pas * actif * 260 * rapide * (1 + 0.2 * grain(`${m.nom}${nom}r`, t));
    const ecritures = pas * actif * 340 * rapide * (1 + 0.2 * grain(`${m.nom}${nom}w`, t));
    // Un disque saturé fait attendre : la latence s’envole au-delà de 80 %
    const attente = ((rapide > 1 ? 0.5 : 2.4) + (actif > 0.8 ? 26 : 3 * actif)) * lent;
    yield doc('diskio', {
      'system.diskio.name': nom,
      'system.diskio.read.count': ajoute(`${nom}rc`, lectures),
      'system.diskio.write.count': ajoute(`${nom}wc`, ecritures),
      'system.diskio.read.bytes': ajoute(`${nom}rb`, lectures * 42 * Ko),
      'system.diskio.write.bytes': ajoute(`${nom}wb`, ecritures * 31 * Ko),
      'system.diskio.read.time': ajoute(`${nom}rt`, lectures * attente * 0.8),
      'system.diskio.write.time': ajoute(`${nom}wt`, ecritures * attente * 1.2),
      'system.diskio.io.time': ajoute(`${nom}io`, pas * 1000 * borne(actif, 0, 1))
    });
  }
  const trafic = { web: 34, cache: 58, messaging: 41, database: 27, storage: 72, hypervisor: 96, application: 22 }[m.role] || 4;
  const vie = 0.3 + (SUIT_LE_JOUR[m.role] || 0.2) * jour(t);
  const debit = trafic * Mo * vie * (1 + 0.25 * onde(`${m.nom}/n`, t, 1200) + 0.06 * grain(`${m.nom}/b`, t));
  const recu = pas * debit * (m.role === 'web' ? 0.32 : 0.8);
  const emis = pas * debit * (m.role === 'storage' ? 0.2 : 0.9);
  const perdus = INCIDENTS.pertes(m, t, terme) ? pas * (140 + 60 * grain('perte', t)) : grain(`${m.nom}/p`, t) > 0.97 ? 3 : 0;
  yield doc('network', {
    'system.network.name': m.carte,
    'system.network.in.bytes': ajoute('ib', recu),
    'system.network.out.bytes': ajoute('ob', emis),
    'system.network.in.packets': ajoute('ip', recu / 920),
    'system.network.out.packets': ajoute('op', emis / 1040),
    'system.network.in.errors': ajoute('ie', perdus * 0.12),
    'system.network.out.errors': ajoute('oe', 0),
    'system.network.in.dropped': ajoute('id', perdus),
    'system.network.out.dropped': ajoute('od', perdus * 0.05)
  });
  const etablies = Math.round((m.role === 'web' ? 900 : m.role === 'cache' ? 1400 : 160) * vie * (1 + 0.1 * grain(`${m.nom}/e`, t)));
  yield doc('socket_summary', {
    'system.socket.summary.all.count': etablies + 60,
    'system.socket.summary.all.listening': 14,
    'system.socket.summary.tcp.all.count': Math.round(etablies * 1.32),
    'system.socket.summary.tcp.all.established': etablies,
    'system.socket.summary.tcp.all.time_wait': Math.round(etablies * 0.27),
    // L’application qui fuit ne referme plus ses connexions
    'system.socket.summary.tcp.all.close_wait':
      m.nom === 'app-vm-02' && !INCIDENTS.fuiteFinie(t, terme)
        ? Math.round(460 * INCIDENTS.fuite(m, t, terme))
        : Math.round(4 + 3 * Math.abs(grain(`${m.nom}/w`, t))),
    'system.socket.summary.tcp.all.listening': 12,
    'system.socket.summary.udp.all.count': 6
  });
  const enCours = Math.max(1, Math.round(reste[1]));
  const zombies = m.nom === 'ci-vm-01' ? Math.round(9 + 7 * onde('zombies', t, 5400)) : 0;
  const nombre = 130 + (o.ici % 90) + enCours;
  yield doc('process_summary', {
    'system.process.summary.total': nombre + zombies,
    'system.process.summary.running': enCours,
    'system.process.summary.sleeping': nombre - enCours - 60,
    'system.process.summary.idle': 60,
    'system.process.summary.stopped': 0,
    'system.process.summary.zombie': zombies
  });
  yield doc('uptime', { 'system.uptime.duration.ms': Math.round((t - o.depuis.t) * 1000) });
  const prix = 1 - 0.12 * (COMMUNS.length / 3);
  for (const [i, [nom, compte, cpu, mem, fichiers, fils]] of PROCESSUS[m.role].concat(COMMUNS).entries()) {
    const local = i < PROCESSUS[m.role].length;
    const octets = local ? utile * mem * prix : 9e9 * mem;
    yield doc('process', {
      'process.name': nom,
      'process.pid': 700 + i * 131 + (o.ici % 400) + (nom === 'java' && INCIDENTS.fuiteFinie(t, terme) && m.nom === 'app-vm-02' ? 9000 : 0),
      'user.name': compte,
      'system.process.state': grain(`${m.nom}${nom}`, t) < e.occupe * 2 - 1 && local ? 'running' : 'sleeping',
      'system.process.num_threads': fils,
      'system.process.cpu.total.norm.pct': arrondi(borne(local ? e.occupe * cpu : cpu * (0.6 + 0.4 * Math.abs(grain(`${nom}${m.nom}q`, t))))),
      'system.process.memory.rss.bytes': Math.round(octets),
      'system.process.memory.rss.pct': arrondi(octets / m.memoire),
      'system.process.fd.open': Math.round(fichiers * (local ? 0.7 + 0.5 * vie : 1)),
      'system.process.fd.limit.soft': m.role === 'cache' || m.role === 'messaging' ? 8192 : 65536
    });
  }
  // Redis n’a qu’un fil : un cœur plein, les autres au repos. Ailleurs le travail se répartit
  for (let k = 0; k < m.coeurs; k++) {
    const seul = m.role === 'cache';
    const part = seul
      ? k === 2
        ? borne(e.occupe * 6.4, 0, 0.985)
        : e.occupe * 0.24
      : borne(e.occupe * (1 + 0.18 * onde(`${m.nom}/k${k}`, t, 900)) + 0.04 * grain(`${m.nom}/k${k}`, t), 0.003, 0.99);
    const utilisateur = arrondi(part * 0.77);
    const noyau = arrondi(part * 0.23);
    const io = arrondi(Math.min(e.attente, 1 - part));
    yield doc('core', {
      'system.core.id': String(k),
      'system.core.user.pct': utilisateur,
      'system.core.system.pct': noyau,
      'system.core.iowait.pct': io,
      'system.core.idle.pct': arrondi(Math.max(0, 1 - utilisateur - noyau - io))
    });
  }
  for (const [nom, niveau, disques] of m.raid || []) {
    const s = nom === 'md1' ? INCIDENTS.raid(t, terme) : 0;
    const blocs = nom === 'md1' ? 23437500000 : 58593280;
    const refait = s === 2 ? borne((3.5 - (terme - t) / HEURE) / 5) : 1;
    yield doc('raid', {
      'system.raid.name': nom,
      'system.raid.level': niveau,
      'system.raid.status': ['clean', 'degraded', 'recovering'][s],
      'system.raid.sync_action': s === 2 ? 'recover' : 'idle',
      'system.raid.disks.total': disques,
      'system.raid.disks.active': disques - (s ? 1 : 0),
      'system.raid.disks.failed': s === 1 ? 1 : 0,
      'system.raid.disks.spare': s === 2 ? 1 : 0,
      'system.raid.blocks.total': blocs,
      'system.raid.blocks.synced': Math.round(blocs * (s === 1 ? 0 : refait))
    });
  }
}
/* Toutes les mesures du parc : { fin (ms), heures, pas, jours } */
export function* parc({ fin = Date.now(), heures = 24, pas = 60, jours = 14 } = {}) {
  const terme = Math.floor(fin / 1000 / MINUTE) * MINUTE;
  const debut = terme - heures * HEURE;
  for (const m of PARC) {
    if (jours) yield* releves(m, terme - jours * 24 * HEURE, debut, HEURE, false, terme);
    yield* releves(m, debut, terme, pas, true, terme);
  }
}

/* ---------- Écriture ---------- */
const ici = n => readFileSync(new URL(n, import.meta.url), 'utf8');
async function envoi(url, corps, entetes, methode = 'POST') {
  const r = await fetch(url, { method: methode, headers: entetes, body: corps });
  const texte = await r.text();
  if (!r.ok) throw new Error(`${new URL(url).host} : HTTP ${r.status} ${texte.slice(0, 600)}`);
  return texte;
}
// Par paquets de vingt mille : écrire(lignes)
async function paquets(docs, ecrire) {
  let lignes = [];
  let n = 0;
  for (const d of docs) {
    lignes.push(d);
    if (lignes.length < 20000) continue;
    await ecrire(lignes);
    n += lignes.length;
    lignes = [];
  }
  if (lignes.length) await ecrire(lignes);
  return n + lignes.length;
}
export async function versClickHouse(url, docs, entetes = {}) {
  for (const q of ici('table.sql').replace(/^--.*$/gm, '').split(/;\s*(?:\n|$)/)) if (q.trim()) await envoi(url, q, entetes);
  await envoi(url, 'TRUNCATE TABLE metrics.systeme', entetes);
  const cible = `${url.replace(/\/$/, '')}/?query=${encodeURIComponent('INSERT INTO metrics.systeme FORMAT JSONEachRow')}&date_time_input_format=best_effort&input_format_skip_unknown_fields=0`;
  // La colonne de temps s’appelle « timestamp » : voir field_mapping dans passerelle.yaml
  const ligne = ({ '@timestamp': timestamp, ...d }) => JSON.stringify({ timestamp, ...d });
  return paquets(docs, l => envoi(cible, l.map(ligne).join('\n'), entetes));
}
export async function versElasticsearch(url, docs, entetes = {}, index = 'metrics-system.parc-demo') {
  const json = { 'content-type': 'application/json', ...entetes };
  const base = url.replace(/\/$/, '');
  await envoi(`${base}/_index_template/passerelle-supervision`, ici('modele-elasticsearch.json'), json, 'PUT');
  await fetch(`${base}/_data_stream/${index}`, { method: 'DELETE', headers: entetes });
  const n = await paquets(docs, async l => {
    const r = JSON.parse(
      await envoi(`${base}/${index}/_bulk`, `${l.map(d => `{"create":{}}\n${JSON.stringify(d)}`).join('\n')}\n`, {
        'content-type': 'application/x-ndjson',
        ...entetes
      })
    );
    const refus = r.errors && r.items.find(i => i.create.error);
    if (refus) throw new Error(`Elasticsearch refuse un document : ${JSON.stringify(refus.create.error).slice(0, 400)}`);
  });
  await envoi(`${base}/${index}/_refresh`, '', entetes);
  return n;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const lu = Object.fromEntries(
    process.argv.slice(2).map(a => {
      const [, k, v] = /^--([\w-]+)=?(.*)$/.exec(a) || [null, a, ''];
      return [k, v];
    })
  );
  const o = {
    fin: lu.fin ? Date.parse(lu.fin) : Date.now(),
    heures: Number(lu.heures || 24),
    pas: Number(lu.pas || 60),
    jours: Number(lu.jours || 14)
  };
  if (lu.clickhouse) {
    const n = await versClickHouse(lu.clickhouse, parc(o), {
      ...(lu.utilisateur && { 'X-ClickHouse-User': lu.utilisateur, 'X-ClickHouse-Key': process.env.CLICKHOUSE_PASSWORD || '' })
    });
    console.error(`${n} mesures dans metrics.systeme`);
  }
  if (lu.elasticsearch) {
    const n = await versElasticsearch(lu.elasticsearch, parc(o), { ...(lu.cle && { authorization: `ApiKey ${lu.cle}` }) });
    console.error(`${n} mesures dans metrics-system.parc-demo`);
  }
  if (!lu.clickhouse && !lu.elasticsearch) for (const d of parc(o)) process.stdout.write(`${JSON.stringify(d)}\n`);
}
