// src/services/integrations/googleSheetsIntegrationService.ts
import type {
  EsticaFieldKey,
  EsticaUserSession,
  SheetIntegrationConfig,
} from '@/src/types/integrations';
import type { MovementRecord } from '@/src/types/movements';
import { formatMovementBrDate, formatNoShowText } from '@/src/services/movements/movementRepository';
import { ESTICA_FIELD_CATALOG } from './spreadsheetUtils';

export interface MappedSheetCell {
  columnLetter: string;
  fieldKey: EsticaFieldKey;
  sheetHeader?: string;
  value: string | number;
  preserveFormula: boolean;
}

export function filterAuthorizedIntegrations(
  integrations: SheetIntegrationConfig[],
  session: EsticaUserSession
): SheetIntegrationConfig[] {
  if (session.role === 'admin') {
    return integrations;
  }
  if (!session.unidade_id) {
    return [];
  }
  return integrations.filter((item) => item.unidade_id === session.unidade_id);
}

export function extractConfiguredFields(
  integration: SheetIntegrationConfig
): EsticaFieldKey[] {
  return Object.keys(integration.field_mapping) as EsticaFieldKey[];
}

export function movementToFieldValues(
  movement: MovementRecord
): Partial<Record<EsticaFieldKey, string | number>> {
  return {
    unidade: `${movement.unidade_nome} (${movement.unidade_id})`,
    data: formatMovementBrDate(movement.data_movimento),
    periodo: movement.periodo,
    movimento_id: movement.movement_id,
    sessoes_25_min: movement.sessoes_25,
    sessoes_50_min: movement.sessoes_50,
    sessoes_experimentais: movement.sessoes_experimentais,
    faltas_experimentais: movement.faltas_experimentais,
    faltas_clientes: movement.faltas_clientes,
    cancelamentos: movement.cancelamentos,
    total_atendimentos: movement.total_atendimentos,
    no_show_experimental: formatNoShowText(movement.no_show_percentual),
    observacoes: movement.observacoes || '',
  };
}

/**
 * Aplica o mapeamento explícito de colunas sem presumir estrutura fixa
 * e sem sobrescrever colunas não mapeadas ou fórmulas protegidas.
 */
export function buildMappedRowPayload(
  integration: SheetIntegrationConfig,
  record: Partial<Record<EsticaFieldKey, string | number>>
): MappedSheetCell[] {
  const cells: MappedSheetCell[] = [];

  for (const [key, mapping] of Object.entries(integration.field_mapping)) {
    if (!mapping || !mapping.column_letter) continue;
    const fieldKey = key as EsticaFieldKey;
    const fallbackSample =
      ESTICA_FIELD_CATALOG.find((item) => item.key === fieldKey)?.sampleValue ?? '';

    cells.push({
      columnLetter: mapping.column_letter,
      fieldKey,
      sheetHeader: mapping.sheet_header,
      value: record[fieldKey] ?? fallbackSample,
      preserveFormula: mapping.preserve_formula,
    });
  }

  return cells.sort((a, b) => a.columnLetter.localeCompare(b.columnLetter));
}
