import { handleLabRequest } from '@/lib/server/api';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

type Context = { params: Promise<{ action: string }> };
function handler(req: Request, ctx: Context) {
  return ctx.params.then(({ action }) => handleLabRequest(req, action));
}
export { handler as POST, handler as OPTIONS };
