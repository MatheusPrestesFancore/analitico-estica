// src/app/api/integrations/sync/retry/route.ts
// Reenvio manual das sincronizações pendentes/falhas das unidades do administrador.
import { NextRequest, NextResponse } from 'next/server';
import {
  handleAuthOrConfigError,
  requireAdminSession,
  requireAuthenticatedSession,
} from '@/src/services/auth/firebaseServerAuth';
import { retryPendingSyncs } from '@/src/services/integrations/integrationSyncService';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const { session } = await requireAuthenticatedSession(req);
    requireAdminSession(session);
    const report = await retryPendingSyncs({
      unitIds: session.authorized_units.map((u) => u.unidade_id),
      maxMovements: 40,
      trigger: 'reenvio_manual',
    });
    return NextResponse.json(report, { status: report.configured ? 200 : 503 });
  } catch (err) {
    const mapped = handleAuthOrConfigError(err);
    return NextResponse.json(mapped.body, { status: mapped.status });
  }
}
