// src/types/movements.ts

export type MovimentoPeriodo = 'Matutino' | 'Vespertino';
export type MovimentoRecordStatus = 'Rascunho' | 'Enviado';
export type MovimentoFormStatus = 'Novo movimento' | MovimentoRecordStatus;

export interface MovementSyncSummary {
  triggered: boolean;
  total_active_integrations: number;
  synced_count: number;
  /**
   * Situação da sincronização deste envio com o Google Sheets:
   *  synced          → todas as planilhas ativas atualizadas
   *  error           → movimento salvo, mas ao menos uma planilha falhou (reenvio pendente)
   *  pending         → sincronização em andamento por outro envio; será concluída no reenvio
   *  not_configured  → nenhuma planilha ativa / integração não configurada
   */
  sync_status?: 'pending' | 'synced' | 'error' | 'not_configured';
  failed_count: number;
  last_sync_at?: string;
  details?: string;
}

export interface MovementRecord {
  movement_id: string;
  unidade_id: string;
  unidade_nome: string;
  data_movimento: string; // YYYY-MM-DD
  periodo: MovimentoPeriodo;
  sessoes_25: number;
  sessoes_50: number;
  sessoes_experimentais: number;
  faltas_experimentais: number;
  faltas_clientes: number;
  cancelamentos: number;
  observacoes: string;
  total_atendimentos: number;
  no_show_percentual: number | null;
  status: MovimentoRecordStatus;
  /** Autor original do movimento (preservado nas edições do rascunho). */
  responsavel_uid: string;
  responsavel_email: string;
  /** Último usuário que gravou o registro. */
  updated_by_uid?: string;
  updated_by_email?: string;
  /** Momento e autor do envio definitivo (status Enviado). */
  enviado_at?: string | null;
  enviado_by_uid?: string | null;
  revisao: number;
  created_at: string;
  updated_at: string;
  sync_summary?: MovementSyncSummary;
}

export interface SaveMovementInput {
  movement_id?: string | null;
  unidade_id: string;
  data_movimento: string;
  periodo: MovimentoPeriodo;
  sessoes_25: number;
  sessoes_50: number;
  sessoes_experimentais: number;
  faltas_experimentais: number;
  faltas_clientes: number;
  cancelamentos: number;
  observacoes: string;
  status: MovimentoRecordStatus;
}

export interface SaveMovementResult {
  ok: boolean;
  record?: MovementRecord;
  error?: string;
  code?: string;
  statusCode?: number;
}

/**
 * Arquitetura reservada para etapa futura:
 * correção ou cancelamento lógico administrativo de movimentos enviados com trilha de auditoria.
 * Não expor botões nem mutações de enviados nesta versão.
 */
export interface MovementLogicalAuditEntry {
  audit_id: string;
  movement_id: string;
  unidade_id: string;
  action: 'logical_correction' | 'logical_cancellation';
  reason: string;
  actor_uid: string;
  actor_email: string;
  previous_snapshot: Partial<MovementRecord>;
  created_at: string;
}
