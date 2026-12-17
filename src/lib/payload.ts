import type { Evidence, PayloadType, Transport } from './model';
import { confirmedTypes } from './model';
import { authority, destinationName, hostname, InputError, routePath, userPort } from './validation';

export const TEMPLATES: Record<PayloadType, string> = {
  connect: 'CONNECT [host_port] [protocol][crlf]\nHost: [host_port][crlf]\nProxy-Connection: Keep-Alive[crlf]\n[crlf]',
  get: 'GET [path] [protocol][crlf]\nHost: [host_port][crlf]\nConnection: close[crlf]\n[crlf]',
  websocket: 'GET [path] [protocol][crlf]\nHost: [host_port][crlf]\nUpgrade: websocket[crlf]\nConnection: Upgrade[crlf]\nSec-WebSocket-Key: [ws_key][crlf]\nSec-WebSocket-Version: 13[crlf]\n[crlf]',
};
export type Header = { name: string; value: string };
export type EndpointFields = { type: PayloadType; host: string; port: string; transport: Transport; path: string; destination: string; destinationPort: string };
export type PayloadOutput = { raw: string; symbolic: boolean; lines: { line: string; explanation: string }[]; basis: string };
const CUSTOM_HEADERS = new Set(['accept', 'accept-language', 'user-agent', 'cache-control', 'pragma', 'x-request-id']);
const STANDARD_HEADERS = new Set(['host','connection','proxy-connection','upgrade','sec-websocket-key','sec-websocket-version',...CUSTOM_HEADERS]);
const FIELD = /^([A-Za-z0-9-]{1,50}):[ \t]*(\S(?:[ -~]{0,510}\S)?)[ \t]*$/;
const WS_KEY = 'dGhlIHNhbXBsZSBub25jZQ=='; // RFC 6455 example, only used for local syntax checks.

export function templateFor(type: PayloadType) { return TEMPLATES[type]; }
export function fieldsFor(e: Evidence): EndpointFields {
  const r = e.report;
  const target = r.connectTarget?.match(/^(\[.+\]|[^:]+):(\d+)$/);
  return { type:e.type, host:r.hostname, port:String(r.port), transport:r.transport, path:r.path,
    destination:target?.[1].replace(/^\[|\]$/g, '') || '', destinationPort:target?.[2] || '443' };
}
function fieldSet(form: EndpointFields, symbolic = false) {
  const host = symbolic ? 'service.example.com' : hostname(form.host);
  const port = symbolic ? 443 : userPort(form.port);
  const path = routePath(form.path);
  const dest = form.type === 'connect' ? (symbolic ? 'destination.example.com' : destinationName(form.destination)) : host;
  const destPort = form.type === 'connect' ? (symbolic ? 443 : userPort(form.destinationPort)) : port;
  return { host, port, path, dest, destPort, address: authority(dest, destPort) };
}
export function matchingEvidence(e: Evidence | undefined, f: EndpointFields): boolean {
  if (!e || e.type !== f.type || !confirmedTypes(e.report).includes(f.type)) return false;
  try {
    const d = fieldSet(f), r = e.report;
    return d.host === r.hostname && d.port === r.port && f.transport === r.transport &&
      (f.type === 'connect' ? d.address === r.connectTarget : d.path === r.path);
  } catch { return false; }
}
function markers(template: string): string {
  return template.replace(/\[crlf\](?:\r?\n)?/g, '\r\n').replace(/\r?\n/g, '\r\n');
}
function expand(template: string, fields: ReturnType<typeof fieldSet>, key: string): string {
  const values: Record<string, string> = { host_port:fields.address, host:fields.dest, port:String(fields.destPort), path:fields.path, protocol:'HTTP/1.1', ws_key:key };
  return markers(template).replace(/\[([a-z_]+)\]/gi, (_, token: string) => {
    if (!(token in values) || !Object.hasOwn(values, token)) throw new InputError(`Unknown placeholder: [${token}].`);
    return values[token];
  });
}
function lintLines(raw: string, type: PayloadType, fields?: ReturnType<typeof fieldSet>): { line: string; explanation: string }[] {
  if (raw.length > 5000) throw new InputError('Keep the payload under 5,000 characters.');
  if (!raw.endsWith('\r\n\r\n') || raw.indexOf('\r\n\r\n') !== raw.length - 4) throw new InputError('Use one request only and end with a blank line ([crlf][crlf]). Do not add a message body.');
  const [start, ...rows] = raw.slice(0,-4).split('\r\n');
  if (rows.length < 1 || rows.length > 15) throw new InputError('Use one to fifteen header lines.');
  const first = /^(GET|CONNECT) (\S+) HTTP\/1\.1$/.exec(start);
  if (!first || first[1] !== (type === 'connect' ? 'CONNECT' : 'GET')) throw new InputError('The request line must use the method for the selected type and end in HTTP/1.1.');
  if (type === 'connect') {
    const match = /^(\[[a-f0-9:]+\]|[a-zA-Z0-9.-]+):(\d{1,5})$/.exec(first[2]);
    if (!match) throw new InputError('CONNECT requires a destination in host:port form.');
    const target = authority(destinationName(match[1]), userPort(match[2]));
    if (fields && target !== fields.address) throw new InputError('The CONNECT destination must match the selected destination and port.');
  } else {
    const path = routePath(first[2]);
    if (fields && path !== fields.path) throw new InputError('The request path must match the selected path.');
  }
  const result = [{ line:start, explanation: type === 'connect' ? 'Requests a tunnel to the destination authority through your authorized proxy.' : type === 'websocket' ? 'Requests an HTTP/1.1 upgrade at the selected application path.' : 'Requests a resource at the selected path using HTTP/1.1.' }];
  const explanations: Record<string,string> = {
    host: 'Identifies the intended destination. This must match the configured endpoint authority.',
    connection: 'Tells this connection to close after HTTP, or marks an Upgrade on this connection.',
    'proxy-connection': 'Optional legacy proxy persistence hint. It does not grant proxy access.',
    upgrade: 'Asks to switch the connection from HTTP to the WebSocket protocol.',
    'sec-websocket-key': 'A Base64-encoded, 16-byte nonce. A WebSocket client must regenerate it per handshake.',
    'sec-websocket-version': 'Selects the standardized WebSocket protocol version 13.',
  };
  const headers = new Map<string, string>();
  for (const row of rows) {
    const m = FIELD.exec(row);
    if (!m) throw new InputError('Write each header as Name: value, without empty values or folded lines.');
    const key = m[1].toLowerCase(), value = m[2];
    if (!STANDARD_HEADERS.has(key)) throw new InputError('This header is not allowed in the lab. Put credentials in the Android app’s dedicated authentication fields.');
    if (headers.has(key)) throw new InputError(`Use only one ${m[1]} header.`);
    headers.set(key,value);
    result.push({ line:row, explanation:explanations[key] || 'An optional request preference or identifier. It does not add a server capability.' });
  }
  const hostHeader = headers.get('host');
  if (!hostHeader) throw new InputError('Add one Host header.');
  const h = /^(\[[a-f0-9:]+\]|[a-zA-Z0-9.-]+)(?::(\d{1,5}))?$/.exec(hostHeader);
  if (!h) throw new InputError('Host must contain a hostname or public address, with an optional port.');
  const normalizedHost = destinationName(h[1]);
  if (h[2]) userPort(h[2]);
  if (fields && (normalizedHost !== fields.dest || !h[2] || Number(h[2]) !== fields.destPort))
    throw new InputError('Host must match the selected authority, including port. Use [host_port].');
  if (type === 'connect' && hostHeader.toLowerCase() !== first[2].toLowerCase()) throw new InputError('CONNECT Host must match its request destination exactly.');
  const connection = headers.get('connection')?.toLowerCase();
  if (type === 'websocket') {
    if (headers.get('upgrade')?.toLowerCase() !== 'websocket' || connection !== 'upgrade' || headers.get('sec-websocket-version') !== '13' || !/^[A-Za-z0-9+/]{21}[AQgw]==$/.test(headers.get('sec-websocket-key') || ''))
      throw new InputError('WebSocket requires Upgrade: websocket, Connection: Upgrade, version 13 and a 16-byte Base64 key. Use [ws_key] for a new key.');
  } else if (headers.has('upgrade') || headers.has('sec-websocket-version') || headers.has('sec-websocket-key') || (connection && !['keep-alive','close'].includes(connection))) {
    throw new InputError('WebSocket headers may only be used in a WebSocket Upgrade request.');
  }
  if (headers.has('proxy-connection') && (type !== 'connect' || !/^(keep-alive|close)$/i.test(headers.get('proxy-connection')!)))
    throw new InputError('Proxy-Connection is only allowed as a CONNECT persistence hint.');
  result.push({ line:'[blank line]', explanation:'The empty CRLF line terminates the request headers.' });
  return result;
}
function addHeaders(raw: string, headers: Header[]): string {
  if (headers.length > 6) throw new InputError('You can add up to six custom headers.');
  const suffix = headers.filter(h => h.name.trim() || h.value.trim()).map(h => {
    const row = `${h.name.trim()}: ${h.value.trim()}`;
    const match = FIELD.exec(row);
    if (!match || !CUSTOM_HEADERS.has(match[1].toLowerCase())) throw new InputError('Custom headers must have a value and use Accept, Accept-Language, User-Agent, Cache-Control, Pragma or X-Request-Id.');
    return row;
  });
  if (!suffix.length) return raw;
  if (!raw.endsWith('\r\n\r\n')) throw new InputError('End the template with a blank line before adding headers.');
  return `${raw.slice(0,-2)}${suffix.join('\r\n')}\r\n\r\n`;
}
function freshKey(): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}

export function generatePayload(f: EndpointFields, template: string, headers: Header[], manual: boolean, e?: Evidence, requireBound = false): PayloadOutput {
  if (!template.trim()) throw new InputError('Enter a payload template.');
  const symbolic = !requireBound && !f.host.trim();
  const fields = fieldSet(f, symbolic);
  const verified = matchingEvidence(e,f);
  if (!symbolic && !verified && !manual) throw new InputError('Use a matching confirmed test or confirm this capability yourself for an authorized endpoint.');
  const clean = template.trimEnd() + (template.endsWith('\n\n') && !template.trimEnd().endsWith('[crlf]') ? '\n\n' : '');
  // Keep real CRLF endings in raw templates, and ignore whitespace after a final marker.
  const source = clean.endsWith('[crlf]') ? clean : template;
  const generated = addHeaders(expand(source, fields, symbolic ? WS_KEY : f.type === 'websocket' ? freshKey() : WS_KEY), headers);
  const explanations = lintLines(generated, f.type, fields);
  const original = addHeaders(markers(source), headers);
  const symbolicLines = original.slice(0,-4).split('\r\n');
  return { raw:symbolic ? original.replace(/\r\n/g,'[crlf]\n').trimEnd() : generated, symbolic,
    lines:symbolic ? explanations.map((x,i) => ({...x,line:symbolicLines[i] ?? x.line})) : explanations,
    basis: symbolic ? 'Educational template · no endpoint selected' : verified ? 'Matching Host Checker result' : 'Capability supplied by you · unverified by TunnelLab' };
}

export function reviewPayload(input: string, type: PayloadType): { ok: boolean; text: string } {
  try {
    if (!input.trim()) throw new InputError('Paste a payload to review.');
    const source = input.trimEnd().endsWith('[crlf]') ? input.trimEnd() : input;
    const dummy = { host:'service.example.com', port:443, path:'/', dest:'destination.example.com', destPort:443, address:'destination.example.com:443' };
    lintLines(expand(source, dummy, WS_KEY), type);
    return { ok:true, text:'The request has valid basic syntax. This does not show that an endpoint accepts it.' };
  } catch (e) { return { ok:false, text:e instanceof InputError ? e.message : 'The request could not be parsed.' }; }
}
