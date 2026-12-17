import type { Certificate, DiscoveryCandidate, DnsGroup, DomainResult, IpResult, RecordType, SourceStatus } from '../model';
import { hostname, publicIp } from '../validation';
import { dns, emptyDns, slowDns } from './dns';
import { providerText } from './security';

const ago = () => new Date().toISOString();
const cache = new Map<string,{ expires:number; data:unknown }>();
const pending = new Map<string,Promise<unknown>>();
const source = (name:string, status:SourceStatus['status'], detail:string):SourceStatus => ({ name, status, detail, at:ago() });
function limited(name:string, err:unknown): SourceStatus {
  const quota = err instanceof Error && err.message === 'quota';
  const large = err instanceof Error && (err.message === 'truncated' || err.message.includes('size limit'));
  return source(name,quota || large ? 'limited' : 'unavailable',quota ? 'Provider quota reached. Other sources are shown if available.' : large ? 'The source returned more data than the lookup allows.' : 'The provider did not return a usable response. Try again later.');
}
async function cached<T>(key:string, run:()=>Promise<T>, ttl=600_000): Promise<T> {
  const old = cache.get(key);
  if (old && old.expires > Date.now()) return old.data as T;
  if (pending.has(key)) return pending.get(key)! as Promise<T>;
  const p = run(); pending.set(key,p);
  try {
    const data = await p;
    if (cache.size >= 160) cache.delete(cache.keys().next().value!);
    cache.set(key,{ expires:Date.now()+ttl, data });
    return data;
  } finally { pending.delete(key); }
}
function candidateName(raw:unknown):string | undefined { try { return hostname(raw); } catch { return undefined; } }
function fields(raw:unknown): string[] {
  return typeof raw === 'string' ? raw.split(/[\n,]/).slice(0,200).map(s=>s.trim()).filter(Boolean) : [];
}
function providerDate(v:unknown):string | undefined {
  if (typeof v !== 'string' || v.length > 35) return undefined;
  const date = new Date(v.endsWith('Z') || /[+-]\d\d:\d\d$/.test(v) ? v : `${v}Z`);
  return Number.isFinite(date.valueOf()) ? date.toISOString() : undefined;
}
function clean(value:unknown, size=155) { return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f-\u009f]/g,'').slice(0,size) : ''; }

type CrtRow = { name_value?:unknown; common_name?:unknown; issuer_name?:unknown; not_before?:unknown; not_after?:unknown };
async function crtSearch(query:string, subdomains=false): Promise<CrtRow[]> {
  const url = new URL('https://crt.sh/');
  url.searchParams.set('q',subdomains ? `%.${query}` : query);
  url.searchParams.set('output','json');
  const text = await providerText(url,1_200_000,4400,{ Accept:'application/json' });
  const data = JSON.parse(text || '[]');
  if (!Array.isArray(data)) throw new Error('Invalid certificate search response');
  return data.filter(row=>row && typeof row === 'object').slice(0,1800);
}
async function ipCt(ip:string):Promise<{ names:string[]; result:SourceStatus }> {
  const name = 'crt.sh · exact IP';
  try {
    const rows = await crtSearch(ip), names = new Set<string>();
    for (const row of rows) {
      const identities = [...fields(row.name_value),...fields(row.common_name)];
      if (!identities.some(x => { try { return publicIp(x) === ip; } catch { return false; } })) continue;
      identities.forEach(s=>{ const clean = candidateName(s); if (clean) names.add(clean); });
      if (names.size >= 15) break;
    }
    return { names:[...names].slice(0,15), result:source(name,names.size?'ok':'empty',names.size?'DNS names co-listed with the exact IP in a public certificate.':'No certificates returned a DNS name alongside this exact IP. This source does not index all IP associations.') };
  } catch (err) { return { names:[], result:limited(name,err) }; }
}
async function passive(ip:string):Promise<{ names:string[]; result:SourceStatus }> {
  const name = 'HackerTarget · passive DNS';
  if (ip.includes(':')) return { names:[],result:source(name,'limited','This public reverse-IP dataset supports IPv4 only. PTR and CT were still tried.') };
  if (process.env.TUNNELLAB_DISABLE_PASSIVE === '1') return { names:[],result:source(name,'limited','This deployment has disabled the optional passive DNS provider.') };
  try {
    const url = new URL('https://api.hackertarget.com/reverseiplookup/');
    url.searchParams.set('q',ip);
    const text = await providerText(url,16_000,3600,{ Accept:'text/plain' });
    if (/quota|api count|rate limit|exceeded/i.test(text.slice(0,240))) throw new Error('quota');
    const names = [...new Set(text.split('\n').slice(0,55).flatMap(x=>candidateName(x)||[]))].slice(0,20);
    if (!names.length && !/no (?:dns )?records|no hosts|not found/i.test(text) && text.trim()) throw new Error('Unexpected provider response');
    return { names,result:source(name,names.length?'ok':'empty',names.length ? 'Historical public reverse-IP matches. Up to 20 names from this provider.' : 'No public matches were returned by this dataset.') };
  } catch (err) { return { names:[],result:limited(name,err) }; }
}
async function ptrLookup(ip:string):Promise<{ names:string[]; forward:Set<string>; result:SourceStatus }> {
  const name = 'Public DNS · PTR';
  try {
    const names = [...new Set((await dns.reverse(ip)).flatMap(x=>candidateName(x)||[]))].slice(0,8);
    const forward = new Set<string>();
    await Promise.all(names.slice(0,3).map(async n=>{
      try {
        const ips = await (ip.includes(':') ? dns.resolve6(`${n}.`) : dns.resolve4(`${n}.`));
        if (ips.slice(0,32).some(x => { try { return publicIp(x) === ip; } catch { return false; } })) forward.add(n);
      } catch { /* The PTR remains independently sourced. */ }
    }));
    return { names,forward,result:source(name,names.length?'ok':'empty',names.length?'Reverse DNS names assigned to the address. The first three are cross-checked with forward DNS.':'No public PTR hostname was returned.') };
  } catch (err) { return { names:[],forward:new Set(),result:emptyDns(err) ? source(name,'empty','No PTR record was found.') : source(name,'unavailable',slowDns(err)?'The DNS resolver timed out.':'Reverse DNS lookup failed.') }; }
}

export async function hunt(ip:string):Promise<IpResult> {
  return cached(`ip:${ip}`,async()=>{
    const [ptr,ct,index] = await Promise.all([ptrLookup(ip),ipCt(ip),passive(ip)]);
    const matches = new Map<string,DiscoveryCandidate>();
    const at = ago();
    const add = (name:string, src:string, confidence:DiscoveryCandidate['confidence'], rationale:string) => {
      const old = matches.get(name);
      if (old) { old.sources.push(src); return; }
      matches.set(name,{ name, sources:[src], confidence, rationale, at });
    };
    ptr.names.forEach(n=>add(n,ptr.result.name,ptr.forward.has(n)?'High':'Medium',ptr.forward.has(n)?'Forward DNS includes this IP. This is not evidence of ownership or proxy access.':'PTR exists; no matching forward record was confirmed in this lookup.'));
    ct.names.forEach(n=>add(n,ct.result.name,'Low','Public certificate association; may be historical.'));
    index.names.forEach(n=>add(n,index.result.name,'Low','Historical provider observation; not confirmed by DNS or an endpoint check.'));
    return { ip, at, candidates:[...matches.values()].slice(0,30), sources:[ptr.result,ct.result,index.result] };
  });
}

const recordQuery = (host:string, type:RecordType): Promise<DnsGroup['items']> => {
  const fqdn = `${host}.`;
  switch(type) {
    case 'A': return dns.resolve4(fqdn,{ ttl:true }).then(v=>v.map(r=>({value:r.address,ttl:r.ttl})));
    case 'AAAA': return dns.resolve6(fqdn,{ ttl:true }).then(v=>v.map(r=>({value:r.address,ttl:r.ttl})));
    case 'MX': return dns.resolveMx(fqdn).then(v=>v.map(r=>({ value:`${r.priority} ${r.exchange || '.'}` })));
    case 'NS': return dns.resolveNs(fqdn).then(v=>v.map(value=>({value})));
    case 'CNAME': return dns.resolveCname(fqdn).then(v=>v.map(value=>({value})));
  }
};
async function recordGroup(host:string,type:RecordType): Promise<DnsGroup> {
  try {
    const items = (await recordQuery(host,type)).slice(0,24).map(row=>({...row,value:clean(row.value,255)}));
    return { type,items,source:source('Public DNS',items.length?'ok':'empty',items.length?'Records returned by the public resolver.':'No record of this type was found.') };
  } catch (err) {
    return { type,items:[],source:source('Public DNS',emptyDns(err)?'empty':'unavailable',emptyDns(err)?'No record of this type was found.':slowDns(err)?'DNS query timed out.':'The resolver could not complete this query.') };
  }
}

type SpotRow = { dns_names?:unknown; issuer?:unknown; not_before?:unknown; not_after?:unknown };
async function domainCt(domain:string):Promise<Pick<DomainResult,'certificates'|'certificateSource'|'subdomains'>> {
  let name = 'Cert Spotter · public CT';
  type CertRow = { dns:string[]; issuer:string; notBefore?:string; notAfter?:string };
  let rows:CertRow[];
  const datePair = (row:{ not_before?:unknown; not_after?:unknown }) => ({ notBefore:providerDate(row.not_before),notAfter:providerDate(row.not_after) });
  try {
    const url = new URL('https://api.certspotter.com/v1/issuances');
    url.searchParams.set('domain',domain); url.searchParams.set('include_subdomains','true'); url.searchParams.append('expand','dns_names'); url.searchParams.append('expand','issuer');
    const body = JSON.parse(await providerText(url,750_000,3600,{ Accept:'application/json' }));
    if (!Array.isArray(body)) throw new Error('Unexpected provider response');
    rows = body.filter(r=>r && typeof r === 'object').slice(0,400).map((r:SpotRow) => ({ dns:Array.isArray(r.dns_names) ? r.dns_names.slice(0,120).filter(x => typeof x === 'string' && x.length <= 254) : [], issuer:clean(typeof r.issuer === 'object' && r.issuer ? (r.issuer as Record<string,unknown>).name : r.issuer), ...datePair(r) }));
  } catch {
    name = 'crt.sh · public CT';
    try {
      const rowsList = await crtSearch(domain,true);
      const dataset = rowsList.length ? rowsList : await crtSearch(domain);
      rows = dataset.map(r => ({ dns:[...fields(r.name_value),...fields(r.common_name)], issuer:clean(r.issuer_name), ...datePair(r) }));
    } catch (err) { return { certificates:[],certificateSource:limited(name,err),subdomains:[] }; }
  }
  const at = ago(), subdomains = new Set<string>(), certificates:Certificate[] = [], seen = new Set<string>();
  for (const row of rows) {
    const names = [...new Set(row.dns.flatMap(raw=>{
      const wildcard = raw.startsWith('*.');
      const n = candidateName(wildcard ? raw.slice(2) : raw);
      if (!n || (n !== domain && !n.endsWith(`.${domain}`))) return [];
      if (!wildcard && n !== domain && subdomains.size < 30) subdomains.add(n);
      return [wildcard ? `*.${n}` : n];
    }))].slice(0,12).sort();
    if (!names.length) continue;
    const key = `${row.issuer}|${row.notAfter}|${names.join(',')}`;
    if (!seen.has(key)) { seen.add(key); if (certificates.length < 20) certificates.push({ issuer:row.issuer || 'Issuer not supplied by source', names, notBefore:row.notBefore,notAfter:row.notAfter,source:name,at }); }
  }
  const ordered = certificates.sort((a,b)=>(b.notAfter || '').localeCompare(a.notAfter || '')).slice(0,6);
  return { certificates:ordered,subdomains:[...subdomains].sort().map(n=>({ name:n, sources:[name], confidence:'Low', rationale:'Listed in a publicly logged certificate. Current DNS and endpoint access are not verified.', at })),
    certificateSource:source(name,ordered.length?'ok':'empty',ordered.length?'Logged certificates, not the current certificate served by the endpoint. The list is capped.':'No matching logged certificates were returned by this source.') };
}
export async function explore(domain:string):Promise<DomainResult> {
  return cached(`domain:${domain}`,async()=>{
    const [records,ct] = await Promise.all([Promise.all((['A','AAAA','CNAME','NS','MX'] as const).map(x=>recordGroup(domain,x))),domainCt(domain)]);
    return { domain, at:ago(), records,...ct };
  },300_000);
}
