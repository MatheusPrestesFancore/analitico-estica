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

function percent(numerator: number, denominator: number): number | null {
  return denominator > 0 ? Number(((numerator / denominator) * 100).toFixed(1)) : null;
}

/**
 * Indicadores oficiais. Considera EXCLUSIVAMENTE movimentos com status 'Enviado'
 * (rascunhos são descartados mesmo que sejam passados por engano) e recalcula os
 * totais a partir dos campos brutos, sem confiar em valores agregados gravados.
 *
 *  - total_atendimentos      = sessões 25 + sessões 50 + sessões experimentais
 *  - no_show_experimental    = faltas exp. / (sessões exp. + faltas exp.)
 *  - comparecimento_experim. = sessões exp. / (sessões exp. + faltas exp.)
 *  - taxa_comparecimento     = (sessões 25 + 50) / (sessões 25 + 50 + faltas de clientes)
 */
export function calculateIndicadores(records: MovementRecord[]) {
  const totals = {
    sessoes_25: 0,
    sessoes_50: 0,
    sessoes_experimentais: 0,
    faltas_experimentais: 0,
    faltas_clientes: 0,
    cancelamentos: 0,
  };
  for (const item of records) {
    if (item.status !== 'Enviado') continue;
    totals.sessoes_25 += Number(item.sessoes_25) || 0;
    totals.sessoes_50 += Number(item.sessoes_50) || 0;
    totals.sessoes_experimentais += Number(item.sessoes_experimentais) || 0;
    totals.faltas_experimentais += Number(item.faltas_experimentais) || 0;
    totals.faltas_clientes += Number(item.faltas_clientes) || 0;
    totals.cancelamentos += Number(item.cancelamentos) || 0;
  }
  const expDenom = totals.sessoes_experimentais + totals.faltas_experimentais;
  const regular = totals.sessoes_25 + totals.sessoes_50;
  return {
    total_atendimentos: regular + totals.sessoes_experimentais,
    ...totals,
    no_show_experimental: percent(totals.faltas_experimentais, expDenom),
    comparecimento_experimental: percent(totals.sessoes_experimentais, expDenom),
    taxa_comparecimento: percent(regular, regular + totals.faltas_clientes),
  };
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
    return (b.updated_at || '').localeCompare(a.updated_at || '');
  });
}
