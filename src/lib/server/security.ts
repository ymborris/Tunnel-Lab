import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import { hostname, InputError } from '../validation';
import type { Challenge, HostReport, HostScope } from '../model';

const env = process.env;
const shared = globalThis as typeof globalThis & { tunnelLabSign?: Buffer; tunnelLabBuckets?: Map<string, { count:number; ends:number }>; tunnelLabWork?: Set<string> };
const localKey = shared.tunnelLabSign ??= randomBytes(32);
const configuredSigningKey = () => (env.TUNNELLAB_SIGNING_SECRET?.trim().length ?? 0) >= 32;
const buckets = shared.tunnelLabBuckets ??= new Map();
const active = shared.tunnelLabWork ??= new Set();
export const PROOF_PATH = '/.well-known/tunnellab-authorization.txt';
export const REQUEST_BODY_LIMIT = 20_000;
export const REQUEST_BODY_TIMEOUT_MS = 5_000;
const TOKEN_TTL = 15 * 60 * 1000;
const rateLimits: Record<string, number> = { 'ip':6, 'domain':6, 'check':8, 'challenge':5, 'active':3, 'analyze':4, 'status':16 };

function mac(context: string, data: string) {
  return createHmac('sha256', configuredSigningKey() ? env.TUNNELLAB_SIGNING_SECRET!.trim() : localKey).update(`${context}\0${data}`).digest('base64url');
}
export function sameText(a: string, b: string): boolean {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x,y);
}
function scopeText(s: HostScope) {
  return JSON.stringify([s.hostname,s.port,s.transport,s.path,s.connect,s.websocket]);
}
export function issueChallenge(scope: HostScope): Challenge {
  const exp = Date.now() + TOKEN_TTL;
  const body = Buffer.from(JSON.stringify({ exp, n:randomBytes(18).toString('base64url'), s:scopeText(scope) })).toString('base64url');
  return { value:`tl1.${body}.${mac('proof',body)}`, url:`https://${scope.hostname}${PROOF_PATH}`, expiresAt:new Date(exp).toISOString() };
}
export function validChallenge(value: string, scope: HostScope): boolean {
  try {
    const [version, body, sig, ...rest] = value.split('.');
    if (rest.length || version !== 'tl1' || !body || !sig || !sameText(mac('proof',body),sig)) return false;
    const token = JSON.parse(Buffer.from(body,'base64url').toString('utf8'));
    return token.s === scopeText(scope) && typeof token.exp === 'number' && token.exp > Date.now() && token.exp <= Date.now() + TOKEN_TTL;
  } catch { return false; }
}
export function signReport(report: HostReport): string { return mac('report', JSON.stringify(report)); }
export function signLegacyReport(report: object): string { return mac('report-legacy', JSON.stringify(report)); }
function verifySigned(context: string, report: unknown, signature: unknown): report is object {
  if (!report || typeof report !== 'object' || typeof signature !== 'string' || !/^[\w-]{43}$/.test(signature)) return false;
  return sameText(mac(context, JSON.stringify(report)), signature);
}
export function verifyReport(report: unknown, signature: unknown): report is HostReport {
  return verifySigned('report', report, signature);
}
export function verifyLegacyReport(report: unknown, signature: unknown): report is object {
  return verifySigned('report-legacy', report, signature);
}
export function hasStableSigningKey() { return configuredSigningKey(); }
export function requireDeploymentKey() {
  if (env.TUNNELLAB_DISABLE_ACTIVE === '1') {
    throw new InputError('This deployment has disabled active testing. DNS-only mode is still available.', 403);
  }
  if (env.VERCEL === '1' && !configuredSigningKey()) {
    throw new InputError('Active testing needs a signing secret on this deployment. Ask the site operator to set TUNNELLAB_SIGNING_SECRET.', 503);
  }
}

export function activeHostAllowlist() {
  const list = env.TUNNELLAB_ACTIVE_HOSTS?.trim();
  return list ? list.split(',').map(hostname) : [];
}
export function requireActiveHost(host: string) {
  const allowed = activeHostAllowlist();
  if (allowed.length && !allowed.includes(host)) {
    throw new InputError('This deployment has not enabled active testing for that hostname. DNS-only mode is still available.', 403);
  }
}

function clientBucket(request: Request, remoteAddress?: string) {
  // Unless the operator sets a trusted ingress header, the standalone server uses the actual
  // socket peer. Next has no socket peer, so it falls back to a shared bucket outside Vercel.
  const header = env.TUNNELLAB_TRUSTED_IP_HEADER || (env.VERCEL === '1' ? 'x-vercel-forwarded-for' : undefined);
  const trusted = header ? request.headers.get(header)?.split(',')[0].trim() : undefined;
  const address = trusted && isIP(trusted) ? trusted : remoteAddress && isIP(remoteAddress) ? remoteAddress : undefined;
  return address ? createHash('sha256').update(address).digest('hex').slice(0,24) : 'shared';
}
function memoryRate(key:string, limit:number, duration:number) {
  const now = Date.now();
  if (buckets.size >= 1600) {
    for (const [k,b] of buckets) if (b.ends <= now) buckets.delete(k);
    if (buckets.size >= 1600 && !buckets.has(key)) throw new InputError('The server is busy. Try again shortly.',429);
  }
  let b = buckets.get(key);
  if (!b || b.ends <= now) { b = { count:0, ends:now+duration }; buckets.set(key,b); }
  if (++b.count > limit) throw new InputError('Too many requests. Wait about a minute and try again.',429);
}
async function distributedRate(keys: { key:string; limit:number }[]): Promise<void> {
  const base = env.TUNNELLAB_REDIS_URL, token = env.TUNNELLAB_REDIS_TOKEN;
  if (!base && !token) return;
  if (!base || !token || !/^https:\/\/[a-z0-9.-]+(?::443)?\/?$/i.test(base)) throw new InputError('The deployment’s shared rate-limit store is not configured correctly.',503);
  const script = "local v = redis.call('INCR', KEYS[1]); if v == 1 then redis.call('EXPIRE', KEYS[1], 65) end; return v";
  const window = Math.floor(Date.now()/60_000);
  try {
    const res = await fetch(`${base.replace(/\/$/,'')}/pipeline`, { method:'POST', redirect:'error', cache:'no-store', signal:AbortSignal.timeout(2000),
      headers:{ Authorization:`Bearer ${token}`, 'Content-Type':'application/json' },
      body:JSON.stringify(keys.map(x => ['EVAL',script,'1',`tunnellab:rate:${window}:${x.key}`])) });
    if (!res.ok) { await res.body?.cancel(); throw new Error('Store unavailable'); }
    const counts: { result?:number }[] = JSON.parse(await boundedText(res.body, 8192));
    if (!Array.isArray(counts) || counts.length !== keys.length || counts.some(x => typeof x?.result !== 'number')) throw new Error('Invalid store response');
    if (counts.some((x,i) => x.result! > keys[i].limit)) throw new InputError('Too many requests. Wait about a minute and try again.',429);
  } catch (err) { if (err instanceof InputError && err.status === 429) throw err; throw new InputError('The shared rate limiter is unavailable. Try again shortly.',503); }
}
export async function limit(request: Request, action: string, remoteAddress?: string) {
  const local = rateLimits[action] ?? 6, client = clientBucket(request, remoteAddress);
  const keys = [{ key:`action:${action}:${client}`, limit:local }, { key:`all:${client}`, limit:26 },
    { key:`global:${action}`, limit:action === 'active' ? 12 : 60 }];
  for (const entry of keys) memoryRate(entry.key,entry.limit,60_000);
  await distributedRate(keys);
}
export async function oneActive<T>(host:string, fn:() => Promise<T>): Promise<T> {
  if (active.has(host) || active.size >= 4) throw new InputError('An authorized check is already running, or the server is busy. Try again shortly.',429);
  active.add(host);
  try { return await fn(); } finally { active.delete(host); }
}

export function deploymentOrigins(): string[] {
  return (env.TUNNELLAB_PAGES_ORIGIN ?? '').split(',').map(value => value.trim()).filter(Boolean).map(value => {
    const address = new URL(value);
    if (!['http:', 'https:'].includes(address.protocol) || address.origin !== value) {
      throw new Error('TUNNELLAB_PAGES_ORIGIN entries must be exact HTTP(S) origins with no path or trailing slash.');
    }
    return address.origin;
  });
}

export function allowedOrigin(req: Request, allowSameHost = true): string | null {
  const origin = req.headers.get('origin');
  if (!origin) return null;
  try {
    const parsed = new URL(origin);
    if (!['https:', 'http:'].includes(parsed.protocol) || parsed.origin !== origin) throw new Error();
    // For Next's integrated API, the public host may differ from its internal request URL.
    // The standalone adapter disables this fallback and relies on the exact origin list.
    if (allowSameHost && (parsed.host === new URL(req.url).host || parsed.host === req.headers.get('host'))) return origin;
    if (deploymentOrigins().includes(origin)) return origin;
  } catch { /* invalid or disallowed origin */ }
  throw new InputError('This origin is not allowed to use the TunnelLab API.', 403);
}

export async function boundedText(stream: ReadableStream<Uint8Array> | null, max: number, requestDeadline?: number) {
  if (!stream) return '';
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let bytes = 0, text = '', expired = false;
  const timer = requestDeadline ? setTimeout(() => {
    expired = true;
    void reader.cancel().catch(() => {});
  }, requestDeadline) : undefined;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (expired) throw new InputError('Request body timed out.', 408);
      if (done) break;
      bytes += value.byteLength;
      if (bytes > max) {
        void reader.cancel().catch(() => {});
        throw new InputError(requestDeadline ? 'Request body is too large.' : 'The response exceeded the size limit.', 413);
      }
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    clearTimeout(timer);
    reader.releaseLock();
  }
}

export async function bodyObject(req: Request, readBody?: () => Promise<string>): Promise<Record<string, unknown>> {
  const encoding = req.headers.get('content-encoding');
  if ((req.headers.get('content-type') || '').split(';')[0].trim().toLowerCase() !== 'application/json'
    || (encoding && encoding.toLowerCase() !== 'identity')) throw new InputError('Send uncompressed JSON requests only.', 415);
  if (Number(req.headers.get('content-length')) > REQUEST_BODY_LIMIT) throw new InputError('Request body is too large.', 413);
  let json: unknown;
  try {
    const text = readBody ? await readBody() : await boundedText(req.body, REQUEST_BODY_LIMIT, REQUEST_BODY_TIMEOUT_MS);
    json = JSON.parse(text);
  } catch (e) {
    if (e instanceof InputError) throw e;
    throw new InputError('Malformed JSON request body.');
  }
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new InputError('Expected a single lookup or check, not a batch.');
  return json as Record<string, unknown>;
}
export async function providerText(url:URL, max:number, timeout:number, extra?:Record<string,string>) {
  const res = await fetch(url,{ redirect:'error', cache:'no-store', signal:AbortSignal.timeout(timeout), headers:{ ...extra } });
  if (!res.ok) { await res.body?.cancel().catch(()=>{}); throw new Error(res.status === 429 ? 'quota' : 'provider'); }
  if (Number(res.headers.get('content-length')) > max) { await res.body?.cancel().catch(()=>{}); throw new Error('truncated'); }
  return boundedText(res.body,max);
}
