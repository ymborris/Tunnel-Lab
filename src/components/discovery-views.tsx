'use client';

import { useState, type FormEvent } from 'react';
import { ArrowRight, Download, FileBadge, Globe2, Network, Radar, Search, ShieldCheck } from 'lucide-react';
import { api, csvDownload, dateTime, message } from '@/lib/client';
import type { DiscoveryCandidate, DomainResult, IpResult, Seed } from '@/lib/model';
import { hostname, publicIp } from '@/lib/validation';
import { useLab } from './lab-context';
import { Busy, Button, Chip, CopyButton, Details, EmptyState, Field, Notice, PanelHeader, SourceNote, ToolTitle } from './ui';

function useChecked() {
  const { history } = useLab();
  return (name:string) => {
    const reports = history.flatMap(r=>r.kind==='host'&&r.data.report.hostname===name?[r.data.report]:[]);
    if (reports.some(r=>r.authorization==='verified' && r.checks.some(c=>c.type!=='dns' && c.status!=='not-tested'))) return 'Endpoint checked';
    if (reports.length) return 'DNS checked';
    return 'Not checked';
  };
}
function CandidateList({ items }:{ items:DiscoveryCandidate[] }) {
  const { go } = useLab();
  const checked = useChecked();
  return <div className="candidate-list">{items.map(item=><article className="candidate" key={item.name}>
    <div className="candidate-main"><strong className="mono break-anywhere">{item.name}</strong><p>{item.sources.join(' · ')}</p><time dateTime={item.at} title={item.at}>{dateTime(item.at)}</time></div>
    <div className="candidate-meta"><span title={item.rationale}><Chip tone={item.confidence==='High'?'good':item.confidence==='Medium'?'teal':'neutral'}>{item.confidence} confidence</Chip></span><span className="candidate-checked">{checked(item.name)}</span></div>
    <div className="candidate-actions"><CopyButton value={item.name} label={`Copy ${item.name}`} compact/><Button variant="secondary" className="btn-sm" aria-label={`Send ${item.name} to Host Checker`} onClick={()=>go('host',{input:item.name})}>Check host <ArrowRight size={14}/></Button></div>
    <p className="candidate-note">{item.rationale}</p>
  </article>)}</div>;
}
export function IpHunter({ seed }:{ seed?:Seed }) {
  const reopened = seed?.entry?.kind==='ip'?seed.entry.data:undefined;
  const [ip,setIp] = useState(seed?.input || reopened?.ip || '');
  const [result,setResult] = useState<IpResult|undefined>(reopened);
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const { save } = useLab();
  const checked = useChecked();
  async function lookup(e:FormEvent) {
    e.preventDefault(); if (busy) return;
    setError('');
    try {
      const valid = publicIp(ip); setIp(valid); setBusy(true); setResult(undefined);
      const data = await api<IpResult>('ip',{ip:valid}); setResult(data); save({id:crypto.randomUUID(),kind:'ip',data});
    } catch (err) { setError(message(err)); }
    finally { setBusy(false); }
  }
  return <div className="tool-view">
    <ToolTitle icon={Radar} title="IP Hunter" label="DISCOVERY / 01" badge={<Chip dot tone="teal">Public sources</Chip>}>Enter one public IP address to find candidate domain names from reverse DNS, certificate logs, and a passive DNS index.</ToolTitle>
    <div className="tool-layout"><div className="tool-stack">
      <section className="panel pad-panel"><PanelHeader title="Reverse IP lookup" description="Enter an IPv4 or IPv6 address."/>
        <form className="form-stack compact-form" onSubmit={lookup}>
          <div className="inline-form"><Field label="Public IP address"><input autoCapitalize="none" spellCheck={false} autoCorrect="off" placeholder="1.1.1.1 or 2606:4700:4700::1111" value={ip} onChange={e=>setIp(e.target.value)} required maxLength={60} disabled={busy} className="mono"/></Field><Button busy={busy} type="submit">{!busy&&<Search size={17}/>} {busy?'Looking up…':'Find domains'}</Button></div>
          {seed?.repeat&&!result&&!busy&&!error&&<Notice>Previous input loaded. Run a new lookup to refresh the result.</Notice>}
          {error&&<Notice tone="bad">{error}</Notice>}
        </form>
      </section>
      <section className="panel pad-panel" aria-label="IP Hunter results">
        <PanelHeader title="Candidate domains" description={result?<><span className="mono">{result.ip}</span> · <time title={result.at} dateTime={result.at}>{dateTime(result.at,'full')}</time></>:'A name can share an IP without belonging to its owner.'} action={result?.candidates.length?<Button variant="secondary" className="btn-sm" onClick={()=>csvDownload(`tunnellab-ip-${result.ip.replaceAll(':','_')}.csv`,[['Domain','Source','Discovered at (UTC)','Confidence','Checked','Notes'],...result.candidates.map(r=>[r.name,r.sources.join('; '),r.at,r.confidence,checked(r.name),r.rationale])])}><Download size={16}/> Export CSV</Button>:undefined} />
        {busy?<Busy>Checking public DNS and certificate sources…</Busy>:result?result.candidates.length?<CandidateList items={result.candidates}/>:<EmptyState icon={Radar} title="No candidate domains found">No names were returned from the sources that responded. Review source status below for any missing coverage.</EmptyState>:<EmptyState icon={Radar} title="No lookup yet">Find domains by entering an address above. Results will show their source and confidence.</EmptyState>}
        {result&&<Details title="Data sources" open><div className="source-list">{result.sources.map(src=><SourceNote key={src.name} source={src}/>)}</div></Details>}
      </section>
    </div><aside className="tool-aside"><section className="panel aside-card"><ShieldCheck size={22}/><h3>Association is not access</h3><p>Many unrelated websites can share an address. A candidate is not proof of ownership, reachability, or a working proxy.</p></section><section className="panel aside-card"><Network size={21}/><h3>How confidence works</h3><dl><dt>High</dt><dd>Reverse and forward DNS point back to the same IP.</dd><dt>Medium</dt><dd>A PTR record was found, without a confirmed forward match.</dd><dt>Low</dt><dd>A name appeared in historical indexing or certificate logs.</dd></dl></section></aside></div>
  </div>;
}

const DOMAIN_TABS = [{ id:'dns',label:'DNS records' },{ id:'tls',label:'Certificates' },{ id:'sub',label:'Subdomains' }] as const;
export function DomainExplorer({ seed }:{ seed?:Seed }) {
  const reopened = seed?.entry?.kind==='domain'?seed.entry.data:undefined;
  const [domain,setDomain] = useState(seed?.input || reopened?.domain || '');
  const [result,setResult] = useState<DomainResult|undefined>(reopened);
  const [tab,setTab] = useState<typeof DOMAIN_TABS[number]['id']>('dns');
  const [error,setError] = useState('');
  const [busy,setBusy] = useState(false);
  const { save,go } = useLab();
  async function lookup(e:FormEvent) {
    e.preventDefault(); if (busy) return;
    setError('');
    try {
      const valid = hostname(domain); setDomain(valid); setBusy(true); setResult(undefined); setTab('dns');
      const data = await api<DomainResult>('domain',{domain:valid}); setResult(data); save({id:crypto.randomUUID(),kind:'domain',data});
    } catch (err) { setError(message(err)); }
    finally { setBusy(false); }
  }
  return <div className="tool-view">
    <ToolTitle icon={Globe2} tone="blue" title="Domain Explorer" label="DISCOVERY / 02" badge={<Chip dot tone="blue">DNS + certificate logs</Chip>}>Inspect public DNS records, publicly logged TLS certificates, and candidate subdomains for one hostname.</ToolTitle>
    <div className="tool-layout"><div className="tool-stack">
      <section className="panel pad-panel"><PanelHeader title="Explore a domain" description="Use the hostname only. Do not include https:// or a path."/>
        <form className="form-stack compact-form" onSubmit={lookup}>
          <div className="inline-form"><Field label="Domain name"><input autoCapitalize="none" spellCheck={false} inputMode="url" placeholder="example.com" value={domain} onChange={e=>setDomain(e.target.value)} required maxLength={253} disabled={busy} className="mono"/></Field><Button busy={busy} type="submit">{!busy&&<Search size={17}/>} {busy?'Looking up…':'Explore domain'}</Button></div>
          {seed?.repeat&&!result&&!busy&&!error&&<Notice>Previous input loaded. Run a new lookup to refresh the result.</Notice>}
          {error&&<Notice tone="bad">{error}</Notice>}
        </form>
      </section>
      <section className="panel pad-panel" aria-label="Domain Explorer results">
        <PanelHeader title="Domain intelligence" description={result?<><span className="mono">{result.domain}</span> · <time title={result.at} dateTime={result.at}>{dateTime(result.at,'full')}</time></>:'Records are shown only when returned by a public source.'} action={result?<Button variant="secondary" className="btn-sm" onClick={()=>go('host',{input:result.domain})}>Open in Host Checker <ArrowRight size={15}/></Button>:undefined}/>
        {busy?<Busy>Looking up DNS records and certificate logs…</Busy>:!result?<EmptyState icon={Globe2} title="No domain selected">Enter a hostname to see DNS records, certificates, and publicly logged subdomains.</EmptyState>:<>
          <div className="segmented domain-tabs" aria-label="Result categories">{DOMAIN_TABS.map(x=><button type="button" key={x.id} aria-pressed={tab===x.id} onClick={()=>setTab(x.id)}>{x.label}{x.id==='sub'&&` (${result.subdomains.length})`}</button>)}</div>
          {tab==='dns'&&<div className="dns-list">{result.records.map(group=><div key={group.type} className="dns-group"><div className="dns-group-header"><span className="record-badge">{group.type}</span><span>Public DNS</span><time dateTime={group.source.at} title={group.source.at}>{dateTime(group.source.at)}</time></div>
            {group.items.length?<div className="dns-records">{group.items.map((r,i)=><div key={`${r.value}-${i}`} className="dns-record"><code>{r.value}</code>{r.ttl!=null&&<small>TTL {r.ttl}s</small>}<CopyButton value={r.value} label={`Copy ${group.type} value`} compact/></div>)}</div>:<p className="dns-empty">{group.source.detail}</p>}
          </div>)}</div>}
          {tab==='tls'&&<><Notice>These are publicly logged certificates, not a live TLS handshake. Use Host Checker to validate a certificate served by an authorized endpoint.</Notice>
            <div className="source-list"><SourceNote source={result.certificateSource}/></div>
            {result.certificates.length?<div className="cert-list">{result.certificates.map((cert,i)=><article className="cert" key={`${cert.issuer}-${i}`}><FileBadge size={19}/><div><strong>{cert.issuer}</strong><div className="cert-names">{cert.names.map(n=><code key={n}>{n}</code>)}</div><dl><div><dt>Valid from</dt><dd>{cert.notBefore?dateTime(cert.notBefore,'full'):'Not supplied'}</dd></div><div><dt>Valid until</dt><dd>{cert.notAfter?dateTime(cert.notAfter,'full'):'Not supplied'}</dd></div><div><dt>Source</dt><dd>{cert.source}</dd></div></dl></div></article>)}</div>:<EmptyState icon={FileBadge} title="No certificate records to display">Nothing was inferred from a missing or unavailable source.</EmptyState>}
          </>}
          {tab==='sub'&&<><Notice>Only concrete names from certificate logs are listed. Wildcards do not reveal individual subdomains.</Notice><div className="source-list"><SourceNote source={result.certificateSource}/></div>{result.subdomains.length?<CandidateList items={result.subdomains}/>:<EmptyState icon={Network} title="No subdomains returned">This lookup does not guess names or brute-force DNS.</EmptyState>}</>}
        </>}
      </section>
    </div><aside className="tool-aside"><section className="panel aside-card"><Network size={22}/><h3>Reading DNS records</h3><dl><dt>A / AAAA</dt><dd>IPv4 and IPv6 addresses for the hostname.</dd><dt>CNAME</dt><dd>An alias pointing to another name.</dd><dt>NS / MX</dt><dd>Nameservers and mail delivery records.</dd></dl></section><section className="panel aside-card"><FileBadge size={21}/><h3>Certificates are historical</h3><p>Public logs can include renewed or expired certificates. A listed hostname may no longer resolve.</p></section></aside></div>
  </div>;
}
