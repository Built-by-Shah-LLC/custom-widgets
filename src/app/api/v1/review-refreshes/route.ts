import { historyGET, triggerRefresh } from '@/lib/refresh-history-server';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;
export async function GET(request: Request) {
  return historyGET(request);
}
export const POST = triggerRefresh;
