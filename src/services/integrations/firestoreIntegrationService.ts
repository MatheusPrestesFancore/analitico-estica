// src/services/integrations/firestoreIntegrationService.ts
import {
  firestoreRestClient,
  type FirestoreDbClient,
} from '@/src/services/firebase/firestoreRestClient';
import { AuthHttpError } from '@/src/services/auth/firebaseServerAuth';
import type { AuthenticatedEsticaSession } from '@/src/types/auth';
import type {
  IntegrationActionType,
  IntegrationStatus,
  IntegrationType,
  SheetIntegrationConfig,
} from '@/src/types/integrations';
import {
  extractSpreadsheetId,
  normalizeColumnLetter,
} from './spreadsheetUtils';
import {
  isGoogleSheetsOAuthConfigured,
  verifyGoogleSheetAccess,
} from './googleSheetsApiClient';

export interface SaveIntegrationInput {
  integration_id?: string | null;
  unidade_id: string;
  spreadsheet_url: string;
  sheet_name: string;
  integration_type: IntegrationType;
  field_mapping: SheetIntegrationConfig['field_mapping'];
  preserve_unmapped_columns: boolean;
}

export async function listIntegrationsForAdmin(
  session: AuthenticatedEsticaSession,
  idToken: string,
  unidadeId?: string | null,
  db: FirestoreDbClient = firestoreRestClient
): Promise<SheetIntegrationConfig[]> {
  if (session.user.role !== 'admin') {
    throw new AuthHttpError(
      403,
      'ADMIN_REQUIRED',
      'Acesso restrito aos administradores da franqueadora.'
    );
  }

  const filters = [];
  if (unidadeId && unidadeId !== 'ALL') {
    const allowed = session.authorized_units.some(
      (u) => u.unidade_id === unidadeId
    );
    if (!allowed) {
      throw new AuthHttpError(
        403,
        'UNIT_NOT_AUTHORIZED',
        'Unidade não autorizada para este administrador.'
      );
    }
    filters.push({
      field: 'unidade_id',
      op: 'EQUAL' as const,
      value: unidadeId,
    });
  }

  const rows = await db.runQuery<SheetIntegrationConfig>(
    'integrations',
    filters,
    idToken
  );

  const allowedUnitIds = new Set(
    session.authorized_units.map((u) => u.unidade_id)
  );

  return rows
    .map((r) => r.data)
    .filter((item) => allowedUnitIds.has(item.unidade_id))
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export async function saveIntegrationForAdmin(
  input: SaveIntegrationInput,
  session: AuthenticatedEsticaSession,
  idToken: string,
  db: FirestoreDbClient = firestoreRestClient
): Promise<SheetIntegrationConfig> {
  if (session.user.role !== 'admin') {
    throw new AuthHttpError(
      403,
      'ADMIN_REQUIRED',
      'Acesso restrito aos administradores da franqueadora.'
    );
  }

  const targetUnit = session.authorized_units.find(
    (u) => u.unidade_id === input.unidade_id
  );
  if (!targetUnit) {
    throw new AuthHttpError(
      403,
      'UNIT_NOT_AUTHORIZED',
      'Unidade inválida ou não autorizada para este administrador.'
    );
  }

  const urlCheck = extractSpreadsheetId(input.spreadsheet_url || '');
  if (!urlCheck.valid || !urlCheck.spreadsheetId) {
    throw new AuthHttpError(
      400,
      'INVALID_SPREADSHEET_URL',
      urlCheck.error || 'Link da planilha Google Sheets inválido.'
    );
  }

  const sheetName = String(input.sheet_name || '').trim();
  if (!sheetName) {
    throw new AuthHttpError(
      400,
      'MISSING_SHEET_NAME',
      'Informe o nome da aba de destino.'
    );
  }

  const integrationType: IntegrationType =
    input.integration_type === 'indicadores_consolidados'
      ? 'indicadores_consolidados'
      : 'movimentos_diarios';

  const cleanedMapping: SheetIntegrationConfig['field_mapping'] = {};
  for (const [key, entry] of Object.entries(input.field_mapping || {})) {
    if (!entry) continue;
    const col = normalizeColumnLetter(entry.column_letter || '');
    if (!col) {
      throw new AuthHttpError(
        400,
        'INCOMPLETE_MAPPING',
        `Informe a coluna da planilha para o campo "${key}".`
      );
    }
    cleanedMapping[key as keyof SheetIntegrationConfig['field_mapping']] = {
      field_key: key as SheetIntegrationConfig['field_mapping'][keyof SheetIntegrationConfig['field_mapping']] extends { field_key: infer K } ? K : never,
      column_letter: col,
      sheet_header: entry.sheet_header ? String(entry.sheet_header).trim() : '',
      preserve_formula: entry.preserve_formula !== false,
    };
  }

  if (Object.keys(cleanedMapping).length === 0) {
    throw new AuthHttpError(
      400,
      'EMPTY_MAPPING',
      'Selecione e mapeie pelo menos um campo para envio.'
    );
  }

  const now = new Date().toISOString();
  const integrationId =
    input.integration_id?.trim() ||
    `int-${targetUnit.unidade_id.toLowerCase()}-${Date.now()}`;

  const docPath = `integrations/${integrationId}`;
  const existingSnap = await db.getDocument<SheetIntegrationConfig>(
    docPath,
    idToken
  );
  const existing = existingSnap.exists ? existingSnap.data : null;

  if (existing && existing.integration_status === 'desvinculada') {
    throw new AuthHttpError(
      400,
      'INTEGRATION_UNLINKED',
      'Integração desvinculada não pode ser editada. Cadastre um novo vínculo.'
    );
  }

  // Não marca como ativa antes de validar acesso real à planilha via Google OAuth 2.0
  const nextStatus: IntegrationStatus = isGoogleSheetsOAuthConfigured()
    ? 'aguardando_validacao'
    : 'nao_configurada';

  const saved: SheetIntegrationConfig = {
    integration_id: integrationId,
    unidade_id: targetUnit.unidade_id,
    unidade_nome: targetUnit.nome_unidade,
    spreadsheet_url: input.spreadsheet_url.trim(),
    spreadsheet_id: urlCheck.spreadsheetId,
    sheet_name: sheetName,
    integration_type: integrationType,
    field_mapping: cleanedMapping,
    preserve_unmapped_columns: input.preserve_unmapped_columns !== false,
    integration_status: nextStatus,
    created_at: existing?.created_at ?? now,
    updated_at: now,
    last_validated_at: null,
    last_sync_at: existing?.last_sync_at ?? null,
    last_error: null,
    deactivated_at: existing?.deactivated_at ?? null,
    deactivated_by: existing?.deactivated_by ?? null,
    reactivated_at: existing?.reactivated_at ?? null,
    unlinked_at: existing?.unlinked_at ?? null,
    unlinked_by: existing?.unlinked_by ?? null,
  };

  await db.setDocument(
    docPath,
    saved as unknown as Record<string, unknown>,
    idToken
  );
  return saved;
}

export async function runIntegrationLifecycleAction(
  integrationId: string,
  action: IntegrationActionType,
  session: AuthenticatedEsticaSession,
  idToken: string,
  db: FirestoreDbClient = firestoreRestClient
): Promise<{
  integration: SheetIntegrationConfig;
  message: string;
  ok: boolean;
}> {
  if (session.user.role !== 'admin') {
    throw new AuthHttpError(
      403,
      'ADMIN_REQUIRED',
      'Acesso restrito aos administradores da franqueadora.'
    );
  }

  const docPath = `integrations/${integrationId}`;
  const snap = await db.getDocument<SheetIntegrationConfig>(docPath, idToken);

  if (!snap.exists || !snap.data) {
    throw new AuthHttpError(404, 'NOT_FOUND', 'Integração não encontrada.');
  }

  const current = snap.data;
  const unitAllowed = session.authorized_units.some(
    (u) => u.unidade_id === current.unidade_id
  );
  if (!unitAllowed) {
    throw new AuthHttpError(
      403,
      'UNIT_NOT_AUTHORIZED',
      'Integração pertence a uma unidade não autorizada.'
    );
  }

  if (current.integration_status === 'desvinculada' && action !== 'test') {
    throw new AuthHttpError(
      400,
      'INTEGRATION_UNLINKED',
      'Esta integração foi desvinculada definitivamente.'
    );
  }

  const now = new Date().toISOString();

  if (action === 'deactivate') {
    const updated: SheetIntegrationConfig = {
      ...current,
      integration_status: 'desativada',
      deactivated_at: now,
      deactivated_by: session.user.email,
      updated_at: now,
    };
    await db.setDocument(
      docPath,
      updated as unknown as Record<string, unknown>,
      idToken
    );
    return {
      ok: true,
      integration: updated,
      message:
        'Integração desativada. Novos envios foram interrompidos; mapeamentos, logs e dados históricos permanecem preservados.',
    };
  }

  if (action === 'unlink') {
    const updated: SheetIntegrationConfig = {
      ...current,
      integration_status: 'desvinculada',
      unlinked_at: now,
      unlinked_by: session.user.email,
      updated_at: now,
    };
    await db.setDocument(
      docPath,
      updated as unknown as Record<string, unknown>,
      idToken
    );
    return {
      ok: true,
      integration: updated,
      message:
        'Vínculo encerrado logicamente. O histórico administrativo foi preservado e o arquivo do Google Drive não foi alterado.',
    };
  }

  // Para 'test', 'activate' ou 'reactivate': valida acesso real à Google Sheets API
  const check = await verifyGoogleSheetAccess(
    current.spreadsheet_id,
    current.sheet_name
  );

  if (!check.configured) {
    const updated: SheetIntegrationConfig = {
      ...current,
      integration_status: 'nao_configurada',
      last_error: check.message,
      updated_at: now,
    };
    await db.setDocument(
      docPath,
      updated as unknown as Record<string, unknown>,
      idToken
    );
    return {
      ok: false,
      integration: updated,
      message: check.message,
    };
  }

  if (!check.ok) {
    const updated: SheetIntegrationConfig = {
      ...current,
      integration_status: 'erro_de_conexao',
      last_error: check.message,
      updated_at: now,
    };
    await db.setDocument(
      docPath,
      updated as unknown as Record<string, unknown>,
      idToken
    );
    return {
      ok: false,
      integration: updated,
      message: check.message,
    };
  }

  const nextStatus: IntegrationStatus =
    action === 'activate' || action === 'reactivate'
      ? 'ativa'
      : current.integration_status === 'desativada'
      ? 'desativada'
      : 'ativa';

  const updated: SheetIntegrationConfig = {
    ...current,
    integration_status: nextStatus,
    last_validated_at: now,
    last_error: null,
    reactivated_at:
      action === 'reactivate' ? now : current.reactivated_at ?? null,
    updated_at: now,
  };
  await db.setDocument(
    docPath,
    updated as unknown as Record<string, unknown>,
    idToken
  );

  return {
    ok: true,
    integration: updated,
    message:
      action === 'reactivate'
        ? 'Integração reativada após validação real. Somente os novos envios serão sincronizados.'
        : check.message,
  };
}
