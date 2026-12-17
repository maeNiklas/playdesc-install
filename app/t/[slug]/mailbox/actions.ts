'use server';

import { revalidatePath } from 'next/cache';
import { getTenantContext } from '@/lib/auth';
import { disconnectMailbox, setDefaultMailbox } from '@/lib/mailbox';

export async function disconnectMyMailbox(slug: string, fd: FormData) {
  const ctx = await getTenantContext(slug);
  await disconnectMailbox(ctx.email, String(fd.get('id')));
  revalidatePath(`/t/${slug}`, 'layout');
}

export async function makeDefaultMailbox(slug: string, fd: FormData) {
  const ctx = await getTenantContext(slug);
  await setDefaultMailbox(ctx.email, String(fd.get('id')));
  revalidatePath(`/t/${slug}`, 'layout');
}

export async function cancelScheduled(slug: string, id: string) {
  const { cancelScheduledEmail } = await import('../actions');
  await cancelScheduledEmail(slug, id);
}
