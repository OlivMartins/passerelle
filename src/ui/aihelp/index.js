/*
 * Passerelle — AI help : le module de l’interface, servi par le service (/ui/aihelp.js) et chargé au premier clic.
 *
 * Le modèle propose, Passerelle juge, l’humain accepte. Ce module ouvre le panneau (tiroir à droite, feuille du bas sur
 * téléphone), suit un travail du service au fil de l’eau (SSE), affiche l’échelle des preuves, et applique une
 * proposition acceptée à la traduction affichée. Il ne joint jamais le modèle : seulement le service, qui joint SA
 * configuration. Le jeton de l’utilisateur, quand le service en exige un, reste en mémoire de la page.
 */
import { aihAcceptance, aihAcceptancePath, aihAcceptanceYAML, aihFill } from '../../engine/aihelp/accept.js';
import { aihSlotLabel } from '../../engine/aihelp/holes.js';
import CSS from './styles.css';
import { fr, lang, lazy, setLang, tr } from '../../i18n/index.js';
import '../../i18n/en/engine-aihelp.js';
import '../../i18n/en/aihelp.js';

let A = null; // la page (APP de app.js)
const ui = {
  status: null,
  panel: null,
  ctx: null,
  cards: new Map(),
  filter: 'all',
  detail: null,
  previewSeen: false,
  // Log vers Vector : accord de l’utilisateur pour envoyer des lignes de journal (masquées), pour cette page
  consent: false,
  pending: null,
  btn: null
};
// Propositions acceptées, par empreinte de trou : { status, code, input }
const accepted = new Map();
const DOMAIN = { dsl: 'dsl', ls: 'logstash', ingest: 'ingest', logs: 'logs' };
const ENGINE_KEYS = {
  clickhouse: [
    'database',
    'default_table',
    'time_field',
    'timezone',
    'text_fields',
    'index_mapping',
    'field_mapping',
    'columns',
    'empty_as_missing',
    'composite_mode',
    'text_match',
    'tables'
  ],
  vector: ['format', 'log_namespace', 'logstash_compat', 'ecs_compatibility']
};
const STAGES = ['guard', 'compile', 'execute', 'replay'];
const STAGE_LABEL = lazy(() => ({
  guard: fr`Garde`,
  compile: fr`Compilation`,
  execute: fr`Exécution`,
  replay: fr`Banc`
}));
const GOOD = ['gardée', 'compilée', 'exécutée', 'confirmée'];
const esc = s => A.esc(String(s === undefined || s === null ? '' : s));
const $ = (sel, root) => (root || document).querySelector(sel);
const shortcuts = () => {
  try {
    return localStorage.getItem('passerelle.aih.keys') !== 'off';
  } catch {
    return true;
  }
};

/* ---------- API du service ---------- */
async function api(path, init) {
  const headers = Object.assign(
    {},
    (init || {}).headers,
    A.AIH.token ? { authorization: `Bearer ${A.AIH.token}` } : {}
  );
  headers['accept-language'] = lang();
  if (init && init.body) headers['content-type'] = 'application/json';
  const r = await fetch(path, Object.assign({}, init, { headers }));
  if (r.status === 401) {
    askToken();
    throw Object.assign(new Error(fr`le service demande un jeton de l’API (portée ai_help)`), { status: 401 });
  }
  return r;
}
async function apiJSON(path, init) {
  const r = await api(path, init);
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || `HTTP ${r.status}`), { status: r.status });
  return j;
}
// SSE lu par fetch (EventSource ne porte pas d’en-tête Authorization)
async function sse(path, init, onEvent) {
  const r = await api(path, init);
  if (!r.ok) {
    const j = await r.json().catch(() => ({}));
    throw new Error(j.error || `HTTP ${r.status}`);
  }
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let i = buf.indexOf('\n\n');
    while (i >= 0) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const type = /^event: (.*)$/m.exec(block);
      const data = /^data: (.*)$/m.exec(block);
      if (type && data) onEvent(type[1], JSON.parse(data[1]));
      i = buf.indexOf('\n\n');
    }
  }
}
function engineConfig() {
  const out = {};
  for (const [sec, keys] of Object.entries(ENGINE_KEYS)) {
    out[sec] = {};
    for (const k of keys) if (A.cfg[sec] && A.cfg[sec][k] !== undefined) out[sec][k] = A.cfg[sec][k];
  }
  return out;
}

/* ---------- État du service ---------- */
async function refreshStatus(force) {
  try {
    ui.status = await apiJSON(`/v1/ai-help/status${force ? '?refresh=1' : ''}`);
    A.AIH.health = ui.status.health;
  } catch (e) {
    A.AIH.health = e.status === 401 ? 'grey' : 'red';
    ui.status = ui.status || { error: e.message };
  }
  document.querySelectorAll('.aih-btn .dot').forEach(d => {
    d.className = `dot ${A.AIH.health}`;
  });
  return ui.status;
}

/* ---------- Contexte d’un bouton ---------- */
function ctxOf(where) {
  if (DOMAIN[where]) {
    const st = A.S[where];
    const f = st.files[st.active] || { text: '', name: '' };
    const options =
      where === 'dsl'
        ? { index: st.index }
        : where === 'logs'
          ? Object.assign({ name: f.name }, st.opts)
          : where === 'ingest'
            ? {
                name:
                  String(f.name)
                    .replace(/^.*[\\/]/, '')
                    .replace(/\.(ya?ml|json|txt)$/i, '') || 'pipeline'
              }
            : {};
    const r = st.res || {};
    return {
      where,
      domain: DOMAIN[where],
      input: f.text,
      options,
      holes: r.holes || [],
      unrec: !!r.error,
      root: A.benchRoot(where)
    };
  }
  if (where.startsWith('tool:')) {
    const t = where.slice(5);
    const st = A.S.tools;
    const r = st.res || {};
    return {
      where,
      domain: t,
      input: st.texts[t] || '',
      options: t === 'grafana' ? { index: st.opts.index || '' } : {},
      holes: r.holes || [],
      unrec: !!r.error,
      root: $('#tools-bench')
    };
  }
  const st = A.S.kibana;
  return {
    where,
    domain: 'kibana',
    input: st.files.map(f => f.text).join('\n'),
    options: {},
    holes: (st.inv && st.inv.holes) || [],
    unrec: false,
    root: $('#kb'),
    list: true
  };
}

/* ---------- Panneau ---------- */
function close() {
  if (!ui.panel) return;
  ui.panel.remove();
  if (ui.scrim) ui.scrim.remove();
  ui.panel = null;
  ui.scrim = null;
  ui.pending = null;
  ui.cards.clear();
}
function say(msg) {
  const l = ui.panel && $('.aih-live', ui.panel);
  if (l) l.textContent = msg;
}
function askToken() {
  // Dans le panneau, ou sur la page Configuration (« Tester la connexion »)
  const host = ui.panel ? $('.aih-head', ui.panel) : $('#cfg-aih .aih-testrow');
  if (!host || $('.aih-token', host)) return;
  // Le jeton donné, la demande reprend : rouvrir le panneau, ou rejouer le test de connexion
  ui.pending = ui.panel ? ui.pending || (() => ui.btn && open(ui.btn)) : testConnection;
  host.insertAdjacentHTML(
    'beforeend',
    `<form class="aih-token"><input type="password" autocomplete="off" placeholder="${fr`Jeton de l’API Passerelle (portée ai_help)`}" aria-label="${fr`Jeton de l’API`}"><button class="btn" type="submit">${fr`Valider`}</button></form>`
  );
  const form = $('.aih-token', host);
  $('input', form).focus();
  form.addEventListener('submit', e => {
    e.preventDefault();
    A.AIH.token = $('input', form).value.trim();
    form.remove();
    const again = ui.pending;
    ui.pending = null;
    refreshStatus().then(() => {
      header();
      if (again) again();
    });
  });
}
function header() {
  const s = ui.status || {};
  const p = s.profile || {};
  const sub = $('.aih-sub', ui.panel);
  if (!sub) return;
  sub.innerHTML = s.error
    ? `<span class="dot" style="background:var(--err)"></span>${esc(s.error)}`
    : !s.enabled
      ? `<span class="dot" style="background:var(--ink-3)"></span>${fr`AI help est désactivé dans la configuration du service`}`
      : `<code>${esc(p.model)}</code> · ${esc(p.host)}${p.local ? fr` · modèle local (tests)` : ''} <span class="dot" style="background:var(${s.health === 'red' ? '--err' : s.health === 'amber' ? '--warn' : s.health === 'grey' ? '--ink-3' : '--ok'})"></span>`;
}
function shell(ctx) {
  close();
  const mobile = matchMedia('(max-width: 720px)').matches;
  const el = document.createElement('aside');
  el.className = mobile ? 'aih-sheet' : 'aih-drawer';
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', 'AI help');
  el.tabIndex = -1;
  el.innerHTML = `<div class="aih-head"><div class="aih-title"><b>✦</b> AI help</div><div class="aih-sub"></div><button class="aih-close" type="button" aria-label="${fr`Fermer AI help`}">×</button></div><div class="aih-body"></div><div class="aih-foot"><span>${fr`Envoyé : le fragment masqué et les colonnes de la table. Jamais vos données ni votre configuration.`}</span><button class="btn" type="button" data-a="export" ${accepted.size ? '' : 'hidden'}>${fr`Exporter ai-help/`}</button><label><input type="checkbox" data-role="keys" ${shortcuts() ? 'checked' : ''}> ${fr`raccourcis`}</label></div><div class="aih-live" aria-live="polite"></div>`;
  if (mobile) {
    ui.scrim = document.createElement('div');
    ui.scrim.className = 'aih-scrim';
    ui.scrim.addEventListener('click', close);
    document.body.append(ui.scrim, el);
  } else (ctx.root.querySelector('.pane-out') || ctx.root).append(el);
  ui.panel = el;
  ui.ctx = ctx;
  header();
  el.addEventListener('click', onClick);
  el.addEventListener('keydown', onKey);
  $('[data-role="keys"]', el).addEventListener('change', e => {
    try {
      localStorage.setItem('passerelle.aih.keys', e.target.checked ? 'on' : 'off');
    } catch {
      /* stockage indisponible */
    }
  });
  el.focus();
}

/* ---------- Cartes ---------- */
const code = v => (typeof v === 'string' ? v : JSON.stringify(v, null, 2));
function card(h) {
  const proposable = h.assist === 'model' || h.assist === 'rules';
  const label = h.slot === 'input.fix' ? fr`Entrée corrigée` : aihSlotLabel(h);
  return `<article class="aih-card" data-h="${esc(h.id)}" tabindex="0">
  <div class="aih-card-head"><span class="aih-kind">${esc(tr(h.kind))}</span><span>${esc(label)}</span><span class="aih-hid">${esc(h.id)}</span></div>
  <div class="aih-label">Source</div><pre class="aih-code">${esc(code(h.source)).slice(0, 4000)}</pre>
  <div data-role="tries"></div>
  ${
    proposable
      ? `<div class="aih-label">${fr`Proposition`} <span class="st na" data-role="state">${fr`à proposer`}</span></div><pre class="aih-code ghost" data-role="prop">${esc(h.assist === 'rules' ? fr`Les règles de Passerelle savent lire ce filtre : aucune demande au modèle.` : fr`Aucune proposition pour l’instant.`)}</pre>
  <div class="aih-param" data-role="params" hidden></div>
  <ol class="ladder" data-role="ladder">${STAGES.map((s, i) => `<li class="na" data-step="${s}"><i>${i + 1}</i>${STAGE_LABEL[s]}<small></small></li>`).join('')}</ol>
  <p class="aih-why" data-role="why" hidden></p>
  <div class="aih-hyp" data-role="hyp" hidden>${fr`<b>Hypothèses du modèle</b>`}<ul></ul></div>`
      : `<p class="aih-note">${h.assist === 'none' ? fr`Rien à proposer : c’est l’entrée qui est à corriger.` : fr`Explication seulement : la traduction demande une décision humaine.`} ${esc(h.reason)}</p>`
  }
  <div class="aih-explain" data-role="explain" hidden></div>
  <div class="aih-actions">${
    proposable
      ? `<button class="btn primary" type="button" data-a="propose">${fr`Proposer`}</button><button class="btn primary" type="button" data-a="accept" disabled hidden>${fr`Accepter`} <kbd>⏎</kbd></button><button class="btn" type="button" data-a="again" hidden>${fr`Autre proposition`} <kbd>R</kbd></button><button class="btn" type="button" data-a="edit" hidden>${fr`Modifier <kbd>E</kbd>`}</button><button class="btn" type="button" data-a="drop">${fr`Écarter`}</button>`
      : ''
  }<button class="btn" type="button" data-a="explain">${fr`Expliquer`}</button></div>
  <div class="aih-meta"><span data-role="meta"></span><a data-a="preview">${fr`Voir ce qui part`}</a></div>
  <pre class="aih-code" data-role="preview" hidden></pre>
</article>`;
}
// txt : un état du service (gardée, refusée…), une valeur, traduit ici
function setState(c, txt, cls) {
  const el = $('[data-role="state"]', c);
  if (el) {
    el.textContent = tr(txt);
    el.className = `st ${cls}`;
  }
}
function ladder(c, step, status, detail) {
  const li = $(`[data-step="${step}"]`, c);
  if (!li) return;
  li.className = status === 'ok' ? 'ok' : status === 'err' ? 'err' : status === 'run' ? 'run' : 'na';
  $('small', li).textContent = status === 'skip' ? fr`non jouée` : status === 'err' ? fr`refusée` : '';
  li.title = detail || '';
}
function resetCard(c) {
  $('[data-role="tries"]', c).innerHTML = '';
  const we = $('[data-role="why"]', c);
  if (we) we.hidden = true;
  STAGES.forEach(s => ladder(c, s, 'na'));
  const p = $('[data-role="prop"]', c);
  p.className = 'aih-code ghost';
  p.textContent = '';
  $('[data-role="hyp"]', c).hidden = true;
  $('[data-role="params"]', c).hidden = true;
  $('[data-a="accept"]', c).disabled = true;
}

/* ---------- Vues du panneau ---------- */
function renderCards(holes) {
  const body = $('.aih-body', ui.panel);
  body.innerHTML = holes.map(card).join('') || `<p class="aih-note">${fr`Aucun blocage dans cette traduction.`}</p>`;
  ui.cards.clear();
  for (const h of holes)
    ui.cards.set(h.id, { hole: h, el: $(`[data-h="${CSS_ESC(h.id)}"]`, body), proposal: null, tries: 0 });
  for (const h of holes) if (accepted.has(h.fingerprint)) markAccepted(ui.cards.get(h.id), accepted.get(h.fingerprint));
}
const CSS_ESC = s => String(s).replace(/["\\]/g, '\\$&');
// Kibana : un trou partagé ne se traite qu’une fois ; la liste se trie par nombre d’objets débloqués
function renderList() {
  const holes = ui.ctx.holes;
  const objects = new Set(holes.flatMap(h => h.objects || []));
  const sendable = holes.filter(h => h.assist === 'model' && !accepted.has(h.fingerprint));
  const st = h =>
    accepted.has(h.fingerprint)
      ? 'acceptée'
      : (ui.cards.get(h.id) || {}).state || (h.assist === 'model' ? fr`à proposer` : fr`explication seulement`);
  const keep = h =>
    ui.filter === 'all' ||
    (ui.filter === 'todo' && h.assist === 'model' && !accepted.has(h.fingerprint)) ||
    (ui.filter === 'review' && GOOD.includes(st(h)) && !accepted.has(h.fingerprint)) ||
    (ui.filter === 'done' && accepted.has(h.fingerprint));
  const body = $('.aih-body', ui.panel);
  body.innerHTML = `<div class="aih-sum"><span>${fr`<b>${holes.length}</b>blocage${holes.length > 1 ? 's' : ''}`}</span><span>${fr`<b>${objects.size}</b>objet${objects.size > 1 ? 's' : ''} bloqué${objects.size > 1 ? 's' : ''}`}</span></div>
  <div class="aih-bigbtn"><button class="btn primary" type="button" data-a="all" ${sendable.length ? '' : 'disabled'}>${fr`<b>✦</b> Tout proposer`}</button><small>${fr`${sendable.length} envoyable${sendable.length > 1 ? 's' : ''} · ≈ ${sendable.length * 700} jetons`}</small></div>
  <div class="aih-seg" role="group" aria-label="${fr`Filtrer les blocages`}">${[
    ['all', fr`Tous`],
    ['todo', fr`À proposer`],
    ['review', fr`À relire`],
    ['done', fr`Acceptés`]
  ]
    .map(
      ([k, l]) =>
        `<button type="button" data-filter="${k}" class="${ui.filter === k ? 'on' : ''}" aria-pressed="${ui.filter === k}">${l}</button>`
    )
    .join('')}</div>
  ${holes
    .filter(keep)
    .map(h => {
      const s = st(h);
      const cls =
        s === 'acceptée' || GOOD.includes(s) ? 'ok' : /cours|proposée/.test(s) ? 'run' : s === 'refusée' ? 'err' : 'na';
      return `<button type="button" class="aih-row${h.assist === 'model' || h.assist === 'rules' ? '' : ' muted'}" data-open="${esc(h.id)}"><span class="t">${esc(h.title || h.kind)}</span><span class="d">${fr`${esc(aihSlotLabel(h))} · ${(h.objects || []).length} objet${(h.objects || []).length > 1 ? 's' : ''}`}</span><span class="r"><span class="st ${cls}">${esc(tr(s))}</span></span></button>`;
    })
    .join('')}`;
}
function openDetail(id) {
  ui.detail = id;
  const h = ui.ctx.holes.find(x => x.id === id);
  renderCards([h]);
  $('.aih-body', ui.panel).insertAdjacentHTML(
    'afterbegin',
    `<button class="aih-back" type="button" data-a="back">${fr`← Tous les blocages`}</button>`
  );
}

/* ---------- Ouvrir ---------- */
async function open(b) {
  if (b.dataset.act === 'aih-test') return testConnection();
  const ctx = ctxOf(b.dataset.aih);
  ui.btn = b;
  shell(ctx);
  if (!ui.status || ui.status.error) await refreshStatus();
  header();
  if (ctx.unrec && !ctx.holes.length) {
    // Entrée non reconnue : le service la relit, et rend un trou input.fix (corriger) que l’on peut aussi expliquer
    ctx.holes = [
      {
        id: 'h1',
        kind: 'entrée illisible',
        slot: 'input.fix',
        assist: 'model',
        source: ctx.input.slice(0, 4000),
        reason: fr`verdict « non reconnue »`,
        fingerprint: `input:${ctx.input.length}`,
        context: {}
      }
    ];
  }
  if (ctx.list) renderList();
  else renderCards(ctx.holes);
  const s = ui.status || {};
  if (!s.enabled || !s.configured) {
    $('.aih-body', ui.panel).insertAdjacentHTML(
      'afterbegin',
      `<p class="aih-note err">${fr`${s.error ? esc(s.error) : !s.enabled ? fr`AI help est désactivé dans la configuration du service (ai_help.enabled).` : fr`Configuration du service refusée : ${esc((s.errors || [])[0])}`} La section « AI help » des Réglages exporte la configuration à donner au service.`}</p>`
    );
    return;
  }
  // Avant le premier envoi de la session : ce qui part, masqué, sans rien envoyer. Log vers Vector : les lignes de
  // journal ne partent qu’avec l’accord explicite de l’utilisateur, demandé à chaque fois
  if ((!ui.previewSeen || (ctx.domain === 'logs' && !ui.consent)) && !ctx.list) {
    const first = ctx.holes.find(h => h.assist === 'model');
    if (first) await preview(ui.cards.get(first.id), true);
    return;
  }
  if (s.settings && s.settings.auto !== 'never' && !ctx.list) proposeAll();
}
function proposable() {
  return [...ui.cards.values()].filter(
    c => (c.hole.assist === 'model' || c.hole.assist === 'rules') && !accepted.has(c.hole.fingerprint) && !c.dropped
  );
}
function proposeAll() {
  const list = proposable();
  if (list.length) run(list);
}

/* ---------- Un travail ---------- */
async function run(cards, vary) {
  ui.previewSeen = true;
  const ctx = ui.ctx;
  for (const c of cards) {
    resetCard(c.el);
    setState(c.el, 'en cours · demande', 'run');
    $('[data-a="propose"]', c.el).hidden = true;
    c.state = 'en cours';
    c.text = '';
  }
  const body = {
    domain: ctx.domain,
    input: ctx.input,
    options: ctx.options,
    engine_config: engineConfig(),
    holes: cards.map(c => c.hole.id)
  };
  if (vary) body.vary = vary;
  if (ctx.domain === 'logs' && ui.consent) body.consent = 'lignes';
  try {
    const j = await apiJSON('/v1/ai-help/jobs', { method: 'POST', body: JSON.stringify(body) });
    say(fr`Demande envoyée au modèle`);
    await sse(`/v1/ai-help/jobs/${j.job.id}/events`, {}, (type, d) => onEvent(type, d));
  } catch (e) {
    if (e.status === 401) ui.pending = () => run(cards, vary);
    for (const c of cards) {
      setState(c.el, 'indisponible', 'err');
      $('[data-role="tries"]', c.el).innerHTML =
        `<div class="aih-try"><b>Service</b><span>${esc(e.message)}</span></div>`;
      $('[data-a="propose"]', c.el).hidden = false;
    }
  }
  if (ui.ctx && ui.ctx.list && !ui.detail) renderList();
}
function onEvent(type, d) {
  const c = ui.cards.get(d.hole);
  if (!c && type !== 'done') return;
  if (type === 'stage') {
    const cls = GOOD.includes(d.stage) ? 'ok' : 'run';
    setState(c.el, d.stage === 'demande' ? 'en cours · demande' : d.stage, cls);
    c.state = d.stage;
  } else if (type === 'token') {
    c.text += d.text;
    const p = $('[data-role="prop"]', c.el);
    p.textContent = c.text.slice(-1200);
  } else if (type === 'check') {
    if (STAGES.includes(d.step)) ladder(c.el, d.step, d.status, d.detail);
    if (d.status === 'err') {
      c.tries++;
      $('[data-role="tries"]', c.el).insertAdjacentHTML(
        'beforeend',
        `<div class="aih-try">${fr`<b>Essai ${d.attempt || c.tries} refusé</b>`}<span>${fr`${esc(STAGE_LABEL[d.step] || d.step)} : <code>${esc(d.detail)}</code>${d.attempt ? fr` — rendu au modèle` : ''}`}</span></div>`
      );
    }
  } else if (type === 'result') {
    showResult(c, d.status, d.proposal, d.why);
  }
}
function showResult(c, status, prop, why) {
  c.state = status;
  c.proposal = prop || null;
  const good = GOOD.includes(status);
  setState(c.el, status, good ? 'ok' : status === 'refusée' ? 'err' : 'warn');
  const p = $('[data-role="prop"]', c.el);
  p.className = `aih-code ${good ? 'prop' : 'ghost'}`;
  p.textContent = prop ? prop.code : why || status;
  if (prop) {
    const vals = Object.entries(prop.values || {});
    const pe = $('[data-role="params"]', c.el);
    pe.hidden = !vals.length;
    pe.innerHTML =
      vals.map(([k, v]) => `<code>${esc(k)}</code> = <code>${esc(JSON.stringify(v))}</code>`).join(', ') +
      (vals.length ? fr` : masqué à l’envoi, remis après contrôle` : '');
    const hy = $('[data-role="hyp"]', c.el);
    hy.hidden = !(prop.assumptions || []).length;
    $('ul', hy).innerHTML = (prop.assumptions || []).map(a => `<li>${esc(a)}</li>`).join('');
    for (const s of STAGES)
      if (prop.evidence && prop.evidence[s]) ladder(c.el, s, prop.evidence[s].status, prop.evidence[s].detail);
    // Pourquoi une marche n’a pas été jouée : une ligne sous l’échelle, chaque raison une fois
    const why = [
      ...new Set(
        STAGES.map(s => prop.evidence && prop.evidence[s])
          .filter(e => e && e.status === 'skip' && e.detail)
          .map(e => e.detail)
      )
    ];
    const we = $('[data-role="why"]', c.el);
    we.hidden = !why.length;
    we.textContent = why.length ? fr`Non jouée : ${why.join(fr` ; `)}` : '';
    const o = prop.origin || {};
    $('[data-role="meta"]', c.el).textContent =
      fr`${c.tries + 1} essai${c.tries ? 's' : ''} · ${o.source === 'règles' ? fr`règles de Passerelle` : o.source === 'utilisateur' ? fr`modifiée à la main` : `${o.model || ''}`} ·`;
  }
  const acc = $('[data-a="accept"]', c.el);
  acc.hidden = false;
  acc.disabled = !good;
  $('[data-a="again"]', c.el).hidden =
    c.hole.assist === 'rules' && !!prop && prop.origin && prop.origin.source === 'règles';
  $('[data-a="edit"]', c.el).hidden = !prop;
  $('[data-a="propose"]', c.el).hidden = true;
  say(fr`${c.hole.id} : ${status}`);
}

/* ---------- Actions ---------- */
async function preview(c, gate) {
  const pre = $('[data-role="preview"]', c.el);
  pre.hidden = false;
  pre.textContent = fr`Préparation de la demande masquée…`;
  try {
    const ctx = ui.ctx;
    const j = await apiJSON('/v1/ai-help/preview', {
      method: 'POST',
      body: JSON.stringify({
        domain: ctx.domain,
        input: ctx.input,
        options: ctx.options,
        engine_config: engineConfig(),
        hole: c.hole.id
      })
    });
    const r = j.requests[0];
    pre.textContent = r
      ? fr`${r.bytes} octets, valeurs ${j.literals === 'mask' ? fr`masquées` : fr`telles quelles`} (${r.parameters.join(', ') || fr`aucune`})\n\n${r.messages.map(m => `[${m.role}]\n${m.content}`).join('\n\n')}`
      : fr`Rien ne part pour ce trou.`;
    if (gate) {
      const logs = ui.ctx.domain === 'logs';
      $('.aih-body', ui.panel).insertAdjacentHTML(
        'afterbegin',
        `<div class="aih-note" data-role="gate">${logs ? `${fr`Log vers Vector : les lignes non reconnues partiraient vers le modèle, masquées (adresses, courriels, secrets remplacés).`} <label><input type="checkbox" data-role="consent"> ${fr`J’accepte de les envoyer`}</label> ` : fr`Premier envoi de la session : voici ce qui partirait vers le modèle (« Voir ce qui part »). `}<button class="btn primary" type="button" data-a="send"${logs ? ' disabled' : ''}>${fr`Envoyer au modèle`}</button></div>`
      );
      const box = $('[data-role="consent"]', ui.panel);
      if (box)
        box.addEventListener('change', () => {
          $('[data-a="send"]', ui.panel).disabled = !box.checked;
        });
    }
  } catch (e) {
    if (e.status === 401) ui.pending = () => preview(c, gate);
    pre.textContent = fr`Aperçu indisponible : ${e.message}`;
  }
}
function markAccepted(c, a) {
  c.accepted = true;
  const ex = ui.panel && $('[data-a="export"]', ui.panel);
  if (ex) ex.hidden = false;
  setState(c.el, fr`acceptée · ${tr(a.status)}`, 'ok');
  const acc = $('[data-a="accept"]', c.el);
  if (acc) {
    acc.hidden = false;
    acc.disabled = true;
    acc.textContent = fr`Acceptée`;
  }
}
function accept(c) {
  if (!c || !c.proposal || !GOOD.includes(c.state)) return;
  const h = c.hole;
  const ctx = ui.ctx;
  if (h.slot === 'input.fix') {
    // L’entrée corrigée remplace celle de l’éditeur : c’est le moteur qui la traduit ensuite, jamais le modèle
    const st = A.S[ctx.where];
    if (st && st.ed) {
      st.files[st.active].text = c.proposal.code;
      st.ed.value = c.proposal.code;
      A.run(ctx.where);
    }
    close();
    return;
  }
  // L’acceptation est celle que la CLI rejoue (ai-help/) : même application, mêmes valeurs, garde comprise
  const st = A.S[ctx.where];
  const file = st && st.files ? st.files[st.active] : null;
  const a = {
    status: c.state,
    code: c.proposal.code,
    acceptance: aihAcceptance(Object.assign({ domain: ctx.domain }, h), c.proposal, {
      source: file && file.name && !file.example ? file.name : '',
      state: c.state,
      at: new Date().toISOString()
    })
  };
  accepted.set(h.fingerprint, a);
  markAccepted(c, a);
  if (DOMAIN[ctx.where]) A.run(ctx.where);
  else {
    for (const x of ctx.holes) if (x.fingerprint === h.fingerprint) x.accepted = a.status;
    if (ctx.where === 'kibana') kibanaApply(h, a);
    if (ctx.where.startsWith('tool:')) A.renderTools();
    else A.renderKbOut($('#kb'));
  }
  say(fr`${h.id} accepté`);
  if (ctx.list && ui.detail) {
    ui.detail = null;
    renderList();
  }
}
// Kibana : la proposition s’applique au SQL de chaque requête où le trou figure
function kibanaApply(h, a) {
  const inv = A.S.kibana.inv;
  if (!inv) return;
  // Le moteur applique à chaque requête où le trou figure, ou ajoute l’instruction à l’objet (ES|QL, EQL), et met à
  // jour les verdicts : la même application que la CLI (--ai-help)
  aihFill(inv, [a.acceptance]);
}
async function edit(c) {
  const p = $('[data-role="prop"]', c.el);
  if (p.tagName === 'TEXTAREA') return check(c, p.value);
  const ta = document.createElement('textarea');
  ta.className = 'aih-code';
  ta.dataset.role = 'prop';
  ta.value = c.proposal ? c.proposal.code : '';
  ta.setAttribute('aria-label', fr`Modifier la proposition`);
  p.replaceWith(ta);
  ta.focus();
  const btn = $('[data-a="edit"]', c.el);
  btn.innerHTML = `${fr`Relancer les épreuves <kbd>E</kbd>`}`;
}
// Modifier : garde et compilation relancées sur le code de l’utilisateur, sans appeler le modèle
async function check(c, codeText) {
  setState(c.el, fr`en cours · épreuves`, 'run');
  try {
    const ctx = ui.ctx;
    const r = await apiJSON('/v1/ai-help/check', {
      method: 'POST',
      body: JSON.stringify({
        domain: ctx.domain,
        input: ctx.input,
        options: ctx.options,
        engine_config: engineConfig(),
        hole: c.hole.id,
        code: codeText
      })
    });
    for (const k of r.checks || []) if (STAGES.includes(k.step)) ladder(c.el, k.step, k.status, k.detail);
    const ta = $('[data-role="prop"]', c.el);
    const pre = document.createElement('pre');
    pre.dataset.role = 'prop';
    ta.replaceWith(pre);
    $('[data-a="edit"]', c.el).innerHTML = `${fr`Modifier <kbd>E</kbd>`}`;
    showResult(
      c,
      r.status,
      r.proposal || { code: codeText, evidence: {}, assumptions: [], origin: { source: 'utilisateur' } },
      r.why
    );
    if (!GOOD.includes(r.status))
      $('[data-role="tries"]', c.el).insertAdjacentHTML(
        'beforeend',
        `<div class="aih-try">${fr`<b>Modification refusée</b>`}<span><code>${esc(r.why)}</code></span></div>`
      );
  } catch (e) {
    if (e.status === 401) ui.pending = () => check(c, codeText);
    setState(c.el, 'indisponible', 'err');
  }
}
async function explain(c) {
  const box = $('[data-role="explain"]', c.el);
  box.hidden = false;
  box.textContent = '';
  const ctx = ui.ctx;
  try {
    await sse(
      '/v1/ai-help/explain',
      {
        method: 'POST',
        body: JSON.stringify({
          domain: ctx.domain,
          input: ctx.input,
          options: ctx.options,
          engine_config: engineConfig(),
          hole: c.hole.id,
          consent: ctx.domain === 'logs' && ui.consent ? 'lignes' : undefined
        })
      },
      (type, d) => {
        if (type === 'token') box.textContent += d.text;
        if (type === 'error') box.textContent = fr`Explication indisponible : ${d.error}`;
      }
    );
  } catch (e) {
    if (e.status === 401) ui.pending = () => explain(c);
    box.textContent = fr`Explication indisponible : ${e.message}`;
  }
}
function onClick(e) {
  const t = e.target.closest('[data-a],[data-filter],[data-open],.aih-close');
  if (!t) return;
  if (t.classList.contains('aih-close')) return close();
  if (t.dataset.filter) {
    ui.filter = t.dataset.filter;
    return renderList();
  }
  if (t.dataset.open) return openDetail(t.dataset.open);
  const a = t.dataset.a;
  if (a === 'export') return exportAccepted();
  if (a === 'all') {
    ui.detail = null;
    renderCards(ui.ctx.holes);
    return proposeAll();
  }
  if (a === 'back') {
    ui.detail = null;
    return renderList();
  }
  if (a === 'send') {
    const g = $('[data-role="gate"]', ui.panel);
    const box = g && $('[data-role="consent"]', g);
    if (box && !box.checked) return;
    if (box) ui.consent = true;
    if (g) g.remove();
    // L’aperçu a servi : il se replie, « Voir ce qui part » le rouvre
    ui.panel.querySelectorAll('[data-role="preview"]').forEach(x => {
      x.hidden = true;
    });
    return proposeAll();
  }
  const el = t.closest('.aih-card');
  const c = el && ui.cards.get(el.dataset.h);
  if (!c) return;
  if (a === 'propose') run([c]);
  else if (a === 'accept') accept(c);
  else if (a === 'again') run([c], (c.vary = (c.vary || 0) + 1));
  else if (a === 'edit') edit(c);
  else if (a === 'drop') {
    c.dropped = true;
    el.classList.add('dropped');
    say(fr`${c.hole.id} écarté`);
  } else if (a === 'explain') explain(c);
  else if (a === 'preview') {
    e.preventDefault();
    const pre = $('[data-role="preview"]', el);
    if (!pre.hidden) pre.hidden = true;
    else preview(c, false);
  }
}
function onKey(e) {
  if (e.key === 'Escape') return close();
  if (!shortcuts() || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
  const el = e.target.closest('.aih-card') || $('.aih-card', ui.panel);
  const c = el && ui.cards.get(el.dataset.h);
  if (!c) return;
  if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') {
    e.preventDefault();
    accept(c);
  } else if (e.key === 'r' || e.key === 'R') run([c], (c.vary = (c.vary || 0) + 1));
  else if ((e.key === 'e' || e.key === 'E') && c.proposal) {
    e.preventDefault();
    edit(c);
  }
}

/* ---------- Les propositions acceptées, réappliquées à chaque traduction ---------- */
function patch(kind, r) {
  if (!r || !r.holes || !r.holes.length || !accepted.size) return r;
  // Le moteur applique les acceptations comme la CLI (--ai-help) : la garde est rejouée, les valeurs reviennent de
  // l’entrée, et une proposition n’est jamais une traduction (au mieux « à vérifier »)
  aihFill(r, [...accepted.values()].map(a => a.acceptance).filter(Boolean));
  return r;
}

// Export : le dossier ai-help/ d’un dépôt, que la CLI et la CI rejouent sans modèle (passerelle … --ai-help ai-help/)
function exportAccepted() {
  const list = [...accepted.values()].map(a => a.acceptance).filter(Boolean);
  if (!list.length) return say(fr`aucune proposition acceptée à exporter`);
  const files = list.map(x => ({ name: `ai-help/${aihAcceptancePath(x)}`, content: aihAcceptanceYAML(x) }));
  files.push({
    name: 'ai-help/LISEZMOI.md',
    content: fr`# Propositions AI help acceptées\n\nPasserelle les rejoue sans modèle, garde comprise :\n\n    passerelle dsl2sql requetes/ --ai-help ai-help/ --fail-on stale\n    passerelle ai-help check ai-help/ --fail-on stale\n\nChaque fichier désigne sa source (hole.source) : ${list.some(x => !x.hole.source) ? fr`renseignez-la quand elle est vide (le chemin de l’entrée dans le dépôt), pour que check signale une source modifiée. ` : ''}Une source modifiée rend la proposition périmée.\n`
  });
  A.save('ai-help.zip', A.zip(files));
  say(fr`${list.length} acceptation${list.length > 1 ? 's' : ''} exportée${list.length > 1 ? 's' : ''}`);
}

/* ---------- Page Configuration : « Tester la connexion » ---------- */
async function testConnection() {
  const box = $('[data-role="aih-diag"]');
  if (!box) return;
  box.hidden = false;
  box.textContent = fr`Diagnostic en cours…`;
  const h2 = $('#cfg-aih h2');
  try {
    const s = await apiJSON('/v1/ai-help/status?refresh=1');
    ui.status = s;
    A.AIH.health = s.health;
    const mark = { ok: '✓', warn: '!', err: '✗', skip: '·' };
    const d = s.doctor;
    box.textContent = !s.enabled
      ? fr`AI help est désactivé dans la configuration du service.`
      : !s.configured
        ? fr`Configuration du service refusée :\n${s.errors.join('\n')}`
        : d
          ? d.steps.map(x => `${mark[x.status]} ${x.label.padEnd(13)} ${x.detail}`).join('\n')
          : fr`Diagnostic indisponible.`;
    const host = v => {
      try {
        return new URL(v).host;
      } catch {
        return v || '—';
      }
    };
    const mine = `${host(A.cfg.ai_help.endpoint)}, ${A.cfg.ai_help.model || '—'}`;
    const theirs = `${s.profile ? s.profile.host : '—'}, ${s.profile ? s.profile.model : '—'}`;
    $('[data-role="aih-said"]').textContent =
      theirs === mine
        ? fr`Le service utilise : ${theirs}.`
        : fr`Le service utilise : ${theirs}. Cette page exporte : ${mine}.`;
    if (h2) {
      const ok = s.enabled && s.configured && d && d.worst !== 'err';
      h2.querySelector('.aih-badge')?.remove();
      h2.insertAdjacentHTML(
        'beforeend',
        `<span class="aih-badge${ok ? '' : ' err'}">● ${ok ? fr`service joignable` : fr`service injoignable`}</span>`
      );
    }
  } catch (e) {
    box.textContent =
      e.status === 401
        ? fr`Le service demande un jeton de l’API (portée ai_help) : saisissez-le ci-dessus.`
        : fr`✗ Service injoignable : ${e.message}`;
  }
}

function init(app) {
  A = app;
  setLang(A.lang);
  const st = document.createElement('style');
  st.textContent = CSS;
  document.head.append(st);
  refreshStatus();
}

window.PasserelleAIH = { init, open, patch, close, setLang };
