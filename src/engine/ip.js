/*
 * Passerelle — adresses IP. Un champ « ip » d’Elasticsearch lit « 10.0.0.0/8 » comme un réseau et compare les adresses par
 * leur valeur, pas par leur texte : 10.0.0.9 vient avant 10.0.0.10. Ces fonctions reconnaissent une adresse ou un réseau
 * et donnent les bornes du réseau, sans dépendre de Node.js ni du navigateur.
 */

// Adresse → { family, value } (value en BigInt), ou null si le texte n’en est pas une
export function parseIP(text) {
  const s = String(text);
  const v4 = part => {
    const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(part);
    return m && m.slice(1).every(x => +x < 256) ? m.slice(1).reduce((n, x) => n * 256n + BigInt(x), 0n) : null;
  };
  const four = v4(s);
  if (four !== null) return { family: 4, value: four };
  if (!s.includes(':') || !/^[0-9a-f:.]+$/i.test(s)) return null;
  const halves = s.split('::');
  if (halves.length > 2) return null;
  // Une adresse IPv4 en queue (::ffff:10.0.0.1) vaut deux groupes de 16 bits
  const groups = half => {
    if (!half) return [];
    const out = [];
    const parts = half.split(':');
    for (const [i, p] of parts.entries()) {
      const tail = i === parts.length - 1 ? v4(p) : null;
      if (tail !== null) out.push(tail >> 16n, tail & 0xffffn);
      else if (/^[0-9a-f]{1,4}$/i.test(p)) out.push(BigInt(`0x${p}`));
      else return null;
    }
    return out;
  };
  const head = groups(halves[0]);
  const queue = halves.length === 2 ? groups(halves[1]) : [];
  if (!head || !queue) return null;
  const missing = 8 - head.length - queue.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
  const all = [...head, ...Array(missing).fill(0n), ...queue];
  return { family: 6, value: all.reduce((n, g) => (n << 16n) | g, 0n) };
}
export function formatIP({ family, value }) {
  const bits = family === 4 ? 8n : 16n;
  const groups = Array.from({ length: family === 4 ? 4 : 8 }, (_, i, n = family === 4 ? 3 : 7) =>
    ((value >> (BigInt(n - i) * bits)) & ((1n << bits) - 1n)).toString(family === 4 ? 10 : 16)
  );
  if (family === 4) return groups.join('.');
  // La plus longue suite de groupes nuls s’écrit « :: »
  const runs = [...groups.join(':').matchAll(/(?<![0-9a-f])0(?::0)+(?![0-9a-f])/g)].sort(
    (a, b) => b[0].length - a[0].length
  );
  if (!runs.length) return groups.join(':');
  const text = groups.join(':');
  const { index, 0: run } = runs[0];
  return `${text.slice(0, index).replace(/:$/, '')}::${text.slice(index + run.length).replace(/^:/, '')}`;
}
// Réseau « adresse/préfixe » → { family, first, last } (adresses écrites), ou null
export function parseCIDR(text) {
  const m = /^([0-9a-f:.]+)\/(\d{1,3})$/i.exec(String(text));
  const ip = m && parseIP(m[1]);
  const width = ip && (ip.family === 4 ? 32 : 128);
  if (!ip || +m[2] > width) return null;
  const host = (1n << BigInt(width - +m[2])) - 1n;
  const first = ip.value - (ip.value & host);
  return {
    family: ip.family,
    first: formatIP({ family: ip.family, value: first }),
    last: formatIP({ family: ip.family, value: first + host })
  };
}
