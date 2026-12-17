'use client';

import { useCallback, useEffect, useState } from 'react';
import { Activity, ArrowRight, BookOpen, ChevronRight, CircleHelp, Compass, Ellipsis, LayoutDashboard, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import { API_CONFIGURED, HISTORY_KEY, HISTORY_LIMIT, readHistory } from '@/lib/client';
import type { HistoryEntry, Seed } from '@/lib/model';
import { Analyzer } from './analyzer-view';
import { ConfigBuilder, PayloadLab } from './builders';
import { Dashboard } from './dashboard';
import { DomainExplorer, IpHunter } from './discovery-views';
import { TestHistory } from './history';
import { HostChecker } from './host-checker';
import { byId, href, LabContext, viewFor, type View } from './lab-context';
import { Button, cx, IconTile, Modal, Notice } from './ui';

const GROUPS:{ label:string; ids:View[] }[] = [
  { label:'WORKSPACE',ids:['dashboard'] },{ label:'DISCOVERY',ids:['ip','domain'] },{ label:'TEST & BUILD',ids:['host','payload','config'] },{ label:'INSIGHTS',ids:['analyzer','history'] },
];
function Brand() {
  return <><span className="brand-mark" aria-hidden="true"><svg viewBox="0 0 40 40" fill="none"><path d="M20 6.6 33 14.2v11.6L20 33.4 7 25.8V14.2L20 6.6Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"/><path d="m20 13.5 7.4 4.3v4.4L20 26.5l-7.4-4.3v-4.4l7.4-4.3Z" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"/><path d="m13 18 7 4 7-4m-7 4v11" stroke="currentColor" strokeWidth="1.65" strokeLinejoin="round" strokeLinecap="round"/></svg></span><span className="brand-type">TunnelLab <b>AI</b><small>NETWORK WORKSPACE</small></span></>;
}
const MOBILE = [
  {id:'dashboard',label:'Home',icon:LayoutDashboard},
  {id:'discover',label:'Discover',icon:Compass},
  {id:'host',label:'Check',icon:Activity},
  {id:'build',label:'Build',icon:SlidersHorizontal},
  {id:'more',label:'More',icon:Ellipsis},
] as const;
const SHEETS:{ [key:string]:{ label:string; ids:View[] } } = {
  discover:{ label:'Discovery tools',ids:['ip','domain'] }, build:{ label:'Build tools',ids:['payload','config'] }, more:{ label:'More tools',ids:['analyzer','history'] },
};

export function Workspace() {
  const [nav,setNav] = useState<{ view:View; seed?:Seed; version:number }>({view:'dashboard',version:0});
  const [currentHistory,setHistory] = useState<HistoryEntry[]>([]);
  const [loaded,setLoaded] = useState(false);
  const [storageIssue,setStorageIssue] = useState(false);
  const [dialog,setDialog] = useState<string|null>(null);
  const { view,seed,version } = nav;
  useEffect(()=>{
    setHistory(readHistory()); setLoaded(true);
    const listener = () => setNav(v=>{ const view = viewFor(window.location.hash); return v.view===view?v:{view,version:v.version+1}; });
    listener(); window.addEventListener('hashchange',listener); window.addEventListener('popstate',listener);
    return ()=>{ window.removeEventListener('hashchange',listener);window.removeEventListener('popstate',listener); };
  },[]);
  useEffect(()=>{ if (loaded) { try { localStorage.setItem(HISTORY_KEY,JSON.stringify(currentHistory)); } catch { setStorageIssue(true); } } },[loaded,currentHistory]);
  useEffect(()=>{ document.title = view==='dashboard'?'TunnelLab AI | Network workspace':`${byId(view).name} | TunnelLab AI`; },[view]);
  const go = useCallback((view:View,seed?:Seed)=>{
    if(viewFor(window.location.hash)!==view) window.history.pushState(null,'',href(view));
    setNav(v=>({ view,seed,version:v.version+1 })); setDialog(null);
    window.scrollTo({top:0,behavior:'instant'});
    requestAnimationFrame(()=>document.getElementById('workspace-main')?.focus({preventScroll:true}));
  },[]);
  const save = useCallback((entry:HistoryEntry)=>setHistory(list=>[entry,...list.filter(x=>x.id!==entry.id)].slice(0,HISTORY_LIMIT)),[]);
  const remove = useCallback((id:string)=>setHistory(list=>list.filter(x=>x.id!==id)),[]);
  const clear = useCallback(()=>setHistory([]),[]);
  const guides = useCallback(()=>setDialog('guide'),[]);
  const mobileActive = view==='ip'||view==='domain'?'discover':view==='payload'||view==='config'?'build':view==='analyzer'||view==='history'?'more':view;
  const current = byId(view);
  return <LabContext.Provider value={{history:currentHistory,save,remove,clear,go,guides}}>
    <a className="skip-link" href="#workspace-main">Skip to main content</a>
    <aside className="sidebar" aria-label="Workspace sidebar">
      <a className="brand" href={href('dashboard')} onClick={e=>{e.preventDefault();go('dashboard');}} aria-label="TunnelLab AI home"><Brand/></a>
      <nav className="sidebar-nav" aria-label="Workspace navigation">
        {GROUPS.map(group=><section key={group.label} className="nav-group" aria-label={group.label}>
          <div className="nav-group-label">{group.label}</div>
          {group.ids.map(id=>{ const item = byId(id), Icon=item.icon; return <a key={id} href={href(id)} onClick={e=>{e.preventDefault();go(id);}} className={cx('sidebar-link',view===id&&'is-active')} aria-current={view===id?'page':undefined}><Icon size={18} strokeWidth={1.8}/><span>{item.name}</span>{view===id&&<span className="nav-active-dot" aria-hidden="true"/>}</a>})}
        </section>)}
      </nav>
      <div className="sidebar-footer">
        <div className="sidebar-safety"><ShieldCheck size={17} aria-hidden="true"/><div><strong>Authorized use only</strong><p>Test endpoints you own or have permission to use.</p></div></div>
        <button className="sidebar-docs" type="button" onClick={guides}><BookOpen size={16}/> Usage guide <ArrowRight size={13}/></button>
      </div>
    </aside>
    <div className="workspace">
      <header className="topbar">
        <a className="brand mobile-brand" href={href('dashboard')} onClick={e=>{e.preventDefault();go('dashboard');}} aria-label="TunnelLab AI home"><Brand/></a>
        <div className="breadcrumbs"><span>Workspace</span><ChevronRight aria-hidden="true" size={14}/><strong>{current.name}</strong></div>
        <div className="topbar-actions"><span className="safe-pill"><span/> Authorized workspace</span><button type="button" className="top-guide" onClick={guides} aria-label="Open usage guide" title="Usage guide"><CircleHelp size={19}/><span>Guide</span></button></div>
      </header>
      <main className="workspace-main" id="workspace-main" tabIndex={-1}>
        {!API_CONFIGURED&&<Notice tone="warn" title="Network API not configured">This static deployment supports Payload Lab and Config Builder. Set the backend URL to enable network tools.</Notice>}
        {storageIssue&&<Notice tone="warn">Browser storage is unavailable or full. History will only last for this tab.</Notice>}
        <div key={version} className="view">
          {view==='dashboard'&&<Dashboard/>}
          {view==='ip'&&<IpHunter seed={seed}/>}
          {view==='domain'&&<DomainExplorer seed={seed}/>}
          {view==='host'&&<HostChecker seed={seed}/>}
          {view==='payload'&&<PayloadLab seed={seed}/>}
          {view==='config'&&<ConfigBuilder seed={seed}/>}
          {view==='analyzer'&&<Analyzer seed={seed}/>}
          {view==='history'&&<TestHistory/>}
        </div>
        <footer className="workspace-footer"><span>TunnelLab AI <b>·</b> Discover. Analyse. Generate. Test.</span><span>History stays in this browser.</span></footer>
      </main>
    </div>
    <nav className="bottom-nav" aria-label="Mobile navigation">{MOBILE.map(tab=>{ const Icon=tab.icon; return <button className={cx(mobileActive===tab.id&&'is-active')} key={tab.id} type="button" aria-current={mobileActive===tab.id?'page':undefined} aria-haspopup={tab.id in SHEETS?'dialog':undefined} onClick={()=>tab.id==='dashboard'||tab.id==='host'?go(tab.id):setDialog(tab.id)}><Icon size={21} strokeWidth={1.9}/><span>{tab.label}</span></button>; })}</nav>
    {dialog==='guide'&&<Modal title="Workspace guide" onClose={()=>setDialog(null)}>
      <div className="guide-intro"><IconTile icon={BookOpen}/><p>Start with public data. Verify the endpoint before testing it, then build only from the capabilities you know.</p></div>
      <ol className="guide-steps"><li><b>Discover a candidate.</b> Use IP Hunter for public associations or Domain Explorer for DNS and certificate records. A shared IP does not prove ownership.</li><li><b>Check the right layer.</b> Start with DNS. For active checks, publish a short-lived authorization token at the specified HTTPS URL. TCP reachability does not imply proxy access.</li><li><b>Build from evidence.</b> Use matching results or explicitly supply a known capability. Android settings are manual; no proprietary import format is assumed.</li><li><b>Review the result.</b> Test History stays on this device. The analyzer works locally; AI prioritization is optional and never receives credentials or raw payloads.</li></ol>
      <Notice tone="teal">This workspace does not verify free or zero-rated access, bypass carrier billing, or test third-party proxies without permission.</Notice>
      <div className="dialog-actions"><Button onClick={()=>setDialog(null)}>Back to workspace</Button></div>
    </Modal>}
    {dialog&&dialog in SHEETS&&<Modal className="mobile-sheet" title={SHEETS[dialog].label} onClose={()=>setDialog(null)}>
      <div className="sheet-list">{SHEETS[dialog].ids.map(id=>{ const item=byId(id); return <button type="button" key={id} onClick={()=>go(id)}><IconTile icon={item.icon} tone={item.tone}/><strong>{item.name}</strong><ChevronRight size={18}/></button>; })}{dialog==='more'&&<button type="button" onClick={guides}><IconTile icon={BookOpen} tone="teal"/><strong>Usage guide</strong><ChevronRight size={18}/></button>}</div>
    </Modal>}
  </LabContext.Provider>;
}
