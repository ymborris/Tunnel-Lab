'use client';

import { createContext, useContext } from 'react';
import { Activity, Braces, Clock3, Globe2, LayoutDashboard, Radar, SlidersHorizontal, Sparkles, type LucideIcon } from 'lucide-react';
import type { HistoryEntry, Seed } from '@/lib/model';
import type { Tone } from './ui';

export const TOOLS = [
  { id:'ip', hash:'ip-hunter', name:'IP Hunter', icon:Radar, tone:'teal', description:'Find candidate domains tied to a public IPv4 or IPv6 address.' },
  { id:'domain', hash:'domain-explorer', name:'Domain Explorer', icon:Globe2, tone:'blue', description:'Inspect DNS records, certificates, and publicly logged subdomains.' },
  { id:'host', hash:'host-checker', name:'Host Checker', icon:Activity, tone:'green', description:'Test DNS, TCP, HTTP, TLS, and authorized proxy endpoints.' },
  { id:'payload', hash:'payload-lab', name:'Payload Lab', icon:Braces, tone:'purple', description:'Build, edit, and validate CONNECT, GET, and WebSocket templates.' },
  { id:'config', hash:'config-builder', name:'Config Builder', icon:SlidersHorizontal, tone:'amber', description:'Prepare copyable settings for your Android tunnelling app.' },
  { id:'analyzer', hash:'ai-analyzer', name:'AI Analyzer', icon:Sparkles, tone:'blue', description:'Understand real test results and find the next step.' },
] as const;
export const PAGES = [
  { id:'dashboard', hash:'', name:'Dashboard', icon:LayoutDashboard, tone:'teal' }, ...TOOLS,
  { id:'history', hash:'test-history', name:'Test History', icon:Clock3, tone:'teal' },
] as const;
export type View = typeof PAGES[number]['id'];
export type NavItem = { id:View; hash:string; name:string; icon:LucideIcon; tone:Tone };
export const byId = (id:View):NavItem => PAGES.find(p=>p.id===id)!;
export const href = (view:View) => `#${byId(view).hash}`;
export function viewFor(hash:string):View { return PAGES.find(p=>p.hash===hash.replace(/^#/,''))?.id || 'dashboard'; }
export const viewForEntry = (entry:HistoryEntry):View => entry.kind;
export function seedFor(entry:HistoryEntry,repeat=false):Seed {
  if (!repeat) return { entry };
  if (entry.kind==='host') return { repeat:true, report:entry.data.report };
  return { repeat:true, input:entry.kind==='ip'?entry.data.ip:entry.data.domain };
}
export type Lab = {
  history:HistoryEntry[]; save:(entry:HistoryEntry)=>void; remove:(id:string)=>void; clear:()=>void;
  go:(view:View,seed?:Seed)=>void; guides:()=>void;
};
export const LabContext = createContext<Lab|null>(null);
export function useLab() { const ctx = useContext(LabContext); if(!ctx) throw new Error('Workspace context missing'); return ctx; }
