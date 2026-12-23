#!/usr/bin/env node
/*
 * GIF d’AI help pour docs/AI-HELP.md (docs/assets/ai-help-light.gif et ai-help-dark.gif), sans numéro de version.
 *
 * Le service (passerelle serve) sert la page ; le modèle est scripté (tests/aihelp/fake-model.mjs, sur la boucle
 * locale), pour que la démonstration soit reproductible et ne dépende d’aucun service tiers. Une requête avec
 * more_like_this bloque ; AI help montre ce qui part, propose, Passerelle juge, on accepte : « à vérifier ».
 *
 *   npm run build:ui && node scripts/demo-ai-help.mjs [--lang fr|en] [--theme light|dark] [--out docs/assets]
 *
 * Il faut ffmpeg, et Playwright (PLAYWRIGHT_FROM, comme tests/ui/run.mjs) ; CHROME_BIN ou PLAYWRIGHT_CHANNEL=chrome
 * désignent un navigateur déjà installé.
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeModel } from '../tests/aihelp/fake-model.mjs';
import { bundleServer } from './bundle.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (name, d) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : d;
};
const OUT = resolve(ROOT, opt('out', 'docs/assets'));
const THEMES = opt('theme') ? [opt('theme')] : ['light', 'dark'];
const EN = opt('lang', 'fr') === 'en';
const say = (french, english) => (EN ? english : french);
const PAGE = join(ROOT, 'dist', 'passerelle.html');
if (!existsSync(PAGE)) {
  console.error('dist/passerelle.html absent : lancez npm run build:ui');
  process.exit(2);
}
let chromium;
try {
  ({ chromium } = createRequire(join(process.env.PLAYWRIGHT_FROM || ROOT, '/'))('playwright'));
} catch (e) {
  console.error('Playwright introuvable (npm install --no-save playwright, ou PLAYWRIGHT_FROM) :', e.message);
  process.exit(2);
}

const QUERY = JSON.stringify(
  {
    size: 50,
    query: {
      bool: {
        filter: [
          { term: { 'service.name': say('paiement', 'payment') } },
          { range: { '@timestamp': { gte: 'now-1h' } } }
        ],
        must: [
          {
            more_like_this: {
              fields: ['message'],
              like: say('délai dépassé vers la banque', 'timed out calling the bank'),
              min_term_freq: 1
            }
          }
        ]
      }
    }
  },
  null,
  2
);
const CURSOR = `(() => {
  const c = document.createElement('div');
  c.id = 'demo-cursor';
  c.style.cssText = 'position:fixed;left:0;top:0;z-index:99999;pointer-events:none';
  c.innerHTML = '<svg width="22" height="22" viewBox="0 0 22 22"><path d="M3 2l14 9-6.2 1.3L7.6 19z" fill="#fff" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/></svg>';
  document.body.appendChild(c);
})()`;

async function serve() {
  const TMP = mkdtempSync(join(tmpdir(), 'passerelle-demo-aih-'));
  const BIN = join(TMP, 'passerelle.cjs');
  await bundleServer({ outfile: BIN });
  const fake = await fakeModel({
    script: () => ({
      content: JSON.stringify({
        status: 'ok',
        code: 'positionCaseInsensitive(message, {p1:String}) > 0',
        assumptions: [
          say(
            'more_like_this est approché par la recherche de la phrase, sans score de similarité',
            'more_like_this is approximated by a search for the phrase, without a similarity score'
          )
        ]
      }),
      delay: 600
    })
  });
  const cfg = join(TMP, 'passerelle.yaml');
  writeFileSync(
    cfg,
    `clickhouse:
  columns: { '@timestamp': 'DateTime64(3)', message: String, 'service.name': 'LowCardinality(String)' }
ai_help:
  enabled: true
  endpoint: ${fake.url}
  model: qwen3-coder-30b
`
  );
  const port = await new Promise(r => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const n = s.address().port;
      s.close(() => r(n));
    });
  });
  const proc = spawn(process.execPath, [BIN, 'serve', '--listen', `127.0.0.1:${port}`], {
    env: { PATH: process.env.PATH, PASSERELLE_UI: PAGE, PASSERELLE_CONFIG: cfg },
    stdio: 'ignore'
  });
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`http://127.0.0.1:${port}/healthz`)).ok) break;
    } catch {
      await new Promise(r => setTimeout(r, 50));
    }
  }
  return {
    url: `http://127.0.0.1:${port}/`,
    close: async () => {
      proc.kill();
      await fake.close();
      rmSync(TMP, { recursive: true, force: true });
    }
  };
}

async function record(theme, url) {
  const launch = process.env.CHROME_BIN
    ? { executablePath: process.env.CHROME_BIN, args: ['--no-sandbox'] }
    : process.env.PLAYWRIGHT_CHANNEL
      ? { channel: process.env.PLAYWRIGHT_CHANNEL }
      : {};
  const browser = await chromium.launch(launch);
  const page = await browser.newPage({
    locale: say('fr-FR', 'en-US'),
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1
  });
  await page.addInitScript(t => {
    localStorage.clear();
    localStorage.setItem('passerelle:theme', JSON.stringify(t));
  }, theme);
  await page.goto(url);
  await page.addStyleTag({ content: '.version { visibility: hidden }' });
  await page.evaluate(CURSOR);
  const frames = [];
  let at = { x: 900, y: 140 };
  const shot = async ms => frames.push({ png: await page.screenshot({ type: 'png' }), ms });
  const pointer = (x, y) =>
    page.evaluate(
      ([x, y]) => {
        document.getElementById('demo-cursor').style.transform = `translate(${x}px, ${y}px)`;
      },
      [x, y]
    );
  const move = async (x, y, steps = 6) => {
    const from = at;
    for (let i = 1; i <= steps; i++) {
      const k = i / steps;
      const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      await pointer(from.x + (x - from.x) * e, from.y + (y - from.y) * e);
      await shot(40);
    }
    at = { x, y };
  };
  const click = async (sel, hold) => {
    const b = await page.locator(sel).first().boundingBox();
    await move(b.x + b.width / 2, b.y + b.height / 2);
    await page.locator(sel).first().click();
    await page.waitForTimeout(250);
    if (hold) await shot(hold);
  };
  await page.click('[data-view="dsl"]');
  await page.locator('#view-dsl [data-act="clear"]').first().click();
  await page.fill('#view-dsl textarea', QUERY);
  await page.waitForTimeout(700);
  await pointer(at.x, at.y);
  await shot(1800);
  // Le blocage : « ✦ AI help · 1 » ; avant le premier envoi, ce qui partirait, masqué
  await click('#view-dsl .aih-btn');
  await page.waitForSelector('.aih-drawer [data-role="gate"]');
  await page.waitForTimeout(300);
  await shot(2600);
  await click('.aih-drawer [data-a="send"]');
  await page.waitForFunction(() =>
    /gardée|compilée|exécutée|guarded|compiled|executed/.test(
      document.querySelector('.aih-drawer [data-role="state"]')?.textContent || ''
    )
  );
  await page.waitForTimeout(300);
  await shot(3200);
  // Acceptée : la ligne passe au vert, la traduction reste « à vérifier »
  await click('.aih-drawer [data-a="accept"]', 1600);
  await click('.aih-drawer .aih-close');
  await page.waitForTimeout(300);
  await shot(3200);
  await browser.close();
  return frames;
}

function gif(frames, file) {
  const dir = mkdtempSync(join(tmpdir(), 'passerelle-demo-'));
  try {
    const list = [];
    frames.forEach((f, i) => {
      const p = join(dir, `${String(i).padStart(4, '0')}.png`);
      writeFileSync(p, f.png);
      list.push(`file '${p}'`, `duration ${(f.ms / 1000).toFixed(3)}`);
    });
    list.push(`file '${join(dir, `${String(frames.length - 1).padStart(4, '0')}.png`)}'`);
    writeFileSync(join(dir, 'images.txt'), list.join('\n') + '\n');
    execFileSync(
      'ffmpeg',
      [
        '-v',
        'error',
        '-y',
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        join(dir, 'images.txt'),
        '-filter_complex',
        '[0:v]split[a][b];[a]palettegen=max_colors=128:stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle',
        '-vsync',
        'vfr',
        '-loop',
        '0',
        file
      ],
      { stdio: 'inherit' }
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

mkdirSync(OUT, { recursive: true });
const svc = await serve();
try {
  for (const theme of THEMES) {
    const frames = await record(theme, svc.url);
    const file = join(OUT, `ai-help${EN ? '-en' : ''}-${theme}.gif`);
    gif(frames, file);
    console.log(`${file} : ${frames.length} images, ${(frames.reduce((n, f) => n + f.ms, 0) / 1000).toFixed(1)} s`);
  }
} finally {
  await svc.close();
}
