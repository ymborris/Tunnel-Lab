import { Resolver } from 'node:dns/promises';
import { publicIp } from '../validation';

const createResolver = () => new Resolver({ timeout:2100, tries:1 });
export const dns = createResolver();
export function codeOf(error:unknown): string {
  return typeof error === 'object' && error != null && 'code' in error && typeof error.code === 'string' ? error.code : '';
}
export const emptyDns = (e:unknown) => ['ENODATA','ENOTFOUND','NXDOMAIN','ENONAME'].includes(codeOf(e));
export const slowDns = (e:unknown) => ['ETIMEOUT','ETIMEDOUT','EAI_AGAIN'].includes(codeOf(e));
export type Resolution = { addresses:string[]; pinned?:string; blocked?:boolean; timeout?:boolean; failure?:boolean };

export function pinAddresses(records: string[]):Resolution {
  if (records.length > 32) return { addresses:[],blocked:true };
  try {
    const addresses = [...new Set(records.map(publicIp))];
    return { addresses, pinned:addresses.find(ip => !ip.includes(':')) ?? addresses[0] };
  } catch { return { addresses:[], blocked:true }; }
}
export async function resolveEndpoint(host:string):Promise<Resolution> {
  const absolute = `${host}.`;
  const answers = await Promise.allSettled([dns.resolve4(absolute),dns.resolve6(absolute)]);
  // Fail closed if either family is unavailable for a reason other than an authoritative negative answer.
  if (answers.some(x => x.status === 'rejected' && !emptyDns(x.reason))) {
    return { addresses:[], timeout:answers.some(x => x.status === 'rejected' && slowDns(x.reason)), failure:true };
  }
  return pinAddresses(answers.flatMap(x => x.status === 'fulfilled' ? x.value : []));
}
