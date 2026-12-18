// src/app/api/integrations/test-connection/route.ts
import { NextRequest, NextResponse } from 'next/server';
import {
  AuthHttpError,
  handleAuthOrConfigError,
  requireAuthenticatedSession,
} from '@/src/services/auth/firebaseServerAuth';
import { runIntegrationLifecycleAction } from '@/src/services/integrations/firestoreIntegrationService';
import {
  readSheetHeaderRows,
  verifyGoogleSheetAccess,
} from '@/src/services/integrations/googleSheetsApiClient';
import {
  extractSpreadsheetId,
  normalizeColumnLetter,
  suggestColumnsFromHeaders,
} from '@/src/services/integrations/spreadsheetUtils';
import type { IntegrationType } from '@/src/types/integrations';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export async function POST(req: NextRequest) {
  try {
    const { session, idToken } = await requireAuthenticatedSession(req);
    if (session.user.role !== 'admin') {
      throw new AuthHttpError(
        403,
        'ADMIN_REQUIRED',
        'Acesso restrito aos administradores da franqueadora.'
      );
    }

    const body = (await req.json().catch(() => ({}))) as {
      integration_id?: string;
      spreadsheet_url?: string;
      spreadsheet_id?: string;
      sheet_name?: string;
      integration_type?: IntegrationType;
      write_test_column?: string;
    };

    if (body.integration_id) {
      const result = await runIntegrationLifecycleAction(
        body.integration_id,
        'test',
        session,
        idToken
      );
      return NextResponse.json(result);
    }

    const spreadsheetId =
      body.spreadsheet_id?.trim() ||
      extractSpreadsheetId(body.spreadsheet_url || '').spreadsheetId;
    const sheetName = String(body.sheet_name ?? '').trim();

    if (!spreadsheetId || !sheetName) {
      return NextResponse.json(
        {
          ok: false,
          configured: false,
          message: 'Informe um link válido do Google Sheets e a aba de destino.',
        },
        { status: 400 }
      );
    }

    // Teste de escrita não destrutivo (regrava o mesmo conteúdo) quando uma coluna é informada.
    const writeTestColumn = normalizeColumnLetter(body.write_test_column || '') || null;
    const check = await verifyGoogleSheetAccess(spreadsheetId, sheetName, { writeTestColumn });
    if (!check.ok) {
      return NextResponse.json(check);
    }
    // Sugestão de colunas pelo cabeçalho (somente leitura). O valor do administrador prevalece.
    let header_suggestions = {};
    try {
      const type: IntegrationType =
        body.integration_type === 'indicadores_consolidados' ? 'indicadores_consolidados' : 'movimentos_diarios';
      header_suggestions = suggestColumnsFromHeaders(
        await readSheetHeaderRows(spreadsheetId, sheetName),
        type
      );
    } catch (err) {
      console.error('Falha ao ler cabeçalhos para sugestão de mapeamento:', err);
    }
    return NextResponse.json({ ...check, header_suggestions });
  } catch (err) {
    const mapped = handleAuthOrConfigError(err);
    return NextResponse.json(mapped.body, { status: mapped.status });
  }
}
