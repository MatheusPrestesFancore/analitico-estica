// src/services/integrations/spreadsheetUtils.ts
import type {
  EsticaFieldDefinition,
  EsticaFieldKey,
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

/**
 * Campos do CONSOLIDADO SEMANAL (integration_type = indicadores_consolidados).
 * Os movimentos diários continuam sendo a origem; aqui está o destino consolidado:
 * uma linha por unidade + semana ISO.
 */
export const CONSOLIDATED_FIELD_CATALOG: EsticaFieldDefinition[] = [
  {
    key: 'semana',
    label: 'Semana #',
    category: 'identificacao',
    description: 'Número da semana ISO (1 a 53).',
    sampleValue: 51,
  },
  {
    key: 'periodo_semana',
    label: 'Período',
    category: 'identificacao',
    description: 'Intervalo de segunda a domingo da semana (ex.: 14/12 a 20/12).',
    sampleValue: '14/12 a 20/12',
  },
  {
    key: 'data_final',
    label: 'Data Final',
    category: 'identificacao',
    description: 'Último dia (domingo) da semana.',
    sampleValue: '2026-12-20',
  },
  {
    key: 'unidade',
    label: 'Unidade',
    category: 'identificacao',
    description: 'Nome da unidade (opcional; útil quando a aba reúne várias unidades).',
    sampleValue: 'Estica Unidade',
  },
  {
    key: 'sessoes_realizadas',
    label: 'Sessões Realizadas',
    category: 'metrica',
    description: 'Soma do total de atendimentos dos movimentos enviados na semana.',
    sampleValue: 18,
  },
  {
    key: 'sessoes_25_min',
    label: 'Sessões 25 min (semana)',
    category: 'metrica',
    description: 'Opcional: soma semanal das sessões de 25 minutos.',
    sampleValue: 0,
  },
  {
    key: 'sessoes_50_min',
    label: 'Sessões 50 min (semana)',
    category: 'metrica',
    description: 'Opcional: soma semanal das sessões de 50 minutos.',
    sampleValue: 0,
  },
  {
    key: 'sessoes_experimentais',
    label: 'Sessões experimentais (semana)',
    category: 'metrica',
    description: 'Opcional: soma semanal das sessões experimentais.',
    sampleValue: 0,
  },
  {
    key: 'faltas_experimentais',
    label: 'Faltas experimentais (semana)',
    category: 'metrica',
    description: 'Opcional: soma semanal das faltas experimentais.',
    sampleValue: 0,
  },
  {
    key: 'faltas_clientes',
    label: 'Faltas de clientes (semana)',
    category: 'metrica',
    description: 'Opcional: soma semanal das faltas de clientes.',
    sampleValue: 0,
  },
  {
    key: 'cancelamentos',
    label: 'Cancelamentos (semana)',
    category: 'metrica',
    description: 'Opcional: soma semanal dos cancelamentos.',
    sampleValue: 0,
  },
  {
    key: 'no_show_experimental',
    label: 'No-show experimental (semana)',
    category: 'metrica',
    description:
      'Opcional: faltas exp. ÷ (sessões exp. + faltas exp.) da semana. Não equivale a Show-up Sessão/Agendada.',
    sampleValue: '0,0%',
  },
  {
    key: 'observacoes',
    label: 'Observações (semana)',
    category: 'metrica',
    description: 'Opcional: observações dos movimentos da semana, com a data de cada uma.',
    sampleValue: '',
  },
];

/** Campos obrigatórios por tipo de integração. */
export const REQUIRED_FIELDS_BY_TYPE: Record<IntegrationType, EsticaFieldKey[]> = {
  movimentos_diarios: ['movimento_id'],
  indicadores_consolidados: ['semana', 'periodo_semana', 'data_final', 'sessoes_realizadas'],
};

export function fieldsForIntegrationType(type: IntegrationType): EsticaFieldDefinition[] {
  return type === 'indicadores_consolidados' ? CONSOLIDATED_FIELD_CATALOG : ESTICA_FIELD_CATALOG;
}

export function findFieldDefinition(
  key: EsticaFieldKey,
  type?: IntegrationType
): EsticaFieldDefinition | undefined {
  if (type) return fieldsForIntegrationType(type).find((f) => f.key === key);
  return (
    ESTICA_FIELD_CATALOG.find((f) => f.key === key) ??
    CONSOLIDATED_FIELD_CATALOG.find((f) => f.key === key)
  );
}

/** Normaliza texto de cabeçalho: minúsculas, sem acentos e sem pontuação/espaços. */
export function normalizeHeaderText(value: unknown): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/** Sinônimos (já normalizados) de cabeçalho por campo, por tipo de integração. */
const HEADER_SYNONYMS: Record<IntegrationType, Partial<Record<EsticaFieldKey, string[]>>> = {
  indicadores_consolidados: {
    semana: ['semana', 'semananumero', 'numerodasemana', 'nsemana', 'nosemana'],
    periodo_semana: ['periodo', 'periododasemana'],
    data_final: ['datafinal', 'datafim', 'fimdasemana'],
    unidade: ['unidade', 'franquia'],
    sessoes_realizadas: ['sessoesrealizadas'],
    sessoes_25_min: ['sessoes25min', 'sessoesde25minutos', 'sessoes25minutos'],
    sessoes_50_min: ['sessoes50min', 'sessoesde50minutos', 'sessoes50minutos'],
    sessoes_experimentais: ['sessoesexperimentais'],
    faltas_experimentais: ['faltasexperimentais'],
    faltas_clientes: ['faltasclientes', 'faltasdeclientes'],
    cancelamentos: ['cancelamentos'],
    no_show_experimental: ['noshowexperimental'],
    observacoes: ['observacoes'],
  },
  movimentos_diarios: {
    unidade: ['unidade', 'franquia'],
    data: ['data', 'datadomovimento'],
    periodo: ['periodo'],
    movimento_id: ['movimentoid', 'identificadordomovimento', 'idmovimento'],
    sessoes_25_min: ['sessoes25min', 'sessoesde25minutos', 'sessoes25minutos'],
    sessoes_50_min: ['sessoes50min', 'sessoesde50minutos', 'sessoes50minutos'],
    sessoes_experimentais: ['sessoesexperimentais'],
    faltas_experimentais: ['faltasexperimentais'],
    faltas_clientes: ['faltasclientes', 'faltasdeclientes'],
    cancelamentos: ['cancelamentos'],
    total_atendimentos: ['totaldeatendimentos', 'totalatendimentos'],
    no_show_experimental: ['noshowexperimental'],
    observacoes: ['observacoes'],
  },
};

export function columnNumberToLetter(n: number): string {
  let s = '';
  let x = n;
  while (x > 0) {
    const m = (x - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    x = Math.floor((x - 1) / 26);
  }
  return s;
}

export interface HeaderSuggestion {
  column_letter: string;
  sheet_header: string;
}

/**
 * Sugere a coluna de cada campo comparando os cabeçalhos das primeiras linhas da aba
 * (a linha de cabeçalho pode não ser a 1ª). É apenas sugestão: a UI só a aplica em
 * campos ainda sem coluna — o valor configurado pelo administrador prevalece.
 */
export function suggestColumnsFromHeaders(
  rows: unknown[][],
  type: IntegrationType
): Partial<Record<EsticaFieldKey, HeaderSuggestion>> {
  const synonyms = HEADER_SYNONYMS[type];
  const out: Partial<Record<EsticaFieldKey, HeaderSuggestion>> = {};
  for (const row of rows) {
    (row ?? []).forEach((cell, idx) => {
      const norm = normalizeHeaderText(cell);
      if (!norm) return;
      for (const [key, list] of Object.entries(synonyms) as Array<[EsticaFieldKey, string[]]>) {
        if (!out[key] && list.includes(norm)) {
          out[key] = { column_letter: columnNumberToLetter(idx + 1), sheet_header: String(cell).trim() };
        }
      }
    });
  }
  return out;
}

export const SUGGESTED_SHEET_TABS = [
  'Movimento Diário',
  'Indicadores Consolidados',
  'Media Geral',
  'Base Analítico',
  'Lançamentos',
];
