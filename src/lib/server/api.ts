import { hostname, hostInput, hostScope, InputError, publicIp } from '../validation';
import { aiEnabled, prioritize } from './ai';
import { domainWire, ipWire, normalizeHostInput, signedWire } from './contract';
import { explore, hunt } from './discovery';
import { checkHost } from './probes';
import { allowedOrigin, bodyObject, issueChallenge, limit, oneActive, requireActiveHost, requireDeploymentKey } from './security';

export const API_ACTIONS = ['ip', 'domain', 'check', 'challenge', 'analyze', 'status'] as const;
const supported = new Set<string>(API_ACTIONS);

export type ApiContext = {
  allowSameHost?: boolean;
  remoteAddress?: string;
  readBody?: () => Promise<string>;
};

export function responseHeaders(origin: string | null = null) {
  return {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    Vary: 'Origin',
    ...(origin ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Expose-Headers': 'Retry-After' } : {}),
  };
}

export function jsonError(message: string, status: number, origin: string | null = null, extra: Record<string, string> = {}) {
  return Response.json({ error: message }, { status, headers: { ...responseHeaders(origin), ...extra } });
}

export async function handleLabRequest(req: Request, action: string, context: ApiContext = {}): Promise<Response> {
  let origin: string | null = null;
  try {
    origin = allowedOrigin(req, context.allowSameHost);
    if (!supported.has(action)) return jsonError('Unknown tool endpoint.', 404, origin);

    if (req.method === 'OPTIONS') {
      const requestedMethod = req.headers.get('access-control-request-method');
      const requestedHeaders = req.headers.get('access-control-request-headers')?.split(',').map(s => s.toLowerCase().trim());
      if ((requestedMethod && requestedMethod !== 'POST') || requestedHeaders?.some(name => name !== 'content-type')) {
        return jsonError('This endpoint accepts POST requests with Content-Type: application/json.', 405, origin, { Allow: 'POST, OPTIONS' });
      }
      return new Response(null, { status: 204, headers: {
        ...responseHeaders(origin),
        Vary: 'Origin, Access-Control-Request-Method, Access-Control-Request-Headers',
        'Access-Control-Allow-Methods': 'POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Access-Control-Max-Age': '600',
      } });
    }
    if (req.method !== 'POST') return jsonError('Use POST with a JSON object.', 405, origin, { Allow: 'POST, OPTIONS' });

    await limit(req, action, context.remoteAddress);
    const value = await bodyObject(req, context.readBody);
    let result: unknown;
    switch (action) {
      case 'ip':
        result = ipWire(await hunt(publicIp(value.ip)));
        break;
      case 'domain':
        result = domainWire(await explore(hostname(value.domain)));
        break;
      case 'status':
        result = { ai: aiEnabled() };
        break;
      case 'challenge': {
        requireDeploymentKey();
        if (value.authorized !== true) throw new InputError('Confirm permission before generating a token.', 403);
        const scope = hostScope(normalizeHostInput(value).body);
        requireActiveHost(scope.hostname);
        const challenge = issueChallenge(scope);
        result = { ...challenge, expires: challenge.expiresAt };
        break;
      }
      case 'check': {
        const { legacy, body } = normalizeHostInput(value);
        const input = hostInput(body);
        if (input.mode === 'active') {
          requireDeploymentKey();
          requireActiveHost(input.hostname);
          await limit(req, 'active', context.remoteAddress);
        }
        const report = input.mode === 'active'
          ? await oneActive(input.hostname, () => checkHost(input))
          : await checkHost(input);
        result = signedWire(report, legacy);
        break;
      }
      case 'analyze':
        result = await prioritize(value);
        break;
    }
    return Response.json(result, { headers: responseHeaders(origin) });
  } catch (e) {
    const status = e instanceof InputError ? e.status : 500;
    return jsonError(
      e instanceof InputError ? e.message : 'The server could not complete this request. Try again shortly.',
      status, origin, status === 429 ? { 'Retry-After': '60' } : {},
    );
  }
}
