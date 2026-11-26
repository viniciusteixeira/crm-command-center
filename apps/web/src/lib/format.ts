import { formatAlertValue, formatMoneyBRL } from '@crm/shared';

const int = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });

export function money(v: unknown, cents = false): string {
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  if (cents) {
    return new Intl.NumberFormat('pt-BR', {
      style: 'currency',
      currency: 'BRL',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(n);
  }
  return formatMoneyBRL(n);
}

export function alertValue(metric: string | undefined, v: unknown): string {
  return formatAlertValue(metric, v);
}

export function number(v: unknown): string {
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  return int.format(n);
}

export function pct(v: unknown, digits = 0): string {
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  return `${n.toFixed(digits)}%`;
}

export function timeAgo(date: string | Date): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  const s = Math.floor((Date.now() - d.getTime()) / 1000);
  if (s < 60) return `${s}s atras`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}min atras`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h atras`;
  const dd = Math.floor(h / 24);
  return `${dd}d atras`;
}
