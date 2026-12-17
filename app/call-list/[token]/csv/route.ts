import { NextResponse } from 'next/server';
import { buildCallList, callListCsv, resolveCallList } from '@/lib/call-list';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/** GET /call-list/<token>/csv – ringlistan som CSV (även för Google Sheets IMPORTDATA, med ?bom=0). */
export async function GET(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const ref = await resolveCallList(token);
  const tenant = ref?.tenant;
  if (!ref || !tenant) return NextResponse.json({ error: 'not_found' }, { status: 404 });
  const sp = new URL(req.url).searchParams;
  const all = await buildCallList(tenant.id, 150, ref.list?.id ?? null);
  let csv = callListCsv(sp.get('phone') === '1' ? all.filter((r) => r.phone).map((r, i) => ({ ...r, rank: i + 1 })) : all);
  const forSheets = sp.get('bom') === '0';
  if (forSheets) csv = csv.replace(/^﻿/, '');
  const file = `call-list-${(ref.list?.name ?? tenant.name).toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${new Date().toISOString().slice(0, 10)}.csv`;
  return new NextResponse(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      ...(forSheets ? {} : { 'Content-Disposition': `attachment; filename="${file}"` }),
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex',
    },
  });
}
