// src/app/api/integrations/test-connection/route.ts
import { NextRequest, NextResponse } from 'next/server';
import {
  AuthHttpError,
  handleAuthOrConfigError,
  requireAuthenticatedSession,
} from '@/src/services/auth/firebaseServerAuth';
import { runIntegrationLifecycleAction } from '@/src/services/integrations/firestoreIntegrationService';
import { verifyGoogleSheetAccess } from '@/src/services/integrations/googleSheetsApiClient';
import { extractSpreadsheetId } from '@/src/services/integrations/spreadsheetUtils';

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

    const check = await verifyGoogleSheetAccess(spreadsheetId, sheetName);
    return NextResponse.json(check);
  } catch (err) {
    const mapped = handleAuthOrConfigError(err);
    return NextResponse.json(mapped.body, { status: mapped.status });
  }
}
