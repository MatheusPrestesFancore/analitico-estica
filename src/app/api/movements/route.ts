// src/app/api/movements/route.ts
import { NextRequest, NextResponse } from 'next/server';
import {
  handleAuthOrConfigError,
  requireAuthenticatedSession,
} from '@/src/services/auth/firebaseServerAuth';
import {
  findAuthorizedMovementByIdFromFirestore,
  listAuthorizedMovementsFromFirestore,
  saveMovementTransactional,
} from '@/src/services/movements/firestoreMovementService';
import type { MovimentoPeriodo, SaveMovementInput } from '@/src/types/movements';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Envio inclui sincronização com Google Sheets
export const maxDuration = 30;

export async function GET(req: NextRequest) {
  try {
    const { session, idToken } = await requireAuthenticatedSession(req);
    const movementId = req.nextUrl.searchParams.get('movement_id');

    if (movementId) {
      const record = await findAuthorizedMovementByIdFromFirestore(
        movementId,
        session,
        idToken
      );
      if (!record) {
        return NextResponse.json(
          { error: 'Movimento não encontrado.', code: 'NOT_FOUND' },
          { status: 404 }
        );
      }
      return NextResponse.json({ record });
    }

    const unidadeId = req.nextUrl.searchParams.get('unidade_id');
    const rawPeriodo = req.nextUrl.searchParams.get('periodo');
    const periodo: MovimentoPeriodo | null =
      rawPeriodo === 'Matutino' || rawPeriodo === 'Vespertino'
        ? rawPeriodo
        : null;
    const startDate = req.nextUrl.searchParams.get('start_date');
    const endDate = req.nextUrl.searchParams.get('end_date');

    const records = await listAuthorizedMovementsFromFirestore(session, idToken, {
      unidade_id: unidadeId,
      periodo,
      start_date: startDate,
      end_date: endDate,
    });

    return NextResponse.json({ records });
  } catch (err) {
    const mapped = handleAuthOrConfigError(err);
    return NextResponse.json(mapped.body, { status: mapped.status });
  }
}

export async function POST(req: NextRequest) {
  try {
    const { session, idToken } = await requireAuthenticatedSession(req);
    let body: Partial<SaveMovementInput>;
    try {
      body = (await req.json()) as Partial<SaveMovementInput>;
    } catch {
      return NextResponse.json(
        { error: 'Corpo da requisição inválido.', code: 'INVALID_BODY' },
        { status: 400 }
      );
    }

    const result = await saveMovementTransactional(
      {
        movement_id: typeof body.movement_id === 'string' ? body.movement_id : null,
        unidade_id: String(body.unidade_id ?? ''),
        data_movimento: String(body.data_movimento ?? ''),
        periodo: body.periodo as MovimentoPeriodo,
        sessoes_25: (body.sessoes_25 ?? 0) as number,
        sessoes_50: (body.sessoes_50 ?? 0) as number,
        sessoes_experimentais: (body.sessoes_experimentais ?? 0) as number,
        faltas_experimentais: (body.faltas_experimentais ?? 0) as number,
        faltas_clientes: (body.faltas_clientes ?? 0) as number,
        cancelamentos: (body.cancelamentos ?? 0) as number,
        observacoes: String(body.observacoes ?? ''),
        status: body.status === 'Enviado' ? 'Enviado' : 'Rascunho',
      },
      session,
      idToken
    );

    if (!result.ok || !result.record) {
      return NextResponse.json(
        { error: result.error, code: result.code },
        { status: result.statusCode ?? 400 }
      );
    }

    return NextResponse.json(
      { record: result.record },
      { status: result.statusCode ?? 200 }
    );
  } catch (err) {
    const mapped = handleAuthOrConfigError(err);
    return NextResponse.json(mapped.body, { status: mapped.status });
  }
}

export async function DELETE() {
  return NextResponse.json(
    {
      error: 'Exclusão de movimentos não permitida nesta versão.',
      code: 'DELETE_DISABLED',
    },
    { status: 403 }
  );
}
