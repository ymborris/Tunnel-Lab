import assert from 'node:assert/strict';
import { request, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { createLabServer, validateDeploymentConfig } from '../src/backend/server';
import type { HostReport } from '../src/lib/model';
import { signedWire } from '../src/lib/server/contract';
import { dns } from '../src/lib/server/dns';
import { validChallenge } from '../src/lib/server/security';
import { hostScope } from '../src/lib/validation';

const origin = 'https://tunnellab-fixture.github.io';
const scope = { hostname: 'owned.example.com', port: 443, transport: 'https', path: '/service' };
const addr = '1.1.1.1'; // Synthetic fixture DNS data only; the test process never dials this IP.
let server: ReturnType<typeof createLabServer>;
let port: number;
const originalEnv = { ...process.env };
let client = 1;

before(async () => {
  for (const name of ['VERCEL', 'OPENAI_API_KEY', 'TUNNELLAB_ACTIVE_HOSTS', 'TUNNELLAB_DISABLE_ACTIVE', 'TUNNELLAB_DISABLE_PASSIVE', 'TUNNELLAB_REDIS_URL', 'TUNNELLAB_REDIS_TOKEN']) delete process.env[name];
  process.env.TUNNELLAB_PAGES_ORIGIN = `${origin},http://localhost:4200`;
  process.env.TUNNELLAB_SIGNING_SECRET = 'fixture-only-not-a-deployment-signing-key';
  process.env.TUNNELLAB_TRUSTED_IP_HEADER = 'x-fixture-client';
  server = createLabServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject).listen(0, '127.0.0.1', resolve);
  });
  port = (server.address() as AddressInfo).port;
});

after(async () => {
  process.env = originalEnv;
  server?.closeAllConnections();
  if (server) await new Promise<void>(resolve => server.close(() => resolve()));
});

type Reply<T> = { status: number; headers: IncomingHttpHeaders; text: string; data: T };
type Req = { method?: string; text?: string | string[]; headers?: Record<string, string | number>; unfinished?: boolean };
function http<T = Record<string, unknown>>(url: string, options: Req = {}): Promise<Reply<T>> {
  return new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port, path: url, method: options.method ?? 'GET', headers: options.headers, agent: false }, res => {
      const chunks: Buffer[] = [];
      res.on('data', chunk => chunks.push(chunk as Buffer));
      res.on('error', reject);
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({ status: res.statusCode!, headers: res.headers, text, data: text ? JSON.parse(text) : null });
        if (options.unfinished) req.destroy();
      });
    });
    req.on('error', reject);
    req.setTimeout(10_000, () => req.destroy(new Error('Fixture HTTP deadline exceeded')));
    if (Array.isArray(options.text)) for (const chunk of options.text) req.write(chunk);
    else if (options.text) req.write(options.text);
    if (options.unfinished) req.flushHeaders();
    else req.end();
  });
}
function post<T = Record<string, unknown>>(action: string, body: object, headers: Record<string, string> = {}) {
  return http<T>(`/api/lab/${action}`, {
    method: 'POST', text: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', 'x-fixture-client': `192.0.2.${client++}`, ...headers },
  });
}

function mockAnswers(t: import('node:test').TestContext, ips = [addr], aaaa: string[] = []) {
  t.mock.method(dns, 'resolve4', async (hostname: string, options?: { ttl?: boolean }) => {
    assert.match(hostname, /\.$/);
    return options?.ttl ? ips.map(address => ({ address, ttl: 180 })) : ips;
  });
  t.mock.method(dns, 'resolve6', async (_hostname: string, options?: { ttl?: boolean }) =>
    options?.ttl ? aaaa.map(address => ({ address, ttl: 180 })) : aaaa);
}

test('health, endpoint manifest, methods and unknown routes', async () => {
  assert.deepEqual((await http('/healthz')).data, { status: 'ok' });
  assert.equal((await http('/healthz', { method: 'HEAD' })).text, '');
  assert.equal((await http('/')).data.service, 'TunnelLab AI API');
  assert.equal((await http('/api/lab/status')).headers.allow, 'POST, OPTIONS');
  assert.equal((await post('unknown', {})).status, 404);
  assert.equal((await http('/not-the-api')).status, 404);
});

test('CORS admits exact origins, preflight and JSON requests without credentials', async () => {
  const preflight = await http('/api/lab/status', {
    method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' },
  });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.text, '');
  assert.equal(preflight.headers['access-control-allow-origin'], origin);
  assert.equal(preflight.headers['access-control-allow-headers'], 'Content-Type');
  assert.equal(preflight.headers['access-control-allow-credentials'], undefined);
  assert.match(preflight.headers.vary!, /Access-Control-Request-Method/);
  const allowed = await post('status', {}, { Origin: 'http://localhost:4200' });
  assert.deepEqual(allowed.data, { ai: false });
  assert.equal(allowed.headers['access-control-allow-origin'], 'http://localhost:4200');
  assert.equal(allowed.headers['cache-control'], 'no-store');
  assert.equal(allowed.headers['x-content-type-options'], 'nosniff');
  const disallowed = await post('status', {}, { Origin: 'https://other.example.com', Host: 'other.example.com', 'X-Forwarded-Host': 'other.example.com' });
  assert.equal(disallowed.status, 403);
  assert.equal(disallowed.headers['access-control-allow-origin'], undefined);
  for (const value of ['null', `${origin}/another-repo`, 'http://tunnellab-fixture.github.io']) {
    assert.equal((await post('status', {}, { Origin: value })).status, 403);
  }
  assert.equal((await http('/api/lab/status', {
    method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization' },
  })).status, 405);
});

test('only bounded, uncompressed single-object JSON is accepted', async () => {
  const send = (text: string | string[], headers: Record<string, string | number> = {}, unfinished = false) => http('/api/lab/status', {
    method: 'POST', text, headers: { 'Content-Type': 'application/json', ...headers }, unfinished,
  });
  assert.equal((await send('{}', { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await send('{}', { 'Content-Encoding': 'gzip' })).status, 415);
  for (const body of ['{', 'null', '[]', '"status"']) assert.equal((await send(body)).status, 400);
  const large = JSON.stringify({ padding: 'A'.repeat(20_000) });
  assert.equal((await send(large, { 'Content-Length': Buffer.byteLength(large) })).status, 413);
  const chunked = await send([large.slice(0, 10_000), large.slice(10_000)], { 'Transfer-Encoding': 'chunked', Origin: origin });
  assert.equal(chunked.status, 413);
  assert.equal(chunked.headers['access-control-allow-origin'], origin);
  const slow = await send('{', { 'Transfer-Encoding': 'chunked' }, true);
  assert.equal(slow.status, 408);
  assert.match(slow.text, /body timed out/i);
});

test('current and earlier Host Checker contracts keep DNS-only results distinct', async t => {
  mockAnswers(t);
  const current = await post<{ report: HostReport; signature: string }>('check', { ...scope, mode: 'dns', connect: true, websocket: true });
  assert.equal(current.status, 200);
  assert.equal(current.data.report.authorization, 'dns-only');
  assert.deepEqual(current.data.report.addresses, [addr]);
  assert.equal(current.data.report.checks[0].status, 'available');
  assert(current.data.report.checks.slice(1).every(check => check.status === 'not-tested'));
  assert.match(current.data.signature, /^[A-Za-z0-9_-]{43}$/);
  const { hostname, ...rest } = scope;
  const legacy = await post<{ report: { host: string; ips: string[]; authorization: string; checks: { status: string }[] } }>('check', { ...rest, host: hostname, mode: 'dns' });
  assert.equal(legacy.status, 200);
  assert.equal(legacy.data.report.host, hostname);
  assert.equal(legacy.data.report.authorization, 'dns');
  assert.deepEqual(legacy.data.report.ips, [addr]);
  assert(legacy.data.report.checks.slice(1).every(check => check.status === 'skip'));
  assert.equal((await post('check', { ...scope, host: 'different.example.com', mode: 'dns' })).status, 400);
});

test('malformed, reserved and mixed address scopes are rejected without active probes', async t => {
  const a = t.mock.method(dns, 'resolve4', async () => [addr]);
  const aaaa = t.mock.method(dns, 'resolve6', async () => ['::1']);
  for (const bad of [{ hostname: '127.0.0.1' }, { hostname: 'app.internal' }, { hostname: 'https://example.com' }, { port: 25 }, { path: '/a/../b' }, { path: '/?q=x' }, { mode: 'invalid' }, { connect: 'true' }]) {
    assert.equal((await post('check', { ...scope, mode: 'dns', ...bad })).status, 400);
  }
  assert.equal((await post('ip', { ip: '169.254.169.254' })).status, 400);
  assert.equal(a.mock.callCount(), 0);
  assert.equal(aaaa.mock.callCount(), 0);
  const mixed = await post<{ report: HostReport }>('check', { ...scope, mode: 'dns' });
  assert.equal(mixed.data.report.checks[0].code, 'ADDRESS_RESTRICTED');
  assert.deepEqual(mixed.data.report.addresses, []);
  assert(mixed.data.report.checks.slice(1).every(check => check.status === 'not-tested'));
});

test('challenge requires explicit consent and a deployment-allowed hostname; changed scopes cannot probe', async t => {
  mockAnswers(t);
  const old = process.env.TUNNELLAB_ACTIVE_HOSTS;
  process.env.TUNNELLAB_ACTIVE_HOSTS = scope.hostname;
  try {
    assert.equal((await post('challenge', scope)).status, 403);
    assert.equal((await post('challenge', { ...scope, hostname: 'other.example.com', authorized: true })).status, 403);
    assert.equal((await post('check', { ...scope, mode: 'active' })).status, 403);
    const challenge = await post<{ value: string; url: string; expires: string; expiresAt: string }>('challenge', { ...scope, authorized: true });
    assert.equal(challenge.status, 200);
    assert.equal(challenge.data.url, `https://${scope.hostname}/.well-known/tunnellab-authorization.txt`);
    assert.equal(challenge.data.expires, challenge.data.expiresAt);
    assert(validChallenge(challenge.data.value, hostScope(scope)));
    const result = await post<{ report: HostReport }>('check', {
      ...scope, websocket: true, mode: 'active', authorized: true, proof: challenge.data.value,
    });
    assert.equal(result.status, 200);
    assert.equal(result.data.report.authorization, 'not-verified');
    assert.match(result.data.report.notice!, /does not match/);
    assert(result.data.report.checks.slice(1).every(check => check.status === 'not-tested'));
    assert(!result.text.includes(challenge.data.value));
  } finally {
    if (old === undefined) delete process.env.TUNNELLAB_ACTIVE_HOSTS;
    else process.env.TUNNELLAB_ACTIVE_HOSTS = old;
  }
});

test('read-only deployment still allows DNS and refuses to issue ownership tokens', async t => {
  mockAnswers(t);
  process.env.TUNNELLAB_DISABLE_ACTIVE = '1';
  try {
    assert.equal((await post('challenge', { ...scope, authorized: true })).status, 403);
    assert.equal((await post('check', { ...scope, mode: 'dns' })).status, 200);
  } finally { delete process.env.TUNNELLAB_DISABLE_ACTIVE; }
});

test('public discovery preserves source status and earlier downloads can read the same data', async t => {
  mockAnswers(t);
  t.mock.method(dns, 'reverse', async () => [scope.hostname]);
  t.mock.method(dns, 'resolveMx', async () => []);
  t.mock.method(dns, 'resolveNs', async () => { throw Object.assign(new Error('fixture resolver down'), { code: 'ETIMEOUT' }); });
  t.mock.method(dns, 'resolveCname', async () => []);
  t.mock.method(globalThis, 'fetch', async (input: URL | string) => {
    const url = new URL(input);
    if (url.hostname === 'api.certspotter.com') {
      return Response.json([{ dns_names: [scope.hostname, `www.${scope.hostname}`], issuer: { name: 'Fixture CA' }, not_after: '2026-12-25T00:00:00Z' }]);
    }
    if (url.hostname === 'crt.sh') return new Response('not usable', { status: 503 });
    if (url.hostname === 'api.hackertarget.com') return new Response('quota exceeded', { status: 429 });
    assert.fail('Unexpected provider');
  });
  const ip = await post<{ names: { name: string; detail: string }[]; candidates: { rationale: string }[]; sources: { state: string; status: string }[] }>('ip', { ip: addr });
  assert.equal(ip.status, 200);
  assert.equal(ip.data.names[0].name, scope.hostname);
  assert.equal(ip.data.names[0].detail, ip.data.candidates[0].rationale);
  assert.deepEqual(ip.data.sources.map(sr => sr.state), ['ok', 'unavailable', 'limited']);
  assert.deepEqual(ip.data.sources.map(sr => sr.state), ip.data.sources.map(sr => sr.status));
  const domain = await post<{ names: { name: string }[]; certs: { issuer: string }[]; ct: { state: string }; records: { type: string; source: { state: string } }[] }>('domain', { domain: scope.hostname });
  assert.equal(domain.status, 200);
  assert.equal(domain.data.records.find(x => x.type === 'A')?.source.state, 'ok');
  assert.equal(domain.data.records.find(x => x.type === 'NS')?.source.state, 'unavailable');
  assert.equal(domain.data.records.find(x => x.type === 'MX')?.source.state, 'empty');
  assert.equal(domain.data.certs[0].issuer, 'Fixture CA');
  assert.equal(domain.data.names[0].name, `www.${scope.hostname}`);
  assert.equal(domain.data.ct.state, 'ok');
});

test('optional AI is off by default, verifies signatures, and maps approved IDs to each contract', async t => {
  assert.equal((await post('analyze', {})).status, 503);
  process.env.OPENAI_API_KEY = 'fixture-not-a-real-key';
  const report: HostReport = {
    ...hostScope(scope), id: 'fixture-report', at: new Date().toISOString(), addresses: [addr], pinned: addr,
    authorization: 'verified', checks: [
      { type: 'dns', status: 'available', detail: scope.hostname },
      { type: 'tcp', status: 'available', detail: 'fixture only' },
      { type: 'http', status: 'available', httpStatus: 200, detail: 'fixture only' },
    ],
  };
  let invalidOutput = false;
  const provider = t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    assert.equal(url, 'https://api.openai.com/v1/responses');
    const body = String(options.body);
    assert(!body.includes(scope.hostname) && !body.includes(addr) && !body.includes(scope.path));
    assert.equal(JSON.parse(body).store, false);
    const ids = invalidOutput ? ['invented'] : ['review_template', 'choose_protocol'];
    return Response.json({ output: [{ content: [{ type: 'output_text', text: JSON.stringify({ ids }) }] }] });
  });
  try {
    assert.deepEqual((await post('status', {})).data, { ai: true });
    const current = signedWire(report, false), earlier = signedWire(report, true);
    for (const data of [current, earlier]) {
      const forged = await post('analyze', { ...data, report: { ...data.report, at: 'modified' }, focus: 'summary' });
      assert.equal(forged.status, 422);
    }
    assert.equal(provider.mock.callCount(), 0);
    assert.deepEqual((await post('analyze', { ...current, focus: 'summary' })).data, { ids: ['review_template', 'choose_protocol'], ai: true });
    assert.deepEqual((await post('analyze', { ...earlier, focus: 'summary' })).data, { ids: ['template', 'next'], ai: true });
    invalidOutput = true;
    assert.equal((await post('analyze', { ...current, focus: 'summary' })).status, 502);
  } finally { delete process.env.OPENAI_API_KEY; }
});

test('configured shared rate limiter fails closed on upstream failure', async t => {
  process.env.TUNNELLAB_REDIS_URL = 'https://limiter.example.com';
  process.env.TUNNELLAB_REDIS_TOKEN = 'fixture-not-a-real-redis-token';
  const store = t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    assert.equal(url, 'https://limiter.example.com/pipeline');
    assert.equal(JSON.parse(String(options.body)).length, 3);
    return new Response('unavailable', { status: 502 });
  });
  try {
    assert.equal((await post('status', {})).status, 503);
    assert.equal(store.mock.callCount(), 1);
  } finally {
    delete process.env.TUNNELLAB_REDIS_URL;
    delete process.env.TUNNELLAB_REDIS_TOKEN;
  }
});

test('startup rejects a path in the browser-origin list', () => {
  const previous = process.env.TUNNELLAB_PAGES_ORIGIN;
  process.env.TUNNELLAB_PAGES_ORIGIN = `${origin}/project`;
  try { assert.throws(() => validateDeploymentConfig(), /exact HTTP\(S\) origins/); }
  finally { process.env.TUNNELLAB_PAGES_ORIGIN = previous; }
});

test('actual socket IP is rate-limited; client-supplied forwarding headers do not change it', async () => {
  delete process.env.TUNNELLAB_TRUSTED_IP_HEADER;
  try {
    let limited = false;
    for (let i = 0; i < 17; i++) {
      const result = await post('status', {}, { Origin: origin, 'x-forwarded-for': `203.0.113.${i + 1}` });
      if (result.status === 429) {
        assert.equal(result.headers['retry-after'], '60');
        assert.equal(result.headers['access-control-expose-headers'], 'Retry-After');
        limited = true;
        break;
      }
      assert.equal(result.status, 200);
    }
    assert(limited);
  } finally { process.env.TUNNELLAB_TRUSTED_IP_HEADER = 'x-fixture-client'; }
});
