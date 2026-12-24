/*
 * Rendu d’un tableau de bord : écriture des nombres, et ce qui se lit d’un coup d’œil — tuiles, jauges, couleurs selon la
 * valeur. Les courbes et les tableaux sont dans board.js.
 */
import { inkOn, paintAt } from './kibana-look.js';
import { fr, lang, lazy, locale } from '../i18n/index.js';

export const escHTML = s =>
  String(s === undefined || s === null ? '' : s).replace(
    /[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]
  );
export const clip = (s, n) => (s.length > n ? `${s.slice(0, Math.max(1, n - 1))}…` : s);

/* ---------- Écriture des nombres ---------- */
const nf = o => new Intl.NumberFormat(locale(), o);
const NF = lazy(() => ({
  one: nf({ maximumFractionDigits: 1 }),
  full: nf({ maximumFractionDigits: 3 }),
  dec: nf({ maximumSignificantDigits: 3 }),
  big: nf({ notation: 'compact', maximumFractionDigits: 1 }),
  pct: nf({ style: 'percent', maximumFractionDigits: 2 })
}));
/*
 * Format d’une mesure : « percent », « bytes », « duration:seconds » ou « number », suivi des décimales que le panneau
 * demande (« number.0 ») et du texte qui suit le nombre (« bytes.1~/s »).
 */
const specOf = format => String(format || '').split('~')[0];
const afterOf = format =>
  String(format || '')
    .split('~')
    .slice(1)
    .join('~');
export const unitOf = format => specOf(format).split('.')[0];
const digits = new Map();
function withDigits(format, style) {
  const d = specOf(format).split('.')[1];
  if (d === undefined) return null;
  const key = `${lang()} ${style} ${d}`;
  if (!digits.has(key)) digits.set(key, nf({ ...(style && { style }), maximumFractionDigits: +d }));
  return digits.get(key);
}
const MS = {
  picoseconds: 1e-9,
  nanoseconds: 1e-6,
  microseconds: 1e-3,
  milliseconds: 1,
  seconds: 1e3,
  minutes: 6e4,
  hours: 36e5,
  days: 864e5,
  weeks: 6048e5,
  months: 2629746e3,
  years: 31556952e3
};
// Une durée dans ses deux plus grandes unités : « 3 j 4 h », « 1 min 20 s », « 450 ms »
function spell(ms) {
  if (ms < 0) return `-${spell(-ms)}`;
  const day = lang() === 'en' ? 'd' : 'j';
  const steps = [
    [864e5, day],
    [36e5, 'h'],
    [6e4, 'min'],
    [1e3, 's']
  ];
  const i = steps.findIndex(([n]) => ms >= n);
  if (i < 0)
    return ms >= 1 || ms === 0
      ? `${NF.dec.format(ms)} ms`
      : ms >= 1e-3
        ? `${NF.dec.format(ms * 1e3)} µs`
        : `${NF.dec.format(ms * 1e6)} ns`;
  if (i === 3) return `${NF.dec.format(ms / 1e3)} s`;
  const [[big, a], [small, b]] = [steps[i], steps[i + 1]];
  let whole = Math.floor(ms / big);
  let rest = Math.round((ms - whole * big) / small);
  if (rest * small >= big) [whole, rest] = [whole + 1, 0];
  return `${NF.one.format(whole)} ${a}${rest ? ` ${rest} ${b}` : ''}`;
}
export function boardNumber(v, format) {
  if (v === null || v === undefined) return '–';
  if (typeof v !== 'number') return String(v);
  return bare(v, format) + afterOf(format);
}
function bare(v, format) {
  const unit = unitOf(format);
  if (unit === 'percent') return (withDigits(format, 'percent') || NF.pct).format(v);
  if (unit.startsWith('duration:')) return spell(v * (MS[unit.slice(9)] || 1e3));
  if (unit === 'bytes') {
    const u = lang() === 'en' ? ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'] : ['o', 'Kio', 'Mio', 'Gio', 'Tio', 'Pio'];
    const i = Math.min(u.length - 1, v ? Math.max(0, Math.floor(Math.log2(Math.abs(v)) / 10)) : 0);
    return `${NF.dec.format(v / 1024 ** i)} ${u[i]}`;
  }
  const a = Math.abs(v);
  const exact = withDigits(format, '');
  if (exact && a < 1e5) return exact.format(v);
  return a >= 10000 ? NF.big.format(v) : a >= 100 || Number.isInteger(v) ? NF.one.format(v) : NF.dec.format(v);
}
// Dans un tableau, le nombre entier : « 9 045 367 », et non « 9 M »
export const fullNumber = (v, format) =>
  typeof v === 'number' && !/^(percent|bytes|duration:\w+)$/.test(unitOf(format))
    ? (withDigits(format, '') || NF.full).format(v) + afterOf(format)
    : boardNumber(v, format);

/* ---------- SVG ---------- */
export const f1 = n => +n.toFixed(1);
export const tipAttr = (title, lines) =>
  `data-tip="${escHTML(JSON.stringify({ t: title, l: lines.map(l => [l[0], l[1], l[2] === undefined ? -1 : l[2]]) }))}"`;
export const svg = (w, h, parts, label) =>
  `<svg class="bd-svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${escHTML(label)}">${parts.join('')}</svg>`;
// Un anneau, ou une part d’anneau : de a0 à a1, en radians
const ring = (cx, cy, r, R, a0, a1) => {
  const at = (q, a) => `${f1(cx + q * Math.cos(a))} ${f1(cy + q * Math.sin(a))}`;
  const far = a1 - a0 > Math.PI ? 1 : 0;
  return `M${at(R, a0)}A${f1(R)} ${f1(R)} 0 ${far} 1 ${at(R, a1)}L${at(r, a1)}A${f1(r)} ${f1(r)} 0 ${far} 0 ${at(r, a0)}z`;
};

/* ---------- Couleurs selon la valeur ---------- */
// Fond et encre d’une case ; rien quand la palette ne dit rien de cette valeur
export function tintOf(paint, value, lo, hi) {
  const c = paintAt(paint, value, lo, hi);
  return c ? ` style="background:${c};color:${inkOn(c)}"` : '';
}
// Légende d’une carte de chaleur : ce que vaut chaque couleur. [{ color, text }]
export function heatScale(paint, format, lo, hi) {
  const real = v => (v === null ? null : paint.share ? lo + (v / 100) * (hi - lo) : v);
  return paint.bands.map(([from, color], i) => {
    const a = real(from);
    const b = i + 1 < paint.bands.length ? real(paint.bands[i + 1][0]) : null;
    const [x, y] = [a, b].map(v => boardNumber(v, format));
    return {
      color,
      text: a === null && b === null ? fr`toute valeur` : a === null ? `< ${y}` : b === null ? `≥ ${x}` : `${x} – ${y}`
    };
  });
}

/* ---------- Tuiles ---------- */
/*
 * Un chiffre par tuile, dans sa couleur. tiles : [{ name, value, format, paint, color, tint, most, also: [{ name, value,
 * format }] }] ; o : { w, h, cols, title, subtitle, spark(l, h) → tracé, tz }
 */
export function drawTiles(tiles, o) {
  const cols = Math.min(tiles.length, o.cols || 1, Math.max(1, Math.floor(o.w / 96)));
  const rows = Math.ceil(tiles.length / cols);
  const gap = 6;
  const h = Math.max(40, (o.h - gap * (rows - 1)) / rows);
  const w = (o.w - gap * (cols - 1)) / cols;
  const nums = tiles.map(t => t.value).filter(v => typeof v === 'number');
  const [lo, hi] = [Math.min(...nums), Math.max(...nums)];
  const chars = Math.max(...tiles.map(t => boardNumber(t.value, t.format).length));
  const longest = Math.max(...tiles.map(t => (t.name === o.title ? 0 : t.name.length)));
  const flat = Math.min(40, Math.floor(Math.min(h * 0.42, (w - 24) / (chars * 0.6))));
  // Basse : le nom et le nombre sur une ligne s’ils y tiennent, sinon l’un au-dessus de l’autre
  const pile = h < 76 && h >= 44 && tiles.length > 1 && longest * 7 + chars * flat * 0.6 + 34 > w;
  const low = h < 76 && !pile;
  const size = Math.max(14, pile ? Math.min(flat, Math.floor(h - 30)) : flat);
  const one = t => {
    const fixed = t.color || null;
    const c = t.paint
      ? paintAt(t.paint, t.value, t.most === undefined ? lo : 0, t.most === undefined ? hi : t.most)
      : fixed;
    const on = t.paint ? t.paint.on : t.tint;
    const text = boardNumber(t.value, t.format);
    const share = t.most > 0 && typeof t.value === 'number' ? Math.min(1, Math.max(0, t.value / t.most)) : null;
    const back = c && on === 'cell' && share === null;
    // Une tuile seule et basse, sous le titre de son panneau : le nom de la mesure s’efface plutôt que d’être coupé
    const cramped = low && tiles.length === 1 && o.title && t.name.length * 7 + text.length * size * 0.6 + 34 > w;
    const label = t.name === o.title || cramped ? '' : t.name;
    const also = [o.subtitle, ...(t.also || []).map(a => `${a.name} ${boardNumber(a.value, a.format)}`)].filter(
      Boolean
    );
    return `<div class="bd-tile${back ? ' bd-full' : ''}${low ? ' bd-low' : pile ? ' bd-tight' : ''}"${back ? ` style="background:${c};color:${inkOn(c)}"` : ''} ${tipAttr(t.name, [['', text]].concat((t.also || []).map(a => [a.name, boardNumber(a.value, a.format)])))}>${o.spark ? o.spark(w, Math.min(h * 0.42, 70)) : ''}<p>${escHTML(label)}</p>${also.length && !pile ? `<small>${escHTML(also.join(' · '))}</small>` : ''}<b${c && on === 'text' ? ` style="color:${c}"` : ''}>${escHTML(text)}</b>${share === null ? '' : `<i class="bd-prog"><i style="width:${f1(share * 100)}%${c ? `;background:${c}` : ''}"></i></i>`}</div>`;
  };
  return `<div class="bd-tiles" style="grid-template-columns:repeat(${cols},minmax(0,1fr));grid-auto-rows:${f1(h)}px;--n:${size}px">${tiles.map(one).join('')}</div>`;
}

/* ---------- Jauges ---------- */
/*
 * Une valeur entre deux bornes : en arc, ou en barre. g : { form, min, max, goal } ; les bandes de la palette bordent la
 * jauge, la valeur prend la couleur de la sienne.
 */
export function drawGauge(item, g, o) {
  const { w, h } = o;
  const v = typeof item.value === 'number' ? item.value : null;
  const lo = g.min ?? 0;
  const bands = item.paint && !item.paint.share ? item.paint.bands.map(b => b[0] ?? lo) : [];
  let hi = g.max ?? Math.max(v || 0, g.goal || 0, ...bands) * 1.25;
  if (!(hi > lo)) hi = lo + 1;
  const at = x => Math.min(1, Math.max(0, (x - lo) / (hi - lo)));
  const color = paintAt(item.paint, v, lo, hi) || 'var(--bd0)';
  const real = b => (b === null ? lo : item.paint.share ? lo + (b / 100) * (hi - lo) : b);
  const marks = (item.paint ? item.paint.bands : []).map(([from, c], i, l) => [
    at(real(from)),
    i + 1 < l.length ? at(real(l[i + 1][0])) : 1,
    c
  ]);
  const text = boardNumber(v, item.format);
  const said = item.name === o.title ? '' : item.name;
  const label = `${item.name} ${text}, ${boardNumber(lo, item.format)} – ${boardNumber(hi, item.format)}`;
  const tip = tipAttr(item.name, [['', text]]);
  const out = [];
  if (/Bullet$/.test(g.form)) {
    const y = Math.max(34, h * 0.5);
    const b = Math.min(26, h * 0.26);
    const W = w - 4;
    out.push(
      `<text class="bd-gn" x="2" y="${f1(y - 12)}" style="font-size:${Math.min(30, h * 0.3)}px">${escHTML(text)}</text>`
    );
    if (said)
      out.push(
        `<text class="bd-ax" x="${w - 2}" y="${f1(y - 12)}" text-anchor="end">${escHTML(clip(said, Math.floor(w / 14)))}</text>`
      );
    out.push(`<rect class="bd-track" x="2" y="${f1(y)}" width="${f1(W)}" height="${f1(b)}" rx="3"/>`);
    for (const [a, z, c] of marks)
      if (z > a)
        out.push(`<rect x="${f1(2 + a * W)}" y="${f1(y + b + 3)}" width="${f1((z - a) * W)}" height="4" fill="${c}"/>`);
    if (v !== null)
      out.push(
        `<rect x="2" y="${f1(y)}" width="${f1(Math.max(1, at(v) * W))}" height="${f1(b)}" rx="3" style="fill:${color}"/>`
      );
    if (g.goal !== undefined)
      out.push(`<path class="bd-goal" d="M${f1(2 + at(g.goal) * W)} ${f1(y - 4)}v${f1(b + 8)}"/>`);
    out.push(
      `<text class="bd-ax" x="2" y="${f1(y + b + 21)}">${escHTML(boardNumber(lo, item.format))}</text><text class="bd-ax" x="${w - 2}" y="${f1(y + b + 21)}" text-anchor="end">${escHTML(boardNumber(hi, item.format))}</text>`
    );
    return svg(w, h, [`<g class="bd-hit" ${tip}><rect width="${w}" height="${h}"/></g>`, ...out], label);
  }
  // Un demi-tour, ou trois quarts de tour : [ouverture, hauteur du dessin en rayons]
  const turn = g.form === 'semiCircle' ? Math.PI : (Math.PI * 4) / 3;
  const under = g.form === 'semiCircle' ? 0 : 0.5;
  const R = Math.max(18, Math.min((w - 12) / 2, (h - 20) / (1 + under)));
  const cx = w / 2;
  const cy = Math.max(R + 3, (h - 16 - under * R + R) / 2 + 2);
  const a0 = -Math.PI / 2 - turn / 2;
  const angle = q => a0 + q * turn;
  const thick = R * 0.24;
  const rim = marks.length ? 5 : 0;
  out.push(`<path class="bd-track" d="${ring(cx, cy, R - rim - thick - 2, R - rim - 2, a0, a0 + turn)}"/>`);
  for (const [a, z, c] of marks)
    if (z > a) out.push(`<path d="${ring(cx, cy, R - 4, R, angle(a), angle(z))}" fill="${c}"/>`);
  if (v !== null && at(v) > 0)
    out.push(
      `<path d="${ring(cx, cy, R - rim - thick - 2, R - rim - 2, a0, angle(Math.max(0.004, at(v))))}" style="fill:${color}"/>`
    );
  if (g.goal !== undefined) {
    const a = angle(at(g.goal));
    out.push(
      `<path class="bd-goal" d="M${f1(cx + (R - rim - thick - 6) * Math.cos(a))} ${f1(cy + (R - rim - thick - 6) * Math.sin(a))}L${f1(cx + (R + 2) * Math.cos(a))} ${f1(cy + (R + 2) * Math.sin(a))}"/>`
    );
  }
  const low = cy + under * R + 14;
  // Le nombre au creux de l’arc ; trop petit pour lui, il passe dessous, à la place des bornes
  const hollow = ((R - rim - thick) * 1.75) / (text.length * 0.6);
  if (hollow < 13) {
    out.push(
      `<text class="bd-gn" x="${f1(cx)}" y="${f1(low + 4)}" text-anchor="middle" style="font-size:${f1(Math.min(18, w / (text.length * 0.62)))}px">${escHTML(text)}</text>`
    );
    return svg(w, h, [`<g class="bd-hit" ${tip}><rect width="${w}" height="${h}"/></g>`, ...out], label);
  }
  const size = Math.max(13, Math.min(R * 0.42, hollow));
  const base = cy + (under ? size * 0.3 : -2);
  out.push(
    `<text class="bd-gn" x="${f1(cx)}" y="${f1(base)}" text-anchor="middle" style="font-size:${f1(size)}px">${escHTML(text)}</text>`
  );
  const side = under ? R * 0.62 : R - thick / 2 - rim;
  out.push(
    `<text class="bd-ax" x="${f1(cx - side)}" y="${f1(low)}" text-anchor="middle">${escHTML(boardNumber(lo, item.format))}</text><text class="bd-ax" x="${f1(cx + side)}" y="${f1(low)}" text-anchor="middle">${escHTML(boardNumber(hi, item.format))}</text>`
  );
  if (said && under)
    out.push(
      `<text class="bd-ax" x="${f1(cx)}" y="${f1(low)}" text-anchor="middle">${escHTML(clip(said, Math.floor((R * 0.9) / 6)))}</text>`
    );
  return svg(w, h, [`<g class="bd-hit" ${tip}><rect width="${w}" height="${h}"/></g>`, ...out], label);
}
