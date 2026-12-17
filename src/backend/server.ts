import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { API_ACTIONS, handleLabRequest, jsonError, responseHeaders } from '../lib/server/api';
import {
  activeHostAllowlist, deploymentOrigins, hasStableSigningKey, REQUEST_BODY_LIMIT, REQUEST_BODY_TIMEOUT_MS,
} from '../lib/server/security';
import { InputError } from '../lib/validation';

export const API_VERSION = '1.0.0';
const MAX_HEADER_BYTES = 8_192;

// Read only when the shared handler asks for JSON, after origin and rate checks. Stop consuming
// on limit/timeout without immediately destroying the socket, so a useful 4xx can be sent.
function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const buffers: Buffer[] = [];
    let bytes = 0;
    let settled = false;
    const timer = setTimeout(() => finish(new InputError('Request body timed out.', 408)), REQUEST_BODY_TIMEOUT_MS);
    function finish(error?: InputError) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      req.off('data', onData).off('end', onEnd).off('aborted', onAbort).off('error', onAbort);
      if (error) {
        req.pause();
        reject(error);
      } else resolve(Buffer.concat(buffers, bytes).toString('utf8'));
    }
    function onData(chunk: Buffer) {
      bytes += chunk.length;
      if (bytes > REQUEST_BODY_LIMIT) finish(new InputError('Request body is too large.', 413));
      else buffers.push(chunk);
    }
    function onEnd() { finish(); }
    function onAbort() { finish(new InputError('The request body was interrupted.', 400)); }
    req.on('end', onEnd).on('aborted', onAbort).on('error', onAbort).on('data', onData);
    if (req.destroyed && !req.readableEnded) onAbort();
    else if (req.readableEnded) onEnd();
  });
}

function webHeaders(req: IncomingMessage) {
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) {
    if (Array.isArray(value)) for (const item of value) headers.append(name, item);
    else if (value !== undefined) headers.set(name, value);
  }
  return headers;
}

async function send(req: IncomingMessage, res: ServerResponse, response: Response) {
  if (res.destroyed || res.writableEnded) return;
  const bytes = response.body ? Buffer.from(await response.arrayBuffer()) : null;
  if (res.destroyed || res.writableEnded) return;
  res.statusCode = response.status;
  for (const [name, value] of response.headers) res.setHeader(name, value);
  if (bytes !== null) res.setHeader('Content-Length', bytes.length);
  if (!req.complete || response.status === 408 || response.status === 413) res.setHeader('Connection', 'close');
  res.end(req.method === 'HEAD' ? undefined : bytes ?? undefined);
}

async function route(req: IncomingMessage): Promise<Response> {
  const target = req.url ?? '';
  // Only literal local paths are accepted; the server never forwards requests as a proxy.
  if (target === '/' || target === '/healthz') {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return jsonError('Use GET or HEAD.', 405, null, { Allow: 'GET, HEAD' });
    }
    return Response.json(target === '/healthz' ? { status: 'ok' } : {
      service: 'TunnelLab AI API', version: API_VERSION, health: '/healthz',
      routes: API_ACTIONS.map(action => `POST /api/lab/${action}`),
    }, { headers: responseHeaders() });
  }
  const match = /^\/api\/lab\/([a-z-]{1,24})\/?$/.exec(target);
  if (!match) return jsonError('Route not found.', 404);

  // A fixed synthetic origin is used by this adapter; Host and Forwarded headers cannot grant CORS.
  const method = req.method === 'OPTIONS' || req.method === 'POST' ? req.method : 'GET';
  const request = new Request(`http://tunnellab.invalid/api/lab/${match[1]}`, { method, headers: webHeaders(req) });
  return handleLabRequest(request, match[1], {
    allowSameHost: false,
    remoteAddress: req.socket.remoteAddress,
    readBody: () => readBody(req),
  });
}

export function validateDeploymentConfig() {
  deploymentOrigins();
  activeHostAllowlist();
  if (process.env.TUNNELLAB_SIGNING_SECRET && !hasStableSigningKey()) {
    throw new Error('TUNNELLAB_SIGNING_SECRET must be at least 32 characters.');
  }
  const trustedHeader = process.env.TUNNELLAB_TRUSTED_IP_HEADER;
  if (trustedHeader && !/^[a-z0-9-]{1,64}$/i.test(trustedHeader)) {
    throw new Error('TUNNELLAB_TRUSTED_IP_HEADER must be a valid HTTP header name.');
  }
  const redis = process.env.TUNNELLAB_REDIS_URL;
  const token = process.env.TUNNELLAB_REDIS_TOKEN;
  if ((redis || token) && (!redis || !token || !/^https:\/\/[a-z0-9.-]+(?::443)?\/?$/i.test(redis))) {
    throw new Error('Set both a shared rate-limit HTTPS origin and its server-side token, or leave both unset.');
  }
}

export function createLabServer() {
  validateDeploymentConfig();
  const server = createServer({
    maxHeaderSize: MAX_HEADER_BYTES,
    headersTimeout: 5_000,
    requestTimeout: 10_000,
    keepAliveTimeout: 5_000,
    connectionsCheckingInterval: 1_000,
  }, (req, res) => {
    req.on('error', () => { /* A disconnected client is not a server exception. */ });
    res.on('error', () => { /* No request payload is logged. */ });
    void route(req).then(response => send(req, res, response)).catch(() => {
      if (res.headersSent) { res.destroy(); return; }
      void send(req, res, jsonError('The server could not complete this request.', 500)).catch(() => res.destroy());
    });
  });
  server.maxConnections = 128;
  server.maxRequestsPerSocket = 100;
  server.on('connect', (_req, socket) => socket.destroy());
  server.on('upgrade', (_req, socket) => socket.destroy());
  return server;
}
