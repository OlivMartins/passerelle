/*
 * Faux service de modèle pour les tests d’AI help : HTTPS (autorité de test générée par openssl) ou http sur la boucle
 * locale, protocoles openai (/v1/models, /v1/chat/completions) et ollama (/api/tags, /api/chat), réponses en flux
 * (SSE, NDJSON) ou d’un bloc. Chaque demande reçue est gardée (seen) ; un scénario décide de la réponse.
 *
 *   const fake = await fakeModel({ tls: certs, token: 'jeton', script: (req, body, n) => ({ content: '…' }) });
 *   fake.url, fake.seen, fake.close()
 *
 * Réponse d’un scénario : { status, headers, raw, json, content, usage, delay, hang, ctype, chunks }.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { join } from 'node:path';

// Autorité de test et certificat du serveur (localhost, 127.0.0.1) ; un second certificat autosigné « inconnu »
export function makeCerts(dir) {
  const run = args => execFileSync('openssl', args, { cwd: dir, stdio: 'pipe' });
  run([
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-keyout',
    'ca.key',
    '-out',
    'ca.pem',
    '-days',
    '365',
    '-subj',
    '/CN=Passerelle test CA'
  ]);
  run(['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'srv.key', '-out', 'srv.csr', '-subj', '/CN=localhost']);
  writeFileSync(join(dir, 'san.ext'), 'subjectAltName=DNS:localhost,IP:127.0.0.1\n');
  run([
    'x509',
    '-req',
    '-in',
    'srv.csr',
    '-CA',
    'ca.pem',
    '-CAkey',
    'ca.key',
    '-CAcreateserial',
    '-out',
    'srv.pem',
    '-days',
    '365',
    '-extfile',
    'san.ext'
  ]);
  run([
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-keyout',
    'other.key',
    '-out',
    'other.pem',
    '-days',
    '365',
    '-subj',
    '/CN=localhost',
    '-addext',
    'subjectAltName=DNS:localhost,IP:127.0.0.1'
  ]);
  return {
    ca: join(dir, 'ca.pem'),
    cert: readFileSync(join(dir, 'srv.pem')),
    key: readFileSync(join(dir, 'srv.key')),
    otherCert: readFileSync(join(dir, 'other.pem')),
    otherKey: readFileSync(join(dir, 'other.key'))
  };
}

export function fakeModel(opts) {
  const o = opts || {};
  const seen = [];
  const models = o.models || ['qwen3-coder-30b', 'petit'];
  const handler = (req, res) => {
    let raw = '';
    req.on('data', d => {
      raw += d;
    });
    req.on('end', async () => {
      let body = null;
      try {
        body = JSON.parse(raw);
      } catch {
        /* gardé tel quel */
      }
      const entry = { method: req.method, url: req.url, headers: req.headers, raw, body };
      seen.push(entry);
      const n = seen.length;
      if (o.token !== undefined) {
        const want = `Bearer ${o.token}`;
        if (req.headers.authorization !== want) {
          res.writeHead(401, { 'content-type': 'application/json' });
          return res.end('{"error":"jeton refusé"}');
        }
      }
      const isChat = /\/(chat\/completions|api\/chat)$/.test(req.url);
      const ollama = req.url.endsWith('/api/chat') || req.url.endsWith('/api/tags');
      let a = isChat && o.script ? await o.script(req, body, n) : null;
      if (!a && /\/models$/.test(req.url))
        a = { json: { object: 'list', data: models.map(id => ({ id, object: 'model' })) } };
      if (!a && /\/api\/tags$/.test(req.url)) a = { json: { models: models.map(name => ({ name, model: name })) } };
      if (!a) a = { status: 404, json: { error: 'route inconnue' } };
      if (a.hang) return;
      if (a.delay) await new Promise(r => setTimeout(r, a.delay));
      const status = a.status || 200;
      if (a.raw !== undefined || a.json !== undefined) {
        res.writeHead(status, Object.assign({ 'content-type': a.ctype || 'application/json' }, a.headers || {}));
        return res.end(a.raw !== undefined ? a.raw : JSON.stringify(a.json));
      }
      const content = a.content === undefined ? '' : a.content;
      const usage = a.usage || { input: 120, output: 30 };
      const model = a.model || (body && body.model) || 'inconnu';
      if (body && body.stream) {
        const parts = a.chunks || content.match(/[\s\S]{1,7}/g) || [''];
        if (ollama) {
          res.writeHead(status, Object.assign({ 'content-type': 'application/x-ndjson' }, a.headers || {}));
          for (const c of parts)
            res.write(`${JSON.stringify({ model, message: { role: 'assistant', content: c }, done: false })}\n`);
          res.end(
            `${JSON.stringify({ model, message: { role: 'assistant', content: '' }, done: true, prompt_eval_count: usage.input, eval_count: usage.output })}\n`
          );
        } else {
          res.writeHead(status, Object.assign({ 'content-type': 'text/event-stream' }, a.headers || {}));
          for (const c of parts)
            res.write(
              `data: ${JSON.stringify({ model, system_fingerprint: 'fp_test', choices: [{ delta: { content: c } }] })}\n\n`
            );
          res.write(
            `data: ${JSON.stringify({ model, choices: [], usage: { prompt_tokens: usage.input, completion_tokens: usage.output } })}\n\n`
          );
          res.end('data: [DONE]\n\n');
        }
        return;
      }
      res.writeHead(status, Object.assign({ 'content-type': 'application/json' }, a.headers || {}));
      res.end(
        JSON.stringify(
          ollama
            ? {
                model,
                message: { role: 'assistant', content },
                done: true,
                prompt_eval_count: usage.input,
                eval_count: usage.output
              }
            : {
                model,
                system_fingerprint: 'fp_test',
                choices: [{ message: { role: 'assistant', content } }],
                usage: { prompt_tokens: usage.input, completion_tokens: usage.output }
              }
        )
      );
    });
  };
  const server = o.tls
    ? https.createServer(
        { cert: o.wrongCert ? o.tls.otherCert : o.tls.cert, key: o.wrongCert ? o.tls.otherKey : o.tls.key },
        handler
      )
    : http.createServer(handler);
  return new Promise(resolve =>
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      resolve({
        server,
        seen,
        port,
        url: `${o.tls ? 'https' : 'http'}://${o.host || '127.0.0.1'}:${port}`,
        close: () =>
          new Promise(r => {
            server.closeAllConnections();
            server.close(() => r());
          })
      });
    })
  );
}
