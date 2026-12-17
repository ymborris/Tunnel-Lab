import type { ActionId } from '../analyzer';
import type {
  CheckResult, DiscoveryCandidate, DomainResult, HostReport, IpResult, SourceStatus, Status,
} from '../model';
import { hostname, InputError } from '../validation';
import { signLegacyReport, signReport, verifyLegacyReport, verifyReport } from './security';

// The earlier downloadable frontend used short wire names. Keep those clients connected without
// duplicating the engine or changing which checks are allowed. New clients use the typed model.
const source = (item: SourceStatus) => ({ ...item, state: item.status });
const candidate = (item: DiscoveryCandidate) => ({ ...item, detail: item.rationale });
export function ipWire(data: IpResult) {
  return { ...data, names: data.candidates.map(candidate), sources: data.sources.map(source) };
}
export function domainWire(data: DomainResult) {
  return {
    ...data,
    names: data.subdomains.map(candidate),
    ct: source(data.certificateSource),
    certs: data.certificates.map(({ names, issuer, notBefore, notAfter }) => ({ names, issuer, from: notBefore, to: notAfter })),
    records: data.records.map(row => ({ ...row, source: source(row.source) })),
  };
}

export function normalizeHostInput(body: Record<string, unknown>) {
  const legacy = !Object.hasOwn(body, 'hostname') && Object.hasOwn(body, 'host');
  if (Object.hasOwn(body, 'hostname') && Object.hasOwn(body, 'host') && hostname(body.hostname) !== hostname(body.host)) {
    throw new InputError('Send only one hostname.');
  }
  return { legacy, body: legacy ? { ...body, hostname: body.host } : body };
}

const legacyStatus = {
  available: 'available', unavailable: 'unavailable', 'timed-out': 'timeout',
  'auth-required': 'auth', unsupported: 'unsupported', 'not-tested': 'skip',
} as const satisfies Record<Status, string>;
const currentStatus = {
  available: 'available', unavailable: 'unavailable', timeout: 'timed-out',
  auth: 'auth-required', unsupported: 'unsupported', skip: 'not-tested',
} as const satisfies Record<(typeof legacyStatus)[Status], Status>;
const legacyAuth = { 'dns-only': 'dns', 'not-verified': 'unverified', verified: 'verified' } as const;
const currentAuth = { dns: 'dns-only', unverified: 'not-verified', verified: 'verified' } as const;

function legacyShape(report: HostReport) {
  const { hostname, addresses, pinned, authorization, checks, connectTarget, ...scope } = report;
  return {
    ...scope, host: hostname, ips: addresses, ip: pinned, authorization: legacyAuth[authorization], destination: connectTarget,
    checks: checks.map(({ code: _errorCode, httpStatus, status, ...check }) => ({
      ...check, status: legacyStatus[status], code: httpStatus,
    })),
  };
}

type LegacyReport = ReturnType<typeof legacyShape>;
export function signedWire(report: HostReport, legacy: boolean) {
  if (!legacy) return { report, signature: signReport(report) };
  const compatible = legacyShape(report);
  return { report: compatible, signature: signLegacyReport(compatible) };
}

export function authenticatedReport(value: unknown, signature: unknown): { report: HostReport; legacy: boolean } | null {
  if (verifyReport(value, signature) && typeof value.hostname === 'string' && Array.isArray(value.addresses)) {
    return { report: value, legacy: false };
  }
  if (!verifyLegacyReport(value, signature)) return null;
  // Only server-issued legacy shapes enter this branch. The HMAC context is distinct from the
  // current report and from the ownership token; client-supplied checks are never trusted.
  const { host, ips, ip, destination, authorization, checks, ...scope } = value as LegacyReport;
  const currentChecks: CheckResult[] = checks.map(({ code, status, ...check }) => ({
    ...check, status: currentStatus[status], httpStatus: code,
  }));
  return { report: {
    ...scope, hostname: host, addresses: ips, pinned: ip, connectTarget: destination,
    authorization: currentAuth[authorization], checks: currentChecks,
  }, legacy: true };
}

const earlierActionId = {
  dns_records: 'dns', verify_endpoint: 'verify', fix_proof: 'proof', verify_port: 'port',
  fix_tls: 'tls', review_route: 'route', use_auth: 'auth', enable_connect: 'proxy',
  enable_ws: 'ws', choose_protocol: 'next', review_template: 'template',
} satisfies Record<ActionId, string>;
export const wireActionIds = (ids: ActionId[], legacy: boolean) => legacy ? ids.map(id => earlierActionId[id]) : ids;
