'use client';

import { useEffect, useRef, useState, type ComponentPropsWithoutRef, type ReactNode } from 'react';
import { ArrowDownRight, Check, CircleAlert, Clipboard, Info, LoaderCircle, X, type LucideIcon } from 'lucide-react';
import { copyText, dateTime } from '@/lib/client';
import { STATUS_LABEL, type SourceStatus, type Status } from '@/lib/model';

export const cx = (...v:(string|false|undefined|null)[]) => v.filter(Boolean).join(' ');
export type Tone = 'good'|'neutral'|'warn'|'bad'|'teal'|'blue'|'purple'|'amber'|'green';
export function IconTile({ icon:Icon,tone='teal', className }:{ icon:LucideIcon; tone?:Tone; className?:string }) {
  return <span className={cx('icon-tile',`tone-${tone}`,className)}><Icon aria-hidden="true" strokeWidth={1.85} /></span>;
}
export function Chip({ children, tone='neutral', dot=false }:{ children:ReactNode; tone?:Tone; dot?:boolean }) {
  return <span className={cx('chip',`tone-${tone}`,dot&&'with-dot')}>{dot&&<span className="chip-dot" aria-hidden="true"/>}{children}</span>;
}
export function StatusChip({ status }:{ status:Status }) {
  return <Chip dot tone={status==='available'?'good':status==='not-tested'?'neutral':status==='unavailable'?'bad':'warn'}>{STATUS_LABEL[status]}</Chip>;
}
export function Spinner() { return <LoaderCircle size={17} className="spinner" aria-hidden="true"/>; }
export function Button({ children, variant='primary', busy=false, className, disabled, type='button', ...props }:ComponentPropsWithoutRef<'button'> & { variant?:'primary'|'secondary'|'ghost'|'danger';busy?:boolean }) {
  return <button {...props} className={cx('btn',`btn-${variant}`,className)} type={type} disabled={disabled||busy} aria-busy={busy||undefined}>{busy&&<Spinner/>}{children}</button>;
}
export function CopyButton({ value, label='Copy', compact=false }:{ value:string; label?:string; compact?:boolean }) {
  const [state,setState] = useState<'idle'|'done'|'error'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout>|null>(null);
  useEffect(()=>()=>{if(timer.current) clearTimeout(timer.current);},[]);
  async function copy() {
    try { await copyText(value); setState('done'); }
    catch { setState('error'); }
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(()=>setState('idle'),2400);
  }
  return <span className="copy-wrap"><Button variant="secondary" className={compact?'btn-icon':'btn-sm'} onClick={copy} title={state==='error'?'Clipboard blocked; select the text to copy it.':label} aria-label={state==='done'?'Copied':label}>
    {state==='done'?<Check size={15}/>:state==='error'?<CircleAlert size={15}/>:<Clipboard size={15}/>} {!compact&&(state==='done'?'Copied':state==='error'?'Copy blocked':label)}
  </Button><span className="sr-only" aria-live="polite">{state==='done'?'Copied to clipboard.':state==='error'?'Clipboard blocked. Select and copy the text manually.':''}</span></span>;
}
export function Notice({ tone='neutral', children, title }:{ tone?:Tone; children:ReactNode; title?:string }) {
  const Icon = tone==='bad'||tone==='warn'?CircleAlert:tone==='good'?Check:Info;
  return <div role={tone==='bad'?'alert':undefined} className={cx('notice',`tone-${tone}`)}><Icon aria-hidden="true" size={17}/><div>{title&&<strong>{title}</strong>}{children}</div></div>;
}
export function Field({ label, hint, children, className }:{ label:string; hint?:string; children:ReactNode; className?:string }) {
  return <label className={cx('form-field',className)}><span className="field-label">{label}</span>{children}{hint&&<span className="field-hint">{hint}</span>}</label>;
}
export function EmptyState({ icon:Icon, title, children, action, className }:{ icon:LucideIcon; title:string; children:ReactNode; action?:ReactNode; className?:string }) {
  return <div className={cx('empty-state',className)}><IconTile icon={Icon} tone="teal"/><strong>{title}</strong><p>{children}</p>{action}</div>;
}
export function ToolTitle({ icon, tone='teal', label, title, children, badge }:{ icon:LucideIcon; tone?:Tone; label:string; title:string; children:ReactNode; badge?:ReactNode }) {
  return <div className="tool-heading"><div className="tool-heading-main"><IconTile icon={icon} tone={tone}/><div><p className="eyebrow">{label}</p><h1>{title}</h1></div></div>{badge&&<div className="tool-heading-badge">{badge}</div>}<p className="tool-intro">{children}</p></div>;
}
export function PanelHeader({ title, description, action, icon:Icon }:{title:string; description?:ReactNode; action?:ReactNode; icon?:LucideIcon}) {
  return <div className="panel-heading"><div>{<h2>{Icon&&<Icon aria-hidden="true" size={19}/>} {title}</h2>}{description&&<p>{description}</p>}</div>{action&&<div className="panel-actions">{action}</div>}</div>;
}
export function Busy({ children }:{ children:ReactNode }) {
  return <div className="busy-state" role="status"><Spinner/>{children}</div>;
}
export function SourceNote({ source }:{ source:SourceStatus }) {
  const statuses = { ok:'Returned data', empty:'No records', limited:'Limited', unavailable:'Unavailable' };
  return <div className="source-note"><div><strong>{source.name}</strong><p>{source.detail}</p><time title={source.at} dateTime={source.at}>{dateTime(source.at)}</time></div><Chip tone={source.status==='ok'?'good':source.status==='empty'?'neutral':'warn'}>{statuses[source.status]}</Chip></div>;
}
export function Details({ title, children, open }:{ title:ReactNode; children:ReactNode; open?:boolean }) {
  return <details className="details" open={open}><summary>{title}<ArrowDownRight size={16} aria-hidden="true"/></summary><div className="details-body">{children}</div></details>;
}
export function Modal({ title, onClose, children, className }:{ title:string; onClose:()=>void; children:ReactNode; className?:string }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(()=>{ref.current?.showModal();},[]);
  return <dialog ref={ref} aria-label={title} className={cx('dialog',className)} onCancel={e=>{e.preventDefault(); onClose();}} onClick={e=>{if(e.target===e.currentTarget) onClose();}}>
    <div className="dialog-content"><div className="dialog-title"><h2>{title}</h2><Button variant="ghost" className="btn-icon" aria-label="Close dialog" title="Close" onClick={onClose}><X size={20}/></Button></div>{children}</div>
  </dialog>;
}
