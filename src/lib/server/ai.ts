import { ACTIONS, FOCUS, actionIds, type ActionId, type Focus } from '../analyzer';
import { InputError } from '../validation';
import { authenticatedReport, wireActionIds } from './contract';
import { boundedText } from './security';

export const aiEnabled = () => Boolean(process.env.OPENAI_API_KEY);
export async function prioritize(body:Record<string,unknown>):Promise<{ ids:string[]; ai:boolean }> {
  if (!aiEnabled()) throw new InputError('Optional AI is not configured. Local analysis is still available.',503);
  const { report: wireReport, signature, focus } = body;
  const verified = authenticatedReport(wireReport, signature);
  if (!verified) throw new InputError('This result cannot be verified by the server. Repeat the Host Checker test; local review is still available.',422);
  if (typeof focus !== 'string' || !Object.hasOwn(FOCUS,focus)) throw new InputError('Choose a supported analysis focus.');
  const { report, legacy } = verified;
  const eligible = actionIds(report,focus as Focus);
  if (eligible.length < 2) return { ids:wireActionIds(eligible, legacy),ai:false };
  // Never send a username, password, arbitrary user input, hostname, IP address, or raw response.
  const context = report.checks.map(c=>({ kind:c.type, state:c.status, status_code:c.httpStatus }));
  try {
    const response = await fetch('https://api.openai.com/v1/responses',{
      method:'POST', cache:'no-store', redirect:'error', signal:AbortSignal.timeout(7000),
      headers:{ 'Content-Type':'application/json', Authorization:`Bearer ${process.env.OPENAI_API_KEY}` },
      body:JSON.stringify({ model:process.env.OPENAI_MODEL || 'gpt-4o-mini',store:false,max_output_tokens:220,
        instructions:'Prioritize the vetted troubleshooting action IDs using only the supplied diagnostic statuses. Do not write prose, invent capabilities or suggest new destinations. Return at most three unique IDs from the schema, most relevant first.',
        input:JSON.stringify({ focus, checks:context, candidates:eligible.map(id=>({id,label:ACTIONS[id].title})) }),
        text:{ format:{ type:'json_schema',name:'tunnellab_action_order',strict:true,schema:{ type:'object',properties:{ ids:{type:'array',items:{type:'string',enum:eligible}} },required:['ids'],additionalProperties:false } } } }),
    });
    if (!response.ok) { await response.body?.cancel(); throw new Error('Provider unavailable'); }
    const json = JSON.parse(await boundedText(response.body,48_000));
    const text = json.output?.flatMap((x:{ content?:{ type:string; text:string }[] })=>x.content||[]).find((x:{type:string})=>x.type==='output_text')?.text;
    const parsed = JSON.parse(text || '{}');
    if (!Array.isArray(parsed.ids) || parsed.ids.length < 1 || parsed.ids.length > 3 || parsed.ids.some((id:ActionId)=>!eligible.includes(id)) || new Set(parsed.ids).size!==parsed.ids.length) throw new Error('Invalid output');
    return { ids:wireActionIds(parsed.ids, legacy),ai:true };
  } catch { throw new InputError('The AI provider could not complete this review. Local analysis is still available.',502); }
}
