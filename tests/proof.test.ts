import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import https from 'node:https';
import net from 'node:net';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { dns } from '../src/lib/server/dns';
import { checkHost, endpointProof } from '../src/lib/server/probes';
import { issueChallenge, PROOF_PATH } from '../src/lib/server/security';
import { hostScope } from '../src/lib/validation';

const syntheticPin = '1.1.1.1'; // Only an asserted argument; all socket I/O is to loopback in this fixture.
const scope = hostScope({ hostname: 'owned.example.com', port: 8080, transport: 'http', path: '/checked' });

function proofFixture(t: import('node:test').TestContext, read: () => { status?: number; type?: string; body: string }) {
  return t.mock.method(https, 'request', (options: https.RequestOptions, receive: (response: Readable) => void) => {
    assert.equal(options.hostname, syntheticPin);
    assert.equal(options.servername, scope.hostname);
    assert.equal(options.port, 443);
    assert.equal(options.method, 'GET');
    assert.equal(options.path, PROOF_PATH);
    assert.equal(options.rejectUnauthorized, true);
    assert.equal(options.agent, false);
    assert.equal((options.headers as Record<string, string>).Host, scope.hostname);
    return Object.assign(new EventEmitter(), {
      destroy() { return this; },
      end() {
        const reply = read();
        const body = Readable.from([Buffer.from(reply.body)]);
        queueMicrotask(() => receive(Object.assign(body, {
          statusCode: reply.status ?? 200,
          headers: { 'content-type': reply.type ?? 'text/plain; charset=utf-8' },
        })));
      },
    });
  });
}

test('ownership proof accepts exact plain text on fixed TLS settings and refuses redirects or oversized responses', async t => {
  const proof = issueChallenge(scope).value;
  let reply: { status?: number; type?: string; body: string } = { body: `${proof}\n` };
  const request = proofFixture(t, () => reply);
  assert(await endpointProof(scope.hostname, syntheticPin, proof));
  for (const invalid of [
    { status: 302, body: proof }, { type: 'text/html', body: proof },
    { body: proof + '-different' }, { body: `${proof}${' '.repeat(1_024)}` },
  ]) {
    reply = invalid;
    assert(!(await endpointProof(scope.hostname, syntheticPin, proof)));
  }
  assert.equal(request.mock.callCount(), 5);
});

test('active pipeline opens no probe sockets unless proof succeeds; all probes use the same pin', async t => {
  const proof = issueChallenge(scope).value;
  let served = 'different token';
  const request = proofFixture(t, () => ({ body: served }));
  t.mock.method(dns, 'resolve4', async () => [syntheticPin]);
  t.mock.method(dns, 'resolve6', async () => []);

  const received: string[] = [];
  const local = net.createServer(sock => {
    sock.setTimeout(3_000, () => sock.destroy());
    sock.on('error', () => {});
    let data = '';
    sock.on('data', chunk => {
      data += chunk.toString();
      if (data.includes('\r\n\r\n')) {
        received.push(data);
        sock.end('HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n');
      }
    });
  });
  local.listen(0, '127.0.0.1');
  await once(local, 'listening');
  const connect = net.connect.bind(net);
  const port = (local.address() as net.AddressInfo).port;
  const dial = t.mock.method(net, 'connect', (options: net.TcpNetConnectOpts) => {
    assert.equal(options.host, syntheticPin);
    assert.equal(options.port, scope.port);
    assert.equal(options.family, 4);
    return connect({ host: '127.0.0.1', port });
  });
  try {
    const input = { ...scope, authorized: true, mode: 'active' as const, proof };
    const denied = await checkHost(input);
    assert.equal(denied.authorization, 'not-verified');
    assert.equal(request.mock.callCount(), 1);
    assert.equal(dial.mock.callCount(), 0);
    served = proof;
    const allowed = await checkHost(input);
    assert.equal(allowed.authorization, 'verified');
    assert.equal(allowed.pinned, syntheticPin);
    assert.deepEqual(allowed.checks.map(x => [x.type, x.status]), [
      ['dns', 'available'], ['tcp', 'available'], ['http', 'available'], ['tls', 'not-tested'],
      ['connect', 'not-tested'], ['websocket', 'not-tested'],
    ]);
    assert.equal(dial.mock.callCount(), 2);
    assert.equal(received.length, 1);
    assert.match(received[0], /^GET \/checked HTTP\/1.1\r\nHost: owned\.example\.com:8080\r\n/);
    assert(!received[0].includes(proof));
  } finally { await new Promise<void>(resolve => local.close(() => resolve())); }
});
