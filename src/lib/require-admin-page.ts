import { redirect } from 'next/navigation';
import { requireAdmin } from './require-admin';
export async function requireAdminPage() {
  const result = await requireAdmin();
  if (result.error) redirect('/login?error=not_authorized');
  return result.user;
}
