'use client';

import { useState, type FormEvent } from 'react';
import { ArrowRight, Braces, CheckCircle2, Code2, ExternalLink, FileText, Plus, RotateCcw, ShieldCheck, SlidersHorizontal, Trash2 } from 'lucide-react';
import { dateTime, message } from '@/lib/client';
import { confirmedTypes, PAYLOAD_LABEL, PAYLOAD_TYPES, type Evidence, type PayloadType, type Seed, type Transport } from '@/lib/model';
import { fieldsFor, generatePayload, matchingEvidence, templateFor, type EndpointFields, type Header, type PayloadOutput } from '@/lib/payload';
import { authority, destinationName, hostname, userPort } from '@/lib/validation';
import { useLab } from './lab-context';
import { Button, Chip, CopyButton, Details, EmptyState, Field, Notice, PanelHeader, ToolTitle } from './ui';

const blank = (type:PayloadType='connect'):EndpointFields => ({ type,host:'',port:'443',path:'/',transport:'https',destination:'',destinationPort:'443' });
const FORM_LABEL:Record<PayloadType,string> = { connect:'HTTP proxy / CONNECT',get:'Direct HTTP / GET',websocket:'WebSocket / Upgrade' };
const APP_OPTIONS = [
  { name:'HX Tunnel',package:'com.hxtunnel.vpn',note:'The public listing does not document a native import schema or version-specific custom payload fields.' },
  { name:'AC Tunnel',package:'com.boss.actunnelvpn',note:'The public listing mentions WebSocket support, but does not document a native import schema or raw header field.' },
  { name:'APNA Tunnel',package:'com.jm.apnatunnel',note:'The public listing describes an OpenVPN-based app. That does not imply support for importing raw HTTP settings or an OpenVPN profile generated here.' },
] as const;
function useBuilder(seed?:Seed) {
  const { history } = useLab();
  const start = seed?.draft || (seed?.evidence ? fieldsFor(seed.evidence) : blank());
  const [form,setForm] = useState<EndpointFields>(start);
  const [template,setTemplate] = useState(seed?.draft?.template || templateFor(start.type));
  const [headers,setHeaders] = useState<Header[]>(seed?.draft?.headers || []);
  const [manual,setManual] = useState(seed?.draft?.manual || false);
  const [output,setOutput] = useState<PayloadOutput>();
  const [error,setError] = useState('');
  const [selected,setSelected] = useState(seed?.evidence?.report.id || '');
  const evidenceEntries = history.flatMap(e=>e.kind==='host' && confirmedTypes(e.data.report).includes(form.type)?[{type:form.type,report:e.data.report}]:[]).slice(0,16);
  const evidence = [...(seed?.evidence?[seed.evidence]:[]),...evidenceEntries].find(e=>matchingEvidence(e,form));
  const invalidate = () => { setOutput(undefined); setError(''); };
  function update(fields:Partial<EndpointFields>) { setForm(f=>({...f,...fields})); setManual(false); setSelected(''); invalidate(); }
  function changeType(value:PayloadType) { if(value===form.type) return; update({type:value}); setTemplate(templateFor(value)); }
  function load(id:string) { const e = evidenceEntries.find(x=>x.report.id===id); if(e){ setForm(fieldsFor(e)); setSelected(id); setManual(false); } else setSelected(''); invalidate(); }
  function changeTemplate(value:string) { setTemplate(value); invalidate(); }
  function changeHeaders(value:Header[]) { setHeaders(value); invalidate(); }
  function changeManual(value:boolean) { setManual(value); invalidate(); }
  function reset() { setForm(blank(form.type)); setTemplate(templateFor(form.type)); setHeaders([]); setManual(false); setSelected(''); invalidate(); }
  return { form, template, headers, manual, output, setOutput, error, setError, evidence, evidenceEntries, selected, update, changeType, load, changeTemplate, changeHeaders, changeManual, reset, invalidate };
}
type BuilderState = ReturnType<typeof useBuilder>;
function InputFields({ b, symbolic=false }:{ b:BuilderState; symbolic?:boolean }) {
  const { form,update } = b;
  return <>
    <div className="host-fields"><Field label={form.type==='connect'?'Proxy hostname':'Endpoint hostname'}><input className="mono" autoCapitalize="none" spellCheck={false} inputMode="url" placeholder={form.type==='connect'?'proxy.example.com':'service.example.com'} value={form.host} onChange={e=>update({host:e.target.value})} required={!symbolic} maxLength={253}/></Field><Field label="Port"><input inputMode="numeric" pattern="[0-9]{1,5}" className="mono" value={form.port} onChange={e=>update({port:e.target.value})} required maxLength={5}/></Field></div>
    <div className={form.type==='connect'?'':'two-fields'}><Field label="Transport"><select value={form.transport} onChange={e=>update({transport:e.target.value as Transport})}><option value="https">TLS / HTTPS</option><option value="http">Plain HTTP</option></select></Field>
      {form.type!=='connect'&&<Field label="Request path"><input className="mono" value={form.path} onChange={e=>update({path:e.target.value})} placeholder="/" required maxLength={160}/></Field>}
    </div>
    {form.type==='connect'&&<div className="host-fields"><Field label="CONNECT destination"><input className="mono" autoCapitalize="none" spellCheck={false} inputMode="url" placeholder="destination.example.com" value={form.destination} onChange={e=>update({destination:e.target.value})} required={!symbolic||!!form.host} maxLength={253}/></Field><Field label="Destination port"><input inputMode="numeric" className="mono" value={form.destinationPort} onChange={e=>update({destinationPort:e.target.value})} pattern="[0-9]{1,5}" required maxLength={5}/></Field></div>}
    {symbolic&&!form.host.trim()&&<p className="field-hint no-margin">Leave the hostname blank to generate a teaching template with placeholders, not a connection profile.</p>}
  </>;
}
function Capability({ b }:{ b:BuilderState }) {
  return <div className="option-block evidence-block"><strong>Capability source</strong>
    {(b.evidenceEntries.length>0)&&<Field label="Use a confirmed result"><select value={b.selected} onChange={e=>b.load(e.target.value)}><option value="">Choose a matching Host Checker result</option>{b.evidenceEntries.map(e=><option key={e.report.id} value={e.report.id}>{e.report.hostname}:{e.report.port} · {dateTime(e.report.at)}</option>)}</select></Field>}
    {b.evidence?<Notice tone="good">Matches the confirmed {PAYLOAD_LABEL[b.form.type]} result for <b>{b.evidence.report.hostname}:{b.evidence.report.port}</b>.</Notice>:<label className="check-option"><input type="checkbox" checked={b.manual} onChange={e=>b.changeManual(e.target.checked)}/><span><b>I know this capability is supported.</b><small>I have permission and confirm the endpoint supports this method, transport, and selected path or destination. TunnelLab will mark it as user-supplied.</small></span></label>}
  </div>;
}
function HeaderEditor({ b }:{ b:BuilderState }) {
  return <Details title="Optional request headers">
    <p className="field-hint">Allowed: Accept, Accept-Language, User-Agent, Cache-Control, Pragma, and X-Request-Id. Use dedicated client fields for credentials.</p>
    <div className="header-editor">{b.headers.map((row,i)=><div key={i} className="header-row"><input className="mono" placeholder="Accept" aria-label={`Header ${i+1} name`} maxLength={50} value={row.name} onChange={e=>b.changeHeaders(b.headers.map((h,x)=>x===i?{...h,name:e.target.value}:h))}/><input className="mono" placeholder="*/*" aria-label={`Header ${i+1} value`} maxLength={350} value={row.value} onChange={e=>b.changeHeaders(b.headers.map((h,x)=>x===i?{...h,value:e.target.value}:h))}/><Button variant="ghost" className="btn-icon" aria-label={`Remove header ${i+1}`} onClick={()=>b.changeHeaders(b.headers.filter((_,x)=>x!==i))}><Trash2 size={16}/></Button></div>)}</div>
    <Button variant="secondary" className="btn-sm" disabled={b.headers.length>=6} onClick={()=>b.changeHeaders([...b.headers,{name:'',value:''}])}><Plus size={16}/> Add header</Button>
  </Details>;
}
function PayloadPreview({ output }:{ output:PayloadOutput }) {
  return <><Notice tone="good" title="Basic syntax is valid">{output.basis}. Syntax does not prove the endpoint or Android client will accept this request.</Notice>
    <div className="code-card"><div className="code-header"><span><Code2 size={15}/> {output.symbolic?'PLACEHOLDER TEMPLATE':'HTTP/1.1 REQUEST'}</span><CopyButton value={output.raw} label="Copy payload"/></div><pre><code>{output.raw}</code></pre></div>
  </>;
}
export function PayloadLab({ seed }:{ seed?:Seed }) {
  const b = useBuilder(seed);
  const { go } = useLab();
  function submit(e:FormEvent) {
    e.preventDefault(); b.invalidate();
    try { b.setOutput(generatePayload(b.form,b.template,b.headers,b.manual,b.evidence)); }
    catch (error) { b.setError(message(error)); }
  }
  return <div className="tool-view">
    <ToolTitle icon={Braces} tone="purple" title="Payload Lab" label="TEST & BUILD / 04" badge={<Chip tone="purple" dot>Template editor</Chip>}>Build and validate one standards-based HTTP request. Use placeholders for learning or bind it to a capability you have confirmed.</ToolTitle>
    <div className="tool-layout builder-layout"><div className="tool-stack">
      <section className="panel pad-panel"><PanelHeader title="Payload workspace" description="Choose a request type and edit the template."/>
        <form className="form-stack" onSubmit={submit}>
          <div className="segmented" aria-label="Payload type">{PAYLOAD_TYPES.map(type=><button type="button" key={type} aria-pressed={b.form.type===type} onClick={()=>b.changeType(type)}>{PAYLOAD_LABEL[type]}</button>)}</div>
          <InputFields b={b} symbolic/>
          <Capability b={b}/>
          <Field label="Editable payload template" hint="Use [host_port], [protocol], [path], and [crlf]. For CONNECT, authority placeholders refer to the destination, not the proxy."><textarea className="mono code-input" rows={8} spellCheck={false} autoCapitalize="none" maxLength={4500} value={b.template} onChange={e=>b.changeTemplate(e.target.value)}/></Field>
          <HeaderEditor b={b}/>
          {b.error&&<Notice tone="bad">{b.error}</Notice>}
          <div className="form-actions"><Button type="submit"><Braces size={17}/> Generate payload</Button><Button variant="secondary" onClick={b.reset}><RotateCcw size={15}/> Reset</Button></div>
        </form>
      </section>
    </div><aside className="tool-stack builder-aside">
      <section className="panel pad-panel" aria-label="Payload output"><PanelHeader title="Generated payload" description="Basic syntax and a line-by-line guide."/>
        {b.output?<><PayloadPreview output={b.output}/>
          <Details title="Line-by-line explanation" open><ol className="line-list">{b.output.lines.map((r,i)=><li key={i}><code>{r.line}</code><p>{r.explanation}</p></li>)}</ol></Details>
          {!b.output.symbolic&&<Button variant="secondary" className="full-btn" onClick={()=>go('config',{evidence:b.evidence,draft:{...b.form,template:b.template,headers:b.headers,manual:b.manual}})}>Use in Config Builder <ArrowRight size={16}/></Button>}
        </>:<EmptyState icon={Braces} title="Nothing generated yet">Generate a request to see the exact output and what each line does.</EmptyState>}
      </section>
      <section className="panel aside-card"><Code2 size={21}/><h3>Placeholder quick reference</h3><dl><dt>[host_port]</dt><dd>Endpoint authority, or destination authority for CONNECT.</dd><dt>[protocol] / [crlf]</dt><dd>HTTP/1.1 and a carriage return plus line feed. A blank line ends the headers.</dd><dt>[path] / [ws_key]</dt><dd>Origin path and a generated WebSocket nonce. Use a fresh key for each real handshake.</dd></dl></section>
    </aside></div>
  </div>;
}

export function ConfigBuilder({ seed }:{ seed?:Seed }) {
  const b = useBuilder(seed);
  const [appIndex,setAppIndex] = useState(0);
  const app = APP_OPTIONS[appIndex];
  const [sni,setSni] = useState(false);
  const [auth,setAuth] = useState(false);
  const [username,setUsername] = useState('');
  const [password,setPassword] = useState('');
  const [summary,setSummary] = useState('');
  function submit(e:FormEvent) {
    e.preventDefault(); b.invalidate(); setSummary('');
    try {
      const output = generatePayload(b.form,b.template,b.headers,b.manual,b.evidence,true);
      const h = hostname(b.form.host), port = userPort(b.form.port);
      const summary = [
        `TunnelLab AI · Manual settings`, `Target app: ${app.name}`, `Connection mode: ${FORM_LABEL[b.form.type]}`,
        `Endpoint: ${authority(h,port)}`, `Transport: ${b.form.transport==='https'?'TLS / HTTPS':'Plain HTTP'}`,
        ...(b.form.type==='connect'?[`Proxy mode: HTTP CONNECT`,`CONNECT destination: ${authority(destinationName(b.form.destination),userPort(b.form.destinationPort))}`]:[`Request path: ${b.form.path}`]),
        ...(b.form.transport==='https'&&sni?[`TLS SNI: ${h} (keep certificate validation enabled)`]:[]),
        `Authentication: ${auth?'Enter authorized details in the app. No credentials included.':'Not specified'}`,
        `Evidence: ${output.basis}`, 'Not a native app import file. Enter only in supported custom fields.',
      ].join('\n');
      b.setOutput(output); setSummary(summary);
    } catch (err) { b.setError(message(err)); }
  }
  return <div className="tool-view">
    <ToolTitle icon={SlidersHorizontal} tone="amber" title="Config Builder" label="TEST & BUILD / 05" badge={<Chip tone="amber" dot>Manual Android setup</Chip>}>Create a copyable settings summary for HX Tunnel, AC Tunnel, or APNA Tunnel. SSH is not required.</ToolTitle>
    <div className="tool-layout builder-layout"><div className="tool-stack">
      <section className="panel pad-panel"><PanelHeader title="Connection settings" description="Select your app and the capability your endpoint actually supports."/>
        <form className="form-stack" onSubmit={submit} autoComplete="off">
          <div className="two-fields"><Field label="Target application"><select value={appIndex} onChange={e=>{setAppIndex(Number(e.target.value));b.invalidate();}}>{APP_OPTIONS.map((x,i)=><option key={x.name} value={i}>{x.name}</option>)}</select></Field><Field label="Connection mode"><select value={b.form.type} onChange={e=>b.changeType(e.target.value as PayloadType)}>{PAYLOAD_TYPES.map(t=><option key={t} value={t}>{FORM_LABEL[t]}</option>)}</select></Field></div>
          <InputFields b={b}/><Capability b={b}/>
          {b.form.transport==='https'&&<label className="check-option standalone-option"><input type="checkbox" checked={sni} onChange={e=>{setSni(e.target.checked);b.invalidate();}}/><span><b>Include TLS/SNI settings</b><small>Enable only if your app version exposes this option. SNI stays the same as the endpoint hostname.</small></span></label>}
          <Details title="Optional authorized authentication"><label className="check-option"><input type="checkbox" checked={auth} onChange={e=>{setAuth(e.target.checked);setUsername('');setPassword('');b.invalidate();}}/><span>My endpoint requires authentication.</span></label>
            {auth&&<><div className="two-fields"><Field label="Authorized username (local only)"><input value={username} onChange={e=>setUsername(e.target.value)} autoComplete="off" maxLength={140}/></Field><Field label="Authorized password (local only)"><input type="password" value={password} onChange={e=>setPassword(e.target.value)} autoComplete="new-password" maxLength={200}/></Field></div><p className="field-hint">This is a local worksheet. Credentials are not saved, sent, or included when you copy. Enter them directly into your Android app.</p>{(username||password)&&<Button variant="ghost" className="btn-sm" onClick={()=>{setUsername('');setPassword('');}}>Clear credentials</Button>}</>}
          </Details>
          <Details title={`Payload template · ${PAYLOAD_LABEL[b.form.type]}`}><Field label="Payload template"><textarea className="mono code-input" rows={7} value={b.template} onChange={e=>b.changeTemplate(e.target.value)} spellCheck={false} maxLength={4500}/></Field><HeaderEditor b={b}/></Details>
          {b.error&&<Notice tone="bad">{b.error}</Notice>}
          <div className="form-actions"><Button type="submit"><SlidersHorizontal size={17}/> Build settings</Button><Button variant="secondary" onClick={()=>{b.reset();setPassword('');setUsername('');setSni(false);setAuth(false);}}><RotateCcw size={15}/> Reset</Button></div>
        </form>
      </section>
    </div><aside className="tool-stack builder-aside">
      <section className="panel pad-panel" aria-label="Configuration output"><PanelHeader title="Configuration summary" description="Copy settings for manual entry, not native import."/>
        {b.output&&summary?<><Notice tone="good" title="Manual settings ready">{b.output.basis}. Check that your installed app supports the selected fields.</Notice><div className="code-card"><div className="code-header"><span><FileText size={15}/> MANUAL SETTINGS</span><CopyButton value={summary} label="Copy settings"/></div><pre><code>{summary}</code></pre></div><PayloadPreview output={b.output}/></>:<EmptyState icon={FileText} title="No configuration yet">Build settings from a matching confirmed result or a capability you supply.</EmptyState>}
      </section>
      <section className="panel aside-card"><ShieldCheck size={21}/><h3>Enter settings in {app.name}</h3><p>{app.note}</p><ol className="manual-steps"><li>Open your app’s custom connection settings, if present, and choose the same connection mode.</li><li>Enter the hostname and port. Copy a payload only if the app exposes a compatible editor.</li><li>Enter TLS/SNI and authentication only in supported, dedicated fields. If no such settings exist, this summary is for reference only.</li></ol><a className="text-link" href={`https://play.google.com/store/apps/details?id=${app.package}&hl=en`} target="_blank" rel="noreferrer">Official app listing <ExternalLink size={13}/></a></section>
    </aside></div>
  </div>;
}
