// src/services/integrations/googleSheetsApiClient.ts
import { google, type sheets_v4 } from 'googleapis';
import type {
  IntegrationStatus,
  IntegrationSyncLog,
  SheetIntegrationConfig,
} from '@/src/types/integrations';
import type { MovementRecord } from '@/src/types/movements';
import {
  buildMappedRowPayload,
  movementToFieldValues,
} from './googleSheetsIntegrationService';

export interface GoogleSheetAccessCheckResult {
  configured: boolean;
  ok: boolean;
  status: IntegrationStatus;
  message: string;
  spreadsheetTitle?: string;
  availableTabs?: string[];
}

interface GoogleOAuthServerConfig {
  clientId: string;
  clientSecret: string;
  redirectUri?: string;
  refreshToken: string;
}

/**
 * Lê configuração Google OAuth 2.0 exclusivamente de variáveis privadas de servidor.
 * Não utiliza GOOGLE_PRIVATE_KEY ou chave JSON de Service Account.
 * O armazenamento seguro do refresh_token OAuth será conectado na Etapa 2.
 */
function getGoogleOAuthServerConfig(): GoogleOAuthServerConfig | null {
  const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  const refreshToken = process.env.GOOGLE_OAUTH_REFRESH_TOKEN;

  if (clientId && clientSecret && refreshToken) {
    return {
      clientId,
      clientSecret,
      redirectUri: process.env.GOOGLE_OAUTH_REDIRECT_URI,
      refreshToken,
    };
  }
  return null;
}

export function isGoogleSheetsOAuthConfigured(): boolean {
  return Boolean(getGoogleOAuthServerConfig());
}

export function hasGoogleOAuthClientCredentials(): boolean {
  return Boolean(
    process.env.GOOGLE_OAUTH_CLIENT_ID && process.env.GOOGLE_OAUTH_CLIENT_SECRET
  );
}

function createSheetsOAuthClient(): sheets_v4.Sheets | null {
  const cfg = getGoogleOAuthServerConfig();
  if (!cfg) return null;

  const oauth2Client = new google.auth.OAuth2(
    cfg.clientId,
    cfg.clientSecret,
    cfg.redirectUri
  );
  oauth2Client.setCredentials({ refresh_token: cfg.refreshToken });

  return google.sheets({ version: 'v4', auth: oauth2Client });
}

function escapeSheetTitle(sheetName: string): string {
  return `'${sheetName.replace(/'/g, "''")}'`;
}

/**
 * Testa acesso real à planilha e existência da aba configurada via Google OAuth 2.0.
 * Não simula sucesso quando OAuth ainda não está autorizado no servidor.
 */
export async function verifyGoogleSheetAccess(
  spreadsheetId: string,
  sheetName: string
): Promise<GoogleSheetAccessCheckResult> {
  const sheets = createSheetsOAuthClient();
  if (!sheets) {
    return {
      configured: false,
      ok: false,
      status: 'nao_configurada',
      message:
        'Google Sheets API ainda não configurada (autorização Google OAuth 2.0 pendente no servidor).',
    };
  }

  try {
    const response = await sheets.spreadsheets.get({
      spreadsheetId,
      fields: 'properties.title,sheets.properties.title',
    });

    const title = response.data.properties?.title || spreadsheetId;
    const tabs = (response.data.sheets ?? [])
      .map((s) => s.properties?.title)
      .filter((t): t is string => Boolean(t));

    if (!tabs.includes(sheetName)) {
      return {
        configured: true,
        ok: false,
        status: 'erro_de_conexao',
        spreadsheetTitle: title,
        availableTabs: tabs,
        message: `Aba "${sheetName}" não encontrada na planilha "${title}". Abas disponíveis: ${tabs.join(', ') || 'nenhuma'}.`,
      };
    }

    return {
      configured: true,
      ok: true,
      status: 'ativa',
      spreadsheetTitle: title,
      availableTabs: tabs,
      message: `Conexão validada com sucesso na planilha "${title}", aba "${sheetName}".`,
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Erro desconhecido';
    return {
      configured: true,
      ok: false,
      status: 'erro_de_conexao',
      message: `Falha ao acessar a planilha via Google Sheets API: ${detail}`,
    };
  }
}

/**
 * Envia/atualiza um movimento enviado apenas nas colunas explicitamente mapeadas,
 * usando movement_id como chave permanente para evitar duplicações e preservar fórmulas.
 */
export async function syncMovementToGoogleSheet(
  integration: SheetIntegrationConfig,
  movement: MovementRecord
): Promise<IntegrationSyncLog> {
  const now = new Date().toISOString();
  const sync_id = `sync-${integration.integration_id}-${movement.movement_id}-${Date.now()}`;

  if (integration.integration_status !== 'ativa') {
    return {
      sync_id,
      integration_id: integration.integration_id,
      unidade_id: integration.unidade_id,
      movement_id: movement.movement_id,
      status: 'skipped_inactive',
      operation: 'none',
      error_message: `Integração com status "${integration.integration_status}" não sincroniza automaticamente.`,
      executed_at: now,
    };
  }

  const sheets = createSheetsOAuthClient();
  if (!sheets) {
    return {
      sync_id,
      integration_id: integration.integration_id,
      unidade_id: integration.unidade_id,
      movement_id: movement.movement_id,
      status: 'not_configured',
      operation: 'none',
      error_message:
        'Autorização Google OAuth 2.0 ainda não configurada no backend.',
      executed_at: now,
    };
  }

  const mappedCells = buildMappedRowPayload(
    integration,
    movementToFieldValues(movement)
  );

  if (mappedCells.length === 0) {
    return {
      sync_id,
      integration_id: integration.integration_id,
      unidade_id: integration.unidade_id,
      movement_id: movement.movement_id,
      status: 'error',
      operation: 'none',
      error_message: 'Nenhuma coluna mapeada na integração.',
      executed_at: now,
    };
  }

  try {
    const escapedTab = escapeSheetTitle(integration.sheet_name);
    const idColumnEntry = integration.field_mapping.movimento_id;
    const keyColumnLetter =
      idColumnEntry?.column_letter || mappedCells[0].columnLetter;

    const existingColRes = await sheets.spreadsheets.values.get({
      spreadsheetId: integration.spreadsheet_id,
      range: `${escapedTab}!${keyColumnLetter}:${keyColumnLetter}`,
    });

    const rows = existingColRes.data.values ?? [];
    let targetRowNumber: number | null = null;

    if (idColumnEntry?.column_letter) {
      const idx = rows.findIndex(
        (row) => String(row[0] ?? '').trim() === movement.movement_id
      );
      if (idx >= 0) {
        targetRowNumber = idx + 1;
      }
    }

    const operation: 'insert' | 'update' = targetRowNumber ? 'update' : 'insert';
    if (!targetRowNumber) {
      targetRowNumber = Math.max(rows.length + 1, 2);
    }

    const dataUpdates: sheets_v4.Schema$ValueRange[] = [];
    for (const cell of mappedCells) {
      if (cell.preserveFormula && operation === 'update') {
        const singleCheck = await sheets.spreadsheets.values.get({
          spreadsheetId: integration.spreadsheet_id,
          range: `${escapedTab}!${cell.columnLetter}${targetRowNumber}`,
          valueRenderOption: 'FORMULA',
        });
        const currentVal = String(singleCheck.data.values?.[0]?.[0] ?? '');
        if (currentVal.startsWith('=')) {
          continue;
        }
      }

      dataUpdates.push({
        range: `${escapedTab}!${cell.columnLetter}${targetRowNumber}`,
        values: [[cell.value]],
      });
    }

    if (dataUpdates.length > 0) {
      await sheets.spreadsheets.values.batchUpdate({
        spreadsheetId: integration.spreadsheet_id,
        requestBody: {
          valueInputOption: 'USER_ENTERED',
          data: dataUpdates,
        },
      });
    }

    return {
      sync_id,
      integration_id: integration.integration_id,
      unidade_id: integration.unidade_id,
      movement_id: movement.movement_id,
      status: 'success',
      operation,
      executed_at: now,
    };
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : 'Erro desconhecido';
    return {
      sync_id,
      integration_id: integration.integration_id,
      unidade_id: integration.unidade_id,
      movement_id: movement.movement_id,
      status: 'error',
      operation: 'none',
      error_message: errorMessage,
      executed_at: now,
    };
  }
}
