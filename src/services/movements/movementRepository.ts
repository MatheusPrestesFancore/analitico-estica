// src/services/movements/movementRepository.ts
import type { MovementRecord } from '@/src/types/movements';

export function calculateMovementTotals(
  sessoes25: number,
  sessoes50: number,
  sessoesExperimentais: number,
  faltasExperimentais: number
): { total_atendimentos: number; no_show_percentual: number | null } {
  const total_atendimentos = sessoes25 + sessoes50 + sessoesExperimentais;
  const denom = sessoesExperimentais + faltasExperimentais;
  const no_show_percentual =
    denom === 0 ? null : Number(((faltasExperimentais / denom) * 100).toFixed(1));
  return { total_atendimentos, no_show_percentual };
}

export function formatMovementBrDate(isoDate: string): string {
  if (!isoDate || !isoDate.includes('-')) return isoDate;
  const [year, month, day] = isoDate.split('-');
  if (!year || !month || !day) return isoDate;
  return `${day}/${month}/${year}`;
}

export function formatNoShowText(percentual: number | null): string {
  if (percentual === null) return 'Sem base para cálculo.';
  return `${percentual.toFixed(1).replace('.', ',')}%`;
}

export function sortMovementsMostRecentFirst(
  records: MovementRecord[]
): MovementRecord[] {
  return [...records].sort((a, b) => {
    const dateCmp = b.data_movimento.localeCompare(a.data_movimento);
    if (dateCmp !== 0) return dateCmp;
    if (a.periodo !== b.periodo) {
      return a.periodo === 'Vespertino' ? -1 : 1;
    }
    return b.updated_at.localeCompare(a.updated_at);
  });
}
