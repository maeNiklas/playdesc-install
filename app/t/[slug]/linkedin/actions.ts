'use server';

import { cancelLinkedInOutreach, checkLinkedInOutreach } from '../linkedin-actions';

/** Formulärvarianter (returnerar inget) av utskicksåtgärderna, för listan i LinkedIn-kanalen. */
export async function cancelOutreachForm(slug: string, id: string) {
  await cancelLinkedInOutreach(slug, id);
}
export async function checkOutreachForm(slug: string, id: string) {
  await checkLinkedInOutreach(slug, id);
}
