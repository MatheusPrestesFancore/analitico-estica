// src/services/integrations/spreadsheetUtils.ts
import type {
  EsticaFieldDefinition,
  IntegrationStatus,
  IntegrationType,
} from '@/src/types/integrations';

const GOOGLE_SHEETS_ID_REGEX =
  /^https:\/\/docs\.google\.com\/spreadsheets\/d\/([a-zA-Z0-9-_]{10,})(?:\/|$|\?|#)/;

export interface SpreadsheetValidationResult {
  valid: boolean;
  spreadsheetId: string | null;
  error?: string;
}

/**
 * Extrai e valida o spreadsheet_id de um link completo do Google Sheets.
 */
export function extractSpreadsheetId(rawUrl: string): SpreadsheetValidationResult {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return {
      valid: false,
      spreadsheetId: null,
      error: 'Informe o link completo da planilha Google Sheets.',
    };
  }

  const match = trimmed.match(GOOGLE_SHEETS_ID_REGEX);
  if (!match || !match[1]) {
    return {
      valid: false,
      spreadsheetId: null,
      error:
        'Link inválido. Use o formato https://docs.google.com/spreadsheets/d/<spreadsheet_id>/edit',
    };
  }

  return {
    valid: true,
    spreadsheetId: match[1],
  };
}

export function normalizeColumnLetter(value: string): string {
  return value.replace(/[^a-zA-Z]/g, '').toUpperCase().slice(0, 3);
}

export const INTEGRATION_TYPE_LABELS: Record<IntegrationType, string> = {
  movimentos_diarios: 'Movimentos diários',
  indicadores_consolidados: 'Indicadores consolidados',
};

export const INTEGRATION_STATUS_META: Record<
  IntegrationStatus,
  { label: string; colorScheme: string }
> = {
  nao_configurada: {
    label: 'Não configurada',
    colorScheme: 'gray',
  },
  aguardando_validacao: {
    label: 'Aguardando validação',
    colorScheme: 'yellow',
  },
  ativa: {
    label: 'Ativa',
    colorScheme: 'green',
  },
  desativada: {
    label: 'Desativada',
    colorScheme: 'orange',
  },
  erro_de_conexao: {
    label: 'Erro de conexão',
    colorScheme: 'red',
  },
  desvinculada: {
    label: 'Desvinculada',
    colorScheme: 'gray',
  },
};

export const ESTICA_FIELD_CATALOG: EsticaFieldDefinition[] = [
  {
    key: 'unidade',
    label: 'Unidade',
    category: 'identificacao',
    description: 'Nome ou código identificador da franquia.',
    sampleValue: 'Estica Unidade',
  },
  {
    key: 'data',
    label: 'Data',
    category: 'identificacao',
    description: 'Data de referência do movimento ou consolidação.',
    sampleValue: '2026-12-07',
  },
  {
    key: 'periodo',
    label: 'Período',
    category: 'identificacao',
    description: 'Período de apuração (Matutino ou Vespertino).',
    sampleValue: 'Matutino',
  },
  {
    key: 'movimento_id',
    label: 'Identificador do movimento',
    category: 'identificacao',
    description: 'Chave única usada para atualizar registros sem duplicações.',
    sampleValue: 'MOV-UNIDADE-20261207-M',
  },
  {
    key: 'sessoes_25_min',
    label: 'Sessões de 25 minutos',
    category: 'metrica',
    description: 'Quantidade de sessões de 25 minutos realizadas.',
    sampleValue: 0,
  },
  {
    key: 'sessoes_50_min',
    label: 'Sessões de 50 minutos',
    category: 'metrica',
    description: 'Quantidade de sessões de 50 minutos realizadas.',
    sampleValue: 0,
  },
  {
    key: 'sessoes_experimentais',
    label: 'Sessões experimentais',
    category: 'metrica',
    description: 'Total de sessões experimentais realizadas.',
    sampleValue: 0,
  },
  {
    key: 'faltas_experimentais',
    label: 'Faltas experimentais',
    category: 'metrica',
    description: 'Faltas registradas em sessões experimentais.',
    sampleValue: 0,
  },
  {
    key: 'faltas_clientes',
    label: 'Faltas de clientes',
    category: 'metrica',
    description: 'Faltas de clientes regulares no período.',
    sampleValue: 0,
  },
  {
    key: 'cancelamentos',
    label: 'Cancelamentos',
    category: 'metrica',
    description: 'Quantidade total de sessões canceladas.',
    sampleValue: 0,
  },
  {
    key: 'total_atendimentos',
    label: 'Total de atendimentos',
    category: 'metrica',
    description: 'Somatório geral de atendimentos computados.',
    sampleValue: 0,
  },
  {
    key: 'no_show_experimental',
    label: 'No-show experimental',
    category: 'metrica',
    description: 'Percentual de ausências em sessões experimentais.',
    sampleValue: '0,0%',
  },
  {
    key: 'observacoes',
    label: 'Observações',
    category: 'metrica',
    description: 'Notas operacionais do período registradas pela unidade.',
    sampleValue: '',
  },
];

export const SUGGESTED_SHEET_TABS = [
  'Movimento Diário',
  'Indicadores Consolidados',
  'Base Analítico',
  'Lançamentos',
];
