// src/services/integrations/googleSheetsApiClient.ts
import { randomBytes } from 'node:crypto';
import { google, type sheets_v4 } from 'googleapis';
import type {
  IntegrationStatus,
  IntegrationSyncLog,
  SheetIntegrationConfig,
  WeeklyConsolidation,
} from '@/src/types/integrations';
import type { MovementRecord } from '@/src/types/movements';
import {
  buildMappedRowPayload,
  movementToFieldValues,
} from './googleSheetsIntegrationService';
import { normalizeHeaderText } from './spreadsheetUtils';
import {
  cellMatchesUnit,
  consolidationToFieldValues,
  findWeekRow,
  sheetCellToIsoDate,
  sheetCellToWeekNumber,
} from './weeklyConsolidation';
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
        // Regrava exatamente o mesmo conteúdo: fórmula volta como fórmula (USER_ENTERED);
        // texto e números voltam sem reinterpretação (RAW). Nenhum dado é alterado.
        await sheets.spreadsheets.values.update({
          spreadsheetId,
          range,
          valueInputOption:
            typeof value === 'string' && value.startsWith('=') ? 'USER_ENTERED' : 'RAW',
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
          ? `Conexão realizada com sucesso. Leitura e escrita validadas na planilha "${title}", aba "${sheetName}".`
          : `Conexão realizada com sucesso (leitura) na planilha "${title}", aba "${sheetName}".`,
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

// ---------------------------------------------------------------------------
// Consolidado semanal (integration_type = indicadores_consolidados)
// ---------------------------------------------------------------------------

/** Linha do cabeçalho: procura nas primeiras linhas o cabeçalho configurado (ou "Semana") na coluna da semana. */
function detectHeaderRow(semanaCol: unknown[], configuredHeader?: string): number {
  const wanted = new Set(
    [configuredHeader, 'Semana #', 'Semana', 'Nº Semana', 'N° Semana', 'Número da semana']
      .filter((h): h is string => Boolean(h && h.trim()))
      .map((h) => normalizeHeaderText(h))
  );
  for (let i = 0; i < Math.min(semanaCol.length, 10); i += 1) {
    if (wanted.has(normalizeHeaderText(semanaCol[i]))) return i + 1;
  }
  return 1;
}

/**
 * Grava o consolidado semanal de uma unidade em UMA linha da aba configurada:
 *  1. lê as colunas mapeadas de Semana #, Data Final, Período e (se houver) Unidade;
 *  2. localiza a linha da semana (Data Final = domingo; ou Semana # + Período quando
 *     a Data Final ainda está vazia; ou a linha registrada da sincronização anterior);
 *  3. se não existir, reserva uma linha nova com values.append SOMENTE na coluna Semana #;
 *  4. atualiza apenas as células mapeadas dessa linha, nunca a linha inteira, e nunca
 *     uma célula que contenha fórmula.
 * Colunas não mapeadas (Investimento, Vendas, Faturamento, fórmulas etc.) não são lidas
 * para escrita nem recebem valores — nem vazio, nem zero.
 */
export async function syncWeeklyConsolidationToGoogleSheet(
  integration: SheetIntegrationConfig,
  consolidation: WeeklyConsolidation,
  client?: SheetsClient | null,
  options: { knownRow?: number | null; triggerMovementId?: string } = {}
): Promise<IntegrationSyncLog & { row_number?: number }> {
  const now = new Date().toISOString();
  const sync_id = `sync-${integration.integration_id}-${consolidation.week_key}-${Date.now()}-${randomBytes(3).toString('hex')}`;
  const base = {
    sync_id,
    integration_id: integration.integration_id,
    unidade_id: integration.unidade_id,
    movement_id: options.triggerMovementId || consolidation.week_key,
    week_key: consolidation.week_key,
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
  if (consolidation.unidade_id !== integration.unidade_id) {
    return { ...base, status: 'error', operation: 'none', error_message: 'Consolidado de outra unidade.' };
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

  const map = integration.field_mapping;
  const semanaCol = map.semana?.column_letter;
  const dataFinalCol = map.data_final?.column_letter;
  const periodoCol = map.periodo_semana?.column_letter;
  const sessoesCol = map.sessoes_realizadas?.column_letter;
  const unidadeCol = map.unidade?.column_letter;
  if (!semanaCol || !dataFinalCol || !periodoCol || !sessoesCol) {
    return {
      ...base,
      status: 'error',
      operation: 'none',
      error_message:
        'Mapeie as colunas obrigatórias do consolidado semanal: Semana #, Período, Data Final e Sessões Realizadas.',
    };
  }

  const tab = escapeSheetTitle(integration.sheet_name);
  try {
    const lookupCols = [semanaCol, dataFinalCol, periodoCol, ...(unidadeCol ? [unidadeCol] : [])];
    const lookup = await sheets.spreadsheets.values.batchGet({
      spreadsheetId: integration.spreadsheet_id,
      ranges: lookupCols.map((c) => `${tab}!${c}:${c}`),
      valueRenderOption: 'UNFORMATTED_VALUE',
      majorDimension: 'COLUMNS',
    });
    const colValues = (i: number): unknown[] =>
      (lookup.data.valueRanges?.[i]?.values?.[0] as unknown[] | undefined) ?? [];
    const cols = {
      semana: colValues(0),
      dataFinal: colValues(1),
      periodo: colValues(2),
      unidade: unidadeCol ? colValues(3) : null,
    };
    const headerRow = detectHeaderRow(cols.semana, map.semana?.sheet_header);
    const firstDataRow = headerRow + 1;

    // 1) Data Final da semana (critério principal)
    let rowNumber = findWeekRow(
      { ...cols, semana: [], periodo: null },
      consolidation,
      firstDataRow
    );
    // 2) Linha reservada numa sincronização anterior (ex.: escrita interrompida)
    if (!rowNumber && options.knownRow && options.knownRow >= firstDataRow) {
      const i = options.knownRow - 1;
      const df = sheetCellToIsoDate(cols.dataFinal[i]);
      const unitCell = cols.unidade ? String(cols.unidade[i] ?? '').trim() : '';
      const unitOk = !unitCell || cellMatchesUnit(unitCell, consolidation);
      if (sheetCellToWeekNumber(cols.semana[i]) === consolidation.iso_week && (!df || df === consolidation.week_end) && unitOk) {
        rowNumber = options.knownRow;
      }
    }
    // 3) Semana # + Período (Data Final ainda vazia)
    if (!rowNumber) {
      rowNumber = findWeekRow(
        {
          ...cols,
          // Período vazio também é aceito (linha reservada antes de concluir a escrita)
          periodo: cols.periodo.map((p) =>
            String(p ?? '').trim() ? p : consolidation.periodo_label
          ),
        },
        consolidation,
        firstDataRow
      );
    }

    let operation: 'insert' | 'update' = 'update';
    if (!rowNumber) {
      const appendRes = await sheets.spreadsheets.values.append({
        spreadsheetId: integration.spreadsheet_id,
        range: `${tab}!${semanaCol}${firstDataRow}:${semanaCol}`,
        valueInputOption: 'RAW',
        insertDataOption: 'OVERWRITE',
        includeValuesInResponse: false,
        requestBody: { values: [[consolidation.iso_week]] },
      });
      const parsed = parseRowFromA1(appendRes.data.updates?.updatedRange);
      if (!parsed) {
        throw new Error('A API do Google Sheets não informou a linha reservada para a semana.');
      }
      rowNumber = parsed;
      operation = 'insert';
    }

    const cells = buildMappedRowPayload(integration, consolidationToFieldValues(consolidation));
    // Fórmulas nunca são sobrescritas no consolidado (preserva Média Geral e cálculos da franquia).
    const current = await sheets.spreadsheets.values.batchGet({
      spreadsheetId: integration.spreadsheet_id,
      ranges: cells.map((c) => `${tab}!${c.columnLetter}${rowNumber}`),
      valueRenderOption: 'FORMULA',
    });
    const formulaCols = new Set<string>();
    (current.data.valueRanges ?? []).forEach((vr, i) => {
      const v = vr.values?.[0]?.[0];
      if (typeof v === 'string' && v.startsWith('=')) formulaCols.add(cells[i].columnLetter);
    });

    const data: sheets_v4.Schema$ValueRange[] = cells
      .filter((c) => !formulaCols.has(c.columnLetter))
      .map((c) => ({ range: `${tab}!${c.columnLetter}${rowNumber}`, values: [[c.value]] }));
    if (data.length > 0) {
      await sheets.spreadsheets.values.batchUpdate({
        spreadsheetId: integration.spreadsheet_id,
        requestBody: { valueInputOption: 'USER_ENTERED', data },
      });
    }

    return { ...base, status: 'success', operation, row_number: rowNumber };
  } catch (err) {
    return { ...base, status: 'error', operation: 'none', error_message: describeGoogleError(err) };
  }
}

/** Lê as primeiras linhas da aba (cabeçalhos) para sugerir o mapeamento. Somente leitura. */
export async function readSheetHeaderRows(
  spreadsheetId: string,
  sheetName: string,
  client?: SheetsClient | null,
  rows = 5
): Promise<unknown[][]> {
  const sheets = client !== undefined ? client : await createSheetsOAuthClient();
  if (!sheets) return [];
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `${escapeSheetTitle(sheetName)}!1:${rows}`,
    valueRenderOption: 'FORMATTED_VALUE',
  });
  return (res.data.values ?? []) as unknown[][];
}
