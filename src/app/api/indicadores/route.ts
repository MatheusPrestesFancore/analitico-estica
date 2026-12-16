// src/app/api/indicadores/route.ts
import { NextRequest, NextResponse } from 'next/server';
import {
  handleAuthOrConfigError,
  requireAuthenticatedSession,
} from '@/src/services/auth/firebaseServerAuth';
import { calculateIndicadoresFromFirestore } from '@/src/services/movements/firestoreMovementService';
import type { MovimentoPeriodo } from '@/src/types/movements';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const { session, idToken } = await requireAuthenticatedSession(req);
    const unidadeId = req.nextUrl.searchParams.get('unidade_id');
    const rawPeriodo = req.nextUrl.searchParams.get('periodo');
    const periodo: MovimentoPeriodo | null =
      rawPeriodo === 'Matutino' || rawPeriodo === 'Vespertino'
        ? rawPeriodo
        : null;
    const startDate = req.nextUrl.searchParams.get('start_date');
    const endDate = req.nextUrl.searchParams.get('end_date');

    const payload = await calculateIndicadoresFromFirestore(session, idToken, {
      unidade_id: unidadeId,
      periodo,
      start_date: startDate,
      end_date: endDate,
    });

    return NextResponse.json(payload);
  } catch (err) {
    const mapped = handleAuthOrConfigError(err);
    return NextResponse.json(mapped.body, { status: mapped.status });
  }
}
