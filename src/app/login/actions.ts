'use server';

import { isAdminUser } from '@/lib/admin-user';
import { redirect } from 'next/navigation';
import { createClient } from '@/lib/supabase/server';

export async function login(formData: FormData) {
  const email = formData.get('email') as string;
  const password = formData.get('password') as string;

  if (!email || !password) {
    redirect('/login?error=missing_fields');
  }

  const supabase = await createClient();

  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password,
  });

  if (error) {
    redirect('/login?error=invalid_credentials');
  }

  if (!isAdminUser(data.user)) {
    await supabase.auth.signOut();
    redirect('/login?error=not_authorized');
  }
  redirect('/');
}
