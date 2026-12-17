export const PORTS = [443, 80, 8080, 8443, 3128] as const;
export const PAYLOAD_TYPES = ['connect', 'get', 'websocket'] as const;
export type PayloadType = typeof PAYLOAD_TYPES[number];
export type Transport = 'https' | 'http';
export type CheckKind = 'dns' | 'tcp' | 'http' | 'tls' | 'connect' | 'websocket';
export type Status = 'available' | 'unavailable' | 'timed-out' | 'auth-required' | 'unsupported' | 'not-tested';
export const STATUS_LABEL: Record<Status, string> = {
  available: 'Available', unavailable: 'Unavailable', 'timed-out': 'Timed out', 'auth-required': 'Authentication required',
  unsupported: 'Unsupported', 'not-tested': 'Not tested',
};
export const CHECKS: { id: CheckKind; label: string; meaning: string }[] = [
  { id: 'dns', label: 'DNS resolution', meaning: 'Looks up the public IP addresses published for the hostname.' },
  { id: 'tcp', label: 'TCP connection', meaning: 'Opens a socket on the selected port. This is not a proxy test.' },
  { id: 'http', label: 'HTTP response', meaning: 'Sends one GET to the selected path. A response is not evidence of tunnelling.' },
  { id: 'tls', label: 'TLS & certificate', meaning: 'Checks encryption, certificate trust, expiry and hostname matching.' },
  { id: 'connect', label: 'HTTP CONNECT', meaning: 'Asks the verified proxy to open a tunnel back to its own vetted public IP on port 443, then closes without sending data.' },
  { id: 'websocket', label: 'WebSocket Upgrade', meaning: 'Validates the upgrade status and handshake key at the selected path, then closes without sending a message.' },
];
export const PAYLOAD_LABEL: Record<PayloadType, string> = { connect: 'HTTP CONNECT', get: 'HTTP GET', websocket: 'WebSocket Upgrade' };

export type SourceStatus = { name: string; status: 'ok' | 'empty' | 'limited' | 'unavailable'; detail: string; at: string };
export type DiscoveryCandidate = {
  name: string;
  sources: string[];
  confidence: 'High' | 'Medium' | 'Low';
  rationale: string;
  at: string;
};
export type IpResult = {
  ip: string; at: string;
  candidates: DiscoveryCandidate[]; sources: SourceStatus[];
};
export type RecordType = 'A' | 'AAAA' | 'CNAME' | 'NS' | 'MX';
export type DnsGroup = { type: RecordType; items: { value: string; ttl?: number }[]; source: SourceStatus };
export type Certificate = { issuer: string; names: string[]; notBefore?: string; notAfter?: string; source: string; at: string };
export type DomainResult = {
  domain: string; at: string; records: DnsGroup[]; certificates: Certificate[];
  subdomains: DiscoveryCandidate[]; certificateSource: SourceStatus;
};
export type HostScope = {
  hostname: string; port: number; transport: Transport; path: string; connect: boolean; websocket: boolean;
};
export type HostInput = HostScope & { mode: 'dns' | 'active'; authorized?: boolean; proof?: string };
export type CheckResult = {
  type: CheckKind; status: Status; detail: string; ms?: number; code?: string; httpStatus?: number;
  meta?: Record<string, string>;
};
export type HostReport = HostScope & {
  id: string; at: string; addresses: string[]; pinned?: string;
  authorization: 'dns-only' | 'not-verified' | 'verified';
  notice?: string; checks: CheckResult[]; connectTarget?: string;
};
export type SignedReport = { report: HostReport; signature: string };
export type Challenge = { value: string; url: string; expiresAt: string };
export type HistoryEntry =
  | { id: string; kind: 'host'; data: SignedReport }
  | { id: string; kind: 'ip'; data: IpResult }
  | { id: string; kind: 'domain'; data: DomainResult };
export const HISTORY_LABEL = { host: 'Host check', ip: 'IP lookup', domain: 'Domain lookup' };
export const entryTime = (x: HistoryEntry) => x.kind === 'host' ? x.data.report.at : x.data.at;
export const entryTarget = (x: HistoryEntry) => x.kind === 'host' ? x.data.report.hostname : x.kind === 'ip' ? x.data.ip : x.data.domain;
export type Evidence = { report: HostReport; type: PayloadType };
export type Seed = {
  id?: string; input?: string; report?: HostScope; entry?: HistoryEntry; evidence?: Evidence; repeat?: boolean;
  draft?: { type: PayloadType; host: string; port: string; path: string; transport: Transport; destination: string; destinationPort: string; template: string; headers: { name: string; value: string }[]; manual: boolean };
};

export function entryOutcome(entry: HistoryEntry): { text: string; tone: 'good' | 'neutral' | 'warn' | 'bad' } {
  if (entry.kind === 'host') {
    const r = entry.data.report;
    if (r.authorization === 'not-verified') return { text: 'Authorization required', tone: 'warn' };
    const valid = r.checks.filter(c => c.status !== 'not-tested');
    if (valid.every(c => c.status === 'available')) return { text: r.authorization === 'dns-only' ? 'DNS resolved' : 'Checks passed', tone: 'good' };
    if (valid.some(c => c.status === 'available')) return { text: 'Mixed results', tone: 'warn' };
    return { text: valid[0] ? STATUS_LABEL[valid[0].status] : 'No results', tone: 'bad' };
  }
  const found = entry.kind === 'ip' ? entry.data.candidates.length : entry.data.records.reduce((n,r) => n + r.items.length, 0) + entry.data.subdomains.length + entry.data.certificates.length;
  const errors = entry.kind === 'ip' ? entry.data.sources : [entry.data.certificateSource, ...entry.data.records.map(r => r.source)];
  if (!found && errors.some(r => r.status === 'unavailable' || r.status === 'limited')) return { text: 'Source limited', tone: 'warn' };
  return { text: found ? `${found} ${found === 1 ? 'result' : 'results'}` : 'No results', tone: found ? 'good' : 'neutral' };
}

export function confirmedTypes(r: HostReport): PayloadType[] {
  if (r.authorization !== 'verified') return [];
  return r.checks.flatMap(c => {
    if (c.status !== 'available') return [];
    if (c.type === 'http' && c.httpStatus && c.httpStatus >= 200 && c.httpStatus < 300) return ['get'];
    if (c.type === 'connect' && r.connectTarget) return ['connect'];
    if (c.type === 'websocket') return ['websocket'];
    return [];
  });
}
