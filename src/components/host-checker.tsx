'use client';

import { useState, type FormEvent } from 'react';
import { Activity, ArrowRight, Cable, FileBadge, Globe2, KeyRound, Link2, LockKeyhole, Plug, Radio, ShieldCheck, Sparkles, WandSparkles, type LucideIcon } from 'lucide-react';
import { api, dateTime, message } from '@/lib/client';
import { CHECKS, confirmedTypes, PAYLOAD_LABEL, PORTS, type Challenge, type CheckKind, type HostScope, type Seed, type SignedReport, type Transport } from '@/lib/model';
import { hostScope } from '@/lib/validation';
import { useLab } from './lab-context';
import { Busy, Button, Chip, CopyButton, Details, EmptyState, Field, IconTile, Notice, PanelHeader, StatusChip, ToolTitle } from './ui';

const RESULT_ICONS:Record<CheckKind,LucideIcon> = { dns:Globe2, tcp:Plug, http:Radio, tls:LockKeyhole, connect:Link2, websocket:Cable };
function HostResults({ value }:{ value:SignedReport }) {
  const { go } = useLab();
  const { report } = value;
  const types = confirmedTypes(report);
  return <>
    <PanelHeader title="Check results" description={<><code>{report.hostname}{report.authorization==='dns-only'?'':`:${report.port}`}</code> · <time title={report.at} dateTime={report.at}>{dateTime(report.at,'full')}</time></>} action={<Button variant="secondary" className="btn-sm" onClick={()=>go('analyzer',{entry:{id:report.id,kind:'host',data:value}})}><Sparkles size={15}/> Analyze results</Button>}/>
    {report.notice&&<Notice tone="warn" title="Active tests were not run">{report.notice}</Notice>}
    {report.pinned&&<Notice tone="teal"><b>Authorized address:</b> <code>{report.pinned}</code>. Results apply to this address, port, transport, and path.</Notice>}
    <div className="check-list">{CHECKS.map(({ id, label, meaning })=>{
      const c = report.checks.find(r=>r.type===id)!;
      return <article key={id} className="check-item"><div className="check-item-top"><IconTile icon={RESULT_ICONS[id]} tone={c.status==='available'?'green':'blue'}/><div><h3>{label}</h3><p>{meaning}</p></div><StatusChip status={c.status}/></div>
        <div className="check-detail"><p>{c.detail}</p>{c.ms!=null&&<span className="mono">{c.ms} ms</span>}</div>
        {id==='dns'&&report.addresses.length>0&&<div className="address-list">{report.addresses.map(a=><code key={a}>{a}</code>)}</div>}
        {c.meta&&id!=='dns'&&<dl className="check-meta">{Object.entries(c.meta).filter(([,x])=>x).map(([k,x])=><div key={k}><dt>{k}</dt><dd>{x}</dd></div>)}</dl>}
      </article>;
    })}</div>
    {types.length>0&&<div className="result-actions"><span>Build from a confirmed check:</span>{types.map(type=><Button key={type} variant="secondary" className="btn-sm" onClick={()=>go('payload',{evidence:{report,type}})}><WandSparkles size={15}/> {PAYLOAD_LABEL[type]} <ArrowRight size={14}/></Button>)}</div>}
  </>;
}
export function HostChecker({ seed }:{ seed?:Seed }) {
  const reopened = seed?.entry?.kind==='host'?seed.entry.data:undefined;
  const pref = seed?.report || reopened?.report;
  const [host,setHost] = useState(seed?.input || pref?.hostname || '');
  const [port,setPort] = useState<number>(pref?.port || 443);
  const [transport,setTransport] = useState<Transport>(pref?.transport || 'https');
  const [path,setPath] = useState(pref?.path || '/');
  const [connect,setConnect] = useState(pref?.connect || false);
  const [websocket,setWebsocket] = useState(pref?.websocket || false);
  const [mode,setMode] = useState<'dns'|'active'>(()=>pref&&'authorization' in pref&&pref.authorization!=='dns-only'?'active':'dns');
  const [permission,setPermission] = useState(false);
  const [challenge,setChallenge] = useState<Challenge>();
  const [result,setResult] = useState<SignedReport|undefined>(reopened);
  const [busy,setBusy] = useState<'check'|'challenge'|null>(null);
  const [error,setError] = useState('');
  const { save } = useLab();
  function resetToken() { setChallenge(undefined); setError(''); }
  function current():HostScope { return hostScope({ hostname:host,port,transport,path:mode==='dns'?'/':path,connect:mode==='active'&&connect,websocket:mode==='active'&&websocket }); }
  async function makeChallenge() {
    if (busy) return;
    setError('');
    try {
      if (!permission) throw new Error('Confirm that you have permission for the selected checks.');
      const params = current(); setHost(params.hostname); setBusy('challenge');
      setChallenge(await api<Challenge>('challenge',{...params,authorized:true}));
    } catch (err) { setError(message(err)); }
    finally { setBusy(null); }
  }
  async function test(e:FormEvent) {
    e.preventDefault(); if (busy) return;
    setError('');
    try {
      const params = current();
      if (mode==='active'&&(!permission||!challenge||Date.now()>=Date.parse(challenge.expiresAt))) throw new Error('Generate a valid token and publish it at the verification URL first.');
      setHost(params.hostname); setResult(undefined); setBusy('check');
      const data = await api<SignedReport>('check',{...params,mode,...(mode==='active'?{authorized:permission,proof:challenge?.value}:{})});
      setResult(data); save({id:data.report.id,kind:'host',data});
    } catch (err) { setError(message(err)); }
    finally { setBusy(null); }
  }
  return <div className="tool-view">
    <ToolTitle icon={Activity} tone="green" title="Host Checker" label="TEST & BUILD / 03" badge={<Chip tone="green" dot>Authorized testing</Chip>}>Separate DNS, TCP, HTTP, and TLS results so you can see what is reachable and which protocols were actually tested.</ToolTitle>
    <div className="tool-layout"><div className="tool-stack">
      <section className="panel pad-panel"><PanelHeader title="Endpoint to check" description="Start with DNS, or verify an endpoint to run active checks."/>
        <form className="form-stack" onSubmit={test}>
          <div className="segmented" aria-label="Check mode"><button type="button" aria-pressed={mode==='dns'} onClick={()=>{setMode('dns');resetToken();}} disabled={!!busy}><Globe2 size={16}/> DNS only</button><button type="button" aria-pressed={mode==='active'} onClick={()=>{setMode('active');resetToken();}} disabled={!!busy}><ShieldCheck size={16}/> Authorized checks</button></div>
          <div className="host-fields"><Field label="Hostname"><input className="mono" autoCapitalize="none" spellCheck={false} inputMode="url" placeholder="service.example.com" required maxLength={253} value={host} onChange={e=>{setHost(e.target.value);resetToken();}} disabled={!!busy}/></Field>
            <Field label="Port"><select value={port} onChange={e=>{const p=Number(e.target.value);setPort(p);setTransport(p===443||p===8443?'https':'http');resetToken();}} disabled={!!busy}>{PORTS.map(p=><option key={p} value={p}>{p}</option>)}</select></Field>
          </div>
          {seed?.repeat&&!result&&!busy&&!error&&<Notice>Previous endpoint and settings loaded. Active retests require a fresh authorization token.</Notice>}
          {mode==='dns'?<p className="field-hint no-margin">Only public DNS is queried in this mode. No connection is opened to the selected port.</p>:<>
            <div className="two-fields"><Field label="Transport"><select value={transport} onChange={e=>{setTransport(e.target.value as Transport);resetToken();}} disabled={!!busy}><option value="https">HTTPS / TLS</option><option value="http">Plain HTTP</option></select></Field><Field label="HTTP / WebSocket path"><input className="mono" value={path} onChange={e=>{setPath(e.target.value);resetToken();}} maxLength={160} disabled={!!busy} placeholder="/"/></Field></div>
            <div className="option-block"><strong>Optional protocol probes</strong><label className="check-option"><input type="checkbox" checked={connect} onChange={e=>{setConnect(e.target.checked);resetToken();}} disabled={!!busy}/><span><b>HTTP CONNECT</b><small>Only for a permitted proxy. The target is its own vetted public address on port 443.</small></span></label>
              <label className="check-option"><input type="checkbox" checked={websocket} onChange={e=>{setWebsocket(e.target.checked);resetToken();}} disabled={!!busy}/><span><b>WebSocket Upgrade</b><small>Only if you are allowed to test the selected path.</small></span></label>
            </div>
            <div className="verification"><div className="verification-title"><KeyRound size={18}/><h3>Verify control of the endpoint</h3></div><p>Publish a short-lived token on the same hostname via valid HTTPS on port 443. This authorizes only the scope above.</p>
              <label className="check-option"><input type="checkbox" checked={permission} onChange={e=>{setPermission(e.target.checked);resetToken();}} disabled={!!busy}/><span>I own this endpoint or have explicit permission for these exact tests.</span></label>
              <Button variant="secondary" className="btn-sm" onClick={makeChallenge} busy={busy==='challenge'} disabled={busy==='check'||!permission}>{!busy&&<KeyRound size={15}/>} {challenge?'Generate new token':'Generate authorization token'}</Button>
              {challenge&&<div className="proof-details" aria-live="polite"><p>Serve the token as the entire <code>text/plain</code> response body here, with no redirect:</p><div className="copy-line"><code>{challenge.url}</code><CopyButton value={challenge.url} label="Copy verification URL" compact/></div><div className="copy-line"><code>{challenge.value}</code><CopyButton value={challenge.value} label="Copy authorization token" compact/></div><p>Expires <time dateTime={challenge.expiresAt}>{dateTime(challenge.expiresAt,'full')}</time>. Remove the file after testing.</p></div>}
            </div>
          </>}
          {error&&<Notice tone="bad">{error}</Notice>}
          <div className="form-actions"><Button type="submit" busy={busy==='check'} disabled={busy==='challenge'||(mode==='active'&&!challenge)}>{busy==='check'?'Checking…':<><Activity size={17}/> {mode==='dns'?'Run DNS check':'Verify & run checks'}</>}</Button></div>
        </form>
      </section>
      <section className="panel pad-panel" aria-label="Host Checker results">
        {busy==='check'?<><PanelHeader title="Check results"/><Busy>{mode==='active'?'Resolving DNS, verifying authorization, and running selected checks…':'Resolving public DNS…'}</Busy></>:result?<HostResults value={result}/>:<><PanelHeader title="Check results" description="Results are reported separately for each network layer."/><EmptyState icon={Activity} title="No checks run yet">Enter a hostname and run a DNS check, or verify a host for a full connectivity test.</EmptyState></>}
      </section>
    </div><aside className="tool-aside"><section className="panel aside-card"><ShieldCheck size={22}/><h3>Permission comes first</h3><p>Active checks require an HTTPS proof file from the selected host. Private and reserved networks are blocked. One host and port are tested per run.</p></section>
      <section className="panel aside-card"><FileBadge size={21}/><h3>Checks by layer</h3><dl>{CHECKS.slice(0,4).map(c=><span key={c.id}><dt>{c.label}</dt><dd>{c.meaning}</dd></span>)}</dl><Details title="Proxy & WebSocket"><p>CONNECT and WebSocket are opt-in and independent. A successful handshake does not prove a usable tunnel or Android client compatibility.</p></Details></section>
    </aside></div>
  </div>;
}
