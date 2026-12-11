import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

export const dynamic = 'force-dynamic';

// Health check + Supabase keep-alive. Free-tier Supabase pauses a project
// after ~7 days without activity (BortyTradeHub was paused on 2026-12-01).
// A daily GitHub Action calls this; the one-row read counts as activity.
// Uses only the public key the site already ships; returns no data.
const NO_STORE = { 'Cache-Control': 'no-store' };

export async function GET() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) {
    return NextResponse.json({ ok: false, db: 'not configured' }, { status: 500, headers: NO_STORE });
  }

  const started = Date.now();
  const { error } = await createClient(url, key, { auth: { persistSession: false } })
    .from('trade_listings')
    .select('id', { head: true, count: 'exact' })
    .limit(1);
  const ms = Date.now() - started;

  if (error) {
    return NextResponse.json({ ok: false, db: 'error', ms }, { status: 503, headers: NO_STORE });
  }
  return NextResponse.json({ ok: true, db: 'ok', ms }, { headers: NO_STORE });
}
