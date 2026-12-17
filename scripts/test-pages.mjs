// End-to-end smoke: a temporary Pages export calls the actual standalone API over a second HTTPS
// origin. A local certificate is trusted only by this test browser; no proxies or proof bypasses
// are added to production code. Only passive lookups reach public services; there are no active checks.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const source = process.env.TL_LEGACY_SOURCE || root;
const temp = mkdtempSync(join(tmpdir(), 'tunnellab-pages-'));
const basePath = '/tunnellab-ai';
const require = createRequire(import.meta.url);
const childrenEnv = { ...process.env, NEXT_TELEMETRY_DISABLED: '1' };
for (const name of ['OPENAI_API_KEY', 'TUNNELLAB_SIGNING_SECRET', 'TUNNELLAB_REDIS_TOKEN', 'TUNNELLAB_REDIS_URL']) {
  delete process.env[name];
  delete childrenEnv[name];
}
delete process.env.TUNNELLAB_TRUSTED_IP_HEADER;
process.env.TUNNELLAB_DISABLE_ACTIVE = '1';
let api, ingress, site;

const types = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript',
  '.txt': 'text/plain', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png',
  '.woff2': 'font/woff2', '.json': 'application/json', '.ico': 'image/x-icon',
};
async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
}
async function run(command, args, cwd, env = childrenEnv) {
  const [code] = await once(spawn(command, args, { cwd, env, stdio: 'inherit' }), 'exit');
  if (code !== 0) throw new Error(`${command} exited unsuccessfully (${code}).`);
}

try {
  await run('openssl', ['req', '-x509', '-nodes', '-newkey', 'rsa:2048', '-days', '1', '-subj', '/CN=localhost',
    '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', join(temp, 'key.pem'), '-out', join(temp, 'cert.pem')], root);
  const ui = join(temp, 'ui');
  mkdirSync(ui);
  for (const item of ['src', 'public', 'scripts/build-pages.mjs', 'next.config.ts', 'tsconfig.json', 'postcss.config.mjs', 'package.json', 'package-lock.json']) {
    cpSync(join(source, item), join(ui, item), { recursive: true });
  }
  symlinkSync(join(root, 'node_modules'), join(ui, 'node_modules'), 'junction');
  site = createServer((req, res) => {
    const path = new URL(req.url, 'http://localhost').pathname;
    if (!path.startsWith(`${basePath}/`)) { res.writeHead(404).end(); return; }
    const file = join(ui, 'out', path.slice(basePath.length), path.endsWith('/') ? 'index.html' : '');
    try {
      const content = readFileSync(file);
      res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream' }).end(content);
    } catch { res.writeHead(404).end(); }
  });
  const frontend = `http://127.0.0.1:${await listen(site)}`;
  process.env.TUNNELLAB_PAGES_ORIGIN = frontend;
  api = require('../build/backend/server/backend/server.js').createLabServer();
  const port = await listen(api);
  ingress = createHttpsServer({ key: readFileSync(join(temp, 'key.pem')), cert: readFileSync(join(temp, 'cert.pem')) }, (req, res) => {
    const upstream = request({ host: '127.0.0.1', port, method: req.method, path: req.url, headers: req.headers }, result => {
      res.writeHead(result.statusCode, result.headers);
      result.pipe(res);
    });
    upstream.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    req.pipe(upstream);
  });
  const tlsOrigin = `https://127.0.0.1:${await listen(ingress)}`;
  await run(process.execPath, [join(ui, 'scripts/build-pages.mjs')], ui, {
    ...childrenEnv, NEXT_PUBLIC_TUNNELLAB_API_ORIGIN: tlsOrigin, NEXT_PUBLIC_TUNNELLAB_BASE_PATH: basePath,
  });
  await run(process.execPath, ['node_modules/@playwright/test/cli.js', 'test'], root, {
    ...childrenEnv, TL_TEST_ORIGIN: `${frontend}${basePath}/`, TL_FIXTURE_TLS: '1', TL_REQUIRE_SPLIT: '1',
  });
} finally {
  for (const server of [ingress, site, api]) if (server?.listening) {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
  rmSync(temp, { recursive: true, force: true });
}
