// src/services/integrations/firestoreIntegrationService.ts
import {
  firestoreRestClient,
  isSafeDocId,
  type FirestoreDbClient,
} from '@/src/services/firebase/firestoreRestClient';
import { AuthHttpError } from '@/src/services/auth/firebaseServerAuth';
import type { AuthenticatedEsticaSession } from '@/src/types/auth';
import type {
  EsticaFieldKey,
  IntegrationActionType,
  IntegrationStatus,
  IntegrationType,
  SheetIntegrationConfig,
} from '@/src/types/integrations';
import {
  extractSpreadsheetId,
  fieldsForIntegrationType,
  findFieldDefinition,
  normalizeColumnLetter,
  REQUIRED_FIELDS_BY_TYPE,
} from './spreadsheetUtils';
import { isServiceIdentityConfigured } from '@/src/services/auth/serviceIdentity';
import {
  isGoogleSheetsOAuthConfigured,
  verifyGoogleSheetAccess,
  type GoogleSheetAccessCheckResult,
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

type AccessChecker = typeof verifyGoogleSheetAccess;

function requireAdmin(session: AuthenticatedEsticaSession): void {
  if (session.user.role !== 'admin') {
    throw new AuthHttpError(
      403,
      'ADMIN_REQUIRED',
      'Acesso restrito aos administradores da franqueadora.'
    );
  }
}

export async function listIntegrationsForAdmin(
  session: AuthenticatedEsticaSession,
  idToken: string,
  unidadeId?: string | null,
  db: FirestoreDbClient = firestoreRestClient
): Promise<SheetIntegrationConfig[]> {
  requireAdmin(session);
  const allowedUnitIds = session.authorized_units.map((u) => u.unidade_id);

  let unitIds: string[] | null = null; // null = consulta geral (admin sem restrição)
  if (unidadeId && unidadeId !== 'ALL') {
    if (!allowedUnitIds.includes(unidadeId)) {
      throw new AuthHttpError(403, 'UNIT_NOT_AUTHORIZED', 'Unidade não autorizada para este administrador.');
    }
    unitIds = [unidadeId];
  } else if (session.admin_restricted) {
    unitIds = allowedUnitIds;
  }

  const rows =
    unitIds === null
      ? await db.runQuery<SheetIntegrationConfig>('integrations', [], idToken)
      : (
          await Promise.all(
            unitIds.map((id) =>
              db.runQuery<SheetIntegrationConfig>(
                'integrations',
                [{ field: 'unidade_id', op: 'EQUAL', value: id }],
                idToken
              )
            )
          )
        ).flat();

  const allowedSet = new Set(allowedUnitIds);
  return rows
    .map((r) => r.data)
    .filter((item) => allowedSet.has(item.unidade_id))
    .sort((a, b) => (b.updated_at || '').localeCompare(a.updated_at || ''));
}

export function validateFieldMapping(
  rawMapping: SheetIntegrationConfig['field_mapping'] | undefined,
  integrationType: IntegrationType
): SheetIntegrationConfig['field_mapping'] {
  const cleanedMapping: SheetIntegrationConfig['field_mapping'] = {};
  const usedColumns = new Map<string, string>();
  // Cada tipo aceita somente os campos do seu catálogo (consolidado ≠ movimento diário).
  const knownKeys = new Set<string>(fieldsForIntegrationType(integrationType).map((f) => f.key));

  for (const [key, entry] of Object.entries(rawMapping || {})) {
    if (!entry) continue;
    if (!knownKeys.has(key)) {
      throw new AuthHttpError(
        400,
        'UNKNOWN_FIELD',
        `Campo desconhecido para o tipo de integração selecionado: "${key}".`
      );
    }
    const col = normalizeColumnLetter(entry.column_letter || '');
    if (!col) {
      throw new AuthHttpError(
        400,
        'INCOMPLETE_MAPPING',
        `Informe a coluna da planilha para o campo "${key}".`
      );
    }
    const previous = usedColumns.get(col);
    if (previous) {
      throw new AuthHttpError(
        400,
        'DUPLICATE_COLUMN',
        `A coluna ${col} foi usada para "${previous}" e "${key}". Cada campo precisa de uma coluna própria.`
      );
    }
    usedColumns.set(col, key);
    cleanedMapping[key as EsticaFieldKey] = {
      field_key: key as EsticaFieldKey,
      column_letter: col,
      sheet_header: entry.sheet_header ? String(entry.sheet_header).trim().slice(0, 200) : '',
      preserve_formula: entry.preserve_formula !== false,
    };
  }

  if (Object.keys(cleanedMapping).length === 0) {
    throw new AuthHttpError(400, 'EMPTY_MAPPING', 'Selecione e mapeie pelo menos um campo para envio.');
  }
  if (integrationType === 'movimentos_diarios' && !cleanedMapping.movimento_id) {
    throw new AuthHttpError(
      400,
      'MOVEMENT_ID_REQUIRED',
      'Mapeie o campo "Identificador do movimento": ele é a chave que impede linhas duplicadas na planilha.'
    );
  }
  const missing = REQUIRED_FIELDS_BY_TYPE[integrationType].filter((k) => !cleanedMapping[k]);
  if (missing.length > 0) {
    const labels = missing.map((k) => findFieldDefinition(k, integrationType)?.label ?? k);
    throw new AuthHttpError(
      400,
      'REQUIRED_FIELDS_MISSING',
      `Mapeie as colunas obrigatórias do consolidado semanal: ${labels.join(', ')}.`
    );
  }
  return cleanedMapping;
}

export async function saveIntegrationForAdmin(
  input: SaveIntegrationInput,
  session: AuthenticatedEsticaSession,
  idToken: string,
  db: FirestoreDbClient = firestoreRestClient,
  oauthConfigured: () => Promise<boolean> = isGoogleSheetsOAuthConfigured
): Promise<SheetIntegrationConfig> {
  requireAdmin(session);

  const targetUnit = session.authorized_units.find((u) => u.unidade_id === input.unidade_id);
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

  const sheetName = String(input.sheet_name || '').trim().slice(0, 100);
  if (!sheetName) {
    throw new AuthHttpError(400, 'MISSING_SHEET_NAME', 'Informe o nome da aba de destino.');
  }

  const integrationType: IntegrationType =
    input.integration_type === 'indicadores_consolidados'
      ? 'indicadores_consolidados'
      : 'movimentos_diarios';

  const cleanedMapping = validateFieldMapping(input.field_mapping, integrationType);

  const now = new Date().toISOString();
  const requestedId = input.integration_id?.trim() || null;
  if (requestedId && !isSafeDocId(requestedId)) {
    throw new AuthHttpError(400, 'INVALID_INTEGRATION_ID', 'Identificador de integração inválido.');
  }
  const integrationId =
    requestedId ||
    `int-${targetUnit.unidade_id.toLowerCase().replace(/[^a-z0-9-]/g, '-')}-${Date.now()}`;

  const docPath = `integrations/${integrationId}`;
  const existingSnap = await db.getDocument<SheetIntegrationConfig>(docPath, idToken);
  const existing = existingSnap.exists ? existingSnap.data : null;

  if (requestedId && !existing) {
    throw new AuthHttpError(404, 'NOT_FOUND', 'Integração não encontrada para edição.');
  }
  if (existing && existing.unidade_id !== targetUnit.unidade_id) {
    throw new AuthHttpError(
      400,
      'UNIT_CHANGE_NOT_ALLOWED',
      'Não é possível transferir uma integração para outra unidade. Cadastre um novo vínculo.'
    );
  }
  if (existing && existing.integration_status === 'desvinculada') {
    throw new AuthHttpError(
      400,
      'INTEGRATION_UNLINKED',
      'Integração desvinculada não pode ser editada. Cadastre um novo vínculo.'
    );
  }

  // Alterar planilha/aba/mapeamento exige nova validação antes de voltar a sincronizar.
  const nextStatus: IntegrationStatus = (await oauthConfigured())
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
    active_since: existing?.active_since ?? null,
    last_sync_at: existing?.last_sync_at ?? null,
    last_sync_status: existing?.last_sync_status ?? null,
    last_error: null,
    deactivated_at: existing?.deactivated_at ?? null,
    deactivated_by: existing?.deactivated_by ?? null,
    reactivated_at: existing?.reactivated_at ?? null,
    unlinked_at: existing?.unlinked_at ?? null,
    unlinked_by: existing?.unlinked_by ?? null,
  };

  await db.setDocument(docPath, saved as unknown as Record<string, unknown>, idToken);
  return saved;
}

function writeTestColumnFor(integration: SheetIntegrationConfig): string | null {
  const key =
    integration.integration_type === 'indicadores_consolidados'
      ? integration.field_mapping.semana?.column_letter
      : integration.field_mapping.movimento_id?.column_letter;
  if (key) return key;
  const first = Object.values(integration.field_mapping).find((m) => m?.column_letter);
  return first?.column_letter ?? null;
}

export async function runIntegrationLifecycleAction(
  integrationId: string,
  action: IntegrationActionType,
  session: AuthenticatedEsticaSession,
  idToken: string,
  db: FirestoreDbClient = firestoreRestClient,
  checkAccess: AccessChecker = verifyGoogleSheetAccess,
  serviceConfigured: () => boolean = isServiceIdentityConfigured
): Promise<{
  integration: SheetIntegrationConfig;
  message: string;
  ok: boolean;
  check?: GoogleSheetAccessCheckResult;
}> {
  requireAdmin(session);
  if (!isSafeDocId(integrationId)) {
    throw new AuthHttpError(400, 'INVALID_INTEGRATION_ID', 'Identificador de integração inválido.');
  }

  const docPath = `integrations/${integrationId}`;
  const snap = await db.getDocument<SheetIntegrationConfig>(docPath, idToken);
  if (!snap.exists || !snap.data) {
    throw new AuthHttpError(404, 'NOT_FOUND', 'Integração não encontrada.');
  }

  const current = snap.data;
  if (!session.authorized_units.some((u) => u.unidade_id === current.unidade_id)) {
    throw new AuthHttpError(
      403,
      'UNIT_NOT_AUTHORIZED',
      'Integração pertence a uma unidade não autorizada.'
    );
  }

  if (current.integration_status === 'desvinculada') {
    throw new AuthHttpError(
      400,
      'INTEGRATION_UNLINKED',
      'Esta integração foi desvinculada definitivamente.'
    );
  }

  const now = new Date().toISOString();
  const persist = async (updated: SheetIntegrationConfig) => {
    await db.setDocument(docPath, updated as unknown as Record<string, unknown>, idToken);
    return updated;
  };

  if (action === 'deactivate') {
    const updated = await persist({
      ...current,
      integration_status: 'desativada',
      deactivated_at: now,
      deactivated_by: session.user.email,
      updated_at: now,
    });
    return {
      ok: true,
      integration: updated,
      message:
        'Integração desativada. Novos envios foram interrompidos; mapeamentos, logs e dados históricos permanecem preservados.',
    };
  }

  if (action === 'unlink') {
    const updated = await persist({
      ...current,
      integration_status: 'desvinculada',
      unlinked_at: now,
      unlinked_by: session.user.email,
      updated_at: now,
    });
    return {
      ok: true,
      integration: updated,
      message:
        'Vínculo encerrado logicamente. O histórico administrativo foi preservado e o arquivo do Google Drive não foi alterado.',
    };
  }

  if (action === 'activate' && current.integration_status === 'ativa') {
    return { ok: true, integration: current, message: 'A integração já está ativa.' };
  }
  if (action === 'reactivate' && current.integration_status !== 'desativada') {
    throw new AuthHttpError(400, 'INVALID_TRANSITION', 'Somente integrações desativadas podem ser reativadas.');
  }

  if (action === 'activate' || action === 'reactivate') {
    // Só ativa com os campos obrigatórios mapeados (lança erro claro se faltar algum)…
    validateFieldMapping(current.field_mapping, current.integration_type);
    // …e com a identidade de serviço do servidor, sem a qual nada seria sincronizado.
    if (!serviceConfigured()) {
      throw new AuthHttpError(
        400,
        'SYNC_SERVICE_NOT_CONFIGURED',
        'Sincronização indisponível: configure SYNC_SERVICE_EMAIL e SYNC_SERVICE_PASSWORD no servidor antes de ativar.'
      );
    }
  }

  // 'test', 'activate', 'reactivate': validação REAL na Google Sheets API (leitura + escrita não destrutiva)
  const check = await checkAccess(current.spreadsheet_id, current.sheet_name, {
    writeTestColumn: writeTestColumnFor(current),
  });

  if (!check.configured || !check.ok) {
    // Teste manual de uma integração ativa/desativada não altera o status (só registra o erro);
    // falha ao ativar/reativar marca erro de conexão.
    const keepStatus =
      action === 'test' &&
      (current.integration_status === 'ativa' || current.integration_status === 'desativada');
    const updated = await persist({
      ...current,
      integration_status: keepStatus
        ? current.integration_status
        : check.configured
        ? 'erro_de_conexao'
        : 'nao_configurada',
      last_error: check.message,
      updated_at: now,
    });
    return { ok: false, integration: updated, message: check.message, check };
  }

  let nextStatus: IntegrationStatus = current.integration_status;
  let activeSince = current.active_since ?? null;
  if (action === 'activate' || action === 'reactivate') {
    nextStatus = 'ativa';
    // Somente envios posteriores à (re)ativação são sincronizados/reenviados.
    activeSince = now;
  } else if (
    current.integration_status === 'erro_de_conexao' ||
    current.integration_status === 'nao_configurada'
  ) {
    // "Testar conexão" não ativa a integração: exige o clique explícito em "Ativar".
    nextStatus = 'aguardando_validacao';
  }

  const updated = await persist({
    ...current,
    integration_status: nextStatus,
    active_since: activeSince,
    last_validated_at: now,
    last_error: null,
    reactivated_at: action === 'reactivate' ? now : current.reactivated_at ?? null,
    updated_at: now,
  });

  return {
    ok: true,
    integration: updated,
    check,
    message:
      action === 'reactivate'
        ? `${check.message} Integração reativada: somente os novos envios serão sincronizados.`
        : action === 'activate'
        ? `${check.message} Integração ativa: novos envios serão sincronizados automaticamente.`
        : check.message,
  };
}
