// src/services/integrations/googleSheetsApiClient.ts
import { randomBytes } from 'node:crypto';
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
import {
  createAuthorizedOAuthClient,
  getActiveRefreshToken,
  hasGoogleOAuthClientCredentials,
} from './googleOAuthService';

export { hasGoogleOAuthClientCredentials };

export interface GoogleSheetAccessCheckResult {
  configured: boolean;
  ok: boolean;
  status: IntegrationStatus;
  message: string;
  spreadsheetTitle?: string;
  availableTabs?: string[];
  write_test?: 'ok' | 'skipped' | 'failed';
}

/** Subconjunto da API Sheets usado aqui (permite simulação em testes). */
export type SheetsClient = Pick<sheets_v4.Sheets, 'spreadsheets'>;

/** Google Sheets pronto para uso: client OAuth + refresh token disponível no servidor. */
export async function isGoogleSheetsOAuthConfigured(): Promise<boolean> {
  if (!hasGoogleOAuthClientCredentials()) return false;
  const { token } = await getActiveRefreshToken();
  return Boolean(token);
}

export async function createSheetsOAuthClient(): Promise<SheetsClient | null> {
  const auth = await createAuthorizedOAuthClient();
  if (!auth) return null;
  return google.sheets({ version: 'v4', auth });
}

export function escapeSheetTitle(sheetName: string): string {
  return `'${sheetName.replace(/'/g, "''")}'`;
}

function describeGoogleError(err: unknown): string {
  const e = err as {
    message?: string;
    code?: number | string;
    response?: { status?: number; data?: { error?: { message?: string } | string } };
  };
  const status = e.response?.status ?? e.code;
  const data = e.response?.data?.error;
  const detail = typeof data === 'string' ? data : data?.message || e.message || 'Erro desconhecido';
  if (status === 403) {
    return `Sem permissão na planilha (a conta Google conectada precisa ser editora). Detalhe: ${detail}`;
  }
  if (status === 404) {
    return `Planilha não encontrada. Detalhe: ${detail}`;
  }
  if (detail === 'invalid_grant') {
    return 'Autorização Google revogada ou expirada (invalid_grant). Reconecte a conta Google em Integrações.';
  }
  return detail;
}

/**
 * Testa acesso real à planilha e à aba. Com `writeTestColumn`, executa também um
 * teste de ESCRITA não destrutivo: lê a célula da linha 1 dessa coluna (com fórmula,
 * se houver) e grava exatamente o mesmo conteúdo de volta.
 */
export async function verifyGoogleSheetAccess(
  spreadsheetId: string,
  sheetName: string,
  options: { writeTestColumn?: string | null; client?: SheetsClient | null } = {}
): Promise<GoogleSheetAccessCheckResult> {
  const sheets = options.client !== undefined ? options.client : await createSheetsOAuthClient();
  if (!sheets) {
    return {
      configured: false,
      ok: false,
      status: 'nao_configurada',
      message:
        'Google Sheets API ainda não configurada: conecte a conta Google (OAuth 2.0) em Configurações → Integrações.',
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

    let writeTest: 'ok' | 'skipped' | 'failed' = 'skipped';
    if (options.writeTestColumn) {
      const range = `${escapeSheetTitle(sheetName)}!${options.writeTestColumn}1`;
      try {
        const current = await sheets.spreadsheets.values.get({
          spreadsheetId,
          range,
          valueRenderOption: 'FORMULA',
        });
        const value = current.data.values?.[0]?.[0] ?? '';
        await sheets.spreadsheets.values.update({
          spreadsheetId,
          range,
          valueInputOption: 'USER_ENTERED',
          requestBody: { values: [[value]] },
        });
        writeTest = 'ok';
      } catch (err) {
        return {
          configured: true,
          ok: false,
          status: 'erro_de_conexao',
          spreadsheetTitle: title,
          availableTabs: tabs,
          write_test: 'failed',
          message: `Leitura OK, mas o teste de escrita falhou: ${describeGoogleError(err)}`,
        };
      }
    }

    return {
      configured: true,
      ok: true,
      status: 'ativa',
      spreadsheetTitle: title,
      availableTabs: tabs,
      write_test: writeTest,
      message:
        writeTest === 'ok'
          ? `Conexão validada (leitura e escrita) na planilha "${title}", aba "${sheetName}".`
          : `Conexão validada (leitura) na planilha "${title}", aba "${sheetName}".`,
    };
  } catch (err) {
    return {
      configured: true,
      ok: false,
      status: 'erro_de_conexao',
      message: `Falha ao acessar a planilha via Google Sheets API: ${describeGoogleError(err)}`,
    };
  }
}

function parseRowFromA1(updatedRange: string | null | undefined): number | null {
  if (!updatedRange) return null;
  const match = updatedRange.match(/![A-Z]+(\d+)/i);
  return match ? Number(match[1]) : null;
}

/**
 * Envia um movimento enviado apenas nas colunas mapeadas, usando movement_id como
 * chave permanente:
 *  1. procura o movement_id na coluna-chave → atualiza a mesma linha (sem duplicar);
 *  2. se não existir, reserva uma linha nova com values.append SOMENTE na coluna-chave
 *     (a API serializa appends concorrentes, então dois envios não disputam a mesma linha);
 *  3. grava as demais colunas mapeadas nessa linha, pulando células com fórmula
 *     quando preserve_formula está ativo. Colunas não mapeadas nunca são tocadas.
 */
export async function syncMovementToGoogleSheet(
  integration: SheetIntegrationConfig,
  movement: MovementRecord,
  client?: SheetsClient | null
): Promise<IntegrationSyncLog & { row_number?: number }> {
  const now = new Date().toISOString();
  const sync_id = `sync-${integration.integration_id}-${movement.movement_id}-${Date.now()}-${randomBytes(3).toString('hex')}`;
  const base = {
    sync_id,
    integration_id: integration.integration_id,
    unidade_id: integration.unidade_id,
    movement_id: movement.movement_id,
    executed_at: now,
  };

  if (integration.integration_status !== 'ativa') {
    return {
      ...base,
      status: 'skipped_inactive',
      operation: 'none',
      error_message: `Integração com status "${integration.integration_status}" não sincroniza automaticamente.`,
    };
  }

  const sheets = client !== undefined ? client : await createSheetsOAuthClient();
  if (!sheets) {
    return {
      ...base,
      status: 'not_configured',
      operation: 'none',
      error_message: 'Autorização Google OAuth 2.0 ainda não configurada no backend.',
    };
  }

  const keyColumn = integration.field_mapping.movimento_id?.column_letter;
  if (!keyColumn) {
    return {
      ...base,
      status: 'error',
      operation: 'none',
      error_message:
        'Mapeie a coluna "Identificador do movimento": ela é obrigatória para evitar linhas duplicadas.',
    };
  }

  const mappedCells = buildMappedRowPayload(integration, movementToFieldValues(movement));

  try {
    const tab = escapeSheetTitle(integration.sheet_name);
    const keyColRes = await sheets.spreadsheets.values.get({
      spreadsheetId: integration.spreadsheet_id,
      range: `${tab}!${keyColumn}:${keyColumn}`,
      valueRenderOption: 'UNFORMATTED_VALUE',
    });
    const keyRows = keyColRes.data.values ?? [];
    const idx = keyRows.findIndex(
      (row) => String(row?.[0] ?? '').trim() === movement.movement_id
    );

    let rowNumber: number;
    let operation: 'insert' | 'update';
    if (idx >= 0) {
      rowNumber = idx + 1;
      operation = 'update';
    } else {
      // Linha 1 é o cabeçalho: a área de dados começa na linha 2.
      const appendRes = await sheets.spreadsheets.values.append({
        spreadsheetId: integration.spreadsheet_id,
        range: `${tab}!${keyColumn}2:${keyColumn}`,
        valueInputOption: 'RAW',
        insertDataOption: 'OVERWRITE',
        includeValuesInResponse: false,
        requestBody: { values: [[movement.movement_id]] },
      });
      const parsed = parseRowFromA1(appendRes.data.updates?.updatedRange);
      if (!parsed) {
        throw new Error('A API do Google Sheets não informou a linha reservada para o movimento.');
      }
      rowNumber = parsed;
      operation = 'insert';
    }

    const otherCells = mappedCells.filter((c) => c.fieldKey !== 'movimento_id');
    const protectedCells = otherCells.filter((c) => c.preserveFormula);
    const formulaCells = new Set<string>();
    if (protectedCells.length > 0) {
      const current = await sheets.spreadsheets.values.batchGet({
        spreadsheetId: integration.spreadsheet_id,
        ranges: protectedCells.map((c) => `${tab}!${c.columnLetter}${rowNumber}`),
        valueRenderOption: 'FORMULA',
      });
      (current.data.valueRanges ?? []).forEach((vr, i) => {
        const v = vr.values?.[0]?.[0];
        if (typeof v === 'string' && v.startsWith('=')) {
          formulaCells.add(protectedCells[i].columnLetter);
        }
      });
    }

    const data: sheets_v4.Schema$ValueRange[] = otherCells
      .filter((c) => !formulaCells.has(c.columnLetter))
      .map((c) => ({
        range: `${tab}!${c.columnLetter}${rowNumber}`,
        values: [[c.value]],
      }));

    if (data.length > 0) {
      await sheets.spreadsheets.values.batchUpdate({
        spreadsheetId: integration.spreadsheet_id,
        requestBody: { valueInputOption: 'USER_ENTERED', data },
      });
    }

    return { ...base, status: 'success', operation, row_number: rowNumber };
  } catch (err) {
    return {
      ...base,
      status: 'error',
      operation: 'none',
      error_message: describeGoogleError(err),
    };
  }
}
