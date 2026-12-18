// src/app/api/integrations/sync/status/route.ts
// Informa somente se a unidade possui integração ativa com o Google Sheets.
// Disponível para administrador e franqueado da própria unidade; nunca retorna
// planilha, mapeamento, tokens ou credenciais.
import { NextRequest, NextResponse } from 'next/server';
import {
  AuthHttpError,
  handleAuthOrConfigError,
  requireAuthenticatedSession,
} from '@/src/services/auth/firebaseServerAuth';
import { hasActiveSheetsIntegration } from '@/src/services/integrations/integrationSyncService';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const { session } = await requireAuthenticatedSession(req);
    const unidadeId = req.nextUrl.searchParams.get('unidade_id')?.trim() || '';
    if (!unidadeId || !session.authorized_units.some((u) => u.unidade_id === unidadeId)) {
      throw new AuthHttpError(403, 'UNIT_NOT_AUTHORIZED', 'Unidade não autorizada.');
    }
    let sheets_active = false;
    try {
      sheets_active = await hasActiveSheetsIntegration(unidadeId);
    } catch (err) {
      console.error('Falha ao consultar integração ativa da unidade:', err);
    }
    return NextResponse.json({ unidade_id: unidadeId, sheets_active });
  } catch (err) {
    const mapped = handleAuthOrConfigError(err);
    return NextResponse.json(mapped.body, { status: mapped.status });
  }
}
