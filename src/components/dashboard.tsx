'use client';

import { Activity, ArrowRight, ArrowUpRight, CheckCircle2, Clock3, Globe2, Radio, ScanLine, XCircle } from 'lucide-react';
import { BASE_PATH, dateTime } from '@/lib/client';
import { entryOutcome, entryTarget, entryTime, HISTORY_LABEL, type HistoryEntry } from '@/lib/model';
import { byId, href, TOOLS, useLab, viewForEntry } from './lab-context';
import { Chip, EmptyState, IconTile, PanelHeader, type Tone } from './ui';

export function ActivityRow({ entry, action }:{ entry:HistoryEntry; action?:React.ReactNode }) {
  const { go } = useLab();
  const tool = byId(viewForEntry(entry));
  const outcome = entryOutcome(entry);
  const target = entryTarget(entry);
  return <div className="activity-row">
    <button type="button" className="activity-main" onClick={()=>go(viewForEntry(entry),{entry})} aria-label={`Open ${HISTORY_LABEL[entry.kind].toLowerCase()} for ${target}`}>
      <IconTile icon={tool.icon} tone={tool.tone}/>
      <span className="activity-target"><strong>{target}{entry.kind==='host'&&entry.data.report.authorization!=='dns-only'?`:${entry.data.report.port}`:''}</strong><span>{HISTORY_LABEL[entry.kind]} {entry.kind==='host'&&entry.data.report.authorization==='dns-only'?'· DNS only':''}</span></span>
    </button>
    <div className="activity-status"><Chip dot tone={outcome.tone}>{outcome.text}</Chip><time dateTime={entryTime(entry)} title={entryTime(entry)}>{dateTime(entryTime(entry))}</time></div>
    {action&&<div className="activity-actions">{action}</div>}
  </div>;
}
export function Dashboard() {
  const { history,go } = useLab();
  const domainSet = new Set(history.flatMap(h=>h.kind==='ip'?h.data.candidates.map(c=>c.name):h.kind==='domain'?h.data.subdomains.map(c=>c.name):[]));
  const checks = history.flatMap(h=>h.kind==='host'?h.data.report.checks:[]);
  const metrics = [
    { label:'Total tests', value:history.length, icon:Activity, tone:'blue', hint:'Runs saved on this device' },
    { label:'Domains discovered', value:domainSet.size, icon:Globe2, tone:'teal', hint:'Unique candidate names' },
    { label:'Successful checks', value:checks.filter(c=>c.status==='available').length, icon:CheckCircle2, tone:'green', hint:'Individual checks available' },
    { label:'Failed checks', value:checks.filter(c=>c.status!=='available'&&c.status!=='not-tested').length, icon:XCircle, tone:'bad', hint:'Unsuccessful individual checks' },
  ] as const;
  return <div className="dashboard">
    <section className="hero" aria-labelledby="dashboard-title">
      <div className="hero-grid" aria-hidden="true"/>
      <div className="hero-art" aria-hidden="true"><img src={`${BASE_PATH}/network-topology.webp`} alt="" fetchPriority="high" width={1000} height={747}/></div>
      <div className="hero-content">
        <span className="hero-label"><Radio size={13} aria-hidden="true"/> NETWORK TOOLKIT</span>
        <h1 id="dashboard-title">Your network<br/><span>command center.</span></h1>
        <p className="hero-tagline">Discover. Analyse. Generate. Test.</p>
        <p className="hero-description">From public DNS discovery to authorized tests and Android tunnel settings.</p>
        <div className="hero-actions">
          <a href={href('host')} onClick={e=>{e.preventDefault();go('host');}} className="btn btn-primary"><Activity size={17}/> Open Host Checker <ArrowRight size={16}/></a>
          <a href={href('ip')} onClick={e=>{e.preventDefault();go('ip');}} className="btn btn-secondary"><ScanLine size={16}/> Explore an IP</a>
        </div>
      </div>
      <div className="hero-caption" aria-hidden="true"><span/> NETWORK TOPOLOGY <i/> FIG. 01</div>
    </section>
    <section className="metrics-grid" aria-label="Workspace statistics">
      {metrics.map(m=><article className="metric" key={m.label}>
        <div className="metric-top"><IconTile icon={m.icon} tone={m.tone as Tone}/><h2>{m.label}</h2></div>
        <div className="metric-bottom"><strong>{m.value}</strong><span>{m.hint}</span></div>
      </article>)}
    </section>
    <section className="toolbox" aria-labelledby="toolbox-title">
      <div className="section-heading"><div><h2 id="toolbox-title">Toolbox</h2><p>Find, verify, and configure your endpoints.</p></div><span className="section-tag"><span/> {String(TOOLS.length).padStart(2,'0')} MODULES</span></div>
      <div className="tools-grid">{TOOLS.map((tool,i)=><a href={href(tool.id)} key={tool.id} onClick={e=>{e.preventDefault();go(tool.id);}} className={`tool-card tone-${tool.tone}`}>
        <div className="tool-card-top"><IconTile tone={tool.tone} icon={tool.icon}/><span className="tool-index">0{i+1}</span><ArrowUpRight className="tool-arrow" aria-hidden="true" size={19}/></div>
        <div className="tool-card-text"><h3>{tool.name}</h3><p>{tool.description}</p></div>
      </a>)}</div>
    </section>
    <section className="panel recent-panel" aria-label="Recent activity">
      <PanelHeader title="Recent activity" icon={Clock3} description="Your latest runs on this device." action={<a className="btn btn-ghost btn-sm" href={href('history')} onClick={e=>{e.preventDefault();go('history');}}>View history <ArrowRight size={15}/></a>}/>
      {history.length?<div className="activity-list">{history.slice(0,4).map(h=><ActivityRow key={h.id} entry={h}/>)}</div>:<EmptyState icon={Clock3} title="No activity yet" className="compact-empty">Run a lookup or an authorized check to see the result here.</EmptyState>}
    </section>
  </div>;
}
