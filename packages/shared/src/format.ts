const brl = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const brlInt = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
  maximumFractionDigits: 0,
});

const brNumber = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });

/** Valor em reais (pt-BR). Usa centavos quando o numero tem parte fracionaria. */
export function formatMoneyBRL(value: unknown): string {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return '—';
  const frac = Math.abs(n % 1);
  if (frac < 1e-9) return brlInt.format(n);
  return brl.format(n);
}

const NON_MONEY_METRICS = new Set([
  'odds',
  'diff_min',
  'diff_sec',
  'contas',
  'contas_com_dep',
  'dias_abuso',
  'dias_inativo',
  'dias_sem_atividade',
  'dias_ativos_30d',
  'horas_ate_dep',
  'qtd_dep',
  'ftd_qty',
  'falha_pct',
  'churn_ratio',
  'mensageria',
  'usuarios_unicos',
]);

function isPercentMetric(metric?: string): boolean {
  if (!metric) return false;
  const m = metric.toLowerCase();
  return m.endsWith('_pct') || m.endsWith('_ratio');
}

function isCountMetric(metric?: string): boolean {
  if (!metric) return false;
  const m = metric.toLowerCase();
  return NON_MONEY_METRICS.has(m) || m.startsWith('dias_');
}

/** Rotulos amigaveis por metrica (o que o usuario ve no alerta). */
export const METRIC_LABELS: Record<string, string> = {
  churn_ratio: 'Risco de churn',
  contas: 'Qtd. de contas',
  contas_com_dep: 'Contas com deposito',
  conversao_ftd_pct: 'Conversao FTD na hora',
  deposito: 'Deposito',
  deposito_hora: 'Deposito na hora',
  dias_abuso: 'Dias de abuso',
  dias_ativos_30d: 'Dias ativos (30d)',
  dias_inativo: 'Dias inativo',
  dias_sem_atividade: 'Dias sem atividade',
  dias_sem_depositar: 'Dias sem depositar',
  diff_min: 'Tempo deposito -> saque',
  diff_sec: 'Tempo deposito -> saque',
  falha_pct: 'Falha de entrega na hora',
  freebet_amount: 'Valor de freebet',
  ftd_qty: 'Qtd. de FTD',
  ganho: 'Ganho',
  ggr: 'GGR na hora',
  ggr_provedor: 'GGR do provedor',
  ggr_sports: 'GGR esportivo na hora',
  hold_margin_pct: 'Margem da casa na hora',
  horas_ate_dep: 'Horas ate depositar',
  incentivo: 'Incentivo',
  incentivo_dep_pct: 'Incentivo sobre deposito',
  mensageria: 'Mensageria na hora',
  net_casa: 'Net da casa',
  odds: 'Odds',
  qtd_dep: 'Qtd. de depositos',
  saq_dep_pct: 'Saque sobre deposito',
  saque: 'Saque',
  saque_excedente: 'Saque acima do deposito',
  saldo_antes_dep: 'Saldo antes do 1o deposito',
  saque_total: 'Saque total',
  turnover_total: 'Turnover apostado',
  usuarios_unicos: 'Usuarios unicos',
  volume_dep: 'Volume de depositos',
  volume_rtp_alto_pct: 'Volume em jogos de RTP alto',
};

/** Nome amigavel da metrica; fallback troca "_" por espaco. */
export function metricLabel(metric?: string | null): string {
  if (!metric) return 'Valor';
  return METRIC_LABELS[metric] ?? metric.replace(/_/g, ' ');
}

/** Formata valor de alerta conforme a metrica (moeda, %, contagem, odds, etc.). */
export const HOURLY_INDICATOR_METRICS = new Set([
  'deposito_hora',
  'ggr',
  'ggr_sports',
  'hold_margin_pct',
  'conversao_ftd_pct',
  'mensageria',
  'falha_pct',
]);

export function isHourlyIndicatorMetric(metric?: string): boolean {
  return metric != null && HOURLY_INDICATOR_METRICS.has(metric);
}

export function formatAlertValue(metric: string | undefined, value: unknown): string {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return '—';

  if (isPercentMetric(metric)) return `${Math.round(n)}%`;
  if (metric === 'odds') return brNumber.format(n);
  if (metric === 'diff_min') return `${Math.round(n)} min`;
  if (metric === 'diff_sec') return `${Math.round(n)} s`;
  if (metric?.toLowerCase().startsWith('dias_')) return `${Math.round(n)} dias`;
  if (isCountMetric(metric)) return brNumber.format(Math.round(n));

  return formatMoneyBRL(n);
}
