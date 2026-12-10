import { requireAdminPage } from '@/lib/require-admin-page';
import { ReviewRefreshHistory } from '@/components/ReviewRefreshHistory';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Review refreshes — Custom Widgets' };
export default async function Page() {
  await requireAdminPage();
  return <ReviewRefreshHistory />;
}
