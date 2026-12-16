// src/app/api/integrations/route.ts
import { NextRequest, NextResponse } from 'next/server';
import {
  handleAuthOrConfigError,
  requireAuthenticatedSession,
} from '@/src/services/auth/firebaseServerAuth';
import {
  listIntegrationsForAdmin,
  runIntegrationLifecycleAction,
  saveIntegrationForAdmin,
  type SaveIntegrationInput,
} from '@/src/services/integrations/firestoreIntegrationService';
import { isGoogleSheetsOAuthConfigured } from '@/src/services/integrations/googleSheetsApiClient';
import type { IntegrationActionType } from '@/src/types/integrations';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

export async function GET(req: NextRequest) {
  try {
    const { session, idToken } = await requireAuthenticatedSession(req);
    const unidadeId = req.nextUrl.searchParams.get('unidade_id');
    const integrations = await listIntegrationsForAdmin(
      session,
      idToken,
      unidadeId
    );

    return NextResponse.json({
      integrations,
      google_sheets_configured: await isGoogleSheetsOAuthConfigured(),
    });
  } catch (err) {
    const mapped = handleAuthOrConfigError(err);
    return NextResponse.json(mapped.body, { status: mapped.status });
  }
}

export async function POST(req: NextRequest) {
  try {
    const { session, idToken } = await requireAuthenticatedSession(req);
    const body = (await req.json().catch(() => ({}))) as Partial<SaveIntegrationInput>;

    const integration = await saveIntegrationForAdmin(
      {
        integration_id: body.integration_id ?? null,
        unidade_id: String(body.unidade_id ?? ''),
        spreadsheet_url: String(body.spreadsheet_url ?? ''),
        sheet_name: String(body.sheet_name ?? ''),
        integration_type:
          body.integration_type === 'indicadores_consolidados'
            ? 'indicadores_consolidados'
            : 'movimentos_diarios',
        field_mapping: body.field_mapping ?? {},
        preserve_unmapped_columns: body.preserve_unmapped_columns !== false,
      },
      session,
      idToken
    );

    return NextResponse.json({
      integration,
      google_sheets_configured: await isGoogleSheetsOAuthConfigured(),
    });
  } catch (err) {
    const mapped = handleAuthOrConfigError(err);
    return NextResponse.json(mapped.body, { status: mapped.status });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const { session, idToken } = await requireAuthenticatedSession(req);
    const body = (await req.json().catch(() => ({}))) as {
      integration_id?: string;
      action?: IntegrationActionType;
    };

    const integrationId = String(body.integration_id ?? '').trim();
    const action = body.action;

    if (
      !integrationId ||
      !action ||
      !['test', 'activate', 'deactivate', 'reactivate', 'unlink'].includes(action)
    ) {
      return NextResponse.json(
        { error: 'Parâmetros inválidos para ação de integração.', code: 'INVALID_ACTION' },
        { status: 400 }
      );
    }

    const result = await runIntegrationLifecycleAction(
      integrationId,
      action,
      session,
      idToken
    );

    return NextResponse.json({
      ...result,
      google_sheets_configured: await isGoogleSheetsOAuthConfigured(),
    });
  } catch (err) {
    const mapped = handleAuthOrConfigError(err);
    return NextResponse.json(mapped.body, { status: mapped.status });
  }
}
