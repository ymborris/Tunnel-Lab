import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dns, pinAddresses, resolveEndpoint } from '../src/lib/server/dns';
import { issueChallenge, oneActive, validChallenge } from '../src/lib/server/security';
import { hostScope, publicIp } from '../src/lib/validation';

const scope = hostScope({ hostname: 'owned.example.com', port: 443, transport: 'https' });

test('public address validation excludes alternate spellings and special ranges', () => {
  for (const ip of ['0.0.0.0', '127.0.0.1', '127.1', '010.0.0.1', '10.0.0.1', '100.64.0.1', '192.0.0.1', '192.0.2.9', '169.254.169.254', '::', '::ffff:8.8.8.8', '2001:db8::1', '3fff::1', '64:ff9b::808:808', 'fe80::1%eth0', 'ff02::1', 'fd00::1']) {
    assert.throws(() => publicIp(ip), { name: 'InputError' }, ip);
  }
  assert.equal(publicIp('1.1.1.1'), '1.1.1.1');
  assert.equal(publicIp('2606:4700:4700::1111'), '2606:4700:4700::1111');
  assert.deepEqual(pinAddresses(['1.1.1.1', '2606:4700:4700::1111']), { addresses: ['1.1.1.1', '2606:4700:4700::1111'], pinned: '1.1.1.1' });
  assert.deepEqual(pinAddresses(['1.1.1.1', '::1']), { addresses: [], blocked: true });
  assert.deepEqual(pinAddresses(Array(33).fill('1.1.1.1')), { addresses: [], blocked: true });
});

test('DNS pinning fails closed if either family fails rather than returns a negative answer', async t => {
  t.mock.method(dns, 'resolve4', async () => ['1.1.1.1']);
  const fail = t.mock.method(dns, 'resolve6', async () => { throw Object.assign(new Error('timeout'), { code: 'ETIMEOUT' }); });
  assert.deepEqual(await resolveEndpoint(scope.hostname), { addresses: [], timeout: true, failure: true });
  fail.mock.mockImplementation(async () => { throw Object.assign(new Error('no records'), { code: 'ENODATA' }); });
  assert.equal((await resolveEndpoint(scope.hostname)).pinned, '1.1.1.1');
});

test('proof expires, verifies the signature, and binds each part of the selected scope', t => {
  const now = Date.now();
  const clock = t.mock.method(Date, 'now', () => now);
  const token = issueChallenge(scope);
  assert(validChallenge(token.value, scope));
  const [version, body, signature] = token.value.split('.');
  const altered = `${version}.${body}.${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`;
  assert(!validChallenge(altered, scope));
  for (const changed of [{ hostname: 'different.example.com' }, { port: 80 }, { transport: 'http' as const }, { path: '/new-path' }, { connect: true }, { websocket: true }]) {
    assert(!validChallenge(token.value, { ...scope, ...changed }));
  }
  clock.mock.mockImplementation(() => now + 15 * 60 * 1000);
  assert(!validChallenge(token.value, scope));
});

test('only one active job per hostname and four per process run at the same time', async () => {
  let finish!: () => void;
  const job = new Promise<void>(resolve => { finish = resolve; });
  const names = ['one', 'two', 'three', 'four'].map(s => `${s}.example.com`);
  const work = names.map(name => oneActive(name, () => job));
  try {
    await assert.rejects(oneActive(names[0], async () => {}), { status: 429 });
    await assert.rejects(oneActive('five.example.com', async () => {}), { status: 429 });
  } finally { finish(); await Promise.all(work); }
  await assert.doesNotReject(oneActive(names[0], async () => {}));
});
