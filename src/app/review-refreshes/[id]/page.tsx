import { notFound } from 'next/navigation';
import { requireAdminPage } from '@/lib/require-admin-page';
import { ReviewRefreshHistory } from '@/components/ReviewRefreshHistory';
import { UUID } from '@/lib/refresh-history';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'Refresh details — Custom Widgets' };
export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireAdminPage();
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  return <ReviewRefreshHistory runId={id} />;
}
