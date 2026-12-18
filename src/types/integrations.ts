// src/types/integrations.ts
import type { EsticaRole } from './auth';

export type IntegrationType = 'movimentos_diarios' | 'indicadores_consolidados';

export type IntegrationStatus =
  | 'nao_configurada'
  | 'aguardando_validacao'
  | 'ativa'
  | 'desativada'
  | 'erro_de_conexao'
  | 'desvinculada';

export type EsticaFieldCategory = 'identificacao' | 'metrica';

export type EsticaFieldKey =
  | 'unidade'
  | 'data'
  | 'periodo'
  | 'movimento_id'
  | 'sessoes_25_min'
  | 'sessoes_50_min'
  | 'sessoes_experimentais'
  | 'faltas_experimentais'
  | 'faltas_clientes'
  | 'cancelamentos'
  | 'total_atendimentos'
  | 'no_show_experimental'
  | 'observacoes'
  // Consolidado semanal (integration_type = indicadores_consolidados)
  | 'semana'
  | 'periodo_semana'
  | 'data_final'
  | 'sessoes_realizadas';

export interface EsticaFieldDefinition {
  key: EsticaFieldKey;
  label: string;
  category: EsticaFieldCategory;
  description: string;
  sampleValue: string | number;
}

/** Consolidado semanal de uma unidade (somente movimentos Enviados), calculado a partir do Firestore. */
export interface WeeklyConsolidation {
  unidade_id: string;
  unidade_nome: string;
  /** Ano ISO da semana (pode diferir do ano civil na virada do ano). */
  iso_year: number;
  iso_week: number;
  /** Ex.: "2026-W51" */
  week_key: string;
  /** Segunda-feira (AAAA-MM-DD) */
  week_start: string;
  /** Domingo (AAAA-MM-DD) = Data Final */
  week_end: string;
  /** Ex.: "14/12 a 20/12" */
  periodo_label: string;
  /** Soma de total_atendimentos dos movimentos Enviados da semana */
  sessoes_realizadas: number;
  sessoes_25: number;
  sessoes_50: number;
  sessoes_experimentais: number;
  faltas_experimentais: number;
  faltas_clientes: number;
  cancelamentos: number;
  /** faltas exp. / (sessões exp. + faltas exp.) × 100, ou null sem base */
  no_show_percentual: number | null;
  observacoes: string;
  movements_count: number;
  movement_ids: string[];
  /** Impressão digital do conteúdo consolidado (detecta necessidade de reenvio). */
  fingerprint: string;
}

export interface ColumnMappingEntry {
  field_key: EsticaFieldKey;
  column_letter: string;
  sheet_header?: string;
  preserve_formula: boolean;
}

export type FieldMapping = Partial<Record<EsticaFieldKey, ColumnMappingEntry>>;

export interface SheetIntegrationConfig {
  integration_id: string;
  unidade_id: string;
  unidade_nome: string;
  spreadsheet_url: string;
  spreadsheet_id: string;
  sheet_name: string;
  integration_type: IntegrationType;
  field_mapping: FieldMapping;
  preserve_unmapped_columns: boolean;
  integration_status: IntegrationStatus;
  created_at: string;
  updated_at: string;
  last_validated_at?: string | null;
  /** Envios a partir deste instante são sincronizados (definido ao ativar/reativar). */
  active_since?: string | null;
  last_sync_at?: string | null;
  last_sync_status?: 'success' | 'error' | null;
  last_error?: string | null;
  deactivated_at?: string | null;
  deactivated_by?: string | null;
  reactivated_at?: string | null;
  unlinked_at?: string | null;
  unlinked_by?: string | null;
}

export type IntegrationActionType =
  | 'test'
  | 'activate'
  | 'deactivate'
  | 'reactivate'
  | 'unlink';

export type EsticaUserRole = EsticaRole;

export interface EsticaUserSession {
  user_id: string;
  nome: string;
  email: string;
  role: EsticaUserRole;
  unidade_id: string | null;
  cidade_uf: string;
}

export interface IntegrationSyncLog {
  sync_id: string;
  integration_id: string;
  unidade_id: string;
  movement_id: string;
  /** Preenchido nas integrações de consolidado semanal (ex.: "2026-W51"). */
  week_key?: string;
  status: 'not_configured' | 'skipped_inactive' | 'success' | 'error';
  operation?: 'insert' | 'update' | 'none';
  error_message?: string;
  executed_at: string;
}
