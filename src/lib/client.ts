import type { HistoryEntry } from './model';

export const BASE_PATH = process.env.NEXT_PUBLIC_TUNNELLAB_BASE_PATH || '';
const API_ORIGIN = process.env.NEXT_PUBLIC_TUNNELLAB_API_ORIGIN || '';
export const API_CONFIGURED = !!API_ORIGIN || process.env.NEXT_PUBLIC_TUNNELLAB_STATIC !== '1';
export const HISTORY_KEY = 'tunnellab.history.v1';
export const HISTORY_LIMIT = 60;

export async function api<T>(action:string,input:Record<string,unknown>):Promise<T> {
  if (!API_CONFIGURED) throw new Error('This GitHub Pages site has no API URL configured. Network tools require the TunnelLab backend; Payload Lab and Config Builder still work.');
  let response:Response;
  try {
    response = await fetch(`${API_ORIGIN ? API_ORIGIN.replace(/\/$/,'') : BASE_PATH}/api/lab/${action}`,{
      method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify(input), credentials:'omit', signal:AbortSignal.timeout(24_000),
    });
  } catch (e) {
    throw new Error(e instanceof Error && e.name==='TimeoutError' ? 'The server took too long to respond. Try again shortly.' : 'Could not reach the TunnelLab server. Check your internet connection or deployment settings.');
  }
  const data = await response.json().catch(()=>null);
  if (!response.ok || !data) throw new Error(typeof data?.error==='string'?data.error:'The server returned an unexpected response. Try again shortly.');
  return data as T;
}
export function readHistory():HistoryEntry[] {
  try {
    const raw = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter(x=>typeof x?.id==='string' && (x.kind==='host' && Array.isArray(x.data?.report?.checks) || x.kind==='ip' && Array.isArray(x.data?.candidates) || x.kind==='domain' && Array.isArray(x.data?.records))).slice(0,HISTORY_LIMIT);
  } catch { return []; }
}
export function message(e:unknown) { return e instanceof Error ? e.message : 'Something went wrong. Try again.'; }
export function dateTime(at:string, style:'short'|'full'='short') {
  const date = new Date(at);
  if (!Number.isFinite(date.valueOf())) return 'Time not available';
  const full:Intl.DateTimeFormatOptions = { year:'numeric',month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',timeZoneName:'short' };
  return new Intl.DateTimeFormat(undefined,style==='full'?full:{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'}).format(date);
}
export function csvDownload(filename:string, rows:(string|number)[][]) {
  const csv = rows.map(r=>r.map(x=>{
    let value = String(x);
    if (/^\s*[=+\-@\t\r]/.test(value)) value = "'"+value;
    return `"${value.replaceAll('"','""')}"`;
  }).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['\uFEFF',csv],{ type:'text/csv;charset=utf-8' }));
  const link = document.createElement('a'); link.href=url; link.download=filename; document.body.append(link); link.click(); link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),2500);
}
export async function copyText(text:string) {
  try { if (navigator.clipboard) { await navigator.clipboard.writeText(text); return; } } catch { /* try local selection */ }
  const field = document.createElement('textarea');
  field.value = text; field.style.cssText='position:fixed;top:0;left:0;width:2px;height:2px;opacity:0';
  document.body.append(field); field.focus(); field.select();
  const ok = document.execCommand('copy'); field.remove();
  if (!ok) throw new Error('Clipboard not available. Select and copy the text manually.');
}
