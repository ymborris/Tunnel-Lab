'use client';

import { useState } from 'react';
import { Activity, ArrowRight, Clock3, HardDrive, RotateCcw, Search, Trash2 } from 'lucide-react';
import { HISTORY_LIMIT } from '@/lib/client';
import { entryTarget, HISTORY_LABEL, type HistoryEntry } from '@/lib/model';
import { ActivityRow } from './dashboard';
import { seedFor, useLab, viewForEntry } from './lab-context';
import { Button, Chip, EmptyState, Field, Modal, PanelHeader, ToolTitle } from './ui';

export function TestHistory() {
  const { history,go,remove,clear } = useLab();
  const [query,setQuery] = useState('');
  const [filter,setFilter] = useState<'all'|HistoryEntry['kind']>('all');
  const [deleting,setDeleting] = useState<{ scope:'all' }|{scope:'single'; entry:HistoryEntry}|null>(null);
  const filtered = history.filter(x=>(filter==='all'||x.kind===filter)&&entryTarget(x).toLowerCase().includes(query.trim().toLowerCase()));
  return <div className="tool-view">
    <ToolTitle icon={Clock3} title="Test History" label="INSIGHTS / 07" badge={<Chip tone="teal"><HardDrive size={13}/> On this device</Chip>}>Reopen previous checks, prepare a retest, and manage the lookups saved in this browser.</ToolTitle>
    <section className="panel pad-panel history-panel"><PanelHeader title="Saved runs" description={`Up to ${HISTORY_LIMIT} recent runs. Credentials and authorization tokens are never saved.`} action={history.length>0?<Button variant="secondary" className="btn-sm" onClick={()=>setDeleting({scope:'all'})}><Trash2 size={16}/> Clear history</Button>:undefined}/>
      {history.length>0&&<div className="history-filters two-fields"><Field label="Search host or IP"><span className="input-with-icon"><Search size={16}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Filter by target"/></span></Field><Field label="Run type"><select value={filter} onChange={e=>setFilter(e.target.value as typeof filter)}><option value="all">All runs</option>{Object.entries(HISTORY_LABEL).map(([k,v])=><option value={k} key={k}>{v}</option>)}</select></Field></div>}
      {filtered.length?<div className="activity-list history-list">{filtered.map(entry=><ActivityRow key={entry.id} entry={entry} action={<><Button variant="secondary" className="btn-sm" onClick={()=>go(viewForEntry(entry),seedFor(entry,true))} aria-label={`Repeat test for ${entryTarget(entry)}`}><RotateCcw size={14}/> <span>Repeat</span></Button><Button variant="ghost" className="btn-icon" aria-label={`Delete run for ${entryTarget(entry)}`} title="Delete run" onClick={()=>setDeleting({scope:'single',entry})}><Trash2 size={16}/></Button></>}/>)}</div>:history.length?<EmptyState icon={Search} title="No runs match your filters" action={<Button variant="secondary" className="btn-sm" onClick={()=>{setQuery('');setFilter('all');}}>Reset filters</Button>}>Try a different hostname or change the run type.</EmptyState>:<EmptyState icon={Clock3} title="No test history yet" action={<Button variant="secondary" className="btn-sm" onClick={()=>go('host')}><Activity size={16}/> Open Host Checker <ArrowRight size={14}/></Button>}>Completed lookups and checks will appear here with their actual results.</EmptyState>}
    </section>
    {deleting&&<Modal title={deleting.scope==='all'?'Clear test history?':'Delete this run?'} onClose={()=>setDeleting(null)}><p className="muted">{deleting.scope==='all'?'All saved runs on this browser will be removed. This cannot be undone.':`The saved run for ${entryTarget(deleting.entry)} will be removed from this browser.`}</p><div className="dialog-actions"><Button variant="secondary" onClick={()=>setDeleting(null)}>Cancel</Button><Button variant="danger" onClick={()=>{if(deleting.scope==='all')clear(); else remove(deleting.entry.id);setDeleting(null);}}>{deleting.scope==='all'?'Clear history':'Delete run'}</Button></div></Modal>}
  </div>;
}
