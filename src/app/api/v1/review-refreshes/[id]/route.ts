import { historyGET } from '@/lib/refresh-history-server';
export const dynamic = 'force-dynamic';
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  return historyGET(request, (await context.params).id);
}
