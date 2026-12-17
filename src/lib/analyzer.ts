import type { HostReport } from './model';

export const ACTIONS = {
  dns_records: { title:'Review the DNS records', body:'Check the hostname spelling and public A/AAAA records in Domain Explorer. An unresolved or restricted address prevents an active test.', page:'domain' },
  verify_endpoint: { title:'Verify an endpoint you control', body:'Publish the scoped HTTPS authorization file to enable TCP, HTTP and TLS testing. Passive DNS data alone is not permission to connect.', page:'host' },
  fix_proof: { title:'Check the authorization file', body:'Serve the exact, unexpired token as text/plain via valid HTTPS on port 443, at the specified path, without a redirect. Regenerate it if the test scope changed.', page:'host' },
  verify_port: { title:'Check the selected port on the server', body:'Confirm the service is listening on this port and its firewall allows the checker. A timeout does not establish that the service is down.', page:'host' },
  fix_tls: { title:'Review the TLS service and chain', body:'Check the selected transport, certificate hostname, validity dates and intermediate chain. Do not disable certificate verification to work around errors.', page:'host' },
  review_route: { title:'Check the application path', body:'Review the server route and method settings. TunnelLab does not follow redirects, and a valid HTTP response need not allow tunnelling.', page:'host' },
  use_auth: { title:'Ask the endpoint administrator about authentication', body:'Use the credentials your administrator authorizes, entered in the client’s dedicated fields. Do not paste them into TunnelLab payloads or history.' },
  enable_connect: { title:'Confirm the proxy policy', body:'Only the selected self-target was attempted. Ask your proxy administrator whether CONNECT is permitted for it. An open TCP port is not a proxy.', page:'host' },
  enable_ws: { title:'Review WebSocket upgrade handling', body:'Confirm the configured WebSocket path and whether the reverse proxy forwards Upgrade and Connection. An ordinary GET response is not an upgrade.', page:'host' },
  choose_protocol: { title:'Test only the protocol you intend to use', body:'If this is your endpoint, explicitly authorize CONNECT or WebSocket and generate a new scoped verification token. A normal website may not support either.', page:'host' },
  review_template: { title:'Open a template backed by this result', body:'Use only the confirmed method, authority and path. A successful probe is not a guarantee of Android app compatibility.', page:'payload' },
} as const;
export type ActionId = keyof typeof ACTIONS;
export type Focus = 'summary' | 'failure' | 'next';
export const FOCUS:Record<Focus,string> = { summary:'Summarize the run',failure:'Explain failures',next:'Suggest the next test' };
export function actionIds(report:HostReport, focus:Focus='summary'):ActionId[] {
  const by = (type:string) => report.checks.find(c=>c.type===type);
  const failed = (type:string) => ['unavailable','timed-out','unsupported'].includes(by(type)?.status || '');
  if (by('dns')?.status !== 'available') return ['dns_records'];
  if (report.authorization === 'not-verified') return ['fix_proof'];
  if (report.authorization === 'dns-only') return ['verify_endpoint'];
  const ids:ActionId[] = [];
  if (failed('tcp')) ids.push('verify_port');
  if (failed('tls')) ids.push('fix_tls');
  if (report.checks.some(c=>c.status==='auth-required')) ids.push('use_auth');
  if (failed('connect')) ids.push('enable_connect');
  if (failed('websocket')) ids.push('enable_ws');
  if (failed('http') || (by('http')?.httpStatus ?? 0) >= 300 && (by('http')?.httpStatus ?? 0)<400) ids.push('review_route');
  const generic:ActionId[] = [];
  if (report.checks.some(c=>c.status==='available' && (c.type==='connect'||c.type==='websocket'||c.type==='http' && (c.httpStatus??0)>=200 && (c.httpStatus??0)<300))) generic.push('review_template');
  if (by('tcp')?.status==='available' && !report.connect && !report.websocket) generic.push('choose_protocol');
  if (focus==='failure' && ids.length) return ids;
  if (focus==='next' && generic.length && ids.length===0) return [...generic].reverse();
  return [...ids,...generic];
}
