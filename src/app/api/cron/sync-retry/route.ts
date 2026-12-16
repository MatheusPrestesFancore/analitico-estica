// src/app/api/cron/sync-retry/route.ts
// Reenvio automático (Vercel Cron). A Vercel envia "Authorization: Bearer <CRON_SECRET>".
// Sem CRON_SECRET configurado a rota fica desabilitada.
import { timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { retryPendingSyncs } from '@/src/services/integrations/integrationSyncService';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

function authorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = Buffer.from(req.headers.get('authorization') || '');
  const expected = Buffer.from(`Bearer ${secret}`);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

export async function GET(req: NextRequest) {
  if (!process.env.CRON_SECRET) {
    return NextResponse.json({ error: 'CRON_SECRET não configurado.' }, { status: 503 });
  }
  if (!authorized(req)) {
    return NextResponse.json({ error: 'Não autorizado.' }, { status: 401 });
  }
  try {
    const report = await retryPendingSyncs({ maxMovements: 50, trigger: 'reenvio_automatico' });
    return NextResponse.json(report);
  } catch (err) {
    console.error('Falha no cron de reenvio:', err);
    return NextResponse.json({ error: 'Falha no reenvio automático.' }, { status: 500 });
  }
}
