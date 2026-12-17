import ipaddr from 'ipaddr.js';
import { PORTS, type HostInput, type HostScope } from './model';

export class InputError extends Error {
  constructor(message: string, public status = 400) { super(message); this.name = 'InputError'; }
}

export function hostname(input: unknown): string {
  if (typeof input !== 'string' || input.length > 254) throw new InputError('Enter a public hostname.');
  const name = input.trim().toLowerCase().replace(/\.$/, '');
  if (name.length > 253 || name.length < 3 || !/^[a-z0-9.-]+$/.test(name) || !name.includes('.'))
    throw new InputError('Use a hostname such as example.com, without a scheme, port or path.');
  const labels = name.split('.');
  if (!labels.every(s => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(s)) || !/^[a-z]/.test(labels.at(-1)!))
    throw new InputError('This hostname has invalid DNS labels. Use ASCII or Punycode.');
  if (/(?:^|\.)(?:local|localhost|internal|localdomain|lan|home|corp|onion|test|invalid|example|alt|arpa)$/.test(name))
    throw new InputError('Local, private and reserved hostnames are not allowed.');
  return name;
}

export function publicIp(value: unknown): string {
  if (typeof value !== 'string' || value.length > 60 || /[\s%\[\]/]/.test(value.trim())) throw new InputError('Enter one IPv4 or IPv6 address.');
  const addr = value.trim();
  // Avoid permissive numeric IPv4 spellings and zone IDs. Reject v4-mapped v6 as a separate range.
  if (!addr.includes(':') && !/^(?:0|[1-9][0-9]{0,2})(?:\.(?:0|[1-9][0-9]{0,2})){3}$/.test(addr)) throw new InputError('Enter one valid IPv4 or IPv6 address.');
  if (addr.includes(':') && !/^[a-fA-F0-9:.]+$/.test(addr)) throw new InputError('Enter one valid IPv6 address.');
  if (addr.includes(':') && addr.includes('.') && !/:(?:0|[1-9][0-9]{0,2})(?:\.(?:0|[1-9][0-9]{0,2})){3}$/.test(addr)) throw new InputError('Enter one valid IPv6 address.');
  let parsed: ipaddr.IPv4 | ipaddr.IPv6;
  try { parsed = ipaddr.parse(addr); } catch { throw new InputError('Enter one valid IPv4 or IPv6 address.'); }
  if (parsed.range() !== 'unicast') throw new InputError('Private, reserved and special-purpose IP addresses are not allowed.');
  if (parsed.kind() === 'ipv4') {
    const v4 = parsed as ipaddr.IPv4;
    if (['192.0.0.0/24','192.88.99.0/24','192.31.196.0/24','192.52.193.0/24','192.175.48.0/24'].some(range => v4.match(ipaddr.parseCIDR(range) as [ipaddr.IPv4,number])))
      throw new InputError('Special-purpose IPv4 ranges are not allowed.');
  } else {
    const v6 = parsed as ipaddr.IPv6;
    if (!v6.match(ipaddr.parse('2000::') as ipaddr.IPv6, 3) || ['2001::/23', '2001:db8::/32','2002::/16','3fff::/20'].some(range => v6.match(ipaddr.parseCIDR(range) as [ipaddr.IPv6, number])))
      throw new InputError('Only globally routable IPv6 unicast addresses are allowed.');
  }
  return parsed.toString();
}

export function destinationName(input: unknown): string {
  if (typeof input !== 'string') throw new InputError('Enter the destination hostname or public IP.');
  const value = input.trim().replace(/^\[([a-fA-F0-9:.]+)\]$/, '$1');
  return value.includes(':') || /^[\d.]+$/.test(value) ? publicIp(value) : hostname(value);
}
export function authority(host: string, port: number | string): string {
  return `${host.includes(':') ? `[${host}]` : host}:${port}`;
}
export function userPort(input: unknown): number {
  const port = typeof input === 'number' ? input : typeof input === 'string' && /^\d{1,5}$/.test(input) ? Number(input) : -1;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new InputError('Enter a port between 1 and 65535.');
  return port;
}
export function routePath(value: unknown): string {
  if (typeof value !== 'string' || value.length > 160 || !/^\/(?:[A-Za-z0-9._~-]+(?:\/[A-Za-z0-9._~-]+)*\/?)?$/.test(value) || value.split('/').some(s => s === '.' || s === '..'))
    throw new InputError('Enter a path like / or /socket, without a query, whitespace or URL.');
  return value;
}

export function hostScope(value: Record<string, unknown>): HostScope {
  const port = userPort(value.port);
  if (!PORTS.some(p => p === port)) throw new InputError('Choose one of the allowed ports: 80, 443, 3128, 8080 or 8443.');
  if (value.transport !== 'http' && value.transport !== 'https') throw new InputError('Choose HTTP or HTTPS transport.');
  if (value.connect != null && typeof value.connect !== 'boolean' || value.websocket != null && typeof value.websocket !== 'boolean')
    throw new InputError('Invalid protocol selection.');
  return { hostname: hostname(value.hostname), port, transport: value.transport, path: routePath(value.path ?? '/'), connect: value.connect === true, websocket: value.websocket === true };
}

export function hostInput(value: Record<string, unknown>): HostInput {
  const scope = hostScope(value);
  if (value.mode === 'dns') return { ...scope, mode: 'dns', connect: false, websocket: false };
  if (value.mode !== 'active') throw new InputError('Choose a test mode.');
  if (value.authorized !== true) throw new InputError('Confirm permission for the endpoint and the selected methods.', 403);
  if (typeof value.proof !== 'string' || !/^tl1\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]{43}$/.test(value.proof) || value.proof.length > 800) throw new InputError('Generate and publish an authorization token first.', 403);
  return { ...scope, mode: 'active', authorized: true, proof: value.proof };
}
