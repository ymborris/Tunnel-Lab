'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Activity, ArrowRight, Braces, ClipboardList, LockKeyhole, Sparkles } from 'lucide-react';
import { ACTIONS, FOCUS, actionIds, type ActionId, type Focus } from '@/lib/analyzer';
import { api, dateTime, message } from '@/lib/client';
import { CHECKS, confirmedTypes, PAYLOAD_LABEL, PAYLOAD_TYPES, type PayloadType, type Seed } from '@/lib/model';
import { reviewPayload } from '@/lib/payload';
import { useLab } from './lab-context';
import { Button, Chip, EmptyState, Field, Notice, PanelHeader, StatusChip, ToolTitle } from './ui';

export function Analyzer({ seed }:{ seed?:Seed }) {
  const { history,go } = useLab();
  const all = useMemo(()=>{
    const runs = history.flatMap(x=>x.kind==='host'?[x.data]:[]);
    if (seed?.entry?.kind==='host'&&!runs.some(x=>x.report.id===seed.entry?.id)) runs.unshift(seed.entry.data);
    return runs;
  },[history,seed]);
  const [id,setId] = useState(seed?.entry?.kind==='host'?seed.entry.id:'');
  const [focus,setFocus] = useState<Focus>('summary');
  const [status,setStatus] = useState<'loading'|'enabled'|'off'|'unreachable'>('loading');
  const [busy,setBusy] = useState(false);
  const [consent,setConsent] = useState(false);
  const [error,setError] = useState('');
  const [prioritized,setPrioritized] = useState<{ ids:ActionId[]; ai:boolean }>();
  const [type,setType] = useState<PayloadType>('connect');
  const [input,setInput] = useState('');
  const [syntax,setSyntax] = useState<ReturnType<typeof reviewPayload>>();
  const selected = all.find(r=>r.report.id===id) || all[0];
  const report = selected?.report;
  const local = report?actionIds(report,focus):[];
  const order = prioritized?.ids || local;
  useEffect(()=>{
    let alive = true;
    api<{ai:boolean}>('status',{}).then(result=>{if(alive)setStatus(result.ai?'enabled':'off');}).catch(()=>{if(alive)setStatus('unreachable');});
    return ()=>{alive=false;};
  },[]);
  async function analyze() {
    if (!selected||!consent||busy||local.length<2) return;
    setError('');setBusy(true);setPrioritized(undefined);
    try { setPrioritized(await api<{ids:ActionId[];ai:boolean}>('analyze',{ ...selected,focus })); }
    catch (err) { setError(message(err)); }
    finally { setBusy(false); }
  }
  function syntaxCheck(e:FormEvent) { e.preventDefault(); setSyntax(reviewPayload(input,type)); }
  return <div className="tool-view">
    <ToolTitle icon={Sparkles} tone="blue" title="AI Analyzer" label="INSIGHTS / 06" badge={<Chip tone="blue" dot>Evidence-based</Chip>}>Understand real Host Checker results and review payload syntax. Local analysis is always available; AI prioritization is optional.</ToolTitle>
    <div className="tool-layout"><div className="tool-stack">
      <section className="panel pad-panel"><PanelHeader title="Analyze a saved run" description="Recommendations use the exact checks that were performed."/>
        {!report?<EmptyState icon={Activity} title="No Host Checker results yet" action={<Button variant="secondary" className="btn-sm" onClick={()=>go('host')}>Open Host Checker <ArrowRight size={16}/></Button>}>Run a DNS check or an authorized test first. The analyzer does not invent a result.</EmptyState>:<>
          <div className="two-fields analyzer-fields"><Field label="Host Checker result"><select disabled={busy} value={report.id} onChange={e=>{setId(e.target.value);setError('');setPrioritized(undefined);}}>{all.map(x=><option value={x.report.id} key={x.report.id}>{x.report.hostname}{x.report.authorization==='dns-only'?' · DNS only':`:${x.report.port}`} · {dateTime(x.report.at)}</option>)}</select></Field><Field label="Analysis focus"><select value={focus} disabled={busy} onChange={e=>{setFocus(e.target.value as Focus);setError('');setPrioritized(undefined);}}>{Object.entries(FOCUS).map(([id,label])=><option key={id} value={id}>{label}</option>)}</select></Field></div>
          <div className="analysis-evidence"><h3>What the checker observed</h3>{(focus==='failure'&&report.checks.some(c=>c.status!=='available'&&c.status!=='not-tested')?report.checks.filter(c=>c.status!=='available'&&c.status!=='not-tested'):report.checks).map(c=><div className="analysis-check" key={c.type}><div><b>{CHECKS.find(x=>x.id===c.type)?.label}</b><p>{c.detail}</p></div><StatusChip status={c.status}/></div>)}</div>
          <div className="analysis-evidence"><div className="flex items-center gap-2 flex-wrap"><h3>Recommended next steps</h3><Chip tone={prioritized?.ai?'purple':'neutral'}>{prioritized?.ai?'AI-prioritized':'Local analysis'}</Chip></div>
            {order.length?<ol className="action-list">{order.map(a=><li key={a}><strong>{ACTIONS[a].title}</strong><p>{ACTIONS[a].body}</p>{a==='dns_records'&&<Button variant="ghost" className="btn-sm" onClick={()=>go('domain',{input:report.hostname})}>Open Domain Explorer <ArrowRight size={14}/></Button>}{'page' in ACTIONS[a]&&(ACTIONS[a] as {page?:string}).page==='host'&&<Button variant="ghost" className="btn-sm" onClick={()=>go('host',{report,repeat:true})}>Open Host Checker <ArrowRight size={14}/></Button>}</li>)}</ol>:<p className="muted">No additional action was identified from these results.</p>}
          </div>
          {confirmedTypes(report).length>0&&<div className="result-actions"><span>Template options backed by this run:</span>{confirmedTypes(report).map(type=><Button key={type} variant="secondary" className="btn-sm" onClick={()=>go('payload',{evidence:{report,type}})}><Braces size={16}/>{PAYLOAD_LABEL[type]}</Button>)}</div>}
          <div className="option-block ai-options"><strong><Sparkles size={16}/> Optional AI prioritization</strong>
            {status==='loading'?<p className="field-hint">Checking AI availability…</p>:status==='enabled'?local.length<2?<p className="field-hint">This result has at most one relevant next step, so local analysis is sufficient.</p>:<><label className="check-option"><input type="checkbox" checked={consent} disabled={busy} onChange={e=>setConsent(e.target.checked)}/><span>Send only check types, status codes, and vetted suggestions to the AI provider. No hostnames, IPs, raw payloads, or credentials are sent.</span></label><Button className="btn-sm" variant="secondary" busy={busy} disabled={!consent} onClick={analyze}>Prioritize with AI</Button></>:<p className="field-hint">{status==='off'?'No AI key is configured. Local analysis and templates are available.':'Could not check AI availability. Local analysis is still available.'}</p>}
            {error&&<Notice tone="warn">{error}</Notice>}
          </div>
        </>}
      </section>
      <section className="panel pad-panel"><PanelHeader title="Review payload syntax" description="This review runs in your browser. It never sends a request to an endpoint."/>
        <form className="form-stack" onSubmit={syntaxCheck}><Field label="Payload type"><select value={type} onChange={e=>{setType(e.target.value as PayloadType);setSyntax(undefined);}}>{PAYLOAD_TYPES.map(t=><option key={t} value={t}>{PAYLOAD_LABEL[t]}</option>)}</select></Field><Field label="Payload text"><textarea className="mono code-input" spellCheck={false} placeholder="Paste one HTTP request. Omit any credentials." value={input} maxLength={5000} required rows={5} onChange={e=>{setInput(e.target.value);setSyntax(undefined);}}/></Field>
          {syntax&&<Notice tone={syntax.ok?'good':'warn'}>{syntax.text}</Notice>}<div className="form-actions"><Button type="submit"><ClipboardList size={16}/> Review syntax</Button></div>
        </form>
      </section>
    </div><aside className="tool-aside"><section className="panel aside-card"><LockKeyhole size={21}/><h3>Built on real observations</h3><p>The analyzer never supplies an untested host, a working proxy claim, or a free internet configuration. No credentials are saved or shared.</p></section><section className="panel aside-card"><Activity size={21}/><h3>Different layers, different answers</h3><p>A DNS match names an address. TCP reachability means a port accepted a connection. Proxy authorization is still a separate question.</p></section></aside></div>
  </div>;
}
